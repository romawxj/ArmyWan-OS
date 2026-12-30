# 旧资产处置契约（ArmyWan staging）

状态日期：2026-12-30（Asia/Shanghai）。本文是**处置契约和当前观察**，不是“旧资产已经封存”的证明。`integrations/dsh-settings/settings-contract.yaml` 的 `legacy-production.actual_state` 仍为 `NOT_FROZEN_BY_THIS_CHANGE`。

## 1. 四类环境、一个事实源

| 环境 | 用途 | 允许写入 | 本轮实际状态 |
|---|---|---|---|
| `legacy-production` | 旧 DSH、旧 ArmyWan、旧 profile，供回滚与历史核查 | 仅冻结后只读；不再接收新业务 | `NOT_FROZEN_BY_THIS_CHANGE` |
| `staging` | 隔离候选 DSH、ArmyWan staging、无害测试与内部演练 | 受控写入 | `ACTIVE_ISOLATED` |
| `production` | 只有创始人签署正式放行卡后才承接真实业务 | `founder_release_only` | `NOT_ENABLED`，`accepts_new_business=false` |
| `archive` | Git bundle、加密 profile 备份、审计证据、交付物与迁移报告 | 受控追加，不就地覆盖 | `PRESENT` |

每个真实任务必须携带 `environment_id`、`case_id`、`actor_id`、`commit_sha`、`profile_id`、`settings_fingerprint`。同一 `case_id` 只允许一个活动执行环境；切换必须保留旧环境的审批回执与任务状态，不允许两个环境双跑。仓库里没有任何已签发切换令。

## 2. 保留旧 Git，不删除历史

隔离新仓为审查对象；不删除旧仓、不删历史分支，也不把 staging 验收写成生产迁移。获得创始人授权后，按以下顺序冻结：

1. 在旧仓记录最终提交、`git status --porcelain` 空结果、子模块/大文件清单和环境版本。
2. 打 `legacy-final-before-migration-20261230` tag（若同日重试，使用新的时间戳名称，不移动旧 tag），创建包含全引用的 `git bundle`，并测试 `git bundle verify` 与全新目录可恢复。
3. 在旧仓根放置只读说明：已冻结、活动事实源位置、回滚恢复命令、禁止新业务和搬移目录提示。
4. 旧 GitHub 仓库不删除。为它保留 archive 状态/历史迁移说明，指向新仓；敏感历史先撤销/轮换并在双备份后由创始人批准清理。清理历史不等于删旧仓。
5. 新 GitHub 仓库实际配置保护后才可称为新事实源；本仓库内的工作流文件不证明远端保护生效。

**当前观察：** 本轮未执行旧 Git 冻结、tag、bundle 或旧 GitHub 归档操作；这些动作需要单独授权和可复核证据。

## 3. 保留旧本地目录与旧 profile，不删除用户资产

1. 冻结前确认旧进程停止、无写入者，记录 `git rev-parse HEAD`、remote、status、Node/DSH 版本、profile 路径、环境变量覆盖、workspace 路径。
2. 对旧本地目录生成逐文件清单（路径、字节、SHA-256、修改时间）和顶层 `LEGACY-READONLY`/清单指引。只读受限在实际文件权限上声明并验证，不能只因写了 `NOTES` 就宣称生效。
3. 旧 profile 在停写后快照到 archive，加密后校验可还原性；若日志在活动期间变化，如实标成“活动期间快照”，不得宣称静止一致。新 DSH 使用新的 `DSH_HOME`/隔离 profile 路径，绝不原地升级或写入旧 profile。
4. 切换前复查：旧 profile 路径、环境变量、remote、Skill、MCP 配置、workspace 和交付证据不得成为活动系统的隐式引用；旧密钥不被新 staging 读取或复制。
5. 旧仓/旧目录最终哈希与迁移前后清单进入归档。回退时只切回旧环境，不在两个环境写入同一 case。

## 4. 临时缓存与证据/备份分开

| 类别 | 例子 | 保留与清理 |
|---|---|---|
| 可重建临时缓存 | 编译缓存、临时解包目录、已归档的临时输出 | 仅在不含证据、且可从锁定依赖重建时清理；记清理清单 |
| DSH 运行时／候选包 | DSH bundle、Electron、rc2、批准的 MCP 依赖 | 至少完成三个内部任务、全新目录恢复与回滚演练前保留 |
| 任务状态与证据 | 状态机、审批/回执、审计链、交付报告、manifest、bundle、加密备份、profile 快照、迁移报告 | 0–7 天全留；7–30 天只清已核验可重建缓存；30–90 天保留关键证据；90 天后由创始人决定。正式业务证据按法律、平台与合同要求长期保存，不得用“缓存清理”误删 |

本轮未删除任何旧仓、旧 profile、备份或关键证据。任何删除都必须另行匹配已批准范围、清单和恢复能力。

## 5. 退出硬门

在以下全部有证据前，`migration_ready` 保持 `false`：

- 旧 Git、旧目录与旧 profile 的冻结事实、校验和、独立备份恢复测试；
- 四环境隔离和 case 单活实测；
- 新 GitHub 保护、必需检查、Secret Scanning/Push Protection 等实际启用证据；
- 候选 DSH 的真实兼容加载、真实 LLM 工具循环、Electron host、新目录恢复与运行中回滚证据；
- 创始人签署的迁移决定与放行卡。

仓库内 `integrations/stage-control/control-plane.mjs` 只验证声明和纯控制面，不会删除、冻结或切换任何资产。
