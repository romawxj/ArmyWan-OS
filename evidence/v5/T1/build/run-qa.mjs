// T1 QA runner — uses the repo's real QA engine (packages/qa) with a read-only
// T1 delivery profile (evidence/v5/T1/qa/qa-policy.t1.yaml) that only adds
// 1080x1920 to post_render.video.allowed_resolutions. The base policy is untouched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadQaPolicy, runQaPipeline, writeQaReport, sha256File, getDefaultQaPolicy,
} from 'file:///E:/ArmyWan/packages/qa/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EV = path.resolve(HERE, '..');
const ROOT = path.resolve(EV, '..', '..', '..');
const DEL = path.join(ROOT, 'deliverables', 'v5', 'T1');
const attempt = Number(process.argv[2] ?? 1);

const timeline = JSON.parse(fs.readFileSync(path.join(DEL, 'assets', 'audio', 'narration_timeline.json'), 'utf8'));
const cues = timeline.cues.map((c) => ({ cue_id: c.cue_id, start_s: c.start_s, end_s: c.end_s, text: c.text }));

const ORDER_ID = 'ORD-V5-T1-20270101-MOONLIT-HUG';
const DELIVERABLE_ID = 'T1-V5-20270101-MOONLIT-HUG-DRAFT';

const shots = [
  {
    shot_id: 'S1_brand-ink-open', index: 1, card_id: 'brand-ink-open', card_kind: 'typography',
    usage: '钩子/开场：夜间刷手机 → 让「月光睡眠抱枕」字标压印出场',
    duration_s: 2.5, start_s: 0.0, end_s: 2.5, frames: '0-59',
    asset_ref: 'assets/frames/shot-01_brand-ink-open.jpg',
    source_clip: 'assets/clips/video_20270101_132535_1.mp4', source_window_s: '0.35-2.85',
    card_duration_s: 3.0, trim_note: '卡片 3.0s → 裁到 2.5s 适配 15.0s 总长与 +16% 口播节奏',
    synthetic: true, synthetic_kind: 'AI-generated base clip (happywan) + procedural typography overlay',
  },
  {
    shot_id: 'S2_spotlight-hero-card', index: 2, card_id: 'spotlight-hero-card', card_kind: 'effects,camera',
    usage: '主角亮相：聚光灯扫过，照亮月光刺绣抱枕',
    duration_s: 2.0, start_s: 2.5, end_s: 4.5, frames: '60-107',
    asset_ref: 'assets/frames/shot-02_spotlight-hero-card.jpg',
    source_clip: 'assets/clips/video_20270101_132828_1.mp4', source_window_s: '1.25-3.25',
    card_duration_s: 5.7, trim_note: '卡片 5.7s → 裁到 2.0s；仅取静物镜头 1.25-3.25s',
    synthetic: true, synthetic_kind: 'AI-generated base clip (happywan) + procedural spotlight overlay',
  },
  {
    shot_id: 'S3_paper-title-card', index: 3, card_id: 'paper-title-card', card_kind: 'transition,rhythm',
    usage: '单一卖点一句：把手机放远，抱一会儿（纸感标题卡 + 月牙图形）',
    duration_s: 2.25, start_s: 4.5, end_s: 6.75, frames: '108-161',
    asset_ref: 'assets/frames/shot-03_paper-title-card.jpg',
    source_clip: null, source_window_s: null,
    card_duration_s: 1.8, trim_note: '卡片参考 1.7-1.8s → 实际 2.25s 以覆盖整句口播',
    synthetic: true, synthetic_kind: 'procedural paper title card (Pillow), no footage',
  },
  {
    shot_id: 'S4_type-and-filter', index: 4, card_id: 'type-and-filter', card_kind: 'interaction',
    usage: '动作演示：像输入需求一样「关掉屏幕，抱起月亮」→ 筛选结果标签',
    duration_s: 2.5, start_s: 6.75, end_s: 9.25, frames: '162-221',
    asset_ref: 'assets/frames/shot-04_type-and-filter.jpg',
    source_clip: 'assets/clips/video_20270101_132848_1.mp4', source_window_s: '0.60-3.10',
    card_duration_s: 2.5, trim_note: '卡片参考 2.5s → 2.5s；叠打字/结果 UI',
    synthetic: true, synthetic_kind: 'AI-generated base clip (happywan) + procedural type/filter UI overlay',
  },
  {
    shot_id: 'S5_chart-live-moves', index: 5, card_id: 'chart-live-moves', card_kind: 'data',
    usage: '数据叙事：假设「刷手机 28 min → 仪式后 6 min」对比条（明确标 HYPOTHESIS，非实测）',
    duration_s: 2.75, start_s: 9.25, end_s: 12.0, frames: '222-287',
    asset_ref: 'assets/frames/shot-05_chart-live-moves.jpg',
    source_clip: null, source_window_s: null,
    card_duration_s: 5.5, trim_note: '卡片参考 5.5-6.4s → 2.75s 局部：生长条对比 + delta chip；示意数据必须显著标注',
    synthetic: true, synthetic_kind: 'procedural motion chart (Pillow), hypothesis data only — no real product metric',
  },
  {
    shot_id: 'S6_outro-group-photo-launch', index: 6, card_id: 'outro-group-photo-launch', card_kind: 'outro',
    usage: '收束/CTA：台灯亮起，抱枕与夜晚合体；字标 + 「今晚，抱一抱。」',
    duration_s: 3.0, start_s: 12.0, end_s: 15.0, frames: '288-359',
    asset_ref: 'assets/frames/shot-06_outro-group-photo-launch.jpg',
    source_clip: 'assets/clips/video_20270101_132820_1.mp4', source_window_s: '2.04-5.04',
    card_duration_s: 4.8, trim_note: '卡片 4.8s → 裁到 3.0s（2.04-5.04s 台灯亮起段）；卡片长于总长，仅取尾部',
    synthetic: true, synthetic_kind: 'AI-generated base clip (happywan) + procedural end-card typography',
  },
];

const plan = {
  schema: 'armywan.qa-plan.v1',
  deliverable_id: DELIVERABLE_ID,
  order_id: ORDER_ID,
  title: 'T1 · 15 秒产品短视频《月光睡眠抱枕》假设草案 DRAFT',
  source: 'chat',
  status: 'HYPOTHESIS_DRAFT_PENDING_FOUNDER_SIGNATURES',
  renderer: 'local-ffmpeg',
  render_target: { width: 1080, height: 1920, fps: 24, duration_s: 15.0 },
  shots,
  subtitles: cues,
  delivery: {
    report_html: 'deliverables/v5/T1/06_qa-report.html',
    report_pdf: 'deliverables/v5/T1/06_qa-report.pdf',
    report_md: 'deliverables/v5/T1/06_qa-report.md',
    raw_media: 'deliverables/v5/T1/assets/video/T1_video_only.mp4',
    manifest: 'evidence/v5/T1/manifest.json',
    index: 'evidence/v5/T1/index.json',
  },
  notes: [
    'HYPOTHESIS DRAFT: real founder product data pack is missing; product name, claims, copy and chart values are illustrative placeholders, not verified facts.',
    'QA profile evidence/v5/T1/qa/qa-policy.t1.yaml is a copy of policies/qa-policy.yaml with 1080x1920 added to allowed_resolutions; all other thresholds unchanged.',
  ],
};

const planPath = path.join(EV, 'qa', 'qa-plan.json');
fs.writeFileSync(planPath, JSON.stringify(plan, null, 2) + '\n', 'utf8');

const policyPath = path.join(EV, 'qa', 'qa-policy.t1.yaml');
const { policy, meta } = loadQaPolicy({ root: ROOT, policyPath });
const base = getDefaultQaPolicy();
console.log('T1 policy meta:', JSON.stringify(meta));
console.log('base policy sha:', base.meta.sha256);
console.log('allowed_resolutions:', JSON.stringify(policy.post_render.video.allowed_resolutions));

const finalVideo = path.join(DEL, '04_T1_15s_product_short.mp4');
const report = runQaPipeline({
  plan,
  policy,
  policyMeta: meta,
  assetRoot: DEL,
  video_path: finalVideo,
  video_label: 'deliverables/v5/T1/04_T1_15s_product_short.mp4',
  subtitles: cues,
  framesDir: path.join(EV, 'qa', 'qa-frames'),
  framesLabel: 'evidence/v5/T1/qa/qa-frames',
  attempt,
  decisionLogPath: path.join(EV, 'qa', 'decision-log.jsonl'),
  decisionLogLabel: 'evidence/v5/T1/qa/decision-log.jsonl',
});

report.render.video_sha256 = sha256File(finalVideo);
const reportPath = path.join(EV, 'qa', 'qa-report.json');
writeQaReport(reportPath, report);
writeQaReport(path.join(DEL, '06_qa-report.json'), report);
fs.writeFileSync(path.join(EV, 'qa', 'qa-pre-compose.json'), JSON.stringify(report.gates.pre_compose, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(EV, 'qa', 'qa-post-render.json'), JSON.stringify(report.gates.post_render, null, 2) + '\n', 'utf8');

console.log('\n=== T1 QA RESULT ===');
console.log('conclusion:', report.conclusion, '| attempt:', report.attempt);
console.log('pre :', report.gates.pre_compose.conclusion, 'violations', report.gates.pre_compose.violations.length);
console.log('post:', report.gates.post_render.conclusion, 'violations', report.gates.post_render.violations.length, 'warnings', report.gates.post_render.warnings.length);
for (const g of ['pre_compose', 'post_render']) {
  console.log('--', g);
  for (const c of report.gates[g].checks) console.log('  ', String(c.status || '').padEnd(5), c.id, '|', c.note ?? (c.measured ? JSON.stringify(c.measured).slice(0, 150) : ''));
  for (const v of report.gates[g].violations) console.log('   VIOLATION', v.code, '-', v.message);
  for (const w of (report.gates[g].warnings ?? [])) console.log('   WARNING', w.code, '-', w.message);
}
const post = report.gates.post_render;
console.log('\nvideo:', JSON.stringify({ w: post.video.width, h: post.video.height, fps: post.video.fps, dur: post.video.duration_s, codec: post.video.codec, audio: post.video.audio_codec, sr: post.video.sample_rate_hz, ch: post.video.channels, audio_dur: post.video.audio_duration_s, bytes: post.video.bytes }));
console.log('frames:', JSON.stringify(post.frames.items.map((f) => ({ i: f.index, t: f.timestamp_s, luma: f.luma_mean, std: f.luma_std, edge: f.edge_energy, buckets: f.color_buckets, black: f.is_black, corrupt: f.is_corrupt }))));
console.log('audio:', JSON.stringify(post.audio && { integrated: post.audio.integrated_lufs, tp: post.audio.true_peak_dbfs, mean: post.audio.mean_volume_dbfs, voiced: post.audio.voiced_ratio, voiced_s: post.audio.voiced_total_s, intervals: post.audio.voiced_intervals }));
console.log('subtitles:', JSON.stringify(post.subtitles));
console.log('wrote:', reportPath);
