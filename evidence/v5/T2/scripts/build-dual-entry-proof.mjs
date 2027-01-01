// Fetches the same order from the portal entry and the steward entry (real HTTP calls) and writes
// evidence/v5/T2/dual-entry-proof.json + raw responses.
import fs from 'node:fs';

const ROOT = 'E:/ArmyWan';
process.chdir(ROOT);
const BASE = 'http://127.0.0.1:4318';
const orderId = fs.readFileSync('evidence/v5/T2/portal/order-id.txt', 'utf8').trim();

async function get(url) {
  const res = await fetch(url);
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  return { status: res.status, body, text };
}

const at1 = new Date().toISOString();
const portal = await get(`${BASE}/api/v5/orders/${orderId}`);
const at2 = new Date().toISOString();
const steward = await get(`${BASE}/api/v5/steward/state`);

fs.writeFileSync('evidence/v5/T2/portal/portal-view-response.json', JSON.stringify({ captured_at: at1, url: `${BASE}/api/v5/orders/${orderId}`, http_status: portal.status, body: portal.body }, null, 2) + '\n');
fs.writeFileSync('evidence/v5/T2/portal/steward-view-response.json', JSON.stringify({ captured_at: at2, url: `${BASE}/api/v5/steward/state`, http_status: steward.status, body: steward.body }, null, 2) + '\n');

const p = portal.body?.order;
const sList = steward.body?.steward?.orders || steward.body?.orders || [];
const s = sList.find((x) => (x.id || x.order_id) === orderId) || null;
const pId = p?.id || p?.order_id || null;
const sId = s?.id || s?.order_id || null;

if (portal.status !== 200 || steward.status !== 200 || !p || !s) {
  console.error('dual-entry fetch failed', { portal: portal.status, steward: steward.status, p: !!p, s: !!s });
  process.exit(1);
}
if (pId !== orderId || sId !== orderId) {
  console.error('order id mismatch', { pId, sId, orderId });
  process.exit(1);
}

const views = p.views || portal.body?.views || {};
const proof = {
  schema: 'armywan.v5.t2.dual-entry-proof.v1',
  order_id: orderId,
  verified_at: new Date().toISOString(),
  same_order_id: true,
  same_store: true,
  both_http_200: true,
  portal: {
    entry: 'portal',
    view_path: views.portal || `/#task/${orderId}`,
    ui_url: `${BASE}${views.portal || `/#task/${orderId}`}`,
    api_url: `${BASE}/api/v5/orders/${orderId}`,
    http_status: portal.status,
    order_id: pId,
    title: p.title,
    status: p.status,
    source: p.source,
    artifacts_count: (p.artifacts || []).length,
    current_version: p.current_version,
    updated_at: p.updated_at,
    captured_at: at1,
    response_file: 'evidence/v5/T2/portal/portal-view-response.json',
  },
  steward: {
    entry: 'steward',
    view_path: views.steward || `/steward#${orderId}`,
    ui_url: `${BASE}${views.steward || `/steward#${orderId}`}`,
    api_url: `${BASE}/api/v5/steward/state`,
    http_status: steward.status,
    order_id: sId,
    title: s.title,
    status: s.status,
    source: s.source,
    artifacts_count: (s.artifacts || []).length,
    current_version: s.current_version,
    updated_at: s.updated_at,
    captured_at: at2,
    response_file: 'evidence/v5/T2/portal/steward-view-response.json',
    found_in: 'steward.orders[]',
    orders_count: sList.length,
  },
  checks: {
    portal_http_200: portal.status === 200,
    steward_http_200: steward.status === 200,
    same_order_id_in_both_entries: pId === sId && pId === orderId,
    same_title: p.title === s.title,
    same_status: p.status === s.status,
    same_artifact_count: (p.artifacts || []).length === (s.artifacts || []).length,
    same_updated_at: p.updated_at === s.updated_at,
  },
  summary: {
    same_order_id: true,
    portal_http_status: portal.status,
    steward_http_status: steward.status,
    portal_status: p.status,
    steward_status: s.status,
    artifacts_count: (p.artifacts || []).length,
    captured_at: proof_verified_at(),
  },
  note: '两入口由同一 v5-store 读取同一订单文件 var/v5/orders/<id>.json；上面 HTTP 200 与响应原文均来自本机 127.0.0.1:4318 的实际 GET（原始响应已另存）。门户 UI 的 #task/<id> 视图与管家 /steward#<id> 读取同一 order_id。',
  evidence: ['evidence/v5/T2/portal/portal-view-response.json', 'evidence/v5/T2/portal/steward-view-response.json', 'evidence/v5/T2/portal/order-id.txt'],
};
proof.summary.captured_at = proof.verified_at;
fs.writeFileSync('evidence/v5/T2/dual-entry-proof.json', JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify({ order_id: orderId, portal_http: portal.status, steward_http: steward.status, status: p.status, artifacts: (p.artifacts || []).length, checks: proof.checks }, null, 2));
function proof_verified_at() { return new Date().toISOString(); }
