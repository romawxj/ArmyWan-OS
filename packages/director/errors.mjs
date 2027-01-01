// Typed errors for the director pipeline. Every refusal carries a stable code so
// tests, the CLI and the docs can point at the exact gate that said no.

export const ERROR_CODES = Object.freeze({
  STAGE_UNKNOWN: 'STAGE_UNKNOWN',
  SKIP_REJECTED: 'SKIP_REJECTED',
  STAGE_ALREADY_COMPLETED: 'STAGE_ALREADY_COMPLETED',
  STAGE_OUT_OF_ORDER: 'STAGE_OUT_OF_ORDER',
  PIPELINE_UNKNOWN: 'PIPELINE_UNKNOWN',
  PIPELINE_NOT_AVAILABLE: 'PIPELINE_NOT_AVAILABLE',
  PREFLIGHT_FAILED: 'PREFLIGHT_FAILED',
  TOOL_NOT_REGISTERED: 'TOOL_NOT_REGISTERED',
  TOOL_UNAVAILABLE: 'TOOL_UNAVAILABLE',
  TOOL_POLICY_DENIED: 'TOOL_POLICY_DENIED',
  BUDGET_EXCEEDED: 'BUDGET_EXCEEDED',
  SCHEMA_VALIDATION_FAILED: 'SCHEMA_VALIDATION_FAILED',
  DECISION_LOG_INVALID: 'DECISION_LOG_INVALID',
  CITATION_UNRESOLVED: 'CITATION_UNRESOLVED',
  CITATION_COVERAGE_BELOW_100: 'CITATION_COVERAGE_BELOW_100',
  ASSET_HASH_MISMATCH: 'ASSET_HASH_MISMATCH',
  COMPOSE_INPUT_INVALID: 'COMPOSE_INPUT_INVALID',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED',
  APPROVAL_MISMATCH: 'APPROVAL_MISMATCH',
  CHECKPOINT_TAMPERED: 'CHECKPOINT_TAMPERED',
  RUN_NOT_FOUND: 'RUN_NOT_FOUND',
  RUN_SPEC_MISMATCH: 'RUN_SPEC_MISMATCH',
  RUN_INVALID: 'RUN_INVALID',
  PATH_ESCAPE: 'PATH_ESCAPE',
  QA_GATE_FAILED: 'QA_GATE_FAILED',
  RESEARCH_INPUT_INVALID: 'RESEARCH_INPUT_INVALID',
  SCRIPT_INPUT_INVALID: 'SCRIPT_INPUT_INVALID',
  SCENE_PLAN_INPUT_INVALID: 'SCENE_PLAN_INPUT_INVALID',
  ASSET_INPUT_INVALID: 'ASSET_INPUT_INVALID',
  HANDLER_CONTRACT_VIOLATION: 'HANDLER_CONTRACT_VIOLATION',
  KILLED_AT_STAGE: 'KILLED_AT_STAGE',
});

export class DirectorError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'DirectorError';
    this.code = code;
    this.details = details === undefined ? null : details;
  }

  toJSON() {
    return { name: this.name, code: this.code, message: this.message, details: this.details };
  }
}

/**
 * Raised by the engine when the worker is configured to die *before* running the
 * named stage. Mirrors an OS kill: the stage artifact is only a `.partial` file
 * and no checkpoint exists for that stage.
 */
export class DirectorKilledError extends DirectorError {
  constructor(stage, runDir) {
    super(
      ERROR_CODES.KILLED_AT_STAGE,
      `worker killed before stage "${stage}" completed; resume from ${runDir}`,
      { stage, runDir },
    );
    this.name = 'DirectorKilledError';
    this.stage = stage;
  }
}

export function isDirectorError(error, code = undefined) {
  return error instanceof DirectorError && (code === undefined || error.code === code);
}

export function fail(code, message, details = undefined) {
  throw new DirectorError(code, message, details);
}
