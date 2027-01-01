import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { collectPortalState, detectDshRuntime, detectRepository, REPO_ROOT } from './state.mjs';
import {
  PortalSettingsError, readPreferences, updatePreferences, updateWorkerPools, composeBrief,
} from './settings.mjs';
import { createManualWorkOrder, ManualIntakeError } from '../../packages/manual-delivery/index.mjs';
import { createDshSettings, DshSettingsError } from './dsh-settings.mjs';
import { createDeliverables, DeliverablesError } from './deliverables.mjs';
import { createDraftStore, DraftError, normalizeIdea } from '../../packages/creative-drafts/index.mjs';

const PORTAL_DIR = fileURLToPath(new URL('../../portal/', import.meta.url));
const ROOT_DIR = path.resolve(PORTAL_DIR, '..');
const MAX_BODY_BYTES = 64 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const STATIC_FILES = new Map([
  ['/', { file: path.join(ROOT_DIR, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: path.join(ROOT_DIR, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/portal/portal.css', { file: 'portal.css', type: 'text/css; charset=utf-8' }],
  ['/portal/tokens.css', { file: 'tokens.css', type: 'text/css; charset=utf-8' }],
  ['/portal/cover-subtitle.css', { file: path.join(ROOT_DIR, 'packages', 'design', 'cover-subtitle.css'), type: 'text/css; charset=utf-8' }],
  ['/portal/portal.js', { file: 'portal.js', type: 'text/javascript; charset=utf-8' }],
  ['/portal/favicon.svg', { file: 'favicon.svg', type: 'image/svg+xml' }],
  ['/portal/dsh.css', { file: 'dsh.css', type: 'text/css; charset=utf-8' }],
  ['/portal/dsh.js', { file: 'dsh.js', type: 'text/javascript; charset=utf-8' }],
  ['/portal/deliverables.css', { file: 'deliverables.css', type: 'text/css; charset=utf-8' }],
  ['/portal/deliverables.js', { file: 'deliverables.js', type: 'text/javascript; charset=utf-8' }],
]);

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'Cache-Control': 'no-store',
});

class PortalHttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'PortalHttpError';
    this.status = status;
    this.code = code;
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) return;
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8', extraHeaders = {}) {
  if (res.headersSent) return;
  const body = Buffer.from(text);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': contentType,
    'Content-Length': body.length,
    ...extraHeaders,
  });
  res.end(body);
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function hostIsLoopback(req) {
  const raw = req.headers.host;
  if (typeof raw !== 'string' || !raw || /[\s/@]/.test(raw)) return false;
  try {
    const parsed = new URL(`http://${raw}`);
    return LOOPBACK_HOSTS.has(parsed.hostname) && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

function isSameOriginWrite(req) {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'http:' && parsed.host === req.headers.host
      && parsed.username === '' && parsed.password === ''
      && LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

async function readJsonBody(req) {
  const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    throw new PortalHttpError(415, 'UNSUPPORTED_MEDIA_TYPE', '写操作需要 Content-Type: application/json。');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      throw new PortalHttpError(413, 'BODY_TOO_LARGE', '请求内容过大。');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new PortalHttpError(400, 'INVALID_JSON', '请求内容不是有效的 JSON。');
  }
}

function requirePlainObject(value, message = '请求内容必须是一个对象。') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PortalHttpError(400, 'INVALID_REQUEST', message);
  }
  return value;
}

function publicOrder(order) {
  return {
    work_order_id: order.work_order_id,
    mode: order.mode,
    status: order.status,
    created_at: order.created_at,
    owner_manual_publish_required: order.owner_manual_publish_required,
    system_auto_publish_enabled: order.system_auto_publish_enabled,
    account_information_required: order.account_information_required,
    platform_accounts_read_or_used: order.platform_accounts_read_or_used,
    external_actions_performed: order.external_actions_performed,
    next_action: order.next_action,
    message: order.message,
    directory_label: `work-orders/${order.work_order_id}`,
    files: {
      request: 'original-request.txt',
      work_order: 'steward-work-order.md',
      publish_checklist: 'manual-publish-checklist.md',
      intake: 'intake.json',
    },
  };
}

/**
 * Local-only control portal. State reads are read-only. JSON writes are limited
 * to portal preferences, worker-pool concurrency/timeout, manual work orders,
 * and the same-origin DSH settings surface (profile/MCP/credential references,
 * secret values only written to the local credentials store, and local archive
 * installs). Remote login, publishing and migrations remain out of scope.
 */
export function createPortalServer({
  root = REPO_ROOT,
  host = '127.0.0.1',
  port = 0,
  workOrdersDir = process.env.ARMYWAN_WORK_ORDER_DIR || path.join(root, 'work-orders'),
  detectRuntime = true,
  detectGit = true,
  runtime = null,
  repository = null,
  dshHome = undefined,
  dshArchiveRoot = path.join(root, 'corps-archive'),
  dshInstallDir = undefined,
  deliverablesReader = undefined,
  creativeDraftsDir = process.env.ARMYWAN_CREATIVE_DRAFT_DIR || path.join(root, 'var', 'creative-drafts'),
  orgRoot = undefined,
  worktreesRoot = undefined,
  now = () => new Date(),
} = {}) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('PORTAL_LOOPBACK_ONLY');
  }
  if (!fs.existsSync(path.join(root, 'package.json'))) throw new Error('PORTAL_ROOT_INVALID');
  const csrfToken = randomBytes(32).toString('hex');
  const runtimeInfo = runtime ?? detectDshRuntime(root, { detectCli: detectRuntime });
  const repositoryInfo = repository ?? detectRepository(root, { detectGit });
  const dshSettings = createDshSettings({ dshHome, archiveRoot: dshArchiveRoot, dshInstallDir, now });
  const liveDeliverables = deliverablesReader ?? createDeliverables({ root, orgRoot, worktreesRoot, now });
  const creativeDrafts = createDraftStore({ dir: creativeDraftsDir, now });

  const stateNow = () => collectPortalState({
    root, workOrdersDir, runtime: runtimeInfo, repository: repositoryInfo, now: now(),
  });

  const server = http.createServer(async (req, res) => {
    try {
      if (!hostIsLoopback(req)) {
        sendJson(res, 403, { ok: false, error: { code: 'HOST_REJECTED', message: '只接受本机 loopback 地址访问。' } });
        return;
      }
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        if (method !== 'GET') {
          if (!isSameOriginWrite(req)) {
            throw new PortalHttpError(403, 'ORIGIN_REJECTED', '写操作只接受来自本控制台同源页面的请求。');
          }
          const fetchSite = req.headers['sec-fetch-site'];
          if (fetchSite && !['same-origin', 'none'].includes(String(fetchSite))) {
            throw new PortalHttpError(403, 'CROSS_SITE_REJECTED', '已拒绝跨站写请求。');
          }
          if (!safeEqual(req.headers['x-armywan-csrf'], csrfToken)) {
            throw new PortalHttpError(403, 'CSRF_TOKEN_REJECTED', '页面会话标识无效，请刷新控制台后重试。');
          }
        }

        if (pathname === '/api/state') {
          if (method !== 'GET') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' } }, { Allow: 'GET' }); return; }
          sendJson(res, 200, { ok: true, state: stateNow(), csrfToken });
          return;
        }
        if (pathname === '/api/preferences') {
          if (method !== 'PUT') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PUT。' } }, { Allow: 'PUT' }); return; }
          const body = requirePlainObject(await readJsonBody(req));
          const preferences = updatePreferences(root, body, { now: now() });
          sendJson(res, 200, { ok: true, preferences });
          return;
        }
        if (pathname === '/api/worker-pools') {
          if (method !== 'PUT') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PUT。' } }, { Allow: 'PUT' }); return; }
          const body = requirePlainObject(await readJsonBody(req));
          const pools = updateWorkerPools(root, body.pools);
          sendJson(res, 200, { ok: true, pools, saved_at: now().toISOString() });
          return;
        }
        if (pathname === '/api/work-orders') {
          if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
          const body = requirePlainObject(await readJsonBody(req));
          // RQ-311: the same existing write endpoint also drives the hero idea -> draft -> annotation -> v2 chain.
          // No new write endpoint is added. A legacy {brief} body keeps its original work-order behavior.
          const hasIdea = Object.prototype.hasOwnProperty.call(body, 'idea');
          const hasDraftId = Object.prototype.hasOwnProperty.call(body, 'draft_id');
          if (hasIdea || hasDraftId) {
            const allowed = new Set(['idea', 'draft_id', 'base_version', 'annotation']);
            if (Object.keys(body).some((key) => !allowed.has(key))) {
              throw new PortalHttpError(400, 'INVALID_REQUEST', '创意草稿接口只接受 idea、draft_id、base_version、annotation 字段。');
            }
            if (hasDraftId) {
              if (hasIdea) throw new PortalHttpError(400, 'INVALID_REQUEST', '标注修订只接受 draft_id、base_version、annotation。');
              const revised = creativeDrafts.annotate({
                draftId: body.draft_id,
                baseVersion: body.base_version,
                annotation: body.annotation,
              });
              sendJson(res, 200, { ok: true, draft: revised });
              return;
            }
            if (body.draft_id !== undefined || body.base_version !== undefined || body.annotation !== undefined) {
              throw new PortalHttpError(400, 'INVALID_REQUEST', '新建草稿只接受 idea；标注请传 draft_id、base_version、annotation。');
            }
            const idea = normalizeIdea(body.idea);
            const preferences = readPreferences(root);
            const composed = composeBrief(idea, preferences);
            const order = createManualWorkOrder({ brief: composed, root: workOrdersDir, createdAt: now() });
            const draft = creativeDrafts.createFromIdea({ idea, workOrderId: order.work_order_id });
            sendJson(res, 201, { ok: true, draft, order: publicOrder(order) });
            return;
          }
          if (Object.keys(body).some((key) => key !== 'brief')) {
            throw new PortalHttpError(400, 'INVALID_REQUEST', '工作单接口只接受 brief 字段。');
          }
          const preferences = readPreferences(root);
          const composed = composeBrief(body.brief, preferences);
          const order = createManualWorkOrder({ brief: composed, root: workOrdersDir, createdAt: now() });
          sendJson(res, 201, { ok: true, order: publicOrder(order) });
          return;
        }
        if (pathname === '/api/deliverables') {
          if (method !== 'GET') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' } }, { Allow: 'GET' }); return; }
          sendJson(res, 200, { ok: true, state: liveDeliverables.getState() });
          return;
        }
        if (pathname === '/api/deliverables/file') {
          if (method !== 'GET') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' } }, { Allow: 'GET' }); return; }
          sendJson(res, 200, { ok: true, result: liveDeliverables.readPreview(url.searchParams.get('token')) });
          return;
        }
        if (pathname === '/api/dsh/state') {
          if (method !== 'GET') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET。' } }, { Allow: 'GET' }); return; }
          sendJson(res, 200, { ok: true, state: dshSettings.getState() });
          return;
        }
        if (pathname.startsWith('/api/dsh/')) {
          let parts;
          try { parts = pathname.slice('/api/dsh/'.length).split('/').map((part) => decodeURIComponent(part)); } catch {
            throw new PortalHttpError(400, 'INVALID_PATH', '路径编码不正确。');
          }
          const respondDsh = (result, status = 200) => sendJson(res, status, { ok: true, result, state: dshSettings.getState() });
          if (parts[0] === 'credentials' && parts.length === 2) {
            if (method === 'PUT') {
              const body = requirePlainObject(await readJsonBody(req));
              respondDsh(dshSettings.setCredential(parts[1], body));
              return;
            }
            if (method === 'DELETE') {
              respondDsh(dshSettings.deleteCredential(parts[1]));
              return;
            }
            sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PUT 或 DELETE。' } }, { Allow: 'PUT, DELETE' });
            return;
          }
          if (parts[0] === 'default-model' && parts.length === 1) {
            if (method !== 'PUT') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PUT。' } }, { Allow: 'PUT' }); return; }
            respondDsh(dshSettings.saveDefaultModel(requirePlainObject(await readJsonBody(req))));
            return;
          }
          if (parts[0] === 'providers' && parts.length === 1) {
            if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
            const body = requirePlainObject(await readJsonBody(req));
            respondDsh(dshSettings.saveProvider(body.id, body), 201);
            return;
          }
          if (parts[0] === 'providers' && parts.length === 2) {
            if (method === 'PUT') {
              respondDsh(dshSettings.saveProvider(parts[1], requirePlainObject(await readJsonBody(req))));
              return;
            }
            if (method === 'DELETE') {
              respondDsh(dshSettings.deleteProvider(parts[1]));
              return;
            }
            sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PUT 或 DELETE。' } }, { Allow: 'PUT, DELETE' });
            return;
          }
          if (parts[0] === 'mcp' && parts.length === 1) {
            if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
            respondDsh(dshSettings.saveMcp(requirePlainObject(await readJsonBody(req))), 201);
            return;
          }
          if (parts[0] === 'mcp' && parts.length === 2) {
            if (method === 'PUT') {
              respondDsh(dshSettings.saveMcp(requirePlainObject(await readJsonBody(req)), parts[1]));
              return;
            }
            if (method === 'DELETE') {
              respondDsh(dshSettings.deleteMcp(parts[1]));
              return;
            }
            sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PUT 或 DELETE。' } }, { Allow: 'PUT, DELETE' });
            return;
          }
          if (parts[0] === 'mcp' && parts.length === 3 && parts[2] === 'enabled') {
            if (method !== 'PATCH') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 PATCH。' } }, { Allow: 'PATCH' }); return; }
            respondDsh(dshSettings.setMcpEnabled(parts[1], requirePlainObject(await readJsonBody(req))));
            return;
          }
          if (parts[0] === 'skills' && parts.length === 3 && parts[2] === 'install') {
            if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
            respondDsh(dshSettings.installSkill(parts[1]));
            return;
          }
          if (parts[0] === 'plugins' && parts.length === 3 && parts[2] === 'install') {
            if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
            respondDsh(dshSettings.installPlugin(parts[1]));
            return;
          }
          if (parts[0] === 'profile-snapshot' && parts.length === 1) {
            if (method !== 'POST') { sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 POST。' } }, { Allow: 'POST' }); return; }
            respondDsh(dshSettings.saveProfileSnapshot());
            return;
          }
          throw new PortalHttpError(404, 'NOT_FOUND', '没有这个 DSH 本地接口。');
        }
        throw new PortalHttpError(404, 'NOT_FOUND', '没有这个本地接口。');
      }

      const asset = STATIC_FILES.get(pathname);
      if (!asset) { sendText(res, 404, 'Not found'); return; }
      if (!['GET', 'HEAD'].includes(method)) {
        sendText(res, 405, 'Method not allowed', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' });
        return;
      }
      const absolute = path.isAbsolute(asset.file) ? asset.file : path.join(PORTAL_DIR, asset.file);
      let body;
      try { body = fs.readFileSync(absolute); } catch {
        sendText(res, 500, 'Portal asset missing');
        return;
      }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': asset.type, 'Content-Length': body.length });
      if (method === 'HEAD') res.end(); else res.end(body);
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (error instanceof PortalHttpError) {
        sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } });
        return;
      }
      if (error instanceof PortalSettingsError) {
        sendJson(res, error.status ?? 400, { ok: false, error: { code: error.code, message: error.message } });
        return;
      }
      if (error instanceof ManualIntakeError) {
        const status = error.code === 'WORK_ORDER_EXISTS' ? 409 : 400;
        sendJson(res, status, { ok: false, error: { code: error.code, message: error.message } });
        return;
      }
      if (error instanceof DshSettingsError) {
        sendJson(res, error.status ?? 400, { ok: false, error: { code: error.code, message: error.message } });
        return;
      }
      if (error instanceof DeliverablesError) {
        sendJson(res, error.status ?? 400, { ok: false, error: { code: error.code, message: error.message } });
        return;
      }
      if (error instanceof DraftError) {
        sendJson(res, error.status ?? 400, { ok: false, error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } });
        return;
      }
      process.stderr.write(`[armywan-portal] ${error?.stack ?? error}\n`);
      sendJson(res, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: '本地服务发生未预期错误，请查看启动终端。' } });
    }
  });

  return {
    server, host, port, root, workOrdersDir, creativeDraftsDir, creativeDrafts, csrfToken,
    runtime: runtimeInfo, repository: repositoryInfo,
    dshSettings, deliverables: liveDeliverables,
  };
}

export async function startPortal(options = {}) {
  const portal = createPortalServer(options);
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    portal.server.once('error', onError);
    portal.server.listen(options.port ?? 0, portal.host, () => {
      portal.server.off('error', onError);
      resolve();
    });
  });
  const address = portal.server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;
  const hostForUrl = portal.host === '::1' ? '[::1]' : portal.host;
  return {
    ...portal,
    port,
    url: `http://${hostForUrl}:${port}/`,
    close: () => new Promise((resolve) => {
      portal.server.close(() => resolve());
      portal.server.closeAllConnections?.();
    }),
  };
}
