// Analyze the e6cb164 profile snapshot (old DSH profile layer) without dumping secrets.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/<user>/.dsh/profiles/desktop/package.json');
const yaml = require('js-yaml');

const DIR = 'E:/dsh-workspace/v5-audit/old-profile-snapshot-e6cb164';
const text = fs.readFileSync(DIR + '/cordis.patch.yml', 'utf8');
const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (d) => '<js:' + String(d).slice(0, 80) + '>' });
const schema = yaml.DEFAULT_SCHEMA.extend([jsType]);
let doc;
try { doc = yaml.load(text, { schema }); } catch (e) { console.log('parse error:', e.message); process.exit(1); }
console.log('top-level entries:', doc.length);
for (let i = 0; i < doc.length; i++) {
  const r = doc[i] || {};
  if (Array.isArray(r.insert)) {
    console.log(`[${i}] insert x${r.insert.length}:`, r.insert.map(x => x?.id).join(', ').slice(0, 2000));
  } else {
    console.log(`[${i}]`, JSON.stringify({ id: r.id, name: r.name, disabled: r.disabled, keys: Object.keys(r) }));
  }
}
const insert = doc.find(r => Array.isArray(r.insert) && r.insert.some(x => String(x?.id).startsWith('preset-dc')));
if (insert) {
  const rows = insert.insert;
  const presets = rows.filter(r => String(r.id).startsWith('preset-'));
  console.log('\ninsert entries:', rows.length, '| preset-* :', presets.length, '| non-preset:', rows.filter(r => !String(r.id).startsWith('preset-')).map(r => r.id + '<' + r.name + '>'));
  console.log('preset order (file order):');
  presets.forEach((p, i) => console.log(i, p.id, '| cfg.id=' + p.config?.id, '| order=' + p.config?.order, '|', p.config?.name));
  // plugin names frequency
  const names = new Map(); const ids = new Map(); let pluginCount = 0;
  for (const p of presets) for (const pl of (p.config?.plugins || [])) { pluginCount++; names.set(pl.name, (names.get(pl.name) || 0) + 1); ids.set(pl.id, (ids.get(pl.id) || 0) + 1); }
  console.log('\npreset total top plugins:', pluginCount, '| distinct names:', names.size);
  [...names.entries()].sort((a, b) => b[1] - a[1]).forEach(([n, c]) => console.log(c, n));
  console.log('\ndistinct plugin ids:', [...ids.keys()].join(', '));
  // non-standard plugin names (not @deepseek-ai/*)
  console.log('\nnon-@deepseek-ai plugin names:');
  [...names.entries()].filter(([n]) => !String(n).startsWith('@deepseek-ai/')).forEach(([n, c]) => console.log(c, n));
  // scan strings for path refs
  const pats = [/E:[\\/]+数字军团[^\s"'`]*/g, /E:[\\/]+harness[^\s"'`]*/g, /<CORPS_HOME>[^\s"'`]*/g, /org\/knowledge[^\s"'`]*/g, /org\/skills[^\s"'`]*/g, /[A-Za-z]:[\\/][^\s"'`]{0,80}/g];
  const found = new Map();
  const raw = JSON.stringify(presets);
  for (const re of pats) { for (const m of raw.matchAll(re)) found.set(m[0], (found.get(m[0]) || 0) + 1); }
  console.log('\ndistinct path-like strings in presets (top 40):');
  [...found.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).forEach(([s, c]) => console.log(c, JSON.stringify(s)));
}
