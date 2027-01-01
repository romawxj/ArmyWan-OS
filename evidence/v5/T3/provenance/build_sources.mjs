// Builds deliverables/v5/T3/model/sources.json from the frozen probe snapshots.
// Run once on 2027-01-01 after copying snapshots. Not part of the verification path.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = 'E:/ArmyWan';
const probe = path.join(root, 'evidence/v5/T3/_probe');
const outDir = path.join(root, 'deliverables/v5/T3/model');
const evDir = path.join(root, 'evidence/v5/T3');

const defs = [
  {
    id: 'deepseek-pricing', probe: '1', vendor: 'DeepSeek',
    requested_url: 'https://api-docs.deepseek.com/quick_start/pricing',
    final_url: 'https://api-docs.deepseek.com/quick_start/pricing/',
    role: 'core: LLM text unit prices (deepseek-flash)',
  },
  {
    id: 'alibaba-model-studio-pricing', probe: '6', vendor: 'Alibaba Cloud Model Studio',
    requested_url: 'https://www.alibabacloud.com/help/en/model-studio/model-pricing',
    final_url: 'https://www.alibabacloud.com/help/en/model-studio/model-pricing',
    role: 'core: image / video / TTS / ASR unit prices (Singapore International scope)',
  },
  {
    id: 'runway-pricing', probe: '17', vendor: 'Runway',
    requested_url: 'https://runwayml.com/pricing',
    final_url: 'https://runway.com/pricing',
    role: 'core: subscription plans, credits, model credit rates',
  },
  {
    id: 'elevenlabs-pricing', probe: '10', vendor: 'ElevenLabs',
    requested_url: 'https://elevenlabs.io/pricing', final_url: 'https://elevenlabs.io/pricing',
    role: 'supporting: voice SaaS plan benchmark',
  },
  {
    id: 'suno-pricing', probe: '15', vendor: 'Suno',
    requested_url: 'https://suno.com/pricing', final_url: 'https://suno.com/pricing',
    role: 'supporting: music SaaS plan benchmark',
  },
  {
    id: 'heygen-pricing', probe: '12', vendor: 'HeyGen',
    requested_url: 'https://www.heygen.com/pricing', final_url: 'https://www.heygen.com/pricing',
    role: 'supporting: avatar-video SaaS plan benchmark',
  },
  {
    id: 'capcut-pricing', probe: '13', vendor: 'CapCut',
    requested_url: 'https://www.capcut.com/pricing', final_url: 'https://www.capcut.com/pricing',
    role: 'supporting: editing SaaS benchmark (SGD, not converted)',
  },
  {
    id: 'gemini-pricing', probe: '5', vendor: 'Google (Gemini API)',
    requested_url: 'https://ai.google.dev/gemini-api/docs/pricing', final_url: 'https://aistudio.google.com/docs/pricing',
    role: 'supporting: evidence that list prices change at a date boundary (3.8 Flash)',
  },
];

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

const sources = defs.map((d) => {
  const htmlSrc = path.join(probe, `${d.probe}.html`);
  const txtSrc = path.join(probe, `${d.probe}.txt`);
  const rawHtml = fs.readFileSync(htmlSrc);
  const rawTxt = fs.readFileSync(txtSrc);
  const outHtml = path.join(outDir, 'sources', `${d.id}.html`);
  const outTxt = path.join(outDir, 'sources', `${d.id}.txt`);
  // Confirm the deliverable copy is byte-identical to the probe snapshot.
  if (sha(fs.readFileSync(outHtml)) !== sha(rawHtml)) throw new Error(`html copy mismatch ${d.id}`);
  if (sha(fs.readFileSync(outTxt)) !== sha(rawTxt)) throw new Error(`txt copy mismatch ${d.id}`);
  const mtime = fs.statSync(htmlSrc).mtime;
  const mtimeTxt = fs.statSync(txtSrc).mtime;
  const titleMatch = rawHtml.toString('utf8').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').replace(/&amp;/g, '&').trim() : '(no <title>)';
  const off = 8 * 3600 * 1000;
  return {
    id: d.id,
    vendor: d.vendor,
    title,
    requested_url: d.requested_url,
    final_url: d.final_url,
    http_status: 200,
    role: d.role,
    fetched_at_utc: iso(mtime),
    fetched_at_source: 'filesystem mtime of snapshot captured by PowerShell Invoke-WebRequest (or curl.exe for runway-pricing)',
    fetched_at_local: new Date(mtime.getTime() + off).toISOString().replace(/\.\d{3}Z$/, '+08:00'),
    normalized_at_utc: iso(mtimeTxt),
    snapshot_path: `sources/${d.id}.html`,
    normalized_path: `sources/${d.id}.txt`,
    snapshot_bytes: rawHtml.length,
    snapshot_sha256: sha(rawHtml),
    normalized_bytes: rawTxt.length,
    normalized_sha256: sha(rawTxt),
    normalized_chars: rawTxt.toString('utf8').length,
    access: 'public page, unauthenticated GET, no cookies/credentials; USD list prices for Runway/DeepSeek/Alibaba; CapCut page displayed SGD',
    language: d.id === 'capcut-pricing' ? 'en (prices in SGD)' : 'en',
  };
});

const manifest = {
  schema: 'armywan.t3.sources.v1',
  report_id: 'T3-2027-01-budget',
  collected_on_local: '2027-01-01 (+08:00)',
  collection_window_utc: [sources.map((s) => s.fetched_at_utc).sort()[0], sources.map((s) => s.fetched_at_utc).sort().slice(-1)[0]],
  collection_method:
    'Read-only HTTPS GET of vendor-official pricing pages from the ArmyWan workstation on 2027-01-01. Raw response bytes were written to evidence/v5/T3/_probe/<n>.html, then normalized to text with evidence/v5/T3/_probe/extract.cjs. Both files were copied byte-for-byte into deliverables/v5/T3/model/sources/. fetched_at_* is the filesystem mtime of the saved snapshot, i.e. the time the response was received. No page content was edited.',
  fetch_notes: [
    'Requests were made with PowerShell Invoke-WebRequest -UseBasicParsing -UserAgent Mozilla/5.0 ...; runwayml.com returned HTTP 308 to Invoke-WebRequest so it was fetched with curl.exe -sSL (redirect followed) into 17.html.',
    'Redirect targets were re-confirmed after the capture with curl.exe -sSL -o NUL -w "%{http_code} %{url_effective}" (all 200); see evidence/v5/T3/source-url-check.txt.',
    'Snapshots are frozen. Prices on the live pages may change; re-running the fetch is expected to produce different bytes/hashes. Verification always uses these frozen snapshots, not the live web.',
  ],
  policy_for_model:
    'Model uses USD list prices only. One-off/new-customer free quotas, first-month promotions, limited-time discounts, taxes, card/FX fees and enterprise discounts are excluded (steady-state list-price budget).',
  sources,
};

fs.writeFileSync(path.join(outDir, 'sources.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(evDir, 'sources-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('wrote sources.json with', sources.length, 'sources');
for (const s of sources) console.log(s.id, s.snapshot_bytes, s.snapshot_sha256.slice(0, 16), s.fetched_at_utc, '=>', s.final_url);
