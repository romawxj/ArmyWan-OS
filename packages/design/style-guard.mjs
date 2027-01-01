// ArmyWan-OS style-guard (RQ-309).
// Enforces token provenance for cover / subtitle composition: every colour, family, radius, shadow
// must come from DESIGN.md's exported tokens. Violations never fail silently — the verdict becomes
// CONDITIONAL_PASS with an actionable condition list.
import { parseDesignFile } from './tokens.mjs';

export const STYLE_GUARD_SCHEMA = 'armywan.style-guard.v1';

const TYPO_SUFFIXES = ['family', 'size', 'weight', 'line-height', 'letter-spacing', 'feature', 'variation'];
const TYPO_SCALE = ['title', 'heading', 'subheading', 'body', 'small', 'caption'];
const RADIUS_NAMES = ['none', 'xs', 'sm', 'md', 'lg', 'xl', '2xl', 'pill'];

function buildRegistry(model) {
  const vars = new Map(); // var name -> { category, token, allowedFor: Set<'cover'|'subtitle'> }
  const add = (name, category, token, allowedFor = new Set()) => {
    const existing = vars.get(name);
    if (existing) { for (const region of allowedFor) existing.allowedFor.add(region); return; }
    vars.set(name, { category, token, allowedFor: new Set(allowedFor) });
  };
  const colors = Object.keys(model.colors).map((name) => name.replace(/^dark-/, ''));
  for (const name of new Set(colors)) add(`--${name}`, 'color', name);
  for (const base of ['sans', 'display', 'mono']) add(`--font-${base}`, 'typography', `typography.${base}`);
  for (const scale of Object.keys(model.typography)) {
    for (const suffix of TYPO_SUFFIXES) add(`--type-${scale}-${suffix}`, 'typography', `typography.${scale}.${suffix}`);
  }
  for (const key of Object.keys(model.spacing)) add(`--space-${key}`, 'space', `spacing.${key}`);
  for (const key of Object.keys(model.rounded)) add(`--radius-${key}`, 'radius', `rounded.${key}`);
  add('--shadow', 'shadow', 'shadow');
  add('--shadow-soft', 'shadow', 'shadow-soft');

  const mark = (names, region) => { for (const name of names) { const entry = vars.get(name); if (entry) entry.allowedFor.add(region); } };
  // Cover: deep panel surfaces, ink/muted/brass/on-accent colours, heading/caption/small type, radii, shadow.
  mark(['--deep-panel', '--deep-panel-ink', '--deep-panel-muted', '--brass', '--brass-soft', '--deep-rule', '--deep-veil', '--on-accent'], 'cover');
  mark([...TYPO_SCALE.filter((s) => ['heading', 'caption', 'small', 'title', 'body'].includes(s)).flatMap((s) => TYPO_SUFFIXES.map((x) => `--type-${s}-${x}`))], 'cover');
  mark(RADIUS_NAMES.map((n) => `--radius-${n}`), 'cover');
  mark(['--shadow', '--shadow-soft'], 'cover');
  mark(['--space-3', '--space-4', '--space-6', '--space-7'], 'cover');
  // Subtitle: deep-panel base, ink, muted, brass/primary emphasis, subheading/caption type, small radii.
  mark(['--deep-panel', '--deep-panel-ink', '--deep-panel-muted', '--brass', '--brass-soft', '--primary', '--deep-rule'], 'subtitle');
  mark([...TYPO_SCALE.filter((s) => ['subheading', 'caption', 'small', 'body'].includes(s)).flatMap((s) => TYPO_SUFFIXES.map((x) => `--type-${s}-${x}`))], 'subtitle');
  mark(['--radius-xs', '--radius-sm', '--md', '--md', '--radius-md', '--radius-lg', '--radius-xl', '--radius-pill'].filter((n) => vars.has(n)), 'subtitle');
  mark(['--shadow-soft'], 'subtitle');
  mark(['--space-2', '--space-3', '--space-4', '--space-6'], 'subtitle');
  return vars;
}

const NAMED_COLORS = new Set(['black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'gray', 'grey', 'brown', 'cyan', 'magenta', 'lime', 'navy', 'teal', 'olive', 'maroon', 'silver', 'aqua', 'fuchsia', 'gold', 'ivory', 'beige', 'coral', 'crimson', 'indigo', 'violet', 'turquoise', 'salmon', 'tan']);
const SAFE_KEYWORDS = new Set(['transparent', 'currentcolor', 'inherit', 'initial', 'unset', 'revert', 'none']);

/** Returns literal colour found in a CSS value, or null. */
export function findLiteralColor(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (/#[0-9a-fA-F]{3,8}\b/.test(text)) return { literal: /#[0-9a-fA-F]{3,8}\b/.exec(text)[0], kind: 'hex' };
  const fn = /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/i.exec(text);
  if (fn) return { literal: fn[0], kind: 'function' };
  const words = text.match(/[a-zA-Z]+/g) ?? [];
  for (const word of words) {
    const lower = word.toLowerCase();
    if (NAMED_COLORS.has(lower) && !SAFE_KEYWORDS.has(lower)) return { literal: word, kind: 'named' };
  }
  return null;
}

function varRefs(value) {
  if (typeof value !== 'string') return [];
  return [...value.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)].map((m) => m[1]);
}

function describeAllowed(registry, region) {
  return [...registry.entries()].filter(([, entry]) => entry.allowedFor.has(region)).map(([name]) => name).sort();
}

function collectViolations(value, path, region, registry, findings) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    const literal = findLiteralColor(value);
    if (literal) {
      findings.push({
        path, value, reason: 'literal-color',
        message: `字面色值 ${JSON.stringify(literal.literal)}（${literal.kind}）绕过了 DESIGN.md token。`,
        condition: `把 ${path} 改为 ${region === 'cover' ? '封面' : '字幕'}允许的 var(--…) 或直接删除该属性，让其继承 packages/design/cover-subtitle.css。`,
      });
    }
    for (const name of varRefs(value)) {
      const entry = registry.get(name);
      if (!entry) {
        findings.push({ path, value: name, reason: 'unknown-token', message: `${name} 不是 DESIGN.md 导出的 token。`, condition: `改用已导出的 var(--…)（见 portal/tokens.css），或先在 DESIGN.md 登记并重新生成。` });
      } else if (!entry.allowedFor.has(region)) {
        findings.push({ path, value: name, reason: 'token-not-allowed', message: `${name}（${entry.token}）不属于${region === 'cover' ? '封面' : '字幕'}的 token provenance。`, condition: `改用${region === 'cover' ? '封面' : '字幕'}允许的 token：${describeAllowed(registry, region).filter((n) => n.startsWith('--') && registry.get(n).category === 'color').join('、')}。` });
      }
    }
    return;
  }
  if (Array.isArray(value)) { value.forEach((item, index) => collectViolations(item, `${path}[${index}]`, region, registry, findings)); return; }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) collectViolations(child, path ? `${path}.${key}` : key, region, registry, findings);
  }
}

function verdictFrom(violations, checked, region) {
  const conditions = [...new Set(violations.map((v) => v.condition))];
  const passed = violations.length === 0;
  return {
    schema: STYLE_GUARD_SCHEMA,
    verdict: passed ? 'PASS' : 'CONDITIONAL_PASS',
    pass: passed,
    region,
    checked,
    violations: violations.map(({ condition, ...rest }) => rest),
    conditions: passed ? [] : conditions,
    note: passed ? '封面与字幕的颜色、字体、圆角、阴影全部来自 DESIGN.md 导出的 token。' : '存在未溯源的样式声明：不阻断草稿生成，但必须在发布前按 conditions 修正（VERDICT=CONDITIONAL_PASS）。',
  };
}

/** Guard a structured cover/subtitle composition (style objects from the creative draft). */
export function guardComposition({ cover = {}, subtitles = [], model = parseDesignFile() } = {}) {
  const registry = buildRegistry(model);
  const violations = [];
  collectViolations(cover, 'cover', 'cover', registry, violations);
  const subtitleList = Array.isArray(subtitles) ? subtitles : [subtitles];
  subtitleList.forEach((item, index) => collectViolations(item, `subtitles[${index}]`, 'subtitle', registry, violations));
  const checked = { coverProperties: Object.keys(cover ?? {}).length, subtitleEntries: subtitleList.length };
  return { ...verdictFrom(violations, checked, 'cover+subtitles'), provenance: { source: 'DESIGN.md', digest: model.digest, tokensFile: 'portal/tokens.css' } };
}

/** Guard the cover/subtitle stylesheet text itself (declarations containing literal colours or unknown vars). */
export function guardCss(cssText, { region = 'cover', model = parseDesignFile() } = {}) {
  const registry = buildRegistry(model);
  const violations = [];
  const source = String(cssText ?? '');
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '');
  // Only inspect declaration values (inside braces) and @import / url() resources.
  const blocks = [...stripped.matchAll(/\{([^{}]*)\}/g)];
  for (const block of blocks) {
    const body = block[1];
    const decls = body.split(';');
    for (const decl of decls) {
      const colon = decl.indexOf(':');
      if (colon < 0) continue;
      const prop = decl.slice(0, colon).trim();
      const value = decl.slice(colon + 1).trim();
      if (!prop || !value) continue;
      const literal = findLiteralColor(value);
      if (literal) {
        violations.push({ path: `css.${prop}`, value: literal.literal, reason: 'literal-color', message: `CSS 声明 ${prop} 使用字面色值 ${JSON.stringify(literal.literal)}。`, condition: `把 ${prop} 的字面色值替换为 DESIGN.md token（var(--…)）。` });
      }
      for (const name of varRefs(value)) {
        const entry = registry.get(name);
        if (!entry) violations.push({ path: `css.${prop}`, value: name, reason: 'unknown-token', message: `${name} 不是 DESIGN.md 导出的 token。`, condition: `改用 portal/tokens.css 中存在的 var(--…)。` });
        else if (region !== 'stylesheet' && !entry.allowedFor.has(region)) violations.push({ path: `css.${prop}`, value: name, reason: 'token-not-allowed', message: `${name}（${entry.token}）不属于${region}样式表的 provenance。`, condition: `在 ${region} 样式表中改用允许的 token。` });
      }
    }
  }
  if (/\burl\(\s*['"]?(?!data:)/i.test(stripped) || /@import/i.test(stripped)) {
    violations.push({ path: 'css.resources', value: 'url()/@import', reason: 'external-resource', message: '封面/字幕样式不得引用外部资源。', condition: '删除 url()/ @import；所有视觉用 token 与本地 CSS 完成。' });
  }
  return { ...verdictFrom(violations, { declarations: blocks.reduce((n, b) => n + b[1].split(';').filter((d) => d.includes(':')).length, 0) }, region), provenance: { source: 'DESIGN.md', digest: model.digest } };
}

/** Build the canonical token-only style objects attached to a draft's cover and subtitles. */
export function coverStyle() {
  return {
    backgroundColor: 'var(--deep-panel)',
    color: 'var(--deep-panel-ink)',
    borderColor: 'var(--deep-rule)',
    borderRadius: 'var(--radius-2xl)',
    boxShadow: 'var(--shadow)',
    fontFamily: 'var(--type-heading-family)',
    fontSize: 'var(--type-heading-size)',
    fontWeight: 'var(--type-heading-weight)',
    lineHeight: 'var(--type-heading-line-height)',
    letterSpacing: 'var(--type-heading-letter-spacing)',
    padding: 'var(--space-7)',
  };
}

export function subtitleStyle({ tone = 'body' } = {}) {
  return {
    backgroundColor: 'var(--deep-panel)',
    color: tone === 'key' ? 'var(--brass)' : 'var(--deep-panel-ink)',
    borderRadius: 'var(--radius-md)',
    fontFamily: 'var(--type-subheading-family)',
    fontSize: 'var(--type-subheading-size)',
    fontWeight: 'var(--type-subheading-weight)',
    lineHeight: 'var(--type-subheading-line-height)',
    letterSpacing: 'var(--type-subheading-letter-spacing)',
    padding: 'var(--space-2) var(--space-3)',
  };
}
