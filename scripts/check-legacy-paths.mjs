#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { runLegacyMergeGate } from '../packages/recovery/legacy-paths.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
try {
  const result = runLegacyMergeGate({ root });
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({ ok: false, code: error.code ?? 'LEGACY_GATE_ERROR', message: error.message, details: error.details ?? null }, null, 2));
  process.exitCode = 2;
}
