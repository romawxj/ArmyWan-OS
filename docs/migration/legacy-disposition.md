# 旧资产处置记录（ArmyWan staging）

状态日期：2027-01-01（Asia/Shanghai）。根据创始人当日明确指令，ArmyWan OS（新军团）只保留本仓库及其独立隔离 profile；旧军团历史遗留已从本机清理，不再作为本仓的运行、回滚或取证依赖。

## 1. 三环境、一个事实源

| 环境 | 用途 | 允许写入 | 实际状态 |
|---|---|---|---|
| `staging` | 隔离候选 DSH、ArmyWan staging、无害测试与内部演练 | 受控写入 | `ACTIVE_ISOLATED` |
| `production` | 只有创始人签署正式放行卡后才承接真实业务 | `founder_release_only` | `NOT_ENABLED`，`accepts_new_business=false` |
| `archive` | 本仓 Git 归档、脱敏 profile 快照、审计与交付证据 | 受控追加，不就地覆盖 | `PRESENT`（`archive/`，当前为空） |

每个真实任务必须携带 `environment_id`、`case_id`、`actor_id`、`commit_sha`、`profile_id`、`settings_fingerprint`。同一 `case_id` 只允许一个活动执行环境，不允许两个环境双跑。仓库里没有任何已签发切换令。

## 2. 已清理内容（2027-01-01）

- 旧 ArmyWan 仓库（原 E: 盘旧军团目录，含其 `.worktrees` 与根工作树）；
- 旧工作区中的旧工作树、临时上游/探针缓存、旧归档与旧工具残留；其中 RQ-305 镜头库的上游只读参照 `video-shotcraft` 已迁入本仓 Git 忽略目录 `var/upstream/video-shotcraft`；
- 旧 DSH profile（`gate-verify-20261223`、`verify-corps`）与旧军团 `dsh-digital-corps` 插件（含 junction 与 profile 内本地副本、presets 与 MCP 条目）；
- 本仓内的旧 `corps-archive/` 快照与 `upgrade-reports/`（仅在本仓 Git 历史中可见，不再是活动文件）。

本仓 Git 历史不重写；历史提交与 `deliverables/` 中的旧路径、旧环境描述仅作为当时事实，不再代表当前环境。桌面 `desktop` profile 只保留 `dsh-qwen-image-generate` 与 `dsh-blender-mcp` 两个本地源码插件，不再加载任何旧军团插件、preset 或 MCP 条目。

## 3. 回滚与恢复

- 回滚对象是本仓 Git 提交与本机隔离 profile 的脱敏快照（`archive/profile-snapshot/`）；不再存在可切回的旧军团环境。
- 旧仓删除前已生成临时备份用于删除前核对；删除后不以备份重新引入旧目录，如未来需要旧源码仅从本仓 Git 历史查看。
- 本仓的 `verify` 硬门会阻止旧根路径、秘密、超大文件与旧临时残留重新进入候选文件集。

## 4. 退出硬门（保持）

在以下全部有证据前，`migration_ready` 保持 `false`：

- 本仓独立 staging 的恢复演练与 case 单活实测；
- 新 GitHub 保护、必需检查、Secret Scanning/Push Protection 等实际启用证据；
- 候选 DSH 的真实兼容加载、真实 LLM 工具循环、Electron host、新目录恢复与运行中回滚证据；
- 创始人签署的迁移决定与放行卡。

仓库内 `integrations/stage-control/control-plane.mjs` 只验证声明与纯控制面，不会删除、冻结或切换任何资产。
