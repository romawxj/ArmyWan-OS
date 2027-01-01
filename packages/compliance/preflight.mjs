// RQ-307 — deterministic pre-publication compliance preflight.
// Input text is matched against policies/compliance-rules.yaml; every finding keeps
// the rule's provenance. The approval gate below is the only sanctioned way for
// downstream steps to decide "may this content enter approval?".

import { createHash } from 'node:crypto';
import { canonicalJson } from '../domain/index.mjs';
import { loadPolicy } from './policy.mjs';
import { normalizeInput } from './input.mjs';
import { validateReportSchema } from './schema.mjs';
import { ComplianceBlockedError } from './errors.mjs';

export const REPORT_SCHEMA = 'armywan.compliance-preflight-report.v1';
export const STAGE_MARKER = 'ARMYWAN_STAGING_COMPLIANCE_PREFLIGHT_V1';

const STATE_LOCATION = {
  ai_undeclared: { location: 'state.ai_label_declared', evidence: 'ai_generated=true, ai_label_declared=false' },
  ai_declared: { location: 'state.ai_label_declared', evidence: 'ai_generated=true, ai_label_declared=true' },
  commercial_without_ad_label: { location: 'state.ad_label_present', evidence: 'commercial=true, ad_label_present=false' },
  commercial_with_ad_label: { location: 'state.ad_label_present', evidence: 'commercial=true, ad_label_present=true' },
};

function resolvePolicy(options = {}) {
  if (options.policy) return options.policy;
  if (options.policyPath) return loadPolicy(options.policyPath);
  return loadPolicy();
}

function ensureGlobal(flags) {
  const f = typeof flags === 'string' ? flags : '';
  return f.includes('g') ? f : `${f}g`;
}

/** Does this rule apply to the given platform id? */
export function ruleAppliesTo(rule, platform) {
  return rule.platforms.includes('*') || rule.platforms.includes(platform);
}

/** Evaluate a state condition against the normalised state flags. */
export function stateConditionHolds(condition, state) {
  switch (condition) {
    case 'ai_undeclared':
      return state.ai_generated === true && state.ai_label_declared === false;
    case 'ai_declared':
      return state.ai_generated === true && state.ai_label_declared === true;
    case 'commercial_without_ad_label':
      return state.commercial === true && state.ad_label_present === false;
    case 'commercial_with_ad_label':
      return state.commercial === true && state.ad_label_present === true;
    default:
      throw new Error(`unknown state condition: ${condition}`);
  }
}

/** Text leaves of the content, in policy check_fields order. */
function textLeaves(content, field) {
  if (field === 'script' || field === 'subtitles') {
    return content[field].map((text, index) => ({ field, location: `${field}[${index}]`, text }));
  }
  const text = content[field];
  if (typeof text !== 'string' || text.length === 0) return [];
  return [{ field, location: field, text }];
}

/** All (non-overlapping) matches of a rule in a text. */
export function matchRuleText(rule, text) {
  const re = new RegExp(rule.check.pattern, ensureGlobal(rule.check.flags));
  const matches = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    matches.push({ text: m[0], index: m.index });
  }
  return matches;
}

function findingSource(source) {
  return {
    document: source.document,
    issuer: source.issuer,
    locator: source.locator,
    official_url: source.official_url,
    fetched_at: source.fetched_at,
    verification: source.verification,
  };
}

function findingNotice(notice) {
  return {
    title: notice.title,
    issuer: notice.issuer,
    url: notice.url,
    fetched_at: notice.fetched_at,
    verification: notice.verification,
  };
}

function autoRewritable(rule) {
  if (rule.check.kind === 'text') return Array.isArray(rule.safe_rewrites) && rule.safe_rewrites.length > 0;
  return Boolean(rule.fix && rule.fix.set && Object.keys(rule.fix.set).length > 0);
}

/**
 * Evaluate the approval gate from a report. Pure function of report.findings.
 * @returns {{allowed: boolean, decision: 'BLOCKED'|'APPROVED'|'APPROVED_WITH_WARNINGS', blocked_by: string[], reason: string}}
 */
export function evaluateApprovalGate(report) {
  const findings = Array.isArray(report?.findings) ? report.findings : [];
  const blockers = findings.filter((f) => f.severity === 'BLOCK');
  const warnings = findings.filter((f) => f.severity === 'WARN');
  const blockedBy = blockers.map((f) => f.finding_id);
  if (blockers.length > 0) {
    const rules = [...new Set(blockers.map((f) => f.rule_id))].join(', ');
    return {
      allowed: false,
      decision: 'BLOCKED',
      blocked_by: blockedBy,
      reason: `存在 ${blockers.length} 个 BLOCK 项（${rules}）；在按建议改写并复检通过前，禁止进入审批。`,
    };
  }
  if (warnings.length > 0) {
    const rules = [...new Set(warnings.map((f) => f.rule_id))].join(', ');
    return {
      allowed: true,
      decision: 'APPROVED_WITH_WARNINGS',
      blocked_by: [],
      reason: `无 BLOCK 项；${warnings.length} 个 WARN 项（${rules}）已登记，可进入审批但需人工复核。`,
    };
  }
  return {
    allowed: true,
    decision: 'APPROVED',
    blocked_by: [],
    reason: '无 BLOCK 项，亦无 WARN 项，可进入审批。',
  };
}

/**
 * Gate helper for downstream callers: throws ComplianceBlockedError when the
 * report contains any BLOCK finding. Returns the gate verdict otherwise.
 */
export function assertApprovalAllowed(report) {
  const gate = evaluateApprovalGate(report);
  if (!gate.allowed) {
    const ruleIds = [...new Set(report.findings.filter((f) => f.severity === 'BLOCK').map((f) => f.rule_id))];
    throw new ComplianceBlockedError(
      `合规预检未通过：${ruleIds.join(', ')} 为 BLOCK（finding: ${gate.blocked_by.join(', ')}），禁止进入审批`,
      {
        report_id: report.report_id,
        verdict: report.verdict,
        blocked_by: gate.blocked_by,
        rule_ids: ruleIds,
        decision: gate.decision,
      },
    );
  }
  return gate;
}

/**
 * Run the preflight.
 *
 * @param {object} rawInput  { platform, content, state? }
 * @param {object} [options] { policy?, policyPath?, now? }
 * @returns {object} report conforming to schemas/v3/compliance-report.schema.json
 */
export function runPreflight(rawInput, options = {}) {
  const policy = resolvePolicy(options);
  const input = normalizeInput(rawInput, policy);
  const { platform, content, state } = input;

  const profile = policy.platforms[platform];
  const applicable = policy.rules.filter((rule) => ruleAppliesTo(rule, platform));

  /** @type {object[]} */
  const findings = [];
  for (const field of policy.check_fields) {
    const leaves = textLeaves(content, field);
    if (leaves.length === 0) continue;
    for (const rule of applicable) {
      if (rule.check.kind !== 'text' || !rule.check.fields.includes(field)) continue;
      for (const leaf of leaves) {
        for (const match of matchRuleText(rule, leaf.text)) {
          findings.push({
            rule,
            field,
            location: leaf.location,
            matched_text: match.text,
            evidence: `第 ${match.index + 1} 个字符起命中规则模式`,
          });
        }
      }
    }
  }
  for (const rule of applicable) {
    if (rule.check.kind !== 'state') continue;
    if (!stateConditionHolds(rule.check.condition, state)) continue;
    const where = STATE_LOCATION[rule.check.condition];
    findings.push({
      rule,
      field: 'state',
      location: where.location,
      matched_text: null,
      evidence: where.evidence,
    });
  }

  const counts = { block: 0, warn: 0, info: 0, total: findings.length };
  const serialised = findings.map((entry, index) => {
    const { rule } = entry;
    const severity = rule.severity;
    if (severity === 'BLOCK') counts.block += 1;
    else if (severity === 'WARN') counts.warn += 1;
    else counts.info += 1;
    const finding = {
      finding_id: `F-${String(index + 1).padStart(2, '0')}`,
      rule_id: rule.id,
      title: rule.title,
      category: rule.category,
      severity,
      platform,
      field: entry.field,
      location: entry.location,
      matched_text: entry.matched_text,
      message: rule.message,
      remediation: rule.remediation,
      auto_rewritable: autoRewritable(rule),
      source: findingSource(rule.source),
    };
    if (entry.evidence) finding.evidence = entry.evidence;
    if (rule.platform_notice) finding.platform_notice = findingNotice(rule.platform_notice);
    return finding;
  });

  const verdict = counts.block > 0 ? 'BLOCK' : counts.warn > 0 ? 'WARN' : 'PASS';
  const approval = evaluateApprovalGate({ findings: serialised });
  const contentHash = createHash('sha256')
    .update(canonicalJson({ platform, content, state }))
    .digest('hex');

  const report = {
    schema: REPORT_SCHEMA,
    stage_marker: STAGE_MARKER,
    staging_only: true,
    report_id: `cmp-${contentHash.slice(0, 12)}`,
    evaluated_at: options.now ?? new Date().toISOString(),
    policy: { id: policy.id, version: policy.version, reviewed_at: policy.reviewed_at },
    platform,
    platform_profile: {
      label: profile.label,
      group: profile.group,
      ai_label_procedure_verified: profile.ai_label.procedure_verified,
      ai_label_procedure: profile.ai_label.procedure,
      ai_label_note: profile.ai_label.note,
    },
    inputs: { ...state },
    content: {
      title: content.title,
      script: [...content.script],
      subtitles: [...content.subtitles],
      cover_copy: content.cover_copy,
      caption: content.caption,
    },
    verdict,
    counts,
    findings: serialised,
    approval,
    rules_evaluated: applicable.length,
    content_hash: contentHash,
    limitations: [...(policy.limitations ?? [])],
  };

  const validation = validateReportSchema(report);
  if (!validation.valid) {
    throw new Error(
      `compliance preflight produced an invalid report: ${validation.errors
        .slice(0, 5)
        .map((e) => `${e.path} ${e.message}`)
        .join('; ')}`,
    );
  }
  return report;
}
