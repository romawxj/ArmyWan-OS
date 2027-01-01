// ArmyWan-OS v3 director pipeline engine.
//
// A single deterministic state machine over a run directory:
//
//   run.json → research → proposal → [founder approval gate] → script →
//   scene_plan → assets → compose → qa
//
// Rules enforced here (not just documented):
//  - stages run in the fixed seven-stage order; skipping a stage raises
//    SKIP_REJECTED, re-running a completed stage raises STAGE_ALREADY_COMPLETED;
//  - the approval record must be bound to the exact proposal hash (APPROVAL_MISMATCH);
//  - a stage is only "done" once its artifact + decision log satisfy their schemas
//    and a checkpoint chaining the previous checkpoint hash has been written;
//  - an interrupted run resumes from the first missing checkpoint, and the
//    regenerated artifacts, decisions and checkpoint hashes are byte-identical;
//  - QA failure records the verdict but does not write a QA checkpoint.
//
// Every timestamp comes from the frozen run spec clock, so a clean run and a
// killed-then-resumed run of the same spec produce identical files.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import {
  APPROVAL_CLOCK_OFFSET_MS,
  APPROVAL_FILE,
  ARTIFACT_FILES,
  DECISION_FILES,
  DEFAULT_PROFILE,
  RUN_FILE,
  RUN_REPORT_FILE,
  STAGES,
  STAGE_INDEX,
  checkpointFile,
} from './constants.mjs';
import { DirectorError, DirectorKilledError, ERROR_CODES } from './errors.mjs';
import { assertValid, validate } from './schemas.mjs';
import {
  loadPipelineRegistry,
  loadToolRegistry,
  registryFingerprint,
} from './tools.mjs';
import { validateSpec, runPreflight } from './preflight.mjs';
import { getPipeline, selectPipeline } from './pipelines.mjs';
import {
  assertStageToolAllowed,
  handlerForStage,
  stageTimestamp,
} from './handlers.mjs';
import { qaHandler } from './qa.mjs';
import { DEFAULT_SPEC } from './fixtures.mjs';
import {
  prettyJson,
  sha256Bytes,
  sha256Canonical,
} from './hashing.mjs';
import {
  buildCheckpoint,
  verifyCheckpointChain,
  writeCheckpoint,
} from './checkpoints.mjs';
import { assertDecisionLog, makeDecisionLog } from './decisions.mjs';

// ---------------------------------------------------------------------------
// paths & atomic writes
// ---------------------------------------------------------------------------

const artifactPath = (runDir, stage) => resolve(runDir, ARTIFACT_FILES[stage]);
const decisionsPath = (runDir, stage) => resolve(runDir, DECISION_FILES[stage]);
const approvalPath = (runDir) => resolve(runDir, APPROVAL_FILE);
const runPath = (runDir) => resolve(runDir, RUN_FILE);
const reportPath = (runDir) => resolve(runDir, RUN_REPORT_FILE);
const checkpointPath = (runDir, stage) => resolve(runDir, checkpointFile(stage));

function writeAtomic(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, content, 'utf8');
  renameSync(temp, path);
}

function readJsonFile(path, { code, what }) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new DirectorError(code, `${what} is missing or unreadable (${path}): ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new DirectorError(code, `${what} is not valid JSON (${path}): ${error.message}`);
  }
}

/** Assert a handler-provided relative output path stays inside the run directory. */
function assertSafeRelativePath(runDir, relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0 || isAbsolute(relPath)) {
    throw new DirectorError(ERROR_CODES.PATH_ESCAPE, `unsafe output path: ${String(relPath)}`);
  }
  const root = resolve(runDir);
  const target = resolve(root, relPath);
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) {
    throw new DirectorError(ERROR_CODES.PATH_ESCAPE, `output path escapes the run directory: ${relPath}`);
  }
  return target;
}

// ---------------------------------------------------------------------------
// run.json
// ---------------------------------------------------------------------------

/** Read and validate run.json. Throws RUN_NOT_FOUND / RUN_INVALID. */
export function readRun(runDir) {
  const path = runPath(runDir);
  if (!existsSync(path)) {
    throw new DirectorError(ERROR_CODES.RUN_NOT_FOUND, `no run.json in ${runDir}; call initRun() first`);
  }
  const run = readJsonFile(path, { code: ERROR_CODES.RUN_INVALID, what: 'run.json' });
  const result = validate('run', run);
  if (!result.valid) {
    throw new DirectorError(ERROR_CODES.RUN_INVALID, `run.json is invalid: ${result.errors[0]?.instancePath} ${result.errors[0]?.message}`, {
      errors: result.errors.map((error) => `${error.instancePath} ${error.message}`),
    });
  }
  return run;
}

/**
 * Freeze the run spec, select the pipeline, run preflight and write run.json.
 * Refuses to reuse a non-empty directory unless `fresh: true` (which clears it).
 */
export function initRun({
  runDir,
  spec: specInput = DEFAULT_SPEC,
  profile = DEFAULT_PROFILE,
  stageTools = undefined,
  pipelineRegistry = loadPipelineRegistry(),
  toolRegistry = loadToolRegistry(),
  fresh = false,
} = {}) {
  if (!runDir || typeof runDir !== 'string') {
    throw new DirectorError(ERROR_CODES.RUN_INVALID, 'initRun requires a runDir path');
  }
  const spec = validateSpec(specInput);
  const root = resolve(runDir);
  if (existsSync(root) && readdirSync(root).length > 0) {
    if (!fresh) {
      throw new DirectorError(ERROR_CODES.RUN_INVALID, `run directory is not empty: ${root}; pass fresh:true or resume the existing run`);
    }
    rmSync(root, { recursive: true, force: true });
  }
  mkdirSync(root, { recursive: true });

  const pipeline = selectPipeline(spec.pipeline_id, pipelineRegistry);
  const preflight = runPreflight({ spec, pipelineRegistry, toolRegistry, profile, stageTools });
  const run = {
    schema: 'armywan.director.run.v1',
    run_id: spec.run_id,
    pipeline_id: pipeline.id,
    pipeline_version: pipeline.version,
    spec,
    selected: {
      pipeline_id: pipeline.id,
      pipeline_status: 'available',
      registry_version: pipelineRegistry.registry_version,
      registry_sha256: registryFingerprint(pipelineRegistry),
    },
    preflight,
    created_at: preflight.checked_at,
  };
  assertValid('run', run, { code: ERROR_CODES.RUN_INVALID, message: 'assembled run record failed schema validation' });
  writeAtomic(runPath(root), prettyJson(run));
  return run;
}

// ---------------------------------------------------------------------------
// approval gate
// ---------------------------------------------------------------------------

/** Write the founder approval record for the current proposal artifact. */
export function approveProposal(runDir, { approved_by = 'founder', approval_ref = 'manual-approval', note = undefined, decided_at = undefined } = {}) {
  const run = readRun(runDir);
  const chain = verifyCheckpointChain(runDir, { runId: run.run_id, pipelineId: run.pipeline_id });
  const completed = chain.checkpoints.map((entry) => entry.stage);
  if (!completed.includes('proposal')) {
    throw new DirectorError(ERROR_CODES.APPROVAL_REQUIRED, 'cannot approve: the proposal stage has not produced a checkpoint yet');
  }
  if (completed.includes('script')) {
    throw new DirectorError(ERROR_CODES.STAGE_ALREADY_COMPLETED, 'script has already started/completed under an earlier approval; this approval would be stale');
  }
  return writeApproval(runDir, run, { approved_by, approval_ref, note, decided_at });
}

function writeApproval(runDir, run, input = {}) {
  const proposalSha = sha256Bytes(readFileSync(artifactPath(runDir, 'proposal')));
  const decidedAt = input.decided_at ?? new Date(Date.parse(run.spec.clock_start) + APPROVAL_CLOCK_OFFSET_MS).toISOString();
  const record = {
    schema: 'armywan.director.approval.v1',
    run_id: run.run_id,
    stage: 'proposal',
    decision: 'approved',
    approved_by: input.approved_by ?? 'founder',
    approval_ref: input.approval_ref ?? 'manual-approval',
    note: input.note ?? '创始人已查看提案与预估成本，批准进入脚本及后续阶段。',
    proposal_sha256: proposalSha,
    decided_at: decidedAt,
  };
  assertValid('approval', record, { code: ERROR_CODES.APPROVAL_MISMATCH, message: 'approval record failed schema validation' });
  writeAtomic(approvalPath(runDir), prettyJson(record));
  return record;
}

/**
 * Inspect the approval record against the current proposal.
 * @returns {{present: boolean, valid: boolean, record: object|null, reason: string|null}}
 */
export function inspectApproval(runDir, run = undefined) {
  const runRecord = run ?? readRun(runDir);
  const path = approvalPath(runDir);
  if (!existsSync(path)) {
    return { present: false, valid: false, record: null, reason: 'no approval record yet; founder must approve the proposal' };
  }
  let record;
  try {
    record = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { present: true, valid: false, record: null, reason: `approval record is not valid JSON: ${error.message}` };
  }
  const schema = validate('approval', record);
  const problems = [];
  if (!schema.valid) problems.push(`approval schema invalid: ${schema.errors[0]?.path} ${schema.errors[0]?.message}`);
  if (record.run_id !== runRecord.run_id) problems.push('approval run_id does not match run');
  const proposalFile = artifactPath(runDir, 'proposal');
  if (!existsSync(proposalFile)) {
    problems.push('proposal artifact is missing');
  } else {
    const proposalSha = sha256Bytes(readFileSync(proposalFile));
    if (record.proposal_sha256 !== proposalSha) {
      problems.push('approval is bound to a different proposal hash (proposal changed after approval)');
    }
  }
  if (record.decision !== 'approved') problems.push('approval decision is not "approved"');
  return {
    present: true,
    valid: problems.length === 0,
    record,
    reason: problems.length === 0 ? null : problems[0],
  };
}

/**
 * Gate before the script stage. Returns the valid approval record, throws
 * APPROVAL_MISMATCH for a stale/invalid record, or (when throwIfMissing) throws
 * APPROVAL_REQUIRED. With autoApprove/approval input a valid record is written.
 */
function ensureApproval({ runDir, run, approval = undefined, autoApprove = false, throwIfMissing = false }) {
  if (approval !== undefined) {
    return writeApproval(runDir, run, approval);
  }
  const current = inspectApproval(runDir, run);
  if (current.valid) return current.record;
  if (autoApprove) {
    return writeApproval(runDir, run, { approved_by: 'founder-local-drill', approval_ref: 'drill-auto-approval' });
  }
  if (current.present) {
    throw new DirectorError(ERROR_CODES.APPROVAL_MISMATCH, `approval rejected: ${current.reason}`, {
      reason: current.reason,
      approval: current.record,
    });
  }
  if (throwIfMissing) {
    throw new DirectorError(
      ERROR_CODES.APPROVAL_REQUIRED,
      'approval required: the proposal is ready but the founder has not approved it yet (call approveProposal() or pass --auto-approve)',
      { run_id: run.run_id, approval_file: APPROVAL_FILE },
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

/** Read-only status of a run directory. Verifies the checkpoint chain. */
export function getStatus(runDir) {
  const run = readRun(runDir);
  const chain = verifyCheckpointChain(runDir, { runId: run.run_id, pipelineId: run.pipeline_id });
  const completed = chain.checkpoints.map((entry) => entry.stage);
  const nextStage = STAGES[completed.length] ?? null;
  const approval = inspectApproval(runDir, run);
  let status;
  if (completed.length === STAGES.length) status = 'complete';
  else if (nextStage === 'script' && !approval.valid) status = 'awaiting_approval';
  else status = 'ready';
  return {
    run_id: run.run_id,
    runDir: resolve(runDir),
    status,
    completed_stages: completed,
    next_stage: nextStage,
    head: chain.head,
    approval: { present: approval.present, valid: approval.valid, reason: approval.reason },
    uncommitted_files: listUncommitted(runDir, completed.length),
  };
}

/** Uncommitted leftovers (partial artifacts, temp checkpoints) from an interrupted attempt. */
function listUncommitted(runDir, fromIndex) {
  const leftovers = [];
  for (let index = fromIndex; index < STAGES.length; index += 1) {
    const stage = STAGES[index];
    for (const candidate of [
      `${ARTIFACT_FILES[stage]}.partial.json`,
      `${ARTIFACT_FILES[stage]}`,
      `${DECISION_FILES[stage]}`,
      `${checkpointFile(stage)}.tmp`,
      checkpointFile(stage),
    ]) {
      if (existsSync(resolve(runDir, candidate))) leftovers.push(candidate);
    }
  }
  return leftovers;
}

/**
 * Remove every uncommitted (not checkpointed) artifact/checkpoint from `fromIndex`
 * onward so a resumed attempt recomputes them from the frozen checkpoint head.
 */
function cleanupUncommitted(runDir, fromIndex) {
  for (let index = fromIndex; index < STAGES.length; index += 1) {
    const stage = STAGES[index];
    for (const path of [
      artifactPath(runDir, stage),
      `${artifactPath(runDir, stage)}.partial.json`,
      decisionsPath(runDir, stage),
      checkpointPath(runDir, stage),
      `${checkpointPath(runDir, stage)}.tmp`,
    ]) {
      rmSync(path, { force: true });
    }
  }
  if (fromIndex <= STAGE_INDEX.assets) rmSync(resolve(runDir, 'assets'), { recursive: true, force: true });
  if (fromIndex <= STAGE_INDEX.compose) rmSync(resolve(runDir, 'artifacts/compose-preview.svg'), { force: true });
}

// ---------------------------------------------------------------------------
// stage execution
// ---------------------------------------------------------------------------

function readInputs(runDir, run, index) {
  const inputs = {};
  for (let i = 0; i < index; i += 1) {
    const stage = STAGES[i];
    inputs[stage] = readJsonFile(artifactPath(runDir, stage), {
      code: ERROR_CODES.SCHEMA_VALIDATION_FAILED,
      what: `${stage} artifact`,
    });
  }
  return inputs;
}

function computeFinalDigest(run, chain) {
  return sha256Canonical({
    run_id: run.run_id,
    pipeline_id: run.pipeline_id,
    pipeline_version: run.pipeline_version,
    checkpoints: chain.checkpoints.map((entry) => ({
      stage: entry.stage,
      checkpoint_hash: entry.checkpoint.checkpoint_hash,
      artifact_sha256: entry.checkpoint.artifact.sha256,
      decisions_sha256: entry.checkpoint.decisions.sha256,
    })),
  });
}

/** Write run-report.json (deterministic; never part of the hash chain). */
function writeRunReport(runDir, run) {
  const chain = verifyCheckpointChain(runDir, { runId: run.run_id, pipelineId: run.pipeline_id });
  const qa = readJsonFile(artifactPath(runDir, 'qa'), { code: ERROR_CODES.QA_GATE_FAILED, what: 'qa artifact' });
  const decisionCount = chain.checkpoints.reduce((sum, entry) => sum + entry.checkpoint.decisions.count, 0);
  const report = {
    schema: 'armywan.director.run-report.v1',
    run_id: run.run_id,
    pipeline_id: run.pipeline_id,
    pipeline_version: run.pipeline_version,
    status: 'complete',
    completed_at: stageTimestamp(run.spec, 'qa'),
    stages: chain.checkpoints.map((entry) => ({
      stage: entry.stage,
      checkpoint_hash: entry.checkpoint.checkpoint_hash,
      artifact_sha256: entry.checkpoint.artifact.sha256,
      decisions_sha256: entry.checkpoint.decisions.sha256,
      artifact_path: entry.checkpoint.artifact.path,
      decisions_path: entry.checkpoint.decisions.path,
      decision_count: entry.checkpoint.decisions.count,
    })),
    final_checkpoint_hash: chain.head,
    final_digest: computeFinalDigest(run, chain),
    decision_count: decisionCount,
    qa: {
      verdict: qa.verdict,
      checks_total: qa.checks.length,
      passed_checks: qa.checks.filter((check) => check.status === 'PASS').length,
      failed_checks: qa.failed_checks,
    },
    outputs: {
      approval: APPROVAL_FILE,
      manifest: 'artifacts/assets.json',
      preview: 'artifacts/compose-preview.svg',
      qa_report: 'artifacts/qa.json',
      report: RUN_REPORT_FILE,
    },
    note: 'Local storyboard preview only (SVG). No MP4 is exported and no RQ-304 post-render media gate is performed.',
  };
  writeAtomic(reportPath(runDir), prettyJson(report));
  return report;
}

function resultFromDisk(runDir, run, statusOverride = undefined) {
  const chain = verifyCheckpointChain(runDir, { runId: run.run_id, pipelineId: run.pipeline_id });
  const completed = chain.checkpoints.map((entry) => entry.stage);
  const complete = completed.length === STAGES.length;
  const status = statusOverride ?? (complete ? 'complete' : 'ready');
  let report = null;
  if (complete && existsSync(reportPath(runDir))) {
    report = readJsonFile(reportPath(runDir), { code: ERROR_CODES.RUN_INVALID, what: 'run-report.json' });
  }
  return {
    run_id: run.run_id,
    runDir: resolve(runDir),
    status,
    completed_stages: completed,
    next_stage: STAGES[completed.length] ?? null,
    head: chain.head,
    stages: chain.checkpoints.map((entry) => ({
      stage: entry.stage,
      checkpoint_hash: entry.checkpoint.checkpoint_hash,
      artifact_sha256: entry.checkpoint.artifact.sha256,
      decisions_sha256: entry.checkpoint.decisions.sha256,
    })),
    report,
  };
}

/**
 * Execute exactly the next stage of a run.
 *
 * @param {object} options
 * @param {string} options.runDir
 * @param {string} [options.stage] when given, it must equal the next uncompleted stage;
 *   an unknown stage → STAGE_UNKNOWN, a completed stage → STAGE_ALREADY_COMPLETED,
 *   a later stage → SKIP_REJECTED (with missing stages listed).
 * @param {object} [options.approval] explicit approval input for the script gate
 * @param {boolean} [options.autoApprove=false] write the deterministic local-drill approval
 * @param {string|null} [options.killStage=null] simulate a kill before this stage (only matches the requested stage)
 * @param {object} [options.pipelineRegistry]
 * @param {object} [options.toolRegistry]
 * @param {object} [options.knowledgeCards]
 * @param {object} [options.hypotheses]
 * @param {object} [options.scriptPlan]
 * @param {object} [options.scriptDurations]
 * @returns {object} { stage, checkpoint_hash, artifact_sha256, decisions_sha256, completed_stages, next_stage }
 */
export function runStage({
  runDir,
  stage: requestedStage = undefined,
  approval = undefined,
  autoApprove = false,
  killStage = null,
  pipelineRegistry = loadPipelineRegistry(),
  toolRegistry = loadToolRegistry(),
  knowledgeCards = undefined,
  hypotheses = undefined,
  scriptPlan = undefined,
  scriptDurations = undefined,
} = {}) {
  if (!runDir) throw new DirectorError(ERROR_CODES.RUN_INVALID, 'runStage requires runDir');
  const run = readRun(runDir);
  const chain = verifyCheckpointChain(runDir, { runId: run.run_id, pipelineId: run.pipeline_id });
  const completed = chain.checkpoints.map((entry) => entry.stage);
  const completedCount = completed.length;

  if (completedCount === STAGES.length) {
    if (requestedStage !== undefined) {
      if (!STAGES.includes(requestedStage)) {
        throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `unknown stage "${requestedStage}"; stages are ${STAGES.join(' → ')}`, {
          stage: requestedStage,
          stages: STAGES,
        });
      }
      throw new DirectorError(ERROR_CODES.STAGE_ALREADY_COMPLETED, `stage "${requestedStage}" already completed (run is complete)`, {
        stage: requestedStage,
        completed_stages: completed,
      });
    }
    return resultFromDisk(runDir, run);
  }

  const nextStage = STAGES[completedCount];
  if (requestedStage !== undefined) {
    if (!STAGES.includes(requestedStage)) {
      throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `unknown stage "${requestedStage}"; stages are ${STAGES.join(' → ')}`, {
        stage: requestedStage,
        stages: STAGES,
      });
    }
    const requestedIndex = STAGE_INDEX[requestedStage];
    if (requestedIndex < completedCount) {
      throw new DirectorError(
        ERROR_CODES.STAGE_ALREADY_COMPLETED,
        `stage "${requestedStage}" already completed at checkpoint ${requestedIndex + 1}; next stage is "${nextStage}"`,
        { stage: requestedStage, completed_stages: completed, next_stage: nextStage },
      );
    }
    if (requestedIndex > completedCount) {
      const missing = STAGES.slice(completedCount, requestedIndex);
      throw new DirectorError(
        ERROR_CODES.SKIP_REJECTED,
        `cannot run "${requestedStage}" before ${missing.join(' → ')}: stages must run in strict order (next: "${nextStage}")`,
        { requested_stage: requestedStage, next_stage: nextStage, missing_stages: missing, completed_stages: completed },
      );
    }
  }

  const stage = nextStage;
  let approvalRecord = null;
  if (stage === 'script') {
    approvalRecord = ensureApproval({ runDir, run, approval, autoApprove, throwIfMissing: true });
  }

  // Simulated hard kill: only a partial artifact and a truncated checkpoint temp
  // exist; no checkpoint is written for this stage.
  if (killStage === stage) {
    writeAtomic(
      `${artifactPath(runDir, stage)}.partial.json`,
      prettyJson({
        schema: 'armywan.director.partial-artifact.v1',
        run_id: run.run_id,
        stage,
        note: 'worker killed before this stage completed; no checkpoint was written',
        killed_at: stageTimestamp(run.spec, stage),
      }),
    );
    const tempCheckpoint = `${checkpointPath(runDir, stage)}.tmp`;
    mkdirSync(dirname(tempCheckpoint), { recursive: true });
    writeFileSync(tempCheckpoint, `{"schema":"armywan.director.checkpoint.v1","stage":"${stage}","partial":`, 'utf8');
    throw new DirectorKilledError(stage, resolve(runDir));
  }

  // Any partial state for this and later stages is discarded; earlier checkpoints stay.
  cleanupUncommitted(runDir, completedCount);

  const pipeline = getPipeline(pipelineRegistry, run.pipeline_id);
  if (!pipeline) {
    throw new DirectorError(ERROR_CODES.PIPELINE_UNKNOWN, `pipeline "${run.pipeline_id}" is no longer in the registry`);
  }
  const inputIndex = STAGE_INDEX[stage];
  const inputs = readInputs(runDir, run, inputIndex);
  const stageTools = run.preflight.stage_tools;
  const ctx = {
    spec: run.spec,
    runId: run.run_id,
    stage,
    timestamp: stageTimestamp(run.spec, stage),
    pipeline,
    pipelineRegistry,
    toolRegistry,
    stageTools,
    runDir: resolve(runDir),
    runRecord: run,
    inputs,
    ...(approvalRecord ? { approval: approvalRecord } : {}),
    ...(knowledgeCards !== undefined ? { knowledgeCards } : {}),
    ...(hypotheses !== undefined ? { hypotheses } : {}),
    ...(scriptPlan !== undefined ? { scriptPlan } : {}),
    ...(scriptDurations !== undefined ? { scriptDurations } : {}),
  };

  let result;
  if (stage === 'qa') {
    if (stageTools.qa !== 'local.qa.gate') {
      throw new DirectorError(ERROR_CODES.TOOL_POLICY_DENIED, `stage "qa" is bound to local.qa.gate but run record selected ${stageTools.qa}`);
    }
    result = qaHandler(ctx);
  } else {
    assertStageToolAllowed(stage, stageTools[stage]);
    const handler = handlerForStage(stage);
    if (typeof handler !== 'function') {
      throw new DirectorError(ERROR_CODES.HANDLER_CONTRACT_VIOLATION, `no handler for stage "${stage}"`);
    }
    result = handler(ctx);
  }

  if (result === null || typeof result !== 'object' || !result.artifact || !Array.isArray(result.decisions)) {
    throw new DirectorError(ERROR_CODES.HANDLER_CONTRACT_VIOLATION, `handler for "${stage}" must return { artifact, decisions[], files? }`);
  }
  const { artifact, decisions } = result;
  const files = Array.isArray(result.files) ? result.files : [];

  // Validate before writing anything: schema, decision log, safe output paths.
  assertValid(stage, artifact, {
    code: ERROR_CODES.SCHEMA_VALIDATION_FAILED,
    message: `${stage} artifact failed schema validation`,
  });
  const log = makeDecisionLog({ runId: run.run_id, stage, decisions });
  assertDecisionLog(log, { runId: run.run_id, stage, maxUsd: 0 });
  for (const file of files) {
    assertSafeRelativePath(runDir, file?.path);
    if (typeof file.content !== 'string') {
      throw new DirectorError(ERROR_CODES.HANDLER_CONTRACT_VIOLATION, `file output ${file.path} for "${stage}" has no string content`);
    }
  }

  // Write outputs, then the checkpoint is the single commit point.
  for (const file of files) {
    writeAtomic(assertSafeRelativePath(runDir, file.path), file.content);
  }
  const artifactText = prettyJson(artifact);
  const decisionsText = prettyJson(log);
  writeAtomic(artifactPath(runDir, stage), artifactText);
  writeAtomic(decisionsPath(runDir, stage), decisionsText);

  if (stage === 'qa' && artifact.verdict !== 'PASS') {
    // QA failure is recorded but commits no checkpoint: the run is not complete.
    throw new DirectorError(
      ERROR_CODES.QA_GATE_FAILED,
      `QA gate failed (${artifact.failed_checks.join(', ') || 'unspecified'}); rework at "${artifact.rework_to}"`,
      { failed_checks: artifact.failed_checks, rework_to: artifact.rework_to, checks: artifact.checks },
    );
  }

  const checkpoint = buildCheckpoint({
    runId: run.run_id,
    pipelineId: run.pipeline_id,
    stage,
    previousCheckpointHash: chain.head,
    completedAt: stageTimestamp(run.spec, stage),
    artifactSha256: sha256Bytes(Buffer.from(artifactText, 'utf8')),
    artifactBytes: Buffer.byteLength(artifactText, 'utf8'),
    decisionsSha256: sha256Bytes(Buffer.from(decisionsText, 'utf8')),
    decisionsCount: decisions.length,
  });
  writeCheckpoint(runDir, checkpoint);
  if (stage === 'qa') writeRunReport(runDir, run);

  return {
    stage,
    checkpoint_hash: checkpoint.checkpoint_hash,
    artifact_sha256: checkpoint.artifact.sha256,
    decisions_sha256: checkpoint.decisions.sha256,
    completed_stages: [...completed, stage],
    next_stage: STAGES[completedCount + 1] ?? null,
  };
}

/**
 * Drive the state machine from the first missing checkpoint to completion.
 *
 * With `autoApprove: false` (default) the run stops at the founder gate with
 * status "awaiting_approval" right after the proposal checkpoint; call
 * approveProposal(runDir) and call runPipeline again to continue. With
 * `autoApprove: true` the deterministic local-drill approval is written.
 *
 * @returns {object} result summary (see resultFromDisk) plus `status`.
 */
export function runPipeline({
  runDir,
  spec = undefined,
  fresh = false,
  autoApprove = false,
  approval = undefined,
  killStage = null,
  stopAfter = undefined,
  profile = DEFAULT_PROFILE,
  stageTools = undefined,
  pipelineRegistry = loadPipelineRegistry(),
  toolRegistry = loadToolRegistry(),
  knowledgeCards = undefined,
  hypotheses = undefined,
  scriptPlan = undefined,
  scriptDurations = undefined,
} = {}) {
  if (!runDir) throw new DirectorError(ERROR_CODES.RUN_INVALID, 'runPipeline requires runDir');
  const root = resolve(runDir);
  let run;
  if (!existsSync(runPath(root))) {
    run = initRun({
      runDir: root,
      spec: spec ?? DEFAULT_SPEC,
      profile,
      stageTools,
      pipelineRegistry,
      toolRegistry,
      fresh,
    });
  } else {
    run = readRun(root);
    if (spec !== undefined && sha256Canonical(spec) !== sha256Canonical(run.spec)) {
      throw new DirectorError(
        ERROR_CODES.RUN_SPEC_MISMATCH,
        'resume spec differs from the frozen run.json spec; a run cannot change topic, budget or clock on resume',
        { run_id: run.run_id, frozen: run.spec, provided: spec },
      );
    }
  }

  if (stopAfter !== undefined && !STAGES.includes(stopAfter)) {
    throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `stopAfter must be one of ${STAGES.join(', ')}`);
  }
  if (killStage !== null && killStage !== undefined && !STAGES.includes(killStage)) {
    throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `killStage must be one of ${STAGES.join(', ')}`);
  }

  for (let guard = 0; guard < STAGES.length + 2; guard += 1) {
    const chain = verifyCheckpointChain(root, { runId: run.run_id, pipelineId: run.pipeline_id });
    const completedCount = chain.checkpoints.length;
    if (completedCount === STAGES.length) break;
    const nextStage = STAGES[completedCount];

    if (nextStage === 'script' && !inspectApproval(root, run).valid) {
      if (!autoApprove && approval === undefined) {
        return resultFromDisk(root, run, 'awaiting_approval');
      }
      ensureApproval({ runDir: root, run, approval, autoApprove, throwIfMissing: false });
    } else if (nextStage === 'script' && approval !== undefined) {
      ensureApproval({ runDir: root, run, approval, autoApprove, throwIfMissing: false });
    }

    const stageResult = runStage({
      runDir: root,
      stage: nextStage,
      approval: undefined, // already ensured above
      autoApprove: false,
      killStage,
      pipelineRegistry,
      toolRegistry,
      knowledgeCards,
      hypotheses,
      scriptPlan,
      scriptDurations,
    });
    if (stopAfter !== undefined && nextStage === stopAfter) {
      return resultFromDisk(root, run, 'stopped');
    }
    if (stageResult.next_stage === null) break;
  }

  const finalStatus = getStatus(root);
  const result = resultFromDisk(root, run, finalStatus.status === 'complete' ? 'complete' : finalStatus.status);
  if (result.status === 'awaiting_approval') {
    result.approval = { present: finalStatus.approval.present, valid: finalStatus.approval.valid, reason: finalStatus.approval.reason };
  }
  return result;
}

/** Convenience: run from scratch with auto approval (used by the drill CLIs). */
export function runFresh(options = {}) {
  return runPipeline({ ...options, fresh: true, autoApprove: options.autoApprove ?? true });
}

/** Resume an interrupted run from the first missing checkpoint. */
export function resumeRun(options = {}) {
  return runPipeline({ ...options });
}

/**
 * Fully verify a completed run from disk: 7-checkpoint chain, all artifact
 * schemas, QA PASS with no failed checks, report digest, approval binding,
 * asset/preview hashes and decision logs.
 *
 * @returns {{ok: boolean, problems: string[], run_id: string, head: string|null, final_digest: string|null, qa_verdict: string|null, checkpoints: Array}}
 */
export function verifyRunChain(runDir) {
  const run = readRun(runDir);
  const problems = [];
  let chain;
  try {
    chain = verifyCheckpointChain(runDir, { runId: run.run_id, pipelineId: run.pipeline_id });
  } catch (error) {
    return { ok: false, problems: [error.message], run_id: run.run_id, head: null, final_digest: null, qa_verdict: null, checkpoints: [] };
  }
  let qaVerdict = null;
  try {
    const completed = chain.checkpoints.map((entry) => entry.stage);
    const shapeOk = completed.length === STAGES.length && completed.every((stage, index) => stage === STAGES[index]);
    if (!shapeOk) problems.push(`expected all 7 checkpoints in order, found [${completed.join(', ')}]`);
    for (const entry of chain.checkpoints) {
      const artifact = readJsonFile(artifactPath(runDir, entry.stage), { code: ERROR_CODES.SCHEMA_VALIDATION_FAILED, what: `${entry.stage} artifact` });
      const schema = validate(entry.stage, artifact);
      if (!schema.valid) problems.push(`${entry.stage}: ${schema.errors[0]?.instancePath} ${schema.errors[0]?.message}`);
      const log = readJsonFile(decisionsPath(runDir, entry.stage), { code: ERROR_CODES.DECISION_LOG_INVALID, what: `${entry.stage} decision log` });
      const logCheck = validate('decision_log', log);
      if (!logCheck.valid) problems.push(`${entry.stage} decision log: ${logCheck.errors[0]?.message}`);
    }
    if (shapeOk) {
      const qa = JSON.parse(readFileSync(artifactPath(runDir, 'qa'), 'utf8'));
      qaVerdict = qa.verdict;
      if (qa.verdict !== 'PASS') problems.push(`qa verdict is ${qa.verdict}`);
      if (qa.failed_checks.length !== 0) problems.push(`qa failed_checks: ${qa.failed_checks.join(', ')}`);
      for (const check of qa.checks) if (check.status !== 'PASS') problems.push(`qa check ${check.id} is ${check.status}`);
      const approval = inspectApproval(runDir, run);
      if (!approval.valid) problems.push(`approval invalid: ${approval.reason}`);
      const report = readJsonFile(reportPath(runDir), { code: ERROR_CODES.RUN_INVALID, what: 'run-report.json' });
      const digest = computeFinalDigest(run, chain);
      if (report.final_digest !== digest) problems.push('run-report final_digest does not match the checkpoint chain');
      if (report.final_checkpoint_hash !== chain.head) problems.push('run-report final_checkpoint_hash does not match the chain head');
      // Recompute content-addressed files one more time: preview + assets.
      const compose = JSON.parse(readFileSync(artifactPath(runDir, 'compose'), 'utf8'));
      const previewFile = resolve(runDir, compose.preview.path);
      if (!existsSync(previewFile)) problems.push('compose preview missing');
      else if (sha256Bytes(readFileSync(previewFile)) !== compose.preview.sha256) problems.push('compose preview sha256 mismatch');
      const manifest = JSON.parse(readFileSync(artifactPath(runDir, 'assets'), 'utf8'));
      for (const asset of manifest.assets) {
        const file = resolve(runDir, asset.path);
        if (!existsSync(file)) problems.push(`asset missing: ${asset.path}`);
        else if (sha256Bytes(readFileSync(file)) !== asset.sha256) problems.push(`asset sha256 mismatch: ${asset.path}`);
      }
    }
  } catch (error) {
    problems.push(`verification aborted: ${error.message}`);
  }
  return {
    ok: problems.length === 0,
    problems,
    run_id: run.run_id,
    head: chain.head,
    final_digest: computeFinalDigest(run, chain),
    qa_verdict: qaVerdict,
    checkpoints: chain.checkpoints.map((entry) => ({
      stage: entry.stage,
      checkpoint_hash: entry.checkpoint.checkpoint_hash,
      artifact_sha256: entry.checkpoint.artifact.sha256,
      decisions_sha256: entry.checkpoint.decisions.sha256,
    })),
  };
}
