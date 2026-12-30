# 验收报告 — FINAL-AUD-20261229-01

## 结论

| 范围 | 结论 | 理由 |
|---|---|---|
| 新独立 staging 核心与证据 | **PASS（内部受控范围）** | verify 7/7、18/18 正负向测试、5 回执派发演练、SQLite 审计链、损坏拒绝/恢复/回滚 |
| 旧仓到新仓保留与整理 | **PARTIAL** | 全量只读备份、权威登记簿/规则映射已有；旧 profile 与旧仓零切换、零改动；旧产线仍用旧规则 |
| DSH 业务适配 / 实际业务受新内核约束 | **BLOCKED / UNVERIFIED** | 稳定 0.4.0 包 E404；真实运行 0.3.0-rc.5，隔离实测了 `next` 候选 0.4.0-rc.2 的 guard、raw 调用和确定性 mock 模型→built-in `write` 循环；rc.2 在备份 profile 副本上的 `--dump-config` 仅部分装载（6 bundle 跳过、3 patch 缺失）；仍无真实 LLM 推理、live profile 切换或生产放行 |
| GitHub 新仓治理实际启用 | **NOT_EXECUTED** | 仅生成 `.github` 模板/CI 文件；未创建/推送新远端；旧远端未动；分支保护/owner/Secret scanning 不能冒充已开启 |
| 真实客户、资金、外部发布 | **NOT_EXECUTED** | 无外部调用、无付款、无客户数据、无发布；内部演练不产生商业成功声明 |

**总结：可把新仓用于独立验证与下一步 adapter 工作；不能宣布“组织全面迁移完成/可正式承接生产”。**

## 可复验证据（本机 `evidence/final-audit/FINAL-AUD-20261229-01/`）

1. **`16-final-verify.json`**：`npm.cmd run verify` 退出 0，7 passed / 0 failed。检查含必需布局、登记簿锁重算、13 Schema Ajv 编译、fail-closed 兼容性、隐私/秘密扫描、源文件大文件阈值、18 个测试（16 项核心/适配器 + 2 项 mock 路由测试）。
2. **`14-business-drill/result.json`**：kind=`internal_drill_only`，phase=`closed`，实耗 5 gates、audit 13 事件、sqlite integrity=`ok`、回执汇总 used 1/count 7；明示 `real_customer_data=false`、`paid_call_executed=false`、`external_publication=false`。
3. **`15-recovery-drill/report.json`**：scope=`isolated_file_restore_only`；破坏活动 SQLite 后被拒绝（`corruption.detected=true`）；从带 SHA-256 的备份恢复后 audit 2 事件/完整性正常；加到备份后的临时 case 后回滚到 1 case。live_profile_touched=false。
4. 基线：`backups/BASELINE-20261229-01/` 在后台复制完成后清点 **45,187 文件、8,668.06 MiB**（另有 356.79 MiB 旧仓全引用 bundle）；`evidence/.../01-backup-*.json` 是完成后的 SHA-256 复验，旧仓 20,499 / runtime 8,036 / updater 5 全一致；profile 16,645 一致、仅活动日志 `.dsh-market/log.ndjson` 持续写入而未保证时点一致。`upgrade-reports/UPG-20261229-01/` 含迁移前机器/账号引用及原始日志。原始 profile 或机器路径属于本地敏感证据，不收入 zip 外发。
5. **`17-clean-clone/`**：从本仓本地 `main` 新克隆到 ignored 证据目录，独立 `npm ci` 后执行 `npm run verify`，7/7 PASS。首次克隆暴露了 Windows CRLF 会把源文件哈希改掉，已增加 `.gitattributes` 强制 LF 并重测通过；证明干净克隆可以复现，不依赖原工作区的未跟踪文件。

复现命令（Node 24.5.0、npm 11.5.1）：

```powershell
npm.cmd ci
npm.cmd run generate
npm.cmd run verify
npm.cmd run drill
npm.cmd run recovery
```

## 已通过的负向反例

- 已过期/重放回执、伪造或错误角色、错误 action、被改过的 subject、错误 scope、自签自批均拒绝。
- 锁方向/基线/派发不能跳阶段；五门缺任一 founder 回执时，**已消费的前两张也不会留下**，派发和审计全未提交。
- 只读审计更新/删除被 SQLite trigger 拒绝；即使旁路篡改，`verifyAudit` 能定位哈希链断裂。
- 真实数据库头被写坏时恢复演练不给出 PASS；备份 SHA-256 不符则恢复脚本会停止。

## 未完成项（明确阻塞，不编造）

| 编号 | 缺口 | 影响 | 解锁需要 |
|---|---|---|---|
| G-01 | 稳定 DSH 0.4.0 仍不可安装（E404）；`next` 候选 rc.2 已在隔离目录用兼容的 bundled Node v24.22.3 实测通过 raw 探针，但系统安装器 Node v24.5.0 不满足 rc.2 的 `^24.22.3 || >=26.13.1`（npm 安装警告 `EBADENGINE`） | 没有稳定目标版本的验收依据，不能把 rc.2 候选结果写成 0.4.0 已验收 | 提供稳定 0.4.0 包，或在 founder 明确接受 prerelease 的条件下固定 rc.2 并升级受支持 Node 后再做 live 隔离迁移演练 |
| G-02 | DSH adapter 已在 0.3.0-rc.5 与候选 0.4.0-rc.2 隔离通过 raw guard/execute 探针（含真实内置 read/write）；候选另通过确定性协议 mock 驱动真实 DSH headless 模型→`write` 循环（含拒绝/成功反馈）；候选 rc.2 对备份 profile 副本的 `--dump-config` 只部分成功（6 个不兼容/不可解析 bundle 被跳过、3 个 patch 条目缺失，`migration_ready=false`）。仍缺真实模型推理、其余模型工具权限、可用且经实测的隔离 profile 迁移与 live 切换/回滚验证 | 现有模型循环只覆盖隔离 rc.2 + 官方确定性 mock + built-in `write`；profile 配置装载本身发生降级；其他模型/工具/live profile 仍不能宣称验收 | 用真实授权模型生成受控测试动作、扩展权限覆盖；先处理不兼容插件/缺失 patch（不得伪造豁免），形成可回滚的隔离 profile 迁移演练 |
| G-03 | 新 GitHub 远端未创建，保护未实际配置 | 当前仅本地 git；工作流/CODEOWNERS 模板尚未运行或无强制力 | founder 提供授权/新仓；启用保护、必需检查、审批、Dependabot、secret scanning、code/actions 权限并留证据 |
| G-04 | 真实账号/最小权限审计、真实支付/MCP接口未接通 | 无法声明实际第三方效果 | 单独批准后按 connector 真实状态实测，失败如实记录 |
| G-05 | 本次补丁没有单独产生独立创始人签名放行卡 | 本报告只是工程评估，不是 founder 商业签字 | 创始人阅读本报告后签发 `production.dispatch` 等回执；在此之前保持 `dispatch_allowed=false` |

## 为什么旧 DSH 0.3 读数要小心

真实运行包自报 0.3.0-rc.5，用户/旧资料描述 0.3.5 与目标 0.4.0；这些不能混写成一个支持版本。`compatibility/dsh.yaml` 是唯一支持矩阵；只有其中 `dispatch_allowed` 经实测和签字才可变 true。候选 rc.2 已用其支持范围内的 bundled Node v24.22.3 做隔离探针；系统 Node v24.5.0 下的 `--ignore-scripts` 安装仅产生了 `EBADENGINE` 警告，不构成引擎已兼容的证明，也不得用“忽略引擎/脚本”来伪装稳定 0.4.0 兼容。

## 2026-12-29 增量：DSH host guard 隔离实测（不改变放行结论）

- **已实测的新增范围**：`integrations/dsh-adapter/` 已注册真实 DSH `ToolsService.guard`。在 ignored `var/dsh-adapter-runtime/home` 的独立 `DSH_HOME`/`sdk-minimal` 模板 profile 中，由 CLI `--patch` 加载实际安装的 DSH 0.3.0-rc.5，调用真实 `ctx.tools.checkGuards()` 记录三组结果：派发前 `write/apply_patch/pwsh` 均被拒绝 `ARMYWAN_DISPATCH_REQUIRED`，`read` 允许；五门收据派发后三工具均允许；case 关闭后三工具再次被拒绝。隔离进程退出码 0，证据在 `evidence/dsh-adapter-20261229/`。单元测试新增 5 项。
- **仍未证明**：这是直接调用真实注册表 guard evaluator，不是模型请求经 `ctx.tools.execute` 执行实际工具体的端到端测试；仅单进程 `(caseId, actor)` 配置绑定，无多会话身份映射；不是 OS ACL；没有对 0.4.0、真正在运行的 desktop profile 做迁移或回滚验收。既有 G-01/G-02 仍保留，G-02 从“无 adapter”缩小为“有已实测 guard 内核、缺端到端与迁移验证”。`dispatch_allowed` 继续为 false，不能把本次增量当作正式放行。
- **复现**：`node tools/dsh-adapter-runtime-probe.mjs` 生成 ignored 测试库/补丁；依该目录 `README.txt`，以独立 `DSH_HOME` 调用安装的 DSH CLI `--profile armywan-runtime --patch <phase>.patch.yml`。仅使用一次性测试密钥与 `internal_drill_only` 案件，不触达 live profile。

## 2026-12-29 增量二：真实 `ctx.tools.execute` 三步探针（不改变放行结论）

- **新增已实测范围**：`integrations/dsh-adapter/executor-probe.mjs` 在同一个隔离 `DSH_HOME`、真实安装的 DSH 0.3.0-rc.5 中注册无害测试工具 `armywan_probe_effect`，经真实 `ctx.tools.execute()` 提交一个 raw `tool-call`，由 DSH 注册表调用已挂载的 ArmyWan guard。三次进程退出码均为 0：派发前 guard 拒绝 `ARMYWAN_DISPATCH_REQUIRED`，tool body 0 次、marker 不存在；五门派发后 `isError:false`、`value.called:true`，tool body 恰为 1 次、marker 一行；case 关闭后再次拒绝，body 0 次、marker 不存在。证据：`evidence/dsh-adapter-20261229/executor-summary.json` 与 `executor/`。
- **仍然不改结论（截至增量二）**：这是探针手动构造的 raw `tool-call`，不是模型请求、LLM 工具循环；当时也尚未验证内置 `write`/`edit`/`pwsh` 工具本体或真实文件副作用，增量三已补测内置 `read`/`write`。`ctx.tools.execute` 的调度取消、并发/外部绕过、OS ACL、0.4.0 目标、live profile 迁移与重启回滚均尚未验证。G-02 由“无 adapter/provider 集成”进一步缩小为“隔离 raw pipeline 原型已验证，缺模型端到端与迁移验证”；`dispatch_allowed` 仍为 false。
- **复现**：`node tools/dsh-adapter-runtime-probe.mjs` 会生成 `*-executor.patch.yml`；以独立 `DSH_HOME` 和 `--profile armywan-runtime --patch var/dsh-adapter-runtime/<phase>-executor.patch.yml` 执行，具体步骤见 `docs/dsh-adapter.md` 与 ignored 目录 `README.txt`。仅使用一次性测试密钥与 `internal_drill_only` 案件。

## 2026-12-29 增量三：真实内置 `read`/`write` 工具体经 `ctx.tools.execute`（不改变放行结论）

- **新增已实测范围**：在 disposable `sdk-minimal` profile 中用 `--patch` 启用实际 `@deepseek-ai/dsh-tool-fs` 的 `read`/`write`。`integrations/dsh-adapter/builtin-probe.mjs` 仍是探针构造的单个 raw `tool-call`，本次未调用模型；6 个独立 DSH 进程 exit 0、`root_ready:true`。`read` 在 pre/post/closed 均返回预先写入的控制行。`write` 在 pre 与 closed 被 `ARMYWAN_DISPATCH_REQUIRED` 拒绝且没有目标文件；只有已提交五门收据派发的 post 阶段 body 执行一次、返回 `operation:create`，并在磁盘生成内容精确匹配的 `post-builtin-write.txt`。证据：`evidence/dsh-adapter-20261229/builtin-executor-summary.json` 与 `builtin/`（另含 31 项 SHA-256）。这证明实际内置工具体和成功写文件副作用确实经过 `ctx.tools.execute` 与该进程 guard；不再仅限自定义无害测试工具。
- **仍未证明**：没有模型请求、LLM 工具循环或模型驱动授权流程；没有在内核中实测内置 `edit`/`apply_patch`/`pwsh`、subagent、MCP、网络、付费或真实业务动作；单进程单 `(caseId, actor)` 配置绑定、外部绕过/并发取消、OS ACL、0.4.0 目标、live profile 迁移与运行中热回滚、创始人签名均未验证。`dispatch_allowed` 仍为 false。
- **复现**：重新运行 `node tools/dsh-adapter-runtime-probe.mjs` 后，用独立 `DSH_HOME` 的 `armywan-runtime` profile，对每个 phase 分别执行 `--patch var/dsh-adapter-runtime/<phase>-builtin-read.patch.yml` 与 `--patch var/dsh-adapter-runtime/<phase>-builtin-write.patch.yml`，检查对应 `*-builtin-{read,write}-result.json`。完整步骤见 `docs/dsh-adapter.md` 与 ignored `var/.../README.txt`。

## 2026-12-30 增量四：候选 0.4.0-rc.2 隔离兼容通过（不改变放行结论）

- **已实测范围**：稳定 `0.4.0` 检查仍 E404；`next` 候选 `0.4.0-rc.2` 只安装于 ignored `var/dsh-0.4.0-rc.2-candidate/`。`tools/dsh-adapter-runtime-probe.mjs` 用 `ARMYWAN_DSH_PROBE_SUBDIR` 在 ignored `var/dsh-0.4.0-rc.2-runtime/` 全新生成数据，候选 CLI 在独立 `DSH_HOME` 的 `sdk-minimal` 派生 profile 上运行。`tools/dsh-candidate-probe.mjs` 实测 **12 个独立真实 CLI 进程全部 exit 0、stderr 为空、`root_ready:true`**：三阶段 guard、三阶段自定义无害 executor、各三阶段真实内置 `read` 和 `write`。结果与 0.3 一致：guard 对 `write`/`apply_patch`/`pwsh` 派发前/关闭后拒绝、派发后允许，`read` 始终允许；原始 `ctx.tools.execute` 的测试工具 body 仅派发后执行一次；真实内置 `read` 各阶段返回控制行，真实 `write` 仅派发后执行一次 `operation:create` 并写出精确内容，派发前/关闭后无目标文件。证据摘要 `evidence/dsh-adapter-20261229/candidate-0.4.0-rc.2-summary.json`，含 33 项清单及原始输出。
- **引擎与安装边界**：系统 npm 11.5.1/Node v24.5.0 使用 `--ignore-scripts --no-package-lock` 安装时列 `EBADENGINE`，因为 rc.2 要求 Node `^24.22.3 || >=26.13.1`；测试显式改用 bundled Electron Node **v24.22.3**（`ELECTRON_RUN_AS_NODE=1`），不是系统 Node。该安装只用于隔离探针，不代表系统 Node 已升级或兼容。
- **没有证明/没有改变放行**：rc.2 是 prerelease，不是稳定 0.4.0，也不是 0.3.5 实装；截至增量四尚未验证模型/LLM 工具循环（增量五补测确定性 mock 路径，但仍非实 LLM），没有 live profile 迁移或回滚，没有启用新 GitHub 远端，没有创始人签名。`compatibility/dsh.yaml` 的 `dispatch_allowed` 仍为 false；G-01/G-02 保留，只新增候选隔离兼容证据。

## 2026-12-30 增量五：候选 rc.2 确定性 mock 驱动真实 DSH 模型→工具循环（缩小 G-02，不改变放行结论）

- **实际链路**：`tools/dsh-model-loop-probe.mjs` 用官方 MIT `@deepseek-ai/dsh-llm-mock-server@0.4.0-rc.2` 经本地 HTTP 驱动三个独立的真实候选 `0.4.0-rc.2` headless 进程（bundled Node v24.22.3、独立 `DSH_HOME` 和 work 目录）。每个进程的 main model request 收到一个真实 `write` tool_use，随后请求带 tool_result 回到模型。后台 title 请求可能与 main 并发，因此 `integrations/dsh-mock-llm/title-aware.mjs` 按请求 system 前缀把它路由到独立官方 mock 实例，避免位置脚本误耗；原始请求/字节不改。**这是确定性协议 mock，不是实 LLM 推理或生产动作。**
- **实测矩阵**：三个真实候选进程均 exit 0、stderr 空、每进程 3 次 HTTP = main 2 + title 1；均有 1 个 `tool/call write`、1 个 `tool/result`，最终 reason `completed`。`pre` 与 `closed`：`tool/result` 是 `isError:true` / `error_code=ARMYWAN_DISPATCH_REQUIRED`，下一 main 请求的 `tool_result.is_error=true` 且内容含该码，目标文件不存在。`post`：`tool/result.isError=false`、`meta.operation=create`，下一 main 请求 `tool_result.is_error=false` 且含 `Created file`，目标文件恰好 1 个、内容精确为 `armywan-model-loop-write\n`。证据：ignored `evidence/dsh-model-loop-20261230/`（`summary.json`、每阶段原始 stdout/stderr/mock-requests/session transcript、post target；README.txt 与 19 文件 sha256.json），checks 全部 true。
- **测试与边界**：新增 `tests/dsh-mock-routing.test.mjs` 2 项测 title-first/main-first 不串脚本；`npm test` 18/18 PASS，`npm run verify` 7/7 PASS。未证明真实 LLM 推理、0.3.0-rc.5 或稳定 0.4.0 模型端到端、其他 built-in 工具（edit/apply_patch/pwsh）、subagent/MCP/network/付费、多会话身份、OS ACL、live profile 切换/运行中热回滚、GitHub staging 发布、创始人签名。`dispatch_allowed` 仍为 false，G-01/G-02 仍保留但 G-02 范围进一步缩小到“候选隔离 mock 模型→write 已验证，缺实模型/其余工具/live 迁移”。

## 2026-12-30 增量六：rc.2 对备份 profile 副本的隔离配置加载只部分成功（迁移阻断证据）

- **实际做法**：`tools/dsh-profile-migration-probe.mjs` 把已完成哈希校验的 `backups/BASELINE-20261229-01/profile-desktop` 复制到 ignored `var/dsh-profile-migration-20261230/home/profiles/desktop-isolated`，用隔离安装的候选 `@deepseek-ai/dsh@0.4.0-rc.2` 与 bundled Node `v24.22.3`、独立 `DSH_HOME` 执行 `--dump-config`。未启动 Electron 桌面、未改 live profile、未申请插件版本豁免。
- **实际结果**：DSH 进程退出码 0、无超时，但状态是 **`PARTIAL_CONFIG_LOAD_WITH_SKIPPED_INCOMPATIBLE_BUNDLES`、`migration_ready=false`**。跳过 6 个 bundle：`@deepseek-ai/dsh-desktop-host`（无法解析）、`@dsh-gis/dsh-qwen-image-generate`（要求 `^0.3.0-rc.1`）、`@crosery/dsh-viewer`（`<0.4.0-0`）、`@deepseek-ai/dsh-wecom` 与 `@deepseek-ai/dsh-client-ui-sidechat`（要求 rc.5 配套包）、`dsh-blender-mcp`（要求 `^0.3.0-rc.2`）。另有 `cordis.patch.yml` 的 `deep-view`、`dot`、`dot-attribution` 三个条目未找到加载点。16,646 文件 / 398,805,281 字节的源、副本运行前、副本运行后整树 SHA-256 都是 `085c313f8f8683668fdbbb4b720aca4d92b91e395591bf932925e935e64ac061`，配置转储没有改副本文本树。
- **证据**：ignored `evidence/dsh-profile-migration-20261230/` 含 `summary.json`、脱敏的 stdout/stderr 原始转储、README、`sha256.json`。原始输出含本机用户路径，只留在 ignored `var/`，归档副本脱敏并将两种哈希分别记在 `artifacts` 与 `archived_artifacts`。
- **边界/影响**：这是隔离 CLI 配置加载的**部分失败/降级**观察，不是可用迁移，也不等于桌面 host 或模型/工具端到端验证；不证明任何 profile 切换、回滚或稳定 0.4.0。它把迁移阻断具体定位到不兼容/不可解析的插件和缺失 patch 条目，进一步要求不可用“只改版本号/强行豁免”冒充兼容。`dispatch_allowed` 继续为 false，G-01/G-02 保留。

## 2026-12-30 增量七：隔离 profile 配置层从 6 skip + 3 missing 收敛到 2 skip + 0 missing；仍不迁移 live

- **操作范围**：仅操作 ignored `var/dsh-profile-migration-20261230/home/profiles/desktop-isolated` 及其一次性 rollback 副本。升级前保存 `pre-upgrade-snapshot`（16,646 文件 / 398,805,281 字节，整树 SHA-256 `085c313f8f8683668fdbbb4b720aca4d92b91e395591bf932925e935e64ac061`）。未写旧 profile、live profile 或 baseline backup，未授予版本豁免，未运行付费/外部模型。
- **依赖升级**：用 npm 执行 `pnpm@11.28.5`（匹配原 pnpm store v11）在隔离 profile 内 `--ignore-scripts` 安装。qwen 从 1.7.0→**1.8.0**（要求 `^0.4.0-rc.1`）；wecom、sidechat 从 0.3.0-rc.5→**0.4.0-rc.2**；blender 从实时 npm registry 重装同版本字符串 **1.0.0**，安装后 manifest 要求 `>=0.2.1-rc.1`。这不是在 live profile 上原地升级。
- **patch 清理**：仅在隔离 `cordis.patch.yml` 移除 3 条原始 `disabled: true` 且注释为 dsh-market package-switch 残留的 `dot-attribution`/`deep-view`/`dot`。删除前保存了原始备份且三者在原 profile 中本就是 disabled，ds-dot 也不在 dsh.profile.bundles；未盲目删除其他条目。`cordis.patch.yml` SHA-256 从 `72fa96d8…5a0658b` 变为 `ba92d017…d9c02e5`（完整值见 `patch-policy.yaml`）。
- **实际结果**：候选 0.4.0-rc.2 `--dump-config` 仍 exit 0。升级后 skip 从 6 降到 2、patch missing 从 3 保持 3；清理后 skip 仍 2、missing **0**。剩余 skip 恰为 `@crosery/dsh-viewer`（registry 0.5.0 明确排除 0.4 预发行，`NO_COMPATIBLE_REGISTRY_RELEASE_FOUND`）与 `@deepseek-ai/dsh-desktop-host`（`UNRESOLVED_DISTRIBUTION_SOURCE`）。四个成功升级/重装的 bundle 只达到 **`CONFIG_ACCEPTED_AFTER_ISOLATED_UPGRADE` / `INSTALLED_CONFIG_ACCEPTED_RUNTIME_NOT_TESTED`**，不是 `LOADED_AND_VERIFIED`：未启动新桌面 host，未验证真实 UI、账户、MCP、LLM 调用。
- **desktop-host 只读检查**：本机已安装 `D:\deepseek harness\resources\app.asar` 中确实含私有 `@deepseek-ai/dsh-desktop-host@0.3.0-rc.5`（13 个依赖 pin 在 rc.5），但 rc.2 候选与隔离 profile 都没有对应新发行；没有把旧私有 host 移植到 rc.2 或声称兼容。归档只记录 manifest 元数据与 app.asar SHA-256（`evidence/dsh-settings-20261230/desktop-host-inspection.json`）。
- **回滚演练**：`tools/dsh-profile-rollback-drill.mjs` 在另一个 ignored 一次性副本中模拟部分升级损坏（改坏 qwen manifest、删 cordis.patch.yml），用 pre-upgrade 快照恢复后整树 SHA-256 与原快照相同；候选对恢复态 exit 0 但仍 skip 6 / missing 3。这证明**备份可读且字节可恢复**，不证明旧桌面 runtime 可重新打开该副本，也不证明 live 回滚或 rc.2-ready；结果 `evidence/dsh-settings-20261230/rollback-drill.json`。
- **证据与测试**：`evidence/dsh-settings-20261230/isolated-upgrade-summary.json` 记录安装版本、engines、清理前后文件哈希、redacted dump 哈希、2 skip / 0 missing。`integrations/dsh-settings/bundle-policy.yaml` 与 `patch-policy.yaml` 是机器可读状态源；`node tools/build-dsh-settings-status.mjs` 派生 JSON。当前 `npm test` 24/24 PASS、`npm run verify` 7/7 PASS。G-02 的“配置层阻断”从整组不兼容缩小为两个明确未解决项，但仍无桌面 E2E、真实 LLM 或 live 切换，`dispatch_allowed=false`。

## 2026-12-30 增量八：DSH 设置契约、脱敏指纹与就绪门（3 PASS / 8 BLOCKED）

- **Owner 决策落地**：DSH 设置页是 LLM/账户/MCP 配置的唯一权威，ArmyWan 不另造并行的真实模型/密钥配置，密钥不离开 DSH 安全存储；仓内只存契约、脱敏引用与可重建指纹。`integrations/dsh-settings/` 新增 `settings-contract.yaml`、`required-capabilities.yaml`、`account-references.yaml`、`mcp-references.yaml`、`bundle-policy.yaml`、`patch-policy.yaml` 及健康门实现。
- **必须区分的能力**：`primary-planner` 要求真实 `text/tool_call/structured_output`，`internal-test` 至少 `text/tool_call`；都以真实 DSH Settings 页面值采集后计算指纹，不可用当前 DSH 0.3 会话模型名或我们声称的模型名硬编码。`effective-settings-fingerprint.json` 目前是 `NOT_COLLECTED`、hash `null`，不是有效脱敏导出。
- **实际门状态**：`healthcheck.mjs` 的 11 门中 `permission_boundary`、`required_patches`、`root_verify` PASS（最后一项使用本仓真实 7/7 报告 `evidence/dsh-profile-migration-20261230/root-verify.json`，其来源为最终审计 `16-final-verify.json`）；`effective_settings`、`llm_capabilities`、`account_status`、`mcp_status`、`required_bundles`、`real_llm_loop`、`desktop_host`、`rollback` 均 BLOCKED（其中后四项状态为 `MISSING`）。`migration_ready=false`、`production_dispatch_allowed=false`。`required_bundles` 仍计 6 个未达最终验收（4 个 runtime 未测、2 个未解决），不会把 config accepted 伪装为 loaded。
- **测试**：`node --test tests/dsh-settings.test.mjs` 6/6、全仓 `npm test` 24/24、`npm run verify` 7/7。测试覆盖脱敏指纹对时间戳稳定/对模型引用变化敏感、拒绝原始密钥或虚假 `COLLECTED`、committed 状态 fail-closed、只有完整正证据且 `migration_ready=true` 时仍强制 production=false、以及 isolates config 状态不得升级为 LOADED。
- **证据**：`integrations/dsh-settings/*.json`（派生状态）、`evidence/dsh-settings-20261230/`（升级、清理、回滚、desktop-host 只读检查、接入真实 root verify 后的健康门快照 `health-after-root-verify.json`），以及最终审计 `20-dsh-settings-20261230/`。健康门有阻断时 exit 1，fail-closed 不抛成 PASS。真实 DSH Settings 页导出、真实授权模型无害工具循环及创始人签名均未出现，不得声称 P2 全部完成。
