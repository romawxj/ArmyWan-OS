#!/usr/bin/env node
// RQ-309 evidence generator: WCAG contrast pairs for light & dark themes rendered as
// evidence snapshots (light.png / dark.png via Edge headless when available), plus
// token lint, style-guard and zero-literal-color metrics for the portal stylesheets.
//
//   node tools/design-evidence.mjs
//
// Outputs under evidence/v3/rq-309/: contrast-pairs.json, contrast-summary.json,
// lint.json, style-guard.json, css-metrics.json, light.html|png, dark.html|png,
// evidence.json. Exit code 1 if any pair is below AA (4.5) or any guard/lint check fails.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseDesignFile, summarizeDesign } from '../packages/design/tokens.mjs';
import { lintDesignFile, AA_MINIMUM } from '../packages/design/lint.mjs';
import { contrastPairs, contrastSummary } from '../packages/design/contrast.mjs';
import { guardComposition, guardCss, coverStyle, subtitleStyle } from '../packages/design/style-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'evidence', 'v3', 'rq-309');
fs.mkdirSync(OUT, { recursive: true });

const model = parseDesignFile();
const summary = contrastSummary(model);
const { pairs, skipped } = contrastPairs(model);
const lint = lintDesignFile();
const cover = coverStyle();
const body = subtitleStyle();
const key = subtitleStyle({ tone: 'key' });
const guard = guardComposition({ cover, subtitles: [body, key] });
const guardCssResult = guardCss(fs.readFileSync(path.join(ROOT, 'packages', 'design', 'cover-subtitle.css'), 'utf8'), { region: 'stylesheet' });

const cssFiles = [
  ['portal/portal.css', 'portal'], ['portal/dsh.css', 'portal'], ['portal/deliverables.css', 'portal'],
  ['packages/design/cover-subtitle.css', 'cover-subtitle'], ['portal/tokens.css', 'generated-tokens'],
];
const cssMetrics = cssFiles.map(([file, role]) => {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const hex = (text.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length;
  const fn = (text.match(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/g) || []).length;
  return {
    file, role, colorLiterals: hex + fn, hex, colorFunctions: fn,
    varUsages: (text.match(/var\(--/g) || []).length,
    provenance: role === 'generated-tokens' ? 'generated from DESIGN.md (definitions live here only)' : (hex + fn === 0 ? 'tokens only — zero literal colors' : 'CHECK'),
  };
});
const portalOnly = cssMetrics.filter((item) => item.role !== 'generated-tokens');
const evidence = {
  schema: 'armywan.design-evidence.v1', rq: 'RQ-309', generated_at: new Date().toISOString(),
  upstream: { repo: 'armywan-design', commit: '326ec860e51fce0241ce4d750df0fe880a374759', sections: 8, rules: 11 },
  design: { ...summarizeDesign(model), cssFile: undefined },
  contrast: {
    standard: 'WCAG 2.1 AA (4.5:1 normal text)', minimum: AA_MINIMUM,
    pairCount: summary.pairCount, lightCount: summary.lightCount, darkCount: summary.darkCount, skipped: skipped.length,
    minimumRatio: Number(summary.minimum.toFixed(2)), allPassAA: summary.allPassAA, minLight: summary.minLight, minDark: summary.minDark,
    image_light: 'light.png', image_dark: 'dark.png', snapshot_light: 'light.html', snapshot_dark: 'dark.html',
  },
  lint: { ok: lint.ok, pass: lint.pass, errorCount: lint.errorCount, warningCount: lint.warningCount, infoCount: lint.infoCount, rulesImplemented: lint.rulesImplemented, ruleCounts: lint.ruleCounts },
  styleGuard: {
    positive_verdict: guard.verdict, positive_violations: guard.violations?.length ?? 0,
    css_verdict: guardCssResult.verdict, css_declarations: guardCssResult.declarations,
    note: 'negative fixtures are covered in tests/design.test.mjs: literal color / unknown token / url() / @import → CONDITIONAL_PASS',
  },
  css: { portal_and_cover_literal_colors: portalOnly.reduce((sum, item) => sum + item.colorLiterals, 0), files: cssMetrics },
  verdict: summary.allPassAA && lint.ok && guard.verdict === 'PASS' && guardCssResult.verdict === 'PASS' && portalOnly.every((item) => item.colorLiterals === 0) ? 'PASS' : 'FAIL',
};

function esc(value) { return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function renderTheme(theme) {
  const rows = pairs.filter((pair) => pair.theme === theme);
  const page = theme === 'light' ? { bg: '#efe8d8', fg: '#15251e', muted: '#58655e', rule: '#d6c9b2', panel: '#fcf9f1' } : { bg: '#08110d', fg: '#eff3e9', muted: '#93a59b', rule: '#2a3b33', panel: '#13211b' };
  const cards = rows.map((pair) => {
    const id = `${pair.background.token}/${pair.text.token}`;
    return `<div style="background:${pair.background.hex};color:${pair.text.hex};border:1px solid ${page.rule};border-radius:10px;padding:10px 13px;min-height:82px;display:flex;flex-direction:column;justify-content:space-between;box-sizing:border-box">
      <div style="font:600 17px/1.35 'Microsoft YaHei',sans-serif">${esc(pair.component)} <span style="font-weight:400;opacity:.85">— 口播稿 · 标题字幕 Aa 123</span></div>
      <div style="display:flex;justify-content:space-between;gap:8px;font:12px/1.5 Consolas,monospace;border-top:1px solid currentColor;padding-top:5px;margin-top:6px">
        <span>${esc(id)}</span><span>${pair.ratio.toFixed(2)}:1 ${pair.aa ? 'AA ✓' : 'AA ✗'}${pair.aaa ? ' · AAA' : ''}</span>
      </div>
    </div>`;
  }).join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>ArmyWan-OS · ${theme} contrast evidence (RQ-309)</title></head>
<body style="margin:0;background:${page.bg};color:${page.fg};font-family:'Microsoft YaHei',sans-serif;padding:26px 30px 22px;box-sizing:border-box;width:1200px">
  <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:6px">
    <div style="font:700 25px/1.2 Georgia,serif">ArmyWan-OS · ${theme === 'light' ? '浅色主题' : '深色主题'}对比度证据</div>
    <div style="font:600 13px/1.4 Consolas,monospace;color:${page.muted}">RQ-309 · WCAG 2.1 AA ≥ 4.5:1 · ${rows.length} pairs</div>
  </div>
  <div style="font-size:13px;color:${page.muted};margin-bottom:14px">真实 token 值取自 DESIGN.md front matter，经 packages/design/contrast.mjs 计算；每格展示组件名、背景/文字 token 与实测对比度。</div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:9px">${cards}</div>
  <div style="display:flex;justify-content:space-between;font:12px/1.5 Consolas,monospace;color:${page.muted};margin-top:14px;border-top:1px solid ${page.rule};padding-top:8px">
    <span>minimum ${summary.minimum.toFixed(2)}:1 · allPassAA=${summary.allPassAA} · skipped=${skipped.length}</span><span>generated by tools/design-evidence.mjs · ArmyWan-OS v3</span>
  </div>
</body></html>`;
}

const EDGE_CANDIDATES = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome',
].filter(Boolean);
const edge = EDGE_CANDIDATES.find((candidate) => fs.existsSync(candidate));
const screenshots = {};
for (const theme of ['light', 'dark']) {
  const htmlPath = path.join(OUT, `${theme}.html`);
  const pngPath = path.join(OUT, `${theme}.png`);
  fs.writeFileSync(htmlPath, renderTheme(theme));
  if (edge) {
    const profile = path.join(OUT, `.edge-profile-${theme}-${process.pid}`);
    try {
      const result = spawnSync(edge, [
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
        `--user-data-dir=${profile}`, '--force-device-scale-factor=1', '--window-size=1200,1220',
        `--screenshot=${pngPath}`, `file:///${htmlPath.replaceAll('\\', '/')}`,
      ], { encoding: 'utf8', timeout: 60000 });
      screenshots[theme] = { ok: fs.existsSync(pngPath) && fs.statSync(pngPath).size > 5000, status: result.status, bytes: fs.existsSync(pngPath) ? fs.statSync(pngPath).size : 0, engine: edge };
    } finally {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    }
  } else {
    screenshots[theme] = { ok: false, reason: 'Edge/Chrome not found; HTML snapshots retained', bytes: 0 };
  }
}
evidence.screenshots = screenshots;

fs.writeFileSync(path.join(OUT, 'contrast-pairs.json'), `${JSON.stringify({ generated_at: evidence.generated_at, standard: evidence.contrast.standard, minimum: AA_MINIMUM, pairs }, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'contrast-summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'lint.json'), `${JSON.stringify(lint, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'style-guard.json'), `${JSON.stringify({ positive: { input: { cover, subtitles: [body, key] }, result: guard }, css: guardCssResult, negative_cases: 'see tests/design.test.mjs (literal color, unknown token, external url, @import → CONDITIONAL_PASS)' }, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'css-metrics.json'), `${JSON.stringify({ generated_at: evidence.generated_at, ...evidence.css }, null, 2)}\n`);
fs.writeFileSync(path.join(OUT, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({
  verdict: evidence.verdict, contrast: evidence.contrast, lint: evidence.lint, styleGuard: evidence.styleGuard,
  literalColors: evidence.css.portal_and_cover_literal_colors, screenshots,
  evidence: ['evidence/v3/rq-309/light.png', 'evidence/v3/rq-309/dark.png', 'evidence/v3/rq-309/evidence.json', 'evidence/v3/rq-309/contrast-pairs.json'],
}, null, 2)}\n`);
if (evidence.verdict !== 'PASS') process.exitCode = 1;
