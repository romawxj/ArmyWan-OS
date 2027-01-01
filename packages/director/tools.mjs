// Tool registry (adapted from OpenMontage tools/tool_registry.py + base_tool.py):
// every stage must call a tool declared here; preflight refuses to run when the
// declared tool is missing, unavailable, paid, or needs the network in the local profile.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { canonicalJson } from '../domain/index.mjs';
import { DEFAULT_PROFILE, STAGES } from './constants.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';
import { DIRECTOR_ROOT, assertValid } from './schemas.mjs';

export const TOOL_REGISTRY_PATH = resolve(DIRECTOR_ROOT, 'packages', 'director', 'tool-registry.json');

/** Load and schema-validate the bundled tool registry. */
export function loadToolRegistry(path = TOOL_REGISTRY_PATH) {
  const registry = JSON.parse(readFileSync(path, 'utf8'));
  assertValid('tool_registry', registry, {
    code: ERROR_CODES.PREFLIGHT_FAILED,
    message: `tool registry ${path} failed schema validation`,
  });
  return registry;
}

/** Load and schema-validate the bundled pipeline registry. */
export function loadPipelineRegistry(path = resolve(DIRECTOR_ROOT, 'packages', 'director', 'pipelines.json')) {
  const registry = JSON.parse(readFileSync(path, 'utf8'));
  assertValid('pipeline_registry', registry, {
    code: ERROR_CODES.PREFLIGHT_FAILED,
    message: `pipeline registry ${path} failed schema validation`,
  });
  return registry;
}

export function registryFingerprint(registry) {
  return createHash('sha256').update(canonicalJson(registry)).digest('hex');
}

/**
 * Query the tool registry, e.g. queryTools(reg, { stage: 'assets', status: 'available' }).
 * Returns every tool matching all provided filters.
 */
export function queryTools(registry, filter = {}) {
  return (registry?.tools ?? []).filter((tool) =>
    Object.entries(filter).every(([key, value]) => value === undefined || tool[key] === value));
}

export function getTool(registry, toolId) {
  return (registry?.tools ?? []).find((tool) => tool.id === toolId) ?? null;
}

/** Resolve which tool id each stage of a run will call (registry defaults, optionally overridden). */
export function resolveStageTools(toolRegistry, overrides = {}) {
  const stageTools = {};
  for (const stage of STAGES) {
    stageTools[stage] = overrides[stage] ?? toolRegistry.stage_defaults[stage];
  }
  return stageTools;
}

/**
 * Static policy check for a stage→tool assignment. Pure, returns every problem it
 * finds (does not throw), so preflight can report all reasons at once.
 */
export function toolPolicyProblems(stage, tool, profile = DEFAULT_PROFILE) {
  const problems = [];
  if (!tool) {
    problems.push({ check: `tool.${stage}.registered`, status: 'FAIL', detail: `no tool registered for ${stage}` });
    return problems;
  }
  if (tool.stage !== stage) {
    problems.push({
      check: `tool.${stage}.stage_match`,
      status: 'FAIL',
      detail: `${tool.id} declares stage "${tool.stage}" but was assigned to "${stage}"`,
    });
  }
  if (tool.status !== 'available') {
    problems.push({
      check: `tool.${stage}.available`,
      status: 'FAIL',
      detail: `${tool.id} is ${tool.status} and cannot be executed`,
    });
  }
  if (tool.paid && !profile.paid_calls_allowed) {
    problems.push({
      check: `tool.${stage}.paid_policy`,
      status: 'FAIL',
      detail: `${tool.id} is paid (est. $${tool.estimated_cost_usd}/${tool.unit}) and paid calls are not allowed in this profile`,
    });
  }
  if (tool.requires_network && !profile.external_network_allowed) {
    problems.push({
      check: `tool.${stage}.network_policy`,
      status: 'FAIL',
      detail: `${tool.id} requires the network and external calls are not allowed in this profile`,
    });
  }
  if (tool.determinism === 'stochastic' && !profile.allow_stochastic) {
    problems.push({
      check: `tool.${stage}.deterministic`,
      status: 'FAIL',
      detail: `${tool.id} is stochastic; checkpoint-resume hash equality needs deterministic tools`,
    });
  }
  if (tool.runtime !== 'local' && !profile.external_network_allowed) {
    problems.push({
      check: `tool.${stage}.runtime`,
      status: 'FAIL',
      detail: `${tool.id} uses runtime "${tool.runtime}" outside the local profile`,
    });
  }
  return problems;
}

/**
 * Estimate the cost of a run under a tool registry. A tool with unit "second"
 * is multiplied by target_duration_s; "project" is a flat per-run fee; "call" is one call.
 * Unavailable paid tools never contribute (they are rejected by policy before this).
 */
export function estimateCost(toolRegistry, stageTools, { targetDurationS = 0 } = {}) {
  let total = 0;
  const lines = [];
  for (const stage of STAGES) {
    const tool = getTool(toolRegistry, stageTools[stage]);
    if (!tool) continue;
    const quantity = tool.unit === 'second' ? targetDurationS : 1;
    const usd = tool.paid ? Number((tool.estimated_cost_usd * quantity).toFixed(6)) : 0;
    lines.push({ stage, tool_id: tool.id, paid: tool.paid, unit: tool.unit, quantity, usd });
    total += usd;
  }
  return { total_usd: Number(total.toFixed(6)), lines };
}

/** Throw PREFLIGHT_FAILED if a tool registry cannot serve the local profile. */
export function assertPreflight({ toolRegistry, profile = DEFAULT_PROFILE }) {
  const problems = [];
  for (const stage of STAGES) {
    for (const problem of toolPolicyProblems(stage, getTool(toolRegistry, toolRegistry.stage_defaults[stage]), profile)) {
      problems.push(problem);
    }
  }
  if (problems.length > 0) {
    throw new DirectorError(ERROR_CODES.PREFLIGHT_FAILED, `preflight failed: ${problems[0].detail}`, { problems });
  }
  return true;
}
