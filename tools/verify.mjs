#!/usr/bin/env node
import { existsSync, readFileSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import Ajv2020 from 'ajv/dist/2020.js';
import { ROOT, parseYamlFile, lockMatches } from './generate-registries.mjs';
import { sha256Hex } from '../core/canonical.mjs';
import { evaluateFinalRequirements } from '../integrations/stage-control/control-plane.mjs';
import { evaluateMergeBaseline } from '../packages/recovery/merge-baseline.mjs';
import { runLegacyMergeGate, loadLegacyRegistry, validateLegacyRegistry } from '../packages/recovery/legacy-paths.mjs';
import { PolicyEngine, loadPolicy } from '../packages/policy-engine/index.mjs';
import { CapabilityRegistry } from '../packages/capability/index.mjs';
import { ModelRouter } from '../packages/model-router/index.mjs';
import { KnowledgeRegistry } from '../packages/knowledge/index.mjs';

const checks = [];
const scan = (id, fn) => { try { const detail = fn(); checks.push({ id, status: 'PASS', ...(detail ?? {}) }); } catch (e) { checks.push({ id, status: 'FAIL', error: e.message }); } };
const need = (cond, msg) => { if (!cond) throw new Error(msg); };
const rels = (dir) => readdirSync(resolve(ROOT, dir), { withFileTypes: true }).filter((d) => d.isFile()).map((d) => `${dir}/${d.name}`);
const SOURCE = `${'@deepseek'}${'-ai/dsh'}`;
const forbidden = [
  ['personal-profile-path', new RegExp('C:[\\\\/]Users[\\\\/](?!<)[A-Za-z0-9._-]+', 'i')],
  ['old-root-path', new RegExp('E:[\\\\/]' + '\\u6570\\u5b57\\u519b\\u56e2')],
  ['github-classic-token', new RegExp('gh' + 'p_[A-Za-z0-9]{20,}')],
  ['github-fine-token', new RegExp('github_' + 'pat_[A-Za-z0-9_]{20,}')],
  ['private-key-block', new RegExp('-----BEGIN ' + '(?:[A-Z ]+ )?PRIVATE KEY-----')],
];

scan('required-layout', () => {
  for (const p of ['README.md','GOVERNANCE.md','OPERATIONS.md','SECURITY.md','CONTRIBUTING.md','CHANGELOG.md','LICENSE','core/ledger.mjs','core/approvals.mjs','tools/verify.mjs','governance/registries/rule-registry.yaml','governance/registries/approval-matrix.yaml','governance/lifecycle/lifecycle.yaml']) need(existsSync(resolve(ROOT, p)), `missing ${p}`);
  return { files: 'present' };
});
scan('merge-baseline-current', () => {
  const baseline = evaluateMergeBaseline({ root: ROOT });
  need(baseline.ok, `${baseline.code}: ${baseline.message}`);
  return baseline;
});
let counted = {};
scan('registry-lock-reproducible', () => {
  const m = lockMatches(ROOT);
  need(m.ok, m.reason || 'registry.lock.json drifted from its declared YAML sources');
  const rules = parseYamlFile('governance/registries/rule-registry.yaml').rules;
  const ids = new Set(rules.map((r) => r.id));
  need(ids.size >= 12, 'fewer than 12 unique rule ids');
  const matrix = parseYamlFile('governance/registries/approval-matrix.yaml');
  for (const a of ['production.dispatch','external.publish','paid.call','cloud.upload','business.lock_direction','business.baseline']) need(JSON.stringify(matrix.actions[a]?.approvers) === JSON.stringify(['founder']), `${a} must require founder`);
  for (const a of ['review.pxf','review.dc12']) need(!matrix.actions[a].approvers.includes('founder'), `${a} must not be a founder commercial approval`);
  const lifecycle = parseYamlFile('governance/lifecycle/lifecycle.yaml');
  need(['exploring','converging','founder_locked','baseline_ready','closed'].every((s) => lifecycle.states.includes(s)), 'lifecycle is missing a required phase');
  counted = m.current.counts;
  return { counts: counted };
});
scan('schema-catalogue-13', () => {
  const files = rels('governance/schemas').filter((x) => x.endsWith('.schema.json'));
  need(files.length >= 13, `expected >=13 schemas, got ${files.length}`);
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  for (const f of files) ajv.compile(JSON.parse(readFileSync(resolve(ROOT, f), 'utf8')));
  const names = new Set(files.map((x) => x.split('/').at(-1).replace('.schema.json','')));
  for (const n of ['case','planning','member','approval','acceptance','artifact','change','audit-event','upgrade','recovery','account-reference','mcp-connector','skill-manifest']) need(names.has(n), `missing schema ${n}`);
  return { schemas: files.length };
});
scan('declarative-runtime-registries', () => {
  const runtimeDir = resolve(ROOT, 'schemas');
  const runtimeSchemas = readdirSync(runtimeDir).filter((x) => x.endsWith('.schema.json'));
  const policy = loadPolicy(ROOT);
  const capabilities = CapabilityRegistry.fromRoot(ROOT);
  const router = ModelRouter.fromRoot(ROOT, new PolicyEngine(policy));
  const knowledge = KnowledgeRegistry.fromRoot(ROOT);
  const legacy = loadLegacyRegistry(ROOT);
  const legacyCheck = validateLegacyRegistry(ROOT);
  need(runtimeSchemas.length === 7, `expected 7 runtime schemas, got ${runtimeSchemas.length}`);
  need(policy.pools.pools.length >= 7 && capabilities.list().length > 0 && router.list().length > 0 && knowledge.list().length >= 2 && legacyCheck.entries > 0, 'runtime registry loaded empty');
  return {
    runtime_schemas: runtimeSchemas.length,
    worker_pools: policy.pools.pools.length,
    capabilities: capabilities.list().length,
    adapters: router.list().length,
    knowledge_sources: knowledge.list().length,
    legacy_paths: legacy.registry.entries.length,
  };
});
scan('fail-closed-compatibility', () => {
  const dsh = parseYamlFile('compatibility/dsh.yaml');
  need(dsh.rollout.dispatch_allowed === false, 'dispatch must remain blocked while target compatibility is unproven');
  need(dsh.adapters.some((a) => a.status.startsWith('BLOCKED')), 'the absent 0.4.0 target must be explicitly BLOCKED');
  return { rollout: dsh.rollout.dispatch_allowed, reason: dsh.rollout.reason };
});
scan('privacy-and-secret-hygiene', () => {
  const out = execFileSync('git', ['ls-files','-z','--cached','--others','--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  const files = out.split('\0').filter(Boolean);
  let scanned = 0;
  for (const f of files) {
    const p = resolve(ROOT, f); if (!existsSync(p)) continue;
    const st = statSync(p); need(st.isFile(), `non-file appears in candidate source set: ${f}`);
    // evidence/v3 and evidence/v5 are the disclosed, privacy-scanned proof bundles.
    // Everything else under evidence/ stays ignored; both bundles are still scanned below.
    const normalized = f.replaceAll('\\','/');
    const isDisclosedEvidence = normalized.startsWith('evidence/v3/') || normalized.startsWith('evidence/v5/');
    need(isDisclosedEvidence || !/^(backups|upgrade-reports|evidence|node_modules|var|app\/profile-staging)\//.test(normalized), `ignored material would enter source set: ${f}`);
    need(!/(^|\/)(\.env|node_modules|\.worktrees|id_rsa|id_ed25519)(\/|$)/.test(f), `forbidden path: ${f}`);
    const text = readFileSync(p, 'utf8'); scanned++;
    for (const [id, re] of forbidden) need(!re.test(text), `${id} found in ${f}`);
  }
  return { scanned };
});
scan('large-binary-git-gate', () => {
  const out = execFileSync('git', ['ls-files','-z','--cached','--others','--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  const files = out.split('\0').filter(Boolean);
  const big = [];
  for (const f of files) { const st = statSync(resolve(ROOT, f)); if (st.size > 5 * 1024 * 1024) big.push({ file: f, bytes: st.size }); }
  need(big.length === 0, `unmanaged large files in source set: ${JSON.stringify(big)}`);
  return { scanned: files.length, threshold_bytes: 5 * 1024 * 1024 };
});
scan('codebase-memory-index-not-in-git', () => {
  const ignoreLines = readFileSync(resolve(ROOT, '.gitignore'), 'utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  need(ignoreLines.includes('.codebase-memory/'), '.gitignore must ignore .codebase-memory/');
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean).map((f) => f.replaceAll('\\', '/'));
  const trackedIndexes = tracked.filter((f) => f.split('/').includes('.codebase-memory'));
  need(trackedIndexes.length === 0, `graph index files must not be tracked: ${trackedIndexes.join(', ')}`);
  const candidates = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean).map((f) => f.replaceAll('\\', '/'));
  const leakedIndexes = candidates.filter((f) => f.split('/').includes('.codebase-memory'));
  need(leakedIndexes.length === 0, `graph index files would enter the source set: ${leakedIndexes.join(', ')}`);
  const registry = parseYamlFile('integrations/codebase-memory/registry.yaml');
  need(registry.mcp.tool_count === 17 && registry.mcp.tools.length === 17, 'codebase-memory registry must declare all 17 tools');
  need(registry.index.persistence_in_repo === false && registry.index.gitignored === true, 'codebase-memory index must remain local and gitignored');
  return { tracked_index_files: trackedIndexes.length, index_candidates: leakedIndexes.length, tools: registry.mcp.tools.length };
});
scan('legacy-path-map-and-residue', () => {
  const gate = runLegacyMergeGate({ root: ROOT });
  return { registry: gate.registry, residue: { candidates: gate.residue.candidates, source_files_scanned: gate.residue.source_files_scanned, violations: gate.residue.violations.length } };
});
scan('core-unit-and-negative-tests', () => {
  const run = spawnSync(process.execPath, ['--test', ...rels('tests').filter((x) => x.endsWith('.test.mjs')).map((x) => resolve(ROOT, x))], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  const stdout = run.stdout ?? ''; const stderr = run.stderr ?? '';
  let passed = 0, failed = 0;
  for (const m of stdout.matchAll(/pass (\d+)/g)) passed += Number(m[1]);
  for (const m of stdout.matchAll(/fail (\d+)/g)) failed += Number(m[1]);
  need(run.status === 0 && failed === 0 && passed >= 23, `unit tests failed (exit ${run.status}, pass ${passed}, fail ${failed}) ${stderr.slice(-400)}`);
  return { exit_code: run.status, tests_passed: passed, tests_failed: failed };
});
scan('final-requirements-control-plane', () => {
  const report = evaluateFinalRequirements();
  need(report.configuration_valid, `final requirements contract invalid: ${report.invariant_errors.join('; ')}`);
  for (const key of ['production_dispatch_allowed', 'migration_ready', 'external_publish_allowed', 'paid_action_allowed', 'live_profile_switch_allowed']) {
    need(report.release[key] === false, `release flag ${key} must remain false in staging verification`);
  }
  need(report.evidence_performed_by_this_check.length === 0, 'pure requirements check must not claim to perform evidence');
  return { verdict: report.verdict, ready: report.ready, unresolved_blockers: report.blockers.length, counts: report.counts };
});
scan('v3-dual-quality-gates', () => {
  const policy = parseYamlFile('policies/qa-policy.yaml');
  need(policy?.schema === 'armywan.qa-policy.v1', 'missing v3 QA policy');
  need(policy.pre_compose?.min_shots >= 3, 'pre-compose gate must require >=3 shots');
  need(policy.post_render?.frames?.sample_count >= 5, 'post-render gate must extract >=5 frames');
  need(policy.post_render.frames.max_black_frames === 0, 'black frames must be a hard failure');
  need(policy.post_render.frames.max_corrupt_frames === 0, 'corrupt frames must be a hard failure');
  for (const p of ['packages/qa/pre-compose.mjs', 'packages/qa/post-render.mjs', 'packages/qa/pipeline.mjs', 'tools/qa-drill.mjs', 'evidence/v3/rq-304/qa-drill.json']) {
    need(existsSync(resolve(ROOT, p)), `missing dual-gate artifact ${p}`);
  }
  const drill = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-304/qa-drill.json'), 'utf8'));
  need(drill.verdict === 'PASS', 'QA drill verdict must be PASS');
  const scenarios = new Map((drill.scenarios || []).map((s) => [s.id, s]));
  for (const id of ['pass', 'fail-black', 'fail-silent', 'fail-pre-compose']) {
    const s = scenarios.get(id);
    need(Boolean(s), `QA drill missing scenario ${id}`);
    need(s.observed_conclusion === s.expected_conclusion, `QA scenario ${id} did not match expected verdict`);
    need(s.report_path && existsSync(resolve(ROOT, 'evidence/v3/rq-304', s.report_path)), `QA scenario ${id} report missing`);
  }
  need(scenarios.get('pass').observed_conclusion === 'PASS', 'good clip must PASS');
  need(scenarios.get('fail-black').observed_conclusion === 'FAIL', 'black clip must FAIL');
  need(scenarios.get('fail-silent').observed_conclusion === 'FAIL', 'silent clip must FAIL');
  need(scenarios.get('fail-black').return_ticket_id && scenarios.get('fail-black').target_stage, 'FAIL must issue a return ticket to a named stage');
  return { verdict: drill.verdict, scenarios: scenarios.size, frames: policy.post_render.frames.sample_count, bad_clips: 'FAIL with return ticket' };
});
scan('v3-refine-channel', () => {
  for (const p of ['policies/refine-policy.yaml', 'packages/refine/index.mjs', 'tools/refine-drill.mjs', 'evidence/v3/rq-308/refine-drill.json', 'evidence/v3/rq-308/jianying/export.json', 'evidence/v3/rq-308/founder-verification.json', 'evidence/v3/rq-308/openfilm/gate-baseline.json', 'evidence/v3/rq-308/openfilm/registry.json', 'evidence/v3/rq-308/variants/variants.json']) {
    need(existsSync(resolve(ROOT, p)), `missing refine artifact ${p}`);
  }
  const drill = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-308/refine-drill.json'), 'utf8'));
  need(drill.verdict === 'PASS' && (drill.assertions || []).length >= 43, 'refine drill did not pass 43 assertions');
  const exp = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-308/jianying/export.json'), 'utf8'));
  need(exp.verification?.status === 'UNVERIFIED' && exp.verification.real_device_verified === false, 'JianYing export must remain UNVERIFIED before founder real-device test');
  need(exp.summary?.scene_section_count >= 3 && exp.summary.has_native_subtitle_track === true, 'JianYing export must contain scene sections and a native subtitle track');
  const audioIds = exp.summary.audio_track_ids || [];
  need(audioIds.includes('audio-voice') && audioIds.includes('audio-sfx') && audioIds.includes('audio-bgm') && exp.summary.separate_sfx_bgm === true, 'JianYing export must have independent voice/sfx/bgm audio tracks');
  const founder = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-308/founder-verification.json'), 'utf8'));
  need(founder.status === 'UNVERIFIED' && founder.real_device_verified === false && (founder.records || []).length === 0, 'founder leadger must stay empty/UNVERIFIED until real-device verification');
  const gate = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-308/openfilm/gate-baseline.json'), 'utf8'));
  const registry = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-308/openfilm/registry.json'), 'utf8'));
  const pin = (registry.registry || [])[0] || {};
  need(gate.status === 'GATED_OFF' && gate.pinned === true && gate.server_launched === false && gate.network_calls === 0, 'OpenFilm must be pinned, GATED_OFF and never launched/networked');
  need(gate.commit === pin.commit && /^[a-f0-9]{40}$/.test(gate.commit || ''), 'OpenFilm registry pin is missing or inconsistent');
  const variants = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-308/variants/variants.json'), 'utf8')).variants || [];
  const byId = new Map(variants.map((v) => [v.variant_id, v]));
  const good = byId.get('AW-DEMO-REF-001-V2');
  const badBlack = byId.get('AW-DEMO-REF-001-V3');
  const badPre = byId.get('AW-DEMO-REF-001-V4');
  need(good?.archived === true && good?.qa_conclusion === 'PASS', 'human-edited good variant must pass dual gate and be archived');
  need(badBlack?.archived === false && badBlack?.qa_conclusion === 'FAIL' && badBlack?.return_ticket_id, 'returned black variant must FAIL with ticket and not be archived');
  need(badPre?.archived === false && badPre?.qa_conclusion === 'FAIL' && badPre?.return_ticket_id, 'returned pre-compose-invalid variant must FAIL with ticket and not be archived');
  return { refine_drill_assertions: drill.assertions.length, jianying: exp.verification.status, openfilm: gate.status, archived: variants.filter((v) => v.archived).length, returned: variants.filter((v) => !v.archived).length };
});
scan('v3-design-token-system', () => {
  for (const p of ['DESIGN.md', 'tools/design-tokens.mjs', 'tools/design-lint.mjs', 'tests/design.test.mjs', 'tests/portal-v3.test.mjs', 'portal/tokens.css', 'packages/design/cover-subtitle.css']) {
    need(existsSync(resolve(ROOT, p)), `missing design artifact ${p}`);
  }
  const tokenRun = spawnSync(process.execPath, ['tools/design-tokens.mjs', '--check', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  need(tokenRun.status === 0, `DESIGN.md -> portal/tokens.css drift: ${(tokenRun.stderr || tokenRun.stdout || '').slice(-300)}`);
  const tokens = JSON.parse(tokenRun.stdout);
  need(tokens.ok === true && tokens.drift === false && tokens.colorCount >= 20 && tokens.typographyCount >= 8 && tokens.spacingCount >= 8 && tokens.roundedCount >= 6 && tokens.componentCount >= 20 && tokens.sectionCount === 8, 'design token export must be generated from DESIGN.md with color/typography/spacing/rounding tokens and 8 prose chapters');
  const lintRun = spawnSync(process.execPath, ['tools/design-lint.mjs', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  need(lintRun.status === 0, `DESIGN.md lint failed: ${(lintRun.stderr || lintRun.stdout || '').slice(-300)}`);
  const lint = JSON.parse(lintRun.stdout);
  need(lint.ok === true && lint.errorCount === 0 && lint.warningCount === 0 && lint.rulesImplemented === 11, 'design.md lint must pass with all 11 upstream rules');
  const literalColor = /(?:#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(|color\()/;
  for (const p of ['portal/portal.css', 'portal/dsh.css', 'portal/deliverables.css', 'packages/design/cover-subtitle.css']) {
    const css = readFileSync(resolve(ROOT, p), 'utf8');
    need(!literalColor.test(css), `hard-coded color literal found in tokenized stylesheet ${p}`);
    need((css.match(/var\(--/g) || []).length >= 10, `${p} must consume design tokens through CSS variables`);
  }
  const tokensCss = readFileSync(resolve(ROOT, 'portal/tokens.css'), 'utf8');
  need((tokensCss.match(/--[a-z0-9-]+\s*:/gi) || []).length >= 40, 'portal/tokens.css is missing generated CSS variables');
  for (const d of ['evidence/v3/rq-309', 'evidence/v3/rq-311']) {
    need(existsSync(resolve(ROOT, d)) && readdirSync(resolve(ROOT, d)).length > 0, `missing design/portal evidence directory ${d}`);
  }
  return { colors: tokens.colorCount, chapters: tokens.sectionCount, lint_rules: lint.rulesImplemented, hardcoded_colors: 0 };
});
scan('v3-compliance-preflight', () => {
  for (const p of ['policies/compliance-rules.yaml', 'packages/compliance/index.mjs', 'skills/armywan-content-preflight/COMPLIANCE-v3.md', 'tools/compliance-drill.mjs', 'tests/compliance.test.mjs', 'evidence/v3/rq-307/drill-result.json', 'evidence/v3/rq-307/source-audit.json']) {
    need(existsSync(resolve(ROOT, p)), `missing compliance artifact ${p}`);
  }
  const drill = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-307/drill-result.json'), 'utf8'));
  need(drill.all_passed === true && drill.source_audit_ok === true && drill.summary?.checks_total === drill.summary?.checks_passed && drill.summary.checks_passed >= 150, 'compliance drill must pass the closed loop and full source-audited assertions');
  need(drill.summary.total_cases >= 8, 'compliance drill must cover at least 8 cases');
  const rules = parseYamlFile('policies/compliance-rules.yaml');
  need((rules.rules || []).length >= 10, 'compliance rule library must be populated');
  const skillMd = readFileSync(resolve(ROOT, 'skills/armywan-content-preflight/SKILL.md'), 'utf8');
  need(sha256Hex(skillMd).startsWith('03a65f641f02b7bf'), 'frozen v1 content-preflight SKILL.md must remain byte-identical to its recorded hash');
  return { cases: drill.summary.total_cases, checks: drill.summary.checks_passed, rules: rules.rules.length };
});
scan('v3-creator-skill-screening', () => {
  for (const p of ['docs/v3/skill-screening.json', 'docs/v3/skill-screening.md', 'docs/v3/rq-312.md', 'tools/creator-skills-drill.mjs', 'tests/creator-skills.test.mjs', 'evidence/v3/rq-312/drill-result.json']) {
    need(existsSync(resolve(ROOT, p)), `missing creator-skill artifact ${p}`);
  }
  const screen = JSON.parse(readFileSync(resolve(ROOT, 'docs/v3/skill-screening.json'), 'utf8'));
  const s = screen.summary || {};
  need(s.trialled_count === 5 && s.selected_count === 5 && s.rejected_count >= 1 && s.all_effective === true, 'skill screening must record 5 trialled/selected skills and rejected candidates');
  need(s.total_rework_before > s.total_rework_after && s.total_rework_after === 0, 'same-topic rework counts must improve to zero after rework');
  const drill = JSON.parse(readFileSync(resolve(ROOT, 'evidence/v3/rq-312/drill-result.json'), 'utf8'));
  need(drill.summary?.all_effective === true && drill.summary.selected_count === 5 && drill.summary.total_rework_after === 0, 'creator-skills drill must prove all selected skills effective');
  const sources = readdirSync(resolve(ROOT, 'skills/creator-selected'), { recursive: true }).filter((x) => String(x).endsWith('SOURCE.json'));
  need(sources.length >= 5, 'each selected creator skill must carry a SOURCE.json provenance file');
  return { selected: s.selected_count, rejected: s.rejected_count, rework: `${s.total_rework_before}->${s.total_rework_after}`, sources: sources.length };
});
scan('v3-delivery-ledger', () => {
  const run = spawnSync(process.execPath, ['tools/check-v3-delivery.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  need(run.status === 0, `v3 delivery ledger check failed: ${(run.stderr || run.stdout || '').trim().slice(-700)}`);
  const summary = (run.stdout || '').trim().split(/\r?\n/)[0] || '';
  return { summary };
});
const report = { schema: 'armywan.verify.v1', started_at: new Date().toISOString(), finished_at: null, environment: { node: process.version, platform: process.platform, repo: ROOT }, result: checks.every((c) => c.status === 'PASS') ? 'PASS' : 'FAIL', summary: { passed: checks.filter((c) => c.status === 'PASS').length, failed: checks.filter((c) => c.status === 'FAIL').length }, checks };
report.finished_at = new Date().toISOString();
const jsonAt = process.argv.indexOf('--json-out');
if (jsonAt >= 0) writeFileSync(resolve(ROOT, process.argv[jsonAt + 1]), JSON.stringify(report, null, 2) + '\n', 'utf8');
for (const c of checks) console.log(`${c.status === 'PASS' ? 'PASS' : 'FAIL'} ${c.id} ${c.error ?? ''}`);
console.log(`ArmyWan verify: ${report.result} (${report.summary.passed} passed, ${report.summary.failed} failed)`);
process.exitCode = report.result === 'PASS' ? 0 : 1;
