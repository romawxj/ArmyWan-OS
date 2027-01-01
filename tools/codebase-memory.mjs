#!/usr/bin/env node
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  queryGraphWithFallback,
  resolveCbmBinary,
  traceCallers,
} from '../packages/codebase-memory/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [command = 'help', value] = process.argv.slice(2);
const cbm = resolveCbmBinary();
const limit = Number(process.env.ARMYWAN_CBM_LIMIT || 20);

if (command === 'query') {
  if (!value) {
    console.error('Usage: node tools/codebase-memory.mjs query <symbol>');
    process.exit(2);
  }
  const out = queryGraphWithFallback({ symbol: value, repoRoot: ROOT, binaryPath: cbm, limit });
  console.log(JSON.stringify(out, null, 2));
  if (out.mode === 'fallback' && out.detail) console.error(`graph unavailable: ${out.reason}; ${out.detail}`);
} else if (command === 'trace') {
  if (!value) {
    console.error('Usage: node tools/codebase-memory.mjs trace <functionName>');
    process.exit(2);
  }
  try {
    console.log(JSON.stringify(traceCallers({ functionName: value, repoRoot: ROOT, binaryPath: cbm, limit }), null, 2));
  } catch (error) {
    console.error(`call-graph unavailable: ${error.message}`);
    console.error(`fallback: node tools/codebase-memory.mjs query ${value}`);
    process.exitCode = 1;
  }
} else if (command === 'index') {
  const run = spawnSync(cbm, [
    'cli', '--json', 'index_repository',
    '--repo-path', ROOT,
    '--mode', 'full',
    '--persistence', 'false',
    '--name', 'armywan-os',
  ], { cwd: ROOT, stdio: 'inherit', timeout: 180000, windowsHide: true });
  if (run.error) console.error(`index failed: ${run.error.message}`);
  process.exitCode = run.status ?? 1;
} else {
  console.log([
    'Usage: node tools/codebase-memory.mjs <command>',
    '  query <symbol>         Search exact symbol; falls back to local text search.',
    '  trace <functionName>   Find inbound callers and test callers.',
    '  index                  Re-index this repository (no repo artifact written).',
  ].join('\n'));
}
