/**
 * Offline fixture for tests/v5-portal-routing.test.mjs.
 *
 * Builds a throw-away repo-root (package.json + synthetic registry + synthetic presets.js
 * + roster.json) and two fake CLIs:
 *   - fake-rebuild.cjs: reads ARMYWAN_REGISTRY_PATH, re-derives presets.js + roster.json
 *     from the registry exactly the way the real generator promises (tiers -> segments),
 *     validates the tier/segment invariant, prints one JSON line. Records invocations.
 *   - fake-trial.mjs: records its argv, writes an evidence file under
 *     evidence/v5/routing/trials/, prints one JSON line claiming a real call.
 * Nothing here touches the real registry, presets, roster, var/v5 or evidence tree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const SYNTHETIC_REGISTRY_YAML = `# Synthetic fixture registry for the v5 routing-portal tests. Not a real model config.
schema: armywan.model-registry.v1
registry_version: 3
generated_at: "2027-01-01T00:00:00.000Z"
status: synthetic-portal-test-fixture
providers:
  - id: fake-text
    display_name: Fake Text Provider
    billing_mode: per_generation
    billing_mode_intended: subscription_quota
    billing_mode_status: NOT_CONFIRMED
    cost_status: NOT_CONFIRMED
    gated: true
    api_key_env: ARMYWAN_PORTAL_TEST_KEY
  - id: fake-confirmed
    display_name: Fake Confirmed Provider
    billing_mode: subscription_quota
    cost_status: CONFIRMED
    gated: false
    api_key_env: ARMYWAN_PORTAL_TEST_CONFIRMED_KEY
  - id: fake-paid
    display_name: Fake Paid Provider
    billing_mode: per_generation
    cost_status: CONFIRMED
    gated: true
    api_key_env: ARMYWAN_PORTAL_TEST_PAID_KEY
budgets:
  schema: armywan.model-budgets.v1
  currency: CNY
  allow_paid: false
  per_task_cap: 0
  per_task_cap_enabled: false
  per_generation_cap: 0
  per_generation_cap_enabled: false
  strong_quota_warning_percent: 80
  unknown_cost_policy: block
  over_cap_action: block
  paid_gate_reason: "付费调用需要创始人事先书面批准。"
models:
  - id: fake-cheap-a
    official_name: Fake Cheap A
    provider: fake-text
    category: text
    modalities: [text]
    capabilities: [text_generation, json_mode]
    tiers: [cheap]
    binding_status: UNVALIDATED
    billing_mode: per_generation
    billing_mode_intended: subscription_quota
    billing_mode_status: NOT_CONFIRMED
    cost_status: NOT_CONFIRMED
    gated: true
  - id: fake-cheap-b
    official_name: Fake Cheap B
    provider: fake-text
    category: text
    modalities: [text]
    capabilities: [text_generation, json_mode]
    tiers: [cheap]
    binding_status: UNVALIDATED
    billing_mode: per_generation
    billing_mode_intended: subscription_quota
    billing_mode_status: NOT_CONFIRMED
    cost_status: NOT_CONFIRMED
    gated: true
  - id: fake-strong-a
    official_name: Fake Strong A
    provider: fake-text
    category: text
    modalities: [text]
    capabilities: [text_generation, reasoning]
    tiers: [strong]
    binding_status: UNVALIDATED
    billing_mode: per_generation
    billing_mode_intended: subscription_quota
    billing_mode_status: NOT_CONFIRMED
    cost_status: NOT_CONFIRMED
    gated: true
  - id: fake-confirmed
    official_name: Fake Confirmed Free
    provider: fake-confirmed
    category: text
    modalities: [text]
    capabilities: [text_generation]
    tiers: [cheap]
    binding_status: STAGING_VERIFIED
    billing_mode: subscription_quota
    cost_status: CONFIRMED
    gated: false
  - id: fake-paid-text
    official_name: Fake Paid Text
    provider: fake-paid
    category: text
    modalities: [text]
    capabilities: [text_generation, json_mode]
    tiers: [cheap]
    binding_status: UNVALIDATED
    billing_mode: per_generation
    cost_status: CONFIRMED
    gated: true
tiers:
  cheap:
    label: 经济
    purpose: synthetic cheap tier
    primary: fake-cheap-a
    fallback: [fake-cheap-b]
    eligible: [fake-cheap-a, fake-cheap-b, fake-confirmed, fake-paid-text]
    requires: [text_generation]
    gated: true
    status: active
  strong:
    label: 强模型
    purpose: synthetic strong tier
    primary: fake-strong-a
    fallback: []
    eligible: [fake-strong-a]
    requires: [text_generation, reasoning]
    gated: true
    status: active
  json_tier:
    label: JSON 输出
    purpose: synthetic tier that requires json_mode
    primary: fake-cheap-a
    fallback: []
    eligible: [fake-cheap-a, fake-confirmed]
    requires: [text_generation, json_mode]
    gated: true
    status: active
  deterministic:
    label: 确定性
    purpose: deterministic tools (never calls a model)
    calls_model: false
    primary: null
    fallback: []
    eligible: []
    gated: false
    status: active
routing_policy:
  version: 1
  default_segment_by_preset:
    alpha: seg-cheap
    beta: seg-strong
    gamma: seg-det
routing_segments:
  - id: seg-cheap
    role_key: alpha
    role_label: Alpha
    preset_ids: [alpha]
    tier: cheap
    primary: fake-cheap-a
    fallback: [fake-cheap-b]
    allow_fallback: true
    fallback_policy: tier_default
    default: true
  - id: seg-strong
    role_key: beta
    role_label: Beta
    preset_ids: [beta]
    tier: strong
    primary: fake-strong-a
    fallback: []
    allow_fallback: false
    fallback_policy: no_fallback
    default: true
  - id: seg-det
    role_key: gamma
    role_label: Gamma
    preset_ids: [gamma]
    tier: deterministic
    primary: null
    fallback: []
    allow_fallback: false
    fallback_policy: tier_default
    default: true
`;

/* -------------------------------------------------------------------------- */
/* Fake rebuild CLI (CJS so it runs from any temp cwd via absolute path)       */
/* -------------------------------------------------------------------------- */
export const FAKE_REBUILD_SOURCE = String.raw`'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const args = process.argv.slice(2);
function arg(name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; }
const repo = arg('--repo');
const presetsPath = arg('--presets');
const rosterPath = arg('--roster');
const callsLog = arg('--calls');
const YAML = require(path.join(repo, 'node_modules', 'yaml'));
function out(obj, code) { process.stdout.write(JSON.stringify(obj) + '\n'); if (code) process.exit(code); }
let raw;
try { raw = fs.readFileSync(process.env.ARMYWAN_REGISTRY_PATH || '', 'utf8'); } catch (e) { out({ ok: false, error: 'registry_unreadable', errors: [String(e && e.message || e)] }, 1); }
const data = YAML.parse(raw);
const sha = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
const problems = [];
const tiers = data.tiers || {};
const models = {};
for (const m of data.models || []) models[m.id] = m;
const segs = data.routing_segments || [];
for (const seg of segs) {
  const t = tiers[seg.tier];
  if (!t) { problems.push('segment ' + seg.id + ': unknown tier ' + seg.tier); continue; }
  const expPrimary = t.primary == null ? null : t.primary;
  const expFallback = seg.fallback_policy === 'no_fallback' ? [] : (t.fallback || []);
  const expAllow = expFallback.length > 0;
  if ((seg.primary == null ? null : seg.primary) !== expPrimary) problems.push('segment ' + seg.id + ': primary ' + seg.primary + ' != tiers[' + seg.tier + '].primary ' + expPrimary);
  if (JSON.stringify(seg.fallback || []) !== JSON.stringify(expFallback)) problems.push('segment ' + seg.id + ': fallback differs from tiers[' + seg.tier + ']');
  if (Boolean(seg.allow_fallback) !== expAllow) problems.push('segment ' + seg.id + ': allow_fallback != (fallback.length > 0)');
}
if (problems.length) out({ ok: false, error: 'registry_invalid', errors: problems }, 1);
const map = (data.routing_policy && data.routing_policy.default_segment_by_preset) || {};
const keys = Object.keys(map);
function segView(seg, isDefault) {
  const t = tiers[seg.tier] || {};
  const fb = seg.fallback_policy === 'no_fallback' ? [] : (t.fallback || []).slice();
  return { id: seg.id, tier: seg.tier, default: Boolean(isDefault), primary: t.primary == null ? null : t.primary, fallback: fb, allow_fallback: fb.length > 0, gated: Boolean(seg.gated) };
}
const presets = [];
const rows = [];
for (const key of keys) {
  const defId = map[key];
  const def = segs.find((s) => s.id === defId);
  if (!def) { out({ ok: false, error: 'registry_invalid', errors: ['default segment missing for preset ' + key] }, 1); }
  const t = tiers[def.tier] || {};
  const primary = t.primary == null ? null : t.primary;
  const fallback = def.fallback_policy === 'no_fallback' ? [] : (t.fallback || []).slice();
  const allow = fallback.length > 0;
  const provider = primary && models[primary] ? models[primary].provider : null;
  const presetSegments = segs.filter((s) => (s.preset_ids || []).includes(key)).map((s) => segView(s, s.id === defId));
  const router = { role: key, provider: provider, model: primary, segment: def.id, tier: def.tier, primary: primary, fallback: fallback, allow_fallback: allow, segments: presetSegments };
  presets.push({ id: 'preset-' + key, config: { id: key, plugins: [{ id: 'armywan-model-router', config: router }] } });
  rows.push({ preset_id: key, id: 'preset-' + key, model: { provider: provider, model: primary }, routing: { segment_id: def.id, tier: def.tier, primary: primary, fallback: fallback, allow_fallback: allow, segments: presetSegments } });
}
fs.writeFileSync(presetsPath, '// generated by tests/v5-portal-routing-fixture.mjs fake rebuild\nexport const ARMYWAN_PRESETS = ' + JSON.stringify(presets, null, 2) + ';\n', 'utf8');
fs.writeFileSync(rosterPath, JSON.stringify({ routing_registry: { path: 'integrations/dsh-settings/model-registry.yaml', sha256: sha, registry_version: data.registry_version == null ? 3 : data.registry_version }, rows: rows }, null, 2) + '\n', 'utf8');
if (callsLog) fs.appendFileSync(callsLog, JSON.stringify({ tool: 'fake-rebuild', argv: args, registry_sha256: sha, presets: presets.length, rows: rows.length }) + '\n', 'utf8');
out({ ok: true, registry_sha256: sha, presets: presets.length, rows: rows.length, message: 'fake rebuild complete' }, 0);
`;

/* -------------------------------------------------------------------------- */
/* Fake trial CLI (ESM, receives --repo/--root/--calls after its own args)     */
/* -------------------------------------------------------------------------- */
export const FAKE_TRIAL_SOURCE = String.raw`import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
function arg(name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; }
const model = arg('--model');
const root = arg('--root');
const callsLog = arg('--calls');
if (callsLog) fs.appendFileSync(callsLog, JSON.stringify({ tool: 'fake-trial', argv: args, model, allow_paid: args.includes('--allow-paid'), founder_approval: args.includes('--founder-approval') }) + '\n', 'utf8');
if (!model) { process.stdout.write(JSON.stringify({ ok: false, status: 'invalid_request', reason: 'missing_model', real: false }) + '\n'); process.exit(4); }
const rel = 'evidence/v5/routing/trials/fake-trial-' + model + '.json';
const abs = path.join(root, ...rel.split('/'));
fs.mkdirSync(path.dirname(abs), { recursive: true });
fs.writeFileSync(abs, JSON.stringify({ synthetic: true, model, real: true, call_performed: true, note: 'offline fake trial — no network, no spend' }, null, 2) + '\n', 'utf8');
process.stdout.write(JSON.stringify({ ok: true, status: 'completed', real: true, call_performed: true, model: model, provider: 'fake-confirmed', kind: 'text', reason: 'fake_offline_call', duration_ms: 12, evidence_path: rel }) + '\n');
process.exit(0);
`;

/**
 * Create the synthetic repo-root under tmpRoot and return paths + injected commands.
 * The initial presets.js / roster.json are produced by running the fake rebuild once,
 * so the fixture starts out internally consistent (registry <-> presets <-> roster).
 */
export function buildRoutingFixture({ tmpRoot, repoRoot }) {
  const packageJson = path.join(tmpRoot, 'package.json');
  fs.writeFileSync(packageJson, `${JSON.stringify({ name: 'armywan-routing-portal-test-root', version: '0.0.0', private: true }, null, 2)}\n`, 'utf8');

  const registryPath = path.join(tmpRoot, 'registry', 'model-registry.yaml');
  const presetsPath = path.join(tmpRoot, 'generated', 'presets.js');
  const rosterPath = path.join(tmpRoot, 'generated', 'roster.json');
  const rebuildScript = path.join(tmpRoot, 'fake', 'fake-rebuild.cjs');
  const trialScript = path.join(tmpRoot, 'fake', 'fake-trial.mjs');
  const rebuildCalls = path.join(tmpRoot, 'fake', 'rebuild-calls.jsonl');
  const trialCalls = path.join(tmpRoot, 'fake', 'trial-calls.jsonl');
  const dshHome = path.join(tmpRoot, 'dsh-home');
  for (const dir of [path.dirname(registryPath), path.dirname(presetsPath), path.dirname(rebuildScript), dshHome]) fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(registryPath, SYNTHETIC_REGISTRY_YAML, 'utf8');
  fs.writeFileSync(rebuildScript, FAKE_REBUILD_SOURCE, 'utf8');
  fs.writeFileSync(trialScript, FAKE_TRIAL_SOURCE, 'utf8');

  // The trial/rebuild runners only need the repo for node_modules/yaml (fake rebuild).
  const rebuildCmd = [process.execPath, rebuildScript, '--json', '--repo', repoRoot, '--presets', presetsPath, '--roster', rosterPath, '--calls', rebuildCalls];
  const trialCmd = [process.execPath, trialScript, '--repo', repoRoot, '--root', tmpRoot, '--calls', trialCalls];

  // Seed presets.js + roster.json from the synthetic registry (same fake generator).
  const seed = spawnSync(rebuildCmd[0], rebuildCmd.slice(1), {
    cwd: tmpRoot, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, ARMYWAN_REGISTRY_PATH: registryPath },
  });
  if (seed.status !== 0) throw new Error(`fixture seed rebuild failed (${seed.status}): ${seed.stdout}\n${seed.stderr}`);
  try { fs.unlinkSync(rebuildCalls); } catch { /* not created */ }
  fs.writeFileSync(rebuildCalls, '', 'utf8');
  fs.writeFileSync(trialCalls, '', 'utf8');

  // Credentials index: names only. The sentinel values must never reach a response.
  fs.writeFileSync(path.join(dshHome, '.credentials.yaml'), [
    'refs:',
    '  ARMYWAN_PORTAL_TEST_KEY: "cred-SECRET-SENTINEL-VALUE-67890"',
    '  ARMYWAN_PORTAL_TEST_CONFIRMED_KEY: "cred-CONFIRMED-SENTINEL-24680"',
    'records: {}',
    '',
  ].join('\n'), 'utf8');

  return {
    root: tmpRoot, registryPath, presetsPath, rosterPath, rebuildScript, trialScript,
    rebuildCalls, trialCalls, dshHome, rebuildCmd, trialCmd, v5Dir: path.join(tmpRoot, 'var', 'v5'),
  };
}

export function readJsonLines(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l));
}
