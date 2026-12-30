#!/usr/bin/env node
/**
 * Read-only helpers for the DSH settings health gate.
 *
 * This module consumes a deliberately narrow, already-redacted export. It never
 * opens DSH's credential store, settings database, browser storage or live
 * profile. A NOT_COLLECTED record is kept distinct from a fingerprint of a real
 * sanitized export.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { canonical, sha256Hex } from '../../core/canonical.mjs';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../..');
export const EVIDENCE_DIR = resolve(ROOT, 'evidence', 'dsh-profile-migration-20261230');

export const ROLE_REQUIREMENTS = Object.freeze({
  'primary-planner': Object.freeze(['text', 'tool_call', 'structured_output']),
  'internal-test': Object.freeze(['text', 'tool_call']),
});

const SECRET_KEY_RE = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|session[_-]?token|bearer[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|^credential(?:[_-]|$)|^cookie(?:[_-]|$)|^authorization$|^headers$|^raw(?:[_-]|$)|^secret(?:[_-]|$))/i;
const SECRET_METADATA = new Set(['secret_present', 'secret_value_exported']);
const SECRET_VALUE_PATTERNS = [
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/,
  /\bBearer\s+[A-Za-z0-9._~+\/-]{16,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
];
const SAFE_REF_RE = /^[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9][A-Za-z0-9._:@\/-]{0,255}$/;
const FINGERPRINT_RE = /^sha256:[0-9a-f]{64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ACCOUNT_STATUSES = new Set([
  'PRESENT_AND_VALID', 'PRESENT_BUT_EXPIRED', 'MISSING', 'REAUTH_REQUIRED', 'SCOPE_CHANGED', 'NOT_TESTED',
]);
const MCP_STATUSES = new Set([
  'CONNECTED_AND_VALID', 'DISABLED_BY_OWNER', 'CONFIGURED_NOT_TESTED', 'NOT_CONFIGURED_AND_CONFIRMED', 'ERROR', 'NOT_TESTED',
]);
const ALLOWED_RESOLUTIONS = new Set(['LOADED_AND_VERIFIED', 'OWNER_APPROVED_DISABLED_WITH_EVIDENCE']);
const GOOD_PATCH_RESOLUTIONS = new Set(['LOADED_AND_VERIFIED', 'REPLACED_WITH_EVIDENCE', 'OBSOLETE_REMOVED_WITH_EVIDENCE']);

export function readYaml(name) {
  const value = parse(readFileSync(join(HERE, name), 'utf8'));
  if (!value || typeof value !== 'object') throw new Error(`invalid YAML: ${name}`);
  return value;
}

export function readJsonFile(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJsonFile(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function isOpaqueRef(value) {
  return typeof value === 'string' && SAFE_REF_RE.test(value);
}

/** Reject raw credential fields/values before the export is hashed or persisted. */
export function assertNoSecretMaterial(value, path = '$') {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') {
      for (const re of SECRET_VALUE_PATTERNS) {
        if (re.test(value)) throw new Error(`unsafe secret-like value at ${path}; refusing to persist or hash`);
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoSecretMaterial(item, `${path}[${i}]`));
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (!SECRET_METADATA.has(key) && SECRET_KEY_RE.test(key)) {
      throw new Error(`forbidden secret-like field at ${path}.${key}; only booleans secret_present/secret_value_exported may be recorded`);
    }
    if (key === 'secret_value_exported' && item !== false) {
      throw new Error(`secret_value_exported must be false at ${path}; raw secret values are forbidden`);
    }
    if (key === 'secret_present' && typeof item !== 'boolean') {
      throw new Error(`secret_present must be boolean at ${path}`);
    }
    assertNoSecretMaterial(item, `${path}.${key}`);
  }
}

function requireString(value, name, re = null) {
  if (typeof value !== 'string' || !value.length) throw new Error(`${name} must be a non-empty string`);
  if (re && !re.test(value)) throw new Error(`${name} has invalid form`);
  return value;
}

function requireTimestamp(value, name) {
  requireString(value, name);
  if (!ISO_RE.test(value) || Number.isNaN(Date.parse(value))) throw new Error(`${name} must be an ISO UTC timestamp`);
  return value;
}

function validateLlmEntry(role, entry, expected) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`llm.${role} must be an object`);
  const allowed = new Set(['provider_ref', 'model_ref', 'capabilities', 'secret_present', 'secret_value_exported']);
  for (const k of Object.keys(entry)) if (!allowed.has(k)) throw new Error(`llm.${role} has unsupported field ${k}`);
  if (!isOpaqueRef(entry.provider_ref)) throw new Error(`llm.${role}.provider_ref must be an opaque redacted reference`);
  if (!isOpaqueRef(entry.model_ref)) throw new Error(`llm.${role}.model_ref must be an opaque redacted reference`);
  if (!entry.capabilities || typeof entry.capabilities !== 'object' || Array.isArray(entry.capabilities)) throw new Error(`llm.${role}.capabilities must be an object`);
  for (const c of expected) if (typeof entry.capabilities[c] !== 'boolean') throw new Error(`llm.${role}.capabilities.${c} must be boolean`);
  if (entry.secret_value_exported !== false) throw new Error(`llm.${role}.secret_value_exported must be false`);
  if (typeof entry.secret_present !== 'boolean') throw new Error(`llm.${role}.secret_present must be boolean`);
}

function validateAccount(entry, index) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`accounts[${index}] must be an object`);
  const allowed = new Set(['reference', 'roles', 'status', 'scopes', 'paid_calls', 'external_use', 'founder_authorization_ref', 'verified_at']);
  for (const k of Object.keys(entry)) if (!allowed.has(k)) throw new Error(`accounts[${index}] has unsupported field ${k}`);
  if (!isOpaqueRef(entry.reference)) throw new Error(`accounts[${index}].reference must be an opaque redacted reference`);
  if (!Array.isArray(entry.roles) || !entry.roles.length || entry.roles.some((r) => typeof r !== 'string')) throw new Error(`accounts[${index}].roles must be a non-empty string array`);
  if (!ACCOUNT_STATUSES.has(entry.status)) throw new Error(`accounts[${index}].status is not an allowed account status`);
  if (!Array.isArray(entry.scopes) || entry.scopes.some((s) => typeof s !== 'string')) throw new Error(`accounts[${index}].scopes must be a string array`);
  if (typeof entry.paid_calls !== 'boolean' || typeof entry.external_use !== 'boolean') throw new Error(`accounts[${index}] must state paid_calls and external_use booleans`);
  if (entry.founder_authorization_ref !== null && entry.founder_authorization_ref !== undefined && !isOpaqueRef(entry.founder_authorization_ref)) throw new Error(`accounts[${index}].founder_authorization_ref must be null or an opaque reference`);
  if (entry.verified_at !== undefined) requireTimestamp(entry.verified_at, `accounts[${index}].verified_at`);
  return entry;
}

function validateMcp(entry, index) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`mcp[${index}] must be an object`);
  const allowed = new Set(['reference', 'status', 'tools', 'scopes', 'paid_or_external', 'verified_at']);
  for (const k of Object.keys(entry)) if (!allowed.has(k)) throw new Error(`mcp[${index}] has unsupported field ${k}`);
  if (!isOpaqueRef(entry.reference)) throw new Error(`mcp[${index}].reference must be an opaque redacted reference`);
  if (!MCP_STATUSES.has(entry.status)) throw new Error(`mcp[${index}].status is not allowed`);
  if (!Array.isArray(entry.tools) || entry.tools.some((s) => typeof s !== 'string')) throw new Error(`mcp[${index}].tools must be a string array`);
  if (!Array.isArray(entry.scopes) || entry.scopes.some((s) => typeof s !== 'string')) throw new Error(`mcp[${index}].scopes must be a string array`);
  if (typeof entry.paid_or_external !== 'boolean') throw new Error(`mcp[${index}].paid_or_external must be boolean`);
  if (entry.verified_at !== undefined) requireTimestamp(entry.verified_at, `mcp[${index}].verified_at`);
  return entry;
}

/**
 * Validate a sanitized effective-settings export, then derive a stable
 * fingerprint. Timestamps, notes and evidence paths are deliberately excluded.
 */
export function fingerprintEffective(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('effective settings export must be an object');
  assertNoSecretMaterial(record);
  if (record.schema !== 'armywan.dsh-effective-settings.sanitized-export.v1') throw new Error('unsupported effective settings schema');
  if (record.collection_status !== 'COLLECTED') throw new Error('only a COLLECTED sanitized settings export can be fingerprinted');
  const allowedTop = new Set(['schema', 'collection_status', 'profile_id', 'observed_dsh', 'runtime', 'settings_source', 'collected_at', 'llm', 'accounts', 'mcp', 'notes']);
  for (const k of Object.keys(record)) if (!allowedTop.has(k)) throw new Error(`effective settings has unsupported field ${k}`);
  requireString(record.profile_id, 'profile_id', /^[A-Za-z0-9._-]{1,100}$/);
  requireString(record.observed_dsh, 'observed_dsh', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  requireString(record.runtime, 'runtime');
  requireString(record.settings_source, 'settings_source');
  requireTimestamp(record.collected_at, 'collected_at');
  if (!record.llm || typeof record.llm !== 'object' || Array.isArray(record.llm)) throw new Error('llm must be an object');
  for (const [role, expected] of Object.entries(ROLE_REQUIREMENTS)) validateLlmEntry(role, record.llm[role], expected);
  if (!Array.isArray(record.accounts)) throw new Error('accounts must be an array');
  if (!Array.isArray(record.mcp)) throw new Error('mcp must be an array');
  record.accounts.forEach(validateAccount);
  record.mcp.forEach(validateMcp);
  const llm = {};
  for (const role of Object.keys(ROLE_REQUIREMENTS).sort()) {
    const e = record.llm[role];
    llm[role] = {
      provider_ref: e.provider_ref,
      model_ref: e.model_ref,
      capabilities: Object.fromEntries(ROLE_REQUIREMENTS[role].slice().sort().map((c) => [c, e.capabilities[c]])),
      secret_present: e.secret_present,
    };
  }
  const accounts = record.accounts.map((a) => ({
    reference: a.reference,
    roles: [...a.roles].sort(),
    status: a.status,
    scopes: [...a.scopes].sort(),
    paid_calls: a.paid_calls,
    external_use: a.external_use,
    founder_authorization_ref: a.founder_authorization_ref ?? null,
  })).sort((a, b) => a.reference.localeCompare(b.reference));
  const mcp = record.mcp.map((m) => ({
    reference: m.reference,
    status: m.status,
    tools: [...m.tools].sort(),
    scopes: [...m.scopes].sort(),
    paid_or_external: m.paid_or_external,
  })).sort((a, b) => a.reference.localeCompare(b.reference));
  const basis = {
    schema: 'armywan.dsh-effective-settings-fingerprint-basis.v1',
    profile_id: record.profile_id,
    observed_dsh: record.observed_dsh,
    runtime: record.runtime,
    settings_source: record.settings_source,
    llm,
    accounts,
    mcp,
  };
  const settings_fingerprint = `sha256:${sha256Hex(canonical(basis))}`;
  return {
    schema: 'armywan.dsh-effective-settings-fingerprint.v1',
    status: 'FINGERPRINTED_SANITIZED_EXPORT',
    algorithm: 'SHA-256 over JCS-style canonical JSON; excludes collected_at, verification times, notes and evidence paths',
    profile_id: record.profile_id,
    observed_dsh: record.observed_dsh,
    runtime: record.runtime,
    collected_at: record.collected_at,
    settings_fingerprint,
    footprint_basis: basis,
    redaction_assertion: 'secret_value_exported=false and no secret-like fields/values accepted by the fingerprint guard',
  };
}

export function uncollectedFingerprint(contract) {
  return {
    schema: 'armywan.dsh-effective-settings-fingerprint.v1',
    status: 'NOT_COLLECTED',
    profile_id: contract.expected_profile,
    observed_dsh: contract.expected_dsh,
    runtime: null,
    collected_at: null,
    settings_fingerprint: null,
    reason: 'No sanitized export from the real DSH 0.4.0-rc.2 staging Settings page has been collected. This placeholder is not a fingerprint and does not assert provider, model or account values.',
  };
}

export function derivedStatusFiles() {
  const contract = readYaml('settings-contract.yaml');
  const cap = readYaml('required-capabilities.yaml');
  const accounts = readYaml('account-references.yaml');
  const mcp = readYaml('mcp-references.yaml');
  const bundles = readYaml('bundle-policy.yaml');
  const patches = readYaml('patch-policy.yaml');
  return {
    contract,
    requirements: cap,
    'account-status.json': {
      schema: 'armywan.dsh-account-status.v1',
      generated_from: 'integrations/dsh-settings/account-references.yaml',
      collection_status: accounts.collection_status,
      source_of_truth: accounts.source_of_truth,
      privacy_rule: accounts.privacy_rule,
      allowed_statuses: accounts.allowed_statuses,
      account_slots: accounts.account_slots,
      notes: accounts.notes,
    },
    'mcp-status.json': {
      schema: 'armywan.dsh-mcp-status.v1',
      generated_from: 'integrations/dsh-settings/mcp-references.yaml',
      collection_status: mcp.collection_status,
      source_of_truth: mcp.source_of_truth,
      privacy_rule: mcp.privacy_rule,
      allowed_statuses: mcp.allowed_statuses,
      connectors: mcp.connectors,
      notes: mcp.notes,
    },
    'bundle-status.json': {
      schema: 'armywan.dsh-bundle-status.v1',
      generated_from: 'integrations/dsh-settings/bundle-policy.yaml',
      observed_rc2_dump: bundles.observed_rc2_dump,
      observation_scope: bundles.observation_scope,
      required_for_parity: bundles.required_for_parity,
      accepted_final_resolutions: bundles.accepted_final_resolutions,
      bundles: bundles.bundles,
      unknowns_and_limits: bundles.unknowns_and_limits,
    },
    'patch-status.json': {
      schema: 'armywan.dsh-patch-status.v1',
      generated_from: 'integrations/dsh-settings/patch-policy.yaml',
      observed_rc2_dump: patches.observed_rc2_dump,
      accepted_final_resolutions: patches.accepted_final_resolutions,
      patches: patches.patches,
    },
    'effective-settings-fingerprint.json': uncollectedFingerprint(contract),
  };
}

export function readEffectiveFingerprint() {
  const p = resolve(HERE, 'effective-settings-fingerprint.json');
  return existsSync(p) ? readJsonFile(p) : uncollectedFingerprint(readYaml('settings-contract.yaml'));
}

export function readEvidenceOrMissing(name) {
  const p = resolve(EVIDENCE_DIR, name);
  return existsSync(p) ? readJsonFile(p) : { status: 'MISSING', path: `evidence/dsh-profile-migration-20261230/${name}` };
}

function gate(id, status, detail) {
  return { id, status, ...(detail ?? {}) };
}

export function evaluateHealth({
  contract = readYaml('settings-contract.yaml'),
  requirements = readYaml('required-capabilities.yaml'),
  accounts = readJsonFile(resolve(HERE, 'account-status.json')),
  mcp = readJsonFile(resolve(HERE, 'mcp-status.json')),
  bundles = readJsonFile(resolve(HERE, 'bundle-status.json')),
  patches = readJsonFile(resolve(HERE, 'patch-status.json')),
  effective = readEffectiveFingerprint(),
  realLlmLoop = readEvidenceOrMissing('real-llm-loop.json'),
  desktopHost = readEvidenceOrMissing('desktop-host-result.json'),
  rollback = readEvidenceOrMissing('rollback-result.json'),
  rootVerify = readEvidenceOrMissing('root-verify.json'),
  generatedAt = new Date().toISOString(),
} = {}) {
  const gates = [];
  const fail = (id, reason, extra) => gates.push(gate(id, 'BLOCKED', { reason, ...(extra ?? {}) }));
  const pass = (id, evidence) => gates.push(gate(id, 'PASS', evidence));

  // A settings-page health check cannot widen the declared permission boundary.
  const permissionPolicy = contract.permissions ?? {};
  const declaredReadOnly = JSON.stringify(permissionPolicy.read_only_tools ?? []);
  const expectedReadOnly = JSON.stringify(['read', 'glob', 'grep', 'skill', 'get_goal', 'list_agents']);
  if (permissionPolicy.default === 'deny' && declaredReadOnly === expectedReadOnly) {
    pass('permission_boundary', { default: 'deny', preapproved_read_only: permissionPolicy.read_only_tools.length, dispatch_required: permissionPolicy.dispatch_required_tools?.length ?? 0 });
  } else {
    fail('permission_boundary', 'settings contract must declare default deny and exactly the six preapproved read-only tools');
  }

  let basis = null;
  let fingerprintOk = false;
  if (!effective || effective.status !== 'FINGERPRINTED_SANITIZED_EXPORT' || !effective.footprint_basis) {
    fail('effective_settings', effective?.reason ?? 'no sanitized effective-settings fingerprint exists');
  } else {
    try {
      assertNoSecretMaterial(effective);
      basis = effective.footprint_basis;
      const computed = `sha256:${sha256Hex(canonical(basis))}`;
      fingerprintOk = computed === effective.settings_fingerprint && FINGERPRINT_RE.test(effective.settings_fingerprint);
      if (!fingerprintOk) fail('effective_settings', 'fingerprint does not reproduce from its declared basis');
      else if (effective.profile_id !== contract.expected_profile || effective.observed_dsh !== contract.expected_dsh) fail('effective_settings', `wrong profile or DSH observation (expected ${contract.expected_profile} / ${contract.expected_dsh})`);
      else pass('effective_settings', { profile_id: effective.profile_id, observed_dsh: effective.observed_dsh, settings_fingerprint: effective.settings_fingerprint });
    } catch (e) {
      fail('effective_settings', e.message);
    }
  }

  let capabilitiesOk = false;
  const missing = [];
  if (fingerprintOk && basis?.llm) {
    for (const [role, caps] of Object.entries(ROLE_REQUIREMENTS)) {
      const e = basis.llm[role];
      if (!e) { missing.push(`${role}:not_collected`); continue; }
      if (!isOpaqueRef(e.provider_ref) || !isOpaqueRef(e.model_ref)) missing.push(`${role}:provider_or_model_unredacted`);
      for (const c of caps) if (e.capabilities?.[c] !== true) missing.push(`${role}:${c}`);
      if (e.secret_present !== true) missing.push(`${role}:secret_not_reported_present`);
    }
    capabilitiesOk = missing.length === 0;
  } else {
    missing.push('effective_settings_not_fingerprinted');
  }
  if (capabilitiesOk && requirements.fail_closed_rules?.length) {
    pass('llm_capabilities', { roles: Object.keys(ROLE_REQUIREMENTS), missing: [] });
  } else {
    fail('llm_capabilities', 'required real LLM capabilities or non-secret boundary are unverified', { missing });
  }

  const accountSlots = Array.isArray(accounts.account_slots) ? accounts.account_slots : [];
  const badAccounts = accounts.collection_status === 'COLLECTED'
    ? accountSlots.filter((s) => s.status !== 'PRESENT_AND_VALID' || !isOpaqueRef(s.account_ref) || !isOpaqueRef(s.provider_ref) || !isOpaqueRef(s.model_ref)).map((s) => s.slot)
    : ['collection_not_collected'];
  if (accounts.collection_status === 'COLLECTED' && accountSlots.length >= 2 && badAccounts.length === 0) {
    pass('account_status', { collection_status: 'COLLECTED', slots: accountSlots.map((s) => ({ slot: s.slot, status: s.status })) });
  } else {
    fail('account_status', 'real account status, provider/model binding and scopes are not explicitly verified', { collection_status: accounts.collection_status ?? 'missing', bad_slots: badAccounts });
  }

  const connectors = Array.isArray(mcp.connectors) ? mcp.connectors : [];
  const badMcp = connectors.filter((c) => !['CONNECTED_AND_VALID', 'DISABLED_BY_OWNER', 'NOT_CONFIGURED_AND_CONFIRMED'].includes(c.status)).map((c) => c.reference);
  if (mcp.collection_status === 'COLLECTED' && badMcp.length === 0) {
    pass('mcp_status', { collection_status: 'COLLECTED', connectors: connectors.map((c) => ({ reference: c.reference, status: c.status })) });
  } else {
    fail('mcp_status', 'available MCP connectors and scope were not collected from the staging Settings page', { collection_status: mcp.collection_status ?? 'missing', bad_connectors: badMcp });
  }

  const bundleEntries = Array.isArray(bundles.bundles) ? bundles.bundles : [];
  const badBundles = bundleEntries.filter((b) => !ALLOWED_RESOLUTIONS.has(b.resolution_status)).map((b) => ({ id: b.id, resolution_status: b.resolution_status }));
  if (bundles.required_for_parity === true && bundleEntries.length >= 6 && badBundles.length === 0) {
    pass('required_bundles', { bundles: bundleEntries.map((b) => ({ id: b.id, resolution_status: b.resolution_status })) });
  } else {
    fail('required_bundles', `${badBundles.length} required bundle(s) are neither verified loaded nor explicitly owner-approved disabled`, { unresolved: badBundles });
  }

  const patchEntries = Array.isArray(patches.patches) ? patches.patches : [];
  const badPatches = patchEntries.filter((p) => !GOOD_PATCH_RESOLUTIONS.has(p.resolution_status)).map((p) => ({ id: p.id, resolution_status: p.resolution_status }));
  if (patchEntries.length >= 3 && badPatches.length === 0) {
    pass('required_patches', { patches: patchEntries.map((p) => ({ id: p.id, resolution_status: p.resolution_status })) });
  } else {
    fail('required_patches', `${badPatches.length} profile patch row(s) lack loaded, replaced or evidenced-obsolete resolution`, { unresolved: badPatches });
  }

  const loopOk = realLlmLoop?.status === 'PASS'
    && Number.isInteger(realLlmLoop.real_model_requests) && realLlmLoop.real_model_requests >= 1
    && realLlmLoop.tool_call_observed === true
    && realLlmLoop.harmless_case_only === true
    && realLlmLoop.paid_calls === 0 && realLlmLoop.external_publications === 0
    && realLlmLoop.denied_before_dispatch === true && realLlmLoop.allowed_after_matching_dispatch === true && realLlmLoop.denied_after_close === true;
  if (loopOk) pass('real_llm_loop', { status: realLlmLoop.status, real_model_requests: realLlmLoop.real_model_requests });
  else fail('real_llm_loop', 'no passing real-provider harmless tool loop in the isolated staging profile', { status: realLlmLoop?.status ?? 'MISSING' });

  const hostOk = desktopHost?.status === 'PASS' && desktopHost.isolated_profile_only === true && desktopHost.launch_verified === true;
  if (hostOk) pass('desktop_host', { status: desktopHost.status });
  else fail('desktop_host', 'desktop host was not shown to launch/enable in an isolated profile with all required bundles', { status: desktopHost?.status ?? 'MISSING' });

  const rollbackOk = rollback?.status === 'PASS' && rollback.live_profile_modified === false && rollback.restore_verified === true && rollback.rollback_verified === true;
  if (rollbackOk) pass('rollback', { status: rollback.status });
  else fail('rollback', 'rc.2 profile migration/rollback drill has not passed; core ledger rollback evidence is not a substitute', { status: rollback?.status ?? 'MISSING' });

  const verifyOk = rootVerify?.result === 'PASS' && rootVerify?.summary?.failed === 0 && rootVerify?.summary?.passed >= 7;
  if (verifyOk) pass('root_verify', { passed: rootVerify.summary.passed, failed: rootVerify.summary.failed });
  else fail('root_verify', 'no passing root verify report is present for this migration evidence set', { status: rootVerify?.result ?? rootVerify?.status ?? 'MISSING' });

  const failed = gates.filter((g) => g.status !== 'PASS').map((g) => g.id);
  return {
    schema: 'armywan.dsh-settings-health.v1',
    generated_at: generatedAt,
    profile_id: contract.expected_profile,
    candidate_version: contract.expected_dsh,
    source_boundary: 'Read-only settings contract and redacted evidence only; no credential store, raw profile config or live profile was read by this healthcheck.',
    overall_status: failed.length === 0 ? 'MIGRATION_READY_FOR_FOUNDER_REVIEW' : 'BLOCKED',
    migration_ready: failed.length === 0,
    production_dispatch_allowed: false,
    failed_gates: failed,
    passed_gates: gates.filter((g) => g.status === 'PASS').map((g) => g.id),
    gates,
    note: 'migration_ready is staging-profile evidence readiness only. production_dispatch_allowed remains false regardless of this result until a separate founder-signed release exists.',
  };
}
