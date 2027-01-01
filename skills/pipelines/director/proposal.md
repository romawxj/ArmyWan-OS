# Stage 2 · Proposal Director（提案与事前估价）

> 角色：创始人唯一必须点头的门口。先报价、再讲范围和取舍；没被批准之前，后面六段一个都不许跑。
> 上游参考：OpenMontage 的 proposal / cost-estimation 机制与 `proposal-director` 技能（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`）。
> 机器可执行实现：`packages/director/handlers.mjs` 的 `proposalHandler`，批准门在 `packages/director/engine.mjs`。

## 唯一目标

把研究简报变成**创始人能读懂、能比较、能批准**的提案 `artifacts/proposal.json`：2 个概念选项、选型理由、逐段执行计划、事前成本估算、预算上限、停止条件。

## 输入

- `artifacts/research.json`（`topic`、`angles`、`sources`、`facts`）。
- 流水线定义：`scene_count = 4`、`target_duration_s = 45`、`sentence_count = 8`。
- 预检选定的七段工具与 `spec.budget_cap_usd`。

## 步骤

1. 用 `estimateCost(toolRegistry, stageTools, {targetDurationS})` 逐段算钱：每条 line item 有 `stage / tool_id / unit / quantity / unit_cost_usd / subtotal_usd`。
2. 汇总：`estimated_total_usd = Σ subtotal_usd`、`paid_calls`、`external_calls`；与 `budget_cap_usd` 比较得到 `within_budget`。
3. 若 `estimated_total_usd > budget_cap_usd` → 立即 `BUDGET_EXCEEDED`，**不生成提案、不写任何后续产物**。
4. 给出 2 个概念选项（至少 2 个），各自写清 hook、angle、format、`estimated_cost_usd`、risk、tradeoff；选定一个并写 `selection_rationale`。
5. 写 `founder_summary`（一段人话：做什么、多久、多少钱、几处付费/外呼、不批准会怎样）。
6. 写 `execution_plan`（7 段，按序）、`approval {required:true, status:"pending", requested_from:"founder", gate:"proposal"}`、`stop_conditions[]`。
7. 写决策 `dec-proposal-01`：`alternatives` 列出被比较的概念选项。

## 输出契约

- 文件：`artifacts/proposal.json`；schema：`schemas/v3/director-proposal.schema.json`（`armywan.director.proposal.v1`）。
- 必需：`run_id`、`pipeline_id`、`title`、`created_at`、`founder_summary`、`concept_options`（≥2）、`selected_option_id`（∈ options）、`selection_rationale`、`cost_estimate{line_items, estimated_total_usd, budget_cap_usd, within_budget, paid_calls, external_calls}`、`execution_plan`、`approval`、`stop_conditions`。
- 决策日志：`decisions/proposal.json`（`dec-proposal-01`）。

## 通过条件

- 估算各项相加等于总额；`paid_calls = 0`、`external_calls = 0`、`estimated_total_usd = 0`（本地默认档）。
- `within_budget = true` 且总额 ≤ 预算上限；`execution_plan` 恰好是 `research → proposal → script → scene_plan → assets → compose → qa`。

## 批准门（本段之后、script 之前）

- `proposal` checkpoint 写入后，引擎必须看到 `approvals/proposal.json` 才允许进入 `script`。
- 批准记录 schema：`schemas/v3/director-approval.schema.json`；关键字段 `proposal_sha256` 必须等于当前 `artifacts/proposal.json` 的字节 sha256，`decision: "approved"`，`approved_by` / `approval_ref` / `decided_at` 必填。
- 无批准记录：`runPipeline` 返回 `status: "awaiting_approval"`（`next_stage: "script"`），单段 API `runStage({stage:"script"})` 抛 `APPROVAL_REQUIRED`。
- 提案被改动后旧批准失效：`APPROVAL_MISMATCH`（不会静默复用旧批准）。
- 批准入口：`approveProposal(runDir, {approved_by, approval_ref, note?, decided_at?})`；演练可用 `autoApprove: true` 写确定性本地批准（`approval_ref: "drill-auto-approval"`）。

## 禁止

- 不要先执行再报价；不要在未批准时调用后续阶段工具。
- 不要把估算写成"大概""看情况"；每项必须有 tool、单位和数量。
- 不要绕过预算上限或把 `paid_calls` 写成非 0。

## 恢复语义

提案 checkpoint 之后被 kill：续跑不会重算 proposal，直接读回原提案与批准记录（若存在）。若 kill 发生在 `proposal` 完成之前，则从 proposal 重来，哈希一致。
