import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { canonicalJson } from '../domain/index.mjs';
import { sha256Hex } from '../audit/index.mjs';

export const CACHE_SCHEMA = 'armywan.research-cache.v1';

/** Stable cache key from the normalized read-only call. */
export function cacheKey({ channel, action, params }) {
  return sha256Hex(canonicalJson({ channel, action, params: params ?? {} }));
}

/**
 * Local file cache for read-only research results ("命中缓存直接复用不重复抓").
 * Entries live under knowledge/research-briefs/cache/<key>.json. Expired entries are
 * treated as misses so the gateway re-fetches; corrupt entries are misses too.
 */
export class ResearchCache {
  constructor({ root, directory = 'knowledge/research-briefs/cache', ttlMs = 72 * 3600 * 1000 }) {
    this.root = root;
    this.dir = resolve(root, directory);
    this.ttlMs = ttlMs;
  }

  pathFor(key) {
    return resolve(this.dir, `${key}.json`);
  }

  read(key, nowMs) {
    const file = this.pathFor(key);
    if (!existsSync(file)) return { hit: false, reason: 'absent' };
    let entry;
    try {
      entry = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return { hit: false, reason: 'corrupt' };
    }
    if (!entry || entry.schema !== CACHE_SCHEMA || entry.key !== key || !Array.isArray(entry.items) || !entry.cached_at) {
      return { hit: false, reason: 'invalid' };
    }
    const cachedAtMs = Date.parse(entry.cached_at);
    if (!Number.isFinite(cachedAtMs)) return { hit: false, reason: 'invalid' };
    const ageMs = nowMs - cachedAtMs;
    if (ageMs > this.ttlMs) return { hit: false, reason: 'expired', expired_at: new Date(cachedAtMs + this.ttlMs).toISOString() };
    return { hit: true, entry, ageMs };
  }

  write(key, entry) {
    mkdirSync(dirname(this.pathFor(key)), { recursive: true });
    writeFileSync(this.pathFor(key), `${JSON.stringify(entry, null, 2)}\n`, 'utf8');
    return this.pathFor(key);
  }
}
