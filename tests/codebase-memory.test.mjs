import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import {
  CODEBASE_MEMORY_TOOLS,
  CODEBASE_MEMORY_VERSION,
  fallbackTextSearch,
  normalizeSearchResults,
  queryGraphWithFallback,
} from '../packages/codebase-memory/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function tempRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-cbm-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'sample.mjs'),
    'export const other = 1;\nexport function lonelySymbol() {\n  return other + 1;\n}\n', 'utf8');
  fs.writeFileSync(path.join(root, 'src', 'notes.md'), 'nothing to see here\n', 'utf8');
  return root;
}

test('codebase-memory registry registers all 17 tools, upstream commit and local-only index', () => {
  const registry = YAML.parse(fs.readFileSync(path.join(ROOT, 'integrations/codebase-memory/registry.yaml'), 'utf8'));
  assert.equal(registry.source.version, CODEBASE_MEMORY_VERSION);
  assert.match(registry.source.upstream_commit, /^[a-f0-9]{40}$/);
  assert.equal(registry.mcp.tool_count, 17);
  assert.deepEqual(registry.mcp.tools, [...CODEBASE_MEMORY_TOOLS]);
  assert.equal(registry.mcp.transport, 'stdio');
  assert.equal(registry.index.persistence_in_repo, false);
  assert.equal(registry.index.gitignored, true);
  assert.equal(registry.privacy.external_writes, false);
});

test('fallback case 1: missing binary degrades to local text search without throwing', () => {
  const root = tempRepo();
  try {
    const missing = path.join(root, 'missing-codebase-memory-mcp.exe');
    const out = queryGraphWithFallback({ symbol: 'lonelySymbol', repoRoot: root, binaryPath: missing, limit: 5 });
    assert.equal(out.mode, 'fallback');
    assert.equal(out.reason, 'binary-missing');
    assert.equal(out.results.length, 1);
    assert.equal(out.results[0].file, 'src/sample.mjs');
    assert.equal(out.results[0].line, 2);
    assert.match(out.results[0].text, /lonelySymbol/);
    assert.equal(out.fallback.scanned_files, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fallback case 2: empty graph result degrades to local text search', () => {
  const root = tempRepo();
  try {
    const out = queryGraphWithFallback({
      symbol: 'lonelySymbol',
      repoRoot: root,
      binaryPath: process.execPath,
      runSearch: () => ({ project: 'armywan-os', symbol: 'lonelySymbol', total: 0, results: [] }),
      limit: 3,
    });
    assert.equal(out.mode, 'fallback');
    assert.equal(out.reason, 'graph-empty');
    assert.equal(out.results[0].file, 'src/sample.mjs');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fallback case 3: a broken or timed-out graph query degrades with diagnostic detail', () => {
  const root = tempRepo();
  try {
    const out = queryGraphWithFallback({
      symbol: 'lonelySymbol',
      repoRoot: root,
      binaryPath: process.execPath,
      runSearch: () => { throw new Error('CBM_TIMEOUT: simulated'); },
    });
    assert.equal(out.mode, 'fallback');
    assert.equal(out.reason, 'graph-query-failed');
    assert.match(out.detail, /CBM_TIMEOUT/);
    assert.equal(out.results.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('graph hit returns structured symbol rows and never touches fallback', () => {
  const out = queryGraphWithFallback({
    symbol: 'createManualWorkOrder',
    repoRoot: ROOT,
    binaryPath: process.execPath,
    runSearch: () => ({
      project: 'armywan-os',
      symbol: 'createManualWorkOrder',
      total: 1,
      results: [{ name: 'createManualWorkOrder', file: 'packages/manual-delivery/index.mjs', lines: '36-144', connected: ['tests/manual-delivery.test.mjs'] }],
    }),
    fallback: () => { throw new Error('fallback must not run on graph hit'); },
  });
  assert.equal(out.mode, 'graph');
  assert.equal(out.reason, null);
  assert.equal(out.results[0].file, 'packages/manual-delivery/index.mjs');
  assert.deepEqual(out.results[0].connected, ['tests/manual-delivery.test.mjs']);
});

test('search_graph grouped and connected JSON is normalized with file and caller context', () => {
  const results = normalizeSearchResults({
    cols: ['name', 'label', 'lines', 'in', 'out', 'connected'],
    groups: [{
      qn_prefix: 'armywan-os.packages.manual-delivery',
      file: 'packages/manual-delivery/index.mjs',
      rows: [['createManualWorkOrder', 'Function', '36-144', 3, 10, ['createPortalServer', 'tools/steward.mjs', 'tests/manual-delivery.test.mjs']]],
    }],
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].qualifiedName, 'armywan-os.packages.manual-delivery.createManualWorkOrder');
  assert.equal(results[0].file, 'packages/manual-delivery/index.mjs');
  assert.equal(results[0].lines, '36-144');
  assert.equal(results[0].in, 3);
  assert.equal(results[0].connected.length, 3);
});

test('fallback search is bounded, deterministic and returns no false positives', () => {
  const root = tempRepo();
  try {
    const hit = fallbackTextSearch({ symbol: 'lonelySymbol', repoRoot: root, limit: 1 });
    assert.equal(hit.matches.length, 1);
    assert.equal(hit.scanned_files, 2);
    const miss = fallbackTextSearch({ symbol: 'notInThisRepository', repoRoot: root });
    assert.deepEqual(miss.matches, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
