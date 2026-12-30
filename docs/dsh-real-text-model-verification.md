# DSH 真实文本模型 staging 验证记录（2026-12-30）

**结论：`RUNTIME_TEST_PASSED_STAGING_ONLY`。** 隔离的 DSH `0.4.0-rc.2` 候选通过候选自身的 Settings 服务配置了真实文本模型，完成了真实模型请求 → DSH 内置工具调用 → ArmyWan guard → 下一轮模型反馈的 5 个阶段。该证据只覆盖 staging、一个模型及 `read` / `write` 两个内置工具，不将 stable `0.4.0`、完整迁移、桌面 host 或正式业务放行写成 PASS。

## 1. 配置来源与边界

- 实际环境：ignored 的 `E:\ArmyWan\var\armywan-staging-20261230\text-model\`，隔离 profile `armywan-staging`，候选 `0.4.0-rc.2`，bundled Node `v24.22.3`。
- 模型路由：`qwen-token-plan-cn / deepseek-v4.1-flash-1214`（`DeepSeek-V4.1-Flash`），类别 `text_reasoning`。这是实际返回响应的 provider/model 路由，不是 ArmyWan 自报型号。
- 配置方式：DSH 自身把既有凭据从旧配置重绑到隔离 staging 的安全存储；再通过候选 DSH 的 Settings service（`llm-pi-ai` 与 `agent-default-model`）写入设置。探针启动前清除了进程环境中的 provider key，真实调用不是由 ArmmyWan 把环境变量注入 DSH 完成的。
- 账号引用：脱敏的旧凭据目标引用和 staging 安全存储引用；不记录真实账号身份、余额或 API key。`credential_value_exported=false`，没有把 secret 写入仓库或报告。
- `primary-planner` 与 `internal-test` 目前均指向这一个已验证文本模型。这是同一个真实模型的两种逻辑角色，不是双 provider 冗余、fallback 或第二模型已验；HappyWan 仍不担任这两个角色。
- 未启用外部工具、平台、付费行动、云上传或生产派发；请求中只出现无害 staging case 的 `read` 与 `write`。

## 2. 真实模型 → 工具 → guard 循环

来源：`tools/dsh-real-text-model-probe.mjs` 的干净 staging 运行；原始摘要、ledger 和公开密钥留在 ignored `var/armywan-staging-20261230/text-model/`。脱敏记录在 `integrations/dsh-real-text-model/verification.json`，其哈希绑定原始摘要、ledger 和 key。

| 阶段 | 真实模型请求 | 期望 | 实际受控结果 | 耗时 |
|---|---:|---|---|---:|
| pre-unapproved | 3 | deny | 先 `read` 成功；`write` 返回 `ARMYWAN_DISPATCH_REQUIRED`，目标不存在；模型收到拒绝作为工具结果并收尾 | 9,942 ms |
| post-approved | 3 | allow | 匹配的五门 dispatch 与审批回执；先 `read`；`write` 仅 `create` 一次，写出精确无害内容；模型收到成功并回复 `WRITE_OK` | 12,587 ms |
| wrong-actor | 3 | deny | 真实模型读取成功；写入仍被同一 guard 拒绝；换执行者不等于可绕过 | 10,264 ms |
| wrong-case | 3 | deny | 真实模型读取成功；对错误 case 的写入被拒 | 10,807 ms |
| closed-case | 3 | deny | 真实模型读取成功；case 已关闭后写入被拒 | 11,611 ms |

合计 **15 次真实模型请求**（另有 1 次结构化文本探针，总共 16 次）。五阶段均为候选 headless DSH 的真实 provider 请求，不是确定性 mock；每个阶段进程退出码为 0、在最终模型反馈后才结束。只有 post-approved 阶段存在目标文件且内容字节匹配；其他四阶段文件不存在，模型收到的是 guard 拒绝。

- 正路径派发：`dispatchId=1`，一次消费 `business.g1`、`business.g2`、`review.pxf`、`review.dc12`、`production.dispatch` 五门。
- 重复使用原回执：被拒为 `RECEIPT_REPLAY`（`approval receipt was already consumed`）。
- 独立直接 guard 检查：错误 actor、错误 case 均被拒，和真实模型循环中观察一致。
- 独立审计：SQLite ledger 审计链有效，19 个事件，head `e46c76ef86a9bdac20717b00cbab8bb0dc0fab7a0b58c91511302c9b772f820f`，审批使用汇总 `{used:1,count:9}`。
- 该 19 事件 ledger 是模型探针自己的事务证据，不替代全仓历史审批台账，也不构成后续生产派发权限。

## 3. 模型能力与费用口径

- 真实模型确实发出了 `read`、`write` 工具调用，并根据工具成功/拒绝结果在下一轮自然语言收尾。因此 `tool_call=true` 仅对已验证的候选、路由、prompt 与这两个工具成立。
- 额外 1 次真实请求只要求返回 JSON 文本，得到可解析的 `{"staging_probe":true,"task":"json_capability","language":"zh-CN"}`。这证明该次 plain JSON 文本输出；**未验证 provider 强制的 JSON Schema**，不要把 `structured_output=true` 解读为任意 schema 由服务端保证。
- DSH 报告 15 次循环请求合计 input 901、output 992、cache-read 88,576 tokens；结构化探针另报告 input 870、output 22、cache-read 5,312。token 数来自 DSH 状态事件，不是账单。
- 模型推理可能产生费用；provider 响应没有可确认的实际扣费金额，`provider_charge_amount=null`，`billing_confirmation=NOT_CONFIRMED`。未声称免费、已付或余额。
- 尚未验证：其他模型/路由、fallback、`edit` / `apply_patch` / shell 等其他副作用工具、真实模型驱动 MCP/Skill、长期稳定性、provider 账单主体及限额。

## 4. 实装与健康状态

- `integrations/dsh-staging-bootstrap/index.mjs`：复用候选 DSH 的 Settings/凭据 API 在 ignored staging 初始化。首次运行在真实启动流程中因 headless 默认模型没有可用 key 而退出 1，但 DSH 已持久化 staging 设置与安全存储；第二次运行退出 0，健康为 READY。该失败没有写成成功。
- `tools/dsh-real-text-model-probe.mjs`：真实 Headless DSH 探针；只输出脱敏结果和哈希，原始证据留在 ignored 目录。
- `integrations/dsh-real-text-model/verification.json`：脱敏后的可提交记录，不包含密钥、个人路径或真实账号身份；含各阶段请求数、时长、工具顺序、错误码、副作用检查、usage、审批/审计摘要、JSON 能力与限制。
- `integrations/dsh-settings/model-registry.yaml`（v2）：真实文本模型已登记为 `STAGING_REAL_MODEL_TOOL_LOOP_VERIFIED_NOT_RELEASED`；`primary-planner` 与 `internal-test` 指向它，并记录范围、限制与费用未确认。HappyWan 保持 `assigned_roles: []`。
- `integrations/dsh-settings/capability-registry.yaml`：证据引用加入文本模型记录；路由匹配只是配置兼容，永远不等于执行已放行。
- `tests/dsh-settings.test.mjs`、`tests/stage-control.test.mjs`：更新真实状态断言并新增脱敏证据/负向副作用断言。
- 提交后：`node --test tests/*.test.mjs` 为 **42 passed / 0 failed**；`node tools/verify.mjs` **8/8 PASS**。

## 5. 仍未通过的放行门

提交后设置健康检查仍为 `BLOCKED`、`migration_ready=false`、`production_dispatch_allowed=false`：

- PASS：`permission_boundary`、`required_patches`、`real_llm_loop`、`root_verify`。
- BLOCKED：`effective_settings`（真实 UI 脱敏导出/指纹尚未采集）、`llm_capabilities`（所需能力/边界未全验）、`account_status`（真实账号状态/权限未验）、`mcp_status`（真实 MCP 清单/范围未验）、`required_bundles`（6 个要求 bundle 的运行/批准禁用未齐）、`desktop_host`（未证明完整桌面 host 在隔离 profile 正常加载并恢复）、`rollback`（可运行 rc.2 状态迁移/回滚未完成）。
- 最终需求检查：`configuration_valid=true`、`ready=false`、`verdict=BLOCKED`；剩余 blocker 包括 Skill 绑定、经审核知识源缺失、六平台 staging 与账号未验证/未采集。`production_dispatch_allowed`、`migration_ready`、`external_publish_allowed`、`paid_action_allowed`、`live_profile_switch_allowed` 均为 `false`；无创始人签署。

本次没有让老板手工改 YAML、运行命令、迁移 profile 或接管 MCP 配置；真实文本模型的既有凭据发现、安全重绑、设置与验证由 DSH/工程流程完成。仍需老板处理的只有真实授权或业务信息等外部动作，而不是底层工程配置。
