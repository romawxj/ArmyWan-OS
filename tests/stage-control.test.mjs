import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPABILITY_GAP_STATES,
  MODEL_BLOCK_CODE,
  advanceCapabilityGap,
  capabilityEscalationMissingFields,
  contentFingerprint,
  evaluateFinalRequirements,
  evaluateModelRoute,
  evaluatePublishGate,
  idempotencyKey,
  readControlDocs,
  transitionPublishState,
  validateCapabilityGap,
  validateHappyWanStagingVerification,
  validateKnowledgeSource,
  validateKnowledgeSourceRegistry,
} from '../integrations/stage-control/control-plane.mjs';

const docs = readControlDocs();
const HASH = `sha256:${'a'.repeat(64)}`;
const NOW = '2026-12-30T10:00:00+08:00';

function source(overrides = {}) {
  return {
    id: 'fixture-product-1',
    category: 'product',
    title: 'Fixture product fact card',
    source: 'fixture://owner-approved-product-card',
    version: '1.0.0',
    owner: 'fixture-owner',
    valid_from: '2026-12-01T00:00:00+08:00',
    valid_to: '2027-12-01T00:00:00+08:00',
    credibility: 'owner-approved fixture for contract tests',
    content_hash: HASH,
    licence_or_authorization: 'test fixture only',
    truth_status: 'VERIFIED',
    ...overrides,
  };
}

function publishFixture() {
  const platform = structuredClone(docs.platforms.platforms.find((p) => p.id === 'wechat_official_account'));
  platform.staging_verified = true;
  platform.status = 'STAGING_VERIFIED_TEST_FIXTURE_ONLY';
  platform.required_scopes = ['fixture.scope'];

  const knowledge = structuredClone(docs.knowledge);
  knowledge.collection_status = 'COLLECTED';
  knowledge.sources = [source()];
  const account = {
    id: 'fixture-account',
    platform: platform.id,
    account_ref: 'fixture-account-ref-not-a-credential',
    secret_ref: 'dsh-secure-store://opaque-fixture-ref',
    status: 'PRESENT_AND_VALID',
    granted_scopes: ['fixture.scope'],
  };
  const baseline = {
    content_baseline_id: 'fixture-baseline-1',
    business_goal: 'contract test only',
    audience: 'fixture audience',
    knowledge_source_ids: ['fixture-product-1'],
    asset_manifest_hash: HASH,
  };
  const variant = {
    platform_variant_id: 'fixture-variant-1',
    platform: platform.id,
    content_baseline_id: baseline.content_baseline_id,
    media_type: 'rich_text_article',
    title: 'Fixture title',
    body: 'Fixture body',
    digest: 'Fixture digest',
    cover_asset_manifest: 'fixture-cover-hash',
  };
  const fingerprint = contentFingerprint(baseline, variant);
  const idem = idempotencyKey({
    platform_id: platform.id,
    account_ref: account.account_ref,
    content_baseline_id: baseline.content_baseline_id,
    platform_variant_id: variant.platform_variant_id,
    fingerprint,
  });
  const request = {
    environment_id: 'staging',
    publication_kind: 'non_public_test',
    platform_id: platform.id,
    account_ref: account.account_ref,
    channel: 'official_wechat_server_api',
    evaluated_at: NOW,
    baseline,
    variant,
    content_fingerprint: fingerprint,
    idempotency_key: idem,
    reviews: {
      factual: { status: 'PASS' },
      brand: { status: 'PASS' },
      copyright: { status: 'PASS' },
      platform: { status: 'PASS' },
    },
    declaration: {
      paid_action: false,
      external_recipient: false,
      notify_subscribers: false,
      public_visibility: false,
    },
    approval: {
      id: 'fixture-approval-1',
      decision: 'ALLOW',
      verification: { status: 'VERIFIED' },
      used: false,
      valid_until: '2026-12-31T00:00:00+08:00',
      scope: {
        environment_id: 'staging',
        platform_id: platform.id,
        baseline_id: baseline.content_baseline_id,
        publication_kind: 'non_public_test',
        account_ref: account.account_ref,
      },
    },
  };
  const context = {
    policy: docs.publishPolicy,
    platforms: [platform],
    accounts: [account],
    knowledge,
    priorDeliveries: [],
  };
  return { platform, knowledge, account, baseline, variant, request, context };
}

test('actual committed model state assigns the verified text model and keeps HappyWan out of planning', () => {
  const text = docs.models.models.find((m) => m.id === 'deepseek-v4.1-flash-1214');
  assert.ok(text);
  assert.equal(text.category, 'text_reasoning');
  assert.equal(text.configured_in_dsh_settings, true);
  assert.equal(text.runtime_verified, true);
  assert.equal(text.supports.text, true);
  assert.equal(text.supports.tool_call, true);
  assert.equal(text.supports.structured_output, true);
  assert.equal(text.supports.video_generation, false);
  assert.equal(docs.models.role_assignments['primary-planner'], 'deepseek-v4.1-flash-1214');
  assert.equal(docs.models.role_assignments['internal-test'], 'deepseek-v4.1-flash-1214');
  const textPlan = evaluateModelRoute('executive_planning', text, docs.capabilities);
  assert.equal(textPlan.code, MODEL_BLOCK_CODE);
  assert.equal(textPlan.reason, 'CONTRACT_MATCH_ONLY_NOT_EXECUTED');
  assert.equal(textPlan.compatible, true);
  assert.equal(textPlan.execution_ready, true);
  const happywan = docs.models.models.find((m) => m.id === 'happywan');
  assert.ok(happywan);
  assert.equal(happywan.category, 'video');
  assert.equal(happywan.supports.function_calling, false);
  assert.equal(happywan.supports.structured_output, false);
  assert.equal(happywan.configured_in_dsh_settings, true);
  assert.equal(happywan.runtime_verified, true);
  assert.equal(happywan.verified_scope.tested_resolution, '480P');
  assert.equal(happywan.verified_scope.wider_use_verified, false);
  assert.deepEqual(happywan.assigned_roles, []);
  assert.equal(docs.models.role_assignments['primary-planner'] === happywan.id, false);
  assert.equal(docs.models.role_assignments['internal-test'] === happywan.id, false);
  const verification = validateHappyWanStagingVerification(docs.happywanVerification);
  assert.equal(verification.accepted, true, verification.errors.join('; '));
  assert.deepEqual(verification.modes, ['i2v', 't2v']);
  const planner = evaluateModelRoute('executive_planning', happywan, docs.capabilities);
  assert.equal(planner.code, MODEL_BLOCK_CODE);
  assert.equal(planner.compatible, false);
  assert.equal(planner.execution_ready, false);
  const department = evaluateModelRoute('department_review', happywan, docs.capabilities);
  assert.equal(department.compatible, false);
  for (const route of docs.capabilities.routes) {
    if (['text_tool_planning', 'text_review'].includes(route.capability_set)) {
      assert.equal(planner.code, MODEL_BLOCK_CODE);
    }
  }
  const video = evaluateModelRoute('short_video', happywan, docs.capabilities);
  assert.equal(video.code, MODEL_BLOCK_CODE);
  assert.equal(video.reason, 'CONTRACT_MATCH_ONLY_NOT_EXECUTED');
  assert.equal(video.execution_ready, true);
});

test('model route requires both capability match and independent configured/runtime health', () => {
  const happywan = structuredClone(docs.models.models.find((m) => m.id === 'happywan'));
  happywan.configured_in_dsh_settings = false;
  happywan.runtime_verified = false;
  const prefix = evaluateModelRoute('short_video', happywan, docs.capabilities);
  assert.equal(prefix.compatible, true);
  assert.equal(prefix.execution_ready, false);
  assert.equal(prefix.code, MODEL_BLOCK_CODE);
  happywan.configured_in_dsh_settings = true;
  const configOnly = evaluateModelRoute('short_video', happywan, docs.capabilities);
  assert.equal(configOnly.compatible, true);
  assert.equal(configOnly.execution_ready, false);
  happywan.runtime_verified = true;
  const healthy = evaluateModelRoute('short_video', happywan, docs.capabilities);
  assert.equal(healthy.compatible, true);
  assert.equal(healthy.execution_ready, true);
  assert.equal(healthy.code, MODEL_BLOCK_CODE);
  assert.equal(healthy.reason, 'CONTRACT_MATCH_ONLY_NOT_EXECUTED');
  assert.equal(evaluateModelRoute('no_such_route', happywan, docs.capabilities).code, 'CAPABILITY_ROUTE_UNKNOWN');
});

test('HappyWan verification fails closed on missing modes, role misuse or invented cost', () => {
  const valid = structuredClone(docs.happywanVerification);
  assert.equal(validateHappyWanStagingVerification(valid).accepted, true);
  const missingMode = structuredClone(valid);
  missingMode.tests = missingMode.tests.filter((x) => x.mode !== 'i2v');
  assert.ok(validateHappyWanStagingVerification(missingMode).errors.includes('MISSING_MODE_I2V'));
  const wrongRole = structuredClone(valid);
  wrongRole.model.assigned_roles = ['internal-test'];
  assert.ok(validateHappyWanStagingVerification(wrongRole).errors.includes('HAPPYWAN_HAS_ASSIGNED_ROLE'));
  const inventedCost = structuredClone(valid);
  inventedCost.tests[0].cost.amount = 1;
  assert.ok(validateHappyWanStagingVerification(inventedCost).errors.includes('t2v:COST_OVERCLAIM_OR_OMISSION'));
  const wrongResolution = structuredClone(valid);
  wrongResolution.tests[1].requested.resolution = '720P';
  assert.ok(validateHappyWanStagingVerification(wrongResolution).errors.includes('i2v:REQUEST_NOT_480P_5S_HAPPYWAN'));
  const external = structuredClone(valid);
  external.external_effects.public_publication_calls = 1;
  assert.ok(validateHappyWanStagingVerification(external).errors.includes('EXTERNAL_USE_OVERCLAIM'));
  const tamperedDocs = structuredClone(docs);
  tamperedDocs.happywanVerification.tests[0].result = 'FAIL';
  const report = evaluateFinalRequirements(tamperedDocs);
  assert.equal(report.configuration_valid, false);
  assert.ok(report.invariant_errors.includes('happywan cannot claim configured/runtime-verified without an accepted staging verification record'));
});

test('missing capability/modality returns MODEL_CAPABILITY_BLOCKED, not silent downgrade', () => {
  const text = {
    category: 'text_reasoning',
    supports: { text: true, tool_call: true, structured_output: false },
    configured_in_dsh_settings: true,
    runtime_verified: true,
  };
  const out = evaluateModelRoute('executive_planning', text, docs.capabilities);
  assert.equal(out.code, MODEL_BLOCK_CODE);
  assert.equal(out.reason, 'REQUIRED_CAPABILITIES_MISSING');
  assert.deepEqual(out.missing, ['structured_output']);
  assert.equal(out.execution_ready, false);
  const wrongCategory = evaluateModelRoute('short_video', text, docs.capabilities);
  assert.equal(wrongCategory.code, MODEL_BLOCK_CODE);
  assert.equal(wrongCategory.reason, 'MODEL_CATEGORY_NOT_ALLOWED');
});

test('proactive capability escalation remains structured and cannot omit its mandatory fields', () => {
  const missing = capabilityEscalationMissingFields({ goal: 'one goal' }, docs.capabilities);
  assert.ok(missing.length >= 7);
  const complete = Object.fromEntries((docs.capabilities.proactive_escalation.required_fields ?? []).map((f) => [f, `fixture ${f}`]));
  assert.deepEqual(capabilityEscalationMissingFields(complete, docs.capabilities), []);
});

test('knowledge validator accepts only valid, truth-ready and unexpired traceable sources', () => {
  assert.deepEqual(validateKnowledgeSource(source(), docs.knowledge, NOW), []);
  assert.ok(validateKnowledgeSource(source({ content_hash: 'md5:abc' }), docs.knowledge, NOW).includes('CONTENT_HASH_NOT_SHA256'));
  assert.ok(validateKnowledgeSource(source({ truth_status: 'UNVERIFIED' }), docs.knowledge, NOW).includes('SOURCE_NOT_TRUTH_READY'));
  assert.ok(validateKnowledgeSource(source({ valid_to: '2026-12-01T00:00:00+08:00' }), docs.knowledge, NOW).includes('SOURCE_EXPIRED'));
  assert.ok(validateKnowledgeSource(source({ category: 'medical-magic' }), docs.knowledge, NOW).includes('UNKNOWN_SOURCE_CATEGORY'));
  const actual = validateKnowledgeSourceRegistry(docs.knowledge, NOW);
  assert.equal(actual.collected, false);
  assert.equal(actual.count, 0);
  const fixture = validateKnowledgeSourceRegistry({ ...docs.knowledge, collection_status: 'COLLECTED', sources: [source()] }, NOW);
  assert.equal(fixture.collected, true);
  assert.equal(fixture.errors.length, 0);
});

test('fingerprint and idempotency helper are deterministic and change with content or route', () => {
  const f = publishFixture();
  assert.match(f.request.content_fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.match(f.request.idempotency_key, /^idem_[0-9a-f]{64}$/);
  assert.equal(contentFingerprint(f.baseline, f.variant), f.request.content_fingerprint);
  const changed = structuredClone(f.variant);
  changed.caption = 'a change in the caption';
  assert.notEqual(contentFingerprint(f.baseline, changed), f.request.content_fingerprint);
  const otherPlatformKey = idempotencyKey({
    platform_id: 'youtube',
    account_ref: f.account.account_ref,
    content_baseline_id: f.baseline.content_baseline_id,
    platform_variant_id: f.variant.platform_variant_id,
    fingerprint: f.request.content_fingerprint,
  });
  assert.notEqual(otherPlatformKey, f.request.idempotency_key);
});

test('publish gate fixture is allowed only as a pure contract result, never as execution evidence', () => {
  const f = publishFixture();
  const out = evaluatePublishGate(f.request, f.context);
  assert.equal(out.allowed, true, out.blockers.join('; '));
  assert.equal(out.code, 'STAGING_DRY_RUN_GATE_CONTRACT_ONLY');
  assert.equal(out.external_network_calls_made, 0);
  assert.equal(out.execution_performed, false);
  assert.equal(out.dry_run_only, true);
  assert.equal(out.policy_version, 1);
});

test('actual platform/account/knowledge registries fail closed with zero real calls', () => {
  const actual = evaluatePublishGate({ environment_id: 'staging', publication_kind: 'non_public_test', platform_id: 'wechat_official_account', channel: 'official_wechat_server_api' }, {
    policy: docs.publishPolicy,
    platforms: docs.platforms,
    accounts: docs.accounts,
    knowledge: docs.knowledge,
  });
  assert.equal(actual.allowed, false);
  for (const expected of [
    'PLATFORM_NOT_VALIDATED_IN_STAGING',
    'CONTENT_BLOCKED_KNOWLEDGE_MISSING',
    'EXPLICIT_VERIFIED_APPROVAL_REQUIRED',
    'IDEMPOTENCY_KEY_MISSING',
  ]) assert.ok(actual.blockers.includes(expected), `missing blocker ${expected}`);
  assert.equal(actual.external_network_calls_made, 0);
  assert.equal(actual.execution_performed, false);
  assert.equal(docs.platforms.integration_assertions.real_platform_calls_made, 0);
  assert.equal(docs.platforms.integration_assertions.real_publications_made, 0);
});

test('gate rejects missing/expired/mismatched/used approvals and public staging attempts', () => {
  const cases = [];
  const noApproval = publishFixture();
  noApproval.request.approval = null;
  cases.push([noApproval, 'EXPLICIT_VERIFIED_APPROVAL_REQUIRED']);
  const expired = publishFixture();
  expired.request.approval.valid_until = '2026-12-29T00:00:00+08:00';
  cases.push([expired, 'APPROVAL_EXPIRED_OR_UNDATED']);
  const scope = publishFixture();
  scope.request.approval.scope.platform_id = 'youtube';
  cases.push([scope, 'APPROVAL_SCOPE_MISMATCH: platform_id']);
  const used = publishFixture();
  used.request.approval.used = true;
  cases.push([used, 'EXPLICIT_VERIFIED_APPROVAL_REQUIRED']);
  const forged = publishFixture();
  forged.request.approval.verification.status = 'UNVERIFIED';
  cases.push([forged, 'EXPLICIT_VERIFIED_APPROVAL_REQUIRED']);
  const stagingPublic = publishFixture();
  stagingPublic.request.publication_kind = 'external_public';
  cases.push([stagingPublic, 'STAGING_EXTERNAL_PUBLISH_FORBIDDEN']);
  for (const [fixture, code] of cases) {
    const out = evaluatePublishGate(fixture.request, fixture.context);
    assert.equal(out.allowed, false);
    assert.ok(out.blockers.includes(code), `expected ${code}, got ${out.blockers.join('; ')}`);
  }
});

test('gate rejects unsafe declarations, missing knowledge, unverified platform and scope gaps', () => {
  const paid = publishFixture();
  paid.request.declaration.paid_action = true;
  let out = evaluatePublishGate(paid.request, paid.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('NON_PUBLIC_PATH_DECLARATION_NOT_SAFE'));
  assert.ok(out.blockers.includes('PAID_ACTION_NOT_IN_APPROVAL'));

  const noKnowledge = publishFixture();
  noKnowledge.context.knowledge = { ...noKnowledge.context.knowledge, collection_status: 'NOT_COLLECTED', sources: [] };
  out = evaluatePublishGate(noKnowledge.request, noKnowledge.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('CONTENT_BLOCKED_KNOWLEDGE_MISSING'));
  assert.ok(out.blockers.includes('KNOWLEDGE_SOURCE_NOT_FOUND: fixture-product-1'));

  const unverified = publishFixture();
  unverified.context.platforms[0].staging_verified = false;
  out = evaluatePublishGate(unverified.request, unverified.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('PLATFORM_NOT_VALIDATED_IN_STAGING'));

  const noScope = publishFixture();
  noScope.context.accounts[0].granted_scopes = [];
  out = evaluatePublishGate(noScope.request, noScope.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('ACCOUNT_SCOPES_MISSING: fixture.scope'));
});

test('gate enforces field and platform limits, browser takeover, fingerprints and idempotency', () => {
  const tooLong = publishFixture();
  tooLong.context.platforms[0].limits = { max_length: { title: 3 } };
  let out = evaluatePublishGate(tooLong.request, tooLong.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('PLATFORM_CONSTRAINT_FAILED: TITLE_TOO_LONG'));

  const publicFetch = publishFixture();
  publicFetch.context.platforms[0].limits = { requires_public_fetchable_media: true };
  publicFetch.request.variant.media_is_sensitive = true;
  out = evaluatePublishGate(publicFetch.request, publicFetch.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('PLATFORM_CONSTRAINT_FAILED: MEDIA_NOT_PUBLICLY_FETCHABLE'));
  assert.ok(out.blockers.includes('PLATFORM_CONSTRAINT_FAILED: SENSITIVE_MEDIA_CANNOT_USE_PUBLIC_FETCH_URL'));

  const browser = publishFixture();
  browser.request.channel = 'controlled_browser_with_human_takeover';
  browser.request.manual_takeover_ack = false;
  out = evaluatePublishGate(browser.request, browser.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('BROWSER_MANUAL_TAKEOVER_NOT_ACKNOWLEDGED'));

  const stale = publishFixture();
  stale.request.variant.title = 'Edited after approval';
  out = evaluatePublishGate(stale.request, stale.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('CONTENT_FINGERPRINT_MISMATCH'));

  const duplicate = publishFixture();
  duplicate.context.priorDeliveries = [{ idempotency_key: duplicate.request.idempotency_key, state: 'PUBLISHED' }];
  out = evaluatePublishGate(duplicate.request, duplicate.context);
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('IDEMPOTENCY_KEY_ALREADY_USED: PUBLISHED'));
});

test('publish transition table rejects skipping or invented transitions', () => {
  assert.equal(transitionPublishState('DRAFT_CREATED', 'READY_FOR_REVIEW', docs.publishPolicy).allowed, true);
  assert.equal(transitionPublishState('SUBMITTED', 'PUBLISHED', docs.publishPolicy).allowed, true);
  assert.equal(transitionPublishState('DRAFT_CREATED', 'PUBLISHED', docs.publishPolicy).allowed, false);
  assert.equal(transitionPublishState('PUBLISHED', 'DRAFT_CREATED', docs.publishPolicy).allowed, false);
  assert.equal(transitionPublishState('INVENTED', 'PUBLISHED', docs.publishPolicy).reason, 'UNKNOWN_STATE');
});

function validGap() {
  return {
    capability_gap_id: 'fixture-gap-1',
    role: 'market',
    missing_capability: 'video generation',
    business_impact: 'fixture only',
    current_evidence: 'contract test only',
    proposed_paths: ['official docs', 'approved connector'],
    risk: 'medium fixture risk',
    requires_founder_action: false,
    status: 'OPEN',
    candidate: {},
    evidence: {},
  };
}

test('capability gaps cannot skip validation and missing evidence stays blocked', () => {
  assert.deepEqual(validateCapabilityGap(validGap()), []);
  assert.ok(validateCapabilityGap({ ...validGap(), risk: '' }).includes('MISSING_RISK'));
  const bad = structuredClone(validGap());
  bad.status = 'OPEN';
  let out = advanceCapabilityGap(bad, 'CLOSED');
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('GAP_TRANSITION_NOT_ALLOWED'));
  assert.equal(out.next_status, 'OPEN');
  assert.equal(out.live_profile_install_performed, false);
  let triage = structuredClone(validGap());
  out = advanceCapabilityGap(triage, 'TRIAGED');
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('TRIAGE_OWNER_AND_DECISION_REQUIRED'));
  triage.owner = 'staging-owner';
  triage.triage_decision = 'research official capability';
  out = advanceCapabilityGap(triage, 'TRIAGED');
  assert.equal(out.allowed, true, out.blockers.join('; '));
  assert.equal(out.candidate_only, true);
  assert.equal(out.live_profile_install_performed, false);
});

test('candidate promoted through isolated, PR and staging evidence only to production candidate', () => {
  const gap = validGap();
  gap.status = 'RESEARCHING';
  gap.official_sources_checked = 'fixture official docs at a recorded version';
  let out = advanceCapabilityGap(gap, 'CANDIDATE_FOUND');
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('CANDIDATE_IDENTITY_LICENCE_TRUST_REQUIRED'));
  gap.candidate = {
    name: 'fixture-candidate',
    source: 'fixture://official-or-reviewed-pr',
    licence_spdx: 'MIT',
    research_priority: 1,
    direct_install_to_live_requested: false,
  };
  out = advanceCapabilityGap(gap, 'CANDIDATE_FOUND');
  assert.equal(out.allowed, true, out.blockers.join('; '));
  gap.status = out.next_status;
  out = advanceCapabilityGap(gap, 'ISOLATED_VALIDATION');
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('ISOLATED_TEST_NOT_PASSED'));
  gap.candidate.isolation_test = { status: 'PASS' };
  gap.candidate.security_review = { status: 'PASS' };
  gap.candidate.permissions_review = { status: 'PASS' };
  gap.candidate.licence_review = { status: 'PASS' };
  gap.candidate.rollback_plan = 'fixture rollback command and expected evidence';
  out = advanceCapabilityGap(gap, 'ISOLATED_VALIDATION');
  assert.equal(out.allowed, true, out.blockers.join('; '));
  gap.status = out.next_status;
  out = advanceCapabilityGap(gap, 'PR_SUBMITTED');
  assert.equal(out.allowed, false);
  assert.ok(out.blockers.includes('VALIDATED_PATCH_REQUIRED'));
  gap.candidate.patch_ref = 'fixture://pr/1';
  out = advanceCapabilityGap(gap, 'PR_SUBMITTED');
  assert.equal(out.allowed, true, out.blockers.join('; '));
  gap.status = out.next_status;
  const evidence = {
    staging_validation: { status: 'PASS' },
    permission_matrix_updated: true,
    audit_evidence_complete: true,
    approval: { status: 'VERIFIED' },
  };
  out = advanceCapabilityGap(gap, 'STAGING_VALIDATED', evidence);
  assert.equal(out.allowed, true, out.blockers.join('; '));
  gap.status = out.next_status;
  out = advanceCapabilityGap(gap, 'PRODUCTION_CANDIDATE', evidence);
  assert.equal(out.allowed, true, out.blockers.join('; '));
  assert.equal(out.candidate_only, true);
  assert.equal(out.live_profile_install_performed, false);
  gap.status = out.next_status;
  out = advanceCapabilityGap(gap, 'CLOSED', evidence);
  assert.equal(out.allowed, true, out.blockers.join('; '));
  assert.equal(CAPABILITY_GAP_STATES.includes('PRODUCTION_CANDIDATE'), true);
});

test('final requirements guard is internally valid but blocked on real evidence and closed release', () => {
  const report = evaluateFinalRequirements();
  assert.equal(report.configuration_valid, true, report.invariant_errors.join('; '));
  assert.equal(report.ready, false);
  assert.equal(report.verdict, 'BLOCKED');
  assert.equal(report.release.production_dispatch_allowed, false);
  assert.equal(report.release.migration_ready, false);
  assert.equal(report.release.external_publish_allowed, false);
  assert.equal(report.release.paid_action_allowed, false);
  assert.equal(report.release.live_profile_switch_allowed, false);
  assert.equal(report.release.founder_signature_verified, false);
  assert.equal(report.counts.happywan_registered, true);
  assert.equal(report.counts.happywan_staging_runtime_verified, true);
  assert.equal(report.counts.happywan_staging_modes_verified, 2);
  assert.equal(report.counts.knowledge_sources, 0);
  assert.equal(report.counts.platforms, 6);
  assert.equal(report.counts.platforms_staging_verified, 0);
  assert.equal(report.counts.active_skill_bindings, 1);
  assert.equal(report.counts.content_preflight_rehearsal_passed, true);
  assert.equal(report.counts.owner_action_cards_waiting_for_owner, 7);
  for (const blocker of [
    'CONTENT_BLOCKED_KNOWLEDGE_MISSING',
    'PLATFORMS_NOT_VALIDATED_IN_STAGING_6',
    'PLATFORM_ACCOUNTS_NOT_VALIDATED_6',
  ]) assert.ok(report.blockers.includes(blocker), `missing blocker ${blocker}`);
  assert.equal(report.blockers.includes('NO_DSH_SKILL_BINDING_COLLECTED'), false);
  assert.equal(report.blockers.includes('SKILL_REGISTRY_IS_CATALOGUE_ONLY'), false);
  assert.equal(report.blockers.includes('CONTENT_PREFLIGHT_REHEARSAL_NOT_VERIFIED'), false);
  assert.equal(report.blockers.includes('HAPPYWAN_NOT_CONFIGURED_OR_RUNTIME_VERIFIED'), false);
  assert.equal(report.blockers.includes('HAPPYWAN_STAGING_VERIFICATION_INCOMPLETE'), false);
  assert.equal(report.blockers.includes('MODEL_ROLE_UNASSIGNED_PRIMARY-PLANNER'), false);
  assert.equal(report.blockers.includes('MODEL_ROLE_UNASSIGNED_INTERNAL-TEST'), false);
  assert.deepEqual(report.evidence_performed_by_this_check, []);
});

test('tampering with a release flag breaks the contract invariant even if everything else is claimed green', () => {
  const tampered = structuredClone(docs);
  tampered.settingsContract.runtime_state.production_dispatch_allowed = true;
  tampered.settingsContract.environment_roles.find((e) => e.id === 'production').accepts_new_business = true;
  const report = evaluateFinalRequirements(tampered);
  assert.equal(report.configuration_valid, false);
  assert.equal(report.ready, false);
  assert.ok(report.invariant_errors.includes('production_dispatch_allowed must remain false'));
  assert.ok(report.invariant_errors.includes('production must not accept business before founder release'));
  assert.equal(report.release.production_dispatch_allowed, false);
});
