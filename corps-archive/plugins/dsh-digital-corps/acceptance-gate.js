/**
 * v3 第 4 批 C9：验收/放行最后一道门。
 *
 * 文件存在、台账写成「已完成」、调用方口头说「通过」都不算授权：
 * 只能回查运行状态里真实落账的最后一条 DC-12「通过」评审，或创始人的
 * 书面「通过」批准。本地交付镜像发布与上云共用这道门，不能只靠上层自觉。
 *
 * D7（v3 §17，2026-12-22）：云盘上传尚未开放。当前没有任何上云白名单或
 * 环境变量开关；prepare/confirm 在调用外部 CLI 前都要被硬拒。只有创始人
 * 明确给出新决定并同步修订章程与测试后，才可由代码维护者改动此策略。
 */
import { runtimeDir, readCorpsState } from './runtime.js'
import { resolve } from 'node:path'

const CORPS_HOME_DEFAULT = '<CORPS_HOME>'
export const ACCEPTANCE_GATE_VERSION = 'v3-C9'
export const CLOUD_UPLOAD_POLICY = Object.freeze({
  decision: 'D7',
  allowed: false,
  source: 'org/knowledge/00-军团治理总章程_v3.md#D7',
  reason: '创始人 2026-12-22 暂不上传任何内容到云盘（D7）',
})

export function defaultCorpsHome() {
  return process.env.DSH_CORPS_HOME
    ? String(process.env.DSH_CORPS_HOME).replace(/[\\/]+$/, '')
    : CORPS_HOME_DEFAULT
}

function canonicalPath(path) {
  const full = resolve(String(path))
  return process.platform === 'win32' ? full.toLowerCase() : full
}

function activeHolds(state, caseNo) {
  const id = String(caseNo)
  return Object.values(state?.stops || {}).filter((stop) => stop && stop.status === 'held'
    && (String(stop.caseNo) === id || (Array.isArray(stop.caseNos) && stop.caseNos.map(String).includes(id))))
}

function deny(caseNo, message) {
  throw new Error(`acceptance gate: refusing release of ${caseNo}: ${message}`)
}

/**
 * 回查真实验收结论。返回的 acceptance 可原样写入放行登记；不返回任何内部状态对象。
 */
export async function recordedAcceptance({ home = defaultCorpsHome(), caseNo, deliverTo } = {}) {
  const id = String(caseNo || '')
  if (!id) deny('(missing case_no)', 'case_no is required')
  let state
  try {
    state = await readCorpsState(home)
  } catch (error) {
    deny(id, `cannot read runtime state at ${await runtimeDir(home).catch(() => home)}: ${error?.message || error}`)
  }
  const c = state?.cases?.[id]
  if (!c) deny(id, 'no recorded runtime case')
  const holds = activeHolds(state, id)
  if (holds.length) deny(id, `frozen by active stop ${holds[0].id}`)
  if (c.status !== '待验收' && c.status !== '已完成') {
    deny(id, `process status must be 待验收 or 已完成; got ${JSON.stringify(c.status)}`)
  }
  if (!String(c.conclusion || '').startsWith('通过')) {
    deny(id, `recorded conclusion is not 通过: ${JSON.stringify(c.conclusion || '')}`)
  }
  if (!String(c.deliverTo || '').trim()) deny(id, 'case has no recorded deliver_to to bind the release target')
  if (deliverTo !== undefined && canonicalPath(deliverTo) !== canonicalPath(c.deliverTo)) {
    deny(id, `deliver_to ${resolve(String(deliverTo))} does not match the case's recorded task folder ${resolve(String(c.deliverTo))}`)
  }

  const reviews = Array.isArray(c.reviews) ? c.reviews : []
  const review = reviews.at(-1)
  const approvalReceipt = (Array.isArray(state?.founderApprovals) ? state.founderApprovals : []).find((receipt) => receipt
    && receipt.schema === 'corps-founder-approval/v1' && receipt.decision === 'approve-delivery'
    && receipt.object?.caseNo === id && receipt.object?.reviewId === review?.id
    && receipt.approver?.kind === 'dsh-host-approval'
    && receipt.approver?.approvalService === 'dsh.approval.request'
    && receipt.approver?.hostOutcome === 'allowed-once')
  if (!approvalReceipt) {
    deny(id, 'latest DC-12 review has no genuine founder-delivery approval receipt bound to its review id')
  }
  if (review && review.reviewer === 'dc-12' && review.result === '通过' && String(review.id || '').trim()
      && String(review.evidence || '').trim()) {
    return {
      gate: ACCEPTANCE_GATE_VERSION,
      caseNo: id,
      evidenceKind: 'dc-12',
      evidenceId: String(review.id),
      reviewer: 'dc-12',
      result: '通过',
      evidence: String(review.evidence),
      recordedAt: review.at || review.recordedAt || null,
      deliverTo: resolve(String(c.deliverTo)),
    }
  }

  deny(id, 'no valid recorded acceptance conclusion: latest DC-12 review must be 通过 with evidence and a genuine founder-delivery approval receipt')
}

/** 本地镜像/云端共用的断言入口。 */
export async function assertReleaseAllowed({ home, caseNo, deliverTo, channel = 'local-mirror' } = {}) {
  if (!['local-mirror', 'cloud'].includes(channel)) throw new Error(`acceptance gate: unknown release channel ${JSON.stringify(channel)}`)
  return recordedAcceptance({ home, caseNo, deliverTo })
}

/** D7 生效期间的云盘硬闸：不发网络请求、不启动 cm-cloud CLI。 */
export function assertCloudUploadAllowed() {
  throw new Error(
    `acceptance gate: cloud upload blocked by founder decision ${CLOUD_UPLOAD_POLICY.decision} — `
    + `${CLOUD_UPLOAD_POLICY.reason}；未调用 cm-cloud、未生成计划、未写云端`,
  )
}
