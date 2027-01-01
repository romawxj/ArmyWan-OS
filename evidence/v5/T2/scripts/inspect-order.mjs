import fs from 'node:fs';
const p = process.argv[2] || 'evidence/v5/T2/portal/order-after-approval.json';
const j = JSON.parse(fs.readFileSync(p, 'utf8'));
const o = j.order ?? j;
for (const k of ['id', 'created_at', 'updated_at', 'status', 'source', 'title', 'task_family', 'task_family_label', 'current_version']) console.log(k, '=', o[k]);
console.log('timing =', JSON.stringify(o.timing));
console.log('plan.approved_at =', o.plan?.approved_at, 'by', o.plan?.approved_by);
console.log('budget.approval =', JSON.stringify(o.budget?.approval));
console.log('steps =', JSON.stringify((o.plan?.steps ?? []).map((s) => ({
  id: s.id, title: s.title, outputs: s.outputs, owner: s.owner_preset, owner_name: s.owner_name,
  owner_model: s.owner_model, on_duty: s.on_duty_now, needs_wake: s.needs_wake, state: s.state,
})), null, 1));
console.log('blockers =', JSON.stringify((o.blockers ?? []).map((b) => ({ id: b.id, type: b.type, what: b.what, resolved: b.resolved, preset_id: b.preset_id }))));
console.log('artifacts =', (o.artifacts ?? []).length);
for (const a of o.artifacts ?? []) console.log(`  ${a.id} | ${a.step_id} | ${a.title} | ${a.file_name} | ${a.size_bytes} | ${a.sha256.slice(0, 12)}`);
console.log('activity:');
for (const a of o.activity ?? []) console.log(`  ${a.at} | ${a.type} | ${a.actor ?? ''} | ${a.text}`);
console.log('display =', JSON.stringify(o.display ?? {}));
