#!/usr/bin/env node
'use strict';
/**
 * routing-registry.cjs — pure helpers over integrations/dsh-settings/model-registry.yaml
 *
 * Single source of truth for the v5 routing layer. No network, no writes.
 *
 * Public API (CommonJS):
 *   loadRegistry(file?)                 -> { registry, text, sha256, path, relPath }
 *   validateRegistry(registry)          -> { ok, errors, warnings, stats }
 *   sha256(bufferOrString)              -> hex
 *   registryIdentity(registry, sha256)  -> { path, sha256, registry_version, schema }
 *   normalizeSegmentSnapshots(registry) -> cloned registry with segment.primary/fallback/
 *                                          allow_fallback re-derived from tiers (Portal confirm)
 *   resolveSegmentRouting(registry, seg)-> { primary, fallback, allow_fallback, dispatchable }
 *   buildRouterConfig(registry, presetId) -> plugin config for armywan-model-router
 *   buildRosterRouting(registry, presetId) -> roster row routing block
 *   buildSegmentBindings(registry)      -> report rows for routing.segment_bindings
 *   buildDefaultSegmentMap(registry)    -> { presetId: defaultSegmentId }
 *   findModelMentions(text, registry)   -> [{ id, count }] concrete model ids/brands in text
 *   isModelDispatchable(registry, model) -> boolean (respects binding status + gates)
 *
 * Invariants enforced by validateRegistry (see schemas/v5/model-routing.schema.json):
 *   - every segment: primary === tiers[tier].primary;
 *     fallback === (fallback_policy === 'no_fallback' ? [] : tiers[tier].fallback);
 *     allow_fallback === fallback.length > 0;
 *     no_fallback on a tier that HAS a fallback requires tier_override_reason.
 *   - exactly one default segment per preset (and matches routing_policy.default_segment_by_preset).
 *   - every model/provider/tier reference resolves; fallback is same-tier; eligible is honest.
 *   - all current models: binding_status UNVALIDATED, cost_status NOT_CONFIRMED.
 *   - no UNVALIDATED model is dispatchable; require_verified_for_dispatch stays true and
 *     unvalidated_models_may_dispatch stays false.
 *   - budget gate is coherent: allow_paid=false => caps 0, *_cap_enabled=false.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const YAML = require('yaml');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const REGISTRY_REL = 'integrations/dsh-settings/model-registry.yaml';
const REGISTRY_ABS = path.join(REPO_ROOT, ...REGISTRY_REL.split('/'));
const AUDIT_ABS = path.join(REPO_ROOT, 'docs', 'v5', 'audit.json');

const REQUIRED_TOP_LEVEL = [
  'schema', 'registry_version', 'providers', 'models', 'tiers',
  'routing_segments', 'routing_policy', 'budgets',
];
const REQUIRED_TIERS = ['cheap', 'strong', 'vision', 'media_image', 'media_video', 'media_speech', 'deterministic'];
const BINDING_STATUSES = ['UNVALIDATED', 'STAGING_VERIFIED', 'PRODUCTION_VERIFIED'];
const COST_STATUSES = ['NOT_CONFIRMED', 'CONFIRMED'];
const BILLING_MODES = ['subscription_quota', 'per_generation', 'payg', 'free', 'unknown'];
const FALLBACK_POLICIES = ['tier_default', 'no_fallback'];

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function registryPath() {
  return process.env.ARMYWAN_REGISTRY_PATH
    ? path.resolve(process.env.ARMYWAN_REGISTRY_PATH)
    : REGISTRY_ABS;
}

function loadRegistry(file) {
  const p = file ? path.resolve(file) : registryPath();
  const text = fs.readFileSync(p, 'utf8');
  const registry = YAML.parse(text);
  const rel = path.relative(REPO_ROOT, p).split(path.sep).join('/');
  return { registry, text, sha256: sha256(text), path: p, relPath: rel };
}

function registryIdentity(registry, digest) {
  return {
    path: REGISTRY_REL,
    sha256: digest,
    registry_version: registry.registry_version,
    schema: registry.schema,
  };
}

function loadPresetIds() {
  try {
    const audit = JSON.parse(fs.readFileSync(AUDIT_ABS, 'utf8'));
    const ids = (audit.presets || []).map((p) => p.id).filter(Boolean);
    if (ids.length === 35) return ids;
  } catch { /* fall through */ }
  return null;
}

function asArray(v) { return Array.isArray(v) ? v : []; }
function isNonEmptyString(v) { return typeof v === 'string' && v.trim().length > 0; }
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function deriveTierRouting(registry, seg) {
  const tier = registry.tiers && registry.tiers[seg.tier];
  if (!tier) return null;
  const noFallback = seg.fallback_policy === 'no_fallback';
  const fallback = noFallback ? [] : [...asArray(tier.fallback)];
  return {
    primary: tier.primary == null ? null : tier.primary,
    fallback,
    allow_fallback: fallback.length > 0,
  };
}

/** Return a cloned registry with segment routing snapshots re-derived from tiers (Portal confirm). */
function normalizeSegmentSnapshots(registry) {
  const cloned = JSON.parse(JSON.stringify(registry));
  for (const seg of cloned.routing_segments || []) {
    const d = deriveTierRouting(cloned, seg);
    if (!d) continue;
    seg.primary = d.primary;
    seg.fallback = d.fallback;
    seg.allow_fallback = d.allow_fallback;
  }
  return cloned;
}

function isModelDispatchable(registry, model) {
  if (!model) return false;
  const policy = registry.routing_policy || {};
  if (!policy.dispatch_gate || policy.dispatch_gate.formal_dispatch_ready !== true) return false;
  if (model.gated === true) return false;
  const statuses = asArray(policy.dispatchable_binding_statuses);
  return statuses.includes(model.binding_status);
}

function resolveSegmentRouting(registry, seg) {
  const tier = registry.tiers[seg.tier];
  const models = new Map(asArray(registry.models).map((m) => [m.id, m]));
  const primaryModel = models.get(seg.primary) || null;
  const fallbackOk = asArray(seg.fallback).some((id) => isModelDispatchable(registry, models.get(id)));
  return {
    primary: seg.primary == null ? null : seg.primary,
    fallback: [...asArray(seg.fallback)],
    allow_fallback: seg.allow_fallback === true,
    dispatchable: isModelDispatchable(registry, primaryModel) || fallbackOk,
    gated: !!(tier && (tier.gated === true || seg.gated === true)),
  };
}

function segmentEntryForPreset(registry, seg, defaultSegmentId) {
  const r = resolveSegmentRouting(registry, seg);
  return {
    id: seg.id,
    tier: seg.tier,
    default: seg.id === defaultSegmentId,
    primary: r.primary,
    fallback: r.fallback,
    allow_fallback: r.allow_fallback,
    escalate_on: [...asArray(seg.escalate_on)],
    escalate_to: seg.escalate_to == null ? null : seg.escalate_to,
    max_escalations: seg.max_escalations,
    dispatchable: r.dispatchable,
    gated: r.gated,
  };
}

function defaultSegmentFor(registry, presetId) {
  const map = (registry.routing_policy && registry.routing_policy.default_segment_by_preset) || {};
  const id = map[presetId];
  if (!id) throw new Error(`no default routing segment for preset ${presetId}`);
  const seg = asArray(registry.routing_segments).find((s) => s.id === id);
  if (!seg) throw new Error(`default segment ${id} for preset ${presetId} not found`);
  return seg;
}

/** Full armywan-model-router plugin config for one preset. */
function buildRouterConfig(registry, presetId) {
  const models = new Map(asArray(registry.models).map((m) => [m.id, m]));
  const defaultSeg = defaultSegmentFor(registry, presetId);
  const def = resolveSegmentRouting(registry, defaultSeg);
  const tier = registry.tiers && registry.tiers[defaultSeg.tier];
  const deterministic = !!(tier && tier.calls_model === false);
  let primaryModel = null;
  if (deterministic) {
    // A deterministic (calls_model:false) default segment runs a program, not a
    // model. The router row still exists for shape compatibility, but carries
    // no provider/model so model-router.js stays idle and never guesses one.
    if (def.primary != null || def.fallback.length) {
      throw new Error(`deterministic default segment ${defaultSeg.id} for ${presetId} must not name models`);
    }
  } else {
    if (def.primary == null) throw new Error(`default segment ${defaultSeg.id} for ${presetId} has no primary model`);
    primaryModel = models.get(def.primary);
    if (!primaryModel) throw new Error(`primary model ${def.primary} not found for ${presetId}`);
  }
  const segs = asArray(registry.routing_segments).filter((s) => asArray(s.preset_ids).includes(presetId));
  const segments = segs.map((s) => segmentEntryForPreset(registry, s, defaultSeg.id));
  return {
    role: defaultSeg.role_key,
    provider: primaryModel ? primaryModel.provider : null,
    model: primaryModel ? primaryModel.id : null,
    deterministic,
    segment: defaultSeg.id,
    tier: defaultSeg.tier,
    primary: def.primary,
    fallback: def.fallback,
    fallback_bindings: def.fallback.map((id) => {
      const m = models.get(id);
      if (!m) throw new Error(`fallback model ${id} not found for ${presetId}`);
      return { provider: m.provider, model: m.id };
    }),
    allow_fallback: def.allow_fallback,
    escalate_on: [...asArray(defaultSeg.escalate_on)],
    escalate_to: defaultSeg.escalate_to == null ? null : defaultSeg.escalate_to,
    max_escalations: defaultSeg.max_escalations,
    dispatchable: def.dispatchable,
    segments,
  };
}

/** Roster row routing block for one preset (exact shape agreed with Portal). */
function buildRosterRouting(registry, presetId) {
  const router = buildRouterConfig(registry, presetId);
  return {
    segment_id: router.segment,
    tier: router.tier,
    primary: router.primary,
    fallback: router.fallback,
    allow_fallback: router.allow_fallback,
    dispatchable: router.dispatchable,
    escalate_on: router.escalate_on,
    escalate_to: router.escalate_to,
    max_escalations: router.max_escalations,
    segments: router.segments.map((s) => ({
      id: s.id,
      tier: s.tier,
      default: s.default,
      primary: s.primary,
      fallback: s.fallback,
      allow_fallback: s.allow_fallback,
      dispatchable: s.dispatchable,
      gated: s.gated,
    })),
  };
}

/**
 * The complete `armywan-model-router` plugin row config written into both
 * presets.js (placeholder) and cordis.patch.yml (generated plugin row).
 * Keeping this in one place guarantees the two artifacts agree byte-for-byte.
 */
function buildRouterPluginConfig(metaPreset) {
  const r = (metaPreset && metaPreset.routing) || {};
  const model = (metaPreset && metaPreset.model) || {};
  return {
    role: r.role ?? null,
    provider: model.provider ?? null,
    model: model.model ?? null,
    segment: r.segment ?? null,
    tier: r.tier ?? null,
    deterministic: r.deterministic === true,
    primary: r.primary ?? null,
    fallback: asArray(r.fallback),
    fallback_bindings: asArray(r.fallback_bindings),
    allow_fallback: r.allow_fallback === true,
    escalate_on: asArray(r.escalate_on),
    escalate_to: r.escalate_to ?? null,
    max_escalations: r.max_escalations ?? 0,
    dispatchable: r.dispatchable === true,
    segments: asArray(r.segments),
  };
}

function buildDefaultSegmentMap(registry) {
  const map = {};
  for (const presetId of Object.keys((registry.routing_policy && registry.routing_policy.default_segment_by_preset) || {})) {
    map[presetId] = registry.routing_policy.default_segment_by_preset[presetId];
  }
  return map;
}

function buildSegmentBindings(registry) {
  return asArray(registry.routing_segments).map((seg) => {
    const r = resolveSegmentRouting(registry, seg);
    return {
      segment: seg.id,
      segment_id: seg.id,
      role_key: seg.role_key,
      role_label: seg.role_label,
      task: seg.task,
      tier: seg.tier,
      preset_ids: [...asArray(seg.preset_ids)],
      default_presets: asArray(seg.preset_ids).filter((p) => (registry.routing_policy.default_segment_by_preset || {})[p] === seg.id),
      primary: r.primary,
      fallback: r.fallback,
      allow_fallback: r.allow_fallback,
      fallback_policy: seg.fallback_policy,
      escalate_on: [...asArray(seg.escalate_on)],
      escalate_to: seg.escalate_to == null ? null : seg.escalate_to,
      max_escalations: seg.max_escalations,
      dispatchable: r.dispatchable,
      gated: r.gated,
    };
  });
}

// --- concrete model mentions in prompt text ---------------------------------
// Only concrete model ids / vendor aliases count. Tool names such as
// qwen_image_generate / qwen_video_generate are tool ids, NOT model names, and
// are allowed in prompt text. Lowercase "qwen_" is never counted.
const VENDOR_ALIASES = [
  'HappyWan', 'Happywan', 'happywan', 'Happy Wan',
  'DeepSeek', 'Deepseek', 'deepseek',
  'GLM', 'Qwen', 'Wan 2.7', 'wan2.7', 'Wan2.7',
];
function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function findModelMentions(text, registry) {
  const s = String(text == null ? '' : text);
  const needles = new Set();
  for (const m of asArray(registry && registry.models)) {
    if (m && typeof m.id === 'string') needles.add(m.id);
    if (m && typeof m.model_ref === 'string') needles.add(m.model_ref);
  }
  for (const a of VENDOR_ALIASES) needles.add(a);
  const out = [];
  for (const needle of [...needles].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(escapeRegExp(needle), 'g');
    const count = (s.match(re) || []).length;
    if (count) out.push({ id: needle, count });
  }
  // Overlapping aliases (e.g. "happywan" inside "HappyWan"): keep the longest
  // match per span so the count is not double-reported. Recompute with one
  // alternation ordered longest-first.
  if (out.length) {
    const ordered = [...needles].sort((a, b) => b.length - a.length).map(escapeRegExp);
    const re = new RegExp(ordered.join('|'), 'g');
    const counts = new Map();
    let m;
    while ((m = re.exec(s))) counts.set(m[0], (counts.get(m[0]) || 0) + 1);
    return [...counts.entries()].map(([id, countValue]) => ({ id, count: countValue }));
  }
  return out;
}

// --- validator ---------------------------------------------------------------
function validateRegistry(registry) {
  const errors = [];
  const warnings = [];
  const err = (msg) => errors.push(msg);
  const stats = {};

  if (!isPlainObject(registry)) {
    return { ok: false, errors: ['registry: root must be a YAML mapping'], warnings, stats };
  }
  for (const key of REQUIRED_TOP_LEVEL) {
    if (!(key in registry)) err(`registry: missing top-level key ${key}`);
  }
  if (registry.schema !== 'armywan.model-registry.v1') err(`registry.schema: unexpected ${JSON.stringify(registry.schema)}`);
  if (!Number.isInteger(registry.registry_version) || registry.registry_version < 3) err('registry.registry_version: must be integer >= 3');
  if (!isNonEmptyString(registry.generated_at)) err('registry.generated_at: must be non-empty string');

  // ---- providers
  const providerIds = new Set();
  const providersById = new Map();
  if (!Array.isArray(registry.providers) || registry.providers.length === 0) err('providers: must be a non-empty array');
  for (const [i, p] of asArray(registry.providers).entries()) {
    const at = `providers[${i}]`;
    if (!isPlainObject(p)) { err(`${at}: must be mapping`); continue; }
    if (!isNonEmptyString(p.id)) err(`${at}.id: required string`);
    else if (providerIds.has(p.id)) err(`${at}.id: duplicate ${p.id}`);
    else { providerIds.add(p.id); providersById.set(p.id, p); }
    if (!BILLING_MODES.includes(p.billing_mode)) err(`${at}.billing_mode: invalid ${JSON.stringify(p.billing_mode)}`);
    if (!isNonEmptyString(p.endpoint_ref)) err(`${at}.endpoint_ref: required string`);
    if (!isNonEmptyString(p.api_key_env) || !/^[A-Z][A-Z0-9_]*$/.test(p.api_key_env)) {
      err(`${at}.api_key_env: must be an env NAME (uppercase A-Z0-9_), never a secret value`);
    }
    if (!COST_STATUSES.includes(p.cost_status)) err(`${at}.cost_status: invalid ${JSON.stringify(p.cost_status)}`);
    if (!isPlainObject(p.quota)) err(`${at}.quota: required object with quota fields`);
    else {
      if (!('total' in p.quota)) err(`${at}.quota.total: required (may be null)`);
      if (!('used_estimate' in p.quota)) err(`${at}.quota.used_estimate: required (may be null)`);
      if (!isNonEmptyString(p.quota.status)) err(`${at}.quota.status: required string`);
    }
    if (typeof p.gated !== 'boolean') err(`${at}.gated: required boolean`);
    for (const secretKey of ['api_key', 'apikey', 'token', 'secret', 'authorization', 'apiKey', 'apiKeyValue']) {
      if (secretKey in p) err(`${at}.${secretKey}: secret values must never be stored in the registry`);
    }
    if (typeof p.api_key_env === 'string' && /^(sk-|Bearer\s|eyJ)/.test(p.api_key_env)) err(`${at}.api_key_env: looks like a secret value`);
  }

  // ---- models
  const modelsById = new Map();
  if (!Array.isArray(registry.models) || registry.models.length === 0) err('models: must be a non-empty array');
  for (const [i, m] of asArray(registry.models).entries()) {
    const at = `models[${i}]`;
    if (!isPlainObject(m)) { err(`${at}: must be mapping`); continue; }
    if (!isNonEmptyString(m.id)) { err(`${at}.id: required string`); continue; }
    if (modelsById.has(m.id)) err(`${at}.id: duplicate ${m.id}`);
    modelsById.set(m.id, m);
    if (!isNonEmptyString(m.provider)) err(`models[${m.id}].provider: required provider id`);
    else if (!providerIds.has(m.provider)) err(`models[${m.id}].provider: unknown provider ${m.provider}`);
    if ('provider_ref' in m && m.provider_ref !== m.provider) err(`models[${m.id}].provider_ref: must equal provider ${m.provider}`);
    if (!isNonEmptyString(m.model_ref)) err(`models[${m.id}].model_ref: required provider-side model name`);
    if (!Array.isArray(m.modalities) || m.modalities.length === 0) err(`models[${m.id}].modalities: non-empty array required`);
    if (!Array.isArray(m.capabilities) || m.capabilities.length === 0) err(`models[${m.id}].capabilities: non-empty array required`);
    if (!Array.isArray(m.tiers) || m.tiers.length === 0) err(`models[${m.id}].tiers: non-empty array required`);
    if (!BINDING_STATUSES.includes(m.binding_status)) err(`models[${m.id}].binding_status: invalid ${JSON.stringify(m.binding_status)}`);
    if (m.binding_status && m.binding_status !== 'UNVALIDATED' && !isNonEmptyString(m.verification_ref)) {
      err(`models[${m.id}].binding_status: ${m.binding_status} requires verification_ref evidence`);
    }
    if (!COST_STATUSES.includes(m.cost_status)) err(`models[${m.id}].cost_status: invalid ${JSON.stringify(m.cost_status)}`);
    if (!('price_ref' in m)) err(`models[${m.id}].price_ref: required (null when NOT_CONFIRMED)`);
    if (m.price_ref !== null && !isNonEmptyString(m.price_ref)) err(`models[${m.id}].price_ref: null or non-empty string`);
    if (m.cost_status === 'NOT_CONFIRMED' && m.price_ref !== null) err(`models[${m.id}].price_ref: must be null while cost_status is NOT_CONFIRMED`);
    if (!('context_tokens' in m) || !(m.context_tokens === null || (Number.isInteger(m.context_tokens) && m.context_tokens > 0))) {
      err(`models[${m.id}].context_tokens: null or positive integer`);
    }
    if (typeof m.gated !== 'boolean') err(`models[${m.id}].gated: required boolean`);
    if (m.provider && providersById.has(m.provider)) {
      const prov = providersById.get(m.provider);
      if (prov.gated === true && m.gated !== true) err(`models[${m.id}].gated: provider ${prov.id} is gated, model must be gated`);
    }
  }
  for (const [i, m] of asArray(registry.models).entries()) {
    for (const t of asArray(m.tiers)) {
      if (!isPlainObject(registry.tiers) || !(t in registry.tiers)) err(`models[${m.id}].tiers: unknown tier ${t}`);
    }
  }

  // ---- tiers
  const tiers = isPlainObject(registry.tiers) ? registry.tiers : {};
  for (const t of REQUIRED_TIERS) if (!(t in tiers)) err(`tiers: missing required tier ${t}`);
  for (const [tid, tier] of Object.entries(tiers)) {
    const at = `tiers.${tid}`;
    if (!isPlainObject(tier)) { err(`${at}: must be mapping`); continue; }
    if (!isNonEmptyString(tier.label)) err(`${at}.label: required string`);
    if (!isNonEmptyString(tier.purpose)) err(`${at}.purpose: required string`);
    if (!('primary' in tier)) err(`${at}.primary: required (model id or null)`);
    if (!Array.isArray(tier.eligible)) { err(`${at}.eligible: required array`); }
    if (!Array.isArray(tier.fallback)) { err(`${at}.fallback: required array`); }
    if (!Array.isArray(tier.requires)) err(`${at}.requires: required array`);
    if (typeof tier.gated !== 'boolean') err(`${at}.gated: required boolean`);
    if (!('status' in tier)) err(`${at}.status: required`);
    const eligible = asArray(tier.eligible);
    const expectedEligible = asArray(registry.models).filter((m) => asArray(m.tiers).includes(tid)).map((m) => m.id).sort();
    if (JSON.stringify([...eligible].sort()) !== JSON.stringify(expectedEligible)) {
      err(`${at}.eligible: must equal models whose .tiers includes ${tid}: expected [${expectedEligible.join(', ')}], got [${eligible.join(', ')}]`);
    }
    for (const id of eligible) if (!modelsById.has(id)) err(`${at}.eligible: unknown model ${id}`);
    if (tier.primary !== null && tier.primary !== undefined) {
      if (!modelsById.has(tier.primary)) err(`${at}.primary: unknown model ${tier.primary}`);
      else {
        if (!eligible.includes(tier.primary)) err(`${at}.primary: ${tier.primary} not in eligible`);
        const model = modelsById.get(tier.primary);
        if (!asArray(model.tiers).includes(tid)) err(`${at}.primary: ${tier.primary} does not list tier ${tid}`);
        for (const req of asArray(tier.requires)) {
          if (!asArray(model.capabilities).includes(req)) err(`${at}.requires: primary ${tier.primary} lacks capability ${req}`);
        }
        if (tier.gated === true && model.gated !== true) err(`${at}.gated: primary ${tier.primary} is not gated`);
      }
    } else if (eligible.length > 0) {
      err(`${at}.primary: null but eligible models exist (${eligible.join(', ')})`);
    }
    for (const id of asArray(tier.fallback)) {
      if (!modelsById.has(id)) err(`${at}.fallback: unknown model ${id}`);
      else {
        if (!eligible.includes(id)) err(`${at}.fallback: ${id} not in eligible`);
        if (!asArray(modelsById.get(id).tiers).includes(tid)) err(`${at}.fallback: ${id} does not list tier ${tid}`);
        if (tier.gated === true && modelsById.get(id).gated !== true) err(`${at}.fallback: ${id} is not gated`);
      }
    }
    if (typeof tier.calls_model === 'boolean' && tier.calls_model === false) {
      if (tier.primary !== null || asArray(tier.fallback).length > 0) err(`${at}: calls_model=false must have primary null and fallback []`);
    }
  }

  // ---- segments
  const segments = asArray(registry.routing_segments);
  const segIds = new Set();
  if (!Array.isArray(registry.routing_segments) || registry.routing_segments.length === 0) err('routing_segments: must be a non-empty array');
  for (const [i, seg] of segments.entries()) {
    const at = `routing_segments[${i}]${isPlainObject(seg) && seg.id ? ` (${seg.id})` : ''}`;
    if (!isPlainObject(seg)) { err(`${at}: must be mapping`); continue; }
    if (!isNonEmptyString(seg.id)) { err(`${at}.id: required string`); continue; }
    if (segIds.has(seg.id)) err(`${at}.id: duplicate ${seg.id}`);
    segIds.add(seg.id);
    for (const k of ['role_key', 'role_label', 'task']) if (!isNonEmptyString(seg[k])) err(`${at}.${k}: required non-empty string`);
    if (!Array.isArray(seg.preset_ids) || seg.preset_ids.length === 0) err(`${at}.preset_ids: non-empty array required`);
    for (const pid of asArray(seg.preset_ids)) if (!isNonEmptyString(pid)) err(`${at}.preset_ids: entries must be strings`);
    if (new Set(asArray(seg.preset_ids)).size !== asArray(seg.preset_ids).length) err(`${at}.preset_ids: duplicate preset id`);
    if (!(seg.tier in tiers)) { err(`${at}.tier: unknown tier ${seg.tier}`); continue; }
    if (!FALLBACK_POLICIES.includes(seg.fallback_policy)) err(`${at}.fallback_policy: invalid ${JSON.stringify(seg.fallback_policy)}`);
    if (!Array.isArray(seg.fallback)) err(`${at}.fallback: required array`);
    if (typeof seg.allow_fallback !== 'boolean') err(`${at}.allow_fallback: required boolean`);
    if (!Array.isArray(seg.escalate_on)) err(`${at}.escalate_on: required array`);
    if (seg.max_escalations !== 1) err(`${at}.max_escalations: must be 1`);
    if (!('escalate_to' in seg)) err(`${at}.escalate_to: required (segment id or null)`);
    if (typeof seg.default !== 'boolean') err(`${at}.default: required boolean`);
    if (typeof seg.gated !== 'boolean') err(`${at}.gated: required boolean`);
    if (!Array.isArray(seg.requires)) err(`${at}.requires: required array`);

    const tier = tiers[seg.tier];
    // snapshot must equal tier-derived routing (never silently ignore tier fallback)
    if (seg.primary !== tier.primary) {
      err(`${at}.primary: ${JSON.stringify(seg.primary)} != tiers[${seg.tier}].primary ${JSON.stringify(tier.primary)}; normalize routing_segments from tiers before rebuild`);
    }
    const noFallback = seg.fallback_policy === 'no_fallback';
    const tierFallback = asArray(tier.fallback);
    if (noFallback) {
      if (asArray(seg.fallback).length !== 0) err(`${at}.fallback: fallback_policy no_fallback requires fallback []`);
      if (tierFallback.length > 0 && !isNonEmptyString(seg.tier_override_reason)) {
        err(`${at}.tier_override_reason: no_fallback over a tier with fallback [${tierFallback.join(', ')}] requires a documented reason`);
      }
    } else if (JSON.stringify(asArray(seg.fallback)) !== JSON.stringify(tierFallback)) {
      err(`${at}.fallback: ${JSON.stringify(seg.fallback)} != tiers[${seg.tier}].fallback ${JSON.stringify(tierFallback)}; normalize routing_segments from tiers before rebuild`);
    }
    if (seg.allow_fallback !== (asArray(seg.fallback).length > 0)) {
      err(`${at}.allow_fallback: must equal fallback.length>0 (fallback=${JSON.stringify(seg.fallback)})`);
    }
    if (seg.gated !== (tier.gated === true)) err(`${at}.gated: must equal tiers[${seg.tier}].gated (${tier.gated === true})`);
    if (seg.primary !== null && seg.primary !== undefined) {
      const pm = modelsById.get(seg.primary);
      if (!pm) err(`${at}.primary: unknown model ${seg.primary}`);
      else for (const req of asArray(seg.requires)) if (!asArray(pm.capabilities).includes(req)) err(`${at}.requires: primary ${seg.primary} lacks capability ${req}`);
    }
    for (const fb of asArray(seg.fallback)) if (!modelsById.has(fb)) err(`${at}.fallback: unknown model ${fb}`);
  }
  // escalation targets
  for (const seg of segments) {
    if (seg.escalate_to == null) continue;
    if (seg.escalate_to === seg.id) { err(`routing_segments (${seg.id}).escalate_to: cannot point to itself`); continue; }
    if (!segIds.has(seg.escalate_to)) { err(`routing_segments (${seg.id}).escalate_to: unknown segment ${seg.escalate_to}`); continue; }
    const target = segments.find((s) => s.id === seg.escalate_to);
    if (target && target.tier === seg.tier) err(`routing_segments (${seg.id}).escalate_to: target ${target.id} is the same tier ${seg.tier}`);
  }
  // escalation cycles (follow chain)
  for (const seg of segments) {
    const seen = new Set([seg.id]);
    let cur = seg;
    while (cur && cur.escalate_to != null) {
      if (seen.has(cur.escalate_to)) { err(`routing_segments: escalation cycle at ${cur.escalate_to}`); break; }
      seen.add(cur.escalate_to);
      cur = segments.find((s) => s.id === cur.escalate_to);
    }
  }

  // ---- routing_policy
  const policy = isPlainObject(registry.routing_policy) ? registry.routing_policy : {};
  if (!isPlainObject(registry.routing_policy)) err('routing_policy: required mapping');
  const knownPresets = loadPresetIds() || Object.keys(policy.default_segment_by_preset || {});
  const defaultMap = policy.default_segment_by_preset;
  if (!isPlainObject(defaultMap)) err('routing_policy.default_segment_by_preset: required mapping');
  else {
    const mapIds = Object.keys(defaultMap).sort();
    if (JSON.stringify(mapIds) !== JSON.stringify([...knownPresets].sort())) {
      err(`routing_policy.default_segment_by_preset: keys must be exactly the ${knownPresets.length} audit presets`);
    }
    for (const pid of knownPresets) {
      const sid = defaultMap[pid];
      if (!sid) { err(`routing_policy.default_segment_by_preset.${pid}: missing`); continue; }
      const seg = segments.find((s) => s.id === sid);
      if (!seg) { err(`routing_policy.default_segment_by_preset.${pid}: unknown segment ${sid}`); continue; }
      if (!asArray(seg.preset_ids).includes(pid)) err(`routing_policy.default_segment_by_preset.${pid}: segment ${sid} does not list this preset`);
      if (seg.default !== true) err(`routing_policy.default_segment_by_preset.${pid}: segment ${sid} is not marked default:true`);
    }
  }
  if (!Array.isArray(policy.dispatchable_binding_statuses)) err('routing_policy.dispatchable_binding_statuses: required array');
  else {
    for (const st of policy.dispatchable_binding_statuses) if (!BINDING_STATUSES.includes(st)) err(`routing_policy.dispatchable_binding_statuses: unknown status ${st}`);
    if (policy.dispatchable_binding_statuses.includes('UNVALIDATED')) err('routing_policy.dispatchable_binding_statuses: UNVALIDATED must never be dispatchable');
  }
  if (policy.require_verified_for_dispatch !== true) err('routing_policy.require_verified_for_dispatch: must be true (no unverified model in formal route)');
  if (policy.unvalidated_models_may_dispatch !== false) err('routing_policy.unvalidated_models_may_dispatch: must be false');
  if (!isPlainObject(policy.dispatch_gate)) err('routing_policy.dispatch_gate: required mapping');
  else {
    if (typeof policy.dispatch_gate.formal_dispatch_ready !== 'boolean') err('routing_policy.dispatch_gate.formal_dispatch_ready: required boolean');
    if (!isNonEmptyString(policy.dispatch_gate.status)) err('routing_policy.dispatch_gate.status: required string');
    if (policy.dispatch_gate.formal_dispatch_ready === true) {
      for (const m of asArray(registry.models)) {
        if (m.gated !== true && !asArray(policy.dispatchable_binding_statuses).includes(m.binding_status)) {
          err(`routing_policy.dispatch_gate.formal_dispatch_ready: true but model ${m.id} is ${m.binding_status}`);
        }
      }
    }
  }
  if (!isPlainObject(policy.escalation)) err('routing_policy.escalation: required mapping');
  else {
    if (policy.escalation.max_per_segment !== 1) err('routing_policy.escalation.max_per_segment: must be 1');
    if (!Array.isArray(policy.escalation.signals) || policy.escalation.signals.length === 0) err('routing_policy.escalation.signals: non-empty array required');
  }
  if (!isPlainObject(policy.fallback)) err('routing_policy.fallback: required mapping');
  else {
    if (policy.fallback.scope !== 'same_tier_only') err('routing_policy.fallback.scope: must be same_tier_only');
    if (policy.fallback.allow_cross_tier !== false) err('routing_policy.fallback.allow_cross_tier: must be false');
    if (policy.fallback.cross_billing_requires_approval !== true) err('routing_policy.fallback.cross_billing_requires_approval: must be true');
    if (!Array.isArray(policy.fallback.on) || policy.fallback.on.length === 0) err('routing_policy.fallback.on: non-empty array required');
  }
  if (!isPlainObject(policy.budget_gate)) err('routing_policy.budget_gate: required mapping');
  else {
    if (policy.budget_gate.paid_requires_founder_approval !== true) err('routing_policy.budget_gate.paid_requires_founder_approval: must be true');
    if (policy.budget_gate.unknown_cost_treated_as_paid !== true) err('routing_policy.budget_gate.unknown_cost_treated_as_paid: must be true');
  }
  if (!isPlainObject(policy.prompt_policy)) err('routing_policy.prompt_policy: required mapping');
  else {
    if (policy.prompt_policy.authoritative_declaration_only !== true) err('routing_policy.prompt_policy.authoritative_declaration_only: must be true');
    if (policy.prompt_policy.concrete_model_names_in_prompts !== 0) err('routing_policy.prompt_policy.concrete_model_names_in_prompts: must be 0');
  }

  // ---- budgets
  const budgets = isPlainObject(registry.budgets) ? registry.budgets : {};
  if (!isPlainObject(registry.budgets)) err('budgets: required mapping');
  else {
    if (typeof budgets.allow_paid !== 'boolean') err('budgets.allow_paid: required boolean');
    for (const k of ['per_task_cap', 'per_generation_cap']) {
      if (typeof budgets[k] !== 'number' || !Number.isFinite(budgets[k]) || budgets[k] < 0) err(`budgets.${k}: required number >= 0`);
    }
    for (const k of ['per_task_cap_enabled', 'per_generation_cap_enabled']) {
      if (typeof budgets[k] !== 'boolean') err(`budgets.${k}: required boolean`);
    }
    if (!(typeof budgets.strong_quota_warning_percent === 'number' && budgets.strong_quota_warning_percent > 0 && budgets.strong_quota_warning_percent <= 100)) {
      err('budgets.strong_quota_warning_percent: number in (0,100] required');
    }
    if (!isNonEmptyString(budgets.currency)) err('budgets.currency: required string');
    if (!isNonEmptyString(budgets.unknown_cost_policy)) err('budgets.unknown_cost_policy: required string');
    if (!isNonEmptyString(budgets.over_cap_action)) err('budgets.over_cap_action: required string');
    if (budgets.allow_paid === false) {
      if (budgets.per_task_cap !== 0) err('budgets: allow_paid=false requires per_task_cap 0 (paid gate closed)');
      if (budgets.per_generation_cap !== 0) err('budgets: allow_paid=false requires per_generation_cap 0 (paid gate closed)');
      if (budgets.per_task_cap_enabled !== false) err('budgets: allow_paid=false requires per_task_cap_enabled false');
      if (budgets.per_generation_cap_enabled !== false) err('budgets: allow_paid=false requires per_generation_cap_enabled false');
    } else if (budgets.allow_paid === true) {
      if (!(budgets.per_task_cap > 0)) err('budgets: allow_paid=true requires per_task_cap > 0');
      if (!(budgets.per_generation_cap > 0)) err('budgets: allow_paid=true requires per_generation_cap > 0');
      if (budgets.per_task_cap_enabled !== true) err('budgets: allow_paid=true requires per_task_cap_enabled true');
      if (budgets.per_generation_cap_enabled !== true) err('budgets: allow_paid=true requires per_generation_cap_enabled true');
    }
    if (policy.budget_gate && policy.budget_gate.allow_paid !== budgets.allow_paid) {
      err('routing_policy.budget_gate.allow_paid: must equal budgets.allow_paid');
    }
  }

  // ---- preset coverage
  const coverage = new Map();
  for (const seg of segments) for (const pid of asArray(seg.preset_ids)) coverage.set(pid, (coverage.get(pid) || 0) + 1);
  for (const pid of knownPresets) {
    if (!coverage.has(pid)) err(`preset ${pid}: not covered by any routing_segment`);
    // The policy map is the single authority for a preset's default. A segment
    // may be default:true because it is the default of one of its presets
    // (dc-12 -> qa_program_review) while remaining a non-default escalation
    // target listed in another preset (dc-01-01 still defaults to
    // batch_qa_report, then may escalate into qa_program_review on QA failure).
    const defaults = segments.filter((s) => asArray(s.preset_ids).includes(pid)
      && s.default === true
      && isPlainObject(defaultMap)
      && defaultMap[pid] === s.id);
    if (defaults.length !== 1) err(`preset ${pid}: expected exactly 1 default segment, got ${defaults.length} (${defaults.map((s) => s.id).join(', ')})`);
  }
  for (const seg of segments) {
    if (seg.default !== true) continue;
    const assigned = knownPresets.filter((pid) => isPlainObject(defaultMap) && defaultMap[pid] === seg.id);
    if (assigned.length === 0) {
      err(`segment ${seg.id}: default:true but no preset maps to it in routing_policy.default_segment_by_preset`);
    }
    for (const pid of assigned) {
      if (!asArray(seg.preset_ids).includes(pid)) {
        err(`segment ${seg.id}: marked default:true for ${pid} but preset_ids omits it`);
      }
    }
  }
  if (Array.isArray(policy.deterministic_default_presets)) {
    for (const pid of policy.deterministic_default_presets) {
      const sid = isPlainObject(defaultMap) ? defaultMap[pid] : null;
      const seg = segments.find((s) => s.id === sid);
      const tier = seg ? tiers[seg.tier] : null;
      if (!seg || !isPlainObject(tier) || tier.calls_model !== false) {
        err(`routing_policy.deterministic_default_presets.${pid}: default segment must be a calls_model:false tier`);
      }
      if (seg && seg.primary !== null) err(`routing_policy.deterministic_default_presets.${pid}: deterministic default segment must have primary null`);
    }
  }
  for (const pid of coverage.keys()) if (!knownPresets.includes(pid)) err(`routing_segments: unknown preset id ${pid} not in audit presets`);

  // ---- honesty summary (used by generator/report; also hard errors for current policy)
  const unvalidated = asArray(registry.models).filter((m) => m.binding_status === 'UNVALIDATED').map((m) => m.id);
  const notConfirmed = asArray(registry.models).filter((m) => m.cost_status === 'NOT_CONFIRMED').map((m) => m.id);
  for (const m of asArray(registry.models)) {
    if (m.binding_status !== 'UNVALIDATED') warnings.push(`model ${m.id}: binding_status ${m.binding_status} (requires trial evidence; routing trial owner must provide proof)`);
    if (m.cost_status !== 'NOT_CONFIRMED') warnings.push(`model ${m.id}: cost_status ${m.cost_status} (requires console-level billing proof)`);
  }

  stats.providers = providerIds.size;
  stats.models = modelsById.size;
  stats.tiers = Object.keys(tiers).length;
  stats.segments = segments.length;
  stats.presets = knownPresets.length;
  stats.default_segments = segments.filter((s) => s.default === true).length;
  stats.default_preset_routes = knownPresets.filter((pid) => isPlainObject(defaultMap) && defaultMap[pid]).length;
  stats.deterministic_defaults = asArray(policy.deterministic_default_presets);
  stats.segments_with_fallback = segments.filter((s) => s.allow_fallback === true).length;
  stats.model_bindings = segments.reduce((a, s) => { if (s.primary) a[s.primary] = (a[s.primary] || 0) + 1; return a; }, {});
  stats.unvalidated_models = unvalidated;
  stats.not_confirmed_cost_models = notConfirmed;
  stats.dispatchable_presets = knownPresets.filter((pid) => {
    try { return buildRouterConfig(registry, pid).dispatchable === true; } catch { return false; }
  });
  stats.allow_paid = budgets.allow_paid === true;
  stats.formal_dispatch_ready = !!(policy.dispatch_gate && policy.dispatch_gate.formal_dispatch_ready);

  return { ok: errors.length === 0, errors, warnings, stats };
}

module.exports = {
  REPO_ROOT,
  REGISTRY_REL,
  REGISTRY_ABS,
  REQUIRED_TOP_LEVEL,
  REQUIRED_TIERS,
  BINDING_STATUSES,
  COST_STATUSES,
  FALLBACK_POLICIES,
  VENDOR_ALIASES,
  loadRegistry,
  registryPath,
  registryIdentity,
  loadPresetIds,
  sha256,
  findModelMentions,
  deriveTierRouting,
  normalizeSegmentSnapshots,
  isModelDispatchable,
  resolveSegmentRouting,
  segmentEntryForPreset,
  defaultSegmentFor,
  buildRouterConfig,
  buildRouterPluginConfig,
  buildRosterRouting,
  buildDefaultSegmentMap,
  buildSegmentBindings,
  validateRegistry,
};
