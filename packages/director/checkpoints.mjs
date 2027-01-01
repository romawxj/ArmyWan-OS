// Checkpoint chain: after each stage, hash its artifact and decision log and link
// the record to the previous checkpoint. Any edit to an artifact, decision log or
// checkpoint breaks the chain and is reported as CHECKPOINT_TAMPERED on resume.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ARTIFACT_FILES,
  DECISION_FILES,
  GENESIS_HASH,
  STAGES,
  STAGE_INDEX,
  checkpointFile,
} from './constants.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';
import { prettyJson, sha256Canonical, sha256Bytes } from './hashing.mjs';
import { assertValid } from './schemas.mjs';

/**
 * checkpoint_hash = sha256(canonical(checkpoint without the checkpoint_hash field)).
 * The checkpoint hash therefore commits to the artifact hash, decision hash,
 * previous checkpoint hash, stage identity and completion timestamp.
 */
export function computeCheckpointHash(checkpoint) {
  const { checkpoint_hash: _ignored, ...body } = checkpoint;
  return sha256Canonical(body);
}

/** Build a checkpoint object from artifact/decision file hashes (does not write). */
export function buildCheckpoint({
  runId,
  pipelineId,
  stage,
  previousCheckpointHash = null,
  completedAt,
  artifactSha256: artifactHash,
  artifactBytes,
  decisionsSha256: decisionsHash,
  decisionsCount,
}) {
  const index = STAGE_INDEX[stage];
  if (index === undefined) {
    throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `cannot checkpoint unknown stage "${stage}"`);
  }
  const checkpoint = {
    schema: 'armywan.director.checkpoint.v1',
    run_id: runId,
    pipeline_id: pipelineId,
    stage,
    stage_index: index,
    previous_checkpoint_hash: index === 0 ? null : previousCheckpointHash,
    completed_at: completedAt,
    artifact: {
      name: stage,
      path: ARTIFACT_FILES[stage],
      sha256: artifactHash,
      bytes: artifactBytes,
    },
    decisions: {
      path: DECISION_FILES[stage],
      sha256: decisionsHash,
      count: decisionsCount,
    },
  };
  checkpoint.checkpoint_hash = computeCheckpointHash(checkpoint);
  assertValid('checkpoint', checkpoint, {
    code: ERROR_CODES.CHECKPOINT_TAMPERED,
    message: `built checkpoint for ${stage} is invalid`,
  });
  return checkpoint;
}

/** Write a checkpoint atomically. */
export function writeCheckpoint(runDir, checkpoint) {
  const target = `${runDir}/${checkpointFile(checkpoint.stage)}`.replaceAll('\\', '/');
  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.tmp`;
  writeFileSync(temp, prettyJson(checkpoint), 'utf8');
  renameSync(temp, target);
  return target;
}

export function readCheckpointFile(runDir, stage) {
  const path = `${runDir}/${checkpointFile(stage)}`.replaceAll('\\', '/');
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new DirectorError(ERROR_CODES.CHECKPOINT_TAMPERED, `checkpoint for ${stage} is not valid JSON: ${error.message}`, { stage });
  }
}

/**
 * Verify the checkpoint chain from stage 0 until the first missing checkpoint.
 * Checks, in order: stage/index identity, previous-hash linkage, checkpoint hash,
 * artifact file hash and decision-log file hash.
 *
 * @returns {{checkpoints: Array<{stage: string, index: number, checkpoint: object, artifactSha256: string, decisionsSha256: string}>, head: string|null}}
 * @throws DirectorError CHECKPOINT_TAMPERED on any mismatch
 */
export function verifyCheckpointChain(runDir, { runId, pipelineId } = {}) {
  const checkpoints = [];
  let previousHash = null;
  for (let index = 0; index < STAGES.length; index += 1) {
    const stage = STAGES[index];
    const checkpoint = readCheckpointFile(runDir, stage);
    if (!checkpoint) break;
    const tamper = (detail) => {
      throw new DirectorError(ERROR_CODES.CHECKPOINT_TAMPERED, `checkpoint chain invalid at ${stage}: ${detail}`, {
        stage,
        stage_index: index,
        detail,
        checkpointsSeen: checkpoints.length,
      });
    };
    if (checkpoint.schema !== 'armywan.director.checkpoint.v1') tamper('unexpected schema');
    if (runId !== undefined && checkpoint.run_id !== runId) tamper(`run_id ${checkpoint.run_id} != ${runId}`);
    if (pipelineId !== undefined && checkpoint.pipeline_id !== pipelineId) tamper(`pipeline_id mismatch`);
    if (checkpoint.stage !== stage) tamper(`stage "${checkpoint.stage}" != "${stage}"`);
    if (checkpoint.stage_index !== index) tamper(`stage_index ${checkpoint.stage_index} != ${index}`);
    if (index === 0) {
      if (checkpoint.previous_checkpoint_hash !== GENESIS_HASH && checkpoint.previous_checkpoint_hash !== null) {
        tamper('first checkpoint must not have a previous hash');
      }
    } else if (checkpoint.previous_checkpoint_hash !== previousHash) {
      tamper('previous_checkpoint_hash does not match the preceding checkpoint hash');
    }
    const recomputed = computeCheckpointHash(checkpoint);
    if (recomputed !== checkpoint.checkpoint_hash) tamper('checkpoint_hash does not match checkpoint contents');

    const artifactPath = `${runDir}/${checkpoint.artifact.path}`;
    if (!existsSync(artifactPath)) tamper(`artifact missing: ${checkpoint.artifact.path}`);
    const artifactSha = sha256Bytes(readFileSync(artifactPath));
    if (artifactSha !== checkpoint.artifact.sha256) tamper(`artifact ${checkpoint.artifact.path} hash changed since checkpoint`);
    if (readFileSync(artifactPath).length !== checkpoint.artifact.bytes) tamper('artifact byte length changed');

    const decisionsPath = `${runDir}/${checkpoint.decisions.path}`;
    if (!existsSync(decisionsPath)) tamper(`decision log missing: ${checkpoint.decisions.path}`);
    const decisionsSha = sha256Bytes(readFileSync(decisionsPath));
    if (decisionsSha !== checkpoint.decisions.sha256) tamper(`decision log ${checkpoint.decisions.path} hash changed since checkpoint`);

    checkpoints.push({
      stage,
      index,
      checkpoint,
      artifactSha256: artifactSha,
      decisionsSha256: decisionsSha,
    });
    previousHash = checkpoint.checkpoint_hash;
  }
  return { checkpoints, head: previousHash };
}
