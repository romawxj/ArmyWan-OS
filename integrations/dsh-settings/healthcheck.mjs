#!/usr/bin/env node
/**
 * Fail-closed DSH settings readiness gate.
 *
 * Usage:
 *   node integrations/dsh-settings/healthcheck.mjs [--json-out <path>] [--refresh-derived-status]
 *
 * An exit code of 1 means at least one gate is BLOCKED. A clean exit is not
 * production approval: production_dispatch_allowed is always false here.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HERE, ROOT, derivedStatusFiles, evaluateHealth, readYaml, writeJsonFile,
} from './lib.mjs';

const args = process.argv.slice(2);
const jsonOutAt = args.indexOf('--json-out');
if (args.includes('--refresh-derived-status')) {
  const files = derivedStatusFiles();
  for (const name of ['account-status.json', 'mcp-status.json', 'bundle-status.json', 'patch-status.json']) {
    writeJsonFile(resolve(HERE, name), files[name]);
  }
  if (!existsSync(resolve(HERE, 'effective-settings-fingerprint.json'))) {
    writeJsonFile(resolve(HERE, 'effective-settings-fingerprint.json'), files['effective-settings-fingerprint.json']);
  }
}
let report;
try {
  report = evaluateHealth({
    contract: readYaml('settings-contract.yaml'),
    requirements: readYaml('required-capabilities.yaml'),
  });
} catch (error) {
  const fail = {
    schema: 'armywan.dsh-settings-health.v1',
    generated_at: new Date().toISOString(),
    overall_status: 'ERROR_FAIL_CLOSED',
    migration_ready: false,
    production_dispatch_allowed: false,
    error: error.message,
  };
  if (jsonOutAt >= 0 && args[jsonOutAt + 1]) writeJsonFile(resolve(ROOT, args[jsonOutAt + 1]), fail);
  console.error(JSON.stringify(fail, null, 2));
  process.exit(1);
}
if (jsonOutAt >= 0 && args[jsonOutAt + 1]) writeJsonFile(resolve(ROOT, args[jsonOutAt + 1]), report);
console.log(`ArmyWan DSH settings health: ${report.overall_status}`);
console.log(`migration_ready=${report.migration_ready} production_dispatch_allowed=${report.production_dispatch_allowed}`);
for (const g of report.gates) console.log(`${g.status === 'PASS' ? 'PASS' : 'BLOCKED'} ${g.id}${g.reason ? ` — ${g.reason}` : ''}`);
if (args.includes('--json')) console.log(JSON.stringify(report, null, 2));
process.exitCode = report.migration_ready ? 0 : 1;
