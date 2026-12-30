import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { validateHtmlResources } from './validate.mjs';
import { listRelativeFiles, mimeForPath, safeResolve, sha256File, isTextMimeOrExt, assertCleanRelative } from './paths.mjs';

const FORBIDDEN_NAMES = /(^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const FORBIDDEN_INTERMEDIATE = /(^|\/)(?:_|\.[^/])|[.](?:tmp|part|bak|normalized|partial|render|swp)$/i;

function isForbiddenDeliveryPath(rel) {
  return FORBIDDEN_NAMES.test(rel) || FORBIDDEN_INTERMEDIATE.test(rel);
}

function isTextual(entry) {
  return isTextMimeOrExt(entry.path, entry.mime);
}

/** Scans delivered text, not code in Git. Reports only a rule id/path/line, never the matched secret. */
export function scanTextualSafety(relPath, text) {
  const issues = [];
  const lines = text.split(/\r?\n/);
  const rules = [
    ['ABSOLUTE_PATH', /(?:^|[\s"'(])[A-Za-z]:[\\/]+[A-Za-z0-9_.-]/],
    ['FILE_OR_TEMP_URI', /file:\/\//i],
    ['TEMP_OR_PROFILE_PATH', /AppData[\\/]+Local[\\/]+Temp|(?:^|[\s"'(])\/(?:tmp|Users)\/[A-Za-z0-9_.-]+/],
    ['PRIVATE_KEY_HEADER', /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/],
    ['SECRET_ASSIGNMENT', /(?:api[_-]?key|access[_-]?token|secret|password|cookie)\s*[:=]\s*["'][^"'\s]{8,}["']/i],
    ['BEARER_TOKEN', /Authorization\s*:\s*Bearer\s+[A-Za-z0-9._~+/=-]{16,}/i],
    ['WELL_KNOWN_TOKEN', /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/]
  ];
  lines.forEach((line, index) => { for (const [id, re] of rules) if (re.test(line)) issues.push({ code: id, path: relPath, line: index + 1 }); });
  return issues;
}

export function buildManifest({ root, caseId, packageId, title, generatedAt = new Date().toISOString(), version = '1.0.0', metadata = {} }) {
  if (!caseId || !packageId || !title) throw new Error('manifest requires caseId, packageId and title');
  const paths = listRelativeFiles(root, { skipManifest: true });
  const files = paths.map((rel) => {
    assertCleanRelative(rel, 'manifest member');
    if (isForbiddenDeliveryPath(rel)) throw new Error(`forbidden temporary/junk/intermediate member: ${rel}`);
    const abs = safeResolve(root, rel, { mustExist: true });
    const st = lstatSync(abs);
    const meta = metadata[rel] ?? {};
    const entry = {
      path: rel, role: meta.role ?? 'supporting', mime: meta.mime ?? mimeForPath(rel), size: st.size, sha256: sha256File(abs),
      ...(meta.asset_id ? { asset_id: meta.asset_id } : {}), ...(meta.variant_id ? { variant_id: meta.variant_id } : {}),
      ...(meta.version ? { version: meta.version } : {}), ...(meta.parent_asset_id ? { parent_asset_id: meta.parent_asset_id } : {}),
      ...(meta.replaces ? { replaces: meta.replaces } : {}), ...(meta.review_status ? { review_status: meta.review_status } : {}),
      ...(meta.change_reason ? { change_reason: meta.change_reason } : {}), ...(meta.changed_fields ? { changed_fields: meta.changed_fields } : {}),
      ...(meta.source ? { source: meta.source } : {}), ...(meta.license ? { license: meta.license } : {}),
      ...(meta.model ? { model: meta.model } : {}), ...(meta.prompt_version ? { prompt_version: meta.prompt_version } : {}),
      ...(meta.created_at ? { created_at: meta.created_at } : {}), ...(meta.parameters ? { parameters: meta.parameters } : {}),
      ...(meta.media ? { media: meta.media } : {})
    };
    return entry;
  });
  const manifest = {
    schema: 'armywan.delivery-manifest.v1', manifest_version: 1, package_id: packageId, case_id: caseId, title, version, generated_at: generatedAt,
    hash_algorithm: 'sha256', delivery_state: 'local_only', cloud_sync: 'not_performed', external_distribution: false,
    flags: { production: false, publish: false, paid: false, migration: false, live: false },
    manifest_note: 'manifest.json does not hash itself; manifest_sha256 is reported by the verifier and external receipts.',
    file_count: files.length, total_bytes: files.reduce((n, f) => n + f.size, 0), files
  };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  writeFileSync(safeResolve(root, 'manifest.json'), text);
  return { manifest, text, manifest_sha256: createHash('sha256').update(text).digest('hex') };
}

/** Returns a structured report; does not throw for integrity issues by default. */
export function verifyDeliveryPackage(root, { requireRoles = [] } = {}) {
  const issues = [];
  const add = (code, path, detail = '') => issues.push({ code, path, detail });
  const manifestPath = safeResolve(root, 'manifest.json');
  if (!existsSync(manifestPath)) return { ok: false, package_id: null, manifest_sha256: null, file_count: 0, total_bytes: 0, issues: [{ code: 'MANIFEST_MISSING', path: 'manifest.json', detail: '' }] };
  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { return { ok: false, package_id: null, manifest_sha256: null, file_count: 0, total_bytes: 0, issues: [{ code: 'MANIFEST_INVALID_JSON', path: 'manifest.json', detail: '' }] }; }
  if (manifest.schema !== 'armywan.delivery-manifest.v1' || !Array.isArray(manifest.files)) add('MANIFEST_SCHEMA', 'manifest.json');
  if (manifest.flags && Object.values(manifest.flags).some((v) => v !== false)) add('RELEASE_FLAG_OPEN', 'manifest.json');
  if (manifest.external_distribution !== false) add('EXTERNAL_DISTRIBUTION_NOT_FALSE', 'manifest.json');
  const entries = new Map();
  for (const f of manifest.files ?? []) {
    let rel;
    try { rel = assertCleanRelative(f.path, 'manifest member'); } catch { add('UNSAFE_MANIFEST_PATH', String(f.path ?? '')); continue; }
    if (entries.has(rel)) add('DUPLICATE_MANIFEST_MEMBER', rel);
    entries.set(rel, f);
    if (rel === 'manifest.json') { add('SELF_HASH_ENTRY', rel); continue; }
    if (isForbiddenDeliveryPath(rel)) add('TEMPORARY_OR_JUNK_FILE', rel);
  }
  let actual;
  try { actual = listRelativeFiles(root, { skipManifest: true }); } catch (error) { add('FILE_WALK_FAILED', '.', error.message); actual = []; }
  for (const rel of entries.keys()) if (!actual.includes(rel)) add('MISSING_FILE', rel);
  for (const rel of actual) {
    if (!entries.has(rel)) add('UNREGISTERED_FILE', rel);
    // A file that was not registered in the manifest must still be checked:
    // otherwise deleting an entry would hide a leftover intermediate file from
    // the verifier while the bytes remain in the deliverable directory.
    if (isForbiddenDeliveryPath(rel)) add('TEMPORARY_OR_JUNK_FILE', rel);
  }
  // manifest.json is the root trust anchor and never hashes itself. HTML may
  // link to it as a download, but it is not one of its own hash members.
  const allowed = new Set([...entries.keys(), 'manifest.json']);
  let total = 0;
  for (const rel of actual) {
    let abs; try { abs = safeResolve(root, rel, { mustExist: true }); } catch (error) { add('UNSAFE_FILE', rel, error.message); continue; }
    const f = entries.get(rel); if (!f) continue;
    const st = lstatSync(abs); total += st.size;
    if (st.size !== f.size) add('SIZE_MISMATCH', rel);
    if (sha256File(abs) !== f.sha256) add('HASH_MISMATCH', rel);
    if (mimeForPath(rel) !== f.mime && !(f.mime === 'application/yaml; charset=utf-8' && /\.ya?ml$/i.test(rel))) add('MIME_MISMATCH', rel);
    if (isTextual(f)) {
      const text = readFileSync(abs, 'utf8');
      for (const issue of scanTextualSafety(rel, text)) add(issue.code, rel, `line ${issue.line}`);
      if (/\.html?$/i.test(rel)) {
        try { validateHtmlResources(text, { fromFile: rel, allowedResources: allowed }); } catch (error) { add('HTML_RESOURCE_POLICY_VIOLATION', rel, error.problems?.slice(0, 5).join('; ') ?? error.message); }
      }
    }
  }
  if (manifest.file_count !== actual.length) add('FILE_COUNT_MISMATCH', 'manifest.json');
  if (manifest.total_bytes !== total) add('TOTAL_BYTES_MISMATCH', 'manifest.json');
  const presentRoles = new Set([...entries.values()].map((f) => f.role));
  for (const role of requireRoles) if (!presentRoles.has(role)) add('REQUIRED_ROLE_MISSING', 'manifest.json', role);
  if (entries.has('index.json')) {
    try {
      const index = JSON.parse(readFileSync(safeResolve(root, 'index.json'), 'utf8'));
      if (index.schema !== 'armywan.delivery-index.v1' || index.entry !== 'report.html') add('INDEX_SCHEMA', 'index.json');
      if (!entries.has('report.html')) add('INDEX_ENTRY_MISSING', 'index.json');
    } catch { add('INDEX_INVALID_JSON', 'index.json'); }
  }
  const manifestBytes = readFileSync(manifestPath);
  return {
    ok: issues.length === 0, package_id: manifest.package_id ?? null, generated_at: manifest.generated_at ?? null, manifest_sha256: createHash('sha256').update(manifestBytes).digest('hex'),
    file_count: actual.length, total_bytes: total, issues
  };
}
