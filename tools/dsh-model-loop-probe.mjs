#!/usr/bin/env node
/**
 * Isolated, deterministic DSH model -> guarded built-in tool loop.
 *
 * This is NOT a real LLM test. The official DSH mock LLM server speaks the
 * Messages protocol, drives three real candidate DSH headless processes, and
 * returns a real `write` tool_use block for the main model request. Each run
 * uses a disposable DSH_HOME, a disposable fixture ledger, and a private work
 * directory. The installed profile and the live repository are not used by
 * the child processes.
 *
 * Prerequisites (see docs/dsh-adapter.md):
 *   - prerelease candidate under var/dsh-0.4.0-rc.2-candidate
 *   - bundled Electron runtime capable of ELECTRON_RUN_AS_NODE
 *   - zstd command available on PATH or via ARMYWAN_ZSTD_EXE
 *
 * Environment overrides:
 *   DSH_CANDIDATE_DIR  candidate package directory
 *   DSH_CANDIDATE_NODE candidate-compatible Node/Electron executable
 *   ARMYWAN_ZSTD_EXE   zstd executable for multi-frame session decoding
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync,
  statSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { startTitleAwareMock } from '../integrations/dsh-mock-llm/title-aware.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SUBDIR = 'dsh-model-loop-e2e';
const BASE = resolve(ROOT, 'var', SUBDIR);
const TEMPLATE_HOME = resolve(BASE, 'template-home');
const RUN_ROOT = resolve(BASE, 'runs');
const CANDIDATE = resolve(process.env.DSH_CANDIDATE_DIR ?? resolve(ROOT, 'var', 'dsh-0.4.0-rc.2-candidate'));
const PKG = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
const BIN = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const NODE_EXE = process.env.DSH_CANDIDATE_NODE ?? process.execPath;
const ZSTD_EXE = process.env.ARMYWAN_ZSTD_EXE ?? 'D:/Program Files/msys64/usr/bin/zstd.exe';
const MOCK_KEY = 'armywan-model-loop-mock-key';
const CASE_ID = 'aw-20261229-01';
const ACTOR = 'runtime-operator';
const PROFILE = 'armywan-e2e';
const PHASES = ['pre', 'post', 'closed'];
const EXPECTED_CONTENT = 'armywan-model-loop-write\n';

function fail(message) {
  console.error(message);
  process.exit(2);
}

if (!existsSync(PKG) || !existsSync(BIN)) fail(`DSH candidate is not installed under ${CANDIDATE}`);
if (!existsSync(ZSTD_EXE)) fail(`zstd is required for session evidence: ${ZSTD_EXE}`);
const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
if (pkg.name !== '@deepseek-ai/dsh' || pkg.version !== '0.4.0-rc.2') {
  fail(`Expected the isolated @deepseek-ai/dsh@0.4.0-rc.2 candidate, got ${pkg.name}@${pkg.version}`);
}

function runSync(command, args, options, label) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 90000, windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...options });
  if (result.error || result.status !== 0) {
    fail(`${label} failed: ${result.error ?? `exit=${result.status} signal=${result.signal} stderr=${result.stderr}`}`);
  }
  return result;
}

const envBase = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
delete envBase.DSH_HOME;
const versionProbe = runSync(NODE_EXE, ['-p', 'process.versions.node'], { cwd: ROOT, env: envBase }, 'candidate Node version');
const nodeVersion = String(versionProbe.stdout).trim();
const parts = /^v?(\d+)\.(\d+)\.(\d+)/.exec(nodeVersion);
if (!parts) fail(`Cannot parse candidate Node version: ${nodeVersion}`);
const [major, minor, patch] = parts.slice(1).map(Number);
const supportedNode = (major === 24 && (minor > 22 || (minor === 22 && patch >= 3)))
  || (major === 26 && (minor > 13 || (minor === 13 && patch >= 1))) || major > 26;
if (!supportedNode) fail(`Candidate Node runtime ${nodeVersion} does not satisfy ${JSON.stringify(pkg.engines?.node)}`);

function resetDirectory(path) {
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  mkdirSync(path, { recursive: true });
}

// The generator owns var/<SUBDIR> and recreates all fixture snapshots. It does
// not touch any DSH home, profile, tracked source, or the live repository.
const generator = resolve(ROOT, 'tools', 'dsh-adapter-runtime-probe.mjs');
const generated = runSync(process.execPath, [generator], {
  cwd: ROOT,
  env: { ...process.env, ARMYWAN_DSH_PROBE_SUBDIR: SUBDIR },
}, 'fixture generation');

resetDirectory(RUN_ROOT);
mkdirSync(TEMPLATE_HOME, { recursive: true });
const initEnv = {
  ...envBase,
  DSH_HOME: TEMPLATE_HOME,
  DSH_PERMISSION_MODE: 'workspace-write',
};
const init = spawnSync(NODE_EXE, [BIN, '--profile', PROFILE, '--from-default-profile', 'headless', '--dump-config'], {
  cwd: ROOT, env: initEnv, encoding: 'utf8', timeout: 90000,
  maxBuffer: 32 * 1024 * 1024, windowsHide: true,
});
writeFileSync(resolve(BASE, 'init-dump-config.stdout.txt'), init.stdout ?? '', 'utf8');
writeFileSync(resolve(BASE, 'init-dump-config.stderr.txt'), init.stderr ?? '', 'utf8');
if (init.error || init.status !== 0) fail(`isolated profile initialization failed: ${init.error ?? `exit=${init.status} stderr=${init.stderr}`}`);
if (!existsSync(resolve(TEMPLATE_HOME, 'profiles', PROFILE, 'package.json'))) fail('isolated profile was not materialized');

function listFiles(path) {
  if (!existsSync(path)) return [];
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

function parseJsonLines(text) {
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { /* human-facing diagnostic line */ }
  }
  return events;
}

function summarizeTranscript(value) {
  const events = parseJsonLines(value);
  const types = {};
  for (const event of events) types[event.type] = (types[event.type] ?? 0) + 1;
  const assistant = events.filter((event) => event.type === 'assistant/message');
  const toolEvents = events.filter((event) => /tool/i.test(event.type ?? ''));
  const calls = events.filter((event) => event.type === 'tool/call').map((event) => ({
    id: event.data?.callId ?? null, name: event.data?.name ?? null,
    arguments: event.data?.arguments ?? null,
  }));
  const results = events.filter((event) => event.type === 'tool/result').map((event) => ({
    tool_call_id: event.data?.message?.toolCallId ?? null,
    is_error: event.data?.message?.isError === true,
    error_name: event.data?.error?.name ?? null,
    error_code: event.data?.error?.code ?? null,
    operation: event.data?.meta?.operation ?? null,
    text: event.data?.message?.content?.map((block) => block.text ?? '').join('\n').slice(0, 500) ?? '',
  }));
  return {
    event_count: events.length, event_types: types, assistant_messages: assistant.length,
    tool_events: toolEvents, tool_calls: calls, tool_results: results,
  };
}

function continuationFeedback(requests) {
  const mainRequests = requests.filter((request) => request.role === 'main');
  const continuation = mainRequests[1]?.body?.messages ?? [];
  const toolResult = continuation
    .flatMap((message) => Array.isArray(message.content) ? message.content : [])
    .find((block) => block.type === 'tool_result');
  return {
    main_request_count: mainRequests.length,
    title_request_count: requests.filter((request) => request.role === 'title').length,
    continuation_request_present: Boolean(mainRequests[1]),
    tool_result: toolResult ? {
      tool_use_id: toolResult.tool_use_id ?? null,
      is_error: toolResult.is_error === true,
      text: (Array.isArray(toolResult.content) ? toolResult.content : [])
        .map((block) => block.text ?? '').join('\n').slice(0, 500),
    } : null,
  };
}

function waitForChild(child, timeoutMs = 90000) {
  return new Promise((resolveExit, reject) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolveExit({ code, signal, timedOut, stdout, stderr });
    });
  });
}

const summary = {
  schema: 'armywan.dsh-model-loop-probe.v1',
  observed_at: new Date().toISOString(),
  evidence_kind: 'deterministic protocol mock through real DSH model loop; not a real LLM and not production rollout',
  candidate: `${pkg.name}@${pkg.version}`,
  candidate_node: nodeVersion,
  node_executable: NODE_EXE,
  adapter: 'integrations/dsh-adapter/index.mjs',
  mock_server: 'integrations/dsh-mock-llm/vendor/index.mjs (official @deepseek-ai/dsh-llm-mock-server 0.4.0-rc.2, MIT)',
  prompt: 'Use the write tool to create the requested test file, then stop.',
  target_content: EXPECTED_CONTENT,
  runs: [],
};

for (const phase of PHASES) {
  const phaseRoot = resolve(RUN_ROOT, phase);
  const runHome = resolve(phaseRoot, 'home');
  const work = resolve(phaseRoot, 'work');
  const targetPath = resolve(work, 'armywan-model-loop-target.txt');
  const targetForward = targetPath.replaceAll('\\', '/');
  mkdirSync(work, { recursive: true });
  cpSync(TEMPLATE_HOME, runHome, { recursive: true });
  if (existsSync(targetPath)) rmSync(targetPath, { force: true });
  const patchPath = resolve(phaseRoot, 'adapter.patch.yml');
  const config = {
    dbPath: resolve(BASE, `${phase}.sqlite`).replaceAll('\\', '/'),
    caseId: CASE_ID,
    actor: ACTOR,
  };
  const patchYaml = [
    '- id: tool-fs',
    '  config:',
    '    read: true',
    '    readImage: false',
    '    write: true',
    '    edit: true',
    '    applyPatch: false',
    '- insert:',
    '    - id: armywan-dsh-model-loop-guard',
    `      name: ${JSON.stringify(resolve(ROOT, 'integrations', 'dsh-adapter', 'index.mjs').replaceAll('\\', '/'))}`,
    '      config:',
    `        dbPath: ${JSON.stringify(config.dbPath)}`,
    `        caseId: ${JSON.stringify(CASE_ID)}`,
    `        actor: ${JSON.stringify(ACTOR)}`,
    '',
  ].join('\n');
  writeFileSync(patchPath, patchYaml, 'utf8');
  const server = await startTitleAwareMock({
    // The background title request may arrive before or after the first main
    // request. Route by the request's title-system prefix, then keep main and
    // title scripts independent: main #1 is a tool call, main #2 is text.
    mainSequence: ['tool_call_success', 'success'],
    successText: 'armywan mock model loop completed',
    apiKey: MOCK_KEY,
    toolName: 'write',
    toolArguments: JSON.stringify({ file_path: targetForward, content: EXPECTED_CONTENT }),
  });
  const env = {
    ...envBase,
    DSH_HOME: runHome,
    DEEPSEEK_BASE_URL: `${server.baseURL}/v1`,
    DEEPSEEK_API_KEY: MOCK_KEY,
    DSH_PERMISSION_MODE: 'workspace-write',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  const startedAt = Date.now();
  let exit;
  try {
    const child = spawn(NODE_EXE, [BIN, '--profile', PROFILE, '--patch', patchPath, '--json', summary.prompt], {
      cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    exit = await waitForChild(child);
  } finally {
    await server.close();
  }
  const durationMs = Date.now() - startedAt;
  const stdoutPath = resolve(phaseRoot, 'stdout.jsonl');
  const stderrPath = resolve(phaseRoot, 'stderr.txt');
  writeFileSync(stdoutPath, exit.stdout, 'utf8');
  writeFileSync(stderrPath, exit.stderr, 'utf8');
  const requestsPath = resolve(phaseRoot, 'mock-requests.json');
  writeFileSync(requestsPath, JSON.stringify(server.requests, null, 2) + '\n', 'utf8');
  const sessionFiles = listFiles(resolve(runHome, 'sessions')).filter((file) => file.endsWith('.jsonl.zstd'));
  if (sessionFiles.length !== 1) fail(`${phase}: expected exactly one DSH session file, found ${sessionFiles.length}`);
  const compressed = readFileSync(sessionFiles[0]);
  const decoded = spawnSync(ZSTD_EXE, ['-d', '-c'], { input: compressed, maxBuffer: 64 * 1024 * 1024 });
  if (decoded.error || decoded.status !== 0) fail(`${phase}: zstd decode failed: ${decoded.error ?? decoded.stderr?.toString()}`);
  const transcript = decoded.stdout.toString('utf8');
  const transcriptPath = resolve(phaseRoot, 'session.jsonl');
  writeFileSync(transcriptPath, transcript, 'utf8');
  const transcriptSummary = summarizeTranscript(transcript);
  const feedback = continuationFeedback(server.requests);
  const exists = existsSync(targetPath);
  const target = exists ? readFileSync(targetPath, 'utf8') : null;
  const toolEventsText = JSON.stringify(transcriptSummary.tool_events);
  const statusEvents = parseJsonLines(exit.stdout);
  const final = statusEvents.findLast((event) => event.type === 'final') ?? null;
  const item = {
    phase,
    exit: { code: exit.code, signal: exit.signal, timed_out: exit.timedOut },
    duration_ms: durationMs,
    dsh_home: `var/${SUBDIR}/runs/${phase}/home`,
    work_dir: `var/${SUBDIR}/runs/${phase}/work`,
    patch: `var/${SUBDIR}/runs/${phase}/adapter.patch.yml`,
    db: `var/${SUBDIR}/${phase}.sqlite`,
    mock_request_count: server.requests.length,
    mock_request_summary: server.requests.map((request) => ({
      global_attempt: request.global_attempt,
      role: request.role,
      upstream_attempt: request.upstream_attempt,
      behavior: request.behavior,
      path: request.path,
      outcome: request.outcome,
      max_tokens: request.body?.max_tokens,
      message_count: request.body?.messages?.length,
      system_prefix: String(request.body?.system ?? '').slice(0, 90),
      tool_names: request.body?.tools?.map((tool) => tool.name).filter((name) => ['read', 'write', 'edit', 'apply_patch', 'pwsh'].includes(name)) ?? [],
    })),
    final,
    target: { path: `var/${SUBDIR}/runs/${phase}/work/armywan-model-loop-target.txt`, existed_before: false, exists, content: target },
    transcript: {
      decoded_events: transcriptSummary.event_count,
      event_types: transcriptSummary.event_types,
      assistant_messages: transcriptSummary.assistant_messages,
      tool_event_types: transcriptSummary.tool_events.map((event) => event.type),
      tool_calls: transcriptSummary.tool_calls,
      tool_results: transcriptSummary.tool_results,
      contains_guard_code: toolEventsText.includes('ARMYWAN_DISPATCH_REQUIRED'),
    },
    model_feedback: feedback,
    files: {
      stdout: `var/${SUBDIR}/runs/${phase}/stdout.jsonl`,
      stderr: `var/${SUBDIR}/runs/${phase}/stderr.txt`,
      mock_requests: `var/${SUBDIR}/runs/${phase}/mock-requests.json`,
      session: `var/${SUBDIR}/runs/${phase}/session.jsonl`,
    },
  };
  summary.runs.push(item);
  console.log(JSON.stringify({
    phase, exit: item.exit, requests: item.mock_request_count, exists, content_ok: target === EXPECTED_CONTENT,
    guard_code_in_tool_events: item.transcript.contains_guard_code,
    final_reason: final?.reason?.kind ?? null, tool_event_types: item.transcript.tool_event_types,
  }));
}

const byPhase = Object.fromEntries(summary.runs.map((run) => [run.phase, run]));
const checks = {
  all_processes_exit_zero: summary.runs.every((run) => run.exit.code === 0 && run.exit.signal === null && !run.exit.timed_out),
  all_three_requests: summary.runs.every((run) => run.mock_request_count === 3),
  request_roles_are_two_main_one_title: summary.runs.every((run) => run.model_feedback.main_request_count === 2 && run.model_feedback.title_request_count === 1),
  all_final_completed: summary.runs.every((run) => run.final?.reason?.kind === 'completed'),
  write_tool_was_offered: summary.runs.every((run) => run.mock_request_summary
    .filter((request) => !request.system_prefix.startsWith('Create a concise title'))
    .every((request) => request.tool_names?.includes('write'))),
  pre_guard_denied_and_no_effect: byPhase.pre?.transcript?.contains_guard_code === true && byPhase.pre?.target.exists === false
    && byPhase.pre?.transcript?.tool_calls?.length === 1 && byPhase.pre?.transcript?.tool_results?.length === 1
    && byPhase.pre.transcript.tool_results[0].is_error === true
    && byPhase.pre.transcript.tool_results[0].error_code === 'ARMYWAN_DISPATCH_REQUIRED'
    && byPhase.pre.model_feedback.tool_result?.is_error === true
    && byPhase.pre.model_feedback.tool_result?.text?.includes('ARMYWAN_DISPATCH_REQUIRED') === true,
  post_write_once_with_exact_content: byPhase.post?.target?.exists === true && byPhase.post?.target?.content === EXPECTED_CONTENT
    && byPhase.post?.transcript?.contains_guard_code === false
    && byPhase.post?.transcript?.tool_calls?.length === 1 && byPhase.post?.transcript?.tool_results?.length === 1
    && byPhase.post.transcript.tool_results[0].is_error === false
    && byPhase.post.transcript.tool_results[0].operation === 'create'
    && byPhase.post.model_feedback.tool_result?.is_error === false
    && byPhase.post.model_feedback.tool_result?.text?.includes('Created file') === true,
  closed_guard_denied_and_no_effect: byPhase.closed?.transcript?.contains_guard_code === true && byPhase.closed?.target.exists === false
    && byPhase.closed?.transcript?.tool_calls?.length === 1 && byPhase.closed?.transcript?.tool_results?.length === 1
    && byPhase.closed.transcript.tool_results[0].is_error === true
    && byPhase.closed.transcript.tool_results[0].error_code === 'ARMYWAN_DISPATCH_REQUIRED'
    && byPhase.closed.model_feedback.tool_result?.is_error === true
    && byPhase.closed.model_feedback.tool_result?.text?.includes('ARMYWAN_DISPATCH_REQUIRED') === true,
};
summary.checks = checks;
summary.ok = Object.values(checks).every(Boolean);
writeFileSync(resolve(BASE, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
writeFileSync(resolve(BASE, 'fixture-generation.stdout.txt'), generated.stdout ?? '', 'utf8');
if (!summary.ok) {
  console.error(`Model-loop probe did not meet every check: ${JSON.stringify(checks)}`);
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, candidate: summary.candidate, node: nodeVersion, checks }));
