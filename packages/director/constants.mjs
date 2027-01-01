// ArmyWan v3 director pipeline: shared constants.
// The seven-stage order is the contract; nothing in this package may reorder it.

export const STAGES = Object.freeze([
  'research',
  'proposal',
  'script',
  'scene_plan',
  'assets',
  'compose',
  'qa',
]);

export const STAGE_INDEX = Object.freeze(
  Object.fromEntries(STAGES.map((stage, index) => [stage, index])),
);

export const STAGE_TITLES = Object.freeze({
  research: '资料研究',
  proposal: '提案与估价',
  script: '事实句脚本',
  scene_plan: '分镜规划',
  assets: '本地素材',
  compose: '故事板合成',
  qa: '流水线验收',
});

/** Tool the default profile must call for each stage (see tool-registry.json). */
export const DEFAULT_STAGE_TOOLS = Object.freeze({
  research: 'local.research.cards',
  proposal: 'local.proposal.planner',
  script: 'local.script.composer',
  scene_plan: 'local.scene.planner',
  assets: 'local.assets.svg_cards',
  compose: 'local.compose.storyboard',
  qa: 'local.qa.gate',
});

export const SCHEMA_IDS = Object.freeze({
  research: 'https://armywan.local/schemas/v3/director-research.schema.json',
  proposal: 'https://armywan.local/schemas/v3/director-proposal.schema.json',
  script: 'https://armywan.local/schemas/v3/director-script.schema.json',
  scene_plan: 'https://armywan.local/schemas/v3/director-scene-plan.schema.json',
  assets: 'https://armywan.local/schemas/v3/director-assets.schema.json',
  compose: 'https://armywan.local/schemas/v3/director-compose.schema.json',
  qa: 'https://armywan.local/schemas/v3/director-qa.schema.json',
  decision_log: 'https://armywan.local/schemas/v3/director-decision-log.schema.json',
  checkpoint: 'https://armywan.local/schemas/v3/director-checkpoint.schema.json',
  approval: 'https://armywan.local/schemas/v3/director-approval.schema.json',
  run: 'https://armywan.local/schemas/v3/director-run.schema.json',
  pipeline_registry: 'https://armywan.local/schemas/v3/director-pipeline-registry.schema.json',
  tool_registry: 'https://armywan.local/schemas/v3/director-tool-registry.schema.json',
});

export const SCHEMA_FILES = Object.freeze({
  research: 'director-research.schema.json',
  proposal: 'director-proposal.schema.json',
  script: 'director-script.schema.json',
  scene_plan: 'director-scene-plan.schema.json',
  assets: 'director-assets.schema.json',
  compose: 'director-compose.schema.json',
  qa: 'director-qa.schema.json',
  decision_log: 'director-decision-log.schema.json',
  checkpoint: 'director-checkpoint.schema.json',
  approval: 'director-approval.schema.json',
  run: 'director-run.schema.json',
  pipeline_registry: 'director-pipeline-registry.schema.json',
  tool_registry: 'director-tool-registry.schema.json',
});

/** Artifact file names inside a run directory. */
export const ARTIFACT_FILES = Object.freeze(
  Object.fromEntries(STAGES.map((stage) => [stage, `artifacts/${stage}.json`])),
);

export const DECISION_FILES = Object.freeze(
  Object.fromEntries(STAGES.map((stage) => [stage, `decisions/${stage}.json`])),
);

export function checkpointFile(stage) {
  const index = STAGE_INDEX[stage];
  if (index === undefined) throw new Error(`unknown stage ${stage}`);
  return `checkpoints/${String(index + 1).padStart(2, '0')}-${stage}.json`;
}

export const APPROVAL_FILE = 'approvals/proposal.json';
export const RUN_FILE = 'run.json';
export const RUN_REPORT_FILE = 'run-report.json';
/** Non-deterministic run summary; never hashed into checkpoints. */
export const FINAL_REPORT_FILE = 'run-report.json';

/** The zero digest used as `previous_checkpoint_hash` for the first checkpoint. */
export const GENESIS_HASH = '0'.repeat(64);

/** Deterministic clock: one minute per stage, plus a fixed offset for the human approval. */
export const STAGE_CLOCK_STEP_MS = 60_000;
export const APPROVAL_CLOCK_OFFSET_MS = 2 * 60_000 - 1;

export const DIRECTOR_SCHEMA_VERSION = 'armywan.director.v3';

/** Exit code of a worker process deliberately killed at a stage (see engine kill mode). */
export const KILL_EXIT_CODE = 86;

/** The local profile allows zero paid and zero external calls, and so does the default budget. */
export const DEFAULT_PROFILE = Object.freeze({
  paid_calls_allowed: false,
  external_network_allowed: false,
});

export const REQUIRED_DECISION_FIELDS = Object.freeze([
  'alternatives',
  'selected',
  'confidence',
  'rationale',
  'cost',
  'timestamp',
]);
