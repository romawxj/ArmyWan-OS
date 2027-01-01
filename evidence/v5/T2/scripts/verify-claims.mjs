// Verify claim coverage for the T2 post: every non-recommendation claim is either an
// explicitly tagged hypothesis or a sourced process fact backed by a real evidence file.
// Usage: node evidence/v5/T2/scripts/verify-claims.mjs
import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const ROOT = 'E:/ArmyWan';
const post = JSON.parse(await readFile(path.join(ROOT, 'deliverables/v5/T2/copy/post.json'), 'utf8'));
const ledger = JSON.parse(await readFile(path.join(ROOT, 'deliverables/v5/T2/copy/claims.json'), 'utf8'));
const outPath = path.join(ROOT, 'evidence/v5/T2/claims-coverage.json');

const haystack = [
  post.title, post.cover_copy, ...post.subtitles, ...post.script, post.caption,
].join('\n');

const problems = [];
const rows = [];
let hypothesis = 0, sourced = 0;

for (const c of ledger.claims) {
  const found = haystack.includes(c.excerpt);
  if (!found) problems.push(`${c.id}: excerpt not found verbatim in post: ${c.excerpt}`);
  let ok = found;
  if (c.status === 'hypothesis') {
    hypothesis += 1;
    if (c.kind === 'product_fact') {
      if (!c.excerpt.includes(`〔假设${c.id}〕`)) problems.push(`${c.id}: product-fact hypothesis excerpt lacks visible tag 〔假设${c.id}〕`);
    } else {
      // Experience hypotheses live in a paragraph explicitly marked as 示例设定/假设.
      const para = haystack.split('\n').find((line) => line.includes(c.excerpt)) ?? '';
      if (!/示例设定|假设/.test(para)) problems.push(`${c.id}: experience hypothesis paragraph lacks 示例设定/假设 marker`);
    }
  } else if (c.status === 'sourced') {
    sourced += 1;
    if (!c.evidence_ref) { problems.push(`${c.id}: sourced claim without evidence_ref`); ok = false; }
    else {
      try {
        const s = await stat(path.join(ROOT, c.evidence_ref));
        if (!s.isFile() || s.size === 0) { problems.push(`${c.id}: evidence_ref ${c.evidence_ref} is not a non-empty file`); ok = false; }
      } catch { problems.push(`${c.id}: evidence_ref missing: ${c.evidence_ref}`); ok = false; }
    }
  } else {
    problems.push(`${c.id}: unknown status ${c.status}`);
    ok = false;
  }
  rows.push({ id: c.id, kind: c.kind, status: c.status, excerpt_found: found, evidence_ref: c.evidence_ref ?? null, ok });
}

// Recommendations are non-factual copy lines; each must still be anchored in the post.
const recRows = [];
for (const r of ledger.recommendations) {
  const found = haystack.includes(r);
  recRows.push({ excerpt: r.length > 60 ? r.slice(0, 60) + '…' : r, found });
  if (!found) problems.push(`recommendation excerpt not found: ${r}`);
}

const total = ledger.claims.length;
const covered = hypothesis + sourced;
const report = {
  schema: 'armywan.t2.claims-coverage.v1',
  evaluated_at: new Date().toISOString(),
  source_post: 'deliverables/v5/T2/copy/post.json',
  source_ledger: 'deliverables/v5/T2/copy/claims.json',
  total_factual_claims: total,
  hypotheses: hypothesis,
  sourced_process_facts: sourced,
  covered,
  coverage_ratio: total ? covered / total : null,
  verified_external_product_facts: 0,
  verified_external_source_count: 0,
  recommendations_excluded_from_denominator: ledger.recommendations.length,
  founder_acceptance: 'PENDING',
  claims: rows,
  recommendations: recRows,
  problems,
  ok: problems.length === 0 && covered === total,
  note: '所有产品/体验断言都是显式假设（无创始人数据包）；被计为 sourced 的只是流程事实（配图 AI 生成、示例草稿、无商业合作/未发布），不是产品功效或市场事实。不存在经核实的真实产品事实。',
};
await writeFile(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ ok: report.ok, total, hypothesis, sourced, coverage_ratio: report.coverage_ratio, problems }, null, 2));
process.exit(report.ok ? 0 : 1);
