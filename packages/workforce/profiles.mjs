/**
 * RQ-310 employee profiles: roles/profiles/<id>.md in the adapted five-section
 * agency-agents shape. This module parses, validates, normalizes and loads them.
 * It never writes to shared registries; binding is validated separately.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { sha256Hex } from '../audit/index.mjs';
import {
  ADVISOR_IDS,
  ADVISOR_TRIGGERS,
  PROFILE_SCHEMA,
  REQUIRED_ROLE_IDS,
  isNonEmptyString,
  isPlainObject,
} from './constants.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WORKFORCE_ROOT = path.resolve(HERE, '..', '..');
export const PROFILES_DIR = path.join(WORKFORCE_ROOT, 'roles', 'profiles');
export const MODEL_REGISTRY_REL = 'integrations/dsh-settings/model-registry.yaml';
export const MODEL_REGISTRY_PATH = path.join(WORKFORCE_ROOT, MODEL_REGISTRY_REL);
export const WORKFORCE_UPSTREAM_COMMIT = 'fd23acfd643df79c208da537d94a2ba7afc1fe6a';

/** Canonical section keys, the Chinese base heading, and minimum body length. */
export const SECTION_DEFS = Object.freeze([
  Object.freeze({ key: 'personality', base: '人格', minChars: 120 }),
  Object.freeze({ key: 'mission', base: '使命', minChars: 120 }),
  Object.freeze({ key: 'workflow', base: '工作流', minChars: 300 }),
  Object.freeze({ key: 'deliverables', base: '交付标准', minChars: 200 }),
  Object.freeze({ key: 'success_metrics', base: '成功指标', minChars: 250 }),
]);

export const SECTION_ALIASES = Object.freeze(
  Object.fromEntries(SECTION_DEFS.map((section) => [section.base, section.key])),
);

/**
 * Section 1 metrics, in the order every profile must declare them. Each role's
 * frontmatter and success-metrics section must use these exact labels, targets
 * and normalized comparator/value pairs so the org can aggregate them uniformly.
 */
export const REQUIRED_METRIC_SPECS = Object.freeze({
  qa_first_pass_rate: Object.freeze({
    label: '质检首过率',
    target: '≥80%',
    value: 0.8,
    comparator: 'gte',
  }),
  avg_rework_count: Object.freeze({
    label: '平均回炉次数',
    target: '≤1 次/单',
    value: 1,
    comparator: 'lte',
  }),
  recovery_success_rate: Object.freeze({
    label: '恢复成功率',
    target: '=100%',
    value: 1,
    comparator: 'eq',
  }),
  per_order_cost: Object.freeze({
    label: '单单模型与渲染花费',
    target: '≤20% 偏差',
    value: 0.2,
    comparator: 'lte',
  }),
  citation_coverage: Object.freeze({
    label: '事实断言引用覆盖率',
    target: '=100%',
    value: 1,
    comparator: 'eq',
  }),
});

export const METRIC_KEYS = Object.freeze(Object.keys(REQUIRED_METRIC_SPECS));

/**
 * Parse a profile markdown file into frontmatter, canonical section bodies,
 * extracted example code blocks, and structural parse errors.
 */
export function parseProfileMarkdown(markdown, { file = '<memory>' } = {}) {
  const errors = [];
  const emptySections = Object.fromEntries(SECTION_DEFS.map((section) => [section.key, undefined]));

  if (typeof markdown !== 'string' || markdown.length === 0) {
    return {
      file,
      frontmatter: {},
      sections: emptySections,
      sectionMeta: [],
      examples: [],
      errors: [{ code: 'PROFILE_EMPTY', message: 'profile markdown is empty or not a string' }],
      contentHash: sha256Hex(String(markdown ?? '')),
      rawText: String(markdown ?? ''),
    };
  }

  const text = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const contentHash = sha256Hex(text);

  if (!text.startsWith('---\n')) {
    return {
      file,
      frontmatter: {},
      sections: emptySections,
      sectionMeta: [],
      examples: [],
      errors: [{ code: 'FRONTMATTER_MISSING', message: 'profile must start with YAML frontmatter delimited by ---' }],
      contentHash,
      rawText: text,
    };
  }

  const end = text.indexOf('\n---\n', 4);
  if (end === -1) {
    return {
      file,
      frontmatter: {},
      sections: emptySections,
      sectionMeta: [],
      examples: [],
      errors: [{ code: 'FRONTMATTER_UNTERMINATED', message: 'YAML frontmatter closing delimiter is missing' }],
      contentHash,
      rawText: text,
    };
  }

  let frontmatter = {};
  try {
    frontmatter = YAML.parse(text.slice(4, end));
  } catch (error) {
    errors.push({ code: 'FRONTMATTER_INVALID', message: `YAML frontmatter parse error: ${error.message}` });
  }
  if (!isPlainObject(frontmatter)) {
    errors.push({ code: 'FRONTMATTER_NOT_OBJECT', message: 'YAML frontmatter must be a mapping' });
    frontmatter = {};
  }

  const body = text.slice(end + 5);
  const buckets = [];
  let current = null;
  let inFence = false;
  for (const line of body.split('\n')) {
    // Markdown examples may contain their own "## " headings; never treat
    // fenced lines as profile section headings.
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      if (current) current.lines.push(line);
      continue;
    }
    const match = inFence ? null : /^##\s+(.+?)\s*$/.exec(line);
    if (match) {
      const rawHeading = match[1];
      const stripped = rawHeading
        .replace(/^[一二三四五六七八九十]+[、.．]\s*/, '')
        .replace(/^\d+[.、)]\s*/, '')
        .trim();
      const base = stripped.replace(/[（(].*$/, '').trim();
      current = { heading: rawHeading, base, key: SECTION_ALIASES[base] ?? null, lines: [] };
      buckets.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }

  const sections = { ...emptySections };
  const sectionMeta = [];
  for (const bucket of buckets) {
    if (!bucket.key) {
      errors.push({ code: 'UNKNOWN_SECTION', message: `unknown level-2 section heading: ${bucket.heading}` });
      continue;
    }
    if (sections[bucket.key] !== undefined) {
      errors.push({ code: 'DUPLICATE_SECTION', message: `duplicate section: ${bucket.base}` });
      continue;
    }
    const content = bucket.lines.join('\n').trim();
    sections[bucket.key] = content;
    sectionMeta.push({ key: bucket.key, base: bucket.base, heading: bucket.heading, chars: content.length });
  }

  const examples = [];
  const deliverables = sections.deliverables ?? '';
  const fence = /```[^\n]*\n([\s\S]*?)```/g;
  let found;
  while ((found = fence.exec(deliverables)) !== null) {
    const code = found[1].trim();
    if (code.length > 0) examples.push(code);
  }

  return {
    file,
    frontmatter,
    sections,
    sectionMeta,
    examples,
    errors,
    contentHash,
    rawText: text,
  };
}

/**
 * Validate a parsed profile. Returns { ok, errors, profile } where profile is
 * the normalized shape described by schemas/v3/role-profile.schema.json.
 */
export function validateProfile(parsed, { expectedId } = {}) {
  const errors = [];
  const add = (code, message) => errors.push({ code, message });
  if (!isPlainObject(parsed)) {
    return { ok: false, errors: [{ code: 'PROFILE_INVALID', message: 'parsed profile must be an object' }], profile: null };
  }
  for (const error of parsed.errors ?? []) errors.push(error);
  const fm = isPlainObject(parsed.frontmatter) ? parsed.frontmatter : {};
  const sections = parsed.sections ?? {};

  // Identity and frontmatter.
  if (fm.schema !== PROFILE_SCHEMA) {
    add('PROFILE_SCHEMA_INVALID', `schema must be ${PROFILE_SCHEMA}`);
  }
  if (!isNonEmptyString(fm.id)) {
    add('PROFILE_ID_MISSING', 'frontmatter.id is required');
  } else {
    if (!REQUIRED_ROLE_IDS.includes(fm.id)) add('UNKNOWN_ROLE_ID', `unknown workforce role id: ${fm.id}`);
    if (expectedId && fm.id !== expectedId) {
      add('PROFILE_ID_MISMATCH', `frontmatter.id (${fm.id}) must match file name (${expectedId})`);
    }
  }
  for (const field of ['name', 'english_name', 'tier', 'reports_to']) {
    if (!isNonEmptyString(fm[field])) add('PROFILE_FIELD_MISSING', `frontmatter.${field} is required`);
  }

  // Upstream provenance.
  const upstream = fm.upstream;
  if (!isPlainObject(upstream)) {
    add('UPSTREAM_MISSING', 'frontmatter.upstream is required');
  } else {
    if (upstream.repo !== 'agency-agents') add('UPSTREAM_REPO_INVALID', 'upstream.repo must be agency-agents');
    if (typeof upstream.commit !== 'string' || !/^[a-f0-9]{40}$/.test(upstream.commit)) {
      add('UPSTREAM_COMMIT_INVALID', 'upstream.commit must be a 40-character lowercase git hash');
    } else if (upstream.commit !== WORKFORCE_UPSTREAM_COMMIT) {
      add('UPSTREAM_COMMIT_MISMATCH', `upstream.commit must be the pinned ${WORKFORCE_UPSTREAM_COMMIT}`);
    }
    if (!Array.isArray(upstream.source_paths) || upstream.source_paths.length === 0) {
      add('UPSTREAM_SOURCES_MISSING', 'upstream.source_paths must be a non-empty array');
    } else {
      for (const sourcePath of upstream.source_paths) {
        if (!isNonEmptyString(sourcePath) || !sourcePath.endsWith('.md') || path.isAbsolute(sourcePath)) {
          add('UPSTREAM_SOURCE_INVALID', `upstream source path must be a relative .md path: ${String(sourcePath)}`);
        }
      }
    }
    if (!isNonEmptyString(upstream.adaptation)) add('UPSTREAM_ADAPTATION_MISSING', 'upstream.adaptation is required');
  }

  // Model binding (registry itself is validated by bindings.mjs).
  const binding = fm.model_binding;
  if (!isPlainObject(binding)) {
    add('MODEL_BINDING_MISSING', 'frontmatter.model_binding is required');
  } else {
    if (binding.registry !== MODEL_REGISTRY_REL) {
      add('MODEL_BINDING_REGISTRY_INVALID', `model_binding.registry must be ${MODEL_REGISTRY_REL}`);
    }
    if (!isNonEmptyString(fm.id) || binding.assigned_role !== fm.id) {
      add('MODEL_BINDING_ROLE_MISMATCH', 'model_binding.assigned_role must equal the profile id');
    }
  }

  // Metrics: the Section 1 five, quantified and identical in label/target.
  const metrics = fm.metrics;
  if (!Array.isArray(metrics)) {
    add('METRICS_MISSING', 'frontmatter.metrics must be an array');
  } else {
    if (metrics.length !== METRIC_KEYS.length) {
      add('METRIC_COUNT_INVALID', `frontmatter.metrics must contain exactly ${METRIC_KEYS.length} entries`);
    }
    const byKey = new Map();
    for (const metric of metrics) {
      if (!isPlainObject(metric) || !isNonEmptyString(metric.key)) {
        add('METRIC_INVALID', 'each metric needs a string key');
        continue;
      }
      if (byKey.has(metric.key)) add('DUPLICATE_METRIC', `duplicate metric key: ${metric.key}`);
      byKey.set(metric.key, metric);
      if (!Object.hasOwn(REQUIRED_METRIC_SPECS, metric.key)) {
        add('UNKNOWN_METRIC', `unknown metric key: ${metric.key}`);
      }
    }
    const successBody = sections.success_metrics ?? '';
    for (const [key, spec] of Object.entries(REQUIRED_METRIC_SPECS)) {
      const metric = byKey.get(key);
      if (!metric) {
        add('MISSING_METRIC', `missing required metric: ${key}`);
        continue;
      }
      if (typeof metric.label !== 'string' || !metric.label.trim()) {
        add('METRIC_LABEL_MISSING', `metric ${key} needs a label`);
      } else if (metric.label !== spec.label) {
        add('METRIC_LABEL_MISMATCH', `metric ${key} label must be ${spec.label}`);
      }
      if (typeof metric.target !== 'string' || !/\d/.test(metric.target) || !/[≥≤=<>]/.test(metric.target)) {
        add('METRIC_TARGET_NOT_QUANTIFIED', `metric ${key} target must contain a number and comparator symbol`);
      } else if (metric.target !== spec.target) {
        add('METRIC_TARGET_MISMATCH', `metric ${key} target must be ${spec.target}`);
      }
      if (metric.comparator !== spec.comparator || Number(metric.value) !== spec.value) {
        add('METRIC_VALUE_MISMATCH', `metric ${key} must use comparator ${spec.comparator} and value ${spec.value}`);
      }
      // The human-readable success-metrics section must carry the same metric.
      if (metric.label && !successBody.includes(metric.label)) {
        add('METRIC_LABEL_MISSING_IN_SUCCESS_SECTION', `success metrics section must mention label ${spec.label} (${key})`);
      }
      if (metric.target && !successBody.includes(metric.target)) {
        add('METRIC_TARGET_MISSING_IN_SUCCESS_SECTION', `success metrics section must mention target ${spec.target} (${key})`);
      }
      if (!successBody.includes(key)) {
        add('METRIC_KEY_MISSING_IN_SUCCESS_SECTION', `success metrics section must mention metric key ${key}`);
      }
    }
  }

  // Five sections present, non-empty, and substantive.
  for (const def of SECTION_DEFS) {
    const body = sections[def.key];
    if (typeof body !== 'string' || body.trim().length === 0) {
      add('MISSING_SECTION', `missing or empty section: ${def.base}`);
      continue;
    }
    if (body.trim().length < def.minChars) {
      add('SECTION_TOO_SHORT', `section ${def.base} is shorter than ${def.minChars} characters`);
    }
  }
  if (!Array.isArray(parsed.examples) || parsed.examples.length === 0) {
    add('MISSING_EXAMPLE', 'deliverables section must include at least one fenced code-block example');
  } else if (!parsed.examples.some((example) => typeof example === 'string' && example.trim().length >= 40)) {
    add('EXAMPLE_TOO_SHORT', 'at least one deliverable example must be a substantive code block (>=40 chars)');
  }

  // Advisor policy: default-off and limited to the two allowed triggers.
  const advisor = fm.advisor_policy;
  if (!isPlainObject(advisor)) {
    add('ADVISOR_POLICY_MISSING', 'frontmatter.advisor_policy is required');
  } else {
    if (advisor.default !== 'off') add('ADVISOR_DEFAULT_MUST_BE_OFF', 'advisor_policy.default must be "off"');
    const triggers = Array.isArray(advisor.allowed_triggers) ? advisor.allowed_triggers : [];
    const triggersValid = triggers.length === ADVISOR_TRIGGERS.length && ADVISOR_TRIGGERS.every((trigger) => triggers.includes(trigger));
    if (!triggersValid) {
      add('ADVISOR_TRIGGERS_INVALID', `advisor_policy.allowed_triggers must be exactly ${ADVISOR_TRIGGERS.join(', ')}`);
    }
    const advisors = Array.isArray(advisor.advisors) ? advisor.advisors : [];
    const advisorsValid = advisors.length === ADVISOR_IDS.length && ADVISOR_IDS.every((id) => advisors.includes(id));
    if (!advisorsValid) {
      add('ADVISOR_LIST_INVALID', `advisor_policy.advisors must be exactly ${ADVISOR_IDS.join(', ')}`);
    }
  }

  const normalizedMetrics = Array.isArray(metrics)
    ? metrics.filter(isPlainObject).map((metric) => ({
        key: metric.key,
        label: metric.label,
        target: metric.target,
        value: metric.value,
        comparator: metric.comparator,
      }))
    : [];

  const profile = {
    schema: fm.schema,
    id: fm.id,
    name: fm.name,
    english_name: fm.english_name,
    tier: fm.tier,
    reports_to: fm.reports_to,
    upstream: isPlainObject(upstream)
      ? {
          repo: upstream.repo,
          commit: upstream.commit,
          source_paths: Array.isArray(upstream.source_paths) ? [...upstream.source_paths] : [],
          adaptation: upstream.adaptation,
        }
      : null,
    model_binding: isPlainObject(binding)
      ? { registry: binding.registry, assigned_role: binding.assigned_role }
      : null,
    metrics: normalizedMetrics,
    advisor_policy: isPlainObject(advisor)
      ? {
          default: advisor.default,
          allowed_triggers: Array.isArray(advisor.allowed_triggers) ? [...advisor.allowed_triggers] : [],
          advisors: Array.isArray(advisor.advisors) ? [...advisor.advisors] : [],
        }
      : null,
    sections: Object.fromEntries(SECTION_DEFS.map((def) => [def.key, sections[def.key] ?? ''])),
    examples: Array.isArray(parsed.examples) ? [...parsed.examples] : [],
    source: { file: parsed.file, sha256: parsed.contentHash },
  };

  return { ok: errors.length === 0, errors, profile };
}

/**
 * Load and validate all role profiles. Fails closed on missing files, extra
 * unknown roles, duplicate ids, or any validation error.
 */
export async function loadProfiles({ dir = PROFILES_DIR, root = WORKFORCE_ROOT } = {}) {
  let names;
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
  } catch (error) {
    return {
      ok: false,
      profiles: [],
      results: [],
      errors: [{ code: 'PROFILES_DIR_UNREADABLE', message: `cannot read profiles directory: ${error.code ?? error.message}` }],
    };
  }

  const results = [];
  const profiles = [];
  const seenIds = new Set();

  for (const name of names) {
    const full = path.join(dir, name);
    const rel = path.relative(root, full).split(path.sep).join('/');
    const expectedId = name.replace(/\.md$/i, '');
    const markdown = await readFile(full, 'utf8');
    const parsed = parseProfileMarkdown(markdown, { file: rel });
    const validation = validateProfile(parsed, { expectedId });
    if (validation.ok) {
      if (seenIds.has(validation.profile.id)) {
        validation.ok = false;
        validation.errors.push({ code: 'DUPLICATE_PROFILE_ID', message: `duplicate profile id: ${validation.profile.id}` });
      } else {
        seenIds.add(validation.profile.id);
        profiles.push(validation.profile);
      }
    }
    results.push({
      id: parsed.frontmatter?.id ?? expectedId,
      expected_id: expectedId,
      file: rel,
      sha256: parsed.contentHash,
      ok: validation.ok,
      errors: validation.errors,
      section_chars: Object.fromEntries((parsed.sectionMeta ?? []).map((meta) => [meta.key, meta.chars])),
      section_headings: (parsed.sectionMeta ?? []).map((meta) => meta.heading),
      example_count: Array.isArray(parsed.examples) ? parsed.examples.length : 0,
      metric_keys: Array.isArray(parsed.frontmatter?.metrics) ? parsed.frontmatter.metrics.map((metric) => metric?.key) : [],
    });
  }

  for (const roleId of REQUIRED_ROLE_IDS) {
    if (!names.includes(`${roleId}.md`)) {
      const rel = `roles/profiles/${roleId}.md`;
      results.push({
        id: roleId,
        expected_id: roleId,
        file: rel,
        sha256: null,
        ok: false,
        errors: [{ code: 'MISSING_PROFILE_FILE', message: `required profile file is missing: ${rel}` }],
        section_chars: {},
        section_headings: [],
        example_count: 0,
        metric_keys: [],
      });
    }
  }

  const errors = results.flatMap((result) => result.errors.map((error) => ({ file: result.file, ...error })));
  const ok = errors.length === 0
    && profiles.length === REQUIRED_ROLE_IDS.length
    && results.length === REQUIRED_ROLE_IDS.length;

  return { ok, profiles, results, errors };
}
