/**
 * 军团每单一个 Git worktree（技术编排的底座）。
 *
 * 这里不调用 Orca：Orca 的 worktree 本质也是 Git worktree。军团把「开工作树、
 * 把过程件收进本单分支、验收后合回 main」做成插件可调用的窄接口；Orca 只作为
 * 可选的观察与评审台。这样 DSH 管家原地派出的子代理也能真正隔离。
 *
 * 纪律：
 *  - 工作树默认在仓库根的 .worktrees/<caseNo>/；可由 worktreeRoot 指向仓库外（建议 E:\dsh-workspace\worktrees），
 *    在仓库内时必须被 .gitignore 忽略；配置 sparseCheckout 时只检规则、源码、本单任务目录和必读文件，
 *    不再为每张单复制整套历史交付物；
 *  - 一个单号一个分支 corps/<caseNo>，返工沿用同一个工作树；
 *  - 主工作树（main）只由管家在验收时合入；台账永远只写主工作树；
 *  - 合入只允许本单过程任务目录，员工在同一工作树里改的其他文件不合入。
 */

import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, lstat, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { verifyStateDocument } from './state-integrity.js'
import { deliveryApprovalObject, deliveryApprovalDigest, deliveryApprovalProblem } from './approval-receipt.js'

const run = promisify(execFile)
const MAX_BUFFER = 16 * 1024 * 1024

function text(value) {
  return Buffer.isBuffer(value) ? value.toString('utf8') : String(value ?? '')
}

async function git(cwd, args, allowed = [0], extraEnv = {}) {
  try {
    const out = await run('git', ['-c', 'core.quotePath=false', '-C', cwd, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: MAX_BUFFER,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...extraEnv },
    })
    return { code: 0, stdout: text(out.stdout).trimEnd(), stderr: text(out.stderr).trimEnd() }
  } catch (error) {
    const code = typeof error?.code === 'number' ? error.code : -1
    if (allowed.includes(code)) {
      return { code, stdout: text(error?.stdout).trimEnd(), stderr: text(error?.stderr).trimEnd() }
    }
    const detail = text(error?.stderr || error?.message).trim()
    throw new Error(`git ${args.join(' ')} failed: ${detail || 'unknown error'}`)
  }
}

function posix(path) {
  return path.replace(/\\/g, '/')
}

// Git and temp-directory callers can disagree on Windows long name vs 8.3 alias.
// Resolve existing ancestors before comparing so the same directory compares equal.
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

/** 只接受不含路径分隔符、不能以 - 开头的单号，防止借单号做路径/参数注入。 */
export function assertCaseNo(caseNo) {
  const value = String(caseNo ?? '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)) {
    throw new Error(`corps worktree: invalid case number ${JSON.stringify(caseNo)}`)
  }
  return value
}

export function branchOf(caseNo) {
  return `corps/${assertCaseNo(caseNo)}`
}

export async function locateRepo(home) {
  const cwd = resolve(String(home))
  try {
    const out = await git(cwd, ['rev-parse', '--show-toplevel'])
    return resolve(out.stdout.split(/\r?\n/).filter(Boolean).at(-1))
  } catch (error) {
    if (/not a git repository|not a git repo|不是一个 git 仓库|不是 git 仓库/i.test(error.message)) return null
    throw error
  }
}

/** 军团根是否处于 Git 仓库；是则每张新单都必须走工作树，不再允许共享 cwd 的旧路。 */
export async function isGitWorktreeHome(home) {
  return Boolean(await locateRepo(home))
}

function normalizeGitPath(path) {
  return posix(String(path)).replace(/^\.\//, '')
}

// 管家在 main 工作树里直接写的调度记录、知识条目常常早于下一次工具调用
// 才想起要提交。这些目录是纯文档/数据，不参与插件代码执行；门禁在继续前
// 自动收口为 checkpoint 提交。源码、模板、安装物等其他脏路径仍 fail-closed。
function isStewardDocPath(path) {
  const p = normalizeGitPath(path)
  if (p === 'org/knowledge/05-台账.md') return false
  return p.startsWith('org/调度/') || p.startsWith('org/knowledge/')
}

function hasInProgressGitOperation(repoRoot) {
  return Promise.all(['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].map(async (ref) => {
    const checked = await git(repoRoot, ['rev-parse', '--verify', '--quiet', ref], [0, 1])
    return checked.code === 0
  })).then((flags) => flags.some(Boolean))
}

/**
 * 写台账、开新工作树或验收之前的主工作树门禁。
 * 默认要求 main 分支、无进行中的 merge/rebase 且工作树干净；`allowLedgerDirty`
 * 只在验收重试时需要，用来识别上一次已经写盘但尚未提交的台账。
 * 仅由管家直接写入的调度/知识文档（台账除外）会自动做一次 checkpoint 提交；
 * 其它任何脏路径仍拒绝继续。
 */
export async function assertMainReady(home, { allowLedgerDirty = false } = {}) {
  const repoRoot = await locateRepo(home)
  if (!repoRoot) return null
  const branch = (await git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'], [0, 1])).stdout.trim()
  if (!branch) throw new Error(`corps worktree: ${repoRoot} is detached; check out main before writing the ledger`)
  if (branch !== 'main') {
    throw new Error(`corps worktree: the main working tree is on ${branch}; check out main before writing the ledger or accepting a case`)
  }
  if (await hasInProgressGitOperation(repoRoot)) {
    throw new Error(`corps worktree: ${repoRoot} has an unfinished merge/rebase/cherry-pick/revert; resolve or abort it before writing the ledger`)
  }
  // -z 不做路径引号转义：中文路径、空格路径和 PowerShell 默认编码都不会改变台账文件名。
  const status = await git(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--no-renames'])
  let dirty = parseStatus(status.stdout)
  if (allowLedgerDirty) {
    dirty = dirty.filter((path) => normalizeGitPath(path) !== normalizeGitPath('org/knowledge/05-台账.md'))
  }
  if (dirty.length > 0) {
    const checkpointable = dirty.filter(isStewardDocPath)
    if (checkpointable.length > 0 && checkpointable.length === dirty.length) {
      // 只提交这些文档路径，不带入调用方在 index 里的任何其它改动。
      await git(repoRoot, ['add', '-A', '--', ...checkpointable])
      const staged = await git(repoRoot, ['diff', '--cached', '--quiet', '--', ...checkpointable], [0, 1])
      if (staged.code !== 0) {
        await git(repoRoot, ['commit', '--only', '-m', 'chore(corps): checkpoint steward docs before gate', '--', ...checkpointable])
      }
      dirty = []
    }
  }
  if (dirty.length > 0) {
    throw new Error(`corps worktree: ${repoRoot} is not clean; commit, stash or remove these paths before continuing: ${dirty.slice(0, 8).join(', ')}${dirty.length > 8 ? ' …' : ''}`)
  }
  const head = (await git(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()
  return { repoRoot, branch, head }
}

/**
 * 把台账工作区的改动保存为一个只改台账的提交。调用方必须先写锁并写完台账。
 * 不会把其他已暂存或未暂存的路径带进提交。
 */
export async function commitLedgerChange(home, message) {
  const ready = await assertMainReady(home, { allowLedgerDirty: true })
  if (!ready) return { committed: false, git: false }
  const ledger = 'org/knowledge/05-台账.md'
  await git(ready.repoRoot, ['add', '--', ledger])
  const staged = await git(ready.repoRoot, ['diff', '--cached', '--quiet', '--', ledger], [0, 1])
  if (staged.code === 0) {
    return { committed: false, git: true, commit: ready.head }
  }
  await git(ready.repoRoot, ['commit', '--only', '-m', String(message), '--', ledger])
  const commit = (await git(ready.repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()
  return { committed: true, git: true, commit }
}

function parseWorktrees(porcelain) {
  const list = []
  let item = null
  for (const line of porcelain.split(/\r?\n/)) {
    if (!line.trim()) {
      if (item) list.push(item)
      item = null
      continue
    }
    if (line.startsWith('worktree ')) {
      if (item) list.push(item)
      item = { path: line.slice('worktree '.length), branch: '', head: '' }
    } else if (item && line.startsWith('branch ')) {
      item.branch = line.slice('branch '.length)
    } else if (item && line.startsWith('HEAD ')) {
      item.head = line.slice('HEAD '.length)
    }
  }
  if (item) list.push(item)
  return list
}

/**
 * 查本单是否已有工作树；有分支但没有工作树时报错（不要静默从 main 另开，
 * 否则上一版的返工内容会「失踪」）。不是 Git 仓库时返回 null，供旧调用兼容。
 */
export async function findCaseWorktree(home, caseNo) {
  const id = assertCaseNo(caseNo)
  const repoRoot = await locateRepo(home)
  if (!repoRoot) return null
  const branch = branchOf(id)
  const ref = `refs/heads/${branch}`
  const listed = await git(repoRoot, ['worktree', 'list', '--porcelain'])
  const found = parseWorktrees(listed.stdout).find((item) => item.branch === ref)
  if (found) {
    const path = resolve(found.path)
    if (!existsSync(path)) {
      throw new Error(`corps worktree: branch ${branch} is registered at missing path ${path}; restore it with "git worktree repair" or remove the stale worktree entry first`)
    }
    return { repoRoot, path, branch, head: found.head }
  }
  const hasBranch = await git(repoRoot, ['show-ref', '--verify', '--quiet', ref], [0, 1])
  if (hasBranch.code === 0) {
    throw new Error(`corps worktree: branch ${branch} exists but has no active worktree; restore it with "git -C \"${repoRoot}\" worktree add \"${join(repoRoot, '.worktrees', id)}\" ${branch}"`)
  }
  return null
}

function normalizeSparsePatterns(value) {
  if (!Array.isArray(value)) return []
  return value.map((item) => String(item).trim()).filter(Boolean)
}

function resolveWorktreeStorage(repoRoot, worktreeRoot) {
  const raw = String(worktreeRoot || '').trim()
  const storage = raw ? (isAbsolute(raw) ? resolve(raw) : resolve(repoRoot, raw)) : join(repoRoot, '.worktrees')
  if (storage === resolve(repoRoot)) {
    throw new Error('corps worktree: worktreeRoot must not be the repository root')
  }
  return storage
}

/**
 * 取得本单工作树，没有就从当前 main HEAD 新开；已有的原样复用（返工）。
 * 默认仍在仓库根 .worktrees/（必须已 .gitignore）；worktreeRoot 可把新工作树放到仓库外。
 * sparseCheckout 仅在新建时生效：先普通完成 worktree add，再设 sparse-checkout，让 Git 清理掉
 * 不在本单读取范围内的已跟踪文件，索引保持干净。sparseExtra 用来追加本单任务目录和 preReading。
 */
export async function ensureCaseWorktree(home, caseNo, { base, worktreeRoot = '', sparseCheckout = [], sparseExtra = [] } = {}) {
  const id = assertCaseNo(caseNo)
  const existing = await findCaseWorktree(home, id)
  if (existing) return { ...existing, created: false }
  const repoRoot = await locateRepo(home)
  if (!repoRoot) throw new Error(`corps worktree: ${resolve(String(home))} is not a Git repository`)
  const start = base ? String(base).trim() : (await git(repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()
  if (!/^[0-9a-f]{7,64}$/i.test(start)) throw new Error(`corps worktree: invalid base commit ${JSON.stringify(base)}`)
  await git(repoRoot, ['cat-file', '-e', `${start}^{commit}`])
  const ancestor = await git(repoRoot, ['merge-base', '--is-ancestor', start, 'HEAD'], [0, 1])
  if (ancestor.code !== 0) {
    throw new Error(`corps worktree: base ${start} for ${id} is not in the history of main HEAD; refuse to start from an unrelated commit`)
  }
  const storage = resolveWorktreeStorage(repoRoot, worktreeRoot)
  if (isInside(repoRoot, storage)) {
    const relStorage = posix(relative(repoRoot, storage)).replace(/\/+$/, '')
    const ignored = await git(repoRoot, ['check-ignore', '-q', `${relStorage}/`], [0, 1])
    if (ignored.code !== 0) {
      throw new Error(`corps worktree: ${relStorage}/ is not ignored by Git; add "${relStorage}/" to .gitignore before opening case worktrees`)
    }
  }
  const branch = branchOf(id)
  const path = join(storage, id)
  await mkdir(storage, { recursive: true })
  await git(repoRoot, ['worktree', 'add', '-b', branch, path, start])
  const sparsePatterns = normalizeSparsePatterns(sparseCheckout)
  if (sparsePatterns.length > 0) {
    const extras = normalizeSparsePatterns(sparseExtra)
    await git(path, ['sparse-checkout', 'set', '--no-cone', ...sparsePatterns, ...extras])
  }
  const head = await git(path, ['rev-parse', 'HEAD'])
  return { repoRoot, path, branch, head: head.stdout.trim(), base: start, created: true }
}

/**
 * 把管家的交付路径映射到本单工作树。
 * 允许传主工作树里的「最终路径」或工作树内路径；账本记最终路径，员工写工作树路径。
 */
export function mapTaskToWorktree(worktree, deliverTo) {
  if (!deliverTo) throw new Error('corps worktree: task folder is required')
  const mainRoot = resolve(worktree.repoRoot, 'org', 'deliverables')
  const wtRoot = resolve(worktree.path, 'org', 'deliverables')
  const target = resolve(String(deliverTo))
  if (isInside(wtRoot, target)) return join(wtRoot, relative(canonicalPath(wtRoot), canonicalPath(target)))
  if (!isInside(mainRoot, target)) {
    throw new Error(`corps worktree: task folder must be inside ${mainRoot} (or this case worktree's org/deliverables); got ${deliverTo}`)
  }
  return join(wtRoot, relative(canonicalPath(mainRoot), canonicalPath(target)))
}

/** 只有工作树任务目录能被验收提交；返回 Git 用的 POSIX 相对路径。 */
function taskRelInWorktree(worktree, taskDir) {
  const root = resolve(worktree.path)
  const target = resolve(taskDir)
  if (!isInside(resolve(root, 'org', 'deliverables'), target)) {
    throw new Error(`corps worktree: ${taskDir} is not a task folder in ${join(root, 'org', 'deliverables')}`)
  }
  return posix(relative(canonicalPath(root), canonicalPath(target)))
}

function parseStatus(output) {
  const paths = []
  for (const record of output.split('\0')) {
    if (record.length < 4) continue
    paths.push(posix(record.slice(3)))
  }
  return [...new Set(paths)]
}

/**
 * 从工作树的当前文件（不是分支 HEAD）取本单任务目录快照。
 * 临时 index 以 merge-base 为底，只 add 任务目录，所以员工在分支上已经 commit
 * 的越界文件、staged 越界文件以及 main 上别的单都不会进入验收提交。
 */
async function taskSnapshot(wt, relTask, base) {
  const tmp = await mkdtemp(join(tmpdir(), 'corps-index-'))
  const env = { GIT_INDEX_FILE: join(tmp, 'index') }
  try {
    await git(wt.path, ['read-tree', base], [0], env)
    await git(wt.path, ['add', '-A', '--', relTask], [0], env)
    const tree = (await git(wt.path, ['write-tree'], [0], env)).stdout.trim()
    return tree
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}

async function priorAcceptMerge(repoRoot, id) {
  const out = await git(repoRoot, ['log', '--first-parent', '--merges', '--format=%H%x1f%s', '-n', '500', 'HEAD'])
  for (const line of out.stdout.split(/\r?\n/)) {
    const tab = line.indexOf('\x1f')
    if (tab > 0 && line.slice(tab + 1) === `merge: accept ${id}`) return line.slice(0, tab)
  }
  return ''
}

/**
 * 查 main 上是否已有该单的验收合并。它用于验收重试：已经合入的任务目录
 * 不再用新的交付卡时间戳重写工作树，也不重新 merge。
 */
export async function findAcceptedMerge(home, caseNo) {
  const id = assertCaseNo(caseNo)
  const repoRoot = await locateRepo(home)
  if (!repoRoot) return null
  const mergeCommit = await priorAcceptMerge(repoRoot, id)
  if (!mergeCommit) return null
  const taskCommit = (await git(repoRoot, ['rev-parse', `${mergeCommit}^2`])).stdout.trim()
  return { mergeCommit, taskCommit }
}

/**
 * C3 的真实授权门禁：调用方给的不是一句「通过」，必须能在
 * git-common-dir/corps/state.json 里回查到同单、同证据编号的已落账结论。
 * DC-12 只认最后一条「通过」评审；创始人只认 approvals 里的「通过」批准。
 * 这里是工作树模块的最后一道闸，故意不信任入参里的 verdict 文字。
 */
async function assertApprovalBytes(receipt, id, taskDir) {
  if (!receipt?.object?.products?.length) throw new Error('GG-13: 验收批准回执没有绑定产物，拒绝合入')
  if (!receipt.object.reviewId || !receipt.objectDigest) throw new Error('GG-13: 验收批准回执缺少复核或摘要，拒绝合入')
  const realDir = await realpath(taskDir).catch(() => null)
  if (!realDir) throw new Error('GG-13: 验收任务目录不可读，拒绝合入')
  const inspected = []
  for (const approved of receipt.object.products) {
    const rel = String(approved?.rel || '').replace(/\\/g, '/')
    if (!rel || isAbsolute(rel) || rel.split('/').includes('..')) throw new Error('GG-13: 批准产物相对路径非法，拒绝合入')
    const diskPath = resolve(taskDir, rel)
    if (!isInside(taskDir, diskPath)) throw new Error(`GG-13: 批准产物 ${rel} 越出本单任务目录`)
    let info
    try { info = await lstat(diskPath) } catch { throw new Error(`GG-13: 批准产物 ${rel} 已不存在，旧批准失效`) }
    if (info.isSymbolicLink() || !info.isFile()) throw new Error(`GG-13: 批准产物 ${rel} 不是普通文件，拒绝合入`)
    const realFile = await realpath(diskPath).catch(() => null)
    if (!realFile || !isInside(realDir, realFile)) throw new Error(`GG-13: 批准产物 ${rel} 实体越出任务目录，拒绝合入`)
    const digest = createHash('sha256').update(await readFile(diskPath)).digest('hex')
    if (digest !== String(approved.sha256 || '').toLowerCase()) throw new Error(`GG-13: 批准后产物 ${rel} 内容已变，旧批准失效`)
    inspected.push({ rel, digest })
  }
  const rebuilt = deliveryApprovalObject({ caseNo: id, review: { id: receipt.object.reviewId, round: receipt.object.reviewRound }, inspection: inspected })
  if (deliveryApprovalDigest(rebuilt) !== receipt.objectDigest) throw new Error('GG-13: 验收批准对象摘要不符，拒绝合入')
  return rebuilt
}

async function assertRecordedAcceptance(repoRoot, id, authorization, taskDir) {
  const commonRaw = (await git(repoRoot, ['rev-parse', '--git-common-dir'])).stdout.trim()
  if (!commonRaw) throw new Error('corps worktree: cannot locate git-common-dir to verify acceptance')
  const commonDir = isAbsolute(commonRaw) ? commonRaw : resolve(repoRoot, commonRaw)
  let state
  try {
    state = JSON.parse(await readFile(join(commonDir, 'corps', 'state.json'), 'utf8'))
    await verifyStateDocument(state)
  } catch (error) {
    throw new Error(`corps worktree: cannot verify ${id} acceptance from runtime state: ${error?.message || String(error)}`)
  }
  const c = state?.cases?.[id]
  const evidenceId = String(authorization.evidenceId)
  let recorded = null
  const reviews = Array.isArray(c?.reviews) ? c.reviews : []
  const review = reviews.at(-1)
  // GG-13: the direct worktree entry point may not be bypassed with a DC-12
  // string or a self-written c.approvals row.  Only a host-issued delivery
  // approval receipt bound to the last independent review can authorize merge.
  const receipt = (Array.isArray(state?.founderApprovals) ? state.founderApprovals : []).find((item) => item
    && item.object?.caseNo === id && item.object?.reviewId === review?.id
    && !deliveryApprovalProblem(item))
  if (!receipt) throw new Error(`corps worktree: refusing to merge ${id}; no genuine host-issued founder delivery approval for the latest review`)
  await assertApprovalBytes(receipt, id, taskDir)
  if (c.status !== '待验收' && c.status !== '已完成') throw new Error(`corps worktree: refusing to merge ${id} from process status ${JSON.stringify(c.status)}`)
  if (authorization.kind === 'dc-12') {
    if (review?.id === evidenceId && review?.reviewer === 'dc-12' && review?.result === '通过' && String(review.evidence || '').trim()) recorded = review
  } else if (authorization.kind === 'founder') {
    if (receipt.approvalId === evidenceId) recorded = receipt
  }
  if (!recorded) {
    throw new Error(`corps worktree: refusing to merge ${id}; no matching recorded ${authorization.kind} acceptance conclusion ${JSON.stringify(evidenceId)} in runtime state`)
  }
  return recorded
}

/**
 * 验收「行」的 Git 动作：只把本单任务目录的当前快照并回 main，不碰台账或仓库其他文件。
 * 返回的 outside 是员工改过但不在任务目录的文件（含已 commit 与未提交），不合入、验收后可丢弃。
 * 验收提交以 merge-base 为父、仅含任务目录；不直接 merge 员工分支，避免夹带其越界提交。
 */
export async function integrateCaseWorktree(home, { caseNo, deliverTo, post = '', authorization }) {
  const id = assertCaseNo(caseNo)
  // C3 硬闸：工作树模块自身也拒绝无授权的合入，不能只靠上层自觉。
  // authorization 必须来自 runtime 中真实落账的 DC-12「通过」结论或创始人验收批准。
  const validKinds = ['dc-12', 'founder']
  if (!authorization || authorization.caseNo !== id || authorization.verdict !== '通过'
      || !validKinds.includes(authorization.kind) || !authorization.evidenceId) {
    throw new Error(`corps worktree: refusing to merge ${id} without a valid DC-12/founder acceptance conclusion`)
  }
  const ready = await assertMainReady(home)
  if (!ready) throw new Error(`corps worktree: ${id} is not Git-backed; no merge is possible`)
  const wt = await findCaseWorktree(home, id)
  if (!wt) throw new Error(`corps worktree: no worktree for ${id}; use corps_hire with case_no first`)
  const taskDir = mapTaskToWorktree(wt, deliverTo)
  await assertRecordedAcceptance(ready.repoRoot, id, authorization, taskDir)
  const relTask = taskRelInWorktree(wt, taskDir)
  const relPrefix = relTask.replace(/\/+$/, '')
  const scopeText = `corps(${id})${post ? ` ${post}` : ''}: accept task deliverable`

  const target = await git(wt.repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'], [0, 1])
  const targetBranch = target.stdout.trim()
  if (target.code !== 0 || !targetBranch) {
    throw new Error(`corps worktree: ${wt.repoRoot} is detached; check out the main branch before accepting ${id}`)
  }
  if (targetBranch !== 'main') {
    throw new Error(`corps worktree: the main working tree is on ${targetBranch}; check out main before accepting ${id}`)
  }

  const status = await git(wt.path, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])
  const changed = parseStatus(status.stdout)
  const base = (await git(wt.repoRoot, ['merge-base', 'HEAD', wt.branch])).stdout.trim()
  if (!base) throw new Error(`corps worktree: ${wt.branch} has no common history with main`)
  const committed = (await git(wt.repoRoot,
    ['diff', '--name-only', '--no-renames', `${base}..${wt.branch}`])).stdout
    .split(/\r?\n/).filter(Boolean)
  const inScope = (p) => p === relPrefix || p.startsWith(relPrefix + '/')
  const outside = [...new Set([...changed, ...committed].filter((p) => !inScope(p)))]

  const snapshot = await taskSnapshot(wt, relTask, base)
  const accepted = (await git(wt.repoRoot,
    ['diff', '--name-only', '--no-renames', base, snapshot, '--', relPrefix])).stdout
    .split(/\r?\n/).filter(Boolean)
  const previousMerge = await priorAcceptMerge(wt.repoRoot, id)
  if (previousMerge) {
    // 合入已成功、但上一次发布或写台账失败：main 的任务目录与当前快照一致才算幂等重试。
    const same = await git(wt.repoRoot, ['diff', '--quiet', '--no-renames', snapshot, 'HEAD', '--', relPrefix], [0, 1])
    if (same.code !== 0) {
      throw new Error(`corps worktree: ${id} already has ${previousMerge} in main, but the worktree task folder has changed since then; inspect main before accepting again`)
    }
    const oldTask = (await git(wt.repoRoot, ['rev-parse', `${previousMerge}^2`])).stdout.trim()
    return {
      worktree: wt.path,
      branch: wt.branch,
      target_branch: targetBranch,
      task_commit: oldTask,
      merge_commit: previousMerge,
      files: accepted,
      outside,
      already_merged: true,
    }
  }
  if (accepted.length === 0) {
    throw new Error(`corps worktree: nothing to accept under ${relTask}; the worker must write at least one deliverable first`)
  }
  // 只读任务目录、以 base 为父的干净提交；不走员工分支上的历史。
  const taskCommit = (await git(wt.repoRoot,
    ['commit-tree', snapshot, '-p', base, '-m', scopeText])).stdout.trim()

  try {
    await git(wt.repoRoot, ['merge', '--no-ff', '--no-edit', '-m', `merge: accept ${id}`, taskCommit])
  } catch (error) {
    await git(wt.repoRoot, ['merge', '--abort'], [0, 1, 128]).catch(() => {})
    throw new Error(`corps worktree: cannot merge ${wt.branch} into ${targetBranch}; main was restored. ${error.message}`)
  }
  const mergeCommit = (await git(wt.repoRoot, ['rev-parse', 'HEAD'])).stdout.trim()
  return {
    worktree: wt.path,
    branch: wt.branch,
    target_branch: targetBranch,
    task_commit: taskCommit,
    merge_commit: mergeCommit,
    files: accepted,
    outside,
  }
}

/** 验收完成或「已停」后删工作树与分支；只对本单 branch 操作，不碰 main。 */
export async function discardCaseWorktree(home, caseNo) {
  const id = assertCaseNo(caseNo)
  const wt = await findCaseWorktree(home, id)
  if (!wt) return { removed: false, path: '', branch: branchOf(id) }
  await git(wt.repoRoot, ['worktree', 'remove', '--force', wt.path])
  await git(wt.repoRoot, ['branch', '-D', wt.branch])
  await git(wt.repoRoot, ['worktree', 'prune'], [0, 1, 128]).catch(() => {})
  return { removed: true, path: wt.path, branch: wt.branch }
}
