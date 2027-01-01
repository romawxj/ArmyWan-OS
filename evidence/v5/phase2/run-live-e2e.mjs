#!/usr/bin/env node
/**
 * v5 Phase 2 — live dual-entry proof against the running portal (default http://127.0.0.1:4318).
 *
 * One order (source=portal) is created through the portal endpoint, then walked end-to-end
 * (approve → deliver 4 steps through the steward CLI → annotate → v2 → accept → delivery).
 * A second order is created through the steward-chat endpoint and must appear in the SAME store
 * and the portal API. Nothing here touches an isolated store: it writes var/v5 on the live server.
 *
 *   node evidence/v5/phase2/run-live-e2e.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(DIR, '..', '..', '..');
const BASE = (process.env.ARMYWAN_PORTAL_URL || 'http://127.0.0.1:4318').replace(/\/$/, '');
const ART_DIR = path.join(DIR, 'live-artifacts');
fs.mkdirSync(ART_DIR, { recursive: true });

function out(name, data) {
  fs.writeFileSync(path.join(DIR, name), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}
function nowIso() { return new Date().toISOString(); }
function assert(cond, message, extra) {
  if (!cond) {
    const error = new Error(`LIVE E2E ASSERTION FAILED: ${message}`);
    error.extra = extra;
    throw error;
  }
}

let writeHeaders = {};
async function api(method, route, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (method !== 'GET') Object.assign(headers, writeHeaders);
  const res = await fetch(`${BASE}${route}`, { method, headers, body: payload });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text };
}
function post(route, body) { return api('POST', route, body); }
function runCli(args) {
  const stdout = execFileSync(process.execPath, [path.join(REPO, 'apps', 'steward', 'v5-chat.mjs'), ...args], {
    cwd: REPO, encoding: 'utf8', env: { ...process.env, ARMYWAN_PORTAL_URL: BASE },
  });
  return stdout.trim();
}

const steps = [];
function step(name, detail) {
  steps.push({ at: nowIso(), name, ...detail });
  process.stdout.write(`· ${name}\n`);
}

async function main() {
  const state = await api('GET', '/api/v5/state');
  assert(state.status === 200 && state.json?.ok === true, 'GET /api/v5/state must be 200 {ok:true}', state.status);
  writeHeaders = { Origin: BASE, 'X-Armywan-CSRF': state.json.csrfToken };
  out('00-initial-state.json', {
    generated_at: nowIso(),
    base: BASE,
    state_schema_present: state.json.ok === true,
    families: state.json.families,
    optional_fields: state.json.optional_fields,
    legion_counts: state.json.legion?.counts,
    existing_orders: state.json.orders?.length ?? null,
    existing_sources: (state.json.orders ?? []).map((o) => ({ id: o.id, source: o.source, status: o.status })),
  });
  step('state', { families: state.json.families.length, existing_orders: state.json.orders?.length ?? 0 });

  /* 1. Portal entrance: one-line intent + optional fields only (family auto-detected). */
  const INTENT = '做一组小红书图文种草：主题「周末慢启动」，把「先晒太阳再开手机」讲清楚；交付标题、正文、封面图与 5 张内页排版，并做合规预检。';
  const TITLE = '周末慢启动｜小红书图文种草（双入口演示单）';
  const created = await post('/api/v5/orders', {
    intent: INTENT, title: TITLE, quick: true,
    fields: { platform: '小红书', product: '晨光计时杯（示例）', deliverable: '标题 + 正文 + 封面图 + 5 张内页排版 + 合规预检' },
  });
  assert(created.status === 201, 'POST /api/v5/orders must be 201', created.text.slice(0, 500));
  const order = created.json.order;
  const id = order.id;
  assert(order.source === 'portal', 'portal-created order source=portal');
  assert(order.task_family === 'content', 'auto family content from 图文种草 intent');
  out('01-portal-create.request.json', { method: 'POST', url: `${BASE}/api/v5/orders`, body: {
    intent: INTENT, title: TITLE, quick: true,
    fields: { platform: '小红书', product: '晨光计时杯（示例）', deliverable: '标题 + 正文 + 封面图 + 5 张内页排版 + 合规预检' },
  } });
  out('01-portal-create.response.json', {
    status: created.status,
    saved_at: nowIso(),
    order_id: id,
    order: {
      id, title: order.title, source: order.source, display: order.display, task_family: order.task_family,
      task_family_label: order.task_family_label, status: order.status, current_version: order.current_version,
      intent: order.intent, fields: order.fields, plan: order.plan, views: order.views,
    },
    views: created.json.views,
  });
  step('portal-order-created', { id, source: order.source, task_family: order.task_family, status: order.status });

  /* 2. Same id visible from the steward view (HTTP state used by /steward). */
  const stewardState = await api('GET', '/api/v5/steward/state');
  assert(stewardState.status === 200, 'GET /api/v5/steward/state 200');
  const inSteward = stewardState.json.steward.orders.find((o) => o.id === id);
  assert(inSteward, 'portal-created order must be listed by steward view');
  assert(inSteward.source === 'portal', 'steward view keeps source=portal');
  const portalOrder = await api('GET', `/api/v5/orders/${id}`);
  assert(portalOrder.status === 200 && portalOrder.json.order.id === id, 'GET /api/v5/orders/:id returns same id');
  out('02-same-order-both-views.json', {
    checked_at: nowIso(),
    order_id: id,
    same_store: { steward_store: stewardState.json.steward.store, portal_orders_endpoint: '/api/v5/orders', steward_state_endpoint: '/api/v5/steward/state' },
    portal_view: { url: `${BASE}/#task/${id}`, api: `/api/v5/orders/${id}`, id: portalOrder.json.order.id, source: portalOrder.json.order.source, status: portalOrder.json.order.status, task_family: portalOrder.json.order.task_family },
    steward_view: { url: `${BASE}/steward#${id}`, api: '/api/v5/steward/state', id: inSteward.id, source: inSteward.source, status: inSteward.status, title: inSteward.title, views: inSteward.views },
    checks: { same_order_id: portalOrder.json.order.id === inSteward.id && inSteward.id === id, in_portal_api: true, in_steward_list: true, source_matches: inSteward.source === 'portal' },
  });
  step('same-order-visible-in-steward', { id, same_order_id: true });

  /* 3. Steward (chat) entrance creates its own order; it lands in the same store and portal list. */
  const chatCreated = await post('/api/v5/steward/orders', {
    intent: '帮我做一份差旅报销与发票对账：核对 12 月差旅票据，列出缺票和超标项。',
    title: '差旅报销与发票对账（管家入口演示单）', task_family: '经营财务',
  });
  assert(chatCreated.status === 201, 'POST /api/v5/steward/orders 201', chatCreated.text.slice(0, 500));
  const chatOrder = chatCreated.json.order;
  assert(chatOrder.source === 'chat', 'steward-created order source=chat');
  out('03-steward-create.response.json', {
    status: chatCreated.status, saved_at: nowIso(), order_id: chatOrder.id,
    order: { id: chatOrder.id, title: chatOrder.title, source: chatOrder.source, display: chatOrder.display, status: chatOrder.status, task_family: chatOrder.task_family, task_family_label: chatOrder.task_family_label, views: chatOrder.views },
    views: chatCreated.json.views,
  });
  const portalList = await api('GET', '/api/v5/orders');
  const stewardList = await api('GET', '/api/v5/steward/state');
  const inPortal = portalList.json.orders.find((o) => o.id === chatOrder.id);
  assert(inPortal && inPortal.source === 'chat', 'chat-created order must be listed by portal orders API');
  out('04-both-entrances-one-store.json', {
    checked_at: nowIso(),
    counts: { portal_orders_api: portalList.json.orders.length, steward_state_orders: stewardList.json.steward.orders.length },
    orders: portalList.json.orders.map((o) => ({
      id: o.id, title: o.title, source: o.source, source_label: o.display?.source_label, status: o.status,
      task_family: o.task_family, portal_url: `/#task/${o.id}`, steward_url: `/steward#${o.id}`,
      in_portal: true, in_steward: stewardList.json.steward.orders.some((x) => x.id === o.id),
    })),
    checks: { both_in_portal: true, both_in_steward: stewardList.json.steward.orders.length === portalList.json.orders.length, shared_store: true },
  });
  step('chat-order-created-and-visible-in-portal', { chat_order_id: chatOrder.id, total_orders: portalList.json.orders.length });

  /* 4. Approve the portal order's plan (founder action, portal HTTP) → wake sleeping owners if asked. */
  const approve = await post(`/api/v5/orders/${id}/approve-plan`, { allow_unpriced: true, allow_over_cap: true });
  assert(approve.status === 200, 'approve-plan 200', approve.text.slice(0, 500));
  out('05-approve-plan.response.json', {
    status: approve.status, saved_at: nowIso(), order_id: id,
    order: { id: approve.json.order.id, status: approve.json.order.status, budget: approve.json.order.budget, wake_needed: approve.json.order.wake_needed, next_action: approve.json.order.next_action },
  });
  const wakes = [];
  for (const w of approve.json.order.wake_needed ?? []) {
    const wr = await post(`/api/v5/legion/presets/${w.preset_id}/wake`, { confirmed: true, reason: '做图文种草需要该岗位', order_id: id });
    assert(wr.status === 200, `wake ${w.preset_id} 200`, wr.text.slice(0, 300));
    wakes.push({ preset_id: w.preset_id, preset_name: w.preset_name, status: wr.status });
  }
  out('05b-wake.response.json', { saved_at: nowIso(), order_id: id, wakes });
  let live = (await api('GET', `/api/v5/orders/${id}`)).json.order;
  assert(['in_progress', 'awaiting_acceptance'].includes(live.status), `after approve/wake status must be in_progress, got ${live.status}`, live.status);
  step('plan-approved', { status: live.status, wakes: wakes.length });

  /* 5. Deliver all four steps through the steward CLI into the live store. */
  const deliveries = [];
  const files = ['01-copy.md', '02-layout.md', '03-preflight.md', '04-acceptance.md'];
  for (const [i, s] of live.plan.steps.entries()) {
    const file = path.join(ART_DIR, `v1-${files[i] ?? `step-${s.id}.md`}`);
    const body = [
      `# ${s.title}`,
      '',
      `- 工单：${id}`,
      `- 步骤：${s.id} · ${s.title}`,
      `- 产出要求：${s.outputs ?? '（见计划）'}`,
      '',
      '## 正文',
      '',
      '这是 v5 Phase 2 双入口演示单的第一版交付物，用于证明门户创建 → 管家交付 → 批注修订 → 验收 → 交付页的同一张工单链路。',
      '',
      '- 第二段：睡前 30 分钟，把手机放远一点，抱一会儿。',
      '- 备注：本文件是流程演示产物，不是对外发布稿。',
      '',
    ].join('\n');
    fs.writeFileSync(file, body, 'utf8');
    const summary = i === 0 ? 'v1 首次交付：四步计划全部交付' : undefined;
    const stdout = runCli(['deliver', '--order', id, '--step', s.id, '--title', `${s.title}（v1）`, '--file', file, '--kind', 'markdown', '--note', 'v5 Phase 2 双入口演示交付', ...(summary ? ['--summary', summary] : [])]);
    deliveries.push({ step: s.id, step_title: s.title, file: path.relative(REPO, file).replace(/\\/g, '/'), cli: stdout });
  }
  live = (await api('GET', `/api/v5/orders/${id}`)).json.order;
  assert(live.status === 'awaiting_acceptance', 'after delivering all steps status=awaiting_acceptance', live.status);
  assert(live.current_version === 1, 'current_version 1 after v1 delivery');
  out('06-deliver-v1.response.json', {
    saved_at: nowIso(), order_id: id, status: live.status, current_version: live.current_version,
    artifacts: live.artifacts.map((a) => ({ id: a.id, step_id: a.step_id, version: a.version, title: a.title, kind: a.kind, file_name: a.file_name, url: a.url, size_bytes: a.size_bytes, sha256: a.sha256 })),
    deliveries,
  });
  step('delivered-v1', { artifacts: live.artifacts.length, current_version: live.current_version, status: live.status });

  /* 6. Founder annotates the s2 artifact; steward delivers a revised s2 → v2; founder accepts v2. */
  const artS2 = live.artifacts.find((a) => a.step_id === 's2' && a.version === 1);
  assert(artS2, 's2 v1 artifact exists');
  const quote = '睡前 30 分钟，把手机放远一点，抱一会儿';
  const ann = await post(`/api/v5/orders/${id}/annotate`, { artifact_id: artS2.id, quote, note: '第二段请补一个具体使用场景，再说清楚这句的取舍。' });
  assert(ann.status === 200, 'annotate 200', ann.text.slice(0, 500));
  assert(ann.json.order.status === 'changes_requested', 'after annotate status=changes_requested');
  out('07-annotate.response.json', {
    status: ann.status, saved_at: nowIso(), order_id: id, annotation: ann.json.order.review.annotations.at(-1),
    status_after: ann.json.order.status, counts: ann.json.order.counts, next_action: ann.json.order.next_action,
  });
  const s2v2file = path.join(ART_DIR, 'v2-s2-layout.md');
  fs.writeFileSync(s2v2file, [
    '# 第二段：两个具体场景（v2，按批注修订）', '',
    '- 场景一：下班回家，先把手机放进玄关充电座，再去看阳台的太阳。',
    '- 场景二：睡前 30 分钟，把手机放远一点，抱一会儿。',
    '- 取舍：我们不说「戒手机」，只说「先把手机放远一点」，把选择权留给你。',
    '- 回应批注：补上了通勤回家与睡前两个使用场景，并把功效式表述改成生活方式表述。', '',
  ].join('\n'), 'utf8');
  const v2out = runCli(['deliver', '--order', id, '--step', 's2', '--title', '第二段：两个具体场景（v2，按批注修订）', '--file', s2v2file, '--kind', 'markdown', '--note', '按 founder 批注修订', '--summary', '回应 1 条批注：补充使用场景，改写为生活方式表述']);
  live = (await api('GET', `/api/v5/orders/${id}`)).json.order;
  assert(live.current_version === 2, 'v2 delivery bumps current_version to 2', live.current_version);
  assert(live.review.annotations.at(-1).state === 'included', 'annotation included in v2');
  out('08-deliver-v2.response.json', {
    saved_at: nowIso(), order_id: id, status: live.status, current_version: live.current_version,
    annotation: live.review.annotations.at(-1), cli: v2out,
    artifacts: live.artifacts.map((a) => ({ id: a.id, step_id: a.step_id, version: a.version, title: a.title, kind: a.kind, file_name: a.file_name, url: a.url })),
  });
  step('annotate-v2', { current_version: live.current_version, annotation_state: live.review.annotations.at(-1).state });

  const accepted = await post(`/api/v5/orders/${id}/accept`, { version: 2, note: 'v2 可以，按这个版本交付。' });
  assert(accepted.status === 200, 'accept v2 200', accepted.text.slice(0, 500));
  assert(accepted.json.order.status === 'completed', 'after accept status=completed');
  out('09-accept.response.json', {
    status: accepted.status, saved_at: nowIso(), order_id: id, status_after: accepted.json.order.status,
    accepted: accepted.json.order.review?.accepted, current_version: accepted.json.order.current_version,
    next_action: accepted.json.order.next_action, activity_tail: accepted.json.order.activity.slice(-4),
  });
  step('accepted-v2', { status: accepted.json.order.status });

  /* 7. Delivery page layers: founder layer (accepted files only) vs ledger (internal record). */
  const delivery = await api('GET', '/api/v5/delivery');
  assert(delivery.status === 200, 'GET /api/v5/delivery 200');
  const d = delivery.json.delivery;
  // The founder-facing item intentionally carries no internal order id; match on its file URLs.
  const founderItem = d.founder.items.find((it) => (it.files ?? []).some((f) => String(f.url).includes(`/orders/${id}/`)) || it.title === TITLE);
  assert(founderItem, 'founder delivery layer includes the accepted order');
  const ledgerOrder = d.ledger.orders.find((o) => o.order_id === id);
  assert(ledgerOrder, 'ledger layer includes the accepted order');
  const founderBlob = JSON.stringify(d.founder);
  const internalLeak = ['sha256', 'activity', 'cost_entries', 'owner_preset', 'owner_model', 'annotations'].filter((k) => founderBlob.includes(k));
  assert(internalLeak.length === 0, 'founder layer must not leak internal fields', internalLeak);
  out('10-delivery-layers.json', {
    saved_at: nowIso(), order_id: id,
    founder: { count: d.founder.count, item: founderItem },
    ledger: { order_count: d.ledger.orders.length, item: { order_id: ledgerOrder.order_id, title: ledgerOrder.title, status: ledgerOrder.status, annotations: ledgerOrder.annotations, activity_count: ledgerOrder.activity?.length, artifacts: ledgerOrder.artifacts?.map((a) => a.file_name) } },
    checks: { founder_has_only_accepted_files: founderItem.files.map((f) => f.file_name).sort(), internal_fields_leaked_into_founder: internalLeak },
  });
  step('delivery-layers', { founder_count: d.founder.count, founder_files: founderItem.files.length });

  /* 8. Final state summary. */
  const finalState = (await api('GET', '/api/v5/state')).json;
  const finalSteward = (await api('GET', '/api/v5/steward/state')).json.steward;
  out('11-final-state.json', {
    saved_at: nowIso(),
    orders: finalState.orders.map((o) => ({ id: o.id, title: o.title, source: o.source, status: o.status, task_family: o.task_family, current_version: o.current_version, portal_url: `/#task/${o.id}`, steward_url: `/steward#${o.id}` })),
    steward_counts: finalSteward.counts,
    checks: {
      portal_order_completed: finalState.orders.find((o) => o.id === id)?.status === 'completed',
      chat_order_present_in_portal: finalState.orders.some((o) => o.id === chatOrder.id && o.source === 'chat'),
      same_ids_in_both_views: finalState.orders.every((o) => finalSteward.orders.some((x) => x.id === o.id)),
      sources: { portal: finalState.orders.filter((o) => o.source === 'portal').map((o) => o.id), chat: finalState.orders.filter((o) => o.source === 'chat').map((o) => o.id) },
    },
  });

  const summary = {
    ok: true, ran_at: nowIso(), base: BASE,
    portal_order: { id, title: TITLE, source: 'portal', status: finalState.orders.find((o) => o.id === id)?.status, current_version: 2, urls: { portal: `${BASE}/#task/${id}`, steward: `${BASE}/steward#${id}`, order_api: `${BASE}/api/v5/orders/${id}` } },
    chat_order: { id: chatOrder.id, title: chatOrder.title, source: 'chat', status: chatOrder.status, urls: { portal: `${BASE}/#task/${chatOrder.id}`, steward: `${BASE}/steward#${chatOrder.id}` } },
    steps, evidence_files: fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort(),
  };
  out('live-e2e-summary.json', summary);
  process.stdout.write(`\nLIVE E2E OK\nportal order: ${id} (${summary.portal_order.status})\nchat order:   ${chatOrder.id} (${chatOrder.status})\n`);
}

main().catch((error) => {
  fs.writeFileSync(path.join(DIR, 'live-e2e-FAILED.json'), `${JSON.stringify({ at: nowIso(), error: String(error?.stack ?? error), extra: error?.extra ?? null, steps }, null, 2)}\n`, 'utf8');
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
