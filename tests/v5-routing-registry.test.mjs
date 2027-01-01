// Contract tests for the v5 routing registry (single source of truth) and the
// registry-driven DSH generator. Schema + semantic validator + generated
// artifacts must agree; nothing here asserts a live model call or a paid
// balance — all models stay UNVALIDATED until a real trial proves otherwise.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';
import Ajv from 'ajv';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const PKG = path.join(REPO, 'integrations', 'dsh-armywan-v5');
const require = createRequire(import.meta.url);
const RR = require(path.join(PKG, 'scripts', 'routing-registry.cjs'));

const REGISTRY_REL = 'integrations/dsh-settings/model-registry.yaml';
const REGISTRY_ABS = path.join(REPO, REGISTRY_REL);
const SCHEMA_REL = 'schemas/v5/model-routing.schema.json';
const SCHEMA_ABS = path.join(REPO, SCHEMA_REL);
const META_ABS = path.join(PKG, 'meta', 'preset-meta.json');
const ROSTER_ABS = path.join(PKG, 'roster.json');
const PRESETS_ABS = path.join(PKG, 'presets.js');
const PATCH_ABS = path.join(REPO, 'integrations', 'dsh-armywan-v5', 'cordis.patch.yml');
const REBUILD_ABS = path.join(PKG, 'scripts', 'rebuild_from_registry.cjs');
const BUILD_REPORT_ABS = path.join(PKG, 'meta', 'preset-build-report.json');

const { registry, text: registryText, sha256: registrySha256 } = RR.loadRegistry();
const registryBytes = fs.readFileSync(REGISTRY_ABS);
const liveSha256 = crypto.createHash('sha256').update(registryBytes).digest('hex');
const meta = JSON.parse(fs.readFileSync(META_ABS, 'utf8'));
const roster = JSON.parse(fs.readFileSync(ROSTER_ABS, 'utf8'));
const buildReport = JSON.parse(fs.readFileSync(BUILD_REPORT_ABS, 'utf8'));
const presets = (await import(pathToFileURL(PRESETS_ABS).href + `?t=${Date.now()}`)).default;

const clone = (v) => JSON.parse(JSON.stringify(v));
const CID = 'dc-16-01';
const presetIdOf = (p) => String(p.config && p.config.id ? p.config.id : p.id).replace(/^preset-/, '');
const presetById = new Map(presets.map((p) => [presetIdOf(p), p]));
const metaById = new Map(meta.presets.map((p) => [p.id, p]));
const rosterById = new Map(roster.rows.map((r) => [r.id, r]));
const segmentById = new Map(registry.routing_segments.map((s) => [s.id, s]));
const modelById = new Map(registry.models.map((m) => [m.id, m]));

// The pre-registry baseline primary for every preset: old smoke evidence had
// glm-5.3 on ai-steward / dc-12 / dc-16-01, qwen3.8-flash on the five listed
// presets, and deepseek-v4.1-flash-1214 everywhere else. The only deliberate
// change is dc-12: its default segment is now deterministic (no model call),
// which is stricter than the old paid model default.
const OLD_GLM = new Set(['ai-steward', 'dc-12', 'dc-16-01']);
const OLD_QWEN = new Set(['dc-13', 'dc-14', 'dc-15', 'dc-17', 'dc-16-02']);
const expectedDefaultPrimary = (id) => (id === 'dc-12' ? null : OLD_GLM.has(id) ? 'glm-5.3' : OLD_QWEN.has(id) ? 'qwen3.8-flash' : 'deepseek-v4.1-flash-1214');

function promptTextsOf(preset) {
  const out = [];
  const cfg = (preset && preset.config) || {};
  if (typeof cfg.description === 'string') out.push(cfg.description);
  for (const pl of cfg.plugins || []) {
    if (pl && pl.config && typeof pl.config.prefix === 'string') out.push(pl.config.prefix);
  }
  return out;
}

test('schema: draft-07 accepts the live registry and rejects a missing required routing block', () => {
  assert.ok(fs.existsSync(SCHEMA_ABS), `${SCHEMA_REL} must exist`);
  const schema = JSON.parse(fs.readFileSync(SCHEMA_ABS, 'utf8'));
  assert.equal(schema.$schema, 'http://json-schema.org/draft-07/schema#');
  for (const k of ['providers', 'models', 'tiers', 'routing_segments', 'routing_policy', 'budgets']) {
    assert.ok(schema.required.includes(k), `schema.required must include ${k}`);
    assert.ok(k in schema.properties, `schema.properties must describe ${k}`);
  }
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  assert.equal(validate(registry), true, JSON.stringify(validate.errors || []));
  const broken = clone(registry);
  delete broken.budgets;
  assert.equal(validate(broken), false, 'schema must require budgets');
  const negative = RR.validateRegistry(broken);
  assert.equal(negative.ok, false);
  assert.ok(negative.errors.some((e) => e.includes('budgets')));
});

test('registry: loads, validates, and exposes the required authoritative blocks', () => {
  assert.equal(registryText, registryBytes.toString('utf8'));
  assert.equal(registrySha256, liveSha256);
  assert.equal(registry.schema, 'armywan.model-registry.v1');
  for (const k of ['providers', 'models', 'tiers', 'routing_segments', 'routing_policy', 'budgets']) assert.ok(k in registry, k);
  const v = RR.validateRegistry(registry);
  assert.deepEqual(v.errors, []);
  assert.equal(v.ok, true);
  assert.equal(v.stats.presets, 35);
  assert.equal(v.stats.segments, 20);
  assert.equal(v.stats.default_preset_routes, 35);
  assert.deepEqual(v.stats.deterministic_defaults, ['dc-12']);
  assert.equal(v.stats.allow_paid, false);
  assert.equal(v.stats.formal_dispatch_ready, false);
  assert.deepEqual(v.stats.dispatchable_presets, []);
  for (const id of ['deepseek-v4.1-flash-1214', 'glm-5.3', 'qwen3.8-flash', 'wan2.7-image-pro', 'happywan']) {
    assert.ok(modelById.has(id), `model ${id} must exist`);
  }
  assert.ok(registry.tiers.media_speech, 'media_speech tier must exist');
  assert.equal(registry.tiers.media_speech.primary, null, 'media_speech primary stays null');
  assert.deepEqual(registry.tiers.media_speech.eligible, []);
});

test('honesty gates: every model is UNVALIDATED / NOT_CONFIRMED, gated media, closed paid budget', () => {
  for (const m of registry.models) {
    assert.equal(m.binding_status, 'UNVALIDATED', `${m.id} must not claim a verified binding`);
    assert.equal(m.cost_status, 'NOT_CONFIRMED', `${m.id} cost is not confirmed`);
    assert.equal(m.price_ref, null, `${m.id} price_ref must stay null`);
    if (['video', 'image', 'image_input'].some((k) => (m.modalities || []).includes(k)) || ['wan2.7-image-pro', 'happywan'].includes(m.id)) {
      assert.equal(m.gated, true, `${m.id} media generation must stay gated`);
    }
    assert.equal(RR.isModelDispatchable(m), false, `${m.id} cannot dispatch before validation`);
  }
  for (const p of registry.providers) {
    assert.match(p.api_key_env, /^[A-Z][A-Z0-9_]*$/, `${p.id}.api_key_env must be an env NAME`);
    assert.equal(p.cost_status, 'NOT_CONFIRMED', `${p.id} cost not confirmed`);
    assert.equal(p.gated, true, `${p.id} is gated`);
    for (const secret of ['api_key', 'apiKey', 'token', 'secret', 'authorization', 'apikey']) assert.equal(secret in p, false, `${p.id} must not embed ${secret}`);
    assert.ok(p.quota && typeof p.quota === 'object' && 'total' in p.quota && 'used_estimate' in p.quota && typeof p.quota.status === 'string');
  }
  const tokenPlan = registry.providers.find((p) => p.id === 'qwen-token-plan-cn');
  assert.ok(tokenPlan, 'qwen-token-plan-cn provider');
  assert.equal(tokenPlan.billing_mode_status, 'NOT_CONFIRMED', 'token-plan label is intended, not account-proven');
  assert.equal(tokenPlan.cost_status, 'NOT_CONFIRMED');

  const b = registry.budgets;
  assert.equal(b.allow_paid, false);
  assert.equal(b.per_task_cap, 0);
  assert.equal(b.per_generation_cap, 0);
  assert.equal(b.per_task_cap_enabled, false);
  assert.equal(b.per_generation_cap_enabled, false);
  assert.equal(b.strong_quota_warning_percent, 80);
  assert.equal(registry.routing_policy.budget_gate.paid_requires_founder_approval, true);
  assert.equal(registry.routing_policy.budget_gate.unknown_cost_treated_as_paid, true);
  assert.equal(registry.routing_policy.fallback.cross_billing_requires_approval, true);
  assert.equal(registry.routing_policy.fallback.allow_cross_tier, false);
  assert.equal(registry.routing_policy.unvalidated_models_may_dispatch, false);
  assert.equal(registry.routing_policy.require_verified_for_dispatch, true);
  assert.equal(registry.routing_policy.dispatchable_binding_statuses.includes('UNVALIDATED'), false);
});

test('tiers and segments: tier snapshot is honoured; no_fallback is explicit; escalation is bounded', () => {
  // Every preset has at least one segment; every segment belongs to real presets.
  const covered = new Set();
  for (const seg of registry.routing_segments) {
    for (const pid of seg.preset_ids) {
      assert.ok(metaById.has(pid), `${seg.id}: unknown preset ${pid}`);
      covered.add(pid);
    }
    const tier = registry.tiers[seg.tier];
    assert.ok(tier, `${seg.id}: unknown tier ${seg.tier}`);
    assert.equal(seg.primary, tier.primary, `${seg.id}: primary must equal tiers.${seg.tier}.primary`);
    assert.equal(seg.max_escalations, 1);
    assert.ok(Array.isArray(seg.escalate_on));
    if (seg.fallback_policy === 'no_fallback') {
      assert.deepEqual(seg.fallback, []);
      assert.equal(seg.allow_fallback, false);
      if ((tier.fallback || []).length > 0) assert.ok(seg.tier_override_reason && seg.tier_override_reason.length > 0, `${seg.id}: no_fallback needs a reason`);
    } else {
      assert.deepEqual(seg.fallback, tier.fallback, `${seg.id}: fallback must equal tier fallback (never silently dropped)`);
      assert.equal(seg.allow_fallback, seg.fallback.length > 0);
    }
    assert.equal(seg.allow_fallback, seg.fallback.length > 0);
    if (seg.escalate_to != null) {
      assert.ok(segmentById.has(seg.escalate_to), `${seg.id}: unknown escalate_to ${seg.escalate_to}`);
      assert.notEqual(seg.escalate_to, seg.id);
      const target = segmentById.get(seg.escalate_to);
      assert.notEqual(target.tier, seg.tier, `${seg.id}: escalation must cross a tier`);
      assert.ok(target.preset_ids.some((pid) => seg.preset_ids.includes(pid)), `${seg.id}: escalate_to must be reachable by the same preset`);
      assert.ok(seg.escalate_on.length > 0, `${seg.id}: escalate_to needs escalation signals`);
    }
  }
  const metaIds = meta.presets.map((p) => p.id).sort();
  assert.deepEqual([...covered].sort(), metaIds, 'every preset must be covered by >= 1 routing segment');

  // dc-16-01: strong tier but explicitly no fallback (plan §4).
  const dc1601 = registry.routing_segments.find((s) => s.preset_ids.includes(CID));
  assert.ok(dc1601);
  assert.equal(dc1601.fallback_policy, 'no_fallback');
  assert.deepEqual(dc1601.fallback, []);
  assert.equal(dc1601.allow_fallback, false);
  assert.ok(dc1601.tier_override_reason.includes('plan'));

  // qa_program_review is deterministic and can escalate to the semantic review.
  const qaProg = registry.routing_segments.find((s) => s.preset_ids.includes('dc-12') && s.default === true);
  assert.ok(qaProg);
  assert.equal(qaProg.tier, 'deterministic');
  assert.equal(registry.tiers.deterministic.calls_model, false);
  assert.equal(qaProg.primary, null);
  assert.equal(qaProg.escalate_to, 'qa_semantic_review');
  assert.equal(registry.tiers[qaProg.escalate_to ? segmentById.get(qaProg.escalate_to).tier : 'strong'].primary, 'glm-5.3');
});

test('routing policy: one default segment per preset, preserving the old primary mapping except deterministic dc-12', () => {
  const defaults = registry.routing_policy.default_segment_by_preset;
  assert.deepEqual(Object.keys(defaults).sort(), meta.presets.map((p) => p.id).sort());
  for (const p of meta.presets) {
    const sid = defaults[p.id];
    const seg = segmentById.get(sid);
    assert.ok(seg, `${p.id}: default segment ${sid} exists`);
    assert.equal(seg.default, true);
    assert.ok(seg.preset_ids.includes(p.id));
    assert.equal(seg.primary, expectedDefaultPrimary(p.id), `${p.id}: default primary drifted from pre-registry baseline`);
    if (p.id === 'dc-12') {
      assert.equal(seg.primary, null);
      assert.equal(seg.tier, 'deterministic');
    }
  }
  // Default flags: each default:true segment has >=1 mapped preset; non-default ones do not.
  for (const seg of registry.routing_segments) {
    const mapped = seg.preset_ids.filter((pid) => defaults[pid] === seg.id);
    if (seg.default === true) assert.ok(mapped.length >= 1, `${seg.id}: default segment mapped by nothing`);
    else assert.equal(mapped.length, 0, `${seg.id}: non-default segment is a default`);
  }
  // ai-steward keeps the old strong default; the cheap triage segment is an
  // escalation-free non-default alternative, never silently used.
  const stewardDefault = defaults['ai-steward'];
  const stewardTriage = registry.routing_segments.find((s) => s.preset_ids.includes('ai-steward') && s.id !== stewardDefault);
  assert.ok(stewardTriage, 'ai-steward must also expose the cheap triage segment');
  assert.equal(stewardTriage.tier, 'cheap');
  assert.equal(stewardTriage.default, false);
  assert.equal(stewardTriage.primary, 'deepseek-v4.1-flash-1214');
});

test('generated meta, presets.js, patch and roster all reflect the registry', () => {
  assert.equal(meta.routing_registry.sha256, liveSha256, 'meta was generated from an older registry - rebuild');
  assert.equal(roster.routing_registry.sha256, liveSha256, 'roster was generated from an older registry - rebuild');
  assert.equal(buildReport.counts.presets, 35);
  assert.equal(buildReport.counts.patch_rows, 35);
  assert.equal(buildReport.counts.model_router_rows, 35);
  assert.equal(buildReport.counts.prompt_model_mentions, 0);
  assert.equal(buildReport.counts.deterministic_presets, 1);
  assert.deepEqual(roster.model_policy, meta.model_policy);
  assert.equal(roster.routing_registry.sha256, meta.routing_registry.sha256);

  let routerRows = 0;
  for (const p of meta.presets) {
    const expected = RR.buildRouterConfig(registry, p.id);
    assert.deepEqual(p.routing, expected, `${p.id}: meta.routing is not the registry-derived default`);
    assert.deepEqual(p.model, p.routing.deterministic ? { provider: null, model: null } : { provider: modelById.get(p.routing.primary).provider, model: p.routing.primary }, `${p.id}: meta.model must be derived from routing`);
    const preset = presetById.get(p.id);
    assert.ok(preset, `presets.js missing ${p.id}`);
    assert.equal(preset.config.id, p.id);
    const router = (preset.config.plugins || []).filter((pl) => pl.id === 'armywan-model-router');
    assert.equal(router.length, 1, `${p.id}: exactly one router plugin row`);
    routerRows += 1;
    assert.deepEqual(router[0].config, RR.buildRouterPluginConfig(p), `${p.id}: presets.js router config differs from meta`);

    const rrow = rosterById.get(p.id);
    assert.ok(rrow, `roster missing ${p.id}`);
    assert.equal(rrow.routing.segment_id, expected.segment);
    assert.deepEqual(rrow.routing.segments.map((s) => s.id), expected.segments.map((s) => s.id));
    assert.equal(rrow.routing.primary, expected.primary);
    assert.deepEqual(rrow.routing.fallback, expected.fallback);
    assert.equal(rrow.routing.tier, expected.tier);
    assert.equal(rrow.routing.deterministic, expected.deterministic);
    assert.deepEqual(rrow.model, p.model);
    assert.equal(rrow.dispatch_ready, false, `${p.id}: dispatch_ready must stay false while models are UNVALIDATED`);
    assert.equal(rrow.model_runtime_verified, p.id !== 'dc-12', `${p.id}: runtime verification flag must only reflect old smoke evidence`);
  }
  assert.equal(routerRows, 35);
});

test('generated prompts: zero concrete model names, one authoritative tier/budget/escalation declaration', () => {
  // Independent of build_meta's counter: read the built presets data itself.
  let mentions = 0;
  for (const p of presets) {
    const id = presetIdOf(p);
    for (const text of promptTextsOf(p)) {
      const found = RR.findModelMentions(text);
      assert.equal(found.length, 0, `${id}: prompt text mentions concrete model/vendor names: ${found.join(', ')}`);
      mentions += found.length;
      // Stronger, case-insensitive check that still allows the real MCP tool
      // identifiers (qwen_image_generate, qwen_image_list, qwen_video_generate):
      // those are tool function names the prompt must use, not model names.
      // Anything vendor-like left after removing tool ids is a leak.
      const withoutToolIds = text.replace(/qwen_(?:image|video)_[a-z_]+/g, '');
      assert.equal(/glm|deepseek|happywan|wan\s*2\.7|qwen/i.test(withoutToolIds), false, `${id}: case-insensitive vendor/model token survived in prompt text (${(withoutToolIds.match(/glm|deepseek|happywan|wan\s*2\.7|qwen/i) || [])[0]})`);
    }
    const desc = p.config.description || '';
    assert.match(desc, /tier 源：model-registry tiers/, `${id}: description must state the tier origin`);
    assert.match(desc, /tier=(cheap|strong|vision|media_image|media_video|media_speech|deterministic)/, `${id}: description must state its tier`);
    assert.match(desc, /预算门未开/, `${id}: description must state the budget gate`);
    assert.match(desc, /逐次批准/, `${id}: description must state cross-billing / paid approval`);
    assert.match(desc, /escalate_on|升级信号|升级 `|无自动升级目标|升级目标/, `${id}: description must state escalation policy`);
    assert.equal((desc.match(/model-registry tiers/g) || []).length, 1, `${id}: tier declaration must not be duplicated in the description`);
  }
  assert.equal(mentions, 0);
  const hygiene = buildReport.prompt_hygiene || {};
  assert.equal(hygiene.model_mentions, 0);
  assert.deepEqual(hygiene.fields_checked, ['config.description', 'config.plugins[].config.prefix']);
  assert.equal(Object.keys(hygiene.per_preset || {}).length, 35);
  for (const [id, n] of Object.entries(hygiene.per_preset || {})) assert.equal(n, 0, `${id}: build report counted ${n} prompt model mentions`);
  // Concrete names belong in configuration fields only.
  const routerOf = (p) => p.config.plugins.find((pl) => pl.id === 'armywan-model-router');
  assert.equal(routerOf(presetById.get(CID)).config.primary, 'glm-5.3');
  assert.equal(routerOf(presetById.get('dc-13')).config.primary, 'qwen3.8-flash');
  assert.equal(routerOf(presetById.get('dc-12')).config.model, null);
});

test('validator rejects broken references and dishonest dispatch/budget settings', () => {
  const bad = (mutate, needle) => {
    const c = clone(registry);
    mutate(c);
    const r = RR.validateRegistry(c);
    assert.equal(r.ok, false, `mutation should be rejected (${needle})`);
    assert.ok(r.errors.some((e) => e.includes(needle)), `expected error mentioning "${needle}", got ${JSON.stringify(r.errors.slice(0, 5))}`);
  };

  bad((c) => { c.routing_segments.find((s) => s.id === 'researcher_extract').primary = 'no-such-model-xyz'; }, 'no-such-model-xyz');
  bad((c) => { c.routing_segments.find((s) => s.preset_ids.includes(CID) && s.default).tier_override_reason = ''; delete c.routing_segments.find((s) => s.preset_ids.includes(CID) && s.default).tier_override_reason; }, 'tier_override_reason');
  bad((c) => { c.routing_policy.dispatchable_binding_statuses.push('UNVALIDATED'); }, 'UNVALIDATED must never be dispatchable');
  bad((c) => { c.routing_policy.unvalidated_models_may_dispatch = true; }, 'unvalidated_models_may_dispatch');
  bad((c) => { c.budgets.allow_paid = true; }, 'allow_paid=true requires per_task_cap > 0');
  bad((c) => { c.tiers.strong.fallback = []; }, 'tiers[strong].fallback []');
  bad((c) => { c.models.find((m) => m.id === 'glm-5.3').price_ref = 'https://example.invalid/price'; }, 'price_ref: must be null while cost_status is NOT_CONFIRMED');
  bad((c) => { c.routing_segments.find((s) => s.id === 'producer_image').primary = 'glm-5.3'; }, 'lacks capability image_generation');
  bad((c) => { c.routing_policy.prompt_policy.concrete_model_names_in_prompts = 2; }, 'concrete_model_names_in_prompts');
  bad((c) => { c.models.find((m) => m.id === 'glm-5.3').binding_status = 'VALIDATED'; }, 'requires verification_ref evidence');
});

test('rebuild_from_registry.cjs is deterministic, fresh-checked and idempotent', { timeout: 180000 }, () => {
  // Run the writer in an isolated copy. Generated router file URLs and skill
  // mount dirs are absolute, so a rebuild legitimately relocates them when
  // the checkout itself is relocated (clean clone / CI). Mutating the live
  // checkout would also race the other test files, which read these files in
  // parallel. The isolated copy gets its own byte-idempotence check; on the
  // original path the existing --check tests already assert byte freshness.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-routing-rebuild-'));
  const excluded = new Set(['.git', 'node_modules', 'var', '.scratch']);
  try {
    fs.cpSync(REPO, tmp, {
      recursive: true,
      filter: (src) => {
        const rel = path.relative(REPO, src).replace(/\\/g, '/');
        if (!rel) return true;
        return !excluded.has(rel.split('/')[0]);
      },
    });
    fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(tmp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');

    const at = (rel) => path.join(tmp, ...rel.split('/'));
    const TMP_META = at('integrations/dsh-armywan-v5/meta/preset-meta.json');
    const TMP_PRESETS = at('integrations/dsh-armywan-v5/presets.js');
    const TMP_PATCH = at('integrations/dsh-armywan-v5/cordis.patch.yml');
    const TMP_ROSTER = at('integrations/dsh-armywan-v5/roster.json');
    const TMP_MAPPING = at('roles/mapping.md');
    const TMP_REGISTRY = at(REGISTRY_REL);
    const TMP_REBUILD = at('integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs');
    const snapshot = () => Object.fromEntries([TMP_META, TMP_PRESETS, TMP_PATCH, TMP_ROSTER, TMP_MAPPING, TMP_REGISTRY].map((f) => [path.basename(f), crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')]));
    const run = () => {
      const res = spawnSync(process.execPath, [TMP_REBUILD], { cwd: tmp, encoding: 'utf8', timeout: 120000 });
      assert.equal(res.status, 0, `rebuild failed: ${res.stderr || res.stdout}`);
      const out = String(res.stdout || '').trim();
      // The CLI prints one pretty JSON summary; tolerate any leading log lines.
      const start = out.indexOf('{');
      assert.ok(start >= 0, `no JSON summary in rebuild output: ${out.slice(0, 300)}`);
      return JSON.parse(out.slice(start));
    };

    // A relocated fresh copy is accepted by --check before it is rebuilt.
    const preRosterCheck = spawnSync(process.execPath, [at('integrations/dsh-armywan-v5/scripts/build_roster.cjs'), '--check'], { cwd: tmp, encoding: 'utf8', timeout: 60000 });
    assert.equal(preRosterCheck.status, 0, preRosterCheck.stderr || preRosterCheck.stdout);
    const prePresetsCheck = spawnSync(process.execPath, [at('integrations/dsh-armywan-v5/scripts/build_presets.cjs'), '--check'], { cwd: tmp, encoding: 'utf8', timeout: 60000 });
    assert.equal(prePresetsCheck.status, 0, prePresetsCheck.stderr || prePresetsCheck.stdout);

    const first = run();
    assert.equal(first.ok, true);
    assert.equal(first.network, false);
    assert.equal(first.installed_to_live_profile, false);
    assert.equal(first.registry_sha256, liveSha256);
    assert.equal(first.preset_count, 35);
    assert.equal(first.router_rows, 35);
    assert.deepEqual(first.deterministic_presets, ['dc-12']);
    assert.equal(first.prompt_model_mentions, 0);
    assert.equal(first.model_runtime_verified, 34);
    assert.equal(first.dispatch_ready, 0);
    const afterFirst = snapshot();
    // Explicit stable hash comparisons from the CLI against the files on disk.
    assert.equal(first.presets_sha256, afterFirst['presets.js']);
    assert.equal(first.patch_sha256, afterFirst['cordis.patch.yml']);
    assert.equal(first.roster_sha256, afterFirst['roster.json']);
    assert.equal(first.mapping_sha256, afterFirst['mapping.md']);
    const second = run();
    assert.equal(second.ok, true);
    for (const k of ['registry_sha256', 'presets_sha256', 'meta_sha256', 'patch_sha256', 'roster_sha256', 'mapping_sha256', 'preset_count', 'router_rows', 'prompt_model_mentions', 'model_runtime_verified', 'dispatch_ready', 'model_counts']) {
      assert.deepEqual(second[k], first[k], `rebuild summary drifted on ${k}`);
    }
    assert.deepEqual(snapshot(), afterFirst, 'second rebuild must be byte-identical');
    const rosterCheck = spawnSync(process.execPath, [at('integrations/dsh-armywan-v5/scripts/build_roster.cjs'), '--check'], { cwd: tmp, encoding: 'utf8', timeout: 60000 });
    assert.equal(rosterCheck.status, 0, rosterCheck.stderr || rosterCheck.stdout);
    assert.equal(JSON.parse(rosterCheck.stdout.trim().split(/\r?\n/).pop()).ok, true);
    const presetsCheck = spawnSync(process.execPath, [at('integrations/dsh-armywan-v5/scripts/build_presets.cjs'), '--check'], { cwd: tmp, encoding: 'utf8', timeout: 60000 });
    assert.equal(presetsCheck.status, 0, presetsCheck.stderr || presetsCheck.stdout);
  } finally {
    try { fs.unlinkSync(path.join(tmp, 'node_modules')); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
