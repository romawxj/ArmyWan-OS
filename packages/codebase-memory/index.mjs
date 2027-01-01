import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export const CODEBASE_MEMORY_VERSION = '0.13.0';
export const DEFAULT_GRAPH_PROJECT = 'armywan-os';
export const CODEBASE_MEMORY_TOOLS = Object.freeze([
  'index_repository',
  'search_graph',
  'query_graph',
  'trace_path',
  'get_code_snippet',
  'get_file_outline',
  'get_graph_schema',
  'compare_graphs',
  'get_architecture',
  'search_code',
  'list_projects',
  'delete_project',
  'index_status',
  'check_index_coverage',
  'detect_changes',
  'manage_adr',
  'ingest_traces',
]);

const FALLBACK_SKIP_DIRS = new Set([
  '.git', 'node_modules', 'evidence', 'backups', 'upgrade-reports', 'var',
  'coverage', '.worktrees', '.codebase-memory', 'work-orders', 'deliverables',
]);
const BINARY_SUFFIXES = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.gz',
  '.zst', '.exe', '.dll', '.node', '.sqlite', '.db', '.mp3', '.mp4', '.wav',
  '.woff', '.woff2', '.ttf',
]);

/**
 * Resolve the locally installed binary without storing a personal profile path
 * in tracked configuration. ARMYWAN_CBM_BIN is the portable override.
 */
export function resolveCbmBinary({ env = process.env, platform = process.platform } = {}) {
  if (env.ARMYWAN_CBM_BIN) return env.ARMYWAN_CBM_BIN;
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'Programs', 'codebase-memory-mcp', 'codebase-memory-mcp.exe');
  }
  return path.join(os.homedir(), '.local', 'bin', 'codebase-memory-mcp');
}

function stripBom(text) {
  return String(text ?? '').replace(/^\uFEFF/, '');
}

function escapeRegex(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseMcpEnvelope(stdout) {
  let envelope;
  try {
    envelope = JSON.parse(stripBom(stdout));
  } catch {
    throw new Error('CBM_OUTPUT_INVALID: codebase-memory-mcp did not return JSON');
  }
  if (envelope?.isError) {
    const message = envelope.structuredContent?.error ?? envelope.content?.[0]?.text ?? 'unknown graph error';
    throw new Error(`CBM_TOOL_ERROR: ${message}`);
  }
  if (envelope?.structuredContent && typeof envelope.structuredContent === 'object') {
    return envelope.structuredContent;
  }
  const text = envelope?.content?.[0]?.text;
  if (typeof text === 'string') {
    try { return JSON.parse(stripBom(text)); } catch { throw new Error('CBM_OUTPUT_INVALID: tool text was not JSON'); }
  }
  throw new Error('CBM_OUTPUT_INVALID: missing structuredContent');
}

/** Run one read-only CLI tool and return its structured payload. */
export function runCbm(tool, args, {
  binaryPath = resolveCbmBinary(),
  repoRoot = process.cwd(),
  timeoutMs = 15000,
  spawn = spawnSync,
} = {}) {
  if (!CODEBASE_MEMORY_TOOLS.includes(tool)) throw new Error(`CBM_TOOL_UNKNOWN: ${tool}`);
  if (!binaryPath || !fs.existsSync(binaryPath)) {
    throw new Error(`CBM_BINARY_MISSING: ${binaryPath || '(empty)'}`);
  }
  const run = spawn(binaryPath, ['cli', '--json', tool, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (run?.error) {
    const code = run.error.code === 'ETIMEDOUT' ? 'CBM_TIMEOUT' : 'CBM_SPAWN_FAILED';
    throw new Error(`${code}: ${run.error.message}`);
  }
  if (run?.status !== 0) {
    const detail = stripBom(run?.stderr || run?.stdout || '').trim().slice(0, 300);
    throw new Error(`CBM_EXIT_${run?.status ?? 'UNKNOWN'}: ${detail}`);
  }
  return parseMcpEnvelope(run.stdout);
}

/** Flatten search_graph's grouped or flat JSON table into stable row objects. */
export function normalizeSearchResults(payload) {
  const cols = Array.isArray(payload?.cols) ? payload.cols : [];
  const collect = (rows, prefix = '', file = null) => (Array.isArray(rows) ? rows : []).map((row) => {
    const mapped = {};
    cols.forEach((col, index) => { mapped[col] = row[index]; });
    if (prefix) mapped.qn_prefix = prefix;
    if (file && !mapped.file) mapped.file = file;
    return {
      name: mapped.name ?? mapped.qn?.split('.').at(-1) ?? null,
      qualifiedName: mapped.qn ?? (prefix && mapped.name ? `${prefix}.${mapped.name}` : mapped.name ?? null),
      label: mapped.label ?? null,
      file: mapped.file ?? file ?? null,
      lines: mapped.lines ?? null,
      in: mapped.in ?? null,
      out: mapped.out ?? null,
      connected: Array.isArray(mapped.connected) ? mapped.connected : [],
    };
  }).filter((row) => row.name || row.file);
  const grouped = (Array.isArray(payload?.groups) ? payload.groups : [])
    .flatMap((group) => collect(group.rows, group.qn_prefix ?? '', group.file ?? null));
  const flat = collect(payload?.rows);
  return [...grouped, ...flat];
}

/** Search the local code graph for a symbol name (anchored, so it is exact). */
export function searchSymbolGraph({
  symbol,
  project = DEFAULT_GRAPH_PROJECT,
  limit = 20,
  includeConnected = true,
  binaryPath = resolveCbmBinary(),
  repoRoot = process.cwd(),
  timeoutMs = 15000,
  spawn = spawnSync,
} = {}) {
  if (typeof symbol !== 'string' || !symbol.trim()) throw new Error('SYMBOL_REQUIRED');
  const payload = runCbm('search_graph', [
    '--project', project,
    '--name-pattern', `^${escapeRegex(symbol.trim())}$`,
    '--limit', String(limit),
    '--include-connected', String(Boolean(includeConnected)),
    '--format', 'json',
  ], { binaryPath, repoRoot, timeoutMs, spawn });
  return {
    project,
    symbol: symbol.trim(),
    total: Number(payload.total ?? 0),
    results: normalizeSearchResults(payload),
  };
}

/** Find inbound callers and test callers for a function using the call graph. */
export function traceCallers({
  functionName,
  project = DEFAULT_GRAPH_PROJECT,
  depth = 1,
  limit = 20,
  includeTests = true,
  binaryPath = resolveCbmBinary(),
  repoRoot = process.cwd(),
  timeoutMs = 15000,
  spawn = spawnSync,
} = {}) {
  if (typeof functionName !== 'string' || !functionName.trim()) throw new Error('FUNCTION_REQUIRED');
  const payload = runCbm('trace_path', [
    '--project', project,
    '--function-name', functionName.trim(),
    '--direction', 'inbound',
    '--depth', String(depth),
    '--limit', String(limit),
    '--include-tests', String(Boolean(includeTests)),
    '--format', 'json',
  ], { binaryPath, repoRoot, timeoutMs, spawn });
  const callers = [];
  for (const group of Array.isArray(payload?.callers?.groups) ? payload.callers.groups : []) {
    const cols = Array.isArray(payload.callers.cols) ? payload.callers.cols : [];
    for (const row of Array.isArray(group.rows) ? group.rows : []) {
      const item = {};
      cols.forEach((col, index) => { item[col] = row[index]; });
      callers.push({
        name: item.name ?? null,
        module: group.qn_prefix ?? null,
        hop: item.hop ?? null,
        test: Boolean(item.test),
      });
    }
  }
  return { project, functionName: functionName.trim(), total: Number(payload.callers_total ?? callers.length), callers };
}

/**
 * Last-resort text search used only when the graph cannot answer. It reads
 * local source files directly and never calls the network or mutates state.
 */
export function fallbackTextSearch({
  symbol,
  repoRoot = process.cwd(),
  limit = 20,
  maxFileBytes = 512 * 1024,
} = {}) {
  if (typeof symbol !== 'string' || !symbol.trim()) throw new Error('SYMBOL_REQUIRED');
  const needle = symbol.trim();
  const matches = [];
  let scannedFiles = 0;
  const walk = (directory) => {
    if (matches.length >= limit) return;
    let entries;
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (matches.length >= limit) return;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!FALLBACK_SKIP_DIRS.has(entry.name)) walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (BINARY_SUFFIXES.has(path.extname(entry.name).toLowerCase())) continue;
      let stat;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.size > maxFileBytes) continue;
      let text;
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      if (text.includes('\0')) continue;
      scannedFiles += 1;
      const lines = text.split(/\r?\n/);
      for (let index = 0; index < lines.length && matches.length < limit; index += 1) {
        if (!lines[index].includes(needle)) continue;
        matches.push({
          file: path.relative(repoRoot, full).replaceAll('\\', '/'),
          line: index + 1,
          text: lines[index].trim().slice(0, 240),
        });
      }
    }
  };
  walk(repoRoot);
  return { symbol: needle, scanned_files: scannedFiles, matches };
}

/**
 * Graph-first lookup with automatic fallback. A missing binary, failed query,
 * malformed payload or empty graph result always degrades to local text search.
 */
export function queryGraphWithFallback({
  symbol,
  project = DEFAULT_GRAPH_PROJECT,
  limit = 20,
  binaryPath = resolveCbmBinary(),
  repoRoot = process.cwd(),
  timeoutMs = 15000,
  runSearch = searchSymbolGraph,
  fallback = fallbackTextSearch,
} = {}) {
  const started = performance.now();
  let reason = null;
  let detail = null;
  try {
    if (!binaryPath || !fs.existsSync(binaryPath)) {
      reason = 'binary-missing';
    } else {
      const graph = runSearch({ symbol, project, limit, binaryPath, repoRoot, timeoutMs });
      if (Array.isArray(graph?.results) && graph.results.length > 0) {
        return {
          mode: 'graph',
          reason: null,
          symbol,
          project,
          results: graph.results,
          fallback: null,
          elapsed_ms: Number((performance.now() - started).toFixed(2)),
        };
      }
      reason = 'graph-empty';
    }
  } catch (error) {
    reason = 'graph-query-failed';
    detail = error.message;
  }
  const text = fallback({ symbol, repoRoot, limit });
  return {
    mode: 'fallback',
    reason,
    detail,
    symbol,
    project,
    results: text.matches,
    fallback: { scanned_files: text.scanned_files },
    elapsed_ms: Number((performance.now() - started).toFixed(2)),
  };
}
