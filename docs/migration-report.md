# 迁移、基线备份与旧→新映射

记录日期：2026-12-29（Asia/Shanghai）。目标仓 `E:\ArmyWan` 为独立 staging，不是旧仓原地修改。

## 1. 先备份（已完成）

基线目录：`E:\ArmyWan\backups\BASELINE-20261229-01`。包含四个独立副本：旧 ArmyWan 仓、DSH runtime 0.3.0-rc.5、DSH updater 0.3.0-rc.5、旧 profile-desktop。备份复制完成后重新清点：**45,187 个文件，8,668.06 MiB**，另存旧仓全引用 bundle `ArmyWan-all-refs.bundle`（356.79 MiB，不计入上列目录副本）；备份被 `.gitignore` 排除。

完成后的只读比对（`evidence/final-audit/FINAL-AUD-20261229-01/01-backup-*.json`）：旧仓 20,499 个共有文件、runtime 8,036 个、updater 5 个全部 SHA-256 一致；profile 16,646 个文件/路径齐全，16,645 个 SHA-256 一致，仅运行中的 `.dsh-market/log.ndjson` 因继续写日志而变化，故将其明确列为“活动日志不保证时点一致”，不写成全量 hash PASS。备份时旧 DSH 仍在运行，恢复生产前应先停写或做一致性快照并复验。

准备阶段的清单在 `E:\ArmyWan\upgrade-reports\UPG-20261229-01\`，含 profile snapshot、Git 快照、账号引用与依赖/技能清单。含本机路径或会话元数据的原始诊断属于本地证据，不打包外发。

**没有做**：没有把备份硬链接/移动出原处；没有删旧仓、旧 profile、旧 node_modules、旧密钥或任何历史资料。没有向任何 GitHub 仓库推送本次新仓，也没有创建新的 GitHub 保护配置。

## 2. 已新建的权威源

为避免继续在多份互相冲突的 Markdown/代码中猜规则，新仓按权威种类拆开：

| 旧状态（审计/基线） | 新位置与处理 |
|---|---|
| 旧仓多份规则文档版本/条款互相矛盾 | `governance/registries/rule-registry.yaml`：16 条活动规则，冲突条款不直接搬；旧原文留在只读基础备份供追溯 |
| 审批权散落在提示词/岗位说明，DC-12/评审可被误作商业批准 | `approval-matrix.yaml`：13 类动作，只有 founder 可批准锁定/基线/G1/G2/派发/外部/付费/上云/恢复；PXF、DC-12 是专项评审回执而非商业批准 |
| “研究→锁定→基线→派发→验收”只靠口头约定 | `governance/lifecycle/lifecycle.yaml` + `core/ledger.mjs`；状态转换和回执绑定由数据库事务实现 |
| 规则/任务模板缺机器校验；证据格式不统一 | `governance/schemas/` 13 类 Schema；YAML 源生成 `registry.lock.json`，防手改漂移 |
| 10 类“能力”容易被当成已安装 | `skills/skills-registry.yaml`：只有 4 项是 staging 内实现，其余 6 项明确 `proposed_only` |
| 外部集成边界含旧内部渠道/账号 | `integrations/integrations-registry.yaml`：仅本地 ledger，`not_published`、`not_called`、`no permission` 明示 |
| 声明 DSH 0.3.5 / 目标 0.4.0，但本机观测 0.3.0-rc.5 | `compatibility/dsh.yaml`：0.4.0 BLOCKED_TARGET_NOT_FOUND；0.4.0-rc.2 因 Node 24.5.0 不满足 `^24.22.3` 未安装 |
| 几套文档都称“唯一真相”，没有可执行权威顺序 | `GOVERNANCE.md` 定义创始人当前明示 > 活动规则/审批矩阵 > 已签名回执 > 台账/证据；本报告不新增权威规则来源 |

## 3. 新核心到底做了什么

`Ledger.createCase` 是草稿；`beginExploration` 后才能记录至少 8 个机会、3–5 个方向；必须显式 `converge` 后 founder 才能用回执锁方向；再签名锁基线；最后同事务消费 G1、G2、PXF、DC-12、founder dispatch 五张回执才写入 dispatch。重复回执、批准动作/主体/范围不对、过期、自批、缺一张回执都会在提交前被拒绝，失败回滚不留下半派发。审计为 SQLite 触发器禁止改删 + 哈希链。核心只用公钥验签，私钥只在调用端（演练为内存临时密钥）。

**边界**：这证明新内核本身的控制和反例，不是 DSH 运行时已受其约束。当前没有生产 adapter，不能把 `verify PASS` 解读为所有工具调用都会被拦。

## 4. 旧规则冲突的处理

详见 `docs/rule-map.md`。核心原则是删除歧义而非叠加更多“最高优先”：普通继续话语不构成商业批准；评审与商业批准分离；只读不能靠一个 flag 宣称系统级隔离；未验证版本 fail-closed；合格验收 ≠ 赚钱/有人买；旧数据只读留档但新操作不在旧路径上继续写。

## 5. 待接续迁移（未完成，不能写 PASS）

1. **获取真实目标**：需要 DSH 0.4.0 实际包与适配契约；若使用 0.4.0-rc.2，先经创始人批准升级 Node 并记录兼容性测试，不把预发行版当稳定版。
2. **写 adapter**：DSH 插件/插件包中只保留入口适配，把每次候选方向、评审、发布/付费前拦截委派到 Ledger；真实工具权限由运行时 allowlist + OS ACL 双重约束，不靠提示词。
3. **隔离 profile staging 实测**：复制备份到 ignored `app/profile-staging`，注入 adapter 并在独立 DSH 进程测试正常流/负向流/断线/升级回滚，再经创始人批准 native profile 切换。当前无此 adapter 和 runtime 实测记录。
4. **GitHub**：模板已写，真实分支保护/CODEOWNERS team/ruleset/审批/secret scanning 必须在 founder 提供新仓和授权后由原生 GitHub 配置并截图/API 取证；不触碰旧生产仓。

回滚点：旧 profile、旧仓和 8.29 GiB 备份原地保留。新仓可整目录删除，不影响旧系统。由于 native profile 从未被改，今天不需要执行 native 回滚，只需不切换。
