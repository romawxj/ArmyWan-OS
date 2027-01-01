/**
 * RQ-302 · 只读调研与引用简报 (Agent-Reach)
 *
 * Public surface used by the drill, tests and the portal:
 *   loadResearchPolicy, portalChannels
 *   ResearchGateway, LocalCorpusAdapter, AgentReachCliAdapter
 *   buildBrief, validateResearchBrief, validateBriefSchema, expectedBriefId, computeStats
 *   registerBrief, freshnessReport, loadResearchRegistry
 *   loadResearchPortalState
 */
export { ResearchError, ERROR_CODES, errorPayload } from './errors.mjs';
export { CREDENTIAL_KEY_RE, findCredentialKeys, assertSafeParams } from './guards.mjs';
export {
  POLICY_REL_PATH,
  SEVEN_CATEGORIES,
  CATEGORY_LABELS,
  policyPath,
  parseResearchPolicy,
  loadResearchPolicy,
  channelMap,
  enabledChannels,
  portalChannels,
  validityDaysFor,
} from './policy.mjs';
export {
  READ_ONLY_ACTIONS,
  ADAPTER_ACTIONS,
  LocalCorpusAdapter,
  AgentReachCliAdapter,
  buildAgentReachArgv,
  parseAgentReachEnvelope,
} from './adapter.mjs';
export { ResearchCache, cacheKey, CACHE_SCHEMA } from './cache.mjs';
export { ResearchGateway } from './gateway.mjs';
export {
  BRIEF_SCHEMA_ID,
  BRIEF_SCHEMA_REL_PATH,
  briefSchemaPath,
  compileBriefValidator,
  validateBriefSchema,
  validateResearchBrief,
  assertValidBrief,
  buildBrief,
  expectedBriefId,
  computeStats,
  normalizeClaimSource,
} from './brief.mjs';
export {
  REGISTRY_SCHEMA,
  registryPath,
  latestBriefPath,
  emptyRegistry,
  loadResearchRegistry,
  registerBrief,
  freshnessReport,
} from './registry.mjs';
export { loadResearchPortalState } from './portal.mjs';
