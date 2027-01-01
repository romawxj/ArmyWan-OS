/**
 * RQ-310 workforce tests.
 *
 * Covers: 7 five-section staff profiles bound to upstream agency-agents commit
 * fd23acfd..., assigned_roles validation against the model registry, advisor
 * default-off gating, local deterministic synthetic trials (20-50 per role,
 * explicitly NOT provider billing), the drill report/CLI, and release flags
 * that must remain false.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  REQUIRED_ROLE_IDS,
  REQUIRED_METRIC_SPECS,
  ADVISOR_IDS,
  ADVISOR_TRIGGERS,
  EVIDENCE_KIND,
  TRIAL_SAMPLE_BOUNDS,
  DEFAULT_SAMPLES_PER_ROLE,
  WORKFORCE_UPSTREAM_COMMIT,
  WORKFORCE_ROOT,
  PROFILES_DIR,
  MODEL_REGISTRY_PATH,
  loadProfiles,
  parseProfileMarkdown,
  validateProfile,
  loadModelRegistry,
  validateAssignedRoles,
  resolveAssignedRoles,
  loadAdvisorRegistry,
  validateAdvisorRegistry,
  loadAdvisorSkill,
  evaluateAdvisorGating,
  runAdvisorGatingCases,
  validateTrialEvidence,
  runWorkforceDrill,
} from '../packages/workforce/index.mjs';
import { sha256Hex } from '../packages/audit/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE_DIR = path.join(ROOT, 'evidence', 'v3', 'rq-310');
const SCHEMA_DIR = path.join(ROOT, 'schemas', 'v3');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const clone = (value) => structuredClone(value);

function createValidators() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const names = [
    'workforce-role-profile.schema.json',
    'workforce-trial-record.schema.json',
    'workforce-trial-evidence.schema.json',
    'workforce-assigned-roles.schema.json',
    'workforce-advisor-decision.schema.json',
  ];
  for (const name of names) {
    ajv.addSchema(readJson(path.join(SCHEMA_DIR, name)));
  }
  const get = (name) => ajv.getSchema(`https://armywan.local/schemas/v3/${name}`);
  return {
    roleProfile: get('workforce-role-profile.schema.json'),
    trialRecord: get('workforce-trial-record.schema.json'),
    trialEvidence: get('workforce-trial-evidence.schema.json'),
    assignedRoles: get('workforce-assigned-roles.schema.json'),
    advisorDecision: get('workforce-advisor-decision.schema.json'),
  };
}

const schema = createValidators();
const errorsText = (validator) => JSON.stringify((validator.errors ?? []).slice(0, 4));

const rawRegistry = () => YAML.parse(readFileSync(MODEL_REGISTRY_PATH, 'utf8'));
const profileFrontmatter = (p) => ({
  schema: p.schema,
  id: p.id,
  name: p.name,
  english_name: p.english_name,
  tier: p.tier,
  reports_to: p.reports_to,
  upstream: p.upstream,
  model_binding: p.model_binding,
  metrics: p.metrics,
  advisor_policy: p.advisor_policy,
});

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------
describe('RQ-310 staff profiles: five sections, examples, quantified metrics', () => {
  test('all seven required role profiles load with five substantive sections and hashed sources', async () => {
    const result = await loadProfiles();
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.equal(result.errors.length, 0);
    assert.deepEqual(
      result.profiles.map((p) => p.id).sort(),
      ['accountant', 'engineer', 'producer', 'qa', 'researcher', 'screenwriter', 'steward'],
    );
    assert.deepEqual([...REQUIRED_ROLE_IDS].sort(), result.profiles.map((p) => p.id).sort());

    for (const p of result.profiles) {
      assert.equal(p.schema, 'armywan.role-profile.v1');
      assert.deepEqual(
        Object.keys(p.sections).sort(),
        ['deliverables', 'mission', 'personality', 'success_metrics', 'workflow'],
        `${p.id} section keys`,
      );
      for (const [key, text] of Object.entries(p.sections)) {
        assert.ok(typeof text === 'string' && text.trim().length >= 80, `${p.id}.${key} is too short`);
      }
      assert.equal(p.source.file, `roles/profiles/${p.id}.md`);
      assert.match(p.source.sha256, /^[a-f0-9]{64}$/);
      assert.equal(p.source.sha256, sha256Hex(readFileSync(path.join(ROOT, p.source.file), 'utf8')));
    }
    assert.equal(result.results.every((r) => r.ok === true), true);
  });

  test('every profile adapts pinned upstream staff sources, ships a worked example, and quantifies the five Section 1 metrics', async () => {
    const { profiles } = await loadProfiles();
    for (const p of profiles) {
      assert.equal(p.upstream.repo, 'agency-agents', p.id);
      assert.equal(p.upstream.commit, WORKFORCE_UPSTREAM_COMMIT, p.id);
      assert.equal(WORKFORCE_UPSTREAM_COMMIT, 'fd23acfd643df79c208da537d94a2ba7afc1fe6a');
      assert.ok(p.upstream.source_paths.length >= 1, `${p.id} upstream source_paths`);
      assert.ok(p.upstream.adaptation.length >= 10, `${p.id} adaptation note`);

      assert.ok(p.examples.length >= 1, `${p.id} must include a worked example in 交付标准`);
      assert.ok(p.examples.every((example) => typeof example === 'string' && example.length >= 60), `${p.id} example body`);
      assert.ok(p.sections.deliverables.includes('```'), `${p.id} example must be a fenced worked sample`);

      const specs = REQUIRED_METRIC_SPECS;
      assert.deepEqual(p.metrics.map((m) => m.key).sort(), Object.keys(specs).sort(), `${p.id} metric keys`);
      for (const metric of p.metrics) {
        const spec = specs[metric.key];
        assert.equal(metric.value, spec.value, `${p.id}.${metric.key} value`);
        assert.equal(metric.comparator, spec.comparator, `${p.id}.${metric.key} comparator`);
        assert.equal(metric.label, spec.label, `${p.id}.${metric.key} label`);
        assert.equal(metric.target, spec.target, `${p.id}.${metric.key} target`);
        assert.ok(p.sections.success_metrics.includes(spec.label), `${p.id} 成功指标 must quantify ${spec.label}`);
        assert.ok(p.sections.success_metrics.includes(spec.target), `${p.id} 成功指标 must include target ${spec.target}`);
      }
      // Numeric Section 1 targets: QA first-pass >=80%, rework <=1, recovery 100%, cost <=20% gap, citations 100%.
      assert.equal(specs.qa_first_pass_rate.value, 0.8);
      assert.equal(specs.avg_rework_count.value, 1);
      assert.equal(specs.recovery_success_rate.value, 1);
      assert.equal(specs.per_order_cost.value, 0.2);
      assert.equal(specs.citation_coverage.value, 1);

      assert.equal(p.advisor_policy.default, 'off', `${p.id} advisor default`);
      assert.deepEqual(p.advisor_policy.allowed_triggers, ['founder_request', 'qa_conditional_pass']);
      assert.deepEqual(p.advisor_policy.advisors, ['review-film', 'review-positioning', 'review-tech']);
    }
  });

  test('profile validator rejects missing 成功指标, missing example, wrong upstream commit, advisor default on, and id mismatch', async () => {
    const md = await readFile(path.join(PROFILES_DIR, 'steward.md'), 'utf8');
    const check = (text, expectedId = 'steward') => validateProfile(
      parseProfileMarkdown(text, { file: 'roles/profiles/steward.md' }),
      { expectedId },
    );
    const codes = (res) => res.errors.map((e) => e.code);
    const baseline = check(md);
    assert.equal(baseline.ok, true, JSON.stringify(baseline.errors));

    const noMetrics = check(md.replace(/## [^\n]*成功指标[\s\S]*$/, ''));
    assert.equal(noMetrics.ok, false);
    assert.ok(codes(noMetrics).includes('MISSING_SECTION'), codes(noMetrics).join(','));

    const noExample = check(md.replace(/```[\s\S]*?```/g, '示例待补：交付标准暂未附完整示例。'));
    assert.equal(noExample.ok, false);
    assert.ok(codes(noExample).includes('MISSING_EXAMPLE'), codes(noExample).join(','));

    const wrongCommit = check(md.replace(WORKFORCE_UPSTREAM_COMMIT, '0'.repeat(40)));
    assert.equal(wrongCommit.ok, false);
    assert.ok(
      codes(wrongCommit).includes('UPSTREAM_COMMIT_INVALID') || codes(wrongCommit).includes('UPSTREAM_COMMIT_MISMATCH'),
      codes(wrongCommit).join(','),
    );

    const advisorOn = check(md.replace('default: "off"', 'default: "on"'));
    assert.equal(advisorOn.ok, false);
    assert.ok(codes(advisorOn).includes('ADVISOR_DEFAULT_MUST_BE_OFF'), codes(advisorOn).join(','));

    const idMismatch = check(md, 'qa');
    assert.equal(idMismatch.ok, false);
    assert.ok(codes(idMismatch).includes('PROFILE_ID_MISMATCH'), codes(idMismatch).join(','));
  });

  test('role-profile schema accepts real frontmatter and rejects tampered metric targets and advisor defaults', async () => {
    const { profiles } = await loadProfiles();
    for (const p of profiles) {
      const frontmatter = profileFrontmatter(p);
      assert.equal(schema.roleProfile(frontmatter), true, `${p.id}: ${errorsText(schema.roleProfile)}`);
    }
    const tampered = profileFrontmatter(profiles.find((p) => p.id === 'qa'));
    tampered.metrics.find((m) => m.key === 'qa_first_pass_rate').value = 0.5;
    assert.equal(schema.roleProfile(tampered), false);

    const advisorOn = profileFrontmatter(profiles.find((p) => p.id === 'engineer'));
    advisorOn.advisor_policy.default = 'on';
    assert.equal(schema.roleProfile(advisorOn), false);

    const unpinned = profileFrontmatter(profiles.find((p) => p.id === 'producer'));
    unpinned.upstream.commit = '0000000000000000000000000000000000000000';
    assert.equal(schema.roleProfile(unpinned), false);
  });

  test('loading a profiles directory with a missing role file fails closed', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'armywan-profiles-'));
    try {
      const steward = await readFile(path.join(PROFILES_DIR, 'steward.md'), 'utf8');
      await writeFile(path.join(dir, 'steward.md'), steward, 'utf8');
      const partial = await loadProfiles({ dir, root: WORKFORCE_ROOT });
      assert.equal(partial.ok, false);
      assert.ok(partial.errors.some((e) => e.code === 'MISSING_PROFILE_FILE'), JSON.stringify(partial.errors));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// assigned_roles, availability, advisor default-off gating
// ---------------------------------------------------------------------------
describe('RQ-310 assigned_roles bindings and advisor default-off gating', () => {
  test('registry binds all seven roles, adds top-level policy, and preserves baseline role_assignments', () => {
    const raw = rawRegistry();
    assert.deepEqual(raw.role_assignments, {
      'primary-planner': 'deepseek-v4.1-flash-1214',
      'internal-test': 'deepseek-v4.1-flash-1214',
    });
    const deepseek = raw.models.find((m) => m.id === 'deepseek-v4.1-flash-1214');
    assert.ok(deepseek, 'deepseek staging model entry');
    assert.ok(deepseek.assigned_roles.includes('primary-planner'));
    assert.ok(deepseek.assigned_roles.includes('internal-test'));

    const validation = validateAssignedRoles(raw, { checkEvidence: true, evidenceRoot: EVIDENCE_DIR });
    assert.equal(validation.ok, true, JSON.stringify(validation.errors.slice(0, 10)));
    assert.deepEqual(validation.errors, []);
    assert.equal(validation.counts.assigned_roles, 7);
    assert.equal(validation.counts.resolved_roles, 7);
    assert.equal(validation.counts.display_available, 0);
    assert.deepEqual(validation.roles.map((r) => r.role).sort(), [...REQUIRED_ROLE_IDS].sort());
    assert.deepEqual(validation.baseline.role_assignments, raw.role_assignments);
    assert.equal(raw.assigned_roles_policy.baseline_role_assignments_preserved, true);
  });

  test('assigned_roles schema accepts the registry block and rejects unsafe structural edits', () => {
    const raw = rawRegistry();
    const subset = { assigned_roles: raw.assigned_roles, assigned_roles_policy: raw.assigned_roles_policy };
    assert.equal(schema.assignedRoles(subset), true, errorsText(schema.assignedRoles));

    const mutations = [
      ['missing accountant role', (r) => { delete r.assigned_roles.accountant; }],
      ['producer marked production available', (r) => { r.assigned_roles.producer.production_available = true; }],
      ['policy lists an available role', (r) => { r.assigned_roles_policy.production_available_roles = ['steward']; }],
      ['policy claims real provider trials', (r) => { r.assigned_roles_policy.real_provider_trials_completed = true; }],
      ['producer gets text-only capability', (r) => { r.assigned_roles.producer.required_capabilities = ['text']; }],
      ['researcher cheap extraction filled with a model', (r) => { r.assigned_roles.researcher.routing.cheap_extraction.model = 'deepseek-v4.1-flash-1214'; }],
      ['advisor default turned on in a role', (r) => { r.assigned_roles.steward.advisor_default = 'on'; }],
      ['synthetic evidence promoted back to staging-verified', (r) => { r.assigned_roles.steward.binding_status = 'STAGING_VERIFIED_NOT_RELEASED'; }],
      ['demotion provenance removed', (r) => { delete r.assigned_roles.engineer.status_before_demotion; }],
      ['demotion reason emptied', (r) => { r.assigned_roles.qa.demotion_reason = ''; }],
    ];
    for (const [label, mutate] of mutations) {
      const candidate = clone(subset);
      mutate(candidate);
      assert.equal(schema.assignedRoles(candidate), false, label);
    }
  });

  test('binding validator fails closed on unknown, mis-tiered, or UNVALIDATED model choices', () => {
    const cases = [
      ['unknown model', (r) => { r.assigned_roles.steward.model = 'ghost-model-9'; }, 'MODEL_NOT_FOUND'],
      ['producer marked production available', (r) => { r.assigned_roles.producer.production_available = true; }, 'PRODUCTION_AVAILABILITY_NOT_ALLOWED'],
      ['policy releases a role', (r) => { r.assigned_roles_policy.production_available_roles = ['steward']; }, 'POLICY_PRODUCTION_AVAILABLE_ROLES_NOT_EMPTY'],
      ['policy claims real trials', (r) => { r.assigned_roles_policy.real_provider_trials_completed = true; }, 'POLICY_REAL_TRIALS_FLAG_INVALID'],
      ['UNVALIDATED video model bound to producer', (r) => { r.models.find((m) => m.id === 'happywan').status = 'UNVALIDATED_PROBE'; }, 'BOUND_MODEL_NOT_VALIDATED'],
      ['UNVALIDATED text model bound to engineer', (r) => { r.models.find((m) => m.id === 'deepseek-v4.1-flash-1214').status = 'UNVALIDATED_PROBE'; }, 'BOUND_MODEL_NOT_VALIDATED'],
      ['video model bound to steward', (r) => { r.assigned_roles.steward.model = 'happywan'; }, 'TEXT_ROLE_REQUIRES_TEXT_MODEL'],
      ['text model bound to producer', (r) => { r.assigned_roles.producer.model = 'deepseek-v4.1-flash-1214'; }, 'PRODUCER_REQUIRES_MEDIA_MODEL'],
      ['producer allowed to plan', (r) => { r.assigned_roles.producer.planning_allowed = true; }, 'PRODUCER_PLANNING_MUST_BE_FALSE'],
      ['cheap extraction given a model', (r) => { r.assigned_roles.researcher.routing.cheap_extraction.model = 'deepseek-v4.1-flash-1214'; }, 'RESEARCHER_CHEAP_MODEL_MUST_BE_NULL'],
      ['QA final judge uses the media model', (r) => { r.assigned_roles.qa.routing.text_final_judge_model = 'happywan'; }, 'QA_TEXT_JUDGE_MODEL_MISMATCH'],
      ['advisor default on in policy', (r) => { r.assigned_roles_policy.advisor_default = 'on'; }, 'POLICY_ADVISOR_DEFAULT_MUST_BE_OFF'],
    ];
    for (const [label, mutate, expectedCode] of cases) {
      const candidate = clone(rawRegistry());
      mutate(candidate);
      const result = validateAssignedRoles(candidate, { checkEvidence: false });
      assert.equal(result.ok, false, label);
      const got = [...new Set(result.errors.map((e) => e.code))];
      assert.ok(got.includes(expectedCode), `${label}: expected ${expectedCode}, got ${got.join(',')}`);
    }
  });

  test('every role is staging-only, and an UNVALIDATED model is never displayed as available even if flags are forced', () => {
    const raw = rawRegistry();
    const validation = validateAssignedRoles(raw, { checkEvidence: false });
    assert.equal(validation.ok, true, JSON.stringify(validation.errors.slice(0, 5)));
    for (const role of validation.roles) {
      assert.equal(role.display_as_available, false, `${role.role} must not be displayed as available`);
      assert.equal(role.binding_production_available, false, `${role.role} production availability`);
      assert.equal(role.availability_reason, 'STAGING_ONLY_NOT_RELEASED', role.role);
    }
    assert.deepEqual(raw.assigned_roles_policy.production_available_roles, []);
    assert.equal(raw.assigned_roles_policy.real_provider_trials_completed, false);
    assert.equal(raw.assigned_roles_policy.status, 'UNVALIDATED_ASSIGNMENTS_NOT_RELEASED');

    // Force adversarial flags: UNVALIDATED status + production_available + policy allow-list.
    const forced = clone(raw);
    forced.models.find((m) => m.id === 'deepseek-v4.1-flash-1214').status = 'UNVALIDATED_PROBE';
    const textRoles = ['steward', 'engineer', 'researcher', 'screenwriter', 'qa', 'accountant'];
    for (const role of textRoles) forced.assigned_roles[role].production_available = true;
    forced.assigned_roles_policy.production_available_roles = [...textRoles];
    const resolved = resolveAssignedRoles(forced);
    for (const role of resolved.filter((r) => r.model_id === 'deepseek-v4.1-flash-1214')) {
      assert.equal(role.unvalidated, true, role.role);
      assert.equal(role.display_as_available, false, `${role.role} must stay hidden while UNVALIDATED`);
      assert.equal(role.availability_reason, 'MODEL_UNVALIDATED_OR_NOT_RUNTIME_VERIFIED', role.role);
    }
    assert.equal(resolved.find((r) => r.role === 'producer').display_as_available, false);
    assert.equal(validateAssignedRoles(forced, { checkEvidence: false }).ok, false);
  });

  test('producer is media-only, researcher has no validated cheap model, and QA is deterministic-first', () => {
    const a = rawRegistry().assigned_roles;

    assert.equal(a.producer.modality, 'media');
    assert.equal(a.producer.difficulty, 'media_specialist');
    assert.equal(a.producer.model, 'happywan');
    assert.deepEqual(a.producer.allowed_categories, ['video']);
    assert.deepEqual(a.producer.required_capabilities, ['video_generation']);
    for (const cap of ['function_calling', 'structured_output']) {
      assert.ok(a.producer.disallowed_capabilities.includes(cap), `producer disallows ${cap}`);
    }
    assert.equal(a.producer.planning_allowed, false);
    assert.equal(a.producer.review_allowed, false);
    assert.equal(a.producer.judging_allowed, false);
    assert.equal(a.producer.budget_gate_required_for_paid, true);
    assert.equal(a.producer.cost_status, 'NOT_CONFIRMED');
    assert.equal(a.producer.routing.paid_video_model, 'happywan');
    assert.ok(a.producer.routing.local_free_channels.length >= 3);
    assert.ok(a.producer.routing.local_free_channels.includes('local_render'));
    assert.ok(a.producer.routing.unvalidated_media_gaps.every((gap) => gap.model === null && gap.status === 'UNVALIDATED' && gap.available === false));

    assert.equal(a.researcher.difficulty, 'mid');
    assert.equal(a.researcher.routing.cheap_extraction.model, null);
    assert.equal(a.researcher.routing.cheap_extraction.status, 'UNVALIDATED');
    assert.equal(a.researcher.routing.cheap_extraction.available, false);
    assert.ok(a.researcher.routing.cheap_extraction.escalate_on.includes('schema_invalid'));
    assert.equal(a.researcher.routing.synthesis.model, a.researcher.model);
    assert.equal(a.researcher.routing.strategy, 'cheap_first_escalate_on_failure');

    assert.equal(a.qa.deterministic_first, true);
    for (const check of ['ffprobe', 'frame_sampling', 'audio_loudness', 'subtitle_coverage', 'schema_validation']) {
      assert.ok(a.qa.deterministic_checks.includes(check), `QA deterministic check ${check}`);
    }
    assert.equal(a.qa.routing.strategy, 'deterministic_checks_then_independent_text_judge');
    assert.equal(a.qa.routing.text_final_judge_model, a.qa.model);
    assert.equal(a.qa.routing.judge_must_be_independent_from_maker, true);
    assert.ok(a.qa.constraints.includes('judge_only_never_edit'));

    for (const role of REQUIRED_ROLE_IDS) {
      assert.equal(a[role].advisor_default, 'off', `${role} advisor_default`);
      assert.equal(a[role].production_available, false, `${role} production_available`);
      assert.equal(a[role].binding_status, 'UNVALIDATED', `${role} binding_status`);
      assert.equal(a[role].status_before_demotion, 'STAGING_VERIFIED_NOT_RELEASED', `${role} demotion provenance`);
      assert.match(a[role].demotion_reason, /synthetic|Synthetic|fixture/i, `${role} demotion reason`);
    }
  });

  test('advisor registry and skills declare default off and only the two allowed triggers', () => {
    const { registry: adv, sha256 } = loadAdvisorRegistry();
    const check = validateAdvisorRegistry(adv);
    assert.equal(check.ok, true, JSON.stringify(check.errors));
    assert.deepEqual(check.advisor_ids, [...ADVISOR_IDS]);
    assert.match(sha256, /^[a-f0-9]{64}$/);

    assert.equal(adv.default, 'off');
    assert.deepEqual([...adv.load_only_on_triggers].sort(), [...ADVISOR_TRIGGERS].sort());
    assert.equal(adv.release_approval, false);
    assert.equal(adv.advisors.length, 3);
    for (const entry of adv.advisors) {
      assert.deepEqual([...entry.triggers].sort(), ['founder_request', 'qa_conditional_pass'], `${entry.id} triggers`);
      assert.deepEqual(entry.allowed_qa_verdicts, ['CONDITIONAL_PASS'], `${entry.id} qa verdicts`);
      assert.equal(entry.max_rounds, 1);
      assert.equal(entry.skill, `advisors/${entry.id}/SKILL.md`);

      const skill = loadAdvisorSkill(entry.id);
      assert.equal(skill.id, entry.id);
      assert.ok(skill.text.length > 500, `${entry.id} skill must be a substantive procedure`);
      assert.match(skill.text, /default:\s*"?off"?/, `${entry.id} skill default off`);
      assert.ok(skill.text.includes('founder_request'), `${entry.id} skill trigger founder_request`);
      assert.ok(skill.text.includes('qa_conditional_pass'), `${entry.id} skill trigger qa_conditional_pass`);
      assert.ok(skill.text.includes('CONDITIONAL_PASS'), `${entry.id} skill QA verdict`);
      assert.ok(skill.text.includes('release_approval'), `${entry.id} skill output contract must deny release approval`);
      assert.match(skill.sha256, /^[a-f0-9]{64}$/);
    }

    const defaultOn = clone(adv);
    defaultOn.default = 'on';
    assert.equal(validateAdvisorRegistry(defaultOn).ok, false);

    const routineTrigger = clone(adv);
    routineTrigger.advisors[0].triggers = ['founder_request', 'qa_conditional_pass', 'routine'];
    assert.equal(validateAdvisorRegistry(routineTrigger).ok, false);
  });

  test('advisor skills stay off with no trigger; routine stages, QA PASS and QA FAIL never load them', () => {
    const offInputs = [
      ['no inputs', {}],
      ['routine stage', { stage: 'routine' }],
      ['planning stage', { stage: 'planning' }],
      ['QA PASS', { qa_verdict: 'PASS' }],
      ['QA FAIL', { qa_verdict: 'FAIL' }],
      ['routine stage with QA PASS', { stage: 'routine', qa_verdict: 'PASS' }],
      ['empty founder request', { founder_request: { requested_advisors: [] } }],
      ['non-explicit founder request', { founder_request: { requested_advisors: ['review-film'], explicit: false } }],
      ['title/role/auto hints only', { role: 'review-tech', title: 'review film', auto_load_advisors: ['review-tech'] }],
    ];
    for (const [label, input] of offInputs) {
      const out = evaluateAdvisorGating(input);
      assert.equal(out.load, false, `${label}: must not load`);
      assert.equal(out.decision, 'off', `${label}: decision off`);
      assert.equal(out.triggered, false, `${label}: not triggered`);
      assert.deepEqual(out.advisor_ids, [], `${label}: no advisors`);
      assert.equal(out.advisory_only, true);
      assert.equal(out.release_approval, false);
      assert.equal(schema.advisorDecision(out), true, `${label}: ${errorsText(schema.advisorDecision)}`);
    }

    const forcedDefault = evaluateAdvisorGating({
      advisor_default: 'on',
      founder_request: { requested_advisors: ['review-film'] },
    });
    assert.equal(forcedDefault.load, false);
    assert.equal(forcedDefault.decision, 'deny');
    assert.equal(forcedDefault.release_approval, false);
  });

  test('advisors load only on an explicit founder request or QA CONDITIONAL_PASS, and the decision is advisory only', () => {
    const film = evaluateAdvisorGating({ founder_request: { requested_advisors: ['review-film'] } });
    assert.equal(film.load, true);
    assert.equal(film.decision, 'load');
    assert.deepEqual(film.advisor_ids, ['review-film']);
    assert.deepEqual(film.triggers, ['founder_request']);
    assert.equal(film.advisory_only, true);
    assert.equal(film.release_approval, false);
    assert.ok(film.decision_log.length >= 3, 'decision log explains the gate');
    assert.equal(schema.advisorDecision(film), true, errorsText(schema.advisorDecision));

    const conditional = evaluateAdvisorGating({ qa_verdict: 'CONDITIONAL_PASS' });
    assert.equal(conditional.load, true);
    assert.deepEqual(conditional.triggers, ['qa_conditional_pass']);
    assert.deepEqual(conditional.advisor_ids, [...ADVISOR_IDS]);
    assert.equal(conditional.advisor_ids.length, 3);
    assert.equal(conditional.release_approval, false);
    assert.equal(schema.advisorDecision(conditional), true, errorsText(schema.advisorDecision));

    const combined = evaluateAdvisorGating({
      qa_verdict: 'CONDITIONAL_PASS',
      founder_request: { requested_advisors: ['review-tech'] },
    });
    assert.equal(combined.load, true);
    assert.deepEqual([...combined.triggers].sort(), ['founder_request', 'qa_conditional_pass']);
    assert.deepEqual([...combined.advisor_ids].sort(), [...ADVISOR_IDS].sort());
    assert.equal(combined.release_approval, false);

    const unknown = evaluateAdvisorGating({ founder_request: { requested_advisors: ['review-legal'] } });
    assert.equal(unknown.load, false);
    assert.equal(unknown.decision, 'deny');
    assert.deepEqual(unknown.advisor_ids, []);
    assert.equal(schema.advisorDecision(unknown), true, errorsText(schema.advisorDecision));

    const mirror = clone(film);
    mirror.release_approval = true;
    assert.equal(schema.advisorDecision(mirror), false, 'advisor decision may never approve release');

    const cases = runAdvisorGatingCases();
    assert.equal(cases.ok, true, JSON.stringify(cases.registry.errors ?? []));
    assert.equal(cases.total, 17);
    assert.equal(cases.passed, 17);
    for (const testCase of cases.cases) {
      assert.equal(testCase.pass, true, testCase.name);
      assert.equal(testCase.actual.advisory_only, true, testCase.name);
      assert.equal(testCase.actual.release_approval, false, testCase.name);
      assert.equal(schema.advisorDecision(testCase.actual), true, `${testCase.name}: ${errorsText(schema.advisorDecision)}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Synthetic trials, drill report and CLI
// ---------------------------------------------------------------------------
describe('RQ-310 local deterministic synthetic trials and workforce drill', () => {
  let tmp;
  let drill;
  let report;

  before(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), 'armywan-workforce-'));
    drill = await runWorkforceDrill({
      outDir: path.join(tmp, 'rq-310'),
      samplesPerRole: DEFAULT_SAMPLES_PER_ROLE,
      generatedAt: '2027-01-01T00:00:00.000Z',
    });
    report = drill.report;
  });

  after(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  test('drill writes 30 labeled synthetic trial records per role (210 total) and passes every check', () => {
    assert.equal(DEFAULT_SAMPLES_PER_ROLE, 30);
    assert.equal(report.status, 'PASS', JSON.stringify(report.errors));
    assert.equal(report.checks.profiles.ok, true);
    assert.equal(report.checks.profiles.count, 7);
    assert.equal(report.checks.trials.ok, true);
    assert.equal(report.checks.trials.records, 210);
    assert.equal(report.checks.assigned_roles.ok, true);
    assert.equal(report.checks.assigned_roles.error_count, 0);
    assert.equal(report.checks.advisor_gating.ok, true);
    assert.equal(report.checks.advisor_gating.passed, 17);
    assert.equal(report.checks.advisor_gating.total, 17);
    assert.equal(report.checks.release_flags.ok, true);

    assert.equal(report.schema, 'armywan.workforce-drill-report.v1');
    assert.equal(report.rq, 'RQ-310');
    assert.equal(report.sample_count_per_role, 30);
    assert.equal(report.total_trial_records, 210);
    assert.equal(report.evidence_kind, EVIDENCE_KIND);
    assert.equal(report.evidence_kind, 'SYNTHETIC_LOCAL_DETERMINISTIC_FIXTURE_NOT_PROVIDER_BILLING');
    assert.equal(report.synthetic_only, true);
    assert.equal(drill.evidence.length, 7);
    assert.equal(report.errors.length, 0);

    for (const role of REQUIRED_ROLE_IDS) {
      const file = path.join(tmp, 'rq-310', 'trials', `${role}.json`);
      assert.equal(existsSync(file), true, `${role} trial evidence file`);
      const evidence = readJson(file);
      assert.equal(evidence.role, role);
      assert.equal(evidence.sample_count, 30);
      assert.equal(evidence.records.length, 30);
      assert.equal(evidence.records.length, evidence.sample_count);
      assert.equal(evidence.evidence_kind, EVIDENCE_KIND);
      assert.equal(evidence.real_provider_trials, false);
      assert.equal(evidence.real_provider_billing, false);
      assert.match(evidence.fixture_notice, /SYNTHETIC/i);
      assert.match(evidence.fixture_notice, /NOT REAL PROVIDER/i);
      assert.equal(evidence.selection.real_provider_trials_completed, false);
      assert.equal(evidence.selection.production_tier_assigned, false);
      assert.equal(evidence.selection.real_provider_samples_completed, 0);
      assert.equal(evidence.generator, 'tools/workforce-drill.mjs');
    }
    // Report roles remain staging-only.
    for (const role of report.roles) {
      assert.equal(role.display_as_available, false, role.role);
      assert.equal(role.production_available, false, role.role);
      assert.equal(role.availability_reason, 'STAGING_ONLY_NOT_RELEASED', role.role);
      assert.equal(role.unvalidated, false, role.role);
    }
  });

  test('each role evidence validates against the schema and its records meet all five Section 1 targets', () => {
    for (const role of REQUIRED_ROLE_IDS) {
      const evidence = readJson(path.join(tmp, 'rq-310', 'trials', `${role}.json`));
      assert.equal(schema.trialEvidence(evidence), true, `${role}: ${errorsText(schema.trialEvidence)}`);
      assert.equal(validateTrialEvidence(evidence, { role, modelId: evidence.model_id }).ok, true, role);
      for (const record of evidence.records) {
        assert.equal(schema.trialRecord(record), true, `${role}/${record.trial_id}: ${errorsText(schema.trialRecord)}`);
      }
      const agg = evidence.aggregates;
      assert.equal(agg.sample_count, 30);
      assert.equal(agg.quality_records, 30);
      assert.equal(agg.cost_records, 30);
      assert.equal(agg.qa_first_pass_rate, Number((agg.qa_first_pass_count / 30).toFixed(6)));
      assert.ok(agg.qa_first_pass_rate >= 0.8, `${role} QA first-pass rate ${agg.qa_first_pass_rate}`);
      assert.ok(agg.avg_rework_count <= 1, `${role} avg rework ${agg.avg_rework_count}`);
      assert.equal(agg.recovery_success_rate, 1, `${role} recovery success rate`);
      assert.ok(agg.cost_estimate_vs_actual_gap_ratio <= 0.2, `${role} cost gap ${agg.cost_estimate_vs_actual_gap_ratio}`);
      assert.equal(agg.citation_coverage, 1, `${role} citation coverage`);
      assert.equal(evidence.targets.qa_first_pass_rate.observed, agg.qa_first_pass_rate);
      assert.equal(evidence.targets.avg_rework_count.observed, agg.avg_rework_count);
      assert.equal(agg.cost_estimate_vs_actual_gap_ratio, evidence.targets.per_order_cost.observed);
      assert.equal(agg.citation_coverage, evidence.targets.citation_coverage.observed);
      assert.equal(evidence.all_targets_met, true, role);
      assert.ok(Object.values(evidence.targets).every((target) => target.pass === true), role);

      // Quality and cost records are both present and non-trivial, not degenerate all-pass fixtures.
      assert.ok(agg.qa_first_pass_count > 0 && agg.qa_first_pass_count < 30, `${role} first-pass spread`);
      assert.ok(agg.rework_total > 0, `${role} has rework records`);
      assert.ok(agg.recovery_attempted > 0 && agg.recovery_attempted === agg.recovery_succeeded, `${role} recovery exercised`);
      assert.ok(agg.factual_claims_total > 0, `${role} factual claims`);
      assert.ok(agg.avg_rubric_score > agg.avg_initial_rubric_score, `${role} rubric improves`);
      assert.ok(agg.cost_estimate_usd_total > 0 && agg.cost_actual_usd_total > 0, `${role} costs recorded`);
      assert.equal(agg.per_order_cost_estimate_usd, Number((agg.cost_estimate_usd_total / 30).toFixed(6)));
      assert.equal(agg.per_order_cost_actual_usd, Number((agg.cost_actual_usd_total / 30).toFixed(6)));
      assert.ok(agg.avg_latency_ms > 0);
    }
  });

  test('records are synthetic, deterministic, recovery-safe, and never claim real billing', () => {
    const role = 'producer';
    const evidence = readJson(path.join(tmp, 'rq-310', 'trials', `${role}.json`));
    for (const record of evidence.records) {
      assert.equal(record.schema, 'armywan.workforce-trial-record.v1');
      assert.equal(record.role, role);
      assert.equal(record.model_id, 'happywan');
      assert.equal(record.difficulty, 'media_specialist');
      assert.equal(record.modality, 'media');
      assert.equal(record.evidence_kind, EVIDENCE_KIND);
      assert.equal(record.is_real_provider_run, false);
      assert.equal(record.is_billing_record, false);
      assert.equal(record.cost.real_bill, false);
      assert.equal(record.cost.billing_status, 'NOT_BILLED_SYNTHETIC_FIXTURE');
      assert.equal(record.cost.rate_basis, 'SYNTHETIC_PLACEHOLDER_RATES_ARITHMETIC_ONLY_NOT_PROVIDER_PRICING');
      assert.match(record.fixture_hash, /^[a-f0-9]{64}$/);
      if (record.recovery.attempted) {
        assert.equal(record.recovery.succeeded, true);
        assert.equal(record.recovery.checkpoint_hash_matched, true);
        assert.equal(record.recovery.replayed_billed_units, 0, 'recovery must not replay billable units');
      } else {
        assert.equal(record.recovery.succeeded, null);
        assert.equal(record.recovery.replayed_billed_units, null);
      }
      if (record.quality.first_pass) {
        assert.equal(record.quality.rework_count, 0);
        assert.equal(record.quality.initial_rubric_score, record.quality.rubric_score);
      } else {
        assert.ok(record.quality.rework_count >= 1);
        assert.ok(record.quality.rubric_score > record.quality.initial_rubric_score);
      }
      assert.equal(record.citation.covered_claims + record.citation.uncovered_claims, record.citation.factual_claims);
      assert.equal(record.citation.covered_claims, record.citation.sourced_factual_claims + record.citation.labelled_hypotheses);
      assert.equal(record.citation.coverage, 1);
    }

    // Determinism: a fresh run with a different generated_at produces identical records.
    const secondDir = path.join(tmp, 'rq-310-second');
    const second = runWorkforceDrill({
      outDir: secondDir,
      samplesPerRole: 30,
      generatedAt: '2027-02-02T00:00:00.000Z',
    });
    return second.then((again) => {
      assert.equal(again.report.status, 'PASS');
      for (const roleId of REQUIRED_ROLE_IDS) {
        const firstEvidence = readJson(path.join(tmp, 'rq-310', 'trials', `${roleId}.json`));
        const secondEvidence = readJson(path.join(secondDir, 'trials', `${roleId}.json`));
        assert.deepEqual(secondEvidence.records, firstEvidence.records, `${roleId} records must be deterministic`);
        assert.equal(secondEvidence.records_sha256, firstEvidence.records_sha256);
        assert.equal(secondEvidence.fixture_seed, firstEvidence.fixture_seed);
        assert.notEqual(secondEvidence.generated_at, firstEvidence.generated_at);
      }
    });
  });

  test('tampering with trial records or aggregates is detected, including through the registry evidence cross-check', async () => {
    const originalPath = path.join(tmp, 'rq-310', 'trials', 'steward.json');
    const original = readJson(originalPath);

    const tamperedRecord = clone(original);
    tamperedRecord.records[0].quality.rubric_score = 0.1;
    const verdict = validateTrialEvidence(tamperedRecord, { role: 'steward', modelId: tamperedRecord.model_id });
    assert.equal(verdict.ok, false);
    const codes = verdict.errors.map((e) => e.code);
    assert.ok(codes.includes('RECORD_0_FIXTURE_HASH_MISMATCH'), codes.join(','));
    assert.ok(codes.includes('RECORDS_HASH_MISMATCH'), codes.join(','));

    const tamperedAggregate = clone(original);
    tamperedAggregate.aggregates.qa_first_pass_rate = 0.99;
    assert.equal(validateTrialEvidence(tamperedAggregate, { role: 'steward', modelId: 'deepseek-v4.1-flash-1214' }).ok, false);

    // End-to-end: tampered evidence file on disk makes assigned_roles validation fail.
    const tamperedRoot = path.join(tmp, 'rq-310-tampered');
    const { mkdir, cp } = await import('node:fs/promises');
    await mkdir(path.join(tamperedRoot, 'trials'), { recursive: true });
    await cp(path.join(tmp, 'rq-310', 'trials'), path.join(tamperedRoot, 'trials'), { recursive: true });
    await writeFile(path.join(tamperedRoot, 'trials', 'steward.json'), JSON.stringify(tamperedRecord, null, 2), 'utf8');
    const crossCheck = validateAssignedRoles(rawRegistry(), { checkEvidence: true, evidenceRoot: tamperedRoot });
    assert.equal(crossCheck.ok, false);
    assert.ok(crossCheck.errors.some((e) => e.code === 'TRIAL_EVIDENCE_INVALID'), JSON.stringify(crossCheck.errors.map((e) => e.code)));
  });

  test('drill report carries timing, hashes, caveats, and all release flags false', () => {
    assert.equal(report.generated_at, '2027-01-01T00:00:00.000Z');
    assert.ok(report.elapsed_ms >= 0);
    assert.ok(Array.isArray(report.steps) && report.steps.length === 4);
    assert.deepEqual(report.steps.map((s) => s.name), ['profiles', 'trials', 'assigned_roles', 'advisor_gating']);
    assert.ok(report.steps.every((s) => s.status === 'PASS' && typeof s.elapsed_ms === 'number' && s.elapsed_ms >= 0));

    const timing = readJson(path.join(tmp, 'rq-310', 'timing.json'));
    assert.equal(timing.rq, 'RQ-310');
    assert.ok(timing.elapsed_ms >= 0);
    assert.ok(report.elapsed_ms >= timing.elapsed_ms, 'report elapsed covers the timing snapshot');
    assert.equal(timing.trial_records, 210);
    assert.equal(timing.steps.length, 4);

    assert.equal(report.artifacts.length, 11);
    for (const artifact of report.artifacts) {
      const full = path.join(tmp, 'rq-310', artifact.path);
      assert.equal(existsSync(full), true, `artifact ${artifact.path}`);
      const bytes = readFileSync(full);
      assert.equal(artifact.sha256, sha256Hex(bytes), `sha256 ${artifact.path}`);
      assert.equal(artifact.bytes, bytes.length, `bytes ${artifact.path}`);
    }
    assert.ok(report.artifacts.some((a) => a.path === 'timing.json'));
    assert.equal(report.artifacts.filter((a) => a.path.startsWith('trials/')).length, 7);

    assert.ok(report.sources.length >= 12, 'profiles + registry + advisor registry + skills are hashed');
    for (const source of report.sources) {
      assert.match(source.sha256, /^[a-f0-9]{64}$/, source.path);
      assert.equal(existsSync(path.join(ROOT, source.path)), true, `source ${source.path}`);
      assert.equal(source.sha256, sha256Hex(readFileSync(path.join(ROOT, source.path), 'utf8')), `source sha ${source.path}`);
    }

    assert.ok(Array.isArray(report.caveats) && report.caveats.length >= 6);
    const caveats = report.caveats.join(' ');
    assert.match(caveats, /SYNTHETIC/i);
    assert.match(caveats, /no model or provider was called/i);
    assert.match(caveats, /real internal provider samples.*NOT been run/i);
    assert.match(caveats, /production release remain pending/i);

    assert.equal(report.release.production_release, false);
    assert.equal(report.release.models_released, false);
    assert.equal(report.release.real_provider_trials, false);
    assert.equal(report.release.real_provider_billing, false);
    assert.deepEqual(report.release.production_available_roles, []);
    assert.deepEqual(report.release.display_available_roles, []);
    assert.deepEqual(report.checks.release_flags.production_available_roles, []);
    assert.deepEqual(report.checks.release_flags.display_available_roles, []);

    const log = readFileSync(path.join(tmp, 'rq-310', 'run.log'), 'utf8');
    assert.match(log, /\[workforce-drill\] RESULT PASS/);
    assert.match(log, /synthetic=true real_provider_billing=false/);
    assert.match(log, /production_release=false models_released=false production_available_roles=\[\]/);
  });

  test('committed evidence under evidence/v3/rq-310 matches its report hashes and PASS status', () => {
    const committedReportPath = path.join(EVIDENCE_DIR, 'drill-report.json');
    assert.equal(existsSync(committedReportPath), true, 'run tools/workforce-drill.mjs to generate evidence');
    const committed = readJson(committedReportPath);
    assert.equal(committed.status, 'PASS', JSON.stringify(committed.errors));
    assert.equal(committed.rq, 'RQ-310');
    assert.equal(committed.total_trial_records, 210);
    assert.equal(committed.sample_count_per_role, 30);
    assert.equal(committed.checks.release_flags.ok, true);
    assert.equal(committed.artifacts.length, 11);
    for (const artifact of committed.artifacts) {
      const full = path.join(EVIDENCE_DIR, artifact.path);
      assert.equal(existsSync(full), true, `committed artifact ${artifact.path}`);
      const bytes = readFileSync(full);
      assert.equal(artifact.sha256, sha256Hex(bytes), `committed sha256 ${artifact.path}`);
      assert.equal(artifact.bytes, bytes.length, `committed bytes ${artifact.path}`);
    }
    assert.equal(existsSync(path.join(EVIDENCE_DIR, 'run.log')), true);
    for (const role of REQUIRED_ROLE_IDS) {
      const evidence = readJson(path.join(EVIDENCE_DIR, 'trials', `${role}.json`));
      assert.equal(validateTrialEvidence(evidence, { role, modelId: evidence.model_id }).ok, true, `committed ${role}`);
      assert.equal(evidence.real_provider_trials, false);
      assert.equal(evidence.real_provider_billing, false);
    }
  });

  test('drill enforces 20-50 samples per role and the CLI reports PASS and non-zero failures correctly', async () => {
    for (const bad of [TRIAL_SAMPLE_BOUNDS.min - 1, TRIAL_SAMPLE_BOUNDS.max + 1, 0, 20.5]) {
      await assert.rejects(
        () => runWorkforceDrill({ outDir: path.join(tmp, 'bounds'), samplesPerRole: bad }),
        /TRIAL_COUNT_OUT_OF_BOUNDS/,
        `samples=${bad} must be rejected`,
      );
    }

    const run20Dir = path.join(tmp, 'rq-310-20');
    const run20 = await runWorkforceDrill({
      outDir: run20Dir,
      samplesPerRole: 20,
      generatedAt: '2027-01-01T00:00:00.000Z',
    });
    assert.equal(run20.report.status, 'PASS');
    assert.equal(run20.report.total_trial_records, 140);
    for (const evidence of run20.evidence) {
      assert.equal(evidence.sample_count, 20);
      assert.equal(evidence.records.length, 20);
      assert.equal(evidence.all_targets_met, true, evidence.role);
      assert.equal(schema.trialEvidence(evidence), true, `${evidence.role}: ${errorsText(schema.trialEvidence)}`);
    }

    const cliDir = path.join(tmp, 'cli-out');
    const ok = spawnSync(process.execPath, ['tools/workforce-drill.mjs', '--samples', '20', '--out-dir', cliDir], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /RQ-310 workforce drill: PASS/);
    assert.match(ok.stdout, /140 synthetic records, 20\/role/);
    assert.match(ok.stdout, /advisor_gating:\s+PASS \(17\/17 cases, default off\)/);
    assert.equal(existsSync(path.join(cliDir, 'drill-report.json')), true);
    assert.equal(readJson(path.join(cliDir, 'drill-report.json')).total_trial_records, 140);

    const bad = spawnSync(process.execPath, ['tools/workforce-drill.mjs', '--samples', '19', '--out-dir', path.join(tmp, 'cli-bad')], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.notEqual(bad.status, 0, 'out-of-range samples must exit non-zero');
    assert.match(`${bad.stdout}${bad.stderr}`, /TRIAL_COUNT_OUT_OF_BOUNDS/);
    assert.doesNotMatch(bad.stdout, /RESULT PASS|workforce drill: PASS/);

    const help = spawnSync(process.execPath, ['tools/workforce-drill.mjs', '--help'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node tools\/workforce-drill\.mjs/);
  });
});
