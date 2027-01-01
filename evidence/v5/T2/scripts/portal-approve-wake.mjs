// T2 · founder-side portal actions for the evidence order (demo operator = v5-t2-social).
// 1) POST approve-plan {allow_unpriced:true, note}  → status awaiting_wake (dc-04-02 sleeping)
// 2) POST legion/presets/<id>/wake {confirmed:true, ...} → order resumes in_progress
// Every request/response is archived under evidence/v5/T2/portal/ for audit.
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'http://127.0.0.1:4318';
const ROOT = 'E:/ArmyWan';
const DIR = path.join(ROOT, 'evidence/v5/T2/portal');
const id = fs.readFileSync(path.join(DIR, 'order-id.txt'), 'utf8').trim();

const stateRes = await fetch(`${BASE}/api/v5/state`);
const state = await stateRes.json();
const headers = { Origin: BASE, 'X-Armywan-CSRF': state.csrfToken, 'Content-Type': 'application/json' };
const log = [];

async function post(url, body, label) {
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  fs.writeFileSync(path.join(DIR, `${label}-response.json`), text, 'utf8');
  fs.writeFileSync(path.join(DIR, `${label}-request.json`), JSON.stringify(body, null, 2) + '\n', 'utf8');
  log.push({ at: new Date().toISOString(), label, method: 'POST', url, body, http_status: r.status });
  console.log(`[${label}] HTTP ${r.status}`);
  if (!r.ok) { console.log(text.slice(0, 2000)); return null; }
  return j;
}

const approvalBody = {
  allow_unpriced: true,
  note: 'T2 证据单（演示）：由 v5-t2-social 经门户 API 代行「批准计划与预算」，允许 s2/s3 两个未定价步骤在单笔上限 ¥20 内实报；不是创始人验收，founder acceptance 仍 PENDING。',
};
const approved = await post(`${BASE}/api/v5/orders/${id}/approve-plan`, approvalBody, 'approve-plan');
if (!approved) process.exit(1);
let order = approved.order;
console.log('after approve: status =', order.status, '| wake_needed =', JSON.stringify(order.wake_needed));
console.log('steps:', (order.plan?.steps ?? []).map(s => `${s.id}:${s.state}`).join(' '));

const wakeNeeded = order.wake_needed ?? [];
for (const w of wakeNeeded) {
  const wakeBody = {
    confirmed: true,
    reason: 'T2 证据单 s3「视觉与版式制作」负责岗位 dc-04-02 当前休眠；由 v5-t2-social 代行演示确认唤醒（非验收）。',
    orderId: id,
    order_id: id,
  };
  const woken = await post(`${BASE}/api/v5/legion/presets/${encodeURIComponent(w.preset_id)}/wake`, wakeBody, `wake-${w.preset_id}`);
  if (woken) console.log('woke', w.preset_id, '| ledger:', woken.result?.ledger?.ledger_id, '| resumed:', JSON.stringify(woken.result?.resumed_orders));
}

const finalRes = await fetch(`${BASE}/api/v5/orders/${id}`);
const finalText = await finalRes.text();
fs.writeFileSync(path.join(DIR, 'order-after-approval.json'), finalText, 'utf8');
log.push({ at: new Date().toISOString(), label: 'get-order-after-approval', method: 'GET', url: `${BASE}/api/v5/orders/${id}`, http_status: finalRes.status });
const final = JSON.parse(finalText);
order = final.order;
console.log('final status =', order.status, '| blockers:', JSON.stringify((order.blockers ?? []).filter(b => !b.resolved)));
console.log('steps:', (order.plan?.steps ?? []).map(s => `${s.id}:${s.state}:${s.owner_preset}`).join(' '));
console.log('artifacts:', (order.artifacts ?? []).length, '| current_version:', order.current_version);
fs.writeFileSync(path.join(DIR, 'portal-actions-log.json'), JSON.stringify({ order_id: id, operator_disclosure: 'Portal create/approve/wake calls executed by v5-t2-social for the T2 evidence order; not a founder acceptance signature.', actions: log }, null, 2) + '\n', 'utf8');
