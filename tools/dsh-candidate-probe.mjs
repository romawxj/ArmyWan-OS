#!/usr/bin/env node
/**
 * Run the already-materialized ArmyWan guard/executor/built-in probe matrix
 * against an isolated DSH prerelease candidate. This never writes to the live
 * profile. Prepare the disposable inputs with:
 *
 *   $env:ARMYWAN_DSH_PROBE_SUBDIR='dsh-0.4.0-rc.2-runtime'
 *   node tools/dsh-adapter-runtime-probe.mjs
 *   # initialize var/<subdir>/home/profiles/armywan-runtime from sdk-minimal
 *   # using the candidate CLI, as shown in docs/dsh-adapter.md
 *   node tools/dsh-candidate-probe.mjs
 *
 * To use the bundled Electron runtime as Node v24.22.3:
 *   $env:DSH_CANDIDATE_NODE='D:\deepseek harness\DeepSeek Harness.exe'
 * The candidate version and its probe reports are evidence only, not a release.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const PROBE_SUBDIR = process.env.ARMYWAN_DSH_PROBE_SUBDIR ?? 'dsh-0.4.0-rc.2-runtime';
if (!/^[a-z0-9][a-z0-9.-]*$/i.test(PROBE_SUBDIR)) throw new Error('unsafe ARMYWAN_DSH_PROBE_SUBDIR');
const BASE = resolve(ROOT, 'var', PROBE_SUBDIR);
const HOME = resolve(BASE, 'home');
const CANDIDATE = resolve(process.env.DSH_CANDIDATE_DIR ?? resolve(ROOT, 'var', 'dsh-0.4.0-rc.2-candidate'));
const PKG = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
const BIN = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const NODE_EXE = process.env.DSH_CANDIDATE_NODE ?? process.execPath;

function fail(message) {
  console.error(message);
  process.exit(2);
}
if (!existsSync(PKG) || !existsSync(BIN)) fail(`DSH candidate is not installed under ${CANDIDATE}`);
if (!existsSync(resolve(HOME, 'profiles', 'armywan-runtime', 'cordis.yml'))) {
  fail(`Isolated profile is not initialized under ${HOME}; see docs/dsh-adapter.md`);
}
const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
if (pkg.name !== '@deepseek-ai/dsh') fail(`Unexpected candidate package: ${pkg.name}`);

const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: HOME };
const versionProbe = spawnSync(NODE_EXE, ['-p', 'process.versions.node'], {
  cwd: ROOT, env, encoding: 'utf8', timeout: 30000, windowsHide: true,
});
if (versionProbe.status !== 0) fail(`Cannot query candidate Node runtime ${NODE_EXE}: ${versionProbe.stderr || versionProbe.error}`);
const nodeVersion = String(versionProbe.stdout ?? '').trim();
const parts = /^v?(\d+)\.(\d+)\.(\d+)/.exec(nodeVersion);
if (!parts) fail(`Unexpected Node version output: ${nodeVersion}`);
const [major, minor, patch] = parts.slice(1).map(Number);
const supportedNode = (major === 24 && (minor > 22 || (minor === 22 && patch >= 3))) || major >= 26 && (major > 26 || minor > 13 || (minor === 13 && patch >= 1));
if (!supportedNode) fail(`Candidate Node runtime ${nodeVersion} does not satisfy ${pkg.version} engines ${JSON.stringify(pkg.engines?.node)}; set DSH_CANDIDATE_NODE to a supported runtime.`);

const runs = [];
for (const phase of ['pre', 'post', 'closed']) runs.push({ label: `guard-${phase}`, patch: `var/${PROBE_SUBDIR}/${phase}.patch.yml` });
for (const phase of ['pre', 'post', 'closed']) runs.push({ label: `executor-${phase}`, patch: `var/${PROBE_SUBDIR}/${phase}-executor.patch.yml` });
for (const phase of ['pre', 'post', 'closed']) {
  for (const kind of ['read', 'write']) runs.push({ label: `builtin-${kind}-${phase}`, patch: `var/${PROBE_SUBDIR}/${phase}-builtin-${kind}.patch.yml` });
}

const results = [];
for (const run of runs) {
  const started = Date.now();
  const r = spawnSync(NODE_EXE, [BIN, '--profile', 'armywan-runtime', '--patch', run.patch], {
    cwd: ROOT, env, encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  });
  const base = resolve(BASE, `candidate-${run.label}`);
  writeFileSync(`${base}-stdout.txt`, r.stdout ?? '', 'utf8');
  writeFileSync(`${base}-stderr.txt`, r.stderr ?? '', 'utf8');
  const item = {
    ...run, status: r.status, signal: r.signal, error: r.error ? String(r.error) : null,
    duration_ms: Date.now() - started,
    stdout_bytes: Buffer.byteLength(r.stdout ?? ''), stderr_bytes: Buffer.byteLength(r.stderr ?? ''),
  };
  results.push(item);
  console.log(JSON.stringify(item));
}
const log = {
  schema: 'armywan.dsh-candidate-run-log.v1', candidate_package: `${pkg.name}@${pkg.version}`,
  candidate_channel: 'prerelease or locally installed package; not proof of stable target',
  candidate_node: nodeVersion, node_executable: NODE_EXE, dsh_home: `var/${PROBE_SUBDIR}/home`, runs: results,
};
writeFileSync(resolve(BASE, 'candidate-run-log.json'), JSON.stringify(log, null, 2) + '\n', 'utf8');
if (results.some((r) => r.status !== 0 || r.signal !== null || r.error !== null)) {
  console.error('One or more candidate probe processes failed.');
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, candidate: pkg.version, node: nodeVersion, runs: results.length, log: `var/${PROBE_SUBDIR}/candidate-run-log.json` }));
