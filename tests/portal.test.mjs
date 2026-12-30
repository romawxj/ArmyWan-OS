import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  PREFERENCES_SCHEMA, PREFERENCES_FILE, WORKER_POOLS_FILE, PortalSettingsError,
  freshPreferences, readPreferences, updatePreferences, validateEditablePreferences,
  composeBrief, updateWorkerPools,
} from '../apps/portal/settings.mjs';
import { createPortalServer } from '../apps/portal/index.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const NOW = new Date('2026-12-30T13:00:00.000Z');
const STUB_RUNTIME = {
  observed_runtime: 'test', detected_version: null, targeting: {
    stage: 'staging-isolated-only', live_profile_switch_allowed: false, production_dispatch_allowed: false,
  }, rollout: { dispatch_allowed: false, reason: 'test' }, adapters: [],
};
const STUB_REPOSITORY = { name: 'armywan-portal-test', version: 'test', branch: null, commit: null, subject: null, clean: null };

function makeTempRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-portal-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'armywan-portal-test', version: '1.0.0' }));
  fs.mkdirSync(path.join(root, 'policies'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'policies/worker-pools.yaml'), path.join(root, 'policies/worker-pools.yaml'));
  return root;
}

function editablePreferences(overrides = {}) {
  return {
    address_as: '老板', workspace_label: 'ArmyWan 军团', default_goal: 'content_acquisition',
    preferred_platforms: ['xiaohongshu'], preferred_formats: ['short_video', 'image_text'],
    default_tone: 'warm_practical', cta_preference: '先看评论区的常见问题', ...overrides,
  };
}

function poolEdits(root) {
  return YAML.parse(fs.readFileSync(path.join(root, WORKER_POOLS_FILE), 'utf8')).pools
    .map(({ name, concurrency, timeout_ms }) => ({ name, concurrency, timeout_ms }));
}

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
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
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

test('preference defaults, validation and YAML round-trip stay narrow and atomic', () => {
  const root = makeTempRoot();
  try {
    assert.deepEqual(readPreferences(root), freshPreferences());
    const input = editablePreferences({ address_as: '  小王  ', workspace_label: '  小王的内容工作室  ', preferred_platforms: ['xiaohongshu', 'douyin'] });
    const saved = updatePreferences(root, input, { now: NOW });
    assert.equal(saved.schema, PREFERENCES_SCHEMA);
    assert.equal(saved.version, 1);
    assert.equal(saved.updated_at, NOW.toISOString());
    assert.equal(saved.address_as, '小王');
    assert.equal(saved.workspace_label, '小王的内容工作室');
    assert.deepEqual(saved.preferred_platforms, ['xiaohongshu', 'douyin']);
    assert.deepEqual(readPreferences(root), saved);
    const text = fs.readFileSync(path.join(root, PREFERENCES_FILE), 'utf8');
    assert.match(text, /armywan\.portal-preferences\.v1/);
    assert.deepEqual(Object.keys(YAML.parse(text)).sort(), [
      'address_as', 'cta_preference', 'default_goal', 'default_tone', 'preferred_formats',
      'preferred_platforms', 'schema', 'updated_at', 'version', 'workspace_label',
    ]);
    assert.deepEqual(fs.readdirSync(path.join(root, 'config')).filter((name) => name.endsWith('.tmp')), []);

    const before = fs.readFileSync(path.join(root, PREFERENCES_FILE), 'utf8');
    const invalid = [
      { ...input, api_key: 'must-not-be-written' },
      { ...input, schema: 'evil' },
      { ...input, address_as: '老板\n第二行' },
      { ...input, address_as: '' },
      { ...input, address_as: 'x'.repeat(17) },
      { ...input, preferred_platforms: ['wechat', 'wechat'] },
      { ...input, preferred_platforms: ['unknown'] },
      { ...input, default_goal: 'unknown' },
      { ...input, default_tone: 'loud' },
      { ...input, cta_preference: 'x'.repeat(121) },
      (({ address_as, ...rest }) => rest)(input),
    ];
    for (const candidate of invalid) {
      assert.throws(() => updatePreferences(root, candidate, { now: NOW }), (error) => error instanceof PortalSettingsError && error.code === 'PREFERENCES_INVALID');
    }
    assert.equal(fs.readFileSync(path.join(root, PREFERENCES_FILE), 'utf8'), before);
    assert.deepEqual(readPreferences(root), saved);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('manual brief composition carries communication preferences but no platform authorization', () => {
  const prefs = { ...freshPreferences(), ...editablePreferences({ address_as: '小王', preferred_platforms: ['xiaohongshu'], cta_preference: '留言说说你的困扰' }) };
  const composed = composeBrief('  我想把一款睡眠喷雾先介绍给经常熬夜的女性。  ', prefs);
  assert.ok(composed.startsWith('我想把一款睡眠喷雾先介绍给经常熬夜的女性。'));
  assert.match(composed, /【来自军团控制台的工作偏好｜仅作沟通参考】/);
  assert.match(composed, /称呼：小王/);
  assert.match(composed, /优先平台：小红书/);
  assert.match(composed, /希望读者下一步：留言说说你的困扰/);
  assert.match(composed, /偏好不计为平台授权；系统仍不登录、不自动发布、不读取平台账号。/);
  assert.throws(() => composeBrief('   ', prefs), (error) => error.code === 'BRIEF_REQUIRED');
  assert.throws(() => composeBrief('x'.repeat(20000), prefs), (error) => error.code === 'BRIEF_TOO_LONG');
  assert.ok(validateEditablePreferences(editablePreferences()).preferred_formats.length === 2);
});

test('worker-pool edit changes only allowed limits of existing pools and rejects widening', () => {
  const root = makeTempRoot();
  try {
    const file = path.join(root, WORKER_POOLS_FILE);
    const originalText = fs.readFileSync(file, 'utf8');
    const original = YAML.parse(originalText);
    const edits = poolEdits(root);
    const updatedEdits = edits.map((item, index) => index === 0 ? { ...item, concurrency: 2, timeout_ms: 45000 } : item);
    const updated = updateWorkerPools(root, updatedEdits);
    assert.equal(updated[0].concurrency, 2);
    assert.equal(updated[0].timeout_ms, 45000);
    assert.deepEqual(updated[0].circuit_breaker, original.pools[0].circuit_breaker);
    assert.deepEqual(updated.slice(1), original.pools.slice(1));
    const stored = YAML.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stored.schema, original.schema);
    assert.equal(stored.version, original.version);
    assert.deepEqual(stored.policies ?? null, original.policies ?? null);
    for (let index = 0; index < original.pools.length; index += 1) {
      for (const key of Object.keys(original.pools[index])) {
        if (index === 0 && ['concurrency', 'timeout_ms'].includes(key)) continue;
        assert.deepEqual(stored.pools[index][key], original.pools[index][key]);
      }
    }
    assert.deepEqual(fs.readdirSync(path.join(root, 'policies')).filter((name) => name.endsWith('.tmp')), []);

    const beforeInvalid = fs.readFileSync(file, 'utf8');
    const invalidInputs = [
      [...edits, { name: 'new-worker', concurrency: 1, timeout_ms: 1000 }],
      edits.slice(1),
      [{ ...edits[0], concurrency: 2, timeout_ms: 45000, circuit_breaker: { failure_threshold: 99, cooldown_ms: 1 } }, ...edits.slice(1)],
      edits.map((item, index) => index === 0 ? { ...item, concurrency: 0 } : item),
      edits.map((item, index) => index === 0 ? { ...item, concurrency: 17 } : item),
      edits.map((item, index) => index === 0 ? { ...item, concurrency: 1.5 } : item),
      edits.map((item, index) => index === 0 ? { ...item, timeout_ms: 999 } : item),
      edits.map((item, index) => index === 0 ? { ...item, timeout_ms: 600001 } : item),
      edits.map((item, index) => index === 0 ? { ...item, name: 'unknown-worker' } : item),
      edits.map((item, index) => index === 1 ? { ...item, name: edits[0].name } : item),
      'not-an-array',
    ];
    for (const candidate of invalidInputs) {
      assert.throws(() => updateWorkerPools(root, candidate), (error) => error instanceof PortalSettingsError && error.code === 'WORKER_POOLS_INVALID');
    }
    assert.equal(fs.readFileSync(file, 'utf8'), beforeInvalid);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('local HTTP service enforces same-origin, CSRF, JSON and size rules and persists only allowed writes', async () => {
  const root = makeTempRoot();
  const portal = createPortalServer({
    root, workOrdersDir: path.join(root, 'work-orders'), runtime: STUB_RUNTIME, repository: STUB_REPOSITORY, now: () => NOW,
  });
  const listener = await listen(portal);
  const origin = `http://127.0.0.1:${listener.port}`;
  const writeHeaders = { Origin: origin, 'X-Armywan-CSRF': portal.csrfToken, 'Content-Type': 'application/json' };
  const put = (route, body, headers = writeHeaders) => request(listener.port, 'PUT', route, { headers, body });
  try {
    const home = await request(listener.port, 'GET', '/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /^text\/html/);
    assert.match(home.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(home.headers['x-content-type-options'], 'nosniff');
    assert.equal(home.headers['x-frame-options'], 'DENY');
    assert.equal(home.headers['referrer-policy'], 'no-referrer');
    assert.equal(home.headers['cache-control'], 'no-store');
    assert.match(home.text, /id="boot"/);
    assert.match(home.text, /id="view-home"/);
    for (const route of ['/portal/portal.css', '/portal/portal.js', '/portal/favicon.svg']) {
      const asset = await request(listener.port, 'GET', route);
      assert.equal(asset.status, 200, route);
      assert.equal(asset.headers['cache-control'], 'no-store');
    }
    assert.equal((await request(listener.port, 'GET', '/portal/../package.json')).status, 404);
    assert.equal((await request(listener.port, 'GET', '/apps/portal/index.mjs')).status, 404);
    assert.equal((await request(listener.port, 'HEAD', '/')).status, 200);
    assert.equal((await request(listener.port, 'POST', '/', { body: 'x' })).status, 405);
    assert.equal((await request(listener.port, 'GET', '/', { headers: { Host: 'evil.example' } })).status, 403);

    const edit = editablePreferences();
    const rejected = [
      ['ORIGIN_REJECTED', await put('/api/preferences', edit, { 'Content-Type': 'application/json' })],
      ['ORIGIN_REJECTED', await put('/api/preferences', edit, { Origin: 'http://evil.example', 'X-Armywan-CSRF': portal.csrfToken, 'Content-Type': 'application/json' })],
      ['CSRF_TOKEN_REJECTED', await put('/api/preferences', edit, { Origin: origin, 'Content-Type': 'application/json' })],
      ['CSRF_TOKEN_REJECTED', await put('/api/preferences', edit, { ...writeHeaders, 'X-Armywan-CSRF': '0'.repeat(64) })],
      ['CROSS_SITE_REJECTED', await put('/api/preferences', edit, { ...writeHeaders, 'Sec-Fetch-Site': 'cross-site' })],
      ['UNSUPPORTED_MEDIA_TYPE', await put('/api/preferences', edit, { Origin: origin, 'X-Armywan-CSRF': portal.csrfToken, 'Content-Type': 'text/plain' })],
      ['INVALID_JSON', await put('/api/preferences', '{not-json', writeHeaders)],
      ['BODY_TOO_LARGE', await put('/api/preferences', 'x'.repeat(64 * 1024 + 1), writeHeaders)],
    ];
    const statusByCode = {
      ORIGIN_REJECTED: 403, CSRF_TOKEN_REJECTED: 403, CROSS_SITE_REJECTED: 403,
      UNSUPPORTED_MEDIA_TYPE: 415, INVALID_JSON: 400, BODY_TOO_LARGE: 413,
    };
    for (const [code, response] of rejected) {
      assert.equal(response.status, statusByCode[code], code);
      assert.equal(response.json().ok, false, code);
      assert.equal(response.json().error.code, code);
    }
    assert.equal(fs.existsSync(path.join(root, PREFERENCES_FILE)), false, 'rejected requests must not create a preferences file');
    assert.equal((await request(listener.port, 'GET', '/api/preferences')).status, 405);
    assert.equal((await request(listener.port, 'GET', '/api/unknown')).status, 404);

    const saved = await put('/api/preferences', { ...edit, address_as: '  小王  ' });
    assert.equal(saved.status, 200);
    assert.equal(saved.json().ok, true);
    assert.equal(saved.json().preferences.address_as, '小王');
    assert.equal(saved.json().preferences.updated_at, NOW.toISOString());
    assert.equal(readPreferences(root).address_as, '小王');
    const savedBytes = fs.readFileSync(path.join(root, PREFERENCES_FILE));
    const badPreference = await put('/api/preferences', { ...edit, api_key: 'leak-me' });
    assert.equal(badPreference.status, 400);
    assert.equal(badPreference.json().error.code, 'PREFERENCES_INVALID');
    assert.deepEqual(fs.readFileSync(path.join(root, PREFERENCES_FILE)), savedBytes);

    const edits = poolEdits(root).map((item, index) => index === 0 ? { ...item, concurrency: 3, timeout_ms: 45000 } : item);
    const pools = await put('/api/worker-pools', { pools: edits });
    assert.equal(pools.status, 200);
    assert.equal(pools.json().ok, true);
    assert.equal(pools.json().pools[0].concurrency, 3);
    assert.equal(pools.json().saved_at, NOW.toISOString());
    assert.equal(YAML.parse(fs.readFileSync(path.join(root, WORKER_POOLS_FILE), 'utf8')).pools[0].concurrency, 3);
    const badPools = await put('/api/worker-pools', { pools: [{ ...edits[0], concurrency: 0 }, ...edits.slice(1)] });
    assert.equal(badPools.status, 400);
    assert.equal(badPools.json().error.code, 'WORKER_POOLS_INVALID');
    assert.equal(YAML.parse(fs.readFileSync(path.join(root, WORKER_POOLS_FILE), 'utf8')).pools[0].concurrency, 3);

    const orderResponse = await request(listener.port, 'POST', '/api/work-orders', {
      headers: writeHeaders, body: { brief: '我想把睡眠喷雾介绍给经常熬夜的女性，先给我一版可手工发布的脚本。' },
    });
    assert.equal(orderResponse.status, 201);
    const orderBody = orderResponse.json();
    assert.equal(orderBody.ok, true);
    assert.equal(orderBody.order.mode, 'manual_publish');
    assert.equal(orderBody.order.status, 'INTAKE_RECORDED');
    assert.equal(orderBody.order.owner_manual_publish_required, true);
    assert.equal(orderBody.order.system_auto_publish_enabled, false);
    assert.equal(orderBody.order.account_information_required, false);
    assert.equal(orderBody.order.platform_accounts_read_or_used, false);
    assert.deepEqual(orderBody.order.external_actions_performed, []);
    assert.equal(orderBody.order.next_action, 'STEWARD_TO_PRODUCE_FIRST_REVIEW_DRAFT');
    assert.match(orderBody.order.directory_label, /^work-orders\/WO-\d{8}-\d{6}-[a-f0-9]{6}$/);
    const id = orderBody.order.work_order_id;
    assert.equal(orderBody.order.directory_label, `work-orders/${id}`);
    assert.doesNotMatch(JSON.stringify(orderBody), new RegExp(root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const orderDir = path.join(root, 'work-orders', id);
    assert.deepEqual(fs.readdirSync(orderDir).sort(), ['intake.json', 'manual-publish-checklist.md', 'original-request.txt', 'steward-work-order.md']);
    const original = fs.readFileSync(path.join(orderDir, 'original-request.txt'), 'utf8');
    assert.match(original, /睡眠喷雾/);
    assert.match(original, /称呼：小王/);
    assert.match(original, /仅作沟通参考/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(orderDir, 'intake.json'), 'utf8')).work_order_id, id);

    const beforeOrders = fs.readdirSync(path.join(root, 'work-orders')).sort();
    const withAccount = await request(listener.port, 'POST', '/api/work-orders', {
      headers: writeHeaders, body: { brief: '测试', platform_accounts: { token: 'not-allowed' } },
    });
    assert.equal(withAccount.status, 400);
    assert.equal(withAccount.json().error.code, 'INVALID_REQUEST');
    const emptyBrief = await request(listener.port, 'POST', '/api/work-orders', { headers: writeHeaders, body: { brief: '   ' } });
    assert.equal(emptyBrief.status, 400);
    assert.equal(emptyBrief.json().error.code, 'BRIEF_REQUIRED');
    assert.deepEqual(fs.readdirSync(path.join(root, 'work-orders')).sort(), beforeOrders);
  } finally {
    await listener.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('state endpoint exposes live repository facts without writing or claiming release readiness', async () => {
  const preferencesFile = path.join(REPO_ROOT, PREFERENCES_FILE);
  const poolsFile = path.join(REPO_ROOT, WORKER_POOLS_FILE);
  const beforePrefs = fs.existsSync(preferencesFile) ? fs.readFileSync(preferencesFile) : null;
  const beforePools = fs.readFileSync(poolsFile);
  const workOrdersDir = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-portal-state-orders-'));
  const portal = createPortalServer({ root: REPO_ROOT, workOrdersDir, detectRuntime: false, detectGit: false, now: () => NOW });
  const listener = await listen(portal);
  try {
    const response = await request(listener.port, 'GET', '/api/state');
    assert.equal(response.status, 200);
    const body = response.json();
    assert.equal(body.ok, true);
    assert.match(body.csrfToken, /^[a-f0-9]{64}$/);
    const state = body.state;
    assert.equal(state.schema, 'armywan.portal-state.v1');
    assert.equal(state.generated_at, NOW.toISOString());
    assert.equal(state.repository.name, 'armywan-os');
    assert.equal(state.release.ready, false);
    assert.equal(state.release.verdict, 'BLOCKED');
    assert.equal(state.dsh.targeting.live_profile_switch_allowed, false);
    assert.equal(state.dsh.targeting.production_dispatch_allowed, false);
    assert.equal(state.dsh.rollout.dispatch_allowed, false);
    assert.equal(state.dependencies.third_party_cdn, false);
    assert.equal(state.settings.file, PREFERENCES_FILE);
    assert.equal(state.settings.preferences.schema, PREFERENCES_SCHEMA);
    assert.equal(state.settings.worker_pools.file, WORKER_POOLS_FILE);
    assert.ok(state.directory.reading_order.some((item) => item.path === 'docs/operator/portal-guide.md'));
    assert.equal(Array.isArray(state.work_orders), true);
    assert.deepEqual(state.work_orders, []);
    const afterPrefs = fs.existsSync(preferencesFile) ? fs.readFileSync(preferencesFile) : null;
    assert.deepEqual(afterPrefs, beforePrefs);
    assert.deepEqual(fs.readFileSync(poolsFile), beforePools);
    assert.deepEqual(fs.readdirSync(workOrdersDir), []);
  } finally {
    await listener.close();
    fs.rmSync(workOrdersDir, { recursive: true, force: true });
  }
});

test('onboarding and upgrade entry points are linked from the page and operator docs', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8');
  const readme = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  const guide = fs.readFileSync(path.join(REPO_ROOT, 'docs/operator/portal-guide.md'), 'utf8');
  assert.match(html, /class="guide-main"/);
  assert.match(html, /id="dsh-start"/);
  assert.match(html, /npx @deepseek-ai\/dsh web/);
  assert.match(html, /deepseek\.com\/harness/);
  assert.match(html, /deepseek-harness\.github\.io\/deepseek-harness/);
  assert.match(html, /id="boot-open"[^>]+href="http:\/\/127\.0\.0\.1:4318\/"/);
  assert.doesNotMatch(html, /<script[^>]+src=["']https?:/i);
  const script = fs.readFileSync(path.join(REPO_ROOT, 'portal/portal.js'), 'utf8');
  assert.match(script, /window\.location\.protocol === 'file:'[\s\S]{0,900}open\.hidden = false/);
  assert.match(readme, /docs\/operator\/portal-guide\.md/);
  assert.match(readme, /npm start/);
  assert.match(guide, /npm start/);
  assert.match(guide, /npx @deepseek-ai\/dsh web/);
  assert.match(guide, /npx @deepseek-ai\/dsh@latest web/);
  assert.match(guide, /Ctrl\+C/);
});
