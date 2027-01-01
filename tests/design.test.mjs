// RQ-309 — ArmyWan-OS design system: DESIGN.md structure, generated CSS variables,
// official-style lint (11 rules), WCAG contrast evidence and cover/subtitle style guard.
// Positive and negative cases are both covered: the shipped design passes, a mutated
// document fails the expected rules, and a style composition that steps outside its
// token provenance becomes CONDITIONAL_PASS instead of silently passing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DESIGN_FILE,
  TOKENS_CSS_FILE,
  parseDesign,
  parseDesignFile,
  summarizeDesign,
  generateTokensCss,
  readTokensCss,
  checkTokens,
  splitFrontMatter,
} from '../packages/design/tokens.mjs';
import { lintDesign, lintDesignFile, RULES, SECTIONS, UPSTREAM, AA_MINIMUM } from '../packages/design/lint.mjs';
import { contrastPairs, contrastSummary, contrastRatio } from '../packages/design/contrast.mjs';
import {
  guardComposition,
  guardCss,
  coverStyle,
  subtitleStyle,
  findLiteralColor,
} from '../packages/design/style-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PROSE_CHAPTERS = [
  'Overview',
  'Colors',
  'Typography',
  'Layout',
  'Elevation & Depth',
  'Motion & Micro-interaction',
  'Voice & Content Strategy',
];

test('DESIGN.md parses into the official structure: tokens + eight chapters + 11 lint rules', () => {
  const model = parseDesignFile();
  const summary = summarizeDesign(model);

  // Token families are complete and non-trivial.
  assert.equal(summary.colorCount, 74);
  assert.equal(summary.lightColorCount, 37);
  assert.equal(summary.darkColorCount, 37);
  assert.equal(summary.typographyCount, 9);
  assert.equal(summary.spacingCount, 12);
  assert.equal(summary.roundedCount, 8);
  assert.equal(summary.componentCount, 56);

  // Eight chapters in canonical order: seven prose strata followed by Components.
  const titles = model.sections.map((s) => s.title);
  assert.equal(titles.length, 8);
  for (const chapter of PROSE_CHAPTERS) assert.ok(titles.includes(chapter), `missing chapter: ${chapter}`);
  assert.equal(titles[titles.length - 1], 'Components');
  assert.equal(summary.sectionCount, 8);
  for (const section of SECTIONS) {
    assert.ok(['Overview', 'Colors', 'Typography', 'Layout', 'Elevation & Depth', 'Shapes', 'Motion & Micro-interaction', 'Voice & Content Strategy', 'Components', "Do's and Don'ts"].includes(section.canonical), section.canonical);
  }

  // Official lint semantics: 11 rules implemented and upstream commit pinned.
  assert.equal(RULES.length, 11);
  assert.equal(UPSTREAM.commit, '326ec860e51fce0241ce4d750df0fe880a374759');
  assert.equal(AA_MINIMUM, 4.5);
  const lint = lintDesignFile();
  assert.equal(lint.ok, true);
  assert.equal(lint.pass, true);
  assert.equal(lint.errorCount, 0);
  assert.equal(lint.warningCount, 0);
  assert.equal(lint.infoCount, 1);
  assert.equal(lint.rulesImplemented, 11);
  assert.equal(Object.keys(lint.ruleCounts).length, 11);
  assert.deepEqual(lint.ruleCounts, {
    'broken-ref': 0,
    'contrast-ratio': 0,
    'missing-primary': 0,
    'missing-sections': 0,
    'missing-typography': 0,
    'omitted-rules': 0,
    'orphaned-tokens': 0,
    'section-order': 0,
    'token-like-ignored': 0,
    'token-summary': 1,
    'unknown-key': 0,
  });
  assert.equal(lint.findings[0].rule, 'token-summary');
  assert.equal(lint.findings[0].severity, 'info');
});

test('every color token carries a usage annotation and light/dark palettes are mirrored', () => {
  const raw = fs.readFileSync(DESIGN_FILE, 'utf8');
  const { yaml } = splitFrontMatter(raw);
  const lines = yaml.split(/\r?\n/);
  let start = lines.findIndex((line) => /^colors:\s*$/.test(line));
  assert.ok(start >= 0, 'colors block must exist in front matter');
  let total = 0;
  let light = 0;
  let dark = 0;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\S/.test(line) && !line.startsWith('#')) break;
    const match = /^\s{2}([a-z0-9-]+):\s+"([^"]+)"(.*)$/.exec(line);
    if (!match) continue;
    total += 1;
    if (match[1].startsWith('dark-')) dark += 1;
    else light += 1;
    // Value is followed by a human usage comment, e.g. `# 页面底色`.
    assert.ok(/^\s*#\s+\S/.test(match[3]), `color ${match[1]} is missing a usage annotation`);
  }
  assert.equal(total, 74);
  assert.equal(light, 37);
  assert.equal(dark, 37);
  const names = new Set();
  for (const line of lines) {
    const match = /^\s{2}([a-z0-9-]+):\s+"/.exec(line);
    if (match) names.add(match[1]);
  }
  for (const name of names) {
    if (name.startsWith('dark-')) assert.ok(names.has(name.slice(5)), `dark token ${name} has no light counterpart`);
  }
  // Dark tokens are emitted without the `dark-` prefix so they override the light variables.
  const css = readTokensCss();
  assert.ok(css.includes('--paper: #f3eee2;'));
  assert.ok(css.includes('--paper: #0c1612;'));
  assert.ok(!css.includes('--dark-paper'));
});

test('portal/tokens.css is generated from DESIGN.md, matches the generator, and exports every family', () => {
  const model = parseDesignFile();
  const check = checkTokens();
  assert.equal(check.ok, true);
  assert.equal(check.drift, false);
  const css = readTokensCss();
  assert.ok(fs.existsSync(TOKENS_CSS_FILE));
  assert.equal(css, generateTokensCss(model));
  assert.equal(css, fs.readFileSync(path.join(ROOT, 'portal', 'tokens.css'), 'utf8'));

  // Light root, prefers-color-scheme dark and explicit data-theme dark override.
  assert.match(css, /:root \{/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.match(css, /:root\[data-theme="dark"\] \{/);

  // Spot-check the exported families used by the portal CSS and cover/subtitle styles.
  for (const variable of [
    '--paper', '--surface', '--deep-panel', '--deep-rule', '--ink', '--muted', '--primary', '--brass', '--danger', '--warn', '--good',
    '--type-heading-size', '--type-subheading-family', '--type-body-size', '--type-small-size', '--type-mono-size',
    '--space-1', '--space-2', '--space-7', '--radius-md', '--radius-2xl', '--shadow',
  ]) {
    assert.ok(css.includes(`${variable}:`), `tokens.css is missing ${variable}`);
  }
  // A contiguous CSS custom-property for each DESIGN.md color.
  const lightModel = Object.keys(model.colors).filter((name) => !name.startsWith('dark-'));
  for (const name of lightModel) assert.ok(css.includes(`--${name}:`), `missing color variable --${name}`);
});

test('negative fixture: the official-style lint reports the expected rule violations instead of rubber-stamping', () => {
  const bad = [
    '---',
    'name: Broken Fixture',
    'colors:',
    '  paper: "#ffffff" # page background',
    '  ink: "#111111" # primary text',
    '  danger: "#ff0000" # low-contrast accent text',
    '  ghost: "#eeeeee" # defined but never referenced',
    'typography:',
    '  body:',
    '    fontFamily: Inter',
    '    fontSize: 1rem',
    '    fontWeight: 400',
    '    lineHeight: 1.5',
    'components:',
    '  good:',
    '    backgroundColor: "{colors.paper}"',
    '    textColor: "{colors.ink}"',
    '  low:',
    '    backgroundColor: "{colors.paper}"',
    '    textColor: "{colors.danger}"',
    '  broken:',
    '    backgroundColor: "{colors.paper}"',
    '    textColor: "{colors.nope}"',
    '---',
    '',
    '# Broken Fixture',
    '',
    '## Colors',
    '',
    'Use `var(--ghost)` only in prose (token-like text is ignored).',
    '',
    '## Typography',
    '',
    '## Layout',
    '',
    '## Components',
    '',
  ].join('\n');
  const model = parseDesign(bad, 'broken-fixture.md');
  const result = lintDesign(model);
  assert.equal(result.rulesImplemented, 11);
  assert.equal(result.pass, false);
  assert.ok(result.errorCount >= 1, 'broken component reference must be an error');
  assert.ok(result.ruleCounts['broken-ref'] >= 1);
  assert.ok(result.ruleCounts['contrast-ratio'] >= 1, 'paper/danger must trip the WCAG AA rule');
  assert.ok(result.ruleCounts['orphaned-tokens'] >= 1, 'ghost is unreferenced');
  assert.ok(result.findings.some((f) => f.rule === 'contrast-ratio' && f.severity === 'warning'));
  assert.ok(result.findings.some((f) => f.rule === 'broken-ref' && f.severity === 'error'));
  // The same fixture without those defects would pass: the failure is caused by the data.
  const clean = [
    '---',
    'name: Clean Fixture',
    'colors:',
    '  paper: "#ffffff" # page background',
    '  primary: "#111111" # primary text',
    'typography:',
    '  body:',
    '    fontFamily: Inter',
    '    fontSize: 1rem',
    '    fontWeight: 400',
    '    lineHeight: 1.5',
    'spacing:',
    '  one: 4px',
    'rounded:',
    '  sm: 4px',
    'components:',
    '  good:',
    '    backgroundColor: "{colors.paper}"',
    '    textColor: "{colors.primary}"',
    '---',
    '',
    '# Clean Fixture',
    '',
    '## Colors',
    '',
    '## Typography',
    '',
    '## Layout',
    '',
    '## Components',
    '',
  ].join('\n');
  const cleanResult = lintDesign(parseDesign(clean, 'clean-fixture.md'));
  assert.equal(cleanResult.pass, true);
  assert.equal(cleanResult.errorCount, 0);
  assert.equal(cleanResult.warningCount, 0);
});

test('contrast evidence: all 34 light/dark component pairs clear WCAG AA 4.5:1', () => {
  assert.equal(contrastRatio('#000000', '#ffffff').toFixed(2), '21.00');
  assert.ok(contrastRatio('#777777', '#ffffff') < 4.5);
  const model = parseDesignFile();
  const summary = contrastSummary(model);
  const { pairs, skipped } = contrastPairs(model);
  assert.equal(skipped.length, 0);
  assert.equal(summary.skipped, 0);
  assert.ok(summary.pairCount >= 30, `expected >=30 evidence pairs, got ${summary.pairCount}`);
  assert.equal(summary.pairCount, pairs.length);
  assert.equal(summary.lightCount + summary.darkCount, summary.pairCount);
  assert.ok(summary.lightCount >= 15);
  assert.ok(summary.darkCount >= 15);
  assert.equal(summary.allPassAA, true);
  assert.ok(summary.minimum >= 4.5);
  assert.ok(summary.minLight.ratio >= 4.5);
  assert.ok(summary.minDark.ratio >= 4.5);
  assert.equal(summary.minLight.component, 'brass-tag-light');
  assert.equal(summary.minDark.component, 'caption-dark');
  assert.equal(Math.min(summary.minLight.ratio, summary.minDark.ratio), Number(summary.minimum.toFixed(2)));
  for (const pair of pairs) {
    assert.equal(pair.theme, pair.component.endsWith('-dark') ? 'dark' : 'light');
    assert.equal(pair.aa, pair.ratioRaw >= 4.5);
    assert.equal(pair.aaa, pair.ratioRaw >= 7);
    assert.match(pair.background.hex, /^#[0-9a-f]{6}$/i);
    assert.match(pair.text.hex, /^#[0-9a-f]{6}$/i);
    assert.ok(pair.ratio >= 4.5, `${pair.component} (${pair.theme}) only ${pair.ratio}:1`);
  }
});

test('style guard positive cases: cover/subtitle style helpers and CSS stay inside DESIGN.md provenance', () => {
  const cover = coverStyle();
  const body = subtitleStyle();
  const key = subtitleStyle({ tone: 'key' });
  const ok = guardComposition({ cover, subtitles: [body, key] });
  assert.equal(ok.verdict, 'PASS');
  assert.equal(ok.pass, true);
  assert.equal(ok.violations.length, 0);
  assert.equal(ok.conditions.length, 0);
  assert.equal(ok.checked.coverProperties, 11);
  assert.equal(ok.checked.subtitleEntries, 2);
  assert.equal(ok.schema, 'armywan.style-guard.v1');
  assert.equal(ok.provenance.tokensFile, 'portal/tokens.css');
  assert.equal(ok.provenance.source, 'DESIGN.md');
  // The standalone stylesheet only references tokens that exist and no literal colors.
  const css = fs.readFileSync(path.join(ROOT, 'packages', 'design', 'cover-subtitle.css'), 'utf8');
  const gcss = guardCss(css, { region: 'stylesheet' });
  assert.equal(gcss.verdict, 'PASS');
  assert.equal(gcss.pass, true);
  assert.ok(gcss.checked.declarations > 50);
  assert.equal(gcss.violations.length, 0);
  // findLiteralColor distinguishes token references from raw colors.
  assert.equal(findLiteralColor('var(--ink)'), null);
  assert.equal(findLiteralColor('#ff0000').literal, '#ff0000');
  assert.equal(findLiteralColor('#ff0000').kind, 'hex');
  assert.equal(findLiteralColor('rgb(1, 2, 3)').kind, 'function');
  assert.match(findLiteralColor('rgb(1, 2, 3)').literal, /^rgb\(/);
});

test('style guard negative cases: literal colors / foreign tokens degrade to CONDITIONAL_PASS with explicit conditions', () => {
  // (1) Literal color in the cover style.
  const literal = guardComposition({
    cover: { ...coverStyle(), backgroundColor: '#ff0000' },
    subtitles: [subtitleStyle()],
  });
  assert.equal(literal.verdict, 'CONDITIONAL_PASS');
  assert.equal(literal.pass, false);
  assert.ok(literal.violations.some((v) => v.reason === 'literal-color' && v.value === '#ff0000'));
  assert.ok(literal.conditions.length >= 1);
  assert.ok(literal.conditions.some((line) => /cover\.backgroundColor|var\(--/i.test(line)));

  // (2) Cover/subtitle token that exists but is outside that region's provenance.
  const foreign = guardComposition({ cover: coverStyle(), subtitles: [{ color: 'var(--warn)' }] });
  assert.equal(foreign.verdict, 'CONDITIONAL_PASS');
  assert.equal(foreign.pass, false);
  assert.ok(foreign.violations.some((v) => v.reason === 'token-not-allowed'));
  assert.ok(foreign.violations.some((v) => v.path.startsWith('subtitles[0]')));

  // (3) Stylesheet literal and unknown variable.
  const cssLiteral = guardCss('.cover { background: #ff0000; color: var(--deep-panel-ink); }', { region: 'cover' });
  assert.equal(cssLiteral.verdict, 'CONDITIONAL_PASS');
  assert.equal(cssLiteral.pass, false);
  assert.ok(cssLiteral.violations.some((v) => v.reason === 'literal-color'));

  // (4) Unknown variable and external resource in a stylesheet.
  const cssUnknown = guardCss('.cover { color: var(--does-not-exist); }', { region: 'cover' });
  assert.equal(cssUnknown.verdict, 'CONDITIONAL_PASS');
  assert.ok(cssUnknown.violations.some((v) => v.reason === 'unknown-token' && v.value === '--does-not-exist'));
  const cssExternal = guardCss('.cover { background: url(https://evil.example/x.png); }', { region: 'cover' });
  assert.equal(cssExternal.verdict, 'CONDITIONAL_PASS');
  assert.ok(cssExternal.violations.some((v) => v.reason === 'external-resource'));

  // The clean composition still passes, proving the conditional verdicts came from the mutations.
  assert.equal(guardComposition({ cover: coverStyle(), subtitles: [subtitleStyle()] }).verdict, 'PASS');
});
