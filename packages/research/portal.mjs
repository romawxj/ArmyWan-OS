import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadResearchPolicy, portalChannels } from './policy.mjs';
import { validateResearchBrief } from './brief.mjs';
import { freshnessReport } from './registry.mjs';
import { errorPayload } from './errors.mjs';

const DEFAULT_LATEST_PATH = 'knowledge/research-briefs/latest.json';

function emptyBrief(overrides = {}) {
  return {
    status: 'missing',
    brief_id: null,
    topic: null,
    registration_status: 'unregistered',
    freshness: 'missing',
    needs_refetch: false,
    valid_until: null,
    registered_at: null,
    created_at: null,
    claims_total: 0,
    evidence_claims: 0,
    hypothesis_claims: 0,
    hashed_sources: 0,
    categories: [],
    provenance_class: null,
    reminders: [],
    source: DEFAULT_LATEST_PATH,
    registry_path: 'knowledge/research-sources.yaml',
    ...overrides,
  };
}

/**
 * Portal-facing read-only research state. Tolerant: a missing/invalid policy, brief or registry
 * never throws; it degrades to empty channels / a status the portal can render.
 *
 * Shape: { channels:[{id,label,enabled,read_only}], brief:{status, ...}, ... }
 * brief.status ∈ 'missing' | 'invalid' | 'policy_invalid' | 'draft' | 'fresh' | 'expired'
 */
export function loadResearchPortalState({ root = process.cwd(), now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(nowDate.getTime())) throw new TypeError('loadResearchPortalState: now must be a valid date');
  const generatedAt = nowDate.toISOString();
  const warnings = [];

  let policy;
  try {
    policy = loadResearchPolicy({ root });
  } catch (err) {
    return {
      generated_at: generatedAt,
      channels: [],
      cloud_mcp: { enabled: false, mode: 'on_demand' },
      brief: emptyBrief({ status: 'policy_invalid', freshness: 'unknown', error: errorPayload(err) }),
      warnings: [`research policy invalid: ${err.message}`],
    };
  }

  const channels = portalChannels(policy);
  const latestPath = policy.brief?.latest_path ?? DEFAULT_LATEST_PATH;
  const latestFile = resolve(root, latestPath);
  const registryPath = policy.registry?.path ?? 'knowledge/research-sources.yaml';
  const base = {
    generated_at: generatedAt,
    channels,
    cloud_mcp: {
      enabled: policy.cloud_mcp?.enabled === true,
      mode: policy.cloud_mcp?.mode ?? 'on_demand',
    },
    upstream: policy.upstream ? { repo: policy.upstream.repo ?? null, commit: policy.upstream.commit ?? null } : null,
    warnings,
  };

  if (!existsSync(latestFile)) {
    return { ...base, brief: emptyBrief({ status: 'missing', source: latestPath, registry_path: registryPath }) };
  }
  let brief;
  try {
    brief = JSON.parse(readFileSync(latestFile, 'utf8'));
  } catch (err) {
    return {
      ...base,
      brief: emptyBrief({ status: 'invalid', freshness: 'unknown', source: latestPath, registry_path: registryPath, error: { code: 'BRIEF_UNREADABLE', message: err.message } }),
    };
  }
  const validation = validateResearchBrief(brief, { root, policy });
  if (!validation.valid) {
    return {
      ...base,
      brief: emptyBrief({
        status: 'invalid',
        freshness: 'unknown',
        brief_id: typeof brief?.brief_id === 'string' ? brief.brief_id : null,
        topic: typeof brief?.topic === 'string' ? brief.topic : null,
        source: latestPath,
        registry_path: registryPath,
        error: { code: 'BRIEF_SCHEMA_INVALID', message: 'brief does not match research-brief.schema.json', errors: validation.errors.slice(0, 10) },
      }),
    };
  }

  let freshness = null;
  try {
    freshness = freshnessReport({ root, policy, now: nowDate });
  } catch (err) {
    warnings.push(`research registry freshness unavailable: ${err.message}`);
  }
  const briefReminders = freshness ? freshness.reminders.filter((reminder) => reminder.brief_id === brief.brief_id) : [];

  const common = {
    brief_id: brief.brief_id,
    topic: brief.topic,
    registration_status: brief.registration.status,
    created_at: brief.created_at,
    registered_at: brief.registration.registered_at,
    valid_until: brief.registration.valid_until,
    claims_total: brief.stats.total_claims,
    evidence_claims: brief.stats.evidence_claims,
    hypothesis_claims: brief.stats.hypothesis_claims,
    hashed_sources: brief.stats.hashed_sources,
    categories: [...brief.stats.categories],
    provenance_class: brief.provenance_class,
    reminders: briefReminders,
    source: latestPath,
    registry_path: registryPath,
  };

  if (brief.status === 'draft') {
    return {
      ...base,
      brief: {
        ...common,
        status: 'draft',
        freshness: 'unregistered',
        needs_refetch: false,
      },
    };
  }

  const validUntilMs = brief.registration.valid_until ? Date.parse(brief.registration.valid_until) : NaN;
  const expired = !Number.isFinite(validUntilMs) || nowDate.getTime() >= validUntilMs || briefReminders.length > 0;
  return {
    ...base,
    brief: {
      ...common,
      status: expired ? 'expired' : 'fresh',
      freshness: expired ? 'expired' : 'fresh',
      needs_refetch: expired,
      days_remaining: Number.isFinite(validUntilMs) ? Math.max(0, Math.ceil((validUntilMs - nowDate.getTime()) / 86400000)) : 0,
    },
  };
}
