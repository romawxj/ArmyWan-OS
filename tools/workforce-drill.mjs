#!/usr/bin/env node
/**
 * RQ-310 workforce drill CLI.
 *
 *   node tools/workforce-drill.mjs
 *   node tools/workforce-drill.mjs --out-dir evidence/v3/rq-310 --samples 30
 *   node tools/workforce-drill.mjs --json --quiet
 *
 * Runs entirely offline against local files. Trial records are deterministic
 * synthetic fixtures; no provider is called and no real billing is implied.
 * Exit code 0 only when every check passes.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SAMPLES_PER_ROLE,
  TRIAL_SAMPLE_BOUNDS,
} from '../packages/workforce/constants.mjs';
import { runWorkforceDrill, formatDrillSummary } from '../packages/workforce/drill.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const USAGE = [
  'Usage: node tools/workforce-drill.mjs [options]',
  '',
  'Options:',
  `  --out-dir <dir>   Evidence directory, relative to repo root (default evidence/v3/rq-310)`,
  `  --samples <n>     Synthetic trial records per role, ${TRIAL_SAMPLE_BOUNDS.min}-${TRIAL_SAMPLE_BOUNDS.max} (default ${DEFAULT_SAMPLES_PER_ROLE})`,
  '  --json            Print the full drill report JSON instead of the summary',
  '  --quiet           Suppress stdout (files and exit code are unaffected)',
  '  -h, --help        Show this help',
  '',
  'Checks: role profiles, assigned_roles + policy, advisor default-off gating,',
  'synthetic trial evidence validation, release flags (must stay false).',
  'Exits 0 only when all checks pass; 1 on any failed check or error.',
].join('\n');

function parseArgs(argv) {
  const args = { outDir: null, samples: null, json: false, quiet: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--json') {
      args.json = true;
    } else if (arg === '--quiet') {
      args.quiet = true;
    } else if (arg === '--out-dir') {
      const value = argv[i + 1];
      if (!value) throw new Error('--out-dir requires a directory value');
      args.outDir = value;
      i += 1;
    } else if (arg.startsWith('--out-dir=')) {
      args.outDir = arg.slice('--out-dir='.length);
      if (!args.outDir) throw new Error('--out-dir requires a directory value');
    } else if (arg === '--samples') {
      const value = argv[i + 1];
      if (value === undefined) throw new Error('--samples requires a number');
      args.samples = Number(value);
      i += 1;
    } else if (arg.startsWith('--samples=')) {
      args.samples = Number(arg.slice('--samples='.length));
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  if (args.samples !== null && !Number.isInteger(args.samples)) {
    throw new Error(`--samples must be an integer in [${TRIAL_SAMPLE_BOUNDS.min}, ${TRIAL_SAMPLE_BOUNDS.max}]`);
  }
  return args;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`workforce-drill: ${error.message}`);
    console.error('Run with --help for usage.');
    process.exitCode = 1;
    return;
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }

  const outDir = args.outDir
    ? path.resolve(REPO_ROOT, args.outDir)
    : path.join(REPO_ROOT, 'evidence', 'v3', 'rq-310');
  const samplesPerRole = args.samples ?? DEFAULT_SAMPLES_PER_ROLE;

  const result = await runWorkforceDrill({ outDir, samplesPerRole });
  const { report } = result;
  if (!args.quiet) {
    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDrillSummary(report));
      if (report.errors.length > 0) {
        console.log(`  errors (${report.errors.length}):`);
        for (const error of report.errors.slice(0, 20)) {
          console.log(`    - [${error.scope}] ${error.code}: ${error.message}`);
        }
        if (report.errors.length > 20) console.log(`    ... and ${report.errors.length - 20} more (see drill-report.json)`);
      }
    }
  }
  if (report.status !== 'PASS') process.exitCode = 1;
}

main().catch((error) => {
  console.error(`workforce-drill: unexpected failure: ${error?.stack ?? error}`);
  process.exitCode = 1;
});
