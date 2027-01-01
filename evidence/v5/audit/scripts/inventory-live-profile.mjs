// Machine-readable live DSH profile inventory (read-only; no secret values output).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const P = 'C:/Users/<user>/.dsh/profiles/desktop';
const require = createRequire(P + '/package.json');
const yaml = require('js-yaml');
const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (d) => '<js>' });
const schema = yaml.DEFAULT_SCHEMA.extend([jsType]);
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const now = new Date().toISOString();
const pkg = JSON.parse(fs.readFileSync(P + '/package.json', 'utf8'));
const patchText = fs.readFileSync(P + '/cordis.patch.yml', 'utf8');
const patch = yaml.load(patchText, { schema });
const keyFiles = ['cordis.patch.yml', 'package.json', 'cordis.yml', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'];
const files = {};
for (const f of keyFiles) { const fp = path.join(P, f); if (fs.existsSync(fp)) files[f] = { size: fs.statSync(fp).size, sha256: sha(fp), mtime: fs.statSync(fp).mtime.toISOString() }; }
// classify rows
const rowInfo = patch.map((r) => {
  if (Array.isArray(r.insert)) return { kind: 'insert', ids: r.insert.map(x => x.id) };
  return { kind: 'row', id: r.id, name: r.name || null, disabled: r.disabled === undefined ? null : !!r.disabled, configKeys: r.config && typeof r.config === 'object' ? Object.keys(r.config) : [] };
});
const presetRows = patch.filter(r => Array.isArray(r.insert)).flatMap(r => r.insert).filter(x => String(x.id).startsWith('preset-')).length;
const ui = patch.find(r => r.id === 'ui-settings');
const uiAccount = patch.find(r => r.id === 'ui-settings-account');
const llm = patch.find(r => r.id === 'llm-pi-ai');
const prov = llm?.config?.providers?.['qwen-token-plan-cn'];
const defaultModel = patch.find(r => r.id === 'agent-default-model');
const imgInsert = patch.find(r => Array.isArray(r.insert) && r.insert.some(x => x.id === 'dsh-qwen-image-generate'));
const imgRow = imgInsert?.insert.find(x => x.id === 'dsh-qwen-image-generate');
const winRow = patch.find(r => r.id === 'windows-mcp-bridge');
// scan all patch/bundle patches for mcp client rows
const found = [];
for (const dir of [P + '/node_modules']) {
  const walk = (d, depth) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.pnpm' || e.name === '.bin') continue;
      const fp = path.join(d, e.name);
      if (e.isDirectory() && depth < 4) walk(fp, depth + 1);
      else if (e.isFile() && e.name === 'cordis.patch.yml') found.push(fp);
    }
  };
  walk(dir, 1);
}
const mcpRegs = [];
const activeBundles = pkg.dsh?.profile?.bundles || [];
for (const fp of found) {
  const rel = fp.replace(P + '/', '');
  const pkgDir = path.dirname(fp);
  let pname = null; try { pname = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8')).name; } catch {}
  let d; try { d = yaml.load(fs.readFileSync(fp, 'utf8'), { schema }); } catch { d = null; }
  const all = [];
  for (const r of d || []) { if (Array.isArray(r.insert)) all.push(...r.insert); else all.push(r); }
  for (const r of all) if (r.name === '@deepseek-ai/dsh-mcp-client') mcpRegs.push({ sourceFile: rel, package: pname, activeBundle: activeBundles.includes(pname), id: r.id, name: r.name || null, serverName: r.config?.serverName || null, disabled: r.disabled ?? null, transport: r.config?.transport || null, command: typeof r.config?.command === 'string' ? r.config.command : '<js>', args: Array.isArray(r.config?.args) ? r.config.args.join(' ') : null });
}
// counts of old-corps mentions in active profile config (excluding backups)
const countMentions = (term) => {
  let n = 0; const hits = [];
  for (const f of ['cordis.patch.yml', 'package.json', 'cordis.yml', 'pnpm-workspace.yaml']) {
    const fp = path.join(P, f); if (!fs.existsSync(fp)) continue;
    const t = fs.readFileSync(fp, 'utf8'); const c = t.split(term).length - 1; if (c) { n += c; hits.push({ file: f, count: c }); }
  }
  return { total: n, hits };
};
const oldMentions = { 'digital-corps': countMentions('digital-corps'), 'preset-dc': countMentions('preset-dc'), 'preset-ai-steward': countMentions('preset-ai-steward'), 'CORPS_HOME': countMentions('CORPS_HOME') };
const nmHasDigitalCorps = fs.existsSync(path.join(P, 'node_modules', '@local', 'dsh-digital-corps'));
const inv = {
  generatedAt: now, profile: P, keyFiles: files,
  bundles: { count: activeBundles.length, list: activeBundles },
  dependencies: { count: Object.keys(pkg.dependencies || {}).length, names: Object.keys(pkg.dependencies || {}) },
  patch: {
    sizeBytes: fs.statSync(P + '/cordis.patch.yml').size, chars: patchText.length, topLevelEntries: patch.length, rows: rowInfo,
    topLevelRowCount: rowInfo.filter(r => r.kind === 'row').length,
    insertEntryIds: rowInfo.filter(r => r.kind === 'insert').flatMap(r => r.ids),
    presetRowCount: presetRows,
    disabledRows: rowInfo.filter(r => r.kind === 'row' && r.disabled === true).map(r => r.id),
  },
  uiSettings: { exists: !!ui, config: ui?.config ?? null, enabled: ui?.config?.enabled ?? null, uiSettingsAccountDevTools: uiAccount?.config?.developerTools ?? null },
  llm: { providerId: 'qwen-token-plan-cn', baseURL: prov?.baseURL || null, apiKeyEnv: prov?.apiKeyEnv || null, models: (prov?.models || []).map(m => ({ id: m.id, name: m.name, contextWindow: m.contextWindow, maxTokens: m.maxTokens, input: m.input })), defaultModel: defaultModel?.config ?? null },
  qwenImage: imgRow ? { id: imgRow.id, name: imgRow.name, apiKeyEnv: imgRow.config?.apiKeyEnv ?? null, baseUrl: imgRow.config?.baseUrl ?? null, defaultModel: imgRow.config?.defaultModel ?? null, defaultVideoModel: imgRow.config?.defaultVideoModel ?? null, defaultVideoResolution: imgRow.config?.defaultVideoResolution ?? null, recipe: imgRow.config?.defaultSize ?? null, visionModel: imgRow.config?.defaultVisionModel ?? null } : null,
  mcp: { registrations: mcpRegs.map(r => ({ ...r, disabled: r.id === 'windows-mcp-bridge' ? ((winRow?.disabled) === undefined ? r.disabled : !!winRow.disabled) : r.disabled, effectiveDisabled: r.id === 'windows-mcp-bridge' ? (winRow?.disabled === undefined ? r.disabled : !!winRow.disabled) : !!r.disabled, overriddenByProfile: r.id === 'windows-mcp-bridge' && winRow ? true : false })), distinctServerNames: [...new Set(mcpRegs.map(x => x.serverName).filter(Boolean))], windowBridge: winRow ? { id: winRow.id, disabled: winRow.disabled ?? null, serverName: winRow.config?.serverName || null, transport: winRow.config?.transport || null, command: winRow.config?.command || null, args: winRow.config?.args || null, excludedTools: (winRow.config?.args || []).join(' ') } : null, absentUpstream: ['codebase-memory', 'Agent-Reach', 'OpenFilm', 'reel', 'reach', 'openfilm'] },
  oldDigitalCorps: { activeConfigMentions: oldMentions, nodeModulesHasDigitalCorps: nmHasDigitalCorps, backupHasOldPresets: fs.existsSync(path.join(P, 'backups/layout-20261228/presets.js')), backupFiles: fs.existsSync(path.join(P, 'backups/layout-20261228')) ? fs.readdirSync(path.join(P, 'backups/layout-20261228')).map(f => ({ name: f, size: fs.statSync(path.join(P, 'backups/layout-20261228', f)).size, sha256: sha(path.join(P, 'backups/layout-20261228', f)) })) : [] },
};
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/inventory-live-profile.json', JSON.stringify(inv, null, 2));
console.log(JSON.stringify({ bundles: inv.bundles.count, patchSize: inv.patch.sizeBytes, topLevel: inv.patch.topLevelEntries, topRows: inv.patch.topLevelRowCount, presetRows, disabled: inv.patch.disabledRows, ui: inv.uiSettings, models: inv.llm.models, defaultModel: inv.llm.defaultModel, mcp: inv.mcp.registrations, distinctServers: inv.mcp.distinctServerNames, oldMentions: inv.oldDigitalCorps.activeConfigMentions, backupHasOld: inv.oldDigitalCorps.backupHasOldPresets }, null, 1));

