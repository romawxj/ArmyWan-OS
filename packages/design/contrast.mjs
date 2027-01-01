// WCAG 2.x contrast helpers used by the design linter, tests and evidence generator.
// Deliberately dependency-free so it can ship inside the ArmyWan desktop clone.

export function parseColor(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim().toLowerCase();
  if (!value) return null;

  let m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(value);
  if (m) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map((c) => c + c).join('');
    if (hex.length === 6) hex += 'ff';
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = parseInt(hex.slice(6, 8), 16) / 255;
    return { r, g, b, a, hex: `#${hex.slice(0, 6)}`, source: 'hex' };
  }

  m = /^rgba?\(\s*([^)]+)\s*\)$/.exec(value);
  if (m) {
    const parts = m[1].split(/[,\s/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const nums = parts.slice(0, 3).map((part) => (part.endsWith('%') ? (parseFloat(part) / 100) * 255 : parseFloat(part)));
    if (nums.some((n) => Number.isNaN(n))) return null;
    let a = 1;
    if (parts[3] !== undefined) {
      const raw = parts[3];
      a = raw.endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
      if (Number.isNaN(a)) return null;
    }
    const [r, g, b] = nums.map((n) => Math.max(0, Math.min(255, Math.round(n))));
    a = Math.max(0, Math.min(1, a));
    const toHex = (n) => n.toString(16).padStart(2, '0');
    return { r, g, b, a, hex: `#${toHex(r)}${toHex(g)}${toHex(b)}`, source: 'rgb' };
  }
  return null;
}

function linearize(channel) {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color) {
  const c = typeof color === 'string' ? parseColor(color) : color;
  if (!c) throw new Error('Unparseable color for luminance.');
  return 0.2126 * linearize(c.r) + 0.7152 * linearize(c.g) + 0.0722 * linearize(c.b);
}

export function contrastRatio(a, b) {
  const ca = typeof a === 'string' ? parseColor(a) : a;
  const cb = typeof b === 'string' ? parseColor(b) : b;
  if (!ca || !cb) return null;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Resolve every component's backgroundColor + textColor pair.
 * Alpha backgrounds are skipped for text contrast (they are decorative overlays in this system).
 */
export function contrastPairs(model) {
  const pairs = [];
  const skipped = [];
  for (const [component, def] of Object.entries(model.components)) {
    if (!def || typeof def !== 'object') continue;
    const bgRef = /^\{([^{}]+)\}$/.exec(String(def.backgroundColor ?? '').trim());
    const fgRef = /^\{([^{}]+)\}$/.exec(String(def.textColor ?? '').trim());
    if (!bgRef || !fgRef) continue;
    const bgName = bgRef[1].trim().replace(/^colors\./, '');
    const fgName = fgRef[1].trim().replace(/^colors\./, '');
    const bgRaw = model.colors[bgName];
    const fgRaw = model.colors[fgName];
    const bg = parseColor(bgRaw);
    const fg = parseColor(fgRaw);
    if (!bg || !fg) { skipped.push({ component, reason: 'unparseable-color', background: bgRaw, text: fgRaw }); continue; }
    if (bg.a < 1 || fg.a < 1) { skipped.push({ component, reason: 'alpha-color', background: bgRaw, text: fgRaw }); continue; }
    const ratio = contrastRatio(bg, fg);
    pairs.push({
      component,
      theme: component.endsWith('-dark') ? 'dark' : 'light',
      background: { token: bgName, value: bgRaw, hex: bg.hex },
      text: { token: fgName, value: fgRaw, hex: fg.hex },
      ratio: Number(ratio.toFixed(2)),
      ratioRaw: ratio,
      aa: ratio >= 4.5,
      aaa: ratio >= 7,
    });
  }
  return { pairs, skipped };
}

export function contrastSummary(model) {
  const { pairs, skipped } = contrastPairs(model);
  const themes = { light: pairs.filter((p) => p.theme === 'light'), dark: pairs.filter((p) => p.theme === 'dark') };
  const min = (list) => list.reduce((acc, p) => (acc === null || p.ratioRaw < acc.ratioRaw ? p : acc), null);
  const minLight = min(themes.light);
  const minDark = min(themes.dark);
  return {
    pairCount: pairs.length,
    lightCount: themes.light.length,
    darkCount: themes.dark.length,
    skipped: skipped.length,
    skippedPairs: skipped,
    minLight: minLight ? { component: minLight.component, ratio: minLight.ratio, background: minLight.background.token, text: minLight.text.token } : null,
    minDark: minDark ? { component: minDark.component, ratio: minDark.ratio, background: minDark.background.token, text: minDark.text.token } : null,
    minimum: pairs.reduce((acc, p) => Math.min(acc, p.ratioRaw), Infinity),
    allPassAA: pairs.every((p) => p.aa),
    pairs,
  };
}
