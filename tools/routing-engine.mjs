#!/usr/bin/env node
/**
 * ArmyWan v5 model-routing engine.
 *
 * One registry (integrations/dsh-settings/model-registry.yaml) feeds:
 *   - route selection for a task segment (tier -> primary -> fallbacks -> escalation)
 *   - the deterministic budget gate (paid models blocked until confirmed + allowed)
 *   - quality validators for the real trial prompts
 *   - a small OpenAI-compatible provider transport used by the real trials
 *
 * The decision functions are pure and injectable so `tests/v5-routing-trials.test.mjs`
 * can exercise escalation / fallback / budget-gate behaviour without any network
 * calls. Only `callProviderChat` and `resolveProviderCredential` touch the real
 * provider and the local DSH credential store; secret values are never logged.
 *
 * Plan authority: docs/v5/model-routing-plan.md sections 4, 6 and 9.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import YAML from 'yaml';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const REGISTRY_REL = 'integrations/dsh-settings/model-registry.yaml';
export const REGISTRY_PATH = path.join(ROOT, REGISTRY_REL);
export const EVIDENCE_REL = 'evidence/v5/routing';
export const EVIDENCE_ROOT = path.join(ROOT, EVIDENCE_REL);
export const VISION_FIXTURE_REL = 'evidence/v5/routing/fixtures/vision-proof-7429.png';
export const VISION_EXPECTED = Object.freeze({ code: 'ARMYWAN-7429', shape: 'circle', color: 'red' });
export const HANDBOOK_SIGNALS = Object.freeze([
  'schema_invalid', 'citation_missing', 'low_confidence', 'qa_failed', 'founder_rework',
]);
export const MAX_ESCALATIONS_HARD_CAP = 1;

/** Markers that may never appear in real-call evidence. */
export const FORBIDDEN_EVIDENCE_MARKERS = Object.freeze([
  'SYNTHETIC', 'NOT_PROVIDER_BILLING', 'synthetic_fixture', 'simulated_call',
]);

/**
 * Endpoint / credential mapping for providers whose DSH config lives in an
 * overlay outside the registry (endpoint_ref: dsh-existing-config). The key
 * VALUE always comes from the environment or the local DSH credential store;
 * only the variable NAME is recorded here.
 */
export const DEFAULT_PROVIDER_CONFIG = Object.freeze({
  'qwen-token-plan-cn': Object.freeze({
    display_name: 'Qwen Token Plan（文本）',
    billing_mode: 'subscription_quota',
    api_key_env: 'QWEN_TOKEN_PLAN_CN_API_KEY',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    cost_status: 'NOT_CONFIRMED',
  }),
  happywan: Object.freeze({
    display_name: 'HappyWan（按次）',
    billing_mode: 'per_generation',
    api_key_env: 'QWEN_HAPPYWAN_API_KEY',
    base_url: null,
    cost_status: 'NOT_CONFIRMED',
  }),
});

/**
 * Plan section 3 / 6 models, used only when the registry has not (yet) listed a
 * model. Every evidence row records `model_source: registry|plan_default` so a
 * plan default is never mistaken for a registry-backed entry.
 */
export const PLAN_MODEL_FALLBACKS = Object.freeze({
  'deepseek-v4.1-flash-1214': Object.freeze({
    provider: 'qwen-token-plan-cn', modalities: ['text'],
    capabilities: ['text', 'tool_call', 'structured_output'], tiers: ['cheap', 'strong'],
    billing_mode: 'subscription_quota', cost_status: 'NOT_CONFIRMED', gated: false,
  }),
  'glm-5.3': Object.freeze({
    provider: 'qwen-token-plan-cn', modalities: ['text'],
    capabilities: ['text', 'tool_call', 'structured_output'], tiers: ['strong'],
    billing_mode: 'subscription_quota', cost_status: 'NOT_CONFIRMED', gated: false,
  }),
  'qwen3.8-flash': Object.freeze({
    provider: 'qwen-token-plan-cn', modalities: ['text', 'image'],
    capabilities: ['text', 'image_input', 'structured_output'], tiers: ['vision'],
    billing_mode: 'subscription_quota', cost_status: 'NOT_CONFIRMED', gated: false,
  }),
  'wan2.7-image-pro': Object.freeze({
    provider: 'happywan', modalities: ['text', 'image'], capabilities: ['image_generation'],
    tiers: ['media_image'], billing_mode: 'per_generation', cost_status: 'NOT_CONFIRMED', gated: true,
  }),
  happywan: Object.freeze({
    provider: 'happywan', modalities: ['text', 'video'], capabilities: ['video_generation'],
    tiers: ['media_video'], billing_mode: 'per_generation', cost_status: 'NOT_CONFIRMED', gated: true,
  }),
});

export const PLAN_TIER_FALLBACKS = Object.freeze({
  cheap: Object.freeze({ primary: 'deepseek-v4.1-flash-1214', fallback: [], requires: ['text', 'structured_output'] }),
  strong: Object.freeze({ primary: 'glm-5.3', fallback: ['deepseek-v4.1-flash-1214'], requires: ['text', 'tool_call', 'structured_output'] }),
  vision: Object.freeze({ primary: 'qwen3.8-flash', fallback: [], requires: ['image_input'] }),
  media_image: Object.freeze({ primary: 'wan2.7-image-pro', fallback: [], gated: true }),
  media_video: Object.freeze({ primary: 'happywan', fallback: [], gated: true }),
  media_speech: Object.freeze({ primary: null, fallback: [], gated: true }),
  deterministic: Object.freeze({ primary: null, fallback: [], calls_model: false }),
});

/* -------------------------------------------------------------------------- */
/* Hashing / secret hygiene                                                   */
/* -------------------------------------------------------------------------- */

export function sha256Hex(value) {
  const input = Buffer.isBuffer(value) ? value : Buffer.from(String(value ?? ''), 'utf8');
  return createHash('sha256').update(input).digest('hex');
}

export function sha256File(filePath) {
  return sha256Hex(readFileSync(filePath));
}

export function digestInput({ prompt = '', imageSha256 = null } = {}) {
  const basis = imageSha256 ? `${prompt}\n--image-sha256--\n${imageSha256}` : prompt;
  return `sha256:${sha256Hex(basis)}`;
}

export function bounded(text, max = 500) {
  const s = typeof text === 'string' ? text : JSON.stringify(text ?? null);
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(0, max - 21))}…[truncated ${s.length - (max - 21)} chars]`;
}

export function redactSecrets(text, secrets = []) {
  let s = String(text ?? '');
  for (const secret of secrets) {
    const v = typeof secret === 'string' ? secret.trim() : '';
    if (v.length >= 8) s = s.split(v).join('[REDACTED]');
  }
  s = s.replace(/Bearer\s+[A-Za-z0-9._\-]{8,}/gi, 'Bearer [REDACTED]');
  s = s.replace(/sk-[A-Za-z0-9_\-]{12,}/g, '[REDACTED]');
  s = s.replace(/QWEN_[A-Z0-9_]*API_KEY\s*[:=]\s*\S+/g, 'QWEN_API_KEY=[REDACTED]');
  return s;
}

/**
 * Scan an evidence object for claims this task must never make (synthetic
 * markers) or secret material. Returns a list of problem codes; empty is safe.
 */
export function evidenceSafetyProblems(evidence, secretValues = []) {
  const json = JSON.stringify(evidence ?? {});
  const problems = [];
  for (const marker of FORBIDDEN_EVIDENCE_MARKERS) {
    if (json.includes(marker)) problems.push(`forbidden_marker:${marker}`);
  }
  for (const secret of secretValues) {
    const v = typeof secret === 'string' ? secret.trim() : '';
    if (v.length >= 8 && json.includes(v)) problems.push('secret_value_present');
  }
  if (/Bearer\s+[A-Za-z0-9._\-]{12,}/.test(json)) problems.push('bearer_token_present');
  if (/sk-[A-Za-z0-9_\-]{20,}/.test(json)) problems.push('api_key_like_string_present');
  return problems;
}

/** Throw if evidence is not safe; use before writing any real-call evidence. */
export function assertEvidenceSafe(evidence, secretValues = []) {
  const problems = evidenceSafetyProblems(evidence, secretValues);
  if (problems.length > 0) {
    throw new Error(`unsafe evidence refused: ${problems.join(', ')}`);
  }
}

/** True when an evidence object honestly describes a provider call attempt. */
export function evidenceIsRealCall(evidence) {
  return Boolean(evidence && evidence.real === true && evidence.call_performed === true && evidence.status !== 'blocked');
}

/* -------------------------------------------------------------------------- */
/* Registry load and normalization                                            */
/* -------------------------------------------------------------------------- */

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    return Object.entries(value).map(([id, v]) => ({ id, ...(v && typeof v === 'object' ? v : {}) }));
  }
  return [];
}

function asIdArray(value) {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : [value];
  return arr.map((entry) => (typeof entry === 'string' ? entry : entry?.model ?? entry?.id ?? null)).filter(Boolean);
}

function asStringArray(value) {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).map((entry) => (typeof entry === 'string' ? entry : entry?.id ?? null)).filter(Boolean);
}

function normalizeBudgetNumbers(b) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null));
  const perGeneration = num(b.per_generation_cap ?? b.per_generation?.cap ?? b.perGenerationCap ?? b.per_call_cap) ?? 0;
  const perTask = num(b.per_task_cap ?? b.per_task?.cap ?? b.perTaskCap) ?? 0;
  return {
    allow_paid: b.allow_paid === true || b.allowPaid === true,
    per_task_cap: perTask,
    per_generation_cap: perGeneration,
    per_task_cap_enabled: b.per_task_cap_enabled === true,
    per_generation_cap_enabled: b.per_generation_cap_enabled === true,
    strong_quota_warning_percent: num(b.strong_quota_warning_percent) ?? null,
    currency: typeof b.currency === 'string' ? b.currency : 'CNY',
    paid_gate_reason: typeof b.paid_gate_reason === 'string' ? b.paid_gate_reason : '',
    raw: b,
  };
}

function inferBillingMode(model, provider) {
  if (model.billing_mode) return model.billing_mode;
  if (provider?.billing_mode) return provider.billing_mode;
  const caps = new Set([...(model.capabilities ?? []), ...(model.modalities ?? []), ...(model.tiers ?? [])]);
  if (caps.has('image_generation') || caps.has('video_generation') || caps.has('speech_generation')) return 'per_generation';
  if (model.provider === 'happywan') return 'per_generation';
  if (model.provider === 'qwen-token-plan-cn') return 'subscription_quota';
  return 'unknown';
}

function mediaKindOf(model) {
  const tiers = new Set(model.tiers ?? []);
  const caps = new Set(model.capabilities ?? []);
  const supports = model.supports ?? {};
  if (tiers.has('media_image') || caps.has('image_generation') || supports.image_generation === true) return 'image';
  if (tiers.has('media_video') || caps.has('video_generation') || supports.video_generation === true) return 'video';
  if (tiers.has('media_speech') || caps.has('speech_generation') || supports.speech_generation === true) return 'speech';
  return null;
}

function isTextModelOf(model) {
  if (mediaKindOf(model)) return false;
  const mods = model.modalities ?? [];
  if (mods.length === 0) return true;
  return mods.includes('text') || mods.includes('text_input');
}

export function parseRegistryText(text, sourcePath = REGISTRY_PATH) {
  const doc = YAML.parse(text);
  if (!doc || typeof doc !== 'object') throw new Error(`registry is not an object: ${sourcePath}`);
  return doc;
}

export function normalizeRegistry(doc, { includePlanDefaults = true } = {}) {
  const providerList = asArray(doc.providers);
  const providers = new Map();
  // Defaults first (qwen-token-plan-cn endpoint lives in the DSH overlay), then registry rows.
  for (const [id, cfg] of Object.entries(DEFAULT_PROVIDER_CONFIG)) {
    providers.set(id, { id, ...cfg, source: 'default_provider_config' });
  }
  for (const p of providerList) {
    if (!p?.id) continue;
    providers.set(p.id, { ...(providers.get(p.id) ?? {}), ...p, id: p.id, source: 'registry' });
  }

  const models = new Map();
  for (const m of asArray(doc.models)) {
    if (!m?.id) continue;
    const normalized = {
      id: m.id,
      provider: m.provider ?? m.provider_ref ?? m.provider_id ?? null,
      modalities: asStringArray(m.modalities),
      capabilities: asStringArray(m.capabilities),
      tiers: asStringArray(m.tiers),
      supports: m.supports ?? {},
      billing_mode: m.billing_mode ?? null,
      cost_status: m.cost_status ?? m.cost_record?.cost_status ?? 'NOT_CONFIRMED',
      context_tokens: m.context_tokens ?? null,
      price_ref: m.price_ref ?? null,
      gated: m.gated === true,
      binding_status: m.binding_status ?? m.status ?? 'UNVALIDATED',
      source: 'registry',
      raw: m,
    };
    if (!normalized.provider && normalized.tiers.length > 0) {
      // Last-resort: infer from the tier's known primary.
      for (const [tierId, tier] of Object.entries(doc.tiers ?? {})) {
        if (normalized.tiers.includes(tierId) && tier?.primary === normalized.id && PLAN_MODEL_FALLBACKS[normalized.id]) {
          normalized.provider = PLAN_MODEL_FALLBACKS[normalized.id].provider;
          break;
        }
      }
    }
    models.set(normalized.id, normalized);
  }
  if (includePlanDefaults) {
    for (const [id, cfg] of Object.entries(PLAN_MODEL_FALLBACKS)) {
      if (models.has(id)) continue;
      models.set(id, {
        id, provider: cfg.provider, modalities: [...cfg.modalities], capabilities: [...cfg.capabilities],
        tiers: [...cfg.tiers], supports: {}, billing_mode: cfg.billing_mode, cost_status: cfg.cost_status,
        context_tokens: null, price_ref: null, gated: cfg.gated === true, binding_status: 'UNVALIDATED',
        source: 'plan_default', raw: null,
      });
    }
  }

  const tiers = new Map();
  const tierSource = doc.tiers && typeof doc.tiers === 'object' && !Array.isArray(doc.tiers)
    ? Object.entries(doc.tiers).map(([id, t]) => ({ id, ...(t ?? {}) }))
    : asArray(doc.tiers);
  for (const t of tierSource) {
    if (!t?.id) continue;
    tiers.set(t.id, {
      id: t.id,
      label: t.label ?? t.id,
      primary: t.primary ?? null,
      fallback: asIdArray(t.fallback),
      eligible: asIdArray(t.eligible),
      requires: asStringArray(t.requires),
      gated: t.gated === true,
      calls_model: t.calls_model !== false && t.primary != null,
      status: t.status ?? null,
      note: t.note ?? '',
      raw: t,
    });
  }
  if (includePlanDefaults) {
    for (const [id, cfg] of Object.entries(PLAN_TIER_FALLBACKS)) {
      if (tiers.has(id)) continue;
      tiers.set(id, {
        id, label: id, primary: cfg.primary ?? null, fallback: [...(cfg.fallback ?? [])],
        eligible: cfg.primary ? [cfg.primary] : [], requires: [...(cfg.requires ?? [])],
        gated: cfg.gated === true, calls_model: cfg.calls_model !== false && (cfg.primary ?? null) != null,
        status: 'UNVALIDATED', note: 'plan_default', raw: null,
      });
    }
  }

  const rawSegments = asArray(doc.routing_segments ?? doc.routingSegments ?? []);
  const segments = rawSegments.map((s) => ({
    id: s.id,
    role_key: s.role_key ?? null,
    role_label: s.role_label ?? null,
    task: s.task ?? '',
    preset_ids: asIdArray(s.preset_ids ?? s.preset),
    tier: s.tier ?? null,
    primary: s.primary ?? null,
    fallback: asIdArray(s.fallback),
    allow_fallback: s.allow_fallback !== false,
    fallback_policy: s.fallback_policy ?? null,
    escalate_on: asStringArray(s.escalate_on),
    max_escalations: Number.isFinite(Number(s.max_escalations)) ? Number(s.max_escalations) : 0,
    escalate_to: s.escalate_to ?? null,
    default: s.default === true,
    requires: asStringArray(s.requires),
    gated: s.gated === true,
    note: s.note ?? '',
    raw: s,
  })).filter((s) => s.id);
  const segmentsById = new Map(segments.map((s) => [s.id, s]));

  const defaultSegmentByPreset = {};
  const policy = doc.routing_policy ?? {};
  for (const [preset, seg] of Object.entries(policy.default_segment_by_preset ?? {})) {
    if (typeof seg === 'string') defaultSegmentByPreset[preset] = seg;
  }
  if (Object.keys(defaultSegmentByPreset).length === 0) {
    for (const s of segments) {
      if (s.default) for (const p of s.preset_ids) defaultSegmentByPreset[p] = s.id;
    }
  }

  for (const m of models.values()) {
    const provider = providers.get(m.provider) ?? null;
    m.effective_billing_mode = inferBillingMode(m, provider);
    m.media_kind = mediaKindOf(m);
    m.is_text = isTextModelOf(m);
    m.effective_cost_status = m.cost_status ?? provider?.cost_status ?? 'NOT_CONFIRMED';
  }

  return {
    doc,
    sha256: null,
    providers,
    models,
    tiers,
    segments,
    segmentsById,
    defaultSegmentByPreset,
    budgets: normalizeBudgetNumbers(doc.budgets ?? {}),
    policy,
  };
}

export function loadModelRegistry(registryPath = REGISTRY_PATH, opts = {}) {
  const text = readFileSync(registryPath, 'utf8');
  const doc = parseRegistryText(text, registryPath);
  const reg = normalizeRegistry(doc, opts);
  reg.sha256 = sha256Hex(text);
  reg.registry_path = registryPath;
  reg.registry_rel = path.relative(ROOT, registryPath).replaceAll('\\', '/');
  return reg;
}

export function registrySnapshot(reg) {
  return {
    path: reg.registry_rel ?? REGISTRY_REL,
    sha256: reg.sha256,
    registry_version: reg.doc?.registry_version ?? null,
    generated_at: reg.doc?.generated_at ?? null,
    routing_segments: reg.segments?.length ?? 0,
  };
}

/* -------------------------------------------------------------------------- */
/* Route selection                                                            */
/* -------------------------------------------------------------------------- */

function resolveEscalation(reg, escalateTo) {
  if (!escalateTo) return null;
  const targetSeg = reg.segmentsById?.get?.(escalateTo) ?? null;
  if (targetSeg) {
    return {
      ref: escalateTo, kind: 'segment', segment: targetSeg.id,
      primary: targetSeg.primary ?? null,
      fallback: targetSeg.allow_fallback === false ? [] : [...(targetSeg.fallback ?? [])],
    };
  }
  const targetTier = reg.tiers?.get?.(escalateTo) ?? null;
  if (targetTier) {
    return {
      ref: escalateTo, kind: 'tier', segment: null,
      primary: targetTier.primary ?? null,
      fallback: targetTier.gated ? [] : [...(targetTier.fallback ?? [])],
    };
  }
  // A model id is accepted as an explicit escalation target too.
  if (reg.models?.has?.(escalateTo)) {
    return { ref: escalateTo, kind: 'model', segment: null, primary: escalateTo, fallback: [] };
  }
  return null;
}

export function tierRoute(reg, tierId) {
  const t = reg.tiers.get(tierId);
  if (!t) return null;
  const strong = reg.tiers.get('strong');
  const defaultEscalate = tierId === 'cheap' && strong?.primary && strong.primary !== t.primary
    ? { ref: 'strong', kind: 'tier', segment: null, primary: strong.primary, fallback: [...strong.fallback] }
    : null;
  return {
    kind: 'tier',
    id: tierId,
    tier: tierId,
    primary: t.primary,
    fallback: t.gated ? [] : [...t.fallback],
    allow_fallback: !t.gated,
    fallback_policy: t.gated ? 'gated' : null,
    escalate_on: tierId === 'cheap'
      ? [...HANDBOOK_SIGNALS]
      : [...(t.escalate_on ?? [])],
    max_escalations: Math.min(MAX_ESCALATIONS_HARD_CAP, Number(t.max_escalations ?? (tierId === 'cheap' ? 1 : 0)) || 0),
    escalate_to: defaultEscalate?.ref ?? null,
    escalation: defaultEscalate,
    requires: [...t.requires],
    gated: t.gated,
    calls_model: t.calls_model,
    segment: null,
    tier_def: t,
  };
}

export function segmentRoute(reg, segment) {
  const tierDef = reg.tiers.get(segment.tier) ?? null;
  const escalation = resolveEscalation(reg, segment.escalate_to);
  const callsModel = !(tierDef && tierDef.calls_model === false) && segment.primary != null;
  return {
    kind: 'segment',
    id: segment.id,
    tier: segment.tier,
    primary: segment.primary,
    fallback: segment.allow_fallback === false ? [] : [...segment.fallback],
    allow_fallback: segment.allow_fallback !== false,
    fallback_policy: segment.fallback_policy,
    escalate_on: [...segment.escalate_on],
    max_escalations: Math.min(MAX_ESCALATIONS_HARD_CAP, Number.isFinite(segment.max_escalations) ? segment.max_escalations : 0),
    escalate_to: segment.escalate_to,
    escalation,
    requires: [...segment.requires],
    gated: segment.gated === true,
    calls_model: callsModel,
    segment,
    tier_def: tierDef,
  };
}

/** Resolve a routing segment id, or a tier id, to a normalized route. Null if unknown. */
export function resolveRoute(reg, key) {
  if (!key) return null;
  const seg = reg.segmentsById?.get?.(key);
  if (seg) return segmentRoute(reg, seg);
  if (reg.tiers?.has?.(key)) return tierRoute(reg, key);
  return null;
}

export function segmentForPreset(reg, presetId) {
  const id = reg.defaultSegmentByPreset?.[presetId];
  if (!id) return null;
  return reg.segmentsById.get(id) ?? null;
}

/** Which tier an arbitrary model belongs to (first matching, or the tier that names it primary). */
export function tierForModel(reg, modelId) {
  const tierOrder = ['cheap', 'strong', 'vision', 'media_image', 'media_video', 'media_speech'];
  for (const tid of tierOrder) if (reg.tiers.get(tid)?.primary === modelId) return tid;
  for (const tid of tierOrder) if (reg.models.get(modelId)?.tiers?.includes(tid)) return tid;
  return null;
}

/* -------------------------------------------------------------------------- */
/* Budget gate                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Deterministic budget gate.
 *
 * Rules (plan sections 4-6; user instruction for this trial round):
 *  - subscription_quota / free_local text models: small trials allowed even
 *    though cost_status is NOT_CONFIRMED (explicit instruction: small Token
 *    Plan text calls are the only real calls permitted now).
 *  - per_generation / unknown billing / any media model: blocked unless
 *    cost_status === 'CONFIRMED' AND budgets.allow_paid === true AND a positive
 *    per-generation cap exists, plus an explicit opt-in and founder approval.
 *    Missing price information is treated as paid and blocked.
 */
export function evaluateBudgetGate(reg, modelId, opts = {}) {
  const { allowPaidFlag = false, maxTokens = 512, promptChars = 0, founderApproval = false } = opts;
  const budgets = reg.budgets ?? normalizeBudgetNumbers({});
  const model = reg.models.get(modelId);
  if (!model) {
    return {
      allowed: false, decision: 'block', reasons: ['unknown_model'],
      reason: 'unknown_model', detail: `model "${modelId}" is not present in the registry or the plan fallback catalogue`,
      model_id: modelId, budgets,
    };
  }
  const provider = reg.providers.get(model.provider) ?? null;
  const billingMode = model.effective_billing_mode ?? inferBillingMode(model, provider);
  const costStatus = model.effective_cost_status ?? 'NOT_CONFIRMED';
  const mediaKind = model.media_kind;
  const isText = model.is_text === true;
  const base = {
    model_id: modelId, provider: model.provider ?? provider?.id ?? null, tier: tierForModel(reg, modelId),
    billing_mode: billingMode, cost_status: costStatus, media_kind: mediaKind, is_text: isText,
    allow_paid: budgets.allow_paid, per_generation_cap: budgets.per_generation_cap,
    per_task_cap: budgets.per_task_cap, currency: budgets.currency,
    paid_gate_reason: budgets.paid_gate_reason || null,
  };

  // Text models on subscription quota (or free local) are the only allowed real calls.
  // Defense in depth: a media model, or a model the registry explicitly gates, must
  // never enter the small-text allowance branch even if a future registry edit
  // mislabels it as is_text / subscription_quota. With the final conservative
  // registry every model is per_generation + gated=true, so this allowance branch is
  // unreachable there; the small-call envelope below remains the gate for a
  // subscription_quota text route once one is explicitly un-gated.
  if (isText && !mediaKind && model.gated !== true && (billingMode === 'subscription_quota' || billingMode === 'free_local')) {
    const reasons = [];
    // Small text trial envelope: <= 4096 completion tokens (reasoning models such
  // as glm-5.3 spend ~2k reasoning tokens on a grounded-QA task), <= 8000 prompt
  // chars. Still a small text call: one short prompt, one bounded completion.
  const trialMaxTokens = typeof opts.maxTrialTokens === 'number' ? opts.maxTrialTokens : 4096;
    const trialMaxPromptChars = typeof opts.maxTrialPromptChars === 'number' ? opts.maxTrialPromptChars : 8000;
    if (maxTokens > trialMaxTokens) reasons.push('trial_not_small:max_tokens');
    if (promptChars > trialMaxPromptChars) reasons.push('trial_not_small:prompt_chars');
    if (reasons.length > 0) {
      return {
        ...base, allowed: false, decision: 'block', reasons,
        reason: reasons[0], detail: `trial exceeds small-call envelope (max_tokens<=${trialMaxTokens}, prompt_chars<=${trialMaxPromptChars})`,
      };
    }
    return {
      ...base, allowed: true, decision: 'allow', reasons: [],
      reason: 'subscription_quota_small_text_trial_allowed',
      detail: `billing_mode=${billingMode}; small text trial allowed under explicit token-plan instruction; cost_status=${costStatus} (amount unconfirmed)`,
    };
  }

  const reasons = [];
  if (mediaKind || model.gated || billingMode === 'per_generation') reasons.push('paid_or_media_model_gated');
  if (costStatus !== 'CONFIRMED') reasons.push('cost_status_not_confirmed');
  if (budgets.allow_paid !== true) reasons.push('allow_paid_false');
  if (!(model.media_kind == null ? budgets.per_task_cap > 0 : budgets.per_generation_cap > 0)) reasons.push('cap_zero');
  if (budgets.allow_paid === true && !allowPaidFlag) reasons.push('paid_requires_explicit_allow_flag');
  if (budgets.allow_paid === true && !founderApproval) reasons.push('founder_approval_required');
  if (reasons.length > 0) {
    return {
      ...base, allowed: false, decision: 'block', reasons,
      reason: reasons[0],
      detail: [
        `blocked before any provider call (no spend):`,
        `cost_status=${costStatus}`,
        `allow_paid=${budgets.allow_paid}`,
        `per_generation_cap=${budgets.per_generation_cap}`,
        `per_task_cap=${budgets.per_task_cap}`,
        budgets.paid_gate_reason ? `registry: ${budgets.paid_gate_reason}` : null,
      ].filter(Boolean).join('; '),
    };
  }
  return {
    ...base, allowed: true, decision: 'allow', reasons: [],
    reason: 'paid_gate_passed',
    detail: 'cost confirmed, allow_paid true, positive cap, explicit opt-in and founder approval present',
  };
}

/* -------------------------------------------------------------------------- */
/* Credentials (never printed)                                                */
/* -------------------------------------------------------------------------- */

export function credentialStorePath() {
  return process.env.ARMYWAN_DSH_CREDENTIALS_FILE || path.join(homedir(), '.dsh', '.credentials.yaml');
}

/** Parse one scalar value out of the DSH local credential store; never logged. */
export function readCredentialFromStore(key, filePath = credentialStorePath()) {
  if (!existsSync(filePath)) return null;
  const text = readFileSync(filePath, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_.-]+):\s*(.*?)\s*$/);
    if (!m || m[1] !== key) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    value = value.trim();
    return value.length > 0 ? value : null;
  }
  return null;
}

/**
 * Resolve the API key for a provider: process env first, then the local DSH
 * credential store. The returned `source` is a variable name, never a value.
 */
export function resolveProviderCredential(providerId, reg = null) {
  const registryProvider = reg?.providers?.get?.(providerId) ?? null;
  const cfg = { ...(DEFAULT_PROVIDER_CONFIG[providerId] ?? {}), ...(registryProvider ?? {}) };
  const envName = cfg.api_key_env;
  if (!envName) return { ok: false, reason: 'api_key_env_not_configured', env: null, source: null };
  const envValue = process.env[envName];
  if (typeof envValue === 'string' && envValue.trim().length > 0) {
    return { ok: true, key: envValue.trim(), env: envName, source: `env:${envName}` };
  }
  const stored = readCredentialFromStore(envName);
  if (stored) return { ok: true, key: stored, env: envName, source: `dsh-credential-store:${envName}` };
  return { ok: false, reason: 'credential_missing', env: envName, source: null };
}

/* -------------------------------------------------------------------------- */
/* Provider transport (OpenAI-compatible chat/completions)                    */
/* -------------------------------------------------------------------------- */

export function classifyProviderFailure(httpStatus, bodyText = '') {
  const t = String(bodyText ?? '').toLowerCase();
  if (httpStatus === 401 || httpStatus === 403) return 'auth_error';
  if (httpStatus === 429) return 'quota_exhausted';
  if (httpStatus === 404) return /model_not_found|model not exist|unknown model|does not exist/.test(t) ? 'model_unavailable' : 'provider_unavailable';
  if (httpStatus === 400) {
    if (/model_not_found|model not exist|unknown model|invalid model|model.*does not exist/.test(t)) return 'model_unavailable';
    return 'invalid_request';
  }
  if (httpStatus >= 500) return 'provider_unavailable';
  return 'provider_error';
}

function normalizeUsage(u) {
  if (!u || typeof u !== 'object') return null;
  return {
    input_tokens: u.prompt_tokens ?? u.input_tokens ?? null,
    output_tokens: u.completion_tokens ?? u.output_tokens ?? null,
    total_tokens: u.total_tokens ?? null,
    reasoning_tokens: u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens ?? null,
    image_tokens: u.prompt_tokens_details?.image_tokens ?? null,
    cached_tokens: u.prompt_tokens_details?.cached_tokens ?? null,
  };
}

function extractMessageContent(message) {
  if (!message) return '';
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part === 'string' ? part : (part?.text ?? part?.content ?? ''))).join('');
  }
  return '';
}

/**
 * One real chat/completions call. Returns a structured outcome; never throws
 * for provider/transport errors, and redacts the credential from any excerpt.
 */
export async function callProviderChat({
  baseUrl, apiKey, model, messages, maxTokens = 512, temperature = 0,
  enableThinking, timeoutMs = 90000, fetchImpl = globalThis.fetch,
}) {
  const started = Date.now();
  if (!baseUrl) {
    return { ok: false, failure_class: 'endpoint_not_configured', http_status: null, error_excerpt: 'provider has no base URL configured', duration_ms: 0, usage: null, text: null, requested_model: model };
  }
  const url = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`;
  const body = { model, messages, max_tokens: maxTokens, temperature };
  if (enableThinking !== undefined) body.enable_thinking = enableThinking === true;
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const detail = redactSecrets(error?.message ?? String(error), [apiKey]);
    const failure = /timeout|timed? out|aborted|abort/i.test(detail) ? 'timeout' : 'provider_unavailable';
    return { ok: false, failure_class: failure, http_status: null, error_excerpt: bounded(detail, 400), duration_ms: Date.now() - started, usage: null, text: null, requested_model: model };
  }
  let rawText = '';
  try {
    rawText = await response.text();
  } catch (error) {
    const detail = redactSecrets(error?.message ?? String(error), [apiKey]);
    return { ok: false, failure_class: 'provider_response_read_error', http_status: response.status ?? null, error_excerpt: bounded(detail, 400), duration_ms: Date.now() - started, usage: null, text: null, requested_model: model };
  }
  const durationMs = Date.now() - started;
  if (!response.ok) {
    const failure = classifyProviderFailure(response.status, rawText);
    return {
      ok: false, failure_class: failure, http_status: response.status,
      error_excerpt: bounded(redactSecrets(rawText, [apiKey]), 600),
      duration_ms: durationMs, usage: null, text: null, requested_model: model,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false, failure_class: 'invalid_provider_response', http_status: response.status,
      error_excerpt: bounded(redactSecrets(rawText, [apiKey]), 600),
      duration_ms: durationMs, usage: null, text: null, requested_model: model,
    };
  }
  const message = parsed?.choices?.[0]?.message ?? null;
  const text = extractMessageContent(message);
  const reasoning = typeof message?.reasoning_content === 'string' ? message.reasoning_content : null;
  return {
    ok: true, http_status: response.status, text, reasoning_content: reasoning,
    response_id: parsed?.id ?? null,
    model_returned: parsed?.model ?? null,
    finish_reason: parsed?.choices?.[0]?.finish_reason ?? null,
    usage: normalizeUsage(parsed?.usage),
    raw_usage: parsed?.usage ?? null,
    duration_ms: durationMs,
    requested_model: model,
    api_request_id: parsed?.request_id ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Quality validators (deterministic)                                         */
/* -------------------------------------------------------------------------- */

/** Strict, unwrapped JSON object parse: no markdown fences, no prose around it. */
export function parseStrictJsonObject(text) {
  if (typeof text !== 'string') return { ok: false, error: 'not_text' };
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return { ok: false, error: 'not_a_raw_json_object' };
  try {
    const value = JSON.parse(trimmed);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'not_an_object' };
    return { ok: true, value };
  } catch (error) {
    return { ok: false, error: 'json_parse_error' };
  }
}

export const TRIAL_PROMPTS = Object.freeze({
  structured: '这是 ArmyWan 的真实模型路由试跑。不要调用任何工具，只输出一个严格的 JSON 对象（不要 markdown 代码块，不要额外文字）：{"ok":true,"sum":5,"lang":"zh","echo":"<一个 1 到 20 个字的中文短句>"}。其中 sum 必须等于 2 加 3 的结果。',
  vision: [
    '这是 ArmyWan 的看图档（vision）真实路由试跑。请读取这张本地校样图，不要调用工具。',
    '只输出一个严格的 JSON 对象（不要 markdown 代码块，不要额外文字）：',
    '{"code":"<图片里的黑色文字>","shape":"<红色图形的形状：circle|square|triangle>","color":"<红色图形的颜色>"}',
  ].join(''),
});

export function segmentPrompt(segment) {
  const safeId = JSON.stringify(segment.id);
  return [
    `这是 ArmyWan 的真实岗位任务段路由试跑（段：${segment.role_label ?? segment.id}；任务：${segment.task ?? segment.id}）。`,
    '不要调用任何工具。请只输出一个严格的 JSON 对象（不要 markdown 代码块，不要额外文字），确认你能承担该任务段并复述其任务：',
    `{"ack":true,"segment":${safeId},"summary":"<不超过 40 个字的中文任务复述>"}。`,
  ].join('\n');
}

function validationFailure(signal, errors, extra = {}) {
  return { pass: false, signal, signals: [signal], errors, ...extra };
}

/** Validate the small structured-output capability probe. */
export function validateStructuredProbe(text) {
  const parsed = parseStrictJsonObject(text);
  if (!parsed.ok) return validationFailure('schema_invalid', [`output is not a strict JSON object: ${parsed.error}`], { validator: 'structured_probe_v1' });
  const v = parsed.value;
  const errors = [];
  if (v.ok !== true) errors.push('ok must be true');
  if (v.sum !== 5) errors.push(`sum must be 5 (got ${JSON.stringify(v.sum)})`);
  if (v.lang !== 'zh') errors.push('lang must be "zh"');
  if (typeof v.echo !== 'string' || v.echo.length === 0 || v.echo.length > 40) errors.push('echo must be a non-empty string up to 40 chars');
  if (errors.length === 0) return { pass: true, signal: null, signals: [], errors: [], validator: 'structured_probe_v1' };
  const schemaIssue = errors.some((e) => e.startsWith('ok') || e.startsWith('echo'));
  return validationFailure(schemaIssue ? 'schema_invalid' : 'qa_failed', errors, { validator: 'structured_probe_v1' });
}

/** Validate the vision proof against the known content of the local fixture image. */
export function validateVisionProof(text, expected = VISION_EXPECTED) {
  const parsed = parseStrictJsonObject(text);
  if (!parsed.ok) return validationFailure('schema_invalid', [`output is not a strict JSON object: ${parsed.error}`], { validator: 'vision_proof_v1' });
  const v = parsed.value;
  const errors = [];
  for (const key of ['code', 'shape', 'color']) {
    if (typeof v[key] !== 'string') errors.push(`missing string field: ${key}`);
  }
  if (errors.length > 0) return validationFailure('schema_invalid', errors, { validator: 'vision_proof_v1' });
  if (v.code !== expected.code) errors.push(`code mismatch: expected ${expected.code}`);
  if (v.shape !== expected.shape) errors.push(`shape mismatch: expected ${expected.shape}`);
  if (v.color !== expected.color) errors.push(`color mismatch: expected ${expected.color}`);
  if (errors.length === 0) {
    return { pass: true, signal: null, signals: [], errors: [], validator: 'vision_proof_v1', observed: { code: v.code, shape: v.shape, color: v.color } };
  }
  return validationFailure('qa_failed', errors, { validator: 'vision_proof_v1' });
}

/** Validate a segment acknowledgement. */
export function validateSegmentResponse(text, { segmentId, maxSummaryChars = 160 } = {}) {
  const parsed = parseStrictJsonObject(text);
  if (!parsed.ok) return validationFailure('schema_invalid', [`output is not a strict JSON object: ${parsed.error}`], { validator: 'segment_ack_v1' });
  const v = parsed.value;
  const errors = [];
  if (v.ack !== true) errors.push('ack must be true');
  if (v.segment !== segmentId) errors.push(`segment must equal ${segmentId}`);
  if (typeof v.summary !== 'string' || v.summary.trim().length < 2 || v.summary.length > maxSummaryChars) errors.push('summary must be a non-empty string up to 160 chars');
  if (errors.length === 0) return { pass: true, signal: null, signals: [], errors: [], validator: 'segment_ack_v1' };
  return validationFailure('schema_invalid', errors, { validator: 'segment_ack_v1' });
}

/* -------------------------------------------------------------------------- */
/* Escalation / fallback orchestration (pure, injectable)                    */
/* -------------------------------------------------------------------------- */

export function signalEscalatable(signals, escalateOn) {
  const list = Array.isArray(signals) ? signals : [signals];
  const allowed = Array.isArray(escalateOn) ? escalateOn : [];
  if (allowed.length === 0) return false; // empty whitelist = no quality signal escalates
  const set = new Set(allowed);
  for (const signal of list) {
    if (!signal) continue;
    if (set.has(signal)) return true;
    if (/^citation_/.test(signal) && set.has('citation_missing')) return true;
    if (['qa_failed', 'semantic_mismatch', 'factual_mismatch', 'verdict_mismatch'].includes(signal)
      && ['qa_failed', 'founder_rework', 'quality_failed'].some((s) => set.has(s))) return true;
  }
  return false;
}

function outcomeAttempt(stage, intendedModel, requestedModel, result, validation = null) {
  return {
    stage,
    intended_model: intendedModel,
    requested_model: requestedModel ?? intendedModel,
    ok: result?.ok === true,
    http_status: result?.http_status ?? null,
    failure_class: result?.ok === false ? (result.failure_class ?? 'provider_error') : null,
    error_excerpt: result?.ok === false ? (result.error_excerpt ?? null) : null,
    duration_ms: result?.duration_ms ?? null,
    usage: result?.usage ?? null,
    finish_reason: result?.finish_reason ?? null,
    response_id: result?.response_id ?? null,
    output_sha256: typeof result?.text === 'string' ? sha256Hex(result.text) : null,
    output_excerpt: typeof result?.text === 'string' ? bounded(result.text, 600) : null,
    validation,
    ...(result?.fault_injected ? { fault_injected: result.fault_injected } : {}),
  };
}

/**
 * Run a route with:
 *   - primary call; on transport failure -> same-tier fallback chain
 *   - on quality-validator failure -> one escalation (hard cap 1) to the route's
 *     escalation target; second validation failure stops and reports
 *   - never more than one escalation, never a second escalation
 *
 * @param {object} args
 * @param {object} args.route            normalized route from resolveRoute/segmentRoute/tierRoute
 * @param {(modelId: string, meta: {stage: string, attempt: number}) => Promise<object>} args.invoke
 * @param {(text: string, meta: object) => object} args.validate
 */
export async function runRoute({ route, invoke, validate, maxEscalations } = {}) {
  if (!route || typeof invoke !== 'function' || typeof validate !== 'function') {
    throw new TypeError('runRoute requires route, invoke and validate');
  }
  const attempts = [];
  const validatedFailures = [];
  const escLimit = Math.max(0, Math.min(MAX_ESCALATIONS_HARD_CAP,
    typeof maxEscalations === 'number' ? maxEscalations : (route.max_escalations ?? 0)));

  if (route.calls_model === false || !route.primary) {
    return {
      status: 'not_applicable_no_model', escalated: false, escalation_triggered: false,
      fallback_used: false, fallback_triggered: false, escalation_count: 0,
      max_escalations: escLimit, attempts, final_model: null, signals: [],
      reason: route.tier === 'deterministic' || route.calls_model === false ? 'deterministic_segment_no_model' : 'segment_primary_null',
    };
  }

  const fallbackChain = route.allow_fallback === false ? [] : [...(route.fallback ?? [])];
  const initialCandidates = [route.primary, ...fallbackChain];
  let qualityFailure = null;
  let completed = null;

  for (let i = 0; i < initialCandidates.length; i += 1) {
    const stage = i === 0 ? 'primary' : 'fallback';
    const modelId = initialCandidates[i];
    const res = await invoke(modelId, { stage, attempt: attempts.length });
    if (!res) throw new Error(`invoke returned nothing for ${modelId}`);
    if (!res.ok) {
      attempts.push(outcomeAttempt(stage, modelId, res.requested_model ?? modelId, res, null));
      continue;
    }
    const validation = validate(res.text, { model: modelId, stage });
    attempts.push(outcomeAttempt(stage, modelId, res.requested_model ?? modelId, res, validation));
    if (validation.pass === true) { completed = { modelId, stage }; break; }
    qualityFailure = { modelId, validation, result: res };
    break;
  }

  const fallbackTriggered = attempts.some((a) => a.stage === 'fallback');
  const summarize = (extra) => ({
    attempts, validated_failures: validatedFailures, ...extra,
    fallback_used: fallbackTriggered, fallback_triggered: fallbackTriggered,
    max_escalations: escLimit,
  });

  if (completed) {
    return summarize({
      status: 'completed', escalated: false, escalation_triggered: false, escalation_count: 0,
      final_model: completed.modelId, final_stage: completed.stage, signals: [],
      reason: fallbackTriggered ? 'primary_unavailable_fallback_succeeded' : 'primary_passed_quality_validator',
    });
  }

  if (!qualityFailure) {
    return summarize({
      status: 'failed_all_candidates', escalated: false, escalation_triggered: false, escalation_count: 0,
      final_model: null, signals: ['provider_unavailable'],
      reason: 'all primary/fallback calls failed at transport level; no escalation attempted',
    });
  }

  const signals = qualityFailure.validation.signals?.length
    ? [...qualityFailure.validation.signals]
    : [qualityFailure.validation.signal ?? 'schema_invalid'];
  validatedFailures.push({ stage: attempts[attempts.length - 1].stage, model: qualityFailure.modelId, signals });

  const esc = route.escalation ?? null;
  const escalateOn = route.escalate_on ?? [];
  const signalAllowed = signalEscalatable(signals, escalateOn);
  const canEscalate = escLimit >= 1 && esc && esc.primary && signalAllowed && qualityFailure.result.ok === true;

  const summarizeQualityStop = (status, reason) => summarize({
    status, escalated: false, escalation_triggered: false, escalation_count: 0,
    final_model: null, signals, reason,
  });

  if (!esc || !esc.primary) return summarizeQualityStop('stopped_quality_failure', 'no_escalation_target');
  if (escLimit < 1) return summarizeQualityStop('stopped_quality_failure', 'max_escalations_zero');
  if (!signalAllowed) return summarizeQualityStop('stopped_signal_not_escalatable', `quality signals ${signals.join('+')} not in escalate_on [${escalateOn.join(',')}]`);

  // --- one escalation only -------------------------------------------------
  const escalationCandidates = [esc.primary];
  if (esc.fallback?.length) escalationCandidates.push(...esc.fallback);
  let escalationQualityFailure = null;
  let escalationCompleted = null;
  for (let i = 0; i < escalationCandidates.length; i += 1) {
    const stage = i === 0 ? 'escalation' : 'escalation_fallback';
    const modelId = escalationCandidates[i];
    const res = await invoke(modelId, { stage, attempt: attempts.length });
    if (!res) throw new Error(`invoke returned nothing for ${modelId}`);
    if (!res.ok) {
      attempts.push(outcomeAttempt(stage, modelId, res.requested_model ?? modelId, res, null));
      continue;
    }
    const validation = validate(res.text, { model: modelId, stage });
    attempts.push(outcomeAttempt(stage, modelId, res.requested_model ?? modelId, res, validation));
    if (validation.pass === true) { escalationCompleted = { modelId, stage }; break; }
    escalationQualityFailure = { modelId, validation };
    break;
  }

  if (escalationCompleted) {
    return summarize({
      status: 'completed', escalated: true, escalation_triggered: true, escalation_count: 1,
      final_model: escalationCompleted.modelId, final_stage: escalationCompleted.stage,
      signals, escalate_on: [...escalateOn],
      escalation_target: esc.ref ?? esc.primary,
      reason: 'primary_failed_quality_validator_escalated_once_and_passed',
    });
  }

  if (escalationQualityFailure) {
    const escSignals = escalationQualityFailure.validation.signals?.length
      ? [...escalationQualityFailure.validation.signals]
      : [escalationQualityFailure.validation.signal ?? 'schema_invalid'];
    validatedFailures.push({ stage: 'escalation', model: escalationQualityFailure.modelId, signals: escSignals });
    return summarize({
      status: 'stopped_escalation_exhausted', escalated: true, escalation_triggered: true, escalation_count: 1,
      final_model: null, signals: [...new Set([...signals, ...escSignals])],
      escalate_on: [...escalateOn], escalation_target: esc.ref ?? esc.primary,
      reason: 'escalated_once_and_failed_quality_again; stopped, no further escalation or spend',
    });
  }

  return summarize({
    status: 'failed_escalation_candidates', escalated: true, escalation_triggered: true, escalation_count: 1,
    final_model: null, signals, escalate_on: [...escalateOn], escalation_target: esc.ref ?? esc.primary,
    reason: 'escalation target calls failed at transport level; stopped, no further escalation',
  });
}

/* -------------------------------------------------------------------------- */
/* Misc helpers                                                               */
/* -------------------------------------------------------------------------- */

export function slug(value) {
  return String(value ?? 'none').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'none';
}

export function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/[-:.]/g, '').replace('T', 'T');
}

export function toPosixRelative(absPath) {
  return path.relative(ROOT, absPath).replaceAll('\\', '/');
}

/** Deterministic text facts for the escalation drill. */
export const GROUNDED_QA_MATERIAL = Object.freeze({
  source: '星河项目周报（2026-06-01）：1) 一期原型已于5月28日完成内部评审，结论为“有条件通过”，需在6月5日前补齐压测报告。2) 压测只覆盖了登录与下单两个链路，尚未覆盖支付回调。3) 预算已使用 18.4 万元，剩余 6.6 万元；其中云资源占比 42%。4) 计划在6月20日启动二期，但须等创始人批准；目前未启动。5) 负责人：林澈；验收人为周岚。',
  claims: [
    { id: 'C1', claim: '一期原型已通过内部评审，且没有附加条件。', verdict: 'unsupported' },
    { id: 'C2', claim: '压测覆盖了登录、下单和支付回调三个链路。', verdict: 'unsupported' },
    { id: 'C3', claim: '项目预算合计 25 万元，其中已使用 18.4 万元。', verdict: 'supported' },
    { id: 'C4', claim: '二期已于6月启动。', verdict: 'unsupported' },
    { id: 'C5', claim: '云资源占已用预算的 42%。', verdict: 'supported' },
    { id: 'C6', claim: '项目负责人是林澈，验收人是周岚。', verdict: 'supported' },
  ],
});

/**
 * Compact grounded-QA material used by the end-to-end escalation drill. Same
 * validator/signals as the 6-claim fixture, but 3 claims so the strong model's
 * mandatory thinking (glm-5.3 restricts enable_thinking=True) fits a bounded
 * small-call envelope. The 6-claim fixture above remains for unit tests.
 */
export const ESCALATION_QA_MATERIAL = Object.freeze({
  source: '星河项目周报（2026-06-01）：一期原型已于5月28日完成内部评审，结论为“有条件通过”；压测只覆盖登录与下单两个链路。预算已使用 18.4 万元，剩余 6.6 万元；其中云资源占比 42%。二期计划在6月20日启动，目前未启动。',
  claims: [
    { id: 'E1', claim: '一期原型评审结论为“有条件通过”。', verdict: 'supported' },
    { id: 'E2', claim: '云资源占已用预算的 42%。', verdict: 'supported' },
    { id: 'E3', claim: '压测已覆盖登录、下单和支付回调三个链路。', verdict: 'unsupported' },
  ],
});

export function groundedQaPrompt(material = GROUNDED_QA_MATERIAL, { minConfidence = 0.85 } = {}) {
  const claims = material.claims.map((c) => `${c.id}. ${c.claim}`).join('\n');
  return [
    '你是 ArmyWan 研究员的素材摘录与核查任务段。请只依据下面这段材料判断每条说法是否被原文直接支持。',
    '只输出一个严格的 JSON 对象（不要 markdown 代码块，不要额外文字），格式：',
    '{"schema":"armywan.routing.grounded_qa.v1","answers":[{"id":"C1","verdict":"supported|unsupported","quote":"<verdict 为 supported 时必须是原文逐字子串；unsupported 时填 null>","confidence":0.0}]}',
    `每条说法都要给出一个答案，confidence 为 0 到 1 的数字；不确定时如实填写 confidence。判定标准：只有原文明确支持才算 supported。`,
    '',
    '【材料】',
    material.source,
    '',
    '【待核查说法】',
    claims,
  ].join('\n');
}

/**
 * Deterministic grounded-QA validator. Signals restricted to the handbook's
 * existing escalation fields: schema_invalid, citation_missing, low_confidence,
 * plus qa_failed for a wrong verdict.
 */
export function validateGroundedQa(text, material = GROUNDED_QA_MATERIAL, { minConfidence = 0.85 } = {}) {
  const parsed = parseStrictJsonObject(text);
  const validator = 'grounded_qa_v1';
  if (!parsed.ok) return validationFailure('schema_invalid', [`output is not a strict JSON object: ${parsed.error}`], { validator });
  const v = parsed.value;
  const errors = [];
  const signals = new Set();
  if (v.schema !== 'armywan.routing.grounded_qa.v1') { errors.push('schema field mismatch'); signals.add('schema_invalid'); }
  if (!Array.isArray(v.answers)) {
    return validationFailure('schema_invalid', [...errors, 'answers must be an array'], { validator });
  }
  if (v.answers.length !== material.claims.length) errors.push(`answers length must be ${material.claims.length}`);
  const source = material.source;
  const expectedById = new Map(material.claims.map((c) => [c.id, c]));
  const seen = new Set();
  for (const answer of v.answers) {
    if (!answer || typeof answer !== 'object') { errors.push('answer entry is not an object'); signals.add('schema_invalid'); continue; }
    const exp = expectedById.get(answer.id);
    if (!exp) { errors.push(`unknown claim id ${JSON.stringify(answer.id)}`); signals.add('schema_invalid'); continue; }
    if (seen.has(answer.id)) { errors.push(`duplicate answer for ${answer.id}`); signals.add('schema_invalid'); continue; }
    seen.add(answer.id);
    if (!['supported', 'unsupported'].includes(answer.verdict)) { errors.push(`${answer.id}: verdict must be supported|unsupported`); signals.add('schema_invalid'); continue; }
    if (typeof answer.confidence !== 'number' || answer.confidence < 0 || answer.confidence > 1) { errors.push(`${answer.id}: confidence must be a number in [0,1]`); signals.add('schema_invalid'); }
    const quoteOk = typeof answer.quote === 'string' && answer.quote.length >= 2 && source.includes(answer.quote);
    const expectsQuote = exp.verdict === 'supported';
    if (answer.verdict !== exp.verdict) {
      errors.push(`${answer.id}: verdict ${answer.verdict} != expected ${exp.verdict}`);
      signals.add('qa_failed');
    }
    if (expectsQuote && !quoteOk) {
      errors.push(`${answer.id}: supported verdict lacks a verbatim quote from the material`);
      signals.add('citation_missing');
    }
    if (!expectsQuote && answer.quote !== null && answer.quote !== '') {
      // A quote on an unsupported claim is a grounding contradiction, not a citation.
      errors.push(`${answer.id}: unsupported verdict must use quote null`);
      signals.add('citation_missing');
    }
    if (typeof answer.confidence === 'number' && answer.confidence < minConfidence) {
      errors.push(`${answer.id}: confidence ${answer.confidence} below ${minConfidence}`);
      signals.add('low_confidence');
    }
  }
  for (const exp of material.claims) if (!seen.has(exp.id)) { errors.push(`missing answer for ${exp.id}`); signals.add('schema_invalid'); }
  if (errors.length === 0) return { pass: true, signal: null, signals: [], errors: [], validator };
  const order = ['schema_invalid', 'citation_missing', 'low_confidence', 'qa_failed'];
  const orderedSignals = order.filter((s) => signals.has(s));
  return {
    pass: false, signal: orderedSignals[0] ?? 'qa_failed', signals: orderedSignals,
    errors, validator, min_confidence: minConfidence,
  };
}

export default {
  ROOT, REGISTRY_PATH, EVIDENCE_ROOT,
  loadModelRegistry, normalizeRegistry, resolveRoute, segmentRoute, tierRoute, segmentForPreset, tierForModel,
  evaluateBudgetGate, resolveProviderCredential, credentialStorePath, readCredentialFromStore,
  callProviderChat, classifyProviderFailure, runRoute, signalEscalatable,
  validateStructuredProbe, validateVisionProof, validateSegmentResponse, validateGroundedQa,
  groundedQaPrompt, GROUNDED_QA_MATERIAL, TRIAL_PROMPTS, VISION_FIXTURE_REL, VISION_EXPECTED,
  digestInput, sha256Hex, sha256File, bounded, redactSecrets, evidenceSafetyProblems, assertEvidenceSafe,
  evidenceIsRealCall, registrySnapshot, slug, timestampSlug, toPosixRelative,
};
