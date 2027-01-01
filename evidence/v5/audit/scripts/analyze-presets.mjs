// Full structured analysis of the 35 old preset rows from the e6cb164 profile snapshot.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const require = createRequire('C:/Users/<user>/.dsh/profiles/desktop/package.json');
const yaml = require('js-yaml');
const DIR = 'E:/dsh-workspace/v5-audit/old-profile-snapshot-e6cb164';
const text = fs.readFileSync(DIR + '/cordis.patch.yml', 'utf8');
const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (d) => '<js>' });
const doc = yaml.load(text, { schema: yaml.DEFAULT_SCHEMA.extend([jsType]) });
const rows = doc.find(r => Array.isArray(r.insert) && r.insert.some(x => String(x.id).startsWith('preset-'))).insert;

function flattenPlugins(list, out = []) {
  for (const p of list || []) {
    if (p.name === 'cordis:group' || p.group) { flattenPlugins(p.config, out); continue; }
    out.push(p);
  }
  return out;
}
const summary = [];
const nameFreq = new Map();
let pluginInstances = 0;
for (const r of rows) {
  const flat = flattenPlugins(r.config.plugins);
  pluginInstances += flat.length;
  for (const p of flat) nameFreq.set(p.name, (nameFreq.get(p.name) || 0) + 1);
  const names = flat.map(p => p.name);
  summary.push({
    rowId: r.id, id: r.config.id, name: r.config.name, order: r.config.order, description: r.config.description,
    pluginCount: flat.length, pluginNames: names,
    tools: flat.filter(p => /tool|mcp|bash|shell|fs|file|skill/i.test(p.name)).map(p => p.name),
  });
}
console.log('rows', rows.length, 'pluginInstances', pluginInstances, 'distinct plugin names', nameFreq.size);
console.log('\n== plugin name frequency across 35 presets ==');
[...nameFreq.entries()].sort((a,b)=>b[1]-a[1]).forEach(([n,c])=>console.log(String(c).padStart(3), n));
console.log('\n== per-preset plugin count and non-@deepseek-ai names ==');
for (const s of summary) {
  const odd = s.pluginNames.filter(n => !String(n).startsWith('@deepseek-ai/'));
  console.log(`${s.rowId.padEnd(22)} ${String(s.pluginCount).padStart(2)}  ${odd.join(' , ')}`);
}
console.log('\n== rows with unique plugins ==');
for (const s of summary) {
  const uniq = s.pluginNames.filter(n => nameFreq.get(n) === 1);
  if (uniq.length) console.log(s.id, '=>', uniq.join(', '));
}
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/old-profile-snapshot-preset-summary.json', JSON.stringify({ source: 'e6cb164:corps-archive/profile-snapshot/cordis.patch.yml', sha256: crypto.createHash('sha256').update(text).digest('hex'), size: Buffer.byteLength(text), rows: rows.length, pluginInstances, distinctPluginNames: nameFreq.size, pluginNameFrequency: Object.fromEntries([...nameFreq.entries()].sort((a,b)=>b[1]-a[1])), presets: summary }, null, 2));
console.log('\nwrote old-profile-snapshot-preset-summary.json');
