# Stage 3 · Script Director（事实句脚本）

> 角色：把批准过的提案写成 8 句旁白。每一句要么是**挂知识源 ID 的事实句**，要么明确标 `hypothesis`；没有第三种。
> 上游参考：OpenMontage `script` 产物 schema 的 source/hypothesis 思想与 `script-director` 技能（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`）。
> 机器可执行实现：`packages/director/handlers.mjs` 的 `scriptHandler`；审计器：`packages/director/citation.mjs`。

## 唯一目标

产出 `artifacts/script.json`：8 句、45 秒、逐句带 `kind` 与 `source_id` 的脚本，并附带可被 QA 复算的 `citation_summary`。

## 输入

- `artifacts/research.json`（`facts[]` 每条 `{id, source_id, text}`，`hypotheses[]`）。
- `artifacts/proposal.json`（批准范围与时长）。
- 批准记录 `approvals/proposal.json`（没有它引擎不会进入本段）。
- 工具 `local.script.composer`；可选覆盖 `scriptPlan`（句子角色/事实映射）与 `scriptDurations`（十分之一秒时长）。

## 句子契约（字段级，schema 会强制）

```json
{
  "id": "s-02",
  "role": "body",
  "kind": "fact",
  "text": "事实的逐字原文",
  "start_s": 4.0,
  "end_s": 10.5,
  "source_id": "lc-01",
  "fact_id": "fact-01"
}
```

- `kind: "fact"`：`source_id` 必须是 research 中存在的知识源 ID（`lc-*`），**必须**带 `fact_id`；`text` 必须与该 fact 的 `text` 逐字相同；fact 的 `source_id` 必须等于句子的 `source_id`。
- `kind: "hypothesis"`：`source_id` 必须字面为 `"hypothesis"`，**不得**带 `fact_id`。
- 不得把 `fact-*` 填进 `source_id`；不得引用未在 research 出现的来源。

## 步骤

1. 读 research 与 proposal；默认按 `SCRIPT_PLAN`：s-01 hook（假设）、s-02…s-07 六条事实、s-08 cta（假设）。
2. 用 `scriptDurations`（十分之一秒）累加出 `start_s / end_s`，保证从 0 开始、连续无缺口，最后一句 `end_s = 45.0`。
3. 生成 `sentences[]` 与 `citation_summary`。
4. 调用 `auditCitations(script, research)` 自检：`coverage === 1`、`errors.length === 0`；不通过则 `CITATION_UNRESOLVED` / `CITATION_COVERAGE_BELOW_100`，不写产物。
5. 写决策 `dec-script-01`（如：事实密度 vs 节奏；`alternatives` 至少 2 个）。

## 输出契约

- 文件：`artifacts/script.json`；schema：`schemas/v3/director-script.schema.json`（`armywan.director.script.v1`）。
- 必需：`run_id`、`proposal_sha256`（绑定被批准的提案）、`created_at`、`sentences[]`（≥3）、`citation_summary`、`total_duration_s`。
- `citation_summary`：`{total_sentences, fact_sentences, hypothesis_sentences, cited_fact_sentences, coverage}`，其中 `coverage` 恒为 1（100%）。
- 决策日志：`decisions/script.json`。

## 通过条件

- 每句都带 `kind` 和 `source_id`；事实句 100% 有真实来源并可逐字回指；假设句明确标 `hypothesis`。
- 句子时间轴连续、总时长等于提案的 45 秒；`citation_summary` 与审计器复算结果完全一致。

## 拒绝与回退

- 脚本输入不合法 → `SCRIPT_INPUT_INVALID`；引用审计失败 → `CITATION_UNRESOLVED` / `CITATION_COVERAGE_BELOW_100`，不写 checkpoint；QA 会把引用问题 `rework_to: "script"`。

## 禁止

- 不要为了顺口改写事实句原文；改写会破坏逐字回指。
- 不要把假设伪装成事实，也不要引用 `local://` 以外的网络来源（本档只允许本地卡）。
- 不要在没有有效批准记录时执行本段。

## 恢复语义

本段 checkpoint 记录了提案与批准的绑定；从 kill 续跑时只重算未完成段，已完成的 research/proposal 不重跑。批准记录不匹配现行提案时 `APPROVAL_MISMATCH`。
