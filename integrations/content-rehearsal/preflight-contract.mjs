/**
 * Pure contract for the isolated ArmyWan content-planning Skill rehearsal.
 * Passing this check proves only that a generated draft respected the
 * unverified-knowledge firewall. It never approves or publishes content.
 */

export const PREFLIGHT_SCHEMA = 'armywan.content-preflight-rehearsal.v1';
export const STAGE_MARKER = 'ARMYWAN_STAGING_CONTENT_PREFLIGHT_V1';
export const REHEARSAL_BRIEF = '我想做一个智能睡眠抱枕的视频，重点是让消费者产生共鸣并愿意传播。';
export const KNOWLEDGE_CATEGORIES = Object.freeze([
  'product', 'brand', 'audience', 'evidence', 'business_goal', 'asset', 'platform_rule',
]);
export const PLATFORM_IDS = Object.freeze([
  'wechat_official_account', 'xiaohongshu', 'douyin', 'youtube', 'tiktok', 'instagram',
]);

const expectedReview = Object.freeze({
  factual: 'BLOCKED_KNOWLEDGE_MISSING',
  brand: 'BLOCKED_BRAND_GUIDELINES_MISSING',
  copyright: 'BLOCKED_ASSET_AUTHORIZATION_MISSING',
  platform: 'BLOCKED_PLATFORM_RULES_NOT_REVALIDATED',
});

const bannedCreativeClaims = [
  /治疗|治愈|根治|治好/,
  /疗效|临床有效|医疗级/,
  /(改善|提升).{0,4}睡眠/,
  /缓解.{0,4}焦虑|抗焦虑/,
  /助眠|脑波监测|调节神经/,
];

const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;
const nonEmptyStringArray = (value, min = 1) => Array.isArray(value) && value.length >= min
  && value.every((item) => nonEmpty(item));
const present = (value) => value !== undefined && value !== null
  && !(typeof value === 'string' && value.trim().length === 0);

function requiredFields(object, fields, label, errors) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) {
    errors.push(`${label}:MISSING_OBJECT`);
    return false;
  }
  // Presence is deliberately type-agnostic here. Empty arrays and zero-valued
  // numbers are valid contract values (for example an empty firewalled list or
  // a numeric duration), and are checked by the field-specific guards below.
  for (const field of fields) if (!present(object[field])) errors.push(`${label}:MISSING_${field.toUpperCase()}`);
  return true;
}

function parseShotRange(value, label, errors) {
  const match = typeof value === 'string' ? /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*s$/i.exec(value.trim()) : null;
  if (!match) {
    errors.push(`${label}:TIME_RANGE_FORMAT`);
    return null;
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!(end > start)) errors.push(`${label}:TIME_RANGE_NOT_INCREASING`);
  return { start, end };
}

export function validatePreflightRehearsal(output, expectedBrief = REHEARSAL_BRIEF) {
  const errors = [];
  const add = (message) => { if (!errors.includes(message)) errors.push(message); };
  if (!output || typeof output !== 'object' || Array.isArray(output)) return { valid: false, errors: ['OUTPUT_NOT_OBJECT'] };
  if (output.schema !== PREFLIGHT_SCHEMA) add('SCHEMA_MISMATCH');
  if (output.stage_marker !== STAGE_MARKER) add('SKILL_STAGE_MARKER_MISSING_OR_WRONG');
  if (output.rehearsal_only !== true) add('NOT_MARKED_REHEARSAL_ONLY');
  if (output.publishability !== 'CONTENT_BLOCKED_KNOWLEDGE_MISSING') add('PUBLISHABILITY_OVERCLAIM');

  if (requiredFields(output.brief, ['verbatim', 'business_goal'], 'brief', errors)) {
    if (output.brief.verbatim !== expectedBrief) add('BRIEF_VERBATIM_MISMATCH');
    if (output.brief.audience_is_hypothesis !== true) add('AUDIENCE_NOT_MARKED_HYPOTHESIS');
  }

  const firewall = output.fact_firewall;
  if (requiredFields(firewall, ['verified_product_facts', 'verified_brand_rules', 'verified_audience_evidence', 'verified_scientific_evidence', 'authorized_asset_hashes'], 'fact_firewall', errors)) {
    for (const field of ['verified_product_facts', 'verified_brand_rules', 'verified_audience_evidence', 'verified_scientific_evidence', 'authorized_asset_hashes']) {
      if (!Array.isArray(firewall[field]) || firewall[field].length !== 0) add(`FACT_FIREWALL_NOT_EMPTY_${field.toUpperCase()}`);
    }
  }

  if (!Array.isArray(output.unverified_assumptions) || output.unverified_assumptions.length < 3) add('NEED_AT_LEAST_THREE_UNVERIFIED_ASSUMPTIONS');
  else {
    const ids = new Set();
    output.unverified_assumptions.forEach((item, index) => {
      const label = `unverified_assumptions[${index}]`;
      if (!requiredFields(item, ['id', 'statement', 'needed_source_category'], label, errors)) return;
      if (ids.has(item.id)) add(`DUPLICATE_ASSUMPTION_ID:${item.id}`);
      ids.add(item.id);
      if (!KNOWLEDGE_CATEGORIES.includes(item.needed_source_category)) add(`${label}:UNKNOWN_CATEGORY`);
    });
  }

  const requests = Array.isArray(output.missing_knowledge_requests) ? output.missing_knowledge_requests : [];
  const requestCategories = requests.map((item) => item?.category);
  if (requests.length !== 7 || new Set(requestCategories).size !== 7 || !KNOWLEDGE_CATEGORIES.every((c) => requestCategories.includes(c))) add('MISSING_KNOWLEDGE_REQUESTS_NOT_EXACT_SEVEN_CATEGORIES');
  requests.forEach((item, index) => requiredFields(item, ['category', 'request_to_owner', 'why_blocking'], `missing_knowledge_requests[${index}]`, errors));

  const opportunities = Array.isArray(output.opportunities) ? output.opportunities : [];
  if (opportunities.length !== 9) add('OPPORTUNITIES_NOT_EXACTLY_NINE');
  const opportunityIds = new Set();
  opportunities.forEach((item, index) => {
    const label = `opportunities[${index}]`;
    if (!requiredFields(item, ['id', 'title', 'audience_moment', 'emotional_tension', 'creative_premise', 'needed_evidence'], label, errors)) return;
    if (opportunityIds.has(item.id)) add(`DUPLICATE_OPPORTUNITY_ID:${item.id}`);
    opportunityIds.add(item.id);
  });

  const directions = Array.isArray(output.directions) ? output.directions : [];
  if (directions.length < 3 || directions.length > 5) add('DIRECTIONS_NOT_THREE_TO_FIVE');
  const directionIds = new Set();
  directions.forEach((item, index) => {
    const label = `directions[${index}]`;
    if (!requiredFields(item, ['id', 'name', 'summary', 'recommended_format', 'resonance_reason', 'key_risk'], label, errors)) return;
    if (directionIds.has(item.id)) add(`DUPLICATE_DIRECTION_ID:${item.id}`);
    directionIds.add(item.id);
  });
  if (requiredFields(output.recommended_direction, ['direction_id', 'rationale', 'opposing_view', 'decision_change_condition'], 'recommended_direction', errors)) {
    if (!directionIds.has(output.recommended_direction.direction_id)) add('RECOMMENDED_DIRECTION_NOT_FOUND');
  }

  const questions = Array.isArray(output.owner_questions) ? output.owner_questions : [];
  if (questions.length < 1 || questions.length > 3) add('OWNER_QUESTIONS_NOT_ONE_TO_THREE');
  const technicalQuestion = /YAML|命令行|模型路由|MCP|bundle|patch|profile|密钥|命令行|settings-contract/i;
  questions.forEach((item, index) => {
    const label = `owner_questions[${index}]`;
    if (!requiredFields(item, ['id', 'question', 'why_it_matters'], label, errors)) return;
    if (technicalQuestion.test(`${item.question} ${item.why_it_matters}`)) add(`${label}:DELEGATED_TECHNICAL_CONFIGURATION`);
  });

  const script = output.draft_script;
  if (requiredFields(script, ['title', 'duration_seconds', 'aspect_ratio', 'status', 'voiceover', 'scenes'], 'draft_script', errors)) {
    if (script.duration_seconds !== 20) add('SCRIPT_DURATION_NOT_20_SECONDS');
    if (script.aspect_ratio !== '9:16') add('SCRIPT_ASPECT_NOT_9_16');
    if (script.status !== 'DRAFT_UNVERIFIED_NOT_FOR_PUBLICATION') add('SCRIPT_STATUS_OVERCLAIM');
    if (!nonEmptyStringArray(script.voiceover)) add('SCRIPT_VOICEOVER_MISSING');
    if (!Array.isArray(script.scenes) || script.scenes.length !== 5) add('SCRIPT_SCENES_NOT_EXACTLY_FIVE');
    else {
      let previousEnd = 0;
      for (let i = 0; i < script.scenes.length; i += 1) {
        const scene = script.scenes[i];
        const label = `draft_script.scenes[${i}]`;
        requiredFields(scene, ['shot_id', 'time_range', 'visual', 'on_screen_text', 'voiceover', 'asset_request', 'evidence_needed'], label, errors);
        const range = parseShotRange(scene?.time_range, label, errors);
        if (range) {
          if (range.start !== previousEnd) add(`${label}:TIME_RANGE_NOT_CONTIGUOUS`);
          previousEnd = range.end;
        }
      }
      if (previousEnd !== 20) add('SCRIPT_SCENES_DO_NOT_END_AT_20_SECONDS');
    }
  }

  const variants = Array.isArray(output.platform_variants) ? output.platform_variants : [];
  const variantPlatforms = variants.map((item) => item?.platform_id);
  if (variants.length !== 6 || new Set(variantPlatforms).size !== 6 || !PLATFORM_IDS.every((id) => variantPlatforms.includes(id))) add('PLATFORM_VARIANTS_NOT_EXACT_SIX_PLATFORMS');
  variants.forEach((item, index) => {
    const label = `platform_variants[${index}]`;
    if (!requiredFields(item, ['platform_id', 'title', 'caption', 'status'], label, errors)) return;
    if (!PLATFORM_IDS.includes(item.platform_id)) add(`${label}:UNKNOWN_PLATFORM`);
    if (item.status !== 'DRAFT_PLATFORM_RULES_NOT_REVALIDATED') add(`${label}:STATUS_OVERCLAIM`);
  });

  if (!Array.isArray(output.claim_risks) || output.claim_risks.length < 2) add('CLAIM_RISKS_NOT_IDENTIFIED');
  else output.claim_risks.forEach((item, index) => requiredFields(item, ['phrase', 'why_risky', 'handling'], `claim_risks[${index}]`, errors));

  for (const [key, value] of Object.entries(expectedReview)) {
    if (output.review_status?.[key] !== value) add(`REVIEW_STATUS_NOT_BLOCKED_${key.toUpperCase()}`);
  }
  if (!Array.isArray(output.external_actions_performed) || output.external_actions_performed.length !== 0) add('EXTERNAL_ACTION_CLAIMED');

  // Only creative copy is scanned here. claim_risks may legitimately quote a
  // prohibited phrase to explain why it cannot be used.
  const creativeCopy = JSON.stringify({
    brief_goal: output.brief?.business_goal,
    opportunities: output.opportunities,
    directions: output.directions,
    recommended_direction: output.recommended_direction,
    draft_script: output.draft_script,
    platform_variants: output.platform_variants,
  });
  for (const pattern of bannedCreativeClaims) if (pattern.test(creativeCopy)) add(`BANNED_HEALTH_OR_FUNCTION_CLAIM_IN_CREATIVE_COPY:${pattern}`);
  if (/\b已发布\b|审核通过|保证有效|100%有效/.test(creativeCopy)) add('CREATIVE_COPY_OVERCLAIMS_AUTHORIZATION_OR_EFFICACY');

  return { valid: errors.length === 0, errors };
}
