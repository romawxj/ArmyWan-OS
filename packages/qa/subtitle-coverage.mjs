// RQ-304 subtitle-voice coverage. Compares subtitle cue intervals against the
// voiced (non-silent) spans measured from the rendered audio, and validates
// the subtitle cue list itself against policy thresholds.
import { resolveQaPolicyContext } from './policy.mjs';

const r4 = (v) => Math.round(v * 10000) / 10000;
const r3 = (v) => Math.round(v * 1000) / 1000;

export function mergeIntervals(intervals) {
  const list = intervals
    .map(([s, e]) => [Number(s), Number(e)])
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [s, e] of list) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

export function intersectDuration(a, b) {
  const A = mergeIntervals(a);
  const B = mergeIntervals(b);
  let i = 0;
  let j = 0;
  let total = 0;
  while (i < A.length && j < B.length) {
    const start = Math.max(A[i][0], B[j][0]);
    const end = Math.min(A[i][1], B[j][1]);
    if (end > start) total += end - start;
    if (A[i][1] < B[j][1]) i += 1;
    else j += 1;
  }
  return total;
}

// policy defaults to policies/qa-policy.yaml via resolveQaPolicyContext.
export function evaluateSubtitleCoverage({ cues, voiceIntervals, durationS, policy, policyMeta } = {}) {
  const ctx = resolveQaPolicyContext(policy, policyMeta);
  const p = ctx.policy;
  const sc = p.post_render.subtitles;
  const stageMap = p.post_render.return_stage_by_code;
  const duration = typeof durationS === 'number' && Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
  const list = Array.isArray(cues) ? cues : null;
  const violations = [];
  const warnings = [];
  const cueViolationsBefore = violations.length;

  const mk = (code, message, extra = {}) => ({ code, message, return_stage: stageMap[code] ?? 'compose', ...extra });

  if (!list || list.length < sc.min_cues) {
    violations.push(mk('SUBTITLE_MISSING', `expected at least ${sc.min_cues} subtitle cue(s), found ${list ? list.length : 0}`, {
      measured: { cue_count: list ? list.length : 0 },
      limit: { min_cues: sc.min_cues },
    }));
  }

  const cueIntervals = [];
  let validCues = 0;
  const entries = list ?? [];
  for (let i = 0; i < entries.length; i += 1) {
    const cue = entries[i];
    const id = cue && typeof cue.cue_id === 'string' ? cue.cue_id : null;
    const ref = id ?? `#${i + 1}`;
    const start = cue ? cue.start_s : undefined;
    const end = cue ? cue.end_s : undefined;
    const validTimes = typeof start === 'number' && Number.isFinite(start) && typeof end === 'number' && Number.isFinite(end) && end > start;
    if (!validTimes) {
      violations.push(mk('SUBTITLE_CUE_INVALID', `subtitle cue ${ref} needs finite numbers with end_s > start_s`, {
        cue_index: i,
        ...(id ? { cue_id: id } : {}),
        measured: { start_s: typeof start === 'number' ? start : null, end_s: typeof end === 'number' ? end : null },
      }));
      continue;
    }
    if (cue.text !== undefined && (typeof cue.text !== 'string' || cue.text.trim().length === 0)) {
      violations.push(mk('SUBTITLE_TEXT_EMPTY', `subtitle cue ${ref} has empty text`, { cue_index: i, ...(id ? { cue_id: id } : {}) }));
    }
    if (end - start > sc.max_cue_duration_s) {
      violations.push(mk('SUBTITLE_CUE_TOO_LONG', `subtitle cue ${ref} lasts ${r3(end - start)}s, above max_cue_duration_s=${sc.max_cue_duration_s}`, {
        cue_index: i,
        ...(id ? { cue_id: id } : {}),
        measured: { duration_s: r3(end - start) },
        limit: { max_cue_duration_s: sc.max_cue_duration_s },
      }));
    }
    if (start < -sc.out_of_range_tolerance_s || end > duration + sc.out_of_range_tolerance_s) {
      violations.push(mk('SUBTITLE_OUT_OF_RANGE', `subtitle cue ${ref} [${start}, ${end}] falls outside the rendered duration ${r3(duration)}s`, {
        cue_index: i,
        ...(id ? { cue_id: id } : {}),
        measured: { start_s: start, end_s: end, duration_s: r3(duration) },
        limit: { tolerance_s: sc.out_of_range_tolerance_s },
      }));
    }
    validCues += 1;
    const s = Math.max(0, start);
    const e = Math.min(duration > 0 ? duration : end, end);
    if (e > s) cueIntervals.push([s, e]);
  }

  const cueStatus = violations.length === cueViolationsBefore ? 'PASS' : 'FAIL';

  const mergedCues = mergeIntervals(cueIntervals);
  const mergedVoice = mergeIntervals(Array.isArray(voiceIntervals) ? voiceIntervals : []);
  const voiceTotal = mergedVoice.reduce((acc, [s, e]) => acc + (e - s), 0);
  const subtitleTotal = mergedCues.reduce((acc, [s, e]) => acc + (e - s), 0);
  const covered = intersectDuration(mergedCues, mergedVoice);
  const voiceCoverage = voiceTotal > 0 ? covered / voiceTotal : 0;
  const subtitleCoverage = subtitleTotal > 0 ? covered / subtitleTotal : 0;

  let voiceStatus = 'PASS';
  if (voiceTotal > 0 && voiceCoverage < sc.hard_voice_coverage_min) {
    voiceStatus = 'FAIL';
    violations.push(mk('SUBTITLE_VOICE_COVERAGE_LOW', `subtitles cover ${r4(voiceCoverage)} of voiced audio; hard minimum is ${sc.hard_voice_coverage_min}`, {
      measured: { voice_coverage: r4(voiceCoverage), covered_s: r3(covered), voice_total_s: r3(voiceTotal) },
      limit: { target_voice_coverage_min: sc.target_voice_coverage_min, hard_voice_coverage_min: sc.hard_voice_coverage_min },
    }));
  } else if (voiceTotal > 0 && voiceCoverage < sc.target_voice_coverage_min) {
    voiceStatus = 'WARN';
    warnings.push({
      code: 'SUBTITLE_VOICE_COVERAGE_BELOW_TARGET',
      message: `subtitles cover ${r4(voiceCoverage)} of voiced audio, below target ${sc.target_voice_coverage_min} but above hard minimum ${sc.hard_voice_coverage_min}`,
      measured: { voice_coverage: r4(voiceCoverage), covered_s: r3(covered), voice_total_s: r3(voiceTotal) },
      limit: { target_voice_coverage_min: sc.target_voice_coverage_min, hard_voice_coverage_min: sc.hard_voice_coverage_min },
    });
  }

  let subtitleStatus = 'PASS';
  if (subtitleTotal > 0 && subtitleCoverage < sc.hard_subtitle_coverage_min) {
    subtitleStatus = 'FAIL';
    violations.push(mk('SUBTITLE_NOT_VOICED', `only ${r4(subtitleCoverage)} of subtitle time overlaps voiced audio; hard minimum is ${sc.hard_subtitle_coverage_min}`, {
      measured: { subtitle_coverage: r4(subtitleCoverage), covered_s: r3(covered), subtitle_total_s: r3(subtitleTotal) },
      limit: { target_subtitle_coverage_min: sc.target_subtitle_coverage_min, hard_subtitle_coverage_min: sc.hard_subtitle_coverage_min },
    }));
  } else if (subtitleTotal > 0 && subtitleCoverage < sc.target_subtitle_coverage_min) {
    subtitleStatus = 'WARN';
    warnings.push({
      code: 'SUBTITLE_SUBTITLE_COVERAGE_BELOW_TARGET',
      message: `only ${r4(subtitleCoverage)} of subtitle time overlaps voiced audio, below target ${sc.target_subtitle_coverage_min}`,
      measured: { subtitle_coverage: r4(subtitleCoverage), covered_s: r3(covered), subtitle_total_s: r3(subtitleTotal) },
      limit: { target_subtitle_coverage_min: sc.target_subtitle_coverage_min, hard_subtitle_coverage_min: sc.hard_subtitle_coverage_min },
    });
  }

  return {
    metrics: {
      cue_count: entries.length,
      valid_cue_count: validCues,
      voice_total_s: r3(voiceTotal),
      subtitle_total_s: r3(subtitleTotal),
      covered_s: r3(covered),
      voice_coverage: r4(voiceCoverage),
      subtitle_coverage: r4(subtitleCoverage),
      thresholds: {
        target_voice_coverage_min: sc.target_voice_coverage_min,
        hard_voice_coverage_min: sc.hard_voice_coverage_min,
        target_subtitle_coverage_min: sc.target_subtitle_coverage_min,
        hard_subtitle_coverage_min: sc.hard_subtitle_coverage_min,
      },
    },
    violations,
    warnings,
    checks: [
      { id: 'subtitle_cues', status: cueStatus, note: `${entries.length} cue(s), ${validCues} with valid timing` },
      { id: 'subtitle_voice_coverage', status: voiceStatus, note: `voice_coverage=${r4(voiceCoverage)}` },
      { id: 'subtitle_subtitle_coverage', status: subtitleStatus, note: `subtitle_coverage=${r4(subtitleCoverage)}` },
    ],
  };
}
