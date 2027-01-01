/**
 * RQ-310 assigned_roles validation and resolution.
 *
 * The workforce layer is STAGING ONLY in this release: every role may resolve
 * to its staging model, but no role may be displayed as available and no model
 * may be released. Since docs/v5/model-routing-plan.md §6 all seven role
 * bindings are demoted to binding_status UNVALIDATED: the local synthetic
 * trials are kept as fixtures only and never promote a binding. Historical
 * runtime smoke facts stay on the model rows; formal dispatch requires the
 * registry routing dispatch_ready gate. No role is shown as available, and
 * media generation stays behind the paid budget gate with local/free-first
 * routing.
 */
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import {
  ADVISOR_IDS,
  ADVISOR_TRIGGERS,
  ASSIGNED_ROLES_POLICY_SCHEMA,
  ASSIGNED_ROLES_SCHEMA,
  EVIDENCE_KIND,
  REQUIRED_ROLE_IDS,
  isNonEmptyString,
  isPlainObject,
} from './constants.mjs';
import { WORKFORCE_ROOT, MODEL_REGISTRY_PATH } from './profiles.mjs';
import { validateTrialEvidence } from './trials.mjs';

/**
 * Per-role binding requirements derived from RQ-310 and the Section 4 matrix.
 * `strong` -> deepseek-v4.1-flash-1214; `mid` -> same provider (not yet
 * cost-validated, so only production release stays blocked);
 * `media_specialist` -> happywan; `deterministic_first` -> deterministic tools
 * first, then an independent text judge on deepseek.
 */
export const ROLE_BINDING_SPECS = Object.freeze({
  steward: Object.freeze({
    modality: 'text_reasoning',
    difficulty: 'strong',
    model_category: 'text_reasoning',
    required_capabilities: Object.freeze(['text', 'tool_call', 'structured_output']),
    routing_strategy: 'single_strong_model',
  }),
  engineer: Object.freeze({
    modality: 'text_reasoning',
    difficulty: 'strong',
    model_category: 'text_reasoning',
    required_capabilities: Object.freeze(['text', 'tool_call', 'structured_output']),
    routing_strategy: 'single_strong_model',
  }),
  researcher: Object.freeze({
    modality: 'text_reasoning',
    difficulty: 'mid',
    model_category: 'text_reasoning',
    required_capabilities: Object.freeze(['text', 'structured_output']),
    routing_strategy: 'cheap_first_escalate_on_failure',
  }),
  screenwriter: Object.freeze({
    modality: 'text_reasoning',
    difficulty: 'mid',
    model_category: 'text_reasoning',
    required_capabilities: Object.freeze(['text', 'structured_output']),
    routing_strategy: 'single_mid_model',
  }),
  producer: Object.freeze({
    modality: 'media',
    difficulty: 'media_specialist',
    model_category: 'video',
    required_capabilities: Object.freeze(['video_generation']),
    allowed_categories: Object.freeze(['video', 'image', 'speech_audio']),
    disallowed_capabilities: Object.freeze(['function_calling', 'structured_output']),
    routing_strategy: 'local_free_first_then_budget_gated_paid',
  }),
  qa: Object.freeze({
    modality: 'hybrid_deterministic_text',
    difficulty: 'deterministic_first',
    model_category: 'text_reasoning',
    required_capabilities: Object.freeze(['text', 'structured_output']),
    routing_strategy: 'deterministic_checks_then_independent_text_judge',
  }),
  accountant: Object.freeze({
    modality: 'text_reasoning',
    difficulty: 'strong',
    model_category: 'text_reasoning',
    required_capabilities: Object.freeze(['text', 'structured_output']),
    routing_strategy: 'single_strong_model',
  }),
});

export const QA_DETERMINISTIC_CHECKS = Object.freeze([
  'ffprobe',
  'frame_sampling',
  'audio_loudness',
  'subtitle_coverage',
  'schema_validation',
]);

/**
 * Read the shared model registry as YAML. Throws on read/parse failure; callers
 * (CLI) report that as a hard drill failure.
 */
export function loadModelRegistry({ registryPath = MODEL_REGISTRY_PATH } = {}) {
  const text = fs.readFileSync(registryPath, 'utf8');
  const registry = YAML.parse(text);
  if (!isPlainObject(registry)) throw new Error('model-registry.yaml did not parse to a mapping');
  return registry;
}

const sameSet = (actual, expected) =>
  Array.isArray(actual) && actual.length === expected.length && expected.every((item) => actual.includes(item));

function readProfileId(filePath) {
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (!match) return null;
    const parsed = YAML.parse(match[1]);
    return isPlainObject(parsed) ? parsed.id : null;
  } catch {
    return null;
  }
}

function displayReason(entry, model, policy) {
  if (!model) return 'MODEL_NOT_FOUND';
  const modelStatus = String(model.status ?? '');
  if (model.runtime_verified !== true || /UNVALIDATED/i.test(modelStatus)) {
    return 'MODEL_UNVALIDATED_OR_NOT_RUNTIME_VERIFIED';
  }
  const policyStatus = String(policy?.status ?? '');
  const releasedRoles = Array.isArray(policy?.production_available_roles) ? policy.production_available_roles : [];
  if (
    entry?.production_available !== true
    || /NOT_RELEASED/i.test(modelStatus)
    || /NOT_RELEASED/i.test(policyStatus)
    || !releasedRoles.includes(entry?.role ?? '')
  ) {
    return 'STAGING_ONLY_NOT_RELEASED';
  }
  return 'PRODUCTION_AVAILABLE';
}

/**
 * Resolve each assigned role against its model. `display_as_available` is the
 * only flag UI/CLI may use to advertise a role; it is false for every current
 * staging role and always false for an UNVALIDATED model.
 */
export function resolveAssignedRoles(registry, { root = WORKFORCE_ROOT } = {}) {
  const roles = isPlainObject(registry?.assigned_roles) ? registry.assigned_roles : {};
  const models = Array.isArray(registry?.models) ? registry.models : [];
  const policy = registry?.assigned_roles_policy ?? {};
  return REQUIRED_ROLE_IDS.filter((role) => isPlainObject(roles[role])).map((role) => {
    const entry = { ...roles[role], role };
    const model = models.find((candidate) => candidate?.id === entry.model) ?? null;
    const unvalidated = !model
      || model.runtime_verified !== true
      || /UNVALIDATED/i.test(String(model.status ?? ''));
    const reason = displayReason(entry, model, policy);
    const profilePath = isNonEmptyString(entry.profile) ? path.join(root, entry.profile) : null;
    return {
      role,
      title: entry.title ?? null,
      model_id: entry.model ?? null,
      difficulty: entry.difficulty ?? null,
      modality: entry.modality ?? null,
      model_category: model?.category ?? null,
      model_status: model?.status ?? null,
      runtime_verified: model?.runtime_verified === true,
      unvalidated,
      staging_selectable: Boolean(model) && !unvalidated,
      binding_production_available: entry.production_available === true,
      display_as_available: reason === 'PRODUCTION_AVAILABLE',
      availability_reason: reason,
      profile_exists: profilePath ? fs.existsSync(profilePath) : false,
    };
  });
}

/**
 * Validate the top-level assigned_roles block, policy, baseline role_assignments,
 * and optionally the per-role trial evidence files.
 *
 * @param {object} registry parsed model-registry
 * @param {{root?: string, evidenceRoot?: string, checkEvidence?: boolean}} options
 *   evidenceRoot lets a drill validate freshly generated trials from a custom
 *   output directory: registry paths `evidence/v3/rq-310/...` are mapped onto
 *   evidenceRoot. By default paths resolve under root (the repo).
 */
export function validateAssignedRoles(registry, {
  root = WORKFORCE_ROOT,
  evidenceRoot = null,
  checkEvidence = false,
} = {}) {
  const errors = [];
  const push = (code, message, extra = {}) => errors.push({ code, message, ...extra });

  if (!isPlainObject(registry)) {
    return {
      ok: false,
      errors: [{ code: 'REGISTRY_INVALID', message: 'model-registry must be a mapping' }],
      counts: { assigned_roles: 0, models: 0 },
      roles: [],
      policy: null,
      baseline: null,
    };
  }

  const models = Array.isArray(registry.models) ? registry.models : [];
  const roles = registry.assigned_roles;
  const policy = registry.assigned_roles_policy;
  const modelById = new Map(models.filter(isPlainObject).map((model) => [model.id, model]));

  if (!isPlainObject(roles)) {
    push('ASSIGNED_ROLES_MISSING', 'top-level assigned_roles mapping is required');
  } else {
    const keys = Object.keys(roles);
    for (const role of REQUIRED_ROLE_IDS) {
      if (!Object.hasOwn(roles, role)) push('ASSIGNED_ROLE_MISSING', `assigned_roles.${role} is required`, { role });
    }
    for (const key of keys) {
      if (!REQUIRED_ROLE_IDS.includes(key)) push('ASSIGNED_ROLE_UNKNOWN', `unknown role in assigned_roles: ${key}`, { role: key });
    }
  }

  // Policy block.
  if (!isPlainObject(policy)) {
    push('ASSIGNED_ROLES_POLICY_MISSING', 'top-level assigned_roles_policy mapping is required');
  } else {
    if (policy.schema !== ASSIGNED_ROLES_POLICY_SCHEMA) push('ASSIGNED_ROLES_POLICY_SCHEMA_INVALID', `policy.schema must be ${ASSIGNED_ROLES_POLICY_SCHEMA}`);
    if (policy.advisor_default !== 'off') push('POLICY_ADVISOR_DEFAULT_MUST_BE_OFF', 'assigned_roles_policy.advisor_default must be "off"');
    if (!sameSet(policy.advisor_allowed_triggers, ADVISOR_TRIGGERS)) push('POLICY_ADVISOR_TRIGGERS_INVALID', `assigned_roles_policy.advisor_allowed_triggers must be ${ADVISOR_TRIGGERS.join(', ')}`);
    if (policy.unvalidated_models_never_available !== true) push('POLICY_UNVALIDATED_GUARD_MISSING', 'assigned_roles_policy.unvalidated_models_never_available must be true');
    if (policy.real_provider_trials_completed !== false) push('POLICY_REAL_TRIALS_FLAG_INVALID', 'assigned_roles_policy.real_provider_trials_completed must be false (no real trials were run)');
    if (policy.trial_evidence_kind !== EVIDENCE_KIND) push('POLICY_TRIAL_EVIDENCE_KIND_INVALID', `trial_evidence_kind must be ${EVIDENCE_KIND}`);
    if (!Array.isArray(policy.production_available_roles) || policy.production_available_roles.length !== 0) {
      push('POLICY_PRODUCTION_AVAILABLE_ROLES_NOT_EMPTY', 'assigned_roles_policy.production_available_roles must be [] in RQ-310');
    }
    if (!/NOT_RELEASED/i.test(String(policy.status ?? ''))) {
      push('POLICY_STATUS_NOT_STAGING', 'assigned_roles_policy.status must explicitly say NOT_RELEASED');
    }
  }

  // Baseline role_assignments contract: existing keys and text-model targets.
  const baseline = registry.role_assignments;
  if (!isPlainObject(baseline)) {
    push('ROLE_ASSIGNMENTS_MISSING', 'existing role_assignments mapping must be preserved');
  } else {
    for (const key of ['primary-planner', 'internal-test']) {
      if (!isNonEmptyString(baseline[key])) {
        push('ROLE_ASSIGNMENTS_BASELINE_MISSING', `role_assignments.${key} must be preserved`, { role: key });
      } else {
        const target = modelById.get(baseline[key]);
        if (!target) push('ROLE_ASSIGNMENTS_BASELINE_TARGET_MISSING', `role_assignments.${key} targets unknown model ${baseline[key]}`, { role: key });
        else if (target.category !== 'text_reasoning') push('ROLE_ASSIGNMENTS_BASELINE_TARGET_NOT_TEXT', `role_assignments.${key} must target a text model`, { role: key });
        else if (!Array.isArray(target.assigned_roles) || !target.assigned_roles.includes(key)) {
          push('ROLE_ASSIGNMENTS_BASELINE_MODEL_LINK_BROKEN', `models[${target.id}].assigned_roles must still include ${key}`, { role: key });
        }
      }
    }
  }

  const seenModels = new Map();
  if (isPlainObject(roles)) {
    for (const role of REQUIRED_ROLE_IDS) {
      const entry = roles[role];
      const at = (field) => ({ role, field });
      if (!isPlainObject(entry)) {
        push('ASSIGNED_ROLE_INVALID', `assigned_roles.${role} must be a mapping`, at('assigned_roles'));
        continue;
      }
      const spec = ROLE_BINDING_SPECS[role];

      for (const field of ['title', 'profile', 'modality', 'difficulty', 'model', 'trial_evidence', 'binding_status', 'advisor_default']) {
        if (!isNonEmptyString(entry[field])) {
          push('ASSIGNED_ROLE_FIELD_MISSING', `assigned_roles.${role}.${field} is required`, at(field));
        }
      }
      if (!Array.isArray(entry.required_capabilities) || entry.required_capabilities.length === 0) {
        push('REQUIRED_CAPABILITIES_MISSING', `assigned_roles.${role}.required_capabilities must be a non-empty array`, at('required_capabilities'));
      }
      if (!Array.isArray(entry.constraints) || entry.constraints.length === 0) {
        push('CONSTRAINTS_MISSING', `assigned_roles.${role}.constraints must be a non-empty array`, at('constraints'));
      }
      if (entry.advisor_default !== 'off') {
        push('ADVISOR_DEFAULT_MUST_BE_OFF', `assigned_roles.${role}.advisor_default must be "off"`, at('advisor_default'));
      }
      if (entry.production_available !== false) {
        push('PRODUCTION_AVAILABILITY_NOT_ALLOWED', `assigned_roles.${role}.production_available must stay false in RQ-310`, at('production_available'));
      }
      // model-routing-plan §6: synthetic trials cannot promote a binding.
      // Every role must carry the demoted UNVALIDATED state plus provenance.
      if (entry.binding_status !== 'UNVALIDATED') {
        push('BINDING_STATUS_NOT_UNVALIDATED', `assigned_roles.${role}.binding_status must be UNVALIDATED until real per-role trials exist`, at('binding_status'));
      }
      if (entry.status_before_demotion !== 'STAGING_VERIFIED_NOT_RELEASED') {
        push('BINDING_DEMOTION_PROVENANCE_MISSING', `assigned_roles.${role}.status_before_demotion must record STAGING_VERIFIED_NOT_RELEASED`, at('status_before_demotion'));
      }
      if (!isNonEmptyString(entry.demotion_reason) || entry.demotion_reason.length < 20) {
        push('BINDING_DEMOTION_REASON_MISSING', `assigned_roles.${role}.demotion_reason must explain why synthetic evidence cannot promote the binding`, at('demotion_reason'));
      }

      // Profile binding: path must stay inside roles/profiles and match the role.
      if (isNonEmptyString(entry.profile)) {
        if (entry.profile !== `roles/profiles/${role}.md`) {
          push('PROFILE_BINDING_PATH_INVALID', `assigned_roles.${role}.profile must be roles/profiles/${role}.md`, at('profile'));
        } else {
          const profilePath = path.join(root, entry.profile);
          if (!fs.existsSync(profilePath)) push('PROFILE_FILE_MISSING', `assigned_roles.${role}.profile does not exist: ${entry.profile}`, at('profile'));
          else if (readProfileId(profilePath) !== role) push('PROFILE_ID_MISMATCH', `assigned_roles.${role}.profile frontmatter id must be ${role}`, at('profile'));
        }
      }

      if (entry.modality !== spec.modality) push('MODALITY_MISMATCH', `assigned_roles.${role}.modality must be ${spec.modality}`, at('modality'));
      if (entry.difficulty !== spec.difficulty) push('DIFFICULTY_MISMATCH', `assigned_roles.${role}.difficulty must be ${spec.difficulty}`, at('difficulty'));

      // Routing strategy is fixed per role.
      const routing = isPlainObject(entry.routing) ? entry.routing : null;
      if (!routing) push('ROUTING_MISSING', `assigned_roles.${role}.routing is required`, at('routing'));
      else if (routing.strategy !== spec.routing_strategy) {
        push('ROUTING_STRATEGY_INVALID', `assigned_roles.${role}.routing.strategy must be ${spec.routing_strategy}`, at('routing.strategy'));
      }

      // Model lookup and validation.
      const model = modelById.get(entry.model);
      if (!isNonEmptyString(entry.model)) {
        // already reported as missing field
      } else if (!model) {
        push('MODEL_NOT_FOUND', `assigned_roles.${role}.model not found in models: ${entry.model}`, at('model'));
      } else {
        const status = String(model.status ?? '');
        if (model.runtime_verified !== true || /UNVALIDATED/i.test(status)) {
          push('BOUND_MODEL_NOT_VALIDATED', `assigned_roles.${role} must bind a validated model; ${entry.model} has status ${status}`, at('model'));
        }
        if (seenModels.has(entry.model) && role !== 'producer' && seenModels.get(entry.model) !== 'producer') {
          // Sharing one validated text model across text roles is allowed.
        }
        seenModels.set(entry.model, role);

        if (role === 'producer') {
          if (!spec.allowed_categories.includes(model.category) || model.category === 'text_reasoning') {
            push('PRODUCER_REQUIRES_MEDIA_MODEL', `producer binding must be a video/image/audio generation model, got category ${model.category}`, at('model'));
          }
          for (const capability of entry.required_capabilities ?? []) {
            if (model.supports?.[capability] !== true) push('MODEL_CAPABILITY_MISSING', `model ${entry.model} lacks required capability ${capability}`, at('required_capabilities'));
          }
          for (const capability of [...spec.disallowed_capabilities, ...(entry.disallowed_capabilities ?? [])]) {
            if (model.supports?.[capability] === true) {
              push('MEDIA_MODEL_PLANNING_CAPABILITY_FORBIDDEN', `producer model ${entry.model} must not expose ${capability}; planning/judging belongs to text roles`, at('disallowed_capabilities'));
            }
          }
          if (entry.planning_allowed !== false) push('PRODUCER_PLANNING_MUST_BE_FALSE', 'assigned_roles.producer.planning_allowed must be false', at('planning_allowed'));
          if (entry.review_allowed !== false) push('PRODUCER_REVIEW_MUST_BE_FALSE', 'assigned_roles.producer.review_allowed must be false', at('review_allowed'));
          if (entry.judging_allowed !== false) push('PRODUCER_JUDGING_MUST_BE_FALSE', 'assigned_roles.producer.judging_allowed must be false', at('judging_allowed'));
          if (entry.budget_gate_required_for_paid !== true) push('PRODUCER_BUDGET_GATE_REQUIRED', 'assigned_roles.producer.budget_gate_required_for_paid must be true', at('budget_gate_required_for_paid'));
          if (!routing) {
            // already reported
          } else {
            const channels = routing.local_free_channels;
            const requiredChannels = ['local_image_render', 'local_tts', 'local_compositing', 'local_render'];
            if (!Array.isArray(channels) || !requiredChannels.every((channel) => channels.includes(channel))) {
              push('PRODUCER_LOCAL_FREE_CHANNELS_INCOMPLETE', 'producer routing must list local_image_render, local_tts, local_compositing, local_render', at('routing.local_free_channels'));
            }
            if (routing.paid_video_model !== entry.model) push('PRODUCER_PAID_VIDEO_MODEL_MISMATCH', 'producer routing.paid_video_model must equal assigned_roles.producer.model (paid use is gated)', at('routing.paid_video_model'));
            if (routing.strategy === 'local_free_first_then_budget_gated_paid' && entry.budget_gate_required_for_paid !== true) {
              push('PRODUCER_ROUTING_WITHOUT_BUDGET_GATE', 'paid routing requires budget gate', at('routing'));
            }
            if (Array.isArray(routing.unvalidated_media_gaps)) {
              for (const gap of routing.unvalidated_media_gaps) {
                if (gap?.available !== false || gap?.model !== null) {
                  push('UNVALIDATED_MEDIA_GAP_MUST_BE_UNAVAILABLE', 'unvalidated media gaps must have model null and available false', at('routing.unvalidated_media_gaps'));
                }
              }
            }
          }
        } else {
          if (model.category !== 'text_reasoning') {
            push('TEXT_ROLE_REQUIRES_TEXT_MODEL', `assigned_roles.${role} binds a ${model.category} model; only producer may bind a media model`, at('model'));
          }
          for (const capability of entry.required_capabilities ?? []) {
            if (model.supports?.[capability] !== true) push('MODEL_CAPABILITY_MISSING', `model ${entry.model} lacks required capability ${capability}`, at('required_capabilities'));
          }
        }
      }

      if (role === 'qa') {
        if (entry.deterministic_first !== true) push('QA_DETERMINISTIC_FIRST_REQUIRED', 'assigned_roles.qa.deterministic_first must be true', at('deterministic_first'));
        const checks = Array.isArray(entry.deterministic_checks) ? entry.deterministic_checks : [];
        for (const check of QA_DETERMINISTIC_CHECKS) {
          if (!checks.includes(check)) push('QA_DETERMINISTIC_CHECK_MISSING', `assigned_roles.qa.deterministic_checks must include ${check}`, at('deterministic_checks'));
        }
        if (routing) {
          if (routing.text_final_judge_model !== entry.model) push('QA_TEXT_JUDGE_MODEL_MISMATCH', 'assigned_roles.qa.routing.text_final_judge_model must equal the bound text model', at('routing.text_final_judge_model'));
          if (routing.judge_must_be_independent_from_maker !== true) push('QA_JUDGE_INDEPENDENCE_REQUIRED', 'assigned_roles.qa must require an independent judge', at('routing.judge_must_be_independent_from_maker'));
        }
      }

      if (role === 'researcher' && routing) {
        const cheap = routing.cheap_extraction;
        if (!isPlainObject(cheap)) {
          push('RESEARCHER_CHEAP_STAGE_MISSING', 'assigned_roles.researcher.routing.cheap_extraction is required', at('routing.cheap_extraction'));
        } else {
          if (cheap.model !== null) push('RESEARCHER_CHEAP_MODEL_MUST_BE_NULL', 'cheap extraction has no validated candidate yet; model must be null', at('routing.cheap_extraction.model'));
          if (cheap.available !== false) push('RESEARCHER_CHEAP_STAGE_MUST_BE_UNAVAILABLE', 'cheap extraction must not be advertised as available', at('routing.cheap_extraction.available'));
          if (!/UNVALIDATED/i.test(String(cheap.status ?? ''))) push('RESEARCHER_CHEAP_STATUS_INVALID', 'cheap extraction status must be UNVALIDATED', at('routing.cheap_extraction.status'));
          if (!Array.isArray(cheap.escalate_on) || cheap.escalate_on.length === 0) push('RESEARCHER_ESCALATION_TRIGGERS_MISSING', 'cheap_extraction.escalate_on must be non-empty', at('routing.cheap_extraction.escalate_on'));
        }
        if (routing.synthesis?.model !== entry.model) push('RESEARCHER_SYNTHESIS_MODEL_MISMATCH', 'assigned_roles.researcher.routing.synthesis.model must equal the bound text model', at('routing.synthesis.model'));
      }

      // Evidence file (optional in the pure binding check; required by the drill).
      if (checkEvidence && isNonEmptyString(entry.trial_evidence)) {
        let evidencePath = null;
        const prefix = 'evidence/v3/rq-310/';
        if (evidenceRoot && entry.trial_evidence.startsWith(prefix)) {
          evidencePath = path.join(evidenceRoot, entry.trial_evidence.slice(prefix.length));
        } else {
          evidencePath = path.join(root, entry.trial_evidence);
        }
        if (!fs.existsSync(evidencePath)) {
          push('TRIAL_EVIDENCE_MISSING', `assigned_roles.${role}.trial_evidence does not exist: ${entry.trial_evidence}`, at('trial_evidence'));
        } else {
          let evidence = null;
          try {
            evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
          } catch (error) {
            push('TRIAL_EVIDENCE_UNREADABLE', `trial evidence is not valid JSON: ${error.message}`, at('trial_evidence'));
          }
          if (evidence) {
            const result = validateTrialEvidence(evidence, { role, modelId: entry.model });
            for (const error of result.errors ?? []) {
              push('TRIAL_EVIDENCE_INVALID', `${error.code}: ${error.message}`, at('trial_evidence'));
            }
          }
        }
      }
    }
  }

  const resolved = resolveAssignedRoles(registry, { root });
  for (const role of resolved) {
    if (role.display_as_available) {
      push('ROLE_DISPLAYED_AVAILABLE_IN_STAGING', `assigned_roles.${role.role} would be displayed as available; RQ-310 is staging only`, { role: role.role });
    }
  }

  return {
    ok: errors.length === 0 && resolved.length === REQUIRED_ROLE_IDS.length,
    errors,
    counts: {
      assigned_roles: isPlainObject(roles) ? Object.keys(roles).length : 0,
      models: models.length,
      resolved_roles: resolved.length,
      display_available: resolved.filter((role) => role.display_as_available).length,
    },
    roles: resolved,
    policy: isPlainObject(policy) ? policy : null,
    baseline: isPlainObject(baseline) ? { role_assignments: { ...baseline } } : null,
  };
}
