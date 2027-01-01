// ArmyWan-OS v5 delivery ledger — verifier test suite.
// Dependency-free: node:test + node:assert + temp fixtures. No network.
//
// Run: node --test tests/v5-delivery-ledger.test.mjs
//   or: npm test (the repo test runner picks up tests/*.test.mjs)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkV5Delivery, computeConclusion, scanTextForSecrets, validateRuntimeSmoke } from '../tools/check-v5-delivery.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const CHECKER = join(REPO, 'tools', 'check-v5-delivery.mjs');
const FIXED_NOW = '2027-01-01T12:00:00.000Z';

const created = [];
function makeFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'armywan-v5-ledger-'));
  created.push(dir);
  return dir;
}
function write(root, rel, content) {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}
function writeJson(root, rel, value) {
  return write(root, rel, `${JSON.stringify(value, null, 2)}\n`);
}

/** A fixture with a valid, internally consistent audit pair (35 presets / 13 deviations / retired org). */
function buildAudit(root, { presetCount = 35, deviationCount = 13 } = {}) {
  const presets = [];
  for (let i = 0; i < presetCount; i += 1) {
    presets.push({ id: `p${String(i + 1).padStart(2, '0')}`, sourcePlugins: 13, snapshotPlugins: i === 0 ? 12 : 13 });
  }
  const deviations = [];
  for (let i = 0; i < deviationCount; i += 1) deviations.push({ id: `D${String(i + 1).padStart(2, '0')}`, kind: 'fixture' });
  const sourceSum = presets.reduce((s, p) => s + p.sourcePlugins, 0);
  const snapshotSum = presets.reduce((s, p) => s + p.snapshotPlugins, 0);
  const evidencePaths = ['evidence/v5/audit/inventory.json', 'evidence/v5/audit/notes.md'];
  writeJson(root, 'evidence/v5/audit/inventory.json', { fixture: true, presets: presetCount });
  write(root, 'evidence/v5/audit/notes.md', '# fixture evidence\n');
  const audit = {
    schema: 'armywan.v5.audit.fixture',
    generatedAt: '2026-12-31T00:00:00.000Z',
    repo: { head: 'fixturehead' },
    counts: {
      oldSourcePresets: presetCount,
      oldSnapshotPresets: presetCount,
      sourcePluginInstances: sourceSum,
      snapshotPluginInstances: snapshotSum,
      oldSkills: 1,
      oldArchiveTotalFiles: 1,
    },
    orgKnowledge: {
      verdict: 'DECLARED_RETIRED_NOT_AUTHORITATIVE_NO_COPY',
      localExists: false,
      repoHeadExists: false,
      filesFound: 0,
    },
    presets,
    deviations,
    evidencePaths,
  };
  writeJson(root, 'docs/v5/audit.json', audit);
  const report = [
    '# v5 对账报告（测试夹具）',
    '',
    `共 ${presetCount} 个旧预设，${deviationCount} 项偏差。`,
    'org/knowledge 已退役、非权威、无副本；仓库与本机均无副本，不得重建或复制。',
    '',
    '| # | 预设 | 说明 | 人格 | 插件 |',
    '| --- | --- | --- | --- | --- |',
    ...presets.map((p, i) => `| ${i + 1} | ${p.id} | fixture preset | 管家 | 13/13 |`),
    '',
    '| 偏差 | 说明 |',
    '| --- | --- |',
    ...deviations.map((d) => `| ${d.id} | fixture deviation |`),
    '',
  ].join('\n');
  write(root, 'docs/v5/audit-report.md', report);
  return { audit, report };
}

/** Minimal check-final-requirements contract stub. `weakened` lets negative tests prove the guard. */
function writeFinalChecker(root, { ready = false, configValid = true, requireReadyExit = 1, exitNormal = 0, releaseOpen = false } = {}) {
  const stub = [
    "import { writeFileSync } from 'node:fs';",
    'const args = process.argv.slice(2);',
    "const i = args.indexOf('--json-out');",
    "const requireReady = args.includes('--require-ready');",
    `const report = { configuration_valid: ${configValid}, ready: ${ready}, verdict: 'FIXTURE', invariant_errors: [], blockers: ['FIXTURE_BLOCKER'], release: { production_dispatch_allowed: ${releaseOpen}, migration_ready: ${releaseOpen}, external_publish_allowed: ${releaseOpen}, paid_action_allowed: ${releaseOpen}, live_profile_switch_allowed: ${releaseOpen}, founder_signature_verified: ${releaseOpen} } };`,
    'if (i >= 0) writeFileSync(args[i + 1], JSON.stringify(report));',
    `process.exit(requireReady ? ${requireReadyExit} : ${exitNormal});`,
    '',
  ].join('\n');
  write(root, 'tools/check-final-requirements.mjs', stub);
}

/** Baseline: a truthful fixture that is NOT ready (most phases absent) but has no invariant violation. */
function makeBaseline() {
  const root = makeFixture();
  buildAudit(root);
  writeFinalChecker(root);
  return root;
}

function runCli(root, extra = []) {
  const r = spawnSync(
    process.execPath,
    [CHECKER, '--json', '--root', root, '--live-profile', join(root, '__no_live_profile__'), '--now', FIXED_NOW, ...extra],
    { encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 },
  );
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* asserted by callers when needed */ }
  return { status: r.status, json, stderr: r.stderr || '', stdout: r.stdout || '' };
}

const codesOf = (list) => (list || []).map((x) => x.code);

test.after(() => {
  for (const dir of created) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort temp cleanup */ }
  }
});

// ---------------------------------------------------------------------------
// positive: a truthful "not ready" ledger verifies (exit 0) and never overclaims
// ---------------------------------------------------------------------------

test('truthful not-ready fixture: audit 35/13 verified, exit 0, no violations, verdict not 可干活', () => {
  const root = makeBaseline();
  const { status, json, stderr } = runCli(root);
  assert.equal(status, 0, `expected exit 0 for truthful not-ready fixture; stderr=${stderr}`);
  assert.ok(json, 'CLI must emit parseable JSON with --json');
  assert.equal(json.audit.ok, true);
  assert.equal(json.audit.counts.presets, 35);
  assert.equal(json.audit.counts.deviations, 13);
  assert.equal(json.audit.report.presetRows, 35);
  assert.equal(json.audit.report.deviationRows, 13);
  assert.equal(json.audit.orgKnowledge.repoCopy, false);
  assert.equal(json.audit.orgKnowledge.localCopy, false);
  assert.equal(json.violations.length, 0);
  assert.equal(json.ok, true);
  assert.equal(json.ledgerStatus.verified, true);
  assert.equal(json.ledgerStatus.ready, false);
  assert.equal(json.conclusion.verdict, '不可干活');
  assert.equal(json.conclusion.founderSigned, false);
  assert.ok(json.gaps.some((g) => g.code === 'T1_ORDER_MISSING'));
  assert.ok(json.gaps.some((g) => g.code === 'T2_ORDER_MISSING'));
  assert.ok(json.gaps.some((g) => g.code === 'T3_ORDER_MISSING'));
  assert.ok(json.gaps.some((g) => g.code === 'FOUNDER_SIGNATURE_PENDING' || g.code === 'FOUNDER_SIGNATURE_MISSING'));
  assert.equal(json.finalRequirements.configuration_valid, true);
  assert.equal(json.finalRequirements.ready, false);
  assert.equal(json.finalRequirements.requireReadyExitCode, 1);
  assert.equal(json.finalRequirements.ok, true);
  assert.equal(json.secretScan.findings.length, 0);
  // human output also runs and exits 0
  const human = spawnSync(process.execPath, [CHECKER, '--root', root, '--live-profile', join(root, '__none__')], { encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024 });
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /【结论】不可干活/);
});

test('missing audit evidence is a gap (truthful), not an invariant violation', () => {
  const root = makeBaseline();
  rmSync(join(root, 'evidence/v5/audit/notes.md'), { force: true });
  const { status, json } = runCli(root);
  assert.equal(status, 0);
  assert.equal(json.violations.length, 0);
  assert.ok(codesOf(json.gaps).includes('AUDIT_EVIDENCE_MISSING'));
  assert.equal(json.audit.evidence.present, 1);
  assert.equal(json.audit.evidence.total, 2);
});

// ---------------------------------------------------------------------------
// negative: tampered audit counts
// ---------------------------------------------------------------------------

test('audit with 12 deviations fails as an invariant violation (exit 1)', () => {
  const root = makeBaseline();
  buildAudit(root, { deviationCount: 12 });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  assert.ok(json, 'violating run must still emit JSON');
  assert.equal(json.audit.ok, false);
  assert.ok(codesOf(json.violations).includes('AUDIT_INVARIANT_DEVIATIONS_COUNT_13'));
  assert.ok(codesOf(json.violations).includes('AUDIT_INVARIANT_REPORT_DEVIATION_ROWS_13'));
  assert.equal(json.ok, false);
  assert.equal(json.conclusion.verdict, '不可干活');
});

test('audit that recreates retired org/knowledge fails (no copy rule)', () => {
  const root = makeBaseline();
  write(root, 'org/knowledge/05-台账.md', '# copied retired ledger\n');
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  assert.ok(codesOf(json.violations).includes('AUDIT_INVARIANT_ORG_DIR_NOT_RECREATED'));
  assert.ok(codesOf(json.violations).includes('AUDIT_INVARIANT_NO_RETIRED_ORG_KNOWLEDGE_COPY_IN_TREE'));
  assert.equal(json.audit.orgKnowledge.treeCopyFound, true);
});

// ---------------------------------------------------------------------------
// negative: capability gates only true on actual evidence
// ---------------------------------------------------------------------------

test('capability gate claimed passed but evidence file missing => gate false, gap, not true', () => {
  const root = makeBaseline();
  const ids = ['codebase-memory', 'agent-reach', 'shot-library', 'creator-skills', 'director-pipeline', 'jianying', 'openfilm'];
  write(root, 'docs/v5/phase1.md', '# Phase 1 fixture\n');
  writeJson(root, 'evidence/v5/phase1/capabilities-status.json', {
    generated_at: '2027-01-01T00:00:00Z',
    capabilities: ids.map((id) => ({
      id,
      title: id,
      invocation_kind: 'not_attempted',
      overall_status: 'blocked',
      blockers: [],
      gates: {
        repo_registered: id === 'codebase-memory' ? { passed: true, evidence: ['evidence/v5/phase1/cbm-missing.txt'] } : { passed: false, evidence: [] },
        dsh_mounted: { passed: false, evidence: [] },
        real_invocation: { passed: false, evidence: [] },
      },
    })),
  });
  const { status, json } = runCli(root);
  assert.equal(status, 0, 'missing evidence is a gap, not a violation');
  const cbm = json.capabilityMatrix.find((r) => r.id === 'codebase-memory');
  assert.equal(cbm.repoRegistered, false, 'claimed repo gate must stay false when evidence is missing');
  assert.equal(cbm.dshMounted, false);
  assert.equal(cbm.realInvocation, false);
  assert.equal(cbm.threeGates, false);
  assert.ok(codesOf(json.gaps).includes('CAPABILITY_EVIDENCE_MISSING'));
  assert.equal(json.phases.phase1.capabilitiesComplete, 0);
  assert.equal(json.phases.phase1.matrix.length, 7);

  // With the evidence actually on disk, the repo gate flips true (and only that gate).
  write(root, 'evidence/v5/phase1/cbm-missing.txt', 'real evidence file for fixture\n');
  const second = runCli(root);
  assert.equal(second.status, 0);
  const cbm2 = second.json.capabilityMatrix.find((r) => r.id === 'codebase-memory');
  assert.equal(cbm2.repoRegistered, true);
  assert.equal(cbm2.dshMounted, false);
  assert.equal(cbm2.realInvocation, false);
});

test('capability claiming DSH mounted=true with no live profile is a violation and the gate is false', () => {
  const root = makeBaseline();
  const ids = ['codebase-memory', 'agent-reach', 'shot-library', 'creator-skills', 'director-pipeline', 'jianying', 'openfilm'];
  write(root, 'docs/v5/phase1.md', '# Phase 1 fixture\n');
  write(root, 'evidence/v5/phase1/mount.txt', 'claimed mount evidence\n');
  writeJson(root, 'evidence/v5/phase1/capabilities-status.json', {
    generated_at: '2027-01-01T00:00:00Z',
    capabilities: ids.map((id) => ({
      id,
      title: id,
      invocation_kind: 'real_dsh_tool',
      overall_status: 'done',
      blockers: [],
      gates: {
        repo_registered: { passed: false, evidence: [] },
        dsh_mounted: id === 'jianying' ? { passed: true, evidence: ['evidence/v5/phase1/mount.txt'] } : { passed: false, evidence: [] },
        real_invocation: { passed: false, evidence: [] },
      },
    })),
  });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  assert.ok(codesOf(json.violations).includes('CAPABILITY_DSH_MOUNT_UNSUPPORTED'));
  const jy = json.capabilityMatrix.find((r) => r.id === 'jianying');
  assert.equal(jy.dshMounted, false);
  assert.equal(jy.threeGates, false);
  assert.equal(json.conclusion.verdict, '不可干活');
});

// ---------------------------------------------------------------------------
// negative: forged founder acceptance
// ---------------------------------------------------------------------------

test('order claiming founder SIGNED without a valid acceptance artifact => FORGED_FOUNDER_ACCEPTANCE, exit 1', () => {
  const root = makeBaseline();
  writeJson(root, 'evidence/v5/T3/order.json', {
    order_id: 'T3-fixture-forged',
    source_channel: 'agent_team (lead 派单)',
    founder_acceptance: { status: 'SIGNED' },
    founder_signed: true,
    rework_count: 0,
    cost: { status: '未确认' },
  });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  assert.ok(codesOf(json.violations).includes('FORGED_FOUNDER_ACCEPTANCE'), 'a signature claim without the signed artifact must be a violation');
  assert.equal(json.orders.T3.realPass, false);
  assert.notEqual(json.orders.T3.founder.status, 'SIGNED');
  assert.equal(json.founderAcceptance.signed, false);
  assert.ok(json.gaps.some((g) => g.code === 'FOUNDER_SIGNATURE_PENDING'));
  assert.equal(json.conclusion.verdict, '不可干活');
});

test('founder-acceptance.json signed by a non-founder agent is rejected even with a timestamp and file', () => {
  const root = makeBaseline();
  write(root, 'evidence/v5/T3/signature-proof.txt', 'v5-ledger self-attestation fixture\n');
  writeJson(root, 'evidence/v5/T3/founder-acceptance.json', {
    schema: 'fixture',
    order_id: 'T3-fixture-forged',
    status: 'SIGNED',
    signer: 'v5-ledger (agent teammate)',
    accepted_at: '2027-01-01T11:00:00+08:00',
    signature: 'pending',
    signature_file: 'evidence/v5/T3/signature-proof.txt',
  });
  writeJson(root, 'evidence/v5/T3/order.json', {
    order_id: 'T3-fixture-forged',
    source_channel: 'agent_team (lead 派单)',
    founder_acceptance: { status: 'SIGNED' },
    rework_count: 0,
    cost: { status: '未确认' },
  });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  const forged = json.violations.filter((v) => v.code === 'FORGED_FOUNDER_ACCEPTANCE');
  assert.ok(forged.length >= 1);
  assert.equal(json.orders.T3.founder.signed, false);
  assert.equal(json.orders.T3.founder.status, 'FORGED_CLAIM');
  assert.equal(json.founderAcceptance.signed, false);
  assert.equal(json.conclusion.verdict, '不可干活');
});

test('PENDING founder acceptance is truthful (no violation) and keeps 可干活 impossible', () => {
  const root = makeBaseline();
  writeJson(root, 'evidence/v5/T3/order.json', {
    order_id: 'T3-fixture-pending',
    source_channel: 'agent_team (lead 派单)',
    founder_acceptance: { status: 'PENDING' },
    rework_count: 0,
    cost: { status: '未确认' },
  });
  writeJson(root, 'evidence/v5/T3/founder-acceptance.json', {
    schema: 'fixture',
    order_id: 'T3-fixture-pending',
    status: 'PENDING',
    accepted_at: null,
    signature: null,
  });
  const { status, json } = runCli(root);
  assert.equal(status, 0, json.stderr || '');
  assert.equal(json.violations.length, 0);
  assert.equal(json.orders.T3.founder.signed, false);
  assert.equal(json.founderAcceptance.signed, false);
  assert.ok(json.gaps.some((g) => g.code === 'FOUNDER_SIGNATURE_PENDING'));
  assert.notEqual(json.conclusion.verdict, '可干活');
});

// ---------------------------------------------------------------------------
// negative: T1 claims a PASS but the artifacts are missing
// ---------------------------------------------------------------------------

test('T1 order claiming QA PASS with missing/empty artifacts => realPass false, verdict not 可干活, exit 0 (gap)', () => {
  const root = makeBaseline();
  write(root, 'deliverables/v5/T1/final/film.mp4', 'not-a-real-video');
  writeJson(root, 'evidence/v5/T1/order.json', {
    order_id: 'T1-fixture',
    source: 'chat',
    qa: { verdict: 'PASS' },
    deliverables: { video: 'deliverables/v5/T1/final/film.mp4', srt: 'deliverables/v5/T1/final/film.srt', cover: 'deliverables/v5/T1/cover.jpg', script: 'deliverables/v5/T1/script.md' },
    citation_coverage: { ratio: 1 },
    rework_count: 0,
    cost: { status: '未确认' },
  });
  const { status, json } = runCli(root);
  assert.equal(status, 0);
  assert.equal(json.orders.T1.realPass, false);
  assert.equal(json.orders.T1.qaOk, true, 'recorded QA PASS may be true, but other gates keep realPass false');
  assert.equal(json.orders.T1.artifactsOk, false);
  assert.equal(json.conclusion.verdict, '不可干活');
  assert.ok(json.gaps.some((g) => g.code === 'T1_VIDEO_MISSING'), 'tiny non-video file must be rejected as missing/unusable video');
  assert.ok(json.gaps.some((g) => g.code === 'T1_SRT_MISSING'));
});

// ---------------------------------------------------------------------------
// negative: secrets in tracked v5 files
// ---------------------------------------------------------------------------

test('secret-like literal in a v5 file => SECRET_LEAK violation, exit 1, value withheld from report', () => {
  const root = makeBaseline();
  // Built at runtime so this test file itself does not contain a literal secret-like token
  // (the checker scans tracked v5 files, including this test).
  const fakeKey = ['sk', 'T9xQ2mN7vK4pR8sL3wZ6yB1cD5fH0jG'].join('-');
  write(root, 'docs/v5/accidental-notes.md', `# notes\napi_key = "${fakeKey}"\n`);
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  const leak = json.violations.find((v) => v.code === 'SECRET_LEAK');
  assert.ok(leak, 'secret must be flagged');
  assert.ok(leak.path === 'docs/v5/accidental-notes.md');
  assert.match(leak.message, /openai-or-deepseek-key/);
  assert.ok(!JSON.stringify(json.violations).includes(fakeKey), 'matched secret value must never be echoed');
  assert.ok(!JSON.stringify(json.secretScan.findings).includes(fakeKey), 'findings must only carry path/pattern/line');
  assert.equal(json.secretScan.findings[0].pattern, 'openai-or-deepseek-key');
  assert.equal(json.conclusion.verdict, '不可干活');
});

test('scanTextForSecrets ignores documentation placeholders but catches a real-looking bearer token', () => {
  assert.equal(scanTextForSecrets('api_key = "<your-api-key-here>"\nsk-...\npassword: "example-placeholder"\n', 'x.md').length, 0);
  const authHeader = ['Authorization:', 'Bearer', 'abcdefghijklmnopqrstuvwxyz0123456789ABCD'].join(' ') + '\n';
  const found = scanTextForSecrets(authHeader, 'x.md');
  assert.equal(found.length, 1);
  assert.equal(found[0].pattern, 'bearer-token-literal');
  assert.deepEqual(Object.keys(found[0]).sort(), ['line', 'path', 'pattern']);
});

// ---------------------------------------------------------------------------
// negative: a previous ledger that overclaims
// ---------------------------------------------------------------------------

test('previous ledger claiming 可干活 / realPass=true overclaims => violation and current verdict not 可干活', () => {
  const root = makeBaseline();
  writeJson(root, 'docs/v5/delivery-ledger.json', {
    schema: 'armywan.v5.delivery-ledger.v1',
    generatedAt: '2026-12-31T00:00:00.000Z',
    conclusion: { verdict: '可干活' },
    orders: { T1: { realPass: true }, T2: { realPass: true }, T3: { realPass: true } },
    capabilityMatrix: [],
    founderAcceptance: { signed: true },
  });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  const vc = codesOf(json.violations);
  assert.ok(vc.includes('LEDGER_OVERCLAIMS_CONCLUSION'));
  assert.ok(vc.includes('LEDGER_OVERCLAIMS_ORDER'));
  assert.ok(vc.includes('LEDGER_OVERCLAIMS_FOUNDER'));
  assert.equal(json.violations.filter((v) => v.code === 'LEDGER_OVERCLAIMS_ORDER').length, 3);
  assert.equal(json.conclusion.verdict, '不可干活');
  assert.equal(json.ledgerConsistency.consistent, false);
});

// ---------------------------------------------------------------------------
// negative: weakened final-requirements checker must not be accepted
// ---------------------------------------------------------------------------

test('final checker reporting ready=true (or ignoring --require-ready) is rejected as weakened', () => {
  const root = makeBaseline();
  writeFinalChecker(root, { ready: true, requireReadyExit: 0 });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  const vc = codesOf(json.violations);
  assert.ok(vc.includes('FINAL_CHECKER_READY_CLAIMED'));
  assert.ok(vc.includes('FINAL_CHECKER_REQUIRE_READY_IGNORED'));
  assert.equal(json.finalRequirements.ok, false);
  assert.equal(json.conclusion.verdict, '不可干活');
});

test('final checker reporting configuration_valid=false is rejected', () => {
  const root = makeBaseline();
  writeFinalChecker(root, { configValid: false });
  const { status, json } = runCli(root);
  assert.equal(status, 1);
  assert.ok(codesOf(json.violations).includes('FINAL_CHECKER_CONFIGURATION_INVALID'));
  assert.equal(json.finalRequirements.ok, false);
});

// ---------------------------------------------------------------------------
// T2 provenance: real model frames + typography overlay are accepted only with matching hashes;
// a Pillow-only "生成图" manifest or a tampered clip hash must fail the provenance gate.
// ---------------------------------------------------------------------------
function writeT2Fixture(root, { mode = 'video' } = {}) {
  const sha = (buf) => createHash('sha256').update(buf).digest('hex');
  const cards = [];
  for (let i = 0; i < 4; i += 1) {
    const clipBuf = Buffer.from(`fixture clip bytes ${i} `.repeat(600));
    const frameBuf = Buffer.alloc(5000, 60 + i);
    const imageBuf = Buffer.alloc(9000, 70 + i);
    const clipRel = `evidence/v5/T2/generated/clips/clip${i}.mp4`;
    const frameRel = `evidence/v5/T2/generated/frames/raw${i}.png`;
    const imageRel = `deliverables/v5/T2/images/0${i + 1}-card.jpg`;
    write(root, clipRel, clipBuf);
    write(root, frameRel, frameBuf);
    write(root, imageRel, imageBuf);
    cards.push({
      file: imageRel,
      sha256: sha(imageBuf),
      frame: { raw_frame: frameRel, raw_sha256: sha(frameBuf), frame_time_s: 1.2 },
      source_clip: {
        file: clipRel,
        sha256: mode === 'tampered' && i === 0 ? '0'.repeat(64) : sha(clipBuf),
        model: 'happywan',
      },
    });
  }
  write(root, 'deliverables/v5/T2/layout/contact-sheet.jpg', Buffer.alloc(200, 1));
  write(root, 'deliverables/v5/T2/layout/preview.html', '<!doctype html><title>fixture preview</title>');
  writeJson(root, 'deliverables/v5/T2/copy/post.json', { title: 'fixture draft post', body: 'fixture', labels: ['hypothesis'] });
  const manifest = mode === 'pillow'
    ? { schema: 'armywan.t2.images-manifest.v1', generator: 'Pillow programmatic illustration (no model output)', is_photograph: false }
    : {
      schema: 'armywan.t2.images-manifest.v2',
      generator: 'qwen_video_generate (happywan) frames via ffmpeg + local Pillow typography overlay',
      is_qwen_image_generate_output: false,
      is_qwen_video_generate_frame: true,
      is_photograph: false,
      cards,
    };
  writeJson(root, 'evidence/v5/T2/images-manifest.json', manifest);
  writeJson(root, 'evidence/v5/T2/compliance/report-main.json', { verdict: 'PASS', counts: { block: 0, warn: 0 } });
  writeJson(root, 'evidence/v5/T2/claims-coverage.json', { claims_total: 4, claims_covered: 4, ratio: 1 });
  writeJson(root, 'evidence/v5/T2/dual-entry-proof.json', { order_id: 'T2-fixture-order', same_order_id: true, portal: { http_status: 200 }, steward: { http_status: 200 } });
  writeJson(root, 'evidence/v5/T2/order.json', {
    order_id: 'T2-fixture-order', source: 'portal', rework_count: 0,
    timestamps: { order_created_at: '2027-01-01T01:00:00Z', draft_ready_at: '2027-01-01T01:10:00Z', completed_at: '2027-01-01T01:20:00Z' },
  });
}

test('T2 v2 manifest: real Qwen video frames with matching card/frame/clip hashes pass provenance; Pillow-only or tampered clip hash fail', () => {
  const real = makeBaseline();
  writeT2Fixture(real, { mode: 'video' });
  const a = runCli(real);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.json.orders.T2.provenanceOk, true);
  assert.equal(a.json.orders.T2.realPass, true, `T2 blockers=${a.json.orders.T2.blockers}`);
  assert.equal(a.json.orders.T2.provenance.videoFrameCards.cardsOk, true);
  assert.equal(codesOf(a.json.gaps).includes('T2_IMAGES_NOT_REAL_OUTPUT'), false);
  assert.equal(a.json.conclusion.verdict === '可干活', false, 'T2 pass alone must never be 可干活');

  const pillow = makeBaseline();
  writeT2Fixture(pillow, { mode: 'pillow' });
  const b = runCli(pillow);
  assert.equal(b.status, 0, 'truthful missing provenance is a gap, not a violation');
  assert.equal(b.json.orders.T2.provenanceOk, false);
  assert.equal(b.json.orders.T2.realPass, false);
  assert.ok(codesOf(b.json.gaps).includes('T2_IMAGES_NOT_REAL_OUTPUT'));

  const tampered = makeBaseline();
  writeT2Fixture(tampered, { mode: 'tampered' });
  const c = runCli(tampered);
  assert.equal(c.status, 0, c.stderr);
  assert.equal(c.json.orders.T2.provenanceOk, false, 'a mismatched clip hash must break provenance');
  assert.equal(c.json.orders.T2.provenance.videoFrameCards.clipHashesMatched, 3);
  assert.ok(codesOf(c.json.gaps).includes('T2_IMAGES_NOT_REAL_OUTPUT'));
});

// ---------------------------------------------------------------------------
// conclusion rule (pure function): 可干活 only under every condition
// ---------------------------------------------------------------------------

const metricChecks = (ok) => ({
  draftWithin30Min: { ok }, deliverableWithin4h: { ok }, qaFirstPassAtLeast2of3: { ok },
  avgReworkAtMost1: { ok }, citationCoverage100: { ok }, costKnownWithinCap: { ok },
});
function mkOrders(passed, signed) {
  const mk = (tn) => ({
    type: tn, found: true, realPass: passed.includes(tn),
    sourceOk: true, artifactsOk: true, qaOk: true, citationOk: true, provenanceOk: true,
    founder: { signed: signed.includes(tn), status: signed.includes(tn) ? 'SIGNED' : 'PENDING' },
  });
  return { T1: mk('T1'), T2: mk('T2'), T3: mk('T3') };
}
function ctx(violations = 0) { return { violations: Array.from({ length: violations }, (_, i) => ({ code: `V${i}` })) }; }

test('conclusion: 可干活 requires all 3 realPass + all signatures + all §10 metrics + zero violations', () => {
  const all = ['T1', 'T2', 'T3'];
  assert.equal(computeConclusion(ctx(), mkOrders(all, all), { met: true, checks: metricChecks(true) }).verdict, '可干活');
  // any missing signature
  assert.equal(computeConclusion(ctx(), mkOrders(all, ['T1', 'T2']), { met: true, checks: metricChecks(true) }).verdict, '可试用');
  // any order not passing
  assert.equal(computeConclusion(ctx(), mkOrders(['T1', 'T2'], all), { met: true, checks: metricChecks(true) }).verdict, '可试用');
  assert.equal(computeConclusion(ctx(), mkOrders(['T1'], all), { met: true, checks: metricChecks(true) }).verdict, '可试用');
  assert.equal(computeConclusion(ctx(), mkOrders([], all), { met: true, checks: metricChecks(true) }).verdict, '不可干活');
  // metrics unmet
  assert.equal(computeConclusion(ctx(), mkOrders(all, all), { met: false, checks: metricChecks(false) }).verdict, '可试用');
  // any violation forces 不可干活
  assert.equal(computeConclusion(ctx(1), mkOrders(all, all), { met: true, checks: metricChecks(true) }).verdict, '不可干活');
  // all pass but unsigned => never 可干活
  const pending = computeConclusion(ctx(), mkOrders(all, []), { met: true, checks: metricChecks(true) });
  assert.notEqual(pending.verdict, '可干活');
  assert.ok(pending.blockers.some((b) => /创始人签字 PENDING/.test(b)));
});

test('checker result never reports 可干活 anywhere while signatures are pending', async () => {
  const root = makeBaseline();
  const res = await checkV5Delivery({ root, liveProfileDir: join(root, '__none__'), now: new Date(FIXED_NOW) });
  assert.equal(res.conclusion.verdict, '不可干活');
  assert.equal(res.ledger.conclusion.verdict, '不可干活');
  assert.equal(res.ledger.ledgerStatus.ready, false);
  assert.equal(res.founderAcceptance.signed, false);
  assert.ok(!/【结论】可干活/.test(JSON.stringify(res.ledger.fixedOutputBlockHint)));
});

test('runtime smoke evidence: 35 PASS rows with matching model/skill/record are required; forged or incomplete summaries fail', () => {
  const ids = ['a', 'b'];
  const mk = () => ({
    status: 'passed_2_of_2',
    counts: { attempted: 2, passed: 2, failed: 0 },
    rows: [
      { id: 'a', result: 'PASS', expected_model: 'm1', selected_model: 'm1', expected_skills: ['s1'], actual_custom_skills: ['s1'], record: 'evidence/r/a.json' },
      { id: 'b', result: 'PASS', expected_model: 'm2', selected_model: 'm2', expected_skills: ['s1', 's2'], actual_custom_skills: ['s2', 's1'], record: 'evidence/r/b.json' },
    ],
  });
  const all = () => true;
  assert.equal(validateRuntimeSmoke(mk(), ids, all).valid, true);

  const wrongModel = mk();
  wrongModel.rows[0].selected_model = 'm9';
  assert.equal(validateRuntimeSmoke(wrongModel, ids, all).valid, false);
  assert.ok(validateRuntimeSmoke(wrongModel, ids, all).issues.some((x) => /selected_model/.test(x)));

  const wrongSkills = mk();
  wrongSkills.rows[1].actual_custom_skills = ['s1'];
  assert.equal(validateRuntimeSmoke(wrongSkills, ids, all).valid, false);

  const missingRecord = mk();
  assert.equal(validateRuntimeSmoke(missingRecord, ids, (p) => p !== 'evidence/r/b.json').valid, false);

  const missingRow = mk();
  missingRow.rows.pop();
  assert.equal(validateRuntimeSmoke(missingRow, ids, all).valid, false);

  const wrongCounts = mk();
  wrongCounts.counts.passed = 1;
  assert.equal(validateRuntimeSmoke(wrongCounts, ids, all).valid, false);

  assert.equal(validateRuntimeSmoke(null, ids, all).valid, false);
});
