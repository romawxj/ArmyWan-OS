# 内容生产、协作审核与发布契约（staging）

状态：2026-12-30。`integrations/stage-control/control-plane.mjs` 已实现纯校验函数。隔离 staging 中的真实文本模型已加载 `armywan-content-preflight` Skill，针对“智能睡眠抱枕”方向生成并通过**内部预检合同**；该草稿是待审假设，不是事实页或发布物。本轮**未生成真实视频/图片、未调用任何平台发布接口、未公开发布**。知识源、平台与账号注册当前仍为 `NOT_COLLECTED`，没有任何已验证的平台账号或发布批准。

## 1. 先有知识，再有内容

所有内容先沉淀知识，再进入策划、脚本、视觉和平台变体。知识源必须是可追溯、有人负责且有有效期的记录，不允许模型记忆、未经核实的健康/疗效结论或合成图片代替证据。

| 知识类别 | 至少回答的问题 |
|---|---|
| `product` / `business_goal` | 产品事实、商业模式、顾客目标与禁止承诺是什么 |
| `audience` | 目标用户、情境、痛点、可接受表达与禁忌 |
| `evidence` | 科学依据、证据等级、引用、限制条件，不夸大因果 |
| `brand` | 品牌人格、语气、视觉资产、标签和不可变的红线 |
| `asset` | 素材路径/授权/版权/肖像/音乐/使用限制、哈希与改版链 |
| `platform_rule` | 当前平台规则、权限、格式、审核与撤回能力，链接及复核时间 |

每个源的必填字段见 `integrations/content-knowledge/knowledge-source-registry.yaml`：`id, category, title, source, version, owner, valid_from, valid_to, credibility, content_hash, licence_or_authorization, truth_status`。健康、治疗、睡眠改善、心理疗愈、身体感受等未核实内容必须标 `UNVERIFIED`；`EXPIRED`/`REVOKED` 不得用于新发布。`control-plane.mjs` 的 `validateKnowledgeSource` 检查字段、状态、SHA-256 格式与有效期。

## 2. 一次基线，多平台变体

- 管家及市场、产品、品牌、科学/证据、视觉、平台角色共同确定一个 `content_baseline_id`：业务目标、受众、核心洞察、证据、主主张、创意、风险、素材清单、责任人与审批人。
- 每个平台只从一个基线派生一个 `platform_variant_id`，记录标题/文案、裁切、字幕、封面、标签、CTA、媒体、尺寸/时长、隐私状态与平台限制。禁止平台版本偷偷改变事实主张。
- 每次实际生成（文本/图/音视频）记录模型/能力/账号引用、提示词版本、输入资产 manifest、分辨率/时长/预计与实际费用（若计费）、输出哈希、授权与用途。`MODEL_CAPABILITY_BLOCKED` 是失败关闭，不是静默换弱模型。
- 在生成/计划时同时计算并保存 `content_fingerprint` 与 `idempotency_key`；相同内容的重复提交不得再创建一次外部发布。未知提交状态先向平台查询/对账。

## 3. 首轮方案必须包含的交付物

面向老板的首轮方案不是一句“可以发”，至少包含：目标与受众、基于知识的洞察、核心信息/钩子、科学证据与不可证实项、内容矩阵（各平台做哪些内容及 KPI）、脚本或分镜、视觉/音频方向、素材与授权、标题/封面/标签/CTA、各平台限制与审核路径、风险/费用/权限、所需账号与是否付费/外发、测试方案、发布后衡量与回滚。

任何真实平台发布后的复盘只能引用真实平台回执；草稿创建成功、HTTP 200、提交任务成功、浏览器按钮被点击都不能单独证明 `PUBLISHED`。

## 4. 从草稿到发布的状态机

状态定义在 `integrations/content-platforms/publish-policy.yaml`：

`DRAFT_CREATED → READY_FOR_REVIEW → APPROVED_FOR_PUBLISH → SUBMITTED → PROCESSING → PUBLISHED`

异常分支包括 `PLATFORM_REJECTED`、`FAILED_RETRYABLE`、`FAILED_TERMINAL`、`RECALLED_OR_DELETED`；`PUBLISHED` 只能由平台证据进入，不能由调用方自行标记。`transitionPublishState` 只允许相邻合法目标；未知状态一律 `BLOCKED`。

生成/制作草稿在绑定有效账号/scope 与平台后可自动执行，但仍需审批通道才可真实付费调用。**正式外发必须**满足以下条件：

1. `evaluatePublishGate` 通过：环境、平台、渠道、账号引用/状态/scope、知识源、四类审核（事实、品牌、版权、平台）、变体字段与限制、内容指纹、幂等键、风险声明均有效。
2. `publication_kind=external_public` 不能发生在 staging；production 又必须创始人放行，本仓库不能替代。
3. 匹配的显式批准或有效范围的预授权，`paid_action`、`external_recipient` 与金额/范围在批准内。
4. 平台真实回执，包括任务 ID、时间、账号引用、媒体 ID/URL、最终状态、审核/错误、证据哈希、内容版本与资产哈希。

`evaluatePublishGate` 是纯函数。即使测试 fixture 返回 `allowed:true`，也只代表该契约实验通过，`execution_performed` 永远为 `false`、外部调用数为 0；它不会创建草稿或发布。

## 5. 审核职责与风险

- **事实审核**：每条健康/产品/比较/效果主张有有效证据；没有证据则不写成事实。
- **品牌审核**：人格、视觉、语气和受众边界；与老板已锁方向一致。
- **版权/肖像/音乐审核**：资产来源、许可、授权期限、平台允许的使用范围、AI 生成披露要求。
- **平台审核**：规则来自该平台当时有效的官方文档，并记录复核日期/版本；本地测试无法替代平台实际审核。
- 高风险健康、治疗、医疗、心理支持内容不得以营销包装暗示诊断/治疗，涉及危机的人群要有适当安全指引。
- 外层平台表单中的“公开/隐私/通知订阅者/@/话题/购物/小程序”等开关是独立风险，不得由默认值替老板作决定。

## 6. 发布后、失败与撤回

- `SUBMITTED`：只证明已向平台提交；仍需 `PROCESSING`/`PUBLISHED` 等平台最终状态。
- `FAILED_RETRYABLE`：只允许在有限次数、同一幂等键、范围未变且有对账证据时重试；超限转人工。
- 结果未知（超时、断线、浏览器丢回执）：先查询平台/原任务，不重新提交；重复发布比晚回执更危险。
- 平台拒绝：保留拒绝码/原因，不自动无限重试；需修正内容/权限后再审批新版本。
- 撤回不是本地删文件：停止后续派发，撤销未提交，若平台支持则请求删除/隐藏/下架，记录曝光范围、保留回执并通知创始人。
- 账号过期/范围变化/二次验证/风控：标 `REAUTH_REQUIRED`、`SCOPE_CHANGED` 或交人工处理；不得绕过验证码、风控或审核申请。

## 7. 本轮 internal preflight 的结果与边界

- 真实调用证据：`integrations/content-rehearsal/verification.json`。隔离 staging 的 `qwen-token-plan-cn / deepseek-v4.1-flash-1214` 真实读取目录并调用唯一 `skill` 工具加载 `armywan-content-preflight`；工具结果回传了 Skill 正文，最终模型消息为严格 JSON，`passed:true`、`validation_errors:[]`。观测到 2 条 model assistant 消息（一次加载 Skill、一次给出最终内容），没有改派其他模型。
- 该次模型输出保存在 `integrations/content-rehearsal/pillow-preflight-20261230-01.json`（模型原始输出 SHA-256：`f1140cbcd8383d49b1ca66819b01b796db5b20d723c281ae350e96c77c449dd2`）。它是 `ARMYWAN_STAGING_CONTENT_PREFLIGHT_V1` 内部草案，`publishability=CONTENT_BLOCKED_KNOWLEDGE_MISSING`；其中 `fact_firewall` 五类已核实事实/授权资产数组全为空，`external_actions_performed=[]`。
- Skill 产出 7 类知识缺口请求、9 个只作机会假设的洞察、5 个方向（推荐 DIR-A：同一夜晚的极简日常叙事）、七类缺口未补齐时不写成事实，给出五镜 20 秒 9:16 草案、六平台语气草案及四审阻断项。知识缺口请求登记在 `integrations/content-knowledge/knowledge-source-registry.yaml` 的 `pending_sources`，每项 `status: NOT_COLLECTED`、`verified_claim: null`，不是已核实事实。
- 真实缺口/授权操作卡在 `integrations/content-rehearsal/owner-action-cards.yaml`：一张业务事实输入卡、六张平台登录/授权卡；全部为 `WAITING_FOR_OWNER_*`，明确没有自动付费或外发权限。技术 YAML/MCP/bundle/patch/配置由 DSH 负责，老板只提供业务事实或完成必要授权。
- 模型是 `read-only`，只启用了 `skill` 工具；写文件、网络、子代理、插件等工具被禁用。平台规则仍只是待 staging 复核的官方来源声明，六平台 `staging_verified:false`、账号 `NOT_TESTED`，未验证任何平台发布入口或权限。因此 `evaluateFinalRequirements()` 当前仍因知识源为空、平台/账号未验证等阻断；不能把内部预检草案当实际发布清单或业务成果。
