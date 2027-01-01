// Inventory e6cb164 corps-archive from git ls-tree (read-only).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const repo = 'E:/ArmyWan';
const run = (args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const out = run(['ls-tree', '-r', '-l', 'e6cb164', '--', 'corps-archive']);
const files = [];
for (const line of out.split('\n')) {
  if (!line.trim()) continue;
  const m = line.match(/^\d+ blob ([0-9a-f]+)\s+(\d+)\t(.*)$/);
  if (!m) { console.error('unparsed', line); continue; }
  files.push({ sha1: m[1], size: Number(m[2]), path: m[3] });
}
const groupOf = (p) => {
  const a = p.split('/');
  if (a[1] === 'skills') return 'skills/' + a[2];
  if (a[1] === 'plugins') return 'plugins/' + a[2];
  return a[1] || p;
};
const groups = {};
for (const f of files) { const g = groupOf(f.path); groups[g] ||= { files: 0, bytes: 0 }; groups[g].files++; groups[g].bytes += f.size; }
const skills = [...new Set(files.filter(f => f.path.startsWith('corps-archive/skills/')).map(f => f.path.split('/')[2]))].sort();
const pluginFiles = groups;
const cat = (() => { try { return JSON.parse(run(['show', 'e6cb164:corps-archive/catalog.json'])); } catch { return null; } })();
const readmeTop = (() => { try { return run(['show', 'e6cb164:corps-archive/README.md']).split('\n').slice(0, 25).join('\n'); } catch { return null; } })();
// history check for org/knowledge or org/skills anywhere in all refs
const hist = run(['log', '--all', '--oneline', '--', 'org/knowledge', 'org/skills']).trim();
const allObjects = run(['rev-list', '--all', '--objects']).split('\n').filter(l => /org\/knowledge|org\/skills|05-台账\.md|品牌注册表\.md/.test(l));
const inv = {
  commit: 'e6cb164', generatedAt: new Date().toISOString(),
  corpsArchive: { totalFiles: files.length, totalBytes: files.reduce((n, f) => n + f.size, 0), groups: Object.fromEntries(Object.entries(groups).sort((a, b) => b[1].files - a[1].files)) },
  skills: { count: skills.length, names: skills },
  catalogSummary: cat?.summary ?? null,
  catalogSkills: cat ? { count: Array.isArray(cat.skills) ? cat.skills.length : null, sample: (cat.skills || []).slice(0, 2).map(s => ({ id: s.id, name: s.name, files: s.files, bytes: s.bytes })) } : null,
  readmeHead: readmeTop,
  historySearch: { gitLogChangedOrgs: hist, matchingObjects: allObjects.slice(0, 30), matchingObjectsCount: allObjects.length },
  headArchive: { files: run(['ls-tree', '-r', '--name-only', 'HEAD', '--', 'archive']).trim().split('\n').filter(Boolean), e6cb164ArchiveFiles: run(['ls-tree', '-r', '--name-only', 'e6cb164', '--', 'archive']).trim().split('\n').filter(Boolean) },
};
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/inventory-old-repo-e6cb164.json', JSON.stringify(inv, null, 2));
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/old-corps-archive-files-e6cb164.json', JSON.stringify(files, null, 2));
console.log(JSON.stringify({ totalFiles: inv.corpsArchive.totalFiles, totalBytes: inv.corpsArchive.totalBytes, groups: Object.fromEntries(Object.entries(inv.corpsArchive.groups).map(([k, v]) => [k, v.files])), skillCount: skills.length, catalog: inv.catalogSummary, hist, matchingObjectsCount: allObjects.length, headArchive: inv.headArchive }, null, 1));
console.log('\nREADME HEAD:\n' + (readmeTop || '').slice(0, 900));
