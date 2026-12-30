#!/usr/bin/env node
/**
 * Derive a stable fingerprint from a deliberately sanitized DSH settings export.
 *
 * Usage:
 *   node integrations/dsh-settings/fingerprint.mjs --input <sanitized.json> [--out <fingerprint.json>]
 *
 * The input must follow `armywan.dsh-effective-settings.sanitized-export.v1`.
 * Secret-like fields and values are rejected before any output is written.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, fingerprintEffective, writeJsonFile } from './lib.mjs';

const args = process.argv.slice(2);
const argOf = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const input = argOf('--input');
if (!input) {
  console.error('Usage: node integrations/dsh-settings/fingerprint.mjs --input <sanitized.json> [--out <fingerprint.json>]');
  process.exit(2);
}
try {
  const record = JSON.parse(readFileSync(resolve(ROOT, input), 'utf8'));
  const result = fingerprintEffective(record);
  const out = argOf('--out');
  if (out) writeJsonFile(resolve(ROOT, out), result);
  else writeFileSync(process.stdout.fd, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
} catch (error) {
  console.error(`FINGERPRINT_REJECTED: ${error.message}`);
  process.exitCode = 2;
}
