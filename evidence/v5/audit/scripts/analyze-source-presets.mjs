// Compare old source presets.js against the e6cb164 profile snapshot rows.
import fs from 'node:fs';
import crypto from 'node:crypto';
const SRC = 'E:/dsh-workspace/v5-audit/old-digital-corps/corps-archive/plugins/dsh-digital-corps/presets.js';
console.log('sha256', crypto.createHash('sha256').update(fs.readFileSync(SRC)).digest('hex'), 'size', fs.statSync(SRC).size);
let mod;
try { mod = await import('file:///' + SRC.replace(/\\/g, '/')); } catch (e) { console.log('import failed:', e.message); process.exit(1); }
const presets = mod.CORPS_PRESETS;
console.log('exports:', Object.keys(mod).join(', '));
console.log('CORPS_PRESETS length:', presets.length);
const p0 = presets[0];
console.log('preset keys:', Object.keys(p0));
console.log(JSON.stringify(Object.fromEntries(Object.entries(p0).filter(([k]) => !['plugins', 'persona', 'prompt', 'instructions'].includes(k))), null, 1).slice(0, 800));
console.log('plugins type:', Array.isArray(p0.plugins) ? 'array ' + p0.plugins.length : typeof p0.plugins);
if (Array.isArray(p0.plugins)) console.log('plugin entry sample:', JSON.stringify(p0.plugins[0]).slice(0, 400));
const ids = presets.map(p => p.id);
console.log('ids:', ids.join(','));
// gather plugin names from source
const nf = new Map(); let inst = 0;
for (const pr of presets) {
  const list = (pr.config && Array.isArray(pr.config.plugins)) ? pr.config.plugins : [];
  function flat(arr,out=[]){for(const pl of arr||[]){ if(pl && (pl.group||pl.name==="cordis:group")) flat(pl.config,out); else out.push(pl); } return out;} for (const pl of flat(list)) { const n = typeof pl === "string" ? pl : pl.name; nf.set(n, (nf.get(n) || 0) + 1); inst++; }
}
console.log('source plugin instances:', inst, 'distinct names:', nf.size);
[...nf.entries()].sort((a, b) => b[1] - a[1]).forEach(([n, c]) => console.log(String(c).padStart(3), n));

