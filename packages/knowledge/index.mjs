import { resolve } from 'node:path';
import { readYaml, validateDeclaration } from '../policy-engine/index.mjs';
import { canonicalJson } from '../domain/index.mjs';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

/**
 * Knowledge is an explicitly versioned, cited snapshot.  Loading a directive
 * or a draft never upgrades it to verified product/market evidence.
 */
export class KnowledgeRegistry {
  constructor(registry, root = null, now = () => new Date()) {
    this.registry = registry;
    this.root = root;
    this.now = now;
    this.byId = new Map(registry.sources.map((s) => [s.id, s]));
  }

  static fromRoot(root, options = {}) {
    validateDeclaration(root, 'knowledge/sources.yaml', 'schemas/knowledge-registry.schema.json');
    return new KnowledgeRegistry(readYaml(resolve(root, 'knowledge/sources.yaml')), root, options.now);
  }

  list() { return this.registry.sources.map((s) => ({ ...s })); }

  checkFreshness(id, at = this.now()) {
    const source = this.byId.get(id);
    if (!source) return { ok: false, reason: 'KNOWLEDGE_NOT_FOUND', id };
    const t = at instanceof Date ? at : new Date(at);
    if (source.status !== 'verified') return { ok: false, reason: 'KNOWLEDGE_NOT_VERIFIED', id, status: source.status };
    if (Date.parse(source.fresh_until) <= t.getTime()) return { ok: false, reason: 'KNOWLEDGE_STALE', id, fresh_until: source.fresh_until };
    if (source.digest_path) {
      if (!this.root) return { ok: false, reason: 'DIGEST_ROOT_MISSING', id };
      try {
        const actual = createHash('sha256').update(readFileSync(resolve(this.root, source.digest_path))).digest('hex');
        if (actual !== source.digest_sha256) return { ok: false, reason: 'KNOWLEDGE_DIGEST_MISMATCH', id };
      } catch { return { ok: false, reason: 'KNOWLEDGE_DIGEST_READ_FAILED', id }; }
    }
    return { ok: true, id, version: source.version, fresh_until: source.fresh_until };
  }

  requireFresh(ids, at = this.now()) {
    const checks = ids.map((id) => this.checkFreshness(id, at));
    const bad = checks.filter((c) => !c.ok);
    if (bad.length) {
      const error = new Error(`KNOWLEDGE_GATE_BLOCKED: ${bad.map((b) => `${b.id}:${b.reason}`).join(', ')}`);
      error.code = 'KNOWLEDGE_GATE_BLOCKED'; error.checks = checks; throw error;
    }
    return checks;
  }

  /** Records the exact material included in a model/pipeline cache key. */
  snapshot(ids = this.registry.sources.map((s) => s.id)) {
    const sources = ids.map((id) => { const s = this.byId.get(id); if (!s) throw new Error(`KNOWLEDGE_NOT_FOUND ${id}`); return { id: s.id, version: s.version, citation: s.citation, class: s.class, kind: s.kind, fresh_until: s.fresh_until }; });
    const snapshot = createHash('sha256').update(canonicalJson(sources)).digest('hex');
    return { snapshot, ids, sources, registry_version: this.registry.registry_version };
  }

  /** Product/market claims are only usable from explicit product-research sources. */
  verifiedProductClaims(scope = 'sleep-pillow-demo') {
    return this.registry.sources.filter((s) => s.applies_to.includes(scope) && s.kind === 'product-research' && s.status === 'verified' && s.claims?.length);
  }
}
