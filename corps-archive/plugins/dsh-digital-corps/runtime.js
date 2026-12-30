/**
 * 军团插件的跨进程写锁和运行状态。
 *
 * 台账、工作树和主工作树是多个 DSH profile 共用的仓库资源；dispatch.js 里的
 * Promise 队列只能串行化一个 Node 进程，所以真正的写入还必须在仓库的
 * git-common-dir 下抢一把 OS 级目录锁。状态文件也放在那里，不进工作树。
 */

import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { promisify } from 'node:util'
import { appendFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { locateRepo } from './worktree.js'
import { sealStateDocument, stateKeyPath, verifyStateDocument } from './state-integrity.js'

const run = promisify(execFile)
const LOCK_NAME = 'write.lock'
const STATE_NAME = 'state.json'
const AUDIT_NAME = 'audit.jsonl'
const AUDIT_PENDING_DIR = 'audit-pending'

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

function errorText(error) {
  return error && error.message ? error.message : String(error)
}

// Windows may spell the same directory with a long user name and its 8.3 alias
// (for example runneradmin vs RUNNER~1). Git can return one form while a caller
// or temp directory uses the other. Resolve existing ancestors before comparing
// so containment checks do not reject a legitimate path because of that alias.
function canonicalPath(value) {
  const absolute = resolve(String(value))
  try {
    return realpathSync.native(absolute)
  } catch {
    const parent = dirname(absolute)
    if (parent === absolute) return absolute
    return join(canonicalPath(parent), basename(absolute))
  }
}

function isInside(root, target) {
  const rel = relative(canonicalPath(root), canonicalPath(target))
  return rel !== '' && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../') && !isAbsolute(rel)
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback
    if (error instanceof SyntaxError) {
      throw new Error(`corps runtime: cannot parse ${path}: ${error.message}`)
    }
    throw error
  }
}

async function writeJsonAtomic(path, value) {
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
    await rename(tmp, path)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

/** Git 仓库下的私有运行目录；非 Git 军团根退回到仓库外的 `.corps-runtime`。 */
export async function runtimeDir(home) {
  const root = resolve(String(home))
  const repo = await locateRepo(root)
  if (!repo) return join(root, '.corps-runtime')
  try {
    const out = await run('git', ['-C', repo, 'rev-parse', '--git-common-dir'], {
      encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024,
    })
    let common = String(out.stdout || '').trim()
    if (!common) throw new Error('empty git-common-dir')
    if (!isAbsolute(common)) common = resolve(repo, common)
    return join(common, 'corps')
  } catch (error) {
    throw new Error(`corps runtime: cannot locate git-common-dir for ${repo}: ${errorText(error)}`)
  }
}

async function flushPendingAudit(dir) {
  const pendingDir = join(dir, AUDIT_PENDING_DIR)
  let names
  try {
    names = (await readdir(pendingDir)).filter((name) => name.endsWith('.jsonl')).sort()
  } catch (error) {
    if (error?.code === 'ENOENT') return 0
    throw error
  }
  for (const name of names) {
    const file = join(pendingDir, name)
    await appendFile(join(dir, AUDIT_NAME), await readFile(file, 'utf8'), 'utf8')
    await rm(file, { force: true })
  }
  return names.length
}

/**
 * 追加审计。主日志不可写时先落一份持久补偿文件；下一次主日志可写时按文件名
 * 顺序补放，再追加当前事件。两者都失败才抛错，绝不把“不知道是否留痕”当作成功。
 * 文件由 writeFile(flag: wx) + 随机名创建，避免覆盖其他进程的补偿记录。
 */
async function appendAudit(dir, event) {
  await mkdir(dir, { recursive: true })
  const line = JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n'
  try {
    await flushPendingAudit(dir)
    await appendFile(join(dir, AUDIT_NAME), line, 'utf8')
  } catch (primaryError) {
    const pendingDir = join(dir, AUDIT_PENDING_DIR)
    const pendingFile = join(pendingDir, `${Date.now()}-${process.pid}-${randomUUID()}.jsonl`)
    try {
      await mkdir(pendingDir, { recursive: true })
      await writeFile(pendingFile, line, { encoding: 'utf8', flag: 'wx' })
    } catch (queueError) {
      throw new Error(`corps audit: append failed (${errorText(primaryError)}); durable compensation queue failed (${errorText(queueError)})`)
    }
  }
}

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error && error.code === 'EPERM'
  }
}

async function readOwner(lockPath) {
  try {
    return JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8'))
  } catch {
    return null
  }
}

async function lockIsStale(lockPath, staleMs) {
  const owner = await readOwner(lockPath)
  const now = Date.now()
  if (!owner) {
    try {
      const info = await stat(lockPath)
      return now - info.mtimeMs > staleMs
    } catch {
      return false
    }
  }
  const last = Number(owner.heartbeatAt || owner.createdAt || 0)
  if (owner.hostname === hostname() && Number.isInteger(owner.pid) && !processAlive(owner.pid)) return true
  return !last || now - last > staleMs
}

async function writeOwner(lockPath, owner) {
  // 心跳和等锁者会同时读这个文件；必须整文件替换，不能让读方撞上半写的 JSON。
  await writeJsonAtomic(join(lockPath, 'owner.json'), owner)
}

async function releaseLock(lockPath, token, dir, operation) {
  const owner = await readOwner(lockPath)
  if (!owner || owner.token !== token) return
  const moved = `${lockPath}.release-${token}`
  try {
    await rename(lockPath, moved)
    await rm(moved, { recursive: true, force: true })
    await appendAudit(dir, { event: 'lock-released', operation, owner: { pid: owner.pid, hostname: owner.hostname, token: owner.token } })
  } catch {
    // 锁已交给新的持有者或已消失，不再动它。
  }
}

/**
 * 在仓库写锁内执行一个会修改台账、工作树或 Git 的操作。
 * 同进程调用由 dispatch.js 的队列串行；这里负责跨进程互斥、心跳和死锁恢复。
 */
export async function withCorpsLock(home, operation, task, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 30000
  const staleMs = Number.isFinite(options.staleMs) ? options.staleMs : 60000
  const dir = await runtimeDir(home)
  const locks = join(dir, 'locks')
  await mkdir(locks, { recursive: true })
  const lockPath = join(locks, LOCK_NAME)
  const token = randomUUID()
  const owner = {
    pid: process.pid,
    hostname: hostname(),
    token,
    operation,
    createdAt: Date.now(),
    heartbeatAt: Date.now(),
  }
  const started = Date.now()
  let acquired = false

  while (!acquired) {
    try {
      await mkdir(lockPath)
      acquired = true
    } catch (error) {
      if (error.code === 'EEXIST') {
        const holder = await readOwner(lockPath)
        if (await lockIsStale(lockPath, staleMs)) {
          const stalePath = `${lockPath}.stale-${token}`
          try {
            await rename(lockPath, stalePath)
            await rm(stalePath, { recursive: true, force: true })
            await appendAudit(dir, { event: 'lock-recovered', operation, staleOwner: holder })
            continue
          } catch {
            // 另一个等待者先一步回收了；回到循环继续争锁。
            continue
          }
        }
        if (Date.now() - started >= timeoutMs) {
          await appendAudit(dir, { event: 'lock-timeout', operation, holder })
          const who = holder
            ? `${holder.hostname || '?'}:${holder.pid || '?'} (${holder.operation || '?'}), heartbeat ${new Date(holder.heartbeatAt || 0).toISOString()}`
            : 'unknown holder'
          throw new Error(`corps runtime: timed out after ${timeoutMs}ms waiting for write lock held by ${who}; no writes were made`)
        }
        await sleep(50 + Math.floor(Math.random() * 50))
        continue
      }
      throw error
    }
    try {
      await writeOwner(lockPath, owner)
    } catch (error) {
      await rm(lockPath, { recursive: true, force: true }).catch(() => {})
      throw error
    }
  }

  await appendAudit(dir, { event: 'lock-acquired', operation, owner: { pid: owner.pid, hostname: owner.hostname, token } })
  let heartbeatBusy = false
  let heartbeatInFlight = null
  const heartbeat = setInterval(() => {
    if (heartbeatBusy) return
    heartbeatBusy = true
    heartbeatInFlight = readOwner(lockPath).then((current) => {
      if (!current || current.token !== token) return
      current.heartbeatAt = Date.now()
      return writeOwner(lockPath, current)
    }).catch(() => {}).finally(() => { heartbeatBusy = false })
  }, Math.max(1000, Math.floor(staleMs / 4)))
  heartbeat.unref?.()

  try {
    return await task()
  } finally {
    clearInterval(heartbeat)
    // 未完成的心跳必须结束后才能把锁目录交出去；否则旧持有者可能在
    // 新持有者拿到锁之后才写回旧 token，让新锁无法正常释放。
    if (heartbeatInFlight) await heartbeatInFlight
    await releaseLock(lockPath, token, dir, operation)
  }
}

/**
 * v3 §5.3 / §28.3 的唯一流程状态字典。验收结论另存 reviews / approvals，
 * 不再用「在办 / 行 / 不行 / 已停」充当流程状态。
 */
export const CASE_STATES = Object.freeze(['进行中', '待验收', '卡住', '待批准', '已完成'])
export const CHECK_RESULTS = Object.freeze(['齐', '不齐'])
export const REVIEW_RESULTS = Object.freeze(['通过', '不通过'])
export const STATE_VERSION = 2

export function emptyCorpsState() {
  return { version: STATE_VERSION, schema: 'corps-runtime/2', cases: {}, members: {}, stops: {}, founderApprovals: [] }
}

function arrayField(value) {
  return Array.isArray(value) ? value : []
}

function normalizeCase(entry, legacy) {
  const c = entry && typeof entry === 'object' ? entry : {}
  return {
    ...c,
    ...(c.status ? {} : { status: '进行中' }),
    ...(legacy ? { migratedFromV1: true } : {}),
    checks: arrayField(c.checks),
    reviews: arrayField(c.reviews),
    approvals: arrayField(c.approvals),
    pxfReviews: arrayField(c.pxfReviews),
    products: arrayField(c.products),
    steps: arrayField(c.steps),
    dependencies: arrayField(c.dependencies),
    dispatches: arrayField(c.dispatches),
    releases: arrayField(c.releases),
  }
}

/**
 * 把 v1 的运行状态映射成 v2：保留原先全部字段和停令回执，只增加新结构。
 * 旧状态没有流程状态，保守地标为「进行中」并留下 migratedFromV1；不把它当作已验收。
 */
export function migrateCorpsState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('corps runtime: state document must be an object')
  }
  if (raw.version !== 1 && raw.version !== STATE_VERSION) {
    throw new Error(`corps runtime: unsupported state version ${JSON.stringify(raw.version)}`)
  }
  if (!raw.cases || typeof raw.cases !== 'object' || Array.isArray(raw.cases)) {
    throw new Error('corps runtime: state document has no cases object')
  }
  const legacy = raw.version === 1
  const state = {
    ...raw,
    version: STATE_VERSION,
    schema: 'corps-runtime/2',
    cases: Object.fromEntries(Object.entries(raw.cases).map(([caseNo, entry]) => [caseNo, normalizeCase(entry, legacy)])),
    members: raw.members && typeof raw.members === 'object' && !Array.isArray(raw.members) ? raw.members : {},
    stops: raw.stops && typeof raw.stops === 'object' && !Array.isArray(raw.stops) ? raw.stops : {},
    founderApprovals: arrayField(raw.founderApprovals),
  }
  return state
}

/** 读持久状态。调用方必须已经持有写锁（只读查询可例外）。 */
export async function readCorpsState(home) {
  const dir = await runtimeDir(home)
  const path = join(dir, STATE_NAME)
  const raw = await readJson(path, null)
  if (raw === null) return migrateCorpsState(emptyCorpsState())
  try {
    await verifyStateDocument(raw)
    return migrateCorpsState(raw)
  } catch (error) {
    throw new Error(`${error.message} at ${path}`)
  }
}

/** 写持久状态。调用方必须已经持有写锁。 */
export async function writeCorpsState(home, state) {
  const dir = await runtimeDir(home)
  await mkdir(dir, { recursive: true })
  const sealed = await sealStateDocument(state)
  await writeJsonAtomic(join(dir, STATE_NAME), sealed)
  return sealed
}

/**
 * GG-02 的一次性升级入口：只允许在“状态未签且 profile 还没有密钥”时建立
 * 第一份 HMAC。签过名的状态验签失败、或密钥已存在而状态没有签名，都拒绝
 * 自动补签，避免把可能的篡改洗成合法。已有签名且有效时为无副作用 no-op。
 */
export async function provisionStateIntegrity(home) {
  return withCorpsLock(home, 'provision-state-integrity', async () => {
    const dir = await runtimeDir(home)
    const path = join(dir, STATE_NAME)
    const raw = await readJson(path, null)
    if (raw === null) throw new Error(`corps runtime: state file not found at ${path}`)
    if (raw._integrity) {
      await verifyStateDocument(raw)
      return { status: 'already-sealed', path }
    }
    let keyExists = true
    try { await stat(stateKeyPath()) } catch (error) { if (error?.code === 'ENOENT') keyExists = false; else throw error }
    if (keyExists) throw new Error('corps runtime: refusing to seal unsigned state because the profile signing key already exists (possible signature removal)')
    const sealed = await sealStateDocument(raw)
    await writeJsonAtomic(path, sealed)
    return { status: 'sealed', path, key: stateKeyPath() }
  })
}

/**
 * 追加一条运行审计事件。停令/放行必须调用这里：state.json 是可恢复的当前状态，
 * audit.jsonl 保留不可被后续放行覆盖的追加式回执。
 */
export async function appendAuditEvent(home, event) {
  const dir = await runtimeDir(home)
  await appendAudit(dir, event)
}

/** 显式补放补偿队列；导出/自检前调用可证明“主日志 + 待补放记录”的边界。 */
export async function flushAuditQueue(home) {
  const dir = await runtimeDir(home)
  const flushed = await flushPendingAudit(dir)
  return { flushed }
}

/** 测试与排障用：读取审计日志尾部。 */
export async function readAuditTail(home, limit = 20) {
  const dir = await runtimeDir(home)
  try {
    const raw = await readFile(join(dir, AUDIT_NAME), 'utf8')
    return raw.split(/\r?\n/).filter(Boolean).slice(-limit).map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

export { isInside, canonicalPath, errorText }
