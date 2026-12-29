import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, lockAndBaseline, gateTokens, expectCode } from './helpers.mjs';
import { publicKeyId } from '../core/approvals.mjs';

test('approval signature is key-order independent and binds the exact subject digest', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const a = fx.signer('business.lock_direction', { case_id: 'x', step: 1 }, 'x', { id: 'same', nonce: 'n' });
  const b = fx.signer('business.lock_direction', { step: 1, case_id: 'x' }, 'x', { id: 'same', nonce: 'n' });
  assert.equal(a, b);
  const changed = fx.signer('business.lock_direction', { case_id: 'x', step: 2 }, 'x');
  assert.notEqual(a, changed);
  assert.match(publicKeyId(fx.publicKey), /^ed25519:[a-f0-9]{24}$/);
});

test('exploration enforces eight opportunities, three to five directions and an actual recommendation', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  fx.ledger.createCase({ id: 'aw-test-1', title: 't', brief: 'b' });
  fx.ledger.beginExploration('aw-test-1');
  const base = { opportunities: ['1','2','3','4','5','6','7','8'], directions: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }, { id: 'c', text: 'C' }], recommendation: 'a' };
  expectCode(() => fx.ledger.registerExploration('aw-test-1', { ...base, opportunities: base.opportunities.slice(0, 7) }), 'OPPORTUNITIES_INSUFFICIENT');
  expectCode(() => fx.ledger.registerExploration('aw-test-1', { ...base, directions: base.directions.slice(0, 2) }), 'DIRECTIONS_COUNT_INVALID');
  expectCode(() => fx.ledger.registerExploration('aw-test-1', { ...base, recommendation: 'missing' }), 'RECOMMENDATION_INVALID');
  fx.ledger.registerExploration('aw-test-1', base);
  assert.equal(fx.ledger.converge('aw-test-1').phase, 'converging');
});

test('happy path reaches internal dispatch only through five signed one-time receipts', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const c = lockAndBaseline(fx);
  assert.equal(fx.ledger.getCase(c.id).phase, 'baseline_ready');
  assert.equal(fx.ledger.getCase(c.id).direction_id, 'd1');
  const result = fx.ledger.dispatch(c.id, { tokens: gateTokens(fx, c.subject, c.id), subject: c.subject });
  assert.deepEqual(result.gatesConsumed, ['business.g1', 'business.g2', 'review.pxf', 'review.dc12', 'production.dispatch']);
  fx.ledger.closeCase(c.id);
  assert.equal(fx.ledger.getCase(c.id).phase, 'closed');
  const summary = fx.ledger.approvalSummary();
  assert.deepEqual(summary, [{ used: 1, count: 7 }]);
  assert.deepEqual(fx.ledger.verifyAudit(), { valid: true, count: 13, head: fx.ledger.auditEvents().at(-1).hash });
  assert.equal(fx.ledger.integrity().sqlite, 'ok');
});

test('a receipt expires and can never be reused after consumption', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const c = fx.seedExploring();
  const expired = fx.signer('business.lock_direction', c.directionSubject, c.id, { ttlSeconds: 1 });
  fx.tick(2000);
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: expired }), 'RECEIPT_EXPIRED');
  assert.equal(fx.ledger.getCase(c.id).phase, 'converging');
  const fresh = fx.signer('business.lock_direction', c.directionSubject, c.id);
  assert.equal(fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: fresh }).phase, 'founder_locked');
  fx.ledger.recordBaseline(c.id, { revision: 'v1', token: fx.signer('business.baseline', { purpose: 'baseline', case_id: c.id, direction_id: c.directionId, title: c.title, revision: 'v1' }, c.id) });
  const subject = { case_id: c.id, direction_id: c.directionId, title: c.title, revision: 'v1' };
  const tokens = gateTokens(fx, subject, c.id);
  fx.ledger.dispatch(c.id, { tokens, subject });
  expectCode(() => fx.ledger.dispatch(c.id, { tokens, subject }), 'RECEIPT_REPLAY');
});

test('forged, wrong-role and wrong-action receipts are rejected', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const c = fx.seedExploring();
  const good = fx.signer('business.lock_direction', c.directionSubject, c.id);
  const raw = JSON.parse(Buffer.from(good, 'base64url').toString('utf8'));
  raw.payload.scope = 'another-case';
  const forged = Buffer.from(JSON.stringify(raw), 'utf8').toString('base64url');
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: forged }), 'RECEIPT_SIGNATURE_INVALID');
  const wrongRole = fx.signer('business.lock_direction', c.directionSubject, c.id, { approver: 'dc-12' });
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: wrongRole }), 'APPROVER_NOT_AUTHORIZED');
  const wrongAction = fx.signer('business.g2', c.directionSubject, c.id);
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: wrongAction }), 'RECEIPT_ACTION_MISMATCH');
  assert.equal(fx.ledger.getCase(c.id).phase, 'converging');
});

test('post-approval subject changes, wrong scope and self-approval fail closed', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const c = fx.seedExploring();
  const token = fx.signer('business.lock_direction', c.directionSubject, c.id);
  // A token minted for a different direction statement must not unlock this one.
  const changed = fx.signer('business.lock_direction', { ...c.directionSubject, direction_id: 'd1', title: 'different' }, c.id);
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: changed }), 'RECEIPT_SUBJECT_MISMATCH');
  const wrongScope = fx.signer('business.lock_direction', c.directionSubject, 'other-case');
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: wrongScope }), 'RECEIPT_SCOPE_MISMATCH');
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token, actor: 'founder' }), 'SELF_APPROVAL_FORBIDDEN');
  assert.equal(fx.ledger.getCase(c.id).phase, 'converging');
});

test('the five-gate dispatch is atomic: a missing founder dispatch leaves all other receipts unused', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const c = lockAndBaseline(fx);
  const tokens = gateTokens(fx, c.subject, c.id);
  delete tokens['production.dispatch'];
  expectCode(() => fx.ledger.dispatch(c.id, { tokens, subject: c.subject }), 'RECEIPT_REQUIRED');
  assert.deepEqual(fx.ledger.approvalSummary(), [{ used: 1, count: 2 }]);
  const events = fx.ledger.auditEvents();
  assert.equal(events.at(-1).type, 'baseline.recorded');
  assert.equal(events.filter((e) => e.type === 'gate.consumed').length, 0);
  const all = gateTokens(fx, c.subject, c.id);
  assert.equal(fx.ledger.dispatch(c.id, { tokens: all, subject: c.subject }).gatesConsumed.length, 5);
});

test('PXF and DC-12 receipts cannot substitute for the founder production gate', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  const c = lockAndBaseline(fx);
  const tokens = gateTokens(fx, c.subject, c.id);
  tokens['production.dispatch'] = fx.signer('production.dispatch', c.subject, c.id, { approver: 'dc-12' });
  expectCode(() => fx.ledger.dispatch(c.id, { tokens, subject: c.subject }), 'APPROVER_NOT_AUTHORIZED');
  tokens['production.dispatch'] = fx.signer('production.dispatch', c.subject, c.id, { approver: 'dc-01-01' });
  expectCode(() => fx.ledger.dispatch(c.id, { tokens, subject: c.subject }), 'APPROVER_NOT_AUTHORIZED');
  assert.deepEqual(fx.ledger.approvalSummary(), [{ used: 1, count: 2 }]);
});

test('phase and baseline binding prevent skip-ahead execution', (t) => {
  const fx = fixture(); t.after(() => fx.ledger.close());
  fx.ledger.createCase({ id: 'aw-test-2', title: 't', brief: 'b' });
  fx.ledger.beginExploration('aw-test-2');
  const subject = { case_id: 'aw-test-2', direction_id: 'd1', title: 't', revision: 'v1' };
  expectCode(() => fx.ledger.dispatch('aw-test-2', { tokens: gateTokens(fx, subject, 'aw-test-2'), subject }), 'BASELINE_NOT_READY');
  const c = fx.seedExploring();
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: fx.signer('business.baseline', c.directionSubject, c.id) }), 'RECEIPT_ACTION_MISMATCH');
  const wrongDirection = { purpose: 'direction-lock', case_id: c.id, direction_id: 'd2', title: c.title };
  expectCode(() => fx.ledger.lockDirection(c.id, { directionId: c.directionId, token: fx.signer('business.lock_direction', wrongDirection, c.id) }), 'RECEIPT_SUBJECT_MISMATCH');
  expectCode(() => fx.ledger.closeCase(c.id), 'PHASE_CONFLICT');
});

test('audit table is append-only and hash verification detects a trigger-bypassed tamper', (t) => {
  const dx = mkdtempSync(join(tmpdir(), 'armywan-audit-'));
  const fx = fixture({ dbPath: join(dx, 'ledger.sqlite') }); t.after(() => { fx.ledger.close(); rmSync(dx, { recursive: true, force: true, maxRetries: 3 }); });
  fx.ledger.createCase({ id: 'aw-test-3', title: 't', brief: 'b' });
  assert.throws(() => fx.ledger.db.exec("UPDATE audit_events SET type='forged' WHERE seq=1"), /ARMYWAN_AUDIT_APPEND_ONLY/);
  assert.throws(() => fx.ledger.db.exec('DELETE FROM audit_events WHERE seq=1'), /ARMYWAN_AUDIT_APPEND_ONLY/);
  assert.equal(fx.ledger.verifyAudit().valid, true);
  fx.ledger.db.exec('DROP TRIGGER audit_no_update');
  fx.ledger.db.prepare('UPDATE audit_events SET details_json=? WHERE seq=1').run('{"tampered":true}');
  expectCode(() => fx.ledger.verifyAudit(), 'AUDIT_HASH_MISMATCH');
});

test('persistent ledger reopens with valid audit head and unmodified state', (t) => {
  const dx = mkdtempSync(join(tmpdir(), 'armywan-reopen-'));
  const db = join(dx, 'ledger.sqlite'); const fx = fixture({ dbPath: db });
  const c = fx.seedExploring();
  const head = fx.ledger.verifyAudit();
  fx.ledger.close();
  const { privateKey: _ignore, ...rest } = fx;
  const reopened = new (fx.ledger.constructor)({ dbPath: db, publicKey: fx.publicKey, approvalPolicy: fx.policy, now: () => new Date('2026-12-29T13:01:00.000Z') });
  t.after(() => { reopened.close(); rmSync(dx, { recursive: true, force: true, maxRetries: 3 }); });
  assert.equal(reopened.getCase(c.id).phase, 'converging');
  assert.deepEqual(reopened.verifyAudit(), head);
});
