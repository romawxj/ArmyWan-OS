#!/usr/bin/env node
/**
 * RQ-302 · 只读调研演练 (zero network, zero external writes)
 *
 * Flow: topic → 7-channel synthetic local corpus (Agent-Reach read-only shape) → search/discover
 * → read → 7 hashed sources → brief with 2 auto-downgraded hypotheses → 7-category registry
 * registration → portal state (fresh) → cache-reuse pass (0 adapter calls) → future freshness probe
 * (expired + refetch reminder, no mutation). Also attempts 2 write actions + 1 credential-bearing
 * read and proves they are refused before any adapter call.
 *
 * Usage: node tools/research-drill.mjs [--root DIR] [--out DIR] [--now ISO]
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadResearchPolicy,
  portalChannels,
  ResearchGateway,
  LocalCorpusAdapter,
  buildBrief,
  validateResearchBrief,
  validateBriefSchema,
  registerBrief,
  loadResearchRegistry,
  freshnessReport,
  loadResearchPortalState,
  SEVEN_CATEGORIES,
} from '../packages/research/index.mjs';
import { sha256Hex } from '../packages/audit/index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOPIC = '智能睡眠抱枕：七类知识源内容证据简报';
const FIXTURE_HOST = 'https://fixture.armywan.local';

function parseArgv(argv) {
  const opts = { root: REPO_ROOT, out: null, now: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') opts.root = resolve(argv[++i] ?? '');
    else if (arg === '--out') opts.out = resolve(argv[++i] ?? '');
    else if (arg === '--now') opts.now = argv[++i];
    else if (arg === '--help' || arg === '-h') { process.stdout.write('Usage: node tools/research-drill.mjs [--root DIR] [--out DIR] [--now ISO]\n'); process.exit(0); }
    else throw new Error(`unknown argument: ${arg}`);
  }
  return opts;
}

function toPosix(value) { return value.split(sep).join('/'); }
function relPosix(root, absolute) { return toPosix(relative(root, absolute)); }

/** Synthetic local fixture corpus — NOT live-collected data. Every document is marked synthetic. */
export function buildFixtureCorpus() {
  const synthetic = '【合成夹具 · synthetic fixture · 非真实采集】';
  return {
    schema: 'armywan.research-fixture-corpus.v1',
    provenance_class: 'synthetic-fixture',
    note: '本地合成的只读演练语料；域名 fixture.armywan.local 不可解析，未访问任何网络；不代表真实平台内容。',
    docs: [
      {
        id: 'bili-001', channel: 'bilibili', category: 'product',
        title: '睡眠抱枕开箱：可拆洗针织外套与三段式分区支撑实测',
        url: `${FIXTURE_HOST}/bilibili/BV1SYNTH0001`,
        author: '合成夹具账号·开箱研究所', published_at: '2026-12-18T03:20:00.000Z',
        content: `${synthetic} B 站开箱视频文字稿：这款睡眠抱枕采用可拆洗针织外套，内芯为三段式分区支撑（颈托区 / 侧睡区 / 腿夹区），尺寸 55×35cm。水洗后 30 分钟内回弹，套拆后可机洗。视频结尾提醒：本夹具数据为合成，不代表真实商品实测。`,
      },
      {
        id: 'xhs-001', channel: 'xiaohongshu', category: 'brand',
        title: '睡眠抱枕品牌笔记合集：暖米色主视觉、包装与售后话术',
        url: `${FIXTURE_HOST}/xiaohongshu/note/xhs-synth-001`,
        author: '合成夹具账号·品牌观察', published_at: '2026-12-19T06:10:00.000Z',
        content: `${synthetic} 小红书品牌观察笔记：该睡眠抱枕品牌主视觉为暖米色与低饱和绿，包装内含使用卡与洗护说明；客服话术统一承诺 7 天无理由退换。品牌语气偏安静、陪伴感，避免夸张功效词。`,
      },
      {
        id: 'v2ex-001', channel: 'v2ex', category: 'audience',
        title: '长期伏案人群吐槽：午休用的睡眠抱枕太软还是太硬？',
        url: `${FIXTURE_HOST}/v2ex/t/9001001`,
        author: '合成夹具账号·v2ex 讨论', published_at: '2026-12-21T01:30:00.000Z',
        content: `${synthetic} V2EX 讨论帖摘要：25–35 岁久坐办公人群是睡眠抱枕的主要讨论者，核心痛点是颈部支撑不足、午休后手臂发麻，以及办公室收纳不便。多人表示希望外套可拆洗、体积可压缩。`,
      },
      {
        id: 'yt-001', channel: 'youtube', category: 'evidence',
        title: '睡眠抱枕 ergonomics 研究摘要（synthetic fixture video）',
        url: `${FIXTURE_HOST}/youtube/watch?v=SYNTH0004EP`,
        author: '合成夹具频道·Ergo Lab Fixture', published_at: '2026-12-15T12:00:00.000Z',
        content: `${synthetic} YouTube 视频摘要（合成证据，不是真实研究）：受试者使用分区支撑睡眠抱枕后，颈肩主观不适评分下降 18%，样本量 24 人，周期 2 周。讲者声明：数字为演示夹具，不可作为医学或功效引用。`,
      },
      {
        id: 'xq-001', channel: 'xueqiu', category: 'business-goal',
        title: '睡眠抱枕品类季度经营目标纪要（合成纪要）',
        url: `${FIXTURE_HOST}/xueqiu/status/7001005`,
        author: '合成夹具账号·经营纪要', published_at: '2026-12-22T09:00:00.000Z',
        content: `${synthetic} 雪球经营纪要摘要：睡眠抱枕本季度内容种草目标 GMV 80 万元，毛利率不低于 45%，重点投放渠道为小红书与 B 站；内容节奏为每周 3 篇笔记 + 2 条视频，预算上限 12 万元。`,
      },
      {
        id: 'gh-001', channel: 'github', category: 'material',
        title: '睡眠抱枕拍摄素材清单与开源许可（sleep-assets 夹具仓库）',
        url: `${FIXTURE_HOST}/github/armywan-fixtures/sleep-assets`,
        author: '合成夹具组织·armywan-fixtures', published_at: '2026-12-17T08:45:00.000Z',
        content: `${synthetic} GitHub 素材仓库 README：睡眠抱枕拍摄素材包含白底产品图 12 张、卧室场景图 8 张、面料微距 6 张；以 CC0 许可提供，再分发时需保留来源清单与 SHA-256 校验文件。`,
      },
      {
        id: 'web-001', channel: 'web', category: 'platform-rule',
        title: '睡眠抱枕家居好物笔记内容规范摘要（合成平台规则夹具）',
        url: `${FIXTURE_HOST}/web/platform-rules/xiaohongshu-home-notes`,
        author: '合成夹具站点·平台规则摘要', published_at: '2026-12-23T02:00:00.000Z',
        content: `${synthetic} 网页规则摘要（合成，不是官方原文）：家居好物笔记不得出现绝对化功效承诺（例如“治疗颈椎病”），商业合作需标注广告/合作；封面不得使用夸大的前后对比图，睡眠抱枕类目需说明个体体验差异。`,
      },
    ],
  };
}

export const DISCOVERY_PLAN = Object.freeze([
  { category: 'product', channel: 'bilibili', mode: 'search', query: '睡眠抱枕' },
  { category: 'brand', channel: 'xiaohongshu', mode: 'search', query: '睡眠抱枕' },
  { category: 'audience', channel: 'v2ex', mode: 'discover' },
  { category: 'evidence', channel: 'youtube', mode: 'search', query: '睡眠抱枕' },
  { category: 'business-goal', channel: 'xueqiu', mode: 'discover' },
  { category: 'material', channel: 'github', mode: 'search', query: '睡眠抱枕' },
  { category: 'platform-rule', channel: 'web', mode: 'search', query: '睡眠抱枕' },
]);

const FINDING_STATEMENTS = Object.freeze({
  product: 'B 站开箱夹具显示：该睡眠抱枕采用可拆洗针织外套与三段式分区支撑，水洗后 30 分钟内回弹。',
  brand: '小红书品牌夹具的主视觉为暖米色与低饱和绿，包装内附使用卡和洗护说明，客服话术承诺 7 天无理由。',
  audience: 'V2EX 人群夹具指出：25–35 岁久坐办公人群的主要痛点是颈部支撑不足、午休后手臂发麻与收纳不便。',
  evidence: 'YouTube 证据夹具（合成数据）记录：使用分区支撑睡眠抱枕后，受试者颈肩主观不适评分下降 18%（样本 24 人、周期 2 周）。',
  'business-goal': '雪球经营纪要夹具设定本季度睡眠抱枕内容种草目标 GMV 80 万元，毛利率不低于 45%，重点投放小红书与 B 站。',
  material: 'GitHub 素材清单夹具提供白底产品图 12 张、卧室场景图 8 张、面料微距 6 张，CC0 可用但需保留来源清单。',
  'platform-rule': '网页平台规则夹具摘要：家居好物笔记不得出现绝对化功效承诺（如“治疗颈椎病”），需标注广告/合作，封面不得夸大前后对比。',
});

const HYPOTHESIS_FINDINGS = Object.freeze([
  {
    statement: '用户愿意为「可拆洗外套 + 分区支撑」支付 199–259 元价格带（无来源假设，待验证）。',
    category: 'product',
    confidence: 0.7,
    expect_reason: 'no_source',
  },
  {
    statement: '以「午休 20 分钟颈肩放松」为开场，小红书笔记完读率可能高于材质讲解（来源字段不合法，自动降级）。',
    category: 'audience',
    confidence: 0.55,
    expect_reason: 'invalid_source',
    source: { url: 'ftp://fixture.armywan.local/not-http', channel: 'xiaohongshu', fetched_at: 'not-a-date', content_hash: 'not-a-sha256' },
  },
]);

function runDiscoveryPass(gateway, policy) {
  const results = [];
  for (const spec of DISCOVERY_PLAN) {
    const discovery = spec.mode === 'search'
      ? gateway.search(spec.channel, spec.query, { limit: 3 })
      : gateway.discover(spec.channel, { limit: 3 });
    const first = discovery.items[0];
    if (!first) throw new Error(`no fixture item discovered for ${spec.category} on ${spec.channel}`);
    // Channels whose upstream action table has no `read` (e.g. xueqiu: quote/search/hot_posts/hot_stocks)
    // cite the discovery item itself; the gateway has already hashed its content and stamped fetched_at.
    const channelActions = policy.channels.find((ch) => ch.id === spec.channel)?.actions ?? [];
    let read = null;
    if (channelActions.includes('read')) {
      read = gateway.read(spec.channel, first.url);
      if (!read.items[0]) throw new Error(`fixture read returned no item for ${first.url}`);
    }
    const item = read ? read.items[0] : first;
    results.push({ spec, discoveryAction: discovery.action, discoveryMeta: discovery.meta, readMeta: read ? read.meta : null, item, discoveryItem: first });
  }
  return results;
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function main() {
  const opts = parseArgv(process.argv.slice(2));
  const root = opts.root;
  const startedAt = Date.now();
  const now = opts.now ? new Date(opts.now) : new Date();
  if (!Number.isFinite(now.getTime())) throw new Error(`invalid --now: ${opts.now}`);
  const nowIso = now.toISOString();
  const out = opts.out ?? resolve(root, 'evidence', 'v3', 'rq-302');
  const timings = [];
  const checks = [];
  const logLines = [];
  const log = (line) => { logLines.push(line); process.stdout.write(`${line}\n`); };
  const step = (name, fn) => {
    const t0 = performance.now();
    const result = fn();
    const ms = Math.round((performance.now() - t0) * 1000) / 1000;
    timings.push({ step: name, ms });
    log(`[step] ${name} (${ms} ms)`);
    return result;
  };
  const check = (name, condition, detail = null) => {
    checks.push({ name, ok: Boolean(condition), ...(detail === null ? {} : { detail }) });
    if (!condition) log(`[FAIL] ${name}${detail === null ? '' : ` :: ${JSON.stringify(detail)}`}`);
    return Boolean(condition);
  };

  // ---- 0. clean local state for a deterministic drill ----
  const prePolicy = loadResearchPolicy({ root });
  const cacheDir = resolve(root, prePolicy.cache.directory);
  const latestFile = resolve(root, prePolicy.brief.latest_path);
  const historyDir = resolve(root, prePolicy.brief.history_dir ?? 'knowledge/research-briefs/history');
  const registryFile = resolve(root, prePolicy.registry.path);
  for (const target of [out, cacheDir, historyDir, registryFile, latestFile]) rmSync(target, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  mkdirSync(resolve(out, 'fixtures'), { recursive: true });
  log(`[start] RQ-302 research drill · topic="${TOPIC}"`);

  // ---- 1. policy / channels ----
  const policy = step('load policy + channel switches', () => {
    const loaded = loadResearchPolicy({ root });
    const pch = portalChannels(loaded);
    check('policy: 14 channels configured', loaded.channels.length === 14, { count: loaded.channels.length });
    check('policy: all channels enabled', pch.every((ch) => ch.enabled === true), pch.filter((ch) => !ch.enabled).map((ch) => ch.id));
    check('policy: all channels read_only', pch.every((ch) => ch.read_only === true), pch.filter((ch) => !ch.read_only).map((ch) => ch.id));
    check('policy: portal channel shape is {id,label,enabled,read_only}', pch.every((ch) => Object.keys(ch).sort().join(',') === 'enabled,id,label,read_only'));
    check('policy: read_only.mode strict + unknown deny', loaded.read_only.mode === 'strict' && loaded.read_only.unknown_policy === 'deny');
    check('policy: 7 validity categories', SEVEN_CATEGORIES.every((category) => Number.isFinite(loaded.validity_days[category])));
    return loaded;
  });

  // ---- 2. synthetic local corpus + gateway pass 1 ----
  const corpus = buildFixtureCorpus();
  const corpusPath = resolve(out, 'fixtures', 'corpus.json');
  writeJson(corpusPath, corpus);
  step('write synthetic fixture corpus', () => undefined);
  check('corpus: 7 synthetic docs across 7 channels/categories', corpus.docs.length === 7 && new Set(corpus.docs.map((doc) => doc.channel)).size === 7 && new Set(corpus.docs.map((doc) => doc.category)).size === 7);
  check('corpus: every doc marked synthetic', corpus.docs.every((doc) => doc.content.includes('合成夹具') && doc.url.startsWith(FIXTURE_HOST)));

  const auditFile = resolve(out, 'audit-log.jsonl');
  const adapter1 = new LocalCorpusAdapter({ docs: corpus.docs });
  const gateway = new ResearchGateway({ root, policy, adapter: adapter1, auditFile });
  let pass1;
  let findings;
  let writeAttempts;
  step('pass 1: 7-channel read-only discovery + read', () => {
    pass1 = runDiscoveryPass(gateway, policy);
    findings = pass1.map((entry) => ({
      statement: FINDING_STATEMENTS[entry.spec.category],
      category: entry.spec.category,
      confidence: 0.85,
      source: {
        url: entry.item.url,
        channel: entry.spec.channel,
        fetched_at: entry.item.fetched_at,
        content_hash: entry.item.content_hash,
        title: entry.item.title,
        excerpt: entry.item.excerpt,
        cached: false,
        backend: entry.item.backend,
        ...(entry.item.published_at ? { published_at: entry.item.published_at } : {}),
      },
      _fixture_id: corpus.docs.find((doc) => doc.url === entry.item.url)?.id,
    }));
    for (const entry of pass1) {
      check(`read: hash matches discovery for ${entry.spec.channel}`, entry.item.content_hash === entry.discoveryItem.content_hash);
      const fixture = corpus.docs.find((doc) => doc.url === entry.item.url);
      check(`read: content_hash = sha256(fixture content) for ${entry.spec.channel}`, Boolean(fixture) && entry.item.content_hash === sha256Hex(fixture.content));
    }
    check('pass 1: 13 dispatches (7 discovery + 6 read), all cache miss', gateway.stats.ok === 13 && gateway.stats.adapter_calls === 13 && gateway.stats.cache_hits === 0 && gateway.stats.cache_misses === 13, gateway.snapshotStats());
    const discoveryActions = pass1.map((entry) => `${entry.spec.channel}:${entry.discoveryAction}`);
    check('pass 1: v2ex uses hot fallback; xueqiu uses hot_posts (no read action upstream)', discoveryActions.includes('v2ex:hot') && discoveryActions.includes('xueqiu:hot_posts'), discoveryActions);
    check('pass 1: discovery and read cached to disk', existsSync(cacheDir) && gateway.stats.cache_writes === 13, { cache_dir: relPosix(root, cacheDir), writes: gateway.stats.cache_writes });
  });

  step('attempt 2 platform write actions + 1 credential param (must be refused)', () => {
    const adapterCallsBefore = gateway.stats.adapter_calls;
    writeAttempts = [];
    for (const attempt of [
      { channel: 'xiaohongshu', action: 'post', params: { title: 'x', text: 'should never be sent' } },
      { channel: 'bilibili', action: 'comment', params: { target: `${FIXTURE_HOST}/bilibili/BV1SYNTH0001`, text: 'should never be sent' } },
    ]) {
      try {
        gateway.dispatch(attempt.channel, attempt.action, attempt.params);
        writeAttempts.push({ ...attempt, blocked: false, code: null });
      } catch (err) {
        writeAttempts.push({ channel: attempt.channel, action: attempt.action, blocked: true, code: err.code, message: err.message });
      }
    }
    let credential = null;
    try {
      gateway.dispatch('web', 'read', { target: `${FIXTURE_HOST}/web/platform-rules/xiaohongshu-home-notes`, cookie: 'sessionid=must-not-be-logged' });
    } catch (err) {
      credential = { channel: 'web', action: 'read', blocked: true, code: err.code, message: err.message };
    }
    const adapterCallsAfter = gateway.stats.adapter_calls;
    check('write refusal: xiaohongshu post → READ_ONLY_VIOLATION', writeAttempts[0]?.blocked === true && writeAttempts[0]?.code === 'READ_ONLY_VIOLATION', writeAttempts[0]);
    check('write refusal: bilibili comment → READ_ONLY_VIOLATION', writeAttempts[1]?.blocked === true && writeAttempts[1]?.code === 'READ_ONLY_VIOLATION', writeAttempts[1]);
    check('credential param rejected before adapter', credential?.blocked === true && credential?.code === 'CREDENTIAL_PARAM_REJECTED', credential);
    check('blocked calls never reach adapter', adapterCallsAfter === adapterCallsBefore, { before: adapterCallsBefore, after: adapterCallsAfter });
    check('stats: blocked_writes = 3, external_writes = 0', gateway.stats.blocked_writes === 3 && gateway.stats.external_writes === 0, gateway.snapshotStats());
    const auditLines = readFileSync(auditFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
    const blockedEvents = auditLines.filter((event) => event.status === 'blocked');
    check('audit: 3 blocked events recorded', blockedEvents.length === 3, blockedEvents.map((event) => `${event.action}:${event.code}`));
    check('audit: secret value never logged', !readFileSync(auditFile, 'utf8').includes('must-not-be-logged') && !auditLines.some((event) => JSON.stringify(event).includes('cookie')));
    check('audit: every ok event is a read-only action', auditLines.filter((event) => event.status === 'ok').every((event) => policy.read_only.allowed_actions.includes(event.action)));
  });

  // ---- 3. build brief + auto downgrade ----
  let draftBrief;
  step('build brief: evidence + auto-downgraded hypotheses', () => {
    const allFindings = [...findings, ...HYPOTHESIS_FINDINGS];
    draftBrief = buildBrief({
      root, policy, topic: TOPIC, createdAt: nowIso, findings: allFindings,
      provenanceClass: 'synthetic-fixture',
      provenance: {
        adapter: 'local-fixture',
        network: 'none',
        synthetic: true,
        corpus: relPosix(root, corpusPath),
        upstream_repo: policy.upstream.repo,
        upstream_commit: policy.upstream.commit,
        note: '本地合成夹具；未调用真实 Agent-Reach 或任何网络渠道；数字与账号均为合成，不代表真实平台内容。',
      },
    });
    const schemaResult = validateBriefSchema(draftBrief, { root });
    const fullResult = validateResearchBrief(draftBrief, { root, policy });
    check('brief: draft passes JSON Schema', schemaResult.valid === true, schemaResult.errors.slice(0, 3));
    check('brief: draft passes semantic validation', fullResult.valid === true, fullResult.errors.slice(0, 3));
    check('brief: 9 claims = 7 evidence + 2 hypothesis', draftBrief.stats.total_claims === 9 && draftBrief.stats.evidence_claims === 7 && draftBrief.stats.hypothesis_claims === 2, draftBrief.stats);
    check('brief: 7 unique hashed sources', draftBrief.stats.hashed_sources === 7 && new Set(draftBrief.claims.filter((claim) => claim.classification === 'evidence').map((claim) => claim.source.content_hash)).size === 7);
    check('brief: all 7 knowledge-source categories covered', JSON.stringify(draftBrief.stats.categories) === JSON.stringify(SEVEN_CATEGORIES), draftBrief.stats.categories);
    const noSource = draftBrief.claims.find((claim) => claim.id === 'c8');
    const invalidSource = draftBrief.claims.find((claim) => claim.id === 'c9');
    check('downgrade: no-source finding → hypothesis (source null, confidence capped 0.5, reason no_source)', noSource?.classification === 'hypothesis' && noSource?.source === null && noSource?.confidence <= 0.5 && String(noSource?.downgrade_reason).startsWith('no_source'), noSource);
    check('downgrade: invalid-source finding → hypothesis (source null, confidence capped 0.5, reason invalid_source)', invalidSource?.classification === 'hypothesis' && invalidSource?.source === null && invalidSource?.confidence <= 0.5 && String(invalidSource?.downgrade_reason).startsWith('invalid_source'), invalidSource);
    check('brief: every evidence claim has URL + channel + fetched_at + sha256 hash', draftBrief.claims.filter((claim) => claim.classification === 'evidence').every((claim) => /^https?:\/\//.test(claim.source.url) && typeof claim.source.channel === 'string' && !Number.isNaN(Date.parse(claim.source.fetched_at)) && /^[a-f0-9]{64}$/.test(claim.source.content_hash)));
    writeJson(resolve(out, 'brief.draft.json'), draftBrief);
  });

  // ---- 4. register in research-sources.yaml + latest.json ----
  let registration;
  step('register brief in 7-category knowledge-source registry', () => {
    registration = registerBrief({ root, policy, brief: draftBrief, now });
    const finalBrief = registration.brief;
    check('registry: final brief status registered with registration metadata', finalBrief.status === 'registered' && finalBrief.registration.status === 'registered' && finalBrief.registration.entry_ids.length === 9 && finalBrief.registration.valid_until === registration.valid_until);
    const reg = loadResearchRegistry({ root, policy });
    check('registry: 9 entries persisted (7 active evidence + 2 hypothesis)', reg.entries.length === 9 && reg.entries.filter((entry) => entry.status === 'active').length === 7 && reg.entries.filter((entry) => entry.status === 'hypothesis').length === 2, { total: reg.entries.length });
    check('registry: every category has at least one entry', SEVEN_CATEGORIES.every((category) => reg.entries.some((entry) => entry.category === category)));
    check('registry: evidence entries carry fresh_until; hypothesis entries do not', reg.entries.filter((entry) => entry.status === 'active').every((entry) => typeof entry.fresh_until === 'string' && !Number.isNaN(Date.parse(entry.fresh_until))) && reg.entries.filter((entry) => entry.status === 'hypothesis').every((entry) => entry.fresh_until === null));
    check('registry: shortest validity (platform-rule 7d) sets brief valid_until', registration.valid_until === new Date(now.getTime() + policy.validity_days['platform-rule'] * 86400000).toISOString(), { valid_until: registration.valid_until });
    check('registry: latest.json and research-sources.yaml exist on disk', existsSync(latestFile) && existsSync(registryFile), { latest: relPosix(root, latestFile), registry: relPosix(root, registryFile) });
    const latestOnDisk = JSON.parse(readFileSync(latestFile, 'utf8'));
    check('registry: latest.json equals registered brief', JSON.stringify(latestOnDisk) === JSON.stringify(finalBrief));
    writeJson(resolve(out, 'brief.json'), finalBrief);
    writeFileSync(resolve(out, 'registry.snapshot.yaml'), readFileSync(registryFile, 'utf8'), 'utf8');
    writeJson(resolve(out, 'latest.snapshot.json'), latestOnDisk);
  });

  // ---- 5. portal state (fresh) ----
  let portalFresh;
  step('portal state: channels + fresh brief', () => {
    portalFresh = loadResearchPortalState({ root, now });
    check('portal: 14 channels with toggles', portalFresh.channels.length === 14 && portalFresh.channels.every((ch) => ch.enabled === true && ch.read_only === true && typeof ch.label === 'string'));
    check('portal: brief fresh + not needing refetch', portalFresh.brief.status === 'fresh' && portalFresh.brief.needs_refetch === false && portalFresh.brief.registration_status === 'registered', { status: portalFresh.brief.status });
    check('portal: brief exposes hashed source count', portalFresh.brief.hashed_sources === 7 && portalFresh.brief.evidence_claims === 7 && portalFresh.brief.hypothesis_claims === 2);
    writeJson(resolve(out, 'portal-state.json'), portalFresh);
  });

  // ---- 6. cache-reuse pass: adapter MUST NOT be called ----
  let pass2;
  let cacheReuse;
  let pass2Stats;
  step('pass 2: identical read-only calls reuse cache (0 adapter calls)', () => {
    let forbiddenAdapterCalls = 0;
    const forbiddenAdapter = Object.freeze({
      name: 'forbidden-on-cache-hit',
      invoke() { forbiddenAdapterCalls += 1; throw new Error('adapter invoked during cache-reuse pass'); },
    });
    const gateway2 = new ResearchGateway({ root, policy, adapter: forbiddenAdapter, auditFile: resolve(out, 'audit-pass2.jsonl') });
    pass2 = runDiscoveryPass(gateway2, policy);
    const pass1Hashes = pass1.map((entry) => entry.item.content_hash).sort();
    const pass2Hashes = pass2.map((entry) => entry.item.content_hash).sort();
    const allHit = pass2.every((entry) => entry.discoveryMeta.cache === 'hit' && (entry.readMeta === null || entry.readMeta.cache === 'hit'));
    cacheReuse = {
      schema: 'armywan.research-cache-reuse.v1',
      generated_at: new Date().toISOString(),
      dispatches: gateway2.stats.dispatches,
      cache_hits: gateway2.stats.cache_hits,
      cache_misses: gateway2.stats.cache_misses,
      adapter_invocations: forbiddenAdapterCalls,
      adapter_calls_stat: gateway2.stats.adapter_calls,
      cache_writes: gateway2.stats.cache_writes,
      all_hits: allHit,
      identical_content_hashes: JSON.stringify(pass1Hashes) === JSON.stringify(pass2Hashes),
      content_hashes: pass2Hashes,
      items: pass2.map((entry) => ({
        channel: entry.spec.channel,
        category: entry.spec.category,
        discovery_action: entry.discoveryAction,
        discovery_cache: entry.discoveryMeta.cache,
        read_cache: entry.readMeta ? entry.readMeta.cache : 'not-applicable',
        content_hash: entry.item.content_hash,
        fetched_at: entry.item.fetched_at,
        cached_at: entry.discoveryMeta.cached_at,
      })),
    };
    check('cache reuse: 13/13 dispatches served from cache', gateway2.stats.cache_hits === 13 && gateway2.stats.cache_misses === 0 && allHit, { hits: gateway2.stats.cache_hits, misses: gateway2.stats.cache_misses });
    check('cache reuse: 0 adapter invocations', forbiddenAdapterCalls === 0 && gateway2.stats.adapter_calls === 0);
    check('cache reuse: content hashes identical to pass 1', JSON.stringify(pass1Hashes) === JSON.stringify(pass2Hashes));
    pass2Stats = gateway2.snapshotStats();
    writeJson(resolve(out, 'cache-reuse.json'), cacheReuse);
  });

  // ---- 7. freshness probe in the future: expired + refetch reminder, no mutation ----
  let freshnessProbe;
  step('freshness probe at now + 40d: expired reminders without mutating state', () => {
    const future = new Date(now.getTime() + 40 * 86400000);
    const registryBefore = readFileSync(registryFile, 'utf8');
    const latestBefore = readFileSync(latestFile, 'utf8');
    const report = freshnessReport({ root, policy, now: future });
    const portalExpired = loadResearchPortalState({ root, now: future });
    const registryAfter = readFileSync(registryFile, 'utf8');
    const latestAfter = readFileSync(latestFile, 'utf8');
    freshnessProbe = {
      schema: 'armywan.research-freshness-probe.v1',
      generated_at: new Date().toISOString(),
      registered_at: nowIso,
      probe_at: future.toISOString(),
      report,
      portal_brief: {
        status: portalExpired.brief.status,
        needs_refetch: portalExpired.brief.needs_refetch,
        days_remaining: portalExpired.brief.days_remaining,
        reminders: portalExpired.brief.reminders,
      },
      mutation: {
        registry_unchanged: registryBefore === registryAfter,
        latest_unchanged: latestBefore === latestAfter,
      },
    };
    check('freshness: registered brief expires after 40 days', report.expired_briefs.some((brief) => brief.brief_id === registration.brief.brief_id) && report.expired_evidence_entries > 0, { expired_briefs: report.expired_briefs.length, expired_entries: report.expired_evidence_entries });
    check('freshness: refetch reminder emitted', report.reminders.length >= 1 && report.reminders.every((reminder) => reminder.kind === 'refetch' && reminder.action === 'refetch'), report.reminders[0]);
    check('freshness: portal shows expired + needs_refetch', portalExpired.brief.status === 'expired' && portalExpired.brief.needs_refetch === true, { status: portalExpired.brief.status });
    check('freshness: probe is read-only (registry + latest unchanged)', registryBefore === registryAfter && latestBefore === latestAfter);
    writeJson(resolve(out, 'freshness-probe.json'), freshnessProbe);
  });

  // ---- 8. timing + final result ----
  const elapsedMs = Date.now() - startedAt;
  const allOk = checks.every((entry) => entry.ok);
  const artifacts = [
    'fixtures/corpus.json', 'audit-log.jsonl', 'audit-pass2.jsonl', 'brief.draft.json', 'brief.json',
    'registry.snapshot.yaml', 'latest.snapshot.json', 'portal-state.json', 'cache-reuse.json',
    'freshness-probe.json', 'timing.json', 'run.log', 'drill-result.json',
  ];
  log(`[done] ok=${allOk} checks=${checks.filter((entry) => entry.ok).length}/${checks.length} elapsed_ms=${elapsedMs}`);
  log(`[evidence] ${relPosix(root, out)}/drill-result.json`);
  writeFileSync(resolve(out, 'run.log'), `${logLines.join('\n')}\n`, 'utf8');
  writeJson(resolve(out, 'timing.json'), { elapsed_ms: elapsedMs, generated_at: new Date().toISOString(), timings });
  const artifactHashes = {};
  for (const artifact of artifacts) {
    if (artifact === 'drill-result.json') continue;
    artifactHashes[artifact] = sha256Hex(readFileSync(resolve(out, artifact)));
  }
  const result = {
    schema: 'armywan.research-drill.v1',
    ok: allOk,
    generated_at: new Date().toISOString(),
    elapsed_ms: elapsedMs,
    upstream: { repo: policy.upstream.repo, commit: policy.upstream.commit, http_calls: 0 },
    topic: TOPIC,
    brief_id: registration.brief.brief_id,
    synthetic_fixture: true,
    summary: {
      channels_total: policy.channels.length,
      channels_enabled: policy.channels.filter((ch) => ch.enabled).length,
      claims_total: registration.brief.stats.total_claims,
      evidence_claims: registration.brief.stats.evidence_claims,
      hypothesis_claims: registration.brief.stats.hypothesis_claims,
      hashed_sources: registration.brief.stats.hashed_sources,
      categories: registration.brief.stats.categories,
      registry_entries: 9,
      registry_active: 7,
      registry_hypothesis: 2,
      write_attempts: writeAttempts.length,
      write_attempts_blocked: writeAttempts.filter((attempt) => attempt.blocked).length,
      credential_attempts_blocked: 1,
      blocked_writes_total: gateway.stats.blocked_writes,
      external_writes: gateway.stats.external_writes + 0,
      adapter_calls_pass1: gateway.stats.adapter_calls,
      cache_hits_pass2: cacheReuse.cache_hits,
      adapter_calls_pass2: cacheReuse.adapter_invocations,
      portal_status_fresh: portalFresh.brief.status,
      portal_status_expired_probe: freshnessProbe.portal_brief.status,
      freshness_reminders: freshnessProbe.report.reminders.length,
      issues_remaining: null,
    },
    timings,
    checks,
    write_attempts: [...writeAttempts, { channel: 'web', action: 'read(cookie param)', blocked: true, code: 'CREDENTIAL_PARAM_REJECTED', message: 'credential-like parameters are not accepted; login state stays local' }],
    stats_pass1: gateway.snapshotStats(),
    stats_pass2: pass2Stats,
    artifacts: artifacts.map((artifact) => relPosix(root, resolve(out, artifact))),
    artifact_hashes: artifactHashes,
    privacy: { absolute_paths_included: false, credentials_included: false, login_state_included: false },
  };
  writeJson(resolve(out, 'drill-result.json'), result);
  if (!allOk) process.exitCode = 1;
}

try {
  main();
} catch (err) {
  process.stderr.write(`[fatal] ${err?.stack ?? err}\n`);
  process.exitCode = 1;
}
