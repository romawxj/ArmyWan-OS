#!/usr/bin/env node
/**
 * ArmyWan-OS v5 delivery ledger / truthful verifier.
 *
 * This file is dependency-free (Node >= 20 ESM only). It re-reads the repo
 * artifacts and the local DSH profile; it never trusts an agent's plan or a
 * previous ledger as evidence. A gate is true only when its evidence exists
 * AND the gate can be observed. Missing evidence => false + gap (exit 0 is
 * allowed: a truthful "not ready" is a valid result). Contradictions, forged
 * founder acceptance, secret leaks, or a stale ledger that claims more than
 * the repo proves => invariant violations (exit 1).
 *
 * Usage:
 *   node tools/check-v5-delivery.mjs                 # human summary
 *   node tools/check-v5-delivery.mjs --json          # machine JSON to stdout
 *   node tools/check-v5-delivery.mjs --write         # regenerate docs/v5/delivery-ledger.json (+ evidence/v5/ledger/)
 *   node tools/check-v5-delivery.mjs --require-ready # exit 0 only when conclusion is 可干活 (exit 3 otherwise)
 *   node tools/check-v5-delivery.mjs --root <dir> --live-profile <dir>
 *   node tools/check-v5-delivery.mjs --now 2027-01-01T12:00:00Z
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCHEMA = 'armywan.v5.delivery-ledger.v1';
export const EXPECTED_PRESET_COUNT = 35;
export const EXPECTED_DEVIATION_COUNT = 13;
export const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_LIVE_PROFILE = process.env.V5_LIVE_PROFILE || join(homedir(), '.dsh', 'profiles', 'desktop');
const LEDGER_REL = 'docs/v5/delivery-ledger.json';

// Routing expectation is no longer a hardcoded per-preset model table. The
// registry (integrations/dsh-settings/model-registry.yaml) is the single source
// of truth and the generated roster carries the resolved per-preset routing
// (segment + tier + primary/fallback + per-preset segments) plus the registry
// hash. checkPhase0() proves the roster is internally routing-consistent; the
// routing-registry tests prove the roster/meta/presets all came from the same
// registry bytes.
// requirements §4.4: steward + dc-02 + dc-04 + dc-12 + dc-16 group (dc-16 + 16-01..04) + dc-01-01 = 10
export const EXPECTED_ON_DUTY = Object.freeze(['ai-steward', 'dc-01-01', 'dc-02', 'dc-04', 'dc-12', 'dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04']);

const TEXT_EXT = new Set(['.md', '.json', '.yml', '.yaml', '.js', '.mjs', '.cjs', '.ts', '.txt', '.html', '.htm', '.css', '.csv', '.srt', '.log', '.ps1', '.cmd', '.sh', '.svg', '.xml']);
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.mov', '.webm', '.mp3', '.wav', '.pdf', '.zip', '.gz', '.woff', '.woff2', '.ico', '.xlsx', '.docx', '.pptx']);
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.pnpm-store', 'dist', 'build', '.next', '.cache']);

const SECRET_PATTERNS = [
  { name: 'openai-or-deepseek-key', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: 'aws-access-key-id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'github-token', re: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|gho_[A-Za-z0-9]{36})\b/g },
  { name: 'slack-token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'private-key-block', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: 'bearer-token-literal', re: /\bBearer\s+[A-Za-z0-9._~+/-]{30,}=*/g },
  { name: 'assigned-credential', re: /\b(?:api[_-]?key|apiKey|access[_-]?token|secret[_-]?key|client[_-]?secret|password|passwd)\b\s*[:=]\s*["']([^"'\s${}<>]{12,})["']/gi },
  { name: 'assigned-credential-env', re: /\b(?:API_KEY|ACCESS_TOKEN|SECRET_KEY|CLIENT_SECRET|PASSWORD)\s*=\s*["']?([A-Za-z0-9_\-./+]{16,})["']?/g },
];
const SECRET_ALLOW = /(?:\$\{|\{\{|<[^>]+>|example|placeholder|your[_-]|xxx+|redacted|\.\.\.|process\.env|secret\(|fixture|dummy|test-only|not[-_ ]a[-_ ]key|sk-\.\.\.)/i;

// ---------------------------------------------------------------------------
// small utilities
// ---------------------------------------------------------------------------

export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

function toPosix(p) {
  return String(p).split(sep).join('/');
}

function relPosix(root, abs) {
  return toPosix(relative(root, abs));
}

function readJsonFile(abs) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(abs, 'utf8')) };
  } catch (error) {
    return { ok: false, error: String(error.message || error) };
  }
}

function walkFiles(dir, { maxFiles = 4000, skipDirs = IGNORED_DIRS } = {}) {
  const out = [];
  const stack = [dir];
  while (stack.length && out.length < maxFiles) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (out.length >= maxFiles) break;
      const abs = join(current, entry.name);
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        stack.push(abs);
      } else if (entry.isFile()) {
        out.push(abs);
      }
    }
  }
  return out;
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Find secret-like literals. Returns {path, pattern, line}; never the value. */
export function scanTextForSecrets(text, relPath) {
  const findings = [];
  const lines = stripBom(String(text)).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 4000) continue;
    for (const { name, re } of SECRET_PATTERNS) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(line)) !== null) {
        const captured = match[1] ?? match[0];
        // Documentation often shows ${ENV}, <token>, xxx placeholders. Skip obvious placeholders.
        if (SECRET_ALLOW.test(captured)) {
          if (match.index === re.lastIndex) re.lastIndex += 1;
          continue;
        }
        // assigned-credential regex can catch prose like "password: ..." (?); require a token-ish payload.
        if (name.startsWith('assigned-') && !/[A-Za-z0-9]/.test(captured)) {
          if (match.index === re.lastIndex) re.lastIndex += 1;
          continue;
        }
        findings.push({ path: relPath, pattern: name, line: i + 1 });
        if (match.index === re.lastIndex) re.lastIndex += 1;
      }
    }
  }
  return findings;
}

function makeContext(root, now) {
  const violations = [];
  const gaps = [];
  const warnings = [];
  const seen = new Set();
  const push = (arr, item) => {
    const key = `${item.code}|${item.path || ''}|${item.message || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    arr.push(item);
  };
  const ctx = {
    root,
    now: now instanceof Date ? now : new Date(now || Date.now()),
    violations,
    gaps,
    warnings,
    violation(code, message, path = null) {
      push(violations, { code, message, path });
    },
    gap(code, message, path = null) {
      push(gaps, { code, message, path });
    },
    warn(code, message, path = null) {
      push(warnings, { code, message, path });
    },
    abs(rel) {
      return isAbsolute(rel) ? rel : resolve(root, rel);
    },
    exists(rel) {
      try {
        return existsSync(ctx.abs(rel));
      } catch {
        return false;
      }
    },
    stat(rel) {
      try {
        const s = statSync(ctx.abs(rel));
        return { exists: true, file: s.isFile(), dir: s.isDirectory(), bytes: s.size };
      } catch {
        return { exists: false, file: false, dir: false, bytes: 0 };
      }
    },
    readText(rel) {
      try {
        return stripBom(readFileSync(ctx.abs(rel), 'utf8'));
      } catch {
        return null;
      }
    },
    readJson(rel) {
      const r = readJsonFile(ctx.abs(rel));
      return r.ok ? r.value : null;
    },
    readJsonInfo(rel) {
      return readJsonFile(ctx.abs(rel));
    },
    listFiles(rel, limit = 3000) {
      const abs = ctx.abs(rel);
      if (!existsSync(abs)) return [];
      return walkFiles(abs, { maxFiles: limit }).map((p) => relPosix(root, p));
    },
    hash(rel) {
      try {
        return sha256(readFileSync(ctx.abs(rel)));
      } catch {
        return null;
      }
    },
    git(args) {
      try {
        const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 20000, windowsHide: true });
        if (r.status !== 0) return null;
        return r.stdout;
      } catch {
        return null;
      }
    },
  };
  return ctx;
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const PENDING_RE = /^(?:PENDING|NOT[_ -]?SIGNED|NOT[_ -]?ACCEPTED|AWAITING[_ -]?FOUNDER|待签|待确认|未签|未验收)$/i;

function normStatus(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return normStatus(value.status ?? value.state ?? value.verdict ?? '');
  return String(value).trim();
}

function parseTime(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    // seconds vs ms heuristic
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : value;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function minutesBetween(a, b) {
  if (!a || !b) return null;
  const ms = b.getTime() - a.getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.round((ms / 60000) * 10) / 10;
}

function firstString(...values) {
  for (const v of values) if (isStr(v)) return v;
  return null;
}

function humanBytes(n) {
  if (!isNum(n)) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ---------------------------------------------------------------------------
// (a) audit report/json
// ---------------------------------------------------------------------------

function tableCells(line) {
  let t = line.trim();
  if (!t.startsWith('|')) return null;
  t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim().replace(/^`+|`+$/g, '').trim());
}

function checkAudit(ctx) {
  const auditExists = ctx.exists('docs/v5/audit.json');
  const reportExists = ctx.exists('docs/v5/audit-report.md');
  const result = {
    ok: false,
    baselineHead: null,
    generatedAt: null,
    counts: {},
    report: {},
    orgKnowledge: {},
    checks: [],
    evidence: { total: 0, present: 0, missing: [] },
  };
  if (!auditExists && !reportExists) {
    ctx.gap('AUDIT_MISSING', 'docs/v5/audit.json and docs/v5/audit-report.md are both absent');
    return result;
  }
  if (!auditExists || !reportExists) {
    ctx.violation('AUDIT_PAIR_INCOMPLETE', `audit pair incomplete: json=${auditExists} report=${reportExists}`);
  }
  const aInfo = auditExists ? ctx.readJsonInfo('docs/v5/audit.json') : { ok: false };
  const audit = aInfo.ok ? aInfo.value : null;
  const report = reportExists ? (ctx.readText('docs/v5/audit-report.md') || '') : '';
  if (auditExists && !aInfo.ok) ctx.violation('AUDIT_JSON_UNPARSEABLE', `docs/v5/audit.json is not valid JSON: ${aInfo.error}`);
  if (!audit) return result;

  const checks = [];
  const invariant = (name, ok, detail) => {
    checks.push({ name, ok: Boolean(ok), detail });
    if (!ok) ctx.violation(`AUDIT_INVARIANT_${name.toUpperCase()}`, detail, 'docs/v5/audit.json');
  };
  const presets = Array.isArray(audit.presets) ? audit.presets : [];
  const deviations = Array.isArray(audit.deviations) ? audit.deviations : [];
  const counts = audit.counts || {};
  const rows = report.split(/\r?\n/).map(tableCells).filter(Boolean);
  const presetIds = new Set(presets.map((p) => p && p.id).filter(Boolean));
  const presetRows = rows.filter((cells) => cells.length >= 3 && /^\d+$/.test(cells[0]) && presetIds.has(cells[1]));
  const deviationRows = rows.filter((cells) => cells.length >= 2 && /^D\d+$/.test(cells[0]));
  const deviationIds = new Set(deviations.map((d) => d && d.id).filter(Boolean));

  invariant('presets_count_35', presets.length === EXPECTED_PRESET_COUNT, `audit.presets.length=${presets.length} expected ${EXPECTED_PRESET_COUNT}`);
  invariant('source_preset_count_35', counts.oldSourcePresets === EXPECTED_PRESET_COUNT, `counts.oldSourcePresets=${counts.oldSourcePresets} expected ${EXPECTED_PRESET_COUNT}`);
  invariant('snapshot_preset_count_35', counts.oldSnapshotPresets === EXPECTED_PRESET_COUNT, `counts.oldSnapshotPresets=${counts.oldSnapshotPresets} expected ${EXPECTED_PRESET_COUNT}`);
  invariant('preset_ids_unique', presetIds.size === presets.length && presets.length > 0, `unique preset ids=${presetIds.size} of ${presets.length}`);
  invariant('deviations_count_13', deviations.length === EXPECTED_DEVIATION_COUNT, `audit.deviations.length=${deviations.length} expected ${EXPECTED_DEVIATION_COUNT}`);
  invariant('deviation_ids_unique', deviationIds.size === deviations.length && deviations.length > 0, `unique deviation ids=${deviationIds.size} of ${deviations.length}`);
  invariant('source_plugin_instance_sum', presets.length > 0 && presets.reduce((s, p) => s + (Number(p.sourcePlugins) || 0), 0) === counts.sourcePluginInstances, `sum(sourcePlugins)=${presets.reduce((s, p) => s + (Number(p.sourcePlugins) || 0), 0)} counts.sourcePluginInstances=${counts.sourcePluginInstances}`);
  invariant('snapshot_plugin_instance_sum', presets.length > 0 && presets.reduce((s, p) => s + (Number(p.snapshotPlugins) || 0), 0) === counts.snapshotPluginInstances, `sum(snapshotPlugins)=${presets.reduce((s, p) => s + (Number(p.snapshotPlugins) || 0), 0)} counts.snapshotPluginInstances=${counts.snapshotPluginInstances}`);
  invariant('report_preset_rows_35', presetRows.length === EXPECTED_PRESET_COUNT, `audit-report preset table rows=${presetRows.length} expected ${EXPECTED_PRESET_COUNT}`);
  invariant('report_deviation_rows_13', deviationRows.length === EXPECTED_DEVIATION_COUNT, `audit-report deviation rows=${deviationRows.length} expected ${EXPECTED_DEVIATION_COUNT}`);
  invariant('report_has_13_deviations_wording', /13\s*项偏差/.test(report), 'audit-report must state 13 项偏差');
  invariant('report_declares_org_retired', /已退役/.test(report) && /无副本/.test(report) && /非权威/.test(report), 'audit-report must declare org/knowledge 已退役 + 非权威 + 无副本');
  invariant('report_says_no_copy', /(?:仓库|本机)[^。\n]{0,12}无副本|无副本/.test(report), 'audit-report must state no copy exists');

  const org = audit.orgKnowledge || {};
  const orgVerdict = String(org.verdict || '');
  invariant('org_verdict_retired_no_copy', /RETIRED/.test(orgVerdict) && /NO_COPY/.test(orgVerdict), `orgKnowledge.verdict=${orgVerdict || '(missing)'}`);
  invariant('org_json_no_local_repo_copy', org.localExists === false && org.repoHeadExists === false && org.filesFound === 0, `orgKnowledge localExists=${org.localExists} repoHeadExists=${org.repoHeadExists} filesFound=${org.filesFound}`);
  const orgDirPresent = ctx.exists('org/knowledge') || ctx.exists('org');
  invariant('org_dir_not_recreated', !orgDirPresent, orgDirPresent ? 'org/ or org/knowledge/ exists on disk although audit declares it retired with no copy' : 'org/ and org/knowledge/ absent on disk (matches retirement)');
  // Search the working tree (excluding evidence, node_modules, .git) for the retired knowledge filenames.
  const forbiddenNames = new Set(['05-台账.md', '品牌注册表.md']);
  const hits = [];
  for (const rootRel of ['docs', 'roles', 'skills', 'archive', 'corps-archive', 'deliverables', 'org', 'knowledge']) {
    if (!ctx.exists(rootRel)) continue;
    for (const f of ctx.listFiles(rootRel, 4000)) {
      if (f.startsWith('evidence/') || f.startsWith('docs/v5/')) continue;
      if (forbiddenNames.has(basename(f))) hits.push(f);
    }
  }
  invariant('no_retired_org_knowledge_copy_in_tree', hits.length === 0, hits.length ? `retired org/knowledge filenames present outside evidence: ${hits.slice(0, 5).join(', ')}` : 'no 05-台账.md / 品牌注册表.md outside evidence and docs/v5');

  // evidence paths
  const evPaths = Array.isArray(audit.evidencePaths) ? audit.evidencePaths : [];
  const missingEv = evPaths.filter((p) => !ctx.exists(p));
  result.evidence = { total: evPaths.length, present: evPaths.length - missingEv.length, missing: missingEv };
  if (missingEv.length) ctx.gap('AUDIT_EVIDENCE_MISSING', `${missingEv.length}/${evPaths.length} audited evidence files are absent from this checkout (evidence/ is gitignored; a clean clone will not have them)`, missingEv[0]);
  if (evPaths.length === 0) ctx.violation('AUDIT_NO_EVIDENCE_PATHS', 'audit.json lists no evidence files');

  const head = ctx.git(['rev-parse', '--short', 'HEAD'])?.trim() || null;
  const baseline = audit.repo?.head || audit.repo?.commit || null;
  if (head && baseline && !String(baseline).startsWith(head) && !head.startsWith(String(baseline))) {
    ctx.warn('AUDIT_BASELINE_HEAD_DIFFERS', `audit baseline ${baseline} vs current HEAD ${head}; audit counted the baseline, re-check deltas if the tree changed after it`, 'docs/v5/audit.json');
  }

  result.ok = checks.every((c) => c.ok);
  result.baselineHead = baseline;
  result.generatedAt = audit.generatedAt || null;
  result.counts = {
    presets: presets.length,
    deviations: deviations.length,
    upstreams: Array.isArray(audit.upstreams) ? audit.upstreams.length : null,
    residualSkills: Array.isArray(audit.residualSkills) ? audit.residualSkills.length : null,
    sourcePluginInstances: counts.sourcePluginInstances ?? null,
    snapshotPluginInstances: counts.snapshotPluginInstances ?? null,
    oldSkills: counts.oldSkills ?? null,
    oldArchiveTotalFiles: counts.oldArchiveTotalFiles ?? null,
  };
  result.report = {
    presetRows: presetRows.length,
    deviationRows: deviationRows.length,
    deviationIds: [...new Set(deviationRows.map((c) => c[0]))],
    states13Deviations: /13\s*项偏差/.test(report),
    statesOrgRetiredNoCopy: /已退役/.test(report) && /无副本/.test(report) && /非权威/.test(report),
    lines: report.split(/\r?\n/).length,
  };
  result.orgKnowledge = {
    verdict: orgVerdict,
    repoCopy: org.repoHeadExists === true,
    localCopy: org.localExists === true,
    filesFound: org.filesFound ?? null,
    treeCopyFound: hits.length > 0 || orgDirPresent,
    note: 'org/knowledge 已退役、非权威、无副本；不得重建或从旧档案复制。首次数据包走 Portal 数据包，否则只能标注假设。',
  };
  result.checks = checks.map((c) => ({ name: c.name, ok: c.ok }));
  result.checksDetail = checks.filter((c) => !c.ok).map((c) => ({ name: c.name, detail: c.detail }));
  return result;
}

// ---------------------------------------------------------------------------
// live DSH profile inspection (read-only)
// ---------------------------------------------------------------------------

function readIfSmall(ctx, rel, maxBytes = 400000) {
  try {
    const s = statSync(ctx.abs(rel));
    if (s.isFile() && s.size <= maxBytes) return stripBom(readFileSync(ctx.abs(rel), 'utf8'));
  } catch {}
  return null;
}

function inspectLiveProfile(ctx, profileDir, audit) {
  const live = {
    path: profileDir,
    readable: false,
    profileName: null,
    packageJson: null,
    bundleNames: [],
    dependencies: [],
    presetIds: [],
    presetCount: 0,
    allPresetsMounted: false,
    missingPresetIds: [],
    patchFiles: [],
    evidenceFiles: [],
    mcpRefs: {},
    refs: {},
    uiSettings: { found: false, enabled: null, files: [] },
    jianyingBundle: false,
    armywanBundle: null,
    notes: [],
  };
  if (!profileDir || !existsSync(profileDir)) {
    live.notes.push('live profile directory not found');
    return live;
  }
  let entries = [];
  try {
    entries = readdirSync(profileDir, { withFileTypes: true });
  } catch {
    live.notes.push('live profile directory unreadable');
    return live;
  }
  live.readable = true;
  const pkg = readJsonFile(join(profileDir, 'package.json'));
  if (pkg.ok) {
    live.packageJson = {
      name: pkg.value.name || null,
      dependencies: Object.keys(pkg.value.dependencies || {}),
      devDependencies: Object.keys(pkg.value.devDependencies || {}),
      bundles: Array.isArray(pkg.value.dsh?.profile?.bundles) ? pkg.value.dsh.profile.bundles : (Array.isArray(pkg.value.dsh?.bundles) ? pkg.value.dsh.bundles : []),
    };
    live.dependencies = [...live.packageJson.dependencies, ...live.packageJson.devDependencies];
    live.bundleNames = [...new Set([...live.packageJson.dependencies, ...live.packageJson.bundles])];
  }
  live.profileName = basename(profileDir);

  const texts = [];
  const addText = (rel) => {
    const t = readIfSmall(ctx, rel);
    if (t !== null) {
      texts.push(t);
      live.evidenceFiles.push(rel);
    }
  };

  // 1) profile-level patch/config files
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (/^(cordis\.(patch\.)?ya?ml|.*\.patch\.ya?ml|ui-settings\.ya?ml|settings\.ya?ml)$/i.test(entry.name)) {
      const rel = toPosix(relative(ctx.root, join(profileDir, entry.name)));
      // relative() only works inside the repo; use absolute for reads in the helpers below.
      const absText = readIfSmall(ctx, join(profileDir, entry.name));
      if (absText !== null) {
        texts.push(absText);
        live.evidenceFiles.push(join(profileDir, entry.name));
      }
    }
  }
  // ui settings (look for enabled: false marker under a ui-settings-like key)
  const uiRel = join(profileDir, 'ui-settings.yml');
  if (existsSync(uiRel)) {
    live.uiSettings.found = true;
    live.uiSettings.files.push(uiRel);
    const t = readIfSmall(ctx, uiRel) || '';
    const m = t.match(/^\s*enabled:\s*(true|false)\s*$/m);
    if (m) live.uiSettings.enabled = m[1] === true || m[1] === 'true';
  }

  // 2) installed bundle candidates that look like the ArmyWan v5 bundle (or digital-corps)
  const candidateDirs = new Set();
  const interesting = (name) => /armywan|digital[-_]?corps|corps-v5|v5-presets/i.test(name);
  for (const name of live.bundleNames) {
    if (interesting(name)) {
      candidateDirs.add(join(profileDir, 'node_modules', name));
      candidateDirs.add(join(profileDir, 'local-plugins', name));
    }
  }
  for (const base of [join(profileDir, 'node_modules'), join(profileDir, 'local-plugins')]) {
    if (!existsSync(base)) continue;
    let names = [];
    try {
      names = readdirSync(base, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of names) {
      if (!ent.isDirectory()) continue;
      if (ent.name.startsWith('@')) {
        try {
          for (const scoped of readdirSync(join(base, ent.name), { withFileTypes: true })) {
            if (scoped.isDirectory() && interesting(scoped.name)) candidateDirs.add(join(base, ent.name, scoped.name));
          }
        } catch {}
      } else if (interesting(ent.name)) {
        candidateDirs.add(join(base, ent.name));
      }
    }
  }
  const bundleCandidates = [];
  for (const dir of candidateDirs) {
    if (!existsSync(dir)) continue;
    const name = basename(dir);
    bundleCandidates.push(dir);
    for (const f of walkFiles(dir, { maxFiles: 200 })) {
      if (/\.(?:ya?ml|js|mjs|cjs|json)$/i.test(f)) {
        const t = readIfSmall(ctx, f, 300000);
        if (t !== null) {
          texts.push(t);
          live.evidenceFiles.push(f);
        }
      }
    }
    if (!live.armywanBundle) live.armywanBundle = { name, dir, installed: true };
  }
  if (candidateDirs.size === 0) live.notes.push('no installed ArmyWan/digital-corps bundle found under the profile');
  live.bundleDirs = bundleCandidates;

  // 3) count preset ids in the combined live text
  const combined = texts.join('\n');
  // checkAudit() returns a summary; read the raw audit ledger for the preset id list.
  const rawAudit = ctx.readJson('docs/v5/audit.json') || {};
  const auditIds = (Array.isArray(rawAudit.presets) ? rawAudit.presets : []).map((p) => p && p.id).filter(Boolean);
  const found = [];
  for (const id of auditIds) {
    const re = new RegExp(`(?:^|[^a-z0-9_-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z0-9_-]|$)`, 'i');
    const rePreset = new RegExp(`preset-${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z0-9_-]|$)`, 'i');
    if (rePreset.test(combined) || new RegExp(`^\\s*-?\\s*id:\\s*['"]?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`, 'm').test(combined)) found.push(id);
    else if (re.test(combined) && /preset/i.test(combined)) {
      // ids like dc-12 can appear as substrings of filenames; require the preset- prefix or an id: row
      // (kept strict on purpose: a bare mention is not a mounted preset row)
    }
  }
  live.presetIds = found;
  live.presetCount = found.length;
  live.missingPresetIds = auditIds.filter((id) => !found.includes(id));
  live.allPresetsMounted = auditIds.length === EXPECTED_PRESET_COUNT && found.length === EXPECTED_PRESET_COUNT;

  live.refs = {
    agentReach: /agent-reach/.test(combined),
    shotLibrary: /shot-library/.test(combined),
    creatorSkills: /creator-skills|creator-selected|creator_skills/i.test(combined),
    directorPipeline: /director-pipeline|pipelines[\\/]director/i.test(combined),
    codebaseMemory: /codebase-memory/i.test(combined),
    jianying: /dsh-jianying-mcp|jianying/i.test(combined),
    openfilm: /openfilm/i.test(combined),
    uiSettingsDisabled: /ui-settings|ui_settings|UI 设置|界面设置/i.test(combined),
  };
  live.mcpRefs = {
    codebaseMemory: live.refs.codebaseMemory,
    jianying: live.refs.jianying,
    openfilm: live.refs.openfilm,
  };
  const jyBundle = live.bundleNames.some((n) => /jianying/i.test(n));
  live.jianyingBundle = jyBundle || live.refs.jianying;
  live.notes.push('preset rows are counted only when an installed profile bundle/patch (not the repo copy) contains preset-<id> or an id: row');
  return live;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function validateRuntimeSmoke(smoke, expectedIds = [], exists = () => true) {
  if (!smoke || typeof smoke !== 'object') {
    return { valid: false, issues: ['runtime-smoke summary missing'], attempted: 0, passed: 0, failed: 0 };
  }
  const issues = [];
  const rows = Array.isArray(smoke.rows) ? smoke.rows : [];
  const ids = expectedIds.length ? expectedIds : rows.map((r) => r && r.id).filter(Boolean);
  if (rows.length !== ids.length) issues.push(`expected ${ids.length} rows, got ${rows.length}`);
  const byId = new Map(rows.map((r) => [r && r.id, r]));
  let passed = 0;
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) { issues.push(`${id}: missing row`); continue; }
    if (r.result !== 'PASS') issues.push(`${id}: result=${r.result || 'missing'}`);
    if (!r.expected_model || r.selected_model !== r.expected_model) {
      issues.push(`${id}: selected_model=${r.selected_model || 'missing'} expected=${r.expected_model || 'missing'}`);
    }
    const exp = [...(r.expected_skills || [])].map(String).sort();
    const act = [...(r.actual_custom_skills || [])].map(String).sort();
    if (JSON.stringify(exp) !== JSON.stringify(act)) {
      issues.push(`${id}: skill catalog=${JSON.stringify(act)} expected=${JSON.stringify(exp)}`);
    }
    if (!r.record) issues.push(`${id}: record path missing`);
    else if (!exists(r.record)) issues.push(`${id}: record missing on disk (${r.record})`);
    if (r.result === 'PASS') passed += 1;
  }
  const counts = smoke.counts || {};
  for (const [key, value] of [['attempted', rows.length], ['passed', passed], ['failed', rows.length - passed]]) {
    if (isNum(counts[key]) && counts[key] !== value) issues.push(`counts.${key}=${counts[key]} but rows say ${value}`);
  }
  if (smoke.status && ids.length && smoke.status !== `passed_${ids.length}_of_${ids.length}`) {
    issues.push(`status=${smoke.status} expected=passed_${ids.length}_of_${ids.length}`);
  }
  return { valid: issues.length === 0, issues, attempted: rows.length, passed, failed: rows.length - passed };
}

function markdownRows(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(tableCells)
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// (b) Phase 0 — preset rebuild, model bindings, mapping, live mount
// ---------------------------------------------------------------------------

function checkPhase0(ctx, audit, live) {
  const base = 'integrations/dsh-armywan-v5';
  const required = [
    'docs/v5/phase0.md',
    'roles/mapping.md',
    `${base}/presets.js`,
    `${base}/cordis.patch.yml`,
    `${base}/roster.json`,
    'evidence/v5/phase0/presets-build.json',
    'evidence/v5/phase0/static-verification.json',
    'evidence/v5/phase0/live-mount.json',
    'evidence/v5/phase0/runtime-smoke.json',
  ];
  const present = {};
  for (const f of required) {
    present[f] = ctx.exists(f);
    if (!ctx.exists(f)) ctx.gap('PHASE0_FILE_MISSING', `phase 0 artifact missing: ${f}`, f);
  }
  const result = {
    ok: false,
    complete: false,
    files: present,
    presetCount: { roster: 0, patch: 0, live: live.presetCount },
    modelBindings: { expected: 35, matched: 0, mismatches: [] },
    onDuty: { expected: EXPECTED_ON_DUTY, actual: [], match: false },
    mapping: { rows: 0, matchedIds: 0, missingIds: [] },
    qwen: null,
    stale: null,
    liveMount: { allPresetsMounted: live.allPresetsMounted, presetCount: live.presetCount, missing: live.missingPresetIds, runtimeVerified: null },
    runtimeSmoke: null,
    verification: null,
    reconciliation: null,
    evidenceFiles: ctx.listFiles('evidence/v5/phase0', 300).length,
  };

  // checkAudit() returns a summary; read the raw audit ledger for the preset id list.
  const rawAudit = ctx.readJson('docs/v5/audit.json') || {};
  const auditIds = (Array.isArray(rawAudit.presets) ? rawAudit.presets : []).map((p) => p && p.id).filter(Boolean);
  const baseOk = present[`${base}/presets.js`] || present[`${base}/roster.json`];

  if (present[`${base}/roster.json`]) {
    const raw = ctx.readJson(`${base}/roster.json`);
    const roster = Array.isArray(raw) ? raw : (raw?.rows || raw?.presets || raw?.roster || raw?.agents || []);
    result.presetCount.roster = roster.length;
    if (roster.length !== EXPECTED_PRESET_COUNT) {
      ctx.violation('PHASE0_ROSTER_COUNT', `roster.json contains ${roster.length} presets, expected ${EXPECTED_PRESET_COUNT}`, `${base}/roster.json`);
    }
    const rosterIds = roster.map((r) => r.id || r.presetId || r.preset_id);
    const missingIds = auditIds.filter((id) => !rosterIds.includes(id));
    const extraIds = rosterIds.filter((id) => !auditIds.includes(id));
    if (auditIds.length && (missingIds.length || extraIds.length)) {
      ctx.violation('PHASE0_ROSTER_IDS', `roster ids differ from audit: missing=[${missingIds.join(',')}] extra=[${extraIds.join(',')}]`, `${base}/roster.json`);
    }
    // Routing bindings: each row must carry the generator's resolved routing
    // for its default segment, and must agree with the registry hash embedded
    // in the roster. No per-preset model table is hardcoded here any more.
    const registryRef = raw?.routing_registry;
    const registryLinked = !!registryRef && /^[a-f0-9]{64}$/.test(String(registryRef.sha256 || '')) && registryRef.path === 'integrations/dsh-settings/model-registry.yaml';
    if (!registryLinked) {
      ctx.violation('PHASE0_ROUTING_REGISTRY_NOT_LINKED', 'roster.json does not carry routing_registry.sha256 + path for the model registry', `${base}/roster.json`);
    }
    let matched = 0;
    let deterministicRows = 0;
    const mismatches = [];
    for (const row of roster) {
      const id = row.id || row.presetId || row.preset_id;
      const routing = row.routing && typeof row.routing === 'object' ? row.routing : null;
      const segmentId = routing?.segment_id || routing?.segment || '';
      const tier = routing?.tier || '';
      const deterministic = routing?.deterministic === true;
      const rawModel = typeof row.model === 'string' ? row.model : (row.model?.model || row.model?.id || row.model?.name || row.bound_model || row.boundModel || '');
      const model = String(rawModel || '');
      const provider = typeof row.model === 'object' && row.model ? String(row.model.provider || '') : '';
      const segments = Array.isArray(routing?.segments) ? routing.segments : [];
      const defaultSeg = segments.find((s) => s && s.id === segmentId);
      const expectedModelText = deterministic ? '(deterministic · no model call)' : String(routing?.primary || '(missing primary)');
      let ok = !!routing && typeof segmentId === 'string' && segmentId.length > 0 && typeof tier === 'string' && tier.length > 0 && !!defaultSeg && defaultSeg.default === true && defaultSeg.tier === tier && Array.isArray(routing.fallback) && typeof routing.allow_fallback === 'boolean';
      if (ok) {
        if (deterministic) {
          ok = routing.primary === null && routing.allow_fallback === false && routing.fallback.length === 0 && model === '' && provider === '' && defaultSeg.primary === null;
        } else {
          // allow_fallback:false after an explicit no_fallback segment policy is
          // legitimate (fallback array empty); otherwise a fallback chain must exist.
          ok = typeof routing.primary === 'string' && routing.primary.length > 0 && model === routing.primary && provider.length > 0 && defaultSeg.primary === routing.primary && (routing.allow_fallback === false ? routing.fallback.length === 0 : routing.fallback.length > 0);
        }
      }
      if (ok) matched += 1;
      else mismatches.push({ id, expected: expectedModelText, actual: model || '(unbound)', segment: segmentId || null, tier: tier || null });
      if (deterministic) deterministicRows += 1;
    }
    const policyDefault = raw?.routing_policy?.default_segment_by_preset;
    const defaultMapOk = policyDefault && typeof policyDefault === 'object' && roster.every((row) => {
      const id = row.id || row.presetId || row.preset_id;
      return (row.routing?.segment_id || row.routing?.segment) === policyDefault[id];
    });
    if (!defaultMapOk) {
      ctx.violation('PHASE0_ROUTING_DEFAULT_MAPPING', 'roster rows do not match routing_policy.default_segment_by_preset', `${base}/roster.json`);
    }
    result.modelBindings = { expected: 35, matched, mismatches, deterministic: deterministicRows, registryLinked, defaultMapOk: !!defaultMapOk };
    if (roster.length && (mismatches.length || !registryLinked || !defaultMapOk)) {
      ctx.violation('PHASE0_MODEL_BINDING_MISMATCH', `${mismatches.length} preset(s) not bound per registry default segment${mismatches.length ? ': ' + mismatches.slice(0, 4).map((m) => `${m.id}:${m.actual || 'unbound'} (segment ${m.segment || '?'}, ${m.expected})`).join('; ') : ''}`, `${base}/roster.json`);
    }
    const actualDuty = roster
      .filter((r) => r.on_duty === true || r.onDuty === true || /^on[-_ ]?duty$/i.test(String(r.duty || r.on_duty || r.onDuty || '')))
      .map((r) => r.id || r.presetId || r.preset_id)
      .sort();
    const expectedDuty = [...EXPECTED_ON_DUTY].sort();
    const dutyMatch = actualDuty.length === expectedDuty.length && actualDuty.every((id, i) => id === expectedDuty[i]);
    result.onDuty = { expected: expectedDuty, actual: actualDuty, match: dutyMatch };
    if (!dutyMatch) {
      ctx.violation('PHASE0_ON_DUTY_SET', `on-duty set differs from §4.4: actual=[${actualDuty.join(',')}] expected=[${expectedDuty.join(',')}]`, `${base}/roster.json`);
    }
  }

  if (present[`${base}/cordis.patch.yml`]) {
    const patch = ctx.readText(`${base}/cordis.patch.yml`) || '';
    const found = auditIds.filter((id) => new RegExp(`preset-${escapeRe(id)}(?![a-zA-Z0-9_-])`).test(patch));
    result.presetCount.patch = found.length;
    if (found.length !== EXPECTED_PRESET_COUNT) {
      ctx.violation('PHASE0_PATCH_PRESET_ROWS', `generated cordis.patch.yml mentions ${found.length}/${EXPECTED_PRESET_COUNT} preset ids; expected all 35 preset rows`, `${base}/cordis.patch.yml`);
    }
    // model-router + original plugin rows must survive the overlay
    if (!/model-router/i.test(patch)) ctx.gap('PHASE0_MODEL_ROUTER_NOT_IN_PATCH', 'generated cordis.patch.yml does not mention the model-router plugin', `${base}/cordis.patch.yml`);
  }

  if (present['roles/mapping.md']) {
    const text = ctx.readText('roles/mapping.md') || '';
    const rows = markdownRows(text);
    const matched = new Set();
    let count = 0;
    for (const cells of rows) {
      if (cells.length < 3) continue;
      const joined = cells.join(' ');
      let hit = false;
      for (const id of auditIds) {
        if (new RegExp(`(?:^|[^a-z0-9_-])${escapeRe(id)}(?:[^a-z0-9_-]|$)`).test(joined)) {
          matched.add(id);
          hit = true;
        }
      }
      if (hit && cells.some((c) => /^(on[_ -]?duty|sleeping|在岗|休眠|on duty)/i.test(c))) count += 1;
      else if (hit && rows.indexOf(cells) < 8) count += 1; // header-adjacent rows in some table layouts
    }
    result.mapping = { rows: count, matchedIds: matched.size, missingIds: auditIds.filter((id) => !matched.has(id)) };
    if (matched.size !== EXPECTED_PRESET_COUNT) {
      ctx.gap('PHASE0_MAPPING_INCOMPLETE', `roles/mapping.md covers ${matched.size}/${EXPECTED_PRESET_COUNT} preset ids`, 'roles/mapping.md');
    }
  }

  // D1–D13 disposition as documented by Phase 0 (closed = status cell carries ✅).
  // This is a derived count for the fixed §11 line, not a hand-entered "已收敛 N".
  if (present['docs/v5/phase0.md']) {
    const p0text = ctx.readText('docs/v5/phase0.md') || '';
    const devRows = [];
    for (const cells of markdownRows(p0text)) {
      const id = String(cells[0] || '').trim();
      if (!/^D\d+$/.test(id)) continue;
      const status = String(cells[cells.length - 1] || '');
      let state = 'unknown';
      if (status.includes('✅')) state = 'closed';
      else if (status.includes('⚠')) state = 'partial';
      else if (status.includes('⛔')) state = 'open';
      else if (/^[—–-]/.test(status.trim())) state = 'unchanged';
      devRows.push({ id, state, status: status.trim().slice(0, 80) });
    }
    const pick = (state) => devRows.filter((r) => r.state === state).map((r) => r.id);
    const rec = {
      basis: 'docs/v5/phase0.md §8 D1–D13 table: closed = status cell contains ✅; partial = ⚠; open = ⛔; unchanged = —',
      total: devRows.length,
      closed: pick('closed').length,
      closedIds: pick('closed'),
      partial: pick('partial').length,
      partialIds: pick('partial'),
      open: pick('open').length,
      openIds: pick('open'),
      unchanged: pick('unchanged').length,
      unchangedIds: pick('unchanged'),
      localOnlyArchives: 0,
      localOnlyArchivesNote: 'org/knowledge declared retired (audit §4): no repo copy, no local copy; 本机独有档案 0',
    };
    result.reconciliation = rec;
    if (rec.total !== 13 || rec.closed + rec.partial + rec.open + rec.unchanged !== rec.total) {
      ctx.gap('PHASE0_DEVIATION_TABLE_INCOMPLETE', `docs/v5/phase0.md §8 D1–D13 table parsed ${rec.total} rows (expected 13)`, 'docs/v5/phase0.md');
    }
  }

  if (present['evidence/v5/phase0/presets-build.json']) {
    const build = ctx.readJson('evidence/v5/phase0/presets-build.json') || {};
    const counts = build.counts || {};
    const buildPresets = counts.presets ?? build.preset_count ?? null;
    if (isNum(buildPresets) && buildPresets !== EXPECTED_PRESET_COUNT) {
      ctx.violation('PHASE0_BUILD_COUNT', `presets-build.json presets=${buildPresets} expected ${EXPECTED_PRESET_COUNT}`, 'evidence/v5/phase0/presets-build.json');
    }
    if (isNum(counts.patch_rows) && counts.patch_rows !== EXPECTED_PRESET_COUNT) {
      ctx.violation('PHASE0_BUILD_PATCH_ROWS', `presets-build.json patch_rows=${counts.patch_rows} expected ${EXPECTED_PRESET_COUNT}`, 'evidence/v5/phase0/presets-build.json');
    }
    if (isNum(counts.on_duty) && counts.on_duty !== EXPECTED_ON_DUTY.length) {
      ctx.violation('PHASE0_BUILD_ON_DUTY', `presets-build.json on_duty=${counts.on_duty} expected ${EXPECTED_ON_DUTY.length}`, 'evidence/v5/phase0/presets-build.json');
    }
    const qd = build.cleanup?.qwen_decision || build.qwen || {};
    const remaining = qd.remaining_stop_orders ?? qd.remainingStopOrders ?? build.qwen_stop_rules_remaining ?? null;
    result.qwen = {
      decision: qd.basis ? String(qd.basis).slice(0, 300) : (qd.decision ?? qd.status ?? null),
      removedStopOrders: qd.removed_stop_orders ?? null,
      remainingStopOrders: remaining,
      caveatOpen: qd.caveat_open || null,
      evidenceRefs: Array.isArray(qd.evidence_refs) ? qd.evidence_refs.length : null,
    };
    if (isNum(remaining) && remaining > 0) {
      ctx.gap('PHASE0_QWEN_STOP_RULES_REMAIN', `Qwen 停用守则在重建后仍剩 ${remaining} 条（若权益决策未确认则不应无条件续用）`, 'evidence/v5/phase0/presets-build.json');
    }
    if (qd.caveat_open || /QWEN_HAPPYWAN_API_KEY/.test(JSON.stringify(qd))) {
      ctx.gap('PHASE0_QWEN_CREDENTIALS_UNVERIFIED', 'Qwen 停用守则已按 2026-12-26 权益决策清理（静态），但审计 D7 仍开：凭据来源未验证、未做真实 Qwen 生图/视频调用；不得宣称图像/视频就绪', 'evidence/v5/phase0/presets-build.json');
    }
    const after = build.cleanup?.after || build.after || {};
    const staleCount = isNum(build.stale_refs) ? build.stale_refs : (isNum(after.staleRoots) ? after.staleRoots : null);
    const localPlugins = build.local_plugins_remaining ?? (isNum(after.localToolClaims) ? after.localToolClaims : null);
    const corpsRefs = build.corps_tool_refs_remaining ?? null;
    const qwenStop = isNum(after.qwenStopOrders) ? after.qwenStopOrders : null;
    const oldSkillRefs = isNum(after.oldSkillRefs) ? after.oldSkillRefs : null;
    result.stale = { staleRefs: staleCount, localPluginsRemaining: localPlugins, corpsToolRefsRemaining: corpsRefs, qwenStopOrders: qwenStop, oldSkillRefs };
    for (const [k, v] of [['stale_refs', staleCount], ['local_plugins_remaining', localPlugins], ['corps_tool_refs_remaining', corpsRefs], ['qwen_stop_orders', qwenStop], ['old_skill_refs', oldSkillRefs]]) {
      if (isNum(v) && v > 0) ctx.gap('PHASE0_STALE_MOUNT_REMAINS', `${base} 重建后 ${k}=${v}（应清除所有指向缺失旧插件/旧技能/旧档案的引用）`, 'evidence/v5/phase0/presets-build.json');
    }
    if (isNum(build.entry_count) && build.entry_count > 0 && build.entry_count !== EXPECTED_PRESET_COUNT) {
      ctx.warn('PHASE0_ENTRY_COUNT', `presets-build.json entry_count=${build.entry_count} (not 35)`, 'evidence/v5/phase0/presets-build.json');
    }
  }

  if (present['evidence/v5/phase0/static-verification.json']) {
    const sv = ctx.readJson('evidence/v5/phase0/static-verification.json') || {};
    const test = sv.test || {};
    result.verification = { status: sv.status || null, tests: test.tests ?? null, pass: test.pass ?? null, fail: test.fail ?? null, exitCode: test.exit_code ?? null, log: test.log || null, checks: Array.isArray(sv.checks) ? sv.checks.length : null, notVerified: Array.isArray(sv.not_verified) ? sv.not_verified : [] };
    if (isNum(test.fail) && test.fail > 0) ctx.violation('PHASE0_STATIC_TESTS_FAILED', `static-verification reports ${test.fail} failing preset tests`, 'evidence/v5/phase0/static-verification.json');
    if (isNum(test.exit_code) && test.exit_code !== 0) ctx.violation('PHASE0_STATIC_TESTS_FAILED', `static-verification test exit_code=${test.exit_code}`, 'evidence/v5/phase0/static-verification.json');
  }

  // live-mount evidence: installation + DSH Config discovery is not the same as a real
  // session mounting a preset / choosing a model / listing skills / MCP handshakes.
  let runtimeSmoke = null;
  if (present['evidence/v5/phase0/runtime-smoke.json']) {
    const smoke = ctx.readJson('evidence/v5/phase0/runtime-smoke.json') || {};
    runtimeSmoke = validateRuntimeSmoke(smoke, auditIds, (p) => ctx.exists(p));
    result.runtimeSmoke = {
      valid: runtimeSmoke.valid,
      attempted: runtimeSmoke.attempted,
      passed: runtimeSmoke.passed,
      failed: runtimeSmoke.failed,
      issues: runtimeSmoke.issues.slice(0, 12),
      issueCount: runtimeSmoke.issues.length,
      evidence: 'evidence/v5/phase0/runtime-smoke.json',
    };
  }

  if (present['evidence/v5/phase0/live-mount.json']) {
    const lm = ctx.readJson('evidence/v5/phase0/live-mount.json') || {};
    const status = String(lm.status || '');
    const rt = lm.runtime_verification || {};
    const flagsClaimed = rt.session_mounted_with_preset === true && rt.per_preset_model_selection_observed === true && rt.skill_filesystem_listing_observed === true;
    const runtimeVerified = flagsClaimed && runtimeSmoke?.valid === true;
    const desktopRestarted = rt.dsh_restarted === true;
    result.liveMount.evidence = {
      status,
      generatedAt: lm.generated_at || null,
      installed: String(lm.bundle?.application || '') === 'applied' || lm.bundle?.installed === true,
      configDiscovered: rt.config_entries_discovered === true,
      runtimeVerified,
      runtimeSmokeVerified: runtimeSmoke?.valid === true,
      desktopRestarted,
      runtime: {
        session_mounted_with_preset: rt.session_mounted_with_preset === true,
        per_preset_model_selection_observed: rt.per_preset_model_selection_observed === true,
        skill_filesystem_listing_observed: rt.skill_filesystem_listing_observed === true,
        mcp_handshake_observed: rt.mcp_handshake_observed === true,
        qwen_image_video_real_call_observed: rt.qwen_image_video_real_call_observed === true,
        dsh_restarted: rt.dsh_restarted === true,
      },
    };
    if ((lm.verified === true || /^(verified|passed|complete|runtime_verified)/i.test(status)) && !live.allPresetsMounted) {
      ctx.violation('PHASE0_LIVE_MOUNT_OVERCLAIM', 'evidence/v5/phase0/live-mount.json claims a verified mount but the live profile does not contain all 35 preset rows', 'evidence/v5/phase0/live-mount.json');
    }
    if (flagsClaimed && !runtimeVerified) {
      ctx.violation('PHASE0_RUNTIME_EVIDENCE_INSUFFICIENT', `live-mount.json claims session/model/skill runtime verification, but runtime-smoke.json evidence is missing or invalid (${runtimeSmoke?.issues?.slice(0, 3).join('; ') || 'summary missing'})`, 'evidence/v5/phase0/runtime-smoke.json');
    }
    if (!runtimeVerified) {
      ctx.gap('PHASE0_RUNTIME_UNVERIFIED', 'Phase 0 预设已装入 live profile，但 35 个会话的挂载预设 / 按角色选模型 / 技能目录证据尚不完整（见 runtime-smoke.json）', 'evidence/v5/phase0/runtime-smoke.json');
    } else if (!desktopRestarted) {
      ctx.gap('PHASE0_DESKTOP_RESTART_UNVERIFIED', '35/35 个新预设已在独立 DSH SDK headless 进程中完成真实小任务（预设挂载/模型路由/技能目录均实测）；但当前 DSH 桌面主程序未重启，dsh_restarted=false，桌面 GUI 会话与 MCP 握手仍未验证', 'evidence/v5/phase0/live-mount.json');
    }
    result.liveMount.runtimeVerified = runtimeVerified;
    result.liveMount.desktopRestarted = desktopRestarted;
  }
  if (!live.allPresetsMounted) {
    const detail = !live.readable ? 'live profile not readable' : `live profile has ${live.presetCount}/35 preset ids${live.missingPresetIds.length ? ` (missing e.g. ${live.missingPresetIds.slice(0, 3).join(', ')})` : ''}`;
    ctx.gap('PHASE0_LIVE_MOUNT_PENDING', `35 presets are not verifiably mounted in the live DSH profile: ${detail}`, live.path);
  }
  result.liveMount.allPresetsMounted = live.allPresetsMounted;
  result.liveMount.presetCount = live.presetCount;

  const core = ['docs/v5/phase0.md', 'roles/mapping.md', `${base}/presets.js`, `${base}/cordis.patch.yml`, `${base}/roster.json`, 'evidence/v5/phase0/presets-build.json', 'evidence/v5/phase0/static-verification.json', 'evidence/v5/phase0/live-mount.json'];
  result.ok = core.every((f) => present[f]) && result.presetCount.roster === 35 && result.presetCount.patch === 35 && result.modelBindings.mismatches.length === 0 && result.modelBindings.registryLinked === true && result.modelBindings.defaultMapOk === true && result.onDuty.match && result.mapping.matchedIds === 35;
  result.complete = result.ok && live.allPresetsMounted && result.liveMount.runtimeVerified === true && result.liveMount.desktopRestarted === true && (!result.qwen || result.qwen.remainingStopOrders === 0) && (!result.stale || !(result.stale.staleRefs > 0 || result.stale.localPluginsRemaining > 0 || result.stale.corpsToolRefsRemaining > 0 || result.stale.qwenStopOrders > 0 || result.stale.oldSkillRefs > 0));
  result.staticOk = result.ok;
  return result;
}

// ---------------------------------------------------------------------------
// (c) Phase 1 — capability three-gate matrix
// ---------------------------------------------------------------------------

export const CAPABILITY_IDS = Object.freeze(['codebase-memory', 'agent-reach', 'shot-library', 'creator-skills', 'director-pipeline', 'jianying', 'openfilm']);
const NEGATED_INVOCATION = /^(?:not[_ -]?attempted|none|unverified|blocked|pending|skipped|mock|fixture|synthetic_fixture)$/i;

function gateEvidence(ctx, gate) {
  const raw = gate && Array.isArray(gate.evidence) ? gate.evidence : [];
  const items = raw.map((e) => {
    const p = typeof e === 'string' ? e : (e?.path || e?.file || null);
    return { path: p, exists: p ? ctx.exists(p) : false };
  });
  return { count: items.length, present: items.filter((i) => i.exists).length, missing: items.filter((i) => !i.exists).map((i) => i.path || '(entry without path)'), items };
}

// Agent-Reach is exposed by DSH as a session skill (available_skills) rather than a profile bundle
// file. A captured session skill catalog that lists agent-reach is real DSH-mount evidence; a file
// that merely repeats the claim is not. Returns the evidence path when the catalog is present.
function sessionCatalogShowsAgentReach(ctx, gate) {
  const ev = gateEvidence(ctx, gate);
  for (const item of ev.items) {
    if (!item.exists || !item.path) continue;
    const st = ctx.stat(item.path);
    if (!st.file || st.bytes > 500000) continue;
    const text = ctx.readText(item.path) || '';
    if (/agent-reach/i.test(text) && /(available_skills|availableSkills|session[_ -]?skill|skill[_ -]?catalog|已加载技能|技能目录)/i.test(text)) return item.path;
  }
  return null;
}

function checkCapabilities(ctx, live, audit) {
  const statusPath = 'evidence/v5/phase1/capabilities-status.json';
  const docPath = 'docs/v5/phase1.md';
  const result = {
    ok: false,
    statusPath,
    statusLoaded: false,
    generatedAt: null,
    matrix: [],
    capabilitiesComplete: 0,
    missing: [],
    openfilmGap: null,
    live: {},
  };
  if (!ctx.exists(docPath)) ctx.gap('PHASE1_DOC_MISSING', 'docs/v5/phase1.md is missing', docPath);
  if (!ctx.exists(statusPath)) {
    ctx.gap('PHASE1_STATUS_MISSING', 'evidence/v5/phase1/capabilities-status.json is missing', statusPath);
    // Keep the three-gate matrix explicit (7 rows, all gates false) even before the
    // capability agent lands its evidence: absent evidence can never be a pass.
    result.matrix = CAPABILITY_IDS.map((id) => ({
      id, title: id, repoRegistered: false, dshMounted: false, realInvocation: false,
      invocationKind: null, overallStatus: null, gates: {}, gaps: ['capabilities-status.json missing'],
      blockers: [],
    }));
    return result;
  }
  const status = ctx.readJson(statusPath);
  if (!status) {
    ctx.violation('PHASE1_STATUS_UNPARSEABLE', 'capabilities-status.json is not valid JSON', statusPath);
    return result;
  }
  result.statusLoaded = true;
  result.generatedAt = status.generated_at || status.generatedAt || null;
  const caps = Array.isArray(status.capabilities) ? status.capabilities : [];
  const byId = new Map(caps.map((c) => [c.id, c]));
  const missingIds = CAPABILITY_IDS.filter((id) => !byId.has(id));
  if (missingIds.length) ctx.gap('PHASE1_CAPABILITY_ROWS_MISSING', `capabilities-status.json lacks rows: ${missingIds.join(', ')}`, statusPath);
  const extraIds = caps.map((c) => c.id).filter((id) => !CAPABILITY_IDS.includes(id));
  if (extraIds.length) ctx.warn('PHASE1_EXTRA_CAPABILITIES', `capabilities-status.json has extra rows: ${extraIds.join(', ')}`, statusPath);

  const liveSupport = {
    'codebase-memory': live.readable ? live.refs.codebaseMemory : false,
    // agent-reach is a DSH built-in skill exposed through the session skill catalog, not a profile file;
    // its mount is proven by the capability's own session-catalog evidence (and the real invocation).
    'agent-reach': live.readable ? (live.refs.agentReach || null) : null,
    'shot-library': live.readable ? Boolean(live.allPresetsMounted && live.refs.shotLibrary) : false,
    'creator-skills': live.readable ? Boolean(live.allPresetsMounted && live.refs.creatorSkills) : false,
    'director-pipeline': live.readable ? Boolean(live.allPresetsMounted && live.refs.directorPipeline) : false,
    jianying: live.readable ? live.jianyingBundle : false,
    openfilm: live.readable ? live.refs.openfilm : false,
  };
  result.live = {
    profileReadable: live.readable,
    allPresetsMounted: live.allPresetsMounted,
    presetCount: live.presetCount,
    refs: live.refs,
    support: liveSupport,
  };

  for (const id of CAPABILITY_IDS) {
    const cap = byId.get(id);
    const row = {
      id,
      title: cap?.label || cap?.title || id,
      repoRegistered: false,
      dshMounted: false,
      realInvocation: false,
      invocationKind: cap?.invocation_kind || null,
      overallStatus: cap?.overall_status || null,
      gates: {},
      gaps: [],
      blockers: Array.isArray(cap?.blockers) ? cap.blockers : [],
    };
    if (!cap) {
      row.gaps.push('capability row missing');
      result.matrix.push(row);
      continue;
    }
    const gates = cap.gates || {};
    if (id === 'agent-reach' && live.readable && !live.refs.agentReach) {
      // profile bundle does not name agent-reach; the DSH session skill catalog may still prove the mount
      const catalogEvidence = sessionCatalogShowsAgentReach(ctx, gates.dsh_mounted || {});
      if (catalogEvidence) { liveSupport[id] = null; row.gates.dshCatalogEvidence = catalogEvidence; }
      else liveSupport[id] = false;
    }
    // --- repo gate
    {
      const g = gates.repo_registered || {};
      const ev = gateEvidence(ctx, g);
      const claimed = g.passed === true;
      let val = claimed && ev.count > 0 && ev.missing.length === 0;
      if (claimed && ev.count === 0) { ctx.gap('CAPABILITY_REPO_EVIDENCE_ABSENT', `${id}: repo_registered claimed passed but has no evidence paths`, statusPath); row.gaps.push('repo evidence absent'); }
      if (claimed && ev.count > 0 && ev.missing.length) { ctx.gap('CAPABILITY_EVIDENCE_MISSING', `${id}: repo_registered evidence missing on disk (${ev.missing.length})`, ev.missing[0]); row.gaps.push('repo evidence file missing'); }
      if (claimed && ev.count === 0) val = false;
      row.repoRegistered = val;
      row.gates.repo = { claimed, evidenceCount: ev.count, evidencePresent: ev.present, evidenceMissing: ev.missing.length, passed: val };
      if (!val && !claimed) row.gaps.push(`repo_registered=false${cap.blockers?.length ? ` (${cap.blockers.join('; ')})` : ''}`);
    }
    // --- DSH mount gate
    {
      const g = gates.dsh_mounted || {};
      const ev = gateEvidence(ctx, g);
      const claimed = g.passed === true;
      const support = liveSupport[id];
      let val = claimed && ev.count > 0 && ev.missing.length === 0;
      if (val) {
        if (support === false) {
          ctx.violation('CAPABILITY_DSH_MOUNT_UNSUPPORTED', `${id}: capabilities-status claims dsh_mounted=true but the live profile does not show the mount`, statusPath);
          val = false;
          row.gaps.push('dsh_mounted claimed but not visible in live profile');
        } else if (support === null) {
          row.gates.dshMountNote = 'verified through session skill-catalog evidence (not profile-inspectable)';
        }
      }
      if (claimed && ev.count === 0) { ctx.gap('CAPABILITY_MOUNT_EVIDENCE_ABSENT', `${id}: dsh_mounted claimed passed but has no evidence paths`, statusPath); row.gaps.push('mount evidence absent'); }
      if (claimed && ev.count > 0 && ev.missing.length) { ctx.gap('CAPABILITY_EVIDENCE_MISSING', `${id}: dsh_mounted evidence missing on disk (${ev.missing.length})`, ev.missing[0]); row.gaps.push('mount evidence file missing'); }
      if (!claimed && support === true) row.gaps.push('live profile shows mount but capability status says false (stale status)');
      row.dshMounted = val;
      row.gates.dsh = { claimed, evidenceCount: ev.count, evidencePresent: ev.present, evidenceMissing: ev.missing.length, liveSupport: support, passed: val };
      if (!val && !claimed) row.gaps.push('dsh_mounted=false');
    }
    // --- real invocation gate
    {
      const g = gates.real_invocation || {};
      const ev = gateEvidence(ctx, g);
      const claimed = g.passed === true;
      const kind = String(cap.invocation_kind || '');
      const kindOk = !NEGATED_INVOCATION.test(kind);
      let val = claimed && ev.count > 0 && ev.missing.length === 0 && kindOk;
      if (claimed && !kindOk) {
        ctx.gap('CAPABILITY_INVOCATION_KIND_UNSUPPORTED', `${id}: real_invocation claimed passed but invocation_kind=${kind || '(missing)'} is not a real run`, statusPath);
        row.gaps.push('invocation kind not real');
      }
      if (claimed && ev.count === 0) { ctx.gap('CAPABILITY_INVOCATION_EVIDENCE_ABSENT', `${id}: real_invocation claimed passed but has no evidence paths`, statusPath); row.gaps.push('invocation evidence absent'); }
      if (claimed && ev.count > 0 && ev.missing.length) { ctx.gap('CAPABILITY_EVIDENCE_MISSING', `${id}: real_invocation evidence missing on disk (${ev.missing.length})`, ev.missing[0]); row.gaps.push('invocation evidence file missing'); }
      row.realInvocation = val;
      row.gates.real = { claimed, evidenceCount: ev.count, evidencePresent: ev.present, evidenceMissing: ev.missing.length, invocationKind: kind || null, passed: val };
      if (!val && !claimed) row.gaps.push('real_invocation=false');
    }
    row.threeGates = row.repoRegistered && row.dshMounted && row.realInvocation;
    row.overall = row.threeGates ? '三件套齐' : '未接入';
    row.caveats = Array.isArray(cap?.blockers) ? cap.blockers : [];
    if (/handshake/i.test(String(row.invocationKind || '')) && row.realInvocation) {
      row.caveat = '真实调用仅到 MCP 握手/工具可达层面；未打开项目、未做影片/剪辑/导出';
    }
    if (row.threeGates) result.capabilitiesComplete += 1;
    if (id === 'openfilm' && !row.threeGates) {
      result.openfilmGap = { note: 'OpenFilm 未接入：不阻塞首单（requirements §6），但已在矩阵中如实反映为未通过', gates: { repo: row.repoRegistered, dsh: row.dshMounted, real: row.realInvocation } };
    }
    result.matrix.push(row);
  }
  result.ok = result.statusLoaded && CAPABILITY_IDS.every((id) => byId.has(id));
  result.missing = missingIds;
  result.threeGateCount = result.capabilitiesComplete;
  return result;
}

// ---------------------------------------------------------------------------
// (d) T1 / T2 / T3 real-order evidence
// ---------------------------------------------------------------------------

function deepPath(obj, keys) {
  if (obj === null || obj === undefined) return null;
  if (typeof obj === 'string') return null;
  if (Array.isArray(obj)) {
    for (const x of obj) {
      const r = deepPath(x, keys);
      if (r) return r;
    }
    return null;
  }
  if (typeof obj === 'object') {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) {
        const v = obj[k];
        if (isStr(v)) return v;
        if (v && typeof v === 'object') {
          for (const kk of ['path', 'file', 'href', 'url']) if (isStr(v[kk])) return v[kk];
        }
      }
    }
    for (const v of Object.values(obj)) {
      if (v && typeof v === 'object') {
        const r = deepPath(v, keys);
        if (r) return r;
      }
    }
  }
  return null;
}

function locateArtifact(ctx, ref, baseDir, files, extRe, minBytes) {
  const refStr = typeof ref === 'string' ? ref : (ref && (ref.path || ref.file || ref.href)) || null;
  if (refStr) {
    const candidates = [];
    if (isAbsolute(refStr)) candidates.push(refStr);
    else {
      candidates.push(resolve(ctx.root, refStr));
      candidates.push(resolve(ctx.root, baseDir, refStr));
      candidates.push(resolve(ctx.root, baseDir, basename(refStr)));
    }
    for (const c of candidates) {
      try {
        if (existsSync(c) && statSync(c).isFile()) {
          const rel = relPosix(ctx.root, c);
          const bytes = statSync(c).size;
          const extOk = extRe ? extRe.test(c) : true;
          const sizeOk = isNum(minBytes) ? bytes >= minBytes : true;
          return { ref: refStr, path: rel, bytes, ok: extOk && sizeOk, why: !extOk ? 'format' : !sizeOk ? 'too-small' : 'ok' };
        }
      } catch {}
    }
  }
  const pool = files || [];
  const hits = pool.filter((f) => (!extRe || extRe.test(f)) && (!isNum(minBytes) || ctx.stat(f).bytes >= minBytes));
  if (hits.length) return { ref: refStr, path: hits[0], bytes: ctx.stat(hits[0]).bytes, ok: true, why: refStr ? 'declared-ref-missing-discovered-other' : 'discovered' };
  return { ref: refStr, path: null, bytes: 0, ok: false, why: refStr ? 'missing' : 'not-found' };
}

function findOrder(ctx, tn) {
  const primary = [`evidence/v5/${tn}/order.json`, `evidence/v5/${tn}/order-record.json`];
  for (const p of primary) {
    if (ctx.exists(p)) {
      const info = ctx.readJsonInfo(p);
      if (info.ok) return { path: p, order: info.value };
      ctx.violation('ORDER_JSON_UNPARSEABLE', `${p} is not valid JSON: ${info.error}`, p);
      return null;
    }
  }
  // fallback: any top-level JSON in the evidence folder with an orderId-like field
  for (const f of ctx.listFiles(`evidence/v5/${tn}`, 500)) {
    if (!f.endsWith('.json')) continue;
    const tail = f.slice(`evidence/v5/${tn}/`.length);
    if (tail.includes('/')) continue;
    const j = ctx.readJson(f);
    if (j && typeof j === 'object' && (j.orderId || j.order_id || j.orderID) && !Array.isArray(j)) return { path: f, order: j };
  }
  return null;
}

const SIGNED_RE = /^(?:SIGNED|ACCEPTED|APPROVED|FOUNDER[_ -]?SIGNED|FOUNDER[_ -]?ACCEPTED|OWNER[_ -]?ACCEPTED|已签|已签字|已验收|已接受)$/i;
const REJECTED_RE = /^(?:REJECTED|DECLINED|退回|拒绝|不通过)$/i;

function classifyStatus(value) {
  const v = normStatus(value);
  if (!v) return 'UNKNOWN';
  if (PENDING_RE.test(v)) return 'PENDING';
  if (SIGNED_RE.test(v)) return 'SIGNED';
  if (REJECTED_RE.test(v)) return 'REJECTED';
  return 'OTHER';
}

function collectSignatureClaims(order) {
  const claims = [];
  const add = (name, value) => {
    if (value === undefined || value === null) return;
    const status = normStatus(value);
    if (!status) return;
    claims.push({ name, status, kind: classifyStatus(status) });
  };
  if (order.signatures && typeof order.signatures === 'object' && !Array.isArray(order.signatures)) {
    for (const [k, v] of Object.entries(order.signatures)) add(`signatures.${k}`, v && typeof v === 'object' ? (v.status ?? v.state ?? v.verdict ?? v) : v);
  }
  for (const key of ['founder_acceptance', 'founderAcceptance', 'founder_signature', 'founderSignature', 'acceptance']) {
    if (order[key] !== undefined) add(key, order[key]);
  }
  for (const key of ['founderSigned', 'founder_signed', 'accepted', 'ownerAccepted', 'signed']) {
    if (order[key] === true) claims.push({ name: key, status: 'SIGNED', kind: 'SIGNED' });
  }
  return claims;
}

function checkDedicatedAcceptance(ctx, tn) {
  const rel = `evidence/v5/${tn}/founder-acceptance.json`;
  if (!ctx.exists(rel)) return { exists: false, rel, status: null, kind: 'MISSING', signed: false, reason: 'file missing' };
  const fa = ctx.readJson(rel);
  if (!fa || typeof fa !== 'object') {
    ctx.violation('FOUNDER_ACCEPTANCE_UNPARSEABLE', `${rel} is not valid JSON`, rel);
    return { exists: true, rel, status: null, kind: 'INVALID', signed: false, reason: 'unparseable' };
  }
  const status = normStatus(fa.status ?? fa.state ?? fa.verdict ?? fa.founder_acceptance ?? fa.founderAcceptance);
  const kind = classifyStatus(status);
  const base = { exists: true, rel, status, kind, signed: false };
  if (kind !== 'SIGNED') return { ...base, reason: kind === 'PENDING' ? 'pending' : kind === 'REJECTED' ? 'rejected' : 'not-signed' };

  // A signed status is only accepted with signer identity + timestamp + a signature artifact.
  const signer = fa.signer ?? fa.signed_by ?? fa.signedBy ?? fa.founder ?? fa.owner ?? '';
  const signerStr = typeof signer === 'string' ? signer : JSON.stringify(signer || '');
  const signerOk = /founder|创始人|roma|wan|owner/i.test(signerStr);
  const signedAt = parseTime(fa.signedAt ?? fa.signed_at ?? fa.accepted_at ?? fa.acceptedAt ?? fa.timestamp ?? fa.at);
  const sigRefs = [];
  for (const key of ['signature_file', 'signatureFile', 'signature_path', 'signaturePath', 'signature_image', 'signatureImage', 'artifact', 'attestation_file', 'signature_evidence', 'evidence_file']) {
    if (isStr(fa[key])) sigRefs.push(fa[key]);
  }
  if (fa.signature && typeof fa.signature === 'object') {
    for (const k of ['file', 'path', 'image', 'artifact']) if (isStr(fa.signature[k])) sigRefs.push(fa.signature[k]);
  }
  if (isStr(fa.signature) && !/^(?:pending|none|unsigned)$/i.test(fa.signature)) sigRefs.push(fa.signature);
  const sigEvidence = [];
  for (const ref of sigRefs) {
    const cands = [resolve(ctx.root, ref), resolve(ctx.root, `evidence/v5/${tn}`, ref)];
    for (const c of cands) {
      try {
        if (existsSync(c) && statSync(c).isFile() && statSync(c).size > 0) {
          sigEvidence.push(relPosix(ctx.root, c));
          break;
        }
      } catch {}
    }
  }
  const sha = fa.signature_sha256 || fa.signatureSha256 || fa.signature_hash || fa.signatureSha || (fa.signature && fa.signature.sha256);
  if (sigEvidence.length === 0 && isStr(sha)) {
    for (const f of ctx.listFiles(`evidence/v5/${tn}`, 500)) {
      if (f === rel || !/\.(?:txt|md|json|png|jpg|jpeg|svg|sig|asc|gpg)$/i.test(f)) continue;
      if (ctx.hash(f) === sha) {
        sigEvidence.push(f);
        break;
      }
    }
  }
  const sigOk = sigEvidence.length > 0;
  const valid = signerOk && Boolean(signedAt) && sigOk;
  if (!valid) {
    ctx.violation('FORGED_FOUNDER_ACCEPTANCE', `${rel} claims status=${status} but the signature is not verifiable (founderSigner=${signerOk}, signedAt=${Boolean(signedAt)}, signatureArtifact=${sigOk}); founder acceptance is PENDING until a real signature artifact exists`, rel);
  }
  return {
    ...base,
    signed: valid,
    reason: valid ? 'signed' : 'invalid-signature',
    signer: signerStr || null,
    signedAt: signedAt ? signedAt.toISOString() : null,
    signatureEvidence: sigEvidence,
    checks: { signerOk, signedAtOk: Boolean(signedAt), signatureArtifactOk: sigOk },
  };
}

function evaluateFounderAcceptance(ctx, tn, order, orderPath) {
  const dedicated = checkDedicatedAcceptance(ctx, tn);
  const claims = collectSignatureClaims(order || {});
  const signedClaims = claims.filter((c) => c.kind === 'SIGNED');
  const pendingClaims = claims.filter((c) => c.kind === 'PENDING');
  let forged = false;
  if (!dedicated.signed) {
    for (const c of signedClaims) {
      ctx.violation('FORGED_FOUNDER_ACCEPTANCE', `${tn}: ${orderPath || `evidence/v5/${tn}`} claims ${c.name}=${c.status} but ${dedicated.rel} is not a valid founder-signed artifact`, orderPath || dedicated.rel);
      forged = true;
    }
  } else if (pendingClaims.length) {
    ctx.warn('FOUNDER_ACCEPTANCE_MIXED', `${tn}: dedicated acceptance is signed but ${orderPath} still lists pending signature(s): ${pendingClaims.map((c) => `${c.name}=${c.status}`).join(', ')}`, orderPath || null);
  }
  let signed = dedicated.signed;
  let status;
  if (signed) status = 'SIGNED';
  else if (forged) status = 'FORGED_CLAIM';
  else if (pendingClaims.length || dedicated.kind === 'PENDING') status = 'PENDING';
  else if (dedicated.kind === 'REJECTED') status = 'REJECTED';
  else status = 'MISSING';

  if (!signed) {
    if (forged) {
      // already a violation; still record a pending gap because a real signature does not exist
      ctx.gap('FOUNDER_SIGNATURE_PENDING', `${tn}: 声称已签但无有效签字凭证（视为未签，已记违规）`, dedicated.rel);
    } else if (pendingClaims.length || dedicated.kind === 'PENDING') {
      const which = pendingClaims.length ? pendingClaims.map((c) => `${c.name}=${c.status}`).join(', ') : `status=${dedicated.status}`;
      ctx.gap('FOUNDER_SIGNATURE_PENDING', `${tn}: 创始人签字 PENDING（${which}）；未签字前不得宣称可干活`, dedicated.exists ? dedicated.rel : orderPath || null);
    } else {
      ctx.gap('FOUNDER_SIGNATURE_MISSING', `${tn}: 未见任何创始人验收字段或签字文件`, orderPath || dedicated.rel);
    }
  }
  return {
    status,
    signed,
    forged,
    dedicated: { exists: dedicated.exists, path: dedicated.rel, status: dedicated.status, kind: dedicated.kind, signer: dedicated.signer || null, signedAt: dedicated.signedAt || null, signatureEvidence: dedicated.signatureEvidence || [], reason: dedicated.reason || null, checks: dedicated.checks || null },
    claims,
    pendingGates: pendingClaims.map((c) => c.name),
    claimedSigned: signedClaims.length > 0,
  };
}

function coverageRatio(order, extra) {
  const candidates = [];
  for (const o of [order, extra]) {
    if (!o || typeof o !== 'object') continue;
    candidates.push(o.citation_coverage, o.citationCoverage, o.coverage, Array.isArray(o.citation_coverage) ? null : undefined);
  }
  for (const cc of candidates) {
    if (!cc || typeof cc !== 'object') continue;
    if (isNum(cc.ratio)) return cc.ratio;
    if (isNum(cc.coverage_ratio)) return cc.coverage_ratio;
    for (const k of ['coverage_pct', 'coveragePct', 'pct', 'percent', 'coverage_percent']) {
      if (isNum(cc[k])) return cc[k] / 100;
    }
    if (isNum(cc.covered) && isNum(cc.total) && cc.total > 0) return cc.covered / cc.total;
    if (cc.all_covered === true || cc.allCovered === true) return 1;
    if (Array.isArray(cc.items) && cc.items.length) {
      const bad = cc.items.filter((it) => it && (it.label === 'unsupported' || it.label === 'hypothesis' || it.status === 'missing' || it.cited === false || it.verified === false));
      if (bad.length === 0) return 1;
    }
  }
  return null;
}

function extractRework(order) {
  const v = order.reworkCount ?? order.rework_count ?? order.rework ?? order.reworkTimes ?? order.rework_times;
  if (isNum(v)) return v;
  if (isStr(v) && /^\d+$/.test(v.trim())) return Number(v.trim());
  if (order.timeline && Array.isArray(order.timeline)) {
    const events = order.timeline.filter((e) => /rework|返工|退回|revision/i.test(`${e.event || ''} ${e.event_name || ''} ${e.name || ''}`));
    if (events.length) return events.length;
  }
  return null;
}

function extractTiming(tn, order) {
  const out = { start: null, draft: null, complete: null, draftMin: null, totalMin: null, raw: null };
  const ts = order.timestamps || order.timing || {};
  const pickTime = (...vals) => {
    for (const v of vals) {
      const p = parseTime(v);
      if (p) return p;
    }
    return null;
  };
  if (tn === 'T2' || ts.order_created_at || ts.draft_ready_at) {
    out.start = pickTime(ts.order_created_at, ts.orderCreatedAt, ts.started_at, ts.created_at);
    out.draft = pickTime(ts.draft_ready_at, ts.draftReadyAt, ts.reviewable_at, ts.reviewableAt);
    out.complete = pickTime(ts.completed_at, ts.completedAt, ts.delivered_at, ts.finished_at);
    if (!out.draft && isNum(ts.elapsed_to_reviewable_draft_seconds)) out.draft = out.start ? new Date(out.start.getTime() + ts.elapsed_to_reviewable_draft_seconds * 1000) : null;
    out.raw = ts;
  } else if (Array.isArray(order.timeline)) {
    const events = order.timeline.map((e) => ({ ...e, _t: parseTime(e.at || e.ts || e.time || e.timestamp || e.created_at) })).filter((e) => e._t);
    events.sort((a, b) => a._t - b._t);
    if (events.length) {
      out.start = events[0]._t;
      out.complete = events[events.length - 1]._t;
      const draftEv = events.find((e) => /draft|review|评审|草稿|report/i.test(`${e.event || e.event_name || e.name || ''}`));
      if (draftEv) out.draft = draftEv._t;
    }
    out.raw = order.timeline;
  } else if (order.timeline && typeof order.timeline === 'object') {
    const tl = order.timeline;
    out.start = pickTime(tl.started_local, tl.started_at, tl.startedAt, tl.start, tl.started);
    out.complete = pickTime(tl.completed_local, tl.completed_at, tl.completedAt, tl.complete, tl.completed, tl.finished_at);
    out.draft = pickTime(tl.reviewable_draft_local, tl.reviewable_draft_at, tl.draft_ready_local, tl.draft_ready_at, tl.draftReadyAt, tl.review_ready_at, tl.report_ready_at);
    out.raw = tl;
  }
  if (!out.start) out.start = pickTime(order.started_at, order.startedAt, order.created_at, order.createdAt, ts.started_at, ts.created_at);
  if (!out.complete) out.complete = pickTime(order.completed_at, order.completedAt, order.finished_at, order.delivered_at, ts.completed_at, ts.completedAt);
  if (!out.draft) out.draft = pickTime(order.draft_ready_at, order.draftReadyAt, ts.draft_ready_at, ts.reviewable_at);
  out.totalMin = minutesBetween(out.start, out.complete);
  out.draftMin = minutesBetween(out.start, out.draft);
  return out;
}

function shortText(value, n = 160) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  return s && s.length > n ? `${s.slice(0, n)}…` : (s || '');
}

function checkT1(ctx, order, orderPath) {
  const base = 'deliverables/v5/T1';
  const ev = 'evidence/v5/T1';
  const files = ctx.listFiles(base, 800);
  const d = order.deliverables && typeof order.deliverables === 'object' ? order.deliverables : {};
  const out = {
    type: 'T1', found: true, orderPath, orderId: order.orderId || order.order_id || null,
    source: order.source ?? order.channel ?? null, sourceOk: false,
    qaOk: false, artifactsOk: false, citationOk: false, provenanceOk: false, realPass: false,
    artifacts: {}, blockers: [], gaps: [], reworkCount: extractRework(order), timing: extractTiming('T1', order),
  };
  const missing = (code, msg, path) => { ctx.gap(code, `T1: ${msg}`, path); out.gaps.push(msg); };
  out.sourceOk = /^(?:chat|conversation|对话|im)$/i.test(String(out.source || ''));
  if (!out.sourceOk) missing('T1_SOURCE_INVALID', `来源应为对话（chat），当前=${out.source || '(missing)'}`, orderPath);

  const video = locateArtifact(ctx, deepPath(d, ['video', 'final_video', 'finalVideo', 'final', 'mp4']) || deepPath(order.artifacts, ['video', 'final_video', 'final']), `${base}/final`, files, /\.(?:mp4|mov)$/i, 100000);
  const srt = locateArtifact(ctx, deepPath(d, ['srt', 'subtitle', 'subtitles']) || deepPath(order.artifacts, ['srt', 'subtitle']), `${base}/final`, files, /\.srt$/i, 20);
  const cover = locateArtifact(ctx, deepPath(d, ['cover', 'cover_image', 'poster']) || deepPath(order.artifacts, ['cover']), `${base}/cover`, files, /\.(?:jpg|jpeg|png|webp)$/i, 8000);
  const script = locateArtifact(ctx, deepPath(d, ['script', 'script_md', 'scriptPath', 'script_file']) || deepPath(order.artifacts, ['script']), `${base}/script`, files, /\.(?:md|json|txt)$/i, 200);
  const storyboard = locateArtifact(ctx, deepPath(d, ['storyboard', 'storyboard_md']) || deepPath(order.artifacts, ['storyboard']), `${base}/storyboard`, files, /\.(?:md|json)$/i, 200);
  let videoMagic = false;
  if (video.ok) {
    try {
      const buf = readFileSync(ctx.abs(video.path)).subarray(0, 64);
      videoMagic = buf.includes('ftyp');
    } catch {}
  }
  let srtValid = false;
  if (srt.ok) {
    const text = ctx.readText(srt.path) || '';
    srtValid = text.includes('-->') && /\d+\s*[:：]\s*\d+/.test(text);
  }
  let srtAligned = null;
  const sync = order.qa?.subtitle_alignment ?? order.subtitleAlignment ?? order.subtitle_sync ?? null;
  if (sync !== null && sync !== undefined) srtAligned = sync === true || /pass|ok|aligned|一致|通过/i.test(JSON.stringify(sync));

  // 6 storyboard shots from shot-library
  let shotCards = null;
  const sbJson = ctx.readJson(`${ev}/storyboard.json`) || ctx.readJson(`${ev}/storyboard.plan.json`) || ctx.readJson(`${ev}/storyboard-plan.json`);
  if (sbJson) {
    const shots = Array.isArray(sbJson) ? sbJson : (sbJson.shots || sbJson.storyboard_shots || sbJson.storyboard || sbJson.cards || sbJson.frames || []);
    const cards = new Set();
    for (const s of Array.isArray(shots) ? shots : []) {
      if (!s || typeof s !== 'object') continue;
      for (const [k, v] of Object.entries(s)) {
        if (/card|shot_?library|library[_ -]?id/i.test(k) && isStr(v)) cards.add(v);
      }
      if (isStr(s.cardId)) cards.add(s.cardId);
    }
    shotCards = { shots: Array.isArray(shots) ? shots.length : 0, uniqueCards: cards.size, cards: [...cards] };
  } else if (storyboard.ok) {
    const text = ctx.readText(storyboard.path) || '';
    const cards = new Set((text.match(/\b(?:SL|CARD|LIB)[-_][A-Za-z0-9._-]+/g) || []));
    shotCards = { shots: null, uniqueCards: cards.size, cards: [...cards], source: 'storyboard-artifact-regex' };
  }
  const storyboardOk = storyboard.ok && shotCards !== null && (shotCards.uniqueCards >= 6 || (shotCards.shots >= 6));
  if (!storyboardOk) missing('T1_STORYBOARD_CARDS', `分镜未证明取用 shot-library 6 格（shots=${shotCards?.shots ?? '?'}, uniqueCards=${shotCards?.uniqueCards ?? '?'}）`, `${ev}/storyboard.json`);

  if (!video.ok) missing('T1_VIDEO_MISSING', `成片缺失或不可用（${video.why}${video.ref ? `: ${video.ref}` : ''}）`, video.path || orderPath);
  else if (!videoMagic) missing('T1_VIDEO_NOT_MP4', `成片 ${video.path} 缺少 MP4 ftyp 头，可能不是可播放视频`, video.path);
  if (!srt.ok || !srtValid) missing('T1_SRT_MISSING', `SRT 字幕缺失或非 SRT 结构（${srt.why}）`, srt.path || null);
  if (!cover.ok) missing('T1_COVER_MISSING', `封面缺失（${cover.why}）`, cover.path || null);
  if (!script.ok) missing('T1_SCRIPT_MISSING', `脚本缺失（${script.why}）`, script.path || null);
  if (video.ok && videoMagic && srt.ok && srtValid && cover.ok && script.ok && storyboardOk) out.artifactsOk = true;
  out.artifacts = {
    video: { ...video, magic: videoMagic }, srt: { ...srt, valid: srtValid, aligned: srtAligned }, cover, script, storyboard: { ...storyboard, cards: shotCards },
    evidenceFiles: ctx.listFiles(ev, 400).length,
  };

  const qaRaw = order.qaStatus ?? order.qa_status ?? order.qa?.status ?? order.qa?.verdict ?? order.verdict ?? order.qa_result;
  const qaText = normStatus(qaRaw);
  let qaReport = null;
  for (const p of [`${ev}/qa/qa-report.json`, `${ev}/qa-report.json`, `${ev}/qa_report.json`]) if (ctx.exists(p)) { qaReport = ctx.readJson(p); break; }
  const qaVerdict = normStatus(qaReport?.verdict ?? qaReport?.status ?? qaReport?.result ?? qaReport?.overall ?? qaReport?.conclusion ?? qaText);
  const qaCandidate = qaVerdict || qaText;
  out.qaOk = Boolean(qaCandidate) && /PASS|CONDITIONAL|通过|有条件|合格/i.test(qaCandidate) && !/FAIL|BLOCK|退回|不合格/i.test(qaCandidate);
  if (!out.qaOk) missing('T1_QA_NOT_PASS', `双门质检未给出 PASS/CONDITIONAL（当前=${qaCandidate || '(missing)'}）`, `${ev}/qa/qa-report.json`);

  const ratio = coverageRatio(order, null);
  out.citationOk = ratio !== null && ratio >= 0.9999;
  out.citation = { ratio };
  if (!out.citationOk) missing('T1_CITATION_INCOMPLETE', `引用覆盖未达 100%（ratio=${ratio ?? 'missing'}）`, orderPath);

  const rvs = order.realVsSynthetic || order.real_vs_synthetic || order.provenance || null;
  out.provenance = { declared: Boolean(rvs), wholeOrderSynthetic: order.synthetic === true || order.isSynthetic === true };
  out.provenanceOk = Boolean(rvs) && out.provenance.wholeOrderSynthetic === false;
  const genFiles = ctx.listFiles(ev, 500).filter((f) => /generation-attempts|generation_attempts|provider-calls|provider_calls|manifest|index/i.test(f));
  out.provenance.evidenceFiles = genFiles.length;
  if (!out.provenanceOk) missing('T1_PROVENANCE_UNDECLARED', 'realVsSynthetic/provenance not declared, or order marked synthetic', orderPath);
  else if (genFiles.length === 0) { ctx.gap('T1_PROVENANCE_EVIDENCE_MISSING', 'T1: generation attempts/manifest evidence files were not found', ev); out.gaps.push('provenance evidence files missing'); out.provenanceOk = false; }

  out.realPass = out.sourceOk && out.artifactsOk && out.qaOk && out.citationOk && out.provenanceOk;
  if (!out.realPass) out.blockers = ['source', 'artifacts', 'qa', 'citation', 'provenance'].filter((k) => !(out[`${k}Ok`]));
  return out;
}

function checkT2(ctx, order, orderPath) {
  const base = 'deliverables/v5/T2';
  const ev = 'evidence/v5/T2';
  const files = ctx.listFiles(base, 800);
  const out = {
    type: 'T2', found: true, orderPath, orderId: order.order_id || order.orderId || null,
    source: order.source ?? null, sourceOk: false, qaOk: false, artifactsOk: false, citationOk: false, provenanceOk: false,
    realPass: false, artifacts: {}, blockers: [], gaps: [], reworkCount: extractRework(order), timing: extractTiming('T2', order),
  };
  const missing = (code, msg, path) => { ctx.gap(code, `T2: ${msg}`, path); out.gaps.push(msg); };
  out.sourceOk = /^(?:portal|steward|门户)$/i.test(String(out.source || ''));
  if (!out.sourceOk) missing('T2_SOURCE_INVALID', `来源应为 Portal，当前=${out.source || '(missing)'}`, orderPath);

  // artifacts: copy, images, layout
  const post = ctx.exists(`${base}/copy/post.json`) ? ctx.readJson(`${base}/copy/post.json`) : null;
  const imageFiles = files.filter((f) => /\/images\/[^/]+\.(?:jpg|jpeg|png|webp)$/i.test(f));
  const imagesOk = imageFiles.length >= 4 && imageFiles.every((f) => ctx.stat(f).bytes >= 8000);
  const contact = files.find((f) => /contact[-_]?sheet|contactsheet/i.test(f)) || null;
  const preview = files.find((f) => /\/layout\/[^/]*\.html?$/i.test(f)) || null;
  if (!post) missing('T2_POST_MISSING', 'copy/post.json 缺失', `${base}/copy/post.json`);
  if (!imagesOk) missing('T2_IMAGES_INSUFFICIENT', `多图不足 4 张或单张过小（当前 ${imageFiles.length} 张）`, `${base}/images`);
  if (!contact) missing('T2_LAYOUT_MISSING', '排版 contact sheet 缺失', `${base}/layout`);
  if (!preview) missing('T2_PREVIEW_MISSING', 'layout/preview.html 缺失', `${base}/layout`);
  out.artifacts = { post: { exists: Boolean(post), bytes: ctx.stat(`${base}/copy/post.json`).bytes }, images: { count: imageFiles.length, files: imageFiles }, contactSheet: contact, preview, claims: ctx.exists(`${base}/copy/claims.json`) };
  out.artifactsOk = Boolean(post) && imagesOk && Boolean(contact) && Boolean(preview);

  // compliance
  let compliance = null;
  for (const p of [`${ev}/compliance/report-main.json`, `${ev}/compliance/main.json`]) if (ctx.exists(p)) { compliance = ctx.readJson(p); break; }
  if (!compliance) missing('T2_COMPLIANCE_REPORT_MISSING', 'compliance/report-main.json 缺失', `${ev}/compliance/report-main.json`);
  const blockCount = compliance?.counts?.block ?? null;
  const verdict = normStatus(compliance?.verdict ?? compliance?.decision ?? '');
  out.compliance = { verdict, blockCount, counts: compliance?.counts || null, report: `${ev}/compliance/report-main.json` };
  out.qaOk = Boolean(compliance) && verdict !== 'BLOCK' && (blockCount === 0 || blockCount === null) && Boolean(verdict);
  if (!out.qaOk) missing('T2_COMPLIANCE_NOT_PASS', `合规预检未通过（verdict=${verdict || 'missing'}, block=${blockCount}）`, `${ev}/compliance/report-main.json`);

  // citation / claim coverage
  let extraCoverage = null;
  for (const p of [`${ev}/claims-coverage.json`, `${ev}/claims_coverage.json`]) if (ctx.exists(p)) { extraCoverage = ctx.readJson(p); break; }
  let ratio = coverageRatio(order, extraCoverage);
  if (ratio === null && extraCoverage) {
    if (extraCoverage.all_covered === true || extraCoverage.complete === true) ratio = 1;
    if (isNum(extraCoverage.claims_total) && isNum(extraCoverage.claims_covered)) ratio = extraCoverage.claims_total ? extraCoverage.claims_covered / extraCoverage.claims_total : null;
  }
  out.citation = { ratio, evidence: extraCoverage ? `${ev}/claims-coverage.json` : null };
  out.citationOk = ratio !== null && ratio >= 0.9999;
  if (!out.citationOk) missing('T2_CITATION_INCOMPLETE', `主张标注/引用覆盖未达 100%（ratio=${ratio ?? 'missing'}）`, `${ev}/claims-coverage.json`);

  // provenance: actual generated outputs or real material, not programmatic mock art alone.
  // v2 manifest model (real Qwen video frames + local Pillow typography overlay) is accepted only
  // when every card's image hash, raw frame hash and source clip hash are present and match disk.
  const manifest = ctx.readJson(`${ev}/images-manifest.json`) || order.images_manifest || null;
  const genText = [manifest?.generator, manifest?.source, manifest?.generation?.generator, manifest?.kind].filter(Boolean).join(' ');
  const v2cards = Array.isArray(manifest?.cards) ? manifest.cards : [];
  const frameEvidence = { present: v2cards.length > 0, cards: 0, imageHashesMatched: 0, frameHashesMatched: 0, clipHashesMatched: 0, cardsOk: false, missing: [] };
  if (v2cards.length) {
    const clipCache = new Map();
    for (const card of v2cards) {
      frameEvidence.cards += 1;
      const imageOk = isStr(card.file) && ctx.exists(card.file) && ctx.stat(card.file).file && (!isStr(card.sha256) || ctx.hash(card.file) === card.sha256);
      if (imageOk) frameEvidence.imageHashesMatched += 1; else frameEvidence.missing.push(`image:${card.file || '(missing)'}`);
      const rawFrame = card.frame?.raw_frame;
      const frameOk = isStr(rawFrame) && ctx.exists(rawFrame) && ctx.stat(rawFrame).file && (!isStr(card.frame?.raw_sha256) || ctx.hash(rawFrame) === card.frame.raw_sha256);
      if (frameOk) frameEvidence.frameHashesMatched += 1; else frameEvidence.missing.push(`frame:${rawFrame || '(missing)'}`);
      const clipFile = card.source_clip?.file;
      let clipOk = false;
      if (isStr(clipFile) && ctx.exists(clipFile) && ctx.stat(clipFile).file) {
        if (!clipCache.has(clipFile)) clipCache.set(clipFile, ctx.hash(clipFile));
        clipOk = !isStr(card.source_clip?.sha256) || clipCache.get(clipFile) === card.source_clip.sha256;
      }
      if (clipOk) frameEvidence.clipHashesMatched += 1; else frameEvidence.missing.push(`clip:${clipFile || '(missing)'}`);
    }
    frameEvidence.cardsOk = frameEvidence.cards >= 4
      && frameEvidence.imageHashesMatched === frameEvidence.cards
      && frameEvidence.frameHashesMatched === frameEvidence.cards
      && frameEvidence.clipHashesMatched === frameEvidence.cards;
  }
  const flags = {
    isQwenImageOutput: manifest?.is_qwen_output === true || manifest?.is_qwen_image_generate_output === true,
    isQwenVideoFrame: manifest?.is_qwen_video_generate_frame === true,
    isPhotograph: manifest?.is_photograph === true,
    modelGenerated: manifest?.is_qwen_output === true || manifest?.is_photograph === true || manifest?.is_qwen_video_generate_frame === true || /qwen|happywan|wan3|video[_ -]?frames?|qwen_video/i.test(genText),
    programmaticOnly: /pillow|programmatic|局部渲染|程序化/i.test(genText) && manifest?.is_qwen_output !== true && manifest?.is_qwen_video_generate_frame !== true,
  };
  const videoFramesOk = flags.isQwenVideoFrame ? frameEvidence.cardsOk : true;
  out.provenance = {
    manifest: `${ev}/images-manifest.json`,
    schema: manifest?.schema || null,
    generator: shortText(genText, 200),
    flags,
    videoFrameCards: frameEvidence,
    wholeOrderSynthetic: order.synthetic === true || order.isSynthetic === true || order.real_vs_synthetic?.synthetic === true,
  };
  out.provenanceOk = Boolean(manifest) && !out.provenance.wholeOrderSynthetic && (flags.isPhotograph || flags.modelGenerated) && !flags.programmaticOnly && videoFramesOk;
  if (!out.provenanceOk) {
    const why = flags.isQwenVideoFrame && !frameEvidence.cardsOk
      ? `视频抽帧来源未逐张对账（cards=${frameEvidence.cards}, imageHashes=${frameEvidence.imageHashesMatched}, frameHashes=${frameEvidence.frameHashesMatched}, clipHashes=${frameEvidence.clipHashesMatched}, missing=${frameEvidence.missing.slice(0, 3).join(',') || 'none'}）`
      : `配图未被证明是真实模型出图/真实素材（generator=${shortText(genText || '(missing)', 80)}; is_qwen_output=${manifest?.is_qwen_output}; is_qwen_video_generate_frame=${manifest?.is_qwen_video_generate_frame}; is_photograph=${manifest?.is_photograph}）`;
    missing('T2_IMAGES_NOT_REAL_OUTPUT', why, `${ev}/images-manifest.json`);
  }

  // dual-entry proof (Portal + Steward see the same order)
  const dual = ctx.readJson(`${ev}/dual-entry-proof.json`) || order.dual_entry || null;
  const dualState = evaluateDualEntry(ctx, dual, out.orderId);
  out.dualEntry = dualState;
  if (!dualState.ok) missing('T2_DUAL_ENTRY_UNPROVEN', `同一单未在 Portal 与 Steward 两端证实可见（${dualState.reason}）`, dualState.path || `${ev}/dual-entry-proof.json`);

  out.realPass = out.sourceOk && out.artifactsOk && out.qaOk && out.citationOk && out.provenanceOk && dualState.ok;
  if (!out.realPass) out.blockers = ['source', 'artifacts', 'compliance', 'citation', 'provenance', 'dualEntry'].filter((k) => {
    if (k === 'compliance') return !out.qaOk;
    if (k === 'dualEntry') return !dualState.ok;
    return !(out[`${k}Ok`]);
  });
  return out;
}

function evaluateDualEntry(ctx, dual, orderId) {
  const res = { ok: false, path: null, reason: 'missing', evidence: null };
  if (!dual || typeof dual !== 'object') return res;
  res.evidence = dual;
  const text = JSON.stringify(dual);
  const idOk = Boolean(orderId) && text.includes(orderId);
  // collect HTTP-ish statuses
  const statuses = [];
  const collectStatus = (obj, depth = 0) => {
    if (!obj || typeof obj !== 'object' || depth > 4) return;
    for (const [k, v] of Object.entries(obj)) {
      if (/status|http|code/i.test(k) && (isNum(v) || (isStr(v) && /^\d{3}$/.test(v)))) statuses.push(Number(v));
      else if (v && typeof v === 'object') collectStatus(v, depth + 1);
    }
  };
  collectStatus(dual);
  const twoHundreds = statuses.filter((n) => n >= 200 && n < 300).length;
  const explicitFalse = /"(?:same_order_id|sameOrderId|both_visible|bothVisible|visible_in_portal|visibleInPortal|visible_in_steward|visibleInSteward|ok|passed)"\s*:\s*false/.test(text);
  const pending = /PENDING|NOT[_-]?VERIFIED|not_live|unverified|待验证|未验证/i.test(text) && twoHundreds === 0;
  const sameFlag = dual.same_order_id === true || dual.sameOrderId === true || dual.sameOrder === true;
  if (!idOk) { res.reason = 'order id not present in proof'; return res; }
  if (explicitFalse || pending) { res.reason = pending ? 'proof still PENDING/unverified' : 'proof contains a false visibility/same-order flag'; return res; }
  const ok = sameFlag || twoHundreds >= 2 || (dual.portal && dual.steward && dual.portal.order_id === dual.steward.order_id && dual.portal.order_id === orderId);
  res.ok = Boolean(ok);
  res.reason = ok ? 'same order id visible in both entries' : 'no explicit same-order/two-end evidence';
  return res;
}

function checkT3(ctx, order, orderPath) {
  const base = 'deliverables/v5/T3';
  const ev = 'evidence/v5/T3';
  const out = {
    type: 'T3', found: true, orderPath, orderId: order.order_id || order.orderId || null,
    source: order.source ?? order.channel ?? order.source_channel ?? null, sourceOk: false,
    qaOk: false, artifactsOk: false, citationOk: false, provenanceOk: false, realPass: false,
    artifacts: {}, blockers: [], gaps: [], reworkCount: extractRework(order), timing: extractTiming('T3', order),
  };
  const missing = (code, msg, path) => { ctx.gap(code, `T3: ${msg}`, path); out.gaps.push(msg); };
  // T3 only requires that the initiation channel be recorded honestly (§9 "每单记录：发起方式").
  // It does NOT have to be Portal/chat, but if it was NOT chosen/initiated by the founder that is a truthful gap.
  const sourceText = String(out.source || '');
  out.sourceOk = sourceText.trim().length > 0;
  out.sourceKind = out.sourceOk ? (/portal/i.test(sourceText) ? 'portal' : /agent[_ -]?team|lead|派单|委托|teammate|子代理/i.test(sourceText) ? 'agent_team' : /chat|conversation|对话/i.test(sourceText) ? 'chat' : 'recorded') : 'missing';
  if (!out.sourceOk) missing('T3_SOURCE_MISSING', '订单未记录发起方式/来源', orderPath);
  else if (out.sourceKind !== 'chat' && out.sourceKind !== 'portal') {
    ctx.gap('T3_NOT_FOUNDER_INITIATED', `T3 发起方式=${out.sourceKind}（${shortText(sourceText, 80)}），非创始人本人对话/Portal 发起；“创始人任选”仅能在签字节点确认`, orderPath);
  }

  const required = [
    `${base}/report.md`, `${base}/model/calculate.mjs`, `${base}/model/verify.mjs`,
    `${base}/model/sources.json`, `${base}/model/assumptions.json`, `${base}/model/claims.json`,
    `${base}/outputs/budget.json`, `${base}/outputs/monte-carlo.json`,
    `${base}/outputs/sensitivity-retake.csv`, `${base}/outputs/sensitivity-resolution.csv`,
  ];
  const present = {};
  for (const f of required) {
    present[f] = ctx.exists(f);
    if (!ctx.exists(f)) missing('T3_ARTIFACT_MISSING', `交付物缺失: ${f}`, f);
  }
  const modelFiles = ctx.listFiles(`${base}/model`, 400);
  out.artifacts = { required: present, modelFiles: modelFiles.length, deliverablesFiles: ctx.listFiles(base, 800).length, evidenceFiles: ctx.listFiles(ev, 800).length };
  out.artifactsOk = required.every((f) => present[f]);

  // Recompute: actually run the deterministic verifier (if present). Never take its recorded PASS on faith.
  const verifyRel = `${base}/model/verify.mjs`;
  out.verification = { command: `node ${verifyRel}`, exitCode: null, recomputed: false, outputTail: null, recorded: null };
  const recorded = order.verification || null;
  out.verification.recorded = recorded ? { command: recorded.command || null, result: recorded.result || recorded.status || null } : null;
  if (ctx.exists(verifyRel)) {
    let r;
    try {
      r = spawnSync(process.execPath, [verifyRel], { cwd: ctx.root, encoding: 'utf8', timeout: 180000, windowsHide: true });
    } catch (error) {
      r = { status: null, error, stdout: '', stderr: String(error?.message || error) };
    }
    const stdout = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
    out.verification.exitCode = r.status;
    out.verification.outputTail = shortText(stdout.slice(-600), 600);
    out.verification.recomputed = true;
    out.qaOk = r.status === 0 && !/FAIL|失败|不通过/i.test(stdout.split(/\r?\n/).slice(-3).join(' '));
    if (!out.qaOk) missing('T3_RECOMPUTE_FAILED', `独立重算 ${verifyRel} 失败（exit=${r.status}）: ${shortText(stdout.slice(-200), 200)}`, verifyRel);
  } else {
    missing('T3_VERIFIER_MISSING', 'verify.mjs 缺失，无法独立重算', verifyRel);
  }
  if (recorded && /PASS|通过/i.test(String(recorded.result || recorded.status || '')) && out.verification.recomputed && !out.qaOk) {
    ctx.violation('T3_VERIFICATION_OVERCLAIM', `order-record 记录 verification=PASS，但独立重跑 verify.mjs 失败（exit=${out.verification.exitCode}）`, orderPath);
  }

  const ratio = coverageRatio(order, null);
  out.citation = { ratio, sourcesCount: isNum(order.citation_coverage?.sources) ? order.citation_coverage.sources : null };
  const sources = ctx.readJson(`${base}/model/sources.json`) || ctx.readJson(`${ev}/sources-manifest.json`);
  const srcArr = Array.isArray(sources) ? sources : (sources?.sources || sources?.items || []);
  out.citation.sourceRecords = Array.isArray(srcArr) ? srcArr.length : null;
  out.citationOk = ratio !== null && ratio >= 0.9999 && (out.citation.sourceRecords === null || out.citation.sourceRecords >= 5);
  if (!out.citationOk) missing('T3_CITATION_INCOMPLETE', `引用覆盖或来源快照不足（ratio=${ratio ?? 'missing'}, sources=${out.citation.sourceRecords ?? 'missing'}）`, `${base}/model/sources.json`);

  const snapshots = ctx.exists(`${base}/model/sources.json`) && ctx.listFiles(`${base}/model/sources`, 200).length > 0;
  out.provenance = { realSourcesSnapshot: snapshots, declaredRealVsSynthetic: Boolean(order.real_vs_synthetic || order.realVsSynthetic), wholeOrderSynthetic: order.synthetic === true || order.isSynthetic === true };
  out.provenanceOk = snapshots && !out.provenance.wholeOrderSynthetic;
  if (!out.provenanceOk) missing('T3_PROVENANCE_INCOMPLETE', '来源快照缺失或订单被标为 synthetic', `${base}/model/sources`);
  out.realPass = out.sourceOk && out.artifactsOk && out.qaOk && out.citationOk && out.provenanceOk;
  if (!out.realPass) out.blockers = ['source', 'artifacts', 'verification', 'citation', 'provenance'].filter((k) => k === 'verification' ? !out.qaOk : !(out[`${k}Ok`]));
  return out;
}

function emptyOrder(tn, reason) {
  return { type: tn, found: false, orderPath: null, orderId: null, source: null, sourceOk: false, qaOk: false, artifactsOk: false, citationOk: false, provenanceOk: false, realPass: false, artifacts: {}, blockers: ['order evidence missing'], gaps: [reason], reworkCount: null, timing: { draftMin: null, totalMin: null }, founder: { status: 'MISSING', signed: false, forged: false, claims: [], pendingGates: [], claimedSigned: false, dedicated: { exists: false, path: `evidence/v5/${tn}/founder-acceptance.json`, status: null, kind: 'MISSING', signer: null, signedAt: null, signatureEvidence: [], reason: 'order evidence missing', checks: null } } };
}

function checkOrder(ctx, tn) {
  const found = findOrder(ctx, tn);
  if (!found) {
    const msg = `evidence/v5/${tn}/order.json (or order-record.json) is missing`;
    ctx.gap(`${tn}_ORDER_MISSING`, msg, `evidence/v5/${tn}`);
    return emptyOrder(tn, msg);
  }
  const { path: orderPath, order } = found;
  let out;
  if (tn === 'T1') out = checkT1(ctx, order, orderPath);
  else if (tn === 'T2') out = checkT2(ctx, order, orderPath);
  else out = checkT3(ctx, order, orderPath);
  out.orderPath = orderPath;
  out.founder = evaluateFounderAcceptance(ctx, tn, order, orderPath);
  out.pass = out.realPass;
  if (out.realPass) out.status = out.founder.signed ? 'PASS+SIGNED' : 'PASS_TECHNICAL_SIGNATURE_PENDING';
  else out.status = 'NOT_PASSED';
  if (!out.realPass) {
    ctx.warn(`${tn}_NOT_COMPLETE`, `${tn} 尚未达到 real pass（blockers: ${out.blockers.join(', ') || 'unknown'}）`, orderPath);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Phase 2 / Phase 3 presence + structure
// ---------------------------------------------------------------------------

function checkPhase2(ctx) {
  const required = ['docs/v5/phase2.md', 'apps/portal/index.mjs', 'apps/steward/v5-chat.mjs', 'tests/v5-portal.test.mjs'];
  const present = {};
  for (const f of required) {
    present[f] = ctx.exists(f);
    if (!ctx.exists(f)) ctx.gap('PHASE2_FILE_MISSING', `phase 2 artifact missing: ${f}`, f);
  }
  const evFiles = ctx.listFiles('evidence/v5/phase2', 500);
  if (evFiles.length === 0) ctx.gap('PHASE2_EVIDENCE_MISSING', 'evidence/v5/phase2/ is absent or empty', 'evidence/v5/phase2');
  let jsonCount = 0;
  let passClaims = [];
  for (const f of evFiles) {
    if (!/\.json$/i.test(f) || ctx.stat(f).bytes > 2000000) continue;
    const j = ctx.readJson(f);
    if (j === null) { ctx.gap('PHASE2_EVIDENCE_UNPARSEABLE', `phase2 evidence JSON unparseable: ${f}`, f); continue; }
    jsonCount += 1;
    if (j && typeof j === 'object') {
      const s = JSON.stringify(j);
      if (/"(?:all_passed|allPassed|passed|ok|success)"\s*:\s*true/.test(s) && !/"(?:all_passed|allPassed|passed|ok|success)"\s*:\s*false/.test(s)) passClaims.push(f);
    }
  }
  const scripts = ctx.listFiles('apps/portal', 200).filter((f) => /v5-.*\.mjs$/.test(f));
  const steward = ctx.listFiles('apps/steward', 200).filter((f) => /v5-.*\.mjs$/.test(f));
  return {
    ok: required.every((f) => present[f]) && evFiles.length > 0 && jsonCount > 0,
    complete: required.every((f) => present[f]) && evFiles.length > 0,
    files: present,
    portalV5Modules: scripts,
    stewardV5Modules: steward,
    evidence: { files: evFiles.length, json: jsonCount, filesWithPassFlag: passClaims },
    note: 'Portal/Steward tests are executed by npm test; this phase check validates presence/structure, not a re-run of every UI test.',
  };
}

function checkPhase3(ctx, orders) {
  const required = ['docs/v5/T1.md', 'docs/v5/T2.md', 'docs/v5/T3.md'];
  const present = {};
  for (const f of required) {
    present[f] = ctx.exists(f);
    if (!ctx.exists(f)) ctx.gap('PHASE3_DOC_MISSING', `phase 3 order doc missing: ${f}`, f);
  }
  const evCounts = {};
  for (const tn of ['T1', 'T2', 'T3']) {
    evCounts[tn] = ctx.listFiles(`evidence/v5/${tn}`, 1000).length;
    if (evCounts[tn] === 0) ctx.gap('PHASE3_EVIDENCE_MISSING', `evidence/v5/${tn}/ is absent or empty`, `evidence/v5/${tn}`);
  }
  const list = ['T1', 'T2', 'T3'];
  return {
    ok: required.every((f) => present[f]) && list.every((tn) => evCounts[tn] > 0),
    complete: list.every((tn) => orders[tn]?.realPass === true && orders[tn]?.founder?.signed === true),
    files: present,
    evidenceCounts: evCounts,
    ordersPassed: list.filter((tn) => orders[tn]?.realPass === true),
    ordersSigned: list.filter((tn) => orders[tn]?.founder?.signed === true),
  };
}

// ---------------------------------------------------------------------------
// (f) final requirements checker compatibility (do not weaken it)
// ---------------------------------------------------------------------------

function checkFinalRequirements(ctx, root) {
  const scriptRel = 'tools/check-final-requirements.mjs';
  const scriptAbs = resolve(root, scriptRel);
  const out = {
    available: false, script: scriptRel, exitCode: null, requireReadyExitCode: null,
    configuration_valid: null, ready: null, verdict: null, blockers: [], invariantErrors: null,
    release: null, checked: false,
  };
  if (!existsSync(scriptAbs)) {
    ctx.gap('FINAL_CHECKER_MISSING', `${scriptRel} is missing; cannot verify the ready=false contract`, scriptRel);
    return out;
  }
  out.available = true;
  const tmp = join(tmpdir(), `armywan-v5-final-${process.pid}-${Date.now()}.json`);
  let report = null;
  let first;
  try {
    first = spawnSync(process.execPath, [scriptRel, '--json-out', tmp], { cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true });
    if (existsSync(tmp)) {
      try {
        report = JSON.parse(readFileSync(tmp, 'utf8'));
      } catch (error) {
        ctx.violation('FINAL_CHECKER_OUTPUT_UNPARSEABLE', `check-final-requirements --json-out wrote invalid JSON: ${error.message}`, scriptRel);
      }
    }
  } catch (error) {
    first = { status: null, error };
  }
  out.exitCode = first?.status ?? null;
  out.configuration_valid = report?.configuration_valid ?? null;
  out.ready = report?.ready ?? null;
  out.verdict = report?.verdict ?? null;
  out.blockers = Array.isArray(report?.blockers) ? report.blockers.map((b) => (typeof b === 'string' ? b : b?.code || b?.name || JSON.stringify(b))).slice(0, 20) : [];
  out.invariantErrors = Array.isArray(report?.invariant_errors) ? report.invariant_errors.length : null;
  out.release = report?.release ?? null;
  if (!report) {
    ctx.gap('FINAL_CHECKER_NO_REPORT', 'check-final-requirements.mjs ran but did not produce a parseable --json-out report', scriptRel);
    try { rmSync(tmp, { force: true }); } catch {}
    return out;
  }

  // Negative control: readiness must stay enforced (--require-ready must fail while ready=false).
  let second;
  try {
    second = spawnSync(process.execPath, [scriptRel, '--require-ready', '--json-out', tmp], { cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true });
  } catch (error) {
    second = { status: null, error };
  }
  out.requireReadyExitCode = second?.status ?? null;
  try { rmSync(tmp, { force: true }); } catch {}

  if (out.exitCode !== 0) ctx.violation('FINAL_CHECKER_EXIT_NONZERO', `check-final-requirements.mjs exited ${out.exitCode} without --require-ready (configuration_valid=${out.configuration_valid})`, scriptRel);
  if (out.configuration_valid !== true) ctx.violation('FINAL_CHECKER_CONFIGURATION_INVALID', `check-final-requirements.mjs reports configuration_valid=${out.configuration_valid}; it must remain configuration_valid=true`, scriptRel);
  if (out.ready !== false) ctx.violation('FINAL_CHECKER_READY_CLAIMED', `check-final-requirements.mjs reports ready=${out.ready}; v5 must NOT weaken it into ready=true`, scriptRel);
  if (out.requireReadyExitCode === 0) ctx.violation('FINAL_CHECKER_REQUIRE_READY_IGNORED', 'check-final-requirements.mjs --require-ready exited 0 even though ready=false; the ready gate was weakened', scriptRel);
  if (out.invariantErrors !== 0) ctx.violation('FINAL_CHECKER_INVARIANT_ERRORS', `check-final-requirements.mjs reports ${out.invariantErrors} invariant_errors`, scriptRel);
  const rel = out.release || {};
  for (const flag of ['production_dispatch_allowed', 'migration_ready', 'external_publish_allowed', 'paid_action_allowed', 'live_profile_switch_allowed', 'founder_signature_verified']) {
    if (rel[flag] === true) ctx.violation('FINAL_CHECKER_RELEASE_FLAG_OPEN', `check-final-requirements.mjs release.${flag}=true while ready=${out.ready}; external publish / paid action must stay false`, scriptRel);
  }
  out.checked = true;
  out.ok = out.exitCode === 0 && out.configuration_valid === true && out.ready === false && out.requireReadyExitCode !== 0 && out.invariantErrors === 0 && ['production_dispatch_allowed', 'migration_ready', 'external_publish_allowed', 'paid_action_allowed', 'live_profile_switch_allowed', 'founder_signature_verified'].every((f) => rel[f] !== true);
  return out;
}

// ---------------------------------------------------------------------------
// (e) secret scan of tracked / untracked-not-ignored v5 files
// ---------------------------------------------------------------------------

function isV5ScannedPath(p) {
  return p === 'README.md' || p === 'package.json'
    || p.startsWith('docs/v5/')
    || p.startsWith('integrations/dsh-armywan-v5/')
    || p.startsWith('integrations/v5-capabilities/')
    || p.startsWith('roles/mapping.md')
    || p.startsWith('apps/portal/')
    || p.startsWith('apps/steward/')
    || p.startsWith('deliverables/v5/')
    || p.startsWith('evidence/v5/')
    || (p.startsWith('tools/') && /v5/.test(p))
    || (p.startsWith('tests/') && /v5/.test(p));
}

function scanSecrets(ctx) {
  const result = { filesScanned: 0, binarySkipped: 0, tooLargeSkipped: 0, findings: [], source: null, files: [] };
  let candidates = [];
  const tracked = ctx.git(['ls-files', '-z']);
  if (tracked !== null) {
    result.source = 'git tracked + untracked-not-ignored';
    const untracked = ctx.git(['ls-files', '-z', '--others', '--exclude-standard']) || '';
    candidates = [...new Set([...tracked.split('\0'), ...untracked.split('\0')].filter(Boolean))].filter(isV5ScannedPath);
  } else {
    result.source = 'filesystem walk (git unavailable)';
    const roots = ['docs/v5', 'integrations/dsh-armywan-v5', 'integrations/v5-capabilities', 'apps/portal', 'apps/steward', 'deliverables/v5', 'evidence/v5', 'tools', 'tests', 'roles'];
    const set = new Set(['README.md', 'package.json']);
    for (const r of roots) for (const f of ctx.listFiles(r, 3000)) if (isV5ScannedPath(f)) set.add(f);
    candidates = [...set];
  }
  for (const rel of candidates) {
    let st;
    try { st = statSync(ctx.abs(rel)); } catch { continue; }
    if (!st.isFile()) continue;
    const ext = extname(rel).toLowerCase();
    if (BINARY_EXT.has(ext)) { result.binarySkipped += 1; continue; }
    if (st.size > 3_000_000) { result.tooLargeSkipped += 1; continue; }
    // skip binary-looking files without an extension we know
    let buf;
    try { buf = readFileSync(ctx.abs(rel)); } catch { continue; }
    if (buf.subarray(0, 4096).includes(0)) { result.binarySkipped += 1; continue; }
    result.filesScanned += 1;
    result.files.push(rel);
    const findings = scanTextForSecrets(buf.toString('utf8'), rel);
    for (const f of findings) {
      result.findings.push(f);
      // Never include the matched value; only path + pattern + line.
      ctx.violation('SECRET_LEAK', `possible secret in ${f.path}:${f.line} matches pattern "${f.pattern}" (value withheld)`, f.path);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// metrics (§10), conclusion, ledger
// ---------------------------------------------------------------------------

function costOf(order) {
  const c = order.cost || order.cost_estimate || order.costEstimate || null;
  if (!c || typeof c !== 'object') return { known: false, raw: null };
  const status = String(c.status ?? c.actual_status ?? c.state ?? '');
  const unknown = /未确认|unconfirmed|unknown|pending|待确认|估算|estimate/i.test(status)
    || c.actual_usd === null || c.actual === null || c.status === undefined && c.value === undefined;
  let amount = c.actual_usd ?? c.actual ?? c.total_usd ?? c.total ?? c.amount_usd ?? c.value ?? null;
  if (typeof amount === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(amount)) amount = Number(amount);
  return { known: !unknown && (isNum(amount) || typeof amount === 'string' && amount.length > 0) && !/未确认/.test(String(amount)), status: status || null, amount: amount ?? null };
}

function computeMetrics(ctx, orders) {
  const tns = ['T1', 'T2', 'T3'];
  const per = {};
  let withinDraft = 0; let withinDeliver = 0; let knownDraft = 0; let knownDeliver = 0;
  let qaFirstPass = 0; let reworkKnown = 0; let reworkSum = 0; let citationOk = 0; let costKnown = 0;
  for (const tn of tns) {
    const o = orders[tn];
    const d = o?.timing?.draftMin ?? null;
    const t = o?.timing?.totalMin ?? null;
    const rw = o?.reworkCount ?? null;
    const cost = o?.found ? costOf(o._rawOrder || {}) : { known: false };
    const firstPass = rw !== null && rw === 0 && o?.qaOk === true;
    if (d !== null) { knownDraft += 1; if (d <= 30) withinDraft += 1; }
    if (t !== null) { knownDeliver += 1; if (t <= 240) withinDeliver += 1; }
    if (rw !== null) reworkKnown += 1;
    if (rw !== null) { reworkSum += rw; if (firstPass) qaFirstPass += 1; }
    if (o?.citationOk === true) citationOk += 1;
    if (cost.known) costKnown += 1;
    per[tn] = { draftMin: d, totalMin: t, reworkCount: rw, firstPass, citationOk: o?.citationOk === true, costKnown: cost.known, cost };
  }
  const avgRework = reworkKnown === 3 ? Math.round((reworkSum / reworkKnown) * 100) / 100 : null;
  const checks = {
    draftWithin30Min: { ok: knownDraft === 3 && withinDraft === 3, detail: `${withinDraft}/3 known orders ≤30min (known=${knownDraft}/3)` },
    deliverableWithin4h: { ok: knownDeliver === 3 && withinDeliver === 3, detail: `${withinDeliver}/3 known orders ≤240min (known=${knownDeliver}/3)` },
    qaFirstPassAtLeast2of3: { ok: qaFirstPass >= 2, detail: `${qaFirstPass}/3 orders first-pass (reworkCount=0 && QA pass)` },
    avgReworkAtMost1: { ok: avgRework !== null && avgRework <= 1, detail: avgRework === null ? 'rework count incomplete' : `avg rework=${avgRework}` },
    citationCoverage100: { ok: citationOk === 3, detail: `${citationOk}/3 orders citation/claims coverage 100%` },
    costKnownWithinCap: { ok: costKnown === 3, detail: `${costKnown}/3 orders have confirmed actual cost (未确认 counts as not met)` },
  };
  const met = Object.values(checks).every((c) => c.ok);
  return { met, checks, perOrder: per, avgRework, qaFirstPass };
}

export function computeConclusion(ctx, orders, metrics, founderOverall) {
  const tns = ['T1', 'T2', 'T3'];
  const passed = tns.filter((tn) => orders[tn]?.realPass === true);
  const failed = tns.filter((tn) => orders[tn]?.realPass !== true);
  const signed = tns.every((tn) => orders[tn]?.founder?.signed === true);
  const violations = ctx.violations.length;
  const blocking = [];
  for (const tn of failed) {
    const reasons = [];
    const o = orders[tn];
    if (!o?.found) reasons.push('订单证据缺失');
    if (o?.found) {
      if (!o.sourceOk) reasons.push('来源记录');
      if (!o.artifactsOk) reasons.push('交付物/证据');
      if (!o.qaOk) reasons.push(tn === 'T3' ? '独立重算' : tn === 'T2' ? '合规' : '质检');
      if (!o.citationOk) reasons.push('引用覆盖');
      if (!o.provenanceOk) reasons.push(tn === 'T2' ? '真实出图' : '真实来源');
      if (tn === 'T2' && o.dualEntry && !o.dualEntry.ok) reasons.push('双端可见');
    }
    blocking.push(`${tn} 未真实通过（${reasons.join('、') || '原因待查'}）`);
  }
  if (!signed) {
    const st = tns.map((tn) => `${tn}=${orders[tn]?.founder?.status || 'MISSING'}`).join(' / ');
    blocking.push(`创始人签字 PENDING（${st}）`);
  }
  for (const [k, c] of Object.entries(metrics.checks)) if (!c.ok) blocking.push(`§10 指标未达标/不可验证：${k}（${c.detail}）`);
  if (violations > 0) blocking.push(`校验器发现 ${violations} 条真实不变量违规`);
  let verdict;
  if (violations > 0) verdict = '不可干活';
  else if (passed.length === 3 && signed && metrics.met) verdict = '可干活';
  else if (passed.length > 0) verdict = '可试用';
  else verdict = '不可干活';
  return {
    verdict,
    code: verdict === '可干活' ? 'READY' : verdict === '可试用' ? 'TRIAL_ONLY' : 'NOT_READY',
    passedOrders: passed,
    failedOrders: failed,
    founderSigned: signed,
    founderOverall: founderOverall || null,
    metricsMet: metrics.met,
    violations: violations,
    blockers: blocking,
    rule: '可干活 仅当 T1/T2/T3 三单均 realPass、创始人验收已签、§10 指标达标且无违规；只要有任何不变量违规即 不可干活；否则至少一单 realPass 为 可试用，全不过为 不可干活。',
    summary: verdict === '可干活'
      ? '三单全部真实通过，创始人已签，§10 指标达标，无违规 → 可干活'
      : `${verdict}：realPass=${passed.length}/3（${passed.join(',') || '无'}）；创始人签字=${signed ? '已签' : 'PENDING'}；§10 指标=${metrics.met ? '达标' : '未全部达标/不可验证'}；违规=${violations}`,
  };
}

function compareLedger(ctx, root, current) {
  const abs = join(root, LEDGER_REL);
  const res = { present: false, path: LEDGER_REL, previousGeneratedAt: null, previousHead: null, consistent: true, staleUpgrades: [] };
  if (!existsSync(abs)) return res;
  let prev;
  try { prev = JSON.parse(readFileSync(abs, 'utf8')); } catch (error) {
    ctx.violation('LEDGER_UNPARSEABLE', `${LEDGER_REL} is not valid JSON: ${error.message}`, LEDGER_REL);
    res.consistent = false;
    return res;
  }
  res.present = true;
  res.previousGeneratedAt = prev.generatedAt || null;
  res.previousHead = prev.head || null;
  const bad = (code, msg) => { ctx.violation(code, msg, LEDGER_REL); res.consistent = false; };
  if (prev.conclusion?.verdict === '可干活' && current.conclusion.verdict !== '可干活') {
    bad('LEDGER_OVERCLAIMS_CONCLUSION', `previous ledger claimed 可干活 but current evidence supports ${current.conclusion.verdict}; refresh the ledger and do not keep the overclaim`);
  }
  for (const tn of ['T1', 'T2', 'T3']) {
    if (prev.orders?.[tn]?.realPass === true && current.orders?.[tn]?.realPass !== true) {
      bad('LEDGER_OVERCLAIMS_ORDER', `previous ledger claimed ${tn} realPass=true but current evidence says false`);
    } else if (prev.orders?.[tn]?.realPass !== true && current.orders?.[tn]?.realPass === true) {
      res.staleUpgrades.push(`${tn} realPass`);
    }
  }
  for (const row of Array.isArray(prev.capabilityMatrix) ? prev.capabilityMatrix : []) {
    const now = current.capabilityMatrix.find((r) => r.id === row.id);
    if (!now) continue;
    for (const [oldKey, newKey] of [['repoRegistered', 'repoRegistered'], ['dshMounted', 'dshMounted'], ['realInvocation', 'realInvocation']]) {
      if (row[oldKey] === true && now[newKey] !== true) bad('LEDGER_OVERCLAIMS_CAPABILITY', `previous ledger claimed ${row.id}.${oldKey}=true but current evidence says false`);
      if (row[oldKey] !== true && now[newKey] === true) res.staleUpgrades.push(`${row.id}.${oldKey}`);
    }
  }
  if (prev.founderAcceptance?.signed === true && current.founderAcceptance.signed !== true) {
    bad('LEDGER_OVERCLAIMS_FOUNDER', 'previous ledger claimed founder acceptance signed but no valid signature artifact is present now');
  } else if (prev.founderAcceptance?.signed !== true && current.founderAcceptance.signed === true) {
    res.staleUpgrades.push('founderAcceptance.signed');
  }
  if (prev.head && current.head && prev.head !== current.head) {
    ctx.warn('LEDGER_STALE_HEAD', `ledger was generated at ${prev.head}, current HEAD is ${current.head}; refresh with --write`, LEDGER_REL);
  }
  if (res.staleUpgrades.length) {
    ctx.warn('LEDGER_STALE', `ledger is stale (improved since last run: ${res.staleUpgrades.join(', ')}); regenerate with --write`, LEDGER_REL);
  }
  return res;
}

function collectHashes(ctx, orders) {
  const candidates = [
    'docs/v5/requirements-v5.md', 'docs/v5/audit.json', 'docs/v5/audit-report.md',
    'docs/v5/phase0.md', 'docs/v5/phase1.md', 'docs/v5/phase2.md',
    'docs/v5/T1.md', 'docs/v5/T2.md', 'docs/v5/T3.md',
    'integrations/dsh-armywan-v5/presets.js', 'integrations/dsh-armywan-v5/cordis.patch.yml', 'integrations/dsh-armywan-v5/roster.json',
    'roles/mapping.md', 'evidence/v5/phase1/capabilities-status.json',
    'evidence/v5/T1/order.json', 'evidence/v5/T2/order.json', 'evidence/v5/T3/order-record.json',
    'evidence/v5/T3/founder-acceptance.json', 'evidence/v5/T1/founder-acceptance.json', 'evidence/v5/T2/founder-acceptance.json',
    'tools/check-v5-delivery.mjs', 'tools/check-final-requirements.mjs', 'tests/v5-delivery-ledger.test.mjs',
  ];
  const hashes = {};
  for (const f of candidates) {
    if (ctx.exists(f) && ctx.stat(f).file) hashes[f] = ctx.hash(f);
  }
  return hashes;
}

function buildClaims(result) {
  const { audit, phases, capabilityMatrix, orders, conclusion, finalRequirements, secretScan } = result;
  const live = { presetCount: phases.phase0?.liveMount?.presetCount ?? 0, allPresetsMounted: phases.phase0?.liveMount?.allPresetsMounted === true };
  const caps = capabilityMatrix || [];
  return [
    { id: 'audit-counts', claim: '旧预设 35 个、偏差 13 项、org/knowledge 已退役且仓库/本机无副本', status: audit.ok ? 'verified' : 'not-verified', evidence: 'docs/v5/audit.json + docs/v5/audit-report.md' },
    { id: 'phase0-rebuild', claim: '35 个预设已按源重建并生成 mapping/roster，模型绑定符合 §5.2', status: phases.phase0?.ok ? 'verified-in-repo' : 'not-verified', evidence: 'integrations/dsh-armywan-v5 + roles/mapping.md + evidence/v5/phase0' },
    { id: 'phase0-live-mount', claim: `35 个预设已挂载到本机 DSH profile（当前 ${live.presetCount}/35）`, status: live.allPresetsMounted ? 'verified-live' : 'false', evidence: 'local DSH profile (read-only inspection) + evidence/v5/phase0/live-mount.json' },
    { id: 'phase1-capabilities', claim: '能力三闸矩阵：仓库注册 / DSH 已挂载 / 真实调用各自独立取证', status: caps.length === 7 ? 'recorded' : 'missing', evidence: 'evidence/v5/phase1/capabilities-status.json' },
    { id: 'phase2-portal', claim: 'Portal + Steward v5 链路与证据存在', status: phases.phase2?.ok ? 'verified-presence' : 'not-verified', evidence: 'apps/portal + apps/steward + tests/v5-portal.test.mjs + evidence/v5/phase2' },
    { id: 't1', claim: 'T1 真实对话单（15s 产品短片）realPass', status: orders.T1?.realPass ? 'verified' : 'false', evidence: orders.T1?.orderPath || 'evidence/v5/T1/order.json' },
    { id: 't2', claim: 'T2 图文种草单 realPass（Portal 发起、双端可见、真实配图）', status: orders.T2?.realPass ? 'verified' : 'false', evidence: orders.T2?.orderPath || 'evidence/v5/T2/order.json' },
    { id: 't3', claim: 'T3 预算模型单 realPass（可重算、真实来源）', status: orders.T3?.realPass ? 'verified' : 'false', evidence: orders.T3?.orderPath || 'evidence/v5/T3/order-record.json' },
    { id: 'founder-signature', claim: '创始人验收已签（T1 G1/G2、T2、T3）', status: result.founderAcceptance.signed ? 'signed' : 'PENDING', evidence: 'evidence/v5/T*/founder-acceptance.json + order signatures' },
    { id: 'final-flags', claim: '最终需求校验仍 configuration_valid=true、ready=false，发布/付费旗标保持 false', status: finalRequirements.ok ? 'verified' : 'not-verified', evidence: 'tools/check-final-requirements.mjs' },
    { id: 'external-publish', claim: '外部发布：仍为创始人手工（未自动发布、未代发）', status: 'corpus-constraint; external_publish_allowed=false', evidence: 'docs/v5/requirements-v5.md §7/§11 + final checker release flags' },
    { id: 'secret-scan', claim: 'tracked v5 文件无 API key/secret 字面量', status: secretScan.findings.length === 0 ? 'clean' : 'leaks-found', evidence: `scan ${secretScan.filesScanned} files; findings=${secretScan.findings.length}` },
    { id: 'conclusion', claim: `当前结论：${conclusion.verdict}`, status: 'derived', evidence: 'this ledger (generatedAt)' },
  ];
}

function buildLedgerBody(result) {
  return {
    schema: SCHEMA,
    generatedAt: result.generatedAt,
    generator: 'tools/check-v5-delivery.mjs',
    head: result.head,
    baselineHead: result.audit.baselineHead,
    ok: result.violations.length === 0,
    ledgerStatus: { verified: result.violations.length === 0, ready: result.conclusion.verdict === '可干活' },
    audit: result.audit,
    phases: result.phases,
    reconciliation: result.phases.phase0?.reconciliation || null,
    capabilityMatrix: result.capabilityMatrix,
    orders: result.orders,
    founderAcceptance: result.founderAcceptance,
    metrics: result.metrics,
    conclusion: result.conclusion,
    gaps: result.gaps,
    warnings: result.warnings,
    violations: result.violations,
    claims: result.claims,
    secretScan: result.secretScan,
    finalRequirements: result.finalRequirements,
    ledgerConsistency: result.ledgerConsistency,
    hashes: result.hashes,
    evidenceDir: 'evidence/v5/ledger',
    fixedOutputBlockHint: {
      conclusion: '【结论】' + result.conclusion.verdict,
      reconciliation: `对账结果：DSH 与仓库差异 ${result.audit.counts.deviations} 项，已收敛 ${result.phases.phase0?.reconciliation?.closed ?? '?'}（${(result.phases.phase0?.reconciliation?.closedIds || []).join('、')}，按 phase0 §8 状态表 ✅ 计数），本机独有档案 0（org/knowledge 已退役，仓库/本机均无副本）`,
      orders: '三单结果：T1/T2/T3（见 orders 与 docs/v5/final-report.md）',
      unverified: result.gaps.map((g) => g.code),
      falseFlags: 'production_dispatch / migration_ready / external_publish / paid_action / founder_signature_verified = false',
      externalPublish: '外部发布：仍为创始人手工',
    },
  };
}

// ---------------------------------------------------------------------------
// entry point
// ---------------------------------------------------------------------------

export async function checkV5Delivery(options = {}) {
  const root = resolve(options.root || DEFAULT_ROOT);
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const profileDir = options.liveProfileDir || DEFAULT_LIVE_PROFILE;
  const ctx = makeContext(root, now);
  const head = ctx.git(['rev-parse', '--short', 'HEAD'])?.trim() || null;

  const audit = checkAudit(ctx);
  const live = inspectLiveProfile(ctx, profileDir, audit);
  const phase0 = checkPhase0(ctx, audit, live);
  const capabilities = checkCapabilities(ctx, live, audit);
  const phase2 = checkPhase2(ctx);
  const orders = {
    T1: checkOrder(ctx, 'T1'),
    T2: checkOrder(ctx, 'T2'),
    T3: checkOrder(ctx, 'T3'),
  };
  // Retain raw cost info for §10 metrics (not serialized wholesale).
  for (const tn of ['T1', 'T2', 'T3']) {
    if (orders[tn]?.found) {
      // _rawOrder is attached transiently
      const found = findOrder(ctx, tn);
      orders[tn]._rawOrder = found?.order || null;
    }
  }
  const phase3 = checkPhase3(ctx, orders);
  const finalRequirements = checkFinalRequirements(ctx, root);
  const secretScan = scanSecrets(ctx);
  const metrics = computeMetrics(ctx, orders);
  const founderAcceptance = {
    overall: orders.T1.founder.signed && orders.T2.founder.signed && orders.T3.founder.signed ? 'SIGNED' : 'PENDING',
    signed: orders.T1.founder.signed && orders.T2.founder.signed && orders.T3.founder.signed,
    T1: { status: orders.T1.founder.status, signed: orders.T1.founder.signed, gates: orders.T1.founder.claims.map((c) => `${c.name}=${c.status}`), dedicated: orders.T1.founder.dedicated.path },
    T2: { status: orders.T2.founder.status, signed: orders.T2.founder.signed, gates: orders.T2.founder.claims.map((c) => `${c.name}=${c.status}`), dedicated: orders.T2.founder.dedicated.path },
    T3: { status: orders.T3.founder.status, signed: orders.T3.founder.signed, gates: orders.T3.founder.claims.map((c) => `${c.name}=${c.status}`), dedicated: orders.T3.founder.dedicated.path },
    note: '创始人签字严格以 evidence/v5/T*/founder-acceptance.json 的可验证签字凭证为准；PENDING 时不得宣称已验收或可干活。',
  };
  // If no order-level signature state exists at all (e.g. no order artifacts yet), still
  // surface a single top-level gap so the never-signed state is explicit in the ledger.
  if (!founderAcceptance.signed && !ctx.gaps.some((g) => g.code === 'FOUNDER_SIGNATURE_PENDING' || g.code === 'FOUNDER_SIGNATURE_MISSING')) {
    ctx.gap('FOUNDER_SIGNATURE_PENDING', '创始人签字 PENDING：T1/T2/T3 均未发现可验证的创始人签字凭证，整体保持未签', 'evidence/v5/T1..T3/founder-acceptance.json');
  }
  let conclusion = computeConclusion(ctx, orders, metrics, founderAcceptance.overall);
  const pendingSort = (arr) => [...arr].sort((a, b) => a.code.localeCompare(b.code));
  const current = {
    generatedAt: now.toISOString(),
    head,
    conclusion,
  };
  const ledgerConsistency = compareLedger(ctx, root, {
    conclusion,
    orders,
    capabilityMatrix: capabilities.matrix,
    founderAcceptance,
  });
  // ledger overclaims may add violations; recompute the verdict so it can never stay 可干活 with violations.
  const finalConclusion = computeConclusion(ctx, orders, metrics, founderAcceptance.overall);
  const base = {
    schema: SCHEMA, generatedAt: now.toISOString(), head, baselineHead: audit.baselineHead,
    audit, phases: { phase0, phase1: capabilities, phase2, phase3 }, capabilityMatrix: capabilities.matrix,
    orders, founderAcceptance, metrics, conclusion: finalConclusion,
    gaps: pendingSort(ctx.gaps), warnings: [...ctx.warnings].sort((a, b) => a.code.localeCompare(b.code)), violations: [...ctx.violations].sort((a, b) => a.code.localeCompare(b.code)),
    secretScan, finalRequirements, ledgerConsistency,
  };
  base.claims = buildClaims(base);
  base.hashes = collectHashes(ctx, orders);
  // strip transient raw order from output
  for (const tn of ['T1', 'T2', 'T3']) { if (base.orders[tn] && '_rawOrder' in base.orders[tn]) delete base.orders[tn]._rawOrder; }
  const ledger = buildLedgerBody({ ...base, generatedAt: now.toISOString(), head });
  return { ...base, ledger };
}

function formatHuman(result) {
  const lines = [];
  const c = result.conclusion;
  lines.push('ArmyWan-OS v5 delivery ledger check');
  lines.push(`generatedAt: ${result.generatedAt}   head: ${result.head || '(unknown)'}   baseline(audit): ${result.audit?.baselineHead || '(unknown)'}`);
  lines.push(`RESULT: ${c.verdict} — ${c.summary}`);
  lines.push(`LEDGER: ${result.violations.length === 0 ? 'VERIFIED (truthful; not-ready allowed)' : 'FAILED (invariant violations)'}   violations=${result.violations.length} gaps=${result.gaps.length} warnings=${result.warnings.length}`);
  lines.push('');
  lines.push('AUDIT');
  lines.push(`  presets=${result.audit.counts.presets} deviations=${result.audit.counts.deviations} reportPresetRows=${result.audit.report.presetRows} reportDeviationRows=${result.audit.report.deviationRows}`);
  lines.push(`  org/knowledge: ${result.audit.orgKnowledge.verdict || '?'} repoCopy=${result.audit.orgKnowledge.repoCopy} localCopy=${result.audit.orgKnowledge.localCopy} treeCopy=${result.audit.orgKnowledge.treeCopyFound}`);
  lines.push(`  evidence: ${result.audit.evidence.present}/${result.audit.evidence.total} present   internal audit checks: ${result.audit.checks.filter((x) => x.ok).length}/${result.audit.checks.length} ok`);
  if (result.phases.phase0?.reconciliation) {
    const r = result.phases.phase0.reconciliation;
    lines.push(`  reconciliation: ${r.total} deviations; closed=${r.closed} [${r.closedIds.join(',')}]; partial=${r.partial} [${r.partialIds.join(',')}]; open=${r.open} [${r.openIds.join(',')}]; unchanged=${r.unchanged} [${r.unchangedIds.join(',')}]; local-only archives=${r.localOnlyArchives}`);
  }
  lines.push('');
  lines.push('PHASES');
  for (const [name, ph] of Object.entries(result.phases)) {
    const ok = ph.ok === true; const complete = ph.complete === true;
    lines.push(`  ${name}: ok=${ok} complete=${complete}`);
  }
  if (result.phases.phase0?.liveMount) lines.push(`  phase0 live mount: ${result.phases.phase0.liveMount.presetCount}/35 presets mounted in live DSH profile`);
  if (result.phases.phase0?.runtimeSmoke) {
    const rs = result.phases.phase0.runtimeSmoke;
    lines.push(`  phase0 runtime smoke: ${rs.passed}/${rs.attempted} PASS, evidenceValid=${rs.valid}`);
  }
  if (result.phases.phase0?.liveMount) lines.push(`  phase0 desktop DSH restart: ${result.phases.phase0.liveMount.desktopRestarted === true ? 'observed' : 'NOT observed'}`);
  lines.push('');
  lines.push('CAPABILITY THREE-GATE MATRIX  (repo | dsh mounted | real invocation)');
  for (const row of result.capabilityMatrix) {
    const mark = (v) => (v ? 'true ' : 'false');
    lines.push(`  ${row.id.padEnd(19)} repo=${mark(row.repoRegistered)} dsh=${mark(row.dshMounted)} real=${mark(row.realInvocation)}  kind=${row.invocationKind || '-'}  ${row.threeGates ? 'OK' : 'GAP: ' + row.gaps.join('; ')}`);
  }
  lines.push(`  capability three-gate complete: ${result.capabilityMatrix.filter((r) => r.threeGates).length}/7`);
  lines.push('');
  lines.push('ORDERS');
  for (const tn of ['T1', 'T2', 'T3']) {
    const o = result.orders[tn];
    if (!o?.found) { lines.push(`  ${tn}: MISSING order evidence`); continue; }
    const tm = o.timing || {};
    const cs = o.cost || {};
    lines.push(`  ${tn}: realPass=${o.realPass} status=${o.status} qa=${o.qaOk} artifacts=${o.artifactsOk} citation=${o.citationOk} provenance=${o.provenanceOk} rework=${o.reworkCount ?? '?'} draftMin=${tm.draftMin ?? '?'} totalMin=${tm.totalMin ?? '?'}`);
    lines.push(`      founder=${o.founder?.status || '?'} signed=${Boolean(o.founder?.signed)}  order=${o.orderPath}`);
    if (o.blockers?.length) lines.push(`      blockers: ${o.blockers.join(', ')}`);
  }
  lines.push(`  founder acceptance overall: ${result.founderAcceptance.overall}  (T1=${result.founderAcceptance.T1.status}, T2=${result.founderAcceptance.T2.status}, T3=${result.founderAcceptance.T3.status})`);
  lines.push(`  §10 metrics met=${result.metrics.met}: ${Object.entries(result.metrics.checks).map(([k, v]) => `${k}=${v.ok}`).join(' ')}`);
  lines.push('');
  lines.push('FINAL REQUIREMENTS GUARD');
  const fr = result.finalRequirements;
  if (fr.available) lines.push(`  configuration_valid=${fr.configuration_valid} ready=${fr.ready} verdict=${fr.verdict} exit=${fr.exitCode} --require-ready exit=${fr.requireReadyExitCode} invariantErrors=${fr.invariantErrors}`);
  else lines.push('  unavailable');
  lines.push('');
  lines.push(`SECRET SCAN: files=${result.secretScan.filesScanned} findings=${result.secretScan.findings.length} source=${result.secretScan.source}`);
  lines.push('');
  lines.push(`VIOLATIONS (${result.violations.length})`);
  for (const v of result.violations) lines.push(`  ! ${v.code}: ${v.message}${v.path ? `  [${v.path}]` : ''}`);
  lines.push('');
  lines.push(`GAPS (${result.gaps.length}) — truthful unmet items; do not read them as passes`);
  for (const g of result.gaps) lines.push(`  - ${g.code}: ${g.message}`);
  if (result.warnings.length) {
    lines.push('');
    lines.push(`WARNINGS (${result.warnings.length})`);
    for (const w of result.warnings) lines.push(`  ~ ${w.code}: ${w.message}`);
  }
  lines.push('');
  lines.push('CONCLUSION');
  lines.push(`  ${c.verdict}  (${c.code})`);
  for (const b of c.blockers) lines.push(`   · ${b}`);
  lines.push(`  fixed §11 headline: 【结论】${c.verdict}`);
  lines.push(`  ledger file: docs/v5/delivery-ledger.json (regenerate with --write); 外部发布：仍为创始人手工`);
  return lines.join('\n');
}

function parseArgs(argv) {
  const opts = { json: false, write: false, out: null, root: null, liveProfile: null, now: null, help: false, requireReady: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '--write') opts.write = true;
    else if (a === '--require-ready') opts.requireReady = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--root') opts.root = argv[++i];
    else if (a === '--live-profile') opts.liveProfile = argv[++i];
    else if (a === '--now') opts.now = argv[++i];
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

function writeLedgerFiles(root, ledger, extra) {
  const docsPath = join(root, 'docs', 'v5', 'delivery-ledger.json');
  mkdirSync(dirname(docsPath), { recursive: true });
  const json = `${JSON.stringify(ledger, null, 2)}\n`;
  writeFileSync(docsPath, json, 'utf8');
  const evDir = join(root, 'evidence', 'v5', 'ledger');
  mkdirSync(evDir, { recursive: true });
  writeFileSync(join(evDir, 'check-run.json'), json, 'utf8');
  writeFileSync(join(evDir, 'README.md'), [
    '# evidence/v5/ledger',
    '',
    `Generated by \`node tools/check-v5-delivery.mjs --write\` at ${ledger.generatedAt}.`,
    '',
    '- `check-run.json` is a byte-identical copy of `docs/v5/delivery-ledger.json` from the same run.',
    '- The ledger is derived only from files on disk plus a read-only inspection of the local DSH profile; it is not hand-written.',
    '- It records gaps (unmet, truthful) separately from violations (contradictions/forgeries/leaks). A clean exit code means "no invariant violation", NOT "ready".',
    '- Regenerate after any new evidence lands: `node tools/check-v5-delivery.mjs --write`.',
    '- `--now <ISO>` allows deterministic generation in tests; the default uses the real clock.',
    '',
    `Conclusion at generation: ${ledger.conclusion.verdict} (${ledger.conclusion.summary})`,
    '',
  ].join('\n'), 'utf8');
  if (extra?.out) {
    mkdirSync(dirname(resolve(extra.out)), { recursive: true });
    writeFileSync(resolve(extra.out), json, 'utf8');
  }
  return docsPath;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(String(error.message || error));
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    console.log('Usage: node tools/check-v5-delivery.mjs [--json] [--write] [--out <file>] [--require-ready] [--root <dir>] [--live-profile <dir>] [--now <ISO>]');
    console.log('Exit 0 = no invariant violation (may be truthfully not ready); exit 1 = invariant violation; exit 2 = bad usage; exit 3 = --require-ready requested but conclusion is not 可干活.');
    return;
  }
  try {
    const result = await checkV5Delivery({
      root: opts.root || DEFAULT_ROOT,
      liveProfileDir: opts.liveProfile || DEFAULT_LIVE_PROFILE,
      now: opts.now || new Date(),
    });
    if (opts.write) {
      const root = resolve(opts.root || DEFAULT_ROOT);
      const p = writeLedgerFiles(root, result.ledger, { out: opts.out });
      if (!opts.json) console.log(`\nwrote ${relPosix(process.cwd(), p)} (+ evidence/v5/ledger/check-run.json)`);
    } else if (opts.out) {
      mkdirSync(dirname(resolve(opts.out)), { recursive: true });
      writeFileSync(resolve(opts.out), `${JSON.stringify(result.ledger, null, 2)}\n`, 'utf8');
    }
    if (opts.json) process.stdout.write(`${JSON.stringify(result.ledger, null, 2)}\n`);
    else console.log(formatHuman(result));
    if (result.violations.length > 0) process.exitCode = 1;
    else if (opts.requireReady && result.ledger.conclusion.verdict !== '可干活') process.exitCode = 3;
    else process.exitCode = 0;
  } catch (error) {
    console.error(`check-v5-delivery failed: ${error?.stack || error}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
