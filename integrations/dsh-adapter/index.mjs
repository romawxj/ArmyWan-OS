import { writeFileSync } from 'node:fs';
import { ADAPTER_NAME, createDispatchPolicy } from './policy.mjs';

// Cordis ESM plugin contract, verified against the installed DSH
// @deepseek-ai/dsh-tools/src/contracts.ts ToolGuard and index.ts checkGuards().
export const name = ADAPTER_NAME;
export const inject = ['tools'];

/**
 * Load with an isolated DSH profile --patch overlay only. Config:
 *   dbPath: absolute ArmyWan SQLite ledger path
 *   caseId / actor: the one dispatched case and executor bound to this process
 *   readOnlyTools?: explicit names allowed without a dispatch (default local reads only)
 *   probePath?: test-only path; writes evidence from ctx.tools.checkGuards()
 *
 * The guard is registered before any probe output and has no allow-by-pass path.
 */
export function apply(ctx, config = {}) {
  const policy = createDispatchPolicy(config);
  ctx.tools.guard((execution) => policy.check(execution));

  // This optional arm is used only by the staged runtime probe. It calls the
  // real DSH registry's guard evaluator, not a substitute implementation.
  if (config.probePath) {
    const probe = (tool) => {
      const denial = ctx.tools.checkGuards({ name: tool, arguments: {} });
      return denial === undefined ? { tool, allowed: true } : {
        tool,
        allowed: false,
        code: denial.info?.code ?? null,
        reason: denial.reason,
      };
    };
    const report = {
      schema: 'armywan.dsh-runtime-probe.v1',
      adapter: ADAPTER_NAME,
      observed_at: new Date().toISOString(),
      guard_evaluator: 'ctx.tools.checkGuards',
      checks: ['read', 'write', 'apply_patch', 'pwsh'].map(probe),
    };
    writeFileSync(config.probePath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
}
