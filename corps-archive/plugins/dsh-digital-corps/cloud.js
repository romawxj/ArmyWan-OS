/**
 * 交付物上云：只通过 ArmyWan 自带的 cm-cloud-manage 官方技能脚本。
 *
 * 旧的 E:/移动云盘/交付物 是过程验收后的本地镜像，不是上传凭据。
 * 云端只能写智能体专属根（/AI空间/第三方智能体/其他）及子目录；写动作要由
 * 用户看一张确认卡后明确回复「确认」，所以这里分 prepare → confirm/execute。
 * 不保存、不打印 confirmToken，也不重试未知结果的写操作。
 */
import { spawn } from 'node:child_process'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { cloudRoot } from './publisher.js'
import { assertReleaseAllowed, assertCloudUploadAllowed } from './acceptance-gate.js'

const CORPS_HOME_DEFAULT = '<CORPS_HOME>'
const CASE_RE = /^RQ-\d{8}-\d{2}(?:-[A-Za-z0-9]+)?$/

function corpsHome() {
  return process.env.DSH_CORPS_HOME
    ? String(process.env.DSH_CORPS_HOME).replace(/[\\/]+$/, '')
    : CORPS_HOME_DEFAULT
}

function scriptsDir() {
  return process.env.DSH_CMCLOUD_SCRIPTS
    ? String(process.env.DSH_CMCLOUD_SCRIPTS).replace(/[\\/]+$/, '')
    : join(corpsHome(), 'org', 'skills', 'cm-cloud-manage', 'scripts')
}

function pythonCommand() {
  const explicit = process.env.DSH_CMCLOUD_PYTHON
  if (explicit) return [String(explicit), []]
  return process.platform === 'win32' ? ['py.exe', ['-3']] : ['python3', []]
}

/** 单引号包住含空白的步骤取值；现有 CLI 词法器不认值内单引号，遇到即拒绝。 */
function quotedStepValue(value) {
  const s = String(value)
  if (/[\r\n]/.test(s) || s.includes("'")) {
    throw new Error('上云路径/名称含有云盘步骤语法不支持的换行或单引号，未生成计划；请修改名称后重试')
  }
  return `'${s}'`
}

function failText(env, fallback = 'cm-cloud CLI 返回失败') {
  const e = env?.error
  if (!e) return fallback
  return `${e.code || 'ERROR'}：${e.message || '云盘命令失败'}`
}

function parseEnvelope(stdout) {
  const s = String(stdout || '').trim()
  if (!s) throw new Error('cm-cloud CLI 没有返回内容')
  try {
    return JSON.parse(s)
  } catch {}
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)) } catch {}
  }
  throw new Error('cm-cloud CLI 的返回不是合法 JSON')
}

function spawnCollect(cmd, args, { signal, timeoutMs = 180000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    let child
    try {
      child = spawn(cmd[0], [...cmd[1], ...args], {
        cwd: scriptsDir(),
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      reject(new Error(`无法启动 cm-cloud CLI：${error?.message || error}`))
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    let timedOut = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (error) reject(error)
      else resolvePromise(value)
    }
    const onAbort = () => {
      try { child.kill() } catch {}
      finish(new Error('上云操作已中断；若确认/执行已发出，请用「查询」核对云端状态，不要重复确认'))
    }
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill() } catch {}
      finish(new Error(`cm-cloud CLI 超过 ${Math.round(timeoutMs / 1000)} 秒未返回；未验证云端结果，请先查询状态`))
    }, timeoutMs)
    if (signal?.aborted) { onAbort(); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', d => { stdout += d })
    child.stderr.on('data', d => { stderr += d })
    child.on('error', error => finish(new Error(`无法运行 cm-cloud CLI：${error?.message || error}`)))
    child.on('close', code => {
      if (settled) return
      if (timedOut) return
      if (code !== 0) {
        // cm-cloud 用退出码 3 表示「还需要确认」等业务状态，返回里仍是合法信封。
        try {
          const envelope = parseEnvelope(stdout)
          if (envelope && typeof envelope.status === 'string') { finish(null, stdout); return }
        } catch {}
        let detail = String(stderr || stdout).trim().slice(0, 500)
        try { detail = failText(parseEnvelope(stdout)) } catch {}
        finish(new Error(`cm-cloud CLI 退出码 ${code}：${detail || '无错误输出'}`))
        return
      }
      finish(null, stdout)
    })
  })
}

async function runApi(script, argv, opts = {}) {
  const [python, prefix] = pythonCommand()
  const path = join(scriptsDir(), script)
  const stdout = await spawnCollect([python, [...prefix, path, ...argv]], [], opts)
  return parseEnvelope(stdout)
}

function assertEnvelope(env, action) {
  if (env.status === 'FAILED') throw new Error(`${action}失败：${failText(env)}`)
  if (env.error && !['SUCCESS', 'EMPTY', 'CONFIRMATION_REQUIRED', 'RUNNING'].includes(env.status)) {
    throw new Error(`${action}失败：${failText(env)}`)
  }
  return env
}

async function listFolder({ folderRef, rootScope }, opts) {
  const items = []
  let cursor = ''
  let env
  let folderLabel = ''
  for (let page = 0; page < 200; page++) {
    const argv = ['list']
    if (rootScope) argv.push('--rootScope', rootScope)
    else argv.push('--folderRef', folderRef)
    if (cursor) argv.push('--cursor', String(cursor))
    argv.push('--pageSize', '100', '--format', 'json')
    env = assertEnvelope(await runApi('cm_cloud_files_api.py', argv, opts), '读取云盘目录')
    if (!['SUCCESS', 'EMPTY'].includes(env.status)) throw new Error(`读取云盘目录失败：${failText(env)}`)
    if (Array.isArray(env.data?.items)) items.push(...env.data.items)
    if (env.data?.folderRef) folderLabel = env.data.folderRef
    cursor = env.page?.nextCursor || ''
    if (!cursor || env.page?.hasMore === false) break
  }
  return { folderRef: folderLabel, items, env }
}

function folderItem(items, name) {
  return (items || []).find(i => i && i.name === name && typeof i.folderRef === 'string' && i.folderRef) || null
}

async function sourceFilesFor(caseNo) {
  if (!CASE_RE.test(String(caseNo))) throw new Error('case_no 必须是 RQ-YYYYMMDD-NN 或带品牌代码的 RQ-YYYYMMDD-NN-品牌代码')

  const ledger = join(corpsHome(), 'org', 'knowledge', '05-台账.md')
  const text = await readFile(ledger, 'utf8').catch(() => null)
  if (text === null) throw new Error(`找不到台账：${ledger}`)
  const line = text.split(/\r?\n/).find(l => l.trimStart().startsWith('|') && l.includes('`' + caseNo + '`') && !l.includes('（示例）'))
  if (!line) throw new Error(`台账没有单号 ${caseNo}`)
  const cells = line.split('|')
  // split('|') 在首尾各留一个空串：11 列 = 13 段。
  if (cells.length !== 13) throw new Error(`${caseNo} 的台账行不是治理 v3 的 11 列，先迁移台账`)
  const statusCell = (cells[10] || '').trim()
  const conclusionCell = (cells[11] || '').trim()
  if (statusCell !== '已完成' || !conclusionCell.startsWith('通过')) {
    throw new Error(`${caseNo} 的流程状态是「${statusCell}」、验收结论是「${conclusionCell}」；只有已完成且 DC-12 通过的单才能上云`)
  }

  const root = resolve(cloudRoot())
  let children
  try { children = await readdir(root, { withFileTypes: true }) } catch (e) { throw new Error(`读不到本地交付镜像：${e?.message || e}`) }
  const matches = children.filter(d => d.isDirectory() && d.name.startsWith(caseNo))
  if (matches.length === 0) throw new Error(`本地交付镜像下没有 ${caseNo} 的按任务已验收目录（先 corps_deliver 判「行」）`)
  if (matches.length > 1) throw new Error(`${caseNo} 在本地交付镜像有多个目录，请先确认唯一版本`)
  const source = await realpath(join(root, matches[0].name))
  const rootReal = await realpath(root)
  const rel = relative(rootReal, source)
  if (!rel || rel.startsWith('..' + sep) || rel === '..' || isAbsolute(rel)) throw new Error('本地交付镜像路径越出交付根')

  const files = []
  async function walk(dir) {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      if (e.name === '.DS_Store' || e.name === 'Thumbs.db' || e.name === 'desktop.ini') continue
      const abs = join(dir, e.name)
      const st = await lstat(abs)
      if (st.isSymbolicLink()) throw new Error(`交付目录含符号链接，拒绝上云：${abs}`)
      if (st.isDirectory()) await walk(abs)
      else if (st.isFile()) files.push({ path: abs, relative: relative(source, abs).replace(/\\/g, '/') })
    }
  }
  await walk(source)
  if (files.length === 0) throw new Error(`本地交付镜像目录是空的：${source}`)
  return { source, caseDirName: matches[0].name, files }
}

function cardFor({ source, cloudPath, files, planSummary, operationRef, planHash, expiresAt }) {
  return [
    `【待确认】上传交付物（${files.length} 个文件）`,
    `· 对象：${source} → ${cloudPath}`,
    '· 选项：仅新增；不删除或覆盖云端已有文件（同名任务已存在时新建时间戳版本目录）',
    `· 影响：在智能体专属云盘目录新增 ${files.length} 个文件`,
    '回复“确认”后执行；也可以告诉我要调整的地方。',
    '',
    `计划：${planSummary}`,
    `计划编号：${operationRef}`,
    `校验码：${planHash}`,
    ...(expiresAt ? [`有效期至：${expiresAt}`] : []),
  ].join('\n')
}

/**
 * 只读步骤：读台账、本地镜像和云盘目录，生成并冻结一份待确认计划；不写云端。
 */
export async function prepareCloudSync({ caseNo, signal } = {}) {
  // C9：先验真实落账的验收结论，再被当前 D7 硬闸拦住；两步都不启动外部 CLI。
  await assertReleaseAllowed({ home: corpsHome(), caseNo: String(caseNo || ''), channel: 'cloud' })
  assertCloudUploadAllowed()
  const { source, caseDirName, files } = await sourceFilesFor(caseNo)
  const root = await listFolder({ rootScope: 'dedicated' }, { signal })
  if (!root.folderRef) throw new Error('云盘没有返回专属根 folderRef；未生成计划')
  const steps = []
  const mkdirStep = (parentRef, name) => {
    const n = steps.length + 1
    steps.push(`files mkdir --parentRef ${parentRef} --name ${quotedStepValue(name)}`)
    return n
  }
  let parentRef = root.folderRef
  let childItems = root.items
  let destRef = ''
  for (const name of ['数字军团交付物']) {
    const existing = folderItem(childItems, name)
    if (existing) {
      parentRef = existing.folderRef
      const listed = await listFolder({ folderRef: parentRef }, { signal })
      childItems = listed.items
      if (listed.folderRef) parentRef = listed.folderRef
    } else {
      const n = mkdirStep(parentRef, name)
      parentRef = `?step${n}.folderRef`
      childItems = null
    }
  }
  let finalName = caseDirName
  const existingCase = childItems ? folderItem(childItems, caseDirName) : null
  if (existingCase) {
    const listed = await listFolder({ folderRef: existingCase.folderRef }, { signal })
    if (listed.items.length === 0) {
      destRef = listed.folderRef || existingCase.folderRef
    } else {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
      finalName = `${caseDirName}-V${stamp}`
      if (folderItem(childItems, finalName)) throw new Error(`云盘已存在同名版本目录 ${finalName}，请一分钟后再准备`)
      const n = mkdirStep(parentRef, finalName)
      destRef = `?step${n}.folderRef`
    }
  } else {
    const n = mkdirStep(parentRef, caseDirName)
    destRef = `?step${n}.folderRef`
  }

  for (const f of files) {
    steps.push(`files upload --localFile ${quotedStepValue(f.path)} --destinationRef ${destRef} --overwritePolicy reject`)
  }
  if (steps.length === 0) throw new Error('没有可执行的云盘步骤')
  const env = assertEnvelope(await runApi('cm_cloud_cli_api.py', [
    'orchestrate', ...steps.flatMap(s => ['--step', s]), '--profile', 'default', '--format', 'json',
  ], { signal, timeoutMs: 240000 }), '生成上云计划')
  if (env.status !== 'CONFIRMATION_REQUIRED' || !env.data?.operationRef || !env.data?.planHash) {
    throw new Error(`生成上云计划没有返回待确认状态：${env.status || 'UNKNOWN'} ${failText(env, '')}`.trim())
  }
  const pathParts = Array.isArray(root.env.data?.path) ? root.env.data.path : []
  const cloudPath = '/' + [...pathParts, '数字军团交付物', finalName].join('/')
  const planSummary = env.data.plan?.summary || `共 ${files.length} 步`
  return {
    action: 'prepare',
    status: 'confirmation_required',
    operationRef: env.data.operationRef,
    planHash: env.data.planHash,
    expiresAt: env.data.expiresAt || '',
    planSummary,
    steps: (env.data.plan?.steps || []).map(s => s.label || s.summary || s.commandId).filter(Boolean),
    source,
    cloudPath,
    files,
    message: cardFor({
      source, cloudPath, files, planSummary,
      operationRef: env.data.operationRef,
      planHash: env.data.planHash,
      expiresAt: env.data.expiresAt || '',
    }),
  }
}

/**
 * 用户明确回复「确认」后才调用：同一次工具调用内 confirm + execute。
 * confirmToken 只存在这个函数的局部变量里，不回传、不落盘。
 */
export async function confirmCloudSync({ caseNo, operationRef, planHash, signal } = {}) {
  if (!caseNo) throw new Error('确认需要原计划的 case_no，不能只凭 operation_ref 执行')
  if (!operationRef || !planHash) throw new Error('确认需要原计划的 operation_ref 和 plan_hash')
  // 不信任计划卡片或调用方口令：先回查该单确有有效验收结论，再过 D7 硬闸。
  await assertReleaseAllowed({ home: corpsHome(), caseNo: String(caseNo), channel: 'cloud' })
  assertCloudUploadAllowed()
  const confirmed = assertEnvelope(await runApi('cm_cloud_operation_api.py', [
    'confirm', '--operation-ref', String(operationRef), '--plan-hash', String(planHash),
    '--confirmation', 'CONFIRM', '--profile', 'default', '--format', 'json',
  ], { signal, timeoutMs: 120000 }), '确认上云计划')
  if (confirmed.status !== 'SUCCESS') {
    throw new Error(`确认未成功（${confirmed.status || 'UNKNOWN'}）：${failText(confirmed)}；若计划已过期请重新准备，不要重复确认`)
  }
  const token = confirmed.data?.confirmToken
  if (!token) throw new Error('确认回执里没有 confirmToken，未执行；不要重复确认')
  const executed = await runApi('cm_cloud_operation_api.py', [
    'execute', '--operation-ref', String(operationRef), '--confirm-token', String(token),
    '--profile', 'default', '--format', 'json',
  ], { signal, timeoutMs: 600000 })
  if (!['SUCCESS', 'PARTIAL_FAILED', 'FAILED', 'RUNNING', 'UNKNOWN'].includes(executed.status)) {
    throw new Error(`执行返回未知状态：${executed.status || 'UNKNOWN'}；请用操作编号查询，不要重放`)
  }
  if (executed.status === 'SUCCESS') {
    return { action: 'confirm', status: 'success', operationRef, message: `云盘上传回执：SUCCESS。\n${resultText(executed)}` }
  }
  if (executed.status === 'RUNNING' || executed.status === 'UNKNOWN') {
    return {
      action: 'confirm', status: 'running', operationRef,
      message: `上传结果未确认（${executed.status}）。请用 operation_ref 查询状态，不要重新确认或重放写操作。\n${resultText(executed)}`,
    }
  }
  return { action: 'confirm', status: 'failed', operationRef, message: `上传失败（${executed.status}）：${failText(executed)}\n${resultText(executed)}` }
}

function resultText(env) {
  const steps = env.data?.steps
  if (!Array.isArray(steps) || steps.length === 0) return ''
  return steps.map(s => {
    const label = s.label || `步骤 ${s.index ?? ''}`
    return `- ${label}：${s.status}${s.error ? '（' + failText({ error: s.error }, '') + '）' : ''}`
  }).join('\n')
}

/** 回执未决或超时后只读查询；不重试 confirm/execute。 */
export async function checkCloudSync({ operationRef, signal } = {}) {
  if (!operationRef) throw new Error('查询需要 operation_ref')
  const env = assertEnvelope(await runApi('cm_cloud_operation_api.py', [
    'status', '--operation-ref', String(operationRef), '--profile', 'default', '--format', 'json',
  ], { signal, timeoutMs: 120000 }), '查询上云状态')
  return { action: 'status', status: String(env.status || 'UNKNOWN').toLowerCase(), operationRef, message: `云盘操作状态：${env.status || 'UNKNOWN'}\n${resultText(env)}` }
}
