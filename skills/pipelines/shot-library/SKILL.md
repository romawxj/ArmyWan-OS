---
name: shot-library
description: video-shotcraft 镜头卡库（124 张卡、10 类、150 个样式/媒体样例，逐字节复刻上游 7c8f06b）。按内容类型选镜，支持 template / autonomous / co-creation 三种模式；产出带能量曲线、参考实现链接、样例引用与 decision log 的六拍分镜。Used by ArmyWan-OS v3 RQ-305 pre-render shot selection.
---

# shot-library — 镜头卡库与选镜（ArmyWan-OS v3 RQ-305）

这是 ArmyWan 的**渲染前选镜**能力：把「口播开场 / 产品特写 / 卖点字幕卡 / 结尾行动卡」等内容类型映射到 `video-shotcraft` 的 124 张镜头卡，生成带能量曲线的六拍分镜；每拍都是库内真实卡片（`source: library`），自带参考实现链接与样例引用。

## 边界（先读）

- 本 Skill **只做选镜与分镜草案**，不出图、不出视频、不调用模型、不联网、不写时间线；下游渲染/审批由其它环节负责。`production_allowed` 等字段只是提示，不授予任何发布权。
- 卡片库是上游 `video-shotcraft` `references/shots` 的**完整逐字节拷贝**（commit `7c8f06b6720833a48809f2201d8085b78fa4a486`，Apache-2.0，见 `LICENSE` 与 `ATTRIBUTION.md`）。不要改 `shots/` 下任何文件；要定制请在生成的分镜里写 `decision_log`，不要动原卡。
- 卡面参数、`能量` 值、参考实现路径都是上游原文；`energy_level` 是解析后的归一化档位（low/mid_low/mid/mid_high/high/peak），`energy` 保留原文。
- `self_created`（自创镜头）**只在决定有文档记录的例外时**使用：必须写 `decision_log`（`reason`、`library_gap`、`risk`、`alternatives_checked`、`justification`），且 `self_created_allowed` 为 true；`template` 模式下禁止自创。任何自创都会让 `all_library_hits=false`。

## 何时用

在写分镜/脚本、进入渲染或剪辑前加载。输入：`content_type`（或一句描述让 `inferContentType` 推断）、模式（默认 `autonomous`）、`idea`/标题、可选目标时长与受众。

## 三种模式

| mode | authority | 谁定稿 | self_created | 说明 |
| --- | --- | --- | --- | --- |
| `template` | `template-anchor` | 模板锚点（`template/template.json` 10 块 / 12 槽 / 9 卡，0–1085 帧） | 不允许 | 按 Ink Press 等模板槽位直接出 6 拍；适合复刻已验证版式 |
| `autonomous` | `agent` | Agent 自审后直接出片单 | 允许（需 decision log） | 不等用户，按内容类型选 6 张卡并自检；`production_allowed: true` 仅表示选镜完成 |
| `co-creation` | `user` | 用户确认「分镜确认（制作放行）」 | 允许（需 decision log） | 返回 `awaiting_confirmation`，`production_allowed: false`，用户确认前不推进 |

## 六拍骨架（`STORYBOARD_BEATS`）

| # | beat | 能量档 | 时长 | 默认能量 |
| --- | --- | --- | --- | --- |
| 1 | `hook-open` | low | 3.0s / 90f | 0.20 |
| 2 | `product-hero` | mid | 2.4s / 72f | 0.55 |
| 3 | `selling-point-caption` | low | 1.8s / 54f | 0.20 |
| 4 | `feature-demo` | mid_high | 3.0s / 90f | 0.55 |
| 5 | `data-proof` | high | 2.4s / 72f | 0.75 |
| 6 | `ending-cta` | peak | 3.2s / 96f | 1.00 |

能量曲线 = 每拍选卡的归一化 `energy_level` 数值（`low .2 / mid_low .35 / mid .55 / mid_high .75 / high .9 / peak 1`），要求整体低→高并收在峰值；详见 `promo-energy-arc.md`。

## 11 个内容类型

`hook-open`、`talking-head-open`、`product-hero`、`selling-point-caption`、`feature-demo`、`feature-detail`、`feature-list`、`data-proof`、`social-proof`、`transition-bridge`、`ending-cta`。每个类型有自己的候选卡池、筛选规则与能量目标，定义在 `packages/shot-library/taxonomy.mjs` 的 `CONTENT_TYPES`（如口播开场优先 `brand-ink-open`、`typography-*`；卖点字幕卡优先 `paper-title-card`、`type-*`；结尾行动卡优先 `outro-group-photo-launch`、`cta-*`）。

## 命令（在仓库根 `E:\ArmyWan` 运行）

```bash
node packages/shot-library/cli.mjs verify                         # 库完整性/解析自检（57 checks）
node packages/shot-library/cli.mjs manifest --out <file>          # 124 张卡 manifest（name/energy/energy_curve/reference links/sample refs）
node packages/shot-library/cli.mjs reconcile [--out file]         # 生成对账基线；加 --check [--upstream dir] 做对账校验（20 checks）
node packages/shot-library/cli.mjs template [--json]              # Ink Press 模板 10 块/12 槽
node packages/shot-library/cli.mjs select --type <content-type> [--mode template|autonomous|co-creation] [--slot N] [--style key] [--variant A] [--energy low] [--prefer card] [--used card] [--exclude card] [--confirmed] [--json]
node packages/shot-library/cli.mjs storyboard --idea "<一句话 idea/brief>" [--mode template|autonomous|co-creation] [--confirmed] [--json]
node tools/shot-drill.mjs                                         # 37 项选镜演练（idea→6 拍全库内命中）
```
`--type` 取 11 个内容类型 id（或中文标签）；`storyboard --idea` 由 `inferContentType` 自动推断内容类型，默认模式 `autonomous`。`--json` 时输出 JSON 到 stdout，否则输出人读摘要；错误在 `--json` 下为 `{ok:false, error:{code,message,details}}` 且退出码 1。

## 输出契约（`armywan.shot-storyboard.v1`）

- 顶层字段：`schema`、`idea`、`mode`、`mode_label`、`decision_authority`、`status`、`production_allowed`、`storyboard_shots`（6）、`all_library_hits`、`library_hits`、`self_created_shots`、`total_seconds`、`total_frames`、`timing_note`、`shots[6]`、`library_sources`、`energy_curve`、`gate`、`template`、`decision_log`、`requirements`。
- 每拍 `shots[i]`：`index`、`purpose`、`content_type`、`content_type_label`、`energy_target`、`proposed_seconds`、`proposed_frames`、`timing`、`card`（卡名）、`style_key`、`sample_url`、`energy`（`raw` 原文 + `level` + `score` + `shape/from/to/curve`）、`decision: "library"|"self_created"`、`selection`（`selected_card`、`style_key`、`sample_url`、`reference_paths[]`、`reference_links[{path,url}]`、`production_allowed`、`status` 等；自创时含 `self_created` 记录）。
- `energy_curve`：`{schema, points[{index, shot, card, level, bin, score, shape, raw, variant_key}], levels, shape, start, peak, end, breathing_slots, passes, hold_budget, reference_arc}`；`shape` 例如 `low→mid→low→mid→mid_high→peak`。
- `decision_log[]`：`{shot, step, decision, detail, data}` 的决策轨迹；`requirements` 是逐条验收事实。
- 自创：用 `selfCreated`（`{name, why, scope, risk, validation, libraryGap?}`）；`why` ≥ 40 字符、`scope`/`risk`/`validation` ≥ 8 字符、`name` ≥ 2 字符。缺理由 → `SELF_CREATED_NEEDS_JUSTIFICATION`；`template` 模式自创 → `TEMPLATE_MODE_LOCKED`；**库里仍有可用候选卡时**必须先在 `libraryGap` 写清这些卡为什么不合适（≥ 20 字符），否则 `SELF_CREATED_LIBRARY_AVAILABLE`。自创一经采用，`decision_log` 记 `self-created-requirement`（范围 scope 与验证风险 validation risk），且 `all_library_hits=false`、`self_created_shots ≥ 1`。

## 库与解析（`packages/shot-library/`）

- `shots/<10 类>/*.md`：124 张卡，中文 frontmatter（`名称/一句话/适用/时长/能量/标签`）、`## 参考实现`（每张卡至少一个 `demos/...` 路径，全部实际存在）、`## 参数表`/`## 样本引用` 等；`gallery/api/library.json` 给 150 个样式与媒体样例（`gallery/media/*.mp4`）。`ATTRIBUTION.md`、`LICENSE`、`template/`、`demos/`、`guides/`、`sequences/`、`gallery/` 均完整保留。
- `card-parser.mjs`：`parseFrontmatter`、`parseSections`、`parseEnergy`、`parseReferenceImplementation`、`parseDuration`、`parseCard`、`sha256Hex`；`ENERGY_LEVELS` 映射。
- `library.mjs`：`loadLibrary()`、`indexLibrary()`、`getCard()`、`buildCardManifest()`、`buildReconciliation()`、`reconcileLibrary()`；`CATEGORY_ORDER`、`EXPECTED_COUNTS`（总计 124：opening 11、typography 22、ui-entrance 21、camera 10、data 5、interaction 11、transition 15、rhythm 8、effects 15、outro 6）。
- `taxonomy.mjs`：`CONTENT_TYPES`（11）、`TEMPLATE_META`/`TEMPLATE_BLOCKS`/`TEMPLATE_ANCHORS`、`STORYBOARD_BEATS`、`REFERENCE_ENERGY_ARC`、`MODES`、`SUPPORTED_MODES`、`resolveContentType`、`inferContentType`、`validateTaxonomy`。
- `selector.mjs`：`selectShot`、`planStoryboard`、`buildEnergyCurve`、`describeTemplate`、`validateTaxonomy`。
- 产物/证据：`packages/shot-library/card-manifest.json`（124 卡清单）、`packages/shot-library/upstream-reconciliation.json`（对账）；`evidence/v3/rq-305/`（verify-report、drill-result、三种模式分镜、自创演练、内容类型选择、CLI 命令）；`docs/v3/rq-305.md` 为完整说明。

## 测试与验收

```bash
node --test tests/shot-library.test.mjs     # 13/13
node tools/shot-drill.mjs                   # 37/37 checks PASS
node packages/shot-library/cli.mjs verify   # 57 checks PASS
```
