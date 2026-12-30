import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// ArmyWan staging-only DSH adapter. It does not register a second Qwen tool.
// It drives the real, installed DSH Settings credential service and the real
// qwen_video_generate tool through DSH's ToolsService.execute pipeline.
export const name = 'armywan-happywan-staging-probe';
export const inject = ['tools'];

const TARGET_REF = 'QWEN_HAPPYWAN_API_KEY';
const TARGET_TOOL = 'qwen_video_generate';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeError(error) {
  return {
    name: error?.name ?? null,
    code: error?.code ?? null,
    message: String(error?.message ?? error ?? 'unknown error'),
    info: error?.info ?? null,
  };
}

function writeReport(path, report) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

function toolNames(ctx) {
  const listed = ctx.tools.getAll();
  if (Array.isArray(listed)) {
    return listed.map((row) => typeof row === 'string' ? row : row?.name).filter(Boolean);
  }
  if (Array.isArray(listed?.tools)) {
    return listed.tools.map((row) => typeof row === 'string' ? row : row?.name).filter(Boolean);
  }
  return Object.keys(listed ?? {});
}

async function waitForTool(ctx) {
  let attempts = 0;
  let lastError = null;
  for (let i = 0; i < 80; i += 1) {
    attempts += 1;
    try {
      const names = toolNames(ctx);
      if (names.includes(TARGET_TOOL)) {
        return { ready: true, attempts, names: names.filter((n) => /qwen|video/.test(n)) };
      }
    } catch (error) {
      lastError = safeError(error);
      if (error?.code !== 'TOOL_REGISTRY_UNAVAILABLE') throw error;
    }
    await sleep(250);
  }
  return { ready: false, attempts, last_error: lastError };
}

async function waitForCredentialService(ctx) {
  for (let i = 0; i < 80; i += 1) {
    const credentials = ctx.get('credentials');
    if (credentials && typeof credentials.resolve === 'function') return credentials;
    await sleep(100);
  }
  throw Object.assign(new Error('DSH credentials service is unavailable'), { code: 'CREDENTIALS_UNAVAILABLE' });
}

async function seedCredential(ctx, config, report) {
  const raw = process.env[config.seedEnv ?? 'ARMYWAN_HAPPYWAN_STAGING_SEED'];
  if (!raw) throw Object.assign(new Error('isolated staging handoff variable is empty'), { code: 'SEED_MISSING' });
  delete process.env[config.seedEnv ?? 'ARMYWAN_HAPPYWAN_STAGING_SEED'];
  const credentials = await waitForCredentialService(ctx);
  await credentials.set(TARGET_REF, raw);
  delete process.env[config.seedEnv ?? 'ARMYWAN_HAPPYWAN_STAGING_SEED'];
  const metadata = await credentials.describe(TARGET_REF);
  let resolved = null;
  try {
    resolved = await credentials.resolve(TARGET_REF);
  } catch (error) {
    report.resolve_error = safeError(error);
  }
  const value = typeof resolved === 'string' ? resolved : resolved?.value;
  report.credential = {
    reference: TARGET_REF,
    backend: 'DSH credentials service in isolated staging home',
    set_completed: true,
    configured: metadata?.configured ?? metadata?.exists ?? value !== undefined,
    source: metadata?.source ?? resolved?.source ?? null,
    writable: metadata?.writable ?? null,
    resolvable: typeof value === 'string' && value.length > 0,
    roundtrip_match: typeof value === 'string' && value === raw,
    secret_value_recorded: false,
  };
  delete report.resolve_error;
  if (!report.credential.roundtrip_match) {
    throw Object.assign(new Error('staging credential round-trip verification failed'), { code: 'SEED_ROUNDTRIP_FAILED' });
  }
}

async function inspectCredential(ctx, report) {
  const credentials = await waitForCredentialService(ctx);
  const metadata = await credentials.describe(TARGET_REF);
  let resolved = null;
  let resolveError = null;
  try {
    resolved = await credentials.resolve(TARGET_REF);
  } catch (error) {
    resolveError = safeError(error);
  }
  const value = typeof resolved === 'string' ? resolved : resolved?.value;
  report.credential = {
    reference: TARGET_REF,
    backend: 'DSH credentials service in isolated staging home',
    configured: metadata?.configured ?? metadata?.exists ?? value !== undefined,
    source: metadata?.source ?? resolved?.source ?? null,
    writable: metadata?.writable ?? null,
    resolvable: typeof value === 'string' && value.length > 0,
    resolve_error: resolveError ? { code: resolveError.code, name: resolveError.name } : null,
    secret_value_recorded: false,
  };
}

export async function apply(ctx, config = {}) {
  if (!config.resultPath || !config.action) {
    throw new Error('armywan staging probe requires resultPath and action');
  }
  const report = {
    schema: 'armywan.happywan-staging.dsh-runtime.v1',
    action: config.action,
    phase: config.phase ?? null,
    observed_at: new Date().toISOString(),
    dsh_home: process.env.DSH_HOME ?? null,
    dsh_profile: process.env.DSH_PROFILE ?? null,
    pipeline: 'ctx.tools.execute',
    tool: TARGET_TOOL,
    ok: false,
    tool_registry: null,
    tool_result: null,
    error: null,
    secret_value_recorded: false,
  };
  try {
    if (config.action === 'seed') {
      await seedCredential(ctx, config, report);
      report.ok = true;
    } else if (config.action === 'inspect') {
      report.tool_registry = await waitForTool(ctx);
      await inspectCredential(ctx, report);
      report.ok = report.tool_registry.ready === true;
      if (!report.ok) report.error = { code: 'QWEN_TOOL_NOT_REGISTERED', message: 'qwen_video_generate was not registered within the readiness wait' };
    } else if (config.action === 'generate') {
      report.tool_registry = await waitForTool(ctx);
      if (!report.tool_registry.ready) {
        throw Object.assign(new Error('qwen_video_generate was not registered within the readiness wait'), { code: 'QWEN_TOOL_NOT_REGISTERED' });
      }
      const args = config.args ?? {};
      const timeout = Number(config.timeoutMs ?? 300000);
      let batch;
      try {
        batch = await ctx.tools.execute({
          calls: [{ type: 'tool-call', id: `call_armywan_happywan_${config.phase ?? 'test'}`, name: TARGET_TOOL, arguments: JSON.stringify(args) }],
          signal: AbortSignal.timeout(timeout),
        });
      } catch (error) {
        report.error = safeError(error);
        report.ok = false;
        writeReport(config.resultPath, report);
        return;
      }
      const result = batch?.results?.[0]?.result;
      if (!result) throw Object.assign(new Error('tool batch returned no result'), { code: 'EMPTY_TOOL_RESULT' });
      if (result.isError) {
        report.tool_result = {
          isError: true,
          error: {
            name: result.error?.name ?? null,
            code: result.error?.code ?? null,
            message: result.error?.message ?? null,
            info: result.error?.info ?? null,
          },
        };
        report.ok = false;
        report.error = report.tool_result.error;
      } else {
        report.tool_result = { isError: false, value: result.value ?? null };
        report.ok = true;
      }
    } else {
      throw Object.assign(new Error(`unsupported staging action: ${config.action}`), { code: 'UNSUPPORTED_ACTION' });
    }
  } catch (error) {
    report.ok = false;
    report.error = safeError(error);
  }
  writeReport(config.resultPath, report);
}
