/**
 * ArmyWan v5 Portal — 「模型与配额」 backend (RQ-321 / task-17).
 *
 * Owns the routing view over integrations/dsh-settings/model-registry.yaml:
 *   GET  /api/v5/routing/state     read-only pool / tier / budget / draft / audit / consistency
 *   POST /api/v5/routing/draft     save a tier primary/fallback draft (revision checked)
 *   POST /api/v5/routing/confirm   approval_receipt + draft -> atomic registry write -> rebuild -> consistency
 *   POST /api/v5/routing/budgets   save budgets into the registry immediately
 *   POST /api/v5/routing/trial     one real routing trial through tools/routing-trial.mjs (budget-gated)
 *
 * Security posture:
 *   - Everything is read fresh from disk on each request (other operators may edit the registry).
 *   - Client input only ever selects registry model ids / tier ids / budget numbers; no path,
 *     shell string, command or arbitrary registry field is accepted from a request.
 *   - Credentials: only env-var presence and credential-store KEY NAMES are checked. No value is
 *     ever read into the response, echoed, logged or accepted from the UI.
 *   - Writes are atomic (tmp + rename) and always audited (who / when / before / after / receipt).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';
import { V5Error } from './v5-errors.mjs';

export const ROUTING_REL = Object.freeze({
  registry: 'integrations/dsh-settings/model-registry.yaml',
  presets: 'integrations/dsh-armywan-v5/presets.js',
  roster: 'integrations/dsh-armywan-v5/roster.json',
  rebuild: 'integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs',
  trial: 'tools/routing-trial.mjs',
});

const VERIFIED_STATUSES = new Set(['STAGING_VERIFIED', 'PRODUCTION_VERIFIED']);
const SUBSCRIPTION_MODES = new Set(['subscription_quota', 'free_local']);
const MAX_CAP = 1_000_000;
const MAX_RECEIPT = 200;
const MAX_NOTE = 500;
const MAX_ACTOR = 80;
const MAX_TRIAL_REASON = 200;
const AUDIT_LIMIT = 40;
const REBUILD_TIMEOUT_MS = 180_000;
const TRIAL_TIMEOUT_MS = 180_000;
const JSON_LIMIT = 64 * 1024;

function sha256Hex(text) { return createHash('sha256').update(text, 'utf8').digest('hex'); }
function sha256FileHex(file) {
  try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
}
function compactSha(sha) { return typeof sha === 'string' ? sha.slice(0, 16) : null; }
function isPlainObject(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
function sameArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
function asStringArray(v) { return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; }

function writeFileAtomic(file, text) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* best effort */ }
    throw error;
  }
}

function auditId() { return `ra-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`; }

/* -------------------------------------------------------------------------- */
/* Errors                                                                      */
/* -------------------------------------------------------------------------- */

function badRequest(code, message, details) { return new V5Error(400, code, message, details); }
function conflict(code, message, details) { return new V5Error(409, code, message, details); }

/* -------------------------------------------------------------------------- */
/* Small validators                                                            */
/* -------------------------------------------------------------------------- */

function normalizeActor(value) {
  if (value === undefined || value === null) return 'founder';
  if (typeof value !== 'string') throw badRequest('INVALID_ACTOR', 'actor 必须是字符串。');
  const actor = value.trim();
  if (!actor || actor.length > MAX_ACTOR) throw badRequest('INVALID_ACTOR', `actor 长度需在 1–${MAX_ACTOR} 之间。`);
  if (/[\u0000-\u001f\u007f]/.test(actor)) throw badRequest('INVALID_ACTOR', 'actor 不能包含控制字符。');
  return actor;
}

function normalizeReceipt(value, { required = true } = {}) {
  if (value === undefined || value === null) {
    if (required) throw badRequest('APPROVAL_RECEIPT_REQUIRED', '确认改动必须填写审批回执号（approval_receipt）。');
    return null;
  }
  if (typeof value !== 'string') throw badRequest('INVALID_APPROVAL_RECEIPT', 'approval_receipt 必须是字符串。');
  const receipt = value.trim();
  if (!receipt) {
    if (required) throw badRequest('APPROVAL_RECEIPT_REQUIRED', '审批回执号不能为空。');
    return null;
  }
  if (receipt.length > MAX_RECEIPT) throw badRequest('INVALID_APPROVAL_RECEIPT', `审批回执号不能超过 ${MAX_RECEIPT} 个字符。`);
  if (/[\u0000-\u001f\u007f]/.test(receipt)) throw badRequest('INVALID_APPROVAL_RECEIPT', '审批回执号不能包含控制字符。');
  return receipt;
}

function normalizeNote(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw badRequest('INVALID_NOTE', 'note 必须是字符串。');
  const note = value.trim();
  if (note.length > MAX_NOTE) throw badRequest('INVALID_NOTE', `note 不能超过 ${MAX_NOTE} 个字符。`);
  return note;
}

function assertOnlyKeys(obj, allowed, code = 'UNKNOWN_FIELD') {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw badRequest(code, `不支持的字段：${String(key).slice(0, 40)}。`, { field: String(key).slice(0, 40) });
  }
}

/* -------------------------------------------------------------------------- */
/* Registry read                                                               */
/* -------------------------------------------------------------------------- */

function loadRegistry(registryPath) {
  let raw;
  try {
    raw = fs.readFileSync(registryPath, 'utf8');
  } catch {
    throw new V5Error(503, 'REGISTRY_UNAVAILABLE', '模型注册表读不到：integrations/dsh-settings/model-registry.yaml。');
  }
  let doc;
  try {
    doc = YAML.parseDocument(raw);
  } catch (error) {
    throw new V5Error(503, 'REGISTRY_UNREADABLE', `模型注册表无法解析：${String(error?.message || error).slice(0, 200)}`);
  }
  if (doc.errors && doc.errors.length) {
    throw new V5Error(503, 'REGISTRY_UNREADABLE', `模型注册表 YAML 语法错误：${String(doc.errors[0]?.message || '').slice(0, 200)}`);
  }
  const data = doc.toJS();
  if (!isPlainObject(data)) throw new V5Error(503, 'REGISTRY_UNREADABLE', '模型注册表不是对象。');
  if (!isPlainObject(data.tiers) || !Array.isArray(data.models) || !Array.isArray(data.routing_segments)) {
    throw new V5Error(503, 'REGISTRY_SCHEMA_UNSUPPORTED', '模型注册表缺少 models / tiers / routing_segments（需要 v3 结构）。');
  }
  return { raw, doc, data, sha256: sha256Hex(raw), bytes: Buffer.byteLength(raw, 'utf8') };
}

/* -------------------------------------------------------------------------- */
/* Credentials — presence only, never values                                   */
/* -------------------------------------------------------------------------- */

function readCredentialNames(dshHome) {
  const dir = dshHome || path.join(os.homedir(), '.dsh');
  const file = path.join(dir, '.credentials.yaml');
  const out = { file_present: false, names: new Set(), readable: false };
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  out.file_present = true;
  try {
    const parsed = YAML.parse(text);
    if (isPlainObject(parsed)) {
      for (const bucket of ['refs', 'records']) {
        if (isPlainObject(parsed[bucket])) {
          for (const name of Object.keys(parsed[bucket])) out.names.add(name);
        }
      }
    }
    out.readable = true;
  } catch {
    out.readable = false;
  }
  return out;
}

function computeKeyStatus(providers, dshHome) {
  const creds = readCredentialNames(dshHome);
  const out = [];
  for (const provider of providers) {
    const envNameRaw = provider?.api_key_env;
    const envName = typeof envNameRaw === 'string' ? envNameRaw.trim() : '';
    const validName = /^[A-Za-z_][A-Za-z0-9_]*$/.test(envName);
    let envPresent = false;
    if (validName) {
      const value = process.env[envName];
      envPresent = typeof value === 'string' && value.trim().length > 0;
    }
    const credentialNamePresent = validName ? creds.names.has(envName) : false;
    let status = 'UNKNOWN';
    if (validName) status = (envPresent || credentialNamePresent) ? 'PRESENT' : 'ABSENT';
    out.push({
      provider: provider?.id ?? null,
      key_name: validName ? envName : null,
      env_var: validName ? envName : null,
      env_present: envPresent,
      credential_name_present: credentialNamePresent,
      credentials_file_present: creds.file_present,
      credentials_file_readable: creds.readable,
      status,
      source: envPresent ? 'env' : (credentialNamePresent ? 'credentials' : null),
      note: '只检查环境变量是否存在与该 key 名是否出现在凭据库索引中；不读取、不回显、不接收密钥值。',
    });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Views / projections                                                         */
/* -------------------------------------------------------------------------- */

function isEditableTier(tierId, tier) {
  if (!tier || typeof tier !== 'object') return false;
  if (tier.calls_model === false) return false;
  if (['deterministic'].includes(tierId)) return false;
  return Array.isArray(tier.eligible) && tier.eligible.length > 0;
}

function modelProviderMap(data) {
  const out = {};
  for (const m of data.models || []) if (m && typeof m.id === 'string') out[m.id] = m;
  return out;
}

function providerMap(data) {
  const out = {};
  for (const p of data.providers || []) if (p && typeof p.id === 'string') out[p.id] = p;
  return out;
}

function effectiveCostStatus(model, provider) {
  return model?.cost_status || provider?.cost_status || 'NOT_CONFIRMED';
}
function effectiveBillingMode(model, provider) {
  return model?.billing_mode || provider?.billing_mode || null;
}

function buildModelViews(data, keyStatus) {
  const providers = providerMap(data);
  const keyByProvider = {};
  for (const k of keyStatus) keyByProvider[k.provider] = k;
  const tiers = data.tiers || {};
  return (data.models || []).filter((m) => m && typeof m.id === 'string').map((m) => {
    const p = providers[m.provider] || {};
    const verified = VERIFIED_STATUSES.has(m.binding_status);
    const tierIds = Object.entries(tiers).filter(([, t]) => Array.isArray(t?.eligible) && t.eligible.includes(m.id)).map(([id]) => id);
    return {
      id: m.id,
      official_name: m.official_name || m.name || m.id,
      provider: m.provider || null,
      provider_display_name: p.display_name || m.provider || null,
      category: m.category || null,
      modalities: asStringArray(m.modalities),
      capabilities: asStringArray(m.capabilities),
      tiers: tierIds,
      declared_tiers: asStringArray(m.tiers),
      binding_status: m.binding_status || 'UNVALIDATED',
      verified,
      unvalidated: !verified,
      cost_status: effectiveCostStatus(m, p),
      billing_mode: effectiveBillingMode(m, p),
      billing_mode_intended: m.billing_mode_intended || null,
      billing_mode_status: m.billing_mode_status || null,
      gated: Boolean(m.gated ?? p.gated ?? false),
      context_tokens: typeof m.context_tokens === 'number' ? m.context_tokens : null,
      price_ref: m.price_ref || null,
      status: m.status || null,
      note: m.notes || m.note || null,
      key_status: keyByProvider[m.provider] || null,
    };
  });
}

function buildProviderViews(data, keyStatus, modelViews) {
  const keyByProvider = {};
  for (const k of keyStatus) keyByProvider[k.provider] = k;
  return (data.providers || []).filter((p) => p && typeof p.id === 'string').map((p) => ({
    id: p.id,
    display_name: p.display_name || p.id,
    billing_mode: p.billing_mode || null,
    billing_mode_status: p.billing_mode_status || null,
    api_key_env: typeof p.api_key_env === 'string' ? p.api_key_env : null,
    endpoint_ref: p.endpoint_ref || null,
    quota: isPlainObject(p.quota) ? p.quota : null,
    cost_status: p.cost_status || 'NOT_CONFIRMED',
    gated: Boolean(p.gated),
    configured_in_dsh_settings: Boolean(p.configured_in_dsh_settings),
    note: p.note || null,
    key_status: keyByProvider[p.id] || null,
    model_ids: modelViews.filter((m) => m.provider === p.id).map((m) => m.id),
  }));
}

function buildTierViews(data, modelViews) {
  const modelById = {};
  for (const m of modelViews) modelById[m.id] = m;
  const out = [];
  for (const [id, t] of Object.entries(data.tiers || {})) {
    if (!t || typeof t !== 'object') continue;
    const editable = isEditableTier(id, t);
    const candidates = asStringArray(t.eligible).map((mid) => modelById[mid]).filter(Boolean).map((m) => ({
      id: m.id, provider: m.provider, binding_status: m.binding_status, verified: m.verified, unvalidated: m.unvalidated,
    }));
    out.push({
      id,
      label: t.label || id,
      purpose: t.purpose || '',
      primary: t.primary ?? null,
      fallback: asStringArray(t.fallback),
      eligible: asStringArray(t.eligible),
      requires: asStringArray(t.requires),
      gated: Boolean(t.gated),
      status: t.status || null,
      billing_mode: t.billing_mode || null,
      calls_model: t.calls_model !== false,
      note: t.note || '',
      editable,
      candidates,
    });
  }
  return out;
}

function copyTierBinding(t) { return { primary: t?.primary ?? null, fallback: asStringArray(t?.fallback) }; }

/**
 * Validate + normalize requested tier changes against the registry.
 * Returns a map tierId -> {primary, fallback} containing only real changes.
 */
function normalizeTierChanges(data, rawTiers) {
  const tiers = data.tiers || {};
  const models = modelProviderMap(data);
  let entries;
  if (Array.isArray(rawTiers)) {
    entries = [];
    for (const item of rawTiers) {
      if (!isPlainObject(item)) throw badRequest('INVALID_TIER_CHANGE', 'tiers 数组的每一项必须是对象。');
      assertOnlyKeys(item, new Set(['id', 'primary', 'fallback']));
      if (typeof item.id !== 'string' || !item.id) throw badRequest('INVALID_TIER_CHANGE', 'tiers 数组每一项必须带 tier id。');
      entries.push([item.id, item]);
    }
  } else if (isPlainObject(rawTiers)) {
    entries = Object.entries(rawTiers);
  } else {
    throw badRequest('INVALID_TIER_CHANGE', 'tiers 必须是 tier → {primary, fallback} 的映射。');
  }
  const seen = new Set();
  const changes = {};
  for (const [tierId, raw] of entries) {
    if (typeof tierId !== 'string' || !tierId) throw badRequest('INVALID_TIER_CHANGE', 'tier id 不合法。');
    if (seen.has(tierId)) throw badRequest('INVALID_TIER_CHANGE', `tier 重复：${tierId}。`);
    seen.add(tierId);
    if (!Object.prototype.hasOwnProperty.call(tiers, tierId)) throw badRequest('UNKNOWN_TIER', `未知层级：${tierId}。`, { tier: tierId });
    const tier = tiers[tierId];
    if (!isEditableTier(tierId, tier)) throw badRequest('TIER_NOT_EDITABLE', `层级「${tierId}」不选模型（确定性/无准入模型），不能在 Portal 改主备。`, { tier: tierId });
    if (!isPlainObject(raw)) throw badRequest('INVALID_TIER_CHANGE', `层级「${tierId}」的改动必须是对象。`, { tier: tierId });
    assertOnlyKeys(raw, new Set(['primary', 'fallback']));
    const eligible = asStringArray(tier.eligible);
    let primary;
    if (raw.primary === undefined) primary = tier.primary ?? null;
    else {
      if (typeof raw.primary !== 'string' || !raw.primary) throw badRequest('INVALID_MODEL', `层级「${tierId}」的 primary 必须是模型 id 字符串。`, { tier: tierId });
      primary = raw.primary;
    }
    let fallback;
    if (raw.fallback === undefined) fallback = asStringArray(tier.fallback);
    else if (!Array.isArray(raw.fallback) || raw.fallback.some((x) => typeof x !== 'string' || !x)) {
      throw badRequest('INVALID_MODEL', `层级「${tierId}」的 fallback 必须是模型 id 字符串数组。`, { tier: tierId });
    } else fallback = raw.fallback.slice();

    const problem = (code, message, extra = {}) => badRequest(code, message, { tier: tierId, ...extra });
    if (!eligible.includes(primary)) throw problem('MODEL_NOT_ELIGIBLE', `模型「${String(primary).slice(0, 80)}」不在层级「${tierId}」的准入列表 eligible 中。`);
    const primaryModel = models[primary];
    if (!primaryModel) throw problem('UNKNOWN_MODEL', `模型「${String(primary).slice(0, 80)}」不在注册表 models 中。`);
    const requiredCaps = asStringArray(tier.requires);
    for (const cap of requiredCaps) {
      if (!asStringArray(primaryModel.capabilities).includes(cap)) {
        throw problem('MODEL_CAPABILITY_MISSING', `模型「${primary}」缺少层级「${tierId}」要求的能力：${cap}。`, { capability: cap });
      }
    }
    const fbSeen = new Set();
    for (const fb of fallback) {
      if (fb === primary) throw problem('FALLBACK_EQUALS_PRIMARY', `fallback 不能与 primary 相同（${fb}）。`);
      if (fbSeen.has(fb)) throw problem('DUPLICATE_FALLBACK', `fallback 中模型重复：${fb}。`);
      fbSeen.add(fb);
      if (!eligible.includes(fb)) throw problem('MODEL_NOT_ELIGIBLE', `fallback 模型「${String(fb).slice(0, 80)}」不在层级「${tierId}」的准入列表 eligible 中。`);
      const fm = models[fb];
      if (!fm) throw problem('UNKNOWN_MODEL', `fallback 模型「${String(fb).slice(0, 80)}」不在注册表 models 中。`);
      for (const cap of requiredCaps) {
        if (!asStringArray(fm.capabilities).includes(cap)) {
          throw problem('MODEL_CAPABILITY_MISSING', `fallback 模型「${fb}」缺少层级「${tierId}」要求的能力：${cap}。`, { capability: cap });
        }
      }
    }
    const current = copyTierBinding(tier);
    if (current.primary !== primary || !sameArray(current.fallback, fallback)) changes[tierId] = { primary, fallback };
  }
  return changes;
}

/* -------------------------------------------------------------------------- */
/* Audit / draft / last confirmation storage                                   */
/* -------------------------------------------------------------------------- */

function readAudit(file) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return { items: [], count: 0, error: null }; }
  const items = [];
  let bad = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (isPlainObject(obj)) items.push(obj); else bad += 1;
    } catch { bad += 1; }
  }
  return { items, count: items.length, error: bad ? `忽略了 ${bad} 行无法解析的审计记录` : null };
}

function readJsonFile(file) {
  try { const parsed = JSON.parse(fs.readFileSync(file, 'utf8')); return isPlainObject(parsed) ? parsed : null; } catch { return null; }
}

/* -------------------------------------------------------------------------- */
/* Consistency: registry ↔ DSH presets ↔ roster                                */
/* -------------------------------------------------------------------------- */

function resolvedSegmentView(seg, data) {
  const tiers = data.tiers || {};
  const t = tiers[seg.tier];
  const primary = t ? (t.primary ?? null) : (seg.primary ?? null);
  const fallback = seg.fallback_policy === 'no_fallback' ? [] : asStringArray(t?.fallback);
  return { id: seg.id, tier: seg.tier, primary, fallback, allow_fallback: fallback.length > 0 };
}

function checkRegistryInternal(data) {
  const problems = [];
  const models = modelProviderMap(data);
  const tiers = data.tiers || {};
  const push = (code, message, extra = {}) => problems.push({ code, message, ...extra });
  let tiersChecked = 0;
  for (const [tierId, t] of Object.entries(tiers)) {
    if (!t || typeof t !== 'object') continue;
    tiersChecked += 1;
    const eligible = asStringArray(t.eligible);
    const requires = asStringArray(t.requires);
    const binding = [t.primary, ...asStringArray(t.fallback)];
    if (t.calls_model === false) {
      if (t.primary != null || asStringArray(t.fallback).length) push('deterministic_tier_binding', `确定性层级 ${tierId} 不应有 primary/fallback`);
      continue;
    }
    const nonNull = binding.filter((x) => x != null);
    if (nonNull.length === 0 && eligible.length === 0) continue; // e.g. media_speech: no eligible model yet
    if (t.primary == null) push('tier_primary_missing', `层级 ${tierId} 有准入模型但 primary 为空`);
    const fbSeen = new Set();
    for (const mid of nonNull) {
      const m = models[mid];
      if (!m) { push('tier_model_unknown', `层级 ${tierId} 引用了不存在的模型 ${mid}`); continue; }
      if (!eligible.includes(mid)) push('tier_model_not_eligible', `层级 ${tierId} 的 ${mid} 不在 eligible 中`);
      for (const cap of requires) if (!asStringArray(m.capabilities).includes(cap)) push('tier_model_capability_missing', `层级 ${tierId} 的 ${mid} 缺少能力 ${cap}`);
    }
    for (const fb of asStringArray(t.fallback)) {
      if (fb === t.primary) push('tier_fallback_is_primary', `层级 ${tierId} 的 fallback 含 primary ${fb}`);
      if (fbSeen.has(fb)) push('tier_fallback_duplicate', `层级 ${tierId} 的 fallback 重复 ${fb}`);
      fbSeen.add(fb);
    }
  }
  let segmentsChecked = 0;
  for (const seg of data.routing_segments || []) {
    if (!seg || typeof seg.id !== 'string') continue;
    segmentsChecked += 1;
    const t = tiers[seg.tier];
    if (!t) { push('segment_tier_unknown', `路由段 ${seg.id} 引用了未知层级 ${String(seg.tier)}`); continue; }
    const expectedPrimary = t.primary ?? null;
    const expectedFallback = seg.fallback_policy === 'no_fallback' ? [] : asStringArray(t.fallback);
    if ((seg.primary ?? null) !== expectedPrimary) push('segment_primary_drift', `路由段 ${seg.id}: primary ${String(seg.primary)} != tiers[${seg.tier}].primary ${String(expectedPrimary)}`);
    if (!sameArray(asStringArray(seg.fallback), expectedFallback)) push('segment_fallback_drift', `路由段 ${seg.id}: fallback [${asStringArray(seg.fallback).join(',')}] != 期望 [${expectedFallback.join(',')}]`);
    if (Boolean(seg.allow_fallback) !== (asStringArray(seg.fallback).length > 0)) push('segment_allow_fallback_drift', `路由段 ${seg.id}: allow_fallback 与 fallback 长度不一致`);
  }
  return { ok: problems.length === 0, tiers_checked: tiersChecked, segments_checked: segmentsChecked, problem_count: problems.length, problems: problems.slice(0, 12), problems_truncated: problems.length > 12 };
}

function expectedSegmentsFor(data) {
  const policy = data.routing_policy || {};
  const map = isPlainObject(policy.default_segment_by_preset) ? policy.default_segment_by_preset : {};
  const segs = data.routing_segments || [];
  const byId = {};
  for (const s of segs) byId[s.id] = s;
  return { map, byId, segs };
}

function findExpectedSegment(keys, data) {
  const { map, byId, segs } = expectedSegmentsFor(data);
  for (const key of keys) {
    if (typeof key !== 'string' || !key) continue;
    if (Object.prototype.hasOwnProperty.call(map, key) && byId[map[key]]) {
      return { segId: map[key], seg: byId[map[key]] };
    }
  }
  for (const key of keys) {
    if (typeof key !== 'string' || !key) continue;
    for (const seg of segs) {
      if (seg.default === true && asStringArray(seg.preset_ids).includes(key)) return { segId: seg.id, seg };
    }
  }
  return null;
}

function checkSegmentList(actualSegments, data, problems, presetLabel) {
  if (!Array.isArray(actualSegments)) {
    problems.push({ preset: presetLabel, preset_changed: true, code: 'segments_missing', expected: 'segments[]', actual: null });
    return;
  }
  const { byId } = expectedSegmentsFor(data);
  const seen = new Set();
  for (const entry of actualSegments) {
    if (!isPlainObject(entry) || typeof entry.id !== 'string') {
      problems.push({ preset: presetLabel, code: 'segment_entry_invalid', expected: 'segment entry with id', actual: String(entry).slice(0, 60) });
      continue;
    }
    const reg = byId[entry.id];
    if (!reg) { problems.push({ preset: presetLabel, code: 'segment_unknown', expected: 'registry segment', actual: entry.id }); continue; }
    seen.add(entry.id);
    const exp = resolvedSegmentView(reg, data);
    if ((entry.primary ?? null) !== exp.primary) problems.push({ preset: presetLabel, code: 'segment_primary_mismatch', segment: entry.id, expected: exp.primary, actual: entry.primary ?? null });
    if (!sameArray(asStringArray(entry.fallback), exp.fallback)) problems.push({ preset: presetLabel, code: 'segment_fallback_mismatch', segment: entry.id, expected: exp.fallback, actual: asStringArray(entry.fallback) });
    if (Boolean(entry.allow_fallback) !== exp.allow_fallback) problems.push({ preset: presetLabel, code: 'segment_allow_fallback_mismatch', segment: entry.id, expected: exp.allow_fallback, actual: Boolean(entry.allow_fallback) });
  }
  for (const seg of data.routing_segments || []) {
    if (asStringArray(seg.preset_ids).length && !seen.has(seg.id) && seg.default !== true) {
      // A preset only carries its own segments; missing non-default is only a problem if the
      // registry says this preset belongs to the segment. Find any preset whose default seg is known.
      void seg;
    }
  }
}

async function importPresets(presetsFile, sha) {
  const url = `${pathToFileURL(presetsFile).href}?sha=${encodeURIComponent(sha || '0')}`;
  const mod = await import(url);
  const list = mod.ARMYWAN_PRESETS;
  if (!Array.isArray(list)) throw new Error('ARMYWAN_PRESETS 不是数组');
  return list;
}

async function checkPresets(data, presetsPath) {
  const out = { ok: false, path: ROUTING_REL.presets, present: false, sha256: null, count_expected: 0, count_actual: 0, problem_count: 0, problems: [], problems_truncated: false };
  const problems = [];
  const push = (obj) => { if (problems.length < 200) problems.push(obj); };
  if (!fs.existsSync(presetsPath)) {
    out.error = 'PRESETS_MISSING';
    out.message = 'DSH presets 文件不存在：integrations/dsh-armywan-v5/presets.js';
    return out;
  }
  out.present = true;
  const raw = fs.readFileSync(presetsPath, 'utf8');
  out.sha256 = sha256Hex(raw);
  let list;
  try { list = await importPresets(presetsPath, out.sha256); } catch (error) {
    out.error = 'PRESETS_IMPORT_FAILED';
    out.message = `DSH presets 无法加载：${String(error?.message || error).slice(0, 200)}`;
    return out;
  }
  out.count_actual = list.length;
  const { map } = expectedSegmentsFor(data);
  const expectedIds = Object.keys(map);
  out.count_expected = expectedIds.length;
  if (expectedIds.length > 0 && list.length !== expectedIds.length) {
    push({ preset: null, code: 'preset_count_mismatch', expected: expectedIds.length, actual: list.length });
  }
  const seenIds = new Set();
  for (const preset of list) {
    if (!isPlainObject(preset)) { push({ preset: String(preset).slice(0, 40), code: 'preset_invalid' }); continue; }
    const config = isPlainObject(preset.config) ? preset.config : {};
    const key = typeof config.id === 'string' && config.id ? config.id : (typeof preset.id === 'string' ? preset.id.replace(/^preset-/, '') : null);
    if (key) seenIds.add(key);
    const keys = [key, preset.id];
    const found = findExpectedSegment(keys, data);
    const label = key || String(preset.id || '?');
    if (!found) { push({ preset: label, code: 'preset_no_default_segment', expected: 'routing_policy.default_segment_by_preset entry', actual: null }); continue; }
    const seg = found.seg;
    const exp = resolvedSegmentView(seg, data);
    const plugins = Array.isArray(config.plugins) ? config.plugins : [];
    const router = plugins.find((p) => p && (p.id === 'armywan-model-router' || p.name === 'armywan:model-router' || p.name === 'armywan-model-router'));
    if (!router || !isPlainObject(router.config)) {
      push({ preset: label, code: 'router_plugin_missing', expected: 'armywan-model-router plugin', actual: null });
      continue;
    }
    const actual = router.config;
    const models = modelProviderMap(data);
    const expProvider = exp.primary ? (models[exp.primary]?.provider ?? null) : null;
    const actualPrimary = actual.primary !== undefined ? actual.primary : (actual.model !== undefined ? actual.model : null);
    if ((actualPrimary ?? null) !== exp.primary) push({ preset: label, code: 'primary_mismatch', expected: exp.primary, actual: actualPrimary ?? null });
    if (exp.primary !== null) {
      if (actual.model !== exp.primary) push({ preset: label, code: 'default_model_mismatch', expected: exp.primary, actual: actual.model ?? null });
      if (actual.provider !== expProvider) push({ preset: label, code: 'provider_mismatch', expected: expProvider, actual: actual.provider ?? null });
    }
    if (actual.tier !== exp.tier) push({ preset: label, code: 'tier_mismatch', expected: exp.tier, actual: actual.tier ?? null });
    if (actual.segment !== seg.id) push({ preset: label, code: 'segment_id_mismatch', expected: seg.id, actual: actual.segment ?? null });
    if (!sameArray(asStringArray(actual.fallback), exp.fallback)) push({ preset: label, code: 'fallback_mismatch', expected: exp.fallback, actual: Array.isArray(actual.fallback) ? actual.fallback : null });
    if (actual.allow_fallback !== exp.allow_fallback) push({ preset: label, code: 'allow_fallback_mismatch', expected: exp.allow_fallback, actual: actual.allow_fallback ?? null });
    if (!Array.isArray(actual.segments)) {
      push({ preset: label, code: 'segments_missing', expected: 'segments[]', actual: null });
    } else {
      const localProblems = [];
      checkSegmentList(actual.segments, data, localProblems, label);
      for (const p of localProblems) push(p);
      const def = actual.segments.find((s) => isPlainObject(s) && s.id === seg.id);
      if (!def || def.default !== true) push({ preset: label, code: 'default_segment_flag_missing', expected: `${seg.id} default:true`, actual: def ? Boolean(def.default) : null });
    }
  }
  for (const id of expectedIds) {
    if (!seenIds.has(id)) push({ preset: id, code: 'preset_missing', expected: 'preset with this default configuration id', actual: null });
  }
  out.ok = problems.length === 0;
  out.problem_count = problems.length;
  out.problems = problems.slice(0, 16);
  out.problems_truncated = problems.length > 16;
  return out;
}

function checkRoster(data, rosterPath, registrySha) {
  const out = { ok: false, path: ROUTING_REL.roster, present: false, sha256: null, rows_expected: 0, rows_checked: 0, problem_count: 0, problems: [], problems_truncated: false };
  const problems = [];
  const push = (obj) => { if (problems.length < 200) problems.push(obj); };
  let roster;
  try {
    roster = JSON.parse(fs.readFileSync(rosterPath, 'utf8'));
  } catch (error) {
    out.present = fs.existsSync(rosterPath);
    out.error = out.present ? 'ROSTER_UNREADABLE' : 'ROSTER_MISSING';
    out.message = out.present ? 'roster.json 无法解析。' : 'roster.json 不存在：integrations/dsh-armywan-v5/roster.json';
    return out;
  }
  out.present = true;
  out.sha256 = sha256Hex(fs.readFileSync(rosterPath, 'utf8'));
  const rows = Array.isArray(roster?.rows) ? roster.rows : null;
  if (!rows) { out.error = 'ROSTER_SHAPE'; out.message = 'roster.json 缺少 rows 数组。'; return out; }
  const { map } = expectedSegmentsFor(data);
  const expectedIds = Object.keys(map);
  out.rows_expected = expectedIds.length || rows.length;
  out.rows_checked = rows.length;
  if (expectedIds.length > 0 && rows.length !== expectedIds.length) push({ row: null, code: 'row_count_mismatch', expected: expectedIds.length, actual: rows.length });
  const seen = new Set();
  const models = modelProviderMap(data);
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!isPlainObject(row)) { push({ row: i, code: 'row_invalid' }); continue; }
    const keys = [row.preset_id, row.id, typeof row.preset_id === 'string' ? row.preset_id.replace(/^preset-/, '') : null];
    const label = row.preset_id || row.id || `row#${i}`;
    const found = findExpectedSegment(keys, data);
    if (!found) { push({ row: label, code: 'row_no_default_segment', expected: 'routing_policy.default_segment_by_preset entry', actual: null }); continue; }
    seen.add(found.segId + '|' + label);
    const seg = found.seg;
    const exp = resolvedSegmentView(seg, data);
    const routing = row.routing;
    if (!isPlainObject(routing)) {
      push({ row: label, code: 'routing_missing', expected: 'rows[].routing', actual: null });
      continue;
    }
    if (routing.segment_id !== seg.id) push({ row: label, code: 'segment_id_mismatch', expected: seg.id, actual: routing.segment_id ?? null });
    if (routing.tier !== exp.tier) push({ row: label, code: 'tier_mismatch', expected: exp.tier, actual: routing.tier ?? null });
    if ((routing.primary ?? null) !== exp.primary) push({ row: label, code: 'primary_mismatch', expected: exp.primary, actual: routing.primary ?? null });
    if (!sameArray(asStringArray(routing.fallback), exp.fallback)) push({ row: label, code: 'fallback_mismatch', expected: exp.fallback, actual: Array.isArray(routing.fallback) ? routing.fallback : null });
    if (routing.allow_fallback !== exp.allow_fallback) push({ row: label, code: 'allow_fallback_mismatch', expected: exp.allow_fallback, actual: routing.allow_fallback ?? null });
    if (exp.primary !== null) {
      const model = isPlainObject(row.model) ? row.model : {};
      if (model.model !== exp.primary) push({ row: label, code: 'row_model_mismatch', expected: exp.primary, actual: model.model ?? null });
      const expProvider = models[exp.primary]?.provider ?? null;
      if (model.provider !== expProvider) push({ row: label, code: 'row_provider_mismatch', expected: expProvider, actual: model.provider ?? null });
    }
    if (!Array.isArray(routing.segments)) {
      push({ row: label, code: 'segments_missing', expected: 'routing.segments[]', actual: null });
    } else {
      const localProblems = [];
      checkSegmentList(routing.segments, data, localProblems, label);
      for (const p of localProblems) push(p);
    }
  }
  const rr = roster.routing_registry;
  if (isPlainObject(rr)) {
    if (typeof rr.sha256 === 'string' && registrySha && rr.sha256 !== registrySha) {
      push({ row: null, code: 'roster_registry_sha_stale', expected: compactSha(registrySha), actual: compactSha(rr.sha256) });
    }
  } else {
    push({ row: null, code: 'roster_registry_ref_missing', expected: 'roster.routing_registry.sha256', actual: null });
  }
  out.ok = problems.length === 0;
  out.problem_count = problems.length;
  out.problems = problems.slice(0, 16);
  out.problems_truncated = problems.length > 16;
  return out;
}

async function computeConsistency(reg, paths) {
  const registry = checkRegistryInternal(reg.data);
  let presets;
  let roster;
  try { presets = await checkPresets(reg.data, paths.presets); } catch (error) {
    presets = { ok: false, error: 'PRESETS_IMPORT_FAILED', message: String(error?.message || error).slice(0, 200), problems: [], problem_count: 1 };
  }
  try { roster = checkRoster(reg.data, paths.roster, reg.sha256); } catch (error) {
    roster = { ok: false, error: 'ROSTER_UNREADABLE', message: String(error?.message || error).slice(0, 200), problems: [], problem_count: 1 };
  }
  const ok = Boolean(registry.ok && presets.ok && roster.ok && !presets.error && !roster.error && !presets.message);
  const problems = [];
  if (!registry.ok) problems.push(...registry.problems.map((p) => ({ where: 'registry', ...p })));
  if (!presets.ok) {
    if (presets.error || presets.message) problems.push({ where: 'presets', code: presets.error || 'PRESETS_MISMATCH', message: presets.message || 'DSH presets 与 registry 不一致', expected: null, actual: null });
    problems.push(...(presets.problems || []).map((p) => ({ where: 'presets', ...p })));
  }
  if (!roster.ok) {
    if (roster.error || roster.message) problems.push({ where: 'roster', code: roster.error || 'ROSTER_MISMATCH', message: roster.message || 'roster 与 registry 不一致', expected: null, actual: null });
    problems.push(...(roster.problems || []).map((p) => ({ where: 'roster', ...p })));
  }
  const status = ok ? 'CONSISTENT' : 'MISMATCH';
  const parts = ['registry', 'DSH presets', 'roster'];
  const summary = ok
    ? `一致：${parts.join(' ↔ ')} 三处模型绑定一致（${presets.count_actual || 0} 个 presets / ${roster.rows_checked || 0} 条 roster；registry 内 ${registry.segments_checked} 个路由段均跟随 tiers）。`
    : `不一致：registry 内部${registry.ok ? '通过' : `有 ${registry.problem_count} 个问题`}；DSH presets${presets.ok ? '通过' : `有 ${presets.problem_count || 1} 个问题`}；roster${roster.ok ? '通过' : `有 ${roster.problem_count || 1} 个问题`}。`;
  return {
    ok,
    status,
    // Flat booleans so UI / API callers can read either shape (state.consistency,
    // confirmation.consistency, and confirm's top-level consistency all carry them).
    registry_ok: registry.ok,
    presets_ok: presets.ok,
    roster_ok: roster.ok,
    checked_at: new Date().toISOString(),
    registry_sha256: reg.sha256,
    registry: { ok: registry.ok, tiers_checked: registry.tiers_checked, segments_checked: registry.segments_checked, problem_count: registry.problem_count, problems: registry.problems, problems_truncated: registry.problems_truncated },
    presets: { ok: presets.ok, path: ROUTING_REL.presets, present: Boolean(presets.present), sha256: presets.sha256 || null, count_expected: presets.count_expected || 0, count_actual: presets.count_actual || 0, error: presets.error || null, message: presets.message || null, problem_count: presets.problem_count || 0, problems: presets.problems || [], problems_truncated: Boolean(presets.problems_truncated) },
    roster: { ok: roster.ok, path: ROUTING_REL.roster, present: Boolean(roster.present), sha256: roster.sha256 || null, rows_expected: roster.rows_expected || 0, rows_checked: roster.rows_checked || 0, error: roster.error || null, message: roster.message || null, problem_count: roster.problem_count || 0, problems: roster.problems || [], problems_truncated: Boolean(roster.problems_truncated) },
    problem_count: problems.length,
    problems: problems.slice(0, 20),
    problems_truncated: problems.length > 20,
    summary,
  };
}

/* -------------------------------------------------------------------------- */
/* Command execution (no shell; argv arrays built only from trusted config)    */
/* -------------------------------------------------------------------------- */

function resolveCommand(option, envName, defaultArgv) {
  if (Array.isArray(option) && option.length) {
    return { argv: option.map(String), isDefault: false };
  }
  const raw = process.env[envName];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length && parsed.every((x) => typeof x === 'string')) {
        return { argv: parsed.slice(), isDefault: false };
      }
    } catch { /* fall through to default */ }
  }
  return { argv: defaultArgv.slice(), isDefault: true };
}

function executableArgv(argv) {
  const out = argv.slice();
  if (out[0] === 'node') out[0] = process.execPath;
  return out;
}

function runCommand(argv, { cwd, env = {}, timeoutMs, maxStdout = 2 * 1024 * 1024, maxStderr = 256 * 1024 }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let done = false;
    let timedOut = false;
    let child;
    let killTimer = null;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve({ stdout, stderr, timedOut, duration_ms: Date.now() - started, ...result });
    };
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
      });
    } catch (error) {
      finish({ exitCode: null, signal: null, spawnError: String(error?.message || error) });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      killTimer = setTimeout(() => finish({ exitCode: null, signal: 'SIGKILL', spawnError: null }), 4000);
    }, timeoutMs);
    if (typeof child.stdout?.on === 'function') {
      child.stdout.on('data', (chunk) => {
        if (stdout.length >= maxStdout) return;
        stdout += chunk.toString('utf8').slice(0, maxStdout - stdout.length);
      });
      child.stderr.on('data', (chunk) => {
        if (stderr.length >= maxStderr) return;
        stderr += chunk.toString('utf8').slice(0, maxStderr - stderr.length);
      });
    }
    child.on('error', (error) => finish({ exitCode: null, signal: null, spawnError: String(error?.message || error) }));
    child.on('close', (code, signal) => finish({ exitCode: code, signal: signal || null, spawnError: null }));
  });
}

function parseJsonFromStdout(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  try { const v = JSON.parse(text); return isPlainObject(v) ? v : null; } catch { /* try last line */ }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith('{')) continue;
    try { const v = JSON.parse(line); if (isPlainObject(v)) return v; } catch { /* keep looking */ }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Factory                                                                     */
/* -------------------------------------------------------------------------- */

export function createRouting({
  root,
  dir,
  dshHome = undefined,
  now = () => new Date(),
  registryPath = undefined,
  presetsPath = undefined,
  rosterPath = undefined,
  rebuildCmd = undefined,
  trialCmd = undefined,
} = {}) {
  const ROOT = path.resolve(root);
  const DIR = path.resolve(dir || path.join(ROOT, 'var', 'v5'));
  const REGISTRY = path.resolve(registryPath || process.env.ARMYWAN_REGISTRY_PATH || path.join(ROOT, ...ROUTING_REL.registry.split('/')));
  const PRESETS = path.resolve(presetsPath || path.join(ROOT, ...ROUTING_REL.presets.split('/')));
  const ROSTER = path.resolve(rosterPath || path.join(ROOT, ...ROUTING_REL.roster.split('/')));
  const REBUILD_SCRIPT = path.join(ROOT, ...ROUTING_REL.rebuild.split('/'));
  const TRIAL_SCRIPT = path.join(ROOT, ...ROUTING_REL.trial.split('/'));
  const DRAF_FILE = path.join(DIR, 'routing-draft.json');
  const AUDIT_FILE = path.join(DIR, 'routing-audit.jsonl');
  const TRIAL_LOG = path.join(DIR, 'routing-trial-log.jsonl');
  const LAST_FILE = path.join(DIR, 'routing-last-confirmation.json');

  const rebuildResolved = resolveCommand(rebuildCmd, 'ARMYWAN_ROUTING_REBUILD_CMD', [process.execPath, REBUILD_SCRIPT, '--json']);
  const trialResolved = resolveCommand(trialCmd, 'ARMYWAN_ROUTING_TRIAL_CMD', [process.execPath, TRIAL_SCRIPT]);
  const usingDefaultRebuild = rebuildResolved.isDefault;
  const usingDefaultTrial = trialResolved.isDefault;

  const iso = () => { const d = now(); return (d instanceof Date ? d : new Date(d)).toISOString(); };

  function readDraft() {
    const d = readJsonFile(DRAF_FILE);
    if (!d || !isPlainObject(d.changes) || !Number.isInteger(d.revision) || d.revision < 0) return null;
    return {
      schema: d.schema || 'armywan.v5.routing.draft.v1',
      revision: d.revision,
      base_registry_sha256: typeof d.base_registry_sha256 === 'string' ? d.base_registry_sha256 : null,
      changes: d.changes,
      updated_at: d.updated_at || null,
      updated_by: d.updated_by || null,
      note: d.note || '',
    };
  }

  function draftView(draft, reg) {
    if (!draft) return { exists: false, revision: 0, stale: false, changes: {}, before: {}, after: {}, updated_at: null, updated_by: null };
    const tiers = reg.data.tiers || {};
    const before = {};
    const after = {};
    for (const tierId of Object.keys(draft.changes)) {
      const cur = tiers[tierId];
      const ch = draft.changes[tierId];
      if (!cur || !isPlainObject(ch)) continue;
      before[tierId] = copyTierBinding(cur);
      after[tierId] = { primary: ch.primary ?? cur.primary ?? null, fallback: asStringArray(ch.fallback ?? cur.fallback) };
    }
    return {
      exists: true,
      revision: draft.revision,
      stale: Boolean(draft.base_registry_sha256 && draft.base_registry_sha256 !== reg.sha256),
      base_registry_sha256: draft.base_registry_sha256,
      changes: draft.changes,
      before,
      after,
      updated_at: draft.updated_at,
      updated_by: draft.updated_by,
      note: draft.note || '',
    };
  }

  function appendAudit(entry) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(AUDIT_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  function appendTrialLog(entry) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(TRIAL_LOG, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  function readLastConfirmation() {
    const d = readJsonFile(LAST_FILE);
    if (!d) return null;
    return d;
  }

  function readTrialLog(limit = 20) {
    let raw = '';
    try { raw = fs.readFileSync(TRIAL_LOG, 'utf8'); } catch { return []; }
    const items = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { const o = JSON.parse(line); if (isPlainObject(o)) items.push(o); } catch { /* skip */ }
    }
    return items.slice(-limit).reverse();
  }

  function runnersInfo() {
    return {
      rebuild: {
        path: ROUTING_REL.rebuild, default: usingDefaultRebuild, present: usingDefaultRebuild ? fs.existsSync(REBUILD_SCRIPT) : true,
        command: usingDefaultRebuild ? `node ${ROUTING_REL.rebuild} --json` : 'custom runner (test / injected)',
      },
      trial: {
        path: ROUTING_REL.trial, default: usingDefaultTrial, present: usingDefaultTrial ? fs.existsSync(TRIAL_SCRIPT) : true,
        command: usingDefaultTrial ? `node ${ROUTING_REL.trial} --model <id>` : 'custom runner (test / injected)',
      },
    };
  }

  async function getState() {
    const reg = loadRegistry(REGISTRY);
    const draft = readDraft();
    const keyStatus = computeKeyStatus(Array.isArray(reg.data.providers) ? reg.data.providers : [], dshHome);
    const modelViews = buildModelViews(reg.data, keyStatus);
    for (const mv of modelViews) {
      const raw = (reg.data.models || []).find((m) => m && m.id === mv.id);
      if (raw) mv.trial_gate = evaluatePortalTrialGate(reg, raw);
    }
    const consistency = await computeConsistency(reg, { presets: PRESETS, roster: ROSTER });
    const audit = readAudit(AUDIT_FILE);
    const budgets = isPlainObject(reg.data.budgets) ? reg.data.budgets : {};
    const state = {
      schema: 'armywan.v5.routing.state.v1',
      generated_at: iso(),
      registry: {
        path: ROUTING_REL.registry, sha256: reg.sha256, bytes: reg.bytes,
        registry_version: reg.data.registry_version ?? null, schema: reg.data.schema ?? null,
        generated_at: reg.data.generated_at ?? null, status: reg.data.status ?? null,
      },
      providers: buildProviderViews(reg.data, keyStatus, modelViews),
      models: modelViews,
      tiers: buildTierViews(reg.data, modelViews),
      segments: (reg.data.routing_segments || []).map((s) => ({
        id: s.id, role_key: s.role_key || null, role_label: s.role_label || null, tier: s.tier, task: s.task || null,
        primary: s.primary ?? null, fallback: asStringArray(s.fallback), allow_fallback: Boolean(s.allow_fallback),
        fallback_policy: s.fallback_policy || null, default: Boolean(s.default), gated: Boolean(s.gated),
        preset_ids: asStringArray(s.preset_ids), escalate_on: asStringArray(s.escalate_on), escalate_to: s.escalate_to ?? null,
        max_escalations: s.max_escalations ?? null, requires: asStringArray(s.requires), note: s.note || '',
      })),
      routing_policy: reg.data.routing_policy || {},
      budgets: {
        schema: budgets.schema ?? null, currency: budgets.currency || 'CNY', allow_paid: budgets.allow_paid === true,
        per_task_cap: typeof budgets.per_task_cap === 'number' ? budgets.per_task_cap : 0,
        per_task_cap_enabled: budgets.per_task_cap_enabled === true,
        per_generation_cap: typeof budgets.per_generation_cap === 'number' ? budgets.per_generation_cap : 0,
        per_generation_cap_enabled: budgets.per_generation_cap_enabled === true,
        strong_quota_warning_percent: typeof budgets.strong_quota_warning_percent === 'number' ? budgets.strong_quota_warning_percent : 80,
        unknown_cost_policy: budgets.unknown_cost_policy ?? null,
        over_cap_action: budgets.over_cap_action ?? null,
        paid_gate_reason: budgets.paid_gate_reason || null,
        updated_at: budgets.updated_at || null, updated_by: budgets.updated_by || null,
      },
      key_status: keyStatus,
      draft: draftView(draft, reg),
      audit: audit.items.slice(-AUDIT_LIMIT).reverse(),
      audit_count: audit.count,
      audit_error: audit.error,
      last_confirmation: readLastConfirmation(),
      trial_log: readTrialLog(10),
      consistency,
      runners: runnersInfo(),
    };
    return { routing: state };
  }

  function currentDraftOrNull() { return readDraft(); }

  async function saveDraft(body) {
    const allowed = new Set(['tiers', 'changes', 'expected_revision', 'actor', 'note']);
    assertOnlyKeys(body, allowed);
    if (body.tiers !== undefined && body.changes !== undefined) throw badRequest('INVALID_DRAFT', 'tiers 与 changes 只能提供一个。');
    const rawTiers = body.tiers !== undefined ? body.tiers : body.changes;
    if (rawTiers === undefined) throw badRequest('INVALID_DRAFT', '缺少 tiers（tier → {primary, fallback} 的草稿）。');
    const actor = normalizeActor(body.actor);
    const note = normalizeNote(body.note);
    if (body.expected_revision !== undefined) {
      if (!Number.isInteger(body.expected_revision) || body.expected_revision < 0) throw badRequest('INVALID_EXPECTED_REVISION', 'expected_revision 必须是 ≥0 的整数。');
    }
    const reg = loadRegistry(REGISTRY);
    const existing = currentDraftOrNull();
    const currentRevision = existing?.revision ?? 0;
    if (body.expected_revision !== undefined && body.expected_revision !== currentRevision) {
      throw conflict('DRAFT_REVISION_CONFLICT', `草稿已被更新（当前 revision=${currentRevision}，你的 expected_revision=${body.expected_revision}）。请刷新后重试。`, { expected_revision: body.expected_revision, current_revision: currentRevision });
    }
    const requested = normalizeTierChanges(reg.data, rawTiers);
    // The submitted tiers are authoritative for those tiers: setting a tier back to its
    // registry value removes its pending change; tiers not mentioned keep their pending change.
    const merged = isPlainObject(existing?.changes) ? { ...existing.changes } : {};
    const providedTierIds = Array.isArray(rawTiers) ? rawTiers.map((x) => x && x.id) : Object.keys(rawTiers || {});
    for (const tierId of providedTierIds) {
      if (requested[tierId]) merged[tierId] = requested[tierId];
      else delete merged[tierId];
    }
    // Re-validate the merged map against the freshest registry and drop no-ops.
    const normalized = normalizeTierChanges(reg.data, merged);
    if (Object.keys(normalized).length === 0) {
      try { fs.unlinkSync(DRAF_FILE); } catch { /* already absent */ }
      const { routing } = await getState();
      return { routing, draft: routing.draft, revision: 0, deleted: true, saved: false };
    }
    const draft = {
      schema: 'armywan.v5.routing.draft.v1',
      revision: currentRevision + 1,
      base_registry_sha256: reg.sha256,
      changes: normalized,
      updated_at: iso(),
      updated_by: actor,
      note,
    };
    writeFileAtomic(DRAF_FILE, `${JSON.stringify(draft, null, 2)}\n`);
    const { routing } = await getState();
    return { routing, draft: routing.draft, revision: draft.revision, saved: true };
  }

  function summarizeRebuild(res, parsed, message) {
    return {
      ok: res.ok,
      error: res.error || null,
      message: message || null,
      exit_code: res.exitCode ?? null,
      signal: res.signal || null,
      timed_out: Boolean(res.timedOut),
      duration_ms: res.duration_ms ?? null,
      parsed: parsed || null,
      stdout_tail: String(res.stdout || '').slice(-1500),
      stderr_tail: String(res.stderr || '').slice(-1000),
      error_message: res.spawnError || null,
    };
  }

  async function runRebuild() {
    const argv = executableArgv(rebuildResolved.argv);
    if (usingDefaultRebuild && !fs.existsSync(REBUILD_SCRIPT)) {
      return summarizeRebuild({ exitCode: null, timedOut: false, stdout: '', stderr: '', duration_ms: 0 }, null,
        `重建 CLI 尚未就绪：${ROUTING_REL.rebuild} 不存在。注册表已写入，但 DSH presets 尚未重建，不能视为完成。`);
    }
    const res = await runCommand(argv, { cwd: ROOT, env: { ARMYWAN_REGISTRY_PATH: REGISTRY }, timeoutMs: REBUILD_TIMEOUT_MS });
    if (res.spawnError) return summarizeRebuild({ ...res, exitCode: null }, null, `重建 CLI 无法启动：${res.spawnError}`);
    if (res.timedOut) return summarizeRebuild(res, null, `重建 CLI 超时（>${Math.round(REBUILD_TIMEOUT_MS / 1000)}s），已终止。`);
    const parsed = parseJsonFromStdout(res.stdout);
    if (res.exitCode === 0 && parsed && parsed.ok === true) {
      const okSummary = summarizeRebuild({ ...res, ok: true }, parsed, parsed.message || null);
      okSummary.error = null;
      return okSummary;
    }
    const code = parsed?.error || parsed?.error_code || null;
    const firstError = Array.isArray(parsed?.errors) && parsed.errors.length ? String(parsed.errors[0]) : '';
    const stderrLine = String(res.stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || '';
    const detail = code || firstError || stderrLine || (parsed ? 'unknown error' : 'stdout 不是可解析的 JSON');
    const msg = `重建 CLI 失败（exit ${res.exitCode ?? 'null'}${code ? `, ${code}` : ''}${firstError ? `: ${firstError}` : ''}）：${parsed ? detail : 'stdout 不是可解析的 JSON'}。注册表已写入，但 DSH presets/roster 未确认更新，不能视为成功。`;
    const out = summarizeRebuild({ ...res, ok: false }, parsed, msg);
    out.error = code || 'rebuild_failed';
    return out;
  }

  async function confirmDraft(body) {
    const allowed = new Set(['approval_receipt', 'expected_revision', 'actor', 'note']);
    assertOnlyKeys(body, allowed);
    const receipt = normalizeReceipt(body.approval_receipt, { required: true });
    const actor = normalizeActor(body.actor);
    const note = normalizeNote(body.note);
    if (body.expected_revision !== undefined && (!Number.isInteger(body.expected_revision) || body.expected_revision < 0)) {
      throw badRequest('INVALID_EXPECTED_REVISION', 'expected_revision 必须是 ≥0 的整数。');
    }
    const draft = currentDraftOrNull();
    if (!draft) throw conflict('NO_DRAFT', '没有待确认的草稿：请先保存层级草稿。');
    if (body.expected_revision !== undefined && body.expected_revision !== draft.revision) {
      throw conflict('DRAFT_REVISION_CONFLICT', `草稿已被更新（当前 revision=${draft.revision}，你的 expected_revision=${body.expected_revision}）。请刷新后重试。`, { expected_revision: body.expected_revision, current_revision: draft.revision });
    }
    const reg = loadRegistry(REGISTRY);
    if (draft.base_registry_sha256 && draft.base_registry_sha256 !== reg.sha256) {
      throw conflict('DRAFT_STALE', '注册表在保存草稿后已变更（可能由另一处确认或外部编辑）。请重新保存草稿，确认最新差异后再确认。', { draft_base: draft.base_registry_sha256, current_registry: reg.sha256 });
    }
    const changes = normalizeTierChanges(reg.data, draft.changes);
    if (Object.keys(changes).length === 0) throw conflict('DRAFT_EMPTY', '草稿内容已与当前注册表一致，没有可确认的改动。');

    // Build the new registry text from the parsed YAML document.
    const doc = reg.doc.clone();
    const beforeTiers = {};
    const afterTiers = {};
    for (const [tierId, ch] of Object.entries(changes)) {
      const old = copyTierBinding(reg.data.tiers[tierId]);
      beforeTiers[tierId] = old;
      afterTiers[tierId] = { primary: ch.primary, fallback: ch.fallback.slice() };
      doc.setIn(['tiers', tierId, 'primary'], ch.primary);
      doc.setIn(['tiers', tierId, 'fallback'], ch.fallback.slice());
    }
    // Rule (b) from routing-registry: EVERY segment follows its tier; fallback_policy and
    // tier_override_reason are kept verbatim. Deterministic segments follow null.
    const beforeSegments = {};
    const afterSegments = {};
    const segs = Array.isArray(reg.data.routing_segments) ? reg.data.routing_segments : [];
    for (let i = 0; i < segs.length; i += 1) {
      const seg = segs[i];
      const tier = reg.data.tiers?.[seg.tier];
      if (!tier) throw new V5Error(500, 'REGISTRY_SCHEMA_UNSUPPORTED', `路由段 ${seg.id} 引用了未知层级 ${String(seg.tier)}。`);
      // Segments follow the *edited* tier value (changes), not the pre-edit tier still
      // present in reg.data; the draft changes are staged on `doc` only.
      const editedTier = Object.prototype.hasOwnProperty.call(changes, seg.tier) ? changes[seg.tier] : null;
      const primary = editedTier ? editedTier.primary ?? null : tier.primary ?? null;
      const fallback = seg.fallback_policy === 'no_fallback' ? [] : asStringArray(editedTier ? editedTier.fallback : tier.fallback).slice();
      const allowFallback = fallback.length > 0;
      const oldPrimary = seg.primary ?? null;
      const oldFallback = asStringArray(seg.fallback);
      if (oldPrimary !== primary || !sameArray(oldFallback, fallback) || Boolean(seg.allow_fallback) !== allowFallback) {
        beforeSegments[seg.id] = { tier: seg.tier, primary: oldPrimary, fallback: oldFallback, allow_fallback: Boolean(seg.allow_fallback) };
        afterSegments[seg.id] = { tier: seg.tier, primary, fallback, allow_fallback: allowFallback };
        doc.setIn(['routing_segments', i, 'primary'], primary);
        doc.setIn(['routing_segments', i, 'fallback'], fallback);
        doc.setIn(['routing_segments', i, 'allow_fallback'], allowFallback);
      }
    }
    const newRaw = doc.toString({ lineWidth: 0 });
    let newData;
    try { newData = YAML.parse(newRaw); } catch (error) {
      throw new V5Error(500, 'REGISTRY_WRITE_INVALID', `生成的注册表 YAML 无法解析，已放弃写入：${String(error?.message || error).slice(0, 160)}`);
    }
    // Sanity: the document must still carry the same non-tier structure (never rewrite whole file).
    if (!isPlainObject(newData) || newData.models?.length !== reg.data.models?.length || newData.routing_segments?.length !== segs.length) {
      throw new V5Error(500, 'REGISTRY_WRITE_INVALID', '生成的注册表结构校验失败，已放弃写入。');
    }
    for (const [tierId, ch] of Object.entries(changes)) {
      if (newData.tiers?.[tierId]?.primary !== ch.primary || !sameArray(asStringArray(newData.tiers?.[tierId]?.fallback), ch.fallback)) {
        throw new V5Error(500, 'REGISTRY_WRITE_INVALID', `层级 ${tierId} 的改动未按预期写入，已放弃。`);
      }
    }
    if (newRaw === reg.raw) throw new V5Error(500, 'REGISTRY_WRITE_NOOP', '生成的注册表与原文完全相同，已放弃写入。');

    // Atomic write.
    writeFileAtomic(REGISTRY, newRaw);
    let afterReg;
    try { afterReg = loadRegistry(REGISTRY); } catch (error) {
      throw new V5Error(500, 'REGISTRY_WRITE_FAILED', `注册表写入后无法重新读取：${String(error?.message || error).slice(0, 160)}`);
    }
    if (afterReg.sha256 !== sha256Hex(newRaw)) {
      throw new V5Error(500, 'REGISTRY_WRITE_FAILED', '注册表写入后的哈希与预期不一致，请联系管理员。');
    }

    const confirmationId = auditId();
    const at = iso();
    // Audit first (durable), with rebuild status pending; then a rebuild_result entry is appended.
    const baseAudit = {
      schema: 'armywan.v5.routing.audit.v1',
      id: confirmationId,
      kind: 'tier_change',
      at,
      who: actor,
      approval_receipt: receipt,
      note: note || undefined,
      changed_tiers: Object.keys(changes),
      before: { tiers: beforeTiers, segments: beforeSegments },
      after: { tiers: afterTiers, segments: afterSegments },
      registry_path: ROUTING_REL.registry,
      before_sha256: reg.sha256,
      after_sha256: afterReg.sha256,
    };
    appendAudit({ ...baseAudit, rebuild: { status: 'pending' } });
    // The draft has been applied; remove it before running the rebuild so a stale draft can
    // never be confirmed twice even if the rebuild fails.
    try { fs.unlinkSync(DRAF_FILE); } catch { /* already absent */ }

    const rebuild = await runRebuild();
    appendAudit({
      schema: 'armywan.v5.routing.audit.v1', id: auditId(), kind: 'rebuild_result', at: iso(), who: actor,
      confirmation_id: confirmationId, rebuild: { ok: rebuild.ok, error: rebuild.error, exit_code: rebuild.exit_code, duration_ms: rebuild.duration_ms, parsed: rebuild.parsed },
    });

    let consistency;
    try {
      const fresh = loadRegistry(REGISTRY);
      consistency = await computeConsistency(fresh, { presets: PRESETS, roster: ROSTER });
    } catch (error) {
      consistency = { ok: false, status: 'UNKNOWN', summary: `一致性检查无法完成：${String(error?.message || error).slice(0, 160)}`, problems: [], problem_count: 0 };
    }
    const consistencySummary = {
      ok: consistency.ok, status: consistency.status, checked_at: consistency.checked_at || iso(), summary: consistency.summary,
      registry_ok: consistency.registry?.ok ?? false, presets_ok: consistency.presets?.ok ?? false, roster_ok: consistency.roster?.ok ?? false,
      problem_count: consistency.problem_count ?? 0,
    };
    const confirmation = {
      id: confirmationId, at, who: actor, approval_receipt: receipt, note: note || '',
      changed_tiers: Object.keys(changes), before: baseAudit.before, after: baseAudit.after,
      before_sha256: reg.sha256, after_sha256: afterReg.sha256, registry_path: ROUTING_REL.registry,
      rebuild: {
        ok: rebuild.ok, error: rebuild.error, exit_code: rebuild.exit_code, duration_ms: rebuild.duration_ms, message: rebuild.message,
        parsed: rebuild.parsed,
      },
      consistency: consistencySummary,
    };
    const last = { ...confirmation, consistency: consistencySummary };
    try { writeFileAtomic(LAST_FILE, `${JSON.stringify(last, null, 2)}\n`); } catch { /* last_confirmation is a convenience cache */ }

    if (!rebuild.ok) {
      throw new V5Error(502, 'REBUILD_FAILED', rebuild.message || '重建 CLI 失败；注册表已写入但 DSH presets 未确认更新，不能视为成功。', { confirmation, rebuild, consistency });
    }
    const warning = consistency.ok ? null : 'CONSISTENCY_MISMATCH';
    const { routing } = await getState();
    return {
      routing, confirmation, rebuild, consistency,
      warning,
      message: consistency.ok
        ? '已写入注册表、重建 DSH presets，并通过三处一致性检查。'
        : '已写入注册表并重建 DSH presets，但一致性检查未通过，请查看 consistency 报告。',
    };
  }

  function normalizeBudgetNumber(value, field) {
    let n;
    if (typeof value === 'number') n = value;
    else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
    else throw badRequest('INVALID_BUDGET', `${field} 必须是数字。`, { field });
    if (!Number.isFinite(n)) throw badRequest('INVALID_BUDGET', `${field} 必须是有限数字。`, { field });
    n = Math.round(n * 100) / 100;
    if (n < 0 || n > MAX_CAP) throw badRequest('INVALID_BUDGET', `${field} 需在 0–${MAX_CAP} 之间。`, { field });
    return n;
  }

  async function saveBudgets(body) {
    const allowed = new Set(['per_task_cap', 'per_generation_cap', 'per_task_cap_enabled', 'per_generation_cap_enabled', 'strong_quota_warning_percent', 'allow_paid', 'approval_receipt', 'actor', 'note']);
    assertOnlyKeys(body, allowed);
    const actor = normalizeActor(body.actor);
    const note = normalizeNote(body.note);
    const reg = loadRegistry(REGISTRY);
    const cur = reg.data.budgets;
    if (!isPlainObject(cur)) throw new V5Error(500, 'REGISTRY_SCHEMA_UNSUPPORTED', '注册表缺少 budgets 对象，无法保存预算。');
    const next = {
      per_task_cap: typeof cur.per_task_cap === 'number' ? cur.per_task_cap : 0,
      per_generation_cap: typeof cur.per_generation_cap === 'number' ? cur.per_generation_cap : 0,
      per_task_cap_enabled: cur.per_task_cap_enabled === true,
      per_generation_cap_enabled: cur.per_generation_cap_enabled === true,
      strong_quota_warning_percent: typeof cur.strong_quota_warning_percent === 'number' ? cur.strong_quota_warning_percent : 80,
      allow_paid: cur.allow_paid === true,
    };
    const touched = {};
    for (const field of ['per_task_cap', 'per_generation_cap']) {
      if (body[field] !== undefined) { next[field] = normalizeBudgetNumber(body[field], field); touched[field] = true; }
    }
    for (const field of ['per_task_cap_enabled', 'per_generation_cap_enabled', 'allow_paid']) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== 'boolean') throw badRequest('INVALID_BUDGET', `${field} 必须是布尔值 true/false。`, { field });
        next[field] = body[field];
        touched[field] = true;
      }
    }
    if (body.strong_quota_warning_percent !== undefined) {
      const raw = body.strong_quota_warning_percent;
      let n;
      if (typeof raw === 'number') n = raw; else if (typeof raw === 'string' && raw.trim() !== '') n = Number(raw); else n = NaN;
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 100) throw badRequest('INVALID_BUDGET', 'strong_quota_warning_percent 必须是 1–100 的整数。', { field: 'strong_quota_warning_percent' });
      next.strong_quota_warning_percent = n;
      touched.strong_quota_warning_percent = true;
    }
    if (Object.keys(touched).length === 0) throw badRequest('NO_BUDGET_FIELDS', '没有提供任何可保存的预算字段。');
    if (next.per_task_cap_enabled && !(next.per_task_cap > 0)) throw badRequest('CAP_MUST_BE_POSITIVE', '开启每单上限时，per_task_cap 必须大于 0。', { field: 'per_task_cap' });
    if (next.per_generation_cap_enabled && !(next.per_generation_cap > 0)) throw badRequest('CAP_MUST_BE_POSITIVE', '开启单次生成上限时，per_generation_cap 必须大于 0。', { field: 'per_generation_cap' });
    const enablingPaid = next.allow_paid === true && cur.allow_paid !== true;
    let receipt = null;
    if (enablingPaid) {
      receipt = normalizeReceipt(body.approval_receipt, { required: true });
    } else if (body.approval_receipt !== undefined && body.approval_receipt !== null && body.approval_receipt !== '') {
      receipt = normalizeReceipt(body.approval_receipt, { required: false });
    }
    const before = {
      per_task_cap: cur.per_task_cap, per_task_cap_enabled: cur.per_task_cap_enabled,
      per_generation_cap: cur.per_generation_cap, per_generation_cap_enabled: cur.per_generation_cap_enabled,
      strong_quota_warning_percent: cur.strong_quota_warning_percent, allow_paid: cur.allow_paid,
    };
    const changedFields = Object.keys(next).filter((k) => next[k] !== before[k]);
    if (changedFields.length === 0) {
      const { routing } = await getState();
      return { routing, budgets: routing.budgets, changed: false, unchanged: true, audit_id: null };
    }
    const doc = reg.doc.clone();
    for (const key of Object.keys(next)) doc.setIn(['budgets', key], next[key]);
    const at = iso();
    doc.setIn(['budgets', 'updated_at'], at);
    doc.setIn(['budgets', 'updated_by'], actor);
    const newRaw = doc.toString({ lineWidth: 0 });
    let parsed;
    try { parsed = YAML.parse(newRaw); } catch (error) {
      throw new V5Error(500, 'REGISTRY_WRITE_INVALID', `生成的注册表 YAML 无法解析，已放弃写入：${String(error?.message || error).slice(0, 160)}`);
    }
    if (parsed?.budgets?.per_task_cap !== next.per_task_cap || parsed?.budgets?.per_generation_cap !== next.per_generation_cap || parsed?.budgets?.allow_paid !== next.allow_paid) {
      throw new V5Error(500, 'REGISTRY_WRITE_INVALID', '预算改动未按预期写入，已放弃。');
    }
    writeFileAtomic(REGISTRY, newRaw);
    const afterReg = loadRegistry(REGISTRY);
    const auditEntry = {
      schema: 'armywan.v5.routing.audit.v1', id: auditId(), kind: 'budget_change', at, who: actor,
      approval_receipt: receipt || undefined, note: note || undefined,
      before: { budgets: before }, after: { budgets: next }, changed_fields: changedFields,
      registry_path: ROUTING_REL.registry, before_sha256: reg.sha256, after_sha256: afterReg.sha256,
    };
    appendAudit(auditEntry);
    const { routing } = await getState();
    return { routing, budgets: routing.budgets, changed: true, audit_id: auditEntry.id, changed_fields: changedFields };
  }

  /* ---------------------------- trial ------------------------------------- */

  function mediaKindOf(m) {
    const tiers = new Set(asStringArray(m.tiers));
    const caps = new Set(asStringArray(m.capabilities));
    const supports = isPlainObject(m.supports) ? m.supports : {};
    if (tiers.has('media_image') || caps.has('image_generation') || supports.image_generation === true) return 'image';
    if (tiers.has('media_video') || caps.has('video_generation') || supports.video_generation === true) return 'video';
    if (tiers.has('media_speech') || caps.has('speech_generation') || supports.speech_generation === true) return 'speech';
    return null;
  }
  function isTextModelOf(m) {
    if (mediaKindOf(m)) return false;
    const mods = asStringArray(m.modalities);
    if (mods.length === 0) return true;
    return mods.includes('text') || mods.includes('text_input');
  }

  /** Portal-side pre-gate. Mirrors tools/routing-engine.mjs evaluateBudgetGate so a blocked
   *  call never reaches the runner; the real CLI re-checks the same registry before any call. */
  function evaluatePortalTrialGate(reg, model) {
    const budgets = isPlainObject(reg.data.budgets) ? reg.data.budgets : {};
    const providers = providerMap(reg.data);
    const provider = providers[model.provider] || {};
    const billing_mode = effectiveBillingMode(model, provider);
    const cost_status = effectiveCostStatus(model, provider);
    const media_kind = mediaKindOf(model);
    const is_text = isTextModelOf(model);
    const base = {
      model: model.id, provider: model.provider || null, billing_mode, cost_status, media_kind, is_text,
      allow_paid: budgets.allow_paid === true, per_task_cap: budgets.per_task_cap ?? 0, per_generation_cap: budgets.per_generation_cap ?? 0,
      per_task_cap_enabled: budgets.per_task_cap_enabled === true, per_generation_cap_enabled: budgets.per_generation_cap_enabled === true,
      currency: budgets.currency || 'CNY', paid_gate_reason: budgets.paid_gate_reason || null,
    };
    let paidCall = false;
    // Billing caveat (2027-01-01): whether these calls are covered by a subscription
    // or billed pay-as-you-go is NOT_CONFIRMED. A non-paid small-text trial is allowed
    // only when the registry CONFIRMS a zero-marginal-cost subscription/free-local mode.
    // Anything with cost_status != CONFIRMED falls through and is blocked while
    // allow_paid is false — we never present an unconfirmed subscription as allowed.
    if (is_text && SUBSCRIPTION_MODES.has(billing_mode) && cost_status === 'CONFIRMED') {
      return { allowed: true, paid: false, reason: 'subscription_quota_small_text_trial_allowed', reasons: [], detail: `billing_mode=${billing_mode}; cost_status=CONFIRMED；小型文本试跑走订阅/免费路径（非按次付费）。`, ...base };
    }
    const reasons = [];
    if (is_text && SUBSCRIPTION_MODES.has(billing_mode)) reasons.push('subscription_billing_unconfirmed');
    const cap = (media_kind == null ? budgets.per_task_cap : budgets.per_generation_cap) ?? 0;
    // The CLI requires a positive per_task_cap for non-media paid calls and a positive
    // per_generation_cap for media calls. The enabled flag must also be on for a cap to count.
    const capEnabled = media_kind == null ? budgets.per_task_cap_enabled === true : budgets.per_generation_cap_enabled === true;
    // A gated/media/per-generation model stays flagged until the paid gate is fully open:
    // allow_paid=true + CONFIRMED cost + positive enabled cap. Only then may it pass as a
    // paid call; the CLI re-checks and requires --allow-paid --founder-approval.
    const paidGateReady = budgets.allow_paid === true && cost_status === 'CONFIRMED' && cap > 0 && capEnabled;
    if ((media_kind || model.gated || billing_mode === 'per_generation') && !paidGateReady) reasons.push('paid_or_media_model_gated');
    if (cost_status !== 'CONFIRMED') reasons.push('cost_status_not_confirmed');
    if (budgets.allow_paid !== true) reasons.push('allow_paid_false');
    if (!(cap > 0) || !capEnabled) reasons.push('cap_zero');
    const allowed = reasons.length === 0;
    if (allowed) paidCall = true;
    return {
      allowed,
      paid: paidCall,
      reason: allowed ? 'paid_gate_passed' : reasons[0],
      reasons,
      detail: allowed
        ? 'cost_status=CONFIRMED、allow_paid=true、正数上限已启用；Portal 将附带 --allow-paid --founder-approval，由试用 CLI 再次校验。'
        : `预算门拦截（未发起任何调用，无花费）：cost_status=${cost_status}; allow_paid=${budgets.allow_paid === true}; per_task_cap=${budgets.per_task_cap ?? 0}(enabled=${budgets.per_task_cap_enabled === true}); per_generation_cap=${budgets.per_generation_cap ?? 0}(enabled=${budgets.per_generation_cap_enabled === true}); ${budgets.paid_gate_reason || ''}`.trim(),
      ...base,
    };
  }

  function pickTrialDisplay(parsed) {
    const keys = ['ok', 'status', 'reason', 'failure_class', 'budget_reason', 'detail', 'model', 'provider', 'tier', 'segment', 'kind', 'real', 'call_performed', 'source', 'duration_ms', 'usage', 'usage_total_tokens', 'cost_status', 'http_status', 'validator', 'response_excerpt'];
    const out = {};
    for (const k of keys) if (parsed && parsed[k] !== undefined) out[k] = parsed[k];
    return out;
  }

  async function runTrial(body) {
    const allowed = new Set(['model', 'model_id', 'segment', 'reason', 'actor']);
    assertOnlyKeys(body, allowed);
    if (body.model !== undefined && body.model_id !== undefined) throw badRequest('INVALID_TRIAL', 'model 与 model_id 只能提供一个。');
    const modelId = body.model !== undefined ? body.model : body.model_id;
    if (typeof modelId !== 'string' || !modelId.trim() || modelId.length > 120) throw badRequest('UNKNOWN_MODEL', 'model 必须是注册表中的模型 id。');
    const actor = normalizeActor(body.actor);
    let reason = 'portal_one_click_trial';
    if (body.reason !== undefined) {
      if (typeof body.reason !== 'string') throw badRequest('INVALID_REASON', 'reason 必须是字符串。');
      reason = body.reason.trim();
      if (!reason) reason = 'portal_one_click_trial';
      if (reason.length > MAX_TRIAL_REASON) throw badRequest('INVALID_REASON', `reason 不能超过 ${MAX_TRIAL_REASON} 个字符。`);
      if (/[\u0000-\u001f\u007f]/.test(reason)) throw badRequest('INVALID_REASON', 'reason 不能包含控制字符。');
    }
    let segmentId = null;
    if (body.segment !== undefined && body.segment !== null && body.segment !== '') {
      if (typeof body.segment !== 'string' || body.segment.length > 120) throw badRequest('UNKNOWN_SEGMENT', 'segment 必须是注册表中的路由段 id。');
      segmentId = body.segment;
    }
    const reg = loadRegistry(REGISTRY);
    const model = (reg.data.models || []).find((m) => m && m.id === modelId);
    if (!model) throw badRequest('UNKNOWN_MODEL', `模型「${String(modelId).slice(0, 80)}」不在注册表 models 中，不能试跑。`);
    let segment = null;
    if (segmentId) {
      segment = (reg.data.routing_segments || []).find((s) => s && s.id === segmentId);
      if (!segment) throw badRequest('UNKNOWN_SEGMENT', `路由段「${String(segmentId).slice(0, 80)}」不在注册表 routing_segments 中。`);
    }
    const gate = evaluatePortalTrialGate(reg, model);
    const startedAt = iso();
    const logBase = {
      schema: 'armywan.v5.routing.trial_log.v1', at: startedAt, who: actor, model: model.id, provider: model.provider || null,
      segment: segment ? segment.id : null, reason, source: 'portal',
    };
    if (!gate.allowed) {
      const trial = {
        ok: false, status: 'blocked', reason: 'budget_gate', budget_reason: gate.reason, detail: gate.detail,
        reasons: gate.reasons, model: model.id, provider: model.provider || null,
        tier: segment?.tier ?? (asStringArray(model.tiers)[0] ?? null), segment: segment ? segment.id : null,
        real: false, call_performed: false, evidence_path: null, evidence_exists: false,
        source: 'portal_budget_gate_blocked_no_call', cost_status: gate.cost_status, billing_mode: gate.billing_mode,
        gate, exit_code: null, duration_ms: 0, at: startedAt,
      };
      appendTrialLog({ ...logBase, status: 'blocked', real: false, call_performed: false, evidence_path: null, reason_code: 'budget_gate', budget_reason: gate.reason });
      return { trial };
    }
    const argv = executableArgv(trialResolved.argv).slice();
    argv.push('--model', model.id);
    if (segment) argv.push('--segment', segment.id);
    argv.push('--reason', reason);
    if (gate.paid) argv.push('--allow-paid', '--founder-approval');
    if (usingDefaultTrial && !fs.existsSync(TRIAL_SCRIPT)) {
      throw new V5Error(503, 'TRIAL_RUNNER_MISSING', `试跑 CLI 尚未就绪：${ROUTING_REL.trial} 不存在。本次未发起任何模型调用；请先完成试跑工具后重试。`, { runner: ROUTING_REL.trial });
    }
    const res = await runCommand(argv, { cwd: ROOT, env: {}, timeoutMs: TRIAL_TIMEOUT_MS });
    const elapsed = res.duration_ms ?? 0;
    let parsed = null;
    let trial;
    const common = {
      model: model.id, provider: model.provider || null,
      tier: asStringArray(model.tiers)[0] ?? null, segment: segment ? segment.id : null,
      cost_status: gate.cost_status, billing_mode: gate.billing_mode,
      real: false, call_performed: false, evidence_path: null, evidence_exists: false,
      exit_code: res.exitCode ?? null, elapsed_ms: elapsed, at: startedAt, gate,
    };
    if (res.spawnError) {
      trial = { ...common, ok: false, status: 'failed', reason: 'trial_runner_failed', detail: `无法启动试跑 CLI：${res.spawnError}`, real: false, call_performed: false };
    } else if (res.timedOut) {
      trial = { ...common, ok: false, status: 'failed', reason: 'trial_runner_timeout', detail: `试跑 CLI 超时（>${Math.round(TRIAL_TIMEOUT_MS / 1000)}s），已终止；结果未知，未据此认定成功。`, real: false, call_performed: false };
    } else {
      parsed = parseJsonFromStdout(res.stdout);
      if (!parsed) {
        trial = { ...common, ok: false, status: 'failed', reason: 'runner_output_unparseable', detail: '试跑 CLI 的 stdout 不是可解析的单个 JSON 对象；不能视为成功。', stdout_tail: String(res.stdout || '').slice(-500), stderr_tail: String(res.stderr || '').slice(-300), real: false, call_performed: false };
      } else {
        const display = pickTrialDisplay(parsed);
        const rawEvidence = typeof parsed.evidence_path === 'string' ? parsed.evidence_path.replace(/\\/g, '/') : null;
        let evidenceRel = null;
        let evidenceExists = false;
        let evidenceRejected = null;
        if (rawEvidence) {
          if (path.isAbsolute(rawEvidence) || rawEvidence.split('/').includes('..') || !rawEvidence.startsWith('evidence/v5/routing/')) {
            evidenceRejected = 'evidence_path 不在 evidence/v5/routing/ 下，已忽略。';
          } else {
            evidenceRel = rawEvidence;
            try { evidenceExists = fs.statSync(path.join(ROOT, ...rawEvidence.split('/'))).isFile(); } catch { evidenceExists = false; }
          }
        }
        const parsedStatus = typeof parsed.status === 'string' ? parsed.status : '';
        const exit = res.exitCode;
        let status;
        let okFlag = false;
        let reasonOut = parsed.reason;
        if (exit === 0 && parsed.ok === true && parsedStatus === 'completed') {
          if (parsed.real === true) { status = 'completed'; okFlag = true; } else { status = 'failed'; reasonOut = 'runner_did_not_report_real_call'; }
        } else if (exit === 3 || parsedStatus === 'blocked') {
          status = 'blocked'; reasonOut = parsed.reason || 'budget_gate'; okFlag = false;
        } else if (exit === 4 || parsedStatus === 'invalid_request') {
          status = 'invalid_request'; okFlag = false;
        } else {
          status = 'failed'; okFlag = false;
          if (!reasonOut) reasonOut = parsed.error || 'trial_failed';
        }
        const real = status === 'completed' ? true : (parsed.real === true);
        const callPerformed = real === true || parsed.call_performed === true;
        trial = {
          ...common, ...display,
          ok: okFlag, status, reason: reasonOut,
          real, call_performed: callPerformed,
          evidence_path: evidenceRel, evidence_exists: evidenceExists,
          ...(evidenceRejected ? { evidence_warning: evidenceRejected } : {}),
          exit_code: exit, duration_ms: typeof parsed.duration_ms === 'number' ? parsed.duration_ms : elapsed,
          stdout_tail: status === 'failed' ? String(res.stdout || '').slice(-500) : undefined,
          stderr_tail: res.stderr ? String(res.stderr || '').slice(-300) : undefined,
        };
      }
    }
    appendTrialLog({
      ...logBase, status: trial.status, reason_code: trial.reason || null, real: trial.real === true, call_performed: trial.call_performed === true,
      evidence_path: trial.evidence_path || null, exit_code: trial.exit_code ?? null, duration_ms: trial.duration_ms ?? elapsed,
    });
    return { trial };
  }

  return {
    root: ROOT, dir: DIR, registryPath: REGISTRY, presetsPath: PRESETS, rosterPath: ROSTER,
    getState, saveDraft, confirmDraft, saveBudgets, runTrial,
    evaluateTrialGateFor: (modelId) => {
      const reg = loadRegistry(REGISTRY);
      const model = (reg.data.models || []).find((m) => m && m.id === modelId);
      if (!model) throw badRequest('UNKNOWN_MODEL', `模型「${String(modelId).slice(0, 80)}」不在注册表 models 中。`);
      return evaluatePortalTrialGate(reg, model);
    },
  };
}

/* -------------------------------------------------------------------------- */
/* HTTP surface                                                                */
/* -------------------------------------------------------------------------- */

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': body.length, ...extraHeaders });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let size = 0;
    const chunks = [];
    const fail = (error) => { if (settled) return; settled = true; reject(error); };
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > JSON_LIMIT) { fail(new V5Error(413, 'PAYLOAD_TOO_LARGE', '请求体过大（上限 64KB）。')); try { req.destroy(); } catch { /* ignore */ } return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) { resolve({}); return; }
      try {
        const parsed = JSON.parse(text);
        if (!isPlainObject(parsed)) { reject(badRequest('INVALID_JSON', '请求内容必须是一个 JSON 对象。')); return; }
        resolve(parsed);
      } catch { reject(badRequest('INVALID_JSON', '请求体不是合法的 JSON。')); }
    });
    req.on('error', (error) => fail(error));
  });
}

const ROUTING_POSTS = Object.freeze({
  '/api/v5/routing/draft': (routing, body) => routing.saveDraft(body),
  '/api/v5/routing/confirm': (routing, body) => routing.confirmDraft(body),
  '/api/v5/routing/budgets': (routing, body) => routing.saveBudgets(body),
  '/api/v5/routing/trial': (routing, body) => routing.runTrial(body),
});

export async function handleRoutingApi({ routing, req, res, method, pathname }) {
  if (pathname === '/api/v5/routing/state') {
    if (method !== 'GET') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' } }, { Allow: 'GET' }); return; }
    const payload = await routing.getState();
    sendJson(res, 200, { ok: true, ...payload });
    return;
  }
  const handler = ROUTING_POSTS[pathname];
  if (!handler) {
    sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: '没有这个模型与配额接口。' } });
    return;
  }
  if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
  const body = await readJsonBody(req);
  const result = await handler(routing, body);
  sendJson(res, 200, { ok: true, ...result });
}
