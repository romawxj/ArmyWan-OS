# 规则来源与核验状态（RQ-307，取证日期 2027-01-01）

> 诚实声明：本轮 staging 环境的出口**无法直连** npc.gov.cn / cac.gov.cn 的法规原文页（官网域名连接超时/被重置），因此 **12 条规则中 `official_url_fetched=true` 的数量为 0**。`official_url` 是发布机关官网入口或已登记的条文页地址（供人工复核用的“应有出处”），不是“已抓取”的证明。实际抓取到的是 B 站公开专栏页（条文摘录/转载）与 B 站官方治理公告。任何升级为 `official_platform_page_fetched` 的条目，必须把真实抓取的官方 URL 写进 `verification_urls`。

## 核验级别

| verification | 含义 | 条数 |
|---|---|---:|
| `official_platform_page_fetched` | 已实际抓取官方（平台治理账号）页面并据其写入条款/步骤 | 0 条规则（1 条平台公告） |
| `secondary_excerpt_confirmed` | 逐字引文/要旨来自已抓取的公开平台条文摘录页（非官网原文页），`verification_urls` 列出实际抓取的页面 | 9 |
| `official_notice_reference` | 条号与要旨由已抓取的官方公告/公开摘录核对，法条措辞未逐字比对 | 3 |

`fetched_at` 一律为 `2027-01-01`（本轮取证日期），**不是**法规发布日期或施行日期。

## 规则 → 来源映射

| 规则 ID | 法规/公告 | 条款 | 官网入口（official_url，未直接抓取） | verification | 实际抓取/核对用的公开页面（verification_urls） |
|---|---|---|---|---|---|
| `PROHIBITED-ILLEGAL-TRADE` | 网络信息内容生态治理规定（国家网信办令第5号） | 第六条（违法信息）第（八）（九）（十一）项 | https://www.cac.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv6090503 |
| `MISLEADING-TITLE-HYPE` | 网络信息内容生态治理规定 | 第七条第（一）项 | https://www.cac.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv6090503 |
| `AD-ABSOLUTE-TERMS` | 中华人民共和国广告法 | 第九条第（三）项 | https://www.npc.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv4997126 ; https://www.bilibili.com/read/cv26069828 |
| `AD-DISEASE-TREATMENT` | 中华人民共和国广告法 | 第十七条 | https://www.npc.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv4997126 |
| `AD-UNVERIFIED-EFFICACY` | 中华人民共和国广告法 | 第四条、第十七条 | https://www.npc.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv4997126 |
| `AD-INVESTMENT-GUARANTEE` | 中华人民共和国广告法 | 第二十五条 | https://www.npc.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv4997126 |
| `AD-IDENTIFIABILITY` | 中华人民共和国广告法 | 第十四条 | https://www.npc.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv4997126 |
| `AD-LABEL-PRESENT` | 中华人民共和国广告法 | 第十四条 | https://www.npc.gov.cn/ | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv4997126 |
| `BILI-AI-DECLARE` | 人工智能生成合成内容标识办法（2025-09-01 施行） | 第七条 | https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm | official_notice_reference | https://www.bilibili.com/read/cv42867903（B 站官方公告，另见 platform_notice） |
| `AI-LABEL-REQUIRED` | 人工智能生成合成内容标识办法 | 第七条 | https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm | official_notice_reference | https://www.bilibili.com/read/cv42867903 |
| `AI-LABEL-TAMPER` | 人工智能生成合成内容标识办法 | 第七条 | https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm | secondary_excerpt_confirmed | https://www.bilibili.com/read/cv42867903 |
| `AI-LABEL-PRESENT` | 人工智能生成合成内容标识办法 | 第七条 | https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm | official_notice_reference | https://www.bilibili.com/read/cv42867903 |

> 上表由 `policies/compliance-rules.yaml` 的 `source` 字段逐条导出；机器可读版见 `evidence/v3/rq-307/source-audit.json`（含每条的 quote、quote_kind、note）。

## 已实际抓取的平台官方公告（B 站）

- 标题：关于AI生成内容有序标识的公告
- 发布者：哔哩哔哩治理小分队（哔哩哔哩站内官方治理账号）
- URL：https://www.bilibili.com/read/cv42867903
- 取证日期：2027-01-01；`verification: official_platform_page_fetched`
- 用于：`BILI-AI-DECLARE` 的 `platform_notice` 与 B 站操作路径（投稿界面 →【创作声明】→【该视频使用人工智能合成技术】）。
- 未据此推断其他平台的入口；其余 6 个平台的 `ai_label.procedure` 为 `null`，`procedure_verified=false`。

## 未完成/待人工补核

1. 用官网原文页复核上述 12 条条文（尤其是《广告法》第九条、第十四条、第十七条、第二十五条的逐字措辞，以及《网络信息内容生态治理规定》第六、七条），复核后把对应 `source.verification` 升级为 `official_platform_page_fetched` 并补充 `verification_urls`。
2. 抓取抖音/小红书/微信公众号/YouTube/TikTok/Instagram 的官方 AI 声明入口或帮助页，确认后再填 `platforms.<id>.ai_label.procedure` 与 `notices`（只有 `procedure_verified=true` 的规则才能挂 `platform_notice`，当前仅 `BILI-AI-DECLARE`）。
3. 复核《人工智能生成合成内容标识办法》第七条对“用户主动声明”的具体措辞与生效日期（2025-09-01），必要时更新 `source.locator` 与规则说明。
4. 定时复核：法规/平台公告变化时提升 `policy.version` 并跑 `node tools/compliance-drill.mjs` 刷新证据（单测会校验证据里的 policy sha256 与当前 policy 一致）。

## 相关命令

```bash
node tools/compliance-drill.mjs        # 重新生成 evidence/v3/rq-307/*（含 source-audit.json、timing.json）
node --test tests/compliance.test.mjs  # 16 个测试，含来源诚实性断言（official_url_fetched 必须为 0）
```
