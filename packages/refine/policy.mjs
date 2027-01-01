// RQ-308 refine-channel policy loader (JianYing draft structure, OpenFilm pin,
// variant QA re-gate). All thresholds/pins live in policies/refine-policy.yaml.
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { sha256Hex, stableStringify } from '../qa/policy.mjs';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REFINE_POLICY_REL_PATH = 'policies/refine-policy.yaml';

export function assertRefinePolicy(policy) {
  if (!policy || typeof policy !== 'object') throw new Error('refine policy must be a parsed object');
  if (policy.schema !== 'armywan.refine-policy.v1') throw new Error(`unexpected refine policy schema: ${policy.schema}`);
  const jy = policy.jianying;
  if (!jy || typeof jy !== 'object') throw new Error('refine policy jianying section is required');
  if (jy.status !== 'UNVERIFIED') throw new Error('refine policy jianying.status must stay UNVERIFIED until founder real-device verification exists');
  if (jy.real_device_verified !== false) throw new Error('refine policy jianying.real_device_verified must be false in the committed baseline');
  const tracks = jy.tracks ?? {};
  for (const key of ['video', 'subtitle', 'voice', 'sfx', 'bgm']) {
    if (typeof tracks[key] !== 'string' || tracks[key].length === 0) throw new Error(`refine policy jianying.tracks.${key} is required`);
  }
  if (new Set(Object.values(tracks)).size !== Object.values(tracks).length) throw new Error('refine policy jianying.tracks.* ids must be distinct');
  for (const key of ['voice_volume', 'sfx_volume', 'bgm_volume']) {
    if (typeof jy.audio_mix?.[key] !== 'number') throw new Error(`refine policy jianying.audio_mix.${key} is required`);
  }
  for (const key of ['font_size', 'alignment', 'line_spacing', 'render_index']) {
    if (typeof jy.subtitle?.[key] !== 'number') throw new Error(`refine policy jianying.subtitle.${key} is required`);
  }
  if (!Number.isInteger(jy.canvas?.width) || !Number.isInteger(jy.canvas?.height) || !Number.isInteger(jy.canvas?.fps)) throw new Error('refine policy jianying.canvas width/height/fps are required integers');
  if (!Array.isArray(jy.required_founder_checks) || jy.required_founder_checks.length === 0) throw new Error('refine policy jianying.required_founder_checks is required');
  if (!Array.isArray(jy.archive?.allowed_conclusions) || jy.archive.allowed_conclusions.length === 0) throw new Error('refine policy jianying.archive.allowed_conclusions is required');

  const of = policy.openfilm;
  if (!of || typeof of !== 'object') throw new Error('refine policy openfilm section is required');
  if (!Array.isArray(of.registry) || of.registry.length === 0) throw new Error('refine policy openfilm.registry is required');
  if (typeof of.founder_enabled !== 'boolean') throw new Error('refine policy openfilm.founder_enabled must be a boolean');
  const entry = of.registry.find((r) => r && r.id === 'openfilm');
  if (!entry) throw new Error('refine policy openfilm.registry must contain the openfilm entry');
  if (entry.commit !== of.expected_commit) throw new Error('refine policy openfilm registry commit must equal expected_commit');
  if (entry.package_version !== of.expected_package_version) throw new Error('refine policy openfilm registry package_version must equal expected_package_version');
  if (entry.package_pin !== `${entry.package_name}@${entry.package_version}`) throw new Error('refine policy openfilm registry package_pin must be name@version');
  if (!Array.isArray(entry.args) || !entry.args.includes(entry.package_pin)) throw new Error('refine policy openfilm registry args must pin the exact package version');
  if (entry.args.some((a) => /@latest\b/i.test(String(a)))) throw new Error('refine policy openfilm registry must never use @latest');
  for (const key of ['entry_sha256', 'package_json_sha256']) {
    if (!/^[a-f0-9]{64}$/.test(String(entry[key] ?? ''))) throw new Error(`refine policy openfilm registry.${key} must be a sha256 hex digest`);
  }
  if (entry.status !== 'REGISTERED_PINNED_DISABLED' && of.founder_enabled === false) throw new Error('refine policy openfilm registry status must be REGISTERED_PINNED_DISABLED while founder_enabled is false');
  if (!Array.isArray(policy.variants?.origin_values) || policy.variants.origin_values.length === 0) throw new Error('refine policy variants.origin_values is required');
  for (const origin of ['human_edit', 'founder_refinement']) {
    if (!policy.variants.origin_values.includes(origin)) throw new Error(`refine policy variants.origin_values must include ${origin}`);
  }
  return true;
}

export function loadRefinePolicy({ root = REPO_ROOT, policyPath = REFINE_POLICY_REL_PATH } = {}) {
  const abs = isAbsolute(policyPath) ? policyPath : resolve(root, policyPath);
  const raw = readFileSync(abs, 'utf8');
  const policy = YAML.parse(raw);
  assertRefinePolicy(policy);
  const meta = {
    path: isAbsolute(policyPath) ? policyPath.split(/[\\/]/).slice(-2).join('/') : policyPath,
    sha256: sha256Hex(raw),
    version: policy.version,
    schema: policy.schema,
    id: policy.id,
  };
  return { policy, meta };
}

let cachedDefault = null;
export function getDefaultRefinePolicy() {
  if (!cachedDefault) cachedDefault = loadRefinePolicy();
  return cachedDefault;
}

export function resolveRefinePolicyContext(policy, policyMeta) {
  if (policy === undefined || policy === null) {
    const bundle = getDefaultRefinePolicy();
    return { policy: bundle.policy, meta: policyMeta ?? bundle.meta };
  }
  assertRefinePolicy(policy);
  const meta = policyMeta ?? {
    path: '(in-memory)',
    sha256: sha256Hex(stableStringify(policy)),
    version: policy.version,
    schema: policy.schema,
    id: policy.id,
  };
  return { policy, meta };
}
