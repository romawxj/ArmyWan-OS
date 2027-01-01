// RQ-306 tests: pre-render estimate (>=4), freeze/approve/resume (>=3), variance ledger.
// Run: node --test tests/budget.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  BudgetError, loadBudgetPolicy, validateBudgetPolicy, policySummary,
  buildEstimate, recordEstimate, approveRun, resumeRun, recordActuals,
  loadLedger, committedOnDate, ledgerRows, ledgerTotals, round6, runCliCapture,
} from '../packages/budget/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POLICY = loadBudgetPolicy();
const DATE = '2027-01-01';
const NOW = '2027-01-01T09:00:00.000Z';

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-budget-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const job = (run_id, items, extra = {}) => ({ schema: 'armywan.render-job.v1', run_id, title: `${run_id} title`, requester: 'producer', date: DATE, items, ...extra });
const paidHero = (quantity = 6, extra = {}) => ({ id: 'hero', capability: 'video.render', quantity, provider: 'happywan.video', skip_free_reason: '本地渲染缺三维运镜，主镜头需付费模型出 6 秒画面', ...extra });
const paidCover = (quantity = 2, extra = {}) => ({ id: 'cover', capability: 'image.generate', quantity, provider: 'qwen.image', skip_free_reason: '封面要付费模型的中文标题排版，本地方案无此版式', ...extra });
const freeVoice = (quantity = 30) => ({ id: 'voice', capability: 'voiceover', quantity });
const freeExport = (quantity = 30) => ({ id: 'export', capability: 'compose.export', quantity });

const est = (jobObj, state = null) => buildEstimate(POLICY, jobObj, { state, now: NOW, date: DATE });
const rec = (dir, jobObj) => recordEstimate(dir, POLICY, est(jobObj, loadLedger(dir, POLICY)), { now: NOW });
const ledgerState = (dir) => loadLedger(dir, POLICY);
function throwsCode(fn, code) {
  assert.throws(fn, (e) => {
    assert.ok(e instanceof BudgetError, `expected BudgetError(${code}), got ${e?.name}: ${e?.message}`);
    assert.equal(e.code, code, `wrong error code: ${e.message}`);
    return true;
  });
}

// =====================================================================================
// Policy + provider cost-range registry
// =====================================================================================

test('policy: caps, local-free-first routing, founder-only approval and per-provider cost ranges come from policies/budget-policy.yaml', () => {
  assert.equal(POLICY.schema, 'armywan.budget-policy.v1');
  assert.equal(POLICY.caps.per_run_usd, 3);
  assert.equal(POLICY.caps.per_day_usd, 5);
  assert.equal(POLICY.caps.comparison, 'worst_case_upper_bound');
  assert.equal(POLICY.routing.strategy, 'local_free_first');
  assert.equal(POLICY.routing.prefer_free_by_default, true);
  assert.equal(POLICY.routing.skip_free_reason_required, true);
  assert.equal(POLICY.approval.approver_role, 'founder');
  assert.deepEqual(POLICY.approval.allowed_approvers, ['founder']);
  assert.equal(POLICY.approval.approver_must_differ_from_executor, true);
  assert.equal(POLICY.approval.default_executor, 'producer');
  assert.equal(POLICY.ledger.variance_tolerance, 0.2);

  const providers = Object.entries(POLICY.providers);
  assert.equal(providers.length, 9);
  const free = providers.filter(([, p]) => p.kind === 'free');
  const paid = providers.filter(([, p]) => p.kind === 'paid');
  assert.equal(free.length, 4);
  assert.equal(paid.length, 5);
  for (const [, p] of free) assert.deepEqual(p.cost_range_usd, { min: 0, max: 0 }, `${p.label} must be $0`);
  for (const [, p] of paid) {
    assert.ok(p.cost_range_usd.min >= 0 && p.cost_range_usd.max > p.cost_range_usd.min, `${p.label} needs a real min<max range`);
    assert.equal(p.pricing_status, 'UNCONFIRMED_ESTIMATE');
    assert.ok(p.basis.length > 0 && p.label.length > 0);
  }
  // every capability has a local free default and only registered providers
  for (const [cap, def] of Object.entries(POLICY.capabilities)) {
    assert.ok(def.free_channels.length >= 1, `${cap} needs a free channel`);
    assert.equal(POLICY.providers[def.free_channels[0]].kind, 'free');
    assert.equal(POLICY.providers[def.free_channels[0]].cost_range_usd.max, 0);
    for (const pid of [...def.free_channels, ...(def.paid_providers ?? [])]) assert.ok(POLICY.providers[pid], `${cap} -> ${pid} must be registered`);
  }
  // every provider is reachable through some capability (no dead registry entries)
  const referenced = new Set(Object.values(POLICY.capabilities).flatMap((c) => [...c.free_channels, ...(c.paid_providers ?? [])]));
  for (const [pid] of providers) assert.ok(referenced.has(pid), `${pid} is registered but not mapped to a capability`);

  const summary = policySummary(POLICY);
  assert.equal(summary.source, 'policies/budget-policy.yaml');
  assert.equal(summary.providers.length, 9);
});

test('policy: validateBudgetPolicy rejects weak policies (missing caps, paid channel in free slot, self-approval permitted, free channel with a price)', () => {
  assert.deepEqual(validateBudgetPolicy(POLICY), { ok: true, errors: [] });

  const noCaps = structuredClone(POLICY); delete noCaps.caps;
  const r1 = validateBudgetPolicy(noCaps);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.where === 'caps.per_run_usd'));

  const capOrder = structuredClone(POLICY); capOrder.caps.per_run_usd = 9; // > per_day
  assert.ok(validateBudgetPolicy(capOrder).errors.some((e) => e.where === 'caps.per_run_usd' && /exceed per_day/.test(e.message)));

  const paidAsFree = structuredClone(POLICY); paidAsFree.capabilities.voiceover.free_channels = ['minimax.tts'];
  assert.ok(validateBudgetPolicy(paidAsFree).errors.some((e) => e.where === 'capabilities.voiceover.free_channels'));

  const selfApprove = structuredClone(POLICY); selfApprove.approval.permit_approval_of_own_request = true;
  assert.ok(validateBudgetPolicy(selfApprove).errors.some((e) => e.where === 'approval.permit_approval_of_own_request'));

  const pricedFree = structuredClone(POLICY); pricedFree.providers['local.render'].cost_range_usd = { min: 0, max: 0.01 };
  assert.ok(validateBudgetPolicy(pricedFree).errors.some((e) => e.where === 'providers.local.render.cost_range_usd'));

  const badRange = structuredClone(POLICY); badRange.providers['happywan.video'].cost_range_usd = { min: 0.5, max: 0.1 };
  assert.ok(validateBudgetPolicy(badRange).errors.some((e) => e.where === 'providers.happywan.video.cost_range_usd'));

  throwsCode(() => loadBudgetPolicy({ policyPath: path.join(ROOT, 'policies', 'does-not-exist.yaml') }), 'BUDGET_POLICY_MISSING');
});

// =====================================================================================
// Estimate tests (6)
// =====================================================================================

test('estimate 1/6: all-free job defaults every item to the local free channel -> $0, within limit, authorized, no card', (t) => {
  const dir = tmpDir(t);
  const j = job('run-free-est', [
    { id: 'voice', capability: 'voiceover', quantity: 60 },
    { id: 'frames', capability: 'video.render', quantity: 30 },
    { id: 'images', capability: 'image.generate', quantity: 3 },
    { id: 'mix', capability: 'music', quantity: 20 },
    { id: 'export', capability: 'compose.export', quantity: 30 },
  ]);
  const e = est(j);
  assert.equal(e.verdict, 'within_limit');
  assert.equal(e.production_allowed, true);
  assert.equal(e.requires_founder_approval, false);
  assert.deepEqual(e.reasons, []);
  assert.deepEqual(e.subtotal, { min: 0, max: 0, expected: 0 });
  assert.equal(e.items.length, 5);
  for (const it of e.items) {
    assert.equal(it.provider_kind, 'free');
    assert.equal(it.routing, 'default_free');
    assert.equal(it.skip_free.skipped, false);
    assert.deepEqual(it.estimated_usd, { min: 0, max: 0, expected: 0 });
  }
  assert.equal(e.free_channel_used, 5);
  assert.equal(e.paid_item_count, 0);
  assert.deepEqual(e.skip_free_items, []);
  assert.equal(e.caps.committed_today_usd, 0);
  assert.equal(e.caps.remaining_day_usd, 5);
  // music and image.generate pick the first registered free channel
  assert.equal(e.items.find((i) => i.item_id === 'mix').provider, 'local.asset');
  assert.equal(e.items.find((i) => i.item_id === 'images').provider, 'local.render');

  const { run } = recordEstimate(dir, POLICY, e, { now: NOW });
  assert.equal(run.status, 'authorized');
  assert.equal(run.production_allowed, true);
  assert.equal(run.operation_card, null);
  assert.equal(run.approval, null);
  assert.equal(loadLedger(dir, POLICY).approvals.length, 0);
  assert.equal(ledgerTotals(ledgerState(dir)).outstanding_reserved_usd, 0);
});

test('estimate 2/6: mixed paid/free job -> itemised ranges, expected midpoint, worst-case upper bound, skip_free reasons recorded; same job is idempotent, changed job collides', (t) => {
  const dir = tmpDir(t);
  const j = job('run-paid-est', [paidHero(6), paidCover(2), freeVoice(30), freeExport(30)]);
  const e = est(j);
  const byId = Object.fromEntries(e.items.map((i) => [i.item_id, i]));
  assert.deepEqual(byId.hero.estimated_usd, { min: 0.3, max: 1.2, expected: 0.75 });
  assert.deepEqual(byId.cover.estimated_usd, { min: 0.04, max: 0.16, expected: 0.1 });
  assert.deepEqual(byId.voice.estimated_usd, { min: 0, max: 0, expected: 0 });
  assert.deepEqual(e.subtotal, { min: 0.34, max: 1.36, expected: 0.85 });
  assert.equal(e.verdict, 'within_limit');
  assert.equal(e.paid_item_count, 2);
  assert.equal(e.free_channel_used, 2);

  assert.equal(byId.hero.routing, 'paid');
  assert.equal(byId.hero.skip_free.skipped, true);
  assert.equal(byId.hero.skip_free.reason, j.items[0].skip_free_reason);
  assert.deepEqual(byId.hero.skip_free.free_channels_available, ['local.render']);
  assert.deepEqual(byId.hero.unit_cost_range_usd, { min: 0.05, max: 0.2 });
  assert.equal(byId.hero.unit, 'second');
  assert.equal(byId.voice.routing, 'default_free');
  assert.equal(byId.voice.skip_free.skipped, false);
  assert.equal(e.skip_free_items.length, 2);
  assert.deepEqual(e.skip_free_items.map((s) => s.item_id), ['hero', 'cover']);
  assert.equal(e.skip_free_items[0].reason, j.items[0].skip_free_reason);

  const first = recordEstimate(dir, POLICY, e, { now: NOW });
  assert.equal(first.idempotent, false);
  assert.equal(first.run.status, 'authorized');
  assert.equal(first.run.estimate_id, e.estimate_id);
  // Re-recording the very same estimate does not duplicate or reset the run.
  const again = recordEstimate(dir, POLICY, est(j, ledgerState(dir)), { now: NOW });
  assert.equal(again.idempotent, true);
  assert.equal(Object.keys(ledgerState(dir).runs).length, 1);
  assert.equal(again.run.status, 'authorized');
  // Same run id with a different scope/estimate is refused.
  const changed = job('run-paid-est', [paidHero(8), paidCover(2), freeVoice(30), freeExport(30)]);
  throwsCode(() => recordEstimate(dir, POLICY, est(changed, ledgerState(dir)), { now: NOW }), 'RUN_ALREADY_EXISTS');
});

test('estimate 3/6: skipping a free channel without a sufficient written reason is rejected, names the free channels and writes nothing to the ledger', (t) => {
  const dir = tmpDir(t);
  const missing = job('run-no-reason', [{ id: 'hero', capability: 'video.render', quantity: 6, provider: 'happywan.video' }]);
  assert.throws(() => est(missing), (e) => {
    assert.ok(e instanceof BudgetError);
    assert.equal(e.code, 'FREE_CHANNEL_SKIP_REASON_REQUIRED');
    assert.deepEqual(e.details.free_channels, ['local.render']);
    assert.equal(e.details.min_chars, 8);
    assert.equal(e.details.given_chars, 0);
    assert.match(e.message, /local free channel \(local\.render\)/);
    return true;
  });
  const blank = job('run-blank-reason', [{ id: 'hero', capability: 'video.render', quantity: 6, provider: 'happywan.video', skip_free_reason: '          ' }]);
  throwsCode(() => est(blank), 'FREE_CHANNEL_SKIP_REASON_REQUIRED');
  const short = job('run-short-reason', [paidHero(6, { skip_free_reason: '要效果' })]);
  assert.throws(() => est(short), (e) => e.code === 'FREE_CHANNEL_SKIP_REASON_REQUIRED' && e.details.given_chars === 3);
  // channel=paid without an explicit provider also falls to the paid registry and needs a reason
  const implicitPaid = job('run-implicit-paid', [{ id: 'hero', capability: 'video.render', quantity: 6, channel: 'paid' }]);
  assert.throws(() => est(implicitPaid), (e) => e.code === 'FREE_CHANNEL_SKIP_REASON_REQUIRED' && e.details.provider === 'happywan.video');
  assert.equal(Object.keys(ledgerState(dir).runs).length, 0);
  assert.equal(fs.existsSync(path.join(dir, 'budget-ledger.json')), false);
});

test('estimate 4/6: per-run cap freezes on the worst-case upper bound even when the midpoint expectation is below the cap; boundary at exactly the cap is within', (t) => {
  const dir = tmpDir(t);
  // expected 2.5 < 3, but upper bound 4.0 > 3 -> frozen
  const over = est(job('run-perrun-over', [paidHero(20)]));
  assert.deepEqual(over.subtotal, { min: 1, max: 4, expected: 2.5 });
  assert.equal(over.verdict, 'over_limit');
  assert.equal(over.production_allowed, false);
  assert.equal(over.requires_founder_approval, true);
  assert.deepEqual(over.reasons, ['per_run_cap_exceeded']);
  assert.deepEqual(over.over_by, { per_run_usd: 1, per_day_usd: 0 });
  const { run } = recordEstimate(dir, POLICY, over, { now: NOW });
  assert.equal(run.status, 'frozen');
  assert.equal(run.production_allowed, false);
  assert.equal(run.operation_card.status, 'awaiting_founder_approval');
  assert.equal(loadLedger(dir, POLICY).approvals.length, 0);

  // upper bound exactly 3.00 == per-run cap -> within (inclusive boundary)
  const exact = est(job('run-perrun-exact', [paidHero(15)]));
  assert.equal(exact.subtotal.max, 3);
  assert.equal(exact.verdict, 'within_limit');
  // one cent over -> frozen
  const cent = est(job('run-perrun-cent', [paidHero(15.01)]));
  assert.equal(cent.subtotal.max, 3.002);
  assert.equal(cent.verdict, 'over_limit');
  assert.deepEqual(cent.reasons, ['per_run_cap_exceeded']);
  assert.equal(cent.over_by.per_run_usd, 0.002);
});

test('estimate 5/6: per-day cap counts actuals plus worst-case reservations of authorized runs, ignores frozen runs and isolates per_day_cap_exceeded', (t) => {
  const dir = tmpDir(t);
  const paidJob = (id) => job(id, [paidHero(6), paidCover(2), freeVoice(30), freeExport(30)]);
  const A = rec(dir, paidJob('run-day-a'));
  assert.equal(A.run.status, 'authorized');
  // A produced: actual $0.90 -> counts at actuals, not its $1.36 reservation
  recordActuals(dir, POLICY, { runId: 'run-day-a', items: [{ item_id: 'hero', amount_usd: 0.8 }, { item_id: 'cover', amount_usd: 0.1 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }] }, { now: NOW });
  // B is authorized but has no actuals yet -> counts at its $1.36 worst-case reservation
  const B = rec(dir, paidJob('run-day-b'));
  assert.equal(B.run.status, 'authorized');
  let state = ledgerState(dir);
  assert.equal(committedOnDate(state, DATE), 2.26); // 0.90 actual + 1.36 reserved

  // C: 14s hero -> $0.70–$2.80, within per-run $3, but day remaining is $5 - $2.26 = $2.74 -> over by $0.06
  const C = est(job('run-day-c', [paidHero(14)]), state);
  assert.deepEqual(C.subtotal, { min: 0.7, max: 2.8, expected: 1.75 });
  assert.equal(C.verdict, 'over_limit');
  assert.deepEqual(C.reasons, ['per_day_cap_exceeded']);
  assert.equal(C.caps.committed_today_usd, 2.26);
  assert.equal(C.caps.remaining_day_usd, 2.74);
  assert.deepEqual(C.over_by, { per_run_usd: 0, per_day_usd: 0.06 });
  const Crec = recordEstimate(dir, POLICY, C, { now: NOW });
  assert.equal(Crec.run.status, 'frozen');
  // frozen C is NOT committed
  state = ledgerState(dir);
  assert.equal(committedOnDate(state, DATE), 2.26);

  // B actual $0.87 replaces its reservation: committed = 0.90 + 0.87 = 1.77
  recordActuals(dir, POLICY, { runId: 'run-day-b', items: [{ item_id: 'hero', amount_usd: 0.78 }, { item_id: 'cover', amount_usd: 0.09 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }] }, { now: NOW });
  state = ledgerState(dir);
  assert.equal(committedOnDate(state, DATE), 1.77);
  const D = est(paidJob('run-day-d'), state);
  assert.equal(D.verdict, 'within_limit');
  assert.equal(D.caps.committed_today_usd, 1.77);
  assert.equal(D.caps.remaining_day_usd, 3.23);
  // Another day is a fresh per-day bucket.
  const nextDay = buildEstimate(POLICY, { ...paidJob('run-day-next'), date: '2027-01-02' }, { state, now: NOW });
  assert.equal(nextDay.caps.committed_today_usd, 0);
  assert.equal(nextDay.verdict, 'within_limit');
  // A single run that breaks both caps lists both reasons.
  const both = est(job('run-day-both', [paidHero(30), paidCover(4), freeVoice(20), freeExport(30)]), state);
  assert.deepEqual(both.reasons, ['per_run_cap_exceeded', 'per_day_cap_exceeded']);
  assert.deepEqual(both.over_by, { per_run_usd: 3.32, per_day_usd: 3.09 });
});

test('estimate 6/6: unknown providers/capabilities, invalid ids/quantities/units and channel mismatches are rejected with stable codes', () => {
  const base = (items) => job('run-invalid-x', items);
  throwsCode(() => est(base([{ id: 'a', capability: 'hologram', quantity: 1 }])), 'UNKNOWN_CAPABILITY');
  throwsCode(() => est(base([{ id: 'a', capability: 'video.render', quantity: 1, provider: 'openai.sora', skip_free_reason: 'x'.repeat(20) }])), 'UNKNOWN_PROVIDER');
  throwsCode(() => est(base([{ id: 'a', capability: 'video.render', quantity: 1, provider: 'local.tts' }])), 'PROVIDER_NOT_FOR_CAPABILITY');
  throwsCode(() => est(base([{ id: 'export', capability: 'compose.export', quantity: 10, channel: 'paid' }])), 'NO_PAID_PROVIDER');
  throwsCode(() => est(base([{ id: 'a', capability: 'video.render', quantity: 6, provider: 'happywan.video', channel: 'free', skip_free_reason: 'x'.repeat(20) }])), 'PROVIDER_CHANNEL_MISMATCH');
  throwsCode(() => est(base([{ id: 'a', capability: 'voiceover', quantity: 6, provider: 'local.tts', channel: 'paid' }])), 'PROVIDER_CHANNEL_MISMATCH');
  throwsCode(() => est(base([{ id: 'a', capability: 'voiceover', quantity: 0 }])), 'INVALID_QUANTITY');
  throwsCode(() => est(base([{ id: 'a', capability: 'voiceover', quantity: -3 }])), 'INVALID_QUANTITY');
  throwsCode(() => est(base([{ id: 'a', capability: 'voiceover', quantity: 'ten' }])), 'INVALID_QUANTITY');
  throwsCode(() => est(base([paidHero(6, { unit: 'image' })])), 'UNIT_MISMATCH');
  throwsCode(() => est(base([paidHero(6), paidHero(6)])), 'DUPLICATE_ITEM_ID');
  throwsCode(() => est(job('BAD RUN ID', [freeVoice()])), 'INVALID_RUN_ID');
  throwsCode(() => est(job('run-empty', [])), 'INVALID_JOB');
  throwsCode(() => est(job('run-baddate', [freeVoice()], { date: '01/02/2027' })), 'INVALID_DATE');
  throwsCode(() => est(base([{ id: 'a', capability: 'voiceover', quantity: 6, channel: 'magic' }])), 'INVALID_CHANNEL');
  // A valid explicit free choice and a valid paid choice with a long-enough reason go through.
  const explicitFree = est(base([{ id: 'v', capability: 'voiceover', quantity: 12, provider: 'local.tts', skip_free_reason: undefined }]));
  assert.equal(explicitFree.items[0].routing, 'explicit_free');
  assert.equal(explicitFree.items[0].provider_kind, 'free');
  assert.equal(explicitFree.verdict, 'within_limit');
  const paid = est(base([paidHero(6)]));
  assert.equal(paid.items[0].routing, 'paid');
  assert.equal(paid.skip_free_items[0].reason, paidHero(6).skip_free_reason);
  assert.equal(paid.estimate_id, est(base([paidHero(6)])).estimate_id, 'estimate id is deterministic for the same job');
});

// =====================================================================================
// Freeze / approve / resume tests (6)
// =====================================================================================

const OVER_ITEMS = () => [paidHero(30), paidCover(4), freeVoice(20), freeExport(30)];

test('freeze/approve 1/6: over-limit estimate via runCli exits 3, freezes the run and writes a founder operation card with approve / switch_to_free / reduce_scope options', (t) => {
  const dir = tmpDir(t);
  const jobFile = path.join(dir, 'over.job.json');
  fs.writeFileSync(jobFile, JSON.stringify(job('run-card-001', OVER_ITEMS())));
  const res = runCliCapture(['estimate', '--job', jobFile, '--ledger', dir, '--date', DATE, '--json'], { cwd: ROOT, now: NOW });
  assert.equal(res.code, 3, res.stderr || res.stdout.slice(0, 2000));
  const out = JSON.parse(res.stdout);
  assert.equal(out.estimate.verdict, 'over_limit');
  assert.deepEqual(out.estimate.reasons, ['per_run_cap_exceeded', 'per_day_cap_exceeded']);
  assert.deepEqual(out.estimate.over_by, { per_run_usd: 3.32, per_day_usd: 1.32 });
  assert.equal(out.run.status, 'frozen');
  assert.equal(out.run.production_allowed, false);
  assert.equal(out.run.operation_card_id, 'BOC-run-card-001');

  const state = ledgerState(dir);
  const run = state.runs['run-card-001'];
  assert.equal(run.status, 'frozen');
  assert.equal(run.actuals, null);
  assert.equal(run.approval, null);
  assert.equal(state.approvals.length, 0);
  const card = run.operation_card;
  assert.equal(card.schema, 'armywan.budget-operation-card.v1');
  assert.equal(card.kind, 'budget.over_limit');
  assert.equal(card.status, 'awaiting_founder_approval');
  assert.equal(card.card_id, 'BOC-run-card-001');
  assert.equal(card.run_id, 'run-card-001');
  assert.equal(card.estimate_id, out.estimate.estimate_id);
  assert.equal(card.approver_role, 'founder');
  assert.equal(card.executor, 'producer');
  assert.equal(card.approver_must_differ_from_executor, true);
  assert.deepEqual(card.amounts, {
    currency: 'USD', estimate_min_usd: 1.58, estimate_max_usd: 6.32, estimate_expected_usd: 3.95,
    per_run_cap_usd: 3, per_day_cap_usd: 5, committed_today_usd: 0, remaining_run_usd: 3, remaining_day_usd: 5,
    over_by_per_run_usd: 3.32, over_by_per_day_usd: 1.32, approval_amount_required_usd: 6.32,
  });
  assert.equal(card.why_frozen.length, 2);
  assert.match(card.why_frozen[0], /单次上限/);
  assert.match(card.why_frozen[1], /当日已承诺/);
  assert.deepEqual(card.options.map((o) => o.id), ['approve', 'switch_to_free', 'reduce_scope']);
  assert.match(card.options[0].command, /^node tools\/estimate-cost\.mjs approve --run run-card-001 --estimate be-[0-9a-f]+ --approver founder --executor producer --amount 6\.32 --reason ".*"( --ledger ".*")?$/);
  assert.match(card.options[0].then, /^node tools\/estimate-cost\.mjs resume --run run-card-001 --executor producer( --ledger ".*")?$/);
  assert.match(card.options[1].detail, /happywan\.video/);
  assert.match(card.options[1].detail, /local\.render/);
  assert.equal(card.guard.approver_not_executor, true);
  assert.equal(card.guard.one_time, true);
  assert.deepEqual(card.guard.bound_to, { run_id: 'run-card-001', estimate_id: out.estimate.estimate_id });
  assert.equal(card.guard.approval_changes_global_caps, false);
  assert.equal(card.estimate_snapshot.items.length, 4);
  assert.equal(card.estimate_snapshot.subtotal.max, 6.32);

  // text mode also shows the card and the same exit code
  const text = runCliCapture(['estimate', '--job', jobFile, '--ledger', dir, '--date', DATE], { cwd: ROOT, now: NOW });
  assert.equal(text.code, 3);
  assert.match(text.stdout, /OVER LIMIT — FROZEN/);
  assert.match(text.stdout, /OPERATION CARD BOC-run-card-001/);
  assert.match(text.stdout, /approve --run run-card-001/);
});

test('freeze/approve 2/6: approval guards reject self-approval, non-founder, under-amount, wrong estimate, wrong executor, blank reason, resume-before-approve and actuals-before-resume', (t) => {
  const dir = tmpDir(t);
  const { run } = rec(dir, job('run-guard-001', OVER_ITEMS()));
  const estId = run.estimate_id;
  const good = { runId: 'run-guard-001', estimateId: estId, approver: 'founder', executor: 'producer', amount: 6.32, reason: '主片是发布主物料，一次性批准' };

  throwsCode(() => approveRun(dir, POLICY, { ...good, approver: 'producer' }, { now: NOW }), 'APPROVER_IS_EXECUTOR');
  throwsCode(() => approveRun(dir, POLICY, { ...good, approver: 'producer', executor: 'producer' }, { now: NOW }), 'APPROVER_IS_EXECUTOR');
  throwsCode(() => approveRun(dir, POLICY, { ...good, approver: 'accountant' }, { now: NOW }), 'APPROVER_NOT_AUTHORIZED');
  throwsCode(() => approveRun(dir, POLICY, { ...good, approver: 'producer2' }, { now: NOW }), 'APPROVER_NOT_AUTHORIZED');
  assert.throws(() => approveRun(dir, POLICY, { ...good, amount: 1.0 }, { now: NOW }), (e) => {
    assert.equal(e.code, 'APPROVAL_AMOUNT_TOO_LOW');
    assert.equal(e.details.required_min_usd, 6.32);
    assert.equal(e.details.approval_amount_usd, 1);
    return true;
  });
  throwsCode(() => approveRun(dir, POLICY, { ...good, amount: 6.31 }, { now: NOW }), 'APPROVAL_AMOUNT_TOO_LOW');
  throwsCode(() => approveRun(dir, POLICY, { ...good, estimateId: 'be-000000000000' }, { now: NOW }), 'ESTIMATE_MISMATCH');
  throwsCode(() => approveRun(dir, POLICY, { ...good, executor: 'editor' }, { now: NOW }), 'EXECUTOR_MISMATCH');
  throwsCode(() => approveRun(dir, POLICY, { ...good, reason: '   ' }, { now: NOW }), 'APPROVAL_REASON_REQUIRED');
  throwsCode(() => approveRun(dir, POLICY, { ...good, runId: 'run-unknown' }, { now: NOW }), 'RUN_NOT_FOUND');

  throwsCode(() => resumeRun(dir, POLICY, { runId: 'run-guard-001', executor: 'producer' }, { now: NOW }), 'NOT_APPROVED');
  const actualItems = [{ item_id: 'hero', amount_usd: 3.8 }, { item_id: 'cover', amount_usd: 0.2 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }];
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-guard-001', items: actualItems }, { now: NOW }), 'NOT_IN_PRODUCTION');

  const state = ledgerState(dir);
  assert.equal(state.runs['run-guard-001'].status, 'frozen');
  assert.equal(state.runs['run-guard-001'].approval, null);
  assert.equal(state.approvals.length, 0);
  // a within-limit run needs no approval and cannot be "approved"
  const free = rec(dir, job('run-guard-free', [freeVoice(10)]));
  throwsCode(() => approveRun(dir, POLICY, { ...good, runId: 'run-guard-free', estimateId: free.run.estimate_id, amount: 0, reason: '无超限' }, { now: NOW }), 'NOT_FROZEN');
  assert.equal(ledgerState(dir).runs['run-guard-free'].status, 'authorized');
});

test('freeze/approve 3/6: founder approval (founder != executor) unlocks only after executor resume; approved-but-not-resumed still cannot render; actuals close the run with variance', (t) => {
  const dir = tmpDir(t);
  const { run } = rec(dir, job('run-approve-001', OVER_ITEMS()));
  const estId = run.estimate_id;

  const { run: approved, approval } = approveRun(dir, POLICY, { runId: 'run-approve-001', estimateId: estId, approver: 'founder', executor: 'producer', amount: 6.32, reason: '主片是发布主物料，一次性批准覆盖最坏上界' }, { now: NOW });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.production_allowed, false, 'approved is not yet resumed');
  assert.equal(approval.approval_id, 'apr-run-approve-001');
  assert.equal(approval.approver, 'founder');
  assert.equal(approval.approver_role, 'founder');
  assert.equal(approval.executor, 'producer');
  assert.equal(approval.amount_usd, 6.32);
  assert.equal(approval.required_min_usd, 6.32);
  assert.equal(approval.scope, 'one_time');
  assert.deepEqual(approval.bound_to, { run_id: 'run-approve-001', estimate_id: estId });
  assert.equal(approval.changes_global_caps, false);
  assert.equal(approval.reason, '主片是发布主物料，一次性批准覆盖最坏上界');
  assert.equal(ledgerState(dir).approvals.length, 1);
  assert.equal(ledgerState(dir).runs['run-approve-001'].status_history.map((h) => h.to).join('>'), 'frozen>approved');

  const actualItems = [{ item_id: 'hero', amount_usd: 3.8 }, { item_id: 'cover', amount_usd: 0.2 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }];
  // approved but NOT resumed: still frozen for production
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-approve-001', items: actualItems }, { now: NOW }), 'NOT_IN_PRODUCTION');
  throwsCode(() => resumeRun(dir, POLICY, { runId: 'run-approve-001', executor: 'assistant' }, { now: NOW }), 'EXECUTOR_MISMATCH');

  const { run: resumed } = resumeRun(dir, POLICY, { runId: 'run-approve-001', executor: 'producer' }, { now: NOW });
  assert.equal(resumed.status, 'resumed');
  assert.equal(resumed.production_allowed, true);
  assert.ok(resumed.resumed_at);
  assert.equal(ledgerState(dir).runs['run-approve-001'].status_history.map((h) => h.to).join('>'), 'frozen>approved>resumed');

  const { run: done, variance } = recordActuals(dir, POLICY, { runId: 'run-approve-001', items: actualItems }, { now: NOW });
  assert.equal(done.status, 'completed');
  assert.equal(done.production_allowed, false);
  assert.equal(done.actuals.total_usd, 4);
  assert.equal(variance.expected_usd, 3.95);
  assert.equal(variance.actual_usd, 4);
  assert.equal(variance.variance_usd, 0.05);
  assert.equal(variance.variance_pct, 0.0125);
  assert.equal(variance.tolerance_pct, 0.2);
  assert.equal(variance.within_tolerance, true);
  assert.equal(variance.within_estimate_range, true);
  assert.equal(variance.within_upper_bound, true);
  assert.equal(variance.over_upper_bound_usd, 0);
  assert.equal(done.variance.variance_pct, 0.0125);
  assert.equal(ledgerState(dir).runs['run-approve-001'].status_history.map((h) => h.to).join('>'), 'frozen>approved>resumed>completed');
});

test('freeze/approve 4/6: approval is one-time and bound to run+estimate — no re-approval, caps unchanged, next run freezes again', (t) => {
  const dir = tmpDir(t);
  const A = rec(dir, job('run-one-a', OVER_ITEMS()));
  const B = rec(dir, job('run-one-b', OVER_ITEMS()));
  const estA = A.run.estimate_id;
  const estB = B.run.estimate_id;
  assert.notEqual(estA, estB);

  // run B cannot be approved with run A's estimate
  throwsCode(() => approveRun(dir, POLICY, { runId: 'run-one-b', estimateId: estA, approver: 'founder', executor: 'producer', amount: 6.32, reason: '拿错估价单' }, { now: NOW }), 'ESTIMATE_MISMATCH');

  approveRun(dir, POLICY, { runId: 'run-one-a', estimateId: estA, approver: 'founder', executor: 'producer', amount: 6.32, reason: '第一单主片批准' }, { now: NOW });
  throwsCode(() => approveRun(dir, POLICY, { runId: 'run-one-a', estimateId: estA, approver: 'founder', executor: 'producer', amount: 6.32, reason: '重复批准' }, { now: NOW }), 'ALREADY_APPROVED');
  resumeRun(dir, POLICY, { runId: 'run-one-a', executor: 'producer' }, { now: NOW });
  throwsCode(() => resumeRun(dir, POLICY, { runId: 'run-one-a', executor: 'producer' }, { now: NOW }), 'ALREADY_RESUMED');
  recordActuals(dir, POLICY, { runId: 'run-one-a', items: [{ item_id: 'hero', amount_usd: 3.8 }, { item_id: 'cover', amount_usd: 0.2 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }] }, { now: NOW });

  // global caps untouched: still $3 / $5; approved spend consumed actual $4.00 of the day
  assert.equal(POLICY.caps.per_run_usd, 3);
  assert.equal(POLICY.caps.per_day_usd, 5);
  const state = ledgerState(dir);
  assert.deepEqual(state.caps, { per_run_usd: 3, per_day_usd: 5 });
  assert.equal(committedOnDate(state, DATE), 4);
  // run B is still frozen, not auto-approved by A's approval
  assert.equal(state.runs['run-one-b'].status, 'frozen');
  assert.equal(state.approvals.length, 1);

  // next job: 6s hero only -> $0.30–$1.20, within per-run, but day remaining is $1.00 -> frozen again
  const C = est(job('run-one-c', [paidHero(6), freeVoice(30), freeExport(30)]), state);
  assert.deepEqual(C.subtotal, { min: 0.3, max: 1.2, expected: 0.75 });
  assert.equal(C.verdict, 'over_limit');
  assert.deepEqual(C.reasons, ['per_day_cap_exceeded']);
  assert.equal(C.caps.committed_today_usd, 4);
  assert.equal(C.caps.remaining_day_usd, 1);
  assert.deepEqual(C.over_by, { per_run_usd: 0, per_day_usd: 0.2 });
  const Crec = recordEstimate(dir, POLICY, C, { now: NOW });
  assert.equal(Crec.run.status, 'frozen');
  assert.equal(Crec.run.operation_card.status, 'awaiting_founder_approval');
  // the earlier approval is still there, only for run-one-a/estA
  const approvals = ledgerState(dir).approvals;
  assert.equal(approvals.length, 1);
  assert.deepEqual(approvals[0].bound_to, { run_id: 'run-one-a', estimate_id: estA });
  assert.equal(ledgerState(dir).runs['run-one-b'].status, 'frozen');
});

test('freeze/approve 5/6: real CLI (spawnSync) walk-through — estimate exit 3, approve 0, duplicate approve 1, resume 0, actual 0, ledger shows the completed row', (t) => {
  const dir = tmpDir(t);
  const cli = (args) => spawnSync(process.execPath, ['tools/estimate-cost.mjs', ...args], { cwd: ROOT, encoding: 'utf8' });
  const jobFile = path.join(dir, 'cli-over.job.json');
  const jobDoc = job('run-cli-001', OVER_ITEMS());
  fs.writeFileSync(jobFile, JSON.stringify(jobDoc));

  let res = cli(['estimate', '--job', jobFile, '--ledger', dir, '--date', DATE, '--json']);
  assert.equal(res.status, 3, res.stderr);
  const e = JSON.parse(res.stdout);
  assert.equal(e.estimate.verdict, 'over_limit');
  const estId = e.estimate.estimate_id;
  assert.equal(e.run.status, 'frozen');

  res = cli(['approve', '--run', 'run-cli-001', '--estimate', estId, '--approver', 'producer', '--executor', 'producer', '--amount', '6.32', '--reason', '自批', '--ledger', dir, '--json']);
  assert.equal(res.status, 1);
  assert.equal(JSON.parse(res.stdout).error.code, 'APPROVER_IS_EXECUTOR');

  res = cli(['approve', '--run', 'run-cli-001', '--estimate', estId, '--approver', 'founder', '--executor', 'producer', '--amount', '6.32', '--reason', '主片发布主物料，一次性批准', '--ledger', dir, '--json']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).approval.approver, 'founder');
  assert.equal(JSON.parse(res.stdout).run.status, 'approved');

  res = cli(['approve', '--run', 'run-cli-001', '--estimate', estId, '--approver', 'founder', '--executor', 'producer', '--amount', '6.32', '--reason', '再来一次', '--ledger', dir, '--json']);
  assert.equal(res.status, 1);
  assert.equal(JSON.parse(res.stdout).error.code, 'ALREADY_APPROVED');

  res = cli(['resume', '--run', 'run-cli-001', '--executor', 'producer', '--ledger', dir, '--json']);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(JSON.parse(res.stdout).run.status, 'resumed');
  assert.equal(JSON.parse(res.stdout).run.production_allowed, true);

  const actualFile = path.join(dir, 'cli-actual.json');
  fs.writeFileSync(actualFile, JSON.stringify({ items: [{ item_id: 'hero', amount_usd: 3.8 }, { item_id: 'cover', amount_usd: 0.2 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }] }));
  res = cli(['actual', '--run', 'run-cli-001', '--file', actualFile, '--ledger', dir, '--json']);
  assert.equal(res.status, 0, res.stderr);
  const a = JSON.parse(res.stdout);
  assert.equal(a.variance.actual_usd, 4);
  assert.equal(a.variance.variance_pct, 0.0125);
  assert.equal(a.run.status, 'completed');

  res = cli(['ledger', '--ledger', dir, '--json']);
  assert.equal(res.status, 0);
  const led = JSON.parse(res.stdout);
  assert.equal(led.rows.length, 1);
  assert.equal(led.rows[0].run_id, 'run-cli-001');
  assert.equal(led.rows[0].status, 'completed');
  assert.equal(led.rows[0].actual_usd, 4);
  assert.equal(led.rows[0].variance_pct, 0.0125);
  assert.equal(led.rows[0].within_tolerance, true);
  assert.equal(led.rows[0].approver, 'founder');
  assert.equal(led.totals.completed, 1);
  assert.equal(led.totals.actual_total_usd, 4);

  res = cli(['ledger', '--ledger', dir]);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /run-cli-001\s+2027-01-01\s+completed/);
  assert.match(res.stdout, /within/);
  // smoke: other read-only commands
  assert.equal(cli(['policy']).status, 0);
  assert.equal(cli(['providers']).status, 0);
  assert.equal(cli(['help']).status, 0);
  res = cli(['estimate', '--job', jobFile, '--ledger', dir, '--date', DATE, '--json']);
  assert.equal(res.status, 0, 're-estimating the same job is idempotent (already completed => no new run)');
  assert.equal(JSON.parse(res.stdout).run.status, 'completed');
});

test('freeze/approve 6/6: variance classification — <=20% completes, >20% lands in variance_review, actuals must cover every item once and match providers', (t) => {
  const dir = tmpDir(t);
  const mk = (id) => rec(dir, job(id, [paidHero(6), paidCover(2), freeVoice(30), freeExport(30)]));
  const items = (hero, cover) => [{ item_id: 'hero', amount_usd: hero }, { item_id: 'cover', amount_usd: cover }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }];

  // run-v1: expected .85, actual .90 -> 5.56% <= 20% -> completed (also inside .34–1.36)
  // run-v5 is estimated before any spend is committed so it is authorized (used for the validation cases).
  mk('run-v1');
  mk('run-v5');
  let r = recordActuals(dir, POLICY, { runId: 'run-v1', items: items(0.8, 0.1) }, { now: NOW });
  assert.equal(r.variance.variance_pct, 0.055556);
  assert.equal(r.run.status, 'completed');

  // run-v2: expected .85, actual 1.30 -> 34.62% > 20% -> variance_review (still inside the 1.36 upper bound)
  mk('run-v2');
  r = recordActuals(dir, POLICY, { runId: 'run-v2', items: items(1.1, 0.2) }, { now: NOW });
  assert.equal(r.variance.actual_usd, 1.3);
  assert.equal(r.variance.variance_usd, 0.45);
  assert.equal(r.variance.variance_pct, 0.346154);
  assert.equal(r.variance.within_estimate_range, true, 'inside the estimate range, still outside the 20% tolerance band');
  assert.equal(r.variance.within_tolerance, false);
  assert.equal(r.run.status, 'variance_review');
  assert.equal(ledgerState(dir).runs['run-v2'].production_allowed, false);

  // run-v3: expected .85, actual 0 -> zero actual vs positive expectation -> variance_pct null -> variance_review
  mk('run-v3');
  r = recordActuals(dir, POLICY, { runId: 'run-v3', items: items(0, 0) }, { now: NOW });
  assert.equal(r.variance.actual_usd, 0);
  assert.equal(r.variance.variance_pct, null);
  assert.equal(r.variance.within_tolerance, false);
  assert.equal(r.run.status, 'variance_review');

  // run-v4: over the upper bound too -> review with over_upper_bound_usd flagged
  mk('run-v4');
  r = recordActuals(dir, POLICY, { runId: 'run-v4', items: items(1.35, 0.25) }, { now: NOW });
  assert.equal(r.variance.actual_usd, 1.6);
  assert.equal(r.variance.upper_bound_exceeded, undefined);
  assert.equal(r.variance.within_upper_bound, false);
  assert.equal(r.variance.within_estimate_range, false);
  assert.equal(r.variance.over_upper_bound_usd, 0.24);
  assert.equal(r.run.status, 'variance_review');

  // validation of actuals: missing item, unknown item, duplicate, provider mismatch, negative, double record
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-v5', items: [{ item_id: 'hero', amount_usd: 1 }] }, { now: NOW }), 'ACTUALS_ITEM_MISMATCH');
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-v5', items: [...items(1, 0.1), { item_id: 'extra', amount_usd: 1 }] }, { now: NOW }), 'ACTUALS_ITEM_MISMATCH');
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-v5', items: items(1, 0.1).map((x) => (x.item_id === 'hero' ? { ...x, provider: 'wan.video' } : x)) }, { now: NOW }), 'ACTUAL_PROVIDER_MISMATCH');
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-v5', items: [{ item_id: 'hero', amount_usd: -1 }, { item_id: 'cover', amount_usd: 0.1 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }] }, { now: NOW }), 'INVALID_ACTUALS');
  r = recordActuals(dir, POLICY, { runId: 'run-v5', items: items(0.8, 0.1) }, { now: NOW });
  assert.equal(r.run.status, 'completed');
  throwsCode(() => recordActuals(dir, POLICY, { runId: 'run-v5', items: items(0.8, 0.1) }, { now: NOW }), 'ACTUALS_ALREADY_RECORDED');

  const state = ledgerState(dir);
  const rows = Object.fromEntries(ledgerRows(state).map((x) => [x.run_id, x]));
  assert.equal(rows['run-v1'].status, 'completed');
  assert.equal(rows['run-v2'].status, 'variance_review');
  assert.equal(rows['run-v2'].variance_pct, 0.346154);
  assert.equal(rows['run-v2'].within_tolerance, false);
  assert.equal(rows['run-v3'].status, 'variance_review');
  assert.equal(rows['run-v5'].status, 'completed');
  const totals = ledgerTotals(state);
  assert.equal(totals.completed, 2);
  assert.equal(totals.variance_review, 3);
  assert.equal(totals.actual_total_usd, round6(0.9 + 1.3 + 0 + 1.6 + 0.9));
  assert.equal(totals.outstanding_reserved_usd, 0);
});

// =====================================================================================
// Ledger helpers
// =====================================================================================

test('ledger: committedOnDate = actuals when recorded, worst-case reservation for authorized/resumed runs without actuals, never frozen/approved; excludeRunId and date bucket work', () => {
  const est = (max) => ({ subtotal: { max } });
  const st = {
    runs: {
      a: { run_id: 'a', date: DATE, status: 'authorized', estimate: est(1.36), actuals: null },
      b: { run_id: 'b', date: DATE, status: 'resumed', estimate: est(2), actuals: null },
      c: { run_id: 'c', date: DATE, status: 'frozen', estimate: est(6.32), actuals: null },
      d: { run_id: 'd', date: DATE, status: 'approved', estimate: est(2.5), actuals: null },
      e: { run_id: 'e', date: DATE, status: 'completed', estimate: est(1.36), actuals: { total_usd: 0.9 } },
      f: { run_id: 'f', date: '2027-01-02', status: 'authorized', estimate: est(9), actuals: null },
      g: { run_id: 'g', date: DATE, status: 'variance_review', estimate: est(1.36), actuals: { total_usd: 1.3 } },
    },
  };
  assert.equal(committedOnDate(st, DATE), round6(1.36 + 2 + 0.9 + 1.3)); // 5.56
  assert.equal(committedOnDate(st, DATE, { excludeRunId: 'a' }), round6(2 + 0.9 + 1.3)); // 4.2
  assert.equal(committedOnDate(st, '2027-01-02'), 9);
  assert.equal(committedOnDate(st, '2027-01-03'), 0);
  assert.equal(committedOnDate({ runs: {} }, DATE), 0);
  assert.equal(committedOnDate(null, DATE), 0);
});

test('ledger: a ledger written under a different policy/caps is refused (LEDGER_POLICY_MISMATCH) and corruption is reported, not silently reset', (t) => {
  const dir = tmpDir(t);
  rec(dir, job('run-policy-001', [freeVoice(10)]));
  const otherCaps = { ...POLICY, caps: { ...POLICY.caps, per_run_usd: 4 } };
  throwsCode(() => loadLedger(dir, otherCaps), 'LEDGER_POLICY_MISMATCH');
  const otherTol = { ...POLICY, ledger: { ...POLICY.ledger, variance_tolerance: 0.1 } };
  throwsCode(() => loadLedger(dir, otherTol), 'LEDGER_POLICY_MISMATCH');
  // a fresh directory under the other policy is fine
  const dir2 = tmpDir(t);
  assert.equal(loadLedger(dir2, otherCaps).schema, 'armywan.budget-ledger.v1');
  // corrupt state is reported
  fs.writeFileSync(path.join(dir, 'budget-ledger.json'), '{ not json');
  throwsCode(() => loadLedger(dir, POLICY), 'LEDGER_UNPARSEABLE');
});

test('ledger: rows expose estimate range, expected, actual and variance for every run; totals split completed vs variance_review vs outstanding reservations', (t) => {
  const dir = tmpDir(t);
  const paid = (id) => job(id, [paidHero(6), paidCover(2), freeVoice(30), freeExport(30)]);
  rec(dir, paid('run-row-1'));
  rec(dir, paid('run-row-2'));
  recordActuals(dir, POLICY, { runId: 'run-row-1', items: [{ item_id: 'hero', amount_usd: 0.8 }, { item_id: 'cover', amount_usd: 0.1 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }] }, { now: NOW });
  const state = ledgerState(dir);
  const rows = Object.fromEntries(ledgerRows(state).map((x) => [x.run_id, x]));
  assert.deepEqual(Object.keys(rows).sort(), ['run-row-1', 'run-row-2']);
  assert.equal(rows['run-row-1'].estimate_min_usd, 0.34);
  assert.equal(rows['run-row-1'].estimate_max_usd, 1.36);
  assert.equal(rows['run-row-1'].estimate_expected_usd, 0.85);
  assert.equal(rows['run-row-1'].actual_usd, 0.9);
  assert.equal(rows['run-row-1'].variance_usd, 0.05);
  assert.equal(rows['run-row-1'].variance_pct, 0.055556);
  assert.equal(rows['run-row-1'].within_tolerance, true);
  assert.equal(rows['run-row-1'].paid_item_count, 2);
  assert.equal(rows['run-row-2'].actual_usd, null);
  assert.equal(rows['run-row-2'].variance_pct, null);
  assert.equal(rows['run-row-2'].within_tolerance, null);
  assert.equal(rows['run-row-2'].status, 'authorized');
  const totals = ledgerTotals(state);
  assert.equal(totals.runs, 2);
  assert.equal(totals.completed, 1);
  assert.equal(totals.resumed, 0);
  assert.equal(totals.actual_total_usd, 0.9);
  assert.equal(totals.outstanding_reserved_usd, 1.36);
  // flat row shape: JSON-serialisable ledger view through the CLI
  const res = runCliCapture(['ledger', '--ledger', dir, '--json'], { cwd: ROOT, now: NOW });
  assert.equal(res.code, 0);
  const led = JSON.parse(res.stdout);
  assert.equal(led.rows.length, 2);
  assert.equal(led.rows.find((x) => x.run_id === 'run-row-1').variance_pct, 0.055556);
  assert.equal(led.totals.outstanding_reserved_usd, 1.36);
});
