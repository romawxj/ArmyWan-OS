import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { renderLocalHtml, findBrowser } from '../packages/delivery/media.mjs';
import { buildManifest, verifyDeliveryPackage, scanTextualSafety } from '../packages/delivery/manifest.mjs';
import { sha256File } from '../packages/delivery/paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const PACK_ID = 'FINAL-AUD-20261230-06';
const PACK = path.join(REPO, 'deliverables', PACK_ID);
const DEMO = path.join(REPO, 'deliverables', 'CASE-20261230-001-睡眠抱枕传播');
const EVIDENCE = path.join(REPO, 'evidence');
const WORK = path.join(EVIDENCE, 'audit06-work');
const TEMPLATE = path.join(REPO, 'templates', 'audit-report-06.template.html');

function assertInsideRepo(target) {
  const resolved = path.resolve(target);
  if (resolved !== REPO && !resolved.startsWith(REPO + path.sep)) throw new Error(`UNSAFE_TARGET ${resolved}`);
  return resolved;
}
function removeTree(target) {
  const resolved = assertInsideRepo(target);
  if (fs.existsSync(resolved)) fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
function freshDir(target) { removeTree(target); fs.mkdirSync(target, { recursive: true }); }
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name); const d = path.join(dst, name); const st = fs.lstatSync(s);
    if (st.isSymbolicLink()) throw new Error(`SYMLINK_FORBIDDEN ${s}`);
    if (st.isDirectory()) copyTree(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}
function put(rel, src) {
  const dst = path.join(PACK, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst);
}
function write(rel, data) {
  const dst = path.join(PACK, rel); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, data, 'utf8');
}
function localTime(date) {
  return new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ') + ' +08:00';
}
function relinkSelf(md) { return md.replace('(FINAL-AUD-20261230-06/report.html)', '(report.html)'); }
function localUrlToText(value) { return value.replace(/file:\/\/[^\s"']*/gi, 'local file URL').replace(/file:\/\//gi, 'local file URL'); }
function sanitizeEvidence(value, parentKey = '') {
  if (typeof value === 'string') return localUrlToText(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeEvidence(v, parentKey));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === 'repo' || key === 'repo_path') continue;
      out[key] = sanitizeEvidence(item, key);
    }
    return out;
  }
  return value;
}
function sanitizeJsonFile(src, dstRel) {
  const parsed = JSON.parse(fs.readFileSync(src, 'utf8'));
  write(dstRel, JSON.stringify(sanitizeEvidence(parsed), null, 2) + '\n');
}
function offlineScreenshot({ inputHtml, output, width, height, browser }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-audit06-'));
  try {
    const args = [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--disable-background-networking', '--disable-sync', '--disable-component-update', '--metrics-recording-only',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--allow-file-access-from-files', `--user-data-dir=${profile}`,
      '--force-device-scale-factor=1', '--virtual-time-budget=6000', `--window-size=${width},${height}`, `--screenshot=${output}`, pathToFileURL(inputHtml).href
    ];
    const r = spawnSync(browser, args, { timeout: 120000, encoding: 'utf8', windowsHide: true });
    if (r.error) throw r.error;
    if (r.status !== 0 || !fs.existsSync(output) || fs.statSync(output).size === 0) throw new Error(`OFFLINE_SCREENSHOT_FAILED status=${r.status} ${(r.stderr || '').slice(-1200)}`);
    return { bytes: fs.statSync(output).size, status: r.status, viewport: { width, height } };
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}

freshDir(PACK);
fs.mkdirSync(WORK, { recursive: true });
freshDir(WORK);
const generatedAt = new Date();
const generatedIso = generatedAt.toISOString();
const generatedDisplay = localTime(generatedAt);
const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8', windowsHide: true });
if (git.status !== 0) throw new Error(`GIT_HEAD_FAILED ${git.stderr}`);
const commit = git.stdout.trim();

// 1. Human and machine sources.
const trackedReport = fs.readFileSync(path.join(REPO, 'deliverables', `${PACK_ID}.md`), 'utf8');
write('report.md', relinkSelf(trackedReport));
put('01-源文档/modular-runtime-and-rich-delivery.md', path.join(REPO, 'docs', 'modular-runtime-and-rich-delivery.md'));

// 2. Full, byte-preserved verified example package, plus convenience preview copies.
copyTree(DEMO, path.join(PACK, '03-示例业务交付包'));
const previewFiles = {
  '02-业务预览/poster-01.png': '02-图文资产/poster-01.png',
  '02-业务预览/poster-02.png': '02-图文资产/poster-02.png',
  '02-业务预览/contact-sheet.jpg': '02-图文资产/contact-sheet.jpg',
  '02-业务预览/xhs-cover-01.jpg': '02-图文资产/xhs-cover-01.jpg',
  '02-业务预览/ecommerce-01.jpg': '02-图文资产/ecommerce-01.jpg',
  '02-业务预览/preview.jpg': '03-视频资产/preview.jpg',
  '02-业务预览/preview.mp4': '03-视频资产/preview.mp4',
  '02-业务预览/subtitles.srt': '03-视频资产/subtitles.srt',
  '02-业务预览/subtitles.vtt': '03-视频资产/subtitles.vtt',
  '02-业务预览/voiceover.mp3': '04-音频资产/voiceover.mp3',
  '02-业务预览/music.wav': '04-音频资产/music.wav',
  '02-业务预览/transcript.md': '04-音频资产/transcript.md'
};
for (const [rel, from] of Object.entries(previewFiles)) put(rel, path.join(DEMO, from));

// 3. Local-only evidence copies. Remove local repo path fields and rewrite local-URL wording;
// counts, conclusions and all other fields are unchanged.
sanitizeJsonFile(path.join(EVIDENCE, 'delivery-evidence.json'), '04-复验证据/delivery-evidence.json');
sanitizeJsonFile(path.join(EVIDENCE, 'modular-runtime-verify.json'), '04-复验证据/modular-runtime-verify.json');
sanitizeJsonFile(path.join(EVIDENCE, 'modular-runtime-doctor.json'), '04-复验证据/modular-runtime-doctor.json');
write('04-复验证据/modular-runtime-final-requirements.log', localUrlToText(fs.readFileSync(path.join(EVIDENCE, 'modular-runtime-final-requirements.log'), 'utf8')));
write('04-复验证据/demo-publish-status.json', localUrlToText(fs.readFileSync(path.join(DEMO, '07-发布与回执', 'status.json'), 'utf8')));
put('04-复验证据/offline-report-desktop.png', path.join(EVIDENCE, 'offline-report-desktop.png'));
put('04-复验证据/offline-report-mobile.png', path.join(EVIDENCE, 'offline-report-mobile.png'));

// 4. Offline interactive report + PDF fixed version.
let html = fs.readFileSync(TEMPLATE, 'utf8');
html = html.replaceAll('__GENERATED_AT__', generatedDisplay).replaceAll('__COMMIT__', commit);
if (/__[A-Z_]+__/.test(html)) throw new Error('UNRESOLVED_TEMPLATE_PLACEHOLDER');
write('report.html', html);
const pdfRender = renderLocalHtml({ inputHtml: path.join(PACK, 'report.html'), output: path.join(PACK, 'report.pdf'), mode: 'pdf' });
if (!fs.existsSync(path.join(PACK, 'report.pdf'))) throw new Error('PDF_RENDER_MISSING');

// 5. Relocated copy opened offline; screenshots become evidence members before manifest is built.
const browser = findBrowser();
if (!browser) throw new Error('LOCAL_BROWSER_NOT_FOUND');
const relocated = path.join(WORK, 'relocated');
copyTree(PACK, relocated);
const desktopOut = path.join(WORK, 'audit-report-desktop.png');
const mobileOut = path.join(WORK, 'audit-report-mobile.png');
const desktop = offlineScreenshot({ inputHtml: path.join(relocated, 'report.html'), output: desktopOut, width: 1440, height: 1100, browser });
const mobile = offlineScreenshot({ inputHtml: path.join(relocated, 'report.html'), output: mobileOut, width: 390, height: 844, browser });
put('04-复验证据/audit-report-desktop.png', desktopOut);
put('04-复验证据/audit-report-mobile.png', mobileOut);

// 6. Machine index.
const index = {
  schema: 'armywan.delivery-index.v1', package_id: PACK_ID, title: 'ArmyWan 审计 06｜模块化运行时与富媒体交付', entry: 'report.html', generated_at: generatedIso,
  verdict: 'BLOCKED_NO_GO', engineering_status: 'PASS', release_flags: { production: false, publish: false, paid: false, migration: false, live: false },
  source_documents: [
    { id: 'report-md', type: 'markdown', path: 'report.md', title: '报告可审计源' },
    { id: 'architecture', type: 'markdown', path: '01-源文档/modular-runtime-and-rich-delivery.md', title: '架构与运行说明' }
  ],
  documents: [
    { id: 'report-html', type: 'report_html', path: 'report.html', title: '交互审计报告' },
    { id: 'report-pdf', type: 'report_pdf', path: 'report.pdf', title: '固定版打印/归档' },
    { id: 'report-md', type: 'report_markdown', path: 'report.md', title: '可审计源文档' },
    { id: 'manifest', type: 'manifest', path: 'manifest.json', title: '逐文件清单与哈希' },
    { id: 'index', type: 'index', path: 'index.json', title: '交付索引' }
  ],
  preview_media: [
    { id: 'poster-v2', type: 'image', path: '02-业务预览/poster-02.png', title: '主海报 v2（当前推荐）' },
    { id: 'poster-v1', type: 'image', path: '02-业务预览/poster-01.png', title: '主海报 v1（历史版本）' },
    { id: 'contact-sheet', type: 'image', path: '02-业务预览/contact-sheet.jpg', title: '图册联系表' },
    { id: 'video-preview', type: 'video', path: '02-业务预览/preview.mp4', title: '视频预览（32.52 秒）', poster: '02-业务预览/preview.jpg', subtitles: ['02-业务预览/subtitles.srt', '02-业务预览/subtitles.vtt'] },
    { id: 'voiceover', type: 'audio', path: '02-业务预览/voiceover.mp3', title: '合成旁白（含原创氛围底）', transcript: '02-业务预览/transcript.md' }
  ],
  evidence: [
    '04-复验证据/delivery-evidence.json', '04-复验证据/modular-runtime-verify.json', '04-复验证据/modular-runtime-doctor.json', '04-复验证据/modular-runtime-final-requirements.log',
    '04-复验证据/demo-publish-status.json', '04-复验证据/offline-report-desktop.png', '04-复验证据/offline-report-mobile.png',
    '04-复验证据/audit-report-desktop.png', '04-复验证据/audit-report-mobile.png'
  ],
  example_delivery: { path: '03-示例业务交付包/report.html', files: 41, state: 'preview_pending_review', local_only: true, publish_performed: false },
  navigation: [
    { id: 'summary', title: '执行摘要' }, { id: 'architecture', title: '模块化单体' }, { id: 'runtime', title: '受控 DAG 与效率' },
    { id: 'delivery', title: '富媒体交付' }, { id: 'gallery', title: '媒体预览' }, { id: 'evidence', title: '测试与离线证据' },
    { id: 'decision', title: '阻断与放行矩阵' }, { id: 'downloads', title: '下载与复验' }
  ],
  privacy: 'evidence_copy_redacted_local_paths_only; full demo package bytes preserved; no secrets or external resources',
  generated_at_display: generatedDisplay, code_commit: commit
};
write('index.json', JSON.stringify(index, null, 2) + '\n');

// 7. Manifest + full delivery integrity gate.
const meta = {
  'report.html': { role: 'report_html', version: '1.0.0-preview.1', source: 'local audit build from tracked plan + local evidence', license: 'Internal staging evidence; no external distribution', created_at: generatedIso },
  'report.pdf': { role: 'report_pdf', version: '1.0.0-preview.1', source: 'offline print of report.html in local headless Edge', license: 'Internal staging evidence; no external distribution', created_at: generatedIso },
  'report.md': { role: 'report_markdown', version: '1.0.0-preview.1', source: 'tracked deliverable report source; self-link rebased for package root', license: 'Internal staging evidence; no external distribution', created_at: generatedIso },
  'index.json': { role: 'delivery_index', version: '1.0.0-preview.1', source: 'audit pack builder', created_at: generatedIso },
  '04-复验证据/delivery-evidence.json': { role: 'evidence', source: 'evidence/delivery-evidence.json; local path wording redacted', created_at: generatedIso },
  '04-复验证据/modular-runtime-verify.json': { role: 'evidence', source: 'evidence/modular-runtime-verify.json; local repo path redacted', created_at: generatedIso },
  '04-复验证据/modular-runtime-doctor.json': { role: 'evidence', source: 'evidence/modular-runtime-doctor.json', created_at: generatedIso },
  '04-复验证据/audit-report-desktop.png': { role: 'evidence', source: 'relocated offline copy of report.html, local headless Edge', created_at: generatedIso, media: { viewport: desktop.viewport, bytes: desktop.bytes } },
  '04-复验证据/audit-report-mobile.png': { role: 'evidence', source: 'relocated offline copy of report.html, local headless Edge', created_at: generatedIso, media: { viewport: mobile.viewport, bytes: mobile.bytes } }
};
for (const rel of Object.keys(previewFiles)) if (!meta[rel]) meta[rel] = { role: 'media', source: `copied from verified example package (${previewFiles[rel]})`, review_status: 'preview_pending_review', created_at: generatedIso };
const manifestResult = buildManifest({
  root: PACK, caseId: 'FINAL-AUD-20261230', packageId: PACK_ID, title: 'ArmyWan 审计 06｜模块化运行时与富媒体交付', generatedAt: generatedIso, version: '1.0.0-preview.1', metadata: meta
});
const verification = verifyDeliveryPackage(PACK, { requireRoles: ['report_html', 'report_pdf', 'report_markdown', 'evidence'] });
if (!verification.ok) {
  fs.writeFileSync(path.join(WORK, 'verification-issues.json'), JSON.stringify(verification.issues, null, 2));
  throw new Error(`PACK_VERIFY_FAILED ${JSON.stringify(verification.issues.slice(0, 12))}`);
}
const reportHtmlSha = sha256File(path.join(PACK, 'report.html'));
const reportPdfSha = sha256File(path.join(PACK, 'report.pdf'));
const PDF_MAGIC = fs.readFileSync(path.join(PACK, 'report.pdf')).subarray(0, 4).toString('ascii');
if (PDF_MAGIC !== '%PDF') throw new Error('INVALID_PDF_MAGIC');
const gate = {
  schema: 'armywan.audit-pack-verification.v1', checked_at: new Date().toISOString(), package_id: PACK_ID, ok: verification.ok,
  file_count: verification.file_count, total_bytes: verification.total_bytes, manifest_sha256: verification.manifest_sha256, report_html_sha256: reportHtmlSha, report_pdf_sha256: reportPdfSha,
  report_pdf_bytes: fs.statSync(path.join(PACK, 'report.pdf')).size, pdf_header: PDF_MAGIC, issues: verification.issues, flags: manifestResult.manifest.flags,
  required_roles: ['report_html', 'report_pdf', 'report_markdown', 'evidence'], evidence_copy_privacy: 'local repo path / local URL wording only; counters and conclusions preserved',
  offline_screenshots: { desktop, mobile, renderer: 'local headless Edge; host resolution disabled; background networking disabled', relocated_copy: true },
  checks: ['manifest file count/bytes/shas', 'HTML resource allowlist + local relative paths', 'textual safety scan for secrets/absolute/temp paths', 'required roles', 'index schema/entry', 'PDF header']
};
fs.writeFileSync(path.join(EVIDENCE, 'audit06-pack-verification.json'), JSON.stringify(gate, null, 2) + '\n');
console.log(JSON.stringify({ ok: true, pack: PACK, files: verification.file_count, bytes: verification.total_bytes, manifest_sha256: verification.manifest_sha256, report_html_sha256: reportHtmlSha, report_pdf_sha256: reportPdfSha, report_pdf_bytes: gate.report_pdf_bytes, generated_at: generatedDisplay, commit, pdfRenderBytes: pdfRender.bytes, offline_screenshots: gate.offline_screenshots }, null, 2));
