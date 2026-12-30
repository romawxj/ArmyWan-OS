/**
 * 军团每周调度日志（v3 §14、§28.2）。
 *
 * 机器可核的数字从 11 列台账、.git/corps/state.json 和 Git 历史读取；
 * 卡点、管家是否动手、上游未验收先开工、PXF 意见、付费调用、延期原因
 * 只能由管家据实登记在 `org/调度/周报数据-<截止日>.json`。没有登记时说
 * “未登记”，不能默认为 0，更不能补造数字。最终真伪由 DC-12 复核。
 */

import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

export const WEEKLY_STATES = Object.freeze(['进行中', '待验收', '卡住', '待批准', '已完成'])

/** 补充要求 §31.5 的四项知识度量；公式为原文缺失时的暂行口径。 */
export const KNOWLEDGE_METRICS = Object.freeze({
  errorRecurrence: { label: '同类错误复发率', mode: 'ratio' },
  rework: { label: '返工率', mode: 'ratio' },
  references: { label: '知识引用次数', mode: 'count' },
  production: { label: '知识产出率', mode: 'ratio' },
})

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 24 * 60 * 60 * 1000
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000 // 章程/调度统一按北京时间自然日
const CASE_RE = /^RQ-(\d{4})(\d{2})(\d{2})-\d{2}(?:-[A-Za-z0-9_-]+)?$/

function validDate(value, label) {
  const s = String(value || '')
  if (!DATE_RE.test(s)) throw new Error(`${label} 必须是 YYYY-MM-DD，收到：${JSON.stringify(value)}`)
  const d = new Date(s + 'T00:00:00Z')
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`${label} 不是有效日期：${s}`)
  return s
}

function dayStart(s) { return Date.parse(s + 'T00:00:00+08:00') }
function dateInRange(value, start, end) {
  const m = String(value || '').match(/\d{4}-\d{2}-\d{2}/)
  if (!m) return null
  const t = Date.parse(m[0] + 'T00:00:00+08:00')
  return Number.isFinite(t) && t >= start && t < end
}
function clean(value) { return String(value ?? '').replace(/\s+/g, ' ').trim() }
function stripCode(value) { return clean(value).replace(/^`|`$/g, '') }
function yuan(value) { return '¥' + Number(value).toFixed(2) }

export function parseLedger(text) {
  const rows = []
  const malformed = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|') || line.includes('（示例）')) continue
    const cells = line.split('|').slice(1, -1).map(s => s.trim())
    if (!cells[0]) continue
    const caseNo = stripCode(cells[0])
    if (!CASE_RE.test(caseNo)) continue
    if (cells.length !== 11) { malformed.push(caseNo); continue }
    rows.push({
      caseNo, type: clean(cells[1]), owner: clean(cells[4]),
      deadline: stripCode(cells[6]), status: stripCode(cells[9]), conclusion: stripCode(cells[10]),
    })
  }
  return { rows, malformed }
}

function parseGit(repoDir, startMs, endMs) {
  let raw
  try {
    raw = execFileSync('git', ['-C', repoDir, 'log', '--format=%H%x1f%h%x1f%cI%x1f%s%x1f%b%x1e'], {
      encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (error) {
    return { available: false, commits: [], error: clean(error.message) }
  }
  const commits = []
  for (const chunk of raw.split('\x1e')) {
    const trimmed = chunk.replace(/^\r?\n/, '')
    if (!trimmed.trim()) continue
    const [hash, short, committedAt, subject, body = ''] = trimmed.split('\x1f')
    const when = Date.parse(String(committedAt || ''))
    if (!Number.isFinite(when) || when < startMs || when >= endMs) continue
    const approval = (String(body).match(/^\s*Approved-by\s*:\s*(.+?)\s*$/mi) || [])[1]
    commits.push({ hash: clean(hash), short: clean(short), committedAt: clean(committedAt), subject: clean(subject), approval: approval ? clean(approval) : '' })
  }
  return { available: true, commits }
}

function medianMinutes(values) {
  if (values.length === 0) return null
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length)
}

const KNOWLEDGE_EVENT_KINDS = new Set([
  'error_occurrence', 'error_recurrence', 'case_completed', 'rework',
  'knowledge_reference', 'postmortem', 'knowledge_candidate',
])
const KNOWLEDGE_EVENT_SOURCES = Object.freeze({
  errorRecurrence: { numerator: 'error_recurrence', denominator: 'error_occurrence' },
  rework: { numerator: 'rework', denominator: 'case_completed' },
  references: { numerator: 'knowledge_reference', denominator: null },
  production: { numerator: 'knowledge_candidate', denominator: 'postmortem' },
})

function insideRepo(root, target) {
  const rel = relative(root, target)
  return Boolean(rel) && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

/**
 * 四项知识度量的分子、分母只从期间内的原始事件 JSONL 统计。每行必须有唯一
 * eventId、合法 kind、带时区的 occurredAt、可核的 caseNo 与仓内 evidence 文件。
 * 任一事件无效时整份文件不产出数字，避免从半份证据得到看似精确的比率。
 */
async function collectKnowledgeMetrics(input, gaps, { root, startMs, endMs }) {
  const raw = input && input.knowledgeMetrics
  if (raw === undefined || raw === null) {
    gaps.push('四项知识度量未登记（不能当作 0）')
    return null
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('周报数据 knowledgeMetrics 必须是对象')
  if (Object.values(raw).some(v => v && typeof v === 'object' && Array.isArray(v)) ||
      Object.keys(raw).some(k => !['eventsPath'].includes(k))) {
    throw new Error('周报数据 knowledgeMetrics 只接受原始事件文件 eventsPath；不得自报分子、分母或来源')
  }
  const eventsPath = clean(raw.eventsPath)
  if (!eventsPath) throw new Error('周报数据 knowledgeMetrics.eventsPath 不能为空')
  if (isAbsolute(eventsPath)) throw new Error('knowledgeMetrics.eventsPath 必须是仓内相对路径')
  const eventsFile = resolve(root, eventsPath)
  if (!insideRepo(root, eventsFile)) throw new Error('knowledgeMetrics.eventsPath 越出仓库范围')

  const out = {}
  for (const [key, meta] of Object.entries(KNOWLEDGE_METRICS)) {
    out[key] = {
      label: meta.label, kind: meta.mode, numerator: null, denominator: null,
      value: null, display: '未提供数据', source: eventsPath,
    }
  }

  let text
  try { text = await readFile(eventsFile, 'utf8') }
  catch (error) {
    gaps.push(`知识度量原始事件不可读（${eventsPath}）：${error.message}`)
    return out
  }
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex')
  for (const item of Object.values(out)) item.rawEventsSha256 = sha256

  const events = []
  const seen = new Set()
  const invalid = []
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) }
    catch { invalid.push(`第 ${index + 1} 行不是 JSON`); continue }
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      invalid.push(`第 ${index + 1} 行不是对象`); continue
    }
    const id = clean(event.eventId)
    if (!id) invalid.push(`第 ${index + 1} 行缺 eventId`)
    else if (seen.has(id)) invalid.push(`eventId 重复：${id}`)
    else seen.add(id)
    if (!KNOWLEDGE_EVENT_KINDS.has(event.kind)) invalid.push(`事件 ${id || '#' + (index + 1)} 的 kind 无效`)
    const when = Date.parse(String(event.occurredAt || ''))
    if (!Number.isFinite(when) || when < startMs || when >= endMs) {
      invalid.push(`事件 ${id || '#' + (index + 1)} 的 occurredAt 不在本期或无效`)
    }
    const caseNo = stripCode(event.caseNo)
    if (!CASE_RE.test(caseNo)) invalid.push(`事件 ${id || '#' + (index + 1)} 的 caseNo 无效`)
    const evidence = clean(event.evidence)
    let evidenceFile = ''
    if (!evidence || isAbsolute(evidence)) invalid.push(`事件 ${id || '#' + (index + 1)} 的 evidence 必须是仓内相对路径`)
    else {
      evidenceFile = resolve(root, evidence)
      if (!insideRepo(root, evidenceFile)) invalid.push(`事件 ${id || '#' + (index + 1)} 的 evidence 越出仓库范围`)
      else if (!existsSync(evidenceFile)) invalid.push(`事件 ${id || '#' + (index + 1)} 的 evidence 文件不存在：${evidence}`)
    }
    events.push({ ...event, eventId: id, caseNo, evidence: evidenceFile })
  }
  for (const event of events) {
    if (event.kind === 'error_recurrence' && !events.some(e => e.kind === 'error_occurrence' && e.eventId === clean(event.sourceEventId))) {
      invalid.push(`error_recurrence ${event.eventId} 未绑定本期的 error_occurrence（sourceEventId）`)
    }
  }
  if (invalid.length) {
    gaps.push(`知识度量原始事件 ${eventsPath} 校验失败（${invalid.length} 项）：${invalid.slice(0, 8).join('；')}`)
    return out
  }

  const count = kind => events.filter(e => e.kind === kind).length
  const ids = kind => events.filter(e => e.kind === kind).map(e => e.eventId)
  for (const [key, meta] of Object.entries(KNOWLEDGE_METRICS)) {
    const sources = KNOWLEDGE_EVENT_SOURCES[key]
    const numerator = count(sources.numerator)
    const denominator = sources.denominator ? count(sources.denominator) : null
    const value = meta.mode === 'count'
      ? numerator
      : (denominator > 0 ? numerator / denominator : null)
    const display = value === null
      ? '未提供数据'
      : meta.mode === 'count' ? `${value} 次` : `${(value * 100).toFixed(1)}%`
    if (meta.mode === 'ratio' && denominator === 0) {
      gaps.push(`知识度量「${meta.label}」原始事件中缺有效分母，显示未提供数据`)
    }
    out[key] = {
      label: meta.label, kind: meta.mode, numerator, denominator,
      value, display, source: eventsPath, rawEventsSha256: sha256,
      eventIds: ids(sources.numerator).concat(sources.denominator ? ids(sources.denominator) : []),
    }
  }
  return out
}

/**
 * 读取并汇总一个时间段的调度日志。`since`/`until` 均为北京时间自然日，含首尾两天。
 * 返回值包含结构化指标、数据缺口 gaps 与一页 Markdown。
 */
export async function collectWeeklyLog({ repoDir, since, until, inputPath } = {}) {
  if (!repoDir) throw new Error('collectWeeklyLog requires repoDir')
  const root = resolve(String(repoDir))
  const s = validDate(since, 'since')
  const u = validDate(until, 'until')
  const startMs = dayStart(s)
  const endMs = dayStart(u) + DAY_MS
  if (endMs <= startMs) throw new Error('until 不能早于 since')

  const ledgerPath = join(root, 'org', 'knowledge', '05-台账.md')
  const ledgerText = await readFile(ledgerPath, 'utf8').catch(error => { throw new Error(`读不到台账 ${ledgerPath}：${error.message}`) })
  const { rows, malformed } = parseLedger(ledgerText)
  const gaps = []
  for (const caseNo of malformed) gaps.push(`台账行 ${caseNo} 不是 11 列，未计入统计`)

  const statusCounts = Object.fromEntries(WEEKLY_STATES.map(x => [x, 0]))
  for (const r of rows) {
    if (Object.prototype.hasOwnProperty.call(statusCounts, r.status)) statusCounts[r.status]++
    else gaps.push(`台账 ${r.caseNo} 使用未知状态「${r.status || '空'}」`)
  }

  let state = null
  let stateError = ''
  const statePath = join(root, '.git', 'corps', 'state.json')
  if (!existsSync(statePath)) stateError = '没有 .git/corps/state.json（完成时间、停线无法核对）'
  else {
    try { state = JSON.parse(await readFile(statePath, 'utf8')); if (!state || typeof state !== 'object') throw new Error('不是 JSON 对象') }
    catch (error) { stateError = `状态库不可读：${error.message}`; state = null }
  }

  const dispatched = rows.filter(r => {
    const m = r.caseNo.match(CASE_RE)
    if (!m) return false
    const when = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00+08:00`)
    return when >= startMs && when < endMs
  })
  const dueThisWeek = rows.filter(r => dateInRange(r.deadline, startMs, endMs) === true)
  const noDeadline = dueThisWeek.length === 0 && rows.some(r => r.status !== '已完成' && !/\d{4}-\d{2}-\d{2}/.test(r.deadline))
  if (noDeadline) gaps.push('部分未结单没有可解析的截止日期，无法计算按计划完成/延期')

  const onTime = []
  const delayed = []
  const completionUnknown = []
  for (const r of dueThisWeek) {
    const m = String(r.deadline).match(/\d{4}-\d{2}-\d{2}/)
    if (!m) continue
    const dueEnd = dayStart(m[0]) + DAY_MS
    const c = state?.cases?.[r.caseNo]
    const completedAt = c?.completedAt ? Date.parse(c.completedAt) : NaN
    if (Number.isFinite(completedAt)) {
      if (completedAt <= dueEnd) onTime.push(r.caseNo); else delayed.push(r.caseNo)
    } else if (r.status === '已完成') completionUnknown.push(r.caseNo)
    else delayed.push(r.caseNo)
  }
  if (completionUnknown.length) gaps.push(`已完成但状态库无完成时间：${completionUnknown.join('、')}（未判定按期或延期）`)
  if (stateError && dueThisWeek.length) gaps.push(stateError)

  let input = null
  let inputFile = inputPath ? resolve(String(inputPath)) : join(root, 'org', '调度', `周报数据-${u}.json`)
  let inputHint = ''
  if (existsSync(inputFile)) {
    try { input = JSON.parse(await readFile(inputFile, 'utf8')) } catch (error) { throw new Error(`周报数据不可解析 ${inputFile}：${error.message}`) }
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(`周报数据必须是 JSON 对象：${inputFile}`)
  } else {
    input = null
    inputHint = `未找到周报数据 ${inputFile}`
    gaps.push(inputHint)
  }
  const supplied = key => input && Object.prototype.hasOwnProperty.call(input, key)
  const asArray = key => {
    if (!supplied(key)) return null
    if (!Array.isArray(input[key])) throw new Error(`周报数据 ${key} 必须是数组`)
    return input[key]
  }

  // 1. 派单/按计划完成/延期
  const delayReasons = input && input.delayReasons && typeof input.delayReasons === 'object' ? input.delayReasons : {}
  for (const caseNo of delayed) if (!clean(delayReasons[caseNo])) gaps.push(`延期单 ${caseNo} 缺原因登记`)

  // 2. 卡点
  const blockerRows = asArray('blockers')
  const blockers = blockerRows ? {
    count: blockerRows.length,
    byType: blockerRows.reduce((m, x) => { const k = clean(x?.type) || '未分类'; m[k] = (m[k] || 0) + 1; return m }, {}),
  } : null
  if (blockers === null) gaps.push('卡点次数未登记（不能当作 0）')

  // 3. 全局停线
  let stops = null
  if (state) {
    const all = Object.values(state.stops || {}).filter(Boolean)
    const inWeek = all.filter(x => {
      const when = Date.parse(x.createdAt || '')
      return Number.isFinite(when) && when >= startMs && when < endMs
    })
    const waits = []
    let ongoing = 0
    for (const x of inWeek) {
      const created = Date.parse(x.createdAt)
      const lifted = Date.parse(x.liftedAt || x.approval?.liftedAt || '')
      if (Number.isFinite(lifted)) waits.push(Math.max(0, (lifted - created) / 60000))
      else ongoing++
    }
    stops = { count: inWeek.length, resolved: waits.length, ongoing, avgMinutes: medianMinutes(waits) }
  } else gaps.push('全局停线次数与等待时长不可核对（状态库缺失或不可读）')

  // 4–5. 人工登记事实（缺失为 null，不默认为无）
  const hands = asArray('stewardHandsOn')
  const bypass = asArray('upstreamBypass')
  const stewardHandsOn = hands ? { count: hands.length, items: hands } : null
  const upstreamBypass = bypass ? { count: bypass.length, items: bypass } : null
  if (!hands) gaps.push('“管家是否自己动手做专业内容”未登记（不能判无）')
  if (!bypass) gaps.push('“上游未验收下游是否已开工”未登记（不能判无）')

  // 6. Git 提交及批准依据
  const git = parseGit(root, startMs, endMs)
  if (!git.available) gaps.push('Git 历史不可读，提交无法核对')
  const unapprovedCommits = git.commits.filter(c => !c.approval)
  if (unapprovedCommits.length) gaps.push(`Git 提交 ${unapprovedCommits.length} 笔未登记 Approved-by 批准依据（如 ${unapprovedCommits.slice(0, 6).map(c => c.short).join('、')}；逐笔见 --json）`)

  // 7. PXF 阻断、采纳、未采纳原因
  const pxfRows = asArray('pxf')
  let pxf = null
  if (pxfRows) {
    const blocking = pxfRows.filter(x => x && x.severity === '阻断')
    const adopted = blocking.filter(x => x.adopted === true)
    const unadopted = blocking.filter(x => x.adopted === false)
    for (const [i, x] of blocking.entries()) {
      if (x.adopted !== true && x.adopted !== false) gaps.push(`PXF 阻断意见 #${i + 1} 没有 adopted:true/false`)
      if (x.adopted === false && !clean(x.reason)) gaps.push(`PXF 阻断意见 #${i + 1} 未采纳但未登记原因`)
    }
    pxf = {
      blocking: blocking.length, adopted: adopted.length,
      unadopted: unadopted.map(x => ({ caseNo: clean(x.caseNo), reason: clean(x.reason) || '未登记原因' })),
      total: pxfRows.length,
    }
  } else gaps.push('PXF 阻断意见数/采纳数/未采纳原因未登记（不能当作 0）')

  // §28.2 花费
  const spendRows = asArray('spend')
  let spend = null
  if (spendRows) {
    let totalCost = 0
    let totalCalls = 0
    let unapproved = 0
    const bad = []
    for (const [i, x] of spendRows.entries()) {
      const calls = Number(x?.calls)
      const cost = Number(x?.costYuan ?? x?.cost)
      if (!Number.isFinite(calls) || calls < 0 || !Number.isFinite(cost) || cost < 0) { bad.push(i + 1); continue }
      totalCalls += calls; totalCost += cost
      if (!clean(x?.purpose) || !clean(x?.caseNo) || !clean(x?.approvedBy)) gaps.push(`付费调用 #${i + 1} 缺用途、单号或批准人`)
      if (!clean(x?.approvedBy)) unapproved++
    }
    if (bad.length) gaps.push(`付费调用登记 #${bad.join('、')} 的调用量或费用不是非负数`)
    spend = { count: spendRows.length, calls: totalCalls, totalCostYuan: Number(totalCost.toFixed(2)), unapproved, rows: spendRows }
  } else gaps.push('本周花费未登记（不能推定零花费）')

  const reviewRecord = input?.review && typeof input.review === 'object' ? input.review : null
  const reviewed = Boolean(reviewRecord && clean(reviewRecord.reviewer).toLowerCase() === 'dc-12' && clean(reviewRecord.evidence))
  if (!reviewed) gaps.push('DC-12 数字真伪复核未登记')
  const knowledgeMetrics = await collectKnowledgeMetrics(input, gaps, { root, startMs, endMs })

  const report = {
    week: { since: s, until: u },
    generatedAt: new Date().toISOString(),
    source: { ledger: ledgerPath, inputFile, stateRead: Boolean(state) },
    statusCounts,
    cases: {
      dispatched: dispatched.map(r => r.caseNo),
      due: dueThisWeek.map(r => r.caseNo), onTime, delayed, completionUnknown,
      delayReasons: Object.fromEntries(delayed.map(id => [id, clean(delayReasons[id])])),
    },
    blockers, stops, stewardHandsOn, upstreamBypass, git, pxf, spend, knowledgeMetrics,
    review: reviewed ? { reviewer: clean(reviewRecord.reviewer), evidence: clean(reviewRecord.evidence), reviewedAt: clean(reviewRecord.reviewedAt) } : { pending: true },
    gaps,
  }
  report.markdown = weeklyMarkdown(report, rows)
  return report
}

function duration(minutes) {
  if (minutes === null) return '无可计算已解除记录'
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

/** 将汇总渲染成给创始人的一页以内的 Markdown。纯文本，不含 HTML。 */
export function weeklyMarkdown(report, ledgerRows = []) {
  const { week, cases, blockers, stops, stewardHandsOn: hands, upstreamBypass: bypass, git, pxf, spend, gaps } = report
  const out = []
  out.push(`# 军团每周调度日志（${week.since} 至 ${week.until}）`, '')
  out.push(report.review?.pending ? '> 管家编制 · **DC-12 复核：待复核**（本稿数字尚未经独立复核）' : `> 管家编制 · DC-12 复核：已登记（${report.review.reviewer}，依据：${report.review.evidence}）`, '')
  out.push('**流程状态（台账）：** ' + WEEKLY_STATES.map(s => `${s} ${report.statusCounts[s]}`).join(' / '), '')

  if (cases.due.length === 0) out.push(`1. **派单数**：${cases.dispatched.length} 单。按计划完成/延期：无法核对（本周无登记计划完成日）。`)
  else out.push(`1. **派单数**：${cases.dispatched.length} 单。按计划完成：${cases.onTime.length}/${cases.due.length} 单；延期：${cases.delayed.length} 单${cases.delayed.length ? '（' + cases.delayed.map(id => `${id}：${cases.delayReasons[id] || '原因未登记'}`).join('；') + '）' : ''}。${cases.completionUnknown.length ? `另有 ${cases.completionUnknown.length} 单已完成但缺完成时间，未判定。` : ''}`)

  if (blockers) {
    const top = Object.entries(blockers.byType).sort((a, b) => b[1] - a[1])[0]
    out.push(`2. **卡点**：${blockers.count} 次${top ? `；最多的一类：${top[0]}（${top[1]} 次）` : ''}。`)
  } else out.push('2. **卡点**：未登记（不能当作 0）。')

  if (stops) out.push(`3. **全局停线**：${stops.count} 次；平均等待时长：${duration(stops.avgMinutes)}${stops.ongoing ? `；另有 ${stops.ongoing} 次仍在冻结，未计入平均` : ''}。`)
  else out.push('3. **全局停线**：不可核对（状态库缺失或不可读）。')

  if (hands) out.push(`4. **管家自己动手做专业内容**：${hands.count ? `有登记 ${hands.count} 项（${hands.items.map(x => clean(x?.caseNo) || clean(x?.detail) || '未写单号').join('、')}）` : '登记为无'}。`)
  else out.push('4. **管家自己动手做专业内容**：未登记（不能据此判无）。')
  if (bypass) out.push(`5. **上游未验收、下游已开工**：${bypass.count ? `有登记 ${bypass.count} 项（${bypass.items.map(x => clean(x?.caseNo) || '未写单号').join('、')}）` : '登记为无'}。`)
  else out.push('5. **上游未验收、下游已开工**：未登记（不能据此判无）。')

  if (git.available) {
    const groups = new Map()
    for (const c of git.commits) {
      const key = c.approval || ''
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(c.short)
    }
    const linked = git.commits.length - (groups.get('')?.length || 0)
    out.push(`6. **本周 Git 提交**：${git.commits.length} 笔；登记批准依据 ${linked} 笔，未登记 ${groups.get('')?.length || 0} 笔。`)
    const ordered = [...groups.entries()].filter(([k]) => k).sort((a, b) => b[1].length - a[1].length)
    for (const [approval, shorts] of ordered.slice(0, 12)) out.push(`   - 批准：${clean(approval).slice(0, 180)}（${shorts.length} 笔：${shorts.join('、')}）`)
    if (ordered.length > 12) out.push(`   - 另有 ${ordered.length - 12} 类已登记批准，逐笔见 \`--json\` 明细`)
    if (groups.get('')?.length) {
      const shorts = groups.get('')
      out.push(`   - **批准依据未登记**：${shorts.length} 笔（${shorts.slice(0, 16).join('、')}${shorts.length > 16 ? ' 等' : ''}；逐笔见 \`--json\`）`)
    }
  } else out.push('6. **本周 Git 提交**：Git 历史不可读，未核对。')

  if (pxf) {
    out.push(`7. **PXF**：提出阻断意见 ${pxf.blocking} 条；采纳 ${pxf.adopted} 条；未采纳 ${pxf.unadopted.length} 条${pxf.unadopted.length ? '（' + pxf.unadopted.map(x => `${x.caseNo || '未写单号'}：${x.reason}`).join('；') + '）' : ''}。`)
  } else out.push('7. **PXF**：阻断意见数、采纳数、未采纳原因未登记（不能当作 0）。')

  out.push('', `**§28.2 本周花费**：${spend ? `${spend.count} 笔；合计 ${yuan(spend.totalCostYuan)}；登记调用量合计 ${spend.calls}${spend.unapproved ? `；${spend.unapproved} 笔缺批准人` : ''}。` : '未登记（不能推定本周零花费）。'}`)
  if (spend && spend.count > 0) for (const x of spend.rows) out.push(`- ${clean(x.purpose) || '用途未登记'} · ${clean(x.caseNo) || '单号未登记'} · ${Number(x.calls)} 次 · ${yuan(Number(x.costYuan ?? x.cost))} · 批准：${clean(x.approvedBy) || '未登记'}`)
  if (report.knowledgeMetrics && Object.values(report.knowledgeMetrics).some(Boolean)) {
    out.push('', '**知识度量（补充 §31.5；暂行口径，公式待原文对齐）**：')
    for (const meta of Object.values(KNOWLEDGE_METRICS)) {
      const m = report.knowledgeMetrics?.[Object.keys(KNOWLEDGE_METRICS).find(k => KNOWLEDGE_METRICS[k] === meta)]
      if (!m || m.value === null) out.push(`- ${meta.label}：未提供数据。`)
      else out.push(`- ${meta.label}：${m.display}；分子 ${m.numerator}，分母 ${m.kind === 'count' ? '不适用（计数型）' : m.denominator}；来源：${m.source || '未提供'}（原始事件 ${m.eventIds?.length ?? 0} 条；SHA-256 ${m.rawEventsSha256?.slice(0, 12) || '缺失'}…）。`)
    }
  } else out.push('', '**知识度量（补充 §31.5）**：未提供数据（四项均未登记，不能当作 0）。')
  out.push('', `**数据缺口（${gaps.length} 项）**：${gaps.length ? gaps.join('；') : '无登记缺口；数字已记 DC-12 复核。'}`)
  return out.join('\n') + '\n'
}

/** 生成并写入默认或指定的调度日志文件。 */
export async function writeWeeklyLog({ repoDir, since, until, inputPath, outputPath } = {}) {
  const report = await collectWeeklyLog({ repoDir, since, until, inputPath })
  const file = outputPath ? resolve(String(outputPath)) : join(resolve(String(repoDir)), 'org', '调度', `周报-${report.week.since}至${report.week.until}.md`)
  const { writeFile, mkdir } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, report.markdown, 'utf8')
  return { file, bytes: Buffer.byteLength(report.markdown), report }
}
