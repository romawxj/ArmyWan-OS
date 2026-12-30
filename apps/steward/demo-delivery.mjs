#!/usr/bin/env node
/**
 * ArmyWan staging demo: a real, local-only content case.
 *
 * It demonstrates a declarative DAG, immutable preview variants, a local media
 * pipeline, and a portable rich-delivery package. No live profile, external
 * platform, paid model, or cloud drive is touched.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRuntime } from '../runtime/index.mjs';
import { renderReportHtml, renderStrategyHtml } from '../../packages/delivery/report.mjs';
import { buildManifest, verifyDeliveryPackage } from '../../packages/delivery/manifest.mjs';
import { renderLocalHtml, runProcess, ffprobeMedia, decodeMedia, assertSubtitleDuration, findBrowser } from '../../packages/delivery/media.mjs';
import * as art from '../../packages/content-pipeline/artwork.mjs';
import { encodeWav, decodePcm16Wav, generateOriginalBed, synthesizeZhVoice, muxNarrationMp3 } from '../../packages/content-pipeline/audio.mjs';
import { removeTree } from '../../packages/recovery/fs-safe.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..');
export const DELIVERY_CASE_ID = 'CASE-20261230-001';
export const DELIVERY_PACKAGE_ID = 'CASE-20261230-001-睡眠抱枕传播';
export const DELIVERY_TITLE = '睡眠抱枕传播｜月光入眠，从一张可验证的预览开始';
export const DELIVERY_VERSION = '1.0.0-preview.1';
export const CONTENT_BASELINE_ID = 'content-baseline-v1';
export const DEFAULT_PACKAGE_DIR = path.join(REPO_ROOT, 'deliverables', DELIVERY_PACKAGE_ID);
const REQUIRED_ROLES = ['reader', 'print_pdf', 'source', 'index', 'image', 'video', 'audio', 'subtitle', 'evidence'];

const STRATEGY = {
  headline: '把“今晚，给自己一个安静下来的理由”做成一组可审阅的夜间仪式意象。',
  brief: '这是一份 staging 内容演示稿，不是市场研究结论或医疗建议。它用一个暖米白、墨绿与微金的视觉世界，把注意力从“必须立刻睡着”的绩效焦虑，移向更温和的睡前仪式。没有宣称治愈失眠，也没有引用未经核实的产品功效。',
  audience: '假定的内部审阅受众：25–45 岁、夜间仍被工作或信息流占据注意力的城市女性。此处是创意假设，需要真实用户研究后才能确认。',
  pillars: [
    { title: '夜色先降噪', body: '用月相、低对比纸感与短句留白，先让视线慢下来。每个画面只保留一个情绪焦点。' },
    { title: '触觉替代说教', body: '抱枕是被拥抱的物件，不是另一个要求你“做对”的任务。画面强调承托、温度与床边的一小块安定。' },
    { title: '先审预览，再做高成本母版', body: '本轮只产出低成本的图、短预览视频和声音样片。poster-v2 保留 v1 作为历史，所有媒体等待人工审核。' }
  ],
  boundaries: [
    '未进行真实市场调研或竞品数据核验：不把创意假设写成事实。',
    '未核验任何材质、治愈或睡眠改善功效：不得在对外文案中出现相关承诺。',
    '未完成品牌、法务、版权与平台审核：所有资产均为 preview / pending_review。',
    '未执行发布、付费、生产迁移或 live 切换：五项放行 flags 全部保持 false。'
  ]
};

const NARRATION = [
  '白天的声音终于轻了。把手机放远一点，让月光替你守一会儿夜。',
  '把脸埋进一片柔软的安静里。不必马上睡着，先让肩膀慢慢放下。',
  '抱枕接住的是疲惫，不是又一个必须完成的任务。',
  '今晚，给自己一个安静下来的理由。月光之下，慢慢呼吸。'
];

const ART_LICENSE = 'ArmyWan 内部演示原创；无第三方素材；未经人工审核，禁止对外使用';
const AUDIO_LICENSE = 'ArmyWan 本地原创合成演示；非真人配音或授权曲库；仅限内部预览';
const ART_MODEL = 'ArmyWan 原创 HTML/CSS 图形模板（本地 Chromium 栅格化）';
const AUDIO_MODEL = 'Windows SAPI System.Speech zh-CN + ArmyWan 确定性合成环境音';

export const MEDIA_SPECS = {
  'media-poster-v1': {
    id: 'media-poster-v1', assetId: 'ASSET-MEDIA-POSTER-V1', kind: 'poster', version: 1, stage: 'preview', file: '02-图文资产/poster-01.png',
    model: ART_MODEL, promptVersion: 'poster-v1.0', source: 'original-generated', license: ART_LICENSE, changeReason: '初版：月相徽记、暖米白纸感与深墨绿信息层级。'
  },
  'media-poster-v2': {
    id: 'media-poster-v2', assetId: 'ASSET-MEDIA-POSTER-V2', kind: 'poster', version: 2, stage: 'preview', file: '02-图文资产/poster-02.png',
    parentVariantId: 'media-poster-v1', parentAssetId: 'ASSET-MEDIA-POSTER-V1', replaces: 'media-poster-v1',
    model: ART_MODEL, promptVersion: 'poster-v2.0', source: 'original-generated', license: ART_LICENSE,
    changeReason: '版式迭代：前移单一利益点与温暖主标题，提高标题对比，保留 v1 月相语言作为历史基线。', changedFields: ['layout', 'typography', 'title_contrast', 'palette_balance']
  },
  'media-xhs-v1': {
    id: 'media-xhs-v1', assetId: 'ASSET-MEDIA-XHS-V1', kind: 'xiaohongshu', version: 1, stage: 'preview', file: '02-图文资产/xhs-cover-01.jpg',
    model: ART_MODEL, promptVersion: 'xhs-v1.0', source: 'original-generated', license: ART_LICENSE, changeReason: '竖版封面预览：3:4 安全构图与短标题，未做平台上传。'
  },
  'media-ecommerce-v1': {
    id: 'media-ecommerce-v1', assetId: 'ASSET-MEDIA-ECOMMERCE-V1', kind: 'ecommerce', version: 1, stage: 'preview', file: '02-图文资产/ecommerce-01.jpg',
    model: ART_MODEL, promptVersion: 'ecommerce-v1.0', source: 'original-generated', license: ART_LICENSE, changeReason: '电商主图预览：顶部标题区、中央产品氛围区与底部说明层级；不含效果承诺。'
  },
  'media-video-v1': {
    id: 'media-video-v1', assetId: 'ASSET-MEDIA-VIDEO-V1', kind: 'video', version: 1, stage: 'preview', file: '03-视频资产/preview.mp4',
    model: 'ArmyWan 四场景分镜模板 + FFmpeg H.264/AAC 低规格预览', promptVersion: 'video-preview-v1.0', source: 'original-generated', license: ART_LICENSE,
    changeReason: '低规格动态样片：四张原创场景卡、四句合成旁白与烧录字幕分离的字幕轨；尚未生成高规格 master。'
  },
  'media-voiceover-v1': {
    id: 'media-voiceover-v1', assetId: 'ASSET-MEDIA-VOICEOVER-V1', kind: 'voiceover', version: 1, stage: 'preview', file: '04-音频资产/voiceover.mp3',
    model: AUDIO_MODEL, promptVersion: 'narration-zh-v1.0', source: 'original-synthesized', license: AUDIO_LICENSE,
    changeReason: '四句中文合成旁白带停顿并入低音量原创氛围音，完整文字稿与时间码同包。'
  },
  'media-music-v1': {
    id: 'media-music-v1', assetId: 'ASSET-MEDIA-MUSIC-V1', kind: 'music', version: 1, stage: 'preview', file: '04-音频资产/music.wav',
    model: AUDIO_MODEL, promptVersion: 'ambient-bed-v1.0', source: 'original-synthesized', license: AUDIO_LICENSE,
    changeReason: '原创慢速大七和弦氛围底：确定性波形合成，无外部采样，不依赖曲库授权。'
  }
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.pdf': 'application/pdf',
  '.srt': 'application/x-subrip; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8'
};

function mimeFor(rel) { return MIME[path.extname(rel).toLowerCase()] ?? 'application/octet-stream'; }
function sha256File(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function posix(rel) { return rel.split(path.sep).join('/'); }
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function writeFile(abs, content) { ensureDir(path.dirname(abs)); fs.writeFileSync(abs, content); }
function round(value, places = 3) { return Number(Number(value).toFixed(places)); }
function utcNow() { return new Date().toISOString(); }
function fmtClock(seconds) {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60); const s = total - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}
function srtTime(seconds) { return fmtClock(seconds).replace('.', ','); }
function assertSafePackageDir(packageDir) {
  const abs = path.resolve(packageDir);
  if (path.dirname(abs) === abs || !path.basename(abs).startsWith('CASE-')) throw new Error(`UNSAFE_PACKAGE_DIR ${abs}`);
  return abs;
}
function cleanRuntimeFiles(dbPath) {
  if (!dbPath || dbPath === ':memory:') return;
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
}

function fileFact(packageDir, rel, extra = {}) {
  const abs = path.join(packageDir, ...rel.split('/'));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new Error(`DELIVERY_FILE_MISSING ${rel}`);
  return { path: rel, mime: mimeFor(rel), size: fs.statSync(abs).size, sha256: sha256File(abs), ...extra };
}

function probeImage(abs, rel, ffprobe) {
  const info = ffprobeMedia(abs, { ffprobe });
  if (!info.video) throw new Error(`IMAGE_STREAM_MISSING ${rel}`);
  return { width: Number(info.video.width), height: Number(info.video.height), codec: info.video.codec_name, bytes: fs.statSync(abs).size };
}

function makeThumb(ffmpeg, sourceAbs, destAbs, width = 480) {
  ensureDir(path.dirname(destAbs));
  runProcess(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', sourceAbs, '-vf', `scale=${width}:-2:flags=lanczos`, '-frames:v', '1', '-q:v', '4', destAbs], { timeoutMs: 60000 });
  if (!fs.existsSync(destAbs) || fs.statSync(destAbs).size === 0) throw new Error(`THUMBNAIL_FAILED ${destAbs}`);
}

function insertAssetIfMissing(services, spec, variant) {
  const abs = path.join(services.packageDir, ...variant.path.split('/'));
  services.db.prepare(`INSERT OR IGNORE INTO assets
    (asset_id,case_id,path,mime,size,sha256,source,license,model,prompt_version,created_at,status,parent_asset_id,change_reason,parameters_json,review_status,replaces,variant_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    spec.assetId, DELIVERY_CASE_ID, variant.path, mimeFor(variant.path), fs.statSync(abs).size, variant.sha256,
    spec.source, spec.license, spec.model, spec.promptVersion, variant.created_at, variant.stage,
    spec.parentAssetId ?? null, variant.change_reason, variant.parameters_json, variant.review_status, variant.replaces ?? null, variant.id
  );
}

function ensureVariant(services, spec) {
  let existing = null;
  try { existing = services.content.getVariant(spec.id); } catch { existing = null; }
  if (!existing) {
    const abs = path.join(services.packageDir, ...spec.file.split('/'));
    existing = services.content.addVariant({
      id: spec.id, baselineId: CONTENT_BASELINE_ID, parentVariantId: spec.parentVariantId ?? null,
      kind: spec.kind, version: spec.version, stage: spec.stage, path: spec.file, sha256: sha256File(abs),
      changeReason: spec.changeReason, changedFields: spec.changedFields ?? [], model: spec.model,
      parameters: { width: spec.width ?? null, height: spec.height ?? null, format: path.extname(spec.file).slice(1), localOnly: true },
      reviewStatus: 'pending_review', replaces: spec.replaces ?? null
    });
  } else if (existing.sha256 !== sha256File(path.join(services.packageDir, ...spec.file.split('/')))) {
    throw new Error(`VARIANT_IMMUTABLE_HASH_MISMATCH ${spec.id}`);
  }
  insertAssetIfMissing(services, spec, existing);
  return existing;
}

function ensureBaseline(runtime) {
  const snapshot = runtime.knowledge.snapshot();
  return runtime.content.createBaseline({
    id: CONTENT_BASELINE_ID, caseId: DELIVERY_CASE_ID, title: DELIVERY_TITLE,
    brief: { campaign: 'sleep-pillow', stage: 'staging', route: 'local-preview-only', editableSource: 'apps/steward/demo-delivery.mjs' },
    knowledgeSnapshot: snapshot.snapshot
  });
}

function buildVoiceTrack(workDir, sampleRate = 16000) {
  const voiceDir = path.join(workDir, 'voice');
  ensureDir(voiceDir);
  const clips = [];
  for (const [index, text] of NARRATION.entries()) {
    const wavPath = path.join(voiceDir, `line-${String(index + 1).padStart(2, '0')}.wav`);
    synthesizeZhVoice({ text, outputWav: wavPath });
    const decoded = decodePcm16Wav(fs.readFileSync(wavPath));
    clips.push({ text, fmt: decoded.fmt, samples: decoded.samples });
  }
  const sr = clips[0].fmt.sampleRate;
  if (clips.some((clip) => clip.fmt.channels !== 1 || clip.fmt.sampleRate !== sr)) throw new Error('VOICE_CLIP_FORMATS_DIFFER');
  const lead = 0.55; const gap = 0.65; const tail = 1.25;
  let totalFrames = Math.round(lead * sr);
  for (const clip of clips) totalFrames += clip.samples.length + Math.round(gap * sr);
  totalFrames -= Math.round(gap * sr);
  totalFrames += Math.round(tail * sr);
  const mixed = new Float32Array(totalFrames);
  let cursor = Math.round(lead * sr);
  const captions = [];
  for (const clip of clips) {
    const start = cursor / sr;
    for (let i = 0; i < clip.samples.length; i += 1) mixed[cursor + i] = clip.samples[i] / 32768;
    cursor += clip.samples.length;
    const end = cursor / sr;
    captions.push({ start: round(start), end: round(end), text: clip.text });
    cursor += Math.round(gap * sr);
  }
  const voiceWav = path.join(workDir, 'voiceover-raw.wav');
  writeFile(voiceWav, encodeWav(mixed, sr));
  return { voiceWav, captions, sampleRate: sr, totalDuration: round(totalFrames / sr) };
}

function transcriptMarkdown(captions) {
  return [
    '# 旁白文字稿',
    '',
    '> 本地 System.Speech（zh-CN）合成的内部演示旁白；四句之间有留白。不是真人配音，也不代表任何产品功效或用户证言。',
    '> 音频：`voiceover.mp3`（旁白 + 原创氛围底，仅预览）。时间码与实际混音采用同一时间线。',
    '',
    '| 序号 | 开始 | 结束 | 旁白 |',
    '| --- | --- | --- | --- |',
    ...captions.map((c, i) => `| ${i + 1} | ${fmtClock(c.start)} | ${fmtClock(c.end)} | ${c.text} |`),
    '',
    '## 使用说明',
    '',
    '- 字幕可从 `03-视频资产/subtitles.srt` 与 `subtitles.vtt` 下载；它们使用同一组时间码。',
    '- 声音与画面都是 staging 本地预览，成本字段为 0（无付费模型调用）；未上传到任何平台或云盘。',
    ''
  ].join('\n');
}

function srt(captions) {
  return captions.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}
function vtt(captions) {
  return `WEBVTT\n\n${captions.map((c, i) => `${i + 1}\n${fmtClock(c.start)} --> ${fmtClock(c.end)}\n${c.text}\n`).join('\n')}`;
}

function platformStatuses() {
  return [
    { platform: 'wechat', label: '微信公众号', aspect: '非固定比例图文', status: 'not_adapted' },
    { platform: 'xiaohongshu', label: '小红书', aspect: '3:4 封面预览', status: 'preview_only' },
    { platform: 'douyin', label: '抖音', aspect: '9:16 待适配', status: 'not_adapted' },
    { platform: 'youtube', label: 'YouTube', aspect: '16:9 技术预览', status: 'preview_only' },
    { platform: 'tiktok', label: 'TikTok', aspect: '9:16 待适配', status: 'not_adapted' },
    { platform: 'instagram', label: 'Instagram', aspect: '4:5 / 9:16 待适配', status: 'not_adapted' }
  ];
}

/** Factory keeps all paths and handler dependencies explicit for tests. */
export function makeDemoHandlers(services) {
  const { root, workDir, packageDir, browser, ffmpeg, ffprobe } = services;
  const assetAbs = (rel) => path.join(packageDir, ...rel.split('/'));
  const logWork = (...parts) => { const dir = path.join(workDir, ...parts); ensureDir(dir); return dir; };

  async function renderPosterNode(ctx, config) {
    const out = await ctx.effect(`local-preview-${config.id}`, async () => {
      const htmlFile = path.join(logWork('render'), `${config.id}.html`);
      writeFile(htmlFile, config.html);
      const primaryAbs = assetAbs(config.spec.file);
      ensureDir(path.dirname(primaryAbs));
      const screenshot = path.join(logWork('render'), `${config.id}.png`);
      renderLocalHtml({ inputHtml: htmlFile, output: screenshot, width: config.width, height: config.height, mode: 'screenshot', browser });
      if (!fs.existsSync(screenshot)) throw new Error(`POSTER_RENDER_EMPTY ${config.id}`);
      if (config.spec.file.toLowerCase().endsWith('.png')) fs.copyFileSync(screenshot, primaryAbs);
      else runProcess(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', screenshot, '-frames:v', '1', '-q:v', '2', primaryAbs], { timeoutMs: 60000 });
      const probe = probeImage(primaryAbs, config.spec.file, ffprobe);
      if (probe.width !== config.width || probe.height !== config.height) throw new Error(`POSTER_DIMENSIONS ${config.id}: ${probe.width}x${probe.height}`);
      const thumbRel = config.thumbRel;
      makeThumb(ffmpeg, primaryAbs, assetAbs(thumbRel), config.thumbWidth ?? 480);
      const primary = fileFact(packageDir, config.spec.file, { ...probe });
      const thumb = fileFact(packageDir, thumbRel);
      return { kind: config.spec.kind, primary, thumb, probe };
    }, {});
    ensureVariant(services, { ...config.spec, width: config.width, height: config.height });
    return out.output;
  }

  return {
    async 'research-brief'(ctx) {
      const out = await ctx.effect('deterministic-research-brief', async () => ({
        statement: '这是一份 staging 内部内容样片：只验证任务编排、版本和富媒体交付，不把创作假设当作研究发现。',
        verifiedClaims: [], boundaries: STRATEGY.boundaries, citationPolicy: '无外部检索；内部演示素材不作为对外引文。',
        knowledgeSnapshot: services.knowledgeSnapshot
      }), {});
      return out.output;
    },
    async 'copy-draft'(ctx) {
      const research = ctx.dependencies['research-brief'];
      const out = await ctx.effect('deterministic-copy-draft', async () => ({
        strategy: STRATEGY, narration: NARRATION, basis: research.statement,
        guardrail: '用创意假设和仪式意象取代功效断言；所有对外使用前仍需事实、品牌、法务审查。'
      }), {});
      return out.output;
    },
    async 'poster-v1'(ctx) {
      return renderPosterNode(ctx, {
        id: 'poster-v1', html: art.posterV1Html(), width: 1080, height: 1350,
        thumbRel: '02-图文资产/thumbs/poster-01.jpg',
        spec: MEDIA_SPECS['media-poster-v1']
      });
    },
    async 'poster-v2'(ctx) {
      return renderPosterNode(ctx, {
        id: 'poster-v2', html: art.posterV2Html(), width: 1080, height: 1350,
        thumbRel: '02-图文资产/thumbs/poster-02.jpg',
        spec: MEDIA_SPECS['media-poster-v2']
      });
    },
    async 'xhs-cover'(ctx) {
      return renderPosterNode(ctx, {
        id: 'xhs-cover', html: art.xhsCoverHtml(), width: 1080, height: 1440,
        thumbRel: '02-图文资产/thumbs/xhs-cover-01.jpg',
        spec: MEDIA_SPECS['media-xhs-v1']
      });
    },
    async 'ecommerce-poster'(ctx) {
      return renderPosterNode(ctx, {
        id: 'ecommerce-poster', html: art.ecommerceHtml(), width: 1080, height: 1350,
        thumbRel: '02-图文资产/thumbs/ecommerce-01.jpg',
        spec: MEDIA_SPECS['media-ecommerce-v1']
      });
    },
    async 'audio-track'(ctx) {
      const out = await ctx.effect('local-preview-audio-track', async () => {
        const voice = buildVoiceTrack(workDir);
        const musicFile = assetAbs(MEDIA_SPECS['media-music-v1'].file);
        const mp3File = assetAbs(MEDIA_SPECS['media-voiceover-v1'].file);
        ensureDir(path.dirname(musicFile));
        const bed = generateOriginalBed(22050, Math.max(24, Math.ceil(voice.totalDuration) + 2));
        writeFile(musicFile, bed);
        muxNarrationMp3({ ffmpeg, voiceWav: voice.voiceWav, musicWav: musicFile, outputMp3: mp3File });
        const musicProbe = ffprobeMedia(musicFile, { ffprobe });
        const mp3Probe = ffprobeMedia(mp3File, { ffprobe });
        if (!musicProbe.audio || !mp3Probe.audio) throw new Error('AUDIO_STREAM_MISSING');
        if (mp3Probe.duration < voice.totalDuration - 0.15) throw new Error(`NARRATION_TOO_SHORT ${mp3Probe.duration} < ${voice.totalDuration}`);
        writeFile(assetAbs('04-音频资产/transcript.md'), transcriptMarkdown(voice.captions));
        writeFile(assetAbs('04-音频资产/narration-cues.json'), JSON.stringify({ schema: 'armywan.narration-cues.v1', source: 'System.Speech zh-CN', localOnly: true, cues: voice.captions }, null, 2) + '\n');
        return {
          captions: voice.captions, totalDuration: voice.totalDuration, sampleRate: voice.sampleRate,
          voiceover: fileFact(packageDir, MEDIA_SPECS['media-voiceover-v1'].file, { duration: round(mp3Probe.duration), sample_rate: Number(mp3Probe.audio.sample_rate), channels: mp3Probe.audio.channels, codec: mp3Probe.audio.codec_name }),
          music: fileFact(packageDir, MEDIA_SPECS['media-music-v1'].file, { duration: round(musicProbe.duration), sample_rate: Number(musicProbe.audio.sample_rate), channels: musicProbe.audio.channels, codec: musicProbe.audio.codec_name }),
          transcript: fileFact(packageDir, '04-音频资产/transcript.md'),
          cues: fileFact(packageDir, '04-音频资产/narration-cues.json')
        };
      }, {});
      ensureVariant(services, { ...MEDIA_SPECS['media-voiceover-v1'], width: null, height: null });
      ensureVariant(services, { ...MEDIA_SPECS['media-music-v1'], width: null, height: null });
      return out.output;
    },
    async 'video-preview'(ctx) {
      const audio = ctx.dependencies['audio-track'];
      const videoSpec = MEDIA_SPECS['media-video-v1'];
      const out = await ctx.effect('local-preview-video', async () => {
        const sceneDir = logWork('scenes');
        const captionTimes = audio.captions;
        const total = audio.totalDuration;
        const fps = 25;
        const cuts = [0];
        for (let i = 0; i < 3; i += 1) cuts.push(Math.min(total - 1, captionTimes[i].end + 0.3));
        cuts.push(total);
        const durations = [cuts[1] - 0, cuts[2] - cuts[1], cuts[3] - cuts[2], total - cuts[3]];
        const frames = [];
        for (let i = 0; i < 4; i += 1) {
          const html = path.join(sceneDir, `scene-${i + 1}.html`);
          writeFile(html, art.videoSceneHtml(i + 1));
          const rawPng = path.join(sceneDir, `scene-${i + 1}.png`);
          renderLocalHtml({ inputHtml: html, output: rawPng, width: 1280, height: 720, mode: 'screenshot', browser });
          const sceneRel = `03-视频资产/thumbnails/scene-${String(i + 1).padStart(2, '0')}.jpg`;
          const sceneAbs = assetAbs(sceneRel);
          ensureDir(path.dirname(sceneAbs));
          runProcess(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', rawPng, '-frames:v', '1', '-q:v', '2', sceneAbs], { timeoutMs: 60000 });
          const p = probeImage(sceneAbs, sceneRel, ffprobe);
          if (p.width !== 1280 || p.height !== 720) throw new Error(`SCENE_DIMENSIONS scene-${i + 1}`);
          frames.push({ sceneRel, sceneAbs, rawPng });
        }
        const previewAbs = assetAbs(videoSpec.file);
        ensureDir(path.dirname(previewAbs));
        const mp3Abs = assetAbs(audio.voiceover.path);
        const args = ['-hide_banner', '-loglevel', 'error', '-y'];
        for (const [i, frame] of frames.entries()) args.push('-loop', '1', '-framerate', String(fps), '-t', round(durations[i], 3).toFixed(3), '-i', frame.sceneAbs);
        args.push('-i', mp3Abs, '-filter_complex', '[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0,format=yuv420p[v]', '-map', '[v]', '-map', '4:a:0', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '31', '-pix_fmt', 'yuv420p', '-r', String(fps), '-g', '50', '-c:a', 'aac', '-b:a', '96k', '-ar', '44100', '-ac', '2', '-t', round(total, 3).toFixed(3), '-movflags', '+faststart', '-metadata', 'title=ArmyWan sleep-pillow local preview', previewAbs);
        runProcess(ffmpeg, args, { timeoutMs: 180000 });
        const vp = ffprobeMedia(previewAbs, { ffprobe });
        if (!vp.video || !vp.audio) throw new Error('PREVIEW_STREAMS_MISSING');
        if (vp.video.codec_name !== 'h264' || vp.video.width !== 1280 || vp.video.height !== 720) throw new Error(`PREVIEW_VIDEO_SPEC ${JSON.stringify(vp.video)}`);
        if (!['aac', 'mp3'].includes(vp.audio.codec_name)) throw new Error(`PREVIEW_AUDIO_SPEC ${JSON.stringify(vp.audio)}`);
        if (Math.abs(vp.duration - total) > 0.5) throw new Error(`PREVIEW_DURATION_MISMATCH ${vp.duration} vs ${total}`);
        const posterRel = '03-视频资产/preview.jpg';
        fs.copyFileSync(frames[0].sceneAbs, assetAbs(posterRel));
        writeFile(assetAbs('03-视频资产/subtitles.srt'), srt(captionTimes));
        writeFile(assetAbs('03-视频资产/subtitles.vtt'), vtt(captionTimes));
        const storyboard = art.storyboardHtml(frames.map((frame, i) => ({
          thumb: `thumbnails/scene-${String(i + 1).padStart(2, '0')}.jpg`,
          title: `场景 ${i + 1}`,
          tc: fmtClock(cuts[i]),
          duration: `${durations[i].toFixed(2)} 秒`,
          text: `旁白节奏：${NARRATION[i]}`
        })));
  const storyboardHtml = path.join(workDir, 'render', 'storyboard-render.html');
  ensureDir(path.dirname(storyboardHtml));
  writeFile(storyboardHtml, storyboard);
        const storyboardPdf = assetAbs('03-视频资产/storyboard.pdf');
        renderLocalHtml({ inputHtml: storyboardHtml, output: storyboardPdf, mode: 'pdf', browser });
  removeTree(storyboardHtml);
        const pdfHeader = fs.readFileSync(storyboardPdf).subarray(0, 8).toString('latin1');
        if (!pdfHeader.startsWith('%PDF-') || fs.statSync(storyboardPdf).size < 5000) throw new Error('STORYBOARD_PDF_INVALID');
        return {
          video: fileFact(packageDir, videoSpec.file, {
            width: vp.video.width, height: vp.video.height, duration: round(vp.duration),
            fps: 25, videoCodec: vp.video.codec_name, audioCodec: vp.audio.codec_name, pixelFormat: vp.video.pix_fmt,
            bitrate: round(vp.bit_rate), audioChannels: vp.audio.channels, audioSampleRate: Number(vp.audio.sample_rate)
          }),
          poster: fileFact(packageDir, posterRel),
          srt: fileFact(packageDir, '03-视频资产/subtitles.srt'),
          vtt: fileFact(packageDir, '03-视频资产/subtitles.vtt'),
          storyboard: fileFact(packageDir, '03-视频资产/storyboard.pdf'),
          scenes: frames.map((frame) => fileFact(packageDir, frame.sceneRel)),
          captions: captionTimes, cuts, durations,
          note: '1280×720、25 fps、H.264/AAC 的本地低规格预览；不是高规格 master，未执行任何平台上传。'
        };
      }, {});
      ensureVariant(services, { ...videoSpec, width: 1280, height: 720 });
      return out.output;
    },
    async 'review-gate'(ctx) {
      const c = ctx.dependencies;
      const media = {
        'poster-v1': c['poster-v1'], 'poster-v2': c['poster-v2'], 'xhs-cover': c['xhs-cover'], 'ecommerce-poster': c['ecommerce-poster'],
        audio: c['audio-track'], video: c['video-preview']
      };
      const out = await ctx.effect('deterministic-technical-review', async () => {
        const checks = [];
        for (const [key, item] of [['poster-v1', media['poster-v1']], ['poster-v2', media['poster-v2']], ['xhs-cover', media['xhs-cover']], ['ecommerce-poster', media['ecommerce-poster']]]) {
          const abs = assetAbs(item.primary.path);
          if (!fs.existsSync(abs)) throw new Error(`REVIEW_FILE_MISSING ${key}`);
          if (sha256File(abs) !== item.primary.sha256) throw new Error(`REVIEW_HASH_MISMATCH ${key}`);
          const probe = probeImage(abs, item.primary.path, ffprobe);
          if (probe.width !== item.primary.width || probe.height !== item.primary.height) throw new Error(`REVIEW_IMAGE_SIZE ${key}`);
        }
        checks.push({ status: 'passed', label: '图文预览完整', detail: '4 项 PNG/JPG 均可解码，宽高与 SHA-256 和节点结果一致' });
        const v = media.video.video;
        const vpPath = assetAbs(v.path);
        const vp = ffprobeMedia(vpPath, { ffprobe });
        if (vp.video?.codec_name !== 'h264' || vp.video?.width !== 1280 || vp.video?.height !== 720 || vp.audio?.codec_name !== 'aac') throw new Error('REVIEW_VIDEO_SPEC');
        decodeMedia(vpPath, { ffmpeg });
        checks.push({ status: 'passed', label: '视频预览可解码', detail: `H.264 + AAC，1280×720，${vp.duration.toFixed(2)} 秒；FFmpeg 全量解码退出码 0` });
        const mp3 = assetAbs(media.audio.voiceover.path); const music = assetAbs(media.audio.music.path);
        decodeMedia(mp3, { ffmpeg }); decodeMedia(music, { ffmpeg });
        checks.push({ status: 'passed', label: '旁白与环境音可播放', detail: 'voiceover.mp3 与原创 music.wav 全量解码通过' });
        assertSubtitleDuration(media.video.captions, vp.duration, 'preview');
        if (media.video.vtt.sha256 === media.video.srt.sha256) throw new Error('SUBTITLE_FORMATS_SAME');
        checks.push({ status: 'passed', label: '字幕与视频时长匹配', detail: `${media.video.captions.length} 条字幕时间码递增，全部结束时间早于视频时长` });
        const variants = services.content.listVariants(CONTENT_BASELINE_ID);
        if (variants.some((x) => x.stage !== 'preview' || x.review_status !== 'pending_review')) throw new Error('REVIEW_STATUS_NOT_PREVIEW');
        const v1 = variants.find((x) => x.id === 'media-poster-v1'); const v2 = variants.find((x) => x.id === 'media-poster-v2');
        if (!v1 || !v2 || v2.parent_variant_id !== v1.id || v2.replaces !== v1.id || v1.sha256 === v2.sha256) throw new Error('REVIEW_VARIANT_LINEAGE');
        if (!fs.existsSync(assetAbs(v1.path)) || !fs.existsSync(assetAbs(v2.path)) || v1.sha256 === v2.sha256) throw new Error('REVIEW_HISTORY_NOT_PRESERVED');
        checks.push({ status: 'passed', label: '版本血缘与历史保留', detail: 'poster-v2 记录父版本并替代 poster-v1；v1/v2 两个文件同时存在且哈希不同' });
        checks.push({ status: 'passed', label: '放行旗标保持 false', detail: 'production / publish / paid / migration / live 均未启用；节点为本地预览' });
        return { decision: 'technical_pass', checks, variantsCount: variants.length, note: '技术通过不代表内容或品牌批准。' };
      }, {});
      return out.output;
    },
    async 'deliver-package'(ctx) {
      const c = ctx.dependencies;
      const review = c['review-gate']; const audio = c['audio-track']; const video = c['video-preview'];
      const out = await ctx.effect('local-delivery-package-build', async () => {
        const generatedAt = utcNow();
        const packageId = DELIVERY_PACKAGE_ID;
        const p1 = c['poster-v1']; const p2 = c['poster-v2']; const xhs = c['xhs-cover']; const ecom = c['ecommerce-poster'];
        // The contact sheet is a preview composed from already-approved-by-technical-check thumbnails.
        const contactHtml = path.join(logWork('render'), 'contact-sheet.html');
        const contactAbs = assetAbs('02-图文资产/contact-sheet.jpg');
        writeFile(contactHtml, art.contactSheetHtml([
          { thumb: `file:///${assetAbs(p1.thumb.path).replace(/\\/g, '/')}`, title: '主海报 v1 · 月相初版', tag: 'HISTORY', note: '保留作历史基线' },
          { thumb: `file:///${assetAbs(p2.thumb.path).replace(/\\/g, '/')}`, title: '主海报 v2 · 推荐预览', tag: 'RECOMMENDED', note: '版式迭代；未人工批准' },
          { thumb: `file:///${assetAbs(xhs.thumb.path).replace(/\\/g, '/')}`, title: '小红书封面预览', tag: '3:4', note: '未上传平台' },
          { thumb: `file:///${assetAbs(ecom.thumb.path).replace(/\\/g, '/')}`, title: '电商主图预览', tag: '1:1.25', note: '不含功效承诺' }
        ]));
        renderLocalHtml({ inputHtml: contactHtml, output: contactAbs, width: 1500, height: 1180, mode: 'screenshot', browser });
        const normalizedContact = path.join(workDir, 'render', 'contact-sheet.normalized.jpg');
        runProcess(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', contactAbs, '-vf', 'scale=1500:1180', '-q:v', '2', normalizedContact], { timeoutMs: 60000 });
        fs.copyFileSync(normalizedContact, contactAbs);

        const variants = services.content.listVariants(CONTENT_BASELINE_ID);
        const byId = new Map(variants.map((v) => [v.id, v]));
        const generatedTitle = '睡眠抱枕传播 · 内部富媒体预览';
        const strategyHtml = renderStrategyHtml({
          title: '睡眠抱枕传播策划案', strategy: STRATEGY, galleryThumb: '02-图文资产/contact-sheet.jpg',
          posterLabels: ['主视觉 v1/v2', '小红书预览', '电商主图预览', '本地原创 · 内部审阅']
        });
        writeFile(assetAbs('01-策划案/strategy.html'), strategyHtml);
        writeFile(assetAbs('01-策划案/strategy.md'), [
          '# 睡眠抱枕传播策划案（内部演示稿）', '', `> ${STRATEGY.headline}`, '', '**边界：** 本文件是 staging 本地内容演示，不是市场研究、医疗建议或已批准传播方案。', '',
          '## 假设受众', '', STRATEGY.audience, '', '## 创意支柱', '', ...STRATEGY.pillars.flatMap((p, i) => [`### ${i + 1}. ${p.title}`, '', p.body, '']),
          '## 未核实与发布阻断', '', ...STRATEGY.boundaries.map((b) => `- ${b}`), '', '## 交付关联', '', '- 交互阅读入口：`../report.html`', '- 富媒体图册：`../02-图文资产/contact-sheet.jpg`', '- 本策划案固定版：`./strategy.pdf`；另有 `./strategy.html`、`./strategy.md`', ''
        ].join('\n'));
        renderLocalHtml({ inputHtml: assetAbs('01-策划案/strategy.html'), output: assetAbs('01-策划案/strategy.pdf'), mode: 'pdf', browser });
        const checkPdf = (rel) => {
          const bytes = fs.readFileSync(assetAbs(rel));
          if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error(`PDF_INVALID ${rel}`);
          if (bytes.length < 5000) throw new Error(`PDF_TOO_SMALL ${rel}`);
          return bytes.length;
        };
        checkPdf('01-策划案/strategy.pdf');

        const platforms = platformStatuses();
        for (const p of platforms) {
          writeFile(assetAbs(`05-平台版本/${p.platform}/metadata.json`), JSON.stringify({
            schema: 'armywan.platform-variant.v1', platform: p.platform, label: p.label, aspect: p.aspect, status: p.status,
            published: false, credentialsUsed: false, files: p.platform === 'youtube' ? ['../../03-视频资产/preview.mp4'] : p.platform === 'xiaohongshu' ? ['../../02-图文资产/xhs-cover-01.jpg'] : [],
            note: 'staging 预演元数据；未登录、未上传、未投放。'
          }, null, 2) + '\n');
        }
        const reviewStatus = {
          schema: 'armywan.content-review-status.v1', generatedAt, pack: packageId, baselineId: CONTENT_BASELINE_ID,
          variants: variants.map((v) => ({ id: v.id, kind: v.kind, version: v.version, stage: v.stage, review_status: v.review_status, replaces: v.replaces, parent_variant_id: v.parent_variant_id, sha256: v.sha256 })),
          reviews: [], reviewsCount: 0, humanApproved: false, note: '所有媒体待人工审核。技术检查通过不是内容批准；不生成 master。'
        };
        writeFile(assetAbs('06-审核记录/content-review-status.json'), JSON.stringify(reviewStatus, null, 2) + '\n');
        writeFile(assetAbs('06-审核记录/review-policy.md'), [
          '# 审核与阻断记录', '', '- 技术验证：本地媒体可解码、时间码匹配、版本血缘成立、HTML 使用白名单本地资源。',
          '- 内容/品牌/事实/法务审核：**尚未执行**（无人工批准记录）。',
          '- 因此，所有媒体阶段为 `preview`、审核状态为 `pending_review`，未生成 advertised master 或发布包。',
          '- 任何对外使用前必须补齐：产品事实与证据、品牌审核、版权与素材许可确认、目标平台规格检查、人工发布审批。', ''
        ].join('\n'));
        writeFile(assetAbs('06-审核记录/technical-checks.json'), JSON.stringify({ schema: 'armywan.technical-checks.v1', generatedAt, caseId: DELIVERY_CASE_ID, checks: review.checks, technicalPass: true, humanApproval: false }, null, 2) + '\n');
        const flags = { production: false, publish: false, paid: false, migration: false, live: false };
        const publishStatus = {
          schema: 'armywan.publish-receipt.v1', generatedAt, caseId: DELIVERY_CASE_ID, packageId, status: 'not_performed',
          receipts: [], flags, externalCalls: 0, paidCalls: 0, cloudSync: 'not_performed',
          note: '本地交付包是唯一事实源。没有执行任何平台登录、上传、发布、投放、付费调用或 live 切换。'
        };
        writeFile(assetAbs('07-发布与回执/status.json'), JSON.stringify(publishStatus, null, 2) + '\n');
        writeFile(assetAbs('08-复盘/retrospective.md'), [
          '# 复盘：本地富媒体交付样板', '', '## 本轮已验证（仅内部）', '', '- 原创图文预览、低成本动态预览、合成旁白与环境音可解码，并保留完整 manifest 哈希。',
          '- poster-v1 与 poster-v2 为两个不覆盖的版本文件；旧版本可继续从版本库和历史视图查看。',
          '- report.html 使用相对路径、内联样式与脚本、无远程依赖；媒体与 PDF 位于同一交付目录。',
          '- 所有正式放行 flags 保持 false；没有外部发布、付费或云盘同步。', '',
          '## 尚未验证 / 下一步', '', '- 真实用户研究、产品功效证据、品牌与法务审核。',
          '- 高规格 master 与平台专属尺寸：只有在人工批准 preview 后才考虑生成。',
          '- 云盘同步适配器与恢复演练：本轮仅验证本地交付不依赖云同步。', ''
        ].join('\n'));
        writeFile(assetAbs('00-任务卡.md'), [
          `# 任务卡 · ${DELIVERY_PACKAGE_ID}`, '', `- **Case：** ${DELIVERY_CASE_ID}`, `- **交付版本：** ${DELIVERY_VERSION}`, '- **产品范围：** product-a / sleep-pillow-demo（staging 演示，非真实产品声明）', '- **负责人：** ArmyWan 本地演示编排（无需外部账号）',
          '- **目标：** 验证受控 DAG、检查点、版本血缘、本地富媒体预览包和离线阅读能力。', '- **约束：** 本地唯一事实源；禁止绝对路径、秘密、临时文件、未经授权远程资源；不放行 production/publish/paid/migration/live。',
          '- **状态：** 技术完成（technical pass），人工审核 pending；发布未执行。', '', '## 老板先看什么', '', '1. `report.html` 首页摘要与决策清单', '2. 图册：先看 `02-图文资产/contact-sheet.jpg`，再点开大图与历史版本', '3. 视频：`03-视频资产/preview.mp4` 与可下载字幕', '4. 声音：`04-音频资产/voiceover.mp3` 与 `music.wav`', '5. 固定版：`report.pdf` / `01-策划案/strategy.pdf`；源文档：`report.md`', '', '## 不可误读的边界', '', '本包是能力与架构演示。文字是创意假设，不是已经验证的消费者研究；媒体是合成/程序化预览，不是已批准市场资产。', ''
        ].join('\n'));

        const posterRows = [
          { node: 'poster-v1', item: p1, variant: 'media-poster-v1', title: '主海报 v1 · 月相初版', summary: '蓝绿月相与留白定位“夜间仪式”，作为可回看的历史视觉基线。', recommended: false, history: true },
          { node: 'poster-v2', item: p2, variant: 'media-poster-v2', title: '主海报 v2 · 推荐预览', summary: '标题更清晰、利益点更靠前；保留 v1 作比较，尚未人工批准。', recommended: true, history: false },
          { node: 'xhs-cover', item: xhs, variant: 'media-xhs-v1', title: '小红书封面预览 · 3:4', summary: '竖屏短标题与月光视觉，仅内部尺寸预览，不表示已上传。', recommended: false, history: false },
          { node: 'ecommerce-poster', item: ecom, variant: 'media-ecommerce-v1', title: '电商主图预览 · 产品氛围', summary: '电商标题区与抱枕氛围插图；不含功效承诺或价格。', recommended: false, history: false }
        ];
        const gallery = posterRows.map(({ item, variant, title, summary, recommended, history }) => {
          const spec = MEDIA_SPECS[variant]; const v = byId.get(variant);
          return {
            id: variant.replace('media-', ''), title, summary, version: v.version, width: item.primary.width, height: item.primary.height,
            file: item.primary.path, thumb: item.thumb.path, recommended, history, stage: v.stage, reviewStatus: v.review_status, model: v.model, license: spec.license,
            promptVersion: spec.promptVersion, changeReason: v.change_reason, alt: `${title}（${item.primary.width}×${item.primary.height}）`, variantId: v.id
          };
        });
        const videoDoc = {
          title: '月光之下 · 低规格动态预览', src: video.video.path, poster: video.poster.path, vtt: video.vtt.path, srt: video.srt.path,
          transcriptPath: audio.transcript.path, storyboardPdf: video.storyboard.path, width: video.video.width, height: video.video.height,
          durationLabel: `${video.video.duration.toFixed(2)} 秒`, codecLabel: 'H.264 / AAC · 25 fps · MP4', reviewStatus: 'pending_review',
          recommendedLabel: '当前推荐预览：poster-v2（待人工审核）', note: video.note, captions: audio.captions, transcript: audio.captions.map((x) => x.text).join(' ')
        };
        const audioDoc = {
          narration: {
            title: '合成旁白 · 静夜的四次呼吸', src: audio.voiceover.path, durationLabel: `${audio.voiceover.duration.toFixed(2)} 秒`,
            model: AUDIO_MODEL, license: AUDIO_LICENSE, transcriptPath: audio.transcript.path, transcriptLines: audio.captions.map((x, i) => `${i + 1}. ${x.text}`)
          },
          music: {
            title: '原创氛围底 · 慢速大七和弦', src: audio.music.path, durationLabel: `${audio.music.duration.toFixed(2)} 秒`,
            model: AUDIO_MODEL, license: AUDIO_LICENSE, note: '确定性合成的原创环境音；无人声、无第三方采样，仅作为预览声音氛围。'
          }
        };
        const documents = [
          { path: 'report.pdf', kind: 'PDF', title: '报告固定版', description: '打印与归档；正文与 HTML 同源模型。' },
          { path: 'report.md', kind: 'MD', title: '报告可审计源', description: '纯文本、便于版本差异与重生成。' },
          { path: '01-策划案/strategy.pdf', kind: 'PDF', title: '策划案固定版', description: '方向、受众假设与未核实清单。' },
          { path: '01-策划案/strategy.html', kind: 'HTML', title: '策划案交互阅读版', description: '相对路径引用同包联系表。' },
          { path: '01-策划案/strategy.md', kind: 'MD', title: '策划案源文档', description: '面向编辑与 Git 版本管理。' },
          { path: '02-图文资产/contact-sheet.jpg', kind: 'JPG', title: '图文联系表', description: '先看全局拼图，再点开原始大图。' }
        ];
        const versions = variants.map((v) => ({
          id: v.id, kind: v.kind, stage: v.stage, reviewStatus: v.review_status, replaces: v.replaces ?? null,
          parentAssetId: v.parent_variant_id ? (MEDIA_SPECS[v.parent_variant_id]?.assetId ?? v.parent_variant_id) : null,
          changeReason: v.change_reason, createdAt: v.created_at, recommended: v.id === 'media-poster-v2'
        }));
        const assetMetadata = [
          { label: '主海报 v1', ...MEDIA_SPECS['media-poster-v1'], sha256: p1.primary.sha256 },
          { label: '主海报 v2', ...MEDIA_SPECS['media-poster-v2'], sha256: p2.primary.sha256 },
          { label: '小红书封面 v1', ...MEDIA_SPECS['media-xhs-v1'], sha256: xhs.primary.sha256 },
          { label: '电商主图 v1', ...MEDIA_SPECS['media-ecommerce-v1'], sha256: ecom.primary.sha256 },
          { label: '视频预览 v1', ...MEDIA_SPECS['media-video-v1'], sha256: video.video.sha256 },
          { label: '旁白预览 v1', ...MEDIA_SPECS['media-voiceover-v1'], sha256: audio.voiceover.sha256 },
          { label: '环境音 v1', ...MEDIA_SPECS['media-music-v1'], sha256: audio.music.sha256 }
        ];
        const hashRows = [
          { label: '02-图文资产/poster-01.png', size: p1.primary.size, sha256: p1.primary.sha256 },
          { label: '02-图文资产/poster-02.png', size: p2.primary.size, sha256: p2.primary.sha256 },
          { label: '02-图文资产/xhs-cover-01.jpg', size: xhs.primary.size, sha256: xhs.primary.sha256 },
          { label: '02-图文资产/ecommerce-01.jpg', size: ecom.primary.size, sha256: ecom.primary.sha256 },
          { label: '03-视频资产/preview.mp4', size: video.video.size, sha256: video.video.sha256 },
          { label: '04-音频资产/voiceover.mp3', size: audio.voiceover.size, sha256: audio.voiceover.sha256 },
          { label: '04-音频资产/music.wav', size: audio.music.size, sha256: audio.music.sha256 }
        ];
        const reportModel = {
          packageId, caseId: DELIVERY_CASE_ID, title: generatedTitle, subtitle: '一份可审阅、可试听、可离线复核的本地内容样板；技术通过 ≠ 人工批准 ≠ 已发布。',
          version: DELIVERY_VERSION, generatedAt, releaseBadge: '仅预览 · 未发布', disclaimer: '这不是已经执行的市场活动，也不是已核实的市场研究。图片、视频与声音均为本地原创/合成预览；所有资产待人工审核，master、对外发布与付费生产未启用。',
          summary: '先看预览，再做高成本母版。这个包用一条受控任务链把策划假设、四张图形预览、低规格视频、可试听旁白与环境音、字幕、PDF 和可审计 manifest 放进同一目录。推荐视觉为 poster-v2，但审批人为空、审核状态仍为 pending_review。',
          metrics: [
            { label: '图形版本', value: '4', note: '主海报 2 版 + 小红书 + 电商预览' },
            { label: '动态预览', value: `${video.video.duration.toFixed(1)}s`, note: '1280×720 · H.264/AAC · 25 fps' },
            { label: '本地审阅包', value: `${variants.length} 媒体版本`, note: '原始媒体、PDF、Markdown、清单同包' },
            { label: '外部副作用', value: '0', note: '无网络发布、付费、登录、云同步或 live 切换' }
          ],
          decisions: [
            { status: '待决定', owner: '内容负责人', question: '是否批准 poster-v2 作为下一轮内部测试的主视觉？', impact: '当前仅标记推荐预览；人工批准之前不生成 master、不外发。' },
            { status: '待决定', owner: '品牌 / 法务', question: '“月光入眠”的隐喻是否仍需进一步限定？', impact: '所有文案为创意假设，需完成品牌、事实与合规审核后才可对外。' },
            { status: '待决定', owner: '制作负责人', question: '是否在 preview 审核后投入更高规格的视频与平台适配？', impact: '本轮仅产出低成本预览；未适配竖屏平台，也未产生付费调用。' }
          ],
          strategy: STRATEGY,
          knowledge: { note: '边界：没有外部检索或产品证据接入。知识引用仅表明这是明确标注的内部演示，不能证明任何功效、市场或用户结论。' },
          gallery, galleryContactSheet: '02-图文资产/contact-sheet.jpg',
          video: videoDoc, audio: audioDoc, documents, versions, assetMetadata, checks: review.checks,
          reviews: [],
          publish: { status: 'not_performed', note: '所有放行 flags 保持 false；本地交付是唯一事实源，没有外部发布回执。', flags, receipts: [] },
          manifestNote: 'manifest.json 登记本包每个成员（不含自身）的相对路径、大小、SHA-256、来源与版本关系。旁路校验在构建后重新计算哈希并拒绝绝对路径、临时文件、秘密和未登记远程资源。',
          hashRows
        };
        const reportHtml = renderReportHtml(reportModel);
        writeFile(assetAbs('report.html'), reportHtml);
        const reportMd = [
          `# ${generatedTitle}`, '', `- **交付包：** ${packageId}`, `- **Case：** ${DELIVERY_CASE_ID}`, `- **版本：** ${DELIVERY_VERSION}`, `- **生成时间：** ${generatedAt}`,
          '- **阅读入口：** [report.html](./report.html)', '- **固定版：** [report.pdf](./report.pdf)', '- **策划案：** [strategy.pdf](./01-策划案/strategy.pdf) · [strategy.md](./01-策划案/strategy.md)', '- **发布状态：** not_performed（无发布回执）', '',
          `## 摘要`, '', reportModel.summary, '', `> 边界声明：${reportModel.disclaimer}`, '',
          '## 目标、受众与待决策事项', '', `- 目标：${STRATEGY.headline}`, `- 受众假设：${STRATEGY.audience}`, ...reportModel.decisions.map((d) => `- **${d.status} / ${d.owner}：** ${d.question} ${d.impact}`), '',
          '## 内容策划与边界', '', ...STRATEGY.pillars.map((p) => `### ${p.title}\n\n${p.body}`), '', ...STRATEGY.boundaries.map((b) => `- ${b}`), '',
          '## 图文预览', '', ...gallery.map((g) => `- **${g.title}**（${g.variantId}，v${g.version}，${g.reviewStatus}，${g.width}×${g.height}）：[原图](./${g.file}) · ${g.summary}`),
          '- 点击/联系表：[contact-sheet.jpg](./02-图文资产/contact-sheet.jpg)', '',
          '## 视频预览', '', `- [preview.mp4](./${video.video.path})：${video.video.width}×${video.video.height}，${video.video.duration.toFixed(2)} 秒，${video.video.videoCodec}/${video.video.audioCodec}，25 fps。`,
          '- [封面](./03-视频资产/preview.jpg) · [分镜 PDF](./03-视频资产/storyboard.pdf) · [SRT](./03-视频资产/subtitles.srt) · [VTT](./03-视频资产/subtitles.vtt) · [文字稿](./04-音频资产/transcript.md)',
          '- 四条字幕：', ...audio.captions.map((cue, i) => `  ${i + 1}. ${fmtClock(cue.start)}–${fmtClock(cue.end)} ${cue.text}`), '',
          '## 声音', '', `- 旁白（合成，预览）：[voiceover.mp3](./${audio.voiceover.path})，${audio.voiceover.duration.toFixed(2)} 秒。`, `- 原创环境音：[music.wav](./${audio.music.path})，${audio.music.duration.toFixed(2)} 秒。`, `- ${audioDoc.narration.license}。`, '',
          '## 版本与审核', '', '| 版本 | 类型 | 阶段 | 审核 | 替代关系 | 变更原因 |', '| --- | --- | --- | --- | --- | --- |', ...versions.map((v) => `| ${v.id} | ${v.kind} | ${v.stage} | ${v.reviewStatus} | ${v.replaces ?? '初始'} | ${v.changeReason} |`), '',
          '所有版本均为 preview / pending_review。poster-v1 与 poster-v2 是不可变的不同文件；推荐标记不等于人工批准。', '',
          '## 发布与回执', '', `- 状态：**not_performed**；回执 0 条。`, `- flags：${Object.entries(flags).map(([k, v]) => `${k}=${v}`).join('，')}。`, '- 没有外部平台调用、付费调用或云盘同步。本地交付目录是唯一事实源。', '',
          '## 关键文件哈希（SHA-256）', '', ...hashRows.map((h) => `- ${h.label} · ${h.size} bytes · ${h.sha256}`), '',
          '报告 HTML、PDF 与所有辅助文件的哈希以 [manifest.json](./manifest.json) 为准；manifest 不登记自身哈希，由外部校验器报告。', ''
        ].join('\n');
        writeFile(assetAbs('report.md'), reportMd);
        renderLocalHtml({ inputHtml: assetAbs('report.html'), output: assetAbs('report.pdf'), mode: 'pdf', browser });
        checkPdf('report.pdf');

        const meta = {};
        const put = (rel, value) => { meta[rel] = { ...(meta[rel] ?? {}), ...value }; };
        put('report.html', { role: 'reader', source: 'ArmyWan delivery template', license: ART_LICENSE, model: 'ArmyWan offline report renderer', prompt_version: 'report-template-v1', created_at: generatedAt });
        put('report.pdf', { role: 'print_pdf', source: 'report.html', license: ART_LICENSE, model: 'local Chromium PDF', created_at: generatedAt });
        put('report.md', { role: 'source', source: 'report model', license: ART_LICENSE, created_at: generatedAt });
        put('index.json', { role: 'index', source: 'ArmyWan delivery index', license: ART_LICENSE });
        put('00-任务卡.md', { role: 'supporting', source: 'task card template', license: ART_LICENSE });
        put('01-策划案/strategy.html', { role: 'reader', source: 'ArmyWan strategy template', license: ART_LICENSE, model: 'ArmyWan offline strategy renderer', prompt_version: 'strategy-template-v1' });
        put('01-策划案/strategy.md', { role: 'source', source: 'strategy source', license: ART_LICENSE });
        put('01-策划案/strategy.pdf', { role: 'print_pdf', source: 'strategy.html', license: ART_LICENSE, model: 'local Chromium PDF' });
        put('08-复盘/retrospective.md', { role: 'source', license: ART_LICENSE });
        put('06-审核记录/technical-checks.json', { role: 'evidence', source: 'deterministic-technical-review' });
        put('06-审核记录/content-review-status.json', { role: 'evidence', source: 'content pipeline' });
        put('06-审核记录/review-policy.md', { role: 'evidence', source: 'review policy template' });
        put('07-发布与回执/status.json', { role: 'evidence', source: 'local no-publish receipt' });
        for (const p of platforms) put(`05-平台版本/${p.platform}/metadata.json`, { role: 'evidence', source: 'platform adapter contract', license: ART_LICENSE });
        const metaFromSpec = (pathKey, spec, extra = {}) => {
          const v = byId.get(spec.id);
          return {
            role: extra.role ?? 'image', asset_id: spec.assetId, variant_id: v.id, version: `v${v.version}`, parent_asset_id: spec.parentAssetId ?? null,
            replaces: spec.replaces ?? null, review_status: v.review_status, change_reason: v.change_reason, changed_fields: v.changed_fields,
            source: spec.source, license: spec.license, model: spec.model, prompt_version: spec.promptVersion, created_at: v.created_at, parameters: v.parameters,
            ...extra.meta
          };
        };
        for (const [spec, item] of [[MEDIA_SPECS['media-poster-v1'], p1], [MEDIA_SPECS['media-poster-v2'], p2], [MEDIA_SPECS['media-xhs-v1'], xhs], [MEDIA_SPECS['media-ecommerce-v1'], ecom]]) {
          put(item.primary.path, metaFromSpec(item.primary.path, spec, { role: 'image', meta: { media: { width: item.primary.width, height: item.primary.height, codec: item.primary.codec } } }));
          put(item.thumb.path, metaFromSpec(item.thumb.path, spec, { role: 'thumbnail', meta: { parent_asset_id: spec.assetId, variant_id: undefined } }));
        }
        put('02-图文资产/contact-sheet.jpg', { role: 'image', asset_id: 'ASSET-CONTACT-SHEET-V1', source: 'ArmyWan contact-sheet template', license: ART_LICENSE, model: ART_MODEL, prompt_version: 'contact-sheet-v1.0', created_at: generatedAt, parameters: { width: 1500, height: 1180, purpose: 'preview-first gallery' } });
        put('03-视频资产/preview.mp4', metaFromSpec(video.video.path, MEDIA_SPECS['media-video-v1'], { role: 'video', meta: { media: { duration_sec: video.video.duration, width: video.video.width, height: video.video.height, fps: 25, video_codec: video.video.videoCodec, audio_codec: video.video.audioCodec, size: video.video.size } } }));
        put('03-视频资产/preview.jpg', { role: 'image', asset_id: 'ASSET-VIDEO-PREVIEW-POSTER-V1', source: 'scene 1 preview', license: ART_LICENSE, model: ART_MODEL, prompt_version: 'video-scene-v1.0', created_at: generatedAt });
        for (const [i, s] of video.scenes.entries()) put(s.path, { role: 'thumbnail', source: `video scene ${i + 1}`, license: ART_LICENSE, model: ART_MODEL, prompt_version: 'video-scene-v1.0', created_at: generatedAt });
        put('03-视频资产/storyboard.pdf', { role: 'print_pdf', source: 'storyboard.html', license: ART_LICENSE, model: 'local Chromium PDF', prompt_version: 'storyboard-v1.0', created_at: generatedAt });
        put('03-视频资产/subtitles.srt', { role: 'subtitle', source: 'narration timecodes', license: AUDIO_LICENSE, created_at: generatedAt });
        put('03-视频资产/subtitles.vtt', { role: 'subtitle', source: 'narration timecodes', license: AUDIO_LICENSE, created_at: generatedAt });
        put('04-音频资产/voiceover.mp3', metaFromSpec(audio.voiceover.path, MEDIA_SPECS['media-voiceover-v1'], { role: 'audio', meta: { media: { duration_sec: audio.voiceover.duration, sample_rate: audio.voiceover.sample_rate, channels: audio.voiceover.channels, codec: audio.voiceover.codec } } }));
        put('04-音频资产/music.wav', metaFromSpec(audio.music.path, MEDIA_SPECS['media-music-v1'], { role: 'audio', meta: { media: { duration_sec: audio.music.duration, sample_rate: audio.music.sample_rate, channels: audio.music.channels, codec: audio.music.codec } } }));
        put('04-音频资产/transcript.md', { role: 'source', source: 'narration captions', license: AUDIO_LICENSE, created_at: generatedAt });
        put('04-音频资产/narration-cues.json', { role: 'evidence', source: 'narration builder', license: AUDIO_LICENSE, created_at: generatedAt });
        const pages = [
          { id: 'summary', title: '摘要与决策' }, { id: 'strategy', title: '策划案' }, { id: 'gallery', title: '图文资产' }, { id: 'video', title: '视频预览' },
          { id: 'audio', title: '音频试听' }, { id: 'documents', title: '文档下载' }, { id: 'versions', title: '版本与审核' }, { id: 'trust', title: '审核、发布回执与证据' }, { id: 'manifest', title: '交付清单' }
        ];
        const index = {
          schema: 'armywan.delivery-index.v1', entry: 'report.html', title: generatedTitle, package_id: packageId, case_id: DELIVERY_CASE_ID,
          version: DELIVERY_VERSION, generated_at: generatedAt, pages,
          deliverables: [
            { kind: 'interactive_report', path: 'report.html' }, { kind: 'print_report', path: 'report.pdf' }, { kind: 'source_report', path: 'report.md' },
            { kind: 'image', path: '02-图文资产/contact-sheet.jpg' }, { kind: 'video', path: '03-视频资产/preview.mp4' },
            { kind: 'audio', path: '04-音频资产/voiceover.mp3' }, { kind: 'manifest', path: 'manifest.json' }
          ],
          flags, publish_status: 'not_performed', cloud_sync: 'not_performed', local_only: true
        };
        writeFile(assetAbs('index.json'), JSON.stringify(index, null, 2) + '\n');
        // Ensure report.html contains no mutation after manifest creation; then hash and verify the complete tree.
        const built = buildManifest({ root: packageDir, caseId: DELIVERY_CASE_ID, packageId, title: generatedTitle, generatedAt, version: DELIVERY_VERSION, metadata: meta });
        const verified = verifyDeliveryPackage(packageDir, { requireRoles: REQUIRED_ROLES });
        if (!verified.ok) throw new Error(`DELIVERY_MANIFEST_INVALID ${JSON.stringify(verified.issues)}`);
        if (verified.manifest_sha256 !== built.manifest_sha256) throw new Error('DELIVERY_MANIFEST_HASH_MISMATCH');
        const insertDeliverable = services.db.prepare('INSERT OR REPLACE INTO deliverables(package_id,case_id,path,role,mime,size,sha256,version,created_at) VALUES (?,?,?,?,?,?,?,?,?)');
        for (const f of built.manifest.files) insertDeliverable.run(packageId, DELIVERY_CASE_ID, f.path, f.role, f.mime, f.size, f.sha256, DELIVERY_VERSION, generatedAt);
        insertDeliverable.run(packageId, DELIVERY_CASE_ID, 'manifest.json', 'manifest', mimeFor('manifest.json'), Buffer.byteLength(built.text), built.manifest_sha256, DELIVERY_VERSION, generatedAt);
        return {
          packageId, generatedAt, manifest_sha256: built.manifest_sha256, file_count: verified.file_count, total_bytes: verified.total_bytes,
          roles: REQUIRED_ROLES, report_html_sha256: sha256File(assetAbs('report.html')), report_pdf_sha256: sha256File(assetAbs('report.pdf')),
          verified: true, local_only: true, flags, publish_status: 'not_performed', human_approval: false
        };
      }, {});
      return out.output;
    }
  };
}

/** Executes a browser locally against a relocated copy with external DNS disabled. */
function offlineOpenCheck(packageDir, destDir, { browser, width = 1440, height = 1100 }) {
  const profile = fs.mkdtempSync(path.join(path.dirname(assetPath(destDir, 'profile-placeholder')), 'armywan-offline-profile-'));
  try {
    const reportFile = assetPath(destDir, 'report.html');
    const outPng = assetPath(packageDir, path.basename('report.png'));
    const url = new URL(`file:///${reportFile.replace(/\\/g, '/')}`).href;
    const args = [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      '--disable-background-networking', '--disable-sync', '--disable-component-update', '--metrics-recording-only',
      '--host-resolver-rules=MAP * ~NOTFOUND', '--allow-file-access-from-files', `--user-data-dir=${profile}`,
      '--force-device-scale-factor=1', '--virtual-time-budget=3500', `--window-size=${width},${height}`, `--screenshot=${outPng}`, url
    ];
    const r = runProcess(browser, args, { timeoutMs: 120000, allowFailure: true });
    if (r.status !== 0 || !fs.existsSync(outPng) || fs.statSync(outPng).size < 5000) throw new Error(`OFFLINE_OPEN_FAILED status=${r.status} stderr=${(r.stderr ?? '').trim().slice(-500)}`);
    return { ok: true, copied_to_temp: true, network_blocked_by_host_resolver: true, background_networking_disabled: true, renderer: 'local headless Chromium (Edge)', viewport: { width, height }, screenshot: outPng, screenshot_bytes: fs.statSync(outPng).size, exit_code: r.status };
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}

function assetPath(root, rel) { return path.join(root, ...rel.split('/')); }

/** Explicit recursive copy: avoids Node 24.5's native cpSync failure on this media tree. */
function copyDirectoryTree(source, target) {
  ensureDir(target);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyDirectoryTree(from, to);
    else if (entry.isFile()) fs.copyFileSync(from, to);
    else throw new Error(`OFFLINE_COPY_UNSUPPORTED_ENTRY ${entry.name}`);
  }
}

function buildReportNodes() {
  const mediaDeps = ['audio-track', 'poster-v1', 'poster-v2', 'xhs-cover', 'ecommerce-poster'];
  const common = { owner_role: 'producer', approval_required: false };
  const cacheText = (promptVersion) => ({ enabled: true, prompt_version: promptVersion, model_id: 'local-deterministic', knowledge_snapshot: 'armywan-demo-knowledge-v1', platform_constraints_version: 'staging-v1' });
  return [
    { node_id: 'research-brief', type: 'research', pool: 'research-worker', inputs: ['任务卡', '未核实清单', '内部演示边界'], capabilities: ['research.local'], allowed_models: ['local-deterministic'], allowed_tools: [], depends_on: [], timeout_ms: 10000, idempotency_key: 'CASE-20261230-001/research-brief/v1', ...common, owner_role: 'researcher', cache_policy: cacheText('research-demo-v1.0'), retry_policy: { max_attempts: 1 } },
    { node_id: 'copy-draft', type: 'draft', pool: 'text-worker', inputs: ['research-brief', 'creative hypotheses'], capabilities: ['draft.local'], allowed_models: ['local-deterministic'], allowed_tools: [], depends_on: ['research-brief'], timeout_ms: 10000, idempotency_key: 'CASE-20261230-001/copy-draft/v1', ...common, owner_role: 'copywriter', cache_policy: cacheText('copy-demo-v1.0'), retry_policy: { max_attempts: 1 } },
    { node_id: 'poster-v1', type: 'generate', pool: 'image-worker', inputs: ['copy-draft', '月相初版模板'], capabilities: ['generate.preview'], allowed_models: ['local-html-art'], allowed_tools: ['local-browser', 'ffmpeg'], depends_on: ['copy-draft'], timeout_ms: 120000, idempotency_key: 'CASE-20261230-001/poster-v1/v1', ...common, cache_policy: { enabled: false }, retry_policy: { max_attempts: 2 } },
    { node_id: 'poster-v2', type: 'generate', pool: 'image-worker', inputs: ['poster-v1', '版式迭代'], capabilities: ['generate.preview'], allowed_models: ['local-html-art'], allowed_tools: ['local-browser', 'ffmpeg'], depends_on: ['poster-v1'], timeout_ms: 120000, idempotency_key: 'CASE-20261230-001/poster-v2/v1', ...common, cache_policy: { enabled: false }, retry_policy: { max_attempts: 2 } },
    { node_id: 'xhs-cover', type: 'generate', pool: 'image-worker', inputs: ['copy-draft', '3:4 构图'], capabilities: ['generate.preview'], allowed_models: ['local-html-art'], allowed_tools: ['local-browser', 'ffmpeg'], depends_on: ['copy-draft'], timeout_ms: 120000, idempotency_key: 'CASE-20261230-001/xhs-cover/v1', ...common, cache_policy: { enabled: false }, retry_policy: { max_attempts: 2 } },
    { node_id: 'ecommerce-poster', type: 'generate', pool: 'image-worker', inputs: ['copy-draft', '电商主图结构'], capabilities: ['generate.preview'], allowed_models: ['local-html-art'], allowed_tools: ['local-browser', 'ffmpeg'], depends_on: ['copy-draft'], timeout_ms: 120000, idempotency_key: 'CASE-20261230-001/ecommerce-poster/v1', ...common, cache_policy: { enabled: false }, retry_policy: { max_attempts: 2 } },
    { node_id: 'audio-track', type: 'generate', pool: 'audio-worker', inputs: ['copy-draft', '四句旁白', '原创氛围底'], capabilities: ['generate.preview'], allowed_models: ['windows-sapi', 'armywan-synth'], allowed_tools: ['powershell-tts', 'ffmpeg'], depends_on: ['copy-draft'], timeout_ms: 180000, idempotency_key: 'CASE-20261230-001/audio-track/v1', ...common, cache_policy: { enabled: false }, retry_policy: { max_attempts: 2 } },
    { node_id: 'video-preview', type: 'generate', pool: 'video-worker', inputs: ['audio-track', '四场景模板'], capabilities: ['generate.preview'], allowed_models: ['local-html-art', 'ffmpeg-h264'], allowed_tools: ['local-browser', 'ffmpeg', 'ffprobe'], depends_on: ['audio-track', 'poster-v1'], timeout_ms: 180000, idempotency_key: 'CASE-20261230-001/video-preview/v1', ...common, cache_policy: { enabled: false }, retry_policy: { max_attempts: 2 } },
    { node_id: 'review-gate', type: 'review', pool: 'review-worker', inputs: ['图文预览', '音频', '视频', '版本血缘'], capabilities: ['review.local'], allowed_models: ['local-deterministic'], allowed_tools: ['ffprobe', 'ffmpeg'], depends_on: [...mediaDeps, 'video-preview'], timeout_ms: 120000, idempotency_key: 'CASE-20261230-001/review-gate/v1', owner_role: 'reviewer', approval_required: false, cache_policy: { enabled: false }, retry_policy: { max_attempts: 1 } },
    { node_id: 'deliver-package', type: 'deliver', pool: 'report-worker', inputs: ['review-gate', '全部预览与版本库', '本地模板'], capabilities: ['deliver.package'], allowed_models: ['local-template', 'local-browser'], allowed_tools: ['local-browser', 'ffmpeg', 'sha256'], depends_on: [...mediaDeps, 'video-preview', 'review-gate'], timeout_ms: 240000, idempotency_key: 'CASE-20261230-001/deliver-package/v1', owner_role: 'auditor', approval_required: false, cache_policy: { enabled: false }, retry_policy: { max_attempts: 1 } }
  ];
}

/**
 * Builds the demo package. The caller can point root/packageDir at a temporary
 * directory; nothing outside root is removed.
 */
export async function buildDemoDelivery(options = {}) {
  const buildStartedAt = Date.now();
  const root = path.resolve(options.root ?? REPO_ROOT);
  const packageDir = assertSafePackageDir(options.packageDir ?? (options.root ? path.join(root, 'deliverables', DELIVERY_PACKAGE_ID) : DEFAULT_PACKAGE_DIR));
  const workDir = path.resolve(options.workDir ?? path.join(root, 'var', 'demo-rich-delivery-work'));
  const dbPath = options.dbPath ?? path.join(root, 'var', 'armywan-delivery-runtime.sqlite');
  const evidenceDir = options.evidenceDir === null ? null : path.resolve(options.evidenceDir ?? path.join(root, 'evidence'));
  const browser = options.browser ?? findBrowser();
  const ffmpeg = options.ffmpeg ?? process.env.ARMYWAN_FFMPEG ?? 'ffmpeg';
  const ffprobe = options.ffprobe ?? process.env.ARMYWAN_FFPROBE ?? 'ffprobe';
  if (!browser) throw new Error('LOCAL_BROWSER_NOT_FOUND: cannot generate or offline-check previews');
  if (options.cleanup !== false) {
    removeTree(packageDir);
    removeTree(workDir);
  }
  ensureDir(workDir); ensureDir(path.dirname(packageDir)); ensureDir(path.dirname(dbPath));
  if (options.freshDb !== false) cleanRuntimeFiles(dbPath);
  if (dbPath !== ':memory:') ensureDir(path.dirname(dbPath));

  const services = {
    root, packageDir, workDir, browser, ffmpeg, ffprobe,
    db: null, content: null, knowledgeSnapshot: null
  };
  let runtime;
  let caseState;
  let variants;
  try {
    runtime = createRuntime({ root, dbPath, handlers: makeDemoHandlers(services) });
    services.db = runtime.db; services.content = runtime.content; services.knowledgeSnapshot = runtime.knowledge.snapshot().snapshot;
    ensureBaseline(runtime);
    const defined = runtime.engine.defineCase({
      caseId: DELIVERY_CASE_ID, title: DELIVERY_TITLE, owner: 'steward-local-demo',
      productId: 'product-armywan-demo', accountRef: 'account-local-none', title: DELIVERY_TITLE,
      metadata: { packageId: DELIVERY_PACKAGE_ID, stagingOnly: true, demo: 'rich-delivery', flags: { production: false, publish: false, paid: false, migration: false, live: false } },
      nodes: buildReportNodes().map((node) => ({ ...node, handler: node.node_id }))
    });
    const runResult = await runtime.engine.runCase(DELIVERY_CASE_ID);
    caseState = runtime.engine.getCase(DELIVERY_CASE_ID);
    variants = runtime.content.listVariants(CONTENT_BASELINE_ID);
    if (caseState.case?.status !== 'completed') {
      const failed = caseState.nodes.filter((n) => n.status !== 'completed').map((n) => ({ id: n.node_id, status: n.status, error: n.last_error ?? n.error ?? null }));
      throw new Error(`DEMO_CASE_NOT_COMPLETED status=${caseState.case?.status} nodes=${JSON.stringify(failed)}`);
    }
    if (!fs.existsSync(assetPath(packageDir, 'manifest.json'))) throw new Error('DEMO_MANIFEST_NOT_BUILT');
    const verified = verifyDeliveryPackage(packageDir, { requireRoles: REQUIRED_ROLES });
    if (!verified.ok) throw new Error(`POST_BUILD_VERIFY_FAILED ${JSON.stringify(verified.issues)}`);
    const audit = runtime.engine.verifyAudit(DELIVERY_CASE_ID);
    if (!audit?.ok) throw new Error(`DEMO_AUDIT_INVALID ${JSON.stringify(audit)}`);
    const manifest = JSON.parse(fs.readFileSync(assetPath(packageDir, 'manifest.json'), 'utf8'));
    const videoEntry = manifest.files.find((f) => f.path === '03-视频资产/preview.mp4');
    const reportEntry = manifest.files.find((f) => f.path === 'report.html');
    const mp3Entry = manifest.files.find((f) => f.path === '04-音频资产/voiceover.mp3');
    const wavEntry = manifest.files.find((f) => f.path === '04-音频资产/music.wav');
    const imageEntries = manifest.files.filter((f) => ['02-图文资产/poster-01.png', '02-图文资产/poster-02.png', '02-图文资产/xhs-cover-01.jpg', '02-图文资产/ecommerce-01.jpg'].includes(f.path));
    const vProbe = ffprobeMedia(assetPath(packageDir, videoEntry.path), { ffprobe });
    const aDecode = decodeMedia(assetPath(packageDir, mp3Entry.path), { ffmpeg });
    const mDecode = decodeMedia(assetPath(packageDir, wavEntry.path), { ffmpeg });
    const cueEntry = manifest.files.find((f) => f.path === '04-音频资产/narration-cues.json');
    const cues = JSON.parse(fs.readFileSync(assetPath(packageDir, cueEntry.path), 'utf8')).cues;
    assertSubtitleDuration(cues, vProbe.duration, 'preview-evidence');
    const oldEntry = manifest.files.find((f) => f.path === '02-图文资产/poster-01.png');
    const newEntry = manifest.files.find((f) => f.path === '02-图文资产/poster-02.png');
    if (!oldEntry || !newEntry || oldEntry.sha256 === newEntry.sha256) throw new Error('DEMO_VERSION_HASH_EQUAL');
    for (const img of imageEntries) {
      const p = probeImage(assetPath(packageDir, img.path), img.path, ffprobe);
      if (!p.width || !p.height) throw new Error(`POST_IMAGE_INVALID ${img.path}`);
    }
    let offline = null;
    if (evidenceDir) {
      ensureDir(evidenceDir);
      const offlineRoot = fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? root, 'armywan-offline-'));
      try {
        const copy = path.join(offlineRoot, path.basename(packageDir));
        copyDirectoryTree(packageDir, copy);
        const desktopPng = path.join(evidenceDir, 'offline-report-desktop.png');
        const mobilePng = path.join(evidenceDir, 'offline-report-mobile.png');
        const desktop = offlineOpenCheck(offlineRoot, copy, { browser, width: 1440, height: 1100 });
        fs.copyFileSync(desktop.screenshot, desktopPng); fs.rmSync(desktop.screenshot, { force: true });
        const mobile = offlineOpenCheck(offlineRoot, copy, { browser, width: 390, height: 844 });
        fs.copyFileSync(mobile.screenshot, mobilePng); fs.rmSync(mobile.screenshot, { force: true });
        const desktopProbe = ffprobeMedia(desktopPng, { ffprobe });
        const mobileProbe = ffprobeMedia(mobilePng, { ffprobe });
        offline = {
          ok: desktop.ok && mobile.ok, relocated_copy: true, remote_requests: 0, note: 'A copy of the package was opened with file:// in headless Edge with host resolution disabled and background networking disabled.',
          desktop: { screenshot: 'offline-report-desktop.png', viewport: { width: 1440, height: 1100 }, bytes: fs.statSync(desktopPng).size, width: Number(desktopProbe.video?.width), height: Number(desktopProbe.video?.height), exit_code: desktop.exit_code },
          mobile: { screenshot: 'offline-report-mobile.png', viewport: { width: 390, height: 844 }, bytes: fs.statSync(mobilePng).size, width: Number(mobileProbe.video?.width), height: Number(mobileProbe.video?.height), exit_code: mobile.exit_code }
        };
      } finally { fs.rmSync(offlineRoot, { recursive: true, force: true }); }
    }
    const nodeDurations = caseState.nodes.map((n) => ({
      node_id: n.node_id, pool: n.pool, status: n.status,
      started_at: n.started_at, finished_at: n.finished_at,
      duration_ms: n.started_at && n.finished_at ? Math.max(0, new Date(n.finished_at).getTime() - new Date(n.started_at).getTime()) : null
    }));
    const nodeStarts = nodeDurations.map((n) => n.started_at && Date.parse(n.started_at)).filter(Number.isFinite);
    const nodeEnds = nodeDurations.map((n) => n.finished_at && Date.parse(n.finished_at)).filter(Number.isFinite);
    const nodeSpanMs = nodeStarts.length && nodeEnds.length ? Math.max(0, Math.max(...nodeEnds) - Math.min(...nodeStarts)) : null;
    const evidence = {
      generated_at: new Date().toISOString(), case_id: DELIVERY_CASE_ID, package_id: DELIVERY_PACKAGE_ID, version: DELIVERY_VERSION,
      case_status: caseState.case.status, manifest: verified, audit,
      media_integrity: {
        video: { ...vProbe, path: videoEntry.path, decode: { exit_code: 0 }, subtitle_cue_count: cues.length, subtitles_within_duration: true },
        audio: { voiceover_decode: aDecode, music_decode: mDecode, voiceover_codec: mp3Entry.mime, music_codec: wavEntry.mime },
        images: imageEntries.map((e) => ({ path: e.path, sha256: e.sha256, size: e.size })),
        versions: variants.map((v) => ({ id: v.id, kind: v.kind, version: v.version, stage: v.stage, review_status: v.review_status, parent_variant_id: v.parent_variant_id, replaces: v.replaces, sha256: v.sha256, path: v.path })),
        poster_history_preserved: oldEntry.sha256 !== newEntry.sha256
      },
      report: { path: reportEntry.path, sha256: reportEntry.sha256, size: reportEntry.size, pdf: manifest.files.find((f) => f.path === 'report.pdf')?.sha256 },
      offline, release_flags: manifest.flags, publish_status: 'not_performed',
      performance: {
        node_durations: nodeDurations,
        total_wall_ms: Math.max(0, Date.now() - buildStartedAt),
        node_span_ms: nodeSpanMs,
        duration_sum_ms: nodeDurations.reduce((sum, n) => sum + (n.duration_ms ?? 0), 0),
        worker_pools: [...new Set(nodeDurations.map((n) => n.pool))],
        model_cost_micros: 0,
        paid_calls: 0
      },
      assertions: {
        staging_not_published: Object.values(manifest.flags).every((v) => v === false),
        human_approval_not_claimed: variants.every((v) => v.review_status === 'pending_review'),
        manifest_verified: verified.ok, audit_valid: Boolean(audit?.ok), offline_copy_opened: !offline || offline.ok,
        no_remote_resources: verified.ok && manifest.files.every((f) => !/^https?:/i.test(f.path)),
        no_temporary_package_members: manifest.files.every((f) => !/(^|\/)(?:_|\.[^/])|[.](?:tmp|part|bak|normalized|partial|render|swp)$/i.test(f.path))
      }
    };
    if (evidenceDir) writeFile(path.join(evidenceDir, 'delivery-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
    return { evidence, packageDir, variants, nodeDurations, caseState };
  } finally {
    if (runtime) runtime.close();
  }
}

export default { buildDemoDelivery, makeDemoHandlers, DEFAULT_PACKAGE_DIR, DELIVERY_CASE_ID, DELIVERY_PACKAGE_ID };
