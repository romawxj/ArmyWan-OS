import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const VERBOSE = process.env.ARMYWAN_MEDIA_LOG === '1';

export function runProcess(command, args, { cwd = undefined, timeoutMs = 120000, allowFailure = false } = {}) {
  const result = spawnSync(command, args, { cwd, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8', windowsHide: true });
  if (result.error) throw Object.assign(new Error(`${command} unavailable: ${result.error.message}`), { code: 'PROCESS_UNAVAILABLE' });
  if (result.status !== 0 && !allowFailure) {
    const stderr = (result.stderr ?? '').trim().slice(-4000);
    throw Object.assign(new Error(`${command} failed (${result.status}): ${stderr}`), { code: 'PROCESS_FAILED', status: result.status, stderr });
  }
  if (VERBOSE) process.stderr.write(`[media] ${command} ${args.length} args, status=${result.status}\n`);
  return result;
}

export function binary(name) { return process.env[`ARMYWAN_${name.toUpperCase()}`] ?? name; }

export function ffprobeMedia(path, { ffprobe = binary('ffprobe') } = {}) {
  const r = runProcess(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], { timeoutMs: 30000 });
  const data = JSON.parse(r.stdout);
  const streams = data.streams ?? [];
  const duration = Number(data.format?.duration ?? streams.map((s) => Number(s.duration ?? 0)).sort((a, b) => b - a)[0] ?? 0);
  return {
    path, duration, size: Number(data.format?.size ?? 0), bit_rate: Number(data.format?.bit_rate ?? 0), format_name: data.format?.format_name ?? null,
    streams: streams.map((s) => ({ codec_type: s.codec_type, codec_name: s.codec_name, codec_long_name: s.codec_long_name, width: s.width, height: s.height, pix_fmt: s.pix_fmt, duration: Number(s.duration ?? duration), sample_rate: s.sample_rate, channels: s.channels, channel_layout: s.channel_layout, bit_rate: s.bit_rate ? Number(s.bit_rate) : null })),
    video: streams.find((s) => s.codec_type === 'video') ?? null, audio: streams.find((s) => s.codec_type === 'audio') ?? null
  };
}

/** Decodes all frames/audio packets to the null muxer; a non-zero exit is a hard failure. */
export function decodeMedia(path, { ffmpeg = binary('ffmpeg') } = {}) {
  const r = runProcess(ffmpeg, ['-v', 'error', '-i', path, '-f', 'null', '-'], { timeoutMs: 120000, allowFailure: true });
  if (r.status !== 0) throw Object.assign(new Error(`MEDIA_DECODE_FAILED: ${(r.stderr ?? '').trim().slice(-800)}`), { code: 'MEDIA_DECODE_FAILED' });
  return { decoded: true, exit_code: 0, stderr_empty: !(r.stderr ?? '').trim() };
}

export function assertSubtitleDuration(cues, duration, label = 'subtitles') {
  if (!Array.isArray(cues) || cues.length === 0) throw new Error(`SUBTITLE_EMPTY ${label}`);
  let prev = -1;
  for (const [i, c] of cues.entries()) {
    if (!Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < 0 || c.end <= c.start || c.start < prev) throw new Error(`SUBTITLE_TIMING_INVALID ${label} cue ${i + 1}`);
    if (c.end > duration + 0.06) throw new Error(`SUBTITLE_EXCEEDS_MEDIA ${label} cue ${i + 1}: ${c.end} > ${duration}`);
    if (!c.text?.trim()) throw new Error(`SUBTITLE_TEXT_EMPTY ${label} cue ${i + 1}`);
    prev = c.end;
  }
  return true;
}

export function findBrowser() {
  const candidates = [process.env.ARMYWAN_BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].filter(Boolean);
  return candidates.find((p) => existsSync(p)) ?? null;
}

/**
 * Local-only Chromium renderer for PNG posters/contact sheets and PDFs.
 * A fresh throwaway profile prevents collisions between parallel renders.
 */
export function renderLocalHtml({ inputHtml, output, width = 1280, height = 720, mode = 'screenshot', browser = findBrowser() }) {
  if (!browser) throw Object.assign(new Error('LOCAL_BROWSER_NOT_FOUND: set ARMYWAN_BROWSER for offline PNG/PDF rendering'), { code: 'LOCAL_BROWSER_NOT_FOUND' });
  const input = resolve(inputHtml); const out = resolve(output);
  if (!existsSync(input)) throw new Error(`RENDER_INPUT_MISSING ${input}`);
  const profile = mkdtempSync(join(tmpdir(), 'armywan-render-'));
  try {
    const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--allow-file-access-from-files', `--user-data-dir=${profile}`, '--force-device-scale-factor=1', '--virtual-time-budget=3000'];
    if (mode === 'pdf') args.push('--no-pdf-header-footer', '--print-to-pdf-no-header', `--print-to-pdf=${out}`, pathToFileURL(input).href);
    else if (mode === 'screenshot') args.push(`--window-size=${width},${height}`, `--screenshot=${out}`, pathToFileURL(input).href);
    else throw new Error(`RENDER_MODE_INVALID ${mode}`);
    const r = runProcess(browser, args, { timeoutMs: 120000, allowFailure: true });
    if (r.status !== 0 || !existsSync(out) || statSync(out).size === 0) throw Object.assign(new Error(`LOCAL_RENDER_FAILED: ${(r.stderr ?? '').trim().slice(-1200)}`), { code: 'LOCAL_RENDER_FAILED' });
    return { output: out, bytes: statSync(out).size, mode, renderer: 'local-headless-chromium' };
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}
