#!/usr/bin/env node
/**
 * Disposable rollback drill for the isolated DSH profile migration.
 *
 * This proves bytes can be restored from the pre-upgrade snapshot after a
 * simulated partial upgrade. It does NOT prove the old desktop runtime can
 * reopen the restored copy, that live cutover happened, or that rc.2 is ready.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { join, resolve, relative, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const BASE = resolve(ROOT, 'var', 'dsh-profile-migration-20261230');
const SNAP = resolve(BASE, 'pre-upgrade-snapshot');
const DRILL_HOME = resolve(ROOT, 'var', 'dsh-profile-rollback-drill-20261230', 'home');
const DRILL_PROFILE = join(DRILL_HOME, 'profiles', 'desktop-isolated');
const CANDIDATE = resolve(ROOT, 'var', 'dsh-0.4.0-rc.2-candidate');
const BIN = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const NODE_EXE = process.env.DSH_CANDIDATE_NODE ?? 'D:/deepseek harness/DeepSeek Harness.exe';
const OUT = resolve(ROOT, 'evidence', 'dsh-settings-20261230', 'rollback-drill.json');

function digest(dir) {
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
    whole.update(relative(dir, q).split(sep).join('/'));
    whole.update('\0');
    whole.update(createHash('sha256').update(b).digest());
    whole.update('\n');
  }
  return { files: rows.length, bytes, sha256: whole.digest('hex') };
}

if (!existsSync(SNAP) || !existsSync(BIN)) throw new Error('snapshot or candidate is missing');
if (!NODE_EXE || !existsSync(NODE_EXE)) throw new Error(`candidate Node executable missing: ${NODE_EXE}`);
const startedAt = new Date().toISOString();
const snapshot = digest(SNAP);
rmSync(DRILL_HOME, { recursive: true, force: true });
mkdirSync(join(DRILL_HOME, 'profiles'), { recursive: true });
cpSync(SNAP, DRILL_PROFILE, { recursive: true });
const copied = digest(DRILL_PROFILE);
if (copied.sha256 !== snapshot.sha256) throw new Error('copy does not match pre-upgrade snapshot');

// Simulate a failed upgrade that leaves invalid package metadata and removes
// the patch file. Only the disposable drill directory is touched.
const qwen = join(DRILL_PROFILE, 'node_modules', '@dsh-gis', 'dsh-qwen-image-generate', 'package.json');
if (!existsSync(qwen)) throw new Error('expected qwen package missing in drill copy');
writeFileSync(qwen, '{"name":"partial-upgrade-drill"}\n', 'utf8');
rmSync(join(DRILL_PROFILE, 'cordis.patch.yml'));
const damaged = digest(DRILL_PROFILE);
if (damaged.sha256 === snapshot.sha256) throw new Error('simulated damage did not change digest');

// Restore by replacing the disposable profile from the snapshot, then compare.
rmSync(DRILL_PROFILE, { recursive: true, force: true });
cpSync(SNAP, DRILL_PROFILE, { recursive: true });
const restored = digest(DRILL_PROFILE);
if (restored.sha256 !== snapshot.sha256) throw new Error('restored tree does not match snapshot');

const child = spawnSync(NODE_EXE, [BIN, '--profile', 'desktop-isolated', '--dump-config'], {
  cwd: ROOT,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: DRILL_HOME },
  encoding: 'utf8', timeout: 120000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
});
const stderr = String(child.stderr || '');
const skipped = [...stderr.matchAll(/skipping profile bundle "([^"]+)"/g)].map((m) => m[1]).sort();
const missing = [...stderr.matchAll(/patch: entry "([^"]+)" not found/g)].map((m) => m[1]).sort();
const expectedSkipped = [
  '@crosery/dsh-viewer', '@deepseek-ai/dsh-client-ui-sidechat',
  '@deepseek-ai/dsh-desktop-host', '@deepseek-ai/dsh-wecom',
  '@dsh-gis/dsh-qwen-image-generate', 'dsh-blender-mcp',
].sort();
const expectedMissing = ['deep-view', 'dot', 'dot-attribution'].sort();
const recovered = child.status === 0 && restored.sha256 === snapshot.sha256
  && JSON.stringify(skipped) === JSON.stringify(expectedSkipped)
  && JSON.stringify(missing) === JSON.stringify(expectedMissing);
const report = {
  schema: 'armywan.dsh-profile-rollback-drill.v1',
  started_at: startedAt,
  completed_at: new Date().toISOString(),
  status: recovered ? 'PASS_RESTORE_FROM_PRE_UPGRADE_SNAPSHOT_SIMULATED_PARTIAL_UPGRADE' : 'FAIL',
  migration_ready: false,
  scope: 'Disposable copy under ignored var/dsh-profile-rollback-drill-20261230 only; pre-upgrade snapshot, baseline backup and live profile untouched.',
  snapshot: { path: 'var/dsh-profile-migration-20261230/pre-upgrade-snapshot', ...snapshot },
  cleanup_scope: 'isolated desktop-isolated profile in var only',
  simulated_failure: { changed_file: 'node_modules/@dsh-gis/dsh-qwen-image-generate/package.json', removed_file: 'cordis.patch.yml', damaged_digest: damaged.sha256 },
  restored: { ...restored, digest_matches_snapshot: restored.sha256 === snapshot.sha256 },
  candidate_config_dump_after_restore: { exit_code: child.status, timed_out: child.error?.code === 'ETIMEDOUT', skipped_bundles: skipped, missing_patch_entries: missing },
  interpretation: 'Bytes and relative paths of the pre-upgrade snapshot were restored exactly after a simulated partial upgrade. With the rc.2 candidate, the restored pre-upgrade state still emits six skipped bundles and three missing patch warnings; this is not rc.2-ready. Old desktop runtime handback/live rollback was not exercised.',
  live_profile_modified: false,
  old_runtime_started: false,
  old_runtime_verified: false,
};
mkdirSync(resolve(OUT, '..'), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ status: report.status, snapshot: snapshot.sha256, restored: restored.sha256, skipped: skipped.length, missing: missing.length, exit_code: child.status }));
if (!recovered) process.exit(1);
