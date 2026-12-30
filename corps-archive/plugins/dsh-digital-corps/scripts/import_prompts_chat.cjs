#!/usr/bin/env node
/**
 * 从 prompts.chat 导入技能到军团技能库。
 *
 * 数据来源只有公开 JSON API（不需要 key、不启动任何第三方 CLI）：
 *   GET https://prompts.chat/api/prompts?type=SKILL&perPage=100&page=N
 * content 字段就是一份完整的技能包：首段是 SKILL.md（含 frontmatter），
 * 之后每个附件用 \x1fFILE:<相对路径>\x1e 分段。
 *
 * 与 org/skills/README.md 的规矩对齐：
 *   - 技能 = 目录 + SKILL.md；name 规范化成 kebab-case（DSH 对坏名字是静默丢弃）
 *   - 带脚本（.py/.sh/.js/.cjs/.mjs/.ps1/.ts）的技能**不进技能库**，登记到 _excluded.json
 *   - 已存在的技能不覆盖（--force 才覆盖）；单文件超过 1 MB 跳过
 *
 * 用法：
 *   node import_prompts_chat.cjs --list                    列出全部技能（离线，用缓存）
 *   node import_prompts_chat.cjs --slug a --slug b         导入指定技能
 *   node import_prompts_chat.cjs --all-text-only           导入全部「无脚本」技能
 *   node import_prompts_chat.cjs --all-text-only --dry-run 只看会做什么
 *   可选：--skills-dir <目录>  --cache <文件>  --force
 *
 * 说明：Node 自带的 fetch 可能被系统的「安全 DNS」拦截（npm 就遇到过），
 * 所以这里用 PowerShell 抓页面写缓存，导入阶段只读缓存——两段可以分开跑。
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const API = 'https://prompts.chat/api/prompts?type=SKILL&perPage=100&page=';
const PAGES = 3;
const MAX_FILE_BYTES = 1024 * 1024;
const SCRIPT_EXT = /\.(py|sh|js|cjs|mjs|ps1|ts|bat|cmd)$/i;
const FILE_SEP = String.fromCharCode(0x1f);
const FILE_END = String.fromCharCode(0x1e);

const HERE = __dirname;
const CORPS_HOME = process.env.DSH_CORPS_HOME || '<CORPS_HOME>';
const DEFAULT_SKILLS_DIR = path.join(CORPS_HOME, 'org', 'skills');
const DEFAULT_CACHE = path.join(CORPS_HOME, 'org', 'skills-intake-20261205', 'evidence', 'prompts-chat-api');

function parseArgs(argv) {
  const out = { slugs: [], list: false, all: false, dryRun: false, force: false, skillsDir: DEFAULT_SKILLS_DIR, cache: DEFAULT_CACHE };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--all-text-only') out.all = true;
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--force') out.force = true;
    else if (a === '--slug') out.slugs.push(argv[++i]);
    else if (a === '--skills-dir') out.skillsDir = argv[++i];
    else if (a === '--cache') out.cache = argv[++i];
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else { console.error(`未知参数：${a}`); process.exit(2); }
  }
  return out;
}

function printHelp() {
  console.log('用法: node import_prompts_chat.cjs [--list] [--slug <slug>]... [--all-text-only] [--dry-run] [--force]');
  console.log('      [--skills-dir <目录>] [--cache <目录>]');
}

/** 用 PowerShell 抓页面；返回每页的 JSON 文本。 */
function fetchAll(cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const parts = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const file = path.join(cacheDir, `page-${page}.json`);
    if (fs.existsSync(file) && fs.statSync(file).size > 1024) {
      parts.push(fs.readFileSync(file, 'utf8'));
      continue;
    }
    const url = API + page;
    const script = [
      '[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12',
      '$ProgressPreference="SilentlyContinue"',
      `$r = Invoke-WebRequest -Uri "${url}" -UseBasicParsing -TimeoutSec 90`,
      `[System.IO.File]::WriteAllText("${file.replace(/\\/g, '\\\\')}", $r.Content, (New-Object System.Text.UTF8Encoding($false)))`,
      'Write-Output $r.RawContentLength',
    ].join('; ');
    const out = execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
    parts.push(fs.readFileSync(file, 'utf8'));
    console.log(`抓取 page ${page}: ${out.trim()} 字节 → ${file}`);
  }
  return parts;
}

function loadSkills(cacheDir) {
  const raw = fetchAll(cacheDir);
  const skills = [];
  for (const text of raw) {
    let json;
    try {
      json = JSON.parse(text);
    } catch (err) {
      console.error(`缓存文件不是完整 JSON：${err.message}`);
      continue;
    }
    for (const p of json.prompts || []) skills.push(p);
  }
  return skills;
}

/** content → { skillMd, files: [{rel, body}] } */
function splitBundle(content) {
  const at = content.indexOf(FILE_SEP);
  const head = at === -1 ? content : content.slice(0, at);
  const files = [];
  if (at !== -1) {
    const rest = content.slice(at);
    const re = new RegExp(`${FILE_SEP}FILE:([^${FILE_END}]+)${FILE_END}([\\s\\S]*?)(?=${FILE_SEP}FILE:|$)`, 'g');
    let m;
    while ((m = re.exec(rest)) !== null) files.push({ rel: m[1].trim(), body: m[2] });
  }
  return { skillMd: head, files };
}

function kebab(name) {
  return String(name)
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function hasScript(skill) {
  const { files } = splitBundle(skill.content || '');
  return files.some((f) => SCRIPT_EXT.test(f.rel));
}

function descriptionOf(skill) {
  return String(skill.description || skill.title || '').replace(/\s+/g, ' ').trim().slice(0, 480);
}

/** 重建 SKILL.md：只保留 DSH 认的 name / description，把原 frontmatter 的其余键塞进 metadata。 */
function buildSkillMd(skill, name) {
  const { skillMd } = splitBundle(skill.content || '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(skillMd);
  const body = m ? skillMd.slice(m[0].length) : skillMd;
  const desc = descriptionOf(skill).replace(/"/g, "'");
  const lines = [
    '---',
    `name: ${name}`,
    `description: "${desc}"`,
    'metadata:',
    `  source: "prompts.chat/${skill.slug}"`,
    `  source_id: "${skill.id}"`,
    `  imported_at: "${new Date().toISOString().slice(0, 10)}"`,
    `  license: "见 https://prompts.chat/prompts/${skill.slug}（社区投稿，导入前请自行确认可用性）"`,
    '---',
    '',
  ];
  const note = [
    '> 本技能由 `corps/plugin/scripts/import_prompts_chat.cjs` 从 prompts.chat 导入，只带 Markdown。',
    '> 原包的脚本一律没有带进来（见 `_excluded.json`）：军团技能库只放「告诉员工怎么想」的内容，',
    '> 不放「让员工跑一段代码」的内容。正文里如果提到 `scripts/xxx.py`，那是原作者的用法，',
    '> 在本军团里**不可用**——按正文的规则与判断口径人工执行，不要试图运行它。',
    '',
  ].join('\n');
  return `${lines.join('\n')}${note}\n${body.trim()}\n`;
}

function upsertExcluded(skillsDir, entry) {
  const file = path.join(skillsDir, '_excluded.json');
  let arr = [];
  if (fs.existsSync(file)) {
    try { arr = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { arr = []; }
  }
  const i = arr.findIndex((x) => x.slug === entry.slug);
  if (i === -1) arr.push(entry); else arr[i] = entry;
  arr.sort((a, b) => a.slug.localeCompare(b.slug));
  fs.writeFileSync(file, `${JSON.stringify(arr, null, 2)}\n`, 'utf8');
}

function install(skill, opts) {
  const name = kebab(skill.slug || skill.title);
  if (!name) return { ok: false, reason: '名字规范化后为空' };
  const dir = path.join(opts.skillsDir, name);
  const skillMdPath = path.join(dir, 'SKILL.md');
  if (fs.existsSync(skillMdPath) && !opts.force) return { ok: false, reason: '已存在（不覆盖）', name };

  const { files } = splitBundle(skill.content || '');
  const skipped = files.filter((f) => SCRIPT_EXT.test(f.rel) || /(^|\/)scripts\//i.test(f.rel));
  const kept = files.filter((f) => !SCRIPT_EXT.test(f.rel) && !/(^|\/)scripts\//i.test(f.rel));
  const tooBig = kept.filter((f) => Buffer.byteLength(f.body) > MAX_FILE_BYTES);
  const write = kept.filter((f) => Buffer.byteLength(f.body) <= MAX_FILE_BYTES);

  if (opts.dryRun) {
    return { ok: true, name, dryRun: true, md: score(skill), files: write.map((f) => f.rel), skipped: skipped.map((f) => f.rel), tooBig: tooBig.map((f) => f.rel) };
  }

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(skillMdPath, buildSkillMd(skill, name), 'utf8');
  for (const f of write) {
    const target = path.join(dir, f.rel);
    if (!target.startsWith(dir)) continue; // 防目录穿越
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.body, 'utf8');
  }
  return { ok: true, name, files: write.map((f) => f.rel), skipped: skipped.map((f) => f.rel), tooBig: tooBig.map((f) => f.rel) };
}

function score(skill) {
  return splitBundle(skill.content || '').skillMd.length;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const skills = loadSkills(opts.cache);
  const bySlug = new Map(skills.map((s) => [s.slug, s]));

  if (opts.list) {
    const rows = skills.map((s) => ({
      slug: s.slug,
      script: hasScript(s) ? 'SCRIPT' : 'text',
      bytes: Buffer.byteLength(s.content || ''),
    }));
    rows.sort((a, b) => (a.script === b.script ? a.slug.localeCompare(b.slug) : a.script === 'text' ? -1 : 1));
    for (const r of rows) console.log(`${r.script}\t${String(r.bytes).padStart(8)}\t${r.slug}`);
    console.log(`\n合计 ${rows.length} 个，其中无脚本 ${rows.filter((r) => r.script === 'text').length} 个`);
    return;
  }

  let targets = [];
  if (opts.all) targets = skills.filter((s) => !hasScript(s));
  for (const slug of opts.slugs) {
    const s = bySlug.get(slug);
    if (!s) { console.error(`找不到 slug：${slug}`); continue; }
    if (hasScript(s)) console.log(`跳过（带脚本）：${slug}`);
    else targets.push(s);
  }
  if (!targets.length) { console.error('没有要导入的技能：用 --slug 或 --all-text-only'); process.exit(2); }

  let ok = 0;
  for (const s of targets) {
    const r = install(s, opts);
    if (r.ok) {
      ok += 1;
      console.log(`${r.dryRun ? '[dry] ' : ''}✓ ${r.name}  (+${r.files.length} 文件, 跳过 ${r.skipped.length})`);
    } else {
      console.log(`- ${s.slug}: ${r.reason}`);
    }
  }
  console.log(`\n完成：${ok}/${targets.length}${opts.dryRun ? '（dry-run，未写盘）' : ''}`);

  // 带脚本的技能逐个登记，便于管家按需手工调用
  if (!opts.dryRun) {
    for (const s of skills) {
      if (!hasScript(s)) continue;
      upsertExcluded(opts.skillsDir, {
        slug: s.slug,
        id: s.id,
        reason: '含脚本，按 org/skills/README.md 不进技能库',
        url: `https://prompts.chat/prompts/${s.slug}`,
        bytes: Buffer.byteLength(s.content || ''),
      });
    }
  }
}

main();
