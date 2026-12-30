---
name: social-content-preflight
description: 社媒内容交审或外发前的机械预检：用 content-ops preflight 核对声明与证据引用、素材路径/哈希/来源声明、未完成占位符和 SRT 结构。用于稿件自检和证据打包；不等同 DC-12 验收、创始人批准或平台审核。
metadata:
  owner: ArmyWan
  version: "1.0.0"
  added_at: "2026-12-27"
  inspiration: "借鉴内容工作台把确定性 QA 前置的思路；规则、检查器为军团独立实现"
---

# 内容交审前机械预检

先让机械项零阻断，再把注意力留给事实、受众、创意和授权判断。本技能是**准备检查器，不是审批器**。

## 何时用

- 图文/短视频/文章稿已完成初稿，准备给上游或 PXF、品牌合规、DC-12 复核；
- 成品或素材换了版本，需要重查声明、哈希与字幕结构；
- 交付包中自称“有依据/已核对”，但没有把依据与声明对应起来时。

不生成内容、不联网核验来源、不检测全部敏感词、不做人脸/版权识别、不改原素材。

## 建内容清单

以 [`content-manifest.example.json`](../../tools/content-ops/templates/content-manifest.example.json) 起稿，复制到本单任务目录填真实值。字段：

- `contentId`、`version`、`brandId`、`platform`、`format`、`intendedUse`（`internal_draft` / `external_publish`）、`owner`、`objective`、`audience`、`title`、`body`、`cta`。
- `evidence[]`：`id`、`statement`、`sourceRef`、`level`。`verified` 表示你实际核对过的一手依据，`provided` 是别人给的待核信息，`assumption` 是假设。**名字只是声明等级，工具无法证明你真看过。**
- `claims[]`：需要核验的公开事实/产品/数据/效果声明，每个 `evidenceIds` 至少一条。不能用“常识/网上都这么说/其他稿写过”作事实依据。全部声明与证据的语义对应是否准确，仍须 DC-02/PXF 等人工判断。
- `assets[]`：`id`、`kind`、`role`、相对清单目录的 `path`，建议同时写正确 `sha256`；`provenance.type` 为 `original` / `authorized` / `licensed` / `generated` / `public_domain`，`provenance.evidenceRef` 指向真实授权/创作/生成记录。素材沿袭 [`material-sourcing-and-rights`](../material-sourcing-and-rights/SKILL.md) 的登记，不虚报授权。

不要写 Cookie、密钥、个人隐私或与预检无关的信息。素材路径用本单任务目录内相对路径；绝对路径、含 `..` 的越界路径、符号链接/目录联接会被拒绝。清单只读源文件并算哈希，不修改它们。

## 运行

```powershell
node org/tools/content-ops/cli.mjs preflight --manifest <内容清单.json> --format markdown --out <预检报告.md>
```

可用 `--max-line 20 --max-lines 2 --max-cps 18` 调整字幕内部阈值；只对 `.srt` 解析。独立校字幕可运行 `srt-check --input <x.srt> --format markdown`。SRT 阈值检查的是结构与读速，不能证明听写准确、翻译正确或音画同步。

退出码：`0` 无阻断，**仅表示可交人工复核**；`1` 有阻断须处理；`2` 输入/运行错误。警告不阻断但必须读，尤其 AI 生成素材披露、缺封面、长行/高字速、单靠假设的内部草稿等。

## 处理规则

1. **先读阻断项的 code/位置**：缺证据引用、证据指向不存在、外发声明只靠 assumption、素材缺失/哈希不符/路径不安全、越界、SRT 时间码错误、明显 TODO/模板占位均不可带病交审。
2. **用证据修复，不用改字段骗过工具**：不能把 assumption 一键改 verified；补真实来源、收窄声明、换合规素材、删除未证实卖点。若无法证实，明确写为不确定/观点或删去，让上游决定。
3. **哈希不符就是文件已变**：重看新版内容与所有引用，再更新声明哈希；不要只更新哈希了事。素材修改后重审相邻字幕/封面/脚本。
4. **`intendedUse: external_publish` 更严格**：外部稿未声明素材来源、版权依据或由未核实假设支撑的声明会阻断。内部草稿仅警告是为方便打磨；**发布前必须切回 external_publish 重跑，外发版本不得留警告级未决项**。外发 `READY_FOR_HUMAN_REVIEW` 仍不等于事实、授权或质量通过。
5. **人工复核清单**：报告 `notVerified` 列出的证据真实性、授权链、生成素材标识、平台当期规则、画面/音质/字幕正确性等仍由相应角色与工具（例如 `editing-and-sound-craft`、`material-sourcing-and-rights`、`app-privacy-compliance`）审查。

## 权限与边界（必读）

- 本工具不写入军团 `state.json`、签署台账、`org/knowledge` 或岗位手册；不得把本报告命名/声称为 `corps_review` 结论、PXF 通过、创始人批准、平台审核通过或可发布授权。
- 真正的验收仍只由 DC-12 或有权限的创始人经既有审批/验收流程作出；不得自验自批，不伪造 `reviewer`、批准回执或签名。本工具也不替代 PXF 的消费者感受判断。
- 不自动发布、不调用任何平台 API、不绕过登录/风控、不呼出付费生成。需要付费生成/外发仍先取得创始人按章程给出的具体授权。
- 保留原清单、版本、报告与真实修订记录在任务目录；报告不是验收结论，而是交付证据的一部分。高风险项按既有流程分开审查。
