// RQ-307 — safe rewrite + recheck cycle.
// Rewrites only come from rule.safe_rewrites (text) and rule.fix.set (state flags).
// Rules without a safe rewrite (e.g. prohibited trade words) stay blocked and are
// surfaced as remaining findings; there is no silent "force pass".

import { loadPolicy } from './policy.mjs';
import { normalizeInput } from './input.mjs';
import { runPreflight } from './preflight.mjs';

function ensureGlobal(flags) {
  const f = typeof flags === 'string' ? flags : '';
  return f.includes('g') ? f : `${f}g`;
}

function resolvePolicy(options = {}) {
  if (options.policy) return options.policy;
  if (options.policyPath) return loadPolicy(options.policyPath);
  return loadPolicy();
}

function fieldLeaves(content, field) {
  if (field === 'script' || field === 'subtitles') {
    return content[field].map((text, index) => ({ field, location: `${field}[${index}]`, text }));
  }
  return [{ field, location: field, text: content[field] }];
}

/**
 * Apply every safe rewrite / state fix that is relevant to a report's BLOCK+WARN findings.
 * Deterministic: rules in policy order, then fields in policy.check_fields order.
 *
 * @returns {{input: object, changes: object[]}}
 */
export function applySafeRewrites(input, report, options = {}) {
  const policy = resolvePolicy(options);
  const current = normalizeInput(input, policy);
  const changes = [];

  const textKeys = new Set();
  const stateRuleIds = new Set();
  for (const finding of report.findings ?? []) {
    if (finding.severity === 'INFO') continue;
    if (finding.field === 'state') stateRuleIds.add(finding.rule_id);
    else textKeys.add(`${finding.field}|${finding.rule_id}`);
  }

  for (const field of policy.check_fields) {
    for (const rule of policy.rules) {
      if (rule.check.kind !== 'text') continue;
      if (!Array.isArray(rule.safe_rewrites) || rule.safe_rewrites.length === 0) continue;
      if (!textKeys.has(`${field}|${rule.id}`)) continue;

      const leaves = fieldLeaves(current.content, field);
      for (const leaf of leaves) {
        const before = leaf.text;
        let after = leaf.text;
        for (const rw of rule.safe_rewrites) {
          const re = new RegExp(rw.pattern, ensureGlobal(rw.flags));
          after = after.replace(re, rw.replacement ?? '');
        }
        if (after !== before) {
          changes.push({
            type: 'text',
            rule_id: rule.id,
            field,
            location: leaf.location,
            before,
            after,
          });
          if (field === 'script' || field === 'subtitles') {
            current.content[field][Number(leaf.location.match(/\[(\d+)\]$/)[1])] = after;
          } else {
            current.content[field] = after;
          }
        }
      }
    }
  }

  for (const rule of policy.rules) {
    if (rule.check.kind !== 'state') continue;
    if (!stateRuleIds.has(rule.id)) continue;
    if (!rule.fix?.set) continue;
    for (const [key, value] of Object.entries(rule.fix.set)) {
      if (current.state[key] === value) continue;
      changes.push({
        type: 'state',
        rule_id: rule.id,
        field: key,
        location: `state.${key}`,
        before: current.state[key],
        after: value,
      });
      current.state[key] = value;
    }
  }

  return { input: current, changes };
}

/**
 * Rewrite → recheck loop.
 *
 * Repeats safe rewrites while the report is not PASS (BLOCK or WARN), up to maxRounds.
 * `passed` is strictly report.verdict === 'PASS'; rules without safe rewrites remain in
 * `remaining`, so the function never claims success for unfixable content.
 *
 * @returns {{before: object, after: object, rewritten_input: object, changes: object[], rounds: number, passed: boolean, remaining: object[], unresolved_rule_ids: string[]}}
 */
export function rewriteAndRecheck(input, options = {}) {
  const policy = resolvePolicy(options);
  const { maxRounds = 3, ...preflightOptions } = options;
  let current = normalizeInput(input, policy);
  const before = runPreflight(current, { ...preflightOptions, policy });
  let report = before;
  const changes = [];
  let rounds = 0;

  while (report.verdict !== 'PASS' && rounds < maxRounds) {
    const step = applySafeRewrites(current, report, { policy });
    if (step.changes.length === 0) break;
    for (const change of step.changes) changes.push({ ...change, round: rounds + 1 });
    current = step.input;
    report = runPreflight(current, { ...preflightOptions, policy });
    rounds += 1;
  }

  const remaining = report.findings
    .filter((f) => f.severity === 'BLOCK' || f.severity === 'WARN')
    .map((f) => ({
      finding_id: f.finding_id,
      rule_id: f.rule_id,
      severity: f.severity,
      field: f.field,
      location: f.location,
      matched_text: f.matched_text,
    }));

  return {
    before,
    after: report,
    rewritten_input: current,
    changes,
    rounds,
    passed: report.verdict === 'PASS',
    remaining,
    unresolved_rule_ids: [...new Set(remaining.map((f) => f.rule_id))],
  };
}
