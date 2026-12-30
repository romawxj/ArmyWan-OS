#!/usr/bin/env node
/** Materialize the non-secret DSH settings status JSON files from their YAML sources. */
import { resolve } from 'node:path';
import { HERE, derivedStatusFiles, writeJsonFile } from '../integrations/dsh-settings/lib.mjs';

const files = derivedStatusFiles();
for (const name of ['account-status.json', 'mcp-status.json', 'bundle-status.json', 'patch-status.json', 'effective-settings-fingerprint.json']) {
  writeJsonFile(resolve(HERE, name), files[name]);
  console.log(`WROTE ${name}`);
}
