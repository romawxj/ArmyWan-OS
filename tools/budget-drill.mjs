#!/usr/bin/env node
// RQ-306 budget drill: run the REAL tools/estimate-cost.mjs CLI through
//   local-free default -> paid estimate -> actuals/variance -> forced over-limit
//   -> frozen + operation card -> rejected approvals -> founder approval -> resume
//   -> actuals -> day-cap-only freeze -> approval -> resume -> ledger.
// Artifacts: evidence/v3/rq-306/*.  Exit 0 on PASS, 1 on FAIL.
//
// Usage: node tools/budget-drill.mjs [--out dir] [--date YYYY-MM-DD]

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const OUT = path.resolve(ROOT, opt('out', 'evidence/v3/rq-306'));
const DATE = opt('date', '2027-01-01');
const LEDGER_REL = path.relative(ROOT, path.join(OUT, 'ledger')).split(path.sep).join('/');
const REPO_REL = (p) => path.relative(ROOT, p).split(path.sep).join('/');

const checks = [];
function check(id, ok, detail = '') {
  checks.push({ id, ok: Boolean(ok), detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  if (!ok) console.error(`  FAIL ${id}${detail ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// ---------- clean output dirs ----------
for (const sub of ['ledger', 'jobs', 'actuals']) fs.rmSync(path.join(OUT, sub), { recursive: true, force: true });
for (const sub of ['ledger', 'jobs', 'actuals']) fs.mkdirSync(path.join(OUT, sub), { recursive: true });

const commands = [];
const timeline = [];
let tDrill = performance.now();

/** Spawn the real CLI (node tools/estimate-cost.mjs ...). Returns parsed JSON when --json. */
function cli(step, argv, { expectExit = 0 } = {}) {
  const started = performance.now();
  const res = spawnSync(process.execPath, ['tools/estimate-cost.mjs', ...argv], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const elapsed = Math.round((performance.now() - started) * 100) / 100;
  const exit = res.status ?? -1;
  let json = null;
  if (argv.includes('--json')) {
    try { json = JSON.parse(res.stdout); } catch { json = null; }
  }
  const rec = {
    step, argv: ['node', 'tools/estimate-cost.mjs', ...argv], exit_code: exit, expected_exit: expectExit, elapsed_ms: elapsed,
    stdout_excerpt: res.stdout.length > 30000 ? `${res.stdout.slice(0, 30000)}\n…[${res.stdout.length - 30000} more chars]` : res.stdout,
    stderr_excerpt: res.stderr.length > 6000 ? `${res.stderr.slice(0, 6000)}\n…[truncated]` : res.stderr,
  };
  commands.push(rec);
  timeline.push({ step, elapsed_ms: elapsed });
  return { exit, stdout: res.stdout, stderr: res.stderr, json, elapsed };
}

const writeJson = (rel, value) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, `${JSON.stringify(value, null, 2)}\n`, 'utf8'); return REPO_REL(p); };
const writeText = (rel, text) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, 'utf8'); return REPO_REL(p); };

function makeJob(runId, title, items, requester = 'producer') {
  const job = { schema: 'armywan.render-job.v1', run_id: runId, title, requester, date: DATE, items };
  const file = writeJson(`jobs/${runId}.job.json`, job); // repo-relative, because the CLI runs with cwd=ROOT
  return { job, file };
}
function writeActuals(runId, items) {
  return writeJson(`actuals/${runId}.actuals.json`, { run_id: runId, items });
}
const readLedger = () => JSON.parse(fs.readFileSync(path.join(OUT, 'ledger', 'budget-ledger.json'), 'utf8'));
const log = [];

// =====================================================================================
// 1. Policy + provider registry
// =====================================================================================
const policyRun = cli('policy', ['policy', '--json']);
check('policy.exit_ok', policyRun.exit === 0, `exit=${policyRun.exit}`);
check('policy.caps', policyRun.json && near(policyRun.json.caps.per_run_usd, 3) && near(policyRun.json.caps.per_day_usd, 5), 'per_run=3 per_day=5');
writeJson('budget-policy.json', policyRun.json);
log.push('## 1. Policy + provider registry');
log.push(`policy ${policyRun.json.id}@${policyRun.json.version}: per-run $${policyRun.json.caps.per_run_usd}, per-day $${policyRun.json.caps.per_day_usd}; free-first, skip_free_reason ≥ ${policyRun.json.routing.skip_free_reason_min_chars} chars; approver=founder ≠ executor.`);

const providerRun = cli('providers', ['providers', '--json']);
check('providers.exit_ok', providerRun.exit === 0 && providerRun.json && Object.keys(providerRun.json).length === 9, `providers=${providerRun.json ? Object.keys(providerRun.json).length : 'null'}`);
const freeProviders = Object.entries(providerRun.json ?? {}).filter(([, p]) => p.kind === 'free');
check('providers.free_zero_cost', freeProviders.length === 4 && freeProviders.every(([, p]) => p.cost_range_usd.min === 0 && p.cost_range_usd.max === 0), `free=${freeProviders.map(([n]) => n).join(',')}`);
writeJson('provider-registry.json', providerRun.json);

// =====================================================================================
// 2. Local free channel by default: $0, authorized, no approval
// =====================================================================================
log.push('\n## 2. Local free channels by default (run-local-001)');
const local = makeJob('run-local-001', 'Ink Press 本地免费预热片', [
  { id: 'voice', capability: 'voiceover', quantity: 60 },
  { id: 'frames', capability: 'video.render', quantity: 30 },
  { id: 'images', capability: 'image.generate', quantity: 3 },
  { id: 'mix', capability: 'music', quantity: 20 },
  { id: 'export', capability: 'compose.export', quantity: 30 },
]);
let r = cli('estimate.run-local-001', ['estimate', '--job', local.file, '--ledger', LEDGER_REL, '--date', DATE, '--json']);
check('local.exit_0', r.exit === 0, `exit=${r.exit}`);
check('local.verdict_within', r.json?.estimate?.verdict === 'within_limit');
check('local.zero_cost', r.json?.estimate?.subtotal?.min === 0 && r.json?.estimate?.subtotal?.max === 0 && r.json?.estimate?.subtotal?.expected === 0);
check('local.all_default_free', r.json?.estimate?.items?.every((i) => i.provider_kind === 'free' && i.routing === 'default_free' && i.skip_free.skipped === false));
check('local.authorized', r.json?.run?.status === 'authorized' && r.json?.run?.production_allowed === true && r.json?.run?.operation_card_id === null);
log.push(`estimate exit=${r.exit} ${r.json?.estimate?.estimate_id}: all 5 items default to local free ($0.00), status=${r.json?.run?.status}; no card, no approval needed.`);
const localId = r.json.estimate.estimate_id;

let actualFile = writeActuals('run-local-001', [{ item_id: 'voice', amount_usd: 0 }, { item_id: 'frames', amount_usd: 0 }, { item_id: 'images', amount_usd: 0 }, { item_id: 'mix', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }]);
r = cli('actual.run-local-001', ['actual', '--run', 'run-local-001', '--file', actualFile, '--ledger', LEDGER_REL, '--json']);
check('local.actual_zero_completed', r.exit === 0 && r.json?.variance?.actual_usd === 0 && r.json?.variance?.variance_pct === 0 && r.json?.run?.status === 'completed');

// =====================================================================================
// 3. Skipping free channels requires a written reason (rejected if missing/short)
// =====================================================================================
log.push('\n## 3. Skip-free reason is mandatory for paid channels');
const noReason = makeJob('run-noreason-001', '缺理由的付费估价', [
  { id: 'hero', capability: 'video.render', quantity: 6, provider: 'happywan.video' },
]);
r = cli('estimate.run-noreason-001 (expect error)', ['estimate', '--job', noReason.file, '--ledger', LEDGER_REL, '--date', DATE, '--json'], { expectExit: 1 });
check('skipfree.missing_reason_rejected', r.exit === 1 && r.json?.error?.code === 'FREE_CHANNEL_SKIP_REASON_REQUIRED', `exit=${r.exit} code=${r.json?.error?.code}`);
check('skipfree.error_names_free_channels', r.json?.error?.details?.free_channels?.includes('local.render') && r.json?.error?.details?.min_chars === 8, JSON.stringify(r.json?.error?.details));
check('skipfree.no_ledger_run_created', !readLedger().runs['run-noreason-001']);

const shortReason = makeJob('run-shortreason-001', '理由过短的付费估价', [
  { id: 'hero', capability: 'video.render', quantity: 6, provider: 'happywan.video', skip_free_reason: '要效果' },
]);
r = cli('estimate.run-shortreason-001 (expect error)', ['estimate', '--job', shortReason.file, '--ledger', LEDGER_REL, '--date', DATE, '--json'], { expectExit: 1 });
check('skipfree.short_reason_rejected', r.exit === 1 && r.json?.error?.code === 'FREE_CHANNEL_SKIP_REASON_REQUIRED' && r.json?.error?.details?.given_chars === 3, `exit=${r.exit} code=${r.json?.error?.code}`);
log.push(`paid item without reason -> exit 1 ${r.json?.error?.code}; short reason -> rejected (min 8 chars). Neither attempt created a ledger run.`);

// =====================================================================================
// 4. Paid estimate #1 (within caps) -> actuals -> variance within 20%
// =====================================================================================
log.push('\n## 4. Paid estimate #1 (run-paid-001): within caps, actuals variance 5.56%');
const paid1 = makeJob('run-paid-001', 'Ink Press 发布主片 · 第一版', [
  { id: 'hero', capability: 'video.render', quantity: 6, provider: 'happywan.video', skip_free_reason: '本地渲染缺少三维运镜与体积光，主镜头需付费模型生成 6 秒' },
  { id: 'cover', capability: 'image.generate', quantity: 2, provider: 'qwen.image', skip_free_reason: '封面要付费模型的中文标题排版，本地方案无此版式' },
  { id: 'voice', capability: 'voiceover', quantity: 30 },
  { id: 'export', capability: 'compose.export', quantity: 30 },
]);
r = cli('estimate.run-paid-001', ['estimate', '--job', paid1.file, '--ledger', LEDGER_REL, '--date', DATE, '--json']);
const est1 = r.json?.estimate;
check('paid1.exit_0', r.exit === 0, `exit=${r.exit}`);
check('paid1.verdict_within', est1?.verdict === 'within_limit' && r.json?.run?.status === 'authorized');
check('paid1.range', near(est1.subtotal.min, 0.34) && near(est1.subtotal.max, 1.36) && near(est1.subtotal.expected, 0.85), JSON.stringify(est1?.subtotal));
check('paid1.skip_free_reasons_recorded', est1.skip_free_items.length === 2 && est1.skip_free_items.find((s) => s.item_id === 'hero')?.reason.includes('三维运镜'), JSON.stringify(est1.skip_free_items?.map((s) => s.item_id)));
check('paid1.routing_mixed', est1.items.find((i) => i.item_id === 'hero').routing === 'paid' && est1.items.find((i) => i.item_id === 'voice').routing === 'default_free' && est1.free_channel_used === 2 && est1.paid_item_count === 2);
check('paid1.committed_before', est1.caps.committed_today_usd === 0 && est1.caps.remaining_day_usd === 5);
log.push(`estimate ${est1.estimate_id} exit=${r.exit}: $${est1.subtotal.min}–$${est1.subtotal.max} (expected $${est1.subtotal.expected}); hero skip_free_reason recorded; voice/export default to local free; authorized.`);

actualFile = writeActuals('run-paid-001', [{ item_id: 'hero', amount_usd: 0.80 }, { item_id: 'cover', amount_usd: 0.10 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }]);
r = cli('actual.run-paid-001', ['actual', '--run', 'run-paid-001', '--file', actualFile, '--ledger', LEDGER_REL, '--json']);
check('paid1.actual_variance', r.exit === 0 && near(r.json?.variance?.actual_usd, 0.9) && near(r.json?.variance?.variance_pct, 0.055556) && r.json?.variance?.within_tolerance === true && r.json?.run?.status === 'completed', JSON.stringify(r.json?.variance));
log.push(`actuals $0.90 vs expected $0.85 -> variance 5.56% ≤ 20% -> ${r.json?.run?.status}.`);

// =====================================================================================
// 5. Paid estimate #2 (same scope, committed day now uses actual #1) -> actuals 2.30%
// =====================================================================================
log.push('\n## 5. Paid estimate #2 (run-paid-002): per-day commitment uses actual #1 ($0.90)');
const paid2 = makeJob('run-paid-002', 'Ink Press 发布主片 · 第二版', paid1.job.items);
r = cli('estimate.run-paid-002', ['estimate', '--job', paid2.file, '--ledger', LEDGER_REL, '--date', DATE, '--json']);
const est2 = r.json?.estimate;
check('paid2.exit_0', r.exit === 0, `exit=${r.exit}`);
check('paid2.committed_today_0_90', near(est2.caps.committed_today_usd, 0.9) && near(est2.caps.remaining_day_usd, 4.1), JSON.stringify(est2.caps));
check('paid2.verdict_within', est2.verdict === 'within_limit' && r.json.run.status === 'authorized');
log.push(`estimate ${est2.estimate_id}: committed today $0.90 (actual run-paid-001), remaining $4.10, upper bound $1.36 -> authorized.`);
actualFile = writeActuals('run-paid-002', [{ item_id: 'hero', amount_usd: 0.78 }, { item_id: 'cover', amount_usd: 0.09 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }]);
r = cli('actual.run-paid-002', ['actual', '--run', 'run-paid-002', '--file', actualFile, '--ledger', LEDGER_REL, '--json']);
check('paid2.actual_variance', r.exit === 0 && near(r.json.variance.actual_usd, 0.87) && near(r.json.variance.variance_pct, 0.022989) && r.json.variance.within_tolerance === true && r.json.run.status === 'completed', JSON.stringify(r.json?.variance));
log.push(`actuals $0.87 vs expected $0.85 -> variance 2.30% -> completed. Committed today = $1.77.`);

// =====================================================================================
// 6. Forced over-limit (both caps) -> frozen + operation card, no paid call
// =====================================================================================
log.push('\n## 6. Forced over-limit (run-over-001): frozen + operation card');
const over = makeJob('run-over-001', 'Ink Press 30 秒主片 · 超限版', [
  { id: 'hero', capability: 'video.render', quantity: 30, provider: 'happywan.video', skip_free_reason: '30 秒主片需要付费视频模型生成连续运镜，本地渲染只能处理 6 秒以内静态镜头' },
  { id: 'cover', capability: 'image.generate', quantity: 4, provider: 'qwen.image', skip_free_reason: '4 张主视觉需要付费模型的中文标题排版与风格一致性' },
  { id: 'voice', capability: 'voiceover', quantity: 20 },
  { id: 'export', capability: 'compose.export', quantity: 30 },
]);
r = cli('estimate.run-over-001 (forced over-limit)', ['estimate', '--job', over.file, '--ledger', LEDGER_REL, '--date', DATE, '--json'], { expectExit: 3 });
const estO = r.json?.estimate;
check('over.exit_3', r.exit === 3, `exit=${r.exit}`);
check('over.verdict_over', estO?.verdict === 'over_limit' && estO.production_allowed === false && estO.requires_founder_approval === true);
check('over.subtotal', near(estO.subtotal.min, 1.58) && near(estO.subtotal.max, 6.32) && near(estO.subtotal.expected, 3.95), JSON.stringify(estO?.subtotal));
check('over.reasons_both', estO.reasons.includes('per_run_cap_exceeded') && estO.reasons.includes('per_day_cap_exceeded'));
check('over.over_by', near(estO.over_by.per_run_usd, 3.32) && near(estO.over_by.per_day_usd, 3.09), JSON.stringify(estO?.over_by));
check('over.caps_committed_1_77', near(estO.caps.committed_today_usd, 1.77) && near(estO.caps.remaining_day_usd, 3.23), JSON.stringify(estO?.caps));
check('over.run_frozen', r.json.run.status === 'frozen' && r.json.run.production_allowed === false && r.json.run.operation_card_id === 'BOC-run-over-001');
log.push(`estimate ${estO.estimate_id} exit=${r.exit}: $1.58–$6.32 (expected $3.95); over per-run by $3.32 and over remaining day ($3.23) by $3.09 -> status=frozen, production_allowed=false, card BOC-run-over-001.`);

const frozenLedger = readLedger();
const frozenRun = frozenLedger.runs['run-over-001'];
check('over.ledger_has_card', frozenRun.operation_card?.schema === 'armywan.budget-operation-card.v1' && frozenRun.operation_card.status === 'awaiting_founder_approval');
check('over.ledger_no_actuals', frozenRun.actuals === null && frozenRun.approval === null);
const card = frozenRun.operation_card;
check('card.amounts', card.amounts.estimate_min_usd === 1.58 && card.amounts.estimate_max_usd === 6.32 && card.amounts.over_by_per_run_usd === 3.32 && card.amounts.over_by_per_day_usd === 3.09 && card.amounts.approval_amount_required_usd === 6.32);
check('card.options', card.options.map((o) => o.id).join(',') === 'approve,switch_to_free,reduce_scope' && card.options[0].command.includes('--approver founder') && card.options[0].command.includes('--executor producer') && card.options[0].command.includes(`--estimate ${estO.estimate_id}`) && card.options[0].then.includes('resume --run run-over-001'));
check('card.guard', card.guard.approver_not_executor === true && card.guard.one_time === true && card.guard.bound_to.run_id === 'run-over-001' && card.guard.bound_to.estimate_id === estO.estimate_id && card.guard.approval_changes_global_caps === false);
check('card.snapshot_items', card.estimate_snapshot.items.length === 4 && card.estimate_snapshot.subtotal.max === 6.32);
writeJson('operation-card.json', card);
const estOid = estO.estimate_id;

// ---- rejected approval / resume attempts -------------------------------------------
log.push('\n### 6b. Approval & resume guards (all must be rejected; run stays frozen)');
const denials = [];
function deny(step, argv, code) {
  const res = cli(step, [...argv, '--ledger', LEDGER_REL, '--json'], { expectExit: 1 });
  const got = res.json?.error?.code;
  const ok = res.exit === 1 && got === code;
  denials.push({ step, expected_code: code, got_code: got ?? null, exit: res.exit, ok });
  check(`deny.${step}`, ok, `expected ${code}, got ${got} (exit ${res.exit})`);
  return res;
}
deny('approve.self (approver=executor=producer)', ['approve', '--run', 'run-over-001', '--estimate', estOid, '--approver', 'producer', '--executor', 'producer', '--amount', '6.32', '--reason', '自己批准自己'], 'APPROVER_IS_EXECUTOR');
deny('approve.non_founder (accountant)', ['approve', '--run', 'run-over-001', '--estimate', estOid, '--approver', 'accountant', '--executor', 'producer', '--amount', '6.32', '--reason', '财务想批准'], 'APPROVER_NOT_AUTHORIZED');
deny('approve.amount_too_low (1.00 < 6.32)', ['approve', '--run', 'run-over-001', '--estimate', estOid, '--approver', 'founder', '--executor', 'producer', '--amount', '1.00', '--reason', '只批一块钱'], 'APPROVAL_AMOUNT_TOO_LOW');
deny('approve.wrong_estimate', ['approve', '--run', 'run-over-001', '--estimate', 'be-000000000000', '--approver', 'founder', '--executor', 'producer', '--amount', '6.32', '--reason', '批错估价单'], 'ESTIMATE_MISMATCH');
deny('approve.wrong_executor', ['approve', '--run', 'run-over-001', '--estimate', estOid, '--approver', 'founder', '--executor', 'editor', '--amount', '6.32', '--reason', '执行人对不上'], 'EXECUTOR_MISMATCH');
deny('resume.before_approval', ['resume', '--run', 'run-over-001', '--executor', 'producer'], 'NOT_APPROVED');
deny('actual.before_approval_resume', ['actual', '--run', 'run-over-001', '--file', actualFile, '--ledger', LEDGER_REL], 'NOT_IN_PRODUCTION');
r = cli('show.after_denials', ['show', '--run', 'run-over-001', '--ledger', LEDGER_REL, '--json']);
check('deny.run_still_frozen', r.json?.status === 'frozen' && r.json?.approval === null && r.json?.production_allowed === false, `status=${r.json?.status}`);
check('deny.ledger_no_approvals', readLedger().approvals.length === 0);
log.push(`${denials.filter((d) => d.ok).length}/${denials.length} denial attempts rejected with the expected codes; run still frozen, approvals list empty.`);

// ---- founder approves the one-time overage -------------------------------------------
log.push('\n### 6c. Founder approval (approver=founder ≠ executor=producer), then executor resume');
r = cli('approve.founder', ['approve', '--run', 'run-over-001', '--estimate', estOid, '--approver', 'founder', '--executor', 'producer', '--amount', '6.32', '--reason', '主片是发布主物料，一次性批准覆盖最坏上界 6.32', '--ledger', LEDGER_REL, '--json']);
check('approve.exit_0', r.exit === 0 && r.json?.ok === true, `exit=${r.exit}`);
const approval = r.json?.approval;
check('approve.record', approval?.approver === 'founder' && approval.executor === 'producer' && approval.amount_usd === 6.32 && approval.one_time !== false && approval.scope === 'one_time' && approval.bound_to.estimate_id === estOid && approval.changes_global_caps === false, JSON.stringify(approval));
check('approve.run_status_approved', r.json?.run?.status === 'approved' && r.json.run.production_allowed === false);
r = cli('approve.duplicate', ['approve', '--run', 'run-over-001', '--estimate', estOid, '--approver', 'founder', '--executor', 'producer', '--amount', '6.32', '--reason', '重复批准', '--ledger', LEDGER_REL, '--json'], { expectExit: 1 });
check('approve.duplicate_rejected', r.exit === 1 && r.json?.error?.code === 'ALREADY_APPROVED', `exit=${r.exit} code=${r.json?.error?.code}`);
r = cli('resume.wrong_executor', ['resume', '--run', 'run-over-001', '--executor', 'assistant', '--ledger', LEDGER_REL, '--json'], { expectExit: 1 });
check('resume.wrong_executor_rejected', r.exit === 1 && r.json?.error?.code === 'EXECUTOR_MISMATCH');
r = cli('actual.while_approved_not_resumed', ['actual', '--run', 'run-over-001', '--file', actualFile, '--ledger', LEDGER_REL, '--json'], { expectExit: 1 });
check('actual.not_allowed_while_approved', r.exit === 1 && r.json?.error?.code === 'NOT_IN_PRODUCTION');
r = cli('resume.executor', ['resume', '--run', 'run-over-001', '--executor', 'producer', '--ledger', LEDGER_REL, '--json']);
check('resume.exit_0', r.exit === 0 && r.json?.run?.status === 'resumed' && r.json?.run?.production_allowed === true, `exit=${r.exit} status=${r.json?.run?.status}`);
log.push(`founder approved $6.32 on ${approval?.approval_id} (one-time, bound to ${estOid}); duplicate approval rejected; approved-but-not-resumed run stays production_allowed=false; executor resumed -> status=resumed, production_allowed=true.`);

// ---- actuals after resume: $4.00 vs expected $3.95 -> 1.25% --------------------------
actualFile = writeActuals('run-over-001', [{ item_id: 'hero', amount_usd: 3.80 }, { item_id: 'cover', amount_usd: 0.20 }, { item_id: 'voice', amount_usd: 0 }, { item_id: 'export', amount_usd: 0 }]);
r = cli('actual.run-over-001', ['actual', '--run', 'run-over-001', '--file', actualFile, '--ledger', LEDGER_REL, '--json']);
check('over.actual_variance', r.exit === 0 && near(r.json.variance.actual_usd, 4.0) && near(r.json.variance.expected_usd, 3.95) && near(r.json.variance.variance_pct, 0.0125) && r.json.variance.within_tolerance === true && r.json.variance.within_estimate_range === true && r.json.run.status === 'completed', JSON.stringify(r.json?.variance));
log.push(`actuals $4.00 vs expected $3.95 -> variance 1.25% (within $1.58–$6.32, ≤20%) -> completed. Committed today = $5.77.`);

// =====================================================================================
// 7. Per-day-only overage: per-run OK, day remainder negative -> frozen (day cap)
// =====================================================================================
log.push('\n## 7. Per-day cap only (run-daycap-001): $0.60 ≤ per-run $3.00 but day remaining is -$0.77');
const day = makeJob('run-daycap-001', '主片花絮 · 日上限触发', [
  { id: 'hero', capability: 'video.render', quantity: 3, provider: 'happywan.video', skip_free_reason: '花絮要与主片使用同一付费模型以保持画面风格一致' },
  { id: 'export', capability: 'compose.export', quantity: 15 },
]);
r = cli('estimate.run-daycap-001 (day-cap over-limit)', ['estimate', '--job', day.file, '--ledger', LEDGER_REL, '--date', DATE, '--json'], { expectExit: 3 });
const estD = r.json?.estimate;
check('day.exit_3', r.exit === 3, `exit=${r.exit}`);
check('day.reason_only_day', estD?.verdict === 'over_limit' && estD.reasons.length === 1 && estD.reasons[0] === 'per_day_cap_exceeded', JSON.stringify(estD?.reasons));
check('day.amounts', near(estD.subtotal.min, 0.15) && near(estD.subtotal.max, 0.6) && near(estD.subtotal.expected, 0.375) && near(estD.over_by.per_run_usd, 0) && near(estD.over_by.per_day_usd, 1.37), JSON.stringify({ subtotal: estD?.subtotal, over_by: estD?.over_by }));
check('day.committed_5_77', near(estD.caps.committed_today_usd, 5.77) && near(estD.caps.remaining_day_usd, -0.77), JSON.stringify(estD?.caps));
check('day.frozen_card', r.json.run.status === 'frozen' && r.json.run.operation_card_id === 'BOC-run-daycap-001');
log.push(`estimate ${estD.estimate_id} exit=${r.exit}: $0.15–$0.60; per-run OK, per-day over by $1.37 (committed $5.77, remaining -$0.77) -> frozen, card BOC-run-daycap-001.`);
r = cli('approve.daycap.founder', ['approve', '--run', 'run-daycap-001', '--estimate', estD.estimate_id, '--approver', 'founder', '--executor', 'producer', '--amount', '0.60', '--reason', '花絮为发布附赠物料，一次性批准日上限超出 0.60', '--ledger', LEDGER_REL, '--json']);
check('day.approve', r.exit === 0 && r.json?.run?.status === 'approved' && r.json?.approval?.amount_usd === 0.6);
r = cli('resume.daycap', ['resume', '--run', 'run-daycap-001', '--executor', 'producer', '--ledger', LEDGER_REL, '--json']);
check('day.resume', r.exit === 0 && r.json?.run?.status === 'resumed' && r.json.run.production_allowed === true);
actualFile = writeActuals('run-daycap-001', [{ item_id: 'hero', amount_usd: 0.40 }, { item_id: 'export', amount_usd: 0 }]);
r = cli('actual.run-daycap-001', ['actual', '--run', 'run-daycap-001', '--file', actualFile, '--ledger', LEDGER_REL, '--json']);
check('day.actual_variance', r.exit === 0 && near(r.json.variance.actual_usd, 0.4) && near(r.json.variance.variance_pct, 0.0625) && r.json.variance.within_tolerance === true && r.json.run.status === 'completed', JSON.stringify(r.json?.variance));
log.push(`founder approved $0.60 -> resumed -> actuals $0.40 vs expected $0.375 -> variance 6.25% -> completed.`);

// =====================================================================================
// 8. One-time approval does not lift caps: a following run again needs approval
// =====================================================================================
log.push('\n## 8. Approval is one-time: the next over-limit run freezes again');
const after = makeJob('run-after-001', '批准之后的新增预算单', [
  { id: 'hero', capability: 'video.render', quantity: 20, provider: 'happywan.video', skip_free_reason: '追加的 20 秒镜头仍需付费模型保证连续运镜与主片一致' },
]);
r = cli('estimate.run-after-001 (again over-limit)', ['estimate', '--job', after.file, '--ledger', LEDGER_REL, '--date', DATE, '--json'], { expectExit: 3 });
const estA = r.json?.estimate;
check('after.exit_3_again', r.exit === 3 && estA?.verdict === 'over_limit' && r.json.run.status === 'frozen', `exit=${r.exit}`);
check('after.caps_unchanged', near(estA.caps.per_run_usd, 3) && near(estA.caps.per_day_usd, 5) && near(estA.caps.committed_today_usd, 6.17) && near(estA.caps.remaining_day_usd, -1.17), JSON.stringify(estA?.caps));
log.push(`caps still $3/$5; committed today $6.17 (actuals incl. day-cap-approved run), remaining -$1.17; new run still frozen (approval did not lift caps).`);

// =====================================================================================
// 9. Ledger + variance table
// =====================================================================================
log.push('\n## 9. Ledger: estimate vs actual variance register');
r = cli('ledger.json', ['ledger', '--ledger', LEDGER_REL, '--json']);
const ledgerJson = r.json;
check('ledger.exit_0', r.exit === 0 && ledgerJson?.rows?.length === 6, `rows=${ledgerJson?.rows?.length}`);
const withActual = ledgerJson.rows.filter((row) => row.actual_usd !== null);
check('ledger.four_with_actuals', withActual.length === 5, `with actuals=${withActual.length}`);
check('ledger.all_within_20pct', withActual.every((row) => row.within_tolerance === true && row.variance_pct <= 0.2), JSON.stringify(withActual.map((x) => [x.run_id, x.variance_pct])));
const actualSum = Math.round(withActual.reduce((s, x) => s + x.actual_usd, 0) * 1e6) / 1e6;
check('ledger.actual_sum_6_17', near(actualSum, 6.17), `sum=${actualSum}`);
check('ledger.totals', ledgerJson.totals.completed === 5 && ledgerJson.totals.frozen === 1 && ledgerJson.totals.approved_waiting_resume === 0 && ledgerJson.totals.resumed === 0, JSON.stringify(ledgerJson.totals));
writeJson('variance-ledger.json', ledgerJson);
writeJson('ledger.json', readLedger());
log.push(`ledger rows=${ledgerJson.rows.length}: ${withActual.length} runs with actuals, all within 20%; actual total $${actualSum}; totals=${JSON.stringify(ledgerJson.totals)}.`);
log.push('\n| run | status | estimate range | expected | actual | variance | within 20% |');
log.push('|---|---|---|---|---|---|---|');
for (const row of ledgerJson.rows) {
  log.push(`| ${row.run_id} | ${row.status} | $${row.estimate_min_usd.toFixed(2)}–$${row.estimate_max_usd.toFixed(2)} | $${row.estimate_expected_usd.toFixed(2)} | ${row.actual_usd === null ? '—' : `$${row.actual_usd.toFixed(2)}`} | ${row.variance_pct === null ? '—' : `${(row.variance_pct * 100).toFixed(2)}%`} | ${row.within_tolerance === null ? '—' : row.within_tolerance ? 'yes' : 'NO'} |`);
}

r = cli('ledger.text', ['ledger', '--ledger', LEDGER_REL]);
check('ledger.text_ok', r.exit === 0 && r.stdout.includes('run-over-001') && r.stdout.includes('completed'));
writeText('ledger-table.txt', r.stdout);

// =====================================================================================
// 10. Summary + artifacts
// =====================================================================================
const totalElapsed = Math.round((performance.now() - tDrill) * 100) / 100;
const passed = checks.filter((c) => c.ok).length;
const failed = checks.filter((c) => !c.ok);
const ok = failed.length === 0;
const result = {
  schema: 'armywan.budget-drill-result.v1',
  ok,
  generated_at: new Date().toISOString(),
  policy: { id: policyRun.json.id, version: policyRun.json.version, caps: policyRun.json.caps, routing: policyRun.json.routing },
  ledger_dir: REPO_REL(path.join(OUT, 'ledger')),
  checks_total: checks.length,
  checks_passed: passed,
  checks_failed: failed.length,
  checks,
  denials,
  timeline,
  total_elapsed_ms: totalElapsed,
  totals: ledgerJson.totals,
  variance_rows: ledgerJson.rows,
  artifacts: {
    policy: 'budget-policy.json', providers: 'provider-registry.json', commands: 'cli-commands.json', ledger: 'ledger.json',
    ledger_table: 'ledger-table.txt', variance_ledger: 'variance-ledger.json', operation_card: 'operation-card.json',
    drill_result: 'drill-result.json', drill_log: 'drill.log', timing: 'timing.json',
  },
};
writeJson('drill-result.json', result);
writeJson('cli-commands.json', { schema: 'armywan.budget-cli-commands.v1', root: ROOT, generated_at: result.generated_at, total_elapsed_ms: totalElapsed, commands });
writeJson('timing.json', {
  schema: 'armywan.timing.v1', task: 'RQ-306 budget drill', generated_at: result.generated_at,
  total_elapsed_ms: totalElapsed, cli_calls: timeline.length, cli_elapsed_ms_sum: Math.round(timeline.reduce((s, t) => s + t.elapsed_ms, 0) * 100) / 100, steps: timeline,
});

log.unshift('RQ-306 budget drill — Ink Press forced over-limit → frozen → founder approval → resume → ledger');
log.unshift(`Date ${DATE} · ledger ${LEDGER_REL} · ${checks.length} checks: ${passed} passed, ${failed.length} failed · elapsed ${totalElapsed} ms`);
if (!ok) log.push('\nFAILED CHECKS:\n' + failed.map((c) => `- ${c.id}: ${c.detail}`).join('\n'));
log.push(`\nRESULT: ${ok ? 'PASS' : 'FAIL'} — ${passed}/${checks.length} checks`);
const logText = `${log.join('\n')}\n`;
writeText('drill.log', logText);
writeText('drill-result.txt', logText);

if (ok) {
  console.log(`BUDGET DRILL PASS — ${passed}/${checks.length} checks, ${commands.length} real CLI calls, elapsed ${totalElapsed} ms`);
  console.log(`artifacts: ${REPO_REL(OUT)} (drill-result.json, operation-card.json, variance-ledger.json, ledger.json, ledger-table.txt, cli-commands.json, timing.json)`);
} else {
  console.error(`BUDGET DRILL FAIL — ${failed.length}/${checks.length} checks failed`);
  for (const f of failed) console.error(`  - ${f.id}: ${f.detail}`);
}
process.exitCode = ok ? 0 : 1;
