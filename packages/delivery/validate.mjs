import { existsSync } from 'node:fs';
import { resolveDocumentReference } from './paths.mjs';

const ASSET_ATTRS = /\b(?:src|href|poster|action|data-full|data-poster|data-src)\s*=\s*["']([^"']+)["']/gi;
const CSS_URL = /url\(\s*(?:["'])?([^"')]+)(?:["'])?\s*\)/gi;

/**
 * Strict static policy for offline reports.
 * - inline script/style only: no unknown script sources
 * - no iframe/object/embed/base
 * - every non-fragment link/image/media/font target is a registered package member
 * - no protocol-relative, remote, file:, data: or javascript: resource references
 * This is deliberately stronger than a CSP because it rejects before writing.
 */
export function validateHtmlResources(html, { fromFile = 'report.html', allowedResources = new Set() }) {
  if (typeof html !== 'string' || !html.trim()) throw new Error('HTML_RESOURCE_INVALID: empty HTML');
  const problems = [];
  if (/<(?:iframe|object|embed|base)\b/i.test(html)) problems.push('active embedded document or base element is forbidden');
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) problems.push('external script source is forbidden; inline scripts only');
  if (/\bsrcset\s*=/i.test(html)) problems.push('srcset is not allowed in generated reports');
  if (/@import\b/i.test(html)) problems.push('CSS @import is forbidden');
  const check = (raw, kind) => {
    try {
      const resolved = resolveDocumentReference(raw, fromFile, kind);
      if (!resolved.anchorOnly && !allowedResources.has(resolved.target)) problems.push(`${kind} targets unregistered resource ${resolved.target}`);
    } catch (error) { problems.push(error.message); }
  };
  for (const m of html.matchAll(ASSET_ATTRS)) check(m[1], `attribute ${m[0].split('=')[0]}`);
  for (const m of html.matchAll(CSS_URL)) {
    const raw = m[1].trim();
    if (raw.startsWith('#')) continue;
    check(raw, 'CSS url()');
  }
  if (problems.length) {
    const error = new Error(`HTML_RESOURCE_POLICY_VIOLATION (${fromFile}): ${problems.slice(0, 12).join('; ')}`);
    error.code = 'HTML_RESOURCE_POLICY_VIOLATION'; error.problems = problems; throw error;
  }
  return true;
}

export function assertExists(root, rel) {
  if (!existsSync(root + '/' + rel)) throw new Error(`MISSING ${rel}`);
}
