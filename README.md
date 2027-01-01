# ArmyWan OS

**ArmyWan 是数字公司操作系统。** 它把老板的业务目标转成可执行的策划、组织、内容生产、交付、取证与恢复流程；**DeepSeek Harness（DSH）是运行底座**，负责模型路由、工具执行、设置与安全存储、profile 和受控桌面环境。ArmyWan 不把“配置写了”当作“能力已经验证”。

> **最新放行结论：`BLOCKED_NO_GO`。**
> 本仓公开的是可复验的 staging 审计快照，不是已经上线或获准承接真实业务的操作系统。公开可见不等于生产授权。

> **想现在就开始做生意？可以先用“你本人手工发布”的模式。** 不需要先配账号、YAML 或 API Key，没有平台账号资料也能产出策划、文案、脚本和本地交付包；最后登录与点发布由你本人完成。直接看 **[老板开工指南](docs/operator/start-here.md)**，或用 `node tools/steward.mjs "你的业务需求"` 生成本地工作单。手工模式不会把系统自动发布/生产派发从 BLOCKED 改为放行。

> **想先看看军团的家底和怎么开工？** 在仓库根目录运行 **`npm start`**（Windows PowerShell 若禁止运行 `npm.ps1`，用 `npm.cmd start`；也可以直接双击 `start-armywan.cmd`）即可打开根目录 [`index.html`](index.html) 的本地控制台：查看实时 DSH 模型/Provider/API Key 引用/MCP/全部 Skill 与插件，在军团档案中区分 DSH 安装包内置/运行时注册、插件附带、本机外部只读、Git 归档和不可移植快照；还可看到 HappyWan 等全部媒体模型目录、当前用户 Agent 预设，Git 归档位于 `archive/`（当前为空，不保留旧军团快照）；**交付物**页在显式配置组织仓库与工作树目录后汇总已验收主仓交付与待验收/返工工作树草稿，可只读预览正文；同时支持快速保存沟通偏好与 Worker 池设置、查看能力与 DSH 升级指引。本地控制台的用法、安全边界和排障见 [控制台指南](docs/operator/portal-guide.md)。

## 当前发布旗标

| 旗标 | 值 |
|---|---|
| `production_dispatch_allowed` | `false` |
| `migration_ready` | `false` |
| `external_publish_allowed` | `false` |
| `paid_action_allowed` | `false` |
| `live_profile_switch_allowed` | `false` |
| `founder_signature_verified` | `false` |

实时取值由 [`integrations/dsh-settings/effective-settings-fingerprint.json`](integrations/dsh-settings/effective-settings-fingerprint.json)、[`integrations/dsh-settings/settings-contract.yaml`](integrations/dsh-settings/settings-contract.yaml) 和最终检查器给出；任何一篇说明文档都不能覆盖它们。

## 三环境

| 环境 | 用途 | 写入边界 | 当前状态 |
|---|---|---|---|
| `staging` | 隔离候选 DSH、受控测试、内部演练与真实验证的第 1 站 | 受控写入 | **当前活动环境，仅隔离 staging** |
| `production` | 唯一可承接真实业务的环境 | 只有创始人签署正式放行后才可启用 | 未启用 |
| `archive` | Git bundle、加密 profile 备份、审计证据与交付归档 | 受控、只增不改 | 已存在 |

任何案例任一时刻只能绑定一个活动环境。当前证据只证明 `staging` 的有限范围；旧军团资产已于 2027-01-01 清理，本仓不再声明 `legacy-production` 环境角色，也不把 live profile 切换到候选 DSH 内核。

## 多模型与 HappyWan

DSH 把模型、能力与执行权限分开管理：

- `primary-planner` 与 `internal-test` 当前都路由到 `qwen-token-plan-cn/deepseek-v4.1-flash-1214`。两者是逻辑角色，**不是两家供应商的冗余**；已验证的是隔离 staging 中真实模型的受控 `read`/`write` 工具循环和一次低风险 `armywan-content-preflight` Skill 演练。
- **HappyWan 是独立视频模型登记**，不担任 `primary-planner` 或 `internal-test`。ArmyWan staging 的默认分辨率为 480P，登记允许未来显式选择 720P 或 1080P。
- 隔离 staging 已用无客户数据的内部无害素材真实调用 HappyWan：文本生成视频与图片加文本生成视频均以 480P、5 秒成功返回。模型 ID、配置来源、输入/输出哈希与结果记录在验证材料中。**费用金额未从账单确认，720P/1080P 生产路径与账号配额未验收，不代表可对外使用。**

详见 [`docs/dsh-real-text-model-verification.md`](docs/dsh-real-text-model-verification.md) 和 [`docs/dsh-adapter.md`](docs/dsh-adapter.md)。

## 内容生产与多平台发布

内容先生成可审核的受控草稿，不直接发到平台：

1. 知识源登记：产品、品牌、受众、科学/事实证据、业务目标、授权素材、平台规则七类输入，记录来源、版本、负责人、有效期、可信度与 SHA-256。
2. 仅老板已确认的内容可成为事实；未确认内容只能是 `hypothesis` / `UNVERIFIED`，不得以事实口吻发布。
3. 方向、脚本、分镜、视频、平台变体分别绑定 `content_baseline_id` / `variant_id`，经过市场、产品/品牌、科学/事实、平台合规四类审核，再进入高影响批准。
4. 发布只走官方 API、经批准的 MCP/连接器，或无法自动化时保留人工接管的受控 DSH 浏览器；不伪造 API、不绕过验证码/风控/平台审核，不使用秘密值入仓。
5. 未知回执先查询，不重复提交；平台无本地事务回滚，撤回、下架与通知流程单列。

当前六平台（微信公众号、YouTube、TikTok、抖音、Instagram、小红书）均只形成约束登记，**真实账号/权限验证 0/6，外部发布 0 次**。已确认知识源为 0，未核实假设不构成营销事实。内容演练只生成内部草稿与待补资料清单；缺少老板事实或平台授权时保持阻断并生成操作卡，不能把任务退回为“请老板配置 YAML/安装插件”。

详见 [`docs/content/content-production-and-review.md`](docs/content/content-production-and-review.md) 与 [`docs/content/platform-capability-matrix.md`](docs/content/platform-capability-matrix.md)。

## 当前已验证与仍然阻断

截至 2027-01-01 的独立 staging 快照（含 v3 的 RQ-301..RQ-312 交付）：

- `npm.cmd test`：**236/236 passed**（含模块化 DAG、恢复、交付、路径安全正负例、手工发布工作单、DSH HTML 设置页、内置 Skill/媒体模型目录与归档安装，以及 v3 的 12 项交付测试）
- `npm run verify`：**PASS 18/18**（分支基线、旧路径残留、声明式登记表、模块化运行时、隐私/秘密卫生，以及 6 项 v3 交付门）
- 全新干净克隆复测：以本快照实际的 `main` 提交和其 GitHub Actions `verify` 结果为准；v3 的干净克隆记录见 `docs/v3/delivery-ledger.json` 的 `verification.clean_clone`；历史 `01cdec5` 的 50/50 记录不替代本次复测
- 最终要求检查器：`configuration_valid=true`、`ready=false`、`verdict=BLOCKED`（放行结论仍为 `BLOCKED_NO_GO`）
- DSH 设置健康门：**4 PASS / 7 BLOCKED**；`effective-settings-fingerprint` 目前为 `NOT_COLLECTED`，不能当成已采集的脱敏指纹
- 真实外部发布、付费动作、生产账号改动：**0**
- 内部商业演练、台账/一次性回执、恢复与隔离候选 DSH 证据可复验；DSH `0.4.0-rc.2` 是预发行候选而非稳定 `0.4.0` 验收，live profile 未迁移

真实阻断项必须保持显式，不能改写成 PASS：

1. `CONTENT_BLOCKED_KNOWLEDGE_MISSING`
2. `PLATFORMS_NOT_VALIDATED_IN_STAGING_6`
3. `PLATFORM_ACCOUNTS_NOT_VALIDATED_6`
4. `PLATFORM_ACCOUNTS_NOT_COLLECTED`

因此，绿色测试只证明工程与受控契约可复验，不是生产放行，也不替代真实业务事实、账号授权与创始人签署。

## 本地复验

要求 Node.js >= 24.5.0（Windows 上使用 Node 内置 `node:sqlite`；实验警告不影响退出码）；Git 工作树干净可避免贡献门误报。

```powershell
npm ci
npm run deliver   # 生成本地 staging 富媒体交付包（Git 忽略）；再做全量测试时用
npm test
npm run verify
node tools/check-final-requirements.mjs
node tools/check-v3-delivery.mjs
```

说明：在前述 staging 快照下，`check-final-requirements.mjs` 应输出 `configuration_valid=true ready=false verdict=BLOCKED` 并以 0 退出，表示控制面自洽且**仍未 ready**；加 `--require-ready` 才会把任何阻断升级为失败。`npm run verify` 只有全部硬门通过才退出 0，缺失或阻断项不得写成 PASS；其中的 `v3-delivery-ledger` 门会运行 `check-v3-delivery.mjs`。内部演练可用 `npm run drill`、`npm run recovery` 单独运行。

## 本地 HTML 控制台（staging）

根目录 `index.html` 是零构建依赖的原生 HTML/CSS/JS 控制台，由 `npm start` 启动的本机服务（`tools/portal.mjs`、`apps/portal/`）提供。页面七块：总览与第一单、快速配置、军团档案、模型与工具、**交付物**、交付与目录、上手与升级。页面不引用外部脚本、字体或图片；默认发布/迁移/外部动作旗标保持不变。

**DSH 设置 / 军团档案是真实的本地配置入口。** 它从当前 DSH home 的 `desktop` profile 读取状态，并只展示脱敏凭据指纹、账号记录名与真实类型、Provider 路由（含默认模型、继承目录的协议提示）、MCP 服务器（含开关）、已安装/归档插件以及全部 Skill/来源；军团档案页直接展示这份实时清单，历史 staging 登记默认折叠审计。可在页面里：保存/删除 API Key 引用（表单提交后写入 DSH 的 `.credentials.yaml`，明文不回显、不进 `GET /api/dsh/state`、不入 Git）；新增/编辑/删除 Provider 路由（`api` 与 `baseURL` 可留空继承 pi-ai 目录，保存保留未展示的扩展字段）并选择默认模型；新增/编辑/删除自定义 MCP 与开关已有 MCP；安装归档 Skill 和路径完整的本地插件。含 `<CORPS_HOME>` 的插件不会被显示为可一键安装，服务端也会拒绝复制。路由、模型、MCP 与插件的配置文件修改前会在 profile 下自动备份；凭据写入是原子替换，不自动备份且不导出。模型/路由/MCP 和插件改动何时被运行中的 DSH 加载由 DSH 自身决定，插件安装结果会提示需要重启；本页不冒充 DSH 官方设置页以外的账号或付费授权入口——**平台 OAuth、账号授权、付款/充值不在这里办，也不会自动改发布、迁移或付费旗标**。

**交付物页是只读的真实交付索引，默认不指向任何外部目录。** 需显式设置 `ARMYWAN_CORPS_ORG_ROOT` 指向含 `org/knowledge/05-台账.md` 与 `org/deliverables/` 的组织仓库，并设置 `ARMYWAN_WORKTREES_ROOT` 指向待验收工作树目录（`<RQ编号>/org/deliverables/`）；未配置时页面给出提示并展示空索引，不读取旧军团路径。每位责任人的状态严格取台账，不根据文件存在与否猜测；同一 RQ 的“已完成/通过”与“复核未通过·待返工”会区分，工作树有草稿但尚未通过时显著标为待验收/返工。每张卡列出交付路径、文件大小、修改时间与来源（主仓 / 工作树），正文（Markdown/TXT/JSON/HTML 等）可经本页只读预览，二进制只列路径；预览内容始终按文本转义，不作为网页执行。没有实际交付目录的历史台账记录单独计数，不计入页面任务数；服务只读，不修改组织仓库、不提交、不推送。

**不把“没扫到”当成“没有”。** 运行时内置 Skill 分布在 DSH 安装包（Windows 桌面的 `resources/app.asar`）与已启用插件中；控制台会只读识别安装包内置文件，并静态识别已启用 `dshmarket` 源码注册的安装卡片 Skill，不执行第三方代码。媒体生成单列全部图像/视频目录（如 `qwen-image-*`、`wan3.0-video*`、`happywan*`），同时明确标注凭据引用缺口、端点不匹配与“未做生成探测”。详情见 [控制台指南](docs/operator/portal-guide.md)。

归档位于 [`archive/`](archive/README.md)，是当前唯一的 Git 归档目录；旧军团档案已随 2027-01-01 清理移除，不再保留旧 Skill/插件快照。`archive/catalog.json` 当前登记 0 个 Skill、0 个插件；之后把内容放入 `archive/skills/<id>` 或 `archive/plugins/<id>` 并登记 catalog 的条目，才可在此页查看与一键安装。Skill 可一键复制到 `~/.dsh/skills/<id>`（已存在且不同不覆盖）；归档插件仅在 DSH profile 未登记、无残留且文件不含 `<CORPS_HOME>` 占位路径时安装，并保留 `package.json` 备份。归档只含脱敏源码/文档，不含账号、Cookie、真实密钥或运行数据；归档来源由登记者负责说明。

除 DSH 配置外，另外三类本地写入是：`config/portal-settings.yaml` 的非敏感沟通偏好、`policies/worker-pools.yaml` 里现有池的并发/超时，以及 Git 忽略的 `work-orders/<编号>/` 手工工作单。所有写 API 强制 loopback `Host`、同源 `Origin`、CSRF 令牌、JSON Content-Type 与 64 KB 上限。凭据表单经过本机 loopback 页面提交到本机服务，而不会写进 ArmyWan 仓库；请不要用端口转发或反向代理暴露控制台。直接双击 `index.html` 会提示先启动本机服务，这是浏览器的本地文件安全限制，不是页面故障。

```powershell
npm.cmd start                     # http://127.0.0.1:4318/；其他 shell 用 npm start
node --test tests/portal.test.mjs tests/dsh-settings-portal.test.mjs # 控制台与 DSH 设置页聚焦测试
```

详细的打开方式、设置边界、DSH 首次使用/升级步骤与排障见 [`docs/operator/portal-guide.md`](docs/operator/portal-guide.md)。

## 模块化运行时与本地富媒体交付（staging）

分支 `feat/modular-runtime-rich-delivery` 新增 `apps/`、`packages/`、声明式登记表、SQLite 迁移与本地交付流水线；旧军团目录、旧仓与旧 profile 已另行清理，模块化运行时只依赖本仓。受控任务图支持并行依赖、局部重试、幂等副作用、暂停恢复、独立 worker 池、超时与熔断；正式交付格式为 `report.html + report.pdf + report.md + 原始媒体 + manifest.json + index.json`，HTML 仅使用已登记的本地相对资源。

```powershell
npm run deliver
node --test tests/modular-runtime.test.mjs
```

详细的模块边界、状态模型、安全门与 DSH 呈现边界见 [`docs/modular-runtime-and-rich-delivery.md`](docs/modular-runtime-and-rich-delivery.md)。该演示只产生内部 preview、待审稿与离线交付证据，不调用付费模型、不发布、不切 live；放行矩阵仍全部为 `false`。

## v3 交付：RQ-301..RQ-312（本地 staging）

本轮 12 个 RQ 已把能力、代码/入口、测试、演练证据和逐项说明落盘。交付级索引是 [`docs/v3/delivery-ledger.json`](docs/v3/delivery-ledger.json)：它逐项列出交付内容、证据路径、测试/演练结果、8 个指标及样本口径、未验证声明和保持 `false` 的发布旗标；`node tools/check-v3-delivery.mjs` 会校验索引结构与所有证据文件是否存在。**所有结论仅限本地 staging 样本，不改变生产派发/迁移/外部发布/付费动作旗标，不构成生产放行。**

| RQ | 本地已交付能力 | 说明文档 |
|---|---|---|
| RQ-301 | 工程图谱提速：代码索引、查询与依赖追踪 | [`docs/v3/rq-301.md`](docs/v3/rq-301.md) |
| RQ-302 | Agent-Reach 只读取证与带出处的事实/引用简报 | [`docs/v3/rq-302.md`](docs/v3/rq-302.md) |
| RQ-303 | 导演流水线七阶段、创始人批准门与检查点 | [`docs/v3/rq-303.md`](docs/v3/rq-303.md) |
| RQ-304 | 双门质检：预合成结构门 + 渲染后成片门 | [`docs/v3/rq-304.md`](docs/v3/rq-304.md) |
| RQ-305 | 镜头卡库与内容选卡（自主/共同创作/按类型三种模式） | [`docs/v3/rq-305.md`](docs/v3/rq-305.md) |
| RQ-306 | 渲染前预算：估价、限额冻结、批准、恢复与偏差台账 | [`docs/v3/rq-306.md`](docs/v3/rq-306.md) |
| RQ-307 | 发布合规预检：BLOCK/WARN/INFO 分级与改写复检 | [`docs/v3/rq-307.md`](docs/v3/rq-307.md) |
| RQ-308 | 创始人精修通道：剪映结构导出、锁定登记、回流重过双门 | [`docs/v3/rq-308.md`](docs/v3/rq-308.md) |
| RQ-309 | `DESIGN.md` 视觉宪法、设计 token 与对比度验证 | [`docs/v3/rq-309.md`](docs/v3/rq-309.md) |
| RQ-310 | 员工档案、角色能力和分模型绑定 | [`docs/v3/rq-310.md`](docs/v3/rq-310.md) |
| RQ-311 | Portal 创作台与 `index.html` 提速（本地 loopback） | [`docs/v3/rq-311.md`](docs/v3/rq-311.md) |
| RQ-312 | 中文创作者技能筛选：同题 staging 试跑，只保留有效者 | [`docs/v3/rq-312.md`](docs/v3/rq-312.md) |

**v3 验证步骤（在本机 Windows / PowerShell，仓库根目录）：**

```powershell
npm ci
npm run deliver                      # 重建 Git 忽略的本地产物，使交付生成门参与全量测试
npm test                             # 236/236；覆盖 24 个测试文件，含全部 v3 用例
npm run verify                       # 18/18；包含 v3-delivery-ledger 等 v3 门
node tools/check-v3-delivery.mjs     # PASS：12 RQs / 4 milestones / 8 metrics
node tools/check-final-requirements.mjs   # exit 0；configuration_valid=true ready=false BLOCKED
node --test tests/design.test.mjs tests/portal-v3.test.mjs tests/creator-skills.test.mjs  # 代表性聚焦复验
```

逐项演练可用 `node tools/director-drill.mjs`、`qa-drill.mjs`、`shot-drill.mjs`、`budget-drill.mjs`、`compliance-drill.mjs`、`refine-drill.mjs`、`research-drill.mjs`、`workforce-drill.mjs`、`portal-drill.mjs`、`creator-skills-drill.mjs` 等脚本重跑；它们只写本机 staging/证据/忽略目录，不会发布或调用付费动作。若只审计交付诚实性，优先看 `npm run verify` 与 `check-v3-delivery.mjs`，不要通过重复跑演练去改变既有证据。

GitHub 上的 [`verify`](.github/workflows/verify.yml) 工作流在 `windows-latest` 上以只读令牌运行测试、验证、最终要求检查器、内部演练并上传脱敏测试证据。默认工作流权限与仓库最小权限是外部 GitHub 设置，不由 YAML 自己声明完成。

## 仓库地图

| 路径 | 内容 |
|---|---|
| [`core/`](core/) | 最小授权内核：单事务 Ledger、Ed25519 一次性批准回执、审计哈希链 |
| [`apps/`](apps/)、[`packages/`](packages/) | 模块化单体：组合根、短生命周期 worker、任务 DAG、策略、审计、内容流水线、交付与恢复 |
| [`index.html`](index.html)、[`portal/`](portal/)、[`apps/portal/`](apps/portal/)、[`config/`](config/) | 本地 HTML 控制台、静态页面、本机服务与唯一可写的偏好来源（仅本机 loopback） |
| [`capabilities/`](capabilities/)、[`policies/`](policies/)、[`roles/`](roles/)、[`schemas/`](schemas/)、[`migrations/`](migrations/) | 能力/角色/模型/策略登记表、JSON Schema、旧路径映射与 SQLite 迁移 |
| [`governance/`](governance/) | 规则、审批矩阵、生命周期、13 类 Schema 与可复现锁 |
| [`integrations/stage-control/`](integrations/stage-control/) | 模型路由、知识/发布门、能力缺口状态机与最终要求评估 |
| [`integrations/dsh-settings/`](integrations/dsh-settings/) | DSH 设置契约、模型与能力登记、设置健康门与脱敏指纹 |
| [`integrations/content-knowledge/`](integrations/content-knowledge/)、[`integrations/content-platforms/`](integrations/content-platforms/) | 七类知识源、六平台约束、账号引用、发布/撤回政策 |
| [`skills/`](skills/)、[`tools/`](tools/)、[`tests/`](tests/) | 受控 Skill、可复验探针/生成器与正负向测试 |
| [`archive/`](archive/README.md) | Git 归档目录：Skill/插件源码快照与脱敏 profile 快照索引（当前为空） |
| [`docs/`](docs/) | 验收、DSH 适配、内容/平台矩阵、迁移与恢复边界 |
| [`deliverables/`](deliverables/) | 审计报告、发布清单与校验和（大体积原始证据与归档不入仓） |
| [`SECURITY.md`](SECURITY.md)、[`CONTRIBUTING.md`](CONTRIBUTING.md)、[`GOVERNANCE.md`](GOVERNANCE.md)、[`OPERATIONS.md`](OPERATIONS.md) | 安全、贡献、治理与运行规则 |

## 安全、合并与审计入口

- **默认拒绝 / 失败关闭**：高影响动作需要绑定主体、动作、范围与时间窗的一次性批准；批准人不能自我执行，回执不可重放。工具配置不是操作系统沙箱，裸模型不能直接派发生产任务。
- **凭据零入仓**：仓库只保留脱敏引用、状态与不可逆摘要；不保存 API key、OAuth token、cookie、会话数据库、原始 profile、真实客户数据。GitHub 仓库启用 Secret Scanning、Push Protection 与 Dependabot；本地验证扫描 Git 候选源码集，两者职责不同、都不能替代秘密轮换。
- **合并门**：`main` 的目标保护是禁止强推/删除、要求通过 `verify` 状态检查后由 PR 合并；`CODEOWNERS` 指向真实维护者 [`@romawxj`](.github/CODEOWNERS)。单一维护者场景下不虚报独立双人评审已完成；涉及创始人签署、资金或对外行为仍需额外原生授权。
- **公开审计快照**：可复核报告见 [最终增量报告 06](deliverables/FINAL-AUD-20261230-06.md)、[报告 05](deliverables/FINAL-AUD-20261230-05.md)、[报告 04](deliverables/FINAL-AUD-20261230-04.md)、[报告 03](deliverables/FINAL-AUD-20261230-03.md)、[报告 02](deliverables/FINAL-AUD-20261230-02.md)、[报告 01](deliverables/FINAL-AUD-20261230-01.md)；机器可读交付见 [发布清单](deliverables/RELEASE-MANIFEST.json) 与 [SHA-256 清单](deliverables/SHA256SUMS.txt)。被 Git 忽略的运行证据保存在受控归档，不把原始日志/凭据/个人路径公开。
- **漏洞报告**：请按 [`SECURITY.md`](SECURITY.md) 私下报告，不要在公开 issue 贴密钥、cookie、客户数据或未修复漏洞细节。

## 边界与许可

本仓是独立审计后建立的 staging 重建；旧军团资产已整体清理，本仓不再保留或回退到旧环境，也不替创始人登录、付款、改生产账号或做最终商业批准。历史交付文件中的“已验证”只适用于其注明的环境、模型、命令与时间；新环境、新模型、新账号必须重新取证。

版权与许可见 [`LICENSE`](LICENSE)。ArmyWan 为专有软件；仓库公开用于审计、复验与经授权的协作，**公开可见不构成开源许可**。
