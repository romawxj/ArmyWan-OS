# v5 路由注册表与 DSH 生成器

状态：已落地（routing-registry / task-16）。本文件说明
[`integrations/dsh-settings/model-registry.yaml`](../../integrations/dsh-settings/model-registry.yaml)
如何成为 provider / model / tier / segment / budget 的唯一事实源，以及它如何被 DSH 生成器和 Portal 消费。

权威来源仍是 [`docs/v5/model-routing-plan.md`](./model-routing-plan.md)（§3 档位、§4 职责分段、§5 预算门、§9 提示词）。本文件只记录实现契约，不改变计划。

## 1. 单一事实源

`model-registry.yaml` 保留原有 legacy 键（`role_assignments`、`assigned_roles`、`categories` 等），并新增以下顶层键（缺一即校验失败）：

| 顶层键 | 作用 |
| --- | --- |
| `providers` | 计费形态、密钥**环境变量名**、endpoint 引用、额度字段、成本状态；不存任何密钥值 |
| `models` | provider、模态、能力、可入 tier、绑定状态、成本状态、上下文长度、是否媒体闸门 |
| `tiers` | cheap / strong / vision / media_image / media_video / media_speech / deterministic 的 canonical primary 与 fallback |
| `routing_segments` | 20 个职责段：角色、任务、preset 集合、tier、primary、fallback、升级信号与目标 |
| `routing_policy` | 默认段映射 `default_segment_by_preset`、升级上限、同级降级、跨计费审批、预算门与提示词政策 |
| `budgets` | 付费闸门（默认关闭）、单任务/单次生成上限、强档配额告警阈值等 Portal 可编辑字段 |

结构契约见 [`schemas/v5/model-routing.schema.json`](../../schemas/v5/model-routing.schema.json)（JSON Schema draft-07）。
语义契约（引用完整性、tier 快照一致、升级回路、诚实性闸门、预算一致性）由
[`integrations/dsh-armywan-v5/scripts/routing-registry.cjs`](../../integrations/dsh-armywan-v5/scripts/routing-registry.cjs)
的 `validateRegistry()` 执行；Schema 与 validator 都会在测试里运行。

### Provider 字段

每个 provider 必须有：`id`、`billing_mode`、`api_key_env`（只允许 `^[A-Z][A-Z0-9_]*$` 的环境变量名）、`endpoint_ref`、
`quota`（`total`、`used_estimate`、`status`，未知记 `null`）、`cost_status`、`gated`。禁止出现 `api_key` / `token` / `secret` 等密钥字段。

当前只有两个 provider：

- `qwen-token-plan-cn`：`billing_mode: per_generation`（保守按次），`billing_mode_intended: subscription_quota`，`billing_mode_status: NOT_CONFIRMED`。本地 DSH 实际路由指向 `dashscope.aliyuncs.com` 且使用 legacy `sk-` 凭据，与官方 Token Plan 的 endpoint/密钥形态不一致，因此**不能**把它当作已确认的订阅额度；`cost_status: NOT_CONFIRMED`、`founder_console_verification: PENDING`，仍需创始人按 `evidence/v5/routing/billing/summary.json` 的 C1–C5 到控制台核实。额度字段均为 `null`。
- `happywan`：`billing_mode: per_generation`，`cost_status: NOT_CONFIRMED`，`gated: true`，额度 `null`/`NOT_CONFIRMED`。图片与视频共用该 provider，但模型分开登记（`wan2.7-image-pro` / `happywan`）。公开列表价（happywan 0.30/0.60/1.20 CNY/秒 480P/720P/1080P；Wan 2.7 Image Pro 0.50 CNY/张）只是公开价、**不是账户账单**，证据见 `evidence/v5/routing/billing/sources.md`；因此模型 `price_ref` 保持 `null`，不冒充账号 tariff。

`configured_in_dsh_settings` 现按实际配置标为 `true`（glm-5.3 / qwen3.8-flash / wan2.7-image-pro 在本机 DSH 设置中确有配置）。

### Model 字段

每个 model 必须有：`id`、`provider`、`model_ref`、`modalities`、`capabilities`、`tiers`、`binding_status`、
`cost_status`、`price_ref`、`context_tokens`、`gated`。

| id | provider | 模态/能力 | 可入 tier | context_tokens |
| --- | --- | --- | --- | --- |
| `deepseek-v4.1-flash-1214` | qwen-token-plan-cn | text；text/tool_call/structured_output | cheap, strong | 1,000,000 |
| `glm-5.3` | qwen-token-plan-cn | text；text/tool_call/structured_output | strong | null（未知） |
| `qwen3.8-flash` | qwen-token-plan-cn | text, image；image_input/structured_output | vision | null（未知） |
| `wan2.7-image-pro` | happywan | text, image；image_generation | media_image | null |
| `happywan` | happywan | text, video；video_generation/image_to_video | media_video | null |

**诚实性**：以上 5 个模型的 `binding_status` 全部是 `UNVALIDATED`、`cost_status` 全部是 `NOT_CONFIRMED`、`price_ref` 全部是 `null`、`gated` 全部是 `true`。没有编造 trial 结果、额度、账单或真实调用。
`isModelDispatchable()` 因而对全部模型返回 `false`；`routing_policy.unvalidated_models_may_dispatch: false`、`require_verified_for_dispatch: true`，`dispatchable_binding_statuses` 不含 `UNVALIDATED`。要进入正式派发，必须先有真实绑定验证与 `verification_ref` 证据，再由负责人改状态并重建，不能靠改生成器绕过。

## 2. Tiers

| tier | primary | fallback（同级） | 说明 |
| --- | --- | --- | --- |
| `cheap` | `deepseek-v4.1-flash-1214` | — | 摘录、分流、分类、初稿、批量打标；长上下文优先 |
| `strong` | `glm-5.3` | `deepseek-v4.1-flash-1214` | 拆单、判稿、分镜、复杂推理、代码、终审 |
| `vision` | `qwen3.8-flash` | — | 看图判读、图文一致性；唯一带图片输入的候选 |
| `media_image` | `wan2.7-image-pro` | — | 生图，按次，过预算门 |
| `media_video` | `happywan` | — | 生视频，按次，过预算门；480P 等档位按创始人书面批准 |
| `media_speech` | `null` | — | 无候选模型，`UNVALIDATED`；不得冒称已接入 |
| `deterministic` | `null` | — | `calls_model: false`，只跑 schema/哈希/预算/格式程序，不调模型、不耗配额 |

每个 segment 的 `primary` 必须逐字等于所属 tier 的 `primary`；`fallback` 必须等于 tier `fallback`，除非显式写 `fallback_policy: no_fallback` + `tier_override_reason`。不存在“悄悄忽略 tier fallback”的路径。

## 3. Routing segments（20 个）

`allow_fallback` 恒等于 `fallback.length > 0`；`max_escalations` 恒为 1；`escalate_to` 为 null 或跨 tier 的同 preset 可达段。`escalate_on` 信号取自 `routing_policy.escalation.signals`。

| segment | role_key | preset_ids | 任务 | tier | primary | fallback | escalate_to | 默认段 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| steward_triage | steward | ai-steward | 分流、复述意图、轻咨询 | cheap | deepseek-v4.1-flash-1214 | — | steward_planning | 否 |
| steward_planning | steward | ai-steward | 拆单、派工计划、成本判断 | strong | glm-5.3 | — | — | 是 |
| qa_program_review | qa | dc-12, dc-01-01 | 程序复核：schema / 哈希 / 预算 / 格式检查 | deterministic | — | — | qa_semantic_review | 是 |
| qa_semantic_review | qa | dc-12 | 程序判不了的语义争议终审 | strong | glm-5.3 | deepseek-v4.1-flash-1214 | — | 否 |
| director_storyboard_plan | director | dc-16-01 | 分镜与制作方案 | strong | glm-5.3 | — | — | 是 |
| researcher_extract | researcher | digital-worker, dc-01, dc-02, dc-04, dc-06, dc-07, dc-02-01, dc-02-02, dc-04-01, dc-06-01, dc-06-03 | 素材摘录、结构化抽取（长上下文） | cheap | deepseek-v4.1-flash-1214 | — | researcher_synthesis | 是 |
| researcher_synthesis | researcher | digital-worker, dc-01, dc-02, dc-04, dc-06, dc-07, dc-02-01, dc-02-02, dc-04-01, dc-06-01, dc-06-03 | 结论综合、简报定稿 | strong | glm-5.3 | deepseek-v4.1-flash-1214 | — | 否 |
| copywriter_draft | copywriter | dc-05, dc-08, dc-06-02 | 初稿、标题、排期 | cheap | deepseek-v4.1-flash-1214 | — | copywriter_revise | 是 |
| copywriter_revise | copywriter | dc-05, dc-08, dc-06-02 | 质检不过或创始人返工时的改稿 | strong | glm-5.3 | deepseek-v4.1-flash-1214 | — | 否 |
| engineer_code_qa | engineer | dc-09, dc-10, dc-10-01, dc-10-02, dc-10-03 | 代码问答、摘要、索引维护 | cheap | deepseek-v4.1-flash-1214 | — | engineer_code_change | 是 |
| engineer_code_change | engineer | dc-09, dc-10, dc-10-01, dc-10-02, dc-10-03 | 实际改码（必须带测试） | strong | glm-5.3 | deepseek-v4.1-flash-1214 | — | 否 |
| accountant_ledger | accountant | dc-03 | 台账格式化、单据归类 | cheap | deepseek-v4.1-flash-1214 | — | accountant_analysis | 是 |
| accountant_analysis | accountant | dc-03 | 测算与差异分析（金额结论须程序复算） | strong | glm-5.3 | deepseek-v4.1-flash-1214 | — | 否 |
| vision_review | vision | dc-13, dc-14, dc-15, dc-17, dc-16-02 | 校样判读、图文核对 | vision | qwen3.8-flash | — | — | 是 |
| batch_qa_report | batch_qa | dc-01-01, dc-16-04, dc-06-04 | 报告判读、差评归因（只读程序报告） | cheap | deepseek-v4.1-flash-1214 | — | batch_qa_rejudge | 是 |
| batch_qa_rejudge | batch_qa | dc-01-01, dc-16-04, dc-06-04 | 结论被质检推翻时强档复判 | strong | glm-5.3 | deepseek-v4.1-flash-1214 | — | 否 |
| producer_coordination | producer | dc-11, dc-16, dc-16-03, dc-04-02 | 本地免费通道优先、素材编排与合成计划（不规划/不判稿/不验收） | cheap | deepseek-v4.1-flash-1214 | — | — | 是 |
| producer_image | producer | dc-11, dc-16, dc-16-03, dc-04-02, dc-13, dc-14, dc-15, dc-17, dc-16-02 | 封面、产品图、配图生成 | media_image | wan2.7-image-pro | — | — | 否 |
| producer_video | producer | dc-11, dc-16, dc-16-03, dc-04-02, dc-13, dc-14, dc-15, dc-17, dc-16-02 | 分镜视频生成 | media_video | happywan | — | — | 否 |
| producer_speech | producer | dc-11, dc-16, dc-16-03, dc-04-02, dc-13, dc-14, dc-15, dc-17, dc-16-02 | 口播配音 | media_speech | — | — | — | 否 |

说明：

- 媒体段（producer_image / producer_video / producer_speech）是对相关 preset **追加**的非默认可行段，不进入默认派发；`gated: true` 且永远不做规划、判稿、验收。dc-12 还额外拥有 qa_semantic_review 升级段。
- `producer_speech` 的 primary 为 `null`、tier 为 `media_speech`、状态 `UNVALIDATED`：没有语音候选模型，不虚构。
- 每个 preset 至少属于一个段；35 个 preset 的默认段由 `routing_policy.default_segment_by_preset` 明确给出，共 35 条且与 20 个段相互一致（`default:true` 的段至少被 1 个 preset 默认使用，`default:false` 的段不是任何 preset 的默认）。

### 默认段与兼容性

默认 primary 刻意保持 registry 之前的基线：`glm-5.3` 在 `ai-steward`（steward_planning）与 `dc-16-01`；`qwen3.8-flash` 在 `dc-13/14/15/17/16-02`（vision_review）；其余默认 `deepseek-v4.1-flash-1214`。唯一有意变更是 **dc-12 → qa_program_review（deterministic，primary=null，不选模型）**：旧的 smoke 默认是 glm-5.3，但计划要求 DC-12 默认程序复核，只有语义争议才升级到 qa_semantic_review（strong，glm-5.3）。因此 35 个 preset 里默认模型计数为：deepseek 27、qwen3.8-flash 5、glm-5.3 2、deterministic 1。

`ai-steward` 保留强档 `steward_planning` 作为默认（兼容旧 runtime-smoke 的 glm-5.3 主档证据与 flags），同时新增非默认 `steward_triage`（cheap）作为可选分流段，升级到 `steward_planning`；不改变默认行为。

### 特殊约束

- `dc-16-01` 的默认段 `director_storyboard_plan` 属 `strong`（tier fallback 为 deepseek），但计划 §4 要求无备用：该段显式 `fallback_policy: no_fallback`、`fallback: []`、`allow_fallback: false`、`tier_override_reason` 写明 plan 依据。validator 对“有 tier fallback 却 no_fallback 且无理由”的配置报错。
- 评估/QA/审核 preset 不在默认路径上调用付费媒体模型；媒体段只在显式媒体任务中作为非默认段使用。
- 升级最多 1 次：`max_escalations: 1`、`routing_policy.escalation.max_per_segment: 1`；禁止同级升级与升级环（validator 检查）。

## 4. 预算与成本闸门

`budgets` 默认保守：

- `allow_paid: false`
- `per_task_cap: 0`、`per_generation_cap: 0`
- `per_task_cap_enabled: false`、`per_generation_cap_enabled: false`
- `strong_quota_warning_percent: 80`
- `unknown_cost_policy: treat_as_paid_and_block`
- `over_cap_action: freeze_pending_founder_approval`

`routing_policy.budget_gate` 要求付费需创始人批准、未知成本按付费处理；`routing_policy.fallback.cross_billing_requires_approval: true`、`scope: same_tier_only`、`allow_cross_tier: false`。这些字段是 Portal 的可编辑面（预算、阈值、审批留痕由 Portal 处理，生成器只读取）；任何字段若改成 `allow_paid: true`，validator 会要求两个 cap 与 enabled 同时为正/真，否则拒绝。当前没有任何已确认成本，因此必须保持关闭。

## 5. 生成器：从 registry 到 DSH 工件

入口：

```powershell
node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs
```

步骤（离线，不联网，不安装到 live profile）：

1. `build_meta.cjs`：按 registry 生成 `meta/preset-meta.json`；移除旧的硬编码 `MODEL_POLICY`。
2. `rebuild_legacy_presets.cjs`：从 `presets.js` 重建/清洗旧内容（保留 legacy 兼容变换），但不再读取硬编码模型策略；写入清洗后的中间态与证据。
3. `build_presets.cjs`：由 meta 生成 `presets.js` 与 `cordis.patch.yml`（每行一个 `armywan-model-router` 插件行）。
4. `build_roster.cjs`：生成 `roster.json` 与 `roles/mapping.md`。

CLI 最后一行/整体打印 JSON 摘要：`{ok, command, network:false, installed_to_live_profile:false, registry_version, registry_sha256, presets_sha256, meta_sha256, patch_sha256, roster_sha256, mapping_sha256, preset_count:35, router_rows:35, deterministic_segments:['qa_program_review'], deterministic_presets:['dc-12'], prompt_model_mentions:0, model_runtime_verified:34, dispatch_ready:0, model_counts, bytes, steps, ms}`。
`ok:true` 只表示离线生成成功，**不**表示模型已验证或允许派发（`dispatch_ready:0`、`model_runtime_verified` 只反映既有 smoke 证据，不等同 registry 绑定验证）。

当前构建（两次重建逐字节一致，哈希为 `registry_sha256=a169f7d8…`）：

- `presets.js` — `61885a95…`（1,232,026 bytes）
- `cordis.patch.yml` — `7b6aa961…`（1,315,697 bytes）
- `meta/preset-meta.json` — `7218dc4c…`
- `roster.json` — `c5bca460…`（110,648 bytes）
- `roles/mapping.md` — `c4f49c3f…`（16,705 bytes）

`meta.routing_registry.sha256` 与 `roster.routing_registry.sha256` 都等于 registry 文件 SHA-256；若 registry 改了却没重建，测试会失败（meta/roster 哈希不一致）。

### 幂等 / fresh-check

- `build_roster.cjs --check`：重新计算并比较 mapping 字节与 roster 结构（事件字段固定为 `registry.generated_at`）；若 stale 报错退出 1。
- `build_presets.cjs --check`：比较现有 `presets.js`/`cordis.patch.yml` 的哈希；fresh 时输出 `{"ok":true,"check":"fresh",...}`。
- 重新运行 `rebuild_from_registry.cjs` 两次，6 个稳定哈希与 `model_counts` 必须完全相同（测试覆盖）。为使重建逐字节可复现，生成器里的 `generated_at` 取 `registry.generated_at`，不使用 `new Date()`。
- 注意：`rebuild_from_registry.cjs` 本身没有 `--check` 语义（忽略额外参数并重建）；fresh-check 用上面的 `--check` 或连续两次重建比较。Portal 写 registry 时自行处理并发锁；写完后调用重建入口并比较摘要/哈希。

### 每个 preset 得到什么

- `preset-meta.json` 每行新增 `routing` 对象：`role, provider, model, deterministic, segment, tier, primary, fallback, fallback_bindings, allow_fallback, escalate_on, escalate_to, max_escalations, dispatchable, segments[]`；`model_source` 形如 `registry:integrations/dsh-settings/model-registry.yaml#<segment> (tier <tier>; default segment)`。
- `presets.js` 每个 preset 的 `config.plugins` 中有且仅有一个 `id: armywan-model-router`（name `armywan:model-router`）行，`config` 字段与 meta 的 `routing` 一致（含 `primary/fallback/allow_fallback/escalate_on/escalate_to/max_escalations/segments`）。`config.model` / `provider` 与 routing.primary 对应；`dc-12` 为 `model:null, provider:null, deterministic:true`（模型选择器不作猜测，router 不调用模型）。
- `roster.json` 每行有 `model`、`routing`、`model_runtime_verified`、`model_runtime_verification`、`dispatch_ready`、`model_source`；顶层新增 `tiers`、`routing_policy`、`budgets`、`routing_registry`。`roster.model_policy` 与 meta 一致（由 registry 派生）。35 行全部 `dispatch_ready:false`；`model_runtime_verified:true` 仅 34 行（旧 smoke 证据，dc-12 为 false）。
- `cordis.patch.yml` 同步重建；每行含对应的 `armywan-model-router` 配置。

## 6. 提示词政策（模型名只出现在配置里）

- 所有 prompt 字段（`config.description`、`config.plugins[].config.prefix`）里**具体模型/厂商名计数为 0**：构建前 242 处 → 构建后 0（`evidence/v5/phase0/presets-rebuild.json` 的 `prompt_hygiene`；`meta/preset-build-report.json` 的 `prompt_hygiene.model_mentions: 0`、`per_preset` 35 项全 0）。测试不依赖计数器，会直接读取 `presets.js` 并用 `findModelMentions()` 再扫一遍。
- 唯一保留的 vendor 字样是 MCP **工具函数标识符** `qwen_image_generate` / `qwen_image_list` / `qwen_video_generate`（在 dc-13/14 的 prefix 里，共 22 次）；它们不是模型名，不能改名否则调用失效。测试会去掉这些工具 ID 后再做大小写不敏感的 `glm|deepseek|happywan|wan 2.7|qwen` 扫描，结果必须为 0。
- 提示词里不再重复旧的“模型纪律”段落；每个 preset 只有一段权威路由声明，说明：tier 来源（`model-registry tiers`）、默认段与 tier、升级目标/信号（或“无自动升级目标”）、预算门未开（付费/未确认计费需创始人逐次批准）。
- 具体模型名只允许出现在配置字段：`config.plugins[armywan-model-router].config.*`（primary/fallback/model/provider/segments）、`preset-meta.json` 的 `routing/model`、`roster.json` 的 `model/routing`。不得写进 `description` 或 `prefix`。

## 7. 测试与验证

```powershell
node --test tests/v5-routing-registry.test.mjs tests/v5-presets.test.mjs tests/workforce.test.mjs
node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs
node integrations/dsh-armywan-v5/scripts/build_roster.cjs --check
node integrations/dsh-armywan-v5/scripts/build_presets.cjs --check
node tools/check-v5-delivery.mjs
```

- `tests/v5-routing-registry.test.mjs`：Schema 接受 live registry / 缺少 `budgets` 拒绝；validator 零错误与计数（2 providers、5 models、7 tiers、20 segments、35 presets、10 default segments、6 个有 fallback 的段）；诚实性闸门（全部 UNVALIDATED / NOT_CONFIRMED、price_ref null、媒体 gated、付费关闭、UNVALIDATED 不可派发）；tier/segment 一致性（dc-16-01 no_fallback 有理由、qa_program_review 确定性并升级到 qa_semantic_review、升级跨 tier 且无环）；35 个默认段与旧 primary 映射（dc-12 确定性例外）；meta/presets.js/roster 与 `buildRouterConfig` 逐 preset 一致；提示词 0 模型名 + 权威声明；validator 负向用例（坏模型引用、无理由 no_fallback、UNVALIDATED 可派发、allow_paid 无 cap、tier fallback 被掏空、NOT_CONFIRMED 却填 price_ref、媒体能力不足、提示词模型数非 0、VALIDATED 无证据）；生成器连续两次重建摘要/字节一致、`--check` 通过。
- `tests/v5-presets.test.mjs` 已按新契约更新（覆盖 35 preset 路由元数据、媒体闸门、dc-12 确定性等）；`tests/workforce.test.mjs` 保留 35 人全员在岗/名单口径。
- `node tools/check-v5-delivery.mjs` 增加路由注册表/生成物一致性校验，当前 exit 0、violations 0。`dispatch_ready` 仍为 0、正式派发仍被诚实性闸门阻塞，这是预期状态，不是失败。

## 8. 已知边界与未完成项

- 本轮**没有**做真实模型 trial，也没有调用模型/计费接口。全部模型 `UNVALIDATED`、成本 `NOT_CONFIRMED`、`dispatch_ready:0`；正式派发需要真实 trial 证据后再更新 `binding_status`（带 `verification_ref`）并重建。
- 未安装到 live DSH profile（`installed_to_live_profile:false`）；是否安装由 lead/integration 决定。`isolated`/temp-copy 的 primary-swap smoke 已由 Portal 侧验证重建 CLI 能保持三处一致；它不构成模型 runtime 验证。
- `wan2.7-image-pro` / `happywan` 的公开列表价只记录在 `cost_status_source` 与 `evidence/v5/routing/billing/sources.md`，未写 `price_ref`，未当作账户价格。账号 tariff、额度、发票仍需创始人控制台确认（C1–C8）。
- qwen-token-plan-cn 的“Token Plan 订阅”只是 intended 标签；实际本地 endpoint 与 legacy key 形态不匹配，保守按付费处理。
- 旧文档（`docs/v5/phase0.md` 等）里“model-registry 未变、三模型旧分工”一类陈述由 lead/integration 统一清理；本切片不改 `final-report.md`、`delivery-ledger.json`、`requirements-v5.md`、`model-routing-plan.md`、Portal 或 trial 脚本。
- Portal 对 dc-12 的 `model:{provider:null,model:null}` 已做归一化并跳过 modelBindings；其 17/17 + 23/23 测试在 Portal 切片通过，不依赖本切片额外改动。
