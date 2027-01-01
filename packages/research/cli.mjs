#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadResearchPolicy,
  portalChannels,
  loadResearchPortalState,
  freshnessReport,
  validateResearchBrief,
  errorPayload,
  ResearchError,
  ERROR_CODES,
} from './index.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function usage() {
  return [
    'Usage: node packages/research/cli.mjs <command> [options]',
    '',
    'Commands:',
    '  channels [--root DIR]             Show the 14 read-only research channels and the read-only gate policy',
    '  portal-state [--root DIR] [--now ISO]',
    '                                    Portal-facing {channels, brief} state (tolerant, read-only)',
    '  freshness [--root DIR] [--now ISO]',
    '                                    Show registered knowledge sources and expired-brief refetch reminders',
    '  validate <brief.json> [--root DIR]',
    '                                    Validate a research brief against schema + consistency rules',
    '',
    'Options: --root DIR (default: repository root)  --now ISO (default: now)',
  ].join('\n');
}

function parseArgv(argv) {
  const options = { root: REPO_ROOT, now: undefined, positionals: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root') { options.root = resolve(argv[++i] ?? ''); }
    else if (arg === '--now') { options.now = argv[++i]; }
    else if (arg === '--help' || arg === '-h') { options.help = true; }
    else if (arg.startsWith('--')) throw new ResearchError(ERROR_CODES.BAD_INPUT, `unknown option: ${arg}`);
    else options.positionals.push(arg);
  }
  return options;
}

function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const options = parseArgv(rest);
  if (options.help) { process.stdout.write(`${usage()}\n`); return 0; }
  const now = options.now === undefined ? new Date() : new Date(options.now);
  if (options.now !== undefined && !Number.isFinite(now.getTime())) {
    throw new ResearchError(ERROR_CODES.BAD_INPUT, `--now is not a valid ISO date: ${options.now}`);
  }

  if (command === 'channels') {
    const policy = loadResearchPolicy({ root: options.root });
    process.stdout.write(`${JSON.stringify({
      schema: policy.schema,
      upstream: policy.upstream ?? null,
      read_only: policy.read_only,
      portal_channels: portalChannels(policy),
      channels: policy.channels.map((ch) => ({ id: ch.id, label: ch.label, level: ch.level, enabled: ch.enabled, read_only: ch.read_only, actions: ch.actions, login: ch.login, transport: ch.transport })),
      cloud_mcp: policy.cloud_mcp ?? null,
    }, null, 2)}\n`);
    return 0;
  }
  if (command === 'portal-state') {
    process.stdout.write(`${JSON.stringify(loadResearchPortalState({ root: options.root, now }), null, 2)}\n`);
    return 0;
  }
  if (command === 'freshness') {
    process.stdout.write(`${JSON.stringify(freshnessReport({ root: options.root, now }), null, 2)}\n`);
    return 0;
  }
  if (command === 'validate') {
    const file = options.positionals[0];
    if (!file) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'validate requires a brief JSON file path');
    const brief = JSON.parse(readFileSync(resolve(file), 'utf8'));
    const result = validateResearchBrief(brief, { root: options.root });
    process.stdout.write(`${JSON.stringify({ file, ...result }, null, 2)}\n`);
    return result.valid ? 0 : 1;
  }
  throw new ResearchError(ERROR_CODES.BAD_INPUT, `unknown command: ${command}`);
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`${JSON.stringify({ ok: false, error: errorPayload(err) }, null, 2)}\n`);
  process.exitCode = 1;
}
