import { ArmyWanError, assertSafeId, canonicalJson } from '../domain/index.mjs';
import { sha256Hex } from '../audit/index.mjs';

const STAGES = ['draft', 'preview', 'derived', 'document', 'master'];
const OPEN_REVIEW = ['draft', 'pending_review'];

/**
 * Append-only media lineage.  A changed asset always receives a new variant_id
 * and path; replacing bytes at the old path is rejected by the delivery layer.
 */
export class ContentPipeline {
  constructor(db, { now = () => new Date().toISOString() } = {}) { this.db = db; this.now = now; }

  createBaseline({ id, caseId, title, brief = {}, knowledgeSnapshot }) {
    assertSafeId(id, 'baseline id'); assertSafeId(caseId, 'caseId');
    if (!title || typeof knowledgeSnapshot !== 'string' || !knowledgeSnapshot) throw new ArmyWanError('BASELINE_INCOMPLETE', 'baseline requires title and knowledgeSnapshot');
    const existing = this.db.prepare('SELECT * FROM content_baselines WHERE id=?').get(id);
    if (existing) {
      if (existing.case_id !== caseId || existing.knowledge_snapshot !== knowledgeSnapshot || canonicalJson(JSON.parse(existing.brief_json)) !== canonicalJson(brief)) throw new ArmyWanError('BASELINE_ID_CONFLICT', `baseline ${id} already exists with different content`);
      return this.getBaseline(id);
    }
    this.db.prepare('INSERT INTO content_baselines(id,case_id,title,brief_json,knowledge_snapshot,created_at) VALUES (?,?,?,?,?,?)')
      .run(id, caseId, title, JSON.stringify(brief), knowledgeSnapshot, this.now());
    return this.getBaseline(id);
  }

  getBaseline(id) {
    const b = this.db.prepare('SELECT * FROM content_baselines WHERE id=?').get(id);
    if (!b) throw new ArmyWanError('BASELINE_NOT_FOUND', `baseline ${id} not found`);
    return { ...b, brief: JSON.parse(b.brief_json), brief_json: undefined };
  }

  addVariant(input) {
    const { id, baselineId, parentVariantId = null, kind, version, stage = 'preview', path, sha256, changeReason, changedFields = [], model = null, parameters = {}, reviewStatus = 'pending_review', replaces = null } = input;
    assertSafeId(id, 'variant id'); assertSafeId(baselineId, 'baselineId');
    if (!this.db.prepare('SELECT id FROM content_baselines WHERE id=?').get(baselineId)) throw new ArmyWanError('BASELINE_NOT_FOUND', `baseline ${baselineId} not found`);
    if (this.db.prepare('SELECT id FROM variants WHERE id=?').get(id)) throw new ArmyWanError('VARIANT_IMMUTABLE', `variant ${id} already exists; create a new version instead of overwriting`);
    if (!STAGES.includes(stage)) throw new ArmyWanError('VARIANT_STAGE_INVALID', `invalid stage ${stage}`);
    if (!OPEN_REVIEW.includes(reviewStatus)) throw new ArmyWanError('VARIANT_REVIEW_REQUIRED', 'new variants start draft/pending_review; approval must use reviewVariant');
    if (!/^[a-f0-9]{64}$/.test(sha256 ?? '')) throw new ArmyWanError('VARIANT_HASH_INVALID', 'variant sha256 must be 64 lowercase hex chars');
    if (!Number.isInteger(version) || version < 1) throw new ArmyWanError('VARIANT_VERSION_INVALID', 'version must be a positive integer');
    if (typeof path !== 'string' || !path || path.includes('\\') || path.split('/').some((s) => s === '..' || s === '.' || !s)) throw new ArmyWanError('VARIANT_PATH_UNSAFE', 'variant path must be a clean relative POSIX path');
    if (parentVariantId) {
      const parent = this.getVariant(parentVariantId);
      if (parent.stage === 'master' || stage === 'master') {
        if (parent.stage !== 'preview' || parent.review_status !== 'approved') throw new ArmyWanError('MASTER_GATED_BY_PREVIEW_REVIEW', 'master variant requires an approved preview parent');
      }
    } else if (stage === 'master') throw new ArmyWanError('MASTER_PARENT_REQUIRED', 'master must derive from an approved preview');
    if (replaces) this.getVariant(replaces);
    const at = this.now();
    this.db.prepare(`INSERT INTO variants(id,baseline_id,parent_variant_id,kind,version,stage,path,sha256,change_reason,changed_fields_json,model,parameters_json,review_status,replaces,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, baselineId, parentVariantId, kind, version, stage, path, sha256, changeReason ?? 'initial preview', JSON.stringify(changedFields), model, JSON.stringify(parameters), reviewStatus, replaces, at);
    return this.getVariant(id);
  }

  getVariant(id) {
    const v = this.db.prepare('SELECT * FROM variants WHERE id=?').get(id);
    if (!v) throw new ArmyWanError('VARIANT_NOT_FOUND', `variant ${id} not found`);
    return { ...v, changed_fields: JSON.parse(v.changed_fields_json), parameters: JSON.parse(v.parameters_json) };
  }

  listVariants(baselineId) {
    return this.db.prepare('SELECT * FROM variants WHERE baseline_id=? ORDER BY created_at,id').all(baselineId).map((v) => ({ ...v, changed_fields: JSON.parse(v.changed_fields_json), parameters: JSON.parse(v.parameters_json) }));
  }

  reviewVariant({ variantId, decision, reviewer, note = '' }) {
    if (!['approved', 'rejected'].includes(decision)) throw new ArmyWanError('REVIEW_DECISION_INVALID', 'decision must be approved or rejected');
    if (typeof reviewer !== 'string' || !reviewer.trim()) throw new ArmyWanError('REVIEWER_REQUIRED', 'reviewer is required');
    const v = this.getVariant(variantId);
    if (!OPEN_REVIEW.includes(v.review_status)) throw new ArmyWanError('REVIEW_ALREADY_DECIDED', `variant ${variantId} is already ${v.review_status}`);
    if (v.stage === 'master') {
      const parent = this.getVariant(v.parent_variant_id);
      if (parent.review_status !== 'approved') throw new ArmyWanError('MASTER_GATED_BY_PREVIEW_REVIEW', 'preview parent is no longer approved');
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE variants SET review_status=? WHERE id=?').run(decision === 'approved' ? 'approved' : 'rejected', variantId);
      this.db.prepare('INSERT INTO variant_reviews(variant_id,decision,reviewer,note,created_at) VALUES (?,?,?,?,?)').run(variantId, decision, reviewer, note, this.now());
      if (decision === 'approved' && v.replaces) {
        const older = this.getVariant(v.replaces);
        if (older.review_status === 'approved') this.db.prepare("UPDATE variants SET review_status='superseded' WHERE id=?").run(v.replaces);
      }
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return this.getVariant(variantId);
  }

  /** Current recommendation: highest approved preview, otherwise latest open draft. */
  recommend(baselineId, kind = null) {
    const all = this.listVariants(baselineId).filter((v) => !kind || v.kind === kind);
    const approved = all.filter((v) => v.review_status === 'approved').sort((a, b) => b.version - a.version);
    if (approved.length) return { ...approved[0], recommendation: 'approved_variant' };
    const open = all.filter((v) => OPEN_REVIEW.includes(v.review_status)).sort((a, b) => b.version - a.version);
    return open[0] ? { ...open[0], recommendation: 'pending_preview_only' } : null;
  }

  reviews(variantId) { return this.db.prepare('SELECT * FROM variant_reviews WHERE variant_id=? ORDER BY id').all(variantId); }
}

export { sha256Hex };
