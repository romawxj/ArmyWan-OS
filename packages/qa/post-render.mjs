// RQ-304 post-render media gate: ffprobe metadata, >=5 extracted frames with
// black/corruption analysis, audio presence / silence / loudness / true-peak,
// and subtitle-voice duration coverage. Thresholds come from the QA policy.
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { resolveQaPolicyContext } from './policy.mjs';
import { analyzeAudio, analyzeFrameBuffer, decodeFrameRgb, extractFrameJpeg, ffprobeJson, parseRational, sha256File } from './media.mjs';
import { evaluateSubtitleCoverage } from './subtitle-coverage.mjs';

const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const r3 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 1000) / 1000);
const r4 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10000) / 10000);

export function runPostRenderGate(options = {}) {
  const t0 = performance.now();
  const nowFn = options.now ?? (() => new Date());
  const { policy, meta } = resolveQaPolicyContext(options.policy, options.policyMeta);
  const pr = policy.post_render;
  const verdicts = policy.verdicts;
  const stageMap = pr.return_stage_by_code;
  const timeoutMs = pr.ffmpeg_timeout_ms ?? 60000;

  const videoPath = options.video_path;
  if (typeof videoPath !== 'string' || videoPath.length === 0) throw new TypeError('QA post-render gate: video_path is required');
  if (!existsSync(videoPath)) {
    const err = new Error(`QA post-render gate: rendered video not found: ${videoPath}`);
    err.code = 'QA_MEDIA_NOT_FOUND';
    throw err;
  }
  const plan = options.plan && typeof options.plan === 'object' ? options.plan : {};
  const deliverableId = typeof plan.deliverable_id === 'string' && plan.deliverable_id.length > 0 ? plan.deliverable_id : 'unknown';
  const videoLabel = options.video_label ?? basename(videoPath);
  const framesDir = options.framesDir ?? join(dirname(videoPath), 'qa-frames');
  const framesLabel = options.framesLabel ?? basename(framesDir);
  mkdirSync(framesDir, { recursive: true });

  const violations = [];
  const warnings = [];
  const checks = [];
  const mk = (code, message, extra = {}) => ({ code, message, return_stage: stageMap[code] ?? 'compose', ...extra });

  // Expected render target: plan.render_target overrides policy fallback.
  const fallback = pr.video.fallback_target;
  const rt = plan.render_target && typeof plan.render_target === 'object' ? plan.render_target : {};
  const target = {
    width: rt.width ?? fallback.width,
    height: rt.height ?? fallback.height,
    fps: rt.fps ?? fallback.fps,
    duration_s: rt.duration_s ?? fallback.duration_s,
  };
  const planShots = Array.isArray(plan.shots) ? plan.shots : [];
  const sumShots = planShots.reduce((acc, s) => acc + (typeof s?.duration_s === 'number' && Number.isFinite(s.duration_s) && s.duration_s > 0 ? s.duration_s : 0), 0);
  const expectedDuration = sumShots > 0 ? r3(sumShots) : target.duration_s;

  const videoInfo = {
    path: videoLabel,
    sha256: sha256File(videoPath),
    bytes: statSync(videoPath).size,
    duration_s: null,
    width: null,
    height: null,
    fps: null,
    fps_raw: null,
    codec: null,
    audio_codec: null,
    sample_rate_hz: null,
    channels: null,
    audio_duration_s: null,
    container: null,
  };
  const framesInfo = { sample_count: pr.frames.sample_count, extracted: 0, black: 0, corrupt: 0, frames_dir: framesLabel, timestamps_s: [], items: [] };
  let audioInfo = null;
  let subtitlesInfo = null;

  let probe = null;
  try {
    probe = ffprobeJson(videoPath, { timeoutMs });
  } catch (error) {
    violations.push(mk('FFPROBE_FAILED', `ffprobe could not read the rendered video: ${String(error.message).slice(0, 500)}`));
  }

  if (probe) {
    const streams = Array.isArray(probe.streams) ? probe.streams : [];
    const v = streams.find((s) => s.codec_type === 'video') ?? null;
    const a = streams.find((s) => s.codec_type === 'audio') ?? null;
    const durationS = Number(probe.format?.duration) || Number(v?.duration) || 0;
    videoInfo.duration_s = r3(durationS);
    videoInfo.codec = v?.codec_name ?? null;
    videoInfo.audio_codec = a?.codec_name ?? null;
    videoInfo.container = probe.format?.format_name ?? null;
    const toleranceDur = pr.video.duration_tolerance_s;
    const toleranceFps = pr.video.fps_tolerance;

    // ---- video stream / spec ------------------------------------------------
    if (!v) {
      violations.push(mk('VIDEO_STREAM_MISSING', 'rendered file has no video stream'));
      checks.push({ id: 'video_stream', status: 'FAIL', note: 'no video stream' });
    } else {
      checks.push({ id: 'video_stream', status: 'PASS', note: `codec=${v.codec_name ?? 'unknown'}` });
      const width = Number(v.width);
      const height = Number(v.height);
      const fpsRaw = v.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v.r_frame_rate;
      const fps = parseRational(fpsRaw);
      videoInfo.width = width || null;
      videoInfo.height = height || null;
      videoInfo.fps = fps == null ? null : r3(fps);
      videoInfo.fps_raw = fpsRaw ?? null;

      const allowedRes = Array.isArray(pr.video.allowed_resolutions) ? pr.video.allowed_resolutions : [];
      const resAllowed = allowedRes.some((r) => r.width === width && r.height === height);
      const resMatchesTarget = width === target.width && height === target.height;
      if (!resAllowed || !resMatchesTarget) {
        violations.push(mk('VIDEO_RESOLUTION_MISMATCH', `rendered resolution ${width}x${height} does not match expected ${target.width}x${target.height}`, {
          measured: { width, height },
          limit: { width: target.width, height: target.height, allowed_resolutions: allowedRes },
        }));
        checks.push({ id: 'resolution', status: 'FAIL', note: `${width}x${height} != ${target.width}x${target.height}` });
      } else {
        checks.push({ id: 'resolution', status: 'PASS', note: `${width}x${height}` });
      }

      const allowedFps = Array.isArray(pr.video.allowed_fps) ? pr.video.allowed_fps : [];
      const fpsAllowed = fps != null && allowedFps.some((f) => Math.abs(fps - f) <= toleranceFps);
      const fpsMatchesTarget = fps != null && Math.abs(fps - target.fps) <= toleranceFps;
      if (!fpsAllowed || !fpsMatchesTarget) {
        violations.push(mk('VIDEO_FPS_MISMATCH', `rendered fps ${videoInfo.fps ?? '(unreadable)'} does not match expected ${target.fps} (tolerance ${toleranceFps})`, {
          measured: { fps: videoInfo.fps, fps_raw: fpsRaw ?? null },
          limit: { fps: target.fps, allowed_fps: allowedFps, tolerance: toleranceFps },
        }));
        checks.push({ id: 'fps', status: 'FAIL', note: `${videoInfo.fps} != ${target.fps}` });
      } else {
        checks.push({ id: 'fps', status: 'PASS', note: `fps=${videoInfo.fps}` });
      }

      if (!durationS || Math.abs(durationS - expectedDuration) > toleranceDur) {
        violations.push(mk('VIDEO_DURATION_MISMATCH', `rendered duration ${r3(durationS)}s does not match expected ${expectedDuration}s (tolerance ${toleranceDur}s)`, {
          measured: { duration_s: r3(durationS) },
          limit: { expected_duration_s: expectedDuration, tolerance_s: toleranceDur },
        }));
        checks.push({ id: 'duration', status: 'FAIL', note: `${r3(durationS)}s != ${expectedDuration}s` });
      } else {
        checks.push({ id: 'duration', status: 'PASS', note: `${r3(durationS)}s` });
      }

      // ---- frame extraction + analysis -------------------------------------
      const frameCfg = pr.frames;
      const n = frameCfg.sample_count;
      if (durationS > 0) {
        const timestamps = [];
        for (let i = 0; i < n; i += 1) timestamps.push(r3(((i + 0.5) / n) * durationS));
        framesInfo.timestamps_s = timestamps;
        for (let i = 0; i < n; i += 1) {
          const index = i + 1;
          const t = timestamps[i];
          const file = `frame-${String(index).padStart(2, '0')}.jpg`;
          const outPath = join(framesDir, file);
          try {
            const extracted = extractFrameJpeg({ videoPath, timeS: t, outPath, quality: frameCfg.jpeg_quality, timeoutMs });
            const raw = decodeFrameRgb(outPath, { width, height, timeoutMs });
            const metrics = analyzeFrameBuffer(raw, { width, height, thresholds: frameCfg });
            framesInfo.items.push({
              index,
              timestamp_s: t,
              file: `${framesLabel}/${file}`,
              ...metrics,
              bytes: extracted.bytes,
              sha256: extracted.sha256,
            });
          } catch (error) {
            violations.push(mk('FRAME_EXTRACTION_FAILED', `could not extract/analyze frame #${index} at ${t}s: ${String(error.message).slice(0, 400)}`, {
              frame_index: index,
              timestamp_s: t,
            }));
            framesInfo.items.push({ index, timestamp_s: t, file: `${framesLabel}/${file}`, verdict: 'error', error: String(error.code ?? error.name ?? 'ERROR') });
          }
        }
      } else {
        violations.push(mk('FRAME_EXTRACTION_FAILED', 'rendered duration is zero; no frames can be sampled'));
      }
      const extractedCount = framesInfo.items.filter((f) => f.verdict === 'ok' || f.verdict === 'black' || f.verdict === 'corrupt').length;
      const blackFrames = framesInfo.items.filter((f) => f.verdict === 'black');
      const corruptFrames = framesInfo.items.filter((f) => f.verdict === 'corrupt');
      framesInfo.extracted = extractedCount;
      framesInfo.black = blackFrames.length;
      framesInfo.corrupt = corruptFrames.length;
      checks.push({ id: 'frames_extracted', status: extractedCount === n ? 'PASS' : 'FAIL', note: `${extractedCount}/${n} frames analyzed` });
      if (blackFrames.length > frameCfg.max_black_frames) {
        violations.push(mk('BLACK_FRAME', `${blackFrames.length} of ${n} sampled frames are black (max allowed ${frameCfg.max_black_frames})`, {
          measured: { black_frames: blackFrames.length, frame_indices: blackFrames.map((f) => f.index), timestamps_s: blackFrames.map((f) => f.timestamp_s) },
          limit: { max_black_frames: frameCfg.max_black_frames, black_luma_max: frameCfg.black_luma_max },
        }));
        checks.push({ id: 'frames_black', status: 'FAIL', note: `${blackFrames.length} black frame(s)` });
      } else {
        checks.push({ id: 'frames_black', status: 'PASS', note: `${blackFrames.length} black frame(s)` });
      }
      if (corruptFrames.length > frameCfg.max_corrupt_frames) {
        violations.push(mk('FRAME_CORRUPT', `${corruptFrames.length} of ${n} sampled frames look blank/corrupt (max allowed ${frameCfg.max_corrupt_frames})`, {
          measured: { corrupt_frames: corruptFrames.length, frame_indices: corruptFrames.map((f) => f.index), timestamps_s: corruptFrames.map((f) => f.timestamp_s) },
          limit: {
            max_corrupt_frames: frameCfg.max_corrupt_frames,
            corrupt_luma_std_min: frameCfg.corrupt_luma_std_min,
            corrupt_edge_energy_min: frameCfg.corrupt_edge_energy_min,
            corrupt_color_buckets_min: frameCfg.corrupt_color_buckets_min,
          },
        }));
        checks.push({ id: 'frames_corrupt', status: 'FAIL', note: `${corruptFrames.length} corrupt frame(s)` });
      } else {
        checks.push({ id: 'frames_corrupt', status: 'PASS', note: `${corruptFrames.length} corrupt frame(s)` });
      }
    }

    // ---- audio --------------------------------------------------------------
    let voiceIntervals = [];
    if (!a) {
      violations.push(mk('AUDIO_STREAM_MISSING', 'rendered file has no audio stream'));
      checks.push({ id: 'audio_stream', status: 'FAIL', note: 'no audio stream' });
    } else {
      const sampleRate = Number(a.sample_rate) || 0;
      const channels = a.channels ?? null;
      const audioDuration = Number(a.duration);
      const effectiveAudioDuration = Number.isFinite(audioDuration) && audioDuration > 0 ? audioDuration : durationS;
      videoInfo.sample_rate_hz = sampleRate || null;
      videoInfo.channels = channels;
      videoInfo.audio_duration_s = r3(effectiveAudioDuration);
      checks.push({ id: 'audio_stream', status: 'PASS', note: `codec=${a.codec_name ?? 'unknown'} ${sampleRate}Hz ${channels ?? '?'}ch` });
      try {
        const measured = analyzeAudio(videoPath, { durationS, policy, timeoutMs });
        voiceIntervals = measured.voiced_intervals;
        audioInfo = {
          ...measured,
          codec: a.codec_name ?? null,
          sample_rate_hz: sampleRate,
          channels,
          audio_duration_s: r3(effectiveAudioDuration),
          duration_ratio: durationS > 0 ? r4(effectiveAudioDuration / durationS) : 0,
        };

        // sample rate
        if (sampleRate < pr.audio.sample_rate_min) {
          violations.push(mk('AUDIO_SAMPLE_RATE_LOW', `audio sample rate ${sampleRate}Hz is below ${pr.audio.sample_rate_min}Hz`, {
            measured: { sample_rate_hz: sampleRate },
            limit: { sample_rate_min: pr.audio.sample_rate_min },
          }));
          checks.push({ id: 'audio_sample_rate', status: 'FAIL', note: `${sampleRate}Hz` });
        } else {
          checks.push({ id: 'audio_sample_rate', status: 'PASS', note: `${sampleRate}Hz` });
        }

        // audio vs video duration
        const ratio = durationS > 0 ? effectiveAudioDuration / durationS : 0;
        if (ratio < pr.audio.min_duration_ratio) {
          violations.push(mk('AUDIO_DURATION_SHORT', `audio lasts ${r3(effectiveAudioDuration)}s (${r4(ratio)} of video); minimum ratio is ${pr.audio.min_duration_ratio}`, {
            measured: { audio_duration_s: r3(effectiveAudioDuration), duration_ratio: r4(ratio) },
            limit: { min_duration_ratio: pr.audio.min_duration_ratio },
          }));
          checks.push({ id: 'audio_duration', status: 'FAIL', note: `${r4(ratio)} of video` });
        } else {
          checks.push({ id: 'audio_duration', status: 'PASS', note: `${r4(ratio)} of video` });
        }

        // silence / voiced ratio
        const meanDb = measured.mean_volume_dbfs;
        if (meanDb == null || meanDb <= pr.audio.silence_mean_volume_dbfs || measured.voiced_ratio < pr.audio.min_voiced_ratio) {
          if (meanDb != null && meanDb <= pr.audio.silence_mean_volume_dbfs) {
            violations.push(mk('AUDIO_SILENT', `audio is silent: mean_volume ${meanDb} dBFS <= ${pr.audio.silence_mean_volume_dbfs} dBFS`, {
              measured: { mean_volume_dbfs: meanDb, max_volume_dbfs: measured.max_volume_dbfs, voiced_ratio: measured.voiced_ratio },
              limit: { silence_mean_volume_dbfs: pr.audio.silence_mean_volume_dbfs, min_voiced_ratio: pr.audio.min_voiced_ratio },
            }));
          } else {
            violations.push(mk('AUDIO_MOSTLY_SILENT', `only ${measured.voiced_ratio} of audio is non-silent (below ${pr.audio.min_voiced_ratio}); mean_volume ${meanDb} dBFS`, {
              measured: { mean_volume_dbfs: meanDb, voiced_ratio: measured.voiced_ratio, voiced_total_s: measured.voiced_total_s },
              limit: { min_voiced_ratio: pr.audio.min_voiced_ratio, silence_mean_volume_dbfs: pr.audio.silence_mean_volume_dbfs, silence_noise_db: pr.audio.silence_noise_db, silence_min_duration_s: pr.audio.silence_min_duration_s },
            }));
          }
          checks.push({ id: 'audio_silence', status: 'FAIL', note: `mean ${meanDb ?? 'unreadable'} dBFS, voiced_ratio=${measured.voiced_ratio}` });
        } else {
          checks.push({ id: 'audio_silence', status: 'PASS', note: `mean ${meanDb} dBFS, voiced_ratio=${measured.voiced_ratio}` });
        }

        // loudness (integrated LUFS) with target band + conditional tolerance
        const lp = pr.audio.loudness;
        const I = measured.integrated_lufs;
        if (I == null) {
          violations.push(mk('AUDIO_LOUDNESS_UNREADABLE', 'ebur128 did not report an integrated loudness value', { measured: { integrated_lufs: null } }));
          checks.push({ id: 'audio_loudness', status: 'FAIL', note: 'integrated loudness unreadable' });
        } else if (I < lp.target_min_lufs - lp.conditional_tolerance_lu || I > lp.target_max_lufs + lp.conditional_tolerance_lu) {
          violations.push(mk('AUDIO_LOUDNESS_OUT_OF_RANGE', `integrated loudness ${I} LUFS is outside [${lp.target_min_lufs}, ${lp.target_max_lufs}] LUFS by more than ${lp.conditional_tolerance_lu} LU`, {
            measured: { integrated_lufs: I, mean_volume_dbfs: meanDb },
            limit: { target_min_lufs: lp.target_min_lufs, target_max_lufs: lp.target_max_lufs, conditional_tolerance_lu: lp.conditional_tolerance_lu },
          }));
          checks.push({ id: 'audio_loudness', status: 'FAIL', note: `${I} LUFS` });
        } else if (I < lp.target_min_lufs || I > lp.target_max_lufs) {
          const low = I < lp.target_min_lufs;
          warnings.push({
            code: low ? 'LOUDNESS_BELOW_TARGET_RANGE' : 'LOUDNESS_ABOVE_TARGET_RANGE',
            message: `integrated loudness ${I} LUFS is ${low ? 'below' : 'above'} target [${lp.target_min_lufs}, ${lp.target_max_lufs}] LUFS but within the conditional tolerance (${lp.conditional_tolerance_lu} LU)`,
            measured: { integrated_lufs: I },
            limit: { target_min_lufs: lp.target_min_lufs, target_max_lufs: lp.target_max_lufs, conditional_tolerance_lu: lp.conditional_tolerance_lu },
          });
          checks.push({ id: 'audio_loudness', status: 'WARN', note: `${I} LUFS` });
        } else {
          checks.push({ id: 'audio_loudness', status: 'PASS', note: `${I} LUFS` });
        }

        // true peak
        const P = measured.true_peak_dbfs;
        if (P != null) {
          if (P > lp.true_peak_conditional_max_dbfs) {
            violations.push(mk('AUDIO_CLIPPING', `true peak ${P} dBFS exceeds hard ceiling ${lp.true_peak_conditional_max_dbfs} dBFS`, {
              measured: { true_peak_dbfs: P },
              limit: { true_peak_max_dbfs: lp.true_peak_max_dbfs, true_peak_conditional_max_dbfs: lp.true_peak_conditional_max_dbfs },
            }));
            checks.push({ id: 'audio_peak', status: 'FAIL', note: `${P} dBFS` });
          } else if (P > lp.true_peak_max_dbfs) {
            warnings.push({
              code: 'AUDIO_PEAK_ABOVE_TARGET',
              message: `true peak ${P} dBFS is above target ${lp.true_peak_max_dbfs} dBFS but below hard ceiling ${lp.true_peak_conditional_max_dbfs} dBFS`,
              measured: { true_peak_dbfs: P },
              limit: { true_peak_max_dbfs: lp.true_peak_max_dbfs, true_peak_conditional_max_dbfs: lp.true_peak_conditional_max_dbfs },
            });
            checks.push({ id: 'audio_peak', status: 'WARN', note: `${P} dBFS` });
          } else {
            checks.push({ id: 'audio_peak', status: 'PASS', note: `${P} dBFS` });
          }
        } else {
          checks.push({ id: 'audio_peak', status: 'PASS', note: 'true peak not reported (e.g. digital silence)' });
        }
      } catch (error) {
        violations.push(mk('AUDIO_ANALYSIS_FAILED', `audio analysis failed: ${String(error.message).slice(0, 500)}`));
        checks.push({ id: 'audio_analysis', status: 'FAIL', note: String(error.code ?? error.name ?? 'ERROR') });
      }
    }

    // ---- subtitle vs voice coverage ----------------------------------------
    const cues = options.subtitles ?? plan.subtitles ?? [];
    const sub = evaluateSubtitleCoverage({ cues, voiceIntervals, durationS, policy, policyMeta: meta });
    subtitlesInfo = sub.metrics;
    violations.push(...sub.violations);
    warnings.push(...sub.warnings);
    checks.push(...sub.checks);
  }

  const conclusion = violations.length > 0 ? verdicts.fail : warnings.length > 0 ? verdicts.conditional : verdicts.pass;
  const report = {
    schema: 'armywan.qa-post-render-result.v1',
    quest: 'RQ-304',
    gate: 'post_render',
    deliverable_id: deliverableId,
    video: videoInfo,
    expected: {
      width: target.width,
      height: target.height,
      fps: target.fps,
      duration_s: expectedDuration,
      fps_tolerance: pr.video.fps_tolerance,
      duration_tolerance_s: pr.video.duration_tolerance_s,
      allowed_resolutions: pr.video.allowed_resolutions,
      allowed_fps: pr.video.allowed_fps,
    },
    frames: framesInfo,
    audio: audioInfo,
    subtitles: subtitlesInfo,
    checks,
    violations,
    warnings,
    conditions: warnings.map((w) => w.message),
    conclusion,
    policy: meta,
    checked_at: nowFn().toISOString(),
    elapsed_ms: Math.round((performance.now() - t0) * 100) / 100,
  };
  return report;
}
