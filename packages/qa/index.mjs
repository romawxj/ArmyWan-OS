// ArmyWan-OS v3 — RQ-304 deterministic QA gates.
// Public API (see docs/v3/rq-304.md):
//   policy:      loadQaPolicy, getDefaultQaPolicy, assertQaPolicy, resolveQaPolicyContext
//   pre-compose: runPreComposeGate, assertRenderAllowed
//   post-render: runPostRenderGate
//   subtitles:   evaluateSubtitleCoverage, mergeIntervals, intersectDuration
//   media:       ffprobeJson, extractFrameJpeg, decodeFrameRgb, analyzeFrameBuffer, analyzeAudio
//   pipeline:    runQaPipeline, writeQaReport
//   tickets/log: createQaReturnTicket, createDecisionLogEntry, appendDecisionLog, readDecisionLog
//   fixtures:    createTestClip, createAudioClip, CLIP_KINDS
export {
  REPO_ROOT,
  QA_POLICY_REL_PATH,
  REQUIRED_QA_THRESHOLDS,
  sha256Hex,
  stableStringify,
  pathValue,
  assertQaPolicy,
  loadQaPolicy,
  getDefaultQaPolicy,
  resolveQaPolicyContext,
} from './policy.mjs';
export { runPreComposeGate, assertRenderAllowed } from './pre-compose.mjs';
export { runPostRenderGate } from './post-render.mjs';
export { evaluateSubtitleCoverage, mergeIntervals, intersectDuration } from './subtitle-coverage.mjs';
export {
  QaMediaError,
  sha256File,
  ffmpegVersion,
  ffprobeVersion,
  parseRational,
  ffprobeJson,
  extractFrameJpeg,
  decodeFrameRgb,
  analyzeFrameBuffer,
  analyzeAudio,
} from './media.mjs';
export { runQaPipeline, writeQaReport } from './pipeline.mjs';
export { createQaReturnTicket, createDecisionLogEntry, appendDecisionLog, readDecisionLog } from './decision-log.mjs';
export { CLIP_KINDS, clipArgs, createTestClip, createAudioClip } from './fixture-media.mjs';
