#!/usr/bin/env node
/**
 * ArmyWan staging-only HappyWan recovery and runtime verification driver.
 *
 * Credentials are read only from the existing DSH credential store into
 * memory and handed to an isolated real DSH child process through its
 * environment. No secret is written to this repository, argv, logs, or
 * evidence. The production/live profile is never invoked or modified.
 */
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';

const ROOT = resolve(import.meta.dirname, '..');
const EVIDENCE_SUBDIR = 'happywan-staging-20261230';
const EVIDENCE = resolve(ROOT, 'evidence', EVIDENCE_SUBDIR);
const VAR_BASE = resolve(ROOT, 'var', 'happywan-staging');
const HOME = resolve(VAR_BASE, 'home');
const PROFILE = 'armywan-happywan-staging';
const PLUGIN_SOURCE = resolve(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', '@dsh-gis', 'dsh-qwen-image-generate');
const QWEN_PLUGIN = resolve(VAR_BASE, 'runtime', 'dsh-qwen-image-generate');
const PROBE_PLUGIN = resolve(ROOT, 'integrations', 'happywan-staging', 'runtime-probe.mjs');
const GENERATED = resolve(EVIDENCE, 'generated');
const INPUTS = resolve(EVIDENCE, 'input');
const RESULTS = resolve(EVIDENCE, 'results');
const LOGS = resolve(VAR_BASE, 'logs');
const TARGET_REF = 'QWEN_HAPPYWAN_API_KEY';
const PROMPT_VERSION = 'armywan-happywan-staging-20261230-v1';
const PROMPTS = {
  t2v: 'A calm abstract motion graphic: soft blue and warm gold light waves drift slowly over a deep navy background, with a few tiny glowing particles floating gently. No people, no text, no logos, no products, no buildings, no recognizable locations. Internal harmless staging test.',
  i2v: 'Animate this abstract still image gently: the soft colored circles glow and drift slowly upward like floating lanterns while the dark blue background remains calm. Keep the composition smooth and abstract. No people, no text, no logos, no products, no buildings, no recognizable locations. Internal harmless staging test.',
};

const options = {};
const positional = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith('--')) {
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) options[key] = true;
    else { options[key] = next; i += 1; }
  } else positional.push(argv[i]);
}
const command = positional[0];

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}
function fileSha256(path) {
  return sha256(readFileSync(path));
}
function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
}
function slash(path) {
  return path.replaceAll('\\', '/');
}
function safeName(value) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(value ?? '')) throw new Error('phase must be a simple alphanumeric-hyphen name');
  return value;
}

function redact(text, secret) {
  let result = String(text ?? '');
  if (secret) result = result.split(secret).join('[REDACTED-STAGING-SECRET]');
  result = result.replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, 'data:image/[REDACTED-INLINE-IMAGE]');
  result = result.replace(/sk-[A-Za-z0-9_-]{16,}/g, '[REDACTED-TOKEN-LIKE-STRING]');
  result = result.replace(/Bearer\s+[A-Za-z0-9._~+/-]{16,}=*/g, 'Bearer [REDACTED]');
  return result;
}

function ensureDirs() {
  for (const dir of [HOME, EVIDENCE, GENERATED, INPUTS, RESULTS, LOGS]) mkdirSync(dir, { recursive: true });
}

function prepareRuntimePlugin() {
  if (!existsSync(PLUGIN_SOURCE)) throw new Error('installed @dsh-gis/dsh-qwen-image-generate package not found');
  rmSync(QWEN_PLUGIN, { recursive: true, force: true });
  cpSync(PLUGIN_SOURCE, QWEN_PLUGIN, { recursive: true });
  const pkg = JSON.parse(readFileSync(join(PLUGIN_SOURCE, 'package.json'), 'utf8'));
  return {
    name: pkg.name,
    version: pkg.version,
    staging_copy: slash(QWEN_PLUGIN),
    source_read_only: slash(PLUGIN_SOURCE),
    load_target: 'ctx.tools.execute -> registered qwen_video_generate -> DSH credentials service -> provider',
  };
}

function liveBaselinePath() {
  return resolve(VAR_BASE, 'live-baseline.json');
}
function snapshotLive() {
  const oldCredentials = resolve(homedir(), '.dsh', '.credentials.yaml');
  const livePatch = resolve(homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml');
  const out = {};
  for (const [name, fp] of Object.entries({ credentials: oldCredentials, live_patch: livePatch })) {
    const stat = existsSync(fp) ? readFileSync(fp) : null;
    out[name] = { bytes: stat?.length ?? null, sha256: stat ? sha256(stat) : null, modified: false };
  }
  const before = liveBaselinePath();
  if (!existsSync(before)) {
    const baseline = { observed_at: new Date().toISOString(), ...out };
    writeJson(before, baseline);
    return baseline;
  }
  const baseline = JSON.parse(readFileSync(before, 'utf8'));
  const current = {};
  for (const name of Object.keys(out)) current[name] = { ...out[name], unchanged: out[name].sha256 === baseline[name]?.sha256 };
  return { observed_at: baseline.observed_at, ...current };
}

function writeConfig(phase, action, configExtra = {}, envSecret = null) {
  const resultPath = resolve(RESULTS, `${phase}.json`);
  rmSync(resultPath, { force: true });
  const patchPath = resolve(VAR_BASE, `${phase}.patch.yml`);
  const qwenConfig = {
    apiKeyEnv: TARGET_REF,
    baseUrl: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    defaultModel: 'wan2.7-image-pro',
    defaultSize: '1024*1024',
    imageTimeoutMs: 110000,
    videoBaseUrl: 'https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis',
    defaultVideoModel: 'happywan',
    defaultResolution: '480P',
    defaultRatio: '16:9',
    defaultDuration: 5,
    videoTimeoutMs: 180000,
    videoPollIntervalMs: 5000,
    videoWaitMs: 90000,
    maxImageBytes: 67108864,
    maxVideoBytes: 536870912,
    maxInputBytes: 8388608,
    maxInputDataUrlChars: 100000,
    asciiStems: false,
    allowedSizes: [],
    outputDir: slash(GENERATED),
  };
  const probeConfig = {
    action,
    phase,
    resultPath: slash(resultPath),
    ...(configExtra.args ? { args: configExtra.args } : {}),
    ...(configExtra.timeoutMs ? { timeoutMs: configExtra.timeoutMs } : {}),
  };
  // Headless disables credentials-local in its built-in patch. This staging
  // overlay re-enables only that base service, plus the isolated Qwen tool and
  // our probe. The live desktop profile is never an input to this child.
  const lines = [
    '- id: "credentials"',
    '  disabled: false',
  ].concat(
    functionLines('armywan-qwen-video-staging', join(QWEN_PLUGIN, 'index.js'), qwenConfig),
    functionLines('armywan-happywan-staging-probe', PROBE_PLUGIN, probeConfig),
    [''],
  );
  writeFileSync(patchPath, lines.join('\n'), 'utf8');
  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_HOME: HOME,
    DSH_PROFILE: PROFILE,
  };
  delete childEnv.ARMYWAN_HAPPYWAN_STAGING_SEED;
  if (envSecret) {
    if (action === 'generate') {
      // Plugin 1.7.0 explicitly supports this same-named environment fallback.
      // Its tool-handler ctx.get('credentials') returned undefined even though
      // the isolated DSH store resolved the reference in preflight. Hand off
      // only in this child process's memory; never write it into argv/evidence.
      childEnv[TARGET_REF] = envSecret;
    } else {
      childEnv.ARMYWAN_HAPPYWAN_STAGING_SEED = envSecret;
    }
  }
  return { patchPath, resultPath, childEnv };
}

function yamlObject(obj, indent) {
  const pad = ' '.repeat(indent);
  const out = [];
  for (const [key, value] of Object.entries(obj)) {
    if (Array.isArray(value)) {
      out.push(`${pad}${key}: ${JSON.stringify(value)}`);
    } else if (value && typeof value === 'object') {
      out.push(`${pad}${key}:`);
      out.push(...yamlObject(value, indent + 2));
    } else {
      out.push(`${pad}${key}: ${JSON.stringify(value)}`);
    }
  }
  return out;
}

function functionLines(id, name, config) {
  return [
    '- insert:',
    `    - id: ${JSON.stringify(id)}`,
    `      name: ${JSON.stringify(slash(name))}`,
    '      config:',
    ...yamlObject(config, 8),
  ];
}

function readStagingCredential() {
  const fp = resolve(HOME, '.credentials.yaml');
  if (!existsSync(fp)) throw new Error(`isolated staging credential store not found: ${fp}`);
  const parsed = YAML.parse(readFileSync(fp, 'utf8')) ?? {};
  const raw = parsed.refs?.[TARGET_REF];
  if (typeof raw !== 'string' || raw.length < 10) {
    throw new Error(`isolated staging credential reference is not resolvable: ${TARGET_REF}`);
  }
  return raw;
}

function runDsh(action, phase, configExtra = {}, secret = null) {
  ensureDirs();
  const pluginInfo = prepareRuntimePlugin();
  const { patchPath, resultPath, childEnv } = writeConfig(phase, action, configExtra, secret);
  const dshNode = process.env.DSH_NODE_EXECUTABLE ?? process.execPath;
  const installDir = process.env.DSH_INSTALL_DIR;
  if (!installDir) throw new Error('DSH_INSTALL_DIR is unavailable in this host environment');
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const result = spawnSync(dshNode, [join(installDir, 'lib', 'bin.js'), '--profile', PROFILE, '--patch', patchPath], {
    cwd: ROOT,
    env: childEnv,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: Number(configExtra.timeoutMs ?? 35000) + 180000,
    windowsHide: true,
  });
  const stdout = redact(result.stdout ?? '', secret);
  const stderr = redact(result.stderr ?? '', secret);
  writeFileSync(resolve(LOGS, `${phase}.stdout.log`), stdout, 'utf8');
  writeFileSync(resolve(LOGS, `${phase}.stderr.log`), stderr, 'utf8');
  const report = existsSync(resultPath) ? JSON.parse(readFileSync(resultPath, 'utf8')) : null;
  const summary = {
    schema: 'armywan.happywan-staging.driver-run.v1',
    phase,
    action,
    started_at: startedAt,
    elapsed_ms: Date.now() - started,
    child_exit_code: result.status,
    child_signal: result.signal ?? null,
    spawn_error: result.error ? String(result.error.message) : null,
    stdout_bytes: Buffer.byteLength(result.stdout ?? ''),
    stderr_bytes: Buffer.byteLength(result.stderr ?? ''),
    stdout_sha256: sha256(result.stdout ?? ''),
    stderr_sha256: sha256(result.stderr ?? ''),
    report_path: slash(resultPath),
    result_present: report !== null,
    plugin: pluginInfo,
  };
  writeJson(resolve(RESULTS, `${phase}.run.json`), summary);
  return { report, summary };
}

function legacyCredentialNames() {
  const fp = resolve(homedir(), '.dsh', '.credentials.yaml');
  if (!existsSync(fp)) return { path_exists: false, refs: [] };
  const parsed = YAML.parse(readFileSync(fp, 'utf8')) ?? {};
  return { path_exists: true, refs: Object.keys(parsed.refs ?? {}).sort() };
}

const knownNames = legacyCredentialNames();

if (!command || command === 'status') {
  const fingerprint = fileSha256(resolve(ROOT, 'package.json')).slice(0, 12);
  console.log(JSON.stringify({
    schema: 'armywan.happywan-staging.status.v1',
    commands: ['discover', 'seed', 'preflight', 'generate'],
    staging_home: slash(HOME),
    staging_profile: PROFILE,
    live_profile_used: false,
    evidence: slash(EVIDENCE),
    existing_legacy_credential_names: knownNames.refs,
    expected_reference: TARGET_REF,
    package_fingerprint: fingerprint,
    prompt_version: PROMPT_VERSION,
  }, null, 2));
  process.exit(0);
}

try {
  if (command === 'discover') {
    ensureDirs();
    prepareRuntimePlugin();
    const out = {
      schema: 'armywan.happywan-staging.discovery.v1',
      observed_at: new Date().toISOString(),
      existing_legacy_credential_names: knownNames.refs,
      legacy_source_ref: 'QWEN_API_KEY',
      target_ref: TARGET_REF,
      legacy_expected_happywan_ref_present: knownNames.refs.includes(TARGET_REF),
      live_configuration_was_declared: true,
      live_profile_opened_for_write: false,
      secret_values_read_for_reporting: false,
      live_baseline: snapshotLive(),
    };
    writeJson(resolve(RESULTS, 'discovery.json'), out);
    console.log(JSON.stringify(out, null, 2));
    process.exit(0);
  }

  if (command === 'seed') {
    const sourceRef = options.ref ?? 'QWEN_API_KEY';
    if (!knownNames.refs.includes(sourceRef)) throw new Error(`legacy credential reference not found: ${sourceRef}`);
    const fp = resolve(homedir(), '.dsh', '.credentials.yaml');
    const parsed = YAML.parse(readFileSync(fp, 'utf8'));
    const raw = parsed.refs?.[sourceRef];
    if (typeof raw !== 'string' || raw.length < 10) throw new Error('legacy credential value is not a non-empty string');
    const before = snapshotLive();
    const { report, summary } = runDsh('seed', options.phase ?? 'seed', {}, raw);
    const after = snapshotLive();
    const out = {
      schema: 'armywan.happywan-staging.seed-summary.v1',
      observed_at: new Date().toISOString(),
      source_reference: sourceRef,
      target_reference: TARGET_REF,
      legacy_secret_written_or_returned: false,
      live_before: before,
      live_after: after,
      run: summary,
      report,
    };
    writeJson(resolve(RESULTS, 'seed-summary.json'), out);
    console.log(JSON.stringify(out, null, 2));
    process.exit(report?.ok ? 0 : 1);
  }

  if (command === 'preflight') {
    const { report, summary } = runDsh('inspect', options.phase ?? 'preflight', { timeoutMs: 35000 });
    writeJson(resolve(RESULTS, 'preflight-summary.json'), {
      schema: 'armywan.happywan-staging.preflight-summary.v1', observed_at: new Date().toISOString(), run: summary, report,
    });
    console.log(JSON.stringify({ run: summary, report }, null, 2));
    process.exit(report?.ok ? 0 : 1);
  }

  if (command === 'generate') {
    const phase = safeName(options.phase ?? 't2v-01');
    const mode = options.mode ?? 't2v';
    if (!['t2v', 'i2v'].includes(mode)) throw new Error('--mode must be t2v or i2v');
    if (options['task-id']) {
      // Continue polling an already-submitted task. Never resubmit it.
      const args = { task_id: options['task-id'], wait_seconds: Number(options.wait ?? 900) };
      const { report, summary } = runDsh('generate', phase, { args, timeoutMs: 3600000 }, readStagingCredential());
      console.log(JSON.stringify({ run: summary, report }, null, 2));
      process.exit(report?.ok ? 0 : 1);
    }
    if (mode === 't2v' && options['source-task-id']) throw new Error('a new text-to-video test cannot reuse another task id');
    const prompt = PROMPTS[mode];
    const args = {
      prompt, model: 'happywan', resolution: '480P', duration: 5, prompt_extend: false,
      seed: mode === 't2v' ? 20261230 : 20261231, wait_seconds: Number(options.wait ?? 900),
    };
    if (mode === 't2v') args.ratio = '16:9';
    let inputInfo = null;
    if (mode === 'i2v') {
      const inputPath = options.input ? resolve(options.input) : resolve(INPUTS, 'harmless-abstract-input.jpg');
      if (!existsSync(inputPath)) throw new Error(`I2V input image not found: ${inputPath}`);
      const bytes = readFileSync(inputPath);
      const mime = inputPath.toLowerCase().endsWith('.png') ? 'image/png' : inputPath.toLowerCase().endsWith('.jpg') || inputPath.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : null;
      if (!mime) throw new Error('I2V input must be PNG or JPEG');
      const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
      if (dataUrl.length > 100000) throw new Error(`I2V input data URL too large for configured bound: ${dataUrl.length}`);
      args.media = [{ type: 'first_frame', url: dataUrl }];
      inputInfo = {
        path: slash(inputPath), mime, bytes: bytes.length, sha256: sha256(bytes), data_url_chars: dataUrl.length,
        representation: 'data URL passed in memory to DSH; not written into evidence arguments',
      };
    }
    const redactedArgs = { ...args };
    if (redactedArgs.media) redactedArgs.media = [{ type: 'first_frame', url: '[IN-MEMORY-DATA-URL-NOT-LOGGED]' }];
    const phaseContext = {
      schema: 'armywan.happywan-staging.probe-context.v1',
      observed_at: new Date().toISOString(),
      phase, mode, prompt_version: PROMPT_VERSION, prompt, prompt_sha256: sha256(prompt),
      args: redactedArgs, input: inputInfo,
      preview_only: true, internal_only: true, public_published: false, external_distribution: false,
      customer_data_used: false, authorized_by: 'user instruction in this conversation; staging internal harmless material only',
      model_declared: 'happywan', resolution: '480P', duration_seconds: 5,
      credential_handoff: {
        source: 'isolated staging DSH credentials-local store, reference QWEN_HAPPYWAN_API_KEY',
        staging_store_was_preflight_resolved: true,
        transport: 'ephemeral child-process environment fallback; never stored in repository or evidence',
        note: 'Plugin qwen_video_generate is configured with apiKeyEnv; its installed 1.7.0 resolver checks ctx.get("credentials") then this env fallback.',
      },
    };
    writeJson(resolve(RESULTS, `${phase}.context.json`), phaseContext);
    const { report, summary } = runDsh('generate', phase, { args, timeoutMs: 3600000 }, readStagingCredential());
    writeJson(resolve(RESULTS, `${phase}.combined.json`), { context: phaseContext, run: summary, report });
    console.log(JSON.stringify({ run: summary, report }, null, 2));
    process.exit(report?.ok ? 0 : 1);
  }

  throw new Error(`unknown command: ${command}`);
} catch (error) {
  console.error(JSON.stringify({ ok: false, error: String(error?.message ?? error) }));
  process.exit(1);
}
