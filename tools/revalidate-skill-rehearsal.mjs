#!/usr/bin/env node
/**
 * Re-apply the current pure rehearsal contract to the already recorded model
 * output. This makes no provider call and never edits model_output.
 *
 * Attempt 01 is preserved byte-for-byte next to the revalidated record. This
 * is needed because the first validator used a string-only `present` check,
 * which incorrectly reported empty firewalled arrays and numeric duration as
 * missing. The Skill's emitted JSON was never changed.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePreflightRehearsal } from '../integrations/content-rehearsal/preflight-contract.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = resolve(ROOT, 'evidence', 'dsh-skill-rehearsal-20261230-01');
const CURRENT = resolve(DIR, 'verification.json');
const ATTEMPT = resolve(DIR, 'verification-attempt-01.json');
const TRACKED = resolve(ROOT, 'integrations', 'content-rehearsal', 'verification.json');
const sha = (text) => createHash('sha256').update(text).digest('hex');
if (!existsSync(CURRENT)) throw new Error('no recorded Skill rehearsal verification');
if (!existsSync(ATTEMPT)) writeFileSync(ATTEMPT, readFileSync(CURRENT));
const original = JSON.parse(readFileSync(ATTEMPT, 'utf8'));
const revalidated = structuredClone(original);
const validation = validatePreflightRehearsal(revalidated.model_output);
const checks = { ...revalidated.checks, output_passes_preflight_contract: validation.valid };
revalidated.checks = checks;
revalidated.passed = Object.values(checks).every(Boolean);
revalidated.validation_errors = validation.errors;
revalidated.contract_revalidation = {
  at: new Date().toISOString(),
  pure_contract: 'integrations/content-rehearsal/preflight-contract.mjs',
  recorded_first_attempt: 'evidence/dsh-skill-rehearsal-20261230-01/verification-attempt-01.json',
  recorded_first_attempt_sha256: `sha256:${sha(readFileSync(ATTEMPT))}`,
  model_output_unchanged_sha256: `sha256:${sha(JSON.stringify(revalidated.model_output))}`,
  reason: 'The first validator incorrectly treated empty arrays and numeric fields as missing. No model rerun and no model output edits were made.',
  provider_call_repeated: false,
};
const revalidatedBytes = `${JSON.stringify(revalidated, null, 2)}\n`;
writeFileSync(CURRENT, revalidatedBytes, 'utf8');
writeFileSync(TRACKED, revalidatedBytes, 'utf8');
console.log(JSON.stringify({
  passed: revalidated.passed,
  checks,
  validation_errors: revalidated.validation_errors,
  provider_call_repeated: false,
}, null, 2));
if (!revalidated.passed) process.exitCode = 1;
