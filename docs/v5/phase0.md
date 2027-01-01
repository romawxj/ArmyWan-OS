# ArmyWan-OS v5 — Phase 0：35 个预设定稿重建（Preset Source Rebuild）

> 任务：共享任务 `task-8`（负责人：`v5-presets`）｜完成时间：2027-01-01 14:14（Asia/Shanghai）
> 结论：**静态全绿 + live 安装成功 + Config 发现 40 条（5 内置 + 35 ArmyWan）+ 独立 DSH SDK headless 运行时 35/35 预设真实小任务通过**；**DSH 桌面主程序未重启（`dsh_restarted=false`）、MCP 握手、Qwen 图像/视频真调用尚未验证**。headless 实测结果不冒充桌面重启或 GUI 会话验收。
>
> **历史快照说明（2027-01-01 后续修订）**：本页是 Phase 0 时点的交付记录。其后创始人批准的
> [`model-routing-plan.md`](model-routing-plan.md) 已取代旧 §5.2 固定绑定表：当前模型、层级、分段主备、
> 升级与预算门以 `integrations/dsh-settings/model-registry.yaml`（registry v3）为准，并已重新生成
> `integrations/dsh-armywan-v5/{presets.js,cordis.patch.yml,roster.json}` 与 `roles/mapping.md`。
> 本页 §0、§3、§4 中的 3/27/5 旧模型计数、旧绑定表、“`model-registry.yaml` 未改”等是本页写作时点的历史记录，
> **不再代表当前状态**；当前读数与验收见 [`model-routing-report.md`](model-routing-report.md) 与
> [`routing-registry.md`](routing-registry.md)。历史证据仍保留，不用后续状态冒充 Phase 0 当时的实测。

## 0. 状态一览

| 项 | 状态 | 证据 |
|---|---|---|
| 35 个预设从旧源（git `e6cb164`）脚本化重建 | ✅ | `integrations/dsh-armywan-v5/presets.js`（`bd9e960a…`，1,116,710 B） |
| `cordis.patch.yml` 由 `build_presets.cjs` 生成、未手改、可复现 | ✅ | `5c422f50…`，1,196,431 B；`--check` fresh |
| §5.2 模型绑定：35/35 预设各一行 `armywan-model-router` | ✅ 静态 | 3×`glm-5.3` / 5×`qwen3.8-flash` / 27×`deepseek-v4.1-flash-1214` |
| 清理：旧 `E:\` 根、`@local` 依赖、Qwen 停用令、旧技能引用 | ✅ | before 149/206/156/659 → after 0/0/0/0（`presets-rebuild.json`） |
| 技能 7 个真实目录挂到 8 个预设；director 桥接；MCP 复用 | ✅ 静态 | `roster.json.skill_mounts` / `customSkillDirs` |
| `roles/mapping.md` 35 行（角色→档案→模型→池→技能/MCP→在岗） | ✅ | 由 `build_roster.cjs` 生成，`--check` 通过 |
| 测试 `node --test tests/v5-presets.test.mjs` | ✅ 12 pass / 0 fail | `evidence/v5/phase0/node-test.log` |
| live 安装（lead 执行）与 Config 发现 | ✅ | `evidence/v5/phase0/live-mount.json` |
| 35 预设逐个 headless 真实小任务（会话挂载 / 模型路由 / 技能目录） | ✅ 35/35 PASS | `evidence/v5/phase0/runtime-smoke.json` + `records/`（lead 执行） |
| DSH 桌面主程序重启 / GUI 会话 / MCP 握手 / Qwen 真调用 | ⛔ 未验证 | `dsh_restarted=false`；见 §11 |
| `model-registry.yaml` 的 `assigned_roles` 同步 | ⛔ 受阻（上游 schema 锁定） | `evidence/v5/phase0/registry-sync.json` |

## 1. 交付物（均在 `E:\ArmyWan`，写入范围仅限本任务所有）

| 路径 | 说明 |
|---|---|
| `integrations/dsh-armywan-v5/package.json` | 可安装 DSH bundle：`@armywan/dsh-armywan-v5` `5.0.0-phase0.1`，`dsh.bundle.patch: ./cordis.patch.yml`，ESM，exports/files |
| `integrations/dsh-armywan-v5/presets.js` | **35 预设源**（`export const CORPS_PRESETS`），含 `armywan:model-router` 占位行与 per-role `customSkillDirs`；由脚本从 e6cb164 重建 |
| `integrations/dsh-armywan-v5/scripts/rebuild_legacy_presets.cjs` | `git show e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js` → 变换 → `presets.js` |
| `integrations/dsh-armywan-v5/scripts/build_meta.cjs` | 生成 `meta/preset-meta.json`（35 行角色/档案/池/模型/技能/MCP/在岗） |
| `integrations/dsh-armywan-v5/scripts/build_presets.cjs` | `presets.js`+meta → `cordis.patch.yml`、`meta/preset-build-report.json`、`roster.json`、`roles/mapping.md`；`--check` |
| `integrations/dsh-armywan-v5/scripts/build_roster.cjs` | 生成 `roster.json`、`roles/mapping.md`；`--check` |
| `integrations/dsh-armywan-v5/scripts/js-yaml-tag.cjs` | `!!js` 标签（旧 patch 的 `!!js process.platform === 'win32'` 原样保留，DSH loader 支持） |
| `integrations/dsh-armywan-v5/cordis.patch.yml` | **生成物**：35 条 `insert`（每预设 1 条 `@deepseek-ai/dsh-agent-preset` + 1 个 `cordis:group` 包装里的 scoped `armywan-model-router` 行，name 为绝对 `file:///…/model-router.js`） |
| `integrations/dsh-armywan-v5/model-router.js` | 65 行 ESM 插件：`export const name/inject; export function apply(ctx, config)`；`ctx.on('agent/created', …)` → `agent.model.select({provider, model})`；缺配置则 idle，异常只 warn，**不回退** |
| `integrations/dsh-armywan-v5/roster.json` | 35 行机器可读名册（`duty`、`role`、`profile`、`worker_pool`、`model{provider,model}`、`skills`、`skill_names`、`skill_mounts`、`mcp`、`mcp_planned`、`model_runtime_verified:true`（35/35 headless 模型与技能目录实测）、`dispatch_ready:false`（仍待桌面验收与 MCP 等）） |
| `integrations/dsh-armywan-v5/skills/director-pipeline/SKILL.md` | director 管线桥接技能（带合法 `name`/`description` frontmatter），正文指向仓库 7 份真实阶段文档 |
| `integrations/dsh-armywan-v5/meta/*.json` | `preset-meta.json`、`preset-build-report.json`、`roster-build-report.json` |
| `integrations/dsh-armywan-v5/README.md` | bundle 使用/重建说明 |
| `roles/mapping.md` | 35 行完整映射表 + 口径 + 汇总（生成物，勿手改） |
| `docs/v5/phase0.md` | 本文件 |
| `evidence/v5/phase0/*` | `presets-rebuild.json`、`presets-build.json`、`static-verification.json`、`live-mount.json`、`registry-sync.json`、`node-test.log`、`build-checks.log` |
| `tests/v5-presets.test.mjs` | 12 个 `node:test` 用例（见 §10） |

未改（明确不在写入范围）：live DSH profile（由 lead 执行安装）、根 `README.md`/`package.json`、portal、`verify*` 共享脚本、`model-registry.yaml`、其他 agent 的文件。

## 2. 来源与重建（不照抄旧快照）

- 旧权威源：`git show e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js`，35 个 preset，sha256 `3221eccb90ceceea234b8339e5446f4ddd3c86e558a221b155463a76b961c533`。
- 旧快照 `v5-audit/old-profile-snapshot-e6cb164/cordis.patch.yml` 只有 0 条 preset 行（审计 D1），**未**用作源。
- 重建链（全部确定性，无手改生成物）：
  `rebuild_legacy_presets.cjs` → `build_meta.cjs` → `build_presets.cjs` → `build_roster.cjs`；`--check` 断言 byte-fresh。
- 变换前后（`presets-rebuild.json.before/after`）：

| 清理项 | before | after | 做法 |
|---|---:|---:|---|
| 旧根路径 `E:/<旧军团根>\ArmyWan` / `E:\移动云盘\交付物` / `<CORPS_HOME>` | 149 | 0 | → `E:/ArmyWan`、`E:/ArmyWan/deliverables/...`；旧 `org/skills`/`org/knowledge` 标签归档化 |
| Qwen 停用令/待批句 | 156 | 0 | 见 §7 |
| 未挂载的 `corps_*` 工具声明 | 206 | 0 | 改成中文动作名（派工/结单/复核/…），不再声称有工具 |
| 旧技能/知识路径引用 | 659 | 0 | 旧 `org/skills` 等失效路径不再出现在预设配置 |
| `@local/dsh-digital-corps` 行 | 3 | 0 | 从 `ai-steward`(corps-dispatch)、`dc-12`(corps-review)、`dc-01-01`(corps-pxf) 移除 |
| 重复 jianying MCP / skill 行（审计 D12） | 10 | 0 | `dc-16`、`dc-16-01..04` 各删 `mcp-client(serverName=jianying)` + `jianying-mcp-skill`；复用已装 `dsh-jianying-mcp` bundle 的全局行 |

- `presets.js` 新 sha256 `bd9e960a…`；`meta/preset-meta.json` 记录每预设的 `roleFilledFromAuditBlank` 等标记。

## 3. §5.2 模型绑定：为什么是「预设内 scoped 路由行」

需求要把模型按岗位固定（管家/DC-12/DC-16-01 → `glm-5.3`；DC-13/14/15/17/16-02 → `qwen3.8-flash`；其余 27 → `deepseek-v4.1-flash-1214`；provider 均 `qwen-token-plan-cn`）。核查 DSH 源码后：

- DSH 的 `dsh-agent-default-model` 是**进程级**单 `model` 配置，不能按预设表达 35 套绑定；预设 Config schema 里也没有 `model` 字段。
- `AgentModel.select(selection)` 会把 `{provider, model}` 追加为 `model/selection` 事件（与已记录选择相等则 no-op）；`dsh-agent` 在创建 agent 时以 `ctx.serial(…, 'agent/created', {agent, source, signal?})` 通知，且**等待监听器结束后才放行输入**。
- 因此每个预设的插件组内加一行 **scoped** 插件 `armywan-model-router`（`name`/`inject`/`apply` 导出），在 `agent/created` 时调用 `agent.model.select({provider, model})`。这是唯一不依赖进程级默认、也不在首步前改模型的路径。

**为什么 router 行 name 是绝对 file URL**：DSH loader 会把「insert 的插件路径」转成 file URL，但**不会**改写嵌套在预设 `config.plugins` 里的 plugin name；而 `dsh-agent-preset-registry` 用 registry 的 `ctx.baseUrl`（DSH 安装目录，非 profile `node_modules`）解析预设插件 specifier。实测 DSH 安装目录里没有 `@armywan/*` 包，所以不能写包名/子路径；生成器输出 `file:///E:/ArmyWan/integrations/dsh-armywan-v5/model-router.js`（`build_presets.cjs` 按 bundle 位置计算；仓库搬家需重建后再装）。

- 统计：`glm-5.3` 3（ai-steward、dc-12、dc-16-01）；`qwen3.8-flash` 5（dc-13、dc-14、dc-15、dc-17、dc-16-02）；`deepseek-v4.1-flash-1214` 27。
- `roster.json`、`roles/mapping.md`、`preset-build-report.json` 中同一份绑定；35/35 在独立 DSH SDK headless 进程中各跑过一次真实小任务，`model_runtime_verified=true` 由证据生成，`dispatch_ready` 仍为 `false`（桌面重启、MCP 等未过）。
- 测试：`presets.js` 每个预设有且仅有一个 `armywan:model-router` 占位（`{role, provider, model}`），生成物里每个预设恰有一行 router，配置与审计 `suggestedModel` 一致；`model-router.js` 单测覆盖 select/缺配置/异常/无回退。
- **`model-registry.yaml` 未改**：`schemas/v3/workforce-assigned-roles.schema.json` 把 `assigned_roles` 锁死为 7 个旧角色 key，且 model 为 `const`（producer 只能是 `happywan`）；`models[]` 只登记了 2 个模型；`tests/workforce.test.mjs` 断言旧契约。任何 in-scope 修改都会打破既有绿色测试。详见 `evidence/v5/phase0/registry-sync.json`（`status: blocked_by_upstream_schema`）。**建议**：registry owner 在 `models[]` 注册 `glm-5.3`/`qwen3.8-flash`（带 runtime_verified）并为 v5 preset 绑定放宽 schema 或另开文件后，再做同步。

## 4. 35 个预设（id｜名称｜绑定模型｜在岗/休眠）

| # | id | 名称 | 模型（provider `qwen-token-plan-cn`） | 值勤 |
|---:|---|---|---|---|
| 1 | `ai-steward` | 管家 | glm-5.3 | **在岗** |
| 2 | `digital-worker` | 数字员工 | deepseek-v4.1-flash-1214 | 休眠 |
| 3 | `dc-01` | 人力（DC-01） | deepseek-v4.1-flash-1214 | 休眠 |
| 4 | `dc-02` | 产品经理（DC-02） | deepseek-v4.1-flash-1214 | **在岗** |
| 5 | `dc-03` | 财务经理（DC-03） | deepseek-v4.1-flash-1214 | 休眠 |
| 6 | `dc-04` | 市场经理（DC-04） | deepseek-v4.1-flash-1214 | **在岗** |
| 7 | `dc-05` | 销售经理（DC-05） | deepseek-v4.1-flash-1214 | 休眠 |
| 8 | `dc-06` | 电商运营经理（DC-06） | deepseek-v4.1-flash-1214 | 休眠 |
| 9 | `dc-07` | 供应链经理（DC-07） | deepseek-v4.1-flash-1214 | 休眠 |
| 10 | `dc-08` | 售后经理（DC-08） | deepseek-v4.1-flash-1214 | 休眠 |
| 11 | `dc-09` | 硬件研发经理（DC-09） | deepseek-v4.1-flash-1214 | 休眠 |
| 12 | `dc-10` | 研发经理（DC-10） | deepseek-v4.1-flash-1214 | 休眠 |
| 13 | `dc-12` | 交付验收（DC-12） | glm-5.3 | **在岗** |
| 14 | `dc-13` | 设计经理（DC-13） | qwen3.8-flash | 休眠 |
| 15 | `dc-14` | 图像生成（DC-14） | qwen3.8-flash | 休眠 |
| 16 | `dc-15` | 版式设计（DC-15） | qwen3.8-flash | 休眠 |
| 17 | `dc-16` | 视频制作经理（DC-16） | deepseek-v4.1-flash-1214 | **在岗** |
| 18 | `dc-17` | 款式设计（DC-17） | qwen3.8-flash | 休眠 |
| 19 | `dc-01-01` | 体验评审（DC-01-01） | deepseek-v4.1-flash-1214 | **在岗** |
| 20 | `dc-02-01` | 戒指产品策划（DC-02-01） | deepseek-v4.1-flash-1214 | 休眠 |
| 21 | `dc-02-02` | 手串产品策划（DC-02-02） | deepseek-v4.1-flash-1214 | 休眠 |
| 22 | `dc-04-01` | 竞品调研（DC-04-01） | deepseek-v4.1-flash-1214 | 休眠 |
| 23 | `dc-04-02` | 页面设计（DC-04-02） | deepseek-v4.1-flash-1214 | 休眠 |
| 24 | `dc-06-01` | 店铺运营（DC-06-01） | deepseek-v4.1-flash-1214 | 休眠 |
| 25 | `dc-06-02` | 内容排期（DC-06-02） | deepseek-v4.1-flash-1214 | 休眠 |
| 26 | `dc-06-03` | 大促运营（DC-06-03） | deepseek-v4.1-flash-1214 | 休眠 |
| 27 | `dc-06-04` | 差评归因（DC-06-04） | deepseek-v4.1-flash-1214 | 休眠 |
| 28 | `dc-10-01` | 权限管理（DC-10-01） | deepseek-v4.1-flash-1214 | 休眠 |
| 29 | `dc-10-02` | 平台执行（DC-10-02） | deepseek-v4.1-flash-1214 | 休眠 |
| 30 | `dc-10-03` | 页面开发（DC-10-03） | deepseek-v4.1-flash-1214 | 休眠 |
| 31 | `dc-11` | 演示设计（DC-11） | deepseek-v4.1-flash-1214 | 休眠 |
| 32 | `dc-16-01` | 视频编导（DC-16-01） | glm-5.3 | **在岗** |
| 33 | `dc-16-02` | 视觉制作（DC-16-02） | qwen3.8-flash | **在岗** |
| 34 | `dc-16-03` | 声音字幕（DC-16-03） | deepseek-v4.1-flash-1214 | **在岗** |
| 35 | `dc-16-04` | 成片质检（DC-16-04） | deepseek-v4.1-flash-1214 | **在岗** |

在岗 10（§4.4 字面清单 + portal `DEFAULT_ON_DUTY`）：`ai-steward`、`dc-02`、`dc-04`、`dc-12`、`dc-16`、`dc-16-01..04`、`dc-01-01`；其余 25 `sleeping`。审计 `onDutyCandidate` 只标了 9 个（缺 `dc-16`），roster 按 §4.4/portal 默认清单补为 10，测试以 `portal DEFAULT_ON_DUTY` 为准。

## 5. 角色 / 档案 / worker 池 / 在岗映射

- `roles/mapping.md`：35 行完整表，列 = 预设 ID｜名称｜在岗/休眠｜仓库角色（`roles/roles.yaml` 8 角色）｜profile 档案（`roles/profiles/*.md`，7 份）｜绑定模型｜worker 池（= 该角色 `allowed_pools`）｜已挂载技能｜已挂载 MCP｜计划未挂 MCP；附口径、汇总、角色速查。
- 角色分布：steward×1、analyst×15、auditor×4、researcher×2、copywriter×4、producer×9（reviewer/publisher 0）。  
- 审计空缺的补齐决定（已在 `roster.role_fill_decision` / `profile_fill_decision` 记录）：`digital-worker`、`dc-01`（角色+档案皆空）→ `analyst` / `researcher.md`；`dc-05`、`dc-08`（档案空）→ `screenwriter.md`；`dc-09`、`dc-10`、`dc-10-01..03`（合同角色空）→ `analyst` / `engineer.md`。其余沿用审计 `contractRole` / `repoProfile`。
- 档案共用：`auditor` 角色按岗位分用 `roles/profiles/accountant.md`（dc-03）或 `roles/profiles/qa.md`（dc-12、dc-01-01、dc-16-04）；`analyst` 分用 `researcher.md` / `engineer.md`。`roster.rows[].profile_id` 给出实际档案 id（`profile` 是路径）。
- 与 portal 对齐：`roster.json` 满足 `apps/portal/v5-model.mjs` 的 `presetsFromRoster` 契约（35 presets、10 duty；测试覆盖）。`group` / `board` 取 portal fallback 表；`mcp` 是实际挂载（jianying），`mcp_planned` 是计划（openfilm/codebase-memory/agent-reach），不混用。

## 6. 技能挂载与 MCP

| 预设 | 挂载目录（`customSkillDirs` 实际值） | 技能名 |
|---|---|---|
| ai-steward | `E:/ArmyWan/integrations/dsh-armywan-v5/skills/director-pipeline` | director（桥接） |
| dc-14 | `E:/ArmyWan/skills/creator-selected/bri-cover-generate` | bri-cover-generate |
| dc-15 | 同上 + `…/bri-chinese-typeset` | bri-cover-generate, bri-chinese-typeset |
| dc-04-02 | `…/bri-chinese-typeset` | bri-chinese-typeset |
| dc-06-02 | `…/viral-remake` | viral-remake |
| dc-16-01 | `…/hook-3s-script` + `E:/ArmyWan/skills/pipelines/shot-library` + director 桥接 | hook-3s-script, shot-library, director |
| dc-16-02 | `…/bri-cover-generate` + `…/shot-library` | bri-cover-generate, shot-library |
| dc-16-03 | `…/bri-video-srt` | bri-video-srt |

- 机制：每个旧预设原有的 `skill-filesystem` 行保留 id，`customSkillDirs` 由 `build_presets.cjs` 按 meta 写入**绝对路径**；`includeDefaultRoots:false`（避免默认根把未规划的技能带进来）。技能目录数：8 预设、12 次挂载、7 个唯一目录。每个目录都有合法 `SKILL.md`（name+description）；测试逐个检查存在/**可挂载**。
- **director 桥接**：`skills/pipelines/director/*.md`（research/proposal/script/scene_plan/assets/compose/qa 共 7 份）以 `# Stage …` 开头、**无 frontmatter 也无 SKILL.md**，`dsh-skill-filesystem` 的 flat/dir 发现都要求合法 frontmatter 的 SKILL.md，直接指向该目录不会被发现。因此 bundle 增加 `skills/director-pipeline/SKILL.md`（合法 frontmatter，正文列出 7 份真实文档的绝对路径与用途），挂给 `ai-steward` 与 `dc-16-01`。测试断言 7 份文档都存在。仓库原 `skills/pipelines/director/` 未改（非本任务写入范围）。
- 五个 creator-selected 技能按角色挂载（封面图→DC-14/15；版式→DC-15/DC-04-02；爆款翻拍→DC-06-02；钩子脚本→DC-16-01；字幕→DC-16-03）；`skills/armywan-content-preflight` 不在 portal fallback 映射中、且其 `stage_only`/staging 属性未纳入 §5.3 的挂载要求，本 Phase **未挂**（如实记录，不算已挂载技能）。
- **MCP**：`jianying` 由 live 已装的 `dsh-jianying-mcp` bundle 全局提供（`jianying-mcp` = `@deepseek-ai/dsh-mcp-client` serverName `jianying`，`jianying-mcp-skill` = `@deepseek-ai/dsh-skill-filesystem` providerName `jianying-mcp`）；按审计 D12，重建后的 5 个 dc-16 家族预设不再各自重复行，`roster` 标注 `mcp:["jianying"]`、`mcp_source:"bundle:dsh-jianying-mcp …"`。测试断言 bundle 内 0 重复行、已装 bundle patch 里两条全局行存在、`mcp_planned` 不被写成已挂。**本轮未做 MCP 真实握手**。
- 计划未挂（`mcp_planned`，Phase 0 未实现，不承诺可用）：`openfilm`（dc-16-01/02/04）、`codebase-memory`（dc-10、dc-10-01..03）、`agent-reach`（dc-04-01）。

## 7. Qwen 停用令清理：依据与边界

- §5.1 要求：创始人已确认权益 → **删除全部停用令并记录确认依据**。
- 依据：live profile `cordis.patch.yml` 第 55–95 行（`dsh-qwen-image-generate` 配置块）注释记载 **2026-12-26 创始人决定**：「480P 可以用，默认 480P；720P/1080P 按创始人指示；无 360P 档位」，并标注「2026-12-26 已确认」。
- 清理：删除 156 处停用/待批句（`权益确认前停用…`、`Qwen 相关模型在权益确认前停用…`、`未获批不调用视频生成` 等）；`首轮档位须先获批` 行改为默认 480P 口径；`dc-14` 能力说明与 `dc-16` 档位行更新为「默认 480P，高清按创始人指示选 720P/1080P，不传 360P」；5 处「仅 RQ-… 特定批准试点」句改为对默认 480P 的引用。测试对停用令短语做负向扫描。
- **边界（审计 D7 仍 OPEN）**：这只是与已记录决定的文案对齐，**不是**图片/视频接口真实可用的证明。审计发现 `QWEN_HAPPYWAN_API_KEY` 未出现在 `.credentials.yaml` refs 或进程环境；本任务没有发起真实无害的 Qwen 图像/视频调用，也没有密钥值可核。真正宣称图像/视频就绪前必须补真实无害调用（并确认凭证引用名）。live 的 Qwen 插件配置未被本任务修改。

## 8. 审计 D1–D13 处置（截至 Phase 0）

| # | 事项 | 本任务处置 | 状态 |
|---|---|---|---|
| D1 | 35 条 preset 行缺失 | bundle 生成 35 条 `insert`；live Config 发现 40=5+35 | ✅ 关闭（静态+Config） |
| D2 | dc-01-01 内容差异 | 以 e6cb164 源为准重建（源 15 插件含 corps-pxf）；随后因 D3 去掉 @local 行，现 14 插件 + router = 15 行 | ✅ 按源重建；工具能力见 D3 |
| D3 | `@local/dsh-digital-corps` 缺失 | 从 3 预设移除 3 个 @local 行；206 条 `corps_*` 未挂声明改为中文动作描述；**未重建/安装该工具插件** | ⚠️ 预设侧已闭合；派工/复核/PXF 工具能力 Phase 1 缺口 |
| D4 | ui-settings 关闭 | 未改；live 仍 `enabled:false`（由 portal/lead 决定是否恢复并在指南写清） | ⛔ OPEN（非本任务范围） |
| D5 | better-sidebar 行缺失 | 未动（非本任务范围） | ⛔ OPEN（他人） |
| D6 | Qwen 图像/视频插件配置 | 未改 live profile；保留 live 三键 | — 非本任务 |
| D7 | `QWEN_HAPPYWAN_API_KEY` 凭据名 | 未发现凭据名；**未做真实调用**；§7 的清理只基于 founder 决定注释 | ⛔ OPEN（运行时） |
| D8 | 默认模型/§5.2 绑定 | 35 路由行静态完成；`model-registry.yaml` 因 schema 锁定未改；35/35 headless 会话的 `model/selection` 与绑定一致，但桌面主程序未重启 | ⚠️ headless 实测通过；桌面重启与 registry 同步仍 OPEN |
| D9 | windows-mcp-bridge 配置 | 未动 | — 非本任务 |
| D10 | MCP 只有静态注册 | 只做静态；jianying 复用已装 bundle；openfilm/codebase-memory/agent-reach 仍未挂 | ⛔ OPEN（握手） |
| D11 | 旧备份仍在 | 未动/未加载 | ⛔ OPEN（他人） |
| D12 | 旧 MCP 与已装 bundle 冲突 | 已删除 5 预设 × 2 条重复 jianying 行（共 10），复用 `dsh-jianying-mcp`；已装 bundle 检查存在两条全局行 | ✅ 预设侧关闭；握手未测 |
| D13 | archive 无军团档案 | 未宣称 archive 可安装；未动 | — 维持现状 |

## 9. 安装与 live 证据（lead 执行；未重启）

- 安装调用（lead）：`plugin_manager { action:"install_bundle", target:"E:/ArmyWan/integrations/dsh-armywan-v5" }`
  → `application:"applied"`，bundle `@armywan/dsh-armywan-v5` `5.0.0-phase0.1`，`packageResult.exit=0`，`warnings:[]`。
- 安装位置：`C:/Users/<user>/.dsh/profiles/desktop/node_modules/@armywan/dsh-armywan-v5`（mtime 本地 14:09:30）。已装 `cordis.patch.yml`/`presets.js` 与源 byte-identical：sha256 `5c422f50f990e195fa5778fd807ef5a1936798e9d55b2981809010fb31174a1a`（1,196,431 B）/ `bd9e960a11fba01171b3ce7dfd7d6e23c13c94abcdb5fc38f0c9ba2acddbf01b`（1,116,710 B）。
- profile：`package.json` 依赖与 `dsh.profile.bundles` 均含 `@armywan/dsh-armywan-v5`；用户 `cordis.patch.yml` 仍 0 条 preset 行 / 0 个 armywan router 引用（预设只来自 bundle patch，未改用户 patch）；`ui-settings` 仍 `enabled:false`。**未重启 DSH**。
- **Config 发现**（我自己用 host `cordis_inspect` 只读调用复核；provider 名是 `Config`，不是包名）：`{provider:"Config", method:"listConfigs", input:{name:"@deepseek-ai/dsh-agent-preset", limit:100}}` → `total:40`，`entries` 40 条：5 个内置 `preset-standard/chat/ptc/minimal/cordis` + 35 个 `include:preset-<id>`（`patchId=preset-<id>`，name `@deepseek-ai/dsh-agent-preset`，全部 `status:"schema"`），`nextOffset:null`。完整清单见 `evidence/v5/phase0/live-mount.json`。
- **独立 DSH SDK headless 运行时 smoke（lead，2027-01-01 14:43–14:48 Asia/Shanghai）**：用本机 live profile 中已安装的同一个 `@armywan/dsh-armywan-v5` bundle 起 35 个独立一次性 DSH 会话（每预设 1 个真实小任务：「用一句话介绍你的岗位，并列出你当前能看到的 ArmyWan 专属技能」）。**35/35 PASS**：会话 header `agentPreset` 全匹配；`model/selection` 全为绑定模型（glm-5.3 ×3 / deepseek-v4.1-flash-1214 ×27 / qwen3.8-flash ×5）；每个会话实际技能目录与期望目录 35/35 一致（共 7 个自定义技能）。耗时总计 291.9 秒（均 8.34 秒/会话，最短 6.88 秒，最长 10.30 秒）。证据：`evidence/v5/phase0/runtime-smoke.json`、`runtime-smoke/records/<id>.json`（含每岗模型名、耗时、原始会话哈希与回复）、`runtime-smoke/README.md`。原始会话在 `E:/dsh-workspace/.scratch/v5-sdk-smoke-sessions/`，不入库。
- **仍未验证（不冒充）**：当前 DSH 桌面主程序没有重启（`dsh_restarted=false`），所以这不是桌面 GUI 重启验收；MCP 握手（`mcp_handshake_observed=false`）与 Qwen 图像/视频真调用（`qwen_image_video_real_call_observed=false`）仍未做；`dispatch_ready=false`。另有模型回复质量问题：少数回复把提示词里出现的 `motion-graphics-packaging` 等旧技能名或通用技能说成已挂载（`presets.js` 仍有 7 处该旧名 prose，实际目录只有 7 个技能），已在 `runtime-smoke.json.qa_caveats` 逐条记录，不能用回复当挂载证据。

## 10. 验证（可复现）

```powershell
cd E:\ArmyWan
node integrations\dsh-armywan-v5\scripts\build_presets.cjs --check   # {"ok":true,"check":"fresh","patch_sha256":"5c422f50…","presets":35}
node integrations\dsh-armywan-v5\scripts\build_roster.cjs --check   # {"ok":true,"check":"fresh (mapping byte-equal; roster has 35 rows)","preset_count":35}
node --test tests\v5-presets.test.mjs                                # tests 12 / pass 12 / fail 0（含 roster 证据联动）
node --test tests\v5-delivery-ledger.test.mjs                        # tests 19 / pass 19 / fail 0（含 runtime-smoke 证据校验）
```

12 个用例（`evidence/v5/phase0/node-test.log`）：package manifest 可安装；35 预设 ids/order/name/description 与旧源和审计一致；patch byte-fresh 且 sha 匹配报告；清理负向扫描；35 预设各恰一行 router 且模型=审计；model-router 行为（选中/空配置 idle/异常不抛/不回退）；7 技能目录真实可挂载 + customSkillDirs 精确 + director 桥接；MCP D12（bundle 内 0 重复、已装 bundle 有全局行、计划未挂不冒称）；roster 35 行/在岗 10/角色档案池模型技能 MCP 一致；portal `presetsFromRoster` 契约；mapping.md 35 行且与 roster 一致、`--check`；registry 旧契约未动且证据一致。

其他证据：`presets-build.json`（产物/哈希/清理/模型/技能/MCP/映射决定）、`static-verification.json`（逐项 check + `not_verified` 清单）、`presets-rebuild.json`（变换前后计数、每预设明细、删除行清单）、`registry-sync.json`（受阻原因与后续）、`build-checks.log`。

## 11. 未验证 / 开放项与下一步（不要当成已完成）

1. **运行时验收（部分已做，桌面重启仍 OPEN）**：已在独立 DSH SDK headless 进程对 35/35 预设逐个完成真实小任务：会话挂载、`model/selection`、技能目录均有证据（见 §9），`roster.json` 的 `model_runtime_verified=true`。**仍未做**：重启当前 DSH 桌面主程序并复验 GUI 会话；`dsh_restarted=false`，所以 `phase0.complete=false`、`dispatch_ready=false`。桌面重启后应复核 35 个预设至少抽样/全量，并补 MCP 握手。另有 `runtime-smoke.json.qa_caveats` 记录的模型技能幻觉与 `presets.js` 中 `motion-graphics-packaging` 7 处旧 prose 待清理。
2. **D7 Qwen 真调用**：先确认凭证引用（`QWEN_HAPPYWAN_API_KEY` 的缺失），再做一次无害的真实调用；把结果与日志记入证据，再改 §7 状态。
3. **model-registry 同步**：registry owner 在 `models[]` 注册 `glm-5.3`/`qwen3.8-flash`（runtime_verified）并放宽 workforce schema 或另开 v5 绑定文件；随后把 `roster` 的 35 条写回 `assigned_roles` 并加同步测试、更新 `registry-sync.json`。
4. **MCP**：逐台握手 jianying；按需实现 openfilm / codebase-memory / agent-reach 并补真实 server 行（现仅 `mcp_planned`）。
5. **Phase 1 工具缺口**：`corps-dispatch`（派工）、`corps-review`（独立复核）、`corps-pxf`（PXF 评审）的 @local 插件未重建；现预设中相关说明已改为动作描述，不表示工具存在。需要单独重写/安装这些插件（或改用 DSH 原生能力）后再打开相应声明与测试。
6. **其他 agent 的未决项**：D4 ui-settings 恢复策略、D5 better-sidebar、D9 windows MCP、D11 旧备份隔离、D13 archive 空；本任务未改。
7. 若仓库/安装路径变动：重跑 §10 的 rebuild/build 后 **重新 `plugin_manager install_bundle`**（router 行 name 是绝对 file URL）。

## 12. 关键源锚（DSH 源码核查，供复核）

- `dsh-agent-default-model`：进程级单模型配置；预设 Config schema 无 `model` 字段。
- `dsh-agent` / `dsh-agent-loop`：`AgentModel.select(selection)` 追加 `model/selection`（等值 no-op）；agent 创建后 `ctx.serial(…, 'agent/created', {agent, source, signal?})`，等待监听器后再放行输入；`agent.model` 可用。
- `dsh-agent-preset-registry`：把预设 `plugins` 注册到 registry 的 scoped 上下文，specifier 以 registry `ctx.baseUrl` 为基解析。
- `dsh-app-boot` loader：insert 行的相对路径会转 file URL；嵌套在 preset `config.plugins` 里的 name 不做此转换（→ 用绝对 file URL）。
- `dsh-skill-filesystem`：发现的是顶层 `<name>/SKILL.md` 或 `<name>.md`，要求合法 frontmatter；`includeDefaultRoots` 默认 true，本任务显式 `false`。
- 旧 jianying 行：`C:/Users/<user>/.dsh/profiles/desktop/node_modules/dsh-jianying-mcp/cordis.patch.yml`（serverName `jianying`；providerName `jianying-mcp`）。
- 审计与偏差表：`docs/v5/audit.json`、`evidence/v5/audit/deviation-table.md`；需求：`docs/v5/requirements-v5.md` §4.3/4.4/5.1/5.2/5.3/6。
