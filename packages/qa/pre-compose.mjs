// RQ-304 pre-compose structural gate. Pure/deterministic (no ffmpeg needed):
// checks the compose plan BEFORE any render may start. Any violation blocks
// the render and maps the failing code to a named return stage.
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { resolveQaPolicyContext, sha256Hex, stableStringify } from './policy.mjs';

function violation(policy, code, message, extra = {}) {
  const stage = policy.pre_compose.return_stage_by_code[code];
  return { code, message, return_stage: stage ?? 'compose', ...extra };
}

export function runPreComposeGate(plan, options = {}) {
  const t0 = performance.now();
  const nowFn = options.now ?? (() => new Date());
  const { policy, meta } = resolveQaPolicyContext(options.policy, options.policyMeta);
  const pc = policy.pre_compose;
  const verdicts = policy.verdicts;
  const violations = [];
  const checks = [];

  if (!plan || typeof plan !== 'object') throw new TypeError('QA pre-compose gate: plan object is required');
  const deliverableId = typeof plan.deliverable_id === 'string' && plan.deliverable_id.length > 0 ? plan.deliverable_id : 'unknown';
  const shots = Array.isArray(plan.shots) ? plan.shots : [];

  // --- shots count -------------------------------------------------------
  let before = violations.length;
  if (shots.length < pc.min_shots) {
    violations.push(violation(policy, 'SHOTS_TOO_FEW', `plan has ${shots.length} shot(s); at least ${pc.min_shots} are required`, {
      measured: { shots: shots.length },
      limit: { min_shots: pc.min_shots },
    }));
  }
  checks.push({ id: 'min_shots', status: violations.length === before ? 'PASS' : 'FAIL', measured: { shots: shots.length }, limit: { min_shots: pc.min_shots } });

  // --- per-shot fields ---------------------------------------------------
  before = violations.length;
  const seenIds = new Map();
  const duplicateIds = [];
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    if (!shot || typeof shot !== 'object') {
      violations.push(violation(policy, 'SHOT_ID_MISSING', `shot #${i} is not an object`, { shot_index: i }));
      continue;
    }
    const shotId = typeof shot.shot_id === 'string' && shot.shot_id.trim().length > 0 ? shot.shot_id.trim() : null;
    if (!shotId) {
      violations.push(violation(policy, 'SHOT_ID_MISSING', `shot #${i} has no non-empty shot_id`, { shot_index: i }));
    } else if (seenIds.has(shotId)) {
      duplicateIds.push(shotId);
      violations.push(violation(policy, 'SHOT_ID_DUPLICATE', `shot_id "${shotId}" is used more than once`, { shot_id: shotId, shot_index: i, first_index: seenIds.get(shotId) }));
    } else {
      seenIds.set(shotId, i);
    }
  }
  checks.push({ id: 'shot_ids', status: violations.length === before ? 'PASS' : 'FAIL', measured: { unique_shot_ids: seenIds.size, duplicate_ids: duplicateIds } });

  // --- per-shot durations ------------------------------------------------
  before = violations.length;
  let totalDuration = 0;
  let numericDurations = 0;
  const durMin = pc.shot_duration_s.min;
  const durMax = pc.shot_duration_s.max;
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    const id = shot && typeof shot.shot_id === 'string' ? shot.shot_id : null;
    const d = shot ? shot.duration_s : undefined;
    if (typeof d !== 'number' || !Number.isFinite(d)) {
      violations.push(violation(policy, 'SHOT_DURATION_OUT_OF_RANGE', `shot ${id ?? `#${i}`} has non-numeric duration_s`, { shot_index: i, ...(id ? { shot_id: id } : {}), measured: { duration_s: null }, limit: { min_s: durMin, max_s: durMax } }));
      continue;
    }
    numericDurations += 1;
    totalDuration += d;
    if (d < durMin || d > durMax) {
      violations.push(violation(policy, 'SHOT_DURATION_OUT_OF_RANGE', `shot ${id ?? `#${i}`} duration ${d}s is outside [${durMin}, ${durMax}]s`, { shot_index: i, ...(id ? { shot_id: id } : {}), measured: { duration_s: d }, limit: { min_s: durMin, max_s: durMax } }));
    }
  }
  checks.push({ id: 'shot_durations', status: violations.length === before ? 'PASS' : 'FAIL', measured: { valid_durations: numericDurations }, limit: { min_s: durMin, max_s: durMax } });

  // --- total duration ----------------------------------------------------
  before = violations.length;
  const totalMin = pc.total_duration_s.min;
  const totalMax = pc.total_duration_s.max;
  if (numericDurations !== shots.length || totalDuration < totalMin || totalDuration > totalMax) {
    violations.push(violation(policy, 'TOTAL_DURATION_OUT_OF_RANGE', `total shot duration ${Math.round(totalDuration * 1000) / 1000}s is outside [${totalMin}, ${totalMax}]s`, {
      measured: { total_duration_s: Math.round(totalDuration * 1000) / 1000, shots_with_duration: numericDurations },
      limit: { min_s: totalMin, max_s: totalMax },
    }));
  }
  checks.push({ id: 'total_duration', status: violations.length === before ? 'PASS' : 'FAIL', measured: { total_duration_s: Math.round(totalDuration * 1000) / 1000 }, limit: { min_s: totalMin, max_s: totalMax } });

  // --- asset references --------------------------------------------------
  before = violations.length;
  const assetRoot = options.assetRoot ? resolve(options.assetRoot) : null;
  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    if (!shot || typeof shot !== 'object') continue;
    const id = typeof shot.shot_id === 'string' ? shot.shot_id : null;
    const ref = typeof shot.asset_ref === 'string' ? shot.asset_ref.trim() : '';
    if (!ref) {
      violations.push(violation(policy, 'ASSET_REF_MISSING', `shot ${id ?? `#${i}`} has no asset_ref`, { shot_index: i, ...(id ? { shot_id: id } : {}) }));
      continue;
    }
    if (assetRoot && pc.verify_asset_files) {
      const abs = resolve(assetRoot, ref);
      const rel = relative(assetRoot, abs);
      const outside = isAbsolute(ref) || rel === '..' || rel.startsWith(`..${'\\'}`) || rel.startsWith('../') || isAbsolute(rel);
      if (outside) {
        violations.push(violation(policy, 'ASSET_FILE_MISSING', `shot ${id ?? `#${i}`} asset_ref "${ref}" escapes the asset root`, { shot_index: i, ...(id ? { shot_id: id } : {}), reason: 'outside_asset_root' }));
      } else if (!existsSync(abs) || !statSync(abs).isFile()) {
        violations.push(violation(policy, 'ASSET_FILE_MISSING', `shot ${id ?? `#${i}`} asset_ref "${ref}" does not exist on disk`, { shot_index: i, ...(id ? { shot_id: id } : {}), reason: 'not_found' }));
      }
    }
  }
  checks.push({ id: 'asset_references', status: violations.length === before ? 'PASS' : 'FAIL', measured: { shots_with_asset_check: assetRoot ? shots.length : 0, asset_root_verified: Boolean(assetRoot) && Boolean(pc.verify_asset_files) } });

  // --- renderer registry -------------------------------------------------
  before = violations.length;
  const registry = Array.isArray(pc.renderer_registry) ? pc.renderer_registry : [];
  const rendererId = typeof plan.renderer === 'string' ? plan.renderer : (plan.renderer && typeof plan.renderer.id === 'string' ? plan.renderer.id : (typeof plan.renderer_id === 'string' ? plan.renderer_id : null));
  const entry = rendererId ? registry.find((r) => r && r.id === rendererId && r.status === 'registered') : null;
  if (!entry) {
    violations.push(violation(policy, 'RENDERER_UNREGISTERED', `renderer "${rendererId ?? '(missing)'}" is not registered in the QA policy renderer registry`, {
      measured: { renderer_id: rendererId ?? null },
      limit: { registered: registry.filter((r) => r && r.status === 'registered').map((r) => r.id) },
    }));
  }
  checks.push({ id: 'renderer_registered', status: violations.length === before ? 'PASS' : 'FAIL', measured: { renderer_id: rendererId ?? null, registry_entry_kind: entry?.kind ?? null } });

  // --- delivery completeness ---------------------------------------------
  before = violations.length;
  const delivery = plan.delivery && typeof plan.delivery === 'object' ? plan.delivery : {};
  const missingDelivery = [];
  for (const field of pc.required_delivery_fields) {
    const value = delivery[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      missingDelivery.push(field);
      violations.push(violation(policy, 'DELIVERY_FIELD_MISSING', `delivery field "${field}" is missing or empty`, { field }));
    }
  }
  checks.push({ id: 'delivery_fields', status: violations.length === before ? 'PASS' : 'FAIL', measured: { missing: missingDelivery, required: [...pc.required_delivery_fields] } });

  const conclusion = violations.length === 0 ? verdicts.pass : verdicts.fail;
  return {
    schema: 'armywan.qa-pre-compose-result.v1',
    quest: 'RQ-304',
    gate: 'pre_compose',
    deliverable_id: deliverableId,
    title: typeof plan.title === 'string' ? plan.title : null,
    input_sha256: sha256Hex(stableStringify(plan)),
    conclusion,
    render_blocked: conclusion === verdicts.fail,
    checks,
    violations,
    limits: {
      min_shots: pc.min_shots,
      shot_duration_s: { min: durMin, max: durMax },
      total_duration_s: { min: totalMin, max: totalMax },
      required_delivery_fields: [...pc.required_delivery_fields],
    },
    policy: meta,
    checked_at: nowFn().toISOString(),
    elapsed_ms: Math.round((performance.now() - t0) * 100) / 100,
  };
}

// Throws before a renderer can be invoked if the pre-compose gate failed.
export function assertRenderAllowed(preResult) {
  if (!preResult || typeof preResult !== 'object') throw new TypeError('assertRenderAllowed requires a pre-compose gate result');
  const blocked = preResult.render_blocked === true || preResult.conclusion === 'FAIL';
  if (!blocked) return true;
  const codes = Array.isArray(preResult.violations) ? preResult.violations.map((v) => v.code) : [];
  const err = new Error(`QA pre-compose gate blocked render: ${codes.join(', ') || 'unknown violations'}`);
  err.name = 'QaPreComposeBlockedError';
  err.code = 'QA_PRE_COMPOSE_BLOCKED';
  err.violations = preResult.violations ?? [];
  throw err;
}
