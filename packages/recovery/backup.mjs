import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const quote = (path) => `'${resolve(path).replaceAll("'", "''")}'`;

/** Live, consistent SQLite backup (works with WAL mode) plus a checksum sidecar. */
export function backupDatabase(dbPath, backupPath) {
  mkdirSync(dirname(resolve(backupPath)), { recursive: true });
  if (existsSync(backupPath)) rmSync(backupPath);
  const db = new DatabaseSync(dbPath);
  try { db.exec(`VACUUM INTO ${quote(backupPath)}`); } finally { db.close(); }
  const meta = { backup: true, sha256: sha256(backupPath), bytes: statSync(backupPath).size, created_at: new Date().toISOString() };
  writeFileSync(`${backupPath}.json`, JSON.stringify(meta, null, 2) + '\n');
  return { ...meta, path: backupPath };
}

/** Integrity + migration/audit checks usable before deciding to restore. */
export function checkDatabase(dbPath) {
  try {
    if (!existsSync(dbPath)) return { ok: false, reason: 'database_missing' };
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const rows = db.prepare('PRAGMA integrity_check').all();
      const integrity = rows.map((r) => r.integrity_check).join('; ');
      if (integrity !== 'ok') return { ok: false, reason: 'sqlite_integrity_check_failed', integrity };
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('cases','nodes','events')").all().map((r) => r.name).sort();
      if (tables.length !== 3) return { ok: false, reason: 'required_tables_missing', tables };
      return { ok: true, integrity, tables };
    } finally { db.close(); }
  } catch (error) {
    return { ok: false, reason: 'sqlite_open_or_check_failed', error: error.message };
  }
}

/**
 * Restore only after verifying the backup.  The damaged source is moved aside
 * (never silently destroyed), then the verified bytes are copied to target.
 */
export function restoreBackup(backupPath, targetPath, { requireMetadata = true } = {}) {
  const metaPath = `${backupPath}.json`;
  if (!existsSync(backupPath)) throw new Error('BACKUP_NOT_FOUND');
  if (requireMetadata) {
    if (!existsSync(metaPath)) throw new Error('BACKUP_METADATA_MISSING');
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    if (meta.sha256 !== sha256(backupPath)) throw new Error('BACKUP_CHECKSUM_MISMATCH');
  }
  const evidence = checkDatabase(backupPath);
  if (!evidence.ok) throw new Error(`BACKUP_CORRUPT: ${evidence.reason}`);
  let quarantined = null;
  if (existsSync(targetPath)) {
    quarantined = `${targetPath}.corrupt-${Date.now()}`;
    renameSync(targetPath, quarantined);
    for (const suffix of ['-wal', '-shm']) if (existsSync(targetPath + suffix)) rmSync(targetPath + suffix);
  }
  mkdirSync(dirname(resolve(targetPath)), { recursive: true });
  copyFileSync(backupPath, targetPath);
  return { restored: targetPath, quarantined, backup_sha256: sha256(backupPath), ...evidence };
}
