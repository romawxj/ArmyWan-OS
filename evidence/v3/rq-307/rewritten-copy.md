# RQ-307 演练：违规 → 安全改写 → 复检通过（自动生成）

- 用例：`closed-loop-rewrite` — 违规→安全改写→复检 PASS（B 站未声明 AI 标注 + 绝对化/功效词 + 标题党）
- 复检前：verdict=BLOCK，counts={"block":17,"warn":6,"info":0,"total":23}，审批=BLOCKED（allowed=false）
- 复检后：verdict=PASS，counts={"block":0,"warn":0,"info":2,"total":2}，审批=APPROVED（allowed=true）
- 改写轮数：1；变更条数：16
- 说明：违规→安全改写→复检 PASS（B 站未声明 AI 标注 + 绝对化/功效词 + 标题党）

> 自动改写只做词面安全降级，不代表文案可直接发布；语义通顺与事实依据需人工复核。

## 改写前后（逐条）

| # | 轮次 | 类型 | 规则 | 位置 | 改写前 | 改写后 |
|---|------|------|------|------|--------|--------|
| 1 | 1 | text | MISLEADING-TITLE-HYPE | title | 震惊！7天根治失眠，全网第一的助眠神器，100%有效 | 7天根治失眠，全网第一的助眠神器，100%有效 |
| 2 | 1 | text | AD-ABSOLUTE-TERMS | title | 7天根治失眠，全网第一的助眠神器，100%有效 | 7天根治失眠，助眠神器，个人体验 |
| 3 | 1 | text | AD-DISEASE-TREATMENT | title | 7天根治失眠，助眠神器，个人体验 | 7 天睡前记录，助眠神器，个人体验 |
| 4 | 1 | text | AD-UNVERIFIED-EFFICACY | title | 7 天睡前记录，助眠神器，个人体验 | 7 天睡前记录，睡前好物，个人体验 |
| 5 | 1 | text | MISLEADING-TITLE-HYPE | script[2] | 评论区很多人说这是史上最强的助眠方法。 | 评论区很多人说这是实用的助眠方法。 |
| 6 | 1 | text | AD-UNVERIFIED-EFFICACY | script[0] | 最近总是睡不好？试试这个助眠神器。 | 最近总是睡不好？试试这个睡前好物。 |
| 7 | 1 | text | AD-UNVERIFIED-EFFICACY | script[1] | 它采用医疗级脑波监测，能改善睡眠、缓解焦虑，一次见效。 | 它采用，能睡前习惯记录、放松心情，个人使用记录。 |
| 8 | 1 | text | AD-UNVERIFIED-EFFICACY | script[2] | 评论区很多人说这是实用的助眠方法。 | 评论区很多人说这是实用的睡前方法。 |
| 9 | 1 | text | MISLEADING-TITLE-HYPE | subtitles[2] | 史上最强助眠方法 | 实用助眠方法 |
| 10 | 1 | text | AD-DISEASE-TREATMENT | subtitles[0] | 7天根治失眠 | 7 天睡前记录 |
| 11 | 1 | text | AD-UNVERIFIED-EFFICACY | subtitles[1] | 改善睡眠 缓解焦虑 | 睡前习惯记录 放松心情 |
| 12 | 1 | text | AD-UNVERIFIED-EFFICACY | subtitles[2] | 实用助眠方法 | 实用睡前方法 |
| 13 | 1 | text | MISLEADING-TITLE-HYPE | cover_copy | 不看后悔！99%的人不知道的助眠秘诀 | ！一个常见误区的助眠秘诀 |
| 14 | 1 | text | AD-UNVERIFIED-EFFICACY | cover_copy | ！一个常见误区的助眠秘诀 | ！一个常见误区的睡前秘诀 |
| 15 | 1 | state | AD-IDENTIFIABILITY | state.ad_label_present | false | true |
| 16 | 1 | state | BILI-AI-DECLARE | state.ai_label_declared | false | true |

## 改写后最终文案（复检 PASS）

- 标题：7 天睡前记录，睡前好物，个人体验
- 封面文案：！一个常见误区的睡前秘诀
- 字幕：「7 天睡前记录」 「睡前习惯记录 放松心情」 「实用睡前方法」
- 口播脚本：
  1. 最近总是睡不好？试试这个睡前好物。
  2. 它采用，能睡前习惯记录、放松心情，个人使用记录。
  3. 评论区很多人说这是实用的睡前方法。
- 平台文案：本视频为商业合作推广，请理性看待个人体验。
- AI 已声明：true；广告已标注：true

复检报告见 `drill-result.json` 中该用例的 `full_reports.after`，或 `rewrite-demo.json`。
