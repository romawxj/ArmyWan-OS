// 受限技术自修：只让管家维护配置生成器和审计记录，不授予 shell、账号或审批权限。
// 代码修复可写入、生成、验证、提交；正在运行的 DSH 不会热加载这些改动。
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { inspectDesiredTemplateSync } = require('./scripts/preset-template-sync.cjs')

const GENERATED = new Set([
  'corps/plugin/presets.js',
  'corps/plugin/cordis.patch.yml',
  'corps/patch/01-corps-rows.yml',
  'install/desired/desktop/cordis.patch.template.yml',
  'install/desired/desktop/manifest.json',
])
const PATCHABLE = [
  /^corps\/plugin\/scripts\/[a-z0-9][a-z0-9._-]*\.cjs$/i,
  /^org\/audit\/[a-z0-9][a-z0-9._-]*\.md$/i,
]
const CREATABLE = PATCHABLE
const VERIFY = {
  preset: { args: ['--test', 'install/tests/preset-contract.test.mjs'], timeoutMs: 60000 },
  package: { args: ['install/tests/plugin-package-smoke.mjs'], timeoutMs: 60000 },
  governance: { args: ['corps/plugin/scripts/governance-v3-smoke.cjs'], timeoutMs: 180000 },
  smoke: { args: ['corps/plugin/scripts/smoke.cjs'], timeoutMs: 180000 },
  video: { args: ['install/tests/rc5-video-preset.mjs'], timeoutMs: 240000 },
  rc5: { args: ['install/tests/rc5-real-e2e.mjs'], timeoutMs: 300000 },
}
const tail = (text, n = 6000) => text.length > n ? `…${text.slice(-n)}` : text
const norm = value => String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '')
const allowed = (file, list) => list.some(re => re.test(file))

function target(root, file) {
  if (typeof file !== 'string' || !file.trim()) throw new Error('file 必须是非空仓库相对路径')
  const rel = norm(file.trim())
  if (path.isAbsolute(rel) || rel.split('/').includes('..') || rel.includes('\0')) throw new Error('file 必须是仓库内相对路径')
  const realRoot = fs.realpathSync.native(root)
  const full = path.resolve(realRoot, rel)
  if (!full.startsWith(realRoot + path.sep)) throw new Error('file 越过军团仓库')
  // 已存在的路径必须仍在真实仓库内，拒绝指向仓库外的符号链接。
  if (fs.existsSync(full) && !fs.realpathSync.native(full).startsWith(realRoot + path.sep)) throw new Error('拒绝经符号链接越界的路径')
  return { rel: path.relative(realRoot, full).replaceAll('\\', '/'), full }
}

function git(root, args, timeout = 30000) {
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true })
  return { ok: !r.error && r.status === 0, code: r.status, out: (r.stdout ?? '').trim(), err: tail((r.stderr ?? '') + (r.error ? `\n${r.error.message}` : ''), 2000) }
}

// 回归可能要跑几十秒；异步子进程避免阻塞 DSH 的事件循环。
function nodeRun(root, args, timeoutMs) {
  return new Promise(resolve => {
    let done = false, timedOut = false, out = ''
    const child = spawn(process.env.ARMYWAN_NODE_EXE || 'node', args, {
      cwd: root, windowsHide: true, env: { ...process.env, DSH_CORPS_REPAIR_CHILD: '1' },
    })
    const finish = (ok, code, extra = '') => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ ok, code, timedOut, output: tail(out + extra) })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => { if (!done) child.kill('SIGKILL') }, 1500).unref?.()
    }, timeoutMs)
    child.on('error', error => finish(false, null, '\n' + error.message))
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { out = tail(out + chunk, 100000) })
    child.stderr.on('data', chunk => { out = tail(out + chunk, 100000) })
    child.on('close', code => finish(!timedOut && code === 0, code))
  })
}

function audit(root, record) {
  try {
    const dir = path.join(root, '.git', 'corps')
    if (!fs.existsSync(dir)) return
    fs.appendFileSync(path.join(dir, 'repair-audit.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...record }) + '\n', 'utf8')
  } catch { /* 审计失败不能掩盖主操作结果；返回值仍明确报告修复动作。 */ }
}

export function diagnose(root) {
  const issues = []
  const read = rel => fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), 'utf8') : ''
  const yml = read('corps/plugin/cordis.patch.yml')
  const src = read('corps/plugin/scripts/build_presets.cjs')
  // 说明注释可以提到旧写法；只检查可执行代码，避免把修复说明判成旧缺陷。
  const srcCode = src.split(/\r?\n/).filter(line => !/^\s*\/\//.test(line)).join('\n')
  const pkg = read('corps/plugin/package.json')
  if (yml.includes('__js')) issues.push('preset-yaml-raw-js')
  if (yml.includes('DSH_PROFILE_DIR')) issues.push('preset-yaml-profile-env')
  if (/^\s*isolate:\s*true\s*$/m.test(yml)) issues.push('preset-yaml-isolate-boolean')
  if (/process\.env\.DSH_PROFILE_DIR/.test(srcCode)) issues.push('generator-profile-env')
  if (/\[[^\]\n]*\{\s*__js\s*:/.test(srcCode)) issues.push('generator-array-js-sentinel')
  if (!JSON.parse(pkg || '{}').files?.includes('repair.js')) issues.push('package-missing-repair')
  try {
    const deployed = inspectDesiredTemplateSync({ repoRoot: root, rowsText: read('corps/patch/01-corps-rows.yml'), extraRoots: ['<CORPS_HOME>'] })
    issues.push(...deployed.issues)
  } catch { issues.push('template-invalid') }
  const head = git(root, ['rev-parse', '--short', 'HEAD'])
  const branch = git(root, ['branch', '--show-current'])
  const changed = [
    ...git(root, ['diff', '--name-only', 'HEAD']).out.split(/\r?\n/),
    ...git(root, ['ls-files', '--others', '--exclude-standard']).out.split(/\r?\n/),
  ].filter(Boolean)
  return {
    ok: issues.length === 0, action: 'diagnose', issues, branch: branch.out, head: head.out,
    changed: [...new Set(changed)],
    capabilities: ['diagnose', 'patch', 'create', 'rebuild', 'test', 'publish'],
    scope: '维护 corps/plugin/scripts/*.cjs 与 org/audit/*.md；重建预设由固定生成器完成；禁止修改员工交付、检查/复核/台账或账号状态。',
    note: '诊断只检查军团维护文件。修复提交推送后，已运行的 DSH 仍需完全退出重开才能加载代码。',
  }
}

function checkList(value) {
  const names = String(value ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!names.length) throw new Error('必须指定 check（可用：' + Object.keys(VERIFY).join('、') + '；publish 必须列出实际跑过的验证）')
  const bad = names.filter(n => n !== 'all' && !VERIFY[n])
  if (bad.length) throw new Error('未知或不允许的 check：' + bad.join('、'))
  return names.includes('all') ? Object.keys(VERIFY) : [...new Set(names)]
}

export function repairTool(root) {
  return {
    name: 'corps_repair', host: 'independent',
    parameters: {
      action: { type: 'string', enum: ['diagnose', 'patch', 'create', 'rebuild', 'test', 'publish'], required: true, description: '先 diagnose；只做限定维护文件的小修复。' },
      file: { type: 'string', description: '仓库相对路径；只能改 corps/plugin/scripts/ 或 org/audit/。' },
      old_text: { type: 'string', description: 'patch 时要唯一匹配的旧文本。' },
      new_text: { type: 'string', description: 'patch 的替换文本。' },
      content: { type: 'string', description: 'create 新文件的内容。' },
      check: { type: 'string', description: 'test 的固定检查名：preset/package/governance/smoke/video/rc5；publish 传逗号分隔的已执行检查名。' },
      message: { type: 'string', description: 'publish 的简短提交说明。' },
    },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v, null, 2) }] },
    isConcurrencySafe: args => args.action === 'diagnose' || args.action === 'test',
    description: '管家专用的受限技术自修。诊断/修补军团自身的预设生成器；可重建、跑固定回归、普通提交推送 main。不会热重载正在运行的 DSH，不能改员工交付、审批复核、签名台账、凭据或真实账号状态；核心派工/验收/安全代码故障须上报创始人。',
    async execute(args) {
      const action = args.action
      if (action === 'diagnose') return diagnose(root)
      if (action === 'patch') {
        const { rel, full } = target(root, args.file)
        if (!allowed(rel, PATCHABLE)) throw new Error('该路径不可由 corps_repair 修改；仅允许维护脚本与审计文档，测试和生成清单不可直改')
        if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error('patch 文件不存在：' + rel)
        const before = fs.readFileSync(full, 'utf8')
        if (typeof args.old_text !== 'string' || typeof args.new_text !== 'string' || !args.old_text) throw new Error('patch 需要非空 old_text 和 new_text')
        const first = before.indexOf(args.old_text)
        if (first < 0) throw new Error('old_text 未匹配：' + rel)
        if (before.indexOf(args.old_text, first + 1) >= 0) throw new Error('old_text 匹配不唯一；请扩大上下文后重试')
        const after = before.slice(0, first) + args.new_text + before.slice(first + args.old_text.length)
        fs.writeFileSync(full, after, 'utf8')
        audit(root, { action, file: rel, replacements: 1 })
        return { ok: true, action, file: rel, replacements: 1, restart_required: true, note: '已改工作树，尚未验证或提交；请重建/测试后 publish。' }
      }
      if (action === 'create') {
        const { rel, full } = target(root, args.file)
        if (!allowed(rel, CREATABLE)) throw new Error('仅可新建维护脚本或审计记录')
        if (fs.existsSync(full)) throw new Error('文件已存在，改用 patch：' + rel)
        if (typeof args.content !== 'string' || !args.content) throw new Error('create 需要 content')
        fs.mkdirSync(path.dirname(full), { recursive: true })
        fs.writeFileSync(full, args.content, 'utf8')
        audit(root, { action, file: rel })
        return { ok: true, action, file: rel, restart_required: rel.endsWith('.js') || rel.endsWith('.cjs') }
      }
      if (action === 'rebuild') {
        const run = await nodeRun(root, ['corps/plugin/scripts/build_presets.cjs'], 60000)
        audit(root, { action, ok: run.ok, code: run.code })
        if (!run.ok) throw new Error('预设重建失败：' + run.output)
        const changed = git(root, ['diff', '--name-only', 'HEAD'])
        return { ok: true, action, changed: changed.out ? changed.out.split(/\r?\n/).filter(Boolean) : [], output: run.output, restart_required: true }
      }
      if (action === 'test') {
        const [name] = checkList(args.check)
        if (name === 'all') throw new Error('test 一次只跑一个有名字的检查；publish 可列多个')
        const spec = VERIFY[name]
        const run = await nodeRun(root, spec.args, spec.timeoutMs)
        audit(root, { action, check: name, ok: run.ok, code: run.code })
        return { ok: run.ok, action, check: name, code: run.code, timedOut: run.timedOut, output: run.output }
      }
      if (action === 'publish') {
        const branch = git(root, ['branch', '--show-current'])
        if (branch.out !== 'main') throw new Error(`只允许从 main 发布，当前 ${branch.out || '(detached)'}`)
        const message = String(args.message ?? '').replace(/[\r\n]+/g, ' ').trim()
        if (!message) throw new Error('publish 需要简短 message')
        const checks = checkList(args.check)
        const results = []
        for (const name of checks) {
          const run = await nodeRun(root, VERIFY[name].args, VERIFY[name].timeoutMs)
          results.push({ name, ok: run.ok, code: run.code, output: run.ok ? undefined : run.output })
          if (!run.ok) {
            audit(root, { action, ok: false, phase: 'verify', checks: results })
            throw new Error(`publish 已阻止：${name} 回归未过\n${run.output}`)
          }
        }
        const staged = git(root, ['diff', '--cached', '--name-only'])
        if (staged.out) throw new Error('publish 已阻止：索引已有改动，请先让归属者处理，不能连带提交：' + staged.out.replace(/\r?\n/g, ', '))
        const names = [...git(root, ['diff', '--name-only', 'HEAD']).out.split(/\r?\n/), ...git(root, ['ls-files', '--others', '--exclude-standard']).out.split(/\r?\n/)].filter(Boolean)
        const candidates = [...new Set(names)].filter(rel => allowed(rel, PATCHABLE) || GENERATED.has(rel))
        if (!candidates.length) throw new Error('没有可发布的军团维护变更；应先 patch/create/rebuild')
        git(root, ['add', '--', ...candidates])
        const now = git(root, ['diff', '--cached', '--name-only'])
        const files = now.out ? now.out.split(/\r?\n/).filter(Boolean) : []
        if (!files.length || files.some(rel => !allowed(rel, PATCHABLE) && !GENERATED.has(rel))) {
          git(root, ['reset', '--', ...candidates])
          throw new Error('publish 已阻止：暂存文件超出受控维护范围')
        }
        const commit = git(root, ['commit', '-m', `fix(corps-repair): ${message}`], 60000)
        if (!commit.ok) throw new Error('提交失败：' + commit.err)
        const sha = git(root, ['rev-parse', 'HEAD']).out
        const push = git(root, ['push', 'origin', 'HEAD:refs/heads/main'], 60000)
        audit(root, { action, ok: push.ok, phase: 'push', commit: sha, checks: checks.map(n => results.find(r => r.name === n).ok), files })
        if (!push.ok) throw new Error(`本地提交 ${sha} 已保留，但推送失败：${push.err}`)
        return { ok: true, action, commit: sha, pushed: true, branch: 'main', checks, files, restart_required: true, next: '请告诉创始人：修复已提交推送；代码/预设需完全退出 DSH 并重新打开后才加载。重启后先诊断并确认原回执，再从最后有效台账位置继续，不重做已完成步骤。' }
      }
      throw new Error('未知 action：' + action)
    },
  }
}
