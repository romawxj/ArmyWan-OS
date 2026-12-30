import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import YAML from 'yaml';

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const REGISTRY_REL = 'migrations/legacy-path-map.yaml';
const SCHEMA_REL = 'schemas/legacy-path-map.schema.json';
const STATUSES = ['mapped', 'migrated', 'deprecated', 'blocked'];
const NEW_CODE_ROOTS = new Set(['apps', 'packages', 'scripts']);
const LEGACY_FAMILIES = ['core', 'governance', 'tools', 'install', 'organization', 'compatibility', 'workflows'];
const TEMP_BASENAME = /(?:^_\S|\.normalized\.(?:jpe?g|png|webp|mp4|mov)$|\.(?:tmp|part|bak|partial|swp|render)$)/i;
const LEGACY_IMPORT = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g;

export class LegacyPathError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'LegacyPathError';
    this.code = code;
    this.details = details;
  }
}

const slash = (p) => p.replaceAll('\\', '/');

function cleanRel(rel, label = 'path') {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.startsWith('/') || /^[A-Za-z]:/.test(rel) || rel.includes('\\')) {
    throw new LegacyPathError('LEGACY_PATH_INVALID', `${label} must be a clean repo-relative POSIX path: ${rel}`, { path: rel });
  }
  const normalized = path.posix.normalize(rel);
  if (normalized !== rel || normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) {
    throw new LegacyPathError('LEGACY_PATH_INVALID', `${label} escapes or is not normalized: ${rel}`, { path: rel });
  }
  return rel;
}

export function loadLegacyRegistry(root = REPO_ROOT) {
  const reg = YAML.parse(fs.readFileSync(path.join(root, REGISTRY_REL), 'utf8'));
  return { registry: reg, schema: JSON.parse(fs.readFileSync(path.join(root, SCHEMA_REL), 'utf8')) };
}

export function validateLegacyRegistry(root = REPO_ROOT) {
  const { registry, schema } = loadLegacyRegistry(root);
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  if (!validate(registry)) {
    throw new LegacyPathError('LEGACY_REGISTRY_SCHEMA_INVALID', `Legacy path registry failed JSON Schema validation`, { errors: validate.errors });
  }
  const seen = new Set();
  for (const [index, entry] of registry.entries.entries()) {
    const where = `entries[${index}]`;
    cleanRel(cleanRel(entry.old_path, `${where}.old_path`));
    if (seen.has(entry.old_path)) throw new LegacyPathError('LEGACY_PATH_DUPLICATE', `Duplicate old_path ${entry.old_path}`, { where });
    seen.add(entry.old_path);
    if (!fs.existsSync(path.join(root, entry.old_path))) {
      throw new LegacyPathError('LEGACY_PATH_MISSING', `Legacy path does not exist: ${entry.old_path}`, { where });
    }
    if (entry.new_path !== null) {
      cleanRel(entry.new_path, `${where}.new_path`);
      if (!fs.existsSync(path.join(root, entry.new_path))) {
        throw new LegacyPathError('LEGACY_TARGET_MISSING', `Replacement path does not exist: ${entry.new_path}`, { where });
      }
    }
    if (['mapped', 'migrated'].includes(entry.status) && !entry.new_path) {
      throw new LegacyPathError('LEGACY_TARGET_REQUIRED', `${entry.status} entry needs a new_path`, { where });
    }
    if (entry.status === 'deprecated' && !entry.removal_commit) {
      throw new LegacyPathError('LEGACY_REMOVAL_COMMIT_REQUIRED', `Deprecated entry needs removal_commit`, { where });
    }
  }
  return {
    ok: true,
    entries: registry.entries.length,
    by_status: Object.fromEntries(STATUSES.map((s) => [s, registry.entries.filter((e) => e.status === s).length]))
  };
}

function walk(root) {
  const out = [];
  const visit = (dir, rel = '') => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', 'var', 'backups'].includes(item.name)) continue;
      const childRel = slash(rel ? path.posix.join(rel, item.name) : item.name);
      const abs = path.join(dir, item.name);
      if (item.isDirectory()) visit(abs, childRel);
      else if (item.isFile()) out.push(childRel);
    }
  };
  visit(root);
  return out;
}

export function listResidualCandidates(root = REPO_ROOT) {
  if (fs.existsSync(path.join(root, '.git'))) {
    const r = spawnSync('git', ['-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) return r.stdout.split('\0').filter(Boolean).map(slash);
  }
  return walk(root);
}

/**
 * Static merge gate for new code and deliverable residue. It never deletes or
 * rewrites legacy files; removal stays an explicit reviewed migration step.
 */
export function scanLegacyResidue({ root = REPO_ROOT, files = null } = {}) {
  const candidates = files ?? listResidualCandidates(root);
  const violations = [];
  let sourceFilesScanned = 0;
  for (const rel of candidates.map(slash)) {
    const parts = rel.split('/');
    const first = parts[0];
    const base = parts[parts.length - 1];
    if (NEW_CODE_ROOTS.has(first) || first === 'deliverables') {
      if (TEMP_BASENAME.test(base)) violations.push({ code: 'TEMP_RESIDUE', path: rel, message: 'Temporary or intermediate delivery/source artifact must not remain or be merged.' });
    }
    if (!NEW_CODE_ROOTS.has(first) || !/\.(?:mjs|cjs|js|ts)$/.test(base)) continue;
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    sourceFilesScanned += 1;
    const text = fs.readFileSync(abs, 'utf8');
    for (const match of text.matchAll(LEGACY_IMPORT)) {
      const spec = match[1];
      const normalized = path.posix.normalize(spec);
      const family = normalized.split('/').find((piece) => LEGACY_FAMILIES.includes(piece));
      // Only relative imports that climb out of the new packages/apps/scripts tree are legacy couplings.
      if (spec.startsWith('.') && spec.includes('..') && family) {
        violations.push({ code: 'LEGACY_IMPORT', path: rel, specifier: spec, family, message: 'New code must import the new module, not a legacy path family.' });
      }
    }
  }
  return { ok: violations.length === 0, candidates: candidates.length, source_files_scanned: sourceFilesScanned, violations };
}

export function runLegacyMergeGate({ root = REPO_ROOT, files = null } = {}) {
  const registry = validateLegacyRegistry(root);
  const residue = scanLegacyResidue({ root, files });
  if (!residue.ok) {
    throw new LegacyPathError('LEGACY_RESIDUE_FOUND', `Legacy/residue merge gate found ${residue.violations.length} violation(s)`, { violations: residue.violations });
  }
  return { ok: true, registry, residue };
}
