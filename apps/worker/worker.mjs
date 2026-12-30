#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createRuntime } from '../runtime/index.mjs';

/**
 * Short-lived case worker: open the transactional DB, run one case (or a
 * passed list), flush events/checkpoints, exit.  Long-lived daemons are not
 * required for role workers.
 */
export async function runWorker({ dbPath, caseId, handlers, root, now, poolLimits }) {
  if (!dbPath) throw new Error('worker requires --db');
  if (!Array.isArray(caseId) || caseId.length === 0) throw new Error('worker requires at least one --case');
  const runtime = createRuntime({ root, dbPath, handlers, now, poolLimits });
  try {
    const results = await runtime.engine.runCases(caseId);
    return { ok: results.every((r) => r.status === 'completed' || r.status === 'waiting_approval' || r.status === 'paused'), results, audit: Object.fromEntries(caseId.map((id) => [id, runtime.engine.verifyAudit(id)])) };
  } finally { runtime.close(); }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { db: { type: 'string' }, case: { type: 'string', multiple: true }, handlers: { type: 'string' }, root: { type: 'string' } } });
  const handlers = values.handlers ? (await import(pathToFileURL(resolve(values.handlers)).href)).handlers : {};
  try {
    const result = await runWorker({ dbPath: values.db, caseId: values.case ?? [], handlers, root: values.root ? resolve(values.root) : undefined });
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.ok ? 0 : 2;
  } catch (error) { process.stderr.write(`${error.code ?? 'WORKER_ERROR'}: ${error.message}\n`); process.exitCode = 1; }
}
