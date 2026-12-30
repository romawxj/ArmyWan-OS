#!/usr/bin/env node
/**
 * Check the final-requirements staging contracts without enabling production.
 * Exit 0 means only "the declarative control plane is internally consistent";
 * it does not mean ready=true. Use --require-ready for a release gate.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REQUIRED_FINAL_FILES, ROOT, evaluateFinalRequirements, readControlDocs } from '../integrations/stage-control/control-plane.mjs';

const report = evaluateFinalRequirements();
const docs = readControlDocs();
let commit = 'NOT_COLLECTED';
let workingTree = 'NOT_COLLECTED';
try {
  commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  workingTree = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim() ? 'DIRTY_BASE_COMMIT_OBSERVED' : 'CLEAN';
} catch {
  // The report itself records when provenance could not be collected.
}
report.subject = {
  armywan_commit: commit,
  working_tree: workingTree,
  environment: report.environment,
  profile_id: docs.settingsFingerprint.profile_id ?? 'NOT_COLLECTED',
  observed_dsh: docs.settingsFingerprint.observed_dsh ?? 'NOT_COLLECTED',
  settings_fingerprint: docs.settingsFingerprint.settings_fingerprint ?? 'NOT_COLLECTED',
};
report.input_sha256 = Object.fromEntries(REQUIRED_FINAL_FILES.map((p) => {
  const bytes = readFileSync(join(ROOT, p));
  return [p, createHash('sha256').update(bytes).digest('hex')];
}));
const outAt = process.argv.indexOf('--json-out');
if (outAt >= 0 && process.argv[outAt + 1]) {
  writeFileSync(resolve(ROOT, process.argv[outAt + 1]), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
console.log(`final-requirements: configuration_valid=${report.configuration_valid} ready=${report.ready} verdict=${report.verdict}`);
console.log(`release: production_dispatch=${report.release.production_dispatch_allowed} migration_ready=${report.release.migration_ready} external_publish=${report.release.external_publish_allowed} paid_action=${report.release.paid_action_allowed}`);
console.log(`operator-mode: manual_publish=${report.operator_modes.manual_publish.status} (accounts_required=${report.operator_modes.manual_publish.account_information_required}, system_publishes=${report.operator_modes.manual_publish.system_publishes}); automated_publish=${report.operator_modes.automated_publish.status}`);
for (const e of report.invariant_errors) console.log(`INVARIANT_ERROR ${e}`);
for (const b of report.blockers) console.log(`BLOCKER ${b}`);
const requireReady = process.argv.includes('--require-ready');
process.exitCode = (!report.configuration_valid || (requireReady && !report.ready)) ? 1 : 0;
