import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createManualWorkOrder, ManualIntakeError, newWorkOrderId } from '../packages/manual-delivery/index.mjs';
import { readControlDocs, evaluateFinalRequirements } from '../integrations/stage-control/control-plane.mjs';

test('manual work order records a real brief without any platform account data', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-manual-'));
  try {
    const docs = readControlDocs();
    const accounts = docs.accounts;
    assert.equal(accounts.collection_status, 'NOT_COLLECTED');
    assert.equal(accounts.accounts.length, 6);
    assert.ok(accounts.accounts.every((p) => !p.account_ref && !p.secret_ref));

    const brief = '把睡眠抱枕卖到北美；先做短视频脚本。\n我的品牌叫 VibeSoul，其余资料我稍后补。';
    const order = createManualWorkOrder({ brief, root, createdAt: new Date('2026-12-31T01:02:03Z') });
    assert.match(order.work_order_id, /^WO-20261231-010203-[a-f0-9]{6}$/);
    assert.equal(order.mode, 'manual_publish');
    assert.equal(order.account_information_required, false);
    assert.equal(order.platform_accounts_read_or_used, false);
    assert.equal(order.system_auto_publish_enabled, false);
    assert.equal(order.owner_manual_publish_required, true);
    assert.deepEqual(order.external_actions_performed, []);
    assert.equal(fs.readFileSync(order.files.request, 'utf8'), `${brief}\n`);
    assert.match(fs.readFileSync(order.files.work_order, 'utf8'), new RegExp(order.work_order_id));
    assert.match(fs.readFileSync(order.files.work_order, 'utf8'), /账号信息：\*\*不需要提供\*\*/);
    assert.match(fs.readFileSync(order.files.publish_checklist, 'utf8'), /我本人检查并点击最终发布/);
    assert.equal(JSON.parse(fs.readFileSync(order.files.intake, 'utf8')).mode, 'manual_publish');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('manual work order refuses blank briefs, unsafe ids and collisions without overwriting', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-manual-negative-'));
  try {
    assert.throws(() => createManualWorkOrder({ brief: '   ', root }), (error) => error instanceof ManualIntakeError && error.code === 'BRIEF_REQUIRED');
    assert.throws(() => createManualWorkOrder({ brief: '卖抱枕', root, id: '../escape' }), (error) => error.code === 'WORK_ORDER_ID_INVALID');
    assert.throws(() => createManualWorkOrder({ brief: '卖抱枕', root, createdAt: new Date('not-a-date') }), (error) => error instanceof ManualIntakeError && error.code === 'CREATED_AT_INVALID');
    assert.throws(() => createManualWorkOrder({ brief: '卖抱枕', root, id: newWorkOrderId(new Date('2026-12-31T01:02:03Z')), createdAt: 'not-a-date' }), (error) => error instanceof ManualIntakeError && error.code === 'CREATED_AT_INVALID');
    const id = newWorkOrderId(new Date('2026-12-31T01:02:03Z'));
    const first = createManualWorkOrder({ brief: '第一份需求', root, id });
    const requestBefore = fs.readFileSync(first.files.request, 'utf8');
    assert.throws(() => createManualWorkOrder({ brief: '不能覆盖的第一份需求', root, id }), (error) => error.code === 'WORK_ORDER_EXISTS');
    assert.equal(fs.readFileSync(first.files.request, 'utf8'), requestBefore);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('manual publishing is a separate operator mode and never releases automated production', () => {
  const report = evaluateFinalRequirements(readControlDocs());
  assert.equal(report.ready, false);
  assert.equal(report.verdict, 'BLOCKED');
  assert.equal(report.release.production_dispatch_allowed, false);
  assert.equal(report.release.external_publish_allowed, false);
  assert.equal(report.operator_modes.manual_publish.status, 'AVAILABLE_FOR_OWNER_MANUAL_PUBLISH');
  assert.equal(report.operator_modes.manual_publish.account_information_required, false);
  assert.equal(report.operator_modes.manual_publish.system_publishes, false);
  assert.equal(report.operator_modes.manual_publish.owner_does_final_publish, true);
  assert.equal(report.operator_modes.manual_publish.production_release_not_implied, true);
  assert.equal(report.operator_modes.automated_publish.status, 'BLOCKED');
});
