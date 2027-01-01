#!/usr/bin/env node
// ArmyWan v3 compliance preflight CLI (RQ-307).
// Thin wrapper over packages/compliance so a skill run can gate a draft before publishing.
//
// Usage:
//   node skills/armywan-content-preflight/scripts/compliance-preflight.mjs --input copy.json
//   ... --input copy.json --rewrite --out evidence/v3/rq-307/my-rewrite.json
//   ... --input -            (read JSON from stdin)
//
// Exit codes: 0 = approval allowed (APPROVED or APPROVED_WITH_WARNINGS),
//             1 = BLOCK (approval denied), 2 = usage / input / policy error.

import { readFileSync, writeFileSync } from 'node:fs';
import { rewriteAndRecheck, runPreflight } from '../../../packages/compliance/index.mjs';

function usage() {
  return [
    'usage: node skills/armywan-content-preflight/scripts/compliance-preflight.mjs --input <file|-> [--rewrite] [--out <file>] [--now <iso>]',
    '',
    'Input JSON: { "platform": "...", "content": { "title", "script": [], "subtitles": [], "cover_copy", "caption"? }, "state": { "ai_generated", "ai_label_declared", "commercial", "ad_label_present" } }',
    'Exit codes: 0 allowed, 1 BLOCK, 2 usage/input error.',
  ].join('\n');
}

function parseArgs(argv) {
  const args = { input: null, out: null, rewrite: false, now: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--input') { args.input = argv[i + 1]; i += 1; }
    else if (a === '--out') { args.out = argv[i + 1]; i += 1; }
    else if (a === '--now') { args.now = argv[i + 1]; i += 1; }
    else if (a === '--rewrite') args.rewrite = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!args.help && !args.input) throw new Error('--input is required');
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n${usage()}`);
    process.exit(2);
  }
  if (args.help) {
    console.log(usage());
    return;
  }

  let raw;
  try {
    const text = args.input === '-' ? readFileSync(0, 'utf8') : readFileSync(args.input, 'utf8');
    raw = JSON.parse(text);
  } catch (err) {
    console.error(`cannot read input JSON: ${err.message}`);
    process.exit(2);
  }

  let output;
  let exitCode;
  let summaryLine;
  try {
    const opts = args.now ? { now: args.now } : {};
    if (args.rewrite) {
      const cycle = rewriteAndRecheck(raw, opts);
      output = cycle;
      exitCode = cycle.after.approval.allowed ? 0 : 1;
      summaryLine = `after: ${cycle.after.verdict} ${JSON.stringify(cycle.after.counts)} approval=${cycle.after.approval.decision} rounds=${cycle.rounds} changes=${cycle.changes.length}`;
    } else {
      const report = runPreflight(raw, opts);
      output = report;
      exitCode = report.approval.allowed ? 0 : 1;
      summaryLine = `report: ${report.verdict} ${JSON.stringify(report.counts)} approval=${report.approval.decision} rules=${report.rules_evaluated}`;
    }
  } catch (err) {
    console.error(`preflight failed: ${err.code ?? err.name}: ${err.message}`);
    if (err.issues) console.error(JSON.stringify(err.issues, null, 2));
    process.exit(2);
  }

  const text = `${JSON.stringify(output, null, 2)}\n`;
  if (args.out) {
    writeFileSync(args.out, text, 'utf8');
    console.error(`${summaryLine}; written ${args.out}`);
  } else {
    process.stdout.write(text);
    console.error(summaryLine);
  }
  process.exit(exitCode);
}

try {
  main();
} catch (err) {
  console.error(err?.stack ?? String(err));
  process.exit(2);
}
