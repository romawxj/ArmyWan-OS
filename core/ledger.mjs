import { DatabaseSync } from 'node:sqlite';
import { decodeReceipt } from './approvals.mjs';
import { canonical, sha256Hex, subjectHash, deepFreeze } from './canonical.mjs';
import { ArmyWanError, invariant } from './errors.mjs';

const GENESIS = sha256Hex('armywan.audit.genesis.v1');
const PHASES = new Set(['draft', 'exploring', 'converging', 'founder_locked', 'baseline_ready', 'closed']);
const GATE_ACTIONS = ['business.g1', 'business.g2', 'review.pxf', 'review.dc12', 'production.dispatch'];

export class Ledger {
  constructor({ dbPath = ':memory:', publicKey, approvalPolicy, now = () => new Date() }) {
    invariant(publicKey, 'PUBLIC_KEY_REQUIRED', 'an Ed25519 approval verification key is required');
    invariant(approvalPolicy?.actions && typeof approvalPolicy.actions === 'object', 'APPROVAL_POLICY_REQUIRED', 'approval matrix is required');
    this.db = new DatabaseSync(dbPath);
    this.publicKey = publicKey;
    this.approvalPolicy = approvalPolicy;
    this.now = now;
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY, action TEXT NOT NULL, subject_hash TEXT NOT NULL, scope TEXT NOT NULL,
        approver TEXT NOT NULL, issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, nonce TEXT NOT NULL,
        payload_json TEXT NOT NULL, signature TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0,
        used_at TEXT, used_by TEXT, case_id TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, brief TEXT NOT NULL, phase TEXT NOT NULL,
        direction_id TEXT, baseline_revision TEXT, directions_json TEXT NOT NULL DEFAULT '[]',
        recommendation TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS dispatches (
        id INTEGER PRIMARY KEY AUTOINCREMENT, case_id TEXT NOT NULL REFERENCES cases(id),
        subject_json TEXT NOT NULL, actor TEXT NOT NULL, created_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS audit_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, type TEXT NOT NULL, actor TEXT NOT NULL,
        case_id TEXT, details_json TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
      ) STRICT;
      CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'ARMYWAN_AUDIT_APPEND_ONLY'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_events
      BEGIN SELECT RAISE(ABORT, 'ARMYWAN_AUDIT_APPEND_ONLY'); END;
      CREATE TRIGGER IF NOT EXISTS audit_no_replace BEFORE INSERT ON audit_events
      WHEN EXISTS (SELECT 1 FROM audit_events WHERE seq = NEW.seq)
      BEGIN SELECT RAISE(ABORT, 'ARMYWAN_AUDIT_APPEND_ONLY_REPLACE'); END;
    `);
  }

  close() { this.db.close(); }

  #tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      try { this.db.exec('ROLLBACK'); } catch { /* original error is authoritative */ }
      throw error;
    }
  }

  #event(type, actor, caseId, details) {
    const previous = this.db.prepare('SELECT hash FROM audit_events ORDER BY seq DESC LIMIT 1').get();
    const prevHash = previous?.hash ?? GENESIS;
    const ts = this.now().toISOString();
    const safeDetails = deepFreeze(JSON.parse(JSON.stringify(details ?? {})));
    const event = { ts, type, actor, case_id: caseId ?? null, details: safeDetails, prev_hash: prevHash };
    const hash = sha256Hex(prevHash + '\n' + canonical(event));
    this.db.prepare('INSERT INTO audit_events (ts,type,actor,case_id,details_json,prev_hash,hash) VALUES (?,?,?,?,?,?,?)')
      .run(ts, type, actor, caseId ?? null, canonical(safeDetails), prevHash, hash);
    return hash;
  }

  #case(caseId) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
    invariant(row, 'CASE_NOT_FOUND', `case ${caseId} does not exist`);
    return row;
  }

  #setPhase(caseId, next, fields = {}) {
    const now = this.now().toISOString();
    this.db.prepare(`UPDATE cases SET phase = ?, direction_id = COALESCE(?, direction_id),
      baseline_revision = COALESCE(?, baseline_revision), updated_at = ? WHERE id = ?`)
      .run(next, fields.direction_id ?? null, fields.baseline_revision ?? null, now, caseId);
  }

  /**
   * Validate, bind and consume a one-time receipt. This method never trusts an approval id or
   * a caller-provided digest: it recomputes the subject hash and verifies the signature.
   */
  #consume(token, { action, subject, actor, scope }) {
    invariant(typeof token === 'string' && token.length > 0, 'RECEIPT_REQUIRED', `${action} requires a signed approval receipt`);
    invariant(typeof actor === 'string' && actor.length > 0, 'ACTOR_REQUIRED', 'an executing actor is required');
    const payload = decodeReceipt(token, this.publicKey, { now: this.now() });
    invariant(payload.action === action, 'RECEIPT_ACTION_MISMATCH', `receipt is for ${payload.action}, not ${action}`);
    invariant(payload.scope === scope, 'RECEIPT_SCOPE_MISMATCH', 'receipt scope does not match the requested scope');
    const rule = this.approvalPolicy.actions[action];
    invariant(rule, 'ACTION_NOT_REGISTERED', `approval action ${action} is not in the registry`);
    invariant(rule.approvers.includes(payload.approver), 'APPROVER_NOT_AUTHORIZED', `${payload.approver} is not authorized for ${action}`);
    invariant(actor !== payload.approver, 'SELF_APPROVAL_FORBIDDEN', 'the approving identity cannot execute the action they approved');
    invariant(payload.subject_hash === subjectHash(subject), 'RECEIPT_SUBJECT_MISMATCH', 'approved subject changed after issue (digest mismatch)');
    const existing = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(payload.id);
    if (existing) {
      invariant(existing.used === 0, 'RECEIPT_REPLAY', 'approval receipt was already consumed');
      invariant(existing.payload_json === canonical(payload), 'RECEIPT_ID_CONFLICT', 'receipt id already exists with different content');
    } else {
      // The signature is over the decoded payload; store exactly that canonical representation.
      const { version: _version, ...columns } = payload;
      const wrapper = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
      this.db.prepare(`INSERT INTO approvals
        (id,action,subject_hash,scope,approver,issued_at,expires_at,nonce,payload_json,signature,case_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(payload.id, payload.action, payload.subject_hash, payload.scope,
        payload.approver, payload.issued_at, payload.expires_at, payload.nonce, canonical(payload), wrapper.signature, scope);
    }
    const result = this.db.prepare('UPDATE approvals SET used = 1, used_at = ?, used_by = ? WHERE id = ? AND used = 0').run(this.now().toISOString(), actor, payload.id);
    invariant(result.changes === 1, 'RECEIPT_REPLAY', 'approval receipt was already consumed');
    return payload;
  }

  createCase({ id, title, brief, actor = 'steward' }) {
    invariant(/^[a-z0-9][a-z0-9-]{2,63}$/.test(id ?? ''), 'CASE_ID_INVALID', 'case id must be a lowercase kebab id');
    invariant(typeof title === 'string' && title.trim(), 'CASE_TITLE_REQUIRED', 'case title is required');
    invariant(typeof brief === 'string' && brief.trim(), 'CASE_BRIEF_REQUIRED', 'verbatim founder brief is required');
    return this.#tx(() => {
      const now = this.now().toISOString();
      this.db.prepare('INSERT INTO cases (id,title,brief,phase,created_at,updated_at) VALUES (?,?,?,?,?,?)')
        .run(id, title, brief, 'draft', now, now);
      this.#event('case.created', actor, id, { title, brief_sha256: sha256Hex(brief) });
      return this.#case(id);
    });
  }

  beginExploration(caseId, { actor = 'steward' } = {}) {
    return this.#tx(() => {
      invariant(this.#case(caseId).phase === 'draft', 'PHASE_CONFLICT', 'exploration can begin only from draft');
      this.#setPhase(caseId, 'exploring');
      this.#event('case.exploring', actor, caseId, {});
      return this.#case(caseId);
    });
  }

  /** Directions are guesses, not approval. This operation is read-only with respect to external systems. */
  registerExploration(caseId, { opportunities, directions, recommendation, actor = 'steward' }) {
    return this.#tx(() => {
      const row = this.#case(caseId);
      invariant(row.phase === 'exploring', 'PHASE_CONFLICT', 'opportunities/directions can be recorded only while exploring');
      invariant(Array.isArray(opportunities) && opportunities.length >= 8, 'OPPORTUNITIES_INSUFFICIENT', 'at least 8 opportunities are required');
      invariant(Array.isArray(directions) && directions.length >= 3 && directions.length <= 5, 'DIRECTIONS_COUNT_INVALID', '3 to 5 directions are required');
      const ids = new Set();
      for (const d of directions) {
        invariant(d && typeof d.id === 'string' && d.id.length > 0 && !ids.has(d.id), 'DIRECTION_ID_INVALID', 'direction ids must be unique');
        invariant(typeof d.text === 'string' && d.text.trim().length > 0, 'DIRECTION_TEXT_REQUIRED', 'each direction needs a statement');
        ids.add(d.id);
      }
      invariant(ids.has(recommendation), 'RECOMMENDATION_INVALID', 'recommendation must name one recorded direction');
      invariant(typeof opportunities.every === 'function' && opportunities.every((o) => typeof o === 'string' ? o.trim() : o?.text?.trim()), 'OPPORTUNITY_INVALID', 'each opportunity needs text');
      const now = this.now().toISOString();
      this.db.prepare('UPDATE cases SET directions_json = ?, recommendation = ?, updated_at = ? WHERE id = ?')
        .run(canonical({ opportunities, directions, recommendation }), recommendation, now, caseId);
      this.#event('exploration.registered', actor, caseId, { opportunity_count: opportunities.length, direction_ids: [...ids], recommendation });
      return this.#case(caseId);
    });
  }

  converge(caseId, { actor = 'steward' } = {}) {
    return this.#tx(() => {
      const row = this.#case(caseId);
      invariant(row.phase === 'exploring', 'PHASE_CONFLICT', 'convergence requires the exploring phase');
      const data = JSON.parse(row.directions_json);
      invariant(Array.isArray(data.directions) && data.directions.length >= 3, 'EXPLORATION_INCOMPLETE', 'at least 3 directions must exist before convergence');
      invariant(Array.isArray(data.opportunities) && data.opportunities.length >= 8, 'EXPLORATION_INCOMPLETE', 'at least 8 opportunities must exist before convergence');
      this.#setPhase(caseId, 'converging');
      this.#event('case.converging', actor, caseId, { recommendation: row.recommendation });
      return this.#case(caseId);
    });
  }

  lockDirection(caseId, { directionId, token, actor = 'steward' }) {
    return this.#tx(() => {
      const row = this.#case(caseId);
      invariant(row.phase === 'converging', 'PHASE_CONFLICT', 'direction lock requires converging');
      invariant(row.recommendation === directionId, 'DIRECTION_NOT_RECOMMENDED', 'only the recorded recommendation may be presented for founder lock');
      const subject = { purpose: 'direction-lock', case_id: caseId, direction_id: directionId, title: row.title };
      const receipt = this.#consume(token, { action: 'business.lock_direction', subject, actor, scope: caseId });
      this.#setPhase(caseId, 'founder_locked', { direction_id: directionId });
      this.#event('direction.founder_locked', actor, caseId, { direction_id: directionId, approval_id: receipt.id });
      return this.#case(caseId);
    });
  }

  recordBaseline(caseId, { revision, token, actor = 'steward' }) {
    return this.#tx(() => {
      const row = this.#case(caseId);
      invariant(row.phase === 'founder_locked', 'PHASE_CONFLICT', 'a baseline can be recorded only after founder lock');
      invariant(/^v\d+$/.test(revision ?? ''), 'BASELINE_REVISION_INVALID', 'baseline revision must look like v1');
      const subject = { purpose: 'baseline', case_id: caseId, direction_id: row.direction_id, title: row.title, revision };
      const receipt = this.#consume(token, { action: 'business.baseline', subject, actor, scope: caseId });
      this.#setPhase(caseId, 'baseline_ready', { baseline_revision: revision });
      this.#event('baseline.recorded', actor, caseId, { revision, direction_id: row.direction_id, approval_id: receipt.id });
      return this.#case(caseId);
    });
  }

  /**
   * Production dispatch is a hard runtime gate. All five independent receipts must validate
   * against the same baseline-bound subject and be consumed atomically; any failure rolls back.
   */
  dispatch(caseId, { tokens, subject, actor = 'steward' }) {
    return this.#tx(() => {
      const row = this.#case(caseId);
      invariant(row.phase === 'baseline_ready', 'BASELINE_NOT_READY', 'production dispatch requires baseline_ready');
      invariant(subject && typeof subject === 'object', 'SUBJECT_REQUIRED', 'a dispatch subject is required');
      invariant(subject.case_id === caseId && subject.direction_id === row.direction_id && subject.title === row.title && subject.revision === row.baseline_revision, 'SUBJECT_NOT_BOUND_TO_BASELINE', 'dispatch subject does not match the locked baseline');
      for (const action of GATE_ACTIONS) {
        const token = tokens?.[action];
        const receipt = this.#consume(token, { action, subject, actor, scope: caseId });
        this.#event('gate.consumed', actor, caseId, { action, approval_id: receipt.id, approver_role: receipt.approver });
      }
      const now = this.now().toISOString();
      const inserted = this.db.prepare('INSERT INTO dispatches (case_id,subject_json,actor,created_at) VALUES (?,?,?,?)')
        .run(caseId, canonical(subject), actor, now);
      this.#event('production.dispatched', actor, caseId, { dispatch_id: Number(inserted.lastInsertRowid), gates: GATE_ACTIONS.length });
      return { dispatchId: Number(inserted.lastInsertRowid), gatesConsumed: [...GATE_ACTIONS] };
    });
  }

  closeCase(caseId, { actor = 'steward', reason = 'internal-cycle-complete' } = {}) {
    return this.#tx(() => {
      const row = this.#case(caseId);
      invariant(row.phase === 'baseline_ready', 'PHASE_CONFLICT', 'only an executed baseline can be closed');
      invariant(this.db.prepare('SELECT COUNT(*) AS n FROM dispatches WHERE case_id = ?').get(caseId).n > 0, 'DISPATCH_REQUIRED', 'a case cannot close without a recorded dispatch');
      this.#setPhase(caseId, 'closed');
      this.#event('case.closed', actor, caseId, { reason });
      return this.#case(caseId);
    });
  }

  getCase(caseId) { return this.#case(caseId); }
  countCases() { return this.db.prepare('SELECT COUNT(*) AS n FROM cases').get().n; }
  approvalSummary() { return this.db.prepare('SELECT used, COUNT(*) AS count FROM approvals GROUP BY used ORDER BY used').all().map((r) => ({ ...r })); }
  auditEvents() { return this.db.prepare('SELECT seq,ts,type,actor,case_id,hash FROM audit_events ORDER BY seq').all().map((r) => ({ ...r })); }

  verifyAudit({ deep = true } = {}) {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY seq').all();
    let previous = GENESIS;
    for (const row of rows) {
      const details = JSON.parse(row.details_json);
      invariant(row.prev_hash === previous, 'AUDIT_CHAIN_BROKEN', `audit prev hash mismatch at seq ${row.seq}`);
      if (!deep) continue;
      const event = { ts: row.ts, type: row.type, actor: row.actor, case_id: row.case_id, details, prev_hash: row.prev_hash };
      const expected = sha256Hex(row.prev_hash + '\n' + canonical(event));
      invariant(row.hash === expected, 'AUDIT_HASH_MISMATCH', `audit hash mismatch at seq ${row.seq}`);
      previous = row.hash;
    }
    return { valid: true, count: rows.length, head: previous };
  }

  /** Read-only proof that a persisted database is internally consistent (used by recovery checks). */
  integrity() {
    const quick = this.db.prepare('PRAGMA integrity_check').get();
    const value = Object.values(quick)[0];
    invariant(value === 'ok', 'SQLITE_INTEGRITY_FAILED', 'SQLite integrity_check did not return ok');
    return { sqlite: value, audit: this.verifyAudit() };
  }
}
