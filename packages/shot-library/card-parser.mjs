/**
 * ArmyWan-OS v3 / RQ-305 — shot card parser.
 *
 * The upstream video-shotcraft library stores each shot as a Markdown card with
 * Chinese YAML-ish frontmatter (`name / 一句话 / 适用 / 时长 / 能量 / 标签`) and a
 * body split into `## 意图`, `## 动效核心`, `## 参数表`, `## 声音`, `## 已知坑`,
 * `## 参考实现` sections. The upstream files use CRLF line endings; the parser
 * normalises line endings for reading only (files on disk stay byte-intact).
 *
 * Parsed output keeps everything needed by the selector and by the audit trail:
 * card name, raw energy text plus a normalised energy level/score/curve, the
 * reference implementation paths (demo TSX files, pinned GitHub links) and the
 * gallery sample references (style keys + media URLs).
 */
import crypto from 'node:crypto';

export const CARD_SCHEMA = 'armywan.shot-card.v1';
export const UPSTREAM_REPO = 'https://github.com/Vincentwei1021/video-shotcraft';
export const UPSTREAM_COMMIT = '7c8f06b6720833a48809f2201d8085b78fa4a486';

/** Energy levels are a five-step scale plus the technique-card "na" escape. */
export const ENERGY_LEVELS = Object.freeze({
  low: 0.2,
  mid_low: 0.35,
  mid: 0.55,
  mid_high: 0.75,
  high: 0.9,
  peak: 1.0,
});

export const ENERGY_LABELS = Object.freeze({
  low: '低',
  mid_low: '中低',
  mid: '中',
  mid_high: '中高',
  high: '高',
  peak: '峰值',
  na: '不占能量位',
  curve: '曲线',
  variant: '多式变体',
});

export class ShotLibraryError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ShotLibraryError';
    this.code = code;
    this.details = details;
  }
}

function stripQuotes(value) {
  const v = value.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    return v.slice(1, -1).trim();
  }
  return v;
}

/** Split a Markdown card into frontmatter key/values and the remaining body. */
export function parseFrontmatter(markdown) {
  if (typeof markdown !== 'string') {
    throw new ShotLibraryError('CARD_NOT_TEXT', 'card markdown must be a string');
  }
  const text = markdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) {
    throw new ShotLibraryError('CARD_FRONTMATTER_MISSING', 'card must start with a --- frontmatter block');
  }
  const end = text.indexOf('\n---\n', 4);
  if (end === -1) {
    throw new ShotLibraryError('CARD_FRONTMATTER_UNCLOSED', 'card frontmatter is not closed with ---');
  }
  const fmRaw = text.slice(4, end);
  const body = text.slice(end + 5);
  const data = {};
  for (const line of fmRaw.split('\n')) {
    if (!line.trim()) continue;
    const idx = line.indexOf(':');
    if (idx === -1) {
      throw new ShotLibraryError('CARD_FRONTMATTER_LINE', `frontmatter line is not "key: value": ${line}`);
    }
    const key = line.slice(0, idx).trim();
    const value = stripQuotes(line.slice(idx + 1));
    if (!key) throw new ShotLibraryError('CARD_FRONTMATTER_KEY', 'empty frontmatter key');
    data[key] = value;
  }
  return { data, body };
}

/** Split a card body into ## sections, preserving their order. */
export function parseSections(body) {
  const sections = {};
  const order = [];
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let current = null;
  let buffer = [];
  const flush = () => {
    if (current === null) return;
    const value = buffer.join('\n').trim();
    if (Object.prototype.hasOwnProperty.call(sections, current)) {
      sections[current] = `${sections[current]}\n\n${value}`.trim();
    } else {
      sections[current] = value;
      order.push(current);
    }
  };
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading && !line.startsWith('###')) {
      flush();
      current = heading[1];
      buffer = [];
    } else if (current !== null) {
      buffer.push(line);
    }
  }
  flush();
  return { sections, order };
}

const SIMPLE_PREFIXES = [
  ['极高', 'peak'],
  ['峰值', 'peak'],
  ['中高', 'mid_high'],
  ['中低', 'mid_low'],
  ['低中', 'mid_low'],
  ['高开', 'high'],
  ['低开', 'low'],
  ['高', 'high'],
  ['中', 'mid'],
  ['低', 'low'],
];

/** Parse one simple (non-variant) energy phrase such as `中高（…）`. */
function parseSimpleEnergy(raw) {
  const text = raw.trim();
  for (const [prefix, level] of SIMPLE_PREFIXES) {
    if (text.startsWith(prefix)) {
      return { level, score: ENERGY_LEVELS[level], qualifier: text.slice(prefix.length).trim() };
    }
  }
  return { level: null, score: null, qualifier: text };
}

/**
 * Parse the upstream `能量` frontmatter string. Upstream writes free prose in
 * 107 distinct shapes; we keep the raw string untouched and add a deterministic
 * normalisation for selection and for the storyboard energy curve.
 *
 * Returned object: { raw, level, score, qualifier?, shape?, from?, to?, variants? }
 *   level  one of low | mid_low | mid | mid_high | high | peak | na | curve | variant
 *   score  0..1 (null for technique cards that do not occupy an energy slot)
 */
export function parseEnergy(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { raw: raw ?? '', level: null, score: null, qualifier: 'missing' };
  }
  const text = raw.replace(/\s+/g, ' ').trim();

  if (/^n\/a/i.test(text)) {
    return { raw, level: 'na', score: null, qualifier: text.slice(3).trim() };
  }

  // A rising / settling curve is a temporal shape, not a single level.
  const CURVES = [
    ['由低到高', 'rising', 0.2, 0.9],
    ['低起中收', 'rise_then_settle', 0.2, 0.55],
    ['高开中收', 'high_to_mid', 0.9, 0.55],
    ['低开缓升', 'slow_rise', 0.15, 0.55],
    ['蓄势引入', 'build_up', 0.2, 0.55],
  ];
  for (const [needle, shape, from, to] of CURVES) {
    if (text.startsWith(needle) || text.includes(needle)) {
      const qualifier = text.replace(needle, '').trim();
      return {
        raw,
        level: 'curve',
        score: Number(((from + to) / 2).toFixed(3)),
        shape,
        from,
        to,
        qualifier,
      };
    }
  }

  // Cards with A/B/C variants: "A 中 / B 中高", "A 高（蹦迪感）/ B 中（跟读引导）".
  const segments = text.split(/\s*\/\s*/);
  const looksLikeVariantSet =
    segments.length >= 1 && segments.every((s) => /^[A-Z]\s*\S+/.test(s));
  if (looksLikeVariantSet && segments.some((s) => /^[A-Z]\s/.test(s))) {
    const variants = segments.map((seg) => {
      const m = seg.match(/^([A-Z])\s*(.+)$/);
      const key = m ? m[1] : '?';
      const body = m ? m[2] : seg;
      const parsed = parseSimpleEnergy(body);
      return {
        key,
        raw: body.trim(),
        level: parsed.level,
        score: parsed.score,
        qualifier: parsed.qualifier,
      };
    });
    const scores = variants.map((v) => v.score).filter((n) => typeof n === 'number');
    const known = variants.filter((v) => v.level);
    const first = known[0];
    return {
      raw,
      level: 'variant',
      score: scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(3)) : null,
      qualifier: text,
      variants,
      baseLevel: first ? first.level : null,
    };
  }

  const simple = parseSimpleEnergy(text);
  if (simple.level) {
    return { raw, level: simple.level, score: simple.score, qualifier: simple.qualifier };
  }
  return { raw, level: null, score: null, qualifier: text };
}

/**
 * Parse the `## 参考实现` block. Upstream uses two shapes:
 *   1. one line: `demos/typography/brand-ink-open/BrandInkOpen.tsx（原 …）`
 *   2. directory + parenthesised file list:
 *      `demos/camera/basic-3d-scene/` newline `（Basic3DScene.tsx）`
 * Both resolve to repo-relative demo TSX paths. We keep the raw block and every
 * `原片出处` note, and build pinned GitHub links (commit is fixed).
 */
export function parseReferenceImplementation(raw, { commit = UPSTREAM_COMMIT, repo = UPSTREAM_REPO } = {}) {
  const block = (raw ?? '').replace(/\r\n/g, '\n').trim();
  let paths = [...block.matchAll(/demos\/[^\s（()\n]+\.tsx/g)].map((m) => m[0]);
  if (paths.length === 0) {
    const dir = block.match(/demos\/[^\s（()\n]+\//);
    if (dir) {
      const files = [...block.matchAll(/([A-Za-z0-9_.-]+\.tsx)/g)].map((m) => m[1]);
      paths = [...new Set(files)].map((f) => `${dir[0]}${f}`);
    }
  }
  paths = [...new Set(paths)];
  const sourceNotes = block
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^(原片出处|来源|出处)[:：]/.test(l));
  return {
    raw: block,
    paths,
    files: paths.map((p) => p.split('/').pop()),
    links: paths.map((p) => ({
      path: p,
      url: `${repo}/blob/${commit}/${p}`,
    })),
    source_notes: sourceNotes,
  };
}

function parseNumber(raw) {
  const m = String(raw ?? '').match(/(\d+(?:\.\d+)?)\s*s/i);
  return m ? Number(m[1]) : null;
}

function parseSeconds(durationRaw, energyRaw) {
  const fromDuration = parseNumber(durationRaw);
  if (fromDuration !== null) return fromDuration;
  return parseNumber(energyRaw ?? '');
}

/**
 * Extract the numeric seconds hint out of the free-form 时长 prose. Upstream
 * usually writes `5.7s（170f）`; some cards only give frames (`165f（…）`), which
 * we convert at the upstream demo frame rate of 30fps. Technique cards use
 * `n/a` and legitimately have no duration of their own.
 */
export function parseDuration(durationRaw) {
  const raw = String(durationRaw ?? '').replace(/\s+/g, ' ').trim();
  const seconds = raw.match(/(\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?\b/i);
  if (seconds) {
    return { raw, seconds: Number(seconds[1]), frames: Math.round(Number(seconds[1]) * 30), source: 'seconds', note: raw };
  }
  const frames = raw.match(/(\d+)\s*f\b/);
  if (frames) {
    const f = Number(frames[1]);
    return { raw, seconds: Number((f / 30).toFixed(2)), frames: f, source: 'frames_at_30fps', note: raw };
  }
  return { raw, seconds: null, frames: null, source: 'none', note: raw };
}

/**
 * Parse a single card with no gallery context. `loadLibrary` enriches the
 * result with gallery samples, tags, and the content hash.
 */
export function parseCard(markdown, { category = null, fileName = null, galleryCard = null, commit = UPSTREAM_COMMIT, repo = UPSTREAM_REPO } = {}) {
  const { data, body } = parseFrontmatter(markdown);
  const { sections, order } = parseSections(body);
  const name = data.name ?? (fileName ? fileName.replace(/\.md$/, '') : null);
  if (!name) throw new ShotLibraryError('CARD_NAME_MISSING', 'card has no name in frontmatter');
  const referenceRaw = sections['参考实现'] ?? '';
  const reference = parseReferenceImplementation(referenceRaw, { commit, repo });
  if (!reference.paths.length) {
    throw new ShotLibraryError('CARD_REFERENCE_MISSING', `card ${name} has no demo .tsx reference`);
  }
  const rawTags = data['标签'] ?? '';
  const tags = [...new Set(String(rawTags).split(/[、,，]/).map((s) => s.trim()).filter(Boolean))];
  const duration = parseDuration(data['时长'] ?? '');
  const energy = parseEnergy(data['能量'] ?? '');
  const styles = (galleryCard?.styles ?? []).map((s) => ({
    key: s.key,
    label: s.label ?? s.key,
    description: s.description ?? '',
    media_url: s.media?.url ?? null,
    media_type: s.media?.type ?? null,
  }));
  const galleryTags = Array.isArray(galleryCard?.tags) ? galleryCard.tags : [];
  const mergedTags = [...new Set([...tags, ...galleryTags])];
  return {
    schema: CARD_SCHEMA,
    name,
    category,
    file: category ? `skills/pipelines/shot-library/shots/${category}/${name}.md` : null,
    one_liner: data['一句话'] ?? '',
    suitable_for: data['适用'] ?? '',
    duration,
    energy,
    energy_raw: energy.raw,
    tags: mergedTags,
    frontmatter: data,
    summary: galleryCard?.summary ?? data['一句话'] ?? '',
    use: galleryCard?.use ?? data['适用'] ?? '',
    gallery_category: galleryCard?.category ?? null,
    gallery_source: galleryCard?.source ?? null,
    source_url: galleryCard?.sourceUrl ?? null,
    styles,
    samples: styles.map((s) => ({ style_key: s.key, label: s.label, media_url: s.media_url, media_type: s.media_type })),
    reference_implementation: reference,
    sections,
    section_order: order,
  };
}

export function sha256Hex(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export { parseSeconds };
