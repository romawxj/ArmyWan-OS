import fs from 'node:fs';
import path from 'node:path';

// Skill files shipped inside the DSH installation. These live in the desktop
// app.asar on Windows, so walking profile/node_modules alone cannot see them.
const PACKAGED_SKILLS = [
  { packageName: '@deepseek-ai/dsh-agent-preset', relativePath: 'skills/dsh-doc/SKILL.md' },
  { packageName: '@deepseek-ai/dsh-agent-preset', relativePath: 'skills/dsh-upgrade-plugin/SKILL.md' },
  { packageName: '@deepseek-ai/dsh-skill-office', relativePath: 'assets/office/SKILL.md' },
  { packageName: '@deepseek-ai/dsh-sandbox-windows-acl', relativePath: 'assets/diagnose-windows-sandbox-acl/SKILL.md' },
  { packageName: '@deepseek-ai/dsh-cua', relativePath: 'assets/computer-use.md' },
];

const MARKET_PACKAGE = 'dshmarket';
const MARKET_SKILL_ID = 'dsh-market-install-card';
const MARKET_SKILL_FILE = 'lib/action-cards.js';
const MARKET_FALLBACK_DESCRIPTION = 'Offer a clickable community plugin install card below an answer when recommending a plugin from dsh-market.';

export function resolveDshInstallDir(env = process.env) {
  if (typeof env.DSH_INSTALL_DIR === 'string' && env.DSH_INSTALL_DIR.trim()) return env.DSH_INSTALL_DIR.trim();
  const executable = typeof env.DSH_NODE_EXECUTABLE === 'string' ? env.DSH_NODE_EXECUTABLE.trim() : '';
  if (!executable) return '';
  const candidate = path.join(path.dirname(executable), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh');
  const archive = path.join(path.dirname(executable), 'resources', 'app.asar');
  return fs.existsSync(archive) ? candidate : '';
}

/**
 * Open the package directory represented by DSH_INSTALL_DIR. Normal installs
 * place it inside app.asar; unpacked/dev installs are ordinary directories.
 */
function openPackageSource(installDir) {
  const normalized = String(installDir || '').replaceAll('\\', '/');
  const match = normalized.match(/^(.*?\.asar)(?:\/(.*))?$/i);
  if (!match) {
    const base = path.resolve(installDir, '..', '..');
    if (!fs.existsSync(path.join(installDir, 'package.json'))) return null;
    return {
      read(relative) {
        const file = path.join(base, ...relative.split('/'));
        try { return fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : null; } catch { return null; }
      },
      close() {},
    };
  }

  const archivePath = path.resolve(match[1]);
  const installInner = String(match[2] || '').replace(/^\/+|\/+$/g, '');
  const base = path.posix.dirname(path.posix.dirname(installInner));
  let fd;
  try {
    fd = fs.openSync(archivePath, 'r');
    const size = fs.fstatSync(fd).size;
    if (size < 16) throw new Error('ASAR header is truncated');
    const prefix = Buffer.alloc(16);
    fs.readSync(fd, prefix, 0, prefix.length, 0);
    const headerSize = prefix.readUInt32LE(4);
    const jsonSize = prefix.readUInt32LE(12);
    if (headerSize < 16 || jsonSize > size - 16) throw new Error('ASAR header size is invalid');
    const headerBuffer = Buffer.alloc(jsonSize);
    fs.readSync(fd, headerBuffer, 0, jsonSize, 16);
    const header = JSON.parse(headerBuffer.toString('utf8'));
    const dataOffset = 8 + headerSize;
    return {
      read(relative) {
        const normalizedRelative = path.posix.normalize(relative);
        if (normalizedRelative === '..' || normalizedRelative.startsWith('../') || normalizedRelative.startsWith('/')) return null;
        const parts = [...base.split('/').filter(Boolean), ...normalizedRelative.split('/').filter(Boolean)];
        if (!parts.length || parts.some((part) => part === '..' || part === '.')) return null;
        let node = header;
        for (const part of parts) {
          if (!node || !node.files || !Object.hasOwn(node.files, part)) return null;
          node = node.files[part];
        }
        if (!node || node.files || node.link) return null;
        if (node.unpacked) {
          const unpacked = path.join(`${archivePath}.unpacked`, ...parts);
          try { return fs.existsSync(unpacked) ? fs.readFileSync(unpacked, 'utf8') : null; } catch { return null; }
        }
        const bytes = Number(node.size);
        const offset = Number(node.offset);
        if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > 16 * 1024 * 1024 || !Number.isSafeInteger(offset) || offset < 0) return null;
        const output = Buffer.alloc(bytes);
        const read = fs.readSync(fd, output, 0, bytes, dataOffset + offset);
        return read === bytes ? output.toString('utf8') : null;
      },
      close() { try { fs.closeSync(fd); } catch {} fd = undefined; },
    };
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    throw error;
  }
}

function fallbackSkillName(relativePath) {
  const base = path.posix.basename(relativePath);
  if (!/^skill\.md$/i.test(base)) return base.replace(/\.md$/i, '');
  return path.posix.basename(path.posix.dirname(relativePath));
}

function marketRegistrationText(profilePackage, nodeModulesDir) {
  const bundles = Array.isArray(profilePackage?.dsh?.profile?.bundles) ? profilePackage.dsh.profile.bundles : [];
  if (!bundles.includes(MARKET_PACKAGE)) return '';
  const file = path.join(nodeModulesDir, ...MARKET_PACKAGE.split('/'), ...MARKET_SKILL_FILE.split('/'));
  try { return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; }
}

/**
 * Return raw text/metadata only; never import or execute third-party plugin
 * code. dshmarket registers its skill dynamically, so its plain exported
 * declaration is the static evidence we can safely read.
 */
export function discoverDshBuiltinSkills({ installDir, profilePackage = null, nodeModulesDir = null } = {}) {
  const entries = [];
  const warnings = [];
  if (!installDir) return { entries, warnings };
  let source;
  try {
    source = openPackageSource(installDir);
  } catch (error) {
    warnings.push(`未能读取 DSH 安装包（${installDir}）：${error.message}。安装包内置 Skill 未计入，可设置 DSH_INSTALL_DIR 后重试。`);
    return { entries, warnings };
  }
  if (!source) {
    warnings.push(`未找到 DSH 安装包目录（${installDir}）。安装包内置 Skill 未计入，可设置 DSH_INSTALL_DIR 后重试。`);
    return { entries, warnings };
  }
  try {
    for (const item of PACKAGED_SKILLS) {
      const relative = `${item.packageName}/${item.relativePath}`;
      const text = source.read(relative);
      if (typeof text !== 'string') {
        warnings.push(`DSH 安装包未提供 ${relative}，本次未计入对应内置 Skill。`);
        continue;
      }
      entries.push({
        key: `builtin:${item.packageName}:${item.relativePath}`,
        packageName: item.packageName,
        relativePath: item.relativePath,
        fallbackName: fallbackSkillName(item.relativePath),
        sourceKind: 'packaged',
        text,
      });
    }
  } finally {
    source.close();
  }

  const marketText = nodeModulesDir ? marketRegistrationText(profilePackage, nodeModulesDir) : '';
  if (marketText && marketText.includes('MARKET_ACTION_CARD_SKILL_CANDIDATE') && marketText.includes('skillProvider')) {
    const block = marketText.match(/MARKET_ACTION_CARD_SKILL_CANDIDATE\s*=\s*\{([\s\S]*?)\n\};/);
    const name = block && block[1].match(/\bname:\s*['"]([^'"]+)['"]/)?.[1];
    const description = block && block[1].match(/\bdescription:\s*['"]([^'"]+)['"]/)?.[1];
    if (name === MARKET_SKILL_ID) {
      entries.push({
        key: `runtime:${MARKET_PACKAGE}:${MARKET_SKILL_FILE}:${MARKET_SKILL_ID}`,
        packageName: MARKET_PACKAGE,
        relativePath: MARKET_SKILL_FILE,
        fallbackName: MARKET_SKILL_ID,
        id: MARKET_SKILL_ID,
        name: MARKET_SKILL_ID,
        description: description || MARKET_FALLBACK_DESCRIPTION,
        sourceKind: 'runtime-market',
      });
    } else {
      warnings.push(`dshmarket 已安装，但未从其源码中静态识别到 ${MARKET_SKILL_ID}；该运行时注册的 Skill 可能未计入。`);
    }
  }
  return { entries, warnings };
}
