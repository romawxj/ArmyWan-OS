// Public API of the ArmyWan-OS v3 director pipeline (RQ-303).
//
// Quick start:
//   import { runPipeline, approveProposal, verifyRunChain } from './packages/director/index.mjs';
//   let result = runPipeline({ runDir, fresh: true });          // stops at the founder gate
//   // → result.status === 'awaiting_approval', completed_stages = ['research','proposal']
//   approveProposal(runDir, { approved_by: 'founder', approval_ref: 'email-2027-01-01' });
//   result = runPipeline({ runDir });                            // resumes: script → qa
//   result.status === 'complete'; verifyRunChain(runDir).ok === true
//
// Or auto-approve for the local drill: runPipeline({ runDir, fresh: true, autoApprove: true }).

import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGES } from './constants.mjs';

export * from './constants.mjs';
export * from './errors.mjs';
export {
  DIRECTOR_ROOT,
  SCHEMA_DIR,
  getSchema,
  validate,
  assertValid,
  schemaKinds,
} from './schemas.mjs';
export {
  TOOL_REGISTRY_PATH,
  loadToolRegistry,
  loadPipelineRegistry,
  registryFingerprint,
  queryTools,
  getTool,
  resolveStageTools,
  toolPolicyProblems,
  estimateCost,
} from './tools.mjs';
export {
  listPipelines,
  getPipeline,
  defaultPipeline,
  selectPipeline,
  pipelineSelectionDecision,
} from './pipelines.mjs';
export { validateSpec, runPreflight } from './preflight.mjs';
export {
  indexResearch,
  auditCitations,
  assertCitations,
} from './citation.mjs';
export {
  decisionEntryProblems,
  decisionLogProblems,
  assertDecisionLog,
  makeDecisionLog,
} from './decisions.mjs';
export {
  computeCheckpointHash,
  buildCheckpoint,
  writeCheckpoint,
  readCheckpointFile,
  verifyCheckpointChain,
} from './checkpoints.mjs';
export {
  stageTimestamp,
  wrapText,
  renderCardSvg,
  renderContactSheetSvg,
  researchHandler,
  proposalHandler,
  scriptHandler,
  scenePlanHandler,
  assetsHandler,
  composeHandler,
  handlerForStage,
  assertStageToolAllowed,
  HANDLER_TOOL_BY_STAGE,
} from './handlers.mjs';
export { evaluateQa, qaHandler, QA_CHECK_IDS } from './qa.mjs';
export {
  DEFAULT_SPEC,
  LOCAL_CARDS,
  LOCAL_HYPOTHESES,
  localKnowledgeCards,
  localHypotheses,
  demoSpec,
} from './fixtures.mjs';
export {
  readRun,
  initRun,
  approveProposal,
  inspectApproval,
  getStatus,
  runStage,
  runPipeline,
  runFresh,
  resumeRun,
  verifyRunChain,
} from './engine.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** Absolute paths to the repository's director skills, schemas and tools. */
export const DIRECTOR_PACKAGE_ROOT = here;
export const REPO_ROOT = resolve(here, '..', '..');
export const DIRECTOR_SKILLS_DIR = resolve(REPO_ROOT, 'skills', 'pipelines', 'director');

/** Path to the markdown skill file for a stage, e.g. skills/pipelines/director/compose.md. */
export function stageSkillPath(stage) {
  if (!STAGES.includes(stage)) {
    throw new Error(`unknown stage "${stage}"; expected one of ${STAGES.join(', ')}`);
  }
  return resolve(DIRECTOR_SKILLS_DIR, `${stage}.md`);
}

/** True when every stage has a readable skill file on disk. */
export function directorSkillsPresent() {
  return STAGES.every((stage) => existsSync(stageSkillPath(stage)));
}
