// RQ-306 CLI: tools/estimate-cost.mjs -> runCli(argv).
// Exit codes: 0 ok / within limit, 3 estimate over limit (frozen, awaiting approval), 1 any error.

import fs from 'node:fs';
import path from 'node:path';
import { BudgetError, loadBudgetPolicy, policySummary } from './policy.mjs';
import { buildEstimate, localDateOf } from './estimate.mjs';
import {
  approveRun, ledgerRows, ledgerTotals, loadLedger, recordActuals, recordEstimate, resumeRun,
} from './ledger.mjs';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_FROZEN = 3;

export const HELP = `estimate-cost — ArmyWan-OS v3 budget gate (RQ-306)

Usage (run from repo root):
  node tools/estimate-cost.mjs <command> [options]

Commands:
  policy                              Show caps, routing rules and the provider registry
  providers [--json]                  List providers with unit + cost range (free channels flagged)
  estimate --job <job.json>           Pre-render estimate. Within caps -> authorized (exit 0);
                                      over caps -> FROZEN + operation card (exit 3, no paid call)
  approve --run <id> --estimate <be-id> --approver founder --executor <who>
          --amount <usd> --reason "<why>"   Founder approves one frozen run (approver != executor)
  resume --run <id> [--executor <who>]      Executor resumes a founder-approved run
  actual --run <id> --file <actuals.json> [--recorded-by <who>]   Record post-render actuals + variance
  ledger [--json]                     Estimate-vs-actual ledger table and totals
  show --run <id> [--json]            Show one run (status, estimate, approval, card, actuals, variance)
  help

Global options:
  --ledger <dir>     Ledger directory (default: var/budget under cwd)
  --policy <file>    Budget policy file (default: policies/budget-policy.yaml under cwd)
  --json             Machine-readable output
  --date <YYYY-MM-DD>  Override "today" for estimate (default: local date)

A job is JSON: { "run_id": "run-paid-001", "title": "...", "requester": "producer",
  "items": [ { "id": "hero", "capability": "video.render", "quantity": 6,
               "provider": "happywan.video", "skip_free_reason": "本地渲染没有该镜头 3D 转场能力" } ] }
Providers: paid ones need skip_free_reason (>= policy minimum) because a local free channel exists.
`;

function parseArgs(argv) {
  const opts = {};
  const positional = [];
  const takesValue = new Set([
    'job', 'ledger', 'policy', 'date', 'run', 'estimate', 'approver', 'executor', 'amount', 'reason',
    'file', 'recorded-by', 'out',
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=');
      const key = eq >= 0 ? tok.slice(2, eq) : tok.slice(2);
      if (eq >= 0) { opts[key] = tok.slice(eq + 1); continue; }
      const next = argv[i + 1];
      if (takesValue.has(key)) {
        if (next === undefined || next.startsWith('--')) throw new BudgetError('MISSING_ARGUMENT', `--${key} needs a value`);
        opts[key] = next; i += 1;
      } else {
        opts[key] = next !== undefined && !next.startsWith('--') && !['estimate', 'approve', 'resume', 'actual', 'ledger', 'show', 'policy', 'providers', 'help'].includes(next) ? (i += 1, next) : true;
      }
    } else {
      positional.push(tok);
    }
  }
  return { command: positional[0] ?? 'help', args: positional.slice(1), opts };
}

const $ = (n) => `$${Number(n).toFixed(2)}`;
const usd = (n) => `$${Number(n).toFixed(4)}`;

function printPolicy(policy, out) {
  out(`Budget policy ${policy.id}@${policy.version}  (${policy._source ?? 'in-memory'})`);
  out(`  caps: per-run ${$(policy.caps.per_run_usd)}  |  per-day ${$(policy.caps.per_day_usd)}  (comparison: ${policy.caps.comparison})`);
  out(`  routing: ${policy.routing.strategy}; free default=${policy.routing.prefer_free_by_default}; skip_free_reason required=${policy.routing.skip_free_reason_required} (>=${policy.routing.skip_free_reason_min_chars} chars)`);
  out(`  approval: role=${policy.approval.approver_role}; approver!=executor=${policy.approval.approver_must_differ_from_executor}; one_time=${policy.approval.one_time}; scope=${policy.approval.scope}`);
  out('  capabilities -> free default / paid options:');
  for (const [name, cap] of Object.entries(policy.capabilities)) {
    out(`    ${name.padEnd(16)} free: ${cap.free_channels.join(', ')}${cap.paid_providers.length ? `  | paid: ${cap.paid_providers.join(', ')}` : '  | paid: (none)'}`);
  }
  out('  providers:');
  for (const [name, p] of Object.entries(policy.providers)) {
    out(`    ${name.padEnd(16)} ${p.kind.padEnd(4)} ${p.unit.padEnd(7)} ${usd(p.cost_range_usd.min)}–${usd(p.cost_range_usd.max)}  ${p.pricing_status}${p.kind === 'free' ? '  [local free channel]' : ''}`);
  }
}

function printEstimate(estimate, run, out) {
  out(`ESTIMATE ${estimate.estimate_id}  run=${estimate.run_id}  date=${estimate.date}  requester=${estimate.requester}`);
  out(`  "${estimate.title}"`);
  out('  items:');
  for (const it of estimate.items) {
    out(`    ${it.item_id.padEnd(12)} ${it.provider.padEnd(15)} ${it.provider_kind.padEnd(4)} ${String(it.quantity).padStart(5)} ${it.unit.padEnd(7)} ${usd(it.estimated_usd.min)}–${usd(it.estimated_usd.max)} (expected ${usd(it.estimated_usd.expected)})${it.skip_free.skipped ? `  [skip free: ${it.skip_free.reason}]` : it.provider_kind === 'free' ? '  [local free]' : ''}`);
  }
  out(`  subtotal: ${usd(estimate.subtotal.min)}–${usd(estimate.subtotal.max)} (expected ${usd(estimate.subtotal.expected)})`);
  out(`  caps: per-run ${$(estimate.caps.per_run_usd)}; per-day ${$(estimate.caps.per_day_usd)}; committed today ${$(estimate.caps.committed_today_usd)}; remaining today ${$(estimate.caps.remaining_day_usd)}`);
  if (estimate.verdict === 'within_limit') {
    out(`  verdict: WITHIN LIMIT — ${run?.status ?? 'authorized'} (production_allowed=${run?.production_allowed ?? true})`);
    return;
  }
  out(`  verdict: OVER LIMIT — FROZEN, awaiting founder approval (production_allowed=false; no paid call was made)`);
  for (const r of estimate.reasons) out(`    trigger: ${r}` + (r === 'per_run_cap_exceeded' ? ` (over by ${$(estimate.over_by.per_run_usd)})` : ` (over remaining day by ${$(estimate.over_by.per_day_usd)})`));
  const card = run?.operation_card;
  if (card) {
    out('');
    out(`  ┌─ OPERATION CARD ${card.card_id}  [${card.status}] ─`);
    out(`  │ ${card.title}`);
    for (const line of wrap(card.what_happened, 100)) out(`  │ ${line}`);
    out('  │ Why frozen:');
    for (const w of card.why_frozen) out(`  │   - ${w}`);
    out(`  │ Approver: ${card.approver_role} (must differ from executor ${card.executor})  |  approval needed >= ${$(card.amounts.approval_amount_required_usd)}`);
    out('  │ Options:');
    for (const o of card.options) {
      out(`  │   [${o.id}] ${o.label}`);
      if (o.command) out(`  │       ${o.command}`);
    }
    out(`  │ ${card.decision_needed}`);
    out('  └─ ledger: budget-ledger.json (this run is recorded as frozen)');
  }
}

function wrap(text, width) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + w).length > width) { if (cur) lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

function resolveContext(opts, cwd) {
  const policyPath = opts.policy ? path.resolve(cwd, opts.policy) : path.join(cwd, 'policies', 'budget-policy.yaml');
  const policy = loadBudgetPolicy({ policyPath });
  const ledgerDir = opts.ledger ? path.resolve(cwd, opts.ledger) : path.join(cwd, 'var', 'budget');
  return { policy, policyPath, ledgerDir };
}

function readJsonFile(file, label) {
  let abs = path.resolve(process.cwd(), file);
  if (!fs.existsSync(abs)) throw new BudgetError('FILE_NOT_FOUND', `${label} file not found: ${abs}`);
  try {
    return { abs, value: JSON.parse(fs.readFileSync(abs, 'utf8')) };
  } catch (err) {
    throw new BudgetError('FILE_UNPARSEABLE', `${label} file ${abs} is not valid JSON: ${err.message}`);
  }
}

/**
 * Run the CLI.
 * @param {string[]} argv arguments after the script name
 * @param {{cwd?: string, stdout?: (s:string)=>void, stderr?: (s:string)=>void, now?: Date|string}} [io]
 * @returns {number} exit code
 */
export function runCli(argv, io = {}) {
  const cwd = io.cwd ?? process.cwd();
  const out = io.stdout ?? ((s) => process.stdout.write(`${s}\n`));
  const err = io.stderr ?? ((s) => process.stderr.write(`${s}\n`));
  const now = io.now ?? new Date();
  let parsed;
  let json = false;
  try {
    parsed = parseArgs(argv);
    const { command, opts } = parsed;
    json = Boolean(opts.json);
    if (command === 'help' || opts.help) { out(HELP); return EXIT_OK; }

    if (command === 'policy') {
      const { policy } = resolveContext(opts, cwd);
      if (json) out(JSON.stringify(policySummary(policy), null, 2)); else printPolicy(policy, out);
      return EXIT_OK;
    }
    if (command === 'providers') {
      const { policy } = resolveContext(opts, cwd);
      if (json) out(JSON.stringify(policy.providers, null, 2));
      else out(Object.entries(policy.providers).map(([n, p]) => `${n.padEnd(16)} ${p.kind.padEnd(4)} ${p.unit.padEnd(7)} ${usd(p.cost_range_usd.min)}–${usd(p.cost_range_usd.max)}  ${p.pricing_status}  ${p.basis}`).join('\n'));
      return EXIT_OK;
    }
    if (command === 'estimate') {
      if (!opts.job) throw new BudgetError('MISSING_ARGUMENT', 'estimate needs --job <job.json>');
      const { policy, ledgerDir } = resolveContext(opts, cwd);
      const { abs, value: job } = readJsonFile(opts.job, 'job');
      const state = loadLedger(ledgerDir, policy);
      const estimate = buildEstimate(policy, job, { state, now, date: opts.date });
      const { run } = recordEstimate(ledgerDir, policy, estimate, { now, ledgerDirHint: opts.ledger ?? null });
      if (json) out(JSON.stringify({ ok: true, exit_code: run.status === 'frozen' ? EXIT_FROZEN : EXIT_OK, estimate, run: runSummary(run), ledger: ledgerDir }, null, 2));
      else {
        out(`job: ${abs}`);
        printEstimate(estimate, run, out);
        out(`ledger: ${ledgerDir}`);
      }
      return run.status === 'frozen' ? EXIT_FROZEN : EXIT_OK;
    }
    if (command === 'approve') {
      const { policy, ledgerDir } = resolveContext(opts, cwd);
      const missing = ['run', 'estimate', 'approver', 'amount', 'reason'].filter((k) => opts[k] === undefined || opts[k] === true);
      if (missing.length) throw new BudgetError('MISSING_ARGUMENT', `approve needs --${missing.join(', --')}`);
      const { run, approval } = approveRun(ledgerDir, policy, {
        runId: opts.run, estimateId: opts.estimate, approver: opts.approver, executor: opts.executor, amount: opts.amount, reason: opts.reason,
      }, { now });
      if (json) out(JSON.stringify({ ok: true, approval, run: runSummary(run) }, null, 2));
      else {
        out(`APPROVED ${approval.approval_id}: run ${approval.run_id} (estimate ${approval.estimate_id})`);
        out(`  approver=${approval.approver} (${approval.approver_role})  executor=${approval.executor}  amount=${$(approval.amount_usd)} (>= worst-case ${$(approval.required_min_usd)})`);
        out(`  reason: ${approval.reason}`);
        out(`  status: ${run.status} — approval is one-time and bound to this estimate; it does NOT lift the global caps.`);
        out(`  next: node tools/estimate-cost.mjs resume --run ${approval.run_id} --executor ${approval.executor}${opts.ledger ? ` --ledger "${opts.ledger}"` : ''}`);
      }
      return EXIT_OK;
    }
    if (command === 'resume') {
      const { policy, ledgerDir } = resolveContext(opts, cwd);
      if (!opts.run) throw new BudgetError('MISSING_ARGUMENT', 'resume needs --run <id>');
      const { run } = resumeRun(ledgerDir, policy, { runId: opts.run, executor: opts.executor }, { now });
      if (json) out(JSON.stringify({ ok: true, run: runSummary(run) }, null, 2));
      else {
        out(`RESUMED run ${run.run_id}: ${run.status}, production_allowed=${run.production_allowed}`);
        out(`  founder approval ${run.approval.approval_id} by ${run.approval.approver} (${$(run.approval.amount_usd)}); resumed by executor ${run.requester}`);
      }
      return EXIT_OK;
    }
    if (command === 'actual') {
      const { policy, ledgerDir } = resolveContext(opts, cwd);
      if (!opts.run || !opts.file) throw new BudgetError('MISSING_ARGUMENT', 'actual needs --run <id> --file <actuals.json>');
      const { value } = readJsonFile(opts.file, 'actuals');
      const items = Array.isArray(value) ? value : value.items;
      const { run, variance } = recordActuals(ledgerDir, policy, { runId: opts.run, items, recordedBy: opts['recorded-by'] ?? value.recorded_by ?? null }, { now });
      if (json) out(JSON.stringify({ ok: true, variance, run: runSummary(run) }, null, 2));
      else {
        out(`ACTUALS recorded for run ${run.run_id}: ${run.status}`);
        out(`  estimated expected ${$(variance.expected_usd)} (range ${$(run.estimate.subtotal.min)}–${$(run.estimate.subtotal.max)})  |  actual ${$(variance.actual_usd)}  |  variance ${variance.variance_usd >= 0 ? '+' : ''}${$(variance.variance_usd)} (${variance.variance_pct === null ? 'n/a' : `${(variance.variance_pct * 100).toFixed(2)}%`}) vs tolerance ${(variance.tolerance_pct * 100).toFixed(0)}% -> ${variance.within_tolerance ? 'within tolerance' : 'OUT OF TOLERANCE (variance_review)'}`);
        out(`  within estimate range: ${variance.within_estimate_range}  |  within upper bound: ${variance.within_upper_bound}${variance.over_upper_bound_usd ? ` (over by ${$(variance.over_upper_bound_usd)})` : ''}`);
      }
      return EXIT_OK;
    }
    if (command === 'ledger') {
      const { policy, ledgerDir } = resolveContext(opts, cwd);
      const state = loadLedger(ledgerDir, policy);
      if (json) { out(JSON.stringify({ ledger: ledgerDir, policy: state.policy, caps: state.caps, variance_tolerance: state.variance_tolerance, totals: ledgerTotals(state), rows: ledgerRows(state), approvals: state.approvals }, null, 2)); return EXIT_OK; }
      const rows = ledgerRows(state);
      const totals = ledgerTotals(state);
      out(`Budget ledger ${ledgerDir}  policy=${state.policy.id}@${state.policy.version}  caps=${$(state.caps.per_run_usd)}/run, ${$(state.caps.per_day_usd)}/day  variance tolerance=${(state.variance_tolerance * 100).toFixed(0)}%`);
      out('run_id              date        status            estimate range (expected)        actual     variance   verdict');
      for (const r of rows) {
        const est = `${usd(r.estimate_min_usd)}–${usd(r.estimate_max_usd)} (${usd(r.estimate_expected_usd)})`;
        const act = r.actual_usd === null ? '—' : usd(r.actual_usd);
        const v = r.variance_pct === null || r.variance_pct === undefined ? '—' : `${(r.variance_pct * 100).toFixed(2)}%`;
        const verdict = r.within_tolerance === null ? '—' : r.within_tolerance ? 'within' : 'REVIEW';
        out(`${r.run_id.padEnd(20)}${r.date}  ${r.status.padEnd(18)}${est.padEnd(33)}${act.padEnd(12)}${v.padEnd(11)}${verdict}`);
      }
      out(`totals: runs=${totals.runs} frozen=${totals.frozen} approved_waiting_resume=${totals.approved_waiting_resume} resumed=${totals.resumed} completed=${totals.completed} variance_review=${totals.variance_review} actual_total=${$(totals.actual_total_usd)} outstanding_reserved=${$(totals.outstanding_reserved_usd)}`);
      return EXIT_OK;
    }
    if (command === 'show') {
      const { policy, ledgerDir } = resolveContext(opts, cwd);
      if (!opts.run) throw new BudgetError('MISSING_ARGUMENT', 'show needs --run <id>');
      const state = loadLedger(ledgerDir, policy);
      const run = state.runs[opts.run];
      if (!run) throw new BudgetError('RUN_NOT_FOUND', `run "${opts.run}" is not in the budget ledger`, { run_id: opts.run });
      if (json) { out(JSON.stringify(run, null, 2)); return EXIT_OK; }
      out(JSON.stringify(run, null, 2));
      return EXIT_OK;
    }
    throw new BudgetError('UNKNOWN_COMMAND', `unknown command "${command}" (try: node tools/estimate-cost.mjs help)`);
  } catch (e) {
    const be = e instanceof BudgetError ? e : null;
    if (json) {
      out(JSON.stringify({ ok: false, error: { code: be?.code ?? 'INTERNAL_ERROR', message: e.message, details: be?.details ?? null } }, null, 2));
    } else {
      err(`ERROR ${be?.code ?? 'INTERNAL_ERROR'}: ${e.message}`);
      if (be?.details) err(`  details: ${JSON.stringify(be.details)}`);
    }
    return EXIT_ERROR;
  }
}

export function runSummary(run) {
  return {
    run_id: run.run_id, status: run.status, production_allowed: run.production_allowed, estimate_id: run.estimate_id,
    verdict: run.estimate.verdict, subtotal: run.estimate.subtotal, approval: run.approval, actual_usd: run.actuals?.total_usd ?? null,
    variance: run.variance, resumed_at: run.resumed_at, operation_card_id: run.operation_card?.card_id ?? null,
  };
}

/** Convenience wrapper for tests: returns captured output and exit code. */
export function runCliCapture(argv, io = {}) {
  const stdout = [];
  const stderr = [];
  const code = runCli(argv, { ...io, stdout: (s) => stdout.push(s), stderr: (s) => stderr.push(s) });
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}
