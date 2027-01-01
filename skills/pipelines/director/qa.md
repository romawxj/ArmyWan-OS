# Stage 7 · QA Director（流水线验收）

> 角色：最后一道可复算的门。只检查**流水线级**承诺是否兑现；不冒充媒体质检（ffprobe/黑帧/静音/响度属于 RQ-304）。
> 上游参考：OpenMontage 的 QA / gate 机制（逐项检查 + 可执行返工目标）与 `qa-director` 技能（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`）。
> 机器可执行实现：`packages/director/qa.mjs` 的 `evaluateQa` / `qaHandler`；调用点 `engine.mjs`。

## 唯一目标

在写 QA checkpoint 之前，从磁盘重新核对 11 项：全部 PASS 才写 checkpoint 并把 run 标成 complete；任一 FAIL 给出 `failed_checks` 与 `rework_to`，**不写** QA checkpoint，抛 `QA_GATE_FAILED`。

## 输入

- 磁盘上的 run 目录：`artifacts/*.json`、`decisions/*.json`、`checkpoints/0N-*.json`、`assets/*.svg`、`artifacts/compose-preview.svg`、`approvals/proposal.json`、`run.json`。
- `evaluateQa({runDir, spec?, runRecord?, toolRegistry?})` 只读磁盘，不信内存里的旧值；`qaHandler(ctx)` 产出 QA 报告和 `dec-qa-01`。

## 11 项检查（id 即 `checks[].id`）

| id | 检查什么 | 失败返工到 |
| --- | --- | --- |
| `stage_sequence` | 校验 checkpoint 链：前 6 个 checkpoint 按 research→…→compose 严格顺序，哈希链完整 | `qa` |
| `artifact_checkpoint_binding` | 每段 artifact 与 decisions 文件 sha256 等于 checkpoint 记录 | `qa` |
| `approval_recorded` | `approvals/proposal.json` schema 合法、`decision:"approved"`、`proposal_sha256` 等于当前提案哈希、时间不晚于 script checkpoint | `proposal` |
| `schemas_valid` | 6 个产物逐一通过 `schemas/v3/director-*.schema.json` | 最早不合法段 |
| `decision_logs_complete` | 每段 ≥1 条决策，六字段齐全，`selected ∈ alternatives`，`cost.usd = 0` | 最早坏日志段 |
| `citation_coverage` | 事实句 100% 挂真实来源、假设句标 `hypothesis`、事实句与 research fact 逐字一致、`citation_summary` 与审计复算一致 | `script` |
| `assets_hash_match` | manifest 中每个 SVG 存在，磁盘重算 sha256/bytes 一致，全为本地原创且未付费 | `assets` |
| `compose_hash_match` | 预览文件存在、sha256/bytes 与 compose 报告一致；timeline 引用的资产哈希与 manifest 一致 | `compose` |
| `timeline_coverage` | 4 个场景按序、0→45s 连续无缺口，8 句每句恰好出现一次，时间与分镜一致 | `compose` |
| `zero_paid_and_external` | 7 个所选工具在注册表中均为 local/free/offline；提案、资产、合成、所有决策 cost 均为 0 | `proposal` |
| `budget_within_cap` | 估算逐项相加=总额、`within_budget:true`、总额 ≤ 预算上限 | `proposal` |

## 输出契约

- 文件：`artifacts/qa.json`；schema：`schemas/v3/director-qa.schema.json`（`armywan.director.qa-report.v1`）。
- 必需：`run_id`、`evaluated_at`、`verdict`（`PASS`/`FAIL`）、`checks[]`（11 项，含 `id/status/detail`）、`failed_checks[]`、`rework_to`（失败时最早受影响阶段，成功时 `null`）、`citation_coverage`、`artifact_hashes`（6 段）、`paid_calls:0`、`external_calls:0`、`notes`。
- 决策日志：`decisions/qa.json`，`dec-qa-01`：`selected: "accept"`（PASS）或 `"request-rework"`（FAIL），`alternatives` 给出两个选项；`confidence` 0.9 / 0.98。
- 通过后引擎写第 7 个 checkpoint（`checkpoints/07-qa.json`）与 `run-report.json`（`final_digest`）。

## 通过条件

`verdict === "PASS"` ⇔ `failed_checks.length === 0` ⇔ 11 项全部 `PASS`。QA 自身报告还要通过 JSON Schema，且 `dec-qa-01` 的 `selected` 与 verdict 一致。

## 拒绝与回退

- 任一 FAIL：写 `artifacts/qa.json` 与 `decisions/qa.json`，**不写 qa checkpoint**，抛 `QA_GATE_FAILED`（`details.failed_checks` / `rework_to`），run 停在 `next_stage: "qa"`，不得标成 complete。
- 若要返工，从 `rework_to` 阶段重跑并通过新的 checkpoint 链；不要手工改产物或跳过 QA。

## 禁止

- 不要用"看起来差不多"代替哈希复算；不要只信内存里的 artifact。
- 不要把本段报告写成媒体质检（没有 ffprobe、没有导出 MP4）。
- 不要在 FAIL 时仍然写 QA checkpoint 或返回成功退出码。

## 恢复语义

QA 是最后一段：若 kill 在 qa 之前，前 6 段 checkpoint 已存在；续跑只重跑 qa 并写第 7 个 checkpoint。QA 报告里的 `evaluated_at` 与所有哈希来自确定性时钟与磁盘内容，因此 clean 与 resumed 的 `final_digest` 相同。
