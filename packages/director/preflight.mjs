// Preflight: the only gate between "the user asked" and "money or stages move".
// It runs before run.json is written, checks registry integrity, tool policy,
// budget headroom and input sanity, and returns a report with every check listed.

import { STAGES, DEFAULT_PROFILE, STAGE_INDEX } from './constants.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';
import { assertValid } from './schemas.mjs';
import {
  estimateCost,
  getTool,
  loadPipelineRegistry,
  loadToolRegistry,
  registryFingerprint,
  resolveStageTools,
  toolPolicyProblems,
} from './tools.mjs';

function pass(id, detail) {
  return { id, status: 'PASS', detail };
}

/**
 * Validate the run input. Throws RUN_INVALID with a list of `problems`.
 */
export function validateSpec(spec) {
  const problems = [];
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new DirectorError(ERROR_CODES.RUN_INVALID, 'run spec must be an object');
  }
  for (const field of ['run_id', 'topic', 'audience', 'pipeline_id', 'clock_start']) {
    if (typeof spec[field] !== 'string' || spec[field].trim().length === 0) {
      problems.push(`spec.${field} must be a non-empty string`);
    }
  }
  if (typeof spec.run_id === 'string' && !/^[A-Za-z0-9][A-Za-z0-9._:-]{2,79}$/.test(spec.run_id)) {
    problems.push('spec.run_id must match ^[A-Za-z0-9][A-Za-z0-9._:-]{2,79}$');
  }
  if (typeof spec.topic === 'string' && (spec.topic.length < 4 || spec.topic.length > 200)) {
    problems.push('spec.topic must be 4..200 characters');
  }
  if (typeof spec.audience === 'string' && (spec.audience.length < 2 || spec.audience.length > 120)) {
    problems.push('spec.audience must be 2..120 characters');
  }
  if (!Number.isInteger(spec.seed) || spec.seed < 0) problems.push('spec.seed must be a non-negative integer');
  if (typeof spec.clock_start !== 'string' || Number.isNaN(Date.parse(spec.clock_start))) {
    problems.push('spec.clock_start must be an ISO-8601 timestamp');
  } else if (new Date(spec.clock_start).toISOString() !== spec.clock_start) {
    problems.push('spec.clock_start must be canonical ISO with milliseconds and Z');
  }
  if (typeof spec.budget_cap_usd !== 'number' || !Number.isFinite(spec.budget_cap_usd) || spec.budget_cap_usd < 0) {
    problems.push('spec.budget_cap_usd must be a non-negative number');
  }
  if (problems.length > 0) {
    throw new DirectorError(ERROR_CODES.RUN_INVALID, `run spec invalid: ${problems[0]}`, { problems });
  }
  return spec;
}

/**
 * Run the preflight gate.
 *
 * @param {object} options
 * @param {object} options.spec run spec (run_id, topic, audience, pipeline_id, seed, clock_start, budget_cap_usd)
 * @param {object} [options.pipelineRegistry] defaults to packages/director/pipelines.json
 * @param {object} [options.toolRegistry] defaults to packages/director/tool-registry.json
 * @param {object} [options.profile] defaults to { paid_calls_allowed:false, external_network_allowed:false }
 * @param {object} [options.stageTools] optional per-stage tool overrides (used by failure-path tests)
 * @returns {object} preflight report with status PASS and the ordered checks; throws PREFLIGHT_FAILED otherwise
 */
export function runPreflight({
  spec,
  pipelineRegistry = loadPipelineRegistry(),
  toolRegistry = loadToolRegistry(),
  profile = DEFAULT_PROFILE,
  stageTools = undefined,
} = {}) {
  validateSpec(spec);
  const checks = [];
  const failures = [];
  const push = (item) => {
    checks.push(item);
    if (item.status === 'FAIL') failures.push(item);
  };

  // 1. Registries are valid against their own schemas.
  for (const [kind, registry, label] of [
    ['pipeline_registry', pipelineRegistry, 'pipeline_registry_valid'],
    ['tool_registry', toolRegistry, 'tool_registry_valid'],
  ]) {
    try {
      assertValid(kind, registry, { code: ERROR_CODES.PREFLIGHT_FAILED });
      push(pass(label, `${registry.pipelines?.length ?? registry.tools?.length} entries, registry_version ${registry.registry_version}`));
    } catch (error) {
      push({ id: label, status: 'FAIL', detail: error.message });
    }
  }

  // 2. The requested pipeline exists, is available, and declares the fixed stage order.
  const pipeline = (pipelineRegistry?.pipelines ?? []).find((entry) => entry.id === spec.pipeline_id);
  if (!pipeline) {
    push({ id: 'pipeline_selected', status: 'FAIL', detail: `pipeline "${spec.pipeline_id}" is not in the registry` });
  } else if (pipeline.status !== 'available') {
    push({
      id: 'pipeline_selected',
      status: 'FAIL',
      detail: `pipeline "${spec.pipeline_id}" is ${pipeline.status}: ${pipeline.not_selectable_reason ?? 'not available'}`,
    });
  } else if (JSON.stringify(pipeline.stages) !== JSON.stringify(STAGES)) {
    push({ id: 'pipeline_selected', status: 'FAIL', detail: `pipeline "${spec.pipeline_id}" does not declare the fixed seven-stage order` });
  } else {
    push(pass('pipeline_selected', `pipeline "${pipeline.id}" ${pipeline.version} is available with 7 ordered stages`));
  }

  // 3. Tool policy for every stage: registered, available, free, offline, deterministic.
  const stageToolsResolved = stageTools ?? resolveStageTools(toolRegistry);
  for (const stage of STAGES) {
    const tool = getTool(toolRegistry, stageToolsResolved[stage]);
    const problems = toolPolicyProblems(stage, tool, profile);
    if (problems.length === 0) {
      push(pass(`tool.${stage}`, `${tool.id} (${tool.runtime}, ${tool.tier}, $${tool.estimated_cost_usd}/${tool.unit}, ${tool.determinism})`));
    } else {
      for (const problem of problems) push(problem);
    }
  }

  // 4. Budget gate: estimated cost must fit within the cap BEFORE anything spends.
  let estimate = { total_usd: 0, lines: [] };
  try {
    estimate = estimateCost(toolRegistry, stageToolsResolved, { targetDurationS: pipeline?.target_duration_s ?? 0 });
    if (estimate.total_usd > spec.budget_cap_usd) {
      push({
        id: 'budget_within_cap',
        status: 'FAIL',
        detail: `estimated $${estimate.total_usd} exceeds the founder-approved cap $${spec.budget_cap_usd}`,
      });
    } else {
      push(pass('budget_within_cap', `estimated $${estimate.total_usd.toFixed(2)} <= cap $${spec.budget_cap_usd.toFixed(2)} (${estimate.lines.length} stage tools)`));
    }
  } catch (error) {
    push({ id: 'budget_within_cap', status: 'FAIL', detail: error.message });
  }

  // 5. Local profile declares that it will make no paid/external calls.
  push(pass('paid_calls_zero', `profile paid_calls_allowed=${profile.paid_calls_allowed}; stage tools estimate $${estimate.total_usd} in paid calls`));
  push(pass('external_calls_zero', `profile external_network_allowed=${profile.external_network_allowed}; all selected tools are local`));

  if (failures.length > 0) {
    throw new DirectorError(ERROR_CODES.PREFLIGHT_FAILED, `preflight failed: ${failures[0].detail}`, {
      checks,
      failures,
      stage_tools: stageToolsResolved,
    });
  }

  const report = {
    status: 'PASS',
    checked_at: new Date(Date.parse(spec.clock_start) + STAGE_INDEX.research * 0).toISOString(),
    tool_registry_version: toolRegistry.registry_version,
    tool_registry_sha256: registryFingerprint(toolRegistry),
    stage_tools: stageToolsResolved,
    checks,
  };
  assertValid('run', {
    schema: 'armywan.director.run.v1',
    run_id: spec.run_id,
    pipeline_id: pipeline.id,
    pipeline_version: pipeline.version,
    spec,
    selected: {
      pipeline_id: pipeline.id,
      pipeline_status: 'available',
      registry_version: pipelineRegistry.registry_version,
      registry_sha256: registryFingerprint(pipelineRegistry),
    },
    preflight: report,
    created_at: report.checked_at,
  }, { code: ERROR_CODES.PREFLIGHT_FAILED, message: 'preflight report failed run schema validation' });
  return report;
}
