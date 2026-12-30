/**
 * Tiny routing façade for the official DSH mock LLM server.
 *
 * DSH can issue the background session-title request concurrently with the
 * first main-model request. A single positional mock script is therefore not
 * deterministic across runs. This façade buffers one request body, classifies
 * the request by its actual title-system prefix, and sends main and title
 * traffic to two independent official mock instances. It does not alter the
 * request or response bytes.
 */
import { createServer, request as httpRequest } from 'node:http';
import { startMockLlmServer } from './vendor/index.mjs';

export async function startTitleAwareMock(options) {
  const { apiKey, mainSequence, titleText = 'ArmyWan model loop',
    successText = 'armywan mock model loop completed', toolName, toolArguments } = options;
  const base = { apiKey, chunkDelayMs: 0, successText };
  const main = await startMockLlmServer({
    ...base, sequence: [...mainSequence], repeatLast: true, toolName, toolArguments,
  });
  const title = await startMockLlmServer({
    ...base, sequence: ['success'], repeatLast: true, successText: titleText,
  });
  const events = [];
  let globalAttempt = 0;
  const proxy = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      let body;
      try { body = JSON.parse(raw.toString('utf8')); } catch { body = null; }
      const role = String(body?.system ?? '').startsWith('Create a concise title') ? 'title' : 'main';
      const server = role === 'title' ? title : main;
      const upstreamURL = new URL(server.baseURL);
      globalAttempt += 1;
      const thisAttempt = globalAttempt;
      const upstream = httpRequest({
        hostname: upstreamURL.hostname,
        port: upstreamURL.port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: upstreamURL.host },
      }, (upstreamRes) => {
        let responseBytes = 0;
        upstreamRes.on('data', (chunk) => { responseBytes += chunk.length; });
        upstreamRes.on('end', () => {
          const localAttempt = role === 'title' ? title.requests.length : main.requests.length;
          events.push({
            global_attempt: thisAttempt,
            role,
            upstream_attempt: localAttempt,
            upstream_status: upstreamRes.statusCode,
            response_bytes: responseBytes,
          });
        });
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      });
      upstream.on('error', (error) => {
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' });
        res.end(`ArmyWan mock routing façade upstream error: ${error.message}`);
      });
      upstream.end(raw);
    });
  });
  await new Promise((resolveListen, rejectListen) => {
    proxy.once('error', rejectListen);
    proxy.listen(0, '127.0.0.1', resolveListen);
  });
  const address = proxy.address();
  return {
    baseURL: `http://127.0.0.1:${address.port}`,
    get events() { return events.slice(); },
    get requests() {
      return events.map((event) => {
        const server = event.role === 'title' ? title : main;
        return { ...event, ...server.requests[event.upstream_attempt - 1] };
      });
    },
    async close() {
      await new Promise((resolveClose) => proxy.close(resolveClose));
      await main.close();
      await title.close();
    },
  };
}
