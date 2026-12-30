/**
 * 验收通过后的本地交付发布器。
 *
 * 军团只在 ArmyWan 的过程区留一份工作副本；员工从不直接写云盘。
 * 管家用 corps_deliver 判「行」时，插件把该任务的定稿镜像到
 * E:/移动云盘/交付物/<单号>-<简称>/。对外只按任务分目录，不分岗位：
 * 多个员工的过程稿先在过程区协作，最终由管家验收并统一输出一份。
 * 这是 E 盘上的本地目录，不是已经上云：真正同步还要求 mCloud 同步盘已开启。
 *
 * 发布失败会抛出错误，调用方不得把台账写成「行」。同一任务重发时整目录替换，
 * 不把旧版残留文件和新版混在一起。
 */

import { randomBytes } from 'node:crypto'
import { cp, mkdir, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { assertReleaseAllowed, defaultCorpsHome } from './acceptance-gate.js'

/** 移动云盘交付目录；测试可用 DSH_CORPS_CLOUD_ROOT 指向临时目录。 */
export const DEFAULT_CLOUD_ROOT = 'E:/移动云盘/交付物'

export function cloudRoot() {
  return process.env.DSH_CORPS_CLOUD_ROOT
    ? String(process.env.DSH_CORPS_CLOUD_ROOT).replace(/[\\/]+$/, '')
    : DEFAULT_CLOUD_ROOT
}

function inside(base, candidate) {
  const rel = relative(base, candidate)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

async function pathExists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function countFiles(path) {
  let count = 0
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) count += await countFiles(join(path, entry.name))
    else count++
  }
  return count
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 云盘目标路径：按任务直接放在交付根下，始终规范成 <单号>-<简称>。
 *
 * 历史镜像曾把过程目录里的「品牌码 + 重复单号」一起带进云盘
 * （RQ-…-VIBESOUL-RQ-…-简称）。新任务不能再复制这个坏名字；
 * 若调用方仍传旧任务目录，先剥掉这两层，再拼一次单号。
 */
export function cloudTargetFor({ caseNo, deliverTo, root = cloudRoot() }) {
  if (typeof caseNo !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(caseNo)) {
    throw new Error(`corps_publish: invalid case number ${JSON.stringify(caseNo)}`)
  }
  const base = basename(resolve(String(deliverTo)))
  if (!base || base === '.' || base === '..') throw new Error('corps_publish: invalid deliver_to')
  const prefix = `${caseNo}-`
  const tail = base.startsWith(prefix) ? base.slice(prefix.length) : base
  // 只识别「品牌码 + 同一单号」这个有据可查的历史坏格式，不改动正常的简称。
  const legacy = tail.match(new RegExp(`^[A-Za-z][A-Za-z0-9_]*-${escapeRegExp(caseNo)}-(.+)$`))
  const shortName = legacy ? legacy[1] : tail
  if (!shortName || shortName === '.' || shortName === '..') {
    throw new Error(`corps_publish: invalid deliver_to ${JSON.stringify(deliverTo)}`)
  }
  return join(root, `${caseNo}-${shortName}`)
}

/**
 * 把已验收的过程目录发布到云盘。
 *
 * @param {object} opts
 * @param {string} opts.caseNo - 台账单号，也是云盘目录名的一部分。
 * @param {string} opts.deliverTo - 过程区任务目录。
 * @param {string} opts.allowedRoot - 只允许发布此根下的目录（.../org/deliverables）。
 * @param {Record<string, string>} [opts.extraFiles] - 额外写入镜像根的文件（如 交付卡.md）。
 * @param {string} [opts.home] - 军团仓库根；默认 DSH_CORPS_HOME 或项目主路径。
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<{target: string, files: number, replaced: boolean, acceptance: object}>}
 */
export async function publishDeliverable({
  caseNo,
  deliverTo,
  allowedRoot,
  extraFiles = {},
  root = cloudRoot(),
  home = defaultCorpsHome(),
  signal,
}) {
  if (signal?.aborted) throw new Error('corps_publish aborted')
  if (!allowedRoot) throw new Error('corps_publish: allowedRoot is required')

  const source = resolve(String(deliverTo))
  // C9 硬闸：镜像目录存在、台账看起来「已完成」都不够；必须在运行状态里
  // 回查到同单、同任务目录的 DC-12 最新通过或创始人书面批准，才允许动手拷贝。
  const acceptance = await assertReleaseAllowed({ home, caseNo, deliverTo: source, channel: 'local-mirror' })
  const srcStat = await stat(source).catch(() => null)
  if (!srcStat) throw new Error(`corps_publish: deliver_to does not exist: ${source}`)
  if (!srcStat.isDirectory()) throw new Error(`corps_publish: deliver_to is not a directory: ${source}`)

  const allowed = await realpath(resolve(String(allowedRoot))).catch(() => null)
  if (!allowed) throw new Error(`corps_publish: deliverables root not found: ${allowedRoot}`)
  const realSource = await realpath(source)
  if (!inside(allowed, realSource)) {
    throw new Error(`corps_publish: deliver_to must be a task folder inside ${allowed}; got ${source}`)
  }

  const target = cloudTargetFor({ caseNo, deliverTo: source, root })
  // 暂存放在过程区旁（同一磁盘、不在云盘同步范围里）；就绪后整目录换入。
  const stageBase = join(dirname(allowed), '.corps-publishing')
  const token = randomBytes(8).toString('hex')
  const stage = join(stageBase, 'new-' + token)
  const backup = join(stageBase, 'old-' + token)
  let backedUp = false
  let installed = false

  try {
    await mkdir(stageBase, { recursive: true })
    await cp(realSource, stage, { recursive: true, force: false, errorOnExist: true, preserveTimestamps: true })
    for (const [name, content] of Object.entries(extraFiles)) {
      if (basename(name) !== name || name === '.' || name === '..') {
        throw new Error(`corps_publish: invalid extra file name ${JSON.stringify(name)}`)
      }
      await writeFile(join(stage, name), String(content), 'utf8')
    }
    const files = await countFiles(stage)
    if (signal?.aborted) throw new Error('corps_publish aborted')

    if (await pathExists(target)) {
      await rename(target, backup)
      backedUp = true
    }
    try {
      await rename(stage, target)
      installed = true
    } catch (e) {
      if (backedUp) {
        await rename(backup, target).catch(() => {})
        backedUp = false
      }
      throw e
    }
    if (backedUp) await rm(backup, { recursive: true, force: true }).catch(() => {})
    return { target, files, replaced: backedUp, acceptance }
  } catch (e) {
    if (!installed) {
      await rm(stage, { recursive: true, force: true }).catch(() => {})
      if (backedUp) {
        await rename(backup, target).catch(() => {})
        backedUp = false
      }
    }
    const msg = e && e.message ? e.message : String(e)
    throw new Error(`corps_publish: acceptance not published (${msg})`)
  }
}
