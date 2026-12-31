import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDeliverables, parseLedger } from '../apps/portal/deliverables.mjs';
import { createPortalServer } from '../apps/portal/index.mjs';

const NOW = new Date('2026-12-31T07:00:00.000Z');
const STUB_RUNTIME = {
  observed_runtime: 'test', detected_version: null, targeting: {
    stage: 'staging-isolated-only', live_profile_switch_allowed: false, production_dispatch_allowed: false,
  }, rollout: { dispatch_allowed: false, reason: 'test' }, adapters: [],
};
const STUB_REPOSITORY = { name: 'armywan-deliverables-test', version: 'test', branch: null, commit: null, subject: null, clean: null };

function write(file, content = '') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function makeFixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-deliverables-'));
  const root = path.join(base, 'portal');
  const orgRoot = path.join(base, 'org');
  const worktreesRoot = path.join(base, 'worktrees');
  fs.mkdirSync(root, { recursive: true });
  write(path.join(root, 'package.json'), JSON.stringify({ name: 'armywan-deliverables-test', version: '1.0.0' }));

  const row = (id, title, owner, status, verdict) => `| \`${id}\` | RQ 需求 | 创始人 | 做${title} | ${owner} | E:/demo/${id}-${title} | 2026-12-31 | plan | products | ${status} | ${verdict} |`;
  write(path.join(orgRoot, 'org', 'knowledge', '05-台账.md'), [
    '# 台账', '',
    '| 单号 | 类型 | 需求方 | 要什么 | 唯一负责 | 交付路径 | 期限 | 计划 | 产品 | 状态 | 独立复核 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    row('RQ-20261231-01-DEMO', '已完成任务', '顾言（DC-04 市场经理）', '已完成', '通过'),
    row('RQ-20261231-02-DEMO', '被退回任务', 'DC-16-01 编导（视频组）', '进行中', '不通过：事实错误，退回'),
    row('RQ-20261231-03-DEMO', '仅在台账登记', '柳策（DC-02 产品经理）', '已完成', '通过'),
    '', '| RQ-NOT-A-CASE | malformed |', '',
  ].join('\n'));

  const doneDir = path.join(orgRoot, 'org', 'deliverables', 'DEMO', 'RQ-20261231-01-DEMO-已完成任务');
  write(path.join(doneDir, '01_主报告.md'), '# 主报告\n\n最终已验收内容。\n');
  write(path.join(doneDir, '02_附件.bin'), Buffer.from([0, 1, 2, 3]));
  write(path.join(orgRoot, 'org', 'deliverables', 'DEMO', 'RQ-20261231-04-未登记任务', '01_说明.txt'), '未在台账登记的交付物。');

  const draftDir = path.join(worktreesRoot, 'RQ-20261231-02-DEMO', 'org', 'deliverables', 'DEMO', 'RQ-20261231-02-DEMO-被退回任务');
  write(path.join(draftDir, '01_待返工稿.md'), '# 草稿 v01\n\n尚有事实错误，未通过复核。\n');
  write(path.join(draftDir, '02_预览.html'), '<script>window.__unsafe = true</script><h1>纯文本预览测试</h1>');
  write(path.join(worktreesRoot, 'RQ-20261231-02-DEMO', '.git', 'config'), 'not part of deliverables');

  const reader = createDeliverables({ root, orgRoot, worktreesRoot, now: () => NOW });
  return { base, root, orgRoot, worktreesRoot, reader, doneDir, draftDir };
}

test('deliverables merges main results, worktree drafts and ledger status without exposing internals', () => {
  const f = makeFixture();
  try {
    const rows = parseLedger(path.join(f.orgRoot, 'org', 'knowledge', '05-台账.md'));
    assert.equal(rows.length, 3);
    assert.equal(rows[0].ownerCode, 'DC-04');
    assert.equal(rows[0].ownerName, '顾言');
    assert.equal(rows[0].request, '做已完成任务');

    const state = f.reader.getState();
    assert.equal(state.generatedAt, NOW.toISOString());
    assert.deepEqual(state.warnings, []);
    assert.deepEqual(state.summary, {
      total: 3, done: 1, inProgress: 0, rework: 1, unknown: 1, ledgerOnly: 1, files: 5, draftCases: 1, draftFiles: 2,
    });

    const done = state.cases.find((item) => item.baseId === 'RQ-20261231-01');
    assert.equal(done.caseId, 'RQ-20261231-01-DEMO');
    assert.equal(done.title, '已完成任务');
    assert.equal(done.status, 'done');
    assert.equal(done.awaitingAcceptance, false);
    assert.deepEqual(done.sources.map((source) => [source.scope, source.fileCount]), [['main', 2]]);
    assert.equal(done.files[0].token !== undefined, true);

    const draft = state.cases.find((item) => item.baseId === 'RQ-20261231-02');
    assert.equal(draft.title, '被退回任务');
    assert.equal(draft.status, 'rework');
    assert.equal(draft.statusLabel, '复核未通过 · 待返工');
    assert.equal(draft.awaitingAcceptance, true);
    assert.deepEqual(draft.sources.map((source) => [source.scope, source.fileCount]), [['worktree', 2]]);
    assert.equal(draft.files.some((file) => file.relativePath === '.git/config'), false);
    assert.match(draft.files.find((file) => file.ext === '.html').token, /^[A-Za-z0-9_-]+$/);

    const unlisted = state.cases.find((item) => item.baseId === 'RQ-20261231-04');
    assert.equal(unlisted.status, 'unknown');
    assert.equal(unlisted.ownerName, '台账未登记');
    assert.equal(unlisted.title, '未登记任务');
    assert.equal(state.cases.some((item) => item.caseId === 'RQ-20261231-03-DEMO'), false);

    const markdown = draft.files.find((file) => file.ext === '.md');
    const preview = f.reader.readPreview(markdown.token);
    assert.equal(preview.name, '01_待返工稿.md');
    assert.match(preview.text, /未通过复核/);
    const binary = done.files.find((file) => file.ext === '.bin');
    assert.equal(binary.previewable, false);
    assert.equal(binary.token, null);
    f.reader.getState();
    assert.match(f.reader.readPreview(markdown.token).text, /未通过复核/, 'tokens stay valid when the same keyed file is re-indexed');
  } finally {
    fs.rmSync(f.base, { recursive: true, force: true });
  }
});

test('deliverables fails soft with actionable warnings and preview errors', async () => {
  const f = makeFixture();
  try {
    const missing = createDeliverables({
      root: f.root, orgRoot: path.join(f.base, 'missing-org'), worktreesRoot: path.join(f.base, 'missing-worktrees'), now: () => NOW,
    });
    const empty = missing.getState();
    assert.equal(empty.summary.total, 0);
    assert.equal(empty.warnings.length, 2);
    assert.throws(() => missing.readPreview('bad'), (error) => error.code === 'FILE_NOT_FOUND');

    const portal = createPortalServer({
      root: f.root, port: 0, detectRuntime: false, detectGit: false, runtime: STUB_RUNTIME, repository: STUB_REPOSITORY,
      deliverablesReader: f.reader, now: () => NOW,
    });
    await new Promise((resolve) => portal.server.listen(0, '127.0.0.1', resolve));
    const { port } = portal.server.address();
    const base = `http://127.0.0.1:${port}`;
    try {
      const stateResponse = await fetch(`${base}/api/deliverables`, { headers: { Host: `127.0.0.1:${port}` } });
      assert.equal(stateResponse.status, 200);
      const payload = await stateResponse.json();
      assert.equal(payload.ok, true);
      assert.equal(payload.state.summary.total, 3);
      const file = payload.state.cases.flatMap((item) => item.files).find((entry) => entry.name === '01_主报告.md');
      const previewResponse = await fetch(`${base}/api/deliverables/file?token=${encodeURIComponent(file.token)}`);
      assert.equal(previewResponse.status, 200);
      const preview = await previewResponse.json();
      assert.match(preview.result.text, /最终已验收内容/);
      const badResponse = await fetch(`${base}/api/deliverables/file?token=unrecognised`);
      assert.equal(badResponse.status, 404);
      assert.equal((await badResponse.json()).error.code, 'FILE_NOT_FOUND');
      const postResponse = await fetch(`${base}/api/deliverables`, { method: 'POST' });
      assert.equal(postResponse.status, 403);
    } finally {
      await new Promise((resolve) => { portal.server.close(resolve); portal.server.closeAllConnections?.(); });
    }
  } finally {
    fs.rmSync(f.base, { recursive: true, force: true });
  }
});
