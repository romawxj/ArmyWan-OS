/**
 * v5 Phase 2 — HTTP surface: the real portal server exposes the unified
 * work-order store through /api/v5/* and serves the upgraded UI assets.
 *
 * Uses a throw-away v5 dir and work-orders dir; never touches var/v5 or 4318.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createPortalServer } from '../apps/portal/index.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUB_RUNTIME = {
  observed_runtime: 'test', detected_version: null, targeting: {
    stage: 'staging-isolated-only', live_profile_switch_allowed: false, production_dispatch_allowed: false,
  }, rollout: { dispatch_allowed: false, reason: 'test' }, adapters: [],
};
const STUB_REPOSITORY = { name: 'armywan-portal-test', version: 'test', branch: null, commit: null, subject: null, clean: null };

function request(port, method, route, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : (Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    const req = http.request({
      host: '127.0.0.1', port, method, path: route,
      headers: { ...(payload ? { 'Content-Length': payload.length } : {}), ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text, raw, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function listen(portal) {
  await new Promise((resolve, reject) => {
    portal.server.once('error', reject);
    portal.server.listen(0, '127.0.0.1', resolve);
  });
  const port = portal.server.address().port;
  return {
    port,
    close: () => new Promise((resolve) => {
      portal.server.close(resolve);
      portal.server.closeAllConnections?.();
    }),
  };
}

test('v5 HTTP: same order id via portal API and steward view; full lifecycle, budget/settings, delivery layers, static UI', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-v5-http-'));
  const v5Dir = path.join(tmp, 'v5');
  const portal = createPortalServer({
    root: REPO, workOrdersDir: path.join(tmp, 'work-orders'), creativeDraftsDir: path.join(tmp, 'drafts'),
    v5Dir, runtime: STUB_RUNTIME, repository: STUB_REPOSITORY,
    now: () => new Date('2027-01-01T05:00:00.000Z'),
    detectRuntime: false, detectGit: false,
  });
  const listener = await listen(portal);
  const origin = `http://127.0.0.1:${listener.port}`;
  const writeHeaders = { Origin: origin, 'X-Armywan-CSRF': portal.csrfToken, 'Content-Type': 'application/json' };
  const post = (route, body, headers = writeHeaders) => request(listener.port, 'POST', route, { headers, body });
  try {
    // --- static UI is served by the real server, legacy home still intact
    const home = await request(listener.port, 'GET', '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /^text\/html/);
    assert.match(home.headers['content-security-policy'], /script-src 'self'/);
    for (const route of ['/portal/v5.css', '/portal/v5.js', '/steward', '/portal/steward.js']) {
      const asset = await request(listener.port, 'GET', route);
      assert.equal(asset.status, 200, route);
      assert.equal(asset.headers['cache-control'], 'no-store', route);
    }
    assert.match((await request(listener.port, 'GET', '/steward')).text, /steward\.js/);
    assert.match((await request(listener.port, 'GET', '/')).text, /v5\.js/);

    // --- state endpoint: nine families, optional fields, empty orders, csrf
    const initial = await request(listener.port, 'GET', '/api/v5/state');
    assert.equal(initial.status, 200);
    const st0 = initial.json();
    assert.equal(st0.ok, true);
    assert.equal(st0.csrfToken, portal.csrfToken);
    assert.equal(st0.families.length, 9);
    assert.ok(Array.isArray(st0.optional_fields) && st0.optional_fields.length > 0);
    assert.deepEqual(st0.orders, []);
    assert.equal(st0.legion.counts.total, 35);
    assert.equal(st0.legion.counts.on_duty, 10);
    assert.ok(st0.settings.guidance.ui_settings.includes('ui-settings'));

    // --- CSRF / origin rules still apply to v5 writes
    const noCsrf = await post('/api/v5/orders', { intent: '做一组小红书图文种草：主题「睡前关机仪式」' }, { Origin: origin, 'Content-Type': 'application/json' });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json().error.code, 'CSRF_TOKEN_REJECTED');
    const crossSite = await post('/api/v5/orders', { intent: '做一组小红书图文种草：主题「睡前关机仪式」' }, { ...writeHeaders, 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    assert.equal(crossSite.json().error.code, 'CROSS_SITE_REJECTED');

    // --- portal desk creates: source is forced to portal, one-line intent + optional fields only
    const createdRes = await post('/api/v5/orders', {
      intent: '做一组小红书图文种草：主题「睡前关机仪式」', quick: true,
      fields: { platform: '小红书', product: 'Moonlit Hug' },
    });
    assert.equal(createdRes.status, 201, createdRes.text);
    const created = createdRes.json();
    const id = created.order.id;
    assert.equal(created.order.source, 'portal');
    assert.equal(created.order.display.source_label, '门户工作台');
    assert.equal(created.order.task_family, 'content');
    assert.equal(created.order.status, 'awaiting_plan_approval');
    assert.equal(created.views.same_order_id, true);
    assert.equal(created.views.steward, `/steward#${id}`);
    assert.equal(created.views.portal, `/#task/${id}`);
    assert.equal(created.views.portal_api, `/api/v5/orders/${id}`);
    assert.equal(created.order.plan.steps.length, 4);
    // dc-12 (合规检查) is deterministic (qa_program_review) and names no model.
    assert.ok(created.order.plan.steps.every((s) => s.owner_preset && (s.owner_model || s.owner_preset === 'dc-12')));

    // bad intent → structured V5Error
    const bad = await post('/api/v5/orders', { intent: 'x' });
    assert.equal(bad.status, 400);
    assert.equal(bad.json().ok, false);
    assert.equal(bad.json().error.code, 'INTENT_REQUIRED');
    const badSource = await post('/api/v5/orders', { intent: '做一份月度经营分析', source: 'wechat', task_family: '图文种草' });
    // portal endpoint always stamps portal, so an invalid source never leaks through
    assert.equal(badSource.status, 201);
    assert.equal(badSource.json().order.source, 'portal');
    // a family keyword alias is accepted and normalized to the canonical family
    assert.equal(badSource.json().order.task_family, 'content');
    assert.equal(badSource.json().order.task_family_label, '内容生产');

    // --- same order id is visible from the steward view (GET state) and the order endpoint
    const ordinal = await request(listener.port, 'GET', `/api/v5/orders/${id}`);
    assert.equal(ordinal.status, 200);
    assert.equal(ordinal.json().order.id, id);
    const stewardView1 = await request(listener.port, 'GET', '/api/v5/steward/state');
    const inSteward = stewardView1.json().steward.orders.find((o) => o.id === id);
    assert.ok(inSteward, 'steward view must list the portal-created order');
    assert.equal(inSteward.id, id);
    assert.equal(inSteward.source, 'portal');
    assert.equal(inSteward.views.steward, `/steward#${id}`);
    // deep link fragment is accepted by the page; the order's views agree in both directions
    assert.equal(JSON.parse(ordinal.text).views.steward, `/steward#${id}`);

    // --- steward entrance creates through its own endpoint → source chat, same store/list
    const chatRes = await post('/api/v5/steward/orders', { intent: '帮我做一份差旅报销与发票对账', title: '差旅报销对账' });
    assert.equal(chatRes.status, 201, chatRes.text);
    const chatOrder = chatRes.json().order;
    assert.equal(chatOrder.source, 'chat');
    assert.equal(chatOrder.display.source_label, '管家对话');
    assert.equal(chatOrder.task_family, 'finance');
    const both = await request(listener.port, 'GET', '/api/v5/orders');
    // (badSource above was accepted as a normal portal order → three orders in the one store)
    assert.deepEqual(both.json().orders.map((o) => o.id).sort(), [id, chatOrder.id, badSource.json().order.id].sort());
    const stewardView2 = (await request(listener.port, 'GET', '/api/v5/steward/state')).json().steward;
    assert.equal(stewardView2.orders.length, 3);
    assert.equal(stewardView2.counts.awaiting_plan_approval, 3);
    assert.ok(stewardView2.needs_founder.length >= 3);

    // --- approve plan: unpriced steps keep the budget frozen until explicitly allowed; sleeping owner → awaiting_wake
    const approveNoFlag = await post(`/api/v5/orders/${id}/approve-plan`, {});
    assert.equal(approveNoFlag.status, 409);
    assert.ok(['BUDGET_UNPRICED_APPROVAL_REQUIRED', 'BUDGET_CAP_REQUIRED'].includes(approveNoFlag.json().error.code), approveNoFlag.text);
    const approved = await post(`/api/v5/orders/${id}/approve-plan`, { allow_unpriced: true, allow_over_cap: true });
    assert.equal(approved.status, 200, approved.text);
    assert.equal(approved.json().order.status, 'awaiting_wake');
    const pendingWake = approved.json().order.wake_needed;
    assert.equal(pendingWake.length, 1);
    assert.equal(pendingWake[0].preset_id, 'dc-04-02');

    // wake without confirmation is rejected; with confirmation the ledger records it and the order resumes
    const wakeNo = await post('/api/v5/legion/presets/dc-04-02/wake', { reason: '图文排版需要' });
    assert.equal(wakeNo.status, 400);
    assert.equal(wakeNo.json().error.code, 'WAKE_CONFIRMATION_REQUIRED');
    const wake = await post('/api/v5/legion/presets/dc-04-02/wake', { confirmed: true, reason: '图文排版需要', order_id: id });
    assert.equal(wake.status, 200, wake.text);
    assert.equal(wake.json().result.preset.woken, true);
    assert.ok(wake.json().result.resumed_orders.includes(id));
    assert.equal(wake.json().legion.counts.woken, 1);
    assert.ok(wake.json().legion.ledger.some((l) => l.action === 'wake' && l.preset_id === 'dc-04-02' && l.approved_by === 'founder'));
    assert.equal(wake.json().steward.orders.find((o) => o.id === id).status, 'in_progress');

    // --- steward delivers (through the shared store, exactly what the CLI does) → artifact HTTP route works
    const steps = ['s1', 's2', 's3', 's4'];
    let view;
    for (const [i, step] of steps.entries()) {
      view = portal.v5.deliver(id, {
        step_id: step, title: `v1 ${step} 交付`, kind: 'markdown', name: `${step}-v1.md`,
        content: Buffer.from(`# ${step}\n\n第 ${i + 1} 段交付内容。\n`, 'utf8'), note: 'v1 交付',
      });
    }
    assert.equal(view.order.status, 'awaiting_acceptance');
    const artS2 = view.order.artifacts.find((a) => a.step_id === 's2');
    const raw = await request(listener.port, 'GET', artS2.url);
    assert.equal(raw.status, 200);
    assert.match(raw.headers['content-type'], /text\/plain/);
    assert.match(raw.text, /第 2 段交付内容/);
    assert.equal(raw.headers['x-content-type-options'], 'nosniff');
    const dl = await request(listener.port, 'GET', `${artS2.url}?download=1`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers['content-disposition'], /^attachment; filename="s2-v1\.md"/);
    const missingArt = await request(listener.port, 'GET', `/api/v5/orders/${id}/artifacts/AR-NOPE/raw`);
    assert.equal(missingArt.status, 404);
    assert.equal(missingArt.json().error.code, 'ARTIFACT_NOT_FOUND');

    // --- annotate → v2 → accept via HTTP; both views reflect the same state at every step
    const ann = await post(`/api/v5/orders/${id}/annotate`, { artifact_id: artS2.id, quote: '第 2 段交付内容', note: '第二段再具体一点，补一个使用场景。' });
    assert.equal(ann.status, 200, ann.text);
    assert.equal(ann.json().order.status, 'changes_requested');
    assert.equal(ann.json().order.counts.open_annotations, 1);
    const earlyAccept = await post(`/api/v5/orders/${id}/accept`, { version: 1 });
    assert.equal(earlyAccept.status, 409);
    assert.equal(earlyAccept.json().error.code, 'ANNOTATIONS_OPEN');
    view = portal.v5.deliver(id, {
      step_id: 's2', title: 'v2 文案（按批注修订）', kind: 'markdown', name: 's2-v2.md',
      content: Buffer.from('# s2 v2\n\n补上使用场景。\n', 'utf8'), summary: '回应 1 条批注',
    });
    assert.equal(view.order.current_version, 2);
    assert.equal(view.order.review.annotations[0].state, 'included');
    assert.equal(view.order.review.annotations[0].included_in_version, 2);
    const staleAccept = await post(`/api/v5/orders/${id}/accept`, { version: 1 });
    assert.equal(staleAccept.status, 409);
    assert.equal(staleAccept.json().error.code, 'VERSION_MISMATCH');
    const accepted = await post(`/api/v5/orders/${id}/accept`, { version: 2, note: 'v2 可以，按这个交付。' });
    assert.equal(accepted.status, 200, accepted.text);
    assert.equal(accepted.json().order.status, 'completed');
    // steward view and order endpoint agree
    const afterAccept = await request(listener.port, 'GET', `/api/v5/orders/${id}`);
    assert.equal(afterAccept.json().order.status, 'completed');
    assert.equal((await request(listener.port, 'GET', '/api/v5/steward/state')).json().steward.orders.find((o) => o.id === id).review.accepted.version, 2);
    // double accept → 409 INVALID_STATE
    const again = await post(`/api/v5/orders/${id}/accept`, { version: 2 });
    assert.equal(again.status, 409);
    assert.equal(again.json().error.code, 'INVALID_STATE');

    // --- delivery page: founder layer only accepted result files; ledger layer separate
    const delivery = (await request(listener.port, 'GET', '/api/v5/delivery')).json().delivery;
    assert.equal(delivery.schema, 'armywan.v5.delivery.v1');
    assert.equal(delivery.founder.count, 1);
    const item = delivery.founder.items[0];
    assert.equal(item.title, '做一组小红书图文种草：主题「睡前关机仪式」');
    assert.equal(item.accepted_version, 2);
    assert.deepEqual(item.files.map((f) => f.file_name).sort(), ['s1-v1.md', 's2-v2.md', 's3-v1.md', 's4-v1.md']);
    const founderBlob = JSON.stringify(delivery.founder);
    for (const internal of ['sha256', 'activity', 'cost_entries', 'owner_preset', 'owner_model', 'annotations']) {
      assert.equal(founderBlob.includes(internal), false, `founder layer must not include ${internal}`);
    }
    const ledgerOrder = delivery.ledger.orders.find((o) => o.order_id === id);
    assert.ok(ledgerOrder);
    assert.equal(ledgerOrder.annotations.length, 1);
    assert.equal(ledgerOrder.activity.length > 5, true);
    assert.equal(delivery.ledger.orders.length, 3, 'pending/incomplete orders belong to the internal ledger only');

    // --- budget: record cost over cap freezes the order; resolve-budget with founder confirmation unfreezes
    const second = await post('/api/v5/orders', { intent: '做一份月度经营分析：营收、成本与现金流', title: '月度经营分析', task_family: '经营财务' });
    const id2 = second.json().order.id;
    assert.equal(second.json().order.task_family, 'finance');
    const approved2 = await post(`/api/v5/orders/${id2}/approve-plan`, { allow_unpriced: true, allow_over_cap: true });
    assert.equal(approved2.status, 200, approved2.text);
    // finance may also involve sleeping owners; wake exactly the ones it asks for
    for (const w of approved2.json().order.wake_needed ?? []) {
      const r = await post(`/api/v5/legion/presets/${w.preset_id}/wake`, { confirmed: true, reason: '财务分析需要', order_id: id2 });
      assert.equal(r.status, 200, r.text);
    }
    const costUnknown = await post(`/api/v5/orders/${id2}/record-cost`, { unknown: true, note: '供应商账单未出' });
    assert.equal(costUnknown.status, 200);
    assert.equal(costUnknown.json().order.budget.actual.status, 'unconfirmed');
    const costOver = await post(`/api/v5/orders/${id2}/record-cost`, { cny: 25, note: '模型调用账单' });
    assert.equal(costOver.status, 200, costOver.text);
    assert.equal(costOver.json().order.status, 'blocked');
    assert.equal(costOver.json().order.budget.status, 'over_cap');
    assert.ok(costOver.json().order.blockers.some((b) => b.type === 'budget' && !b.resolved));
    const resolveNo = await post(`/api/v5/orders/${id2}/resolve-budget`, {});
    assert.equal(resolveNo.status, 400);
    const resolved = await post(`/api/v5/orders/${id2}/resolve-budget`, { confirmed: true, approve_over_cap: true, note: '同意超支，继续做完' });
    assert.equal(resolved.status, 200, resolved.text);
    assert.equal(resolved.json().order.budget.frozen, false);
    assert.equal(resolved.json().order.budget.actual.status, 'recorded');
    assert.ok(resolved.json().order.status === 'in_progress' || resolved.json().order.status === 'awaiting_acceptance');

    // --- settings: read, update cap + ui guidance, validation error, reset requires confirmation
    const set0 = (await request(listener.port, 'GET', '/api/v5/settings')).json();
    assert.equal(set0.settings.settings.budget.per_order_cap_cny, 20);
    assert.ok(set0.settings.guidance.ui_settings.includes('ui-settings'));
    assert.ok(set0.settings.mcp.items.length >= 3);
    const set1 = await request(listener.port, 'PUT', '/api/v5/settings', {
      headers: writeHeaders,
      body: { budget: { per_order_cap_cny: 35 }, ui: { desk_density: 'compact', show_optional_fields: true } },
    });
    assert.equal(set1.status, 200, set1.text);
    assert.equal(set1.json().settings.settings.budget.per_order_cap_cny, 35);
    assert.ok(set1.json().settings.settings.ui.guidance.includes('ui-settings'));
    const badSet = await request(listener.port, 'PUT', '/api/v5/settings', { headers: writeHeaders, body: { budget: { per_order_cap_cny: -5 } } });
    assert.equal(badSet.status, 400);
    const resetNo = await post('/api/v5/settings/reset', {});
    assert.equal(resetNo.status, 400);
    assert.equal(resetNo.json().error.code, 'RESET_CONFIRMATION_REQUIRED');
    const resetYes = await post('/api/v5/settings/reset', { confirmed: true });
    assert.equal(resetYes.status, 200);
    assert.equal(resetYes.json().settings.settings.budget.per_order_cap_cny, 20);

    // --- legion: 35 presets with duty/model/skills/MCP and a wake ledger that persists on disk
    const legion = (await request(listener.port, 'GET', '/api/v5/legion')).json().legion;
    assert.equal(legion.presets.length, 35);
    const p = legion.presets.find((x) => x.id === 'ai-steward');
    assert.ok(p.duty && p.model && Array.isArray(p.skills) && Array.isArray(p.mcp));
    assert.ok(fs.existsSync(path.join(v5Dir, 'legion-ledger.jsonl')), 'wake ledger file exists on disk');
    // sleeping a preset with an active order is refused
    const sleepInUse = await post('/api/v5/legion/presets/dc-04-02/sleep', { confirmed: true, reason: '测试' });
    assert.equal(sleepInUse.status, 409);
    assert.equal(sleepInUse.json().error.code, 'PRESET_IN_USE');

    // --- unknown route → 404 JSON
    const nope = await request(listener.port, 'GET', '/api/v5/nope');
    assert.equal(nope.status, 404);
    assert.equal(nope.json().error.code, 'NOT_FOUND');

    // read-only GETs never mutated the store unexpectedly: one order per created id, shared by both views
    const finalState = (await request(listener.port, 'GET', '/api/v5/state')).json();
    assert.equal(finalState.orders.length, 4);
    assert.equal(finalState.steward.orders.length, 4);
    assert.equal(finalState.orders.find((o) => o.id === id).status, 'completed');
    assert.ok(finalState.orders.some((o) => o.id === chatOrder.id && o.source === 'chat'));
    assert.ok(finalState.orders.some((o) => o.id === id2 && o.source === 'portal'));
  } finally {
    await listener.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
