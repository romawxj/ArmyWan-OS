// RQ-303 — director pipeline test suite.
//
// Covers: seven-stage strict ordering and skip rejection, the preflight/tool
// registry, the founder-facing proposal and its zero-cost estimate, the
// per-stage director skills + JSON schemas, decision-log entries, sentence-level
// citation auditing, the founder approval gate, checkpoint hashes, QA-failure
// rework routing and kill/resume with byte-identical output hashes.
//
// Uses only local deterministic stage handlers (no network, no paid tools,
// no wall-clock dependence). Run with: node --test tests/director.test.mjs

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STAGES,
  ERROR_CODES,
  DirectorError,
  DirectorKilledError,
  KILL_EXIT_CODE,
  DEFAULT_SPEC,
  DEFAULT_STAGE_TOOLS,
  APPROVAL_FILE,
  ARTIFACT_FILES,
  DECISION_FILES,
  SCHEMA_FILES,
  SCHEMA_DIR,
  DIRECTOR_PACKAGE_ROOT,
  DIRECTOR_SKILLS_DIR,
  runFresh,
  resumeRun,
  runPipeline,
  runStage,
  initRun,
  approveProposal,
  inspectApproval,
  getStatus,
  verifyRunChain,
  runPreflight,
  selectPipeline,
  loadToolRegistry,
  queryTools,
  estimateCost,
  auditCitations,
  assertCitations,
  validate,
  assertValid,
  checkpointFile,
  verifyCheckpointChain,
  stageSkillPath,
  directorSkillsPresent,
} from '../packages/director/index.mjs';
import { compareRunDirs } from '../tools/director-drill.mjs';

const ROOT = mkdtempSync(join(tmpdir(), 'armywan-director-test-'));
after(() => rmSync(ROOT, { recursive: true, force: true }));

let seq = 0;
const dirFor = (label) => join(ROOT, `${String((seq += 1)).padStart(2, '0')}-${label}`);
const readJson = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));
const writeJson = (dir, rel, value) => writeFileSync(join(dir, rel), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
const expectCode = (fn, code) => {
  let caught;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `expected DirectorError ${code}, but nothing was thrown`);
  assert.ok(caught instanceof DirectorError, `expected DirectorError ${code}, got ${caught?.name}: ${caught?.message}`);
  assert.equal(caught.code, code, `expected ${code}, got ${caught.code}: ${caught.message}`);
  return caught;
};

// The canonical clean run: every later test compares against it.
const CLEAN = dirFor('clean');
const cleanResult = runFresh({ runDir: CLEAN, autoApprove: true });

// ---------------------------------------------------------------------------
// 1. assets on disk: stages, skills, schemas
// ---------------------------------------------------------------------------

test('seven stages in fixed order, each with its own director skill and JSON schema', () => {
  assert.deepEqual(STAGES, ['research', 'proposal', 'script', 'scene_plan', 'assets', 'compose', 'qa']);
  assert.equal(directorSkillsPresent(), true, 'all seven stage skill files must exist');

  for (const [index, stage] of STAGES.entries()) {
    const skillPath = stageSkillPath(stage);
    assert.equal(skillPath, join(DIRECTOR_SKILLS_DIR, `${stage}.md`));
    const skill = readFileSync(skillPath, 'utf8');
    assert.ok(skill.length > 800, `${stage}.md is too thin (${skill.length} chars)`);
    assert.match(skill, new RegExp(`Stage ${index + 1}`), `${stage}.md should announce its stage number`);
    assert.ok(skill.includes('director-'), `${stage}.md should reference its schema id`);
    assert.ok(skill.includes('schema'), `${stage}.md should explain its output contract`);
    const schemaPath = join(SCHEMA_DIR, SCHEMA_FILES[stage]);
    assert.ok(existsSync(schemaPath), `missing schema file ${SCHEMA_FILES[stage]}`);
    const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
    assert.ok(schema.$id, `${SCHEMA_FILES[stage]} needs a stable $id`);
  }
  // 7 artifact schemas + decision-log, approval, checkpoint, run, run-report, input.
  assert.equal(Object.keys(SCHEMA_FILES).length, 13);
  assert.ok(Object.values(SCHEMA_FILES).every((file) => existsSync(join(SCHEMA_DIR, file))));
});

// ---------------------------------------------------------------------------
// 2. preflight and tool registry
// ---------------------------------------------------------------------------

test('preflight passes for the zero-cost local profile and fails for a paid/unavailable tool', () => {
  const preflight = runPreflight({ spec: DEFAULT_SPEC });
  assert.equal(preflight.status, 'PASS');
  assert.equal(preflight.checks.length, 13);
  assert.ok(preflight.checks.every((check) => check.status === 'PASS'));
  const ids = preflight.checks.map((check) => check.id);
  for (const id of ['pipeline_registry_valid', 'tool_registry_valid', 'budget_within_cap', 'paid_calls_zero', 'external_calls_zero']) {
    assert.ok(ids.includes(id), `preflight is missing check ${id}`);
  }
  // Every stage is bound to a free local deterministic tool by default.
  assert.deepEqual(Object.keys(DEFAULT_STAGE_TOOLS), STAGES);

  const registry = loadToolRegistry();
  const assetsTools = queryTools(registry, { stage: 'assets' });
  assert.ok(assetsTools.length >= 2, 'assets stage should expose at least the local and the paid tool');
  const paid = assetsTools.find((tool) => tool.id === 'external.tts.cloud');
  assert.ok(paid && paid.paid === true && paid.status === 'unavailable');
  const localAssets = assetsTools.find((tool) => tool.paid === false);
  assert.ok(localAssets);

  const estimate = estimateCost(registry, DEFAULT_STAGE_TOOLS, { targetDurationS: DEFAULT_SPEC.target_duration_s ?? 45 });
  assert.equal(estimate.total_usd, 0, 'default pipeline must estimate zero cost');
  assert.equal(estimate.lines.length, STAGES.length);
  // A paid selection raises the estimated cost instead of hiding it.
  const paidEstimate = estimateCost(registry, { ...DEFAULT_STAGE_TOOLS, assets: 'external.tts.cloud' }, { targetDurationS: 45 });
  assert.ok(paidEstimate.total_usd > 0, 'paid tool estimate must be visible');

  const error = expectCode(
    () => runPreflight({ spec: DEFAULT_SPEC, stageTools: { ...DEFAULT_STAGE_TOOLS, assets: 'external.tts.cloud' } }),
    ERROR_CODES.PREFLIGHT_FAILED,
  );
  assert.ok(Array.isArray(error.details?.checks) && error.details.checks.length > 0);
});

test('pipeline registry rejects unknown and planned-but-unavailable pipelines', () => {
  const chosen = selectPipeline('armywan-seven-stage');
  assert.equal(chosen.id, 'armywan-seven-stage');
  assert.equal(chosen.status, 'available');
  expectCode(() => selectPipeline('no-such-pipeline'), ERROR_CODES.PIPELINE_UNKNOWN);
  expectCode(() => selectPipeline('openmontage-explainer-port'), ERROR_CODES.PIPELINE_NOT_AVAILABLE);
});

// ---------------------------------------------------------------------------
// 3. the clean run: proposal, estimate, completion, verification
// ---------------------------------------------------------------------------

test('clean run completes all seven stages, passes QA and verifies end to end', () => {
  assert.equal(cleanResult.status, 'complete');
  assert.deepEqual(cleanResult.completed_stages, STAGES);
  assert.equal(cleanResult.next_stage, null);
  assert.equal(cleanResult.stages.length, 7);

  // The founder-facing proposal carries options, a selection and an estimate.
  const proposal = readJson(CLEAN, ARTIFACT_FILES.proposal);
  assert.ok(Array.isArray(proposal.concept_options) && proposal.concept_options.length >= 2);
  assert.ok(proposal.concept_options.some((option) => option.id === proposal.selected_option_id));
  assert.ok(proposal.founder_summary.length > 20);
  const estimate = proposal.cost_estimate;
  assert.equal(estimate.estimated_total_usd, 0);
  assert.equal(estimate.paid_calls, 0);
  assert.equal(estimate.external_calls, 0);
  assert.equal(estimate.within_budget, true);
  assert.equal(estimate.line_items.length, 7);
  assert.equal(proposal.approval.required, true);
  assert.equal(proposal.approval.gate, 'proposal');

  // Every stage artifact validates against its schema.
  for (const stage of STAGES) {
    const artifact = readJson(CLEAN, ARTIFACT_FILES[stage]);
    const verdict = validate(stage, artifact);
    assert.equal(verdict.valid, true, `${stage} artifact invalid: ${JSON.stringify(verdict.errors)}`);
  }
  expectCode(() => assertValid('proposal', {}), ERROR_CODES.SCHEMA_VALIDATION_FAILED);

  // QA is a real 11-check gate and the final artifact says PASS with no rework.
  const qa = readJson(CLEAN, ARTIFACT_FILES.qa);
  assert.equal(qa.verdict, 'PASS');
  assert.equal(qa.checks.length, 11);
  assert.deepEqual(qa.failed_checks, []);
  assert.equal(qa.checks.every((check) => check.status === 'PASS'), true);
  assert.equal(qa.rework_to, null);

  const report = readJson(CLEAN, 'run-report.json');
  assert.equal(report.schema, 'armywan.director.run-report.v1');
  assert.equal(report.status, 'complete');
  assert.equal(report.stages.length, 7);
  assert.equal(report.qa.verdict, 'PASS');
  assert.equal(report.qa.failed_checks.length, 0);
  assert.ok(report.decision_count >= 7);
  assert.match(report.final_digest, /^[0-9a-f]{64}$/);
  assert.equal(report.final_checkpoint_hash, cleanResult.head);

  const verification = verifyRunChain(CLEAN);
  assert.equal(verification.ok, true, `verifyRunChain problems: ${verification.problems.join('; ')}`);
  assert.deepEqual(verification.problems, []);
  assert.equal(verification.final_digest, report.final_digest);
  assert.equal(verification.checkpoints.length, 7);
});

// ---------------------------------------------------------------------------
// 4. strict ordering and skip rejection
// ---------------------------------------------------------------------------

test('stages cannot be skipped, re-run or unknown: SKIP_REJECTED / STAGE_ALREADY_COMPLETED / STAGE_UNKNOWN', () => {
  const dir = dirFor('ordering');
  initRun({ runDir: dir });

  // Asking for a later stage before its predecessors is rejected with the gap listed.
  const skipAssets = expectCode(() => runStage({ runDir: dir, stage: 'assets' }), ERROR_CODES.SKIP_REJECTED);
  assert.deepEqual(skipAssets.details.missing_stages, ['research', 'proposal', 'script', 'scene_plan']);
  assert.equal(skipAssets.details.next_stage, 'research');
  expectCode(() => runStage({ runDir: dir, stage: 'qa' }), ERROR_CODES.SKIP_REJECTED);
  expectCode(() => runStage({ runDir: dir, stage: 'docs' }), ERROR_CODES.STAGE_UNKNOWN);
  assert.deepEqual(getStatus(dir).completed_stages, [], 'a rejected skip must not advance the state');

  // Only the next stage runs (omitting `stage` selects it deterministically).
  const research = runStage({ runDir: dir });
  assert.equal(research.stage, 'research');
  assert.deepEqual(research.completed_stages, ['research']);
  assert.equal(research.next_stage, 'proposal');

  // A completed stage cannot run twice; a later stage still cannot skip.
  expectCode(() => runStage({ runDir: dir, stage: 'research' }), ERROR_CODES.STAGE_ALREADY_COMPLETED);
  expectCode(() => runStage({ runDir: dir, stage: 'script' }), ERROR_CODES.SKIP_REJECTED);
  expectCode(() => runStage({ runDir: dir, stage: 'compose' }), ERROR_CODES.SKIP_REJECTED);

  // proposal runs; then the gate is next and script is refused until the founder signs.
  const proposal = runStage({ runDir: dir });
  assert.equal(proposal.stage, 'proposal');
  assert.equal(proposal.next_stage, 'script');
  expectCode(() => runStage({ runDir: dir, stage: 'script' }), ERROR_CODES.APPROVAL_REQUIRED);
  assert.equal(getStatus(dir).status, 'awaiting_approval');
  assert.equal(getStatus(dir).next_stage, 'script');
});

// ---------------------------------------------------------------------------
// 5. founder approval gate
// ---------------------------------------------------------------------------

test('run pauses at the founder approval gate and resumes after approveProposal', () => {
  const dir = dirFor('approval-flow');
  const paused = runPipeline({ runDir: dir, fresh: true });
  assert.equal(paused.status, 'awaiting_approval');
  assert.deepEqual(paused.completed_stages, ['research', 'proposal']);
  assert.equal(paused.next_stage, 'script');

  const status = getStatus(dir);
  assert.equal(status.status, 'awaiting_approval');
  assert.equal(status.next_stage, 'script');
  assert.equal(status.approval.present, false);
  assert.equal(status.approval.valid, false);
  assert.equal(existsSync(join(dir, APPROVAL_FILE)), false, 'no approval record may exist before the founder signs');
  expectCode(() => runStage({ runDir: dir, stage: 'script' }), ERROR_CODES.APPROVAL_REQUIRED);

  // Only the next stage can run, so nothing advances while waiting for the founder.
  const resumedEarly = runPipeline({ runDir: dir });
  assert.equal(resumedEarly.status, 'awaiting_approval');
  assert.deepEqual(resumedEarly.completed_stages, ['research', 'proposal']);

  const approval = approveProposal(dir, { approved_by: 'founder', approval_ref: 'founder-email-2027-01-01', note: '本地零成本方案，同意进入脚本阶段' });
  assert.ok(approval);
  assert.equal(existsSync(join(dir, APPROVAL_FILE)), true);
  assert.equal(inspectApproval(dir).valid, true);
  assert.equal(getStatus(dir).status, 'ready');

  const done = runPipeline({ runDir: dir });
  assert.equal(done.status, 'complete');
  assert.deepEqual(done.completed_stages, STAGES);
  assert.equal(verifyRunChain(dir).ok, true);
  assert.equal(readJson(dir, APPROVAL_FILE).approval_ref, 'founder-email-2027-01-01');

  // The QA gate records that the founder approval was present and hash-bound.
  const qa = readJson(dir, ARTIFACT_FILES.qa);
  const approvalCheck = qa.checks.find((check) => check.id === 'approval_recorded');
  assert.equal(approvalCheck.status, 'PASS');
});

test('an approval bound to a different proposal hash is rejected (APPROVAL_MISMATCH)', () => {
  const dir = dirFor('approval-mismatch');
  const stopped = runPipeline({ runDir: dir, fresh: true, stopAfter: 'proposal' });
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.next_stage, 'script');

  approveProposal(dir, { approval_ref: 'tamper-test' });
  assert.equal(inspectApproval(dir).valid, true);

  // Forge the approval so it no longer points at the proposal hash that was shown.
  const record = readJson(dir, APPROVAL_FILE);
  record.proposal_sha256 = '0'.repeat(64);
  writeJson(dir, APPROVAL_FILE, record);

  const rejected = expectCode(() => runStage({ runDir: dir, stage: 'script' }), ERROR_CODES.APPROVAL_MISMATCH);
  assert.ok(String(rejected.message).length > 0);
  assert.deepEqual(getStatus(dir).completed_stages, ['research', 'proposal'], 'a forged approval must not advance the run');
  assert.equal(existsSync(join(dir, ARTIFACT_FILES.script)), false);
});

// ---------------------------------------------------------------------------
// 6. decision logs
// ---------------------------------------------------------------------------

test('every stage records decision-log entries with alternatives, selected, confidence, rationale, cost and timestamp', () => {
  let total = 0;
  for (const stage of STAGES) {
    const log = readJson(CLEAN, DECISION_FILES[stage]);
    assert.equal(log.schema, 'armywan.director.decision-log.v1');
    assert.equal(log.stage, stage);
    assert.equal(log.run_id, readJson(CLEAN, 'run.json').run_id);
    assert.ok(Array.isArray(log.decisions) && log.decisions.length >= 1, `${stage} logged no decisions`);
    for (const entry of log.decisions) {
      for (const key of ['alternatives', 'selected', 'confidence', 'rationale', 'cost', 'timestamp']) {
        assert.ok(key in entry, `${stage} decision ${entry.id} lacks ${key}`);
      }
      assert.ok(entry.alternatives.length >= 2);
      assert.ok(entry.alternatives.some((alt) => alt.id === entry.selected), `${stage} selected is not one of the alternatives`);
      assert.ok(entry.confidence >= 0 && entry.confidence <= 1);
      assert.ok(entry.rationale.length >= 10);
      assert.equal(entry.cost.usd, 0, `${stage} decision claims non-zero spend`);
      assert.ok(Number.isFinite(Date.parse(entry.timestamp)), `${stage} decision timestamp is unparseable`);
      total += 1;
    }
  }
  // The research log records why this pipeline was chosen (a real alternative was weighed).
  const researchLog = readJson(CLEAN, DECISION_FILES.research);
  const pipelineDecision = researchLog.decisions.find((entry) => entry.id === 'dec-pipeline-01');
  assert.ok(pipelineDecision, 'research must record the pipeline selection decision');
  assert.ok(pipelineDecision.alternatives.some((alt) => alt.id === 'openmontage-explainer-port'));
  assert.equal(readJson(CLEAN, 'run-report.json').decision_count, total);
});

// ---------------------------------------------------------------------------
// 7. sentence-level citations: source id or explicit hypothesis
// ---------------------------------------------------------------------------

test('every sentence cites a real source/fact id or is explicitly labelled hypothesis; dangling citations are caught', () => {
  const script = readJson(CLEAN, ARTIFACT_FILES.script);
  const research = readJson(CLEAN, ARTIFACT_FILES.research);
  assert.ok(script.sentences.length >= 8);
  for (const sentence of script.sentences) {
    assert.ok(['fact', 'hypothesis'].includes(sentence.kind), `sentence ${sentence.id} has kind ${sentence.kind}`);
    if (sentence.kind === 'fact') {
      assert.ok(sentence.source_id && sentence.source_id !== 'hypothesis', `${sentence.id} is a fact but has no source id`);
      assert.ok(sentence.source_id.startsWith('lc-'), `${sentence.id} cited a non-knowledge source ${sentence.source_id}`);
    } else {
      assert.equal(sentence.source_id, 'hypothesis');
    }
  }
  const audit = auditCitations(script, research);
  assert.deepEqual(audit.errors, []);
  assert.equal(audit.coverage, 1);
  assert.equal(audit.summary.fact_sentences + audit.summary.hypothesis_sentences, audit.summary.total_sentences);
  assert.equal(audit.summary.total_sentences, script.sentences.length);
  assert.ok(audit.summary.fact_sentences >= 1 && audit.summary.hypothesis_sentences >= 1);

  // A source id that does not exist in the research card index breaks coverage.
  const dangling = structuredClone(script);
  const factSentence = dangling.sentences.find((sentence) => sentence.kind === 'fact');
  factSentence.source_id = 'lc-99';
  const bad = auditCitations(dangling, research);
  assert.ok(bad.errors.length > 0, 'dangling source id must be reported');
  assert.ok(bad.errors.some((message) => message.includes('is not a knowledge source')), 'the error should name the dangling source');
  let caught;
  try {
    assertCitations(dangling, research);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof DirectorError);
  assert.equal(caught.code, ERROR_CODES.CITATION_UNRESOLVED, `unexpected citation error code ${caught.code}`);

  // Quoting a sentence as a "fact" without any source is rejected too.
  const unlabelled = structuredClone(script);
  const second = unlabelled.sentences.find((sentence) => sentence.kind === 'fact');
  second.source_id = 'hypothesis';
  const bad2 = auditCitations(unlabelled, research);
  assert.ok(bad2.errors.length > 0, 'a "fact" without a source id must be reported');
});

// ---------------------------------------------------------------------------
// 8. checkpoint hash chain and tamper detection
// ---------------------------------------------------------------------------

test('checkpoint chain hashes link every artifact+decision log and detects tampering', () => {
  const chain = verifyCheckpointChain(CLEAN, { runId: readJson(CLEAN, 'run.json').run_id, pipelineId: 'armywan-seven-stage' });
  assert.equal(chain.checkpoints.length, 7);
  assert.equal(chain.head, readJson(CLEAN, 'run-report.json').final_checkpoint_hash);
  assert.notEqual(chain.head, '0'.repeat(64));
  for (const [index, entry] of chain.checkpoints.entries()) {
    assert.equal(entry.stage, STAGES[index]);
    assert.equal(entry.checkpoint.stage_index, index);
    assert.equal(entry.checkpoint.previous_checkpoint_hash, index === 0 ? null : chain.checkpoints[index - 1].checkpoint.checkpoint_hash);
    assert.match(entry.checkpoint.checkpoint_hash, /^[0-9a-f]{64}$/);
    assert.equal(entry.checkpoint.artifact.sha256, entry.artifactSha256);
    assert.equal(entry.checkpoint.decisions.sha256, entry.decisionsSha256);
    if (index === STAGES.length - 1) assert.equal(entry.checkpoint.checkpoint_hash, chain.head);
    assert.match(entry.checkpoint.artifact.sha256, /^[0-9a-f]{64}$/);
    assert.match(entry.checkpoint.decisions.sha256, /^[0-9a-f]{64}$/);
  }

  // (a) tamper with an artifact file after its checkpoint was committed
  const artDir = dirFor('tamper-artifact');
  cpSync(CLEAN, artDir, { recursive: true });
  writeFileSync(join(artDir, ARTIFACT_FILES.script), `${readFileSync(join(artDir, ARTIFACT_FILES.script), 'utf8')} `, 'utf8');
  expectCode(() => verifyCheckpointChain(artDir, { runId: readJson(artDir, 'run.json').run_id, pipelineId: 'armywan-seven-stage' }), ERROR_CODES.CHECKPOINT_TAMPERED);
  expectCode(() => getStatus(artDir), ERROR_CODES.CHECKPOINT_TAMPERED);

  // (b) tamper with a decision log
  const decDir = dirFor('tamper-decisions');
  cpSync(CLEAN, decDir, { recursive: true });
  const log = readJson(decDir, DECISION_FILES.compose);
  log.decisions[0].rationale = `${log.decisions[0].rationale} (rewritten after the fact)`;
  writeJson(decDir, DECISION_FILES.compose, log);
  expectCode(() => verifyCheckpointChain(decDir, { runId: readJson(decDir, 'run.json').run_id, pipelineId: 'armywan-seven-stage' }), ERROR_CODES.CHECKPOINT_TAMPERED);

  // (c) tamper with a checkpoint hash itself (breaks the next link)
  const cpDir = dirFor('tamper-checkpoint');
  cpSync(CLEAN, cpDir, { recursive: true });
  const cp = readJson(cpDir, checkpointFile('proposal'));
  cp.checkpoint_hash = 'f'.repeat(64);
  writeJson(cpDir, checkpointFile('proposal'), cp);
  expectCode(() => verifyCheckpointChain(cpDir, { runId: readJson(cpDir, 'run.json').run_id, pipelineId: 'armywan-seven-stage' }), ERROR_CODES.CHECKPOINT_TAMPERED);

  // (d) deleting a middle checkpoint means the run is incomplete from that stage on;
  //     verifyRunChain refuses it and resume recomputes from the gap (then matches clean).
  const gapDir = dirFor('tamper-gap');
  cpSync(CLEAN, gapDir, { recursive: true });
  rmSync(join(gapDir, checkpointFile('assets')));
  const gapChain = verifyCheckpointChain(gapDir, { runId: readJson(gapDir, 'run.json').run_id, pipelineId: 'armywan-seven-stage' });
  assert.deepEqual(gapChain.checkpoints.map((entry) => entry.stage), ['research', 'proposal', 'script', 'scene_plan']);
  assert.equal(getStatus(gapDir).next_stage, 'assets');
  assert.equal(verifyRunChain(gapDir).ok, false, 'a run with a missing checkpoint must not verify as complete');
  const healed = resumeRun({ runDir: gapDir, autoApprove: true });
  assert.equal(healed.status, 'complete');
  assert.equal(verifyRunChain(gapDir).ok, true);
  assert.equal(compareRunDirs(CLEAN, gapDir).identical, true, 'recomputation after a missing checkpoint must reproduce the clean bytes');
});

// ---------------------------------------------------------------------------
// 9. QA gate failure routes back to compose (no checkpoint, no report)
// ---------------------------------------------------------------------------

test('a tampered compose preview fails the QA gate before checkpoint 7 and asks for rework at compose', () => {
  const dir = dirFor('qa-failure');
  const stopped = runPipeline({ runDir: dir, fresh: true, autoApprove: true, stopAfter: 'compose' });
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.next_stage, 'qa');

  // Corrupt the rendered preview the composer checkpoint promised.
  writeFileSync(join(dir, 'artifacts/compose-preview.svg'), `${readFileSync(join(dir, 'artifacts/compose-preview.svg'), 'utf8')}<!-- tampered -->`, 'utf8');

  const failed = expectCode(() => runStage({ runDir: dir, stage: 'qa' }), ERROR_CODES.QA_GATE_FAILED);
  assert.ok(failed.details.failed_checks.includes('compose_hash_match'), `expected compose_hash_match in ${failed.details.failed_checks}`);
  assert.equal(failed.details.rework_to, 'compose');

  // QA artifact exists with FAIL, but no checkpoint #7 and no completion report.
  const qa = readJson(dir, ARTIFACT_FILES.qa);
  assert.equal(qa.verdict, 'FAIL');
  assert.ok(qa.failed_checks.includes('compose_hash_match'));
  assert.equal(existsSync(join(dir, checkpointFile('qa'))), false, 'a failed QA must not commit a checkpoint');
  assert.equal(existsSync(join(dir, 'run-report.json')), false);
  const status = getStatus(dir);
  assert.deepEqual(status.completed_stages, ['research', 'proposal', 'script', 'scene_plan', 'assets', 'compose']);
  assert.equal(status.next_stage, 'qa');
  assert.equal(status.status, 'ready');
  assert.equal(verifyRunChain(dir).ok, false);
});

// ---------------------------------------------------------------------------
// 10. asset manifest binding
// ---------------------------------------------------------------------------

test('compose refuses assets whose bytes no longer match the asset manifest hash', () => {
  const dir = dirFor('asset-mismatch');
  runPipeline({ runDir: dir, fresh: true, autoApprove: true, stopAfter: 'assets' });
  const manifest = readJson(dir, ARTIFACT_FILES.assets);
  const first = manifest.assets[0];
  assert.ok(first && typeof first.sha256 === 'string' && first.sha256.length === 64);
  assert.equal(manifest.paid_calls, 0);
  assert.equal(manifest.total_cost_usd, 0);

  writeFileSync(join(dir, first.path), `${readFileSync(join(dir, first.path), 'utf8')}<!-- swapped after manifest -->`, 'utf8');
  const error = expectCode(() => runStage({ runDir: dir, stage: 'compose' }), ERROR_CODES.ASSET_HASH_MISMATCH);
  assert.ok(String(error.message).includes(first.path));
  assert.equal(existsSync(join(dir, checkpointFile('compose'))), false);
  assert.deepEqual(getStatus(dir).completed_stages, ['research', 'proposal', 'script', 'scene_plan', 'assets']);
});

// ---------------------------------------------------------------------------
// 11. kill/resume at every stage with identical output hashes
// ---------------------------------------------------------------------------

test('kill at every one of the seven stages, resume, and get byte-identical output to the clean run', () => {
  const cleanReport = readJson(CLEAN, 'run-report.json');
  for (const [index, stage] of STAGES.entries()) {
    const dir = dirFor(`kill-${stage}`);
    let killed;
    try {
      runFresh({ runDir: dir, autoApprove: true, killStage: stage });
    } catch (error) {
      killed = error;
    }
    assert.ok(killed instanceof DirectorKilledError, `kill at ${stage} did not raise DirectorKilledError (got ${killed})`);
    assert.equal(KILL_EXIT_CODE, 86);
    assert.equal(killed.code, ERROR_CODES.KILLED_AT_STAGE);
    assert.equal(killed.stage, stage);

    // After the kill: only predecessors are committed, and the killed stage left junk.
    const afterKill = getStatus(dir);
    assert.deepEqual(afterKill.completed_stages, STAGES.slice(0, index), `kill at ${stage} committed the wrong prefix`);
    assert.equal(afterKill.next_stage, stage);
    assert.equal(existsSync(join(dir, checkpointFile(stage))), false, `killed ${stage} must not have a checkpoint`);
    assert.equal(existsSync(join(dir, 'run-report.json')), false);
    assert.ok(afterKill.uncommitted_files.some((file) => file.endsWith('.partial.json') || file.endsWith('.tmp')), `no partial/temp evidence left after kill at ${stage}`);
    // The checkpoint chain that does exist is still internally consistent.
    assert.equal(verifyCheckpointChain(dir, { runId: readJson(dir, 'run.json').run_id, pipelineId: 'armywan-seven-stage' }).checkpoints.length, index);

    // Resume from disk: the killed stage is recomputed and the rest run in order.
    const resumed = resumeRun({ runDir: dir, autoApprove: true });
    assert.equal(resumed.status, 'complete', `resume after kill at ${stage} did not complete`);
    assert.deepEqual(resumed.completed_stages, STAGES);
    assert.equal(resumed.stages[index].checkpoint_hash, cleanResult.stages[index].checkpoint_hash, `resumed ${stage} checkpoint hash differs from the clean run`);
    assert.equal(resumed.head, cleanResult.head, `resumed head differs after kill at ${stage}`);
    assert.equal(verifyRunChain(dir).ok, true);
    assert.equal(readJson(dir, 'run-report.json').final_digest, cleanReport.final_digest, `final digest differs after kill at ${stage}`);

    // Every file in the run directory (artifacts, decisions, checkpoints, report) is byte-identical.
    const comparison = compareRunDirs(CLEAN, dir);
    assert.equal(comparison.identical, true, `files differ after kill/resume at ${stage}: ${comparison.differences.slice(0, 3).map((diff) => diff.path).join(', ')}`);
    assert.equal(comparison.compared_files, comparison.left_files);
    assert.equal(comparison.left_files, comparison.right_files);
    assert.equal(comparison.differences.length, 0);
    assert.ok(comparison.compared_files >= 29, `expected at least 29 files, got ${comparison.compared_files}`);
    assert.equal(existsSync(join(dir, `${ARTIFACT_FILES[stage]}.partial.json`)), false, 'resume must clean up its own partial artifact');
  }
  // Two independent clean runs are byte-identical too (no timestamps/random ids leak in).
  const again = dirFor('clean-again');
  runFresh({ runDir: again, autoApprove: true });
  const same = compareRunDirs(CLEAN, again);
  assert.equal(same.identical, true, `two clean runs differ: ${same.differences.slice(0, 3).map((diff) => diff.path).join(', ')}`);
  assert.equal(readJson(again, 'run-report.json').final_digest, cleanReport.final_digest);
});

// ---------------------------------------------------------------------------
// 12. human/agent guidance assets stay in sync with the code
// ---------------------------------------------------------------------------

test('README for the director pack exists and its commands match exported CLI entry points', () => {
  const readme = join(DIRECTOR_PACKAGE_ROOT, 'README.md');
  assert.equal(existsSync(readme), true, `missing ${readme}`);
  const text = readFileSync(readme, 'utf8');
  for (const command of ['node --test tests/director.test.mjs', 'node tools/director-drill.mjs', 'node tools/recovery-v3.mjs']) {
    assert.ok(text.includes(command), `README must document the command: ${command}`);
  }
  for (const api of ['runFresh', 'resumeRun', 'approveProposal', 'verifyRunChain', 'SKIP_REJECTED', 'CHECKPOINT_TAMPERED']) {
    assert.ok(text.includes(api), `README must document the API/error: ${api}`);
  }
  assert.ok(existsSync(join(DIRECTOR_PACKAGE_ROOT, '..', '..', 'docs', 'v3', 'rq-303.md')), 'docs/v3/rq-303.md should exist');

  // The skills directory is the agent-facing contract: each stage skill names the
  // exact artifact path and the schema id its handler writes.
  for (const stage of STAGES) {
    const skill = readFileSync(stageSkillPath(stage), 'utf8');
    assert.ok(skill.includes(ARTIFACT_FILES[stage]), `${stage}.md must name its artifact path ${ARTIFACT_FILES[stage]}`);
    assert.ok(skill.includes(DECISION_FILES[stage]), `${stage}.md must name its decision log ${DECISION_FILES[stage]}`);
    assert.ok(skill.includes('checkpoint'), `${stage}.md must explain its checkpoint`);
  }
});
