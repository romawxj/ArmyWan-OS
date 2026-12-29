import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ADAPTER_NAME, createDispatchPolicy } from './policy.mjs';

// Isolated evidence plugin: mount the same ArmyWan guard, wait for DSH's
// native tool registry, then submit one raw call to a tool supplied by DSH
// itself (for example the built-in `read` or `write`). This is deliberately
// narrower than the product adapter: it has one process-local case/actor, no
// model request, and writes a local probe report rather than issuing authority.
export const name = `${ADAPTER_NAME}-builtin-executor-probe`;
export const inject = ['tools'];

function effectAt(targetPath) {
  if (!existsSync(targetPath)) return { exists: false };
  let content = null;
  try { content = readFileSync(targetPath, 'utf8'); } catch (error) {
    return { exists: true, readable: false, error: String(error?.message ?? error) };
  }
  return { exists: true, readable: true, content };
}

export async function apply(ctx, config = {}) {
  const { resultPath, targetPath, toolName, toolArguments } = config;
  if (!resultPath || !targetPath || !toolName || !toolArguments || typeof toolArguments !== 'object') {
    throw new Error('builtin executor probe requires resultPath, targetPath, toolName, toolArguments');
  }
  const policy = createDispatchPolicy(config);
  ctx.tools.guard((execution) => policy.check(execution));

  const waitStartedAt = Date.now();
  let rootAttempts = 0;
  let rootReady = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    rootAttempts += 1;
    try {
      ctx.tools.getAll();
      rootReady = true;
      break;
    } catch (error) {
      if (error?.code !== 'TOOL_REGISTRY_UNAVAILABLE') throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  const before = effectAt(targetPath);
  const report = {
    schema: 'armywan.dsh-builtin-executor-probe.v1',
    adapter: ADAPTER_NAME,
    observed_at: new Date().toISOString(),
    pipeline: 'ctx.tools.execute',
    model_driven: false,
    tool: toolName,
    targetPath,
    root_ready: rootReady,
    root_wait_ms: Date.now() - waitStartedAt,
    root_attempts: rootAttempts,
    before,
    isError: true,
    error: null,
    effect: null,
  };
  if (rootReady) {
    try {
      const batch = await ctx.tools.execute({
        calls: [{ type: 'tool-call', id: 'call_armywan_builtin_probe', name: toolName, arguments: JSON.stringify(toolArguments) }],
        signal: AbortSignal.timeout(8000),
      });
      const result = batch.results?.[0]?.result;
      if (!result) {
        report.error = { message: 'tool batch returned no result', info: null };
      } else if (result.isError) {
        report.error = { message: result.error?.message ?? String(result.error), info: result.error?.info ?? null };
      } else {
        report.isError = false;
        report.value = result.value;
      }
    } catch (error) {
      report.error = { message: String(error?.message ?? error), info: null };
    }
  } else {
    report.error = {
      message: 'No selected root tool registry became available within the startup wait.',
      info: { name: 'ToolRegistryUnavailableError', code: 'TOOL_REGISTRY_UNAVAILABLE' },
    };
  }
  report.effect = effectAt(targetPath);
  writeFileSync(resultPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
}
