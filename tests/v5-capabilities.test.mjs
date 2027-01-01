// ArmyWan-OS v5 Phase 1 capability status generator tests.
// Dependency-free: node:test + node:assert + temp fixtures. No network, no live profile writes.
//
// Run: node --test tests/v5-capabilities.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CAPABILITY_IDS,
  CATALOG_REL,
  EXPECTED_PRESET_COUNT,
  REPO_EVIDENCE,
  REPO_ROOT,
  REAL_INVOCATION,
  SNAPSHOT_REL,
  STATUS_REL,
  buildCapabilitiesStatus,
  inspectLiveProfile,
  sessionCatalogShowsAgentReach,
  writeCapabilitiesStatus,
} from '../tools/v5-capabilities-status.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const FIXED_NOW = '2027-01-01T06:15:00.000Z';
const created = [];

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function norm(text) {
  return String(text).replace(/\s+/g, '');
}

function tmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  created.push(dir);
  return dir;
}

process.on('exit', () => {
  for (const dir of created) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

function write(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return abs;
}

function copyFromRepo(root, rel) {
  const src = path.join(REPO, rel);
  const dest = path.join(root, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function sampleCatalog() {
  return {
    schema: 'armywan.v5.session-skill-catalog-capture.v1',
    captured_at: FIXED_NOW,
    catalog_marker: 'available_skills',
    available_skills: [{ name: 'agent-reach' }, { name: 'computer-use' }],
  };
}

/**
 * Build a synthetic DSH profile directory that uses the same observable shape
 * as the real desktop profile: package.json bundles + node_modules bundle files.
 */
function makeProfile({ main = true, mcp = true, jianying = false } = {}) {
  const profile = tmp('aw-v5-profile-');
  const deps = {};
  const bundles = [];
  if (mcp) {
    deps['@armywan/dsh-v5-mcp-servers'] = '1.0.0';
    bundles.push('@armywan/dsh-v5-mcp-servers');
    write(profile, 'node_modules/@armywan/dsh-v5-mcp-servers/cordis.patch.yml',
      '- insert:\n  - id: armywan-v5-mcp-codebase-memory\n    config:\n      serverName: codebase-memory\n  - id: armywan-v5-mcp-openfilm\n    config:\n      serverName: openfilm\n');
  }
  if (main) {
    deps['@armywan/dsh-armywan-v5'] = '1.0.0';
    bundles.push('@armywan/dsh-armywan-v5');
    const audit = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/v5/audit.json'), 'utf8'));
    const ids = audit.presets.map((p) => p.id);
    const lines = ids.map((id) => `preset-${id}`).join('\n');
    write(profile, 'node_modules/@armywan/dsh-armywan-v5/presets.js',
      `${lines}\n// skill paths: shot-library creator-selected director-pipeline\n`);
  }
  if (jianying) {
    deps['dsh-jianying-mcp'] = '0.1.5';
    bundles.push('dsh-jianying-mcp');
  }
  write(profile, 'package.json', `${JSON.stringify({
    name: 'v5-fixture-profile',
    private: true,
    dependencies: deps,
    dsh: { profile: { bundles } },
  }, null, 2)}\n`);
  return profile;
}

function copyEvidenceFixture() {
  const root = tmp('aw-v5-repo-');
  copyFromRepo(root, 'docs/v5/audit.json');
  for (const id of CAPABILITY_IDS) {
    for (const rel of REPO_EVIDENCE[id]) copyFromRepo(root, rel);
    for (const rel of REAL_INVOCATION[id].evidence) copyFromRepo(root, rel);
  }
  const catalogFile = write(root, CATALOG_REL, `${JSON.stringify(sampleCatalog(), null, 2)}\n`);
  return { root, catalogFile };
}

test('checked-in capabilities-status.json has 7 rows, existing evidence, honest jianying block', () => {
  const statusFile = path.join(REPO, STATUS_REL);
  assert.ok(fs.existsSync(statusFile), 'capabilities-status.json must exist');
  const status = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  assert.equal(status.schema, 'armywan.v5.capabilities-status.v1');
  assert.equal(status.capabilities.length, 7);
  assert.deepEqual(status.capabilities.map((c) => c.id), [...CAPABILITY_IDS]);
  assert.ok(status.live_profile, 'live_profile summary present');
  assert.equal(status.live_profile.expected_preset_count, EXPECTED_PRESET_COUNT);

  for (const cap of status.capabilities) {
    for (const name of ['repo_registered', 'dsh_mounted', 'real_invocation']) {
      const gate = cap.gates[name];
      assert.equal(typeof gate.passed, 'boolean', `${cap.id}.${name} passed boolean`);
      assert.ok(Array.isArray(gate.evidence));
      if (gate.passed) {
        assert.ok(gate.evidence.length > 0, `${cap.id}.${name} passed needs evidence`);
        for (const rel of gate.evidence) {
          assert.ok(fs.existsSync(path.join(REPO, rel)), `${cap.id}.${name} evidence missing: ${rel}`);
        }
      }
    }
    if (cap.gates.real_invocation.passed) {
      assert.doesNotMatch(String(cap.invocation_kind), /^(?:not[_ -]?attempted|none|unverified|blocked|pending|skipped|mock|fixture|synthetic_fixture)$/i);
    }
  }
  const jy = status.capabilities.find((c) => c.id === 'jianying');
  assert.equal(jy.gates.real_invocation.passed, false);
  assert.equal(jy.real_invocation, false);
  assert.ok(jy.blockers.some((b) => /runtime_incompatible/.test(b)), 'jianying blocker names runtime_incompatible');
  assert.equal(status.summary.three_gates_passed,
    status.capabilities.filter((c) => c.gates.repo_registered.passed && c.gates.dsh_mounted.passed && c.gates.real_invocation.passed).length);
  assert.ok(status.summary.three_gates_passed >= 1, 'at least one capability reaches three gates in the checked-in evidence');
});

test('captured session skill catalog is required for the Agent-Reach mount evidence path', () => {
  const catalog = path.join(REPO, CATALOG_REL);
  assert.equal(sessionCatalogShowsAgentReach(catalog), true);
  const dir = tmp('aw-v5-catalog-');
  const noReach = write(dir, 'no-reach.json', JSON.stringify({ available_skills: [{ name: 'computer-use' }] }));
  assert.equal(sessionCatalogShowsAgentReach(noReach), false);
  assert.equal(sessionCatalogShowsAgentReach(path.join(dir, 'missing.json')), false);
  const wrongShape = write(dir, 'wrong.json', JSON.stringify({ available_skills: 'agent-reach' }));
  assert.equal(sessionCatalogShowsAgentReach(wrongShape), false);
});

test('inspectLiveProfile counts 35 preset rows only from installed bundle files', () => {
  const auditIds = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/v5/audit.json'), 'utf8')).presets.map((p) => p.id);
  assert.equal(auditIds.length, EXPECTED_PRESET_COUNT);
  const full = makeProfile({ main: true, mcp: true, jianying: true });
  const live = inspectLiveProfile(full, auditIds);
  assert.equal(live.readable, true);
  assert.equal(live.presetCount, 35);
  assert.equal(live.allPresetsMounted, true);
  assert.equal(live.refs.shotLibrary, true);
  assert.equal(live.refs.creatorSkills, true);
  assert.equal(live.refs.directorPipeline, true);
  assert.equal(live.refs.codebaseMemory, true);
  assert.equal(live.refs.openfilm, true);
  assert.equal(live.jianyingBundle, true);

  const none = makeProfile({ main: false, mcp: false });
  const liveNone = inspectLiveProfile(none, auditIds);
  assert.equal(liveNone.readable, true);
  assert.equal(liveNone.presetCount, 0);
  assert.equal(liveNone.allPresetsMounted, false);
  assert.equal(liveNone.refs.shotLibrary, false);
  assert.equal(liveNone.jianyingBundle, false);

  const missing = inspectLiveProfile(path.join(none, 'does-not-exist'), auditIds);
  assert.equal(missing.readable, false);
  assert.equal(missing.allPresetsMounted, false);
});

test('a 34/35 preset bundle is not reported as mounted', () => {
  const auditIds = JSON.parse(fs.readFileSync(path.join(REPO, 'docs/v5/audit.json'), 'utf8')).presets.map((p) => p.id);
  const profile = tmp('aw-v5-partial-profile-');
  write(profile, 'package.json', JSON.stringify({ dependencies: { '@armywan/dsh-armywan-v5': '1.0.0' }, dsh: { profile: { bundles: ['@armywan/dsh-armywan-v5'] } } }));
  write(profile, 'node_modules/@armywan/dsh-armywan-v5/presets.js',
    `${auditIds.slice(0, 34).map((id) => `preset-${id}`).join('\n')}\n`);
  const live = inspectLiveProfile(profile, auditIds);
  assert.equal(live.presetCount, 34);
  assert.equal(live.allPresetsMounted, false);
  assert.deepEqual(live.missingPresetIds, [auditIds[34]]);
});

test('generator is dynamic: MCP-only profile mounts 3 MCP rows, not the preset skills', () => {
  const profile = makeProfile({ main: false, mcp: true });
  const catalogFile = write(tmp('aw-v5-cat-'), 'catalog.json', JSON.stringify(sampleCatalog()));
  const { statusDoc } = buildCapabilitiesStatus({ root: REPO, profileDir: profile, catalogFile, now: FIXED_NOW });
  const byId = new Map(statusDoc.capabilities.map((c) => [c.id, c]));
  assert.equal(statusDoc.live_profile.all_presets_mounted, false);
  assert.equal(statusDoc.live_profile.preset_count, 0);
  assert.equal(byId.get('codebase-memory').gates.dsh_mounted.passed, true);
  assert.equal(byId.get('openfilm').gates.dsh_mounted.passed, true);
  assert.equal(byId.get('agent-reach').gates.dsh_mounted.passed, true, 'catalog capture supports agent-reach');
  assert.equal(byId.get('shot-library').gates.dsh_mounted.passed, false);
  assert.equal(byId.get('creator-skills').gates.dsh_mounted.passed, false);
  assert.equal(byId.get('director-pipeline').gates.dsh_mounted.passed, false);
  assert.equal(byId.get('jianying').gates.dsh_mounted.passed, false);
  assert.equal(statusDoc.summary.three_gates_passed, 3);
});

test('writeCapabilitiesStatus produces self-consistent snapshot + status for a full fixture root', () => {
  const { root, catalogFile } = copyEvidenceFixture();
  const profile = makeProfile({ main: true, mcp: true, jianying: true });
  const result = writeCapabilitiesStatus({ root, profileDir: profile, catalogFile, now: FIXED_NOW });
  assert.ok(fs.existsSync(path.join(root, STATUS_REL)));
  assert.ok(fs.existsSync(path.join(root, SNAPSHOT_REL)));
  const status = JSON.parse(fs.readFileSync(path.join(root, STATUS_REL), 'utf8'));
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, SNAPSHOT_REL), 'utf8'));
  assert.equal(status.schema, 'armywan.v5.capabilities-status.v1');
  assert.equal(snapshot.schema, 'armywan.v5.live-profile-snapshot.v1');
  assert.equal(snapshot.read_only, true);
  assert.equal(snapshot.preset_count, 35);
  assert.equal(snapshot.all_presets_mounted, true);
  assert.equal(status.generated_at, FIXED_NOW);
  assert.equal(status.summary.total, 7);
  assert.equal(status.summary.three_gates_passed, 6);
  assert.equal(status.summary.blocked, 1);
  for (const cap of status.capabilities) {
    for (const name of ['repo_registered', 'dsh_mounted', 'real_invocation']) {
      const gate = cap.gates[name];
      if (gate.passed) {
        assert.ok(gate.evidence.length > 0);
        for (const rel of gate.evidence) assert.ok(fs.existsSync(path.join(root, rel)), `${cap.id}.${name} missing ${rel}`);
      }
    }
  }
  const jy = status.capabilities.find((c) => c.id === 'jianying');
  assert.equal(jy.status, 'blocked');
  assert.equal(jy.gates.repo_registered.passed, true);
  assert.equal(jy.gates.dsh_mounted.passed, true);
  assert.equal(jy.gates.real_invocation.passed, false);
  const openfilm = status.capabilities.find((c) => c.id === 'openfilm');
  assert.equal(openfilm.gates.real_invocation.passed, true);
  assert.equal(openfilm.gates.dsh_mounted.passed, true);
  assert.equal(result.live.allPresetsMounted, true);
  // Rebuilding after the first write also sees the snapshot on disk.
  const again = buildCapabilitiesStatus({ root, profileDir: profile, catalogFile, now: FIXED_NOW });
  assert.equal(again.statusDoc.summary.three_gates_passed, 6);
});

test('generator with a profile that has none of the bundle rows mounts nothing (no hard-coded true)', () => {
  const profile = makeProfile({ main: false, mcp: false });
  const { root, catalogFile } = copyEvidenceFixture();
  const result = writeCapabilitiesStatus({ root, profileDir: profile, catalogFile, now: FIXED_NOW });
  const status = result.statusDoc;
  assert.equal(status.live_profile.readable, true);
  assert.equal(status.summary.dsh_mounted, 1, 'only agent-reach via captured catalog');
  const byId = new Map(status.capabilities.map((c) => [c.id, c]));
  for (const id of ['codebase-memory', 'shot-library', 'creator-skills', 'director-pipeline', 'jianying', 'openfilm']) {
    assert.equal(byId.get(id).gates.dsh_mounted.passed, false, `${id} must not claim mount`);
  }
  assert.equal(byId.get('agent-reach').gates.dsh_mounted.passed, true);
  assert.equal(byId.get('jianying').status, 'unknown');
});

test('generator with missing agent-reach catalog does not claim the mount', () => {
  const profile = makeProfile({ main: true, mcp: true });
  const emptyCatalog = write(tmp('aw-v5-emptycat-'), 'catalog.json', JSON.stringify({ available_skills: [{ name: 'computer-use' }] }));
  const { statusDoc } = buildCapabilitiesStatus({ root: REPO, profileDir: profile, catalogFile: emptyCatalog, now: FIXED_NOW });
  const byId = new Map(statusDoc.capabilities.map((c) => [c.id, c]));
  assert.equal(byId.get('agent-reach').gates.dsh_mounted.passed, false);
  assert.ok(byId.get('agent-reach').blockers.some((b) => b.includes('captured session skill catalog')));
});

test('research evidence reproduces raw stdout SHA-256, canonical item hashes, timestamps and verbatim quotes offline', () => {
  const briefFile = path.join(REPO, 'evidence/v5/phase1/research/real-brief.json');
  const brief = JSON.parse(fs.readFileSync(briefFile, 'utf8'));
  assert.equal(brief.schema, 'armywan.v5.research-brief.v1');
  assert.equal(brief.method.tool, 'Agent-Reach');
  assert.equal(brief.method.model_generated, false);
  assert.ok(brief.findings.length >= 7, 'at least 7 sourced findings');
  assert.ok(brief.hypotheses.length >= 3, 'hypotheses kept separate from findings');

  const commandsByRaw = new Map();
  for (const command of brief.commands) {
    if (!command.raw_file) continue;
    const raw = fs.readFileSync(path.join(REPO, command.raw_file));
    assert.equal(sha256(raw), command.raw_sha256, `raw sha256 for ${command.id}`);
    assert.ok(Date.parse(command.fetched_at_utc) > 0, `valid fetched_at_utc for ${command.id}`);
    if (typeof command.raw_bytes === 'number') assert.equal(command.raw_bytes, raw.length, `raw bytes for ${command.id}`);
    commandsByRaw.set(command.raw_file, command);
  }
  assert.ok(commandsByRaw.size >= 5, 'at least five saved raw tool outputs');

  for (const finding of brief.findings) {
    const canonical = JSON.stringify(finding.canonical_item);
    assert.equal(sha256(Buffer.from(canonical, 'utf8')), finding.content_hash.value, `canonical sha256 for ${finding.id}`);
    assert.match(finding.content_hash.value, /^[0-9a-f]{64}$/);
    const command = commandsByRaw.get(finding.raw_file);
    assert.ok(command, `raw file recorded for ${finding.id}: ${finding.raw_file}`);
    assert.equal(finding.raw_sha256, command.raw_sha256, `raw sha matches command for ${finding.id}`);
    assert.equal(finding.fetched_at_utc, command.fetched_at_utc, `fetched time matches command for ${finding.id}`);
    assert.ok(finding.source.url.startsWith('http'), `source URL for ${finding.id}`);
    assert.ok(finding.quote_fragments.length > 0, `quotes for ${finding.id}`);
    for (const fragment of finding.quote_fragments) {
      assert.ok(norm(canonical).includes(norm(fragment)), `verbatim quote for ${finding.id}: ${fragment.slice(0, 40)}`);
    }
  }
  // The question is a content/product hypothesis brief, not a clinical claim.
  assert.match(brief.limitations.join('\n'), /不是|not/i);
});

test('codebase-memory benchmark evidence records a real graph read and the measured reduction arithmetic', () => {
  const benchFile = path.join(REPO, 'evidence/v5/phase1/codebase-memory/benchmark.json');
  const bench = JSON.parse(fs.readFileSync(benchFile, 'utf8'));
  assert.equal(bench.method.graph_query_included_in_wall, true);
  assert.equal(bench.method.time_is_gate, false);
  assert.equal(bench.method.iterations, 7);
  assert.ok(bench.measured.full_repo.text_files_read > 1000);
  assert.equal(bench.measured.full_repo.timings_ms.length, 7);
  assert.equal(bench.measured.graph_read.wall_timings_ms.length, 7);
  assert.equal(bench.measured.graph_read.files.length, 3);
  assert.equal(bench.measured.graph_read.bytes_read, 12345);
  assert.ok(bench.measured.graph_read.files.includes('packages/manual-delivery/index.mjs'));
  assert.ok(bench.measured.graph_read.files.includes('tests/manual-delivery.test.mjs'));
  for (const rel of bench.measured.graph_read.files) assert.ok(fs.existsSync(path.join(REPO, rel)), `graph read file exists: ${rel}`);
  const expectedReduction = (1 - bench.measured.graph_read.file_count / bench.measured.full_repo.text_files_read) * 100;
  assert.ok(Math.abs(expectedReduction - bench.verdict.measured_file_reduction_pct) < 0.01);
  assert.equal(bench.gates.file_count_reduction_at_least_50pct, true);
  assert.equal(bench.gates.graph_mode_real, true);
  assert.equal(bench.gates.expected_fix_files_localized, true);
  assert.equal(bench.gates.trace_has_test_caller, true);
  assert.equal(bench.gates.time_faster, false, 'wall time was slower and must not be reported as faster');
  assert.ok(bench.trace || bench.measured.trace, 'trace result recorded');
});

test('director evidence keeps seven stages, clean/recovery equality and the SVG-only limit', () => {
  const drill = JSON.parse(fs.readFileSync(path.join(REPO, 'evidence/v5/phase1/director/drill-report.json'), 'utf8'));
  assert.equal(drill.schema, 'armywan.director.drill-report.v1');
  assert.equal(drill.verdict, 'PASS');
  assert.equal(drill.checks.length, 12);
  assert.ok(drill.checks.every((c) => c.pass === true));
  const stages = ['research', 'proposal', 'script', 'scene_plan', 'assets', 'compose', 'qa'];
  assert.deepEqual(drill.clean.worker.completed_stages, stages);
  assert.equal(drill.recovery.kill.exit_code, 86);
  assert.equal(drill.recovery.kill.worker.code, 'KILLED_AT_STAGE');
  assert.deepEqual(drill.recovery.after_kill.completed_stages, stages.slice(0, 5));
  assert.equal(drill.recovery.after_kill.next_stage, 'compose');
  assert.equal(drill.recovery.leftovers.stage_artifact_exists, false);
  assert.equal(drill.recovery.resume.exit_code, 0);
  assert.deepEqual(drill.recovery.resumed_status.completed_stages, stages);
  assert.equal(drill.recovery.verify.ok, true);
  assert.equal(drill.recovery.final_digest, drill.clean.final_digest);
  assert.equal(drill.recovery.final_checkpoint_hash, drill.clean.final_checkpoint_hash);
  assert.equal(drill.recovery.comparison.identical ?? drill.recovery.comparison.file_trees_identical, true);
  const files = fs.readdirSync(path.join(REPO, 'evidence/v5/phase1/director/clean/artifacts'));
  assert.ok(files.includes('compose-preview.svg'));
  assert.ok(files.includes('qa.json'));
  assert.ok(!files.some((f) => /\.(mp4|mov|webm)$/i.test(f)), 'no rendered video is claimed');
});
