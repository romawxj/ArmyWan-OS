# ArmyWan-OS v5 — 模型路由优化报告（registry v3）

> 执行日期：2027-01-01（Asia/Shanghai）｜基线提交：`0b04e5e`；本报告的改动以最终 `main` 提交为准。
> 计划依据：[`model-routing-plan.md`](model-routing-plan.md)（2027-01-01 创始人批准，取代 [`requirements-v5.md`](requirements-v5.md) §5.2 的旧固定绑定表）。
> 机器事实源：[`integrations/dsh-settings/model-registry.yaml`](../../integrations/dsh-settings/model-registry.yaml)（registry v3，sha256 `a169f7d8105852d7142f74fd1699de341463545edbc4394503b7a0bf81cd2694`）。
> 本报告为**当前模型路由专项**的读数；旧 [`final-report.md`](final-report.md) 中 3/27/5 的模型计数是 Phase 0 时点的历史快照，不再代表当前绑定。总台账 `docs/v5/delivery-ledger.json` 的总体结论仍为 **可试用（TRIAL_ONLY）**，没有因本次改动放宽为"可干活"。

## §11 固定格式结论块

```
【结论】可试用（模型路由改造已落地、结构与离线验证通过；真实试跑只覆盖文本 cheap/strong/vision 三档与 16/20 职责段，媒体图像/视频/语音没有真实调用，全部模型 UNVALIDATED，计费 NOT_CONFIRMED，5 项验收未全部通过，不能写"可干活"）
对账结果：旧 §5.2 固定绑定表被 model-routing-plan.md 取代；model-registry.yaml 升级为 v3（2 providers / 5 models / 7 tiers / 20 routing_segments），35 个预设、35 行 mapping、roster 已按注册表重建；旧 7 角色绑定已回退 UNVALIDATED；旧模型计数 3/27/5 不再有效；未再接入新的真实 provider
三单结果：T1 技术通过 / 创始人签字 PENDING（费用未确认）｜ T2 技术通过 / 创始人签字 PENDING（费用未确认）｜ T3 技术通过 / 创始人签字 PENDING（费用未确认）；本专项未改写三单证据
未验证项：全部 5 个模型仍 UNVALIDATED；qwen-token-plan-cn 的实际计费形态与凭据未确认（本地用 legacy sk- 与 dashscope endpoint，非已确认 Token Plan）；真实试跑只发生在计费纠偏之前（23 个成功响应 + 1 个 404 + 4 个中止演练响应），纠偏后 0 次新调用；media_image / media_video 被预算门 blocked；media_speech 无模型；20 段中 4 段未完成（2 blocked + 2 无模型）；35 个默认段只有 34 个有旧真实 smoke 复用（dc-12 现为 deterministic）且 0 个新 preset-bound 调用；正式 DSH 桌面重启、MCP 握手、桌面 GUI 实时切换未验证；Portal "真实改档"只在临时副本 CLI 冒烟，未改实时注册表/已装预设有意生效；创始人未执行一次真实档位变更
仍保持 false 的旗标：production_dispatch_allowed=false、migration_ready=false、external_publish_allowed=false、paid_action_allowed=false、live_profile_switch_allowed=false、founder_signature_verified=false、ui-settings.enabled=false；另有 allow_paid=false、caps=0、dispatch_ready=0/35、所有模型 binding_status=UNVALIDATED / cost_status=NOT_CONFIRMED  外部发布：仍为创始人手工
```

**读法**：这里的"可试用"是总台账的既有结论；模型路由专项本身是 **部分验收通过（not accepted as all-green）**。任何人不得引用本报告把"3 档真实调用/16 段覆盖"说成"全部模型就绪/可干活"。

## 1. 改了什么

| 交付 | 落盘位置 | 证据 |
|---|---|---|
| 单一事实源 v3 | `integrations/dsh-settings/model-registry.yaml`：providers、5 models、7 tiers、20 routing_segments、routing_policy、budgets；legacy 键保留 | `evidence/v5/routing/coverage.json`、`phase0/registry-sync.json` |
| 注册表校验/Schema | `schemas/v5/model-routing.schema.json`、`integrations/dsh-armywan-v5/scripts/routing-registry.cjs`（`validateRegistry()`） | `tests/v5-routing-registry.test.mjs` |
| 生成器 | `integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs`；从注册表重算 meta → `presets.js` → `cordis.patch.yml` → `roster.json` → `roles/mapping.md`；连续重建字节一致，`build_roster.cjs --check` / `build_presets.cjs --check` fresh | `evidence/v5/phase0/presets-build.json`、本次 `build_* --check` 输出 |
| Prompt 的模型名清理 | 生成后的 35 个预设 prompt 中具体模型名 **242 → 0**；每段只留权威路由声明（tier/升级信号/预算门），模型名只在配置字段 | `tests/v5-routing-registry.test.mjs`、coverage |
| 路由执行器 | `tools/routing-engine.mjs`、`routing-trial.mjs`、`routing-evidence.mjs`、`routing-trials-runner.mjs`：分级主备、最多 1 次升级、同级 fallback、预算门、校验器、脱敏摘要 | `evidence/v5/routing/trials/`、`segments/`、`escalation/`、`fallback/` |
| Portal "模型与配额" | `apps/portal/v5-routing.mjs`、`portal/v5-routing.js/css`；入口 `#routing`；API `/api/v5/routing/{state,draft,confirm,budgets,trial}`；草稿→确认→审批回执→重建，变更审计 | `evidence/v5/routing/portal/routing.png`、`screens.json`、`routing-top.png`；`docs/v5/routing-portal.md` |
| 记录/对账 | 20 段、35 preset 默认段覆盖、23 个真实成功响应、1 个 404、4 个中止演练响应；覆盖 `coverage.json` | `evidence/v5/routing/coverage.json`、`preset-default-coverage.json` |
| 计费调查 | `docs/v5/routing-billing.md`、`evidence/v5/routing/billing/{summary.json,sources.md}`：**NOT_CONFIRMED / account-level UNKNOWN / risk HIGH**；未打开账户控制台、未访问账单 | `evidence/v5/routing/billing/**` |
| Provider 接入指南 | `docs/v5/routing-provider-onboarding.md`、`integrations/dsh-settings/provider-onboarding.template.yaml`、`schemas/v5/provider-onboarding.template.json`、`tools/validate-routing-provider.mjs`；18 个离线测试，模板与 2 个 DRAFT 例通过校验；**没有真实接入新 provider**；语音保持 reserved/null | `tests/v5-routing-provider.test.mjs` |

## 2. 当前模型拓扑（截至 2027-01-01 16:25 CST）

- `qwen-token-plan-cn`（文本/视觉；`billing_mode: per_generation` 保守口径，意图为 `subscription_quota`、状态 NOT_CONFIRMED）承载 `deepseek-v4.1-flash-1214`（cheap + strong，1,000,000 context）、`glm-5.3`（strong）、`qwen3.8-flash`（vision）。
- `happywan` 承载 `wan2.7-image-pro`（media_image）与 `happywan`（media_video）；两者都是 per_generation、gated。
- `media_speech` 无模型（primary=null，UNVALIDATED）；`deterministic` 是无模型伪层（`calls_model:false`）。
- **全部 5 个模型**：`binding_status: UNVALIDATED`、`cost_status: NOT_CONFIRMED`、`price_ref:null`、`gated:true`；所有 provider 都 gated；`budgets.allow_paid=false`、`per_task_cap=0`、`per_generation_cap=0`。
- 35 预设默认段：`glm-5.3` 2 个、`qwen3.8-flash` 5 个、`deepseek-v4.1-flash-1214` 27 个、deterministic 无模型 1 个（`dc-12` → `qa_program_review`）；`model_runtime_verified=34/35`，`dispatch_ready=0/35`，在岗 10 / 休眠 25。
- `routing_policy.escalation.max_per_segment=1`；fallback 仅同级；`unknown_cost_treated_as_paid=true`；`media_requires_approval=true`。旧 7 个 `assigned_roles` 已从 `STAGING_VERIFIED_NOT_RELEASED` 回退为 `UNVALIDATED`。

## 3. 验收标准逐项（plan §8）

| # | 验收条件 | 当前结果 | 证据 |
|---|---|---|---|
| 1 | 每个 tier 至少一次真实调用（不接受合成） | **部分**：cheap ×2、strong ×1、vision ×1 真实 completed；media_image / media_video blocked、无调用；media_speech 无模型；deterministic 不调用 | `evidence/v5/routing/trials/index.json`、`coverage.json` |
| 2 | 每个职责段至少一次真实调用（模型/时间/额度或成本/升级） | **部分**：16/20 completed；2 blocked（`producer_image`、`producer_video`）；2 无模型（`qa_program_review`、`producer_speech`） | `evidence/v5/routing/segments/index.json`、`coverage.json` |
| 3 | 升级与 fallback 各至少真实触发一次 | **通过（范围受限）**：`researcher_extract` 的 `low_confidence` 自然触发 cheap→strong，恰好 1 次；`researcher_synthesis` 对不存在的 primary 名得到真实 HTTP 404 后同级 fallback 成功 | `evidence/v5/routing/escalation/real-escalation.json`、`fallback/real-fallback.json` |
| 4 | 计费形态有证据 | **未通过**：全部 `NOT_CONFIRMED`；无可核对的账户/额度/账单；不声称订阅或已充值 | `docs/v5/routing-billing.md`、`evidence/v5/routing/billing/summary.json` |
| 5 | Portal 改一次档位 → 注册表、DSH 预设、任务页显示一致 | **部分/仅自动化冒烟**：真实 CLI 临时副本上 draft→confirm→rebuild 后三处 CONSISTENT；实时页三处也 CONSISTENT；**未对正式注册表执行一次"有意生效"的变更**（需创始人确认），故不能算创始人真操作验收 | `docs/v5/routing-portal.md`、`evidence/v5/routing/portal/*` |

**结论**：5 项未全部通过。能确认的只有"路由结构+真实文本路径证实可行、升级/fallback 各 1 次真实发生、Portal 自动化一致"；不能确认的是"全部模型/全部段真实可用、计费已定、正式派发已放行"。

## 4. 真实试跑的执行顺序与关键 caveat

1. **试跑轮（08:09Z–08:16Z，registry sha `745816c4…`）**：23 个 headline 成功响应 = 16 个职责段 primary + 4 个 tier 试验 + 2 个升级调用 + 1 个 fallback 成功。另有 1 个 HTTP 404（primary 不存在，用于触发 fallback 的失败探针）、2 次中止的 escalation drill 的 4 个响应、以及此前开发探针；**这些都不是最终覆盖计数**。全部为真实 provider HTTP 响应，有 provider 响应 id / finish reason / usage / 耗时 / 有界输出摘录。
2. **计费调查后纠偏（08:25Z–08:41Z）**：发现本地 `qwen-token-plan-cn` 的 baseURL 是 `https://dashscope.aliyuncs.com/compatible-mode/v1`、凭据是 legacy `sk-` 类，而官方 Token Plan 要求 `token-plan.maas.qianwenaiapi.com` 与 `sk-sp-` 专用 key；**可能实际是 pay-as-you-go**。因此把全部 provider/model 设为保守 `per_generation` / `NOT_CONFIRMED` / `gated:true`，`allow_paid=false`、caps=0，并重录 coverage。
3. **纠偏后 0 次新的 provider 调用**；覆盖只从既有证据重算。现在直接重跑 trial 会在联系 provider 前被预算门 blocked（exit 3、零花费），除非创始人明确批准预算/计费。**故当前真实调用证据全部发生在计费纠偏之前**，不能冒充"在已确认计费下取得"。
4. **升级与 fallback 的含义边界**：升级只演示了 `low_confidence` 一类失败；fallback 只演示了真实 `model_not_found` HTTP 404 一类故障，未演示 timeout / quota_exhausted / provider_unavailable 的同类触发。不能写"所有升级/故障类型均已验证"。
5. **模型状态诚实性**：真实响应成功不等于 `binding_status=VALIDATED`（还需要明确的 role/capability 验收与正式验证记录）；目前全部保持 UNVALIDATED、`isModelDispatchable()` 全 false。`dispatch_ready=0/35` 仍是预期。
6. 覆盖里的 34/35 旧 smoke 复用是 Phase 0 的旧绑定 smoke 证据（当时用 `glm-5.3` 等旧默认），只有 1 个 `dc-12` 因当前改映射到 deterministic 无模型而不匹配；**0 个新的 preset-bound 调用**。不要把旧 smoke 的 `model_runtime_verified` 当作新路由已经全量实测。

## 5. 计费与预算门（必须与真实试跑一起读）

- **Verdict `NOT_CONFIRMED` / account UNKNOWN / risk HIGH**。公开列表价只当公开价：`happywan` 视频 0.30 / 0.60 / 1.20 CNY/秒（480/720/1080P），`wan2.7-image-pro` 0.50 CNY/张；它们不是账户账单，也没有被填入 `price_ref`。
- 本地凭据名与 DSH 配置已做只读元数据核对，**没有把任何 key 值写进仓库/Portal/报告**；`QWEN_HAPPYWAN_API_KEY` 在凭据库中不存在，图像/视频按插件 alias 可能回落到 legacy `QWEN_TOKEN_PLAN_CN_API_KEY`；这意味着资源归属不可确认，且可能是 paygo。
- 创始人需要按 [`routing-billing.md`](routing-billing.md) 的 C1–C5 到官方控制台确认：Token Plan 是否真实存在、Credits 总量/已用/重置、是否发生 paygo 扣费、账号/折扣/region、以及媒体实际账单；取得带日期的控制台证据前，`cost_status` 不得写 `CONFIRMED`，`allow_paid` 不得打开。
- 默认 `budgets`：`allow_paid:false`、`per_task_cap:0`、`per_generation_cap:0`、`unknown_cost_treated_as_paid:true`、`over_cap_action:freeze_pending_founder_approval`。这些字段 Portal `#routing` 可编辑但每次变更需确认并留审计；当前均保持关闭。

## 6. Portal "模型与配额"与真实页面

- 入口：`http://127.0.0.1:4318/#routing`（左侧 `04 模型与配额`）；无密钥输入框。顶部读 registry v3 的 sha/时间；CONSISTENCY 区实时对照 registry ↔ DSH presets ↔ roster；DRAFT 区按 tier 选主/备选，保存到 `var/v5/routing-draft.json`，确认时提交审批并调用 `rebuild_from_registry.cjs`；`/api/v5/routing/{state,draft,confirm,budgets,trial}`，trial 受预算门和审计约束。
- 已实测：Portal HTTP 测试 7/7；真实 `routing.png`（1440×5678）与 `screens.json` 记录 `#routing`、`模型与配额`、三处 CONSISTENT；`routing-top.png` 是 1440×1700 的可读裁剪，视觉检查确认页面真实渲染。小问题：主模型下拉文本略截断、候选自身 checkbox 只是 disabled（不会作为 fallback 提交）、侧栏两套编号重复——均不阻塞功能。
- 临时副本冒烟：复制 repo 到临时目录后 draft→confirm→真实 rebuild 成功，`build_meta/presets/roster` 均 true、35 presets、8 个 strong 段按规则重写、一致性 CONSISTENT；trial POST 被预算门 blocked（未调用模型）。**实时注册表未被这项冒烟改动**。
- **仍缺**：创始人本人做一次真实的、有意的档位变更并核对任务页显示；本次不能把临时副本/自动化测试当作这一步已完成。

## 7. 文档、旧说法与冲突修订

- `docs/v5/requirements-v5.md`：顶部加后续修订说明，标明 §5.2 已被模型路由计划取代，原文保留作历史。
- `docs/v5/phase0.md`：顶部加历史快照说明；§0/§3/§4 旧 3/27/5 计数、固定绑定表、"model-registry.yaml 未改"等明确标为 Phase 0 时点，不再当作现状；当前值指向本报告/registry。
- `docs/v5/final-report.md`：顶部和 §3 加 supersession 说明，§10 加路由专项证据索引；旧固定块与三单数字未改，总体结论未放宽。
- `README.md`：更新入口为 6 个（含 `#routing`），新增"模型与配额（registry v3）"小节，注明旧 Phase 0 smoke 的模型读数属于旧绑定、真实试跑与未验证项，以及凭据/预算门；说明 `dispatch_ready=0`、`production_dispatch_allowed=false`。
- `docs/v5/troubleshooting.md` §2 重写为 registry v3 排障（旧固定绑定/设置页只读说法不再适用）；`docs/v5/runbook.md` 新增 §2.1 路由维护命令与诚实闸门。
- `integrations/dsh-armywan-v5/scripts/build_roster.cjs` 的两条 verification 文案由"35/35 true"改为"旧 smoke 35/35；registry v3 后 34/35，dc-12 deterministic"；重生成 `roster.json` 与 `roles/mapping.md` 并 `--check` fresh。
- 修正 `docs/v5/routing-portal.md` 的临时副本冒烟日期笔误（2026-01-01 → 2027-01-01）。
- 审计报告 `docs/v5/audit-report.md` 为时点快照，不追溯改写；历史证据保留。

## 8. 验证命令与当次结果

```powershell
# 全量
npm test                         # 347 tests / 347 pass / 0 fail (2027-01-01 17:54 CST，CI 可移植性修复后)
npm run verify                   # 18/18 pass
node tools/check-v5-delivery.mjs --json   # ok=true, verdict=可试用(TRIAL_ONLY), violations=0, gaps=5, warnings=1
# 聚焦路由
node --test tests/v5-presets.test.mjs tests/v5-routing-registry.test.mjs tests/v5-routing-trials.test.mjs tests/v5-routing-provider.test.mjs tests/v5-portal-routing.test.mjs
# 71 tests / 71 pass / 0 fail (2027-01-01 17:19)
node integrations/dsh-armywan-v5/scripts/build_roster.cjs --check   # fresh, 35
node integrations/dsh-armywan-v5/scripts/build_presets.cjs --check  # fresh, 35
```

- `v5:check` 的 5 个 gaps 仍是既有的：创始人签字 PENDING ×3、DSH 桌面重启未验证、Qwen 凭据未验证；`warnings` 为 `AUDIT_BASELINE_HEAD_DIFFERS`。**没有任何违规（violations=0）**，但这不等于模型路由验收全过。
- **最终 CI（2027-01-01 17:57 CST）**：run [`53122097454`](https://github.com/romawxj/ArmyWan-OS/actions/runs/53122097454) @ `cd02d74` — **success**；`npm ci`、`npm run generate`、生成物已提交检查、`npm test`、`npm run verify`、staging gates、drill、recovery 全部通过。此前的 CI 暴露了仅在干净环境出现的路径/凭据耦合（硬编码 `E:/ArmyWan` 技能目录、临时副本无 legacy cache、无本地凭据断言），已由 `b414816` 与 `cd02d74` 修复并以隔离测试回归。
- **最终干净 clone（2027-01-01 17:58 CST）**：`E:\dsh-workspace\.scratch\clone-routing-final` @ `cd02d74` — `npm ci` exit 0；`npm test` **347 tests / 345 pass / 2 skipped / 0 fail**；`npm run verify` **18/18 pass**；`node tools/check-final-requirements.mjs` exit 0（`configuration_valid=true`, `ready=false`, `verdict=BLOCKED`）；`git status --short` 为空。`v5:check` 在 clone 中按设计 exit 1（3× `LEDGER_OVERCLAIMS_ORDER`，`gaps=27`，`warnings=4`，secretScan 470/0），因为 `deliverables/v5` 本来就只在本地、未纳入 Git，不是追踪合同门槛。证据：[`evidence/v5/routing/clean-clone/summary.json`](../../evidence/v5/routing/clean-clone/summary.json) 及同目录日志。

## 9. 未验证项与未完成项（逐项）

1. 5 个模型全部 `UNVALIDATED`；正式派发 0/35 accessible（`dispatch_ready=0`、`isModelDispatchable()` false）。
2. 计费 `NOT_CONFIRMED`；Token Plan vs paygo 未确认；无账户额度/账单/扣费证据；真实调用发生在纠偏前，可能存在未确认费用。
3. 媒体：`media_image`、`media_video` 被预算门挡住（未调用）；`media_speech` 无模型。
4. 20 职责段中 4 段无真实完成：2 blocked、2 无模型；35 默认段中 34 个只复用旧 smoke（1 个 dc-12 deterministic 不匹配），0 个新的 preset-bound 调用。
5. 升级只演示 `low_confidence`；fallback 只演示 `model_not_found`(404)；timeout/quota/provider_unavailable 类故障没有真实演练。
6. Portal 真实档位改动只在临时副本 CLI 冒烟，未在正式注册表执行有意生效变更；因此创始人"改一次档位后三处一致"的完整验收未由真人完成。
7. 没有接入真实新 provider；接入指南与 validator 只是流程；语音/媒体备选通道没有注册。
8. DSH 桌面主程序重启、桌面 GUI 实时按角色选模型、MCP 握手、Qwen 图像/视频真实调用仍未验证（沿用总台账的 gaps）。
9. 三单 T1/T2/T3 的创始人签字均 PENDING，费用均未确认；本专项不改三单证据与总体"可试用"结论。
10. 总台账的 `AUDIT_BASELINE_HEAD_DIFFERS` 警告仍在；`production_dispatch_allowed` 等 5 个发布旗标仍 false。

## 10. 证据索引

- 计划与注册表：[`model-routing-plan.md`](model-routing-plan.md)、[`integrations/dsh-settings/model-registry.yaml`](../../integrations/dsh-settings/model-registry.yaml)、[`schemas/v5/model-routing.schema.json`](../../schemas/v5/model-routing.schema.json)
- 真实试跑：[`evidence/v5/routing/trials/index.json`](../../evidence/v5/routing/trials/index.json)、[`segments/index.json`](../../evidence/v5/routing/segments/index.json)、[`coverage.json`](../../evidence/v5/routing/coverage.json)、[`preset-default-coverage.json`](../../evidence/v5/routing/preset-default-coverage.json)、[`escalation/real-escalation.json`](../../evidence/v5/routing/escalation/real-escalation.json)、[`fallback/real-fallback.json`](../../evidence/v5/routing/fallback/real-fallback.json)
- 计费：[`routing-billing.md`](routing-billing.md)、[`evidence/v5/routing/billing/summary.json`](../../evidence/v5/routing/billing/summary.json)、[`sources.md`](../../evidence/v5/routing/billing/sources.md)
- Portal：[`routing-portal.md`](routing-portal.md)、[`evidence/v5/routing/portal/routing.png`](../../evidence/v5/routing/portal/routing.png)、[`screens.json`](../../evidence/v5/routing/portal/screens.json)、[`routing-top.png`](../../evidence/v5/routing/portal/routing-top.png)
- 生成器/指南：[`routing-registry.md`](routing-registry.md)、[`routing-trials.md`](routing-trials.md)、[`routing-provider-onboarding.md`](routing-provider-onboarding.md)、`tools/{routing-engine,routing-trial,routing-evidence,routing-trials-runner,validate-routing-provider}.mjs`、`integrations/dsh-armywan-v5/scripts/{routing-registry,rebuild_from_registry}.cjs`
- 测试：`tests/v5-routing-registry.test.mjs`、`tests/v5-routing-trials.test.mjs`、`tests/v5-routing-provider.test.mjs`、`tests/v5-portal-routing.test.mjs`、`tests/v5-presets.test.mjs`
- CI 与干净 clone：run [`53122097454`](https://github.com/romawxj/ArmyWan-OS/actions/runs/53122097454)、[`evidence/v5/routing/clean-clone/summary.json`](../../evidence/v5/routing/clean-clone/summary.json)
- 台账与总报告：[`delivery-ledger.json`](delivery-ledger.json)、[`final-report.md`](final-report.md)、`evidence/v5/ledger/check-run.json`
