// RQ-304 QA policy loader + shared helpers.
// All thresholds live in policies/qa-policy.yaml; nothing here is a threshold.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const QA_POLICY_REL_PATH = 'policies/qa-policy.yaml';

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

// Deterministic JSON for hashing inputs (sorted object keys).
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function pathValue(obj, dotted) {
  return dotted.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
}

function needNumber(policy, dotted, { integer = false, min = null } = {}) {
  const value = pathValue(policy, dotted);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`QA policy is missing numeric threshold ${dotted}`);
  if (integer && !Number.isInteger(value)) throw new Error(`QA policy threshold ${dotted} must be an integer`);
  if (min != null && value < min) throw new Error(`QA policy threshold ${dotted}=${value} must be >= ${min}`);
}

function needArray(policy, dotted, { minItems = 1 } = {}) {
  const value = pathValue(policy, dotted);
  if (!Array.isArray(value) || value.length < minItems) throw new Error(`QA policy is missing non-empty list ${dotted}`);
}

// Every threshold the gate reads must be present in the YAML. This keeps
// "thresholds all in config" true at runtime instead of by convention only.
export const REQUIRED_QA_THRESHOLDS = Object.freeze([
  'pre_compose.min_shots',
  'pre_compose.shot_duration_s.min',
  'pre_compose.shot_duration_s.max',
  'pre_compose.total_duration_s.min',
  'pre_compose.total_duration_s.max',
  'post_render.video.fps_tolerance',
  'post_render.video.duration_tolerance_s',
  'post_render.video.fallback_target.width',
  'post_render.video.fallback_target.height',
  'post_render.video.fallback_target.fps',
  'post_render.video.fallback_target.duration_s',
  'post_render.frames.sample_count',
  'post_render.frames.jpeg_quality',
  'post_render.frames.black_luma_max',
  'post_render.frames.corrupt_luma_std_min',
  'post_render.frames.corrupt_edge_energy_min',
  'post_render.frames.corrupt_color_buckets_min',
  'post_render.frames.max_black_frames',
  'post_render.frames.max_corrupt_frames',
  'post_render.audio.sample_rate_min',
  'post_render.audio.min_duration_ratio',
  'post_render.audio.silence_mean_volume_dbfs',
  'post_render.audio.silence_noise_db',
  'post_render.audio.silence_min_duration_s',
  'post_render.audio.min_voiced_ratio',
  'post_render.audio.loudness.target_min_lufs',
  'post_render.audio.loudness.target_max_lufs',
  'post_render.audio.loudness.conditional_tolerance_lu',
  'post_render.audio.loudness.true_peak_max_dbfs',
  'post_render.audio.loudness.true_peak_conditional_max_dbfs',
  'post_render.subtitles.min_cues',
  'post_render.subtitles.max_cue_duration_s',
  'post_render.subtitles.out_of_range_tolerance_s',
  'post_render.subtitles.target_voice_coverage_min',
  'post_render.subtitles.hard_voice_coverage_min',
  'post_render.subtitles.target_subtitle_coverage_min',
  'post_render.subtitles.hard_subtitle_coverage_min',
]);

export function assertQaPolicy(policy) {
  if (!policy || typeof policy !== 'object') throw new Error('QA policy must be a parsed object');
  for (const dotted of REQUIRED_QA_THRESHOLDS) {
    const integer = dotted.endsWith('sample_count') || dotted.endsWith('jpeg_quality') || dotted.endsWith('max_black_frames') || dotted.endsWith('max_corrupt_frames') || dotted.endsWith('min_cues');
    needNumber(policy, dotted, { integer, min: integer ? 0 : null });
  }
  needNumber(policy, 'pre_compose.min_shots', { integer: true, min: 1 });
  if (policy.post_render.frames.sample_count < 5) throw new Error('QA policy post_render.frames.sample_count must be >= 5 (RQ-304 requires at least 5 extracted frames)');
  if (!Array.isArray(policy.stages) || policy.stages.length === 0) throw new Error('QA policy stages list is required');
  const stages = new Set(policy.stages);
  for (const key of ['pre_compose', 'post_render']) {
    const map = policy[key]?.return_stage_by_code;
    if (!map || typeof map !== 'object' || Object.keys(map).length === 0) throw new Error(`QA policy ${key}.return_stage_by_code is required`);
    for (const [code, stage] of Object.entries(map)) {
      if (!stages.has(stage)) throw new Error(`QA policy ${key}.return_stage_by_code.${code} names unknown stage "${stage}"`);
    }
  }
  for (const field of ['pass', 'conditional', 'fail']) {
    if (typeof policy.verdicts?.[field] !== 'string') throw new Error(`QA policy verdicts.${field} is required`);
  }
  if (policy.verdicts.pass === policy.verdicts.fail || policy.verdicts.conditional === policy.verdicts.fail) throw new Error('QA policy verdict labels must be distinct');
  needArray(policy, 'pre_compose.renderer_registry');
  needArray(policy, 'pre_compose.required_delivery_fields');
  needArray(policy, 'post_render.video.allowed_resolutions');
  needArray(policy, 'post_render.video.allowed_fps');
  if (policy.pre_compose.shot_duration_s.min > policy.pre_compose.shot_duration_s.max) throw new Error('QA policy shot_duration_s min > max');
  if (policy.pre_compose.total_duration_s.min > policy.pre_compose.total_duration_s.max) throw new Error('QA policy total_duration_s min > max');
  if (policy.post_render.audio.loudness.target_min_lufs >= policy.post_render.audio.loudness.target_max_lufs) throw new Error('QA policy loudness target_min_lufs must be < target_max_lufs');
  if (policy.post_render.subtitles.hard_voice_coverage_min > policy.post_render.subtitles.target_voice_coverage_min) throw new Error('QA policy hard voice coverage must be <= target voice coverage');
  if (policy.post_render.subtitles.hard_subtitle_coverage_min > policy.post_render.subtitles.target_subtitle_coverage_min) throw new Error('QA policy hard subtitle coverage must be <= target subtitle coverage');
  return true;
}

// Returns { policy, meta } where meta is safe to persist in reports/evidence
// (repo-relative path + sha256 of the YAML; never an absolute machine path).
export function loadQaPolicy({ root = REPO_ROOT, policyPath = QA_POLICY_REL_PATH } = {}) {
  const abs = isAbsolute(policyPath) ? policyPath : resolve(root, policyPath);
  const raw = readFileSync(abs, 'utf8');
  const policy = YAML.parse(raw);
  assertQaPolicy(policy);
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
export function getDefaultQaPolicy() {
  if (!cachedDefault) cachedDefault = loadQaPolicy();
  return cachedDefault;
}

// Normalise the (policy, policyMeta) pair every gate accepts. Callers may pass
// a structuredClone of the policy to exercise alternate thresholds; the meta
// hash then reflects the in-memory policy actually applied.
export function resolveQaPolicyContext(policy, policyMeta) {
  if (policy === undefined || policy === null) {
    const bundle = getDefaultQaPolicy();
    return { policy: bundle.policy, meta: policyMeta ?? bundle.meta };
  }
  assertQaPolicy(policy);
  const meta = policyMeta ?? {
    path: '(in-memory)',
    sha256: sha256Hex(stableStringify(policy)),
    version: policy.version,
    schema: policy.schema,
    id: policy.id,
  };
  return { policy, meta };
}
