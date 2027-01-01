#!/usr/bin/env node
/**
 * RQ-by-RQ delivery ledger gate for ArmyWan-OS v3.
 *
 * This is a local, trace-based check: it verifies that the ledger names every
 * RQ-301..RQ-312 and four milestones, that every referenced artifact exists,
 * and that each metric says what kind of sample it came from. It deliberately
 * does not turn local staging evidence into a production-release claim.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const LEDGER = join(ROOT, 'docs', 'v3', 'delivery-ledger.json');
const EXPECTED_RQS = Array.from({ length: 12 }, (_, i) => `RQ-${301 + i}`);
const EXPECTED_MILESTONES = {
  M1: ['RQ-301', 'RQ-302', 'RQ-309'],
  M2: ['RQ-303', 'RQ-304', 'RQ-305'],
  M3: ['RQ-306', 'RQ-307', 'RQ-308', 'RQ-310'],
  M4: ['RQ-311', 'RQ-312'],
};
const EXPECTED_METRICS = [
  'idea_to_review_draft',
  'e2e_to_deliverable_local_preview',
  'qa_first_pass_rate',
  'avg_rework_per_order',
  'cost_variance',
  'factual_citation_coverage',
  'code_task_token_consumption',
  'clean_clone_retest',
];
const FALSE_RELEASE_FLAGS = [
  'production_dispatch_allowed',
  'migration_ready',
  'external_publish_allowed',
  'paid_action_allowed',
];

const errors = [];
const fail = (message) => errors.push(message);

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(`${label}: cannot parse ${relative(ROOT, path)} (${error.message})`);
    return null;
  }
}

function evidencePath(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    fail(`${label}: evidence path must be a non-empty string`);
    return null;
  }
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//, '');
  if (isAbsolute(normalized) || /^[A-Za-z]:/.test(normalized) || normalized.split('/').includes('..')) {
    fail(`${label}: evidence path must be repository-relative, got ${value}`);
    return null;
  }
  const absolute = resolve(ROOT, normalized);
  const rel = relative(ROOT, absolute);
  if (rel.startsWith('..') || !existsSync(absolute)) {
    fail(`${label}: missing evidence ${value}`);
    return null;
  }
  if (statSync(absolute).isFile() && statSync(absolute).size === 0) {
    fail(`${label}: evidence file is empty ${value}`);
    return null;
  }
  return normalized;
}

function requireStrings(value, label, min = 1) {
  if (!Array.isArray(value) || value.length < min || value.some((item) => typeof item !== 'string' || !item.trim())) {
    fail(`${label}: expected at least ${min} non-empty string(s)`);
    return [];
  }
  return value;
}

if (!existsSync(LEDGER)) {
  console.error(`FAIL v3-delivery-ledger: missing ${relative(ROOT, LEDGER)}`);
  process.exit(1);
}
const ledger = readJson(LEDGER, 'ledger');
if (!ledger) {
  console.error(errors.join('\n'));
  process.exit(1);
}

if (ledger.schema !== 'armywan.v3.delivery-ledger.v1') fail('schema must be armywan.v3.delivery-ledger.v1');
if (ledger.requirements_version !== 'v3.0') fail('requirements_version must be v3.0');
if (!/^\d{4}-\d{2}-\d{2}T/.test(ledger.generated_at || '')) fail('generated_at must be an ISO timestamp');
if (!ledger.baseline_commit) fail('baseline_commit is required');

// Requirements: all 12, one entry each, with existing local evidence.
const rqs = Array.isArray(ledger.requirements) ? ledger.requirements : [];
if (rqs.length !== EXPECTED_RQS.length) fail(`expected ${EXPECTED_RQS.length} requirements, got ${rqs.length}`);
const seenRqs = new Set();
let evidenceCount = 0;
for (const rq of rqs) {
  if (!rq || typeof rq !== 'object') {
    fail('requirement entry must be an object');
    continue;
  }
  if (!EXPECTED_RQS.includes(rq.id)) fail(`unknown requirement id ${rq.id}`);
  if (seenRqs.has(rq.id)) fail(`duplicate requirement ${rq.id}`);
  seenRqs.add(rq.id);
  if (!/^(PASS_LOCAL|PARTIAL_LOCAL|NOT_VALIDATED)/.test(rq.status || '')) {
    fail(`${rq.id}: status must start with PASS_LOCAL, PARTIAL_LOCAL or NOT_VALIDATED; got ${rq.status}`);
  }
  if (!['M1', 'M2', 'M3', 'M4'].includes(rq.milestone)) fail(`${rq.id}: invalid milestone ${rq.milestone}`);
  requireStrings(rq.delivered, `${rq.id}.delivered`);
  const evidence = requireStrings(rq.evidence, `${rq.id}.evidence`);
  for (const [i, path] of evidence.entries()) {
    if (evidencePath(path, `${rq.id}.evidence[${i}]`)) evidenceCount += 1;
  }
  if (!rq.tests || typeof rq.tests !== 'object') {
    fail(`${rq.id}: tests object is required`);
  } else {
    if (typeof rq.tests.command !== 'string' || !rq.tests.command.trim()) fail(`${rq.id}.tests.command is required`);
    if (!Number.isInteger(rq.tests.passed) || rq.tests.passed < 1) fail(`${rq.id}.tests.passed must be >= 1`);
    if (!Number.isInteger(rq.tests.total) || rq.tests.total < rq.tests.passed) fail(`${rq.id}.tests.total invalid`);
    if (!/^PASS/.test(rq.tests.status || '')) fail(`${rq.id}.tests.status must start with PASS`);
    if (!rq.tests.evidence) fail(`${rq.id}.tests.evidence is required`);
    else evidencePath(rq.tests.evidence, `${rq.id}.tests.evidence`);
  }
  if (rq.drill !== undefined) {
    if (!rq.drill || typeof rq.drill !== 'object') fail(`${rq.id}.drill must be an object`);
    else {
      if (typeof rq.drill.command !== 'string' || !rq.drill.command.trim()) fail(`${rq.id}.drill.command is required`);
      if (!/^PASS/.test(rq.drill.verdict || '')) fail(`${rq.id}.drill.verdict must start with PASS`);
      if (!Number.isFinite(rq.drill.elapsed_ms) || rq.drill.elapsed_ms < 0) fail(`${rq.id}.drill.elapsed_ms must be numeric`);
      if (!rq.drill.evidence) fail(`${rq.id}.drill.evidence is required`);
      else evidencePath(rq.drill.evidence, `${rq.id}.drill.evidence`);
    }
  }
  if (!Array.isArray(rq.limitations) || rq.limitations.length < 1) fail(`${rq.id}.limitations must not be empty`);
  if (!Array.isArray(rq.sources) || rq.sources.length < 0) fail(`${rq.id}.sources must be an array`);
}
for (const id of EXPECTED_RQS) if (!seenRqs.has(id)) fail(`missing requirement ${id}`);

// Milestones: exact RQ coverage, explicit local exit conditions.
const milestones = Array.isArray(ledger.milestones) ? ledger.milestones : [];
const seenMilestones = new Set();
for (const ms of milestones) {
  if (!ms || typeof ms !== 'object') {
    fail('milestone entry must be an object');
    continue;
  }
  if (!EXPECTED_MILESTONES[ms.id]) fail(`unknown milestone ${ms.id}`);
  if (seenMilestones.has(ms.id)) fail(`duplicate milestone ${ms.id}`);
  seenMilestones.add(ms.id);
  const expected = EXPECTED_MILESTONES[ms.id] || [];
  const got = Array.isArray(ms.requirements) ? ms.requirements : [];
  if (JSON.stringify([...got].sort()) !== JSON.stringify([...expected].sort())) {
    fail(`${ms.id}: requirements must equal ${expected.join(',')}`);
  }
  if (!/^(PASS_LOCAL|PARTIAL_LOCAL|NOT_VALIDATED)/.test(ms.status || '')) fail(`${ms.id}: invalid status ${ms.status}`);
  if (ms.exit_condition !== true) fail(`${ms.id}: exit_condition must be true only after its drill evidence is verified`);
  const evidence = requireStrings(ms.evidence, `${ms.id}.evidence`);
  for (const [i, path] of evidence.entries()) evidencePath(path, `${ms.id}.evidence[${i}]`);
}
for (const id of Object.keys(EXPECTED_MILESTONES)) if (!seenMilestones.has(id)) fail(`missing milestone ${id}`);

// Metrics: all eight indicator names, sample basis, and no hidden production claim.
const metrics = Array.isArray(ledger.metrics) ? ledger.metrics : [];
const seenMetrics = new Set();
for (const metric of metrics) {
  if (!metric || typeof metric !== 'object') {
    fail('metric entry must be an object');
    continue;
  }
  if (!EXPECTED_METRICS.includes(metric.id)) fail(`unknown metric ${metric.id}`);
  if (seenMetrics.has(metric.id)) fail(`duplicate metric ${metric.id}`);
  seenMetrics.add(metric.id);
  if (typeof metric.label !== 'string' || !metric.label.trim()) fail(`${metric.id}.label is required`);
  if (!metric.target || typeof metric.target !== 'object') fail(`${metric.id}.target is required`);
  if (typeof metric.target_met !== 'boolean') fail(`${metric.id}.target_met must be boolean`);
  if (!['PASS_LOCAL_SAMPLE', 'PARTIAL_LOCAL_SAMPLE', 'NOT_PRODUCTION_VALIDATED'].includes(metric.status)) {
    fail(`${metric.id}.status must disclose local sample vs production gap`);
  }
  if (typeof metric.sample_basis !== 'string' || metric.sample_basis.length < 12) fail(`${metric.id}.sample_basis must explain the sample`);
  const evidence = requireStrings(metric.evidence, `${metric.id}.evidence`);
  for (const [i, path] of evidence.entries()) evidencePath(path, `${metric.id}.evidence[${i}]`);
  if (metric.sample_kind === 'synthetic') {
    if (metric.target_met === true && metric.status === 'PASS_LOCAL_SAMPLE') {
      // Synthetic data can hit a local-model target, but must never be presented as a real-provider result.
      if (!/synthetic|合成|本地/i.test(metric.sample_basis)) fail(`${metric.id}: synthetic metric must say so in sample_basis`);
    }
  }
}
for (const id of EXPECTED_METRICS) if (!seenMetrics.has(id)) fail(`missing metric ${id}`);

// Release boundary: these flags are always false in this delivery.
const release = ledger.release || {};
const flags = release.flags || release;
for (const flag of FALSE_RELEASE_FLAGS) {
  if (flags[flag] !== false) fail(`release.${flag} must remain false`);
}
if (release.configuration_valid !== true) fail('release.configuration_valid must be true');
if (release.ready !== false) fail('release.ready must remain false until founder signs');
if (!Array.isArray(ledger.unvalidated_claims) || ledger.unvalidated_claims.length < 1) {
  fail('unvalidated_claims must list what local drills did not prove');
}

const verification = ledger.verification;
if (!verification || typeof verification !== 'object') {
  fail('verification record is required');
} else {
  for (const key of ['clean_clone', 'npm_ci', 'npm_test', 'npm_run_verify', 'check_final_requirements']) {
    if (!verification[key] || typeof verification[key] !== 'object') fail(`verification.${key} is required`);
  }
  if (verification.clean_clone && verification.clean_clone.working_tree_clean !== true) fail('verification.clean_clone.working_tree_clean must be true');
  if (verification.npm_ci && verification.npm_ci.exit_code !== 0) fail('verification.npm_ci.exit_code must be 0');
  if (verification.npm_test && verification.npm_test.exit_code !== 0) fail('verification.npm_test.exit_code must be 0');
  if (verification.npm_run_verify && verification.npm_run_verify.exit_code !== 0) fail('verification.npm_run_verify.exit_code must be 0');
  if (verification.check_final_requirements && verification.check_final_requirements.exit_code !== 0) {
    fail('verification.check_final_requirements.exit_code must be 0');
  }
}

if (errors.length) {
  console.error(`FAIL v3-delivery-ledger: ${errors.length} issue(s)`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const localPass = rqs.filter((rq) => rq.status.startsWith('PASS_LOCAL')).length;
const passes = metrics.filter((m) => m.status === 'PASS_LOCAL_SAMPLE' && m.target_met).length;
console.log(`PASS v3-delivery-ledger: ${rqs.length}/12 RQs, ${milestones.length}/4 milestones, ${metrics.length}/8 metrics, ${evidenceCount} RQ evidence paths`);
console.log(`local_status: ${localPass}/12 PASS_LOCAL; metrics_hit_on_local_samples=${passes}/${metrics.length}; production_ready=${release.ready}; production_dispatch_allowed=${flags.production_dispatch_allowed}`);
console.log(`clean_clone: ${verification.clean_clone.commit || 'UNKNOWN'} (${verification.clean_clone.path || 'clean clone path not recorded'})`);
