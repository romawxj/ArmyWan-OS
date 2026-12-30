import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRuntime, runtimeDoctor } from '../apps/runtime/index.mjs';
import { removeTree } from '../packages/recovery/fs-safe.mjs';
import { backupDatabase, checkDatabase, restoreBackup } from '../packages/recovery/backup.mjs';
import { evaluateMergeBaseline } from '../packages/recovery/merge-baseline.mjs';
import { REPO_ROOT, runLegacyMergeGate, scanLegacyResidue } from '../packages/recovery/legacy-paths.mjs';
import { assertCleanRelative, resolveDocumentReference, safeResolve } from '../packages/delivery/paths.mjs';
import { validateHtmlResources } from '../packages/delivery/validate.mjs';
import { buildManifest, scanTextualSafety, verifyDeliveryPackage } from '../packages/delivery/manifest.mjs';

const TEST_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-modular-tests-'));
after(() => { if (fs.existsSync(TEST_TMP)) removeTree(TEST_TMP); });
const subTmp = (name) => { const dir = path.join(TEST_TMP, name); fs.mkdirSync(dir, { recursive: true }); return dir; };
const ascii = (...parts) => parts.join('\\');
const withDeadline = (promise, ms, message) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms);
  promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
});

test('runtime doctor validates configs, migrations and reports every release flag closed', () => {
  const doctor = runtimeDoctor();
  assert.equal(doctor.ok, true);
  assert.equal(doctor.architecture, 'modular-monolith');
  assert.equal(doctor.all_flags_false, true);
  assert.equal(Object.keys(doctor.flags).length, 5);
  assert.ok(doctor.migrations.includes('001_modular_runtime.sql'));
  assert.ok(doctor.worker_pools >= 7);
  assert.equal(doctor.live_modified, false);
  assert.equal(doctor.verified_product_sources, 0);
});

test('DAG executes independent branches concurrently, joins on dependencies, and rejects cycles', async () => {
  const started = [];
  let releaseBoth;
  const bothStarted = new Promise((resolve) => { releaseBoth = resolve; });
  let joinDependencies = null;
  const handlers = {
    'branch-a': async () => { started.push('a'); if (started.length === 2) releaseBoth(); await withDeadline(bothStarted, 1500, 'branches did not overlap'); return { doc: 'A' }; },
    'branch-b': async () => { started.push('b'); if (started.length === 2) releaseBoth(); await withDeadline(bothStarted, 1500, 'branches did not overlap'); return { doc: 'B' }; },
    join: async (ctx) => { started.push('join'); joinDependencies = ctx.dependencies; return { joined: true }; },
  };
  const runtime = createRuntime({ handlers });
  try {
    const defined = runtime.engine.defineCase({
      caseId: 'CASE-DAG-001', productId: 'PROD-A', accountRef: 'ACCOUNT-A', title: 'DAG concurrency test',
      nodes: [
        { node_id: 'a', type: 'research', owner_role: 'researcher', pool: 'research-worker', handler: 'branch-a' },
        { node_id: 'b', type: 'research', owner_role: 'researcher', pool: 'research-worker', handler: 'branch-b' },
        { node_id: 'join', type: 'draft', owner_role: 'copywriter', pool: 'text-worker', handler: 'join', depends_on: ['a', 'b'] },
      ],
    });
    assert.equal(defined.case.status, 'created');
    assert.ok(defined.topo_order.indexOf('a') < defined.topo_order.indexOf('join'));
    assert.ok(defined.topo_order.indexOf('b') < defined.topo_order.indexOf('join'));
    const state = await runtime.engine.runCase('CASE-DAG-001');
    assert.equal(state.case.status, 'completed');
    assert.deepEqual(state.nodes.map((n) => [n.node_id, n.status]), [['a', 'succeeded'], ['b', 'succeeded'], ['join', 'succeeded']]);
    assert.deepEqual(joinDependencies, { a: { doc: 'A' }, b: { doc: 'B' } });
    assert.deepEqual(started.slice(0, 2).sort(), ['a', 'b']);
    assert.equal(started[2], 'join');
    assert.equal(runtime.engine.verifyAudit('CASE-DAG-001').ok, true);
    assert.throws(() => runtime.engine.defineCase({
      caseId: 'CASE-DAG-CYCLE', productId: 'PROD-A', title: 'cycle',
      nodes: [
        { node_id: 'a', type: 'research', owner_role: 'researcher', depends_on: ['b'] },
        { node_id: 'b', type: 'research', owner_role: 'researcher', depends_on: ['a'] },
      ],
    }), (error) => error.code === 'DAG_CYCLE');
  } finally { runtime.close(); }
});

test('a failed node retries locally while its recorded effect is replayed exactly once', async () => {
  let attempts = 0;
  let sideEffectCalls = 0;
  let lastReceipt = null;
  const runtime = createRuntime({
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 15))),
    handlers: {
      work: async ({ effect }) => {
        attempts += 1;
        lastReceipt = await effect('local.write', async () => { sideEffectCalls += 1; return { output: { artifact: 'one' }, costMicros: 0, tool: 'local-test' }; });
        if (attempts === 1) throw Object.assign(new Error('transient failure after local effect'), { retryable: true });
        return { receipt: lastReceipt, attempt: attempts };
      },
    },
  });
  try {
    runtime.engine.defineCase({
      caseId: 'CASE-RETRY-001', productId: 'PROD-A', title: 'local retry and effect replay',
      nodes: [{ node_id: 'work', type: 'draft', owner_role: 'copywriter', pool: 'text-worker', handler: 'work', retry_policy: { max_attempts: 2, base_delay_ms: 1 } }],
    });
    const state = await runtime.engine.runCase('CASE-RETRY-001');
    assert.equal(state.case.status, 'completed');
    assert.equal(state.nodes[0].status, 'succeeded');
    assert.equal(attempts, 2);
    assert.equal(sideEffectCalls, 1);
    assert.equal(lastReceipt.replayed, true);
    assert.equal(runtime.engine.listAttempts('CASE-RETRY-001', 'work').length, 2);
    assert.equal(runtime.db.prepare("SELECT COUNT(*) AS n FROM effects WHERE case_id='CASE-RETRY-001' AND status='done'").get().n, 1);
    assert.equal(runtime.engine.getCosts('CASE-RETRY-001').total_micros, 0);
    assert.equal(runtime.engine.verifyAudit('CASE-RETRY-001').ok, true);
    await runtime.engine.runCase('CASE-RETRY-001');
    assert.equal(attempts, 2, 'completed case must not rerun handlers');
    assert.equal(sideEffectCalls, 1);
  } finally { runtime.close(); }
});

test('paid and external publish actions are denied while staging flags are false', async () => {
  let publishHandled = 0;
  let paidHandled = 0;
  const runtime = createRuntime({ handlers: { pub: async () => { publishHandled += 1; return { published: true }; }, pay: async () => { paidHandled += 1; return { paid: true }; } } });
  try {
    assert.ok(Object.values(runtime.policy.policy.flags).every((flag) => flag === false));
    assert.throws(() => runtime.policy.authorizeAction('paid.call', { productId: 'PROD-A', accountRef: 'ACCOUNT-A', costMicros: 1 }), (error) => error.code === 'PAID_ACTIONS_DISABLED');
    assert.throws(() => runtime.policy.authorizeAction('external.publish', { productId: 'PROD-A', accountRef: 'ACCOUNT-A' }), (error) => error.code === 'EXTERNAL_PUBLISH_DISABLED');
    runtime.engine.defineCase({
      caseId: 'CASE-POLICY-PUBLISH', productId: 'PROD-A', accountRef: 'ACCOUNT-A', title: 'publish denial',
      nodes: [{ node_id: 'publish-one', type: 'publish', owner_role: 'publisher', handler: 'pub' }],
    });
    runtime.engine.defineCase({
      caseId: 'CASE-POLICY-PAID', productId: 'PROD-A', accountRef: 'ACCOUNT-A', title: 'paid denial',
      nodes: [{ node_id: 'paid-one', type: 'generate', owner_role: 'producer', handler: 'pay', cost_expected_micros: 5 }],
    });
    const publishState = await runtime.engine.runCase('CASE-POLICY-PUBLISH');
    const paidState = await runtime.engine.runCase('CASE-POLICY-PAID');
    assert.equal(publishState.case.status, 'blocked');
    assert.equal(publishState.nodes[0].status, 'blocked');
    assert.equal(publishState.nodes[0].error.code, 'EXTERNAL_PUBLISH_DISABLED');
    assert.equal(paidState.case.status, 'blocked');
    assert.equal(paidState.nodes[0].status, 'blocked');
    assert.equal(paidState.nodes[0].error.code, 'PAID_ACTIONS_DISABLED');
    assert.equal(publishHandled, 0);
    assert.equal(paidHandled, 0);
    assert.equal(runtime.engine.getCosts('CASE-POLICY-PAID').total_micros, 0);
    assert.equal(runtime.engine.verifyAudit('CASE-POLICY-PAID').ok, true);
  } finally { runtime.close(); }
});

test('pause survives a process-like close/open cycle and resumes from completed checkpoints only', async () => {
  const dir = subTmp('pause-resume');
  const dbPath = path.join(dir, 'state.sqlite');
  const caseId = 'CASE-PAUSE-001';
  let firstCalls = 0;
  let secondCalls = 0;
  let runtime = createRuntime({
    dbPath,
    handlers: {
      first: async () => { firstCalls += 1; runtime.engine.pauseCase(caseId); return { first: true }; },
      second: async () => { secondCalls += 1; return { second: true }; },
    },
  });
  runtime.engine.defineCase({
    caseId, productId: 'PROD-A', accountRef: 'ACCOUNT-A', title: 'pause and resume',
    nodes: [
      { node_id: 'first', type: 'research', owner_role: 'researcher', pool: 'research-worker', handler: 'first' },
      { node_id: 'second', type: 'draft', owner_role: 'copywriter', pool: 'text-worker', handler: 'second', depends_on: ['first'] },
    ],
  });
  const paused = await runtime.engine.runCase(caseId);
  assert.equal(paused.case.status, 'paused');
  assert.equal(paused.nodes.find((n) => n.node_id === 'first').status, 'succeeded');
  assert.notEqual(paused.nodes.find((n) => n.node_id === 'second').status, 'succeeded');
  assert.equal(firstCalls, 1);
  assert.equal(secondCalls, 0);
  assert.ok(runtime.engine.getCheckpoints(caseId).length >= 3);
  runtime.close();
  runtime = createRuntime({
    dbPath,
    handlers: {
      first: async () => { firstCalls += 1; return { first: true }; },
      second: async () => { secondCalls += 1; return { second: true }; },
    },
  });
  try {
    const resumed = await runtime.engine.resumeCase(caseId);
    assert.equal(resumed.case.status, 'completed');
    assert.deepEqual(resumed.nodes.map((n) => [n.node_id, n.status]), [['first', 'succeeded'], ['second', 'succeeded']]);
    assert.equal(firstCalls, 1, 'completed node must not rerun after recreation');
    assert.equal(secondCalls, 1);
    assert.equal(runtime.engine.listAttempts(caseId, 'first').length, 1);
    assert.equal(runtime.engine.listAttempts(caseId, 'second').length, 1);
    assert.equal(runtime.engine.verifyAudit(caseId).ok, true);
    await runtime.engine.runCase(caseId);
    assert.equal(firstCalls, 1);
    assert.equal(secondCalls, 1);
  } finally { runtime.close(); }
});

test('a stuck worker times out and a failed pool opens its circuit before draining more work', async () => {
  const timeoutRuntime = createRuntime({ handlers: { slow: async () => { await new Promise((resolve) => setTimeout(resolve, 80)); return { late: true }; } } });
  try {
    timeoutRuntime.engine.defineCase({
      caseId: 'CASE-TIMEOUT-001', productId: 'PROD-A', title: 'worker timeout',
      nodes: [{ node_id: 'slow', type: 'research', owner_role: 'researcher', pool: 'research-worker', handler: 'slow', timeout_ms: 20 }],
    });
    const state = await timeoutRuntime.engine.runCase('CASE-TIMEOUT-001');
    assert.equal(state.case.status, 'failed');
    assert.equal(state.nodes[0].status, 'failed');
    assert.equal(state.nodes[0].error.code, 'TASK_TIMEOUT');
    assert.equal(state.nodes[0].attempt_count, 1);
    assert.equal(timeoutRuntime.engine.verifyAudit('CASE-TIMEOUT-001').ok, true);
  } finally { timeoutRuntime.close(); }

  let nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
  const startTimes = [];
  const clockRuntime = createRuntime({
    poolLimits: { 'text-worker': 1 },
    clock: () => nowMs,
    now: () => new Date(nowMs).toISOString(),
    sleep: async (ms) => { nowMs += ms; },
    handlers: { fail: async () => { startTimes.push(nowMs); const error = new Error('simulated upstream failure'); error.retryable = false; throw error; } },
  });
  try {
    clockRuntime.engine.defineCase({
      caseId: 'CASE-CIRCUIT-001', productId: 'PROD-A', title: 'worker pool circuit breaker',
      nodes: ['one', 'two', 'three', 'four'].map((name) => ({ node_id: name, type: 'draft', owner_role: 'copywriter', pool: 'text-worker', handler: 'fail' })),
    });
    const state = await clockRuntime.engine.runCase('CASE-CIRCUIT-001');
    assert.equal(state.case.status, 'failed');
    assert.equal(startTimes.length, 4);
    assert.ok(startTimes[3] - startTimes[0] >= 60, `circuit did not delay the fourth worker: ${JSON.stringify(startTimes)}`);
    const poolState = clockRuntime.db.prepare("SELECT * FROM pool_state WHERE pool_name='text-worker'").get();
    assert.ok(poolState.consecutive_failures >= 3);
    assert.ok(poolState.opened_until !== null);
    assert.equal(clockRuntime.engine.verifyAudit('CASE-CIRCUIT-001').ok, true);
  } finally { clockRuntime.close(); }
});

test('products and accounts have isolated scoped cache entries and cannot share an idempotency key', async () => {
  let lookups = 0;
  const runtime = createRuntime({ handlers: {
    lookup: async ({ case: c, node }) => { lookups += 1; return { product: c.product_id, account: c.account_ref, brief: node.inputs.brief }; },
  } });
  try {
    const scopes = [
      ['CASE-SCOPE-A1', 'PROD-A', 'ACCOUNT-A1'],
      ['CASE-SCOPE-A2', 'PROD-A', 'ACCOUNT-A2'],
      ['CASE-SCOPE-B1', 'PROD-B', 'ACCOUNT-A1'],
    ];
    for (const [caseId, productId, accountRef] of scopes) {
      runtime.engine.defineCase({
        caseId, productId, accountRef, title: `scope ${caseId}`,
        nodes: [{ node_id: 'lookup', type: 'research', owner_role: 'researcher', pool: 'research-worker', handler: 'lookup', inputs: { brief: 'same brief' }, cache_policy: { enabled: true, prompt_version: 'v1', model_id: 'local-deterministic' } }],
      });
    }
    const states = await runtime.engine.runCases(scopes.map(([caseId]) => caseId));
    assert.equal(lookups, 3, 'different product/account scopes must miss each other\'s cache');
    for (let i = 0; i < scopes.length; i += 1) {
      const [caseId, productId, accountRef] = scopes[i];
      const node = states[i].nodes[0];
      assert.equal(states[i].case.status, 'completed');
      assert.equal(node.status, 'succeeded');
      const output = runtime.db.prepare('SELECT outputs_json FROM nodes WHERE case_id=? AND node_id=?').get(caseId, 'lookup');
      assert.deepEqual(JSON.parse(output.outputs_json), { product: productId, account: accountRef, brief: 'same brief' });
      assert.equal(runtime.engine.verifyAudit(caseId).ok, true);
    }
    const cacheRows = runtime.db.prepare("SELECT cache_key, case_id FROM content_cache WHERE node_id='lookup' ORDER BY case_id").all();
    assert.equal(cacheRows.length, 3);
    assert.equal(new Set(cacheRows.map((row) => row.cache_key)).size, 3);
    runtime.engine.defineCase({
      caseId: 'CASE-IDEMPOTENCY-A', productId: 'PROD-A', accountRef: 'ACCOUNT-A1', title: 'shared key owner',
      nodes: [{ node_id: 'one', type: 'research', owner_role: 'researcher', handler: 'lookup', idempotency_key: 'SHARED-IDEMPOTENCY-KEY-01' }],
    });
    assert.throws(() => runtime.engine.defineCase({
      caseId: 'CASE-IDEMPOTENCY-B', productId: 'PROD-B', accountRef: 'ACCOUNT-A1', title: 'shared key reuse is rejected',
      nodes: [{ node_id: 'one', type: 'research', owner_role: 'researcher', handler: 'lookup', idempotency_key: 'SHARED-IDEMPOTENCY-KEY-01' }],
    }), (error) => error.code === 'IDEMPOTENCY_KEY_REUSED');
  } finally { runtime.close(); }
});

test('corrupt SQLite state is detected, quarantined and restored from a verified backup', async () => {
  const dir = subTmp('database-recovery');
  const dbPath = path.join(dir, 'state.sqlite');
  const backupPath = path.join(dir, 'backup.sqlite');
  const caseId = 'CASE-RECOVER-001';
  let runtime = createRuntime({ dbPath, handlers: { work: async () => ({ stable: true }) } });
  runtime.engine.defineCase({
    caseId, productId: 'PROD-A', title: 'recovery seed',
    nodes: [{ node_id: 'work', type: 'research', owner_role: 'researcher', handler: 'work' }],
  });
  assert.equal((await runtime.engine.runCase(caseId)).case.status, 'completed');
  runtime.close();
  const backup = backupDatabase(dbPath, backupPath);
  assert.equal(backup.backup, true);
  assert.equal(checkDatabase(backupPath).ok, true);

  const tampered = path.join(dir, 'tampered.sqlite');
  fs.copyFileSync(backupPath, tampered);
  fs.copyFileSync(`${backupPath}.json`, `${tampered}.json`);
  fs.appendFileSync(tampered, Buffer.from('tampered-byte'));
  assert.throws(() => restoreBackup(tampered, dbPath), /BACKUP_CHECKSUM_MISMATCH/);

  fs.writeFileSync(dbPath, Buffer.from('this is not a valid SQLite database', 'utf8'));
  assert.equal(checkDatabase(dbPath).ok, false);
  const restored = restoreBackup(backupPath, dbPath);
  assert.equal(restored.restored, dbPath);
  assert.ok(restored.quarantined && fs.existsSync(restored.quarantined));
  assert.match(path.basename(restored.quarantined), /^state\.sqlite\.corrupt-/);
  assert.equal(checkDatabase(dbPath).ok, true);
  runtime = createRuntime({ dbPath });
  try {
    const state = runtime.engine.getCase(caseId);
    assert.equal(state.case.status, 'completed');
    assert.equal(state.nodes[0].status, 'succeeded');
    assert.equal(runtime.engine.verifyAudit(caseId).ok, true);
  } finally { runtime.close(); }
});

test('HTML and path guards reject traversal, unknown or remote resources and embedded documents', () => {
  const allowed = new Set(['report.md', 'assets/cover.png']);
  assert.equal(validateHtmlResources('<!doctype html><a href="./report.md">source</a><img src="assets/cover.png" alt="cover">', { allowedResources: allowed }), true);
  const rejected = [
    '<script src="https://unknown.example/x.js"></script>',
    '<img src="https://unknown.example/x.png">',
    '<img src="mailto:boss@example.test">',
    '<img src="assets/unregistered.png">',
    '<iframe src="https://unknown.example/"></iframe>',
    '<style>@import url("./report.md");</style>',
  ];
  for (const html of rejected) assert.throws(() => validateHtmlResources(html, { allowedResources: allowed }), (error) => error.code === 'HTML_RESOURCE_POLICY_VIOLATION', html);
  assert.throws(() => validateHtmlResources('<img src="../../secret.txt">', { fromFile: 'pages/report.html', allowedResources: allowed }), /traversal outside package root/);
  assert.throws(() => validateHtmlResources('<img src="../%2e%2e/secret.txt">', { fromFile: 'pages/report.html', allowedResources: allowed }), /HTML_RESOURCE_POLICY_VIOLATION/);
  assert.throws(() => resolveDocumentReference('..%2f..%2fsecret.txt', 'pages/report.html'), /traversal outside package root/);
  assert.throws(() => resolveDocumentReference('file:///report.md', 'report.html'), /forbidden/);
  assert.throws(() => assertCleanRelative('../escape.txt'));
  assert.throws(() => assertCleanRelative('/etc/passwd'));
  assert.throws(() => assertCleanRelative('assets\\cover.png'));
  assert.throws(() => safeResolve(TEST_TMP, '../outside.txt'));
});

test('manifest verifier is transport-local, hash-sensitive, version-preserving, and detects unsafe content', () => {
  const fixture = (name) => {
    const root = subTmp(name);
    fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(root, 'report.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>离线交付</title><style>body{font-family:sans-serif}</style><h1>离线交付</h1><a href="./report.md">源文档</a><img src="assets/cover.png" alt="cover">');
    fs.writeFileSync(path.join(root, 'report.md'), '# 离线交付\n\n同一内容的源文档。\n');
    fs.writeFileSync(path.join(root, 'assets', 'cover.png'), Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]));
    fs.writeFileSync(path.join(root, 'index.json'), JSON.stringify({ schema: 'armywan.delivery-index.v1', entry: 'report.html', generated_at: '2026-12-30T00:00:00.000Z' }) + '\n');
    buildManifest({ root, caseId: 'CASE-UNIT-001', packageId: 'PKG-UNIT-001', title: '离线交付单元测试', generatedAt: '2026-12-30T00:00:00.000Z', metadata: {
      'report.html': { role: 'reader' }, 'report.md': { role: 'source' }, 'assets/cover.png': { role: 'image' }, 'index.json': { role: 'index' },
    } });
    return root;
  };

  const clean = fixture('manifest-clean');
  const first = verifyDeliveryPackage(clean);
  assert.equal(first.ok, true, JSON.stringify(first.issues));
  assert.equal(first.file_count, 4);
  fs.writeFileSync(path.join(clean, 'assets', '_draft.tmp'), 'temporary');
  const residueCheck = verifyDeliveryPackage(clean);
  assert.equal(residueCheck.ok, false);
  assert.ok(residueCheck.issues.some((i) => i.code === 'TEMPORARY_OR_JUNK_FILE' && i.path === 'assets/_draft.tmp'));
  assert.ok(residueCheck.issues.some((i) => i.code === 'UNREGISTERED_FILE' && i.path === 'assets/_draft.tmp'));
  assert.throws(() => buildManifest({ root: clean, caseId: 'CASE-UNIT-001', packageId: 'PKG-UNIT-001', title: 'unwanted residue' }), /forbidden temporary\/junk\/intermediate member/);
  removeTree(path.join(clean, 'assets', '_draft.tmp'));

  const oldBytes = fs.readFileSync(path.join(clean, 'assets', 'cover.png'));
  const oldHash = JSON.parse(fs.readFileSync(path.join(clean, 'manifest.json'), 'utf8')).files.find((f) => f.path === 'assets/cover.png').sha256;
  fs.writeFileSync(path.join(clean, 'assets', 'cover.png'), Buffer.from([137, 80, 78, 71, 9, 8, 7, 6]));
  const tampered = verifyDeliveryPackage(clean);
  assert.equal(tampered.ok, false);
  assert.ok(tampered.issues.some((i) => i.code === 'HASH_MISMATCH' && i.path === 'assets/cover.png'));
  fs.writeFileSync(path.join(clean, 'assets', 'cover-v1.png'), oldBytes);
  const rebuild = buildManifest({ root: clean, caseId: 'CASE-UNIT-001', packageId: 'PKG-UNIT-001', title: '离线交付单元测试', generatedAt: '2026-12-30T00:01:00.000Z', metadata: {
    'report.html': { role: 'reader' }, 'report.md': { role: 'source' }, 'assets/cover.png': { role: 'image' }, 'assets/cover-v1.png': { role: 'image' }, 'index.json': { role: 'index' },
  } });
  assert.notEqual(rebuild.manifest_sha256, first.manifest_sha256);
  const next = verifyDeliveryPackage(clean);
  assert.equal(next.ok, true, JSON.stringify(next.issues));
  const newHash = rebuild.manifest.files.find((f) => f.path === 'assets/cover.png').sha256;
  assert.notEqual(newHash, oldHash);
  assert.ok(rebuild.manifest.files.some((f) => f.path === 'assets/cover-v1.png'), 'historical version remains addressable');

  const remote = fixture('manifest-remote');
  fs.writeFileSync(path.join(remote, 'report.html'), '<!doctype html><img src="https://unregistered.example/remote.png" alt="remote">');
  buildManifest({ root: remote, caseId: 'CASE-UNIT-002', packageId: 'PKG-UNIT-002', title: '远端资源负例' });
  const remoteCheck = verifyDeliveryPackage(remote);
  assert.equal(remoteCheck.ok, false);
  assert.ok(remoteCheck.issues.some((i) => i.code === 'HTML_RESOURCE_POLICY_VIOLATION'));

  const absolute = ascii('C:', 'Users', 'Alice', 'private.txt');
  const issues = scanTextualSafety('report.md', `password: "supersecret123"\n${absolute}\ncopy from /tmp/work/file\nfile:///payload\n`);
  const codes = new Set(issues.map((i) => i.code));
  for (const code of ['ABSOLUTE_PATH', 'SECRET_ASSIGNMENT', 'TEMP_OR_PROFILE_PATH', 'FILE_OR_TEMP_URI']) assert.ok(codes.has(code), `missing ${code}: ${[...codes]}`);
});

test('linked worktree baseline blocks a stale branch until it contains the latest main', () => {
  const root = subTmp('baseline-repo');
  const git = (args) => {
    const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'ArmyWan Test']);
  git(['config', 'user.email', 'armywan-test@example.invalid']);
  git(['config', 'commit.gpgsign', 'false']);
  fs.writeFileSync(path.join(root, 'base.txt'), 'base\n');
  git(['add', 'base.txt']);
  git(['commit', '-m', 'base']);
  git(['checkout', '-b', 'feature']);
  fs.writeFileSync(path.join(root, 'feature.txt'), 'feature\n');
  git(['add', 'feature.txt']);
  git(['commit', '-m', 'feature work']);
  assert.equal(evaluateMergeBaseline({ root }).ok, true);
  git(['checkout', 'main']);
  fs.writeFileSync(path.join(root, 'main-hotfix.txt'), 'latest main\n');
  git(['add', 'main-hotfix.txt']);
  git(['commit', '-m', 'main advances']);
  git(['checkout', 'feature']);
  const stale = evaluateMergeBaseline({ root });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'BASELINE_STALE');
  assert.equal(stale.main_is_ancestor_of_head, false);
  git(['rebase', 'main']);
  const fresh = evaluateMergeBaseline({ root });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.code, 'BASELINE_CURRENT');
  assert.equal(fresh.merge_base, fresh.main_commit);
  assert.equal(evaluateMergeBaseline({ root, main: 'does-not-exist' }).code, 'BASELINE_REF_UNRESOLVED');
});

test('legacy path map and residue gate reject old-family imports and temporary artifacts', () => {
  const gate = runLegacyMergeGate({ root: REPO_ROOT });
  assert.equal(gate.ok, true);
  assert.ok(gate.registry.entries >= 8);
  assert.equal(gate.registry.by_status.blocked >= 1, true);
  const fixture = subTmp('legacy-gate');
  fs.mkdirSync(path.join(fixture, 'packages', 'domain'), { recursive: true });
  fs.mkdirSync(path.join(fixture, 'deliverables', 'sample', '03-视频资产'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'packages', 'domain', 'bad.mjs'), "import { ledger } from '../../core/ledger.mjs';\n");
  fs.writeFileSync(path.join(fixture, 'deliverables', 'sample', '03-视频资产', '_storyboard-render.html'), 'intermediate');
  fs.writeFileSync(path.join(fixture, 'deliverables', 'sample', '03-视频资产', 'contact-sheet.jpg.normalized.jpg'), 'intermediate');
  const bad = scanLegacyResidue({ root: fixture, files: [
    'packages/domain/bad.mjs',
    'deliverables/sample/03-视频资产/_storyboard-render.html',
    'deliverables/sample/03-视频资产/contact-sheet.jpg.normalized.jpg',
  ] });
  assert.equal(bad.ok, false);
  assert.deepEqual(new Set(bad.violations.map((v) => v.code)), new Set(['LEGACY_IMPORT', 'TEMP_RESIDUE']));
  const clean = scanLegacyResidue({ root: fixture, files: ['packages/domain/good.mjs'] });
  assert.equal(clean.ok, true);
});

test('generated staging delivery package and offline evidence are present and consistent', { skip: !fs.existsSync(path.join(REPO_ROOT, 'evidence', 'delivery-evidence.json')) }, () => {
  const packageRoot = path.join(REPO_ROOT, 'deliverables', 'CASE-20261230-001-睡眠抱枕传播');
  const evidenceFile = path.join(REPO_ROOT, 'evidence', 'delivery-evidence.json');
  const verified = verifyDeliveryPackage(packageRoot, { requireRoles: ['reader', 'print_pdf', 'source', 'index', 'image', 'video', 'audio', 'subtitle', 'evidence'] });
  assert.equal(verified.ok, true, JSON.stringify(verified.issues));
  const evidence = JSON.parse(fs.readFileSync(evidenceFile, 'utf8'));
  assert.equal(evidence.case_status, 'completed');
  assert.equal(evidence.publish_status, 'not_performed');
  assert.equal(evidence.assertions.staging_not_published, true);
  assert.ok(Object.values(evidence.release_flags).every((flag) => flag === false));
  assert.equal(evidence.assertions.no_remote_resources, true);
  assert.equal(evidence.assertions.no_temporary_package_members, true);
  assert.equal(evidence.offline.ok, true);
  assert.equal(evidence.offline.relocated_copy, true);
  assert.equal(evidence.offline.remote_requests, 0);
  assert.ok(evidence.offline.desktop.bytes > 0 && evidence.offline.mobile.bytes > 0);
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'evidence', evidence.offline.desktop.screenshot)));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'evidence', evidence.offline.mobile.screenshot)));
  assert.ok(evidence.performance.total_wall_ms > 0);
  assert.equal(evidence.performance.paid_calls, 0);
  assert.equal(evidence.performance.model_cost_micros, 0);
  assert.ok(evidence.performance.node_durations.length >= 10);
  const evidenceText = JSON.stringify(evidence);
  assert.equal(/(^|[^A-Za-z])[A-Za-z]:[\\/]/.test(evidenceText), false, 'evidence must not leak machine-specific drive paths');
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'manifest.json'), 'utf8'));
  assert.ok(manifest.files.some((f) => f.path === '02-图文资产/poster-01.png'));
  assert.ok(manifest.files.some((f) => f.path === '02-图文资产/poster-02.png' && f.variant_id && f.parent_asset_id));
  assert.ok(manifest.files.some((f) => f.path === '03-视频资产/preview.mp4'));
  assert.ok(manifest.files.some((f) => f.path === '04-音频资产/voiceover.mp3'));
  assert.ok(manifest.files.some((f) => f.path === '05-平台版本/douyin/metadata.json'));
  assert.ok(manifest.files.some((f) => f.role === 'print_pdf'));
  assert.ok(manifest.files.some((f) => f.role === 'source'));
  assert.ok(manifest.files.every((f) => !/(^|\/)(?:_|\.[^/])|[.](?:tmp|part|bak|normalized|partial|render|swp)$/i.test(f.path)));
});
