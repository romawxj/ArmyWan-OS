/**
 * ArmyWan-OS v3 / RQ-305 — shot selector.
 *
 *   selectShot(library, request)      → one card for one content type, in one of
 *                                      the three upstream modes:
 *                                        template     Ink Press anchor, locked
 *                                        autonomous   agent decides + logs
 *                                        co-creation  primary+backup proposal,
 *                                                     awaits user storyboard gate
 *   planStoryboard(library, idea, opt) → idea → six beats, every beat resolves to
 *                                      a library card (or a justified self-created
 *                                      card) with a low → … → peak energy curve
 *   describeTemplate(library)        → Ink Press 10 blocks / 12 slots
 *
 * Design rules encoded here (from references/pipeline.md,
 * references/guided-free-creation.md and template/TEMPLATE.md):
 *  - Library-first: self-created cards are rejected unless the request carries a
 *    complete decision-log justification (why / scope / validation risk /
 *    validation plan; plus libraryGap when usable cards exist). Template mode
 *    never allows self-created cards.
 *  - Co-creation never auto-starts production: unconfirmed requests return
 *    `production_allowed: false` and `status: 'awaiting_confirmation'`, together
 *    with a backup card per beat and Gallery preview samples.
 *  - Template mode returns the anchor card for the requested Ink Press slot and
 *    lists the invariants that must not change.
 *  - Variety: a card already used in the film is deprioritised
 *    ("一种手法只当一次主角").
 */
import { ENERGY_LEVELS, ShotLibraryError } from './card-parser.mjs';
import { getCard, indexLibrary } from './library.mjs';
import {
  CONTENT_TYPES,
  CONTENT_TYPE_BY_ID,
  MODES,
  REFERENCE_ENERGY_ARC,
  STORYBOARD_BEATS,
  SUPPORTED_MODES,
  TEMPLATE_ANCHOR_BY_SLOT,
  TEMPLATE_ANCHORS,
  TEMPLATE_BLOCKS,
  TEMPLATE_META,
  TEMPLATE_STORYBOARD_SLOTS,
  inferContentType,
  resolveContentType,
} from './taxonomy.mjs';

export const SEL_SCHEMA = 'armywan.shot-selection.v1';
export const SB_SCHEMA = 'armywan.shot-storyboard.v1';

const MIN_LEN = { name: 2, why: 40, scope: 8, risk: 8, validation: 8, libraryGap: 20 };

function round(n) {
  return Math.round(n * 1000) / 1000;
}

function labelOf(library, category) {
  return library.categories.find((c) => c.id === category)?.label ?? category;
}

function assertMode(mode) {
  if (!SUPPORTED_MODES.includes(mode)) {
    throw new ShotLibraryError('INVALID_MODE', `unknown shot mode "${mode}" (supported: ${SUPPORTED_MODES.join(', ')})`, {
      mode,
      supported: SUPPORTED_MODES,
    });
  }
}

function energyTargetOf(request) {
  let target = request.energyTarget;
  if (request.energy != null) {
    if (!(request.energy in ENERGY_LEVELS)) {
      throw new ShotLibraryError('INVALID_ENERGY', `energy "${request.energy}" is not one of: ${Object.keys(ENERGY_LEVELS).join(', ')}`);
    }
    target = ENERGY_LEVELS[request.energy];
  }
  if (target != null && (typeof target !== 'number' || target < 0 || target > 1)) {
    throw new ShotLibraryError('INVALID_ENERGY', 'energyTarget must be a number in [0, 1]');
  }
  return target ?? null;
}

/**
 * Pick the gallery style + energy reading for a card. `hint.variant` is an
 * upstream A/B/C variant letter (only for cards whose 能量 string is a variant
 * set); `hint.style` is an explicit gallery style key (for multi-style cards
 * with a single energy reading). Falls back to the first style / first variant.
 */
function pickStyle(card, hint = {}) {
  const styles = card.styles ?? [];
  if (!styles.length) {
    throw new ShotLibraryError('CARD_NO_SAMPLES', `card ${card.name} has no gallery styles/samples`);
  }
  let style = styles[0];
  let variant = null;
  const variants = card.energy.variants ?? null;
  if (variants && variants.length) {
    if (hint.variant) {
      variant = variants.find((v) => v.key === hint.variant) ?? null;
      if (!variant) {
        throw new ShotLibraryError('VARIANT_NOT_FOUND', `card ${card.name} has no variant "${hint.variant}" (has: ${variants.map((v) => v.key).join(', ')})`);
      }
    } else if (hint.style) {
      const idx = styles.findIndex((s) => s.key === hint.style);
      if (idx === -1) throw new ShotLibraryError('STYLE_KEY_NOT_FOUND', `card ${card.name} has no style "${hint.style}"`);
      variant = variants[idx] ?? variants[0];
      style = styles[idx];
    } else {
      variant = variants[0];
      style = styles[0];
    }
    if (hint.style && !hint.variant) {
      const found = styles.find((s) => s.key === hint.style);
      if (!found) throw new ShotLibraryError('STYLE_KEY_NOT_FOUND', `card ${card.name} has no style "${hint.style}"`);
      style = found;
    } else if (hint.variant && !hint.style) {
      const idx = variants.indexOf(variant);
      style = styles[idx] ?? styles[0];
    }
    return {
      style,
      energy: {
        raw: card.energy.raw,
        level: variant.level ?? card.energy.level,
        score: typeof variant.score === 'number' ? variant.score : card.energy.score,
        shape: null,
        from: null,
        to: null,
        curve: false,
        variant_key: variant.key,
        variant_raw: variant.raw,
      },
    };
  }
  if (hint.style) {
    const found = styles.find((s) => s.key === hint.style);
    if (!found) throw new ShotLibraryError('STYLE_KEY_NOT_FOUND', `card ${card.name} has no style "${hint.style}"`);
    style = found;
  }
  if (hint.variant) {
    // A single-variant letter is tolerated only when it matches the default variant.
    const only = variants?.[0];
    if (!only || only.key !== hint.variant) {
      throw new ShotLibraryError('VARIANT_NOT_FOUND', `card ${card.name} has no variants (energy: ${card.energy.raw})`);
    }
  }
  const e = card.energy;
  return {
    style,
    energy: {
      raw: e.raw,
      level: e.level,
      score: e.score,
      shape: e.shape ?? null,
      from: e.from ?? null,
      to: e.to ?? null,
      curve: e.level === 'curve',
      variant_key: null,
      variant_raw: null,
    },
  };
}

function energyBinOf(score) {
  if (score == null) return 'na';
  if (score <= 0.3) return 'low';
  if (score <= 0.45) return 'mid_low';
  if (score <= 0.65) return 'mid';
  if (score <= 0.8) return 'mid_high';
  if (score <= 0.92) return 'high';
  return 'peak';
}

/**
 * Validate a self-created card request. Returns a clean record or throws
 * SELF_CREATED_NEEDS_JUSTIFICATION listing the missing fields.
 */
function validateSelfCreated(selfCreated, { available, template = false }) {
  if (template) {
    throw new ShotLibraryError('TEMPLATE_MODE_LOCKED', '模板复刻模式不允许新写镜头：Ink Press 的 12 个 slot 已锁定卡片，只换素材/文案/坐标。', {
      mode: 'template',
      remedy: '改用 autonomous 或 co-creation 模式，或在模板 slot 内换卡（需同步改 template/TEMPLATE.md）。',
    });
  }
  if (!selfCreated || typeof selfCreated !== 'object') {
    throw new ShotLibraryError('SELF_CREATED_NEEDS_JUSTIFICATION', '自行新写镜头必须提供 selfCreated 决策日志理由。', {
      required: Object.keys(MIN_LEN),
    });
  }
  const missing = [];
  for (const [field, min] of Object.entries(MIN_LEN)) {
    if (field === 'libraryGap') continue;
    const v = selfCreated[field];
    if (typeof v !== 'string' || v.trim().length < min) {
      missing.push({ field, min_chars: min, got: typeof v === 'string' ? v.trim().length : 0 });
    }
  }
  if (missing.length) {
    throw new ShotLibraryError(
      'SELF_CREATED_NEEDS_JUSTIFICATION',
      `自行新写镜头必须在决策日志里写明：${missing.map((m) => m.field).join('、')}（why ≥ ${MIN_LEN.why} 字符，说明现有卡为什么不能服务；scope/risk/validation ≥ ${MIN_LEN.scope} 字符）。`,
      { missing, required: MIN_LEN, rule: 'self-created choice only with decision-log justification (why + scope + validation risk + validation plan)' },
    );
  }
  if (available.length > 0) {
    const gap = typeof selfCreated.libraryGap === 'string' ? selfCreated.libraryGap.trim() : '';
    if (gap.length < MIN_LEN.libraryGap) {
      throw new ShotLibraryError(
        'SELF_CREATED_LIBRARY_AVAILABLE',
        `库里仍有 ${available.length} 张可用候选卡（${available.map((c) => c.card).join('、')}）；必须先选库卡。若坚持新写，请在 selfCreated.libraryGap 里写清这些卡为什么不合适（≥ ${MIN_LEN.libraryGap} 字符）。`,
        { available: available.map((c) => c.card), rule: '没有合适卡才可新写；必须在设计 spec 说明范围与验证风险' },
      );
    }
  }
  return {
    name: selfCreated.name.trim(),
    why: selfCreated.why.trim(),
    scope: selfCreated.scope.trim(),
    risk: selfCreated.risk.trim(),
    validation: selfCreated.validation.trim(),
    libraryGap: typeof selfCreated.libraryGap === 'string' ? selfCreated.libraryGap.trim() : '',
    based_on: typeof selfCreated.basedOn === 'string' ? selfCreated.basedOn.trim() : null,
  };
}

function buildSelectedFromCard(library, card, picked, candidate) {
  return {
    decision: 'library',
    is_self_created: false,
    card: card.name,
    name: card.name,
    category: card.category,
    category_label: labelOf(library, card.category),
    file: card.file,
    style_key: picked.style.key,
    style_label: picked.style.label,
    sample_url: picked.style.media_url,
    sample_media_type: picked.style.media_type,
    energy: picked.energy,
    energy_raw: card.energy.raw,
    duration: {
      seconds: card.duration.seconds,
      frames: card.duration.frames ?? null,
      raw: card.duration.raw,
    },
    reference_implementation: {
      paths: card.reference_implementation.paths,
      links: card.reference_implementation.links,
    },
    source_url: card.source_url,
    gallery_source: card.gallery_source,
    why: candidate?.why ?? '',
    role: candidate?.role ?? 'preferred',
  };
}

function rankCandidates(library, type, request, energyTarget) {
  const byName = indexLibrary(library);
  const used = Array.isArray(request.used) ? request.used : [];
  const exclude = new Set(Array.isArray(request.exclude) ? request.exclude : []);
  const prefer = Array.isArray(request.prefer) ? request.prefer : [];
  const scanned = [];
  for (const cand of type.candidates) {
    const card = byName.get(cand.card);
    if (!card) {
      throw new ShotLibraryError('TAXONOMY_CARD_MISSING', `taxonomy candidate "${cand.card}" (content type ${type.id}) is not in the shot library`);
    }
    const picked = pickStyle(card, { style: cand.style, variant: cand.variant });
    let score = cand.role === 'preferred' ? 100 : 72;
    if (energyTarget != null && picked.energy.score != null) {
      const fit = Math.max(0, 1 - Math.abs(picked.energy.score - energyTarget) / 0.6);
      score += fit * 15;
    }
    if (used.includes(cand.card)) score -= 30;
    const pi = prefer.indexOf(cand.card);
    if (pi >= 0) score += 1000 - pi;
    scanned.push({
      card: cand.card,
      role: cand.role,
      score: round(score),
      eligible: !exclude.has(cand.card),
      why: cand.why,
      style_key: picked.style.key,
      energy: picked.energy,
      _picked: picked,
      _candidate: cand,
      _index: scanned.length,
      _excluded: exclude.has(cand.card),
      _used: used.includes(cand.card),
    });
  }
  const all = [...scanned].sort((a, b) => b.score - a.score || a._index - b._index);
  const eligible = all.filter((c) => c.eligible);
  const publicView = (c) => ({
    card: c.card,
    role: c.role,
    score: c.score,
    eligible: c.eligible,
    why: c.why,
    style_key: c.style_key,
    energy: c.energy,
    already_used: c._used,
  });
  return {
    all: all.map(publicView),
    eligible: eligible.map(publicView),
    eligibleRaw: eligible,
    excluded: all.filter((c) => !c.eligible).map((c) => c.card),
    considered: scanned.length,
    used: [...used],
  };
}

function templateSelection(library, request, type, logs) {
  const slotIn = request.templateSlot != null ? Number(request.templateSlot) : null;
  let anchor = null;
  if (slotIn != null) {
    anchor = TEMPLATE_ANCHOR_BY_SLOT[slotIn] ?? null;
    if (!anchor) {
      throw new ShotLibraryError('TEMPLATE_SLOT_NOT_FOUND', `Ink Press has no template slot ${request.templateSlot} (valid: 1–${TEMPLATE_ANCHORS.length})`, {
        slot: request.templateSlot,
        valid_slots: TEMPLATE_ANCHORS.map((a) => a.slot),
      });
    }
    if (type && !anchor.content_types.includes(type.id)) {
      throw new ShotLibraryError(
        'TEMPLATE_SLOT_MISMATCH',
        `Ink Press slot ${slotIn} is "${anchor.card}" (${anchor.content_types.join(' / ')}), not content type "${type.id}". 模板 slot 已锁定，不能换卡。`,
        { slot: slotIn, anchor: anchor.card, allowed_content_types: anchor.content_types, requested: type.id },
      );
    }
  } else {
    if (!type) {
      throw new ShotLibraryError('CONTENT_TYPE_REQUIRED', 'selectShot needs request.contentType (or request.templateSlot in template mode)');
    }
    const matches = TEMPLATE_ANCHORS.filter((a) => a.content_types.includes(type.id));
    if (!matches.length) {
      throw new ShotLibraryError(
        'TEMPLATE_CONTENT_TYPE_UNMAPPED',
        `Ink Press 模板没有为内容类型 "${type.id}"（${type.label}）锚定卡片；模板复刻请改用 templateSlot（1–${TEMPLATE_ANCHORS.length}）选模板内的 slot，或切到 autonomous / co-creation 模式。`,
        { content_type: type.id, template_slots: TEMPLATE_ANCHORS.map((a) => ({ slot: a.slot, card: a.card })) },
      );
    }
    anchor = matches[0];
    if (matches.length > 1) {
      logs.push({
        step: 'template-anchor',
        decision: 'first-match',
        detail: `"${type.label}" 在 Ink Press 有 ${matches.length} 个 slot（${matches.map((m) => m.slot).join(', ')}），默认取最先出现的 slot ${anchor.slot}；指定 templateSlot 可选后面出现的同一卡。`,
        data: { matches: matches.map((m) => m.slot) },
      });
    }
  }
  const card = getCard(library, anchor.card);
  let picked;
  try {
    picked = pickStyle(card, { style: request.styleKey ?? request.style, variant: request.variant });
  } catch (err) {
    if (err instanceof ShotLibraryError) {
      throw new ShotLibraryError('TEMPLATE_CARD_LOCKED', `模板 slot ${anchor.slot} 锁定为 "${anchor.card}"（${card.styles.map((s) => s.key).join(', ')}）；不能替换成别的卡。`, {
        slot: anchor.slot,
        card: anchor.card,
        cause: err.code,
      });
    }
    throw err;
  }
  const selected = buildSelectedFromCard(library, card, picked, {
    role: 'preferred',
    why: `Ink Press slot ${anchor.slot}（block ${anchor.block}，${anchor.start_frame}–${anchor.end_frame}f，${anchor.seconds}s）锚定 "${anchor.card}"；模板复刻不改卡。`,
  });
  logs.push({
    step: 'template-anchor',
    decision: 'locked',
    detail: `模板复刻：Ink Press block ${anchor.block} / slot ${anchor.slot} → ${anchor.card}（${anchor.start_frame}–${anchor.end_frame}f，${anchor.seconds}s，${anchor.scene}）。只换素材、文案、坐标；不改缓动、时长配比、hold 与 SFX 钉帧结构。`,
    data: { block: anchor.block, slot: anchor.slot, card: anchor.card, frames: [anchor.start_frame, anchor.end_frame], scene: anchor.scene },
  });
  const template = {
    name: TEMPLATE_META.name,
    style: TEMPLATE_META.style,
    block: anchor.block,
    slot: anchor.slot,
    order: anchor.order,
    start_frame: anchor.start_frame,
    end_frame: anchor.end_frame,
    seconds: anchor.seconds,
    scene: anchor.scene,
    phase: anchor.phase,
    shared_block: anchor.shared_block,
    note: anchor.note,
    locked: true,
    invariants: TEMPLATE_META.invariants,
  };
  return {
    selected,
    backup: null,
    template,
    candidateScan: {
      considered: 1,
      eligible: 1,
      ranked: [{ card: card.name, role: 'preferred', score: 100, eligible: true, why: selected.why, style_key: picked.style.key, energy: picked.energy, already_used: false }],
      excluded: [],
      used: [],
    },
    logEntry: { step: 'selection', decision: 'library', detail: `锁定模板锚点 ${card.name}（style ${picked.style.key}，能量 ${picked.energy.raw}）。`, data: { card: card.name, style_key: picked.style.key } },
  };
}

/**
 * Select one shot card. See file header for mode semantics.
 *
 * @param {object} library  result of loadLibrary()
 * @param {object} request  { contentType, mode='autonomous', templateSlot?, energy?,
 *                            variant?, style?, prefer?, exclude?, used?,
 *                            confirmed?, beat?, selfCreated?, now? }
 */
export function selectShot(library, request = {}) {
  if (!library || !Array.isArray(library.cards)) {
    throw new ShotLibraryError('LIBRARY_REQUIRED', 'selectShot(library, request) needs a loaded shot library');
  }
  const mode = request.mode ?? 'autonomous';
  assertMode(mode);
  const modeDef = MODES[mode];
  const energyTarget = energyTargetOf(request);
  const logs = [];
  const input = request.contentType;
  let type = resolveContentType(input);
  if (!type && typeof input === 'string' && input.trim() && !request.selfCreated) {
    const inferred = inferContentType(input);
    if (inferred) {
      type = CONTENT_TYPE_BY_ID[inferred];
      logs.push({
        step: 'content-type',
        decision: 'inferred',
        detail: `输入 "${input}" 不是标准内容类型 id/label，按关键词推断为 ${type.id}（${type.label}）。`,
        data: { input, inferred: type.id },
      });
    } else {
      throw new ShotLibraryError('UNKNOWN_CONTENT_TYPE', `unknown content type "${input}". Supported: ${CONTENT_TYPES.map((t) => `${t.id}（${t.label}）`).join('、')}`, {
        input,
        supported: CONTENT_TYPES.map((t) => t.id),
      });
    }
  }
  if (type && !(logs.length && logs[0].step === 'content-type')) {
    logs.push({
      step: 'content-type',
      decision: 'resolved',
      detail: `内容类型 ${type.id}（${type.label}）：${type.purpose}`,
      data: { content_type: type.id, label: type.label, input: input ?? null },
    });
  }
  logs.push({
    step: 'mode-gate',
    decision: mode,
    detail: `${modeDef.label}：${modeDef.summary}`,
    data: { mode, authority: modeDef.authority, requires_user_confirmation: modeDef.requires_user_confirmation },
  });

  // --- template mode: locked anchor, never self-created ---------------------
  if (mode === 'template') {
    if (request.selfCreated) {
      // validateSelfCreated throws TEMPLATE_MODE_LOCKED
      validateSelfCreated(request.selfCreated, { available: [], template: true });
    }
    const t = templateSelection(library, request, type, logs);
    const awaiting = false;
    return {
      schema: SEL_SCHEMA,
      mode,
      mode_label: modeDef.label,
      decision_authority: modeDef.authority,
      status: 'ready',
      production_allowed: true,
      decision: 'library',
      content_type: type ? { id: type.id, label: type.label, purpose: type.purpose } : null,
      content_type_input: input ?? null,
      beat: request.beat ?? null,
      selection_route: 'template',
      locked: true,
      selected: t.selected,
      backup: null,
      candidates: t.candidateScan.ranked,
      candidate_scan: { considered: t.candidateScan.considered, eligible: t.candidateScan.eligible, excluded: t.candidateScan.excluded, already_used: t.candidateScan.used },
      self_created: null,
      template: t.template,
      decision_log: [...logs, t.logEntry],
      requirements: {
        user_confirmation_required: false,
        confirmation_gate: null,
        design_spec_must_document: ['模板替换映射：素材/文案/坐标（逐 slot）', 'hold 帧预算保持不变（字标 ≥30f；批量收尾 ≥15f）'],
        self_created_allowed: false,
        awaiting,
        template_locked: true,
      },
    };
  }

  // --- non-template modes ---------------------------------------------------
  let scan = null;
  if (type) scan = rankCandidates(library, type, request, energyTarget);
  const eligible = scan ? scan.eligibleRaw : [];
  logs.push({
    step: 'candidate-scan',
    decision: eligible.length ? 'library-candidates' : (type ? 'none-eligible' : 'no-library-fallback'),
    detail: type
      ? `按内容类型 ${type.id} 扫描 ${scan.considered} 张候选卡：可用 ${eligible.length} 张${scan.excluded.length ? `，被 exclude ${scan.excluded.join('、')}` : ''}${scan.used.length ? `；本片已用 ${scan.used.join('、')}（重复主角扣分）` : ''}。`
      : `"${input}" 不在内容类型分类里：按规则只能走 self-created 并补全决策日志理由。`,
    data: {
      content_type: type?.id ?? null,
      considered: scan?.considered ?? 0,
      eligible: eligible.map((c) => ({ card: c.card, role: c.role, score: c.score, style_key: c.style_key })),
      excluded: scan?.excluded ?? [],
      used: scan?.used ?? [],
    },
  });

  let selfCreated = null;
  if (request.selfCreated) {
    selfCreated = validateSelfCreated(request.selfCreated, { available: eligible });
    logs.push({
      step: 'self-created',
      decision: 'self-created',
      detail: `自行新写镜头 "${selfCreated.name}"：库存 ${type ? eligible.length : 0} 张可用候选仍选择新写。理由：${selfCreated.why}`,
      data: {
        name: selfCreated.name,
        why: selfCreated.why,
        scope: selfCreated.scope,
        validation_risk: selfCreated.risk,
        validation_plan: selfCreated.validation,
        library_gap: selfCreated.libraryGap || null,
        based_on: selfCreated.based_on,
        design_spec_must_document: ['新写范围（scope）', '验证风险（validation risk）'],
      },
    });
  }

  if (!selfCreated && eligible.length === 0) {
    if (!type) {
      throw new ShotLibraryError('UNKNOWN_CONTENT_TYPE', `unknown content type "${input}" and no selfCreated justification supplied.`, {
        input,
        supported: CONTENT_TYPES.map((t) => t.id),
      });
    }
    throw new ShotLibraryError('NO_ELIGIBLE_SHOT', `content type "${type.id}" has no eligible candidate left (excluded: ${scan.excluded.join(', ') || 'none'}). Un-exclude one or supply a justified selfCreated card.`, {
      content_type: type.id,
      excluded: scan.excluded,
    });
  }

  const awaiting = mode === 'co-creation' && request.confirmed !== true;

  if (selfCreated) {
    const selected = {
      decision: 'self-created',
      is_self_created: true,
      card: null,
      name: selfCreated.name,
      category: 'self-created',
      category_label: '自制（新写）',
      file: null,
      style_key: null,
      style_label: null,
      sample_url: null,
      sample_media_type: null,
      energy: { raw: 'n/a（自制卡，尚未测能量）', level: 'na', score: null, shape: null, from: null, to: null, curve: false, variant_key: null, variant_raw: null },
      energy_raw: 'n/a（自制卡，尚未测能量）',
      duration: { seconds: null, frames: null, raw: 'not measured' },
      reference_implementation: { paths: [], links: [] },
      source_url: null,
      gallery_source: null,
      why: selfCreated.why,
      role: 'self-created',
      scope: selfCreated.scope,
      validation_risk: selfCreated.risk,
      validation_plan: selfCreated.validation,
      based_on: selfCreated.based_on,
      library_gap: selfCreated.libraryGap || null,
    };
    logs.push({
      step: 'selection',
      decision: 'self-created',
      detail: `选择自制镜头 "${selfCreated.name}"；决策日志已记录 why/scope/validation risk/validation plan。设计 spec 必须写明范围与验证风险。`,
      data: { name: selfCreated.name },
    });
    const gateLog = coCreationGateLog(mode, awaiting, request, selected, null);
    if (gateLog) logs.push(gateLog);
    const requirements = baseRequirements(mode, modeDef, awaiting, request, null);
    requirements.design_spec_must_document = [...requirements.design_spec_must_document, '自制卡的范围与验证风险'];
    return {
      schema: SEL_SCHEMA,
      mode,
      mode_label: modeDef.label,
      decision_authority: modeDef.authority,
      status: awaiting ? 'awaiting_confirmation' : (mode === 'co-creation' ? 'confirmed' : 'ready'),
      production_allowed: !awaiting,
      decision: 'self-created',
      content_type: type ? { id: type.id, label: type.label, purpose: type.purpose } : null,
      content_type_input: input ?? null,
      beat: request.beat ?? null,
      selection_route: 'self-created',
      locked: false,
      selected,
      backup: null,
      candidates: scan ? scan.eligible : [],
      candidate_scan: { considered: scan?.considered ?? 0, eligible: scan?.eligible.length ?? 0, excluded: scan?.excluded ?? [], already_used: scan?.used ?? [] },
      self_created: selfCreated,
      template: null,
      decision_log: logs,
      requirements,
    };
  }

  // --- choose the highest ranked eligible library card ----------------------
  let chosen = eligible[0];
  const hintStyle = request.styleKey ?? request.style ?? null;
  const hintVariant = request.variant ?? null;
  if (hintStyle || hintVariant) {
    // An explicit style/variant hint steers to the highest-ranked eligible card that actually has it.
    const matches = (c) => {
      const cd = getCard(library, c.card);
      if (hintStyle && !(cd.styles ?? []).some((s) => s.key === hintStyle)) return false;
      if (hintVariant && !(cd.energy.variants ?? []).some((v) => v.key === hintVariant)) return false;
      return true;
    };
    const pickedCand = eligible.find(matches);
    if (!pickedCand) {
      throw new ShotLibraryError('STYLE_HINT_NOT_FOUND', `没有可用的候选卡带有所请求的 style/variant（style=${hintStyle ?? '—'}，variant=${hintVariant ?? '—'}）。可用候选：${eligible.map((c) => c.card).join('、')}。`, {
        content_type: type.id,
        style: hintStyle,
        variant: hintVariant,
        eligible: eligible.map((c) => ({ card: c.card, styles: getCard(library, c.card).styles.map((s) => s.key), variants: (getCard(library, c.card).energy.variants ?? []).map((v) => v.key) })),
      });
    }
    chosen = pickedCand;
    chosen._picked = pickStyle(getCard(library, chosen.card), { style: hintStyle ?? undefined, variant: hintVariant ?? undefined });
    logs.push({
      step: 'style-hint',
      decision: 'explicit-style',
      detail: `按请求的 style/variant 提示 ${hintStyle ? `style=${hintStyle}` : ''}${hintStyle && hintVariant ? ' / ' : ''}${hintVariant ? `variant=${hintVariant}` : ''} 定位到候选卡 ${chosen.card}（${chosen._picked.style.key}）。`,
      data: { style: hintStyle, variant: hintVariant, card: chosen.card, style_key: chosen._picked.style.key },
    });
  }
  const card = getCard(library, chosen.card);
  const selected = buildSelectedFromCard(library, card, chosen._picked, chosen._candidate);
  let backup = null;
  const backupCand = eligible.find((c) => c.card !== chosen.card) ?? null;
  if (mode === 'co-creation' && backupCand) {
    const b = backupCand;
    const bCard = getCard(library, b.card);
    backup = buildSelectedFromCard(library, bCard, b._picked, b._candidate);
  }
  logs.push({
    step: 'selection',
    decision: 'library',
    detail: `选卡 ${card.name}（style ${selected.style_key}，能量 ${selected.energy.raw}${chosen._candidate.variant ? `，variant ${chosen._candidate.variant}` : ''}）；${chosen._candidate.role === 'preferred' ? '首选卡' : '备选卡接管'}：${chosen._candidate.why}`,
    data: {
      card: card.name,
      category: card.category,
      style_key: selected.style_key,
      role: chosen._candidate.role,
      score: chosen.score,
      energy: selected.energy,
      energy_target: energyTarget,
      already_used: chosen._used,
    },
  });
  const gateLog = coCreationGateLog(mode, awaiting, request, selected, backup);
  if (gateLog) logs.push(gateLog);

  return {
    schema: SEL_SCHEMA,
    mode,
    mode_label: modeDef.label,
    decision_authority: modeDef.authority,
    status: awaiting ? 'awaiting_confirmation' : (mode === 'co-creation' ? 'confirmed' : 'ready'),
    production_allowed: !awaiting,
    decision: 'library',
    content_type: type ? { id: type.id, label: type.label, purpose: type.purpose } : null,
    content_type_input: input ?? null,
    beat: request.beat ?? null,
    selection_route: 'library',
    locked: false,
    selected,
    backup,
    candidates: scan.eligible.map((c) => ({ card: c.card, role: c.role, score: c.score, eligible: c.eligible, why: c.why, style_key: c.style_key, energy: c.energy, already_used: c.already_used })),
    candidate_scan: { considered: scan.considered, eligible: scan.eligible.length, excluded: scan.excluded, already_used: scan.used },
    self_created: null,
    template: null,
    decision_log: logs,
    requirements: baseRequirements(mode, modeDef, awaiting, request, backup),
  };
}

function coCreationGateLog(mode, awaiting, request, primary, backup) {
  if (mode !== 'co-creation') return null;
  if (awaiting) {
    return {
      step: 'gate',
      decision: 'awaiting_user_confirmation',
      detail: `共同创作：已备好首选卡 ${primary.name}${backup ? ` + 备选卡 ${backup.name}` : ''}；在用户确认"${MODES['co-creation'].gate}"（分镜表 + 设计 spec）之前不进入素材采集与制作，production_allowed=false。`,
      data: {
        gate: MODES['co-creation'].gate,
        production_allowed: false,
        proposals: [
          { role: 'primary', card: primary.name, style_key: primary.style_key, sample_url: primary.sample_url },
          ...(backup ? [{ role: 'backup', card: backup.name, style_key: backup.style_key, sample_url: backup.sample_url }] : []),
        ],
      },
    };
  }
  return {
    step: 'gate',
    decision: 'user_confirmed',
    detail: '共同创作：用户已在"分镜确认（制作放行）"确认（request.confirmed=true），进入阶段 4 素材采集与制作。',
    data: { gate: MODES['co-creation'].gate, production_allowed: true },
  };
}

function baseRequirements(mode, modeDef, awaiting, request, backup) {
  const req = {
    mode,
    user_confirmation_required: modeDef.requires_user_confirmation && awaiting,
    confirmation_gate: modeDef.requires_user_confirmation ? modeDef.gate : null,
    design_spec_must_document: ['能量曲线与帧级时间轴（阶段3）', '镜头卡 → 参考实现 demo TSX 的映射'],
    self_created_allowed: modeDef.self_created_allowed,
    awaiting,
    template_locked: false,
  };
  if (mode === 'co-creation' && awaiting) {
    req.confirmation = {
      gate: modeDef.gate,
      required: true,
      production_allowed: false,
      question: '请确认分镜表与设计 spec（含每镜首选卡/备选卡与 Gallery 预览）；确认后才进入素材采集与制作。',
      approve_with: '再次调用 selectShot / planStoryboard，传入 confirmed: true（需要用户明确同意）',
    };
  }
  return req;
}

/**
 * Energy curve over resolved shots. Accepts either selection results (with
 * `.selected.energy`) or plain `{ index, card, energy }` records.
 */
export function buildEnergyCurve(entries) {
  if (!Array.isArray(entries)) throw new ShotLibraryError('ENERGY_CURVE_INPUT', 'buildEnergyCurve expects an array');
  const points = entries.map((e, i) => {
    const en = e.energy ?? e.selected?.energy ?? {};
    const score = typeof en.score === 'number' ? en.score : null;
    return {
      index: e.index ?? i + 1,
      shot: e.purpose ?? e.beat ?? e.shot ?? null,
      card: e.card ?? e.selected?.card ?? e.selected?.name ?? null,
      level: en.level ?? null,
      bin: energyBinOf(score),
      score,
      shape: en.shape ?? null,
      curve: en.shape ? { shape: en.shape, from: en.from ?? null, to: en.to ?? null } : null,
      raw: en.raw ?? '',
      variant_key: en.variant_key ?? null,
    };
  });
  const scored = points.filter((p) => p.score != null);
  const first = scored[0] ?? null;
  let peak = null;
  for (const p of scored) if (!peak || p.score > peak.score) peak = p;
  const last = scored[scored.length - 1] ?? null;
  const breathing = points.filter((p, i) => i > 0 && p.score != null && p.score <= 0.3).map((p) => p.index);
  return {
    schema: 'armywan.shot-energy-curve.v1',
    points,
    levels: points.map((p) => p.bin),
    shape: points.map((p) => p.bin).join('→'),
    start: first ? { index: first.index, card: first.card, score: first.score, bin: first.bin } : null,
    peak: peak ? { index: peak.index, card: peak.card, score: peak.score, bin: peak.bin } : null,
    end: last ? { index: last.index, card: last.card, score: last.score, bin: last.bin } : null,
    breathing_slots: breathing,
    passes: {
      opens_low: first != null && first.score <= 0.35,
      climax_high: peak != null && peak.score >= 0.9,
      closes_at_peak: last != null && last.score >= 0.9,
      breathing_between_peaks: breathing.length >= 1,
    },
    hold_budget: { ...REFERENCE_ENERGY_ARC.hold_rules },
    reference_arc: {
      source: REFERENCE_ENERGY_ARC.source,
      segments: REFERENCE_ENERGY_ARC.segments,
      breathing_rule: REFERENCE_ENERGY_ARC.breathing_rule,
    },
  };
}

function templateBeats(library) {
  return TEMPLATE_STORYBOARD_SLOTS.map((slot, i) => {
    const anchor = TEMPLATE_ANCHOR_BY_SLOT[slot];
    const card = getCard(library, anchor.card);
    const energy = card.energy.score ?? null;
    return {
      index: i + 1,
      purpose: `${anchor.phase} · ${anchor.note}`,
      content_type: anchor.content_types[0] ?? null,
      template_slot: slot,
      energy_target: energy,
      proposed_seconds: anchor.seconds,
      proposed_frames: anchor.end_frame - anchor.start_frame,
      note: anchor.shared_block ? `与同一 block 的另一张卡共享 ${anchor.start_frame}–${anchor.end_frame}f（${anchor.seconds}s）；模板全片共 ${TEMPLATE_META.total_frames}f / ${TEMPLATE_META.total_seconds}s。` : anchor.note,
      timing: { block: anchor.block, start_frame: anchor.start_frame, end_frame: anchor.end_frame, seconds: anchor.seconds, shared_block: anchor.shared_block },
    };
  });
}

/**
 * Idea → six-beat storyboard. Every beat calls selectShot; in template mode the
 * beats are Ink Press slots 1,2,3,4,8,12.
 *
 * @param {object} library
 * @param {string} idea  product/brief phrase; used as the storyboard's brief
 * @param {object} options { mode='autonomous', confirmed?, used?, exclude?, prefer?, now? }
 */
export function planStoryboard(library, idea, options = {}) {
  if (!library || !Array.isArray(library.cards)) {
    throw new ShotLibraryError('LIBRARY_REQUIRED', 'planStoryboard(library, idea, options) needs a loaded shot library');
  }
  if (typeof idea !== 'string' || idea.trim().length < 4) {
    throw new ShotLibraryError('IDEA_REQUIRED', '需要一句产品 idea / brief（≥ 4 字符）来推导六镜分镜。', { got: typeof idea === 'string' ? idea : typeof idea });
  }
  const mode = options.mode ?? 'autonomous';
  assertMode(mode);
  const ideaText = idea.trim();
  const confirmed = options.confirmed === true;
  const used = Array.isArray(options.used) ? [...options.used] : [];
  const exclude = Array.isArray(options.exclude) ? options.exclude : [];
  const prefer = Array.isArray(options.prefer) ? options.prefer : [];

  const beats = mode === 'template' ? templateBeats(library) : STORYBOARD_BEATS.map((b) => ({ ...b }));
  const shots = [];
  const decisionLog = [];
  for (const beat of beats) {
    const req = {
      contentType: beat.content_type ?? undefined,
      mode,
      energyTarget: beat.energy_target ?? undefined,
      confirmed: mode === 'co-creation' ? confirmed : undefined,
      beat: beat.purpose,
      used,
      exclude,
      prefer,
      templateSlot: beat.template_slot,
    };
    const selection = selectShot(library, req);
    if (selection.selected.decision === 'library') used.push(selection.selected.card);
    shots.push({
      index: beat.index,
      purpose: beat.purpose,
      content_type: beat.content_type,
      content_type_label: selection.content_type?.label ?? null,
      energy_target: beat.energy_target ?? (beat.energy ? ENERGY_LEVELS[beat.energy] : null),
      proposed_seconds: beat.proposed_seconds ?? beat.seconds ?? null,
      proposed_frames: beat.proposed_frames ?? beat.frames ?? null,
      note: beat.note ?? null,
      timing: beat.timing ?? null,
      template: selection.template ?? null,
      card: selection.selected.card,
      style_key: selection.selected.style_key,
      sample_url: selection.selected.sample_url,
      energy: selection.selected.energy,
      decision: selection.decision,
      selection,
    });
    for (const l of selection.decision_log) decisionLog.push({ shot: beat.index, ...l });
    if (selection.self_created) decisionLog.push({ shot: beat.index, step: 'self-created-requirement', decision: 'record', detail: `shot ${beat.index} 使用自制卡 "${selection.self_created.name}"：设计 spec 必须写明范围与验证风险。`, data: { scope: selection.self_created.scope, validation_risk: selection.self_created.risk } });
  }

  const curve = buildEnergyCurve(shots.map((s) => ({ index: s.index, purpose: s.purpose, card: s.card, energy: s.energy, selected: s.selection.selected })));
  const libraryShots = shots.filter((s) => s.decision === 'library');
  const selfShots = shots.filter((s) => s.decision === 'self-created');
  const awaiting = mode === 'co-creation' && !confirmed;
  const isTemplate = mode === 'template';
  const totalSeconds = isTemplate ? TEMPLATE_META.total_seconds : round(shots.reduce((n, s) => n + (s.proposed_seconds ?? 0), 0));
  const totalFrames = isTemplate ? TEMPLATE_META.total_frames : shots.reduce((n, s) => n + (s.proposed_frames ?? 0), 0);

  const result = {
    schema: SB_SCHEMA,
    idea: ideaText,
    mode,
    mode_label: MODES[mode].label,
    decision_authority: MODES[mode].authority,
    status: awaiting ? 'awaiting_confirmation' : (mode === 'co-creation' ? 'confirmed' : 'ready'),
    production_allowed: !awaiting,
    storyboard_shots: shots.length,
    all_library_hits: libraryShots.length === shots.length,
    library_hits: `${libraryShots.length}/${shots.length}`,
    self_created_shots: selfShots.length,
    total_seconds: totalSeconds,
    total_frames: totalFrames,
    timing_note: isTemplate
      ? `Ink Press 全片 ${TEMPLATE_META.total_frames}f@${TEMPLATE_META.fps}fps=${TEMPLATE_META.total_seconds}s；本表取 6 个模板 beat（slot ${TEMPLATE_STORYBOARD_SLOTS.join(', ')}），前两镜共享 block 1；完整 10 block / 12 slot 见 describeTemplate()。`
      : `六镜建议时长合计 ${totalSeconds}s / ${totalFrames}f（30fps），可在设计 spec 里按总时长等比伸缩。`,
    shots,
    library_sources: shots.map((s) => ({
      shot: s.index,
      purpose: s.purpose,
      card: s.card,
      file: s.selection.selected.file,
      reference_paths: s.selection.selected.reference_implementation?.paths ?? [],
      style_key: s.style_key,
      sample_url: s.sample_url,
      energy: s.energy,
      decision: s.decision,
    })),
    energy_curve: curve,
    gate: awaiting
      ? {
          gate: MODES['co-creation'].gate,
          required: true,
          production_allowed: false,
          question: '以上 6 镜分镜（含每镜首选卡 + 备选卡、Gallery 预览、能量曲线与设计 spec）是否确认？确认后才进入素材采集与制作。',
          approve_with: 'planStoryboard(library, idea, { mode: "co-creation", confirmed: true })，需要用户明确同意',
          proposals: shots.map((s) => ({
            shot: s.index,
            purpose: s.purpose,
            primary: { card: s.selection.selected.card, style_key: s.selection.selected.style_key, sample_url: s.selection.selected.sample_url },
            backup: s.selection.backup ? { card: s.selection.backup.card, style_key: s.selection.backup.style_key, sample_url: s.selection.backup.sample_url } : null,
          })),
        }
      : null,
    template: isTemplate
      ? { name: TEMPLATE_META.name, style: TEMPLATE_META.style, slots: TEMPLATE_STORYBOARD_SLOTS, total_blocks: TEMPLATE_BLOCKS.length, locked: true, invariants: TEMPLATE_META.invariants }
      : null,
    decision_log: decisionLog,
    requirements: {
      mode,
      user_confirmation_required: awaiting,
      confirmation_gate: mode === 'co-creation' ? MODES['co-creation'].gate : null,
      self_created_allowed: MODES[mode].self_created_allowed,
      design_spec_must_document: ['能量曲线与帧级时间轴', '每镜选卡/换卡理由与参考实现', ...(selfShots.length ? ['自制卡的范围与验证风险'] : [])],
      hold_rules: { ...REFERENCE_ENERGY_ARC.hold_rules },
      awaiting,
    },
  };
  return result;
}

/** Describe the Ink Press template: 10 blocks → 12 slots, enriched with library refs. */
export function describeTemplate(library) {
  if (!library || !Array.isArray(library.cards)) {
    throw new ShotLibraryError('LIBRARY_REQUIRED', 'describeTemplate(library) needs a loaded shot library');
  }
  const anchorView = (a) => {
    const card = getCard(library, a.card);
    return {
      ...a,
      category: card.category,
      file: card.file,
      style_key: card.styles[0]?.key ?? null,
      sample_url: card.styles[0]?.media_url ?? null,
      energy: card.energy,
    };
  };
  const anchors = TEMPLATE_ANCHORS.map(anchorView);
  return {
    schema: 'armywan.shot-template.v1',
    template: { ...TEMPLATE_META },
    blocks: TEMPLATE_BLOCKS.map((b) => ({
      ...b,
      card_refs: b.cards.map((name) => {
        const card = getCard(library, name);
        return { card: name, file: card.file, style_key: card.styles[0]?.key ?? null, sample_url: card.styles[0]?.media_url ?? null, energy: card.energy };
      }),
    })),
    anchors,
    unique_cards: [...new Set(anchors.map((a) => a.card))],
    slot_count: anchors.length,
    block_count: TEMPLATE_BLOCKS.length,
    storyboard_slots: [...TEMPLATE_STORYBOARD_SLOTS],
  };
}

/** Consistency check for taxonomy ↔ library and template anchors. */
export function validateTaxonomy(library) {
  const checks = [];
  const errors = [];
  const check = (id, ok, detail) => {
    checks.push({ id, ok: Boolean(ok), detail });
    if (!ok) errors.push(`${id}: ${detail}`);
  };
  const byName = indexLibrary(library);
  for (const t of CONTENT_TYPES) {
    const missing = t.candidates.filter((c) => !byName.has(c.card)).map((c) => c.card);
    check(`type.${t.id}.cards`, missing.length === 0, missing.length ? `missing cards: ${missing.join(', ')}` : `${t.candidates.length} candidates present`);
    const pref = t.candidates.filter((c) => c.role === 'preferred');
    check(`type.${t.id}.preferred`, pref.length === 1, `preferred: ${pref.map((p) => p.card).join(', ') || 'none'}`);
    let badHint = [];
    for (const c of t.candidates) {
      const card = byName.get(c.card);
      if (!card) continue;
      if (c.style && !card.styles.some((s) => s.key === c.style)) badHint.push(`${c.card} style ${c.style}`);
      if (c.variant && !(card.energy.variants ?? []).some((v) => v.key === c.variant)) badHint.push(`${c.card} variant ${c.variant}`);
    }
    check(`type.${t.id}.hints`, badHint.length === 0, badHint.length ? badHint.join('; ') : 'style/variant hints valid');
  }
  check('content_types.unique', new Set(CONTENT_TYPES.map((t) => t.id)).size === CONTENT_TYPES.length, `${CONTENT_TYPES.length} content types`);
  check('template.slots_sequential', TEMPLATE_ANCHORS.every((a, i) => a.slot === i + 1), `${TEMPLATE_ANCHORS.length} slots`);
  check('template.cards_exist', TEMPLATE_ANCHORS.every((a) => byName.has(a.card)), [...new Set(TEMPLATE_ANCHORS.map((a) => a.card))].join(', '));
  const lastBlock = TEMPLATE_BLOCKS[TEMPLATE_BLOCKS.length - 1];
  check('template.frames_cover_total', TEMPLATE_BLOCKS[0].start_frame === 0 && lastBlock.end_frame === TEMPLATE_META.total_frames && TEMPLATE_BLOCKS.every((b, i) => i === 0 || b.start_frame === TEMPLATE_BLOCKS[i - 1].end_frame), `${TEMPLATE_BLOCKS[0].start_frame}–${lastBlock.end_frame}f / ${TEMPLATE_META.total_frames}f`);
  check('template.storyboard_slots_exist', TEMPLATE_STORYBOARD_SLOTS.every((s) => Boolean(TEMPLATE_ANCHOR_BY_SLOT[s])), TEMPLATE_STORYBOARD_SLOTS.join(', '));
  check('storyboard.beats', STORYBOARD_BEATS.length === 6 && STORYBOARD_BEATS.every((b) => Boolean(resolveContentType(b.content_type))), `${STORYBOARD_BEATS.length} beats, all content types resolve`);
  check('modes', SUPPORTED_MODES.join(',') === 'template,autonomous,co-creation', SUPPORTED_MODES.join(', '));
  return { ok: errors.length === 0, checks, errors };
}
