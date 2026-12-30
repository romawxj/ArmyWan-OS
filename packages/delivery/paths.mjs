import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** A package member is a clean, relative, forward-slash path with no dot segments. */
export function assertCleanRelative(rel, label = 'path') {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) throw new Error(`${label}: unsafe relative path`);
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(rel) || rel.startsWith('/') || rel.startsWith('//')) throw new Error(`${label}: absolute, URL or drive path is forbidden`);
  const parts = rel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) throw new Error(`${label}: dot segments are forbidden`);
  return rel;
}

/** Resolve a member for read/write without escaping the package root. */
export function safeResolve(root, rel, { mustExist = false, followSymlink = true } = {}) {
  assertCleanRelative(rel);
  const base = resolve(root);
  const candidate = resolve(base, ...rel.split('/'));
  if (candidate !== base && !candidate.startsWith(base + sep)) throw new Error(`package path escapes root: ${rel}`);
  if (mustExist) {
    const st = lstatSync(candidate);
    if (!st.isFile()) throw new Error(`package member is not a regular file: ${rel}`);
    if (followSymlink) {
      const realBase = realpathSync(base);
      const realFile = realpathSync(candidate);
      if (realFile !== realBase && !realFile.startsWith(realBase + sep)) throw new Error(`package symlink escapes root: ${rel}`);
    }
  }
  return candidate;
}

/**
 * Resolve a reference found in a delivered document (e.g. from report.html).
 * Query/fragment are not file identity.  Percent-encoding is decoded before
 * checking dot segments, so %2e%2e cannot bypass traversal protection.
 */
export function resolveDocumentReference(rel, fromFile, label = 'reference') {
  if (typeof rel !== 'string' || !rel.trim()) throw new Error(`${label}: empty reference`);
  const raw = rel.trim();
  if (raw.startsWith('#')) return { anchorOnly: true, target: null, raw };
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw) || raw.startsWith('//') || raw.includes('\\') || raw.includes('\0')) throw new Error(`${label}: external/absolute/backslash reference is forbidden: ${raw.slice(0, 120)}`);
  const clean = raw.split(/[?#]/, 1)[0];
  let decoded;
  try { decoded = decodeURIComponent(clean); } catch { throw new Error(`${label}: malformed percent-encoding`); }
  if (!decoded || decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('\0')) throw new Error(`${label}: unsafe reference`);
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of decoded.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) throw new Error(`${label}: traversal outside package root`); parts.pop(); }
    else parts.push(seg);
  }
  const target = parts.join('/');
  if (!target) throw new Error(`${label}: reference resolves to package root`);
  assertCleanRelative(target, label);
  return { anchorOnly: false, target, raw };
}

export function listRelativeFiles(root, { skipManifest = false } = {}) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name === '.' || ent.name === '..' || ent.name === '.DS_Store' || ent.name === 'Thumbs.db') continue;
      const abs = resolve(dir, ent.name); const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) throw new Error(`package symlinks are not allowed: ${rel}`);
      if (st.isDirectory()) walk(abs, rel);
      else if (st.isFile()) { if (!(skipManifest && rel === 'manifest.json')) out.push(rel); }
      else throw new Error(`package special file not allowed: ${rel}`);
    }
  };
  walk(resolve(root), '');
  return out.sort();
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.srt': 'application/x-subrip; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.pdf': 'application/pdf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.csv': 'text/csv; charset=utf-8', '.yaml': 'application/yaml; charset=utf-8', '.yml': 'application/yaml; charset=utf-8'
};

export function mimeForPath(rel) {
  const ext = extname(rel).toLowerCase();
  if (MIME[ext]) return MIME[ext];
  if (ext === '.yaml' || ext === '.yml') return 'application/yaml; charset=utf-8';
  return 'application/octet-stream';
}

export function isTextMimeOrExt(rel, mime = '') {
  return mime.startsWith('text/') || /json|javascript|yaml|svg\+xml|xml\+/.test(mime) || /\.(md|html|json|js|mjs|css|txt|srt|vtt|svg|yaml|yml|csv)$/i.test(rel);
}
