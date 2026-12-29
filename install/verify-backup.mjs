#!/usr/bin/env node
// Read-only comparison of a completed local backup with its live source.
// Arguments are local paths and are never written into tracked files or shared evidence.
import { createReadStream, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
function walk(root) {
  const out = new Map();
  const visit = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name); let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) visit(p); else if (st.isFile()) out.set(relative(root, p).replaceAll('\\', '/'), st.size);
    }
  };
  visit(root); return out;
}
const args = Object.fromEntries(process.argv.slice(2).join(' ').split(/\s+--/).map((x) => { const [k, ...v] = x.replace(/^--/, '').split(' '); return [k, v.join(' ')]; }));
const source = resolve(args.source), backup = resolve(args.backup), ignore = args.ignore ? new RegExp(args.ignore) : null;
const src = walk(source), bak = walk(backup);
const records = { source_only: [], backup_only: [], size_mismatch: [], hash_mismatch: [], verified: 0, skipped: 0 };
const hashFile = async (p) => { const h = createHash('sha256'); for await (const chunk of createReadStream(p)) h.update(chunk); return h.digest('hex'); };
for (const [f, s] of src) {
  if (!bak.has(f)) { records.source_only.push(f); continue; }
  if (ignore?.test(f)) { records.skipped++; continue; }
  if (bak.get(f) !== s) { records.size_mismatch.push(f); continue; }
  if (await hashFile(join(source, f)) !== await hashFile(join(backup, f))) { records.hash_mismatch.push(f); continue; }
  records.verified++;
}
for (const f of bak.keys()) if (!src.has(f)) records.backup_only.push(f);
records.pass = records.source_only.length + records.backup_only.length + records.size_mismatch.length + records.hash_mismatch.length === 0;
const summary = { generated_at: new Date().toISOString(), label: args.label ?? 'backup', source_file_count: src.size, backup_file_count: bak.size, skip_pattern: args.ignore ?? null, ...records };
if (args.out) writeFileSync(resolve(args.out), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary));
