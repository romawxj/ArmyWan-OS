import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, lockAndBaseline, gateTokens } from './helpers.mjs';
import { createDispatchPolicy } from '../integrations/dsh-adapter/policy.mjs';
import { apply as applyAdapter } from '../integrations/dsh-adapter/index.mjs';

function dbFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'armywan-dsh-adapter-'));
  const dbPath = join(dir, 'ledger.sqlite');
  const fx = fixture({ dbPath });
  const c = lockAndBaseline(fx);
  const config = { dbPath, caseId: c.id, actor: 'runtime-operator' };
  return { dir, fx, c, config };
}

test('DSH guard allows explicitly listed read-only tools without a dispatch or database', () => {
  const policy = createDispatchPolicy({ dbPath: join(tmpdir(), 'armywan-no-such-db.sqlite'), caseId: 'aw-test-1', actor: 'runtime-operator' });
  for (const name of ['read', 'glob', 'grep', 'skill']) {
    assert.equal(policy.check({ name, arguments: {} }), undefined);
  }
  const verdict = policy.evaluate({ name: 'write', arguments: {} });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, 'ARMYWAN_ADAPTER_UNAVAILABLE');
});

test('DSH guard denies write, apply_patch, shell and unknown tools until five-gate dispatch', (t) => {
  const { dir, fx, c, config } = dbFixture();
  t.after(() => { fx.ledger.close(); rmSync(dir, { recursive: true, force: true }); });
  const policy = createDispatchPolicy(config);
  for (const name of ['write', 'edit', 'apply_patch', 'pwsh', 'cua_run_code', 'future_tool']) {
    const verdict = policy.evaluate({ name, arguments: {} });
    assert.equal(verdict.allowed, false, name);
    assert.equal(verdict.code, 'ARMYWAN_DISPATCH_REQUIRED', name);
    const denial = policy.check({ name, arguments: {} });
    assert.equal(denial.info.code, 'ARMYWAN_DISPATCH_REQUIRED');
    assert.doesNotMatch(denial.reason, /Users|sqlite/i);
  }
  fx.ledger.dispatch(c.id, { tokens: gateTokens(fx, c.subject, c.id), subject: c.subject, actor: 'runtime-operator' });
  assert.equal(policy.evaluate({ name: 'write', arguments: {} }).allowed, true);
  assert.equal(policy.evaluate({ name: 'pwsh', arguments: {} }).dispatchId, 1);
});

test('DSH guard binds actor and case, defaults unknown tools to deny, and revokes after close', (t) => {
  const { dir, fx, c, config } = dbFixture();
  t.after(() => { fx.ledger.close(); rmSync(dir, { recursive: true, force: true }); });
  fx.ledger.dispatch(c.id, { tokens: gateTokens(fx, c.subject, c.id), subject: c.subject, actor: 'runtime-operator' });
  const good = createDispatchPolicy(config);
  assert.equal(good.evaluate({ name: 'write', arguments: {} }).allowed, true);
  assert.equal(good.evaluate({ name: 'future_tool', arguments: {} }).allowed, true, 'dispatched case may call tools as configured');
  assert.equal(createDispatchPolicy({ ...config, actor: 'another-actor' }).evaluate({ name: 'write' }).allowed, false);
  assert.equal(createDispatchPolicy({ ...config, caseId: 'different-case' }).evaluate({ name: 'write' }).allowed, false);
  // Dispatched case is not automatically allowed to execute tool calls with an
  // invalid identity; malformed execution structures fail closed.
  assert.equal(good.evaluate({}).code, 'ARMYWAN_EXECUTION_INVALID');
  fx.ledger.closeCase(c.id);
  assert.equal(good.evaluate({ name: 'write', arguments: {} }).code, 'ARMYWAN_DISPATCH_REQUIRED');
});

test('DSH adapter registers on the real ToolGuard shape and ctx.tools.checkGuards returns its denial', (t) => {
  const { dir, fx, c, config } = dbFixture();
  const probePath = join(dir, 'probe.json');
  t.after(() => { fx.ledger.close(); rmSync(dir, { recursive: true, force: true }); });
  const guards = [];
  // This mirrors ToolsService.checkGuards: first denial returns a ToolGuardDenial.
  const ctx = {
    tools: {
      guard(fn) { guards.push(fn); return () => {}; },
      checkGuards(exec) {
        for (const guard of guards) {
          const denial = guard(exec);
          if (denial !== undefined) return typeof denial === 'string' ? { reason: denial } : denial;
        }
        return undefined;
      },
    },
  };
  applyAdapter(ctx, { ...config, probePath });
  assert.equal(guards.length, 1);
  const fakeCheckGuards = (exec) => {
    for (const guard of guards) {
      const denial = guard(exec);
      if (denial !== undefined) return typeof denial === 'string' ? { reason: denial } : denial;
    }
    return undefined;
  };
  assert.equal(fakeCheckGuards({ name: 'read' }), undefined);
  const denied = fakeCheckGuards({ name: 'apply_patch' });
  assert.equal(denied.info.code, 'ARMYWAN_DISPATCH_REQUIRED');
  const probe = JSON.parse(readFileSync(probePath, 'utf8'));
  assert.equal(probe.checks.find((x) => x.tool === 'read').allowed, true);
  assert.equal(probe.checks.find((x) => x.tool === 'write').allowed, false);
});

test('DSH adapter refuses invalid startup configuration instead of loading a permissive guard', () => {
  assert.throws(() => createDispatchPolicy({}), /dbPath is required/);
  assert.throws(() => createDispatchPolicy({ dbPath: 'x.sqlite', actor: 'a' }), /caseId is required/);
  assert.throws(() => createDispatchPolicy({ dbPath: 'x.sqlite', caseId: 'aw-test-1' }), /actor is required/);
  assert.throws(() => createDispatchPolicy({ dbPath: 'x.sqlite', caseId: 'aw-test-1', actor: 'a', readOnlyTools: 'write' }), /array of tool names/);
});
