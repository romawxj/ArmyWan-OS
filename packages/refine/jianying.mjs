// RQ-308 JianYing draft STRUCTURE export. This module never launches JianYing
// and makes no claim of real-device validation: the verification block is
// derived ONLY from a founder real-device record whose draft_content hash
// matches byte-for-byte. Until such a record exists the status is UNVERIFIED.
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sha256Hex, stableStringify } from '../qa/policy.mjs';
import { resolveRefinePolicyContext } from './policy.mjs';

export const JIANYING_EXPORT_SCHEMA = 'armywan.jianying-draft-export.v1';
export const FOUNDER_LEDGER_SCHEMA = 'armywan.founder-verification-ledger.v1';

function fail(code, message, detail = undefined) {
  const err = new Error(message);
  err.code = code;
  if (detail !== undefined) err.detail = detail;
  return err;
}

const us = (seconds) => Math.round(seconds * 1_000_000);

export function defaultFounderLedger() {
  return {
    schema: FOUNDER_LEDGER_SCHEMA,
    quest: 'RQ-308',
    status: 'UNVERIFIED',
    real_device_verified: false,
    records: [],
    note: 'Founder real-device verification has NOT been performed. This ledger must stay empty until the founder tests the draft in JianYing Pro on Windows and records the result.',
  };
}

// Deterministic verification state for one draft. Only a founder record that
// matches the deliverable id AND the draft_content hash can make it VERIFIED.
export function evaluateJianyingVerification(subject, ledger, { policy, policyMeta } = {}) {
  const { policy: resolved } = resolveRefinePolicyContext(policy, policyMeta);
  const jy = resolved.jianying;
  const hash = subject?.draft_content_sha256 ?? (subject?.draft_content ? sha256Hex(stableStringify(subject.draft_content)) : null);
  const records = Array.isArray(ledger?.records) ? ledger.records : [];
  const match = [...records].reverse().find((r) => r
    && r.deliverable_id === subject?.deliverable_id
    && r.draft_content_sha256 === hash
    && r.role === 'founder'
    && r.real_device_verified === true
    && r.all_checks_passed === true
    && r.result === 'PASS');
  return {
    status: match ? 'VERIFIED' : 'UNVERIFIED',
    real_device_verified: Boolean(match),
    verification_mode: jy.verification_mode,
    required_founder_checks: [...jy.required_founder_checks],
    draft_content_sha256: hash,
    ledger_record_id: match ? match.record_id ?? null : null,
    verified_at: match ? match.verified_at ?? null : null,
    verified_by: match ? 'founder' : null,
    reason: match
      ? 'founder real-device record matches this draft content hash'
      : 'no founder real-device verification record exists for this draft; structure export is UNVERIFIED until the founder tests it on a real device',
  };
}

// Used by the founder (or a drill simulating the founder) to append a
// real-device verification record. This is the ONLY path that can turn a
// draft's verification status into VERIFIED; it never marks anything verified
// on its own and requires explicit real-device evidence fields.
export function recordFounderVerification(ledger, record, { policy, policyMeta } = {}) {
  resolveRefinePolicyContext(policy, policyMeta);
  const base = ledger && typeof ledger === 'object' && Array.isArray(ledger.records) ? ledger : defaultFounderLedger();
  if (!record || typeof record !== 'object') throw fail('REFINE_FOUNDER_RECORD_INVALID', 'founder verification record object is required');
  const problems = [];
  if (record.role !== 'founder') problems.push('role must be "founder"');
  if (record.real_device_verified !== true) problems.push('real_device_verified must be true');
  if (record.all_checks_passed !== true) problems.push('all_checks_passed must be true');
  if (record.result !== 'PASS') problems.push('result must be "PASS"');
  if (typeof record.deliverable_id !== 'string' || record.deliverable_id.length === 0) problems.push('deliverable_id is required');
  if (!/^[a-f0-9]{64}$/.test(String(record.draft_content_sha256 ?? ''))) problems.push('draft_content_sha256 must be a sha256 hex digest');
  if (typeof record.verified_at !== 'string' || Number.isNaN(Date.parse(record.verified_at))) problems.push('verified_at must be an ISO-8601 timestamp');
  if (typeof record.device !== 'string' || record.device.trim().length === 0) problems.push('device is required');
  if (problems.length > 0) throw fail('REFINE_FOUNDER_RECORD_INVALID', `invalid founder verification record: ${problems.join('; ')}`, problems);
  const normalized = {
    record_id: record.record_id || `FV-${record.deliverable_id}-${base.records.length + 1}`,
    deliverable_id: record.deliverable_id,
    role: 'founder',
    verifier: record.verifier ?? 'founder',
    real_device_verified: true,
    all_checks_passed: true,
    result: 'PASS',
    device: record.device,
    verified_at: record.verified_at,
    draft_content_sha256: record.draft_content_sha256,
    checks: Array.isArray(record.checks) ? record.checks : undefined,
    notes: typeof record.notes === 'string' ? record.notes : undefined,
  };
  return {
    ...base,
    schema: FOUNDER_LEDGER_SCHEMA,
    quest: 'RQ-308',
    status: 'VERIFIED',
    real_device_verified: true,
    records: [...base.records, normalized],
  };
}

function validateQaGate(input, allowed, deliverableId) {
  const qa = input.qa_report;
  if (!qa || typeof qa !== 'object') throw fail('REFINE_QA_GATE_REQUIRED', 'JianYing draft export requires a RQ-304 QA report with conclusion PASS or CONDITIONAL_PASS');
  if (qa.deliverable_id !== undefined && qa.deliverable_id !== deliverableId) throw fail('REFINE_QA_MISMATCH', `QA report deliverable_id "${qa.deliverable_id}" does not match "${deliverableId}"`);
  if (!allowed.includes(qa.conclusion)) throw fail('REFINE_QA_NOT_PASSED', `QA report conclusion is "${qa.conclusion}"; draft export requires one of ${allowed.join(', ')}`);
  return qa;
}

function normalizeAudioClips(value, { totalS, defaultStartS, defaultDurationS, prefix, defaultVolume }) {
  if (value == null) return [];
  const raw = typeof value === 'string' ? [{ asset: value }] : Array.isArray(value) ? value : null;
  if (!raw) throw fail('JIANYING_INPUT_INVALID', `audio.${prefix} must be an asset path string or an array of clips`);
  const clips = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = typeof raw[i] === 'string' ? { asset: raw[i] } : raw[i];
    if (!item || typeof item.asset !== 'string' || item.asset.trim().length === 0) throw fail('JIANYING_INPUT_INVALID', `audio.${prefix}[${i}].asset must be a non-empty path`);
    const startS = item.start_s ?? defaultStartS;
    const durationS = item.duration_s ?? defaultDurationS;
    const volume = item.volume ?? defaultVolume;
    if (typeof startS !== 'number' || !Number.isFinite(startS) || startS < 0) throw fail('JIANYING_INPUT_INVALID', `audio.${prefix}[${i}].start_s must be >= 0`);
    if (typeof durationS !== 'number' || !Number.isFinite(durationS) || durationS <= 0) throw fail('JIANYING_INPUT_INVALID', `audio.${prefix}[${i}].duration_s must be > 0`);
    if (startS + durationS > totalS + 0.001) throw fail('JIANYING_INPUT_INVALID', `audio.${prefix}[${i}] [${startS}, ${startS + durationS}] exceeds timeline duration ${totalS}s`);
    if (typeof volume !== 'number' || !Number.isFinite(volume)) throw fail('JIANYING_INPUT_INVALID', `audio.${prefix}[${i}].volume must be numeric`);
    clips.push({ asset: item.asset, start_s: startS, duration_s: durationS, volume });
  }
  return clips;
}

function buildAudioTrack(kind, trackId, clips) {
  const materials = [];
  const segments = [];
  clips.forEach((clip, i) => {
    const n = i + 1;
    const materialId = `${kind}-mat-${String(n).padStart(2, '0')}`;
    const startUs = us(clip.start_s);
    const durUs = us(clip.duration_s);
    materials.push({
      id: materialId,
      type: 'audio',
      name: basename(clip.asset),
      path: clip.asset,
      duration: durUs,
    });
    segments.push({
      id: `${kind}-clip-${String(n).padStart(2, '0')}`,
      material_id: materialId,
      target_timerange: { start: startUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      speed: 1.0,
      volume: clip.volume,
      visible: true,
    });
  });
  return {
    track: { id: trackId, type: 'audio', name: trackId, attribute: 0, segments },
    materials,
    summary: { id: trackId, kind, clip_count: segments.length, material_ids: materials.map((m) => m.id), assets: clips.map((c) => c.asset) },
  };
}

// Build a deterministic JianYing draft structure from a QA-gated timeline.
// `input.qa_report` must be a passed RQ-304 report for the same deliverable.
export function buildJianyingDraft(input, options = {}) {
  const { policy, meta } = resolveRefinePolicyContext(options.policy, options.policyMeta);
  const jy = policy.jianying;
  if (!input || typeof input !== 'object') throw fail('JIANYING_INPUT_INVALID', 'draft input object is required');
  const deliverableId = input.deliverable_id;
  if (typeof deliverableId !== 'string' || deliverableId.trim().length === 0) throw fail('JIANYING_INPUT_INVALID', 'deliverable_id is required');
  const qa = validateQaGate(input, jy.archive.allowed_conclusions, deliverableId);

  if (!Array.isArray(input.shots) || input.shots.length === 0) throw fail('JIANYING_INPUT_INVALID', 'at least one shot is required to build scene sections');
  const draftId = typeof input.draft_id === 'string' && input.draft_id.length > 0 ? input.draft_id : `AW-${deliverableId}`;
  const title = typeof input.title === 'string' && input.title.trim().length > 0 ? input.title : deliverableId;
  const draftName = typeof input.draft_name === 'string' && input.draft_name.trim().length > 0 ? input.draft_name : `ArmyWan-${deliverableId}`;

  const videoMaterials = [];
  const videoSegments = [];
  const sectionShots = [];
  let cursorUs = 0;
  const seenShotIds = new Set();
  for (let i = 0; i < input.shots.length; i += 1) {
    const shot = input.shots[i];
    if (!shot || typeof shot.shot_id !== 'string' || shot.shot_id.length === 0) throw fail('JIANYING_INPUT_INVALID', `shots[${i}].shot_id is required`);
    if (seenShotIds.has(shot.shot_id)) throw fail('JIANYING_INPUT_INVALID', `duplicate shot_id "${shot.shot_id}"`);
    seenShotIds.add(shot.shot_id);
    if (typeof shot.asset_ref !== 'string' || shot.asset_ref.trim().length === 0) throw fail('JIANYING_INPUT_INVALID', `shots[${i}].asset_ref is required`);
    if (typeof shot.duration_s !== 'number' || !Number.isFinite(shot.duration_s) || shot.duration_s <= 0) throw fail('JIANYING_INPUT_INVALID', `shots[${i}].duration_s must be > 0`);
    const n = i + 1;
    const durUs = us(shot.duration_s);
    const materialId = `video-mat-${String(n).padStart(2, '0')}-${shot.shot_id}`;
    videoMaterials.push({
      id: materialId,
      type: 'video',
      name: basename(shot.asset_ref),
      path: shot.asset_ref,
      material_name: shot.shot_id,
      duration: durUs,
      width: jy.canvas.width,
      height: jy.canvas.height,
      has_audio: false,
    });
    videoSegments.push({
      id: `video-seg-${String(n).padStart(2, '0')}-${shot.shot_id}`,
      material_id: materialId,
      section_index: i,
      shot_id: shot.shot_id,
      target_timerange: { start: cursorUs, duration: durUs },
      source_timerange: { start: 0, duration: durUs },
      speed: 1.0,
      volume: 1.0,
      visible: true,
      clip: {
        alpha: 1.0,
        flip: { horizontal: false, vertical: false },
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: 0.0 },
      },
      common_keyframes: [],
      enable_adjust: true,
    });
    sectionShots.push({ section_index: i, shot_id: shot.shot_id, start_us: cursorUs, duration_us: durUs, material_id: materialId });
    cursorUs += durUs;
  }
  const durationUs = cursorUs;
  const totalS = durationUs / 1_000_000;

  // ---- native subtitle (text) track ---------------------------------------
  if (!Array.isArray(input.subtitles) || input.subtitles.length === 0) throw fail('JIANYING_INPUT_INVALID', 'at least one subtitle cue is required for the native subtitle track');
  const textMaterials = [];
  const textSegments = [];
  const subTracks = [];
  for (let i = 0; i < input.subtitles.length; i += 1) {
    const cue = input.subtitles[i];
    const n = i + 1;
    if (!cue || typeof cue.start_s !== 'number' || typeof cue.end_s !== 'number' || !Number.isFinite(cue.start_s) || !Number.isFinite(cue.end_s) || cue.end_s <= cue.start_s) {
      throw fail('JIANYING_INPUT_INVALID', `subtitles[${i}] needs finite start_s < end_s`);
    }
    if (typeof cue.text !== 'string' || cue.text.trim().length === 0) throw fail('JIANYING_INPUT_INVALID', `subtitles[${i}].text is required`);
    if (cue.start_s < -0.001 || cue.end_s > totalS + 0.001) throw fail('JIANYING_INPUT_INVALID', `subtitles[${i}] [${cue.start_s}, ${cue.end_s}] falls outside the ${totalS}s timeline`);
    const startS = Math.max(0, cue.start_s);
    const endS = Math.min(totalS, cue.end_s);
    const startUs = us(startS);
    const durUs = Math.max(1, us(endS) - startUs);
    const materialId = `text-mat-${String(n).padStart(2, '0')}`;
    const segmentId = `text-seg-${String(n).padStart(2, '0')}`;
    textMaterials.push({
      id: materialId,
      type: 'text',
      name: cue.cue_id ?? segmentId,
      content: JSON.stringify({
        text: cue.text,
        styles: [{
          font_size: jy.subtitle.font_size,
          font_id: jy.subtitle.font_id,
          alignment: jy.subtitle.alignment,
          line_spacing: jy.subtitle.line_spacing,
          auto_wrap: jy.subtitle.auto_wrap,
        }],
      }),
      font_size: jy.subtitle.font_size,
      alignment: jy.subtitle.alignment,
      line_spacing: jy.subtitle.line_spacing,
      auto_wrap: jy.subtitle.auto_wrap,
      text: cue.text,
    });
    textSegments.push({
      id: segmentId,
      material_id: materialId,
      target_timerange: { start: startUs, duration: durUs },
      clip: {
        alpha: 1.0,
        flip: { horizontal: false, vertical: false },
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: -0.75 },
      },
      render_index: jy.subtitle.render_index,
      visible: true,
    });
    subTracks.push({ cue_id: cue.cue_id ?? null, start_us: startUs, duration_us: durUs, text: cue.text });
  }

  // ---- audio tracks: voice / sfx / bgm, each its own track ----------------
  const audio = input.audio && typeof input.audio === 'object' ? input.audio : {};
  const mix = jy.audio_mix;
  const sfxDefaultStart = totalS > 0.6 ? 0.4 : 0;
  const sfxDefaultDuration = Math.max(0.05, Math.min(0.3, totalS - sfxDefaultStart));
  const voiceClips = normalizeAudioClips(audio.voice, { totalS, defaultStartS: 0, defaultDurationS: totalS, prefix: 'voice', defaultVolume: mix.voice_volume });
  const sfxClips = normalizeAudioClips(audio.sfx, { totalS, defaultStartS: sfxDefaultStart, defaultDurationS: sfxDefaultDuration, prefix: 'sfx', defaultVolume: mix.sfx_volume });
  const bgmClips = normalizeAudioClips(audio.bgm, { totalS, defaultStartS: 0, defaultDurationS: totalS, prefix: 'bgm', defaultVolume: mix.bgm_volume });
  if (sfxClips.length === 0) throw fail('JIANYING_INPUT_INVALID', 'audio.sfx asset is required so the sfx track is a real, separate track');
  if (bgmClips.length === 0) throw fail('JIANYING_INPUT_INVALID', 'audio.bgm asset is required so the bgm track is a real, separate track');

  const tracks = [
    { id: jy.tracks.video, type: 'video', name: 'video-main', attribute: 0, segments: videoSegments },
    { id: jy.tracks.subtitle, type: 'text', name: 'subtitle-native', attribute: 0, segments: textSegments },
  ];
  const audioSummaries = [];
  const audioMaterials = [];
  for (const [kind, trackId, clips] of [['voice', jy.tracks.voice, voiceClips], ['sfx', jy.tracks.sfx, sfxClips], ['bgm', jy.tracks.bgm, bgmClips]]) {
    if (clips.length === 0) continue;
    const built = buildAudioTrack(kind, trackId, clips);
    tracks.push(built.track);
    audioMaterials.push(...built.materials);
    audioSummaries.push(built.summary);
  }

  const draftContent = {
    id: draftId,
    name: draftName,
    canvas_config: { width: jy.canvas.width, height: jy.canvas.height, ratio: jy.canvas.ratio },
    fps: jy.canvas.fps,
    duration: durationUs,
    tracks,
    materials: { videos: videoMaterials, texts: textMaterials, audios: audioMaterials },
    extra_info: {
      source: 'armywan-os-v3',
      quest: 'RQ-308',
      deliverable_id: deliverableId,
      structure_only: true,
      verification_status: 'UNVERIFIED',
    },
  };
  const draftContentSha256 = sha256Hex(stableStringify(draftContent));
  const draftMetaInfo = {
    draft_id: draftId,
    draft_name: draftName,
    draft_root_path: '',
    draft_fold_path: '',
    tm_duration: durationUs,
    tm_draft_create: 0,
    tm_draft_modified: 0,
    canvas_config: { width: jy.canvas.width, height: jy.canvas.height, ratio: jy.canvas.ratio },
    fps: jy.canvas.fps,
    source: 'armywan-os-v3',
    verification_status: 'UNVERIFIED',
    verification_note: 'Structure export only. Real JianYing device import/playback is UNVERIFIED until the founder records a real-device test.',
  };

  const ledger = input.founder_verification_ledger ?? options.founder_verification_ledger ?? null;
  const verification = evaluateJianyingVerification({ deliverable_id: deliverableId, draft_content_sha256: draftContentSha256, draft_content: draftContent }, ledger, { policy });

  const subtitleTrack = tracks.find((t) => t.id === jy.tracks.subtitle);
  const audioTrackIds = audioSummaries.map((a) => a.id);
  const summary = {
    track_ids: tracks.map((t) => t.id),
    track_types: tracks.map((t) => t.type),
    scene_section_count: sectionShots.length,
    scene_section_shot_ids: sectionShots.map((s) => s.shot_id),
    scene_sections: sectionShots,
    subtitle_track_id: jy.tracks.subtitle,
    subtitle_count: textSegments.length,
    has_native_subtitle_track: Boolean(subtitleTrack) && subtitleTrack.type === 'text' && textSegments.length === input.subtitles.length,
    audio_tracks: audioSummaries,
    audio_track_ids: audioTrackIds,
    separate_sfx_bgm: audioTrackIds.includes(jy.tracks.sfx) && audioTrackIds.includes(jy.tracks.bgm) && jy.tracks.sfx === 'audio-sfx' && jy.tracks.bgm === 'audio-bgm',
    material_counts: { videos: videoMaterials.length, texts: textMaterials.length, audios: audioMaterials.length },
    duration_us: durationUs,
  };

  return {
    schema: JIANYING_EXPORT_SCHEMA,
    quest: 'RQ-308',
    deliverable_id: deliverableId,
    title,
    draft_name: draftName,
    draft_id: draftId,
    exporter: jy.exporter,
    exporter_version: jy.exporter_version,
    verification,
    qa_report_id: qa.report_id ?? null,
    qa_conclusion: qa.conclusion,
    canvas: { width: jy.canvas.width, height: jy.canvas.height, ratio: jy.canvas.ratio, fps: jy.canvas.fps },
    duration_us: durationUs,
    draft_content_sha256: draftContentSha256,
    summary,
    draft_content: draftContent,
    draft_meta_info: draftMetaInfo,
    policy: meta,
    notes: [
      'Structure-only JianYing draft export produced locally without launching JianYing or writing to the JianYing data directory.',
      'Layout follows the community-documented draft_content.json / draft_meta_info.json structure; it has NOT been imported on a real JianYing device. Status stays UNVERIFIED until the founder records a real-device verification.',
    ],
  };
}

// Write draft_content.json, draft_meta_info.json and export-structure.json.
// Paths inside the draft content stay relative asset refs (no machine paths).
export function writeJianyingDraftFiles(exported, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = [
    { name: 'draft_content.json', body: `${JSON.stringify(exported.draft_content, null, 2)}\n` },
    { name: 'draft_meta_info.json', body: `${JSON.stringify(exported.draft_meta_info, null, 2)}\n` },
    { name: 'export-structure.json', body: `${JSON.stringify(exported, null, 2)}\n` },
  ];
  return {
    dir: outDir,
    files: files.map(({ name, body }) => {
      const target = join(outDir, name);
      writeFileSync(target, body, 'utf8');
      return { name, bytes: Buffer.byteLength(body, 'utf8'), sha256: sha256Hex(body) };
    }),
  };
}
