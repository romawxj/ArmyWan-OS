#!/usr/bin/env node
// RQ-307 drill — run the real preflight engine over local harmless copy, persist
// evidence (before/after reports, rewrite diff, source audit, timing).
//
//   node tools/compliance-drill.mjs [--out evidence/v3/rq-307]
//
// Exit code 0 = all case checks passed; 1 = a check failed; 2 = bad usage.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import {
  assertApprovalAllowed,
  evaluateApprovalGate,
  loadPolicy,
  policyFingerprint,
  rewriteAndRecheck,
  runPreflight,
} from '../packages/compliance/index.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CASES_PATH = join(ROOT, 'skills/armywan-content-preflight/references/compliance-drill-cases.json');
const DEFAULT_OUT = join(ROOT, 'evidence/v3/rq-307');
const SCHEMA = 'armywan.compliance-drill-result.v1';
const TIMING_SCHEMA = 'armywan.compliance-drill-timing.v1';
const SOURCE_AUDIT_SCHEMA = 'armywan.compliance-source-audit.v1';

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') {
      args.out = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--help' || argv[i] === '-h') {
      args.help = true;
    } else {
      throw new Error(`unknown argument: ${argv[i]}`);
    }
  }
  if (!args.out) throw new Error('--out requires a directory');
  return args;
}

const round2 = (n) => Math.round(n * 100) / 100;
const sortedUnique = (items) => [...new Set(items)].sort();

function ruleIdSet(report) {
  return sortedUnique(report.findings.map((f) => f.rule_id));
}

function checkCase(spec, policy) {
  const checks = [];
  const check = (name, ok, detail) => {
    const entry = { name, ok: Boolean(ok) };
    if (detail !== undefined) entry.detail = detail;
    checks.push(entry);
  };
  const { expect } = spec;

  const t0 = performance.now();
  const now = new Date().toISOString();
  const cycle = rewriteAndRecheck(spec.input, { policy, now });
  const elapsedMs = round2(performance.now() - t0);
  const { before, after } = cycle;

  // Re-run the plain preflight to prove the rewrite path is not privileged.
  const plainBefore = runPreflight(spec.input, { policy, now });
  check('rewrite_cycle_before_matches_plain_preflight', plainBefore.content_hash === before.content_hash
    && plainBefore.verdict === before.verdict
    && JSON.stringify(plainBefore.findings) === JSON.stringify(before.findings));

  // Gate invariants: report.approval must equal the pure gate function.
  check('before_approval_matches_gate', JSON.stringify(evaluateApprovalGate(before)) === JSON.stringify(before.approval));
  check('after_approval_matches_gate', JSON.stringify(evaluateApprovalGate(after)) === JSON.stringify(after.approval));

  check('before_verdict', before.verdict === expect.before_verdict, { actual: before.verdict, expected: expect.before_verdict });
  if (expect.before_counts) {
    check('before_counts', JSON.stringify(before.counts) === JSON.stringify(expect.before_counts),
      { actual: before.counts, expected: expect.before_counts });
  }
  check('before_approval_allowed', before.approval.allowed === expect.before_approval_allowed,
    { actual: before.approval.allowed });
  check('before_approval_decision', before.approval.decision === expect.before_approval_decision,
    { actual: before.approval.decision });

  const beforeRuleIds = ruleIdSet(before);
  for (const id of expect.before_rule_ids_include ?? []) {
    check(`before_rule_present:${id}`, beforeRuleIds.includes(id), { rule_ids: beforeRuleIds });
  }
  for (const id of expect.before_rule_ids_exclude ?? []) {
    check(`before_rule_absent:${id}`, !beforeRuleIds.includes(id), { rule_ids: beforeRuleIds });
  }
  if (expect.before_no_platform_notice_for) {
    for (const id of expect.before_no_platform_notice_for) {
      const flagged = before.findings.some((f) => f.rule_id === id && f.platform_notice);
      check(`before_no_platform_notice:${id}`, !flagged);
    }
  }
  if (expect.before_notice_rule_ids) {
    const withNotice = sortedUnique(before.findings.filter((f) => f.platform_notice).map((f) => f.rule_id));
    check('before_notice_rule_ids', JSON.stringify(withNotice) === JSON.stringify(sortedUnique(expect.before_notice_rule_ids)),
      { actual: withNotice, expected: sortedUnique(expect.before_notice_rule_ids) });
  }
  if (expect.platform_profile) {
    for (const [key, value] of Object.entries(expect.platform_profile)) {
      check(`platform_profile:${key}`, before.platform_profile[key] === value,
        { actual: before.platform_profile[key], expected: value });
    }
  }

  // applyApproval gate behaviour: a blocked report must throw, an allowed one must return.
  let gateBeforeThrew = false;
  try {
    assertApprovalAllowed(before);
  } catch (err) {
    gateBeforeThrew = err.code === 'COMPLIANCE_BLOCKED' && err.blocked_by.length === before.counts.block;
  }
  check('gate_before_behaviour', expect.before_approval_allowed ? !gateBeforeThrew : gateBeforeThrew);
  let gateAfterThrew = false;
  try {
    assertApprovalAllowed(after);
  } catch (err) {
    gateAfterThrew = err.code === 'COMPLIANCE_BLOCKED';
  }
  check('gate_after_behaviour', expect.after_approval_allowed ? !gateAfterThrew : gateAfterThrew);

  check('after_verdict', after.verdict === expect.after_verdict, { actual: after.verdict, expected: expect.after_verdict });
  check('after_passed', cycle.passed === expect.after_passed, { actual: cycle.passed });
  check('after_approval_allowed', after.approval.allowed === expect.after_approval_allowed,
    { actual: after.approval.allowed });
  check('after_approval_decision', after.approval.decision === expect.after_approval_decision,
    { actual: after.approval.decision });

  const afterRuleIds = ruleIdSet(after);
  for (const id of expect.after_rule_ids_include ?? []) {
    check(`after_rule_present:${id}`, afterRuleIds.includes(id), { rule_ids: afterRuleIds });
  }
  for (const id of expect.after_rule_ids_exclude ?? []) {
    check(`after_rule_absent:${id}`, !afterRuleIds.includes(id), { rule_ids: afterRuleIds });
  }
  if (expect.after_blocked_rule_ids) {
    const blocked = sortedUnique(after.findings.filter((f) => f.severity === 'BLOCK').map((f) => f.rule_id));
    check('after_blocked_rule_ids', JSON.stringify(blocked) === JSON.stringify(sortedUnique(expect.after_blocked_rule_ids)),
      { actual: blocked, expected: sortedUnique(expect.after_blocked_rule_ids) });
  }
  if (expect.exact_changes !== undefined) {
    check('exact_changes', cycle.changes.length === expect.exact_changes,
      { actual: cycle.changes.length, expected: expect.exact_changes });
  }
  if (expect.min_changes !== undefined) {
    check('min_changes', cycle.changes.length >= expect.min_changes,
      { actual: cycle.changes.length, expected: `>=${expect.min_changes}` });
  }
  if (expect.exact_rounds !== undefined) {
    check('exact_rounds', cycle.rounds === expect.exact_rounds, { actual: cycle.rounds });
  }
  if (expect.max_rounds !== undefined) {
    check('max_rounds', cycle.rounds <= expect.max_rounds, { actual: cycle.rounds, expected: `<=${expect.max_rounds}` });
  }
  if (expect.after_passed === true) {
    check('no_remaining_block_or_warn', cycle.remaining.length === 0, { remaining: cycle.remaining });
  }
  if (expect.after_passed === false) {
    check('remaining_not_empty', cycle.remaining.length > 0, { remaining: cycle.remaining.length });
  }
  // A finished cycle must leave zero WARN and zero BLOCK; an unfinished one must not claim PASS.
  check('verdict_consistent_with_counts', (after.verdict === 'PASS') === (after.counts.block === 0 && after.counts.warn === 0));

  return {
    id: spec.id,
    title: spec.title,
    elapsed_ms: elapsedMs,
    passed: checks.every((c) => c.ok),
    checks,
    failed_checks: checks.filter((c) => !c.ok).map((c) => c.name),
    before: {
      report_id: before.report_id,
      verdict: before.verdict,
      counts: before.counts,
      approval: before.approval,
      rule_ids: beforeRuleIds,
      findings: before.findings.map((f) => ({
        finding_id: f.finding_id, rule_id: f.rule_id, severity: f.severity, field: f.field,
        location: f.location, matched_text: f.matched_text, auto_rewritable: f.auto_rewritable,
      })),
      platform_profile: before.platform_profile,
    },
    after: {
      report_id: after.report_id,
      verdict: after.verdict,
      counts: after.counts,
      approval: after.approval,
      rule_ids: afterRuleIds,
      findings: after.findings.map((f) => ({
        finding_id: f.finding_id, rule_id: f.rule_id, severity: f.severity, field: f.field,
        location: f.location, matched_text: f.matched_text, auto_rewritable: f.auto_rewritable,
      })),
    },
    rounds: cycle.rounds,
    changes: cycle.changes,
    remaining: cycle.remaining,
    unresolved_rule_ids: cycle.unresolved_rule_ids,
    rewritten_input: cycle.rewritten_input,
    full_reports: { before, after },
  };
}

function buildSourceAudit(policy, policySha) {
  const rows = policy.rules.map((rule) => ({
    rule_id: rule.id,
    title: rule.title,
    category: rule.category,
    severity: rule.severity,
    platforms: rule.platforms,
    document: rule.source.document,
    issuer: rule.source.issuer,
    locator: rule.source.locator,
    official_url: rule.source.official_url,
    official_url_fetched: rule.source.official_url_fetched,
    fetched_at: rule.source.fetched_at,
    verification: rule.source.verification,
    verification_urls: rule.source.verification_urls ?? [],
    quote_kind: rule.source.quote_kind,
    platform_notice: rule.platform_notice
      ? {
          url: rule.platform_notice.url,
          fetched_at: rule.platform_notice.fetched_at,
          verification: rule.platform_notice.verification,
        }
      : null,
  }));
  const countBy = (key) => rows.reduce((acc, row) => {
    acc[row[key]] = (acc[row[key]] ?? 0) + 1;
    return acc;
  }, {});
  const issues = [];
  for (const row of rows) {
    if (!/^https:\/\//.test(row.official_url)) issues.push(`${row.rule_id}: official_url is not https`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.fetched_at)) issues.push(`${row.rule_id}: fetched_at not a date`);
    if (!['official_platform_page_fetched', 'secondary_excerpt_confirmed', 'official_notice_reference'].includes(row.verification)) {
      issues.push(`${row.rule_id}: unknown verification level`);
    }
    if (row.verification === 'secondary_excerpt_confirmed' && row.verification_urls.length === 0) {
      issues.push(`${row.rule_id}: secondary excerpt without verification_urls`);
    }
    if (row.verification === 'official_platform_page_fetched' && !row.verification_urls.includes(row.official_url)) {
      issues.push(`${row.rule_id}: fetched source missing from verification_urls`);
    }
  }
  return {
    schema: SOURCE_AUDIT_SCHEMA,
    generated_at: new Date().toISOString(),
    policy_id: policy.id,
    policy_version: policy.version,
    policy_sha256: policySha,
    counts: {
      rules: rows.length,
      by_severity: countBy('severity'),
      by_category: countBy('category'),
      by_verification: countBy('verification'),
      official_url_fetched_rules: rows.filter((r) => r.official_url_fetched === true).length,
      rules_with_platform_notice: rows.filter((r) => r.platform_notice).length,
    },
    platform_ai_label_verification: Object.entries(policy.platforms).map(([id, p]) => ({
      platform: id,
      label: p.label,
      group: p.group,
      procedure_verified: p.ai_label.procedure_verified,
      procedure: p.ai_label.procedure,
      notices: (p.notices ?? []).map((n) => ({ id: n.id, url: n.url, fetched_at: n.fetched_at, verification: n.verification })),
    })),
    issues,
    rows,
    notes: [
      'official_url 为发布机关官网入口或登记的具体页面；除 B 站官方治理公告外，本轮 staging 出口无法直连官方网站，法条原文页未直接抓取。',
      'verification=secondary_excerpt_confirmed 表示逐字引文来自已抓取的公开平台页面转载/引用，非官网原文页。',
      'verification=official_notice_reference 表示条号与要旨由已抓取的官方公告或公开摘录核对，法条措辞未逐字比对。',
      '每条规则均带 fetched_at；它表示本轮取证日期，不等于官方页面发布日期。',
    ],
  };
}

function buildRewriteDemo(caseResult) {
  return {
    schema: 'armywan.compliance-rewrite-demo.v1',
    case_id: caseResult.id,
    title: caseResult.title,
    note: '自动改写只做词面安全降级（删除绝对化/功效/治疗词、补状态位），不保证语义通顺；发布前仍需人工校对措辞。',
    before: {
      report_id: caseResult.before.report_id,
      verdict: caseResult.before.verdict,
      counts: caseResult.before.counts,
      approval: caseResult.before.approval,
    },
    after: {
      report_id: caseResult.after.report_id,
      verdict: caseResult.after.verdict,
      counts: caseResult.after.counts,
      approval: caseResult.after.approval,
    },
    rounds: caseResult.rounds,
    changes: caseResult.changes,
    rewritten_input: caseResult.rewritten_input,
  };
}

function rewriteMarkdown(caseResult) {
  const lines = [];
  lines.push('# RQ-307 演练：违规 → 安全改写 → 复检通过（自动生成）');
  lines.push('');
  lines.push(`- 用例：\`${caseResult.id}\` — ${caseResult.title}`);
  lines.push(`- 复检前：verdict=${caseResult.before.verdict}，counts=${JSON.stringify(caseResult.before.counts)}，审批=${caseResult.before.approval.decision}（allowed=${caseResult.before.approval.allowed}）`);
  lines.push(`- 复检后：verdict=${caseResult.after.verdict}，counts=${JSON.stringify(caseResult.after.counts)}，审批=${caseResult.after.approval.decision}（allowed=${caseResult.after.approval.allowed}）`);
  lines.push(`- 改写轮数：${caseResult.rounds}；变更条数：${caseResult.changes.length}`);
  lines.push(`- 说明：${caseResult.title}`);
  lines.push('');
  lines.push('> 自动改写只做词面安全降级，不代表文案可直接发布；语义通顺与事实依据需人工复核。');
  lines.push('');
  lines.push('## 改写前后（逐条）');
  lines.push('');
  lines.push('| # | 轮次 | 类型 | 规则 | 位置 | 改写前 | 改写后 |');
  lines.push('|---|------|------|------|------|--------|--------|');
  caseResult.changes.forEach((c, i) => {
    lines.push(`| ${i + 1} | ${c.round} | ${c.type} | ${c.rule_id} | ${c.location} | ${String(c.before).replace(/\|/g, '\\|')} | ${String(c.after).replace(/\|/g, '\\|')} |`);
  });
  lines.push('');
  lines.push('## 改写后最终文案（复检 PASS）');
  lines.push('');
  const content = caseResult.rewritten_input.content;
  lines.push(`- 标题：${content.title}`);
  lines.push(`- 封面文案：${content.cover_copy}`);
  lines.push(`- 字幕：${content.subtitles.map((s) => `「${s}」`).join(' ')}`);
  lines.push('- 口播脚本：');
  content.script.forEach((s, i) => lines.push(`  ${i + 1}. ${s}`));
  if (content.caption) lines.push(`- 平台文案：${content.caption}`);
  lines.push(`- AI 已声明：${caseResult.rewritten_input.state.ai_label_declared}；广告已标注：${caseResult.rewritten_input.state.ad_label_present}`);
  lines.push('');
  lines.push(`复检报告见 \`drill-result.json\` 中该用例的 \`full_reports.after\`，或 \`rewrite-demo.json\`。`);
  lines.push('');
  return lines.join('\n');
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(String(err.message));
    process.exit(2);
  }
  if (args.help) {
    console.log('usage: node tools/compliance-drill.mjs [--out <dir>]');
    return;
  }

  const startedAt = new Date().toISOString();
  const wallStart = performance.now();
  const policy = loadPolicy();
  const policySha = policyFingerprint(policy);
  const suite = JSON.parse(readFileSync(CASES_PATH, 'utf8'));
  const cases = suite.cases;
  if (!Array.isArray(cases) || cases.length < 1) throw new Error('no drill cases found');

  const results = cases.map((spec) => checkCase(spec, policy));
  const sourceAudit = buildSourceAudit(policy, policySha);
  const sourceAuditOk = sourceAudit.issues.length === 0;
  const closedLoop = results.find((r) => r.id === 'closed-loop-rewrite');

  const totalCaseMs = round2(results.reduce((sum, r) => sum + r.elapsed_ms, 0));
  const wallMs = round2(performance.now() - wallStart);
  const finishedAt = new Date().toISOString();

  const failedCases = results.filter((r) => !r.passed).map((r) => r.id);
  const allPassed = failedCases.length === 0 && sourceAuditOk;

  const summary = {
    total_cases: results.length,
    passed_cases: results.length - failedCases.length,
    failed_cases: failedCases,
    checks_total: results.reduce((sum, r) => sum + r.checks.length, 0),
    checks_passed: results.reduce((sum, r) => sum + r.checks.filter((c) => c.ok).length, 0),
    source_audit_ok: sourceAuditOk,
    closed_loop_passed: Boolean(closedLoop && closedLoop.before.verdict === 'BLOCK' && closedLoop.after.verdict === 'PASS' && closedLoop.passed),
  };

  const result = {
    schema: SCHEMA,
    rq: 'RQ-307',
    title: '发布合规预检演练（本地 staging，确定性规则引擎）',
    generated_at: new Date().toISOString(),
    environment: 'staging-local-deterministic',
    command: 'node tools/compliance-drill.mjs',
    node: process.version,
    policy: {
      id: policy.id,
      version: policy.version,
      reviewed_at: policy.reviewed_at,
      sha256: policySha,
      rules_total: policy.rules.length,
      platforms_total: Object.keys(policy.platforms).length,
      path: 'policies/compliance-rules.yaml',
    },
    all_passed: allPassed,
    summary,
    timing: {
      started_at: startedAt,
      finished_at: finishedAt,
      elapsed_ms: wallMs,
      cases_total_ms: totalCaseMs,
      per_case_ms: results.map((r) => ({ case_id: r.id, elapsed_ms: r.elapsed_ms })),
    },
    source_audit_ok: sourceAuditOk,
    source_audit_file: 'source-audit.json',
    source_audit_summary: sourceAudit.counts,
    cases: results,
    limitations: [
      '全部用例为 staging 本地确定性文本，不含真实品牌/商品/账号，未调用任何外部接口、未发布。',
      '规则匹配是词面/状态检查，不替代平台审核、法务意见或商标/版权/肖像权核查；未命中不等于绝对合规。',
      '自动改写只做安全降级，语义是否通顺、事实是否可举证仍需人工复核。',
      '官方来源核验级别见 source-audit.json：除 B 站官方治理公告（已抓取）外，官方网站原文页本轮未直接抓取；未核验的平台 AI 声明入口保持 procedure=null。',
      '不检查图片/视频画面内文字（OCR）、音频口播、评论与私信。',
    ],
  };

  mkdirSync(args.out, { recursive: true });
  const write = (name, obj) => writeFileSync(join(args.out, name), `${JSON.stringify(obj, null, 2)}\n`, 'utf8');

  write('drill-result.json', result);
  write('source-audit.json', sourceAudit);
  write('rewrite-demo.json', buildRewriteDemo(closedLoop));
  writeFileSync(join(args.out, 'rewritten-copy.md'), rewriteMarkdown(closedLoop), 'utf8');
  write('timing.json', {
    schema: TIMING_SCHEMA,
    rq: 'RQ-307',
    measured_at: new Date().toISOString(),
    command: 'node tools/compliance-drill.mjs',
    node: process.version,
    started_at: startedAt,
    finished_at: finishedAt,
    elapsed_ms: wallMs,
    cases_elapsed_ms: totalCaseMs,
    cases_count: results.length,
    per_case_ms: results.map((r) => ({ case_id: r.id, elapsed_ms: r.elapsed_ms })),
    note: 'elapsed_ms 为 performance.now() 实测墙钟时间（含规则加载、演练、落盘前计算；不含进程启动）。',
  });

  const lines = [];
  lines.push('RQ-307 compliance drill');
  lines.push(`policy: ${policy.id} v${policy.version} sha256:${policySha.slice(0, 16)}… rules=${policy.rules.length} platforms=${Object.keys(policy.platforms).length}`);
  lines.push(`cases: ${results.length}, passed=${summary.passed_cases}, failed=${failedCases.length}; checks: ${summary.checks_passed}/${summary.checks_total}`);
  for (const r of results) {
    lines.push(`- ${r.passed ? 'PASS' : 'FAIL'} ${r.id}: ${r.before.verdict}(${r.before.counts.block}B/${r.before.counts.warn}W/${r.before.counts.info}I) -> ${r.after.verdict}(${r.after.counts.block}B/${r.after.counts.warn}W/${r.after.counts.info}I) rounds=${r.rounds} changes=${r.changes.length} checks=${r.checks.filter((c) => c.ok).length}/${r.checks.length} ${r.elapsed_ms}ms`);
  }
  lines.push(`source audit: ${sourceAuditOk ? 'ok' : 'FAILED'} (${sourceAudit.issues.length} issues); verification=${JSON.stringify(sourceAudit.counts.by_verification)}; official_url_fetched=${sourceAudit.counts.official_url_fetched_rules}`);
  lines.push(`closed loop (BLOCK -> rewrite -> PASS): ${summary.closed_loop_passed ? 'yes' : 'NO'}`);
  lines.push(`elapsed_ms=${wallMs} (cases total ${totalCaseMs}ms); evidence written to ${relative(ROOT, args.out) || '.'}`);
  lines.push(`RESULT: ${allPassed ? 'PASS' : 'FAIL'}`);
  const log = `${lines.join('\n')}\n`;
  writeFileSync(join(args.out, 'drill.log'), log, 'utf8');
  console.log(log.trimEnd());

  if (!allPassed) {
    for (const r of results) {
      for (const c of r.checks.filter((x) => !x.ok)) console.error(`FAILED ${r.id} :: ${c.name} :: ${JSON.stringify(c.detail ?? null)}`);
    }
    process.exitCode = 1;
  }
}

try {
  main();
} catch (err) {
  console.error(err?.stack ?? String(err));
  process.exitCode = 1;
}
