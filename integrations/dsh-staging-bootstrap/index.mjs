/**
 * One-shot staging bring-up helper. It runs inside the isolated DSH runtime and
 * asks DSH's own Settings and Credentials services to persist the text route.
 * Secrets are read from the operator-supplied source only in memory; neither
 * the generated report nor any YAML written here contains a secret value.
 */
import { readFile, writeFile } from 'node:fs/promises';

export const name = 'armywan-staging-bootstrap';
export const inject = ['settings', 'credentials'];

export function apply(ctx, config) {
  // Settings updates can restart dependent model plugins. Do not keep this
  // helper's own apply hook pending across that reload; hand off after boot.
  const timer = setTimeout(() => { void run(ctx, config); }, 0);
  ctx.on('dispose', () => clearTimeout(timer));
}

async function run(ctx, config) {
  const report = {
    schema: 'armywan.staging-settings-bootstrap.v1',
    ok: false,
    runtime: 'isolated-candidate-dsh',
    provider: config.provider,
    model: config.model,
    credential: config.credential,
    steps: [],
  };
  try {
    const source = await readFile(config.sourceFile, 'utf8');
    const doc = JSON.parse(source);
    const secret = doc?.refs?.[config.credential];
    if (typeof secret !== 'string' || secret.length < 8) {
      throw new Error('source credential reference is absent or invalid');
    }
    await ctx.credentials.set(config.credential, secret);
    report.steps.push('credentials.set');
    const info = await ctx.credentials.describe(config.credential);
    report.credentialState = {
      configured: info.configured,
      source: info.source,
      writable: info.writable,
    };

    await ctx.settings.update('llm-pi-ai', { providers: { [config.provider]: config.route } });
    report.steps.push('settings.update:llm-pi-ai');
    await ctx.settings.update('agent-default-model', {
      provider: config.provider,
      model: config.model,
    });
    report.steps.push('settings.update:agent-default-model');

    const descriptors = ctx.settings.describe();
    const selected = descriptors.find((row) => row.ns === 'agent-default-model');
    report.defaultModel = selected?.value
      ? { provider: selected.value.provider, model: selected.value.model }
      : null;
    report.llmPiAiRevision = descriptors.find((row) => row.ns === 'llm-pi-ai')?.revision ?? null;
    report.ok = true;
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error);
  } finally {
    await writeFile(config.reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
}
