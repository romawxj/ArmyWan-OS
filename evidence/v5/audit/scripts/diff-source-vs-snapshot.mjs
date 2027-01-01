// Diff old source presets.js vs e6cb164 profile snapshot: ids, order, plugin multisets.
import fs from 'node:fs';
const src = await import('file:///E:/dsh-workspace/v5-audit/old-digital-corps/corps-archive/plugins/dsh-digital-corps/presets.js');
const snap = JSON.parse(fs.readFileSync('E:/ArmyWan/evidence/v5/audit/old-profile-snapshot-preset-summary.json', 'utf8'));
function flat(arr, out = []) { for (const pl of arr || []) { if (pl && (pl.group || pl.name === 'cordis:group')) flat(pl.config, out); else out.push(pl); } return out; }
const source = src.CORPS_PRESETS.map(p => ({ rowId: p.id, cfgId: p.config.id, order: p.config.order, plugins: flat(p.config.plugins).map(x => x.name), ids: flat(p.config.plugins).map(x => x.id), raw: p }));
console.log('source ids == snapshot ids in order:', JSON.stringify(source.map(x => x.rowId)) === JSON.stringify(snap.presets.map(x => x.rowId)));
const diffs = [];
for (let i = 0; i < source.length; i++) {
  const a = source[i], b = snap.presets[i];
  if (a.rowId !== b.rowId || a.order !== b.order || a.plugins.length !== b.pluginNames.length) diffs.push({ i, a: a.rowId, b: b.rowId, srcOrder: a.order, snapOrder: b.order, srcN: a.plugins.length, snapN: b.pluginNames.length });
}
console.log('rows differing in id/order/count:', diffs.length);
for (const d of diffs) console.log(JSON.stringify(d));
for (let i = 0; i < source.length; i++) {
  const a = source[i], b = snap.presets[i];
  const ca = new Map(), cb = new Map();
  for (const n of a.plugins) ca.set(n, (ca.get(n) || 0) + 1);
  for (const n of b.pluginNames) cb.set(n, (cb.get(n) || 0) + 1);
  const all = new Set([...ca.keys(), ...cb.keys()]);
  const d = [...all].filter(n => (ca.get(n) || 0) !== (cb.get(n) || 0)).map(n => `${n}: src ${ca.get(n) || 0} / snap ${cb.get(n) || 0}`);
  if (d.length) console.log(a.rowId, 'plugin multiset diff =>', d.join('; '));
}
// Look for named digital-corps plugins in raw source
for (const p of source) { const hit = p.ids.filter(id => /corps/.test(id)); if (hit.length) console.log('corps plugin ids', p.rowId, '=>', hit.join(', ')); }
// compare persona lengths as proxy for content drift
let personaSame = 0, personaDiff = [];
for (const p of source) {
  const srcP = p.raw.config.plugins.flatMap(x => x.name === 'cordis:group' ? x.config : [x]).find(x => x.name === '@deepseek-ai/dsh-persona');
  // snapshot persona text not in summary; skip
}
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/source-vs-snapshot-diff.json', JSON.stringify({ sourceSha256: 'c79734f61689e9c3307a4c8bd34be207726e0e0581023e0264cacc220d6ba912', sourcePresets: source.length, sourcePluginInstances: source.reduce((n, p) => n + p.plugins.length, 0), snapshotPresets: snap.presets.length, snapshotPluginInstances: snap.pluginInstances, diffs }, null, 2));

