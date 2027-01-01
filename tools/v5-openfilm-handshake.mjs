#!/usr/bin/env node
// Phase-1 evidence probe: start pinned OpenFilm MCP over stdio, complete a real
// initialize -> tools/list -> tools/call (read-only skill) exchange, and write
// the transcript summary. Nothing is installed globally and no project is opened.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const outPath = resolve(process.argv[2] ?? 'evidence/v5/phase1/openfilm/handshake.json');
const PIN = 'openfilm@0.6.4';
const cwd = process.cwd();
const startedAt = new Date().toISOString();
const started = performance.now();
const npx = 'C:\\Program Files\\nodejs\\npx.cmd';
const child = spawn(`"${npx}" -y ${PIN} mcp`, {
  cwd, shell: true, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
});

const stderrChunks = [];
const pending = new Map();
let nextId = 1;
let buffer = '';
let protocolLog = [];
let spawnError = null;
let exitInfo = null;
const exited = new Promise((done) => child.once('exit', (code, signal) => { exitInfo = { code, signal }; done(); }));
child.once('error', (e) => { spawnError = String(e?.message ?? e); });
child.stderr.on('data', (d) => { stderrChunks.push(String(d)); if (stderrChunks.length > 200) stderrChunks.shift(); });

function send(method, params) {
  const id = nextId++;
  const message = { jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) };
  child.stdin.write(JSON.stringify(message) + '\n');
  return { id, method };
}
function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }) + '\n');
}
function waitFor(id, timeoutMs) {
  return new Promise((res, rej) => {
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`timeout waiting for response id=${id}`)); }, timeoutMs);
    pending.set(id, { res, rej, timer });
  });
}
child.stdout.on('data', (d) => {
  buffer += String(d);
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { protocolLog.push({ unparsed: line.slice(0, 300) }); continue; }
    protocolLog.push({ id: msg.id ?? null, method: msg.method ?? null, bytes: line.length });
    if (msg.id !== undefined && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id); clearTimeout(p.timer); p.res(msg);
    }
  }
});

function sha(text) { return createHash('sha256').update(text, 'utf8').digest('hex'); }
function resultText(result) {
  if (!result || !Array.isArray(result.content)) return '';
  return result.content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
}

let record = { startedAt, command: `"${npx}" -y ${PIN} mcp`, cwd, probeVersion: '1.0', outcome: 'unknown' };
try {
  const init = send('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'armywan-v5-capabilities-probe', version: '1.0.0' },
  });
  const initResp = await waitFor(init.id, 90000);
  if (initResp.error) throw new Error('initialize error: ' + JSON.stringify(initResp.error));
  notify('notifications/initialized');

  const list = send('tools/list', {});
  const listResp = await waitFor(list.id, 30000);
  if (listResp.error) throw new Error('tools/list error: ' + JSON.stringify(listResp.error));
  const tools = listResp.result?.tools ?? [];
  const names = tools.map((t) => t.name);

  // A real read-only tools/call: OpenFilm's own manual/skill text, no project needed.
  const skill = send('tools/call', { name: 'skill', arguments: {} });
  const skillResp = await waitFor(skill.id, 30000);
  if (skillResp.error) throw new Error('tools/call error: ' + JSON.stringify(skillResp.error));
  const skillText = resultText(skillResp.result);
  if (skillResp.result?.isError) throw new Error('skill tool returned isError=true: ' + skillText.slice(0, 500));

  record = {
    ...record,
    outcome: 'ok',
    protocol: { requested: '2025-06-18', negotiated: initResp.result?.protocolVersion ?? null },
    serverInfo: initResp.result?.serverInfo ?? null,
    capabilities: initResp.result?.capabilities ?? null,
    instructions_bytes: (initResp.result?.instructions ?? '').length,
    instructions_sha256: sha(initResp.result?.instructions ?? ''),
    tools: { count: names.length, names, annotations_sample: tools.slice(0, 3).map((t) => ({ name: t.name, title: t.title ?? null, readOnlyHint: t.annotations?.readOnlyHint ?? null })) },
    real_tool_call: {
      name: 'skill', arguments: {}, isError: skillResp.result?.isError ?? false,
      text_bytes: skillText.length, text_sha256: sha(skillText), excerpt: skillText.slice(0, 900),
    },
    protocol_log: protocolLog,
    stderr_tail: stderrChunks.join('').slice(-1200),
  };
} catch (e) {
  record = { ...record, outcome: 'error', error: String(e?.message ?? e), protocol_log: protocolLog, stderr_tail: stderrChunks.join('').slice(-2000), spawnError };
  process.exitCode = 1;
} finally {
  try { child.stdin.end(); } catch {}
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
  if (!exitInfo) { try { child.kill(); } catch {} await Promise.race([exited, new Promise((r) => setTimeout(r, 1000))]); }
  record.duration_ms = Math.round(performance.now() - started);
  record.exit = exitInfo;
  record.finishedAt = new Date().toISOString();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ outPath, outcome: record.outcome, duration_ms: record.duration_ms, serverInfo: record.serverInfo, tool_count: record.tools?.count, tool_call: record.real_tool_call ? { name: 'skill', bytes: record.real_tool_call.text_bytes, isError: record.real_tool_call.isError } : null, exit: record.exit, error: record.error }));
}
