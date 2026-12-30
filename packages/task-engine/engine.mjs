import { DatabaseSync } from 'node:sqlite';
import { AuditChain, sha256Hex } from '../audit/index.mjs';
import {
  ArmyWanError, PolicyDeniedError, RELEASE_FLAGS, assertReleaseFlagsFalse,
  assertSafeId, canonicalJson, formatError, NODE_TYPES,
} from '../domain/index.mjs';
import { migrate } from '../recovery/migrations.mjs';
import { compareCandidates, PoolCapacity } from './scheduler.mjs';

const DEFAULT_POOL = Object.freeze({
  research: 'research-worker', draft: 'text-worker', review: 'review-worker',
  generate: 'image-worker', deliver: 'report-worker', publish: 'publish-worker',
  production: 'video-worker', paid: 'video-worker', migrate: 'text-worker', switch_profile: 'browser-worker',
});
const AGENT_AUTO_HANDLER = ['research', 'draft', 'review', 'generate', 'deliver'];
const MAX_RETRY_DELAY_MS = 60_000;

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function normalizeIdempotency(raw, caseId, nodeId) {
  const key = raw ?? `${caseId}:${nodeId}`;
  if (typeof key !== 'string' || key.length < 3 || key.length > 256) throw new ArmyWanError('INVALID_IDEMPOTENCY_KEY', `node ${nodeId} has an invalid idempotency_key`);
  return key;
}

function normalizeNode(raw, index, caseId) {
  const nodeId = assertSafeId(raw.node_id, 'node_id');
  const type = raw.type;
  if (!AGENT_AUTO_HANDLER.includes(type)) {
    // High-impact vocabulary is retained so PolicyEngine can return a specific
    // denial, but only the listed types may ever be scheduled locally.
    if (!NODE_TYPES.includes(type)) throw new ArmyWanError('UNKNOWN_NODE_TYPE', `unknown node type ${type}`);
  }
  const dependsOn = [...new Set(raw.depends_on ?? [])];
  for (const dep of dependsOn) assertSafeId(dep, 'depends_on');
  return {
    node_id: nodeId, position: index, type,
    pool: raw.pool ?? DEFAULT_POOL[type] ?? 'text-worker',
    handler: raw.handler ?? type,
    owner_role: raw.owner_role ?? 'steward',
    priority: Number.isInteger(raw.priority) ? raw.priority : 50,
    inputs: raw.inputs ?? {},
    depends_on: dependsOn,
    allowed_models: raw.allowed_models ?? [],
    allowed_tools: raw.allowed_tools ?? [],
    capabilities: raw.capabilities ?? [],
    approval_required: raw.approval_required === true,
    approval_action: raw.approval_action ?? raw.approval?.action ?? `${type}.approve`,
    retry_policy: raw.retry_policy ?? {},
    timeout_ms: raw.timeout_ms ?? raw.timeout ?? undefined,
    cache_policy: raw.cache_policy ?? {},
    idempotency_key: normalizeIdempotency(raw.idempotency_key, caseId, nodeId),
    requires_flag: raw.requires_flag ?? null,
    production: raw.production === true || undefined,
    effects: raw.effects ?? undefined,
    cost_expected_micros: raw.cost_expected_micros ?? 0,
    requires_product_scope: raw.requires_product_scope === true || undefined,
    requires_account_scope: raw.requires_account_scope === true || undefined,
  };
}

function validateDag(nodes) {
  const ids = new Set();
  for (const n of nodes) {
    if (ids.has(n.node_id)) throw new ArmyWanError('DUPLICATE_NODE_ID', `duplicate node ${n.node_id}`);
    ids.add(n.node_id);
  }
  for (const n of nodes) for (const dep of n.depends_on) {
    if (dep === n.node_id) throw new ArmyWanError('DAG_SELF_DEPENDENCY', `${n.node_id} depends on itself`);
    if (!ids.has(dep)) throw new ArmyWanError('DAG_MISSING_DEPENDENCY', `${n.node_id} depends on missing ${dep}`);
  }
  const indegree = new Map(nodes.map((n) => [n.node_id, n.depends_on.length]));
  const byDep = new Map(nodes.map((n) => [n.node_id, []]));
  for (const n of nodes) for (const dep of n.depends_on) byDep.get(dep).push(n.node_id);
  const queue = nodes.filter((n) => indegree.get(n.node_id) === 0).map((n) => n.node_id);
  const order = [];
  while (queue.length) {
    const id = queue.shift(); order.push(id);
    for (const next of byDep.get(id)) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  if (order.length !== nodes.length) throw new ArmyWanError('DAG_CYCLE', 'task graph contains a cycle');
  return order;
}

function normalizeEffectResult(raw) {
  if (raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'output')) {
    return { output: raw.output ?? null, costMicros: Number.isInteger(raw.costMicros) ? raw.costMicros : 0, modelId: raw.modelId ?? null, tool: raw.tool ?? null };
  }
  return { output: raw ?? null, costMicros: 0, modelId: null, tool: null };
}

/**
 * SQLite-backed controlled task graph.  Domain transitions, dependency checks,
 * approvals, effects, costs, and the per-case audit hash chain share one
 * transactional store.  Handlers are short-lived calls; there are no
 * long-running employee agents in this engine.
 */
export class TaskEngine {
  constructor({ root, dbPath, handlers = {}, now = () => new Date().toISOString(), clock = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), policy, audit, poolLimits = null }) {
    if (!root || !dbPath) throw new Error('TaskEngine requires root and dbPath');
    this.root = root;
    this.dbPath = dbPath;
    this.handlers = handlers;
    this.now = now;
    this.clock = clock;
    this.sleep = sleep;
    this.policy = policy ?? null;
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') this.db.exec('PRAGMA journal_mode=WAL');
    this.db.exec('PRAGMA foreign_keys=ON');
    migrate(this.db, root, { now });
    this.audit = audit ?? new AuditChain(this.db, { now });
    this.inflightEffects = new Map();
    this.activeDrives = new Set();
    this.poolLimits = new Map();
    // Pool limits are part of the policy, not volatile process state.  Rebuild
    // them before a resumed case is driven; otherwise a database reopened in a
    // fresh process would see zero capacity and spin forever with ready nodes.
    if (this.policy?.pools instanceof Map) {
      for (const [name, spec] of this.policy.pools) this.poolLimits.set(name, spec.concurrency ?? 1);
    }
    if (poolLimits) for (const [name, limit] of Object.entries(poolLimits)) this.poolLimits.set(name, limit);
  }

  close() { this.db.close(); }

  #tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  #caseRow(caseId) {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
    if (!row) throw new ArmyWanError('CASE_NOT_FOUND', `case ${caseId} not found`);
    return row;
  }

  #nodeRow(caseId, nodeId) {
    return this.db.prepare('SELECT * FROM nodes WHERE case_id = ? AND node_id = ?').get(caseId, nodeId);
  }

  #checkpoint(caseId, nodeId = null) {
    const state = this.#summary(caseId);
    this.db.prepare('INSERT INTO checkpoints(case_id,node_id,state_json,created_at) VALUES (?,?,?,?)')
      .run(caseId, nodeId, JSON.stringify(state), this.now());
  }

  #event(caseId, type, payload = {}) { return this.audit.append(caseId, type, payload); }

  #planHash({ goalId, title, productId, accountRef, metadata, nodes }) {
    return sha256Hex(canonicalJson({ goalId, title, productId, accountRef, metadata, nodes }));
  }

  defineCase(input) {
    const caseId = assertSafeId(input.caseId ?? input.id, 'caseId');
    const goalId = assertSafeId(input.goalId ?? caseId, 'goalId');
    if (typeof input.title !== 'string' || !input.title.trim()) throw new ArmyWanError('CASE_TITLE_REQUIRED', 'case title is required');
    const productId = assertSafeId(input.productId, 'productId');
    const accountRef = input.accountRef ?? null;
    if (accountRef !== null) assertSafeId(accountRef, 'accountRef');
    const metadata = input.metadata ?? {};
    if (!Array.isArray(input.nodes) || input.nodes.length === 0) throw new ArmyWanError('DAG_EMPTY', 'a case needs at least one node');
    const nodes = input.nodes.map((n, i) => normalizeNode(n, i, caseId));
    const topoOrder = validateDag(nodes);
    const plan = { goalId, title: input.title, productId, accountRef, metadata, nodes: [...nodes].sort((a, b) => a.node_id.localeCompare(b.node_id)) };
    const planHash = this.#planHash(plan);
    const existing = this.db.prepare('SELECT id, plan_hash FROM cases WHERE id = ?').get(caseId);
    if (existing) {
      if (existing.plan_hash !== planHash) throw new ArmyWanError('CASE_ID_CONFLICT', `case ${caseId} already exists with a different plan`);
      return { ...this.getCase(caseId), idempotent_replay: true, topo_order: topoOrder };
    }
    for (const n of nodes) {
      const used = this.db.prepare('SELECT case_id,node_id FROM nodes WHERE idempotency_key = ?').get(n.idempotency_key);
      if (used) throw new ArmyWanError('IDEMPOTENCY_KEY_REUSED', `${n.idempotency_key} is already assigned to ${used.case_id}/${used.node_id}`);
    }
    const at = this.now();
    this.#tx(() => {
      this.db.prepare('INSERT OR IGNORE INTO goals(id,title,owner,created_at) VALUES (?,?,?,?)').run(goalId, input.goalTitle ?? input.title, input.owner ?? 'founder', at);
      this.db.prepare('INSERT INTO cases(id,goal_id,title,product_id,account_ref,status,plan_hash,metadata_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(caseId, goalId, input.title, productId, accountRef, 'created', planHash, JSON.stringify(metadata), at, at);
      for (const n of nodes) {
        const pool = this.poolLimits.has(n.pool) ? this.poolLimits.get(n.pool) : this.policy?.pool(n.pool)?.concurrency ?? 1;
        if (!this.poolLimits.has(n.pool)) this.poolLimits.set(n.pool, pool);
        this.db.prepare(`INSERT INTO nodes(case_id,node_id,position,type,pool,handler,owner_role,status,priority,inputs_json,allowed_models_json,allowed_tools_json,capabilities_json,approval_required,approval_action,retry_policy_json,timeout_ms,cache_policy_json,idempotency_key,requires_flag,cost_expected_micros,production,effects_json,requires_product_scope,requires_account_scope)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          caseId, n.node_id, n.position, n.type, n.pool, n.handler, n.owner_role, n.approval_required ? 'waiting_approval' : 'pending',
          n.priority, JSON.stringify(n.inputs), JSON.stringify(n.allowed_models), JSON.stringify(n.allowed_tools), JSON.stringify(n.capabilities),
          n.approval_required ? 1 : 0, n.approval_action, JSON.stringify(n.retry_policy), n.timeout_ms ?? this.policy?.pool(n.pool)?.timeout_ms ?? 30000,
          JSON.stringify(n.cache_policy), n.idempotency_key, n.requires_flag, n.cost_expected_micros, n.production ? 1 : 0,
          JSON.stringify(n.effects ?? []), n.requires_product_scope ? 1 : 0, n.requires_account_scope ? 1 : 0,
        );
        const saved = this.#nodeRow(caseId, n.node_id);
        if (n.approval_required) {
          this.db.prepare('INSERT INTO approvals(case_id,node_id,action,status,revision,requested_at) VALUES (?,?,?,?,?,?)')
            .run(caseId, n.node_id, n.approval_action, 'pending', 1, at);
        }
        this.#event(caseId, 'node.declared', { node_id: n.node_id, type: n.type, pool: saved.pool, approval_required: n.approval_required, position: n.position });
      }
      for (const n of nodes) for (const dep of n.depends_on) {
        this.db.prepare('INSERT INTO dependencies(case_id,node_id,depends_on) VALUES (?,?,?)').run(caseId, n.node_id, dep);
      }
      this.#event(caseId, 'case.created', { plan_hash: planHash, product_id: productId, account_ref: accountRef, node_count: nodes.length, flags: this.policy ? { ...this.policy.policy.flags } : null });
      this.#checkpoint(caseId, null);
    });
    return { ...this.getCase(caseId), idempotent_replay: false, topo_order: topoOrder };
  }

  #summary(caseId) {
    const c = this.#caseRow(caseId);
    const nodes = this.db.prepare('SELECT node_id,status,attempt_count,priority,pool FROM nodes WHERE case_id = ? ORDER BY position').all(caseId);
    const approvals = this.db.prepare('SELECT node_id,action,status,revision,decided_by,decided_at,note FROM approvals WHERE case_id = ? ORDER BY id').all(caseId);
    return {
      case: { id: c.id, goal_id: c.goal_id, title: c.title, product_id: c.product_id, account_ref: c.account_ref, status: c.status, plan_hash: c.plan_hash, created_at: c.created_at, updated_at: c.updated_at },
      nodes, approvals,
    };
  }

  getCase(caseId) {
    const base = this.#summary(caseId);
    const nodes = this.db.prepare('SELECT * FROM nodes WHERE case_id = ? ORDER BY position').all(caseId).map((n) => ({
      node_id: n.node_id, type: n.type, pool: n.pool, handler: n.handler, owner_role: n.owner_role, status: n.status, priority: n.priority,
      inputs: parseJson(n.inputs_json, {}), outputs: parseJson(n.outputs_json, null), error: parseJson(n.error_json, null),
      allowed_models: parseJson(n.allowed_models_json, []), allowed_tools: parseJson(n.allowed_tools_json, []), capabilities: parseJson(n.capabilities_json, []),
      approval_required: n.approval_required === 1, approval_action: n.approval_action, depends_on: this.db.prepare('SELECT depends_on FROM dependencies WHERE case_id = ? AND node_id = ? ORDER BY depends_on').all(caseId, n.node_id).map((d) => d.depends_on),
      retry_policy: parseJson(n.retry_policy_json, {}), timeout_ms: n.timeout_ms, cache_policy: parseJson(n.cache_policy_json, {}), cache_key: n.cache_key,
      idempotency_key: n.idempotency_key, requires_flag: n.requires_flag, attempt_count: n.attempt_count, not_before: n.not_before, started_at: n.started_at, finished_at: n.finished_at, position: n.position,
    }));
    return { ...base, nodes, status: base.case.status };
  }

  listCases() { return this.db.prepare('SELECT id,title,product_id,account_ref,status,created_at,updated_at FROM cases ORDER BY created_at,id').all(); }

  decideApproval({ caseId, nodeId, decision, decidedBy = 'founder', note = '' }) {
    if (!['approved', 'denied'].includes(decision)) throw new ArmyWanError('INVALID_APPROVAL_DECISION', 'decision must be approved or denied');
    const approval = this.db.prepare("SELECT * FROM approvals WHERE case_id = ? AND node_id = ? AND status = 'pending' ORDER BY revision DESC LIMIT 1").get(caseId, nodeId);
    if (!approval) throw new ArmyWanError('APPROVAL_NOT_PENDING', `no pending approval for ${caseId}/${nodeId}`);
    const node = this.#nodeRow(caseId, nodeId);
    if (!node) throw new ArmyWanError('NODE_NOT_FOUND', `node ${nodeId} not found`);
    const at = this.now();
    this.#tx(() => {
      this.db.prepare('UPDATE approvals SET status=?,decided_at=?,decided_by=?,note=? WHERE id=?').run(decision, at, decidedBy, note, approval.id);
      if (decision === 'denied') {
        this.db.prepare("UPDATE nodes SET status='blocked',error_json=?,finished_at=? WHERE case_id=? AND node_id=?").run(JSON.stringify({ code: 'APPROVAL_DENIED', message: note || 'approval denied', retryable: false }), at, caseId, nodeId);
      }
      const c = this.#caseRow(caseId);
      if (c.status === 'waiting_approval') this.db.prepare("UPDATE cases SET status='created',updated_at=? WHERE id=?").run(at, caseId);
      this.#event(caseId, decision === 'approved' ? 'approval.approved' : 'approval.denied', { node_id: nodeId, action: approval.action, revision: approval.revision, decided_by: decidedBy });
      this.#checkpoint(caseId, nodeId);
    });
    return this.#summary(caseId);
  }

  pauseCase(caseId) {
    const c = this.#caseRow(caseId);
    if (['completed', 'failed', 'blocked', 'cancelled'].includes(c.status)) return { ...c, changed: false };
    this.#tx(() => {
      this.db.prepare("UPDATE cases SET status='paused',updated_at=? WHERE id=?").run(this.now(), caseId);
      this.#event(caseId, 'case.pause_requested', {});
      this.#checkpoint(caseId, null);
    });
    return { ...this.#caseRow(caseId), changed: true };
  }

  resumeCase(caseId) {
    const c = this.#caseRow(caseId);
    if (c.status === 'paused') {
      this.#tx(() => {
        this.db.prepare("UPDATE cases SET status='created',updated_at=? WHERE id=?").run(this.now(), caseId);
        this.#event(caseId, 'case.resumed', {});
        this.#checkpoint(caseId, null);
      });
    }
    return this.runCase(caseId);
  }

  /** Promote nodes whose dependencies and approval are satisfied. */
  #promote(caseId) {
    const now = this.now();
    this.db.prepare(`UPDATE nodes SET status='ready',not_before=NULL
      WHERE case_id=? AND status IN ('pending','waiting_approval','retry_wait')
      AND (status != 'retry_wait' OR not_before IS NULL OR not_before <= ?)
      AND (approval_required=0 OR EXISTS (SELECT 1 FROM approvals a WHERE a.case_id=nodes.case_id AND a.node_id=nodes.node_id AND a.status='approved'))
      AND NOT EXISTS (SELECT 1 FROM dependencies d JOIN nodes dep ON dep.case_id=d.case_id AND dep.node_id=d.depends_on WHERE d.case_id=nodes.case_id AND d.node_id=nodes.node_id AND dep.status != 'succeeded')`)
      .run(caseId, now);
  }

  #circuitOpen(pool, nowMs) {
    const state = this.db.prepare('SELECT * FROM pool_state WHERE pool_name=?').get(pool);
    if (!state?.opened_until) return false;
    return Date.parse(state.opened_until) > nowMs;
  }

  #recordPoolSuccess(pool) {
    this.db.prepare(`INSERT INTO pool_state(pool_name,consecutive_failures,opened_until,updated_at) VALUES (?,0,NULL,?)
      ON CONFLICT(pool_name) DO UPDATE SET consecutive_failures=0,opened_until=NULL,updated_at=excluded.updated_at`).run(pool, this.now());
  }

  #recordPoolFailure(pool) {
    const at = this.now();
    const state = this.db.prepare('SELECT * FROM pool_state WHERE pool_name=?').get(pool) ?? { consecutive_failures: 0 };
    const failures = state.consecutive_failures + 1;
    const spec = this.policy?.pool(pool)?.circuit_breaker ?? { failure_threshold: 3, cooldown_ms: 100 };
    let openedUntil = null;
    if (failures >= spec.failure_threshold) openedUntil = new Date(this.clock() + spec.cooldown_ms).toISOString();
    this.db.prepare(`INSERT INTO pool_state(pool_name,consecutive_failures,opened_until,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(pool_name) DO UPDATE SET consecutive_failures=excluded.consecutive_failures,opened_until=excluded.opened_until,updated_at=excluded.updated_at`).run(pool, failures, openedUntil, at);
    if (openedUntil) this.#event('__system__', 'circuit.opened', { pool, failures, opened_until: openedUntil });
    return { failures, openedUntil };
  }

  #cacheKey(node, c, deps) {
    if (!node.cache_policy?.enabled) return null;
    const policy = node.cache_policy;
    const material = {
      task_type: node.type,
      input_hash: sha256Hex(canonicalJson({ inputs: node.inputs, dependency_outputs: deps })),
      prompt_version: policy.prompt_version ?? 'v1',
      model_id: policy.model_id ?? node.allowed_models[0] ?? 'local-deterministic',
      model_params: policy.model_params ?? {},
      knowledge_snapshot: policy.knowledge_snapshot ?? 'none',
      platform_constraints_version: policy.platform_constraints_version ?? 'none',
      product_id: c.product_id,
      account_ref: c.account_ref ?? null,
    };
    return sha256Hex(canonicalJson(material));
  }

  async #effect(caseRow, node, kind, fn, options = {}) {
    const key = `${node.idempotency_key}#${kind}`;
    if (options.action || (options.costExpectedMicros ?? 0) > 0) {
      this.policy?.authorizeAction(options.action ?? 'paid.call', { productId: caseRow.product_id, accountRef: caseRow.account_ref, costMicros: options.costExpectedMicros ?? 0 });
    }
    const existing = this.db.prepare('SELECT * FROM effects WHERE idempotency_key=?').get(key);
    if (existing) {
      if (existing.status === 'done') return { output: parseJson(existing.output_json, null), costMicros: existing.cost_micros, replayed: true };
      if (existing.status === 'running') {
        const pending = this.inflightEffects.get(key);
        if (pending) return pending;
        throw new ArmyWanError('EFFECT_RESULT_UNKNOWN', `effect ${kind} has an unresolved outcome; refusing duplicate side effect`, { retryable: false });
      }
      throw new ArmyWanError('EFFECT_PREVIOUSLY_FAILED', `effect ${kind} previously failed; refusing blind replay`, { retryable: false });
    }
    const at = this.now();
    this.db.prepare('INSERT INTO effects(idempotency_key,case_id,node_id,kind,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(key, caseRow.id, node.node_id, kind, 'running', at, at);
    const promise = (async () => {
      try {
        const raw = await fn();
        const result = normalizeEffectResult(raw);
        if (!Number.isInteger(result.costMicros) || result.costMicros < 0) throw new ArmyWanError('INVALID_COST', 'effect costMicros must be a non-negative integer');
        if (result.costMicros > 0) {
          this.policy?.authorizeAction('paid.call', { productId: caseRow.product_id, accountRef: caseRow.account_ref, costMicros: result.costMicros });
        }
        const finished = this.now();
        this.#tx(() => {
          this.db.prepare("UPDATE effects SET status='done',output_json=?,cost_micros=?,updated_at=? WHERE idempotency_key=?").run(JSON.stringify(result.output), result.costMicros, finished, key);
          if (result.modelId) this.db.prepare('INSERT OR IGNORE INTO model_calls(idempotency_key,case_id,node_id,model_id,status,cost_micros,created_at) VALUES (?,?,?,?,?,?,?)')
            .run(`${key}:model`, caseRow.id, node.node_id, result.modelId, 'done', result.costMicros, finished);
          if (result.tool) this.db.prepare('INSERT OR IGNORE INTO tool_calls(idempotency_key,case_id,node_id,tool,status,created_at) VALUES (?,?,?,?,?,?)')
            .run(`${key}:tool`, caseRow.id, node.node_id, result.tool, 'done', finished);
          if (result.costMicros > 0) this.db.prepare('INSERT OR IGNORE INTO cost_entries(idempotency_key,case_id,node_id,kind,cost_micros,created_at) VALUES (?,?,?,?,?,?)')
            .run(`${key}:cost`, caseRow.id, node.node_id, kind, result.costMicros, finished);
          this.#event(caseRow.id, 'effect.completed', { node_id: node.node_id, kind, model_id: result.modelId, tool: result.tool, cost_micros: result.costMicros });
        });
        this.inflightEffects.delete(key);
        return { output: result.output, costMicros: result.costMicros, replayed: false };
      } catch (error) {
        try { this.db.prepare("UPDATE effects SET status='failed',updated_at=? WHERE idempotency_key=?").run(this.now(), key); } catch { /* preserve the original error */ }
        this.inflightEffects.delete(key);
        throw error;
      }
    })();
    this.inflightEffects.set(key, promise);
    return promise;
  }

  #handlerContext(caseRow, nodeRow, deps) {
    const node = { node_id: nodeRow.node_id, type: nodeRow.type, inputs: parseJson(nodeRow.inputs_json, {}), depends_on: parseJson(nodeRow.capabilities_json, []) };
    return {
      case: { id: caseRow.id, product_id: caseRow.product_id, account_ref: caseRow.account_ref, title: caseRow.title, metadata: parseJson(caseRow.metadata_json, {}) },
      node, dependencies: deps,
      effect: (kind, fn, options = {}) => this.#effect(caseRow, nodeRow, kind, fn, options),
    };
  }

  async #invokeHandler(caseRow, nodeRow, deps) {
    const handler = this.handlers[nodeRow.handler || nodeRow.type];
    if (typeof handler !== 'function') {
      const error = new ArmyWanError('HANDLER_NOT_FOUND', `no handler registered for ${nodeRow.handler || nodeRow.type}`);
      error.retryable = false; throw error;
    }
    return handler(this.#handlerContext(caseRow, nodeRow, deps));
  }

  #finishSuccess(caseId, nodeRow, output, { cacheHit = false } = {}) {
    const at = this.now();
    this.#tx(() => {
      this.db.prepare("UPDATE nodes SET status='succeeded',outputs_json=?,error_json=NULL,finished_at=?,not_before=NULL WHERE case_id=? AND node_id=?")
        .run(JSON.stringify(output ?? null), at, caseId, nodeRow.node_id);
      this.db.prepare("UPDATE attempts SET status='succeeded',finished_at=? WHERE case_id=? AND node_id=? AND status='running'").run(at, caseId, nodeRow.node_id);
      if (!cacheHit && nodeRow.cache_key) {
        this.db.prepare('INSERT INTO content_cache(cache_key,case_id,node_id,output_json,cost_micros,created_at) VALUES (?,?,?,?,0,?) ON CONFLICT(cache_key) DO NOTHING')
          .run(nodeRow.cache_key, caseId, nodeRow.node_id, JSON.stringify(output ?? null), at);
      }
      this.db.prepare('UPDATE cases SET updated_at=? WHERE id=?').run(at, caseId);
      this.#event(caseId, 'node.succeeded', { node_id: nodeRow.node_id, attempt: nodeRow.attempt_count, cache_hit: cacheHit });
      this.#checkpoint(caseId, nodeRow.node_id);
    });
  }

  #finishCacheHit(caseId, nodeRow, cached) {
    const at = this.now();
    this.#tx(() => {
      this.db.prepare('UPDATE content_cache SET hit_count=hit_count+1 WHERE cache_key=?').run(nodeRow.cache_key);
      this.db.prepare("UPDATE nodes SET status='succeeded',outputs_json=?,error_json=NULL,started_at=COALESCE(started_at,?),finished_at=?,not_before=NULL WHERE case_id=? AND node_id=?")
        .run(cached.output_json, at, at, caseId, nodeRow.node_id);
      this.db.prepare('UPDATE cases SET updated_at=? WHERE id=?').run(at, caseId);
      this.#event(caseId, 'node.cache_hit', { node_id: nodeRow.node_id, cache_key: nodeRow.cache_key });
      this.#event(caseId, 'node.succeeded', { node_id: nodeRow.node_id, cache_hit: true });
      this.#checkpoint(caseId, nodeRow.node_id);
    });
  }

  #finishFailure(caseId, nodeRow, error) {
    const at = this.now();
    const policyDenied = error instanceof PolicyDeniedError || error?.code === 'POLICY_DENIED';
    const retryable = error?.retryable !== false && !policyDenied;
    const maxAttempts = nodeRow.retry_policy_json ? parseJson(nodeRow.retry_policy_json, {}).max_attempts ?? 1 : 1;
    const retryPolicy = parseJson(nodeRow.retry_policy_json, {});
    const canRetry = retryable && nodeRow.attempt_count < maxAttempts;
    const normalized = formatError(error);
    const status = policyDenied ? 'blocked' : canRetry ? 'retry_wait' : 'failed';
    let notBefore = null;
    if (canRetry) {
      const base = retryPolicy.base_delay_ms ?? retryPolicy.delay_ms ?? 10;
      const delay = Math.min(MAX_RETRY_DELAY_MS, base * (2 ** Math.max(0, nodeRow.attempt_count - 1)));
      notBefore = new Date(this.clock() + delay).toISOString();
    }
    this.#tx(() => {
      this.db.prepare('UPDATE attempts SET status=?,finished_at=?,error_code=? WHERE case_id=? AND node_id=? AND status=?').run(status === 'retry_wait' ? 'failed' : status, at, normalized.code, caseId, nodeRow.node_id, 'running');
      this.db.prepare('UPDATE nodes SET status=?,error_json=?,not_before=?,finished_at=? WHERE case_id=? AND node_id=?')
        .run(status, JSON.stringify(normalized), notBefore, status === 'retry_wait' ? null : at, caseId, nodeRow.node_id);
      this.db.prepare('UPDATE cases SET updated_at=? WHERE id=?').run(at, caseId);
      this.#event(caseId, policyDenied ? 'node.policy_blocked' : canRetry ? 'node.retry_scheduled' : 'node.failed', { node_id: nodeRow.node_id, attempt: nodeRow.attempt_count, code: normalized.code, retryable: canRetry, not_before: notBefore });
      if (!policyDenied) this.#recordPoolFailure(nodeRow.pool);
      this.#checkpoint(caseId, nodeRow.node_id);
    });
    return { status, canRetry, notBefore, code: normalized.code };
  }

  #depsOutputs(caseId, nodeId) {
    const deps = {};
    for (const row of this.db.prepare('SELECT n.node_id,n.outputs_json FROM dependencies d JOIN nodes n ON n.case_id=d.case_id AND n.node_id=d.depends_on WHERE d.case_id=? AND d.node_id=? ORDER BY n.node_id').all(caseId, nodeId)) deps[row.node_id] = parseJson(row.outputs_json, null);
    return deps;
  }

  async #runNode(caseId, nodeRow) {
    const c = this.#caseRow(caseId);
    let node = {
      ...nodeRow, inputs: parseJson(nodeRow.inputs_json, {}), allowed_models: parseJson(nodeRow.allowed_models_json, []),
      allowed_tools: parseJson(nodeRow.allowed_tools_json, []), capabilities: parseJson(nodeRow.capabilities_json, []),
      cost_expected_micros: nodeRow.cost_expected_micros, production: nodeRow.production === 1,
      effects: parseJson(nodeRow.effects_json, []), requires_product_scope: nodeRow.requires_product_scope === 1,
      requires_account_scope: nodeRow.requires_account_scope === 1,
    };
    const deps = this.#depsOutputs(caseId, nodeRow.node_id);
    try {
      this.policy?.authorizeNode(node, { productId: c.product_id, accountRef: c.account_ref });
    } catch (error) {
      this.#finishFailure(caseId, nodeRow, new PolicyDeniedError(error.code || 'POLICY_DENIED', error.message));
      return null;
    }
    node.cache_policy = parseJson(nodeRow.cache_policy_json, {});
    node.cache_key = this.#cacheKey(node, c, deps);
    if (node.cache_key) {
      const cached = this.db.prepare('SELECT * FROM content_cache WHERE cache_key=?').get(node.cache_key);
      if (cached) {
        this.#finishCacheHit(caseId, nodeRow, cached);
        return null;
      }
    }
    const at = this.now();
    const attemptNo = nodeRow.attempt_count + 1;
    this.db.prepare("UPDATE nodes SET status='running',attempt_count=?,started_at=?,finished_at=NULL,error_json=NULL,cache_key=? WHERE case_id=? AND node_id=?")
      .run(attemptNo, at, node.cache_key, caseId, node.node_id);
    this.db.prepare('INSERT INTO attempts(case_id,node_id,attempt_no,status,started_at) VALUES (?,?,?,?,?)').run(caseId, node.node_id, attemptNo, 'running', at);
    this.#event(caseId, 'node.started', { node_id: node.node_id, attempt: attemptNo, pool: node.pool, cache_key: node.cache_key });
    const started = { ...nodeRow, attempt_count: attemptNo, started_at: at, cache_key: node.cache_key };
    let timer;
    try {
      const timeoutMs = Math.max(1, nodeRow.timeout_ms);
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => { const error = new ArmyWanError('TASK_TIMEOUT', `node ${node.node_id} exceeded ${timeoutMs}ms`); error.retryable = true; reject(error); }, timeoutMs);
      });
      const output = await Promise.race([this.#invokeHandler(c, started, deps), timeout]);
      clearTimeout(timer);
      this.#recordPoolSuccess(node.pool);
      this.#finishSuccess(caseId, started, output);
      return { ok: true, output };
    } catch (error) {
      clearTimeout(timer);
      return { ok: false, error };
    }
  }

  async #drive(caseIds) {
    for (const id of caseIds) {
      if (this.activeDrives.has(id)) throw new ArmyWanError('CASE_ALREADY_RUNNING', `case ${id} is already being driven by this engine`);
    }
    for (const id of caseIds) this.activeDrives.add(id);
    const active = new Map();
    const capacity = new PoolCapacity(this.poolLimits);
    const served = new Map();
    try {
      for (const id of caseIds) {
        const c = this.#caseRow(id);
        if (c.status === 'created') {
          this.#tx(() => {
            this.db.prepare("UPDATE cases SET status='running',updated_at=? WHERE id=?").run(this.now(), id);
            this.#event(id, 'case.started', {});
          });
        }
      }
      for (;;) {
        for (const id of caseIds) this.#promote(id);
        const candidates = [];
        for (const id of caseIds) {
          for (const row of this.db.prepare("SELECT * FROM nodes WHERE case_id=? AND status='ready' ORDER BY position").all(id)) candidates.push({ ...row, caseId: id });
        }
        candidates.sort((a, b) => compareCandidates(a, b, served));
        for (const row of candidates) {
          const c = this.#caseRow(row.caseId);
          if (c.status === 'paused' || ['completed', 'failed', 'blocked', 'cancelled'].includes(c.status)) continue;
          if (!capacity.available(row.pool) || this.#circuitOpen(row.pool, this.clock())) continue;
          capacity.acquire(row.pool);
          served.set(row.caseId, (served.get(row.caseId) ?? 0) + 1);
          const key = `${row.caseId}::${row.node_id}`;
          const promise = this.#runNode(row.caseId, row).then((result) => ({ row, result })).finally(() => capacity.release(row.pool));
          active.set(key, promise);
        }
        if (active.size) {
          const { row, result } = await Promise.race(active.values());
          active.delete(`${row.caseId}::${row.node_id}`);
          if (result && result.ok === false) {
            const fresh = this.#nodeRow(row.caseId, row.node_id);
            if (fresh?.status === 'running') this.#finishFailure(row.caseId, fresh, result.error);
          }
          continue;
        }
        // No running handlers.  Respect delayed retries and circuit cooldowns
        // before finalizing cases, otherwise a transient pool state would be
        // mistaken for a terminal task failure.
        let nextWake = null;
        for (const id of caseIds) {
          const c = this.#caseRow(id);
          if (c.status === 'paused' || ['completed', 'failed', 'blocked', 'cancelled'].includes(c.status)) continue;
          const retry = this.db.prepare("SELECT MIN(not_before) AS at FROM nodes WHERE case_id=? AND status='retry_wait'").get(id).at;
          if (retry) nextWake = nextWake ? Math.min(nextWake, Date.parse(retry)) : Date.parse(retry);
          for (const opened of this.db.prepare("SELECT opened_until FROM pool_state WHERE opened_until IS NOT NULL").all()) {
            const at = Date.parse(opened.opened_until);
            if (at > this.clock()) nextWake = nextWake ? Math.min(nextWake, at) : at;
          }
        }
        if (nextWake !== null && nextWake > this.clock()) { await this.sleep(Math.max(1, nextWake - this.clock() + 1)); continue; }
        if (nextWake !== null && nextWake <= this.clock()) continue;
        let shouldContinue = false;
        for (const id of caseIds) {
          const c = this.#caseRow(id);
          if (c.status === 'paused' || ['completed', 'failed', 'blocked', 'cancelled'].includes(c.status)) continue;
          const remaining = this.db.prepare("SELECT status,COUNT(*) AS n FROM nodes WHERE case_id=? GROUP BY status").all(id);
          const by = Object.fromEntries(remaining.map((r) => [r.status, r.n]));
          if ((by.ready ?? 0) > 0 || (by.running ?? 0) > 0) { shouldContinue = true; continue; }
          const at = this.now();
          let status;
          if (by.succeeded === Object.values(by).reduce((a, b) => a + b, 0)) status = 'completed';
          else if ((by.waiting_approval ?? 0) > 0) status = 'waiting_approval';
          else if ((by.failed ?? 0) > 0) status = 'failed';
          else if ((by.blocked ?? 0) > 0) status = 'blocked';
          else status = 'failed';
          this.#tx(() => {
            this.db.prepare('UPDATE cases SET status=?,updated_at=? WHERE id=?').run(status, at, id);
            this.#event(id, `case.${status}`, { status });
            this.#checkpoint(id, null);
          });
        }
        if (shouldContinue) continue;
        break;
      }
      return caseIds.map((id) => this.#summary(id));
    } finally {
      for (const id of caseIds) this.activeDrives.delete(id);
    }
  }

  async runCase(caseId) {
    const before = this.#caseRow(caseId);
    if (['completed', 'failed', 'blocked', 'cancelled', 'paused'].includes(before.status)) return this.getCase(caseId);
    await this.#drive([caseId]);
    return this.getCase(caseId);
  }

  async runCases(caseIds) {
    const list = [...new Set(caseIds)];
    const runnable = list.filter((id) => !['completed', 'failed', 'blocked', 'cancelled', 'paused'].includes(this.#caseRow(id).status));
    if (runnable.length) await this.#drive(runnable);
    return list.map((id) => this.getCase(id));
  }

  verifyAudit(caseId) { return this.audit.verify(caseId); }

  listAttempts(caseId, nodeId = null) {
    return nodeId
      ? this.db.prepare('SELECT * FROM attempts WHERE case_id=? AND node_id=? ORDER BY id').all(caseId, nodeId)
      : this.db.prepare('SELECT * FROM attempts WHERE case_id=? ORDER BY id').all(caseId);
  }

  getEvents(caseId) { return this.db.prepare('SELECT seq,type,payload_json,at,prev_hash,hash FROM events WHERE case_id=? ORDER BY seq').all(caseId); }

  getCosts(caseId) {
    return { total_micros: this.db.prepare('SELECT COALESCE(SUM(cost_micros),0) AS total FROM cost_entries WHERE case_id=?').get(caseId).total, entries: this.db.prepare('SELECT * FROM cost_entries WHERE case_id=? ORDER BY id').all(caseId) };
  }

  getModelCalls(caseId) { return this.db.prepare('SELECT * FROM model_calls WHERE case_id=? ORDER BY id').all(caseId); }

  getCheckpoints(caseId) { return this.db.prepare('SELECT id,case_id,node_id,state_json,created_at FROM checkpoints WHERE case_id=? ORDER BY id').all(caseId); }
}

export { validateDag, normalizeNode, AGENT_AUTO_HANDLER, RELEASE_FLAGS, assertReleaseFlagsFalse };
