/**
 * v5 "模型与配额" (routing portal) — offline HTTP tests.
 *
 * Every test builds a throw-away repo-root with a synthetic model registry and two fake
 * CLIs (fake rebuild, fake trial). Nothing here touches the real registry, real presets,
 * real roster, real var/v5, real evidence tree, the network, or any paid model.
 *
 * Covered:
 *   1. GET state: unverified badges/data, tier candidates, key status booleans only (no values), consistency.
 *   2. Draft validation + every rejected confirm writes nothing (receipt / csrf / revision / stale).
 *   3. Successful confirm: registry rewrite, segment follow-up rewrite, audit, fake rebuild, consistency, no double apply.
 *   4. Budgets: validation, persistence, audit, allow_paid receipt gate, gate reflects new budgets.
 *   5. Trial: unconfirmed/gated blocked before any runner call; confirmed small-text path calls fake runner;
 *      full paid gate passes only with allow_paid + caps + CONFIRMED cost and passes --allow-paid --founder-approval.
 *   6. Rebuild failure: truthful 502, no success claim, audit records the failure, state shows mismatch.
 *   7. Static UI: #routing view/nav wired at top level, assets served, no key/password input.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { startPortal } from '../apps/portal/index.mjs';
import {
  SYNTHETIC_REGISTRY_YAML, FAKE_REBUILD_SOURCE, FAKE_TRIAL_SOURCE,
  buildRoutingFixture, readJsonLines,
} from './v5-portal-routing-fixture.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STUB_RUNTIME = {
  observed_runtime: 'test', detected_version: null, targeting: {
    stage: 'staging-isolated-only', live_profile_switch_allowed: false, production_dispatch_allowed: false,
  }, rollout: { dispatch_allowed: false, reason: 'test' }, adapters: [],
};
const STUB_REPOSITORY = { name: 'armywan-routing-portal-test', version: 'test', branch: null, commit: null, subject: null, clean: null };
const CRED_SENTINELS = ['cred-SECRET-SENTINEL-VALUE-67890', 'cred-CONFIRMED-SENTINEL-24680'];
const ENV_SENTINEL = 'runtime-ENV-SECRET-sentinel-xyz-987';

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

function request(port, method, route, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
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

/** Start a portal over a fresh synthetic fixture and return handle helpers. */
async function startFixture(extra = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-routing-portal-'));
  const fx = buildRoutingFixture({ tmpRoot, repoRoot: REPO });
  if (extra.afterFixture) extra.afterFixture(fx, tmpRoot);
  const portal = await startPortal({
    root: tmpRoot,
    workOrdersDir: path.join(tmpRoot, 'work-orders'),
    creativeDraftsDir: path.join(tmpRoot, 'drafts'),
    v5Dir: fx.v5Dir,
    routingRegistryPath: fx.registryPath,
    routingPresetsPath: fx.presetsPath,
    routingRosterPath: fx.rosterPath,
    routingRebuildCmd: extra.rebuildCmd || fx.rebuildCmd,
    routingTrialCmd: extra.trialCmd || fx.trialCmd,
    dshHome: fx.dshHome,
    runtime: STUB_RUNTIME, repository: STUB_REPOSITORY,
    now: () => new Date('2027-01-01T05:00:00.000Z'),
    detectRuntime: false, detectGit: false,
  });
  const origin = `http://127.0.0.1:${portal.port}`;
  const writeHeaders = { Origin: origin, 'X-Armywan-CSRF': portal.csrfToken, 'Content-Type': 'application/json' };
  const handle = {
    tmpRoot, fx, portal, origin,
    registryFile: fx.registryPath,
    auditFile: path.join(fx.v5Dir, 'routing-audit.jsonl'),
    draftFile: path.join(fx.v5Dir, 'routing-draft.json'),
    trialLogFile: path.join(fx.v5Dir, 'routing-trial-log.jsonl'),
    lastFile: path.join(fx.v5Dir, 'routing-last-confirmation.json'),
    get: (route, headers) => request(portal.port, 'GET', route, { headers }),
    post: (route, body, headers = writeHeaders) => request(portal.port, 'POST', route, { headers, body }),
    registryText: () => fs.readFileSync(fx.registryPath, 'utf8'),
    registryData: () => YAML.parse(fs.readFileSync(fx.registryPath, 'utf8')),
    auditLines: () => readJsonLines(handle.auditFile),
    rebuildCalls: () => readJsonLines(fx.rebuildCalls),
    trialCalls: () => readJsonLines(fx.trialCalls),
    close: () => portal.close(),
  };
  return handle;
}

async function expectError(res, status, code) {
  assert.equal(res.status, status, `expected HTTP ${status} but got ${res.status}: ${res.text.slice(0, 400)}`);
  const json = res.json();
  assert.equal(json.ok, false, 'error response must carry ok:false');
  assert.equal(json.error.code, code, `unexpected error code (${json.error.code}: ${json.error.message})`);
  return json;
}

function assertNoSecrets(text, label) {
  for (const sentinel of [...CRED_SENTINELS, ENV_SENTINEL]) {
    assert.equal(text.includes(sentinel), false, `${label}: secret-like value leaked into response`);
  }
}

function findBy(list, key, value) {
  return (list || []).find((x) => x && x[key] === value);
}

/* -------------------------------------------------------------------------- */
/* 1. GET state                                                               */
/* -------------------------------------------------------------------------- */

test('GET state: unverified badges, tier candidates, key presence booleans only, consistent registry/presets/roster', async () => {
  const previousKey = process.env.ARMYWAN_PORTAL_TEST_KEY;
  process.env.ARMYWAN_PORTAL_TEST_KEY = ENV_SENTINEL;
  const h = await startFixture();
  try {
    const res = await h.get('/api/v5/routing/state');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /application\/json/);
    assert.equal(res.headers['cache-control'], 'no-store');
    const body = res.json();
    assert.equal(body.ok, true);
    assertNoSecrets(res.text, 'state');
    const r = body.routing;
    assert.equal(r.schema, 'armywan.v5.routing.state.v1');
    assert.equal(r.registry.sha256, sha256(SYNTHETIC_REGISTRY_YAML));
    assert.equal(r.registry.registry_version, 3);

    // Models: unvalidated ones are prominently badged in data (verified:false, unvalidated:true).
    const models = Object.fromEntries(r.models.map((m) => [m.id, m]));
    assert.equal(models['fake-cheap-a'].binding_status, 'UNVALIDATED');
    assert.equal(models['fake-cheap-a'].verified, false);
    assert.equal(models['fake-cheap-a'].unvalidated, true);
    assert.equal(models['fake-cheap-a'].cost_status, 'NOT_CONFIRMED');
    assert.equal(models['fake-cheap-a'].billing_mode, 'per_generation');
    assert.equal(models['fake-cheap-a'].gated, true);
    assert.equal(models['fake-confirmed'].verified, true);
    assert.equal(models['fake-confirmed'].unvalidated, false);
    assert.equal(models['fake-strong-a'].unvalidated, true);
    assert.equal(models['fake-paid-text'].unvalidated, true);

    // Trial pre-gate surfaced with state.
    const gateCheap = models['fake-cheap-a'].trial_gate;
    assert.equal(gateCheap.allowed, false);
    assert.equal(gateCheap.paid, false);
    for (const reason of ['cost_status_not_confirmed', 'paid_or_media_model_gated', 'allow_paid_false', 'cap_zero']) {
      assert.ok(gateCheap.reasons.includes(reason), `fake-cheap-a gate should include ${reason}: ${JSON.stringify(gateCheap.reasons)}`);
    }
    const gateFree = models['fake-confirmed'].trial_gate;
    assert.equal(gateFree.allowed, true);
    assert.equal(gateFree.paid, false);
    assert.equal(gateFree.reason, 'subscription_quota_small_text_trial_allowed');
    assert.deepEqual(gateFree.reasons, []);
    const gatePaid = models['fake-paid-text'].trial_gate;
    assert.equal(gatePaid.allowed, false);
    assert.ok(gatePaid.reasons.includes('paid_or_media_model_gated'));
    assert.ok(gatePaid.reasons.includes('allow_paid_false'));
    assert.ok(gatePaid.reasons.includes('cap_zero'));
    assert.equal(gatePaid.reasons.includes('cost_status_not_confirmed'), false, 'CONFIRMED cost model must not be flagged unconfirmed');

    // Tiers: candidates carry unverified badges; deterministic tier is not editable.
    const tiers = Object.fromEntries(r.tiers.map((t) => [t.id, t]));
    assert.equal(tiers.cheap.editable, true);
    assert.equal(tiers.cheap.primary, 'fake-cheap-a');
    assert.deepEqual(tiers.cheap.fallback, ['fake-cheap-b']);
    assert.equal(tiers.cheap.candidates.length, 4);
    assert.equal(findBy(tiers.cheap.candidates, 'id', 'fake-cheap-a').unvalidated, true);
    assert.equal(findBy(tiers.cheap.candidates, 'id', 'fake-paid-text').verified, false);
    assert.equal(tiers.json_tier.editable, true);
    assert.ok(tiers.json_tier.requires.includes('json_mode'));
    assert.equal(tiers.deterministic.editable, false);
    assert.equal(tiers.strong.editable, true);

    // Segments mirror tiers.
    assert.equal(r.segments.length, 3);
    const cheapSeg = findBy(r.segments, 'id', 'seg-cheap');
    assert.equal(cheapSeg.primary, 'fake-cheap-a');
    assert.deepEqual(cheapSeg.fallback, ['fake-cheap-b']);
    assert.equal(cheapSeg.allow_fallback, true);
    const strongSeg = findBy(r.segments, 'id', 'seg-strong');
    assert.equal(strongSeg.primary, 'fake-strong-a');
    assert.deepEqual(strongSeg.fallback, []);
    assert.equal(strongSeg.allow_fallback, false);
    const detSeg = findBy(r.segments, 'id', 'seg-det');
    assert.equal(detSeg.primary, null);
    assert.deepEqual(detSeg.fallback, []);

    // Key status: env / credential-name presence booleans only. Values never read or echoed.
    const keys = Object.fromEntries(r.key_status.map((k) => [k.provider, k]));
    assert.equal(keys['fake-text'].key_name, 'ARMYWAN_PORTAL_TEST_KEY');
    assert.equal(keys['fake-text'].env_present, true);
    assert.equal(keys['fake-text'].credential_name_present, true);
    assert.equal(keys['fake-text'].status, 'PRESENT');
    assert.equal(keys['fake-text'].source, 'env');
    assert.equal(keys['fake-confirmed'].key_name, 'ARMYWAN_PORTAL_TEST_CONFIRMED_KEY');
    assert.equal(keys['fake-confirmed'].env_present, false);
    assert.equal(keys['fake-confirmed'].credential_name_present, true);
    assert.equal(keys['fake-confirmed'].status, 'PRESENT');
    assert.equal(keys['fake-confirmed'].source, 'credentials');
    assert.equal(keys['fake-paid'].credential_name_present, false);
    for (const k of r.key_status) {
      assert.equal('value' in k, false, 'key_status must not carry values');
      assert.equal('secret' in k, false, 'key_status must not carry secrets');
    }
    assertNoSecrets(JSON.stringify(r.key_status), 'key_status');
    assert.equal(/cred-SECRET|runtime-ENV-SECRET/.test(res.text), false);

    // Consistency of registry <-> generated presets <-> roster, computed fresh.
    const c = r.consistency;
    assert.equal(c.ok, true, `expected consistent fixture: ${JSON.stringify(c.problems || c.summary)}`);
    assert.equal(c.status, 'CONSISTENT');
    assert.equal(c.registry.ok, true);
    assert.equal(c.presets.ok, true);
    assert.equal(c.roster.ok, true);
    assert.equal(c.presets.count_expected, 3);
    assert.equal(c.presets.count_actual, 3);
    assert.equal(c.problem_count, 0);

    // Fresh fixture: no draft, no audit, no last confirmation, no trials; injected runners present.
    assert.equal(r.draft.exists, false);
    assert.equal(r.audit_count, 0);
    assert.deepEqual(r.audit, []);
    assert.equal(r.last_confirmation, null);
    assert.deepEqual(r.trial_log, []);
    assert.equal(r.runners.rebuild.present, true);
    assert.equal(r.runners.rebuild.default, false);
    assert.equal(r.runners.trial.present, true);
    assert.equal(r.runners.trial.default, false);

    // Nothing was written by reading state.
    assert.equal(h.auditLines().length, 0);
    assert.equal(h.rebuildCalls().length, 0);
    assert.equal(h.trialCalls().length, 0);
  } finally {
    await h.close();
    if (previousKey === undefined) delete process.env.ARMYWAN_PORTAL_TEST_KEY;
    else process.env.ARMYWAN_PORTAL_TEST_KEY = previousKey;
  }
});

/* -------------------------------------------------------------------------- */
/* 2. Draft validation + rejected confirms write nothing                      */
/* -------------------------------------------------------------------------- */

test('draft validation and every rejected confirm (receipt/csrf/revision/stale) leave registry, audit and runners untouched', async () => {
  const h = await startFixture();
  try {
    const baselineText = h.registryText();
    const baselineSha = sha256(baselineText);

    // --- draft validation: registry stays untouched for every bad draft
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { cheap: { primary: 'fake-strong-a', fallback: [] } } }), 400, 'MODEL_NOT_ELIGIBLE');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { json_tier: { primary: 'fake-confirmed', fallback: [] } } }), 400, 'MODEL_CAPABILITY_MISSING');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { cheap: { primary: 'fake-cheap-a', fallback: ['fake-cheap-a'] } } }), 400, 'FALLBACK_EQUALS_PRIMARY');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { cheap: { primary: 'fake-cheap-a', fallback: ['fake-cheap-b', 'fake-cheap-b'] } } }), 400, 'DUPLICATE_FALLBACK');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { deterministic: { primary: 'fake-cheap-a', fallback: [] } } }), 400, 'TIER_NOT_EDITABLE');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { nope: { primary: 'fake-cheap-a', fallback: [] } } }), 400, 'UNKNOWN_TIER');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { cheap: { primary: 'fake-cheap-a', fallback: [] } }, bogus: 1 }), 400, 'UNKNOWN_FIELD');
    await expectError(await h.post('/api/v5/routing/draft', { tiers: { cheap: { primary: 'fake-cheap-b', fallback: ['fake-cheap-a'] } }, expected_revision: '0' }), 400, 'INVALID_EXPECTED_REVISION');
    await expectError(await h.post('/api/v5/routing/draft', {}), 400, 'INVALID_DRAFT');
    assert.equal(h.registryText(), baselineText);
    assert.equal(fs.existsSync(h.draftFile), false, 'invalid drafts must not create a draft file');
    assert.equal(fs.existsSync(h.auditFile), false);
    assert.equal(h.rebuildCalls().length, 0);

    // A "draft" identical to the registry is a no-op: no draft file, nothing saved.
    const noop = await h.post('/api/v5/routing/draft', { tiers: { cheap: { primary: 'fake-cheap-a', fallback: ['fake-cheap-b'] } }, expected_revision: 0 });
    assert.equal(noop.status, 200);
    assert.equal(noop.json().saved, false);
    assert.equal(noop.json().deleted, true);
    assert.equal(noop.json().revision, 0);
    assert.equal(fs.existsSync(h.draftFile), false);

    // --- valid draft: stored with revision 1; registry/file untouched, no rebuild yet
    const draftBody = { tiers: { cheap: { primary: 'fake-cheap-b', fallback: ['fake-cheap-a'] } }, expected_revision: 0, actor: 'tester', note: 'swap cheap primary/fallback' };
    const saved = await h.post('/api/v5/routing/draft', draftBody);
    assert.equal(saved.status, 200, saved.text.slice(0, 300));
    const sj = saved.json();
    assert.equal(sj.ok, true);
    assert.equal(sj.saved, true);
    assert.equal(sj.revision, 1);
    assert.equal(sj.draft.exists, true);
    assert.equal(sj.draft.revision, 1);
    assert.equal(sj.draft.stale, false);
    assert.equal(sj.draft.changes.cheap.primary, 'fake-cheap-b');
    assert.deepEqual(sj.draft.changes.cheap.fallback, ['fake-cheap-a']);
    assert.equal(sj.draft.before.cheap.primary, 'fake-cheap-a');
    assert.equal(sj.draft.after.cheap.primary, 'fake-cheap-b');
    assert.equal(sj.routing.registry.sha256, baselineSha);
    assert.equal(h.registryText(), baselineText, 'saving a draft must not modify the registry');
    assert.equal(h.auditLines().length, 0);
    assert.equal(h.rebuildCalls().length, 0);

    // Stale expected_revision on draft save is rejected without touching the stored draft.
    await expectError(await h.post('/api/v5/routing/draft', { ...draftBody, expected_revision: 0 }), 409, 'DRAFT_REVISION_CONFLICT');
    assert.equal(JSON.parse(fs.readFileSync(h.draftFile, 'utf8')).revision, 1);

    // --- confirm rejections: every one must leave registry / audit / rebuild untouched
    await expectError(await h.post('/api/v5/routing/confirm', { expected_revision: 1 }), 400, 'APPROVAL_RECEIPT_REQUIRED');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: '   ', expected_revision: 1 }), 400, 'APPROVAL_RECEIPT_REQUIRED');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: '', expected_revision: 1 }), 400, 'APPROVAL_RECEIPT_REQUIRED');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 'APR-1', expected_revision: 0 }), 409, 'DRAFT_REVISION_CONFLICT');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 123, expected_revision: 1 }), 400, 'INVALID_APPROVAL_RECEIPT');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 'APR-1\nX-Injected: yes', expected_revision: 1 }), 400, 'INVALID_APPROVAL_RECEIPT');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 'x'.repeat(201), expected_revision: 1 }), 400, 'INVALID_APPROVAL_RECEIPT');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 'APR-VALID-1', expected_revision: 1, bogus: true }), 400, 'UNKNOWN_FIELD');

    // CSRF: same body and valid receipt, but without the portal token -> 403, nothing written.
    const noCsrf = await h.post('/api/v5/routing/confirm', { approval_receipt: 'APR-VALID-1', expected_revision: 1 }, { Origin: h.origin, 'Content-Type': 'application/json' });
    await expectError(noCsrf, 403, 'CSRF_TOKEN_REJECTED');

    // At this point nothing was written by any rejected call.
    assert.equal(h.registryText(), baselineText);
    assert.equal(fs.existsSync(h.auditFile), false, 'rejected confirms must not append audit entries');
    assert.equal(h.rebuildCalls().length, 0, 'rejected confirms must not invoke the rebuild CLI');
    assert.equal(fs.existsSync(h.lastFile), false);
    assert.equal(JSON.parse(fs.readFileSync(h.draftFile, 'utf8')).revision, 1);

    // --- stale draft: registry changed after the draft was saved
    fs.appendFileSync(h.registryFile, '\n# external edit by another writer\n', 'utf8');
    const editedText = h.registryText();
    const stale = await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 'APR-VALID-1', expected_revision: 1 }), 409, 'DRAFT_STALE');
    assert.equal(stale.error.details.current_registry, sha256(editedText));
    assert.equal(h.registryText(), editedText, 'stale confirm must not rewrite the externally edited registry');
    assert.equal(fs.existsSync(h.auditFile), false);
    assert.equal(h.rebuildCalls().length, 0);
    assert.equal(fs.existsSync(h.draftFile), true, 'stale draft stays for the user to re-save against the new registry');

    // Re-saving against the fresh registry succeeds (revision 2). The old expected revision stays rejected.
    const reSaved = await h.post('/api/v5/routing/draft', { ...draftBody, expected_revision: 1 });
    assert.equal(reSaved.status, 200, reSaved.text.slice(0, 300));
    assert.equal(reSaved.json().revision, 2);
    assert.equal(reSaved.json().draft.stale, false);
    assert.equal(reSaved.json().routing.registry.sha256, sha256(editedText));
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: 'APR-VALID-1', expected_revision: 1 }), 409, 'DRAFT_REVISION_CONFLICT');
    assert.equal(h.registryText(), editedText);
    assert.equal(fs.existsSync(h.auditFile), false);
    assert.equal(h.rebuildCalls().length, 0);
  } finally {
    await h.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 3. Successful confirm                                                      */
/* -------------------------------------------------------------------------- */

test('confirm: writes registry atomically, rewrites every dependent segment, appends audit, calls fake rebuild, reports consistency; no double apply', async () => {
  const h = await startFixture();
  try {
    const beforeText = h.registryText();
    const beforeSha = sha256(beforeText);
    const beforeData = YAML.parse(beforeText);
    const beforeState = (await h.get('/api/v5/routing/state')).json().routing;

    const saved = await h.post('/api/v5/routing/draft', {
      tiers: { cheap: { primary: 'fake-cheap-b', fallback: ['fake-cheap-a'] } }, expected_revision: 0, actor: 'tester', note: 'swap cheap',
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json().revision, 1);

    const receipt = 'APR-2027-0101-ROUTING-CONFIRM-001';
    const confirmed = await h.post('/api/v5/routing/confirm', { approval_receipt: receipt, expected_revision: 1, actor: 'founder-test', note: 'approve cheap swap' });
    assert.equal(confirmed.status, 200, confirmed.text.slice(0, 500));
    const j = confirmed.json();
    assert.equal(j.ok, true);
    assertNoSecrets(confirmed.text, 'confirm');
    assert.equal(j.warning, null);
    assert.match(j.message, /通过三处一致性检查/);
    const conf = j.confirmation;
    assert.match(conf.id, /^ra-[a-z0-9]+-[0-9a-f]{6}$/);
    assert.equal(conf.who, 'founder-test');
    assert.equal(conf.approval_receipt, receipt);
    assert.equal(conf.note, 'approve cheap swap');
    assert.deepEqual(conf.changed_tiers, ['cheap']);
    assert.deepEqual(conf.before.tiers.cheap, { primary: 'fake-cheap-a', fallback: ['fake-cheap-b'] });
    assert.deepEqual(conf.after.tiers.cheap, { primary: 'fake-cheap-b', fallback: ['fake-cheap-a'] });
    assert.equal(conf.before.segments['seg-cheap'].primary, 'fake-cheap-a');
    assert.equal(conf.before.segments['seg-cheap'].allow_fallback, true);
    assert.equal(conf.after.segments['seg-cheap'].primary, 'fake-cheap-b');
    assert.deepEqual(conf.after.segments['seg-cheap'].fallback, ['fake-cheap-a']);
    assert.equal(conf.after.segments['seg-cheap'].allow_fallback, true);
    assert.equal(conf.before_sha256, beforeSha);
    assert.equal(conf.after_sha256, sha256(h.registryText()));
    assert.notEqual(conf.after_sha256, beforeSha);

    // Rebuild was really invoked (fake CLI), with the freshly written registry.
    const calls = h.rebuildCalls();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].tool, 'fake-rebuild');
    assert.equal(calls[0].registry_sha256, conf.after_sha256);
    assert.ok(calls[0].argv.includes('--json'));
    assert.equal(conf.rebuild.ok, true);
    assert.equal(conf.rebuild.exit_code, 0);
    assert.equal(conf.rebuild.parsed.ok, true);

    // Consistency across registry / presets / roster.
    assert.equal(j.consistency.ok, true, JSON.stringify(j.consistency.problems || j.consistency.summary));
    assert.equal(j.consistency.status, 'CONSISTENT');
    assert.equal(j.consistency.registry_ok, true);
    assert.equal(j.consistency.presets_ok, true);
    assert.equal(j.consistency.roster_ok, true);
    assert.equal(conf.consistency.ok, true);
    assert.equal(j.routing.consistency.ok, true);
    assert.equal(j.routing.registry.sha256, conf.after_sha256);

    // Registry YAML on disk: only the intended tier + dependent segment fields changed.
    const afterData = h.registryData();
    assert.equal(afterData.tiers.cheap.primary, 'fake-cheap-b');
    assert.deepEqual(afterData.tiers.cheap.fallback, ['fake-cheap-a']);
    assert.equal(afterData.tiers.cheap.label, '经济', 'unrelated tier metadata preserved');
    const segCheap = findBy(afterData.routing_segments, 'id', 'seg-cheap');
    assert.equal(segCheap.primary, 'fake-cheap-b');
    assert.deepEqual(segCheap.fallback, ['fake-cheap-a']);
    assert.equal(segCheap.allow_fallback, true);
    assert.equal(segCheap.fallback_policy, 'tier_default', 'fallback_policy kept verbatim');
    const segStrong = findBy(afterData.routing_segments, 'id', 'seg-strong');
    assert.equal(segStrong.primary, 'fake-strong-a');
    assert.deepEqual(segStrong.fallback, []);
    assert.equal(segStrong.allow_fallback, false);
    assert.equal(segStrong.fallback_policy, 'no_fallback');
    const segDet = findBy(afterData.routing_segments, 'id', 'seg-det');
    assert.equal(segDet.primary, null);
    assert.deepEqual(segDet.fallback, []);
    assert.deepEqual(afterData.providers, beforeData.providers, 'providers untouched');
    assert.deepEqual(afterData.tiers.strong, beforeData.tiers.strong, 'untouched tiers preserved');
    assert.deepEqual(afterData.tiers.json_tier, beforeData.tiers.json_tier, 'untouched tiers preserved');
    assert.deepEqual(afterData.models, beforeData.models, 'models untouched');
    assert.deepEqual(afterData.budgets, beforeData.budgets, 'budgets untouched by a confirm');
    assert.equal(afterData.models.length, 5);
    assert.equal(afterData.registry_version, beforeData.registry_version);

    // Generated presets/roster on disk were rebuilt from the new tiers.
    const roster = JSON.parse(fs.readFileSync(h.fx.rosterPath, 'utf8'));
    assert.equal(roster.rows.length, 3);
    const alpha = findBy(roster.rows, 'preset_id', 'alpha');
    assert.equal(alpha.routing.primary, 'fake-cheap-b');
    assert.deepEqual(alpha.routing.fallback, ['fake-cheap-a']);
    assert.equal(alpha.model.model, 'fake-cheap-b');
    assert.equal(roster.routing_registry.sha256, conf.after_sha256);

    // Audit ledger: tier_change then rebuild_result, with who/when/before/after/receipt/sha.
    const audit = h.auditLines();
    assert.equal(audit.length, 2);
    const a0 = audit[0];
    assert.equal(a0.id, conf.id);
    assert.equal(a0.kind, 'tier_change');
    assert.equal(a0.who, 'founder-test');
    assert.equal(a0.approval_receipt, receipt);
    assert.ok(a0.at, 'audit entry carries a timestamp');
    assert.ok(!Number.isNaN(Date.parse(a0.at)));
    assert.deepEqual(a0.changed_tiers, ['cheap']);
    assert.deepEqual(a0.before.tiers.cheap, { primary: 'fake-cheap-a', fallback: ['fake-cheap-b'] });
    assert.deepEqual(a0.after.tiers.cheap, { primary: 'fake-cheap-b', fallback: ['fake-cheap-a'] });
    assert.equal(a0.before_sha256, beforeSha);
    assert.equal(a0.after_sha256, conf.after_sha256);
    assert.equal(a0.registry_path, 'integrations/dsh-settings/model-registry.yaml');
    assert.equal(a0.rebuild.status, 'pending');
    const a1 = audit[1];
    assert.equal(a1.kind, 'rebuild_result');
    assert.equal(a1.confirmation_id, conf.id);
    assert.equal(a1.rebuild.ok, true);
    assert.equal(a1.rebuild.exit_code, 0);

    // Draft is consumed; last confirmation cached.
    assert.equal(fs.existsSync(h.draftFile), false);
    const last = JSON.parse(fs.readFileSync(h.lastFile, 'utf8'));
    assert.equal(last.id, conf.id);
    assert.equal(last.rebuild.ok, true);
    assert.equal(last.approval_receipt, receipt);

    // Fresh state reflects the confirmed configuration everywhere.
    const state = (await h.get('/api/v5/routing/state')).json().routing;
    assert.equal(state.registry.sha256, conf.after_sha256);
    assert.equal(state.audit_count, 2);
    assert.equal(state.audit.length, 2);
    assert.equal(state.audit[0].kind, 'rebuild_result', 'audit newest-first');
    assert.equal(state.audit[1].kind, 'tier_change');
    assert.equal(state.audit[1].approval_receipt, receipt);
    assert.equal(state.last_confirmation.id, conf.id);
    assert.equal(state.last_confirmation.approval_receipt, receipt);
    assert.equal(state.draft.exists, false);
    const cheapTier = findBy(state.tiers, 'id', 'cheap');
    assert.equal(cheapTier.primary, 'fake-cheap-b');
    assert.deepEqual(cheapTier.fallback, ['fake-cheap-a']);
    const cheapSeg = findBy(state.segments, 'id', 'seg-cheap');
    assert.equal(cheapSeg.primary, 'fake-cheap-b');
    assert.equal(state.consistency.ok, true);
    assert.equal(state.consistency.presets.count_actual, 3);

    // Cannot confirm twice: the draft is gone and nothing else is written.
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: receipt, expected_revision: 2 }), 409, 'NO_DRAFT');
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: receipt }), 409, 'NO_DRAFT');
    assert.equal(h.auditLines().length, 2);
    assert.equal(h.rebuildCalls().length, 1);
    assert.equal(state.registry.sha256, sha256(h.registryText()));
    assert.equal(beforeState.registry.sha256, beforeSha);
  } finally {
    await h.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 4. Budgets                                                                 */
/* -------------------------------------------------------------------------- */

test('budgets: validated and persisted with audit; enabling allow_paid requires a receipt; fresh trial gates follow the saved budgets', async () => {
  const h = await startFixture();
  try {
    const initialText = h.registryText();
    const initialData = YAML.parse(initialText);

    // --- validation failures write nothing
    await expectError(await h.post('/api/v5/routing/budgets', {}), 400, 'NO_BUDGET_FIELDS');
    await expectError(await h.post('/api/v5/routing/budgets', { bogus: 1 }), 400, 'UNKNOWN_FIELD');
    await expectError(await h.post('/api/v5/routing/budgets', { per_task_cap_enabled: true, per_task_cap: 0 }), 400, 'CAP_MUST_BE_POSITIVE');
    await expectError(await h.post('/api/v5/routing/budgets', { per_generation_cap_enabled: true, per_generation_cap: 0 }), 400, 'CAP_MUST_BE_POSITIVE');
    await expectError(await h.post('/api/v5/routing/budgets', { strong_quota_warning_percent: 0 }), 400, 'INVALID_BUDGET');
    await expectError(await h.post('/api/v5/routing/budgets', { strong_quota_warning_percent: 80.5 }), 400, 'INVALID_BUDGET');
    await expectError(await h.post('/api/v5/routing/budgets', { strong_quota_warning_percent: 101 }), 400, 'INVALID_BUDGET');
    await expectError(await h.post('/api/v5/routing/budgets', { per_task_cap: -1 }), 400, 'INVALID_BUDGET');
    await expectError(await h.post('/api/v5/routing/budgets', { per_task_cap: 'abc' }), 400, 'INVALID_BUDGET');
    await expectError(await h.post('/api/v5/routing/budgets', { allow_paid: 'yes' }), 400, 'INVALID_BUDGET');
    assert.equal(h.registryText(), initialText);
    assert.equal(fs.existsSync(h.auditFile), false);

    // --- save caps + warning (no paid switch yet): persisted immediately, no receipt needed
    const saved = await h.post('/api/v5/routing/budgets', {
      per_task_cap: 5, per_task_cap_enabled: true, per_generation_cap: 2.5, per_generation_cap_enabled: true,
      strong_quota_warning_percent: 75, actor: 'budget-tester', note: 'set caps',
    });
    assert.equal(saved.status, 200, saved.text.slice(0, 400));
    const sj = saved.json();
    assert.equal(sj.ok, true);
    assert.equal(sj.changed, true);
    assert.equal(sj.unchanged, undefined);
    assert.ok(sj.audit_id, 'budget change gets an audit id');
    assert.equal(sj.budgets.per_task_cap, 5);
    assert.equal(sj.budgets.per_task_cap_enabled, true);
    assert.equal(sj.budgets.per_generation_cap, 2.5);
    assert.equal(sj.budgets.per_generation_cap_enabled, true);
    assert.equal(sj.budgets.strong_quota_warning_percent, 75);
    assert.equal(sj.budgets.allow_paid, false);
    assert.equal(sj.budgets.currency, 'CNY', 'unrelated budget metadata preserved');
    assert.equal(sj.budgets.paid_gate_reason, initialData.budgets.paid_gate_reason, 'paid gate reason preserved');
    assert.equal(sj.changed_fields.length, 5);
    for (const f of ['per_task_cap', 'per_generation_cap', 'per_task_cap_enabled', 'per_generation_cap_enabled', 'strong_quota_warning_percent']) {
      assert.ok(sj.changed_fields.includes(f), `changed_fields should include ${f}`);
    }
    assert.equal(sj.changed_fields.includes('allow_paid'), false);

    const after1 = h.registryData();
    assert.equal(after1.budgets.per_task_cap, 5);
    assert.equal(after1.budgets.per_generation_cap, 2.5);
    assert.equal(after1.budgets.allow_paid, false);
    assert.equal(after1.budgets.updated_by, 'budget-tester');
    assert.ok(after1.budgets.updated_at);
    assert.deepEqual(after1.models, initialData.models, 'models untouched by budget save');
    assert.deepEqual(after1.tiers, initialData.tiers, 'tiers untouched by budget save');
    assert.equal(sha256(h.registryText()), sj.routing.registry.sha256);

    let audit = h.auditLines();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].id, sj.audit_id);
    assert.equal(audit[0].kind, 'budget_change');
    assert.equal(audit[0].who, 'budget-tester');
    assert.equal(audit[0].before.budgets.per_task_cap, 0);
    assert.equal(audit[0].after.budgets.per_task_cap, 5);
    assert.equal(audit[0].after.budgets.per_generation_cap, 2.5);
    assert.equal(audit[0].after.budgets.strong_quota_warning_percent, 75);
    assert.ok(audit[0].before_sha256 && audit[0].after_sha256 && audit[0].before_sha256 !== audit[0].after_sha256);
    assert.equal(audit[0].approval_receipt, undefined);
    assert.equal(audit[0].changed_fields.length, 5);

    // Saving the same values is a no-op (no audit, no write).
    const textAfterFirst = h.registryText();
    const noop = await h.post('/api/v5/routing/budgets', {
      per_task_cap: 5, per_task_cap_enabled: true, per_generation_cap: 2.5, per_generation_cap_enabled: true,
      strong_quota_warning_percent: 75, actor: 'budget-tester',
    });
    assert.equal(noop.status, 200);
    assert.equal(noop.json().changed, false);
    assert.equal(noop.json().unchanged, true);
    assert.equal(noop.json().audit_id, null);
    assert.equal(h.registryText(), textAfterFirst);
    assert.equal(h.auditLines().length, 1);

    // --- turning allow_paid on requires a non-empty receipt; without it nothing changes
    await expectError(await h.post('/api/v5/routing/budgets', { allow_paid: true, actor: 'budget-tester' }), 400, 'APPROVAL_RECEIPT_REQUIRED');
    await expectError(await h.post('/api/v5/routing/budgets', { allow_paid: true, approval_receipt: '  ', actor: 'budget-tester' }), 400, 'APPROVAL_RECEIPT_REQUIRED');
    assert.equal(h.registryText(), textAfterFirst);
    assert.equal(h.auditLines().length, 1);

    const paidReceipt = 'APR-PAID-GATE-2027-001';
    const paid = await h.post('/api/v5/routing/budgets', { allow_paid: true, approval_receipt: paidReceipt, actor: 'founder-test', note: 'enable paid gate only' });
    assert.equal(paid.status, 200, paid.text.slice(0, 400));
    const pj = paid.json();
    assert.equal(pj.changed, true);
    assert.deepEqual(pj.changed_fields, ['allow_paid']);
    assert.equal(pj.budgets.allow_paid, true);
    assert.ok(pj.audit_id && pj.audit_id !== sj.audit_id);
    const after2 = h.registryData();
    assert.equal(after2.budgets.allow_paid, true);
    assert.equal(after2.budgets.per_task_cap, 5);
    assert.equal(after2.budgets.updated_by, 'founder-test');
    audit = h.auditLines();
    assert.equal(audit.length, 2);
    assert.equal(audit[1].id, pj.audit_id);
    assert.equal(audit[1].kind, 'budget_change');
    assert.equal(audit[1].approval_receipt, paidReceipt);
    assert.equal(audit[1].before.budgets.allow_paid, false);
    assert.equal(audit[1].after.budgets.allow_paid, true);
    assert.equal(audit[1].who, 'founder-test');
    assert.equal(sha256(h.registryText()), pj.routing.registry.sha256);

    // --- fresh state: budget values reflected; the trial gate follows the new budgets
    const state = (await h.get('/api/v5/routing/state')).json().routing;
    assert.equal(state.budgets.allow_paid, true);
    assert.equal(state.budgets.per_task_cap, 5);
    assert.equal(state.budgets.per_task_cap_enabled, true);
    assert.equal(state.budgets.per_generation_cap, 2.5);
    assert.equal(state.budgets.per_generation_cap_enabled, true);
    assert.equal(state.budgets.strong_quota_warning_percent, 75);
    assert.equal(state.audit_count, 2);
    assert.equal(state.audit[0].kind, 'budget_change');
    assert.equal(state.audit[0].approval_receipt, paidReceipt);

    const models = Object.fromEntries(state.models.map((m) => [m.id, m]));
    // Unconfirmed cost stays blocked even with allow_paid=true and positive caps (tightened pre-gate).
    const gCheap = models['fake-cheap-a'].trial_gate;
    assert.equal(gCheap.allowed, false);
    assert.equal(gCheap.paid, false);
    assert.ok(gCheap.reasons.includes('paid_or_media_model_gated'));
    assert.ok(gCheap.reasons.includes('cost_status_not_confirmed'));
    assert.equal(gCheap.reasons.includes('allow_paid_false'), false, 'allow_paid_false should be cleared');
    assert.equal(gCheap.reasons.includes('cap_zero'), false, 'cap_zero should be cleared');
    // CONFIRMED-cost paid model is now allowed through, and marked as a paid call.
    const gPaid = models['fake-paid-text'].trial_gate;
    assert.equal(gPaid.allowed, true);
    assert.equal(gPaid.paid, true);
    assert.equal(gPaid.reason, 'paid_gate_passed');
    assert.deepEqual(gPaid.reasons, []);
    // Confirmed subscription small-text path stays a non-paid allowed trial.
    const gFree = models['fake-confirmed'].trial_gate;
    assert.equal(gFree.allowed, true);
    assert.equal(gFree.paid, false);
    assert.equal(gFree.reason, 'subscription_quota_small_text_trial_allowed');
    assertNoSecrets(state ? JSON.stringify(state) : '', 'budget state');
  } finally {
    await h.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 5. Trial                                                                   */
/* -------------------------------------------------------------------------- */

test('trial: unconfirmed/gated models are blocked before the runner is called; confirmed and fully gated paid paths call the fake runner and report evidence', async () => {
  const h = await startFixture();
  try {
    // Enable the full paid gate in the fixture (paid spending is still only a fake local CLI here).
    const budgets = await h.post('/api/v5/routing/budgets', {
      per_task_cap: 5, per_task_cap_enabled: true, per_generation_cap: 2.5, per_generation_cap_enabled: true,
      strong_quota_warning_percent: 75, allow_paid: true, approval_receipt: 'APR-PAID-GATE-2027-001', actor: 'founder-test',
    });
    assert.equal(budgets.status, 200, budgets.text.slice(0, 300));
    assert.equal(budgets.json().budgets.allow_paid, true);

    // --- gated/unconfirmed model: blocked, ZERO fake-trial invocations, no evidence
    const blocked = await h.post('/api/v5/routing/trial', { model: 'fake-cheap-a', reason: 'gate check' });
    assert.equal(blocked.status, 200, blocked.text.slice(0, 300));
    const bj = blocked.json();
    assert.equal(bj.ok, true, 'a blocked trial is a successful API response');
    const bt = bj.trial;
    assert.equal(bt.status, 'blocked');
    assert.equal(bt.ok, false);
    assert.equal(bt.reason, 'budget_gate');
    assert.equal(bt.real, false);
    assert.equal(bt.call_performed, false);
    assert.equal(bt.evidence_path, null);
    assert.equal(bt.evidence_exists, false);
    assert.equal(bt.exit_code, null);
    assert.equal(bt.gate.allowed, false);
    assert.equal(bt.gate.paid, false);
    assert.ok(bt.gate.reasons.includes('paid_or_media_model_gated'));
    assert.ok(bt.gate.reasons.includes('cost_status_not_confirmed'));
    assert.equal(bt.gate.reasons.includes('allow_paid_false'), false);
    assert.equal(bt.gate.reasons.includes('cap_zero'), false);
    assert.match(bt.detail, /未发起任何调用/);
    assert.equal(h.trialCalls().length, 0, 'a blocked trial must never invoke the trial runner');
    assert.equal(fs.existsSync(path.join(h.tmpRoot, 'evidence')), false, 'blocked trial must not create evidence');
    assertNoSecrets(blocked.text, 'blocked trial');

    // --- invalid model ids are rejected before anything runs (also blocks option/argument injection)
    for (const bad of ['definitely-not-a-model', '--allow-paid', 'fake-confirmed; echo pwn', 'fake-confirmed --allow-paid', '']) {
      await expectError(await h.post('/api/v5/routing/trial', { model: bad }), 400, 'UNKNOWN_MODEL');
    }
    await expectError(await h.post('/api/v5/routing/trial', { model: 'fake-confirmed', segment: 'not-a-segment' }), 400, 'UNKNOWN_SEGMENT');
    await expectError(await h.post('/api/v5/routing/trial', { model: 'fake-confirmed', reason: 'x'.repeat(201) }), 400, 'INVALID_REASON');
    await expectError(await h.post('/api/v5/routing/trial', { model: 'fake-confirmed', bogus: 1 }), 400, 'UNKNOWN_FIELD');
    assert.equal(h.trialCalls().length, 0);

    // --- confirmed, non-paid, small-text path: fake runner is called, evidence reported
    const okRes = await h.post('/api/v5/routing/trial', { model: 'fake-confirmed', reason: 'offline fake small text trial', actor: 'tester' });
    assert.equal(okRes.status, 200, okRes.text.slice(0, 400));
    const okTrial = okRes.json().trial;
    assert.equal(okTrial.status, 'completed');
    assert.equal(okTrial.ok, true);
    assert.equal(okTrial.real, true);
    assert.equal(okTrial.call_performed, true);
    assert.equal(okTrial.exit_code, 0);
    assert.equal(okTrial.gate.allowed, true);
    assert.equal(okTrial.gate.paid, false);
    assert.equal(okTrial.gate.reason, 'subscription_quota_small_text_trial_allowed');
    assert.equal(okTrial.cost_status, 'CONFIRMED');
    assert.equal(okTrial.billing_mode, 'subscription_quota');
    const evRel = 'evidence/v5/routing/trials/fake-trial-fake-confirmed.json';
    assert.equal(okTrial.evidence_path, evRel);
    assert.equal(okTrial.evidence_exists, true);
    const evAbs = path.join(h.tmpRoot, ...evRel.split('/'));
    assert.equal(fs.existsSync(evAbs), true, 'evidence file must really exist');
    assert.equal(JSON.parse(fs.readFileSync(evAbs, 'utf8')).synthetic, true);

    let trialCalls = h.trialCalls();
    assert.equal(trialCalls.length, 1);
    let call = trialCalls[0];
    assert.equal(call.tool, 'fake-trial');
    assert.equal(call.model, 'fake-confirmed');
    assert.equal(call.allow_paid, false);
    assert.equal(call.founder_approval, false);
    assert.ok(call.argv.includes('--model'));
    assert.ok(call.argv.includes('--reason'));
    assert.ok(call.argv.includes('offline fake small text trial'));
    assert.equal(call.argv.includes('--allow-paid'), false);
    assert.equal(call.argv.includes('--founder-approval'), false);

    // --- fully gated paid path (CONFIRMED cost + allow_paid + positive enabled caps): fake runner only
    const paidRes = await h.post('/api/v5/routing/trial', { model: 'fake-paid-text', reason: 'fake paid gate path' });
    assert.equal(paidRes.status, 200, paidRes.text.slice(0, 400));
    const pj = paidRes.json();
    assert.equal(pj.trial.status, 'completed');
    assert.equal(pj.trial.ok, true);
    assert.equal(pj.trial.real, true);
    assert.equal(pj.trial.call_performed, true);
    assert.equal(pj.trial.gate.allowed, true);
    assert.equal(pj.trial.gate.paid, true);
    assert.equal(pj.trial.gate.reason, 'paid_gate_passed');
    assert.equal(pj.trial.evidence_path, 'evidence/v5/routing/trials/fake-trial-fake-paid-text.json');
    assert.equal(pj.trial.evidence_exists, true);
    assert.equal(fs.existsSync(path.join(h.tmpRoot, 'evidence', 'v5', 'routing', 'trials', 'fake-trial-fake-paid-text.json')), true);
    trialCalls = h.trialCalls();
    assert.equal(trialCalls.length, 2);
    call = trialCalls[1];
    assert.equal(call.model, 'fake-paid-text');
    assert.equal(call.allow_paid, true);
    assert.equal(call.founder_approval, true);
    assert.ok(call.argv.includes('--model'));
    assert.ok(call.argv.includes('--allow-paid'));
    assert.ok(call.argv.includes('--founder-approval'));
    assertNoSecrets(paidRes.text, 'paid trial');

    // Trial log: newest first, blocked and completed entries recorded; budget audit untouched.
    const state = (await h.get('/api/v5/routing/state')).json().routing;
    assert.equal(state.trial_log.length, 3);
    assert.equal(state.trial_log[0].model, 'fake-paid-text');
    assert.equal(state.trial_log[0].status, 'completed');
    assert.equal(state.trial_log[1].model, 'fake-confirmed');
    assert.equal(state.trial_log[1].status, 'completed');
    assert.equal(state.trial_log[2].model, 'fake-cheap-a');
    assert.equal(state.trial_log[2].status, 'blocked');
    assert.equal(state.trial_log[2].call_performed, false);
    assert.equal(state.audit_count, 1, 'trials are not registry changes');
    const trialLogLines = readJsonLines(h.trialLogFile);
    assert.equal(trialLogLines.length, 3);
    assert.equal(trialLogLines[0].status, 'blocked');
    assert.equal(trialLogLines[0].call_performed, false);
  } finally {
    await h.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 6. Rebuild failure is never success                                        */
/* -------------------------------------------------------------------------- */

function failRebuildScript() {
  return String.raw`'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
function arg(name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; }
const callsLog = arg('--calls');
if (callsLog) fs.appendFileSync(callsLog, JSON.stringify({ tool: 'fake-rebuild-fail', argv: args }) + '\n', 'utf8');
process.stdout.write(JSON.stringify({ ok: false, error: 'registry_invalid', errors: ['segment seg-cheap: simulated failure'] }) + '\n');
process.exit(1);
`;
}

test('rebuild failure: confirm returns 502 (never success), registry written, audit records the failure, state reports mismatch', async () => {
  const failScript = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-routing-failre-')), 'fail-rebuild.cjs');
  fs.writeFileSync(failScript, failRebuildScript(), 'utf8');
  let h;
  h = await startFixture({
    afterFixture: (fx) => {
      fx.rebuildCmd = [process.execPath, failScript, '--json', '--calls', fx.rebuildCalls];
    },
  });
  try {
    // Seeded presets/roster are consistent before the confirm (injected failing rebuild is only used on confirm).
    const beforeState = (await h.get('/api/v5/routing/state')).json().routing;
    assert.equal(beforeState.consistency.ok, true);
    assert.equal(beforeState.runners.rebuild.present, true);
    const beforeSha = beforeState.registry.sha256;

    const saved = await h.post('/api/v5/routing/draft', {
      tiers: { cheap: { primary: 'fake-cheap-b', fallback: ['fake-cheap-a'] } }, expected_revision: 0, actor: 'tester',
    });
    assert.equal(saved.status, 200);

    const receipt = 'APR-REBUILD-FAIL-001';
    const res = await h.post('/api/v5/routing/confirm', { approval_receipt: receipt, expected_revision: 1, actor: 'founder-test' });
    assert.equal(res.status, 502, `expected 502 REBUILD_FAILED, got ${res.status}: ${res.text.slice(0, 300)}`);
    const j = res.json();
    assert.equal(j.ok, false);
    assert.equal(j.error.code, 'REBUILD_FAILED');
    assert.match(j.error.message, /不能视为成功/);
    assert.equal(j.error.message.includes('通过三处一致性检查'), false);
    const conf = j.error.details.confirmation;
    assert.match(conf.id, /^ra-/);
    assert.equal(conf.approval_receipt, receipt);
    assert.equal(conf.rebuild.ok, false);
    assert.equal(conf.rebuild.exit_code, 1);
    assert.equal(conf.rebuild.error, 'registry_invalid');
    assert.equal(conf.consistency.ok, false);
    assert.equal(j.error.details.rebuild.ok, false);
    assert.equal(j.error.details.rebuild.exit_code, 1);
    assert.equal(j.error.details.consistency.ok, false);
    assert.equal(j.error.details.consistency.presets.ok, false, 'stale presets must fail consistency');
    assert.equal(conf.consistency.presets_ok, false);
    assert.equal(conf.consistency.roster_ok, false);
    assert.equal(conf.consistency.registry_ok, true);

    // The registry WAS written (tier change applied) and the draft consumed; runner was called once.
    const afterData = h.registryData();
    assert.equal(afterData.tiers.cheap.primary, 'fake-cheap-b');
    assert.equal(sha256(h.registryText()), conf.after_sha256);
    assert.notEqual(conf.after_sha256, beforeSha);
    assert.equal(fs.existsSync(h.draftFile), false);
    const rebuildCalls = h.rebuildCalls();
    assert.equal(rebuildCalls.length, 1);
    assert.equal(rebuildCalls[0].tool, 'fake-rebuild-fail');

    // Audit: tier_change + rebuild_result(ok:false, exit 1, error registry_invalid, parsed errors kept).
    const audit = h.auditLines();
    assert.equal(audit.length, 2);
    assert.equal(audit[0].kind, 'tier_change');
    assert.equal(audit[0].id, conf.id);
    assert.equal(audit[0].approval_receipt, receipt);
    assert.equal(audit[1].kind, 'rebuild_result');
    assert.equal(audit[1].confirmation_id, conf.id);
    assert.equal(audit[1].rebuild.ok, false);
    assert.equal(audit[1].rebuild.exit_code, 1);
    assert.equal(audit[1].rebuild.error, 'registry_invalid');
    assert.match(JSON.stringify(audit[1].rebuild.parsed), /simulated failure/);

    // Cached last confirmation is truthful about the failure.
    const last = JSON.parse(fs.readFileSync(h.lastFile, 'utf8'));
    assert.equal(last.id, conf.id);
    assert.equal(last.rebuild.ok, false);

    // Generated presets/roster stay on the old config (rebuild wrote nothing): fresh state shows mismatch.
    const roster = JSON.parse(fs.readFileSync(h.fx.rosterPath, 'utf8'));
    assert.equal(roster.rows.find((r) => r.preset_id === 'alpha').routing.primary, 'fake-cheap-a');
    const state = (await h.get('/api/v5/routing/state')).json().routing;
    assert.equal(state.registry.sha256, conf.after_sha256);
    assert.equal(state.consistency.ok, false);
    assert.equal(state.consistency.status, 'MISMATCH');
    assert.equal(state.consistency.registry.ok, true, 'registry itself is valid; the generated copies are stale');
    assert.equal(state.consistency.presets.ok, false);
    assert.equal(state.consistency.roster.ok, false);
    assert.equal(state.draft.exists, false);
    assert.equal(state.audit_count, 2);
    assert.equal(state.last_confirmation.id, conf.id);
    assert.equal(state.last_confirmation.rebuild.ok, false);
    const cheapTier = state.tiers.find((t) => t.id === 'cheap');
    assert.equal(cheapTier.primary, 'fake-cheap-b');

    // A second confirm cannot re-run the rebuild on the failed state.
    await expectError(await h.post('/api/v5/routing/confirm', { approval_receipt: receipt }), 409, 'NO_DRAFT');
    assert.equal(h.rebuildCalls().length, 1);
    assert.equal(h.auditLines().length, 2);
  } finally {
    await h.close();
  }
});

/* -------------------------------------------------------------------------- */
/* 7. Static UI                                                               */
/* -------------------------------------------------------------------------- */

test('static UI: #routing is a top-level view beside settings/delivery, assets are served, and no key input exists', async () => {
  const h = await startFixture();
  try {
    const home = await h.get('/');
    assert.equal(home.status, 200);
    assert.match(home.headers['content-type'], /^text\/html/);
    assert.match(home.headers['content-security-policy'], /script-src 'self'/);
    const html = home.text;

    // Nav entry exists at the same level as settings and delivery, with a stable hash route.
    const iSettings = html.indexOf('data-route="settings"');
    const iRouting = html.indexOf('data-route="routing"');
    const iDelivery = html.indexOf('data-route="delivery"');
    assert.ok(iSettings > 0 && iRouting > iSettings && iDelivery > iRouting, 'nav order: settings < routing < delivery');
    assert.ok(html.includes('href="#routing"'));
    assert.ok(html.includes('模型与配额'));
    assert.ok(html.includes('id="view-routing"'));
    assert.ok(html.includes('data-view="routing"'));
    assert.ok(html.includes('portal/v5-routing.css'));
    assert.ok(html.includes('portal/v5-routing.js'));
    // Existing views are still present.
    for (const view of ['desk', 'legion', 'settings', 'delivery']) {
      assert.ok(html.includes(`id="view-${view}"`), `existing view ${view} still present`);
    }

    const css = await h.get('/portal/v5-routing.css');
    assert.equal(css.status, 200);
    assert.match(css.headers['content-type'], /^text\/css/);
    assert.ok(css.text.includes('.rt-cons-grid'), 'routing stylesheet is the served asset');

    const routingJs = await h.get('/portal/v5-routing.js');
    assert.equal(routingJs.status, 200);
    assert.match(routingJs.headers['content-type'], /javascript/);
    const rjs = routingJs.text;
    for (const marker of ['data-routing-form="draft"', 'data-routing-form="confirm"', 'data-routing-form="budgets"', 'data-routing-form="trial"', 'name="approval_receipt"', 'window.ArmyWanV5Routing']) {
      assert.ok(rjs.includes(marker), `routing JS should contain ${marker}`);
    }
    assert.equal(rjs.includes('type="password"'), false, 'routing UI must not have a password/key input');
    assert.equal(/name=["']?(api[_-]?key|secret|token)/i.test(rjs), false, 'routing UI must not submit secret fields');
    assert.equal(rjs.includes('api_key_env'), false, 'routing UI never handles the key env value field');
    assert.equal(rjs.includes('approval_receipt'), true, 'approval receipt (audit text) is the only approval field');

    const v5js = await h.get('/portal/v5.js');
    assert.equal(v5js.status, 200);
    assert.ok(v5js.text.includes("'routing'"), 'v5.js knows the routing view');
    assert.ok(v5js.text.includes('ArmyWanV5Routing'), 'v5.js delegates rendering the routing view');
    assert.ok(v5js.text.includes('模型与配额'));

    // The routing view added to index.html has no key/password input. (The legacy DSH
    // settings view still has its pre-existing dsh-cred-value password field; not ours.)
    const rStart = html.indexOf('id="view-routing"');
    const rEnd = html.indexOf('</section>', rStart);
    const routingSection = html.slice(rStart, rEnd);
    assert.ok(routingSection.length > 20);
    assert.equal(routingSection.includes('type="password"'), false);
    assert.equal(/name=["'](api[_-]?key|secret)/i.test(routingSection), false);

    // API-only seam: the CSS/JS names above are reachable without any data writes.
    assert.equal(fs.existsSync(h.auditFile), false);
    assert.equal(h.rebuildCalls().length, 0);
  } finally {
    await h.close();
  }
});
