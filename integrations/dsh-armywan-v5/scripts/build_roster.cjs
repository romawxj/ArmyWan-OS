#!/usr/bin/env node
'use strict';
/**
 * ArmyWan v5 Phase 0 roster + mapping generator.
 *
 *   meta/preset-meta.json + presets.js + roles/roles.yaml
 *        -> integrations/dsh-armywan-v5/roster.json   (consumed by apps/portal/v5-model.mjs:presetsFromRoster)
 *        -> roles/mapping.md                          (35 rows: §5.3 mapping table)
 *
 * Run: node integrations/dsh-armywan-v5/scripts/build_roster.cjs
 * Check (freshness, no write): node integrations/dsh-armywan-v5/scripts/build_roster.cjs --check
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const YAML = require('yaml');

const PKG_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..');
const META_PATH = path.join(PKG_DIR, 'meta', 'preset-meta.json');
const PRESETS_PATH = path.join(PKG_DIR, 'presets.js');
const ROLES_PATH = path.join(REPO_ROOT, 'roles', 'roles.yaml');
const RUNTIME_SMOKE_PATH = path.join(REPO_ROOT, 'evidence', 'v5', 'phase0', 'runtime-smoke.json');
const ROSTER_PATH = path.join(PKG_DIR, 'roster.json');
const MAPPING_PATH = path.join(REPO_ROOT, 'roles', 'mapping.md');
const REPORT_PATH = path.join(PKG_DIR, 'meta', 'roster-build-report.json');
const SKILLS_BY_ID = null;
const REGISTRY_REL = 'integrations/dsh-settings/model-registry.yaml';

function mountDirFor(skill) {
  if (skill === 'skills/pipelines/director') return path.join(PKG_DIR, 'skills', 'director-pipeline');
  return path.join(REPO_ROOT, ...skill.split('/'));
}
const toPosix = (p) => p.replace(/\\/g, '/');

// See build_presets.cjs: skill_mounts in roster.json and mapping.md are
// absolute for the DSH skill loader.  --check accepts a clean clone as a pure
// relocation, comparing after replacing the recorded and current repo roots.
function originRepoRoot() {
  try {
    const build = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'meta', 'preset-build-report.json'), 'utf8'));
    const target = toPosix(build?.bundle?.plugin_manager_install_target || '');
    if (target.endsWith('/integrations/dsh-armywan-v5')) {
      return target.slice(0, -'/integrations/dsh-armywan-v5'.length);
    }
  } catch { /* fall through */ }
  return toPosix(REPO_ROOT);
}

function normalizeRelocation(text) {
  const roots = [...new Set([toPosix(REPO_ROOT), originRepoRoot()])]
    .sort((a, b) => b.length - a.length);
  let out = text;
  for (const root of roots) out = out.split(root).join('<REPO>');
  return out;
}

// roster.json stores absolute skill_mounts, so a clean clone at a different
// directory is a legitimate relocation rather than a stale roster.  Compare
// parsed string leaves after normalising both recorded roots; mapping.md can
// be compared as text because it is written with forward slashes.
function normalizeRelocationValue(value) {
  if (typeof value === 'string') return normalizeRelocation(value);
  if (Array.isArray(value)) return value.map(normalizeRelocationValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalizeRelocationValue(v)]));
  }
  return value;
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
  // Routing policy/tiers/budgets come from the registry itself so the portal
  // never has to re-parse YAML and can never drift from the generated roster.
  const registryDoc = YAML.parse(fs.readFileSync(path.join(REPO_ROOT, REGISTRY_REL), 'utf8'));
  const rolesDoc = YAML.parse(fs.readFileSync(ROLES_PATH, 'utf8'));
  const roles = new Map((rolesDoc.roles || []).map((r) => [r.id, r]));
  // Phase 0 headless SDK smoke: one passed one-turn session per preset. This verifies
  // session mount + model selection + available-skills catalog; it is NOT a deliverable
  // quality assessment, so dispatch_ready stays false even when model_runtime_verified=true.
  let runtimeSmoke = null;
  const smokeById = new Map();
  if (fs.existsSync(RUNTIME_SMOKE_PATH)) {
    runtimeSmoke = JSON.parse(fs.readFileSync(RUNTIME_SMOKE_PATH, 'utf8'));
    for (const s of runtimeSmoke.rows || []) if (s.result === 'PASS') smokeById.set(s.id, s);
  }
  const legacyMod = await import(pathToFileURL(PRESETS_PATH).href + '?roster=' + Date.now());
  const legacy = legacyMod.ARMYWAN_PRESETS;
  if (legacy.length !== 35 || meta.presets.length !== 35) throw new Error('expected 35 presets');

  // Names/defaults come from the rebuilt source; meta is kept in the same order.
  const legacyById = new Map(legacy.map((p) => [p.config.id, p]));

  const modelCounts = {};
  const rows = [];
  for (let i = 0; i < meta.presets.length; i++) {
    const m = meta.presets[i];
    const p = legacyById.get(m.id);
    if (!p) throw new Error('legacy preset missing: ' + m.id);
    const role = roles.get(m.role);
    if (!role) throw new Error(`role ${m.role} for ${m.id} not in roles.yaml`);
    const allowed = new Set(role.allowed_pools || []);
    const badPools = (m.worker_pool || []).filter((w) => !allowed.has(w));
    if (badPools.length) throw new Error(`${m.id}: worker pools ${badPools.join(',')} not allowed for role ${m.role}`);
    if (!fs.existsSync(path.join(REPO_ROOT, m.profile))) throw new Error(`${m.id}: profile missing ${m.profile}`);

    const mounts = Array.from(new Set((m.skills || []).map((s) => toPosix(mountDirFor(s)))));
    for (const d of mounts) {
      if (!fs.existsSync(path.join(d, 'SKILL.md'))) throw new Error(`${m.id}: mounted skill dir missing SKILL.md: ${d}`);
    }
    // audit D12: presets must NOT carry the legacy jianying mcp-client/skill rows; the
    // installed dsh-jianying-mcp bundle owns them globally. mcp=jianying means bundle-available.
    if ((p.config.plugins || []).some((r) => r.name === '@deepseek-ai/dsh-mcp-client')) {
      throw new Error(`${m.id}: duplicate mcp-client row still present (audit D12)`);
    }
    if ((p.config.plugins || []).some((r) => r.name === '@deepseek-ai/dsh-skill-filesystem' && r.config && r.config.providerName === 'jianying-mcp')) {
      throw new Error(`${m.id}: duplicate jianying skill row still present (audit D12)`);
    }
    const routing = m.routing || {};
    const deterministic = routing.deterministic === true;
    const modelKey = deterministic ? 'deterministic/no-model' : `${m.model.provider}/${m.model.model}`;
    modelCounts[modelKey] = (modelCounts[modelKey] || 0) + 1;
    const smoke = smokeById.get(m.id);
    const expectedSkillNames = mounts.map((d) => path.basename(d)).sort();
    // Deterministic presets run program checks and call no model: an old
    // smoke row that selected a model before Phase 0 routing cannot mark them
    // as model-runtime-verified.
    const smokeValid = !deterministic && !!smoke &&
      smoke.selected_model === modelKey &&
      JSON.stringify((smoke.expected_skills || []).slice().sort()) === JSON.stringify(expectedSkillNames) &&
      JSON.stringify((smoke.actual_custom_skills || []).slice().sort()) === JSON.stringify(expectedSkillNames);

    rows.push({
      index: i,
      id: m.id,
      preset_id: 'preset-' + m.id,
      name: m.legacy_name,
      group: m.group,
      board: m.board,
      duty: m.duty,
      role: m.role,
      profile: m.profile,
      profile_id: m.profile_id || m.role,
      worker_pool: m.worker_pool,
      model: m.model,
      routing: {
        // `segment_id` is the portal-facing canonical key; `segment` is kept as
        // an alias for older consumers and the mapping renderer.
        segment_id: routing.segment,
        segment: routing.segment,
        role: routing.role,
        tier: routing.tier,
        deterministic,
        primary: routing.primary ?? null,
        fallback: routing.fallback || [],
        fallback_bindings: routing.fallback_bindings || [],
        allow_fallback: routing.allow_fallback === true,
        escalate_on: routing.escalate_on || [],
        escalate_to: routing.escalate_to ?? null,
        max_escalations: routing.max_escalations ?? 0,
        dispatchable: routing.dispatchable === true,
        segments: routing.segments || [],
      },
      skills: m.skills || [],
      skill_names: m.skill_names || [],
      skill_mounts: mounts,
      mcp: m.mcp || [],
      mcp_source: (m.mcp || []).length ? 'bundle:dsh-jianying-mcp (installed global rows serverName=jianying; duplicate preset rows removed per audit D12)' : null,
      mcp_planned: m.mcp_planned || [],
      // §5.2: model_runtime_verified is true only with a passed headless smoke row.
      // dispatch_ready remains false: a one-turn awareness smoke does not prove the
      // role can deliver real work, and T1/T2/T3 founder signatures are still pending.
      model_runtime_verified: smokeValid,
      model_runtime_verification: deterministic ? 'NOT_APPLICABLE_DETERMINISTIC' : (smokeValid ? 'SMOKE_PASSED' : 'NOT_VERIFIED'),
      dispatch_ready: false,
      model_source: m.model_source,
      role_filled_from_audit_blank: !!m.role_filled_from_audit_blank,
      profile_filled_from_audit_blank: !!m.profile_filled_from_audit_blank,
    });
  }

  // Same literal order as apps/portal/v5-model.mjs DEFAULT_ON_DUTY (§4.4).
  const PORTAL_ON_DUTY = ['ai-steward', 'dc-02', 'dc-04', 'dc-12', 'dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04', 'dc-01-01'];
  const onDutySet = new Set(rows.filter((r) => r.duty === 'on-duty').map((r) => r.id));
  const onDuty = [
    ...PORTAL_ON_DUTY.filter((id) => onDutySet.has(id)),
    ...[...onDutySet].filter((id) => !PORTAL_ON_DUTY.includes(id)),
  ];
  if (onDuty.length !== onDutySet.size) throw new Error('on-duty ordering lost ids');
  const sleeping = rows.filter((r) => r.duty !== 'on-duty').map((r) => r.id);
  const distinctMounts = [...new Set(rows.flatMap((r) => r.skill_mounts))].sort();

  const roster = {
    schema: 'armywan.v5-preset-roster.v1',
    generated_by: 'integrations/dsh-armywan-v5/scripts/build_roster.cjs',
    // Deterministic build stamp: the roster is a pure function of the registry
    // and evidence inputs, so re-running the generator must not churn bytes.
    generated_at: registryDoc.generated_at || null,
    preset_count: rows.length,
    source: {
      presets: 'integrations/dsh-armywan-v5/presets.js',
      meta: 'integrations/dsh-armywan-v5/meta/preset-meta.json',
      audit: 'docs/v5/audit.json',
      legacy_commit: 'e6cb164',
      legacy_path: 'corps-archive/plugins/dsh-digital-corps/presets.js',
    },
    provider: meta.provider ?? null,
    on_duty: onDuty,
    sleeping,
    counts: {
      total: rows.length,
      on_duty: onDuty.length,
      sleeping: sleeping.length,
      model_runtime_verified: rows.filter((r) => r.model_runtime_verified).length,
      deterministic_presets: rows.filter((r) => r.routing.deterministic).length,
      dispatch_ready: rows.filter((r) => r.dispatch_ready).length,
    },
    model_counts: modelCounts,
    model_policy: meta.model_policy,
    routing_registry: meta.routing_registry,
    tiers: registryDoc.tiers || meta.tiers || {},
    routing_policy: registryDoc.routing_policy || {},
    budgets: registryDoc.budgets || {},
    role_fill_decision: meta.role_fill_decision,
    profile_fill_decision: meta.profile_fill_decision,
    // Flat lists the portal can show without walking rows.
    skills_mounted: distinctMounts,
    skill_mounts_by_preset: Object.fromEntries(rows.filter((r) => r.skill_mounts.length).map((r) => [r.id, r.skill_mounts])),
    mcp_actual: Object.fromEntries(rows.filter((r) => r.mcp.length).map((r) => [r.id, r.mcp])),
    mcp_source: 'jianying is supplied by the already-installed dsh-jianying-mcp bundle (global mcp-client serverName=jianying). Per audit D12 the 5 dc-16-family presets no longer duplicate that row; they inherit the bundle MCP. mcp_actual lists the presets expected to use it.',
    mcp_planned: Object.fromEntries(rows.filter((r) => r.mcp_planned.length).map((r) => [r.id, r.mcp_planned])),
    verification: {
      static: 'tests/v5-presets.test.mjs (node --test)',
      live: 'evidence/v5/phase0/live-mount.json + evidence/v5/phase0/runtime-smoke.json',
      runtime_smoke: 'Historical Phase 0 smoke: 35/35 passed under the old fixed binding (one-turn awareness; no tools, no deliverable). After registry v3 routing, dc-12 defaults to deterministic qa_program_review and is NOT_APPLICABLE_DETERMINISTIC, so model_runtime_verified is 34/35. NOT a desktop restart and NOT MCP handshake verification.',
      note: 'model_runtime_verified=true for 34/35 after applying registry v3 routing to the old smoke evidence (dc-12 is deterministic and calls no model); dispatch_ready=false for all 35 because deliverable quality is not proven by this smoke and T1/T2/T3 founder signatures remain pending. See docs/v5/phase0.md §6/§9 and docs/v5/model-routing-report.md.',
    },
    rows,
  };

  // ---- roles/mapping.md (35 rows) ----------------------------------------
  const md = [];
  md.push('# ArmyWan-OS v5 — 预设 ↔ 角色 / 档案 / 模型 / worker 池 / 技能 MCP ↔ 在岗映射');
  md.push('');
  md.push('> 由 `integrations/dsh-armywan-v5/scripts/build_roster.cjs` 从 `meta/preset-meta.json`、`presets.js`、`roles/roles.yaml` 生成；**不要手改**，改源头后重跑构建。');
  md.push('> 生成器：`integrations/dsh-armywan-v5/scripts/build_roster.cjs`；机器可读版本：`integrations/dsh-armywan-v5/roster.json`。');
  md.push('> 仓库根：`' + toPosix(REPO_ROOT) + '`（下表路径均相对仓库根；bundle 根为 `' + toPosix(PKG_DIR) + '`）。');
  md.push('');
  md.push('## 口径');
  md.push('');
  md.push('- **35 行完整**：35 个预设全部列出，顺序沿用旧源 `presets.js`（git e6cb164）的 `order`。');
  md.push('- **仓库角色**：`roles/roles.yaml` 的 8 个角色之一（steward / researcher / analyst / copywriter / reviewer / producer / auditor / publisher）。**profiles 档案**：`roles/profiles/*.md`（7 份；auditor 共用 `qa.md` 档案见下）。');
  md.push('- **默认段与模型绑定**：由 `integrations/dsh-settings/model-registry.yaml` 生成（tiers 定义、默认段、升级链、备用 allowed_models、预算门）。每个预设在 `cordis.patch.yml` 末尾都有 `armywan-model-router` 行，config 含 `{segment, tier, primary, fallback, escalate_on, escalate_to, max_escalations, segments, ...}`，在 `agent/created` 时按段选择模型；`presets.js` 同位置是占位行（name 由 bundle 构建替换为绝对 file URL）。旧 smoke 的默认主模型保持：`glm-5.3`（管家默认 `steward_planning` strong 段；管家另有非默认 `steward_triage` cheap 段；DC-16-01 `director_storyboard_plan` strong 段）、`qwen3.8-flash`（DC-13/14/15/17、DC-16-02 的 `vision_review` 段）、其余 `deepseek-v4.1-flash-1214`；**`dc-12` 默认段 `qa_program_review` 是 deterministic，只跑程序复核、不调用模型**（升级 `qa_semantic_review` 才走强档）。所有模型 `binding_status: UNVALIDATED`，正式路由尚不可派发（`dispatch_ready=false`）。');
  md.push('- **worker 池**：该角色在 `roles/roles.yaml` 的 `allowed_pools`（本表每行只列该岗位使用的池；steward 列出全部 7 个池）。');
  md.push('- **已挂载技能**：`cordis.patch.yml` 的 `skill-filesystem.customSkillDirs` 与 `roster.json.skill_mounts` 完全一致（`includeDefaultRoots: false`）。`director` 通过 bundle 桥接技能 `integrations/dsh-armywan-v5/skills/director-pipeline/SKILL.md` 挂载，正文指向仓库真实七阶段文档 `' + toPosix(REPO_ROOT) + '/skills/pipelines/director/{research,proposal,script,scene_plan,assets,compose,qa}.md`。');
  md.push('- **已挂载 MCP**：`jianying` 由已安装的 `dsh-jianying-mcp` bundle 全局提供（mcp-client `serverName=jianying` + jianying skill 行）；按审计 D12，5 个 dc-16 家族预设**不再重复**携带旧 `mcp-client`/jianying skill 行，直接复用 bundle。“计划未挂”列是 §6/审计里计划但 Phase 0 **尚未实现**的 server（`openfilm` / `codebase-memory` / `agent-reach`），不承诺可用。');
  md.push('- **在岗/休眠**：`on-duty` 10 个（§4.4 字面清单 + portal `DEFAULT_ON_DUTY`）：`' + onDuty.join('`, `') + '`；其余 ' + sleeping.length + ' 个 `sleeping`。休眠预设可手动选用，但不随默认在岗清单出勤。');
  md.push('- **模型真实调用（历史 smoke 证据，口径已更新）**：旧 Phase 0 冒烟在旧绑定下 35/35 通过（预设挂载 / `model/selection` 与绑定一致 / `<available_skills>` 目录与挂载一致），证据见 `evidence/v5/phase0/runtime-smoke.json` 与 `records/`。改为 Phase 0 路由后，`dc-12` 默认段为 deterministic（不调用模型），故 `model_runtime_verified=true` 为 **34/35**，`dc-12` 记 `NOT_APPLICABLE_DETERMINISTIC`；其余 34 个旧默认主模型未变。**`dispatch_ready=false`（35/35）**：旧 smoke 仅是挂载与路由冒烟（未调用工具、未产出可验收工作物），不等于“能干活”，且三单创始人签字仍 PENDING；桌面重启、MCP 握手、媒体生成仍未验证。');
  md.push('- **审计空缺的补齐决定**：`digital-worker`、`dc-01`（合同角色+档案均空）→ `analyst` / `researcher`；`dc-05`、`dc-08`（档案空）→ `screenwriter`；`dc-09`、`dc-10`、`dc-10-01..03`（合同角色空）→ `analyst` / `engineer`。其余沿用审计 `contractRole` / `repoProfile`。详见 `docs/v5/phase0.md`。');
  md.push('- **overlay 口径**：`dc-01-01`（PXF 体验评审）的合同角色按 `auditor`，档案共用 `roles/profiles/qa.md`（`profile_id: qa`）；`dc-16-04`/`dc-12` 同理。');
  md.push('');
  md.push('## 35 行映射表');
  md.push('');
  md.push('| # | 预设 ID | 名称 | 在岗/休眠 | 仓库角色 | profile 档案 | 默认段（tier）· 绑定模型 | worker 池 | 已挂载技能 | 已挂载 MCP | 计划未挂 MCP |');
  md.push('|---:|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const skillCell = r.skill_names.length
      ? r.skill_names.map((n) => {
          const s = r.skills.find((x) => x.endsWith('/' + n)) || '';
          return s === 'skills/pipelines/director' ? `\`${n}\`（bundle 桥接 → skills/pipelines/director/*.md）` : `\`${n}\`（${s}）`;
        }).join('<br>')
      : '—';
    const mcpCell = r.mcp.length ? r.mcp.map((x) => '`' + x + '`').join('<br>') : '—';
    const planCell = r.mcp_planned.length ? r.mcp_planned.map((x) => '`' + x + '`（未挂）').join('<br>') : '—';
    const modelCell = r.routing.deterministic
      ? `\`${r.routing.segment}\`（deterministic · 不调用模型）`
      : `\`${r.routing.segment}\`（${r.routing.tier}）· \`${r.model.provider}/${r.model.model}\``;
    md.push(`| ${r.index + 1} | \`${r.id}\` | ${r.name} | ${r.duty === 'on-duty' ? '**在岗**' : '休眠'} | \`${r.role}\` | \`${r.profile}\` | ${modelCell} | ${r.worker_pool.map((w) => '`' + w + '`').join(', ')} | ${skillCell} | ${mcpCell} | ${planCell} |`);
  }
  md.push('');
  md.push('## 汇总');
  md.push('');
  md.push('- 预设：**35**；在岗 **' + onDuty.length + '**（' + onDuty.map((x) => '`' + x + '`').join('、') + '）；休眠 **' + sleeping.length + '**。');
  md.push('- 模型计数：' + Object.entries(modelCounts).map(([k, v]) => '`' + k + '` × ' + v).join('；') + '。');
  md.push('- 默认段 tier 计数：' + Object.entries(rows.reduce((acc, r) => { acc[r.routing.tier] = (acc[r.routing.tier] || 0) + 1; return acc; }, {})).map(([k, v]) => '`' + k + '`×' + v).join('、') + '（`deterministic` 不调用模型；`media_*` 默认段只用于受预算门控制的生成，永不规划/判稿）。');
  md.push('- 挂载了仓库技能的预设：' + rows.filter((r) => r.skill_mounts.length).length + '；唯一技能挂载目录：' + distinctMounts.length + '（' + distinctMounts.map((d) => '`' + d + '`').join('、') + '）。');
  md.push('- 实际挂载 MCP：`jianying`（bundle `dsh-jianying-mcp` 全局提供，预设内无重复行）→ ' + rows.filter((r) => r.mcp.length).map((r) => '`' + r.id + '`').join('、') + '（5 个 dc-16 家族预设声明使用；live 连接本轮未实测）。');
  md.push('- 未挂载的计划 MCP：`openfilm`（DC-16-01/02/04）、`codebase-memory`（DC-10、DC-10-01..03）、`agent-reach`（DC-04-01）——Phase 0 **未实现**，只在 `roster.json.mcp_planned` 如实标注。');
  md.push('- 角色分布：' + Object.entries(rows.reduce((acc, r) => { acc[r.role] = (acc[r.role] || 0) + 1; return acc; }, {})).map(([k, v]) => '`' + k + '`×' + v).join('、') + '。');
  md.push('');
  md.push('## 角色 → 档案 → 模型 速查（按岗位，不替代上表）');
  md.push('');
  md.push('| 角色（roles.yaml） | 档案（roles/profiles） | 岗位数 | 岗位 |');
  md.push('|---|---|---:|---|');
  for (const role of rolesDoc.roles || []) {
    const rr = rows.filter((r) => r.role === role.id);
    if (!rr.length) { md.push(`| \`${role.id}\` | — | 0 | — |`); continue; }
    const profiles = [...new Set(rr.map((r) => r.profile))];
    md.push(`| \`${role.id}\` | ${profiles.map((p) => '`' + p + '`').join('<br>')} | ${rr.length} | ${rr.map((r) => '`' + r.id + '`').join('、')} |`);
  }
  md.push('');
  md.push('_本文件与 `integrations/dsh-armywan-v5/roster.json` 由同一脚本生成；测试 `tests/v5-presets.test.mjs` 断言 35 行齐全且二者一致。_');
  md.push('');
  const mappingText = md.join('\n');

  const report = {
    schema: 'armywan.roster-build-report.v1',
    generator: 'integrations/dsh-armywan-v5/scripts/build_roster.cjs',
    preset_count: rows.length,
    on_duty: onDuty,
    model_counts: modelCounts,
    unique_skill_mounts: distinctMounts,
    mapping_rows: rows.length,
    runtime_smoke: runtimeSmoke ? {
      path: 'evidence/v5/phase0/runtime-smoke.json',
      passed: runtimeSmoke.counts?.passed ?? 0,
      attempted: runtimeSmoke.counts?.attempted ?? 0,
      model_runtime_verified: rows.filter((r) => r.model_runtime_verified).length,
      dispatch_ready: rows.filter((r) => r.dispatch_ready).length,
    } : null,
  };

  if (checkOnly) {
    const cur = fs.existsSync(ROSTER_PATH) ? fs.readFileSync(ROSTER_PATH, 'utf8') : '';
    const curMd = fs.existsSync(MAPPING_PATH) ? fs.readFileSync(MAPPING_PATH, 'utf8') : '';
    if (curMd !== mappingText && normalizeRelocation(curMd) !== normalizeRelocation(mappingText)) {
      console.error('roles/mapping.md is stale - run build_roster.cjs');
      process.exit(1);
    }
    // generated_at changes each run; only structural fields are compared.
    let parsed = null;
    try { parsed = cur ? JSON.parse(cur) : null; } catch { parsed = null; }
    const sameRoster = !!parsed && JSON.stringify(normalizeRelocationValue(parsed)) === JSON.stringify(normalizeRelocationValue(roster));
    if (!parsed || parsed.preset_count !== 35 || parsed.rows.length !== 35 || !sameRoster) {
      console.error('roster.json missing/stale - run build_roster.cjs');
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, check: 'fresh (mapping byte-equal or pure relocation; roster structurally equal after relocation normalisation)', preset_count: rows.length }));
    return;
  }

  fs.writeFileSync(ROSTER_PATH, JSON.stringify(roster, null, 2) + '\n', 'utf8');
  fs.writeFileSync(MAPPING_PATH, mappingText, 'utf8');
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    ok: true,
    wrote: ['integrations/dsh-armywan-v5/roster.json', 'roles/mapping.md', 'integrations/dsh-armywan-v5/meta/roster-build-report.json'],
    preset_count: rows.length,
    on_duty: onDuty,
    model_counts: modelCounts,
    unique_skill_mounts: distinctMounts.length,
    mapping_bytes: Buffer.byteLength(mappingText),
  }, null, 2));
}

main().catch((err) => { console.error('build_roster failed:', err && err.stack || err); process.exit(1); });
