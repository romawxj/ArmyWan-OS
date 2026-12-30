# 能力缺口、Skill/MCP、插件与补丁生命周期

状态：2026-12-30。此文档是 staging 的能力自增长契约，不是“员工已经升级”或“插件已安装”的证明。当前 `skill-registry.yaml` 有一个经真实模型加载验证的低风险只读 Skill `armywan-content-preflight`：仅安装在隔离 `var/armywan-staging-20261230/home`，无生产安装或发布授权。bundle/patch 仅保留历史候选状态；生产放行仍关闭。

## 1. 员工不会做时，先形成能力缺口，不换个说法重试

管家/经理不能只重复提示词或偷偷降级。失败应生成可追踪 `capability_gap`，字段包括：`capability_gap_id, role, missing_capability, business_impact, current_evidence, proposed_paths, risk, owner, requires_founder_action, status, candidate, evidence`。`validateCapabilityGap` 会检查上述基础字段；`capabilityEscalationMissingFields` 使用能力注册表要求向老板说明：

1. 要达成的业务目标和当前限制；
2. 已验证的失败证据，而非猜测；
3. 缺少的模态/工具能力（文本推理、工具调用、结构化输出、图像、视频、语音、检索等）；
4. 推荐的具体 provider/model 及原因；
5. 预估费用、权限、外部数据发送与新增账号/密钥需求；
6. 在 staging 的验证方法、风险与降级/不采用替代方案；
7. 是否需要老板亲自授权/登录/付费或接受剩余风险。

面对缺模型（如 HappyWan 不具备 function calling/structured output）应明确 `MODEL_CAPABILITY_BLOCKED`，不能用视频模型充当管家，也不得为了“完成率”静默改用较弱模型或把未核验事实写成成熟方案。

## 2. 候选查找顺序

1. 官方文档、SDK、API、示例、connector 的原生能力；记录版本/官方 URL/适用账号与权限。
2. 只有原生能力不足时，评估公开 GitHub 实现/插件：先看许可证、维护活跃度、release、issue、依赖、安全、权限、凭据接触面、可替换性、成本和回滚。
3. 对第三方能力先在隔离目录/虚拟环境/候选 profile 安装测试；不直接装 live profile。新版本 DSH、bundle、plugin、MCP、patch、Skill 都不能绕过升级审计。
4. 自研补丁应最小、可审、有测试、可撤；禁止改版本字符串、写空 patch、用退出码 0、部分 `--dump-config` 或 mock 输出冒充升级/兼容成功。

## 3. 缺口状态机

`control-plane.mjs` 实现并仅允许：

`OPEN → TRIAGED → RESEARCHING → CANDIDATE_FOUND → ISOLATED_VALIDATION → PR_SUBMITTED → STAGING_VALIDATED → PRODUCTION_CANDIDATE → CLOSED`；每步可 `REJECTED`，终态不自动重开。

| 目标状态 | 前置证据（`advanceCapabilityGap`） |
|---|---|
| `TRIAGED` | `owner`、`triage_decision` |
| `RESEARCHING` | `official_sources_checked`；记录官方与 GitHub 路径 |
| `CANDIDATE_FOUND` | `candidate.name/source/licence_spdx`、`research_priority 1..4`；若 `direct_install_to_live_requested:true` 直接阻断 |
| `ISOLATED_VALIDATION` | 隔离测试 PASS、安全审查 PASS、权限审查 PASS、许可证审查 PASS、`rollback_plan`；候选记录不得缺失 |
| `PR_SUBMITTED` | 隔离测试 PASS、真实 `patch_ref`（PR/commit） |
| `STAGING_VALIDATED` | `evidence.staging_validation.status=PASS`、权限矩阵已更新、审计证据完整、批准已验证 |
| `PRODUCTION_CANDIDATE` | 已验证审批；仍需创始人放行，**本函数从不安装 live profile** |
| `CLOSED` | 沿合法状态链到生产候选，保存最终证据；关闭不等于自动可生产 |

返回结构始终包含 `live_profile_install_performed:false`、`candidate_only:true`。它只评估证据，不安装、不写 DSH 内部数据库，也不变更 profile。

## 4. 试验记录与合规边界

每次隔离试验保存：候选版本/commit、许可证文本或 SPDX、依赖锁、运行环境与 profile 路径、权限/作用域、失败与安全扫描、最小无害测试结果、回滚命令、退出码、残留物与哈希。禁止在测试里使用客户数据、外部发布、付费调用、生产数据库或 live profile。涉及验证码、登录、支付、平台审核、账号安全时必须人工接管，不开发绕过。

通过隔离验证的 Skill/MCP/bundle 只进入 PR/契约和版本清单；至少 staging 三个连续内部任务、独立恢复和回滚测试后再成为生产候选。权限矩阵要显式写 default deny、read-only、dispatch-required 与人工确认类型，不能把“已装成功”当“已获许可”。

## 5. 本轮实际进展与差距

- 已验证一个低风险 Skill：`skills/armywan-content-preflight/SKILL.md` 的副本安装到隔离 `var/armywan-staging-20261230/home/skills/armywan-content-preflight/SKILL.md`，哈希与源一致；真实调用只开放 `skill` 工具，DSH 目录发现该 Skill、模型发出了唯一 `skill` 调用并读取正文，最终草稿通过合同校验（见 `integrations/content-rehearsal/verification.json`）。这只是 staging 生效，不是生产启用或能力全面升级。
- `skill-registry.yaml` 记录该 staging active binding（真实 model assistant 消息 2 条、tool 调用 1 个），其余仍为候选/建议；未安装或切换到任何 live profile，也未安装/启停/升级 bundle、patch 或 MCP。
- MCP 注册仍为空/NOT_COLLECTED，没有真实连接器健康或平台授权证据；平台能力缺口应通过老板操作卡请求必要登录，技术配置和健康检查由 DSH 负责。
- 候选 DSH 的部分 bundle/patch 状态仍是 staging 观察，未解决为允许生产的状态；没有创始人放行就不得改 live 或宣称员工已获增强。至少三个连续内部任务、独立恢复/回滚等生产候选前置证据尚未由本次 Skill 演练满足。
