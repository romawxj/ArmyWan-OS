// RQ-306 pre-render estimator: job -> itemised cost range + cap verdict.
//
// Pure module: buildEstimate() never mutates the ledger. The ledger (ledger.mjs)
// records the result: within limit -> authorized, over limit -> frozen + card.

import crypto from 'node:crypto';
import { BudgetError } from './policy.mjs';

export const ESTIMATE_SCHEMA = 'armywan.budget-estimate.v1';
export const CARD_SCHEMA = 'armywan.budget-operation-card.v1';
export const JOB_SCHEMA = 'armywan.render-job.v1';

export const round6 = (n) => Math.round((n + Number.EPSILON) * 1e6) / 1e6;
const EPS = 1e-9;

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Local calendar date (YYYY-MM-DD) for a Date or ISO string. */
export function localDateOf(value = new Date()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new BudgetError('INVALID_DATE', `not a valid date: ${value}`);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Amount already committed on `date` across all runs, excluding one run.
 *  - runs with recorded actuals count at actual total (bills beat reservations);
 *  - runs that were allowed to produce (authorized / resumed) but have no
 *    actuals count at their worst-case estimate upper bound;
 *  - frozen / approved-but-not-resumed / completed-with-actuals handled above.
 */
export function committedOnDate(state, date, { excludeRunId = null } = {}) {
  if (!state || !state.runs) return 0;
  let sum = 0;
  for (const run of Object.values(state.runs)) {
    if (excludeRunId && run.run_id === excludeRunId) continue;
    if (run.date !== date) continue;
    if (run.actuals) {
      sum += run.actuals.total_usd;
      continue;
    }
    if (run.status === 'authorized' || run.status === 'resumed') {
      sum += run.estimate?.subtotal?.max ?? 0;
    }
  }
  return round6(sum);
}

function normalizeRunId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,63}$/.test(value)) {
    throw new BudgetError('INVALID_RUN_ID', 'job.run_id must be 3–64 chars of lowercase letters, digits, dot, underscore or dash (e.g. "run-paid-001")');
  }
  return value;
}

/** Validate the job envelope (provider resolution happens per item). */
export function normalizeJob(policy, job, { date } = {}) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) throw new BudgetError('INVALID_JOB', 'job must be an object');
  if (job.schema && job.schema !== JOB_SCHEMA) throw new BudgetError('INVALID_JOB', `job.schema must be ${JOB_SCHEMA}`);
  const run_id = normalizeRunId(job.run_id);
  if (!Array.isArray(job.items) || job.items.length === 0) throw new BudgetError('INVALID_JOB', 'job.items must be a non-empty list');
  const requester = job.requester ?? policy.approval.default_executor;
  if (typeof requester !== 'string' || requester.trim() === '') throw new BudgetError('INVALID_JOB', 'job.requester must be a non-empty string');
  const resolvedDate = job.date ?? date ?? localDateOf(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(resolvedDate)) throw new BudgetError('INVALID_DATE', `job.date must be YYYY-MM-DD, got ${resolvedDate}`);

  const seen = new Set();
  const items = job.items.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw new BudgetError('INVALID_JOB_ITEM', `items[${index}] must be an object`);
    const id = raw.id;
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(id)) throw new BudgetError('INVALID_JOB_ITEM', `items[${index}].id must be a short identifier (letters/digits/._-)`);
    if (seen.has(id)) throw new BudgetError('DUPLICATE_ITEM_ID', `duplicate item id "${id}"`);
    seen.add(id);
    if (typeof raw.capability !== 'string' || !policy.capabilities[raw.capability]) {
      throw new BudgetError('UNKNOWN_CAPABILITY', `item "${id}": unknown capability "${raw.capability}" (known: ${Object.keys(policy.capabilities).join(', ')})`, { item_id: id, capability: raw.capability ?? null });
    }
    if (typeof raw.quantity !== 'number' || !Number.isFinite(raw.quantity) || raw.quantity <= 0) {
      throw new BudgetError('INVALID_QUANTITY', `item "${id}": quantity must be a positive number`, { item_id: id });
    }
    const channel = raw.channel ?? 'auto';
    if (!['auto', 'free', 'paid'].includes(channel)) throw new BudgetError('INVALID_CHANNEL', `item "${id}": channel must be auto/free/paid`, { item_id: id });
    if (raw.provider != null && (typeof raw.provider !== 'string' || !policy.providers[raw.provider])) {
      throw new BudgetError('UNKNOWN_PROVIDER', `item "${id}": unknown provider "${raw.provider}" (known: ${Object.keys(policy.providers).join(', ')})`, { item_id: id, provider: raw.provider });
    }
    if (raw.skip_free_reason != null && typeof raw.skip_free_reason !== 'string') {
      throw new BudgetError('INVALID_SKIP_FREE_REASON', `item "${id}": skip_free_reason must be a string`, { item_id: id });
    }
    return {
      id, capability: raw.capability, quantity: raw.quantity, channel,
      provider: raw.provider ?? null, unit: raw.unit ?? null,
      skip_free_reason: raw.skip_free_reason ?? null,
    };
  });
  return { run_id, title: typeof job.title === 'string' && job.title.trim() ? job.title.trim() : run_id, requester, date: resolvedDate, items };
}

/**
 * Resolve one job item to a concrete provider, enforcing local-free-first and
 * the skip-free-reason rule. Returns an item estimate line.
 */
export function estimateItem(policy, rawItem) {
  const cap = policy.capabilities[rawItem.capability];
  const free = cap.free_channels;
  const paid = cap.paid_providers ?? [];
  const { id } = rawItem;
  const requested = rawItem.provider;
  let providerId;
  let routing;

  if (requested) {
    if (free.includes(requested)) {
      if (rawItem.channel === 'paid') throw new BudgetError('PROVIDER_CHANNEL_MISMATCH', `item "${id}": provider ${requested} is a free channel but channel=paid`, { item_id: id });
      providerId = requested;
      routing = 'explicit_free';
    } else if (paid.includes(requested)) {
      if (rawItem.channel === 'free') throw new BudgetError('PROVIDER_CHANNEL_MISMATCH', `item "${id}": provider ${requested} is paid but channel=free`, { item_id: id });
      providerId = requested;
      routing = 'paid';
    } else {
      throw new BudgetError('PROVIDER_NOT_FOR_CAPABILITY', `item "${id}": provider ${requested} is not registered for capability ${rawItem.capability} (free: ${free.join(', ')}; paid: ${paid.join(', ') || 'none'})`, { item_id: id, capability: rawItem.capability, provider: requested });
    }
  } else if (rawItem.channel === 'paid') {
    if (paid.length === 0) throw new BudgetError('NO_PAID_PROVIDER', `item "${id}": capability ${rawItem.capability} has no paid provider; use the local free channel`, { item_id: id, capability: rawItem.capability });
    providerId = paid[0];
    routing = 'paid';
  } else {
    // channel=auto (or free) with no provider -> local free default.
    providerId = free[0];
    routing = 'default_free';
  }

  const provider = policy.providers[providerId];
  if (rawItem.unit && rawItem.unit !== provider.unit) {
    throw new BudgetError('UNIT_MISMATCH', `item "${id}": unit "${rawItem.unit}" does not match ${providerId}'s unit "${provider.unit}"`, { item_id: id, unit: rawItem.unit, provider_unit: provider.unit });
  }

  let skipFree = { skipped: false, reason: null, free_channels_available: [...free] };
  if (provider.kind === 'paid') {
    const freeAvailable = free.length > 0;
    const minChars = policy.routing.skip_free_reason_min_chars;
    const reason = (rawItem.skip_free_reason ?? '').trim();
    if (freeAvailable && policy.routing.skip_free_reason_required && reason.length < minChars) {
      throw new BudgetError(
        'FREE_CHANNEL_SKIP_REASON_REQUIRED',
        `item "${id}" wants paid provider ${providerId} but a local free channel (${free.join(', ')}) exists: write skip_free_reason (≥${minChars} chars) explaining why free is not enough. Given: ${reason ? `"${reason}" (${reason.length} chars)` : 'none'}.`,
        { item_id: id, capability: rawItem.capability, provider: providerId, free_channels: [...free], min_chars: minChars, given_chars: reason.length },
      );
    }
    skipFree = { skipped: true, reason, free_channels_available: [...free] };
  }

  const unit = provider.unit;
  const q = rawItem.quantity;
  const min = round6(provider.cost_range_usd.min * q);
  const max = round6(provider.cost_range_usd.max * q);
  const expected = round6(((provider.cost_range_usd.min + provider.cost_range_usd.max) / 2) * q);

  return {
    item_id: id,
    capability: rawItem.capability,
    capability_label: cap.label,
    provider: providerId,
    provider_label: provider.label,
    provider_kind: provider.kind,
    quantity: q,
    unit,
    unit_cost_range_usd: { min: provider.cost_range_usd.min, max: provider.cost_range_usd.max },
    estimated_usd: { min, max, expected },
    pricing_status: provider.pricing_status,
    basis: provider.basis,
    routing,
    skip_free: skipFree,
  };
}

export function estimateIdFor(policy, job, items) {
  const payload = {
    policy: `${policy.id}@${policy.version}`,
    run_id: job.run_id,
    date: job.date,
    items: items.map((i) => ({ id: i.item_id, provider: i.provider, quantity: i.quantity, unit: i.unit })),
  };
  return `be-${sha256Hex(stableStringify(payload)).slice(0, 12)}`;
}

/**
 * Build the full estimate, including cap context and verdict.
 * @param {object} policy loaded budget policy
 * @param {object} job render job
 * @param {{state?: object, now?: Date|string, date?: string}} [opts]
 */
export function buildEstimate(policy, job, { state = null, now = new Date(), date } = {}) {
  const normalized = normalizeJob(policy, job, { date });
  const items = normalized.items.map((item) => estimateItem(policy, item));

  let min = 0;
  let max = 0;
  let expected = 0;
  for (const it of items) { min += it.estimated_usd.min; max += it.estimated_usd.max; expected += it.estimated_usd.expected; }
  min = round6(min); max = round6(max); expected = round6(expected);

  const perRun = policy.caps.per_run_usd;
  const perDay = policy.caps.per_day_usd;
  const committedToday = state ? committedOnDate(state, normalized.date, { excludeRunId: normalized.run_id }) : 0;
  const remainingRun = round6(perRun);
  const remainingDay = round6(perDay - committedToday);

  const reasons = [];
  if (max > remainingRun + EPS) reasons.push('per_run_cap_exceeded');
  if (max > remainingDay + EPS) reasons.push('per_day_cap_exceeded');
  const overLimit = reasons.length > 0;

  const estimate = {
    schema: ESTIMATE_SCHEMA,
    estimate_id: estimateIdFor(policy, normalized, items),
    run_id: normalized.run_id,
    title: normalized.title,
    requester: normalized.requester,
    date: normalized.date,
    created_at: new Date(now).toISOString(),
    currency: policy.currency,
    policy: { id: policy.id, version: policy.version, source: policy._source ?? null },
    routing: {
      strategy: policy.routing.strategy,
      prefer_free_by_default: policy.routing.prefer_free_by_default,
      skip_free_reason_required: policy.routing.skip_free_reason_required,
      skip_free_reason_min_chars: policy.routing.skip_free_reason_min_chars,
    },
    items,
    subtotal: { min, max, expected },
    caps: {
      comparison: policy.caps.comparison,
      per_run_usd: perRun,
      per_day_usd: perDay,
      committed_today_usd: committedToday,
      remaining_run_usd: remainingRun,
      remaining_day_usd: remainingDay,
    },
    verdict: overLimit ? 'over_limit' : 'within_limit',
    production_allowed: !overLimit,
    requires_founder_approval: overLimit,
    reasons,
    over_by: overLimit
      ? {
          per_run_usd: Math.max(0, round6(max - remainingRun)),
          per_day_usd: Math.max(0, round6(max - remainingDay)),
        }
      : null,
    skip_free_items: items.filter((i) => i.skip_free.skipped).map((i) => ({ item_id: i.item_id, provider: i.provider, reason: i.skip_free.reason, free_channels_available: i.skip_free.free_channels_available })),
    free_channel_used: items.filter((i) => i.provider_kind === 'free').length,
    paid_item_count: items.filter((i) => i.provider_kind === 'paid').length,
    notes: [
      '估价区间 [min,max] 来自 policies/budget-policy.yaml 的供应商成本区间 × 数量；max 用于冻结判定（保守上界），expected=(min+max)/2 用于事后偏差台账。',
      '付费区间为预留估算区间，不是供应商现价或账单。',
      '冻结只表示本单未放行：未发生任何付费调用；批准只是让该 estimate 一次性超限放行，不会修改全局 caps。',
    ],
  };
  return estimate;
}

/** Human-facing operation card for a frozen estimate. */
export function makeOperationCard(policy, estimate, { now = new Date(), ledgerDir = null } = {}) {
  const { caps, subtotal, over_by: overBy } = estimate;
  const money = (n) => `$${Number(n).toFixed(2)}`;
  const ledgerFlag = ledgerDir ? ` --ledger "${ledgerDir}"` : '';
  const approveCmd = `node tools/estimate-cost.mjs approve --run ${estimate.run_id} --estimate ${estimate.estimate_id} --approver founder --executor ${estimate.requester} --amount ${subtotal.max.toFixed(2)} --reason "<一句话理由>"${ledgerFlag}`;
  const resumeCmd = `node tools/estimate-cost.mjs resume --run ${estimate.run_id} --executor ${estimate.requester}${ledgerFlag}`;
  const freeAll = [...new Set(estimate.skip_free_items.flatMap((i) => i.free_channels_available))];
  const paidItems = estimate.items.filter((i) => i.provider_kind === 'paid');

  const why = [];
  if (estimate.reasons.includes('per_run_cap_exceeded')) why.push(`估价上界 ${money(subtotal.max)} 超过单次上限 ${money(caps.per_run_usd)}（超出 ${money(overBy.per_run_usd)}）`);
  if (estimate.reasons.includes('per_day_cap_exceeded')) why.push(`当日已承诺 ${money(caps.committed_today_usd)}，剩余 ${money(Math.max(0, caps.remaining_day_usd))}（单日上限 ${money(caps.per_day_usd)}），估价上界超出当日剩余 ${money(overBy.per_day_usd)}`);

  return {
    schema: CARD_SCHEMA,
    card_id: `BOC-${estimate.run_id}`,
    kind: policy.operation_card.kind,
    status: policy.approval.frozen_status,
    created_at: new Date(now).toISOString(),
    run_id: estimate.run_id,
    estimate_id: estimate.estimate_id,
    title: `预算超限 · 需创始人批准（${estimate.run_id}）`,
    title_en: 'Budget over limit — founder approval required before rendering',
    what_happened: `渲染前估价已算出：${estimate.title} 的最坏估价 ${money(subtotal.max)}（区间 ${money(subtotal.min)}–${money(subtotal.max)}），触发上限，任务已冻结；尚未发生任何付费调用。`,
    why_frozen: why,
    requested_by: estimate.requester,
    executor: estimate.requester,
    approver_role: policy.approval.approver_role,
    approver_must_differ_from_executor: policy.approval.approver_must_differ_from_executor,
    amounts: {
      currency: estimate.currency,
      estimate_min_usd: subtotal.min,
      estimate_max_usd: subtotal.max,
      estimate_expected_usd: subtotal.expected,
      per_run_cap_usd: caps.per_run_usd,
      per_day_cap_usd: caps.per_day_usd,
      committed_today_usd: caps.committed_today_usd,
      remaining_run_usd: caps.remaining_run_usd,
      remaining_day_usd: caps.remaining_day_usd,
      over_by_per_run_usd: overBy.per_run_usd,
      over_by_per_day_usd: overBy.per_day_usd,
      // 批准金额必须 ≥ 上界；这里给出刚好覆盖上界的金额。
      approval_amount_required_usd: subtotal.max,
    },
    decision_needed: '请创始人选择：批准本次超限（一次性，仅绑定该 run + estimate），或退回改用本地免费通道 / 缩小范围后重估。不操作 = 继续冻结。',
    options: [
      {
        id: 'approve',
        label: '批准本次超限（一次性，仅此估价）',
        detail: `批准金额 ${money(subtotal.max)}（= 估价上界）。批准人必须是 founder 且不能是执行人 ${estimate.requester}；批准后由执行人 resume 才恢复生产。`,
        command: approveCmd,
        then: resumeCmd,
      },
      {
        id: 'switch_to_free',
        label: '改用本地免费通道重新估价（$0）',
        detail: `把 ${paidItems.map((i) => `${i.item_id}:${i.provider}`).join('、') || '付费项'} 改回本地免费通道（${freeAll.join(', ') || '无'}），去掉 skip_free_reason 后重新运行 estimate；不会自动降级。`,
      },
      {
        id: 'reduce_scope',
        label: '缩小范围 / 换更便宜供应商后重新估价',
        detail: '减少付费镜头的秒数或张数，或在同一能力的付费候选里换区间更低的供应商，然后重新运行 estimate。',
      },
    ],
    guard: {
      approver_not_executor: true,
      one_time: true,
      bound_to: { run_id: estimate.run_id, estimate_id: estimate.estimate_id },
      amount_must_cover_usd: subtotal.max,
      approval_changes_global_caps: false,
    },
    how_to_approve: `由创始人（approver=founder，且 ≠ 执行人 ${estimate.requester}）执行 approve；随后执行人执行 resume。两条命令都在 tools/estimate-cost.mjs，记录进 ledger。`,
    estimate_snapshot: {
      estimate_id: estimate.estimate_id,
      title: estimate.title,
      date: estimate.date,
      subtotal: estimate.subtotal,
      caps: estimate.caps,
      items: estimate.items.map((i) => ({ item_id: i.item_id, provider: i.provider, provider_kind: i.provider_kind, quantity: i.quantity, unit: i.unit, estimated_usd: i.estimated_usd, skip_free: i.skip_free })),
    },
  };
}
