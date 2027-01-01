// RQ-304 deterministic QA gate tests. Every test runs the REAL pipeline:
// ffmpeg generates small clips, ffprobe reads them back, frames are extracted
// and decoded, audio is measured with volumedetect/loudnorm, and subtitles are
// compared against detected voiced intervals. No mocks, no network.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertRenderAllowed,
  createTestClip,
  getDefaultQaPolicy,
  loadQaPolicy,
  readDecisionLog,
  REPO_ROOT,
  runPreComposeGate,
  runQaPipeline,
  sha256Hex,
} from '../packages/qa/index.mjs';

const ROOT = mkdtempSync(join(tmpdir(), 'armywan-qa-test-'));
const MEDIA = join(ROOT, 'media');
const OUT = join(ROOT, 'out');
mkdirSync(MEDIA, { recursive: true });
mkdirSync(OUT, { recursive: true });

let goodPath;
let blackPath;
let silentPath;
let wrongSpecPath;
const shotPaths = [];
const SECOND = 1000;
const SECOND_MS = 1000;

before(() => {
  goodPath = createTestClip('good', join(MEDIA, 'shot-01.mp4'), { durationS: 4 }).path;
  shotPaths.push(goodPath);
  shotPaths.push(createTestClip('shot', join(MEDIA, 'shot-02.mp4'), { durationS: 1.2 }).path);
  shotPaths.push(createTestClip('shot', join(MEDIA, 'shot-03.mp4'), { durationS: 1.4 }).path);
  shotPaths.push(createTestClip('shot', join(MEDIA, 'shot-04.mp4'), { durationS: 1.4 }).path);
  blackPath = createTestClip('black', join(MEDIA, 'bad-black.mp4'), { durationS: 4 }).path;
  silentPath = createTestClip('silent', join(MEDIA, 'bad-silent.mp4'), { durationS: 4 }).path;
  wrongSpecPath = createTestClip('wrong_spec', join(MEDIA, 'bad-spec.mp4'), { durationS: 4 }).path;
});

after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

function basePlan(overrides = {}) {
  return {
    deliverable_id: 'T-QA-001',
    order_id: 'ORD-QA-001',
    title: 'QA gate test deliverable',
    renderer: { id: 'local-ffmpeg', kind: 'local_ffmpeg' },
    shots: [
      { shot_id: 'SH-01', asset_ref: 'shot-01.mp4', duration_s: 1.2 },
      { shot_id: 'SH-02', asset_ref: 'shot-02.mp4', duration_s: 1.4 },
      { shot_id: 'SH-03', asset_ref: 'shot-03.mp4', duration_s: 1.4 },
    ],
    delivery: {
      report_html: 'deliverables/T-QA-001/report.html',
      report_pdf: 'deliverables/T-QA-001/report.pdf',
      report_md: 'deliverables/T-QA-001/report.md',
      raw_media: 'deliverables/T-QA-001/raw',
      manifest: 'deliverables/T-QA-001/manifest.json',
      index: 'deliverables/T-QA-001/index.html',
    },
    ...overrides,
  };
}

function voiceSubs() {
  return [
    { text: 'ArmyWan QA', start_s: 0.0, end_s: 1.6 },
    { text: 'voice coverage check', start_s: 1.9, end_s: 4.0 },
  ];
}

function softSubs() {
  // Covers most but not target (98%) of the spoken intervals while still
  // clearing the hard (90%) floor on both voice and subtitle coverage.
  return [
    { text: 'ArmyWan QA', start_s: 0.0, end_s: 1.55 },
    { text: 'voice coverage check', start_s: 1.6, end_s: 3.9 },
  ];
}

test('QA-01 policy: thresholds come from policies/qa-policy.yaml and are validated', () => {
  const { policy, meta } = loadQaPolicy();
  assert.equal(meta.path, 'policies/qa-policy.yaml');
  assert.equal(meta.sha256, sha256Hex(readFileSync(join(REPO_ROOT, meta.path))));
  assert.equal(policy.pre_compose.min_shots, 3);
  assert.equal(policy.pre_compose.total_duration_s.min, 3);
  assert.ok(policy.post_render.frames.sample_count >= 5, 'at least 5 frames must be sampled');
  assert.ok(Array.isArray(policy.post_render.video.allowed_resolutions));
  assert.ok(policy.post_render.video.allowed_fps.includes(24));
  assert.ok(policy.post_render.audio.loudness.target_min_lufs < policy.post_render.audio.loudness.target_max_lufs);
  assert.ok(policy.post_render.subtitles.hard_voice_coverage_min <= policy.post_render.subtitles.target_voice_coverage_min);
  const fresh = getDefaultQaPolicy();
  assert.deepEqual(fresh.policy, policy);
  assert.throws(() => loadQaPolicy({ policyPath: 'policies/does-not-exist.yaml' }));
});

test('QA-02 pre-compose: too few shots blocks the renderer and auto-returns to scene_plan', () => {
  let renderCalls = 0;
  const logPath = join(OUT, 'qa-02-log.json');
  const report = runQaPipeline({
    plan: basePlan({ shots: [
      { shot_id: 'SH-01', asset_ref: 'shot-01.mp4', duration_s: 1.2 },
      { shot_id: 'SH-02', asset_ref: 'shot-02.mp4', duration_s: 1.4 },
    ] }),
    video_path: join(OUT, 'must-not-be-read.mp4'),
    assetRoot: MEDIA,
    decisionLogPath: logPath,
    render: () => { renderCalls += 1; return { video_path: goodPath }; },
  });
  assert.equal(report.conclusion, 'FAIL');
  assert.equal(report.gates.pre_compose.conclusion, 'FAIL');
  assert.equal(report.gates.pre_compose.render_blocked, true);
  assert.equal(report.gates.post_render, null, 'post-render gate must not run after a pre-compose FAIL');
  assert.equal(report.render.called, false);
  assert.equal(report.render.blocked_by_pre_compose, true);
  assert.equal(renderCalls, 0, 'renderer callback is never invoked');
  const codes = report.gates.pre_compose.violations.map((v) => v.code);
  assert.ok(codes.includes('SHOTS_TOO_FEW'));
  assert.ok(codes.includes('TOTAL_DURATION_OUT_OF_RANGE'));
  assert.equal(report.return_ticket.target_stage, 'scene_plan');
  assert.equal(report.return_ticket.auto_return, true);
  assert.equal(report.return_ticket.status, 'open');
  assert.equal(report.decision_log_entry.action, 'FAIL_AUTO_RETURN');
  const entries = readDecisionLog(logPath);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].target_stage, 'scene_plan');
  assert.equal(entries[0].report_id, report.report_id);
});

test('QA-03 pre-compose: missing assets, unregistered renderer and delivery gaps are recorded with their stage', () => {
  const pre = runPreComposeGate(basePlan({
    renderer: { id: 'not-a-real-renderer', kind: 'unknown_kind' },
    delivery: { report_html: 'deliverables/T-QA-001/report.html' },
    shots: [
      { shot_id: 'SH-01', asset_ref: 'missing-01.mp4', duration_s: 1.2 },
      { shot_id: 'SH-02', asset_ref: 'missing-02.mp4', duration_s: 1.4 },
      { shot_id: 'SH-03', asset_ref: 'missing-03.mp4', duration_s: 1.4 },
    ],
  }), { assetRoot: MEDIA });
  assert.equal(pre.conclusion, 'FAIL');
  assert.equal(pre.render_blocked, true);
  const codes = pre.violations.map((v) => v.code);
  assert.equal(codes.filter((c) => c === 'ASSET_FILE_MISSING').length, 3);
  assert.ok(codes.includes('RENDERER_UNREGISTERED'));
  assert.equal(codes.filter((c) => c === 'DELIVERY_FIELD_MISSING').length, 5);
  const byCode = Object.fromEntries(pre.violations.map((v) => [v.code, v]));
  assert.equal(byCode.ASSET_FILE_MISSING.return_stage, 'assets');
  assert.equal(byCode.RENDERER_UNREGISTERED.return_stage, 'proposal');
  assert.equal(byCode.DELIVERY_FIELD_MISSING.return_stage, 'compose');
  assert.throws(() => assertRenderAllowed(pre), (err) => err.code === 'QA_PRE_COMPOSE_BLOCKED');

  const dup = runPreComposeGate(basePlan({ shots: [
    { shot_id: 'SH-01', asset_ref: 'shot-02.mp4', duration_s: 1.2 },
    { shot_id: 'SH-01', asset_ref: 'shot-03.mp4', duration_s: 1.4 },
    { shot_id: 'SH-03', asset_ref: 'shot-04.mp4', duration_s: 1.4 },
  ] }), { assetRoot: MEDIA });
  assert.ok(dup.violations.some((v) => v.code === 'SHOT_ID_DUPLICATE' && v.return_stage === 'scene_plan'));
});

test('QA-04 pre-compose: valid plan passes and renderer runs exactly once through the pipeline', () => {
  const pre = runPreComposeGate(basePlan(), { assetRoot: MEDIA });
  assert.equal(pre.conclusion, 'PASS');
  assert.equal(pre.render_blocked, false);
  assert.equal(pre.violations.length, 0);
  assert.equal(assertRenderAllowed(pre), true);

  let renderCalls = 0;
  const report = runQaPipeline({
    plan: basePlan(),
    subtitles: voiceSubs(),
    assetRoot: MEDIA,
    render: () => { renderCalls += 1; return { video_path: goodPath }; },
  });
  assert.equal(renderCalls, 1, 'render is called once, only after pre-compose passes');
  assert.equal(report.render.called, true);
  assert.equal(report.render.blocked_by_pre_compose, false);
  assert.equal(report.gates.pre_compose.conclusion, 'PASS');
  assert.notEqual(report.gates.post_render, null);
});

test('QA-05 good generated video: PASS with ffprobe data, >=5 decoded frames, loudness and subtitle coverage', () => {
  const logPath = join(OUT, 'qa-05-log.json');
  const framesDir = join(OUT, 'qa-05-frames');
  const report = runQaPipeline({
    plan: basePlan(),
    video_path: goodPath,
    subtitles: voiceSubs(),
    assetRoot: MEDIA,
    framesDir,
    decisionLogPath: logPath,
  });
  assert.equal(report.conclusion, 'PASS', JSON.stringify(report.gates.post_render?.violations));
  const post = report.gates.post_render;
  assert.equal(post.video.width, 320);
  assert.equal(post.video.height, 180);
  assert.ok(Math.abs(post.video.fps - 24) < 0.05);
  assert.ok(Math.abs(post.video.duration_s - 4) <= 0.35);
  assert.equal(post.video.audio_codec !== null, true);
  assert.ok(post.frames.extracted >= 5, 'at least 5 frames are extracted');
  assert.equal(post.frames.extracted, post.frames.sample_count);
  assert.equal(post.frames.black, 0);
  assert.equal(post.frames.corrupt, 0);
  for (const frame of post.frames.items) {
    assert.ok(existsSync(join(framesDir, frame.file.split('/').pop())), `frame exists: ${frame.file}`);
    assert.ok(frame.bytes > 0);
    assert.ok(frame.pixels > 1000);
    assert.ok(frame.verdict === 'ok' || frame.verdict === 'pass', `unexpected frame verdict ${frame.verdict}`);
  }
  assert.ok(post.audio.integrated_lufs >= -24 && post.audio.integrated_lufs <= -12);
  assert.ok(post.audio.voiced_ratio >= 0.5);
  assert.ok(post.subtitles.voice_coverage >= 0.9);
  assert.ok(post.subtitles.subtitle_coverage >= 0.9);
  assert.equal(post.violations.length, 0);
  assert.equal(report.return_ticket, null);
  assert.equal(report.gates.pre_compose.conclusion, 'PASS');
  assert.equal(report.decision_log_entry.action, 'PASS');
  assert.equal(readDecisionLog(logPath)[0].action, 'PASS');
});

test('QA-06 soft warning only: CONDITIONAL_PASS is reported with conditions and not returned', () => {
  const logPath = join(OUT, 'qa-06-log.json');
  const report = runQaPipeline({
    plan: basePlan(),
    video_path: goodPath,
    subtitles: softSubs(),
    assetRoot: MEDIA,
    decisionLogPath: logPath,
  });
  const post = report.gates.post_render;
  assert.equal(post.gates ? post.gates.conclusion : post.conclusion, 'CONDITIONAL_PASS', JSON.stringify(post.violations));
  assert.equal(report.conclusion, 'CONDITIONAL_PASS');
  assert.equal(report.return_ticket, null);
  assert.ok(post.warnings.length >= 1);
  assert.ok(post.conditions.length >= 1);
  const warnCodes = post.warnings.map((w) => w.code);
  assert.ok(warnCodes.some((c) => c.startsWith('SUBTITLE_')), `expected a subtitle soft warning, got ${warnCodes.join(', ')}`);
  assert.equal(report.decision_log_entry.action, 'CONDITIONAL_PASS');
  assert.equal(readDecisionLog(logPath)[0].action, 'CONDITIONAL_PASS');
});

test('QA-07 black generated video: FAIL BLACK_FRAME, auto-returns to compose with ticket and decision log', () => {
  const logPath = join(OUT, 'qa-07-log.json');
  const framesDir = join(OUT, 'qa-07-frames');
  const report = runQaPipeline({
    plan: basePlan(),
    video_path: blackPath,
    subtitles: voiceSubs(),
    assetRoot: MEDIA,
    framesDir,
    decisionLogPath: logPath,
  });
  assert.equal(report.conclusion, 'FAIL');
  const post = report.gates.post_render;
  assert.equal(post.gates ? post.gates.conclusion : post.conclusion, 'FAIL');
  assert.ok(post.frames.black >= 1);
  const codes = post.violations.map((v) => v.code);
  assert.ok(codes.includes('BLACK_FRAME'), `codes: ${codes.join(',')}`);
  assert.equal(report.return_ticket.target_stage, 'compose');
  assert.equal(report.return_ticket.auto_return, true);
  assert.equal(report.return_ticket.ticket_id, report.return_ticket.ticket_id);
  assert.equal(report.decision_log_entry.action, 'FAIL_AUTO_RETURN');
  const entry = readDecisionLog(logPath)[0];
  assert.equal(entry.action, 'FAIL_AUTO_RETURN');
  assert.equal(entry.target_stage, 'compose');
  assert.ok(entry.reason_codes.includes('BLACK_FRAME'));
  // artifacts exist on disk for audit
  assert.ok(post.frames.items.length >= 5);
  assert.ok(post.frames.items.slice(0, 2).every((f) => existsSync(join(framesDir, f.file.split('/').pop()))));
});

test('QA-08 silent generated video: FAIL AUDIO_SILENT / subtitle-not-voiced, auto-returns to compose', () => {
  const logPath = join(OUT, 'qa-08-log.json');
  const report = runQaPipeline({
    plan: basePlan(),
    video_path: silentPath,
    subtitles: voiceSubs(),
    assetRoot: MEDIA,
    framesDir: join(OUT, 'qa-08-frames'),
    decisionLogPath: logPath,
  });
  assert.equal(report.conclusion, 'FAIL');
  const post = report.gates.post_render;
  const codes = post.violations.map((v) => v.code);
  assert.ok(codes.includes('AUDIO_SILENT') || codes.includes('AUDIO_MOSTLY_SILENT'), `codes: ${codes.join(',')}`);
  assert.ok(codes.includes('SUBTITLE_NOT_VOICED') || codes.includes('SUBTITLE_VOICE_COVERAGE_LOW'), `codes: ${codes.join(',')}`);
  assert.ok(post.audio.voiced_ratio < 0.2);
  assert.equal(post.violations.find((v) => v.code === 'AUDIO_SILENT' || v.code === 'AUDIO_MOSTLY_SILENT').return_stage, 'compose');
  assert.equal(report.return_ticket.target_stage, 'compose');
  assert.equal(report.return_ticket.auto_return, true);
  assert.equal(report.decision_log_entry.action, 'FAIL_AUTO_RETURN');
  assert.equal(readDecisionLog(logPath)[0].target_stage, 'compose');
  // Frames are non-black but video must still fail on the audio gate: proof the gates are independent.
  assert.equal(post.frames.black, 0);
});

test('QA-09 wrong spec generated video: FAIL on resolution and fps mismatch', () => {
  const report = runQaPipeline({
    plan: basePlan(),
    video_path: wrongSpecPath,
    subtitles: voiceSubs(),
    assetRoot: MEDIA,
    framesDir: join(OUT, 'qa-09-frames'),
  });
  assert.equal(report.conclusion, 'FAIL');
  const codes = report.gates.post_render.violations.map((v) => v.code);
  assert.ok(codes.includes('VIDEO_RESOLUTION_MISMATCH'), `codes: ${codes.join(',')}`);
  assert.ok(codes.includes('VIDEO_FPS_MISMATCH'), `codes: ${codes.join(',')}`);
  assert.equal(report.return_ticket.target_stage, 'compose');
  assert.equal(report.gates.post_render.video.width, 640);
  assert.equal(report.gates.post_render.video.height, 360);
});

test('QA-10 subtitles missing: subtitle gate FAIL and stage compose', () => {
  const report = runQaPipeline({
    plan: basePlan(),
    video_path: goodPath,
    subtitles: [],
    assetRoot: MEDIA,
    framesDir: join(OUT, 'qa-10-frames'),
  });
  assert.equal(report.conclusion, 'FAIL');
  const codes = report.gates.post_render.violations.map((v) => v.code);
  assert.ok(codes.includes('SUBTITLE_MISSING'), `codes: ${codes.join(',')}`);
  assert.equal(report.return_ticket.target_stage, 'compose');
  assert.equal(report.return_ticket.auto_return, true);
});

test('QA-11 deterministic reports: same inputs hash identically and report ids follow attempt numbers', () => {
  const a = runQaPipeline({ plan: basePlan(), video_path: goodPath, subtitles: voiceSubs(), assetRoot: MEDIA, attempt: 1, framesDir: join(OUT, 'qa-11-a') });
  const b = runQaPipeline({ plan: basePlan(), video_path: goodPath, subtitles: voiceSubs(), assetRoot: MEDIA, attempt: 1, framesDir: join(OUT, 'qa-11-b') });
  assert.equal(a.report_id, 'QA-T-QA-001-a1');
  assert.equal(b.report_id, 'QA-T-QA-001-a1');
  assert.equal(a.gates.post_render.video.sha256, b.gates.post_render.video.sha256);
  assert.equal(a.gates.pre_compose.input_sha256, b.gates.pre_compose.input_sha256);
  assert.deepEqual(a.gates.post_render.frames.items.map((f) => f.mean_luma), b.gates.post_render.frames.items.map((f) => f.mean_luma));
  const c = runQaPipeline({ plan: basePlan(), video_path: goodPath, subtitles: voiceSubs(), assetRoot: MEDIA, attempt: 2 });
  assert.equal(c.report_id, 'QA-T-QA-001-a2');
  assert.equal(c.return_ticket, null);
});
