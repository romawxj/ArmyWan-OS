# ArmyWan 模块化运行时与本地富媒体交付（staging）

**结论状态：** `BLOCKED_NO_GO` 不变。本文记录隔离 staging 分支里的工程收敛，不构成内容事实核验、平台授权、付费授权、迁移或生产放行。

## 1. 承载边界

| 承载 | 负责 | 不负责 |
|---|---|---|
| Git 仓库 | 领域代码、适配器契约、声明式登记表、迁移、模板、测试、说明 | 账号秘密、真实运行状态、大媒体 |
| DSH Settings | 模型/账号/OAuth/MCP/秘密的实际配置与健康状态 | 业务事实与审批的唯一来源 |
| SQLite | case、DAG 节点、依赖、审批、模型/工具调用、费用、资产、交付物、事件、恢复点 | 大二进制存储 |
| 本地资产与交付目录 | 原始媒体、report.html、PDF、Markdown、manifest | 反向成为任务状态库 |
| 云盘（可选） | 出站同步副本 | 本地交付的唯一事实源 |

本分支没有读取或改写 DSH live profile，也没有启动任何云盘同步；`packages/connectors` 只有适配器契约和禁用实现，远端失败只会形成独立回执，不改变本地包。

## 2. 目录与模块

- `apps/runtime`：组合根；在进程内装配任务引擎、策略、能力、知识、模型路由与内容流水线。
- `apps/worker`：短生命周期 worker 入口，运行指定 case 后关闭事务库并退出。
- `apps/steward/demo-delivery.mjs`：staging 案例编排与本地交付演示。
- `apps/viewer`：本地查看器的 HTML/清单生成契约。
- `packages/domain`：目标、产品、scope、状态、发布旗标与规范化 JSON。
- `packages/task-engine`：DAG 调度、持久化节点状态、依赖、重试、超时、熔断、检查点、幂等副作用和租约/清理。
- `packages/policy-engine`：角色、节点类型、worker 池、产品/账号 scope 与放行旗标的 fail-closed 判定。
- `packages/audit` 与既有 `core/ledger.mjs`：事件与哈希链审计。
- `packages/knowledge`、`packages/capability`、`packages/model-router`：版本化知识、能力登记与模型路由契约。
- `packages/content-pipeline`：内容基线/变体、图像/音频/视频预览的生产流水线；不复用模型路由来做事实批准。
- `packages/delivery`：路径安全、报告 HTML、媒体校验、manifest 与交付校验。
- `packages/recovery`：分支基线门、旧路径映射/残留门、SQLite 备份恢复、安全文件操作和迁移工具。
- `packages/connectors`：云盘适配器接口；默认禁用。

原有 `core/`、`governance/`、`integrations/`、`tools/` 不与新结构抢写权限，分支基线门阻止基于落后 main 的修改。旧军团目录、旧仓与旧 profile 已于 2027-01-01 另行清理，本仓不保留外部旧依赖；历史交付仍保留在本仓 Git 历史与 deliverables/ 中。

## 3. 事务状态与受控任务图

迁移 `migrations/001_modular_runtime.sql` 与 `002_content_pipeline.sql` 建立 SQLite 表与索引。任务以产品/账号 scope 创建，节点记录类型、角色、池、输入输出、依赖、超时、重试、缓存策略、幂等键、审批要求与状态。

- 依赖满足后才就绪；无依赖分支在同一事件循环内并发执行，join 等待所有前置节点。
- 失败节点按重试策略只重跑该节点；已记录的外部副作用按幂等键回放，不重复发送。
- 暂停在节点安全边界生效；关闭并重开新进程后从数据库检查点恢复，已完成节点不重跑。
- 不同角色/池使用独立并发槽；池级超时和连续失败阈值触发熔断，阻塞任务让出资源。
- 调度优先级覆盖老板紧急、生产发布、内部验证、自动化情报、低优先级能力建设；同一优先级轮转。
- staging 默认标志全部为 false；`publish`、`paid.call`、`migration.apply`、`live.switch_profile`、`production.dispatch` 由独立动作 API 和节点策略双重拒绝，不靠 handlers 自律。
- `recovery/backup.mjs` 使用 SQLite 一致性备份和 SHA-256；损坏/篡改检测后隔离并从已验证备份恢复。

## 4. 声明式规则与校验

以下声明均为 v1，并各自带 JSON Schema 与加载器校验；`tools/verify.mjs` 的 `declarative-runtime-registries` 会在每次门禁中真实加载全部登记表。

| 登记表 | Schema |
|---|---|
| `policies/runtime-policy.yaml` | `schemas/runtime-policy.schema.json` |
| `policies/worker-pools.yaml` | `schemas/worker-pools.schema.json` |
| `roles/roles.yaml` | `schemas/roles.schema.json` |
| `capabilities/registry.yaml` | `schemas/capability-registry.schema.json` |
| `integrations/model-adapters.yaml` | `schemas/model-adapters.schema.json` |
| `knowledge/sources.yaml` | `schemas/knowledge-registry.schema.json` |
| `migrations/legacy-path-map.yaml` | `schemas/legacy-path-map.schema.json` |

知识源为空或未核实是显式阻断，不因登记表通过 Schema 升级为事实。模型登记是本地路由契约；本分支没有新增真实模型调用、付费调用或 HappyWan 调用。

## 5. 旧路径迁移与合并保护

`migrations/legacy-path-map.yaml` 以 `old_path/new_path/status/owner/removal_commit` 记录映射；校验器要求旧路径和新路径存在、POSIX 相对且已规范化，状态与目标字段匹配。`legacy-path-map-and-residue` 门检查旧家族代码仍存在但新模块不得从旧路径回引，并扫描临时/残留文件。保留状态优先于删除；该登记表不是“已删除”的声明。

`merge-baseline-current` 在真实 Git 工作树中比较当前分支、`main` 与共同祖先：基线落后会拒绝；相关单测用独立 worktree 验证陈旧分支确实被拦截。

## 6. 本地富媒体交付包

`npm run deliver` 在 `deliverables/CASE-20261230-001-睡眠抱枕传播/` 生成 staging 示例包。目录至少包含：

- `report.html`、`report.md`、`report.pdf`：老板阅读入口、可审计文本源、固定版；
- `manifest.json` 与 `index.json`：相对路径、SHA-256、大小、类型、版本、关系与权限；
- `00-任务卡.md`、`01-策划案/`、`02-图文资产/`、`03-视频资产/`、`04-音频资产/`、`05-平台版本/`、`06-审核记录/`、`07-发布与回执/`、`08-复盘/`。

生成顺序是：任务/资产完成 → manifest 与资产哈希 → Markdown → HTML → PDF → ffprobe/ffmpeg 媒体检查 → 敏感与路径扫描 → 本地落盘 → 摘要与证据。先生成低分辨率 poster preview、contact sheet、短预览视频；本示例没有付费 master。报告与媒体生成解耦，单个媒体失败会进入失败清单而不抹去已生成的报告。

`packages/delivery/report.mjs` 拒绝路径穿越、未知脚本、远程脚本/图像/媒体、内嵌文档与危险 URL；HTML 使用相对路径、缩略图与按需原图，不把大型视频/音频 base64 内嵌。

校验器 `verifyDeliveryPackage` 对 manifest 和实际目录双向检查：未登记、被删除、被篡改、临时/残留、绝对路径、秘密模式或外部资源都会失败。媒体版本写入 `variants`，新版本不覆盖旧版本。

离线证据由 headless Edge 打开**复制并迁移后的**文件路径，禁用主机解析及后台网络；保存桌面 1440×1100 与移动 390×844 截图。ffprobe/ffmpeg 证据包含 1280×720 H.264 预览、AAC 立体声音轨、可完整解码以及 4 条字幕均在时长内。证据写入忽略的 `evidence/delivery-evidence.json`。

**DSH 呈现边界：** 本机 DSH Web 提供文件预览，老板可从交付入口打开 `report.html`、PDF 与媒体；HTML 已生成不等于老板已经看过，最终交付消息必须提供入口或附件。

## 7. 复验命令

```powershell
npm run deliver
node --test tests/modular-runtime.test.mjs
npm test
npm run verify
```

截至 2026-12-30：模块化正负例 13/13，全集 65/65，verify 11/11；复验日志见 `evidence/modular-runtime-verify.log` 与 `evidence/modular-runtime-tests.log`。这些数字只说明本 staging 快照的工程门槛；四个业务阻断不变。
