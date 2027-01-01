# bri-video-srt — 合成 SRT/粗剪计划样例（未处理真实媒体，不是模型/ASR 输出）

- 角色：剪辑/字幕岗；调用类型：**deterministic_local_sample**；model_generated: **false**；real_media_processed: **false**
- 来源技能：`skills/creator-selected/bri-video-srt/SKILL.md`；fixture 说明：合成文本/示意时间轴，不是对真实音频的转写、粗剪或验证过的 SRT。未抽 WAV、未运行 Whisper、未导入/剪出视频、未做整片试听或联系表检查。

## 模式与节奏配置

- 模式：short_video；max_pause_seconds=0.3079690000000057（来自 `skills/creator-selected/bri-video-srt/references/pacing-profiles.json`）
- 输入：synthetic fixture transcript（3 条合成 cue），无音频/视频文件

## 示意 SRT（fixture only）

```srt
1
00:00:00,000 --> 00:00:01,500
侧睡的时候，

2
00:00:01,808 --> 00:00:03,308
脖子总是悬着。

3
00:00:03,616 --> 00:00:05,216
这只枕头，先看高度。
```

## 计算演示

| 输入 cue | 输入时间 | 压缩后 | 剪掉的间隙 |
|---|---|---|---|
| 侧睡的时候， | 0–1.5s | 0–1.5s | 0s |
| 脖子总是悬着。 | 2.4–3.9s | 1.808–3.308s | 0.592s |
| 这只枕头，先看高度。 | 5–6.6s | 3.616–5.216s | 0.792s |

## 实际阻塞（未执行真实流水线）

- No user media provided; no ASR was run.
- Skill canonical whisper path /opt/homebrew/bin/whisper-cli is macOS-specific; missing on this Windows host.
- Whisper model path C:\Users\<user>\Models\whisper\ggml-large-v3-turbo.bin missing on this host.
- whisper-cli --version: ENOENT
- Python 3.12.4 (`py -3.12`) and FFmpeg 9.0.2 ARE present on this host; the blockers are the missing Whisper CLI/model and absent real media, not Python/FFmpeg.

## 真实交付前还必须做的验证

- Create isolated sub-agent for full-transcript semantic review
- Verify candidates against original audio/picture; actual cutlist and boundary validation
- Listen/QA final cutlist audio preview; full decode and A/V sync checks
- Re-transcribe exported video for subtitle re-anchoring; choose either rough-cut SRT or final locked-timeline SRT per task

## 自检

- PASS — `three_synthetic_cues`
- PASS — `gaps_trimmed_to_profile_target_not_below`
- PASS — `srt_well_formed`
- PASS — `blockers_recorded`
- PASS — `no_fake_media_success_claim`
- PASS — `profile_from_repo`

**这只是由合成文字与仓库 profile 算出的示意 SRT，不是对任何真实音频的转写/粗剪，不应直接交付给用户。**
