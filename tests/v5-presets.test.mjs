// ArmyWan-OS v5 Phase 0 — preset bundle, roster and mapping contract tests.
//
// Run:  node --test tests/v5-presets.test.mjs
//
// These tests are static: they prove the generated bundle matches the rebuilt
// source, the §5.2 model bindings, the §5.3/§6 skill & MCP mount map, and the
// 35-row roster/mapping.  They do NOT claim a live DSH install or a provider
// call (see evidence/v5/phase0/live-mount.json and docs/v5/phase0.md §6).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const PKG = path.join(REPO, 'integrations', 'dsh-armywan-v5');
const require = createRequire(import.meta.url);
const YAML = require('yaml');
const { parsePatch } = require(path.join(PKG, 'scripts', 'js-yaml-tag.cjs'));

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const posix = (p) => p.replace(/\\/g, '/');

const meta = readJson(path.join(PKG, 'meta', 'preset-meta.json'));
const buildReport = readJson(path.join(PKG, 'meta', 'preset-build-report.json'));
const roster = readJson(path.join(PKG, 'roster.json'));
const pkg = readJson(path.join(PKG, 'package.json'));
// Generated mounts/router URLs are absolute for DSH.  A clean clone is a pure
// relocation of the same checkout: compare logical repo paths, while still
// reading local files from the current checkout.  (See docs/v5/runbook.md
// "搬目录 / clean clone".)
const originRepoRoot = path.posix.dirname(path.posix.dirname(posix(buildReport.bundle.plugin_manager_install_target)));
const relRepoPath = (p) => {
  const s = posix(p);
  const roots = [...new Set([posix(REPO), originRepoRoot])].sort((a, b) => b.length - a.length);
  for (const root of roots) {
    if (s === root) return '<REPO>';
    if (s.startsWith(root + '/')) return '<REPO>' + s.slice(root.length);
  }
  return s;
};
const localPath = (p) => {
  const s = posix(p);
  if (s === originRepoRoot) return posix(REPO);
  if (s.startsWith(originRepoRoot + '/')) return path.join(REPO, s.slice(originRepoRoot.length + 1));
  return p;
};
const rolesDoc = YAML.parse(fs.readFileSync(path.join(REPO, 'roles', 'roles.yaml'), 'utf8'));
const rolesById = new Map(rolesDoc.roles.map((r) => [r.id, r]));
const audit = readJson(path.join(REPO, 'docs', 'v5', 'audit.json'));
const patchText = fs.readFileSync(path.join(PKG, 'cordis.patch.yml'), 'utf8');
const patchDoc = parsePatch(patchText);
const rows = patchDoc[0].insert;
const byId = new Map(rows.map((r) => [r.config.id, r]));
const metaById = new Map(meta.presets.map((m) => [m.id, m]));
const pluginsFor = (id) => byId.get(id).config.plugins[0].config;
// The committed router row was built at originRepoRoot; the clean clone uses
// the same recorded URL (DSH resolves that absolute file URL on this machine).
const routerUrl = buildReport.model_router.file_url;
const legacy = (await import(pathToFileURL(path.join(PKG, 'presets.js')).href)).ARMYWAN_PRESETS;
const legacyById = new Map(legacy.map((p) => [p.config.id, p]));
const legacyNames = new Set(legacy.flatMap((p) => p.config.plugins.map((r) => r.name)));
const routerModule = await import(pathToFileURL(path.join(PKG, 'model-router.js')).href);
const registryText = fs.readFileSync(path.join(REPO, 'integrations', 'dsh-settings', 'model-registry.yaml'), 'utf8');
const registryDoc = YAML.parse(registryText);
const routingRegistry = require(path.join(PKG, 'scripts', 'routing-registry.cjs'));
const routingCheck = routingRegistry.validateRegistry(registryDoc);
const runtimeSmoke = readJson(path.join(REPO, 'evidence', 'v5', 'phase0', 'runtime-smoke.json'));

const EXPECTED_IDS = [
  'ai-steward', 'digital-worker', 'dc-01', 'dc-02', 'dc-03', 'dc-04', 'dc-05', 'dc-06', 'dc-07', 'dc-08',
  'dc-09', 'dc-10', 'dc-12', 'dc-13', 'dc-14', 'dc-15', 'dc-16', 'dc-17', 'dc-01-01', 'dc-02-01',
  'dc-02-02', 'dc-04-01', 'dc-04-02', 'dc-06-01', 'dc-06-02', 'dc-06-03', 'dc-06-04', 'dc-10-01',
  'dc-10-02', 'dc-10-03', 'dc-11', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04',
];
const PORTAL_ON_DUTY = ['ai-steward', 'dc-02', 'dc-04', 'dc-12', 'dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04', 'dc-01-01'];
const MODEL_ROUTER_ID = 'armywan-model-router';

function mountDirFor(skill) {
  if (skill === 'skills/pipelines/director') return path.join(PKG, 'skills', 'director-pipeline');
  return path.join(REPO, ...skill.split('/'));
}

function expectedMounts(id) {
  const m = metaById.get(id);
  return [...new Set((m.skills || []).map((s) => posix(mountDirFor(s))))];
}

function customSkillRows(id) {
  return pluginsFor(id).filter(
    (r) => r && r.name === '@deepseek-ai/dsh-skill-filesystem' && r.config && r.config.providerName === undefined,
  );
}

test('package.json is an installable DSH bundle manifest (name, dsh.bundle.patch, exports)', () => {
  assert.equal(pkg.name, '@armywan/dsh-armywan-v5');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.ok(fs.existsSync(path.join(PKG, 'cordis.patch.yml')));
  assert.ok(fs.existsSync(path.join(PKG, 'presets.js')));
  assert.ok(fs.existsSync(path.join(PKG, 'model-router.js')));
  assert.ok(fs.existsSync(path.join(PKG, 'roster.json')));
  assert.equal(pkg.exports['.'], './presets.js');
  assert.equal(pkg.exports['./model-router'], './model-router.js');
  assert.equal(pkg.dependencies, undefined, 'bundle must not depend on @local packages');
  assert.equal(pkg.peerDependencies, undefined);
  const manifestText = JSON.stringify(pkg);
  assert.ok(!manifestText.includes('@local'), 'no @local dependency in package.json');
  // Files listed in package.json must exist (except optional README handled below).
  for (const f of ['package.json', 'presets.js', 'model-router.js', 'cordis.patch.yml', 'roster.json', 'meta', 'scripts', 'skills']) {
    assert.ok(fs.existsSync(path.join(PKG, f)), `package file missing: ${f}`);
  }
  assert.ok(fs.readFileSync(path.join(PKG, 'cordis.patch.yml'), 'utf8').startsWith('# GENERATED FILE - DO NOT EDIT BY HAND.'));
});

test('35 real presets: ids/order/name/description match legacy source and audit', () => {
  assert.equal(rows.length, 35);
  assert.equal(legacy.length, 35);
  assert.equal(meta.presets.length, 35);
  assert.deepEqual(rows.map((r) => r.config.id), legacy.map((p) => p.config.id), 'patch order follows presets.js');
  assert.deepEqual([...rows.map((r) => r.config.id)].sort(), [...EXPECTED_IDS].sort(), 'exact 35-preset id set');
  assert.deepEqual(rows.map((r) => r.config.id), EXPECTED_IDS, 'canonical legacy order');
  assert.equal(rows.map((r) => r.id).length, new Set(rows.map((r) => r.id)).size, 'row ids unique');
  assert.deepEqual(audit.presets.map((p) => p.id), EXPECTED_IDS, 'matches docs/v5/audit.json order');
  for (const [i, row] of rows.entries()) {
    const id = row.config.id;
    const lp = legacyById.get(id);
    const m = metaById.get(id);
    assert.ok(lp && m, `meta/legacy missing ${id}`);
    assert.equal(row.id, 'preset-' + id);
    assert.equal(row.name, '@deepseek-ai/dsh-agent-preset');
    assert.equal(row.config.name, lp.config.name);
    assert.equal(row.config.description, lp.config.description);
    assert.equal(row.config.order, m.legacy_order);
    assert.equal(typeof row.config.description, 'string');
    assert.ok(row.config.description.length > 20);
    // Legacy isolation wrapper preserved: one cordis:group scope holding all rows.
    assert.equal(row.config.plugins.length, 1, `${id}: single scope wrapper`);
    const wrap = row.config.plugins[0];
    assert.equal(wrap.id, 'scope');
    assert.equal(wrap.name, 'cordis:group');
    assert.equal(wrap.group, true);
    assert.deepEqual(wrap.isolate, {});
    assert.ok(Array.isArray(wrap.config) && wrap.config.length >= 6, `${id}: plugin list present`);
    assert.ok(wrap.config.every((r) => r && typeof r.id === 'string' && typeof r.name === 'string'));
  }
  assert.equal(pluginsFor('digital-worker').length, 11);
  const stewardPersona = byId.get('ai-steward').config.plugins[0].config.find((p) => p.id === 'persona');
  assert.match(stewardPersona?.config?.prefix ?? '', /【ArmyWan-OS v5 Phase 0 迁移注/);
});

test('generated cordis.patch.yml is byte-fresh (build --check) and matches report sha256', () => {
  const r = spawnSync(process.execPath, [path.join(PKG, 'scripts', 'build_presets.cjs'), '--check'], {
    cwd: REPO,
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, `build --check failed: ${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /"ok":\s*true/);
  assert.equal(buildReport.bundle.patch_sha256, sha256(patchText));
  assert.equal(buildReport.bundle.patch_bytes, Buffer.byteLength(patchText, 'utf8'));
  assert.equal(buildReport.counts.presets, 35);
  assert.equal(buildReport.counts.model_router_rows, 35);
  assert.ok(patchText.split('\n').length > 3000, 'sanitized prompt content is still present (not a stub)');
});

test('cleanup: no @local plugin rows, stale roots, dead skill paths or Qwen stop-order contradictions remain', () => {
  const allPlugins = rows.flatMap((r) => r.config.plugins[0].config);
  const names = allPlugins.map((r) => r.name);
  assert.equal(names.filter((n) => n.startsWith('@local/')).length, 0, 'no @local plugin rows');
  assert.equal(names.filter((n) => n === 'armywan:model-router').length, 0, 'placeholder name resolved in bundle');
  assert.equal(names.filter((n) => n === routerUrl).length, 35, 'one resolved router row per preset');
  for (const n of names) {
    if (n === routerUrl || n === 'cordis:group') continue;
    assert.ok(legacyNames.has(n), `unexpected plugin name: ${n}`);
    assert.match(n, /^@deepseek-ai\/dsh-[a-z0-9-]+$/, `plugin name outside the shipped DSH namespace: ${n}`);
  }
  const legacyNamesNoLocal = [...legacyNames].filter((n) => !n.startsWith('@local/') && n !== 'armywan:model-router');
  assert.deepEqual([...new Set(names.filter((n) => n !== routerUrl))].sort(), legacyNamesNoLocal.sort());

  const banned = [
    'E:/<旧军团根>', 'E:/<旧军团根>', 'E:/<旧军团根>',
    'E:\\移动云盘', 'E:/移动云盘', 'E:\\\\移动云盘',
    '<CORPS_HOME>', 'org/skills', 'org/knowledge',
    '@local', 'dsh-digital-corps', 'corps_dispatch', 'corps_review', 'corps_pxf', 'corps_',
    '权益确认前停用', '首轮档位须先获批', '未获批不调用视频生成', '480P 是未批准替代',
    '不注册、不调用', 'Qwen/HappyWan 可用', '不是创始人已确认的替代',
    'Qwen 相关模型在权益确认前停用', 'Qwen 停用', 'HappyWan 停用',
  ];
  for (const marker of banned) {
    assert.equal(patchText.split(marker).length - 1, 0, `banned marker still present in generated patch: ${JSON.stringify(marker)}`);
  }
  // The old source really did contain these; prove the rebuilt artifact is not a copy.
  assert.ok(patchText.includes('默认 480P') || patchText.includes('默认 480P'), 'Qwen/HappyWan default tier decision present');
  assert.ok(patchText.includes('qwen-token-plan-cn'), 'provider registered in live profile is referenced');
  assert.equal(patchText.split('【ArmyWan-OS v5 Phase 0 迁移注').length - 1, 35, 'migration note on every preset persona');
});

test('routing binding: every preset carries exactly one router row derived from the registry default segment', () => {
  assert.equal(routerModule.name, 'armywan-model-router');
  assert.equal(typeof routerModule.apply, 'function');
  assert.ok(Array.isArray(routerModule.inject));
  assert.equal(routingCheck.ok, true, JSON.stringify(routingCheck.errors));
  assert.equal(registryDoc.routing_policy.dispatch_gate.formal_dispatch_ready, false, 'formal dispatch stays closed');

  const counts = {};
  for (const m of meta.presets) {
    const rs = pluginsFor(m.id).filter((r) => r.id === MODEL_ROUTER_ID);
    assert.equal(rs.length, 1, `${m.id}: exactly one router row`);
    assert.equal(rs[0].name, routerUrl);
    // The row is the generator's own projection of the meta preset, not an
    // independently hardcoded model.  It carries the full routing config.
    assert.deepEqual(rs[0].config, routingRegistry.buildRouterPluginConfig(m), `${m.id}: router row equals meta routing`);
    assert.equal(rs[0].config.provider, m.model.provider);
    assert.equal(rs[0].config.model, m.model.model);
    const segment = routingRegistry.defaultSegmentFor(registryDoc, m.id);
    assert.equal(m.routing.segment, segment.id, `${m.id}: default segment comes from routing_policy.default_segment_by_preset`);
    assert.equal(rs[0].config.segment, segment.id);
    assert.equal(m.routing.tier, segment.tier);
    assert.equal(rs[0].config.tier, segment.tier);
    assert.equal(rs[0].config.deterministic, registryDoc.tiers[segment.tier].calls_model === false);
    assert.ok(Array.isArray(rs[0].config.segments) && rs[0].config.segments.length >= 1, `${m.id}: per-preset segments present`);
    const defaultSeg = rs[0].config.segments.find((s) => s.id === segment.id);
    assert.ok(defaultSeg && defaultSeg.default === true, `${m.id}: default segment flagged`);
    assert.equal(rs[0].config.primary, m.routing.primary);
    assert.deepEqual(rs[0].config.fallback, m.routing.fallback);
    assert.equal(rs[0].config.allow_fallback, m.routing.allow_fallback);
    if (rs[0].config.deterministic) {
      // dc-12's default is program checks only: no model, no fallback, no call.
      assert.equal(rs[0].config.provider, null);
      assert.equal(rs[0].config.model, null);
      assert.equal(rs[0].config.primary, null);
      assert.deepEqual(rs[0].config.fallback, []);
      assert.equal(rs[0].config.allow_fallback, false);
      assert.ok(rs[0].config.segments.some((s) => s.id === rs[0].config.escalate_to && s.tier === 'strong'));
    } else {
      assert.equal(rs[0].config.provider, 'qwen-token-plan-cn');
      assert.equal(rs[0].config.model, rs[0].config.primary, `${m.id}: default model equals default segment primary`);
      assert.ok(registryDoc.models.some((x) => x.id === rs[0].config.model), `${m.id}: model exists in registry`);
    }
    // audit.suggestedModel is legacy evidence kept for provenance, not the lock.
    const a = audit.presets.find((p) => p.id === m.id);
    assert.equal(m.audit_suggested_model, a.suggestedModel || null);
    assert.ok(['SAME_AS_AUDIT', 'CHANGED_BY_REGISTRY', 'NOT_APPLICABLE_DETERMINISTIC'].includes(m.audit_model_alignment));
    if (rs[0].config.deterministic) assert.equal(m.audit_model_alignment, 'NOT_APPLICABLE_DETERMINISTIC');
    else assert.equal(m.audit_model_alignment, a.suggestedModel === m.routing.primary ? 'SAME_AS_AUDIT' : 'CHANGED_BY_REGISTRY');

    const key = rs[0].config.deterministic ? 'deterministic/no-model' : `${rs[0].config.provider}/${rs[0].config.model}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  // Compare against what the registry currently says (a founder edit in the
  // Portal rebuilds all three artifacts and must keep them in lockstep).
  const expectedCounts = {};
  for (const id of meta.presets.map((p) => p.id)) {
    const r = routingRegistry.buildRouterConfig(registryDoc, id);
    const key = r.deterministic ? 'deterministic/no-model' : `${r.provider}/${r.primary}`;
    expectedCounts[key] = (expectedCounts[key] || 0) + 1;
  }
  assert.deepEqual(counts, expectedCounts);
  assert.deepEqual(roster.model_counts, counts);
  assert.equal(roster.counts.total, 35);
});

test('model-router behaviour: selects provider/model on agent/created, never guesses or throws', () => {
  const handlers = {};
  const ctx = {
    on(evt, fn) { handlers[evt] = fn; },
    logger() { return { info() {}, warn() {} }; },
  };
  routerModule.apply(ctx, { provider: 'qwen-token-plan-cn', model: 'glm-5.3' });
  assert.equal(typeof handlers['agent/created'], 'function');
  const calls = [];
  const agent = { model: { select: (sel) => calls.push(sel) } };
  handlers['agent/created']({ agent, source: 'user' });
  handlers['agent/created']({ agent, source: 'fork' });
  assert.deepEqual(calls, [
    { provider: 'qwen-token-plan-cn', model: 'glm-5.3' },
    { provider: 'qwen-token-plan-cn', model: 'glm-5.3' },
  ]);
  // No configured target -> router stays idle (no fallback model).
  const idle = {};
  routerModule.apply({ on(evt, fn) { idle[evt] = fn; }, logger() { return { info() {}, warn() {} }; } }, {});
  assert.equal(idle['agent/created'], undefined);
  // Malformed payloads do not throw.
  assert.doesNotThrow(() => handlers['agent/created'](null));
  assert.doesNotThrow(() => handlers['agent/created']({ agent: {} }));
  assert.doesNotThrow(() => handlers['agent/created']({ agent: { model: { select() { throw new Error('x'); } } } }));
});

test('§6 skill mounts: real, mountable dirs with SKILL.md; exact per-preset customSkillDirs; bridge for director', () => {
  const expectedByPreset = {
    'ai-steward': ['skills/pipelines/director'],
    'dc-14': ['skills/creator-selected/bri-cover-generate'],
    'dc-15': ['skills/creator-selected/bri-cover-generate', 'skills/creator-selected/bri-chinese-typeset'],
    'dc-04-02': ['skills/creator-selected/bri-chinese-typeset'],
    'dc-06-02': ['skills/creator-selected/viral-remake'],
    'dc-16-01': ['skills/creator-selected/hook-3s-script', 'skills/pipelines/shot-library', 'skills/pipelines/director'],
    'dc-16-02': ['skills/creator-selected/bri-cover-generate', 'skills/pipelines/shot-library'],
    'dc-16-03': ['skills/creator-selected/bri-video-srt'],
  };
  const actualByPreset = {};
  let dirCount = 0;
  for (const m of meta.presets) {
    const dirs = expectedMounts(m.id);
    assert.deepEqual(m.skills || [], expectedByPreset[m.id] || [], `${m.id}: meta.skills matches §6/portal fallback map`);
    const cs = customSkillRows(m.id);
    if (dirs.length) {
      assert.equal(cs.length, 1, `${m.id}: exactly one custom skill-filesystem row`);
      assert.deepEqual(cs[0].config.customSkillDirs.map(relRepoPath), dirs.map(relRepoPath));
      assert.equal(cs[0].config.includeDefaultRoots, false, `${m.id}: default skill roots disabled for exact mounts`);
      dirCount += dirs.length;
      // Keep the generated (origin-rooted) paths for exact roster comparison.
      actualByPreset[m.id] = cs[0].config.customSkillDirs;
    } else {
      assert.ok(cs.length <= 1);
      if (cs.length === 1) {
        assert.deepEqual(cs[0].config.customSkillDirs, []);
        assert.equal(cs[0].config.includeDefaultRoots, false);
      }
    }
  }
  assert.equal(dirCount, 12, 'total mounted skill dirs across presets');
  assert.equal(new Set(Object.values(actualByPreset).flat()).size, 7, '7 unique skill dirs: 5 creator + shot-library + director bridge');
  assert.deepEqual(roster.skill_mounts_by_preset, actualByPreset);
  assert.deepEqual(roster.skills_mounted, [...new Set(Object.values(actualByPreset).flat())].sort());
  for (const dir of Object.values(actualByPreset).flat()) {
    const local = localPath(dir);
    assert.ok(fs.existsSync(path.join(local, 'SKILL.md')), `mounted dir has SKILL.md: ${dir}`);
    assert.ok(relRepoPath(dir).startsWith('<REPO>/'), `mount stays inside repo: ${dir}`);
    assert.ok(!dir.includes('org/skills') && !dir.includes('<CORPS_HOME>'));
    const text = fs.readFileSync(path.join(local, 'SKILL.md'), 'utf8');
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(fm, `SKILL.md has YAML frontmatter: ${dir}`);
    const front = YAML.parse(fm[1]);
    assert.ok(front.name && front.description && String(front.description).length > 10, `SKILL.md frontmatter valid: ${dir}`);
    if (dir.endsWith('/skills/director-pipeline')) {
      assert.equal(front.name, 'director-pipeline');
      for (const stage of ['research', 'proposal', 'script', 'scene_plan', 'assets', 'compose', 'qa']) {
        const p = path.join(REPO, 'skills', 'pipelines', 'director', stage + '.md');
        assert.ok(fs.existsSync(p), `director stage exists: ${stage}.md`);
        assert.ok(text.includes('skills/pipelines/director/' + stage + '.md'), `bridge references ${stage}.md`);
      }
    } else {
      assert.ok(metaById.get([...Object.keys(actualByPreset)].find((id) => actualByPreset[id].includes(dir))).skill_names.includes(front.name));
    }
  }
});

test('MCP (audit D12): no duplicate jianying rows in presets; reuse installed dsh-jianying-mcp bundle; planned MCPs not claimed', () => {
  const allPlugins = rows.flatMap((r) => r.config.plugins[0].config);
  assert.equal(allPlugins.filter((r) => r.name === '@deepseek-ai/dsh-mcp-client').length, 0, 'no legacy mcp-client rows inside presets');
  assert.equal(
    allPlugins.filter((r) => r.name === '@deepseek-ai/dsh-skill-filesystem' && r.config?.providerName === 'jianying-mcp').length,
    0,
    'no duplicate jianying skill row inside presets',
  );
  const mcpPresets = meta.presets.filter((m) => m.mcp.includes('jianying')).map((m) => m.id);
  assert.deepEqual(mcpPresets, ['dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04']);
  for (const m of meta.presets) {
    const pluginText = JSON.stringify(pluginsFor(m.id));
    for (const planned of m.mcp_planned || []) {
      assert.ok(!pluginText.includes('"serverName":"' + planned + '"'), `${m.id}: planned MCP ${planned} must not be wired`);
    }
  }
  const plannedAll = new Set(meta.presets.flatMap((m) => m.mcp_planned || []));
  assert.deepEqual([...plannedAll].sort(), ['agent-reach', 'codebase-memory', 'openfilm']);
  // Reused bundle ownership: the already-installed dsh-jianying-mcp bundle patch defines the global rows.
  const liveBundle = path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-jianying-mcp', 'cordis.patch.yml');
  if (fs.existsSync(liveBundle)) {
    const bt = fs.readFileSync(liveBundle, 'utf8');
    assert.ok(bt.includes('serverName: jianying'), 'installed bundle defines global serverName=jianying');
    assert.ok(bt.includes('providerName: jianying-mcp'), 'installed bundle defines jianying skill row');
  }
  assert.match(roster.mcp_source, /dsh-jianying-mcp/);
  for (const r of roster.rows) {
    assert.equal(r.mcp.includes('jianying'), mcpPresets.includes(r.id));
    if (r.mcp.length) assert.match(r.mcp_source, /bundle:dsh-jianying-mcp/);
    else assert.equal(r.mcp_source, null);
  }
});

test('roster.json: 35 rows, 10 on-duty, roles/profiles/pools/models/skills/MCP match meta and audit', () => {
  assert.equal(roster.preset_count, 35);
  assert.equal(roster.rows.length, 35);
  assert.deepEqual(roster.rows.map((r) => r.id), EXPECTED_IDS);
  assert.deepEqual(roster.on_duty, PORTAL_ON_DUTY);
  assert.equal(roster.sleeping.length, 25);
  assert.equal(roster.counts.on_duty, 10);
  assert.equal(roster.counts.sleeping, 25);
  // Roster carries the routing registry identity and the registry's own
  // policy/tier/budget objects so the portal never re-parses or drifts.
  assert.deepEqual(roster.routing_registry, meta.routing_registry);
  assert.equal(roster.routing_registry.sha256, sha256(registryText));
  assert.deepEqual(roster.tiers, registryDoc.tiers);
  assert.deepEqual(roster.routing_policy, registryDoc.routing_policy);
  assert.deepEqual(roster.budgets, registryDoc.budgets);
  assert.equal(Object.keys(roster.routing_policy.default_segment_by_preset).length, 35);
  const smokeById = new Map((runtimeSmoke.rows || []).filter((s) => s.result === 'PASS').map((s) => [s.id, s]));
  assert.equal(roster.counts.dispatch_ready, 0);
  let expectedVerified = 0;
  for (const r of roster.rows) {
    const m = metaById.get(r.id);
    const a = audit.presets.find((p) => p.id === r.id);
    assert.equal(r.preset_id, 'preset-' + r.id);
    assert.ok(typeof r.name === 'string' && r.name.length > 0);
    assert.equal(r.name, m.legacy_name);
    assert.equal(r.group, m.group);
    assert.equal(r.board, m.board);
    assert.equal(r.duty, m.duty);
    assert.equal(r.duty, PORTAL_ON_DUTY.includes(r.id) ? 'on-duty' : 'sleeping', `${r.id}: duty equals portal/task on-duty list`);
    assert.equal(r.duty === 'on-duty', PORTAL_ON_DUTY.includes(r.id));
    const role = rolesById.get(r.role);
    assert.ok(role, `${r.id}: role ${r.role} exists in roles.yaml`);
    if (a.contractRole && a.contractRole !== '-') assert.equal(r.role, a.contractRole, `${r.id}: audit contractRole preserved when present`);
    assert.ok(Array.isArray(r.worker_pool) && r.worker_pool.length > 0);
    for (const pool of r.worker_pool) assert.ok(role.allowed_pools.includes(pool), `${r.id}: pool ${pool} allowed for ${r.role}`);
    assert.ok(fs.existsSync(path.join(REPO, r.profile)), `${r.id}: profile exists ${r.profile}`);
    assert.ok(r.profile.startsWith('roles/profiles/') && r.profile.endsWith('.md'));
    assert.deepEqual(r.model, m.model);
    // Portal-facing routing shape: segment_id + full per-preset segment list.
    assert.equal(r.routing.segment_id, m.routing.segment);
    assert.equal(r.routing.segment, m.routing.segment, 'segment alias kept for mapping/older consumers');
    assert.equal(r.routing.role, m.routing.role);
    assert.equal(r.routing.tier, m.routing.tier);
    assert.equal(r.routing.deterministic, m.routing.deterministic);
    assert.equal(r.routing.primary, m.routing.primary);
    assert.deepEqual(r.routing.fallback, m.routing.fallback);
    assert.equal(r.routing.allow_fallback, m.routing.allow_fallback);
    assert.equal(r.routing.dispatchable, false);
    assert.ok(Array.isArray(r.routing.segments) && r.routing.segments.length >= 1);
    assert.deepEqual(r.routing.segments, m.routing.segments);
    assert.ok(r.routing.segments.some((s) => s.id === r.routing.segment_id && s.default === true));
    if (r.routing.deterministic) {
      assert.deepEqual(r.model, { provider: null, model: null });
      assert.equal(r.routing.primary, null);
      assert.deepEqual(r.routing.fallback, []);
    } else {
      assert.equal(r.model.model, r.routing.primary);
      assert.ok(registryDoc.models.some((x) => x.id === r.model.model));
    }
    assert.deepEqual(r.skills, m.skills);
    assert.deepEqual(r.skill_mounts.map(relRepoPath), expectedMounts(r.id).map(relRepoPath));
    assert.deepEqual(r.mcp, m.mcp);
    assert.deepEqual(r.mcp_planned, m.mcp_planned);
    const smoke = smokeById.get(r.id);
    const smokeMatches = !r.routing.deterministic && !!smoke && smoke.selected_model === `${r.model.provider}/${r.model.model}`;
    assert.equal(r.model_runtime_verified, smokeMatches, `${r.id}: runtime flag only from matching old smoke`);
    if (r.routing.deterministic) assert.equal(r.model_runtime_verification, 'NOT_APPLICABLE_DETERMINISTIC');
    if (r.model_runtime_verified) expectedVerified++;
    assert.equal(r.dispatch_ready, false);
    assert.deepEqual(r.worker_pool, role.allowed_pools, `${r.id}: worker_pool equals role allowed_pools`);
    // audit worker pool agreement (audit.allowedPools is the role's allowed pool list)
    if (Array.isArray(a.allowedPools) && a.allowedPools.length) {
      const auditPools = new Set(a.allowedPools);
      for (const pool of r.worker_pool) assert.ok(auditPools.has(pool), `${r.id}: pool ${pool} in audit.allowedPools`);
    }
  }
  assert.equal(roster.counts.model_runtime_verified, expectedVerified);
  assert.equal(roster.counts.model_runtime_verified, roster.rows.filter((r) => r.model_runtime_verified).length);
  assert.equal(roster.counts.deterministic_presets, roster.rows.filter((r) => r.routing.deterministic).length);
  assert.equal(roster.counts.total, 35);
  assert.equal(roster.counts.dispatch_ready, 0);
  // Explicit role choices for audit blanks.
  for (const id of ['digital-worker', 'dc-01']) assert.equal(roster.rows.find((r) => r.id === id).role, 'analyst');
  for (const id of ['dc-05', 'dc-08']) assert.equal(roster.rows.find((r) => r.id === id).profile, 'roles/profiles/screenwriter.md');
  for (const id of ['dc-09', 'dc-10', 'dc-10-01', 'dc-10-02', 'dc-10-03']) assert.equal(roster.rows.find((r) => r.id === id).role, 'analyst');
});

test('portal contract: apps/portal/v5-model.mjs presetsFromRoster accepts the roster and yields 35 presets + 10 duty', async () => {
  const mod = await import(pathToFileURL(path.join(REPO, 'apps', 'portal', 'v5-model.mjs')).href);
  const parsed = mod.presetsFromRoster(roster);
  assert.ok(parsed, 'presetsFromRoster must not fall back to its built-in snapshot');
  assert.equal(parsed.presets.length, 35);
  assert.deepEqual(parsed.on_duty, PORTAL_ON_DUTY);
  assert.deepEqual(parsed.on_duty, mod.DEFAULT_ON_DUTY);
  for (const p of parsed.presets) {
    const r = roster.rows.find((x) => x.id === p.id);
    if (r.routing.deterministic) {
      // dc-12 has no default model call. The portal may expose null, or the
      // {provider:null, model:null} selector pair, as long as no model is named.
      assert.ok(
        p.model === null || (typeof p.model === 'object' && p.model !== null && p.model.provider === null && p.model.model === null),
        `${r.id}: deterministic preset exposes no model name, got ${JSON.stringify(p.model)}`,
      );
      assert.equal(p.provider, null);
    } else {
      assert.equal(p.model, r.model.model);
      assert.equal(p.provider, r.model.provider);
    }
    assert.equal(p.duty, r.duty === 'on-duty' ? 'on_duty' : 'sleeping');
    assert.deepEqual(p.skills, r.skills);
    assert.deepEqual(p.mcp, r.mcp);
    assert.equal(p.role, r.role);
    assert.equal(p.profile, r.profile);
    assert.equal(p.worker_pool, r.worker_pool);
  }
});

test('roles/mapping.md: 35 complete rows, generated from the same meta; build_roster --check passes', () => {
  const md = fs.readFileSync(path.join(REPO, 'roles', 'mapping.md'), 'utf8');
  const rowRe = /^\| (\d+) \| `([a-z0-9-]+)` \| (.*)$/gm;
  const got = [...md.matchAll(rowRe)];
  assert.equal(got.length, 35, 'mapping table has exactly 35 preset rows');
  assert.deepEqual(got.map((x) => x[2]), EXPECTED_IDS);
  assert.deepEqual(got.map((x) => Number(x[1])), Array.from({ length: 35 }, (_, i) => i + 1));
  for (const x of got) {
    const r = roster.rows.find((q) => q.id === x[2]);
    const line = x[0];
    assert.ok(line.includes('`' + r.role + '`'), `${r.id}: role in mapping row`);
    assert.ok(line.includes('`' + r.profile + '`'), `${r.id}: profile in mapping row`);
    assert.ok(line.includes('`' + r.routing.segment_id + '`'), `${r.id}: default segment in mapping row`);
    assert.ok(line.includes(r.routing.tier), `${r.id}: default tier in mapping row`);
    if (r.routing.deterministic) {
      // dc-12's default segment is program checks: the row names the segment
      // and says no model is called, never a fabricated provider/model pair.
      assert.match(line, /deterministic · 不调用模型/, `${r.id}: deterministic marker in mapping row`);
      assert.ok(!line.includes('qwen-token-plan-cn/'), `${r.id}: no model binding shown for deterministic default`);
    } else {
      assert.ok(line.includes('`' + r.model.provider + '/' + r.model.model + '`'), `${r.id}: model in mapping row`);
    }
    for (const pool of r.worker_pool) assert.ok(line.includes('`' + pool + '`'), `${r.id}: pool ${pool} in mapping row`);
    for (const name of r.skill_names) assert.ok(line.includes('`' + name + '`'), `${r.id}: skill ${name} in mapping row`);
    for (const mcp of r.mcp) assert.ok(line.includes('`' + mcp + '`'), `${r.id}: mcp ${mcp} in mapping row`);
    assert.ok(line.includes(r.duty === 'on-duty' ? '**在岗**' : '休眠'), `${r.id}: duty in mapping row`);
  }
  assert.ok(md.includes('`' + PORTAL_ON_DUTY.join('`, `') + '`'), 'on-duty list present');
  for (const bad of ['<CORPS_HOME>', 'E:/<旧军团根>', 'E:\\移动云盘', '@local/dsh-digital-corps']) assert.ok(!md.includes(bad), `mapping contains stale token ${bad}`);
  const r = spawnSync(process.execPath, [path.join(PKG, 'scripts', 'build_roster.cjs'), '--check'], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, `build_roster --check failed: ${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /"ok":\s*true/);
});

test('model-registry.yaml is the single source of truth: top-level routing blocks, demoted assigned_roles, honest statuses', () => {
  const reg = registryDoc;
  // The five routing blocks task-16/Portal/trials rely on.
  for (const key of ['providers', 'models', 'tiers', 'routing_segments', 'routing_policy', 'budgets']) {
    assert.ok(Object.hasOwn(reg, key), `top-level ${key} present`);
  }
  assert.equal(routingCheck.ok, true, JSON.stringify(routingCheck.errors));
  assert.equal(reg.routing_policy.dispatch_gate.formal_dispatch_ready, false);
  for (const key of ['providers', 'models']) assert.ok(Array.isArray(reg[key]) && reg[key].length > 0, `${key} list`);
  const modelIds = new Set(reg.models.map((m) => m.id));
  for (const id of ['glm-5.3', 'qwen3.8-flash', 'wan2.7-image-pro', 'happywan', 'deepseek-v4.1-flash-1214']) {
    assert.ok(modelIds.has(id), `candidate model ${id} registered`);
  }
  for (const m of reg.models) {
    assert.equal(m.binding_status, 'UNVALIDATED', `${m.id}: binding_status honest until real trials`);
    assert.equal(m.cost_status, 'NOT_CONFIRMED', `${m.id}: cost not confirmed before console check`);
  }
  // Conservative paid gate stays closed.
  assert.equal(reg.budgets.allow_paid, false);
  assert.equal(reg.budgets.per_task_cap, 0);
  assert.equal(reg.budgets.per_generation_cap, 0);
  assert.equal(reg.budgets.per_task_cap_enabled, false);
  assert.equal(reg.budgets.per_generation_cap_enabled, false);
  assert.equal(reg.budgets.strong_quota_warning_percent, 80);
  // media_speech is an honest gap, not an invented model.
  assert.equal(reg.tiers.media_speech.primary, null);
  assert.ok(!reg.tiers.media_speech.eligible || reg.tiers.media_speech.eligible.length === 0);
  assert.equal(reg.tiers.media_speech.status, 'UNVALIDATED');
  // The model is the source: meta/roster carry its hash and map every preset.
  assert.equal(meta.routing_registry.sha256, sha256(registryText));
  assert.equal(roster.routing_registry.sha256, sha256(registryText));
  assert.equal(Object.keys(reg.routing_policy.default_segment_by_preset).length, 35);
  for (const m of meta.presets) assert.equal(m.routing.segment, reg.routing_policy.default_segment_by_preset[m.id]);

  // Old assigned_roles contract is preserved structurally but honestly demoted:
  // synthetic fixtures are retained as evidence, never as promotion grounds.
  assert.deepEqual(Object.keys(reg.assigned_roles), ['steward', 'engineer', 'researcher', 'screenwriter', 'producer', 'qa', 'accountant']);
  for (const [role, entry] of Object.entries(reg.assigned_roles)) {
    assert.equal(entry.binding_status, 'UNVALIDATED', `${role}: demoted`);
    assert.equal(entry.status_before_demotion, 'STAGING_VERIFIED_NOT_RELEASED', `${role}: prior status recorded`);
    assert.match(entry.demotion_reason, /synthetic|Fixture/i, `${role}: demotion reason names synthetic evidence`);
    assert.equal(entry.production_available, false, `${role}: not production available`);
    assert.equal(entry.production_available, false);
  }
  assert.equal(reg.assigned_roles_policy.status, 'UNVALIDATED_ASSIGNMENTS_NOT_RELEASED');
  assert.equal(reg.assigned_roles_policy.status_before_demotion, 'STAGING_ASSIGNMENTS_NOT_RELEASED');
  assert.deepEqual(reg.assigned_roles_policy.production_available_roles, []);
  assert.equal(reg.assigned_roles_policy.real_provider_trials_completed, false);
  assert.equal(reg.assigned_roles_policy.real_provider_trials_completed, false);
  const schema = readJson(path.join(REPO, 'schemas', 'v3', 'workforce-assigned-roles.schema.json'));
  assert.equal(schema.properties.assigned_roles.additionalProperties, false);
  const schemaText = fs.readFileSync(path.join(REPO, 'schemas', 'v3', 'workforce-assigned-roles.schema.json'), 'utf8');
  assert.match(schemaText, /"binding_status":\s*\{\s*"const":\s*"UNVALIDATED"/);
  assert.match(schemaText, /"steward"[\s\S]*?"model":\s*\{\s*"const":\s*"deepseek-v4\.1-flash-1214"/);
  // The old "blocked_by_upstream_schema" sync note is historical; the registry
  // itself now carries the routing and demotion state. If the file remains, it
  // must not claim the old contract is still active.
  const syncPath = path.join(REPO, 'evidence', 'v5', 'phase0', 'registry-sync.json');
  if (fs.existsSync(syncPath)) {
    const sync = readJson(syncPath);
    if (sync.status === 'blocked_by_upstream_schema') {
      // Stale historical evidence is allowed only if docs note it; routing is
      // proven by the live registry + generated outputs above.
      assert.ok(sync.v5_bindings_count === 35);
    }
  }
});
