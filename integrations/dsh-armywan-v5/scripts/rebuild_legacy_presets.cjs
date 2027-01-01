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
const {
  loadRegistry,
  validateRegistry,
  buildRouterPluginConfig,
  findModelMentions,
} = require('./routing-registry.cjs');

const PKG = path.resolve(__dirname, '..');
const REPO = path.resolve(PKG, '..', '..');
const LEGACY_COMMIT = 'e6cb164';
const LEGACY_REL = 'corps-archive/plugins/dsh-digital-corps/presets.js';
const EVIDENCE = path.join(REPO, 'evidence', 'v5', 'phase0');

const ROUTER_SENTINEL = 'armywan:model-router';
const ROUTER_ID = 'armywan-model-router';

const meta = JSON.parse(fs.readFileSync(path.join(PKG, 'meta', 'preset-meta.json'), 'utf8'));
const metaById = new Map(meta.presets.map((p) => [p.id, p]));
const { registry: REGISTRY, sha256: REGISTRY_SHA256 } = loadRegistry();
{
  const v = validateRegistry(REGISTRY);
  if (!v.ok) throw new Error('model-registry.yaml is invalid: ' + v.errors.slice(0, 10).join(' | '));
}

const toPosix = (p) => p.split(path.sep).join('/');
// Skills are mounted from the checkout doing the rebuild (main tree, clean
// clone, CI runner, or the isolated relocation test), never from the path
// where the committed artifacts happened to be generated.
const SKILL_DIRS = {
  director: toPosix(path.join(PKG, 'skills', 'director-pipeline')),
  'shot-library': toPosix(path.join(REPO, 'skills', 'pipelines', 'shot-library')),
  'bri-cover-generate': toPosix(path.join(REPO, 'skills', 'creator-selected', 'bri-cover-generate')),
  'bri-video-srt': toPosix(path.join(REPO, 'skills', 'creator-selected', 'bri-video-srt')),
  'hook-3s-script': toPosix(path.join(REPO, 'skills', 'creator-selected', 'hook-3s-script')),
  'viral-remake': toPosix(path.join(REPO, 'skills', 'creator-selected', 'viral-remake')),
  'bri-chinese-typeset': toPosix(path.join(REPO, 'skills', 'creator-selected', 'bri-chinese-typeset')),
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

// ---- prompt hygiene: no concrete model / vendor names in prompt text ------
// Model names live only in configuration fields (armywan-model-router row,
// meta/preset-meta.json, roster.json). The legacy prompt text also contained
// media-model names ("HappyWan", "Qwen 图像生成", "wan2.7-image-pro") in tool
// instructions; they are rewritten to role words so the generated prompt is
// model-agnostic. Legacy skill title 《HappyWan 制作约束》 is archived, so its
// neutral title 《视频制作约束》 is used.
function scrubPromptModels(s) {
  let t = String(s == null ? '' : s);
  t = t.replace(/《HappyWan 制作约束》/g, '《视频制作约束》');
  t = t.replace(/HappyWan 制作约束/g, '视频制作约束');
  t = t.replace(
    /qwen_video_generate（HappyWan happywan 视频生成，可带参考图\/视频\/音频）/g,
    'qwen_video_generate（视频生成，可带参考图/视频/音频）',
  );
  t = t.replace(/qwen_image_generate（默认 wan2\.7-image-pro）/g, 'qwen_image_generate（默认媒体模型）');
  t = t.replace(/qwen_video_generate（默认 HappyWan happywan；/g, 'qwen_video_generate（默认视频模型；');
  t = t.replace(
    /用 `qwen_video_generate` 时模型 `happywan` \+ 默认 480P/g,
    '用 `qwen_video_generate` 时使用工具默认视频模型 + 默认 480P',
  );
  t = t.replace(/Happy Wan/g, '视频模型');
  t = t.replace(/HappyWan/g, '视频模型');
  t = t.replace(/Happywan/g, '视频模型');
  t = t.replace(/happywan/g, '视频模型');
  t = t.replace(/\s*视频模型\s*/g, '视频模型');
  t = t.replace(/Qwen 图像生成/g, '图像生成');
  t = t.replace(/Wan ?2\.7|wan2\.7/gi, '媒体模型');
  t = t.replace(/Qwen/g, '通义');
  t = t.replace(/DeepSeek|Deepseek|deepseek/g, '深度求索');
  t = t.replace(/GLM/g, '智谱');
  return t;
}

/** Fields treated as prompt text: preset description + persona prefix (and any prompt-ish config string). */
function promptTexts(p) {
  const out = [];
  if (p && p.config && typeof p.config.description === 'string') out.push(p.config.description);
  for (const r of (p && p.config && p.config.plugins) || []) {
    if (r && r.config && typeof r.config.prefix === 'string') out.push(r.config.prefix);
  }
  return out;
}
function countPromptModelMentions(presets) {
  let total = 0;
  const perPreset = {};
  for (const p of presets) {
    let n = 0;
    for (const text of promptTexts(p)) n += findModelMentions(text, REGISTRY).reduce((a, x) => a + x.count, 0);
    perPreset[p.config.id] = n;
    total += n;
  }
  return { total, perPreset };
}

/**
 * One authoritative routing declaration per preset prompt. Tier definitions,
 * escalation signals, the budget gate and the cross-billing approval rule are
 * all rendered from model-registry.yaml; no concrete model name is written
 * here. Actual provider/model choice is the armywan-model-router config row.
 */
function routingDeclaration(m) {
  const r = m.routing || {};
  const tiers = REGISTRY.tiers || {};
  const budget = REGISTRY.budgets || {};
  const tierOrder = ['cheap', 'strong', 'vision', 'deterministic', 'media_image', 'media_video', 'media_speech'];
  const tierDefs = tierOrder
    .filter((k) => tiers[k])
    .map((k) => `${k}（${tiers[k].purpose || tiers[k].label || k}）`)
    .join('；');
  const tgt = r.escalate_to ? (REGISTRY.routing_segments || []).find((s) => s.id === r.escalate_to) : null;
  const signals = (r.escalate_on || []).length ? r.escalate_on.join('、') : '无';
  const target = tgt ? `${r.escalate_to}（${tgt.tier} 层）` : '无（失败即停，报创始人）';
  const cap = (v, enabled) => (enabled ? String(v) : `未启用（现值 ${v}）`);
  const defaultLine = r.deterministic
    ? `\`${r.segment}\`（deterministic 层：只跑确定性程序复核，不调用模型）`
    : `\`${r.segment}\`（${r.tier} 层）`;
  const fallbackLine = r.allow_fallback
    ? '同层备用链由 router 按注册表执行（只允许同层换 provider；跨计费边界仍须批准）。'
    : '本段无自动备用链；升级目标之外失败即停，报创始人。';
  return [
    '【v5 路由声明（唯一权威；由 model-registry.yaml 生成；提示词不写具体模型名，实际 provider/model 以本预设 armywan-model-router 行的配置为准）】',
    `- 层级定义：${tierDefs}。`,
    `- 本预设默认段：${defaultLine}；升级信号：${signals}；升级目标：${target}；同一任务段最多自动升级 ${r.max_escalations} 次，仍不达标就停下报创始人，不得无限升级烧配额。`,
    `- 备用与停止：${fallbackLine}`,
    `- 预算门：allow_paid=${budget.allow_paid === true}；per_task_cap=${cap(budget.per_task_cap, budget.per_task_cap_enabled === true)}；per_generation_cap=${cap(budget.per_generation_cap, budget.per_generation_cap_enabled === true)}；强档配额预警线 ${budget.strong_quota_warning_percent}%；未知计费按付费处理，超限冻结待创始人批准。付费或计费未确认的调用（含媒体档）一律先报创始人逐次批准，禁止先调后补；跨计费边界（订阅配额↔按次付费、换 provider/账号/密钥）同样须逐次批准。`,
    '- 换模型只改注册表并重建预设，不要在本提示词里写模型名或硬编码模型绑定。',
  ].join('\n');
}

function tierOrigin(m) {
  const r = m.routing || {};
  const t = (REGISTRY.tiers || {})[r.tier] || {};
  const tgt = r.escalate_to ? (REGISTRY.routing_segments || []).find((s) => s.id === r.escalate_to) : null;
  let s = `｜v5 路由（tier 源：model-registry tiers）：默认段 \`${r.segment}\`，tier=${r.tier}（${t.label || r.tier}）`;
  if (r.deterministic) s += '，程序复核不调用模型';
  if (tgt) s += `；升级 \`${r.escalate_to}\`（tier=${tgt.tier}），最多 ${r.max_escalations} 次，信号 ${(r.escalate_on || []).join('/') || '无'}`;
  else s += '；无自动升级目标';
  s += '；预算门未开（付费/未确认计费需创始人逐次批准）';
  return s;
}

function migrationNote(m) {
  return [
    '【ArmyWan-OS v5 Phase 0 迁移注（2026-01-01）】',
    `- 本预设由旧版军团预设（git ${LEGACY_COMMIT}）重建：旧机器上的私有路径已改为 E:/ArmyWan；旧本地派工/复核工具行已移除，旧命令名改为中文动作名（派工/结单/复核等），由 DSH 原生工具与管家编排承接，专业派工插件 Phase 1 再补。`,
    '- 旧共享技能库目录与旧知识库目录已随 v5 归档、不再存在，文中相关引用仅作历史纪律说明；本岗位实际挂载技能以本预设 skill-filesystem.customSkillDirs 为准（见 E:/ArmyWan/roles/mapping.md）。旧视频导演技能规则摘要（原文件已归档）。',
    '',
    routingDeclaration(m),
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
  const beforePromptMentions = countPromptModelMentions(legacy);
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
    // (0) prompt hygiene: no concrete model/vendor names in prompt text
    if (typeof p.config.description === 'string') p.config.description = scrubPromptModels(p.config.description);
    for (const r of p.config.plugins || []) {
      if (r && r.config && typeof r.config.prefix === 'string') r.config.prefix = scrubPromptModels(r.config.prefix);
    }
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
    // description states the tier origin so operators can see where routing comes from
    p.config.description = `${p.config.description || ''}${tierOrigin(m)}`;

    // (d) append scoped model-router row (symbolic specifier rewritten by build_presets.cjs)
    if (p.config.plugins.some((r) => r.id === ROUTER_ID)) throw new Error(`${id}: router row already present`);
    p.config.plugins.push({
      id: ROUTER_ID,
      name: ROUTER_SENTINEL,
      config: buildRouterPluginConfig(m),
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
      routing: {
        segment: m.routing.segment,
        tier: m.routing.tier,
        deterministic: m.routing.deterministic === true,
        primary: m.routing.primary,
        fallback: m.routing.fallback,
        escalate_to: m.routing.escalate_to,
      },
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
  const afterPromptMentions = countPromptModelMentions(out);
  if (afterPromptMentions.total !== 0) {
    const offenders = Object.entries(afterPromptMentions.perPreset).filter(([, n]) => n > 0).map(([id, n]) => `${id}=${n}`);
    throw new Error('model names remain in prompt text after scrub: ' + offenders.join(', '));
  }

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
    generated_at: REGISTRY.generated_at || null,
    legacy: { commit: LEGACY_COMMIT, path: LEGACY_REL, presets: legacy.length, presets_sha256: require('node:crypto').createHash('sha256').update(JSON.stringify(legacy)).digest('hex') },
    output: { file: 'integrations/dsh-armywan-v5/presets.js', bytes: fs.statSync(outFile).size, presets: out.length, sha256: require('node:crypto').createHash('sha256').update(fs.readFileSync(outFile)).digest('hex') },
    before: before.totals,
    after: after.totals,
    prompt_hygiene: {
      fields: ['config.description', 'config.plugins[].config.prefix'],
      model_mentions_before: beforePromptMentions.total,
      model_mentions_after: afterPromptMentions.total,
      before_per_preset: beforePromptMentions.perPreset,
      after_per_preset: afterPromptMentions.perPreset,
      scrub_rules:
        'HappyWan/happywan -> 视频模型, Qwen 图像生成 -> 图像生成, Qwen -> 通义, wan2.7-image-pro -> 媒体模型, DeepSeek/deepseek -> 深度求索, GLM -> 智谱; legacy 《HappyWan 制作约束》 -> 《视频制作约束》; removed the old duplicated "模型绑定（§5.2）..." paragraph',
    },
    registry: { path: 'integrations/dsh-settings/model-registry.yaml', sha256: REGISTRY_SHA256 },
    removed_local_rows: removedLocalRows,
    removed_bundle_duplicate_rows: removedBundleDuplicateRows,
    transforms: {
      stale_roots: 'E:/<旧军团根>\\ArmyWan / E:\\移动云盘\\交付物 / <CORPS_HOME> -> E:/ArmyWan (deliverables/...)',
      qwen: 'founder 2026-12-26 decision: default 480P; 720P/1080P on founder instruction; no 360P tier; removed all stop-order/trial-order sentences',
      local_rows: 'removed @local/dsh-digital-corps rows (corps-dispatch, corps-review, corps-pxf); corps_* prose -> Chinese action names',
      bundle_duplicate_rows: 'removed legacy per-preset jianying mcp-client + jianying skill rows (5+5); reuse installed dsh-jianying-mcp bundle (audit D12)',
      skills: 'old org/skills + org/knowledge refs -> archived labels; per-role customSkillDirs from meta; includeDefaultRoots:false',
      model_router:
        'append one armywan-model-router row; config rendered from registry (role, provider, model, segment, tier, primary, fallback, escalate chain, segments); name sentinel armywan:model-router; prompt text contains one authoritative routing declaration and no model names',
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
