#!/usr/bin/env node
// RQ-303 recovery matrix: kill the worker before EVERY stage in turn, resume each
// interrupted run, and prove that each resumed run is byte-identical to a clean run.
//
//   node tools/recovery-v3.mjs                          # all 7 kill stages → evidence/v3/rq-303/recovery
//   node tools/recovery-v3.mjs --kill-stage compose     # just one stage
//   node tools/recovery-v3.mjs --out some/dir
//
// Evidence per case lives in <out>/kill-<stage>/ plus a shared clean <out>/reference/;
// the summary is <out>/recovery-report.json. Each run is its own worker process.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KILL_EXIT_CODE,
  STAGES,
  getStatus,
  readRun,
  verifyRunChain,
} from '../packages/director/index.mjs';
import {
  REPO_ROOT,
  compareRunDirs,
  displayCommand,
  listRunFiles,
  runWorkerProcess,
} from './director-drill.mjs';

const SELF = fileURLToPath(import.meta.url);
const DEFAULT_OUT = resolve(REPO_ROOT, 'evidence', 'v3', 'rq-303', 'recovery');
const REPORT_SCHEMA = 'armywan.director.recovery-report.v1';

function parseArgs(argv) {
  const opts = { out: undefined, killStage: 'all', help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;
      if (index >= argv.length) throw new Error(`missing value for ${arg}`);
      return argv[index];
    };
    switch (arg) {
      case '--out': opts.out = value(); break;
      case '--kill-stage': opts.killStage = value(); break;
      case '--help':
      case '-h': opts.help = true; break;
      default: throw new Error(`unknown argument: ${arg}`);
    }
  }
  return opts;
}

function safeReadJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function helpText() {
  return [
    'Usage: node tools/recovery-v3.mjs [options]',
    '',
    'For every selected stage: run a fresh worker that is killed before that stage,',
    'resume it in a new worker, then compare every file with a clean reference run.',
    '',
    'Options:',
    '  --out <dir>          evidence dir (default: evidence/v3/rq-303/recovery)',
    '  --kill-stage <name>  one of research|proposal|script|scene_plan|assets|compose|qa, or "all" (default)',
    '  --help               show this help',
  ].join('\n');
}

/**
 * Run the recovery matrix and write <out>/recovery-report.json.
 * @returns {object} the report
 */
export function runRecoveryMatrix(opts = {}) {
  const startedMs = Date.now();
  const out = resolve(opts.out ?? DEFAULT_OUT);
  const requested = opts.killStage ?? 'all';
  let stages;
  if (requested === 'all') stages = [...STAGES];
  else if (STAGES.includes(requested)) stages = [requested];
  else throw new Error(`--kill-stage must be one of ${STAGES.join(', ')} or "all" (got "${requested}")`);
  mkdirSync(out, { recursive: true });
  const logPath = join(out, 'run.log');
  const log = (line) => appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf8');
  log(`recovery matrix start stages=${stages.join(',')}`);
  log(`$ ${displayCommand(process.argv.slice(2))}`);

  // clean reference run
  const referenceDir = join(out, 'reference');
  rmSync(referenceDir, { recursive: true, force: true });
  const refArgs = ['--worker', '--run-dir', referenceDir, '--fresh', '--auto-approve'];
  log(`$ ${displayCommand(refArgs)}`);
  const refProc = runWorkerProcess(refArgs);
  log(`reference worker exit=${refProc.exit_code} status=${refProc.json?.status ?? 'n/a'}`);
  let reference = null;
  let refVerify = { ok: false, problems: ['reference run missing'], checkpoints: [] };
  if (existsSync(join(referenceDir, 'run.json'))) {
    const refRun = readRun(referenceDir);
    refVerify = verifyRunChain(referenceDir);
    reference = {
      dir: 'reference',
      run_id: refRun.run_id,
      exit_code: refProc.exit_code,
      command: refProc.command,
      worker: refProc.json,
      stderr: refProc.stderr || null,
      head: refVerify.head,
      final_digest: refVerify.final_digest,
      verify: refVerify,
      file_count: listRunFiles(referenceDir).length,
      file_manifest: listRunFiles(referenceDir),
    };
  }

  // one kill/resume case per stage
  const cases = [];
  for (const stage of stages) {
    const stageIdx = STAGES.indexOf(stage);
    const caseDir = join(out, `kill-${stage}`);
    rmSync(caseDir, { recursive: true, force: true });
    const killArgs = ['--worker', '--run-dir', caseDir, '--fresh', '--auto-approve', '--kill-stage', stage];
    log(`$ ${displayCommand(killArgs)}`);
    const killProc = runWorkerProcess(killArgs);
    log(`  kill@${stage} exit=${killProc.exit_code} code=${killProc.json?.code ?? 'n/a'}`);

    let afterKill = null;
    let leftovers = null;
    if (existsSync(join(caseDir, 'run.json'))) {
      afterKill = getStatus(caseDir);
      const checkpointRel = `checkpoints/${String(stageIdx + 1).padStart(2, '0')}-${stage}.json`;
      leftovers = {
        partial_exists: existsSync(join(caseDir, 'artifacts', `${stage}.json.partial.json`)),
        tmp_exists: existsSync(join(caseDir, `checkpoints/${String(stageIdx + 1).padStart(2, '0')}-${stage}.json.tmp`)),
        stage_artifact_exists: existsSync(join(caseDir, 'artifacts', `${stage}.json`)),
        stage_checkpoint_exists: existsSync(join(caseDir, checkpointRel)),
        checkpoint_files: existsSync(join(caseDir, 'checkpoints'))
          ? readdirSync(join(caseDir, 'checkpoints')).filter((name) => /^\d\d-[a-z_]+\.json$/.test(name)).sort()
          : [],
      };
    }

    const resumeArgs = ['--worker', '--run-dir', caseDir, '--resume', '--auto-approve'];
    log(`$ ${displayCommand(resumeArgs)}`);
    const resumeProc = runWorkerProcess(resumeArgs);
    log(`  resume@${stage} exit=${resumeProc.exit_code} status=${resumeProc.json?.status ?? 'n/a'}`);

    let verify = { ok: false, problems: ['killed run missing'], checkpoints: [] };
    let resumedStatus = null;
    if (existsSync(join(caseDir, 'run.json'))) {
      verify = verifyRunChain(caseDir);
      resumedStatus = getStatus(caseDir);
    }
    const comparison = reference && existsSync(join(caseDir, 'run.json'))
      ? compareRunDirs(referenceDir, caseDir)
      : { compared_files: 0, identical: false, differences: [{ path: '*', reason: 'run_missing' }], left_files: 0, right_files: 0 };

    const checks = [];
    const check = (id, pass, detail) => checks.push({ id, pass: Boolean(pass), detail });
    const expectedPrefix = STAGES.slice(0, stageIdx);
    check('kill_exit_86', killProc.exit_code === KILL_EXIT_CODE && killProc.json?.killed === true && killProc.json?.code === 'KILLED_AT_STAGE',
      `exit=${killProc.exit_code} code=${killProc.json?.code ?? 'n/a'}`);
    check('prefix_complete', afterKill !== null
      && JSON.stringify(afterKill.completed_stages) === JSON.stringify(expectedPrefix)
      && afterKill.next_stage === stage
      && (stageIdx === 0
        ? afterKill.head === null || afterKill.head === '0'.repeat(64)
        : afterKill.head === refVerify.checkpoints?.[stageIdx - 1]?.checkpoint_hash),
      `completed=[${(afterKill?.completed_stages ?? []).join(',')}] next=${afterKill?.next_stage ?? 'n/a'}`);
    check('only_partial_leftovers', Boolean(leftovers)
      && leftovers.partial_exists
      && leftovers.tmp_exists
      && leftovers.stage_artifact_exists === false
      && leftovers.stage_checkpoint_exists === false
      && leftovers.checkpoint_files.length === stageIdx,
      leftovers
        ? `partial=${leftovers.partial_exists} tmp=${leftovers.tmp_exists} artifact=${leftovers.stage_artifact_exists} stage_checkpoint=${leftovers.stage_checkpoint_exists} checkpoints=${leftovers.checkpoint_files.length}/${stageIdx}`
        : 'no state after kill');
    check('resume_exit_0', resumeProc.exit_code === 0 && resumeProc.json?.ok === true && resumeProc.json?.status === 'complete',
      `exit=${resumeProc.exit_code} status=${resumeProc.json?.status ?? 'n/a'}`);
    check('chain_verified_complete', verify.ok === true && resumedStatus?.status === 'complete' && resumedStatus?.completed_stages?.length === STAGES.length,
      verify.ok ? 'verifyRunChain ok' : (verify.problems ?? []).join('; '));
    check('head_and_digest_equal_reference', verify.head === reference?.head && verify.final_digest === reference?.final_digest,
      `head=${String(verify.head).slice(0, 16)}… digest=${String(verify.final_digest).slice(0, 16)}…`);
    check('all_files_identical', comparison.identical === true && comparison.compared_files > 0,
      `${comparison.compared_files} files compared, ${comparison.differences.length} differences`);

    const passed = checks.every((entry) => entry.pass);
    cases.push({
      kill_stage: stage,
      stage_index: stageIdx,
      dir: `kill-${stage}`,
      passed,
      kill: { command: killProc.command, exit_code: killProc.exit_code, worker: killProc.json, stderr: killProc.stderr || null },
      after_kill: afterKill,
      leftovers,
      resume: { command: resumeProc.command, exit_code: resumeProc.exit_code, worker: resumeProc.json, stderr: resumeProc.stderr || null },
      resumed_status: resumedStatus,
      verify,
      head: verify.head,
      final_digest: verify.final_digest,
      comparison,
      checks,
    });
    log(`  case@${stage} passed=${passed} files=${comparison.compared_files} diffs=${comparison.differences.length} digest=${verify.final_digest}`);
  }

  const checksTotal = cases.reduce((sum, entry) => sum + entry.checks.length, 0) + 1;
  const checksPassed = cases.reduce((sum, entry) => sum + entry.checks.filter((c) => c.pass).length, 0) + (refVerify.ok ? 1 : 0);
  const casesPassed = cases.filter((entry) => entry.passed).length;
  const verdict = refVerify.ok && casesPassed === cases.length && cases.length > 0 ? 'PASS' : 'FAIL';
  const report = {
    schema: REPORT_SCHEMA,
    generated_at: new Date().toISOString(),
    elapsed_ms: Date.now() - startedMs,
    command: displayCommand(process.argv.slice(2)),
    verdict,
    kill_stages_requested: requested,
    reference,
    cases,
    summary: {
      cases_total: cases.length,
      cases_passed: casesPassed,
      checks_total: checksTotal,
      checks_passed: checksPassed,
      verdict,
      reference_verified: refVerify.ok === true,
    },
    notes: [
      'For each stage the worker process is killed before that stage (exit 86): the stage artifact exists only as a *.partial.json, a truncated checkpoint *.tmp is left behind, and no checkpoint exists for that stage.',
      'Each case is resumed in a new worker process and compared byte-for-byte against the clean reference run (run.json, artifacts, decision logs, checkpoints, approval, SVG assets, preview, run-report.json).',
      'All runs use the deterministic clock and local-only stage handlers: zero paid calls, zero external network calls. Output is a local SVG storyboard preview, not an exported MP4.',
    ],
  };
  const reportPath = join(out, 'recovery-report.json');
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  log(`recovery matrix verdict=${verdict} cases=${casesPassed}/${cases.length} checks=${checksPassed}/${checksTotal}`);
  log(`report: ${reportPath}`);
  return report;
}

function printSummary(report, outDir) {
  process.stdout.write(`Director recovery matrix (RQ-303): ${report.verdict}\n`);
  process.stdout.write(`  reference: exit ${report.reference?.exit_code ?? 'n/a'}, verify ${report.reference?.verify?.ok ? 'ok' : 'FAILED'}, files ${report.reference?.file_count ?? 0}, digest ${report.reference?.final_digest ?? 'n/a'}\n`);
  for (const entry of report.cases) {
    const files = entry.comparison?.compared_files ?? 0;
    const diffs = entry.comparison?.differences?.length ?? 0;
    process.stdout.write(`  kill @ ${entry.kill_stage.padEnd(10)} kill_exit=${entry.kill.exit_code} resume_exit=${entry.resume.exit_code} verify=${entry.verify?.ok ? 'ok' : 'FAIL'} files=${files} diffs=${diffs} -> ${entry.passed ? 'PASS' : 'FAIL'}\n`);
    for (const check of entry.checks.filter((c) => !c.pass)) process.stdout.write(`      FAILED ${check.id}: ${check.detail}\n`);
  }
  process.stdout.write(`  summary  : cases ${report.summary.cases_passed}/${report.summary.cases_total}, checks ${report.summary.checks_passed}/${report.summary.checks_total}\n`);
  process.stdout.write(`  report   : ${resolve(outDir, 'recovery-report.json')}\n`);
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === resolve(SELF).toLowerCase()) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n${helpText()}\n`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(`${helpText()}\n`);
    process.exit(0);
  }
  try {
    const out = resolve(opts.out ?? DEFAULT_OUT);
    const report = runRecoveryMatrix({ ...opts, out });
    printSummary(report, out);
    process.exit(report.verdict === 'PASS' ? 0 : 1);
  } catch (error) {
    process.stderr.write(`recovery matrix could not run: ${error?.stack ?? error}\n`);
    process.exit(1);
  }
}
