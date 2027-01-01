import { spawnSync } from 'node:child_process';
import { ResearchError, ERROR_CODES } from './errors.mjs';
import { isPlainObject } from './guards.mjs';

/** The 17 read-only actions observed in Agent-Reach's channel registry at the pinned commit. */
export const READ_ONLY_ACTIONS = Object.freeze([
  'search', 'read', 'hot', 'subtitle', 'comments', 'profile', 'posts', 'tweets', 'thread',
  'jobs', 'node', 'user', 'transcribe', 'quote', 'hot_posts', 'hot_stocks', 'subreddit',
]);
const READ_ONLY_ACTION_SET = new Set(READ_ONLY_ACTIONS);

/** Actions the Agent-Reach CLI adapter can translate to argv without guessing parameter names. */
export const ADAPTER_ACTIONS = Object.freeze(['search', 'read', 'hot', 'hot_posts', 'hot_stocks']);

function assertReadOnlyAction(action, allowed) {
  const allow = allowed ? new Set(allowed) : READ_ONLY_ACTION_SET;
  if (!allow.has(action)) {
    throw new ResearchError(ERROR_CODES.READ_ONLY_VIOLATION, `action "${action}" is not read-only; the research module never writes to platforms`, { action });
  }
}

/**
 * Offline corpus adapter: reads synthetic fixture documents from local memory only.
 * Used for the zero-network drill and tests; it never performs I/O or network calls.
 */
export class LocalCorpusAdapter {
  constructor({ docs = [], name = 'local-fixture', allowedActions } = {}) {
    this.name = name;
    this.allowedActions = allowedActions ?? READ_ONLY_ACTIONS;
    this.docs = docs.map((doc) => structuredClone(doc));
  }

  invoke({ channel, action, params = {} }) {
    assertReadOnlyAction(action, this.allowedActions);
    const channelDocs = this.docs.filter((doc) => doc.channel === channel);
    const limit = Math.max(1, Math.min(50, Number.isInteger(params.limit) ? params.limit : 5));
    if (action === 'search') {
      const tokens = String(params.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const scored = channelDocs
        .map((doc) => ({
          doc,
          score: tokens.reduce((acc, token) => acc + (`${doc.title}\n${doc.content ?? ''}`.toLowerCase().includes(token) ? 1 : 0), 0),
        }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id))
        .slice(0, limit)
        .map((entry) => entry.doc);
      return { items: structuredClone(scored), backend: this.name };
    }
    if (action === 'read') {
      const target = String(params.target ?? '');
      const doc = channelDocs.find((entry) => entry.url === target || entry.id === target);
      if (!doc) {
        throw new ResearchError(ERROR_CODES.NOT_FOUND, `no local fixture document matches "${target}" on ${channel}`, { channel, target });
      }
      return { items: [structuredClone(doc)], backend: this.name };
    }
    // Any other read-only discovery action (hot / hot_posts / node / profile / ...) lists channel docs.
    const queryTokens = String(params.query ?? params.target ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const selected = channelDocs
      .filter((doc) => queryTokens.length === 0 || queryTokens.some((token) => `${doc.title}\n${doc.content ?? ''}`.toLowerCase().includes(token)))
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, limit);
    return { items: structuredClone(selected), backend: this.name };
  }
}

/**
 * Translate a read-only call into the Agent-Reach CLI argv.
 * Upstream shape: `agent-reach <channel> <action> [positional] [--limit N]`.
 */
export function buildAgentReachArgv({ channel, action, params = {} }) {
  if (!/^[a-z0-9-]+$/.test(channel)) {
    throw new ResearchError(ERROR_CODES.BAD_INPUT, `invalid channel name for CLI: ${channel}`);
  }
  // Refuse write actions as read-only violations before reporting an unmapped action.
  assertReadOnlyAction(action);
  if (!ADAPTER_ACTIONS.includes(action)) {
    throw new ResearchError(ERROR_CODES.ADAPTER_ACTION_UNSUPPORTED, `Agent-Reach CLI adapter does not map action "${action}"`, { action });
  }
  if (action === 'search') {
    const query = typeof params.query === 'string' ? params.query.trim() : '';
    if (!query) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'search requires a non-empty query');
    const limit = Number.isInteger(params.limit) ? params.limit : 10;
    return [channel, 'search', query, '--limit', String(limit)];
  }
  if (action === 'read') {
    const target = typeof params.target === 'string' ? params.target.trim() : '';
    if (!target) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'read requires a non-empty target');
    return [channel, 'read', target];
  }
  const limit = Number.isInteger(params.limit) ? params.limit : 10;
  return [channel, action, '--limit', String(limit)];
}

export function parseAgentReachEnvelope(stdout, { channel, action } = {}) {
  const text = String(stdout ?? '').trim();
  if (!text) {
    throw new ResearchError(ERROR_CODES.ADAPTER_BAD_OUTPUT, 'Agent-Reach CLI produced no stdout', { channel, action });
  }
  const candidates = [text, ...text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).reverse()];
  let envelope = null;
  let lastError = null;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (isPlainObject(parsed)) { envelope = parsed; break; }
    } catch (err) { lastError = err; }
  }
  if (!envelope) {
    throw new ResearchError(ERROR_CODES.ADAPTER_BAD_OUTPUT, 'Agent-Reach CLI stdout is not a JSON envelope', { channel, action, reason: lastError?.message });
  }
  if (envelope.ok !== true) {
    const code = typeof envelope.error?.code === 'string' && envelope.error.code ? envelope.error.code : ERROR_CODES.ADAPTER_ERROR;
    const message = envelope.error?.message || 'Agent-Reach CLI returned ok=false';
    throw new ResearchError(code, message, { channel, action, upstream_error: envelope.error ?? null });
  }
  return envelope;
}

/**
 * Adapter for the local `agent-reach` CLI (Agent-Reach, pinned commit). It is deliberately
 * injectable (`run`) so tests and the drill can prove argv/envelope behavior without a
 * network call or a real login. Any write action is refused here too (defense in depth).
 */
export class AgentReachCliAdapter {
  constructor({ binary = 'agent-reach', run, allowedActions, timeoutMs = 30000 } = {}) {
    this.name = 'agent-reach-cli';
    this.binary = binary;
    this.timeoutMs = timeoutMs;
    this.allowedActions = allowedActions ?? READ_ONLY_ACTIONS;
    this.run = run ?? ((argv) => spawnSync(this.binary, argv, { encoding: 'utf8', timeout: this.timeoutMs, windowsHide: true }));
  }

  invoke({ channel, action, params = {} }) {
    assertReadOnlyAction(action, this.allowedActions);
    const argv = buildAgentReachArgv({ channel, action, params });
    const result = this.run(argv, { channel, action });
    if (typeof result === 'string') {
      const envelope = parseAgentReachEnvelope(result, { channel, action });
      return { items: Array.isArray(envelope.items) ? envelope.items : [], backend: envelope.backend ?? this.name, meta: envelope.meta ?? null };
    }
    if (!isPlainObject(result)) {
      throw new ResearchError(ERROR_CODES.ADAPTER_ERROR, 'Agent-Reach runner returned an unexpected value', { channel, action });
    }
    if (result.error) {
      const code = result.error.code === 'ETIMEDOUT' ? 'TIMEOUT' : ERROR_CODES.ADAPTER_ERROR;
      throw new ResearchError(code, `Agent-Reach CLI could not run: ${result.error.message ?? result.error.code ?? result.error}`, { channel, action, binary: this.binary });
    }
    const envelope = parseAgentReachEnvelope(result.stdout, { channel, action });
    if (typeof result.status === 'number' && result.status !== 0) {
      throw new ResearchError(ERROR_CODES.ADAPTER_ERROR, `Agent-Reach CLI exited with status ${result.status}`, { channel, action, stderr: String(result.stderr ?? '').slice(0, 500) });
    }
    return { items: Array.isArray(envelope.items) ? envelope.items : [], backend: envelope.backend ?? this.name, meta: envelope.meta ?? null };
  }
}
