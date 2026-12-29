import { createPublicKey, sign, verify, createHash } from 'node:crypto';
import { canonical } from './canonical.mjs';
import { ArmyWanError, invariant } from './errors.mjs';

const REQUIRED = ['id', 'action', 'subject_hash', 'scope', 'approver', 'issued_at', 'expires_at', 'nonce'];

export function publicKeyId(publicKey) {
  const der = publicKey.type === 'public' ? publicKey.export({ type: 'spki', format: 'der' }) : createPublicKey(publicKey).export({ type: 'spki', format: 'der' });
  return `ed25519:${createHash('sha256').update(der).digest('hex').slice(0, 24)}`;
}

export function signReceipt(privateKey, fields) {
  const payload = { version: 'armywan.approval.v1', ...fields };
  for (const key of REQUIRED) invariant(typeof payload[key] === 'string' && payload[key].length > 0, 'RECEIPT_FIELD_REQUIRED', `receipt field ${key} is required`);
  invariant(!Number.isNaN(Date.parse(payload.issued_at)) && !Number.isNaN(Date.parse(payload.expires_at)), 'RECEIPT_TIME_INVALID', 'receipt timestamps must be ISO-8601');
  invariant(Date.parse(payload.expires_at) > Date.parse(payload.issued_at), 'RECEIPT_TTL_INVALID', 'receipt expiry must be after issue time');
  const body = canonical(payload);
  const signature = sign(null, Buffer.from(body, 'utf8'), privateKey).toString('base64url');
  return Buffer.from(JSON.stringify({ payload, signature }), 'utf8').toString('base64url');
}

export function decodeReceipt(token, publicKey, { now = new Date() } = {}) {
  let wrapper;
  try {
    wrapper = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch {
    throw new ArmyWanError('RECEIPT_MALFORMED', 'approval receipt is not decodable');
  }
  const { payload, signature } = wrapper ?? {};
  invariant(payload && typeof payload === 'object' && typeof signature === 'string' && !Array.isArray(payload), 'RECEIPT_MALFORMED', 'approval receipt shape is invalid');
  invariant(payload.version === 'armywan.approval.v1', 'RECEIPT_VERSION_UNSUPPORTED', 'unsupported receipt version');
  for (const key of REQUIRED) invariant(typeof payload[key] === 'string' && payload[key].length > 0, 'RECEIPT_FIELD_REQUIRED', `receipt field ${key} is required`);
  let ok = false;
  try {
    ok = verify(null, Buffer.from(canonical(payload), 'utf8'), publicKey, Buffer.from(signature, 'base64url'));
  } catch {
    ok = false;
  }
  invariant(ok, 'RECEIPT_SIGNATURE_INVALID', 'approval receipt signature does not verify');
  const issued = Date.parse(payload.issued_at);
  const expires = Date.parse(payload.expires_at);
  invariant(Number.isFinite(issued) && Number.isFinite(expires) && expires > issued, 'RECEIPT_TIME_INVALID', 'approval receipt time window is invalid');
  invariant(issued <= now.getTime(), 'RECEIPT_NOT_YET_VALID', 'approval receipt is issued in the future');
  invariant(expires > now.getTime(), 'RECEIPT_EXPIRED', 'approval receipt has expired');
  return Object.freeze({ ...payload });
}
