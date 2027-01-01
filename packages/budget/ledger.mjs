// RQ-306 ledger: per-run budget records, freeze/approve/resume state machine and
// estimate-vs-actual variance. File-backed (state JSON + append-only event log).

import fs from 'node:fs';
import path from 'node:path';
import { BudgetError } from './policy.mjs';
import { makeOperationCard, round6 } from './estimate.mjs';

export const LEDGER_SCHEMA = 'armywan.budget-ledger.v1';
export const EVENT_SCHEMA = 'armywan.budget-event.v1';

export const RUN_STATUSES = ['authorized', 'frozen', 'approved', 'resumed', 'completed', 'variance_review'];
const EPS = 1e-9;

const iso = (now) => new Date(now ?? new Date()).toISOString();

function ledgerPaths(dir, policy) {
  const root = path.resolve(dir);
  const ledger = policy.ledger ?? {};
  return {
    dir: root,
    stateFile: path.join(root, ledger.state_file ?? 'budget-ledger.json'),
    eventsFile: path.join(root, ledger.events_file ?? 'budget-events.jsonl'),
  };
}

export function freshLedger(policy, now = new Date()) {
  return {
    schema: LEDGER_SCHEMA,
    policy: { id: policy.id, version: policy.version },
    currency: policy.currency,
    caps: { per_run_usd: policy.caps.per_run_usd, per_day_usd: policy.caps.per_day_usd },
    variance_tolerance: policy.ledger.variance_tolerance,
    created_at: iso(now),
    updated_at: iso(now),
    runs: {},
    approvals: [],
  };
}

/** Load ledger state (fresh in-memory state when the file does not exist). */
export function loadLedger(dir, policy) {
  const p = ledgerPaths(dir, policy);
  if (!fs.existsSync(p.stateFile)) return freshLedger(policy);
  let state;
  try {
    state = JSON.parse(fs.readFileSync(p.stateFile, 'utf8'));
  } catch (err) {
    throw new BudgetError('LEDGER_UNPARSEABLE', `budget ledger ${p.stateFile} is not valid JSON: ${err.message}`);
  }
  if (state.schema !== LEDGER_SCHEMA) throw new BudgetError('LEDGER_SCHEMA', `budget ledger ${p.stateFile} has schema ${state.schema}, expected ${LEDGER_SCHEMA}`);
  const mismatch = [];
  if (state.policy?.id !== policy.id || state.policy?.version !== policy.version) mismatch.push(`policy ${state.policy?.id}@${state.policy?.version} != ${policy.id}@${policy.version}`);
  if (state.caps?.per_run_usd !== policy.caps.per_run_usd || state.caps?.per_day_usd !== policy.caps.per_day_usd) mismatch.push(`caps ${JSON.stringify(state.caps)} != ${JSON.stringify({ per_run_usd: policy.caps.per_run_usd, per_day_usd: policy.caps.per_day_usd })}`);
  if (state.variance_tolerance !== policy.ledger.variance_tolerance) mismatch.push(`variance_tolerance ${state.variance_tolerance} != ${policy.ledger.variance_tolerance}`);
  if (mismatch.length) {
    throw new BudgetError('LEDGER_POLICY_MISMATCH', `existing budget ledger ${p.stateFile} was written under a different budget policy: ${mismatch.join('; ')}. Use a new --ledger directory after changing policies/budget-policy.yaml.`, { ledger: p.stateFile, mismatches: mismatch });
  }
  return state;
}

function appendEvent(dir, policy, event) {
  const p = ledgerPaths(dir, policy);
  fs.mkdirSync(p.dir, { recursive: true });
  fs.appendFileSync(p.eventsFile, `${JSON.stringify({ schema: EVENT_SCHEMA, ...event })}\n`, 'utf8');
}

export function saveLedger(dir, policy, state, event = null) {
  const p = ledgerPaths(dir, policy);
  fs.mkdirSync(p.dir, { recursive: true });
  state.updated_at = event?.at ?? new Date().toISOString();
  const tmp = `${p.stateFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, p.stateFile);
  if (event) appendEvent(dir, policy, event);
  return { stateFile: p.stateFile, eventsFile: p.eventsFile };
}

/** Record one pre-render estimate. Free / within-limit runs are authorized to produce; over-limit runs freeze and get an operation card. */
export function recordEstimate(dir, policy, estimate, { now = new Date(), ledgerDirHint = null } = {}) {
  const at = iso(now);
  const state = loadLedger(dir, policy);
  const existing = state.runs[estimate.run_id];
  if (existing) {
    if (existing.estimate?.estimate_id === estimate.estimate_id) {
      // Idempotent re-run of the same estimate: do not duplicate or reset state.
      return { run: existing, idempotent: true, state };
    }
    throw new BudgetError('RUN_ALREADY_EXISTS', `run "${estimate.run_id}" already exists in the ledger with estimate ${existing.estimate?.estimate_id} (status ${existing.status}); use a new run_id (or the same job) to re-estimate`, { run_id: estimate.run_id, existing_status: existing.status, existing_estimate_id: existing.estimate?.estimate_id });
  }

  const nowIso = at;
  const run = {
    run_id: estimate.run_id,
    title: estimate.title,
    requester: estimate.requester,
    date: estimate.date,
    created_at: nowIso,
    estimate_id: estimate.estimate_id,
    policy: estimate.policy,
    estimate,
    status: estimate.verdict === 'over_limit' ? 'frozen' : 'authorized',
    production_allowed: estimate.verdict !== 'over_limit',
    approval: null,
    operation_card: null,
    actuals: null,
    variance: null,
    resumed_at: null,
    status_history: [],
  };
  if (estimate.verdict === 'over_limit') {
    run.operation_card = makeOperationCard(policy, estimate, { now: nowIso, ledgerDir: ledgerDirHint });
    run.status_history.push({ at: nowIso, from: null, to: 'frozen', event: 'estimate.over_limit', by: estimate.requester });
  } else {
    run.status_history.push({ at: nowIso, from: null, to: 'authorized', event: 'estimate.within_limit', by: estimate.requester });
  }
  state.runs[run.run_id] = run;
  saveLedger(dir, policy, state, {
    at: nowIso, event: 'estimate.recorded', run_id: run.run_id, estimate_id: estimate.estimate_id,
    verdict: estimate.verdict, status: run.status, subtotal: estimate.subtotal,
  });
  return { run, idempotent: false, state };
}

function requireRun(state, runId) {
  const run = state.runs[runId];
  if (!run) throw new BudgetError('RUN_NOT_FOUND', `run "${runId}" is not in the budget ledger (known: ${Object.keys(state.runs).join(', ') || 'none'})`, { run_id: runId });
  return run;
}

/** Founder approval of one frozen run. approver must be an allowed approver role and must differ from the executor. */
export function approveRun(dir, policy, { runId, estimateId, approver, executor, amount, reason }, { now = new Date() } = {}) {
  const at = iso(now);
  const state = loadLedger(dir, policy);
  const run = requireRun(state, runId);
  if (run.status === 'approved' || run.status === 'resumed') {
    throw new BudgetError('ALREADY_APPROVED', `run "${runId}" already has a founder approval (status ${run.status})`, { run_id: runId, status: run.status });
  }
  if (run.status !== 'frozen') {
    throw new BudgetError('NOT_FROZEN', `run "${runId}" is ${run.status}; only a frozen (over-limit) run needs founder approval`, { run_id: runId, status: run.status });
  }
  if (estimateId !== run.estimate.estimate_id) {
    throw new BudgetError('ESTIMATE_MISMATCH', `estimate "${estimateId}" does not match the frozen run's estimate "${run.estimate.estimate_id}"`, { run_id: runId, given: estimateId, expected: run.estimate.estimate_id });
  }
  const executorName = executor ?? run.requester;
  if (executorName !== run.requester) {
    throw new BudgetError('EXECUTOR_MISMATCH', `executor "${executorName}" is not the run's requester "${run.requester}"`, { run_id: runId, executor: executorName, requester: run.requester });
  }
  const allowed = policy.approval.allowed_approvers ?? [policy.approval.approver_role];
  if (policy.approval.approver_must_differ_from_executor && approver === run.requester) {
    throw new BudgetError('APPROVER_IS_EXECUTOR', `approver "${approver}" is the executor of run "${runId}"; the approver must differ from the executor (founder approval required)`, { run_id: runId, approver, executor: run.requester, required_role: policy.approval.approver_role });
  }
  if (!allowed.includes(approver)) {
    throw new BudgetError('APPROVER_NOT_AUTHORIZED', `"${approver}" is not an allowed approver; over-limit approval requires role ${allowed.join('/')}`, { run_id: runId, approver, allowed_approvers: allowed });
  }
  const why = typeof reason === 'string' ? reason.trim() : '';
  if (why.length < 2) throw new BudgetError('APPROVAL_REASON_REQUIRED', 'approve needs --reason "<why this over-limit spend is approved>" (≥2 chars)', { run_id: runId });
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt < 0) throw new BudgetError('INVALID_AMOUNT', `approval --amount must be a non-negative number, got ${amount}`, { run_id: runId });
  const required = run.estimate.subtotal.max;
  if (amt + EPS < required) {
    throw new BudgetError('APPROVAL_AMOUNT_TOO_LOW', `approval amount $${round6(amt)} does not cover the worst-case estimate upper bound $${required} (approve at least --amount ${required.toFixed(2)})`, { run_id: runId, approval_amount_usd: round6(amt), required_min_usd: required });
  }

  const approval = {
    approval_id: `apr-${runId}`,
    run_id: runId,
    estimate_id: run.estimate.estimate_id,
    approver,
    approver_role: policy.approval.approver_role,
    executor: run.requester,
    amount_usd: round6(amt),
    required_min_usd: required,
    reason: why,
    approved_at: at,
    scope: 'one_time',
    bound_to: { run_id: runId, estimate_id: run.estimate.estimate_id },
    changes_global_caps: false,
  };
  const from = run.status;
  run.approval = approval;
  run.status = 'approved';
  run.production_allowed = false; // approved, but still frozen until the executor resumes
  run.status_history.push({ at, from, to: 'approved', event: 'founder.approved', by: approver, amount_usd: approval.amount_usd });
  state.approvals.push(approval);
  saveLedger(dir, policy, state, { at, event: 'founder.approved', run_id: runId, estimate_id: approval.estimate_id, approver, executor: approval.executor, amount_usd: approval.amount_usd, reason: why });
  return { run, approval, state };
}

/** Resume a founder-approved run. Only valid after approve; the executor is the run's requester. */
export function resumeRun(dir, policy, { runId, executor }, { now = new Date() } = {}) {
  const at = iso(now);
  const state = loadLedger(dir, policy);
  const run = requireRun(state, runId);
  if (run.status === 'resumed' || run.status === 'completed' || run.status === 'variance_review') {
    throw new BudgetError('ALREADY_RESUMED', `run "${runId}" was already resumed (status ${run.status})`, { run_id: runId, status: run.status });
  }
  if (run.status !== 'approved') {
    throw new BudgetError('NOT_APPROVED', `run "${runId}" is ${run.status}; it can resume only after founder approval (approver must differ from the executor)`, { run_id: runId, status: run.status });
  }
  const executorName = executor ?? run.requester;
  if (executorName !== run.requester) {
    throw new BudgetError('EXECUTOR_MISMATCH', `executor "${executorName}" is not the run's requester "${run.requester}"`, { run_id: runId, executor: executorName, requester: run.requester });
  }
  const a = run.approval;
  const allowed = policy.approval.allowed_approvers ?? [policy.approval.approver_role];
  if (!a || a.estimate_id !== run.estimate.estimate_id || a.run_id !== runId || a.amount_usd + EPS < run.estimate.subtotal.max || !allowed.includes(a.approver) || a.approver === run.requester) {
    throw new BudgetError('APPROVAL_INVALID', `run "${runId}" has no valid founder approval bound to estimate ${run.estimate.estimate_id}`, { run_id: runId });
  }
  const from = run.status;
  run.status = 'resumed';
  run.production_allowed = true;
  run.resumed_at = at;
  run.status_history.push({ at, from, to: 'resumed', event: 'executor.resumed', by: run.requester });
  saveLedger(dir, policy, state, { at, event: 'executor.resumed', run_id: runId, estimate_id: run.estimate.estimate_id, executor: run.requester, approval_id: a.approval_id });
  return { run, state };
}

/**
 * Record post-render actuals and the estimate-vs-actual variance.
 * `items`: [{item_id, provider?, amount_usd}] — must cover every estimate item once.
 */
export function recordActuals(dir, policy, { runId, items, recordedBy }, { now = new Date() } = {}) {
  const at = iso(now);
  const state = loadLedger(dir, policy);
  const run = requireRun(state, runId);
  if (run.actuals) throw new BudgetError('ACTUALS_ALREADY_RECORDED', `actuals for run "${runId}" were already recorded at ${run.actuals.recorded_at}`, { run_id: runId });
  if (run.status !== 'authorized' && run.status !== 'resumed') {
    throw new BudgetError('NOT_IN_PRODUCTION', `run "${runId}" is ${run.status}; actuals can only be recorded for a run that was allowed to produce (authorized or resumed)`, { run_id: runId, status: run.status });
  }
  if (!Array.isArray(items)) throw new BudgetError('INVALID_ACTUALS', 'actuals items must be a list', { run_id: runId });
  const estItems = run.estimate.items;
  const estById = new Map(estItems.map((i) => [i.item_id, i]));
  const seen = new Set();
  const lines = [];
  let total = 0;
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') throw new BudgetError('INVALID_ACTUALS', 'each actual must be an object', { run_id: runId });
    const est = estById.get(raw.item_id);
    if (!est) throw new BudgetError('ACTUALS_ITEM_MISMATCH', `actual item "${raw.item_id}" is not part of estimate ${run.estimate.estimate_id} (items: ${estItems.map((i) => i.item_id).join(', ')})`, { run_id: runId, item_id: raw.item_id ?? null });
    if (seen.has(raw.item_id)) throw new BudgetError('ACTUALS_ITEM_MISMATCH', `actual item "${raw.item_id}" is recorded more than once`, { run_id: runId, item_id: raw.item_id });
    seen.add(raw.item_id);
    if (raw.provider != null && raw.provider !== est.provider) {
      throw new BudgetError('ACTUAL_PROVIDER_MISMATCH', `actual item "${raw.item_id}" provider "${raw.provider}" differs from the estimated provider "${est.provider}"; re-estimate instead of silently switching provider`, { run_id: runId, item_id: raw.item_id, expected: est.provider, given: raw.provider });
    }
    const amount = Number(raw.amount_usd);
    if (!Number.isFinite(amount) || amount < 0) throw new BudgetError('INVALID_ACTUALS', `actual item "${raw.item_id}" needs a non-negative amount_usd, got ${raw.amount_usd}`, { run_id: runId, item_id: raw.item_id });
    total += amount;
    lines.push({ item_id: raw.item_id, provider: est.provider, provider_kind: est.provider_kind, planned_expected_usd: est.estimated_usd.expected, planned_min_usd: est.estimated_usd.min, planned_max_usd: est.estimated_usd.max, actual_usd: round6(amount) });
  }
  const missing = estItems.filter((i) => !seen.has(i.item_id)).map((i) => i.item_id);
  if (missing.length) throw new BudgetError('ACTUALS_ITEM_MISMATCH', `actuals must cover every estimated item exactly once; missing: ${missing.join(', ')} (free items may be recorded as 0)`, { run_id: runId, missing });

  total = round6(total);
  const expected = run.estimate.subtotal.expected;
  const min = run.estimate.subtotal.min;
  const max = run.estimate.subtotal.max;
  const tol = policy.ledger.variance_tolerance;
  const varianceUsd = round6(total - expected);
  const varianceAbs = round6(Math.abs(total - expected));
  let variancePct;
  if (total > 0) variancePct = round6(varianceAbs / total);
  else variancePct = expected > 0 ? null : 0;
  const withinTolerance = variancePct !== null && variancePct <= tol + EPS;
  const withinRange = total >= min - EPS && total <= max + EPS;

  run.actuals = { items: lines, total_usd: total, recorded_at: at, recorded_by: recordedBy ?? run.requester, expected_usd: expected, estimate_min_usd: min, estimate_max_usd: max };
  run.variance = {
    expected_usd: expected,
    actual_usd: total,
    variance_usd: varianceUsd,
    variance_abs_usd: varianceAbs,
    variance_pct: variancePct,
    variance_pct_of_actual: variancePct,
    tolerance_pct: tol,
    within_tolerance: withinTolerance,
    within_estimate_range: withinRange,
    within_upper_bound: total <= max + EPS,
    over_upper_bound_usd: total > max + EPS ? round6(total - max) : 0,
    basis: policy.ledger.variance_basis,
    formula: '|expected - actual| / actual',
  };
  const from = run.status;
  run.status = withinTolerance ? 'completed' : 'variance_review';
  run.production_allowed = false;
  run.status_history.push({ at, from, to: run.status, event: 'actuals.recorded', by: recordedBy ?? run.requester, actual_usd: total, variance_pct: variancePct });
  saveLedger(dir, policy, state, { at, event: 'actuals.recorded', run_id: runId, estimate_id: run.estimate.estimate_id, actual_usd: total, expected_usd: expected, variance_usd: varianceUsd, variance_pct: variancePct, within_tolerance: withinTolerance, status: run.status });
  return { run, variance: run.variance, state };
}

/** Flat ledger rows: estimate vs actual for each run (null actuals for runs not yet produced). */
export function ledgerRows(state) {
  return Object.values(state.runs).map((run) => ({
    run_id: run.run_id,
    title: run.title,
    date: run.date,
    status: run.status,
    estimate_id: run.estimate_id,
    requested_by: run.requester,
    estimate_min_usd: run.estimate.subtotal.min,
    estimate_max_usd: run.estimate.subtotal.max,
    estimate_expected_usd: run.estimate.subtotal.expected,
    paid_item_count: run.estimate.paid_item_count,
    free_channel_used: run.estimate.free_channel_used,
    reasons: run.estimate.reasons,
    approver: run.approval?.approver ?? null,
    approval_amount_usd: run.approval?.amount_usd ?? null,
    resumed_at: run.resumed_at ?? null,
    actual_usd: run.actuals?.total_usd ?? null,
    variance_usd: run.variance?.variance_usd ?? null,
    variance_pct: run.variance?.variance_pct ?? null,
    within_tolerance: run.variance?.within_tolerance ?? null,
  }));
}

export function ledgerTotals(state) {
  const rows = ledgerRows(state);
  const committed = Object.values(state.runs);
  let committedUsd = 0;
  let actualUsd = 0;
  for (const r of committed) {
    if (r.actuals) actualUsd += r.actuals.total_usd;
    else if (r.status === 'authorized' || r.status === 'resumed') committedUsd += r.estimate.subtotal.max;
  }
  return {
    runs: rows.length,
    frozen: rows.filter((r) => r.status === 'frozen').length,
    approved_waiting_resume: rows.filter((r) => r.status === 'approved').length,
    resumed: rows.filter((r) => r.status === 'resumed').length,
    completed: rows.filter((r) => r.status === 'completed').length,
    variance_review: rows.filter((r) => r.status === 'variance_review').length,
    actual_total_usd: round6(actualUsd),
    outstanding_reserved_usd: round6(committedUsd),
  };
}
