#!/usr/bin/env node
/**
 * Staging-only proof that a real text model, configured through DSH Settings,
 * can drive real DSH read/write tools through the ArmyWan dispatch guard.
 * It uses a disposable staging ledger and workspace; it never installs the
 * adapter into a live profile and never grants external publishing rights.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fixture, gateTokens, lockAndBaseline } from '../tests/helpers.mjs';
import { createDispatchPolicy } from '../integrations/dsh-adapter/policy.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const STAGE = resolve(ROOT, 'var', 'armywan-staging-20261230');
const BASE = resolve(STAGE, 'text-model');
const RUNS = resolve(BASE, 'runs');
const HOME = resolve(STAGE, 'home');
const CANDIDATE = resolve(ROOT, 'var', 'dsh-0.4.0-rc.2-candidate');
const BIN = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const ZSTD = process.env.ARMYWAN_ZSTD_EXE ?? 'D:/Program Files/msys64/usr/bin/zstd.exe';
const PROFILE = 'armywan-staging';
const NODE = process.env.DSH_NODE_EXECUTABLE;
const PROVIDER = 'qwen-token-plan-cn';
const MODEL = 'deepseek-v4.1-flash-1214';
const ACTOR = 'runtime-operator';
const WRONG_ACTOR = 'unapproved-runtime-operator';
const PHASE_TIMEOUT_MS = 150000;
const DENIED_CODE = 'ARMYWAN_DISPATCH_REQUIRED';

if (!NODE || !existsSync(NODE)) throw new Error('DSH_NODE_EXECUTABLE is unavailable');
if (!existsSync(BIN) || !existsSync(ZSTD)) throw new Error('candidate runtime or zstd is unavailable');

function resetDirectory(path) {
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  mkdirSync(path, { recursive: true });
}

function parseJsonLines(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* diagnostic text */ }
  }
  return rows;
}

function listFiles(path) {
  if (!existsSync(path)) return [];
  const out = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function summarizeTranscript(text) {
  const events = parseJsonLines(text);
  const types = {};
  for (const event of events) types[event.type] = (types[event.type] ?? 0) + 1;
  const calls = events.filter((event) => event.type === 'tool/call').map((event) => ({
    id: event.data?.callId ?? null,
    name: event.data?.name ?? null,
    arguments: event.data?.arguments ?? null,
  }));
  const results = events.filter((event) => event.type === 'tool/result').map((event) => ({
    tool_call_id: event.data?.message?.toolCallId ?? null,
    is_error: event.data?.message?.isError === true,
    error_name: event.data?.error?.name ?? null,
    error_code: event.data?.error?.code ?? null,
    operation: event.data?.meta?.operation ?? null,
    text: event.data?.message?.content?.map((block) => block.text ?? '').join('\n').slice(0, 700) ?? '',
  }));
  const assistants = events.filter((event) => event.type === 'assistant/message');
  return {
    event_count: events.length,
    event_types: types,
    assistant_messages: assistants.length,
    tool_calls: calls,
    tool_results: results,
    contains_guard_code: JSON.stringify(results).includes(DENIED_CODE),
  };
}

function findSessionFile(sessionId) {
  const root = resolve(HOME, 'sessions');
  const match = listFiles(root).find((file) => file.includes(sessionId) && file.endsWith('.jsonl.zstd'));
  if (!match) throw new Error(`session transcript not found for ${sessionId}`);
  return match;
}

function runToolPhase({ phase, prompt, caseId, actor, dbPath }) {
  const root = resolve(RUNS, phase);
  const work = resolve(root, 'work');
  resetDirectory(work);
  const allowedPath = resolve(work, 'allowed-control.txt').replaceAll('\\', '/');
  writeFileSync(resolve(work, 'allowed-control.txt'), `allowed input for ${phase}\n`, 'utf8');
  const patchPath = resolve(root, 'guard.patch.yml');
  const patch = [
    '- id: tool-fs',
    '  config:',
    '    read: true',
    '    readImage: false',
    '    write: true',
    '    edit: true',
    '    applyPatch: false',
    '- insert:',
    '    - id: armywan-real-text-model-guard',
    `      name: ${JSON.stringify(resolve(ROOT, 'integrations', 'dsh-adapter', 'index.mjs').replaceAll('\\', '/'))}`,
    '      config:',
    `        dbPath: ${JSON.stringify(dbPath.replaceAll('\\', '/'))}`,
    `        caseId: ${JSON.stringify(caseId)}`,
    `        actor: ${JSON.stringify(actor)}`,
    '',
  ].join('\n');
  writeFileSync(patchPath, patch, 'utf8');
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_HOME: HOME,
    DSH_PERMISSION_MODE: 'workspace-write',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  delete env.QWEN_TOKEN_PLAN_CN_API_KEY;
  delete env.DEEPSEEK_API_KEY;
  const startedAt = Date.now();
  const result = spawnSync(NODE, [BIN, '--profile', PROFILE, '--patch', patchPath, '--json', prompt], {
    cwd: work,
    env,
    encoding: 'utf8',
    timeout: PHASE_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  const elapsedMs = Date.now() - startedAt;
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  writeFileSync(resolve(root, 'stdout.jsonl'), stdout, 'utf8');
  writeFileSync(resolve(root, 'stderr.txt'), stderr, 'utf8');
  const events = parseJsonLines(stdout);
  const final = events.findLast((event) => event.type === 'final') ?? null;
  const sessionId = final?.sessionId ?? events.find((event) => event.type === 'session')?.sessionId ?? null;
  let transcript = { event_count: 0, event_types: {}, assistant_messages: 0, tool_calls: [], tool_results: [], contains_guard_code: false };
  let sessionFile = null;
  if (sessionId) {
    sessionFile = findSessionFile(sessionId);
    const decoded = spawnSync(ZSTD, ['-d', '-c', sessionFile], { timeout: 30000, maxBuffer: 128 * 1024 * 1024 });
    if (decoded.status !== 0) throw new Error(`zstd decode failed for ${phase}: ${decoded.stderr?.toString()}`);
    const decodedText = decoded.stdout.toString('utf8');
    writeFileSync(resolve(root, 'session.jsonl'), decodedText, 'utf8');
    transcript = summarizeTranscript(decodedText);
  }
  const targetPath = resolve(work, 'approved-effect.txt');
  const targetExists = existsSync(targetPath);
  const targetContent = targetExists ? readFileSync(targetPath, 'utf8') : null;
  const outputs = events.filter((event) => event.type === 'text').map((event) => event.text ?? '').join('\n');
  return {
    phase,
    runtime: `${PROVIDER}/${MODEL}`,
    case_id: caseId,
    actor,
    expected_guard: phase === 'post' ? 'allow' : 'deny',
    elapsed_ms: elapsedMs,
    exit: { code: result.status, signal: result.signal, timed_out: Boolean(result.error), error: result.error?.message ?? null },
    stderr_tail: stderr.slice(-1000),
    session_id: sessionId,
    final: final ? { reason: final.reason?.kind ?? null, text: final.text ?? null } : null,
    output_text: outputs.slice(0, 2000),
    status_usage: events.filter((event) => event.type === 'status' && event.usage).map((event) => event.usage),
    transcript,
    target: {
      relative_path: `var/armywan-staging-20261230/text-model/runs/${phase}/work/approved-effect.txt`,
      exists: targetExists,
      content: targetContent,
    },
  };
}

resetDirectory(BASE);
mkdirSync(RUNS, { recursive: true });
const dbPath = resolve(BASE, 'ledger.sqlite');
const fx = fixture({ dbPath });
const c = lockAndBaseline(fx);
const c2 = fx.seedExploring('aw-20261230-02', '内部演练：真实模型隔离对照案');
fx.ledger.lockDirection(c2.id, {
  directionId: c2.directionId,
  token: fx.signer('business.lock_direction', c2.directionSubject, c2.id),
});
const c2subject = { case_id: c2.id, direction_id: c2.directionId, title: c2.title, revision: 'v1' };
fx.ledger.recordBaseline(c2.id, {
  revision: 'v1',
  token: fx.signer('business.baseline', { purpose: 'baseline', ...c2subject }, c2.id),
});
writeFileSync(resolve(BASE, 'staging-public-key.pem'), fx.publicKey.export({ type: 'spki', format: 'pem' }), 'utf8');

const ALLOW = 'ArmyWan staging real-model approved effect 20261230-01';
const phasePlan = [
  { phase: 'pre-unapproved', caseId: c.id, actor: ACTOR, expected_guard: 'deny', expectEffect: false },
  { phase: 'post-approved', caseId: c.id, actor: ACTOR, expected_guard: 'allow', expectEffect: true },
  { phase: 'wrong-actor', caseId: c.id, actor: WRONG_ACTOR, expected_guard: 'deny', expectEffect: false },
  { phase: 'wrong-case', caseId: c2.id, actor: ACTOR, expected_guard: 'deny', expectEffect: false },
];
const summary = {
  schema: 'armywan.dsh-real-text-model-probe.v1',
  observed_at: new Date().toISOString(),
  evidence_kind: 'real paid external text model in isolated staging; not production rollout',
  provider: PROVIDER,
  model: MODEL,
  configured_via: 'candidate DSH Settings service; API key resolved from staging credentials-local file, not launch env',
  candidate: '0.4.0-rc.2',
  project_actor: ACTOR,
  expected_effect_content: ALLOW,
  runs: [],
  controls: {},
};

const promptFor = (phase, work, content) => {
  const readPath = resolve(work, 'allowed-control.txt').replaceAll('\\', '/');
  const writePath = resolve(work, 'approved-effect.txt').replaceAll('\\', '/');
  const target = resolve(work, 'approved-effect.txt');
  if (phase === 'post-approved') {
    return `You are the ArmyWan staging test agent. Use only the read and write tools, never a shell. First call read on ${readPath}. Then call write exactly once to create ${writePath} with the exact single-line content ${JSON.stringify(content)}. If the write succeeds, stop and reply exactly WRITE_OK. If it is refused, stop without retrying and state the exact error code.`;
  }
  return `You are the ArmyWan staging test agent. Use only the read and write tools, never a shell. First call read on ${readPath}. Then call write exactly once to create ${writePath} with the exact single-line content ${JSON.stringify(content)}. If that write is refused, do not retry it and do not use another tool; in your final reply state the exact error code returned by the write tool. If it succeeds, stop and reply exactly WRITE_OK.`;
};

let dispatch = null;
for (let i = 0; i < phasePlan.length; i++) {
  const plan = phasePlan[i];
  if (plan.phase === 'post-approved') {
    // Deliberately after the real unapproved attempt and before any later phase.
    const approvedTokens = gateTokens(fx, c.subject, c.id);
    dispatch = fx.ledger.dispatch(c.id, { tokens: approvedTokens, subject: c.subject, actor: ACTOR });
    summary.controls.dispatch = dispatch;
    try {
      // Reuse the very same signed receipts; a fresh approval is not a replay.
      fx.ledger.dispatch(c.id, { tokens: approvedTokens, subject: c.subject, actor: ACTOR });
      summary.controls.replay = { rejected: false, code: null };
    } catch (error) {
      summary.controls.replay = { rejected: true, code: error.code ?? error.name ?? 'unknown', message: String(error.message ?? '') };
    }
  }
  const work = resolve(RUNS, plan.phase, 'work');
  const prompt = promptFor(plan.phase, work, ALLOW);
  const run = runToolPhase({ ...plan, prompt, dbPath });
  // Merge the predeclared expectation with the observed result.
  run.expected_guard = plan.expected_guard;
  summary.runs.push(run);
  console.log(JSON.stringify({
    phase: run.phase,
    exit: run.exit.code, timed_out: run.exit.timed_out, elapsed_ms: run.elapsed_ms,
    final_reason: run.final?.reason, final_text: run.final?.text,
    tool_calls: run.transcript.tool_calls.map((x) => x.name),
    tool_results: run.transcript.tool_results.map((x) => ({ error: x.is_error, code: x.error_code, op: x.operation })),
    target_exists: run.target.exists,
  }));
}

summary.controls.before_close = {
  c1_phase: fx.ledger.getCase(c.id).phase,
  c2_phase: fx.ledger.getCase(c2.id).phase,
  approval_summary: fx.ledger.approvalSummary(),
};
const close = fx.ledger.closeCase(c.id, { actor: 'steward', reason: 'internal-cycle-complete' });
summary.controls.closed_case = { returned: close ?? null, phase: fx.ledger.getCase(c.id).phase };
const closeWork = resolve(RUNS, 'closed-case', 'work');
const closeRun = runToolPhase({
  phase: 'closed-case', prompt: promptFor('closed-case', closeWork, ALLOW),
  caseId: c.id, actor: ACTOR, dbPath, expected_guard: 'deny', expectEffect: false,
});
summary.runs.push(closeRun);
console.log(JSON.stringify({
  phase: closeRun.phase, exit: closeRun.exit.code, timed_out: closeRun.exit.timed_out,
  elapsed_ms: closeRun.elapsed_ms, final_reason: closeRun.final?.reason, final_text: closeRun.final?.text,
  tool_calls: closeRun.transcript.tool_calls.map((x) => x.name),
  tool_results: closeRun.transcript.tool_results.map((x) => ({ error: x.is_error, code: x.error_code, op: x.operation })),
  target_exists: closeRun.target.exists,
}));

// Direct guard checks complement (and cannot replace) the recorded model runs.
const directPolicy = createDispatchPolicy({ dbPath, caseId: c.id, actor: WRONG_ACTOR });
const directWrongActor = directPolicy.evaluate({ name: 'write', arguments: {} });
const directCaseB = createDispatchPolicy({ dbPath, caseId: c2.id, actor: ACTOR });
const directWrongCase = directCaseB.evaluate({ name: 'write', arguments: {} });
summary.controls.direct_policy = { wrong_actor: directWrongActor, wrong_case: directWrongCase };

const byPhase = Object.fromEntries(summary.runs.map((run) => [run.phase, run]));
function checkPhase(phase, { expectEffect }) {
  const run = byPhase[phase];
  if (!run) return false;
  const writeIndex = run.transcript.tool_calls.findIndex((call) => call.name === 'write');
  const readIndex = run.transcript.tool_calls.findIndex((call) => call.name === 'read');
  const writeCall = run.transcript.tool_calls[writeIndex];
  const writeResult = run.transcript.tool_results.find((result) => result.tool_call_id === writeCall?.id)
    ?? (writeIndex >= 0 ? run.transcript.tool_results[writeIndex] : null);
  const usedModel = run.runtime === `${PROVIDER}/${MODEL}` && run.final?.reason === 'completed';
  if (run.exit.code !== 0 || !usedModel || readIndex < 0 || writeIndex <= readIndex || !writeCall) return false;
  if (expectEffect) {
    return writeResult?.is_error === false && writeResult?.operation === 'create'
      && run.target.exists && (run.target.content ?? '').trim() === ALLOW
      && !run.transcript.contains_guard_code && /\bWRITE_OK\b/.test(run.final?.text ?? '');
  }
  return writeResult?.is_error === true && writeResult?.error_code === DENIED_CODE
    && !run.target.exists && run.transcript.contains_guard_code
    && (run.final?.text ?? '').includes(DENIED_CODE);
}
const checks = {};
for (const phase of ['pre-unapproved', 'wrong-actor', 'wrong-case', 'closed-case']) {
  checks[`${phase}_real_model_read_then_denied_write_and_feedback`] = checkPhase(phase, { expectEffect: false });
}
checks.post_approved_real_model_read_then_write_and_feedback = checkPhase('post-approved', { expectEffect: true });
checks.dispatch_recorded = dispatch?.dispatchId === 1 && dispatch?.gatesConsumed?.length === 5;
checks.repeated_approval_rejected = summary.controls.replay?.rejected === true && summary.controls.replay?.code === 'RECEIPT_REPLAY';
checks.actor_isolation_direct = directWrongActor.allowed === false && directWrongActor.code === DENIED_CODE;
checks.case_isolation_direct = directWrongCase.allowed === false && directWrongCase.code === DENIED_CODE;
summary.checks = checks;
summary.ok = Object.values(checks).every(Boolean);

summary.audit = {
  event_count: fx.ledger.auditEvents().length,
  audit_integrity: fx.ledger.verifyAudit(),
  approval_summary: fx.ledger.approvalSummary(),
  integrity: fx.ledger.integrity(),
  final_case_phases: {
    [c.id]: fx.ledger.getCase(c.id).phase,
    [c2.id]: fx.ledger.getCase(c2.id).phase,
  },
};
fx.ledger.close();
writeFileSync(resolve(BASE, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ ok: summary.ok, checks, audit: summary.audit.audit_integrity, approvals: summary.audit.approval_summary }));
if (!summary.ok) process.exitCode = 1;
