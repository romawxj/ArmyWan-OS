# ArmyWan Organization OS — v0.2.0 隔离演算仓

这是基于 2026-12-29 审计建立的**独立验证仓**，不是旧军团的原地改名。目标是让组织先有可验证的规则、授权、证据与回滚，再接入真实业务执行。

> **当前放行结论：内部受控演练可复验，正式业务承接不放行。**
> 正式承接需要 DSH 0.4.0 的实装适配、真实账号最小权限、创始人确认后才可改变这一状态。

## 一分钟验证

要求 Windows + Node.js >= 24.5.0（使用内置 `node:sqlite`；实验警告不改变结果）。

```powershell
npm ci
npm run generate
npm run verify
npm run drill
```

`npm run verify` 只有全部硬门通过才退出 0；缺失项只能是 `FAIL`/`BLOCKED`，不能写成 PASS。内部演练的证据在 `evidence/`，被 Git 忽略。

## 本仓实际交付

| 能力 | 状态 | 可复验入口 |
|---|---|---|
| 台账 SQLite 生命周期、审计哈希链 | 隔离仓可用 | `core/ledger.mjs`, `tests/ledger.test.mjs` |
| Ed25519 一次性、绑定 subject/action/scope 的批准回执 | 隔离仓可用；私钥不进仓 | `core/approvals.mjs`, `core/issuer.mjs` |
| 规则/审批矩阵/技能/集成/兼容 YAML 与可复现锁 | 可复验 | `npm run generate`, `governance/registries/registry.lock.json` |
| 13 类 JSON Schema | 可编译 | `governance/schemas/` |
| 内部订单异常→方向→三提案→回执→放行→验收演练 | 通过，仅内部演练 | `npm run drill` |
| 隐私/大文件门、负向测试、fail-closed 检查 | 通过 | `npm run verify` |
| 旧事实源全量迁移到新结构 | 仅梳理与隔离备份；未切换 | `docs/migration-report.md` |
| DSH runtime guard 原型 | **0.3.0-rc.5 隔离进程真实 `ctx.tools.execute` 已实测内置 `read`/`write` 工具体及写文件副作用：写仅派发后成功，派发前/关闭后拒绝**；无模型请求、未验证 edit/apply_patch/pwsh 等其他工具、未迁移 profile | `docs/dsh-adapter.md`, `integrations/dsh-adapter/` |
| DSH 0.4.0-rc.2 候选兼容 | **已安装到 ignored 候选目录；guard/executor/真实内置 read/write 共 12 个隔离进程全部 exit 0、stderr 空**；与 0.3 探针结论一致。是 `next` 预发行包，不是稳定 0.4.0；无 live profile 切换、未放行 | `docs/dsh-adapter.md`, `tools/dsh-candidate-probe.mjs` |
| DSH 模型→工具循环（rc.2 隔离，确定性协议 mock） | **候选真实 headless DSH 经 main model request 发出 `write` tool_use；真实 DSH 把 guard 拒绝或成功结果反馈入下一模型请求**。pre/closed 拒绝且无文件；post 仅 1 次调用并写出精确内容。官方 mock 驱动，不是实 LLM 推理，不证明其他工具或生产放行 | `tools/dsh-model-loop-probe.mjs`, `integrations/dsh-mock-llm/`, `docs/dsh-adapter.md` |
| DSH rc.2 隔离 profile 配置加载演练 | **PARTIAL / NO-GO**：备份副本 16,646 个文件、整树摘要未变；候选 `--dump-config` 退出 0，但跳过 6 个不兼容/不可解析 bundle，另有 3 个 patch 条目缺失。配置装载降级，不是可用迁移，更非 live 切换或桌面 host 验收 | `tools/dsh-profile-migration-probe.mjs`, `docs/dsh-adapter.md` |
| DSH 稳定 0.4.0 与 live profile 热迁移 | **未实装/未执行**；稳定 `0.4.0` npm 仍 E404；`dispatch_allowed=false` | `compatibility/dsh.yaml` |
| 真实客户/付费/外部发布/GitHub 生产授权 | **未使用** | 状态见 `OPERATIONS.md` |

## 仓库地图

- `core/`：最小授权内核。`Ledger` 在单事务里消费审批并写状态，失败整体回滚。
- `governance/registries/`：权威登记簿；`rule-registry.yaml` 是唯一规则来源，`approval-matrix.yaml` 定义谁可批什么，`registry.lock.json` 记录源哈希防止手改漂移。
- `governance/schemas/`：13 类证据结构。Schema 合法只说明形状正确，不等于事情通过。
- `workflows/`、`skills/`、`integrations/`、`compatibility/`：流程、能力目录、集成边界、兼容性实测。
- `tools/verify.mjs`：唯一验收入口；`tools/business-drill.mjs`：内部演练；`tools/recovery-drill.mjs`：备份/损坏检测/恢复/回滚演练。
- `docs/`：迁移报告、验收报告、旧规则到新规则的映射、待创始人完成的外部动作、DSH guard 隔离探针说明。

## 安全与审批的硬规则

1. 五阶段为 `exploring → converging → founder_locked → baseline_ready → closed`。探索只可记录机会/方向，不冒充批准。
2. `direction-lock`、`baseline` 必须由 founder 回执；G1/G2/正式派发也是 founder。PXF（DC-01-01）和 DC-12 不能代替商业批准。
3. 回执一次性、含 `subject_hash`、`action`、`scope`、`approver`、`issued_at`、`expires_at`、`nonce`；批准人不能同执行人。
4. 正式派发在同一事务里要求 5 张有效且绑定同一基线修订的回执；任一缺失则状态、审计与回执全部不落地。
5. 工具“只读”不是系统沙箱隔离。当前 profile 还有旧插件，未切到新内核；不要把配置值当作机器隔离证明。

候选兼容探针（需要本机已按 `docs/dsh-adapter.md` 准备忽略目录的 rc.2 候选和隔离 profile；不改 live profile）：

```powershell
$env:ARMYWAN_DSH_PROBE_SUBDIR = 'dsh-0.4.0-rc.2-runtime'
$env:DSH_CANDIDATE_NODE = 'D:\deepseek harness\DeepSeek Harness.exe'
node tools/dsh-candidate-probe.mjs
```

它只运行原始工具调用探针，不启动模型，也不把 rc.2 通过写成稳定 0.4.0 已验收。

隔离的候选模型循环探针（仅在 ignored 目录运行；使用官方 MIT `@deepseek-ai/dsh-llm-mock-server@0.4.0-rc.2`，不是真实 LLM）：

```powershell
$env:DSH_CANDIDATE_NODE = 'D:\deepseek harness\DeepSeek Harness.exe'
node tools/dsh-model-loop-probe.mjs
```

它用同一 ArmyWan guard 和 built-in `write`，在 pre/post/closed 各跑一个真实候选 DSH 进程及确定性协议 mock。该证据只证明隔离模型循环路径，不改变稳定 0.4.0 未验收、live profile 未迁移、`dispatch_allowed=false`。

隔离的 rc.2 profile 迁移兼容探针（只在 ignored `var/dsh-profile-migration-20261230/` 中操作备份副本，不改 live profile）：

```powershell
$env:DSH_CANDIDATE_NODE = 'D:\deepseek harness\DeepSeek Harness.exe'
node tools/dsh-profile-migration-probe.mjs
```

它报告 `PARTIAL_CONFIG_LOAD_WITH_SKIPPED_INCOMPATIBLE_BUNDLES`、`migration_ready=false`：6 个 bundle 被跳过、3 个 patch 条目缺失。该结果是迁移阻断证据，不是成功切换证明。

## 边界

新仓位于旧 ArmyWan 与 DSH profile 之外，零改动旧仓业务内容、零修改旧 profile、零外部发布、零付费调用。旧仓的 `verify` 曾 PASS≠总体验收 PASS：profiler 缺失模型、合同漂移/旧副本仍在，详见 `docs/acceptance-report.md`。

许可证见 `LICENSE`（内部专有，不授权外传）。
