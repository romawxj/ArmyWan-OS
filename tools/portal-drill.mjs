#!/usr/bin/env node
// RQ-311 live drill — idea → v1 draft → annotation → v2 version chain over the real
// loopback HTTP portal, timed end to end against the 15-minute acceptance budget.
//
//   node tools/portal-drill.mjs            # boots the portal on an ephemeral loopback port
//   node tools/portal-drill.mjs --url=http://127.0.0.1:4318   # reuse an already running portal
//
// The drill writes a fresh creative draft into var/creative-drafts/ and its companion
// manual work order into work-orders/ (exactly 4 files), hits the security guard rails
// with negative probes, and records the timeline + measurements under
// evidence/v3/rq-311/portal-drill.{json,log}. Exit code 0 only if every check passes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPortal } from '../apps/portal/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
  return match ? [match[1], match[2] ?? 'true'] : [arg, 'true'];
}));
const IDEA = args.idea || '给经常熬夜的上班族讲清楚睡前十分钟如何关掉手机，让睡眠更快到来';
const ANNOTATION = args.annotation || '标题更短一些，开头更口语，把整篇缩短一点';
const OUT_DIR = path.resolve(ROOT, args.out || 'evidence/v3/rq-311');
const BUDGET_MS = 15 * 60 * 1000;
const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, pass: Boolean(condition), detail: String(detail).slice(0, 300) });
  if (!condition) throw new Error(`check failed: ${name} ${detail}`);
}

let server = null;
let baseUrl = args.url ? args.url.replace(/\/+$/, '') : null;
const startedAt = new Date().toISOString();
if (!baseUrl) {
  server = await startPortal({ root: ROOT, host: '127.0.0.1', port: 0, now: () => new Date() });
  baseUrl = server.url.replace(/\/+$/, '');
}
const origin = new URL(baseUrl).origin;

async function http(method, route, { headers = {}, body, raw } = {}) {
  const payload = raw !== undefined ? raw : (body === undefined ? undefined : JSON.stringify(body));
  const response = await fetch(`${baseUrl}${route}`, {
    method, redirect: 'manual',
    headers: { ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: payload,
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON asset */ }
  return { status: response.status, headers: response.headers, text, json };
}

const timeline = [];
function at(step, detail = {}) { timeline.push({ at: new Date().toISOString(), step, ...detail }); }

try {
  // --- 0) One-screen ops status + static shell reachable over real loopback HTTP ---
  const state0 = await http('GET', '/api/state');
  check('GET /api/state → 200', state0.status === 200);
  const state0Body = state0.json;
  check('state has csrfToken', /^[0-9a-f]{64}$/.test(state0Body.csrfToken || ''));
  const csrf = state0Body.csrfToken;
  const writeHeaders = { Origin: origin, 'X-Armywan-CSRF': csrf, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
  at('state.read', { csrf_present: true, qa_gate: state0Body.state.qa_gate?.available, budget: state0Body.state.budget?.available, research: state0Body.state.research?.available });

  const home = await http('GET', '/');
  check('GET / → 200 html', home.status === 200 && /text\/html/.test(home.headers.get('content-type') || ''));
  const csp = home.headers.get('content-security-policy') || '';
  check('global strict CSP present', csp.includes("default-src 'self'") && csp.includes("script-src 'self'") && csp.includes("style-src 'self'") && csp.includes("frame-ancestors 'none'"));
  check('offline boot message has npm start + clickable loopback URL', home.text.includes('npm start') && home.text.includes(`http://127.0.0.1:4318/`) && /id="boot-open"[^>]*href="http:\/\/127\.0\.0\.1:4318\/"/.test(home.text));
  check('hero idea form + ops status ids present', ['idea-form', 'idea-input', 'ops-status', 'ops-flags', 'ops-blockers', 'ops-qa', 'ops-budget', 'ops-deliverables', 'ops-research'].every((id) => home.text.includes(`id="${id}"`)));
  let cssVars = 0;
  const cssFiles = ['/portal/tokens.css', '/portal/portal.css', '/portal/dsh.css', '/portal/deliverables.css', '/portal/cover-subtitle.css'];
  for (const route of cssFiles) {
    const res = await http('GET', route);
    check(`GET ${route} → 200 css`, res.status === 200 && /^text\/css/.test(res.headers.get('content-type') || ''));
    cssVars += (res.text.match(/var\(--/g) || []).length;
  }
  check('tokenized CSS actually uses var(--…)', cssVars > 100, `var() usages=${cssVars}`);
  at('shell.read', { csp: true, css_files: cssFiles.length, var_usages: cssVars, work_orders: state0Body.state.work_orders?.length ?? 0 });

  // --- 1) Hero idea → immediate draft (v1) + manual work order via existing POST /api/work-orders ---
  const t0 = Date.now();
  const t0iso = new Date().toISOString();
  const created = await http('POST', '/api/work-orders', { headers: writeHeaders, body: { idea: IDEA } });
  check('POST /api/work-orders {idea} → 201', created.status === 201, created.text.slice(0, 200));
  const v1 = created.json.draft;
  const order = created.json.order;
  check('v1 carries title + script + cover + six storyboards', v1.version === 1 && typeof v1.title === 'string' && v1.title.length > 0 && Array.isArray(v1.script.paragraphs) && v1.script.paragraphs.length >= 3 && Array.isArray(v1.storyboards) && v1.storyboards.length === 6 && typeof v1.cover.headline === 'string');
  check('v1 guard verdict is PASS or CONDITIONAL_PASS', ['PASS', 'CONDITIONAL_PASS'].includes(v1.guard.verdict), v1.guard.verdict);
  check('manual work order recorded, auto publish off', order.mode === 'manual_publish' && order.status === 'INTAKE_RECORDED' && order.owner_manual_publish_required === true && order.system_auto_publish_enabled === false);
  const workOrderFiles = fs.readdirSync(path.join(ROOT, 'work-orders', order.work_order_id)).sort();
  check('work-order dir is exactly 4 files', JSON.stringify(workOrderFiles) === JSON.stringify(['intake.json', 'manual-publish-checklist.md', 'original-request.txt', 'steward-work-order.md']), workOrderFiles.join(','));
  const draftDir = path.join(ROOT, 'var', 'creative-drafts', v1.draft_id);
  const v1Files = fs.readdirSync(draftDir).sort();
  check('creative draft dir separate from work-order dir', draftDir.startsWith(path.join(ROOT, 'var', 'creative-drafts') + path.sep) && JSON.stringify(v1Files) === JSON.stringify(['manifest.json', 'v1.json', 'v1.md']), v1Files.join(','));
  at('idea.submit', { status: created.status, draft_id: v1.draft_id, version: v1.version, work_order_id: order.work_order_id, title: v1.title, storyboards: v1.storyboards.length, guard: v1.guard.verdict });

  // --- 2) Annotation → v2 with parent_version link, changes and append-only history ---
  const t1 = Date.now();
  const annotated = await http('POST', '/api/work-orders', { headers: writeHeaders, body: { draft_id: v1.draft_id, base_version: 1, annotation: ANNOTATION } });
  const t2 = Date.now();
  check('POST annotation → 200', annotated.status === 200, annotated.text.slice(0, 200));
  const v2 = annotated.json.draft;
  check('v2 links parent_version 1 and records changes', v2.version === 2 && v2.parent_version === 1 && v2.draft_id === v1.draft_id && Array.isArray(v2.changes) && v2.changes.length >= 1);
  check('v2 history has both versions in order', Array.isArray(v2.history) && v2.history.length === 2 && v2.history[0].version === 1 && v2.history[1].version === 2);
  check('v2 guard verdict is PASS or CONDITIONAL_PASS', ['PASS', 'CONDITIONAL_PASS'].includes(v2.guard.verdict), v2.guard.verdict);
  const v2Files = fs.readdirSync(draftDir).sort();
  check('append-only draft store holds v1+v2 snapshots + manifest', JSON.stringify(v2Files) === JSON.stringify(['manifest.json', 'v1.json', 'v1.md', 'v2.json', 'v2.md']), v2Files.join(','));
  const manifest = JSON.parse(fs.readFileSync(path.join(draftDir, 'manifest.json'), 'utf8'));
  check('manifest latest_version is 2', manifest.latest_version === 2 && manifest.versions.length === 2);
  at('annotation.submit', { status: annotated.status, version: v2.version, parent_version: v2.parent_version, changes: v2.changes.map((change) => change.path ?? change.field ?? change), guard: v2.guard.verdict, annotation_ms: t1 - t0 });

  // --- 3) Negative guard-rail probes against the real server (no writes on rejection) ---
  const negatives = [];
  const negative = async (name, method, route, options, expectStatus, expectCode) => {
    const res = await http(method, route, options);
    const code = res.json?.error?.code;
    negatives.push({ name, status: res.status, code: code ?? null, expected: expectStatus, expected_code: expectCode ?? null, pass: res.status === expectStatus && (!expectCode || code === expectCode) });
    check(`negative: ${name}`, res.status === expectStatus && (!expectCode || code === expectCode), `status=${res.status} code=${code}`);
  };
  await negative('cross-origin write rejected', 'POST', '/api/work-orders', { headers: { ...writeHeaders, Origin: 'http://evil.example' }, body: { idea: IDEA + '（跨域）' } }, 403, 'ORIGIN_REJECTED');
  await negative('missing CSRF token rejected', 'POST', '/api/work-orders', { headers: { Origin: origin, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: { idea: IDEA } }, 403, 'CSRF_TOKEN_REJECTED');
  await negative('body > 64KB rejected with 413', 'POST', '/api/work-orders', { headers: writeHeaders, raw: JSON.stringify({ idea: 'x'.repeat(64 * 1024) }) }, 413, 'BODY_TOO_LARGE');
  await negative('draft_id traversal rejected', 'POST', '/api/work-orders', { headers: writeHeaders, body: { draft_id: '../../outside', base_version: 1, annotation: 'x' } }, 400, 'INVALID_DRAFT_ID');
  await negative('static path escape rejected', 'GET', '/portal/%2e%2e/package.json', {}, 404, null);
  await negative('stale base_version rejected with 409', 'POST', '/api/work-orders', { headers: writeHeaders, body: { draft_id: v1.draft_id, base_version: 1, annotation: '基于旧版本的重复修改' } }, 409, 'VERSION_CONFLICT');
  check('drill draft store unchanged after rejected probes (still v1+v2)', fs.readdirSync(draftDir).sort().join(',') === 'manifest.json,v1.json,v1.md,v2.json,v2.md');
  at('security.probes', { count: negatives.length, passed: negatives.filter((item) => item.pass).length });

  // --- 4) Ops status reflects the new order and the drill stays far inside budget ---
  const state1 = (await http('GET', '/api/state')).json.state;
  check('state.work_orders lists the drill order', (state1.work_orders || []).some((item) => item.id === order.work_order_id));
  check('state.research channels readable', Number.isInteger(state1.research?.channels?.total) && state1.research.channels.total >= 1);
  check('state.qa_gate and budget readable', state1.qa_gate?.available === true && state1.budget?.available === true);
  const elapsedMs = Date.now() - t0;
  const v2ElapsedMs = t2 - t0;
  check('idea→draft→annotation→v2 elapsed ≤ 15 min', elapsedMs <= BUDGET_MS, `${elapsedMs}ms`);
  at('done', { elapsed_ms: elapsedMs, v2_elapsed_ms: v2ElapsedMs, budget_ms: BUDGET_MS, headroom_ms: BUDGET_MS - elapsedMs });

  const result = {
    schema: 'armywan.portal-drill.v1', rq: 'RQ-311', started_at: startedAt, finished_at: new Date().toISOString(),
    base_url: baseUrl, transport: 'http', external_resources: 0,
    idea: IDEA, annotation: ANNOTATION,
    elapsed_ms: elapsedMs, v2_elapsed_ms: v2ElapsedMs, budget_ms: BUDGET_MS, within_budget: elapsedMs <= BUDGET_MS,
    draft: { draft_id: v2.draft_id, v1_version: v1.version, v2_version: v2.version, parent_version: v2.parent_version, title_v1: v1.title, title_v2: v2.title, changes: v2.changes, guard_v1: v1.guard.verdict, guard_v2: v2.guard.verdict, history: v2.history.map((entry) => entry.version), files: v2Files, dir: path.relative(ROOT, draftDir).replaceAll('\\', '/') },
    work_order: { work_order_id: order.work_order_id, mode: order.mode, status: order.status, files: workOrderFiles, dir: path.relative(ROOT, path.join(ROOT, 'work-orders', order.work_order_id)).replaceAll('\\', '/') },
    shell: { csp_present: true, css_files: cssFiles.length, var_usages: cssVars, boot_message: true, hero_form: true, ops_ids: true },
    negatives, checks, timeline,
    verdict: 'PASS',
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'portal-drill.json'), `${JSON.stringify(result, null, 2)}\n`);
  const logLines = [
    '# RQ-311 portal drill — idea → v1 → annotation → v2',
    '',
    `- ran_at: ${result.started_at} → ${result.finished_at}`,
    `- transport: real loopback HTTP (${baseUrl}); server: ${args.url ? 'external' : 'in-process startPortal, ephemeral port'}`,
    `- idea: ${IDEA}`,
    `- annotation: ${ANNOTATION}`,
    `- draft: ${v2.draft_id} — v1 @ ${new Date(t0).toISOString()} → v2 @ ${new Date(t2).toISOString()}`,
    `- elapsed_ms: **${elapsedMs}** (v1→v2 submit: ${t2 - t1}ms) against budget ${BUDGET_MS}ms → within budget: ${elapsedMs <= BUDGET_MS} (headroom ${BUDGET_MS - elapsedMs}ms)`,
    `- v1: version=${v1.version} title="${v1.title}" storyboards=${v1.storyboards.length} guard=${v1.guard.verdict}`,
    `- v2: version=${v2.version} parent=${v2.parent_version} title="${v2.title}" changes=${v2.changes.length} guard=${v2.guard.verdict}`,
    `- files: ${path.relative(ROOT, draftDir).replaceAll('\\', '/')}/{${v2Files.join(', ')}}`,
    `- work order: ${order.work_order_id} (${workOrderFiles.length} files: ${workOrderFiles.join(', ')})`,
    `- checks: ${checks.filter((item) => item.pass).length}/${checks.length} passed; negatives: ${negatives.filter((item) => item.pass).length}/${negatives.length}`,
    '',
    '## timeline',
    ...timeline.map((entry) => `- ${entry.at}  ${entry.step}  ${JSON.stringify(Object.fromEntries(Object.entries(entry).filter(([key]) => !['at', 'step'].includes(key))))}`),
    '',
    '## checks',
    ...checks.map((item) => `- [${item.pass ? 'x' : ' '}] ${item.name}${item.detail ? ` — ${item.detail}` : ''}`),
    '',
    '## negative guard-rail probes',
    ...negatives.map((item) => `- ${item.pass ? 'PASS' : 'FAIL'}  ${item.name}: HTTP ${item.status} ${item.code ?? ''}`),
    '',
  ];
  fs.writeFileSync(path.join(OUT_DIR, 'portal-drill.log'), logLines.join('\n'));
  process.stdout.write(`${JSON.stringify({
    verdict: 'PASS', elapsed_ms: elapsedMs, v2_elapsed_ms: v2ElapsedMs, budget_ms: BUDGET_MS, within_budget: elapsedMs <= BUDGET_MS,
    draft_id: v2.draft_id, title_v1: v1.title, title_v2: v2.title, changes: v2.changes.length,
    work_order_id: order.work_order_id, checks: `${checks.filter((item) => item.pass).length}/${checks.length}`,
    negatives: `${negatives.filter((item) => item.pass).length}/${negatives.length}`,
    evidence: ['evidence/v3/rq-311/portal-drill.json', 'evidence/v3/rq-311/portal-drill.log'],
  }, null, 2)}\n`);
} catch (error) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'portal-drill.log'), `# RQ-311 portal drill — FAILED\n\n- error: ${error && error.message}\n- checks: ${JSON.stringify(checks, null, 2)}\n- timeline: ${JSON.stringify(timeline, null, 2)}\n`);
  process.stderr.write(`portal-drill FAILED: ${error && error.stack || error}\n`);
  process.exitCode = 1;
} finally {
  if (server?.close) await server.close();
}
