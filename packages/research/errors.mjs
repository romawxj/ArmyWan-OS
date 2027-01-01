/** RQ-302 research module error type. Every failure carries a stable `code`. */
export class ResearchError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ResearchError';
    this.code = code;
    this.details = details;
  }
}

export const ERROR_CODES = Object.freeze({
  POLICY_INVALID: 'POLICY_INVALID',
  CHANNEL_UNKNOWN: 'CHANNEL_UNKNOWN',
  CHANNEL_DISABLED: 'CHANNEL_DISABLED',
  CHANNEL_NOT_READ_ONLY: 'CHANNEL_NOT_READ_ONLY',
  READ_ONLY_VIOLATION: 'READ_ONLY_VIOLATION',
  ACTION_NOT_SUPPORTED: 'ACTION_NOT_SUPPORTED',
  CREDENTIAL_PARAM_REJECTED: 'CREDENTIAL_PARAM_REJECTED',
  BAD_INPUT: 'BAD_INPUT',
  NOT_FOUND: 'NOT_FOUND',
  ADAPTER_ACTION_UNSUPPORTED: 'ADAPTER_ACTION_UNSUPPORTED',
  ADAPTER_BAD_OUTPUT: 'ADAPTER_BAD_OUTPUT',
  ADAPTER_ERROR: 'ADAPTER_ERROR',
  SCHEMA_INVALID: 'SCHEMA_INVALID',
  BRIEF_INCONSISTENT: 'BRIEF_INCONSISTENT',
  REGISTRY_INVALID: 'REGISTRY_INVALID',
});

export function fail(code, message, details = {}) {
  throw new ResearchError(code, message, details);
}

export function errorPayload(err) {
  if (err instanceof ResearchError) {
    return { code: err.code, message: err.message, details: err.details ?? {} };
  }
  return { code: 'INTERNAL_ERROR', message: String(err?.message ?? err), details: {} };
}
