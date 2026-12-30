/**
 * 创始人验收回执的纯校验逻辑。
 * 不能只检查“字段看起来像”：必须绑定当轮复核、产物字节、宿主一次性结果，
 * 并在消费时拒绝过期、已消费和摘要不符的回执。签名状态提供不可篡改性；
 * 本模块提供语义约束，供 dispatch 与 worktree 两个执行入口共用。
 */
import { createHash } from 'node:crypto'

export function approvalCanonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(approvalCanonical).join(',') + ']'
  return '{' + Object.keys(value).filter((key) => value[key] !== undefined).sort()
    .map((key) => JSON.stringify(key) + ':' + approvalCanonical(value[key])).join(',') + '}'
}

export function deliveryApprovalObject({ caseNo, review, inspection }) {
  return {
    caseNo: String(caseNo),
    reviewId: String(review.id),
    reviewRound: Number(review.round || 0),
    products: [...inspection].map((item) => ({ rel: String(item.rel).replace(/\\/g, '/'), sha256: String(item.digest) }))
      .sort((a, b) => a.rel.localeCompare(b.rel)),
  }
}

export function deliveryApprovalDigest(object) {
  return createHash('sha256').update(approvalCanonical(object), 'utf8').digest('hex')
}

/** 返回拒因；空串表示回执在“当前时刻且尚未消费”的语义上有效。 */
export function deliveryApprovalProblem(receipt, { now = Date.now() } = {}) {
  if (!receipt || receipt.schema !== 'corps-founder-approval/v1' || receipt.decision !== 'approve-delivery') return '类型或决定不符'
  if (receipt.approver?.kind !== 'dsh-host-approval' || receipt.approver?.approvalService !== 'dsh.approval.request' || receipt.approver?.hostOutcome !== 'allowed-once') return '不是宿主一次性批准'
  if (!receipt.approver?.hostSessionId || !receipt.approvalId || !receipt.challenge) return '缺少宿主会话或唯一批准标识'
  if (!receipt.object || !receipt.objectDigest || !Array.isArray(receipt.object.products) || receipt.object.products.length === 0) return '缺少绑定对象'
  const requested = Date.parse(receipt.requestedAt), decided = Date.parse(receipt.decidedAt), expires = Date.parse(receipt.expiresAt)
  if (![requested, decided, expires].every(Number.isFinite) || decided < requested || decided > expires) return '批准时点无效'
  if (!(expires > now)) return '批准已过期'
  if (receipt.consumedAt || receipt.consumedBy) return '批准已消费，拒绝重放'
  return ''
}

export function validDeliveryApproval(state, caseNo, reviewId, objectDigest, { now = Date.now() } = {}) {
  for (const receipt of (Array.isArray(state?.founderApprovals) ? state.founderApprovals : [])) {
    if (!receipt || receipt.decision !== 'approve-delivery' || receipt.schema !== 'corps-founder-approval/v1') continue
    if (receipt.object?.caseNo !== String(caseNo) || receipt.object?.reviewId !== String(reviewId)) continue
    if (receipt.objectDigest !== String(objectDigest)) continue
    if (deliveryApprovalProblem(receipt, { now })) continue
    return receipt
  }
  return undefined
}
