// T2 · create the real v5 order via the portal HTTP API.
// Reads the exact request body from evidence/v5/T2/portal/create-request.json,
// takes the CSRF token from GET /api/v5/state, POSTs to /api/v5/orders and
// records the raw response + status for the dual-entry proof.
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4318';
const ROOT = 'E:/ArmyWan';
const DIR = path.join(ROOT, 'evidence/v5/T2/portal');
// Windows PowerShell 5.1 `Set-Content -Encoding UTF8` writes a BOM, which
// JSON.parse (and the portal) rejects. Normalise to BOM-free UTF-8.
const body = fs.readFileSync(path.join(DIR, 'create-request.json'), 'utf8').replace(/^\uFEFF/, '');
JSON.parse(body);
fs.writeFileSync(path.join(DIR, 'create-request.json'), body, 'utf8');

const stateRes = await fetch(`${BASE}/api/v5/state`);
const state = await stateRes.json();
if (!stateRes.ok || !state.csrfToken) throw new Error(`state failed: ${stateRes.status}`);

const res = await fetch(`${BASE}/api/v5/orders`, {
  method: 'POST',
  headers: {
    Origin: BASE,
    'X-Armywan-CSRF': state.csrfToken,
    'Content-Type': 'application/json',
  },
  body,
});
const text = await res.text();
fs.writeFileSync(path.join(DIR, 'create-response.json'), text, 'utf8');
const meta = {
  captured_at: new Date().toISOString(),
  method: 'POST',
  url: `${BASE}/api/v5/orders`,
  http_status: res.status,
  request_file: 'create-request.json',
  response_file: 'create-response.json',
};
fs.writeFileSync(path.join(DIR, 'create-http.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
console.log(`HTTP ${res.status}`);
let j;
try { j = JSON.parse(text); } catch { console.log(text.slice(0, 2000)); process.exit(1); }
if (!res.ok) { console.log(JSON.stringify(j).slice(0, 2000)); process.exit(1); }
const order = j.order ?? j;
const id = order.id ?? order.order_id;
fs.writeFileSync(path.join(DIR, 'order-id.txt'), id, 'utf8');
console.log('order.id =', id);
console.log('source =', order.source, '| status =', order.status, '| created_at =', order.created_at);
console.log('task_family =', order.task_family, order.task_family_label, '| title =', order.title);
console.log('wake_needed =', JSON.stringify(order.wake_needed));
console.log('views =', JSON.stringify(j.views));
console.log('approvals =', JSON.stringify(order.approvals));
console.log('budget =', JSON.stringify(order.budget));
for (const s of order.plan?.steps ?? []) {
  console.log(`STEP ${s.id} | ${s.title} | owner=${s.owner_preset} (${s.owner_name ?? ''}) | state=${s.state} | needs_wake=${s.needs_wake} | deliverable_ids=${(s.deliverable_ids ?? []).join(',')}`);
}
