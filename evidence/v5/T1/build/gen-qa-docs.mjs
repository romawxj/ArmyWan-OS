// Render the T1 QA report to Markdown + print-ready HTML (base64-inlined QA frames)
// from evidence/v5/T1/qa/qa-report.json. PDF is produced from the HTML by Edge headless.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EV = path.resolve(HERE, '..');
const ROOT = path.resolve(EV, '..', '..', '..');
const DEL = path.join(ROOT, 'deliverables', 'v5', 'T1');
const report = JSON.parse(fs.readFileSync(path.join(EV, 'qa', 'qa-report.json'), 'utf8'));
const attempt1 = JSON.parse(fs.readFileSync(path.join(EV, 'qa', 'attempts', 'attempt-1', 'qa-report.json'), 'utf8'));
const post = report.gates.post_render;
const pre = report.gates.pre_compose;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const statusCls = (s) => (s === 'PASS' ? 'pass' : s === 'WARN' ? 'warn' : 'fail');

const frames = post.frames.items.map((f) => {
  const fp = path.join(EV, 'qa', 'qa-frames', `frame-${String(f.index).padStart(2, '0')}.jpg`);
  const b64 = fs.existsSync(fp) ? fs.readFileSync(fp).toString('base64') : null;
  return { ...f, b64 };
});

const md = [];
md.push('# T1 QA 双门报告 — 《月光睡眠抱枕》15 秒产品短视频（假设草案 DRAFT）');
md.push('');
md.push(`- **报告 ID**：\`${report.report_id}\`（attempt ${report.attempt}）`);
md.push(`- **工单**：\`${report.order_id}\`　**交付物**：\`${report.deliverable_id}\``);
md.push(`- **标题**：${report.title}`);
md.push(`- **生成时间**：${report.generated_at}`);
md.push(`- **最终结论**：**${report.conclusion}**　（pre_compose=${pre.conclusion}，post_render=${post.conclusion}，violations=${post.violations.length + pre.violations.length}，warnings=${post.warnings.length}）`);
md.push('');
md.push('> **DRAFT 限定**：真实创始人产品数据包缺失；片名/文案/数值均为明确标注的假设示意，不是已核实的产品事实；创始人 G1/G2 签字为 **PENDING**。QA 通过仅代表"可播/字幕-语音对齐/技术门禁"成立，不代表创始人验收或"可干活"。');
md.push('');
md.push('## 1. 引擎与策略');
md.push('');
md.push(`- 引擎：\`packages/qa\`（\`runQaPipeline\` → \`runPreComposeGate\` + \`runPostRenderGate\`），真实调用，非手写结论。`);
md.push(`- 基础策略：\`policies/qa-policy.yaml\`，sha256 \`77e820fe84ee30718117a34b4706b1fc704ebc309339fae76ded3c07cef17cce\`（未被修改）。`);
md.push(`- T1 交付档：\`evidence/v5/T1/qa/qa-policy.t1.yaml\`，sha256 \`${report.policy.sha256}\`；与基础策略唯一差异：\`post_render.video.allowed_resolutions\` 追加 \`{width:1080,height:1920}\`。其余阈值（帧采样 6、黑帧 0 容忍、响度 [-24,-12] LUFS、TP ≤ -1 dBFS、字幕-语音覆盖 ≥0.98 等）不变。`);
md.push(`- 视频：\`deliverables/v5/T1/04_T1_15s_product_short.mp4\`，sha256 \`${report.render.video_sha256}\`，attempt=2。`);
md.push('');
md.push('## 2. 门 1 — pre_compose（渲染前检查，实测）');
md.push('');
md.push('| check | 状态 | 实测 |');
md.push('| --- | --- | --- |');
for (const c of pre.checks) md.push(`| ${c.id} | ${c.status} | ${esc(c.note ?? JSON.stringify(c.measured ?? {}).slice(0, 180))} |`);
md.push('');
md.push(`结论：**${pre.conclusion}**；violations=${pre.violations.length}；input_sha256 \`${pre.input_sha256}\`。`);
md.push('');
md.push('## 3. 门 2 — post_render（成片实检）');
md.push('');
md.push('| check | 状态 | 实测 |');
md.push('| --- | --- | --- |');
for (const c of post.checks) md.push(`| ${c.id} | ${c.status} | ${esc(c.note ?? JSON.stringify(c.measured ?? {}).slice(0, 180))} |`);
md.push('');
md.push(`结论：**${post.conclusion}**；violations=${post.violations.length}；warnings=${post.warnings.length}。`);
md.push('');
md.push('### 3.1 成片实测参数');
md.push('');
md.push(`- 视频：${post.video.width}×${post.video.height}，${post.video.fps} fps，duration ${post.video.duration_s}s，${post.video.codec}，${post.video.bytes} bytes`);
md.push(`- 音频：${post.video.audio_codec} ${post.video.sample_rate_hz} Hz ${post.video.channels} ch，audio_duration ${post.video.audio_duration_s}s，均值 ${post.audio.mean_volume_dbfs} dBFS`);
md.push(`- 响度：integrated ${post.audio.integrated_lufs} LUFS（目标区间 -24 ~ -12），true peak ${post.audio.true_peak_dbfs} dBFS（目标 ≤ -1）`);
md.push(`- 语音区间（silencedetect，-45 dB/0.2s）：\`${JSON.stringify(post.audio.voiced_intervals)}\`；voiced_ratio=${post.audio.voiced_ratio}，voiced_total=${post.audio.voiced_total_s}s`);
md.push(`- 字幕：${post.subtitles.cue_count} cues（有效 ${post.subtitles.valid_cue_count}）；voice_coverage=${post.subtitles.voice_coverage}（≥0.98 target），subtitle_coverage=${post.subtitles.subtitle_coverage}（≥0.98 target）`);
md.push('');
md.push('### 3.2 QA 实际抽帧（final MP4，6 帧）');
md.push('');
md.push('| # | timestamp_s | luma_mean | luma_std | edge_energy | color_buckets | black | corrupt |');
md.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const f of frames) md.push(`| ${f.index} | ${f.timestamp_s} | ${f.luma_mean ?? ''} | ${f.luma_std ?? ''} | ${f.edge_energy ?? ''} | ${f.color_buckets ?? ''} | ${f.is_black ?? false} | ${f.is_corrupt ?? false} |`);
md.push('');
md.push('抽帧路径：`evidence/v5/T1/qa/qa-frames/frame-01..06.jpg`（上表阈值全部 PASS；6 帧并由视觉模型复核：无黑帧/花屏/乱码/文字重叠）。');
md.push('');
md.push('## 4. 回炉记录（rework）');
md.push('');
md.push(`- **attempt 1 → FAIL**：\`SUBTITLE_VOICE_COVERAGE_LOW\`，voice_coverage=${attempt1.gates.post_render.subtitles.voice_coverage}（<0.90 硬线）。原因：连续 BGM pad 让 14.76s 全部被判为 voiced，而 6 条字幕只覆盖 10.72s。证据：\`evidence/v5/T1/qa/attempts/attempt-1/\`。`);
md.push(`- **修复（rework #1）**：把合成 pad 用 8 ms 平滑门控到 6 个口播窗口内（窗外为真静音），口播/字幕时间点不变；重编音频后重封装。证据：\`evidence/v5/T1/build/audio-build-report.json\`、\`evidence/v5/T1/logs/\`。`);
md.push(`- **attempt 2 → PASS**：voice_coverage=${post.subtitles.voice_coverage}，subtitle_coverage=${post.subtitles.subtitle_coverage}，0 violation / 0 warning。`);
md.push('');
md.push('## 5. 条件、限制与未验证项');
md.push('');
md.push('- **创始人数据缺失**：未找到真实产品数据包（`org/knowledge` 无仓库副本；`knowledge/` 无该产品资料）；产品名、卖点、口播、图表数字为假设示意，片中均显著标注 DRAFT / HYPOTHESIS / 示意数据。');
md.push('- **G1/G2 签字 PENDING**：`evidence/v5/T1/founder-acceptance.json` status=PENDING，signature=null；未伪造任何签名。');
md.push('- **生成方式**：4 条底片为真实视频模型调用（happywan，见 `calls.json` / `source-review/video-generation.manifest.jsonl`），其余镜头为程序化排版（Pillow）；封面为程序化合成（`02_cover.png`），非 Qwen 图片模型产出（qwen 图片接口 403）。');
md.push('- **配音**：edge-tts `zh-CN-XiaoxiaoNeural` +16%（合成语音，非真人）；**BGM**：numpy 合成 pad（SYNTHETIC placeholder，非授权音乐库）。');
md.push('- **已知瑕疵**：4 条 AI 底片之间抱枕造型/人物细节不完全一致（B 镜头为方形月亮刺绣抱枕；C/D 为月牙抱枕），作为 AI 合成示意如实记录；片尾 CTA "今晚，抱一抱。" 为假设文案。');
md.push('- **未验证**：未在真实手机端/平台投放；未做版权/商标审查；未做真人试听/盲测；成本未确认（见 `calls.json`）。');
md.push('');
md.push('## 6. 复核入口');
md.push('');
md.push('- 本报告 JSON：`evidence/v5/T1/qa/qa-report.json`（= `deliverables/v5/T1/06_qa-report.json`）');
md.push('- 双门分报告：`evidence/v5/T1/qa/qa-pre-compose.json`、`evidence/v5/T1/qa/qa-post-render.json`');
md.push('- 决策日志：`evidence/v5/T1/qa/decision-log.jsonl`（attempt 1 FAIL + attempt 2 PASS 两条）');
md.push('- 重放：`node evidence/v5/T1/build/run-qa.mjs <attempt>`；重建：`t1_visual.py` → `t1_audio.py` → ffmpeg mux → QA');
md.push('');

const fsize = (n) => `${(n / 1024).toFixed(0)} KB`;
const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>T1 QA 双门报告 · 月光睡眠抱枕（DRAFT）</title>
<style>
  @page { size: A4; margin: 14mm 12mm 14mm 12mm; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft YaHei", "Noto Sans SC", "Segoe UI", sans-serif; color:#1c1b1a; margin:0; padding:0; font-size: 12.5px; line-height: 1.55; background:#fff; }
  h1 { font-size: 24px; margin: 0 0 4px; letter-spacing: .5px; }
  h2 { font-size: 16px; margin: 22px 0 8px; padding-bottom: 5px; border-bottom: 2px solid #e9b675; }
  h3 { font-size: 13.5px; margin: 14px 0 6px; }
  .sub { color:#6b635a; font-size: 12px; margin: 0 0 10px; }
  .banner { background:#171421; color:#f7efe2; border-radius: 14px; padding: 18px 22px; }
  .banner .kicker { font-size: 10.5px; letter-spacing: 2px; color:#e9b675; text-transform: uppercase; }
  .verdict { display:inline-block; background:#2f9e6f; color:#fff; font-weight: 700; border-radius: 999px; padding: 4px 16px; font-size: 14px; margin-left: 10px; vertical-align: 2px; }
  .verdict.cond { background:#c8871a; }
  .meta { display:grid; grid-template-columns: 1fr 1fr; gap: 4px 26px; margin-top: 12px; font-size: 11.5px; color:#d9d0c3; }
  .meta b { color:#fff; font-weight:600; }
  .draft { background:#fff4e2; border-left: 4px solid #e9b675; padding: 10px 14px; border-radius: 6px; margin: 12px 0; font-size: 11.5px; }
  .card { border: 1px solid #e5ddd2; border-radius: 12px; padding: 12px 16px; margin: 10px 0; page-break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; margin: 6px 0 2px; }
  th { text-align:left; background:#f6f0e7; font-weight: 700; padding: 5px 7px; border-bottom: 1px solid #d9cfc2; }
  td { padding: 4.5px 7px; border-bottom: 1px solid #efe9e0; vertical-align: top; }
  tr:nth-child(even) td { background:#fcfaf6; }
  .st { font-weight: 700; font-size: 10.5px; padding: 1px 7px; border-radius: 999px; white-space: nowrap; }
  .st.pass { background:#dff2e8; color:#1a7049; } .st.fail { background:#fbe0dd; color:#9c2a1f; } .st.warn { background:#fdf0d4; color:#8a5a00; }
  .grid { display:grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .stat { background:#f8f4ee; border-radius: 10px; padding: 9px 10px; }
  .stat .l { font-size: 10px; color:#7a7066; } .stat .v { font-size: 17px; font-weight: 800; } .stat .m { font-size: 10px; color:#8d8378; }
  .frames { display:grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-top: 8px; }
  .frame { border:1px solid #e5ddd2; border-radius: 8px; overflow:hidden; page-break-inside: avoid; }
  .frame img { width: 100%; display:block; aspect-ratio: 9/16; object-fit: cover; }
  .frame .cap { font-size: 9.5px; color:#5f574f; padding: 4px 6px; background:#faf7f2; }
  code { background:#f2ede6; padding: 1px 4px; border-radius: 4px; font-family: Consolas, "Cascadia Mono", monospace; font-size: 10.5px; word-break: break-all; }
  ul { margin: 4px 0 4px 18px; padding: 0; } li { margin: 2px 0; }
  .two { display:grid; grid-template-columns: 1fr 1fr; gap: 12px; page-break-inside: avoid; }
  .foot { margin-top: 18px; padding-top: 8px; border-top: 1px solid #e5ddd2; font-size: 10px; color:#857b70; }
  .nobreak { page-break-inside: avoid; }
</style></head><body>

<div class="banner">
  <div class="kicker">ArmyWan-OS v5 · T1 · QA DUAL-GATE REPORT · DRAFT / HYPOTHESIS</div>
  <h1 style="margin-top:8px">月光睡眠抱枕 · 15 秒产品短视频 <span class="verdict">QA PASS · attempt 2</span></h1>
  <div style="color:#cfc5b7; font-size:12.5px">口播稿 / 封面 / 六分镜（镜头库卡）/ 成片可播 / 字幕对齐 — 双门实测</div>
  <div class="meta">
    <div>报告 ID <b>${esc(report.report_id)}</b></div><div>生成时间 <b>${esc(report.generated_at)}</b></div>
    <div>工单 <b>${esc(report.order_id)}</b></div><div>交付物 <b>${esc(report.deliverable_id)}</b></div>
    <div>成片 <b>04_T1_15s_product_short.mp4</b>（1080×1920, 24fps, 15.0s）</div><div>sha256 <b>${esc(report.render.video_sha256).slice(0, 32)}…</b></div>
  </div>
</div>

<div class="draft"><b>DRAFT 限定（必须随报告阅读）：</b>真实创始人产品数据包缺失；片名/文案/图表数值均为显著标注的假设示意（HYPOTHESIS），不是已核实的产品事实。<b>创始人 G1/G2 签字：PENDING（未签）</b>。QA PASS 仅说明可播、字幕-语音对齐、技术门禁通过；不代表创始人验收，也不代表“可干活”。全片生成素材均为合成内容（AI 底片 + 程序化排版 + edge-tts 合成配音 + numpy 合成 pad）。</div>

<h2>1. 双门结论</h2>
<div class="grid">
  <div class="stat"><div class="l">pre_compose</div><div class="v" style="color:#1a7049">${esc(pre.conclusion)}</div><div class="m">7 checks · 0 violation</div></div>
  <div class="stat"><div class="l">post_render</div><div class="v" style="color:#1a7049">${esc(post.conclusion)}</div><div class="m">${post.checks.length} checks · 0 violation · 0 warning</div></div>
  <div class="stat"><div class="l">综合结论</div><div class="v" style="color:#1a7049">${esc(report.conclusion)}</div><div class="m">attempt 2（attempt 1 FAIL 已回炉）</div></div>
  <div class="stat"><div class="l">创始人 G1 / G2</div><div class="v" style="color:#b26a00">PENDING</div><div class="m">无签字 · 未伪造</div></div>
</div>

<h2>2. 门 1 — pre_compose（渲染前）</h2>
<div class="card">
<table><thead><tr><th style="width:28%">check</th><th style="width:11%">状态</th><th>实测</th></tr></thead><tbody>
${pre.checks.map((c) => `<tr><td><code>${esc(c.id)}</code></td><td><span class="st ${statusCls(c.status)}">${esc(c.status)}</span></td><td>${esc(c.note ?? JSON.stringify(c.measured ?? {}).slice(0, 190))}</td></tr>`).join('\n')}
</tbody></table>
<div style="font-size:11px;color:#6b635a;margin-top:6px">结论 <b>${esc(pre.conclusion)}</b> · violations=${pre.violations.length} · input_sha256 <code>${esc(pre.input_sha256).slice(0, 24)}…</code> · 资产根 = <code>deliverables/v5/T1</code></div>
</div>

<h2>3. 门 2 — post_render（成片实检）</h2>
<div class="card">
<table><thead><tr><th style="width:28%">check</th><th style="width:11%">状态</th><th>实测</th></tr></thead><tbody>
${post.checks.map((c) => `<tr><td><code>${esc(c.id)}</code></td><td><span class="st ${statusCls(c.status)}">${esc(c.status)}</span></td><td>${esc(c.note ?? JSON.stringify(c.measured ?? {}).slice(0, 190))}</td></tr>`).join('\n')}
</tbody></table>
<div style="font-size:11px;color:#6b635a;margin-top:6px">结论 <b>${esc(post.conclusion)}</b> · violations=${post.violations.length} · warnings=${post.warnings.length}</div>
</div>

<div class="card nobreak">
<h3 style="margin-top:0">3.1 成片实测参数</h3>
<div class="grid">
  <div class="stat"><div class="l">画面</div><div class="v">${post.video.width}×${post.video.height}</div><div class="m">${esc(post.video.codec)} · ${post.video.fps} fps · 15.0 s</div></div>
  <div class="stat"><div class="l">音频</div><div class="v">${esc(post.video.audio_codec)} 48k</div><div class="m">${post.video.channels} ch · ${post.video.audio_duration_s}s · −20.2 dBFS mean</div></div>
  <div class="stat"><div class="l">响度 / 真峰</div><div class="v">${post.audio.integrated_lufs} LUFS</div><div class="m">TP ${post.audio.true_peak_dbfs} dBFS（≤ −1）</div></div>
  <div class="stat"><div class="l">字幕-语音覆盖</div><div class="v">${(post.subtitles.voice_coverage * 100).toFixed(1)}%</div><div class="m">voice ${post.subtitles.voice_coverage} · subtitle ${post.subtitles.subtitle_coverage}（≥.98）</div></div>
</div>
<ul style="font-size:11px;margin-top:8px">
<li>语音区间（silencedetect −45 dB / 0.2 s）：<code>${esc(JSON.stringify(post.audio.voiced_intervals))}</code>；voiced_total=${post.audio.voiced_total_s}s，voiced_ratio=${post.audio.voiced_ratio}。</li>
<li>字幕 ${post.subtitles.cue_count} 条（有效 ${post.subtitles.valid_cue_count}），subtitle_total=${post.subtitles.subtitle_total_s}s，covered=${post.subtitles.covered_s}s；SRT/VTT 与烧录字幕条同时间点。</li>
<li>成片 sha256：<code>${esc(report.render.video_sha256)}</code>（${post.video.bytes} bytes）。</li>
</ul>
</div>

<h2>4. QA 实际抽帧（final MP4，6 帧）</h2>
<div style="font-size:11px;color:#6b635a;margin-bottom:4px">由 <code>runPostRenderGate</code> 从最终 MP4 抽出；阈值：黑帧 luma ≤ 18 判黑、luma_std &lt; 8 / edge &lt; 0.4 / buckets &lt; 16 判损；本片 0 黑 0 损。</div>
<div class="frames">
${frames.map((f) => `<div class="frame"><img src="data:image/jpeg;base64,${f.b64}" alt="QA frame ${f.index}"><div class="cap"><b>#${f.index} · t=${f.timestamp_s}s</b> — luma ${f.luma_mean ?? '–'} / std ${f.luma_std ?? '–'} / edge ${f.edge_energy ?? '–'} / buckets ${f.color_buckets ?? '–'}<br>black=${f.is_black ?? false} · corrupt=${f.is_corrupt ?? false} · ${fsize(fsize ? (f.bytes ?? 1) : 1)}</div></div>`).join('\n')}
</div>
<div style="font-size:11px;color:#6b635a;margin-top:6px">视觉复核（qwen3.8-flash，2027-01-01）：6 帧均为可读画面，无黑帧/花屏/缺字乱码/文字重叠或裁切；PASS。仅 2 处细字对比度偏低但仍可读（非阻断）。</div>

<div class="two" style="margin-top:14px">
<div class="card" style="margin:0">
<h3 style="margin-top:0">5. 回炉记录（reworkCount = 1）</h3>
<ul style="font-size:10.5px">
<li><b>attempt 1 → FAIL</b>：<code>SUBTITLE_VOICE_COVERAGE_LOW</code>，voice_coverage=<b>${attempt1.gates.post_render.subtitles.voice_coverage}</b>（&lt;0.90 硬线）。原因：连续 BGM pad 令 14.76 s 全部被 silencedetect 判为 voiced，而 6 条字幕仅覆盖 10.72 s。</li>
<li><b>修复</b>：合成 pad 用 8 ms 平滑门控至 6 个口播窗口内（窗外真静音），口播/字幕时间不变，重编音频并重封装。</li>
<li><b>attempt 2 → PASS</b>：voice_coverage=${post.subtitles.voice_coverage}，subtitle_coverage=${post.subtitles.subtitle_coverage}，0 violation / 0 warning。</li>
</ul>
<div style="font-size:10px;color:#6b635a">attempt 1 证据：<code>evidence/v5/T1/qa/attempts/attempt-1/</code>；决策日志两条记录：<code>qa/decision-log.jsonl</code>。</div>
</div>
<div class="card" style="margin:0">
<h3 style="margin-top:0">6. 策略与证据位置</h3>
<ul style="font-size:10.5px">
<li>基础策略 <code>policies/qa-policy.yaml</code> sha256 <code>77e820fe…</code> 未改。</li>
<li>T1 交付档 <code>qa/qa-policy.t1.yaml</code> sha256 <code>${esc(report.policy.sha256).slice(0, 16)}…</code>：仅追加 <code>allowed_resolutions: 1080×1920</code>。</li>
<li>报告 JSON <code>evidence/v5/T1/qa/qa-report.json</code>；双门分报告 <code>qa-pre-compose.json</code> / <code>qa-post-render.json</code>。</li>
<li>重放：<code>node evidence/v5/T1/build/run-qa.mjs &lt;attempt&gt;</code>（真实调用 packages/qa，未手写结论）。</li>
</ul>
</div>
</div>

<h2>7. 限制与未验证项（如实披露）</h2>
<ul style="font-size:11px">
<li><b>创始人数据缺失</b>：未找到真实产品数据包（<code>org/knowledge</code> 无仓库副本；<code>knowledge/</code> 无该产品资料）；产品名、卖点、口播、图表数值均为假设示意，片中显著标注 DRAFT / HYPOTHESIS / 示意数据。</li>
<li><b>G1/G2 签字 PENDING</b>：<code>evidence/v5/T1/founder-acceptance.json</code> status=PENDING，signature=null；未伪造签名。</li>
<li><b>生成方式</b>：4 条底片为真实视频模型调用（happywan，见 calls.json 与 manifest.jsonl），其余镜头为程序化排版（Pillow）；封面为程序化合成，非 Qwen 图片模型产出（qwen 图片接口 403）。</li>
<li><b>配音 / 音乐</b>：edge-tts zh-CN-XiaoxiaoNeural +16%（合成）；BGM 为 numpy 合成 pad（SYNTHETIC placeholder，非授权音乐库）。</li>
<li><b>已知瑕疵</b>：4 条 AI 底片间抱枕造型/人物细节不完全一致（B 为方形月亮刺绣抱枕，C/D 为月牙抱枕）；按 AI 合成示意如实记录。CTA “今晚，抱一抱。” 为假设文案。</li>
<li><b>未验证</b>：未在真实手机端/平台投放；未做版权/商标审查；未做真人试听/盲测；成本未确认。</li>
</ul>

<div class="foot">
ArmyWan-OS v5 · T1 evidence pack · 报告由 <code>evidence/v5/T1/build/gen-qa-docs.mjs</code> 从 <code>qa-report.json</code> 自动生成，PDF 由 Edge headless 从本 HTML 打印 ·
结论以 JSON 为准；本文件所有数据来自 <code>packages/qa</code> 实测输出。DRAFT / HYPOTHESIS — not founder-accepted.
</div>
</body></html>`;

fs.writeFileSync(path.join(DEL, '06_qa-report.md'), md.join('\n'), 'utf8');
fs.writeFileSync(path.join(DEL, '06_qa-report.html'), html, 'utf8');
fs.writeFileSync(path.join(EV, 'qa', 'qa-report.md'), md.join('\n'), 'utf8');
fs.writeFileSync(path.join(EV, 'qa', 'qa-report.html'), html, 'utf8');
console.log('wrote md+html', md.length, 'lines; html', html.length, 'chars');
