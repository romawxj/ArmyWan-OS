import { appendFileSync, writeFileSync } from 'node:fs';
import { ADAPTER_NAME, createDispatchPolicy } from './policy.mjs';

// Test-only DSH plugin used by tools/dsh-adapter-runtime-probe.mjs. It mounts
// the same guard and registers a harmless marker tool, then submits one real
// tool call through the real ToolsService.execute pipeline (no model request).
export const name = `${ADAPTER_NAME}-executor-probe`;
export const inject = ['tools'];

export async function apply(ctx, config = {}) {
  if (!config.markerPath || !config.resultPath) {
    throw new Error('executor probe requires markerPath and resultPath');
  }
  const policy = createDispatchPolicy(config);
  ctx.tools.guard((execution) => policy.check(execution));

  const toolName = 'armywan_probe_effect';
  const nonce = String(config.nonce ?? 'armywan-executor-probe');
  let bodyCalls = 0;
  ctx.tools.register({
    name: toolName,
    description: 'ArmyWan test-only harmless marker tool; not a production tool.',
    parameters: {
      type: 'object',
      properties: { nonce: { type: 'string' } },
      required: ['nonce'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { called: { type: 'boolean' }, nonce: { type: 'string' } },
        required: ['called', 'nonce'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args) {
      bodyCalls += 1;
      appendFileSync(config.markerPath, JSON.stringify({ nonce: args.nonce, call: bodyCalls }) + '\n', 'utf8');
      return { called: true, nonce: args.nonce };
    },
  });

  // The bundle's native registry is a sibling plugin. Loader may activate it
  // just after this probe; wait for a selected root instead of racing startup.
  // This only waits for DSH readiness and does not bypass the guard.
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

  const report = {
    schema: 'armywan.dsh-executor-probe.v1',
    adapter: ADAPTER_NAME,
    observed_at: new Date().toISOString(),
    pipeline: 'ctx.tools.execute',
    tool: toolName,
    nonce,
    root_ready: rootReady,
    root_wait_ms: Date.now() - waitStartedAt,
    root_attempts: rootAttempts,
    tool_body_calls: 0,
    isError: true,
    error: null,
  };
  if (rootReady) {
    try {
      const batch = await ctx.tools.execute({
        calls: [{ type: 'tool-call', id: 'call_armywan_executor_probe', name: toolName, arguments: JSON.stringify({ nonce }) }],
        signal: AbortSignal.timeout(5000),
      });
      const result = batch.results[0]?.result;
      if (!result) {
        report.error = { message: 'tool batch returned no result', info: null };
      } else if (result.isError) {
        report.isError = true;
        report.error = { message: result.error.message, info: result.error.info ?? null };
      } else {
        report.isError = false;
        report.error = null;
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
  report.tool_body_calls = bodyCalls;
  writeFileSync(config.resultPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
}
