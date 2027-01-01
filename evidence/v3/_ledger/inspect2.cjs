const fs = require('fs');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const p311 = read('evidence/v3/rq-311/portal-drill.json');
console.log('311', JSON.stringify({ verdict: p311.verdict, elapsed_ms: p311.elapsed_ms, budget_ms: p311.budget_ms, within_budget: p311.within_budget, v2_elapsed_ms: p311.v2_elapsed_ms, checks: p311.checks.length, negatives: p311.negatives }));
console.log('311 draft ids', Object.keys(p311.draft || {}).slice(0, 15), 'work_order', Object.keys(p311.work_order || {}).slice(0, 10));
for (const [name, p] of [['305 timing', 'evidence/v3/rq-305/timing.json'], ['306 timing', 'evidence/v3/rq-306/timing.json'], ['306 drill', 'evidence/v3/rq-306/drill-result.json'], ['312 timing', 'evidence/v3/rq-312/timing.json'], ['303 recovery', 'evidence/v3/rq-303/recovery/recovery-report.json'], ['309 evidence', 'evidence/v3/rq-309/evidence.json']]) {
  try { const j = read(p); console.log('==', name, Object.keys(j)); console.log(JSON.stringify(j).slice(0, 1300)); } catch (e) { console.log('ERR', name, e.message); }
}
const w = read('evidence/v3/rq-310/drill-report.json');
console.log('310 gaps', w.trial_summary.map(t => [t.role, t.aggregates.cost_estimate_vs_actual_gap_ratio, t.aggregates.per_order_cost_estimate_usd, t.aggregates.per_order_cost_actual_usd]));
console.log('310 checks', w.checks.length, w.checks.map(c => c.name || c.id || '').join('|'));
console.log('310 elapsed', w.elapsed_ms, w.status, w.sample_count_per_role, w.total_trial_records);
for (const f of ['evidence/v3/rq-311/tests.log', 'evidence/v3/rq-312/tests.log', 'evidence/v3/rq-309/tests.log', 'evidence/v3/rq-310/tests.log']) {
  try { const t = fs.readFileSync(f, 'utf8').trim().split(/\r?\n/); console.log('==', f, 'lines', t.length, '|', t.slice(0, 4).join(' // ').slice(0, 300), '...', t.slice(-8).join(' // ').slice(0, 300)); } catch (e) { console.log('ERR', f, e.message); }
}
