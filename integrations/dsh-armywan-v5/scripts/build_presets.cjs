#!/usr/bin/env node
'use strict';
/**
 * ArmyWan v5 Phase 0 preset bundle builder.
 *
 *   presets.js  +  meta/preset-meta.json
 *        ->  cordis.patch.yml   (DSH bundle patch, generated - never hand edit)
 *        ->  meta/preset-build-report.json
 *
 * The source of truth for *content* is presets.js (rebuilt from git e6cb164 by
 * scripts/rebuild_legacy_presets.cjs).  This script only adds the Phase 0
 * wiring that the legacy file could not know about:
 *
 *   1. drops the three @local/dsh-digital-corps rows (old dispatch/review/pxf
 *      tools were never rebuilt - see docs/v5/phase0.md "Known gaps");
 *   2. points the `@deepseek-ai/dsh-skill-filesystem` row at the real,
 *      mountable repo skill directories for that post and disables the
 *      default skill roots (so the mounted set is exactly what roster.json
 *      and roles/mapping.md list);
 *   3. appends one `armywan-model-router` row per preset, holding the §5.2
 *      { provider, model } binding;
 *   4. wraps the preset plugins in the same isolated `scope` group and emits
 *      the same `preset-<id>` row ids as the legacy profile patch.
 *
 * Deterministic: no timestamps, byte-identical output for identical inputs.
 * Run:  node integrations/dsh-armywan-v5/scripts/build_presets.cjs
 * Check: node integrations/dsh-armywan-v5/scripts/build_presets.cjs --check
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { stringifyPatch, parsePatch } = require('./js-yaml-tag.cjs');
const { loadRegistry, validateRegistry, buildRouterPluginConfig, findModelMentions } = require('./routing-registry.cjs');

function promptModelMentions(legacy, registry) {
  const perPreset = {};
  let total = 0;
  for (const preset of legacy) {
    const texts = [];
    const cfg = preset && preset.config;
    if (cfg && typeof cfg.description === 'string') texts.push(cfg.description);
    for (const row of (cfg && cfg.plugins) || []) {
      if (row && row.config && typeof row.config.prefix === 'string') texts.push(row.config.prefix);
    }
    let n = 0;
    for (const t of texts) n += findModelMentions(t, registry).reduce((a, x) => a + x.count, 0);
    perPreset[cfg.id] = n;
    total += n;
  }
  return { total, perPreset };
}

const PKG_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..');
const PATCH_PATH = path.join(PKG_DIR, 'cordis.patch.yml');
const META_PATH = path.join(PKG_DIR, 'meta', 'preset-meta.json');
const PRESETS_PATH = path.join(PKG_DIR, 'presets.js');
const REPORT_PATH = path.join(PKG_DIR, 'meta', 'preset-build-report.json');
const ROUTER_PATH = path.join(PKG_DIR, 'model-router.js');
const ROUTER_FILE_URL = pathToFileURL(ROUTER_PATH).href;

const HEADER = [
  '# GENERATED FILE - DO NOT EDIT BY HAND.',
  '# Source: integrations/dsh-armywan-v5/presets.js (rebuilt from ArmyWan git e6cb164)',
  '# Builder: node integrations/dsh-armywan-v5/scripts/build_presets.cjs',
  '# Regenerate after any presets.js/meta change; tests assert this file is byte-fresh.',
];

/** Map a repo-relative skill dir from preset-meta.json to a mountable absolute dir. */
function mountDirFor(skill) {
  if (skill === 'skills/pipelines/director') {
    // The repo's director pipeline *.md files are stage documents without
    // SKILL.md frontmatter; dsh-skill-filesystem only discovers directories
    // with SKILL.md.  The bundle therefore carries a small bridge skill whose
    // SKILL.md points at the seven real stage files.
    return path.join(PKG_DIR, 'skills', 'director-pipeline');
  }
  return path.join(REPO_ROOT, ...skill.split('/'));
}

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// The router row needs an absolute file URL (see docs/v5/phase0.md §3), and
// skill mounts are absolute dirs.  Those two facts make a *byte-fresh* check
// depend on where the repo lives.  A clean clone is a relocation by
// definition, so --check normalises the current repo root and the root
// recorded in the committed report before deciding whether anything other
// than the install location changed.  A real relocation prints
// `fresh-after-relocation` and still tells you to rebuild before installing.
function originRepoRoot() {
  try {
    const old = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf8'));
    const target = toPosix(old?.bundle?.plugin_manager_install_target || '');
    if (target.endsWith('/integrations/dsh-armywan-v5')) {
      return target.slice(0, -'/integrations/dsh-armywan-v5'.length);
    }
  } catch { /* first build: no report yet */ }
  return toPosix(REPO_ROOT);
}

function normalizeRelocation(text) {
  const roots = [...new Set([toPosix(REPO_ROOT), originRepoRoot()])]
    .sort((a, b) => b.length - a.length);
  let out = text;
  for (const root of roots) out = out.split(root).join('<REPO>');
  return out;
}

async function main() {
  const checkOnly = process.argv.includes('--check');
  const meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
  const { registry, sha256: registrySha256 } = loadRegistry();
  const registryValidation = validateRegistry(registry);
  if (!registryValidation.ok) throw new Error('model-registry.yaml is invalid: ' + registryValidation.errors.slice(0, 10).join(' | '));
  const legacyMod = await import(pathToFileURL(PRESETS_PATH).href + '?build=' + Date.now());
  const legacy = legacyMod.ARMYWAN_PRESETS;
  if (!Array.isArray(legacy) || legacy.length !== 35) throw new Error('presets.js must export 35 ARMYWAN_PRESETS');
  if (!meta || !Array.isArray(meta.presets) || meta.presets.length !== 35) throw new Error('preset-meta.json must have 35 presets');
  const metaById = new Map(meta.presets.map((p) => [p.id, p]));
  if (metaById.size !== 35) throw new Error('duplicate ids in preset-meta.json');

  const usedMeta = new Set();
  const removedLocalRows = [];
  const mountReport = [];
  const routerRows = [];
  const rows = [];

  for (const preset of legacy) {
    const cfg = preset && preset.config;
    if (!cfg || !Array.isArray(cfg.plugins)) throw new Error('legacy preset missing config.plugins: ' + (preset && preset.id));
    const m = metaById.get(cfg.id);
    if (!m) throw new Error('preset not present in meta: ' + cfg.id);
    usedMeta.add(cfg.id);
    const deterministic = m.routing && m.routing.deterministic === true;
    if (deterministic) {
      if (m.model && (m.model.provider != null || m.model.model != null)) {
        throw new Error('deterministic preset has a model binding: ' + cfg.id);
      }
    } else if (!m.model || !m.model.provider || !m.model.model) {
      throw new Error('meta missing model binding: ' + cfg.id);
    }
    if (!m.routing || !m.routing.segment || !m.routing.tier) throw new Error('meta missing routing config: ' + cfg.id);
    const expectedRouterConfig = buildRouterPluginConfig(m);

    // Exact, auditable mount set: only the dirs listed by preset-meta.json.
    const mountDirs = Array.from(new Set((m.skills || []).map((s) => toPosix(mountDirFor(s)))));
    for (const d of mountDirs) {
      if (!fs.existsSync(path.join(d, 'SKILL.md'))) {
        throw new Error(`mounted skill dir has no SKILL.md: ${d} (preset ${cfg.id})`);
      }
    }
    const plugins = [];
    let skillFsRows = 0;
    let routerSlot = -1;
    for (const row of cfg.plugins) {
      if (row && typeof row.name === 'string' && row.name.startsWith('@local/')) {
        removedLocalRows.push({ preset: cfg.id, id: row.id || null, name: row.name });
        continue;
      }
      if (row && (row.id === 'armywan-model-router' || row.name === 'armywan:model-router')) {
        // presets.js keeps a dependency-free placeholder so the raw source
        // still carries one router row per preset; the bundle replaces its
        // `name` with the resolved file URL and fills the §5.2 binding.
        if (routerSlot >= 0) throw new Error('duplicate armywan-model-router placeholder in ' + cfg.id);
        if (!row.config || JSON.stringify(row.config) !== JSON.stringify(expectedRouterConfig)) {
          throw new Error(`presets.js router placeholder config does not match preset-meta.json for ${cfg.id}`);
        }
        routerSlot = plugins.length;
        plugins.push(null);
        continue;
      }
      if (row && row.name === '@deepseek-ai/dsh-skill-filesystem' && row.config && row.config.providerName === undefined) {
        skillFsRows += 1;
        plugins.push({
          ...row,
          config: { ...row.config, customSkillDirs: mountDirs, includeDefaultRoots: false },
        });
        mountReport.push({ id: cfg.id, dirs: mountDirs });
        continue;
      }
      plugins.push(row);
    }
    // Every preset that mounts repo skills must have exactly one custom
    // skill-filesystem row; presets with no skills keep their legacy row (now
    // with empty customSkillDirs) or have none (digital-worker).
    if (mountDirs.length && skillFsRows !== 1) throw new Error(`expected 1 skill-filesystem row for ${cfg.id}, got ${skillFsRows}`);
    if (skillFsRows > 1) throw new Error(`expected at most 1 custom skill-filesystem row for ${cfg.id}, got ${skillFsRows}`);
    if (mountDirs.length === 0 && !mountReport.some((x) => x.id === cfg.id)) mountReport.push({ id: cfg.id, dirs: [] });
    if (routerSlot < 0) throw new Error('presets.js has no armywan-model-router placeholder for ' + cfg.id);

    const routerRow = {
      id: 'armywan-model-router',
      name: ROUTER_FILE_URL,
      config: expectedRouterConfig,
    };
    if (routerSlot >= 0) {
      plugins[routerSlot] = routerRow;
    } else {
      if (plugins.some((p) => p && p.id === routerRow.id)) throw new Error('router row id collision in ' + cfg.id);
      plugins.push(routerRow);
    }
    routerRows.push({
      id: cfg.id,
      segment: m.routing.segment,
      tier: m.routing.tier,
      provider: m.model.provider ?? null,
      model: m.model.model ?? null,
      deterministic: m.routing.deterministic === true,
      primary: m.routing.primary ?? null,
      fallback: m.routing.fallback || [],
      escalate_on: m.routing.escalate_on || [],
      escalate_to: m.routing.escalate_to ?? null,
      max_escalations: m.routing.max_escalations ?? 0,
      dispatchable: m.routing.dispatchable === true,
    });

    // Preserve every legacy config key and its order; only plugins is wrapped.
    const config = {};
    for (const key of Object.keys(cfg)) {
      if (key === 'plugins') {
        config.plugins = [{
          id: 'scope',
          name: 'cordis:group',
          group: true,
          isolate: {},
          config: plugins,
        }];
      } else {
        config[key] = cfg[key];
      }
    }
    rows.push({ id: 'preset-' + cfg.id, name: '@deepseek-ai/dsh-agent-preset', config });
  }
  if (usedMeta.size !== 35) throw new Error('not every meta preset matched a legacy preset: ' + [...metaById.keys()].filter((k) => !usedMeta.has(k)).join(', '));

  // Sanity: serial count, unique row ids.
  const ids = rows.map((r) => r.id);
  if (new Set(ids).size !== 35) throw new Error('duplicate preset row ids');

  const patchText = stringifyPatch([{ insert: rows }], HEADER);

  // Build -> parse round trip must be byte-exact data.
  const parsed = parsePatch(patchText);
  if (!parsed || !Array.isArray(parsed) || parsed.length !== 1 || !Array.isArray(parsed[0].insert)) {
    throw new Error('generated patch does not parse to one insert list');
  }
  if (JSON.stringify(parsed[0].insert) !== JSON.stringify(rows)) {
    throw new Error('YAML round trip mismatch: generated patch does not reproduce the built rows');
  }

  const report = {
    schema: 'armywan.preset-build-report.v1',
    generator: 'integrations/dsh-armywan-v5/scripts/build_presets.cjs',
    deterministic: true,
    source: {
      presets: 'integrations/dsh-armywan-v5/presets.js',
      presets_sha256: sha256(fs.readFileSync(PRESETS_PATH)),
      meta: 'integrations/dsh-armywan-v5/meta/preset-meta.json',
      routing_registry: 'integrations/dsh-settings/model-registry.yaml',
      routing_registry_sha256: registrySha256,
      legacy_commit: 'e6cb164',
      legacy_path: 'corps-archive/plugins/dsh-digital-corps/presets.js',
    },
    bundle: {
      package_name: '@armywan/dsh-armywan-v5',
      patch: 'integrations/dsh-armywan-v5/cordis.patch.yml',
      patch_sha256: sha256(Buffer.from(patchText, 'utf8')),
      patch_bytes: Buffer.byteLength(patchText, 'utf8'),
      plugin_manager_install_target: toPosix(PKG_DIR),
    },
    counts: {
      presets: rows.length,
      patch_rows: rows.length,
      wrapper_groups: rows.length,
      model_router_rows: routerRows.length,
      provider: meta.provider ?? null,
      removed_local_plugin_rows: removedLocalRows.length,
      presets_with_custom_skill_dirs: mountReport.filter((x) => x.dirs.length > 0).length,
      custom_skill_mount_dirs: mountReport.reduce((n, x) => n + x.dirs.length, 0),
      skills_mounted: [...new Set(mountReport.flatMap((x) => x.dirs))].length,
      deterministic_presets: [...metaById.values()].filter((p) => p.routing && p.routing.deterministic === true).length,
      prompt_model_mentions: promptModelMentions(legacy, registry).total,
    },
    model_router: {
      module: 'integrations/dsh-armywan-v5/model-router.js',
      file_url: ROUTER_FILE_URL,
      event: 'agent/created',
      call: 'agent.model.select({ provider, model })',
      note: 'Per-preset scoped row; config is rendered from model-registry.yaml (segment, tier, primary, fallback, escalation, segments). See docs/v5/phase0.md §3 for why the name is an absolute file URL.',
    },
    prompt_hygiene: {
      fields_checked: ['config.description', 'config.plugins[].config.prefix'],
      model_mentions: promptModelMentions(legacy, registry).total,
      per_preset: promptModelMentions(legacy, registry).perPreset,
      note: 'Concrete model/vendor names must appear only in config fields (armywan-model-router rows, meta, roster), never in prompt text.',
    },
    removed_local_plugins: removedLocalRows,
    mounted_skills_by_preset: mountReport.filter((x) => x.dirs.length > 0),
    model_bindings: routerRows,
  };

  if (checkOnly) {
    const current = fs.existsSync(PATCH_PATH) ? fs.readFileSync(PATCH_PATH, 'utf8') : null;
    if (current !== patchText) {
      if (current !== null && normalizeRelocation(current) === normalizeRelocation(patchText)) {
        console.log(JSON.stringify({
          ok: true,
          check: 'fresh-after-relocation',
          note: 'content is fresh; absolute repo paths differ from the checkout that generated it - rebuild before installing from this path',
          recorded_repo_root: originRepoRoot(),
          current_repo_root: toPosix(REPO_ROOT),
          patch_sha256: report.bundle.patch_sha256,
          presets: rows.length,
        }));
        return;
      }
      console.error('cordis.patch.yml is STALE - run: node integrations/dsh-armywan-v5/scripts/build_presets.cjs');
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, check: 'fresh', patch_sha256: report.bundle.patch_sha256, presets: rows.length }));
    return;
  }

  fs.writeFileSync(PATCH_PATH, patchText, 'utf8');
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    ok: true,
    wrote: ['integrations/dsh-armywan-v5/cordis.patch.yml', 'integrations/dsh-armywan-v5/meta/preset-build-report.json'],
    patch_sha256: report.bundle.patch_sha256,
    patch_bytes: report.bundle.patch_bytes,
    presets: rows.length,
    model_router_rows: routerRows.length,
    removed_local_plugin_rows: removedLocalRows.length,
    custom_skill_mount_dirs: report.counts.custom_skill_mount_dirs,
  }, null, 2));
}

main().catch((err) => {
  console.error('build_presets failed:', err && err.stack || err);
  process.exit(1);
});
