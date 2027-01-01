/**
 * Evidence file / index helpers for the v5 routing trials.
 * Every write re-checks the safety invariants in routing-engine.mjs: no secret
 * values, no synthetic markers, no fake "real" flags.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, assertEvidenceSafe, slug, timestampSlug } from './routing-engine.mjs';

export function ensureDir(absDir) {
  mkdirSync(absDir, { recursive: true });
}

export function readJsonSafe(absPath) {
  try {
    return JSON.parse(readFileSync(absPath, 'utf8'));
  } catch {
    return null;
  }
}

/** Write pretty JSON via temp+rename; asserts safety first. Returns repo-relative POSIX path. */
export function writeJsonAtomic(absPath, value, { secretValues = [] } = {}) {
  assertEvidenceSafe(value, secretValues);
  ensureDir(path.dirname(absPath));
  const tmp = `${absPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(tmp, absPath);
  return path.relative(ROOT, absPath).replaceAll('\\', '/');
}

export function evidenceAbsPath(relPath) {
  return path.join(ROOT, ...relPath.split('/'));
}

export function uniqueStamp(date = new Date()) {
  return `${timestampSlug(date)}-${Math.random().toString(16).slice(2, 6)}`;
}

/**
 * Append an entry to `<dir>/index.json`. If `latestKey` is supplied the index
 * also keeps `latest[<key>] = evidence_path` for quick lookup.
 */
export function appendIndex(dirRel, { schema, entry, latestKey = null }) {
  const dirAbs = path.join(ROOT, ...dirRel.split('/'));
  ensureDir(dirAbs);
  const file = path.join(dirAbs, 'index.json');
  const existing = readJsonSafe(file);
  const index = existing && typeof existing === 'object'
    ? existing
    : { schema, updated_at: null, entries: [], latest: {} };
  if (!Array.isArray(index.entries)) index.entries = [];
  if (!index.latest || typeof index.latest !== 'object') index.latest = {};
  index.schema = schema;
  index.entries.push(entry);
  if (latestKey) index.latest[latestKey] = entry.evidence_path ?? null;
  index.updated_at = new Date().toISOString();
  index.count = index.entries.length;
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
  return index;
}

export function trialEvidenceRel({ prefix, modelId, scope, at = new Date(), random = Math.random }) {
  const name = `${prefix}--${slug(modelId)}--${slug(scope)}--${timestampSlug(at)}-${Math.floor(random() * 0xffff).toString(16).padStart(4, '0')}.json`;
  return `evidence/v5/routing/trials/${name}`;
}

export { existsSync };
