#!/usr/bin/env node
/**
 * 技能库体检：只读、不写盘。
 *
 *   node check-skills.cjs                 # 体检 <CORPS_HOME>\org\skills
 *   node check-skills.cjs --dir <目录>
 *
 * 查 5 件事（对应 org/skills/README.md 的约定）：
 *   1. 每个技能目录都有 SKILL.md，且 frontmatter 有 name + description
 *   2. name 与目录名一致、kebab-case（DSH 对不规范的 name 会静默丢弃）
 *   3. description 长度 ≤500 字符（模型只看得到这段，超了会被截）
 *   4. 目录里有没有 .py/.sh/.js/.ps1 等可执行脚本（除 CM_ALLOWLIST 白名单）
 *   5. 正文大小（>100 KB 提示拆分，正文只在加载时才读，但太大浪费上下文）
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_DIR = process.env.DSH_CORPS_SKILLS || '<CORPS_HOME>/org/skills';
const SCRIPT_RE = /\.(py|sh|js|cjs|mjs|ts|ps1|bat|cmd)$/i;
// 允许带脚本的白名单：
//   cm-cloud-manage —— CLI 自己取票的云盘技能（见 org/skills/cm-cloud/SKILL.md）；
//   2026-12-20 创始人指示装 SkillHub 免费技能，3 个自带已审脚本的包为纯本地文件处理（无网络调用）：
//   contract-review-max / data-report-automation / excel-auto-zh（excel 的付费运行时脚本已剔除）。
const SCRIPT_ALLOWED = new Set(['cm-cloud-manage', 'contract-review-max', 'data-report-automation', 'excel-auto-zh']);
const DESC_MAX = 500;
const BODY_WARN = 100 * 1024;

function kebab(s) {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
}

function parseFrontmatter(text) {
  if (!text.startsWith('---')) return null;
  const end = text.indexOf('\n---', 3);
  if (end === -1) return null;
  const raw = text.slice(3, end).trim();
  const out = {};
  let key = null;
  for (const line of raw.split(/\r?\n/)) {
    const m = /^([A-Za-z_][\w-]*):\s?(.*)$/.exec(line);
    if (m) {
      key = m[1];
      out[key] = m[2].trim();
      continue;
    }
    // 缩进续行（description: | 的多行写法）
    if (key && /^\s+/.test(line)) out[key] = `${out[key]} ${line.trim()}`.trim();
  }
  return out;
}

function walk(dir, hits = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, hits);
    else if (SCRIPT_RE.test(e.name)) hits.push(p);
  }
  return hits;
}

function main() {
  const dirIdx = process.argv.indexOf('--dir');
  const root = dirIdx === -1 ? DEFAULT_DIR : process.argv[dirIdx + 1];
  if (!fs.existsSync(root)) {
    console.error(`✗ 技能目录不存在：${root}`);
    process.exit(2);
  }

  const problems = [];
  const warns = [];
  const rows = [];
  const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const allowShared = walk(root).filter((p) => p.includes('cm-cloud-manage'));

  for (const name of dirs) {
    const skillFile = path.join(root, name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) {
      problems.push(`${name}/ 没有 SKILL.md（不算技能，DSH 不会加载）`);
      continue;
    }
    const text = fs.readFileSync(skillFile, 'utf8');
    const fm = parseFrontmatter(text);
    if (!fm) {
      problems.push(`${name}/SKILL.md 没有 YAML frontmatter`);
      continue;
    }
    if (!fm.name) problems.push(`${name}/ 缺 frontmatter.name`);
    if (!fm.description) problems.push(`${name}/ 缺 frontmatter.description`);
    if (fm.name && fm.name !== name) problems.push(`${name}/ name="${fm.name}" 与目录名不一致`);
    if (fm.name && !kebab(fm.name)) problems.push(`${name}/ name="${fm.name}" 不是 kebab-case`);
    const desc = String(fm.description || '');
    if (desc.length > DESC_MAX) warns.push(`${name}/ description ${desc.length} 字符 > ${DESC_MAX}，会被截断`);
    if (desc.length && desc.length < 20) warns.push(`${name}/ description 只有 ${desc.length} 字符，太短（模型看不出什么时候用）`);

    const scripts = walk(path.join(root, name));
    if (scripts.length && !SCRIPT_ALLOWED.has(name)) {
      problems.push(`${name}/ 含 ${scripts.length} 个脚本（凭约定不许进技能库；应登记进 _excluded.json）`);
    }

    const bytes = Buffer.byteLength(text);
    if (bytes > BODY_WARN) warns.push(`${name}/ SKILL.md ${Math.round(bytes / 1024)} KB，建议拆 references/`);
    rows.push({ name, bytes, desc: desc.length, scripts: scripts.length });
  }

  console.log(`技能库：${root}`);
  console.log(`${'技能'.padEnd(48)}${'正文B'.padStart(8)}${'摘要'.padStart(6)}${'脚本'.padStart(6)}`);
  for (const r of rows) {
    console.log(`${r.name.padEnd(48)}${String(r.bytes).padStart(8)}${String(r.desc).padStart(6)}${String(r.scripts).padStart(6)}`);
  }
  for (const p of allowShared.length ? [] : []) console.log(p);

  console.log('');
  if (problems.length) {
    console.log(`✗ 必须修（${problems.length}）`);
    for (const p of problems) console.log(`  - ${p}`);
  } else {
    console.log('✓ 必须修：0');
  }
  if (warns.length) {
    console.log(`! 建议改（${warns.length}）`);
    for (const w of warns) console.log(`  - ${w}`);
  } else {
    console.log('! 建议改：0');
  }
  console.log(`\n合计 ${rows.length} 个技能${SCRIPT_ALLOWED.size ? `；白名单允许带脚本：${[...SCRIPT_ALLOWED].join(', ')}` : ''}`);
  process.exit(problems.length ? 1 : 0);
}

main();
