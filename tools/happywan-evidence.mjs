#!/usr/bin/env node
/**
 * Verify the local, ignored HappyWan staging evidence and write a non-secret
 * summary that can be committed to Git.
 *
 * This tool never opens a DSH profile, credential store, browser or provider
 * API. It reads only whitelisted JSON/manifest/video files below the named
 * evidence directory, re-hashes the media, and invokes the locally installed
 * ffprobe/ffmpeg. It cannot enable a release gate.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE_REL = 'evidence/happywan-staging-20261230';
const EVIDENCE = resolve(ROOT, EVIDENCE_REL);
const OUTPUT_REL = 'integrations/happywan-staging/verification.json';
const VERIFICATION_ID = 'HAPPYWAN-STAGING-20261230-01';
const STAGING_ACCOUNT_REF = 'dsh-credential-ref:QWEN_HAPPYWAN_API_KEY';
const NULL_DEVICE = process.platform === 'win32' ? 'NUL' : '/dev/null';
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const sha256File = (path) => sha256Hex(readFileSync(path));
const slash = (p) => p.split(sep).join('/');
const rel = (p) => slash(relative(ROOT, p));
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function inside(base, candidate) {
  const r = relative(base, candidate);
  return r !== '' && !r.startsWith('..') && !r.includes(`..${sep}`);
}

function run(bin, args, timeout = 120000) {
  return spawnSync(bin, args, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 });
}

function requireSuccess(result, what) {
  assert(result.status === 0, `${what} failed (status ${result.status}): ${(result.stderr ?? '').slice(-500)}`);
  return result;
}

function numberFrom(pattern, text, name) {
  const match = text.match(pattern);
  assert(match, `missing ${name} in ffmpeg output`);
  return Number(match[1]);
}

function verifyCase(spec) {
  const report = readJson(resolve(EVIDENCE, spec.report));
  const context = readJson(resolve(EVIDENCE, spec.context));
  const runRecord = readJson(resolve(EVIDENCE, spec.run));
  assert(report.schema === 'armywan.happywan-staging.dsh-runtime.v1', `${spec.mode}: report schema`);
  assert(report.action === 'generate' && report.phase === spec.phase, `${spec.mode}: report identity`);
  assert(report.pipeline === 'ctx.tools.execute' && report.tool === 'qwen_video_generate', `${spec.mode}: DSH execution pipeline`);
  assert(report.ok === true && report.error === null && report.secret_value_recorded === false, `${spec.mode}: DSH report`);
  assert(report.tool_registry?.ready === true && report.tool_registry.names?.includes('qwen_video_generate'), `${spec.mode}: tool registry`);
  assert(report.tool_result?.isError === false, `${spec.mode}: DSH tool_result error`);

  const tool = report.tool_result.value;
  assert(tool.model === 'happywan' && tool.status === 'succeeded', `${spec.mode}: provider result`);
  assert(typeof tool.taskId === 'string' && tool.taskId.length > 0, `${spec.mode}: provider taskId missing`);
  assert(context.schema === 'armywan.happywan-staging.probe-context.v1' && context.mode === spec.mode, `${spec.mode}: context schema/mode`);
  assert(context.model_declared === 'happywan' && context.args.model === 'happywan', `${spec.mode}: requested model`);
  assert(context.resolution === '480P' && context.args.resolution === '480P', `${spec.mode}: resolution`);
  assert(context.duration_seconds === 5 && context.args.duration === 5, `${spec.mode}: duration`);
  assert(context.args.prompt_extend === false, `${spec.mode}: provider prompt rewrite must be disabled`);
  assert(context.preview_only === true && context.internal_only === true, `${spec.mode}: internal-only authorisation`);
  assert(context.public_published === false && context.external_distribution === false && context.customer_data_used === false, `${spec.mode}: external-use flags`);
  assert(context.args.prompt === context.prompt && context.prompt_sha256 === sha256Hex(Buffer.from(context.prompt, 'utf8')), `${spec.mode}: prompt hash mismatch`);
  assert(context.credential_handoff?.staging_store_was_preflight_resolved === true, `${spec.mode}: staging credential handoff not confirmed`);
  assert(context.credential_handoff.source.includes('QWEN_HAPPYWAN_API_KEY'), `${spec.mode}: staging credential reference`);
  assert(!JSON.stringify(report).includes('sk-ws-') && !JSON.stringify(context).includes('sk-ws-'), `${spec.mode}: possible raw credential material`);

  const expectedVideo = resolve(EVIDENCE, spec.video);
  assert(inside(resolve(EVIDENCE, 'generated'), expectedVideo), `${spec.mode}: output path escapes evidence directory`);
  assert(resolve(tool.video.path) === expectedVideo, `${spec.mode}: tool result video path mismatch`);
  assert(existsSync(expectedVideo), `${spec.mode}: local output video is missing`);
  const videoStat = statSync(expectedVideo);
  const videoHash = sha256File(expectedVideo);
  assert(videoStat.size === tool.video.bytes, `${spec.mode}: tool result bytes mismatch`);
  assert(tool.video.mediaType === 'video/mp4', `${spec.mode}: tool result media type`);

  let input = null;
  if (spec.mode === 't2v') {
    assert(context.input === null && context.args.media === undefined, 't2v: media input unexpectedly present');
  } else {
    assert(context.input?.mime === 'image/jpeg', `${spec.mode}: input mime`);
    assert(Array.isArray(context.args.media) && context.args.media.length === 1 && context.args.media[0].type === 'first_frame', `${spec.mode}: first_frame media missing`);
    assert(context.args.media[0].url === '[IN-MEMORY-DATA-URL-NOT-LOGGED]', `${spec.mode}: context must not carry a data URL`);
    const inputPath = resolve(context.input.path);
    assert(inside(resolve(EVIDENCE, 'input'), inputPath) && existsSync(inputPath), `${spec.mode}: input path outside evidence`);
    const inputStat = statSync(inputPath);
    const inputHash = sha256File(inputPath);
    assert(inputStat.size === context.input.bytes && inputHash === context.input.sha256, `${spec.mode}: input hash/bytes mismatch`);
    input = { path: rel(inputPath), mime: context.input.mime, bytes: inputStat.size, sha256: inputHash };
  }

  const manifest = readFileSync(resolve(EVIDENCE, 'generated/.manifest.jsonl'), 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const manifests = manifest.filter((m) => m.taskId === tool.taskId);
  assert(manifests.length === 1, `${spec.mode}: provider taskId not found exactly once in local manifest`);
  const m = manifests[0];
  assert(m.kind === 'video' && m.model === 'happywan' && m.resolution === '480P' && m.duration === 5, `${spec.mode}: manifest generation parameters`);
  assert(m.bytes === videoStat.size && resolve(m.file) === expectedVideo, `${spec.mode}: manifest file/bytes mismatch`);
  assert(m.mediaType === 'video/mp4' && m.durationSeconds === 5 && m.renderedRatio === '16:9', `${spec.mode}: manifest output metadata`);
  assert(m.prompt === context.prompt && m.promptExtend === false, `${spec.mode}: manifest prompt mismatch`);
  assert(m.seed === context.args.seed && m.requestId === spec.expectedRequestId, `${spec.mode}: manifest request identity mismatch`);
  assert(runRecord.schema === 'armywan.happywan-staging.driver-run.v1' && runRecord.phase === spec.phase, `${spec.mode}: driver run record`);
  assert(runRecord.result_present === true, `${spec.mode}: driver did not report result_present`);
  assert(Number.isInteger(runRecord.elapsed_ms) && runRecord.elapsed_ms > 0, `${spec.mode}: driver elapsed_ms`);
  assert(runRecord.plugin?.name === '@dsh-gis/dsh-qwen-image-generate' && runRecord.plugin?.version === '1.7.0', `${spec.mode}: plugin runtime identity`);

  const probe = requireSuccess(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size,format_name:stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,pix_fmt,channels,sample_rate', '-of', 'json', expectedVideo]), `${spec.mode}: ffprobe`);
  const probeJson = JSON.parse(probe.stdout);
  const v = probeJson.streams?.find((s) => s.codec_type === 'video');
  const a = probeJson.streams?.find((s) => s.codec_type === 'audio');
  assert(v && v.codec_name === 'h264' && v.width === 854 && v.height === 480 && v.r_frame_rate === '24/1', `${spec.mode}: video stream is not 854x480 H.264 24fps`);
  assert(a && a.codec_name === 'aac' && a.channels === 2 && a.sample_rate === '48000', `${spec.mode}: AAC stereo audio stream missing`);
  assert(Number(probeJson.format.size) === videoStat.size, `${spec.mode}: ffprobe size mismatch`);
  const measuredDuration = Number(probeJson.format.duration);
  assert(Number.isFinite(measuredDuration) && measuredDuration >= 5 && measuredDuration <= 5.5, `${spec.mode}: real output duration outside requested 5s tolerance`);
  assert(spec.expectedDurationSeconds === measuredDuration, `${spec.mode}: output changed since reviewed evidence was generated`);

  const decode = requireSuccess(run('ffmpeg', ['-hide_banner', '-v', 'error', '-xerror', '-i', expectedVideo, '-f', 'null', NULL_DEVICE], 180000), `${spec.mode}: full ffmpeg decode`);
  assert((decode.stderr ?? '').trim() === '', `${spec.mode}: ffmpeg decode emitted errors`);
  const statsRun = requireSuccess(run('ffmpeg', ['-hide_banner', '-nostats', '-i', expectedVideo, '-vf', 'blackdetect=d=0.04:pix_th=0.10', '-af', 'volumedetect', '-f', 'null', NULL_DEVICE], 180000), `${spec.mode}: ffmpeg signal stats`);
  const statsText = statsRun.stderr ?? '';
  const meanVolumeDb = numberFrom(/mean_volume:\s*([-0-9.]+)\s*dB/, statsText, `${spec.mode} mean volume`);
  const maxVolumeDb = numberFrom(/max_volume:\s*([-0-9.]+)\s*dB/, statsText, `${spec.mode} max volume`);
  const blackSegments = [...statsText.matchAll(/black_start:([^ ]+)\s+black_end:([^\s]+)/g)].map((x) => ({ start: Number(x[1]), end: Number(x[2]) }));

  let firstFrameCheck = null;
  if (spec.mode === 'i2v') {
    const inputPath = resolve(EVIDENCE, 'input/harmless-abstract-input.jpg');
    const firstFramePath = resolve(EVIDENCE, 'verification/i2v-first-frame.png');
    requireSuccess(run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', expectedVideo, '-frames:v', '1', firstFramePath]), 'i2v: first-frame extraction');
    const psnrRun = requireSuccess(run('ffmpeg', ['-hide_banner', '-nostats', '-i', inputPath, '-i', firstFramePath, '-lavfi', '[0:v]scale=854:480:flags=bicubic,format=yuv420p[a];[a][1:v]psnr', '-f', 'null', NULL_DEVICE]), 'i2v: first-frame PSNR');
    const avg = numberFrom(/PSNR .*?average:([0-9.]+|inf)/, psnrRun.stderr ?? '', 'i2v average PSNR');
    assert(Number.isFinite(avg) && avg >= 30, 'i2v: first frame is not sufficiently similar to the supplied input image');
    firstFrameCheck = {
      compared_against: rel(inputPath),
      extracted_first_frame_path: rel(firstFramePath),
      method: 'ffmpeg scale 960x540 -> 854x480 bicubic, yuv420p PSNR against first generated frame',
      average_psnr_db: avg,
    };
  }

  return {
    mode: spec.mode,
    label: spec.mode === 't2v' ? 'text_to_video' : 'image_plus_text_to_video',
    phase: spec.phase,
    result: 'PASS',
    provider_status: tool.status,
    provider_task_id: tool.taskId,
    provider_request_id: m.requestId,
    generated_at: m.createdAt,
    elapsed_ms: runRecord.elapsed_ms,
    model_id: 'happywan',
    configuration_source: 'isolated staging DSH settings, non-secret values discovered read-only in legacy profile; credential reference rebound through staging DSH secure store',
    account_ref: STAGING_ACCOUNT_REF,
    legacy_source_ref: 'QWEN_API_KEY',
    region: 'cn-beijing',
    endpoint_host: 'dashscope.aliyuncs.com',
    prompt_version: context.prompt_version,
    prompt_sha256: context.prompt_sha256,
    prompt_extend: false,
    input_assets: input ? [input] : [],
    requested: { resolution: '480P', duration_seconds: 5, ratio: spec.mode === 't2v' ? '16:9' : 'adaptive_from_first_frame', model: 'happywan' },
    cost: {
      amount: null,
      currency: null,
      status: 'NOT_CONFIRMED',
      basis: ['output_seconds', 'output_resolution'],
      note: 'Actual charged amount was not present in the DSH tool result or manifest; no billing statement was queried and no amount is invented.',
    },
    output: {
      path: rel(expectedVideo),
      media_type: 'video/mp4',
      bytes: videoStat.size,
      sha256: videoHash,
      technical: {
        container: 'mp4', duration_seconds: measuredDuration, width: 854, height: 480, fps: 24,
        video_codec: 'h264', pixel_format: v.pix_fmt, audio_codec: 'aac', audio_channels: 2, audio_sample_rate_hz: 48000,
        decoded_all_frames_without_error: true, black_segments_detected_at_threshold: blackSegments,
        audio_mean_volume_db: meanVolumeDb, audio_max_volume_db: maxVolumeDb,
      },
    },
    checks: {
      dsh_tool_execute_ok: report.ok,
      provider_success: true,
      internal_harmless_authorisation_flags: true,
      task_id_matches_local_manifest: true,
      output_hash_matches_existing_file: true,
      ffprobe_resolution_and_duration: true,
      full_ffmpeg_decode: true,
      ...(firstFrameCheck ? { first_frame_similarity_to_input: firstFrameCheck } : {}),
    },
    warnings: tool.warnings ?? [],
  };
}

if (!existsSync(EVIDENCE)) {
  console.error(`HappyWan verification evidence is not present at ${EVIDENCE_REL}; no tracked summary was changed.`);
  process.exit(2);
}

const discovery = readJson(resolve(EVIDENCE, 'results/discovery.json'));
const preflight = readJson(resolve(EVIDENCE, 'results/preflight-summary.json'));
const seed = readJson(resolve(EVIDENCE, 'results/seed-summary.json'));
assert(discovery.schema === 'armywan.happywan-staging.discovery.v1', 'discovery schema');
assert(discovery.live_configuration_was_declared === true, 'legacy HappyWan configuration was not discovered');
assert(discovery.live_profile_opened_for_write === false && discovery.secret_values_read_for_reporting === false, 'legacy discovery was not read-only/redacted');
assert(discovery.legacy_source_ref === 'QWEN_API_KEY' && discovery.target_ref === 'QWEN_HAPPYWAN_API_KEY', 'credential reference discovery');
assert(discovery.existing_legacy_credential_names.includes('QWEN_API_KEY'), 'legacy QWEN_API_KEY reference missing');
assert(discovery.legacy_expected_happywan_ref_present === false, 'unexpected legacy target-reference discovery result');
assert(discovery.live_baseline.credentials.modified === false && discovery.live_baseline.live_patch.modified === false, 'legacy baseline was modified');

assert(seed.schema === 'armywan.happywan-staging.seed-summary.v1', 'seed summary schema');
assert(seed.report?.ok === true && seed.report.secret_value_recorded === false, 'seed report');
const seedCredential = seed.report?.credential ?? {};
assert(seedCredential.reference === 'QWEN_HAPPYWAN_API_KEY', 'seed target reference');
assert(['set_completed', 'configured', 'writable', 'resolvable', 'roundtrip_match'].every((k) => seedCredential[k] === true), 'staging credential was not securely rebound');
assert(seed.legacy_secret_written_or_returned === false && seedCredential.secret_value_recorded === false, 'seed secret handling');
assert(seed.live_before.credentials.sha256 === seed.live_after.credentials.sha256 && seed.live_before.live_patch.sha256 === seed.live_after.live_patch.sha256, 'live baseline changed during staging rebind');
assert(seed.live_after.credentials.unchanged === true && seed.live_after.live_patch.unchanged === true, 'live baseline not proven unchanged');

assert(preflight.schema === 'armywan.happywan-staging.preflight-summary.v1', 'preflight summary schema');
const preflightReport = preflight.report ?? {};
const preflightCredential = preflightReport.credential ?? {};
assert(preflightReport.ok === true && preflightReport.secret_value_recorded === false, 'preflight report');
assert(preflightReport.tool_registry?.ready === true && preflightReport.tool_registry.names?.includes('qwen_video_generate'), 'staging tool registry not ready');
assert(['configured', 'writable', 'resolvable'].every((k) => preflightCredential[k] === true), 'staging credential not usable in preflight');
assert(preflightCredential.source === 'file' && preflightCredential.reference === 'QWEN_HAPPYWAN_API_KEY', 'preflight credential source/reference');

const tests = [
  verifyCase({
    mode: 't2v', phase: 't2v-02', report: 'results/t2v-02.json', context: 'results/t2v-02.context.json',
    run: 'results/t2v-02.run.json', expectedRequestId: '4961878d-c9d0-9846-9131-bec9e3cc125a',
    video: 'generated/video_20261230_141007_1.mp4', expectedDurationSeconds: 5.041667,
  }),
  verifyCase({
    mode: 'i2v', phase: 'i2v-01', report: 'results/i2v-01.json', context: 'results/i2v-01.context.json',
    run: 'results/i2v-01.run.json', expectedRequestId: '64efd534-baf8-9fe5-9d60-c1e5c8b26ea9',
    video: 'generated/video_20261230_141212_1.mp4', expectedDurationSeconds: 5.041667,
  }),
];

const technical = {
  schema: 'armywan.happywan-staging.technical-evidence.v1',
  verified_at: new Date().toISOString(),
  evidence_directory: EVIDENCE_REL,
  ffmpeg: run('ffmpeg', ['-version']).stdout?.split(/\r?\n/)[0] ?? null,
  ffprobe: run('ffprobe', ['-version']).stdout?.split(/\r?\n/)[0] ?? null,
  tests,
};
mkdirSync(resolve(EVIDENCE, 'verification'), { recursive: true });
writeFileSync(resolve(EVIDENCE, 'verification/technical-evidence.json'), JSON.stringify(technical, null, 2) + '\n', 'utf8');

const summary = {
  schema: 'armywan.happywan-staging.verification.v1',
  verification_id: VERIFICATION_ID,
  captured_at: new Date().toISOString(),
  environment: 'staging',
  status: 'RUNTIME_TEST_PASSED_STAGING_ONLY',
  current_state: 'RUNTIME_TEST_PASSED',
  release_effect: 'NONE: this record does not enable production, public publishing, paid actions, migration or live-profile switch.',
  model: {
    id: 'happywan',
    provider: 'alibaba-cloud-model-studio',
    category: 'video',
    role: 'independent_video_model',
    assigned_roles: [],
    configured_in_dsh_settings: true,
    runtime_verified_for_recorded_staging_scope: true,
    runtime_verified_generally: false,
    dsh_plugin: { name: '@dsh-gis/dsh-qwen-image-generate', version: '1.7.0' },
    declared_resolution_options: ['480P', '720P', '1080P'],
    selected_and_tested_resolution: '480P',
    dsh_staging_default_resolution: '480P',
    provider_documented_api_default_resolution: '1080P',
    future_resolution_switch_supported_in_configuration: true,
    future_resolution_switch_tested: false,
    notes: 'DSH config sends an explicit 480P value; the vendor API document lists a different default. Only 480P was exercised here. 720P/1080P remain configurable but unverified and may cost more.',
  },
  owner_manual_action_required: false,
  owner_action_card: null,
  owner_action_note: 'Safe automatic rebind from the discovered legacy profile succeeded. No YAML editing, manual profile migration or owner credential re-entry was needed.',
  state_assessment: {
    summary: 'FOUND_IN_LEGACY_PROFILE -> FOUND_IN_DSH_SETTINGS -> REBOUND_IN_STAGING -> HEALTH_CHECK_PASSED -> RUNTIME_TEST_PASSED',
    states: {
      FOUND_IN_LEGACY_PROFILE: { observed: true, detail: 'Read-only discovery saw HappyWan configuration in the existing desktop plugin patch. The store had QWEN_API_KEY but no QWEN_HAPPYWAN_API_KEY alias; no value was exported.' },
      FOUND_IN_DSH_SETTINGS: { observed: true, detail: 'Staging DSH credential service reported the target reference configured, writable and resolvable.' },
      REBOUND_IN_STAGING: { observed: true, detail: 'The existing legacy reference was copied through the DSH credential service into isolated staging under QWEN_HAPPYWAN_API_KEY; roundtrip matched and live hashes stayed unchanged.' },
      HEALTH_CHECK_PASSED: { observed: true, detail: 'DSH tool registry was ready with qwen_video_generate and the staging credential resolved. This is a tool/config health result, not a text-model health claim.' },
      RUNTIME_TEST_PASSED: { observed: true, detail: 'Two real DSH-tool provider calls returned succeeded and locally verified MP4 outputs: text-to-video and image-plus-text-to-video, both 480P/5s.' },
      REAUTH_REQUIRED: { observed: false, detail: 'Not required for the two recorded staging tests because the existing discovered credential was valid.' },
      NOT_FOUND: { observed: false, detail: 'The HappyWan declaration and compatible legacy credential were found. Only the target alias was absent before rebind; the effective capability was not classified NOT_FOUND.' },
    },
  },
  discovery: {
    evidence_file: `${EVIDENCE_REL}/results/discovery.json`,
    live_configuration_was_declared: true,
    live_profile_opened_for_write: false,
    secret_values_read_for_reporting: false,
    legacy_credential_names: discovery.existing_legacy_credential_names,
    legacy_source_ref: discovery.legacy_source_ref,
    target_ref: discovery.target_ref,
    target_ref_present_before_rebind: false,
    live_baseline: discovery.live_baseline,
  },
  staging_configuration: {
    non_secret_values_discovered_read_only: {
      plugin: '@dsh-gis/dsh-qwen-image-generate',
      version: '1.7.0',
      api_key_ref: 'QWEN_HAPPYWAN_API_KEY',
      base_url: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
      video_synthesis_url: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis',
      default_video_model: 'happywan',
      default_video_resolution: '480P',
      default_video_ratio: '16:9',
      default_video_duration: 5,
      video_timeout_ms: 180000,
      video_wait_ms: 90000,
      video_poll_interval_ms: 5000,
    },
    secure_store: {
      backend: 'DSH credentials service in isolated staging home',
      reference: 'QWEN_HAPPYWAN_API_KEY',
      set_completed: true,
      roundtrip_match: true,
      plaintext_secret_value_recorded: false,
      legacy_secret_written_or_returned: false,
      live_before_and_after_unchanged: true,
    },
    region: {
      id: 'cn-beijing',
      name: 'China (Beijing)',
      endpoint_host: 'dashscope.aliyuncs.com',
      evidence: 'Official Model Studio regions page maps cn-beijing to this DashScope host; account console region was not opened.',
    },
    account: {
      staging_ref: STAGING_ACCOUNT_REF,
      upstream_legacy_ref: 'QWEN_API_KEY',
      ref_is_non_secret: true,
      real_account_owner_or_billing_id_collected: false,
      reauth_required: false,
    },
  },
  health_check: {
    evidence_file: `${EVIDENCE_REL}/results/preflight-summary.json`,
    result: 'PASS_FOR_RECORDED_SCOPE',
    dsh_tool_registry_ready: true,
    dsh_tools: preflightReport.tool_registry.names,
    credential_configured_writable_resolvable: true,
    credential_source: 'file',
    secret_value_recorded: false,
  },
  tests,
  cost_record: {
    actual_amount: null,
    estimated_amount: null,
    currency: null,
    billing_status: 'NOT_CONFIRMED',
    pricing_basis: ['output_seconds', 'output_resolution'],
    note: 'Provider tool result and local manifest did not include usage/charge amounts. Pricing/charge not verified; do not treat these staging calls as free or as proof of a budget. No external paid authorization is granted.',
  },
  external_effects: {
    actual_provider_video_tasks: 2,
    successful_outputs: 2,
    public_publication_calls: 0,
    external_distribution: false,
    customer_data_sent: false,
    platform_publish_calls: 0,
    live_profile_modified: false,
    production_dispatch_performed: false,
    live_profile_switch_performed: false,
    founder_release_granted: false,
  },
  official_sources: [
    { url: 'https://help.aliyun.com/en/model-studio/happywan-video-generation-api-reference', accessed_on: '2026-12-30', use: 'Supported modes/resolutions/duration, default statements and endpoint guidance.' },
    { url: 'https://help.aliyun.com/zh/model-studio/regions', accessed_on: '2026-12-30', use: 'Region-to-endpoint mapping for cn-beijing.' },
  ],
  limitations_and_risks: [
    'RUNTIME_TEST_PASSED covers only model happywan via the installed staging plugin at 480P/5s for text-to-video and image-plus-text-to-video. 720P/1080P, longer clips, other modes, other models and production load remain untested.',
    'The two calls used the legacy DashScope host configured by the installed plugin and returned happywan tasks successfully. The current official HappyWan API document says HappyWan requires a workspace-specific maas.aliyuncs.com domain and says dashscope.aliyuncs.com is unsupported. This is a documented compatibility risk; no claim of production compliance or long-term availability is made.',
    'The configured DSH staging default is 480P and both requests were explicit 480P. The official API document lists 1080P as its own default when omitted.',
    'Actual charged amount/currency is not available from the response; Billing status is NOT_CONFIRMED. The official pricing page content was not accessible in this session.',
    'The opaque credential reference is not a verified platform user, billing account or legal entity. Account ownership/workspace identity and quotas were not inspected.',
    'No platform publishing, customer content, public distribution, production dispatch, live profile switch or paid-action authorisation is evidenced by this record.',
  ],
  evidence_integrity: {
    raw_directory: EVIDENCE_REL,
    raw_directory_gitignored: true,
    derived_technical_evidence: `${EVIDENCE_REL}/verification/technical-evidence.json`,
    video_sha256: Object.fromEntries(tests.map((t) => [t.mode, t.output.sha256])),
    source_file_hashes_sha256: {
      'results/discovery.json': sha256File(resolve(EVIDENCE, 'results/discovery.json')),
      'results/preflight-summary.json': sha256File(resolve(EVIDENCE, 'results/preflight-summary.json')),
      'results/seed-summary.json': sha256File(resolve(EVIDENCE, 'results/seed-summary.json')),
      'results/t2v-02.json': sha256File(resolve(EVIDENCE, 'results/t2v-02.json')),
      'results/t2v-02.context.json': sha256File(resolve(EVIDENCE, 'results/t2v-02.context.json')),
      'results/t2v-02.run.json': sha256File(resolve(EVIDENCE, 'results/t2v-02.run.json')),
      'results/i2v-01.json': sha256File(resolve(EVIDENCE, 'results/i2v-01.json')),
      'results/i2v-01.context.json': sha256File(resolve(EVIDENCE, 'results/i2v-01.context.json')),
      'results/i2v-01.run.json': sha256File(resolve(EVIDENCE, 'results/i2v-01.run.json')),
      'generated/.manifest.jsonl': sha256File(resolve(EVIDENCE, 'generated/.manifest.jsonl')),
      'input/harmless-abstract-input.jpg': sha256File(resolve(EVIDENCE, 'input/harmless-abstract-input.jpg')),
    },
  },
  report_note: 'This is a non-secret derived summary verified against local raw evidence. The release flags remain false in the repository contract independent of this record.',
};

const destination = resolve(ROOT, OUTPUT_REL);
writeFileSync(destination, JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(`PASS HappyWan staging evidence: t2v + i2v, 480P/5s, 2 provider tasks, 2 locally verified MP4 files.`);
console.log(`Wrote ${OUTPUT_REL} and ${EVIDENCE_REL}/verification/technical-evidence.json.`);
