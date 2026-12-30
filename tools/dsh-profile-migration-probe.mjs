#!/usr/bin/env node
/**
 * Isolated compatibility probe for a verified copy of the desktop DSH profile.
 *
 * The script copies the baseline backup profile into an ignored DSH_HOME under
 * var/, gives it a non-reserved profile name, and asks the prerelease rc.2 CLI
 * for its --dump-config view. It never launches the Electron desktop app, never
 * edits the live profile, and never treats skipped bundles as a PASS.
 *
 * Prerequisites:
 *   - verified backup at backups/BASELINE-20261229-01/profile-desktop
 *   - isolated candidate @deepseek-ai/dsh@0.4.0-rc.2
 *   - bundled Electron executable usable with ELECTRON_RUN_AS_NODE=1
 *
 * Environment overrides:
 *   DSH_CANDIDATE_DIR   isolated candidate package root
 *   DSH_CANDIDATE_NODE  bundled Electron/Node executable
 *   DSH_PROFILE_BACKUP  backup profile directory
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const BASE = resolve(ROOT, 'var', 'dsh-profile-migration-20261230');
const HOME = resolve(BASE, 'home');
const DEST = resolve(HOME, 'profiles', 'desktop-isolated');
const BACKUP = resolve(process.env.DSH_PROFILE_BACKUP ?? resolve(ROOT, 'backups', 'BASELINE-20261229-01', 'profile-desktop'));
const CANDIDATE = resolve(process.env.DSH_CANDIDATE_DIR ?? resolve(ROOT, 'var', 'dsh-0.4.0-rc.2-candidate'));
const PKG = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
const BIN = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const NODE_EXE = process.env.DSH_CANDIDATE_NODE ?? 'D:/deepseek harness/DeepSeek Harness.exe';
const PROFILE = 'desktop-isolated';

function fail(message) {
  console.error(message);
  process.exit(2);
}
for (const p of [BACKUP, PKG, BIN]) if (!existsSync(p)) fail(`required input missing: ${p}`);
const candidatePkg = JSON.parse(readFileSync(PKG, 'utf8'));
if (candidatePkg.name !== '@deepseek-ai/dsh' || candidatePkg.version !== '0.4.0-rc.2') {
  fail(`Expected isolated @deepseek-ai/dsh@0.4.0-rc.2, got ${candidatePkg.name}@${candidatePkg.version}`);
}

function treeDigest(dir) {
  const rows = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const q = join(d, e.name);
      if (e.isDirectory()) walk(q);
      else rows.push(q);
    }
  };
  walk(dir);
  const whole = createHash('sha256');
  let bytes = 0;
  for (const q of rows) {
    const b = readFileSync(q);
    bytes += b.length;
    const rel = relative(dir, q).split(sep).join('/');
    whole.update(rel);
    whole.update('\0');
    whole.update(createHash('sha256').update(b).digest());
    whole.update('\n');
  }
  return { files: rows.length, bytes, sha256: whole.digest('hex') };
}

const startedAt = new Date().toISOString();
const source = treeDigest(BACKUP);

// Remove only this script's own ignored probe directory.
rmSync(BASE, { recursive: true, force: true });
mkdirSync(join(HOME, 'profiles'), { recursive: true });
cpSync(BACKUP, DEST, { recursive: true });
const copyBefore = treeDigest(DEST);

const childEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: HOME };
delete childEnv.NODE_OPTIONS;
const nodeVersionRes = spawnSync(NODE_EXE, ['-p', 'process.versions.node'], {
  cwd: ROOT, env: childEnv, encoding: 'utf8', timeout: 30000, windowsHide: true,
});
if (nodeVersionRes.status !== 0) fail(`cannot get candidate-compatible Node version: ${nodeVersionRes.error ?? nodeVersionRes.stderr}`);
const candidateNode = String(nodeVersionRes.stdout).trim();

const run = spawnSync(NODE_EXE, [BIN, '--profile', PROFILE, '--dump-config'], {
  cwd: ROOT,
  env: childEnv,
  encoding: 'utf8',
  timeout: 120000,
  maxBuffer: 64 * 1024 * 1024,
  windowsHide: true,
});
const stdout = String(run.stdout ?? '');
const stderr = String(run.stderr ?? '');
const outPath = join(BASE, 'candidate-dump-config.out');
const errPath = join(BASE, 'candidate-dump-config.err');
writeFileSync(outPath, stdout, 'utf8');
writeFileSync(errPath, stderr, 'utf8');
// The raw dump is local-only working evidence and may echo a workstation user path.
// Keep byte-exact hashes above, but make the copies suitable for the audit archive.
const redactLocalUserPaths = (text) => text.replace(/[A-Za-z]:[\\/]Users[\\/][^\\/\s"']+/gi, 'C:\\Users\\<redacted>');
const archivedStdout = redactLocalUserPaths(stdout);
const archivedStderr = redactLocalUserPaths(stderr);
writeFileSync(join(BASE, 'candidate-dump-config.redacted.out'), archivedStdout, 'utf8');
writeFileSync(join(BASE, 'candidate-dump-config.redacted.err'), archivedStderr, 'utf8');
const copyAfter = treeDigest(DEST);
const skippedBundles = [...new Set([...stderr.matchAll(/skipping profile bundle "([^"]+)"/g)].map((m) => m[1]))].sort();
const missingPatchEntries = [...new Set([...stderr.matchAll(/patch: entry "([^"]+)" not found/g)].map((m) => m[1]))].sort();
const timedOut = Boolean(run.error && run.error.code === 'ETIMEDOUT');
const exitCode = run.status;
const status = timedOut || exitCode !== 0
  ? 'CANDIDATE_CONFIG_LOAD_FAILED_OR_TIMED_OUT'
  : (skippedBundles.length || missingPatchEntries.length
    ? 'PARTIAL_CONFIG_LOAD_WITH_SKIPPED_INCOMPATIBLE_BUNDLES'
    : 'CONFIG_LOAD_CLEAN');

const summary = {
  schema: 'armywan.dsh-profile-migration-probe.v1',
  status,
  migration_ready: false,
  observed_at: new Date().toISOString(),
  started_at: startedAt,
  scope: 'isolated_config_load_only_not_live_cutover',
  candidate: { package: candidatePkg.name, version: candidatePkg.version, node: candidateNode, profile_name: PROFILE },
  source_profile: { path: 'backups/BASELINE-20261229-01/profile-desktop', ...source },
  isolated_profile: {
    path: 'var/dsh-profile-migration-20261230/home/profiles/desktop-isolated',
    copied_files: copyBefore.files,
    copied_bytes: copyBefore.bytes,
    source_copy_digests_match: source.sha256 === copyBefore.sha256,
    before_run_sha256: copyBefore.sha256,
    after_run_sha256: copyAfter.sha256,
    unchanged_by_dump_config: copyBefore.sha256 === copyAfter.sha256,
  },
  process: {
    exit_code: exitCode,
    signal: run.signal ?? null,
    timed_out: timedOut,
    error: run.error ? String(run.error.message ?? run.error) : null,
    stdout_bytes: Buffer.byteLength(stdout),
    stderr_bytes: Buffer.byteLength(stderr),
    stdout_lines: stdout.split('\n').length - 1,
    stderr_lines: stderr.split('\n').length - 1,
  },
  skipped_bundle_count: skippedBundles.length,
  skipped_bundles: skippedBundles,
  missing_patch_entries: missingPatchEntries,
  artifacts: {
    stdout: 'var/dsh-profile-migration-20261230/candidate-dump-config.out',
    stderr: 'var/dsh-profile-migration-20261230/candidate-dump-config.err',
    stdout_sha256: createHash('sha256').update(stdout).digest('hex'),
    stderr_sha256: createHash('sha256').update(stderr).digest('hex'),
  },
  archived_artifacts: {
    note: 'Redacted archive copies replace local user-home paths with C:\\Users\\<redacted>. The byte-exact raw dump is retained only in ignored var/. Original hashes are in artifacts above; these hashes describe the redacted copies.',
    stdout: 'var/dsh-profile-migration-20261230/candidate-dump-config.redacted.out',
    stderr: 'var/dsh-profile-migration-20261230/candidate-dump-config.redacted.err',
    stdout_sha256: createHash('sha256').update(archivedStdout).digest('hex'),
    stderr_sha256: createHash('sha256').update(archivedStderr).digest('hex'),
  },
  interpretation: 'The candidate was invoked only to dump config against a copy of the baseline backup under an isolated DSH_HOME. A zero exit with warnings is a partial load observation, not a working migrated desktop: the listed bundles were skipped and patch entries were missing. No live profile was edited, no desktop app was launched as a migration, and no real model/task result was validated.',
};
writeFileSync(join(BASE, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ status, exit: exitCode, timedOut, skipped: skippedBundles, missing: missingPatchEntries, files: copyBefore.files, bytes: copyBefore.bytes, source_copy_digests_match: summary.isolated_profile.source_copy_digests_match, unchanged: summary.isolated_profile.unchanged_by_dump_config }, null, 2));
