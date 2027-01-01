# packages/workforce — RQ-310 员工档案、分模型绑定与默认关闭的顾问门控

本包实现 ArmyWan-OS v3 的 **RQ-310**：7 个岗位的五段式档案（`roles/profiles/<id>.md`）及其校验、`integrations/dsh-settings/model-registry.yaml` 的增量 `assigned_roles` 绑定与可用性判定、顾问层三技能（`review-film` / `review-positioning` / `review-tech`）的默认关闭门控，以及每岗 20–50 条（默认 30）本地确定性**合成**试跑记录与演练。

> **诚实边界**：本包生成的试跑记录是 seeded PRNG 的**本地合成夹具**，`evidence_kind = SYNTHETIC_LOCAL_DETERMINISTIC_FIXTURE_NOT_PROVIDER_BILLING`，**没有**调用任何模型或 Provider，**不是**账单/真实费率/真实质量证据。所有岗位保持 `STAGING_VERIFIED_NOT_RELEASED`、`production_available:false`，策略 `production_available_roles:[]`；没有模型被发布，UNVALIDATED 模型永不可用。真实 20–50 样本内部试跑仍是发布前的未完成前置条件，详见 [docs/v3/rq-310.md](../../docs/v3/rq-310.md)。

- 设计与验收说明：[docs/v3/rq-310.md](../../docs/v3/rq-310.md)
- 演练证据：[evidence/v3/rq-310/](../../evidence/v3/rq-310/)
- 档案：[roles/profiles/](../../roles/profiles/)
- 顾问注册表与技能：[advisors/registry.yaml](advisors/registry.yaml)、[advisors/review-film/SKILL.md](advisors/review-film/SKILL.md) 等
- JSON Schema：[schemas/v3/workforce-*.schema.json](../../schemas/v3/)
- 测试：[tests/workforce.test.mjs](../../tests/workforce.test.mjs)（20 项 / 3 suite）

## 模块

| 文件 | 职责 |
| --- | --- |
| `constants.mjs` | 角色/指标/顾问常量、schema 名、ROLE_BINDING_SPECS、ROLE_TRIAL_PROFILES、合成费率、DRILL_CAVEATS |
| `profiles.mjs` | 解析五段式 Markdown + frontmatter；校验节、围栏示例、上游 pin、模型绑定、五项量化指标、顾问策略；`loadProfiles` 校验全目录 |
| `bindings.mjs` | `loadModelRegistry`、`validateAssignedRoles`（语义 + baseline 保护 + 证据交叉校验）、`resolveAssignedRoles`（可用性判定） |
| `trials.mjs` | `mulberry32`、`generateTrials`、`summarizeRecords`、`validateTrialEvidence`、`buildRoleEvidence`、`fixtureSeedForRole`；质量/引用/成本/恢复聚合与 fixture 哈希链 |
| `advisors.mjs` | 顾问注册表/技能读取与校验、`evaluateAdvisorGating`、`ADVISOR_GATING_CASES`（17 例）、`runAdvisorGatingCases` |
| `drill.mjs` | `runWorkforceDrill`：跑档案/绑定/门控/试跑，写 11 个证据产物与 `drill-report.json`、`run.log`；`formatDrillSummary` |
| `index.mjs` | 公共出口，只 re-export 本包 API |
| `advisors/registry.yaml`、`advisors/<id>/SKILL.md` | 顾问注册表（`default: "off"`、`release_approval: false`）与三份顾问技能 |

## 公共 API（`import ... from '../packages/workforce/index.mjs'`）

```js
// 档案
const result = await loadProfiles({ dir, root });        // → { ok, errors, profiles, results, count? }
const parsed = parseProfileMarkdown(markdown, { file }); // → { frontmatter, sections, examples, sectionMeta, errors, ok }
const v = validateProfile(parsed, { expectedId: 'qa' }); // → { ok, errors, ... }

// 绑定
const registry = loadModelRegistry({ registryPath });    // 默认 integrations/dsh-settings/model-registry.yaml
const report = validateAssignedRoles(registry, { evidenceRoot, checkEvidence }); // → { ok, errors, counts, roles, policy, baseline }
const resolved = resolveAssignedRoles(registry);          // → [{ role, model_id, unvalidated, display_as_available, availability_reason, ... }]

// 试跑
const records = generateTrials('qa', { registry, samples: 30 }); // 记录数组；确定性
const summary = summarizeRecords(records);                        // → { aggregates, targets, all_targets_met, ... }
const evidence = buildRoleEvidence('qa', { registry, samples: 30, generatedAt });
const ev = validateTrialEvidence(evidence, { role: 'qa', modelId });

// 顾问
const { registry: adv, text, sha256 } = loadAdvisorRegistry();
const check = validateAdvisorRegistry(adv);             // → { ok, errors, advisor_ids }
const skill = loadAdvisorSkill('review-film');          // → { id, text, sha256, ... }
const decision = evaluateAdvisorGating(input, { registry }); // → 完整决策（schema: armywan.workforce-advisor-decision.v1）
const cases = runAdvisorGatingCases();                  // → { ok, registry, cases, passed, total }  // 17/17

// 演练
const { report, evidence: allEvidence, outDir } = await runWorkforceDrill({ outDir, samplesPerRole: 30 });
console.log(formatDrillSummary(report));
```

辅助常量：`REQUIRED_ROLE_IDS`（7）、`REQUIRED_METRIC_SPECS`、`ROLE_BINDING_SPECS`、`ADVISOR_IDS`、`ADVISOR_TRIGGERS`、`TRIAL_SAMPLE_BOUNDS`（`{min:20,max:50}`）、`DEFAULT_SAMPLES_PER_ROLE`（30）、`EVIDENCE_KIND`、`WORKFORCE_UPSTREAM_COMMIT`、`DRILL_CAVEATS`、`SECTION_DEFS`、`TRIAL_TARGETS`、`SYNTHETIC_PLACEHOLDER_RATES` 等。

## 不变量（测试逐条守护）

1. **档案五段**：每个 `roles/profiles/<id>.md` 必须含 人格 / 使命 / 工作流 / 交付标准（带围栏示例）/ 成功指标；**成功指标必须逐项出现第 1 节量化目标**：
   - `qa_first_pass_rate` ≥80%（0.8，`gte`）
   - `avg_rework_count` ≤1 次/单（1，`lte`）
   - `recovery_success_rate` =100%（1，`eq`）
   - `per_order_cost` ≤20% 偏差（0.2，`lte`）
   - `citation_coverage` =100%（1，`eq`）
2. **上游 pin**：`upstream.repo=agency-agents`、`commit=fd23acfd643df79c208da537d94a2ba7afc1fe6a`，22 个源文件已核实存在；改写说明 `adaptation` 必填。
3. **绑定是增量**：`role_assignments` 与 `models[].assigned_roles` 原样保留；新增 `assigned_roles` + `assigned_roles_policy`；7 岗位齐全、`advisor_default:off`、`production_available:false`、`binding_status:STAGING_VERIFIED_NOT_RELEASED`。
4. **UNVALIDATED 永不可用**：校验拒绝绑定状态含 `UNVALIDATED` 的模型；`resolveAssignedRoles` 只有在模型 `runtime_verified`、状态无 `UNVALIDATED`、岗位 `production_available=true`、策略白名单含该岗位、且有真实验证证据时才可能 `display_as_available=true`。当前所有岗位 `production_available=false`、白名单为空 → **0 个可用**。测试强制把状态改 `UNVALIDATED_PROBE` 并把布尔全设为 true，结果仍 `display_as_available:false`（`MODEL_UNVALIDATED_OR_NOT_RUNTIME_VERIFIED`）且校验失败。
5. **按档位/模态绑定**：文本岗不得绑视频模型；producer（happywan）只能视频，禁止 planning/review/judging 与 `function_calling` / `structured_output`，付费视频前 `budget_gate_required_for_paid:true`、`cost_status:NOT_CONFIRMED`，先走本地免费通道；researcher 的 `cheap_extraction` 必须 `model:null, available:false, status:UNVALIDATED`，失败升级到 strong 综合模型；QA 必须 `deterministic_first:true`，五项检查齐全，文本终审模型独立于制作者。
6. **顾问默认关闭**：`advisor_default=off`；`evaluateAdvisorGating` 只有两种触发加载：
   - `founder_request.requested_advisors` 显式（`explicit` 不为 `false`）点名合法顾问 → 只加载点名项；
   - `qa_verdict: "CONDITIONAL_PASS"` → 加载全部三个顾问；
   - 任何其他输入（无触发、routine/planning 阶段、QA `PASS`/`FAIL`、空/非显式 founder 请求、`role`/`title`/`auto_load_advisors` 暗示）保持 `off`；`advisor_default: "on"` 的强开被 `deny`；仅点名未知顾问 → `deny`。
   - 决策恒 `advisory_only:true`、`release_approval:false`；**顾问输出不能批准发布或绕过 QA**。
7. **试跑边界**：每岗 20–50 条（默认 30；越界抛 `TRIAL_COUNT_OUT_OF_BOUNDS`）；每条记录 `is_real_provider_run:false`、`is_billing_record:false`、`cost.real_bill:false`、`billing_status:NOT_BILLED_SYNTHETIC_FIXTURE`、`evidence_kind` 为合成常量；`real_provider_trials:false`、`real_provider_billing:false`；`selection.production_tier_assigned:false`。
8. **恢复不重复计费**：`recovery.attempted=true` 的记录 `succeeded:true`、`checkpoint_hash_matched:true`、`replayed_billed_units:0`。
9. **防篡改**：`fixture_hash` + `records_sha256` + 聚合/目标重算；改记录、改聚合、或把篡改证据放回证据根目录都会被 `validateTrialEvidence` / `validateAssignedRoles` 检出。
10. **发布标志恒 false**：演练报告 `release.production_release/models_released/real_provider_trials/real_provider_billing` 全 false，`production_available_roles`/`display_available_roles` 空；`checks.release_flags.ok` 必须为 true 才 PASS。

## 演练 CLI

```powershell
node tools/workforce-drill.mjs                              # 默认 out-dir evidence/v3/rq-310，30/岗 → 210 条
node tools/workforce-drill.mjs --samples 20 --out-dir evidence/v3/rq-310-20
node tools/workforce-drill.mjs --json --quiet
node tools/workforce-drill.mjs --help
```

选项：`--out-dir <dir>`（相对仓库根）、`--samples <n>`（20–50）、`--json`、`--quiet`、`-h/--help`。只有全部检查通过才 exit 0；任何检查失败、越界样本或 CLI 参数错误 exit 1。CLI 只写 `--out-dir`；测试只在系统临时目录生成并在结束后清理。

输出（`--out-dir` 下，共 11 个被哈希的产物 + `run.log`）：

```
trials/{steward,engineer,researcher,screenwriter,producer,qa,accountant}.json
profiles-validation.json
assigned-roles-validation.json
advisor-gating.json
timing.json
drill-report.json      # 状态、checks、steps、roles、release flags、artifacts[11]、sources[12]、caveats[8]
run.log
```

`drill-report.json` 的 `artifacts[].sha256` 可用 `packages/audit` 的 `sha256Hex` 复核；测试会重新计算并断言与 `evidence/v3/rq-310/` 一致。

## 合成试跑记录长什么样

每条记录（`armywan.workforce-trial-record.v1`）包含：

- 标识：`trial_id`、`role`、`model_id`、`difficulty`、`modality`、`sample_index`、`task_family`、`fixture_seed`、`fixture_hash`；
- 诚实标签：`evidence_kind`、`is_real_provider_run:false`、`is_billing_record:false`；
- `quality`：`first_pass`、`rework_count`、`rubric_score`、`initial_rubric_score`、必填字段的初始/最终覆盖；
- `citation`：事实断言数、有来源数、标注 hypothesis 数、覆盖数、`coverage`；
- `cost`：`currency:USD`、`billing_status`、`real_bill:false`、`rate_basis`、tokens、`media_units`、`estimated_usd`、`actual_usd`、`variance_ratio`（合成占位费率，非现价）；
- `recovery`：`attempted/succeeded/checkpoint_hash_matched/replayed_billed_units`；
- `latency_ms`。

聚合口径（`summarizeRecords` → `{aggregates, targets, all_targets_met}`）：`qa_first_pass_rate = 首过数/样本数`；`avg_rework_count = 返工总数/样本数`；`recovery_success_rate = 恢复成功/尝试`；`per_order_cost` 目标观测值是 `cost_estimate_vs_actual_gap_ratio = |estimatedTotal - actualTotal| / actualTotal`；`citation_coverage = covered/factual_claims`；`recovery_success_rate` 在无恢复尝试时为 1（夹具中每岗有 5 次尝试）。目标比较器来自 `TRIAL_TARGETS`：`{qa_first_pass_rate: {target:0.8, comparator:'gte'}, avg_rework_count:{target:1, comparator:'lte'}, recovery_success_rate:{target:1, comparator:'eq'}, per_order_cost:{target:0.2, comparator:'lte'}, citation_coverage:{target:1, comparator:'eq'}}`。

**这些数字是合成夹具并设计为达标，只验证工具链与目标算术，不是真实模型表现。**

## 测试

```powershell
node --test tests/workforce.test.mjs
```

20 项 / 3 suite：
- 档案 5 项（加载/五段/哈希、上游+示例+定量指标、5 类反例、schema 正反例、缺文件 fail-closed）；
- 绑定+顾问 8 项（7 岗位+baseline 保留、assigned_roles schema、12 条语义负例、全员 staging + UNVALIDATED 强制仍不可用、producer/researcher/qa 边界、顾问注册表/技能默认 off、默认/误触发 off、仅两种触发加载且 advisory-only + 17 例全过 + schema 禁 `release_approval:true`）；
- 试跑+演练 7 项（210 条/30 岗标记+PASS、schema+5 目标+质量成本非退化、确定性/恢复零重复计费/非真实账单、篡改检测、报告耗时/哈希/caveats/release flags、提交 evidence 复核、20–50 边界/20 条回归/CLI 退出码）。

既有相关回归：`node --test tests/dsh-settings.test.mjs tests/stage-control.test.mjs`（模型注册表消费方）。

## 下一步（未完成）

- 真实内部试跑：每岗 20–50 条真实样本（绑定模型：deepseek staging 文本；happywan 仅 staging 480P/5s 视频），记录真实质量与真实成本；本轮**未做**。
- 确认 happywan 计费（`cost_status:NOT_CONFIRMED`）与预算门；图片/语音模型仍 UNVALIDATED；researcher 便宜模型仍空。
- 真实样本齐备 + 创始人批准后，才可由发布流程调整 `production_available` 等；合成证据绝不能定档或放行。
