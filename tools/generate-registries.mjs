#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative } from 'node:path';
import { parseDocument } from 'yaml';
import { sha256Hex } from '../core/canonical.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = [
  'governance/registries/approval-matrix.yaml',
  'governance/registries/rule-registry.yaml',
  'governance/lifecycle/lifecycle.yaml',
  'workflows/workflow-registry.yaml',
  'workflows/business-growth.yaml',
  'skills/skills-registry.yaml',
  'integrations/integrations-registry.yaml',
  'compatibility/dsh.yaml',
];
const OUTPUT = 'governance/registries/registry.lock.json';

export function parseYamlFile(rel, root = ROOT) {
  const doc = parseDocument(readFileSync(resolve(root, rel), 'utf8'));
  if (doc.errors.length) throw new Error(`${rel}: invalid YAML: ${doc.errors[0].message}`);
  return doc.toJS();
}

export function buildLock(root = ROOT) {
  const sources = {};
  const parsed = {};
  for (const rel of SOURCES) {
    const text = readFileSync(resolve(root, rel), 'utf8');
    sources[rel] = sha256Hex(Buffer.from(text, 'utf8'));
    parsed[rel] = parseYamlFile(rel, root);
  }
  const rules = parsed['governance/registries/rule-registry.yaml'].rules;
  const ids = new Set();
  for (const r of rules) {
    if (!r.id || ids.has(r.id)) throw new Error(`duplicate or missing rule id: ${r.id}`);
    ids.add(r.id);
  }
  const actions = parsed['governance/registries/approval-matrix.yaml'].actions;
  return {
    schema: 'armywan.registry-lock.v1', generated_by: 'tools/generate-registries.mjs',
    policy: 'generated from declared YAML sources; do not hand edit',
    sources, counts: { rules: rules.length, approval_actions: Object.keys(actions).length, workflows: parsed['workflows/workflow-registry.yaml'].workflows.length, skills: parsed['skills/skills-registry.yaml'].skills.length, integrations: parsed['integrations/integrations-registry.yaml'].integrations.length },
  };
}

export function lockMatches(root = ROOT) {
  const out = resolve(root, OUTPUT);
  if (!existsSync(out)) return { ok: false, reason: 'registry.lock.json missing' };
  const committed = JSON.parse(readFileSync(out, 'utf8'));
  const current = buildLock(root);
  return { ok: committed.sources && JSON.stringify(committed.sources) === JSON.stringify(current.sources), current, committed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lock = buildLock();
  writeFileSync(resolve(ROOT, OUTPUT), JSON.stringify(lock, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ ok: true, output: OUTPUT, counts: lock.counts }));
}
