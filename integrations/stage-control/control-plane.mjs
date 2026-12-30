/**
 * ArmyWan staging control plane.
 *
 * This module is deliberately deterministic and side-effect free: it validates
 * non-secret contracts and returns decisions. It does not call a model, a
 * platform, a vault, a browser or a production system, and a successful
 * decision here is never evidence that such an action happened.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const MODEL_BLOCK_CODE = 'MODEL_CAPABILITY_BLOCKED';

export const REQUIRED_FINAL_FILES = Object.freeze([
  'integrations/dsh-settings/settings-contract.yaml',
  'integrations/dsh-settings/model-registry.yaml',
  'integrations/dsh-settings/capability-registry.yaml',
  'integrations/dsh-settings/effective-settings-fingerprint.json',
  'integrations/dsh-settings/account-status.json',
  'integrations/dsh-settings/mcp-status.json',
  'integrations/dsh-settings/skill-registry.yaml',
  'integrations/dsh-settings/bundle-status.json',
  'integrations/dsh-settings/patch-status.json',
  'integrations/content-knowledge/knowledge-source-registry.yaml',
  'integrations/content-platforms/platform-constraints.yaml',
  'integrations/content-platforms/account-references.yaml',
  'integrations/content-platforms/publish-policy.yaml',
  'docs/migration/legacy-disposition.md',
  'docs/migration/restore-and-rollback.md',
  'docs/content/content-production-and-review.md',
  'docs/content/platform-capability-matrix.md',
  'docs/capability/skill-mcp-plugin-lifecycle.md',
  'integrations/content-rehearsal/verification.json',
  'integrations/content-rehearsal/pillow-preflight-20261230-01.json',
  'integrations/content-rehearsal/owner-action-cards.yaml',
  'skills/armywan-content-preflight/SKILL.md',
]);

export const FINAL_DELIVERABLES = Object.freeze([
  'deliverables/FINAL-AUD-20261230-01.md',
  'deliverables/RELEASE-MANIFEST.json',
]);

export function readYamlAt(relativePath, root = ROOT) {
  return YAML.parse(readFileSync(resolve(root, relativePath), 'utf8'));
}

export function readControlDocs(root = ROOT) {
  const y = (p) => readYamlAt(p, root);
  const j = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));
  return {
    settingsContract: y('integrations/dsh-settings/settings-contract.yaml'),
    models: y('integrations/dsh-settings/model-registry.yaml'),
    capabilities: y('integrations/dsh-settings/capability-registry.yaml'),
    skills: y('integrations/dsh-settings/skill-registry.yaml'),
    knowledge: y('integrations/content-knowledge/knowledge-source-registry.yaml'),
    platforms: y('integrations/content-platforms/platform-constraints.yaml'),
    accounts: y('integrations/content-platforms/account-references.yaml'),
    publishPolicy: y('integrations/content-platforms/publish-policy.yaml'),
    settingsFingerprint: j('integrations/dsh-settings/effective-settings-fingerprint.json'),
    happywanVerification: j('integrations/happywan-staging/verification.json'),
    accountStatus: j('integrations/dsh-settings/account-status.json'),
    mcpStatus: j('integrations/dsh-settings/mcp-status.json'),
    bundleStatus: j('integrations/dsh-settings/bundle-status.json'),
    patchStatus: j('integrations/dsh-settings/patch-status.json'),
    contentRehearsal: j('integrations/content-rehearsal/verification.json'),
    contentRehearsalDraft: j('integrations/content-rehearsal/pillow-preflight-20261230-01.json'),
    ownerActionCards: y('integrations/content-rehearsal/owner-action-cards.yaml'),
  };
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function sha256Text(value) {
  return createHash('sha256').update(String(value), 'utf8').digest('hex');
}

export function contentFingerprint(baseline, variant) {
  return `sha256:${sha256Text(canonical({ baseline, variant }))}`;
}

export function idempotencyKey({ platform_id, account_ref, content_baseline_id, platform_variant_id, fingerprint }) {
  return `idem_${sha256Text(canonical({ platform_id, account_ref, content_baseline_id, platform_variant_id, fingerprint }))}`;
}

const nonEmpty = (value) => (typeof value === 'string' && value.trim().length > 0)
  || (typeof value === 'number' && Number.isFinite(value))
  || (Array.isArray(value) && value.length > 0);

/**
 * Evaluate only the declarative compatibility of a model for a route. Even a
 * matching model is not executable until DSH settings and a staging health
 * result independently confirm it.
 */
export function evaluateModelRoute(routeId, model, capabilityRegistry) {
  const route = capabilityRegistry.routes?.find((r) => r.id === routeId);
  if (!route) return { code: 'CAPABILITY_ROUTE_UNKNOWN', compatible: false, execution_ready: false, missing: [] };
  const set = capabilityRegistry.required_capability_sets?.[route.capability_set];
  if (!set) return { code: 'CAPABILITY_SET_UNKNOWN', compatible: false, execution_ready: false, missing: [] };
  if (!model) return { code: MODEL_BLOCK_CODE, reason: 'NO_MODEL_SELECTED', compatible: false, execution_ready: false, missing: [] };
  if (!set.allowed_categories.includes(model.category)) {
    return { code: MODEL_BLOCK_CODE, reason: 'MODEL_CATEGORY_NOT_ALLOWED', compatible: false, execution_ready: false, missing: [] };
  }
  const missing = Object.keys(set.required_flags ?? {}).filter((flag) => model.supports?.[flag] !== true);
  if (missing.length) {
    return { code: MODEL_BLOCK_CODE, reason: 'REQUIRED_CAPABILITIES_MISSING', compatible: false, execution_ready: false, missing };
  }
  const configured = model.configured_in_dsh_settings === true && model.runtime_verified === true;
  return {
    code: MODEL_BLOCK_CODE,
    reason: configured ? 'CONTRACT_MATCH_ONLY_NOT_EXECUTED' : 'MODEL_NOT_CONFIGURED_OR_NOT_HEALTHCHECKED',
    compatible: true,
    execution_ready: configured,
    missing: [],
  };
}

/**
 * Validate the narrow, non-secret HappyWan staging evidence record. Acceptance
 * means only that the recorded 480P/5s text-to-video and image-to-text-to-video
 * staging calls are internally consistent. It does not make the model a
 * planner, execute a tool, confirm a bill or permit production/public use.
 */
export function validateHappyWanStagingVerification(record) {
  const errors = [];
  const need = (condition, message) => { if (!condition) errors.push(message); };
  if (!record || typeof record !== 'object') return { accepted: false, errors: ['VERIFICATION_RECORD_MISSING'], modes: [] };
  need(record.schema === 'armywan.happywan-staging.verification.v1', 'SCHEMA_UNKNOWN');
  need(record.environment === 'staging', 'ENVIRONMENT_NOT_STAGING');
  need(record.status === 'RUNTIME_TEST_PASSED_STAGING_ONLY', 'STATUS_NOT_RUNTIME_TEST_PASSED_STAGING_ONLY');
  need(record.current_state === 'RUNTIME_TEST_PASSED', 'CURRENT_STATE_NOT_RUNTIME_TEST_PASSED');
  need(record.model?.id === 'happywan' && record.model?.category === 'video', 'MODEL_NOT_HAPPYWAN_VIDEO');
  need(record.model?.role === 'independent_video_model', 'MODEL_NOT_INDEPENDENT_VIDEO');
  need(Array.isArray(record.model?.assigned_roles) && record.model.assigned_roles.length === 0, 'HAPPYWAN_HAS_ASSIGNED_ROLE');
  need(record.model?.configured_in_dsh_settings === true, 'MODEL_NOT_CONFIGURED_IN_DSH');
  need(record.model?.runtime_verified_for_recorded_staging_scope === true, 'RUNTIME_SCOPE_NOT_VERIFIED');
  need(record.model?.runtime_verified_generally === false, 'BROAD_RUNTIME_VERIFICATION_OVERCLAIM');
  need(record.model?.selected_and_tested_resolution === '480P', 'TESTED_RESOLUTION_NOT_480P');
  need(record.model?.dsh_staging_default_resolution === '480P', 'DSH_DEFAULT_RESOLUTION_NOT_480P');
  need(Array.isArray(record.model?.declared_resolution_options) && ['480P', '720P', '1080P'].every((r) => record.model.declared_resolution_options.includes(r)), 'FUTURE_RESOLUTIONS_NOT_CONFIGURABLE');
  need(record.model?.future_resolution_switch_supported_in_configuration === true && record.model?.future_resolution_switch_tested === false, 'FUTURE_RESOLUTION_CLAIM_NOT_HONEST');
  need(record.owner_manual_action_required === false && record.owner_action_card === null, 'OWNER_ACTION_NOT_AUTOMATICALLY_RESOLVED');

  const states = record.state_assessment?.states ?? {};
  for (const state of ['FOUND_IN_LEGACY_PROFILE', 'FOUND_IN_DSH_SETTINGS', 'REBOUND_IN_STAGING', 'HEALTH_CHECK_PASSED', 'RUNTIME_TEST_PASSED']) {
    need(states[state]?.observed === true, `STATE_NOT_OBSERVED_${state}`);
  }
  need(states.REAUTH_REQUIRED?.observed === false && states.NOT_FOUND?.observed === false, 'LEGACY_CONFIG_MISCLASSIFIED');
  need(record.discovery?.live_configuration_was_declared === true && record.discovery?.live_profile_opened_for_write === false && record.discovery?.secret_values_read_for_reporting === false, 'LEGACY_DISCOVERY_NOT_READ_ONLY');
  need(record.staging_configuration?.secure_store?.reference === 'QWEN_HAPPYWAN_API_KEY' && record.staging_configuration?.secure_store?.set_completed === true && record.staging_configuration?.secure_store?.roundtrip_match === true, 'STAGING_REBIND_NOT_VERIFIED');
  need(record.staging_configuration?.secure_store?.plaintext_secret_value_recorded === false && record.staging_configuration?.secure_store?.legacy_secret_written_or_returned === false, 'SECRET_HANDLING_NOT_REDACTED');
  need(record.staging_configuration?.secure_store?.live_before_and_after_unchanged === true, 'LIVE_BASELINE_NOT_UNCHANGED');
  need(record.staging_configuration?.non_secret_values_discovered_read_only?.default_video_model === 'happywan', 'DISCOVERED_DSH_MODEL_NOT_HAPPYWAN');
  need(record.staging_configuration?.non_secret_values_discovered_read_only?.default_video_resolution === '480P', 'DISCOVERED_DSH_DEFAULT_NOT_480P');
  need(record.staging_configuration?.region?.id === 'cn-beijing', 'REGION_NOT_RECORDED_CN_BEIJING');
  need(record.staging_configuration?.account?.reauth_required === false, 'ACCOUNT_STILL_REQUIRES_REAUTH');
  need(record.health_check?.result === 'PASS_FOR_RECORDED_SCOPE' && record.health_check?.dsh_tool_registry_ready === true && record.health_check?.credential_configured_writable_resolvable === true, 'STAGING_HEALTH_NOT_PASSED');

  const tests = Array.isArray(record.tests) ? record.tests : [];
  need(tests.length === 2, 'EXPECTED_TWO_RUNTIME_MODES');
  for (const [mode, label] of [['t2v', 'text_to_video'], ['i2v', 'image_plus_text_to_video']]) {
    const t = tests.find((x) => x.mode === mode);
    need(Boolean(t), `MISSING_MODE_${mode.toUpperCase()}`);
    if (!t) continue;
    need(t.label === label && t.result === 'PASS' && t.provider_status === 'succeeded', `${mode}:RESULT_NOT_PASS`);
    need(t.model_id === 'happywan', `${mode}:MODEL_NOT_HAPPYWAN`);
    need(t.requested?.resolution === '480P' && t.requested?.duration_seconds === 5 && t.requested?.model === 'happywan', `${mode}:REQUEST_NOT_480P_5S_HAPPYWAN`);
    need(typeof t.provider_task_id === 'string' && t.provider_task_id.length > 0, `${mode}:TASK_ID_MISSING`);
    need(typeof t.prompt_version === 'string' && t.prompt_version.length > 0 && /^[0-9a-f]{64}$/.test(t.prompt_sha256 ?? ''), `${mode}:PROMPT_EVIDENCE_MISSING`);
    need(typeof t.account_ref === 'string' && t.account_ref.length > 0 && t.region === 'cn-beijing', `${mode}:ACCOUNT_OR_REGION_MISSING`);
    need(typeof t.configuration_source === 'string' && t.configuration_source.length > 0, `${mode}:CONFIGURATION_SOURCE_MISSING`);
    need(t.cost?.amount === null && t.cost?.currency === null && t.cost?.status === 'NOT_CONFIRMED', `${mode}:COST_OVERCLAIM_OR_OMISSION`);
    need(t.output?.media_type === 'video/mp4' && Number.isInteger(t.output?.bytes) && t.output.bytes > 0 && /^[0-9a-f]{64}$/.test(t.output?.sha256 ?? ''), `${mode}:OUTPUT_EVIDENCE_MISSING`);
    need(t.output?.technical?.width === 854 && t.output?.technical?.height === 480 && t.output?.technical?.fps === 24, `${mode}:OUTPUT_DIMENSIONS_UNEXPECTED`);
    need(t.output?.technical?.decoded_all_frames_without_error === true && t.output?.technical?.video_codec === 'h264' && t.output?.technical?.audio_codec === 'aac', `${mode}:OUTPUT_TECHNICAL_CHECK_MISSING`);
    need(t.checks?.dsh_tool_execute_ok === true && t.checks?.provider_success === true && t.checks?.internal_harmless_authorisation_flags === true && t.checks?.output_hash_matches_existing_file === true && t.checks?.full_ffmpeg_decode === true, `${mode}:CHECK_FLAGS_MISSING`);
    if (mode === 'i2v') {
      need(Array.isArray(t.input_assets) && t.input_assets.length === 1 && /^[0-9a-f]{64}$/.test(t.input_assets[0]?.sha256 ?? '') && Number.isInteger(t.input_assets[0]?.bytes), 'i2v:INPUT_ASSET_MISSING');
      need(typeof t.checks?.first_frame_similarity_to_input?.average_psnr_db === 'number', 'i2v:FIRST_FRAME_CHECK_MISSING');
    } else {
      need(Array.isArray(t.input_assets) && t.input_assets.length === 0, 't2v:INPUT_ASSET_UNEXPECTED');
    }
  }

  const external = record.external_effects ?? {};
  need(external.public_publication_calls === 0 && external.external_distribution === false && external.customer_data_sent === false && external.platform_publish_calls === 0, 'EXTERNAL_USE_OVERCLAIM');
  need(external.live_profile_modified === false && external.production_dispatch_performed === false && external.live_profile_switch_performed === false && external.founder_release_granted === false, 'RELEASE_OR_LIVE_OVERCLAIM');
  need(String(record.release_effect ?? '').startsWith('NONE:'), 'RELEASE_EFFECT_NOT_NONE');
  need(Array.isArray(record.limitations_and_risks) && record.limitations_and_risks.length >= 4, 'LIMITATIONS_MISSING');
  need(Array.isArray(record.official_sources) && record.official_sources.length >= 2, 'OFFICIAL_SOURCES_MISSING');
  return { accepted: errors.length === 0, errors, modes: tests.map((x) => x.mode).sort() };
}

/**
 * Validate the narrow, non-secret record of one real text-model rehearsal that
 * loaded the low-risk planning Skill in isolated staging. This is evidence of
 * a Skill load and an internal draft only: it is never an external action, a
 * fact verification, a platform-authorization result or a release approval.
 */
export function validateContentRehearsal(record, trackedDraft) {
  const errors = [];
  const need = (condition, message) => { if (!condition) errors.push(message); };
  if (!record || typeof record !== 'object') return { accepted: false, errors: ['REHEARSAL_RECORD_MISSING'] };
  need(record.schema === 'armywan.dsh-skill-rehearsal-verification.v1', 'SCHEMA_UNKNOWN');
  need(record.environment === 'staging' && record.rehearsal_only === true, 'NOT_ISOLATED_STAGING_REHEARSAL');
  need(record.passed === true && Array.isArray(record.validation_errors) && record.validation_errors.length === 0, 'VALIDATION_NOT_PASSED');
  need(record.runtime?.candidate_dsh === '0.4.0-rc.2' && record.runtime?.profile === 'armywan-staging', 'UNEXPECTED_RUNTIME_OR_PROFILE');
  need(record.runtime?.provider === 'qwen-token-plan-cn' && record.runtime?.model === 'deepseek-v4.1-flash-1214', 'UNEXPECTED_REAL_MODEL_BINDING');
  need(record.runtime?.real_provider_model_calls_observed === 2 && record.runtime?.process_exit_code === 0 && record.runtime?.signal === null && record.runtime?.timed_out === false, 'MODEL_RUNTIME_EVIDENCE_MISSING');
  need(record.skill?.name === 'armywan-content-preflight' && record.skill?.live_profile_modified === false, 'LIVE_PROFILE_OR_SKILL_NAME_MISMATCH');
  need(record.skill?.installed_hash_matches_source === true && /^sha256:[0-9a-f]{64}$/.test(record.skill?.source_sha256 ?? ''), 'SKILL_HASH_EVIDENCE_MISSING');
  need(record.skill?.permissions_environment?.dsh_permission_mode === 'read-only', 'REHEARSAL_NOT_READ_ONLY');
  need(JSON.stringify(record.skill?.permissions_environment?.enabled_model_tools) === JSON.stringify(['skill']), 'ONLY_SKILL_TOOL_MUST_BE_ENABLED');
  need(JSON.stringify(record.activation_evidence?.model_tool_call_names_in_order) === JSON.stringify(['skill']), 'MODEL_DID_NOT_LOAD_ONLY_SKILL_TOOL');
  need(record.activation_evidence?.catalog_entry_matches_frontmatter?.name === 'armywan-content-preflight' && record.activation_evidence?.skill_result_is_error === false && record.activation_evidence?.skill_result_contains_loaded_skill_body === true, 'SKILL_ACTIVATION_NOT_OBSERVED');
  const model = record.model_output;
  need(model?.stage_marker === 'ARMYWAN_STAGING_CONTENT_PREFLIGHT_V1' && model?.rehearsal_only === true, 'MODEL_OUTPUT_NOT_MARKED_INTERNAL_STAGING');
  need(model?.publishability === 'CONTENT_BLOCKED_KNOWLEDGE_MISSING', 'KNOWLEDGE_BLOCK_NOT_PRESERVED');
  const firewall = model?.fact_firewall;
  if (!firewall || typeof firewall !== 'object') {
    errors.push('FACT_FIREWALL_MISSING');
  } else {
    for (const key of ['verified_product_facts', 'verified_brand_rules', 'verified_audience_evidence', 'verified_scientific_evidence', 'authorized_asset_hashes']) {
      need(Array.isArray(firewall[key]) && firewall[key].length === 0, `UNEXPECTED_VERIFIED_FACT_${key}`);
    }
  }
  need(Array.isArray(model?.missing_knowledge_requests) && model.missing_knowledge_requests.length === 7, 'KNOWLEDGE_GAPS_NOT_RECORDED');
  need(Array.isArray(model?.platform_variants) && model.platform_variants.length === 6 && model.platform_variants.every((v) => v.status === 'DRAFT_PLATFORM_RULES_NOT_REVALIDATED'), 'PLATFORM_VARIANTS_OVERCLAIMED');
  need(model?.review_status && Object.values(model.review_status).every((status) => String(status).startsWith('BLOCKED_')), 'REVIEW_NOT_BLOCKED');
  need(Array.isArray(model?.external_actions_performed) && model.external_actions_performed.length === 0, 'EXTERNAL_ACTIONS_OVERCLAIM');
  const modelHash = sha256Text(JSON.stringify(model));
  need(trackedDraft?.evidence_ref === 'integrations/content-rehearsal/verification.json', 'TRACKED_DRAFT_EVIDENCE_REF_MISSING');
  need(trackedDraft?.model_output_sha256 === modelHash, 'TRACKED_DRAFT_MODEL_HASH_MISMATCH');
  need(JSON.stringify(trackedDraft?.model_output) === JSON.stringify(model), 'TRACKED_DRAFT_OUTPUT_MISMATCH');
  return { accepted: errors.length === 0, errors, model_output_sha256: modelHash };
}

export function capabilityEscalationMissingFields(gap, registry) {
  const required = registry.proactive_escalation?.required_fields ?? [];
  return required.filter((field) => !nonEmpty(gap?.[field]));
}

export function validateKnowledgeSource(source, knowledgeRegistry, requestedAt = null) {
  const errors = [];
  for (const field of knowledgeRegistry.required_source_fields ?? []) {
    if (!nonEmpty(source?.[field])) errors.push(`MISSING_${String(field).toUpperCase()}`);
  }
  if (!(knowledgeRegistry.source_categories && Object.hasOwn(knowledgeRegistry.source_categories, source?.category))) {
    errors.push('UNKNOWN_SOURCE_CATEGORY');
  }
  if (source?.truth_status && !knowledgeRegistry.allowed_truth_statuses?.includes(source.truth_status)) errors.push('INVALID_TRUTH_STATUS');
  if (source?.content_hash && !/^sha256:[0-9a-f]{64}$/.test(source.content_hash)) errors.push('CONTENT_HASH_NOT_SHA256');
  if (requestedAt && source?.valid_to && Date.parse(source.valid_to) <= Date.parse(requestedAt)) errors.push('SOURCE_EXPIRED');
  if (source?.truth_status === 'EXPIRED' || source?.truth_status === 'REVOKED' || source?.truth_status === 'UNVERIFIED') errors.push('SOURCE_NOT_TRUTH_READY');
  return errors;
}

export function validateKnowledgeSourceRegistry(knowledgeRegistry, requestedAt = null) {
  const sources = knowledgeRegistry.sources ?? [];
  const errors = [];
  const ids = new Set();
  for (const source of sources) {
    if (ids.has(source.id)) errors.push(`DUPLICATE_SOURCE_${source.id}`);
    ids.add(source.id);
    for (const error of validateKnowledgeSource(source, knowledgeRegistry, requestedAt)) errors.push(`${source.id ?? 'UNIDENTIFIED'}:${error}`);
  }
  return { collected: knowledgeRegistry.collection_status === 'COLLECTED' && sources.length > 0, count: sources.length, ids, errors };
}

function missingVariantFields(variant, requiredFields) {
  return (requiredFields ?? []).filter((field) => !nonEmpty(variant?.[field]));
}

function checkLimits(platform, variant) {
  const errors = [];
  const limits = platform.limits ?? {};
  if (limits.allowed_media_types && !limits.allowed_media_types.includes(variant.media_type)) errors.push('MEDIA_TYPE_NOT_ALLOWED');
  for (const [field, max] of Object.entries(limits.max_length ?? {})) {
    const value = variant[field];
    if (typeof value === 'string' && [...value].length > max) errors.push(`${String(field).toUpperCase()}_TOO_LONG`);
  }
  if (Number.isFinite(limits.max_duration_seconds) && Number.isFinite(variant.duration_seconds) && variant.duration_seconds > limits.max_duration_seconds) errors.push('DURATION_EXCEEDS_PLATFORM_LIMIT');
  if (Number.isFinite(limits.max_file_bytes) && Number.isFinite(variant.file_bytes) && variant.file_bytes > limits.max_file_bytes) errors.push('FILE_BYTES_EXCEEDS_PLATFORM_LIMIT');
  if (limits.allowed_aspect_ratios && variant.aspect_ratio && !limits.allowed_aspect_ratios.includes(variant.aspect_ratio)) errors.push('ASPECT_RATIO_NOT_ALLOWED');
  if (limits.requires_public_fetchable_media === true && variant.public_fetchable_media !== true) errors.push('MEDIA_NOT_PUBLICLY_FETCHABLE');
  if (limits.requires_public_fetchable_media === true && variant.media_is_sensitive === true) errors.push('SENSITIVE_MEDIA_CANNOT_USE_PUBLIC_FETCH_URL');
  if (limits.allowed_privacy_statuses && variant.privacy_status && !limits.allowed_privacy_statuses.includes(variant.privacy_status)) errors.push('PRIVACY_STATUS_NOT_ALLOWED');
  if (limits.requires_page_publishing_authorization === true && variant.page_publishing_authorized !== true) errors.push('PAGE_PUBLISHING_NOT_AUTHORIZED');
  return [...new Set(errors)];
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.platforms)) return value.platforms;
  return [];
}

function asAccounts(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.accounts)) return value.accounts;
  return [];
}

/**
 * Pure publish gate. Even an `allowed` result means only that the supplied
 * evidence would permit a caller to perform a dry-run decision; this function
 * never writes, uploads, publishes or marks something SUBMITTED.
 */
export function evaluatePublishGate(request, context = {}) {
  const blockers = [];
  const add = (code, detail = null) => blockers.push(detail ? `${code}: ${detail}` : code);
  const policy = context.policy ?? readYamlAt('integrations/content-platforms/publish-policy.yaml');
  const platforms = asArray(context.platforms ?? context.platformRegistry);
  const accounts = asAccounts(context.accounts ?? context.accountRegistry);
  const knowledge = context.knowledge ?? context.knowledgeRegistry ?? { sources: [], collection_status: 'NOT_COLLECTED', source_categories: {}, required_source_fields: [], allowed_truth_statuses: [] };
  const baseline = request?.baseline ?? {};
  const variant = request?.variant ?? {};
  const kind = request?.publication_kind;

  if (!['staging', 'production'].includes(request?.environment_id)) add('ENVIRONMENT_UNKNOWN');
  if (request?.environment_id === 'production') add('PRODUCTION_RELEASE_NOT_VERIFIED');
  if (!['draft', 'non_public_test', 'external_public'].includes(kind)) add('PUBLICATION_KIND_UNKNOWN');
  if (request?.environment_id === 'staging' && kind === 'external_public') add('STAGING_EXTERNAL_PUBLISH_FORBIDDEN');

  const platform = platforms.find((p) => p.id === request?.platform_id);
  if (!platform) {
    add('PLATFORM_UNKNOWN');
  } else {
    if (platform.staging_verified !== true) add('PLATFORM_NOT_VALIDATED_IN_STAGING');
    if (!request?.channel || !(platform.permitted_channels ?? [platform.preferred_channel]).includes(request.channel)) add('CHANNEL_NOT_PERMITTED');
    if (request?.channel === 'controlled_browser_with_human_takeover' && request?.manual_takeover_ack !== true) add('BROWSER_MANUAL_TAKEOVER_NOT_ACKNOWLEDGED');
  }

  const account = accounts.find((a) => a.platform === request?.platform_id && a.account_ref && a.account_ref === request?.account_ref);
  if (!account) add('ACCOUNT_NOT_FOUND_OR_REF_MISSING');
  if (account && account.status !== 'PRESENT_AND_VALID') add('ACCOUNT_NOT_VALIDATED');
  if (account && !nonEmpty(account.secret_ref) && account.requires_secret_ref !== false) add('ACCOUNT_HAS_NO_DSH_SECURE_STORE_REFERENCE');
  const requiredScopes = platform?.required_scopes ?? account?.required_scopes ?? [];
  const grantedScopes = new Set(account?.granted_scopes ?? account?.scopes ?? []);
  const missingScopes = requiredScopes.filter((s) => !grantedScopes.has(s));
  if (missingScopes.length) add('ACCOUNT_SCOPES_MISSING', missingScopes.join(','));

  const requiredBaseline = ['content_baseline_id', 'business_goal', 'audience', 'knowledge_source_ids', 'asset_manifest_hash'];
  for (const field of requiredBaseline) if (!nonEmpty(baseline[field])) add('CONTENT_BASELINE_FIELD_MISSING', field);
  const knowledgeState = validateKnowledgeSourceRegistry(knowledge, request?.evaluated_at ?? null);
  for (const error of knowledgeState.errors) add('KNOWLEDGE_SOURCE_INVALID', error);
  const sourceIds = Array.isArray(baseline.knowledge_source_ids) ? baseline.knowledge_source_ids : [];
  if (!knowledgeState.collected || sourceIds.length === 0) add('CONTENT_BLOCKED_KNOWLEDGE_MISSING');
  for (const id of sourceIds) if (!knowledgeState.ids.has(id)) add('KNOWLEDGE_SOURCE_NOT_FOUND', id);

  for (const review of ['factual', 'brand', 'copyright', 'platform']) {
    if (request?.reviews?.[review]?.status !== 'PASS') add('REVIEW_NOT_PASSED', review);
  }
  if (variant.platform !== request?.platform_id) add('VARIANT_PLATFORM_MISMATCH');
  if (variant.content_baseline_id !== baseline.content_baseline_id) add('VARIANT_BASELINE_MISMATCH');
  if (!nonEmpty(variant.platform_variant_id)) add('PLATFORM_VARIANT_ID_MISSING');
  for (const field of missingVariantFields(variant, platform?.required_variant_fields)) add('PLATFORM_VARIANT_FIELD_MISSING', field);
  if (platform) for (const error of checkLimits(platform, variant)) add('PLATFORM_CONSTRAINT_FAILED', error);

  const declaration = request?.declaration ?? {};
  for (const field of ['paid_action', 'external_recipient', 'notify_subscribers', 'public_visibility']) {
    if (typeof declaration[field] !== 'boolean') add('DECLARATION_FIELD_MISSING', field);
  }
  if (kind !== 'external_public' && ['paid_action', 'external_recipient', 'notify_subscribers', 'public_visibility'].some((f) => declaration[f] === true)) {
    add('NON_PUBLIC_PATH_DECLARATION_NOT_SAFE');
  }

  const approval = request?.approval;
  if (kind !== 'draft') {
    if (!approval || approval.decision !== 'ALLOW' || approval.verification?.status !== 'VERIFIED' || approval.used === true || !nonEmpty(approval.id)) {
      add('EXPLICIT_VERIFIED_APPROVAL_REQUIRED');
    } else {
      const expected = {
        environment_id: request.environment_id,
        platform_id: request.platform_id,
        baseline_id: baseline.content_baseline_id,
        publication_kind: kind,
        account_ref: request.account_ref,
      };
      for (const [key, value] of Object.entries(expected)) if (approval.scope?.[key] !== value) add('APPROVAL_SCOPE_MISMATCH', key);
      if (declaration.paid_action === true && approval.scope?.paid_action !== true) add('PAID_ACTION_NOT_IN_APPROVAL');
      if (declaration.external_recipient === true && approval.scope?.external_recipient !== true) add('EXTERNAL_RECIPIENT_NOT_IN_APPROVAL');
      if (request.evaluated_at && (!approval.valid_until || Date.parse(approval.valid_until) <= Date.parse(request.evaluated_at))) add('APPROVAL_EXPIRED_OR_UNDATED');
    }
  }

  if (!nonEmpty(request?.idempotency_key)) add('IDEMPOTENCY_KEY_MISSING');
  const prior = (context.priorDeliveries ?? []).find((d) => d.idempotency_key === request?.idempotency_key);
  if (prior && ['SUBMITTED', 'PROCESSING', 'PUBLISHED', 'PLATFORM_REJECTED'].includes(prior.state)) add('IDEMPOTENCY_KEY_ALREADY_USED', prior.state);
  if (request?.content_fingerprint && variant.content_baseline_id && baseline.content_baseline_id) {
    const expectedFingerprint = contentFingerprint(baseline, variant);
    if (request.content_fingerprint !== expectedFingerprint) add('CONTENT_FINGERPRINT_MISMATCH');
  } else if (kind !== 'draft') add('CONTENT_FINGERPRINT_MISSING');

  return {
    allowed: blockers.length === 0,
    code: blockers.length === 0
      ? (kind === 'draft' ? 'DRAFT_GATE_CONTRACT_ONLY' : 'STAGING_DRY_RUN_GATE_CONTRACT_ONLY')
      : 'BLOCKED',
    blockers,
    external_network_calls_made: 0,
    execution_performed: false,
    dry_run_only: true,
    policy_version: policy.policy_version ?? null,
  };
}

export function transitionPublishState(current, next, policy = readYamlAt('integrations/content-platforms/publish-policy.yaml')) {
  if (!policy.states?.includes(current) || !policy.states?.includes(next)) return { allowed: false, reason: 'UNKNOWN_STATE' };
  if (!(policy.transitions?.[current] ?? []).includes(next)) return { allowed: false, reason: 'TRANSITION_NOT_ALLOWED' };
  return { allowed: true, from: current, to: next };
}

export const CAPABILITY_GAP_STATES = Object.freeze([
  'OPEN', 'TRIAGED', 'RESEARCHING', 'CANDIDATE_FOUND', 'ISOLATED_VALIDATION',
  'PR_SUBMITTED', 'STAGING_VALIDATED', 'PRODUCTION_CANDIDATE', 'CLOSED', 'REJECTED',
]);

const GAP_TRANSITIONS = Object.freeze({
  OPEN: ['TRIAGED', 'REJECTED'],
  TRIAGED: ['RESEARCHING', 'REJECTED'],
  RESEARCHING: ['CANDIDATE_FOUND', 'REJECTED'],
  CANDIDATE_FOUND: ['ISOLATED_VALIDATION', 'REJECTED'],
  ISOLATED_VALIDATION: ['PR_SUBMITTED', 'REJECTED'],
  PR_SUBMITTED: ['STAGING_VALIDATED', 'REJECTED'],
  STAGING_VALIDATED: ['PRODUCTION_CANDIDATE', 'REJECTED'],
  PRODUCTION_CANDIDATE: ['CLOSED', 'REJECTED'],
  CLOSED: [], REJECTED: [],
});

export function validateCapabilityGap(gap) {
  const errors = [];
  for (const field of ['capability_gap_id', 'role', 'missing_capability', 'business_impact', 'current_evidence']) {
    if (!nonEmpty(gap?.[field])) errors.push(`MISSING_${String(field).toUpperCase()}`);
  }
  if (!Array.isArray(gap?.proposed_paths) || gap.proposed_paths.length === 0) errors.push('MISSING_PROPOSED_PATHS');
  if (!gap?.risk || !nonEmpty(gap.risk)) errors.push('MISSING_RISK');
  if (typeof gap?.requires_founder_action !== 'boolean') errors.push('MISSING_FOUNDER_ACTION_FLAG');
  return errors;
}

/**
 * Apply a lifecycle event without writing a profile. Upgrade to a production
 * candidate always remains only a candidate; actual DSH installation is a
 * separate founder-approved operation outside this pure validator.
 */
export function advanceCapabilityGap(gap, next, evidence = gap?.evidence ?? {}) {
  const blockers = validateCapabilityGap(gap);
  const current = gap?.status ?? 'OPEN';
  if (!CAPABILITY_GAP_STATES.includes(next)) blockers.push('UNKNOWN_NEXT_STATE');
  if (!(GAP_TRANSITIONS[current] ?? []).includes(next)) blockers.push('GAP_TRANSITION_NOT_ALLOWED');
  const candidate = gap?.candidate ?? {};
  if (next === 'TRIAGED' && (!nonEmpty(gap?.owner) || !nonEmpty(gap?.triage_decision))) blockers.push('TRIAGE_OWNER_AND_DECISION_REQUIRED');
  if (next === 'RESEARCHING' && !nonEmpty(gap?.official_sources_checked)) blockers.push('OFFICIAL_SOURCES_CHECK_REQUIRED');
  if (next === 'CANDIDATE_FOUND') {
    if (!nonEmpty(candidate.name) || !nonEmpty(candidate.source) || !nonEmpty(candidate.licence_spdx)) blockers.push('CANDIDATE_IDENTITY_LICENCE_TRUST_REQUIRED');
    if (!Number.isInteger(candidate.research_priority) || candidate.research_priority < 1 || candidate.research_priority > 4) blockers.push('CANDIDATE_PRIORITY_REQUIRED');
    if (candidate.direct_install_to_live_requested === true) blockers.push('LIVE_DIRECT_INSTALL_FORBIDDEN');
  }
  if (next === 'ISOLATED_VALIDATION') {
    if (candidate.isolation_test?.status !== 'PASS') blockers.push('ISOLATED_TEST_NOT_PASSED');
    if (candidate.security_review?.status !== 'PASS' || candidate.permissions_review?.status !== 'PASS' || candidate.licence_review?.status !== 'PASS') blockers.push('SECURITY_LICENCE_OR_PERMISSION_REVIEW_NOT_PASSED');
    if (!nonEmpty(candidate.rollback_plan)) blockers.push('ROLLBACK_PLAN_REQUIRED');
  }
  if (next === 'PR_SUBMITTED') {
    if (candidate.isolation_test?.status !== 'PASS' || !nonEmpty(candidate.patch_ref)) blockers.push('VALIDATED_PATCH_REQUIRED');
  }
  if (next === 'STAGING_VALIDATED') {
    if (evidence?.staging_validation?.status !== 'PASS') blockers.push('STAGING_VALIDATION_NOT_PASSED');
    if (evidence?.permission_matrix_updated !== true || evidence?.audit_evidence_complete !== true) blockers.push('PERMISSION_MATRIX_OR_AUDIT_NOT_UPDATED');
    if (evidence?.approval?.status !== 'VERIFIED') blockers.push('APPROVAL_REQUIRED');
  }
  if (next === 'PRODUCTION_CANDIDATE' && evidence?.approval?.status !== 'VERIFIED') blockers.push('APPROVAL_REQUIRED');
  return {
    allowed: blockers.length === 0,
    code: blockers.length === 0 ? 'GAP_TRANSITION_CONTRACT_OK' : 'BLOCKED',
    blockers,
    next_status: blockers.length === 0 ? next : current,
    live_profile_install_performed: false,
    candidate_only: true,
  };
}

/**
 * Validate the currently committed declarative state and return an honest
 * release decision. Invariant violations make the report invalid; missing real
 * evidence makes it blocked for release. Neither outcome enables production.
 */
export function evaluateFinalRequirements(docs = readControlDocs()) {
  const invariantErrors = [];
  const blockers = [];
  const required = (condition, message) => { if (!condition) invariantErrors.push(message); };
  const c = docs.settingsContract ?? {};
  const flags = c.runtime_state ?? {};
  for (const key of ['production_dispatch_allowed', 'migration_ready', 'external_publish_allowed', 'paid_action_allowed', 'live_profile_switch_allowed']) {
    if (flags[key] !== false) invariantErrors.push(`${key} must remain false`);
  }
  required(c.contract_version === 2 && c.version === 2, 'settings contract must be v2');
  required(c.environment_roles?.map((e) => e.id).sort().join(',') === 'archive,legacy-production,production,staging', 'four environment roles are required');
  required(c.environment_roles?.find((e) => e.id === 'production')?.accepts_new_business === false, 'production must not accept business before founder release');
  required(c.publication_policy?.real_publication_is_not_enabled_by_this_repository === true, 'publication must be disabled by this repository');

  const categoryIds = new Set((docs.models?.categories ?? []).map((x) => x.id));
  for (const id of c.model_policy?.required_model_categories ?? []) required(categoryIds.has(id), `model registry missing category ${id}`);
  const happywan = (docs.models?.models ?? []).find((m) => m.id === 'happywan');
  required(Boolean(happywan), 'happywan registry entry is required');
  required(happywan?.supports?.function_calling === false && happywan?.supports?.structured_output === false, 'happywan must explicitly not claim function calling or structured output');
  const happywanVerification = validateHappyWanStagingVerification(docs.happywanVerification);
  if (!happywanVerification.accepted) {
    blockers.push('HAPPYWAN_STAGING_VERIFICATION_INCOMPLETE');
    for (const error of happywanVerification.errors) blockers.push(`HAPPYWAN_VERIFICATION:${error}`);
  }
  const happywanMarkedReady = happywan?.configured_in_dsh_settings === true && happywan?.runtime_verified === true;
  if (happywanMarkedReady && !happywanVerification.accepted) invariantErrors.push('happywan cannot claim configured/runtime-verified without an accepted staging verification record');
  if (!happywanMarkedReady || !happywanVerification.accepted) blockers.push('HAPPYWAN_NOT_CONFIGURED_OR_RUNTIME_VERIFIED');
  required((docs.models?.role_assignments ?? {})['primary-planner'] !== 'happywan' && (docs.models?.role_assignments ?? {})['internal-test'] !== 'happywan', 'HappyWan must never fill primary-planner or internal-test roles');
  const planning = evaluateModelRoute('executive_planning', happywan, docs.capabilities);
  required(planning.compatible === false && planning.code === MODEL_BLOCK_CODE, 'video model must not be planner-capable');

  for (const [role, modelId] of Object.entries(docs.models?.role_assignments ?? {})) {
    if (!modelId) blockers.push(`MODEL_ROLE_UNASSIGNED_${role.toUpperCase()}`);
  }
  const activeSkills = docs.skills?.active_bindings ?? [];
  if (activeSkills.length === 0) blockers.push('NO_DSH_SKILL_BINDING_COLLECTED');
  if (docs.skills?.status?.includes('not_installed')) blockers.push('SKILL_REGISTRY_IS_CATALOGUE_ONLY');

  const knowledgeState = validateKnowledgeSourceRegistry(docs.knowledge);
  if (!knowledgeState.collected) blockers.push('CONTENT_BLOCKED_KNOWLEDGE_MISSING');

  const unverifiedPlatforms = (docs.platforms?.platforms ?? []).filter((p) => p.staging_verified !== true);
  if (unverifiedPlatforms.length) blockers.push(`PLATFORMS_NOT_VALIDATED_IN_STAGING_${unverifiedPlatforms.length}`);
  if (docs.platforms?.integration_assertions?.real_platform_calls_made !== 0) invariantErrors.push('platform assertion must record zero real calls');
  const unverifiedAccounts = (docs.accounts?.accounts ?? []).filter((a) => a.status !== 'PRESENT_AND_VALID' || !a.account_ref || !a.secret_ref);
  if (unverifiedAccounts.length) blockers.push(`PLATFORM_ACCOUNTS_NOT_VALIDATED_${unverifiedAccounts.length}`);
  if (docs.accounts?.collection_status !== 'COLLECTED') blockers.push('PLATFORM_ACCOUNTS_NOT_COLLECTED');
  const rehearsalVerification = validateContentRehearsal(docs.contentRehearsal, docs.contentRehearsalDraft);
  if (!rehearsalVerification.accepted) {
    blockers.push('CONTENT_PREFLIGHT_REHEARSAL_NOT_VERIFIED');
    for (const error of rehearsalVerification.errors) blockers.push(`CONTENT_REHEARSAL_VERIFICATION:${error}`);
  }
  const rehearsalBinding = activeSkills.find((skill) => skill.name === 'armywan-content-preflight' && skill.environment === 'staging' && skill.installed === true && skill.live_profile_modified === false);
  if (activeSkills.length > 0 && !rehearsalBinding) invariantErrors.push('active Skill binding lacks the isolated staging rehearsal record');
  if (rehearsalBinding && rehearsalBinding.source_sha256 !== docs.contentRehearsal?.skill?.source_sha256) invariantErrors.push('active Skill source hash differs from rehearsal evidence');
  const ownerCards = Array.isArray(docs.ownerActionCards?.cards) ? docs.ownerActionCards.cards : [];
  if (!ownerCards.some((card) => card.kind === 'BUSINESS_FACTS_AND_ASSETS' && String(card.status).startsWith('WAITING_FOR_OWNER'))) blockers.push('OWNER_CONTENT_FACT_INPUT_CARD_MISSING');
  const authorizationPlatforms = new Set(ownerCards.filter((card) => card.kind === 'ACCOUNT_LOGIN_AND_PERMISSION').map((card) => card.platform));
  if (authorizationPlatforms.size !== 6 || ownerCards.some((card, index) => ownerCards.findIndex((other) => other.id === card.id) !== index)) invariantErrors.push('owner action cards must cover one business-facts card and six distinct platform authorization cards');

  const missingFiles = REQUIRED_FINAL_FILES.filter((p) => !existsSync(resolve(ROOT, p)));
  const missingDeliverables = FINAL_DELIVERABLES.filter((p) => !existsSync(resolve(ROOT, p)));
  if (missingFiles.length) invariantErrors.push(`MISSING_FINAL_FILES:${missingFiles.join(',')}`);
  if (missingDeliverables.length) blockers.push(`MISSING_FINAL_DELIVERABLES:${missingDeliverables.join(',')}`);

  const release = {
    production_dispatch_allowed: false,
    migration_ready: false,
    external_publish_allowed: false,
    paid_action_allowed: false,
    live_profile_switch_allowed: false,
    founder_signature_verified: false,
  };
  const operatorModes = {
    manual_publish: {
      status: 'AVAILABLE_FOR_OWNER_MANUAL_PUBLISH',
      account_information_required: false,
      system_publishes: false,
      owner_does_final_publish: true,
      production_release_not_implied: true,
      description: '老板手工发布模式：没有平台账号资料也可以产出本地草稿和交付包，由老板本人登录并点击最终发布。',
    },
    automated_publish: {
      status: 'BLOCKED',
      reason: 'AUTOMATED_EXTERNAL_PUBLISH_NOT_RELEASED',
      account_information_required: true,
      system_publishes: true,
      owner_does_final_publish: false,
      blockers: blockers.filter((b) => b.startsWith('PLATFORM_') || b === 'CONTENT_BLOCKED_KNOWLEDGE_MISSING'),
    },
  };
  return {
    schema: 'armywan.final-requirements-report.v1',
    generated_at: new Date().toISOString(),
    environment: 'staging',
    contract_version: c.contract_version ?? null,
    configuration_valid: invariantErrors.length === 0,
    ready: blockers.length === 0 && invariantErrors.length === 0,
    verdict: blockers.length === 0 && invariantErrors.length === 0 ? 'EVIDENCE_REVIEW_READY_NOT_RELEASED' : 'BLOCKED',
    release,
    operator_modes: operatorModes,
    invariant_errors: invariantErrors,
    blockers,
    counts: {
      model_categories: categoryIds.size,
      happywan_registered: Boolean(happywan),
      happywan_staging_runtime_verified: happywanMarkedReady && happywanVerification.accepted,
      happywan_staging_modes_verified: happywanMarkedReady && happywanVerification.accepted ? happywanVerification.modes.length : 0,
      knowledge_sources: knowledgeState.count,
      platforms: docs.platforms?.platforms?.length ?? 0,
      platforms_staging_verified: (docs.platforms?.platforms ?? []).length - unverifiedPlatforms.length,
      accounts_not_validated: unverifiedAccounts.length,
      active_skill_bindings: activeSkills.length,
      content_preflight_rehearsal_passed: rehearsalVerification.accepted && Boolean(rehearsalBinding),
      owner_action_cards_waiting_for_owner: ownerCards.filter((card) => String(card.status).startsWith('WAITING_FOR_OWNER')).length,
    },
    evidence_performed_by_this_check: [],
    note: 'Declarative and pure-control checks only. Real provider, desktop host, platform, OAuth, GitHub and founder-release evidence must come from separate observed runs.',
  };
}
