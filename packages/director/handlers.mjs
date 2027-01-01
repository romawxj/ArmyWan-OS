// Seven deterministic, local, harmless stage handlers for the director pipeline.
// Each handler is a pure-ish function of its inputs and frozen clock: given the
// same run record it returns the same artifact, decision log and files (no
// timestamps from wall-clock time, no randomness, no network, no paid calls).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_STAGE_TOOLS,
  STAGE_INDEX,
  STAGE_CLOCK_STEP_MS,
  STAGES,
} from './constants.mjs';
import { DirectorError, ERROR_CODES } from './errors.mjs';
import { auditCitations } from './citation.mjs';
import { localHypotheses, localKnowledgeCards } from './fixtures.mjs';
import { sha256Bytes } from './hashing.mjs';
import { pipelineSelectionDecision } from './pipelines.mjs';
import { estimateCost, getTool } from './tools.mjs';

// ---------------------------------------------------------------------------
// small deterministic helpers
// ---------------------------------------------------------------------------

export function stageTimestamp(spec, stage) {
  const index = STAGE_INDEX[stage];
  if (index === undefined) throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `unknown stage "${stage}"`);
  return new Date(Date.parse(spec.clock_start) + index * STAGE_CLOCK_STEP_MS).toISOString();
}

const round3 = (value) => Math.round(value * 1000) / 1000;
const pad2 = (value) => String(value).padStart(2, '0');

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** Split text into at most maxLines lines of at most maxChars characters each. */
export function wrapText(text, maxChars, maxLines = 3) {
  const chars = Array.from(String(text));
  const lines = [];
  for (let index = 0; index < chars.length && lines.length < maxLines; index += maxChars) {
    lines.push(chars.slice(index, index + maxChars).join(''));
  }
  if (chars.length > maxChars * maxLines) {
    const last = Array.from(lines[maxLines - 1]);
    lines[maxLines - 1] = `${last.slice(0, Math.max(1, last.length - 1)).join('')}…`;
  }
  return lines;
}

const ACCENTS = ['#2dd4bf', '#fbbf24', '#f472b6', '#60a5fa', '#a78bfa', '#34d399'];
const ACCENTS_DEEP = ['#0d9488', '#b45309', '#be185d', '#1d4ed8', '#6d28d9', '#047857'];

/** Deterministic original SVG card for one scene. No timestamps, ids, or random values. */
export function renderCardSvg(scene, index, total) {
  const accent = ACCENTS[index % ACCENTS.length];
  const accentDeep = ACCENTS_DEEP[index % ACCENTS_DEEP.length];
  const headlineLines = wrapText(scene.asset_spec.headline, 12, 2);
  const sublineLines = wrapText(scene.asset_spec.subline, 26, 2);
  const headlineY = headlineLines.length === 1 ? 330 : 300;
  const headlineSvg = headlineLines.map((line, lineIndex) =>
    `<text x="96" y="${headlineY + lineIndex * 84}" font-size="68" font-weight="700" fill="#f8fafc" font-family="'Microsoft YaHei','Noto Sans SC',sans-serif">${escapeXml(line)}</text>`).join('\n  ');
  const sublineY = headlineY + (headlineLines.length - 1) * 84 + 86;
  const sublineSvg = sublineLines.map((line, lineIndex) =>
    `<text x="100" y="${sublineY + lineIndex * 44}" font-size="30" fill="#cbd5e1" font-family="'Microsoft YaHei','Noto Sans SC',sans-serif">${escapeXml(line)}</text>`).join('\n  ');
  const energyWidth = Math.round(40 + scene.energy * 220);
  const motifX = 980 + (index % 2) * 40;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720" role="img" aria-label="ArmyWan local card">',
    '  <defs>',
    `    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="${accentDeep}"/></linearGradient>`,
    `    <radialGradient id="glow" cx="0.82" cy="0.18" r="0.6"><stop offset="0" stop-color="${accent}" stop-opacity="0.38"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>`,
    '  </defs>',
    '  <rect width="1280" height="720" fill="url(#bg)"/>',
    '  <rect width="1280" height="720" fill="url(#glow)"/>',
    `  <circle cx="${motifX}" cy="188" r="148" fill="none" stroke="${accent}" stroke-opacity="0.45" stroke-width="2"/>`,
    `  <circle cx="${motifX}" cy="188" r="104" fill="none" stroke="${accent}" stroke-opacity="0.28" stroke-width="2"/>`,
    `  <circle cx="${motifX}" cy="188" r="60" fill="${accent}" fill-opacity="0.16"/>`,
    `  <text x="96" y="112" font-size="24" font-weight="600" letter-spacing="3" fill="${accent}" font-family="'Segoe UI',Arial,sans-serif">ARMYWAN · DIRECTOR PIPELINE</text>`,
    `  <text x="1184" y="112" text-anchor="end" font-size="24" font-weight="600" fill="#e2e8f0" font-family="'Segoe UI',Arial,sans-serif">${pad2(index + 1)} / ${pad2(total)}</text>`,
    `  ${headlineSvg}`,
    `  ${sublineSvg}`,
    '  <rect x="100" y="596" width="300" height="10" rx="5" fill="#ffffff" fill-opacity="0.10"/>',
    `  <rect x="100" y="596" width="${energyWidth}" height="10" rx="5" fill="${accent}"/>`,
    `  <text x="100" y="634" font-size="20" fill="#94a3b8" font-family="'Segoe UI',Arial,sans-serif">${escapeXml(scene.scene_id)} · ${escapeXml(scene.title)}</text>`,
    `  <text x="1184" y="634" text-anchor="end" font-size="20" fill="#94a3b8" font-family="'Segoe UI',Arial,sans-serif">${scene.start_s.toFixed(1)}s – ${scene.end_s.toFixed(1)}s · local svg_card</text>`,
    '</svg>',
    '',
  ].join('\n');
}

/** Deterministic original SVG contact sheet used as the local compose preview. */
export function renderContactSheetSvg({ topic, timeline, headlineByScene }) {
  const width = 1400;
  const rows = Math.max(1, Math.ceil(timeline.length / 2));
  const height = 168 + rows * 380 + 40;
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="ArmyWan storyboard preview">`,
    '  <defs>',
    '    <linearGradient id="page" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#020617"/><stop offset="1" stop-color="#111827"/></linearGradient>',
    '  </defs>',
    `  <rect width="${width}" height="${height}" fill="url(#page)"/>`,
    '  <text x="70" y="72" font-size="22" font-weight="600" letter-spacing="3" fill="#5eead4" font-family="\'Segoe UI\',Arial,sans-serif">ARMYWAN · STORYBOARD PREVIEW</text>',
    `  <text x="70" y="126" font-size="40" font-weight="700" fill="#f8fafc" font-family="'Microsoft YaHei','Noto Sans SC',sans-serif">${escapeXml(topic)}</text>`,
    `  <text x="${width - 70}" y="126" text-anchor="end" font-size="22" fill="#94a3b8" font-family="'Segoe UI',Arial,sans-serif">${timeline.length} scenes · ${timeline[timeline.length - 1]?.end_s?.toFixed(1) ?? '0.0'}s · local compose</text>`,
  ];
  timeline.forEach((entry, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = 70 + col * 640;
    const y = 168 + row * 380;
    const accent = ACCENTS[index % ACCENTS.length];
    const accentDeep = ACCENTS_DEEP[index % ACCENTS_DEEP.length];
    const headline = headlineByScene.get(entry.scene_id) ?? entry.scene_id;
    const lines = wrapText(headline, 14, 2);
    parts.push(
      `  <rect x="${x}" y="${y}" width="620" height="352" rx="22" fill="#0f172a" stroke="#1e293b" stroke-width="2"/>`,
      `  <rect x="${x}" y="${y}" width="620" height="8" rx="4" fill="${accent}"/>`,
      `  <rect x="${x + 24}" y="${y + 30}" width="150" height="92" rx="12" fill="${accentDeep}" fill-opacity="0.55"/>`,
      `  <text x="${x + 99}" y="${y + 92}" text-anchor="middle" font-size="46" font-weight="700" fill="#f8fafc" font-family="'Segoe UI',Arial,sans-serif">${String(entry.order).padStart(2, '0')}</text>`,
      `  <text x="${x + 196}" y="${y + 68}" font-size="22" font-weight="600" fill="${accent}" font-family="'Segoe UI',Arial,sans-serif">${escapeXml(entry.scene_id)} · ${entry.start_s.toFixed(1)}s – ${entry.end_s.toFixed(1)}s</text>`,
      `  <text x="${x + 196}" y="${y + 102}" font-size="18" fill="#94a3b8" font-family="'Segoe UI',Arial,sans-serif">${escapeXml(entry.asset_id)} · ${escapeXml(entry.asset_sha256.slice(0, 12))}…</text>`,
      ...lines.map((line, lineIndex) =>
        `  <text x="${x + 28}" y="${y + 190 + lineIndex * 48}" font-size="36" font-weight="700" fill="#f1f5f9" font-family="'Microsoft YaHei','Noto Sans SC',sans-serif">${escapeXml(line)}</text>`),
      `  <text x="${x + 28}" y="${y + 306}" font-size="20" fill="#94a3b8" font-family="'Segoe UI',Arial,sans-serif">${escapeXml((entry.sentence_ids ?? []).join(' · '))}</text>`,
    );
  });
  parts.push('</svg>', '');
  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// stage 1: research
// ---------------------------------------------------------------------------

function validId(value, pattern) {
  return typeof value === 'string' && pattern.test(value);
}

export function researchHandler(ctx) {
  const cards = ctx.knowledgeCards ?? localKnowledgeCards();
  const hypothesesIn = ctx.hypotheses ?? localHypotheses();
  const problems = [];
  if (!Array.isArray(cards) || cards.length < 3) problems.push('at least three local knowledge cards are required');
  const seenIds = new Set();
  for (const card of cards ?? []) {
    if (!card || typeof card !== 'object') { problems.push('card must be an object'); continue; }
    if (!validId(card.id, /^[A-Za-z][A-Za-z0-9._-]{1,47}$/) || card.id === 'hypothesis') {
      problems.push(`card id "${card.id}" is not a valid knowledge source ID`);
    }
    if (seenIds.has(card.id)) problems.push(`duplicate card id "${card.id}"`);
    seenIds.add(card.id);
    if (typeof card.title !== 'string' || card.title.length < 2) problems.push(`${card.id}: title missing`);
    if (typeof card.body !== 'string' || card.body.length < 8) problems.push(`${card.id}: body missing`);
    if (typeof card.url !== 'string' || card.url.length < 4) problems.push(`${card.id}: url missing`);
    if (typeof card.publisher !== 'string' || card.publisher.length === 0) problems.push(`${card.id}: publisher missing`);
    if (typeof card.channel !== 'string' || card.channel.length === 0) problems.push(`${card.id}: channel missing`);
    if (Number.isNaN(Date.parse(card.retrieved_at ?? ''))) problems.push(`${card.id}: retrieved_at missing`);
    for (const fact of card.facts ?? []) {
      if (!validId(fact.id, /^fact-[0-9]{2}$/)) problems.push(`${card.id}: fact id "${fact.id}" invalid`);
      if (typeof fact.text !== 'string' || fact.text.length < 8) problems.push(`${card.id}/${fact.id}: fact text too short`);
    }
  }
  const totalFacts = (cards ?? []).reduce((sum, card) => sum + (card.facts?.length ?? 0), 0);
  if (totalFacts < 3) problems.push('at least three research facts are required');
  if (problems.length > 0) {
    throw new DirectorError(ERROR_CODES.RESEARCH_INPUT_INVALID, `research input invalid: ${problems[0]}`, { problems });
  }

  const timestamp = stageTimestamp(ctx.spec, 'research');
  const sources = cards.map((card) => ({
    id: card.id,
    title: card.title,
    publisher: card.publisher,
    channel: card.channel,
    url: card.url,
    retrieved_at: card.retrieved_at,
    ...(card.valid_until ? { valid_until: card.valid_until } : {}),
    content_hash: sha256Bytes(Buffer.from(card.body, 'utf8')),
  }));
  const facts = cards.flatMap((card) => card.facts.map((fact) => ({
    id: fact.id,
    source_id: card.id,
    text: fact.text,
    confidence: typeof fact.confidence === 'number' ? fact.confidence : 0.9,
  })));
  const sourceIds = cards.map((card) => card.id);
  const angles = [
    {
      id: 'angle-01',
      title: '证据链优先：从提案到断点续跑的完整走查',
      summary: '按流水线的先后顺序讲清三件事：七段一步不跳、先估后花且人审开门、每句事实挂来源且断点可恢复。',
      source_ids: sourceIds,
    },
    {
      id: 'angle-02',
      title: '快剪速览：一条零成本的本地故事板是怎么来的',
      summary: '把镜头对准零付费、零外呼的本地 SVG 制作路径，强调可检查与可恢复，适合作为 45 秒导览。',
      source_ids: sourceIds.slice(0, Math.max(1, Math.min(2, sourceIds.length))),
    },
  ].filter((angle) => angle.source_ids.length > 0);
  const hypotheses = hypothesesIn.map((hypothesis) => ({ ...hypothesis }));

  const artifact = {
    schema: 'armywan.director.research-brief.v1',
    run_id: ctx.runId,
    topic: ctx.spec.topic,
    audience: ctx.spec.audience,
    researched_at: timestamp,
    angles,
    sources,
    facts,
    hypotheses,
  };

  const decisions = [
    pipelineSelectionDecision({
      registry: ctx.pipelineRegistry,
      pipelineId: ctx.spec.pipeline_id,
      timestamp,
    }),
    {
      id: 'dec-research-01',
      stage: 'research',
      subject: '选择本次讲解的叙事角度',
      alternatives: [
        {
          id: 'angle-01',
          label: '证据链优先',
          summary: '沿七段先后顺序讲清可检查、先估后花、事实挂来源与断点可恢复，四点都有本地卡片支撑。',
        },
        {
          id: 'angle-02',
          label: '快剪速览',
          summary: '只讲零成本本地故事板路径，钩子更短，但恢复机制与审批门的细节会被压缩。',
        },
      ],
      selected: 'angle-01',
      confidence: 0.86,
      rationale: '创始人第一次看这条流水线，最需要先看到每条承诺都能被审计；angle-01 能把三张卡片上的四个机制串成一条线，再留一个可复查的问题作结尾。',
      cost: { usd: 0, kind: 'free_local', note: `${cards.length} local cards, ${totalFacts} facts, 0 network calls` },
      timestamp,
    },
  ];
  return { artifact, decisions };
}

// ---------------------------------------------------------------------------
// stage 2: proposal (founder-facing, upfront estimate, approval gate)
// ---------------------------------------------------------------------------

export function proposalHandler(ctx) {
  const research = ctx.inputs.research;
  if (!research) throw new DirectorError(ERROR_CODES.RUN_INVALID, 'proposal requires the research artifact');
  const timestamp = stageTimestamp(ctx.spec, 'proposal');
  const pipeline = ctx.pipeline;
  const estimate = estimateCost(ctx.toolRegistry, ctx.stageTools, { targetDurationS: pipeline.target_duration_s });
  const budgetCap = ctx.spec.budget_cap_usd;
  const withinBudget = estimate.total_usd <= budgetCap;
  if (!withinBudget) {
    throw new DirectorError(
      ERROR_CODES.BUDGET_EXCEEDED,
      `estimated $${estimate.total_usd} exceeds budget cap $${budgetCap}; proposal is not allowed to spend`,
      { estimated_total_usd: estimate.total_usd, budget_cap_usd: budgetCap },
    );
  }
  const lineItems = estimate.lines.map((line) => {
    const tool = getTool(ctx.toolRegistry, line.tool_id);
    const quantity = Math.max(1, Math.round(line.quantity));
    const unitCost = tool.paid ? tool.estimated_cost_usd : 0;
    return {
      stage: line.stage,
      tool_id: line.tool_id,
      quantity,
      unit_cost_usd: unitCost,
      subtotal_usd: Number((unitCost * quantity).toFixed(6)),
      paid: line.paid,
    };
  });
  const paidCalls = lineItems.filter((line) => line.paid).length;
  const externalCalls = estimate.lines.filter((line) => getTool(ctx.toolRegistry, line.tool_id)?.requires_network).length;

  const conceptOptions = [
    {
      id: 'opt-evidence-first',
      title: '证据链优先版：七段流水线的一次完整走查',
      hook: '如果内容制作在第五步被中断，第二天还能拿到逐字节相同的产物吗？',
      angle: research.angles[0]?.id ?? 'angle-01',
      format: `${pipeline.target_duration_s} 秒 / ${pipeline.scene_count} 场景 / 本地原创 SVG 卡片 + 故事板预览`,
      estimated_cost_usd: 0,
      risk: 'low',
      tradeoff: '节奏平稳、信息密度较高，娱乐性弱于快剪版本；需要观众跟住四个概念。',
    },
    {
      id: 'opt-quick-take',
      title: '快剪速览版：一分钟看懂七段顺序',
      hook: '七个阶段，哪一步都不能跳。',
      angle: research.angles[1]?.id ?? 'angle-01',
      format: `${pipeline.target_duration_s} 秒 / 本地原创 SVG 卡片 + 故事板预览`,
      estimated_cost_usd: 0,
      risk: 'medium',
      tradeoff: '更快进入结论，但事实引用、审批门与恢复机制的细节只能一笔带过，验收证据也少。',
    },
  ];
  const selectedOption = conceptOptions[0];

  const artifact = {
    schema: 'armywan.director.proposal.v1',
    run_id: ctx.runId,
    pipeline_id: pipeline.id,
    title: `《${research.topic}》${pipeline.target_duration_s} 秒本地故事板提案`,
    created_at: timestamp,
    founder_summary:
      `本提案把「${research.topic}」做成一期 ${pipeline.target_duration_s} 秒的本地故事板讲解：${pipeline.scene_count} 个场景、${pipeline.sentence_count} 句旁白，全部来自 ${research.sources.length} 张本地知识卡与本地原创 SVG 卡片。` +
      `估算总成本 $${estimate.total_usd.toFixed(2)}，付费调用 ${paidCalls} 次，外部调用 ${externalCalls} 次。` +
      '提案阶段是最后一个免费出口：只有您明确批准这个范围，流水线才会进入脚本与后续阶段；不批准则不产生任何费用，也不会写任何后续产物。',
    concept_options: conceptOptions,
    selected_option_id: selectedOption.id,
    selection_rationale:
      '选择证据链优先版：它按七段的真实顺序展开，每一句事实都能回指本地知识卡，结尾落在可复现的哈希问题上；快剪版更短，但会牺牲审批门和恢复机制的说明，不符合这次“可检查、可恢复”的验收目标。',
    cost_estimate: {
      currency: 'USD',
      line_items: lineItems,
      estimated_total_usd: estimate.total_usd,
      budget_cap_usd: budgetCap,
      within_budget: withinBudget,
      paid_calls: paidCalls,
      external_calls: externalCalls,
    },
    execution_plan: estimate.lines.map((line, index) => ({
      order: index + 1,
      stage: line.stage,
      tool_id: line.tool_id,
      output: `artifacts/${line.stage}.json`,
      cost_usd: line.usd,
    })),
    approval: { required: true, status: 'pending', requested_from: 'founder', gate: 'proposal' },
    stop_conditions: [
      '创始人不批准提案：停在 proposal，不进入 script，不产生任何费用。',
      '预检估算成本超过预算上限：不启动任何阶段（先估后花）。',
      '任一选定工具不可用、需要付费或需要外网：预检失败，不运行。',
      '任一阶段产物不满足 schema、或决策日志缺少六个审计字段：不写 checkpoint。',
      '脚本存在未标 hypothesis 的无来源事实句：引用审计失败并停止。',
      'QA 验收失败：给出 rework_to 阶段并以非零退出码结束。',
    ],
  };

  const decisions = [
    {
      id: 'dec-proposal-01',
      stage: 'proposal',
      subject: '在进入脚本前选定一个概念方案并向创始人报价',
      alternatives: [
        { id: 'opt-evidence-first', label: conceptOptions[0].title, summary: '事实链完整，四张卡片全部用到，风险低；需要跟随四个概念。' },
        { id: 'opt-quick-take', label: conceptOptions[1].title, summary: '钩子更短、节奏更快，但会压缩引用与恢复机制的说明，风险中。' },
      ],
      selected: 'opt-evidence-first',
      confidence: 0.82,
      rationale: '验收要求可检查、可恢复；证据链优先版让每个机制都有事实句和来源支撑，并且报价为 $0，创始人无需为一次验证付费。',
      cost: { usd: estimate.total_usd, kind: 'estimated_paid', note: `7 local tools, cap $${budgetCap}, ${paidCalls} paid / ${externalCalls} external` },
      timestamp,
    },
  ];
  return { artifact, decisions };
}

// ---------------------------------------------------------------------------
// stage 3: script
// ---------------------------------------------------------------------------

const SCRIPT_PLAN = [
  { id: 's-01', role: 'hook', kind: 'hypothesis', text: '如果一次内容制作在第五步被中断，第二天还能拿到逐字节相同的产物吗？' },
  { id: 's-02', role: 'body', kind: 'fact', factId: 'fact-01' },
  { id: 's-03', role: 'body', kind: 'fact', factId: 'fact-03' },
  { id: 's-04', role: 'body', kind: 'fact', factId: 'fact-04' },
  { id: 's-05', role: 'body', kind: 'fact', factId: 'fact-05' },
  { id: 's-06', role: 'body', kind: 'fact', factId: 'fact-06' },
  { id: 's-07', role: 'body', kind: 'fact', factId: 'fact-07' },
  { id: 's-08', role: 'cta', kind: 'hypothesis', text: '所以下次开工前先问一句：在任意一步被杀之后，这一步的产物哈希还复现得出来吗？' },
];

// Durations in tenths of a second; must add up to the pipeline target (450 = 45.0s).
const SCRIPT_DURATION_TENTHS = [40, 65, 60, 50, 60, 45, 65, 65];

export function scriptHandler(ctx) {
  const { research, proposal } = ctx.inputs;
  if (!research) throw new DirectorError(ERROR_CODES.SCRIPT_INPUT_INVALID, 'script requires the research artifact');
  if (!proposal) throw new DirectorError(ERROR_CODES.SCRIPT_INPUT_INVALID, 'script requires the approved proposal artifact');
  const timestamp = stageTimestamp(ctx.spec, 'script');
  const factById = new Map(research.facts.map((fact) => [fact.id, fact]));
  const sourceIds = new Set(research.sources.map((source) => source.id));
  const target = ctx.pipeline.target_duration_s ?? 45;
  const plan = ctx.scriptPlan ?? SCRIPT_PLAN;
  const tenths = ctx.scriptDurations ?? SCRIPT_DURATION_TENTHS;
  if (plan.length !== tenths.length) {
    throw new DirectorError(ERROR_CODES.SCRIPT_INPUT_INVALID, 'script plan and duration weights must have the same length');
  }
  let cursor = 0;
  const sentences = plan.map((entry, index) => {
    const startTenth = cursor;
    cursor += tenths[index];
    const start = round3(startTenth / 10);
    const end = round3(cursor / 10);
    if (entry.kind === 'hypothesis') {
      if (!entry.text || entry.text.length < 4) {
        throw new DirectorError(ERROR_CODES.SCRIPT_INPUT_INVALID, `${entry.id}: hypothesis sentence needs text`);
      }
      return { id: entry.id, role: entry.role, kind: 'hypothesis', text: entry.text, start_s: start, end_s: end, source_id: 'hypothesis' };
    }
    const fact = factById.get(entry.factId);
    if (!fact) {
      throw new DirectorError(ERROR_CODES.CITATION_UNRESOLVED, `${entry.id}: fact "${entry.factId}" does not exist in research`);
    }
    if (!sourceIds.has(fact.source_id)) {
      throw new DirectorError(ERROR_CODES.CITATION_UNRESOLVED, `${entry.id}: fact "${fact.id}" points to unknown source "${fact.source_id}"`);
    }
    return {
      id: entry.id,
      role: entry.role,
      kind: 'fact',
      text: fact.text,
      start_s: start,
      end_s: end,
      source_id: fact.source_id,
      fact_id: fact.id,
    };
  });
  const totalDuration = round3(cursor / 10);
  if (totalDuration !== target) {
    throw new DirectorError(ERROR_CODES.SCRIPT_INPUT_INVALID, `script duration ${totalDuration}s does not match pipeline target ${target}s`);
  }

  const draft = { sentences };
  const audit = auditCitations(draft, research);
  if (audit.errors.length > 0) {
    throw new DirectorError(
      audit.coverage < 1 ? ERROR_CODES.CITATION_COVERAGE_BELOW_100 : ERROR_CODES.CITATION_UNRESOLVED,
      `script citation audit failed: ${audit.errors[0]}`,
      { errors: audit.errors, coverage: audit.coverage },
    );
  }

  const artifact = {
    schema: 'armywan.director.script.v1',
    run_id: ctx.runId,
    title: `《${research.topic}》旁白脚本`,
    selected_option_id: proposal.selected_option_id,
    target_duration_s: target,
    written_at: timestamp,
    sentences,
    citation_summary: audit.summary,
  };

  const decisions = [
    {
      id: 'dec-script-01',
      stage: 'script',
      subject: '确定事实句的引用策略',
      alternatives: [
        { id: 'cite-source-and-fact', label: '知识来源 + 事实双锚', summary: '事实句同时写 source_id 与 fact_id，验收时可反查到具体知识卡和具体事实。' },
        { id: 'cite-source-only', label: '只写知识来源 ID', summary: '实现最简单，但同一张卡片上的多条事实无法区分。' },
        { id: 'mark-everything-hypothesis', label: '全部标为假设', summary: '规避引用审计，但等于放弃事实性，验收不可接受。' },
      ],
      selected: 'cite-source-and-fact',
      confidence: 0.95,
      rationale: '事实句必须能反查到卡片；带 fact_id 后，QA 可以验证每句文本就是 research.facts 中那条事实的原文，避免“来源在但句子被改写”的假引用。',
      cost: { usd: 0, kind: 'free_local', note: 'local composition, 0 network calls' },
      timestamp,
    },
  ];
  return { artifact, decisions };
}

// ---------------------------------------------------------------------------
// stage 4: scene_plan
// ---------------------------------------------------------------------------

const SCENE_BLUEPRINTS = [
  {
    title: '七段可检查',
    visual: '深色底 + 青色环形光晕，右上角 01/04 页码，大标题两行，底部能量条 0.70',
    energy: 0.7,
    asset_spec: { kind: 'svg_card', headline: '七段顺序，一步不跳', subline: '每段都有技能 / schema / 决策日志' },
  },
  {
    title: '先估后花',
    visual: '琥珀色强调条，02/04 页码，标题下方一条“预算上限”示意线，能量条 0.55',
    energy: 0.55,
    asset_spec: { kind: 'svg_card', headline: '先估后花，人审开门', subline: '提案 + 预算上限，批准后才动工' },
  },
  {
    title: '事实挂来源',
    visual: '粉色强调，03/04 页码，标题旁一条来源连线意象，能量条 0.65',
    energy: 0.65,
    asset_spec: { kind: 'svg_card', headline: '每句事实都有出处', subline: 'source ID 或 hypothesis，覆盖率 100%' },
  },
  {
    title: '断点续跑',
    visual: '蓝色强调，04/04 页码，哈希链式圆点示意，能量条 0.80',
    energy: 0.8,
    asset_spec: { kind: 'svg_card', headline: '断点续跑，哈希一致', subline: 'checkpoint 哈希链，恢复后逐字节相同' },
  },
];

export function scenePlanHandler(ctx) {
  const script = ctx.inputs.script;
  if (!script) throw new DirectorError(ERROR_CODES.SCENE_PLAN_INPUT_INVALID, 'scene_plan requires the script artifact');
  const timestamp = stageTimestamp(ctx.spec, 'scene_plan');
  const sentences = script.sentences;
  if (!Array.isArray(sentences) || sentences.length < 4) {
    throw new DirectorError(ERROR_CODES.SCENE_PLAN_INPUT_INVALID, 'scene_plan needs at least four script sentences');
  }
  // Guard: sentence timeline must be contiguous from 0.
  let expectedStart = 0;
  for (const sentence of sentences) {
    if (Math.abs(sentence.start_s - expectedStart) > 1e-9) {
      throw new DirectorError(ERROR_CODES.SCENE_PLAN_INPUT_INVALID, `script sentence ${sentence.id} starts at ${sentence.start_s}s, expected ${expectedStart}s`);
    }
    if (!(sentence.end_s > sentence.start_s)) {
      throw new DirectorError(ERROR_CODES.SCENE_PLAN_INPUT_INVALID, `script sentence ${sentence.id} has non-positive duration`);
    }
    expectedStart = sentence.end_s;
  }

  const perScene = 2;
  const scenes = [];
  for (let offset = 0, sceneNumber = 1; offset < sentences.length; offset += perScene, sceneNumber += 1) {
    const group = sentences.slice(offset, offset + perScene);
    const blueprint = SCENE_BLUEPRINTS[(sceneNumber - 1) % SCENE_BLUEPRINTS.length];
    const start = group[0].start_s;
    const end = group[group.length - 1].end_s;
    scenes.push({
      scene_id: `sc-${pad2(sceneNumber)}`,
      index: sceneNumber,
      title: blueprint.title,
      sentence_ids: group.map((sentence) => sentence.id),
      start_s: start,
      end_s: end,
      duration_s: round3(end - start),
      visual: blueprint.visual,
      energy: blueprint.energy,
      asset_spec: { ...blueprint.asset_spec },
    });
  }
  const total = round3(sentences[sentences.length - 1].end_s);
  const artifact = {
    schema: 'armywan.director.scene-plan.v1',
    run_id: ctx.runId,
    planned_at: timestamp,
    scene_count: scenes.length,
    total_duration_s: total,
    scenes,
  };

  const decisions = [
    {
      id: 'dec-scene_plan-01',
      stage: 'scene_plan',
      subject: '确定分镜数量与节奏切分',
      alternatives: [
        { id: 'three-scenes', label: '3 场景（约 15 秒 / 场）', summary: '每场更长、切换更少，但单张卡要承载三段事实，信息过载。' },
        { id: 'four-scenes', label: '4 场景（每场 2 句 / 约 10.5 秒）', summary: '每场两句话、一个机制、一张卡；四个机制各占一幕，节奏均匀。' },
        { id: 'five-scenes', label: '5 场景（约 9 秒 / 场）', summary: '切换更频，但最后两场只剩一句，视觉与旁白会失衡。' },
      ],
      selected: 'four-scenes',
      confidence: 0.84,
      rationale: '脚本共 8 句，按两句一幕切成 4 场，每场对应一个可独立复述的机制（七段顺序、先估后花、事实挂来源、断点续跑），时长从 8.5 秒到 13 秒，故事板预览也更均衡。',
      cost: { usd: 0, kind: 'free_local', note: 'pure local planning, 0 network calls' },
      timestamp,
    },
  ];
  return { artifact, decisions };
}

// ---------------------------------------------------------------------------
// stage 5: assets
// ---------------------------------------------------------------------------

export function assetsHandler(ctx) {
  const plan = ctx.inputs.scene_plan;
  if (!plan) throw new DirectorError(ERROR_CODES.ASSET_INPUT_INVALID, 'assets requires the scene_plan artifact');
  const timestamp = stageTimestamp(ctx.spec, 'assets');
  const scenes = plan.scenes ?? [];
  if (scenes.length < 3) throw new DirectorError(ERROR_CODES.ASSET_INPUT_INVALID, 'assets needs at least three scenes');
  const files = [];
  const assets = scenes.map((scene, index) => {
    if (scene.asset_spec?.kind !== 'svg_card') {
      throw new DirectorError(ERROR_CODES.ASSET_INPUT_INVALID, `scene ${scene.scene_id} asks for unsupported asset kind "${scene.asset_spec?.kind}"`);
    }
    const svg = renderCardSvg(scene, index, scenes.length);
    const bytes = Buffer.from(svg, 'utf8');
    const path = `assets/${scene.scene_id}.svg`;
    files.push({ path, content: svg });
    return {
      asset_id: `asset-${scene.scene_id}`,
      scene_id: scene.scene_id,
      kind: 'svg_card',
      path,
      sha256: sha256Bytes(bytes),
      bytes: bytes.length,
      licence: 'local-original',
      paid: false,
    };
  });
  const artifact = {
    schema: 'armywan.director.asset-manifest.v1',
    run_id: ctx.runId,
    created_at: timestamp,
    producer_tool: ctx.stageTools.assets,
    assets,
    asset_count: assets.length,
    total_cost_usd: 0,
    paid_calls: 0,
    external_calls: 0,
  };
  const decisions = [
    {
      id: 'dec-assets-01',
      stage: 'assets',
      subject: '选择场景素材的生成方式',
      alternatives: [
        { id: 'local-svg-cards', label: '本地原创 SVG 卡片', summary: '每场一张 1280×720 SVG，离线、确定性、$0，哈希可复算；不是视频成片。' },
        { id: 'external-cloud-images', label: '外部云端图像生成', summary: '观感更好，但按次计费并需要外网，工具注册表将其标为 unavailable。' },
        { id: 'placeholder-only', label: '仅占位色块', summary: '最便宜，但无法证明素材真的按分镜生成，QA 无物可验。' },
      ],
      selected: 'local-svg-cards',
      confidence: 0.93,
      rationale: '本地剖面要求零付费、零外呼、可复现；SVG 卡片由分镜的 headline/subline 确定性生成，字节哈希可写进清单并由合成阶段逐个复算，足以充当 RQ-303 的本地无害素材。',
      cost: { usd: 0, kind: 'free_local', note: `${assets.length} SVG cards written locally, 0 paid calls, 0 external calls` },
      timestamp,
    },
  ];
  return { artifact, decisions, files };
}

// ---------------------------------------------------------------------------
// stage 6: compose (local storyboard preview, NOT the RQ-304 media gate)
// ---------------------------------------------------------------------------

export function composeHandler(ctx) {
  const { scene_plan: plan, assets: manifest } = ctx.inputs;
  if (!plan || !manifest) {
    throw new DirectorError(ERROR_CODES.COMPOSE_INPUT_INVALID, 'compose requires scene_plan and assets artifacts');
  }
  const timestamp = stageTimestamp(ctx.spec, 'compose');
  const byScene = new Map(manifest.assets.map((asset) => [asset.scene_id, asset]));
  const verified = new Map();
  for (const scene of plan.scenes) {
    const asset = byScene.get(scene.scene_id);
    if (!asset) throw new DirectorError(ERROR_CODES.ASSET_HASH_MISMATCH, `no asset recorded for scene ${scene.scene_id}`);
    const assetPath = resolve(ctx.runDir, asset.path);
    let bytes;
    try {
      bytes = readFileSync(assetPath);
    } catch {
      throw new DirectorError(ERROR_CODES.ASSET_HASH_MISMATCH, `asset file missing on disk: ${asset.path}`);
    }
    const actual = sha256Bytes(bytes);
    if (actual !== asset.sha256 || bytes.length !== asset.bytes) {
      throw new DirectorError(ERROR_CODES.ASSET_HASH_MISMATCH, `asset ${asset.path} on disk does not match the manifest hash`, {
        path: asset.path, expected: asset.sha256, actual,
      });
    }
    verified.set(scene.scene_id, { asset, actual });
  }
  const timeline = plan.scenes.map((scene, index) => {
    const { asset, actual } = verified.get(scene.scene_id);
    return {
      order: index + 1,
      scene_id: scene.scene_id,
      asset_id: asset.asset_id,
      asset_path: asset.path,
      asset_sha256: actual,
      start_s: scene.start_s,
      end_s: scene.end_s,
      sentence_ids: [...scene.sentence_ids],
    };
  });
  const headlineByScene = new Map(plan.scenes.map((scene) => [scene.scene_id, scene.asset_spec.headline]));
  const previewSvg = renderContactSheetSvg({ topic: ctx.spec.topic, timeline, headlineByScene });
  const previewBytes = Buffer.from(previewSvg, 'utf8');
  const previewPath = 'artifacts/compose-preview.svg';
  const artifact = {
    schema: 'armywan.director.compose-report.v1',
    run_id: ctx.runId,
    rendered_at: timestamp,
    renderer: 'local.compose.storyboard',
    preview: {
      path: previewPath,
      sha256: sha256Bytes(previewBytes),
      bytes: previewBytes.length,
      kind: 'svg_contact_sheet',
    },
    timeline,
    scene_count: timeline.length,
    duration_s: plan.total_duration_s,
    assets_verified: verified.size,
    total_cost_usd: 0,
    paid_calls: 0,
    external_calls: 0,
  };
  const decisions = [
    {
      id: 'dec-compose-01',
      stage: 'compose',
      subject: '选择本地合成预览的形态',
      alternatives: [
        { id: 'svg-contact-sheet', label: 'SVG 故事板联系表', summary: '把四张卡的头条、时间码、素材哈希前 12 位排成 2×2 预览，纯本地、可哈希、可直接查看。' },
        { id: 'html-preview', label: '单文件 HTML 预览', summary: '可交互但依赖浏览器渲染，离屏复算字节较繁琐。' },
        { id: 'skip-preview', label: '只出时间线不出预览', summary: '最省事，但创始人无法直观看到四场故事板，也不利于 QA 验证合成产物。' },
      ],
      selected: 'svg-contact-sheet',
      confidence: 0.88,
      rationale: 'RQ-303 只需本地无害的合成预览，不承诺真实 MP4 导出；SVG 联系表既能一眼看到四场故事板，又能把预览字节哈希写入合成报告，满足可检查与可复现。',
      cost: { usd: 0, kind: 'free_local', note: 'local storyboard preview, 0 paid calls, 0 external calls' },
      timestamp,
    },
  ];
  return { artifact, decisions, files: [{ path: previewPath, content: previewSvg }] };
}

// stage 7 (qa) lives in qa.mjs and is wired in index.mjs / engine.mjs.

export const HANDLER_TOOL_BY_STAGE = Object.freeze({ ...DEFAULT_STAGE_TOOLS });

export function handlerForStage(stage) {
  switch (stage) {
    case 'research': return researchHandler;
    case 'proposal': return proposalHandler;
    case 'script': return scriptHandler;
    case 'scene_plan': return scenePlanHandler;
    case 'assets': return assetsHandler;
    case 'compose': return composeHandler;
    default: return null;
  }
}

/** Assert the handler actually matches the tool the run record declared for the stage. */
export function assertStageToolAllowed(stage, toolId) {
  if (!STAGES.includes(stage)) {
    throw new DirectorError(ERROR_CODES.STAGE_UNKNOWN, `unknown stage "${stage}"`);
  }
  if (DEFAULT_STAGE_TOOLS[stage] !== toolId) {
    throw new DirectorError(
      ERROR_CODES.TOOL_POLICY_DENIED,
      `stage "${stage}" is bound to ${DEFAULT_STAGE_TOOLS[stage]} but run record selected ${toolId}`,
    );
  }
  return true;
}
