#!/usr/bin/env node
/**
 * 知识条目入库校验（§31 摘要的暂行实现）。
 *
 * 这是格式/证据/审核记录的门禁，不代替 DC-01 的实质审核，也不代替
 * 创始人对事实层知识的书面批准。原文九字段尚未提供，字段名为落地基线。
 *
 * 用法：node org/tools/check-knowledge-entry.mjs <entry.json> [--root <repo>]
 */
import { readFile, stat, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REQUIRED_FIELDS = Object.freeze([
  'id', 'title', 'zone', 'scope', 'statement', 'evidence', 'verification', 'review', 'updatedAt',
])
export const ZONES = Object.freeze(['品牌', '领域', '经验', '待验证'])
export const VERIFICATIONS = Object.freeze(['已核实', '推断', '假设'])
export const LAYERS = Object.freeze(['事实层', '方法层', '经验层'])
const FORMAL_ZONES = new Set(['品牌', '领域', '经验'])
const CASE_RE = /^RQ-\d{8}-\d{2}(?:-[A-Za-z0-9]+)?$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const parseJson = (text) => JSON.parse(text.replace(/^\uFEFF/, ''))

function absent(value) {
  return value === undefined || value === null
    || (typeof value === 'string' && !value.trim())
    || (Array.isArray(value) && value.length === 0)
}

function within(root, candidate) {
  const rel = path.relative(root, candidate)
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))
}

async function findLibraryEntryIds(dir, excludeFile, out) {
  if (!existsSync(dir)) return
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) await findLibraryEntryIds(full, excludeFile, out)
    else if (ent.isFile() && ent.name.endsWith('.json') && !ent.name.startsWith('_') && path.resolve(full) !== path.resolve(excludeFile)) {
      try {
        const other = parseJson(await readFile(full, 'utf8'))
        if (other && typeof other.id === 'string') out.push({ id: other.id, file: full })
      } catch { /* 其他条目的语法问题由它自己的校验负责 */ }
    }
  }
}

// 工作树可以是 linked worktree；此时 <root>/.git 是指向 gitdir 的文件，
// state 永远由公共 git 目录下的 corps 保存（与 runtime.js 的 runtimeDir 一致）。
export async function resolveCorpsStatePath(repo) {
  const resolvedRepo = path.resolve(repo)
  const dotGit = path.join(resolvedRepo, '.git')
  let gitDir = dotGit
  try {
    const st = await stat(dotGit)
    if (st.isFile()) {
      const match = (await readFile(dotGit, 'utf8')).match(/^gitdir:\s*(.+?)\s*$/m)
      if (!match) return path.join(dotGit, 'corps', 'state.json')
      gitDir = path.resolve(resolvedRepo, match[1])
      const commonFile = path.join(gitDir, 'commondir')
      if (existsSync(commonFile)) {
        const common = (await readFile(commonFile, 'utf8')).trim()
        if (common) gitDir = path.resolve(gitDir, common)
      }
    }
  } catch { /* 保持原有失败路径：调用方会报告找不到 state.json */ }
  return path.join(gitDir, 'corps', 'state.json')
}

export async function validateKnowledgeEntry(entry, { root, filePath } = {}) {
  const repo = path.resolve(root || process.cwd())
  const errors = []
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('知识条目必须是 JSON 对象')
  }
  for (const field of REQUIRED_FIELDS) {
    // evidence=[] is meaningful for 待验证: the field must exist, but the
    // evidence-less entry is allowed only when verification is 假设.
    if (field === 'evidence') {
      if (entry[field] === undefined || entry[field] === null) errors.push(`缺必填字段 ${field}`)
    } else if (absent(entry[field])) errors.push(`缺必填字段 ${field}`)
  }
  if (errors.length) throw new Error(errors.join('; '))
  if (typeof entry.id !== 'string') errors.push('id 必须是字符串')
  if (typeof entry.title !== 'string') errors.push('title 必须是字符串')
  if (!ZONES.includes(entry.zone)) errors.push(`zone 必须是 ${ZONES.join('/')}`)
  if (!VERIFICATIONS.includes(entry.verification)) errors.push(`verification 必须是 ${VERIFICATIONS.join('/')}`)
  if (!DATE_RE.test(String(entry.updatedAt))) errors.push('updatedAt 必须是 YYYY-MM-DD')
  if (entry.zone === '品牌' && !/^品牌:[A-Za-z0-9_-]+$/.test(String(entry.scope))) errors.push('品牌知识 scope 必须形如 品牌:VIBESOUL')
  if (entry.zone === '品牌' && /^品牌:/.test(String(entry.scope))) {
    const registry = path.join(repo, 'org', 'knowledge', '品牌注册表.md')
    if (!existsSync(registry)) errors.push('缺品牌注册表，不能核品牌范围')
    else {
      const text = await readFile(registry, 'utf8')
      const code = entry.scope.replace(/^品牌:/, '')
      if (!text.includes(code)) errors.push(`品牌范围 ${code} 不在品牌注册表`)
    }
  }
  if (!Array.isArray(entry.evidence)) errors.push('evidence 必须是数组')
  else {
    if (FORMAL_ZONES.has(entry.zone) && entry.evidence.length === 0) errors.push('正式区条目 evidence 至少一条')
    if (entry.zone === '待验证' && entry.evidence.length === 0 && entry.verification !== '假设') errors.push('无证据的待验证条目 verification 必须是 假设')
  }
  const statePath = await resolveCorpsStatePath(repo)
  let state = null
  if (Array.isArray(entry.evidence) && entry.evidence.length) {
    if (!existsSync(statePath)) errors.push(`找不到 ${statePath}，无法核单号证据`)
    else {
      try { state = parseJson(await readFile(statePath, 'utf8')) } catch { errors.push('state.json 不可读，无法核单号证据') }
    }
    for (const [i, ref] of entry.evidence.entries()) {
      if (typeof ref !== 'string' || !ref.trim()) { errors.push(`evidence[${i}] 必须是非空字符串`); continue }
      if (CASE_RE.test(ref)) {
        if (state && !state.cases?.[ref]) errors.push(`evidence[${i}] 单号 ${ref} 未在 state.json 登记`)
        continue
      }
      if (/^[a-z]+:\/\//i.test(ref) || path.isAbsolute(ref) || /^[A-Za-z]:[\\/]/.test(ref)) {
        errors.push(`evidence[${i}] 必须是仓库内相对路径或已登记单号，不能是网络地址/绝对路径`)
        continue
      }
      const abs = path.resolve(repo, ref)
      if (!within(repo, abs)) { errors.push(`evidence[${i}] 越出仓库`); continue }
      try { const st = await stat(abs); if (!st.isFile()) errors.push(`evidence[${i}] 不是文件：${ref}`) }
      catch { errors.push(`evidence[${i}] 不存在：${ref}`) }
    }
  }
  if (!entry.review || typeof entry.review !== 'object' || Array.isArray(entry.review)) errors.push('review 必须是对象')
  else {
    const r = entry.review
    if (!LAYERS.includes(r.layer)) errors.push('review.layer 必须是 事实层/方法层/经验层')
    if (!r.proposer || typeof r.proposer !== 'string') errors.push('review.proposer 必填')
    if (!r.reviewer || typeof r.reviewer !== 'string') errors.push('review.reviewer 必填')
    if (!r.status || typeof r.status !== 'string') errors.push('review.status 必填')
    if (FORMAL_ZONES.has(entry.zone)) {
      if (entry.verification === '假设') errors.push('正式区不得以 假设 入库')
      if (r.reviewer !== 'DC-01') errors.push('正式区 review.reviewer 必须是 DC-01')
      if (r.status !== 'DC-01审核通过') errors.push('正式区 review.status 必须是 DC-01审核通过')
      if (!/^\d{4}-\d{2}-\d{2}/.test(String(r.reviewedAt || ''))) errors.push('正式区 review.reviewedAt 必填')
      if (r.layer === '事实层' && !String(r.founderWrittenApproval || '').trim()) errors.push('事实层缺创始人书面批准引用，拒绝入库')
    }
  }
  if (filePath && existsSync(path.join(repo, 'org', 'knowledge', '知识库'))) {
    const others = []
    await findLibraryEntryIds(path.join(repo, 'org', 'knowledge', '知识库'), filePath, others)
    if (others.some(x => x.id === entry.id)) errors.push(`id 重复：${entry.id}`)
  }
  if (errors.length) throw new Error(errors.join('; '))
  return { ok: true, id: entry.id, zone: entry.zone, verification: entry.verification }
}

async function main() {
  const args = process.argv.slice(2)
  let file = ''
  let root = ''
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root') { root = args[++i] || ''; continue }
    if (!file) file = args[i]
  }
  if (!file) throw new Error('用法：node org/tools/check-knowledge-entry.mjs <entry.json> [--root <repo>]')
  const thisDir = path.dirname(fileURLToPath(import.meta.url))
  const repo = path.resolve(root || path.resolve(thisDir, '..', '..'))
  const abs = path.resolve(file)
  let entry
  try { entry = parseJson(await readFile(abs, 'utf8')) } catch (e) { throw new Error(`条目不可解析 ${abs}：${e.message}`) }
  const result = await validateKnowledgeEntry(entry, { root: repo, filePath: abs })
  console.log(`PASS 知识条目 ${result.id} · ${result.zone} · ${result.verification} · ${abs}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`REJECT 知识条目：${e.message}`); process.exitCode = 1 })
}
