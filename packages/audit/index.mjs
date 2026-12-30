import { createHash } from 'node:crypto';
import { canonicalJson } from '../domain/index.mjs';

export const GENESIS_HASH = '0'.repeat(64);
export const sha256Hex = (value) => createHash('sha256').update(value).digest('hex');

/**
 * Append-only, per-case hash chain in task-state SQLite.  Runtime state can be
 * backed up, but this chain lets recovery prove which retained history is
 * intact.  `append` does not open its own transaction so callers can commit a
 * node transition and its audit record atomically.
 */
export class AuditChain {
  constructor(db, { now = () => new Date().toISOString() } = {}) { this.db = db; this.now = now; }

  append(caseId, type, payload = {}) {
    const prev = this.db.prepare('SELECT hash FROM events WHERE case_id = ? ORDER BY seq DESC LIMIT 1').get(caseId);
    const prevHash = prev?.hash ?? GENESIS_HASH;
    const at = this.now();
    const body = { case_id: caseId, type, payload, at, prev_hash: prevHash };
    const hash = sha256Hex(canonicalJson(body));
    this.db.prepare('INSERT INTO events(case_id,type,payload_json,at,prev_hash,hash) VALUES (?,?,?,?,?,?)')
      .run(caseId, type, JSON.stringify(payload), at, prevHash, hash);
    return { prev_hash: prevHash, hash, at };
  }

  verify(caseId) {
    const rows = this.db.prepare('SELECT seq,type,payload_json,at,prev_hash,hash FROM events WHERE case_id = ? ORDER BY seq').all(caseId);
    let expected = GENESIS_HASH;
    for (const row of rows) {
      if (row.prev_hash !== expected) return { ok: false, broken_at: row.seq, reason: 'prev_hash mismatch' };
      const body = { case_id: caseId, type: row.type, payload: JSON.parse(row.payload_json), at: row.at, prev_hash: row.prev_hash };
      if (sha256Hex(canonicalJson(body)) !== row.hash) return { ok: false, broken_at: row.seq, reason: 'hash mismatch' };
      expected = row.hash;
    }
    return { ok: true, events: rows.length, head: expected };
  }
}
