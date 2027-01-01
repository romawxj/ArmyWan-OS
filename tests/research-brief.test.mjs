/**
 * RQ-302 · Research brief + read-only channel gateway tests.
 *
 * Hermetic: every test builds its own temp root (copying only the real policy + schema)
 * and a synthetic local corpus adapter. No network, no writes to the repo's shared
 * knowledge/research-sources.yaml or knowledge/research-briefs/latest.json.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ResearchGateway,
  LocalCorpusAdapter,
  AgentReachCliAdapter,
  buildAgentReachArgv,
  parseAgentReachEnvelope,
  buildBrief,
  validateResearchBrief,
  validateBriefSchema,
  assertValidBrief,
  expectedBriefId,
  computeStats,
  registerBrief,
  freshnessReport,
  loadResearchRegistry,
  loadResearchPolicy,
  loadResearchPortalState,
  portalChannels,
  findCredentialKeys,
  READ_ONLY_ACTIONS,
  ERROR_CODES,
} from '../packages/research/index.mjs';
import { sha256Hex } from '../packages/audit/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXED = '2026-12-29T10:00:00.000Z';
const TOPIC = '智能睡眠抱枕：七类知识源内容证据简报';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

function makeRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'armywan-rq302-'));
  mkdirSync(join(root, 'policies'), { recursive: true });
  mkdirSync(join(root, 'schemas', 'v3'), { recursive: true });
  cpSync(join(REPO_ROOT, 'policies', 'research-channels.yaml'), join(root, 'policies', 'research-channels.yaml'));
  cpSync(join(REPO_ROOT, 'schemas', 'v3', 'research-brief.schema.json'), join(root, 'schemas', 'v3', 'research-brief.schema.json'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function fixtureDocs() {
  return [
    { id: 'bili-1', channel: 'bilibili', title: '睡眠抱枕开箱实测：产品细节', url: 'https://fixture.armywan.local/bilibili/bili-1', content: '合成夹具：睡眠抱枕开箱实测，讨论材质、做工与产品细节。', published_at: '2026-12-20T00:00:00Z' },
    { id: 'bili-2', channel: 'bilibili', title: '睡眠抱枕选购对比', url: 'https://fixture.armywan.local/bilibili/bili-2', content: '合成夹具：睡眠抱枕选购对比，价格带与卖点。', published_at: '2026-12-21T00:00:00Z' },
    { id: 'xhs-1', channel: 'xiaohongshu', title: '睡眠抱枕品牌种草笔记', url: 'https://fixture.armywan.local/xiaohongshu/xhs-1', content: '合成夹具：睡眠抱枕品牌调性与人群记忆点。', published_at: '2026-12-19T00:00:00Z' },
    { id: 'v2ex-1', channel: 'v2ex', title: '睡眠抱枕真实用户讨论', url: 'https://fixture.armywan.local/v2ex/v2ex-1', content: '合成夹具：睡眠抱枕夜醒、入睡困难与真实反馈。', published_at: '2026-12-18T00:00:00Z' },
    { id: 'yt-1', channel: 'youtube', title: '睡眠抱枕科普证据视频', url: 'https://fixture.armywan.local/youtube/yt-1', content: '合成夹具：睡眠抱枕与睡眠质量相关的公开研究线索。', published_at: '2026-12-17T00:00:00Z' },
    { id: 'xq-1', channel: 'xueqiu', title: '睡眠抱枕赛道与商业目标', url: 'https://fixture.armywan.local/xueqiu/xq-1', content: '合成夹具：睡眠抱枕市场规模、渠道与商业目标讨论。', published_at: '2026-12-16T00:00:00Z' },
    { id: 'gh-1', channel: 'github', title: '睡眠抱枕素材与可复用资产', url: 'https://fixture.armywan.local/github/gh-1', content: '合成夹具：睡眠抱枕素材包、脚本模板与可复用资产。', published_at: '2026-12-15T00:00:00Z' },
    { id: 'web-1', channel: 'web', title: '睡眠抱枕平台规则与广告法', url: 'https://fixture.armywan.local/web/web-1', content: '合成夹具：睡眠抱枕广告宣称边界与平台规则。', published_at: '2026-12-14T00:00:00Z' },
  ];
}

function countingGateway(t, root, { docs = fixtureDocs(), now = FIXED, policy } = {}) {
  const base = new LocalCorpusAdapter({ docs });
  const calls = [];
  const adapter = { name: 'counting-local', invoke(call) { calls.push(call); return base.invoke(call); } };
  const gw = new ResearchGateway({ root, policy, adapter, clock: () => new Date(now), auditFile: 'knowledge/research-briefs/audit.jsonl' });
  return { gw, calls, base };
}

function sourcedFindings() {
  const channels = ['bilibili', 'xiaohongshu', 'v2ex', 'youtube', 'xueqiu', 'github', 'web'];
  const categories = ['product', 'brand', 'audience', 'evidence', 'business-goal', 'material', 'platform-rule'];
  return categories.map((category, i) => ({
    category,
    statement: `合成夹具证据 ${i + 1}：${category} 类目的来源可核验结论`,
    confidence: 0.86,
    source: {
      url: `https://fixture.armywan.local/${channels[i]}/doc-${i + 1}`,
      channel: channels[i],
      title: `合成夹具证据 ${i + 1}`,
      fetched_at: FIXED,
      content_hash: sha256Hex(`fixture-content-${i + 1}`),
    },
  }));
}

function allFindings() {
  return [
    ...sourcedFindings(),
    { category: 'audience', statement: '无来源假设：用户更愿意在夜间使用', confidence: 0.92 },
    { category: 'brand', statement: '坏来源假设：链接与哈希均不合法', confidence: 0.9, source: { url: 'ftp://not-http', channel: 'bilibili', fetched_at: '2026-12-29', content_hash: 'abc' } },
  ];
}

// ---------------------------------------------------------------------------------------------

test('RQ-302 policy: 14 channels are read-only, 17 allowed actions, write actions denied', (t) => {
  const root = makeRoot(t);
  const policy = loadResearchPolicy({ root });
  assert.equal(policy.read_only.mode, 'strict');
  assert.equal(policy.read_only.unknown_policy, 'deny');
  assert.equal(policy.read_only.allowed_actions.length, 17);
  assert.deepEqual([...policy.read_only.allowed_actions].sort(), [...READ_ONLY_ACTIONS].sort());
  for (const denied of ['post', 'publish', 'comment', 'reply', 'like', 'dm', 'delete', 'write']) {
    assert.equal(policy.read_only.allowed_actions.includes(denied), false, `${denied} must never be allowed`);
    assert.ok(policy.read_only.denied_actions.includes(denied), `${denied} should be listed as denied`);
  }
  assert.equal(policy.channels.length, 14);
  for (const channel of policy.channels) {
    assert.equal(channel.read_only, true, `${channel.id} must be read_only`);
    assert.equal(channel.enabled, true, `${channel.id} enabled`);
    for (const action of channel.actions) assert.ok(policy.read_only.allowed_actions.includes(action), `${channel.id}:${action} must be in the read-only allowlist`);
  }
  assert.equal(policy.cloud_mcp.enabled, false);
  assert.equal(policy.upstream.commit, '6b0b283ef90c6078ba1e49d84bfd8b1b24b05722');
  assert.equal(policy.validity_days['platform-rule'], 7);
  assert.equal(policy.validity_days.product, 14);
  assert.equal(policy.validity_days['business-goal'], 90);
  const channels = portalChannels(policy);
  assert.equal(channels.length, 14);
  for (const channel of channels) assert.deepEqual(Object.keys(channel).sort(), ['enabled', 'id', 'label', 'read_only']);
  assert.ok(channels.every((channel) => channel.enabled === true && channel.read_only === true && typeof channel.label === 'string' && channel.label.length > 0));
});

test('RQ-302 read-only gateway: platform write actions are refused before the adapter', (t) => {
  const root = makeRoot(t);
  const { gw, calls } = countingGateway(t, root);
  for (const [channel, action] of [['xiaohongshu', 'post'], ['bilibili', 'comment'], ['bilibili', 'publish'], ['xiaohongshu', 'like'], ['web', 'write']]) {
    assert.throws(() => gw.dispatch(channel, action, { text: 'must never leave the machine' }), (err) => {
      assert.equal(err.code, ERROR_CODES.READ_ONLY_VIOLATION);
      return true;
    });
  }
  assert.equal(calls.length, 0, 'adapter must never be called for refused write actions');
  assert.equal(gw.stats.blocked_writes, 5);
  assert.equal(gw.stats.external_writes, 0);
  assert.throws(() => gw.dispatch('tiktok', 'search', { query: '睡眠抱枕' }), (err) => err.code === ERROR_CODES.CHANNEL_UNKNOWN);
  assert.throws(() => gw.dispatch('v2ex', 'search', { query: '睡眠抱枕' }), (err) => err.code === ERROR_CODES.ACTION_NOT_SUPPORTED);
  assert.equal(calls.length, 0);
  const audit = gw.auditJsonLines().trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(audit.filter((event) => event.status === 'blocked').length >= 7);
  assert.ok(audit.every((event) => event.status !== 'ok'));
});

test('RQ-302 fail-closed: tampered strict policy, non-read-only channel, disabled channel, weak policy', (t) => {
  const root = makeRoot(t);
  const policy = loadResearchPolicy({ root });

  // Even if both allowlists were tampered to include a write action, the adapter refuses it.
  const tampered = structuredClone(policy);
  tampered.read_only.allowed_actions.push('post');
  tampered.channels.find((ch) => ch.id === 'xiaohongshu').actions.push('post');
  const base = new LocalCorpusAdapter({ docs: fixtureDocs() });
  let invoked = 0;
  // Count adapter invocations that were actually accepted (returned items), not refused ones.
  const adapter = { name: 'counting', invoke(call) { const out = base.invoke(call); invoked += 1; return out; } };
  const tamperedGw = new ResearchGateway({ root, policy: tampered, adapter, clock: () => new Date(FIXED) });
  assert.throws(() => tamperedGw.dispatch('xiaohongshu', 'post', { text: 'x' }), (err) => err.code === ERROR_CODES.READ_ONLY_VIOLATION);
  assert.equal(invoked, 0);

  const notRo = structuredClone(policy);
  notRo.channels.find((ch) => ch.id === 'bilibili').read_only = false;
  const notRoGw = new ResearchGateway({ root, policy: notRo, adapter, clock: () => new Date(FIXED) });
  assert.throws(() => notRoGw.read('bilibili', 'https://fixture.armywan.local/x'), (err) => err.code === ERROR_CODES.CHANNEL_NOT_READ_ONLY);

  const disabled = structuredClone(policy);
  disabled.channels.find((ch) => ch.id === 'xiaohongshu').enabled = false;
  const disabledGw = new ResearchGateway({ root, policy: disabled, adapter, clock: () => new Date(FIXED) });
  assert.throws(() => disabledGw.search('xiaohongshu', '睡眠抱枕'), (err) => err.code === ERROR_CODES.CHANNEL_DISABLED);

  const weak = structuredClone(policy);
  weak.read_only.mode = 'permissive';
  const weakGw = new ResearchGateway({ root, policy: weak, adapter, clock: () => new Date(FIXED) });
  assert.throws(() => weakGw.search('bilibili', '睡眠抱枕'), (err) => err.code === ERROR_CODES.POLICY_INVALID);
  assert.equal(invoked, 0, 'no adapter call may happen when policy/channel/action is refused');
});

test('RQ-302 credential params are rejected and never reach adapter or audit log', (t) => {
  const root = makeRoot(t);
  const { gw, calls } = countingGateway(t, root);
  const secret = 'SESSDATA=top-secret-cookie-value';
  assert.throws(
    () => gw.dispatch('bilibili', 'read', { target: 'https://fixture.armywan.local/bilibili/bili-1', cookie: secret }),
    (err) => err.code === ERROR_CODES.CREDENTIAL_PARAM_REJECTED,
  );
  assert.throws(
    () => gw.dispatch('bilibili', 'read', { target: 'https://fixture.armywan.local/bilibili/bili-1', auth: { access_token: 'tok-123' } }),
    (err) => err.code === ERROR_CODES.CREDENTIAL_PARAM_REJECTED,
  );
  assert.equal(calls.length, 0);
  const auditPath = join(root, 'knowledge', 'research-briefs', 'audit.jsonl');
  const auditText = readFileSync(auditPath, 'utf8');
  assert.equal(auditText.includes('SESSDATA'), false);
  assert.equal(auditText.includes('top-secret-cookie-value'), false);
  assert.equal(auditText.includes('tok-123'), false);
  for (const line of auditText.trim().split('\n')) {
    const event = JSON.parse(line);
    assert.equal(event.status, 'blocked');
    assert.equal(event.code, ERROR_CODES.CREDENTIAL_PARAM_REJECTED);
    assert.equal(event.params, undefined, 'blocked credential attempts are not logged with params');
  }
  assert.deepEqual(findCredentialKeys({ a: { password: 'x', nested: [{ api_key: 'y' }] } }).sort(), ['a.nested[0].api_key', 'a.password']);
  assert.throws(() => gw.search('bilibili', '   '), (err) => err.code === ERROR_CODES.BAD_INPUT);
  assert.throws(() => gw.search('bilibili', '睡眠抱枕', { limit: 0 }), (err) => err.code === ERROR_CODES.BAD_INPUT);
});

test('RQ-302 cache: read-only calls are hashed, cached, reused within 72h and expired afterwards', (t) => {
  const root = makeRoot(t);
  const doc = fixtureDocs()[0];
  let now = Date.parse(FIXED);
  const base = new LocalCorpusAdapter({ docs: fixtureDocs() });
  const calls = [];
  const adapter = { name: 'counting-local', invoke(call) { calls.push(call); return base.invoke(call); } };
  const gw = new ResearchGateway({ root, adapter, clock: () => new Date(now), auditFile: 'knowledge/research-briefs/audit.jsonl' });

  const search = gw.search('bilibili', '睡眠抱枕', { limit: 2 });
  assert.equal(search.action, 'search');
  assert.equal(search.items.length, 2);
  assert.equal(search.meta.cache, 'miss');
  const read = gw.read('bilibili', doc.url);
  assert.equal(read.items[0].content_hash, sha256Hex(doc.content));
  assert.equal(read.items[0].fetched_at, FIXED);
  assert.equal(calls.length, 2);
  assert.deepEqual(gw.snapshotStats(), {
    dispatches: 2, ok: 2, adapter_calls: 2, cache_hits: 0, cache_misses: 2, cache_writes: 2,
    blocked_writes: 0, blocked_actions: 0, errors: 0, external_writes: 0,
  });

  // +1h, identical calls: served from disk cache, adapter untouched, content hash unchanged.
  now += 1 * HOUR;
  const search2 = gw.search('bilibili', '睡眠抱枕', { limit: 2 });
  const read2 = gw.read('bilibili', doc.url);
  assert.equal(search2.meta.cache, 'hit');
  assert.equal(read2.meta.cache, 'hit');
  assert.equal(search2.meta.adapter_calls_this_dispatch, 0);
  assert.equal(read2.meta.fetched_at, FIXED, 'cached fetch time is preserved');
  assert.deepEqual(search2.items.map((item) => item.content_hash), search.items.map((item) => item.content_hash));
  assert.equal(read2.items[0].content_hash, sha256Hex(doc.content));
  assert.equal(calls.length, 2, 'cache hit must not call the adapter');
  assert.equal(gw.stats.cache_hits, 2);

  // A different channel/params pair has its own cache key and misses.
  const other = gw.read('xiaohongshu', fixtureDocs()[2].url);
  assert.equal(other.meta.cache, 'miss');
  assert.equal(calls.length, 3);

  // +73h from the original fetch: TTL expired, adapter called again, same content -> same hash.
  now = Date.parse(FIXED) + 73 * HOUR;
  const expired = gw.search('bilibili', '睡眠抱枕', { limit: 2 });
  assert.equal(expired.meta.cache, 'expired');
  assert.equal(expired.meta.adapter_calls_this_dispatch, 1);
  assert.deepEqual(expired.items.map((item) => item.content_hash), search.items.map((item) => item.content_hash));
  assert.equal(calls.length, 4);

  const audit = readFileSync(join(root, 'knowledge', 'research-briefs', 'audit.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(audit.length, gw.stats.dispatches);
  assert.deepEqual(audit.map((event) => event.cache), ['miss', 'miss', 'hit', 'hit', 'miss', 'miss']);
  assert.equal(audit[5].cache_reason, 'expired', 'expired entries are re-fetched and audited as a miss with cache_reason=expired');
  assert.ok(audit.filter((event) => event.status === 'ok').every((event) => Array.isArray(event.content_hashes) && event.content_hashes.every((hash) => /^[a-f0-9]{64}$/.test(hash))));
});

test('RQ-302 gateway discover(): search preferred, v2ex falls back to hot, xueqiu to hot_posts', (t) => {
  const root = makeRoot(t);
  const { gw, calls } = countingGateway(t, root);
  const bili = gw.discover('bilibili', { query: '睡眠抱枕', limit: 2 });
  assert.equal(bili.action, 'search');
  const v2ex = gw.discover('v2ex', { limit: 2 });
  assert.equal(v2ex.action, 'hot');
  assert.equal(v2ex.items.length, 1);
  assert.equal(v2ex.items[0].channel, 'v2ex');
  const xueqiu = gw.discover('xueqiu', { limit: 5 });
  assert.equal(xueqiu.action, 'hot_posts');
  assert.equal(xueqiu.items[0].channel, 'xueqiu');
  assert.ok(xueqiu.items.every((item) => /^[a-f0-9]{64}$/.test(item.content_hash) && item.fetched_at === FIXED));
  assert.equal(calls.length, 3);
});

test('RQ-302 buildBrief: sourced claims become evidence, unsourced/invalid claims auto-downgrade to hypothesis', (t) => {
  const root = makeRoot(t);
  const brief = buildBrief({ root, topic: TOPIC, findings: allFindings(), createdAt: FIXED });
  assert.equal(brief.schema, 'armywan.research-brief.v1');
  assert.equal(brief.status, 'draft');
  assert.equal(brief.brief_id, expectedBriefId(TOPIC));
  assert.match(brief.brief_id, /^rb-[a-f0-9]{12}$/);
  assert.equal(brief.claims.length, 9);
  assert.equal(brief.stats.total_claims, 9);
  assert.equal(brief.stats.evidence_claims, 7);
  assert.equal(brief.stats.hypothesis_claims, 2);
  assert.equal(brief.stats.hashed_sources, 7);
  assert.deepEqual(brief.stats.categories, ['product', 'brand', 'audience', 'evidence', 'business-goal', 'material', 'platform-rule']);
  assert.deepEqual(brief.claims.map((claim) => claim.id), ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9']);

  for (const claim of brief.claims.slice(0, 7)) {
    assert.equal(claim.classification, 'evidence');
    assert.match(claim.source.content_hash, /^[a-f0-9]{64}$/);
    assert.equal(claim.source.fetched_at, FIXED);
    assert.equal(claim.downgrade_reason, undefined);
  }
  for (const [index, reasonPrefix] of [[7, 'no_source'], [8, 'invalid_source']]) {
    const claim = brief.claims[index];
    assert.equal(claim.classification, 'hypothesis');
    assert.equal(claim.source, null);
    assert.ok(claim.confidence <= 0.5, 'hypothesis confidence is capped at 0.5 even when caller asked for 0.9+');
    assert.ok(claim.downgrade_reason.startsWith(reasonPrefix), claim.downgrade_reason);
  }
  assert.deepEqual(computeStats(brief.claims), brief.stats);
  assert.equal(validateBriefSchema(brief, { root }).valid, true);
  const result = validateResearchBrief(brief, { root });
  assert.equal(result.valid, true, JSON.stringify(result.errors));
  assert.deepEqual(result.errors, []);
  assert.doesNotThrow(() => assertValidBrief(brief, { root }));
});

test('RQ-302 validation: tampered evidence, stats, ids and source hashes are rejected', (t) => {
  const root = makeRoot(t);
  const brief = buildBrief({ root, topic: TOPIC, findings: allFindings(), createdAt: FIXED });

  const tamperedStats = structuredClone(brief);
  tamperedStats.stats.evidence_claims = 99;
  const statsResult = validateResearchBrief(tamperedStats, { root });
  assert.equal(statsResult.valid, false);
  assert.ok(statsResult.errors.some((entry) => entry.path === '/stats/evidence_claims' && entry.kind === 'consistency'));
  assert.throws(() => assertValidBrief(tamperedStats, { root }), (err) => err.code === ERROR_CODES.BRIEF_INCONSISTENT);

  const promotedHypothesis = structuredClone(brief);
  promotedHypothesis.claims[7].classification = 'evidence';
  assert.equal(validateResearchBrief(promotedHypothesis, { root }).valid, false, 'hypothesis without source cannot be promoted to evidence');

  const sourcedHypothesis = structuredClone(brief);
  sourcedHypothesis.claims[7].source = structuredClone(brief.claims[0].source);
  assert.equal(validateResearchBrief(sourcedHypothesis, { root }).valid, false, 'hypothesis must not carry a source');

  const badHash = structuredClone(brief);
  badHash.claims[0].source.content_hash = 'not-a-sha256';
  assert.equal(validateResearchBrief(badHash, { root }).valid, false);

  const badId = structuredClone(brief);
  badId.claims[1].id = 'c9';
  assert.equal(validateResearchBrief(badId, { root }).valid, false);

  const wrongBriefId = structuredClone(brief);
  wrongBriefId.brief_id = 'rb-000000000000';
  assert.equal(validateResearchBrief(wrongBriefId, { root }).valid, false);

  const noCategory = structuredClone(brief);
  noCategory.claims[0].category = 'not-a-category';
  assert.equal(validateResearchBrief(noCategory, { root }).valid, false);

  assert.throws(() => buildBrief({ root, topic: '  ', findings: allFindings() }), (err) => err.code === ERROR_CODES.BAD_INPUT);
  assert.throws(() => buildBrief({ root, topic: TOPIC, findings: [] }), (err) => err.code === ERROR_CODES.BAD_INPUT);
  assert.throws(() => buildBrief({ root, topic: TOPIC, findings: [{ category: 'product', statement: '太短' }] }), (err) => err.code === ERROR_CODES.BAD_INPUT);
});

test('RQ-302 registerBrief: 7 active sources + 2 hypotheses, per-category freshness, idempotent re-register', (t) => {
  const root = makeRoot(t);
  const brief = buildBrief({ root, topic: TOPIC, findings: allFindings(), createdAt: FIXED });
  const now = new Date('2026-12-29T12:00:00.000Z');
  const reg = registerBrief({ root, brief, now });
  assert.equal(reg.brief.status, 'registered');
  assert.equal(reg.brief.registration.status, 'registered');
  assert.equal(reg.brief.registration.registry_path, 'knowledge/research-sources.yaml');
  assert.equal(reg.brief.registration.registered_at, now.toISOString());
  assert.equal(reg.brief.registration.entry_ids.length, 9);
  assert.equal(reg.entries_added, 9);
  assert.equal(reg.valid_until, new Date(now.getTime() + 7 * DAY).toISOString(), 'shortest validity (platform-rule 7d) bounds the brief');
  assert.equal(reg.valid_until_by_category['platform-rule'], new Date(now.getTime() + 7 * DAY).toISOString());
  assert.equal(reg.valid_until_by_category.product, new Date(now.getTime() + 14 * DAY).toISOString());
  assert.equal(reg.valid_until_by_category['business-goal'], new Date(now.getTime() + 90 * DAY).toISOString());
  assert.equal(validateResearchBrief(reg.brief, { root }).valid, true);

  for (const rel of ['knowledge/research-sources.yaml', 'knowledge/research-briefs/latest.json', `knowledge/research-briefs/history/${brief.brief_id}.json`]) {
    assert.equal(existsSync(join(root, rel)), true, `expected artifact ${rel}`);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'knowledge', 'research-briefs', 'latest.json'), 'utf8')), reg.brief);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'knowledge', 'research-briefs', 'history', `${brief.brief_id}.json`), 'utf8')), reg.brief);

  const registry = loadResearchRegistry({ root });
  assert.equal(registry.entries.length, 9);
  const active = registry.entries.filter((entry) => entry.status === 'active');
  const hypotheses = registry.entries.filter((entry) => entry.status === 'hypothesis');
  assert.equal(active.length, 7);
  assert.equal(hypotheses.length, 2);
  assert.ok(active.every((entry) => entry.source && /^[a-f0-9]{64}$/.test(entry.source.content_hash) && entry.fresh_until && entry.fresh_until > now.toISOString()));
  assert.ok(hypotheses.every((entry) => entry.source === null && entry.fresh_until === null && typeof entry.downgrade_reason === 'string'));
  assert.deepEqual([...new Set(active.map((entry) => entry.category))].sort(), ['audience', 'brand', 'business-goal', 'evidence', 'material', 'platform-rule', 'product']);
  assert.equal(registry.briefs[brief.brief_id].valid_until, reg.valid_until);

  // Re-registering the same brief replaces its entries (no duplicates).
  const again = registerBrief({ root, brief: reg.brief, now: new Date(now.getTime() + 1000) });
  assert.equal(again.entries_added, 9);
  const after = loadResearchRegistry({ root });
  assert.equal(after.entries.length, 9);
  assert.equal(Object.keys(after.briefs).length, 1);
});

test('RQ-302 freshness: platform-rule expires first; report + portal are read-only', (t) => {
  const root = makeRoot(t);
  const brief = buildBrief({ root, topic: TOPIC, findings: allFindings(), createdAt: FIXED });
  const registeredAt = new Date('2026-12-29T12:00:00.000Z');
  const reg = registerBrief({ root, brief, now: registeredAt });
  const regPath = join(root, 'knowledge', 'research-sources.yaml');
  const latestPath = join(root, 'knowledge', 'research-briefs', 'latest.json');

  // +1 day: still fresh, 6 days remaining on the 7-day platform-rule deadline.
  const day1 = new Date(registeredAt.getTime() + 1 * DAY);
  const fresh = freshnessReport({ root, now: day1 });
  assert.equal(fresh.expired_evidence_entries, 0);
  assert.equal(fresh.reminders.length, 0);
  assert.equal(fresh.briefs[0].status, 'fresh');
  assert.equal(fresh.briefs[0].days_remaining, 6);
  assert.equal(fresh.evidence_entries, 7);
  assert.equal(fresh.hypothesis_entries, 2);

  // +8 days: platform-rule (7d) expired; the rest still fresh.
  const day8 = new Date(registeredAt.getTime() + 8 * DAY);
  const regBytes = readFileSync(regPath);
  const latestBytes = readFileSync(latestPath);
  const report = freshnessReport({ root, now: day8 });
  assert.equal(report.expired_evidence_entries, 1);
  assert.equal(report.expired_entries[0].category, 'platform-rule');
  assert.equal(report.expired_entries[0].brief_id, reg.brief.brief_id);
  assert.equal(report.reminders.length, 1);
  assert.equal(report.reminders[0].kind, 'refetch');
  assert.equal(report.reminders[0].action, 'refetch');
  assert.deepEqual(report.reminders[0].categories, ['platform-rule']);
  assert.ok(report.reminders[0].message.includes(TOPIC));

  const portalExpired = loadResearchPortalState({ root, now: day8 });
  assert.equal(portalExpired.brief.status, 'expired');
  assert.equal(portalExpired.brief.needs_refetch, true);
  assert.equal(portalExpired.brief.reminders.length, 1);
  assert.equal(portalExpired.brief.claims_total, 9);
  assert.equal(portalExpired.brief.evidence_claims, 7);
  assert.equal(portalExpired.brief.hypothesis_claims, 2);
  assert.equal(portalExpired.brief.hashed_sources, 7);

  // +40 days: the brief is expired; 6 of 7 evidence categories are overdue, only business-goal (90d) remains fresh.
  const day40 = new Date(registeredAt.getTime() + 40 * DAY);
  const stale = freshnessReport({ root, now: day40 });
  assert.equal(stale.expired_evidence_entries, 6);
  assert.equal(stale.expired_briefs.length, 1);
  assert.equal(stale.expired_briefs[0].expired_categories.length, 6);
  assert.equal(stale.expired_briefs[0].expired_categories.includes('business-goal'), false);
  assert.equal(stale.reminders.length, 1);

  // Freshness/portal reads never mutate the registry or latest brief bytes.
  assert.deepEqual(readFileSync(regPath), regBytes);
  assert.deepEqual(readFileSync(latestPath), latestBytes);

  // Before the deadline the portal reports fresh.
  const portalFresh = loadResearchPortalState({ root, now: day1 });
  assert.equal(portalFresh.brief.status, 'fresh');
  assert.equal(portalFresh.brief.needs_refetch, false);
  assert.equal(portalFresh.brief.days_remaining, 6);
  assert.equal(portalFresh.brief.registration_status, 'registered');
});

test('RQ-302 portal state: missing / draft / invalid / policy_invalid degrade without throwing', (t) => {
  const root = makeRoot(t);
  const empty = loadResearchPortalState({ root, now: new Date(FIXED) });
  assert.equal(empty.brief.status, 'missing');
  assert.equal(empty.brief.needs_refetch, false);
  assert.equal(empty.channels.length, 14);
  for (const channel of empty.channels) assert.deepEqual(Object.keys(channel).sort(), ['enabled', 'id', 'label', 'read_only']);
  assert.equal(empty.cloud_mcp.enabled, false);

  const latestPath = join(root, 'knowledge', 'research-briefs', 'latest.json');
  mkdirSync(dirname(latestPath), { recursive: true });
  const draft = buildBrief({ root, topic: TOPIC, findings: allFindings(), createdAt: FIXED });
  writeFileSync(latestPath, JSON.stringify(draft), 'utf8');
  const draftState = loadResearchPortalState({ root, now: new Date(FIXED) });
  assert.equal(draftState.brief.status, 'draft');
  assert.equal(draftState.brief.registration_status, 'unregistered');
  assert.equal(draftState.brief.needs_refetch, false);
  assert.equal(draftState.brief.claims_total, 9);
  assert.equal(draftState.brief.brief_id, draft.brief_id);

  writeFileSync(latestPath, '{not json', 'utf8');
  const corrupt = loadResearchPortalState({ root, now: new Date(FIXED) });
  assert.equal(corrupt.brief.status, 'invalid');
  assert.equal(corrupt.channels.length, 14, 'channels still readable when only the brief is corrupt');

  writeFileSync(latestPath, JSON.stringify({ schema: 'armywan.research-brief.v1', brief_id: 'rb-000000000000' }), 'utf8');
  const schemaInvalid = loadResearchPortalState({ root, now: new Date(FIXED) });
  assert.equal(schemaInvalid.brief.status, 'invalid');
  assert.ok(schemaInvalid.brief.error.code);

  rmSync(join(root, 'policies', 'research-channels.yaml'));
  const policyInvalid = loadResearchPortalState({ root, now: new Date(FIXED) });
  assert.equal(policyInvalid.brief.status, 'policy_invalid');
  assert.deepEqual(policyInvalid.channels, []);
  assert.equal(policyInvalid.brief.needs_refetch, false);
});

test('RQ-302 Agent-Reach CLI adapter: argv mapping, write refusal, envelope parsing, gateway integration', (t) => {
  const root = makeRoot(t);
  assert.deepEqual(buildAgentReachArgv({ channel: 'bilibili', action: 'search', params: { query: '睡眠抱枕', limit: 3 } }), ['bilibili', 'search', '睡眠抱枕', '--limit', '3']);
  assert.deepEqual(buildAgentReachArgv({ channel: 'xiaohongshu', action: 'read', params: { target: 'https://fixture.armywan.local/xiaohongshu/xhs-1' } }), ['xiaohongshu', 'read', 'https://fixture.armywan.local/xiaohongshu/xhs-1']);
  assert.deepEqual(buildAgentReachArgv({ channel: 'bilibili', action: 'hot', params: {} }), ['bilibili', 'hot', '--limit', '10']);
  assert.throws(() => buildAgentReachArgv({ channel: 'xiaohongshu', action: 'post', params: { text: 'x' } }), (err) => err.code === ERROR_CODES.READ_ONLY_VIOLATION);
  assert.throws(() => buildAgentReachArgv({ channel: 'bilibili', action: 'search', params: { query: '   ' } }), (err) => err.code === ERROR_CODES.BAD_INPUT);
  assert.throws(() => buildAgentReachArgv({ channel: 'bad channel; rm', action: 'search', params: { query: 'x' } }), (err) => err.code === ERROR_CODES.BAD_INPUT);

  const envelope = {
    schema_version: '1.0', ok: true, channel: 'bilibili', action: 'search', backend: 'agent-reach-cli',
    items: [{ id: 'bili-1', title: '睡眠抱枕开箱实测：产品细节', url: 'https://fixture.armywan.local/bilibili/bili-1', content: '合成夹具：睡眠抱枕开箱实测，讨论材质、做工与产品细节。' }],
    meta: { total: 1 },
  };
  assert.equal(parseAgentReachEnvelope(`noise log line\n${JSON.stringify(envelope)}\n`, { channel: 'bilibili', action: 'search' }).items.length, 1);
  assert.throws(() => parseAgentReachEnvelope('not json at all', { channel: 'bilibili', action: 'search' }), (err) => err.code === ERROR_CODES.ADAPTER_BAD_OUTPUT);
  assert.throws(() => parseAgentReachEnvelope(JSON.stringify({ ok: false, error: { code: 'NEED_LOGIN', message: 'login required' } }), { channel: 'bilibili', action: 'search' }), (err) => err.code === 'NEED_LOGIN');

  const seen = [];
  const adapter = new AgentReachCliAdapter({
    binary: 'agent-reach',
    run(argv) { seen.push(argv); return { status: 0, stdout: `${JSON.stringify(envelope)}\n`, stderr: '' }; },
  });
  const gw = new ResearchGateway({ root, adapter, clock: () => new Date(FIXED), auditFile: 'knowledge/research-briefs/audit.jsonl' });
  const result = gw.search('bilibili', '睡眠抱枕', { limit: 3 });
  assert.deepEqual(seen[0], ['bilibili', 'search', '睡眠抱枕', '--limit', '3']);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].channel, 'bilibili');
  assert.equal(result.items[0].fetched_at, FIXED);
  assert.equal(result.items[0].content_hash, sha256Hex(envelope.items[0].content));
  assert.equal(result.meta.backend, 'agent-reach-cli');
  assert.equal(gw.stats.adapter_calls, 1);
  assert.equal(gw.stats.external_writes, 0);

  // Defense in depth: the adapter refuses a write action on its own, even if called directly.
  assert.throws(() => adapter.invoke({ channel: 'xiaohongshu', action: 'post', params: { text: 'x' } }), (err) => err.code === ERROR_CODES.READ_ONLY_VIOLATION);
  assert.equal(seen.length, 1);
});
