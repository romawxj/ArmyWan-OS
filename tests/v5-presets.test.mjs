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

test('§5.2 model binding: every preset carries exactly one router row with its audited model', () => {
  assert.equal(routerModule.name, 'armywan-model-router');
  assert.equal(typeof routerModule.apply, 'function');
  assert.ok(Array.isArray(routerModule.inject));
  const counts = {};
  for (const m of meta.presets) {
    const rs = pluginsFor(m.id).filter((r) => r.id === MODEL_ROUTER_ID);
    assert.equal(rs.length, 1, `${m.id}: exactly one router row`);
    assert.equal(rs[0].name, routerUrl);
    assert.deepEqual(rs[0].config, { provider: m.model.provider, model: m.model.model });
    assert.equal(rs[0].config.provider, 'qwen-token-plan-cn');
    assert.ok(['glm-5.3', 'deepseek-v4.1-flash-1214', 'qwen3.8-flash'].includes(rs[0].config.model));
    // The audited §5.2 suggestion is the binding source.
    const a = audit.presets.find((p) => p.id === m.id);
    assert.equal(m.model.model, a.suggestedModel, `${m.id}: model follows docs/v5/audit.json suggestedModel`);
    const key = `${m.model.provider}/${m.model.model}`;
    counts[key] = (counts[key] || 0) + 1;
  }
  assert.deepEqual(counts, {
    'qwen-token-plan-cn/glm-5.3': 3,
    'qwen-token-plan-cn/deepseek-v4.1-flash-1214': 27,
    'qwen-token-plan-cn/qwen3.8-flash': 5,
  });
  assert.deepEqual(roster.model_counts, counts);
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
  assert.equal(roster.counts.model_runtime_verified, 35);
  assert.equal(roster.counts.dispatch_ready, 0);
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
    assert.equal(r.model.provider, 'qwen-token-plan-cn');
    assert.deepEqual(r.model, m.model);
    assert.equal(r.model.model, a.suggestedModel);
    assert.deepEqual(r.skills, m.skills);
    assert.deepEqual(r.skill_mounts.map(relRepoPath), expectedMounts(r.id).map(relRepoPath));
    assert.deepEqual(r.mcp, m.mcp);
    assert.deepEqual(r.mcp_planned, m.mcp_planned);
    assert.equal(r.model_runtime_verified, true);
    assert.equal(r.dispatch_ready, false);
    assert.deepEqual(r.worker_pool, role.allowed_pools, `${r.id}: worker_pool equals role allowed_pools`);
    // audit worker pool agreement (audit.allowedPools is the role's allowed pool list)
    if (Array.isArray(a.allowedPools) && a.allowedPools.length) {
      const auditPools = new Set(a.allowedPools);
      for (const pool of r.worker_pool) assert.ok(auditPools.has(pool), `${r.id}: pool ${pool} in audit.allowedPools`);
    }
  }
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
    assert.equal(p.model, r.model.model);
    assert.equal(p.provider, r.model.provider);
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
    assert.ok(line.includes('`' + r.model.provider + '/' + r.model.model + '`'), `${r.id}: model in mapping row`);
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

test('model-registry.yaml assigned_roles: legacy contract untouched (schema-locked) and v5 bindings tracked separately', () => {
  const reg = YAML.parse(fs.readFileSync(path.join(REPO, 'integrations', 'dsh-settings', 'model-registry.yaml'), 'utf8'));
  // The v3 workforce schema pins assigned_roles keys + per-role model consts
  // and tests/workforce.test.mjs asserts them; v5 per-preset bindings live in
  // preset-meta.json/roster.json/presets.js+cordis.patch.yml until the registry
  // owners widen that schema (see docs/v5/phase0.md §7 "open conflict").
  assert.deepEqual(Object.keys(reg.assigned_roles), ['steward', 'engineer', 'researcher', 'screenwriter', 'producer', 'qa', 'accountant']);
  const schema = readJson(path.join(REPO, 'schemas', 'v3', 'workforce-assigned-roles.schema.json'));
  assert.equal(schema.properties.assigned_roles.additionalProperties, false);
  const schemaText = fs.readFileSync(path.join(REPO, 'schemas', 'v3', 'workforce-assigned-roles.schema.json'), 'utf8');
  assert.match(schemaText, /"steward"[\s\S]*?"model":\s*\{\s*"const":\s*"deepseek-v4\.1-flash-1214"/);
  // Every §5.2 preset binding is nevertheless tracked in a v5 evidence report.
  const sync = readJson(path.join(REPO, 'evidence', 'v5', 'phase0', 'registry-sync.json'));
  assert.equal(sync.status, 'blocked_by_upstream_schema');
  assert.equal(sync.v5_bindings_count, 35);
  assert.equal(sync.legacy_role_entries_untouched, 7);
  assert.deepEqual(sync.v5_model_counts, roster.model_counts);
  assert.equal(sync.binding_surface, 'integrations/dsh-armywan-v5/roster.json');
});
