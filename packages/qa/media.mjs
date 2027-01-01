// RQ-304 real media analysis: ffprobe metadata, frame extraction + per-pixel
// analysis, and audio stream / silence / loudness analysis. Node built-ins
// only; ffmpeg + ffprobe are expected on PATH (or via QA_FFMPEG / QA_FFPROBE).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

const FFMPEG = process.env.QA_FFMPEG || 'ffmpeg';
const FFPROBE = process.env.QA_FFPROBE || 'ffprobe';

export class QaMediaError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'QaMediaError';
    this.code = code;
    this.detail = detail;
  }
}

function spawnCapture(cmd, args, { timeoutMs = 60000, encoding = 'utf8', maxBuffer = 256 * 1024 * 1024 } = {}) {
  const result = spawnSync(cmd, args, { timeout: timeoutMs, maxBuffer, windowsHide: true, encoding });
  if (result.error) {
    const missing = result.error.code === 'ENOENT';
    throw new QaMediaError(missing ? 'QA_TOOL_MISSING' : 'QA_TOOL_FAILED', `${cmd} could not be executed: ${result.error.message}`, { cmd, args });
  }
  if (result.signal) throw new QaMediaError('QA_TOOL_TIMEOUT', `${cmd} was killed by signal ${result.signal}`, { cmd, args });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function ffmpegVersion() {
  try {
    const r = spawnCapture(FFMPEG, ['-version'], { timeoutMs: 15000 });
    if (r.status !== 0) return null;
    return String(r.stdout).split(/\r?\n/)[0].trim();
  } catch {
    return null;
  }
}

export function ffprobeVersion() {
  try {
    const r = spawnCapture(FFPROBE, ['-version'], { timeoutMs: 15000 });
    if (r.status !== 0) return null;
    return String(r.stdout).split(/\r?\n/)[0].trim();
  } catch {
    return null;
  }
}

export function parseRational(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.length === 0) return null;
  const parts = value.split('/');
  if (parts.length === 1) {
    const n = Number(parts[0]);
    return Number.isFinite(n) ? n : null;
  }
  const num = Number(parts[0]);
  const den = Number(parts[1]);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return num / den;
}

export function ffprobeJson(filePath, { timeoutMs = 60000 } = {}) {
  if (!existsSync(filePath)) throw new QaMediaError('QA_MEDIA_NOT_FOUND', `media file not found: ${filePath}`);
  const r = spawnCapture(
    FFPROBE,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeoutMs },
  );
  if (r.status !== 0) {
    throw new QaMediaError('FFPROBE_FAILED', `ffprobe exited ${r.status}: ${String(r.stderr).trim().slice(0, 800)}`, { filePath });
  }
  try {
    return JSON.parse(String(r.stdout));
  } catch (error) {
    throw new QaMediaError('FFPROBE_FAILED', `ffprobe returned unparseable JSON: ${error.message}`, { filePath });
  }
}

// Extract a single JPEG frame near `timeS` from `videoPath`.
export function extractFrameJpeg({ videoPath, timeS, outPath, quality = 4, timeoutMs = 60000 }) {
  mkdirSync(dirname(outPath), { recursive: true });
  const r = spawnCapture(
    FFMPEG,
    ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(timeS), '-i', videoPath, '-frames:v', '1', '-q:v', String(quality), outPath],
    { timeoutMs },
  );
  if (r.status !== 0 || !existsSync(outPath) || statSync(outPath).size === 0) {
    throw new QaMediaError('FRAME_EXTRACTION_FAILED', `ffmpeg could not extract a frame at ${timeS}s: ${String(r.stderr).trim().slice(0, 600)}`, { videoPath, timeS });
  }
  return { path: outPath, bytes: statSync(outPath).size, sha256: sha256File(outPath) };
}

// Decode an image to raw rgb24 bytes using ffmpeg. Returns a Uint8Array.
export function decodeFrameRgb(framePath, { width, height, timeoutMs = 60000 }) {
  const r = spawnCapture(
    FFMPEG,
    ['-v', 'error', '-i', framePath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { timeoutMs, encoding: null, maxBuffer: 64 * 1024 * 1024 },
  );
  const expected = width * height * 3;
  if (r.status !== 0 || !r.stdout || r.stdout.length !== expected) {
    throw new QaMediaError('QA_FRAME_DECODE_FAILED', `frame ${framePath} decoded to ${r.stdout ? r.stdout.length : 0} bytes, expected ${expected}`, { framePath });
  }
  return r.stdout;
}

function round(value, digits = 2) {
  if (value == null || !Number.isFinite(value)) return null;
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

// Pure pixel analysis over one decoded RGB frame. No I/O; deterministic.
// Thresholds come from policy.post_render.frames.
export function analyzeFrameBuffer(buffer, { width, height, thresholds }) {
  const n = width * height;
  if (!buffer || buffer.length !== n * 3) throw new QaMediaError('QA_FRAME_DECODE_FAILED', 'frame buffer length does not match width*height*3');
  const luma = new Float32Array(n);
  let sum = 0;
  let sumSq = 0;
  let min = 255;
  let max = 0;
  const buckets = new Set();
  for (let i = 0, p = 0; i < n; i += 1, p += 3) {
    const r = buffer[p];
    const g = buffer[p + 1];
    const b = buffer[p + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[i] = y;
    sum += y;
    sumSq += y * y;
    if (y < min) min = y;
    if (y > max) max = y;
    buckets.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
  }
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  const std = Math.sqrt(variance);

  // Edge energy: mean absolute luma difference between horizontally and
  // vertically adjacent pixels. Flat/blank frames score ~0, real content > 1.
  let edgeSum = 0;
  let edgeCount = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 1; x < width; x += 1) {
      edgeSum += Math.abs(luma[row + x] - luma[row + x - 1]);
      edgeCount += 1;
    }
  }
  for (let y = 1; y < height; y += 1) {
    const row = y * width;
    const prev = row - width;
    for (let x = 0; x < width; x += 1) {
      edgeSum += Math.abs(luma[row + x] - luma[prev + x]);
      edgeCount += 1;
    }
  }
  const edgeEnergy = edgeCount > 0 ? edgeSum / edgeCount : 0;

  const black = mean <= thresholds.black_luma_max;
  const corrupt = !black && (std < thresholds.corrupt_luma_std_min || edgeEnergy < thresholds.corrupt_edge_energy_min || buckets.size < thresholds.corrupt_color_buckets_min);
  const verdict = black ? 'black' : corrupt ? 'corrupt' : 'ok';
  return {
    width,
    height,
    pixels: n,
    mean_luma: round(mean, 2),
    luma_std: round(std, 2),
    luma_range: round(max - min, 2),
    edge_energy: round(edgeEnergy, 4),
    color_buckets: buckets.size,
    black,
    corrupt,
    verdict,
  };
}

function parseOptionalDb(regex, text) {
  const m = regex.exec(text);
  if (!m) return null;
  if (/^-?inf$/i.test(m[1])) return -Infinity;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

// Run ffmpeg analysis filters over the first audio stream of `videoPath`.
// Returns measured levels plus voice intervals (complement of detected
// silence inside [0, durationS]).
export function analyzeAudio(videoPath, { durationS, policy, timeoutMs = 60000 }) {
  const audioPolicy = policy.post_render.audio;
  const loudnessPolicy = audioPolicy.loudness;
  const common = ['-hide_banner', '-nostats'];

  let r = spawnCapture(FFMPEG, [...common, '-i', videoPath, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-'], { timeoutMs });
  if (r.status !== 0) throw new QaMediaError('AUDIO_ANALYSIS_FAILED', `ebur128 failed: ${String(r.stderr).trim().slice(0, 600)}`);
  const ebur = String(r.stderr);
  const integrated = parseOptionalDb(/Integrated loudness:\s+I:\s+(-?inf|-?[\d.]+)\s+LUFS/i, ebur);
  const truePeak = parseOptionalDb(/True peak:\s+Peak:\s+(-?inf|-?[\d.]+)\s+dBFS/i, ebur);

  r = spawnCapture(FFMPEG, [...common, '-i', videoPath, '-af', 'volumedetect', '-f', 'null', '-'], { timeoutMs });
  if (r.status !== 0) throw new QaMediaError('AUDIO_ANALYSIS_FAILED', `volumedetect failed: ${String(r.stderr).trim().slice(0, 600)}`);
  const vol = String(r.stderr);
  const meanVolume = parseOptionalDb(/mean_volume:\s+(-?inf|-?[\d.]+)\s+dB/i, vol);
  const maxVolume = parseOptionalDb(/max_volume:\s+(-?inf|-?[\d.]+)\s+dB/i, vol);

  const noise = audioPolicy.silence_noise_db;
  const minSilence = audioPolicy.silence_min_duration_s;
  r = spawnCapture(FFMPEG, [...common, '-i', videoPath, '-af', `silencedetect=noise=${noise}dB:d=${minSilence}`, '-f', 'null', '-'], { timeoutMs });
  if (r.status !== 0) throw new QaMediaError('AUDIO_ANALYSIS_FAILED', `silencedetect failed: ${String(r.stderr).trim().slice(0, 600)}`);
  const sd = String(r.stderr);
  const events = [];
  const eventRe = /silence_(start|end):\s*(-?[\d.]+)/g;
  let m;
  while ((m = eventRe.exec(sd)) !== null) events.push({ kind: m[1], time: Math.max(0, Math.min(durationS, Number(m[2]))) });

  const silences = [];
  let openStart = null;
  for (const ev of events) {
    if (ev.kind === 'start') openStart = ev.time;
    else if (openStart != null) {
      if (ev.time > openStart) silences.push([openStart, ev.time]);
      openStart = null;
    }
  }
  if (openStart != null && durationS > openStart) silences.push([openStart, durationS]);
  silences.sort((a, b) => a[0] - b[0]);

  // Complement of silence inside [0, durationS] = voiced (non-silent) spans.
  const voiced = [];
  let cursor = 0;
  for (const [s, e] of silences) {
    if (s - cursor > 1e-6) voiced.push([cursor, s]);
    cursor = Math.max(cursor, e);
  }
  if (durationS - cursor > 1e-6) voiced.push([cursor, durationS]);
  const voicedTotal = voiced.reduce((acc, [s, e]) => acc + (e - s), 0);
  const voicedRatio = durationS > 0 ? voicedTotal / durationS : 0;

  const toDb = (v) => (v == null || !Number.isFinite(v) ? null : round(v, 1));
  return {
    mean_volume_dbfs: toDb(meanVolume),
    max_volume_dbfs: toDb(maxVolume),
    integrated_lufs: toDb(integrated),
    true_peak_dbfs: toDb(truePeak),
    silence_intervals: silences.map(([s, e]) => [round(s, 3), round(e, 3)]),
    voiced_intervals: voiced.map(([s, e]) => [round(s, 3), round(e, 3)]),
    voiced_total_s: round(voicedTotal, 3),
    voiced_ratio: round(voicedRatio, 4),
    thresholds: {
      silence_noise_db: noise,
      silence_min_duration_s: minSilence,
      loudness_target_min_lufs: loudnessPolicy.target_min_lufs,
      loudness_target_max_lufs: loudnessPolicy.target_max_lufs,
    },
  };
}
