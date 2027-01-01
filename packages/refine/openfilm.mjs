// RQ-308 OpenFilm MCP registration. Pure local metadata: registration and
// gate evaluation NEVER install a package, start a server or touch the
// network. The registry is pinned to the upstream commit recorded in
// policies/refine-policy.yaml (ee041e878bc1cf29db6099cd82fbc3411c4a2fd2,
// openfilm@0.6.4) and stays gated off until the founder explicitly enables it.
import { sha256Hex, stableStringify } from '../qa/policy.mjs';
import { resolveRefinePolicyContext } from './policy.mjs';

export const OPENFILM_REGISTRY_SCHEMA = 'armywan.openfilm-registry.v1';
export const OPENFILM_GATE_SCHEMA = 'armywan.openfilm-gate.v1';
export const OPENFILM_ACTIVATION_SCHEMA = 'armywan.openfilm-activation-ledger.v1';

export function defaultOpenFilmActivationLedger() {
  return {
    schema: OPENFILM_ACTIVATION_SCHEMA,
    quest: 'RQ-308',
    status: 'GATED_OFF',
    founder_enabled: false,
    records: [],
    note: 'OpenFilm is registered with a pinned upstream commit but stays gated off. The founder must explicitly enable it (policy openfilm.founder_enabled=true plus a matching founder activation record) for a refinement session.',
  };
}

export function getOpenFilmRegistry({ policy, policyMeta, activation } = {}) {
  const { policy: p, meta } = resolveRefinePolicyContext(policy, policyMeta);
  const of = p.openfilm;
  const entry = of.registry.find((r) => r && r.id === 'openfilm');
  const registry = of.registry.map((r) => ({ ...r, args: [...(r.args ?? [])], capabilities: [...(r.capabilities ?? [])] }));
  return {
    schema: OPENFILM_REGISTRY_SCHEMA,
    quest: 'RQ-308',
    source: 'policies/refine-policy.yaml',
    registry,
    pins: {
      openfilm: {
        repo: entry.repo,
        commit: entry.commit,
        package_version: entry.package_version,
        package_pin: entry.package_pin,
        entry_path: entry.entry_path,
        entry_sha256: entry.entry_sha256,
        package_json_sha256: entry.package_json_sha256,
      },
    },
    pin_sha256: sha256Hex(stableStringify(of.registry)),
    founder_enabled: of.founder_enabled === true,
    status: of.founder_enabled === true ? 'REGISTERED_PINNED_ENABLED' : 'REGISTERED_PINNED_DISABLED',
    default_gate: evaluateOpenFilmGate({ policy: p, policyMeta: meta, activation }),
    install_or_launch_performed: false,
    policy: meta,
  };
}

// Returns ENABLED only when (a) the registry still pins the expected upstream
// commit and exact package version, (b) the policy master switch stays in the
// founder's hands and is on, and (c) a matching founder activation record
// exists. No code path here starts the MCP server.
export function evaluateOpenFilmGate({ policy, policyMeta, activation } = {}) {
  const { policy: p, meta } = resolveRefinePolicyContext(policy, policyMeta);
  const of = p.openfilm;
  const entry = of.registry.find((r) => r && r.id === 'openfilm');
  const records = Array.isArray(activation?.records) ? activation.records : (activation ? [activation] : []);
  const validRecord = records.find((r) => r
    && r.role === 'founder'
    && r.founder_enabled === true
    && r.commit === of.expected_commit
    && r.package_pin === entry.package_pin
    && r.package_version === entry.package_version);
  const commitPinned = entry.commit === of.expected_commit && /^[a-f0-9]{40}$/.test(entry.commit);
  const argsPinned = Array.isArray(entry.args)
    && entry.args.includes(entry.package_pin)
    && entry.package_pin === `${entry.package_name}@${entry.package_version}`
    && !entry.args.some((a) => /@latest\b/i.test(String(a)));
  const checks = [
    { id: 'commit_pinned', status: commitPinned ? 'PASS' : 'FAIL', note: entry.commit },
    { id: 'package_pinned', status: argsPinned ? 'PASS' : 'FAIL', note: `${entry.package_pin} via ${entry.command} ${entry.args.join(' ')}` },
    { id: 'founder_master_switch', status: of.founder_enabled === true ? 'PASS' : 'GATED', note: `founder_enabled=${of.founder_enabled}` },
    { id: 'founder_activation_record', status: validRecord ? 'PASS' : 'GATED', note: validRecord ? String(validRecord.record_id ?? 'founder record') : 'no matching founder activation record' },
  ];
  const pinned = commitPinned && argsPinned;
  const enabled = pinned && of.founder_enabled === true && Boolean(validRecord);
  return {
    schema: OPENFILM_GATE_SCHEMA,
    quest: 'RQ-308',
    gate: 'openfilm_mcp',
    status: enabled ? 'ENABLED' : 'GATED_OFF',
    enabled,
    founder_enabled: of.founder_enabled === true,
    pinned,
    commit: entry.commit,
    package_pin: entry.package_pin,
    package_version: entry.package_version,
    package_name: entry.package_name,
    repo: entry.repo,
    role: entry.role,
    activation_record_id: validRecord ? validRecord.record_id ?? null : null,
    checks,
    reasons: enabled
      ? ['founder enabled OpenFilm and a matching founder activation record exists for the pinned commit and package']
      : checks.filter((c) => c.status !== 'PASS').map((c) => `${c.id}: ${c.note}`),
    server_launched: false,
    network_calls: 0,
    policy: meta,
  };
}

// Founder-only activation helper. The caller (founder UI / drill) must pass an
// explicit record; this never flips the master switch in the committed policy
// file and never launches anything.
export function recordFounderActivation(ledger, record, { policy, policyMeta } = {}) {
  const { policy: p } = resolveRefinePolicyContext(policy, policyMeta);
  const of = p.openfilm;
  const entry = of.registry.find((r) => r && r.id === 'openfilm');
  const base = ledger && typeof ledger === 'object' && Array.isArray(ledger.records) ? ledger : defaultOpenFilmActivationLedger();
  if (!record || typeof record !== 'object') throw new Error('founder activation record object is required');
  const problems = [];
  if (record.role !== 'founder') problems.push('role must be "founder"');
  if (record.founder_enabled !== true) problems.push('founder_enabled must be true');
  if (record.commit !== of.expected_commit) problems.push('commit must equal the pinned expected_commit');
  if (record.package_pin !== entry.package_pin) problems.push(`package_pin must be ${entry.package_pin}`);
  if (record.package_version !== entry.package_version) problems.push(`package_version must be ${entry.package_version}`);
  if (typeof record.activated_at !== 'string' || Number.isNaN(Date.parse(record.activated_at))) problems.push('activated_at must be an ISO-8601 timestamp');
  if (problems.length > 0) {
    const err = new Error(`invalid founder activation record: ${problems.join('; ')}`);
    err.code = 'REFINE_FOUNDER_ACTIVATION_INVALID';
    err.detail = problems;
    throw err;
  }
  const normalized = {
    record_id: record.record_id || `OA-${base.records.length + 1}`,
    role: 'founder',
    founder_enabled: true,
    commit: record.commit,
    package_pin: record.package_pin,
    package_version: record.package_version,
    activated_at: record.activated_at,
    scope: record.scope ?? 'founder_refinement_session',
    notes: typeof record.notes === 'string' ? record.notes : undefined,
  };
  return {
    ...base,
    schema: OPENFILM_ACTIVATION_SCHEMA,
    quest: 'RQ-308',
    status: 'ACTIVATED_BY_FOUNDER',
    founder_enabled: true,
    records: [...base.records, normalized],
  };
}
