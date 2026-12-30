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
    need(!/^(backups|upgrade-reports|evidence|node_modules|var|app\/profile-staging)\//.test(f.replaceAll('\\','/')), `ignored material would enter source set: ${f}`);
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
const report = { schema: 'armywan.verify.v1', started_at: new Date().toISOString(), finished_at: null, environment: { node: process.version, platform: process.platform, repo: ROOT }, result: checks.every((c) => c.status === 'PASS') ? 'PASS' : 'FAIL', summary: { passed: checks.filter((c) => c.status === 'PASS').length, failed: checks.filter((c) => c.status === 'FAIL').length }, checks };
report.finished_at = new Date().toISOString();
const jsonAt = process.argv.indexOf('--json-out');
if (jsonAt >= 0) writeFileSync(resolve(ROOT, process.argv[jsonAt + 1]), JSON.stringify(report, null, 2) + '\n', 'utf8');
for (const c of checks) console.log(`${c.status === 'PASS' ? 'PASS' : 'FAIL'} ${c.id} ${c.error ?? ''}`);
console.log(`ArmyWan verify: ${report.result} (${report.summary.passed} passed, ${report.summary.failed} failed)`);
process.exitCode = report.result === 'PASS' ? 0 : 1;
