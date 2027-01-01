# ArmyWan 内容发布合规预检 · v3 配套说明（RQ-307）

> 本文件是 `skills/armywan-content-preflight/` 在 v3 的**配套入口**。同目录的 `SKILL.md` 是 v1 内容预演（content-rehearsal）的**冻结产物**，本轮未改动一个字节（sha256 `03a65f641f02b7bf0b9cd7297dbe2a4755fe324e287599ab28ca898fd932f94a`）；其历史验证记录继续按原样成立。v3 的发布合规预检由本文件 + `references/` + `scripts/` + `packages/compliance/` 策略引擎共同提供。

## 何时用

在**发布前**对一份本地草稿做合规预检，覆盖 4 类内容：口播脚本 `script`、字幕 `subtitles`、标题 `title`、封面文案 `cover_copy`（可选 `caption` 平台文案），以及 4 个状态位：`ai_generated`、`ai_label_declared`、`commercial`、`ad_label_present`。

适用平台（7 个）：`bilibili`、`douyin`、`xiaohongshu`、`wechat_official_account`、`youtube`、`tiktok`、`instagram`。

## 快速开始

```bash
# 1) 预检（输出 JSON 报告；退出码 0=可审批，1=BLOCK 拦截，2=输入/用法错误）
node skills/armywan-content-preflight/scripts/compliance-preflight.mjs --input draft.json

# 2) 自动安全改写并复检（仍不通过时退出码 1，绝不伪造 PASS）
node skills/armywan-content-preflight/scripts/compliance-preflight.mjs --input draft.json --rewrite --out rewrite.json

# 3) 完整演练（8 个用例，落盘证据到 evidence/v3/rq-307/）
node tools/compliance-drill.mjs

# 4) 单测（16 个测试）
node --test tests/compliance.test.mjs
```

输入 JSON：

```json
{
  "platform": "bilibili",
  "content": {
    "title": "标题",
    "script": ["口播句 1", "口播句 2"],
    "subtitles": ["字幕句 1"],
    "cover_copy": "封面文案",
    "caption": "（可选）平台正文"
  },
  "state": {
    "ai_generated": true,
    "ai_label_declared": false,
    "commercial": true,
    "ad_label_present": false
  }
}
```

- `title` / `script` / `subtitles` / `cover_copy` 必填；`script`、`subtitles` 至少 1 句；`state` 可省（默认全 `false`），但键名必须准确。
- 代码入口：`packages/compliance/index.mjs` 的 `runPreflight(raw, { policy?, policyPath?, now? })`、`rewriteAndRecheck(raw, opts)`、`evaluateApprovalGate(report)`、`assertApprovalAllowed(report)`。
- 报告 schema：`schemas/v3/compliance-report.schema.json`（`armywan.compliance-preflight-report.v1`）；规则库：`policies/compliance-rules.yaml`，schema：`schemas/v3/compliance-rules.schema.json`。

## 判定与审批闸门

| 级别 | 含义 | 是否阻断审批 |
|------|------|--------------|
| `BLOCK` | 违法/违规交易、广告法绝对化或功效/投资承诺、AI 标识缺失或教唆去除标识等 | **阻断**：`approval.allowed=false`，`decision=BLOCKED`，`assertApprovalAllowed()` 抛 `COMPLIANCE_BLOCKED`（`blocked_by` 为阻断 finding id 列表，`details.rule_ids` 为去重规则号） |
| `WARN` | 标题党夸大、商业内容未标“广告”等需人工确认项 | 不阻断：`APPROVED_WITH_WARNINGS` |
| `INFO` | 已声明 AI 标识 / 已标广告等正向状态记录 | 不阻断：`APPROVED`（无 WARN 时） |

`verdict` 取值：`BLOCK`（有 BLOCK）、`WARN`（无 BLOCK 有 WARN）、`PASS`（仅 INFO 或无命中）。报告 schema 用 `allOf/if-then` 强制 verdict ↔ counts ↔ approval 一致，避免“手改报告”蒙混。

`rewriteAndRecheck()` 只应用规则里登记的 `safe_rewrites`（词面替换）和 `check.fix.set`（状态位）。**没有 safe_rewrites 的规则不会被“洗白”**：例如 `PROHIBITED-ILLEGAL-TRADE`、`AD-INVESTMENT-GUARANTEE`、`AI-LABEL-TAMPER` 改写后仍为 BLOCK，`passed` 保持 `false`，`unresolved_rule_ids` 列出原因。自动改写只为词面安全降级，不保证语义通顺，发布前必须人工校对。

## 规则库（12 条，详见 `references/platform-rules.md`）

- 违规词（1）：`PROHIBITED-ILLEGAL-TRADE`（BLOCK，不可自动改写）。
- 标题党（1）：`MISLEADING-TITLE-HYPE`（WARN，可自动改写）。
- 广告法（6）：`AD-ABSOLUTE-TERMS`（BLOCK）、`AD-DISEASE-TREATMENT`（BLOCK）、`AD-UNVERIFIED-EFFICACY`（BLOCK）、`AD-INVESTMENT-GUARANTEE`（BLOCK，不可自动改写）、`AD-IDENTIFIABILITY`（WARN，状态位修复）、`AD-LABEL-PRESENT`（INFO）。
- AI 标注（4）：`BILI-AI-DECLARE`（BLOCK，仅 B 站，附已核验的平台官方公告）、`AI-LABEL-REQUIRED`（BLOCK，其余 6 平台）、`AI-LABEL-TAMPER`（BLOCK，不可自动改写）、`AI-LABEL-PRESENT`（INFO）。

## 平台 AI 标注口径

- **B 站**：`ai_generated=true` 且未声明 → `BILI-AI-DECLARE` BLOCK，并附平台官方治理公告（已实际抓取：`https://www.bilibili.com/read/cv42867903`）；操作路径（投稿界面 →【创作声明】→【该视频使用人工智能合成技术】）来自该公告。
- **抖音、小红书、微信公众号、YouTube、TikTok、Instagram**：`ai_generated=true` 且未声明 → `AI-LABEL-REQUIRED` BLOCK（依据《人工智能生成合成内容标识办法》第七条），但**不附平台操作步骤**——本轮没有抓到这些平台的官方声明入口页面，`procedure=null`、`procedure_verified=false`，宁缺毋滥。

## 来源与诚实边界（必读）

- 每条规则都带 `source.official_url`（发布机关官网入口或具体条文页）、`source.fetched_at`（本轮取证日期 `2027-01-01`）与 `source.verification`。
- 本轮 staging 出口无法直连 npc.gov.cn / cac.gov.cn 的条文原文页：**12 条规则中 0 条 `official_url_fetched=true`**。9 条为 `secondary_excerpt_confirmed`（逐字/要旨经已抓取的公开平台条文摘录页核对，`verification_urls` 指向实际抓取的 B 站专栏页）；3 条为 `official_notice_reference`（条号与要旨经公开摘录/官方公告核对，未逐字比对法条原文）。
- 唯一 `official_platform_page_fetched` 的是 B 站《关于AI生成内容有序标识的公告》。
- 规则是**关键词/状态位**的确定性检查，不构成法律意见，也不替代平台审核；未命中不等于绝对合规。不检查图片/视频画面内文字（OCR）、音频、评论与私信。

## 证据与文档

- 文档：`docs/v3/rq-307.md`；平台口径：`references/platform-rules.md`；来源核验清单：`references/official-sources.md`。
- 演练证据：`evidence/v3/rq-307/{drill-result.json,source-audit.json,rewrite-demo.json,rewritten-copy.md,timing.json,drill.log,tests.log}`。
- 演练用例：`references/compliance-drill-cases.json`（8 个用例，含 1 个“违规 → 改写 → 复检 PASS”闭环与 1 个“不可改写硬阻断”反例）。
