/**
 * Shared constants for RQ-310 workforce profiles, model bindings, advisor gating
 * and local deterministic synthetic trial evidence.
 */
export const PROFILE_SCHEMA = 'armywan.role-profile.v1';
export const ADVISOR_REGISTRY_SCHEMA = 'armywan.advisor-registry.v1';
export const ADVISOR_DECISION_SCHEMA = 'armywan.workforce-advisor-decision.v1';
export const TRIAL_RECORD_SCHEMA = 'armywan.workforce-trial-record.v1';
export const TRIAL_EVIDENCE_SCHEMA = 'armywan.workforce-trial-evidence.v1';
export const ASSIGNED_ROLES_POLICY_SCHEMA = 'armywan.assigned-roles-policy.v1';
export const ASSIGNED_ROLES_SCHEMA = 'armywan.workforce-assigned-roles.v1';

export const REQUIRED_ROLE_IDS = Object.freeze([
  'steward',
  'engineer',
  'researcher',
  'screenwriter',
  'producer',
  'qa',
  'accountant',
]);

export const ADVISOR_IDS = Object.freeze([
  'review-film',
  'review-positioning',
  'review-tech',
]);

export const ADVISOR_TRIGGERS = Object.freeze(['founder_request', 'qa_conditional_pass']);

export const EVIDENCE_KIND = 'SYNTHETIC_LOCAL_DETERMINISTIC_FIXTURE_NOT_PROVIDER_BILLING';

export const TRIAL_SAMPLE_BOUNDS = Object.freeze({ min: 20, max: 50 });
export const DEFAULT_SAMPLES_PER_ROLE = 30;

export const WORKFORCE_UPSTREAM = Object.freeze({
  repo: 'agency-agents',
  commit: 'fd23acfd643df79c208da537d94a2ba7afc1fe6a',
});

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
