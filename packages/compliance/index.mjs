// RQ-307 — 发布合规预检 (pre-publication compliance preflight) public API.

export {
  ComplianceError,
  CompliancePolicyError,
  ComplianceInputError,
  ComplianceBlockedError,
} from './errors.mjs';

export {
  DEFAULT_POLICY_PATH,
  STATE_CONDITIONS,
  VERIFICATION_LEVELS,
  RULE_FIELDS,
  validatePolicy,
  loadPolicy,
  policyFingerprint,
} from './policy.mjs';

export { normalizeInput, STATE_KEYS } from './input.mjs';

export {
  REPORT_SCHEMA,
  STAGE_MARKER,
  ruleAppliesTo,
  stateConditionHolds,
  matchRuleText,
  evaluateApprovalGate,
  assertApprovalAllowed,
  runPreflight,
} from './preflight.mjs';

export { applySafeRewrites, rewriteAndRecheck } from './rewrite.mjs';

export {
  RULES_SCHEMA_ID,
  REPORT_SCHEMA_ID,
  RULES_SCHEMA_FILE,
  REPORT_SCHEMA_FILE,
  validateRulesPolicySchema,
  validateReportSchema,
  loadComplianceSchemas,
} from './schema.mjs';
