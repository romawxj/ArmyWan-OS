# skills/creator-selected — RQ-312 筛选后保留的中文创作者技能

这 5 个技能来自上游开源仓库，经过本地 staging 的“同一选题、用前 / 用后”试跑后保留；每个目录都有 `SOURCE.json` 记录来源仓库、commit、上游路径、license 与复制的文件范围。

| 技能 | 场景 | 来源仓库 | 来源 commit | 上游路径 |
|---|---|---|---|---|
| `viral-remake` | 选题（8 维拆解 / 5-beat / 3 个复刻角度） | xianyu110/ecommerce-video-skills | `ade4c5914f9278a071c15f9a1f8da12cc6ce8181` | `skills/viral-remake/SKILL.md` |
| `hook-3s-script` | 标题 / 前 3 秒钩子 | xianyu110/ecommerce-video-skills | `ade4c5914f9278a071c15f9a1f8da12cc6ce8181` | `skills/hook-3s-script/SKILL.md` |
| `bri-cover-generate` | 封面（规范级试跑，未跑渲染） | bridge-wang/creator-skills | `c31a289a3d5a25944e4f61847eb081f067b5594a` | `skills/bri-cover-generate/SKILL.md` |
| `bri-video-srt` | 字幕校准（真实运行 `srt_calibrate.py`） | bridge-wang/creator-skills | `c31a289a3d5a25944e4f61847eb081f067b5594a` | `skills/bri-video-srt/SKILL.md` |
| `bri-chinese-typeset` | 短图文排版 | bridge-wang/creator-skills | `c31a289a3d5a25944e4f61847eb081f067b5594a` | `skills/bri-chinese-typeset/SKILL.md` |

- 许可证：`LICENSE-bridge-wang-creator-skills.txt`（MIT）、`LICENSE-xianyu110-ecommerce-video-skills.txt`（MIT）。
- `bri-cover-generate` 未复制 `assets/fonts/`（NotoSansSC / SourceHanSerifSC 约 43 MB 字体），已在它的 `SOURCE.json.omitted` 注明；渲染脚本未在本轮运行。
- 完整筛选表、淘汰理由与证据：`docs/v3/skill-screening.md` / `docs/v3/skill-screening.json`；过程记录：`docs/v3/rq-312.md`；演练证据：`evidence/v3/rq-312/`。
- 边界：试跑是**本地 staging 确定性演练**（人工按技能步骤产稿 + 本地评分清单），不是线上平台效果验证，也不是对上游技能的重新授权或官方背书。
