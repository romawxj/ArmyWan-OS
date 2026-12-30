/**
 * ArmyWan domain primitives.  This module deliberately has no dependency on
 * Node's SQLite, YAML, filesystem, model providers, or browser tooling.
 * Runtime code depends on these values; the domain never depends on runtime.
 */
export const RELEASE_FLAGS = Object.freeze([
  'production_dispatch_allowed',
  'external_publish_allowed',
  'paid_action_allowed',
  'migration_ready',
  'live_profile_switch_allowed',
]);

export const RELEASE_FLAG_LABELS = Object.freeze({
  production_dispatch_allowed: 'PRODUCTION_DISPATCH_DISABLED',
  external_publish_allowed: 'EXTERNAL_PUBLISH_DISABLED',
  paid_action_allowed: 'PAID_ACTIONS_DISABLED',
  migration_ready: 'MIGRATION_DISABLED',
  live_profile_switch_allowed: 'LIVE_PROFILE_SWITCH_DISABLED',
});

export const NODE_TYPES = Object.freeze([
  'research', 'draft', 'review', 'generate', 'deliver',
  // High-impact types exist in the vocabulary so policy can deny them
  // explicitly instead of an executor not knowing they exist.
  'publish', 'production', 'paid', 'migrate', 'switch_profile',
]);

export const BLOCKED_NODE_TYPES = Object.freeze({
  publish: 'external_publish_allowed',
  production: 'production_dispatch_allowed',
  paid: 'paid_action_allowed',
  migrate: 'migration_ready',
  switch_profile: 'live_profile_switch_allowed',
});

export const NODE_STATUSES = Object.freeze([
  'pending', 'waiting_approval', 'ready', 'running', 'retry_wait',
  'succeeded', 'failed', 'blocked', 'cancelled',
]);

export const TERMINAL_NODE_STATUSES = Object.freeze(['succeeded', 'failed', 'blocked', 'cancelled']);

export const CASE_STATUSES = Object.freeze([
  'created', 'running', 'paused', 'waiting_approval', 'completed', 'failed', 'blocked', 'cancelled',
]);

export const ASSET_CLASSES = Object.freeze(['preview', 'master', 'derived', 'document']);
export const REVIEW_STATUSES = Object.freeze(['draft', 'pending_review', 'approved', 'rejected', 'superseded']);
export const TRUSTED_STRATEGIES = Object.freeze(['permissions', 'priority-fair']);

export function assertReleaseFlagsFalse(flags) {
  const errors = [];
  for (const key of RELEASE_FLAGS) {
    if (flags?.[key] !== false) errors.push(`${key} must be exactly false in staging`);
  }
  if (errors.length) throw new Error(errors.join('; '));
  return true;
}

export function assertSafeId(value, label = 'id') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(value)) {
    throw new Error(`${label} is not a safe identifier`);
  }
  return value;
}

/** Stable JSON used for hashes, cache keys, and idempotency material. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export class ArmyWanError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ArmyWanError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export class PolicyDeniedError extends ArmyWanError {
  constructor(code, message, details) { super(code, message, details); this.name = 'PolicyDeniedError'; }
}

export function formatError(error) {
  return {
    code: error?.code || 'INTERNAL_ERROR',
    message: error?.message || String(error),
    retryable: error?.retryable !== false,
    details: error?.details ?? null,
  };
}
