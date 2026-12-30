import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { validateContentRehearsal } from '../integrations/stage-control/control-plane.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (relativePath) => readFileSync(resolve(ROOT, relativePath), 'utf8');
const readJson = (relativePath) => JSON.parse(read(relativePath));
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const verification = readJson('integrations/content-rehearsal/verification.json');
const draft = readJson('integrations/content-rehearsal/pillow-preflight-20261230-01.json');
const model = verification.model_output;
const skill = read('skills/armywan-content-preflight/SKILL.md');
const skillsRegistry = YAML.parse(read('integrations/dsh-settings/skill-registry.yaml'));
const knowledgeRegistry = YAML.parse(read('integrations/content-knowledge/knowledge-source-registry.yaml'));
const ownerCards = YAML.parse(read('integrations/content-rehearsal/owner-action-cards.yaml'));

test('rehearsal is a passed real-model staging record, not a release grant', () => {
  assert.equal(verification.environment, 'staging');
  assert.equal(verification.rehearsal_only, true);
  assert.equal(verification.passed, true);
  assert.deepEqual(verification.validation_errors, []);
  assert.equal(verification.runtime.candidate_dsh, '0.4.0-rc.2');
  assert.equal(verification.runtime.profile, 'armywan-staging');
  assert.equal(verification.runtime.provider, 'qwen-token-plan-cn');
  assert.equal(verification.runtime.model, 'deepseek-v4.1-flash-1214');
  assert.equal(verification.runtime.real_provider_model_calls_observed, 2);
  assert.equal(verification.runtime.process_exit_code, 0);
});

test('model actually loaded the Skill and every invoked tool was skill', () => {
  assert.equal(verification.activation_evidence.catalog_entry_matches_frontmatter.name, 'armywan-content-preflight');
  assert.deepEqual(verification.activation_evidence.model_tool_call_names_in_order, ['skill']);
  assert.equal(verification.activation_evidence.skill_result_is_error, false);
  assert.equal(verification.activation_evidence.skill_result_contains_loaded_skill_body, true);
  assert.equal(verification.skill.permissions_environment.dsh_permission_mode, 'read-only');
  assert.deepEqual(verification.skill.permissions_environment.enabled_model_tools, ['skill']);
  assert.equal(verification.skill.installed_to, 'var/armywan-staging-20261230/home/skills/armywan-content-preflight/SKILL.md');
  assert.equal(verification.skill.live_profile_modified, false);
  assert.equal(verification.skill.installed_hash_matches_source, true);
});

test('evidence and Skill hashes bind the tracked record to its inputs', () => {
  const skillHash = `sha256:${sha256(skill)}`;
  assert.equal(skillHash, verification.skill.source_sha256);
  assert.equal(skillHash, skillsRegistry.active_bindings[0].source_sha256);
  assert.equal(draft.evidence_ref, 'integrations/content-rehearsal/verification.json');
  assert.equal(draft.model_output_sha256, sha256(JSON.stringify(model)));
  assert.equal(draft.model_output_sha256, 'f1140cbcd8383d49b1ca66819b01b796db5b20d723c281ae350e96c77c449dd2');
  assert.deepEqual(draft.model_output, model);
});

test('Skill reproduced the strict staged preflight without asserting facts', () => {
  assert.equal(model.stage_marker, 'ARMYWAN_STAGING_CONTENT_PREFLIGHT_V1');
  assert.equal(model.rehearsal_only, true);
  assert.equal(model.publishability, 'CONTENT_BLOCKED_KNOWLEDGE_MISSING');
  assert.equal(model.brief.verbatim, '我想做一个智能睡眠抱枕的视频，重点是让消费者产生共鸣并愿意传播。');
  assert.deepEqual(Object.keys(model.fact_firewall).sort(), [
    'authorized_asset_hashes',
    'verified_audience_evidence',
    'verified_brand_rules',
    'verified_product_facts',
    'verified_scientific_evidence',
  ]);
  for (const value of Object.values(model.fact_firewall)) assert.deepEqual(value, []);
  assert.ok(model.directions.length >= 3 && model.directions.length <= 5);
  assert.equal(model.directions.some((direction) => direction.id === model.recommended_direction.direction_id), true);
  assert.equal(model.missing_knowledge_requests.length, 7);
  assert.equal(model.platform_variants.length, 6);
  for (const variant of model.platform_variants) assert.equal(variant.status, 'DRAFT_PLATFORM_RULES_NOT_REVALIDATED');
  for (const review of Object.values(model.review_status)) assert.match(review, /^BLOCKED_/);
  assert.deepEqual(model.external_actions_performed, []);
});

test('tracked Skill binding describes only the verified isolated staging use', () => {
  assert.equal(skillsRegistry.registry_version, 2);
  assert.equal(skillsRegistry.active_bindings.length, 1);
  const binding = skillsRegistry.active_bindings[0];
  assert.equal(binding.name, 'armywan-content-preflight');
  assert.equal(binding.environment, 'staging');
  assert.equal(binding.installed, true);
  assert.equal(binding.installed_scope, 'isolated_staging_profile_home_only');
  assert.equal(binding.live_profile_modified, false);
  assert.equal(binding.production_install_or_release_granted, false);
  assert.equal(binding.model_assistant_messages_observed, 2);
  assert.equal(binding.model_skill_tool_calls_observed, 1);
  assert.equal(skillsRegistry.status.includes('not_installed'), false);
});

test('knowledge gap requests remain unverified requests, never facts', () => {
  assert.equal(knowledgeRegistry.collection_status, 'NOT_COLLECTED');
  assert.equal(knowledgeRegistry.verified_source_count, 0);
  assert.deepEqual(knowledgeRegistry.sources, []);
  assert.equal(knowledgeRegistry.pending_sources.length, 7);
  const categories = new Set(knowledgeRegistry.pending_sources.map((pending) => pending.category));
  assert.deepEqual(categories, new Set(['product', 'brand', 'audience', 'evidence', 'business_goal', 'asset', 'platform_rule']));
  for (const pending of knowledgeRegistry.pending_sources) {
    assert.equal(pending.status, 'NOT_COLLECTED');
    assert.equal(pending.verified_claim, null);
    assert.ok(pending.request_to_owner.length > 0);
  }
  assert.equal(knowledgeRegistry.rehearsal_context.review_result, 'CONTENT_BLOCKED_KNOWLEDGE_MISSING');
  assert.equal(knowledgeRegistry.rehearsal_context.verified_facts_available, 0);
});

test('owner action cards cover business facts and all six platform authorizations only', () => {
  assert.equal(ownerCards.audience, 'founder_boss_only');
  assert.equal(ownerCards.cards.length, 7);
  assert.equal(ownerCards.cards.filter((card) => card.kind === 'BUSINESS_FACTS_AND_ASSETS').length, 1);
  const authCards = ownerCards.cards.filter((card) => card.kind === 'ACCOUNT_LOGIN_AND_PERMISSION');
  assert.deepEqual(authCards.map((card) => card.platform).sort(), ['Douyin', 'Instagram', 'TikTok', 'WeChat', 'Xiaohongshu', 'YouTube']);
  for (const card of ownerCards.cards) {
    assert.match(card.status, /^WAITING_FOR_OWNER/);
    assert.ok(card.owner_simply_do.length > 0);
    assert.ok(card.dsh_settings_location.length > 0);
    assert.ok(card.fees.length > 0);
    assert.ok(card.dsh_will_automatically_continue_after_owner_input?.length > 0 || card.dsh_will_automatically_continue_after_authorization?.length > 0);
  }
  for (const card of authCards) assert.equal(card.external_publish_allowed, false);
  assert.deepEqual(ownerCards.not_yet_required_cards.find((card) => card.id === 'OWNER-HAPPYWAN-REAUTH').status, 'NOT_REQUIRED_CURRENT_REBIND_AND_STAGING_RUNTIME_TESTS_VERIFIED');
  assert.deepEqual(ownerCards.not_yet_required_cards.find((card) => card.id === 'OWNER-FINAL-PUBLISH-APPROVAL').status, 'NOT_REQUESTED_CONTENT_NOT_READY');
});

test('the pure requirements guard rejects a rehearsed fact or a tampered draft as evidence', () => {
  const accepted = validateContentRehearsal(verification, draft);
  assert.equal(accepted.accepted, true, accepted.errors.join('; '));
  const inventedFact = structuredClone(verification);
  inventedFact.model_output.fact_firewall.verified_product_facts.push('invented claim');
  assert.equal(validateContentRehearsal(inventedFact, draft).accepted, false);
  const alteredDraft = structuredClone(draft);
  alteredDraft.model_output.review_status.factual = 'APPROVED';
  assert.equal(validateContentRehearsal(verification, alteredDraft).accepted, false);
});
