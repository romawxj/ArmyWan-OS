// Build sha256 evidence manifest (text files only; never credential contents).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const out = { generatedAt: new Date().toISOString(), algorithm: 'sha256', files: {} };
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const addTree = (root, prefix) => {
  for (const e of fs.readdirSync(root, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
    const p = path.join(root, e.name);
    if (e.isDirectory()) addTree(p, prefix + '/' + e.name);
    else out.files[prefix + '/' + e.name] = { bytes: fs.statSync(p).size, sha256: sha(p) };
  }
};
addTree('E:/dsh-workspace/v5-audit/old-digital-corps', 'old-digital-corps');
addTree('E:/dsh-workspace/v5-audit/old-profile-snapshot-e6cb164', 'old-profile-snapshot-e6cb164');
const repo = 'E:/ArmyWan';
const tracked = ['roles/roles.yaml','policies/worker-pools.yaml','integrations/dsh-settings/model-registry.yaml','docs/v5/requirements-v5.md','CHANGELOG.md','docs/migration/legacy-disposition.md','archive/README.md','archive/catalog.json'];
for (const rel of tracked) {
  const p = path.join(repo, rel);
  if (fs.existsSync(p)) out.files['repo:' + rel] = { bytes: fs.statSync(p).size, sha256: sha(p) };
}
for (const rel of ['archive/README.md','archive/catalog.json','corps-archive/README.md']) {
  try {
    const buf = execFileSync('git', ['-C', repo, 'show', 'HEAD:' + rel], { maxBuffer: 64*1024*1024 });
    out.files['git-HEAD:' + rel] = { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  } catch { /* absent */ }
}
for (const rel of ['corps-archive/README.md','corps-archive/catalog.json','corps-archive/plugins/dsh-digital-corps/presets.js','corps-archive/plugins/dsh-digital-corps/cordis.patch.yml','corps-archive/profile-snapshot/cordis.patch.yml','corps-archive/profile-snapshot/package.json','corps-archive/profile-snapshot/cordis.yml','corps-archive/profile-snapshot/pnpm-workspace.yaml','corps-archive/profile-snapshot/credentials.refs.txt','corps-archive/profile-snapshot/MANIFEST.json']) {
  try {
    const buf = execFileSync('git', ['-C', repo, 'show', 'e6cb164:' + rel], { maxBuffer: 64*1024*1024 });
    out.files['git-e6cb164:' + rel] = { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
  } catch { /* absent */ }
}
const live = 'C:/Users/<user>/.dsh/profiles/desktop';
for (const rel of ['cordis.patch.yml','package.json','cordis.yml','pnpm-workspace.yaml','backups/layout-20261228/cordis.patch.yml','backups/layout-20261228/presets.js','backups/layout-20261228/dispatch.js','backups/layout-20261228/scripts__build_presets.cjs','backups/layout-20261228/worktree.js']) {
  const p = path.join(live, rel);
  if (fs.existsSync(p)) out.files['live-profile:' + rel] = { bytes: fs.statSync(p).size, sha256: sha(p) };
}
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/hashes.json', JSON.stringify(out, null, 2));
console.log('hashed', Object.keys(out.files).length, 'files');
for (const [k, v] of Object.entries(out.files)) if (!k.startsWith('old-digital-corps/') && !k.startsWith('old-profile-snapshot')) console.log(k, v.bytes, v.sha256);
console.log('old plugin files:', Object.keys(out.files).filter(k=>k.startsWith('old-digital-corps/')).length);
