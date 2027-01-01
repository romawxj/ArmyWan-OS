// Real (small) media fixtures generated with ffmpeg for QA tests + drills.
// Supported kinds:
//   good        testsrc2 moving pattern + 440 Hz tone with a 0.3s gap at 1.6-1.9s
//   quiet       same as good but tone boosted -4 dB -> below loudness target band
//   loud        same as good but tone boosted +15 dB -> above conditional tolerance
//   black       solid black video + tone -> must fail BLACK_FRAME
//   flat        solid gray video + tone -> must fail FRAME_CORRUPT
//   silent      moving pattern + digital silence -> must fail AUDIO_SILENT
//   wrong_spec  640x360 @ 30fps + tone -> must fail resolution + fps checks
//   shot        short silent testsrc2 clip used as a compose shot asset
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { sha256File } from './media.mjs';

const FFMPEG = process.env.QA_FFMPEG || 'ffmpeg';

export const CLIP_KINDS = Object.freeze(['good', 'quiet', 'loud', 'black', 'flat', 'silent', 'wrong_spec', 'shot']);

function gapFilter(gapStartS, gapEndS) {
  return `volume=enable='between(t,${gapStartS},${gapEndS})':volume=0`;
}

export function clipArgs(kind, outPath, options = {}) {
  const width = options.width ?? (kind === 'wrong_spec' ? 640 : 320);
  const height = options.height ?? (kind === 'wrong_spec' ? 360 : 180);
  const fps = options.fps ?? (kind === 'wrong_spec' ? 30 : 24);
  const durationS = options.durationS ?? 4;
  const crf = options.crf ?? 28;
  const gapStartS = options.gapStartS ?? 1.6;
  const gapEndS = options.gapEndS ?? 1.9;
  const base = ['-y', '-hide_banner', '-loglevel', 'error'];
  const videoEnc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p'];
  const audioEnc = ['-c:a', 'aac', '-b:a', '96k'];
  const movflags = ['-movflags', '+faststart'];
  const testsrc2 = `testsrc2=size=${width}x${height}:rate=${fps}:duration=${durationS}`;
  const sine = `sine=frequency=440:sample_rate=48000:duration=${durationS}`;
  const gap = gapFilter(gapStartS, gapEndS);

  let args;
  if (kind === 'good') {
    args = [...base, '-f', 'lavfi', '-i', testsrc2, '-f', 'lavfi', '-i', sine, '-af', gap, ...videoEnc, ...audioEnc, '-shortest', ...movflags, outPath];
  } else if (kind === 'quiet') {
    args = [...base, '-f', 'lavfi', '-i', testsrc2, '-f', 'lavfi', '-i', sine, '-af', `volume=-4dB,${gap}`, ...videoEnc, ...audioEnc, '-shortest', ...movflags, outPath];
  } else if (kind === 'loud') {
    args = [...base, '-f', 'lavfi', '-i', testsrc2, '-f', 'lavfi', '-i', sine, '-af', `volume=15dB,${gap}`, ...videoEnc, ...audioEnc, '-shortest', ...movflags, outPath];
  } else if (kind === 'black' || kind === 'flat') {
    const color = kind === 'black' ? 'black' : '0x808080';
    const src = `color=c=${color}:size=${width}x${height}:rate=${fps}:duration=${durationS}`;
    args = [...base, '-f', 'lavfi', '-i', src, '-f', 'lavfi', '-i', sine, '-af', gap, ...videoEnc, ...audioEnc, '-shortest', ...movflags, outPath];
  } else if (kind === 'silent') {
    args = [...base, '-f', 'lavfi', '-i', testsrc2, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', ...videoEnc, ...audioEnc, '-t', String(durationS), ...movflags, outPath];
  } else if (kind === 'wrong_spec') {
    args = [...base, '-f', 'lavfi', '-i', testsrc2, '-f', 'lavfi', '-i', sine, '-af', gap, ...videoEnc, ...audioEnc, '-shortest', ...movflags, outPath];
  } else if (kind === 'shot') {
    args = [...base, '-f', 'lavfi', '-i', testsrc2, '-an', ...videoEnc, ...movflags, outPath];
  } else {
    throw new Error(`unknown test clip kind "${kind}" (expected one of ${CLIP_KINDS.join(', ')})`);
  }
  return args;
}

export function createTestClip(kind, outPath, options = {}) {
  if (!CLIP_KINDS.includes(kind)) throw new Error(`unknown test clip kind "${kind}"`);
  const force = options.force !== false;
  mkdirSync(dirname(outPath), { recursive: true });
  if (!force && existsSync(outPath) && statSync(outPath).size > 0) {
    return { kind, path: outPath, bytes: statSync(outPath).size, skipped: true };
  }
  const args = clipArgs(kind, outPath, options);
  const r = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: options.timeoutMs ?? 180000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (r.error) {
    const err = new Error(`ffmpeg could not generate ${kind} clip: ${r.error.message}`);
    err.code = r.error.code === 'ENOENT' ? 'FFMPEG_MISSING' : 'FFMPEG_FAILED';
    throw err;
  }
  if (r.status !== 0 || !existsSync(outPath) || statSync(outPath).size === 0) {
    const err = new Error(`ffmpeg failed to generate ${kind} clip (exit ${r.status}): ${String(r.stderr).trim().slice(0, 800)}`);
    err.code = 'FFMPEG_FAILED';
    throw err;
  }
  return { kind, path: outPath, bytes: statSync(outPath).size, sha256: sha256File(outPath) };
}

// Small audio assets for the JianYing draft structure drill (voice bed, sfx
// stinger, bgm bed). These are real audio files, exported as separate tracks.
export function createAudioClip(kind, outPath, options = {}) {
  mkdirSync(dirname(outPath), { recursive: true });
  const base = ['-y', '-hide_banner', '-loglevel', 'error'];
  const sampleRate = options.sampleRate ?? 48000;
  let args;
  if (kind === 'voice') {
    const d = options.durationS ?? 4;
    const gap = gapFilter(options.gapStartS ?? 1.6, options.gapEndS ?? 1.9);
    args = [...base, '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${sampleRate}:duration=${d}`, '-af', gap, '-c:a', 'aac', '-b:a', '64k', outPath];
  } else if (kind === 'sfx') {
    const d = options.durationS ?? 0.3;
    args = [...base, '-f', 'lavfi', '-i', `sine=frequency=880:sample_rate=${sampleRate}:duration=${d}`, '-af', 'volume=0.8', '-c:a', 'aac', '-b:a', '64k', outPath];
  } else if (kind === 'bgm') {
    const d = options.durationS ?? 4;
    args = [...base, '-f', 'lavfi', '-i', `sine=frequency=220:sample_rate=${sampleRate}:duration=${d}`, '-af', 'volume=0.25', '-c:a', 'aac', '-b:a', '64k', outPath];
  } else {
    throw new Error(`unknown audio clip kind "${kind}"`);
  }
  const r = spawnSync(FFMPEG, args, { encoding: 'utf8', timeout: options.timeoutMs ?? 60000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (r.error || r.status !== 0 || !existsSync(outPath) || statSync(outPath).size === 0) {
    const err = new Error(`ffmpeg failed to generate audio asset ${kind}: ${r.error ? r.error.message : String(r.stderr).trim().slice(0, 600)}`);
    err.code = r.error?.code === 'ENOENT' ? 'FFMPEG_MISSING' : 'FFMPEG_FAILED';
    throw err;
  }
  return { kind, path: outPath, bytes: statSync(outPath).size, sha256: sha256File(outPath) };
}
