// RQ-307 — load and validate policies/compliance-rules.yaml.
// Schema conformance is checked first (schemas/v3/compliance-rules.schema.json),
// then the semantic invariants below keep the rule library from "looking official"
// without the provenance the report is required to carry.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { canonicalJson } from '../domain/index.mjs';
import { validateRulesPolicySchema } from './schema.mjs';
import { CompliancePolicyError } from './errors.mjs';

export const DEFAULT_POLICY_PATH = fileURLToPath(
  new URL('../../policies/compliance-rules.yaml', import.meta.url),
);

export const STATE_CONDITIONS = [
  'ai_undeclared',
  'ai_declared',
  'commercial_without_ad_label',
  'commercial_with_ad_label',
];

export const VERIFICATION_LEVELS = [
  'official_platform_page_fetched',
  'secondary_excerpt_confirmed',
  'official_notice_reference',
];

export const RULE_FIELDS = ['title', 'script', 'subtitles', 'cover_copy', 'caption'];

function issue(errors, path, message) {
  errors.push({ path, message });
}

function compileIssues(pattern, flags, path, errors) {
  try {
    const re = new RegExp(pattern, flags);
    if (!flags.includes('g')) issue(errors, path, 'flags must include "g" so every occurrence is matched');
    if (re.test('')) issue(errors, path, 'pattern must not match the empty string');
  } catch (err) {
    issue(errors, path, `invalid regular expression: ${err.message}`);
  }
}

/**
 * Full validation of a parsed policy object.
 * @returns {{valid: boolean, errors: {path: string, message: string}[]}}
 */
export function validatePolicy(policy) {
  const schemaResult = validateRulesPolicySchema(policy);
  const errors = [...schemaResult.errors];
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    return { valid: false, errors: errors.length ? errors : [{ path: '/', message: 'policy must be an object' }] };
  }
  // Shape-level problems make the semantic walk meaningless; report the schema errors only.
  if (!Array.isArray(policy.rules) || !policy.platforms || typeof policy.platforms !== 'object') {
    return { valid: false, errors };
  }

  const platformIds = Object.keys(policy.platforms);
  const categoryIds = Object.keys(policy.categories ?? {});
  const severityOrder = Array.isArray(policy.severity_order) ? policy.severity_order : [];
  const checkFields = Array.isArray(policy.check_fields) ? policy.check_fields : [];

  if (Array.isArray(policy.required_fields)) {
    for (const field of policy.required_fields) {
      if (!checkFields.includes(field)) {
        issue(errors, `/required_fields`, `"${field}" is not listed in check_fields`);
      }
    }
  }
  if (!severityOrder.includes('BLOCK') || !severityOrder.includes('WARN')) {
    issue(errors, '/severity_order', 'severity_order must contain both BLOCK and WARN');
  }

  // Platform profiles: a verified procedure only exists when the official page was actually fetched.
  for (const [platformId, profile] of Object.entries(policy.platforms)) {
    const aiLabel = profile?.ai_label;
    if (!aiLabel) continue;
    const base = `/platforms/${platformId}/ai_label`;
    if (aiLabel.procedure_verified === true) {
      if (typeof aiLabel.procedure !== 'string' || aiLabel.procedure.trim().length === 0) {
        issue(errors, base, 'procedure_verified=true requires a concrete procedure description');
      }
      if (!Array.isArray(profile.notices) || profile.notices.length === 0) {
        issue(errors, base, 'procedure_verified=true requires at least one official notice');
      }
    } else if (aiLabel.procedure_verified === false && aiLabel.procedure !== null) {
      issue(errors, base, 'procedure must be null when procedure_verified=false (未核验不得给出具体步骤)');
    }
  }

  const seenRuleIds = new Set();
  const coveredCategories = new Set();
  const platformNoticesByPlatform = new Map();

  for (let i = 0; i < policy.rules.length; i += 1) {
    const rule = policy.rules[i];
    const base = `/rules/${i}`;
    if (rule === null || typeof rule !== 'object') continue;

    if (typeof rule.id === 'string') {
      if (seenRuleIds.has(rule.id)) {
        issue(errors, `${base}/id`, `duplicate rule id "${rule.id}"`);
      }
      seenRuleIds.add(rule.id);
    }
    if (typeof rule.category === 'string' && !categoryIds.includes(rule.category)) {
      issue(errors, `${base}/category`, `unknown category "${rule.category}"`);
    } else if (typeof rule.category === 'string') {
      coveredCategories.add(rule.category);
    }
    if (typeof rule.severity === 'string' && !severityOrder.includes(rule.severity)) {
      issue(errors, `${base}/severity`, `severity "${rule.severity}" is not in severity_order`);
    }

    if (Array.isArray(rule.platforms)) {
      for (const platform of rule.platforms) {
        if (platform === '*') {
          if (rule.platforms.length !== 1) {
            issue(errors, `${base}/platforms`, '"*" must be the only entry when used');
          }
        } else if (!platformIds.includes(platform)) {
          issue(errors, `${base}/platforms`, `unknown platform "${platform}"`);
        }
      }
      if (rule.platforms.length === 0) {
        issue(errors, `${base}/platforms`, 'at least one platform (or "*") is required');
      }
    }

    const check = rule.check ?? {};
    if (!Array.isArray(check.fields) || check.fields.length === 0) {
      issue(errors, `${base}/check/fields`, 'check.fields must be a non-empty array');
    } else if (check.kind === 'text') {
      for (const field of check.fields) {
        if (!checkFields.includes(field)) {
          issue(errors, `${base}/check/fields`, `field "${field}" is not listed in check_fields`);
        }
      }
    }

    const hasRewrites = Array.isArray(rule.safe_rewrites) && rule.safe_rewrites.length > 0;
    const hasFix = rule.fix !== undefined && rule.fix !== null;
    if (check.kind === 'text') {
      if (hasFix) {
        issue(errors, `${base}/fix`, 'text rules must use safe_rewrites, not fix');
      }
      if (Array.isArray(check.fields) && check.fields.includes('state')) {
        issue(errors, `${base}/check/fields`, 'text rules cannot target the "state" field');
      }
      compileIssues(check.pattern, check.flags ?? 'g', `${base}/check`, errors);
      if (hasRewrites) {
        for (let j = 0; j < rule.safe_rewrites.length; j += 1) {
          const rw = rule.safe_rewrites[j];
          compileIssues(rw.pattern, rw.flags ?? 'g', `${base}/safe_rewrites/${j}`, errors);
          if (typeof rw.pattern === 'string' && typeof rw.replacement === 'string'
            && rw.pattern === rw.replacement) {
            issue(errors, `${base}/safe_rewrites/${j}`, 'replacement must differ from pattern');
          }
        }
      }
    } else if (check.kind === 'state') {
      if (hasRewrites) {
        issue(errors, `${base}/safe_rewrites`, 'state rules must not define safe_rewrites (use fix.set)');
      }
      if (!STATE_CONDITIONS.includes(check.condition)) {
        issue(errors, `${base}/check/condition`, `unknown state condition "${check.condition}"`);
      }
      if (hasFix && rule.fix?.set) {
        const allowedByCondition = {
          ai_undeclared: { ai_label_declared: true },
          ai_declared: null,
          commercial_without_ad_label: { ad_label_present: true },
          commercial_with_ad_label: null,
        };
        const expected = allowedByCondition[check.condition];
        const actualKeys = Object.keys(rule.fix.set);
        if (expected === null || actualKeys.length !== 1 || actualKeys[0] !== Object.keys(expected)[0]) {
          issue(errors, `${base}/fix`, `fix.set does not match state condition "${check.condition}"`);
        }
      }
      if ((check.condition === 'ai_undeclared' || check.condition === 'commercial_without_ad_label') && !hasFix) {
        issue(errors, `${base}/fix`, `condition "${check.condition}" must provide a fix.set so the rewrite path can clear it`);
      }
    }

    // Provenance honesty: the verification level must agree with what was actually fetched.
    const source = rule.source;
    if (source) {
      const sbase = `${base}/source`;
      const verifiedUrls = Array.isArray(source.verification_urls) ? source.verification_urls : [];
      if (typeof source.verification === 'string' && !VERIFICATION_LEVELS.includes(source.verification)) {
        issue(errors, `${sbase}/verification`, `unknown verification level "${source.verification}"`);
      }
      if (source.verification === 'official_platform_page_fetched') {
        if (source.official_url_fetched !== true) {
          issue(errors, `${sbase}/official_url_fetched`, 'official_platform_page_fetched requires official_url_fetched=true');
        }
        if (!verifiedUrls.includes(source.official_url)) {
          issue(errors, `${sbase}/verification_urls`, 'official_platform_page_fetched requires verification_urls to include official_url');
        }
      }
      if (source.verification === 'secondary_excerpt_confirmed' || source.verification === 'official_notice_reference') {
        if (source.official_url_fetched !== false) {
          issue(errors, `${sbase}/official_url_fetched`, `${source.verification} requires official_url_fetched=false`);
        }
        if (verifiedUrls.length === 0) {
          issue(errors, `${sbase}/verification_urls`, `${source.verification} requires at least one verification_url`);
        }
      }
    }

    if (rule.platform_notice) {
      const notice = rule.platform_notice;
      if (notice.verification === 'official_platform_page_fetched') {
        const platformId = notice.platform;
        const profile = policy.platforms[platformId];
        if (!profile || profile?.ai_label?.procedure_verified !== true) {
          issue(errors, `${base}/platform_notice`, 'a fetched platform notice must back a procedure_verified platform');
        }
        if (!rule.platforms.includes(platformId) && !rule.platforms.includes('*')) {
          issue(errors, `${base}/platform_notice`, `rule does not apply to platform "${platformId}" of its notice`);
        }
        const notices = profile?.notices ?? [];
        const registered = notices.find((n) => n && n.id === notice.id);
        if (!registered) {
          issue(errors, `${base}/platform_notice`, 'platform_notice must be registered in platforms.<id>.notices');
        } else if (registered.url !== notice.url || registered.title !== notice.title || registered.issuer !== notice.issuer) {
          issue(errors, `${base}/platform_notice`, 'platform_notice title/issuer/url must match the registered platform notice');
        }
        platformNoticesByPlatform.set(platformId, notice);
      }
    }
  }

  for (const categoryId of categoryIds) {
    if (!coveredCategories.has(categoryId)) {
      issue(errors, `/categories/${categoryId}`, 'category has no rule in the library');
    }
  }

  // A verified platform procedure must be backed by a fetched notice carried on a state rule.
  for (const platformId of platformIds) {
    const aiLabel = policy.platforms[platformId]?.ai_label;
    if (aiLabel?.procedure_verified === true && !platformNoticesByPlatform.has(platformId)) {
      issue(errors, `/platforms/${platformId}/ai_label`, 'procedure_verified=true requires a state rule with a fetched platform_notice');
    }
    if (aiLabel?.required_when_ai_generated !== true) {
      issue(errors, `/platforms/${platformId}/ai_label`, 'required_when_ai_generated must be true');
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Load + validate. Throws CompliancePolicyError with all issues when invalid. */
export function loadPolicy(policyPath = DEFAULT_POLICY_PATH) {
  let text;
  try {
    text = readFileSync(policyPath, 'utf8');
  } catch (err) {
    throw new CompliancePolicyError(`无法读取合规规则库：${policyPath} (${err.message})`, { policyPath });
  }
  let parsed;
  try {
    parsed = parseYaml(text);
  } catch (err) {
    throw new CompliancePolicyError(`合规规则库 YAML 解析失败：${err.message}`, { policyPath });
  }
  const result = validatePolicy(parsed);
  if (!result.valid) {
    throw new CompliancePolicyError(
      `合规规则库校验失败（${result.errors.length} 处）：${result.errors.slice(0, 5).map((e) => `${e.path} ${e.message}`).join('; ')}`,
      { policyPath, errors: result.errors },
    );
  }
  return parsed;
}

/** Stable fingerprint of the policy content, useful for evidence manifests. */
export function policyFingerprint(policy) {
  return createHash('sha256').update(canonicalJson(policy)).digest('hex');
}
