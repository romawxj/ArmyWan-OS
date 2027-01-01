// git grep HEAD for legacy terms; save matched lines as evidence.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const terms = ['ledger-check','happywan-director','editing-and-sound-craft','dc-16-01','corps_','org/skills','org/knowledge','ARMYWAN_CORPS_ORG_ROOT','cm-cloud','preset-','数字军团'];
const out = {};
for (const t of terms) {
  let s = '';
  try { s = execFileSync('git', ['-C', 'E:/ArmyWan', 'grep', '-n', '-I', '-F', t, 'HEAD', '--', '.'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch (e) { s = (e.stdout || '').toString(); }
  const lines = s.split(/\r?\n/).filter(Boolean).map(l => l.length > 260 ? l.slice(0, 260) + '…' : l);
  out[t] = lines;
}
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/stale-refs.json', JSON.stringify(out, null, 2));
for (const [k, v] of Object.entries(out)) console.log(k, v.length);
