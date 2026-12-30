'use strict';

// 预设生成器的部署出口：同一份军团 rows 既写入插件源文件，也写入
// install/desired/desktop 模板。自修只改了生成器/rows、忘了带部署模板，
// 重启后仍会继续加载旧代码。只维护 BEGIN/END 之间的行与 manifest 指纹。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const BEGIN_ROW = '# @@CORPS_ROWS_BEGIN@@';
const END_ROW = '# @@CORPS_ROWS_END@@';
const TEMPLATE_REL = 'install/desired/desktop/cordis.patch.template.yml';
const MANIFEST_REL = 'install/desired/desktop/manifest.json';
const PLACEHOLDER = '${ARMYWAN_REPO}';

const sha256 = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');
const slash = value => String(value).replace(/\\/g, '/');

function portableRows(rowsText, repoRoots) {
  let result = String(rowsText).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const roots = [...new Set(repoRoots.map(root => path.resolve(root)).filter(Boolean))]
    .sort((a, b) => slash(b).length - slash(a).length);
  for (const root of roots) {
    const parts = slash(root).split('/').filter(Boolean);
    const pattern = parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]+');
    result = result.replace(new RegExp(pattern, 'gi'), () => PLACEHOLDER);
  }
  return result;
}

function renderRowsIntoTemplate(template, rowsText, repoRoots) {
  const bi = template.indexOf(BEGIN_ROW);
  const ei = template.indexOf(END_ROW);
  if (bi < 0 || ei < 0 || ei <= bi) throw new Error('部署模板缺少有效的 @@CORPS_ROWS_BEGIN/END@@ 标记');
  if (String(rowsText).includes(BEGIN_ROW) || String(rowsText).includes(END_ROW)) throw new Error('rowsText 只能是生成的行，不能包含外围模板标记');
  const safe = portableRows(rowsText, repoRoots);
  return template.slice(0, bi + BEGIN_ROW.length) + '\n' + (safe.endsWith('\n') ? safe : safe + '\n') + template.slice(ei);
}

function payloadFromRowsFile(rowsFileText) {
  const text = String(rowsFileText).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const bi = text.indexOf(BEGIN_ROW);
  const ei = text.indexOf(END_ROW);
  if (bi < 0 || ei < 0 || ei <= bi) throw new Error('rows 文件缺少有效 BEGIN/END 标记');
  const body = text.slice(bi + BEGIN_ROW.length, ei).replace(/^\n/, '').replace(/\n$/, '');
  if (body.includes(BEGIN_ROW) || body.includes(END_ROW)) throw new Error('rows 文件标记重复');
  return body + '\n';
}

function rootsFor(repoRoot, extraRoots = []) {
  return [...new Set([repoRoot, ...extraRoots].map(root => path.resolve(root)))];
}

/**
 * 让 tracked desktop 模板与 manifest 跟随生成器结果。
 * 已一致时不写文件，不刷新时间戳，重复运行保持幂等。
 */
function syncDesiredTemplate({ repoRoot, rowsText, extraRoots = [], now = new Date() }) {
  const templatePath = path.join(repoRoot, TEMPLATE_REL);
  const manifestPath = path.join(repoRoot, MANIFEST_REL);
  if (!fs.existsSync(templatePath)) return { updated: false, skipped: '模板不存在' };
  if (!fs.existsSync(manifestPath)) throw new Error('部署模板缺少 manifest.json，拒绝生成无校验指纹的模板');

  const roots = rootsFor(repoRoot, extraRoots);
  const oldRaw = fs.readFileSync(templatePath, 'utf8');
  const oldTemplate = oldRaw.replace(/\r\n/g, '\n');
  const expected = renderRowsIntoTemplate(oldTemplate, rowsText, roots);
  const hash = sha256(expected);
  const bytes = Buffer.byteLength(expected, 'utf8');
  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw);
  const current = manifest.files?.['cordis.patch.template.yml'];
  const templateChanged = oldTemplate !== expected;
  const manifestChanged = !current || current.sha256 !== hash || current.bytes !== bytes;

  if (templateChanged) fs.writeFileSync(templatePath, expected, 'utf8');
  if (manifestChanged) {
    if (!manifest.files || typeof manifest.files !== 'object') manifest.files = {};
    manifest.files['cordis.patch.template.yml'] = { sha256: hash, bytes };
  }
  if (templateChanged || manifestChanged) {
    manifest.exportedAt = now.toISOString();
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }
  return { updated: templateChanged || manifestChanged, templateChanged, manifestChanged, sha256: hash, bytes };
}

/**
 * 只读检查：部署模板的 rows 区是否落后于当前生成结果，manifest 是否对得上。
 * 缺少部署模板时报告 template-missing，避免把未同步误判为健康。
 */
function inspectDesiredTemplateSync({ repoRoot, rowsText, extraRoots = [] }) {
  const templatePath = path.join(repoRoot, TEMPLATE_REL);
  const manifestPath = path.join(repoRoot, MANIFEST_REL);
  if (!fs.existsSync(templatePath)) return { ok: false, issues: ['template-missing'] };
  const actual = fs.readFileSync(templatePath, 'utf8').replace(/\r\n/g, '\n');
  let expected;
  let payload = rowsText;
  try {
    if (payload.includes(BEGIN_ROW) || payload.includes(END_ROW)) payload = payloadFromRowsFile(payload);
    expected = renderRowsIntoTemplate(actual, payload, rootsFor(repoRoot, extraRoots));
  }
  catch { return { ok: false, issues: ['template-invalid'] }; }
  const issues = [];
  if (actual !== expected) issues.push('template-out-of-sync');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch { issues.push('template-manifest-mismatch'); return { ok: false, issues }; }
  const entry = manifest.files?.['cordis.patch.template.yml'];
  if (!entry || entry.sha256 !== sha256(expected) || entry.bytes !== Buffer.byteLength(expected, 'utf8')) {
    issues.push('template-manifest-mismatch');
  }
  return { ok: issues.length === 0, issues, sha256: sha256(expected), bytes: Buffer.byteLength(expected, 'utf8') };
}

module.exports = { BEGIN_ROW, END_ROW, TEMPLATE_REL, MANIFEST_REL, portableRows, payloadFromRowsFile, renderRowsIntoTemplate, syncDesiredTemplate, inspectDesiredTemplateSync };
