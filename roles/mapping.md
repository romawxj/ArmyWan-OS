# ArmyWan-OS v5 — 预设 ↔ 角色 / 档案 / 模型 / worker 池 / 技能 MCP ↔ 在岗映射

> 由 `integrations/dsh-armywan-v5/scripts/build_roster.cjs` 从 `meta/preset-meta.json`、`presets.js`、`roles/roles.yaml` 生成；**不要手改**，改源头后重跑构建。
> 生成器：`integrations/dsh-armywan-v5/scripts/build_roster.cjs`；机器可读版本：`integrations/dsh-armywan-v5/roster.json`。
> 仓库根：`E:/ArmyWan`（下表路径均相对仓库根；bundle 根为 `E:/ArmyWan/integrations/dsh-armywan-v5`）。

## 口径

- **35 行完整**：35 个预设全部列出，顺序沿用旧源 `presets.js`（git e6cb164）的 `order`。
- **仓库角色**：`roles/roles.yaml` 的 8 个角色之一（steward / researcher / analyst / copywriter / reviewer / producer / auditor / publisher）。**profiles 档案**：`roles/profiles/*.md`（7 份；auditor 共用 `qa.md` 档案见下）。
- **默认段与模型绑定**：由 `integrations/dsh-settings/model-registry.yaml` 生成（tiers 定义、默认段、升级链、备用 allowed_models、预算门）。每个预设在 `cordis.patch.yml` 末尾都有 `armywan-model-router` 行，config 含 `{segment, tier, primary, fallback, escalate_on, escalate_to, max_escalations, segments, ...}`，在 `agent/created` 时按段选择模型；`presets.js` 同位置是占位行（name 由 bundle 构建替换为绝对 file URL）。旧 smoke 的默认主模型保持：`glm-5.3`（管家默认 `steward_planning` strong 段；管家另有非默认 `steward_triage` cheap 段；DC-16-01 `director_storyboard_plan` strong 段）、`qwen3.8-flash`（DC-13/14/15/17、DC-16-02 的 `vision_review` 段）、其余 `deepseek-v4.1-flash-1214`；**`dc-12` 默认段 `qa_program_review` 是 deterministic，只跑程序复核、不调用模型**（升级 `qa_semantic_review` 才走强档）。所有模型 `binding_status: UNVALIDATED`，正式路由尚不可派发（`dispatch_ready=false`）。
- **worker 池**：该角色在 `roles/roles.yaml` 的 `allowed_pools`（本表每行只列该岗位使用的池；steward 列出全部 7 个池）。
- **已挂载技能**：`cordis.patch.yml` 的 `skill-filesystem.customSkillDirs` 与 `roster.json.skill_mounts` 完全一致（`includeDefaultRoots: false`）。`director` 通过 bundle 桥接技能 `integrations/dsh-armywan-v5/skills/director-pipeline/SKILL.md` 挂载，正文指向仓库真实七阶段文档 `E:/ArmyWan/skills/pipelines/director/{research,proposal,script,scene_plan,assets,compose,qa}.md`。
- **已挂载 MCP**：`jianying` 由已安装的 `dsh-jianying-mcp` bundle 全局提供（mcp-client `serverName=jianying` + jianying skill 行）；按审计 D12，5 个 dc-16 家族预设**不再重复**携带旧 `mcp-client`/jianying skill 行，直接复用 bundle。“计划未挂”列是 §6/审计里计划但 Phase 0 **尚未实现**的 server（`openfilm` / `codebase-memory` / `agent-reach`），不承诺可用。
- **在岗/休眠**：`on-duty` 10 个（§4.4 字面清单 + portal `DEFAULT_ON_DUTY`）：`ai-steward`, `dc-02`, `dc-04`, `dc-12`, `dc-16`, `dc-16-01`, `dc-16-02`, `dc-16-03`, `dc-16-04`, `dc-01-01`；其余 25 个 `sleeping`。休眠预设可手动选用，但不随默认在岗清单出勤。
- **模型真实调用（历史 smoke 证据，口径已更新）**：旧 Phase 0 冒烟在旧绑定下 35/35 通过（预设挂载 / `model/selection` 与绑定一致 / `<available_skills>` 目录与挂载一致），证据见 `evidence/v5/phase0/runtime-smoke.json` 与 `records/`。改为 Phase 0 路由后，`dc-12` 默认段为 deterministic（不调用模型），故 `model_runtime_verified=true` 为 **34/35**，`dc-12` 记 `NOT_APPLICABLE_DETERMINISTIC`；其余 34 个旧默认主模型未变。**`dispatch_ready=false`（35/35）**：旧 smoke 仅是挂载与路由冒烟（未调用工具、未产出可验收工作物），不等于“能干活”，且三单创始人签字仍 PENDING；桌面重启、MCP 握手、媒体生成仍未验证。
- **审计空缺的补齐决定**：`digital-worker`、`dc-01`（合同角色+档案均空）→ `analyst` / `researcher`；`dc-05`、`dc-08`（档案空）→ `screenwriter`；`dc-09`、`dc-10`、`dc-10-01..03`（合同角色空）→ `analyst` / `engineer`。其余沿用审计 `contractRole` / `repoProfile`。详见 `docs/v5/phase0.md`。
- **overlay 口径**：`dc-01-01`（PXF 体验评审）的合同角色按 `auditor`，档案共用 `roles/profiles/qa.md`（`profile_id: qa`）；`dc-16-04`/`dc-12` 同理。

## 35 行映射表

| # | 预设 ID | 名称 | 在岗/休眠 | 仓库角色 | profile 档案 | 默认段（tier）· 绑定模型 | worker 池 | 已挂载技能 | 已挂载 MCP | 计划未挂 MCP |
|---:|---|---|---|---|---|---|---|---|---|---|
| 1 | `ai-steward` | 管家 | **在岗** | `steward` | `roles/profiles/steward.md` | `steward_planning`（strong）· `qwen-token-plan-cn/glm-5.3` | `research-worker`, `text-worker`, `review-worker`, `image-worker`, `video-worker`, `audio-worker`, `report-worker` | `director`（bundle 桥接 → skills/pipelines/director/*.md） | — | — |
| 2 | `digital-worker` | 数字员工 | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 3 | `dc-01` | 人力（DC-01） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 4 | `dc-02` | 产品经理（DC-02） | **在岗** | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 5 | `dc-03` | 财务经理（DC-03） | 休眠 | `auditor` | `roles/profiles/accountant.md` | `accountant_ledger`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `review-worker`, `report-worker` | — | — | — |
| 6 | `dc-04` | 市场经理（DC-04） | **在岗** | `researcher` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker` | — | — | — |
| 7 | `dc-05` | 销售经理（DC-05） | 休眠 | `copywriter` | `roles/profiles/screenwriter.md` | `copywriter_draft`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `text-worker` | — | — | — |
| 8 | `dc-06` | 电商运营经理（DC-06） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 9 | `dc-07` | 供应链经理（DC-07） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 10 | `dc-08` | 售后经理（DC-08） | 休眠 | `copywriter` | `roles/profiles/screenwriter.md` | `copywriter_draft`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `text-worker` | — | — | — |
| 11 | `dc-09` | 硬件研发经理（DC-09） | 休眠 | `analyst` | `roles/profiles/engineer.md` | `engineer_code_qa`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 12 | `dc-10` | 研发经理（DC-10） | 休眠 | `analyst` | `roles/profiles/engineer.md` | `engineer_code_qa`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | `codebase-memory`（未挂） |
| 13 | `dc-12` | 交付验收（DC-12） | **在岗** | `auditor` | `roles/profiles/qa.md` | `qa_program_review`（deterministic · 不调用模型） | `review-worker`, `report-worker` | — | — | — |
| 14 | `dc-13` | 设计经理（DC-13） | 休眠 | `producer` | `roles/profiles/producer.md` | `vision_review`（vision）· `qwen-token-plan-cn/qwen3.8-flash` | `image-worker`, `video-worker`, `audio-worker` | — | — | — |
| 15 | `dc-14` | 图像生成（DC-14） | 休眠 | `producer` | `roles/profiles/producer.md` | `vision_review`（vision）· `qwen-token-plan-cn/qwen3.8-flash` | `image-worker`, `video-worker`, `audio-worker` | `bri-cover-generate`（skills/creator-selected/bri-cover-generate） | — | — |
| 16 | `dc-15` | 版式设计（DC-15） | 休眠 | `producer` | `roles/profiles/producer.md` | `vision_review`（vision）· `qwen-token-plan-cn/qwen3.8-flash` | `image-worker`, `video-worker`, `audio-worker` | `bri-cover-generate`（skills/creator-selected/bri-cover-generate）<br>`bri-chinese-typeset`（skills/creator-selected/bri-chinese-typeset） | — | — |
| 17 | `dc-16` | 视频制作经理（DC-16） | **在岗** | `producer` | `roles/profiles/producer.md` | `producer_coordination`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `image-worker`, `video-worker`, `audio-worker` | — | `jianying` | — |
| 18 | `dc-17` | 款式设计（DC-17） | 休眠 | `producer` | `roles/profiles/producer.md` | `vision_review`（vision）· `qwen-token-plan-cn/qwen3.8-flash` | `image-worker`, `video-worker`, `audio-worker` | — | — | — |
| 19 | `dc-01-01` | 体验评审（DC-01-01） | **在岗** | `auditor` | `roles/profiles/qa.md` | `batch_qa_report`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `review-worker`, `report-worker` | — | — | — |
| 20 | `dc-02-01` | 戒指产品策划（DC-02-01） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 21 | `dc-02-02` | 手串产品策划（DC-02-02） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 22 | `dc-04-01` | 竞品调研（DC-04-01） | 休眠 | `researcher` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker` | — | — | `agent-reach`（未挂） |
| 23 | `dc-04-02` | 页面设计（DC-04-02） | 休眠 | `producer` | `roles/profiles/producer.md` | `producer_coordination`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `image-worker`, `video-worker`, `audio-worker` | `bri-chinese-typeset`（skills/creator-selected/bri-chinese-typeset） | — | — |
| 24 | `dc-06-01` | 店铺运营（DC-06-01） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 25 | `dc-06-02` | 内容排期（DC-06-02） | 休眠 | `copywriter` | `roles/profiles/screenwriter.md` | `copywriter_draft`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `text-worker` | `viral-remake`（skills/creator-selected/viral-remake） | — | — |
| 26 | `dc-06-03` | 大促运营（DC-06-03） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `researcher_extract`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 27 | `dc-06-04` | 差评归因（DC-06-04） | 休眠 | `analyst` | `roles/profiles/researcher.md` | `batch_qa_report`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | — |
| 28 | `dc-10-01` | 权限管理（DC-10-01） | 休眠 | `analyst` | `roles/profiles/engineer.md` | `engineer_code_qa`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | `codebase-memory`（未挂） |
| 29 | `dc-10-02` | 平台执行（DC-10-02） | 休眠 | `analyst` | `roles/profiles/engineer.md` | `engineer_code_qa`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | `codebase-memory`（未挂） |
| 30 | `dc-10-03` | 页面开发（DC-10-03） | 休眠 | `analyst` | `roles/profiles/engineer.md` | `engineer_code_qa`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `research-worker`, `text-worker` | — | — | `codebase-memory`（未挂） |
| 31 | `dc-11` | 演示设计（DC-11） | 休眠 | `producer` | `roles/profiles/producer.md` | `producer_coordination`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `image-worker`, `video-worker`, `audio-worker` | — | — | — |
| 32 | `dc-16-01` | 视频编导（DC-16-01） | **在岗** | `copywriter` | `roles/profiles/screenwriter.md` | `director_storyboard_plan`（strong）· `qwen-token-plan-cn/glm-5.3` | `text-worker` | `hook-3s-script`（skills/creator-selected/hook-3s-script）<br>`shot-library`（skills/pipelines/shot-library）<br>`director`（bundle 桥接 → skills/pipelines/director/*.md） | `jianying` | `openfilm`（未挂） |
| 33 | `dc-16-02` | 视觉制作（DC-16-02） | **在岗** | `producer` | `roles/profiles/producer.md` | `vision_review`（vision）· `qwen-token-plan-cn/qwen3.8-flash` | `image-worker`, `video-worker`, `audio-worker` | `bri-cover-generate`（skills/creator-selected/bri-cover-generate）<br>`shot-library`（skills/pipelines/shot-library） | `jianying` | `openfilm`（未挂） |
| 34 | `dc-16-03` | 声音字幕（DC-16-03） | **在岗** | `producer` | `roles/profiles/producer.md` | `producer_coordination`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `image-worker`, `video-worker`, `audio-worker` | `bri-video-srt`（skills/creator-selected/bri-video-srt） | `jianying` | — |
| 35 | `dc-16-04` | 成片质检（DC-16-04） | **在岗** | `auditor` | `roles/profiles/qa.md` | `batch_qa_report`（cheap）· `qwen-token-plan-cn/deepseek-v4.1-flash-1214` | `review-worker`, `report-worker` | — | `jianying` | `openfilm`（未挂） |

## 汇总

- 预设：**35**；在岗 **10**（`ai-steward`、`dc-02`、`dc-04`、`dc-12`、`dc-16`、`dc-16-01`、`dc-16-02`、`dc-16-03`、`dc-16-04`、`dc-01-01`）；休眠 **25**。
- 模型计数：`qwen-token-plan-cn/glm-5.3` × 2；`qwen-token-plan-cn/deepseek-v4.1-flash-1214` × 27；`deterministic/no-model` × 1；`qwen-token-plan-cn/qwen3.8-flash` × 5。
- 默认段 tier 计数：`strong`×2、`cheap`×27、`deterministic`×1、`vision`×5（`deterministic` 不调用模型；`media_*` 默认段只用于受预算门控制的生成，永不规划/判稿）。
- 挂载了仓库技能的预设：8；唯一技能挂载目录：7（`E:/ArmyWan/integrations/dsh-armywan-v5/skills/director-pipeline`、`E:/ArmyWan/skills/creator-selected/bri-chinese-typeset`、`E:/ArmyWan/skills/creator-selected/bri-cover-generate`、`E:/ArmyWan/skills/creator-selected/bri-video-srt`、`E:/ArmyWan/skills/creator-selected/hook-3s-script`、`E:/ArmyWan/skills/creator-selected/viral-remake`、`E:/ArmyWan/skills/pipelines/shot-library`）。
- 实际挂载 MCP：`jianying`（bundle `dsh-jianying-mcp` 全局提供，预设内无重复行）→ `dc-16`、`dc-16-01`、`dc-16-02`、`dc-16-03`、`dc-16-04`（5 个 dc-16 家族预设声明使用；live 连接本轮未实测）。
- 未挂载的计划 MCP：`openfilm`（DC-16-01/02/04）、`codebase-memory`（DC-10、DC-10-01..03）、`agent-reach`（DC-04-01）——Phase 0 **未实现**，只在 `roster.json.mcp_planned` 如实标注。
- 角色分布：`steward`×1、`analyst`×15、`auditor`×4、`researcher`×2、`copywriter`×4、`producer`×9。

## 角色 → 档案 → 模型 速查（按岗位，不替代上表）

| 角色（roles.yaml） | 档案（roles/profiles） | 岗位数 | 岗位 |
|---|---|---:|---|
| `steward` | `roles/profiles/steward.md` | 1 | `ai-steward` |
| `researcher` | `roles/profiles/researcher.md` | 2 | `dc-04`、`dc-04-01` |
| `analyst` | `roles/profiles/researcher.md`<br>`roles/profiles/engineer.md` | 15 | `digital-worker`、`dc-01`、`dc-02`、`dc-06`、`dc-07`、`dc-09`、`dc-10`、`dc-02-01`、`dc-02-02`、`dc-06-01`、`dc-06-03`、`dc-06-04`、`dc-10-01`、`dc-10-02`、`dc-10-03` |
| `copywriter` | `roles/profiles/screenwriter.md` | 4 | `dc-05`、`dc-08`、`dc-06-02`、`dc-16-01` |
| `reviewer` | — | 0 | — |
| `producer` | `roles/profiles/producer.md` | 9 | `dc-13`、`dc-14`、`dc-15`、`dc-16`、`dc-17`、`dc-04-02`、`dc-11`、`dc-16-02`、`dc-16-03` |
| `auditor` | `roles/profiles/accountant.md`<br>`roles/profiles/qa.md` | 4 | `dc-03`、`dc-12`、`dc-01-01`、`dc-16-04` |
| `publisher` | — | 0 | — |

_本文件与 `integrations/dsh-armywan-v5/roster.json` 由同一脚本生成；测试 `tests/v5-presets.test.mjs` 断言 35 行齐全且二者一致。_
