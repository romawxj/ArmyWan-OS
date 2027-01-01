# 平台口径与规则触发说明（RQ-307）

> 机器可读的完整规则（正则、safe_rewrites、引文、来源）在 `policies/compliance-rules.yaml`；本文件是给人看的口径摘要。取证日期均为 `2027-01-01`。**12 条规则均未直接抓取政府官网原文页**，核验级别与真实抓取地址见 `references/official-sources.md`。

## 一、平台矩阵（7 个）

| platform id | 名称 | 分组 | 未声明 AI 时的规则 | 平台 AI 声明入口/步骤 |
|---|---|---|---|---|
| `bilibili` | 哔哩哔哩 | domestic | `BILI-AI-DECLARE`（BLOCK，附官方公告） | ✅ 已核验：投稿界面 →【创作声明】→【该视频使用人工智能合成技术】（B 站《关于AI生成内容有序标识的公告》，2027-01-01 抓取） |
| `douyin` | 抖音 | domestic | `AI-LABEL-REQUIRED`（BLOCK） | ⚠️ 未核验：`procedure=null`，不编造入口名 |
| `xiaohongshu` | 小红书 | domestic | `AI-LABEL-REQUIRED`（BLOCK） | ⚠️ 未核验 |
| `wechat_official_account` | 微信公众号 | domestic | `AI-LABEL-REQUIRED`（BLOCK） | ⚠️ 未核验 |
| `youtube` | YouTube | international | `AI-LABEL-REQUIRED`（BLOCK） | ⚠️ 未核验 |
| `tiktok` | TikTok | international | `AI-LABEL-REQUIRED`（BLOCK） | ⚠️ 未核验 |
| `instagram` | Instagram | international | `AI-LABEL-REQUIRED`（BLOCK） | ⚠️ 未核验 |

口径依据：《人工智能生成合成内容标识办法》第七条（2025-09-01 施行）——网络信息服务提供者提供生成合成内容发布服务时，应要求用户主动声明并添加显式标识；用户不得删除、篡改、伪造、隐匿生成合成内容标识。该办法对境内平台适用；对国际平台，本预检仍以“AI 生成内容应声明”为团队自定的保守发布门槛（不声称是当地法律结论）。B 站已上线自己的创作声明入口，故单列并附公告；其余平台不写未经抓取的入口名称。

- `ai_generated=false` 时，`ai_label_declared` 取任何值都不会触发 AI 标识规则；已声明（`ai_declared`）时只在 `ai_generated=true` 下记 `AI-LABEL-PRESENT` INFO。
- 任何平台、任何状态下，出现“删除/去掉/隐藏/篡改/伪造 AI 水印/标识/声明”的文案都会触发 `AI-LABEL-TAMPER` BLOCK，且**不可自动改写**。

## 二、规则清单

| 规则 ID | 级别 | 类别 | 适用平台 | 触发（正则要旨） | 自动修复 |
|---|---|---|---|---|---|
| `PROHIBITED-ILLEGAL-TRADE` | BLOCK | 违规词 | 全部 | 兼职刷单/刷单返利/网络赌博/博彩平台/代开发票/办假证/出售枪支/色情服务/裸聊/代孕 等 | 无（硬阻断） |
| `MISLEADING-TITLE-HYPE` | WARN | 标题党 | 全部 | 震惊！/不看后悔/99% 的人不知道/速看/赶紧收藏/史上最强·牛·好 等 | 有（删标题党词/改“实用”） |
| `AD-ABSOLUTE-TERMS` | BLOCK | 广告法 | 全部 | 国家级/最高级/最佳/第一品牌/全网第一/销量第一/顶级/极品/绝对有效/100% 有效/百分百有效 | 有（删词；100% 有效→个人体验） |
| `AD-DISEASE-TREATMENT` | BLOCK | 广告法 | 全部 | 根治/治愈/药到病除/包治百病/疗效/治疗失眠/治疗/消炎/止痛 | 有（删词；“N 天根治失眠”→ “N 天睡前记录”） |
| `AD-UNVERIFIED-EFFICACY` | BLOCK | 广告法 | 全部 | 改善睡眠/提升睡眠质量/缓解焦虑/助眠/医疗级/脑波监测/调节神经/一次见效/无效退款/无副作用 等 | 有（改“睡前习惯记录/放松心情/个人使用记录”等） |
| `AD-INVESTMENT-GUARANTEE` | BLOCK | 广告法 | 全部 | 稳赚不赔/保本保收益/保本/零风险/包赚/年化 N% 保底 | 无（硬阻断） |
| `AD-IDENTIFIABILITY` | WARN | 广告法 | 全部 | 状态位 `commercial=true 且 ad_label_present=false` | 有（置 `ad_label_present=true`） |
| `AD-LABEL-PRESENT` | INFO | 广告法 | 全部 | 状态位 `commercial=true 且 ad_label_present=true` | — |
| `BILI-AI-DECLARE` | BLOCK | AI 标注 | `bilibili` | 状态位 `ai_generated=true 且 ai_label_declared=false` | 有（置 `ai_label_declared=true`） |
| `AI-LABEL-REQUIRED` | BLOCK | AI 标注 | 除 B 站外 6 个 | 同上 | 有（置 `ai_label_declared=true`） |
| `AI-LABEL-TAMPER` | BLOCK | AI 标注 | 全部 | “去掉/删除/隐藏/篡改/伪造 … AI 标识/水印/声明/标注” | 无（硬阻断） |
| `AI-LABEL-PRESENT` | INFO | AI 标注 | 全部 | 状态位 `ai_generated=true 且 ai_label_declared=true` | — |

说明：
- “自动修复”只做词面安全降级/状态位修正，**不等于文案可直接发布**；改写后必须经 `rewriteAndRecheck()` 复检，且仍需人工校对语义与事实依据。
- 广告法条款用于**商业推广/带货**语境（`commercial=true`），但绝对化、疾病治疗、功效承诺等词面规则在所有内容上生效（保守口径）。
- 医疗/保健/金融等强监管品类，本规则库只覆盖最常见雷区，不构成专业审查。

## 三、严重度与审批

- 有任一 `BLOCK` → `verdict=BLOCK`、`approval.allowed=false`、`approval.decision=BLOCKED`、`assertApprovalAllowed()` 抛 `COMPLIANCE_BLOCKED`。`approval.blocked_by` = 阻断 finding 的 `finding_id` 列表（按报告顺序）；`details.rule_ids` = 去重规则号。
- 无 BLOCK 有 WARN → `verdict=WARN`、`APPROVED_WITH_WARNINGS`（可进入人工审批，但需处理/登记 WARN）。
- 仅 INFO 或无命中 → `verdict=PASS`、`APPROVED`。
- 报告 schema 通过 `if/then` 强制 verdict、counts、approval 三者一致，手改任一字段都会校验失败。

## 四、检查范围

- 检查字段：`title`、`script`、`subtitles`、`cover_copy`、`caption`（按此顺序），加 4 个状态位。文本规则对全部 5 个字段生效（`AI-LABEL-TAMPER`、`MISLEADING-TITLE-HYPE`、广告法与违规词规则均如此——避免把标题党/绝对化词藏进字幕或脚本）。
- 不检查：画面内文字（OCR）、音频/口播音调、评论/私信、落地页、商品详情页、图片版权/肖像/商标；不联网核查事实真伪。
- 不保证平台一定通过审核；平台审核标准可能严于/异于本规则库。
