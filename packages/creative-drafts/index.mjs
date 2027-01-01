// ArmyWan-OS creative drafts (RQ-311): offline, deterministic, no network / LLM.
// A founder writes one idea → v1 draft (title, 口播稿, cover, 6 storyboards, subtitles)
// → annotation → v2 version chain. Files live under var/creative-drafts/<draft-id>/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { guardComposition, guardCss, coverStyle, subtitleStyle, STYLE_GUARD_SCHEMA } from '../design/style-guard.mjs';

export const DRAFT_SCHEMA = 'armywan.creative-draft.v1';
export const MANIFEST_SCHEMA = 'armywan.creative-draft-manifest.v1';
export const ALLOWED_CREATIVE_FIELDS = Object.freeze(['idea', 'draft_id', 'base_version', 'annotation']);
export const MAX_IDEA_CHARS = 2000;
export const MAX_ANNOTATION_CHARS = 2000;
export const COVER_SUBTITLE_CSS_REL = 'packages/design/cover-subtitle.css';

const DRAFT_ID_RE = /^draft-[a-z0-9][a-z0-9-]{3,58}$/;

export class DraftError extends Error {
  constructor(code, status, message, details = undefined) {
    super(message);
    this.name = 'DraftError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function assertSafeDraftId(value) {
  if (typeof value !== 'string' || !DRAFT_ID_RE.test(value) || value.includes('..')) {
    throw new DraftError('INVALID_DRAFT_ID', 400, '草稿编号不合法：只接受形如 draft-20270101-a1b2c3d4 的安全编号，不允许路径字符。');
  }
  return value;
}

function normalizeText(value, max, field) {
  if (typeof value !== 'string') throw new DraftError(field === 'idea' ? 'INVALID_IDEA' : 'INVALID_ANNOTATION', 400, `${field === 'idea' ? '想法' : '批注'}必须是文字。`);
  const cleaned = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) throw new DraftError(field === 'idea' ? 'INVALID_IDEA' : 'INVALID_ANNOTATION', 400, field === 'idea' ? '请先写一句想法，再生成草稿。' : '请写一句批注，再生成下一版。');
  if ([...cleaned].length > max) throw new DraftError(field === 'idea' ? 'INVALID_IDEA' : 'INVALID_ANNOTATION', 400, `${field === 'idea' ? '想法' : '批注'}最多 ${max} 字，当前 ${[...cleaned].length} 字。`);
  return cleaned;
}

export function normalizeIdea(value) {
  return normalizeText(value, MAX_IDEA_CHARS, 'idea');
}

export function normalizeAnnotation(value) {
  return normalizeText(value, MAX_ANNOTATION_CHARS, 'annotation');
}

export function isDraftId(value) {
  return typeof value === 'string' && DRAFT_ID_RE.test(value) && !value.includes('..');
}

export function newDraftId(now = new Date()) {
  const date = new Date(now);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `draft-${y}${m}${d}-${crypto.randomBytes(4).toString('hex')}`;
}

function clampChars(text, max) {
  const chars = [...String(text)];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

function firstClause(idea) {
  const clean = idea.replace(/[\s\u3000]+/g, ' ').replace(/^[，。！？、；：,.!?;:\s]+/, '').trim();
  const clause = clean.split(/[，。！？；,.!?;]/)[0]?.trim() ?? '';
  return clause || clean;
}

function detectCategory(idea) {
  const text = idea.toLowerCase();
  const rules = [
    { label: '健康', pattern: /减肥|减脂|健身|健康|睡眠|饮食|跑步|运动/ },
    { label: '效率工具', pattern: /ai|人工智能|大模型|工具|效率|自动化|提示词|写作/ },
    { label: '职场', pattern: /职场|管理|面试|工作|汇报|同事|老板/ },
    { label: '商业', pattern: /副业|赚钱|创业|生意|客户|销售|流量|产品/ },
    { label: '个人成长', pattern: /学习|读书|考试|成长|自律|习惯|时间/ },
  ];
  for (const rule of rules) if (rule.pattern.test(text)) return rule.label;
  return '个人观点';
}

function makeTitle(idea) {
  const core = clampChars(firstClause(idea), 14).replace(/[：:，,。！？!?、；;]+$/u, '');
  return clampChars(`${core}：先做对第一步`, 24);
}

function buildParagraphs(idea) {
  return [
    `${idea}。先别急着下结论——真正拉开差距的，不是你知道多少，而是第一步有没有做对。`,
    '先说为什么现在值得做。把它当成一个可以验证的小实验：设一个一周内能看到的结果，比空想三个月更有用。',
    '最常见的误区，是一上来就追求完美方案。信息永远不够，等你想清楚了，窗口常常已经过去了。',
    '第一步，做最小版本。今天只做一件能被别人看到的事：写一段、拍一条、问一个真实用户，都算。',
    '第二步，固定复盘。每天十分钟，只记三个问题：做了什么、结果如何、下一步改什么。一周后你会有一张自己的地图。',
    '所以，别等准备好。今天先迈出最小的一步。你会先从哪一步开始？留言告诉我。',
  ];
}

function splitSubtitle(text, max = 38) {
  const sentences = String(text).split(/(?<=[。！？；!?;])/u).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const sentence of sentences) {
    let rest = [...sentence];
    while (rest.length > max) {
      let cut = max;
      for (let i = max; i >= Math.floor(max * 0.5); i -= 1) {
        if ('，、,'.includes(rest[i - 1])) { cut = i; break; }
      }
      out.push(rest.slice(0, cut).join('').trim());
      rest = rest.slice(cut);
    }
    if (rest.length > 0) out.push(rest.join('').trim());
  }
  return out.filter(Boolean);
}

function buildSubtitles(paragraphs) {
  const subtitles = [];
  let index = 0;
  paragraphs.forEach((paragraph, paragraphIndex) => {
    const chunks = splitSubtitle(paragraph, 38);
    chunks.forEach((text) => {
      const tone = paragraphIndex === 0 ? 'hook' : paragraphIndex === paragraphs.length - 1 ? 'key' : 'body';
      subtitles.push({
        index: index + 1,
        paragraph_index: paragraphIndex,
        text,
        tone,
        style: subtitleStyle({ tone }),
      });
      index += 1;
    });
  });
  return subtitles;
}

function buildStoryboards(title, category, paragraphs, subtitles) {
  const subFor = (paragraphIndex) => subtitles.find((s) => s.paragraph_index === paragraphIndex)?.text ?? '';
  const base = [
    { label: '开场钩子', shot: '正面半身近景，直视镜头，暖纸背景', framing: '中近景 · 平视', visual: '人物入画，右上角出现题眼字卡；节奏快，首句不停顿。', on_screen: title },
    { label: '为什么现在', shot: '桌面俯拍：记事本 + 一周日历 + 一支笔', framing: '俯拍 · 特写', visual: '手写下“一周内能看到的结果”，镜头轻推；背景用深墨绿纸张。', on_screen: `为什么是「${category}」` },
    { label: '常见误区', shot: '人物侧身看屏幕，屏幕上是打叉的“完美方案”', framing: '中景 · 侧45°', visual: '完美方案的字卡被红笔划掉；停顿半秒，留给观众对号入座。', on_screen: '别等完美方案' },
    { label: '第一步 · 最小版本', shot: '屏幕录制 + 画中画：发布一条最小内容', framing: '屏幕录制 · 画中画', visual: '画面依次闪过三个小动作：写一段、拍一条、问一个用户。', on_screen: '今天做一件能被看见的事' },
    { label: '第二步 · 每日复盘', shot: '三栏笔记特写：做了什么 / 结果 / 下一步', framing: '特写 · 缓慢横移', visual: '用箭头标出三栏关系；可加 10 分钟计时器图标。', on_screen: '每天十分钟 · 三问复盘' },
    { label: '收束与互动', shot: '回到正面半身，人物微笑摊手，画面渐暗', framing: '中近景 · 平视', visual: '底部出现互动引导字卡；右上角固定“第一小步”小标签。', on_screen: '你会先从哪一步开始？' },
  ];
  return base.map((shot, i) => ({
    index: i + 1,
    ...shot,
    voiceover: paragraphs[i],
    subtitle: subFor(i),
  }));
}

function charCount(paragraphs) {
  return paragraphs.join('').replace(/\s+/g, '').length;
}

function syncDerived(draft) {
  draft.script.paragraphs = draft.script.paragraphs.map((p) => String(p).trim()).filter(Boolean);
  draft.script.char_count = charCount(draft.script.paragraphs);
  draft.script.estimated_duration_sec = Math.max(15, Math.round(draft.script.char_count / 4.2));
  draft.hook = draft.script.paragraphs[0];
  const subtitles = buildSubtitles(draft.script.paragraphs);
  const existingStyles = new Map((draft.subtitles ?? []).map((item) => [item.index, item.style]));
  draft.subtitles = subtitles.map((item) => ({ ...item, style: existingStyles.get(item.index) ?? item.style }));
  const oldStoryboards = draft.storyboards ?? [];
  draft.storyboards = buildStoryboards(draft.title, draft.category, draft.script.paragraphs, draft.subtitles).map((shot, i) => {
    const old = oldStoryboards[i];
    return old ? { ...shot, visual: old.visual, on_screen: old.on_screen, shot: old.shot, framing: old.framing, label: old.label } : shot;
  });
  draft.guard = guardComposition({ cover: draft.cover.style, subtitles: draft.subtitles.map((s) => s.style) });
  draft.guard_history = [...(draft.guard_history ?? []).filter((entry) => entry.version !== draft.version), { version: draft.version, verdict: draft.guard.verdict, pass: draft.guard.pass }];
  draft.cover.headline = draft.title;
  draft.cover.badge = `v${draft.version}`;
}

/** Build a fresh v1 draft from one idea. Pure + deterministic given {idea, now, id, workOrderId}. */
export function createDraft({ idea, workOrderId = null, now = new Date().toISOString(), id = null, model } = {}) {
  const normalizedIdea = normalizeIdea(idea);
  const draftId = id ?? newDraftId(now);
  assertSafeDraftId(draftId);
  const category = detectCategory(normalizedIdea);
  const title = makeTitle(normalizedIdea);
  const paragraphs = buildParagraphs(normalizedIdea);
  const createdAt = new Date(now).toISOString();
  const cover = {
    kicker: 'ARMYWAN · 口播草稿',
    headline: title,
    subline: `${category}视角 · 给正在行动的你一个最小行动框架`,
    badge: 'v1',
    accent: 'var(--brass)',
    style: coverStyle(),
  };
  const draft = {
    schema: DRAFT_SCHEMA,
    draft_id: draftId,
    work_order_id: workOrderId,
    idea: normalizedIdea,
    title,
    angle: `${category}视角：不追求完美方案，先做一个一周内可验证的最小版本，再用每日复盘迭代。`,
    category,
    hook: paragraphs[0],
    script: { paragraphs, char_count: 0, estimated_duration_sec: 0 },
    cover,
    subtitles: [],
    storyboards: [],
    guard: null,
    guard_history: [],
    version: 1,
    parent_version: null,
    annotation: null,
    changes: [],
    history: [{ version: 1, created_at: createdAt, annotation: null, changes: ['由一句想法离线生成 v1 初稿（标题、口播稿、封面、字幕、六分镜）。'] }],
    facts: [
      { claim: '草稿中的数字、结论与案例为模板示例，发布前需核实。', status: 'unverified' },
      { claim: '本稿由本地确定性模板生成，未调用模型、未联网检索。', status: 'verified-local' },
    ],
    disclaimer: '离线模板草稿 · 不含真实数据或引语 · 发布前请人工核实并润色',
    created_at: createdAt,
    updated_at: createdAt,
  };
  syncDerived(draft);
  draft.history[0].guard_verdict = draft.guard.verdict;
  return draft;
}

function tightenParagraph(text, max = 56) {
  const chars = [...text];
  if (chars.length <= max) return text;
  let cut = max;
  for (let i = max; i >= Math.floor(max * 0.55); i -= 1) {
    if ('。！？；!?;'.includes(chars[i - 1])) { cut = i; break; }
  }
  return `${chars.slice(0, cut).join('').replace(/[，、,；;：:]$/u, '')}。`;
}

const SHORTEN_PATTERN = /(短|精简|缩短|简洁|压缩|太长|啰嗦)/;
const ORAL_PATTERN = /(口语|自然|聊天|像人|接地气|太书面|生硬)/;
const TITLE_PATTERN = /(标题|题目|名字)/;
const COVER_PATTERN = /(封面|主视觉|海报)/;
const HOOK_PATTERN = /(开头|前3秒|前三秒|钩子|开场)/;
const STORYBOARD_PATTERN = /(分镜|镜头|画面|可视化)/;

/** Apply one free-text annotation deterministically → next version. Never mutates the input draft. */
export function reviseDraft({ draft, annotation, now = new Date().toISOString() } = {}) {
  if (!draft || typeof draft !== 'object' || !draft.draft_id) throw new DraftError('INVALID_DRAFT', 400, '缺少可修订的草稿对象。');
  const note = normalizeAnnotation(annotation);
  const next = structuredClone(draft);
  const applied = [];
  const record = (kind, summary) => applied.push({ kind, summary });
  const snippet = clampChars(note.replace(/\s+/g, ' '), 36);
  const apply = (pattern, handler) => { if (pattern.test(note)) handler(); };

  apply(SHORTEN_PATTERN, () => {
    next.script.paragraphs = next.script.paragraphs.map((p, i) => (i === 0 || i === next.script.paragraphs.length - 1 ? tightenParagraph(p, 44) : tightenParagraph(p, 52)));
    record('shorten', '按批注收紧口播稿：每段压缩到约 44–52 字，去掉铺陈、保留动作句。');
  });
  apply(ORAL_PATTERN, () => {
    next.script.paragraphs = next.script.paragraphs.map((p) => p.replaceAll('因此', '所以').replaceAll('以及', '还有').replaceAll('如何', '怎么').replaceAll('进行', '做').replaceAll('然而', '不过'));
    next.script.paragraphs[0] = `说句实在话，${next.script.paragraphs[0]}`;
    record('oral', '按批注改成更口语的说法：开头加“说句实在话”，并把书面连接词换成日常表达。');
  });
  apply(HOOK_PATTERN, () => {
    const topic = clampChars(firstClause(next.idea ?? next.title), 18);
    next.script.paragraphs[0] = `「${topic}」——先别划走。今天这条，把最容易踩的一个坑讲清楚：为什么你越努力，越要先做对第一步。`;
    record('hook', '重写前 3 秒钩子：用提问 + 反常识判断开场，制造继续看下去的理由。');
  });
  apply(TITLE_PATTERN, () => {
    const core = String(next.title).split('：')[0].replace(/[？?！!。]+$/u, '');
    next.title = clampChars(`${core}？答案和你想的不一样`, 24);
    record('title', '按批注更换标题：改成疑问式钩子，封面主标题同步更新。');
  });
  apply(COVER_PATTERN, () => {
    next.cover.kicker = 'ARMYWAN · 修订稿';
    next.cover.subline = `${next.category}视角 · ${snippet}`;
    next.cover.accent = 'var(--brass)';
    record('cover', '按批注更新封面：kicker 改为“修订稿”，副题写入批注要点；颜色仍只用 DESIGN.md token。');
  });
  apply(STORYBOARD_PATTERN, () => {
    const shot = next.storyboards[2];
    shot.visual = `${shot.visual.replace(/（按批注：.*?）/g, '')}（按批注：${snippet}）`;
    record('storyboard', '按批注调整分镜 3：画面说明追加批注要点，保留六分镜结构与顺序。');
  });
  if (applied.length === 0) {
    record('annotation', `批注已记录到版本链；未匹配到可自动改写的关键词（可用：开头 / 标题 / 封面 / 分镜 / 缩短 / 口语）。`);
  }
  // Always fold the annotation into the closing line so v2 is visibly different from v1 even without keywords.
  const last = next.script.paragraphs.length - 1;
  next.script.paragraphs[last] = next.script.paragraphs[last].replace('留言告诉我。', '把今天的第一步写在留言里。');

  const version = Number(draft.version ?? 1) + 1;
  next.version = version;
  next.parent_version = Number(draft.version ?? 1);
  next.annotation = note;
  next.changes = applied.map((item) => item.summary);
  next.change_kinds = applied.map((item) => item.kind);
  next.updated_at = new Date(now).toISOString();
  next.history = [...(draft.history ?? []), { version, created_at: next.updated_at, annotation: note, changes: [...next.changes] }];
  syncDerived(next);
  next.history[next.history.length - 1].guard_verdict = next.guard.verdict;
  return next;
}

export function renderDraftMarkdown(draft) {
  const lines = [];
  lines.push(`# ${draft.title}`);
  lines.push('');
  lines.push(`> 草稿 \`${draft.draft_id}\` · **v${draft.version}**${draft.parent_version ? `（父版本 v${draft.parent_version}）` : ''} · ${draft.category} · 约 ${draft.script.estimated_duration_sec} 秒 / ${draft.script.char_count} 字`);
  lines.push(`> 生成：${draft.created_at} · 更新：${draft.updated_at} · ${draft.disclaimer}`);
  lines.push('');
  lines.push('## 一句话想法');
  lines.push('');
  lines.push(`> ${draft.idea}`);
  lines.push('');
  lines.push('## 标题');
  lines.push('');
  lines.push(`**${draft.title}**`);
  lines.push('');
  lines.push('## 口播稿');
  lines.push('');
  draft.script.paragraphs.forEach((paragraph, index) => {
    lines.push(`${index + 1}. ${paragraph}`);
    lines.push('');
  });
  lines.push(`约 ${draft.script.char_count} 字，按 4.2 字/秒估算约 ${draft.script.estimated_duration_sec} 秒。`);
  lines.push('');
  lines.push('## 封面');
  lines.push('');
  lines.push(`- kicker：${draft.cover.kicker}`);
  lines.push(`- 主标题：${draft.cover.headline}`);
  lines.push(`- 副题：${draft.cover.subline}`);
  lines.push(`- 角标：${draft.cover.badge}`);
  lines.push(`- 样式：全部来自 DESIGN.md token（\`${draft.guard.verdict}\`）`);
  lines.push('');
  lines.push('## 字幕');
  lines.push('');
  draft.subtitles.forEach((sub) => lines.push(`- ${String(sub.index).padStart(2, '0')} [${sub.tone}] ${sub.text}${sub.style.color === 'var(--brass)' ? '（黄铜强调）' : ''}`));
  lines.push('');
  lines.push('## 六分镜');
  lines.push('');
  lines.push('| # | 段落 | 镜头 | 景别 | 画面 | 屏幕字 | 字幕 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- |');
  for (const shot of draft.storyboards) {
    lines.push(`| ${shot.index} | ${shot.label} | ${shot.shot} | ${shot.framing} | ${shot.visual} | ${shot.on_screen} | ${shot.subtitle} |`);
  }
  lines.push('');
  lines.push('## 批注与版本链');
  lines.push('');
  for (const entry of draft.history) {
    lines.push(`- **v${entry.version}** · ${entry.created_at} · guard=${entry.guard_verdict ?? draft.guard.verdict}${entry.annotation ? ` · 批注：${entry.annotation}` : ''}`);
    for (const change of entry.changes) lines.push(`  - ${change}`);
  }
  lines.push('');
  lines.push('## style-guard（封面 / 字幕 token provenance）');
  lines.push('');
  lines.push(`- verdict：**${draft.guard.verdict}**`);
  lines.push(`- violations：${draft.guard.violations.length}`);
  for (const condition of draft.guard.conditions) lines.push(`- condition：${condition}`);
  lines.push('');
  lines.push('## 事实核对（发布前人工确认）');
  lines.push('');
  for (const fact of draft.facts) lines.push(`- [${fact.status === 'unverified' ? '待核实' : '已确认'}] ${fact.claim}`);
  lines.push('');
  return lines.join('\n');
}

// ── store ────────────────────────────────────────────────────────────────────

function writeFileAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw new DraftError('DRAFT_CORRUPT', 500, `草稿文件损坏：${path.basename(file)}（${error.message}）`);
  }
}

/**
 * Versioned creative draft store rooted at `dir` (usually <repo>/var/creative-drafts).
 * All file names derive from a strictly validated draft id; writes are containment-checked.
 */
export function createDraftStore({ dir, now = () => new Date().toISOString(), idFactory = null } = {}) {
  if (!dir) throw new Error('createDraftStore requires { dir }');
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });

  function draftDirFor(draftId) {
    assertSafeDraftId(draftId);
    const candidate = path.resolve(root, draftId);
    const rel = path.relative(root, candidate);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || rel.includes(path.sep)) {
      throw new DraftError('INVALID_DRAFT_ID', 400, '草稿编号越界：只允许写入 creative-drafts 目录内的草稿子目录。');
    }
    return candidate;
  }

  function versionFile(draftId, version, ext) {
    return path.join(draftDirFor(draftId), `v${Number(version)}.${ext}`);
  }

  function readManifest(draftId) {
    const dirAbs = draftDirFor(draftId);
    const manifest = readJson(path.join(dirAbs, 'manifest.json'));
    if (!manifest) throw new DraftError('DRAFT_NOT_FOUND', 404, `找不到草稿 ${draftId}。请检查 draft_id，或先生成一份新草稿。`);
    if (manifest.schema !== MANIFEST_SCHEMA || manifest.draft_id !== draftId) throw new DraftError('DRAFT_CORRUPT', 500, `草稿清单与编号不一致：${draftId}。`);
    return manifest;
  }

  function persistDraft(draft, { isNew = false } = {}) {
    const dirAbs = draftDirFor(draft.draft_id);
    fs.mkdirSync(dirAbs, { recursive: true });
    const currentTime = now();
    const manifestPath = path.join(dirAbs, 'manifest.json');
    const manifest = isNew
      ? { schema: MANIFEST_SCHEMA, draft_id: draft.draft_id, work_order_id: draft.work_order_id ?? null, idea: draft.idea, title: draft.title, latest_version: 0, versions: [], created_at: draft.created_at, updated_at: currentTime }
      : readManifest(draft.draft_id);

    // Strip per-version volatile bits: each version JSON/MD is an immutable snapshot.
    const snapshot = structuredClone(draft);
    snapshot.saved_at = currentTime;
    writeFileAtomic(versionFile(draft.draft_id, draft.version, 'json'), `${JSON.stringify(snapshot, null, 2)}\n`);
    writeFileAtomic(versionFile(draft.draft_id, draft.version, 'md'), renderDraftMarkdown(snapshot));

    manifest.title = draft.title;
    manifest.latest_version = draft.version;
    manifest.updated_at = currentTime;
    const entry = {
      version: draft.version,
      created_at: draft.updated_at,
      label: draft.version === 1 ? 'v1 · 初稿' : `v${draft.version} · 按批注修订`,
      annotation: draft.annotation,
      changes: draft.changes,
      guard_verdict: draft.guard.verdict,
      files: { json: `v${draft.version}.json`, md: `v${draft.version}.md` },
    };
    manifest.versions = [...manifest.versions.filter((v) => v.version !== draft.version), entry].sort((a, b) => a.version - b.version);
    writeFileAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return snapshot;
  }

  function nextId() {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const id = idFactory ? idFactory() : newDraftId(now());
      assertSafeDraftId(id);
      if (!fs.existsSync(path.join(root, id))) return id;
    }
    throw new DraftError('DRAFT_ID_EXHAUSTED', 500, '无法生成唯一草稿编号，请重试。');
  }

  function createFromIdea({ idea, workOrderId = null, id = null } = {}) {
    const normalizedIdea = normalizeIdea(idea);
    const draftId = id ?? nextId();
    const draft = createDraft({ idea: normalizedIdea, workOrderId, now: now(), id: draftId });
    return persistDraft(draft, { isNew: true });
  }

  function annotate({ draftId, baseVersion, annotation } = {}) {
    assertSafeDraftId(draftId);
    const manifest = readManifest(draftId);
    const requestedBase = Number(baseVersion);
    if (!Number.isInteger(requestedBase) || requestedBase < 1) {
      throw new DraftError('INVALID_VERSION', 400, 'base_version 必须是 ≥1 的整数。');
    }
    if (requestedBase !== manifest.latest_version) {
      throw new DraftError('VERSION_CONFLICT', 409, `草稿版本冲突：当前最新版本是 v${manifest.latest_version}，不是 v${requestedBase}。请刷新后重试，你刚才的批注尚未保存。`, { current_version: manifest.latest_version, base_version: requestedBase });
    }
    const note = normalizeAnnotation(annotation);
    const base = readJson(versionFile(draftId, requestedBase, 'json'));
    if (!base) throw new DraftError('DRAFT_NOT_FOUND', 404, `找不到草稿 ${draftId} 的 v${requestedBase}。`);
    const revised = reviseDraft({ draft: base, annotation: note, now: now() });
    return persistDraft(revised, { isNew: false });
  }

  function get(draftId) {
    const manifest = readManifest(draftId);
    const latest = readJson(versionFile(draftId, manifest.latest_version, 'json'));
    if (!latest) throw new DraftError('DRAFT_NOT_FOUND', 404, `找不到草稿 ${draftId} 的最新版本文件。`);
    return latest;
  }

  function getVersion(draftId, version) {
    assertSafeDraftId(draftId);
    const manifest = readManifest(draftId);
    const n = Number(version);
    if (!Number.isInteger(n) || n < 1 || n > manifest.latest_version) throw new DraftError('DRAFT_NOT_FOUND', 404, `草稿 ${draftId} 没有 v${version}。`);
    const doc = readJson(versionFile(draftId, n, 'json'));
    if (!doc) throw new DraftError('DRAFT_NOT_FOUND', 404, `草稿 ${draftId} 没有 v${version}。`);
    return doc;
  }

  function getManifest(draftId) { return readManifest(draftId); }

  function list() {
    const entries = [];
    for (const name of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entryIsDir(name)) continue;
      if (!isDraftId(name.name)) continue;
      try {
        const manifest = readJson(path.join(root, name.name, 'manifest.json'));
        if (manifest?.schema === MANIFEST_SCHEMA) entries.push(manifest);
      } catch { /* skip unreadable drafts; state must never crash the portal */ }
    }
    return entries.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  return { dir: root, createFromIdea, annotate, get, getVersion, getManifest, list, draftDirFor, versionFile };
}

function entryIsDir(entry) {
  return entry?.isDirectory ? entry.isDirectory() : false;
}

/** Runs the style-guard over the canonical cover/subtitle stylesheet (used by tests + guard CLI). */
export function guardCanonicalCss(cssText, options = {}) {
  return guardCss(cssText, { ...options, region: 'stylesheet' });
}

export { STYLE_GUARD_SCHEMA, guardComposition, guardCss };
