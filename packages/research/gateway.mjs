import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { sha256Hex } from '../audit/index.mjs';
import { ResearchError, ERROR_CODES } from './errors.mjs';
import { loadResearchPolicy, channelMap } from './policy.mjs';
import { assertSafeParams, isPlainObject } from './guards.mjs';
import { ResearchCache, cacheKey, CACHE_SCHEMA } from './cache.mjs';

function clockToIso(clock) {
  const value = typeof clock === 'function' ? clock() : clock;
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'clock returned an invalid date');
  return date.toISOString();
}

function wrapAdapterError(err, { channel, action }) {
  if (err instanceof ResearchError) return err;
  return new ResearchError(ERROR_CODES.ADAPTER_ERROR, `adapter failed: ${err?.message ?? err}`, { channel, action });
}

const DISCOVERY_FALLBACKS = ['hot', 'hot_posts', 'hot_stocks', 'node', 'subreddit', 'profile', 'jobs', 'user', 'transcribe', 'quote', 'comments', 'posts', 'tweets', 'thread', 'subtitle'];

/**
 * Read-only research gateway. The single gate through which research collection passes.
 *  - policy-driven read-only allowlist, fail-closed on any tampered/unknown action or channel
 *  - refuses credential-like params so login state never leaves this machine
 *  - local result cache (search + read), hits reuse content hashes without calling the adapter
 *  - append-only JSONL audit trail (also kept in memory) and counters proving zero external writes
 */
export class ResearchGateway {
  constructor({ root, policy, adapter, clock = () => new Date(), cache, auditFile } = {}) {
    if (!root) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'ResearchGateway requires a root directory');
    this.root = resolve(root);
    this.policy = policy ?? loadResearchPolicy({ root: this.root });
    this.channels = channelMap(this.policy);
    this.adapter = adapter;
    if (!adapter || typeof adapter.invoke !== 'function') {
      throw new ResearchError(ERROR_CODES.BAD_INPUT, 'ResearchGateway requires an adapter with invoke()');
    }
    this.clock = clock;
    this.cache = cache ?? new ResearchCache({
      root: this.root,
      directory: this.policy.cache?.directory ?? 'knowledge/research-briefs/cache',
      ttlMs: (this.policy.cache?.ttl_hours ?? 72) * 3600 * 1000,
    });
    this.auditFile = auditFile ? resolve(this.root, auditFile) : null;
    this.audit = [];
    this.stats = {
      dispatches: 0,
      ok: 0,
      adapter_calls: 0,
      cache_hits: 0,
      cache_misses: 0,
      cache_writes: 0,
      blocked_writes: 0,
      blocked_actions: 0,
      errors: 0,
      external_writes: 0,
    };
  }

  #assertPolicy() {
    const ro = this.policy?.read_only;
    if (!isPlainObject(ro) || ro.mode !== 'strict' || !Array.isArray(ro.allowed_actions) || ro.allowed_actions.length === 0) {
      throw new ResearchError(ERROR_CODES.POLICY_INVALID, 'read-only policy is missing or not strict; refusing to dispatch');
    }
    if (ro.unknown_policy !== undefined && ro.unknown_policy !== 'deny') {
      throw new ResearchError(ERROR_CODES.POLICY_INVALID, 'read-only policy must deny unknown actions');
    }
  }

  #record(event) {
    const full = { seq: this.audit.length + 1, ...event };
    this.audit.push(full);
    if (this.auditFile) {
      mkdirSync(dirname(this.auditFile), { recursive: true });
      appendFileSync(this.auditFile, `${JSON.stringify(full)}\n`, 'utf8');
    }
    return full;
  }

  #normalizeLimit(value, fallback) {
    if (value === undefined || value === null) return fallback;
    if (!Number.isInteger(value) || value < 1 || value > 50) {
      throw new ResearchError(ERROR_CODES.BAD_INPUT, 'limit must be an integer between 1 and 50');
    }
    return value;
  }

  #normalizeParams(action, safe) {
    const out = {};
    if (action === 'search') {
      const query = typeof safe.query === 'string' ? safe.query.trim() : '';
      if (!query) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'search requires a non-empty query');
      out.query = query;
      out.limit = this.#normalizeLimit(safe.limit, 5);
      return out;
    }
    if (action === 'read') {
      const target = typeof safe.target === 'string' ? safe.target.trim() : '';
      if (!target) throw new ResearchError(ERROR_CODES.BAD_INPUT, 'read requires a non-empty target');
      out.target = target;
      return out;
    }
    if (typeof safe.query === 'string' && safe.query.trim()) out.query = safe.query.trim();
    if (typeof safe.target === 'string' && safe.target.trim()) out.target = safe.target.trim();
    if (safe.limit !== undefined) out.limit = this.#normalizeLimit(safe.limit, 5);
    for (const [key, value] of Object.entries(safe)) {
      if (key in out) continue;
      if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) out[key] = value;
    }
    return out;
  }

  #normalizeItem(item, { channel, backend, fetchedAt }) {
    if (!isPlainObject(item)) {
      throw new ResearchError(ERROR_CODES.ADAPTER_BAD_OUTPUT, 'adapter returned a non-object item');
    }
    const url = typeof item.url === 'string' && /^https?:\/\/[^\s]+$/.test(item.url) ? item.url : null;
    if (!url) {
      throw new ResearchError(ERROR_CODES.ADAPTER_BAD_OUTPUT, 'adapter item is missing an http(s) url', { channel });
    }
    const content = typeof item.content === 'string' ? item.content : JSON.stringify(item);
    const excerpt = typeof item.excerpt === 'string' && item.excerpt
      ? item.excerpt.slice(0, 280)
      : content.replace(/\s+/g, ' ').trim().slice(0, 160);
    return {
      id: typeof item.id === 'string' ? item.id : null,
      channel,
      title: typeof item.title === 'string' && item.title ? item.title : url,
      url,
      excerpt,
      content_hash: sha256Hex(content),
      content_chars: content.length,
      fetched_at: typeof item.fetched_at === 'string' && item.fetched_at ? item.fetched_at : fetchedAt,
      published_at: typeof item.published_at === 'string' ? item.published_at : null,
      cached: false,
      backend,
    };
  }

  /**
   * Dispatch a read-only channel action.
   * @returns {{channel:string, action:string, params:object, items:object[], meta:object}}
   */
  dispatch(channel, action, params = {}) {
    const ts = clockToIso(this.clock);
    const channelId = typeof channel === 'string' ? channel : '';
    const actionName = typeof action === 'string' ? action : '';
    const auditBase = { ts, channel: channelId, action: actionName };
    let phase = 'validate';
    try {
      this.stats.dispatches += 1;
      this.#assertPolicy();
      const configured = this.channels.get(channelId);
      if (!configured) {
        this.stats.blocked_actions += 1;
        throw new ResearchError(ERROR_CODES.CHANNEL_UNKNOWN, `unknown research channel: ${channelId || '(empty)'}`, { channel: channelId });
      }
      if (configured.enabled !== true) {
        this.stats.blocked_actions += 1;
        throw new ResearchError(ERROR_CODES.CHANNEL_DISABLED, `research channel is disabled: ${channelId}`, { channel: channelId });
      }
      if (configured.read_only !== true) {
        this.stats.blocked_writes += 1;
        throw new ResearchError(ERROR_CODES.CHANNEL_NOT_READ_ONLY, `channel ${channelId} is not marked read_only; refusing to dispatch`, { channel: channelId });
      }
      if (!this.policy.read_only.allowed_actions.includes(actionName)) {
        this.stats.blocked_writes += 1;
        throw new ResearchError(ERROR_CODES.READ_ONLY_VIOLATION, `action "${actionName}" is not in the read-only allowlist; write actions are refused before the adapter`, { channel: channelId, action: actionName });
      }
      if (!Array.isArray(configured.actions) || !configured.actions.includes(actionName)) {
        this.stats.blocked_actions += 1;
        throw new ResearchError(ERROR_CODES.ACTION_NOT_SUPPORTED, `channel ${channelId} does not support action "${actionName}"`, { channel: channelId, action: actionName, supported: configured.actions ?? [] });
      }
      const safe = assertSafeParams(params);
      const normalized = this.#normalizeParams(actionName, safe);
      const cacheKeyValue = cacheKey({ channel: channelId, action: actionName, params: normalized });
      const nowMs = Date.parse(ts);
      phase = 'execute';
      const cached = this.cache.read(cacheKeyValue, nowMs);
      if (cached.hit) {
        this.stats.cache_hits += 1;
        const entry = cached.entry;
        const result = {
          channel: channelId,
          action: actionName,
          params: normalized,
          items: structuredClone(entry.items),
          meta: {
            cache: 'hit',
            cache_key: cacheKeyValue,
            cached_at: entry.cached_at,
            fetched_at: entry.fetched_at,
            backend: entry.backend,
            age_ms: cached.ageMs,
            ttl_ms: this.cache.ttlMs,
            adapter_calls_this_dispatch: 0,
          },
        };
        this.stats.ok += 1;
        this.#record({ ...auditBase, params: normalized, status: 'ok', code: null, cache: 'hit', result_count: result.items.length, content_hashes: result.items.map((item) => item.content_hash) });
        return result;
      }
      this.stats.cache_misses += 1;
      this.stats.adapter_calls += 1;
      let raw;
      try {
        raw = this.adapter.invoke({ channel: channelId, action: actionName, params: normalized });
      } catch (err) {
        throw wrapAdapterError(err, { channel: channelId, action: actionName });
      }
      if (!isPlainObject(raw) || !Array.isArray(raw.items)) {
        throw new ResearchError(ERROR_CODES.ADAPTER_BAD_OUTPUT, 'adapter must return {items: []}', { channel: channelId, action: actionName });
      }
      const backend = typeof raw.backend === 'string' && raw.backend ? raw.backend : (this.adapter.name ?? 'adapter');
      const items = raw.items.map((item) => this.#normalizeItem(item, { channel: channelId, backend, fetchedAt: ts }));
      const entry = {
        schema: CACHE_SCHEMA,
        key: cacheKeyValue,
        channel: channelId,
        action: actionName,
        params: normalized,
        cached_at: ts,
        fetched_at: ts,
        backend,
        items,
      };
      this.cache.write(cacheKeyValue, entry);
      this.stats.cache_writes += 1;
      const result = {
        channel: channelId,
        action: actionName,
        params: normalized,
        items: structuredClone(items),
        meta: {
          cache: cached.reason === 'expired' ? 'expired' : 'miss',
          cache_reason: cached.reason ?? null,
          cache_key: cacheKeyValue,
          cached_at: ts,
          fetched_at: ts,
          backend,
          ttl_ms: this.cache.ttlMs,
          adapter_calls_this_dispatch: 1,
        },
      };
      this.stats.ok += 1;
      this.#record({ ...auditBase, params: normalized, status: 'ok', code: null, cache: 'miss', cache_reason: cached.reason ?? null, result_count: result.items.length, content_hashes: result.items.map((item) => item.content_hash) });
      return result;
    } catch (err) {
      const error = err instanceof ResearchError ? err : new ResearchError(ERROR_CODES.ADAPTER_ERROR, err?.message ?? String(err));
      const blockedCodes = new Set([ERROR_CODES.READ_ONLY_VIOLATION, ERROR_CODES.CHANNEL_NOT_READ_ONLY, ERROR_CODES.CREDENTIAL_PARAM_REJECTED]);
      const status = blockedCodes.has(error.code) ? 'blocked' : (phase === 'execute' ? 'error' : 'blocked');
      if (error.code === ERROR_CODES.CREDENTIAL_PARAM_REJECTED) this.stats.blocked_writes += 1;
      if (phase === 'execute') this.stats.errors += 1;
      this.#record({ ...auditBase, status, code: error.code, message: error.message });
      throw error;
    }
  }

  /** Search a channel (read-only). */
  search(channel, query, { limit } = {}) {
    return this.dispatch(channel, 'search', limit === undefined ? { query } : { query, limit });
  }

  /** Read one URL/target from a channel (read-only). */
  read(channel, target) {
    return this.dispatch(channel, 'read', { target });
  }

  /**
   * Discover material on a channel using whatever read-only discovery action it supports:
   * `search` when available, otherwise `hot` / `hot_posts` / `node` / ... .
   */
  discover(channel, { query, limit = 5 } = {}) {
    const configured = this.channels.get(channel);
    if (!configured) {
      this.stats.dispatches += 1;
      this.stats.blocked_actions += 1;
      const err = new ResearchError(ERROR_CODES.CHANNEL_UNKNOWN, `unknown research channel: ${channel || '(empty)'}`, { channel });
      this.#record({ ts: clockToIso(this.clock), channel: String(channel ?? ''), action: '(discover)', status: 'blocked', code: err.code, message: err.message });
      throw err;
    }
    const actions = Array.isArray(configured.actions) ? configured.actions : [];
    let action = null;
    if (actions.includes('search') && typeof query === 'string' && query.trim()) action = 'search';
    if (!action) action = DISCOVERY_FALLBACKS.find((candidate) => actions.includes(candidate)) ?? (actions.includes('search') ? 'search' : null);
    if (!action) {
      this.stats.dispatches += 1;
      this.stats.blocked_actions += 1;
      const err = new ResearchError(ERROR_CODES.ACTION_NOT_SUPPORTED, `no read-only discovery action on channel ${channel}`, { channel, supported: actions });
      this.#record({ ts: clockToIso(this.clock), channel, action: '(discover)', status: 'blocked', code: err.code, message: err.message });
      throw err;
    }
    return action === 'search' ? this.search(channel, query, { limit }) : this.dispatch(channel, action, { limit });
  }

  auditJsonLines() {
    return this.audit.map((event) => JSON.stringify(event)).join('\n') + (this.audit.length ? '\n' : '');
  }

  snapshotStats() {
    return structuredClone(this.stats);
  }
}
