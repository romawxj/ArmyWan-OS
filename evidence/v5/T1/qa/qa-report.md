# T1 QA 双门报告 — 《月光睡眠抱枕》15 秒产品短视频（假设草案 DRAFT）

- **报告 ID**：`QA-T1-V5-20270101-MOONLIT-HUG-DRAFT-a2`（attempt 2）
- **工单**：`ORD-V5-T1-20270101-MOONLIT-HUG`　**交付物**：`T1-V5-20270101-MOONLIT-HUG-DRAFT`
- **标题**：T1 · 15 秒产品短视频《月光睡眠抱枕》假设草案 DRAFT
- **生成时间**：2027-01-01T05:58:17.888Z
- **最终结论**：**PASS**　（pre_compose=PASS，post_render=PASS，violations=0，warnings=0）

> **DRAFT 限定**：真实创始人产品数据包缺失；片名/文案/数值均为明确标注的假设示意，不是已核实的产品事实；创始人 G1/G2 签字为 **PENDING**。QA 通过仅代表"可播/字幕-语音对齐/技术门禁"成立，不代表创始人验收或"可干活"。

## 1. 引擎与策略

- 引擎：`packages/qa`（`runQaPipeline` → `runPreComposeGate` + `runPostRenderGate`），真实调用，非手写结论。
- 基础策略：`policies/qa-policy.yaml`，sha256 `77e820fe84ee30718117a34b4706b1fc704ebc309339fae76ded3c07cef17cce`（未被修改）。
- T1 交付档：`evidence/v5/T1/qa/qa-policy.t1.yaml`，sha256 `a14d7446adb7fd02bae4f01dbd2ef430de629a9ba5df8aa3b00741a8a7d6475a`；与基础策略唯一差异：`post_render.video.allowed_resolutions` 追加 `{width:1080,height:1920}`。其余阈值（帧采样 6、黑帧 0 容忍、响度 [-24,-12] LUFS、TP ≤ -1 dBFS、字幕-语音覆盖 ≥0.98 等）不变。
- 视频：`deliverables/v5/T1/04_T1_15s_product_short.mp4`，sha256 `191f8881f0eb7d4245dc4fa1187c8d2b288f5507804c0b4d51c869ccd4d35aea`，attempt=2。

## 2. 门 1 — pre_compose（渲染前检查，实测）

| check | 状态 | 实测 |
| --- | --- | --- |
| min_shots | PASS | {&quot;shots&quot;:6} |
| shot_ids | PASS | {&quot;unique_shot_ids&quot;:6,&quot;duplicate_ids&quot;:[]} |
| shot_durations | PASS | {&quot;valid_durations&quot;:6} |
| total_duration | PASS | {&quot;total_duration_s&quot;:15} |
| asset_references | PASS | {&quot;shots_with_asset_check&quot;:6,&quot;asset_root_verified&quot;:true} |
| renderer_registered | PASS | {&quot;renderer_id&quot;:&quot;local-ffmpeg&quot;,&quot;registry_entry_kind&quot;:&quot;local_ffmpeg&quot;} |
| delivery_fields | PASS | {&quot;missing&quot;:[],&quot;required&quot;:[&quot;report_html&quot;,&quot;report_pdf&quot;,&quot;report_md&quot;,&quot;raw_media&quot;,&quot;manifest&quot;,&quot;index&quot;]} |

结论：**PASS**；violations=0；input_sha256 `6b1512accbb61d7e43c3fe5b0a286e49a2d1c1f7b5f65614e0ffd42fd5ef6bbd`。

## 3. 门 2 — post_render（成片实检）

| check | 状态 | 实测 |
| --- | --- | --- |
| video_stream | PASS | codec=h264 |
| resolution | PASS | 1080x1920 |
| fps | PASS | fps=24 |
| duration | PASS | 15s |
| frames_extracted | PASS | 6/6 frames analyzed |
| frames_black | PASS | 0 black frame(s) |
| frames_corrupt | PASS | 0 corrupt frame(s) |
| audio_stream | PASS | codec=aac 48000Hz 2ch |
| audio_sample_rate | PASS | 48000Hz |
| audio_duration | PASS | 1 of video |
| audio_silence | PASS | mean -20.2 dBFS, voiced_ratio=0.7157 |
| audio_loudness | PASS | -17 LUFS |
| audio_peak | PASS | -2.7 dBFS |
| subtitle_cues | PASS | 6 cue(s), 6 with valid timing |
| subtitle_voice_coverage | PASS | voice_coverage=0.9979 |
| subtitle_subtitle_coverage | PASS | subtitle_coverage=0.9993 |

结论：**PASS**；violations=0；warnings=0。

### 3.1 成片实测参数

- 视频：1080×1920，24 fps，duration 15s，h264，6843389 bytes
- 音频：aac 48000 Hz 2 ch，audio_duration 15s，均值 -20.2 dBFS
- 响度：integrated -17 LUFS（目标区间 -24 ~ -12），true peak -2.7 dBFS（目标 ≤ -1）
- 语音区间（silencedetect，-45 dB/0.2s）：`[[0.207,2.212],[2.697,3.893],[4.698,6.373],[6.948,8.844],[9.448,11.543],[12.298,14.165]]`；voiced_ratio=0.7157，voiced_total=10.736s
- 字幕：6 cues（有效 6）；voice_coverage=0.9979（≥0.98 target），subtitle_coverage=0.9993（≥0.98 target）

### 3.2 QA 实际抽帧（final MP4，6 帧）

| # | timestamp_s | luma_mean | luma_std | edge_energy | color_buckets | black | corrupt |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1.25 |  | 47.89 | 1.828 | 2755 | false | false |
| 2 | 3.75 |  | 65.03 | 2.4735 | 2373 | false | false |
| 3 | 6.25 |  | 53.8 | 1.3997 | 1377 | false | false |
| 4 | 8.75 |  | 59.9 | 2.2463 | 2357 | false | false |
| 5 | 11.25 |  | 48.98 | 2.9953 | 2253 | false | false |
| 6 | 13.75 |  | 51.61 | 1.9905 | 1918 | false | false |

抽帧路径：`evidence/v5/T1/qa/qa-frames/frame-01..06.jpg`（上表阈值全部 PASS；6 帧并由视觉模型复核：无黑帧/花屏/乱码/文字重叠）。

## 4. 回炉记录（rework）

- **attempt 1 → FAIL**：`SUBTITLE_VOICE_COVERAGE_LOW`，voice_coverage=0.7261（<0.90 硬线）。原因：连续 BGM pad 让 14.76s 全部被判为 voiced，而 6 条字幕只覆盖 10.72s。证据：`evidence/v5/T1/qa/attempts/attempt-1/`。
- **修复（rework #1）**：把合成 pad 用 8 ms 平滑门控到 6 个口播窗口内（窗外为真静音），口播/字幕时间点不变；重编音频后重封装。证据：`evidence/v5/T1/build/audio-build-report.json`、`evidence/v5/T1/logs/`。
- **attempt 2 → PASS**：voice_coverage=0.9979，subtitle_coverage=0.9993，0 violation / 0 warning。

## 5. 条件、限制与未验证项

- **创始人数据缺失**：未找到真实产品数据包（`org/knowledge` 无仓库副本；`knowledge/` 无该产品资料）；产品名、卖点、口播、图表数字为假设示意，片中均显著标注 DRAFT / HYPOTHESIS / 示意数据。
- **G1/G2 签字 PENDING**：`evidence/v5/T1/founder-acceptance.json` status=PENDING，signature=null；未伪造任何签名。
- **生成方式**：4 条底片为真实视频模型调用（happywan，见 `calls.json` / `source-review/video-generation.manifest.jsonl`），其余镜头为程序化排版（Pillow）；封面为程序化合成（`02_cover.png`），非 Qwen 图片模型产出（qwen 图片接口 403）。
- **配音**：edge-tts `zh-CN-XiaoxiaoNeural` +16%（合成语音，非真人）；**BGM**：numpy 合成 pad（SYNTHETIC placeholder，非授权音乐库）。
- **已知瑕疵**：4 条 AI 底片之间抱枕造型/人物细节不完全一致（B 镜头为方形月亮刺绣抱枕；C/D 为月牙抱枕），作为 AI 合成示意如实记录；片尾 CTA "今晚，抱一抱。" 为假设文案。
- **未验证**：未在真实手机端/平台投放；未做版权/商标审查；未做真人试听/盲测；成本未确认（见 `calls.json`）。

## 6. 复核入口

- 本报告 JSON：`evidence/v5/T1/qa/qa-report.json`（= `deliverables/v5/T1/06_qa-report.json`）
- 双门分报告：`evidence/v5/T1/qa/qa-pre-compose.json`、`evidence/v5/T1/qa/qa-post-render.json`
- 决策日志：`evidence/v5/T1/qa/decision-log.jsonl`（attempt 1 FAIL + attempt 2 PASS 两条）
- 重放：`node evidence/v5/T1/build/run-qa.mjs <attempt>`；重建：`t1_visual.py` → `t1_audio.py` → ffmpeg mux → QA
