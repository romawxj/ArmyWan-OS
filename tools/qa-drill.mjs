#!/usr/bin/env node
// RQ-304 QA drill — generates REAL small videos with ffmpeg, runs the full
// deterministic dual-gate pipeline on each, and writes the reports, return
// tickets, decision log, extracted frames and a manifest into evidence.
//
//   node tools/qa-drill.mjs [--out <dir>]     (default: evidence/v3/rq-304)
//
// Scenarios: PASS (good), CONDITIONAL_PASS (soft subtitle-coverage warning),
// FAIL (black video), FAIL (silent video), FAIL (pre-compose blocked render).
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  CLIP_KINDS,
  createTestClip,
  ffmpegVersion,
  ffprobeVersion,
  getDefaultQaPolicy,
  readDecisionLog,
  sha256File,
  sha256Hex,
  stableStringify,
  writeQaReport,
  runQaPipeline,
} from '../packages/qa/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const OUT = resolve(process.cwd(), argValue('--out', join(ROOT, 'evidence/v3/rq-304')));

const CLEAN = ['media', 'frames', 'reports', 'return-tickets', 'decision-log.json', 'qa-drill.json', 'manifest.json'];
for (const name of CLEAN) rmSync(join(OUT, name), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const MEDIA = join(OUT, 'media');
const SHOTS = join(MEDIA, 'shots');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(join(OUT, 'reports'), { recursive: true });
mkdirSync(join(OUT, 'return-tickets'), { recursive: true });

function rel(p) {
  return relative(OUT, p).split(sep).join('/');
}

// ---------------------------------------------------------------------------
// 1. Real small media (ffmpeg): good/bad deliverables + three plan shot refs.
// ---------------------------------------------------------------------------
const media = {};
media.good = createTestClip('good', join(MEDIA, 'good.mp4'), { durationS: 4 });
media.black = createTestClip('black', join(MEDIA, 'bad-black.mp4'), { durationS: 4 });
media.silent = createTestClip('silent', join(MEDIA, 'bad-silent.mp4'), { durationS: 4 });
const SHOT_DURATIONS = [1.2, 1.4, 1.4];
for (let i = 0; i < SHOT_DURATIONS.length; i += 1) {
  const out = join(SHOTS, `shot-0${i + 1}.mp4`);
  media[`shot-0${i + 1}`] = createTestClip('shot', out, { durationS: SHOT_DURATIONS[i] });
}
// Everything under <out> is part of the evidence bundle; keep media labels relative to it.
function mediaLabel(videoKey) {
  return rel(media[videoKey].path);
}

const NEGATIVE_CLIP_NAMES = ['bad-black.mp4', 'bad-silent.mp4'];
for (const name of NEGATIVE_CLIP_NAMES) {
  if (media[name === 'bad-black.mp4' ? 'black' : 'silent'].bytes <= 0) throw new Error(`fixture ${name} was not generated`);
}
if (!CLIP_KINDS.includes('black') || !CLIP_KINDS.includes('silent')) throw new Error('fixture kinds missing');

// ---------------------------------------------------------------------------
// 2. Plans (thresholds are not hardcoded here — the pipeline reads the policy).
// ---------------------------------------------------------------------------
function planFor(tag, overrides = {}) {
  const id = `AW-QA-DEMO-${tag}`;
  return {
    deliverable_id: id,
    order_id: `ORD-${id}`,
    title: `ArmyWan QA demo — ${tag}`,
    renderer: { id: 'local-ffmpeg', kind: 'local_ffmpeg' },
    shots: [
      { shot_id: `${tag}-SH-01`, asset_ref: 'media/shots/shot-01.mp4', duration_s: SHOT_DURATIONS[0] },
      { shot_id: `${tag}-SH-02`, asset_ref: 'media/shots/shot-02.mp4', duration_s: SHOT_DURATIONS[1] },
      { shot_id: `${tag}-SH-03`, asset_ref: 'media/shots/shot-03.mp4', duration_s: SHOT_DURATIONS[2] },
    ],
    delivery: {
      report_html: `deliverables/${id}/report.html`,
      report_pdf: `deliverables/${id}/report.pdf`,
      report_md: `deliverables/${id}/report.md`,
      raw_media: `deliverables/${id}/raw`,
      manifest: `deliverables/${id}/manifest.json`,
      index: `deliverables/${id}/index.html`,
    },
    ...overrides,
  };
}

const VOICE_SUBS = [
  { text: 'ArmyWan QA — good render', start_s: 0.0, end_s: 1.6 },
  { text: 'voice and subtitle coverage check', start_s: 1.9, end_s: 4.0 },
];
// Covers most, but not target 98%, of voice while staying above the hard 90%
// floor on both voice and subtitle coverage -> soft warning only.
const SOFT_SUBS = [
  { text: 'ArmyWan QA — good render', start_s: 0.0, end_s: 1.55 },
  { text: 'voice and subtitle coverage check', start_s: 1.6, end_s: 3.9 },
];

const DECISION_LOG = join(OUT, 'decision-log.json');
const scenarios = [];
const assertions = [];
const DRILL_STARTED_MS = Date.now();

function finishScenario(def, report) {
  const post = report.gates.post_render;
  const summary = {
    id: def.id,
    description: def.description,
    expected_conclusion: def.expected_conclusion,
    observed_conclusion: report.conclusion,
    matched_expected: report.conclusion === def.expected_conclusion,
    deliverable_id: report.deliverable_id,
    attempt: report.attempt,
    report_id: report.report_id,
    report_path: `reports/${def.id}.json`,
    video_path: post?.video?.path ?? null,
    video_sha256: post?.video?.sha256 ?? null,
    video_duration_s: post?.video?.duration_s ?? null,
    pre_compose: {
      conclusion: report.gates.pre_compose.conclusion,
      render_blocked: report.gates.pre_compose.render_blocked,
      violation_codes: report.gates.pre_compose.violations.map((v) => v.code),
    },
    post_render: post
      ? {
          conclusion: post.conclusion,
          violation_codes: post.violations.map((v) => v.code),
          warning_codes: post.warnings.map((w) => w.code),
          frames: { extracted: post.frames.extracted, sample_count: post.frames.sample_count, black: post.frames.black, corrupt: post.frames.corrupt, frames_dir: post.frames.frames_dir },
          audio: { integrated_lufs: post.audio.integrated_lufs, true_peak_dbfs: post.audio.true_peak_dbfs, voiced_ratio: post.audio.voiced_ratio },
          subtitles: { voice_coverage: post.subtitles.voice_coverage, subtitle_coverage: post.subtitles.subtitle_coverage, cue_count: post.subtitles.cue_count },
          conditions: post.conditions,
        }
      : null,
    render_called: report.render.called,
    render_blocked_by_pre_compose: report.render.blocked_by_pre_compose,
    return_ticket_id: report.return_ticket?.ticket_id ?? null,
    return_ticket_path: report.return_ticket ? `return-tickets/${report.return_ticket.ticket_id}.json` : null,
    target_stage: report.return_ticket?.target_stage ?? null,
    decision_log_action: report.decision_log_entry?.action ?? null,
    failed_gates: report.failed_gates,
    conditions: report.conditions,
    elapsed_ms: report.elapsed_ms,
  };
  scenarios.push(summary);
  writeQaReport(join(OUT, summary.report_path), report);
  if (report.return_ticket) writeQaReport(join(OUT, summary.return_ticket_path), report.return_ticket);
  assertions.push({ id: `scenario:${def.id}:conclusion`, ok: report.conclusion === def.expected_conclusion, expected: def.expected_conclusion, actual: report.conclusion });
  const ok = report.conclusion === def.expected_conclusion;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${def.id.padEnd(18)} ${report.conclusion.padEnd(16)} ${summary.video_path ?? '(no video)'}`);
  if (!ok) throw new Error(`scenario ${def.id}: expected ${def.expected_conclusion}, got ${report.conclusion}`);
}

// ---------------------------------------------------------------------------
// 3. Scenarios — each one runs the REAL pipeline.
// ---------------------------------------------------------------------------
{
  const def = { id: 'pass', description: 'good generated 4s/320x180/24fps clip with voice, subtitles and music-range loudness', expected_conclusion: 'PASS' };
  const report = runQaPipeline({
    plan: planFor('PASS'),
    video_path: media.good.path,
    video_label: mediaLabel('good'),
    subtitles: VOICE_SUBS,
    assetRoot: OUT,
    framesDir: join(OUT, 'frames', 'pass'),
    framesLabel: 'frames/pass',
    attempt: 1,
    decisionLogPath: DECISION_LOG,
    decisionLogLabel: 'evidence/v3/rq-304/decision-log.json',
  });
  finishScenario(def, report);
  if (report.gates.post_render.frames.extracted < 5) throw new Error('pass scenario extracted fewer than 5 frames');
  if (report.return_ticket) throw new Error('PASS must not produce a return ticket');
}

{
  const def = { id: 'conditional', description: 'good video whose subtitles cover ~95% of voice: above hard floor, below 98% target -> CONDITIONAL_PASS', expected_conclusion: 'CONDITIONAL_PASS' };
  const report = runQaPipeline({
    plan: planFor('COND'),
    video_path: media.good.path,
    video_label: mediaLabel('good'),
    subtitles: SOFT_SUBS,
    assetRoot: OUT,
    framesDir: join(OUT, 'frames', 'conditional'),
    framesLabel: 'frames/conditional',
    attempt: 1,
    decisionLogPath: DECISION_LOG,
    decisionLogLabel: 'evidence/v3/rq-304/decision-log.json',
  });
  finishScenario(def, report);
  if (report.decision_log_entry.action !== 'CONDITIONAL_PASS') throw new Error('conditional scenario did not log CONDITIONAL_PASS');
}

{
  const def = { id: 'fail-black', description: 'deliberately black generated clip: frames are black although the audio/subtitles are fine -> FAIL + auto-return to compose', expected_conclusion: 'FAIL' };
  const report = runQaPipeline({
    plan: planFor('BLACK'),
    video_path: media.black.path,
    video_label: mediaLabel('black'),
    subtitles: VOICE_SUBS,
    assetRoot: OUT,
    framesDir: join(OUT, 'frames', 'fail-black'),
    framesLabel: 'frames/fail-black',
    attempt: 1,
    decisionLogPath: DECISION_LOG,
    decisionLogLabel: 'evidence/v3/rq-304/decision-log.json',
  });
  finishScenario(def, report);
  const post = report.gates.post_render;
  if (!post.violations.some((v) => v.code === 'BLACK_FRAME')) throw new Error('black scenario missing BLACK_FRAME violation');
  if (report.return_ticket?.target_stage !== 'compose' || report.return_ticket?.auto_return !== true) throw new Error('black scenario must auto-return to compose');
}

{
  const def = { id: 'fail-silent', description: 'deliberately silent generated clip: no voiced audio -> FAIL with audio + subtitle violations, auto-return to compose', expected_conclusion: 'FAIL' };
  const report = runQaPipeline({
    plan: planFor('SILENT'),
    video_path: media.silent.path,
    video_label: mediaLabel('silent'),
    subtitles: VOICE_SUBS,
    assetRoot: OUT,
    framesDir: join(OUT, 'frames', 'fail-silent'),
    framesLabel: 'frames/fail-silent',
    attempt: 1,
    decisionLogPath: DECISION_LOG,
    decisionLogLabel: 'evidence/v3/rq-304/decision-log.json',
  });
  finishScenario(def, report);
  const codes = report.gates.post_render.violations.map((v) => v.code);
  if (!codes.includes('AUDIO_SILENT') && !codes.includes('AUDIO_MOSTLY_SILENT')) throw new Error(`silent scenario missing audio silence violation: ${codes.join(',')}`);
  if (report.return_ticket?.target_stage !== 'compose' || report.return_ticket?.auto_return !== true) throw new Error('silent scenario must auto-return to compose');
}

{
  const def = { id: 'fail-pre-compose', description: 'plan with only 2 shots (< min_shots) and 2.6s total (< min total): structural gate blocks the renderer and returns to scene_plan', expected_conclusion: 'FAIL' };
  let renderStubCalls = 0;
  const report = runQaPipeline({
    plan: planFor('PREFALL', {
      shots: [
        { shot_id: 'PREFALL-SH-01', asset_ref: 'media/shots/shot-01.mp4', duration_s: 1.2 },
        { shot_id: 'PREFALL-SH-02', asset_ref: 'media/shots/shot-02.mp4', duration_s: 1.4 },
      ],
    }),
    subtitles: VOICE_SUBS,
    assetRoot: OUT,
    attempt: 1,
    decisionLogPath: DECISION_LOG,
    decisionLogLabel: 'evidence/v3/rq-304/decision-log.json',
    render: () => { renderStubCalls += 1; return { video_path: media.good.path }; },
  });
  finishScenario(def, report);
  if (renderStubCalls !== 0 || report.render.called !== false || report.gates.post_render !== null) throw new Error('pre-compose failure must block render and skip post-render');
  if (report.return_ticket?.target_stage !== 'scene_plan') throw new Error('pre-compose failure must return to scene_plan');
}

// ---------------------------------------------------------------------------
// 4. Cross-scenario assertions + evidence bundle.
// ---------------------------------------------------------------------------
const log = readDecisionLog(DECISION_LOG);
assertions.push({ id: 'decision-log:entries', ok: log.length === scenarios.length, expected: scenarios.length, actual: log.length });
const failEntries = log.filter((e) => e.action === 'FAIL_AUTO_RETURN');
assertions.push({ id: 'decision-log:fail-entries', ok: failEntries.length === 3, expected: 3, actual: failEntries.length });
assertions.push({ id: 'decision-log:pass-entries', ok: log.filter((e) => e.action === 'PASS').length === 1 && log.filter((e) => e.action === 'CONDITIONAL_PASS').length === 1, expected: '1 PASS + 1 CONDITIONAL_PASS', actual: log.map((e) => e.action).join(',') });

// ---- schema validation of every artifact just written ----------------------
const schemas = new Ajv2020({ allErrors: true, strict: false });
function compileSchema(name) {
  return schemas.compile(JSON.parse(readFileSync(join(ROOT, 'schemas/v3', name), 'utf8')));
}
const reportSchema = compileSchema('qa-report.schema.json');
const ticketSchema = compileSchema('qa-return-ticket.schema.json');
const decisionSchema = compileSchema('qa-decision.schema.json');
for (const s of scenarios) {
  const saved = JSON.parse(readFileSync(join(OUT, 'reports', `${s.id}.json`), 'utf8'));
  const ok = reportSchema(saved) === true;
  assertions.push({ id: `schema:qa-report:${s.id}`, ok, ...(ok ? {} : { errors: reportSchema.errors?.slice(0, 5) ?? [] }) });
  if (s.return_ticket_path) {
    const t = JSON.parse(readFileSync(join(OUT, s.return_ticket_path), 'utf8'));
    const tok = ticketSchema(t) === true;
    assertions.push({ id: `schema:qa-return-ticket:${s.id}`, ok: tok, ...(tok ? {} : { errors: ticketSchema.errors?.slice(0, 5) ?? [] }) });
  }
}
for (let i = 0; i < log.length; i += 1) {
  const ok = decisionSchema(log[i]) === true;
  assertions.push({ id: `schema:qa-decision:line-${i + 1}`, ok, ...(ok ? {} : { errors: decisionSchema.errors?.slice(0, 5) ?? [] }) });
}
// negative controls: the schemas must actually reject malformed artifacts.
const passSaved = JSON.parse(readFileSync(join(OUT, 'reports', 'pass.json'), 'utf8'));
assertions.push({ id: 'schema:qa-report:rejects-bad-conclusion', ok: reportSchema({ ...passSaved, conclusion: 'MAYBE' }) === false });
assertions.push({ id: 'schema:qa-report:rejects-missing-ticket', ok: reportSchema({ ...passSaved, return_ticket: undefined }) === false });
const ticketSample = JSON.parse(readFileSync(join(OUT, scenarios.find((s) => s.return_ticket_path).return_ticket_path), 'utf8'));
assertions.push({ id: 'schema:qa-return-ticket:rejects-auto_return_false', ok: ticketSchema({ ...ticketSample, auto_return: false }) === false });
assertions.push({ id: 'schema:qa-decision:rejects-unknown-action', ok: decisionSchema({ ...log[0], action: 'PASS_MAYBE' }) === false });

const allOk = scenarios.every((s) => s.matched_expected) && assertions.every((a) => a.ok);
if (!allOk) throw new Error('QA drill assertions failed');
if (!existsSync(join(OUT, 'frames', 'pass', 'frame-01.jpg'))) throw new Error('expected extracted evidence frames missing');

const drillElapsedMs = Date.now() - DRILL_STARTED_MS;
const summary = {
  schema: 'armywan.qa-drill-evidence.v1',
  quest: 'RQ-304',
  generated_at: new Date().toISOString(),
  elapsed_ms: drillElapsedMs,
  timings: {
    drill_elapsed_ms: drillElapsedMs,
    sum_scenario_elapsed_ms: scenarios.reduce((n, s) => n + (s.elapsed_ms ?? 0), 0),
    per_scenario_ms: Object.fromEntries(scenarios.map((s) => [s.id, s.elapsed_ms])),
    post_render_elapsed_ms: Object.fromEntries(scenarios.filter((s) => s.report_path).map((s) => [s.id, JSON.parse(readFileSync(join(OUT, s.report_path), 'utf8')).gates.post_render?.elapsed_ms ?? null])),
  },
  command: 'node tools/qa-drill.mjs',
  workdir: 'E:\\ArmyWan',
  verdict: 'PASS',
  what_was_really_run: 'ffmpeg generated small clips; ffmpeg/ffprobe extracted and analyzed >=5 frames per clip; ffmpeg volumedetect + loudnorm measured audio; the real dual-gate pipeline produced PASS / CONDITIONAL_PASS / FAIL reports, return tickets and decision-log entries.',
  policy: {
    path: 'policies/qa-policy.yaml',
    id: getDefaultQaPolicy().policy.id,
    schema: getDefaultQaPolicy().policy.schema,
    sha256: getDefaultQaPolicy().meta.sha256,
    thresholds_sha256: sha256Hex(stableStringify(getDefaultQaPolicy().policy)),
    min_shots: getDefaultQaPolicy().policy.pre_compose.min_shots,
    min_frames: getDefaultQaPolicy().policy.post_render.frames.sample_count,
    loudness_target_lufs: [getDefaultQaPolicy().policy.post_render.audio.loudness.target_min_lufs, getDefaultQaPolicy().policy.post_render.audio.loudness.target_max_lufs],
  },
  toolchain: { node: process.version, ffmpeg: ffmpegVersion(), ffprobe: ffprobeVersion() },
  scenarios,
  decision_log_path: 'decision-log.json',
  decision_log: log,
  assertions,
  reproduction: {
    drill: 'node tools/qa-drill.mjs',
    tests: 'node --test tests/qa-gates.test.mjs',
    docs: 'docs/v3/rq-304.md',
    evidence_dir: 'evidence/v3/rq-304/',
  },
};
writeFileSync(join(OUT, 'qa-drill.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');

// Manifest of every generated file (path relative to the evidence dir, bytes, sha256).
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile()) out.push(p);
  }
  return out;
}
const files = walk(OUT)
  .filter((p) => rel(p) !== 'manifest.json')
  .sort()
  .map((p) => ({ path: rel(p), bytes: statSync(p).size, sha256: sha256File(p) }));
const manifest = {
  schema: 'armywan.qa-evidence-manifest.v1',
  quest: 'RQ-304',
  generated_at: summary.generated_at,
  total_bytes: files.reduce((a, f) => a + f.bytes, 0),
  files,
};
writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

console.log(`\nQA drill evidence: ${OUT}`);
console.log(`verdict: ${summary.verdict}; scenarios: ${scenarios.length}; assertions: ${assertions.length}; files: ${files.length}; total ${(manifest.total_bytes / 1024).toFixed(1)} KiB`);
