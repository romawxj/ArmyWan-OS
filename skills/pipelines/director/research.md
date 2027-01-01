# Stage 1 · Research Director（资料研究）

> 角色：导演流水线的第一位导演。只负责把"可被引用的本地事实"摆上桌，不做脚本、不报价、不生成画面。
> 上游参考：OpenMontage `skills/pipelines/explainer/research-director.md`（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`），改写为本地知识卡版本。
> 机器可执行实现：`packages/director/handlers.mjs` 的 `researchHandler`。

## 唯一目标

把一组**本地知识卡**（`lc-*`）整理成一份可引用的研究简报 `artifacts/research.json`：
- 保留每张卡片的来源元数据（发布者、渠道、URL、取回时间、内容 sha256）；
- 抽出带稳定编号的事实 `fact-NN`，每条都挂在 `source_id` = 卡片 ID 上；
- 明确区分**事实**（挂来源）与**假设**（`hyp-*`，不冒充事实）。

## 输入

- `run.json` 里的 `topic`、`audience`、`pipeline_id`、`seed`。
- 本地知识卡（默认 `packages/director/fixtures.mjs` 的 `LOCAL_CARDS`，共 4 张卡、8 条事实）与假设（`LOCAL_HYPOTHESES`）。
- 工具注册表中 `research` 段的本地工具 `local.research.cards`（free / local / 0 network）。

## 步骤

1. 校验输入：至少 3 张卡、至少 3 条事实；卡 ID 不能是 `hypothesis`，不能重复；每张卡有标题、正文、URL、发布者、渠道、取回时间。
2. 为每张卡计算 `content_hash = sha256(正文 UTF-8)`，写入 `sources[]`。
3. 把卡片里的事实摊平为 `facts[]`：`{id: "fact-01", source_id: "lc-01", text, confidence}`。`text` 必须逐字复制，后续脚本事实句会要求与这里完全一致。
4. 提出 2 个可选叙事角度 `angles[]`，每个都列 `source_ids`；角度只能引用已有卡片。
5. 透传假设 `hypotheses[]`（`id: "hyp-01"`），供脚本用 `hypothesis` 标记。
6. 写两条决策：流水线选择（`dec-pipeline-01`）与角度选择（`dec-research-01`）。角度决策的 `alternatives` 至少包含 `angle-01` 与 `angle-02`，`selected` 必须是其中之一。

## 输出契约

- 文件：`artifacts/research.json`；schema：`schemas/v3/director-research.schema.json`（`armywan.director.research-brief.v1`）。
- 必需：`run_id`、`topic`、`audience`、`researched_at`、`angles[]`、`sources[]`、`facts[]`、`hypotheses[]`。
- 决策日志：`decisions/research.json`，两条决策，每条都带 `alternatives / selected / confidence / rationale / cost / timestamp`。

## 通过条件

- JSON Schema 校验通过，`run_id` 与 run 一致。
- 来源 ID 稳定且唯一；事实 ID 形如 `fact-NN`。
- 决策日志的 `cost.usd = 0`，工具为本地免费工具。

## 拒绝与回退

- 输入不足 3 张卡 / 3 条事实、卡片字段缺失 → `RESEARCH_INPUT_INVALID`，不写 checkpoint。
- 预检未通过（工具未注册、付费或需要外网、估算超预算）→ 根本到不了本段，`PREFLIGHT_FAILED`。

## 禁止

- 不要编造来源、URL 或取回时间；不要引入网络抓取。
- 不要把假设写成 `facts[]`。
- 不要写 `artifacts/script.json` 等下游产物；每段只写自己的产物。
- 不要跳过本段直接跑 `proposal`——引擎会以 `SKIP_REJECTED` 拒绝。

## 恢复语义

本段是链的第一环：`previous_checkpoint_hash = null`。若进程在本段被 kill，只留下 `artifacts/research.json.partial.json` 与 `checkpoints/01-research.json.tmp`，没有 checkpoint；续跑会清掉它们并从 research 重来，哈希与干净运行一致。
