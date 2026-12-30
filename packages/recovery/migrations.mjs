import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const MIGRATIONS_DIR = 'migrations';

/** Apply each numbered SQL migration once, recording the exact file hash. */
export function migrate(db, root, { now = () => new Date().toISOString() } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const files = readdirSync(resolve(root, MIGRATIONS_DIR))
    .filter((f) => /^\d+_[A-Za-z0-9_.-]+\.sql$/.test(f)).sort();
  const applied = [];
  for (const file of files) {
    const version = Number(file.split('_')[0]);
    const bytes = readFileSync(resolve(root, MIGRATIONS_DIR, file));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const prior = db.prepare('SELECT version, sha256 FROM schema_migrations WHERE version = ?').get(version);
    if (prior) {
      if (prior.sha256 !== sha256) throw new Error(`MIGRATION_CHECKSUM_MISMATCH ${file}`);
      continue;
    }
    const sql = bytes.toString('utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations(version,name,sha256,applied_at) VALUES (?,?,?,?)').run(version, file, sha256, now());
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    applied.push(file);
  }
  return { applied, current: files.at(-1) ?? null };
}
