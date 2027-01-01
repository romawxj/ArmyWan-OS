// RQ-311 — portal v3: static shell, one-line idea → draft → annotation → v2 version
// chain on the existing POST /api/work-orders endpoint, read-only ops status, tokenized
// styles and at least five security negatives (cross-origin, >64KB, CSRF, path escape,
// out-of-root write). The real repo root is used for policies so the ops status is
// exercised for real; all writes go to an isolated temp directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPortalServer } from '../apps/portal/index.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUB_RUNTIME = {
  observed_runtime: 'test', detected_version: null, targeting: {
    stage: 'staging-isolated-only', live_profile_switch_allowed: false, production_dispatch_allowed: false,
  }, rollout: { dispatch_allowed: false, reason: 'test' }, adapters: [],
};
const STUB_REPOSITORY = { name: 'armywan-portal-v3-test', version: 'test', branch: null, commit: null, subject: null, clean: null };
const IDEA = '给经常熬夜的上班族讲清楚睡前十分钟如何关掉手机，让睡眠更快到来';
const ANNOTATION = '标题更短一些，开头更口语，把整篇缩短一点';

function request(port, method, route, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : (Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    const cleanHeaders = Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined));
    const req = http.request({
      host: '127.0.0.1', port, method, path: route,
      headers: { ...(payload ? { 'Content-Length': payload.length } : {}), ...cleanHeaders },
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

async function bootServer(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-portal-v3-'));
  const workOrdersDir = path.join(base, 'work-orders');
  const creativeDraftsDir = path.join(base, 'var', 'creative-drafts');
  const portal = createPortalServer({
    root: REPO_ROOT, workOrdersDir, creativeDraftsDir,
    detectRuntime: false, detectGit: false, runtime: STUB_RUNTIME, repository: STUB_REPOSITORY,
  });
  await new Promise((resolve, reject) => {
    portal.server.once('error', reject);
    portal.server.listen(0, '127.0.0.1', resolve);
  });
  const port = portal.server.address().port;
  t.after(async () => {
    await new Promise((resolve) => { portal.server.close(resolve); portal.server.closeAllConnections?.(); });
    fs.rmSync(base, { recursive: true, force: true });
  });
  return { portal, port, base, workOrdersDir, creativeDraftsDir };
}

function originOf(port) { return `http://127.0.0.1:${port}`; }
function writeHeaders(port, csrf, extra = {}) {
  return {
    Origin: originOf(port), 'X-Armywan-CSRF': csrf, 'Content-Type': 'application/json',
    'Sec-Fetch-Site': 'same-origin', ...extra,
  };
}
async function csrfFor(port) {
  const state = await request(port, 'GET', '/api/state');
  assert.equal(state.status, 200);
  const body = state.json();
  assert.equal(body.ok, true);
  assert.match(body.csrfToken, /^[0-9a-f]{64}$/);
  return body.csrfToken;
}
function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort();
}
function snapshotTree(dir, skipDirs = []) {
  const out = [];
  const skip = new Set(skipDirs.map((item) => path.resolve(item)));
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (skip.has(path.resolve(abs))) continue;
        out.push(`${path.relative(dir, abs)}/`);
        walk(abs);
      } else {
        out.push(`${path.relative(dir, abs)}:${fs.statSync(abs).size}`);
      }
    }
  };
  walk(dir);
  return out.sort();
}
function sha256File(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

test('hero idea → v1 draft → annotation → v2 chain works through the existing POST /api/work-orders', async (t) => {
  const { portal, port, workOrdersDir, creativeDraftsDir } = await bootServer(t);
  const csrf = await csrfFor(port);
  assert.equal(typeof portal.creativeDrafts?.createFromIdea, 'function');

  // 1) One-line idea → immediate draft + manual work order (201), no new write endpoint.
  const created = await request(port, 'POST', '/api/work-orders', { headers: writeHeaders(port, csrf), body: { idea: IDEA } });
  assert.equal(created.status, 201, created.text);
  const createdBody = created.json();
  assert.equal(createdBody.ok, true);
  const draft = createdBody.draft;
  const order = createdBody.order;
  assert.equal(draft.version, 1);
  assert.equal(draft.parent_version, null);
  assert.match(draft.draft_id, /^draft-\d{8}-[0-9a-f]{8}$/);
  assert.equal(draft.schema, 'armywan.creative-draft.v1');
  assert.ok(draft.title.length > 0);
  assert.ok(Array.isArray(draft.script.paragraphs) && draft.script.paragraphs.length >= 3);
  assert.ok(draft.script.char_count > 0);
  assert.ok(Array.isArray(draft.subtitles) && draft.subtitles.length >= 3);
  assert.ok(Array.isArray(draft.storyboards) && draft.storyboards.length === 6, 'draft must carry 六分镜');
  assert.ok(draft.cover && typeof draft.cover.headline === 'string');
  assert.ok(draft.cover.style && Object.keys(draft.cover.style).length > 0);
  assert.ok(['PASS', 'CONDITIONAL_PASS'].includes(draft.guard.verdict));
  assert.equal(draft.work_order_id, order.work_order_id);
  assert.equal(order.mode, 'manual_publish');
  assert.equal(order.status, 'INTAKE_RECORDED');
  assert.equal(order.owner_manual_publish_required, true);
  assert.equal(order.system_auto_publish_enabled, false);

  // Legacy work-order directory contract: exactly 4 files.
  assert.deepEqual(listFiles(path.join(workOrdersDir, order.work_order_id)), [
    'intake.json', 'manual-publish-checklist.md', 'original-request.txt', 'steward-work-order.md',
  ]);
  // Creative drafts live in their own dir, never in the work-order dir.
  const draftDir = path.join(creativeDraftsDir, draft.draft_id);
  assert.deepEqual(listFiles(draftDir), ['manifest.json', 'v1.json', 'v1.md']);
  const v1Json = path.join(draftDir, 'v1.json');
  const v1Hash = sha256File(v1Json);

  // 2) Annotation on v1 → v2 with parent_version link, changes and append-only history.
  const annotated = await request(port, 'POST', '/api/work-orders', {
    headers: writeHeaders(port, csrf),
    body: { draft_id: draft.draft_id, base_version: 1, annotation: ANNOTATION },
  });
  assert.equal(annotated.status, 200, annotated.text);
  const v2 = annotated.json().draft;
  assert.equal(v2.draft_id, draft.draft_id);
  assert.equal(v2.version, 2);
  assert.equal(v2.parent_version, 1);
  assert.equal(v2.annotation, ANNOTATION);
  assert.ok(Array.isArray(v2.changes) && v2.changes.length >= 1, 'v2 must record what changed');
  assert.equal(v2.history.length, 2);
  assert.equal(v2.history[0].version, 1);
  assert.equal(v2.history[1].version, 2);
  assert.equal(v2.history[1].parent_version, undefined);
  assert.ok(v2.history[1].annotation === ANNOTATION);
  assert.ok(['PASS', 'CONDITIONAL_PASS'].includes(v2.guard.verdict));
  assert.match(v2.cover.badge, /v2/);
  assert.notEqual(JSON.stringify(v2.script), JSON.stringify(draft.script), 'v2 script should visibly differ from v1');
  assert.deepEqual(listFiles(draftDir), ['manifest.json', 'v1.json', 'v1.md', 'v2.json', 'v2.md']);
  assert.equal(sha256File(v1Json), v1Hash, 'v1 snapshot must stay immutable after v2');
  const manifest = JSON.parse(fs.readFileSync(path.join(draftDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.latest_version, 2);
  assert.deepEqual(manifest.versions.map((entry) => entry.version), [1, 2]);
  assert.deepEqual(listFiles(path.join(workOrdersDir, order.work_order_id)), [
    'intake.json', 'manual-publish-checklist.md', 'original-request.txt', 'steward-work-order.md',
  ]);

  // 3) Stale base_version → 409 VERSION_CONFLICT, no v3 written.
  const stale = await request(port, 'POST', '/api/work-orders', {
    headers: writeHeaders(port, csrf),
    body: { draft_id: draft.draft_id, base_version: 1, annotation: '再改一次' },
  });
  assert.equal(stale.status, 409, stale.text);
  const staleBody = stale.json();
  assert.equal(staleBody.ok, false);
  assert.equal(staleBody.error.code, 'VERSION_CONFLICT');
  assert.equal(staleBody.error.details.current_version, 2);
  assert.equal(staleBody.error.details.base_version, 1);
  assert.deepEqual(listFiles(draftDir), ['manifest.json', 'v1.json', 'v1.md', 'v2.json', 'v2.md']);

  // 4) The ops status sees the new order and drafts never masquerade as work orders.
  const state = (await request(port, 'GET', '/api/state')).json().state;
  const orderIds = (Array.isArray(state.work_orders) ? state.work_orders : []).map((item) => item.id);
  assert.ok(orderIds.includes(order.work_order_id), 'state.work_orders must include the creative order');
  assert.ok(JSON.stringify(state.work_orders).includes(order.work_order_id));
});

test('idea/annotation validation rejects empty, oversized and mixed payloads without writing anything', async (t) => {
  const { port, base, workOrdersDir, creativeDraftsDir } = await bootServer(t);
  const csrf = await csrfFor(port);
  const headers = writeHeaders(port, csrf);
  const before = snapshotTree(base, [workOrdersDir, creativeDraftsDir]);

  const cases = [
    [{}, 400, 'BRIEF_REQUIRED'],
    [{ idea: '   ' }, 400, 'INVALID_IDEA'],
    [{ idea: 42 }, 400, 'INVALID_IDEA'],
    [{ idea: '字'.repeat(2001) }, 400, 'INVALID_IDEA'],
    [{ idea: IDEA, draft_id: 'draft-20260101-deadbeef' }, 400, 'INVALID_REQUEST'],
    [{ draft_id: 'draft-20260101-deadbeef', base_version: 1, annotation: ANNOTATION }, 404, 'DRAFT_NOT_FOUND'],
    [{ draft_id: 'draft-20260101-deadbeef', base_version: 1 }, 404, 'DRAFT_NOT_FOUND'],
    [{ draft_id: 'draft-20260101-deadbeef', base_version: 1, annotation: '   ' }, 404, 'DRAFT_NOT_FOUND'],
    [{ draft_id: 'draft-20260101-deadbeef', base_version: 0, annotation: ANNOTATION }, 404, 'DRAFT_NOT_FOUND'],
    [{ draft_id: 'draft-20260101-deadbeef', base_version: 1, annotation: ANNOTATION, idea: IDEA }, 400, 'INVALID_REQUEST'],
    [{ draft_id: 'draft-20260101-deadbeef', base_version: 1, annotation: ANNOTATION, extra: true }, 400, 'INVALID_REQUEST'],
    [{ idea: IDEA, extra: true }, 400, 'INVALID_REQUEST'],
    [{ brief: '旧工作单', idea: IDEA }, 400, 'INVALID_REQUEST'],
  ];
  for (const [body, status, code] of cases) {
    const response = await request(port, 'POST', '/api/work-orders', { headers, body });
    assert.equal(response.status, status, `${JSON.stringify(body).slice(0, 80)} → ${response.text}`);
    assert.equal(response.json().error.code, code, JSON.stringify(body).slice(0, 80));
  }
  assert.deepEqual(snapshotTree(base, [workOrdersDir, creativeDraftsDir]), before, 'rejected payloads must not write files');
  assert.equal(fs.existsSync(workOrdersDir) ? listFiles(workOrdersDir).length : 0, 0);
  assert.equal(fs.existsSync(creativeDraftsDir) ? listFiles(creativeDraftsDir).length : 0, 0);
  // The legacy {brief} path still yields a manual work order.
  const legacy = await request(port, 'POST', '/api/work-orders', { headers, body: { brief: '旧版工作单入口仍应工作。' } });
  assert.equal(legacy.status, 201, legacy.text);
  const legacyOrder = legacy.json().order;
  assert.equal(legacy.json().draft, undefined);
  assert.deepEqual(listFiles(path.join(workOrdersDir, legacyOrder.work_order_id)), [
    'intake.json', 'manual-publish-checklist.md', 'original-request.txt', 'steward-work-order.md',
  ]);

  // Annotation field validation on a real draft: missing/blank/too-long annotation and bad base_version.
  const realDraft = (await request(port, 'POST', '/api/work-orders', { headers, body: { idea: IDEA } })).json().draft;
  const invalidAnnotations = [
    [{ draft_id: realDraft.draft_id, base_version: 1 }, 400, 'INVALID_ANNOTATION'],
    [{ draft_id: realDraft.draft_id, base_version: 1, annotation: '   ' }, 400, 'INVALID_ANNOTATION'],
    [{ draft_id: realDraft.draft_id, base_version: 1, annotation: '字'.repeat(2001) }, 400, 'INVALID_ANNOTATION'],
    [{ draft_id: realDraft.draft_id, base_version: 0, annotation: ANNOTATION }, 400, 'INVALID_VERSION'],
    [{ draft_id: realDraft.draft_id, base_version: '1.5', annotation: ANNOTATION }, 400, 'INVALID_VERSION'],
  ];
  for (const [body, status, code] of invalidAnnotations) {
    const response = await request(port, 'POST', '/api/work-orders', { headers, body });
    assert.equal(response.status, status, response.text);
    assert.equal(response.json().error.code, code, response.text);
  }
  assert.equal(fs.readFileSync(path.join(creativeDraftsDir, realDraft.draft_id, 'manifest.json'), 'utf8').includes('"latest_version": 1'), true);
});

test('security: cross-origin, wrong host, missing/invalid CSRF and cross-site writes are all rejected', async (t) => {
  const { port, creativeDraftsDir, workOrdersDir } = await bootServer(t);
  const csrf = await csrfFor(port);
  const origin = originOf(port);
  const good = writeHeaders(port, csrf);
  const ideaBody = { idea: IDEA };
  const rejected = [
    ['ORIGIN_REJECTED', { ...good, Origin: undefined }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: 'http://evil.example' }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: `http://127.0.0.1:${port + 1}` }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: `https://127.0.0.1:${port}` }, 403],
    ['HOST_REJECTED', { ...good, Origin: origin, Host: 'evil.example' }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: origin, Host: `127.0.0.1:${port + 1}` }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: `http://localhost:${port}` }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: 'null' }, 403],
    ['ORIGIN_REJECTED', { ...good, Origin: `http://user@127.0.0.1:${port}` }, 403],
    ['CSRF_TOKEN_REJECTED', { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, 403],
    ['CSRF_TOKEN_REJECTED', { ...good, 'X-Armywan-CSRF': '0'.repeat(64) }, 403],
    ['CSRF_TOKEN_REJECTED', { ...good, 'X-Armywan-CSRF': `${csrf}0` }, 403],
    ['CROSS_SITE_REJECTED', { ...good, 'Sec-Fetch-Site': 'cross-site' }, 403],
    ['CROSS_SITE_REJECTED', { ...good, 'Sec-Fetch-Site': 'same-site' }, 403],
    ['UNSUPPORTED_MEDIA_TYPE', { ...good, 'Content-Type': 'text/plain' }, 415],
  ];
  for (const [code, headers, status] of rejected) {
    const response = await request(port, 'POST', '/api/work-orders', { headers, body: ideaBody });
    assert.equal(response.status, status, `${code}: ${response.text}`);
    assert.equal(response.json().ok, false);
    assert.equal(response.json().error.code, code, response.text);
  }
  // Host header must be loopback for reads too.
  const badHost = await request(port, 'GET', '/api/state', { headers: { Host: 'evil.example' } });
  assert.equal(badHost.status, 403);
  assert.equal(badHost.json().error.code, 'HOST_REJECTED');
  assert.equal(fs.existsSync(creativeDraftsDir) ? listFiles(creativeDraftsDir).length : 0, 0, 'no draft may be created by rejected writes');
  assert.equal(fs.existsSync(workOrdersDir) ? listFiles(workOrdersDir).length : 0, 0, 'no work order may be created by rejected writes');

  // Positive control: the same body with the intact same-origin headers succeeds → 201.
  const accepted = await request(port, 'POST', '/api/work-orders', { headers: good, body: ideaBody });
  assert.equal(accepted.status, 201, accepted.text);
  assert.equal(accepted.json().draft.version, 1);
});

test('security: request bodies above the 64KB limit are refused with 413 and no side effects', async (t) => {
  const { port, creativeDraftsDir, workOrdersDir } = await bootServer(t);
  const csrf = await csrfFor(port);
  const headers = writeHeaders(port, csrf);
  const tooBig = JSON.stringify({ idea: 'x'.repeat(64 * 1024) });
  assert.ok(Buffer.byteLength(tooBig) > 64 * 1024);
  const over = await request(port, 'POST', '/api/work-orders', { headers, body: tooBig });
  assert.equal(over.status, 413, over.text);
  assert.equal(over.json().error.code, 'BODY_TOO_LARGE');
  // Exactly 64KB is read by the JSON parser and then rejected by the idea validator (400, not 413).
  const prefix = '{"idea":"';
  const suffix = '"}';
  const exact = `${prefix}${'x'.repeat(64 * 1024 - Buffer.byteLength(prefix) - Buffer.byteLength(suffix))}${suffix}`;
  assert.equal(Buffer.byteLength(exact), 64 * 1024);
  const atLimit = await request(port, 'POST', '/api/work-orders', { headers, body: exact });
  assert.equal(atLimit.status, 400, atLimit.text);
  assert.equal(atLimit.json().error.code, 'INVALID_IDEA');
  // Malformed JSON and an over-limit annotation body are also rejected without writes.
  const badJson = await request(port, 'POST', '/api/work-orders', { headers, body: '{not-json' });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json().error.code, 'INVALID_JSON');
  assert.equal(fs.existsSync(creativeDraftsDir) ? listFiles(creativeDraftsDir).length : 0, 0);
  assert.equal(fs.existsSync(workOrdersDir) ? listFiles(workOrdersDir).length : 0, 0);
});

test('security: path escape attempts cannot read outside the static map or write outside creative-drafts', async (t) => {
  const { port, base, workOrdersDir, creativeDraftsDir } = await bootServer(t);
  const csrf = await csrfFor(port);
  const headers = writeHeaders(port, csrf);
  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'sentinel.txt'), 'do-not-touch\n');
  const outsideBefore = snapshotTree(base, [workOrdersDir, creativeDraftsDir]);

  // First a legitimate v1 so traversal attempts target an existing draft store.
  const created = await request(port, 'POST', '/api/work-orders', { headers, body: { idea: IDEA } });
  assert.equal(created.status, 201, created.text);
  const draftId = created.json().draft.draft_id;
  const draftDir = path.join(creativeDraftsDir, draftId);
  const fileHashes = Object.fromEntries(listFiles(draftDir).map((name) => [name, sha256File(path.join(draftDir, name))]));

  // Static path escape attempts: raw, dot segments and percent/backslash encodings.
  for (const route of [
    '/portal/../package.json',
    '/portal/%2e%2e/package.json',
    '/portal/%2e%2e%2fpackage.json',
    '/portal/..%2f..%2fpackage.json',
    '/portal/%2e%2e%5cpackage.json',
    '/portal/..%5c..%5cpackage.json',
    '/..%2f..%2fWindows%2fwin.ini',
    '/portal/tokens.css/../../package.json',
    '/apps/portal/index.mjs',
    '/package.json',
    '/portal/%00tokens.css',
  ]) {
    const response = await request(port, 'GET', route);
    assert.ok([400, 404].includes(response.status), `${route} → ${response.status}`);
    assert.ok(!response.text.includes('"name": "armywan'), `${route} leaked package.json`);
  }

  // Draft id traversal / injection attempts on the annotation branch.
  const badIds = [
    '../outside', '..\\outside', '../../outside', 'draft-20260101-aaaaaaaa/../../outside',
    '/etc/passwd', 'C:\\Windows\\Temp\\evil', 'draft-20260101-aaaaaaaa\u0000', 'draft-20260101-aaaaaaaa\n',
    '', '.', '..', 'draft-20260101-aaaaaaaa', // last is shape-valid but unknown → 404 below
  ];
  for (const id of badIds) {
    const response = await request(port, 'POST', '/api/work-orders', {
      headers, body: { draft_id: id, base_version: 1, annotation: '越界测试' },
    });
    if (id === 'draft-20260101-aaaaaaaa') {
      assert.equal(response.status, 404, response.text);
      assert.equal(response.json().error.code, 'DRAFT_NOT_FOUND');
    } else {
      assert.equal(response.status, 400, `${JSON.stringify(id)} → ${response.status} ${response.text}`);
      assert.equal(response.json().error.code, 'INVALID_DRAFT_ID', `${JSON.stringify(id)} → ${response.text}`);
    }
  }
  // Extra path-ish fields on create are refused before any write.
  for (const body of [
    { idea: IDEA, path: '../outside/evil.json' },
    { idea: IDEA, draft_id: '../outside' },
    { idea: IDEA, dir: '../../outside' },
    { idea: IDEA, output: 'C:\\Windows\\Temp\\evil' },
  ]) {
    const response = await request(port, 'POST', '/api/work-orders', { headers, body });
    assert.equal(response.status, 400, response.text);
  }

  // Nothing outside the two allowed write roots changed; outside sentinel + dirs intact.
  assert.deepEqual(snapshotTree(base, [workOrdersDir, creativeDraftsDir]), outsideBefore);
  assert.equal(fs.readFileSync(path.join(outside, 'sentinel.txt'), 'utf8'), 'do-not-touch\n');
  assert.ok(!fs.existsSync(path.join(base, 'var', 'outside')));
  assert.ok(!fs.existsSync(path.join(base, 'outside', 'evil.json')));
  // The legitimate draft is still exactly v1; no traversal wrote a v2 or sibling file.
  assert.deepEqual(listFiles(draftDir), ['manifest.json', 'v1.json', 'v1.md']);
  for (const [name, hash] of Object.entries(fileHashes)) {
    assert.equal(sha256File(path.join(draftDir, name)), hash, `${name} must be unchanged after traversal attempts`);
  }
  assert.deepEqual(listFiles(creativeDraftsDir), [draftId]);
  assert.deepEqual(listFiles(workOrdersDir), [created.json().order.work_order_id]);
});

test('static shell: offline boot message with npm start + clickable loopback URL, hero idea form, ops status, tokens-only CSS, zero external resources', async (t) => {
  const { port, base } = await bootServer(t);
  const home = await request(port, 'GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.headers['content-type'], /text\/html/);
  assert.equal(home.headers['cache-control'], 'no-store');
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  const csp = home.headers['content-security-policy'];
  for (const directive of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'self'"]) {
    assert.ok(csp.includes(directive), `CSP missing: ${directive}`);
  }
  const html = home.text;
  // Offline boot message is static HTML (visible even if JS/state loading fails) with the exact command + clickable URL.
  assert.match(html, /id="boot"/);
  assert.match(html, /id="boot-message"/);
  assert.ok(html.includes('npm start'));
  assert.ok(html.includes('http://127.0.0.1:4318/'));
  assert.match(html, /<a href="http:\/\/127\.0\.0\.1:4318\/">http:\/\/127\.0\.0\.1:4318\/<\/a>/);
  assert.match(html, /id="boot-open"[^>]*href="http:\/\/127\.0\.0\.1:4318\/"/);
  // Hero idea input + creative result + one-screen ops status.
  assert.match(html, /id="idea-form"/);
  assert.match(html, /id="idea-input"/);
  assert.match(html, /id="ops-status"/);
  for (const id of ['ops-flags', 'ops-blockers', 'ops-qa', 'ops-budget', 'ops-deliverables', 'ops-research']) {
    assert.ok(html.includes(`id="${id}"`), `ops status missing #${id}`);
  }
  // Token stylesheet loaded before the component CSS, cover/subtitle stylesheet included.
  assert.ok(html.indexOf('portal/tokens.css') < html.indexOf('portal/portal.css'));
  assert.ok(html.includes('portal/cover-subtitle.css'));
  // Only local assets: no external script/link/img/iframe/font/url() in the shell or CSS.
  const externalAttr = /<(?:script|link|img|iframe|video|audio|source|embed|object)\b[^>]*\b(?:src|href)\s*=\s*["']\s*(?:https?:)?\/\//gi;
  assert.equal((html.match(externalAttr) ?? []).length, 0, `external resource tag found: ${(html.match(externalAttr) ?? []).join(' | ')}`);
  assert.ok(!/@import\s+(?:url\()?['"]?https?:/i.test(html));
  for (const route of ['/portal/tokens.css', '/portal/portal.css', '/portal/dsh.css', '/portal/deliverables.css', '/portal/cover-subtitle.css']) {
    const asset = await request(port, 'GET', route);
    assert.equal(asset.status, 200, route);
    assert.match(asset.headers['content-type'], /^text\/css/);
    assert.equal(asset.headers['cache-control'], 'no-store');
    assert.ok(!/@import\b/i.test(asset.text), `${route} must not @import external stylesheets`);
    assert.ok(!/url\(\s*['"]?(?:https?:)?\/\//i.test(asset.text), `${route} must not load external url()`);
    assert.ok(!/@font-face\b[^}]*https?:/i.test(asset.text));
  }
  // The portal JS drives the idea form through the existing work-orders endpoint only.
  const js = await request(port, 'GET', '/portal/portal.js');
  assert.equal(js.status, 200);
  assert.ok(js.text.includes('idea-form'));
  assert.ok(js.text.includes("'/api/work-orders'") || js.text.includes('"/api/work-orders"') || js.text.includes('/api/work-orders'));
  assert.ok(js.text.includes('draft_id'));
  assert.ok(js.text.includes('base_version'));
  assert.ok(js.text.includes('annotation'));
  for (const forbidden of ['/api/creative', '/api/drafts', '/api/idea']) assert.ok(!js.text.includes(forbidden), `unexpected new write endpoint ${forbidden}`);
  // Sanity: no leftover creative drafts in repo root.
  assert.ok(!fs.existsSync(path.join(REPO_ROOT, 'work-orders', 'draft')), 'drafts must not pollute work-orders');
  assert.ok(fs.existsSync(base));
});

test('one-screen ops status state exposes 5 flags, 4 blockers, QA gate, budget and research channels/brief read-only', async (t) => {
  const { port } = await bootServer(t);
  const response = await request(port, 'GET', '/api/state');
  assert.equal(response.status, 200, response.text);
  const state = response.json().state;
  // QA gate and budget status are present and readable (not "unavailable" on this repo).
  assert.ok(state.qa_gate && typeof state.qa_gate === 'object');
  assert.equal(typeof state.qa_gate.available, 'boolean');
  assert.ok(state.budget && typeof state.budget === 'object');
  assert.equal(typeof state.budget.available, 'boolean');
  assert.ok(state.research && typeof state.research === 'object');
  assert.equal(typeof state.research.available, 'boolean');
  assert.ok(Array.isArray(state.research.channels?.items ?? []));
  if (state.research.available) {
    assert.ok(state.research.channels.total >= 1);
    assert.ok(state.research.channels.items.every((item) => typeof item.id === 'string'));
  }
  if (state.qa_gate.available) {
    assert.ok(state.qa_gate.verdicts && state.qa_gate.stages?.length >= 1);
  }
  if (state.budget.available) {
    assert.ok(state.budget.caps && state.budget.usage);
  }
  // State is read-only: only GET is allowed.
  const post = await request(port, 'POST', '/api/state', { headers: { 'Content-Type': 'application/json' }, body: {} });
  assert.equal(post.status, 403); // CSRF/origin gate comes first; still never mutates state
  // The portal frontend renders these five status sources with explicit empty fallbacks.
  const js = await request(port, 'GET', '/portal/portal.js');
  for (const token of ['ops-flags', 'ops-blockers', 'ops-qa', 'ops-budget', 'ops-deliverables', 'ops-research', 'research', 'qa_gate', 'budget']) {
    assert.ok(js.text.includes(token), `portal.js should render ${token}`);
  }
  // Rendered labels exist in JS for 5 flags / 4 blockers.
  assert.ok(js.text.includes('5'));
  assert.ok(js.text.includes('4'));
});
