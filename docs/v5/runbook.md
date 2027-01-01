# ArmyWan-OS v5 验收与维护 Runbook

适用对象：创始人（拍板/签字/发布）、维护者（复验/triage）。所有命令都在 `E:\ArmyWan` 下执行。
配套：[交付台账](delivery-ledger.json)（机器可读、由检查器生成）、[最终报告](final-report.md)（人读固定块）、[排障手册](troubleshooting.md)。

> 核心规则：**检查器只认落盘证据。** 退出码 0 的含义是"没有发现自相矛盾 / 伪造 / 泄漏"，**不是**"可干活"。
> 当前能不能接真单，只看台账的 `conclusion.verdict` 与 `gaps`。`可干活` 必须同时满足：三单都是真实通过 + §10 指标全绿 + 三单都有**可验证的创始人签字**。

---

## 1. 十分钟健康检查（每次改动后）

```powershell
# 1) 交付检查（人读；不需要启动门户）
npm run v5:check
# 2) 机器可读，看 gaps / violations
node tools/check-v5-delivery.mjs --json | ConvertFrom-Json | Select-Object verdict,generatedAt,head
# 3) 台账测试（只用临时夹具，不连网、不碰真实数据）
node --test tests/v5-delivery-ledger.test.mjs
# 4) 全仓测试（可能较慢；不要与正在写证据的流程抢同一 var/v5 目录）
npm test
```

看结果的顺序：

1. `RESULT:` 行 → `可干活` / `可试用` / `不可干活`；
2. `VIOLATIONS` → **必须为空**；非空说明有真实不变量违规（缺证据被声称通过、伪造签字、密钥泄漏、旧台账过度声明等），退出码 1；
3. `GAPS` → 逐条是"还没做到"的诚实缺口，不是通过项；
4. `SECRET SCAN` → `findings` 必须为 0；有 finding 时只保留 `path + pattern`，**绝不要把命中的值贴进 issue/对话/报告**。

退出码：`0` = 无不变量违规（允许"未就绪"）；`1` = 有违规；`2` = 用法/内部错误。

---

## 2. 重新生成台账（证据落地后）

```powershell
node tools/check-v5-delivery.mjs --write
```

一次运行会原子地产出：

- `docs/v5/delivery-ledger.json` —— 台账（含 `generatedAt`、`head`、`audit`、`phases`、`capabilityMatrix`、`orders`、`founderAcceptance`、`metrics`、`gaps`、`warnings`、`violations`、`conclusion`、`claims`、`hashes`）；
- `evidence/v5/ledger/check-run.json` —— 同次运行的逐字节副本；
- `evidence/v5/ledger/README.md` —— 生成说明与当次结论。

可选参数：

| 参数 | 用途 |
| --- | --- |
| `--json` | stdout 输出台账 JSON（`--write` 时仍写文件） |
| `--write` | 写 `docs/v5/delivery-ledger.json` 与 `evidence/v5/ledger/` |
| `--out <file>` | 另存一份 JSON |
| `--root <dir>` | 指向另一个仓库副本（测试夹具用） |
| `--live-profile <dir>` | 指定待检查的本机 DSH profile 目录（默认见脚本常量；只读扫描挂载情况，不改它） |
| `--now <ISO>` | 固定时间（测试/可复现运行用；真实台账不要传） |

**刷新时机**：任何 `evidence/v5/**`、`docs/v5/T*.md`、`integrations/dsh-armywan-v5/**`、`roles/mapping.md`、`tools/check-final-requirements.mjs` 或本机 DSH profile 变化之后。台账里的数字是当次快照，不自动更新。

**刷新后必做**：
1. `git diff --stat` / 对照旧台账，看 verdict、gates、gaps 是否与证据一致；
2. 如结论或数字变了，同步更新 `docs/v5/final-report.md` 的固定块（§11），**不允许**只改报告不改台账；
3. 不要手改 `delivery-ledger.json` 的任何门禁值——它是生成物。

---

## 2.1 模型路由与配额（registry v3）

模型路由的唯一事实源是 `integrations/dsh-settings/model-registry.yaml`（provider / 5 models / 7 tiers / 20 routing_segments / routing_policy / budgets）。`presets.js`、`cordis.patch.yml`、`roster.json`、`roles/mapping.md` 是生成物，**不要手改**。

```powershell
# 读注册表与三处一致性（只读）
node tools/check-v5-delivery.mjs --json
# 改完 model-registry.yaml 后重建；连续两次应得到相同摘要
node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs
node integrations/dsh-armywan-v5/scripts/build_roster.cjs --check
node integrations/dsh-armywan-v5/scripts/build_presets.cjs --check
# 模型层测试
node --test tests/v5-routing-registry.test.mjs tests/v5-routing-trials.test.mjs tests/v5-portal-routing.test.mjs tests/v5-provider-onboarding.test.mjs tests/v5-presets.test.mjs
```

- **Portal 入口**：`http://127.0.0.1:4318/#routing`（模型与配额）。保存草稿写 `var/v5/routing-draft.json`；确认后由后端调用 `rebuild_from_registry.cjs` 并写审批回执/审计；没有密钥输入、没有直接改注册表的按钮。见 [`routing-portal.md`](routing-portal.md)。
- **诚实闸门**：当前 5 个模型全部 `UNVALIDATED` / `NOT_CONFIRMED` / `gated:true`，`allow_paid=false`、caps=0。`isModelDispatchable()` 对全部为 false；`dispatch_ready=0` 仍是预期，不是漏项。试跑只在一次性、经明确批准后发生；不要在未经创始人确认预算/计费时打开付费门。当前证据见 [`model-routing-report.md`](model-routing-report.md)、[`routing-trials.md`](routing-trials.md)、[`routing-billing.md`](routing-billing.md)。
- **媒体未就绪**：`media_image` / `media_video` 被预算门挡住，`media_speech` 无模型；**不得**用别的模型顶替或写成功。凭据只从环境变量/本机 DSH 凭据库读取，不入仓、不进 Portal。
- **未验证口径**：文本三档有真实调用，16/20 段真实通过、2 段 blocked、2 段无模型；预算与成本 `NOT_CONFIRMED`；正式派发仍 `production_dispatch_allowed=false`。任何新试跑需重新生成覆盖与注册表证据，并保留原来的审计记录。

---

## 3. 三单与三门槛：什么才算"过"

### 3.1 三单（T1 / T2 / T3）

每单在台账 `orders.T1|T2|T3` 里至少包含：`found`、`realPass`、`qaOk`、`artifactsOk`、`citationOk`、`provenanceOk`、`founder`（`status/signed`）、`reworkCount`、`timing`、`cost`、`blockers`。
`realPass` 只在**订单证据存在 + 真实产出/来源可核 + QA 通过 + 引用覆盖与 provenance 成立**时为 true；任何一项缺失/待填 → false，并在 `gaps`/`blockers` 里给出原因。
`founder.signed` **只**在 `evidence/v5/<Tn>/founder-acceptance.json` 有真实签字证据时为 true（见 §4）。

### 3.2 三门槛能力矩阵（每行 3 个布尔，缺一即 false）

`capabilityMatrix[]`：`repoRegistered`（仓库注册） / `dshMounted`（DSH preset 或 MCP 真挂载） / `realInvocation`（真实调用证据，`kind=real` 才算）。三者全真才 `threeGates=true`。台账的 `phase1` 里同时保留每行 `gaps`。

### 3.3 §10 收敛指标

`metrics.checks`：`draftWithin30Min`、`deliverableWithin4h`、`qaFirstPassAtLeast2of3`、`avgReworkAtMost1`、`citationCoverage100`、`costKnownWithinCap`。费用 `未确认` 不算"已知且在限额内"；缺单不算达标。看 `metrics.met`，不要只看 `orders.*.realPass`。

### 3.4 结论逻辑（脚本内 `computeConclusion`，不得绕过）

- **可干活**：三单 `realPass` 全真 **且** 三单 `founder.signed === true`（overall SIGNED）**且** 无 violations **且** `metrics.met === true`（§10 全部达标）。
- **可试用**：至少一单真实通过，但三单未齐/指标未达/签字未签；
- **不可干活**：三单没有任何真实通过，或有 violations（含伪造、过度声明）。

因此**当前创始人签字全部 PENDING 时，结论不可能是"可干活"**；脚本 `tests/v5-delivery-ledger.test.mjs` 用临时夹具专门锁死了这一点（伪造 `SIGNED` 但无签字文件/签字人/时间 → `FORGED_FOUNDER_ACCEPTANCE` 违规并退出非零）。

---

## 4. 创始人验收签字（唯一不能自动化的步骤）

当前状态：`evidence/v5/T1|T2|T3/founder-acceptance.json` 的 `status` 均为 **PENDING**，`signature` 为 `null`。**任何代理都不得替创始人签字，也不得手改这些文件把状态改成 SIGNED。**

签字必须是创始人本人的动作，且能事后核验：

1. 创始人实际审阅三单产物与 §10 指标（证据路径见台账 / 最终报告），确认接受；
2. 在 `evidence/v5/<Tn>/founder-acceptance.json` 填入：
   - `status`: `"ACCEPTED"`（脚本识别 `SIGNED|ACCEPTED|APPROVED|...`，大小写不敏感）；
   - `signer`: `"founder"` 或 `"Roma Wan"` 等可识别身份（脚本要求匹配 `founder|创始人|roma|wan|owner`）；
   - `accepted_at`（或 `signed_at` / `signedAt`）：真实 ISO 时间；
   - 签字凭证：一个非空文件，路径写在 `signature_file`（或 `signature_path` / `signature_evidence` 等），或给出文件 sha256 并保证 `evidence/v5/<Tn>/` 下有该文件——例如创始人签名的验收单/截图/手写签字扫描；
   - `signature` 可继续写 `null`（它不参与判定）；真正决定签字的是 `status` + `signer` + `accepted_at` + 签字文件/hash。
3. 同步源头：`evidence/v5/<Tn>/order.json` / `order-record.json` 里的验收字段（若存在）也要反映已签，避免"专用文件已签、工单里仍 PENDING"的混用（否则会出 `FOUNDER_ACCEPTANCE_MIXED` 警告）；
4. 重跑 `node tools/check-v5-delivery.mjs --write`，确认 `founderAcceptance.overall` 变为 `SIGNED` 且 "可干活" 门禁才算打开。

反例（会被判违规/不通过）：
- 只把 `status` 改成 `"ACCEPTED"`，但没有签字人、时间、签字文件 → `FORGED_FOUNDER_ACCEPTANCE`；
- 工单里写 `"founder_acceptance":"SIGNED"` 但专用文件仍 PENDING → `FORGED_FOUNDER_ACCEPTANCE`；
- 在旧台账里写 `可干活`，本次证据却不支持 → `compareLedger` 报台账过度声明类违规（并让结论退回）。

> 签完后仍要重算 §10 指标；签字本身不会把 `qaFirstPassAtLeast2of3` 之类未达标的指标变绿。

---

## 5. 证据地图（复核时从哪里下手）

| 区域 | 位置 | 说明 |
| --- | --- | --- |
| 需求与固定输出 | `docs/v5/requirements-v5.md` | §11 固定块、§10 指标、§7.3 数据包 |
| 对账 | `docs/v5/audit-report.md`、`docs/v5/audit.json`、`evidence/v5/audit/**` | 35 预设 / 13 差异 / org·knowledge 无仓库副本、本机原件不冒充 |
| Phase 0 | `docs/v5/phase0.md`、`roles/mapping.md`、`integrations/dsh-armywan-v5/**`、`evidence/v5/phase0/**` | roster、模型绑定、预设重建、本机挂载实测 |
| Phase 1–3 | `docs/v5/phase1.md`、`docs/v5/phase2.md`、`docs/v5/T1.md`、`T2.md`、`T3.md`、`evidence/v5/phase1/**`、`phase2/**`、`T1..T3/**` | 能力三门槛、双入口、三单 |
| 交付台账 | `docs/v5/delivery-ledger.json`、`evidence/v5/ledger/**` | 脚本生成，不手改 |
| 本机 DSH profile | 默认 `C:\Users\<user>\.dsh\profiles\desktop`（`--live-profile` 可覆盖） | 只读核对 preset/挂载；不写 |
| 最终报告 | `docs/v5/final-report.md` | §11 固定块 + 证据路径 + 真伪说明 |

证据补齐后重跑检查器即可，不需要改脚本里的期望数字（除非需求基数变化——那要先改需求/对账，再改 `EXPECTED_*` 常量并补齐测试）。

---

## 6. 历史遗留：`evidence/` 被 `.gitignore` 忽略

仓库历史上忽略了 `evidence/`。台账/报告会引用 `evidence/v5/**`，但**是否被 git 跟踪由 lead 决定**（`git add -f` 或调整 `.gitignore` 是 lead 的事，v5-ledger 不改 `.gitignore`）。
- 检查器的密钥扫描范围是 **git 跟踪的 + 未跟踪且未被忽略的 v5 文件**；被 `.gitignore` 排除、又没被 `git add -f` 的证据文件不在该范围里。所以"SECRET SCAN 0 findings"不等于忽略目录也扫过；提交前请确认 `git status --ignored` 下的证据是否纳入跟踪，或单独对忽略目录做同样的模式扫描（不要打印命中的值）。
- 若证据不被跟踪，landing 到干净 clone 后 `npm run v5:check` 会如实报缺证据/降级，这是正确行为，不要改检查器去"放行"。
- 本次 v5 的 `deliverables/*` 仍按仓库策略被 `.gitignore` 排除（`deliverables/v5/T1|T2|T3` 不随 Git 分发）。所以干净 clone 的验收链按需求第 249 行只跑 `npm ci` → `npm test` → `npm run verify` → `node tools/check-final-requirements.mjs`；`npm run v5:check` / `node tools/check-v5-delivery.mjs` 需要本地 `deliverables/v5` 与已装 profile，在完整工作 checkout 中运行，不能在干净 clone 里当作通过条件（clone 中它会如实报 T1/T2/T3 产物缺失）。本次干净 clone 读数已存 `evidence/v5/clean-clone/summary.json`。
- 搬目录 / clean clone 后，`build_presets.cjs --check` 与 `build_roster.cjs --check` 把"只有绝对仓库根不同、其余一致"识别为 `fresh-after-relocation`；这是为了让复核能在 clone 里通过，不是把旧 bundle 当可安装的新路径——真要安装或发布前，必须在当前目录重跑 `build_presets.cjs` 与 `build_roster.cjs` 并重做测试。

---

## 7. 检查器的边界（如实写）

- 这是**静态/半动态**核验：读盘上证据、对账数字、重算 T3 验证输出的一致性、读本机 profile 的挂载状态；它不重新调用 Qwen/视频模型，不重新发布，也不会替创始人签字。
- "真实调用"由证据与 `status.json` 的 `kind=real`/fixture 标记判定；`SYNTHETIC`、`mock`、`fixture` 永不当作真实通过。
- 判断含启发式（正则识别签字/来源/引用/产物路径）；**宁可 false 也不放过**。发现误报/漏报→改脚本+tests 夹具，不要在台账里手工压掉 gap。
- `generatedAt` 与 `head` 是当次快照；旧台账的 `可干活` 在新证据不足时会被 `compareLedger` 判违规，这是设计。

---

## 8. 变更与提交（给 lead）

- v5-ledger 只改：`tools/check-v5-delivery.mjs`、`tests/v5-delivery-ledger.test.mjs`、`docs/v5/{delivery-ledger.json,final-report.md,troubleshooting.md,runbook.md}`、`evidence/v5/ledger/**`、`README.md` v5 章节、`package.json` 的 `v5:check` 脚本。
- 不 commit/push（lead 来）；不改别的 agent 的产物；不改现有 npm scripts/deps。
- 提交前 `npm test` + `npm run v5:check` 全过，且报告 `/tmp` 以外的输出不要留在仓库。
