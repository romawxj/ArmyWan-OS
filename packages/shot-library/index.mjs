/**
 * ArmyWan-OS v3 / RQ-305 — shot-library public API.
 *
 *   import { loadLibrary, selectShot, planStoryboard } from './packages/shot-library/index.mjs';
 */
export {
  CARD_SCHEMA,
  UPSTREAM_REPO,
  UPSTREAM_COMMIT,
  ENERGY_LEVELS,
  ENERGY_LABELS,
  ShotLibraryError,
  parseFrontmatter,
  parseSections,
  parseEnergy,
  parseReferenceImplementation,
  parseDuration,
  parseCard,
  sha256Hex,
} from './card-parser.mjs';

export {
  REPO_ROOT,
  SHOT_LIBRARY_DIR,
  CATEGORY_ORDER,
  EXPECTED_COUNTS,
  defaultUpstreamRoot,
  readJson,
  loadLibrary,
  indexLibrary,
  getCard,
  buildCardManifest,
  buildReconciliation,
  reconcileLibrary,
} from './library.mjs';

export {
  CONTENT_TYPES,
  CONTENT_TYPE_BY_ID,
  TEMPLATE_META,
  TEMPLATE_BLOCKS,
  TEMPLATE_ANCHORS,
  TEMPLATE_ANCHOR_BY_SLOT,
  TEMPLATE_STORYBOARD_SLOTS,
  STORYBOARD_BEATS,
  REFERENCE_ENERGY_ARC,
  MODES,
  SUPPORTED_MODES,
  resolveContentType,
  inferContentType,
} from './taxonomy.mjs';

export {
  SEL_SCHEMA,
  SB_SCHEMA,
  selectShot,
  planStoryboard,
  buildEnergyCurve,
  describeTemplate,
  validateTaxonomy,
} from './selector.mjs';
