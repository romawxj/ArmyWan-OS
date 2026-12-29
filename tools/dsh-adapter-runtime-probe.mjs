#!/usr/bin/env node
/**
 * Materialize a three-state, disposable ArmyWan ledger under ignored var/ for
 * an isolated real-DSH guard probe. No live profile or production database is
 * touched. The receipt keys are ephemeral and the staged cases are internal
 * drills, not founder production approvals.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fixture, lockAndBaseline, gateTokens } from '../tests/helpers.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const PROBE_SUBDIR = process.env.ARMYWAN_DSH_PROBE_SUBDIR ?? 'dsh-adapter-runtime';
if (!/^[a-z0-9][a-z0-9.-]*$/i.test(PROBE_SUBDIR)) {
  throw new Error('ARMYWAN_DSH_PROBE_SUBDIR must be one safe directory name below var/');
}
const BASE = resolve(ROOT, 'var', PROBE_SUBDIR);
const PLUGIN = relative(BASE, resolve(ROOT, 'integrations', 'dsh-adapter', 'index.mjs')).replaceAll('\\', '/');
const EXECUTOR_PLUGIN = relative(BASE, resolve(ROOT, 'integrations', 'dsh-adapter', 'executor-probe.mjs')).replaceAll('\\', '/');
const BUILTIN_PLUGIN = relative(BASE, resolve(ROOT, 'integrations', 'dsh-adapter', 'builtin-probe.mjs')).replaceAll('\\', '/');

function snapshot(ledger, from, to) {
  // WAL commits live beside the main SQLite file; checkpoint before copying so
  // each staged database is a self-contained snapshot of that exact state.
  ledger.db.exec('PRAGMA wal_checkpoint(FULL);');
  copyFileSync(from, to);
  for (const suffix of ['-wal', '-shm']) rmSync(to + suffix, { force: true });
}

function patch(caseId, dbName, probeName) {
  // JSON strings are valid YAML scalars and avoid Windows backslash escaping.
  return [
    '- insert:',
    '    - id: armywan-dsh-adapter-probe',
    `      name: ${JSON.stringify(PLUGIN)}`,
    '      config:',
    `        dbPath: ${JSON.stringify(resolve(BASE, dbName).replaceAll('\\', '/'))}`,
    `        caseId: ${JSON.stringify(caseId)}`,
    '        actor: runtime-operator',
    `        probePath: ${JSON.stringify(resolve(BASE, probeName).replaceAll('\\', '/'))}`,
    '',
  ].join('\n');
}

function executorPatch(caseId, dbName, phase) {
  return [
    '- insert:',
    '    - id: armywan-dsh-adapter-executor-probe',
    `      name: ${JSON.stringify(EXECUTOR_PLUGIN)}`,
    '      config:',
    `        dbPath: ${JSON.stringify(resolve(BASE, dbName).replaceAll('\\', '/'))}`,
    `        caseId: ${JSON.stringify(caseId)}`,
    '        actor: runtime-operator',
    `        markerPath: ${JSON.stringify(resolve(BASE, `${phase}-executor-marker.jsonl`).replaceAll('\\', '/'))}`,
    `        resultPath: ${JSON.stringify(resolve(BASE, `${phase}-executor-result.json`).replaceAll('\\', '/'))}`,
    `        nonce: ${JSON.stringify(`armywan-${phase}-executor-probe`)}`,
    '',
  ].join('\n');
}

function builtinPatch(caseId, dbName, phase, kind, toolName, toolArguments, targetPath) {
  return [
    // sdk-minimal enables only readImage. Enable the real read/write built-ins
    // for this disposable environment; no production profile is modified.
    '- id: tool-fs',
    '  config:',
    '    read: true',
    '    readImage: false',
    '    write: true',
    '    edit: true',
    '    applyPatch: false',
    '- insert:',
    '    - id: armywan-dsh-adapter-builtin-probe',
    `      name: ${JSON.stringify(BUILTIN_PLUGIN)}`,
    '      config:',
    `        dbPath: ${JSON.stringify(resolve(BASE, dbName).replaceAll('\\', '/'))}`,
    `        caseId: ${JSON.stringify(caseId)}`,
    '        actor: runtime-operator',
    `        targetPath: ${JSON.stringify(resolve(BASE, targetPath).replaceAll('\\', '/'))}`,
    `        resultPath: ${JSON.stringify(resolve(BASE, `${phase}-builtin-${kind}-result.json`).replaceAll('\\', '/'))}`,
    `        toolName: ${JSON.stringify(toolName)}`,
    `        toolArguments: ${JSON.stringify(toolArguments)}`,
    '',
  ].join('\n');
}

if (!existsSync(resolve(ROOT, 'var'))) mkdirSync(resolve(ROOT, 'var'));
rmSync(BASE, { recursive: true, force: true });
mkdirSync(BASE, { recursive: true });

const dbPath = resolve(BASE, 'working.sqlite');
const fx = fixture({ dbPath });
try {
  const c = lockAndBaseline(fx);
  snapshot(fx.ledger, dbPath, resolve(BASE, 'pre.sqlite'));
  fx.ledger.dispatch(c.id, { tokens: gateTokens(fx, c.subject, c.id), subject: c.subject, actor: 'runtime-operator' });
  snapshot(fx.ledger, dbPath, resolve(BASE, 'post.sqlite'));
  fx.ledger.closeCase(c.id);
  snapshot(fx.ledger, dbPath, resolve(BASE, 'closed.sqlite'));

  const readControl = resolve(BASE, 'builtin-read-control.txt');
  writeFileSync(readControl, 'armywan-read-control-line\n', 'utf8');
  for (const name of ['pre', 'post', 'closed']) {
    writeFileSync(resolve(BASE, `${name}.patch.yml`), patch(c.id, `${name}.sqlite`, `${name}-probe.json`), 'utf8');
    writeFileSync(resolve(BASE, `${name}-executor.patch.yml`), executorPatch(c.id, `${name}.sqlite`, name), 'utf8');
    const writeTarget = resolve(BASE, `${name}-builtin-write.txt`);
    const writeArguments = { file_path: writeTarget.replaceAll('\\', '/'), content: `armywan-${name}-builtin-write\n` };
    writeFileSync(resolve(BASE, `${name}-builtin-write.patch.yml`),
      builtinPatch(c.id, `${name}.sqlite`, name, 'write', 'write', writeArguments, writeTarget), 'utf8');
    const readArguments = { file_path: readControl.replaceAll('\\', '/'), offset: 1, limit: 20 };
    writeFileSync(resolve(BASE, `${name}-builtin-read.patch.yml`),
      builtinPatch(c.id, `${name}.sqlite`, name, 'read', 'read', readArguments, 'builtin-read-control.txt'), 'utf8');
  }

  const inspect = (name) => {
    const db = new DatabaseSync(resolve(BASE, `${name}.sqlite`), { readOnly: true });
    try {
      const row = db.prepare('SELECT c.phase, (SELECT COUNT(*) FROM dispatches d WHERE d.case_id = c.id) AS dispatches FROM cases c').get();
      return { snapshot: name, phase: row.phase, dispatches: row.dispatches };
    } finally { db.close(); }
  };
  const summary = {
    schema: 'armywan.dsh-adapter-fixtures.v1',
    root: `var/${PROBE_SUBDIR}`,
    caseId: c.id,
    actor: 'runtime-operator',
    ephemeral_keys: true,
    fixture_kind: 'internal_drill_only',
    snapshots: ['pre', 'post', 'closed'].map(inspect),
    builtin_tool_probes: ['read', 'write'],
  };
  writeFileSync(resolve(BASE, 'fixture-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  const probeRel = `var/${PROBE_SUBDIR}`;
  writeFileSync(resolve(BASE, 'README.txt'), [
    `Isolated real-DSH adapter probe (run from ${ROOT}).`,
    `Set DSH_HOME=${resolve(BASE, 'home')} and ELECTRON_RUN_AS_NODE=1.`,
    'For each name in pre, post, closed run:',
    `  "<DSH_EXE>" "$env:DSH_INSTALL_DIR/lib/bin.js" --profile armywan-runtime --patch "${probeRel}/<name>.patch.yml"`,
    `Then inspect ${probeRel}/<name>-probe.json.`,
    'For the real executor pipeline (not a model request), run each name in pre, post, closed with:',
    `  "<DSH_EXE>" "$env:DSH_INSTALL_DIR/lib/bin.js" --profile armywan-runtime --patch "${probeRel}/<name>-executor.patch.yml"`,
    `Then inspect ${probeRel}/<name>-executor-result.json and <name>-executor-marker.jsonl.`,
    'A marker line appears only for the authorized post-dispatch call.',
    'For the built-in DSH read and write tools through ctx.tools.execute (not a model request), run each name in pre, post, closed with:',
    `  "<DSH_EXE>" "$env:DSH_INSTALL_DIR/lib/bin.js" --profile armywan-runtime --patch "${probeRel}/<name>-builtin-write.patch.yml"`,
    `  "<DSH_EXE>" "$env:DSH_INSTALL_DIR/lib/bin.js" --profile armywan-runtime --patch "${probeRel}/<name>-builtin-read.patch.yml"`,
    `Then inspect ${probeRel}/<name>-builtin-{write,read}-result.json.`,
    'Expected: read succeeds in all phases; write fails closed pre/closed and creates only post-builtin-write.txt after dispatch.',
    '',
  ].join('\n'), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
} finally {
  fx.ledger.close();
}
