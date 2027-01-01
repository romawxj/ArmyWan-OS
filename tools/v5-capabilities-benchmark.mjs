#!/usr/bin/env node
// v5 Phase 1 — measured codebase-memory benchmark (replaces the v3 98.4% estimate).
//
// What is real here:
//   * the installed, pinned codebase-memory-mcp binary (0.13.0) and the indexed
//     armywan-os graph (project index is outside git; no repo artifact written);
//   * a real `query` through the repo's own wrapper for createManualWorkOrder;
//   * a real `trace` through the same wrapper;
//   * an actual read of every git-tracked text file in E:\ArmyWan for the
//     full-repo baseline, versus actually reading only the files the graph
//     query names (target file + connected files that exist on disk).
//
// Timing is measured with hrtime; it is reported honestly. File count is the
// gate (<= 50% of full-repo read); wall-clock is not claimed to be faster.
//
// Run:
//   node tools/v5-capabilities-benchmark.mjs
//   node tools/v5-capabilities-benchmark.mjs --iterations 9 --out evidence/v5/phase1/codebase-memory

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
export const REPO_ROOT = resolve(dirname(SELF), '..');
export const DEFAULT_OUT = join(REPO_ROOT, 'evidence', 'v5', 'phase1', 'codebase-memory');
export const SYMBOL = 'createManualWorkOrder';
const FIX_TASK = {
  id: 'v3-rq-301-fix',
  description: 'Fix invalid createdAt handling in createManualWorkOrder and add a regression test (a real, already-landed founder-facing change documented in docs/v3/rq-301.md).',
  expected_files: ['packages/manual-delivery/index.mjs', 'tests/manual-delivery.test.mjs'],
};

function nowMs() {
  return Number(process.hrtime.bigint() / 1000n) / 1000;
}
function round(n, digits = 2) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
function rel(p) {
  return relative(REPO_ROOT, p).split(sep).join('/');
}
function parseJsonOutput(stdout) {
  const text = String(stdout ?? '').replace(/^\uFEFF/, '').trim();
  try { return JSON.parse(text); } catch { return null; }
}

function trackedFiles() {
  const r = spawnSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${r.stderr || r.error}`);
  return r.stdout.split('\0').filter(Boolean);
}

function readTextFiles(files) {
  const read = [];
  const skippedMissing = [];
  const skippedBinary = [];
  let bytes = 0;
  let lines = 0;
  let checksum = 0;
  for (const f of files) {
    const abs = resolve(REPO_ROOT, f);
    if (!existsSync(abs)) { skippedMissing.push(f); continue; }
    const buf = readFileSync(abs);
    let binary = false;
    const probe = Math.min(buf.length, 8192);
    for (let i = 0; i < probe; i++) if (buf[i] === 0) { binary = true; break; }
    if (binary) { skippedBinary.push(f); continue; }
    read.push(f);
    bytes += buf.length;
    for (let i = 0; i < buf.length; i++) if (buf[i] === 10) lines++;
    checksum = (checksum + buf.length + (buf[0] ?? 0) + (buf[buf.length - 1] ?? 0)) >>> 0;
  }
  return { read, skippedMissing, skippedBinary, bytes, lines, checksum };
}

function runWrapper(args) {
  const started = nowMs();
  const r = spawnSync(process.execPath, ['tools/codebase-memory.mjs', ...args], {
    cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60000,
  });
  const wall = nowMs() - started;
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', wall_ms: wall };
}

function runFullRepoRead() {
  const files = trackedFiles();
  const t0 = nowMs();
  const info = readTextFiles(files);
  const elapsed = nowMs() - t0;
  return { tracked: files.length, ...info, elapsed_ms: elapsed };
}

function graphReadSet(queryPayload) {
  const results = Array.isArray(queryPayload?.results) ? queryPayload.results : [];
  if (results.length !== 1) throw new Error(`expected exactly one graph result for ${SYMBOL}, got ${results.length}`);
  const r = results[0];
  const candidates = [r.file, ...(Array.isArray(r.connected) ? r.connected : [])].filter((x) => typeof x === 'string');
  const fileSet = new Set();
  for (const c of candidates) {
    if (isAbsolute(c) || c.includes('..')) continue;
    const abs = resolve(REPO_ROOT, c);
    if (!abs.startsWith(REPO_ROOT + sep)) continue;
    if (existsSync(abs) && statSync(abs).isFile()) fileSet.add(rel(abs));
  }
  return { result: r, files: [...fileSet].sort() };
}

export function runBenchmark({ out = DEFAULT_OUT, iterations = 7, symbol = SYMBOL } = {}) {
  mkdirSync(out, { recursive: true });
  const startedAt = new Date().toISOString();

  // --- pin / binary facts (from the installed binary itself) ----------------
  const versionRun = spawnSync(join(process.env.LOCALAPPDATA || '', 'Programs', 'codebase-memory-mcp', 'codebase-memory-mcp.exe'), ['--version'], { encoding: 'utf8' });
  const versionText = (versionRun.stdout || versionRun.stderr || '').trim();
  const versionMatch = /codebase-memory-mcp\s+([0-9.]+)/.exec(versionText);
  if (!versionMatch) throw new Error(`could not read CBM version from installed binary: ${versionText || versionRun.error}`);
  const version = versionMatch[1];

  // --- warm the page cache / graph once -------------------------------------
  runFullRepoRead();
  runWrapper(['query', symbol]);

  // --- full-repo read: every git-tracked text file, actually read -----------
  const fullRuns = [];
  for (let i = 0; i < iterations; i++) fullRuns.push(runFullRepoRead());
  const fullFirst = fullRuns[0];
  if (!fullRuns.every((r) => r.tracked === fullFirst.tracked && r.read.length === fullFirst.read.length && r.bytes === fullFirst.bytes)) {
    throw new Error('full-repo file set changed during benchmark; re-run on a quiescent tree');
  }

  // --- graph-guided read: real wrapper query + read only named files --------
  const graphRuns = [];
  let lastQuery = null;
  for (let i = 0; i < iterations; i++) {
    const q = runWrapper(['query', symbol]);
    const payload = parseJsonOutput(q.stdout);
    if (!payload) throw new Error(`query did not return JSON: ${q.stdout.slice(0, 200)} ${q.stderr.slice(0, 200)}`);
    if (payload.mode !== 'graph') throw new Error(`graph unavailable (mode=${payload.mode}, reason=${payload.reason}); benchmark refuses fallback timing`);
    const set = graphReadSet(payload);
    let bytes = 0;
    const tRead0 = nowMs();
    for (const f of set.files) bytes += readFileSync(resolve(REPO_ROOT, f)).length;
    const readMs = nowMs() - tRead0;
    graphRuns.push({
      iteration: i + 1,
      wall_ms: round(q.wall_ms),
      wrapper_reported_elapsed_ms: payload.elapsed_ms ?? null,
      read_ms: round(readMs, 3),
      files: set.files,
      bytes,
    });
    lastQuery = payload;
  }
  const graphSet = graphReadSet(lastQuery);
  const graphBytes = graphRuns[0].bytes;
  if (!graphRuns.every((r) => r.bytes === graphBytes && JSON.stringify(r.files) === JSON.stringify(graphSet.files))) {
    throw new Error('graph read set changed between iterations');
  }

  // --- real trace, measured once, kept as independent evidence --------------
  const traceRun = runWrapper(['trace', symbol]);
  const trace = parseJsonOutput(traceRun.stdout);
  if (!trace || trace.total !== 3) throw new Error(`trace unexpected: ${traceRun.stdout.slice(0, 300)} ${traceRun.stderr.slice(0, 300)}`);
  const testCaller = (trace.callers || []).find((c) => c.test === true) ?? null;
  if (!testCaller) throw new Error('trace did not report a test caller');

  const fullTimes = fullRuns.map((r) => round(r.elapsed_ms));
  const graphTimes = graphRuns.map((r) => r.wall_ms);
  const fullMedian = median(fullTimes);
  const graphMedian = median(graphTimes);
  const fileReduction = 1 - graphSet.files.length / fullFirst.read.length;
  const byteReduction = 1 - graphBytes / fullFirst.bytes;
  const expectedPresent = FIX_TASK.expected_files.every((f) => graphSet.files.includes(f));

  const report = {
    schema: 'armywan.v5.cbm-benchmark.v1',
    generated_at: startedAt,
    repo: REPO_ROOT.replace(/\\/g, '/').split('/').slice(-1)[0],
    task: FIX_TASK,
    method: {
      full_repo_read: 'read the full bytes of every git-tracked existing text file (NUL-byte binary probe in first 8 KiB); files read with fs.readFileSync; tracked list from git ls-files -z; binary files excluded from text read',
      graph_read: 'spawn `node tools/codebase-memory.mjs query ' + symbol + '`; require mode=graph; read result.file plus every connected entry that resolves to an existing repo file; no other files opened as content',
      graph_query_included_in_wall: true,
      trace: 'one separate `node tools/codebase-memory.mjs trace ' + symbol + '`; not included in every graph iteration; reported separately',
      warmup_runs_per_arm: 1,
      iterations,
      clock: 'process.hrtime.bigint elapsed in ms; graph arm measured as wall time around the child process + file reads',
      time_is_gate: false,
      file_count_gate: 'graph-read files <= 50% of full-repo read files',
    },
    environment: {
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      cbm_version: version,
      cbm_version_output: versionText,
      cbm_binary: '%LOCALAPPDATA%\\Programs\\codebase-memory-mcp\\codebase-memory-mcp.exe',
      cbm_project: 'armywan-os (local index outside git)',
    },
    measured: {
      full_repo: {
        tracked_files: fullFirst.tracked,
        text_files_read: fullFirst.read.length,
        binary_files_skipped: fullFirst.skippedBinary.length,
        missing_tracked_files: fullFirst.skippedMissing.length,
        bytes_read: fullFirst.bytes,
        lines: fullFirst.lines,
        checksum: fullFirst.checksum,
        timings_ms: fullTimes,
        median_ms: round(fullMedian),
        min_ms: round(Math.min(...fullTimes)),
        max_ms: round(Math.max(...fullTimes)),
      },
      graph_read: {
        files: graphSet.files,
        file_count: graphSet.files.length,
        bytes_read: graphBytes,
        per_iteration: graphRuns,
        wall_timings_ms: graphTimes,
        median_wall_ms: round(graphMedian),
        min_wall_ms: round(Math.min(...graphTimes)),
        max_wall_ms: round(Math.max(...graphTimes)),
        includes_target_file: graphSet.files.includes('packages/manual-delivery/index.mjs'),
        includes_test_file: graphSet.files.includes('tests/manual-delivery.test.mjs'),
        expected_fix_files_present: expectedPresent,
        query_result: graphSet.result,
      },
      comparison: {
        files_full: fullFirst.read.length,
        files_graph: graphSet.files.length,
        file_reduction_ratio: round(fileReduction, 6),
        file_reduction_pct: round(fileReduction * 100, 2),
        bytes_full: fullFirst.bytes,
        bytes_graph: graphBytes,
        byte_reduction_ratio: round(byteReduction, 6),
        byte_reduction_pct: round(byteReduction * 100, 2),
        median_full_ms: round(fullMedian),
        median_graph_ms: round(graphMedian),
        time_ratio_graph_over_full: round(graphMedian / fullMedian, 2),
        graph_slower_wall_clock: graphMedian > fullMedian,
        note: 'Graph lookup saves files/bytes read, but its one-shot CLI + graph-query startup is slower in wall clock than the in-process full read on this 12 MB repo. Time is not a gate; do not quote time savings.',
      },
      trace: {
        wall_ms: round(traceRun.wall_ms),
        total_callers: trace.total,
        callers: trace.callers,
        test_caller: testCaller,
      },
    },
    gates: {
      file_count_reduction_at_least_50pct: graphSet.files.length <= fullFirst.read.length * 0.5,
      graph_mode_real: lastQuery.mode === 'graph',
      expected_fix_files_localized: expectedPresent,
      trace_has_test_caller: Boolean(testCaller),
      time_faster: graphMedian < fullMedian,
    },
    verdict: {
      measured_file_reduction_pct: round(fileReduction * 100, 2),
      replaces_v3_estimate_pct: 98.4,
      statement: `Measured: graph path read ${graphSet.files.length}/${fullFirst.read.length} tracked text files (${round(fileReduction * 100, 2)}% fewer; ${graphBytes}/${fullFirst.bytes} bytes, ${round(byteReduction * 100, 2)}% fewer). Median wall clock: graph ${round(graphMedian)} ms vs full-repo read ${round(fullMedian)} ms (graph ${round(graphMedian / fullMedian, 2)}x slower; time is not a gate).`,
    },
  };

  const jsonPath = join(out, 'benchmark.json');
  writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  const log = [
    `v5 CBM benchmark — ${startedAt}`,
    `binary: codebase-memory-mcp ${version} (installed real binary)`,
    `symbol: ${symbol}`,
    `iterations: ${iterations} (+1 warmup per arm)`,
    `full-repo read : ${fullFirst.read.length} text files / ${fullFirst.bytes} bytes / median ${round(fullMedian)} ms (min ${round(Math.min(...fullTimes))}, max ${round(Math.max(...fullTimes))})`,
    `graph-guided   : ${graphSet.files.length} files [${graphSet.files.join(', ')}] / ${graphBytes} bytes / median ${round(graphMedian)} ms (min ${round(Math.min(...graphTimes))}, max ${round(Math.max(...graphTimes))})`,
    `reduction      : files ${round(fileReduction * 100, 2)}% / bytes ${round(byteReduction * 100, 2)}%`,
    `wall clock     : graph ${round(graphMedian / fullMedian, 2)}x the full read (slower); time is NOT a gate`,
    `trace          : ${trace.total} callers, test caller ${testCaller.name} (${testCaller.module}) in ${round(traceRun.wall_ms)} ms`,
    `gates          : ${JSON.stringify(report.gates)}`,
    `verdict        : ${report.verdict.statement}`,
  ].join('\n') + '\n';
  writeFileSync(join(out, 'benchmark.log'), log, 'utf8');
  // keep the raw wrapper stdout too (real invocation evidence, not paraphrased)
  writeFileSync(join(out, 'query-createManualWorkOrder.json'), JSON.stringify(lastQuery, null, 2) + '\n', 'utf8');
  writeFileSync(join(out, 'trace-createManualWorkOrder.json'), JSON.stringify(trace, null, 2) + '\n', 'utf8');
  return report;
}

export function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, iterations: 7 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opts.out = resolve(process.cwd(), argv[++i]);
    else if (a === '--iterations') opts.iterations = Number(argv[++i]);
    else if (a === '--help' || a === '-h') { console.log('Usage: node tools/v5-capabilities-benchmark.mjs [--iterations N] [--out DIR]'); process.exit(0); }
    else throw new Error(`unknown argument: ${a}`);
  }
  if (!Number.isInteger(opts.iterations) || opts.iterations < 1 || opts.iterations > 51) throw new Error('--iterations must be an integer in 1..51');
  return opts;
}

if (resolve(process.argv[1] ?? '') === SELF) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const report = runBenchmark(opts);
    console.log(JSON.stringify({ ok: true, out: rel(opts.out), verdict: report.verdict, gates: report.gates }, null, 2));
  } catch (error) {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  }
}
