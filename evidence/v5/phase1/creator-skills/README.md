# Creator skills — 5 个样例（确定性本地 fixture，不是 LLM 输出）

生成：2027-01-01T05:42:32.397Z；调用类型：**deterministic_local_sample**；model_generated: **false**

| Skill | 岗位 | 样例 | 说明 | 结果 |
|---|---|---|---|---|
| hook-3s-script | 编剧岗 | [sample.md](hook-3s-script/sample.md) / [sample.json](hook-3s-script/sample.json) | 8 种钩子各 1 条；台词≤18 字、花字≤10 字；Top3；无绝对化词 | PASS |
| viral-remake | 编剧岗（结构复刻） | [sample.md](viral-remake/sample.md) / [sample.json](viral-remake/sample.json) | 8 维 + 5-beat + 3 角度 + 5 镜 storyboard；源为虚构口述，素材 TODO | PASS |
| bri-chinese-typeset | 图文岗 | [sample.md](bri-chinese-typeset/sample.md) / [sample.json](bri-chinese-typeset/sample.json) | 按 SKILL.md 规则做间距/范围号/专名样例；不改措辞 | PASS |
| bri-cover-generate | 图文岗 | [sample.md](bri-cover-generate/sample.md) / [sample.json](bri-cover-generate/sample.json) | 仅观点输出型**规划**与四比例契约；**未渲染 PNG**（本机缺 Pillow/NumPy、Swift/Apple Vision、真实视频） | PASS（规划样例；真实渲染 blocked） |
| bri-video-srt | 剪辑/字幕岗 | [sample.md](bri-video-srt/sample.md) / [sample.json](bri-video-srt/sample.json) | 合成 3 cue 的示意 SRT + 剪间隙计算；**未转写/未剪真实媒体**（有 Python 3.12/ffmpeg；无媒体、缺 whisper-cli/模型） | PASS（合成样例；真实媒体 blocked） |

## 边界（必须如实对用户说明）

- 这 5 个是**模板驱动/规则校验的本地合成样例**，不是调用 5 个 Skill 让大模型真实产出；没有封面 PNG、没有音频/视频成品。
- 5 个 skill 的 SKILL.md 与素材都在仓库中，DSH 挂载属于另一道门（由 lead 的 preset 配置决定）；本目录只证明仓库内可读、可产出样例。
- `bri-cover-generate` 真实产出需要 Pillow/NumPy + macOS Swift/Apple Vision 与真实用户视频；`bri-video-srt` 真实产出需要 `/opt/homebrew/bin/whisper-cli`、Whisper 模型与真实视频（Python 3.12.4 与 FFmpeg 9.0.2 本机已有）。缺的东西不能假装具备。
- 机器可读汇总：[summary.json](summary.json)；环境探测：[environment-probe.json](environment-probe.json)。

重新生成：`node tools/v5-creator-samples.mjs`。
