// ArmyWan-OS design.md linter.
// Ports the 11 rules and severities of google-labs-code/design.md
// (commit 326ec860e51fce0241ce4d750df0fe880a374759, packages/cli/src/linter/rules)
// into dependency-free JS so the founder clone can run it offline.
import { parseDesignFile, splitColors, resolveRef } from './tokens.mjs';
import { contrastPairs } from './contrast.mjs';

export const UPSTREAM = Object.freeze({
  repo: 'https://github.com/google-labs-code/design.md',
  commit: '326ec860e51fce0241ce4d750df0fe880a374759',
  scope: 'packages/cli/src/linter/rules/* (11 rules)',
  ruleNames: ['broken-ref', 'contrast-ratio', 'missing-primary', 'missing-sections', 'missing-typography', 'omitted-rules', 'orphaned-tokens', 'section-order', 'token-like-ignored', 'token-summary', 'unknown-key'],
});

export const AA_MINIMUM = 4.5;
const SCHEMA_KEYS = ['name', 'description', 'colors', 'typography', 'spacing', 'rounded', 'motion', 'components', 'omitted'];

// Official section order (aliases from upstream spec-config.yaml).
export const SECTIONS = [
  { canonical: 'Overview', aliases: ['Brand & Style'] },
  { canonical: 'Colors' },
  { canonical: 'Typography' },
  { canonical: 'Layout', aliases: ['Layout & Spacing'] },
  { canonical: 'Elevation & Depth', aliases: ['Elevation'] },
  { canonical: 'Shapes' },
  { canonical: 'Motion & Micro-interaction', aliases: ['Motion & Micro-interactions', 'Motion'] },
  { canonical: 'Voice & Content Strategy' },
  { canonical: 'Components' },
  { canonical: "Do's and Don'ts" },
];
const CANONICAL_INDEX = new Map();
SECTIONS.forEach((section, index) => {
  CANONICAL_INDEX.set(section.canonical.toLowerCase(), index);
  for (const alias of section.aliases ?? []) CANONICAL_INDEX.set(alias.toLowerCase(), index);
});

export const RULES = Object.freeze([
  { name: 'broken-ref', severity: 'error', description: 'Component token references must resolve to a defined token of the right family.' },
  { name: 'contrast-ratio', severity: 'warning', description: 'Component backgroundColor/textColor pairs below WCAG AA 4.5:1.' },
  { name: 'missing-primary', severity: 'warning', description: 'A colors section must define a primary token.' },
  { name: 'missing-sections', severity: 'info', description: 'Spacing / rounded sections expected once colors are defined.' },
  { name: 'missing-typography', severity: 'warning', description: 'A typography section is expected.' },
  { name: 'omitted-rules', severity: 'info', description: 'Validates the omitted declaration when present.' },
  { name: 'orphaned-tokens', severity: 'warning', description: 'Color tokens defined but never referenced by a component.' },
  { name: 'section-order', severity: 'warning', description: 'Prose sections must follow the canonical order.' },
  { name: 'token-like-ignored', severity: 'warning', description: 'Unknown token-like top-level keys are ignored by consumers.' },
  { name: 'token-summary', severity: 'info', description: 'Token count summary.' },
  { name: 'unknown-key', severity: 'warning', description: 'Unknown top-level front matter keys.' },
]);

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** MD3 standard families are assumed "in use" by the official orphan rule. */
const MD3_STANDARD_FAMILIES = new Set(['primary', 'secondary', 'tertiary', 'error', 'surface', 'background', 'outline']);
function colorFamily(name) {
  let base = name;
  if (base.startsWith('on-')) base = base.slice(3);
  if (base.startsWith('inverse-')) base = base.slice('inverse-'.length);
  base = base.replace(/-(container|fixed|dim|bright|tint|variant).*$/, '');
  return base;
}

function finding(severity, rule, path, message) {
  return { severity, rule, path, message };
}

/** Run all 11 official-semantics rules against a parsed design model. */
export function lintDesign(model) {
  const findings = [];
  const colors = model.colors ?? {};
  const typography = model.typography ?? {};
  const spacing = model.spacing ?? {};
  const rounded = model.rounded ?? {};
  const components = model.components ?? {};
  const omittedSections = new Set(
    Array.isArray(model.raw?.omitted)
      ? model.raw.omitted.map((item) => String(item?.section ?? item ?? '').toLowerCase())
      : [],
  );

  // 1. broken-ref (+ sub-token family validation)
  for (const [name, comp] of Object.entries(components)) {
    if (!isPlainObject(comp)) continue;
    for (const [prop, value] of Object.entries(comp)) {
      if (typeof value !== 'string') continue;
      const refs = [...value.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1].trim());
      if (refs.length === 0) {
        if (/^#[0-9a-f]{3,8}$/i.test(value.trim()) || /^(rgb|hsl)a?\(/i.test(value.trim())) {
          findings.push(finding('error', 'broken-ref', `components.${name}.${prop}`, `Literal color "${value}" found where a token reference is required.`));
        }
        continue;
      }
      const expectedRoot = prop === 'backgroundColor' || prop === 'textColor' ? 'colors' : prop === 'typography' ? 'typography' : prop === 'rounded' ? 'rounded' : null;
      for (const ref of refs) {
        const resolved = resolveRef(model.data, ref);
        if (!resolved.found) {
          findings.push(finding('error', 'broken-ref', `components.${name}.${prop}`, `Token reference {${ref}} does not resolve to a defined token.`));
        } else if (expectedRoot && !ref.startsWith(`${expectedRoot}.`)) {
          findings.push(finding('error', 'broken-ref', `components.${name}.${prop}`, `{${ref}} must reference a ${expectedRoot} token.`));
        }
      }
    }
  }

  // 2. contrast-ratio
  const { pairs } = contrastPairs(model);
  for (const pair of pairs) {
    if (pair.ratioRaw < AA_MINIMUM) {
      findings.push(finding('warning', 'contrast-ratio', `components.${pair.component}`, `textColor (${pair.text.hex}) on backgroundColor (${pair.background.hex}) has contrast ratio ${pair.ratio.toFixed(2)}:1, below WCAG AA minimum of ${AA_MINIMUM}:1.`));
    }
  }

  // 3. missing-primary
  if (Object.keys(colors).length > 0 && !Object.keys(colors).some((name) => /(^|-)primary(-|$)/.test(name))) {
    findings.push(finding('warning', 'missing-primary', 'colors', 'No primary color token is defined (expected a name containing "primary").'));
  }

  // 4. missing-sections
  if (Object.keys(colors).length > 0) {
    if (Object.keys(spacing).length === 0 && !omittedSections.has('spacing')) {
      findings.push(finding('info', 'missing-sections', 'spacing', 'No spacing tokens are defined; consider adding a spacing scale or declaring omitted.spacing.'));
    }
    if (Object.keys(rounded).length === 0 && !omittedSections.has('rounded')) {
      findings.push(finding('info', 'missing-sections', 'rounded', 'No rounded tokens are defined; consider adding a rounding scale or declaring omitted.rounded.'));
    }
  }

  // 5. missing-typography
  if (Object.keys(typography).length === 0 && !omittedSections.has('typography')) {
    findings.push(finding('warning', 'missing-typography', 'typography', 'No typography tokens are defined.'));
  }

  // 6. omitted-rules
  const omitted = model.raw?.omitted;
  if (omitted !== undefined) {
    if (!Array.isArray(omitted)) {
      findings.push(finding('warning', 'omitted-rules', 'omitted', 'omitted must be a list of { section, reason } entries.'));
    } else {
      const valid = new Set(['colors', 'typography', 'spacing', 'rounded', 'motion', 'components']);
      for (const item of omitted) {
        const sectionName = String(item?.section ?? item ?? '').toLowerCase();
        if (!valid.has(sectionName)) {
          findings.push(finding('warning', 'omitted-rules', 'omitted', `unknown section name '${sectionName}' in omitted key.`));
          continue;
        }
        const present = { colors: Object.keys(colors).length > 0, typography: Object.keys(typography).length > 0, spacing: Object.keys(spacing).length > 0, rounded: Object.keys(rounded).length > 0, components: Object.keys(components).length > 0 }[sectionName];
        if (present) findings.push(finding('warning', 'omitted-rules', 'omitted', `${sectionName} listed in omitted but ${sectionName} tokens are defined — omitted declaration has no effect.`));
        else findings.push(finding('info', 'omitted-rules', `omitted.${sectionName}`, `${sectionName} intentionally omitted — no ${sectionName} tokens will be validated.`));
      }
    }
  }

  // 7. orphaned-tokens (colors only, same as upstream)
  if (Object.keys(components).length > 0) {
    const referenced = new Set();
    for (const comp of Object.values(components)) {
      if (!isPlainObject(comp)) continue;
      for (const value of Object.values(comp)) {
        if (typeof value !== 'string') continue;
        for (const m of value.matchAll(/\{([^{}]+)\}/g)) referenced.add(m[1].trim());
      }
    }
    const referencedFamilies = new Set();
    for (const path of referenced) if (path.startsWith('colors.')) referencedFamilies.add(colorFamily(path.slice('colors.'.length)));
    for (const name of Object.keys(colors)) {
      if (referenced.has(`colors.${name}`)) continue;
      const family = colorFamily(name);
      if (referencedFamilies.has(family)) continue;
      if (MD3_STANDARD_FAMILIES.has(family)) continue;
      findings.push(finding('warning', 'orphaned-tokens', `colors.${name}`, `'${name}' is defined but never referenced by any component.`));
    }
  }

  // 8. section-order
  let highest = -1;
  let highestTitle = '';
  for (const section of model.sections ?? []) {
    const index = CANONICAL_INDEX.get(String(section.title).toLowerCase());
    if (index === undefined) continue;
    if (index < highest) {
      findings.push(finding('warning', 'section-order', section.title, `Section "${section.title}" appears after "${highestTitle}" but the canonical order places it earlier.`));
    } else {
      highest = index;
      highestTitle = section.title;
    }
  }

  // 9. token-like-ignored + 11. unknown-key (top-level)
  for (const key of Object.keys(model.raw ?? {})) {
    if (SCHEMA_KEYS.includes(key)) continue;
    const value = model.raw[key];
    if (isPlainObject(value) && Object.values(value).every((v) => typeof v === 'string' || typeof v === 'number')) {
      findings.push(finding('warning', 'token-like-ignored', key, `Top-level key "${key}" looks like a token group but is not a recognized section; its tokens are ignored.`));
    }
    let closest = null;
    let closestDistance = Infinity;
    for (const known of SCHEMA_KEYS) {
      const distance = levenshtein(key.toLowerCase(), known.toLowerCase());
      if (distance < closestDistance) { closestDistance = distance; closest = known; }
    }
    const suggestion = closest && closestDistance <= 2 ? ` Did you mean "${closest}"?` : '';
    findings.push(finding('warning', 'unknown-key', key, `Unknown top-level key "${key}".${suggestion}`));
  }

  // 10. token-summary (info)
  const parts = [];
  if (Object.keys(colors).length > 0) parts.push(`${Object.keys(colors).length} color${Object.keys(colors).length !== 1 ? 's' : ''}`);
  if (Object.keys(typography).length > 0) parts.push(`${Object.keys(typography).length} typography scale${Object.keys(typography).length !== 1 ? 's' : ''}`);
  if (Object.keys(rounded).length > 0) parts.push(`${Object.keys(rounded).length} rounding level${Object.keys(rounded).length !== 1 ? 's' : ''}`);
  if (Object.keys(spacing).length > 0) parts.push(`${Object.keys(spacing).length} spacing token${Object.keys(spacing).length !== 1 ? 's' : ''}`);
  if (Object.keys(components).length > 0) parts.push(`${Object.keys(components).length} component${Object.keys(components).length !== 1 ? 's' : ''}`);
  if (parts.length > 0) {
    findings.push(finding('info', 'token-summary', 'DESIGN.md', `Design system defines ${parts.join(', ')}.`));
  }

  const order = new Map(RULES.map((rule, index) => [rule.name, index]));
  findings.sort((a, b) => (order.get(a.rule) - order.get(b.rule)) || String(a.path ?? '').localeCompare(String(b.path ?? '')));
  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;
  const ruleCounts = Object.fromEntries(RULES.map((rule) => [rule.name, findings.filter((f) => f.rule === rule.name).length]));
  return {
    schema: 'armywan.design-lint.v1',
    upstream: UPSTREAM,
    file: model.source ?? 'DESIGN.md',
    ok: errorCount === 0,
    pass: errorCount === 0 && warningCount === 0,
    errorCount,
    warningCount,
    infoCount,
    total: findings.length,
    rulesImplemented: RULES.length,
    ruleCounts,
    findings,
  };
}

export function lintDesignFile(file) {
  return lintDesign(parseDesignFile(file));
}

export function formatFindings(result) {
  const lines = [];
  lines.push(`design.md lint — ${result.file}`);
  lines.push(`upstream: ${UPSTREAM.repo} @ ${UPSTREAM.commit} (${result.rulesImplemented} rules)`);
  for (const f of result.findings) {
    lines.push(`${f.severity.toUpperCase().padEnd(7)} ${String(f.rule).padEnd(20)} ${f.path ?? ''} — ${f.message}`);
  }
  lines.push(`result: ${result.errorCount} error(s), ${result.warningCount} warning(s), ${result.infoCount} info — ${result.pass ? 'PASS' : result.ok ? 'PASS (warnings present)' : 'FAIL'}`);
  return lines.join('\n');
}
