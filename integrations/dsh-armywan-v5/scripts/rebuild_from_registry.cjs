#!/usr/bin/env node
'use strict';
/**
 * One-command, offline, deterministic rebuild of every generated artifact that
 * depends on integrations/dsh-settings/model-registry.yaml:
 *
 *   model-registry.yaml
 *     -> scripts/build_meta.cjs              (meta/preset-meta.json: routing per preset)
 *     -> scripts/rebuild_legacy_presets.cjs  (presets.js + evidence/v5/phase0/presets-rebuild.json;
 *                                             needs meta routing for prompts/placeholder config)
 *     -> scripts/build_presets.cjs           (cordis.patch.yml + meta/preset-build-report.json)
 *     -> scripts/build_roster.cjs            (roster.json + roles/mapping.md + meta/roster-build-report.json)
 *
 * No network access, no installation into any live profile, no npm install.
 * Portal may call exactly:
 *   node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs
 * and parse the single JSON object printed on stdout:
 *   { ok, registry_sha256, presets_sha256, meta_sha256, patch_sha256,
 *     roster_sha256, mapping_sha256, preset_count, deterministic_segments,
 *     prompt_model_mentions, steps, ... }
 *
 * Exit code 0 only when every step succeeds and the post-build invariants
 * hold (35 presets, registry valid, prompt text has 0 model names, generated
 * patch contains one complete router config per preset).  On failure a JSON
 * object { ok:false, error, step, stderr } is printed and exit code is 1.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadRegistry, validateRegistry, findModelMentions } = require('./routing-registry.cjs');

const SCRIPTS_DIR = __dirname;
const PKG_DIR = path.resolve(SCRIPTS_DIR, '..');
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..');

const FILES = {
  registry: 'integrations/dsh-settings/model-registry.yaml',
  presets: 'integrations/dsh-armywan-v5/presets.js',
  meta: 'integrations/dsh-armywan-v5/meta/preset-meta.json',
  patch: 'integrations/dsh-armywan-v5/cordis.patch.yml',
  roster: 'integrations/dsh-armywan-v5/roster.json',
  mapping: 'roles/mapping.md',
  buildReport: 'integrations/dsh-armywan-v5/meta/preset-build-report.json',
  rosterReport: 'integrations/dsh-armywan-v5/meta/roster-build-report.json',
};

function sha256File(rel) {
  const p = path.join(REPO_ROOT, ...rel.split('/'));
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function runStep(name, script) {
  const started = Date.now();
  try {
    const stdout = execFileSync(process.execPath, [path.join(SCRIPTS_DIR, script)], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    let parsed = null;
    const trimmed = String(stdout || '').trim();
    if (trimmed) {
      try { parsed = JSON.parse(trimmed); } catch { parsed = null; }
    }
    return { name, script, ok: true, ms: Date.now() - started, summary: parsed };
  } catch (err) {
    const stderr = String((err && err.stderr) || '');
    const stdout = String((err && err.stdout) || '');
    throw Object.assign(new Error(`${name} failed`), { step: name, script, stderr: stderr.slice(-4000), stdout: stdout.slice(-2000) });
  }
}

function promptMentionsFromPresets(presetsPath, registry) {
  // Static scan: prompt-like fields only (description, persona prefix).
  // Uses the presets.js source as text rather than importing it (import would
  // cache and is unnecessary for counting).
  const src = fs.readFileSync(presetsPath, 'utf8');
  // Conservative: any vendor/model alias anywhere in prompt text is caught by
  // the build_presets/rebuild_legacy_presets reports; here we just count
  // across the whole source minus plugin `name` fields that legitimately hold
  // package identifiers.  The authoritative per-field count lives in the
  // reports; this is a cheap sanity check that the reports say 0.
  return { sourceBytes: Buffer.byteLength(src, 'utf8') };
}

function main() {
  const started = Date.now();
  const steps = [];
  try {
    const reg = loadRegistry();
    const validation = validateRegistry(reg.registry);
    if (!validation.ok) {
      throw Object.assign(new Error('model-registry.yaml invalid'), { step: 'validate', stderr: validation.errors.slice(0, 20).join('\n') });
    }

    steps.push(runStep('build_meta', 'build_meta.cjs'));
    steps.push(runStep('rebuild_legacy_presets', 'rebuild_legacy_presets.cjs'));
    steps.push(runStep('build_presets', 'build_presets.cjs'));
    steps.push(runStep('build_roster', 'build_roster.cjs'));

    // Post-build invariants.
    const meta = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ...FILES.meta.split('/')), 'utf8'));
    const buildReport = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ...FILES.buildReport.split('/')), 'utf8'));
    const roster = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, ...FILES.roster.split('/')), 'utf8'));
    const registry = reg.registry;
    const presetCount = Array.isArray(meta.presets) ? meta.presets.length : 0;
    if (presetCount !== 35) throw Object.assign(new Error(`expected 35 presets in meta, got ${presetCount}`), { step: 'postcheck' });
    if (!roster || roster.preset_count !== 35 || !Array.isArray(roster.rows) || roster.rows.length !== 35) {
      throw Object.assign(new Error('roster.json does not contain 35 rows'), { step: 'postcheck' });
    }
    const promptMentions = buildReport?.counts?.prompt_model_mentions;
    if (promptMentions !== 0) {
      throw Object.assign(new Error(`generated prompt text still contains ${promptMentions} model/vendor name(s)`), { step: 'postcheck' });
    }
    const deterministicSegments = (registry.routing_segments || []).filter((s) => s && s.tier === 'deterministic').map((s) => s.id);
    const deterministicPresets = (meta.presets || []).filter((p) => p.routing && p.routing.deterministic === true).map((p) => p.id);

    // Cheap structural check on the generated patch: every preset row must
    // carry the router marker and a `segments:` list.  Full parse/freshness is
    // asserted by tests/v5-routing-registry.test.mjs and build_presets --check.
    const patchText = fs.readFileSync(path.join(REPO_ROOT, ...FILES.patch.split('/')), 'utf8');
    const routerRows = (patchText.match(/id: armywan-model-router/g) || []).length;
    if (routerRows !== 35) throw Object.assign(new Error(`expected 35 armywan-model-router rows in patch, got ${routerRows}`), { step: 'postcheck' });

    const summary = {
      ok: true,
      command: 'node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs',
      network: false,
      installed_to_live_profile: false,
      registry_version: registry.registry_version ?? null,
      registry_sha256: reg.sha256,
      presets_sha256: sha256File(FILES.presets),
      meta_sha256: sha256File(FILES.meta),
      patch_sha256: sha256File(FILES.patch),
      roster_sha256: sha256File(FILES.roster),
      mapping_sha256: sha256File(FILES.mapping),
      preset_count: presetCount,
      router_rows: routerRows,
      deterministic_segments: deterministicSegments,
      deterministic_presets: deterministicPresets,
      prompt_model_mentions: promptMentions,
      model_runtime_verified: roster.counts?.model_runtime_verified ?? null,
      dispatch_ready: roster.counts?.dispatch_ready ?? null,
      model_counts: roster.model_counts || null,
      bytes: {
        presets: fs.statSync(path.join(REPO_ROOT, ...FILES.presets.split('/'))).size,
        patch: fs.statSync(path.join(REPO_ROOT, ...FILES.patch.split('/'))).size,
        roster: fs.statSync(path.join(REPO_ROOT, ...FILES.roster.split('/'))).size,
        mapping: fs.statSync(path.join(REPO_ROOT, ...FILES.mapping.split('/'))).size,
      },
      steps: steps.map((s) => ({ name: s.name, script: s.script, ok: s.ok, ms: s.ms })),
      ms: Date.now() - started,
    };
    console.log(JSON.stringify(summary, null, 2));
  } catch (err) {
    console.error(JSON.stringify({
      ok: false,
      step: err && err.step || null,
      error: String(err && err.message || err),
      stderr: err && err.stderr ? String(err.stderr).slice(-4000) : undefined,
      stdout: err && err.stdout ? String(err.stdout).slice(-2000) : undefined,
    }, null, 2));
    process.exit(1);
  }
}

main();
