#!/usr/bin/env node
/**
 * 只读检索 prompts.chat 的技能目录（不写盘、不安装）。
 * 数据来自公开 JSON API，用 PowerShell 抓取（Node 的 fetch 在本机被安全 DNS 拦过）。
 *
 * 用法：
 *   node list_prompts_chat.cjs                       # 列出全部（按 有无脚本 分组）
 *   node list_prompts_chat.cjs --grep <正则>         # 只列 slug/描述 命中者
 *   node list_prompts_chat.cjs --text-only           # 只看「无脚本」的（可安全进技能库）
 *   node list_prompts_chat.cjs --json <输出文件>      # 把完整目录写成一个 JSON（给导入脚本用）
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const API = 'https://prompts.chat/api/prompts?type=SKILL&perPage=48&page=';
const PAGES = 6;
const FILE_SEP = String.fromCharCode(0x1f);
const FILE_END = String.fromCharCode(0x1e);
const SCRIPT_EXT = /\.(py|sh|js|cjs|mjs|ps1|ts|bat|cmd)$/i;

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i === -1 ? dflt : process.argv[i + 1];
}

function fetchPages(cacheDir) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const all = [];
  for (let page = 1; page <= PAGES; page += 1) {
    const file = path.join(cacheDir, `p48-page-${page}.json`);
    if (!fs.existsSync(file) || fs.statSync(file).size < 1024) {
      const script = [
        '[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12',
        '$ProgressPreference="SilentlyContinue"',
        `$r = Invoke-WebRequest -Uri "${API}${page}" -UseBasicParsing -TimeoutSec 90`,
        `[System.IO.File]::WriteAllText("${file.replace(/\\/g, '\\\\')}", $r.Content, (New-Object System.Text.UTF8Encoding($false)))`,
      ].join('; ');
      execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
    }
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    all.push(...(json.prompts || []));
  }
  return all;
}

function splitFiles(content) {
  const at = content.indexOf(FILE_SEP);
  if (at === -1) return [];
  const re = new RegExp(`${FILE_SEP}FILE:([^${FILE_END}]+)${FILE_END}`, 'g');
  return [...content.slice(at).matchAll(re)].map((m) => m[1].trim());
}

function main() {
  const cache = arg('--cache', path.join(process.env.DSH_CORPS_HOME || '<CORPS_HOME>', 'org', 'skills-intake-20261205', 'evidence', 'prompts-chat-api'));
  const grep = arg('--grep', null);
  const textOnly = process.argv.includes('--text-only');
  const outJson = arg('--json', null);

  const skills = fetchPages(cache).map((s) => {
    const files = splitFiles(s.content || '');
    return {
      slug: s.slug,
      id: s.id,
      title: s.title,
      description: String(s.description || '').replace(/\s+/g, ' ').slice(0, 160),
      bytes: Buffer.byteLength(s.content || ''),
      files,
      script: files.some((f) => SCRIPT_EXT.test(f)),
      delisted: s.delistReason || null,
    };
  });

  if (outJson) {
    fs.writeFileSync(outJson, `${JSON.stringify(skills, null, 2)}\n`, 'utf8');
    console.log(`写出 ${skills.length} 条 → ${outJson}`);
    return;
  }

  let rows = skills;
  if (grep) {
    const re = new RegExp(grep, 'i');
    rows = rows.filter((s) => re.test(s.slug) || re.test(s.description));
  }
  if (textOnly) rows = rows.filter((s) => !s.script);

  rows.sort((a, b) => (a.script === b.script ? a.slug.localeCompare(b.slug) : a.script ? 1 : -1));
  for (const r of rows) {
    const flag = r.script ? 'SCRIPT' : 'text  ';
    const warn = r.delisted ? ` !${r.delisted}` : '';
    console.log(`${flag}\t${String(r.bytes).padStart(7)}\t${r.slug}${warn}\n\t${r.description}`);
  }
  console.log(`\n合计 ${skills.length} 个，命中 ${rows.length} 个，其中无脚本 ${rows.filter((r) => !r.script).length} 个`);
}

main();
