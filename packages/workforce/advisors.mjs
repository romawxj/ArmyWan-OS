/**
 * RQ-310 advisor skill gating.
 *
 * Advisor skills (film / positioning / technical review) are DEFAULT OFF.
 * They may load only on:
 *   - founder_request: the founder (user) explicitly names an advisor in the
 *     current request; or
 *   - qa_conditional_pass: QA returns CONDITIONAL_PASS.
 * Nothing else triggers them: not PASS/FAIL, not routine stages, not model
 * self-invocation, not budget/deadline pressure. Advisor output is advisory
 * only and never a release approval.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { sha256Hex } from '../audit/index.mjs';
import {
  ADVISOR_DECISION_SCHEMA,
  ADVISOR_IDS,
  ADVISOR_REGISTRY_SCHEMA,
  ADVISOR_TRIGGERS,
  isNonEmptyString,
  isPlainObject,
} from './constants.mjs';
import { WORKFORCE_ROOT } from './profiles.mjs';

export const WORKFORCE_PKG_DIR = path.join(WORKFORCE_ROOT, 'packages', 'workforce');
export const ADVISOR_REGISTRY_PATH = path.join(WORKFORCE_PKG_DIR, 'advisors', 'registry.yaml');

/** Read the advisor registry YAML from disk. Throws on read/parse failure. */
export function loadAdvisorRegistry({ registryPath = ADVISOR_REGISTRY_PATH } = {}) {
  const text = fs.readFileSync(registryPath, 'utf8');
  const registry = YAML.parse(text);
  if (!isPlainObject(registry)) throw new Error('advisor registry did not parse to a mapping');
  return { registry, text, sha256: sha256Hex(text), path: registryPath };
}

const sameSet = (actual, expected) =>
  Array.isArray(actual) && actual.length === expected.length && expected.every((item) => actual.includes(item));

/**
 * Validate the advisor registry and the three SKILL.md files it references.
 * A missing/invalid skill fails closed: the gate cannot load a broken skill.
 */
export function validateAdvisorRegistry(registry, { workforceDir = WORKFORCE_PKG_DIR } = {}) {
  const errors = [];
  const add = (code, message) => errors.push({ code, message });
  const advisorIds = [];
  if (!isPlainObject(registry)) {
    return { ok: false, errors: [{ code: 'ADVISOR_REGISTRY_INVALID', message: 'advisor registry must be a mapping' }], advisor_ids: [] };
  }
  if (registry.schema !== ADVISOR_REGISTRY_SCHEMA) add('ADVISOR_REGISTRY_SCHEMA_INVALID', `schema must be ${ADVISOR_REGISTRY_SCHEMA}`);
  if (registry.default !== 'off') add('ADVISOR_DEFAULT_MUST_BE_OFF', 'registry.default must be "off"');
  if (registry.default_when_unspecified !== 'off') add('ADVISOR_DEFAULT_UNSPECIFIED_MUST_BE_OFF', 'registry.default_when_unspecified must be "off"');
  if (registry.release_approval !== false) add('ADVISOR_RELEASE_APPROVAL_MUST_BE_FALSE', 'registry.release_approval must be false');
  if (!sameSet(registry.load_only_on_triggers, ADVISOR_TRIGGERS)) {
    add('ADVISOR_TRIGGERS_INVALID', `load_only_on_triggers must be exactly ${ADVISOR_TRIGGERS.join(', ')}`);
  }
  if (!isPlainObject(registry.triggers) || !ADVISOR_TRIGGERS.every((trigger) => isPlainObject(registry.triggers?.[trigger]) && isNonEmptyString(registry.triggers[trigger].description))) {
    add('ADVISOR_TRIGGER_DESCRIPTIONS_MISSING', 'triggers.founder_request and triggers.qa_conditional_pass descriptions are required');
  }
  const forbidden = Array.isArray(registry.forbidden_triggers) ? registry.forbidden_triggers : [];
  for (const expected of ['routine_default', 'title_or_role_match', 'model_self_invocation']) {
    if (!forbidden.includes(expected)) add('ADVISOR_FORBIDDEN_TRIGGERS_INCOMPLETE', `forbidden_triggers should list ${expected}`);
  }

  if (!Array.isArray(registry.advisors)) {
    add('ADVISOR_LIST_MISSING', 'advisors must be an array');
  } else {
    if (registry.advisors.length !== ADVISOR_IDS.length) add('ADVISOR_COUNT_INVALID', `advisors must contain exactly ${ADVISOR_IDS.length} entries`);
    for (const advisor of registry.advisors) {
      if (!isPlainObject(advisor) || !isNonEmptyString(advisor.id)) {
        add('ADVISOR_ENTRY_INVALID', 'each advisor needs a string id');
        continue;
      }
      const { id } = advisor;
      if (!ADVISOR_IDS.includes(id)) {
        add('ADVISOR_ID_UNKNOWN', `unknown advisor id: ${id}`);
        continue;
      }
      if (advisorIds.includes(id)) add('ADVISOR_ID_DUPLICATE', `duplicate advisor id: ${id}`);
      advisorIds.push(id);
      if (advisor.skill !== `advisors/${id}/SKILL.md`) add('ADVISOR_SKILL_PATH_INVALID', `${id}.skill must be advisors/${id}/SKILL.md`);
      if (!sameSet(advisor.triggers, [...ADVISOR_TRIGGERS])) add('ADVISOR_ENTRY_TRIGGERS_INVALID', `${id}.triggers must be exactly ${ADVISOR_TRIGGERS.join(', ')}`);
      if (!sameSet(advisor.allowed_qa_verdicts, ['CONDITIONAL_PASS'])) add('ADVISOR_QA_VERDICT_SCOPE_INVALID', `${id}.allowed_qa_verdicts must be exactly ["CONDITIONAL_PASS"]`);
      if (advisor.max_rounds !== 1) add('ADVISOR_MAX_ROUNDS_INVALID', `${id}.max_rounds must be 1`);
      for (const field of ['name', 'focus', 'base', 'output_contract']) {
        if (!isNonEmptyString(advisor[field])) add('ADVISOR_FIELD_MISSING', `${id}.${field} is required`);
      }
      if (!Array.isArray(advisor.not_allowed) || advisor.not_allowed.length === 0) add('ADVISOR_BOUNDARIES_MISSING', `${id}.not_allowed must be a non-empty array`);

      // Load the referenced skill file and check its default-off declaration.
      const skillPath = path.join(workforceDir, typeof advisor.skill === 'string' ? advisor.skill : '');
      if (!fs.existsSync(skillPath)) {
        add('ADVISOR_SKILL_FILE_MISSING', `${id} skill file is missing: ${advisor.skill}`);
        continue;
      }
      const text = fs.readFileSync(skillPath, 'utf8');
      if (text.length < 500) add('ADVISOR_SKILL_TOO_SHORT', `${id} skill file is unexpectedly short`);
      if (!new RegExp(`^name:\\s*${id}\\s*$`, 'm').test(text)) add('ADVISOR_SKILL_NAME_MISMATCH', `${id} SKILL.md frontmatter name must be ${id}`);
      if (!/^default:\s*["']?off["']?\s*$/m.test(text)) add('ADVISOR_SKILL_DEFAULT_NOT_OFF', `${id} SKILL.md frontmatter must declare default: "off"`);
      for (const token of ['founder_request', 'qa_conditional_pass', 'CONDITIONAL_PASS', 'advisory_only', 'release_approval']) {
        if (!text.includes(token)) add('ADVISOR_SKILL_TRIGGER_TOKEN_MISSING', `${id} SKILL.md must mention ${token}`);
      }
    }
    for (const id of ADVISOR_IDS) {
      if (!advisorIds.includes(id)) add('ADVISOR_MISSING', `advisor registry must include ${id}`);
    }
  }
  const sortedIds = ADVISOR_IDS.every((id) => advisorIds.includes(id)) && advisorIds.length === ADVISOR_IDS.length;
  return { ok: errors.length === 0 && sortedIds, errors, advisor_ids: advisorIds };
}

/**
 * Load one advisor SKILL.md text (only after the caller has chosen to load it
 * through evaluateAdvisorGating). This function does not gate; the gate does.
 */
export function loadAdvisorSkill(advisorId, { registry, workforceDir = WORKFORCE_PKG_DIR } = {}) {
  const reg = registry ?? loadAdvisorRegistry().registry;
  const advisor = Array.isArray(reg?.advisors) ? reg.advisors.find((entry) => entry?.id === advisorId) : null;
  if (!advisor) throw new Error(`UNKNOWN_ADVISOR: ${advisorId}`);
  const skillPath = path.join(workforceDir, advisor.skill);
  const text = fs.readFileSync(skillPath, 'utf8');
  return { id: advisorId, skill: advisor.skill, text, sha256: sha256Hex(text) };
}

/**
 * Pure gating decision. Returns a deterministic decision record (no timestamp
 * or randomness) with decision_log entries for audit.
 *
 * Input keys:
 *   founder_request: { requested_advisors?: string[], explicit?: boolean }
 *   qa_verdict:      'PASS' | 'CONDITIONAL_PASS' | 'FAIL' | null | undefined
 *   stage:           optional informational label, never a trigger
 *   advisor_default: must be 'off' or omitted; anything else is denied closed
 * Any other key is ignored on purpose (no implicit "auto" trigger).
 */
export function evaluateAdvisorGating(input = {}, { registry } = {}) {
  const reg = registry ?? loadAdvisorRegistry().registry;
  const regAdvisors = Array.isArray(reg?.advisors) ? reg.advisors.map((advisor) => advisor?.id).filter((id) => ADVISOR_IDS.includes(id)) : [];
  const orderedIds = ADVISOR_IDS.filter((id) => regAdvisors.includes(id));
  const allowedTriggers = Array.isArray(reg?.load_only_on_triggers) ? reg.load_only_on_triggers : [...ADVISOR_TRIGGERS];
  const raw = isPlainObject(input) ? input : {};
  const decisionLog = [];

  const base = (decision, reasonCode, reason, extra = {}) => ({
    schema: ADVISOR_DECISION_SCHEMA,
    default: 'off',
    advisory_only: true,
    release_approval: false,
    decision,
    load: decision === 'load',
    triggers: extra.triggers ?? [],
    triggered: (extra.triggers ?? []).length > 0,
    founder_request: extra.founder_request ?? { requested: [], explicit: false, accepted: [], ignored: [] },
    qa_verdict: extra.qa_verdict ?? null,
    requested_advisor_ids: extra.requested_advisor_ids ?? [],
    advisor_ids: extra.advisor_ids ?? [],
    reason_code: reasonCode,
    reason,
    decision_log: decisionLog,
  });

  // 1. Default must be off. Any attempt to flip the default denies everything.
  if (raw.advisor_default !== undefined && raw.advisor_default !== 'off') {
    decisionLog.push({ step: 1, event: 'default_check', outcome: 'deny', detail: `advisor_default=${String(raw.advisor_default)} is not allowed` });
    return base('deny', 'ADVISOR_DEFAULT_ON_DENIED', 'Advisor skills are default-off; a non-"off" default is rejected and loads nothing.');
  }
  decisionLog.push({ step: 1, event: 'default_check', outcome: 'off', detail: 'advisor default is off' });

  // 2. Founder trigger: explicit, and must actually name at least one advisor.
  const founder = isPlainObject(raw.founder_request) ? raw.founder_request : null;
  const requestedRaw = founder && Array.isArray(founder.requested_advisors) ? founder.requested_advisors : [];
  const requested = [...new Set(requestedRaw.filter((id) => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim()))];
  const explicit = founder?.explicit !== false;
  const founderTrigger = allowedTriggers.includes('founder_request') && explicit && requested.length > 0;
  const acceptedFounder = founderTrigger ? requested.filter((id) => orderedIds.includes(id)) : [];
  const ignoredFounder = founderTrigger ? requested.filter((id) => !orderedIds.includes(id)) : [];
  const founderInfo = { requested, explicit, accepted: acceptedFounder, ignored: ignoredFounder };
  decisionLog.push({
    step: 2,
    event: 'founder_request_evaluated',
    trigger: founderTrigger ? 'founder_request' : null,
    detail: founderTrigger
      ? `founder explicitly requested: ${requested.join(', ')}`
      : (requested.length > 0 && !explicit ? 'founder named advisors but did not ask explicitly (explicit=false)' : 'no explicit founder request naming an advisor'),
  });

  // 3. QA trigger: only CONDITIONAL_PASS. PASS/FAIL never trigger.
  const qaVerdict = typeof raw.qa_verdict === 'string' ? raw.qa_verdict.trim().toUpperCase() : null;
  const qaTrigger = allowedTriggers.includes('qa_conditional_pass') && qaVerdict === 'CONDITIONAL_PASS';
  decisionLog.push({
    step: 3,
    event: 'qa_verdict_evaluated',
    trigger: qaTrigger ? 'qa_conditional_pass' : null,
    detail: qaTrigger ? 'QA verdict is CONDITIONAL_PASS; advisors may be consulted' : `QA verdict ${qaVerdict ?? 'none'} does not load advisors`,
  });

  // 4. Resolve the union in registry order.
  const triggers = [];
  if (founderTrigger) triggers.push('founder_request');
  if (qaTrigger) triggers.push('qa_conditional_pass');
  const chosen = new Set([...acceptedFounder, ...(qaTrigger ? orderedIds : [])]);
  const advisorIds = orderedIds.filter((id) => chosen.has(id));

  if (triggers.length === 0) {
    decisionLog.push({ step: 4, event: 'advisors_resolved', decision: 'off', load: false, advisor_ids: [], detail: 'no allowed trigger; advisors stay off' });
    return base('off', 'NO_TRIGGER_DEFAULT_OFF', 'No founder_request naming an advisor and no QA CONDITIONAL_PASS; advisor skills remain off.', {
      triggers,
      founder_request: founderInfo,
      qa_verdict: qaVerdict,
      requested_advisor_ids: requested,
    });
  }
  if (advisorIds.length === 0) {
    decisionLog.push({ step: 4, event: 'advisors_resolved', decision: 'deny', load: false, advisor_ids: [], detail: 'trigger present but no requested advisor id is known' });
    return base('deny', 'NO_KNOWN_ADVISOR_REQUESTED', 'A trigger was present but none of the requested advisor ids exist in the registry; nothing is loaded.', {
      triggers,
      founder_request: founderInfo,
      qa_verdict: qaVerdict,
      requested_advisor_ids: requested,
    });
  }

  const reasonCode = triggers.length === 2
    ? 'FOUNDER_REQUEST_AND_QA_CONDITIONAL_PASS'
    : (triggers[0] === 'founder_request' ? 'FOUNDER_REQUEST' : 'QA_CONDITIONAL_PASS');
  decisionLog.push({
    step: 4,
    event: 'advisors_resolved',
    decision: 'load',
    load: true,
    advisor_ids: advisorIds,
    detail: `load advisors ${advisorIds.join(', ')} for trigger(s) ${triggers.join(', ')}; advisory only, no release approval`,
  });
  return base('load', reasonCode, `Advisor skills loaded for trigger(s): ${triggers.join(', ')}. Output is advisory only and cannot approve release.`, {
    triggers,
    founder_request: founderInfo,
    qa_verdict: qaVerdict,
    requested_advisor_ids: requested,
    advisor_ids: advisorIds,
  });
}

/** Built-in gating cases used by tests and the drill evidence. */
export const ADVISOR_GATING_CASES = Object.freeze([
  Object.freeze({
    name: 'no_inputs_default_off',
    description: '空输入不加载任何顾问（默认关闭）',
    input: {},
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'empty_founder_request_default_off',
    description: '创始人消息存在但没有点名任何顾问 → 不加载',
    input: { founder_request: { requested_advisors: [], explicit: true } },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'founder_silent_qa_pass_default_off',
    description: '创始人不表态 + QA PASS → 不加载',
    input: { qa_verdict: 'PASS', stage: 'delivery' },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'routine_planning_stage_default_off',
    description: '例行规划阶段（无触发）→ 不加载',
    input: { stage: 'planning' },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'founder_named_film_only',
    description: '创始人点名 review-film → 只加载 review-film',
    input: { founder_request: { requested_advisors: ['review-film'], explicit: true } },
    expected: { decision: 'load', load: true, advisors: ['review-film'] },
  }),
  Object.freeze({
    name: 'founder_named_positioning_and_tech',
    description: '创始人点名 review-positioning 与 review-tech → 加载这两位',
    input: { founder_request: { requested_advisors: ['review-positioning', 'review-tech'], explicit: true } },
    expected: { decision: 'load', load: true, advisors: ['review-positioning', 'review-tech'] },
  }),
  Object.freeze({
    name: 'founder_named_not_explicit_default_off',
    description: '列了顾问但 explicit=false（非明确请求）→ 不加载',
    input: { founder_request: { requested_advisors: ['review-film'], explicit: false } },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'founder_named_known_and_unknown',
    description: '创始人点名了不存在的顾问 → 只加载已知的，忽略未知 id',
    input: { founder_request: { requested_advisors: ['review-film', 'review-legal'], explicit: true } },
    expected: { decision: 'load', load: true, advisors: ['review-film'] },
  }),
  Object.freeze({
    name: 'qa_pass_does_not_trigger',
    description: 'QA PASS 不触发顾问',
    input: { qa_verdict: 'PASS' },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'qa_fail_does_not_trigger',
    description: 'QA FAIL 不触发顾问（回炉，不咨询）',
    input: { qa_verdict: 'FAIL' },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'qa_conditional_pass_loads_all',
    description: 'QA CONDITIONAL_PASS → 加载全部三位顾问',
    input: { qa_verdict: 'CONDITIONAL_PASS' },
    expected: { decision: 'load', load: true, advisors: ['review-film', 'review-positioning', 'review-tech'] },
  }),
  Object.freeze({
    name: 'qa_conditional_pass_plus_founder_named',
    description: 'QA CONDITIONAL_PASS + 创始人点名 review-film → 并集（三位各一次）',
    input: { qa_verdict: 'CONDITIONAL_PASS', founder_request: { requested_advisors: ['review-film'], explicit: true } },
    expected: { decision: 'load', load: true, advisors: ['review-film', 'review-positioning', 'review-tech'] },
  }),
  Object.freeze({
    name: 'qa_conditional_pass_founder_named_tech',
    description: 'QA CONDITIONAL_PASS + 点名 review-tech → 并集仍为三位且不重复',
    input: { qa_verdict: 'CONDITIONAL_PASS', founder_request: { requested_advisors: ['review-tech'], explicit: true } },
    expected: { decision: 'load', load: true, advisors: ['review-film', 'review-positioning', 'review-tech'] },
  }),
  Object.freeze({
    name: 'default_on_override_denied',
    description: '试图把 advisor_default 设为 on → 拒绝且不加载',
    input: { advisor_default: 'on' },
    expected: { decision: 'deny', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'default_on_with_founder_still_denied',
    description: 'advisor_default=on 即使有创始人点名也拒绝（默认必须为 off）',
    input: { advisor_default: 'on', founder_request: { requested_advisors: ['review-film'], explicit: true } },
    expected: { decision: 'deny', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'implicit_auto_flag_ignored',
    description: '传入未知的自动加载开关（auto_load_advisors）不构成触发 → 不加载',
    input: { auto_load_advisors: true, qa_verdict: 'PASS' },
    expected: { decision: 'off', load: false, advisors: [] },
  }),
  Object.freeze({
    name: 'founder_named_unknown_only_denied',
    description: '创始人只点名不存在的顾问 → 不加载（deny）',
    input: { founder_request: { requested_advisors: ['review-legal'], explicit: true } },
    expected: { decision: 'deny', load: false, advisors: [] },
  }),
]);

/**
 * Run all built-in gating cases against the on-disk registry. Used by tests
 * and written verbatim into evidence/v3/rq-310/advisor-gating.json.
 */
export function runAdvisorGatingCases({ registry } = {}) {
  const reg = registry ?? loadAdvisorRegistry().registry;
  const registryCheck = validateAdvisorRegistry(reg);
  const cases = ADVISOR_GATING_CASES.map((testCase) => {
    const output = evaluateAdvisorGating(testCase.input, { registry: reg });
    const pass = output.decision === testCase.expected.decision
      && output.load === testCase.expected.load
      && JSON.stringify(output.advisor_ids) === JSON.stringify(testCase.expected.advisors)
      && output.advisory_only === true
      && output.release_approval === false;
    return {
      name: testCase.name,
      description: testCase.description,
      input: testCase.input,
      expected: testCase.expected,
      // Full decision record so it matches workforce-advisor-decision.schema.json.
      actual: output,
      decision_log: output.decision_log,
      pass,
    };
  });
  const passed = cases.filter((testCase) => testCase.pass).length;
  return {
    ok: registryCheck.ok && passed === cases.length,
    registry: registryCheck,
    cases,
    passed,
    total: cases.length,
  };
}
