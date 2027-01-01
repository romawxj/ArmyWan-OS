// ArmyWan-OS v5 Phase 2 — deterministic, full-page screenshots of the v5 portal + steward pages
// via Chrome DevTools Protocol (headless Chrome). Usage: node capture-screens.mjs [orderId]
// Writes PNGs + screens.json into this directory. Read-only against the running portal.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';

const OUT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const BASE = process.env.ARMYWAN_PORTAL_URL || 'http://127.0.0.1:4318';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ORDER = process.argv[2] || 'V5-20270101-135811-5ea228';
const TITLE_HINT = process.env.ARMYWAN_TASK_TITLE || '周末慢启动';
mkdirSync(OUT, { recursive: true });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = await freePort();
const userDir = mkdtempSync(path.join(os.tmpdir(), 'armywan-cdp-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--no-default-browser-check',
  '--disable-extensions', '--disable-background-networking', '--disable-sync', '--disable-features=Translate',
  `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, '--window-size=1440,1000', 'about:blank',
], { stdio: 'ignore' });

async function getTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const t = list.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
      if (t) return t;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint not ready');
}

let ws;
let nextId = 1;
const pending = new Map();
const waiters = new Map();
function onEvent(method, cb) { if (!waiters.has(method)) waiters.set(method, []); waiters.get(method).push(cb); }
function once(method, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), timeoutMs);
    onEvent(method, (params) => { clearTimeout(timer); resolve(params); });
  });
}
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result?.value;
}

const STATE_EXPR = `(() => {
  const vis = [...document.querySelectorAll('section.view')].filter((s) => !s.hidden).map((s) => s.id);
  const sel = document.querySelector('[data-order-link][aria-current="true"]');
  const h1 = document.querySelector('section.view:not([hidden]) h1, .steward-hero h1');
  return {
    href: location.href, hash: location.hash, title: document.title, ready: document.readyState,
    v5view: window.ArmyWanV5 ? window.ArmyWanV5.view : null, activeViews: vis.join(','),
    heading: h1 ? h1.textContent.trim().replace(/\\s+/g, ' ').slice(0, 160) : null,
    stewardSelected: sel ? sel.textContent.trim().replace(/\\s+/g, ' ').slice(0, 160) : null,
    scrollH: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
    textLen: document.body.innerText.length,
  };
})()`;

const shots = [
  { name: 'portal-task', url: `${BASE}/#task/${ORDER}`, expectView: 'view-task', expectHash: `#task/${ORDER}`, expectText: TITLE_HINT },
  { name: 'steward-task', url: `${BASE}/steward#${ORDER}`, expectSteward: TITLE_HINT, expectHash: `#${ORDER}` },
  { name: 'portal-desk', url: `${BASE}/#desk`, expectView: 'view-desk', expectHash: '#desk', expectText: '一句话任务台' },
  { name: 'portal-legion', url: `${BASE}/#legion`, expectView: 'view-legion', expectHash: '#legion', expectText: '35' },
  { name: 'portal-settings', url: `${BASE}/#settings`, expectView: 'view-settings', expectHash: '#settings', expectText: '设置' },
  { name: 'portal-delivery', url: `${BASE}/#delivery`, expectView: 'view-delivery', expectHash: '#delivery', expectText: '交付' },
];

const report = { captured_at: new Date().toISOString(), base: BASE, order: ORDER, chrome: CHROME, shots: [] };

try {
  const target = await getTarget();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = (e) => reject(new Error('ws error')); });
  ws.onmessage = (ev) => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message)); else p.resolve(msg.result);
    } else if (msg.method) {
      const list = waiters.get(msg.method) || [];
      waiters.set(msg.method, []);
      for (const cb of list) cb(msg.params);
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  for (const s of shots) {
    let state = null;
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      const loaded = once('Page.loadEventFired').catch(() => null);
      await send('Page.navigate', { url: s.url });
      await loaded;
      // Chrome occasionally drops the fragment on command-line navigation; if so set it explicitly.
      const curHash = await evaluate('location.hash');
      if (s.expectHash && curHash !== s.expectHash) {
        await evaluate(`location.hash = ${JSON.stringify(s.expectHash)}`);
      }
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        state = await evaluate(STATE_EXPR);
        const text = await evaluate('document.body.innerText');
        const hashOk = !s.expectHash || state.hash === s.expectHash;
        const viewOk = !s.expectView || state.activeViews.includes(s.expectView);
        const textOk = !s.expectText || text.includes(s.expectText);
        const stewardOk = !s.expectSteward || (state.stewardSelected || '').includes(s.expectSteward) || text.includes(s.expectSteward);
        if (state.ready === 'complete' && hashOk && viewOk && textOk && stewardOk && state.textLen > 800) { ok = true; break; }
        await sleep(300);
      }
    }
    // settle fonts / async renders
    await sleep(600);
    state = await evaluate(STATE_EXPR);
    const metrics = await send('Page.getLayoutMetrics');
    const cw = Math.ceil(metrics.cssContentSize?.width || metrics.contentSize.width || 1440);
    const ch = Math.ceil(metrics.cssContentSize?.height || metrics.contentSize.height || 1000);
    const shot = await send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.min(Math.max(cw, 1440), 1600), height: Math.min(Math.max(ch, 1000), 9000), scale: 1 },
    });
    const buf = Buffer.from(shot.data, 'base64');
    writeFileSync(path.join(OUT, `${s.name}.png`), buf);
    report.shots.push({ name: s.name, url: s.url, ok, bytes: buf.length, width: Math.min(Math.max(cw, 1440), 1600), height: Math.min(Math.max(ch, 1000), 9000), state });
    console.log(`${s.name}: ${ok ? 'OK' : 'CHECK'} ${buf.length}B ${state.activeViews} heading="${state.heading}" stewardSel="${state.stewardSelected || ''}" hash=${state.hash}`);
  }
  await send('Browser.close').catch(() => {});
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  try { chrome.kill(); } catch { /* ignore */ }
  await sleep(700);
  try { rmSync(userDir, { recursive: true, force: true }); } catch { /* ignore */ }
  report.finished_at = new Date().toISOString();
  writeFileSync(path.join(OUT, 'screens.json'), JSON.stringify(report, null, 2));
  const bad = report.shots.filter((x) => !x.ok);
  console.log(bad.length ? `SCREENSHOTS DONE with ${bad.length} CHECK` : 'SCREENSHOTS OK');
}
