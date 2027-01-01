// RQ-308 refinement channel tests: JianYing draft STRUCTURE export (never a
// claim of real-device validation), OpenFilm MCP pin + founder gate, and
// variant re-gate (human-edited returns must pass both QA gates again before
// archive; FAIL returns to the named stage and is not archived).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  REPO_ROOT,
  writeJianyingDraftFiles,
} from '../packages/refine/index.mjs';
import { createTestClip, readDecisionLog, sha256Hex, stableStringify } from '../packages/qa/index.mjs';

const ROOT = mkdtempSync(join(tmpdir(), 'armywan-refine-test-'));
const MEDIA = join(ROOT, 'media');
const OUT = join(ROOT, 'out');
mkdirSync(MEDIA, { recursive: true });
mkdirSync(OUT, { recursive: true });

let goodVideo;
let blackVideo;
const shotFiles = [];
const SHOT_SPECS = [
  { shot_id: 'SH-01', asset_ref: 'shot-01.mp4', duration_s: 1.2 },
  { shot_id: 'SH-02', asset_ref: 'shot-02.mp4', duration_s: 1.4 },
  { shot_id: 'SH-03', asset_ref: 'shot-03.mp4', duration_s: 1.4 },
];

before(() => {
  goodVideo = createTestClip('good', join(MEDIA, 'shot-01.mp4'), { durationS: 4 }).path;
  blackVideo = createTestClip('black', join(MEDIA, 'bad-black.mp4'), { durationS: 4 }).path;
  shotFiles.push(createTestClip('shot', join(MEDIA, 'shot-02.mp4'), { durationS: 1.2 }).path);
  shotFiles.push(createTestClip('shot', join(MEDIA, 'shot-03.mp4'), { durationS: 1.4 }).path);
  shotFiles.push(createTestClip('shot', join(MEDIA, 'shot-04.mp4'), { durationS: 1.4 }).path);
});

after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const QA_PASS = { report_id: 'QA-T-REF-001-a1', deliverable_id: 'T-REF-001', conclusion: 'PASS' };

function draftInput(overrides = {}) {
  return {
    deliverable_id: 'T-REF-001',
    title: 'Refine fixture',
    shots: [
      { shot_id: 'SH-01', asset_ref: 'assets/shot-01.mp4', duration_s: 1.2 },
      { shot_id: 'SH-02', asset_ref: 'assets/shot-02.mp4', duration_s: 0.85 },
      { shot_id: 'SH-03', asset_ref: 'assets/shot-03.mp4', duration_s: 1.4 },
      { shot_id: 'SH-04', asset_ref: 'assets/shot-04.mp4', duration_s: 0.9 },
    ],
    subtitles: [
      { text: '第一句字幕', start_s: 0.2, end_s: 1.2 },
      { text: 'Second line', start_s: 1.5, end_s: 2.6 },
      { text: '第三句', start_s: 2.9, end_s: 3.9 },
    ],
    audio: {
      voice: 'assets/voice.m4a',
      sfx: [{ asset: 'assets/sfx-hit.wav', start_s: 0.4, duration_s: 0.3 }],
      bgm: 'assets/bgm-loop.mp3',
    },
    qa_report: QA_PASS,
    ...overrides,
  };
}

function qaPlan(overrides = {}) {
  return {
    deliverable_id: 'T-REF-001',
    order_id: 'ORD-T-REF-001',
    title: 'Variant re-gate fixture',
    renderer: { id: 'local-ffmpeg', kind: 'local_ffmpeg' },
    shots: SHOT_SPECS.map((s) => ({ ...s })),
    delivery: {
      report_html: 'deliverables/T-REF-001/report.html',
      report_pdf: 'deliverables/T-REF-001/report.pdf',
      report_md: 'deliverables/T-REF-001/report.md',
      raw_media: 'deliverables/T-REF-001/raw',
      manifest: 'deliverables/T-REF-001/manifest.json',
      index: 'deliverables/T-REF-001/index.html',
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

function provenance(over = {}) {
  return {
    source: 'human_edit_demo: trimmed shot-02 and re-timed subtitles',
    edited_by: 'qa-refine test editor',
    edited_at: '2027-01-01T00:00:00Z',
    ...over,
  };
}

function variantInput(over = {}) {
  return {
    variant_id: 'T-REF-001-V2',
    parent_variant_id: 'T-REF-001-V1',
    deliverable_id: 'T-REF-001',
    origin: 'human_edit',
    title: 'Variant V2 after human edit',
    provenance: provenance(),
    video_path: goodVideo,
    video_label: 'variant-v2',
    plan: qaPlan(),
    subtitles: voiceSubs(),
    assetRoot: MEDIA,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// JianYing draft export structure (RQ-308)
// ---------------------------------------------------------------------------

test('REF-01 JianYing draft: scene sections are contiguous, in plan order, with matching video materials', () => {
  const ex = buildJianyingDraft(draftInput());
  const tracks = ex.draft_content.tracks;
  const videoTrack = tracks.find((t) => t.id === 'video-main');
  assert.ok(videoTrack, 'video track video-main exists');
  assert.equal(videoTrack.type, 'video');
  assert.equal(videoTrack.segments.length, 4);
  const videoMaterials = new Map(ex.draft_content.materials.videos.map((m) => [m.id, m]));
  let expectedStart = 0;
  videoTrack.segments.forEach((seg, i) => {
    const shot = draftInput().shots[i];
    assert.equal(seg.target_timerange.start, expectedStart, `segment ${i} starts where the previous ended`);
    assert.equal(seg.target_timerange.duration, Math.round(shot.duration_s * 1e6));
    assert.equal(seg.section_index, i);
    assert.equal(seg.shot_id, shot.shot_id);
    const mat = videoMaterials.get(seg.material_id);
    assert.ok(mat, `video material exists for ${seg.material_id}`);
    assert.equal(mat.path, shot.asset_ref);
    assert.equal(mat.duration, seg.target_timerange.duration);
    assert.equal(mat.width, 320);
    assert.equal(mat.height, 180);
    expectedStart += seg.target_timerange.duration;
  });
  assert.equal(expectedStart, ex.duration_us);
  assert.equal(ex.duration_us, 4_350_000);
  assert.equal(ex.summary.scene_section_count, 4);
  assert.deepEqual(ex.summary.scene_section_shot_ids, ['SH-01', 'SH-02', 'SH-03', 'SH-04']);
  assert.equal(ex.draft_content.duration, ex.duration_us);
  assert.equal(ex.draft_content.canvas_config.width, 320);
  assert.equal(ex.draft_content.canvas_config.height, 180);
});

test('REF-02 JianYing draft: native subtitle track is separate from video and uses editable text materials', () => {
  const input = draftInput();
  const ex = buildJianyingDraft(input);
  const { tracks, materials } = ex.draft_content;
  const textTracks = tracks.filter((t) => t.type === 'text');
  assert.equal(textTracks.length, 1, 'exactly one native text track');
  const textTrack = textTracks[0];
  assert.equal(textTrack.id, 'subtitle-native');
  assert.equal(textTrack.type, 'text');
  const videoTrack = tracks.find((t) => t.type === 'video');
  assert.notEqual(textTrack.id, videoTrack.id);
  assert.equal(videoTrack.segments.some((s) => s.text !== undefined), false, 'subtitle content is not embedded in video segments');
  assert.equal(ex.summary.has_native_subtitle_track, true);
  assert.equal(textTrack.segments.length, 3);
  assert.equal(ex.summary.subtitle_count, 3);
  const textMaterials = new Map(materials.texts.map((m) => [m.id, m]));
  input.subtitles.forEach((sub, i) => {
    const seg = textTrack.segments[i];
    assert.equal(seg.material_id, `text-mat-0${i + 1}`);
    const mat = textMaterials.get(seg.material_id);
    assert.ok(mat, 'text material exists for subtitle segment');
    assert.equal(mat.type, 'text');
    assert.equal(mat.text, sub.text);
    assert.equal(seg.target_timerange.start, Math.round(sub.start_s * 1e6));
    assert.equal(seg.target_timerange.duration, Math.round((sub.end_s - sub.start_s) * 1e6));
    const content = JSON.parse(mat.content);
    assert.equal(content.text, sub.text);
    assert.ok(content.styles.length >= 1 && content.styles[0].font_size > 0);
    assert.ok(seg.render_index >= 1000, 'text renders above the video');
    assert.equal(seg.visible, true);
  });
  assert.equal(materials.texts.length, 3);
  assert.equal(materials.videos.some((m) => 'text' in m || 'content' in m), false);
});

test('REF-03 JianYing draft: sfx, bgm and voice are separate independent audio tracks with policy volumes', () => {
  const ex = buildJianyingDraft(draftInput());
  const { tracks, materials } = ex.draft_content;
  const policy = getDefaultRefinePolicy().policy;
  const audioTracks = tracks.filter((t) => t.type === 'audio');
  assert.deepEqual(audioTracks.map((t) => t.id).sort(), ['audio-bgm', 'audio-sfx', 'audio-voice']);
  assert.equal(new Set(audioTracks.map((t) => t.id)).size, 3, 'audio track ids are distinct');
  const sfx = audioTracks.find((t) => t.id === 'audio-sfx');
  const bgm = audioTracks.find((t) => t.id === 'audio-bgm');
  const voice = audioTracks.find((t) => t.id === 'audio-voice');
  assert.ok(sfx && bgm && voice);
  assert.equal(sfx.segments.length, 1);
  assert.equal(bgm.segments.length, 1);
  assert.equal(voice.segments.length, 1);
  // sfx is a short accent clip, not the full-length bed; bgm is the full-length bed.
  assert.ok(sfx.segments[0].target_timerange.duration < ex.duration_us / 4);
  assert.equal(bgm.segments[0].target_timerange.start, 0);
  assert.equal(bgm.segments[0].target_timerange.duration, ex.duration_us);
  assert.equal(sfx.segments[0].volume, policy.jianying.audio_mix.sfx_volume);
  assert.equal(bgm.segments[0].volume, policy.jianying.audio_mix.bgm_volume);
  assert.equal(voice.segments[0].volume, policy.jianying.audio_mix.voice_volume);
  assert.equal(sfx.segments[0].material_id !== bgm.segments[0].material_id, true, 'sfx and bgm use distinct materials');
  const audioMaterials = new Map(materials.audios.map((m) => [m.id, m]));
  assert.equal(audioMaterials.get(sfx.segments[0].material_id).path, 'assets/sfx-hit.wav');
  assert.equal(audioMaterials.get(bgm.segments[0].material_id).path, 'assets/bgm-loop.mp3');
  assert.equal(audioMaterials.get(voice.segments[0].material_id).path, 'assets/voice.m4a');
  assert.equal(new Set(audioTracks.flatMap((t) => t.segments.map((s) => s.material_id))).size, 3);
  assert.equal(ex.summary.separate_sfx_bgm, true);
  assert.equal(ex.summary.material_counts.audios, 3);
});

test('REF-04 JianYing draft: export is deterministic, VERIFIED=false/UNVERIFIED, and written files hash-verify', () => {
  const a = buildJianyingDraft(draftInput());
  const b = buildJianyingDraft(draftInput());
  assert.equal(a.draft_content_sha256, b.draft_content_sha256, 'same input -> same draft hash');
  assert.equal(a.draft_content_sha256, sha256Hex(stableStringify(a.draft_content)));
  assert.equal(a.draft_content_sha256, sha256Hex(stableStringify(b.draft_content)));
  assert.equal(a.verification.status, 'UNVERIFIED');
  assert.equal(a.verification.real_device_verified, false);
  assert.equal(a.verification.verification_mode, 'founder_real_device_only');
  assert.equal(a.verification.verified_by, null);
  assert.equal(a.verification.verified_at, null);
  assert.equal(a.draft_content.extra_info.structure_only, true);
  assert.equal(a.draft_content.extra_info.verification_status, 'UNVERIFIED');
  assert.equal(a.policy.id, 'armywan-refine-policy-v1');
  assert.equal(a.policy.sha256, loadRefinePolicy().meta.sha256);

  const outDir = join(OUT, 'jianying-draft');
  const written = writeJianyingDraftFiles(a, outDir);
  assert.deepEqual(written.files.map((f) => f.name).sort(), ['draft_content.json', 'draft_meta_info.json', 'export-structure.json']);
  for (const f of written.files) {
    const onDisk = readFileSync(join(outDir, f.name));
    assert.equal(onDisk.length, f.bytes);
    assert.equal(sha256Hex(onDisk), f.sha256);
  }
  const dc = JSON.parse(readFileSync(join(outDir, 'draft_content.json'), 'utf8'));
  assert.equal(sha256Hex(stableStringify(dc)), a.draft_content_sha256);
  // Structure-only: no timestamps, no absolute machine paths in the draft.
  const draftText = JSON.stringify(dc);
  assert.equal(draftText.includes(ROOT), false);
  assert.equal(draftText.includes('C:\\'), false);
  assert.equal(draftText.includes('"created_at"'), false);
  assert.equal(draftText.includes('"updated_at"'), false);
  // Data-driven structure description matches the exported draft.
  const structure = JSON.parse(readFileSync(join(outDir, 'export-structure.json'), 'utf8'));
  assert.equal(structure.schema, 'armywan.jianying-draft-export.v1');
  assert.equal(structure.draft_content_sha256, a.draft_content_sha256);
  assert.equal(structure.verification.status, 'UNVERIFIED');
});

test('REF-05 JianYing draft: build is refused unless a matching PASS/CONDITIONAL_PASS QA report is supplied', () => {
  assert.throws(() => buildJianyingDraft(draftInput({ qa_report: undefined })), (e) => e.code === 'REFINE_QA_GATE_REQUIRED');
  assert.throws(() => buildJianyingDraft(draftInput({ qa_report: { ...QA_PASS, conclusion: 'FAIL' } })), (e) => e.code === 'REFINE_QA_NOT_PASSED');
  assert.throws(() => buildJianyingDraft(draftInput({ qa_report: { ...QA_PASS, deliverable_id: 'OTHER' } })), (e) => e.code === 'REFINE_QA_MISMATCH');
  // CONDITIONAL_PASS is archived-allowed, so the draft builds and stays UNVERIFIED.
  const conditional = buildJianyingDraft(draftInput({ qa_report: { ...QA_PASS, conclusion: 'CONDITIONAL_PASS' } }));
  assert.equal(conditional.verification.status, 'UNVERIFIED');
  // Bad inputs are rejected before any draft is produced.
  assert.throws(() => buildJianyingDraft(draftInput({ audio: { voice: 'v.m4a', sfx: 's.wav' } })), (e) => e.code === 'JIANYING_INPUT_INVALID');
  assert.throws(() => buildJianyingDraft(draftInput({ subtitles: [{ text: 'late', start_s: 3.9, end_s: 4.6 }] })), (e) => e.code === 'JIANYING_INPUT_INVALID');
  assert.throws(() => buildJianyingDraft(draftInput({ shots: [] })), (e) => e.code === 'JIANYING_INPUT_INVALID');
  assert.throws(() => buildJianyingDraft(draftInput({ subtitles: [] })), (e) => e.code === 'JIANYING_INPUT_INVALID');
});

test('REF-06 JianYing draft: UNVERIFIED until the founder records a real-device verification bound to the exact draft hash', () => {
  const ex = buildJianyingDraft(draftInput());
  const baseLedger = defaultFounderLedger();
  assert.equal(baseLedger.status, 'UNVERIFIED');
  assert.equal(baseLedger.real_device_verified, false);
  let check = evaluateJianyingVerification(ex, baseLedger);
  assert.equal(check.status, 'UNVERIFIED');
  assert.equal(check.real_device_verified, false);
  assert.ok(check.reason.includes('UNVERIFIED'));

  // A ledger record for a different draft hash must not verify this draft.
  const otherDraft = buildJianyingDraft(draftInput({ audio: { ...draftInput().audio, bgm: 'assets/other-bgm.mp3' } }));
  assert.notEqual(otherDraft.draft_content_sha256, ex.draft_content_sha256);
  const wrongLedger = recordFounderVerification(baseLedger, {
    deliverable_id: 'T-REF-001', draft_content_sha256: otherDraft.draft_content_sha256, role: 'founder',
    real_device_verified: true, all_checks_passed: true, result: 'PASS', verified_at: '2027-01-01T00:00:00Z', device: 'Windows + JianYing Pro real device',
  });
  check = evaluateJianyingVerification(ex, wrongLedger);
  assert.equal(check.status, 'UNVERIFIED');
  assert.equal(check.real_device_verified, false);

  // Non-founder or incomplete records are rejected.
  assert.throws(() => recordFounderVerification(baseLedger, {
    deliverable_id: 'T-REF-001', draft_content_sha256: ex.draft_content_sha256, role: 'assistant',
    real_device_verified: true, all_checks_passed: true, result: 'PASS', verified_at: '2027-01-01T00:00:00Z', device: 'x',
  }), (e) => e.code === 'REFINE_FOUNDER_RECORD_INVALID');
  assert.throws(() => recordFounderVerification(baseLedger, {
    deliverable_id: 'T-REF-001', draft_content_sha256: ex.draft_content_sha256, role: 'founder',
    real_device_verified: true, all_checks_passed: false, result: 'PASS', verified_at: '2027-01-01T00:00:00Z', device: 'x',
  }), (e) => e.code === 'REFINE_FOUNDER_RECORD_INVALID');

  const verifiedLedger = recordFounderVerification(baseLedger, {
    deliverable_id: 'T-REF-001', draft_content_sha256: ex.draft_content_sha256, role: 'founder',
    real_device_verified: true, all_checks_passed: true, result: 'PASS', verified_at: '2027-01-01T00:00:00Z', device: 'founder Windows PC + JianYing Pro (test record)',
  });
  assert.equal(verifiedLedger.status, 'VERIFIED');
  assert.equal(verifiedLedger.records.length, 1);
  check = evaluateJianyingVerification(ex, verifiedLedger);
  assert.equal(check.status, 'VERIFIED');
  assert.equal(check.real_device_verified, true);
  assert.equal(check.verified_by, 'founder');
  assert.equal(check.ledger_record_id, verifiedLedger.records[0].record_id);
  // The export itself stays structure-only; only the external ledger changes.
  assert.equal(ex.verification.status, 'UNVERIFIED');
});

test('REF-07 OpenFilm registry: pinned upstream commit/package, gated off by default, enabled only by founder switch + matching activation record', () => {
  const { policy, meta } = loadRefinePolicy();
  assert.equal(meta.path, 'policies/refine-policy.yaml');
  assert.equal(meta.sha256, sha256Hex(readFileSync(join(REPO_ROOT, meta.path))));
  const reg = getOpenFilmRegistry();
  assert.equal(reg.schema, 'armywan.openfilm-registry.v1');
  assert.equal(reg.status, 'REGISTERED_PINNED_DISABLED');
  assert.equal(reg.founder_enabled, false);
  assert.equal(reg.install_or_launch_performed, false);
  const entry = reg.registry.find((r) => r.id === 'openfilm');
  assert.equal(entry.commit, 'ee041e878bc1cf29db6099cd82fbc3411c4a2fd2');
  assert.equal(entry.package_pin, 'openfilm@0.6.4');
  assert.equal(entry.package_version, '0.6.4');
  assert.deepEqual(entry.args, ['-y', 'openfilm@0.6.4', 'mcp']);
  assert.equal(entry.args.some((a) => /latest/i.test(a)), false);
  assert.equal(entry.status, 'REGISTERED_PINNED_DISABLED');
  assert.equal(entry.role, 'founder_refinement_only');
  assert.equal(reg.pin_sha256, sha256Hex(stableStringify(policy.openfilm.registry)));

  const off = evaluateOpenFilmGate();
  assert.equal(off.status, 'GATED_OFF');
  assert.equal(off.enabled, false);
  assert.equal(off.server_launched, false);
  assert.equal(off.network_calls, 0);
  assert.ok(off.reasons.some((r) => r.includes('founder_master_switch')));
  assert.ok(off.reasons.some((r) => r.includes('founder_activation_record')));

  const baseLedger = defaultOpenFilmActivationLedger();
  assert.equal(baseLedger.status, 'GATED_OFF');
  const activationFields = {
    role: 'founder', founder_enabled: true, commit: entry.commit, package_pin: entry.package_pin,
    package_version: entry.package_version, activated_at: '2027-01-01T00:00:00Z', record_id: 'OA-1',
  };
  // 1) Activation record alone (master switch still off) must stay gated.
  const ledger = recordFounderActivation(baseLedger, activationFields);
  assert.equal(ledger.status, 'ACTIVATED_BY_FOUNDER');
  assert.equal(ledger.records.length, 1);
  assert.equal(evaluateOpenFilmGate({ activation: ledger }).status, 'GATED_OFF');
  // 2) Founder master switch alone (no activation record) must stay gated.
  const enabledPolicy = JSON.parse(JSON.stringify(policy));
  enabledPolicy.openfilm.founder_enabled = true;
  assert.equal(evaluateOpenFilmGate({ policy: enabledPolicy }).status, 'GATED_OFF');
  assert.equal(evaluateOpenFilmGate({ policy: enabledPolicy, activation: baseLedger }).status, 'GATED_OFF');
  // 3) Both together -> ENABLED, still without any launch/network.
  const on = evaluateOpenFilmGate({ policy: enabledPolicy, activation: ledger });
  assert.equal(on.status, 'ENABLED');
  assert.equal(on.enabled, true);
  assert.equal(on.activation_record_id, 'OA-1');
  assert.equal(on.server_launched, false);
  assert.equal(on.network_calls, 0);
  // 4) A record for a different commit (or wrong pin) is rejected.
  assert.throws(() => recordFounderActivation(baseLedger, { ...activationFields, commit: 'f'.repeat(40) }), (e) => e.code === 'REFINE_FOUNDER_ACTIVATION_INVALID');
  assert.throws(() => recordFounderActivation(baseLedger, { ...activationFields, package_pin: 'openfilm@latest' }), (e) => e.code === 'REFINE_FOUNDER_ACTIVATION_INVALID');
  assert.throws(() => recordFounderActivation(baseLedger, { ...activationFields, role: 'assistant' }), (e) => e.code === 'REFINE_FOUNDER_ACTIVATION_INVALID');
  // 5) Committed baseline is untouched by evaluating the gate.
  assert.equal(loadRefinePolicy().policy.openfilm.founder_enabled, false);
  assert.equal(getOpenFilmRegistry({ policy: enabledPolicy, activation: ledger }).status, 'REGISTERED_PINNED_ENABLED');
});

// ---------------------------------------------------------------------------
// Variant re-gate before archive (RQ-308)
// ---------------------------------------------------------------------------

test('REF-08 variant: a good human-edited return is registered as a NEW variant, re-passes both gates, and is archived', () => {
  const ledgerPath = join(OUT, 'variants', 'archive-ledger.json');
  const logPath = join(OUT, 'variants', 'decision-log.json');
  let duplicated = false;
  try {
    registerEditedVariant(variantInput({
      variant_id: 'T-REF-001-V2', parent_variant_id: 'T-REF-001-V1',
      archiveLedgerPath: ledgerPath, archiveLedgerLabel: 'evidence/v3/rq-308/variants/archive-ledger.json',
      decisionLogPath: logPath,
    }), { now: () => new Date('2027-01-01T01:00:00Z') });
  } catch (e) { duplicated = e; throw e; }
  // re-read the archive via a fresh registration result for assertions
  const ledger1 = readArchiveLedger(ledgerPath);
  assert.equal(duplicated, false);
  assert.equal(ledger1.records.length, 1);
  const rec = ledger1.records[0];
  assert.equal(rec.variant_id, 'T-REF-001-V2');
  assert.equal(rec.parent_variant_id, 'T-REF-001-V1');
  assert.equal(rec.origin, 'human_edit');
  assert.equal(rec.archived, true);
  assert.equal(rec.qa_conclusion, 'PASS');
  assert.equal(rec.qa_report_id, 'QA-T-REF-001-a1');
  assert.equal(rec.variant_video_sha256.length, 64);
  assert.equal(rec.archived_at, '2027-01-01T01:00:00.000Z');

  // Second registration of the same id is refused (new variant id required).
  assert.throws(() => registerEditedVariant(variantInput({
    variant_id: 'T-REF-001-V2', parent_variant_id: 'T-REF-001-V1',
    archiveLedgerPath: ledgerPath, decisionLogPath: logPath,
  })), (e) => e.code === 'VARIANT_ID_DUPLICATE');

  // A fresh good variant V3 gives us the full returned object to inspect.
  const v3 = registerEditedVariant(variantInput({
    variant_id: 'T-REF-001-V3', parent_variant_id: 'T-REF-001-V2', title: 'Variant V3 after founder refinement',
    origin: 'founder_refinement', provenance: provenance({ source: 'founder_refinement_demo' }),
    archiveLedgerPath: ledgerPath, decisionLogPath: logPath,
  }), { now: () => new Date('2027-01-01T02:00:00Z') });
  assert.equal(v3.schema, 'armywan.refine-variant.v1');
  assert.equal(v3.archived, true);
  assert.equal(v3.archive_status, 'archived');
  assert.equal(v3.qa_conclusion, 'PASS');
  assert.equal(v3.report.gates.pre_compose.conclusion, 'PASS', 'pre-compose gate re-ran for the variant');
  assert.equal(v3.report.gates.post_render.conclusion, 'PASS', 'post-render gate re-ran for the variant');
  assert.equal(v3.report.gates.post_render.frames.extracted >= 5, true);
  assert.equal(v3.report.return_ticket, null);
  assert.equal(v3.return_ticket, null);
  assert.equal(v3.archive.record.variant_video_sha256, v3.report.gates.post_render.video.sha256);
  assert.equal(readArchiveLedger(ledgerPath).records.length, 2);
  const log = readDecisionLog(logPath);
  assert.equal(log.filter((e) => e.action === 'PASS').length, 2);
  assert.ok(log.every((e) => e.quest === 'RQ-304'));
});

test('REF-09 variant: a black human-edited return FAILS the post-render re-gate, is auto-returned to compose, and is NOT archived', () => {
  const ledgerPath = join(OUT, 'return', 'archive-ledger.json');
  const logPath = join(OUT, 'return', 'decision-log.json');
  const bad = registerEditedVariant(variantInput({
    variant_id: 'T-REF-001-BLACK', parent_variant_id: 'T-REF-001-V1',
    video_path: blackVideo, video_label: 'variant-black',
    archiveLedgerPath: ledgerPath, archiveLedgerLabel: 'ledger', decisionLogPath: logPath,
  }), { now: () => new Date('2027-01-01T03:00:00Z') });
  assert.equal(bad.archived, false);
  assert.equal(bad.archive_status, 'returned_to_stage');
  assert.equal(bad.archive.archived, false);
  assert.equal(bad.archive.record, null);
  assert.equal(bad.archive_record, null);
  assert.equal(bad.qa_conclusion, 'FAIL');
  const codes = bad.report.gates.post_render.violations.map((v) => v.code);
  assert.ok(codes.includes('BLACK_FRAME'), `codes: ${codes.join(',')}`);
  assert.equal(bad.target_stage, 'compose');
  assert.equal(bad.return_ticket.target_stage, 'compose');
  assert.equal(bad.return_ticket.auto_return, true);
  assert.equal(bad.return_ticket.status, 'open');
  assert.equal(bad.return_ticket.report_id, bad.qa_report_id);
  assert.equal(existsSync(ledgerPath), false, 'no archive ledger is created for a failed variant');
  const log = readDecisionLog(logPath);
  assert.equal(log.length, 1);
  assert.equal(log[0].action, 'FAIL_AUTO_RETURN');
  assert.equal(log[0].target_stage, 'compose');
  assert.ok(log[0].reason_codes.includes('BLACK_FRAME'));
});

test('REF-10 variant: a returned edit whose plan violates the pre-compose gate fails BEFORE post-render and is not archived', () => {
  const ledgerPath = join(OUT, 'pre-fail', 'archive-ledger.json');
  const logPath = join(OUT, 'pre-fail', 'decision-log.json');
  const bad = registerEditedVariant(variantInput({
    variant_id: 'T-REF-001-PREFALL', parent_variant_id: 'T-REF-001-V1',
    plan: qaPlan({ shots: SHOT_SPECS.slice(0, 2).map((s) => ({ ...s })) }),
    archiveLedgerPath: ledgerPath, decisionLogPath: logPath,
  }), { now: () => new Date('2027-01-01T04:00:00Z') });
  assert.equal(bad.qa_conclusion, 'FAIL');
  assert.equal(bad.archived, false);
  assert.equal(bad.report.gates.pre_compose.conclusion, 'FAIL');
  assert.equal(bad.report.gates.post_render, null, 'post-render does not run after pre-compose fails for a variant');
  assert.equal(bad.report.render.called, false);
  assert.equal(bad.return_ticket.target_stage, 'scene_plan');
  assert.equal(bad.target_stage, 'scene_plan');
  assert.equal(existsSync(ledgerPath), false);
  assert.equal(readDecisionLog(logPath)[0].action, 'FAIL_AUTO_RETURN');
  assert.equal(readDecisionLog(logPath)[0].target_stage, 'scene_plan');
});

test('REF-11 variant: provenance, origin and new-variant identity are enforced', () => {
  const ledgerPath = join(OUT, 'variants', 'archive-ledger.json');
  assert.throws(() => registerEditedVariant(variantInput({ variant_id: 'T-REF-001-V1' })), (e) => e.code === 'VARIANT_NOT_NEW');
  assert.throws(() => registerEditedVariant(variantInput({ parent_variant_id: '' })), (e) => e.code === 'VARIANT_INPUT_INVALID');
  assert.throws(() => registerEditedVariant(variantInput({ origin: 'mystery_edit' })), (e) => e.code === 'VARIANT_ORIGIN_INVALID');
  assert.throws(() => registerEditedVariant(variantInput({ provenance: undefined })), (e) => e.code === 'VARIANT_PROVENANCE_REQUIRED');
  assert.throws(() => registerEditedVariant(variantInput({ provenance: { source: 'x', edited_by: '', edited_at: 'not-a-date' } })), (e) => e.code === 'VARIANT_PROVENANCE_REQUIRED');
  assert.throws(() => registerEditedVariant(variantInput({ video_path: undefined })), (e) => e.code === 'VARIANT_INPUT_INVALID');
  assert.throws(() => registerEditedVariant(variantInput({
    variant_id: 'T-REF-001-V2', parent_variant_id: 'T-REF-001-V1', archiveLedgerPath: ledgerPath,
  })), (e) => e.code === 'VARIANT_ID_DUPLICATE');
});

test('REF-12 variant: founder-refined variant with only soft warnings is CONDITIONAL_PASS and may be archived with conditions recorded', () => {
  const ledgerPath = join(OUT, 'variants', 'archive-ledger.json');
  const logPath = join(OUT, 'variants', 'decision-log.json');
  const soft = registerEditedVariant(variantInput({
    variant_id: 'T-REF-001-V4', parent_variant_id: 'T-REF-001-V3', origin: 'founder_refinement',
    provenance: provenance({ source: 'founder_refinement_demo: subtitle timing tweak' }),
    subtitles: [
      { text: 'ArmyWan QA', start_s: 0.0, end_s: 1.55 },
      { text: 'voice coverage check', start_s: 1.6, end_s: 3.9 },
    ],
    archiveLedgerPath: ledgerPath, decisionLogPath: logPath,
  }), { now: () => new Date('2027-01-01T05:00:00Z') });
  assert.equal(soft.qa_conclusion, 'CONDITIONAL_PASS');
  assert.equal(soft.archived, true);
  assert.equal(soft.archive_status, 'archived');
  assert.ok(soft.archive_record.qa_conditions.length >= 1);
  const ledger = readArchiveLedger(ledgerPath);
  assert.equal(ledger.records.length, 3);
  assert.equal(ledger.records.at(-1).variant_id, 'T-REF-001-V4');
  assert.equal(ledger.records.at(-1).qa_conclusion, 'CONDITIONAL_PASS');
  assert.ok(ledger.records.at(-1).qa_conditions.length >= 1);
});
