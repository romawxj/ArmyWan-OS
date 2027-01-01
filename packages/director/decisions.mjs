// Decision log validation: every completed stage must leave an auditable record of
// what it chose, what it rejected, how sure it was, why, what it cost and when.

import { REQUIRED_DECISION_FIELDS } from './constants.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';
import { validate } from './schemas.mjs';

/**
 * Semantic checks on one decision entry that JSON Schema cannot express:
 *  - the six required audit fields must be present (explicit error listing them),
 *  - `selected` must be one of the `alternatives[].id` values,
 *  - `cost.usd` must be 0 in the free local profile unless a paid call was approved.
 */
export function decisionEntryProblems(entry, { stage = undefined, maxUsd = 0 } = {}) {
  const problems = [];
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    return ['decision entry must be an object'];
  }
  for (const field of REQUIRED_DECISION_FIELDS) {
    if (entry[field] === undefined || entry[field] === null) {
      problems.push(`missing required decision field "${field}"`);
    }
  }
  if (stage !== undefined && entry.stage !== stage) {
    problems.push(`decision stage "${entry.stage}" does not match log stage "${stage}"`);
  }
  if (Array.isArray(entry.alternatives)) {
    if (entry.alternatives.length < 2) {
      problems.push('at least two alternatives are required');
    }
    const ids = entry.alternatives.map((alternative) => alternative?.id);
    if (ids.includes(entry.selected) === false) {
      problems.push(`selected "${entry.selected}" is not one of the alternatives (${ids.join(', ')})`);
    }
  }
  if (entry.confidence !== undefined) {
    if (typeof entry.confidence !== 'number' || entry.confidence < 0 || entry.confidence > 1) {
      problems.push('confidence must be a number between 0 and 1');
    }
  }
  if (entry.rationale !== undefined && (typeof entry.rationale !== 'string' || entry.rationale.trim().length < 10)) {
    problems.push('rationale must be a non-trivial sentence (>= 10 chars)');
  }
  if (entry.cost !== undefined && entry.cost !== null) {
    if (typeof entry.cost.usd !== 'number' || entry.cost.usd < 0) {
      problems.push('cost.usd must be a non-negative number');
    } else if (entry.cost.usd > maxUsd) {
      problems.push(`cost.usd ${entry.cost.usd} exceeds allowed spend ${maxUsd}`);
    }
  }
  if (entry.timestamp !== undefined && Number.isNaN(Date.parse(entry.timestamp))) {
    problems.push('timestamp must be an ISO-8601 timestamp');
  }
  return problems;
}

/**
 * Validate a full decision-log envelope: schema + semantics. Returns a list of
 * human-readable problems (empty means valid). Pure; does not throw.
 */
export function decisionLogProblems(log, { runId = undefined, stage = undefined, maxUsd = 0 } = {}) {
  const schemaResult = validate('decision_log', log);
  const problems = schemaResult.valid
    ? []
    : schemaResult.errors.map((error) => `${error.instancePath}: ${error.message}`);
  if (log && typeof log === 'object') {
    if (runId !== undefined && log.run_id !== runId) {
      problems.push(`decision log run_id "${log.run_id}" != run "${runId}"`);
    }
    if (stage !== undefined && log.stage !== stage) {
      problems.push(`decision log stage "${log.stage}" != expected "${stage}"`);
    }
    if (Array.isArray(log.decisions)) {
      if (log.decisions.length === 0) problems.push('a stage must record at least one decision');
      for (const entry of log.decisions) {
        for (const problem of decisionEntryProblems(entry, { stage: log.stage, maxUsd })) {
          problems.push(`${entry?.id ?? '<no id>'}: ${problem}`);
        }
      }
    }
  }
  return problems;
}

/** Throw DECISION_LOG_INVALID when the log fails schema or semantic checks. */
export function assertDecisionLog(log, options = {}) {
  const problems = decisionLogProblems(log, options);
  if (problems.length > 0) {
    throw new DirectorError(
      ERROR_CODES.DECISION_LOG_INVALID,
      options.message || `decision log rejected: ${problems[0]}`,
      { problems, stage: options.stage ?? log?.stage ?? null },
    );
  }
  return log;
}

/** Build the envelope a stage handler returns. */
export function makeDecisionLog({ runId, stage, decisions }) {
  return { schema: 'armywan.director.decision-log.v1', run_id: runId, stage, decisions };
}
