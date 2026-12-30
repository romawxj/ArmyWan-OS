/**
 * GG-06：知识条目的唯一写入口。
 *
 * 校验器只回答“这条能不能收”，不负责落盘。这里在同一把军团锁内做：
 * 校验 → 不可覆盖写入 → 已签名 state 留回执 → 追加审计。任何一步失败
 * 都不留下一个看似入库的条目；写入口不接受调用者自报的路径或哈希。
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
// 随 npm 包一起发布的校验器副本；源仓库由 scripts/sync-knowledge-checker.cjs 同步。
// 不能写 ../../org/…：profile 会按 package.json 的 files 白名单复制插件，包外相对路径不存在。
import { validateKnowledgeEntry, ZONES } from './check-knowledge-entry.mjs'
import { appendAuditEvent, readCorpsState, writeCorpsState } from './runtime.js'

const ENTRY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/
const BRAND_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/

export function knowledgeEntryDestination(home, entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error('GG-06: 知识条目必须是 JSON 对象')
  }
  const id = String(entry.id || '')
  if (!ENTRY_ID_RE.test(id)) throw new Error('GG-06: 知识条目 id 只能含字母、数字、点、下划线和连字符')
  if (!ZONES.includes(entry.zone)) throw new Error(`GG-06: 知识条目 zone 必须是 ${ZONES.join('/')}`)
  let zoneDir
  if (entry.zone === '品牌') {
    const code = String(entry.scope || '').replace(/^品牌:/, '')
    if (!BRAND_CODE_RE.test(code)) throw new Error('GG-06: 品牌知识 scope 必须是 品牌:<品牌代码>')
    zoneDir = join('品牌', code)
  } else {
    zoneDir = entry.zone
  }
  return resolve(home, 'org', 'knowledge', '知识库', zoneDir, `${id}.json`)
}

function evidenceDigest(entry) {
  return createHash('sha256').update(JSON.stringify(entry.evidence), 'utf8').digest('hex')
}

/**
 * 写入一条已审核知识。调用者必须持有军团写锁；读取、校验、写入与状态回执
 * 在同一临界区内。入口不接收目标路径与摘要，二者都由已校验内容计算。
 */
export async function ingestKnowledgeEntry({ home, entryJson, sessionId } = {}) {
  if (!home) throw new Error('GG-06: 缺少军团根目录')
  if (typeof entryJson !== 'string' || !entryJson.trim()) {
    throw new Error('GG-06: entry_json 必须是单条知识 JSON 文本')
  }
  let entry
  try { entry = JSON.parse(entryJson.replace(/^\uFEFF/, '')) }
  catch (error) { throw new Error(`GG-06: entry_json 不是合法 JSON：${error.message}`) }

  const root = resolve(home)
  const destination = knowledgeEntryDestination(root, entry)
  if (existsSync(destination)) {
    throw new Error(`GG-06: 知识条目 ${entry.id} 已存在，拒绝覆盖；修订须使用新 id`)
  }

  const state = await readCorpsState(root)
  const known = state.knowledge && typeof state.knowledge === 'object'
    && state.knowledge.entries && typeof state.knowledge.entries === 'object'
    ? state.knowledge.entries : {}
  if (known[entry.id]) {
    throw new Error(`GG-06: 知识条目 ${entry.id} 已有入库回执，拒绝重放或覆盖`)
  }

  const checked = await validateKnowledgeEntry(entry, { root, filePath: destination })
  const content = JSON.stringify(entry, null, 2) + '\n'
  const sha256 = createHash('sha256').update(content, 'utf8').digest('hex')
  const ingestedAt = new Date().toISOString()
  const receipt = {
    version: 1,
    id: entry.id,
    title: entry.title,
    zone: checked.zone,
    scope: entry.scope,
    verification: checked.verification,
    layer: entry.review.layer,
    reviewer: entry.review.reviewer,
    reviewStatus: entry.review.status,
    reviewedAt: entry.review.reviewedAt || null,
    founderWrittenApproval: entry.review.founderWrittenApproval || null,
    path: relative(root, destination).replaceAll('\\', '/'),
    sha256,
    evidence: entry.evidence.slice(),
    evidenceSha256: evidenceDigest(entry),
    ingestedAt,
    bySession: sessionId ? String(sessionId) : null,
  }

  await mkdir(dirname(destination), { recursive: true })
  let fileWritten = false
  try {
    // wx 是落盘层的最后一道防覆盖：即使前面的 exists 检查遇到竞态，也不截断旧文件。
    await writeFile(destination, content, { encoding: 'utf8', flag: 'wx' })
    fileWritten = true
    const next = {
      ...state,
      knowledge: {
        version: 1,
        entries: { ...known, [entry.id]: receipt },
      },
    }
    await writeCorpsState(root, next)
  } catch (error) {
    if (fileWritten) {
      try { await unlink(destination) } catch { /* 保留原始失败；错误信息会报告未完成入库 */ }
    }
    throw new Error(`GG-06: 知识条目入库未完成：${error?.message || String(error)}`)
  }

  await appendAuditEvent(root, { event: 'knowledge-ingested', ...receipt })
  return { ok: true, ...receipt }
}
