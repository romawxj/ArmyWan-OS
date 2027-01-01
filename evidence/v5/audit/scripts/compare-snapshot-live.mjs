// Compare e6cb164 profile snapshot (old) vs live profile patch (new).
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/<user>/.dsh/profiles/desktop/package.json');
const yaml = require('js-yaml');
const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: () => '<js>' });
const schema = yaml.DEFAULT_SCHEMA.extend([jsType]);
const oldDoc = yaml.load(fs.readFileSync('E:/dsh-workspace/v5-audit/old-profile-snapshot-e6cb164/cordis.patch.yml', 'utf8'), { schema });
const newDoc = yaml.load(fs.readFileSync('C:/Users/<user>/.dsh/profiles/desktop/cordis.patch.yml', 'utf8'), { schema });
const oldMap = new Map(), newMap = new Map();
for (const r of oldDoc) if (!Array.isArray(r.insert)) oldMap.set(r.id, r);
for (const r of newDoc) if (!Array.isArray(r.insert)) newMap.set(r.id, r);
const oldInsertIds = oldDoc.filter(r => Array.isArray(r.insert)).flatMap(r => r.insert.map(x => x.id));
const newInsertIds = newDoc.filter(r => Array.isArray(r.insert)).flatMap(r => r.insert.map(x => x.id));
const ids = [...new Set([...oldMap.keys(), ...newMap.keys()])];
const rowDiffs = [];
for (const id of ids) {
  const a = oldMap.get(id), b = newMap.get(id);
  if (!a) { rowDiffs.push({ id, kind: 'only-live' }); continue; }
  if (!b) { rowDiffs.push({ id, kind: 'only-old' }); continue; }
  const ak = Object.keys(a).sort().join(','), bk = Object.keys(b).sort().join(',');
  const ca = JSON.stringify(a.config ?? null), cb = JSON.stringify(b.config ?? null);
  if (ak !== bk || ca !== cb) rowDiffs.push({ id, kind: 'changed', oldKeys: Object.keys(a), newKeys: Object.keys(b), oldDisabled: a.disabled ?? null, newDisabled: b.disabled ?? null, configEqual: ca === cb, oldConfigKeys: a.config ? Object.keys(a.config) : [], newConfigKeys: b.config ? Object.keys(b.config) : [] });
}
console.log('old top rows:', oldMap.size, 'new top rows:', newMap.size, 'only-old:', rowDiffs.filter(d=>d.kind==='only-old').map(d=>d.id), 'only-live:', rowDiffs.filter(d=>d.kind==='only-live').map(d=>d.id));
console.log('changed rows:'); for (const d of rowDiffs.filter(d => d.kind === 'changed')) console.log(' ', d.id, '| configEqual=' + d.configEqual, '| oldDisabled=' + d.oldDisabled, 'newDisabled=' + d.newDisabled, '| newKeys=' + (d.newConfigKeys||[]).join(','));
console.log('old insert ids:', oldInsertIds.join(', '));
console.log('new insert ids:', newInsertIds.join(', '));
// detail helpful rows
const pick = (r) => ({ id: r?.id, disabled: r?.disabled, config: r?.config });
console.log('ui-settings old:', JSON.stringify(pick(oldMap.get('ui-settings'))), '| new:', JSON.stringify(pick(newMap.get('ui-settings'))));
console.log('ui-settings-account old:', JSON.stringify(pick(oldMap.get('ui-settings-account'))), '| new:', JSON.stringify(pick(newMap.get('ui-settings-account'))));
console.log('ui-chat old:', JSON.stringify(pick(oldMap.get('ui-chat'))), '| new:', JSON.stringify(pick(newMap.get('ui-chat'))));
console.log('ui-cua old:', JSON.stringify(pick(oldMap.get('ui-cua'))), '| new:', JSON.stringify(pick(newMap.get('ui-cua'))));
const oimg = oldDoc.find(r => Array.isArray(r.insert)).insert[0], nimg = newDoc.find(r => Array.isArray(r.insert)).insert.find(x => x.id === 'dsh-qwen-image-generate');
const ok = Object.keys(oimg.config || {}), nk = Object.keys(nimg.config || {});
console.log('qwen-image old keys:', ok.join(','), '| new keys:', nk.join(','));
console.log('qwen-image keys only new:', nk.filter(k => !ok.includes(k)), 'only old:', ok.filter(k => !nk.includes(k)));
for (const k of nk) if (ok.includes(k) && JSON.stringify(oimg.config[k]) !== JSON.stringify(nimg.config[k])) console.log('  qwen-image changed', k, 'old=', JSON.stringify(oimg.config[k]).slice(0,120), 'new=', JSON.stringify(nimg.config[k]).slice(0,120));
const op = oldMap.get('llm-pi-ai'), np = newMap.get('llm-pi-ai');
console.log('llm old baseURL:', op?.config?.providers?.['qwen-token-plan-cn']?.baseURL, '| apiKeyEnv:', op?.config?.providers?.['qwen-token-plan-cn']?.apiKeyEnv);
console.log('llm old models:', JSON.stringify((op?.config?.providers?.['qwen-token-plan-cn']?.models || []).map(m => m.id)), '| new models:', JSON.stringify((np?.config?.providers?.['qwen-token-plan-cn']?.models || []).map(m => m.id)));
console.log('default model old:', JSON.stringify(oldMap.get('agent-default-model')?.config), '| new:', JSON.stringify(newMap.get('agent-default-model')?.config));
console.log('better-sidebar old:', JSON.stringify(pick(oldMap.get('better-sidebar'))).slice(0, 600));
const out = { generatedAt: new Date().toISOString(), oldTopRows: oldMap.size, newTopRows: newMap.size, oldInsertIds, newInsertIds, rowDiffs, qwenImage: { onlyNewKeys: nk.filter(k => !ok.includes(k)), onlyOldKeys: ok.filter(k => !nk.includes(k)) }, oldUiSettings: pick(oldMap.get('ui-settings')), newUiSettings: pick(newMap.get('ui-settings')) };
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/snapshot-vs-live-diff.json', JSON.stringify(out, null, 2));
