// Final readback after batch2: capture the live order from both entries into evidence/v5/T2/portal/.
import fs from 'node:fs';
const ROOT = 'E:/ArmyWan';
process.chdir(ROOT);
const BASE = 'http://127.0.0.1:4318';
const orderId = fs.readFileSync('evidence/v5/T2/portal/order-id.txt', 'utf8').trim();
const t1 = new Date().toISOString();
const pr = await fetch(`${BASE}/api/v5/orders/${orderId}`);
const ptxt = await pr.text();
const pj = JSON.parse(ptxt);
const t2 = new Date().toISOString();
const sr = await fetch(`${BASE}/api/v5/steward/state`);
const stxt = await sr.text();
const sj = JSON.parse(stxt);
const list = sj.steward?.orders || sj.orders || [];
const s = list.find((x) => (x.id || x.order_id) === orderId);
if (pr.status !== 200 || sr.status !== 200 || !pj.order || !s) { console.error('final readback failed', pr.status, sr.status, !!pj.order, !!s); process.exit(1); }
fs.writeFileSync('evidence/v5/T2/portal/order-final-state.json', JSON.stringify(pj, null, 2) + '\n');
fs.writeFileSync('evidence/v5/T2/portal/steward-state-final.json', JSON.stringify(sj, null, 2) + '\n');
const po = pj.order;
const final = {
  schema: 'armywan.v5.t2.final-readback.v1',
  captured_at: t2,
  order_id: orderId,
  portal_http: pr.status,
  steward_http: sr.status,
  portal: { status: po.status, current_version: po.current_version, artifacts_count: (po.artifacts || []).length, updated_at: po.updated_at, delivered_at: po.timings?.delivered_at || po.timing?.first_delivery_at || null, budget_status: po.budget?.status || null, budget_actual: po.budget?.actual || null },
  steward: { status: s.status, current_version: s.current_version, artifacts_count: (s.artifacts || []).length, updated_at: s.updated_at },
  same_order_id: (s.id || s.order_id) === orderId,
  artifact_ids: (po.artifacts || []).map((a) => a.id).slice(-12),
  files: ['evidence/v5/T2/portal/order-final-state.json', 'evidence/v5/T2/portal/steward-state-final.json'],
  note: 'batch2 后最终读回（真实 GET 200）。artifacts = batch1 15 + batch2 10 = 25。创始人验收仍 PENDING；未调用 accept。'
};
fs.writeFileSync('evidence/v5/T2/portal/final-readback.json', JSON.stringify(final, null, 2) + '\n');
console.log(JSON.stringify(final, null, 2));
