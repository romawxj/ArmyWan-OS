#!/usr/bin/env node
'use strict'

// 创始人入口：主页面只看最近 6 个已验收成品，全量按主题进归档。
// 只读交付卡与人工编辑口径，不读、不写运行状态，不代替台账或验收。
const fs = require('node:fs')
const path = require('node:path')
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')
const DEFAULT_DELIVERY_ROOT = 'E:\\移动云盘\\交付物'
const DEFAULT_CURATION_FILE = path.join(__dirname, 'overview_curation.json')
const RECENT_LIMIT = 6
const ARCHIVE_FILE = '交付归档.md'

function plain(s) {
  return String(s || '').replace(/`/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
}

function toPosix(s) {
  return s.split(path.sep).join('/')
}

function relLink(fromDir, target) {
  let rel = toPosix(path.relative(fromDir, target))
  if (/^[A-Za-z]:\//.test(rel)) return 'file:///' + rel
  if (!rel.startsWith('.')) rel = './' + rel
  return rel.replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')
}

function leadOfCode(code) {
  const parts = String(code || '').split('-')
  return parts.length >= 3 ? parts.slice(0, 2).join('-') : String(code || '')
}

function loadCuration(file = DEFAULT_CURATION_FILE) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  const topics = (Array.isArray(raw.topics) ? raw.topics : []).filter((t) => t && t.id && t.title)
  return {
    topics: topics.map((t) => ({ id: String(t.id), title: String(t.title) })),
    entries: raw.entries && typeof raw.entries === 'object' ? raw.entries : {},
  }
}

function readRoles(repoRoot) {
  const file = path.join(repoRoot, 'roles', 'README.md')
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  const roles = []
  let group = null
  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (line.includes('主责与独立岗位')) group = 'lead'
      else if (line.includes('成员岗位')) group = 'member'
      else group = null
      continue
    }
    if (!group || !line.trim().startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map((x) => x.trim())
    if (cells.length < 4 || /^[-: ]+$/.test(cells[0]) || cells[0] === '手册') continue
    const link = cells[0].match(/^\[([^\]]+)\]\(([^)]+)\)/)
    if (!link) continue
    const codeMatch = plain(cells[2]).match(/DC-\d+(?:-\d+)?/)
    if (!codeMatch) continue
    const code = codeMatch[0]
    const ownerCode = group === 'lead'
      ? code
      : (plain(cells[2]).match(/上级\s*(DC-\d+)/)?.[1] || leadOfCode(code))
    roles.push({
      group,
      file: link[2],
      title: plain(cells[1]),
      code,
      idText: plain(cells[2]),
      duty: plain(cells[3]),
      ownerCode,
    })
  }
  return roles
}

function parseCard(text) {
  const fields = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]\s*([^：:]{1,24})[：:]\s*(.*?)\s*$/)
    if (m && !Object.prototype.hasOwnProperty.call(fields, m[1].trim())) {
      fields[m[1].trim()] = m[2].trim()
    }
  }
  return fields
}

function countFiles(dir) {
  let n = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countFiles(path.join(dir, e.name))
    else if (e.isFile()) n += 1
  }
  return n
}

function cell(s) {
  return plain(s).replace(/\|/g, '\\|') || '—'
}

function readDeliveries(deliveryRoot, { curation = loadCuration() } = {}) {
  if (!fs.existsSync(deliveryRoot)) return []
  const out = []
  for (const e of fs.readdirSync(deliveryRoot, { withFileTypes: true })) {
    if (!e.isDirectory() || !/^RQ-\d{8}-\d+-/.test(e.name)) continue
    const dir = path.join(deliveryRoot, e.name)
    const card = path.join(dir, '交付卡.md')
    if (!fs.existsSync(card)) continue
    const fields = parseCard(fs.readFileSync(card, 'utf8'))
    const who = fields['派给谁'] || fields['本次验收经办'] || ''
    const code = who.match(/DC-\d+(?:-\d+)?/)?.[0] || ''
    const stripped = e.name.replace(/^RQ-\d{8}-\d+-/, '')
    // 旧镜像名可能带重复前缀：RQ-…-VIBESOUL-RQ-…-简称。只在展示时去掉，不改真实目录名。
    const displayName = stripped.replace(/^[A-Z][A-Z0-9_]*-RQ-\d{8}-\d+-/, '') || stripped
    const requestId = e.name.match(/^RQ-\d{8}-\d+/)?.[0] || ''
    const curated = curation.entries?.[requestId]
    const cardLine = plain(fields['一句话'] || '')
    // 新卡自带的「一句话」永远优先；旧卡没有时才有管理员按报告整理的人话口径。
    const rawSummary = cardLine || plain(curated?.summary) || plain(fields['要什么'] || '')
    const chars = Array.from(rawSummary)
    const summary = chars.length > 46 ? chars.slice(0, 46).join('') + '…' : rawSummary
    const report = path.join(dir, 'report.html')
    out.push({
      dir,
      dirName: e.name,
      requestId,
      shortName: displayName,
      displayName,
      fields,
      summary,
      summarySource: cardLine ? 'card' : (curated?.summary ? 'curation' : 'raw'),
      topicId: curated?.topic || 'other',
      hasReport: fs.existsSync(report),
      who,
      leadCode: leadOfCode(code),
      files: countFiles(dir),
      sortKey: fields['结单'] || '',
    })
  }
  return out.sort((a, b) => (b.sortKey || '').localeCompare(a.sortKey || '') || a.dirName.localeCompare(b.dirName))
}

function stamp() {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date())
  const pick = (t) => parts.find((p) => p.type === t)?.value || ''
  return `${pick('year')}-${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
}

function archivePathFor(outPath) {
  return path.join(path.dirname(outPath), ARCHIVE_FILE)
}

function linksFor(d, outDir) {
  const cardLink = relLink(outDir, path.join(d.dir, '交付卡.md'))
  const resultLink = d.hasReport ? relLink(outDir, path.join(d.dir, 'report.html')) : cardLink
  const extra = d.hasReport ? ` · [交付卡](${cardLink})` : ''
  return { title: `[${cell(d.displayName)}](${resultLink})`, extra }
}

function buildOverview({ repoRoot = REPO_ROOT, deliveryRoot = DEFAULT_DELIVERY_ROOT, outPath, curation = loadCuration(), recentLimit = RECENT_LIMIT } = {}) {
  const out = outPath || path.join(deliveryRoot, '总览.md')
  const outDir = path.dirname(out)
  const archiveOut = archivePathFor(out)
  const deliveries = readDeliveries(deliveryRoot, { curation })
  const recent = deliveries.slice(0, recentLimit)
  const lines = []

  lines.push('# 数字军团 · 创始人入口', '')
  lines.push(`> 自动生成 ${stamp()} · 只列已验收成品；在办过程与内部草稿不在此页。`, '')
  lines.push(`**要做新视频**：先填 [视频需求单 v1.2](${relLink(outDir, path.join(repoRoot, 'org', 'templates', '视频需求单_v1.md'))})；管家先查已有事实并预填，只把要你拍板的问题拿来问你，确认版本、写进本单基线并提交 Git 后再分工。`, '')
  lines.push(`**看全部成果**：[交付归档（${deliveries.length} 个）](${relLink(outDir, archiveOut)})，按主题分组。 · **岗位与规则**：[岗位索引](${relLink(outDir, path.join(repoRoot, 'roles', 'README.md'))}) · [视频需求单与协作交接](${relLink(outDir, path.join(repoRoot, 'org', 'knowledge', '20-视频需求单与协作交接.md'))})`, '')
  lines.push('- **在办过程稿**：`E:\\dsh-workspace\\worktrees\\<单号>`，只在查进度或排障时去看；不进入本页。规则 / 源码唯一真身在 `E:\\数字军团\\ArmyWan\\`。', '')
  lines.push(`## 最近交付（${recent.length} 个）`, '')
  for (const d of recent) {
    const { title, extra } = linksFor(d, outDir)
    const status = cell(d.fields['结论'] || d.fields['验收结论'])
    const date = cell(d.fields['结单'])
    lines.push(`- **${title}** ${cell(d.summary)} 验收：${status} · 结单：${date}${extra}`)
  }
  if (!recent.length) lines.push('（暂无已验收成品）')
  lines.push('')
  if (deliveries.length > recent.length) {
    lines.push(`> 这里只放最近 ${recent.length} 个；其余 ${deliveries.length - recent.length} 个在 [交付归档](${relLink(outDir, archiveOut)})，按主题按需查。`, '')
  }
  lines.push('> **读法**：「验收结论」是制度内的独立验收结果，不等于创始人对外发布 / 付费 / 上云批准。一句话优先取交付卡「一句话」；旧卡没有的，由管家按验收报告整理成 `overview_curation.json` 的编辑口径，不改原卡与结论。')
  lines.push('> **过程在哪**：草稿、证据和记录都留在各自任务目录；先看报告 / 交付卡。要改需求，先说指令，管家追加需求基线。')
  lines.push('')
  lines.push('---', '')
  lines.push(`生成器：\`E:\\数字军团\\ArmyWan\\corps\\plugin\\scripts\\build_overview.cjs\`；数据取自 \`E:\\移动云盘\\交付物\\*\\交付卡.md\` 与同目录生成器的 \`overview_curation.json\`。本文件自动生成，勿手改。`)
  lines.push('')
  return lines.join('\n')
}

function buildArchive({ repoRoot = REPO_ROOT, deliveryRoot = DEFAULT_DELIVERY_ROOT, outPath, curation = loadCuration() } = {}) {
  const out = outPath || path.join(deliveryRoot, ARCHIVE_FILE)
  const outDir = path.dirname(out)
  const deliveries = readDeliveries(deliveryRoot, { curation })
  const lines = []
  lines.push('# 交付归档 · 全部已验收成品', '')
  lines.push(`> 自动生成 ${stamp()} · 共 ${deliveries.length} 个，按主题分组。只看最近成果，回 [总览.md](${relLink(outDir, path.join(outDir, '总览.md'))})。`, '')
  lines.push('> 分组与一句人话来自生成器的 `overview_curation.json`；新卡请自带「一句话」。原卡与验收结论没有改动。', '')

  const known = new Map(curation.topics.map((t) => [t.id, t.title]))
  const present = new Map(curation.topics.map((t) => [t.id, []]))
  const extras = []
  for (const d of deliveries) {
    if (present.has(d.topicId)) present.get(d.topicId).push(d)
    else extras.push(d)
  }
  for (const t of curation.topics) {
    const items = present.get(t.id) || []
    if (!items.length) continue
    lines.push(`## ${t.title}（${items.length} 个）`, '')
    lines.push('| 交付物（点开看结果） | 一句话 | 验收结论 | 结单 |', '|---|---|---|---|')
    for (const d of items) {
      const { title, extra } = linksFor(d, outDir)
      const status = cell(d.fields['结论'] || d.fields['验收结论'])
      lines.push(`| ${title}${extra} | ${cell(d.summary)} | ${status} | ${cell(d.fields['结单'])} |`)
    }
    lines.push('')
  }
  if (extras.length) {
    lines.push(`## 其他已验收（${extras.length} 个）`, '')
    lines.push('| 交付物（点开看结果） | 一句话 | 验收结论 | 结单 |', '|---|---|---|---|')
    for (const d of extras) {
      const { title, extra } = linksFor(d, outDir)
      const status = cell(d.fields['结论'] || d.fields['验收结论'])
      lines.push(`| ${title}${extra} | ${cell(d.summary)} | ${status} | ${cell(d.fields['结单'])} |`)
    }
    lines.push('', '> 这些交付还没有分类；管家可在 `overview_curation.json` 补主题与一句人话。', '')
  }
  if (!deliveries.length) lines.push('（暂无已验收成品）', '')
  lines.push('---', '')
  lines.push('本文件与 `总览.md` 由同一个生成器自动写出，勿手改；要追问某单，先点开它的报告或交付卡。')
  lines.push('')
  return lines.join('\n')
}

function argValue(args, name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined
}

function rebuildOverview({ repoRoot = REPO_ROOT, deliveryRoot = DEFAULT_DELIVERY_ROOT, outPath, curationFile = DEFAULT_CURATION_FILE, curation } = {}) {
  const out = outPath || path.join(deliveryRoot, '总览.md')
  const archiveOut = archivePathFor(out)
  const activeCuration = curation || loadCuration(curationFile)
  const text = buildOverview({ repoRoot, deliveryRoot, outPath: out, curation: activeCuration })
  const archiveText = buildArchive({ repoRoot, deliveryRoot, outPath: archiveOut, curation: activeCuration })
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, text, 'utf8')
  fs.writeFileSync(archiveOut, archiveText, 'utf8')
  return { outPath: out, archivePath: archiveOut }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const deliveryRoot = argValue(args, '--delivery-root') || DEFAULT_DELIVERY_ROOT
  const outPath = argValue(args, '--out') || path.join(deliveryRoot, '总览.md')
  const curationFile = argValue(args, '--curation') || DEFAULT_CURATION_FILE
  const built = rebuildOverview({ deliveryRoot, outPath, curationFile })
  process.stdout.write(`总览已生成：${built.outPath}\n交付归档已生成：${built.archivePath}\n`)
}

module.exports = { readRoles, parseCard, readDeliveries, loadCuration, buildOverview, buildArchive, archivePathFor, rebuildOverview }
