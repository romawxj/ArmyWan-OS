#!/usr/bin/env node
/**
 * Real task used for RQ-301: fix invalid `createdAt` handling in
 * packages/manual-delivery/index.mjs and add its regression test.
 *
 * The benchmark does not edit code. It replays the two discovery strategies
 * used before that change and counts complete source files loaded into an
 * engineer's working context, bytes read, and wall-clock time.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { queryGraphWithFallback, resolveCbmBinary } from '../packages/codebase-memory/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TASK = {
  id: 'RQ-301-real-change-invalid-createdAt',
  description: '修复 createManualWorkOrder / newWorkOrderId 对非法 createdAt 抛出 RangeError 而非 CREATED_AT_INVALID，并补回归测试',
  symbol: 'createManualWorkOrder',
  baseline_query: 'createdAt',
  test_file: 'tests/manual-delivery.test.mjs',
};

const round = (value) => Number(value.toFixed(2));

function readFiles(relativeFiles) {
  const started = performance.now();
  let bytes = 0;
  const loaded = [];
  for (const file of relativeFiles) {
    const full = path.join(ROOT, file);
    const text = fs.readFileSync(full, 'utf8');
    bytes += Buffer.byteLength(text, 'utf8');
    loaded.push({ file, bytes: Buffer.byteLength(text, 'utf8'), lines: text.split(/\r?\n/).length });
  }
  return {
    files: loaded,
    bytes_read: bytes,
    estimated_tokens: Math.ceil(bytes / 4),
    read_ms: round(performance.now() - started),
    estimation_note: 'Estimated tokens = UTF-8 bytes / 4 (same proxy for both strategies, not a provider bill).',
  };
}

function baselineWorkflow() {
  let started = performance.now();
  let output = '';
  try {
    output = execFileSync('git', ['grep', '-l', '-F', '--', TASK.baseline_query], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
    });
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  const matches = [...new Set(output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))]
    .map((file) => file.replaceAll('\\', '/'))
    .sort();
  const discovery_ms = round(performance.now() - started);
  started = performance.now();
  const reads = readFiles(matches);
  return {
    strategy: 'git-grep then read every matching file (no graph)',
    discovery_command: `git grep -l -F -- ${TASK.baseline_query}`,
    discovery_ms,
    ...reads,
    file_count: reads.files.length,
    total_ms: round(discovery_ms + reads.read_ms),
  };
}

function graphWorkflow() {
  const started = performance.now();
  const lookup = queryGraphWithFallback({
    symbol: TASK.symbol,
    project: 'armywan-os',
    repoRoot: ROOT,
    binaryPath: resolveCbmBinary(),
    limit: 5,
  });
  const query_ms = round(performance.now() - started);
  if (lookup.mode !== 'graph') {
    throw new Error(`graph lookup fell back (${lookup.reason}); start CBM and run the index before benchmarking`);
  }
  const symbolRow = lookup.results.find((row) => row.name === TASK.symbol);
  if (!symbolRow?.file) throw new Error(`graph result did not include ${TASK.symbol}`);
  const connectedFiles = [...new Set((symbolRow.connected ?? []).filter((item) => /[\\/]/.test(item)))].sort();
  const graphReads = [symbolRow.file, ...connectedFiles.filter((file) => file === TASK.test_file)];
  const targets = [...new Set(graphReads)];
  const reads = readFiles(targets);
  return {
    strategy: 'codebase-memory search_graph with connected callers/tests, then read edit site and its regression test',
    query: {
      tool: 'search_graph',
      project: 'armywan-os',
      symbol: TASK.symbol,
      result_file: symbolRow.file,
      lines: symbolRow.lines,
      connected: symbolRow.connected ?? [],
      connected_files: connectedFiles,
    },
    query_ms,
    ...reads,
    file_count: reads.files.length,
    total_ms: round(query_ms + reads.read_ms),
  };
}

const baseline = baselineWorkflow();
const graph = graphWorkflow();
const reduction = (from, to) => round(((from - to) / from) * 100);
const report = {
  schema: 'armywan.codebase-memory-benchmark.v1',
  generated_at: new Date().toISOString(),
  repo_commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
  task: TASK,
  baseline,
  graph,
  comparison: {
    files_without_graph: baseline.file_count,
    files_with_graph: graph.file_count,
    files_saved: baseline.file_count - graph.file_count,
    files_reduction_percent: reduction(baseline.file_count, graph.file_count),
    bytes_read_without_graph: baseline.bytes_read,
    bytes_read_with_graph: graph.bytes_read,
    bytes_reduction_percent: reduction(baseline.bytes_read, graph.bytes_read),
    estimated_tokens_without_graph: baseline.estimated_tokens,
    estimated_tokens_with_graph: graph.estimated_tokens,
    estimated_token_reduction_percent: reduction(baseline.estimated_tokens, graph.estimated_tokens),
    wall_time_ms_without_graph: baseline.total_ms,
    wall_time_ms_with_graph: graph.total_ms,
    wall_time_delta_ms: round(graph.total_ms - baseline.total_ms),
    target_files_reduction_percent: 50,
    target_met: reduction(baseline.file_count, graph.file_count) >= 50,
    latency_note: 'Wall time includes spawning the local CBM CLI. On this small repository the graph query costs more wall time than git grep; the measured win is fewer files and bytes loaded. Reuse a warm daemon and persist the index for repeated larger tasks.',
  },
};

const at = process.argv.indexOf('--json-out');
if (at >= 0 && process.argv[at + 1]) {
  const out = path.resolve(ROOT, process.argv[at + 1]);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
console.log(`RQ-301 graph benchmark (${report.task.id})`);
console.log(`without graph: ${baseline.file_count} files, ${baseline.bytes_read} bytes, ${baseline.total_ms} ms`);
console.log(`with graph:    ${graph.file_count} files, ${graph.bytes_read} bytes, ${graph.total_ms} ms (query ${graph.query_ms} ms)`);
console.log(`file reduction: ${report.comparison.files_reduction_percent}% (target >=50%: ${report.comparison.target_met ? 'PASS' : 'FAIL'})`);
