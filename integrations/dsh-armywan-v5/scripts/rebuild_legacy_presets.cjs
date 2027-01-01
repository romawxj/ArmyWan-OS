#!/usr/bin/env node
/**
 * rebuild_legacy_presets.cjs — rebuild the 35 v5 presets SOURCE (presets.js) from the
 * legacy digital-corps presets.js at git e6cb164.
 *
 *   node scripts/rebuild_legacy_presets.cjs [--legacy=<path-to-old-presets.js>]
 *
 * Transformations (all recorded in evidence/v5/phase0/presets-rebuild.json):
 *   1. stale roots:  E:/<旧军团根>\ArmyWan, E:\移动云盘\交付物, <CORPS_HOME>  -> E:/ArmyWan (or deliverables/)
 *   2. Qwen stop-orders / 360P-approval contradictions -> §5.1 founder decision 2026-12-26:
 *      default 480P (720P/1080P on founder instruction), no 360P tier; Qwen pool restored.
 *   3. removed @local rows: corps-dispatch (ai-steward), corps-review (dc-12), corps-pxf (dc-01-01);
 *      corps_* prose tokens -> Chinese action names (no local tool claims left).
 *   4. archived shared skill library references (happywan-director / cm-cloud / ledger-* / ...)
 *      -> explicit archive markers; org/skills + org/knowledge paths -> archived labels.
 *   5. per-role skill mounts (meta/preset-meta.json): replace old org/skills customSkillDirs
 *      with real skill dirs; includeDefaultRoots:false.
 *   6. per-preset §5.2 model binding: append scoped `armywan-model-router` row with config
 *      {role, provider, model}; the symbolic name `armywan:model-router` is rewritten to an
 *      absolute file URL by scripts/build_presets.cjs.
 *   7. persona prefix gets a short v5 migration note (identity text itself is preserved).
 *
 * presets.js is the SOURCE. cordis.patch.yml is generated from it by build_presets.cjs.
 * Do NOT hand-edit generated output.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');

const PKG = path.resolve(__dirname, '..');
const REPO = path.resolve(PKG, '..', '..');
const LEGACY_COMMIT = 'e6cb164';
const LEGACY_REL = 'corps-archive/plugins/dsh-digital-corps/presets.js';
const EVIDENCE = path.join(REPO, 'evidence', 'v5', 'phase0');

const ROUTER_SENTINEL = 'armywan:model-router';
const ROUTER_ID = 'armywan-model-router';

const meta = JSON.parse(fs.readFileSync(path.join(PKG, 'meta', 'preset-meta.json'), 'utf8'));
const metaById = new Map(meta.presets.map((p) => [p.id, p]));

const SKILL_DIRS = {
  director: 'E:/ArmyWan/integrations/dsh-armywan-v5/skills/director-pipeline',
  'shot-library': 'E:/ArmyWan/skills/pipelines/shot-library',
  'bri-cover-generate': 'E:/ArmyWan/skills/creator-selected/bri-cover-generate',
  'bri-video-srt': 'E:/ArmyWan/skills/creator-selected/bri-video-srt',
  'hook-3s-script': 'E:/ArmyWan/skills/creator-selected/hook-3s-script',
  'viral-remake': 'E:/ArmyWan/skills/creator-selected/viral-remake',
  'bri-chinese-typeset': 'E:/ArmyWan/skills/creator-selected/bri-chinese-typeset',
};
function skillDirsFor(m) {
  return m.skill_names.map((n) => {
    const d = SKILL_DIRS[n];
    if (!d) throw new Error(`no skill dir mapping for ${n}`);
    if (!fs.existsSync(d)) throw new Error(`skill dir does not exist: ${d}`);
    return d;
  });
}

// ---- detectors (used for before/after evidence, never as a substitute for transforms) ----
const DET = {
  staleRoots: /E:[\\/]数字军团[\\/]ArmyWan|E:[\\/]移动云盘[\\/]交付物|<CORPS_HOME>|@local\/dsh-digital-corps/g,
  qwenStopOrders:
    /Qwen 相关模型在权益确认前停用，不得换其他模型替代。|本节及旧文的 Qwen\/HappyWan 可用[^。]*。[^。]*。|首轮档位须先获批|480P 是未批准替代|未获批不调用视频生成|不是创始人已确认的替代|仅 RQ-20261227-07 特定批准 480P\/5s 试点，其他档位\/单仍逐次获批。|经创始人批准的档位（批哪档传哪档；未批不调）/g,
  localToolClaims: /@local\/|corps_[a-z_]+/g,
  oldSkillRefs: /happywan-director|cm-cloud|org\/skills|org\/knowledge|ledger-check|ledger-entry|org-intel|founder-reply|dual-review/g,
};

function collectStrings(value, out) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value && typeof value === 'object') for (const k of Object.keys(value)) collectStrings(value[k], out);
  return out;
}
function stats(presets) {
  const res = {};
  const perPreset = {};
  for (const p of presets) {
    const text = collectStrings(p.config || p, []).join('\n');
    const row = {};
    for (const [k, re] of Object.entries(DET)) {
      re.lastIndex = 0;
      const n = (text.match(re) || []).length;
      row[k] = n;
      res[k] = (res[k] || 0) + n;
    }
    perPreset[p.config.id] = row;
  }
  return { totals: res, perPreset };
}

// ---- text transform (idempotent-ish, deterministic) ----
const CORPS_NAMES = {
  corps_stop: '停线指令',
  corps_open: '开单登记',
  corps_hire: '派工',
  corps_check: '形式核对',
  corps_deliver: '结单',
  corps_review: '独立复核',
  corps_pxf_review: 'PXF 评审',
  corps_list: '在办清单',
  corps_reopen: '解冻',
  corps_cloud_sync: '云盘同步',
  corps_repair: '自修',
  corps_knowledge_ingest: '知识入库',
  corps_approve: '批准登记',
};
const ARCHIVED_TOKENS = [
  ['cm-cloud-manage', '云盘同步（Phase 1 待接入）'],
  ['cm-cloud', '云盘同步（Phase 1 待接入）'],
  ['org-intel', '旧组织常识（旧技能，已归档）'],
  ['ledger-entry', '旧台账写法（旧技能，已归档）'],
  ['ledger-check', '旧交付自检（旧技能，已归档）'],
  ['founder-reply', '旧创始回话规范（旧技能，已归档）'],
  ['dual-review', '旧三方评审（旧技能，已归档）'],
];

const NEW_DEFAULT_480P_LINE =
  '- **默认档位（创始人 2026-12-26 决定）**：默认 480P；需要高清时按创始人指示选 720P 或 1080P；接口没有 360P，不得传不存在的档位。';
const NEW_DC14_CAPABILITY_LINE =
  '   出图与视频能力现状（2026-12-26 创始人已确认权益，v5 更新）：本机已注册 qwen_image_generate（默认 wan2.7-image-pro）/ qwen_image_list / qwen_video_generate（默认 HappyWan happywan；接口只有 480P/720P/1080P，没有 360P；默认 480P，可按创始人指示选 720P/1080P；支持参考图/视频/音频）。生成文件落在会话工作区；调用前先交确认单，失败（凭证、配额或审核）要如实报告，不得伪造图片或视频路径、占位文件。';
const NEW_SKILL_LIB_LINE =
  '- 共享技能库已随 v5 归档（不再挂载；旧云盘 CLI 与共享索引 Phase 1 前不可用）。本岗位实际挂载的技能以本预设 `skill-filesystem.customSkillDirs` 为准（v5 映射见 E:/ArmyWan/roles/mapping.md）；不得声称已挂载或调用未列出的旧技能。';
const NEW_SKILL_AVAIL_LINE =
  '   可用技能（v5 实测）：以本预设 `skill-filesystem.customSkillDirs` 实际挂载的目录为准（见 E:/ArmyWan/roles/mapping.md）。旧共享库里那批技能（组织常识/台账写法/交付自检/创始回话/三方评审等）已随 v5 归档，不再声称可用；确有需要向管家报缺口。';

function transformText(s) {
  let t = s;
  // 1) stale roots -> real repo locations
  t = t.replace(/E:[\\/]移动云盘[\\/]交付物[\\/]总览\.md/g, 'E:/ArmyWan/deliverables/总览.md');
  t = t.replace(/E:[\\/]移动云盘[\\/]交付物/g, 'E:/ArmyWan/deliverables');
  t = t.replace(/E:[\\/]数字军团[\\/]ArmyWan/g, 'E:/ArmyWan');
  t = t.replace(/<CORPS_HOME>/g, 'E:/ArmyWan');
  // 2) §5.1 Qwen stop-orders / 360P contradiction removal (founder decision 2026-12-26: 480P default)
  t = t.replace(/\*{0,2}Qwen 相关模型在权益确认前停用，不得换其他模型替代。\*{0,2}\s?/g, '');
  t = t.replace(/本节及旧文的 Qwen\/HappyWan 可用、待批档位、360P\/480P 争议均以本决定为准；不注册、不调用，卡住只上报。/g, '');
  t = t.replace(/^- \*\*首轮档位须先获批\*\*：[^\n]*/gm, NEW_DEFAULT_480P_LINE);
  t = t.replace(/^[ \t]*出图与视频能力现状（2026-12-22 更新，必须如实告知）：[^\n]*/gm, NEW_DC14_CAPABILITY_LINE);
  t = t.replace(
    /^- 创始人要默认 360P；[^\n]*/gm,
    '- **默认档位（创始人 2026-12-26 决定）**：默认 480P；需要高清时按创始人指示选 720P 或 1080P；接口没有 360P，不得传不存在的档位。首轮低清不能当定稿；工具在册和预设值不等于开工批准。',
  );
  t = t.replace(
    /经创始人批准的档位（批哪档传哪档；未批不调）/g,
    '默认 480P（需要高清时按创始人指示选 720P/1080P，不得传不存在的 360P）',
  );
  t = t.replace(
    /仅 RQ-20261227-07 特定批准 480P\/5s 试点，其他档位\/单仍逐次获批。/g,
    '默认 480P（创始人 2026-12-26 决定）；需要高清时按创始人指示选 720P/1080P，不得传不存在的 360P。',
  );
  // 3) old shared skill library lines & references
  t = t.replace(/^[ \t]*- 技能库 `org\/skills\/`[^\n]*/gm, NEW_SKILL_LIB_LINE);
  t = t.replace(/^[ \t]*可用技能（真实在库）：[^\n]*/gm, NEW_SKILL_AVAIL_LINE);
  t = t.replace(/`?happywan-director`?/g, '《HappyWan 制作约束》');
  for (const [from, to] of ARCHIVED_TOKENS) t = t.split(from).join(to);
  t = t.replace(/org\/skills\/?/g, '旧共享技能库（已归档）/');
  t = t.replace(/org\/knowledge\//g, '旧知识库（已归档）/');
  // 4) local tool command names -> Chinese action names (rows themselves are removed in the tree pass)
  t = t.replace(/`corps_([a-z_]+)`/g, (m, k) => (CORPS_NAMES['corps_' + k] ? '「' + CORPS_NAMES['corps_' + k] + '」' : m));
  t = t.replace(/\bcorps_[a-z_]+\b/g, (m) => CORPS_NAMES[m] || m);
  return t;
}

function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object') {
    const o = {};
    for (const k of Object.keys(value)) o[k] = mapStrings(value[k], fn);
    return o;
  }
  return value;
}

function migrationNote(m) {
  return [
    '【ArmyWan-OS v5 Phase 0 迁移注（2026-01-01）】',
    `- 本预设由旧版军团预设（git ${LEGACY_COMMIT}）重建：旧机器上的私有路径已改为 E:/ArmyWan；旧本地派工/复核工具行已移除，旧命令名改为中文动作名（派工/结单/复核等），由 DSH 原生工具与管家编排承接，专业派工插件 Phase 1 再补。`,
    '- 旧共享技能库目录与旧知识库目录已随 v5 归档、不再存在，文中相关引用仅作历史纪律说明；本岗位实际挂载技能以本预设 skill-filesystem.customSkillDirs 为准（见 E:/ArmyWan/roles/mapping.md）。《HappyWan 制作约束》= 旧视频导演技能规则摘要，原文件已归档。',
    `- 模型绑定（§5.2）：armywan-model-router 在本预设 agent 创建时执行 agent.model.select({provider:'${m.model.provider}', model:'${m.model.model}'})（角色 ${m.role}；provider 均在 live profile 已注册）。`,
    '',
  ].join('\n');
}

async function loadLegacyPresets() {
  const arg = process.argv.find((a) => a.startsWith('--legacy='));
  let src = arg ? arg.slice('--legacy='.length) : process.env.ARMYWAN_LEGACY_PRESETS || 'E:/dsh-workspace/.scratch/v5-presets-work/legacy-presets.mjs';
  let tmp = null;
  if (!fs.existsSync(src)) {
    tmp = path.join(os.tmpdir(), `armywan-legacy-presets-${process.pid}.mjs`);
    const buf = execFileSync('git', ['show', `${LEGACY_COMMIT}:${LEGACY_REL}`], { cwd: REPO, maxBuffer: 64 * 1024 * 1024 });
    fs.writeFileSync(tmp, buf.toString('utf8').replace(/^\uFEFF/, ''), 'utf8');
    src = tmp;
  }
  const mod = await import(pathToFileURL(src).href + `?t=${Date.now()}`);
  const presets = mod.CORPS_PRESETS || mod.default;
  if (!Array.isArray(presets) || presets.length !== 35) throw new Error(`legacy presets must be 35, got ${presets && presets.length}`);
  return presets;
}

async function main() {
  const legacy = await loadLegacyPresets();
  const before = stats(legacy);
  const legacyIds = legacy.map((p) => p.config.id);
  const metaIds = meta.presets.map((p) => p.id);
  if (JSON.stringify(legacyIds) !== JSON.stringify(metaIds)) throw new Error(`meta ids/order != legacy ids/order\n${legacyIds}\n${metaIds}`);

  const removedLocalRows = [];
  const removedBundleDuplicateRows = [];
  const out = [];
  const rebuildRows = [];

  for (const old of legacy) {
    const id = old.config.id;
    const m = metaById.get(id);
    const dirs = skillDirsFor(m);
    // deep clone + text transforms
    let p = mapStrings(old, transformText);
    const plugins = p.config.plugins;
    const idsBefore = plugins.map((r) => r.id || r.name);

    // (a) drop @local rows
    p.config.plugins = plugins.filter((r) => {
      if (typeof r.name === 'string' && r.name.startsWith('@local/')) {
        removedLocalRows.push({ preset: id, row_id: r.id || null, name: r.name });
        return false;
      }
      // (a2) audit D12: drop legacy per-preset jianying MCP rows; the already-installed
      // dsh-jianying-mcp bundle supplies the same mcp-client (serverName=jianying) + skill row globally.
      if (
        (r.name === '@deepseek-ai/dsh-mcp-client' && r.config && r.config.serverName === 'jianying') ||
        (r.name === '@deepseek-ai/dsh-skill-filesystem' && r.config && r.config.providerName === 'jianying-mcp')
      ) {
        removedBundleDuplicateRows.push({ preset: id, row_id: r.id || null, name: r.name });
        return false;
      }
      return true;
    });

    // (b) custom skill-filesystem row -> real per-role dirs, includeDefaultRoots:false
    let customRows = 0;
    for (const r of p.config.plugins) {
      if (r.name === '@deepseek-ai/dsh-skill-filesystem' && r.config && Object.prototype.hasOwnProperty.call(r.config, 'customSkillDirs')) {
        r.config = { includeDefaultRoots: false, customSkillDirs: dirs.slice() };
        customRows += 1;
      }
    }
    if (dirs.length && customRows === 0) {
      p.config.plugins.push({
        id: 'skill-filesystem',
        name: '@deepseek-ai/dsh-skill-filesystem',
        config: { includeDefaultRoots: false, customSkillDirs: dirs.slice() },
      });
      customRows = 1;
    }
    if (customRows > 1) throw new Error(`${id}: multiple custom skill-filesystem rows`);

    // (c) persona migration note
    const persona = p.config.plugins.find((r) => r.id === 'persona' || r.name === '@deepseek-ai/dsh-persona');
    if (persona && persona.config && typeof persona.config.prefix === 'string') {
      persona.config.prefix = migrationNote(m) + persona.config.prefix;
    } else {
      throw new Error(`${id}: persona prefix not found`);
    }

    // (d) append scoped model-router row (symbolic specifier rewritten by build_presets.cjs)
    if (p.config.plugins.some((r) => r.id === ROUTER_ID)) throw new Error(`${id}: router row already present`);
    p.config.plugins.push({
      id: ROUTER_ID,
      name: ROUTER_SENTINEL,
      config: { role: m.role, provider: m.model.provider, model: m.model.model },
    });

    out.push(p);
    rebuildRows.push({
      id,
      plugins_before: idsBefore.length,
      plugins_after: p.config.plugins.length,
      removed_local_rows: idsBefore.length - p.config.plugins.length + 1 - 1, // rows dropped (router added later, note omitted)
      skill_dirs: dirs,
      skill_filesystem_custom_rows: customRows,
      model: m.model,
      duty: m.duty,
    });
  }

  // fix removed_local_rows precisely (compare id sets)
  rebuildRows.forEach((row, i) => {
    const oldIds = (legacy[i].config.plugins || []).map((r) => r.id || r.name);
    const newIds = out[i].config.plugins.map((r) => r.id || r.name);
    row.removed_local_rows = oldIds.filter((x) => !newIds.includes(x));
  });

  const after = stats(out);

  // hard guards: nothing stale may survive in the source
  const bad = [];
  for (const [k, v] of Object.entries(after.totals)) if (v !== 0) bad.push(`${k}=${v}`);
  if (bad.length) {
    // show context of leftovers for debugging
    for (const p of out) {
      const text = collectStrings(p, []).join('\n');
      for (const [k, re] of Object.entries(DET)) {
        re.lastIndex = 0;
        let mm;
        while ((mm = re.exec(text))) {
          bad.push(`${p.config.id} ${k}: ...${text.slice(Math.max(0, mm.index - 40), mm.index + 60).replace(/\n/g, ' ')}...`);
          if (bad.length > 40) break;
        }
      }
      if (bad.length > 40) break;
    }
    throw new Error('leftover stale patterns after transform:\n' + bad.join('\n'));
  }

  const header = [
    '/**',
    ' * ArmyWan-OS v5 — Phase 0 rebuilt preset SOURCE (35 presets).',
    ' *',
    ' * Rebuilt from: git ' + LEGACY_COMMIT + ':' + LEGACY_REL,
    ' * Rebuilt by:   integrations/dsh-armywan-v5/scripts/rebuild_legacy_presets.cjs',
    ' * Mapping:      integrations/dsh-armywan-v5/meta/preset-meta.json (built from docs/v5/audit.json + roles/roles.yaml)',
    ' *',
    ' * This file is the SOURCE of truth. Do NOT hand-edit the generated cordis.patch.yml —',
    ' * run `node scripts/build_meta.cjs && node scripts/rebuild_legacy_presets.cjs && node scripts/build_presets.cjs`',
    ' * from integrations/dsh-armywan-v5. See docs/v5/phase0.md.',
    ' *',
    ' * Per-preset model binding (§5.2) is the `armywan-model-router` row in each preset\'s plugins.',
    ' * Legacy per-preset jianying MCP rows were dropped: the installed dsh-jianying-mcp bundle owns that MCP (audit D12).',
    ' * Its name is the symbolic sentinel `armywan:model-router`; build_presets.cjs rewrites it to an',
    ' * absolute file URL (preset child plugins resolve from the registry base, not the bundle dir).',
    ' */',
    '',
    `export const ARMYWAN_ROUTER_SENTINEL = ${JSON.stringify(ROUTER_SENTINEL)};`,
    `export const ARMYWAN_ROUTER_ID = ${JSON.stringify(ROUTER_ID)};`,
    `export const ARMYWAN_PROVENANCE = ${JSON.stringify({ legacy_commit: LEGACY_COMMIT, legacy_path: LEGACY_REL, presets: 35, rebuilt_at: '2026-01-01' })};`,
    '',
    'export const ARMYWAN_PRESETS = ' + JSON.stringify(out, null, 2) + ';',
    '',
    'export default ARMYWAN_PRESETS;',
    '',
  ].join('\n');

  const outFile = path.join(PKG, 'presets.js');
  fs.writeFileSync(outFile, header, 'utf8');
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const report = {
    schema: 'armywan.v5.phase0.presets-rebuild.v1',
    status: 'ok',
    generated_at: new Date().toISOString(),
    legacy: { commit: LEGACY_COMMIT, path: LEGACY_REL, presets: legacy.length, presets_sha256: require('node:crypto').createHash('sha256').update(JSON.stringify(legacy)).digest('hex') },
    output: { file: 'integrations/dsh-armywan-v5/presets.js', bytes: fs.statSync(outFile).size, presets: out.length, sha256: require('node:crypto').createHash('sha256').update(fs.readFileSync(outFile)).digest('hex') },
    before: before.totals,
    after: after.totals,
    removed_local_rows: removedLocalRows,
    removed_bundle_duplicate_rows: removedBundleDuplicateRows,
    transforms: {
      stale_roots: 'E:/<旧军团根>\\ArmyWan / E:\\移动云盘\\交付物 / <CORPS_HOME> -> E:/ArmyWan (deliverables/...)',
      qwen: 'founder 2026-12-26 decision: default 480P; 720P/1080P on founder instruction; no 360P tier; removed all stop-order/trial-order sentences',
      local_rows: 'removed @local/dsh-digital-corps rows (corps-dispatch, corps-review, corps-pxf); corps_* prose -> Chinese action names',
      bundle_duplicate_rows: 'removed legacy per-preset jianying mcp-client + jianying skill rows (5+5); reuse installed dsh-jianying-mcp bundle (audit D12)',
      skills: 'old org/skills + org/knowledge refs -> archived labels; per-role customSkillDirs from meta; includeDefaultRoots:false',
      model_router: 'append armywan-model-router row; config {role, provider, model}; name sentinel armywan:model-router',
    },
    per_preset: rebuildRows,
    presets: out.map((p, i) => ({
      id: p.config.id,
      plugins_before: rebuildRows[i].plugins_before,
      plugins_after: rebuildRows[i].plugins_after,
      removed: rebuildRows[i].removed_local_rows,
      skills: rebuildRows[i].skill_dirs,
      model: rebuildRows[i].model,
      duty: rebuildRows[i].duty,
    })),
  };
  fs.writeFileSync(path.join(EVIDENCE, 'presets-rebuild.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ ok: true, presets: out.length, bytes: report.output.bytes, before: before.totals, after: after.totals, removed_local_rows: removedLocalRows, removed_bundle_duplicate_rows: removedBundleDuplicateRows }));
}

main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
