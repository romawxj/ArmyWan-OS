# RQ-312 中文创作者技能筛选表（skill screening）

- 版本：`armywan.creator-skills-screening.v1`；生成时间：2027-01-01T03:20:56.697Z
- 同一选题：工位午餐：上班族 15 分钟吃上热饭
- 性质：**本地 staging 确定性演练**（人工按技能步骤产稿 + 本地评分清单逐项计数）；不是线上平台真实效果验证，未调用模型、未联网、未付费。
- 结构化数据：`docs/v3/skill-screening.json`；演练结果：`evidence/v3/rq-312/drill-result.json`；复现：`node tools/creator-skills-drill.mjs`、`node --test tests/creator-skills.test.mjs`。

## 结论

- 候选仓库 19 个条目进入登记：**入选 5**，**淘汰 14**；5 类场景各 1 个入选技能；试跑 5 条。
- 同一选题下“用前 → 用后”返工次数：合计 **26 → 0**；检查项通过数：5/31 → 31/31。
- 5 个试跑均达到 `effective`（返工 >0 → 0）。
- 来源：awesome-cn-creator-skills（50 条 catalog，commit `4b639b02…`）仅元数据初筛 47 条；clone 检视 3 个仓库；`bridge-wang/creator-skills`（`c31a289a…`，MIT）4 个技能；`xianyu110/ecommerce-video-skills`（`ade4c591…`，MIT）13 个技能。

## 试跑：五类场景 × 同一选题（用前 / 用后 返工次数）

| 场景 | 入选技能 | 来源仓库 @ 路径 | 检查项 | 用前返工 | 用后返工 | 用前未通过项 | 成稿证据 |
|---|---|---|---|---|---|---|---|
| 选题 | `viral-remake` | xianyu110/ecommerce-video-skills @ `viral-remake/SKILL.md` | 6 | 6 | 0 | dims8, beats5, angles3, reuse, abs, original | `evidence/v3/rq-312/topic_selection/after.md` |
| 标题 | `hook-3s-script` | xianyu110/ecommerce-video-skills @ `hook-3s-script/SKILL.md` | 7 | 7 | 0 | count, types, len18, visual, huazi, compliance, top3 | `evidence/v3/rq-312/title/after.md` |
| 封面 | `bri-cover-generate` | bridge-wang/creator-skills @ `bri-cover-generate/SKILL.md` | 7 | 7 | 0 | branch, lines, ratios, safe, 916, framing, words | `evidence/v3/rq-312/cover/after.md` |
| 字幕校准 | `bri-video-srt` | bridge-wang/creator-skills @ `bri-video-srt/SKILL.md` | 4 | 1 | 0 | density | `evidence/v3/rq-312/subtitle_calibration/after.md` |
| 短图文 | `bri-chinese-typeset` | bridge-wang/creator-skills @ `bri-chinese-typeset/SKILL.md` | 7 | 5 | 0 | cjk_latin, fullwidth, unit, range, plus | `evidence/v3/rq-312/short_post/after.md` |
| **合计** | 5 个 | — | **31** | **26** | **0** | — | — |

> 注：cover 为规范级试跑（未跑 Python 渲染），subtitle-calibration 真实运行了上游 `srt_calibrate.py`；详见 `docs/v3/rq-312.md`。

## 入选技能（已复制到 `skills/creator-selected/`）

| 技能 | 目录 | 来源 commit | 上游路径 | 对应场景 | 成稿证据 |
|---|---|---|---|---|---|
| `bri-chinese-typeset` | `skills/creator-selected/bri-chinese-typeset/` | `c31a289a3d5a25944e4f61847eb081f067b5594a` | `skills/bri-chinese-typeset/SKILL.md` | 短图文 | `evidence/v3/rq-312/short_post/after.md` |
| `bri-video-srt` | `skills/creator-selected/bri-video-srt/` | `c31a289a3d5a25944e4f61847eb081f067b5594a` | `skills/bri-video-srt/SKILL.md` | 字幕校准 | `evidence/v3/rq-312/subtitle_calibration/after.md` |
| `bri-cover-generate` | `skills/creator-selected/bri-cover-generate/` | `c31a289a3d5a25944e4f61847eb081f067b5594a` | `skills/bri-cover-generate/SKILL.md` | 封面 | `evidence/v3/rq-312/cover/after.md` |
| `hook-3s-script` | `skills/creator-selected/hook-3s-script/` | `ade4c5914f9278a071c15f9a1f8da12cc6ce8181` | `skills/hook-3s-script/SKILL.md` | 标题 | `evidence/v3/rq-312/title/after.md` |
| `viral-remake` | `skills/creator-selected/viral-remake/` | `ade4c5914f9278a071c15f9a1f8da12cc6ce8181` | `skills/viral-remake/SKILL.md` | 选题 | `evidence/v3/rq-312/topic_selection/after.md` |

- 每个技能目录下有 `SOURCE.json` 记录 repo / url / commit / upstream_path / license / 复制范围；仓库 LICENSE 放于 `skills/creator-selected/LICENSE-bridge-wang-creator-skills.txt` 与 `LICENSE-xianyu110-ecommerce-video-skills.txt`。
- `bri-cover-generate` 的 `assets/fonts/`（约 43 MB 字体）未复制，已在 `SOURCE.json` 的 `omitted` 注明。

## 淘汰记录

| 技能 | 来源 | 是否试跑 | 淘汰理由 |
|---|---|---|---|
| `bri-content-tag` | bridge-wang/creator-skills @ `skills/bri-content-tag/SKILL.md` | 否 | 场景外：发布话题/标签推荐不属于本轮五类试跑（选题、标题、封面、字幕校准、短图文），未试跑；建议作为后续 RQ 候选保留。 |
| `cover-title-ab` | xianyu110/ecommerce-video-skills @ `skills/cover-title-ab/SKILL.md` | 否 | 与已入选 bri-cover-generate 同场景重复；封面脚本需 Pillow + ffmpeg 且本机 Python 缺 Pillow，未跑通，效果未验证，暂不入选。 |
| `ai-voiceover-edge-tts` | xianyu110/ecommerce-video-skills @ `skills/ai-voiceover-edge-tts/SKILL.md` | 否 | 元数据初筛：配音/TTS 需外部服务，不属于本轮五类场景，未试跑。 |
| `ffmpeg-auto-assemble` | xianyu110/ecommerce-video-skills @ `skills/ffmpeg-auto-assemble/SKILL.md` | 否 | 元数据初筛：自动剪辑/合成的重运行时管线，不属于本轮五类场景，未试跑。 |
| `image-to-video-shots` | xianyu110/ecommerce-video-skills @ `skills/image-to-video-shots/SKILL.md` | 否 | 元数据初筛：图生视频提示词，非本轮五类场景，未试跑。 |
| `live-stream-clips` | xianyu110/ecommerce-video-skills @ `skills/live-stream-clips/SKILL.md` | 否 | 元数据初筛：直播切片，非本轮五类场景，未试跑。 |
| `multi-model-shot-prompts` | xianyu110/ecommerce-video-skills @ `skills/multi-model-shot-prompts/SKILL.md` | 否 | 元数据初筛：多模型分镜提示词，非本轮五类场景，未试跑。 |
| `multilingual-dubbing` | xianyu110/ecommerce-video-skills @ `skills/multilingual-dubbing/SKILL.md` | 否 | 元数据初筛：多语种配音，非本轮五类场景，未试跑。 |
| `platform-spec-export` | xianyu110/ecommerce-video-skills @ `skills/platform-spec-export/SKILL.md` | 否 | 元数据初筛：平台规格导出，非本轮五类场景，未试跑。 |
| `selling-point-storyboard` | xianyu110/ecommerce-video-skills @ `skills/selling-point-storyboard/SKILL.md` | 否 | 元数据初筛：卖点分镜脚本，非本轮五类场景，未试跑。 |
| `subtitles-and-text-effects` | xianyu110/ecommerce-video-skills @ `skills/subtitles-and-text-effects/SKILL.md` | 否 | 元数据初筛：字幕特效样式，非本轮“字幕校准”（后者由 bri-video-srt 覆盖），未试跑。 |
| `unboxing-comparison-review` | xianyu110/ecommerce-video-skills @ `skills/unboxing-comparison-review/SKILL.md` | 否 | 元数据初筛：开箱对比测评模板，非本轮五类场景，未试跑。 |
| `huashu-design` | alchaincyf/huashu-design @ `SKILL.md` | 否 | 检视后淘汰：通用设计/HTML/PPT/动画工具（需 Node、浏览器等），非本轮五类创作场景。 |
| `viral-content-skill` | Talen-Labs/viral-content-skill @ `SKILL.md` | 否 | 检视后淘汰：需工具怪付费 API 取社媒链接数据，非离线选题技能，未试跑。 |

另有 awesome catalog 中 **47 条仓库仅按元数据初筛淘汰**（分类为 media/feishu/video/agent，或名称不属于五类场景），未 clone、未试跑；仓库清单见 `packages/creator-skills/awesome-catalog-snapshot.json`。**局限**：元数据初筛可能漏掉合适候选。

## 方法与证据

- 评分器：`packages/creator-skills/index.mjs` 中每类场景一份固定清单（选题 6 项 / 标题 7 项 / 封面 7 项 / 字幕校准 4 项 / 短图文 7 项）；before 与 after 用同一清单，**返工次数 = 未通过项数**。
- 试跑成稿：每个场景 `evidence/v3/rq-312/<workflow>/{before.md, after.md, trial.json}`；`subtitle_calibration/` 另有 `before.srt`、`after.srt`、`srt-lint.log`。
- 字幕校准：真实运行上游脚本 `srt_calibrate.py auto before.srt --output … --no-preserve-timing`（3 条 → 10 条，重跑结果与 `after.srt` 逐字一致）；`lint before` 退出码 1（3 条超长告警），`lint after` 退出码 0。
- 封面：只做规范级成稿（类型 / 行数 / 四比例 / 安全区 / 9:16 下沿 / 同帧独立布局）；本机 Python 缺 Pillow/NumPy 且字体未复制，**未运行** `cover.py` 渲染。
- 演练耗时/说明：`evidence/v3/rq-312/timing.json`、`drill-result.json`；筛选表由 `node tools/creator-skills-drill.mjs` 重跑生成。

## 局限

- 试跑是本地 staging 的确定性演练：成稿由本 agent 按技能步骤手工产出，评分由本地评分清单逐项执行；不是平台真实流量/推荐效果验证。
- 选题试跑中的“源爆款”为演示用虚构样本，未抓取真实平台数据。
- 封面仅做规范级试跑（类型/行数/四比例/安全区/同帧独立布局）；未运行上游 Python 渲染（本机 Python 缺 Pillow/NumPy，且字体未复制）。
- 字幕校准真实运行了上游 srt_calibrate.py（auto 重跑复现 after.srt，lint 前后退出码 1→0）。
- awesome-cn-creator-skills 目录 50 条仓库中仅 47 条按元数据初筛淘汰（未 clone、未试跑）；另 clone 检视 3 条，其中 1 条（ecommerce-video-skills）产生 2 个入选技能。
