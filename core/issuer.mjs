import { createPublicKey } from 'node:crypto';
import { signReceipt, publicKeyId } from './approvals.mjs';
import { subjectHash } from './canonical.mjs';
import { invariant } from './errors.mjs';

/**
 * Test/internal issuer. Production issuance MUST keep the private key with the approving human.
 * The ledger itself only receives the public key and cannot mint receipts.
 */
export function issueApproval(privateKey, { id, action, subject, scope, approver, issuedAt = new Date(), ttlSeconds = 900, nonce = crypto.randomUUID() }) {
  invariant(id && action && scope && approver, 'APPROVAL_FIELDS_REQUIRED', 'id, action, scope and approver are required');
  const issued_at = new Date(issuedAt).toISOString();
  const expires_at = new Date(Date.parse(issued_at) + ttlSeconds * 1000).toISOString();
  return signReceipt(privateKey, { id, action, subject_hash: subjectHash(subject), scope, approver, issued_at, expires_at, nonce });
}

export { publicKeyId, createPublicKey };
