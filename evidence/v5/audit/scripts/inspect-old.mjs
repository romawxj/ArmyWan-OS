// Read-only inspection of the old digital-corps source snapshot.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const OLD = 'E:/dsh-workspace/v5-audit/old-digital-corps/corps-archive/plugins/dsh-digital-corps';
const require = createRequire('C:/Users/<user>/.dsh/profiles/desktop/package.json');
const yaml = require('js-yaml');

const read = (p) => fs.readFileSync(p, 'utf8');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// --- presets.js ---
const mod = await import('file:///' + OLD + '/presets.js');
console.log('exports:', Object.keys(mod));
console.log('CORPS_HOME:', mod.CORPS_HOME, '| SKILLS_DIR:', mod.SKILLS_DIR);
console.log('CORPS_PRESETS count:', mod.CORPS_PRESETS?.length);
console.log('CORPS_POSTS count:', mod.CORPS_POSTS?.length, JSON.stringify(mod.CORPS_POSTS));
for (const p of mod.CORPS_PRESETS || []) {
  const c = p.config || {};
  console.log(JSON.stringify({ rowId: p.id, name: p.name, id: c.id, label: c.name, order: c.order, descLen: (c.description || '').length, plugins: (c.plugins || []).map(x => x.id + '<' + (x.name || '') + '>') }));
}

// --- old cordis.patch.yml ---
const patchText = read(OLD + '/cordis.patch.yml');
console.log('\n--- old patch bytes:', patchText.length);
let patch;
try { patch = yaml.load(patchText); } catch (e) { console.log('YAML load error:', e.message); process.exit(1); }
console.log('old patch top-level type:', Array.isArray(patch) ? 'array' : typeof patch, 'len:', Array.isArray(patch) ? patch.length : 'n/a');
if (Array.isArray(patch)) {
  patch.forEach((r, i) => {
    const keys = Object.keys(r || {});
    console.log(i, JSON.stringify({ id: r?.id, name: r?.name, disabled: r?.disabled, keys, insertLen: Array.isArray(r?.insert) ? r.insert.length : undefined, insertIds: Array.isArray(r?.insert) ? r.insert.map(x => x?.id) : undefined }));
  });
}
