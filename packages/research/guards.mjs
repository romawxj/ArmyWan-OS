import { ResearchError, ERROR_CODES } from './errors.mjs';

/** Credential-ish parameter keys are refused outright: login state must stay on this machine. */
export const CREDENTIAL_KEY_RE = /(cookie|token|pass(word|wd)?|secret|authorization|credential|session|api[_-]?key)/i;

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Recursively collect credential-ish key paths so the gateway can refuse them before any adapter call. */
export function findCredentialKeys(value, prefix = '') {
  const hits = [];
  if (Array.isArray(value)) {
    value.forEach((entry, index) => hits.push(...findCredentialKeys(entry, `${prefix}[${index}]`)));
    return hits;
  }
  if (!isPlainObject(value)) return hits;
  for (const [key, child] of Object.entries(value)) {
    const here = prefix ? `${prefix}.${key}` : key;
    if (CREDENTIAL_KEY_RE.test(key)) hits.push(here);
    hits.push(...findCredentialKeys(child, here));
  }
  return hits;
}

/** Validate + clone dispatch params. Never lets cookies/tokens/passwords reach an adapter or the audit log. */
export function assertSafeParams(params) {
  if (params === undefined || params === null) return {};
  if (!isPlainObject(params)) {
    throw new ResearchError(ERROR_CODES.BAD_INPUT, 'params must be a plain object');
  }
  const bad = findCredentialKeys(params);
  if (bad.length > 0) {
    throw new ResearchError(ERROR_CODES.CREDENTIAL_PARAM_REJECTED, 'credential-like parameters are not accepted; login state stays local', { keys: bad });
  }
  return structuredClone(params);
}

export function deepClone(value) {
  return value === undefined ? undefined : structuredClone(value);
}
