# ArmyWan-OS v5 Phase 0 前审计对账报告

> 审计时间：2027-01-01 13:00–13:30（Asia/Shanghai，UTC+8）；机读时间戳见 `docs/v5/audit.json.generatedAt`（2027-01-01T05:28:57.995Z）与各 evidence JSON 的 `generatedAt`。
> 代码基线：`E:\ArmyWan` HEAD = `fc9fbfd`，父提交 `e6cb164`；审计前后工作区无已跟踪改动，未 stage 任何文件。
> 审计性质：只读审计 + 仅写 `docs/v5/audit-report.md`、`docs/v5/audit.json`、`evidence/v5/audit/**`。未改 DSH profile，未触发真实模型/图像/视频/MCP 调用，未改任何旧技能或预设。
> 证据目录：`evidence/v5/audit/`；复跑命令见 `evidence/v5/audit/commands.md`。本报告不包含任何 API key / token / 密码值，只出现凭据**引用名**。

**一句话结论**：`fc9fbfd` 不是把 35 个旧员工改坏了，而是把整个 `corps-archive/`（59 技能、3 插件、6 份 profile 快照，共 378 文件）连同仓库里的旧档案一起删了；旧 35 预设的**生成源仍只存在于 git 历史 `e6cb164`**，本机 live profile 的 **preset 行 = 0**、`digital-corps` 插件未安装、`ui-settings.enabled=false`，因此"35 个 DC 员工"当前一个都不可派单；`org/knowledge` 在仓库与本机都不存在，定性为**退役、非权威、无副本**。

---

## 1. 审计口径

### 1.1 四条对照链

| 链 | 位置 | 角色 | 权威性 |
| --- | --- | --- | --- |
| 生成源 | `e6cb164:corps-archive/plugins/dsh-digital-corps/`（工作副本 `E:\dsh-workspace\v5-audit\old-digital-corps\corps-archive\plugins\dsh-digital-corps\`） | `presets.js`（35 个预设定义）+ `cordis.patch.yml`（bundle 补丁）+ `scripts/build_presets.cjs` 等 43 文件 | **唯一权威源**（重建以它为源，不手改产物） |
| 仓库快照 | `e6cb164:corps-archive/profile-snapshot/`（6 文件，1,170,353 B） | 旧 DSH profile 的导出快照（`MANIFEST.md` 导出时间 2026-12-31T09:43:14.836Z） | 参考；**已知与源不一致**（少 `dc-01-01` 的一个插件挂载，463 vs 464 实例） |
| 本机 live | `C:\Users\<user>\.dsh\profiles\desktop`（DSH 0.3.0-rc.5） | 当前真正加载的 profile | Phase 0 改动的现实起点 |
| 本机备份 | `…\profiles\desktop\backups\layout-20261228\`（5 文件） | 更早的旧预设完整副本（含旧绝对路径 `E:/<旧军团根>/ArmyWan`） | 非权威、旧版；仅作残留证据与隔离对象 |

另：仓库 `archive/` 是 v5 新档案库，当前只有 `README.md` + `catalog.json`（条目 0）；`corps-archive/` 在 HEAD 已不存在。

### 1.2 证据索引（全部为本次生成）

| 证据 | 内容 |
| --- | --- |
| `docs/v5/audit.json` | 机读总账：counts、35 预设草案映射、8 上游对账、13 项偏差、残留技能处置、staleRefs、哈希、凭据**名称**、limits |
| `evidence/v5/audit/inventory-old-repo-e6cb164.json` | `e6cb164` 时 `corps-archive` / archive / git diff 统计 |
| `evidence/v5/audit/old-corps-archive-files-e6cb164.json` | 旧 `corps-archive` 378 个文件逐个 size/sha（git blob） |
| `evidence/v5/audit/inventory-live-profile.json` | live profile：22 bundles、16 deps、patch 行、ui-settings、LLM、Qwen 插件、3 个 MCP、旧军团痕迹 |
| `evidence/v5/audit/old-profile-snapshot-preset-summary.json` | 旧快照 35 行、463 插件实例、每行 id/name/order/plugins/mcp/digital-corps 挂载 |
| `evidence/v5/audit/persona-tools-matrix.json` | 旧 35 预设的人设声称 vs 挂载清单逐行矩阵（35 行） |
| `evidence/v5/audit/source-vs-snapshot-diff.json` | 生成源 vs 快照逐行差异（唯一差异：`dc-01-01`） |
| `evidence/v5/audit/snapshot-vs-live-diff.json` | 旧快照 vs live 的 row/bundle/dep 差异 |
| `evidence/v5/audit/stale-refs.json` | HEAD 中旧名称/旧路径的 `git grep -F` 命中（逐行） |
| `evidence/v5/audit/hashes.json` | 77 个关键文件哈希（源/快照/live/backup/仓库） |
| `evidence/v5/audit/tables.md`、`upstream-table.md`、`deviation-table.md` | 本报告第 3/5/2 节表格的生成片段 |
| `evidence/v5/audit/scripts/*.mjs` | 全部采集/分析/生成脚本（可复跑；未改仓库源码） |

### 1.3 方法与限制

- 盘点用只读脚本：`git ls-tree -r -l`、`git diff --name-status`、`git show`、`git grep -F`、Node `fs` 读文件与 `crypto` 哈希、`Get-ChildItem`、`dsh --version`。未运行任何会写入 profile 的命令。
- **未做一次真实调用**：本次不验证 Qwen 图像/视频/vision 是否真的可调用、不验证 3 个 MCP 是否握手成功、不枚举 live 会话实际工具清单。凡"已启用/已注册"均只是静态配置，按 v5 铁律一律不是"已接入"。
- `dsh --dump-config --profile desktop` 在本机被桌面应用独占管理而拒绝（"profile desktop is managed exclusively by the Electron application"）；live 状态以直接读取 profile 文件 + 已安装 bundle 的 `cordis.patch.yml` 为准。
- `E:/<旧军团根>` 已不存在，`org/knowledge` 的原件**无法列清单+哈希**；本报告不伪造哈希（详见第 4 节）。
- 旧快照哈希以 **git blob 哈希**为准；`E:\dsh-workspace\v5-audit\old-profile-snapshot-e6cb164\` 的检出副本因 Windows 换行转换大小不同，仅供脚本解析，不作为哈希依据。`old-profile-snapshot-preset-summary.json` 中记录的哈希是检出副本的，勿混用。
- 旧备份 `layout-20261228` 是 DSH 自己留的旧文件，**不在当前 load 路径**（DSH 只 load `cordis.patch.yml`、bundle、`local-plugins/`）；是否清理是 Phase 0 的待决项。
- 时间为本机系统时间 2027-01-01；所有数字是上述时点的快照，后续 profile 修改需重跑脚本刷新。
- 工作区状态：`git diff` / `git diff --cached` 均为空（无已跟踪改动、未 stage）；`evidence/` 被 `.gitignore:3` 忽略，`evidence/v5/audit/**` 与 `docs/v5/audit.json` 属未跟踪输出，交付以工作区文件为准（git 不跟踪 evidence）。审计期间并行同事新增了 `apps/portal/v5-errors.mjs`、`v5-legion.mjs`、`v5-model.mjs` 等未跟踪文件，**不是本审计产物**，本审计未触碰。

---

## 2. 文件 / 仓库对账

### 2.1 git 层面：`fc9fbfd` 删除了什么

`git diff --name-status e6cb164 fc9fbfd`：**416 文件变更，130 插入，95,848 删除**；其中 D=383、A=2、M=31。

| 类别 | e6cb164 | HEAD fc9fbfd | 变化 |
| --- | ---: | ---: | ---: |
| 旧军团归档 `corps-archive/` | 378 文件 / 7,010,458 B | 0 | 全删 |
| ├ 旧技能 `corps-archive/skills/` | 59 个技能 / 279 文件 | 0 | 全删（仅 git 历史） |
| ├ 旧插件 `corps-archive/plugins/` | 3 个 / 91 文件（digital-corps 43、qwen-image 40、blender 8） | 0 | 全删 |
| ├ 旧 profile 快照 `profile-snapshot/` | 6 文件 / 1,170,353 B | 0 | 全删 |
| └ README + catalog | 2 文件 | 0 | 全删 |
| `archive/`（v5 新档案） | 不存在（0 文件） | 2 文件：README 1,243 B + catalog 231 B | 新增；catalog 条目 = 0 |
| 其他文档/工具 | docs 4 篇（acceptance-report、happywan-staging-verification、migration-report、rule-map）+ `tools/build-corps-catalog.mjs` | 0 | 全删 |
| 其他修改 | — | 31 个 M 文件（Portal/deliverables、settings 契约、README、迁移文档、测试等） | 见 `inventory-old-repo-e6cb164.json.files.modified` |

- `git log --all` / `git rev-list --all --objects` 查 `org/knowledge`、`org/skills`、`05-台账.md`、`品牌注册表.md`：**0 命中**——org 知识从未进过 git，不是 fc9fbfd 删的。
- HEAD 的 `archive/catalog.json`：`skills 0 / plugins 0 / files 0 / bytes 0`；`archive/` 里没有可安装的军团资产。**不得声称 archive 可以安装旧军团**。
- 备份目录仍有旧预设完整副本：`backups/layout-20261228/{presets.js, cordis.patch.yml, dispatch.js, scripts__build_presets.cjs, worktree.js}`；其 presets.js 有 35 定义、33 个 POSTS、旧根 `E:/<旧军团根>/ArmyWan`、无 `corps-pxf`，是比 `e6cb164` 更老的版本，不能当权威源。

### 2.2 四层关键文件哈希与规模

| 对象 | 大小 (B) | sha256（前 16 位 / 全值见 `hashes.json`） | 关键内容 |
| --- | ---: | --- | --- |
| 源 `plugins/dsh-digital-corps/presets.js`（= git e6cb164） | 1,088,751 | `c79734f61689e9c3307a4c8bd34be207726e0e0581023e0264cacc220d6ba912` | 35 个 `CORPS_PRESETS` 定义；`CORPS_HOME="<CORPS_HOME>"` 占位；`SKILLS_DIR="<CORPS_HOME>/org/skills"` |
| 源 bundle `plugins/dsh-digital-corps/cordis.patch.yml` | 1,066,442 | `3963bdec230d43eb4e98cba12822c44e5ee4d28352ed98f7a6ecd9dd1ca39099` | 一个 `insert` 含 **35 个 preset 行**；文件头 `!!js` 标签 |
| 快照 `cordis.patch.yml`（git blob） | 1,166,408 | `9237de3a0903838d21a129bc5eaf74af22c5db224340e8f0336c65ece47d01de` | 35 行、**463** 插件实例（`dc-01-01` 少 1） |
| 快照 `package.json`（git blob） | 1,684 | `d0a4c01ef44aaf2b230947df976ff8a0d25c9d9c41d7ddf3ad73fc68f85da8bd` | 17 deps / 23 bundles，含 `@local/dsh-digital-corps`（file:`<CORPS_HOME>/corps/plugin`） |
| live `cordis.patch.yml` | 7,504 | `3e7b6da8577db643411ec432ba08ea8ed226d98edb910f166668a986578b79b4` | 12 top-level entries = 11 rows + 1 insert（qwen）；**0 个 preset 行** |
| live `package.json` | 1,556 | `e945a807b03c2edb06d0b511e0ebdb86a0a4567effebba1055cf296608045da9` | 16 deps / 22 bundles；无 digital-corps |
| live `cordis.yml` / `pnpm-workspace.yaml` | 223 / 138 | `c300dcf2…` / `70d639cf…`，**与旧快照 git blob 哈希完全相同** | 无变化 |
| live 备份 `backups/layout-20261228/presets.js` | 976,820 | `5763cbc1a4b4b430f7194e12cf9fcc60d1791381d175a78ccb35cc5326f525a6` | 35 定义、33 POSTS、旧绝对路径、无 `corps-pxf`（旧版） |
| 备份 `cordis.patch.yml` | 954,571 | `137203cd8b9b877e4b0807048c74846ddb7e9cc81a413d1b16018f265278646a` | 配套旧产物 |
| `archive/README.md` / `catalog.json` | 1,243 / 231 | `f638eabd…` / `f2eabb95…` | catalog 空 |

> 其他哈希：`git-e6cb164:corps-archive/README.md` `c44bfa71…`，`corps-archive/catalog.json` `075f2119…`；备份 dispatch.js `632f68ae…`、build_presets `cb0e0ef4…`、worktree `f0bbdc1f…`。完整 77 条见 `hashes.json`。

### 2.3 三类差异（v5 §3.2 第 1 条）

| 类别 | 对象 |
| --- | --- |
| **仅本机有**（相对 HEAD） | 整个 live profile（`cordis.patch.yml` 7,504 B、`package.json` 1,556 B、`local-plugins/`、`backups/layout-20261228/` 5 文件等；HEAD 无 profile 快照可对照）；位于 profile 之外的 `.credentials.yaml` 只有引用名入账；`E:\dsh-workspace\v5-audit\` 为本次分析用的旧源/旧快照检出副本，不属于仓库或 profile |
| **仅仓库有**（在 e6cb164、HEAD 已无） | `corps-archive/` 378 文件：59 技能（279 文件）、3 插件（91 文件）、6 快照、README/catalog；另有 docs 4 篇 + `tools/build-corps-catalog.mjs` 已删。**这些只可从 git 历史 `e6cb164` 取回** |
| **同名但内容不一致** | ① `cordis.patch.yml`：源 bundle 1,066,442 B / 快照 1,166,408 B / live 7,504 B / 备份 954,571 B，四者均不同（源=35 行 464 实例；快照=35 行 463；live=0 行；备份=更老版）；② `package.json`：快照 17 deps/23 bundles（`@local/dsh-digital-corps` + 3 个 `file:<CORPS_HOME>/corps/...`）vs live 16 deps/22 bundles（无 digital-corps；qwen 与 blender 改为 `file:local-plugins/...`）；③ `presets.js`：源 1,088,751（含 `corps-pxf`）vs 备份 976,820（旧版，无 `corps-pxf`，旧绝对路径）；④ 快照检出副本因 CRLF 与 git blob 大小不同（仅分析副本，忽略） |
| 同名同内容 | `cordis.yml`、`pnpm-workspace.yaml`（旧快照 git blob 与 live sha256 完全相同） |

**重建口径**：以 `e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js` 为唯一生成源，经 `scripts/build_presets.cjs` 重建；不要直接拿旧快照 `cordis.patch.yml` 覆盖 live，也不要手改产物。若照旧快照结构，干净重建应为：live 现有 11 rows + 2 个 insert 条目（qwen 1 插件 + 35 preset 行）= **13 top-level entries**，而当前是 12（11 rows + 1 insert）。具体行数最终以重建产物为准。

### 2.4 旧快照 vs live 的 13 项偏差（Phase 0 收敛清单）

| # | 偏差事项 | e6cb164 旧快照 | live（现网） | 处置建议 |
| --- | --- | --- | --- | --- |
| D1 | 35 个 `preset-*` 行缺失 | 35 行（insert 190） | **0 行** | 按源 `presets.js` 重建；不要用旧快照 patch 整块覆盖 |
| D2 | `preset-dc-01-01` 内容差异 | 14 插件（缺 `@local/dsh-digital-corps`） | 0 行；源定义是 15 插件（含 `corps-pxf`） | 以源为准；快照 463 实例 vs 源 464 实例 |
| D3 | `@local/dsh-digital-corps` 缺失 | 3 个挂载（ai-steward、dc-12、dc-01-01）；快照只含 2 处 | `local-plugins/`、`node_modules/` 均无该包 | 二选一：重建插件正式安装，或从 3 预设删挂载并清理 32 预设的 138 条 `corps_*` 未挂载声称 |
| D4 | `ui-settings` 关闭 | `enabled:false` | `enabled:false` | **不是本次清理造成**；Phase 0 由创始人确认保留关闭（写明恢复路径）还是恢复启用，不得静默改 |
| D5 | `better-sidebar` 行消失但 bundle 在 | 有 `better-sidebar` row；bundles 含 `dsh-better-sidebar` | 22 bundles 仍含 `dsh-better-sidebar`，但 patch 无该行 | 确认是否靠 bundle 默认值；需旧行为则由 profile 重新生成加回 |
| D6 | Qwen 图像/视频/vision 配置 | 启用，缺 vision 三键 | insert `dsh-qwen-image-generate`；启用；`defaultModel=wan2.7-image-pro`、`defaultVideoModel=happywan`、`defaultVideoResolution=480P`、`defaultVisionModel=qwen3.8-flash`、`visionApiKeyEnv=QWEN_TOKEN_PLAN_CN_API_KEY`、`visionTimeoutMs=120000`、`apiKeyEnv=QWEN_HAPPYWAN_API_KEY` 等 | 以 live 新版配置为准；旧快照过时 |
| D7 | `QWEN_HAPPYWAN_API_KEY` 引用来源未证实 | 旧 profile 同样写 `QWEN_HAPPYWAN_API_KEY` | `.credentials.yaml` 4 个引用名（`ANTHROPIC_API_KEY`、`QWEN_TOKEN_PLAN_API_KEY`、`QWEN_API_KEY`、`QWEN_TOKEN_PLAN_CN_API_KEY`）中无此名；当前进程环境亦未设；可能在别处，本次**未证实** | Phase 0 以真实无害调用验证图像/视频 key 可用性；不打印值；若不可用交创始人决定权益/密钥 |
| D8 | LLM 目录与默认模型 | `qwen-token-plan-cn` 3 模型；默认 `deepseek-v4.1-flash-1214` | 相同（deepseek-v4.1-flash-1214 / glm-5.3 / qwen3.8-flash） | 保留；§5.2 的岗位模型绑定尚未写进预设，需在 `presets.js` 源里改后重建 |
| D9 | windows MCP 配置 | 有旧 `windows-mcp-bridge` 行，config 与 live 不同 | `disabled:false`；覆盖为 `windows-mcp.exe serve --exclude-tools App,PowerShell,FileSystem`（telemetry off 等）；bundle 默认 `uvx` 被 profile 行覆盖 | 保留 live 行，勿用旧快照覆盖；本次未握手测试 |
| D10 | MCP 实况仅静态注册 | 无 digital-corps / codebase-memory / Agent-Reach / OpenFilm MCP | 3 个 serverName：`blender`、`jianying`、`windows`；无 CBM / Agent-Reach / OpenFilm | Phase 0 逐台握手并留调用证据 |
| D11 | 旧备份仍在本机 | — | `backups/layout-20261228/` 5 文件（含完整旧预设、旧根 `E:/<旧军团根>/ArmyWan`） | 确认隔离/清理；不可被 DSH 误加载，不作权威源 |
| D12 | 旧 jianying MCP 与已装 bundle 重名 | dc-16 家族 5 个 preset 自带 `mcp-client`（serverName=jianying，旧 `@capcut/jianying-mcp` 启动路径） | 已启用 `dsh-jianying-mcp` bundle（serverName=jianying，js 计算命令） | 重建时删旧 `mcp-client` 片段，复用已装 bundle，避免 serverName 冲突 |
| D13 | archive 无旧档案 | e6cb164 下 `archive/` 不存在；旧物在 `corps-archive/` | HEAD `archive/` 仅 README+catalog（catalog 0 条）；旧 59 技能/3 插件/6 快照只在 git 历史 | 新档案库当前为空；不得宣称 archive 可安装（若需归档须按规范另行重建） |

---

## 3. 35 预设与残留技能处置

### 3.1 旧 35 预设 → 当前仓库角色/模型/池 草案对账表

> **草案（draft），非权威**。`roles/mapping.md` 在审计时（13:19:41、13:23:52 两次检查）**尚不存在**；下表是审计侧的映射建议，供 mapping 作者与 Phase 0 使用。`roles/roles.yaml` 的契约角色 8 个（steward、researcher、analyst、copywriter、reviewer、producer、auditor、publisher）与 `roles/profiles/` 的 7 份人设档案（steward、engineer、researcher、screenwriter、producer、qa、accountant）**并不一一对应**（见 5.2）；表中"契约角色 / 人设档案"为最接近项，`—` 表示无直接对应。模型建议按 v5 §5.2（管家/DC-12/DC-16-01→`glm-5.3`；设计/视觉类→`qwen3.8-flash`；其余→`deepseek-v4.1-flash-1214`），**尚未写入代码**。全员当前挂载状态 = **未挂载**（live preset 行 0）；"在岗候选"是 §4.4 建议的 9 个首轮候选，不代表已在岗。

| # | preset id | 旧名 | 旧 order | 源/快照插件数 | 契约角色 roles.yaml | 人设档案 roles/profiles | 建议模型 §5.2 | worker 池（建议） | 当前状态（live） |
| ---: | --- | --- | ---: | :---: | --- | --- | --- | --- | --- |
| 1 | `ai-steward` | 管家 | 0 | 13/13 | steward | steward | glm-5.3 | research-worker, text-worker, review-worker, image-worker, video-worker, audio-worker, report-worker | 未挂载；在岗候选 |
| 2 | `digital-worker` | 数字员工 | 7 | 12/12 | — | — | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 3 | `dc-01` | 人力（DC-01） | 20 | 12/12 | — | — | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 4 | `dc-02` | 产品经理（DC-02） | 21 | 12/12 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；在岗候选 |
| 5 | `dc-03` | 财务经理（DC-03） | 22 | 12/12 | auditor | accountant | deepseek-v4.1-flash-1214 | review-worker, report-worker | 未挂载；休眠 |
| 6 | `dc-04` | 市场经理（DC-04） | 23 | 12/12 | researcher | researcher | deepseek-v4.1-flash-1214 | research-worker | 未挂载；在岗候选 |
| 7 | `dc-05` | 销售经理（DC-05） | 24 | 12/12 | copywriter | — | deepseek-v4.1-flash-1214 | text-worker | 未挂载；休眠 |
| 8 | `dc-06` | 电商运营经理（DC-06） | 25 | 12/12 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 9 | `dc-07` | 供应链经理（DC-07） | 26 | 12/12 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 10 | `dc-08` | 售后经理（DC-08） | 27 | 12/12 | copywriter | — | deepseek-v4.1-flash-1214 | text-worker | 未挂载；休眠 |
| 11 | `dc-09` | 硬件研发经理（DC-09） | 28 | 12/12 | — | engineer | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 12 | `dc-10` | 研发经理（DC-10） | 29 | 12/12 | — | engineer | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 13 | `dc-12` | 交付验收（DC-12） | 31 | 12/12 | auditor | qa | glm-5.3 | review-worker, report-worker | 未挂载；在岗候选 |
| 14 | `dc-13` | 设计经理（DC-13） | 32 | 11/11 | producer | producer | qwen3.8-flash | image-worker, video-worker, audio-worker | 未挂载；休眠 |
| 15 | `dc-14` | 图像生成（DC-14） | 33 | 11/11 | producer | producer | qwen3.8-flash | image-worker, video-worker, audio-worker | 未挂载；休眠 |
| 16 | `dc-15` | 版式设计（DC-15） | 34 | 11/11 | producer | producer | qwen3.8-flash | image-worker, video-worker, audio-worker | 未挂载；休眠 |
| 17 | `dc-16` | 视频制作经理（DC-16） | 35 | 16/16 | producer | producer | deepseek-v4.1-flash-1214 | image-worker, video-worker, audio-worker | 未挂载；休眠（§4.4 只点名其下 4 个在岗候选） |
| 18 | `dc-17` | 款式设计（DC-17） | 36 | 11/11 | producer | producer | qwen3.8-flash | image-worker, video-worker, audio-worker | 未挂载；休眠 |
| 19 | `dc-01-01` | 体验评审（DC-01-01） | 40 | **15/14** | auditor | qa | deepseek-v4.1-flash-1214 | review-worker, report-worker | 未挂载；在岗候选；**源 15 插件含 `corps-pxf`，快照 14** |
| 20 | `dc-02-01` | 戒指产品策划（DC-02-01） | 41 | 14/14 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 21 | `dc-02-02` | 手串产品策划（DC-02-02） | 42 | 14/14 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 22 | `dc-04-01` | 竞品调研（DC-04-01） | 43 | 14/14 | researcher | researcher | deepseek-v4.1-flash-1214 | research-worker | 未挂载；休眠 |
| 23 | `dc-04-02` | 页面设计（DC-04-02） | 44 | 14/14 | producer | producer | deepseek-v4.1-flash-1214 | image-worker, video-worker, audio-worker | 未挂载；休眠 |
| 24 | `dc-06-01` | 店铺运营（DC-06-01） | 45 | 14/14 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 25 | `dc-06-02` | 内容排期（DC-06-02） | 46 | 14/14 | copywriter | screenwriter | deepseek-v4.1-flash-1214 | text-worker | 未挂载；休眠 |
| 26 | `dc-06-03` | 大促运营（DC-06-03） | 47 | 14/14 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 27 | `dc-06-04` | 差评归因（DC-06-04） | 48 | 14/14 | analyst | researcher | deepseek-v4.1-flash-1214 | research-worker, text-worker | 未挂载；休眠 |
| 28 | `dc-10-01` | 权限管理（DC-10-01） | 49 | 14/14 | — | engineer | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 29 | `dc-10-02` | 平台执行（DC-10-02） | 50 | 14/14 | — | engineer | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 30 | `dc-10-03` | 页面开发（DC-10-03） | 51 | 14/14 | — | engineer | deepseek-v4.1-flash-1214 | — | 未挂载；休眠 |
| 31 | `dc-11` | 演示设计（DC-11） | 52 | 14/14 | producer | producer | deepseek-v4.1-flash-1214 | image-worker, video-worker, audio-worker | 未挂载；休眠（注意 order 52 排在 dc-10-03 之后、dc-16-01 之前） |
| 32 | `dc-16-01` | 视频编导（DC-16-01） | 53 | 16/16 | copywriter | screenwriter | glm-5.3 | text-worker | 未挂载；在岗候选 |
| 33 | `dc-16-02` | 视觉制作（DC-16-02） | 54 | 16/16 | producer | producer | qwen3.8-flash | image-worker, video-worker, audio-worker | 未挂载；在岗候选 |
| 34 | `dc-16-03` | 声音字幕（DC-16-03） | 55 | 16/16 | producer | producer | deepseek-v4.1-flash-1214 | image-worker, video-worker, audio-worker | 未挂载；在岗候选 |
| 35 | `dc-16-04` | 成片质检（DC-16-04） | 56 | 16/16 | auditor | qa | deepseek-v4.1-flash-1214 | review-worker, report-worker | 未挂载；在岗候选 |

补充：35 个 id 与源 `CORPS_PRESETS` 完全一致；order 非连续（0,7,20–29,31–36,40–56），其中 `dc-11` 的 order 52 排在 `dc-10-03`(51) 与 `dc-16-01`(53) 之间，并不与 `dc-10` 相邻。`dc-16-01`…`dc-16-04` 四个子角色属于 16 插件的视频团队；逐条字段见 `old-profile-snapshot-preset-summary.json` 与 `docs/v5/audit.json.presets`。

### 3.2 旧插件损坏与不可直接复用统计（逐预设矩阵见 `persona-tools-matrix.json`）

| 检查项 | 命中 | 说明 |
| --- | ---: | --- |
| 提及"权益确认前停用"（Qwen 停用令） | 35/35 预设，175 处 | 与 live 已启用 qwen 图像/视频插件直接冲突（§5.1） |
| 自带模型绑定插件 | 0/35 | §5.2 的岗位—模型绑定在旧预设里不存在，需写进源 |
| 引用 `org/knowledge` 路径 | 35/35，466 处 | 指向已不存在的本机旧档案（第 4 节：退役） |
| skillDirs 自定义 `<CORPS_HOME>/org/skills` | 34 预设 | 旧根目录已不存在；live 未挂任何旧 skill 目录 |
| 人设文本点名旧技能路径 | 28 预设，37 处；其中点名具体技能 15 预设：`cm-cloud`×9、`README.md`×1、`happywan-director`×5 | 旧技能全部已从 HEAD 删除 |
| 人设声称调用 `corps_*` 工具 | **35/35 预设，共 160 条**：32 预设的 138 条无任何插件挂载；3 预设的 22 条依赖已缺失的 digital-corps | `@local/dsh-digital-corps` 未安装（live 0 命中）；工具不存在 |
| 挂载 `@local/dsh-digital-corps`（`corps-pxf`） | 3 预设（ai-steward、dc-12、dc-01-01）；快照仅 2 | 源 3 处，快照丢 dc-01-01 的挂载；live 插件包未安装 |
| 自带旧剪映 `mcp-client` | 5 预设（dc-16、dc-16-01…04） | 与 live 已启用的 `dsh-jianying-mcp` bundle 同 serverName=jianying，需去重（D12） |
| 声称的通用工具 | bash 19、pwsh 29、web 34、fsWrite 35、fsSearch 34、skill 34、askUser 16、present 16、compaction 20 | 这些是 DSH base 工具面；**本次未验证 live 会话实际工具清单**，不据此宣称可用 |
| 至少一项人设声称无对应挂载 | **35/35**（3 个有 digital-corps 挂载声明的预设同样因插件未安装而失效） | 全员不可照旧直接派单 |

### 3.3 `corps-archive/skills/` 59 张卡处置（重点 5 张 + 其余 54 张）

处置总则：59 张卡在 HEAD **全部只存在于 git 历史 `e6cb164`**，live 没有旧 `org/skills` 目录，因此"现行有效"不等于"已挂载"；任何卡片都要在 Phase 0 重新挂载才可派单。下表列出有直接证据的 5 张（4 张需修路径 + 1 张配套旧包作废），其余 54 张没有点名现行路径的证据，统一标"已作废仅存档"；逐张文件名清单见 `old-corps-archive-files-e6cb164.json`，不存在"现行有效"的旧卡。

| 旧技能 | 旧库状态 | 本报告处置 | 依据 / 需修内容 |
| --- | --- | --- | --- |
| `ledger-check` | 引用的旧实现路径 `org/check-deliverable.mjs` 与台账路径过期（曾找 `SLIM-03-台账.md`；v5 记为现行 `org/knowledge/05-台账.md`） | **需修路径** | 台账现不在仓库也不在本机（第 4 节）；修路径前不得启用 |
| `happywan-director` | 头部有 2026-12-22 纪律注记："默认 480P 均已失效"，实际档位须创始人书面批准；引用 `org/knowledge/15`、`08` | **需修路径**（并保留纪律） | 档位以创始人书面批准为准，未批不生成；知识引用已死 |
| `editing-and-sound-craft` | 引用 `org/knowledge/08`、`15`、`16` 与 `happywan-director` | **需修路径** | 知识引用已死；依赖的 happywan-director 待修 |
| `cm-cloud` | 指向 `org/skills/cm-cloud-manage/`（注明 176 个文件） | **需修路径** | 旧 `org/skills` 不存在 |
| `cm-cloud-manage` | 完整旧技能包（含 scripts/references） | **已作废仅存档** | 与 `cm-cloud` 配套；无 live 挂载 |
| 其余 54 张（含 `editing-improving-texts` 等） | 无点名旧路径证据；依赖旧 `org/` 者视为随旧体系失效 | **已作废仅存档**（清单见 `old-corps-archive-files-e6cb164.json` / `inventory-old-repo-e6cb164.json`） | 不作为权威；未经 Phase 0 重新挂载前不得执行 |

> 说明：本报告**没有**修改任何 `SKILL.md`、没有向 `skills/` 或 `archive/` 写文件；上表是 Phase 0 的处置建议。旧 `corps-archive/skills/` 共 59 个 skill 目录（279 文件），源与快照无差异；`persona-tools-matrix` 中点名的 `cm-cloud`、`happywan-director`、`README.md` 共 15 预设 / 37 处 `org/skills` 引用全部落在已删除技能上。

---

## 4. `org/knowledge` 定性（v5 §3.2 第 2 条二选一）

**选择：(b) 本机独有——但在本机也同样缺失，故最终定性为「已退役、非权威、仓库无副本、本机无副本」。**

理由与证据：

1. 本机 `E:/<旧军团根>` 已不存在（`Test-Path` = False），`E:/<旧军团根>\ArmyWan\org\knowledge\` 及旧 16 号知识文件均不可读，**无法列清单与哈希**；本报告不编造清单/哈希。
   - 补充核验：对 `E:\ArmyWan`、`E:\dsh-workspace`、`C:\Users\<user>\.dsh` 三个根递归按文件名搜 `05-台账.md`、`品牌注册表.md` 均 0 命中（未做全盘搜索）；`E:\ArmyWan\org` 不存在。
2. 仓库 `E:\ArmyWan\org\knowledge` 不存在；`git log --all` 与 `git rev-list --all --objects` 对 `org/knowledge`、`org/skills`、`05-台账.md`、`品牌注册表.md` 均 0 命中 → **从未纳入版本管理**，不是 fc9fbfd 删的。
3. `corps-archive/README.md`（旧归档）自己写明归档不含 `org/` 知识库/prompts；`archive/catalog.json` 条目 0；旧快照只含 profile 文件，不含 org。
4. 因此不能选 (a)（无原件可纳入、无哈希可登记），也不能写 (b) 的"本机权威源"；明确写死为：**`org/knowledge` 已退役；不是权威源；仓库无副本；本机无副本；任何岗位/流程/派单不得引用或依赖它，除非创始人另行提供原件并重新登记。**

**影响**：旧 35 预设 466 处 `org/knowledge` 引用、4 张需修旧技能卡（另 1 张配套旧包作废）的路径引用全部成为死引用；`ledger-check` 所依赖的 `05-台账.md` 无法验收；Portal deliverables 页在未设 `ARMYWAN_CORPS_ORG_ROOT` 时默认空索引（不读旧军团），设置了不存在的路径也会告警。

### 4.1 仓库残留旧引用（`stale-refs.json`，`git grep -F HEAD`）

| 检索词 | HEAD 命中行 | 位置与定性 |
| --- | ---: | --- |
| `ledger-check` / `happywan-director` / `editing-and-sound-craft` / `dc-16-01` / `corps_` / `org/skills` | 0 / 0 / 0 / 0 / 0 / 0 | 仓库现行代码、文档、测试中**没有任何命中** |
| `org/knowledge` | 3 | `README.md:101`、`docs/operator/portal-guide.md:35`、`:77` —— 均为 deliverables 页的 env-gated 说明；功能默认不读旧目录，仅当显式设置 `ARMYWAN_CORPS_ORG_ROOT` 时才读；属**文档/可选配置残留，非现行依赖** |
| `ARMYWAN_CORPS_ORG_ROOT` | 5 | `README.md:101`、`docs/operator/portal-guide.md:77`、`CHANGELOG.md:7`、`apps/portal/deliverables.mjs:119,155` —— 仍支持该 env（指向含 `org/knowledge/05-台账.md` 的外目录）；未配置时给空索引；**属可选能力**，Phase 0 应写清"旧档案已退役，此入口不再指向旧军团" |
| `cm-cloud` | 9 | 全部在 `evidence/v3/RQ-301/graph-benchmark.json:83–123` —— 历史证据里引用已删路径 `corps-archive/skills/cm-cloud-manage/...`；**已失效历史记录，不参与运行** |
| `preset-` | 13 | `portal/dsh.css:140–158`、`portal/dsh.js:581–584`（UI 读取 DSH 预设，当前自然显示 0 个）、`tests/dsh-settings-portal.test.mjs:556–580`（合成测试夹具）——**非真实预设定义**，无需删 |
| `数字军团` | 1 | `index.html:405` 营销文案 —— 非运行依赖 |

结论：仓库现网代码**没有**对旧军团档案/技能/预设的活依赖；只剩 3 处 env-gated 文档说明与历史证据中的死路径，加上营销文案。

---

## 5. 人设与工具面对账

### 5.1 v5 §2 的 8 个上游：仓库实况 vs DSH 现状

（仓库列来自 `docs/v3/rq-303.md`、`docs/v3/rq-310.md`、`docs/v3/skill-screening.json`、`skills/`、`roles/`、`tools/` 实查；DSH 列来自 live 35/35 旧预设关键词统计与 live 挂载清单）

| # | 上游 | 仓库实况（HEAD） | 旧 35 预设 / live DSH | 三件齐全裁决 | Phase 0 验收动作 |
| ---: | --- | --- | --- | --- | --- |
| 1 | OpenMontage | 只有七阶段导演机制（`docs/v3/rq-303.md`、`skills/pipelines/director/`），无完整流水线库 | 旧 35 预设提及 0；无挂载 | **方法借了，能力未挂载** | DC-16-01 人设与挂载点名 director 流水线；留真实入口+一次调用证据 |
| 2 | video-shotcraft | 完整复制 124 张镜头卡 + demos/gallery/guides（`skills/pipelines/shot-library/`） | 旧预设提及 0；DC-16 人设未点名库路径 | **仓库有货、DSH 没上架** | 挂到 DC-16-01/02，并实际选卡一次 |
| 3 | awesome-cn-creator-skills 等 | 已选 5 个在 `skills/creator-selected/`：bri-chinese-typeset、bri-cover-generate、bri-video-srt、hook-3s-script、viral-remake；47+ 拒绝记录在 `docs/v3/skill-screening.json` | 旧预设提及 0；人设声称的定价/文案类技能未挂载 | **选了 5 个，没装到员工身上** | 按岗挂载（封面→DC-14/15、字幕→DC-16-03、hook→编剧岗、viral-remake→DC-06-02、排版→图文岗）；人设声明与挂载一致 |
| 4 | Agent-Reach | 仅合成演练 `tools/research-drill.mjs`，明示不真正联网；无真实取证实现 | 旧预设无；live 仅 windows MCP（排除 App/PowerShell/FileSystem），无取证 MCP | **两边都未真接入** | 不得宣称联网取证；先真接一个情报渠道并留调用证据 |
| 5 | codebase-memory-mcp | 壳+文本回退 `tools/codebase-memory.mjs`、`packages/codebase-memory`；二进制不在仓库、索引不入 git | live 无该 MCP 注册 | **仓库有壳、DSH 没装** | 真装 MCP 并完成一次真实索引/查询 |
| 6 | OpenFilm | 润色演练 + 版本锁 `openfilm@0.6.4`；剪映导出构造器存在但标 UNVERIFIED | 旧预设提及 0；未安装/未联网 | **未接入** | 不阻塞首单；真实 `npx openfilm@0.6.4 mcp` + 剪映真实打开后再取证 |
| 7 | agency-agents | 7 份蒸馏档案 `roles/profiles/`；roles.yaml 8 契约角色；policies/worker-pools.yaml 9 池 | 旧 35 DC 预设是另一套人设，未对齐；live 0 挂载 | **两套组织并行** | 用 `roles/mapping.md` 一行一岗收敛；DSH 只认挂载清单，不认自述 |
| 8 | design.md | `DESIGN.md` + portal/tokens 等令牌已被 Portal 采用 | 旧预设提及 0 | **仓库已用、DSH 无感** | Portal 继续按 DESIGN.md；无需为 DSH 预设造设计岗 |

### 5.2 v5 §3.4：人设声称 vs 实际挂载（逐预设汇总）

逐预设 35 行的完整矩阵在 `persona-tools-matrix.json`；下表是汇总。**"派单只认挂载清单"：当前 live 可核实的挂载 = 22 bundles、3 个 MCP serverName（仅静态注册）、插件启用配置若干；preset 行 0。所有 7 份仓库人设档案都没有对应的已挂载 DSH 预设。**

| 仓库人设档案（7） | roles.yaml 契约角色（8） | 对应的旧 DC 预设（草案） | 该岗位需要的真实工具面 | live 现实 | 结论 |
| --- | --- | --- | --- | --- | --- |
| `steward` 大管家 | steward | ai-steward | 工单/派工/Portal 读写、对话；管家预设 | 0 preset；无 ticket/工单 MCP 注册；Portal 只是仓库应用，不是 DSH 工具 | **未挂载**；§4/§7 需新建管家预设与工单通道 |
| `engineer` 工程师 | **—（8 角色中无 engineer）** | dc-09、dc-10、dc-10-01…03 | 代码读写、shell、CBM | 0 preset；CBM 无 MCP；base fs/shell 本次未验证 | **未挂载**；契约角色缺口 |
| `researcher` 研究员 | researcher | dc-04、dc-04-01、dc-02 等 | 真联网研究/取证（Agent-Reach） | 0 preset；无 Agent-Reach；仅 windows MCP（静态，且排除 App/PowerShell/FileSystem） | **未挂载**，且无真实取证工具 |
| `screenwriter` 编剧 | copywriter（最接近） | dc-05、dc-06-02、dc-16-01 | 文案/hook/viral-remake 技能 | 0 preset；`skills/creator-selected/` 5 个未挂载；无旧 skills 目录 | **未挂载** |
| `producer` 制片 | producer | dc-13、dc-14、dc-15、dc-17、dc-16-02/03 | Qwen 图像/视频/vision、剪映、Blender、ffmpeg | 0 preset；qwen 插件启用（`QWEN_HAPPYWAN_API_KEY` 未证实）；`dsh-jianying-mcp`、`dsh-blender-mcp` 启用（静态）；**未握手/未真调** | **未挂载**；只有静态能力配置 |
| `qa` 质检 | auditor（最接近） | dc-12、dc-01-01、dc-16-04 | 验收依据/台账、deliverables | 0 preset；`org/knowledge` 退役；ledger-check 待修且未挂载 | **未挂载**；无权威验收依据 |
| `accountant` 会计 | **—（8 角色中无 accountant）** | dc-03（财务经理） | 台账/财务 | 0 preset；org 退役；无财务工具/技能挂载 | **未挂载**；契约角色缺口 |

契约角色中 **`analyst`、`copywriter`、`auditor`、`publisher` 没有专属 HR 档案**；其中 `publisher` 既无档案也无对应旧预设/已挂载工具。`engineer`、`accountant` 有档案但无同名契约角色。→ Phase 0 的 `roles/mapping.md` 必须明确处理这些缺口（建议不要用 `—` 行当已覆盖）。

**整体判断**：35/35 旧预设至少有一项人设声称缺挂载；35/35 都声称使用 `corps_*` 工具（共 160 条，现无该插件：32 预设的 138 条连挂载都没有，3 预设的 22 条依赖缺失的 digital-corps）、35/35 的 org 知识引用、15 预设点名的技能全部无有效挂载。若现在直接启用旧预设，等于让员工按不存在的工具与知识自述开工——违反 v5 的"派单只认挂载清单"。

---

## 6. DSH 运行时现状（本机实测）

- **版本**：`dsh --version` → `0.3.0-rc.5`；profile `desktop` 位于 `C:\Users\<user>\.dsh\profiles\desktop`。
- **live `cordis.patch.yml`**：7,504 B / 7,404 chars / **12 top-level entries = 11 rows + 1 insert**（insert 中仅 `dsh-qwen-image-generate` 1 个插件）。无 `preset-*` 行、无 `@local/dsh-digital-corps`。11 rows（按出现顺序）：
  1. `ui-settings-account` (`@deepseek-ai/dsh-client-ui-settings-account`)
  2. `ui-chat`
  3. `ui-settings` — `config.enabled:false`
  4. `llm-pi-ai` — provider `qwen-token-plan-cn`，3 模型（见下）
  5. `agent-default-model` — `deepseek-v4.1-flash-1214`
  6. `ui-cua` — blockSystemInput:false
  7. `windows-mcp-bridge` — disabled:false（profile 行覆盖 bundle 默认）／实际 profile config：`windows-mcp.exe serve --exclude-tools App,PowerShell,FileSystem`，telemetry false
  8. `dot-attribution` — disabled:true（dsh-market package-switch）
  9. `deep-view` — disabled:true
  10. `dot` — disabled:true
  11. `plugin-market` — index `https://skillpie.cn/api/plugins/index.json`
  另：`better-sidebar` 行不在 live patch（但 bundle 仍启用，见 D5）；旧快照此位置有 `better-sidebar` 行。
- **22 个启用 bundle**（顺序即 package.json `dsh.profile.bundles`）：`@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`@deepseek-ai/dsh-desktop-host`、`@dsh-gis/dsh-qwen-image-generate`、`dshmarket`、`dsh-context`、`dsh-better-sidebar`、`billion-context`、`dsh-skill-browser`、`@crosery/dsh-viewer`、`@orderg-x/dsh-pages`、`dsh-agent-skill`、`dsh-windows-mcp`、`dsh-jianying-mcp`、`@deepseek-ai/dsh-wecom`、`@deepseek-ai/dsh-client-ui-sidechat`、`@deepseek-ai/dsh-client-ui-connectors`、`@deepseek-ai/dsh-experimental-auto-review`、`@deepseek-ai/dsh-experimental-forge-bundle`、`@deepseek-ai/dsh-experimental-plugin-market-bundle`、`dsh-blender-mcp`、`dsh-vibeboard`。
  - `dsh-jianying-mcp`（0.1.5）、`dsh-blender-mcp`、`dsh-windows-mcp`（0.2.25）**已是已装 bundle**；`dsh-jianying-mcp` / `dsh-blender-mcp` 在 live package.json 中是 `file:local-plugins/...`，旧快照是 `file:<CORPS_HOME>/corps/plugins/...`（清理时已改指本地）。
  - 16 个 `dependencies`，无 `@local/dsh-digital-corps`；`local-plugins/` 与 `node_modules/` 中 `digital-corps` 命中 0（`oldDigitalCorps.activeConfigMentions` 各项 0，`nodeModulesHasDigitalCorps:false`）。
- **LLM provider**：`qwen-token-plan-cn` → `https://dashscope.aliyuncs.com/compatible-mode/v1`，`apiKeyEnv=QWEN_TOKEN_PLAN_CN_API_KEY`；模型 `deepseek-v4.1-flash-1214`（1,000,000 context / 384,000 maxTokens / text）、`glm-5.3`（1,000,000 / 131,072 / text）、`qwen3.8-flash`（1,000,000 / 131,072 / text+image）；默认 `deepseek-v4.1-flash-1214`。
- **Qwen 图像/视频/vision 插件**（insert）：`@dsh-gis/dsh-qwen-image-generate`，**启用**；`apiKeyEnv=QWEN_HAPPYWAN_API_KEY`（凭据引用名，未证实有对应存储）；`baseUrl=https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`；`defaultModel=wan2.7-image-pro`、`defaultSize=1024*1024`；vision：`defaultVisionModel=qwen3.8-flash`、`visionApiKeyEnv=QWEN_TOKEN_PLAN_CN_API_KEY`、`visionTimeoutMs=120000`；video：`videoBaseUrl=.../video-synthesis`、`defaultVideoModel=happywan`、`defaultVideoResolution=480P`、`defaultVideoRatio=16:9`、`defaultVideoDuration=5`、`videoTimeoutMs=180000`、`videoPollIntervalMs=5000`、`videoWaitMs=90000`；`timeoutMs=110000`。
- **`ui-settings.enabled=false`**：live 与旧快照**都是 false**，不是 fc9fbfd 造成；§5.4 待创始人定性。`ui-settings-account` 里 `developerTools:false`、`version:1`、`step:done`。
- **MCP 注册（静态）**：3 个不同 serverName，均来自已启用 bundle（effectiveDisabled:false）：
  - `blender` ← `dsh-blender-mcp`（stdio，`blender-mcp`）；
  - `jianying` ← `dsh-jianying-mcp`（stdio，命令为 js 计算）；
  - `windows` ← `windows-mcp-bridge`（profile 行覆盖，disabled:false；exe 路径 + `serve --exclude-tools App,PowerShell,FileSystem`；telemetry off；`WINDOWS_MCP_SCREENSHOT_SCALE=0.75`、`WINDOWS_MCP_DISABLE_FLASH=1`）。
  - 无 `digital-corps`、无 `codebase-memory`、无 Agent-Reach、无 OpenFilm MCP；**未测试任何一台是否握手成功/工具可调用**。
- **旧军团痕迹**：live `cordis.patch.yml` + `package.json` 的 `digital-corps` 命中 0；`preset-dc` / `preset-ai-steward` / `CORPS_HOME` 命中 0；`node_modules/` 无该包。唯一残留是 `backups/layout-20261228/` 的 5 个旧文件（完整 35 预设旧副本，见 D11）。
- **凭据静态盘点（仅名称）**：`C:\Users\<user>\.dsh\.credentials.yaml` 的引用名集合为 `ANTHROPIC_API_KEY`、`QWEN_TOKEN_PLAN_API_KEY`、`QWEN_API_KEY`、`QWEN_TOKEN_PLAN_CN_API_KEY`（4 个）；无 `QWEN_HAPPYWAN_API_KEY` 引用；当前进程环境中上述 5 个变量及 `QWEN_HAPPYWAN_API_KEY` 也均未设置。未读取/未输出任何密钥值。**可能的其他密钥来源（加密存储、其他 .env 等）本次未排查**，只报告静态证据，下结论前应由 Phase 0 用真实调用验证。

---

## 7. 待 Phase 0 收敛项（按优先级）

| # | 待决 / 待办 | 必须满足的验收 |
| --- | --- | --- |
| P0-1 | §5.4 `ui-settings.enabled:false` 定性 | 创始人明确保留关闭（文档写明 Portal/指南的恢复路径）或恢复启用；不静默改；记录变更前后哈希 |
| P0-2 | §5.1 Qwen 停用令 vs 插件已启用（35/35 旧预设写停用） | 二选一并写死；用真实无害调用验证图像/视频/vision；核实 `QWEN_HAPPYWAN_API_KEY` 来源；不打印密钥 |
| P0-3 | 重建 35 preset 行 | 以 `e6cb164:…/presets.js` 为源、经 `build_presets.cjs` 重建；验证 35 行、464 插件实例、`dc-01-01` 为 15 插件；不要用旧快照 patch 直接覆盖；记录构建前后哈希 |
| P0-4 | `@local/dsh-digital-corps`：装回 or 清声明 | 从源重建并正式安装（保留 3 挂载），或从 3 预设移除挂载并删 32 预设 138 条 `corps_*` 声称；两条路都必须同步 `presets.js` 源后重建 |
| P0-5 | 去重旧 jianying MCP | 5 个 dc-16 系预设删除旧 `mcp-client` 片段，复用已装 `dsh-jianying-mcp`，确保 serverName 不冲突 |
| P0-6 | `better-sidebar` / windows MCP / Qwen 旧新配置取舍 | `better-sidebar` 确认 bundle 默认是否满足；windows 行保留 live 覆盖；Qwen 以 live 新三键为准；差异逐条记入变更单 |
| P0-7 | §5.2 岗位—模型绑定 | 9 个在岗候选的模型绑定写入 `presets.js` 源（ai-steward/dc-12/dc-16-01→glm-5.3；dc-16-02 等设计类→qwen3.8-flash；其余→deepseek-v4.1-flash-1214），重建后逐行核验；不得只在文档里写 |
| P0-8 | §3.2(b) org 退役落文 | 在 README/迁移文档/Portal 指南写明"`org/knowledge` 已退役，仓库无副本、本机无副本，不得作为验收依据"；deliverables env 入口不得指向旧军团；旧 `org/knowledge` 引用与 466 处预设引用清理/重定位 |
| P0-9 | 残留技能处置 | 5 张重点卡按 3.3 修或废（`ledger-check` 台账路径、`happywan-director` 纪律、`editing-and-sound-craft`、`cm-cloud` 需修；`cm-cloud-manage` 作废仅存档）；修复前不得启用；59 张卡当前均无 live 挂载，不得宣称可用 |
| P0-10 | `roles/mapping.md` 映射定稿（非本审计所有） | 一行一岗终结三套话：35 预设 × 8 契约角色 × 7 人设档案 × 9 worker 池；处理 `analyst/copywriter/auditor/publisher` 无 HR 档案、`engineer/accountant` 无契约角色、`dc-16` 经理是否在岗；本报告草案供引用 |
| P0-11 | ③ 三件齐全证据：每项能力"仓库登记 + DSH 预设真挂载 + 一次真实调用" | 8 上游表逐项按 Phase 0 验收动作补调用证据；3 个 MCP 握手/真实工具调用；无证据前一律写"未接入" |
| P0-12 | 旧备份隔离 | `backups/layout-20261228/` 含旧完整预设与旧根路径；确认移到隔离处或清理（需创始人同意），确保不被 DSH 加载、不被当权威源 |
| P0-13 | archive 空库处理 | 不宣称 archive 可安装；若需把旧物重新归档，按 archive 规则重建 catalog/哈希，并明确旧技能处置状态 |

---

## 8. 对账结论数值

| 指标 | 旧（e6cb164 / 快照） | 现在（HEAD / live） | 差 / 结论 |
| --- | ---: | ---: | --- |
| `corps-archive/` 文件 / 字节 | 378 / 7,010,458 | 0 / 0 | −378 文件；仅 git 历史 |
| 旧技能数 / 文件 | 59 / 279 | 0 | −59（59 均为 HEAD 之外） |
| 旧插件数 / 文件 | 3 / 91 | 0 | −3；digital-corps 43、qwen 40、blender 8 |
| 旧 profile 快照（仓库） | 6 文件 / 1,170,353 B | 0 | 归档中已删；live 仍有自己的 profile |
| `archive/` catalog 条目 | 0（当时无 archive） | 0（2 个说明文件） | 新档案库为空 |
| 旧预设**定义**数（`presets.js`） | 35 | 35（仅 git 历史，不在 HEAD） | 定义在源里仍为 35 |
| 预设**实例**数 | 源 464 / 快照 463 | 0 | 源与快照差 1（dc-01-01）；live 全缺 |
| live `preset-*` 行 | 快照 35 | **0** | −35；一个员工都未挂载 |
| `@local/dsh-digital-corps` 挂载 | 源 3 / 快照 2 | 0（插件未装） | 不可用 |
| 自称调用 `corps_*` 工具的预设 | 32（138 条） | 0 个该工具可挂 | 全部悬空 |
| 引用 `org/knowledge` 的预设 / 次数 | 35 / 466 | 0 个知识文件（退役） | 全部悬空 |
| 点名旧技能 `org/skills` 的预设 | 15（37 处含目录引用 28） | 0 个旧 skill 挂载 | 全部悬空 |
| profile `cordis.patch.yml` | 快照 35 行（+2 insert）；源 bundle 35 行 | 11 rows + 1 insert = 12 entries | 少 35 preset 行；1 insert 差 |
| 启用 bundle / deps | 23 / 17 | 22 / 16 | −1 bundle、−1 dep（均 digital-corps；另 qwen/blender 依赖路径改为 local-plugins） |
| 旧军团备份文件（live backups） | — | 5 文件 / 2,106,238 B（未加载） | 需隔离（D11） |
| MCP 注册（静态） | 快照有 windows 等配置 | 3：blender / jianying / windows | 无 digital-corps、无 CBM、无 Agent-Reach、无 OpenFilm |
| `ui-settings.enabled` | false（快照） | false（live） | 非本次删除造成；待 §5.4 |
| 仓库 8 上游三件齐全项 | 0 项宣称齐全 | 0/8 齐全；8 项均为未接入/部分 | 见 5.1 |
| 契约角色 / HR 档案 / worker 池 | 8 / 7 / 9 | 8 / 7 / 9 | 三套口径未映射（mapping.md 缺） |
| `roles/mapping.md` | — | **不存在**（13:23:52 复核） | 待补，非本审计所有 |
| 残留旧名检索（`ledger-check`、`happywan-director`、`editing-and-sound-craft`、`dc-16-01`） | — | 0 行 | 仓库现网无活依赖 |
| `org/knowledge` 现行有效副本 | 0 仓库 / 0 本机（Test-Path False） | 0 | **退役，非权威，无副本** |

**最终判定**：v5 所说的"35 个 DC 预设"今天在 DSH 里**不存在可派单员工**（35 定义在 git 历史，live 0 行）；仓库 `archive/` 为空、`corps-archive/` 已删、`org/knowledge` 退役。Phase 0 的起点不是"修若干旧预设"，而是 **以 `e6cb164` 的 `presets.js` 为源重建 35 预设、装回或清理旧插件/工具声称、并完成 ui-settings/Qwen/模型绑定/org 退役 四项定性**；在此之前任何"旧军团可派单"的说法都不成立（三件齐全 0/35）。
