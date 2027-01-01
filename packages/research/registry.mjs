import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { ResearchError, ERROR_CODES } from './errors.mjs';
import { SEVEN_CATEGORIES, loadResearchPolicy, validityDaysFor } from './policy.mjs';
import { assertValidBrief } from './brief.mjs';
import { isPlainObject } from './guards.mjs';

export const REGISTRY_SCHEMA = 'armywan.research-sources.v1';

function toPosix(value) {
  return value.split(sep).join('/');
}

function relPosix(root, absolute) {
  return toPosix(relative(root, absolute));
}

function isoOrNull(value) {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function registryPath(root, policy) {
  return resolve(root, policy?.registry?.path ?? 'knowledge/research-sources.yaml');
}

export function latestBriefPath(root, policy) {
  return resolve(root, policy?.brief?.latest_path ?? 'knowledge/research-briefs/latest.json');
}

export function emptyRegistry() {
  return { schema: REGISTRY_SCHEMA, updated_at: null, briefs: {}, entries: [] };
}

export function loadResearchRegistry({ root, policy } = {}) {
  const thePolicy = policy ?? loadResearchPolicy({ root });
  const file = registryPath(root, thePolicy);
  if (!existsSync(file)) return emptyRegistry();
  let parsed;
  try {
    parsed = parseYaml(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new ResearchError(ERROR_CODES.REGISTRY_INVALID, `research sources registry is not valid YAML: ${err.message}`, { file });
  }
  if (!isPlainObject(parsed) || parsed.schema !== REGISTRY_SCHEMA || !Array.isArray(parsed.entries) || !isPlainObject(parsed.briefs)) {
    throw new ResearchError(ERROR_CODES.REGISTRY_INVALID, 'research sources registry has an unexpected shape', { file });
  }
  return parsed;
}

function deadlineFor(registeredAtMs, category, policy) {
  return new Date(registeredAtMs + validityDaysFor(policy, category) * 86400000).toISOString();
}

/**
 * Register every claim in the brief under its one of seven knowledge-source categories.
 * Evidence claims become active entries with a `fresh_until` deadline; hypothesis claims are
 * recorded as `status: hypothesis` with no freshness deadline (they are not citable evidence).
 * Re-registering the same brief replaces its entries (idempotent, no duplicates).
 */
export function registerBrief({ root, policy, brief, now = new Date() } = {}) {
  if (!root) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'registerBrief requires root');
  const thePolicy = policy ?? loadResearchPolicy({ root });
  assertValidBrief(brief, { root, policy: thePolicy });
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'now must be a valid date');
  const registeredAt = nowDate.toISOString();
  const registeredMs = nowDate.getTime();

  const deadlineByCategory = {};
  for (const category of SEVEN_CATEGORIES) deadlineByCategory[category] = deadlineFor(registeredMs, category, thePolicy);
  const validUntil = new Date(Math.min(...Object.values(deadlineByCategory).map((iso) => Date.parse(iso)))).toISOString();

  const newEntries = brief.claims.map((claim) => ({
    id: `research:${claim.category}:${brief.brief_id}:${claim.id}`,
    category: claim.category,
    brief_id: brief.brief_id,
    claim_id: claim.id,
    status: claim.classification === 'evidence' ? 'active' : 'hypothesis',
    topic: brief.topic,
    statement: claim.statement,
    confidence: claim.confidence,
    source: claim.source ? structuredClone(claim.source) : null,
    downgrade_reason: claim.downgrade_reason ?? null,
    registered_at: registeredAt,
    fresh_until: claim.classification === 'evidence' ? deadlineByCategory[claim.category] : null,
    validity_days: validityDaysFor(thePolicy, claim.category),
  }));

  const registry = loadResearchRegistry({ root, policy: thePolicy });
  registry.schema = REGISTRY_SCHEMA;
  registry.entries = [...registry.entries.filter((entry) => entry.brief_id !== brief.brief_id), ...newEntries];
  registry.briefs = {
    ...registry.briefs,
    [brief.brief_id]: {
      brief_id: brief.brief_id,
      topic: brief.topic,
      provenance_class: brief.provenance_class,
      registered_at: registeredAt,
      valid_until: validUntil,
      entry_ids: newEntries.map((entry) => entry.id),
      evidence_claims: newEntries.filter((entry) => entry.status === 'active').length,
      hypothesis_claims: newEntries.filter((entry) => entry.status === 'hypothesis').length,
      categories: SEVEN_CATEGORIES.filter((category) => newEntries.some((entry) => entry.category === category)),
    },
  };
  registry.updated_at = registeredAt;

  const file = registryPath(root, thePolicy);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, stringifyYaml(registry, { lineWidth: 0 }), 'utf8');

  const finalBrief = structuredClone(brief);
  finalBrief.status = 'registered';
  finalBrief.registration = {
    status: 'registered',
    registered_at: registeredAt,
    registry_path: relPosix(root, file),
    entry_ids: newEntries.map((entry) => entry.id),
    valid_until: validUntil,
  };
  assertValidBrief(finalBrief, { root, policy: thePolicy });

  const latestFile = latestBriefPath(root, thePolicy);
  mkdirSync(dirname(latestFile), { recursive: true });
  writeFileSync(latestFile, `${JSON.stringify(finalBrief, null, 2)}\n`, 'utf8');

  const historyDir = resolve(root, thePolicy?.brief?.history_dir ?? 'knowledge/research-briefs/history');
  mkdirSync(historyDir, { recursive: true });
  const historyFile = resolve(historyDir, `${brief.brief_id}.json`);
  writeFileSync(historyFile, `${JSON.stringify(finalBrief, null, 2)}\n`, 'utf8');

  return {
    brief: finalBrief,
    registry,
    registry_path: relPosix(root, file),
    latest_path: relPosix(root, latestFile),
    history_path: relPosix(root, historyFile),
    registered_at: registeredAt,
    valid_until: validUntil,
    valid_until_by_category: deadlineByCategory,
    entry_ids: newEntries.map((entry) => entry.id),
    entries_added: newEntries.length,
  };
}

/**
 * Pure read: compute which registered knowledge sources are expired and which briefs need a
 * re-collection reminder. Never mutates the registry or latest brief.
 */
export function freshnessReport({ root, policy, now = new Date() } = {}) {
  const thePolicy = policy ?? loadResearchPolicy({ root });
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'now must be a valid date');
  const nowMs = nowDate.getTime();
  const registry = loadResearchRegistry({ root, policy: thePolicy });
  const expiredEntries = [];
  const expiredByBrief = new Map();
  for (const entry of registry.entries) {
    if (entry.status !== 'active') continue;
    const freshUntil = isoOrNull(entry.fresh_until);
    if (!freshUntil) continue;
    if (nowMs >= Date.parse(freshUntil)) {
      expiredEntries.push({
        entry_id: entry.id,
        brief_id: entry.brief_id,
        claim_id: entry.claim_id,
        category: entry.category,
        fresh_until: freshUntil,
        days_overdue: Math.floor((nowMs - Date.parse(freshUntil)) / 86400000),
      });
      const current = expiredByBrief.get(entry.brief_id) ?? new Set();
      current.add(entry.category);
      expiredByBrief.set(entry.brief_id, current);
    }
  }
  const briefSummaries = Object.values(registry.briefs ?? {}).map((brief) => {
    const validUntil = isoOrNull(brief.valid_until);
    const expired = !validUntil || nowMs >= Date.parse(validUntil);
    return {
      brief_id: brief.brief_id,
      topic: brief.topic,
      valid_until: validUntil,
      status: expired ? 'expired' : 'fresh',
      days_remaining: validUntil ? Math.max(0, Math.ceil((Date.parse(validUntil) - nowMs) / 86400000)) : 0,
      expired_categories: [...(expiredByBrief.get(brief.brief_id) ?? new Set())].sort(),
    };
  });
  const reminders = briefSummaries
    .filter((brief) => brief.status === 'expired' || brief.expired_categories.length > 0)
    .map((brief) => ({
      kind: 'refetch',
      action: 'refetch',
      brief_id: brief.brief_id,
      topic: brief.topic,
      valid_until: brief.valid_until,
      categories: brief.expired_categories,
      message: `调研简报「${brief.topic}」已过期，请复采 ${brief.expired_categories.join('、') || '相关'} 知识源后重新登记`,
    }));
  return {
    schema: 'armywan.research-freshness.v1',
    checked_at: nowDate.toISOString(),
    registry_path: relPosix(root, registryPath(root, thePolicy)),
    total_entries: registry.entries.length,
    evidence_entries: registry.entries.filter((entry) => entry.status === 'active').length,
    hypothesis_entries: registry.entries.filter((entry) => entry.status === 'hypothesis').length,
    active_evidence_entries: registry.entries.filter((entry) => entry.status === 'active' && isoOrNull(entry.fresh_until) && nowMs < Date.parse(entry.fresh_until)).length,
    expired_evidence_entries: expiredEntries.length,
    expired_entries: expiredEntries,
    briefs: briefSummaries,
    expired_briefs: briefSummaries.filter((brief) => brief.status === 'expired'),
    reminders,
  };
}
