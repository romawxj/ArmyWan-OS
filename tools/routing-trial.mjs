#!/usr/bin/env node
/**
 * ArmyWan v5 routing trial CLI — Portal's "一键真实试跑一次" backend hook.
 *
 *   node tools/routing-trial.mjs --model <id> [--segment <id>] [--tier <id>]
 *                                [--reason <text>] [--allow-paid] [--founder-approval]
 *
 * Performs ONE genuine small call for that model through the provider's
 * OpenAI-compatible HTTP endpoint (credential resolved from env or the local
 * DSH credential store; never printed), or refuses before any network call if
 * the deterministic budget gate blocks it.
 *
 * stdout is exactly one JSON object. Exit codes: 0 completed real call,
 * 2 real call/credential failure, 3 budget-gate blocked, 4 invalid request.
 * Evidence JSON is written under evidence/v5/routing/trials/ and indexed in
 * evidence/v5/routing/trials/index.json.
 */
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  TRIAL_PROMPTS, VISION_EXPECTED, VISION_FIXTURE_REL, ROOT,
  bounded, callProviderChat, credentialStorePath, digestInput, evaluateBudgetGate,
  evidenceSafetyProblems, loadModelRegistry, redactSecrets, registrySnapshot,
  resolveProviderCredential, sha256File, sha256Hex, slug, tierForModel,
  validateSegmentResponse, validateStructuredProbe, validateVisionProof, segmentPrompt,
} from './routing-engine.mjs';
import { appendIndex, trialEvidenceRel, uniqueStamp, writeJsonAtomic } from './routing-evidence.mjs';

const HELP = `Usage: node tools/routing-trial.mjs --model <id> [options]

Options:
  --model <id>         registry model id (required), e.g. deepseek-v4.1-flash-1214
  --segment <id>       optional routing segment context (recorded; selects its prompt/validator)
  --tier <id>          optional tier override for evidence (default: derived from model)
  --reason <text>      free-text label recorded in evidence (e.g. portal_one_click_trial)
  --allow-paid         explicit opt-in for a paid call; never widens registry allow_paid:false
  --founder-approval   explicit founder approval for paid spend (still requires gate to pass)
  --max-tokens <n>     small-call output cap (default 512; strong glm text 1024)
  --base-url <url>     override provider base URL (recorded as endpoint_host only)
  -h, --help           show this help (not JSON)

Exit codes: 0 real call completed; 2 call/credential failed; 3 budget-gate blocked; 4 invalid request.
stdout: one JSON object; evidence path is repo-relative under evidence/v5/routing/trials/.`;

class CliExit extends Error {
  constructor(code) { super('cli-exit'); this.code = code; }
}

/**
 * Write one JSON line and terminate by unwinding to the top-level catch.
 * We deliberately do NOT call process.exit(): on Windows Node 24 an abrupt
 * exit right after a global fetch can trip a libuv UV_HANDLE_CLOSING assertion
 * and lose the exit code. Setting process.exitCode lets the event loop drain
 * (the fetch socket closes ~0.2 s later) and exit with the intended code.
 */
function emit(obj, code) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
  process.exitCode = code;
  throw new CliExit(code);
}

function invalid(reason, detail = null) {
  emit({ ok: false, status: 'invalid_request', reason, ...(detail ? { detail } : {}) }, 4);
}

function parseCli(argv) {
  return parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      model: { type: 'string' },
      segment: { type: 'string' },
      tier: { type: 'string' },
      reason: { type: 'string' },
      'allow-paid': { type: 'boolean', default: false },
      'founder-approval': { type: 'boolean', default: false },
      'max-tokens': { type: 'string' },
      'base-url': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }).values;
}

function readImageBlock(absPath) {
  const bytes = readFileSync(absPath);
  const mime = absPath.toLowerCase().endsWith('.jpg') || absPath.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : 'image/png';
  return { dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, mime, bytes: bytes.length, sha256: sha256Hex(bytes) };
}

async function main() {
  let values;
  try {
    values = parseCli(process.argv.slice(2));
  } catch (error) {
    invalid('bad_arguments', bounded(redactSecrets(error?.message ?? String(error)), 300));
  }
  if (values.help) {
    process.stdout.write(`${HELP}\n`);
    process.exitCode = 0;
    return;
  }
  const modelId = values.model;
  if (!modelId) invalid('missing_model', 'pass --model <registry model id>');
  if (!/^[A-Za-z0-9._:-]{1,160}$/.test(modelId)) invalid('malformed_model_id', 'model id contains unexpected characters');

  let reg;
  try {
    reg = loadModelRegistry();
  } catch (error) {
    emit({ ok: false, status: 'error', reason: 'registry_unreadable', detail: bounded(redactSecrets(error?.message ?? String(error)), 300) }, 1);
  }

  const model = reg.models.get(modelId);
  if (!model) invalid('unknown_model', `model "${modelId}" is not in ${reg.registry_rel}`);

  let segment = null;
  if (values.segment) {
    segment = reg.segmentsById.get(values.segment) ?? null;
    if (!segment) invalid('unknown_segment', `routing segment "${values.segment}" is not in the registry`);
  }
  let tier = values.tier ?? tierForModel(reg, modelId) ?? segment?.tier ?? null;
  if (tier && !reg.tiers.has(tier)) invalid('unknown_tier', `tier "${tier}" is not in the registry`);

  const tierDef = tier ? reg.tiers.get(tier) : null;
  const isVision = tier === 'vision' || model.capabilities?.includes('image_input') === true;
  const maxTokens = Number.isFinite(Number(values['max-tokens']))
    ? Math.max(1, Math.trunc(Number(values['max-tokens'])))
    : (modelId === 'glm-5.3' || (modelId.startsWith('glm-') && isVision === false) ? 1024 : (isVision ? 512 : 384));

  // ----- prompt + validator (built before the budget gate so prompt size is known)
  let prompt;
  let validatorName;
  let validate;
  let imageBlock = null;
  if (isVision) {
    prompt = TRIAL_PROMPTS.vision;
    validatorName = 'vision_proof_v1';
    validate = (text) => validateVisionProof(text, VISION_EXPECTED);
  } else if (segment) {
    prompt = segmentPrompt(segment);
    validatorName = 'segment_ack_v1';
    validate = (text) => validateSegmentResponse(text, { segmentId: segment.id });
  } else {
    prompt = TRIAL_PROMPTS.structured;
    validatorName = 'structured_probe_v1';
    validate = (text) => validateStructuredProbe(text);
  }
  const imageAbs = path.join(ROOT, ...VISION_FIXTURE_REL.split('/'));
  if (isVision) {
    if (!statSync(imageAbs, { throwIfNoEntry: false })?.isFile()) {
      emit({ ok: false, status: 'failed', reason: 'vision_fixture_missing', model: modelId, detail: VISION_FIXTURE_REL }, 2);
    }
    imageBlock = readImageBlock(imageAbs);
  }

  // ----- deterministic budget gate: blocks paid/media models before any network call
  const gate = evaluateBudgetGate(reg, modelId, {
    allowPaidFlag: values['allow-paid'] === true,
    founderApproval: values['founder-approval'] === true,
    maxTokens,
    promptChars: prompt.length,
  });

  const startedAtDate = new Date();
  const stamp = uniqueStamp(startedAtDate);
  const scope = segment ? segment.id : `tier-${tier ?? 'unknown'}`;
  const kind = segment ? 'segment_trial' : 'tier_trial';
  const reason = values.reason ?? (segment ? 'segment_trial' : 'tier_trial');
  const registryInfo = registrySnapshot(reg);

  if (!gate.allowed) {
    const relPath = trialEvidenceRel({ prefix: 'blocked', modelId, scope, at: startedAtDate, random: Math.random });
    const absPath = path.join(ROOT, ...relPath.split('/'));
    const evidence = {
      schema: 'armywan.v5.routing.trial.v1',
      kind,
      status: 'blocked',
      ok: false,
      real: false,
      call_performed: false,
      evidence_kind: 'budget_gate_blocked_no_call',
      timestamp: startedAtDate.toISOString(),
      model: modelId,
      provider: model.provider,
      tier,
      segment: segment?.id ?? null,
      reason: 'budget_gate',
      detail: gate.detail,
      budget_gate: gate,
      input_digest: null,
      output_excerpt: null,
      duration_ms: 0,
      usage: null,
      cost_status: model.effective_cost_status,
      cost: {
        currency: reg.budgets.currency,
        billing_mode: model.effective_billing_mode,
        provider_charge_amount: null,
        cost_status: model.effective_cost_status,
        estimated: null,
        basis: 'UNKNOWN — no call attempted; budget gate blocked before provider contact (no spend)',
      },
      registry: registryInfo,
      note: 'No provider call was made. Paid/media models stay blocked until cost_status=CONFIRMED, allow_paid=true, caps>0 and founder approval are registry-confirmed.',
    };
    const written = writeJsonAtomic(absPath, evidence);
    appendIndex('evidence/v5/routing/trials', {
      schema: 'armywan.v5.routing.trials_index.v1',
      latestKey: modelId,
      entry: {
        evidence_path: written, timestamp: evidence.timestamp, model: modelId, provider: model.provider,
        tier, segment: segment?.id ?? null, kind, status: 'blocked', ok: false, real: false, call_performed: false,
        duration_ms: 0, usage_total_tokens: null, cost_status: model.effective_cost_status,
        source: 'budget_gate_blocked_no_call', budget_reason: gate.reason,
      },
    });
    emit({
      ok: false, status: 'blocked', reason: 'budget_gate', budget_reason: gate.reason, detail: gate.detail,
      reasons: gate.reasons, model: modelId, provider: model.provider, tier, segment: segment?.id ?? null,
      real: false, call_performed: false, evidence_path: written, source: 'budget_gate_blocked_no_call',
    }, 3);
  }

  // ----- credentials (only names/sources recorded)
  const cred = resolveProviderCredential(model.provider, reg);
  const providerCfg = reg.providers.get(model.provider) ?? {};
  const baseUrl = values['base-url'] ?? providerCfg.base_url ?? null;
  if (!cred.ok) {
    const relPath = trialEvidenceRel({ prefix: 'failed', modelId, scope, at: startedAtDate, random: Math.random });
    const absPath = path.join(ROOT, ...relPath.split('/'));
    const evidence = {
      schema: 'armywan.v5.routing.trial.v1', kind, status: 'failed', ok: false,
      real: false, call_performed: false, evidence_kind: 'credential_missing_no_call',
      timestamp: startedAtDate.toISOString(), model: modelId, provider: model.provider, tier, segment: segment?.id ?? null,
      reason: 'credential_missing', failure_class: 'credential_missing', credential_env: cred.env,
      error_excerpt: `credential ${cred.env} not found in env or ${credentialStorePath()}`,
      duration_ms: 0, usage: null, cost_status: model.effective_cost_status,
      cost: { currency: reg.budgets.currency, billing_mode: model.effective_billing_mode, provider_charge_amount: null, cost_status: model.effective_cost_status, estimated: null, basis: 'UNKNOWN — no call attempted' },
      budget_gate: gate, registry: registryInfo,
    };
    const written = writeJsonAtomic(absPath, evidence);
    appendIndex('evidence/v5/routing/trials', {
      schema: 'armywan.v5.routing.trials_index.v1', latestKey: modelId,
      entry: { evidence_path: written, timestamp: evidence.timestamp, model: modelId, provider: model.provider, tier, segment: segment?.id ?? null, kind, status: 'failed', ok: false, real: false, call_performed: false, duration_ms: 0, usage_total_tokens: null, cost_status: model.effective_cost_status, source: 'credential_missing_no_call' },
    });
    emit({ ok: false, status: 'failed', reason: 'credential_missing', model: modelId, provider: model.provider, tier, segment: segment?.id ?? null, evidence_path: written, real: false, call_performed: false }, 2);
  }

  // ----- the real call
  const messages = isVision
    ? [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: imageBlock.dataUrl } },
          { type: 'text', text: prompt },
        ],
      }]
    : [{ role: 'user', content: prompt }];
  const enableThinking = modelId.startsWith('glm-') ? true : undefined;
  const result = await callProviderChat({
    baseUrl, apiKey: cred.key, model: modelId, messages, maxTokens,
    temperature: 0, enableThinking, timeoutMs: 120000,
  });

  const inputDigest = digestInput({ prompt, imageSha256: imageBlock?.sha256 ?? null });
  const secretValues = [cred.key];
  let evidence;
  let summary;
  let exitCode;

  if (!result.ok) {
    const relPath = trialEvidenceRel({ prefix: 'failed', modelId, scope, at: startedAtDate, random: Math.random });
    evidence = {
      schema: 'armywan.v5.routing.trial.v1', kind,
      status: 'failed', ok: false,
      real: true, call_performed: true, evidence_kind: 'new_real_provider_call_failed',
      source: 'new_real_call', timestamp: startedAtDate.toISOString(),
      model: modelId, provider: model.provider, tier, segment: segment?.id ?? null, reason,
      input_digest: inputDigest, input_chars: prompt.length,
      input_excerpt: bounded(prompt, 400),
      ...(imageBlock ? { input_image: { path: VISION_FIXTURE_REL, sha256: imageBlock.sha256, bytes: imageBlock.bytes, mime: imageBlock.mime } } : {}),
      output_excerpt: null, output_sha256: null,
      duration_ms: result.duration_ms ?? null, http_status: result.http_status ?? null,
      failure_class: result.failure_class, error_excerpt: bounded(redactSecrets(result.error_excerpt ?? '', secretValues), 600),
      usage: null,
      cost_status: model.effective_cost_status,
      cost: { currency: reg.budgets.currency, billing_mode: model.effective_billing_mode, provider_charge_amount: null, cost_status: model.effective_cost_status, estimated: null, basis: 'provider call failed; billing status unknown (UNKNOWN)' },
      validation: null, validator: validatorName, escalation_triggered: false,
      budget_gate: gate, registry: registryInfo,
      credential: { env: cred.env, source: cred.source },
      endpoint_host: baseUrl ? new URL(baseUrl).host : null,
      request: { max_tokens: maxTokens, temperature: 0, enable_thinking: enableThinking ?? null, message_chars: prompt.length, image_supplied: Boolean(imageBlock) },
    };
    const written = writeJsonAtomic(path.join(ROOT, ...relPath.split('/')), evidence, { secretValues });
    appendIndex('evidence/v5/routing/trials', {
      schema: 'armywan.v5.routing.trials_index.v1', latestKey: modelId,
      entry: { evidence_path: written, timestamp: evidence.timestamp, model: modelId, provider: model.provider, tier, segment: segment?.id ?? null, kind, status: 'failed', ok: false, real: true, call_performed: true, failure_class: result.failure_class, duration_ms: evidence.duration_ms, usage_total_tokens: null, cost_status: model.effective_cost_status, source: 'new_real_call_failed' },
    });
    emit({ ok: false, status: 'failed', reason: result.failure_class, failure_class: result.failure_class, http_status: result.http_status ?? null, model: modelId, provider: model.provider, tier, segment: segment?.id ?? null, real: true, call_performed: true, evidence_path: written, source: 'new_real_provider_call_failed' }, 2);
  }

  const validation = validate(result.text ?? '');
  const relPath = trialEvidenceRel({ prefix: 'trial', modelId, scope, at: startedAtDate, random: Math.random });
  evidence = {
    schema: 'armywan.v5.routing.trial.v1', kind,
    status: 'completed', ok: true,
    real: true, call_performed: true, evidence_kind: 'new_real_provider_call',
    source: 'new_real_call', timestamp: startedAtDate.toISOString(),
    model: modelId, provider: model.provider, tier, segment: segment?.id ?? null, reason,
    input_digest: inputDigest, input_chars: prompt.length,
    input_excerpt: bounded(prompt, 400),
    ...(imageBlock ? { input_image: { path: VISION_FIXTURE_REL, sha256: imageBlock.sha256, bytes: imageBlock.bytes, mime: imageBlock.mime } } : {}),
    output_excerpt: bounded(result.text ?? '', 700),
    output_sha256: sha256Hex(result.text ?? ''),
    duration_ms: result.duration_ms ?? null,
    http_status: result.http_status ?? 200,
    response_id: result.response_id ?? null,
    model_returned: result.model_returned ?? null,
    finish_reason: result.finish_reason ?? null,
    usage: result.usage ?? null,
    raw_usage: result.raw_usage ?? null,
    validation: { validator: validatorName, ...validation },
    validator: validatorName,
    escalation_triggered: false,
    cost_status: model.effective_cost_status,
    cost: {
      currency: reg.budgets.currency, billing_mode: model.effective_billing_mode,
      provider_charge_amount: null, cost_status: model.effective_cost_status,
      estimated: null,
      basis: model.effective_billing_mode === 'subscription_quota'
        ? 'Token Plan subscription quota consumed; provider console billing/amount UNKNOWN (NOT_CONFIRMED)'
        : 'UNKNOWN — no confirmed price record',
    },
    budget_gate: gate, registry: registryInfo,
    credential: { env: cred.env, source: cred.source },
    endpoint_host: baseUrl ? new URL(baseUrl).host : null,
    request: { max_tokens: maxTokens, temperature: 0, enable_thinking: enableThinking ?? null, message_chars: prompt.length, image_supplied: Boolean(imageBlock) },
  };
  const written = writeJsonAtomic(path.join(ROOT, ...relPath.split('/')), evidence, { secretValues });
  appendIndex('evidence/v5/routing/trials', {
    schema: 'armywan.v5.routing.trials_index.v1', latestKey: modelId,
    entry: {
      evidence_path: written, timestamp: evidence.timestamp, model: modelId, provider: model.provider, tier,
      segment: segment?.id ?? null, kind, status: 'completed', ok: true, real: true, call_performed: true,
      duration_ms: evidence.duration_ms, usage_total_tokens: result.usage?.total_tokens ?? null,
      cost_status: model.effective_cost_status, validation_pass: validation.pass === true,
      source: 'new_real_call',
    },
  });
  summary = {
    ok: true, status: 'completed', real: true, call_performed: true, source: 'new_real_call',
    model: modelId, provider: model.provider, tier, segment: segment?.id ?? null,
    evidence_path: written, duration_ms: evidence.duration_ms, usage: result.usage ?? null,
    cost_status: model.effective_cost_status, validation_pass: validation.pass === true,
    validation_signal: validation.signal ?? null,
    input_digest: inputDigest,
    output_excerpt: bounded(result.text ?? '', 160),
  };
  exitCode = 0;
  if (evidenceSafetyProblems(evidence, secretValues).length > 0) {
    // writeJsonAtomic already threw; this is unreachable but kept as a guard.
    emit({ ok: false, status: 'error', reason: 'evidence_safety_failed' }, 1);
  }
  emit(summary, exitCode);
}

main().catch((error) => {
  if (error instanceof CliExit) return; // stdout line already written; exitCode already set
  process.stdout.write(`${JSON.stringify({ ok: false, status: 'error', reason: 'unhandled_error', error: bounded(redactSecrets(error?.message ?? String(error)), 400) })}\n`);
  process.exitCode = 1;
});
