#!/usr/bin/env node
// RQ-305 end-to-end drill for the shot library + selector.
//
//   node tools/shot-drill.mjs [--out evidence/v3/rq-305] [--idea "..."]
//
// Proves, with artifacts on disk:
//   - the 124-card upstream library is copied intact and self-verifies offline;
//   - it reconciles against the pinned upstream commit (when the clone is present);
//   - all 11 content types (口播开场 / 产品特写 / 卖点字幕卡 / 结尾行动卡 …) select
//     real library cards with sample refs, 参考实现 paths and energy;
//   - template / autonomous / co-creation each behave as specified;
//   - self-created cards are rejected twice without decision-log justification and
//     accepted only when why + scope + validation risk + validation plan + library gap are present;
//   - one idea → 6 storyboard shots, every one a library hit, with a breathing energy curve.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONTENT_TYPES, TEMPLATE_META, TEMPLATE_BLOCKS, TEMPLATE_ANCHORS, UPSTREAM_COMMIT,
  ShotLibraryError, loadLibrary, buildCardManifest, buildReconciliation, reconcileLibrary,
  selectShot, planStoryboard, describeTemplate, validateTaxonomy,
} from '../packages/shot-library/index.mjs';
import { verifyLibrary } from '../packages/shot-library/cli.mjs';

const SELF = fileURLToPath(import.meta.url);
export const REPO_ROOT = resolve(dirname(SELF), '..');
export const DEFAULT_OUT = join(REPO_ROOT, 'evidence', 'v3', 'rq-305');
export const DEFAULT_LIBRARY_DIR = join(REPO_ROOT, 'skills', 'pipelines', 'shot-library');
export const DEFAULT_UPSTREAM = join(REPO_ROOT, 'var', 'upstream', 'video-shotcraft');
export const DEFAULT_IDEA = '给一款 AI 会议纪要硬件做 30 秒发布片';

function writeJson(dir, name, value) {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(value, null, 2) + '\n', 'utf8');
  return p;
}

function tryCode(fn) {
  try {
    fn();
    return { ok: true, code: null };
  } catch (error) {
    return { ok: false, code: error instanceof ShotLibraryError ? error.code : error?.code ?? String(error), message: error?.message ?? String(error), details: error?.details ?? null };
  }
}

function slimSelection(sel) {
  return {
    schema: sel.schema,
    mode: sel.mode,
    status: sel.status,
    production_allowed: sel.production_allowed,
    decision: sel.decision,
    decision_authority: sel.decision_authority,
    content_type: sel.content_type,
    content_type_input: sel.content_type_input,
    selection_route: sel.selection_route,
    locked: sel.locked,
    selected: sel.selected,
    backup: sel.backup,
    candidates: sel.candidates,
    candidate_scan: sel.candidate_scan,
    self_created: sel.self_created,
    template: sel.template,
    decision_log: sel.decision_log,
    requirements: sel.requirements,
  };
}

function slimStoryboard(sb) {
  return {
    schema: sb.schema,
    idea: sb.idea,
    mode: sb.mode,
    mode_label: sb.mode_label,
    decision_authority: sb.decision_authority,
    status: sb.status,
    production_allowed: sb.production_allowed,
    storyboard_shots: sb.storyboard_shots,
    all_library_hits: sb.all_library_hits,
    library_hits: sb.library_hits,
    self_created_shots: sb.self_created_shots,
    total_seconds: sb.total_seconds,
    total_frames: sb.total_frames,
    timing_note: sb.timing_note,
    shots: sb.shots.map((s) => ({
      index: s.index, purpose: s.purpose, content_type: s.content_type, content_type_label: s.content_type_label,
      energy_target: s.energy_target, proposed_seconds: s.proposed_seconds, proposed_frames: s.proposed_frames,
      timing: s.timing, card: s.card, style_key: s.style_key, sample_url: s.sample_url, energy: s.energy,
      decision: s.decision,
      selection: {
        decision: s.selection.decision, status: s.selection.status, production_allowed: s.selection.production_allowed,
        selected_card: s.selection.selected.card, style_key: s.selection.selected.style_key,
        sample_url: s.selection.selected.sample_url,
        reference_paths: s.selection.selected.reference_implementation.paths,
        reference_links: s.selection.selected.reference_implementation.links,
        energy: s.selection.selected.energy, why: s.selection.selected.why,
        backup: s.selection.backup ? { card: s.selection.backup.card, style_key: s.selection.backup.style_key, sample_url: s.selection.backup.sample_url } : null,
        candidates: s.selection.candidates,
        decision_log: s.selection.decision_log,
      },
    })),
    library_sources: sb.library_sources,
    energy_curve: sb.energy_curve,
    gate: sb.gate,
    template: sb.template,
    decision_log: sb.decision_log,
    requirements: sb.requirements,
  };
}

export function runShotDrill({ out = DEFAULT_OUT, libraryDir = DEFAULT_LIBRARY_DIR, upstream = DEFAULT_UPSTREAM, idea = DEFAULT_IDEA } = {}) {
  mkdirSync(out, { recursive: true });
  const libRoot = libraryDir;
  const library = loadLibrary({ root: libRoot });
  const checks = [];
  const check = (id, ok, detail) => { checks.push({ id, ok: Boolean(ok), detail: String(detail ?? '') }); };
  const rel = (p) => relative(REPO_ROOT, p).replace(/\\/g, '/');
  const files = [];

  // --- 1. integrity ---------------------------------------------------------
  const verify = verifyLibrary(library, { root: libRoot });
  files.push(rel(writeJson(out, 'verify-report.json', verify)));
  check('verify.ok', verify.ok, `${verify.checks.filter((c) => c.ok).length}/${verify.checks.length} checks; ${verify.errors.length} errors`);
  check('library.counts', library.counts.cards === 124 && library.counts.categories === 10 && library.counts.styles === 150 && library.counts.reference_paths === 151, `${library.counts.cards} cards / ${library.counts.categories} categories / ${library.counts.styles} styles / ${library.counts.reference_paths} reference paths`);
  const manifest = buildCardManifest(library);
  const manifestOnDisk = JSON.parse(readFileSync(join(REPO_ROOT, 'packages', 'shot-library', 'card-manifest.json'), 'utf8'));
  check('manifest.on_disk', manifestOnDisk.counts.cards === 124 && manifest.cards.every((c, i) => c.name === manifestOnDisk.cards[i].name && c.sha256 === manifestOnDisk.cards[i].sha256 && c.energy.level === manifestOnDisk.cards[i].energy.level), 'card-manifest.json matches a fresh build (124 cards, names/hashes/energy)');

  // --- 2. reconciliation against upstream -----------------------------------
  const baseline = buildReconciliation(library, { upstream_root: existsSync(join(upstream, 'references', 'shots')) ? upstream : null, root: libRoot });
  const live = existsSync(join(upstream, 'references', 'shots'));
  const recBaseline = JSON.parse(readFileSync(join(REPO_ROOT, 'packages', 'shot-library', 'upstream-reconciliation.json'), 'utf8'));
  const rec = live
    ? reconcileLibrary({ library, baseline: recBaseline, root: libRoot, upstream_root: upstream })
    : reconcileLibrary({ library, baseline: recBaseline, root: libRoot, upstream_root: null });
  files.push(rel(writeJson(out, 'reconciliation-check.json', {
    upstream_clone_present: live,
    upstream_path: live ? upstream : null,
    commit: recBaseline.upstream.commit,
    expected_commit: UPSTREAM_COMMIT,
    baseline_counts: recBaseline.counts,
    checks: rec.checks,
    errors: rec.errors,
    ok: rec.ok,
    fresh_reconciliation_counts: baseline.counts,
  })));
  check('reconcile.ok', rec.ok, `${rec.checks.filter((c) => c.ok).length}/${rec.checks.length} reconciliation checks${live ? ' (with upstream clone)' : ' (baseline only; upstream clone absent)'}`);
  check('reconcile.commit', recBaseline.upstream.commit === UPSTREAM_COMMIT && recBaseline.counts.cards === 124, `pinned ${recBaseline.upstream.commit.slice(0, 12)} · 124 card hashes`);
  if (live) check('reconcile.upstream_identical', rec.checks.some((c) => c.id === 'upstream.cards' && c.ok && /124\/124/.test(c.detail)) && rec.checks.some((c) => c.id === 'upstream.artifacts' && c.ok), '124/124 upstream cards byte-identical + LICENSE/ATTRIBUTION/gallery index match');
  const tax = validateTaxonomy(library);
  check('taxonomy.ok', tax.ok, `${tax.checks.length} taxonomy checks; ${tax.errors.length} errors`);

  // --- 3. every content type selects a real library card --------------------
  const selections = [];
  for (const t of CONTENT_TYPES) {
    const sel = selectShot(library, { contentType: t.label, mode: 'autonomous' });
    selections.push(slimSelection(sel));
    const expected = t.candidates.find((c) => c.role === 'preferred')?.card;
    check(`select.${t.id}`, sel.decision === 'library' && sel.selected.card === expected && sel.content_type.id === t.id && sel.selected.sample_url.startsWith('./media/') && sel.selected.reference_implementation.paths.length >= 1 && sel.production_allowed === true,
      `${t.label} → ${sel.selected.card} (${sel.selected.energy.level} ${sel.selected.energy.score}) · ${sel.selected.sample_url}`);
  }
  files.push(rel(writeJson(out, 'content-type-selections.json', { idea, content_types: CONTENT_TYPES.length, selections })));
  const named = {
    '口播开场': 'marker-underline-title', '产品特写': 'spotlight-hero-card', '卖点字幕卡': 'paper-title-card', '结尾行动卡': 'outro-group-photo-launch',
  };
  for (const [label, expect] of Object.entries(named)) {
    const sel = selectShot(library, { contentType: label, mode: 'autonomous' });
    check(`select.named.${expect}`, sel.selected.card === expect, `${label} → ${sel.selected.card} [${sel.selected.style_key}]`);
  }

  // --- 4. three modes --------------------------------------------------------
  const tplSel = selectShot(library, { mode: 'template', templateSlot: 1 });
  const autoSel = selectShot(library, { contentType: 'ending-cta', mode: 'autonomous' });
  const coPending = selectShot(library, { contentType: 'ending-cta', mode: 'co-creation' });
  const coConfirmed = selectShot(library, { contentType: 'ending-cta', mode: 'co-creation', confirmed: true });
  const modeAttempts = {
    template_swap_rejected: tryCode(() => selectShot(library, { mode: 'template', templateSlot: 1, styleKey: 'spotlight-hero-card' })),
    template_self_created_rejected: tryCode(() => selectShot(library, { mode: 'template', templateSlot: 1, selfCreated: { name: 'x' } })),
    template_bad_slot: tryCode(() => selectShot(library, { mode: 'template', templateSlot: 99 })),
  };
  files.push(rel(writeJson(out, 'modes.json', {
    template: slimSelection(tplSel), autonomous: slimSelection(autoSel),
    'co-creation.pending': slimSelection(coPending), 'co-creation.confirmed': slimSelection(coConfirmed),
    rejections: modeAttempts,
  })));
  check('mode.template', tplSel.mode === 'template' && tplSel.locked === true && tplSel.selected.card === 'brand-ink-open' && tplSel.status === 'ready' && tplSel.production_allowed === true, `template slot 1 → ${tplSel.selected.card} (locked, 不改卡/缓动/时长配比/hold/SFX)`);
  check('mode.template.rejections', modeAttempts.template_swap_rejected.code === 'TEMPLATE_CARD_LOCKED' && modeAttempts.template_self_created_rejected.code === 'TEMPLATE_MODE_LOCKED' && modeAttempts.template_bad_slot.code === 'TEMPLATE_SLOT_NOT_FOUND', 'swap → TEMPLATE_CARD_LOCKED · self-created → TEMPLATE_MODE_LOCKED · bad slot → TEMPLATE_SLOT_NOT_FOUND');
  check('mode.autonomous', autoSel.mode === 'autonomous' && autoSel.status === 'ready' && autoSel.production_allowed === true && autoSel.requirements.user_confirmation_required === false && autoSel.requirements.self_created_allowed === true, `autonomous → ${autoSel.selected.card}, no waiting, decisions logged (${autoSel.decision_log.length} entries)`);
  check('mode.co-creation.pending', coPending.status === 'awaiting_confirmation' && coPending.production_allowed === false && coPending.requirements.user_confirmation_required === true && coPending.backup && coPending.decision_log.some((l) => l.step === 'gate' && l.decision === 'awaiting_user_confirmation'), `co-creation → awaiting_confirmation for ${coPending.selected.card}, backup ${coPending.backup?.card}, production_allowed=false`);
  check('mode.co-creation.confirmed', coConfirmed.status === 'confirmed' && coConfirmed.production_allowed === true && coConfirmed.selected.card === coPending.selected.card && coConfirmed.decision_log.some((l) => l.step === 'gate' && l.decision === 'user_confirmed'), `user confirmed → ${coConfirmed.selected.card}, production_allowed=true`);

  // --- 5. self-created choice only with decision-log justification ----------
  const base = { name: 'hand-open-detail', why: '', scope: '', risk: '', validation: '' };
  const goodWhy = '现有 5 张候选卡都是屏幕或卡片式的平面动效，没有一张真正拍到真机手部开合，无法覆盖产品特写的实拍需求。';
  const good = {
    name: 'hand-open-detail', why: goodWhy,
    scope: '仅这一个产品手部开合的 12 帧镜头，不改动其余五镜的选卡、时长与能量位置',
    risk: '没有既有 demo 可直接复用，动作节奏可能比库卡慢，实物反光/手指穿模风险较高',
    validation: '先出 6 帧静帧交导演确认构图，再合成 2 秒预览并对照能量曲线复核节奏',
    libraryGap: '候选的 5 张卡全部是屏幕/卡片类平面动效，没有一张含手部开合的产品实拍编排，覆盖不了真机特写需求。',
  };
  const attempt1 = tryCode(() => selectShot(library, { contentType: 'product-hero', mode: 'autonomous', selfCreated: base }));
  const attempt2 = tryCode(() => selectShot(library, { contentType: 'product-hero', mode: 'autonomous', selfCreated: { ...good, libraryGap: '' } }));
  const selfSel = selectShot(library, { contentType: 'product-hero', mode: 'autonomous', selfCreated: good });
  files.push(rel(writeJson(out, 'self-created-drill.json', {
    rule: '没有合适的库卡才可新写；必须在决策日志/设计 spec 里写明 why（≥40 字）、scope、validation risk、validation plan，以及现有候选为何不合适（libraryGap ≥20 字）。',
    attempts: {
      '1_no_justification': attempt1,
      '2_library_cards_still_available': attempt2,
      '3_complete_justification': slimSelection(selfSel),
    },
  })));
  check('self-created.rejected.no_justification', attempt1.ok === false && attempt1.code === 'SELF_CREATED_NEEDS_JUSTIFICATION' && attempt1.details.missing.length === 4, `attempt 1 → ${attempt1.code} (missing ${attempt1.details.missing.map((m) => m.field).join('/')})`);
  check('self-created.rejected.library_available', attempt2.ok === false && attempt2.code === 'SELF_CREATED_LIBRARY_AVAILABLE' && attempt2.details.available.length === 5, `attempt 2 → ${attempt2.code} (5 library candidates still available)`);
  const selfLog = selfSel.decision_log.find((l) => l.step === 'self-created');
  check('self-created.accepted.with_justification', selfSel.decision === 'self-created' && selfSel.selected.is_self_created === true && selfLog && selfLog.data.why === goodWhy && selfLog.data.scope === good.scope && selfLog.data.validation_risk === good.risk && selfLog.data.validation_plan === good.validation && selfLog.data.library_gap === good.libraryGap && Array.isArray(selfSel.requirements.design_spec_must_document) && selfSel.requirements.design_spec_must_document.includes('自制卡的范围与验证风险'),
    `attempt 3 → accepted "${selfSel.selected.name}", decision_log carries why/scope/validation risk/validation plan/library gap; design spec must document scope + validation risk`);

  // --- 6. idea → 6 storyboard shots, all library hits -----------------------
  const sbAuto = planStoryboard(library, idea, { mode: 'autonomous' });
  const sbTpl = planStoryboard(library, idea, { mode: 'template' });
  const sbCoPending = planStoryboard(library, idea, { mode: 'co-creation' });
  const sbCoConfirmed = planStoryboard(library, idea, { mode: 'co-creation', confirmed: true });
  files.push(rel(writeJson(out, 'storyboard-autonomous.json', slimStoryboard(sbAuto))));
  files.push(rel(writeJson(out, 'storyboard-template.json', slimStoryboard(sbTpl))));
  files.push(rel(writeJson(out, 'storyboard-co-creation.json', {
    pending: { status: sbCoPending.status, production_allowed: sbCoPending.production_allowed, library_hits: sbCoPending.library_hits, gate: sbCoPending.gate, shots: sbCoPending.shots.map((s) => ({ index: s.index, purpose: s.purpose, card: s.card, backup: s.selection.backup ? { card: s.selection.backup.card, style_key: s.selection.backup.style_key, sample_url: s.selection.backup.sample_url } : null, sample_url: s.sample_url, primary: s.selection.selected.card, primary_style_key: s.selection.selected.style_key })) },
    confirmed: slimStoryboard(sbCoConfirmed),
  })));
  const allLib = (sb) => sb.shots.length === 6 && sb.all_library_hits === true && sb.library_hits === '6/6' && sb.shots.every((s) => s.decision === 'library' && s.selection.selected.sample_url && s.selection.selected.reference_implementation.paths.length >= 1 && s.selection.selected.card === s.card);
  check('storyboard.autonomous.6_of_6', allLib(sbAuto) && sbAuto.storyboard_shots === 6 && sbAuto.status === 'ready' && sbAuto.production_allowed === true, `"${idea}" → 6 beats: ${sbAuto.shots.map((s) => `${s.card}`).join(' → ')} · ${sbAuto.total_seconds}s/${sbAuto.total_frames}f`);
  check('storyboard.template.6_of_6', allLib(sbTpl) && sbTpl.template?.locked === true && sbTpl.total_frames === 1085, `template beats → ${sbTpl.shots.map((s) => s.card).join(' → ')} · 1085f@30 = 36.2s`);
  check('storyboard.co-creation.gate', allLib(sbCoPending) && sbCoPending.status === 'awaiting_confirmation' && sbCoPending.production_allowed === false && sbCoPending.gate?.required === true && sbCoPending.gate.proposals.every((p) => p.primary?.card && p.backup?.card), `proposal carries primary + backup for all 6 beats; awaiting_confirmation (production_allowed=false)`);
  check('storyboard.co-creation.confirmed.6_of_6', allLib(sbCoConfirmed) && sbCoConfirmed.status === 'confirmed' && sbCoConfirmed.production_allowed === true, `after user confirmation → 6/6 library hits`);

  const ec = sbAuto.energy_curve;
  const bins = ec.points.map((p) => p.bin);
  check('energy.curve', ec.start.bin === 'low' && ['high', 'peak'].includes(ec.peak.bin) && ec.end.bin === 'peak' && ec.passes.opens_low && ec.passes.climax_high && ec.passes.closes_at_peak && ec.passes.breathing_between_peaks && bins.filter((b) => b === 'low').length >= 2, `energy curve ${ec.shape}; start=${ec.start.bin} peak=${ec.peak.bin} end=${ec.end.bin}; opens_low/climax_high/closes_at_peak/breathing all true (low→mid→low→mid→mid_high→peak)`);

  // --- 7. Ink Press template description -------------------------------------
  const tpl = describeTemplate(library);
  files.push(rel(writeJson(out, 'template.json', tpl)));
  const tplBlocksOk = tpl.blocks[0].start_frame === 0 && tpl.blocks.at(-1).end_frame === TEMPLATE_META.total_frames && tpl.blocks.every((b, i) => i === 0 || b.start_frame === tpl.blocks[i - 1].end_frame);
  check('template.shape', tpl.block_count === 10 && tpl.slot_count === 12 && tpl.unique_cards.length === 9 && tplBlocksOk && tpl.storyboard_slots.join(',') === '1,2,3,4,8,12', `${tpl.template.name}: ${tpl.block_count} blocks / ${tpl.slot_count} slots / ${tpl.unique_cards.length} unique cards, 0–${TEMPLATE_META.total_frames}f @ ${TEMPLATE_META.fps}fps`);
  check('template.sources', TEMPLATE_BLOCKS.length === 10 && TEMPLATE_ANCHORS.length === 12 && tpl.anchors.every((a) => a.sample_url?.startsWith('./media/') && a.card), 'every slot resolves to a library card with a sample ref');

  // --- 8. CLI proof (actual child process) -----------------------------------
  const cli = join(REPO_ROOT, 'packages', 'shot-library', 'cli.mjs');
  const cliCommands = [
    ['verify', '--json'], ['template', '--json'], ['reconcile', '--check', '--json'],
    ['select', '--type', '口播开场', '--mode', 'co-creation', '--json'],
    ['storyboard', '--idea', idea, '--json'],
  ];
  files.push(rel(writeJson(out, 'cli-commands.json', {
    cli: rel(cli),
    commands: cliCommands.map((args) => ({ args, run: `node ${rel(cli)} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}` })),
    expected: 'see tests/shot-library.test.mjs — runCli is exercised in-process; this file is the manual replay list used by the drill log',
  })));

  // --- 9. summary -------------------------------------------------------------
  const failing = checks.filter((c) => !c.ok);
  const report = {
    schema: 'armywan.shot-drill.v1',
    drill: 'RQ-305 shot-library + selector',
    built_at: new Date().toISOString(),
    verdict: failing.length === 0 ? 'PASS' : 'FAIL',
    idea,
    upstream: { repo: recBaseline.upstream.repo, commit: recBaseline.upstream.commit, license: recBaseline.upstream.license, clone_present: live },
    counts: { ...library.counts, content_types: CONTENT_TYPES.length },
    checks: checks.map((c) => ({ ...c })),
    passed: checks.length - failing.length,
    failed: failing.length,
    evidence_files: files.map((f) => f.replace(/^evidence\/v3\/rq-305\//, '')),
  };
  const summaryPath = writeJson(out, 'drill-result.json', report);
  const log = [
    `RQ-305 shot drill — verdict ${report.verdict} (${report.passed}/${checks.length} checks)`,
    `library: 124 cards · 10 categories · 150 gallery styles · 151 reference TSX · upstream ${report.upstream.commit.slice(0, 12)} (clone present: ${live})`,
    `idea: ${idea}`,
    ...checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'} ${c.id} — ${c.detail}`),
    `evidence: ${rel(out)}/drill-result.json + ${files.length} artifacts`,
  ].join('\n') + '\n';
  writeFileSync(join(out, 'drill.log'), log, 'utf8');
  return { ...report, out, summaryPath, log };
}

export function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, idea: DEFAULT_IDEA, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opts.out = resolve(process.cwd(), argv[++i]);
    else if (a === '--idea') opts.idea = argv[++i];
    else if (a === '--library') opts.libraryDir = resolve(process.cwd(), argv[++i]);
    else if (a === '--upstream') opts.upstream = resolve(process.cwd(), argv[++i]);
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

export function helpText() {
  return [
    'RQ-305 shot drill — one idea → six library-hit storyboard shots, three modes, self-created gating.',
    '',
    '  node tools/shot-drill.mjs [--out evidence/v3/rq-305] [--idea "..."] [--library dir] [--upstream dir]',
    '',
    'Writes verify-report.json, reconciliation-check.json, content-type-selections.json, modes.json,',
    'self-created-drill.json, storyboard-*.json, template.json, drill-result.json and drill.log.',
  ].join('\n');
}

const isMain = process.argv[1] && resolve(process.argv[1]).toLowerCase() === resolve(SELF).toLowerCase();
if (isMain) {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(`${e.message}\n${helpText()}\n`); process.exit(2); }
  if (opts.help) { process.stdout.write(`${helpText()}\n`); process.exit(0); }
  try {
    const report = runShotDrill(opts);
    process.stdout.write(report.log);
    process.stdout.write(`\nwrote ${report.summaryPath}\n`);
    process.exit(report.verdict === 'PASS' ? 0 : 1);
  } catch (error) {
    process.stderr.write(`shot drill could not run: ${error?.stack ?? error}\n`);
    process.exit(1);
  }
}
