import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/<user>/.dsh/profiles/desktop/package.json');
const yaml = require('js-yaml');
const DIR = 'E:/dsh-workspace/v5-audit/old-profile-snapshot-e6cb164';
const text = fs.readFileSync(DIR + '/cordis.patch.yml', 'utf8');
const jsType = new yaml.Type('tag:yaml.org,2002:js', { kind: 'scalar', construct: (d) => '<js>' });
const doc = yaml.load(text, { schema: yaml.DEFAULT_SCHEMA.extend([jsType]) });
const rows = doc.find(r => Array.isArray(r.insert) && r.insert.some(x => String(x.id).startsWith('preset-'))).insert;
const p = rows[0];
console.log('preset row keys:', Object.keys(p));
console.log('config keys:', Object.keys(p.config));
console.log(JSON.stringify(Object.fromEntries(Object.entries(p.config).filter(([k]) => k !== 'plugins')), null, 1).slice(0, 2500));
console.log('plugins length:', p.config.plugins.length);
console.log('first plugin entry keys:', Object.keys(p.config.plugins[0]));
console.log(JSON.stringify(p.config.plugins[0], null, 1).slice(0, 1200));
for (const r of rows.slice(0, 3)) {
  console.log('\n==', r.id, '==');
  for (const pl of r.config.plugins) console.log('  ', Object.keys(pl).join(','), '|', pl.id, '|', pl.name || '', '|', pl.config ? Object.keys(pl.config).join(',') : '');
}

