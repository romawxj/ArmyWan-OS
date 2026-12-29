import { DatabaseSync } from 'node:sqlite';

/**
 * A deliberately small, process-local DSH guard.
 *
 * The guard is a last-mile check, not an authority issuer: it never creates or
 * consumes approvals. It asks the ArmyWan SQLite ledger whether the configured
 * (caseId, actor) pair has a committed production dispatch and the case is
 * still baseline_ready. Closing the case revokes the allow result.
 *
 * All unspecified tools are protected (default deny). Read-only observation
 * tools may be listed explicitly in the DSH profile configuration. The adapter
 * is bound to one actor/case per process on purpose: multi-session identity
 * mapping is not implemented and must not be claimed as a property of this file.
 */

export const ADAPTER_NAME = 'armywan-dsh-governance';

export const DEFAULT_READ_ONLY_TOOLS = Object.freeze([
  'read',
  'glob',
  'grep',
  'skill',
  'get_goal',
  'list_agents',
]);

const ERROR_NAME = 'ArmyWanGovernanceError';

function fail(code, reason) {
  return {
    allowed: false,
    code,
    reason: `ArmyWan DSH guard denied this tool call (${code}): ${reason}`,
  };
}

function denial(verdict) {
  return {
    reason: verdict.reason,
    info: { name: ERROR_NAME, code: verdict.code },
  };
}

/**
 * @param {object} config
 * @param {string} config.dbPath absolute path to the ArmyWan ledger database
 * @param {string} config.caseId dispatched case bound to this DSH process
 * @param {string} config.actor executors actor that must match dispatches.actor
 * @param {string[]} [config.readOnlyTools] explicit locally read-only tool names
 */
export function createDispatchPolicy(config = {}) {
  const { dbPath, caseId, actor } = config;
  if (typeof dbPath !== 'string' || !dbPath.trim()) {
    throw new Error('ArmyWan DSH adapter: config.dbPath is required');
  }
  if (typeof caseId !== 'string' || !caseId.trim()) {
    throw new Error('ArmyWan DSH adapter: config.caseId is required');
  }
  if (typeof actor !== 'string' || !actor.trim()) {
    throw new Error('ArmyWan DSH adapter: config.actor is required');
  }

  const readOnly = config.readOnlyTools ?? DEFAULT_READ_ONLY_TOOLS;
  if (!Array.isArray(readOnly) || readOnly.some((name) => typeof name !== 'string' || !name.trim())) {
    throw new Error('ArmyWan DSH adapter: config.readOnlyTools must be an array of tool names');
  }
  const readOnlySet = new Set(readOnly);

  /**
   * Return a structured verdict. Never throws for a malformed execution or an
   * unavailable database: both become a denial so an exception cannot turn a
   * policy failure into an allowed tool call.
   */
  function evaluate(execution) {
    const toolName = execution?.name;
    if (typeof toolName !== 'string' || !toolName) {
      return fail('ARMYWAN_EXECUTION_INVALID', 'the execution has no tool name');
    }
    if (readOnlySet.has(toolName)) {
      return { allowed: true, code: 'ARMYWAN_READ_ONLY_ALLOWED', reason: 'explicitly allowed read-only tool', tool: toolName };
    }

    let db;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const row = db.prepare(`
        SELECT c.phase, d.id AS dispatch_id, d.created_at
        FROM dispatches AS d
        JOIN cases AS c ON c.id = d.case_id
        WHERE d.case_id = ? AND d.actor = ? AND c.phase = 'baseline_ready'
        ORDER BY d.id DESC
        LIMIT 1
      `).get(caseId, actor);
      if (!row) {
        return fail('ARMYWAN_DISPATCH_REQUIRED', 'no committed production dispatch authorizes this tool; only read-only tools are permitted before approval');
      }
      return {
        allowed: true,
        code: 'ARMYWAN_DISPATCH_AUTHORIZED',
        reason: 'committed production dispatch is bound to this process-local actor and case',
        tool: toolName,
        caseId,
        actor,
        dispatchId: row.dispatch_id,
        createdAt: row.created_at,
      };
    } catch (error) {
      // Do not put the database path, configuration, or raw error in model
      // facing text. The local runtime report may separately inspect startup.
      return fail('ARMYWAN_ADAPTER_UNAVAILABLE', 'the local authorization ledger could not be read');
    } finally {
      try { db?.close(); } catch { /* fail-closed result is already determined */ }
    }
  }

  /** Cordis ToolGuard-compatible synchronous return value. */
  function check(execution) {
    const verdict = evaluate(execution);
    return verdict.allowed ? undefined : denial(verdict);
  }

  return Object.freeze({ evaluate, check });
}
