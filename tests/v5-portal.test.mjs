/**
 * v5 Phase 2 — dual-entry unified work orders, upgraded portal/steward API,
 * legion duty/wake ledger, budget gate, settings and the steward CLI.
 *
 * These tests use an isolated store (ARMYWAN_V5_DIR / tmp dir); they never
 * touch var/v5 or the running portal on 4318.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createV5Store } from '../apps/portal/v5-store.mjs';
import { V5Error } from '../apps/portal/v5-errors.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-v5-'));
  const store = createV5Store({ root: REPO, dir });
  return { store, dir };
}

function expectCode(fn, code) {
  let error = null;
  try { fn(); } catch (e) { error = e; }
  assert.ok(error, `expected V5Error ${code} but no error was thrown`);
  assert.ok(error instanceof V5Error, `expected V5Error but got ${error?.stack ?? error}`);
  assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
  return error;
}

function runCli(dir, args) {
  const result = spawnSync(process.execPath, ['apps/steward/v5-chat.mjs', ...args], {
    cwd: REPO,
    env: { ...process.env, ARMYWAN_V5_DIR: dir },
    encoding: 'utf8',
    timeout: 30000,
  });
  return result;
}

function artifactFor(store, id, artifactId) {
  const { order } = store.getOrderView(id);
  const art = order.artifacts.find((a) => a.id === artifactId);
  assert.ok(art, `artifact ${artifactId} should exist`);
  return art;
}

function md(text) { return Buffer.from(`# 测试交付\n\n${text}\n`, 'utf8'); }

test('v5 dual entry: same store, source field, nine families, one-line desk + optional fields', () => {
  const { store } = freshStore();
  assert.equal(store.listFamilies().length, 9);

  const portalView = store.createOrder({
    intent: '做一组小红书图文种草：主题「睡前关机仪式」',
    title: '睡前关机仪式｜小红书图文种草（测试）',
    task_family: '内容生产',
    fields: { product: '示例产品 Moonlit Hug', platform: '小红书', platform_extra: '未知字段保留' },
    source: 'portal',
  });
  const o = portalView.order;
  assert.equal(o.source, 'portal');
  assert.equal(o.display.source_label, '门户工作台');
  assert.equal(o.task_family, 'content');
  assert.equal(o.task_family_label, '内容生产');
  assert.equal(o.title, '睡前关机仪式｜小红书图文种草（测试）');
  assert.ok(o.plan.steps.length === 4);
  assert.deepEqual(o.plan.steps.map((s) => s.id), ['s1', 's2', 's3', 's4']);
  const fields = Object.fromEntries(o.fields.map((f) => [f.key, f.value]));
  assert.equal(fields.product, '示例产品 Moonlit Hug');
  assert.equal(fields.platform, '小红书');
  assert.equal(fields.platform_extra, '未知字段保留');
  assert.equal(portalView.views.portal, `/#task/${o.id}`);
  assert.equal(portalView.views.steward, `/steward#${o.id}`);
  assert.equal(portalView.views.same_order_id, true);
  assert.equal(o.views.steward, `/steward#${o.id}`);
  assert.equal(o.status, 'awaiting_plan_approval');
  assert.equal(o.budget.frozen, true);
  assert.equal(o.budget.status, 'awaiting_approval');
  assert.equal(o.budget.estimate.unpriced_count, 2);
  assert.deepEqual(o.budget.estimate.unpriced_steps, ['s2', 's3']);
  assert.ok(o.wake_needed.some((w) => w.preset_id === 'dc-04-02'));
  assert.ok(o.activity.some((a) => a.type === 'order.created' && a.actor === 'founder'));

  // steward entrance: source=steward, automatic task-family detection
  const stewardView = store.createOrder({ intent: '帮我做一份差旅报销与发票对账', title: '差旅报销对账' }, { defaultSource: 'chat' });
  assert.equal(stewardView.order.source, 'chat');
  assert.equal(stewardView.order.display.source_label, '管家对话');
  assert.equal(stewardView.order.task_family, 'finance');
  assert.equal(stewardView.order.family_detected, true);

  // Both are visible through the single listing used by the steward view.
  const state = store.stewardState();
  assert.equal(state.orders.length, 2);
  const ids = state.orders.map((x) => x.id).sort();
  assert.deepEqual(ids, [o.id, stewardView.order.id].sort());
  assert.equal(state.store.shared_with_portal, true);
  assert.ok(state.needs_founder.some((x) => x.id === o.id));
  assert.equal(state.orders.find((x) => x.id === o.id).source, 'portal');

  // listOrderViews (portal /api/v5/orders) returns the identical set
  assert.deepEqual(store.listOrderViews().map((x) => x.id).sort(), ids);

  // validation
  expectCode(() => store.createOrder({ intent: '' }), 'INTENT_REQUIRED');
  expectCode(() => store.createOrder({ intent: 'x' }), 'INTENT_REQUIRED');
  expectCode(() => store.createOrder({ intent: '做一组图文', task_family: '火星任务' }), 'UNKNOWN_TASK_FAMILY');
  expectCode(() => store.createOrder({ intent: '做一组图文', source: 'wechat' }), 'INVALID_SOURCE');
  expectCode(() => store.createOrder({ intent: '做一组图文', fields: { a: { nested: true } } }), 'INVALID_FIELD_VALUE');
  expectCode(() => store.createOrder({ intent: '做一组图文', bogus: 1 }), 'INVALID_REQUEST');
});

test('v5 content order: approval gate, wake, deliver, annotate → v2, accept (same order in both views)', () => {
  const { store } = freshStore();
  const created = store.createOrder({
    intent: '做一组小红书图文种草：主题「睡前关机仪式」',
    title: '睡前关机仪式｜小红书图文种草（测试）',
    task_family: '内容生产',
    fields: { product: '示例产品 Moonlit Hug', platform: '小红书' },
  });
  const id = created.order.id;

  // 1) unpriced steps freeze the budget until the founder approves both
  const err = expectCode(() => store.approvePlan(id, { note: '想直接开工' }), 'BUDGET_UNPRICED_APPROVAL_REQUIRED');
  assert.equal(err.details.unpriced_count, 2);
  let view = store.getOrderView(id);
  assert.equal(view.order.status, 'awaiting_plan_approval');
  assert.equal(view.order.budget.approved, false);

  // 2) approving plan+budget with sleeping-owner steps → awaiting_wake, not in_progress
  view = store.approvePlan(id, { allow_unpriced: true, note: '批准示例预算' });
  assert.equal(view.order.status, 'awaiting_wake');
  assert.equal(view.order.budget.approved, true);
  assert.equal(view.order.budget.frozen, false);
  assert.equal(view.order.budget.status, 'approved');
  assert.equal(view.order.budget.approval.allow_unpriced, true);
  assert.equal(view.order.plan.approved, true);
  assert.ok(view.order.blockers.some((b) => b.type === 'wake' && b.preset_id === 'dc-04-02' && !b.resolved));
  assert.equal(view.order.approvals[0].status, 'approved');
  assert.equal(view.order.next_action.owner, 'founder');
  assert.match(view.order.next_action.label, /唤醒/);
  assert.equal(view.order.available_actions.approve_plan, false);

  // already approved
  expectCode(() => store.approvePlan(id, { allow_unpriced: true }), 'INVALID_STATE');
  // no work before wake — even for the on-duty step s1
  expectCode(() => store.deliver(id, { step_id: 's1', title: '提纲', name: 'outline.md', content: md('outline') }), 'WAKE_REQUIRED');

  // 3) wake needs explicit confirmation + reason, and is ledgered
  const wakePreset = store.legionView().presets.find((p) => p.id === 'dc-04-02');
  assert.equal(wakePreset.duty, 'sleeping');
  expectCode(() => store.wakePreset('dc-04-02', { reason: '这单需要图文排版', confirmed: false }), 'WAKE_CONFIRMATION_REQUIRED');
  expectCode(() => store.wakePreset('dc-04-02', { reason: '要', confirmed: true }), 'WAKE_REASON_REQUIRED');
  const woke = store.wakePreset('dc-04-02', { reason: '这单需要图文排版', confirmed: true, orderId: id });
  assert.equal(woke.preset.duty, 'on_duty');
  assert.equal(woke.preset.woken, true);
  assert.match(woke.ledger.ledger_id, /^WK-/);
  assert.equal(woke.ledger.approved_by, 'founder');
  assert.ok(woke.resumed_orders.includes(id));
  assert.equal(store.legionView().counts.total, 35);
  assert.equal(store.legionView().counts.woken, 1);
  assert.equal(store.legionView().ledger[0].ledger_id, woke.ledger.ledger_id);
  view = store.getOrderView(id);
  assert.equal(view.order.status, 'in_progress');
  assert.ok(view.order.blockers.every((b) => b.resolved || b.type !== 'wake'));

  // 4) deliver all four steps → v1
  const texts = ['s1 结构与提纲', 's2 文案初稿', 's3 多图排版说明', 's4 合规检查'];
  for (const [i, step] of ['s1', 's2', 's3', 's4'].entries()) {
    view = store.deliver(id, { step_id: step, title: `v1 ${step} 交付`, kind: 'markdown', name: `${step}-v1.md`, content: md(texts[i]), note: `第 ${i + 1} 份` });
  }
  assert.equal(view.order.current_version, 1);
  assert.equal(view.order.artifacts.length, 4);
  assert.equal(view.order.status, 'awaiting_acceptance');
  assert.ok(view.order.plan.steps.every((s) => s.state === 'done'));
  assert.equal(view.order.review.versions.length, 1);
  assert.equal(view.order.review.versions[0].n, 1);
  assert.equal(view.order.counts.open_annotations, 0);
  assert.equal(view.order.available_actions.accept, true);
  assert.equal(view.order.next_action.owner, 'founder');
  assert.match(view.order.next_action.label, /验收 v1/);

  // artifact bytes are real and readable through the store (HTTP route uses this)
  const artS2 = view.order.artifacts.find((a) => a.step_id === 's2');
  assert.equal(artS2.version, 1);
  const raw = store.readArtifact(id, artS2.id);
  assert.equal(raw.buffer.toString('utf8'), md(texts[1]).toString('utf8'));
  assert.equal(raw.mime, 'text/plain; charset=utf-8');
  assert.match(artS2.sha256, /^[a-f0-9]{64}$/);
  assert.equal(artS2.url, `/api/v5/orders/${id}/artifacts/${artS2.id}/raw`);

  // 5) founder annotates on the artifact → changes_requested
  view = store.annotate(id, { artifact_id: artS2.id, quote: '示例产品 Moonlit Hug', note: '第二段请把「产品事实」与「使用场景」分开写，别混在一起。' });
  assert.equal(view.order.status, 'changes_requested');
  assert.equal(view.order.review.annotations.length, 1);
  const ann = view.order.review.annotations[0];
  assert.equal(ann.state, 'open');
  assert.equal(ann.artifact_id, artS2.id);
  assert.equal(ann.target_label, 'v1 · v1 s2 交付');
  assert.equal(view.order.available_actions.accept, false);
  assert.equal(view.order.next_action.owner, 'steward');
  assert.match(view.order.next_action.label, /v2/);
  // can't accept while an annotation is open
  expectCode(() => store.accept(id, { version: 1 }), 'ANNOTATIONS_OPEN');
  // a second annotation is allowed in the same revision round
  view = store.annotate(id, { note: '整体再短一点，保留一个 CTA。' });
  assert.equal(view.order.review.annotations.length, 2);
  assert.equal(view.order.review.annotations[1].artifact_id, null);
  assert.equal(view.order.review.annotations[1].target_label, '整单（全部交付物）');

  // 6) steward revises → v2; all open annotations marked included; awaiting acceptance again
  view = store.deliver(id, { step_id: 's2', title: 'v2 文案（按批注修订）', kind: 'markdown', name: 's2-v2.md', content: md('v2 修改稿：产品事实 / 使用场景分开写，整体更短，保留一个 CTA。'), summary: '回应 2 条批注' });
  assert.equal(view.order.current_version, 2);
  assert.equal(view.order.artifacts.length, 5);
  assert.equal(view.order.status, 'awaiting_acceptance');
  assert.ok(view.order.review.annotations.every((a) => a.state === 'included' && a.included_in_version === 2));
  assert.equal(view.order.review.versions.length, 2);
  assert.equal(view.order.review.versions[1].artifact_ids.length, 1);
  const v2 = view.order.artifacts.find((a) => a.version === 2);
  assert.equal(v2.step_id, 's2');
  assert.equal(view.order.counts.open_annotations, 0);
  assert.equal(view.order.available_actions.accept, true);
  // v1 artifacts are kept, v2 is a separate artifact
  assert.equal(view.order.artifacts.filter((a) => a.version === 1).length, 4);
  // stale version cannot be accepted
  expectCode(() => store.accept(id, { version: 1 }), 'VERSION_MISMATCH');

  // 7) accept v2 → completed
  view = store.accept(id, { version: 2, note: 'v2 可以，按这个交付。' });
  assert.equal(view.order.status, 'completed');
  assert.equal(view.order.review.accepted.version, 2);
  assert.equal(view.order.review.accepted.note, 'v2 可以，按这个交付。');
  assert.equal(view.order.review.status, 'approved');
  assert.ok(view.order.closed_at);
  assert.ok(view.order.timing.actual_minutes >= 0);
  assert.equal(view.order.available_actions.accept, false);
  assert.equal(view.order.next_action.owner, 'none');
  assert.match(view.order.display.status_label, /已完成/);
  expectCode(() => store.accept(id, { version: 2 }), 'INVALID_STATE');
  expectCode(() => store.deliver(id, { step_id: 's2', title: 'after close', name: 'x.md', content: md('x') }), 'ORDER_COMPLETED');

  // both entrances resolve the same order id to the same completed order
  const stewardState = store.stewardState();
  const fromSteward = stewardState.orders.find((x) => x.id === id);
  assert.equal(fromSteward.status, 'completed');
  assert.equal(fromSteward.review.accepted.version, 2);
  assert.equal(fromSteward.views.steward, `/steward#${id}`);
  assert.equal(stewardState.counts.completed, 1);
  assert.ok(stewardState.orders.every((x) => x.id !== undefined));
  const again = store.getOrderView(id);
  assert.deepEqual(again.views, created.views);
  assert.ok(store.listOrderViews().some((x) => x.id === id && x.source === 'portal'));

  // the wake ledger persists on disk and survive a new store instance on the same dir
  const reopened = createV5Store({ root: REPO, dir: store.dir });
  assert.equal(reopened.legionView().presets.find((p) => p.id === 'dc-04-02').woken, true);
});

test('v5 budget: unknown stays unconfirmed, over-cap freezes, founder approves overrun, then work continues', () => {
  const { store } = freshStore();
  const view = store.createOrder({ intent: '做一组小红书图文种草：主题「睡前关机仪式」', task_family: '内容生产' });
  const id = view.order.id;
  assert.equal(store.approvePlan(id, { allow_unpriced: true }).order.status, 'awaiting_wake');
  store.wakePreset('dc-04-02', { reason: '需要图文排版', confirmed: true });
  let v = store.deliver(id, { step_id: 's1', title: '提纲', name: 's1.md', content: md('outline') });
  assert.equal(v.order.status, 'in_progress');

  // unconfirmed cost: displays 未确认, never pretends a bill exists
  v = store.recordCost(id, { unknown: true, note: '供应商账单未出' });
  assert.equal(v.order.budget.actual.status, 'unconfirmed');
  assert.equal(v.order.budget.actual.cny, null);
  assert.equal(v.order.budget.frozen, false);
  assert.ok(v.order.activity.some((a) => a.type === 'cost.unconfirmed'));

  // registered actual above the default ¥20 cap → frozen + blocked
  v = store.recordCost(id, { cny: 25, note: '示例：模型账单' });
  assert.equal(v.order.budget.actual.status, 'recorded');
  assert.equal(v.order.budget.actual.cny, 25);
  assert.equal(v.order.budget.status, 'over_cap');
  assert.equal(v.order.budget.frozen, true);
  assert.equal(v.order.status, 'blocked');
  assert.ok(v.order.blockers.some((b) => b.type === 'budget' && !b.resolved));
  assert.equal(v.order.available_actions.resolve_budget, true);
  assert.match(v.order.next_action.label, /处理阻塞/);

  // no work while the budget is frozen
  expectCode(() => store.deliver(id, { step_id: 's2', title: 's2', name: 's2.md', content: md('x') }), 'BUDGET_FROZEN');
  // overrun approval needs explicit confirmation
  expectCode(() => store.resolveBudget(id, { confirmed: true }), 'OVER_CAP_APPROVAL_REQUIRED');
  expectCode(() => store.resolveBudget(id, { confirmed: true, approve_over_cap: false }), 'OVER_CAP_APPROVAL_REQUIRED');
  v = store.resolveBudget(id, { confirmed: true, approve_over_cap: true, new_cap_cny: 30, note: '示例超支已核' });
  assert.equal(v.order.budget.frozen, false);
  assert.equal(v.order.budget.status, 'approved');
  assert.equal(v.order.budget.cap_cny, 30);
  assert.equal(v.order.status, 'in_progress');
  assert.ok(v.order.blockers.every((b) => b.resolved || b.type !== 'budget'));
  assert.ok(v.order.budget.approval.over_cap_amendments.length === 1);
  v = store.deliver(id, { step_id: 's2', title: 's2', name: 's2.md', content: md('s2') });
  assert.equal(v.order.status, 'in_progress');

  // steward-reported blocker + founder unblock
  v = store.blockOrder(id, { reason: '等待 founder 提供真实产品卖点与价格口径' });
  assert.equal(v.order.status, 'blocked');
  assert.ok(v.order.blockers.some((b) => b.type === 'steward' && !b.resolved));
  expectCode(() => store.deliver(id, { step_id: 's3', title: 's3', name: 's3.md', content: md('x') }), 'ORDER_BLOCKED');
  expectCode(() => store.unblockOrder(id, {}), 'UNBLOCK_CONFIRMATION_REQUIRED');
  v = store.unblockOrder(id, { confirmed: true, note: '卖点口径见附件' });
  assert.equal(v.order.status, 'in_progress');
});

test('v5 settings: budget cap, ui-settings guidance, validation, reset confirmation and ledger', () => {
  const { store } = freshStore();
  let s = store.settingsState();
  assert.equal(s.settings.budget.per_order_cap_cny, 20);
  assert.match(s.guidance.ui_settings, /ui-settings/);
  assert.equal(s.families.length, 9);
  assert.equal(s.optional_fields.length >= 5, true);
  assert.deepEqual(s.model_bindings.groups.map((g) => g.model).sort(), ['deepseek-v4.1-flash-1214', 'glm-5.3', 'qwen3.8-flash']);

  // lowering the cap applies to the next approval: cap is re-read at approval time
  const v = store.createOrder({ intent: '做一组小红书图文种草：主题测试', task_family: '内容生产' });
  const id = v.order.id;
  s = store.updateSettings({ budget: { per_order_cap_cny: 8 }, ui: { desk_density: 'compact', guidance: '外观在 DSH ui-settings 里调；这里只记工作台偏好。' } });
  assert.equal(s.settings.budget.per_order_cap_cny, 8);
  assert.equal(s.settings.ui.desk_density, 'compact');
  assert.match(s.guidance.text, /ui-settings/);
  assert.equal(s.settings.ui.show_optional_fields, true);
  assert.ok(s.settings.updated_at);
  expectCode(() => store.approvePlan(id, { allow_unpriced: true }), 'BUDGET_OVER_CAP');
  const approved = store.approvePlan(id, { allow_unpriced: true, allow_over_cap: true });
  assert.equal(approved.order.budget.status, 'approved');
  assert.equal(approved.order.budget.cap_cny, 20);
  assert.equal(approved.order.budget.approval.cap_cny, 8);
  assert.equal(approved.order.budget.approval.allow_over_cap, true);
  // new order captures the new cap
  const second = store.createOrder({ intent: '做一组小红书图文种草：主题测试二', task_family: '内容生产' });
  assert.equal(second.order.budget.cap_cny, 8);

  // validation
  expectCode(() => store.updateSettings({ budget: { per_order_cap_cny: -1 } }), 'INVALID_BUDGET_CAP');
  expectCode(() => store.updateSettings({ budget: { per_order_cap_cny: 'abc' } }), 'INVALID_BUDGET_CAP');
  expectCode(() => store.updateSettings({ ui: { desk_density: 'huge' } }), 'INVALID_DENSITY');
  expectCode(() => store.updateSettings({ ui: { guidance: '' } }), 'INVALID_UI_GUIDANCE');
  expectCode(() => store.updateSettings({ theme: 'dark' }), 'INVALID_SETTINGS_FIELD');
  expectCode(() => store.updateSettings({ ui: { default_family: 'nope' } }), 'INVALID_DEFAULT_FAMILY');
  expectCode(() => store.updateSettings({ budget: { currency: 'USD' } }), 'INVALID_SETTINGS_FIELD');

  // reset requires confirmation; after reset defaults return
  expectCode(() => store.resetSettings({}), 'RESET_CONFIRMATION_REQUIRED');
  s = store.resetSettings({ confirmed: true });
  assert.equal(s.settings.budget.per_order_cap_cny, 20);
  assert.equal(s.settings.ui.desk_density, 'comfortable');
  const ledger = fs.readFileSync(path.join(store.dir, 'settings-ledger.jsonl'), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.ok(ledger.some((e) => e.action === 'reset'));
  assert.ok(ledger.some((e) => e.action === 'update'));
});

test('v5 legion: 35 presets, 10 default on-duty, duty/model/skills/MCP shown, wake/sleep rules', () => {
  const { store } = freshStore();
  const legion = store.legionView();
  assert.equal(legion.presets.length, 35);
  assert.equal(legion.counts.total, 35);
  assert.equal(legion.counts.on_duty, 10);
  assert.equal(legion.counts.sleeping, 25);
  assert.deepEqual([...legion.on_duty].sort(), ['ai-steward', 'dc-01-01', 'dc-02', 'dc-04', 'dc-12', 'dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04'].sort());
  const steward = legion.presets.find((p) => p.id === 'ai-steward');
  assert.ok(steward.model && steward.skills !== undefined && steward.mcp !== undefined && steward.duty === 'on_duty');
  assert.ok(steward.skills.includes('skills/pipelines/director'));
  const editor = legion.presets.find((p) => p.id === 'dc-16-01');
  assert.ok(editor.skills.some((s) => s.includes('shot-library')));
  assert.equal(editor.model, 'glm-5.3');
  const video = legion.presets.find((p) => p.id === 'dc-16');
  assert.equal(video.duty, 'on_duty');
  const sleepers = legion.presets.filter((p) => p.duty === 'sleeping').map((p) => p.id);
  assert.ok(sleepers.includes('dc-04-02') && sleepers.includes('dc-03') && sleepers.includes('dc-06'));
  assert.ok(legion.roster.preset_count === 35);

  // wake: unknown / already-on-duty / missing confirmation
  expectCode(() => store.wakePreset('dc-99', { reason: '测试唤醒', confirmed: true }), 'PRESET_NOT_FOUND');
  expectCode(() => store.wakePreset('dc-04', { reason: '测试唤醒', confirmed: true }), 'ALREADY_ON_DUTY');
  expectCode(() => store.wakePreset('dc-03', { reason: '财务对账需要', confirmed: false }), 'WAKE_CONFIRMATION_REQUIRED');
  const woke = store.wakePreset('dc-03', { reason: '财务对账需要', confirmed: true });
  assert.equal(woke.preset.duty, 'on_duty');
  assert.equal(store.legionView().counts.on_duty, 11);
  // sleep: only woken presets can go back; needs confirmation; busy presets blocked
  expectCode(() => store.sleepPreset('dc-03', { confirmed: false, reason: '本轮结束' }), 'SLEEP_CONFIRMATION_REQUIRED');
  expectCode(() => store.sleepPreset('dc-04', { confirmed: true, reason: '想让它休息' }), 'NOT_WOKEN');
  const slept = store.sleepPreset('dc-03', { confirmed: true, reason: '本轮对账结束' });
  assert.equal(slept.preset.duty, 'sleeping');
  assert.equal(store.legionView().counts.on_duty, 10);
  const ledger = store.legionView().ledger;
  assert.ok(ledger.some((e) => e.action === 'wake' && e.preset_id === 'dc-03'));
  assert.ok(ledger.some((e) => e.action === 'sleep' && e.preset_id === 'dc-03'));
  // ledger persists as JSONL on disk
  const lines = fs.readFileSync(path.join(store.dir, 'legion-ledger.jsonl'), 'utf8').trim().split(/\r?\n/);
  assert.ok(lines.length >= 2);
});

test('v5 research order: plan surfaces sleeping research owner and wakes only that preset', () => {
  const { store } = freshStore();
  const v = store.createOrder({ intent: '做一次竞品调研与信源取证：对比三款睡眠产品', title: '竞品调研', task_family: '调研取证' });
  assert.ok(v.order.plan.steps.some((s) => s.owner_preset === 'dc-04-01' && s.needs_wake));
  let approved = store.approvePlan(v.order.id, { allow_unpriced: true }).order;
  assert.equal(approved.status, 'awaiting_wake');
  assert.ok(approved.wake_needed.some((w) => w.preset_id === 'dc-04-01'));
  const woke = store.wakePreset('dc-04-01', { reason: '竞品调研取证', confirmed: true, orderId: v.order.id });
  assert.deepEqual(woke.resumed_orders, [v.order.id]);
  const after = store.getOrderView(v.order.id).order;
  assert.equal(after.status, 'in_progress');
  assert.ok(after.plan.steps.filter((s) => s.owner_preset === 'dc-04-01').every((s) => s.on_duty_now === true));
});

test('v5 annotations: guard rails (no review yet, bad artifact, bad version, empty note)', () => {
  const { store } = freshStore();
  const v = store.createOrder({ intent: '做一组小红书图文种草：主题测试', task_family: '内容生产' });
  const id = v.order.id;
  expectCode(() => store.annotate(id, { note: '还没交付不能批注' }), 'NOTHING_TO_REVIEW');
  store.approvePlan(id, { allow_unpriced: true });
  store.wakePreset('dc-04-02', { reason: '图文排版', confirmed: true });
  const d = store.deliver(id, { step_id: 's1', title: '提纲', name: 's1.md', content: md('outline') });
  assert.equal(d.order.status, 'in_progress');
  expectCode(() => store.annotate(id, { note: '进度中先留言' }), 'INVALID_STATE');
  store.deliver(id, { step_id: 's2', title: '文案', name: 's2.md', content: md('copy') });
  store.deliver(id, { step_id: 's3', title: '排版', name: 's3.md', content: md('layout') });
  let ready = store.deliver(id, { step_id: 's4', title: '质检', name: 's4.md', content: md('qa') });
  assert.equal(ready.order.status, 'awaiting_acceptance');
  expectCode(() => store.annotate(id, { note: '   ' }), 'ANNOTATION_NOTE_REQUIRED');
  expectCode(() => store.annotate(id, { note: '改一下', artifact_id: 'AR-NOPE' }), 'ARTIFACT_NOT_FOUND');
  // wrong content type for the step / empty file
  expectCode(() => store.deliver(id, { step_id: 's2', title: '空', name: 'e.md', content: Buffer.alloc(0) }), 'DELIVERABLE_EMPTY');
  expectCode(() => store.deliver(id, { step_id: 'zz', title: 'x', name: 'x.md', content: md('x') }), 'STEP_NOT_FOUND');
  // first delivery needs plan approval
  const v2 = store.createOrder({ intent: '做一组小红书图文种草：主题测试 2', task_family: '内容生产' });
  expectCode(() => store.deliver(v2.order.id, { step_id: 's1', title: 'x', name: 'x.md', content: md('x') }), 'PLAN_NOT_APPROVED');
  // unknown artifact read
  expectCode(() => store.readArtifact(id, 'AR-NOPE'), 'ARTIFACT_NOT_FOUND');
  expectCode(() => store.getOrderView('V5-20260101-000000-abcdef'), 'ORDER_NOT_FOUND');
  expectCode(() => store.getOrderView('../etc/passwd'), 'ORDER_NOT_FOUND');
});

test('v5 steward CLI reads/writes the same store as the portal API', () => {
  const { store, dir } = freshStore();
  const orderRes = runCli(dir, ['order', '--intent', '做一组小红书图文种草：主题「睡前关机仪式」', '--title', 'CLI 发起的图文单', '--family', '内容生产', '--field', 'platform=小红书', '--field', 'product=Moonlit Hug', '--json']);
  assert.equal(orderRes.status, 0, orderRes.stderr);
  const created = JSON.parse(orderRes.stdout);
  assert.equal(created.order.source, 'chat');
  assert.equal(created.order.task_family, 'content');
  assert.equal(created.order.fields.length, 2);
  const id = created.order.id;

  // portal API/store sees the CLI-created order immediately
  assert.ok(store.listOrderViews().some((o) => o.id === id && o.source === 'chat'));
  assert.ok(store.stewardState().orders.some((o) => o.id === id));

  // list --json / show --json
  const listRes = runCli(dir, ['list', '--json']);
  assert.equal(listRes.status, 0, listRes.stderr);
  assert.ok(JSON.parse(listRes.stdout).orders.some((o) => o.id === id));
  const showRes = runCli(dir, ['show', '--order', id, '--json']);
  assert.equal(showRes.status, 0, showRes.stderr);
  assert.equal(JSON.parse(showRes.stdout).order.id, id);

  // deliver before approval fails with a clear gate, exit code 1
  const mdFile = path.join(dir, 's1.md');
  fs.writeFileSync(mdFile, '# v1\n\nCLI delivery\n', 'utf8');
  const early = runCli(dir, ['deliver', '--order', id, '--step', 's1', '--title', 'CLI 交付', '--file', mdFile]);
  assert.equal(early.status, 1);
  assert.match(early.stderr, /PLAN_NOT_APPROVED/);

  // founder approves (portal path) + wakes; CLI then delivers
  store.approvePlan(id, { allow_unpriced: true });
  store.wakePreset('dc-04-02', { reason: '图文排版', confirmed: true });
  const delRes = runCli(dir, ['deliver', '--order', id, '--step', 's1', '--title', 'CLI 交付', '--file', mdFile, '--json']);
  assert.equal(delRes.status, 0, delRes.stderr);
  const delivered = JSON.parse(delRes.stdout);
  assert.equal(delivered.order.artifacts.length, 1);
  assert.equal(delivered.order.status, 'in_progress');
  assert.equal(delivered.order.artifacts[0].version, 1);
  assert.equal(delivered.order.plan.steps[0].state, 'done');
  assert.equal(fs.readFileSync(path.join(store.dir, 'artifacts', id, delivered.order.artifacts[0].stored_name), 'utf8'), '# v1\n\nCLI delivery\n');
  // and the portal view reads that same artifact
  const raw = store.readArtifact(id, delivered.order.artifacts[0].id);
  assert.match(raw.buffer.toString('utf8'), /CLI delivery/);

  // cost via CLI with clear gate
  const costRes = runCli(dir, ['cost', '--order', id, '--cny', '1.5', '--note', '示例账单', '--json']);
  assert.equal(costRes.status, 0, costRes.stderr);
  const costed = JSON.parse(costRes.stdout);
  assert.equal(costed.order.budget.actual.cny, 1.5);
  assert.equal(costed.order.budget.actual.status, 'recorded');
  // unknown cost keeps 未确认 semantics
  const unknownRes = runCli(dir, ['cost', '--order', id, '--unknown', '--note', '账单未出', '--json']);
  assert.equal(unknownRes.status, 0, unknownRes.stderr);
  assert.equal(JSON.parse(unknownRes.stdout).order.budget.actual.status, 'unconfirmed');
});

test('v5 delivery: founder layer shows only accepted result files; ledger layer carries the internal record', () => {
  const { store } = freshStore();
  const pending = store.createOrder({ intent: '做一份上月差旅报销对账表', task_family: '经营财务' });
  let v = store.createOrder({ intent: '做一组小红书图文种草：主题「睡前关机仪式」', task_family: '内容生产' });
  const id = v.order.id;
  store.approvePlan(id, { allow_unpriced: true });
  store.wakePreset('dc-04-02', { reason: '图文排版', confirmed: true });
  for (const [step, label] of [['s1', '结构与提纲'], ['s2', '文案初稿'], ['s3', '多图排版说明'], ['s4', '合规检查']]) {
    v = store.deliver(id, { step_id: step, title: `v1 ${label}`, name: `${step}-v1.md`, content: md(label) });
  }
  assert.equal(v.order.status, 'awaiting_acceptance');

  // before acceptance: founder layer is empty, ledger already tracks the pending order
  let dv = store.deliveryView();
  assert.equal(dv.schema, 'armywan.v5.delivery.v1');
  assert.equal(dv.founder.count, 0);
  assert.equal(dv.ledger.count, 2);
  const pendingLedger = dv.ledger.orders.find((o) => o.order_id === pending.order.id);
  assert.equal(pendingLedger.status, 'awaiting_plan_approval');
  assert.equal(pendingLedger.status_label.length > 0, true);

  // annotate → v2 (only s2 is redelivered) → accept v2
  v = store.annotate(id, { note: '标题再短一点' });
  const s2v1 = v.order.artifacts.find((a) => a.step_id === 's2');
  v = store.deliver(id, { step_id: 's2', title: 'v2 文案（按批注修订）', name: 's2-v2.md', content: md('v2 文案'), summary: '回应批注' });
  v = store.accept(id, { version: 2 });
  assert.equal(v.order.status, 'completed');

  dv = store.deliveryView();
  assert.equal(dv.founder.count, 1);
  const item = dv.founder.items[0];
  assert.equal('order_id' in item, false, 'founder layer must not expose the internal order id');
  assert.equal(item.accepted_version, 2);
  // accepted result = latest deliverable of every step: s1 v1, s2 v2, s3 v1, s4 v1
  assert.equal(item.files.length, 4);
  const names = item.files.map((f) => f.file_name).sort();
  assert.deepEqual(names, ['s1-v1.md', 's2-v2.md', 's3-v1.md', 's4-v1.md']);
  assert.ok(names.includes('s2-v2.md'));
  assert.ok(!names.includes(s2v1.file_name));
  const f2 = item.files.find((f) => f.file_name === 's2-v2.md');
  assert.equal(f2.download_url, `/api/v5/orders/${id}/artifacts/${f2.id}/raw?download=1`);
  assert.equal(f2.url, `/api/v5/orders/${id}/artifacts/${f2.id}/raw`);

  // founder layer carries NO internal traces (sha, activity, cost, presets/models, annotations, order status)
  const founderBlob = JSON.stringify(dv.founder);
  for (const internal of ['sha256', 'activity', 'cost_entries', 'owner_preset', 'owner_model', 'annotations', 'budget', 'blockers', 'task_family_label', 'status_label']) {
    assert.equal(founderBlob.includes(internal), false, `founder layer must not include ${internal}`);
  }

  // ledger layer carries the full internal record for the same order
  const led = dv.ledger.orders.find((o) => o.order_id === id);
  assert.equal(led.status, 'completed');
  assert.equal(led.annotations.length, 1);
  assert.equal(led.annotations[0].note, '标题再短一点');
  // dc-12 (合规检查) now defaults to the deterministic qa_program_review
  // segment: it names no model, so owner_model is null for that step.
  assert.ok(led.steps.every((s) => s.owner_preset && (s.owner_model || s.owner_preset === 'dc-12')));
  assert.equal(led.artifacts.length, 5);
  assert.ok(led.artifacts.every((a) => /^[a-f0-9]{64}$/.test(a.sha256)));
  assert.ok(led.activity.length > 5);
  assert.equal(led.budget.cap_cny, 20);
  assert.equal(led.budget.frozen, false);
  assert.equal(dv.store.shared_with_portal_and_steward, true);

  // deliver layer is read-only: calling view twice changes nothing
  const before = fs.readFileSync(path.join(store.dir, 'orders', `${id}.json`), 'utf8');
  store.deliveryView();
  assert.equal(fs.readFileSync(path.join(store.dir, 'orders', `${id}.json`), 'utf8'), before);
});
