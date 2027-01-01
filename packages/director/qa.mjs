// Stage 7: pipeline-level QA gate. This checks what RQ-303 promises: schema
// validity, 100% citation coverage, complete decision logs, founder approval
// binding, asset/preview hashes, timeline coverage, zero paid/external calls and
// budget compliance. It is NOT the RQ-304 post-render media gate (no ffprobe,
// black-frame, silence or loudness checks are performed or claimed here).

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ARTIFACT_FILES,
  DECISION_FILES,
  STAGES,
  STAGE_INDEX,
  STAGE_CLOCK_STEP_MS,
} from './constants.mjs';
import { auditCitations } from './citation.mjs';
import { verifyCheckpointChain } from './checkpoints.mjs';
import { decisionLogProblems } from './decisions.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';
import { canonicalJson } from '../domain/index.mjs';
import { sha256Bytes } from './hashing.mjs';
import { loadToolRegistry, getTool } from './tools.mjs';
import { validate } from './schemas.mjs';

const QA_CHECK_IDS = Object.freeze([
  'stage_sequence',
  'artifact_checkpoint_binding',
  'approval_recorded',
  'schemas_valid',
  'decision_logs_complete',
  'citation_coverage',
  'assets_hash_match',
  'compose_hash_match',
  'timeline_coverage',
  'zero_paid_and_external',
  'budget_within_cap',
]);

function safeReadJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function checkpointCompletedAt(spec, stage) {
  return new Date(Date.parse(spec.clock_start) + STAGE_INDEX[stage] * STAGE_CLOCK_STEP_MS).toISOString();
}

function sameJson(left, right) {
  try {
    return canonicalJson(left) === canonicalJson(right);
  } catch {
    return false;
  }
}

/**
 * Evaluate the QA gate for a run directory.
 * Never throws for ordinary data problems: failing checks are reported in the
 * returned qa-report artifact (verdict FAIL + failed_checks + rework_to).
 *
 * @param {{runDir: string, spec?: object, runRecord?: object, toolRegistry?: object}} options
 * @returns {object} qa report artifact (schema armywan.director.qa-report.v1)
 */
export function evaluateQa({ runDir, spec: specInput = undefined, runRecord: recordInput = undefined, toolRegistry: registryInput = undefined }) {
  const runRecord = recordInput ?? safeReadJson(resolve(runDir, 'run.json'));
  const spec = specInput ?? runRecord?.spec;
  if (!runRecord || !spec) {
    throw new DirectorError(ERROR_CODES.QA_GATE_FAILED, 'cannot evaluate QA: run.json or spec is missing');
  }
  const toolRegistry = registryInput ?? loadToolRegistry();
  const runId = spec.run_id;
  const checks = [];
  const failures = [];
  let reworkStage = null;
  const considerRework = (stage) => {
    if (reworkStage === null || STAGE_INDEX[stage] < STAGE_INDEX[reworkStage]) reworkStage = stage;
  };
  const addCheck = (id, status, detail) => {
    const entry = { id, status, detail };
    checks.push(entry);
    if (status === 'FAIL') failures.push(id);
  };

  // ---- load artifacts, decision logs, checkpoints from disk -----------------
  const artifacts = {};
  const artifactSha = {};
  for (const stage of STAGES) {
    const path = resolve(runDir, ARTIFACT_FILES[stage]);
    if (existsSync(path)) {
      artifacts[stage] = safeReadJson(path);
      artifactSha[stage] = sha256Bytes(readFileSync(path));
    } else {
      artifactSha[stage] = sha256Bytes(Buffer.from(`missing:${stage}`, 'utf8'));
    }
  }
  const evaluationStages = STAGES.filter((stage) => stage !== 'qa' && artifacts[stage] !== undefined);

  // ---- 1. stage sequence + checkpoint chain --------------------------------
  let chain = { checkpoints: [], head: null };
  let chainError = null;
  try {
    chain = verifyCheckpointChain(runDir, { runId, pipelineId: runRecord.pipeline_id });
  } catch (error) {
    chainError = error;
  }
  const priorStages = STAGES.slice(0, 6);
  const chainStages = chain.checkpoints.map((entry) => entry.stage);
  const chainCoversPrior = chainError === null && priorStages.every((stage, index) => chainStages[index] === stage);
  if (chainError) {
    addCheck('stage_sequence', 'FAIL', `checkpoint chain broken: ${chainError.message}`);
    considerRework('qa');
  } else if (!chainCoversPrior) {
    addCheck('stage_sequence', 'FAIL', `expected checkpoints for ${priorStages.join(' → ')}, found [${chainStages.join(', ')}]`);
    considerRework('qa');
  } else {
    addCheck(
      'stage_sequence',
      'PASS',
      `checkpoints in strict order: ${chainStages.join(' → ')}${chainStages.length === 7 ? ' (all 7)' : ' (6 prior to QA)'}; head ${chain.head?.slice(0, 12)}…`,
    );
  }

  // ---- 2. artifacts and decision logs pinned by checkpoints -----------------
  {
    const problems = [];
    for (const entry of chain.checkpoints) {
      if (artifactSha[entry.stage] !== entry.checkpoint.artifact.sha256) {
        problems.push(`${entry.stage} artifact hash differs from checkpoint`);
      }
      const decisionsPath = resolve(runDir, DECISION_FILES[entry.stage]);
      if (!existsSync(decisionsPath)) {
        problems.push(`${entry.stage} decision log missing`);
      } else if (sha256Bytes(readFileSync(decisionsPath)) !== entry.checkpoint.decisions.sha256) {
        problems.push(`${entry.stage} decision log hash differs from checkpoint`);
      }
    }
    if (chain.checkpoints.length < 6) problems.push(`only ${chain.checkpoints.length} checkpoints; expected at least 6`);
    addCheck(
      'artifact_checkpoint_binding',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `all ${chain.checkpoints.length} checkpointed artifacts and decision logs match their sha256 pins`
        : problems[0],
    );
    if (problems.length > 0) considerRework('qa');
  }

  // ---- 3. founder approval bound to the proposal hash ------------------------
  {
    const approval = safeReadJson(resolve(runDir, 'approvals/proposal.json'));
    const problems = [];
    if (!approval) {
      problems.push('approvals/proposal.json is missing');
    } else {
      const schema = validate('approval', approval);
      if (!schema.valid) problems.push(`approval schema invalid: ${schema.errors[0]?.message}`);
      if (approval.run_id !== runId) problems.push('approval run_id mismatch');
      if (!artifacts.proposal) problems.push('proposal artifact missing');
      else if (approval.proposal_sha256 !== artifactSha.proposal) {
        problems.push('approval is bound to a different proposal hash (stale approval)');
      }
      const scriptCheckpoint = chain.checkpoints.find((entry) => entry.stage === 'script');
      if (approval.decided_at && scriptCheckpoint && approval.decided_at > scriptCheckpoint.checkpoint.completed_at) {
        problems.push('approval timestamp is after the script checkpoint');
      }
      if (approval.decision !== 'approved') problems.push('approval decision is not "approved"');
    }
    addCheck(
      'approval_recorded',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `proposal approved by ${approval.approved_by} (${approval.approval_ref}) at ${approval.decided_at}; bound to proposal sha256 ${approval.proposal_sha256.slice(0, 12)}…`
        : problems[0],
    );
    if (problems.length > 0) considerRework('proposal');
  }

  // ---- 4. schema validity ----------------------------------------------------
  {
    const problems = [];
    for (const stage of evaluationStages) {
      const result = validate(stage, artifacts[stage]);
      if (!result.valid) {
        problems.push(`${stage}: ${result.errors[0]?.instancePath} ${result.errors[0]?.message}`);
        considerRework(stage);
      }
    }
    const expectedStages = ['research', 'proposal', 'script', 'scene_plan', 'assets', 'compose'];
    for (const stage of expectedStages) {
      if (!artifacts[stage]) {
        problems.push(`${stage} artifact missing`);
        considerRework(stage);
      }
    }
    addCheck(
      'schemas_valid',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `${evaluationStages.length} artifacts validate against schemas/v3/director-*.schema.json (draft 2020-12)`
        : problems[0],
    );
  }

  // ---- 5. decision logs: six audit fields, selected in alternatives ----------
  let decisionCount = 0;
  {
    const problems = [];
    for (const stage of evaluationStages) {
      const log = safeReadJson(resolve(runDir, DECISION_FILES[stage]));
      if (!log) {
        problems.push(`${stage}: decision log missing or not JSON`);
        considerRework(stage);
        continue;
      }
      const stageProblems = decisionLogProblems(log, { runId, stage, maxUsd: 0 });
      if (stageProblems.length > 0) {
        problems.push(`${stage}: ${stageProblems[0]}`);
        considerRework(stage);
      }
      decisionCount += log.decisions?.length ?? 0;
    }
    addCheck(
      'decision_logs_complete',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `${decisionCount} decisions across ${evaluationStages.length} stages; each has alternatives, selected∈alternatives, confidence, rationale, cost, timestamp`
        : problems[0],
    );
  }

  // ---- 6. citation coverage --------------------------------------------------
  let citationCoverage = 0;
  {
    const problems = [];
    if (!artifacts.script || !artifacts.research) {
      problems.push('script or research artifact missing');
    } else {
      const audit = auditCitations(artifacts.script, artifacts.research);
      citationCoverage = audit.coverage;
      for (const error of audit.errors) problems.push(error);
      if (!sameJson(audit.summary, artifacts.script.citation_summary)) {
        problems.push('script.citation_summary does not match the audit result');
      }
      // Fact sentences must quote the linked research fact verbatim.
      const facts = new Map(artifacts.research.facts.map((fact) => [fact.id, fact]));
      for (const sentence of artifacts.script.sentences) {
        if (sentence.kind !== 'fact' || !sentence.fact_id) continue;
        const fact = facts.get(sentence.fact_id);
        if (!fact || fact.text !== sentence.text) {
          problems.push(`${sentence.id}: text is not the verbatim text of fact ${sentence.fact_id}`);
        }
      }
    }
    addCheck(
      'citation_coverage',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `coverage ${(citationCoverage * 100).toFixed(0)}% = ${artifacts.script.citation_summary.fact_sentences} fact + ${artifacts.script.citation_summary.hypothesis_sentences} hypothesis of ${artifacts.script.citation_summary.total_sentences} sentences; ${artifacts.script.citation_summary.cited_fact_sentences} distinct facts cited`
        : problems[0],
    );
    if (problems.length > 0) considerRework('script');
  }

  // ---- 7. asset hashes -------------------------------------------------------
  let assetsOk = false;
  {
    const problems = [];
    const manifest = artifacts.assets;
    if (!manifest || !Array.isArray(manifest.assets)) {
      problems.push('assets manifest missing');
    } else {
      if (manifest.asset_count !== manifest.assets.length) problems.push('asset_count does not match assets length');
      if (manifest.assets.length < 3) problems.push('fewer than three assets');
      if (manifest.paid_calls !== 0 || manifest.external_calls !== 0 || manifest.total_cost_usd !== 0) {
        problems.push('assets manifest reports paid/external spend');
      }
      for (const asset of manifest.assets) {
        const path = resolve(runDir, asset.path);
        if (!existsSync(path)) {
          problems.push(`asset file missing: ${asset.path}`);
          continue;
        }
        const bytes = readFileSync(path);
        if (sha256Bytes(bytes) !== asset.sha256) problems.push(`${asset.path}: sha256 does not match manifest`);
        if (bytes.length !== asset.bytes) problems.push(`${asset.path}: byte length does not match manifest`);
        if (asset.paid !== false) problems.push(`${asset.path}: marked paid`);
        if (!bytes.toString('utf8').startsWith('<svg ')) problems.push(`${asset.path}: not an SVG card`);
      }
      const sceneIds = new Set((artifacts.scene_plan?.scenes ?? []).map((scene) => scene.scene_id));
      for (const sceneId of sceneIds) {
        if (!manifest.assets.some((asset) => asset.scene_id === sceneId)) problems.push(`no asset for scene ${sceneId}`);
      }
    }
    assetsOk = problems.length === 0;
    addCheck(
      'assets_hash_match',
      assetsOk ? 'PASS' : 'FAIL',
      assetsOk
        ? `${manifest.asset_count} SVG cards exist and match manifest sha256/bytes (sha256 recomputed from disk)`
        : problems[0],
    );
    if (problems.length > 0) considerRework('assets');
  }

  // ---- 8. compose preview hash + timeline asset hashes -----------------------
  let composeOk = false;
  {
    const problems = [];
    const compose = artifacts.compose;
    if (!compose || !artifacts.assets) {
      problems.push('compose report or asset manifest missing');
    } else {
      const previewPath = resolve(runDir, compose.preview.path);
      if (!existsSync(previewPath)) {
        problems.push(`preview missing: ${compose.preview.path}`);
      } else {
        const bytes = readFileSync(previewPath);
        if (sha256Bytes(bytes) !== compose.preview.sha256) problems.push('preview sha256 does not match compose report');
        if (bytes.length !== compose.preview.bytes) problems.push('preview byte length does not match compose report');
        if (!bytes.toString('utf8').startsWith('<svg ')) problems.push('preview is not an SVG contact sheet');
      }
      if (compose.paid_calls !== 0 || compose.external_calls !== 0 || compose.total_cost_usd !== 0) {
        problems.push('compose report claims paid/external spend');
      }
      const assetByScene = new Map(artifacts.assets.assets.map((asset) => [asset.scene_id, asset]));
      for (const entry of compose.timeline) {
        const asset = assetByScene.get(entry.scene_id);
        if (!asset) { problems.push(`timeline references unknown scene ${entry.scene_id}`); continue; }
        if (entry.asset_id !== asset.asset_id || entry.asset_sha256 !== asset.sha256 || entry.asset_path !== asset.path) {
          problems.push(`timeline entry for ${entry.scene_id} does not match the asset manifest`);
        }
      }
      if (compose.assets_verified !== compose.timeline.length) problems.push('assets_verified does not match timeline length');
    }
    composeOk = problems.length === 0;
    addCheck(
      'compose_hash_match',
      composeOk ? 'PASS' : 'FAIL',
      composeOk
        ? `preview ${compose.preview.path} sha256 matches; ${compose.timeline.length} timeline entries bind verified asset hashes`
        : problems[0],
    );
    if (problems.length > 0) considerRework('compose');
  }

  // ---- 9. timeline coverage --------------------------------------------------
  {
    const problems = [];
    const compose = artifacts.compose;
    const plan = artifacts.scene_plan;
    const script = artifacts.script;
    if (!compose || !plan || !script) {
      problems.push('timeline inputs missing');
    } else {
      if (compose.scene_count !== plan.scene_count || compose.timeline.length !== plan.scene_count) {
        problems.push('timeline scene count does not match scene plan');
      }
      if (plan.scene_count !== plan.scenes.length) problems.push('scene_count does not match scenes length');
      if (plan.scene_count < 3) problems.push('fewer than three scenes');
      let cursor = 0;
      const seenScenes = new Set();
      const seenSentences = new Set();
      for (const [index, entry] of compose.timeline.entries()) {
        if (entry.order !== index + 1) problems.push(`timeline order broken at index ${index}`);
        if (seenScenes.has(entry.scene_id)) problems.push(`scene ${entry.scene_id} appears twice`);
        seenScenes.add(entry.scene_id);
        if (Math.abs(entry.start_s - cursor) > 1e-9) problems.push(`timeline gap/overlap at ${entry.scene_id}: starts ${entry.start_s}, expected ${cursor}`);
        if (!(entry.end_s > entry.start_s)) problems.push(`timeline entry ${entry.scene_id} has non-positive duration`);
        cursor = entry.end_s;
        const planned = plan.scenes.find((scene) => scene.scene_id === entry.scene_id);
        if (!planned) { problems.push(`timeline scene ${entry.scene_id} not in scene plan`); continue; }
        if (planned.start_s !== entry.start_s || planned.end_s !== entry.end_s) problems.push(`timeline times for ${entry.scene_id} differ from scene plan`);
        if (JSON.stringify(planned.sentence_ids) !== JSON.stringify(entry.sentence_ids)) problems.push(`sentence_ids for ${entry.scene_id} differ from scene plan`);
        for (const sentenceId of entry.sentence_ids) {
          if (seenSentences.has(sentenceId)) problems.push(`sentence ${sentenceId} assigned more than once`);
          seenSentences.add(sentenceId);
        }
      }
      if (Math.abs(cursor - compose.duration_s) > 1e-9) problems.push(`timeline ends at ${cursor}s but duration_s is ${compose.duration_s}`);
      if (Math.abs(compose.duration_s - plan.total_duration_s) > 1e-9) problems.push('compose duration differs from scene plan total_duration_s');
      const allSentenceIds = script.sentences.map((sentence) => sentence.id);
      if (seenSentences.size !== allSentenceIds.length) problems.push(`timeline covers ${seenSentences.size} of ${allSentenceIds.length} sentences`);
      for (const sentenceId of allSentenceIds) {
        if (!seenSentences.has(sentenceId)) problems.push(`sentence ${sentenceId} is not assigned to any scene`);
      }
      let expected = 0;
      for (const scene of plan.scenes) {
        if (Math.abs(scene.start_s - expected) > 1e-9) problems.push(`scene plan gap at ${scene.scene_id}`);
        if (Math.abs((scene.end_s - scene.start_s) - scene.duration_s) > 1e-9) problems.push(`scene ${scene.scene_id} duration mismatch`);
        expected = scene.end_s;
      }
      if (Math.abs(expected - plan.total_duration_s) > 1e-9) problems.push('scene plan total_duration_s does not equal last end_s');
    }
    addCheck(
      'timeline_coverage',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `${compose.timeline.length} scenes cover 0–${compose.duration_s}s contiguously; all ${script.sentences.length} sentences assigned exactly once`
        : problems[0],
    );
    if (problems.length > 0) considerRework('compose');
  }

  // ---- 10. zero paid and external calls --------------------------------------
  {
    const problems = [];
    const proposal = artifacts.proposal;
    const registered = new Map((toolRegistry.tools ?? []).map((tool) => [tool.id, tool]));
    const selectedTools = Object.values(runRecord.preflight?.stage_tools ?? {});
    for (const toolId of selectedTools) {
      const tool = getTool(toolRegistry, toolId);
      if (!tool) problems.push(`selected tool ${toolId} is not in the registry`);
      else if (tool.paid || tool.requires_network || tool.runtime !== 'local') {
        problems.push(`selected tool ${toolId} is paid or networked`);
      }
    }
    if (selectedTools.length !== 7) problems.push('run record does not pin seven stage tools');
    if (!proposal) problems.push('proposal missing');
    else {
      if (proposal.cost_estimate.paid_calls !== 0) problems.push('proposal estimated paid calls > 0');
      if (proposal.cost_estimate.external_calls !== 0) problems.push('proposal estimated external calls > 0');
      if (proposal.cost_estimate.estimated_total_usd !== 0) problems.push('proposal estimated total is not $0');
    }
    if (artifacts.assets && (artifacts.assets.paid_calls !== 0 || artifacts.assets.external_calls !== 0)) problems.push('assets stage reported paid/external calls');
    if (artifacts.compose && (artifacts.compose.paid_calls !== 0 || artifacts.compose.external_calls !== 0)) problems.push('compose stage reported paid/external calls');
    for (const stage of evaluationStages) {
      const log = safeReadJson(resolve(runDir, DECISION_FILES[stage]));
      for (const entry of log?.decisions ?? []) {
        if (entry.cost?.usd !== 0) problems.push(`${stage}/${entry.id} reports non-zero cost`);
      }
    }
    addCheck(
      'zero_paid_and_external',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? '7 selected tools are local/free/offline; paid_calls=0 and external_calls=0 in proposal, assets, compose and all decision costs'
        : problems[0],
    );
    if (problems.length > 0) considerRework('proposal');
  }

  // ---- 11. budget compliance -------------------------------------------------
  {
    const problems = [];
    const proposal = artifacts.proposal;
    if (!proposal) problems.push('proposal missing');
    else {
      const estimate = proposal.cost_estimate;
      if (estimate.budget_cap_usd !== spec.budget_cap_usd) problems.push('proposal budget cap differs from run spec');
      if (estimate.within_budget !== true) problems.push('proposal reports within_budget=false');
      if (estimate.estimated_total_usd > estimate.budget_cap_usd) problems.push('estimated total exceeds budget cap');
      if (estimate.within_budget === true && estimate.estimated_total_usd > estimate.budget_cap_usd) problems.push('within_budget flag contradicts numbers');
      for (const line of estimate.line_items) {
        if (line.subtotal_usd !== Number((line.unit_cost_usd * line.quantity).toFixed(6))) problems.push(`line item ${line.stage} subtotal mismatch`);
      }
      const expectedTotal = Number(estimate.line_items.reduce((sum, line) => sum + line.subtotal_usd, 0).toFixed(6));
      if (expectedTotal !== estimate.estimated_total_usd) problems.push('line items do not add up to estimated_total_usd');
    }
    addCheck(
      'budget_within_cap',
      problems.length === 0 ? 'PASS' : 'FAIL',
      problems.length === 0
        ? `estimated $${proposal.cost_estimate.estimated_total_usd.toFixed(2)} <= cap $${proposal.cost_estimate.budget_cap_usd.toFixed(2)} (within_budget=true)`
        : problems[0],
    );
    if (problems.length > 0) considerRework('proposal');
  }

  const failed = failures;
  const verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  const artifactHashes = {};
  for (const stage of ['research', 'proposal', 'script', 'scene_plan', 'assets', 'compose']) {
    artifactHashes[stage] = artifactSha[stage];
  }
  return {
    schema: 'armywan.director.qa-report.v1',
    run_id: runId,
    evaluated_at: checkpointCompletedAt(spec, 'qa'),
    verdict,
    checks,
    failed_checks: [...new Set(failed)],
    rework_to: verdict === 'PASS' ? null : (reworkStage ?? 'qa'),
    citation_coverage: citationCoverage,
    artifact_hashes: artifactHashes,
    paid_calls: 0,
    external_calls: 0,
    notes:
      'Pipeline-level acceptance only (RQ-303): schema, citations, decisions, approval binding, hash chain, timeline coverage, zero spend. RQ-304 post-render media gate (ffprobe, black frames, silence) is separate and not claimed here. Compose output is a local SVG storyboard preview, not an exported MP4.',
  };
}

/** The QA stage handler: evaluate the gate and record the accept/rework decision. */
export function qaHandler(ctx) {
  const report = evaluateQa({ runDir: ctx.runDir, spec: ctx.spec, runRecord: ctx.runRecord, toolRegistry: ctx.toolRegistry });
  const timestamp = checkpointCompletedAt(ctx.spec, 'qa');
  const accepted = report.verdict === 'PASS';
  const decisions = [
    {
      id: 'dec-qa-01',
      stage: 'qa',
      subject: '依据 11 项流水线级检查决定验收或退回',
      alternatives: [
        { id: 'accept', label: '验收通过并写 QA checkpoint', summary: `${report.checks.length} 项检查全部 PASS，产物/预览哈希与时间线覆盖均可复核。` },
        { id: 'request-rework', label: '退回返工', summary: '至少一项检查 FAIL：给出 failed_checks 与 rework_to，不写 QA checkpoint，以 QA_GATE_FAILED 退出。' },
      ],
      selected: accepted ? 'accept' : 'request-rework',
      confidence: accepted ? 0.9 : 0.98,
      rationale: accepted
        ? '全部检查 PASS：七段 checkpoint 链完整，提案绑定批准记录，引用覆盖率 100%，素材与预览哈希一致，时间线无缺口，付费与外呼均为 0且在预算内。'
        : `验收未通过：${report.failed_checks.join(', ')}。按最早受影响的阶段退回 ${report.rework_to}，不把失败运行标成完成。`,
      cost: { usd: 0, kind: 'free_local', note: 'local validation only, 0 network calls' },
      timestamp,
    },
  ];
  return { artifact: report, decisions };
}

export { QA_CHECK_IDS };
