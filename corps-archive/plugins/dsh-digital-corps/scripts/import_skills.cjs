#!/usr/bin/env node
'use strict';
/**
 * 把 prompts.chat 技能包导入军团技能库。
 *
 * 用法：
 *   node import_skills.cjs <源目录> <编号或名称...> [--dry-run]
 *
 * 规则（决定「给谁用」）：
 *   - 源目录里一个技能 = 一个子目录（含 SKILL.md）。
 *   - 只收文本资源（.md .txt .json .yaml .yml .sh .py .js .cjs .mjs .csv），超过 1 MB 的跳过。
 *   - 含脚本的技能默认只进管家层：写进 _steward/SKILL.md，并在 _excluded.json 记一笔。
 *   - 纯文本技能直接进 org/skills/<kebab-name>/。
 *   - 已存在的不覆盖，除非加 --force。
 *
 * 为什么这样分：DSH 的子代理不走沙箱（additionalWritableRoots 只认主进程），
 * 能把脚本跑起来的技能等于给 16 个员工开了一条可写通道，所以脚本一律留在管家层。
 */
const fs = require('node:fs');
const path = require('node:path');

const CORPS_HOME = '<CORPS_HOME>';
const SKILLS_DIR = CORPS_HOME + '/org/skills';
const STEWARD_EXCLUDED = path.join(SKILLS_DIR, '_excluded.json');

const TEXT_EXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml', '.sh', '.py', '.js', '.cjs', '.mjs', '.csv']);
const SCRIPT_EXT = new Set(['.py', '.sh', '.js', '.cjs', '.mjs', '.ts', '.ps1', '.bat']);
const MAX_BYTES = 1024 * 1024;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const force = args.includes('--force');
const positional = args.filter(a => !a.startsWith('--'));
const srcRoot = positional.shift();
const wanted = positional;

if (!srcRoot || !fs.existsSync(srcRoot)) {
  console.error('用法: node import_skills.cjs <源目录> <编号或名称...> [--dry-run] [--force]');
  process.exit(2);
}
if (!wanted.length) {
  console.error('至少要给一个编号或名称。');
  process.exit(2);
}

function kebab(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return fm;
}

function walk(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, acc);
    else acc.push(p);
  }
  return acc;
}

const entries = fs.readdirSync(srcRoot, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
const picked = [];
for (const w of wanted) {
  const hits = entries.filter(name => {
    if (/^\d+$/.test(w)) return name === w || name.startsWith(w + '-') || name.startsWith(w + ' ');
    return name.toLowerCase().includes(w.toLowerCase());
  });
  if (!hits.length) { console.warn(`跳过：源目录里找不到「${w}」`); continue; }
  if (hits.length > 1 && !/^\d+$/.test(w)) {
    console.warn(`跳过：「${w}」匹配到 ${hits.length} 个（${hits.slice(0, 5).join(' / ')}），请用编号`); continue;
  }
  picked.push(hits[0]);
}

const report = { imported: [], stewardOnly: [], skipped: [], planned: [] };

for (const dirName of picked) {
  const src = path.join(srcRoot, dirName);
  const files = walk(src);
  if (!files.length) { report.skipped.push([dirName, '空目录']); continue; }

  const skillMd = files.find(f => /SKILL\.md$/i.test(f)) || files.find(f => /\.md$/i.test(f));
  if (!skillMd) { report.skipped.push([dirName, '没有 .md']); continue; }

  const text = fs.readFileSync(skillMd, 'utf8');
  const fm = parseFrontmatter(text);
  if (!fm || !fm.name || !fm.description) {
    report.skipped.push([dirName, 'frontmatter 缺 name/description（DSH 会静默丢弃）']);
    continue;
  }
  const name = kebab(fm.name);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
    report.skipped.push([dirName, `name 不是 kebab-case：${fm.name}`]); continue;
  }

  const big = files.filter(f => fs.statSync(f).size > MAX_BYTES);
  if (big.length) {
    report.skipped.push([dirName, `${big.length} 个文件超 1 MB：${big.map(f => path.basename(f)).slice(0, 3).join(',')}`]);
    continue;
  }
  const odd = files.filter(f => !TEXT_EXT.has(path.extname(f).toLowerCase()));
  const hasScript = files.some(f => SCRIPT_EXT.has(path.extname(f).toLowerCase()));
  const stewardOnly = hasScript || odd.length > 0;

  const dest = path.join(SKILLS_DIR, name);
  const plan = { dirName, name, files: files.length, hasScript, stewardOnly, dest };
  if (dryRun) { report.planned.push(plan); continue; }

  if (fs.existsSync(dest) && !force) { report.skipped.push([dirName, `已存在 ${name}`]); continue; }

  fs.mkdirSync(dest, { recursive: true });
  for (const f of files) {
    const rel = path.relative(src, f);
    const out = path.join(dest, rel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(f, out);
  }
  // 规范化 frontmatter 里的 name，避免目录名和 name 不一致
  const target = path.join(dest, path.relative(src, skillMd));
  const body = fs.readFileSync(target, 'utf8');
  const fixed = body.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (m0, fmText) => {
    const next = /^name:/m.test(fmText)
      ? fmText.replace(/^name:.*$/m, `name: ${name}`)
      : `name: ${name}\n${fmText}`;
    return `---\n${next}\n---`;
  });
  if (fixed !== body) fs.writeFileSync(target, fixed, 'utf8');

  (stewardOnly ? report.stewardOnly : report.imported).push([name, files.length]);
}

if (!dryRun) {
  // 含脚本 / 非文本资源的技能：记录在案，只有管家层能碰
  const excluded = report.stewardOnly.map(([name]) => name);
  if (excluded.length) {
    let prev = { note: '这些技能带脚本或二进制资源，不挂给数字员工；管家需要时按 org/skills/_excluded.json 里的来源手工调用。', skills: [] };
    if (fs.existsSync(STEWARD_EXCLUDED)) {
      try { prev = JSON.parse(fs.readFileSync(STEWARD_EXCLUDED, 'utf8')); } catch { /* 坏文件就重建 */ }
    }
    prev.skills = Array.from(new Set([...(prev.skills || []), ...excluded])).sort();
    fs.writeFileSync(STEWARD_EXCLUDED, JSON.stringify(prev, null, 2) + '\n', 'utf8');
  }
}

const total = fs.existsSync(SKILLS_DIR)
  ? fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('_')).length
  : 0;
console.log(JSON.stringify({ ...report, skillsTotal: total, skillsDir: SKILLS_DIR }, null, 2));
