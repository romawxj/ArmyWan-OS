#!/usr/bin/env node
/**
 * build_meta.cjs — derive meta/preset-meta.json from the v5 audit + roles.yaml + model registry.
 *
 * Provenance:
 *   - docs/v5/audit.json  : the 35 legacy preset identities/orders/plugins + audit role hints
 *   - roles/roles.yaml    : the 8 canonical roles and their allowed worker pools
 *   - docs/v5/requirements-v5.md §4.4 / §6.4 (encoded below)
 *   - integrations/dsh-settings/model-registry.yaml : ONLY source of model routing
 *     (providers / models / tiers / routing_segments / routing_policy / budgets).
 *     docs/v5/model-routing-plan.md replaces v5 §5.2; this file has no model
 *     names or per-preset model policy hardcoded.
 *
 * This file is NOT generated; it is the mapping adapter from audit/roles/view metadata
 * to the registry-driven routing. Preset ids, names, orders and audit fields all come
 * from audit.json; the default segment (hence primary/fallback/tier) comes from the registry.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');
const {
  loadRegistry, validateRegistry, buildRouterConfig, buildDefaultSegmentMap,
  registryIdentity, REGISTRY_REL, sha256,
} = require('./routing-registry.cjs');

const PKG = path.resolve(__dirname, '..');
const REPO = path.resolve(PKG, '..', '..');

const ROLES = YAML.parse(fs.readFileSync(path.join(REPO, 'roles', 'roles.yaml'), 'utf8'));
const AUDIT = JSON.parse(fs.readFileSync(path.join(REPO, 'docs', 'v5', 'audit.json'), 'utf8'));

const ROLE_POOLS = Object.fromEntries(ROLES.roles.map((r) => [r.id, r.allowed_pools]));

// --- routing comes from model-registry.yaml only (no model policy hardcoded here) ---
const REG = loadRegistry();
const REGISTRY = REG.registry;
const REGISTRY_SHA = REG.sha256;
const REGISTRY_CHECK = validateRegistry(REGISTRY);
if (!REGISTRY_CHECK.ok) {
  console.error(JSON.stringify({ ok: false, error: 'registry_invalid', errors: REGISTRY_CHECK.errors }, null, 2));
  process.exit(1);
}

// --- audit blanks → canonical roles.yaml role + profiles/*.md (documented decision) ---
// audit.contractRole '-' rows: digital-worker, dc-01, dc-09, dc-10, dc-10-01..03
// audit.repoProfile '-' rows: digital-worker, dc-01, dc-05, dc-08
const ROLE_FILL = {
  'digital-worker': 'analyst',
  'dc-01': 'analyst',
  'dc-09': 'analyst',
  'dc-10': 'analyst',
  'dc-10-01': 'analyst',
  'dc-10-02': 'analyst',
  'dc-10-03': 'analyst',
};
const PROFILE_FILL = {
  'digital-worker': 'researcher',
  'dc-01': 'researcher',
  'dc-05': 'screenwriter',
  'dc-08': 'screenwriter',
};

// --- §4.4 on-duty (10): 管家 + DC-02 + DC-04 + DC-12 + DC-16(16-01..04) + DC-01-01 PXF ---
const ON_DUTY = ['ai-steward', 'dc-02', 'dc-04', 'dc-12', 'dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04', 'dc-01-01'];

// --- Portal 军团页同源 view metadata (group / board / §6.4 skill mounts / Phase 1 planned MCP) ---
const VIEW = {
  'ai-steward': { group: '管家', board: 'dispatcher', skills: ['director'] },
  'digital-worker': { group: '通用', board: 'generalist' },
  'dc-01': { group: '人力与行政', board: 'people' },
  'dc-02': { group: '产品', board: 'product' },
  'dc-03': { group: '财务', board: 'finance' },
  'dc-04': { group: '市场品牌', board: 'marketing' },
  'dc-05': { group: '销售', board: 'sales' },
  'dc-06': { group: '电商', board: 'ecommerce' },
  'dc-07': { group: '供应链', board: 'supply' },
  'dc-08': { group: '售后', board: 'service' },
  'dc-09': { group: '硬件研发', board: 'hardware' },
  'dc-10': { group: '研发', board: 'engineering', mcp_planned: ['codebase-memory'] },
  'dc-12': { group: '交付验收', board: 'acceptance' },
  'dc-13': { group: '设计', board: 'design' },
  'dc-14': { group: '图像生成', board: 'image', skills: ['bri-cover-generate'] },
  'dc-15': { group: '版式设计', board: 'layout', skills: ['bri-cover-generate', 'bri-chinese-typeset'] },
  'dc-16': { group: '视频制作', board: 'video' },
  'dc-17': { group: '款式设计', board: 'style' },
  'dc-01-01': { group: '体验评审', board: 'review' },
  'dc-02-01': { group: '产品', board: 'product' },
  'dc-02-02': { group: '产品', board: 'product' },
  'dc-04-01': { group: '市场品牌', board: 'research', mcp_planned: ['agent-reach'] },
  'dc-04-02': { group: '市场品牌', board: 'page-design', skills: ['bri-chinese-typeset'] },
  'dc-06-01': { group: '电商', board: 'ecommerce' },
  'dc-06-02': { group: '电商', board: 'content-ops', skills: ['viral-remake'] },
  'dc-06-03': { group: '电商', board: 'campaign' },
  'dc-06-04': { group: '电商', board: 'qa' },
  'dc-10-01': { group: '研发', board: 'security', mcp_planned: ['codebase-memory'] },
  'dc-10-02': { group: '研发', board: 'platform', mcp_planned: ['codebase-memory'] },
  'dc-10-03': { group: '研发', board: 'frontend', mcp_planned: ['codebase-memory'] },
  'dc-11': { group: '演示设计', board: 'deck' },
  'dc-16-01': { group: '视频制作', board: 'director', skills: ['hook-3s-script', 'shot-library', 'director'], mcp_planned: ['openfilm'] },
  'dc-16-02': { group: '视频制作', board: 'visual', skills: ['bri-cover-generate', 'shot-library'], mcp_planned: ['openfilm'] },
  'dc-16-03': { group: '视频制作', board: 'audio', skills: ['bri-video-srt'] },
  'dc-16-04': { group: '视频制作', board: 'qa', mcp_planned: ['openfilm'] },
};

// Actual DSH MCP rows carried by the legacy source (kept verbatim for these 5 presets).
const MCP_MOUNTED = ['dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04'].reduce((a, k) => ((a[k] = ['jianying']), a), {});

const rows = AUDIT.presets.map((p) => {
  const id = p.id;
  const view = VIEW[id];
  if (!view) throw new Error(`no view mapping for ${id}`);
  const role = p.contractRole && p.contractRole !== '-' ? p.contractRole : ROLE_FILL[id];
  if (!role || !ROLE_POOLS[role]) throw new Error(`no canonical role for ${id}: ${role}`);
  const profileId = p.repoProfile && p.repoProfile !== '-' ? p.repoProfile : PROFILE_FILL[id];
  if (!profileId) throw new Error(`no profile for ${id}`);
  const profilePath = `roles/profiles/${profileId}.md`;
  if (!fs.existsSync(path.join(REPO, profilePath))) throw new Error(`profile missing: ${profilePath}`);
  const routing = buildRouterConfig(REGISTRY, id);
  const deterministic = routing.deterministic === true;
  const model = { provider: routing.provider, model: routing.model };
  // audit.suggestedModel is legacy Phase-0 evidence, not a lock: after the
  // routing plan the registry is the single source of truth and the founder
  // may change a tier/segment primary in the Portal (which edits the registry
  // and calls rebuild_from_registry.cjs). Keep the audit value for provenance
  // and record whether the current default still matches it.
  const auditModelAlignment = deterministic
    ? 'NOT_APPLICABLE_DETERMINISTIC'
    : (p.suggestedModel && p.suggestedModel === routing.primary ? 'SAME_AS_AUDIT' : 'CHANGED_BY_REGISTRY');
  // audit allowedPools (when present) must agree with roles.yaml
  if (Array.isArray(p.allowedPools) && p.allowedPools.length && JSON.stringify(p.allowedPools) !== JSON.stringify(ROLE_POOLS[role])) {
    throw new Error(`audit allowedPools mismatch for ${id}: ${JSON.stringify(p.allowedPools)} vs roles.yaml[${role}]`);
  }
  const skills = (view.skills || []).map((s) => (s === 'director' ? 'skills/pipelines/director' : s === 'shot-library' ? 'skills/pipelines/shot-library' : `skills/creator-selected/${s}`));
  return {
    id,
    presetId: p.presetId,
    legacy_name: p.oldName,
    legacy_order: p.oldOrder,
    role,
    profile: profilePath,
    profile_id: profileId,
    worker_pool: ROLE_POOLS[role],
    model,
    deterministic,
    audit_suggested_model: p.suggestedModel || null,
    audit_model_alignment: auditModelAlignment,
    duty: ON_DUTY.includes(id) ? 'on-duty' : 'sleeping',
    group: view.group,
    board: view.board,
    skills,
    skill_names: view.skills || [],
    mcp: MCP_MOUNTED[id] || [],
    mcp_planned: view.mcp_planned || [],
    routing,
    model_source: deterministic
      ? `registry:${REGISTRY_REL}#${routing.segment} (tier ${routing.tier} deterministic; default segment; no model call)`
      : `registry:${REGISTRY_REL}#${routing.segment} (tier ${routing.tier}; default segment)`,
    role_filled_from_audit_blank: !p.contractRole || p.contractRole === '-',
    profile_filled_from_audit_blank: !p.repoProfile || p.repoProfile === '-',
  };
});

if (rows.length !== 35) throw new Error(`expected 35 presets, got ${rows.length}`);
const defaultProviders = [...new Set(rows.map((r) => r.model.provider).filter(Boolean))];
if (defaultProviders.length !== 1) throw new Error(`default segment primaries span providers; meta.provider would be ambiguous: ${defaultProviders.join(', ')}`);
const PROVIDER = defaultProviders[0];
const out = {
  schema: 'armywan.preset-meta.v1',
  generated_by: 'integrations/dsh-armywan-v5/scripts/build_meta.cjs',
  sources: [
    'docs/v5/audit.json',
    'roles/roles.yaml',
    'docs/v5/requirements-v5.md',
    REGISTRY_REL,
    'docs/v5/model-routing-plan.md',
  ],
  provider: PROVIDER,
  routing_registry: registryIdentity(REGISTRY, REGISTRY_SHA),
  tiers: REGISTRY.tiers,
  model_policy: {
    source: REGISTRY_REL,
    registry_sha256: REGISTRY_SHA,
    registry_version: REGISTRY.registry_version,
    plan: 'docs/v5/model-routing-plan.md',
    default_segment_by_preset: buildDefaultSegmentMap(REGISTRY),
  },
  on_duty: ON_DUTY,
  role_fill_decision: ROLE_FILL,
  profile_fill_decision: PROFILE_FILL,
  presets: rows,
};
const metaText = JSON.stringify(out, null, 2) + '\n';
fs.writeFileSync(path.join(PKG, 'meta', 'preset-meta.json'), metaText, 'utf8');
console.log(JSON.stringify({
  ok: true,
  presets: rows.length,
  on_duty: ON_DUTY.length,
  registry_sha256: REGISTRY_SHA,
  meta_sha256: sha256(metaText),
  default_segments: Object.keys(out.model_policy.default_segment_by_preset).length,
  models: rows.reduce((a, r) => { if (r.model.model) a[r.model.model] = (a[r.model.model] || 0) + 1; return a; }, {}),
  deterministic: rows.filter((r) => r.deterministic).map((r) => r.id),
}));
