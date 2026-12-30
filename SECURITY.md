# 安全政策与威胁模型

ArmyWan OS 处理的是“能指挥模型与工具做事的治理层”。安全默认值是 **拒绝**，不是“模型认为可以”。本仓当前只提供隔离 staging 审计快照，不是生产服务；`production_dispatch_allowed=false`、`external_publish_allowed=false`、`paid_action_allowed=false`、`live_profile_switch_allowed=false`。

## 报告漏洞

请使用 GitHub 仓库的 **Security → Report a vulnerability** 私密漏洞报告入口（本仓启用 Private Vulnerability Reporting），或只通过维护者公开资料里提供的私密渠道先行联系。

**不要在公开 issue、PR、讨论区或截图中提交：** API key、OAuth/refresh token、cookie、密码、私钥、`.env`、原始 DSH profile/会话数据库、真实客户资料、未修复漏洞的可利用细节。发现已经提交的秘密时，请只报告文件/提交位置与影响，不要复述秘密值；维护者应按 [OPERATIONS.md](OPERATIONS.md) 的隔离与吊销原则处理，但任何已进入远端历史的值都必须视为需要轮换。

## 支持范围

当前仅对 `main` 上最新审计快照的治理控制、测试代码与受控集成入口做安全复核。历史报告是时点证据，不代表旧候选或旧提交仍然受支持。运行时 `0.4.0-rc.2` 是预发行候选而非稳定版放行；live profile、旧仓、账号、云盘与生产系统不在本仓自行修改的范围。

## 核心原则

- **默认拒绝**：没有有效回执、主体、动作、范围与时间窗的高影响动作不执行；未知结果先查询，不重复提交。
- **最小权限**：每个工具、账号、网络与文件系统权限都要单独声明与实测；GitHub Actions 默认令牌只读，工作流只用完成任务所需权限。
- **失败关闭**：版本/配置不可验证、schema 漂移、审计链坏、审批缺失、证据不足必须 `BLOCKED`/`FAIL`，不能输出 `PASS` 或“尽量发布”。
- **凭据与个人数据零入仓**：仓库只保存非秘密引用、状态、摘要/公钥。账号登录与密钥只通过 DSH Settings、安全存储、官方 OAuth 或受控浏览器；Git、日志、证据、PR 与 CI 产物不得含明文秘密、cookie 或本地用户目录。
- **批准人 ≠ 执行人**：高影响动作需要绑定的一次性批准；逻辑工具/模型角色不能自签商业批准。批准人自我执行、重复派发、失败残留由负向测试约束。
- **对外动作可撤回但不能假装回滚**：平台 API 无事务回滚；撤回/下架、平台回执与通知老板是独立补偿流程，不等于本地数据库回滚。

## 已识别风险与控制

| 风险 | 控制 | 复验入口 |
|---|---|---|
| 用“继续/看着办”冒充商业批准 | 阶段、一次性签名回执与批准矩阵分离；founder 专用高影响动作 | `core/approvals.mjs`、`tests/ledger.test.mjs` |
| 评审/助手自我批准或越权 | 角色回执不代替 founder；PXF/DC12 与商业批准分离 | `tests/`、`governance/registries/approval-matrix.yaml` |
| 回执重放、重复派发、失败后残留 | 同一事务消费并写状态，失败整体回滚；去重与审计哈希链 | `core/ledger.mjs`、`npm test` |
| 修改/删除审计掩盖 | 数据库触发器拒绝 UPDATE/DELETE/REPLACE，校验哈希链 | `npm test`、`npm run verify` |
| API key/token/cookie 泄漏到 Git、日志或证据 | DSH 安全存储/受控浏览器接管；摘要/引用而非秘密；本地及 CI 扫描；GitHub Secret Scanning + Push Protection | `tools/verify.mjs`、GitHub 设置证据 |
| 把配置文件或预发行候选当真实运行验收 | 分离配置一致、健康检查、运行态证据与创始人签署；`BLOCKED` 不降级 | `integrations/dsh-settings/`、`tools/check-final-requirements.mjs` |
| 模型/工具提示注入、越权写文件 | dispatch 五门校验与工具 guard 双重约束；真实模型仅匹配批准范围才可写入；未验证工具保持阻断 | `docs/dsh-real-text-model-verification.md`、`npm run verify` |
| 无官方 API 的平台被伪造能力或绕风控 | 平台约束登记；浏览器路径必须人工接管，官方能力未验证即阻断、不自动发布 | `docs/content/platform-capability-matrix.md` |
| 健康、睡眠、疗效等未经证实的内容被发布 | 知识事实审核、科学/事实审核与发布门分离；未确认知识只能是假设 | `integrations/content-knowledge/`、`docs/content/content-production-and-review.md` |
| 供应链/依赖与 Actions 权限过宽 | 锁文件、只读工作流、最小化 `permissions`、Dependabot 监测与安全更新 | `package-lock.json`、`.github/workflows/verify.yml`、GitHub 设置证据 |
| DSH 升级后适配失效或 live profile 被误改 | 兼容性台账 fail-closed；候选只在隔离目录；回滚/恢复演练不触碰 live | `compatibility/dsh.yaml`、`docs/migration/restore-and-rollback.md` |

## 仓库安全配置

仓库管理员应验证而非假设以下 GitHub 平台控制已启用：Secret Scanning、Push Protection、Dependabot alerts/security updates、Private Vulnerability Reporting、Actions 默认只读令牌、`main` 分支保护及 required `verify`。仓库配置与故意失败 PR 的原始脱敏证据见交付报告指向的 GitHub 迁移审计包；若某项无法启用或与单人维护模式冲突，必须如实记录为缺口，不能只凭本文件宣称已生效。

## 不在本仓范围

不替创始人登录第三方平台、支付、生成高影响批准、删除旧仓/备份或修改生产账号；不保存密码；不把演示占位图当作真实产品素材；不进行真实客户触达或公开投放。所有真实账号授权和最终高影响批准必须由有权限的人在原生渠道完成并保留脱敏回执。
