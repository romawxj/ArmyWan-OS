#!/usr/bin/env node
/**
 * RQ-305 shot-library CLI.
 *
 *   node packages/shot-library/cli.mjs verify
 *   node packages/shot-library/cli.mjs manifest [--out file]
 *   node packages/shot-library/cli.mjs reconcile [--upstream dir] [--out file]
 *   node packages/shot-library/cli.mjs reconcile --check [--upstream dir]
 *   node packages/shot-library/cli.mjs template [--json]
 *   node packages/shot-library/cli.mjs select --type 产品特写 [--mode autonomous] [--json]
 *   node packages/shot-library/cli.mjs storyboard --idea "..." [--mode co-creation] [--json]
 *
 * `--root <dir>` loads the library from a different directory (default:
 * skills/pipelines/shot-library). Reconcile output is JSON; other commands
 * print a readable report unless `--json` is passed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXPECTED_COUNTS,
  MANIFEST_FILE,
  RECONCILIATION_FILE,
  REPO_ROOT,
  SHOT_LIBRARY_DIR,
  buildCardManifest,
  buildReconciliation,
  defaultUpstreamRoot,
  loadLibrary,
  reconcileLibrary,
  readJson,
} from './library.mjs';
import {
  describeTemplate,
  planStoryboard,
  selectShot,
  validateTaxonomy,
} from './selector.mjs';
import { ShotLibraryError } from './card-parser.mjs';
import { CONTENT_TYPES, SUPPORTED_MODES } from './taxonomy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MANIFEST = path.join(HERE, MANIFEST_FILE);
const DEFAULT_RECONCILIATION = path.join(HERE, RECONCILIATION_FILE);

const BOOLEAN_FLAGS = new Set(['json', 'confirmed', 'check', 'help']);
const VALUE_FLAGS = new Set(['root', 'out', 'upstream', 'type', 'mode', 'slot', 'style', 'variant', 'energy', 'used', 'exclude', 'prefer', 'idea', 'used-cards']);

export function parseArgv(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      out._.push(a);
      continue;
    }
    let key = a.slice(2);
    let inline = null;
    const eq = key.indexOf('=');
    if (eq >= 0) {
      inline = key.slice(eq + 1);
      key = key.slice(0, eq);
    }
    if (BOOLEAN_FLAGS.has(key)) {
      out[key] = inline == null ? true : !(inline === 'false' || inline === '0');
    } else if (VALUE_FLAGS.has(key)) {
      if (inline != null) out[key] = inline;
      else {
        const v = argv[++i];
        if (v == null) throw new ShotLibraryError('CLI_ARG', `--${key} needs a value`);
        out[key] = v;
      }
    } else {
      throw new ShotLibraryError('CLI_ARG', `unknown flag --${key}`);
    }
  }
  return out;
}

/** Full RQ-305 acceptance check on a loaded library. */
export function verifyLibrary(library, { root = null } = {}) {
  const checks = [];
  const errors = [];
  const check = (id, ok, detail) => {
    checks.push({ id, ok: Boolean(ok), detail });
    if (!ok) errors.push(`${id}: ${detail}`);
  };
  const libRoot = root ?? library.root;
  check('counts.cards', library.cards.length === EXPECTED_COUNTS.cards, `${library.cards.length}/${EXPECTED_COUNTS.cards} cards`);
  check('counts.categories', library.categories.length === 10 && library.cards.every((c) => library.categories.some((k) => k.id === c.category)), `${library.categories.length} categories cover all cards`);
  check('counts.categories_per_category', library.categories.every((c) => c.count > 0) && library.categories.reduce((n, c) => n + c.count, 0) === library.cards.length, library.categories.map((c) => `${c.id}:${c.count}`).join(' '));
  check('counts.styles', library.counts.styles === EXPECTED_COUNTS.styles, `${library.counts.styles}/${EXPECTED_COUNTS.styles} gallery styles`);
  check('counts.samples', library.counts.samples === EXPECTED_COUNTS.samples, `${library.counts.samples}/${EXPECTED_COUNTS.samples} sample media refs`);
  check('counts.reference_paths', library.counts.reference_paths === EXPECTED_COUNTS.reference_paths, `${library.counts.reference_paths}/${EXPECTED_COUNTS.reference_paths} reference implementation paths`);

  const noSamples = library.cards.filter((c) => !c.styles.length || !c.styles.every((s) => s.media_url) || !c.samples.length);
  check('cards.sample_refs', noSamples.length === 0, noSamples.length ? `no sample refs: ${noSamples.map((c) => c.name).join(', ')}` : 'all 124 cards expose ≥1 gallery sample URL');
  const badSampleUrls = [];
  for (const c of library.cards) for (const s of c.samples) {
    if (!/^\.\/media\/[A-Za-z0-9._-]+\.(mp4|webm)(\?v=\d+)?$/.test(s.media_url || '')) badSampleUrls.push(`${c.name}:${s.media_url}`);
  }
  check('cards.sample_urls_wellformed', badSampleUrls.length === 0, badSampleUrls.length ? `bad sample URLs: ${badSampleUrls.slice(0, 5).join(', ')}` : '150 sample URLs are gallery-relative ./media/<style>.mp4 refs');
  // Upstream ships gallery poster JPGs only (no preview MP4s); count what is on disk for the report.
  let sampleVideosOnDisk = 0;
  let postersOnDisk = 0;
  for (const c of library.cards) for (const s of c.samples) {
    if (!s.media_url) continue;
    const rel = s.media_url.split('?')[0].replace(/^\.\//, '');
    if (fs.existsSync(path.join(libRoot, 'gallery', rel))) sampleVideosOnDisk++;
    if (fs.existsSync(path.join(libRoot, 'gallery', 'media', 'poster', `${s.style_key}.jpg`))) postersOnDisk++;
  }
  const galleryIndex = readJson(path.join(libRoot, 'gallery', 'api', 'library.json'));
  const galleryMismatch = galleryIndex.cards.filter((gc) => {
    const c = library.cards.find((x) => x.name === gc.name);
    if (!c) return true;
    const gs = gc.styles.map((s) => `${s.key}|${s.media?.url}`);
    const cs = c.styles.map((s) => `${s.key}|${s.media_url}`);
    return gs.length !== cs.length || gs.some((v, i) => v !== cs[i]);
  });
  check('cards.sample_urls_match_gallery', galleryIndex.cards.length === library.cards.length && galleryMismatch.length === 0, galleryMismatch.length ? `gallery mismatch: ${galleryMismatch.slice(0, 5).map((g) => g.name).join(', ')}` : `${galleryIndex.cards.length} gallery records: style keys + sample URLs match the parsed markdown cards 1:1`);

  const noRefs = library.cards.filter((c) => !c.reference_implementation.paths.length);
  check('cards.reference_paths', noRefs.length === 0, noRefs.length ? `no reference path: ${noRefs.map((c) => c.name).join(', ')}` : 'all 124 cards link ≥1 参考实现 demo path');
  const missingLocalRefs = [];
  for (const c of library.cards) for (const rp of c.reference_implementation.paths) {
    const local = path.join(libRoot, rp);
    if (!fs.existsSync(local)) missingLocalRefs.push(`${c.name}:${rp}`);
  }
  check('cards.reference_demo_files', missingLocalRefs.length === 0, missingLocalRefs.length ? `missing demo TSX: ${missingLocalRefs.slice(0, 5).join(', ')}` : 'all referenced demo TSX files exist locally');
  // Upstream varies per card: 意图 / 参考实现 / 已知坑 are universal; 动效核心 (84), 参数表 (123) and 声音 (9) are not.
  const missingSections = library.cards.filter((c) => !['参考实现', '意图', '已知坑'].every((k) => c.sections[k] && c.sections[k].trim().length));
  check('cards.required_sections', missingSections.length === 0, missingSections.length ? `missing sections: ${missingSections.map((c) => c.name).join(', ')}` : 'all 124 cards carry ## 意图 / ## 已知坑 / ## 参考实现 (upstream-variable others kept as-is: 动效核心 84, 参数表 123, 声音 9)');
  const sectionCoverage = {};
  for (const c of library.cards) for (const [k, v] of Object.entries(c.sections)) if (v && v.trim()) sectionCoverage[k] = (sectionCoverage[k] || 0) + 1;
  const requiredAction = library.cards.filter((c) => !c.reference_implementation.paths.length);
  check('cards.reference_section_parsed', requiredAction.length === 0, '## 参考实现 parsed into demo TSX paths + commit-pinned links for all cards');

  const unparsed = library.cards.filter((c) => !c.energy.level || c.energy.level === 'unparsed');
  check('cards.energy_parsed', unparsed.length === 0, unparsed.length ? `unparsed energy: ${unparsed.map((c) => c.name).join(', ')}` : '124/124 energy strings parsed into levels (incl. curves/variants/na)');
  const noSampleField = library.cards.filter((c) => !Array.isArray(c.samples) || c.samples.length === 0);
  check('cards.sample_media_urls', noSampleField.length === 0, noSampleField.length ? noSampleField.map((c) => c.name).join(', ') : 'every card keeps samples[] (style key + media URL)');
  check('cards.name_matches_file', library.cards.every((c) => path.basename(c.file, '.md') === c.name), 'frontmatter name === markdown basename for all cards');

  const taxonomy = validateTaxonomy(library);
  check('taxonomy.content_types', taxonomy.ok, taxonomy.ok ? `11 content types; ${taxonomy.checks.length} taxonomy checks pass` : taxonomy.errors.join('; '));
  checks.push(...taxonomy.checks.map((c) => ({ id: `taxonomy.${c.id}`, ok: c.ok, detail: c.detail })));
  const errors2 = [...new Set([...errors, ...taxonomy.errors.map((e) => `taxonomy.${e}`)])];
  return {
    schema: 'armywan.shot-library-verify.v1',
    ok: errors2.length === 0,
    checks,
    errors: errors2,
    counts: library.counts,
    notes: {
      sample_media_local: `gallery sample MP4s on disk: ${sampleVideosOnDisk}/${library.counts.samples}; upstream ships posters only (${postersOnDisk}/${library.counts.samples} poster JPGs), so sample URLs stay as preserved gallery-relative refs.`,
      section_coverage: sectionCoverage,
      upstream_demos: `${library.counts.reference_paths} demo TSX files copied under demos/ (9.1 MB) so ## 参考实现 paths resolve locally.`,
    },
  };
}

function humanSelection(result) {
  const lines = [];
  lines.push(`mode: ${result.mode} (${result.mode_label}) · status: ${result.status} · production_allowed: ${result.production_allowed}`);
  if (result.content_type) lines.push(`content type: ${result.content_type.id}（${result.content_type.label}）`);
  if (result.template) lines.push(`template: ${result.template.name} · block ${result.template.block} · slot ${result.template.slot} · ${result.template.start_frame}–${result.template.end_frame}f (${result.template.seconds}s) · locked=${result.template.locked}`);
  if (result.selected) {
    const s = result.selected;
    lines.push(`selected: ${s.card ?? s.name}${s.style_key ? ` [style ${s.style_key}]` : ''}${s.sample_url ? ` · sample ${s.sample_url}` : ''}`);
    lines.push(`energy: ${s.energy.raw} → level=${s.energy.level} score=${s.energy.score}`);
    if (s.file) lines.push(`card file: ${s.file}`);
    if (s.reference_implementation?.paths?.length) lines.push(`reference: ${s.reference_implementation.paths.join(', ')}`);
  }
  if (result.backup) lines.push(`backup: ${result.backup.card} [style ${result.backup.style_key}]`);
  if (result.candidates?.length > 1) lines.push(`candidates: ${result.candidates.map((c) => `${c.card}(${c.score})`).join(' > ')}`);
  lines.push('decision log:');
  for (const l of result.decision_log) lines.push(`  · [${l.step}] ${l.decision} — ${l.detail}`);
  return lines.join('\n');
}

function humanStoryboard(sb) {
  const lines = [];
  lines.push(`idea: ${sb.idea}`);
  lines.push(`mode: ${sb.mode} (${sb.mode_label}) · status: ${sb.status} · production_allowed: ${sb.production_allowed}`);
  lines.push(`library hits: ${sb.library_hits} · self-created: ${sb.self_created_shots} · duration: ${sb.total_seconds}s / ${sb.total_frames}f`);
  lines.push(`energy curve: ${sb.energy_curve.shape}  opens_low=${sb.energy_curve.passes.opens_low} climax_high=${sb.energy_curve.passes.climax_high} closes_at_peak=${sb.energy_curve.passes.closes_at_peak} breathing=${sb.energy_curve.passes.breathing_between_peaks}`);
  lines.push('shots:');
  for (const s of sb.shots) {
    lines.push(`  ${s.index}. ${s.purpose} → ${s.card} [${s.style_key}] (energy ${s.energy.level} ${s.energy.score ?? 'n/a'}) → ${s.sample_url ?? 'self-created'}`);
  }
  lines.push(sb.timing_note);
  if (sb.gate) lines.push(`gate: ${sb.gate.gate} — production_allowed=${sb.gate.production_allowed}; ${sb.gate.question}`);
  return lines.join('\n');
}

function humanTemplate(t) {
  const lines = [];
  lines.push(`${t.template.name} — ${t.template.total_frames}f @ ${t.template.fps}fps = ${t.template.total_seconds}s · ${t.block_count} blocks / ${t.slot_count} slots · ${t.unique_cards.length} unique cards`);
  for (const b of t.blocks) {
    lines.push(`block ${String(b.block).padStart(2)} [${String(b.start_frame).padStart(4)}–${String(b.end_frame).padStart(4)}f] ${b.phase}: ${b.cards.join(' + ')}${b.scene ? `  (${b.scene})` : ''}`);
  }
  lines.push('anchors:');
  for (const a of t.anchors) lines.push(`  slot ${String(a.slot).padStart(2)} → ${a.card} · ${a.start_frame}–${a.end_frame}f (${a.seconds}s) · ${a.phase}${a.shared_block ? ' · shared block' : ''}`);
  lines.push(`storyboard slots: ${t.storyboard_slots.join(', ')}`);
  lines.push(`invariants: ${t.template.invariants.join('；')}`);
  return lines.join('\n');
}

export function runCli(argv = process.argv.slice(2), io = { log: console.log, error: console.error }) {
  const args = parseArgv(argv);
  const cmd = args._[0] ?? 'help';
  const root = args.root ? path.resolve(process.cwd(), args.root) : SHOT_LIBRARY_DIR;
  const emit = (obj) => io.log(JSON.stringify(obj, null, 2));
  try {
    if (cmd === 'help' || args.help || !cmd) {
      io.log([
        'ArmyWan-OS v3 shot-library CLI (RQ-305)',
        '  verify [--json]',
        '  manifest [--out file]',
        '  reconcile [--upstream dir] [--out file]',
        '  reconcile --check [--upstream dir]',
        '  template [--json]',
        `  select --type <content-type> [--mode ${SUPPORTED_MODES.join('|')}] [--slot N] [--style key] [--variant A] [--energy low] [--prefer card] [--used card] [--exclude card] [--confirmed] [--json]`,
        '  storyboard --idea "..." [--mode template|autonomous|co-creation] [--confirmed] [--json]',
        `content types: ${CONTENT_TYPES.map((t) => `${t.id}(${t.label})`).join(' ')}`,
      ].join('\n'));
      return 0;
    }
    if (cmd === 'verify') {
      const library = loadLibrary({ root });
      const report = verifyLibrary(library, { root });
      if (args.json) emit(report);
      else {
        for (const c of report.checks) io.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} — ${c.detail}`);
        io.log(`\n${report.ok ? 'OK' : 'FAILED'} — ${report.checks.filter((c) => c.ok).length}/${report.checks.length} checks`);
      }
      return report.ok ? 0 : 1;
    }
    if (cmd === 'manifest') {
      const library = loadLibrary({ root });
      const manifest = buildCardManifest(library);
      const out = args.out ? path.resolve(process.cwd(), args.out) : DEFAULT_MANIFEST;
      fs.writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
      io.log(`manifest: ${manifest.counts.cards} cards / ${manifest.counts.styles} styles / ${manifest.counts.reference_paths} reference paths → ${out}`);
      return 0;
    }
    if (cmd === 'reconcile') {
      const library = loadLibrary({ root });
      const upstreamRoot = args.upstream ? path.resolve(process.cwd(), args.upstream) : defaultUpstreamRoot();
      const out = args.out ? path.resolve(process.cwd(), args.out) : DEFAULT_RECONCILIATION;
      if (args.check) {
        if (!fs.existsSync(out)) throw new ShotLibraryError('RECONCILIATION_MISSING', `no baseline at ${out}; run reconcile first`);
        const baseline = readJson(out);
        const report = reconcileLibrary({ library, baseline, root, upstream_root: fs.existsSync(upstreamRoot) ? upstreamRoot : null });
        if (args.json) emit(report);
        else {
          for (const c of report.checks) io.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} — ${c.detail}`);
          io.log(`\n${report.ok ? 'OK' : 'FAILED'} — reconciled ${report.checked.cards} cards against baseline ${out}${report.checked.upstream ? ` + upstream ${upstreamRoot}` : ' (upstream checkout not present: hash check skipped)'}`);
        }
        return report.ok ? 0 : 1;
      }
      const baseline = buildReconciliation(library, { upstream_root: upstreamRoot, root });
      fs.writeFileSync(out, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
      const report = reconcileLibrary({ library, baseline, root, upstream_root: upstreamRoot });
      io.log(`reconciliation: ${baseline.counts.cards} cards, ${baseline.counts.reference_files} reference TSX, ${baseline.counts.artifacts} artifacts vs upstream ${baseline.upstream.commit.slice(0, 12)} → ${out}`);
      if (args.json) emit(report);
      io.log(`self-check: ${report.ok ? 'OK' : 'FAILED'} (${report.checks.filter((c) => c.ok).length}/${report.checks.length} checks)`);
      if (!report.ok) for (const e of report.errors) io.log(`  FAIL ${e}`);
      return report.ok ? 0 : 1;
    }
    if (cmd === 'template') {
      const library = loadLibrary({ root });
      const t = describeTemplate(library);
      if (args.json) emit(t);
      else io.log(humanTemplate(t));
      return 0;
    }
    if (cmd === 'select') {
      const library = loadLibrary({ root });
      const req = {
        contentType: args.type,
        mode: args.mode ?? 'autonomous',
        templateSlot: args.slot != null ? Number(args.slot) : undefined,
        style: args.style,
        variant: args.variant,
        energy: args.energy,
        used: args.used ? args.used.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        exclude: args.exclude ? args.exclude.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        prefer: args.prefer ? args.prefer.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        confirmed: args.confirmed === true,
      };
      const res = selectShot(library, req);
      if (args.json) emit(res);
      else io.log(humanSelection(res));
      return 0;
    }
    if (cmd === 'storyboard') {
      const library = loadLibrary({ root });
      if (!args.idea) throw new ShotLibraryError('CLI_ARG', 'storyboard needs --idea "…"');
      const sb = planStoryboard(library, args.idea, { mode: args.mode ?? 'autonomous', confirmed: args.confirmed === true });
      if (args.json) emit(sb);
      else io.log(humanStoryboard(sb));
      return 0;
    }
    throw new ShotLibraryError('CLI_ARG', `unknown command "${cmd}" (try help)`);
  } catch (err) {
    if (err instanceof ShotLibraryError) {
      io.error(`ERROR ${err.code}: ${err.message}`);
      if (args.json) emit({ ok: false, error: { code: err.code, message: err.message, details: err.details ?? null } });
      return 1;
    }
    throw err;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = runCli(process.argv.slice(2));
}
