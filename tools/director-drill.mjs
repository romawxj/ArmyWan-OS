#!/usr/bin/env node
// RQ-303 end-to-end drill: one clean seven-stage run + one kill-at-stage / resume run.
//
//   node tools/director-drill.mjs                          # clean run + kill@compose + resume
//   node tools/director-drill.mjs --kill-stage assets      # same, but kill before assets
//   node tools/director-drill.mjs --resume --run-dir DIR   # resume an interrupted run directory
//   node tools/director-drill.mjs --out some/dir
//
// The worker mode is internal: the drill spawns itself as a child process so the
// "kill" is a real process boundary (exit code 86, no checkpoint for that stage),
// not an in-process exception that a parent could accidentally swallow.
// Evidence lands in <out>/drill-report.json (plus <out>/clean, <out>/recovery/killed, <out>/run.log).

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DirectorError,
  DirectorKilledError,
  KILL_EXIT_CODE,
  STAGES,
  getStatus,
  readRun,
  resumeRun,
  runFresh,
  verifyRunChain,
} from '../packages/director/index.mjs';

export const SELF = fileURLToPath(import.meta.url);
export const REPO_ROOT = resolve(dirname(SELF), '..');
export const DEFAULT_OUT = resolve(REPO_ROOT, 'evidence', 'v3', 'rq-303');
export const DRILL_SCHEMA = 'armywan.director.drill-report.v1';

// ---------------------------------------------------------------------------
// small helpers (exported so tools/recovery-v3.mjs can reuse them)
// ---------------------------------------------------------------------------

export function sha256OfFile(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** Recursively list every file in a run directory as sorted {path, bytes, sha256}. */
export function listRunFiles(runDir) {
  const root = resolve(runDir);
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = relative(root, full).split(sep).join('/');
        out.push({ path: rel, bytes: statSync(full).size, sha256: sha256OfFile(full) });
      }
    }
  };
  if (existsSync(root)) walk(root);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * Compare two run directories byte-for-byte (all files, not only artifacts).
 * @returns {{compared_files:number, identical:boolean, differences:Array<{path:string, reason:string, left_sha256?:string, right_sha256?:string}>, left_files:number, right_files:number}}
 */
export function compareRunDirs(leftDir, rightDir) {
  const left = new Map(listRunFiles(leftDir).map((entry) => [entry.path, entry.sha256]));
  const right = new Map(listRunFiles(rightDir).map((entry) => [entry.path, entry.sha256]));
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort();
  const differences = [];
  for (const path of paths) {
    if (!left.has(path)) differences.push({ path, reason: 'missing_in_left', right_sha256: right.get(path) });
    else if (!right.has(path)) differences.push({ path, reason: 'missing_in_right', left_sha256: left.get(path) });
    else if (left.get(path) !== right.get(path)) {
      differences.push({ path, reason: 'hash_mismatch', left_sha256: left.get(path), right_sha256: right.get(path) });
    }
  }
  return {
    compared_files: paths.length,
    identical: differences.length === 0,
    differences,
    left_files: left.size,
    right_files: right.size,
  };
}

export function displayCommand(args) {
  return ['node', 'tools/director-drill.mjs', ...args]
    .map((part) => (/[\s"]/.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part))
    .join(' ');
}

export function parseArgs(argv) {
  const opts = {
    out: undefined,
    killStage: undefined,
    resume: false,
    worker: false,
    fresh: false,
    autoApprove: false,
    runDir: undefined,
    help: false,
  };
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
      case '--resume': opts.resume = true; break;
      case '--worker': opts.worker = true; break;
      case '--fresh': opts.fresh = true; break;
      case '--auto-approve': opts.autoApprove = true; break;
      case '--run-dir': opts.runDir = value(); break;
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

/** Spawn this script as a worker process. Returns exit code, stdout/stderr and parsed last JSON line. */
export function runWorkerProcess(args, { cwd = REPO_ROOT, timeout = 180_000 } = {}) {
  const res = spawnSync(process.execPath, [SELF, ...args], {
    cwd,
    encoding: 'utf8',
    timeout,
    env: { ...process.env },
  });
  const stdout = (res.stdout ?? '').trim();
  const stderr = (res.stderr ?? '').trim();
  const lines = stdout.split(/\r?\n/).filter(Boolean);
  let json = null;
  try {
    json = JSON.parse(lines[lines.length - 1]);
  } catch {
    json = null;
  }
  return {
    command: displayCommand(args),
    exit_code: res.status,
    signal: res.signal ?? null,
    stdout,
    stderr,
    json,
    spawn_error: res.error ? String(res.error.message ?? res.error) : null,
  };
}

/** Internal worker entry: run or resume one run directory, print one JSON line, set exit code. */
export function workerMain(opts) {
  const runDir = resolve(opts.runDir ?? '');
  if (!opts.runDir) throw new Error('worker requires --run-dir');
  try {
    let result;
    if (opts.fresh) {
      result = runFresh({
        runDir,
        killStage: opts.killStage ?? null,
        autoApprove: opts.autoApprove,
      });
    } else if (opts.resume) {
      result = resumeRun({ runDir, autoApprove: opts.autoApprove });
    } else {
      throw new Error('worker requires --fresh or --resume');
    }
    process.stdout.write(`${JSON.stringify({
      ok: true,
      mode: opts.fresh ? 'fresh' : 'resume',
      run_id: result.run_id,
      status: result.status,
      completed_stages: result.completed_stages,
      next_stage: result.next_stage,
      head: result.head,
    })}\n`);
    process.exitCode = result.status === 'complete' ? 0 : 2;
  } catch (error) {
    if (error instanceof DirectorKilledError) {
      process.stdout.write(`${JSON.stringify({
        ok: false,
        killed: true,
        code: error.code,
        stage: error.stage,
        runDir: error.details?.runDir ?? runDir,
      })}\n`);
      process.exitCode = KILL_EXIT_CODE;
      return;
    }
    const payload = error instanceof DirectorError
      ? error.toJSON()
      : { name: error?.name ?? 'Error', message: error?.message ?? String(error), code: undefined };
    process.stdout.write(`${JSON.stringify({ ok: false, killed: false, error: payload })}\n`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
// the drill
// ---------------------------------------------------------------------------

/**
 * Run the clean + kill/resume drill and write evidence under opts.out.
 * @returns {object} the drill report (also written to <out>/drill-report.json)
 */
export function runDrill(opts = {}) {
  const startedMs = Date.now();
  const out = resolve(opts.out ?? DEFAULT_OUT);
  const killStage = opts.killStage ?? 'compose';
  if (!STAGES.includes(killStage)) {
    throw new Error(`--kill-stage must be one of ${STAGES.join(', ')} (got "${killStage}")`);
  }
  mkdirSync(out, { recursive: true });
  const logPath = join(out, 'run.log');
  const log = (line) => appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, 'utf8');

  const cleanDir = join(out, 'clean');
  const killedDir = join(out, 'recovery', 'killed');
  rmSync(cleanDir, { recursive: true, force: true });
  rmSync(killedDir, { recursive: true, force: true });

  log(`drill start out=${out} kill_stage=${killStage}`);

  // 1) clean end-to-end run, spawned as its own process
  const cleanArgs = ['--worker', '--run-dir', cleanDir, '--fresh', '--auto-approve'];
  log(`$ ${displayCommand(cleanArgs)}`);
  const cleanProc = runWorkerProcess(cleanArgs);
  log(`clean worker exit=${cleanProc.exit_code} status=${cleanProc.json?.status ?? 'n/a'}`);
  if (cleanProc.stderr) log(`clean stderr: ${cleanProc.stderr.split(/\r?\n/).slice(-8).join(' | ')}`);

  let cleanVerify = { ok: false, problems: ['clean run directory missing'], checkpoints: [] };
  let cleanStatus = null;
  let cleanReport = null;
  let cleanRun = null;
  let cleanQa = null;
  let cleanProposal = null;
  let cleanAssets = null;
  let cleanCompose = null;
  let cleanManifest = [];
  if (existsSync(join(cleanDir, 'run.json'))) {
    cleanRun = readRun(cleanDir);
    cleanVerify = verifyRunChain(cleanDir);
    cleanStatus = getStatus(cleanDir);
    cleanQa = safeReadJson(join(cleanDir, 'artifacts', 'qa.json'));
    cleanProposal = safeReadJson(join(cleanDir, 'artifacts', 'proposal.json'));
    cleanAssets = safeReadJson(join(cleanDir, 'artifacts', 'assets.json'));
    cleanCompose = safeReadJson(join(cleanDir, 'artifacts', 'compose.json'));
    cleanManifest = listRunFiles(cleanDir);
  }

  // 2) kill run: fresh worker that dies right before killStage
  const killArgs = ['--worker', '--run-dir', killedDir, '--fresh', '--auto-approve', '--kill-stage', killStage];
  log(`$ ${displayCommand(killArgs)}`);
  const killProc = runWorkerProcess(killArgs);
  log(`kill worker exit=${killProc.exit_code} code=${killProc.json?.code ?? 'n/a'} stage=${killProc.json?.stage ?? 'n/a'}`);

  let afterKill = null;
  let killLeftovers = null;
  if (existsSync(join(killedDir, 'run.json'))) {
    afterKill = getStatus(killedDir);
    const stageIndex = STAGES.indexOf(killStage);
    const checkpointRel = `checkpoints/${String(stageIndex + 1).padStart(2, '0')}-${killStage}.json`;
    const partialRel = `artifacts/${killStage}.json.partial.json`;
    const tmpRel = `checkpoints/${String(stageIndex + 1).padStart(2, '0')}-${killStage}.json.tmp`;
    killLeftovers = {
      expected_partial: partialRel,
      partial_exists: existsSync(join(killedDir, partialRel)),
      expected_tmp: tmpRel,
      tmp_exists: existsSync(join(killedDir, tmpRel)),
      stage_artifact_exists: existsSync(join(killedDir, 'artifacts', `${killStage}.json`)),
      stage_checkpoint_exists: existsSync(join(killedDir, checkpointRel)),
      checkpoint_files: existsSync(join(killedDir, 'checkpoints'))
        ? readdirSync(join(killedDir, 'checkpoints')).filter((name) => /^\d\d-[a-z_]+\.json$/.test(name)).sort()
        : [],
      partial_json_valid: (() => {
        try {
          return Boolean(safeReadJson(join(killedDir, partialRel))?.stage === killStage);
        } catch {
          return false;
        }
      })(),
    };
  }

  // 3) resume the killed directory with a second process
  const resumeArgs = ['--worker', '--run-dir', killedDir, '--resume', '--auto-approve'];
  log(`$ ${displayCommand(resumeArgs)}`);
  const resumeProc = runWorkerProcess(resumeArgs);
  log(`resume worker exit=${resumeProc.exit_code} status=${resumeProc.json?.status ?? 'n/a'}`);

  let resumedStatus = null;
  let resumedVerify = { ok: false, problems: ['killed run directory missing'], checkpoints: [] };
  if (existsSync(join(killedDir, 'run.json'))) {
    resumedVerify = verifyRunChain(killedDir);
    resumedStatus = getStatus(killedDir);
  }
  const comparison = existsSync(join(cleanDir, 'run.json')) && existsSync(join(killedDir, 'run.json'))
    ? compareRunDirs(cleanDir, killedDir)
    : { compared_files: 0, identical: false, differences: [{ path: '*', reason: 'run_missing' }], left_files: 0, right_files: 0 };

  // 4) assertions → checks[]
  const stageIdx = STAGES.indexOf(killStage);
  const expectedPrefix = STAGES.slice(0, stageIdx);
  const checks = [];
  const check = (id, pass, detail) => checks.push({ id, pass: Boolean(pass), detail });

  check('clean_exit_0', cleanProc.exit_code === 0 && cleanProc.json?.ok === true && cleanProc.json?.status === 'complete',
    `exit=${cleanProc.exit_code} status=${cleanProc.json?.status ?? 'n/a'}`);
  check('clean_seven_stages', cleanStatus?.completed_stages?.length === STAGES.length && cleanStatus.status === 'complete',
    `completed=${(cleanStatus?.completed_stages ?? []).join(',') || 'none'}`);
  check('clean_chain_verified', cleanVerify.ok === true, cleanVerify.ok ? 'verifyRunChain ok' : (cleanVerify.problems ?? []).join('; '));
  check('clean_qa_pass', cleanQa?.verdict === 'PASS' && cleanQa.checks?.length === 11 && cleanQa.failed_checks?.length === 0,
    `verdict=${cleanQa?.verdict ?? 'n/a'} checks=${cleanQa?.checks?.length ?? 0} failed=${JSON.stringify(cleanQa?.failed_checks ?? null)}`);
  const estimate = cleanProposal?.cost_estimate;
  check('clean_zero_paid_external',
    estimate?.estimated_total_usd === 0
      && estimate?.paid_calls === 0
      && estimate?.external_calls === 0
      && estimate?.within_budget === true
      && cleanAssets?.total_cost_usd === 0
      && cleanAssets?.paid_calls === 0
      && cleanAssets?.external_calls === 0
      && cleanCompose?.total_cost_usd === 0
      && cleanCompose?.paid_calls === 0
      && cleanCompose?.external_calls === 0,
    `proposal est=${estimate?.estimated_total_usd ?? 'n/a'} paid=${estimate?.paid_calls ?? 'n/a'} external=${estimate?.external_calls ?? 'n/a'} within=${estimate?.within_budget ?? 'n/a'}; assets cost=${cleanAssets?.total_cost_usd ?? 'n/a'}; compose cost=${cleanCompose?.total_cost_usd ?? 'n/a'}`);
  check('kill_exit_code_86', killProc.exit_code === KILL_EXIT_CODE && killProc.json?.killed === true && killProc.json?.code === 'KILLED_AT_STAGE',
    `exit=${killProc.exit_code} code=${killProc.json?.code ?? 'n/a'}`);
  check('kill_prefix_complete', afterKill !== null
    && JSON.stringify(afterKill.completed_stages) === JSON.stringify(expectedPrefix)
    && afterKill.next_stage === killStage
    && (stageIdx === 0
      ? afterKill.head === null || afterKill.head === '0'.repeat(64)
      : afterKill.head === cleanVerify.checkpoints?.[stageIdx - 1]?.checkpoint_hash),
    `completed=[${(afterKill?.completed_stages ?? []).join(',')}] next=${afterKill?.next_stage ?? 'n/a'}`);
  check('kill_leftovers_only_partial', Boolean(killLeftovers)
    && killLeftovers.partial_exists
    && killLeftovers.tmp_exists
    && killLeftovers.partial_json_valid
    && killLeftovers.stage_artifact_exists === false
    && killLeftovers.stage_checkpoint_exists === false
    && killLeftovers.checkpoint_files.length === stageIdx,
    killLeftovers
      ? `partial=${killLeftovers.partial_exists} tmp=${killLeftovers.tmp_exists} artifact=${killLeftovers.stage_artifact_exists} stage_checkpoint=${killLeftovers.stage_checkpoint_exists} checkpoints=${killLeftovers.checkpoint_files.length}/${stageIdx}`
      : 'no post-kill state');
  check('resume_exit_0', resumeProc.exit_code === 0 && resumeProc.json?.ok === true && resumeProc.json?.status === 'complete',
    `exit=${resumeProc.exit_code} status=${resumeProc.json?.status ?? 'n/a'}`);
  check('resume_chain_verified', resumedVerify.ok === true && resumedStatus?.status === 'complete' && resumedStatus?.completed_stages?.length === STAGES.length,
    resumedVerify.ok ? 'verifyRunChain ok' : (resumedVerify.problems ?? []).join('; '));
  check('resume_head_equals_clean', resumedVerify.head === cleanVerify.head && resumedVerify.final_digest === cleanVerify.final_digest,
    `head=${String(resumedVerify.head).slice(0, 16)}… digest=${String(resumedVerify.final_digest).slice(0, 16)}…`);
  check('file_trees_identical', comparison.identical === true && comparison.compared_files > 0,
    `${comparison.compared_files} files compared, ${comparison.differences.length} differences`);

  const verdict = checks.every((entry) => entry.pass) ? 'PASS' : 'FAIL';
  const report = {
    schema: DRILL_SCHEMA,
    generated_at: new Date().toISOString(),
    elapsed_ms: Date.now() - startedMs,
    command: displayCommand(process.argv.slice(2)),
    run_id: cleanRun?.run_id ?? null,
    pipeline_id: cleanRun?.pipeline_id ?? null,
    verdict,
    checks,
    clean: {
      dir: 'clean',
      command: cleanProc.command,
      exit_code: cleanProc.exit_code,
      worker: cleanProc.json,
      stderr: cleanProc.stderr || null,
      status: cleanStatus,
      verify: cleanVerify,
      qa: cleanQa ? { verdict: cleanQa.verdict, checks_passed: cleanQa.checks.filter((c) => c.status === 'PASS').length, checks_total: cleanQa.checks.length, failed_checks: cleanQa.failed_checks } : null,
      final_digest: cleanVerify.final_digest,
      final_checkpoint_hash: cleanVerify.head,
      file_manifest: cleanManifest,
    },
    recovery: {
      kill_stage: killStage,
      kill: {
        dir: 'recovery/killed',
        command: killProc.command,
        exit_code: killProc.exit_code,
        worker: killProc.json,
        stderr: killProc.stderr || null,
      },
      after_kill: afterKill,
      leftovers: killLeftovers,
      resume: {
        command: resumeProc.command,
        exit_code: resumeProc.exit_code,
        worker: resumeProc.json,
        stderr: resumeProc.stderr || null,
      },
      resumed_status: resumedStatus,
      verify: resumedVerify,
      final_digest: resumedVerify.final_digest,
      final_checkpoint_hash: resumedVerify.head,
      comparison,
    },
    notes: [
      'The clean run and the kill/resume run are separate OS processes spawned by this drill; the killed worker exits with code 86 before writing any checkpoint for the kill stage.',
      'Hash comparison covers every file in the run directory (run.json, 7 artifacts, 7 decision logs, 7 checkpoints, approval, 4 SVG assets, preview SVG, run-report.json), not only the artifacts.',
      'The pipeline produces a local SVG storyboard preview; it does not export MP4 and makes no paid or external calls.',
    ],
  };
  const reportPath = join(out, 'drill-report.json');
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  log(`drill verdict=${verdict} clean_head=${cleanVerify.head} resumed_head=${resumedVerify.head} files=${comparison.compared_files} diffs=${comparison.differences.length}`);
  log(`report: ${reportPath}`);
  return report;
}

function printDrillSummary(report, outDir) {
  const { clean, recovery, checks } = report;
  const passed = checks.filter((entry) => entry.pass).length;
  process.stdout.write(`Director drill (RQ-303): ${report.verdict}  [${passed}/${checks.length} checks]\n`);
  process.stdout.write(`  clean run      : exit ${clean.exit_code}, stages ${clean.status?.completed_stages?.length ?? 0}/7, QA ${clean.qa?.verdict ?? 'n/a'} (${clean.qa?.checks_passed ?? 0}/${clean.qa?.checks_total ?? 0}), files ${clean.file_manifest?.length ?? 0}\n`);
  process.stdout.write(`  final digest   : ${clean.final_digest ?? 'n/a'}\n`);
  process.stdout.write(`  kill @ ${recovery.kill_stage.padEnd(9)}: exit ${recovery.kill.exit_code}, after kill completed [${(recovery.after_kill?.completed_stages ?? []).join(',')}], next ${recovery.after_kill?.next_stage ?? 'n/a'}\n`);
  process.stdout.write(`  resume         : exit ${recovery.resume.exit_code}, verify ${recovery.verify?.ok ? 'ok' : 'FAILED'}, digest ${recovery.final_digest ?? 'n/a'}\n`);
  process.stdout.write(`  files compared : ${recovery.comparison.compared_files}, differences ${recovery.comparison.differences.length}\n`);
  const failed = checks.filter((entry) => !entry.pass);
  for (const entry of failed) process.stdout.write(`  FAILED ${entry.id}: ${entry.detail}\n`);
  process.stdout.write(`  report         : ${resolve(outDir, 'drill-report.json')}\n`);
}

function helpText() {
  return [
    'Usage: node tools/director-drill.mjs [options]',
    '',
    'Runs one clean seven-stage director pipeline, then a kill-at-stage / resume drill,',
    'writing evidence and drill-report.json under <out> (default evidence/v3/rq-303).',
    '',
    'Options:',
    '  --out <dir>          evidence directory (default: evidence/v3/rq-303)',
    '  --kill-stage <name>  stage before which the worker is killed (default: compose)',
    '  --resume             standalone: resume the interrupted run given by --run-dir',
    '  --run-dir <dir>      with --resume: run directory to resume',
    '  --help               show this help',
    '',
    'Internal worker flags: --worker --fresh|--resume --run-dir <dir> [--kill-stage <name>] [--auto-approve]',
  ].join('\n');
}

// CLI entry (only when executed directly, not when imported by recovery-v3.mjs or tests)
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
  if (opts.worker) {
    workerMain(opts);
  } else if (opts.resume) {
    if (!opts.runDir) {
      process.stderr.write('--resume requires --run-dir <dir>\n');
      process.exit(2);
    }
    const proc = runWorkerProcess(['--worker', '--run-dir', resolve(opts.runDir), '--resume', '--auto-approve']);
    process.stdout.write(`${proc.stdout}\n`);
    if (proc.stderr) process.stderr.write(`${proc.stderr}\n`);
    process.exit(proc.exit_code ?? 1);
  } else {
    try {
      const out = resolve(opts.out ?? DEFAULT_OUT);
      const report = runDrill({ ...opts, out });
      printDrillSummary(report, out);
      process.exit(report.verdict === 'PASS' ? 0 : 1);
    } catch (error) {
      process.stderr.write(`director drill could not run: ${error?.stack ?? error}\n`);
      process.exit(1);
    }
  }
}
