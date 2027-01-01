/**
 * ArmyWan-OS v3 / RQ-305 — shot-library loader, manifest builder and upstream
 * reconciler.
 *
 * The library is a source-identical copy of video-shotcraft's `references/shots`
 * (124 cards in 10 categories + ATTRIBUTION.md) plus the upstream guides,
 * Ink Press template, the default promo energy arc and the gallery index that
 * carries style keys, preview samples and live media URLs.
 *
 * Files touched here (read-only):
 *   skills/pipelines/shot-library/shots/<category>/<name>.md
 *   skills/pipelines/shot-library/gallery/api/library.json
 *   skills/pipelines/shot-library/{card-manifest.json, upstream-reconciliation.json}
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CARD_SCHEMA,
  ShotLibraryError,
  UPSTREAM_COMMIT,
  UPSTREAM_REPO,
  parseCard,
  sha256Hex,
} from './card-parser.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const SHOT_LIBRARY_DIR = path.join(REPO_ROOT, 'skills', 'pipelines', 'shot-library');
export const MANIFEST_FILE = 'card-manifest.json';
export const RECONCILIATION_FILE = 'upstream-reconciliation.json';

/**
 * Text hashes in this library are canonical-LF hashes: CRLF from a Windows
 * checkout and LF from a clean clone or CI must describe the same card. The
 * repository's .gitattributes stores text as LF, while the upstream checkout
 * on this machine is CRLF, so hashing raw working-tree bytes made the checked-in
 * manifest pass only on the machine that generated it.
 */
function canonicalText(data) {
  const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
  return Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
}

function canonicalDigest(data) {
  const bytes = canonicalText(data);
  return { sha256: sha256Hex(bytes), bytes: bytes.length };
}

export const CATEGORY_ORDER = Object.freeze([
  'opening',
  'typography',
  'ui-entrance',
  'camera',
  'data',
  'interaction',
  'transition',
  'rhythm',
  'effects',
  'outro',
]);

export const EXPECTED_COUNTS = Object.freeze({
  cards: 124,
  categories: 10,
  styles: 150,
  samples: 150,
  reference_paths: 151,
});

export function defaultUpstreamRoot() {
  if (process.env.ARMYWAN_SHOTCRAFT_UPSTREAM) return process.env.ARMYWAN_SHOTCRAFT_UPSTREAM;
  return path.resolve(REPO_ROOT, '..', '.scratch', 'upstream', 'video-shotcraft');
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function listMarkdown(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.md'))
    .sort();
}

/**
 * Load and parse the whole shot library. Deterministic order: fixed category
 * order, then card name. Throws ShotLibraryError with a stable code when the
 * library is incomplete or a gallery entry cannot be matched to a card.
 */
export function loadLibrary({ root = SHOT_LIBRARY_DIR } = {}) {
  const galleryPath = path.join(root, 'gallery', 'api', 'library.json');
  if (!fs.existsSync(galleryPath)) {
    throw new ShotLibraryError('GALLERY_MISSING', `gallery index not found: ${galleryPath}`);
  }
  const gallery = readJson(galleryPath);
  if (!Array.isArray(gallery.cards)) {
    throw new ShotLibraryError('GALLERY_INVALID', 'gallery library.json has no cards array');
  }
  const galleryByName = new Map();
  for (const g of gallery.cards) {
    if (galleryByName.has(g.name)) {
      throw new ShotLibraryError('GALLERY_DUPLICATE', `duplicate gallery card name: ${g.name}`);
    }
    galleryByName.set(g.name, g);
  }
  const categoriesMeta = gallery.categories ?? {};
  const categories = [];
  const cards = [];
  const seen = new Set();
  const usedGallery = new Set();

  for (const category of CATEGORY_ORDER) {
    const dir = path.join(root, 'shots', category);
    const files = listMarkdown(dir);
    const meta = categoriesMeta[category] ?? {};
    categories.push({
      id: category,
      label: meta.zh ?? category,
      en: meta.en ?? category,
      count: files.length,
    });
    for (const file of files) {
      const abs = path.join(dir, file);
      const raw = fs.readFileSync(abs, 'utf8');
      // Parse and hash the canonical-LF text so Windows and clean clones agree.
      const normalized = raw.replace(/\r\n/g, '\n');
      const name = file.replace(/\.md$/i, '');
      const galleryCard = galleryByName.get(name) ?? null;
      if (!galleryCard) {
        throw new ShotLibraryError('GALLERY_CARD_MISSING', `card ${category}/${name} has no gallery entry (samples unavailable)`, {
          category,
          name,
        });
      }
      usedGallery.add(name);
      const card = parseCard(normalized, { category, fileName: file, galleryCard });
      if (card.name !== name) {
        throw new ShotLibraryError('CARD_NAME_MISMATCH', `card ${category}/${file} frontmatter name "${card.name}" differs from file name`);
      }
      if (seen.has(card.name)) {
        throw new ShotLibraryError('CARD_DUPLICATE', `duplicate card name: ${card.name}`);
      }
      seen.add(card.name);
      const digest = canonicalDigest(raw);
      card.sha256 = digest.sha256;
      card.bytes = digest.bytes;
      card.gallery_updated_at = galleryCard.updatedAt ?? null;
      card.styles = card.styles.map((s, i) => ({
        ...s,
        media_url: s.media_url ?? galleryCard.styles?.[i]?.media?.url ?? null,
      }));
      card.samples = card.styles.map((s) => ({
        style_key: s.key,
        label: s.label,
        media_url: s.media_url,
        media_type: s.media_type,
      }));
      cards.push(card);
    }
  }

  const galleryOnly = [...galleryByName.keys()].filter((n) => !usedGallery.has(n));
  if (galleryOnly.length) {
    throw new ShotLibraryError('GALLERY_EXTRA_CARDS', `gallery lists cards without a Markdown file: ${galleryOnly.join(', ')}`);
  }

  const styleCount = cards.reduce((n, c) => n + c.styles.length, 0);
  const sampleCount = cards.reduce((n, c) => n + c.samples.filter((s) => s.media_url).length, 0);
  const refCount = cards.reduce((n, c) => n + c.reference_implementation.paths.length, 0);

  return {
    schema: 'armywan.shot-library.v1',
    name: 'video-shotcraft',
    root,
    upstream: {
      repo: UPSTREAM_REPO,
      commit: UPSTREAM_COMMIT,
      license: 'Apache-2.0',
      imported_at: '2027-01-01',
    },
    gallery: {
      revision: gallery.revision ?? null,
      generatedAt: gallery.generatedAt ?? null,
      stats: gallery.stats ?? null,
      categories: categoriesMeta,
    },
    counts: {
      cards: cards.length,
      categories: categories.length,
      styles: styleCount,
      samples: sampleCount,
      reference_paths: refCount,
      category_counts: Object.fromEntries(categories.map((c) => [c.id, c.count])),
    },
    categories,
    cards,
  };
}

/** Map<cardName, card> for O(1) selection. */
export function indexLibrary(library) {
  return new Map(library.cards.map((c) => [c.name, c]));
}

export function getCard(library, name) {
  const card = library.cards.find((c) => c.name === name);
  if (!card) {
    throw new ShotLibraryError('CARD_NOT_FOUND', `shot card "${name}" is not in the library`, { name });
  }
  return card;
}

function categoryLabel(library, id) {
  return library.categories.find((c) => c.id === id)?.label ?? id;
}

/**
 * Card manifest: the parsed, selector-facing view of all 124 cards. Kept as a
 * checked-in JSON artifact so the audit trail (energy/curve, reference links,
 * sample refs) survives even without re-parsing Markdown.
 */
export function buildCardManifest(library, { generated_at = '2027-01-01T00:00:00.000Z' } = {}) {
  return {
    schema: 'armywan.shot-card-manifest.v1',
    generated_at,
    source: {
      library: 'skills/pipelines/shot-library',
      upstream_repo: library.upstream.repo,
      upstream_commit: library.upstream.commit,
      upstream_license: library.upstream.license,
      gallery_revision: library.gallery.revision,
    },
    counts: library.counts,
    cards: library.cards.map((c) => ({
      name: c.name,
      category: c.category,
      category_label: categoryLabel(library, c.category),
      file: c.file,
      sha256: c.sha256,
      one_liner: c.one_liner,
      suitable_for: c.suitable_for,
      duration: c.duration,
      energy: c.energy,
      tags: c.tags,
      summary: c.summary,
      use: c.use,
      gallery_source: c.gallery_source,
      source_url: c.source_url,
      styles: c.styles,
      samples: c.samples,
      reference_implementation: c.reference_implementation,
    })),
  };
}

function fileDigest(root, rel) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) {
    throw new ShotLibraryError('UPSTREAM_FILE_MISSING', `expected upstream file not found: ${abs}`, { file: rel });
  }
  return canonicalDigest(fs.readFileSync(abs));
}

const ARTIFACT_FILES = Object.freeze({
  license: 'LICENSE',
  attribution: 'references/shots/ATTRIBUTION.md',
  gallery_index: 'gallery/api/library.json',
});

function localArtifactPath(key) {
  if (key === 'license') return 'LICENSE';
  if (key === 'attribution') return 'shots/ATTRIBUTION.md';
  if (key === 'gallery_index') return 'gallery/api/library.json';
  throw new ShotLibraryError('ARTIFACT_KEY', `unknown artifact key: ${key}`);
}

function sortedUnique(list) {
  return [...new Set(list)].sort();
}

/**
 * Upstream reconciliation baseline. Records the pinned commit, the SHA-256 of
 * every copied card, every referenced demo TSX (as found in the upstream
 * checkout at import time), the upstream artifacts, and per-card comparison
 * fields. `reference_files`/`artifacts` can be passed back in to rebuild the
 * baseline offline and prove it is reproducible.
 */
export function buildReconciliation(
  library,
  { built_at = '2027-01-01T00:00:00.000Z', upstream_root = null, reference_files = null, artifacts = null, root = SHOT_LIBRARY_DIR } = {},
) {
  const refPaths = sortedUnique(library.cards.flatMap((c) => c.reference_implementation.paths));

  let referenceFiles = reference_files;
  let artifactInfo = artifacts;
  if (referenceFiles === null || artifactInfo === null) {
    if (!upstream_root) {
      throw new ShotLibraryError('UPSTREAM_ROOT_REQUIRED', 'need upstream_root (or precomputed reference_files/artifacts) to build reconciliation');
    }
    if (!fs.existsSync(upstream_root)) {
      throw new ShotLibraryError('UPSTREAM_ROOT_MISSING', `upstream shotcraft checkout not found: ${upstream_root}`);
    }
    if (referenceFiles === null) {
      referenceFiles = refPaths.map((rel) => {
        const digest = fileDigest(upstream_root, rel);
        return { path: rel, sha256: digest.sha256, bytes: digest.bytes };
      });
    }
    if (artifactInfo === null) {
      artifactInfo = {};
      for (const [key, upstreamRel] of Object.entries(ARTIFACT_FILES)) {
        const up = fileDigest(upstream_root, upstreamRel);
        const local = fileDigest(root, localArtifactPath(key));
        if (up.sha256 !== local.sha256) {
          throw new ShotLibraryError('ARTIFACT_DRIFT', `${key}: local copy differs from upstream (${upstreamRel})`, {
            key,
            upstream: up.sha256,
            local: local.sha256,
          });
        }
        artifactInfo[key] = { file: localArtifactPath(key), upstream_file: upstreamRel, sha256: up.sha256, bytes: up.bytes };
      }
    }
  }

  const refByPath = new Map(referenceFiles.map((r) => [r.path, r]));
  const missingHashes = refPaths.filter((p) => !refByPath.has(p));
  if (missingHashes.length) {
    throw new ShotLibraryError('REFERENCE_HASHES_MISSING', `no recorded hash for ${missingHashes.length} reference files`, { missing: missingHashes });
  }

  return {
    schema: 'armywan.shot-upstream-reconciliation.v1',
    built_at,
    upstream: {
      repo: library.upstream.repo,
      commit: library.upstream.commit,
      license: library.upstream.license,
      source_path: 'references/shots',
      local_path: 'skills/pipelines/shot-library/shots',
    },
    counts: {
      cards: library.cards.length,
      categories: library.categories.length,
      styles: library.counts.styles,
      sample_refs: library.counts.samples,
      reference_paths: refPaths.length,
      reference_files: referenceFiles.length,
      artifacts: Object.keys(artifactInfo).length,
    },
    artifacts: artifactInfo,
    cards: library.cards.map((c) => ({
      name: c.name,
      category: c.category,
      file: c.file,
      sha256: c.sha256,
      energy_raw: c.energy.raw,
      energy_level: c.energy.level,
      energy_score: c.energy.score,
      duration_seconds: c.duration.seconds,
      style_keys: c.styles.map((s) => s.key),
      sample_media_urls: c.samples.map((s) => s.media_url),
      reference_paths: c.reference_implementation.paths,
    })),
    reference_files: [...referenceFiles].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}

function sameArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Reconcile the local library (and optionally the upstream checkout) against
 * the checked-in reconciliation baseline. Returns a report; never mutates.
 */
export function reconcileLibrary({ library, baseline, root = SHOT_LIBRARY_DIR, upstream_root = null } = {}) {
  if (!library) throw new ShotLibraryError('LIBRARY_REQUIRED', 'reconcileLibrary needs a loaded library');
  if (!baseline) throw new ShotLibraryError('BASELINE_REQUIRED', 'reconcileLibrary needs the checked-in baseline');
  const checks = [];
  const errors = [];
  const check = (id, ok, detail) => {
    checks.push({ id, ok: Boolean(ok), detail });
    if (!ok) errors.push(`${id}: ${detail}`);
  };

  check('schema', baseline.schema === 'armywan.shot-upstream-reconciliation.v1', `baseline schema ${baseline.schema}`);
  check('commit_pinned', baseline.upstream.commit === library.upstream.commit && /^[0-9a-f]{40}$/.test(baseline.upstream.commit), `commit ${baseline.upstream.commit}`);
  check('counts.cards', library.cards.length === baseline.counts.cards && library.counts.cards === EXPECTED_COUNTS.cards, `${library.cards.length} cards (expected ${EXPECTED_COUNTS.cards})`);
  check('counts.categories', library.categories.length === EXPECTED_COUNTS.categories, `${library.categories.length} categories`);
  check('counts.styles', library.counts.styles === baseline.counts.styles && library.counts.styles === EXPECTED_COUNTS.styles, `${library.counts.styles} gallery styles/samples`);
  check('counts.samples', library.counts.samples === EXPECTED_COUNTS.samples, `${library.counts.samples} sample refs with media`);
  check('counts.reference_paths', library.counts.reference_paths === baseline.counts.reference_paths && library.counts.reference_paths === EXPECTED_COUNTS.reference_paths, `${library.counts.reference_paths} reference demo paths`);

  // Every baseline card must be present with identical canonical text, energy, refs and samples.
  const byName = indexLibrary(library);
  let cardMismatch = 0;
  for (const b of baseline.cards) {
    const c = byName.get(b.name);
    if (!c) {
      check(`card.${b.name}`, false, 'missing from library');
      cardMismatch += 1;
      continue;
    }
    const diffs = [];
    if (c.sha256 !== b.sha256) diffs.push('sha256');
    if (c.category !== b.category) diffs.push('category');
    if (c.file !== b.file) diffs.push('file');
    if (c.energy.raw !== b.energy_raw) diffs.push('energy_raw');
    if (c.energy.level !== b.energy_level) diffs.push('energy_level');
    if (c.energy.score !== b.energy_score) diffs.push('energy_score');
    if (!sameArray(c.styles.map((s) => s.key), b.style_keys)) diffs.push('style_keys');
    if (!sameArray(c.samples.map((s) => s.media_url), b.sample_media_urls)) diffs.push('sample_media_urls');
    if (!sameArray(c.reference_implementation.paths, b.reference_paths)) diffs.push('reference_paths');
    if (diffs.length) {
      cardMismatch += 1;
      errors.push(`card.${b.name}: ${diffs.join(',')} differs from baseline`);
    }
  }
  check('cards.match_baseline', cardMismatch === 0, `${baseline.cards.length - cardMismatch}/${baseline.cards.length} cards match baseline name/energy/refs/samples/sha256`);
  check('cards.no_extras', library.cards.length === baseline.cards.length, `${library.cards.length} cards vs ${baseline.cards.length} baseline`);

  // Reference implementations: all listed, all have pinned URLs.
  const missingRefs = [];
  const badLinks = [];
  for (const c of library.cards) {
    for (const link of c.reference_implementation.links) {
      if (!link.url.startsWith(`${library.upstream.repo}/blob/${library.upstream.commit}/`)) badLinks.push(`${c.name}:${link.url}`);
    }
    for (const p of c.reference_implementation.paths) {
      if (!p.startsWith('demos/') || !p.endsWith('.tsx')) missingRefs.push(`${c.name}:${p}`);
    }
  }
  check('cards.reference_links_pinned', badLinks.length === 0, badLinks.length ? badLinks.slice(0, 5).join('; ') : 'all reference links pinned to commit');
  check('cards.reference_paths_wellformed', missingRefs.length === 0, missingRefs.length ? missingRefs.slice(0, 5).join('; ') : 'all reference paths are demos/*.tsx');

  // Every card needs at least one sample ref; every energy value must normalise.
  const noSamples = library.cards.filter((c) => c.samples.length === 0 || c.samples.some((s) => !s.media_url));
  check('cards.sample_refs_present', noSamples.length === 0, noSamples.length ? noSamples.map((c) => c.name).join(', ') : 'every card carries gallery sample media URLs');
  const unparsedEnergy = library.cards.filter((c) => !c.energy.level);
  check('cards.energy_normalised', unparsedEnergy.length === 0, unparsedEnergy.length ? unparsedEnergy.map((c) => `${c.name}=${c.energy.raw}`).join('; ') : 'all energy raw values parsed to a level or curve');
  const missingSections = library.cards.filter((c) => !c.sections['参考实现'] || !c.sections['意图']);
  check('cards.required_sections', missingSections.length === 0, missingSections.length ? missingSections.map((c) => c.name).join(', ') : 'all cards have ## 意图 and ## 参考实现');

  // Categories on disk match the ten upstream categories.
  const onDisk = fs
    .readdirSync(path.join(root, 'shots'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  check('categories.on_disk', sameArray(onDisk, [...CATEGORY_ORDER].sort()), `shot dirs: ${onDisk.join(', ')}`);
  const attribution = path.join(root, 'shots', 'ATTRIBUTION.md');
  check('attribution.present', fs.existsSync(attribution), 'shots/ATTRIBUTION.md copied');

  // Upstream byte-level reconciliation (optional: needs the checkout on disk).
  let upstreamChecked = false;
  if (upstream_root) {
    if (!fs.existsSync(upstream_root)) {
      check('upstream.root', false, `upstream checkout not found at ${upstream_root}`);
    } else {
      upstreamChecked = true;
      let refOk = 0;
      for (const rf of baseline.reference_files) {
        const abs = path.join(upstream_root, rf.path);
        if (!fs.existsSync(abs)) {
          errors.push(`upstream.reference.${rf.path}: missing in upstream checkout`);
          continue;
        }
        const digest = fileDigest(upstream_root, rf.path);
        if (digest.sha256 !== rf.sha256 || digest.bytes !== rf.bytes) {
          errors.push(`upstream.reference.${rf.path}: hash differs from recorded upstream copy`);
        } else refOk += 1;
      }
      check('upstream.reference_files', refOk === baseline.reference_files.length, `${refOk}/${baseline.reference_files.length} referenced demo TSX files match upstream hashes`);

      let cardOk = 0;
      for (const b of baseline.cards) {
        const upRel = `references/shots/${b.category}/${b.name}.md`;
        const abs = path.join(upstream_root, upRel);
        if (!fs.existsSync(abs)) {
          errors.push(`upstream.card.${b.name}: missing upstream source ${upRel}`);
          continue;
        }
        if (canonicalDigest(fs.readFileSync(abs)).sha256 !== b.sha256) {
          errors.push(`upstream.card.${b.name}: upstream md differs from local copy`);
        } else cardOk += 1;
      }
      check('upstream.cards', cardOk === baseline.cards.length, `${cardOk}/${baseline.cards.length} card Markdown files canonical-LF identical to upstream`);

      let artOk = 0;
      for (const [key, info] of Object.entries(baseline.artifacts)) {
        const digest = fileDigest(upstream_root, info.upstream_file);
        if (digest.sha256 !== info.sha256) errors.push(`upstream.artifact.${key}: hash differs`);
        else artOk += 1;
      }
      check('upstream.artifacts', artOk === Object.keys(baseline.artifacts).length, `${artOk}/${Object.keys(baseline.artifacts).length} upstream artifacts match (LICENSE, ATTRIBUTION, gallery index)`);
    }
  }

  return {
    ok: errors.length === 0,
    checked: { cards: library.cards.length, reference_files: baseline.reference_files.length, upstream: upstreamChecked },
    checks,
    errors,
  };
}
