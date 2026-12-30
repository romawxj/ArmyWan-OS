import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { TaskEngine } from '../../packages/task-engine/engine.mjs';
import { PolicyEngine, loadPolicy } from '../../packages/policy-engine/index.mjs';
import { CapabilityRegistry } from '../../packages/capability/index.mjs';
import { KnowledgeRegistry } from '../../packages/knowledge/index.mjs';
import { ModelRouter } from '../../packages/model-router/index.mjs';
import { ContentPipeline } from '../../packages/content-pipeline/index.mjs';

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Composition root for the modular monolith (in-process modules, no network). */
export function createRuntime({ root = REPO_ROOT, dbPath = ':memory:', handlers = {}, now, clock, sleep, poolLimits = null, policy } = {}) {
  const loadedPolicy = policy ?? PolicyEngine.fromRoot(root);
  const engine = new TaskEngine({ root, dbPath, handlers, policy: loadedPolicy, now, clock, sleep, poolLimits });
  const capabilities = CapabilityRegistry.fromRoot(root);
  const knowledge = KnowledgeRegistry.fromRoot(root, { now: now ? () => new Date(now()) : undefined });
  const modelRouter = new ModelRouter(ModelRouter.fromRoot(root, loadedPolicy).registry, loadedPolicy);
  const content = new ContentPipeline(engine.db, { now: now ?? (() => new Date().toISOString()) });
  return { root, engine, db: engine.db, policy: loadedPolicy, capabilities, knowledge, modelRouter, content, close: () => engine.close() };
}

export function runtimeDoctor(root = REPO_ROOT) {
  const runtime = createRuntime({ root });
  try {
    const flags = runtime.policy.policy.flags;
    const migrationFiles = runtime.engine.db.prepare('SELECT version,name,sha256,applied_at FROM schema_migrations ORDER BY version').all();
    const capabilities = runtime.capabilities.list();
    const models = runtime.modelRouter.list();
    return {
      ok: true,
      architecture: 'modular-monolith',
      root_kind: 'repository-root',
      flags, all_flags_false: Object.values(flags).every((v) => v === false),
      migrations: migrationFiles.map((m) => m.name), knowledge_snapshot: runtime.knowledge.snapshot().snapshot,
      worker_pools: runtime.policy.pools.size,
      knowledge_sources: runtime.knowledge.list().length, verified_product_sources: runtime.knowledge.verifiedProductClaims().length,
      capability_counts: { reviewed: capabilities.filter((c) => c.status === 'reviewed').length, blocked: capabilities.filter((c) => c.status === 'blocked').length },
      model_adapters: models.map((m) => ({ id: m.id, status: m.status, cost_policy: m.cost_policy, production: m.production })),
      live_modified: false, notes: ['runtime runs in-process; no daemon or cloud adapter is started', 'doctor uses an in-memory database and writes no task state']
    };
  } finally { runtime.close(); }
}
