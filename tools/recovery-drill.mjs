#!/usr/bin/env node
// Isolated, local-only recovery drill. It never opens the live profile or the old repo.
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, rmSync, cpSync, writeFileSync, readFileSync, openSync, writeSync, fsyncSync, closeSync, statSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { ROOT, parseYamlFile } from './generate-registries.mjs';
import { Ledger } from '../core/ledger.mjs';
import { sha256Hex, canonical } from '../core/canonical.mjs';

const out = resolve(ROOT, process.argv[process.argv.indexOf('--out') + 1] || 'evidence/final-audit/FINAL-AUD-20261229-01/15-recovery-drill');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'active'), { recursive: true });
mkdirSync(join(out, 'backup'), { recursive: true });
mkdirSync(join(out, 'restored'), { recursive: true });
const policy = parseYamlFile('governance/registries/approval-matrix.yaml');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'der' });
const now = () => new Date('2026-12-29T12:00:00.000Z');
const dbPath = join(out, 'active', 'ledger.sqlite');
const backupPath = join(out, 'backup', 'ledger.sqlite');
const restoredPath = join(out, 'restored', 'ledger.sqlite');
const caseId = 'aw-recovery-drill';
let ledger = new Ledger({ dbPath, publicKey, approvalPolicy: policy, now });
ledger.createCase({ id: caseId, title: 'Recovery drill — isolated only', brief: 'Internal file recovery test; no customer, payment or publication.' });
ledger.beginExploration(caseId);
const pre = ledger.integrity();
const eventsBefore = ledger.verifyAudit().count;
ledger.close();
cpSync(dbPath, backupPath);
const manifest = { backup_file: 'backup/ledger.sqlite', sha256: sha256Hex(readFileSync(backupPath)), bytes: statSync(backupPath).size, source_integrity: pre, exported_at: now().toISOString(), contains_secrets: false, note: 'Ephemeral drill key only; no approval private key is persisted.' };
writeFileSync(join(out, 'backup', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// Corrupt the live copy, then prove the gate fails instead of silently accepting it.
const fd = openSync(dbPath, 'r+');
writeSync(fd, Buffer.alloc(64, 0), 0, 64, 0);
fsyncSync(fd); closeSync(fd);
let corruptionDetected = false; let corruptionError = null;
try {
  const broken = new Ledger({ dbPath, publicKey, approvalPolicy: policy, now });
  try { broken.integrity(); } finally { broken.close(); }
} catch (error) { corruptionDetected = true; corruptionError = { code: error.code ?? 'SQLITE_OPEN_ERROR', message: error.message }; }
if (!corruptionDetected) throw new Error('corruption drill failed: damaged database was not rejected');

// Restore only into a fresh copy, check manifest hash first.
function restoreTo(target) {
  const source = readFileSync(backupPath);
  if (sha256Hex(source) !== manifest.sha256) throw new Error('backup manifest hash mismatch');
  writeFileSync(target, source);
  if (sha256Hex(readFileSync(target)) !== manifest.sha256) throw new Error('restored hash mismatch');
}
restoreTo(restoredPath);
let restored = new Ledger({ dbPath: restoredPath, publicKey, approvalPolicy: policy, now });
const afterRestore = restored.integrity();
const restoredCase = restored.getCase(caseId);
if (restoredCase.phase !== 'exploring') throw new Error('restored phase mismatch');
// Simulate a later uncommitted-to-backup change, then roll back to the verified backup.
restored.createCase({ id: 'aw-after-backup', title: 'Post-backup scratch case', brief: 'Will be removed by rollback.' });
restored.close();
restoreTo(restoredPath);
restored = new Ledger({ dbPath: restoredPath, publicKey, approvalPolicy: policy, now });
const afterRollback = restored.integrity();
const countAfterRollback = restored.countCases();
restored.close();
if (countAfterRollback !== 1) throw new Error('rollback did not return to snapshot');
if (afterRestore.audit.count !== eventsBefore || afterRollback.audit.count !== eventsBefore) throw new Error('audit count changed unexpectedly');
const report = { schema: 'armywan.recovery-drill.v1', result: 'PASS', scope: 'isolated_file_restore_only', live_profile_touched: false, backup_manifest: manifest, corruption: { detected: corruptionDetected, error: corruptionError, source_file_after_injection: 'active/ledger.sqlite (intentionally damaged)' }, restore: { target: 'restored/ledger.sqlite', sha256_matches_manifest: true, sqlite_integrity: afterRestore.sqlite, audit_valid: afterRestore.audit.valid, audit_events: afterRestore.audit.count, phase: restoredCase.phase }, rollback: { target: 'restored/ledger.sqlite', sqlite_integrity: afterRollback.sqlite, audit_valid: afterRollback.audit.valid, audit_events: afterRollback.audit.count, case_count: countAfterRollback, note: 'Post-backup scratch change removed by restoring verified backup.' } };
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, result: report.result, corruption_detected: corruptionDetected, restored_audit: report.restore.audit_events, rollback_cases: countAfterRollback, out: '15-recovery-drill/report.json' }));
