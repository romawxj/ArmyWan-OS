#!/usr/bin/env node
/**
 * Rebuild the searchable index for the in-repo backup of local corps skills
 * and plugins. The source of truth for installation is always the checked-in
 * directory under corps-archive, never the original working copy on E:.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE = path.join(ROOT, 'corps-archive');
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(absolute));
    else if (entry.isFile()) out.push(absolute);
  }
  return out;
}

function tree(dir) {
  return walk(dir).map((absolute) => {
    const data = fs.readFileSync(absolute);
    return {
      path: path.relative(dir, absolute).split(path.sep).join('/'),
      bytes: data.length,
      sha256: sha256(data),
    };
  });
}

function frontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match) throw new Error('SKILL.md has no YAML frontmatter');
  return YAML.parse(match[1]) ?? {};
}

function skillEntry(dir) {
  const slug = path.basename(dir);
  const skillMd = path.join(dir, 'SKILL.md');
  const raw = fs.readFileSync(skillMd, 'utf8');
  const meta = frontmatter(raw);
  if (!meta.name || !meta.description) throw new Error(`${slug}: frontmatter needs name and description`);
  const files = tree(dir);
  return {
    id: slug,
    kind: 'skill',
    name: String(meta.name),
    description: String(meta.description),
    source: meta.metadata?.source ? String(meta.metadata.source) : '军团本地原创',
    source_url: meta.metadata?.source_id ? `https://prompts.chat/prompts/${meta.metadata.source_id}` : null,
    archive_dir: `corps-archive/skills/${slug}`,
    readme: `corps-archive/skills/${slug}/SKILL.md`,
    file_count: files.length,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files,
  };
}

function pluginEntry(dir) {
  const id = path.basename(dir);
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  if (!pkg.name || !pkg.version) throw new Error(`${id}: package manifest needs name and version`);
  const files = tree(dir);
  const hasCordisPatch = fs.existsSync(path.join(dir, 'cordis.patch.yml'));
  return {
    id,
    kind: 'plugin',
    package_name: pkg.name,
    version: pkg.version,
    description: pkg.description ?? '',
    license: pkg.license ?? null,
    engines: pkg.engines ?? null,
    patch: pkg.dsh?.bundle?.patch ?? (fs.existsSync(path.join(dir, 'cordis.patch.yml')) ? './cordis.patch.yml' : null),
    has_cordis_patch: hasCordisPatch,
    archive_dir: `corps-archive/plugins/${id}`,
    readme: fs.existsSync(path.join(dir, 'README.md')) ? `corps-archive/plugins/${id}/README.md` : null,
    file_count: files.length,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files,
  };
}

if (!fs.existsSync(ARCHIVE)) throw new Error('corps-archive is missing');
const skills = fs.readdirSync(path.join(ARCHIVE, 'skills'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => path.join(ARCHIVE, 'skills', entry.name)).sort().map(skillEntry);
const plugins = fs.readdirSync(path.join(ARCHIVE, 'plugins'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => path.join(ARCHIVE, 'plugins', entry.name)).sort().map(pluginEntry);
// profile-snapshot/ 是门户「导出本机 profile 配置」写入的目录（cordis.patch.yml、package.json 等）。
// 这里只把它登记进 catalog 的摘要，不重建其内容——快照文件由门户按当前本机 profile 导出。
const snapshotDir = path.join(ARCHIVE, 'profile-snapshot');
const snapshotFiles = fs.existsSync(snapshotDir) ? tree(snapshotDir) : [];
const allFiles = [...skills, ...plugins].flatMap((item) => item.files);
const catalog = {
  schema: 'armywan.corps-archive.v1',
  generated_at: new Date().toISOString(),
  archive_root: 'corps-archive',
  summary: {
    skills: skills.length,
    plugins: plugins.length,
    files: allFiles.length,
    unique_files: new Set(allFiles.map((file) => file.sha256)).size,
    bytes: allFiles.reduce((sum, file) => sum + file.bytes, 0),
    profileSnapshot: { files: snapshotFiles.length, bytes: snapshotFiles.reduce((sum, file) => sum + file.bytes, 0) },
  },
  skills: skills.map(({ files, ...item }) => item),
  plugins: plugins.map(({ files, ...item }) => item),
};
fs.writeFileSync(path.join(ARCHIVE, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`catalog: ${skills.length} skills, ${plugins.length} plugins, ${allFiles.length} files, ${catalog.summary.bytes} bytes, profile-snapshot ${snapshotFiles.length} files`);
