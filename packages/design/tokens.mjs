// ArmyWan-OS design tokens — single source of truth is /DESIGN.md.
// Parses the YAML front matter and emits portal/tokens.css (light + dark CSS custom properties).
// Official design.md structure: https://github.com/google-labs-code/design.md
// (commit 326ec860e51fce0241ce4d750df0fe880a374759)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

export const DESIGN_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(DESIGN_DIR, '..', '..');
export const DESIGN_FILE = path.join(REPO_ROOT, 'DESIGN.md');
export const TOKENS_CSS_FILE = path.join(REPO_ROOT, 'portal', 'tokens.css');
export const TOKENS_SCHEMA = 'armywan.design-tokens.v1';

export class DesignTokenError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'DesignTokenError';
    this.details = details;
  }
}

export function splitFrontMatter(markdown) {
  const text = String(markdown ?? '').replace(/^\uFEFF/, '');
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) {
    throw new DesignTokenError('DESIGN.md must start with a YAML front matter block (---).');
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) throw new DesignTokenError('DESIGN.md front matter is not closed with ---.');
  return { yaml: match[1], body: text.slice(match[0].length) };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Parse a markdown DESIGN.md into a normalized design model. */
export function parseDesign(markdown, source = 'DESIGN.md') {
  const { yaml, body } = splitFrontMatter(markdown);
  let data;
  try {
    data = parseYaml(yaml);
  } catch (error) {
    throw new DesignTokenError(`Invalid YAML front matter in ${source}: ${error.message}`);
  }
  if (!isObject(data)) throw new DesignTokenError(`${source}: front matter must be a YAML object.`);
  for (const key of ['colors', 'typography', 'spacing', 'rounded', 'components']) {
    if (data[key] !== undefined && !isObject(data[key])) {
      throw new DesignTokenError(`${source}: "${key}" must be a mapping.`);
    }
  }
  const colors = isObject(data.colors) ? { ...data.colors } : {};
  const typography = isObject(data.typography) ? { ...data.typography } : {};
  const spacing = isObject(data.spacing) ? { ...data.spacing } : {};
  const rounded = isObject(data.rounded) ? { ...data.rounded } : {};
  const components = isObject(data.components) ? { ...data.components } : {};
  return {
    source,
    name: data.name ?? '',
    description: data.description ?? '',
    raw: data,
    data,
    colors,
    typography,
    spacing,
    rounded,
    components,
    body,
    sections: parseSections(body),
    digest: crypto.createHash('sha256').update(yaml).digest('hex').slice(0, 16),
  };
}

export function parseDesignFile(file = DESIGN_FILE) {
  return parseDesign(fs.readFileSync(file, 'utf8'), path.basename(file));
}

/** Extract H2 headings from markdown body, skipping fenced code blocks. */
export function parseSections(body) {
  const sections = [];
  let inFence = false;
  let fence = '';
  const lines = String(body ?? '').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = /^\s*(```+|~~~+)/.exec(line);
    if (fenceMatch) {
      if (!inFence) { inFence = true; fence = fenceMatch[1][0]; } else if (fenceMatch[1][0] === fence) { inFence = false; }
      continue;
    }
    if (inFence) continue;
    const heading = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) sections.push({ title: heading[1].trim(), line: index + 1 });
  }
  return sections;
}

/** Split the colors map into a light and a dark map (dark tokens use the `dark-` prefix). */
export function splitColors(colors) {
  const light = {};
  const dark = {};
  const darkOnly = [];
  for (const [name, value] of Object.entries(colors)) {
    if (name.startsWith('dark-')) {
      const base = name.slice('dark-'.length);
      if (Object.prototype.hasOwnProperty.call(light, base)) {
        // Two-pass ordering issue: light was already seen. Record for pairing below.
      }
      dark[base] = value;
    } else {
      light[name] = value;
    }
  }
  for (const name of Object.keys(dark)) {
    if (!Object.prototype.hasOwnProperty.call(light, name)) darkOnly.push(name);
  }
  const lightOnly = Object.keys(light).filter((name) => !Object.prototype.hasOwnProperty.call(dark, name));
  return { light, dark, lightOnly, darkOnly };
}

/** Resolve a `{a.b.c}` reference against the parsed YAML data. */
export function resolveRef(data, ref) {
  const parts = String(ref).split('.');
  let cursor = data;
  for (const part of parts) {
    if (!isObject(cursor) || !Object.prototype.hasOwnProperty.call(cursor, part)) {
      return { found: false, value: undefined };
    }
    cursor = cursor[part];
  }
  return { found: true, value: cursor };
}

/** Validate that the design model is internally consistent before generating CSS. */
export function validateDesign(model) {
  const errors = [];
  const { colors } = model;
  const split = splitColors(colors);
  if (split.darkOnly.length > 0) errors.push(`dark colors without a light counterpart: ${split.darkOnly.join(', ')}`);
  if (split.lightOnly.length > 0) errors.push(`light colors without a dark counterpart: ${split.lightOnly.join(', ')}`);
  if (split.light.primary === undefined) errors.push('colors.primary is required (official missing-primary rule).');
  for (const [name, value] of Object.entries(colors)) {
    if (typeof value !== 'string' || !value.trim()) errors.push(`colors.${name} must be a non-empty color string.`);
  }
  for (const key of ['title', 'heading', 'subheading', 'body', 'small', 'caption', 'sans', 'display', 'mono']) {
    if (!model.typography[key]) errors.push(`typography.${key} is required.`);
  }
  const allowedTypography = new Set(['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'fontFeature', 'fontVariation']);
  for (const [key, token] of Object.entries(model.typography)) {
    if (!isObject(token)) { errors.push(`typography.${key} must be a mapping.`); continue; }
    if (!token.fontFamily) errors.push(`typography.${key}.fontFamily is required.`);
    for (const prop of Object.keys(token)) if (!allowedTypography.has(prop)) errors.push(`typography.${key}.${prop} is not an official typography property.`);
  }
  for (const [key, value] of Object.entries(model.spacing)) {
    if (typeof value !== 'string' || !/^\d+(\.\d+)?(px|rem|em)$/.test(value)) errors.push(`spacing.${key} must be a px/rem/em dimension, got ${JSON.stringify(value)}.`);
  }
  for (const [key, value] of Object.entries(model.rounded)) {
    if (typeof value !== 'string' || !/^\d+(\.\d+)?(px|rem|em|%)$/.test(value)) errors.push(`rounded.${key} must be a dimension, got ${JSON.stringify(value)}.`);
  }
  const allowedComponentProps = new Set(['backgroundColor', 'textColor', 'typography', 'rounded', 'padding', 'size', 'height', 'width']);
  for (const [name, comp] of Object.entries(model.components)) {
    if (!isObject(comp)) { errors.push(`components.${name} must be a mapping.`); continue; }
    for (const [prop, value] of Object.entries(comp)) {
      if (!allowedComponentProps.has(prop)) errors.push(`components.${name}.${prop} is not an official component sub-token.`);
      if (typeof value !== 'string') { errors.push(`components.${name}.${prop} must be a token reference string.`); continue; }
      const refs = [...value.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1].trim());
      for (const ref of refs) {
        const resolved = resolveRef(model.data, ref);
        if (!resolved.found) errors.push(`components.${name}.${prop} references unknown token {${ref}}.`);
      }
      const expectedRoot = prop === 'backgroundColor' || prop === 'textColor' ? 'colors' : prop === 'typography' ? 'typography' : 'rounded';
      if (refs.length === 0) errors.push(`components.${name}.${prop} must reference a token.`);
      for (const ref of refs) if (!ref.startsWith(`${expectedRoot}.`)) errors.push(`components.${name}.${prop} must reference ${expectedRoot}.*, got {${ref}}.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function cssDeclarations(lines, indent) {
  return lines.map((line) => `${indent}${line}`);
}

function colorLines(colors) {
  const lines = [];
  for (const [name, value] of Object.entries(colors)) lines.push(`--${name}: ${value};`);
  return lines;
}

function typographyLines(typography) {
  const lines = [];
  for (const [key, token] of Object.entries(typography)) {
    const t = isObject(token) ? token : {};
    if (['sans', 'display', 'mono'].includes(key) && t.fontFamily) lines.push(`--font-${key}: ${t.fontFamily};`);
    lines.push(`--type-${key}-family: ${t.fontFamily};`);
    if (t.fontSize !== undefined) lines.push(`--type-${key}-size: ${t.fontSize};`);
    if (t.fontWeight !== undefined) lines.push(`--type-${key}-weight: ${t.fontWeight};`);
    if (t.lineHeight !== undefined) lines.push(`--type-${key}-line-height: ${t.lineHeight};`);
    if (t.letterSpacing !== undefined) lines.push(`--type-${key}-letter-spacing: ${t.letterSpacing};`);
    if (t.fontFeature !== undefined) lines.push(`--type-${key}-feature: ${t.fontFeature};`);
    if (t.fontVariation !== undefined) lines.push(`--type-${key}-variation: ${t.fontVariation};`);
  }
  return lines;
}

function spacingLines(spacing) {
  return Object.entries(spacing).map(([key, value]) => `--space-${key}: ${value};`);
}

function roundedLines(rounded) {
  return Object.entries(rounded).map(([key, value]) => `--radius-${key}: ${value};`);
}

/** Generate the full portal/tokens.css text. Deterministic (no timestamp). */
export function generateTokensCss(model) {
  const check = validateDesign(model);
  if (!check.ok) throw new DesignTokenError(`DESIGN.md is not generatable:\n- ${check.errors.join('\n- ')}`, check.errors);
  const { light, dark } = splitColors(model.colors);
  const shared = [
    ...typographyLines(model.typography),
    ...spacingLines(model.spacing),
    ...roundedLines(model.rounded),
    '--shadow: 0 24px 65px var(--shadow-color);',
    '--shadow-soft: 0 8px 28px var(--shadow-soft-color);',
  ];
  const lightColors = colorLines(light);
  const darkColors = colorLines(dark);
  const out = [];
  out.push('/* AUTO-GENERATED from DESIGN.md — do not edit by hand.');
  out.push(` * source digest: sha256:${model.digest} · schema: ${TOKENS_SCHEMA}`);
  out.push(' * regenerate: node tools/design-tokens.mjs --write · verify: node tools/design-tokens.mjs --check');
  out.push(' * dark-* tokens in DESIGN.md are emitted without the prefix so they override light variables. */');
  out.push(':root {');
  out.push('  color-scheme: light;');
  out.push(...cssDeclarations([...lightColors, ...shared], '  '));
  out.push('}');
  out.push('');
  out.push('@media (prefers-color-scheme: dark) {');
  out.push('  :root:not([data-theme="light"]) {');
  out.push('    color-scheme: dark;');
  out.push(...cssDeclarations(darkColors, '    '));
  out.push('  }');
  out.push('}');
  out.push('');
  out.push(':root[data-theme="dark"] {');
  out.push('  color-scheme: dark;');
  out.push(...cssDeclarations(darkColors, '  '));
  out.push('}');
  out.push('');
  return out.join('\n');
}

export function readTokensCss(file = TOKENS_CSS_FILE) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

export function checkTokens({ designFile = DESIGN_FILE, cssFile = TOKENS_CSS_FILE } = {}) {
  const model = parseDesignFile(designFile);
  const expected = generateTokensCss(model);
  const actual = readTokensCss(cssFile);
  return { ok: actual === expected, drift: actual !== expected, expected, actual, model, cssFile };
}

export function writeTokens({ designFile = DESIGN_FILE, cssFile = TOKENS_CSS_FILE } = {}) {
  const model = parseDesignFile(designFile);
  const css = generateTokensCss(model);
  fs.mkdirSync(path.dirname(cssFile), { recursive: true });
  fs.writeFileSync(cssFile, css, 'utf8');
  return { css, model, cssFile };
}

/** Programmatic summary for reports: counts + names by category. */
export function summarizeDesign(model = parseDesignFile()) {
  const split = splitColors(model.colors);
  return {
    schema: TOKENS_SCHEMA,
    source: 'DESIGN.md',
    digest: model.digest,
    name: model.name,
    colorCount: Object.keys(model.colors).length,
    lightColorCount: Object.keys(split.light).length,
    darkColorCount: Object.keys(split.dark).length,
    typographyCount: Object.keys(model.typography).length,
    typographyExports: Object.keys(model.typography).flatMap((key) => ['family', 'size', 'weight', 'line-height', 'letter-spacing'].map((suffix) => `--type-${key}-${suffix}`)),
    spacingCount: Object.keys(model.spacing).length,
    roundedCount: Object.keys(model.rounded).length,
    componentCount: Object.keys(model.components).length,
    sectionCount: model.sections.length,
    sections: model.sections.map((section) => section.title),
    cssFile: 'portal/tokens.css',
    summary: `DESIGN.md defines ${Object.keys(model.colors).length} colors, ${Object.keys(model.typography).length} typography tokens, ${Object.keys(model.spacing).length} spacing tokens, ${Object.keys(model.rounded).length} rounding tokens, ${Object.keys(model.components).length} components, and ${model.sections.length} prose chapters.`,
  };
}
