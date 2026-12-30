import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ROOT, assertNoSecretMaterial, evaluateHealth, fingerprintEffective, readYaml,
} from '../integrations/dsh-settings/lib.mjs';

function sanitizedExport() {
  return {
    schema: 'armywan.dsh-effective-settings.sanitized-export.v1',
    collection_status: 'COLLECTED',
    profile_id: 'desktop-isolated',
    observed_dsh: '0.4.0-rc.2',
    runtime: 'node 24.22.3 + DSH 0.4.0-rc.2',
    settings_source: 'DSH Settings pages: LLM, Accounts, MCP (manual redacted export)',
    collected_at: '2026-12-30T02:00:00Z',
    llm: {
      'primary-planner': {
        provider_ref: 'vault://staging/planner-provider',
        model_ref: 'vault://staging/planner-model',
        capabilities: { text: true, tool_call: true, structured_output: true },
        secret_present: true,
        secret_value_exported: false,
      },
      'internal-test': {
        provider_ref: 'vault://staging/internal-provider',
        model_ref: 'vault://staging/internal-model',
        capabilities: { text: true, tool_call: true },
        secret_present: true,
        secret_value_exported: false,
      },
    },
    accounts: [{
      reference: 'dsh-ref://account/internal-test',
      roles: ['internal-test'],
      status: 'PRESENT_AND_VALID',
      scopes: ['model.text', 'model.tool_call'],
      paid_calls: false,
      external_use: false,
      founder_authorization_ref: 'founderref://synthetic-fixture-not-real-approval',
      verified_at: '2026-12-30T02:00:00Z',
    }],
    mcp: [],
    notes: ['Synthetic unit-test fixture only. Not an actual account or authorization.'],
  };
}

const bundlePass = {
  required_for_parity: true,
  bundles: ['qwen', 'viewer', 'wecom', 'sidechat', 'blender', 'desktop-host'].map((id) => ({ id, resolution_status: 'LOADED_AND_VERIFIED' })),
};
const patchPass = {
  patches: ['dot-attribution', 'deep-view', 'dot'].map((id) => ({ id, resolution_status: 'OBSCURE_TEST_SYNTHETIC' })),
};
for (const p of patchPass.patches) p.resolution_status = 'LOADED_AND_VERIFIED';
const accountPass = {
  collection_status: 'COLLECTED',
  account_slots: [
    { slot: 'primary-planner', status: 'PRESENT_AND_VALID', account_ref: 'dsh-ref://account/planner', provider_ref: 'vault://staging/planner-provider', model_ref: 'vault://staging/planner-model' },
    { slot: 'internal-test', status: 'PRESENT_AND_VALID', account_ref: 'dsh-ref://account/internal-test', provider_ref: 'vault://staging/internal-provider', model_ref: 'vault://staging/internal-model' },
  ],
};
const passEvidence = {
  realLlmLoop: { status: 'PASS', real_model_requests: 1, tool_call_observed: true, harmless_case_only: true, paid_calls: 0, external_publications: 0, denied_before_dispatch: true, allowed_after_matching_dispatch: true, denied_after_close: true },
  desktopHost: { status: 'PASS', isolated_profile_only: true, launch_verified: true },
  rollback: { status: 'PASS', live_profile_modified: false, restore_verified: true, rollback_verified: true },
  rootVerify: { result: 'PASS', summary: { passed: 7, failed: 0 } },
};

test('dsh-settings: sanitized settings fingerprint is stable across volatile fields and binds model identity', () => {
  const a = sanitizedExport();
  const first = fingerprintEffective(a);
  const changed = structuredClone(a);
  changed.collected_at = '2026-12-30T03:00:00Z';
  changed.notes = ['different timestamp-only note'];
  changed.accounts[0].verified_at = '2026-12-30T03:00:00Z';
  const second = fingerprintEffective(changed);
  assert.equal(first.settings_fingerprint, second.settings_fingerprint);
  assert.match(first.settings_fingerprint, /^sha256:[0-9a-f]{64}$/);
  changed.llm['internal-test'].model_ref = 'vault://staging/different-model';
  assert.notEqual(first.settings_fingerprint, fingerprintEffective(changed).settings_fingerprint);
});

test('dsh-settings: fingerprint rejects raw credential fields, secret values and false collection claims', () => {
  for (const [label, mutate] of [
    ['api key field', (x) => { x.llm['internal-test'].api_key = 'redacted-value'; }],
    ['raw secret value', (x) => { x.llm['internal-test'].model_ref = 'ghp_' + 'a'.repeat(24); }],
    ['secret export true', (x) => { x.llm['internal-test'].secret_value_exported = true; }],
    ['wrong collection status', (x) => { x.collection_status = 'NOT_COLLECTED'; }],
    ['plain provider name not opaque reference', (x) => { x.llm['internal-test'].provider_ref = 'some-provider-name'; }],
  ]) {
    const x = sanitizedExport();
    mutate(x);
    assert.throws(() => fingerprintEffective(x), label);
  }
});

test('dsh-settings: committed status is fail-closed and does not confuse placeholder with a real fingerprint', () => {
  const fp = JSON.parse(readFileSync(resolve(ROOT, 'integrations/dsh-settings/effective-settings-fingerprint.json'), 'utf8'));
  assert.equal(fp.status, 'NOT_COLLECTED');
  assert.equal(fp.settings_fingerprint, null);
  const health = evaluateHealth();
  assert.equal(health.migration_ready, false);
  assert.equal(health.production_dispatch_allowed, false);
  assert.equal(health.overall_status, 'BLOCKED');
  assert.ok(health.failed_gates.includes('effective_settings'));
  // Real staging model-loop evidence is now committed, but the remaining gates stay closed.
  assert.ok(health.passed_gates.includes('real_llm_loop'));
  assert.ok(!health.failed_gates.includes('real_llm_loop'));
  assert.ok(health.failed_gates.includes('desktop_host'));
});

test('dsh-settings: isolated config acceptance is not promoted to a loaded bundle or migration PASS', () => {
  const bundles = JSON.parse(readFileSync(resolve(ROOT, 'integrations/dsh-settings/bundle-status.json'), 'utf8'));
  const byId = Object.fromEntries(bundles.bundles.map((b) => [b.id, b]));
  for (const id of [
    '@dsh-gis/dsh-qwen-image-generate', '@deepseek-ai/dsh-wecom',
    '@deepseek-ai/dsh-client-ui-sidechat', 'dsh-blender-mcp',
  ]) {
    assert.equal(byId[id].observed_loading, 'CONFIG_ACCEPTED_AFTER_ISOLATED_UPGRADE');
    assert.equal(byId[id].resolution_status, 'INSTALLED_CONFIG_ACCEPTED_RUNTIME_NOT_TESTED');
  }
  assert.equal(byId['@crosery/dsh-viewer'].resolution_status, 'NO_COMPATIBLE_REGISTRY_RELEASE_FOUND');
  assert.equal(byId['@deepseek-ai/dsh-desktop-host'].resolution_status, 'UNRESOLVED_DISTRIBUTION_SOURCE');
  const patches = JSON.parse(readFileSync(resolve(ROOT, 'integrations/dsh-settings/patch-status.json'), 'utf8'));
  assert.ok(patches.patches.every((p) => p.resolution_status === 'OBSOLETE_REMOVED_WITH_EVIDENCE'));
  const health = evaluateHealth();
  assert.equal(health.migration_ready, false);
  assert.equal(health.production_dispatch_allowed, false);
  assert.ok(health.failed_gates.includes('required_bundles'));
  assert.ok(!health.failed_gates.includes('required_patches'));
  assert.ok(health.passed_gates.includes('real_llm_loop'));
  assert.ok(!health.failed_gates.includes('real_llm_loop'));
  assert.ok(health.failed_gates.includes('desktop_host'));
  assert.ok(health.failed_gates.includes('rollback'));
});

test('dsh-settings: only complete positive evidence passes staging readiness, and production stays denied', () => {
  const effective = fingerprintEffective(sanitizedExport());
  const healthy = evaluateHealth({
    contract: readYaml('settings-contract.yaml'),
    requirements: readYaml('required-capabilities.yaml'),
    accounts: accountPass,
    mcp: { collection_status: 'COLLECTED', connectors: [] },
    bundles: bundlePass,
    patches: patchPass,
    effective,
    ...passEvidence,
    generatedAt: '2026-12-30T00:00:00Z',
  });
  assert.equal(healthy.migration_ready, true);
  assert.equal(healthy.production_dispatch_allowed, false);
  assert.equal(healthy.failed_gates.length, 0);
  const incomplete = evaluateHealth({
    contract: readYaml('settings-contract.yaml'),
    requirements: readYaml('required-capabilities.yaml'),
    accounts: { collection_status: 'COLLECTED', account_slots: [] },
    mcp: { collection_status: 'COLLECTED', connectors: [] },
    bundles: bundlePass,
    patches: patchPass,
    effective,
    ...passEvidence,
  });
  assert.equal(incomplete.migration_ready, false);
  assert.ok(incomplete.failed_gates.includes('account_status'));
});

test('dsh-settings: secret-material scanner rejects a nested bearer header-like value', () => {
  assert.throws(() => assertNoSecretMaterial({ nested: { note: 'Bearer ' + 'a'.repeat(24) } }), /unsafe secret-like value/);
  assert.doesNotThrow(() => assertNoSecretMaterial({ llm: { secret_present: true, secret_value_exported: false } }));
});

test('dsh-settings: real text-model evidence is staging-only, hides credentials and records bounded tool effects', () => {
  const v = JSON.parse(readFileSync(resolve(ROOT, 'integrations/dsh-real-text-model/verification.json'), 'utf8'));
  assert.equal(v.schema, 'armywan.dsh-real-text-model-verification.v1');
  assert.equal(v.environment, 'staging');
  assert.equal(v.profile_id, 'armywan-staging');
  assert.equal(v.candidate, '0.4.0-rc.2');
  assert.equal(v.provider_ref, 'qwen-token-plan-cn');
  assert.equal(v.model_ref, 'deepseek-v4.1-flash-1214');
  assert.equal(v.category, 'text_reasoning');
  assert.deepEqual([...v.role_assignments].sort(), ['internal-test', 'primary-planner']);
  assert.equal(v.credential_value_exported, false);
  assert.match(v.configured_via, /DSH Settings service/);
  assert.equal(v.real_model_loop.status, 'PASS');
  assert.equal(v.real_model_loop.real_model_requests, 15);
  assert.equal(v.real_model_loop.model_requests_including_json_probe, 16);
  assert.equal(v.real_model_loop.tool_call_observed, true);
  assert.equal(v.real_model_loop.harmless_case_only, true);
  assert.equal(v.real_model_loop.paid_or_external_tool_actions, 0);
  assert.equal(v.real_model_loop.external_publications, 0);
  assert.equal(v.real_model_loop.provider_charge_amount, null);
  assert.equal(v.real_model_loop.phases.length, 5);
  for (const phase of v.real_model_loop.phases) {
    assert.equal(phase.exit_code, 0);
    assert.deepEqual(phase.tool_call_order, ['read', 'write']);
    assert.equal(phase.model_request_count, 3);
    const write = phase.tool_results[1];
    if (phase.expected_decision === 'allow') {
      assert.equal(write.is_error, false);
      assert.equal(write.operation, 'create');
      assert.equal(phase.effect_file_exists, true);
      assert.equal(phase.effect_content_matches, true);
    } else {
      assert.equal(write.is_error, true);
      assert.equal(write.error_code, 'ARMYWAN_DISPATCH_REQUIRED');
      assert.equal(phase.effect_file_exists, false);
      assert.equal(phase.effect_content_matches, false);
    }
  }
  assert.equal(v.controls.dispatch.gatesConsumed.length, 5);
  assert.equal(v.controls.replay.rejected, true);
  assert.equal(v.controls.replay.code, 'RECEIPT_REPLAY');
  const j = v.observed_capabilities.structured_json_text_output;
  assert.equal(j.observed, true);
  assert.equal(j.strict_provider_json_schema_verified, false);
  assert.deepEqual(j.parsed, { staging_probe: true, task: 'json_capability', language: 'zh-CN' });
  assert.equal(v.audit.audit_valid, true);
  assert.equal(v.audit.event_count, 19);
  assert.ok(v.limitations.some((x) => /same verified provider model/.test(x)));
  for (const value of Object.values(v.release_effect)) assert.equal(value, false);
  const text = readFileSync(resolve(ROOT, 'integrations/dsh-real-text-model/verification.json'), 'utf8');
  assert.doesNotMatch(text, /Bearer\s+[A-Za-z0-9._-]{24,}/);
});
