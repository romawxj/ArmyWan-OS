// RQ-307 compliance preflight — unit + schema + CLI tests.
// Run: node --test tests/compliance.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import {
  ComplianceBlockedError,
  ComplianceInputError,
  applySafeRewrites,
  assertApprovalAllowed,
  evaluateApprovalGate,
  loadPolicy,
  normalizeInput,
  policyFingerprint,
  rewriteAndRecheck,
  runPreflight,
  validatePolicy,
  validateReportSchema,
  validateRulesPolicySchema,
} from '../packages/compliance/index.mjs';
import { canonicalJson } from '../packages/domain/index.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const NOW = '2027-01-01T00:00:00.000Z';
const policy = loadPolicy();
const cases = Object.fromEntries(
  JSON.parse(readFileSync(join(ROOT, 'skills/armywan-content-preflight/references/compliance-drill-cases.json'), 'utf8'))
    .cases.map((c) => [c.id, c]),
);

const CLEAN_CONTENT = {
  title: '周末手账分享：把日常记下来',
  script: ['这期记录我做手账的日常流程。', '先整理素材，再写下一周的小计划。', '仅供个人记录与分享。'],
  subtitles: ['周末手账记录', '整理素材', '写下一周的小计划'],
  cover_copy: '周末手账分享',
};
const CLEAN_STATE = { ai_generated: false, ai_label_declared: false, commercial: false, ad_label_present: false };
const PLATFORMS = ['bilibili', 'douyin', 'xiaohongshu', 'wechat_official_account', 'youtube', 'tiktok', 'instagram'];

function cleanInput(platform = 'douyin', state = {}) {
  return {
    platform,
    content: { ...CLEAN_CONTENT, script: [...CLEAN_CONTENT.script], subtitles: [...CLEAN_CONTENT.subtitles] },
    state: { ...CLEAN_STATE, ...state },
  };
}

function preflight(input) {
  return runPreflight(input, { policy, now: NOW });
}

function ruleIds(report) {
  return [...new Set(report.findings.map((f) => f.rule_id))].sort();
}

// Matched positives for every rule in the policy (text + state).
const POSITIVE_CASES = [
  { rule: 'PROHIBITED-ILLEGAL-TRADE', platform: 'douyin', where: 'script', text: '提供兼职刷单渠道' },
  { rule: 'MISLEADING-TITLE-HYPE', platform: 'douyin', where: 'title', text: '震惊！这个手账方法' },
  { rule: 'AD-ABSOLUTE-TERMS', platform: 'douyin', where: 'title', text: '全网第一的手账本' },
  { rule: 'AD-DISEASE-TREATMENT', platform: 'xiaohongshu', where: 'script', text: '这款产品可以治疗失眠' },
  { rule: 'AD-UNVERIFIED-EFFICACY', platform: 'douyin', where: 'script', text: '这款枕头能改善睡眠' },
  { rule: 'AD-INVESTMENT-GUARANTEE', platform: 'youtube', where: 'script', text: '这个项目稳赚不赔' },
  { rule: 'AI-LABEL-TAMPER', platform: 'youtube', where: 'script', text: '发布前记得去掉 AI 水印，这样看起来更真实。', state: { ai_generated: true, ai_label_declared: true } },
  { rule: 'BILI-AI-DECLARE', platform: 'bilibili', state: { ai_generated: true } },
  { rule: 'AI-LABEL-REQUIRED', platform: 'douyin', state: { ai_generated: true } },
  { rule: 'AI-LABEL-PRESENT', platform: 'douyin', state: { ai_generated: true, ai_label_declared: true } },
  { rule: 'AD-IDENTIFIABILITY', platform: 'wechat_official_account', state: { commercial: true } },
  { rule: 'AD-LABEL-PRESENT', platform: 'wechat_official_account', state: { commercial: true, ad_label_present: true } },
];

test('policy: loads through the JSON schema + semantic validator (12 rules, 7 platforms, stable fingerprint)', () => {
  assert.equal(policy.id, 'armywan-compliance-rules-v1');
  assert.equal(policy.version, 1);
  assert.equal(policy.rules.length, 12);
  assert.equal(Object.keys(policy.platforms).length, 7);
  assert.deepEqual(validateRulesPolicySchema(policy), { valid: true, errors: [] });
  assert.deepEqual(validatePolicy(policy), { valid: true, errors: [] });
  assert.match(policyFingerprint(policy), /^[0-9a-f]{64}$/);
  assert.equal(policyFingerprint(policy), policyFingerprint(loadPolicy()));
  assert.deepEqual([...new Set(policy.rules.map((r) => r.category))].sort(), ['ad_law', 'ai_labeling', 'misleading_title', 'prohibited_words']);
  assert.deepEqual([...new Set(policy.rules.map((r) => r.severity))].sort(), ['BLOCK', 'INFO', 'WARN']);
  for (const platform of PLATFORMS) assert.ok(policy.platforms[platform], `platform ${platform} present`);
});

test('policy: every rule carries an official source URL, fetch date and truthful verification level', () => {
  const byVerification = {};
  for (const rule of policy.rules) {
    const s = rule.source;
    assert.match(s.official_url, /^https:\/\//, `${rule.id} official_url`);
    assert.match(s.fetched_at, /^\d{4}-\d{2}-\d{2}$/, `${rule.id} fetched_at`);
    assert.ok(s.document && s.locator && s.issuer, `${rule.id} source labels`);
    assert.ok(['official_platform_page_fetched', 'secondary_excerpt_confirmed', 'official_notice_reference'].includes(s.verification));
    byVerification[s.verification] = (byVerification[s.verification] ?? 0) + 1;
    // Honesty: no rule claims the official statute page itself was fetched this round.
    if (s.verification !== 'official_platform_page_fetched') assert.equal(s.official_url_fetched, false, `${rule.id} must not claim official_url_fetched`);
    // A secondary excerpt needs at least one URL that was actually fetched.
    if (s.verification === 'secondary_excerpt_confirmed') assert.ok(s.verification_urls.length > 0);
    if (s.verification === 'official_notice_reference') assert.ok(s.verification_urls.length > 0);
  }
  assert.deepEqual(byVerification, { secondary_excerpt_confirmed: 9, official_notice_reference: 3 });
  assert.equal(policy.rules.filter((r) => r.source.official_url_fetched === true).length, 0);
  // Only Bilibili's platform procedure was verified from a fetched official notice.
  const verified = Object.entries(policy.platforms).filter(([, p]) => p.ai_label.procedure_verified);
  assert.deepEqual(verified.map(([id]) => id), ['bilibili']);
  assert.ok(policy.platforms.bilibili.ai_label.procedure && policy.platforms.bilibili.notices.length >= 1);
  assert.ok(policy.platforms.bilibili.notices.some((n) => n.verification === 'official_platform_page_fetched'));
  for (const [id, p] of Object.entries(policy.platforms)) {
    if (id !== 'bilibili') {
      assert.equal(p.ai_label.procedure_verified, false);
      assert.equal(p.ai_label.procedure, null);
      assert.equal((p.notices ?? []).length, 0);
    }
  }
  const withNotice = policy.rules.filter((r) => r.platform_notice).map((r) => r.id);
  assert.deepEqual(withNotice, ['BILI-AI-DECLARE']);
});

test('policy: validator rejects tampered rules (severity, duplicate id, false fetch claim, unverified procedure)', () => {
  const casesToBreak = [
    ['bad severity', (p) => { p.rules[0].severity = 'CRITICAL'; }],
    ['duplicate id', (p) => { p.rules[1].id = p.rules[0].id; }],
    ['missing source url', (p) => { delete p.rules[0].source.official_url; }],
    ['unfetched official page claims fetched', (p) => { p.rules[0].source.official_url_fetched = true; }],
    ['unverified platform procedure', (p) => { p.platforms.douyin.ai_label.procedure_verified = true; }],
    ['notice on unverified platform', (p) => { p.rules.find((r) => r.id === 'AI-LABEL-REQUIRED').platform_notice = true; }],
    ['empty check pattern', (p) => { p.rules[0].check.pattern = ''; }],
    ['state rule with safe rewrite', (p) => { p.rules.find((r) => r.id === 'AD-IDENTIFIABILITY').safe_rewrites = [{ pattern: 'x', replacement: 'y' }]; }],
  ];
  for (const [label, mutate] of casesToBreak) {
    const broken = structuredClone(policy);
    mutate(broken);
    const result = validatePolicy(broken);
    assert.equal(result.valid, false, `expected invalid policy for: ${label}`);
    assert.ok(result.errors.length > 0, `${label} should report errors`);
  }
});

test('matching: each rule triggers on its positive example with severity, field and source metadata', () => {
  for (const spec of POSITIVE_CASES) {
    const input = cleanInput(spec.platform, spec.state ?? {});
    if (spec.where === 'title') input.content.title = spec.text;
    else if (spec.where === 'script') input.content.script.push(spec.text);
    else if (spec.where === 'subtitles') input.content.subtitles.push(spec.text);
    else if (spec.where === 'cover_copy') input.content.cover_copy = spec.text;
    else if (spec.where === 'caption') input.content.caption = spec.text;
    const report = preflight(input);
    const finding = report.findings.find((f) => f.rule_id === spec.rule);
    assert.ok(finding, `${spec.rule} should fire on: ${spec.text ?? JSON.stringify(spec.state)}; got ${ruleIds(report).join(',')}`);
    const rule = policy.rules.find((r) => r.id === spec.rule);
    assert.equal(finding.severity, rule.severity);
    assert.equal(finding.category, rule.category);
    assert.equal(finding.platform, spec.platform);
    assert.ok(['title', 'script', 'subtitles', 'cover_copy', 'caption', 'state'].includes(finding.field));
    if (spec.where) assert.equal(finding.field, spec.where);
    assert.match(finding.finding_id, /^F-\d{2,3}$/);
    assert.match(finding.source.official_url, /^https:\/\//);
    assert.match(finding.source.fetched_at, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(finding.message && finding.remediation);
    assert.equal(typeof finding.auto_rewritable, 'boolean');
    // Whole report stays schema-valid.
    assert.equal(validateReportSchema(report).valid, true);
  }
});

test('matching: clean control copy yields zero findings on all 7 platforms (PASS, approval allowed)', () => {
  for (const platform of PLATFORMS) {
    const report = preflight(cleanInput(platform));
    assert.deepEqual(report.counts, { block: 0, warn: 0, info: 0, total: 0 }, `${platform} should be clean`);
    assert.equal(report.verdict, 'PASS');
    assert.equal(report.approval.allowed, true);
    assert.equal(report.approval.decision, 'APPROVED');
    assert.deepEqual(report.findings, []);
    assert.ok(report.rules_evaluated >= 11);
    assert.equal(validateReportSchema(report).valid, true);
  }
});

test('matching: benign lookalike wording does not trigger (negative controls)', () => {
  const benign = {
    platform: 'xiaohongshu',
    content: {
      title: '第一次做手账：记录一下最近的睡眠情况和日常安排',
      script: [
        '这是我第一次尝试做手账，记录最近的睡眠情况和个人安排。',
        '网上说这类本子能帮助放松，不过我只是记录自己的日常。',
      ],
      subtitles: ['第一次做手账', '记录最近的睡眠情况', '个人日常安排'],
      cover_copy: '手账新手记录',
      caption: '只是个人记录与日常分享。',
    },
    state: { ...CLEAN_STATE },
  };
  for (const platform of PLATFORMS) {
    const report = preflight({ ...benign, platform });
    assert.deepEqual(ruleIds(report), [], `${platform} benign copy must not trigger: ${ruleIds(report).join(',')}`);
    assert.equal(report.verdict, 'PASS');
  }
  // Organic (non-commercial) sharing never hits the ad-disclosure rules.
  const organic = preflight(cleanInput('wechat_official_account', { commercial: false, ad_label_present: false }));
  assert.deepEqual(ruleIds(organic), []);
});

test('state rules: AI undeclared blocks six platforms with their own rule; Bilibili uses the verified notice rule', () => {
  const undeclared = (platform) => preflight(cleanInput(platform, { ai_generated: true, ai_label_declared: false }));
  for (const platform of PLATFORMS.filter((p) => p !== 'bilibili')) {
    const report = undeclared(platform);
    assert.deepEqual(ruleIds(report), ['AI-LABEL-REQUIRED'], platform);
    assert.equal(report.verdict, 'BLOCK');
    assert.equal(report.approval.allowed, false);
    const f = report.findings[0];
    assert.equal(f.field, 'state');
    assert.equal(f.location, 'state.ai_label_declared');
    assert.equal(f.platform_notice, undefined, 'no unverified platform procedure may be attached');
    assert.equal(report.platform_profile.ai_label_procedure_verified, false);
    assert.equal(report.platform_profile.ai_label_procedure, null);
  }
  const bili = undeclared('bilibili');
  assert.deepEqual(ruleIds(bili), ['BILI-AI-DECLARE']);
  assert.equal(bili.verdict, 'BLOCK');
  const f = bili.findings[0];
  assert.equal(f.platform_notice.url, policy.platforms.bilibili.notices[0].url);
  assert.equal(f.platform_notice.verification, 'official_platform_page_fetched');
  assert.equal(bili.platform_profile.ai_label_procedure_verified, true);
  assert.match(bili.platform_profile.ai_label_procedure, /创作声明/);
  assert.equal(bili.approval.allowed, false);
  // A declared AI draft is allowed and reported as INFO only.
  const declared = preflight(cleanInput('bilibili', { ai_generated: true, ai_label_declared: true }));
  assert.deepEqual(ruleIds(declared), ['AI-LABEL-PRESENT']);
  assert.equal(declared.verdict, 'PASS');
  assert.equal(declared.approval.allowed, true);
  // Declared state is irrelevant when the content is not AI-generated.
  assert.deepEqual(ruleIds(preflight(cleanInput('douyin', { ai_generated: false, ai_label_declared: true }))), []);
});

test('approval gate: BLOCK closes approval, WARN/INFO stay allowed; assertApprovalAllowed throws with blocked_by', () => {
  const blockedReport = preflight(cases['closed-loop-rewrite'].input);
  assert.equal(blockedReport.verdict, 'BLOCK');
  assert.equal(blockedReport.approval.allowed, false);
  assert.equal(blockedReport.approval.decision, 'BLOCKED');
  assert.deepEqual(blockedReport.approval, evaluateApprovalGate(blockedReport));
  // blocked_by references the blocking finding ids, in report order.
  assert.deepEqual(blockedReport.approval.blocked_by, blockedReport.findings.filter((f) => f.severity === 'BLOCK').map((f) => f.finding_id));
  assert.equal(blockedReport.approval.blocked_by.length, blockedReport.counts.block);
  let thrown;
  try {
    assertApprovalAllowed(blockedReport);
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown instanceof ComplianceBlockedError);
  assert.equal(thrown.code, 'COMPLIANCE_BLOCKED');
  assert.deepEqual(thrown.blocked_by, blockedReport.approval.blocked_by);
  assert.equal(thrown.details.report_id, blockedReport.report_id);
  assert.deepEqual([...thrown.details.rule_ids].sort(), [...new Set(blockedReport.findings.filter((f) => f.severity === 'BLOCK').map((f) => f.rule_id))].sort());

  const warnReport = preflight(cases['warn-only-rewrite'].input);
  assert.equal(warnReport.verdict, 'WARN');
  assert.equal(warnReport.approval.allowed, true);
  assert.equal(warnReport.approval.decision, 'APPROVED_WITH_WARNINGS');
  assert.equal(assertApprovalAllowed(warnReport).allowed, true);

  const infoReport = preflight(cases['ai-declared-info-only'].input);
  assert.equal(infoReport.verdict, 'PASS');
  assert.equal(infoReport.counts.info, 1);
  assert.equal(infoReport.approval.allowed, true);
  assert.equal(infoReport.approval.decision, 'APPROVED');
  assert.equal(assertApprovalAllowed(infoReport).allowed, true);

  // A hard block that cannot be auto-rewritten still throws after a rewrite pass.
  const hard = rewriteAndRecheck(cases['hard-block-unrewritable'].input, { policy, now: NOW });
  assert.equal(hard.after.verdict, 'BLOCK');
  assert.throws(() => assertApprovalAllowed(hard.after), (err) => err.code === 'COMPLIANCE_BLOCKED');
});

test('rewrite -> recheck: closed-loop BLOCK draft becomes PASS, approval opens, loop is deterministic', () => {
  const spec = cases['closed-loop-rewrite'];
  const first = rewriteAndRecheck(spec.input, { policy, now: NOW });
  const second = rewriteAndRecheck(spec.input, { policy, now: NOW });
  assert.deepEqual(first, second, 'rewrite/recheck must be deterministic for the same input and policy');
  assert.equal(first.before.verdict, 'BLOCK');
  assert.equal(first.before.approval.allowed, false);
  assert.equal(first.after.verdict, 'PASS');
  assert.deepEqual(first.after.counts, { block: 0, warn: 0, info: 2, total: 2 });
  assert.deepEqual(ruleIds(first.after).sort(), ['AD-LABEL-PRESENT', 'AI-LABEL-PRESENT']);
  assert.equal(first.after.approval.allowed, true);
  assert.equal(first.after.approval.decision, 'APPROVED');
  assert.equal(first.passed, true);
  assert.equal(first.rounds, 1);
  assert.equal(first.changes.length, 16);
  assert.ok(first.changes.every((c) => c.round === 1 && c.rule_id && c.field && c.location));
  assert.deepEqual(first.remaining, []);
  assert.deepEqual(first.unresolved_rule_ids, []);
  assert.equal(first.rewritten_input.state.ai_label_declared, true);
  assert.equal(first.rewritten_input.state.ad_label_present, true);
  assert.notEqual(first.rewritten_input.content.title, spec.input.content.title);
  assert.notEqual(JSON.stringify(first.rewritten_input.content), JSON.stringify(spec.input.content));
  // Re-running plain preflight on the rewritten draft equals the recheck report.
  const plain = preflight(first.rewritten_input);
  assert.equal(plain.content_hash, first.after.content_hash);
  assert.equal(plain.verdict, 'PASS');
  assert.deepEqual(plain.findings, first.after.findings);
  assert.notEqual(first.before.content_hash, first.after.content_hash);
  // Nothing in the report claims external publishing happened.
  assert.equal(first.after.staging_only, true);
});

test('rewrite: unfixable hard blocks and AI-label tampering stay BLOCKed; no false PASS', () => {
  const hard = rewriteAndRecheck(cases['hard-block-unrewritable'].input, { policy, now: NOW });
  assert.equal(hard.before.verdict, 'BLOCK');
  assert.equal(hard.before.counts.block, 10);
  assert.equal(hard.after.verdict, 'BLOCK');
  assert.equal(hard.after.counts.block, 9);
  assert.equal(hard.passed, false);
  assert.equal(hard.after.approval.allowed, false);
  assert.deepEqual(hard.unresolved_rule_ids.sort(), ['AD-INVESTMENT-GUARANTEE', 'PROHIBITED-ILLEGAL-TRADE']);
  assert.deepEqual(ruleIds(hard.after).sort(), ['AD-INVESTMENT-GUARANTEE', 'PROHIBITED-ILLEGAL-TRADE']);
  assert.ok(hard.remaining.every((r) => r.severity === 'BLOCK'));
  assert.equal(hard.changes.length, 1);
  assert.equal(hard.changes[0].rule_id, 'AD-ABSOLUTE-TERMS');
  assert.equal(hard.rounds, 1);

  const tamper = rewriteAndRecheck(cases['tamper-instruction'].input, { policy, now: NOW });
  assert.equal(tamper.before.verdict, 'BLOCK');
  assert.equal(tamper.after.verdict, 'BLOCK');
  assert.equal(tamper.rounds, 0);
  assert.equal(tamper.changes.length, 0);
  assert.deepEqual(tamper.unresolved_rule_ids, ['AI-LABEL-TAMPER']);
  assert.deepEqual(tamper.remaining.map((r) => r.rule_id), ['AI-LABEL-TAMPER']);
  assert.equal(tamper.after.approval.allowed, false);
  assert.equal(tamper.passed, false);
});

test('rewrite: WARN-only hype and missing ad disclosure are fixed and reopen approval', () => {
  const warn = rewriteAndRecheck(cases['warn-only-rewrite'].input, { policy, now: NOW });
  assert.equal(warn.before.verdict, 'WARN');
  assert.equal(warn.before.approval.allowed, true);
  assert.equal(warn.after.verdict, 'PASS');
  assert.equal(warn.after.approval.allowed, true);
  assert.equal(warn.passed, true);
  assert.equal(warn.changes.length, 2);
  assert.ok(warn.changes.every((c) => c.type === 'text' && c.rule_id === 'MISLEADING-TITLE-HYPE'));
  assert.equal(warn.rounds, 1);

  const commercial = rewriteAndRecheck(cases['commercial-ad-disclosure'].input, { policy, now: NOW });
  assert.equal(commercial.before.verdict, 'WARN');
  assert.deepEqual(ruleIds(commercial.before), ['AD-IDENTIFIABILITY']);
  assert.equal(commercial.before.approval.allowed, true);
  assert.equal(commercial.after.verdict, 'PASS');
  assert.deepEqual(ruleIds(commercial.after), ['AD-LABEL-PRESENT']);
  assert.equal(commercial.after.approval.allowed, true);
  assert.equal(commercial.changes.length, 1);
  assert.equal(commercial.changes[0].type, 'state');
  assert.equal(commercial.changes[0].field, 'ad_label_present');
  assert.equal(commercial.rewritten_input.state.ad_label_present, true);
  // The commercial/declared state used for the after-report is what preflight sees.
  assert.equal(preflight(commercial.rewritten_input).verdict, 'PASS');

  // Low-level helper only applies rewrites for the given report's findings.
  const report = preflight(cases['closed-loop-rewrite'].input);
  const applied = applySafeRewrites(cases['closed-loop-rewrite'].input, report, { policy });
  assert.ok(Array.isArray(applied.changes) && applied.changes.length > 0);
  assert.equal(applied.input.state.ai_label_declared, true);
});

test('input validation: rejects malformed drafts with structured issues; normalizes optional fields', () => {
  const base = cleanInput('douyin');
  const mutated = [
    ['unsupported platform', { ...base, platform: 'myspace' }],
    ['missing content', { platform: 'douyin' }],
    ['unknown top-level key', { ...base, published: true }],
    ['unknown state key', { ...base, state: { ...base.state, ai_declared: true } }],
    ['empty script', { ...base, content: { ...base.content, script: [] } }],
    ['empty subtitles', { ...base, content: { ...base.content, subtitles: [] } }],
    ['non-string script line', { ...base, content: { ...base.content, script: ['ok', 42] } }],
    ['missing title', { platform: 'douyin', content: { ...base.content, title: undefined } }],
    ['unknown content key', { ...base, content: { ...base.content, hashtags: ['x'] } }],
  ];
  for (const [label, raw] of mutated) {
    assert.throws(() => preflight(raw), (err) => {
      assert.ok(err instanceof ComplianceInputError, `${label}: wrong error type`);
      assert.equal(err.code, 'COMPLIANCE_INPUT_INVALID');
      assert.ok(Array.isArray(err.issues) && err.issues.length > 0, `${label}: issues`);
      return true;
    }, label);
  }
  // Minimal valid draft: state optional (defaults false), caption optional (defaults '').
  const minimal = normalizeInput({ platform: 'douyin', content: { title: '标题', script: ['一句'], subtitles: ['一句'], cover_copy: '封面' } }, policy);
  assert.deepEqual(minimal.state, CLEAN_STATE);
  assert.equal(minimal.content.caption, '');
  // runPreflight never mutates the caller's object.
  const original = cleanInput('douyin');
  const snapshot = JSON.stringify(original);
  preflight(original);
  assert.equal(JSON.stringify(original), snapshot);
});

test('report schema: validates real reports and rejects tampered verdict/count/gate combinations', () => {
  const report = preflight(cases['closed-loop-rewrite'].input);
  assert.equal(validateReportSchema(report).valid, true);

  const badVerdict = structuredClone(report);
  badVerdict.verdict = 'PASS';
  assert.equal(validateReportSchema(badVerdict).valid, false, 'BLOCK report claiming PASS must be rejected');

  const badCounts = structuredClone(report);
  badCounts.counts.block = 0;
  badCounts.counts.total = 0;
  assert.equal(validateReportSchema(badCounts).valid, false, 'BLOCK report with zero blocks must be rejected');

  const badGate = structuredClone(report);
  badGate.approval.allowed = true;
  badGate.approval.decision = 'APPROVED';
  assert.equal(validateReportSchema(badGate).valid, false, 'BLOCK report with an open gate must be rejected');

  const extraField = structuredClone(report);
  extraField.published = true;
  assert.equal(validateReportSchema(extraField).valid, false);

  const goodWarn = preflight(cases['warn-only-rewrite'].input);
  assert.equal(validateReportSchema(goodWarn).valid, true);
  const warnAsPass = structuredClone(goodWarn);
  warnAsPass.verdict = 'PASS';
  assert.equal(validateReportSchema(warnAsPass).valid, false, 'WARN report claiming PASS must be rejected');
});

test('content hash + report id: canonical JSON over platform/content/state, independent of key order and timestamp', () => {
  const input = cases['closed-loop-rewrite'].input;
  const report = preflight(input);
  const normalized = normalizeInput(input, policy);
  const expectedHash = createHash('sha256').update(canonicalJson(normalized)).digest('hex');
  assert.equal(report.content_hash, expectedHash);
  assert.equal(report.report_id, `cmp-${expectedHash.slice(0, 12)}`);
  assert.equal(report.evaluated_at, NOW);

  const reordered = {
    state: input.state,
    content: { caption: input.content.caption ?? '', cover_copy: input.content.cover_copy, subtitles: input.content.subtitles, script: input.content.script, title: input.content.title },
    platform: input.platform,
  };
  assert.equal(preflight(reordered).content_hash, report.content_hash);
  assert.equal(preflight(reordered).report_id, report.report_id);

  const otherPlatform = preflight({ ...input, platform: 'youtube' });
  assert.notEqual(otherPlatform.content_hash, report.content_hash);

  const otherState = preflight({ ...input, state: { ...input.state, ad_label_present: true } });
  assert.notEqual(otherState.content_hash, report.content_hash);

  const laterNow = runPreflight(input, { policy, now: '2027-02-02T00:00:00.000Z' });
  assert.equal(laterNow.content_hash, report.content_hash);
  assert.equal(laterNow.report_id, report.report_id);
  assert.notEqual(laterNow.evaluated_at, report.evaluated_at);
});

test('evidence: saved RQ-307 drill result matches the current policy and reports all checks passing', () => {
  const result = JSON.parse(readFileSync(join(ROOT, 'evidence/v3/rq-307/drill-result.json'), 'utf8'));
  const audit = JSON.parse(readFileSync(join(ROOT, 'evidence/v3/rq-307/source-audit.json'), 'utf8'));
  assert.equal(result.schema, 'armywan.compliance-drill-result.v1');
  assert.equal(result.rq, 'RQ-307');
  assert.equal(result.all_passed, true);
  assert.equal(result.policy.sha256, policyFingerprint(policy), 'rerun node tools/compliance-drill.mjs after policy changes');
  assert.equal(result.summary.total_cases, 8);
  assert.equal(result.summary.passed_cases, 8);
  assert.equal(result.summary.checks_total, result.summary.checks_passed);
  assert.equal(result.summary.closed_loop_passed, true);
  assert.equal(result.cases.length, 8);
  for (const c of result.cases) {
    assert.equal(c.passed, true, `${c.id} passed in saved evidence`);
    assert.ok(c.before && c.after && Array.isArray(c.checks) && c.checks.every((x) => x.ok));
    assert.equal(c.after.verdict, c.full_reports.after.verdict);
  }
  const closed = result.cases.find((c) => c.id === 'closed-loop-rewrite');
  assert.equal(closed.before.verdict, 'BLOCK');
  assert.equal(closed.after.verdict, 'PASS');
  assert.equal(audit.issues.length, 0);
  assert.equal(audit.policy_sha256, policyFingerprint(policy));
  assert.equal(audit.counts.rules, 12);
  assert.equal(audit.counts.official_url_fetched_rules, 0);
});

test('cli: compliance-preflight.mjs exits 0 allowed / 1 BLOCK / 2 bad input and --rewrite reaches PASS', () => {
  const cli = join(ROOT, 'skills/armywan-content-preflight/scripts/compliance-preflight.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'armywan-compliance-cli-'));
  try {
    const cleanPath = join(dir, 'clean.json');
    const blockPath = join(dir, 'block.json');
    const badPath = join(dir, 'bad.json');
    const brokenPath = join(dir, 'broken.json');
    writeFileSync(cleanPath, JSON.stringify(cleanInput('douyin')), 'utf8');
    writeFileSync(blockPath, JSON.stringify(cases['closed-loop-rewrite'].input), 'utf8');
    writeFileSync(badPath, JSON.stringify({ platform: 'douyin' }), 'utf8');
    writeFileSync(brokenPath, '{not json', 'utf8');

    let r = spawnSync(process.execPath, [cli, '--input', cleanPath, '--now', NOW], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    let out = JSON.parse(r.stdout);
    assert.equal(out.verdict, 'PASS');
    assert.equal(out.approval.allowed, true);
    assert.equal(out.evaluated_at, NOW);
    assert.match(r.stderr, /approval=APPROVED/);

    r = spawnSync(process.execPath, [cli, '--input', blockPath, '--now', NOW], { encoding: 'utf8' });
    assert.equal(r.status, 1, r.stderr);
    out = JSON.parse(r.stdout);
    assert.equal(out.verdict, 'BLOCK');
    assert.equal(out.approval.allowed, false);
    assert.match(r.stderr, /approval=BLOCKED/);

    r = spawnSync(process.execPath, [cli, '--input', blockPath, '--rewrite', '--now', NOW], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    out = JSON.parse(r.stdout);
    assert.equal(out.after.verdict, 'PASS');
    assert.equal(out.before.verdict, 'BLOCK');
    assert.equal(out.passed, true);

    r = spawnSync(process.execPath, [cli, '--input', badPath], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /COMPLIANCE_INPUT_INVALID/);

    r = spawnSync(process.execPath, [cli, '--input', brokenPath], { encoding: 'utf8' });
    assert.equal(r.status, 2);

    r = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    assert.match(r.stdout, /usage: node skills\/armywan-content-preflight\/scripts\/compliance-preflight\.mjs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
