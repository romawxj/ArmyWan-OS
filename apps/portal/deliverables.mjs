import fs from 'node:fs';
import path from 'node:path';

const PREVIEW_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.json', '.csv', '.html', '.htm', '.yaml', '.yml', '.log']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.DS_Store']);
const MAX_PREVIEW_BYTES = 320 * 1024;
const MAX_FILES_PER_DIR = 240;

function cleanCell(value) {
  return String(value ?? '').replace(/^`|`$/g, '').trim();
}

function baseIdOf(caseId) {
  return String(caseId ?? '').match(/^RQ-\d{8}-\d{2}/)?.[0] || null;
}

function titleFromDirName(dirName, baseId) {
  if (!dirName.startsWith(baseId)) return dirName;
  return dirName.slice(baseId.length).replace(/^-/, '').replace(/^[A-Za-z0-9]+-/, '') || dirName;
}

function parseOwner(raw) {
  const match = raw.match(/(DC-\d+(?:-\d+)?)/);
  const name = raw.replace(/（[^）]*DC-[^）]*）/g, '').trim();
  return { owner: raw, ownerCode: match ? match[1] : null, ownerName: name || raw };
}

/** Parse the org ledger. This is deliberately tolerant of human formatting, but never guesses status. */
export function parseLedger(file) {
  if (!fs.existsSync(file)) return [];
  const rows = [];
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    if (cells.length < 11) continue;
    const caseId = cleanCell(cells[0]).match(/^RQ-\d{8}-\d{2}(?:-[A-Za-z0-9]+)?/)?.[0];
    if (!caseId) continue;
    const baseId = baseIdOf(caseId);
    const rawStatus = cells[9];
    const verdict = cells[10];
    let bucket = 'unknown';
    if (rawStatus.includes('已完成') && verdict.includes('通过') && !verdict.includes('不通过')) bucket = 'done';
    else if (verdict.includes('不通过')) bucket = 'rework';
    else if (rawStatus.includes('进行中') || rawStatus.includes('待验收') || rawStatus.includes('待批准')) bucket = 'in-progress';
    const deliverPath = cells[5].replace(/\//g, '\\');
    const folderName = deliverPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
    const title = folderName.startsWith(`${caseId}-`) ? folderName.slice(caseId.length + 1) : folderName;
    rows.push({
      caseId, baseId, type: cells[1], requestedBy: cells[2], title, request: cells[3], ...parseOwner(cells[4]),
      deliverPath: cells[5], deliverFolder: folderName, deadline: cells[6], planRef: cells[7],
      productsRef: cells[8], rawStatus, verdict, status: bucket, statusLabel: bucket === 'done' ? '已验收通过' : bucket === 'rework' ? '复核未通过 · 待返工' : bucket === 'in-progress' ? (rawStatus || '处理中') : (rawStatus || '未识别'),
      ledgerMatched: true,
    });
  }
  return rows;
}

function safeRealDir(dir) {
  try { return fs.statSync(dir).isDirectory() ? fs.realpathSync(dir) : null; } catch { return null; }
}

function listDeliverableDirs(orgDir) {
  const base = path.join(orgDir, 'org', 'deliverables');
  const result = [];
  let brands = [];
  try { brands = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return result; }
  for (const brand of brands) {
    const brandDir = path.join(base, brand.name);
    let dirs = [];
    try { dirs = fs.readdirSync(brandDir, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { continue; }
    for (const dir of dirs) {
      const caseId = dir.name.match(/^RQ-\d{8}-\d{2}(?:-[A-Za-z0-9]+)?/)?.[0];
      if (caseId) result.push({ caseId, baseId: baseIdOf(caseId), brand: brand.name, dirName: dir.name, abs: path.join(brandDir, dir.name) });
    }
  }
  return result;
}

function listFiles(dir) {
  const files = [];
  function walk(current, rel) {
    let entries = [];
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
      if (SKIP_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const absolute = path.join(current, entry.name);
      const relative = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { walk(absolute, relative); continue; }
      if (!entry.isFile() || files.length >= MAX_FILES_PER_DIR) continue;
      try {
        const stat = fs.statSync(absolute);
        const ext = path.extname(entry.name).toLowerCase();
        files.push({
          absolute, relative, name: entry.name, ext, bytes: stat.size, modifiedAt: stat.mtime.toISOString(),
          previewable: PREVIEW_EXTENSIONS.has(ext) && stat.size <= MAX_PREVIEW_BYTES,
        });
      } catch { /* A file that vanished while reading is simply not listed. */ }
    }
  }
  walk(dir, '');
  return files;
}

export class DeliverablesError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Read-only live index of the army's org deliverables. It merges main finished artifacts
 * with in-flight case worktrees; the ledger is authoritative for status, never guessed.
 */
export function createDeliverables({ root, orgRoot = undefined, worktreesRoot = undefined, now = () => new Date() } = {}) {
  const resolvedOrgRoot = orgRoot || process.env.ARMYWAN_CORPS_ORG_ROOT || '';
  const resolvedWorktreesRoot = worktreesRoot || process.env.ARMYWAN_WORKTREES_ROOT || '';
  const tokens = new Map();

  function addDirectory(caseRec, dir, scope) {
    const abs = safeRealDir(dir.abs);
    if (!abs) return;
    let modifiedAt = null;
    const files = [];
    for (const file of listFiles(abs)) {
      let token = null;
      if (file.previewable) {
        token = Buffer.from(`${scope}:${file.absolute}`, 'utf8').toString('base64url');
        tokens.set(token, file.absolute);
      }
      if (!modifiedAt || file.modifiedAt > modifiedAt) modifiedAt = file.modifiedAt;
      files.push({
        token, name: file.name, relativePath: file.relative, ext: file.ext, bytes: file.bytes,
        modifiedAt: file.modifiedAt, previewable: file.previewable, scope,
      });
    }
    const entry = {
      scope, brand: dir.brand, dirName: dir.dirName, path: abs, fileCount: files.length,
      modifiedAt, files,
    };
    caseRec.sources.push(entry);
    caseRec.files.push(...files);
    if (scope === 'worktree') caseRec.hasDraft = true;
    if (scope === 'main') caseRec.hasMain = true;
  }

  function getState() {
    tokens.clear();
    const warnings = [];
    const orgExists = Boolean(resolvedOrgRoot) && Boolean(safeRealDir(resolvedOrgRoot));
    const worktreesExists = Boolean(resolvedWorktreesRoot) && Boolean(safeRealDir(resolvedWorktreesRoot));
    if (!orgExists) warnings.push(resolvedOrgRoot ? `找不到军团组织仓库：${resolvedOrgRoot}。可设置 ARMYWAN_CORPS_ORG_ROOT 指向它。` : '未配置军团组织仓库。可设置 ARMYWAN_CORPS_ORG_ROOT 指向它。');
    if (!worktreesExists) warnings.push(resolvedWorktreesRoot ? `找不到工作树目录：${resolvedWorktreesRoot}。未验收草稿可能无法展示；可设置 ARMYWAN_WORKTREES_ROOT。` : '未配置工作树目录。未验收草稿可能无法展示；可设置 ARMYWAN_WORKTREES_ROOT。');

    const ledgerFile = resolvedOrgRoot ? path.join(resolvedOrgRoot, 'org', 'knowledge', '05-台账.md') : '';
    const rows = orgExists ? parseLedger(ledgerFile) : [];
    if (orgExists && !rows.length) warnings.push('台账里暂未找到 RQ 记录。');
    const byId = new Map();
    for (const row of rows) {
      if (byId.has(row.baseId)) {
        const prior = byId.get(row.baseId);
        // Duplicate ledger rows are shown, but a later non-passing row must not be hidden by an earlier passing one.
        prior.duplicateRows = [...(prior.duplicateRows || []), row];
        if (prior.status === 'done' && row.status !== 'done') Object.assign(prior, row, { duplicateRows: prior.duplicateRows });
        continue;
      }
      byId.set(row.baseId, { ...row, sources: [], files: [], hasDraft: false, hasMain: false, duplicateRows: [] });
    }
    const mainDirs = orgExists ? listDeliverableDirs(resolvedOrgRoot) : [];
    for (const dir of mainDirs) {
      if (!byId.has(dir.baseId)) {
        byId.set(dir.baseId, {
          caseId: dir.baseId, baseId: dir.baseId, brand: dir.brand, type: '交付文件', requestedBy: '—',
          title: titleFromDirName(dir.dirName, dir.baseId), request: '',
          owner: '台账未登记', ownerCode: null, ownerName: '台账未登记', deadline: '—', rawStatus: '台账中未找到',
          verdict: '—', status: 'unknown', statusLabel: '台账未登记', ledgerMatched: false,
          duplicateRows: [], sources: [], files: [], hasDraft: false, hasMain: false,
        });
      }
    }
    for (const rec of byId.values()) {
      for (const dir of mainDirs.filter((item) => item.baseId === rec.baseId)) {
        addDirectory(rec, dir, 'main');
        if (rec.ledgerMatched) rec.title = titleFromDirName(dir.dirName, rec.baseId) || rec.title;
      }
    }
    if (worktreesExists) {
      let entries = [];
      try { entries = fs.readdirSync(resolvedWorktreesRoot, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { /* warning handled below via empty dirs */ }
      for (const entry of entries) {
        const entryBase = baseIdOf(entry.name);
        const rec = byId.get(entryBase);
        if (!rec) continue;
        const worktreeOrg = path.join(resolvedWorktreesRoot, entry.name);
        for (const dir of listDeliverableDirs(worktreeOrg).filter((item) => item.baseId === entryBase)) {
          addDirectory(rec, dir, 'worktree');
        }
      }
    }
    const allRecords = [...byId.values()];
    const ledgerOnly = allRecords.filter((rec) => rec.ledgerMatched && !rec.sources.length).length;
    const cases = allRecords.filter((rec) => rec.sources.length > 0);
    for (const rec of cases) {
      rec.brand = rec.brand || rec.sources[0]?.brand || '';
      rec.awaitingAcceptance = Boolean(rec.hasDraft && rec.status !== 'done');
      rec.latestModifiedAt = rec.files.reduce((latest, file) => (!latest || file.modifiedAt > latest ? file.modifiedAt : latest), null);
      rec.sources.sort((a, b) => (a.scope === b.scope ? 0 : a.scope === 'main' ? -1 : 1));
      rec.files.sort((a, b) => (a.scope === b.scope ? a.relativePath.localeCompare(b.relativePath, 'zh-CN') : a.scope === 'main' ? -1 : 1));
      if (!rec.sources.length) rec.warnings = ['台账已登记，但本机主目录和工作树均未找到对应交付文件夹。'];
    }
    const rank = { rework: 0, 'in-progress': 1, unknown: 2, done: 3 };
    cases.sort((a, b) => (rank[a.status] - rank[b.status]) || b.caseId.localeCompare(a.caseId));
    const count = (bucket) => cases.filter((item) => item.status === bucket).length;
    return {
      generatedAt: now().toISOString(),
      orgRoot: resolvedOrgRoot, worktreesRoot: resolvedWorktreesRoot, ledgerFile,
      repoAvailable: orgExists, worktreesAvailable: worktreesExists,
      summary: {
        total: cases.length, done: count('done'), inProgress: count('in-progress'), rework: count('rework'), unknown: count('unknown'),
        ledgerOnly,
        files: cases.reduce((n, item) => n + item.files.length, 0),
        draftCases: cases.filter((item) => item.awaitingAcceptance).length,
        draftFiles: cases.filter((item) => item.awaitingAcceptance).reduce((n, item) => n + item.files.filter((file) => file.scope === 'worktree').length, 0),
      },
      warnings, cases,
    };
  }

  function readPreview(token) {
    if (typeof token !== 'string' || !token || token.length > 2048) throw new DeliverablesError(400, 'INVALID_FILE', '文件标识无效。');
    if (!tokens.size) getState();
    const absolute = tokens.get(token);
    if (!absolute) throw new DeliverablesError(404, 'FILE_NOT_FOUND', '文件不在本次交付索引里，请刷新列表后再试。');
    const ext = path.extname(absolute).toLowerCase();
    if (!PREVIEW_EXTENSIONS.has(ext)) throw new DeliverablesError(415, 'PREVIEW_UNSUPPORTED', '这种文件暂不支持网页内预览，可在文件所在目录打开。');
    let stat;
    try { stat = fs.statSync(absolute); } catch { throw new DeliverablesError(404, 'FILE_NOT_FOUND', '文件已不在磁盘上。'); }
    if (!stat.isFile() || stat.size > MAX_PREVIEW_BYTES) throw new DeliverablesError(413, 'FILE_TOO_LARGE', '文件较大，请直接用对应应用打开。');
    return {
      name: path.basename(absolute), ext, bytes: stat.size, modifiedAt: stat.mtime.toISOString(),
      text: fs.readFileSync(absolute, 'utf8'),
    };
  }

  return { getState, readPreview, orgRoot: resolvedOrgRoot, worktreesRoot: resolvedWorktreesRoot };
}
