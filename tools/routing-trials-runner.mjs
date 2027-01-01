#!/usr/bin/env node
/**
 * ArmyWan v5 routing trial runner — the real-call sweep + escalation/fallback
 * drills + coverage summary. Subcommands:
 *
 *   node tools/routing-trials-runner.mjs segments [--ids a,b,c]
 *   node tools/routing-trials-runner.mjs escalation [--segment researcher_extract]
 *   node tools/routing-trials-runner.mjs fallback [--segment researcher_synthesis]
 *   node tools/routing-trials-runner.mjs reuse-smoke
 *   node tools/routing-trials-runner.mjs coverage
 *
 * All calls go through tools/routing-engine.mjs (same credential store, budget
 * gate, validators). This file writes real evidence under evidence/v5/routing/.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  ESCALATION_QA_MATERIAL, GROUNDED_QA_MATERIAL, ROOT, TRIAL_PROMPTS, VISION_EXPECTED, VISION_FIXTURE_REL,
  bounded, callProviderChat, digestInput, evaluateBudgetGate, groundedQaPrompt,
  loadModelRegistry, redactSecrets, registrySnapshot, resolveProviderCredential,
  resolveRoute, runRoute, segmentPrompt, sha256Hex, tierForModel, validateGroundedQa,
  validateSegmentResponse, validateStructuredProbe, validateVisionProof,
} from './routing-engine.mjs';
import { appendIndex, writeJsonAtomic } from './routing-evidence.mjs';

const ROUTING_REL = 'evidence/v5/routing';
const SEGMENTS_REL = `${ROUTING_REL}/segments`;
const registryInfo = (reg) => registrySnapshot(reg);

function argValues() {
  return parseArgs({
    args: process.argv.slice(3),
    allowPositionals: false,
    options: { ids: { type: 'string' }, segment: { type: 'string' }, concurrency: { type: 'string' } },
  }).values;
}

function readImageBlock(absPath) {
  const bytes = readFileSync(absPath);
  return {
    dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
    mime: 'image/png', bytes: bytes.length, sha256: sha256Hex(bytes),
  };
}

function openRegistry() {
  return loadModelRegistry();
}

function modelCallBudget(modelId, tier) {
  if (modelId === 'glm-5.3' || modelId.startsWith('glm-')) return 2048;
  if (tier === 'vision') return 512;
  return 384;
}

/**
 * Resolve provider config + credential for a model and make one real call.
 * `requestModelId` lets the fallback drill send a deliberately invalid model
 * name on the SAME valid credential/endpoint (fault injection, never a bad key).
 */
async function callOne(reg, modelId, { prompt, imageBlock = null, maxTokens, enableThinking = undefined, requestModelId = null } = {}) {
  const model = reg.models.get(modelId);
  if (!model) return { ok: false, failure_class: 'unknown_model', http_status: null, error_excerpt: `model ${modelId} not in registry`, duration_ms: 0, usage: null, text: null, requested_model: requestModelId ?? modelId };
  const providerId = model.provider;
  const provider = reg.providers.get(providerId) ?? {};
  const cred = resolveProviderCredential(providerId, reg);
  if (!cred.ok) return { ok: false, failure_class: 'credential_missing', http_status: null, error_excerpt: `credential ${cred.env} not found in env or DSH credential store`, duration_ms: 0, usage: null, text: null, requested_model: requestModelId ?? modelId };
  const baseUrl = provider.base_url ?? null;
  const actualModel = requestModelId ?? modelId;
  const messages = imageBlock
    ? [{ role: 'user', content: [{ type: 'image_url', image_url: { url: imageBlock.dataUrl } }, { type: 'text', text: prompt }] }]
    : [{ role: 'user', content: prompt }];
  const res = await callProviderChat({
    baseUrl, apiKey: cred.key, model: actualModel, messages,
    maxTokens: maxTokens ?? modelCallBudget(modelId, tierForModel(reg, modelId)),
    temperature: 0, enableThinking: enableThinking ?? (modelId.startsWith('glm-') ? true : undefined),
    timeoutMs: 120000,
  });
  return { ...res, credential_env: cred.env, credential_source: cred.source };
}

function sumUsage(attempts) {
  const out = { input_tokens: 0, output_tokens: 0, total_tokens: 0, reasoning_tokens: 0, image_tokens: 0, cached_tokens: 0 };
  let seen = false;
  for (const a of attempts) {
    if (!a.usage) continue;
    seen = true;
    for (const k of Object.keys(out)) out[k] += Number(a.usage[k] ?? 0) || 0;
  }
  return seen ? out : null;
}

function sumDuration(attempts) {
  return attempts.reduce((n, a) => n + (Number(a.duration_ms) || 0), 0);
}

function costRecord(reg, modelId, status = 'NOT_CONFIRMED', basis = null) {
  const model = reg.models.get(modelId);
  return {
    currency: reg.budgets.currency,
    billing_mode: model?.effective_billing_mode ?? null,
    provider_charge_amount: null,
    cost_status: status,
    estimated: null,
    basis: basis ?? (model?.effective_billing_mode === 'subscription_quota'
      ? 'Token Plan subscription quota consumed; provider console billing/amount UNKNOWN (NOT_CONFIRMED)'
      : 'UNKNOWN — no confirmed price record'),
  };
}

/* -------------------------------------------------------------------------- */
/* segments                                                                   */
/* -------------------------------------------------------------------------- */

async function runSegments(reg, { ids = null } = {}) {
  const wanted = ids ? new Set(ids.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const entries = [];
  const imageAbs = path.join(ROOT, ...VISION_FIXTURE_REL.split('/'));
  const imageBlock = readImageBlock(imageAbs);
  const imageSha = imageBlock.sha256;

  for (const seg of reg.segments) {
    if (wanted && !wanted.has(seg.id)) continue;
    const route = resolveRoute(reg, seg.id);
    const startedAt = new Date();
    const basePath = `${SEGMENTS_REL}/${seg.id}.json`;
    const absPath = path.join(ROOT, ...basePath.split('/'));
    const common = {
      schema: 'armywan.v5.routing.segment_trial.v1',
      kind: 'segment_trial',
      timestamp: startedAt.toISOString(),
      segment: seg.id,
      role_key: seg.role_key,
      role_label: seg.role_label,
      task: seg.task,
      preset_ids: seg.preset_ids,
      tier: seg.tier,
      primary_model: route.primary,
      registry: registryInfo(reg),
    };

    if (route.calls_model === false || !route.primary) {
      const reason = seg.tier === 'deterministic'
        ? 'deterministic_segment_no_model' : 'primary_null_no_model';
      const evidence = {
        ...common, status: 'not_applicable_no_model', ok: false, real: false, call_performed: false,
        evidence_kind: 'no_model_callable', model: null, provider: null,
        reason, detail: seg.tier === 'deterministic'
          ? 'deterministic pseudo-tier: schema/hash/budget/program review runs in code and calls no model by design'
          : 'media_speech primary is null / UNVALIDATED: no speech model exists in the registry; no call attempted',
        input_digest: null, output_excerpt: null, duration_ms: 0, usage: null, attempts: [],
        escalation_triggered: false, fallback_triggered: false,
        cost_status: null, cost: { currency: reg.budgets.currency, billing_mode: null, provider_charge_amount: null, cost_status: 'NOT_APPLICABLE', estimated: null, basis: 'no model call' },
      };
      const written = writeJsonAtomic(absPath, evidence);
      entries.push({ segment: seg.id, evidence_path: written, status: evidence.status, real: false, call_performed: false, model: null, new_real_call: false });
      console.log(JSON.stringify({ segment: seg.id, status: evidence.status, reason, evidence_path: written }));
      continue;
    }

    const isVision = seg.tier === 'vision' || (seg.requires ?? []).includes('image_input') || route.primary === 'qwen3.8-flash';
    const prompt = isVision ? TRIAL_PROMPTS.vision : segmentPrompt(seg);
    const validate = isVision
      ? (text) => validateVisionProof(text, VISION_EXPECTED)
      : (text) => validateSegmentResponse(text, { segmentId: seg.id });
    const validatorName = isVision ? 'vision_proof_v1' : 'segment_ack_v1';
    const maxTokens = isVision ? 512 : (route.primary.startsWith('glm-') ? 1024 : 384);
    const gate = evaluateBudgetGate(reg, route.primary, { allowPaidFlag: false, founderApproval: false, maxTokens, promptChars: prompt.length });

    if (!gate.allowed) {
      const evidence = {
        ...common, status: 'blocked', ok: false, real: false, call_performed: false,
        evidence_kind: 'budget_gate_blocked_no_call', model: route.primary, provider: reg.models.get(route.primary)?.provider ?? null,
        reason: 'budget_gate', detail: gate.detail, budget_gate: gate,
        input_digest: null, output_excerpt: null, duration_ms: 0, usage: null, attempts: [], validator: validatorName,
        escalation_triggered: false, fallback_triggered: false,
        cost_status: reg.models.get(route.primary)?.effective_cost_status ?? 'NOT_CONFIRMED',
        cost: costRecord(reg, route.primary, 'NOT_CONFIRMED', 'UNKNOWN — no call attempted; budget gate blocked before provider contact (no spend)'),
      };
      const written = writeJsonAtomic(absPath, evidence);
      entries.push({ segment: seg.id, evidence_path: written, status: 'blocked', reason: gate.reason, real: false, call_performed: false, model: route.primary, new_real_call: false });
      console.log(JSON.stringify({ segment: seg.id, status: 'blocked', reason: gate.reason, evidence_path: written }));
      continue;
    }

    const invoke = (modelId, meta) => callOne(reg, modelId, {
      prompt, imageBlock: isVision ? imageBlock : null, maxTokens,
    });
    const result = await runRoute({ route, invoke, validate });
    const attempts = result.attempts;
    const finalModel = result.final_model ?? route.primary;
    const totalUsage = sumUsage(attempts);
    const durationMs = sumDuration(attempts);
    const ok = result.status === 'completed';
    const evidence = {
      ...common,
      status: result.status,
      ok,
      real: attempts.length > 0,
      call_performed: attempts.length > 0,
      evidence_kind: attempts.some((a) => a.ok) ? 'new_real_provider_call' : 'new_real_provider_call_failed',
      source: 'new_real_call',
      model: finalModel,
      provider: reg.models.get(finalModel)?.provider ?? null,
      reason: result.reason,
      input_digest: digestInput({ prompt, imageSha256: isVision ? imageSha : null }),
      input_chars: prompt.length,
      input_excerpt: bounded(prompt, 400),
      ...(isVision ? { input_image: { path: VISION_FIXTURE_REL, sha256: imageSha, bytes: imageBlock.bytes, mime: imageBlock.mime } } : {}),
      output_excerpt: attempts.length ? (attempts[attempts.length - 1].output_excerpt ?? null) : null,
      output_sha256: attempts.length ? (attempts[attempts.length - 1].output_sha256 ?? null) : null,
      duration_ms: durationMs,
      usage: totalUsage,
      attempts,
      validator: validatorName,
      validation: attempts.length ? (attempts[attempts.length - 1].validation ?? null) : null,
      escalation_triggered: result.escalation_triggered === true,
      escalated: result.escalated === true,
      escalation_count: result.escalation_count ?? 0,
      max_escalations: result.max_escalations ?? 0,
      fallback_triggered: result.fallback_triggered === true,
      fallback_used: result.fallback_used === true,
      signals: result.signals ?? [],
      validated_failures: result.validated_failures ?? [],
      cost_status: 'NOT_CONFIRMED',
      cost: costRecord(reg, finalModel),
      budget_gate: gate,
      endpoint_host: 'dashscope.aliyuncs.com',
    };
    const written = writeJsonAtomic(absPath, evidence);
    entries.push({
      segment: seg.id, evidence_path: written, status: result.status, ok, real: true, call_performed: attempts.length > 0,
      model: finalModel, primary_model: route.primary, tier: seg.tier, new_real_call: true,
      duration_ms: durationMs, usage_total_tokens: totalUsage?.total_tokens ?? null,
      escalation_triggered: result.escalation_triggered === true, fallback_triggered: result.fallback_triggered === true,
      signals: result.signals ?? [],
    });
    console.log(JSON.stringify({ segment: seg.id, status: result.status, model: finalModel, duration_ms: durationMs, usage_total_tokens: totalUsage?.total_tokens ?? null, escalation_triggered: result.escalation_triggered === true, evidence_path: written }));
  }

  // index: merge with existing entries so partial --ids runs do not drop rows
  const idxAbs = path.join(ROOT, ...SEGMENTS_REL.split('/'), 'index.json');
  let previous = [];
  try { previous = JSON.parse(readFileSync(idxAbs, 'utf8')).entries ?? []; } catch { previous = []; }
  const map = new Map(previous.map((e) => [e.segment, e]));
  for (const e of entries) map.set(e.segment, e);
  const merged = [...map.values()].sort((a, b) => reg.segments.findIndex((s) => s.id === a.segment) - reg.segments.findIndex((s) => s.id === b.segment));
  const index = {
    schema: 'armywan.v5.routing.segments_index.v1',
    updated_at: new Date().toISOString(),
    registry: registryInfo(reg),
    counts: {
      entries: merged.length,
      new_real_call: merged.filter((e) => e.new_real_call).length,
      completed: merged.filter((e) => e.status === 'completed').length,
      blocked: merged.filter((e) => e.status === 'blocked').length,
      no_model: merged.filter((e) => e.status === 'not_applicable_no_model').length,
    },
    entries: merged,
  };
  writeJsonAtomic(idxAbs, index);
  console.log(JSON.stringify({ segments_index: `${SEGMENTS_REL}/index.json`, counts: index.counts }));
}

/* -------------------------------------------------------------------------- */
/* escalation drill                                                           */
/* -------------------------------------------------------------------------- */

async function runEscalation(reg, { segmentId = 'researcher_extract' } = {}) {
  const route = resolveRoute(reg, segmentId);
  if (!route) throw new Error(`unknown segment ${segmentId}`);
  if (!route.escalation || !route.escalation.primary) throw new Error(`segment ${segmentId} has no escalation target in the registry`);
  const prompt = groundedQaPrompt(ESCALATION_QA_MATERIAL);
  const validate = (text) => validateGroundedQa(text, ESCALATION_QA_MATERIAL);
  const startedAt = new Date();
  // glm-5.3 restricts enable_thinking=True, so its ~2k reasoning tokens plus the
  // JSON answer need the 4096-token small-call envelope; cheap gets 2048.
  const invoke = (modelId, meta) => callOne(reg, modelId, {
    prompt,
    maxTokens: meta.stage === 'primary' ? 2048 : 4096,
  });
  const result = await runRoute({ route, invoke, validate });
  const attempts = result.attempts;
  const totalUsage = sumUsage(attempts);
  const durationMs = sumDuration(attempts);
  const escalatedOk = result.status === 'completed' && result.escalation_triggered === true;
  const evidence = {
    schema: 'armywan.v5.routing.escalation.v1',
    kind: 'escalation_drill',
    timestamp: startedAt.toISOString(),
    status: result.status,
    ok: escalatedOk,
    real: attempts.some((a) => a.ok || a.http_status != null),
    call_performed: attempts.length > 0,
    evidence_kind: 'new_real_provider_call',
    source: 'new_real_call',
    model: result.final_model ?? route.primary,
    provider: reg.models.get(result.final_model ?? route.primary)?.provider ?? null,
    tier: route.tier,
    segment: segmentId,
    primary_model: route.primary,
    escalation_target: route.escalation,
    escalation_triggered: result.escalation_triggered === true,
    escalated: result.escalated === true,
    escalation_count: result.escalation_count ?? 0,
    max_escalations: result.max_escalations ?? 0,
    fallback_triggered: result.fallback_triggered === true,
    signals: result.signals ?? [],
    escalate_on: route.escalate_on,
    reason: result.reason,
    validator: 'grounded_qa_v1',
    validator_config: {
      min_confidence: 0.85, material_id: 'ESCALATION_QA_MATERIAL', material_sha256: sha256Hex(ESCALATION_QA_MATERIAL.source),
      claims: ESCALATION_QA_MATERIAL.claims.map((c) => ({ id: c.id, expected_verdict: c.verdict })),
      note: 'compact 3-claim grounded-QA material (same validator/signals as the 6-claim fixture). The 6-claim fixture made glm-5.3 spend >8k reasoning tokens and truncate (preserved in escalation/attempt1..attempt2 files); a natural cheap failure on E2 (the 42% claim) still triggers exactly one escalation.',
    },
    input_digest: digestInput({ prompt }),
    input_chars: prompt.length,
    input_excerpt: bounded(prompt, 500),
    output_excerpt: attempts.length ? (attempts[attempts.length - 1].output_excerpt ?? null) : null,
    output_sha256: attempts.length ? (attempts[attempts.length - 1].output_sha256 ?? null) : null,
    duration_ms: durationMs,
    usage: totalUsage,
    attempts,
    validated_failures: result.validated_failures ?? [],
    secondary_stop_behavior: 'max_escalations=1 hard cap; if the escalated call also fails the validator, runRoute returns stopped_escalation_exhausted and performs no third call (covered by unit test with injected invoker).',
    cost_status: 'NOT_CONFIRMED',
    cost: {
      currency: reg.budgets.currency, billing_mode: 'subscription_quota', provider_charge_amount: null,
      cost_status: 'NOT_CONFIRMED', estimated: null,
      basis: 'two Token Plan subscription quota calls (primary + one escalated retry); provider console billing/amount UNKNOWN',
    },
    registry: registryInfo(reg),
  };
  const relPath = `${ROUTING_REL}/escalation/real-escalation.json`;
  writeJsonAtomic(path.join(ROOT, ...relPath.split('/')), evidence);
  const summary = {
    drill: 'escalation', status: result.status, ok: escalatedOk, segment: segmentId,
    primary_model: route.primary, escalation_target: route.escalation, final_model: result.final_model ?? null,
    escalation_triggered: result.escalation_triggered === true, signals: result.signals ?? [],
    attempts: attempts.map((a) => ({ stage: a.stage, model: a.requested_model, ok: a.ok, http_status: a.http_status, failure_class: a.failure_class, validation_pass: a.validation?.pass ?? null, signals: a.validation?.signals ?? [], usage_total_tokens: a.usage?.total_tokens ?? null, duration_ms: a.duration_ms })),
    duration_ms: durationMs, usage: totalUsage, evidence_path: relPath, reason: result.reason,
  };
  console.log(JSON.stringify(summary));
  process.exitCode = escalatedOk ? 0 : 5;
  return summary;
}

/* -------------------------------------------------------------------------- */
/* fallback drill                                                             */
/* -------------------------------------------------------------------------- */

async function runFallback(reg, { segmentId = 'researcher_synthesis' } = {}) {
  const route = resolveRoute(reg, segmentId);
  if (!route) throw new Error(`unknown segment ${segmentId}`);
  if (!route.primary || !(route.fallback?.length > 0)) throw new Error(`segment ${segmentId} has no same-tier fallback in the registry`);
  const prompt = TRIAL_PROMPTS.structured;
  const validate = (text) => validateStructuredProbe(text);
  const startedAt = new Date();
  const fallbackModel = route.fallback[0];
  const badName = `${route.primary}--unavailable-probe`;
  const invoke = async (modelId, meta) => {
    if (meta.stage === 'primary' && modelId === route.primary) {
      // Real provider failure: SAME valid credential + endpoint, deliberately
      // invalid model NAME so the provider answers 404 model_not_found.
      const res = await callOne(reg, modelId, { prompt, maxTokens: 256, requestModelId: badName });
      return {
        ...res,
        requested_model: badName,
        fault_injected: { type: 'invalid_primary_model_name', intended_model: route.primary, attempted_model: badName, credential_and_endpoint: 'same valid credential + endpoint as the healthy call' },
      };
    }
    return callOne(reg, modelId, { prompt, maxTokens: modelCallBudget(modelId, route.tier) });
  };
  const result = await runRoute({ route, invoke, validate });
  const attempts = result.attempts;
  const totalUsage = sumUsage(attempts);
  const durationMs = sumDuration(attempts);
  const ok = result.status === 'completed' && result.fallback_triggered === true && result.final_model === fallbackModel;
  const evidence = {
    schema: 'armywan.v5.routing.fallback.v1',
    kind: 'fallback_drill',
    timestamp: startedAt.toISOString(),
    status: result.status,
    ok,
    real: attempts.some((a) => a.ok || a.http_status != null),
    call_performed: attempts.length > 0,
    evidence_kind: 'new_real_provider_call',
    source: 'new_real_call',
    model: result.final_model ?? null,
    provider: reg.models.get(result.final_model)?.provider ?? null,
    tier: route.tier,
    segment: segmentId,
    primary_model: route.primary,
    fallback_model: fallbackModel,
    fallback_chain: route.fallback,
    fallback_triggered: result.fallback_triggered === true,
    fallback_used: result.fallback_used === true,
    escalation_triggered: result.escalation_triggered === true,
    reason: result.reason,
    fault_injection: {
      type: 'invalid_primary_model_name',
      original_primary: route.primary,
      attempted_model: badName,
      note: 'same valid credential and endpoint; only the model name is deliberately invalid so the provider returns a real 404 model_not_found. No wrong key is used. Registry untouched; injection is per-call only.',
    },
    validator: 'structured_probe_v1',
    input_digest: digestInput({ prompt }),
    input_chars: prompt.length,
    input_excerpt: bounded(prompt, 400),
    output_excerpt: attempts.length ? (attempts[attempts.length - 1].output_excerpt ?? null) : null,
    output_sha256: attempts.length ? (attempts[attempts.length - 1].output_sha256 ?? null) : null,
    duration_ms: durationMs,
    usage: totalUsage,
    attempts,
    signals: result.signals ?? [],
    validated_failures: result.validated_failures ?? [],
    cost_status: 'NOT_CONFIRMED',
    cost: {
      currency: reg.budgets.currency, billing_mode: 'subscription_quota', provider_charge_amount: null,
      cost_status: 'NOT_CONFIRMED', estimated: null,
      basis: 'one failed provider request (404, not billed) + one Token Plan quota fallback call; provider console billing/amount UNKNOWN',
    },
    registry: registryInfo(reg),
  };
  const relPath = `${ROUTING_REL}/fallback/real-fallback.json`;
  writeJsonAtomic(path.join(ROOT, ...relPath.split('/')), evidence);
  const summary = {
    drill: 'fallback', status: result.status, ok, segment: segmentId,
    primary_model: route.primary, fallback_model: fallbackModel, final_model: result.final_model ?? null,
    fallback_triggered: result.fallback_triggered === true, fault_injected: evidence.fault_injection,
    attempts: attempts.map((a) => ({ stage: a.stage, model: a.requested_model, ok: a.ok, http_status: a.http_status, failure_class: a.failure_class, validation_pass: a.validation?.pass ?? null, usage_total_tokens: a.usage?.total_tokens ?? null, duration_ms: a.duration_ms })),
    duration_ms: durationMs, usage: totalUsage, evidence_path: relPath, reason: result.reason,
  };
  console.log(JSON.stringify(summary));
  process.exitCode = ok ? 0 : 5;
  return summary;
}

/* -------------------------------------------------------------------------- */
/* reused phase0 runtime-smoke (35 preset default segments)                   */
/* -------------------------------------------------------------------------- */

function runReuseSmoke(reg) {
  const smokePath = path.join(ROOT, 'evidence/v5/phase0/runtime-smoke.json');
  const smoke = JSON.parse(readFileSync(smokePath, 'utf8'));
  const rows = [];
  for (const [preset, segmentId] of Object.entries(reg.defaultSegmentByPreset)) {
    const seg = reg.segmentsById.get(segmentId);
    const smokeRow = smoke.rows.find((r) => r.id === preset || r.preset_id === `preset-${preset}`);
    const recordRel = smokeRow?.record ?? `evidence/v5/phase0/runtime-smoke/records/${smokeRow?.id ?? preset}.json`;
    let record = null;
    try { record = JSON.parse(readFileSync(path.join(ROOT, ...recordRel.split('/')), 'utf8')); } catch { record = null; }
    const selected = smokeRow?.selected_model ?? null;
    const [selectedProvider, ...rest] = String(selected ?? '').split('/');
    const selectedModel = rest.join('/');
    const expectedPrimary = seg?.primary ?? null;
    const expectedProvider = expectedPrimary ? reg.models.get(expectedPrimary)?.provider ?? null : null;
    const recordBinding = record?.model_selection_observed ?? null;
    const presetInSegment = Boolean(seg?.preset_ids?.includes(preset));
    const match = Boolean(
      smokeRow && seg && smokeRow.result === 'PASS'
      && selectedModel === expectedPrimary && selectedProvider === expectedProvider
      && record && recordBinding?.model === expectedPrimary && recordBinding?.provider === expectedProvider
      && recordBinding?.matches_expected_binding === true
      && (record?.turn?.exit_code === 0)
      && presetInSegment,
    );
    const mismatchReasons = [];
    if (!match) {
      if (!smokeRow) mismatchReasons.push('missing_phase0_smoke_row');
      if (!seg) mismatchReasons.push('preset_not_mapped_to_segment');
      if (seg && !presetInSegment) mismatchReasons.push('preset_not_listed_in_segment');
      if (smokeRow && seg && (selectedModel !== expectedPrimary || selectedProvider !== expectedProvider)) {
        mismatchReasons.push(`registry_changed_since_smoke: phase0 smoke selected ${selected ?? 'none'} but current mapped segment ${segmentId} primary is ${expectedPrimary ?? 'null'}`);
      }
      if (smokeRow && smokeRow.result !== 'PASS') mismatchReasons.push(`smoke_result_${smokeRow.result}`);
      if (record && recordBinding?.matches_expected_binding !== true) mismatchReasons.push('record_binding_mismatch');
      if (!record) mismatchReasons.push('missing_phase0_record');
      if (mismatchReasons.length === 0) mismatchReasons.push('unspecified');
    }
    rows.push({
      preset,
      segment: segmentId,
      segment_tier: seg?.tier ?? null,
      primary_model: expectedPrimary,
      expected_provider: expectedProvider,
      selected_model: selected,
      model_matches_primary: selectedModel === expectedPrimary && selectedProvider === expectedProvider,
      preset_in_segment: presetInSegment,
      record_binding_matches: recordBinding?.matches_expected_binding === true,
      record_exit_code: record?.turn?.exit_code ?? null,
      smoke_result: smokeRow?.result ?? null,
      duration_ms: record?.turn?.duration_ms ?? smokeRow?.duration_ms ?? null,
      usage_tokens: null,
      usage_note: 'phase0 runtime-smoke records did not capture token usage',
      escalation_triggered: false,
      source: 'existing_real_smoke_reused',
      new_call: false,
      evidence_path: recordRel,
      smoke_index: 'evidence/v5/phase0/runtime-smoke.json',
      note: seg?.tier === 'vision' ? 'reused smoke call was the preset default text prompt, not an image-input call; image-input capability is covered by new vision tier/segment trials' : null,
      match,
      mismatch_reasons: mismatchReasons,
    });
  }
  const matched = rows.filter((r) => r.match).length;
  const out = {
    schema: 'armywan.v5.routing.preset_default_coverage.v1',
    kind: 'preset_default_segment_reuse',
    generated_at: new Date().toISOString(),
    source: 'existing_real_smoke_reused',
    new_call: false,
    note: 'Rows are reused real provider calls recorded by evidence/v5/phase0/runtime-smoke.json. They are NOT counted as new calls. model, preset and segment primary are matched against the current registry (registry_version ' + (reg.doc.registry_version ?? 'unknown') + ', sha256 ' + reg.sha256 + '). Usage tokens were not recorded in the phase0 smoke evidence.',
    counts: { total: rows.length, matched, mismatched: rows.length - matched },
    registry: registryInfo(reg),
    rows,
  };
  const relPath = `${ROUTING_REL}/preset-default-coverage.json`;
  writeJsonAtomic(path.join(ROOT, ...relPath.split('/')), out);
  console.log(JSON.stringify({ preset_default_rows: rows.length, matched, mismatched: rows.length - matched, evidence_path: relPath }));
}

/* -------------------------------------------------------------------------- */
/* media_speech: no model -> honest no-model evidence (no call possible)      */
/* -------------------------------------------------------------------------- */

function runMediaSpeech(reg) {
  const tier = reg.tiers.get('media_speech');
  const rel = `${ROUTING_REL}/trials/no_model--media_speech--tier-media_speech.json`;
  const abs = path.join(ROOT, ...rel.split('/'));
  const evidence = {
    schema: 'armywan.v5.routing.trial.v1',
    kind: 'tier_trial',
    status: 'not_applicable_no_model',
    ok: false,
    real: false,
    call_performed: false,
    evidence_kind: 'no_model_callable',
    source: 'registry_no_model',
    timestamp: new Date().toISOString(),
    model: null,
    provider: null,
    tier: 'media_speech',
    segment: null,
    reason: 'primary_null_no_model',
    detail: 'media_speech primary is null / UNVALIDATED: the registry defines no speech model, so no provider call is possible. TTS (if any) would be a separate provider decision; none is invented here.',
    input_digest: null,
    input_excerpt: null,
    output_excerpt: null,
    duration_ms: 0,
    usage: null,
    attempts: [],
    validation: null,
    escalation_triggered: false,
    fallback_triggered: false,
    cost_status: null,
    cost: { currency: reg.budgets.currency, billing_mode: null, provider_charge_amount: null, cost_status: 'NOT_APPLICABLE', estimated: null, basis: 'no model call' },
    budget_gate: null,
    registry: registrySnapshot(reg),
  };
  writeJsonAtomic(abs, evidence);
  // append to index once (idempotent guard on evidence_path)
  const idx = readJson(`${ROUTING_REL}/trials/index.json`);
  if (!(idx?.entries ?? []).some((e) => e.evidence_path === rel)) {
    appendIndex(`${ROUTING_REL}/trials`, {
      schema: 'armywan.v5.routing.trials_index.v1',
      entry: { model: null, tier: 'media_speech', kind: 'tier_trial', status: 'not_applicable_no_model', real: false, call_performed: false, evidence_path: rel },
      latestKey: null,
    });
  }
  console.log(JSON.stringify({ tier: 'media_speech', status: evidence.status, real: false, call_performed: false, evidence_path: rel }));
}

/* -------------------------------------------------------------------------- */
/* coverage summary                                                           */
/* -------------------------------------------------------------------------- */

function readJson(rel) {
  try { return JSON.parse(readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8')); } catch { return null; }
}

function runCoverage(reg) {
  const segIndex = readJson(`${SEGMENTS_REL}/index.json`);
  const trialsIndex = readJson(`${ROUTING_REL}/trials/index.json`);
  const escalation = readJson(`${ROUTING_REL}/escalation/real-escalation.json`);
  const fallback = readJson(`${ROUTING_REL}/fallback/real-fallback.json`);
  const presetCoverage = readJson(`${ROUTING_REL}/preset-default-coverage.json`);
  const segEntries = new Map((segIndex?.entries ?? []).map((e) => [e.segment, e]));

  const segments = reg.segments.map((seg) => {
    const e = segEntries.get(seg.id);
    const route = resolveRoute(reg, seg.id);
    return {
      id: seg.id, tier: seg.tier, primary: seg.primary, default: seg.default === true,
      preset_count: seg.preset_ids.length,
      status: e?.status ?? 'not_run',
      new_real_call: e?.new_real_call === true,
      evidence_path: e?.evidence_path ?? null,
      model: e?.model ?? null,
      duration_ms: e?.duration_ms ?? null,
      usage_total_tokens: e?.usage_total_tokens ?? null,
      escalation_triggered: e?.escalation_triggered === true,
      fallback_triggered: e?.fallback_triggered === true,
      signals: e?.signals ?? [],
      note: !e ? 'not run' : e.status === 'blocked' ? `budget gate blocked: ${e.reason}` : e.status === 'not_applicable_no_model' ? 'no model call by design (null/deterministic)' : null,
    };
  });

  // tier trials: pick the latest real trial file per tier from trials index
  const trialEntries = trialsIndex?.entries ?? [];
  const byTier = {};
  for (const tid of ['cheap', 'strong', 'vision', 'media_image', 'media_video', 'media_speech']) {
    const t = reg.tiers.get(tid);
    const modelIds = t?.primary ? [t.primary] : [];
    const related = trialEntries.filter((e) => e.tier === tid && (e.kind === 'tier_trial'));
    const latest = related.length ? related[related.length - 1] : null;
    byTier[tid] = {
      tier: tid, primary: t?.primary ?? null, gated: t?.gated ?? false,
      latest_trial: latest ? {
        evidence_path: latest.evidence_path, status: latest.status, real: latest.real, call_performed: latest.call_performed,
        model: latest.model, duration_ms: latest.duration_ms, usage_total_tokens: latest.usage_total_tokens,
        validation_pass: latest.validation_pass ?? null, source: latest.source, reason: latest.budget_reason ?? null,
      } : null,
      evidence_paths: related.map((e) => e.evidence_path),
    };
  }

  const presetRows = presetCoverage?.rows ?? [];
  const presetMatched = presetRows.filter((r) => r.match).length;
  const presetMismatches = presetRows.filter((r) => !r.match).map((r) => ({
    preset: r.preset,
    segment: r.segment,
    current_primary_model: r.primary_model ?? null,
    reused_smoke_selected_model: r.selected_model ?? null,
    reasons: r.mismatch_reasons ?? [],
    source: r.source,
    new_call: false,
    evidence_path: r.evidence_path,
  }));
  const segmentsNew = segments.filter((s) => s.new_real_call && s.status === 'completed').length;
  const segmentsBlocked = segments.filter((s) => s.status === 'blocked');
  const segmentsNoModel = segments.filter((s) => s.status === 'not_applicable_no_model');
  const withPrimary = segments.filter((s) => s.primary && s.status !== 'not_applicable_no_model');
  const withPrimaryCovered = withPrimary.filter((s) => s.new_real_call && s.status === 'completed').length;
  const withPrimaryBlocked = withPrimary.filter((s) => s.status === 'blocked').length;
  const probeGate = evaluateBudgetGate(reg, 'glm-5.3', { allowPaidFlag: false, founderApproval: false, maxTokens: 512, promptChars: 800 });

  const out = {
    schema: 'armywan.v5.routing.coverage.v1',
    generated_at: new Date().toISOString(),
    registry: registryInfo(reg),
    billing_caveat: {
      status: 'NOT_CONFIRMED',
      note: 'All trials in this round were small text calls made through the existing, user-authorised DSH credential BEFORE the billing investigation completed and BEFORE the final gating correction. At call time the provider route had not been verified as a Token Plan (sk-sp / token-plan) domain and could be pay-as-you-go. No subscription allowance is claimed; actual billing basis and charge are unverified. cost_status in every evidence file remains NOT_CONFIRMED. See final_gating: all 23 calls predate the conservative per_generation/gated=true correction; no provider calls were made afterwards.',
      billing_evidence: 'evidence/v5/routing/billing/',
    },
    final_gating: {
      applied_after_trials: true,
      registry_sha256: reg.sha256,
      registry_generated_at: reg.doc?.generated_at ?? null,
      note: 'After the billing investigation the registry was conservatively corrected (registry v' + (reg.doc?.registry_version ?? '?') + ', generated ' + (reg.doc?.generated_at ?? 'unknown') + ', sha256 ' + reg.sha256 + '): every model and provider is per_generation, gated=true, cost_status=NOT_CONFIRMED, allow_paid=false, per_generation_cap=0, per_task_cap=0. ALL real calls in this evidence set occurred BEFORE this gating correction; no provider call was made after it and none was made to regenerate this coverage. Under the final registry the budget gate blocks every model before any provider contact, so a rerun of routing-trial / segments / escalation / fallback is expected to be blocked (no spend). Historical evidence files keep the registry hash that was current when each call was made; the attempted gate probe below reflects the FINAL registry.',
      model_gate_probe: {
        model: 'glm-5.3', allowed: probeGate.allowed, decision: probeGate.decision,
        reason: probeGate.reason, reasons: probeGate.reasons,
        billing_mode: probeGate.billing_mode, cost_status: probeGate.cost_status,
      },
      models: [...reg.models.values()].map((m) => ({
        id: m.id, provider: m.provider, effective_billing_mode: m.effective_billing_mode,
        effective_cost_status: m.effective_cost_status ?? m.cost_status, gated: m.gated === true,
        media_kind: m.media_kind ?? null,
      })),
      providers: [...reg.providers.values()].map((p) => ({
        id: p.id, billing_mode: p.billing_mode ?? null, cost_status: p.cost_status ?? null,
      })),
      budgets: {
        allow_paid: reg.budgets.allow_paid, per_generation_cap: reg.budgets.per_generation_cap,
        per_task_cap: reg.budgets.per_task_cap, currency: reg.budgets.currency,
      },
    },
    totals: {
      routing_segments: segments.length,
      segments_with_new_real_primary_call: segmentsNew,
      segments_with_primary_model: withPrimary.length,
      segments_primary_covered_new_real: withPrimaryCovered,
      segments_primary_blocked_budget_gate: withPrimaryBlocked,
      segments_with_any_real_evidence: segments.filter((s) => s.new_real_call || (presetRows.some((r) => r.segment === s.id && r.match))).length,
      segments_blocked_by_budget_gate: segmentsBlocked.length,
      segments_no_model_by_design: segmentsNoModel.length,
      default_presets: Object.keys(reg.defaultSegmentByPreset).length,
      preset_default_rows_reused_real_smoke: presetMatched,
      preset_default_rows_new: 0,
    },
    tiers: byTier,
    segments,
    segment_gaps: {
      blocked: segmentsBlocked.map((s) => ({ segment: s.id, model: s.primary, reason: 'budget_gate', note: s.note })),
      no_model_by_design: segmentsNoModel.map((s) => ({ segment: s.id, tier: s.tier, note: s.note })),
      not_run: segments.filter((s) => s.status === 'not_run').map((s) => s.id),
    },
    escalation: escalation ? {
      triggered: escalation.escalation_triggered === true,
      ok: escalation.ok === true,
      status: escalation.status,
      segment: escalation.segment,
      primary_model: escalation.primary_model,
      escalation_target: escalation.escalation_target?.primary ?? null,
      final_model: escalation.final_model,
      signals: escalation.signals,
      attempts: (escalation.attempts ?? []).map((a) => ({ stage: a.stage, model: a.requested_model, ok: a.ok, http_status: a.http_status, validation_pass: a.validation?.pass ?? null, signals: a.validation?.signals ?? [] })),
      evidence_path: `${ROUTING_REL}/escalation/real-escalation.json`,
    } : null,
    fallback: fallback ? {
      triggered: fallback.fallback_triggered === true,
      ok: fallback.ok === true,
      status: fallback.status,
      segment: fallback.segment,
      primary_model: fallback.primary_model,
      fallback_model: fallback.fallback_model,
      final_model: fallback.final_model,
      failure_class: fallback.attempts?.[0]?.failure_class ?? null,
      evidence_path: `${ROUTING_REL}/fallback/real-fallback.json`,
    } : null,
    preset_defaults: {
      source: 'existing_real_smoke_reused',
      new_calls: 0,
      total: presetRows.length,
      matched: presetMatched,
      mismatched: presetRows.length - presetMatched,
      evidence_path: `${ROUTING_REL}/preset-default-coverage.json`,
      phase0_smoke: 'evidence/v5/phase0/runtime-smoke.json',
      mismatches: presetMismatches,
    },
    gaps: [
      'Billing caveat: all 23 headline successful provider responses (plus 1 rejected HTTP 404 fallback probe, 4 responses from two aborted escalation drills and earlier development probes) were made before the billing investigation completed and before the final gating correction, via the existing user-authorised DSH credential; whether they were Token Plan quota or pay-as-you-go is NOT_CONFIRMED. Actual charge is unverified; no subscription allowance is claimed.',
      'Final gating correction came AFTER all real calls: every model and provider is now per_generation/gated=true/cost NOT_CONFIRMED with allow_paid=false and caps 0. No new calls were made to regenerate evidence; a rerun under the final registry is expected to be blocked by the budget gate before provider contact.',
      'media_image (wan2.7-image-pro) and media_video (happywan) real trials are budget-gate blocked: cost_status=NOT_CONFIRMED, allow_paid=false, caps 0; no spend attempted (also gated under the final conservative registry).',
      'media_speech has no model (primary null / UNVALIDATED); no call possible.',
      'qa_program_review is a deterministic pseudo-tier and calls no model by design.',
      `Preset default coverage after the final registry change is ${presetMatched}/${presetRows.length} matched: ${presetMismatches.length} mismatch${presetMismatches.length === 1 ? '' : 'es'} (${presetMismatches.map((m) => `${m.preset} -> ${m.segment}: phase0 reused smoke selected ${m.reused_smoke_selected_model} but current primary is ${m.current_primary_model ?? 'null'}`).join('; ') || 'none'}). Reused phase0 calls are prior evidence only (no token usage recorded there); 0 new DSH-preset-bound calls were made.`,
      'New direct-provider primary-model coverage remains 16/20 segments from the pre-correction calls (evidence/v5/routing/segments/); after the final registry change no new real calls were made.',
    ],
  };
  const relPath = `${ROUTING_REL}/coverage.json`;
  writeJsonAtomic(path.join(ROOT, ...relPath.split('/')), out);
  console.log(JSON.stringify({ evidence_path: relPath, totals: out.totals, escalation: out.escalation, fallback: out.fallback }, null, 0));
}

/* -------------------------------------------------------------------------- */

async function main() {
  const command = process.argv[2];
  const values = argValues();
  const reg = openRegistry();
  if (command === 'segments') {
    await runSegments(reg, { ids: values.ids ?? null });
  } else if (command === 'escalation') {
    await runEscalation(reg, { segmentId: values.segment ?? 'researcher_extract' });
  } else if (command === 'fallback') {
    await runFallback(reg, { segmentId: values.segment ?? 'researcher_synthesis' });
  } else if (command === 'reuse-smoke') {
    runReuseSmoke(reg);
  } else if (command === 'media-speech') {
    runMediaSpeech(reg);
  } else if (command === 'coverage') {
    runCoverage(reg);
  } else {
    console.error('Usage: node tools/routing-trials-runner.mjs <segments|escalation|fallback|reuse-smoke|coverage> [--ids a,b] [--segment id]');
    process.exitCode = 4;
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: bounded(redactSecrets(error?.message ?? String(error)), 500) }));
  process.exitCode = 1;
});
