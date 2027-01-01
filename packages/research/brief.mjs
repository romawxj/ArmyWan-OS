import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import { sha256Hex } from '../audit/index.mjs';
import { ResearchError, ERROR_CODES } from './errors.mjs';
import { SEVEN_CATEGORIES, loadResearchPolicy } from './policy.mjs';
import { isPlainObject } from './guards.mjs';

export const BRIEF_SCHEMA_ID = 'armywan.research-brief.v1';
export const BRIEF_SCHEMA_REL_PATH = 'schemas/v3/research-brief.schema.json';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const HASH_RE = /^[a-f0-9]{64}$/;
const URL_RE = /^https?:\/\/[^\s]+$/;

const validators = new Map();

export function briefSchemaPath(root) {
  return resolve(root, BRIEF_SCHEMA_REL_PATH);
}

export function compileBriefValidator(root) {
  const schemaPath = briefSchemaPath(root);
  if (validators.has(schemaPath)) return validators.get(schemaPath);
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  const validate = ajv.compile(schema);
  validators.set(schemaPath, validate);
  return validate;
}

/** Pure JSON-Schema validation (schema positive/negative cases). */
export function validateBriefSchema(brief, { root = process.cwd() } = {}) {
  const validate = compileBriefValidator(root);
  const ok = validate(brief);
  const errors = ok ? [] : (validate.errors ?? []).map((err) => ({
    kind: 'schema',
    path: err.instancePath || '/',
    keyword: err.keyword,
    message: err.message ?? 'schema violation',
    params: err.params ?? {},
  }));
  return { valid: ok, errors };
}

export function expectedBriefId(topic) {
  if (typeof topic !== 'string' || !topic.trim()) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'topic must be a non-empty string');
  return `rb-${sha256Hex(topic.trim().toLowerCase()).slice(0, 12)}`;
}

export function computeStats(claims) {
  const list = Array.isArray(claims) ? claims : [];
  const evidence = list.filter((claim) => claim?.classification === 'evidence' && claim.source && typeof claim.source.content_hash === 'string');
  const hashes = new Set(evidence.map((claim) => claim.source.content_hash));
  return {
    total_claims: list.length,
    evidence_claims: list.filter((claim) => claim?.classification === 'evidence').length,
    hypothesis_claims: list.filter((claim) => claim?.classification === 'hypothesis').length,
    hashed_sources: hashes.size,
    categories: SEVEN_CATEGORIES.filter((category) => list.some((claim) => claim?.category === category)),
  };
}

export function normalizeClaimSource(raw, policy) {
  if (raw === undefined || raw === null) return { source: null, reason: 'no_source: 未提供来源，自动降为 hypothesis' };
  if (!isPlainObject(raw)) return { source: null, reason: 'invalid_source: source must be an object' };
  const channelIds = new Set((policy?.channels ?? []).map((ch) => ch.id));
  const issues = [];
  if (typeof raw.url !== 'string' || !URL_RE.test(raw.url)) issues.push('url must start with http:// or https://');
  if (typeof raw.channel !== 'string' || (channelIds.size > 0 && !channelIds.has(raw.channel))) issues.push('channel is not a configured research channel');
  if (typeof raw.fetched_at !== 'string' || !ISO_RE.test(raw.fetched_at) || Number.isNaN(Date.parse(raw.fetched_at))) issues.push('fetched_at must be an ISO-8601 UTC instant');
  if (typeof raw.content_hash !== 'string' || !HASH_RE.test(raw.content_hash)) issues.push('content_hash must be 64 lowercase hex characters');
  if (issues.length > 0) return { source: null, reason: `invalid_source: ${issues.join('; ')}` };

  const source = {
    url: raw.url,
    channel: raw.channel,
    fetched_at: new Date(raw.fetched_at).toISOString(),
    content_hash: raw.content_hash,
  };
  if (typeof raw.title === 'string' && raw.title) source.title = raw.title;
  if (typeof raw.excerpt === 'string') source.excerpt = raw.excerpt;
  if (typeof raw.cached === 'boolean') source.cached = raw.cached;
  if (typeof raw.backend === 'string' && raw.backend) source.backend = raw.backend;
  if (typeof raw.published_at === 'string') source.published_at = raw.published_at;
  return { source, reason: null };
}

function clampConfidence(value, fallback) {
  const numeric = Number.isFinite(value) ? value : fallback;
  return Math.min(1, Math.max(0, Math.round(numeric * 1000) / 1000));
}

/**
 * Build a brief from collected findings.
 * A claim becomes `evidence` only when it carries a valid source (URL + channel + fetched_at + sha256).
 * Otherwise it is automatically downgraded to `hypothesis`, source=null, confidence capped at 0.5,
 * with a `downgrade_reason` — the downgrade cannot be bypassed by the caller.
 */
export function buildBrief({
  root = process.cwd(),
  policy,
  topic,
  findings,
  createdAt = new Date().toISOString(),
  provenanceClass = 'synthetic-fixture',
  provenance,
} = {}) {
  const thePolicy = policy ?? loadResearchPolicy({ root });
  if (typeof topic !== 'string' || !topic.trim()) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'topic must be a non-empty string');
  if (!Array.isArray(findings) || findings.length === 0) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'findings must be a non-empty array');
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'createdAt must be a valid ISO date');
  if (!['synthetic-fixture', 'live-collected'].includes(provenanceClass)) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'provenanceClass is invalid');

  const claims = findings.map((finding, index) => {
    if (!isPlainObject(finding)) throw new ResearchError(ERROR_CODES.BAD_INPUT, `findings[${index}] must be an object`);
    const statement = typeof finding.statement === 'string' ? finding.statement.trim() : '';
    if (statement.length < 5) throw new ResearchError(ERROR_CODES.BAD_INPUT, `findings[${index}].statement must be at least 5 characters`);
    if (!SEVEN_CATEGORIES.includes(finding.category)) {
      throw new ResearchError(ERROR_CODES.BAD_INPUT, `findings[${index}].category must be one of: ${SEVEN_CATEGORIES.join(', ')}`);
    }
    const normalized = normalizeClaimSource(finding.source, thePolicy);
    const base = { id: `c${index + 1}`, statement, category: finding.category };
    if (normalized.source) {
      return {
        ...base,
        classification: 'evidence',
        confidence: clampConfidence(finding.confidence, 0.8),
        source: normalized.source,
      };
    }
    const requested = clampConfidence(finding.confidence, 0.35);
    return {
      ...base,
      classification: 'hypothesis',
      confidence: Math.round(Math.min(requested, 0.5) * 1000) / 1000,
      source: null,
      downgrade_reason: normalized.reason,
    };
  });

  const brief = {
    schema: BRIEF_SCHEMA_ID,
    brief_id: expectedBriefId(topic),
    topic: topic.trim(),
    created_at: new Date(createdMs).toISOString(),
    status: 'draft',
    provenance_class: provenanceClass,
    ...(provenance === undefined ? {} : { provenance }),
    claims,
    registration: {
      status: 'unregistered',
      registered_at: null,
      registry_path: null,
      entry_ids: [],
      valid_until: null,
    },
    stats: computeStats(claims),
  };
  assertValidBrief(brief, { root, policy: thePolicy });
  return brief;
}

/**
 * Schema + semantic validation. Semantic checks recompute stats/categories/brief_id and verify
 * that registered entry ids match the claims and that evidence hashes are well-formed.
 */
export function validateResearchBrief(brief, { root = process.cwd(), policy } = {}) {
  const schemaResult = validateBriefSchema(brief, { root });
  if (!schemaResult.valid) return schemaResult;
  const errors = [];
  const add = (path, message) => errors.push({ kind: 'consistency', path, message });
  const claims = brief.claims;
  claims.forEach((claim, index) => {
    if (claim.id !== `c${index + 1}`) add(`/claims/${index}/id`, `claim ids must be sequential c1..cN (expected c${index + 1})`);
    if (claim.classification === 'evidence') {
      if (!HASH_RE.test(claim.source.content_hash)) add(`/claims/${index}/source/content_hash`, 'content hash must be sha256 hex');
    }
  });
  if (brief.brief_id !== expectedBriefId(brief.topic)) add('/brief_id', `brief_id must equal ${expectedBriefId(brief.topic)} (deterministic from topic)`);
  const expected = computeStats(claims);
  for (const key of ['total_claims', 'evidence_claims', 'hypothesis_claims', 'hashed_sources']) {
    if (brief.stats?.[key] !== expected[key]) add(`/stats/${key}`, `stats.${key} must equal ${expected[key]} (recomputed from claims)`);
  }
  if (JSON.stringify(brief.stats?.categories) !== JSON.stringify(expected.categories)) {
    add('/stats/categories', `stats.categories must equal [${expected.categories.join(', ')}] (recomputed from claims)`);
  }
  if (brief.registration?.status === 'registered') {
    if (brief.registration.entry_ids.length !== claims.length) add('/registration/entry_ids', 'entry_ids must contain one entry per claim');
    for (let i = 0; i < claims.length; i += 1) {
      const expectedId = `research:${claims[i].category}:${brief.brief_id}:${claims[i].id}`;
      if (brief.registration.entry_ids[i] !== expectedId) add(`/registration/entry_ids/${i}`, `entry id must equal ${expectedId}`);
    }
  }
  if (policy) {
    const channelIds = new Set(policy.channels.map((ch) => ch.id));
    claims.forEach((claim, index) => {
      if (claim.classification === 'evidence' && !channelIds.has(claim.source.channel)) {
        add(`/claims/${index}/source/channel`, `channel ${claim.source.channel} is not configured in research-channels.yaml`);
      }
    });
  }
  return { valid: errors.length === 0, errors };
}

export function assertValidBrief(brief, { root = process.cwd(), policy } = {}) {
  const result = validateResearchBrief(brief, { root, policy });
  if (!result.valid) {
    const first = result.errors[0];
    const code = first?.kind === 'consistency' ? ERROR_CODES.BRIEF_INCONSISTENT : ERROR_CODES.SCHEMA_INVALID;
    throw new ResearchError(code, `research brief failed validation: ${first?.path ?? '/'} ${first?.message ?? ''}`.trim(), { errors: result.errors });
  }
  return brief;
}
