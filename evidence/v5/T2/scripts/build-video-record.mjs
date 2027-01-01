// Build evidence/v5/T2/video-generation-record.json from the real qwen_video_generate
// manifest (evidence/v5/T2/generated/clips/qwen-video-manifest.jsonl) and the copied clips.
// Read-only w.r.t. clips; writes one JSON evidence file.
// Usage: node evidence/v5/T2/scripts/build-video-record.mjs
import { createHash } from 'node:crypto';
import { readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const ROOT = 'E:/ArmyWan';
const CLIP_DIR = 'evidence/v5/T2/generated/clips';
const MANIFEST = path.join(ROOT, CLIP_DIR, 'qwen-video-manifest.jsonl');
const OUT = path.join(ROOT, 'evidence/v5/T2/video-generation-record.json');

const sha = async (p) => createHash('sha256').update(await readFile(p)).digest('hex');

const rows = (await readFile(MANIFEST, 'utf8')).split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const labels = ['A (01-cover, 03-hero, 06-closing)', 'B (02-phone, 05-lamp)', 'C (04-knit)', 'D (generated + evaluated; not used in final cards)'];
const frames = [
  { tag: 'A', raw_frame: 'evidence/v5/T2/generated/frames/raw-A-0.6s.png', time_s: 0.6, used_in: '01-cover.jpg' },
  { tag: 'A', raw_frame: 'evidence/v5/T2/generated/frames/raw-A-1.5s.png', time_s: 1.5, used_in: '03-hero.jpg' },
  { tag: 'A', raw_frame: 'evidence/v5/T2/generated/frames/raw-A-2.4s.png', time_s: 2.4, used_in: '06-closing.jpg' },
  { tag: 'B', raw_frame: 'evidence/v5/T2/generated/frames/raw-B-0.6s.png', time_s: 0.6, used_in: '05-lamp.jpg' },
  { tag: 'B', raw_frame: 'evidence/v5/T2/generated/frames/raw-B-1.5s.png', time_s: 1.5, used_in: '02-phone.jpg' },
  { tag: 'C', raw_frame: 'evidence/v5/T2/generated/frames/raw-C-2.4s.png', time_s: 2.4, used_in: '04-knit.jpg' },
];
const tagByClip = new Map();
for (const row of rows) {
  const base = path.basename(row.file);
  const tag = base.includes('133331') ? 'A' : base.includes('133521') ? 'B' : base.includes('133713') ? 'C' : 'D';
  tagByClip.set(tag, row);
}

const clips = [];
for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  const tag = [...tagByClip.entries()].find(([, v]) => v === r)[0];
  const rel = `${CLIP_DIR}/${path.basename(r.file)}`;
  const abs = path.join(ROOT, rel);
  const st = await stat(abs);
  clips.push({
    tag,
    label: labels[i],
    file: rel,
    sha256: await sha(abs),
    bytes: st.size,
    task_id: r.taskId,
    request_id: r.requestId,
    model: r.model,
    kind: r.kind,
    resolution: r.resolution,
    ratio: r.ratio,
    duration_s: r.durationSeconds ?? r.duration,
    rendered_ratio: r.renderedRatio ?? null,
    created_at: r.createdAt,
    source_original_path: r.file,
    prompt: r.prompt,
  });
}
for (const f of frames) {
  const abs = path.join(ROOT, f.raw_frame);
  const st = await stat(abs);
  f.sha256 = await sha(abs);
  f.bytes = st.size;
  f.vector = f.tag === 'A' ? [1080, 1920] : [720, 1280];
}

const record = {
  schema: 'armywan.t2.video-generation-record.v1',
  recorded_at: new Date().toISOString(),
  tool: 'qwen_video_generate',
  provider_channel: 'happywan.video',
  model: 'happywan',
  calls: { total: 4, succeeded: 4, failed: 0 },
  parameters: { resolution: 'mixed (A 1080P; B/C/D 720P)', ratio: '9:16', duration_s: 3 },
  why_video: 'qwen_image_generate returned HTTP 403 for all 5 allowed image models (evidence/v5/T2/image-generation-attempts.json). Team lead directed at 2027-01-01T13:30:52+08:00 (m00310) to pivot to qwen_video_generate, proven on this host by T1, and to extract frames with ffmpeg as real model-output stills for the cover + 5 inner cards. This is a real model generation path, not hand-made/mock imagery; the image-model 403 stays recorded.',
  manifest_source: `${CLIP_DIR}/qwen-video-manifest.jsonl`,
  frame_selection: 'Clip A@0.6s → 01-cover (pillow + phone + lamp all in frame); A@1.5s → 03-hero (crescent + charm); A@2.4s → 06-closing (clear crescent silhouette + phone + charm; chosen after vision QA said clip D showed a square cushion); B@1.5s → 02-phone; B@0.6s → 05-lamp; C@2.4s → 04-knit. Clip D was generated (task 4411c2e9…) and its frames evaluated, but it is NOT used in the final six cards — the pillow read as a square cushion, so the closing card was switched to A@2.4s (vision QA 13:47). Unused evaluation frames remain under generated/frames and are not referenced by deliverables.',
  manifest_note: 'Verbatim copy of E:/dsh-workspace/v5-t2-assets/clips/.manifest.jsonl as written by the qwen_video_generate tool; the original path is kept in source_original_path.',
  clips,
  frames,
  frames_extracted_with: 'ffmpeg (Gyan.FFmpeg 9.0.2-full_build) -ss <t> -i <clip> -frames:v 1; see frames[].raw_frame. Cards then cropped to 3:4 and overlaid with post.json text by evidence/v5/T2/scripts/compose_cards_from_frames.py (vision-QA revisions: top-scrim alpha raised on bright-knit cards, footer wrapped at · boundaries).',
  provenance_statement: 'Final T2 cards = real happywan 3s 9:16 clips → ffmpeg frame → Pillow crop (3:4, 1080×1440) + Pillow typography overlay. Scene pixels are AI-generated video frames, NOT photographs and NOT qwen_image_generate output. The overlaid text, layout and the illustrative product facts are authored for this v5 T2 acceptance example.',
  disclosure_on_image: 'AI 生成画面（示例草稿）· 产品信息为假设 · 视频抽帧·非实拍',
  cost: {
    pricing_status: 'UNCONFIRMED_ESTIMATE',
    basis: 'policies/budget-policy.yaml happywan.video 预留估算区间 $0.05–$0.20/second, 5s≈$0.25–1.00',
    total_seconds: 12,
    estimate_usd: { min: 0.6, max: 2.4 },
    caps: { per_run_usd: 3.0, per_day_usd: 5.0 },
    cap_check: '0.60–2.40 <= 3.00 per_run and <= 5.00 per_day (no other same-day paid commitments observed; no budget ledger exists)',
    actual_billing: '未确认（工具未返回账单/单价回执；仅返回 taskId/clip 文件）',
  },
  supersedes: 'evidence/v5/T2/archive/v2-local-illustrations/ (v2 Pillow illustrations, no longer referenced by deliverables)',
};
await writeFile(OUT, JSON.stringify(record, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ ok: true, out: OUT, clips: clips.map((c) => [c.tag, c.bytes, c.sha256.slice(0, 12), c.task_id]), frames: frames.length }, null, 2));
