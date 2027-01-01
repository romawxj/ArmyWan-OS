/**
 * ArmyWan v5 routing-trials unit tests (node --test).
 *
 * Pure logic tests use injected fake invokers — they write no evidence. The
 * evidence-integrity tests at the bottom scan the real evidence this task
 * produced under evidence/v5/routing/ and assert no secrets / no synthetic
 * claims are present. Those tests only read files.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  EVIDENCE_ROOT, FORBIDDEN_EVIDENCE_MARKERS, GROUNDED_QA_MATERIAL, ROOT, TRIAL_PROMPTS,
  digestInput, evaluateBudgetGate, evidenceSafetyProblems, loadModelRegistry,
  redactSecrets, resolveProviderCredential, resolveRoute, runRoute, sha256Hex,
  validateGroundedQa, validateStructuredProbe, validateVisionProof,
} from '../tools/routing-engine.mjs';

const reg = loadModelRegistry();

function goodGrounded() {
  const quotes = {
    C3: '预算已使用 18.4 万元，剩余 6.6 万元',
    C5: '其中云资源占比 42%',
    C6: '负责人：林澈；验收人为周岚',
  };
  return JSON.stringify({
    schema: 'armywan.routing.grounded_qa.v1',
    answers: GROUNDED_QA_MATERIAL.claims.map((c) => ({
      id: c.id,
      verdict: c.verdict,
      quote: c.verdict === 'supported' ? quotes[c.id] : null,
      confidence: 0.96,
    })),
  });
}

function badGrounded() {
  // A plausible but wrong cheap answer: marks C5 unsupported (hallucinated) and
  // gives no supporting quotes. Valid JSON, fails the grounded-QA validator.
  return JSON.stringify({
    schema: 'armywan.routing.grounded_qa.v1',
    answers: GROUNDED_QA_MATERIAL.claims.map((c) => ({ id: c.id, verdict: 'unsupported', quote: null, confidence: 0.9 })),
  });
}

const GOOD_STRUCTURED = JSON.stringify({ ok: true, sum: 5, lang: 'zh', echo: '路由试跑成功' });

function makeInvoker(script, calls = []) {
  return async (modelId, meta) => {
    calls.push({ modelId, stage: meta.stage, attempt: meta.attempt });
    const entry = typeof script === 'function' ? script(modelId, meta) : script[modelId];
    if (!entry) throw new Error(`unexpected model call ${modelId} (${meta.stage})`);
    return typeof entry === 'function' ? entry(modelId, meta) : entry;
  };
}

function ok(text) {
  return { ok: true, http_status: 200, text, duration_ms: 5, usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 } };
}
function fail(failure_class = 'model_unavailable', http_status = 404) {
  return { ok: false, failure_class, http_status, duration_ms: 5, usage: null, error_excerpt: 'simulated transport failure (unit test only)' };
}

/* ------------------------------------------------------------------ */
/* registry + routing table                                           */
/* ------------------------------------------------------------------ */

test('registry loads: 20 routing segments, 35 preset default segments, hard escalation cap', () => {
  assert.equal(reg.segments.length, 20);
  assert.equal(Object.keys(reg.defaultSegmentByPreset).length, 35);
  for (const seg of reg.segments) {
    if (seg.escalation) assert.ok(seg.max_escalations <= 1, `${seg.id} max_escalations must be <= 1`);
  }
  assert.equal(reg.tiers.get('cheap').primary, 'deepseek-v4.1-flash-1214');
  assert.equal(reg.tiers.get('strong').primary, 'glm-5.3');
  assert.equal(reg.tiers.get('vision').primary, 'qwen3.8-flash');
  assert.deepEqual(reg.tiers.get('strong').fallback, ['deepseek-v4.1-flash-1214']);
});

test('route selection: cheap primary escalates to the strong segment; strong has same-tier fallback', () => {
  const r = resolveRoute(reg, 'researcher_extract');
  assert.equal(r.primary, 'deepseek-v4.1-flash-1214');
  assert.equal(r.escalation?.primary, 'glm-5.3');
  assert.equal(r.max_escalations, 1);
  assert.ok(r.escalate_on.includes('citation_missing'));
  const s = resolveRoute(reg, 'researcher_synthesis');
  assert.equal(s.primary, 'glm-5.3');
  assert.deepEqual(s.fallback, ['deepseek-v4.1-flash-1214']);
  assert.equal(s.escalation, null);
  assert.ok(reg.models.get(s.fallback[0]).tiers.includes('strong'));
  // every fallback stays in the same tier (same_tier_only policy)
  for (const seg of reg.segments) {
    for (const fb of seg.fallback ?? []) assert.ok(reg.models.get(fb).tiers.includes(seg.tier), `${seg.id} fallback crosses tiers`);
  }
});

test('route selection: deterministic and null-primary segments call no model', () => {
  const det = resolveRoute(reg, 'qa_program_review');
  assert.equal(det.calls_model, false);
  assert.equal(det.primary, null);
  const speech = resolveRoute(reg, 'producer_speech');
  assert.equal(speech.calls_model, false);
  assert.equal(speech.primary, null);
  assert.equal(resolveRoute(reg, 'producer_image').primary, 'wan2.7-image-pro');
  assert.equal(resolveRoute(reg, 'producer_video').primary, 'happywan');
});

test('preset default mapping points at a segment listing that preset; dc-12 now defaults to deterministic qa_program_review', () => {
  for (const [preset, segmentId] of Object.entries(reg.defaultSegmentByPreset)) {
    const seg = reg.segmentsById.get(segmentId);
    assert.ok(seg, `mapped segment ${segmentId} exists for ${preset}`);
    assert.ok(seg.preset_ids.includes(preset), `${preset} listed in ${segmentId}.preset_ids`);
  }
  assert.equal(reg.defaultSegmentByPreset['ai-steward'], 'steward_planning');
  assert.equal(reg.defaultSegmentByPreset['dc-12'], 'qa_program_review');
  const dc12 = resolveRoute(reg, 'qa_program_review');
  assert.equal(dc12.tier, 'deterministic');
  assert.equal(dc12.calls_model, false);
  assert.equal(dc12.primary, null);
  // only a semantic dispute escalates the deterministic default to strong review
  assert.equal(dc12.escalation?.primary, 'glm-5.3');
});

/* ------------------------------------------------------------------ */
/* budget gate                                                        */
/* ------------------------------------------------------------------ */

test('final conservative registry gates all five models: per_generation, gated, NOT_CONFIRMED, allow_paid=false, caps 0', () => {
  assert.equal(reg.models.size, 5);
  for (const modelId of reg.models.keys()) {
    const model = reg.models.get(modelId);
    assert.equal(model.effective_billing_mode, 'per_generation', `${modelId} billing mode`);
    assert.equal(model.effective_cost_status, 'NOT_CONFIRMED', `${modelId} cost status`);
    assert.equal(model.gated, true, `${modelId} gated`);
    const gate = evaluateBudgetGate(reg, modelId, { allowPaidFlag: false, founderApproval: false, maxTokens: 512, promptChars: 100 });
    assert.equal(gate.allowed, false, `${modelId} must be blocked: ${gate.reasons.join(',')}`);
    assert.equal(gate.decision, 'block');
    assert.equal(gate.billing_mode, 'per_generation');
    for (const reason of ['paid_or_media_model_gated', 'cost_status_not_confirmed', 'allow_paid_false', 'cap_zero']) {
      assert.ok(gate.reasons.includes(reason), `${modelId} should include ${reason}: ${gate.reasons.join(',')}`);
    }
  }
  for (const provider of reg.providers.values()) {
    assert.equal(provider.billing_mode, 'per_generation', `${provider.id} provider billing_mode`);
    assert.equal(provider.cost_status, 'NOT_CONFIRMED', `${provider.id} provider cost_status`);
  }
  assert.equal(reg.budgets.allow_paid, false);
  assert.equal(reg.budgets.per_generation_cap, 0);
  assert.equal(reg.budgets.per_task_cap, 0);
});

test('final registry blocks small text trials too — even with allowPaidFlag + founderApproval (cost NOT_CONFIRMED, caps 0)', () => {
  for (const model of ['deepseek-v4.1-flash-1214', 'glm-5.3', 'qwen3.8-flash']) {
    const gate = evaluateBudgetGate(reg, model, { allowPaidFlag: false, founderApproval: false, maxTokens: 512, promptChars: 800 });
    assert.equal(gate.allowed, false, `${model} small text trial is gated now: ${gate.reasons.join(',')}`);
    assert.equal(gate.decision, 'block');
    for (const reason of ['paid_or_media_model_gated', 'cost_status_not_confirmed', 'allow_paid_false', 'cap_zero']) {
      assert.ok(gate.reasons.includes(reason), `${model} should include ${reason}: ${gate.reasons.join(',')}`);
    }
    assert.notEqual(gate.reason, 'subscription_quota_small_text_trial_allowed');
    // The old text allowance cannot be forced back on: budgets.allow_paid is false,
    // cost is NOT_CONFIRMED and caps are 0, so caller flags cannot open the gate.
    const forced = evaluateBudgetGate(reg, model, { allowPaidFlag: true, founderApproval: true, maxTokens: 512, promptChars: 800 });
    assert.equal(forced.allowed, false, `${model} stays blocked with allowPaidFlag+founderApproval`);
    assert.ok(forced.reasons.includes('cost_status_not_confirmed'));
    assert.ok(forced.reasons.includes('allow_paid_false'));
    assert.ok(forced.reasons.includes('cap_zero'));
  }
});

function legacyTrialAllowanceReg(base) {
  // Pure unit-test fixture: NOT loaded from disk, writes no evidence, makes no call.
  // Reproduces the pre-correction shape (text models on subscription_quota, not gated)
  // so the small-call envelope guard can still be tested after the final registry moved
  // every model to per_generation + gated=true.
  const models = new Map(base.models);
  for (const id of ['deepseek-v4.1-flash-1214', 'glm-5.3', 'qwen3.8-flash']) {
    models.set(id, { ...models.get(id), effective_billing_mode: 'subscription_quota', gated: false });
  }
  return { ...base, models };
}

test('gate ordering: final gated registry short-circuits oversized trials; the small-call envelope is still enforced for a synthetic un-gated subscription_quota fixture', () => {
  // Under the final registry EVERY model is gated, so the trial_not_small reasons are
  // unreachable (the gate returns gating reasons first). Assert the actual safety
  // outcome (blocked) and do NOT demand a reason that cannot be reached.
  const gatedBig = evaluateBudgetGate(reg, 'glm-5.3', { allowPaidFlag: false, maxTokens: 9000, promptChars: 800 });
  assert.equal(gatedBig.allowed, false);
  assert.equal(gatedBig.reasons.includes('trial_not_small:max_tokens'), false, 'trial envelope check sits behind the gating branch');
  assert.ok(gatedBig.reasons.includes('paid_or_media_model_gated'));
  // Media stays blocked even if caller passes allowPaid + founder approval, because
  // cost is NOT_CONFIRMED and caps are 0.
  const paid = evaluateBudgetGate(reg, 'happywan', { allowPaidFlag: true, founderApproval: true, maxTokens: 256, promptChars: 100 });
  assert.equal(paid.allowed, false);
  assert.ok(paid.reasons.includes('cost_status_not_confirmed'));

  // Synthetic fixture ONLY (never from the registry; no network, no evidence): the
  // pre-correction subscription_quota text shape. The envelope reasons are reachable
  // there and still enforced.
  const legacy = legacyTrialAllowanceReg(reg);
  const small = evaluateBudgetGate(legacy, 'deepseek-v4.1-flash-1214', { maxTokens: 512, promptChars: 800 });
  assert.equal(small.allowed, true);
  assert.equal(small.reason, 'subscription_quota_small_text_trial_allowed');
  const tooBig = evaluateBudgetGate(legacy, 'glm-5.3', { allowPaidFlag: false, maxTokens: 9000, promptChars: 800 });
  assert.equal(tooBig.allowed, false);
  assert.ok(tooBig.reasons.includes('trial_not_small:max_tokens'));
  const tooLong = evaluateBudgetGate(legacy, 'deepseek-v4.1-flash-1214', { allowPaidFlag: false, maxTokens: 256, promptChars: 9000 });
  assert.equal(tooLong.allowed, false);
  assert.ok(tooLong.reasons.includes('trial_not_small:prompt_chars'));
  // Defense in depth: even in this synthetic shape, gated models and media models
  // mislabeled as text/subscription_quota cannot enter the allowance branch.
  const gatedSubModels = new Map(legacy.models);
  gatedSubModels.set('glm-5.3', { ...gatedSubModels.get('glm-5.3'), gated: true });
  const gatedSub = evaluateBudgetGate({ ...legacy, models: gatedSubModels }, 'glm-5.3', { maxTokens: 512, promptChars: 800 });
  assert.equal(gatedSub.allowed, false);
  assert.ok(gatedSub.reasons.includes('paid_or_media_model_gated'));
  const mislabeledModels = new Map(legacy.models);
  mislabeledModels.set('happywan', { ...mislabeledModels.get('happywan'), is_text: true, effective_billing_mode: 'subscription_quota', gated: false, media_kind: 'video' });
  const mislabeled = evaluateBudgetGate({ ...legacy, models: mislabeledModels }, 'happywan', { maxTokens: 256, promptChars: 100 });
  assert.equal(mislabeled.allowed, false);
  assert.ok(mislabeled.reasons.includes('paid_or_media_model_gated'));
});

/* ------------------------------------------------------------------ */
/* escalation behaviour                                               */
/* ------------------------------------------------------------------ */

test('escalate once: cheap primary fails grounded QA -> strong target called once -> succeeds', async () => {
  const route = resolveRoute(reg, 'researcher_extract');
  const calls = [];
  const invoke = makeInvoker({
    'deepseek-v4.1-flash-1214': ok(badGrounded()),
    'glm-5.3': ok(goodGrounded()),
  }, calls);
  const result = await runRoute({ route, invoke, validate: (t) => validateGroundedQa(t, GROUNDED_QA_MATERIAL) });
  assert.equal(result.status, 'completed');
  assert.equal(result.escalation_triggered, true);
  assert.equal(result.escalated, true);
  assert.equal(result.escalation_count, 1);
  assert.equal(result.max_escalations, 1);
  assert.equal(result.final_model, 'glm-5.3');
  assert.deepEqual(calls.map((c) => c.modelId), ['deepseek-v4.1-flash-1214', 'glm-5.3']);
  const first = result.attempts[0];
  assert.equal(first.stage, 'primary');
  assert.equal(first.ok, true);
  assert.equal(first.validation.pass, false);
  assert.ok(first.validation.signals.includes('citation_missing'));
  assert.equal(result.attempts[1].stage, 'escalation');
  assert.equal(result.attempts[1].validation.pass, true);
  assert.equal(result.validated_failures.length, 1);
  assert.equal(result.signals.includes('citation_missing'), true);
});

test('max 1 escalation: if the strong call also fails quality, stop — no third call, no extra spend', async () => {
  const route = resolveRoute(reg, 'researcher_extract');
  const calls = [];
  const invoke = makeInvoker({
    'deepseek-v4.1-flash-1214': ok(badGrounded()),
    'glm-5.3': ok(badGrounded()),
  }, calls);
  const result = await runRoute({ route, invoke, validate: (t) => validateGroundedQa(t, GROUNDED_QA_MATERIAL) });
  assert.equal(result.status, 'stopped_escalation_exhausted');
  assert.equal(result.escalation_triggered, true);
  assert.equal(result.escalation_count, 1);
  assert.equal(result.max_escalations, 1);
  assert.deepEqual(calls.map((c) => c.modelId), ['deepseek-v4.1-flash-1214', 'glm-5.3']);
  assert.equal(result.attempts.length, 2);
  assert.equal(result.final_model, null);
  assert.equal(result.validated_failures.length, 2);
});

test('escalation target can fall back once to a healthy same-tier model when its call fails transport', async () => {
  const route = resolveRoute(reg, 'researcher_extract');
  const calls = [];
  const invoke = makeInvoker({
    'deepseek-v4.1-flash-1214': (modelId, meta) => (meta.stage === 'primary' ? ok(badGrounded()) : ok(goodGrounded())),
    'glm-5.3': fail('model_unavailable', 404),
  }, calls);
  const result = await runRoute({ route, invoke, validate: (t) => validateGroundedQa(t, GROUNDED_QA_MATERIAL) });
  assert.equal(result.status, 'completed');
  assert.equal(result.escalation_triggered, true);
  assert.equal(result.escalation_count, 1);
  assert.equal(result.final_model, 'deepseek-v4.1-flash-1214');
  assert.deepEqual(calls.map((c) => [c.stage, c.modelId]), [
    ['primary', 'deepseek-v4.1-flash-1214'],
    ['escalation', 'glm-5.3'],
    ['escalation_fallback', 'deepseek-v4.1-flash-1214'],
  ]);
  assert.equal(result.attempts.length, 3);
});

test('quality failure with an empty escalation whitelist stops without escalating', async () => {
  const base = resolveRoute(reg, 'researcher_synthesis');
  const route = { ...base, escalate_on: [], escalation: { primary: 'deepseek-v4.1-flash-1214', fallback: [], max_escalations: 1 }, max_escalations: 1 };
  const calls = [];
  const invoke = makeInvoker({ 'glm-5.3': ok(badGrounded()) }, calls);
  const result = await runRoute({ route, invoke, validate: (t) => validateGroundedQa(t, GROUNDED_QA_MATERIAL) });
  assert.equal(result.status, 'stopped_signal_not_escalatable');
  assert.equal(result.escalation_triggered, false);
  assert.deepEqual(calls.map((c) => c.modelId), ['glm-5.3']);
});

test('escalation cap is clamped to 1 even if a caller asks for more', async () => {
  const route = resolveRoute(reg, 'researcher_extract');
  const calls = [];
  const invoke = makeInvoker({
    'deepseek-v4.1-flash-1214': ok(badGrounded()),
    'glm-5.3': ok(badGrounded()),
  }, calls);
  const result = await runRoute({ route, invoke, validate: (t) => validateGroundedQa(t, GROUNDED_QA_MATERIAL), maxEscalations: 5 });
  assert.equal(result.max_escalations, 1);
  assert.equal(result.escalation_count, 1);
  assert.equal(calls.length, 2);
  assert.equal(result.status, 'stopped_escalation_exhausted');
});

test('a non-whitelisted validation signal is not escalated', async () => {
  const base = resolveRoute(reg, 'research_extract') ?? resolveRoute(reg, 'researcher_extract');
  const route = { ...base, escalate_on: ['citation_missing'], escalation: { primary: 'glm-5.3', fallback: [], max_escalations: 1 } };
  const calls = [];
  const invoke = makeInvoker({ 'deepseek-v4.1-flash-1214': ok('not json at all') }, calls);
  const result = await runRoute({ route, invoke, validate: (t) => validateGroundedQa(t, GROUNDED_QA_MATERIAL) });
  assert.equal(result.status, 'stopped_signal_not_escalatable');
  assert.equal(result.escalation_triggered, false);
  assert.deepEqual(calls.map((c) => c.modelId), ['deepseek-v4.1-flash-1214']);
});

/* ------------------------------------------------------------------ */
/* fallback behaviour                                                 */
/* ------------------------------------------------------------------ */

test('same-tier fallback: primary transport failure -> fallback real success -> task completes', async () => {
  const route = resolveRoute(reg, 'researcher_synthesis');
  const calls = [];
  const invoke = makeInvoker({
    'glm-5.3': fail('model_unavailable', 404),
    'deepseek-v4.1-flash-1214': ok(GOOD_STRUCTURED),
  }, calls);
  const result = await runRoute({ route, invoke, validate: validateStructuredProbe });
  assert.equal(result.status, 'completed');
  assert.equal(result.fallback_triggered, true);
  assert.equal(result.fallback_used, true);
  assert.equal(result.escalation_triggered, false);
  assert.equal(result.final_model, 'deepseek-v4.1-flash-1214');
  assert.deepEqual(calls.map((c) => c.stage), ['primary', 'fallback']);
  assert.equal(result.attempts[0].ok, false);
  assert.equal(result.attempts[0].failure_class, 'model_unavailable');
  assert.equal(result.attempts[1].ok, true);
  assert.equal(result.attempts[1].validation.pass, true);
});

test('all candidates fail -> failed_all_candidates, no escalation retry loop', async () => {
  const route = resolveRoute(reg, 'researcher_synthesis');
  const calls = [];
  const invoke = makeInvoker({
    'glm-5.3': fail('model_unavailable', 404),
    'deepseek-v4.1-flash-1214': fail('timeout', null),
  }, calls);
  const result = await runRoute({ route, invoke, validate: validateStructuredProbe });
  assert.equal(result.status, 'failed_all_candidates');
  assert.equal(result.escalation_triggered, false);
  assert.deepEqual(calls.map((c) => c.stage), ['primary', 'fallback']);
  assert.equal(result.final_model, null);
});

test('fallback success is still validated (bad fallback output does not silently pass)', async () => {
  const route = resolveRoute(reg, 'researcher_synthesis');
  const invoke = makeInvoker({
    'glm-5.3': fail('model_unavailable', 404),
    'deepseek-v4.1-flash-1214': ok('{"ok":true,"sum":4,"lang":"zh"}'),
  });
  const result = await runRoute({ route, invoke, validate: validateStructuredProbe });
  // no escalate_on for the strong segment: a bad fallback answer stops here (no extra call)
  assert.equal(result.status, 'stopped_quality_failure');
  assert.equal(result.fallback_triggered, true);
  assert.equal(result.final_model, null);
  assert.equal(result.escalation_triggered, false);
});

/* ------------------------------------------------------------------ */
/* validators + digests + redaction                                   */
/* ------------------------------------------------------------------ */

test('validators distinguish good vs bad answers without network', () => {
  assert.equal(validateGroundedQa(goodGrounded(), GROUNDED_QA_MATERIAL).pass, true);
  const bad = validateGroundedQa(badGrounded(), GROUNDED_QA_MATERIAL);
  assert.equal(bad.pass, false);
  assert.ok(bad.signals.includes('qa_failed'));
  assert.equal(validateStructuredProbe(GOOD_STRUCTURED).pass, true);
  assert.equal(validateStructuredProbe('{"ok":true,"sum":4,"lang":"zh"}').pass, false);
  assert.equal(validateVisionProof('{"code":"ARMYWAN-7429","shape":"circle","color":"red"}', { code: 'ARMYWAN-7429', shape: 'circle', color: 'red' }).pass, true);
  assert.equal(validateVisionProof('{"code":"ARMYWAN-0000","shape":"circle","color":"red"}', { code: 'ARMYWAN-7429', shape: 'circle', color: 'red' }).pass, false);
});

test('digests are deterministic and do not embed inputs', () => {
  const prompt = '{"ok":true,"sum":5,"lang":"zh"} secret-ish prompt text';
  const d1 = digestInput({ prompt });
  const d2 = digestInput({ prompt });
  assert.equal(d1, d2);
  assert.match(d1, /^sha256:[0-9a-f]{64}$/);
  assert.equal(d1, `sha256:${sha256Hex(prompt)}`);
  assert.notEqual(digestInput({ prompt }), digestInput({ prompt: prompt + 'x' }));
  const imgSha = 'a'.repeat(64);
  const withImg = digestInput({ prompt, imageSha256: imgSha });
  assert.equal(withImg, `sha256:${sha256Hex(`${prompt}\n--image-sha256--\n${imgSha}`)}`);
  assert.notEqual(withImg, digestInput({ prompt }));
});

test('redactSecrets strips API keys/bearer tokens from failure text', () => {
  const secret = 'sk-' + 'abcdef0123456789'.repeat(2);
  const out = redactSecrets(`failed with Authorization: Bearer ${secret} and key ${secret}`, [secret]);
  assert.equal(out.includes(secret), false);
  assert.match(out, /\[REDACTED/);
});

test('evidenceSafetyProblems flags synthetic claims and leaked secrets', () => {
  const problems1 = evidenceSafetyProblems({ real: true, status: 'completed', note: 'SYNTHETIC sample' });
  assert.ok(problems1.length > 0);
  const problems2 = evidenceSafetyProblems({ real: true, evidence_kind: 'new_real_provider_call', status: 'completed', attempts: [{ ok: true, http_status: 200 }], leak: 'Bearer ' + 'sk-' + '1234567890abcdef' });
  assert.ok(problems2.some((p) => p.includes('secret') || p.includes('api') || p.includes('token')));
  // a clean real evidence object passes
  const problems3 = evidenceSafetyProblems({ real: true, evidence_kind: 'new_real_provider_call', status: 'completed', call_performed: true, attempts: [{ ok: true, http_status: 200 }] });
  assert.deepEqual(problems3, []);
});

/* ------------------------------------------------------------------ */
/* CLI sanity (no network; help only)                                 */
/* ------------------------------------------------------------------ */

test('routing-trial CLI --help exits 0 and documents the portal-facing flags', () => {
  const out = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'routing-trial.mjs'), '--help'], { encoding: 'utf8', cwd: ROOT, timeout: 20000 });
  assert.equal(out.status, 0);
  assert.match(out.stdout, /--model/);
  assert.match(out.stdout, /--segment/);
  assert.match(out.stdout, /portal/i);
});

test('coverage metadata is bound to the final registry and records the post-trial gating correction honestly', () => {
  const cov = JSON.parse(readFileSync(path.join(ROOT, 'evidence/v5/routing/coverage.json'), 'utf8'));
  const preset = JSON.parse(readFileSync(path.join(ROOT, 'evidence/v5/routing/preset-default-coverage.json'), 'utf8'));
  assert.equal(cov.registry.sha256, reg.sha256, 'coverage.json registry sha256 must match the current registry');
  assert.equal(preset.registry.sha256, reg.sha256, 'preset-default-coverage.json registry sha256 must match the current registry');
  assert.equal(cov.final_gating.applied_after_trials, true);
  assert.equal(cov.final_gating.model_gate_probe.allowed, false);
  assert.ok(cov.final_gating.model_gate_probe.reasons.includes('paid_or_media_model_gated'));
  assert.equal(cov.final_gating.models.length, 5);
  for (const model of cov.final_gating.models) {
    assert.equal(model.effective_billing_mode, 'per_generation');
    assert.equal(model.gated, true);
    assert.equal(model.effective_cost_status, 'NOT_CONFIRMED');
  }
  assert.equal(cov.totals.preset_default_rows_reused_real_smoke, 34);
  assert.equal(cov.preset_defaults.matched, 34);
  assert.equal(cov.preset_defaults.mismatched, 1);
  assert.equal(cov.preset_defaults.mismatches[0].preset, 'dc-12');
  assert.equal(cov.preset_defaults.mismatches[0].segment, 'qa_program_review');
  assert.equal(cov.totals.segments_with_new_real_primary_call, 16);
});

/* ------------------------------------------------------------------ */
/* real evidence integrity (read-only scan of evidence/v5/routing)     */
/* ------------------------------------------------------------------ */

function walkJson(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) files.push(...walkJson(abs));
    else if (name.endsWith('.json')) files.push(abs);
  }
  return files;
}

test('evidence integrity: real-evidence files exist, carry provider proof fields, and contain no secrets or synthetic markers', () => {
  const files = walkJson(EVIDENCE_ROOT);
  assert.ok(files.length >= 20, `expected real routing evidence under ${EVIDENCE_ROOT}, found ${files.length} json files`);

  // Collect actual credential values without printing them.
  const secrets = [];
  for (const [env] of Object.entries({ QWEN_TOKEN_PLAN_CN_API_KEY: 1, QWEN_HAPPYWAN_API_KEY: 1 })) {
    if (process.env[env]) secrets.push(process.env[env]);
  }
  // read-only helper; only invoked if the store exists
  for (const providerId of ['qwen-token-plan-cn', 'happywan']) {
    const cred = resolveProviderCredential(providerId, reg);
    if (cred.ok) secrets.push(cred.key);
  }
  // A local workstation has the provider credential, so the exact value can
  // be checked for absence.  A clean CI checkout has no credential store and
  // no key env var; do not make portable evidence checks depend on one.  The
  // generic key-shaped token regex below still runs everywhere.

  const perCallFiles = [];
  for (const abs of files) {
    const raw = readFileSync(abs, 'utf8');
    let doc;
    try { doc = JSON.parse(raw); } catch { assert.fail(`invalid JSON evidence file ${abs}`); }
    for (const marker of FORBIDDEN_EVIDENCE_MARKERS) {
      assert.equal(raw.includes(marker), false, `${path.basename(abs)} contains forbidden marker ${marker}`);
    }
    for (const secret of secrets) {
      if (secret && secret.length > 8) assert.equal(raw.includes(secret), false, `${path.basename(abs)} leaks a provider credential`);
    }
    assert.equal(/sk-[A-Za-z0-9]{12,}/.test(raw), false, `${path.basename(abs)} contains a key-like token`);

    const rel = path.relative(ROOT, abs).replaceAll('\\', '/');
    if (/(^|\/)(trials|segments|escalation|fallback)\/[^/]+\.json$/.test(rel) && !rel.endsWith('index.json')) {
      perCallFiles.push({ rel, doc });
      if (doc.real === true) {
        assert.equal(doc.call_performed, true, `${rel} real evidence must have call_performed=true`);
        assert.ok(Array.isArray(doc.attempts) ? doc.attempts.length > 0 || doc.kind === 'tier_trial' && doc.http_status === 200 : true, `${rel} real evidence must record attempts/http proof`);
        assert.match(doc.evidence_kind ?? '', /new_real_provider_call/, `${rel} must be labeled new real provider call`);
        assert.equal(doc.source, 'new_real_call', `${rel} source must be new_real_call`);
      } else {
        assert.equal(doc.call_performed, false, `${rel} non-real evidence must have call_performed=false`);
        assert.ok(['blocked', 'not_applicable_no_model', 'credential_missing', 'skipped'].includes(doc.status), `${rel} non-real status is honest: ${doc.status}`);
      }
    }
  }
  assert.ok(perCallFiles.length >= 20, `expected per-call evidence files, found ${perCallFiles.length}`);
  assert.ok(perCallFiles.some((f) => f.doc.real === true && f.doc.model === 'deepseek-v4.1-flash-1214'));
  assert.ok(perCallFiles.some((f) => f.doc.real === true && f.doc.model === 'glm-5.3'));
  assert.ok(perCallFiles.some((f) => f.doc.real === true && f.doc.model === 'qwen3.8-flash'));
});

test('evidence integrity: escalation and fallback drills were actually triggered and completed', () => {
  const esc = JSON.parse(readFileSync(path.join(EVIDENCE_ROOT, 'escalation', 'real-escalation.json'), 'utf8'));
  assert.equal(esc.escalation_triggered, true);
  assert.equal(esc.ok, true);
  assert.equal(esc.status, 'completed');
  assert.equal(esc.max_escalations, 1);
  assert.equal(esc.escalation_count, 1);
  assert.equal(esc.attempts.length, 2);
  assert.equal(esc.attempts[0].stage, 'primary');
  assert.equal(esc.attempts[0].validation.pass, false);
  assert.ok(esc.attempts[0].validation.signals.length > 0);
  assert.ok(esc.attempts[0].validation.signals.some((s) => ['low_confidence', 'citation_missing', 'qa_failed', 'schema_invalid'].includes(s)));
  assert.equal(esc.attempts[1].stage, 'escalation');
  assert.equal(esc.attempts[1].validation.pass, true);
  assert.notEqual(esc.attempts[0].requested_model, esc.attempts[1].requested_model);

  const fb = JSON.parse(readFileSync(path.join(EVIDENCE_ROOT, 'fallback', 'real-fallback.json'), 'utf8'));
  assert.equal(fb.fallback_triggered, true);
  assert.equal(fb.ok, true);
  assert.equal(fb.status, 'completed');
  assert.equal(fb.attempts.length, 2);
  assert.equal(fb.attempts[0].ok, false);
  assert.ok(fb.attempts[0].http_status >= 400 || fb.attempts[0].failure_class);
  assert.equal(fb.attempts[1].ok, true);
  assert.equal(fb.attempts[1].validation.pass, true);
  assert.equal(fb.model, fb.fallback_model);
  assert.equal(fb.attempts[1].intended_model, fb.fallback_model);
});

test('evidence integrity: media trials are honest blocked/no-model evidence, never claimed as real', () => {
  const trialsDir = path.join(EVIDENCE_ROOT, 'trials');
  const files = existsSync(trialsDir) ? readdirSync(trialsDir).filter((f) => f.endsWith('.json') && f !== 'index.json') : [];
  const blocked = files.map((f) => JSON.parse(readFileSync(path.join(trialsDir, f), 'utf8'))).filter((d) => d.status === 'blocked');
  assert.ok(blocked.length >= 2, 'expected blocked media image/video trial evidence');
  for (const b of blocked) {
    assert.equal(b.real, false);
    assert.equal(b.call_performed, false);
    assert.equal(b.evidence_kind, 'budget_gate_blocked_no_call');
    assert.ok(b.budget_gate && b.budget_gate.allowed === false);
  }
  assert.ok(blocked.some((b) => b.model === 'wan2.7-image-pro'));
  assert.ok(blocked.some((b) => b.model === 'happywan'));
});
