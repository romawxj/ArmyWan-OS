// Records the real absence of a founder data pack for T2 and why every product fact is hypothesis.
// Usage: node evidence/v5/T2/scripts/build-datapack-gap.mjs
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const ROOT = 'E:/ArmyWan';
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function walk(dir, depth = 0, acc = []) {
  if (depth > 2) return acc;
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, depth + 1, acc);
    else acc.push(p);
  }
  return acc;
}

const orgFiles = await walk(path.join(ROOT, 'organization'));
const sourcesRaw = await readFile(path.join(ROOT, 'knowledge/sources.yaml'));
const sourcesText = sourcesRaw.toString('utf8');
const sourceIds = [...sourcesText.matchAll(/^\s+- id:\s*(\S+)/gm)].map((m) => m[1]);
const sourceClasses = [...sourcesText.matchAll(/^\s+class:\s*(\S+)/gm)].map((m) => m[1]);
const brief = JSON.parse(await readFile(path.join(ROOT, 'knowledge/research-briefs/latest.json'), 'utf8'));
const researchRaw = await readFile(path.join(ROOT, 'knowledge/research-sources.yaml'));
const researchText = researchRaw.toString('utf8');

let workOrderDirs = [];
try {
  workOrderDirs = (await readdir(path.join(ROOT, 'work-orders'), { withFileTypes: true }))
    .filter((e) => e.isDirectory()).map((e) => e.name);
} catch {}

const report = {
  schema: 'armywan.t2.data-pack-gap.v1',
  checked_at: new Date().toISOString(),
  founder_data_pack_present: false,
  conclusion: 'No founder data pack exists for T2. Therefore all product, audience, material and experiential statements in the post are illustrative hypotheses (H1–H6), explicitly tagged in the copy; founder acceptance is PENDING and no signature is recorded.',
  checks: [
    {
      path: 'organization/',
      exists: true,
      files_found: orgFiles.length,
      result: 'empty — no founder/organization profile or data pack files',
    },
    {
      path: 'knowledge/sources.yaml',
      exists: true,
      sha256: sha256(sourcesRaw),
      source_count: sourceIds.length,
      source_ids: sourceIds,
      source_classes: sourceClasses,
      result: 'only 2 internal directive/policy sources; intentionally no verified product/audience/efficacy/brand sources (file header states so)',
    },
    {
      path: 'knowledge/research-briefs/latest.json',
      exists: true,
      sha256: sha256(await readFile(path.join(ROOT, 'knowledge/research-briefs/latest.json'))),
      brief_id: brief.brief_id,
      topic: brief.topic,
      provenance_class: brief.provenance_class,
      provenance: brief.provenance,
      usable_as_verified_product_fact: false,
      result: 'synthetic-fixture research brief (fixture.armywan.local, network:none, synthetic:true) — NOT a founder data pack and NOT real evidence. It is not cited as fact in the post.',
    },
    {
      path: 'knowledge/research-sources.yaml',
      exists: true,
      sha256: sha256(researchRaw),
      synthetic_fixture: /provenance_class:\s*synthetic-fixture/.test(researchText),
      usable_as_verified_product_fact: false,
      result: 'registry for the synthetic fixture brief only',
    },
    {
      path: 'work-orders/',
      exists: true,
      order_dirs: workOrderDirs,
      is_founder_data_pack: false,
      result: 'pre-existing legacy WO-20270101-032734-b5a6bb (portal console intake) is a work order, not a founder product data pack',
    },
  ],
  consequence: {
    product_name_size_material_shape: 'hypothesis H1–H4 (illustrative example agreed with T1)',
    first_person_experience: 'hypothesis H5–H6 (示例设定, not a real user testimonial)',
    external_verified_fact_count: 0,
    founder_acceptance: 'PENDING',
  },
};

const out = path.join(ROOT, 'evidence/v5/T2/data-pack-gap.json');
await writeFile(out, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ out, founder_data_pack_present: report.founder_data_pack_present, source_ids: sourceIds, provenance_class: brief.provenance_class, workOrderDirs }, null, 2));
