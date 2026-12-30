/**
 * 军团运行时插件（治理 v3，第 2 批）。
 *
 * 工具只挂在管家预设。流程状态只有 CASE_STATES 五值；验收结论独立落
 * checks/reviews，不再用「行 / 不行 / 在办 / 已停」冒充流程状态。
 * 关键写路径全部持文件锁并串行，台账与 Git 是同一口径。
 */
import { readFile, writeFile, mkdir, stat, lstat, realpath } from 'node:fs/promises'
import { existsSync, statSync, readFileSync } from 'node:fs'
import { join, isAbsolute, relative, resolve, extname, dirname } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { publishDeliverable, cloudRoot } from './publisher.js'
import { prepareCloudSync, confirmCloudSync, checkCloudSync } from './cloud.js'
import { ingestKnowledgeEntry } from './knowledge.js'
import {
  withCorpsLock, readCorpsState, writeCorpsState, isInside, canonicalPath, appendAuditEvent,
  CASE_STATES, CHECK_RESULTS, REVIEW_RESULTS, STATE_VERSION,
} from './runtime.js'
import { renderReport } from './report.js'
import { repairTool } from './repair.js'
import { CORPS_PRESETS } from './presets.js'
import { DELIVERABLE_TEXT_EXTENSIONS, inspectDeliverableText } from './deliverable-check.js'
import { approvalCanonical, deliveryApprovalObject, deliveryApprovalDigest, validDeliveryApproval } from './approval-receipt.js'
import {
  ensureCaseWorktree,
  findCaseWorktree,
  isGitWorktreeHome,
  mapTaskToWorktree,
  integrateCaseWorktree,
  discardCaseWorktree,
  findAcceptedMerge,
  assertMainReady,
  commitLedgerChange,
} from './worktree.js'

export const name = '@local/dsh-digital-corps'
export const inject = ['subagents', 'agents', 'systemPrompt', 'tools', 'agentPresets']

const CORPS_HOME_DEFAULT = '<CORPS_HOME>'
const READONLY_POSTS = new Set(['dc-12', 'dc-13', 'dc-14', 'dc-15', 'dc-17'])
const STAFF_LABELS = new Map(
  CORPS_PRESETS.map((preset) => [preset?.config?.id, preset?.config?.name]).filter(([id, label]) => id && label),
)
const NEW_CASE_RE = /^RQ-\d{8}-\d{2}-[A-Za-z0-9]+$/
const BRAND_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/
const PXF_NODES = ['卖点表', '脚本', '低清校样', '成片']

function staffLabel(post) { return STAFF_LABELS.get(String(post)) || String(post) }
function activeHolds(state, caseNo) {
  const id = String(caseNo)
  return Object.values(state?.stops || {}).filter((stop) => stop && stop.status === 'held'
    && (String(stop.caseNo) === id || (Array.isArray(stop.caseNos) && stop.caseNos.map(String).includes(id))))
}
function holdMessage(stop, operation) {
  return `${operation}: ${stop.caseNo} 正被停令 ${stop.id} 冻结（原因：${stop.reason}）。`
    + '只有创始人明确决定放行并调用 corps_reopen 解除后才可继续；不得绕过、重开或换单重派。'
}
function readonlyNote(post) {
  return READONLY_POSTS.has(String(post))
    ? `\n注意：${post} 是只读岗；需落盘的交付物要派可写岗主责。`
    : ''
}
// GG-04：批准对象用稳定的 JSON 摘要绑定；回执随已签名 state 落账。
function approvalStateDigest(state) {
  const { _integrity: _ignored, ...payload } = state
  return createHash('sha256').update(approvalCanonical(payload), 'utf8').digest('hex')
}
function approvalService(ctx) {
  const service = (typeof ctx.get === 'function' ? ctx.get('approval') : undefined) ?? ctx.approval
  if (!service || typeof service.request !== 'function') {
    throw new Error('GG-04: 宿主 approval 服务不可用，无法核验创始人真实批准；拒绝放行')
  }
  return service
}
// GG-13：创始人验收批准绑定的是“哪一轮独立复核 + 哪一份产物的字节”。状态版本在
// 落审批回执时会变化，因此不能拿 stateDigest 充当对象摘要；用独立的对象摘要，
// 并在结单前从工作树重新计算，产品在批准后被改动、批准过期/重复消费都会失效。
// GG-13-PXF：四个对外节点必须有 DC-01-01 会话写下的通过记录，而且评审时
// 看到的字节必须与当前待结单快照一致。换了产物或只改一个字节，旧结论失效。
function pxfGate(c, inspection) {
  const actual = new Map((inspection || []).map((item) => [String(item.rel).replace(/\\/g, '/'), String(item.digest)]))
  const records = Array.isArray(c?.pxfReviews) ? c.pxfReviews : []
  const missing = []
  const passed = []
  for (const node of PXF_NODES) {
    const ok = [...records].reverse().find((record) => record
      && record.schema === 'corps-pxf-review/v1'
      && record.node === node
      && record.verdict === '通过'
      && record.reviewer?.preset === 'dc-01-01'
      && record.reviewer?.agentId
      && record.artifact?.sha256
      && actual.get(String(record.artifact?.rel || '').replace(/\\/g, '/')) === String(record.artifact.sha256))
    if (ok) passed.push({ node, reviewId: ok.id, artifact: ok.artifact?.rel, sha256: ok.artifact?.sha256 })
    else missing.push(node)
  }
  return { ok: missing.length === 0, missing, passed }
}
function corpsHome() {
  return process.env.DSH_CORPS_HOME
    ? String(process.env.DSH_CORPS_HOME).replace(/[\\/]+$/, '')
    : CORPS_HOME_DEFAULT
}
function ledgerPath() { return `${corpsHome()}/org/knowledge/05-台账.md` }
function deliverablesRoot() { return resolve(corpsHome(), 'org', 'deliverables') }

function assertProcessDeliveryPath(deliverTo) {
  if (!deliverTo) return
  const root = deliverablesRoot()
  const target = resolve(String(deliverTo))
  const rel = relative(root, target)
  if (!rel || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) {
    throw new Error(`process delivery folder must be a task folder inside ${root}; got ${deliverTo}`)
  }
}
function assertTaskPath(deliverTo) {
  if (!isInside(deliverablesRoot(), resolve(String(deliverTo)))) {
    throw new Error(`corps_deliver: deliver_to must be a task folder inside ${deliverablesRoot()}; got ${deliverTo}`)
  }
}
function assertBrandTaskPath(home, deliverTo, brandCode) {
  if (!brandCode || !BRAND_RE.test(String(brandCode))) throw new Error('品牌代码缺失或非法；不得开单')
  const root = resolve(home, 'org', 'deliverables', String(brandCode))
  const target = resolve(String(deliverTo))
  if (!isInside(root, target) || target === root) {
    throw new Error(`交付目录必须是 ${root} 下的本任务目录（v3 §29.6：org/deliverables/<品牌代码>/...）`)
  }
}

/** 从注册表动态读「在营」品牌，不把 VIBESOUL 写死在代码里。 */
async function readActiveBrands(home) {
  const file = join(home, 'org', 'knowledge', '品牌注册表.md')
  const text = await readFile(file, 'utf8').catch(() => { throw new Error(`品牌注册表不存在：${file}`) })
  const set = new Set()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trimStart().startsWith('|')) continue
    const c = line.split('|')
    if (c.length < 5) continue
    const code = c[1].trim().replace(/`/g, '')
    const status = c[3].replace(/\*/g, '').trim()
    if (BRAND_RE.test(code) && status === '在营') set.add(code)
  }
  if (set.size === 0) throw new Error('品牌注册表没有「在营」品牌；按 v3 §29 不得开单')
  return set
}

/** 从 17-岗位激活名单.md 动态读激活岗位。 */
async function readActivePosts(home) {
  const file = join(home, 'org', 'knowledge', '17-岗位激活名单.md')
  const text = await readFile(file, 'utf8').catch(() => { throw new Error(`岗位激活名单不存在：${file}`) })
  const set = new Set()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trimStart().startsWith('|')) continue
    const c = line.split('|')
    if (c.length < 8) continue
    const code = c[1].replace(/`/g, '').trim()
    const status = c[5].replace(/\*/g, '').trim()
    if (/^DC-\d{2}(?:-\d{2})?$/.test(code) && status === '激活') set.add(code)
  }
  if (set.size === 0) throw new Error('岗位激活名单没有激活岗位；不得派工')
  return set
}
async function assertActivePost(home, post) {
  const active = await readActivePosts(home)
  // 预设 ID 用小写（dc-05），激活名单用大写（DC-05）；只在比较时归一化，
  // 台账和 runtime 仍保留调用方传入的 preset id。
  if (!active.has(String(post).toUpperCase())) {
    throw new Error(`corps_hire: ${post} 不在当前激活名单（${[...active].join(', ')}）；休眠/未知岗位不得派工。按 v3 §10.4 先走激活流程`)
  }
}

/** 11 列台账的本体行：编号…交付路径|截止|派工计划|产物清单|流程状态|验收结论。 */
function ledgerRecord(text, caseNo, owner = 'corps_deliver') {
  const lines = text.split(/\r?\n/)
  const at = lines.findIndex(l => l.trimStart().startsWith('|') && l.includes('`' + caseNo + '`') && !l.includes('（示例）'))
  if (at < 0) throw new Error(`${owner}: case ${caseNo} not found in the ledger; register the row first`)
  // 11 个单元格加首尾两个空段，split('|') 长度为 13。
  if (lines[at].split('|').length !== 13) {
    throw new Error(`${owner}: ledger row ${at + 1} is not 11 columns; migrate the ledger to governance v3 first`)
  }
  const cells = lines[at].split('|')
  const pathCell = (cells[6] || '').trim().replace(/^`|`$/g, '')
  return {
    lines, at, cells, pathCell,
    planCell: (cells[8] || '').trim(), productsCell: (cells[9] || '').trim(),
    status: (cells[10] || '').trim(), conclusion: (cells[11] || '').trim(),
  }
}
function assertDeliverMatchesLedger(record, deliverTo) {
  const root = deliverablesRoot()
  const target = resolve(String(deliverTo))
  const recorded = record.pathCell.replace(/^`|`$/g, '').trim()
  if (!recorded || recorded.includes('、')) return
  const resolved = isAbsolute(recorded) ? resolve(recorded) : resolve(corpsHome(), recorded)
  if (isInside(root, resolved) && resolved !== target) {
    throw new Error(`deliver_to ${target} does not match the ledger path ${resolved}; pass the task folder recorded by corps_open`)
  }
}
async function exists(path) { try { await stat(path); return true } catch { return false } }

async function hasReparsePoint(path) {
  let current = resolve(String(path))
  for (;;) {
    const info = await lstat(current).catch(() => null)
    if (!info) return true
    if (info.isSymbolicLink()) return true
    const parent = dirname(current)
    if (parent === current) return false
    current = parent
  }
}

/** GG-12：交付前核登记产物、文本机械巡检与实物 SHA-256；任何一项失败都不得进入合入/发布。 */
async function validateDeliveryProducts({ taskDir, mainTaskDir, products, ledgerText }) {
  const expectedDir = resolve(taskDir)
  const realDir = await realpath(expectedDir).catch(() => null)
  // Git/PowerShell may return an 8.3 alias for the same directory. Compare the
  // canonical spelling, but still reject a symlink/junction anywhere on the path.
  if (!realDir || canonicalPath(expectedDir).toLowerCase() !== realDir.toLowerCase() || await hasReparsePoint(expectedDir)) {
    throw new Error(`GG-12: 本单任务目录含符号链接或已不可读，拒绝交付：${taskDir}`)
  }
  const inspected = []
  for (const [i, product] of (products || []).entries()) {
    const mainPath = resolve(String(product?.path || ''))
    if (!product?.path || !isInside(mainTaskDir, mainPath)) {
      throw new Error(`GG-12: products[${i}] 登记路径不在本单任务目录内，拒绝交付`)
    }
    const rel = relative(mainTaskDir, mainPath)
    const diskPath = resolve(taskDir, rel)
    if (!isInside(taskDir, diskPath)) throw new Error(`GG-12: products[${i}] 路径越出本单任务目录：${rel}`)
    let info
    try { info = await lstat(diskPath) } catch { throw new Error(`GG-12: products[${i}] ${rel} 实物不存在，拒绝交付`) }
    if (info.isSymbolicLink()) throw new Error(`GG-12: products[${i}] ${rel} 是符号链接，拒绝交付`)
    if (!info.isFile()) throw new Error(`GG-12: products[${i}] ${rel} 不是普通文件，拒绝交付`)
    const realFile = await realpath(diskPath).catch(() => null)
    if (!realFile || !isInside(realDir, realFile)) throw new Error(`GG-12: products[${i}] ${rel} 实体越出本单任务目录，拒绝交付`)
    const bytes = await readFile(diskPath)
    const digest = createHash('sha256').update(bytes).digest('hex')
    const textChecked = DELIVERABLE_TEXT_EXTENSIONS.has(extname(diskPath).toLowerCase())
    if (textChecked) {
      const checked = inspectDeliverableText(bytes.toString('utf8'), ledgerText)
      if (checked.failures.length) {
        throw new Error(`GG-12: products[${i}] ${rel} 机械巡检不通过：${checked.failures.join('；')}`)
      }
    }
    const expected = String(product.sha256 || '').toLowerCase()
    if (expected && expected !== digest) {
      throw new Error(`GG-12: products[${i}] ${rel} SHA-256 与产物清单不符（登记 ${expected}，实物 ${digest}）`)
    }
    inspected.push({ product, rel, digest, textChecked })
  }
  return inspected
}

async function saveLedgerWithCommit(home, ledger, text, message) {
  const state = await readCorpsState(home)
  state.pendingLedger = { message, startedAt: new Date().toISOString() }
  await writeCorpsState(home, state)
  await writeFile(ledger, text, 'utf8')
  const committed = await commitLedgerChange(home, message)
  const after = await readCorpsState(home)
  delete after.pendingLedger
  await writeCorpsState(home, after)
  return committed
}
async function recoverPendingLedger(home) {
  const state = await readCorpsState(home)
  if (!state.pendingLedger) return null
  const committed = await commitLedgerChange(home, state.pendingLedger.message)
  delete state.pendingLedger
  await writeCorpsState(home, state)
  return committed
}

/** 状态先落 runtime，再把流程状态/验收结论同步到 11 列台账；两者都走锁。 */
async function writeLedgerState(home, state, caseNo, message) {
  await writeCorpsState(home, state)
  const ledger = ledgerPath()
  const text = await readFile(ledger, 'utf8')
  const record = ledgerRecord(text, caseNo)
  const c = state.cases[caseNo]
  record.cells[10] = ` ${c.status} `
  record.cells[11] = ` ${String(c.conclusion || '待验收').replace(/\|/g, '｜').replace(/\r?\n/g, ' ')} `
  record.lines[record.at] = record.cells.join('|')
  return saveLedgerWithCommit(home, ledger, record.lines.join('\n'), message)
}

function textList(v) {
  return Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim()) ? v.map(x => x.trim()) : null
}

function readingFileVersion(abs) {
  // Git 的 clean filter 在 Windows 上会把工作树 CRLF 归一化为仓库中的 LF。
  // 必读清单在 main 登记、到本单工作树复核，两边要按 Git 的文本版本口径
  // 计算同一份内容摘要；换行差异不代表文件版本变化，任何正文差异仍会失配。
  const canonical = Buffer.from(readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'), 'utf8')
  return { sha256: createHash('sha256').update(canonical).digest('hex'), bytes: canonical.length }
}

/** §31 开工前必读清单：不是装饰字段。每项必须是在仓库内真实存在的文件，且说明为什么读。 */
function preReadingList(v, repoRoot = corpsHome()) {
  const root = resolve(repoRoot)
  if (!Array.isArray(v) || v.length === 0) throw new Error('派工计划缺 preReading 开工前必读清单；未列不得开工')
  return v.map((x, i) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error(`preReading[${i}] 必须是 { path, why } 对象`)
    const itemPath = typeof x.path === 'string' ? x.path.trim() : ''
    const why = typeof x.why === 'string' ? x.why.trim() : ''
    if (!itemPath || !why) throw new Error(`preReading[${i}] 必须同时写 path 与 why`)
    if (isAbsolute(itemPath) || /^[A-Za-z]:[\\/]/.test(itemPath) || itemPath.split(/[\\/]/).includes('..')) {
      throw new Error(`preReading[${i}].path 必须是仓库内相对路径：${itemPath}`)
    }
    const abs = resolve(root, itemPath)
    if (!isInside(root, abs)) throw new Error(`preReading[${i}].path 越出仓库：${itemPath}`)
    if (!existsSync(abs)) throw new Error(`preReading[${i}].path 不存在：${itemPath}`)
    if (!statSync(abs).isFile()) throw new Error(`preReading[${i}].path 必须是文件：${itemPath}`)
    // GG-10：登记清单时同时绑定当时文件内容的摘要与字节数；后续派工
    // 必须用真实文件重新计算并核对，不能把清单当作纯文本备注。
    return { path: itemPath, why, ...readingFileVersion(abs) }
  })
}

function assertRegisteredPreReading(plan, repoRoot, where) {
  const actual = preReadingList(plan.preReading, repoRoot)
  for (let i = 0; i < plan.preReading.length; i++) {
    const registered = plan.preReading[i] || {}
    if (!/^[0-9a-f]{64}$/i.test(String(registered.sha256 || '')) || !Number.isInteger(registered.bytes)) {
      throw new Error(`GG-10: 派工计划 preReading[${i}] 未登记文件版本；须重新开单登记`)
    }
    if (registered.sha256 !== actual[i].sha256 || registered.bytes !== actual[i].bytes) {
      throw new Error(`GG-10: ${where} 必读文件版本与登记不一致：${registered.path}；拒绝派工，须重新登记`)
    }
  }
  return actual
}

/** 派工计划与产物清单是开单门禁：所有字段必须显式登记，缺一项就不得开单。 */
function parsePlan(raw, deliverTo, repoRoot = corpsHome()) {
  let p
  try { p = typeof raw === 'string' ? JSON.parse(raw) : raw } catch (e) { throw new Error(`plan_json 不是合法 JSON：${e.message}`) }
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('plan 必须是对象')
  const goal = typeof p.goal === 'string' ? p.goal.trim() : ''
  if (!goal) throw new Error('派工计划缺 goal')
  if (!Array.isArray(p.steps) || p.steps.length === 0) throw new Error('派工计划缺 steps（至少一步）')
  const ids = new Set()
  const steps = p.steps.map((s, i) => {
    if (!s || typeof s !== 'object') throw new Error(`steps[${i}] 必须是对象`)
    const id = typeof s.id === 'string' ? s.id.trim() : ''
    const what = typeof s.what === 'string' ? s.what.trim() : ''
    const post = typeof s.post === 'string' ? s.post.trim() : ''
    const output = typeof s.output === 'string' ? s.output.trim() : ''
    if (!id || !what || !post || !output) throw new Error(`steps[${i}] 必须有 id/what/post/output`)
    if (ids.has(id)) throw new Error(`steps id 重复：${id}`)
    ids.add(id)
    return { id, what, post, output }
  })
  if (!Array.isArray(p.dependencies)) throw new Error('派工计划必须显式给出 dependencies 数组（可为空）')
  const dependencies = textList(p.dependencies)
  if (!dependencies) throw new Error('dependencies 每项必须是非空单号字符串')
  for (const d of dependencies) {
    if (!/^RQ-\d{8}-\d{2}(?:-[A-Za-z0-9]+)?$/.test(d)) throw new Error(`依赖单号非法：${d}`)
  }
  if (!Array.isArray(p.parallel)) throw new Error('派工计划必须显式给出 parallel 数组')
  const parallel = p.parallel.map((g, i) => {
    const arr = Array.isArray(g) ? g : typeof g === 'string' ? [g] : null
    if (!arr || arr.length === 0 || arr.some(x => typeof x !== 'string' || !ids.has(x))) throw new Error(`parallel[${i}] 必须引用已登记 steps`)
    if (new Set(arr).size !== arr.length) throw new Error(`parallel[${i}] 有重复步骤`)
    return arr
  })
  // 每个步骤最多出现在一个并行组中；没有列出的步骤可按依赖顺序单独派工。
  const parallelSeen = new Set()
  for (const g of parallel) for (const id of g) {
    if (parallelSeen.has(id)) throw new Error(`parallel 分组互相覆盖：${id} 出现在多个并行组`)
    parallelSeen.add(id)
  }
  const pxfNodes = textList(p.pxfNodes) || []
  if (!PXF_NODES.every(n => pxfNodes.includes(n))) throw new Error(`pxfNodes 必须登记四个 PXF 必审节点：${PXF_NODES.join(' / ')}`)
  const founderApprovalNodes = textList(p.founderApprovalNodes) || []
  if (founderApprovalNodes.length === 0) throw new Error('founderApprovalNodes 至少登记一个需创始人批准的节点（无则不能开单）')
  const risks = Array.isArray(p.risks) ? textList(p.risks) : typeof p.risks === 'string' && p.risks.trim() ? [p.risks.trim()] : null
  if (!risks || risks.length === 0) throw new Error('派工计划缺 risks')
  const preReading = preReadingList(p.preReading, repoRoot)
  if (!Array.isArray(p.products) || p.products.length === 0) throw new Error('产物清单 products 不能为空')
  const target = resolve(String(deliverTo))
  const products = p.products.map((x, i) => {
    if (!x || typeof x !== 'object') throw new Error(`products[${i}] 必须是对象`)
    const keys = ['name', 'type', 'owner', 'path', 'templateVersion', 'acceptanceStatus', 'rightsStatus', 'sha256']
    for (const k of keys) if (typeof x[k] !== 'string') throw new Error(`products[${i}].${k} 必须是字符串（九列完整登记）`)
    if (typeof x.exists !== 'boolean') throw new Error(`products[${i}].exists 必须是布尔值`)
    const row = Object.fromEntries([...keys, 'exists'].map(k => [k, k === 'exists' ? x.exists : x[k].trim()]))
    if (!row.name || !row.type || !row.owner || !row.path || !row.templateVersion) throw new Error(`products[${i}] 九列字段不得为空`)
    if (!row.acceptanceStatus || !row.rightsStatus) throw new Error(`products[${i}] 必须写明验收状态和权利状态`)
    if (!/^([0-9a-f]{64})?$/i.test(row.sha256)) throw new Error(`products[${i}].sha256 必须是 64 位十六进制或空串`)
    // 相对路径以本单任务目录为基准；兼容按仓库根登记的 org/deliverables/... 写法，
    // 但不能把任务目录再次拼进去。只归一指向本单目标目录的仓库相对路径。
    let abs
    if (isAbsolute(row.path)) abs = resolve(row.path)
    else {
      const relTarget = relative(resolve(repoRoot), target).replace(/\\/g, '/').toLowerCase()
      const relGiven = row.path.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
      const repoRelative = Boolean(relTarget) && relTarget !== '..' && !relTarget.startsWith('../') && !isAbsolute(relTarget)
        && (relGiven === relTarget || relGiven.startsWith(relTarget + '/'))
      abs = resolve(repoRelative ? repoRoot : target, row.path)
    }
    if (!isInside(target, abs)) throw new Error(`products[${i}].path 必须位于本单任务目录内：${row.path}`)
    return { ...row, path: abs, exists: row.exists }
  })
  return {
    version: 1, goal, steps, dependencies, parallel, pxfNodes, founderApprovalNodes, risks, preReading, products,
    registeredAt: new Date().toISOString(),
  }
}

function assertCaseHasPlan(c) {
  if (!c || !c.plan || c.plan.version !== 1) throw new Error('本单没有已登记的派工计划（N6）；不得开工')
  if (!Array.isArray(c.products) || c.products.length === 0) throw new Error('本单没有已登记的产物清单；不得开工')
  if (!Array.isArray(c.plan.pxfNodes) || !PXF_NODES.every(n => c.plan.pxfNodes.includes(n))) throw new Error('派工计划未登记完整 PXF 节点；不得开工')
  if (!Array.isArray(c.plan.founderApprovalNodes) || c.plan.founderApprovalNodes.length === 0) throw new Error('派工计划未登记创始人批准节点；不得开工')
  assertRegisteredPreReading(c.plan, corpsHome(), '主工作区')
}
function isAcceptedState(c) {
  return c?.status === '已完成' && String(c.conclusion || '').startsWith('通过')
}
async function assertUpstreamAccepted(home, c) {
  // GG-05: 依赖只能来自已登记计划，且必须和当前单的依赖字段一致。
  // 不能把缺失/被清空的 dependencies 当成空数组（空数组的 every 恒真）。
  const planned = c?.plan?.dependencies
  if (!Array.isArray(planned)) throw new Error('GG-05: 无已登记的 dependencies 数组；不得派工')
  if (!Array.isArray(c.dependencies)) throw new Error('GG-05: 运行态 dependencies 缺失；不得派工')
  if (planned.length !== c.dependencies.length || planned.some((d) => !c.dependencies.includes(d))) {
    throw new Error('GG-05: 运行态 dependencies 与已登记计划不一致；不得派工')
  }
  for (const dep of planned) {
    const up = (await readCorpsState(home)).cases[dep]
    if (!up || !isAcceptedState(up) || !up.acceptedReviewId || !up.mergeCommit) {
      throw new Error(`上游单 ${dep} 尚未验收完成并合入 main；本单 ${c.caseNo || ''} 不得开工`)
    }
    const merged = await findAcceptedMerge(home, dep)
    if (!merged || merged.mergeCommit !== up.mergeCommit) {
      throw new Error(`上游单 ${dep} 无真实 main 合入证据；不得开工`)
    }
  }
}

function withDeliveryNote(order, caseNo, deliverTo, preReading = []) {
  const extra = []
  if (caseNo) extra.push(`单号：${caseNo}（写在交付物第一行）`)
  if (deliverTo) extra.push(`交付物目录：${deliverTo}（只写这一个本单任务目录，不要另建，也不要写移动云盘）`)
  if (Array.isArray(preReading) && preReading.length) {
    extra.push('开工前必读清单（逐项读完再开工；未读不得动手）：\n' + preReading.map((x, i) => `${i + 1}. ${x.path} — ${x.why}`).join('\n'))
  }
  if (extra.length === 0) return order
  return order.replace(/\s+$/, '') + '\n\n— 落盘要求 —\n' + extra.join('\n')
}
function leafOf(path) { const parts = String(path).split('/'); return parts[parts.length - 1] }
function reusable(entry) { return entry.mode === 'continuable' }
// 稀疏工作树只额外检两样东西：本单 deliver_to 目录（员工真正要写的地方）和
// plan.preReading 的每个必读文件（宿主门禁直接按工作树路径解析它们）。
export function sparseTaskPatterns(repoRoot, deliverTo, preReading = []) {
  const patterns = new Set()
  const relTask = relative(repoRoot, resolve(repoRoot, String(deliverTo || ''))).replace(/\\/g, '/').replace(/\/+$/, '')
  if (relTask && relTask !== '.' && !relTask.startsWith('..') && !isAbsolute(relTask)) patterns.add('/' + relTask + '/')
  for (const entry of Array.isArray(preReading) ? preReading : []) {
    const relPath = String(entry?.path || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
    if (relPath) patterns.add('/' + relPath)
  }
  return [...patterns]
}

export function apply(ctx, config = {}) {
  const posts = Array.isArray(config.posts) ? config.posts : []
  const maxDepth = Number.isFinite(config.maxDepth) ? config.maxDepth : 2
  const onlyTools = Array.isArray(config.onlyTools) ? new Set(config.onlyTools) : null
  const worktreeRoot = typeof config.worktreeRoot === 'string' ? config.worktreeRoot : ''
  const sparseCheckout = Array.isArray(config.sparseCheckout) ? config.sparseCheckout.map(String) : []
  const registerTool = (definition) => {
    if (onlyTools && !onlyTools.has(definition.name)) return
    ctx.tools.register(definition)
  }
  const caseOwners = new Map()
  let mutationQueue = Promise.resolve()
  function serialized(task) { const next = mutationQueue.then(task, task); mutationQueue = next.catch(() => {}); return next }
  // GG-08：停令用两层宿主闸收回写权限：(1) 给该会话追加持久化的
  // sandbox/mode=read-only；(2) 向 Cordis 根上下文的 unscoped tools.guard
  // 注册撤销闸。tools.guard 默认只覆盖调用者作用域；管家 scope 的闸不会
  // 自动覆盖在其它预置 scope 里运行的员工，所以这里必须取根上下文。
  // 停令表状态只经已签名 state 落账；根闸随本插件作用域释放。
  const revokedSessions = new Map()
  const readingGates = new Map()
  let readingPersistQueue = Promise.resolve()
  let readingGatesLoaded = false
  let readingGateLoadError = ''
  const knowledgeWriteBlocked = (execution) => {
    if (execution?.name === 'corps_knowledge_ingest') return undefined
    const name = String(execution?.name || '')
    if (!/(?:^|[_-])(?:write|edit|patch|delete|remove|move|rename|mkdir|copy|shell|bash|pwsh|powershell|exec|terminal|command)(?:[_-]|$)/i.test(name)) return undefined
    const values = []
    const collect = (value) => {
      if (typeof value === 'string') values.push(value)
      else if (Array.isArray(value)) value.forEach(collect)
      else if (value && typeof value === 'object') Object.values(value).forEach(collect)
    }
    collect(execution?.arguments)
    const mentionsLibrary = values.some((value) => {
      const normalized = String(value).replace(/\\/g, '/')
      return normalized.includes('org/knowledge/知识库')
    })
    return mentionsLibrary
      ? 'GG-06: 知识库条目的唯一写入口是 corps_knowledge_ingest；拒绝通过通用写工具/命令直接写入 org/knowledge/知识库。'
      : undefined
  }
  const cordisRoot = ctx[Symbol.for('cordis.root')]
  const guardHost = cordisRoot?.tools ?? ctx.tools
  if (typeof guardHost?.guard === 'function') {
    const disposeRevocationGuard = guardHost.guard((execution) => {
      const knowledgeDenied = knowledgeWriteBlocked(execution)
      if (knowledgeDenied) return knowledgeDenied
      const sessionId = String(execution?.agent?.session?.id || '')
      const stopId = sessionId ? revokedSessions.get(sessionId) : undefined
      if (stopId) {
        if (stopId.startsWith('GG-03-rollback:')) {
          return `GG-08: 会话 ${sessionId} 已受派工回滚保护 ${stopId} 强制冻结；写权限已收回，宿主拒绝此工具调用；该员工未完成派工，不会自动转派或恢复写权限。`
        }
        return `GG-08: 会话 ${sessionId} 已受停令 ${stopId} 强制冻结；写权限已收回，宿主拒绝此工具调用；仅创始人批准并由 corps_reopen 解冻后恢复。`
      }
      // GG-10：待在当前登记版本的实际 read 回执覆盖整份必读文件前，
      // 仅放行 read；它在宿主 guard 处拦截，不依赖模型自觉。
      return readingGateDenial(execution)
    })
    if (guardHost !== ctx.tools && typeof ctx.effect === 'function' && typeof disposeRevocationGuard === 'function') {
      ctx.effect(() => disposeRevocationGuard, 'corps: GG-08 root revocation guard')
    }
    if (typeof cordisRoot?.on === 'function' || typeof ctx.on === 'function') {
      const observeToolResult = (execution, result) => {
        try { recordReadingEvidence(execution, result) } catch { /* guard 仍会拒绝未覆盖的必读 */ }
      }
      // rc.5 的工人/独立复核会话位于各自 preset 作用域，ctx.on 收不到它们的
      // 工具结果；必须在根事件总线监听。重复的插件实例看到同一 callId 只记一次。
      const disposeEvidence = typeof cordisRoot?.on === 'function'
        ? cordisRoot.on('tools/result', observeToolResult)
        : ctx.on('tools/result', observeToolResult)
      if (typeof ctx.effect === 'function' && typeof disposeEvidence === 'function') {
        ctx.effect(() => disposeEvidence, 'corps: rc.5 tree read-evidence observer')
      }
    }
  }
  function revocationKey(id, live) { return String(live?.session?.id || live?.id || id) }
  function effectiveSandboxMode(policy, session) {
    if (typeof policy.resolve === 'function') {
      const resolved = policy.resolve({ session })
      if (resolved && typeof resolved.mode === 'string') return resolved.mode
    }
    const override = policy.overrideOf(session)
    if (typeof override === 'string') return override
    throw new Error('sandboxPolicy 没有可读回的执行模式')
  }
  function stopSettleMs() {
    const raw = Number(process.env.DSH_CORPS_STOP_SETTLE_MS)
    if (Number.isFinite(raw) && raw >= 0) return Math.min(raw, 30000)
    return 3000
  }
  async function waitForWorkerInactive(id, timeoutMs) {
    const deadline = Date.now() + Math.max(0, timeoutMs)
    for (;;) {
      const live = ctx.agents?.get?.(id)
      const observed = String(live?.status ?? 'unknown')
      if (observed !== 'running' && observed !== 'unknown') return { observed, inactive: true }
      if (Date.now() >= deadline) return { observed, inactive: false }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, Math.max(1, Math.min(20, deadline - Date.now()))))
    }
  }
  // 进程内重启/热重载后，从已签名 state 的仍生效停令恢复宿主 guard。
  void (async () => {
    try {
      const state = await readCorpsState(corpsHome())
      for (const [stopId, stop] of Object.entries(state.stops || {})) {
        if (stop?.status !== 'held' || !Array.isArray(stop.revocations)) continue
        for (const rev of stop.revocations) {
          if (rev?.writeRevoked && rev.sessionId) revokedSessions.set(String(rev.sessionId), stopId)
        }
      }
    } catch { /* state 读取门禁会在实际工具调用时报告完整错误；持久 read-only 仍由宿主执行 */ }
  })()
  // 进程内重启后恢复仍在待读的会话闸；文件内容版本在每次 guard 时重新核对。
  void (async () => {
    try {
      const state = await readCorpsState(corpsHome())
      for (const gate of Object.values(state.readingGates || {})) {
        if (gate?.sessionId && gate?.caseNo && gate?.status && Array.isArray(gate.required)) {
          readingGates.set(String(gate.sessionId), gate)
        }
      }
    } catch (error) {
      // 读不到已签名的阅读闸时保持 fail-closed，不能凭空内存表放行写入。
      readingGateLoadError = String(error?.message || error)
    } finally {
      readingGatesLoaded = true
    }
  })()
  function assertPost(post) {
    if (posts.length > 0 && !posts.includes(post)) throw new Error(`unknown post ${JSON.stringify(post)}; known posts: ${posts.join(', ')}`)
  }
  function sandboxPolicy() { return (typeof ctx.get === 'function' ? ctx.get('sandboxPolicy') : undefined) ?? ctx.sandboxPolicy }
  function requireSandboxPolicy() {
    const policy = sandboxPolicy()
    if (!policy || typeof policy.overrideOf !== 'function') {
      throw new Error('GG-03: sandboxPolicy 不可用；拒绝派工（fail-closed）')
    }
    return policy
  }
  function confineWorker(workerId, post) {
    const policy = requireSandboxPolicy(); const worker = ctx.agents.get(workerId); const session = worker?.session
    if (!session) throw new Error('GG-03: worker session 不可用，无法收紧写权限；拒绝派工（fail-closed）')
    // GG-13: the post registry is the authority for worker-side writes.  A
    // read-only post must stay read-only even though its fs tool is mounted to
    // read evidence; the old implementation wrote workspace-write for every
    // post and made READONLY_POSTS only a note.
    const wantedMode = READONLY_POSTS.has(String(post || '')) ? 'read-only' : 'workspace-write'
    try {
      if (policy.overrideOf(session) !== wantedMode) session.append('sandbox/mode', { mode: wantedMode })
      if (policy.overrideOf(session) !== wantedMode) throw new Error(`沙箱读回不是 ${wantedMode}`)
      return wantedMode
    } catch (e) { throw new Error('GG-03: 写权限限制失败；拒绝派工（fail-closed）: ' + (e?.message || String(e))) }
  }
  // GG-03-D1：新员工在权限收紧之前只能收到这个无任务内容的握手，不能收到
  // 订单。一旦收紧或订单投递失败，立即撤销写权限、按宿主祖先权限中断并
  // dispose 本次激活；即使宿主拒绝中断，也保留 guard 撤销标记并如实报告。
  async function abortNewWorker(started, sender, cause) {
    const childId = String(started?.childId ?? '')
    const cleanup = []
    const rollbackId = `GG-03-rollback:${childId}`
    if (childId) {
      try { revokedSessions.set(revocationKey(childId, ctx.agents?.get?.(childId)), rollbackId) } catch {}
      try {
        const session = ctx.agents?.get?.(childId)?.session
        if (session && typeof session.append === 'function') session.append('sandbox/mode', { mode: 'read-only' })
      } catch (error) { cleanup.push('revoke: ' + (error?.message || String(error))) }
    }
    let interrupted = false
    try {
      if (typeof ctx.subagents?.interrupt !== 'function') throw new Error('宿主没有 subagents.interrupt')
      await Promise.resolve(ctx.subagents.interrupt(childId, { kind: 'ancestor', agent: sender }))
      interrupted = true
    } catch (error) { cleanup.push('interrupt: ' + (error?.message || String(error))) }
    let disposed = false
    try {
      if (typeof started?.dispose !== 'function') throw new Error('激活句柄没有 dispose')
      await Promise.resolve(started.dispose())
      disposed = true
    } catch (error) { cleanup.push('dispose: ' + (error?.message || String(error))) }
    let inactive = false
    if (childId && (interrupted || disposed)) inactive = (await waitForWorkerInactive(childId, stopSettleMs())).inactive
    const suffix = cleanup.length ? `; 清理未完全成功: ${cleanup.join('; ')}` : ''
    throw new Error(`GG-03: 新员工权限建立/订单投递失败，已拒绝派工（fail-closed）: ${cause}; interrupt=${interrupted} dispose=${disposed} inactive=${inactive} write_revoked=${Boolean(childId)}${suffix}`)
  }
  function assertPresetCaller(exec, expected, gate) {
    const presets = (typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined) ?? ctx.agentPresets
    if (!presets || typeof presets.presetForSession !== 'function') {
      throw new Error(`${gate}: 宿主 agentPresets 不可用，无法验证岗位身份；拒绝写入`)
    }
    const session = exec?.agent?.session
    if (!session) throw new Error(`${gate}: 调用者没有宿主会话，无法验证岗位身份；拒绝写入`)
    const recorded = presets.presetForSession(session)
    if (recorded !== expected) {
      throw new Error(`${gate}: 当前会话的宿主预置为 ${String(recorded)}，仅 ${expected} 可写入；拒绝`)
    }
    if (typeof presets.composedPreset === 'function' && exec.agent.ctx) {
      const composed = presets.composedPreset(exec.agent.ctx)
      if (composed !== expected) {
        throw new Error(`${gate}: 当前 Agent 的组合预置为 ${String(composed)}，与 ${expected} 不符；拒绝写入`)
      }
    }
    return recorded
  }
  function assertDc12Caller(exec) {
    return assertPresetCaller(exec, 'dc-12', 'GG-01')
  }
  function disposeObservation(observed) {
    if (!observed) return
    for (const dispose of [() => observed.dispose?.(), () => observed[Symbol.dispose]?.()]) {
      try { const result = dispose(); if (result?.catch) result.catch(() => {}) } catch {}
    }
  }
  async function readDurablePreset(sessionId, signal) {
    const query = ctx.get?.('sessionQuery') ?? ctx.sessionQuery
    const projections = ctx.get?.('sessionProjections') ?? ctx.sessionProjections
    if (!query || typeof query.observeSession !== 'function') throw new Error('GG-07: 宿主没有 sessionQuery，无法只读取回冷成员的岗位；拒绝续派')
    const observed = await query.observeSession(sessionId, { signal, projectionMode: 'all' })
    try {
      let values = observed?.projections?.values
      if (!values && projections && typeof projections.getProjections === 'function') {
        values = projections.getProjections(observed.data, ['agentPreset'])?.values
      }
      if (!values || !Object.prototype.hasOwnProperty.call(values, 'agentPreset')) throw new Error('GG-07: 宿主没有返回已保存的 agentPreset 投影；拒绝续派')
      return values.agentPreset ?? null
    } finally { disposeObservation(observed) }
  }
  async function assertContinuablePost(targetId, requestedPost, state, signal) {
    const remembered = state.members[targetId]?.post
    if (!remembered) throw new Error(`GG-07: 成员 ${targetId} 没有已登记的岗位；拒绝续派`)
    if (remembered !== requestedPost) {
      throw new Error(`GG-07: 成员 ${targetId} 已登记岗位 ${remembered}，续派不得改写为 ${requestedPost}；拒绝派工`)
    }
    const presets = (typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined) ?? ctx.agentPresets
    if (!presets || typeof presets.presetForSession !== 'function') {
      throw new Error('GG-07: 宿主 agentPresets 不可用，无法读回成员真实岗位；拒绝续派')
    }
    // rc.5 的 continuable child 可以已退出驻留、只有持久会话；不能用生命周期
    // 激活表推断岗位，也不能信任军团 state。先读 live session，冷成员则用宿主
    // 的只读会话观察和 agentPreset 投影（与 dsh-subagent 冷恢复同一个事实来源）。
    const member = ctx.agents?.get?.(targetId)
    const session = member?.session ?? ctx.get?.('sessions')?.get?.(targetId)
    const actual = session ? presets.presetForSession(session) : await readDurablePreset(targetId, signal)
    if (actual !== requestedPost) {
      throw new Error(`GG-07: 成员 ${targetId} 的真实宿主预置为 ${String(actual)}，与续派岗位 ${requestedPost} 不一致；拒绝派工`)
    }
    if (typeof presets.composedPreset === 'function' && member?.ctx) {
      const composed = presets.composedPreset(member.ctx)
      if (composed !== requestedPost) {
        throw new Error(`GG-07: 成员 ${targetId} 的真实组合预置为 ${String(composed)}，与续派岗位 ${requestedPost} 不一致；拒绝派工`)
      }
    }
    return remembered
  }
  async function waitForResidentAgent(id, signal) {
    const configured = Number(process.env.DSH_CORPS_RESUME_SETTLE_MS)
    const timeout = Number.isFinite(configured) && configured >= 0 ? Math.min(configured, 30000) : 8000
    const deadline = Date.now() + timeout
    for (;;) {
      if (signal?.aborted) throw new Error('续派等待被取消')
      const live = ctx.agents?.get?.(id)
      if (live?.session) return live
      if (Date.now() >= deadline) throw new Error(`cold member ${id} did not become resident within ${timeout}ms`)
      await new Promise(resolve => setTimeout(resolve, Math.max(1, Math.min(25, deadline - Date.now()))))
    }
  }

  function newReadingGate(caseNo, member, sessionId, worktree, plan) {
    return {
      id: `READ-${randomUUID().slice(0, 8)}`,
      caseNo: String(caseNo),
      member: String(member || ''),
      sessionId: String(sessionId),
      worktree: canonicalPath(worktree),
      required: (plan.preReading || []).map(({ path, why, sha256, bytes }) => ({ path, why, sha256, bytes })),
      receipts: [],
      status: 'pending',
      assignedAt: new Date().toISOString(),
    }
  }
  function readingGateMatches(gate, caseNo, worktree, plan) {
    const required = JSON.stringify((plan.preReading || []).map(({ path, why, sha256, bytes }) => ({ path, why, sha256, bytes })))
    return gate?.caseNo === String(caseNo)
      && canonicalPath(gate.worktree || '') === canonicalPath(worktree)
      && JSON.stringify(gate.required || []) === required
  }
  function ensureReadingGate(existing, caseNo, member, sessionId, worktree, plan) {
    if (existing && readingGateMatches(existing, caseNo, worktree, plan)) return existing
    const gate = newReadingGate(caseNo, member, sessionId, worktree, plan)
    readingGates.set(gate.sessionId, gate)
    return gate
  }
  function readingReceiptsCover(gate, req) {
    const receipts = (gate.receipts || []).filter((r) => r.path === req.path && r.sha256 === req.sha256 && r.bytes === req.bytes)
    if (receipts.length === 0) return false
    if (req.bytes === 0) return true
    const totals = new Set(receipts.map((r) => r.totalLines).filter(Number.isInteger))
    for (const total of totals) {
      if (total <= 0) continue
      const intervals = receipts
        .filter((r) => r.totalLines === total && Number.isInteger(r.firstLine) && Number.isInteger(r.lastLine)
          && r.firstLine >= 1 && r.lastLine >= r.firstLine && r.lastLine <= total)
        .sort((a, b) => a.firstLine - b.firstLine)
      let covered = 0
      for (const interval of intervals) {
        if (interval.firstLine > covered + 1) break
        if (interval.lastLine > covered) covered = interval.lastLine
        if (covered >= total) return true
      }
    }
    return false
  }
  function readingGateStatus(gate) {
    const missing = []
    for (const req of gate.required || []) {
      let actual
      try { actual = readingFileVersion(resolve(gate.worktree, req.path)) } catch {
        missing.push(`${req.path}（无法读取当前登记路径）`)
        continue
      }
      if (actual.sha256 !== req.sha256 || actual.bytes !== req.bytes) {
        missing.push(`${req.path}（当前内容与登记版本不一致）`)
        continue
      }
      if (!readingReceiptsCover(gate, req)) missing.push(req.path)
    }
    return { ok: missing.length === 0, missing }
  }
  function readingGateDenial(execution) {
    if (!readingGatesLoaded) {
      return 'GG-10: 必读证据闸仍在从已签名状态加载；加载完成前拒绝工具调用（read 也须在加载完成后按登记版本重新读取）。'
    }
    if (readingGateLoadError) {
      return `GG-10: 必读证据闸加载失败，拒绝工具调用：${readingGateLoadError}`
    }
    const sessionId = String(execution?.agent?.session?.id || '')
    const gate = sessionId ? readingGates.get(sessionId) : undefined
    if (!gate) return undefined
    const status = readingGateStatus(gate)
    if (status.ok) return undefined
    // 只允许用 read 补足登记版本的全量阅读；写、shell、网络等一律在宿主 guard 被拒。
    if (execution?.name === 'read') return undefined
    return `GG-10: 会话 ${sessionId} 尚未按登记版本读完本单开工前必读清单（还缺：${status.missing.join('、')}）；当前只允许调用 read，读完并覆盖整份文件前拒绝 ${String(execution?.name || '其它工具')}。`
  }
  function persistReadingGate(gate) {
    const snapshot = JSON.parse(JSON.stringify(gate))
    readingPersistQueue = readingPersistQueue.then(() => withCorpsLock(corpsHome(), 'corps_reading_evidence', async () => {
      const home = corpsHome()
      const current = await readCorpsState(home)
      if (!current.readingGates || typeof current.readingGates !== 'object' || Array.isArray(current.readingGates)) current.readingGates = {}
      current.readingGates[snapshot.id] = snapshot
      await writeCorpsState(home, current)
      const last = snapshot.receipts[snapshot.receipts.length - 1]
      await appendAuditEvent(home, {
        event: 'reading-evidence', operation: 'corps_read', gateId: snapshot.id, caseNo: snapshot.caseNo,
        sessionId: snapshot.sessionId, path: last?.path || '', status: snapshot.status, receipts: snapshot.receipts.length,
      })
    })).catch(() => {})
    return readingPersistQueue
  }
  function recordReadingEvidence(execution, result) {
    if (execution?.name !== 'read' || !result || result.isError !== false) return
    const sessionId = String(execution?.agent?.session?.id || '')
    const gate = sessionId ? readingGates.get(sessionId) : undefined
    if (!gate) return
    const value = result.value
    if (!value || typeof value !== 'object') return
    const observedPath = canonicalPath(value.path || '').toLowerCase()
    const req = (gate.required || []).find((r) => canonicalPath(resolve(gate.worktree, r.path)).toLowerCase() === observedPath)
    if (!req) return
    const abs = canonicalPath(resolve(gate.worktree, req.path))
    let actual
    try { actual = readingFileVersion(abs) } catch { return }
    if (actual.sha256 !== req.sha256 || actual.bytes !== req.bytes) return
    const totalLines = Number.isInteger(value.totalLines) ? value.totalLines : null
    if (totalLines === null) return
    const lineNumbers = Array.isArray(value.lines)
      ? value.lines.map((line) => Number(line?.number ?? line?.line)).filter(Number.isInteger)
      : []
    let firstLine; let lastLine
    if (lineNumbers.length > 0) {
      firstLine = Math.min(...lineNumbers)
      lastLine = Math.max(...lineNumbers)
    } else if (totalLines === 0 || req.bytes === 0) {
      firstLine = 0; lastLine = 0
    } else {
      return
    }
    const callId = String(execution.callId || execution.id || '')
    if (callId && (gate.receipts || []).some((r) => r.callId === callId && r.path === req.path)) return
    gate.receipts = [...(gate.receipts || []), {
      callId, path: req.path, sha256: req.sha256, bytes: req.bytes, firstLine, lastLine, totalLines,
      at: new Date().toISOString(),
    }]
    const status = readingGateStatus(gate)
    if (status.ok) {
      gate.status = 'satisfied'
      gate.satisfiedAt = new Date().toISOString()
    } else {
      gate.status = 'pending'
    }
    void persistReadingGate(gate)
  }

  // ---------------------------------------------------------------- corps_list
  registerTool({
    name: 'corps_list', host: 'independent', parameters: {}, isConcurrencySafe: () => true,
    description: 'List current team members; call before corps_hire to reuse a continuable member.',
    output: { schema: { type: 'object', additionalProperties: false, required: ['running', 'limit', 'members'], properties: {
      running: { type: 'integer' }, limit: { type: 'integer' },
      members: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'post', 'status', 'display_name'], properties: {
        name: { type: 'string' }, post: { type: 'string' }, status: { type: 'string', enum: ['running', 'inactive'] },
        display_name: { type: 'string' }, label: { type: 'string' },
      } } },
    } }, render: (_a, v) => [{ type: 'text', text: `capacity running=${v.running} limit=${v.limit}\n` + (v.members.length ? v.members.map(m => `${m.display_name}（post=${m.post}）[${m.status}] path=${m.name}`).join('\n') : '(no member open yet)') }] },
    async execute(_args, exec) {
      const agent = exec.agent; if (!agent) throw new Error('corps_list requires a calling agent')
      const root = ctx.subagents.rootOf(agent)
      const entries = await ctx.subagents.listDescendants(root.id, exec.signal)
      const members = []
      for (const entry of entries) {
        if (!reusable(entry)) continue
        const path = entry.path ?? entry.id; const live = ctx.agents.get(entry.id)
        const presets = ctx.get?.('agentPresets') ?? ctx.agentPresets
        const post = (presets && live?.session ? presets.presetForSession(live.session) : null)
          ?? await readDurablePreset(entry.id, exec.signal).catch(() => 'unknown')
        members.push({ name: path, post, status: live?.status === 'running' ? 'running' : 'inactive', display_name: staffLabel(post), ...(entry.label === undefined ? {} : { label: entry.label }) })
      }
      return { ...ctx.subagents.capacityOf(agent), members }
    },
  })

  // ---------------------------------------------------------------- corps_open
  registerTool({
    name: 'corps_open', host: 'independent',
    description: 'Open one case in the 11-column ledger (org/knowledge/05-台账.md). HARD GATES: an active brand (brand_code), a complete structured plan_json (goal, steps, dependencies, parallel, preReading[] with existing {path,why} files, pxfNodes with 卖点表/脚本/低清校样/成片, founderApprovalNodes, risks, and a nine-field products list), and an org/deliverables/<brand>/ task folder. Case numbers are RQ-YYYYMMDD-NN-<brand>. Refuses without them; does not create a worktree or hire anyone.',
    parameters: {
      kind: { type: 'string', enum: ['RQ 需求', '变更'], description: '单据类型；缺省 RQ 需求。' },
      brand_code: { type: 'string', required: true, description: '在营品牌代码，如 VIBESOUL；无品牌不得开单。' },
      asked_by: { type: 'string', required: true, description: '谁提的：名字 + 身份。' },
      ask: { type: 'string', required: true, description: '要什么：对象 + 用途 + 做到什么算完。' },
      owner: { type: 'string', required: true, description: '唯一主责，名字 + 卡号。' },
      deliver_to: { type: 'string', required: true, description: 'org/deliverables/<品牌代码>/<单号>-<简称> 的绝对路径。' },
      due: { type: 'string', required: true, description: '截止 YYYY-MM-DD 或 YYYY-MM-DD HH:mm。' },
      case_no: { type: 'string', description: '可选显式单号 RQ-YYYYMMDD-NN-品牌代码；不传自动生成。' },
      plan_json: { type: 'string', required: true, description: '必填：完整派工计划的 JSON 字符串。对象含 goal、steps[{id,what,post,output}]、dependencies[]、parallel[][]、preReading[{path,why}]（仓库内真实存在的必读文件，缺/空不得开单）、pxfNodes（必须含卖点表/脚本/低清校样/成片）、founderApprovalNodes[]、risks、products[{name,type,owner,path,templateVersion,exists:boolean,acceptanceStatus,rightsStatus,sha256}]。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['ledger', 'row', 'case_no'], properties: { ledger: { type: 'string' }, row: { type: 'integer' }, case_no: { type: 'string' } } }, render: (_a, v) => [{ type: 'text', text: `opened ${v.case_no} at ledger row ${v.row} (${v.ledger})` }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_open', async () => {
        if (exec.signal?.aborted) throw new Error('corps_open aborted')
        const home = corpsHome(); await recoverPendingLedger(home); await assertMainReady(home)
        const brand = String(args.brand_code || '').trim()
        const brands = await readActiveBrands(home)
        if (!brand || !brands.has(brand)) throw new Error(`corps_open: brand_code 必须是在营品牌（${[...brands].join(', ')}）；不得无品牌开单`)
        assertProcessDeliveryPath(args.deliver_to); assertTaskPath(args.deliver_to); assertBrandTaskPath(home, args.deliver_to, brand)
        const plan = parsePlan(args.plan_json, args.deliver_to)
        const ledger = ledgerPath()
        const text = await readFile(ledger, 'utf8').catch(() => { throw new Error(`corps_open: ledger not found at ${ledger}`) })
        const lines = text.split(/\r?\n/)
        const headerAt = lines.findIndex(l => l.trimStart().startsWith('| 编号 | 单据类型 |'))
        if (headerAt < 0) throw new Error('corps_open: ledger table header not found')
        if (lines[headerAt].split('|').length !== 13) throw new Error('corps_open: ledger header is not 11 columns; migrate it to v3 first')
        let tableEnd = headerAt + 1
        while (tableEnd < lines.length && lines[tableEnd].trimStart().startsWith('|')) tableEnd++
        const rowAt = []
        for (let i = headerAt + 2; i < tableEnd; i++) if (/^\|\s*`/.test(lines[i])) rowAt.push(i)
        const exampleAt = rowAt.find(i => lines[i].includes('（示例）'))
        const dataAt = rowAt.filter(i => i !== exampleAt)
        if (dataAt.length >= 40) throw new Error(`corps_open: ledger already has ${dataAt.length} data rows (max 40); archive first`)
        const clean = (s) => String(s).replace(/\r?\n/g, ' ').replace(/\|/g, '｜').trim()
        const targetPath = resolve(String(args.deliver_to))
        const duplicatePath = dataAt.some((i) => {
          const raw = (lines[i].split('|')[6] || '').trim().replace(/^`|`$/g, '')
          if (!raw || raw.includes('、')) return false
          return resolve(isAbsolute(raw) ? raw : join(home, raw)) === targetPath
        })
        if (duplicatePath) throw new Error(`corps_open: ${targetPath} is already another case's task folder`)
        let caseNo = args.case_no ? String(args.case_no).trim() : ''
        if (caseNo) {
          if (!NEW_CASE_RE.test(caseNo) || !caseNo.endsWith('-' + brand)) throw new Error(`corps_open: case_no must look like RQ-YYYYMMDD-NN-${brand}`)
          if (lines.some(l => l.includes('`' + caseNo + '`'))) throw new Error(`corps_open: case ${caseNo} already exists`)
        } else {
          const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
          let max = 0
          for (const l of lines) { const m = new RegExp('RQ-' + day + '-(\\d{2})-' + brand + '(?![A-Za-z0-9])').exec(l); if (m) max = Math.max(max, Number(m[1])) }
          if (max >= 99) throw new Error(`corps_open: no RQ number left for ${day}-${brand}`)
          caseNo = `RQ-${day}-${String(max + 1).padStart(2, '0')}-${brand}`
        }
        for (const dep of plan.dependencies) {
          if (dep === caseNo) throw new Error('派工计划不能依赖自己')
          const up = (await readCorpsState(home)).cases[dep]
          if (!up || !isAcceptedState(up)) throw new Error(`上游单 ${dep} 尚未验收完成并合入 main；不得开新单`, { cause: undefined })
        }
        const kind = args.kind === '变更' ? '变更' : 'RQ 需求'
        const planRef = `state.json#${caseNo}.plan.v1`
        const productsRef = `state.json#${caseNo}.products.v1(${plan.products.length})`
        const row = `| \`${caseNo}\` | ${kind} | ${clean(args.asked_by)} | ${clean(args.ask)} | ${clean(args.owner)} | ${clean(args.deliver_to)} | ${clean(args.due)} | ${planRef} | ${productsRef} | 进行中 | 待验收 |`
        const insertAt = exampleAt ?? (dataAt.length ? dataAt[dataAt.length - 1] + 1 : headerAt + 2)
        lines.splice(insertAt, 0, row)
        const commit = await saveLedgerWithCommit(home, ledger, lines.join('\n'), `ledger: open ${caseNo}`)
        const state = await readCorpsState(home)
        state.cases[caseNo] = {
          ...(state.cases[caseNo] || {}), caseNo, brandCode: brand, deliverTo: targetPath, base: commit?.commit || null,
          openedAt: new Date().toISOString(), status: '进行中', conclusion: '待验收', plan, products: plan.products,
          checks: [], reviews: [], approvals: [], pxfReviews: [], dispatches: [],
          dependencies: plan.dependencies,
        }
        await writeCorpsState(home, state)
        return { ledger, row: insertAt + 1, case_no: caseNo }
      }))
    },
  })

  // ---------------------------------------------------------------- corps_hire
  registerTool({
    name: 'corps_hire', host: 'independent',
    description: 'Deliver a self-contained order to an ACTIVE post only. Hard gates: registered plan + product list + PXF nodes + founder-approval nodes; cross-case upstream must be accepted and merged into main; held/completed/待批准 cases and dormant posts are refused. 卡住 may be re-dispatched for rework; 待验收 may only dispatch dc-12 for a fresh independent review after a 齐 check. case_no and deliver_to are mandatory in the Git-backed home. Returns immediately when the worker is started; the result arrives as a message.',
    parameters: {
      post: { type: 'string', required: true, description: 'Exact active post code (for example dc-12 or dc-16).' },
      title: { type: 'string', required: true, description: 'Short work-order label for display.' },
      order: { type: 'string', required: true, description: 'Self-contained order: deliverable, acceptance check, deadline and exact write path.' },
      member: { type: 'string', description: 'Existing continuable member for the same case; omit to open a new worker.' },
      case_no: { type: 'string', required: true, description: 'Case number from corps_open.' },
      deliver_to: { type: 'string', required: true, description: 'Main task folder recorded by corps_open, under org/deliverables/<brand>/...' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['member', 'post', 'continuous'], properties: {
      member: { type: 'string' }, post: { type: 'string' }, continuous: { type: 'boolean' }, deliver_to: { type: 'string' }, sandbox: { type: 'string' }, worktree: { type: 'string' }, branch: { type: 'string' },
    } }, render: (_a, v) => [{ type: 'text', text: (v.continuous ? `order delivered to existing member ${staffLabel(v.post)} · ${v.member}` : `opened ${staffLabel(v.post)} · ${v.member} and delivered the order`) + (v.deliver_to ? `\ndeliverables → ${v.deliver_to}` : '') + (v.worktree ? `\nworktree → ${v.worktree}${v.branch ? ` (${v.branch})` : ''}` : '') + (v.sandbox ? `\nsandbox → ${v.sandbox}` : '') + readonlyNote(v.post) }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_hire', async () => {
        const sender = exec.agent; if (!sender) throw new Error('corps_hire requires a calling agent')
        if (!args.post) throw new Error('corps_hire requires post'); if (!args.order) throw new Error('corps_hire requires order')
        assertPost(args.post)
        const home = corpsHome(); await recoverPendingLedger(home); await assertMainReady(home)
        await assertActivePost(home, args.post)
        assertProcessDeliveryPath(args.deliver_to)
        if (!args.case_no || !args.deliver_to) throw new Error('corps_hire: case_no and deliver_to are required in the Git-backed home')
        const state = await readCorpsState(home)
        const caseNo = String(args.case_no)
        const c = state.cases[caseNo]
        if (!c) throw new Error(`corps_hire: case ${caseNo} has no runtime plan record; open it with corps_open first`)
        const heldBy = activeHolds(state, caseNo)
        if (heldBy.length > 0) {
          await appendAuditEvent(home, { event: 'gate-rejected', operation: 'corps_hire', caseNo, stopId: heldBy[0].id, post: args.post })
          throw new Error(holdMessage(heldBy[0], 'corps_hire'))
        }
        assertCaseHasPlan(c)
        // 待验收阶段不得新开生产员工或给生产岗续派。唯一例外：本轮齐预检
        // 后尚未有 DC-12 结论时，给 dc-12 派复核（新开或续派均可）。旧流程
        // 只放行已有 member，首次进入待验收时没有人可以复核，导致死锁。
        // 是否确为 DC-12 由宿主身份与工具白名单保证；本轮是否尚未出结论
        // 由最后一条 review 的 check_id 核对，旧结论不得复用（GG-09）。
        // “卡住”就是不齐后的返工态：允许继续派工；待批准/已完成仍关闸。
        const lastCheck = c.checks?.at(-1)
        const canStartReview = c.status === '待验收'
          && args.post === 'dc-12'
          && lastCheck?.result === '齐'
          && c.reviews?.at(-1)?.check_id !== lastCheck.id
        const canRework = c.status === '卡住'
        if (c.status !== '进行中' && !canRework && !canStartReview) {
          throw new Error(`corps_hire: ${caseNo} status is ${c.status}; only 进行中 or 卡住 (rework), or 待验收 for an independent dc-12 review after a 齐 check, may receive work (待批准/已完成 are gated)`)
        }
        await assertUpstreamAccepted(home, c)
        const brands = await readActiveBrands(home)
        if (!brands.has(c.brandCode)) throw new Error(`corps_hire: ${caseNo} 品牌 ${c.brandCode} 当前不是在营状态`)
        assertBrandTaskPath(home, args.deliver_to, c.brandCode)
        const ledgerText = await readFile(ledgerPath(), 'utf8').catch(() => { throw new Error('corps_hire: ledger not found') })
        const record = ledgerRecord(ledgerText, caseNo, 'corps_hire')
        assertDeliverMatchesLedger(record, args.deliver_to)
        if (record.status !== c.status) throw new Error(`corps_hire: ledger status ${record.status} does not match state status ${c.status}; refusing to dispatch`)
        if (!record.planCell.includes(`#${caseNo}.plan.v1`) || !record.productsCell.includes(`#${caseNo}.products.v1`)) throw new Error('corps_hire: ledger row does not reference a registered plan and product list')

        if (args.member) {
          const targetId = await ctx.subagents.resolveName(sender, args.member, exec.signal)
          const owned = caseOwners.get(targetId) ?? caseOwners.get(String(args.member)) ?? state.members[targetId]?.caseNo ?? state.members[String(args.member)]?.caseNo
          if (!owned) throw new Error(`corps_hire: cannot verify which case member ${args.member} belongs to`)
          if (owned !== caseNo) throw new Error(`corps_hire: member ${args.member} belongs to ${owned}; cannot send to ${caseNo}`)
          const memberPost = await assertContinuablePost(targetId, args.post, state, exec.signal)
          const worktree = await findCaseWorktree(home, caseNo)
          if (!worktree) throw new Error(`corps_hire: case ${caseNo} has no active worktree; it may already be accepted`)
          const actualDeliverTo = mapTaskToWorktree(worktree, args.deliver_to)
          const order = withDeliveryNote(String(args.order), caseNo, actualDeliverTo, c.plan.preReading)
          assertRegisteredPreReading(c.plan, worktree.path, '本单工作树')
          const targetSessionId = revocationKey(targetId, ctx.agents?.get?.(targetId))
          const readingGate = ensureReadingGate(readingGates.get(targetSessionId), caseNo, args.member, targetSessionId, worktree.path, c.plan)
          readingGates.set(readingGate.sessionId, readingGate)
          let sandbox
          if (!ctx.agents?.get?.(targetId)?.session) {
            // 已有成员也可能处于 rc.5 的 inactive/被回收状态。不能用带真实
            // 订单的消息去唤醒：先发无任务握手，等宿主冷恢复完成后重新核验
            // 岗位、恢复写权限，再投递订单。失败时中断该次唤醒，绝不假装已派工。
            try {
              await ctx.subagents.sendMessage(sender, targetId, [{ type: 'text', text: '【续派权限复核握手】这不是订单。只回复“已就绪”；不要调用任何工具，不要读取或写入任何文件。实际订单将在写权限复核后另行发送。' }], { signal: exec.signal })
              await waitForResidentAgent(targetId, exec.signal)
              await assertContinuablePost(targetId, args.post, state, exec.signal)
            sandbox = confineWorker(targetId, args.post)
            } catch (error) {
              let interrupted = false
              try { await Promise.resolve(ctx.subagents.interrupt(targetId, { kind: 'ancestor', agent: sender })); interrupted = true } catch {}
              throw new Error(`GG-03: 唤醒既有成员或恢复写权限失败，已拒绝投递新订单（fail-closed）: ${error?.message || String(error)}; interrupt=${interrupted}`)
            }
          } else sandbox = confineWorker(targetId, args.post)
          await ctx.subagents.sendMessage(sender, targetId, [{ type: 'text', text: order }], { signal: exec.signal })
          const current = await readCorpsState(home)
          current.readingGates = { ...(current.readingGates || {}), [readingGate.id]: readingGate }
          for (const key of [targetId, String(args.member)]) current.members[key] = { ...(current.members[key] || {}), caseNo, lastTitle: args.title, lastHiredAt: new Date().toISOString() }
          current.cases[caseNo].dispatches.push({ member: args.member, post: memberPost, title: args.title, at: new Date().toISOString(), continuous: true })
          await writeCorpsState(home, current)
          return { member: args.member, post: memberPost, continuous: true, deliver_to: String(actualDeliverTo), sandbox, worktree: worktree.path, branch: worktree.branch }
        }
        let base = c.base || null
        if (!base) { const ready = await assertMainReady(home); base = ready?.head || null }
        const worktreeOptions = base ? { base } : {}
        if (worktreeRoot) worktreeOptions.worktreeRoot = worktreeRoot
        if (sparseCheckout.length > 0) {
          worktreeOptions.sparseCheckout = sparseCheckout
          worktreeOptions.sparseExtra = sparseTaskPatterns(home, args.deliver_to, c.plan?.preReading)
        }
        const worktree = await ensureCaseWorktree(home, caseNo, worktreeOptions)
        const actualDeliverTo = mapTaskToWorktree(worktree, args.deliver_to)
        const order = withDeliveryNote(String(args.order), caseNo, actualDeliverTo, c.plan.preReading)
        assertRegisteredPreReading(c.plan, worktree.path, '本单工作树')
        requireSandboxPolicy()
        const started = await ctx.subagents.startActivation({
          provider: 'spawn', label: staffLabel(args.post),
          // 先发不含任务的握手；confineWorker 成功并把实际订单 sendMessage 给
          // 同一子会话后，才算是派工。不得把完整订单交给 startActivation。
          prompt: [{ type: 'text', text: '【权限建立握手】这不是任务。只回复“已就绪”；不要调用任何工具，不要读取或写入任何文件。实际订单须在宿主收紧写权限后另行发送。' }], parent: sender, agentPreset: args.post,
          maxDepth, signal: exec.signal, delivery: 'parent', cwd: worktree.path,
        })
        let sandbox
        let readingGate
        try {
            sandbox = confineWorker(started.childId, args.post)
          const gateSessionId = revocationKey(started.childId, ctx.agents?.get?.(started.childId))
          readingGate = ensureReadingGate(readingGates.get(gateSessionId), caseNo, String(started.name), gateSessionId, worktree.path, c.plan)
          readingGates.set(gateSessionId, readingGate)
          await ctx.subagents.sendMessage(sender, started.childId, [{ type: 'text', text: order }], { signal: exec.signal })
        } catch (error) {
          if (readingGate) readingGates.delete(readingGate.sessionId)
          await abortNewWorker(started, sender, error?.message || String(error))
        }
        caseOwners.set(started.childId, caseNo); caseOwners.set(String(started.name), caseNo)
        const current = await readCorpsState(home)
        const member = { id: started.childId, caseNo, post: args.post, name: String(started.name), title: args.title, backend: 'dsh-subagent', worktree: worktree.path, branch: worktree.branch, hiredAt: new Date().toISOString() }
        current.members[started.childId] = member; current.members[String(started.name)] = member
        current.readingGates = { ...(current.readingGates || {}), [readingGate.id]: readingGate }
        current.cases[caseNo] = { ...current.cases[caseNo], deliverTo: resolve(String(args.deliver_to)), base: current.cases[caseNo].base || worktree.base, worktree: worktree.path, branch: worktree.branch }
        current.cases[caseNo].dispatches.push({ member: String(started.name), post: args.post, title: args.title, at: new Date().toISOString(), continuous: false })
        await writeCorpsState(home, current)
        return { member: String(started.name), post: args.post, continuous: false, deliver_to: String(actualDeliverTo), sandbox, worktree: worktree.path, branch: worktree.branch }
      }))
    },
  })

  // ------------------------------------------------------------ corps_check
  registerTool({
    name: 'corps_check', host: 'independent',
    description: 'Steward pre-acceptance check: record only 齐 or 不齐. 齐 moves 进行中 → 待验收; 不齐 moves to 卡住 for rework. This is NOT acceptance; only DC-12 may write a pass/fail review with corps_review.',
    parameters: {
      case_no: { type: 'string', required: true }, result: { type: 'string', required: true, enum: [...CHECK_RESULTS] },
      evidence: { type: 'string', required: true, description: '可核验的依据（文件/产物/提交/验收检查单）。' },
      note: { type: 'string', description: '不齐时缺什么。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['case_no', 'check_id', 'result', 'status'], properties: { case_no: { type: 'string' }, check_id: { type: 'string' }, result: { type: 'string' }, status: { type: 'string' } } }, render: (_a, v) => [{ type: 'text', text: `${v.case_no}: ${v.result} → ${v.status} (${v.check_id})` }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_check', async () => {
        const home = corpsHome(); await recoverPendingLedger(home); await assertMainReady(home)
        const caseNo = String(args.case_no || ''); const evidence = String(args.evidence || '').trim()
        if (!caseNo || !evidence) throw new Error('corps_check requires case_no and evidence')
        if (activeHolds(await readCorpsState(home), caseNo).length) throw new Error(`corps_check: ${caseNo} is held`)
        const state = await readCorpsState(home); const c = state.cases[caseNo]
        if (!c) throw new Error(`corps_check: case ${caseNo} not found`)
        if (!CHECK_RESULTS.includes(args.result)) throw new Error('corps_check result must be 齐 or 不齐')
        if (c.status === '已完成') throw new Error(`corps_check: ${caseNo} already completed`)
        if (!['进行中', '卡住', '待验收'].includes(c.status)) throw new Error(`corps_check: cannot check from status ${c.status}`)
        const priorReview = c.reviews.at(-1)
        const lastFailure = Array.isArray(c.deliveryFailures) ? c.deliveryFailures.at(-1) : null
        const unresolvedDeliveryFailure = c.status === '待验收' && priorReview?.result === '通过'
          && lastFailure?.reviewId === priorReview.id && lastFailure?.checkId === c.checks.at(-1)?.id
        if (c.status === '待验收' && priorReview?.result === '通过') {
          if (!unresolvedDeliveryFailure || args.result !== '不齐') {
            throw new Error(`corps_check: ${caseNo} already has a recorded DC-12 通过 conclusion awaiting settlement; the steward cannot overwrite it${unresolvedDeliveryFailure ? '（发布前机械巡检失败只能记不齐退回返工，不能直接记齐放行）' : ''}`)
          }
        }
        const id = `CHK-${randomUUID().slice(0, 8)}`; const at = new Date().toISOString()
        const round = (priorReview?.round ?? c.reviews.length) + 1
        c.checks.push({ id, result: args.result, evidence, note: args.note ? String(args.note) : '', at, round, after_review_id: priorReview?.id || null })
        c.status = args.result === '齐' ? '待验收' : '卡住'
        c.conclusion = args.result === '齐' ? '待DC-12验收' : `不齐：${String(args.note || evidence).slice(0, 160)}`
        await writeLedgerState(home, state, caseNo, `ledger: check ${caseNo} ${args.result}`)
        await appendAuditEvent(home, { event: 'check-recorded', operation: 'corps_check', caseNo, checkId: id, round, afterReviewId: priorReview?.id || null, result: args.result, status: c.status, evidence })
        return { case_no: caseNo, check_id: id, result: args.result, status: c.status }
      }))
    },
  })

  // ------------------------------------------------------------ corps_review
  registerTool({
    name: 'corps_review', host: 'independent',
    description: 'Independent acceptance conclusion. 复核身份由宿主 agentPresets.presetForSession(session) 固定为 dc-12，不由 reviewer 入参决定；仅该独立会话可写通过或不通过并附证据。通过后仍待 corps_deliver 结单；不通过退回进行中，绝不合并。',
    parameters: {
      case_no: { type: 'string', required: true }, reviewer: { type: 'string', enum: ['dc-12'], description: '兼容旧调用；身份不从该入参取得，传其他值也会被拒。' },
      result: { type: 'string', required: true, enum: [...REVIEW_RESULTS] }, evidence: { type: 'string', required: true }, note: { type: 'string' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['case_no', 'review_id', 'reviewer', 'result', 'status'], properties: { case_no: { type: 'string' }, review_id: { type: 'string' }, reviewer: { type: 'string' }, result: { type: 'string' }, status: { type: 'string' } } }, render: (_a, v) => [{ type: 'text', text: `${v.case_no}: DC-12 review ${v.result} → ${v.status} (${v.review_id})` }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_review', async () => {
        const home = corpsHome(); await recoverPendingLedger(home); await assertMainReady(home)
        const caseNo = String(args.case_no || '')
        const reviewerPreset = assertDc12Caller(exec)
        if (args.reviewer !== undefined && args.reviewer !== 'dc-12') throw new Error('corps_review: only DC-12 may write a pass/fail acceptance conclusion')
        if (!REVIEW_RESULTS.includes(args.result)) throw new Error('corps_review result must be 通过 or 不通过')
        const evidence = String(args.evidence || '').trim(); if (!evidence) throw new Error('corps_review requires evidence')
        if (activeHolds(await readCorpsState(home), caseNo).length) throw new Error(`corps_review: ${caseNo} is held`)
        const state = await readCorpsState(home); const c = state.cases[caseNo]
        if (!c) throw new Error(`corps_review: case ${caseNo} not found`)
        if (c.status !== '待验收') throw new Error(`corps_review: ${caseNo} must be 待验收 after a 齐 check; current status ${c.status}`)
        const lastCheck = c.checks.at(-1); if (!lastCheck || lastCheck.result !== '齐') throw new Error('corps_review: no valid 齐 check before independent review')
        const priorReview = c.reviews.at(-1)
        if (priorReview && (priorReview.check_id === lastCheck.id
            || (lastCheck.after_review_id ?? null) !== priorReview.id)) {
          throw new Error(`GG-09: latest 齐 check ${lastCheck.id} was already used for conclusion ${priorReview.id}; rework requires a new 齐 check bound to new evidence after that conclusion`)
        }
        const round = lastCheck.round ?? c.reviews.length + 1
        const id = `REV-${randomUUID().slice(0, 8)}`; const at = new Date().toISOString()
        c.reviews.push({ id, reviewer: 'dc-12', reviewer_preset: reviewerPreset, result: args.result, evidence, note: args.note ? String(args.note) : '', at,
          check_id: lastCheck.id, round, previous_review_id: priorReview?.id || null })
        if (args.result === '通过') { c.status = '待验收'; c.conclusion = '通过（待结单）' }
        else { c.status = '进行中'; c.conclusion = `不通过${args.note ? '：' + String(args.note).slice(0, 160) : ''}` }
        await writeLedgerState(home, state, caseNo, `ledger: review ${caseNo} ${args.result}`)
        await appendAuditEvent(home, { event: 'review-recorded', operation: 'corps_review', caseNo, reviewId: id, reviewer: 'dc-12', result: args.result, evidence,
          checkId: lastCheck.id, round, previousReviewId: priorReview?.id || null })
        return { case_no: caseNo, review_id: id, reviewer: 'dc-12', result: args.result, status: c.status }
      }))
    },
  })

  // ---------------------------------------------------------- corps_pxf_review
  // PXF 只由真实 DC-01-01 体验评议会话写。它不替代 DC-12 验收；只是把
  // “谁在哪个对外节点、对哪一份真实字节评过通过/不通过”落成可核验证据。
  registerTool({
    name: 'corps_pxf_review', host: 'independent',
    description: 'PXF 消费者体验评审证据（仅 DC-01-01 的独立会话，身份按宿主 presetForSession 读回）。对已登记产物给出通过/不通过；工具重算产物 SHA-256，记录评审员会话、节点、摘要与时间。对外发布物必须依次覆盖卖点表/脚本/低清校样/成片四节点；结单前各节点通过记录的摘要须与当前快照一致，否则不得结单。不替代 DC-12 验收。',
    parameters: {
      case_no: { type: 'string', required: true },
      node: { type: 'string', required: true, enum: PXF_NODES, description: 'PXF 必审节点。' },
      artifact: { type: 'string', required: true, description: '本单已登记产物路径（任务目录内绝对路径或相对路径）。' },
      verdict: { type: 'string', required: true, enum: ['通过', '不通过'], description: '打动/不打动。' },
      evidence: { type: 'string', required: true, description: '脱敏后的观察与依据。' },
      note: { type: 'string' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['case_no', 'review_id', 'node', 'verdict', 'reviewer_preset', 'artifact', 'sha256'], properties: {
      case_no: { type: 'string' }, review_id: { type: 'string' }, node: { type: 'string' }, verdict: { type: 'string' }, reviewer_preset: { type: 'string' }, artifact: { type: 'string' }, sha256: { type: 'string' },
    } }, render: (_a, v) => [{ type: 'text', text: `PXF ${v.node} ${v.verdict} · ${v.case_no} · ${v.artifact} · sha256 ${v.sha256.slice(0, 12)}… (${v.review_id})` }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_pxf_review', async () => {
        const home = corpsHome()
        const caseNo = String(args.case_no || '')
        const reviewerPreset = assertPresetCaller(exec, 'dc-01-01', 'GG-13-PXF')
        const node = String(args.node || '')
        if (!PXF_NODES.includes(node)) throw new Error(`GG-13-PXF: node must be one of ${PXF_NODES.join('/')}`)
        if (!['通过', '不通过'].includes(args.verdict)) throw new Error('GG-13-PXF: verdict must be 通过 or 不通过')
        const evidence = String(args.evidence || '').trim()
        if (!caseNo || !evidence || !args.artifact) throw new Error('GG-13-PXF: case_no, artifact and evidence are required')
        const state = await readCorpsState(home)
        const c = state.cases[caseNo]
        if (!c) throw new Error(`GG-13-PXF: case ${caseNo} not found`)
        if (c.status === '已完成') throw new Error(`GG-13-PXF: ${caseNo} already completed; cannot append a review`)
        if (!Array.isArray(c.plan?.pxfNodes) || !c.plan.pxfNodes.includes(node)) throw new Error(`GG-13-PXF: ${caseNo} plan does not schedule PXF node ${node}`)
        const worktree = await findCaseWorktree(home, caseNo)
        if (!worktree) throw new Error(`GG-13-PXF: ${caseNo} has no active worktree; cannot verify live artifact bytes`)
        const mainTaskDir = resolve(String(c.deliverTo || ''))
        const taskDir = mapTaskToWorktree(worktree, mainTaskDir)
        const given = String(args.artifact)
        let rel
        if (isAbsolute(given)) {
          const absolute = resolve(given)
          if (isInside(taskDir, absolute)) rel = relative(taskDir, absolute)
          else if (isInside(mainTaskDir, absolute)) rel = relative(mainTaskDir, absolute)
          else throw new Error('GG-13-PXF: artifact is outside this case task folder')
        } else {
          rel = given
        }
        rel = String(rel).replace(/\\/g, '/')
        const disk = resolve(taskDir, rel)
        if (!rel || !isInside(taskDir, disk) || !isInside(mainTaskDir, resolve(mainTaskDir, rel))) throw new Error('GG-13-PXF: artifact escapes this case task folder')
        const mainPath = resolve(mainTaskDir, rel)
        const registered = (c.products || []).some((product) => product?.path && resolve(String(product.path)) === mainPath)
        if (!registered) throw new Error(`GG-13-PXF: artifact is not a registered product of ${caseNo}: ${rel}`)
        const info = await lstat(disk).catch(() => null)
        if (!info || info.isSymbolicLink() || !info.isFile()) throw new Error(`GG-13-PXF: artifact must be an ordinary regular file: ${rel}`)
        const realDir = await realpath(taskDir).catch(() => null)
        const realFile = await realpath(disk).catch(() => null)
        if (!realDir || !realFile || !isInside(realDir, realFile)) throw new Error('GG-13-PXF: artifact real path escapes this case task folder')
        const bytes = await readFile(disk)
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        const id = `PXF-${randomUUID().slice(0, 8)}`
        const at = new Date().toISOString()
        const record = {
          schema: 'corps-pxf-review/v1', id, node, verdict: args.verdict, evidence,
          note: args.note ? String(args.note) : '', at,
          reviewer: { preset: reviewerPreset, agentId: String(exec?.agent?.id || ''), sessionId: String(exec?.agent?.session?.id || '') },
          artifact: { rel, sha256, bytes: bytes.length },
        }
        if (!record.reviewer.agentId || !record.reviewer.sessionId) throw new Error('GG-13-PXF: reviewer host agent/session identity is required')
        c.pxfReviews = [...(Array.isArray(c.pxfReviews) ? c.pxfReviews : []), record]
        await writeCorpsState(home, state)
        await appendAuditEvent(home, { event: 'pxf-review-recorded', operation: 'corps_pxf_review', caseNo, reviewId: id, node, verdict: args.verdict, artifact: rel, sha256, reviewerPreset, reviewerSessionId: record.reviewer.sessionId, evidence })
        return { case_no: caseNo, review_id: id, node, verdict: args.verdict, reviewer_preset: reviewerPreset, artifact: rel, sha256 }
      }))
    },
  })

  // ----------------------------------------------------------- corps_approve
  registerTool({
    name: 'corps_approve', host: 'independent',
    description: '创始人验收批准（宿主一次性确认）。只适用于最近一轮 DC-12 已通过、实物校验通过的待验收单。本工具会打开真实宿主批准对话框；只有宿主返回 allowed-once 才写入签名回执。回执绑定复核编号、轮次、每个产物的相对路径与 SHA-256；结单前从工作树重新计算，产物被改动或换轮次即失效。管家自报、旧批准、复制回执都不能代替本调用。通过后仍需 corps_deliver 结单，不会自动发布或云上传。',
    parameters: {
      case_no: { type: 'string', required: true },
      note: { type: 'string', required: true, description: '向创始人展示的批准说明；不能代替宿主批准结果。' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['case_no', 'approval_id', 'status', 'approved_by_session', 'approved_at', 'object_digest', 'note'], properties: {
      case_no: { type: 'string' }, approval_id: { type: 'string' }, status: { type: 'string' }, approved_by_session: { type: 'string' }, approved_at: { type: 'string' }, object_digest: { type: 'string' }, note: { type: 'string' },
    } }, render: (_a, v) => [{ type: 'text', text: `创始人验收批准已落账 ${v.approval_id} · ${v.case_no}\n对象摘要（SHA-256）：${v.object_digest}\n下一步调用 corps_deliver 结单；批准不自动发布。` }] },
    execute(args, exec) {
      return serialized(async () => {
        const caseNo = String(args.case_no || ''); const note = String(args.note || '').trim()
        if (!caseNo || !note) throw new Error('corps_approve requires case_no and note')
        const home = corpsHome(); let before
        await withCorpsLock(home, 'corps_approve:prepare', async () => {
          await recoverPendingLedger(home)
          const state = await readCorpsState(home); const c = state.cases[caseNo]
          if (!c) throw new Error(`corps_approve: case ${caseNo} not found`)
          if (c.status !== '待验收') throw new Error(`corps_approve: ${caseNo} must be 待验收 after a passing DC-12 review; current status ${c.status}`)
          if (activeHolds(state, caseNo).length) throw new Error(`corps_approve: ${caseNo} is held`)
          const review = c.reviews.at(-1)
          if (!review || review.reviewer !== 'dc-12' || review.result !== '通过') throw new Error('corps_approve: latest DC-12 review is not a pass; no approval may be requested')
          const check = c.checks.at(-1); if (!check || check.result !== '齐') throw new Error('corps_approve: passing review has no preceding 齐 check')
          const mainTaskDir = resolve(String(c.deliverTo || '')); if (!c.deliverTo) throw new Error('corps_approve: case has no recorded task folder')
          const ledger = ledgerPath(); const ledgerText = await readFile(ledger, 'utf8').catch(() => { throw new Error('corps_approve: ledger not found') })
          const worktree = await findCaseWorktree(home, caseNo); const taskDir = worktree ? mapTaskToWorktree(worktree, mainTaskDir) : mainTaskDir
          const inspection = await validateDeliveryProducts({ taskDir, mainTaskDir, products: c.products || [], ledgerText })
          const object = deliveryApprovalObject({ caseNo, review, inspection })
          before = { reviewId: review.id, object, objectDigest: deliveryApprovalDigest(object) }
        })
        const hostSessionId = String(exec?.agent?.session?.id || '').trim()
        if (!hostSessionId) throw new Error('GG-13: 当前调用没有宿主会话身份，不能请求创始人验收批准')
        const hostApproval = approvalService(ctx)
        const approvalId = `APR-${randomUUID()}`; const challenge = randomUUID()
        const requestedAt = new Date().toISOString(); const expiresAt = new Date(Date.parse(requestedAt) + 10 * 60 * 1000).toISOString()
        const productLines = before.object.products.map((p) => `- ${p.rel} · SHA-256 ${p.sha256}`)
        const reason = [
          '【GG-13 创始人验收批准】必须由真实创始人看完本请求后亲自选择“允许本次”。这不是管家自签，不是长期授权，不会自动发布、上传云端或重启任何员工。',
          `批准对象：案件 ${caseNo} / 独立复核 ${before.reviewId} / 第 ${before.object.reviewRound} 轮`,
          `批准范围：以本摘要锁定的以下 ${before.object.products.length} 个产物进入本地验收结单；结单时重新计算，产物改动即失效。`,
          ...productLines,
          `对象摘要（SHA-256）：${before.objectDigest}`,
          `批准说明：${note}`,
          `请求编号：${approvalId}`,
          `一次性挑战：${challenge}`,
          `请求时间：${requestedAt}`,
          `有效至：${expiresAt}`,
          '拒绝、取消、过期、不可用、状态/产物变化都保持未批准；旧批准和自报姓名无效。',
        ].join('\n')
        const request = { agent: exec.agent, toolName: 'corps_approve', reason }
        if (exec?.callId) request.callId = exec.callId
        if (exec?.signal) request.signal = exec.signal
        let outcome
        try { outcome = await hostApproval.request(request) } catch (error) {
          throw new Error('GG-13: 创始人批准请求失败，未写入批准回执: ' + (error?.message || String(error)))
        }
        if (outcome !== 'allowed-once') throw new Error(`GG-13: 未获创始人本次明确批准（host outcome=${String(outcome)}）；未写入批准回执`)
        const decidedAt = new Date().toISOString()
        if (Date.parse(decidedAt) > Date.parse(expiresAt)) throw new Error('GG-13: 宿主批准已超过绑定有效期；未写入批准回执')
        return withCorpsLock(home, 'corps_approve:commit', async () => {
          const state = await readCorpsState(home); const c = state.cases[caseNo]
          if (!c || c.status !== '待验收') throw new Error('GG-13: 批准等待期间案件状态变化；旧批准失效，请重新发起')
          const currentReview = c.reviews.at(-1)
          if (!currentReview || currentReview.id !== before.reviewId || currentReview.result !== '通过') throw new Error('GG-13: 批准等待期间复核变化；旧批准失效，请重新发起')
          const ledgerText = await readFile(ledgerPath(), 'utf8').catch(() => '')
          const mainTaskDir = resolve(String(c.deliverTo || '')); const worktree = await findCaseWorktree(home, caseNo); const taskDir = worktree ? mapTaskToWorktree(worktree, mainTaskDir) : mainTaskDir
          const inspection = await validateDeliveryProducts({ taskDir, mainTaskDir, products: c.products || [], ledgerText })
          const objectDigest = deliveryApprovalDigest(deliveryApprovalObject({ caseNo, review: currentReview, inspection }))
          if (objectDigest !== before.objectDigest) throw new Error('GG-13: 批准等待期间产物内容变化；旧批准失效，请重新发起')
          const receipts = Array.isArray(state.founderApprovals) ? state.founderApprovals : []
          if (receipts.some((receipt) => receipt?.approvalId === approvalId || receipt?.challenge === challenge)) throw new Error('GG-13: 批准凭据重放被拒')
          const receipt = {
            schema: 'corps-founder-approval/v1', approvalId, challenge, decision: 'approve-delivery',
            object: before.object, objectDigest: before.objectDigest, note,
            requestedAt, decidedAt, expiresAt,
            approver: { kind: 'dsh-host-approval', hostSessionId, approvalService: 'dsh.approval.request', hostOutcome: outcome },
            consumedAt: null, consumedBy: null,
          }
          state.founderApprovals = [...receipts, receipt]
          await writeCorpsState(home, state)
          await appendAuditEvent(home, { event: 'founder-delivery-approved', operation: 'corps_approve', caseNo, reviewId: before.reviewId, objectDigest: before.objectDigest, approvalId, by: exec.agent?.id })
          return { case_no: caseNo, approval_id: approvalId, status: 'approved', approved_by_session: hostSessionId, approved_at: decidedAt, object_digest: before.objectDigest, note }
        })
      })
    },
  })

  // ------------------------------------------------------------ corps_deliver
  registerTool({
    name: 'corps_deliver', host: 'independent',
    description: 'Settle strictly according to the recorded independent conclusion. There is NO manual acceptance verdict. A DC-12 通过 (after 齐 check) commits only the task-folder snapshot and merges it into clean main through the authorized gate, publishes the accepted folder from main, marks 已完成 and cleans the worktree. The publisher independently rechecks the recorded conclusion and target path before copying. A successful settlement also rebuilds the founder overview and delivery archive. The delivery card retains a one-line result: pass one_liner (recommended, ≤40 chars), or write `- 一句话：...` in the worktree card before settlement; otherwise it falls back to the ask. DC-12 不通过 returns the case to 进行中 for rework: no merge, no publication, worktree kept. With no recorded conclusion the call is refused.',
    parameters: {
      case_no: { type: 'string', required: true }, post: { type: 'string', description: 'Steward settlement role (optional).' },
      ask: { type: 'string', description: 'Original ask; defaults to the ledger row.' }, deliver_to: { type: 'string', required: true }, note: { type: 'string' },
      one_liner: { type: 'string', description: 'Founder-facing one-line result for 交付卡.md, ideally ≤40 Chinese characters. If omitted, an existing worktree card line `一句话：...` is retained; otherwise the original ask is used as fallback.' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['ledger', 'row', 'card', 'status'], properties: {
      ledger: { type: 'string' }, row: { type: 'integer' }, card: { type: 'string' }, status: { type: 'string' }, published: { type: 'string' }, release_id: { type: 'string' }, release_evidence_id: { type: 'string' }, integrated: { type: 'boolean' }, branch: { type: 'string' }, merge_commit: { type: 'string' }, files: { type: 'array', items: { type: 'string' } }, outside_scope: { type: 'array', items: { type: 'string' } }, worktree_cleaned: { type: 'boolean' }, cleanup_error: { type: 'string' },
      one_liner: { type: 'string' }, overview: { type: 'string' }, overview_error: { type: 'string' },
    } }, render: (_a, v) => [{ type: 'text', text: `${v.status}: ledger row ${v.row} updated in ${v.ledger}${v.integrated ? `\naccepted into main → ${v.merge_commit} via ${v.branch}` : ''}${v.published ? `\nlocal delivery mirror → ${v.published} (local only; NOT a cloud upload)` : ''}${v.release_id ? `\nlocal release recorded: ${v.release_id} · acceptance evidence ${v.release_evidence_id}` : ''}${v.overview ? `\nfounder overview rebuilt → ${v.overview}` : ''}${v.overview_error ? `\nfounder overview rebuild failed (delivery still recorded): ${v.overview_error}` : ''}${v.status === '进行中' ? '\nDC-12 不通过，返工：未合入、未发布，工作树保留。' : ''}` }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_deliver', async () => {
        const home = corpsHome(); await recoverPendingLedger(home)
        const caseNo = String(args.case_no); const ledger = ledgerPath(); const signal = exec.signal
        if (signal?.aborted) throw new Error('corps_deliver aborted')
        const state = await readCorpsState(home); const c = state.cases[caseNo]
        if (!c) throw new Error(`corps_deliver: no runtime case record for ${caseNo}; open it under v3 first`)
        const review = c.reviews.at(-1)
        if (!review) throw new Error(`corps_deliver: ${caseNo} has no valid acceptance conclusion; DC-12 must write 通过/不通过 via corps_review before settlement`)
        const text = await readFile(ledger, 'utf8').catch(() => { throw new Error('corps_deliver: ledger not found') })
        const record = ledgerRecord(text, caseNo); const deliverTo = String(args.deliver_to || c.deliverTo)
        assertTaskPath(deliverTo); assertDeliverMatchesLedger(record, deliverTo)
        if (c.brandCode) assertBrandTaskPath(home, deliverTo, c.brandCode)
        if (activeHolds(state, caseNo).length) throw new Error(holdMessage(activeHolds(state, caseNo)[0], 'corps_deliver'))
        if (review.result === '不通过') {
          c.status = '进行中'; c.conclusion = `不通过${args.note ? '：' + String(args.note).slice(0, 160) : ''}`
          await writeLedgerState(home, state, caseNo, `ledger: rework ${caseNo}`)
          return { ledger, row: record.at + 1, card: join(resolve(deliverTo), '交付卡.md'), status: '进行中' }
        }
        if (review.result !== '通过') throw new Error('corps_deliver: last review is not a valid conclusion')
        const check = c.checks.at(-1); if (!check || check.result !== '齐') throw new Error('corps_deliver: valid DC-12 pass has no preceding 齐 check')
        const gitReady = await assertMainReady(home, { allowLedgerDirty: true })
        const gitBacked = Boolean(gitReady || await isGitWorktreeHome(home))
        let worktree = await findCaseWorktree(home, caseNo)
        const acceptedBefore = c.status === '已完成' && String(c.conclusion || '').startsWith('通过')
        if (gitBacked && !worktree && !acceptedBefore) throw new Error(`corps_deliver: ${caseNo} has no active worktree; cannot accept without a worktree snapshot`)
        const mainTaskDir = resolve(deliverTo); let taskDir = mainTaskDir
        if (worktree) taskDir = mapTaskToWorktree(worktree, mainTaskDir)
        const card = join(taskDir, '交付卡.md'); const mainCard = join(mainTaskDir, '交付卡.md')
        let inspection
        // GG-12: validate the actual worktree snapshot BEFORE writing a card,
        // merging, publishing, or changing any process state. 校验被拒时只追加
        // 失败证据，保留 DC-12 原结论；管家据此可记「不齐」退回原主责返修。
        try {
          inspection = await validateDeliveryProducts({ taskDir, mainTaskDir, products: c.products || [], ledgerText: text })
        } catch (error) {
          const message = String(error?.message || error)
          if (message.startsWith('GG-12:')) {
            const failureId = `GGF-${randomUUID().slice(0, 8)}`
            c.deliveryFailures = [...(Array.isArray(c.deliveryFailures) ? c.deliveryFailures : []), {
              id: failureId, reviewId: review.id, checkId: check.id, message, at: new Date().toISOString(),
            }]
            await writeCorpsState(home, state)
            await appendAuditEvent(home, { event: 'delivery-gate-failed', operation: 'corps_deliver', caseNo, reviewId: review.id, checkId: check.id, failureId, message })
          }
          throw error
        }
        // GG-13: a DC-12 pass is input to the founder approval, not acceptance
        // itself.  Require a real host approval receipt bound to this review and
        // these product bytes.  Already-completed retries stay idempotent.
        let founderApproval = null
        if (!acceptedBefore) {
          const pxf = pxfGate(c, inspection)
          if (!pxf.ok) throw new Error(`GG-13-PXF: ${caseNo} 缺少与当前产物字节一致的 DC-01-01 PXF 通过证据：${pxf.missing.join(' / ')}。须先由真实体验评议会话调用 corps_pxf_review 逐节点评审；未合入、未发布、状态未改为已完成`)
          const approvalObject = deliveryApprovalObject({ caseNo, review, inspection })
          const objectDigest = deliveryApprovalDigest(approvalObject)
          founderApproval = validDeliveryApproval(state, caseNo, review.id, objectDigest)
          if (!founderApproval) throw new Error(`GG-13: ${caseNo} 尚无覆盖当前复核 ${review.id} 与当前产物字节的创始人批准回执；请由真实宿主确认调用 corps_approve，再调用 corps_deliver。未合入、未发布、状态未改为已完成`)
        }
        const ownerText = (record.cells[5] || '').replace(/\s+/g, ' ').trim(); const ask = args.ask || record.cells[4] || ''
        const oneLine = (value) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 40)
        const priorCard = await readFile(card, 'utf8').catch(() => '')
        const priorOneLiner = (priorCard.match(/^\s*(?:[-*]\s*)?(?:\*\*)?一句话(?:\*\*)?\s*[：:]\s*(.+)$/m) || [])[1]
        const oneLiner = oneLine(args.one_liner) || oneLine(priorOneLiner) || oneLine(ask)
        const cardText = [`# ${caseNo} · 任务交付卡`, '', `- 一句话：${oneLiner}`, `- 谁提的：${record.cells[3] || '创始人'}`, `- 要什么：${ask}`, `- 派给谁：${ownerText}`, `- 本次验收经办：${args.post || '管家（按 DC-12 结论结单）'}`, '- 结论：通过', `- 落盘：${mainTaskDir}`, `- 结单：${new Date().toISOString().slice(0, 16).replace('T', ' ')}`, '', `- 验收结论：${review.id}（DC-12 ${review.result}）`, ''].join('\n')
        let published, integrated, publishedAcceptance
        if (worktree) {
          const prior = await findAcceptedMerge(home, caseNo)
          if (!prior) { await writeFile(card, cardText, 'utf8'); await renderReport({ rootDir: taskDir, title: `${caseNo} · 交付报告` }) }
          integrated = await integrateCaseWorktree(home, { caseNo, deliverTo: mainTaskDir, post: args.post || 'dc-12 authorized', authorization: { kind: 'dc-12', caseNo, verdict: '通过', evidenceId: review.id } })
          const out = await publishDeliverable({ caseNo, deliverTo: mainTaskDir, allowedRoot: deliverablesRoot(), home, signal }); published = out.target; publishedAcceptance = out.acceptance
        } else if (gitBacked && acceptedBefore) {
          const out = await publishDeliverable({ caseNo, deliverTo: mainTaskDir, allowedRoot: deliverablesRoot(), home, signal }); published = out.target; publishedAcceptance = out.acceptance
        } else {
          if (!(await exists(taskDir))) throw new Error(`corps_deliver: task folder not found at ${taskDir}`)
          await mkdir(taskDir, { recursive: true }); await writeFile(card, cardText, 'utf8'); await renderReport({ rootDir: taskDir, title: `${caseNo} · 交付报告` })
          const out = await publishDeliverable({ caseNo, deliverTo: mainTaskDir, allowedRoot: deliverablesRoot(), home, signal }); published = out.target; publishedAcceptance = out.acceptance
        }
        const releasedAt = new Date().toISOString()
        c.status = '已完成'; c.conclusion = '通过'; c.completedAt = new Date().toISOString(); c.acceptedReviewId = review.id
        if (published) c.publishedTo = published
        if (integrated?.merge_commit) c.mergeCommit = integrated.merge_commit
        if (founderApproval) {
          founderApproval.consumedAt = releasedAt
          founderApproval.consumedBy = 'corps_deliver'
          founderApproval.consumedReviewId = review.id
        }
        // C9 验收/放行登记：把发布器独立回查到的结论编号、证据和镜像目标
        // 一起落到可恢复的 runtime 状态，并追加不可覆盖的审计回执。
        let releaseId = null
        let releaseIsNew = false
        if (published && publishedAcceptance) {
          const priorRelease = (c.releases || []).find((r) => r.channel === 'local-mirror'
            && r.target === published && r.acceptance?.evidenceId === publishedAcceptance.evidenceId)
          if (priorRelease) releaseId = priorRelease.id
          else {
            releaseId = `REL-${randomUUID()}`
            c.releases.push({ id: releaseId, channel: 'local-mirror', target: published, acceptance: publishedAcceptance, releasedAt })
            releaseIsNew = true
          }
        }
        // Acceptance closes the registered product list: record the real on-disk
        // existence, final SHA-256 and DC-12 review id instead of leaving the
        // opening-time "waiting for review" placeholders in runtime state.
        for (const product of c.products || []) {
          const productPath = resolve(String(product?.path || ''))
          if (!product?.path || !isInside(mainTaskDir, productPath)) continue
          const info = await stat(productPath).catch(() => null)
          if (!info?.isFile()) throw new Error(`GG-12: 交付后回读 ${productPath} 失败；拒绝把产物登记为已完成`)
          product.exists = true
          product.sha256 = createHash('sha256').update(await readFile(productPath)).digest('hex')
          product.acceptanceStatus = `通过（${review.id}）`
        }
        record.cells[10] = ' 已完成 '; record.cells[11] = ' 通过 '; record.lines[record.at] = record.cells.join('|')
        await writeCorpsState(home, state)
        if (releaseIsNew) {
          await appendAuditEvent(home, { event: 'release-recorded', operation: 'corps_deliver', caseNo, releaseId, channel: 'local-mirror', target: published, acceptance: publishedAcceptance, by: exec.agent?.id })
        }
        const ledgerCommit = await saveLedgerWithCommit(home, ledger, record.lines.join('\n'), `ledger: accept ${caseNo}`)
        c.ledgerCommit = ledgerCommit?.commit || null
        let cleanup, cleanupError
        if (worktree) { try { cleanup = await discardCaseWorktree(home, caseNo) } catch (error) { cleanupError = error?.message || String(error) } }
        await writeCorpsState(home, state)
        let overview, overviewError
        try {
          const { rebuildOverview } = createRequire(import.meta.url)('./scripts/build_overview.cjs')
          overview = rebuildOverview({ repoRoot: corpsHome(), deliveryRoot: cloudRoot() }).outPath
        } catch (error) {
          overviewError = String(error?.message || error)
        }
        return { ledger, row: record.at + 1, card: mainCard, status: '已完成', ...(published ? { published } : {}), ...(releaseId ? { release_id: releaseId, release_evidence_id: publishedAcceptance.evidenceId } : {}), ...(integrated ? { integrated: true, branch: integrated.branch, merge_commit: integrated.merge_commit, files: integrated.files, outside_scope: integrated.outside } : {}), ...(cleanup ? { worktree_cleaned: cleanup.removed } : {}), ...(cleanupError ? { cleanup_error: cleanupError } : {}), ...(oneLiner ? { one_liner: oneLiner } : {}), ...(overview ? { overview } : {}), ...(overviewError ? { overview_error: overviewError } : {}) }
      }))
    },
  })

  // -------------------------------------------------------------- corps_stop
  registerTool({
    name: 'corps_stop', host: 'independent',
    description: 'Founder/steward emergency brake. Persists a hold for the case and its dependency-connected upstream/downstream cases, withdraws each affected member\'s write permission through the host sandbox and global tool guard, sends a stop notice and asks the host to interrupt the member. Held cases and dormant posts cannot be hired; acceptance is refused. A returned accepted is not proof the worker stopped: inspect write_revoked and inactive_confirmed.',
    parameters: {
      case_no: { type: 'string', description: 'Case to freeze; required unless member resolves to a recorded case.' },
      member: { type: 'string', description: 'Optional member name/id; freezes its whole connected case set.' },
      reason: { type: 'string', required: true }, evidence: { type: 'string' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['stop_id', 'case_no', 'status', 'reason', 'created_at', 'actions'], properties: {
      stop_id: { type: 'string' }, case_no: { type: 'string' }, case_nos: { type: 'array', items: { type: 'string' } }, status: { type: 'string' }, reason: { type: 'string' }, evidence: { type: 'string' }, created_at: { type: 'string' },
      actions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['member', 'id', 'post', 'observed_status', 'notice_delivered', 'interrupt_accepted', 'inactive_confirmed'], properties: {
        member: { type: 'string' }, id: { type: 'string' }, post: { type: 'string' }, observed_status: { type: 'string' }, notice_delivered: { type: 'boolean' }, interrupt_accepted: { type: 'boolean' }, write_revoked: { type: 'boolean' }, inactive_confirmed: { type: 'boolean' }, error: { type: 'string' },
      } } },
    } }, render: (_a, v) => [{ type: 'text', text: [`STOP HELD ${v.stop_id} · ${v.case_no} · ${v.reason}`, `affected cases: ${(v.case_nos || [v.case_no]).join(', ')}`, ...(v.actions.length === 0 ? ['暂无已登记成员；停令已落账，后续派工与验收仍被拒。'] : v.actions.map((a) => `${staffLabel(a.post)} · ${a.member} [${a.observed_status}] notice=${a.notice_delivered} interrupt=${a.interrupt_accepted} write_revoked=${a.write_revoked} inactive_confirmed=${a.inactive_confirmed}`)), '受理不等于已停稳；write_revoked=false 或 inactive_confirmed=false 时必须继续观察。'].join('\n') }] },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_stop', async () => {
        const sender = exec.agent; if (!sender) throw new Error('corps_stop requires a calling agent')
        const reason = String(args.reason || '').trim(); if (!reason) throw new Error('corps_stop requires a concrete reason')
        const home = corpsHome(); const state = await readCorpsState(home)
        let targetCase = args.case_no ? String(args.case_no) : ''; let targetId; let onlyMeta
        if (args.member) {
          const raw = String(args.member); const rawMeta = state.members[raw]; targetId = rawMeta?.id
          if (!targetId && typeof ctx.subagents.resolveName === 'function') { try { targetId = await ctx.subagents.resolveName(sender, raw, exec.signal) } catch { /* try id */ } }
          onlyMeta = state.members[targetId] ?? rawMeta
          if (onlyMeta?.caseNo) { if (targetCase && String(onlyMeta.caseNo) !== targetCase) throw new Error(`corps_stop: member ${raw} belongs to ${onlyMeta.caseNo}, not ${targetCase}`); targetCase = String(onlyMeta.caseNo) }
          if (!targetId) throw new Error(`corps_stop: cannot resolve member ${JSON.stringify(raw)}`)
        }
        if (!targetCase) throw new Error('corps_stop requires case_no (or a recorded member)')
        const already = activeHolds(state, targetCase); if (already.length) throw new Error(`corps_stop: ${targetCase} is already held by ${already[0].id}`)
        // 依赖连通分量：沿 dependencies 向上下游走，且包括本单。停令是一张全局闸，非单岗。
        const affected = new Set([targetCase]); let changed = true
        while (changed) {
          changed = false
          for (const [id, c] of Object.entries(state.cases)) {
            const deps = Array.isArray(c?.dependencies) ? c.dependencies.map(String) : []
            if (!affected.has(id) && deps.some(d => affected.has(d))) { affected.add(id); changed = true }
            if (affected.has(id)) for (const d of deps) if (state.cases[d] && !affected.has(d)) { affected.add(d); changed = true }
          }
        }
        const ids = [...new Set(Object.values(state.members).filter(m => m && m.id && affected.has(String(m.caseNo))).map(m => m.id))]
        const stopId = `STOP-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
        const createdAt = new Date().toISOString(); const evidence = args.evidence ? String(args.evidence) : ''
        // v3 §6：停 = 挂起，不是作废。把受影响的未结单记为「待批准」，并记住原流程状态，
        // 让 corps_reopen 只解除冻结时能恢复原状态；验收结论永远保留。
        const statusBeforeHold = {}
        for (const id of affected) {
          const c = state.cases[id]
          if (!c || c.status === '已完成' || c.status === '待批准') continue
          statusBeforeHold[id] = c.status
          c.status = '待批准'
        }
        const stop = { id: stopId, caseNo: targetCase, caseNos: [...affected], status: 'held', reason, ...(evidence ? { evidence } : {}), createdAt, createdBy: sender.id || sender.name || 'steward', memberId: args.member ? targetId : null, statusBeforeHold, actions: [] }
        state.stops[stopId] = stop; await writeCorpsState(home, state)
        await appendAuditEvent(home, { event: 'stop-requested', operation: 'corps_stop', caseNo: targetCase, caseNos: [...affected], stopId, reason, evidence, by: stop.createdBy })
        for (const id of Object.keys(statusBeforeHold)) {
          await writeLedgerState(home, state, id, `ledger: hold ${id} (${stopId})`)
        }
        const signal = exec.signal ?? new AbortController().signal; const actions = []; const revocations = []
        for (const id of ids) {
          const meta = state.members[id] || {}; const post = String(meta.post || ''); const liveBefore = ctx.agents?.get?.(id); const running = liveBefore?.status === 'running'
          const action = { member: meta.name && meta.name !== id ? String(meta.name) : (args.member ? String(args.member) : id), id: String(id), post, observed_status: String(liveBefore?.status || 'unknown'), notice_delivered: false, interrupt_accepted: false, write_revoked: false, inactive_confirmed: false }
          const errors = []
          const sessionId = revocationKey(id, liveBefore)
          revokedSessions.set(sessionId, stopId)
          let beforeMode = null
          try {
            const policy = requireSandboxPolicy()
            if (!liveBefore?.session) throw new Error('成员没有宿主会话，无法收回写权限')
            beforeMode = effectiveSandboxMode(policy, liveBefore.session)
            liveBefore.session.append('sandbox/mode', { mode: 'read-only' })
            const readback = policy.overrideOf(liveBefore.session)
            if (readback !== 'read-only') throw new Error(`写权限收回后读回为 ${String(readback)}，不是 read-only`)
            action.write_revoked = true
          } catch (error) { errors.push('revoke: ' + (error?.message || String(error))) }
          if (running) {
            const notice = `【最高优先级停令 ${stopId}】立即停止处理 ${meta.caseNo || targetCase} 及依赖链：${reason}。停令期间不得再写文件、派工、验收或继续生产；请马上停下并简短确认。只有创始人明确决定放行并经 corps_reopen 解除后才可恢复。`
            try { await ctx.subagents.sendMessage(sender, id, [{ type: 'text', text: notice }], { signal }); action.notice_delivered = true } catch (error) { errors.push('notice: ' + (error?.message || String(error))) }
            try { await ctx.subagents.interrupt(id, { kind: 'ancestor', agent: sender }); action.interrupt_accepted = true } catch (error) { errors.push('interrupt: ' + (error?.message || String(error))) }
          }
          let seen
          if (!running) {
            const liveAfter = ctx.agents?.get?.(id); const observed = String(liveAfter?.status ?? 'unknown')
            seen = { observed, inactive: observed !== 'running' && observed !== 'unknown' }
          } else if (action.interrupt_accepted) {
            seen = await waitForWorkerInactive(id, stopSettleMs())
          } else {
            seen = { observed: String(ctx.agents?.get?.(id)?.status ?? 'unknown'), inactive: false }
          }
          action.observed_status = seen.observed
          action.inactive_confirmed = action.write_revoked && seen.inactive
          if (errors.length > 0) action.error = errors.join('; ')
          actions.push(action)
          revocations.push({ memberId: String(id), sessionId, beforeMode, writeRevoked: action.write_revoked })
        }
        stop.actions = actions; stop.revocations = revocations; await writeCorpsState(home, state)
        await appendAuditEvent(home, { event: 'stop-receipt', operation: 'corps_stop', caseNo: targetCase, caseNos: [...affected], stopId, actions, revocations })
        return { stop_id: stopId, case_no: targetCase, case_nos: [...affected], status: 'held', reason, ...(evidence ? { evidence } : {}), created_at: createdAt, actions }
      }))
    },
  })

  // ------------------------------------------------------------ corps_reopen
  registerTool({
    name: 'corps_reopen', host: 'independent',
    description: 'Lift one active stop ONLY after the founder explicitly approves the host approval dialog for this exact action, object, scope, state version, state digest and time. The tool itself opens that dialog; caller-supplied names or old approval receipts are ignored. Records a single-use host-approval receipt in signed state and returns a resume instruction; never restarts, rehires or resumes any worker automatically. “继续” is not a founder release decision.',
    parameters: {
      case_no: { type: 'string', required: true }, stop_id: { type: 'string', required: true },
      note: { type: 'string', required: true },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['stop_id', 'case_no', 'status', 'lifted_at', 'approval_id', 'approved_by_session', 'approved_at', 'note', 'resume_instruction'], properties: {
      stop_id: { type: 'string' }, case_no: { type: 'string' }, status: { type: 'string' }, lifted_at: { type: 'string' }, approval_id: { type: 'string' }, approved_by_session: { type: 'string' }, approved_at: { type: 'string' }, note: { type: 'string' }, resume_instruction: { type: 'string' }, case_nos: { type: 'array', items: { type: 'string' } },
    } }, render: (_a, v) => [{ type: 'text', text: `hold lifted ${v.stop_id} · ${v.case_no} · host approval ${v.approval_id} (${v.approved_by_session})\n${v.resume_instruction}\n不会自动重启任何员工。` }] },
    execute(args, exec) {
      return serialized(async () => {
        const caseNo = String(args.case_no || ''); const stopId = String(args.stop_id || ''); const note = String(args.note || '').trim()
        if (!caseNo || !stopId || !note) throw new Error('corps_reopen requires case_no, stop_id and note')
        const home = corpsHome(); let before
        await withCorpsLock(home, 'corps_reopen:prepare', async () => {
          const state = await readCorpsState(home); const stop = state.stops[stopId]
          if (!stop || (stop.caseNo !== caseNo && !(stop.caseNos || []).includes(caseNo))) throw new Error(`corps_reopen: stop ${stopId} not found for case ${caseNo}`)
          if (stop.status !== 'held') throw new Error(`corps_reopen: stop ${stopId} is already ${stop.status}`)
          before = {
            stateDigest: approvalStateDigest(state), stateVersion: STATE_VERSION,
            scope: [...new Set(stop.caseNos || [stop.caseNo])].map(String).sort(),
          }
        })
        const hostSessionId = String(exec?.agent?.session?.id || '').trim()
        if (!hostSessionId) throw new Error('GG-04: 当前调用没有宿主会话身份，无法向真实宿主请求创始人批准；拒绝放行')
        const hostApproval = approvalService(ctx)
        const approvalId = `APR-${randomUUID()}`; const challenge = randomUUID()
        const requestedAt = new Date().toISOString(); const expiresAt = new Date(Date.parse(requestedAt) + 10 * 60 * 1000).toISOString()
        const reason = [
          '【GG-04 创始人放行确认】必须由真实创始人看完本请求后亲自选择“允许本次”。只授权下面这一项一次性放行，不是长期授权。',
          `批准对象：停令 ${stopId} / 案件 ${caseNo}`,
          `批准范围：解除该停令，恢复 ${before.scope.join('、')} 在停前状态；不自动重启、重派或继续任何任务。`,
          `批准说明：${note}`,
          `状态版本：${before.stateVersion}`,
          `状态摘要（SHA-256）：${before.stateDigest}`,
          `请求编号：${approvalId}`,
          `一次性挑战：${challenge}`,
          `请求时间：${requestedAt}`,
          `有效至：${expiresAt}`,
          '拒绝、取消或不可用都会保持冻结；旧批准、自报姓名、重放回执无效。',
        ].join('\n')
        const request = { agent: exec.agent, toolName: 'corps_reopen', reason }
        if (exec?.callId) request.callId = exec.callId
        if (exec?.signal) request.signal = exec.signal
        let outcome
        try { outcome = await hostApproval.request(request) } catch (error) {
          throw new Error('GG-04: 宿主批准请求失败，停令保持冻结: ' + (error?.message || String(error)))
        }
        if (outcome !== 'allowed-once') {
          throw new Error(`GG-04: 未获创始人本次明确批准（host outcome=${String(outcome)}）；停令保持冻结，自报姓名或旧批准无效`)
        }
        const decidedAt = new Date().toISOString()
        if (Date.parse(decidedAt) > Date.parse(expiresAt)) throw new Error('GG-04: 宿主批准已超过绑定有效期；停令保持冻结')
        return withCorpsLock(home, 'corps_reopen:commit', async () => {
          const state = await readCorpsState(home); const stop = state.stops[stopId]
          if (approvalStateDigest(state) !== before.stateDigest) {
            throw new Error('GG-04: 批准请求后停令状态或版本发生变化，旧批准失效；停令保持冻结，请重新发起批准')
          }
          if (!stop || stop.status !== 'held') throw new Error(`corps_reopen: stop ${stopId} is already ${stop?.status || 'missing'}`)
          const scope = before.scope
          const consumed = Array.isArray(state.founderApprovals) ? state.founderApprovals : []
          if (consumed.some((receipt) => receipt && (receipt.approvalId === approvalId || receipt.challenge === challenge))) {
            throw new Error('GG-04: 批准凭据已经使用过（重放被拒）；停令保持冻结')
          }
          // GG-08：只在创始人批准本次解冻且状态仍一致时恢复原沙箱模式；恢复失败
          // 不写 lifted，工具 guard 也仍保持撤销，停令继续有效。
          const revocationRecords = Array.isArray(stop.revocations) ? stop.revocations : []
          for (const rev of revocationRecords) {
            if (!rev?.writeRevoked) continue
            const live = ctx.agents?.get?.(rev.memberId)
            if (!live?.session) continue
            try {
              const policy = requireSandboxPolicy()
              if (typeof rev.beforeMode !== 'string' || !rev.beforeMode) throw new Error('停令没有记录停前执行模式')
              live.session.append('sandbox/mode', { mode: rev.beforeMode })
              const readback = policy.overrideOf(live.session)
              if (readback !== rev.beforeMode) throw new Error(`恢复后读回为 ${String(readback)}，应为 ${rev.beforeMode}`)
            } catch (error) {
              throw new Error(`GG-08: 解冻时恢复成员 ${rev.memberId} 的执行权限失败，停令保持冻结: ${error?.message || String(error)}`)
            }
          }
          const receipt = {
            schema: 'corps-founder-approval/v1', approvalId, challenge,
            decision: 'lift-stop', object: { caseNo, stopId, scope: [...scope] }, note,
            stateVersion: before.stateVersion, stateDigest: before.stateDigest,
            requestedAt, decidedAt, expiresAt,
            approver: { kind: 'dsh-host-approval', hostSessionId, approvalService: 'dsh.approval.request', hostOutcome: outcome },
            consumedAt: decidedAt, consumedBy: 'corps_reopen',
          }
          const liftedAt = decidedAt
          const resumeInstruction = `批准范围：${note}。仅解除冻结；请管家依创始人批准的范围另行派出获准的工作，不自动重启、重派或继续原任务。受影响单：${scope.join('、')}。`
          const restoredStatuses = {}
          for (const id of scope) {
            const c = state.cases[id]
            const prior = stop.statusBeforeHold?.[id]
            if (!c || c.status !== '待批准' || typeof prior !== 'string' || !prior.trim()) continue
            if (activeHolds(state, id).some(h => h.id !== stopId)) continue
            restoredStatuses[id] = prior
          }
          Object.assign(stop, { status: 'lifted', liftedAt, liftedBy: hostSessionId, liftNote: note, approval: receipt, resumeInstruction })
          state.founderApprovals = [...consumed, receipt]
          for (const [id, prior] of Object.entries(restoredStatuses)) state.cases[id].status = prior
          await writeCorpsState(home, state)
          for (const rev of revocationRecords) {
            for (const key of [rev.sessionId, rev.memberId]) {
              const text = String(key || '')
              if (text && revokedSessions.get(text) === stopId) revokedSessions.delete(text)
            }
          }
          for (const id of Object.keys(restoredStatuses)) {
            await writeLedgerState(home, state, id, `ledger: reopen ${id} (${stopId})`)
          }
          await appendAuditEvent(home, { event: 'stop-lifted', operation: 'corps_reopen', caseNo, caseNos: scope, stopId, note, approvalSummary: receipt, resumeInstruction, revocationsReleased: revocationRecords.filter((rev) => rev?.writeRevoked).length, by: exec.agent?.id })
          return { stop_id: stopId, case_no: caseNo, status: 'lifted', lifted_at: liftedAt, approval_id: approvalId, approved_by_session: hostSessionId, approved_at: decidedAt, note, resume_instruction: resumeInstruction, case_nos: scope }
        })
      })
    },
  })

  // -------------------------------------------------------- corps_cloud_sync
  registerTool({
    name: 'corps_cloud_sync', host: 'independent',
    description: 'Upload one accepted, completed case to the official cloud folder via cm-cloud-manage ONLY after the founder explicitly asks. prepare shows a frozen 【待确认】 card; confirm requires the same case_no plus the founder’s exact “确认” to that card; status is read-only. Acceptance is rechecked before any upload, and founder decision D7 (no cloud upload during this period) blocks every prepare/confirm before any external CLI call. Never automatic; local mirror is not cloud upload.',
    parameters: {
      action: { type: 'string', required: true, enum: ['prepare', 'confirm', 'status'] },
      case_no: { type: 'string' }, operation_ref: { type: 'string' }, plan_hash: { type: 'string' },
    },
    output: { schema: { type: 'object', additionalProperties: false, required: ['action', 'status', 'message'], properties: { action: { type: 'string' }, status: { type: 'string' }, message: { type: 'string' }, operation_ref: { type: 'string' }, plan_hash: { type: 'string' }, expires_at: { type: 'string' }, cloud_path: { type: 'string' }, source: { type: 'string' }, file_count: { type: 'integer' }, steps: { type: 'array', items: { type: 'string' } } } }, render: (_a, v) => [{ type: 'text', text: v.message }] },
    async execute(args, exec) {
      const action = String(args.action || '')
      try {
        return await serialized(() => withCorpsLock(corpsHome(), 'corps_cloud_sync', async () => {
          await recoverPendingLedger(corpsHome())
          if (action === 'prepare') { const out = await prepareCloudSync({ caseNo: String(args.case_no || ''), signal: exec.signal }); return { action: out.action, status: out.status, message: out.message, operation_ref: out.operationRef, plan_hash: out.planHash, ...(out.expiresAt ? { expires_at: out.expiresAt } : {}), cloud_path: out.cloudPath, source: out.source, file_count: out.files.length, steps: out.steps } }
          if (action === 'confirm') { const out = await confirmCloudSync({ caseNo: String(args.case_no || ''), operationRef: String(args.operation_ref || ''), planHash: String(args.plan_hash || ''), signal: exec.signal }); return { action: out.action, status: out.status, message: out.message, operation_ref: out.operationRef } }
          if (action === 'status') { const out = await checkCloudSync({ operationRef: String(args.operation_ref || ''), signal: exec.signal }); return { action: out.action, status: out.status, message: out.message, operation_ref: out.operationRef } }
          throw new Error('action 必须是 prepare、confirm 或 status')
        }))
      } catch (e) { throw new Error('corps_cloud_sync: ' + (e?.message || String(e))) }
    },
  })

  // ---------------------------------------------------- corps_knowledge_ingest
  registerTool({
    name: 'corps_knowledge_ingest', host: 'independent',
    description: 'GG-06 知识条目唯一写入口。只在军团写锁内运行现有知识校验器，校验通过后不可覆盖地写入 org/knowledge/知识库；并把文件摘要、证据与审核字段记入已签名 state 和审计。entry_json 是单条知识 JSON 文本；不接受路径、哈希或自报校验结果。',
    parameters: {
      entry_json: { type: 'string', required: true, description: '单条知识 JSON 文本（九字段：id,title,zone,scope,statement,evidence,verification,review,updatedAt）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true, required: ['ok', 'id', 'zone', 'path', 'sha256'], properties: {
        ok: { type: 'boolean' }, id: { type: 'string' }, zone: { type: 'string' }, path: { type: 'string' }, sha256: { type: 'string' },
      } },
      render: (_a, v) => [{ type: 'text', text: `知识条目已入库 ${v.id} · ${v.zone} · ${v.path} · sha256 ${String(v.sha256).slice(0, 12)}…` }],
    },
    execute(args, exec) {
      return serialized(() => withCorpsLock(corpsHome(), 'corps_knowledge_ingest', () => ingestKnowledgeEntry({
        home: corpsHome(), entryJson: String(args.entry_json || ''), sessionId: exec?.agent?.session?.id || null,
      })))
    },
  })

  // 只注册到 allowlist 含 corps_repair 的管家实例；不是通用编码/命令权限。
  registerTool(repairTool(corpsHome()))

  ctx.systemPrompt.context({
    name: 'corps:hire', order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'), interpolate: false,
    text: () => [
      'v3 调度顺序：corps_open（必须 brand_code、plan_json 含完整派工计划/产物清单/PXF四节点/创始人批准节点） → corps_hire（只派激活岗；上游依赖必须已完成并合入） → corps_check（只写齐/不齐） → corps_review（只由 DC-12 写通过/不通过） → corps_deliver（按已记录结论结单，不能手写通过）。',
      '流程状态只有 进行中 / 待验收 / 卡住 / 待批准 / 已完成；验收结论另记 通过/不通过，旧四值「在办/行/不行/已停」不再写新单。新单号 RQ-YYYYMMDD-NN-品牌代码，任务目录 org/deliverables/<品牌代码>/...。当前在营品牌看注册表，激活/休眠看 17-岗位激活名单；休眠岗由工具硬拒。',
      '派工计划：goal、steps[id,what,post,output]、dependencies、parallel、pxfNodes（卖点表/脚本/低清校样/成片）、founderApprovalNodes、risks、products[name,type,owner,path,templateVersion,exists,acceptanceStatus,rightsStatus,sha256]。无计划/无清单/无 PXF 节点/无批准节点/停令/上游未完成/待批准/已完成，都不得开工。卡住可原单 corps_hire 返工；待验收只有 dc-12 复核可派（本轮齐预检后未出结论时，新开或续派均可）。一个工作树只属一张单，同一成员不得转单。',
      'corps_check 的 齐 只把单推进到待验收；验收结论只能由 DC-12 通过 corps_review 记录。待验收流程：corps_check 齐 → 若还没有本轮 DC-12 结论，用 corps_hire(post=dc-12) 派独立复核 → 复核通过后 corps_deliver 结单；不通过则自动回到进行中返工。corps_deliver 只在有通过结论且已齐时提交本单任务目录快照、经授权门禁合入干净的 main、从 main 发布并标已完成；不合入、不发布、保留工作树。无有效结论硬拒。',
      '停令：发现需冻结时立刻 corps_stop，会级联冻结依赖连通的上游/下游及相关成员，并把回执 actions[].inactive_confirmed 如实报出（accepted 不等于停稳）。停令期间拒派工/验收。只有创始人明确决定放行才可由管家 corps_reopen 记录批准摘要、时间和版本并取得恢复指令；不会自动重开或续派任何人，不能把“继续”当批准。',
      '本地镜像不是上云。corps_cloud_sync 仅在创始人明确要求上传这张已完成单时用：prepare 返回待确认卡，confirm 必须带同一 case_no 和原计划编号并按已落账验收结论复核；status 只读。D7（2026-12-22 起暂不上传任何内容到云盘）生效期间，工具在启动 cm-cloud、生成计划或执行前就拒绝 prepare/confirm。',
      '员工姓名用 corps_list 的 display_name；工单标题只是标签，不冒充身份。',
    ].join('\n'),
  })
}
