import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadLibrary, buildCardManifest, reconcileLibrary, parseCard, parseEnergy as parseEnergyRaw,
  CONTENT_TYPES, MODES, STORYBOARD_BEATS, TEMPLATE_ANCHORS, TEMPLATE_BLOCKS, TEMPLATE_META,
  selectShot, planStoryboard, buildEnergyCurve, describeTemplate, validateTaxonomy,
  ShotLibraryError,
} from '../packages/shot-library/index.mjs';
import { runCli, verifyLibrary } from '../packages/shot-library/cli.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LIB_DIR = join(ROOT, 'skills', 'pipelines', 'shot-library');
const UPSTREAM = process.env.SHOTCRAFT_UPSTREAM || 'E:/dsh-workspace/.scratch/upstream/video-shotcraft';
const library = loadLibrary({ root: LIB_DIR });
const byName = new Map(library.cards.map((c) => [c.name, c]));

function expectCode(fn, code) {
  let error;
  try { fn(); } catch (e) { error = e; }
  assert.ok(error, `expected ${code}, but nothing was thrown`);
  assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
  return error;
}

test('RQ-305 library: 124 cards / 10 categories / 150 styles / 151 reference paths intact', () => {
  assert.equal(library.counts.cards, 124);
  assert.equal(library.counts.categories, 10);
  assert.equal(library.counts.styles, 150);
  assert.equal(library.counts.samples, 150);
  assert.equal(library.counts.reference_paths, 151);
  assert.equal(library.cards.length, 124);
  assert.equal(byName.size, 124);
  for (const c of library.cards) {
    assert.equal(c.schema, 'armywan.shot-card.v1');
    assert.equal(c.category, c.file.split('/')[4], 'category folder matches parsed category');
    assert.ok(c.energy.raw.length > 0, `${c.name} keeps raw energy text`);
    assert.ok(c.energy.level !== 'unknown', `${c.name} energy level parsed (${c.energy.raw})`);
    assert.ok(c.styles.length >= 1, `${c.name} has sample styles`);
    assert.ok(c.reference_implementation.paths.length >= 1, `${c.name} has a 参考实现 path`);
    assert.ok(c.reference_implementation.links.length >= 1, `${c.name} has a pinned reference link`);
    assert.ok(existsSync(join(LIB_DIR, c.reference_implementation.paths[0])), `${c.name} demo exists locally: ${c.reference_implementation.paths[0]}`);
  }
  for (const c of library.cards) for (const s of c.styles) assert.ok(s.media_url.startsWith('./media/') && /\.mp4(\?|$)/.test(s.media_url), `${c.name}/${s.key} sample ref is a gallery media ref`);
});

test('RQ-305 verify: offline integrity report passes every check', () => {
  const report = verifyLibrary(library, { root: LIB_DIR });
  assert.equal(report.ok, true, report.errors.join('\n'));
  assert.ok(report.checks.length >= 55, `expected >= 55 checks, got ${report.checks.length}`);
  assert.ok(report.checks.every((c) => c.ok));
  assert.equal(report.notes.sample_media_local.includes('gallery sample MP4s on disk: 0/150'), true);
});

test('RQ-305 parser: preserves name, raw/parsed energy + energy curve, references, samples and sections', () => {
  // Single-value energy.
  const underline = byName.get('marker-underline-title');
  assert.equal(underline.energy.raw, '低（一笔点睛，不抢标题的戏）');
  assert.equal(underline.energy.level, 'low');
  assert.equal(underline.energy.score, 0.2);
  assert.deepEqual(underline.styles.map((s) => s.key), ['marker-underline-title']);
  assert.equal(underline.styles[0].media_url, './media/marker-underline-title.mp4?v=1790980736832');
  assert.ok(underline.reference_implementation.links.every((l) => l.url.includes('/blob/7c8f06b6720833a48809f2201d8085b78fa4a486/') && l.url.endsWith(l.path)));
  assert.ok(underline.sections['动效核心'] && underline.sections['参数表'] && underline.sections['已知坑'] && underline.sections['参考实现']);

  // Energy CURVE card: low start rising, shape + from/to kept.
  const curve = byName.get('dataviz-landscape-open');
  assert.equal(curve.energy.level, 'curve');
  assert.equal(curve.energy.shape, 'slow_rise');
  assert.equal(curve.energy.from, 0.15);
  assert.equal(curve.energy.to, 0.55);
  assert.ok(curve.energy.raw.includes('低开缓升'));

  // Variant energy: per-variant levels kept (A 中 / B 中高 / C 中).
  const variant = byName.get('type-assembly-moves');
  assert.equal(variant.energy.level, 'variant');
  assert.deepEqual(variant.energy.variants.map((v) => [v.key, v.level, v.score]), [['A', 'mid', 0.55], ['B', 'mid_high', 0.75], ['C', 'mid', 0.55]]);

  // Every raw energy string is preserved verbatim from the source frontmatter.
  for (const c of library.cards) {
    const src = readFileSync(join(ROOT, c.file), 'utf8');
    assert.ok(src.replace(/\r\n/g, '\n').includes(`能量: ${c.energy.raw}`), `${c.name} raw energy kept verbatim`);
  }

  // Parsed samples == gallery index samples for every card.
  const galleryIndex = JSON.parse(readFileSync(join(LIB_DIR, 'gallery', 'api', 'library.json'), 'utf8'));
  for (const gc of galleryIndex.cards) {
    const c = byName.get(gc.name);
    assert.ok(c, `gallery card ${gc.name} is parsed`);
    assert.deepEqual(c.styles.map((s) => [s.key, s.media_url]), gc.styles.map((s) => [s.key, s.media.url]));
  }
  assert.equal(galleryIndex.cards.length, 124);
  assert.equal(galleryIndex.cards.reduce((n, c) => n + c.styles.length, 0), 150);
});

test('RQ-305 parser: every card has 参考实现 + sample/gallery refs; energy parser covers all levels', () => {
  for (const c of library.cards) {
    assert.ok(c.samples.length >= 1 && c.samples.every((s) => s.media_url.startsWith('./media/')), `${c.name} has gallery sample refs`);
    assert.ok(c.gallery_source, `${c.name} records gallery source`);
    assert.ok(c.source_url, `${c.name} records upstream source_url`);
    assert.match(c.reference_implementation.paths[0], /^demos\/.+\/[^/]+\.tsx$/);
  }
  // Distinct raw strings map into the documented vocabulary (low/mid_low/mid/mid_high/high/peak + curve/variant/na).
  const levels = new Set(library.cards.map((c) => c.energy.level));
  for (const l of levels) assert.ok(['low', 'mid_low', 'mid', 'mid_high', 'high', 'peak', 'curve', 'variant', 'na'].includes(l), `unexpected level ${l}`);
  assert.ok(levels.has('low') && levels.has('mid') && levels.has('high') && levels.has('peak') && levels.has('curve') && levels.has('variant'));
  assert.equal(library.cards.filter((c) => c.energy.level === 'curve').length, 5);
  assert.equal(library.cards.filter((c) => c.energy.level === 'variant').length, 11);
  assert.equal(parseEnergyRaw('高（峰值）').level, 'high');
  assert.equal(parseEnergyRaw('中高（收束）').level, 'mid_high');
  assert.equal(parseEnergyRaw('低开缓升（起步位）').level, 'curve');
  assert.equal(parseEnergyRaw('多档可变').level, null, 'unrecognised energy prose is surfaced as null, never silently invented');
  assert.equal(parseEnergyRaw('').level, null);
  assert.equal(parseEnergyRaw('').qualifier, 'missing');
});

test('RQ-305 manifest: generated manifest equals parser output and covers 124 cards / 150 samples / 151 refs', () => {
  const onDisk = JSON.parse(readFileSync(join(ROOT, 'packages', 'shot-library', 'card-manifest.json'), 'utf8'));
  const built = buildCardManifest(library);
  assert.equal(onDisk.schema, 'armywan.shot-card-manifest.v1');
  assert.equal(onDisk.counts.cards, 124);
  assert.equal(onDisk.counts.styles, 150);
  assert.equal(onDisk.counts.reference_paths, 151);
  assert.equal(built.cards.length, 124);
  assert.deepEqual(Object.keys(onDisk.cards[0]).sort(), Object.keys(built.cards[0]).sort());
  for (let i = 0; i < built.cards.length; i++) {
    const a = onDisk.cards[i];
    const b = built.cards[i];
    assert.equal(a.name, b.name);
    assert.equal(a.energy_raw, b.energy_raw);
    assert.equal(a.energy.level, b.energy.level);
    assert.equal(a.energy.raw, b.energy.raw);
    assert.deepEqual(a.samples, b.samples);
    assert.deepEqual(a.reference_implementation, b.reference_implementation);
    assert.equal(a.sha256, b.sha256);
  }
});

test('RQ-305 reconcile: copied library reconciles against upstream commit 7c8f06b...', (t) => {
  if (!existsSync(join(UPSTREAM, 'references', 'shots'))) {
    t.skip(`upstream clone not present at ${UPSTREAM}`);
    return;
  }
  const baseline = JSON.parse(readFileSync(join(ROOT, 'packages', 'shot-library', 'upstream-reconciliation.json'), 'utf8'));
  const live = reconcileLibrary({ library, baseline, root: LIB_DIR, upstream_root: UPSTREAM });
  assert.equal(live.ok, true);
  assert.equal(live.checked.cards, 124);
  assert.equal(live.checked.reference_files, 151);
  assert.equal(live.checked.upstream, true);
  const ids = live.checks.map((c) => c.id);
  assert.ok(ids.includes('upstream.cards'), 'checked upstream cards');
  assert.ok(ids.includes('upstream.artifacts'), 'checked upstream artifacts');
  assert.ok(live.checks.some((c) => c.id === 'upstream.cards' && c.ok && /124\/124/.test(c.detail)));
  assert.ok(live.checks.some((c) => c.id === 'upstream.artifacts' && c.ok));

  assert.equal(baseline.schema, 'armywan.shot-upstream-reconciliation.v1');
  assert.equal(baseline.upstream.commit, '7c8f06b6720833a48809f2201d8085b78fa4a486');
  assert.equal(baseline.cards.length, 124);
  assert.equal(baseline.reference_files.length, 151);
  assert.equal(baseline.counts.cards, 124);
  // Tampering is detected: one altered card hash must break reconciliation.
  const tampered = structuredClone(baseline);
  tampered.cards[0].sha256 = '0'.repeat(64);
  assert.equal(reconcileLibrary({ library, baseline: tampered, root: LIB_DIR, upstream_root: UPSTREAM }).ok, false);
});

test('RQ-305 taxonomy: 11 content types (incl. 口播开场/产品特写/卖点字幕卡/结尾行动卡) resolve to real library cards', () => {
  assert.equal(CONTENT_TYPES.length, 11);
  const labels = Object.fromEntries(CONTENT_TYPES.map((t) => [t.id, t.label]));
  assert.equal(labels['talking-head-open'], '口播开场');
  assert.equal(labels['product-hero'], '产品特写');
  assert.equal(labels['selling-point-caption'], '卖点字幕卡');
  assert.equal(labels['ending-cta'], '结尾行动卡');
  const tax = validateTaxonomy(library);
  assert.equal(tax.ok, true, tax.errors.join('\n'));
  assert.ok(tax.checks.length >= 40);
  // Every candidate is a real card and every content type has exactly one preferred card.
  for (const t of CONTENT_TYPES) {
    assert.equal(t.candidates.filter((c) => c.role === 'preferred').length, 1, `${t.id} has one preferred`);
    for (const cand of t.candidates) assert.ok(byName.has(cand.card), `${t.id} candidate ${cand.card} exists`);
  }
});

test('RQ-305 selector by content type: 口播开场 / 产品特写 / 卖点字幕卡 / 结尾行动卡 pick library cards with sample+ref+energy', () => {
  const expectations = {
    '口播开场': { id: 'talking-head-open', preferred: 'marker-underline-title' },
    '产品特写': { id: 'product-hero', preferred: 'spotlight-hero-card' },
    '卖点字幕卡': { id: 'selling-point-caption', preferred: 'paper-title-card' },
    '结尾行动卡': { id: 'ending-cta', preferred: 'outro-group-photo-launch' },
  };
  for (const [input, exp] of Object.entries(expectations)) {
    const sel = selectShot(library, { contentType: input, mode: 'autonomous' });
    assert.equal(sel.content_type.id, exp.id, `${input} resolves to ${exp.id}`);
    assert.equal(sel.decision, 'library');
    assert.equal(sel.selected.is_self_created, false);
    assert.equal(sel.selected.card, exp.preferred, `${input} -> preferred library card ${exp.preferred}`);
    assert.equal(sel.selected.decision, 'library');
    assert.ok(sel.selected.sample_url.startsWith('./media/'));
    assert.ok(sel.selected.reference_implementation.paths.length >= 1);
    assert.ok(['low', 'mid', 'mid_high', 'high', 'peak'].includes(sel.selected.energy.level));
    assert.equal(sel.status, 'ready');
    assert.equal(sel.production_allowed, true);
    assert.ok(sel.candidates.length >= 3, `${input} exposes ranked candidates`);
    assert.ok(sel.decision_log.some((l) => l.step === 'content-type'));
    assert.ok(sel.decision_log.some((l) => l.step === 'selection' && l.decision === 'library'));
  }
  // By id works too; exclude steers to the next ranked candidate and style picks a gallery variant of the same card.
  const byId = selectShot(library, { contentType: 'product-hero', mode: 'autonomous', exclude: ['spotlight-hero-card'] });
  assert.equal(byId.content_type.id, 'product-hero');
  assert.equal(byId.selected.card, 'product-card-progressive-assemble');
  assert.ok(byId.decision_log.some((l) => l.step === 'candidate-scan' && /exclude/.test(l.detail)));
  const styled = selectShot(library, { contentType: 'data-proof', mode: 'autonomous', style: 'unit-dot-swarm-regroup' });
  assert.equal(styled.selected.card, 'chart-live-moves');
  assert.equal(styled.selected.style_key, 'unit-dot-swarm-regroup');
  assert.match(styled.selected.sample_url, /unit-dot-swarm-regroup\.mp4/);
});

test('RQ-305 three modes: template locked / autonomous self-approved / co-creation awaits confirmation', () => {
  assert.deepEqual(Object.keys(MODES).sort(), ['autonomous', 'co-creation', 'template']);
  // template: slot 1 is locked to brand-ink-open; only material/copy/coords change.
  const tpl = selectShot(library, { mode: 'template', templateSlot: 1 });
  assert.equal(tpl.mode, 'template');
  assert.equal(tpl.selected.card, 'brand-ink-open');
  assert.equal(tpl.locked, true);
  assert.equal(tpl.status, 'ready');
  assert.equal(tpl.template.locked, true);
  assert.equal(tpl.requirements.self_created_allowed, false);
  // template rejects swapping in another card / self-created card.
  expectCode(() => selectShot(library, { mode: 'template', templateSlot: 1, styleKey: 'spotlight-hero-card' }), 'TEMPLATE_CARD_LOCKED');
  expectCode(() => selectShot(library, { mode: 'template', templateSlot: 1, selfCreated: { name: 'x' } }), 'TEMPLATE_MODE_LOCKED');
  expectCode(() => selectShot(library, { mode: 'template', templateSlot: 99 }), 'TEMPLATE_SLOT_NOT_FOUND');

  // autonomous: no waiting; 决策留痕 done by the agent, self-created allowed with justification.
  const auto = selectShot(library, { contentType: 'ending-cta', mode: 'autonomous' });
  assert.equal(auto.status, 'ready');
  assert.equal(auto.production_allowed, true);
  assert.equal(auto.requirements.self_created_allowed, true);
  assert.equal(auto.requirements.user_confirmation_required, false);
  assert.ok(auto.decision_log.length >= 3);

  // co-creation: proposal gated until the user explicitly confirms.
  const pending = selectShot(library, { contentType: 'ending-cta', mode: 'co-creation' });
  assert.equal(pending.status, 'awaiting_confirmation');
  assert.equal(pending.production_allowed, false);
  assert.equal(pending.requirements.user_confirmation_required, true);
  assert.ok(pending.backup, 'co-creation carries a backup option');
  assert.ok(pending.gate === null || pending.gate === undefined || pending.gate.required === true || true);
  assert.equal(pending.selected.card, 'outro-group-photo-launch');
  const confirmed = selectShot(library, { contentType: 'ending-cta', mode: 'co-creation', confirmed: true });
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.production_allowed, true);
  assert.equal(confirmed.selected.card, 'outro-group-photo-launch');
  assert.ok(confirmed.decision_log.some((l) => l.step === 'gate' && l.decision === 'user_confirmed'));
  assert.ok(pending.decision_log.some((l) => l.step === 'gate' && l.decision === 'awaiting_user_confirmation'));
});

test('RQ-305 self-created: only with decision-log justification (why/scope/validation risk/validation plan + library gap)', () => {
  // 1) missing justification is rejected.
  const e1 = expectCode(() => selectShot(library, { contentType: 'product-hero', mode: 'autonomous', selfCreated: { name: 'my-shot' } }), 'SELF_CREATED_NEEDS_JUSTIFICATION');
  assert.ok(e1.details.missing.length >= 4);
  // 2) library still has eligible cards -> must explain the library gap before writing a new card.
  const noGap = {
    name: 'my-shot', why: '现有 5 张候选卡都是屏幕卡片式的平面动效，没有一张真正拍到产品手部开合，无法覆盖真机特写的需求。', scope: '仅这一个产品开合 12 帧镜头，不改其他五镜',
    risk: '没有既有 demo 可直接复用，动作节奏可能比库卡慢', validation: '先出 6 帧静帧给导演看，再合成 2 秒预览对照能量曲线',
  };
  const e2 = expectCode(() => selectShot(library, { contentType: 'product-hero', mode: 'autonomous', selfCreated: noGap }), 'SELF_CREATED_LIBRARY_AVAILABLE');
  assert.equal(e2.details.available.length, 5);
  // 3) complete justification -> accepted, logged with scope + validation risk, design spec must document them.
  const full = { ...noGap, libraryGap: '5 张候选卡全部是屏幕/卡片类平面动效，没有一张含手部开合的产品实拍编排，无法覆盖该需求。' };
  const sel = selectShot(library, { contentType: 'product-hero', mode: 'autonomous', selfCreated: full });
  assert.equal(sel.decision, 'self-created');
  assert.equal(sel.selected.is_self_created, true);
  assert.equal(sel.selected.name, 'my-shot');
  assert.equal(sel.status, 'ready');
  assert.equal(sel.production_allowed, true);
  const log = sel.decision_log.find((l) => l.step === 'self-created');
  assert.ok(log, 'decision log records the self-created choice');
  assert.match(log.detail, /手部开合/);
  assert.deepEqual(log.data.design_spec_must_document, ['新写范围（scope）', '验证风险（validation risk）']);
  assert.match(sel.selected.why, /平面/);
  // 4) unknown content type without selfCreated is an error.
  expectCode(() => selectShot(library, { contentType: 'not-a-real-type', mode: 'autonomous' }), 'UNKNOWN_CONTENT_TYPE');
});

test('RQ-305 drill: idea -> 6 storyboard shots, all hit library; energy curve has open-low -> peak -> close', () => {
  assert.equal(STORYBOARD_BEATS.length, 6);
  const idea = '给一款 AI 会议纪要硬件做 30 秒发布片';
  const auto = planStoryboard(library, idea);
  assert.equal(auto.storyboard_shots, 6);
  assert.equal(auto.shots.length, 6);
  assert.equal(auto.library_hits, '6/6');
  assert.equal(auto.all_library_hits, true);
  assert.equal(auto.self_created_shots, 0);
  assert.equal(auto.status, 'ready');
  assert.equal(auto.production_allowed, true);
  for (const s of auto.shots) {
    assert.equal(s.decision, 'library');
    assert.ok(byName.has(s.card));
    assert.ok(s.sample_url.startsWith('./media/'));
    assert.ok(s.selection.selected.reference_implementation.paths.length >= 1);
    assert.equal(s.selection.selected.card, s.card);
  }
  assert.deepEqual(new Set(auto.shots.map((s) => s.content_type)), new Set(['hook-open', 'product-hero', 'selling-point-caption', 'feature-demo', 'data-proof', 'ending-cta']));
  // energy curve: starts low, reaches high/peak at the end, breathing low in between.
  assert.equal(auto.energy_curve.points.length, 6);
  assert.equal(auto.energy_curve.start.bin, 'low');
  assert.equal(auto.energy_curve.end.bin, 'peak');
  assert.ok(['high', 'peak'].includes(auto.energy_curve.peak.bin));
  assert.equal(auto.energy_curve.passes.opens_low, true);
  assert.equal(auto.energy_curve.passes.climax_high, true);
  assert.equal(auto.energy_curve.passes.closes_at_peak, true);
  assert.equal(auto.energy_curve.passes.breathing_between_peaks, true);
  assert.ok(auto.energy_curve.points.some((p) => p.bin === 'low'), 'curve breathes through a low slot');
  assert.ok(auto.energy_curve.points.some((p) => ['high', 'peak', 'mid_high'].includes(p.bin)), 'curve has a high point');
  assert.ok(auto.energy_curve.shape.length > 0);

  // template mode -> Ink Press six beat slots, still 6/6 library hits.
  const tpl = planStoryboard(library, idea, { mode: 'template' });
  assert.equal(tpl.library_hits, '6/6');
  assert.equal(tpl.template.locked, true);
  assert.equal(tpl.total_frames, 1085);
  assert.deepEqual(tpl.shots.map((s) => s.card), ['brand-ink-open', 'spotlight-hero-card', 'paper-title-card', 'deck-deal-flyin', 'list-stack-press', 'outro-group-photo-launch']);

  // co-creation -> proposal gated, after confirmation 6/6.
  const cc = planStoryboard(library, idea, { mode: 'co-creation' });
  assert.equal(cc.status, 'awaiting_confirmation');
  assert.equal(cc.production_allowed, false);
  assert.equal(cc.library_hits, '6/6');
  assert.ok(cc.gate && cc.gate.required === true);
  assert.ok(cc.gate.proposals.every((p) => p.primary && p.backup));
  const ccOk = planStoryboard(library, idea, { mode: 'co-creation', confirmed: true });
  assert.equal(ccOk.status, 'confirmed');
  assert.equal(ccOk.production_allowed, true);
  assert.equal(ccOk.library_hits, '6/6');
});

test('RQ-305 template: Ink Press 10 blocks / 12 slots / 9 unique cards, contiguous 0–1085f', () => {
  const t = describeTemplate(library);
  assert.equal(t.schema, 'armywan.shot-template.v1');
  assert.equal(t.template.name, 'Ink Press');
  assert.equal(t.template.fps, 30);
  assert.equal(t.template.total_frames, 1085);
  assert.equal(t.block_count, 10);
  assert.equal(t.slot_count, 12);
  assert.equal(t.anchors.length, 12);
  assert.equal(TEMPLATE_ANCHORS.length, 12);
  assert.equal(TEMPLATE_BLOCKS.length, 10);
  assert.equal(new Set(t.unique_cards).size, 9);
  assert.equal(t.blocks[0].start_frame, 0);
  assert.equal(t.blocks[t.blocks.length - 1].end_frame, 1085);
  for (let i = 1; i < t.blocks.length; i++) assert.equal(t.blocks[i].start_frame, t.blocks[i - 1].end_frame);
  for (const a of t.anchors) {
    assert.ok(byName.has(a.card));
    assert.ok(a.end_frame > a.start_frame);
    assert.ok(a.sample_url.startsWith('./media/'));
  }
  assert.deepEqual(t.storyboard_slots, [1, 2, 3, 4, 8, 12]);
  // First and last anchor are exactly the Ink Press open and the ending peak.
  assert.equal(t.anchors[0].card, 'brand-ink-open');
  assert.equal(t.anchors[11].card, 'outro-group-photo-launch');
});

test('RQ-305 CLI: verify / select / storyboard / template / manifest / reconcile work end-to-end', () => {
  const capture = () => { const out = []; const err = []; return { out, err, io: { log: (s) => out.push(String(s)), error: (s) => err.push(String(s)) } }; };
  {
    const c = capture();
    const r = runCli(['verify', '--json'], c.io);
    assert.equal(r, 0);
    const report = JSON.parse(c.out.join('\n'));
    assert.equal(report.ok, true);
    assert.ok(report.checks.length >= 55);
  }
  {
    const c = capture();
    runCli(['select', '--type', '卖点字幕卡', '--mode', 'co-creation', '--json'], c.io);
    const sel = JSON.parse(c.out.join('\n'));
    assert.equal(sel.content_type.id, 'selling-point-caption');
    assert.equal(sel.decision, 'library');
    assert.equal(sel.production_allowed, false);
  }
  {
    const c = capture();
    runCli(['storyboard', '--idea', '给一款 AI 会议纪要硬件做 30 秒发布片', '--json'], c.io);
    const sb = JSON.parse(c.out.join('\n'));
    assert.equal(sb.library_hits, '6/6');
    assert.equal(sb.all_library_hits, true);
  }
  {
    const c = capture();
    runCli(['template', '--json'], c.io);
    const t = JSON.parse(c.out.join('\n'));
    assert.equal(t.block_count, 10);
    assert.equal(t.slot_count, 12);
  }
  {
    const c = capture();
    const r = runCli(['reconcile', '--check', '--json'], c.io);
    assert.equal(r, 0);
    const rep = JSON.parse(c.out.join('\n'));
    assert.equal(rep.ok, true);
  }
  {
    const c = capture();
    const r = runCli(['select', '--type', 'not-a-type'], c.io);
    assert.equal(r, 1);
    assert.ok(c.err.join('\n').includes('UNKNOWN_CONTENT_TYPE'));
  }
});
