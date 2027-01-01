// Run the existing repo compliance preflight CLI (RQ-307) on the T2 post and guard variants.
// Writes reports + a run log with real exit codes. Usage: node evidence/v5/T2/scripts/run-preflight.mjs
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const ROOT = 'E:/ArmyWan';
const CLI = path.join(ROOT, 'skills/armywan-content-preflight/scripts/compliance-preflight.mjs');
const dir = path.join(ROOT, 'evidence/v5/T2/compliance');
const variants = [
  { key: 'main', label: 'T2 post as-is (illustrative, non-commercial, AI-labelled)', isPost: true },
  { key: 'sensitivity-commercial-no-adlabel', label: 'sensitivity only: same copy if commercial, no ad label', isPost: false },
  { key: 'sensitivity-commercial-adlabel', label: 'sensitivity only: same copy if commercial + 广告 label in caption', isPost: false },
  { key: 'negative-control', label: 'negative control (deliberately violating text; NEVER part of the post)', isPost: false },
];

const log = [];
for (const v of variants) {
  const input = path.join(dir, `input-${v.key}.json`);
  const out = path.join(dir, `report-${v.key}.json`);
  const t0 = new Date().toISOString();
  const r = spawnSync(process.execPath, [CLI, '--input', input, '--out', out], { cwd: ROOT, encoding: 'utf8' });
  const entry = {
    key: v.key, label: v.label, is_post: v.isPost, input: path.relative(ROOT, input).replaceAll('\\', '/'),
    report: path.relative(ROOT, out).replaceAll('\\', '/'), ran_at: t0, exit_code: r.status,
    stdout: (r.stdout ?? '').trim(), stderr: (r.stderr ?? '').trim(),
  };
  try {
    const rep = JSON.parse(await readFile(out, 'utf8'));
    entry.verdict = rep.verdict;
    entry.counts = rep.counts;
    entry.approval = rep.approval?.decision ?? rep.approval?.allowed;
    entry.finding_codes = (rep.findings ?? []).map((f) => `${f.severity}:${f.rule_id ?? f.ruleId ?? f.code}`);
  } catch (e) { entry.parse_error = String(e.message); }
  log.push(entry);
  console.log(`${v.key}: exit=${r.status} verdict=${entry.verdict} counts=${JSON.stringify(entry.counts)} approval=${entry.approval}`);
}

await writeFile(path.join(ROOT, 'evidence/v5/T2/preflight-run-log.json'), JSON.stringify({
  schema: 'armywan.t2.preflight-run-log.v1',
  generated_at: new Date().toISOString(),
  cli: 'skills/armywan-content-preflight/scripts/compliance-preflight.mjs',
  runs: log,
}, null, 2) + '\n', 'utf8');
