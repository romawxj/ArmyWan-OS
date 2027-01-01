#!/usr/bin/env node
// RQ-308 refinement drill — generates REAL evidence for:
//   1. JianYing draft STRUCTURE export (scene sections, native subtitle track,
//      separate voice/sfx/bgm tracks) — status stays UNVERIFIED; founder
//      real-device verification is simulated ONLY inside clearly-labelled
//      simulation blocks, never written to the real ledger.
//   2. OpenFilm MCP registry pinned to commit ee041e87…/openfilm@0.6.4 and
//      GATED_OFF by default; enabling is simulated only with a founder policy
//      switch + activation record (nothing is installed or launched).
//   3. Variant re-gate: a good human-edited return passes both gates and is
//      archived; a black return and a pre-compose-invalid return FAIL, get a
//      return ticket to the named stage, are logged and are NOT archived.
//
//   node tools/refine-drill.mjs [--out <dir>]   (default: evidence/v3/rq-308)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  buildJianyingDraft,
  defaultFounderLedger,
  defaultOpenFilmActivationLedger,
  evaluateJianyingVerification,
  evaluateOpenFilmGate,
  getDefaultRefinePolicy,
  getOpenFilmRegistry,
  loadRefinePolicy,
  readArchiveLedger,
  recordFounderActivation,
  recordFounderVerification,
  registerEditedVariant,
  writeJianyingDraftFiles,
} from '../packages/refine/index.mjs';
import {
  createTestClip,
  ffmpegVersion,
  ffprobeVersion,
  readDecisionLog,
  sha256File,
  sha256Hex,
  stableStringify,
} from '../packages/qa/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const OUT = resolve(process.cwd(), argValue('--out', join(ROOT, 'evidence/v3/rq-308')));

const CLEAN = ['jianying', 'openfilm', 'variants', 'refine-drill.json', 'manifest.json', 'founder-verification.json'];
for (const name of CLEAN) rmSync(join(OUT, name), { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

function rel(p) {
  return relative(OUT, p).split(sep).join('/');
}
function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const { policy, meta } = loadRefinePolicy();
const STARTED_MS = Date.now();
const generatedAt = new Date().toISOString();
const assertions = [];
function check(id, ok, detail = null) {
  assertions.push({ id, ok: Boolean(ok), ...(detail ? { detail } : {}) });
  if (!ok) throw new Error(`refine drill assertion failed: ${id}${detail ? ` (${JSON.stringify(detail)})` : ''}`);
}

// ===========================================================================
// 1. JianYing draft structure export (UNVERIFIED until founder real-device)
// ===========================================================================
const JY_DIR = join(OUT, 'jianying');
const jianyingInput = {
  deliverable_id: 'AW-DEMO-REF-001',
  title: 'ArmyWan refinement demo deliverable',
  shots: [
    { shot_id: 'REF-SH-01', asset_ref: 'assets/AW-DEMO-REF-001/shot-01.mp4', duration_s: 1.2 },
    { shot_id: 'REF-SH-02', asset_ref: 'assets/AW-DEMO-REF-001/shot-02.mp4', duration_s: 0.85 },
    { shot_id: 'REF-SH-03', asset_ref: 'assets/AW-DEMO-REF-001/shot-03.mp4', duration_s: 1.4 },
    { shot_id: 'REF-SH-04', asset_ref: 'assets/AW-DEMO-REF-001/shot-04.mp4', duration_s: 0.9 },
  ],
  subtitles: [
    { text: '这是精修通道的结构化字幕轨道', start_s: 0.2, end_s: 1.2 },
    { text: 'Native subtitle track, editable', start_s: 1.5, end_s: 2.6 },
    { text: 'BGM 与 SFX 分轨独立', start_s: 2.9, end_s: 3.9 },
  ],
  audio: {
    voice: 'assets/AW-DEMO-001/voice.m4a',
    sfx: [{ asset: 'assets/AW-DEMO-REF-001/sfx-hit.wav', start_s: 0.4, duration_s: 0.3 }],
    bgm: 'assets/AW-DEMO-REF-001/bgm-loop.mp3',
  },
  // QA report from the RQ-304 drill (PASS evidence).
  qa_report: { report_id: 'QA-AW-QA-DEMO-PASS-a1', deliverable_id: 'AW-DEMO-REF-001', conclusion: 'PASS' },
};
jianyingInput.audio.voice = 'assets/AW-DEMO-REF-001/voice.m4a';
const exported = buildJianyingDraft(jianyingInput);
const written = writeJianyingDraftFiles(exported, join(JY_DIR, 'draft'));
writeJson(join(JY_DIR, 'export.json'), exported);

// Real baseline ledger: UNVERIFIED. Never overwritten by simulation.
const baselineVerificationLedger = defaultFounderLedger();
writeJson(join(OUT, 'founder-verification.json'), baselineVerificationLedger);
const baselineVerification = evaluateJianyingVerification(exported, baselineVerificationLedger);

// Clearly-labelled SIMULATION of what a founder real-device record would do.
// NOT a real founder test and NOT written to founder-verification.json.
const simAt = new Date().toISOString();
const simulationVerificationLedger = recordFounderVerification(baselineVerificationLedger, {
  deliverable_id: 'AW-DEMO-REF-001',
  draft_content_sha256: exported.draft_content_sha256,
  role: 'founder',
  real_device_verified: true,
  all_checks_passed: true,
  result: 'PASS',
  verified_at: simAt,
  device: 'SIMULATION ONLY — not a real device test',
  notes: 'drill simulation: proves the ledger binding logic; the committed ledger stays UNVERIFIED',
});
const simulationVerification = evaluateJianyingVerification(exported, simulationVerificationLedger);
writeJson(join(JY_DIR, 'verification-simulation.json'), {
  simulation_only: true,
  warning: 'SIMULATION ONLY. This is NOT a founder real-device test and must never be represented as one. The real ledger evidence/v3/rq-308/founder-verification.json stays UNVERIFIED.',
  ledger: simulationVerificationLedger,
  evaluation: simulationVerification,
});

check('jianying:baseline-unverified', baselineVerification.status === 'UNVERIFIED' && baselineVerification.real_device_verified === false, baselineVerification.status);
check('jianying:export-verification-unverified', exported.verification.status === 'UNVERIFIED' && exported.verification.real_device_verified === false);
check('jianying:scene-sections', exported.summary.scene_section_count === 4 && exported.summary.scene_section_shot_ids.join(',') === 'REF-SH-01,REF-SH-02,REF-SH-03,REF-SH-04');
check('jianying:native-subtitle-track', exported.summary.has_native_subtitle_track === true && exported.summary.subtitle_track_id === 'subtitle-native' && exported.summary.subtitle_count === 3);
check('jianying:separate-audio-tracks', exported.summary.separate_sfx_bgm === true && exported.summary.audio_track_ids.join(',') === 'audio-voice,audio-sfx,audio-bgm');
check('jianying:duration-us', exported.duration_us === 4_350_000, exported.duration_us);
check('jianying:simulation-binds-hash', simulationVerification.status === 'VERIFIED' && simulationVerification.ledger_record_id !== null);
check('jianying:simulation-not-committed', defaultFounderLedger().status === 'UNVERIFIED' && loadRefinePolicy().policy.jianying.real_device_verified === false);

const jianyingSummary = {
  exporter: exported.exporter,
  exporter_version: exported.exporter_version,
  deliverable_id: exported.deliverable_id,
  draft_id: exported.draft_id,
  draft_name: exported.draft_name,
  draft_content_sha256: exported.draft_content_sha256,
  duration_us: exported.duration_us,
  canvas: exported.canvas,
  status: baselineVerification.status,
  real_device_verified: baselineVerification.real_device_verified,
  verification_mode: baselineVerification.verification_mode,
  required_founder_checks: baselineVerification.required_founder_checks,
  baseline_ledger_path: 'founder-verification.json',
  draft_files: written.files.map((f) => ({ name: `jianying/draft/${f.name}`, bytes: f.bytes, sha256: f.sha256 })),
  structure: {
    track_ids: exported.summary.track_ids,
    track_types: exported.summary.track_types,
    scene_section_count: exported.summary.scene_section_count,
    scene_section_shot_ids: exported.summary.scene_section_shot_ids,
    scene_sections: exported.summary.scene_sections,
    subtitle_track_id: exported.summary.subtitle_track_id,
    subtitle_count: exported.summary.subtitle_count,
    has_native_subtitle_track: exported.summary.has_native_subtitle_track,
    audio_tracks: exported.summary.audio_tracks,
    separate_sfx_bgm: exported.summary.separate_sfx_bgm,
    material_counts: exported.summary.material_counts,
  },
  baseline_evaluation: baselineVerification,
  simulation_only: {
    warning: 'SIMULATION ONLY — not a founder real-device test; the committed ledger stays UNVERIFIED',
    artifact: 'jianying/verification-simulation.json',
    evaluation: simulationVerification,
  },
  caveat: 'Structure-only local export. It has NOT been imported into JianYing Pro on a real device. Status is UNVERIFIED until the founder performs the real-device test and records it via recordFounderVerification.',
};

// ===========================================================================
// 2. OpenFilm MCP registry — pinned, gated off; enabling simulated only
// ===========================================================================
const OF_DIR = join(OUT, 'openfilm');
const registry = getOpenFilmRegistry();
const ofEntry = registry.registry.find((r) => r.id === 'openfilm');
const baselineActivationLedger = defaultOpenFilmActivationLedger();
writeJson(join(OUT, 'openfilm', 'founder-activation.json'), baselineActivationLedger);
const baselineGate = evaluateOpenFilmGate({ activation: baselineActivationLedger });
writeJson(join(OF_DIR, 'registry.json'), registry);
writeJson(join(OF_DIR, 'gate-baseline.json'), baselineGate);

const simLedger = recordFounderActivation(baselineActivationLedger, {
  record_id: 'SIM-OA-1',
  role: 'founder',
  founder_enabled: true,
  commit: ofEntry.commit,
  package_pin: ofEntry.package_pin,
  package_version: ofEntry.package_version,
  activated_at: new Date().toISOString(),
  notes: 'SIMULATION ONLY — founder activation for the drill; the committed policy master switch stays false',
});
const enabledPolicy = JSON.parse(JSON.stringify(policy));
enabledPolicy.openfilm.founder_enabled = true;
const enabledGate = evaluateOpenFilmGate({ policy: enabledPolicy, activation: simLedger });
writeJson(join(OF_DIR, 'gate-enabled.simulation.json'), {
  simulation_only: true,
  warning: 'SIMULATION ONLY. No founder enabled OpenFilm; the committed policy keeps founder_enabled=false. Nothing was installed, launched or fetched.',
  activation_ledger: simLedger,
  gate: enabledGate,
});
const gateWithoutRecord = evaluateOpenFilmGate({ policy: enabledPolicy, activation: baselineActivationLedger });
const gateWithoutSwitch = evaluateOpenFilmGate({ activation: simLedger });

check('openfilm:baseline-gated', baselineGate.status === 'GATED_OFF' && baselineGate.enabled === false && baselineGate.founder_enabled === false);
check('openfilm:pinned', ofEntry.commit === policy.openfilm.expected_commit && ofEntry.package_pin === 'openfilm@0.6.4' && ofEntry.package_version === '0.6.4');
check('openfilm:no-latest-tag', ofEntry.args.includes('openfilm@0.6.4') && !ofEntry.args.some((a) => /latest/i.test(String(a))));
check('openfilm:no-launch-or-network', baselineGate.server_launched === false && baselineGate.network_calls === 0 && registry.install_or_launch_performed === false);
check('openfilm:activation-alone-stays-gated', gateWithoutSwitch.status === 'GATED_OFF');
check('openfilm:switch-alone-stays-gated', gateWithoutRecord.status === 'GATED_OFF');
check('openfilm:switch-plus-record-enables', enabledGate.status === 'ENABLED' && enabledGate.enabled === true && enabledGate.activation_record_id === 'SIM-OA-1');
check('openfilm:committed-policy-untouched', loadRefinePolicy().policy.openfilm.founder_enabled === false && getDefaultRefinePolicy().policy.openfilm.founder_enabled === false);

const openfilmSummary = {
  registry_status: registry.status,
  founder_enabled: registry.founder_enabled,
  pin: registry.pins.openfilm,
  pin_sha256: registry.pin_sha256,
  transport: ofEntry.transport,
  command: ofEntry.command,
  args: ofEntry.args,
  role: ofEntry.role,
  baseline_gate: {
    status: baselineGate.status,
    enabled: baselineGate.enabled,
    reasons: baselineGate.reasons,
    checks: baselineGate.checks,
    artifact: 'openfilm/gate-baseline.json',
  },
  baseline_activation_ledger: 'openfilm/founder-activation.json',
  simulation_only: {
    warning: 'SIMULATION ONLY — founder activation was not really given; committed policy keeps founder_enabled=false. Nothing was installed, launched or fetched.',
    artifact: 'openfilm/gate-enabled.simulation.json',
    activation_alone_status: gateWithoutSwitch.status,
    switch_alone_status: gateWithoutRecord.status,
    enabled_status: enabledGate.status,
    activation_record_id: enabledGate.activation_record_id,
  },
  caveat: 'OpenFilm is registered as metadata only, pinned to upstream commit ee041e878bc1cf29db6099cd82fbc3411c4a2fd2 / openfilm@0.6.4. It remains GATED_OFF until the founder enables it (policy switch + matching activation record). No MCP server was launched and no network call was made.',
};

// ===========================================================================
// 3. Variant re-gate before archive (real generated media + both QA gates)
// ===========================================================================
const V_DIR = join(OUT, 'variants');
const VMEDIA = join(V_DIR, 'media');
mkdirSync(VMEDIA, { recursive: true });
const vmedia = {
  good: createTestClip('good', join(VMEDIA, 'shot-01.mp4'), { durationS: 4 }),
  shot02: createTestClip('shot', join(VMEDIA, 'shot-02.mp4'), { durationS: 1.2 }),
  shot03: createTestClip('shot', join(VMEDIA, 'shot-03.mp4'), { durationS: 1.4 }),
  shot04: createTestClip('shot', join(VMEDIA, 'shot-04.mp4'), { durationS: 1.4 }),
  black: createTestClip('black', join(VMEDIA, 'bad-black.mp4'), { durationS: 4 }),
};
const ARCHIVE_LEDGER = join(V_DIR, 'archive-ledger.json');
const VARIANT_LOG = join(V_DIR, 'decision-log.json');
const ARCHIVE_LEDGER_LABEL = 'evidence/v3/rq-308/variants/archive-ledger.json';
const VARIANT_LOG_LABEL = 'evidence/v3/rq-308/variants/decision-log.json';

function vPlan(tag, overrides = {}) {
  return {
    deliverable_id: 'AW-DEMO-REF-001',
    order_id: `ORD-AW-DEMO-REF-001-${tag}`,
    title: `ArmyWan refinement demo — variant ${tag}`,
    renderer: { id: 'local-ffmpeg', kind: 'local_ffmpeg' },
    shots: [
      { shot_id: 'REF-SH-01', asset_ref: 'variants/media/shot-01.mp4', duration_s: 1.2 },
      { shot_id: 'REF-SH-02', asset_ref: 'variants/media/shot-02.mp4', duration_s: 1.4 },
      { shot_id: 'REF-SH-03', asset_ref: 'variants/media/shot-03.mp4', duration_s: 1.4 },
    ],
    delivery: {
      report_html: 'deliverables/AW-DEMO-REF-001/report.html',
      report_pdf: 'deliverables/AW-DEMO-REF-001/report.pdf',
      report_md: 'deliverables/AW-DEMO-REF-001/report.md',
      raw_media: 'deliverables/AW-DEMO-REF-001/raw',
      manifest: 'deliverables/AW-DEMO-REF-001/manifest.json',
      index: 'deliverables/AW-DEMO-REF-001/index.html',
    },
    ...overrides,
  };
}
const V_SUBS = [
  { text: 'ArmyWan 精修回片', start_s: 0.0, end_s: 1.6 },
  { text: 'variant re-gate before archive', start_s: 1.9, end_s: 4.0 },
];
const variantSummaries = [];
function runVariant(def, input) {
  const v = registerEditedVariant({
    deliverable_id: 'AW-DEMO-REF-001',
    video_label: `variants/media/${input.video_label}`,
    subtitles: V_SUBS,
    assetRoot: OUT,
    archiveLedgerPath: ARCHIVE_LEDGER,
    archiveLedgerLabel: ARCHIVE_LEDGER_LABEL,
    decisionLogPath: VARIANT_LOG,
    decisionLogLabel: VARIANT_LOG_LABEL,
    ...input,
  });
  writeJson(join(V_DIR, 'records', `${input.variant_id}.json`), v);
  writeJson(join(V_DIR, 'reports', `${input.variant_id}.report.json`), v.report);
  if (v.return_ticket) writeJson(join(V_DIR, 'return-tickets', `${v.return_ticket.ticket_id}.json`), v.return_ticket);
  const post = v.report.gates.post_render;
  const summary = {
    id: def.id,
    description: def.description,
    variant_id: v.variant_id,
    parent_variant_id: v.parent_variant_id,
    origin: v.origin,
    provenance: v.provenance,
    expected_archived: def.expected_archived,
    archived: v.archived,
    archive_status: v.archive_status,
    qa_conclusion: v.qa_conclusion,
    qa_report_id: v.qa_report_id,
    record_path: `variants/records/${v.variant_id}.json`,
    report_path: `variants/reports/${v.variant_id}.report.json`,
    video: v.video,
    pre_compose: { conclusion: v.report.gates.pre_compose.conclusion, violation_codes: v.report.gates.pre_compose.violations.map((x) => x.code), render_blocked: v.report.gates.pre_compose.render_blocked },
    post_render: post
      ? {
          conclusion: post.conclusion,
          violation_codes: post.violations.map((x) => x.code),
          warning_codes: post.warnings.map((w) => w.code),
          frames: { extracted: post.frames.extracted, black: post.frames.black, corrupt: post.frames.corrupt, frames_dir: post.frames.frames_dir },
          audio: { integrated_lufs: post.audio.integrated_lufs, voiced_ratio: post.audio.voiced_ratio },
          subtitles: { voice_coverage: post.subtitles.voice_coverage, subtitle_coverage: post.subtitles.subtitle_coverage },
          conditions: post.conditions,
        }
      : null,
    render_called: v.report.render.called,
    failed_gates: v.report.failed_gates,
    target_stage: v.target_stage,
    return_ticket_id: v.return_ticket?.ticket_id ?? null,
    return_ticket_path: v.return_ticket ? `variants/return-tickets/${v.return_ticket.ticket_id}.json` : null,
    return_ticket_auto_return: v.return_ticket?.auto_return ?? null,
    decision_log_action: v.report.decision_log_entry?.action ?? null,
    archive_record: v.archive_record ? { ...v.archive_record, provenance: undefined } : null,
    conditions: v.conditions,
  };
  variantSummaries.push(summary);
  const ok = v.archived === def.expected_archived;
  console.log(`${ok ? 'OK  ' : 'FAIL'} variant ${v.variant_id.padEnd(24)} ${v.qa_conclusion.padEnd(17)} archived=${String(v.archived).padEnd(5)} target=${v.target_stage ?? '-'}`);
  check(`variant:${def.id}:archived`, ok, { expected: def.expected_archived, actual: v.archived });
  return v;
}

const vGood = runVariant({ id: 'human-edited-good', description: 'human-edited return as NEW variant V2: re-passes pre-compose + post-render, archived with provenance', expected_archived: true }, {
  variant_id: 'AW-DEMO-REF-001-V2',
  parent_variant_id: 'AW-DEMO-REF-001-V1',
  origin: 'human_edit',
  title: 'V2 — human-edited good return',
  provenance: { source: 'human_edit_demo: trimmed shot-02 and retimed subtitles', edited_by: 'human editor (drill simulation)', edited_at: generatedAt, notes: 'drill: good returned edit' },
  video_path: vmedia.good.path,
  video_label: 'shot-01.mp4',
  plan: vPlan('V2'),
  framesDir: join(V_DIR, 'frames', 'v2-pass'),
  framesLabel: 'variants/frames/v2-pass',
});
check('variant:good:pass-conclusion', vGood.qa_conclusion === 'PASS', vGood.qa_conclusion);
check('variant:good:dual-gate', vGood.report.gates.pre_compose.conclusion === 'PASS' && vGood.report.gates.post_render?.conclusion === 'PASS');
check('variant:good:frames>=5', vGood.report.gates.post_render.frames.extracted >= 5, vGood.report.gates.post_render.frames.extracted);
check('variant:good:archived-at', vGood.archive_record?.archived_at === vGood.created_at && vGood.archive_record?.variant_video_sha256 === vGood.report.gates.post_render.video.sha256);

const vBlack = runVariant({ id: 'founder-refined-black', description: 'founder-refined return V3 with a deliberately black cut: post-render re-gate FAILS, auto-returns to compose, NOT archived', expected_archived: false }, {
  variant_id: 'AW-DEMO-REF-001-V3',
  parent_variant_id: 'AW-DEMO-REF-001-V2',
  origin: 'founder_refinement',
  title: 'V3 — founder-refined black return (bad)',
  provenance: { source: 'founder_refinement_demo: replaced render with a black cut', edited_by: 'founder (drill simulation)', edited_at: generatedAt, notes: 'drill: deliberately bad returned edit' },
  video_path: vmedia.black.path,
  video_label: 'bad-black.mp4',
  plan: vPlan('V3'),
  framesDir: join(V_DIR, 'frames', 'v3-black'),
  framesLabel: 'variants/frames/v3-black',
});
check('variant:black:fail-conclusion', vBlack.qa_conclusion === 'FAIL');
check('variant:black:black-frame-code', vBlack.report.gates.post_render.violations.some((x) => x.code === 'BLACK_FRAME'));
check('variant:black:auto-return-compose', vBlack.return_ticket?.auto_return === true && vBlack.return_ticket?.target_stage === 'compose' && vBlack.target_stage === 'compose');
check('variant:black:not-archived', vBlack.archived === false && vBlack.archive_record === null);

const vPre = runVariant({ id: 'human-edited-precompose-invalid', description: 'human-edited return V4 whose plan has only 2 shots: pre-compose gate FAILS BEFORE render, auto-returns to scene_plan, NOT archived', expected_archived: false }, {
  variant_id: 'AW-DEMO-REF-001-V4',
  parent_variant_id: 'AW-DEMO-REF-001-V2',
  origin: 'human_edit',
  title: 'V4 — human-edited return with an invalid plan (bad)',
  provenance: { source: 'human_edit_demo: dropped a scene (2 shots left)', edited_by: 'human editor (drill simulation)', edited_at: generatedAt },
  video_path: vmedia.good.path,
  video_label: 'shot-01.mp4',
  plan: vPlan('V4', { shots: [
    { shot_id: 'REF-SH-01', asset_ref: 'variants/media/shot-01.mp4', duration_s: 1.2 },
    { shot_id: 'REF-SH-02', asset_ref: 'variants/media/shot-02.mp4', duration_s: 1.4 },
  ] }),
  framesDir: join(V_DIR, 'frames', 'v4-pre-fail'),
  framesLabel: 'variants/frames/v4-pre-fail',
});
check('variant:prefail:pre-gate', vPre.report.gates.pre_compose.conclusion === 'FAIL' && vPre.report.gates.post_render === null && vPre.report.render.called === false);
check('variant:prefail:auto-return-scene-plan', vPre.return_ticket?.auto_return === true && vPre.return_ticket?.target_stage === 'scene_plan' && vPre.target_stage === 'scene_plan');
check('variant:prefail:not-archived', vPre.archived === false && vPre.archive_record === null);

const archiveLedger = readArchiveLedger(ARCHIVE_LEDGER);
const variantLog = readDecisionLog(VARIANT_LOG);
check('variants:archive-ledger-has-only-approved', archiveLedger.records.length === 1 && archiveLedger.records[0].variant_id === 'AW-DEMO-REF-001-V2' && archiveLedger.records[0].archived === true, archiveLedger.records.map((r) => r.variant_id));
check('variants:archive-ledger-shape', archiveLedger.schema === 'armywan.refine-archive-ledger.v1' && archiveLedger.quest === 'RQ-308');
check('variants:decision-log', variantLog.length === 3 && variantLog[0].action === 'PASS' && variantLog[1].action === 'FAIL_AUTO_RETURN' && variantLog[1].target_stage === 'compose' && variantLog[2].action === 'FAIL_AUTO_RETURN' && variantLog[2].target_stage === 'scene_plan', variantLog.map((e) => `${e.action}:${e.target_stage}`));
check('variants:return-ticket-files', existsSync(join(V_DIR, 'return-tickets', `${vBlack.return_ticket.ticket_id}.json`)) && existsSync(join(V_DIR, 'return-tickets', `${vPre.return_ticket.ticket_id}.json`)));
check('variants:pass-frames-exist', existsSync(join(V_DIR, 'frames', 'v2-pass', 'frame-01.jpg')));

writeJson(join(V_DIR, 'variants.json'), {
  schema: 'armywan.refine-variant-drill.v1',
  quest: 'RQ-308',
  archive_ledger_path: 'variants/archive-ledger.json',
  decision_log_path: 'variants/decision-log.json',
  archive_ledger: archiveLedger,
  decision_log: variantLog,
  variants: variantSummaries,
});

// ---------------------------------------------------------------------------
// 3b. Schema validation of the exported structure / registry / archive ledger
// ---------------------------------------------------------------------------
const ajv = new Ajv2020({ allErrors: true, strict: false });
function validateArtifact(schemaFile, artifactPath, id) {
  const validate = ajv.compile(JSON.parse(readFileSync(join(ROOT, 'schemas/v3', schemaFile), 'utf8')));
  const ok = validate(JSON.parse(readFileSync(artifactPath, 'utf8'))) === true;
  check(id, ok, ok ? null : { errors: validate.errors?.slice(0, 5) ?? [] });
  return validate;
}
const validateJianying = validateArtifact('refine-jianying-export.schema.json', join(JY_DIR, 'export.json'), 'schema:refine-jianying-export');
const validateOpenfilm = validateArtifact('refine-openfilm-registry.schema.json', join(OF_DIR, 'registry.json'), 'schema:refine-openfilm-registry');
const validateArchive = validateArtifact('refine-archive-ledger.schema.json', ARCHIVE_LEDGER, 'schema:refine-archive-ledger');
// negative controls: the schemas must reject malformed artifacts.
check('schema:refine-jianying-export:rejects-unknown-status', validateJianying({ ...exported, verification: { ...exported.verification, status: 'MAYBE' } }) === false);
check('schema:refine-jianying-export:rejects-absent-track-summary', validateJianying({ ...exported, summary: { ...exported.summary, scene_section_count: 0 } }) === false);
check('schema:refine-openfilm-registry:rejects-unpinned-commit', validateOpenfilm({ ...registry, registry: registry.registry.map((e) => ({ ...e, commit: 'latest' })) }) === false);
check('schema:refine-openfilm-registry:rejects-launch-claim', validateOpenfilm({ ...registry, install_or_launch_performed: true }) === false);
check('schema:refine-archive-ledger:rejects-conditional-conclusion', validateArchive({ ...archiveLedger, records: archiveLedger.records.map((r) => ({ ...r, qa_conclusion: 'FAIL' })) }) === false);

// ===========================================================================
// 4. Summary + manifest
// ===========================================================================
const summary = {
  schema: 'armywan.refine-drill-evidence.v1',
  quest: 'RQ-308',
  generated_at: generatedAt,
  elapsed_ms: Date.now() - STARTED_MS,
  command: 'node tools/refine-drill.mjs',
  workdir: 'E:\\ArmyWan',
  verdict: 'PASS',
  what_was_really_run: 'JianYing draft_content/draft_meta_info structure was generated locally (no JianYing launch). OpenFilm registry/gate was evaluated in-process (no install, no MCP launch, no network). Variant re-gate ran the real RQ-304 dual gate on real ffmpeg-generated returned videos (ffprobe, >=5 frames, loudness, subtitle coverage).',
  policy: { path: 'policies/refine-policy.yaml', id: meta.id, schema: meta.schema, version: meta.version, sha256: meta.sha256 },
  toolchain: { node: process.version, ffmpeg: ffmpegVersion(), ffprobe: ffprobeVersion() },
  jianying: jianyingSummary,
  openfilm: openfilmSummary,
  variants: {
    archive_ledger_path: 'variants/archive-ledger.json',
    decision_log_path: 'variants/decision-log.json',
    archive_ledger: archiveLedger,
    decision_log: variantLog,
    scenarios: variantSummaries,
  },
  caveats: [
    'JianYing draft export is STRUCTURE ONLY and UNVERIFIED on a real device. No JianYing Pro instance was launched, imported or verified. The founder must run the real-device test and record it before this status may become VERIFIED.',
    'OpenFilm is REGISTERED_PINNED_DISABLED and GATED_OFF in the committed policy. The ENABLED outcome is a clearly-labelled simulation using a founder activation record; no founder consent was given, nothing was installed, launched or fetched.',
    'The "founder" provenance / verification names in simulations are drill stand-ins, not claims about real people or real device results.',
    'Variant archive decisions come from the real deterministic QA gate on generated clips, not from a human review panel.',
  ],
  tests: { refine: 'node --test tests/refine.test.mjs', qa: 'node --test tests/qa-gates.test.mjs', docs: 'docs/v3/rq-308.md' },
  assertions,
};
writeJson(join(OUT, 'refine-drill.json'), summary);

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
  schema: 'armywan.refine-evidence-manifest.v1',
  quest: 'RQ-308',
  generated_at: generatedAt,
  elapsed_ms: Date.now() - STARTED_MS,
  total_bytes: files.reduce((a, f) => a + f.bytes, 0),
  files,
};
writeJson(join(OUT, 'manifest.json'), manifest);
const manifestBytes = statSync(join(OUT, 'manifest.json')).size;
const totalEvidenceBytes = manifest.total_bytes + manifestBytes;
const totalEvidenceFiles = files.length + 1;

console.log(`\nRefine drill evidence: ${OUT}`);
console.log(`verdict: ${summary.verdict}; assertions: ${assertions.length}; files: ${files.length} + manifest.json; total ${(totalEvidenceBytes / 1024).toFixed(1)} KiB`);
if (totalEvidenceBytes > 5 * 1024 * 1024) throw new Error('refine evidence exceeds 5MB budget');
