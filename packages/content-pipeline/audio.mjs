import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArmyWanError } from '../domain/index.mjs';

/** 16-bit mono PCM WAV - deliberately tiny and fully deterministic. */
export function encodeWav(samples, sampleRate = 16000) {
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96000) throw new ArmyWanError('AUDIO_SAMPLE_RATE_INVALID', 'sampleRate must be 8000..96000');
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  const out = Buffer.alloc(44 + pcm.length);
  out.write('RIFF', 0, 'ascii'); out.writeUInt32LE(36 + pcm.length, 4); out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii'); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36, 'ascii'); out.writeUInt32LE(pcm.length, 40); pcm.copy(out, 44);
  return out;
}

export function decodePcm16Wav(buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new ArmyWanError('WAV_INVALID', 'not a RIFF/WAVE file');
  let offset = 12; let fmt = null; let data = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4); const size = buffer.readUInt32LE(offset + 4); const body = offset + 8;
    if (id === 'fmt ') fmt = { format: buffer.readUInt16LE(body), channels: buffer.readUInt16LE(body + 2), sampleRate: buffer.readUInt32LE(body + 4), bits: buffer.readUInt16LE(body + 14) };
    if (id === 'data') data = buffer.subarray(body, body + size);
    offset = body + size + (size % 2);
  }
  if (!fmt || !data || fmt.format !== 1 || fmt.bits !== 16) throw new ArmyWanError('WAV_FORMAT_UNSUPPORTED', 'only 16-bit PCM WAV is supported');
  return { fmt, samples: new Int16Array(data.buffer, data.byteOffset, Math.floor(data.byteLength / 2)) };
}

/** A gentle, original bed: slow major-seventh pad, no third-party samples. */
export function generateOriginalBed(sampleRate = 22050, seconds = 24) {
  const n = sampleRate * seconds; const samples = new Float32Array(n);
  const notes = [130.81, 196.0, 246.94, 329.63, 392.0];
  for (let i = 0; i < n; i += 1) {
    const t = i / sampleRate;
    const fade = Math.min(1, t / 2.4) * Math.min(1, (seconds - t) / 2.4);
    let v = 0;
    for (let j = 0; j < notes.length; j += 1) {
      const f = notes[j]; const detune = 1 + (j - 2) * 0.0007; const breathe = 0.55 + 0.45 * Math.sin(2 * Math.PI * (0.045 + j * 0.011) * t + j);
      v += Math.sin(2 * Math.PI * f * detune * t + j * 0.7) * breathe * (0.22 / (1 + j * 0.36));
      v += Math.sin(2 * Math.PI * f * 2 * t + j) * 0.035;
    }
    const pulse = 0.86 + 0.14 * Math.sin(2 * Math.PI * 0.08 * t);
    samples[i] = Math.max(-1, Math.min(1, v * fade * pulse * 0.7));
  }
  return encodeWav(samples, sampleRate);
}

export function synthesizeZhVoice({ text, outputWav, rate = 0, powershell = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe', scriptPath = fileURLToPath(new URL('../../scripts/tts-synthesize.ps1', import.meta.url)) } = {}) {
  if (!text || typeof text !== 'string') throw new ArmyWanError('TTS_TEXT_REQUIRED', 'text is required');
  fs.mkdirSync(path.dirname(outputWav), { recursive: true });
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-TextBase64', Buffer.from(text, 'utf8').toString('base64'), '-OutputPath', outputWav, '-Rate', String(rate)];
  const result = spawnSync(powershell, args, { encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (result.error) throw new ArmyWanError('TTS_LAUNCH_FAILED', result.error.message);
  if (result.status !== 0 || !fs.existsSync(outputWav)) throw new ArmyWanError('TTS_FAILED', (result.stderr || result.stdout || 'System.Speech failed').trim().slice(0, 800));
  const data = decodePcm16Wav(fs.readFileSync(outputWav));
  return { sampleRate: data.fmt.sampleRate, channels: data.fmt.channels, durationSec: data.samples.length / data.fmt.channels / data.fmt.sampleRate, wavBytes: fs.statSync(outputWav).size };
}

export function muxNarrationMp3({ ffmpeg = process.env.FFMPEG || 'ffmpeg', voiceWav, musicWav, outputMp3 } = {}) {
  if (!fs.existsSync(voiceWav) || !fs.existsSync(musicWav)) throw new ArmyWanError('AUDIO_INPUT_MISSING', 'voice and music wav files are required');
  fs.mkdirSync(path.dirname(outputMp3), { recursive: true });
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', voiceWav, '-stream_loop', '-1', '-i', musicWav, '-filter_complex', '[1:a]volume=0.095[bg];[0:a][bg]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[out]', '-map', '[out]', '-c:a', 'libmp3lame', '-b:a', '96k', '-ar', '44100', '-ac', '2', '-metadata', 'title=静夜 · 本地预览旁白', '-metadata', 'comment=Original synthesized zh-CN narration and deterministic ambient bed; preview only.', outputMp3];
  const result = spawnSync(ffmpeg, args, { encoding: 'utf8', timeout: 120000, windowsHide: true });
  if (result.error) throw new ArmyWanError('FFMPEG_LAUNCH_FAILED', result.error.message);
  if (result.status !== 0) throw new ArmyWanError('AUDIO_MUX_FAILED', (result.stderr || result.stdout || 'ffmpeg failed').trim().slice(0, 1200));
}
