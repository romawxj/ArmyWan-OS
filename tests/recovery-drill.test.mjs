import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { ROOT } from '../tools/generate-registries.mjs';
import { DEFAULT_RECOVERY_OUTPUT, resolveRecoveryOutput } from '../tools/recovery-output-path.mjs';

test('recovery drill defaults to evidence, never to argv[0] when --out is omitted', () => {
  const expected = resolve(ROOT, DEFAULT_RECOVERY_OUTPUT);
  assert.equal(resolveRecoveryOutput([process.execPath]), expected);
  assert.notEqual(resolveRecoveryOutput([process.execPath]), resolve(process.execPath));
  assert.match(DEFAULT_RECOVERY_OUTPUT, /^evidence\//);
});

test('recovery drill resolves an explicit output and rejects an option with no path', () => {
  assert.equal(resolveRecoveryOutput(['node', 'recovery-drill.mjs', '--out', 'var/recovery-check'], ROOT), resolve(ROOT, 'var/recovery-check'));
  assert.throws(() => resolveRecoveryOutput(['node', 'recovery-drill.mjs', '--out'], ROOT), /requires a non-option path/);
  assert.throws(() => resolveRecoveryOutput(['node', 'recovery-drill.mjs', '--out', '--verbose'], ROOT), /requires a non-option path/);
});
