import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { ResearchError, ERROR_CODES } from './errors.mjs';
import { isPlainObject } from './guards.mjs';

export const POLICY_REL_PATH = 'policies/research-channels.yaml';
export const SEVEN_CATEGORIES = Object.freeze([
  'product',
  'brand',
  'audience',
  'evidence',
  'business-goal',
  'material',
  'platform-rule',
]);
export const CATEGORY_LABELS = Object.freeze({
  product: '产品',
  brand: '品牌',
  audience: '人群',
  evidence: '证据',
  'business-goal': '业务目标',
  material: '素材',
  'platform-rule': '平台规则',
});

export function policyPath(root) {
  return resolve(root, POLICY_REL_PATH);
}

export function parseResearchPolicy(text, source = POLICY_REL_PATH) {
  let doc;
  try {
    doc = parseYaml(text);
  } catch (err) {
    throw new ResearchError(ERROR_CODES.POLICY_INVALID, `research channel policy is not valid YAML: ${err.message}`, { source });
  }
  const issues = [];
  if (!isPlainObject(doc)) issues.push('policy root must be a mapping');
  if (doc && doc.schema !== 'armywan.research-channels.v1') issues.push('schema must be armywan.research-channels.v1');
  const ro = doc?.read_only;
  if (!isPlainObject(ro)) issues.push('read_only section is required');
  if (ro && ro.mode !== 'strict') issues.push('read_only.mode must be "strict" (fail-closed)');
  if (ro && (!Array.isArray(ro.allowed_actions) || ro.allowed_actions.length === 0)) issues.push('read_only.allowed_actions must be a non-empty list');
  if (ro && ro.unknown_policy !== undefined && ro.unknown_policy !== 'deny') issues.push('read_only.unknown_policy must be "deny"');
  const channels = doc?.channels;
  if (!Array.isArray(channels) || channels.length === 0) {
    issues.push('channels must be a non-empty list');
  } else {
    const seen = new Set();
    channels.forEach((ch, i) => {
      if (!isPlainObject(ch)) return issues.push(`channels[${i}] must be a mapping`);
      if (typeof ch.id !== 'string' || !/^[a-z0-9-]+$/.test(ch.id)) issues.push(`channels[${i}].id is invalid`);
      if (ch.id && seen.has(ch.id)) issues.push(`duplicate channel id: ${ch.id}`);
      if (ch.id) seen.add(ch.id);
      if (typeof ch.label !== 'string' || ch.label.length === 0) issues.push(`channels[${i}].label is required`);
      if (typeof ch.enabled !== 'boolean') issues.push(`channels[${i}].enabled must be boolean`);
      if (typeof ch.read_only !== 'boolean') issues.push(`channels[${i}].read_only must be boolean`);
      if (!Array.isArray(ch.actions) || ch.actions.length === 0) issues.push(`channels[${i}].actions must be a non-empty list`);
      else if (Array.isArray(ro?.allowed_actions)) {
        const outside = ch.actions.filter((a) => !ro.allowed_actions.includes(a));
        if (outside.length > 0) issues.push(`channel ${ch.id} declares non-read-only actions: ${outside.join(', ')}`);
      }
    });
  }
  const validity = doc?.validity_days;
  if (!isPlainObject(validity)) {
    issues.push('validity_days is required');
  } else {
    for (const category of SEVEN_CATEGORIES) {
      if (!Number.isFinite(validity[category]) || validity[category] <= 0) issues.push(`validity_days.${category} must be a positive number`);
    }
  }
  if (!isPlainObject(doc?.cache) || !Number.isFinite(doc.cache.ttl_hours) || doc.cache.ttl_hours <= 0) {
    issues.push('cache.ttl_hours must be a positive number');
  }
  if (issues.length > 0) {
    throw new ResearchError(ERROR_CODES.POLICY_INVALID, 'research channel policy failed validation', { issues, source });
  }
  return doc;
}

export function loadResearchPolicy({ root, policyFile } = {}) {
  const file = policyFile ?? policyPath(root ?? process.cwd());
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    throw new ResearchError(ERROR_CODES.POLICY_INVALID, `cannot read research channel policy: ${err.message}`, { file });
  }
  return parseResearchPolicy(text, file);
}

export function channelMap(policy) {
  return new Map(policy.channels.map((ch) => [ch.id, ch]));
}

export function enabledChannels(policy) {
  return policy.channels.filter((ch) => ch.enabled === true);
}

/** Portal-facing channel toggle view: `{id,label,enabled,read_only}` only. */
export function portalChannels(policy) {
  return policy.channels.map((ch) => ({
    id: ch.id,
    label: ch.label,
    enabled: ch.enabled === true,
    read_only: ch.read_only === true,
  }));
}

export function validityDaysFor(policy, category) {
  const days = policy?.validity_days?.[category];
  if (!Number.isFinite(days) || days <= 0) {
    throw new ResearchError(ERROR_CODES.POLICY_INVALID, `no validity_days configured for category ${category}`);
  }
  return days;
}
