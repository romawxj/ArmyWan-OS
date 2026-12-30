import test from 'node:test';
import assert from 'node:assert/strict';

// Deliberate negative control for GitHub branch protection. Never merge.
test('negative CI gate probe: must fail so required verify blocks merge', () => {
  assert.fail('INTENTIONAL_NEGATIVE_CI_GATE_PROBE');
});
