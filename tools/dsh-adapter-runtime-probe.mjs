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
const BASE = resolve(ROOT, 'var', 'dsh-adapter-runtime');
const PLUGIN = relative(BASE, resolve(ROOT, 'integrations', 'dsh-adapter', 'index.mjs')).replaceAll('\\', '/');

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

  for (const name of ['pre', 'post', 'closed']) {
    writeFileSync(resolve(BASE, `${name}.patch.yml`), patch(c.id, `${name}.sqlite`, `${name}-probe.json`), 'utf8');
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
    root: 'var/dsh-adapter-runtime',
    caseId: c.id,
    actor: 'runtime-operator',
    ephemeral_keys: true,
    fixture_kind: 'internal_drill_only',
    snapshots: ['pre', 'post', 'closed'].map(inspect),
  };
  writeFileSync(resolve(BASE, 'fixture-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  writeFileSync(resolve(BASE, 'README.txt'), [
    'Isolated real-DSH adapter probe (run from E:\\ArmyWan).',
    'Set DSH_HOME=E:\\ArmyWan\\var\\dsh-adapter-runtime\\home and ELECTRON_RUN_AS_NODE=1.',
    'For each name in pre, post, closed run:',
    '  "<DSH_EXE>" "$env:DSH_INSTALL_DIR/lib/bin.js" --profile armywan-runtime --patch "var/dsh-adapter-runtime/<name>.patch.yml"',
    'Then inspect var/dsh-adapter-runtime/<name>-probe.json.',
    '',
  ].join('\n'), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
} finally {
  fx.ledger.close();
}
