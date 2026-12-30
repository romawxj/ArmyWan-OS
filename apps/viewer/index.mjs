import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { listRelativeFiles, mimeForPath, safeResolve } from '../../packages/delivery/paths.mjs';

/**
 * Loopback-only static viewer for a verified local delivery package.
 * The report is equally usable via file://; this adds optional HTTP Range
 * playback for browsers/environments that handle local video better over HTTP.
 */
export function createViewerServer({ root, host = '127.0.0.1', port = 0 }) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('VIEWER_LOOPBACK_ONLY');
  if (!root || !existsSync(root)) throw new Error('VIEWER_ROOT_MISSING');
  const allowed = new Set(listRelativeFiles(root));
  if (!allowed.has('report.html')) throw new Error('VIEWER_REPORT_MISSING');
  const server = http.createServer((req, res) => {
    try {
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return; }
      const url = new URL(req.url, 'http://127.0.0.1');
      let rel;
      try { rel = decodeURIComponent(url.pathname === '/' ? '/report.html' : url.pathname).replace(/^\/+/, ''); } catch { res.writeHead(400); res.end(); return; }
      if (!allowed.has(rel)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': "default-src 'none'", 'X-Content-Type-Options': 'nosniff' }); res.end('Not found'); return; }
      const abs = safeResolve(root, rel, { mustExist: true });
      const st = statSync(abs); const mime = mimeForPath(rel);
      const common = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (!m || (m[1] === '' && m[2] === '')) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
        let start; let end;
        if (m[1] === '') { const suffix = Number(m[2]); start = Math.max(0, st.size - suffix); end = st.size - 1; }
        else { start = Number(m[1]); end = m[2] === '' ? st.size - 1 : Math.min(st.size - 1, Number(m[2])); }
        if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
        res.writeHead(206, { ...common, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
        if (req.method === 'HEAD') res.end(); else createReadStream(abs, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { ...common, 'Content-Length': st.size });
        if (req.method === 'HEAD') res.end(); else createReadStream(abs).pipe(res);
      }
    } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  return { server, host, port, allowed };
}

export async function startViewer({ root, host = '127.0.0.1', port = 0 }) {
  const viewer = createViewerServer({ root, host, port });
  await new Promise((resolve, reject) => { viewer.server.once('error', reject); viewer.server.listen(port, host, resolve); });
  const address = viewer.server.address();
  return { ...viewer, port: address.port, url: `http://${host}:${address.port}/report.html`, close: () => new Promise((resolve) => viewer.server.close(resolve)) };
}

if (import.meta.url === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { host: { type: 'string' }, port: { type: 'string' } } });
  try {
    const viewer = await startViewer({ root: positionals[0], host: values.host ?? '127.0.0.1', port: Number(values.port ?? 0) });
    process.stdout.write(JSON.stringify({ url: viewer.url, host: viewer.host, port: viewer.port, loopback_only: true }) + '\n');
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
