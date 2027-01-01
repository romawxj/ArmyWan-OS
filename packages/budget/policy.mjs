// RQ-306 budget policy loader + validator.
//
// Every number, provider range, cap and approval rule comes from
// policies/budget-policy.yaml; this module only checks that the policy is
// internally consistent and refuses to run on a weak or partial policy.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const POLICY_PATH = path.join(REPO_ROOT, 'policies', 'budget-policy.yaml');
export const POLICY_SCHEMA = 'armywan.budget-policy.v1';

export class BudgetError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'BudgetError';
    this.code = code;
    this.details = details;
  }
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;

/** Parse YAML/JSON text based on file extension. */
export function parseStructuredFile(filePath, text) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.yaml' || ext === '.yml') return YAML.parse(text);
  return JSON.parse(text);
}

export function readStructuredFile(filePath) {
  return parseStructuredFile(filePath, fs.readFileSync(filePath, 'utf8'));
}

/**
 * Validate a parsed budget policy. Returns {ok, errors}; never throws for
 * shape problems (loadBudgetPolicy turns the errors into a BudgetError).
 */
export function validateBudgetPolicy(policy) {
  const errors = [];
  const err = (code, where, msg) => errors.push({ code, where, message: msg });
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
    return { ok: false, errors: [{ code: 'BUDGET_POLICY_NOT_OBJECT', where: '$', message: 'policy must be a mapping' }] };
  }
  if (policy.schema !== POLICY_SCHEMA) err('BUDGET_POLICY_SCHEMA', 'schema', `schema must be ${POLICY_SCHEMA}`);
  if (!isStr(policy.id)) err('BUDGET_POLICY_ID', 'id', 'id is required');
  if (!Number.isInteger(policy.version) || policy.version < 1) err('BUDGET_POLICY_VERSION', 'version', 'version must be a positive integer');
  if (!isStr(policy.currency)) err('BUDGET_POLICY_CURRENCY', 'currency', 'currency is required');
  if (!isStr(policy.pricing_disclaimer)) err('BUDGET_POLICY_DISCLAIMER', 'pricing_disclaimer', 'pricing_disclaimer is required (ranges are not real quotes)');

  // --- routing -------------------------------------------------------------
  const routing = policy.routing ?? {};
  if (routing.strategy !== 'local_free_first') err('BUDGET_POLICY_ROUTING', 'routing.strategy', 'strategy must be local_free_first (local free channels are the default)');
  if (routing.prefer_free_by_default !== true) err('BUDGET_POLICY_ROUTING', 'routing.prefer_free_by_default', 'prefer_free_by_default must be true');
  if (routing.skip_free_reason_required !== true) err('BUDGET_POLICY_ROUTING', 'routing.skip_free_reason_required', 'skip_free_reason_required must be true');
  if (!Number.isInteger(routing.skip_free_reason_min_chars) || routing.skip_free_reason_min_chars < 1) err('BUDGET_POLICY_ROUTING', 'routing.skip_free_reason_min_chars', 'skip_free_reason_min_chars must be a positive integer');

  // --- caps ----------------------------------------------------------------
  const caps = policy.caps ?? {};
  if (!isNum(caps.per_run_usd) || caps.per_run_usd <= 0) err('BUDGET_POLICY_CAPS', 'caps.per_run_usd', 'per_run_usd must be > 0');
  if (!isNum(caps.per_day_usd) || caps.per_day_usd <= 0) err('BUDGET_POLICY_CAPS', 'caps.per_day_usd', 'per_day_usd must be > 0');
  if (isNum(caps.per_run_usd) && isNum(caps.per_day_usd) && caps.per_run_usd > caps.per_day_usd) err('BUDGET_POLICY_CAPS', 'caps.per_run_usd', 'per_run_usd must not exceed per_day_usd');
  if (caps.comparison !== 'worst_case_upper_bound') err('BUDGET_POLICY_CAPS', 'caps.comparison', 'comparison must be worst_case_upper_bound (freeze on the upper bound)');

  // --- approval ------------------------------------------------------------
  const approval = policy.approval ?? {};
  if (!Array.isArray(approval.allowed_approvers) || approval.allowed_approvers.length === 0) err('BUDGET_POLICY_APPROVAL', 'approval.allowed_approvers', 'allowed_approvers must be a non-empty list');
  if (!isStr(approval.approver_role) || !(approval.allowed_approvers ?? []).includes(approval.approver_role)) err('BUDGET_POLICY_APPROVAL', 'approval.approver_role', 'approver_role must be one of allowed_approvers');
  if (approval.approver_must_differ_from_executor !== true) err('BUDGET_POLICY_APPROVAL', 'approval.approver_must_differ_from_executor', 'approver_must_differ_from_executor must be true');
  if (approval.permit_approval_of_own_request === true) err('BUDGET_POLICY_APPROVAL', 'approval.permit_approval_of_own_request', 'self-approval must not be permitted');
  if (!isStr(approval.default_executor)) err('BUDGET_POLICY_APPROVAL', 'approval.default_executor', 'default_executor is required');
  if (isStr(approval.default_executor) && (approval.allowed_approvers ?? []).includes(approval.default_executor)) err('BUDGET_POLICY_APPROVAL', 'approval.default_executor', 'default_executor must not be an allowed approver');
  if (approval.scope !== 'estimate') err('BUDGET_POLICY_APPROVAL', 'approval.scope', 'scope must be estimate (one-time, bound to run + estimate)');
  if (approval.one_time !== true) err('BUDGET_POLICY_APPROVAL', 'approval.one_time', 'one_time must be true');
  if (approval.resume_requires !== 'founder_approval') err('BUDGET_POLICY_APPROVAL', 'approval.resume_requires', 'resume_requires must be founder_approval');

  // --- ledger --------------------------------------------------------------
  const ledger = policy.ledger ?? {};
  if (!isStr(ledger.default_dir) || !isStr(ledger.state_file)) err('BUDGET_POLICY_LEDGER', 'ledger', 'default_dir and state_file are required');
  if (!isNum(ledger.variance_tolerance) || ledger.variance_tolerance <= 0 || ledger.variance_tolerance > 1) err('BUDGET_POLICY_LEDGER', 'ledger.variance_tolerance', 'variance_tolerance must be in (0, 1]');
  if (ledger.variance_basis !== 'midpoint_expected') err('BUDGET_POLICY_LEDGER', 'ledger.variance_basis', 'variance_basis must be midpoint_expected');
  if (ledger.out_of_tolerance_status !== 'variance_review') err('BUDGET_POLICY_LEDGER', 'ledger.out_of_tolerance_status', 'out_of_tolerance_status must be variance_review');

  // --- operation card ------------------------------------------------------
  const card = policy.operation_card ?? {};
  if (card.schema !== 'armywan.budget-operation-card.v1') err('BUDGET_POLICY_CARD', 'operation_card.schema', 'operation_card.schema must be armywan.budget-operation-card.v1');
  if (card.kind !== 'budget.over_limit') err('BUDGET_POLICY_CARD', 'operation_card.kind', 'operation_card.kind must be budget.over_limit');

  // --- providers -----------------------------------------------------------
  const providers = policy.providers ?? {};
  const providerIds = Object.keys(providers);
  if (providerIds.length < 2) err('BUDGET_POLICY_PROVIDERS', 'providers', 'at least one free and one paid provider must be registered');
  let freeCount = 0;
  let paidCount = 0;
  for (const id of providerIds) {
    const p = providers[id] ?? {};
    const at = `providers.${id}`;
    if (p.kind !== 'free' && p.kind !== 'paid') err('BUDGET_POLICY_PROVIDER', `${at}.kind`, 'kind must be free or paid');
    if (p.kind === 'free') freeCount++;
    if (p.kind === 'paid') paidCount++;
    if (!isStr(p.label)) err('BUDGET_POLICY_PROVIDER', `${at}.label`, 'label is required');
    if (!isStr(p.unit)) err('BUDGET_POLICY_PROVIDER', `${at}.unit`, 'unit is required');
    if (!isStr(p.basis)) err('BUDGET_POLICY_PROVIDER', `${at}.basis`, 'basis (why this range) is required');
    if (!isStr(p.pricing_status)) err('BUDGET_POLICY_PROVIDER', `${at}.pricing_status`, 'pricing_status is required');
    const range = p.cost_range_usd ?? {};
    if (!isNum(range.min) || !isNum(range.max) || range.min < 0 || range.max < range.min) {
      err('BUDGET_POLICY_PROVIDER', `${at}.cost_range_usd`, 'cost_range_usd must be {min, max} with 0 <= min <= max');
    } else if (p.kind === 'free' && range.max !== 0) {
      err('BUDGET_POLICY_PROVIDER', `${at}.cost_range_usd`, 'a free channel must have a 0–0 range');
    } else if (p.kind === 'paid' && range.max <= 0) {
      err('BUDGET_POLICY_PROVIDER', `${at}.cost_range_usd`, 'a paid provider must have max > 0');
    }
  }
  if (freeCount === 0) err('BUDGET_POLICY_PROVIDERS', 'providers', 'at least one free channel is required (local free first)');
  if (paidCount === 0) err('BUDGET_POLICY_PROVIDERS', 'providers', 'at least one paid provider must be registered with a cost range');

  // --- capabilities --------------------------------------------------------
  const capabilities = policy.capabilities ?? {};
  if (Object.keys(capabilities).length === 0) err('BUDGET_POLICY_CAPABILITIES', 'capabilities', 'at least one capability is required');
  for (const [id, cap] of Object.entries(capabilities)) {
    const at = `capabilities.${id}`;
    if (!isStr(cap?.label)) err('BUDGET_POLICY_CAPABILITY', `${at}.label`, 'label is required');
    if (!Array.isArray(cap?.free_channels) || cap.free_channels.length === 0) {
      err('BUDGET_POLICY_CAPABILITY', `${at}.free_channels`, 'free_channels must be a non-empty list');
    } else {
      for (const pid of cap.free_channels) {
        if (!providers[pid]) err('BUDGET_POLICY_CAPABILITY', `${at}.free_channels`, `unknown provider ${pid}`);
        else if (providers[pid].kind !== 'free') err('BUDGET_POLICY_CAPABILITY', `${at}.free_channels`, `${pid} is not a free channel`);
      }
    }
    if (!Array.isArray(cap?.paid_providers ?? [])) err('BUDGET_POLICY_CAPABILITY', `${at}.paid_providers`, 'paid_providers must be a list');
    for (const pid of cap?.paid_providers ?? []) {
      if (!providers[pid]) err('BUDGET_POLICY_CAPABILITY', `${at}.paid_providers`, `unknown provider ${pid}`);
      else if (providers[pid].kind !== 'paid') err('BUDGET_POLICY_CAPABILITY', `${at}.paid_providers`, `${pid} is not a paid provider`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Load + validate policies/budget-policy.yaml. Throws BudgetError on a weak policy. */
export function loadBudgetPolicy({ root = REPO_ROOT, policyPath = POLICY_PATH } = {}) {
  const resolved = path.resolve(root, policyPath);
  if (!fs.existsSync(resolved)) {
    throw new BudgetError('BUDGET_POLICY_MISSING', `budget policy not found: ${resolved}`);
  }
  let policy;
  try {
    policy = readStructuredFile(resolved);
  } catch (error) {
    throw new BudgetError('BUDGET_POLICY_UNPARSEABLE', `cannot parse budget policy ${resolved}: ${error.message}`);
  }
  const report = validateBudgetPolicy(policy);
  if (!report.ok) {
    throw new BudgetError('BUDGET_POLICY_INVALID', `budget policy rejected: ${report.errors.length} problem(s): ${report.errors.map((e) => `${e.where}: ${e.message}`).join('; ')}`, { errors: report.errors });
  }
  return { ...policy, _source: path.relative(root, resolved).replace(/\\/g, '/') || 'policies/budget-policy.yaml' };
}

/** Compact policy facts for evidence / CLI output. */
export function policySummary(policy) {
  const providers = Object.entries(policy.providers).map(([id, p]) => ({
    id, label: p.label, kind: p.kind, unit: p.unit,
    cost_range_usd: { min: p.cost_range_usd.min, max: p.cost_range_usd.max },
    pricing_status: p.pricing_status, basis: p.basis,
  }));
  return {
    schema: policy.schema,
    version: policy.version,
    id: policy.id,
    source: policy._source ?? null,
    currency: policy.currency,
    pricing_disclaimer: policy.pricing_disclaimer,
    routing: policy.routing,
    caps: policy.caps,
    approval: policy.approval,
    ledger: policy.ledger,
    operation_card: policy.operation_card,
    providers,
    capabilities: policy.capabilities,
  };
}
