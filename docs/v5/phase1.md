# ArmyWan-OS v5 — Phase 1 能力接入与实测报告

> 观察时间：2027-01-01 14:09–14:18（Asia/Shanghai，UTC+08）；机器可读状态文件生成于 `2027-01-01T06:11:45.993Z`。
> 机器可读事实源：[evidence/v5/phase1/capabilities-status.json](../../evidence/v5/phase1/capabilities-status.json)；本报告解释边界，不替代证据文件。
> 运行环境：Windows x64，`E:\ArmyWan`，Node v24.5.0；live DSH profile `C:\Users\<user>\.dsh\profiles\desktop`（只读检查，本工作流未写入）。

## 0. 结论（先看这一行）

**7 项能力全部在仓库登记，7 项在 live DSH 中可见挂载，6 项有真实调用/实测证据；6 项“三闸门”全部通过，剪映（JianYing）停在“已挂载但运行时不兼容”，没有伪造真实剪辑。**

| 汇总项 | 数值 |
|---|---:|
| 能力总数 | 7 |
| 闸门 1 仓库登记 (`repo_registered`) | 7 / 7 |
| 闸门 2 DSH 挂载 (`dsh_mounted`) | 7 / 7 |
| 闸门 3 真实调用/实测 (`real_invocation`) | 6 / 7 |
| **三闸门齐 (`three_gates_passed`)** | **6 / 7** |
| 阻塞 (`blocked`) | 1（jianying） |

但“三闸门齐”的含义逐项不同，**不能把 6/7 读成“6 个成熟生产能力”**：

- **真实进程/协议调用**：codebase-memory（本地二进制 + DSH MCP）、Agent-Reach（本地 CLI 实时抓取）、director-pipeline（真实跑 7 阶段本地流水线）、OpenFilm（真实 MCP 握手、26 工具发现、skill 调用 + DSH 侧可调用，**仅握手层**）。
- **确定性本地样例，不是模型生成**：shot-library（从已装镜头库选 6 张卡）、creator-skills（按 SKILL.md 契约产出的 5 个本地合成样例）。二者可证明“库/技能协议与本地代码可运行”，**不能证明模型生成质量，也没有真实成片**。
- **阻塞**：jianying 插件在 live profile 中、工具可响应，但 `get_jianying_state` 返回 `runtime_incompatible`；没有打开工程、剪辑或导出。

## 1. 三闸门总表

闸门口径：**① 仓库登记** = 仓库内真实入口/策略/协议文件存在；**② DSH 挂载** = 只读扫描 live profile，确认已安装 bundle、35/35 个 preset 行可见，或 Agent-Reach 在 DSH 会话技能目录中；**③ 真实调用** = 有对应的实测产物（原始 stdout、哈希、查询结果、运行报告等），且 invocation 类型不是“计划/合成/未运行”。

| # | 能力 | ① 仓库 | ② DSH | ③ 实测 | 实际 invocation 类型 | 关键证据 |
|---|------|:---:|:---:|:---:|---|---|
| 1 | **codebase-memory** | ✅ | ✅ | ✅ | 真实本地 CBM 0.13.0 查询/追踪 + DSH MCP 调用 + 基准 | [benchmark.json](../../evidence/v5/phase1/codebase-memory/benchmark.json) · [dsh-mcp-probe.json](../../evidence/v5/phase1/codebase-memory/dsh-mcp-probe.json) · [query](../../evidence/v5/phase1/codebase-memory/query-createManualWorkOrder.json) · [trace](../../evidence/v5/phase1/codebase-memory/trace-createManualWorkOrder.json) |
| 2 | **Agent-Reach** | ✅ | ✅ | ✅ | 真实本地 `agent-reach.exe` 1.6.3，5 条实时命令 + 原始 stdout + 哈希 | [real-brief.md](../../evidence/v5/phase1/research/real-brief.md) · [real-brief.json](../../evidence/v5/phase1/research/real-brief.json) · [session-skill-catalog.json](../../evidence/v5/phase1/agent-reach/session-skill-catalog.json) |
| 3 | **shot-library** | ✅ | ✅ | ✅ | 确定性本地镜头库选择（非模型/非视频渲染） | [report.md](../../evidence/v5/phase1/shot-library/report.md) · [storyboard.json](../../evidence/v5/phase1/shot-library/storyboard.json) · [drill.json](../../evidence/v5/phase1/shot-library/drill.json) |
| 4 | **creator-skills** | ✅ | ✅ | ✅ | 5 个技能契约的确定性本地样例（非 LLM 输出） | [README.md](../../evidence/v5/phase1/creator-skills/README.md) · [summary.json](../../evidence/v5/phase1/creator-skills/summary.json) |
| 5 | **director-pipeline** | ✅ | ✅ | ✅ | 真实本地 7 阶段流水线，干净运行 + kill/恢复 | [drill-report.json](../../evidence/v5/phase1/director/drill-report.json) · [run.log](../../evidence/v5/phase1/director/run.log) |
| 6 | **jianying** | ✅ | ✅ | ❌ | `unverified_runtime_incompatible`；仅 MCP 状态探测，无编辑 | [status.json](../../evidence/v5/phase1/jianying/status.json) |
| 7 | **openfilm** | ✅ | ✅ | ✅ | 真实 MCP JSON-RPC 握手/发现/skill 调用 + DSH 工具可达 | [handshake.json](../../evidence/v5/phase1/openfilm/handshake.json) · [dsh-mcp-probe.json](../../evidence/v5/phase1/openfilm/dsh-mcp-probe.json) |

**DSH 挂载快照**（[live-profile-snapshot.json](../../evidence/v5/phase1/mount/live-profile-snapshot.json)）：live profile 中同时链接了 `@armywan/dsh-armywan-v5` 与 `@armywan/dsh-v5-mcp-servers`；扫描到 **35/35** 个 preset 行、无缺失，`agentReach / shotLibrary / creatorSkills / directorPipeline / codebaseMemory / jianying / openfilm` 引用均为 true。本工作流只读该 profile；两 bundle 的实际安装由 lead 完成。快照只证明“已挂载/可见”，不等同于任务成功。

## 2. 逐项实测

### 2.1 codebase-memory — 图优先查询，文件读取大幅减少；但墙钟更慢

- 版本与安装：本机 `%LOCALAPPDATA%\Programs\codebase-memory-mcp\codebase-memory-mcp.exe` 报告 **0.13.0**；[registry.yaml](../../integrations/codebase-memory/registry.yaml) 记录上游 `DeusData/codebase-memory-mcp` commit `eb2ca234c8b4ea9d6f630479ce76250b9f5fd552`、MIT、`copied_code: false`、安装范围 `local_user_only`。
- 索引：`node tools/codebase-memory.mjs index` 以 full 模式、项目名 **armywan-os**、仓库根 `E:/ArmyWan` 建索引（`--persistence false`，不入 git；索引在 CBM 本地 daemon 侧）。`registry.yaml` 记录建索引耗时 25,200 ms。`index_status`（[index-status.json](../../evidence/v5/phase1/codebase-memory/index-status.json)）显示 **27,677 nodes / 51,338 edges**、`indexed_at=2027-01-01T05:21:42Z`、`watch.watched=false (not_session_project)`；这是**时点快照**，改动代码后应重新索引。另有 1 个 HTML 模板 `parse_unusable`，not_indexed 列表截断显示 207 files/19 dirs，因此不宣称“全仓完整覆盖”。
- DSH MCP 实测（lead 安装 MCP bundle 后）：`mcp__codebase-memory__list_projects` 返回 `armywan-os`；`mcp__codebase-memory__search_graph` 以 `name_pattern=^createManualWorkOrder$` 返回 1 个 symbol：`packages/manual-delivery/index.mjs:42-149`（Function，3 in / 10 out）。见 [dsh-mcp-probe.json](../../evidence/v5/phase1/codebase-memory/dsh-mcp-probe.json)。
- 真实查询（`node tools/codebase-memory.mjs query createManualWorkOrder`）定位到 `createManualWorkOrder`、相关调用者及预期修复文件；真实追踪（`trace`）返回 3 个调用者：`createPortalServer`（hop 1）、`test`（tests/manual-delivery，hop 1，测试调用者）、`steward`（hop 1），耗时 1,262.23 ms。

**基准方法**（详见 [benchmark.json](../../evidence/v5/phase1/codebase-memory/benchmark.json) 的 `method`）：同一台机器、同一时点，warmup 1 次、正式 7 次；任务为真实已落地变更 `v3-rq-301-fix`（`createManualWorkOrder` 的 createdAt 校验 + 回归测试）。  

| 指标 | 全仓文本读取（基线） | 图路径读取 | 对比 |
|---|---:|---:|---:|
| 迭代次数 | 7 | 7 | 同一轮对照 |
| 文件数 | 1,449 个文本文件（git tracked 1,627，跳过 178 个二进制） | **3** 个（`packages/manual-delivery/index.mjs`、`tests/manual-delivery.test.mjs`、`tools/steward.mjs`） | **−99.79%** |
| 读取字节 | 12,144,903 B | **12,345 B** | **−99.90%** |
| 行数 | 236,722 | —（随文件读取） | — |
| 墙钟时间（中位数，最小–最大） | **302.97 ms**（276.11–366.61） | **914.78 ms**（876.81–1,205.10） | **图路径慢 3.02×** |

**诚实结论**：图路径把读取量降到 3 个文件，但**在这个小仓库/Windows 上墙钟没有更快**（图查询子进程冷启动占主导；时间不是闸门，`gates.time_faster=false`）。价值是更少的文件读取和符号/调用者定位，不是“更快”。基线不读二进制；图路径包含查询子进程耗时，且读取结果文件及其连接的仓库内文件。哈希校验与算术已由 `tests/v5-capabilities.test.mjs` 离线复核。

复现：

```powershell
cd E:\ArmyWan
node tools/codebase-memory.mjs index
node tools/codebase-memory.mjs query createManualWorkOrder
node tools/codebase-memory.mjs trace createManualWorkOrder
node tools/v5-capabilities-benchmark.mjs --iterations 7 --out evidence/v5/phase1/codebase-memory
```

### 2.2 Agent-Reach — 1.6.3 已安装；5 条真实研究命令、7 条有来源发现、3 条独立假设

- 安装/版本：用户级 `uv` 安装的 **Agent-Reach 1.6.3**，可执行文件 `C:\Users\<user>\.local\bin\agent-reach.exe`；`agent-reach version` 返回 `{"version":"1.6.3","install_method":"uv"}`（原始输出见 [version.json](../../evidence/v5/phase1/research/raw/version.json)）。
- 渠道状态（`agent-reach doctor`，本报告撰写时重跑并裁剪保存于 [doctor-summary.json](../../evidence/v5/phase1/research/raw/doctor-summary.json)）：`github / youtube / v2ex / web = ready`；`bilibili = broken`（doctor 原因是 **`live check failed: subtitle`**）；`twitter/reddit/facebook/instagram/xiaohongshu/linkedin/boss/xueqiu/xiaoyuzhou = not_added`（未添加，未登录）。
  - **重要限定**：doctor 标记 bilibili broken 指其字幕活检查失败；本次研究在 05:37Z 的 bilibili `search` / `read` 两条公开命令均返回 `ok`（保存了 stdout 与哈希），未调用 bilibili `subtitle`。渠道状态是时点值，重跑可能不同。
- 研究问题：*“睡眠支撑类枕头（含智能可调枕）的公开内容框架与用户痛点线索是什么？”* 定位是 v5 内容/产品**假设生成**，不是临床或市场结论。
- 调用方式：`node tools/v5-research-drill.mjs` 直接调用 Agent-Reach CLI 的 5 条业务命令（`bilibili read`、`bilibili search ... --limit 10`、`youtube read`、`youtube subtitle`、`web search ... --limit 5`），全部 `ok`；原始 stdout 原样落盘，脚本计算原始响应 SHA-256 与规范化条目 SHA-256，并校验每条引用片段在来源文本中逐字存在（不通过则脚本报错）。没有调用大模型写结论；因为 Agent-Reach 可用，未退回到只用 DSH `web_search/web_fetch` 的采样。
- 产出：**7 条有来源发现（F1–F7）**、**3 条明确标注无来源的假设（H1–H3）**，全部写入 [real-brief.md](../../evidence/v5/phase1/research/real-brief.md) 与 [real-brief.json](../../evidence/v5/phase1/research/real-brief.json)（JSON 内有 `canonical_item` 与完整哈希）。

| ID | 渠道 / 来源（URL） | 作者；发布日期 | 抓取时间（UTC） | content SHA-256（前 16 位） | raw SHA-256（前 16 位） | 类型 / 限制 |
|---|---|---|---|---|---|---|
| F1 | bilibili · <https://www.bilibili.com/video/BV11WUJzME7a> | 测评社；n/a（源未给） | 2027-01-01T05:37:31.249Z | `aa209c058fa433a8` | `bb516a03ea12297d` | 创作者自述：58 款、30–3000 元、肌电仪 + 百人试睡 30 天；未独立验证 |
| F2 | bilibili · <https://www.bilibili.com/video/BV1Hm6yB8E2Q> | 枕头研究所；n/a | 2027-01-01T05:37:34.582Z | `e2d69bb34be162bb` | `5ad6c088514be447` | 搜索快照：10 条中 9 条围绕枕头；最高 4,125,246 播放；标题为创作者自述 |
| F3 | YouTube · <https://www.youtube.com/watch?v=3hzYmkgK5Q4> | Sleep Doctor；2026-07-30 | 2027-01-01T05:37:38.614Z | `5eafc1d72ea03c0d` | `c605b8324fbb7cae` | 联盟导购视频：Top 6、侧睡/颈托章节、返佣披露；非独立临床证据 |
| F4 | YouTube 同一视频（字幕）· <https://www.youtube.com/watch?v=3hzYmkgK5Q4> | n/a；n/a | 2027-01-01T05:37:45.661Z | `cfb28bfbe743fe60` | `8640a7ab79a0ff35` | 字幕主张：Eli & Elm Cotton Side Sleeper 为严格侧睡设计、可调填充；联盟口径 |
| F5 | YouTube 同一视频（字幕）· <https://www.youtube.com/watch?v=3hzYmkgK5Q4> | n/a；n/a | 2027-01-01T05:37:45.661Z | `cfb28bfbe743fe60` | `8640a7ab79a0ff35` | “neck alignment is everything” + 透气 Tencel/乳胶；创作者观点 |
| F6 | 新浪众测 · <https://zhongce.sina.com.cn/interface/article/view/146054/> | Cool说数码；2022-09-09 | 2027-01-01T05:37:54.964Z | `5e6dfa9e41df1c5d` | `584f855bc2bcfdeb` | 单篇体验稿：小白鲸智能枕 100μm 压力传感、侧睡 4–14cm/仰睡 2–7cm、5000mAh、23.1dB；未复测 |
| F7 | 知乎 · <https://zhuanlan.zhihu.com/p/368407188> | alpha boy；2021-04-28（含 2025-10-04 追加） | 2027-01-01T05:37:54.964Z | `e3b32b4f32ae6872` | `584f855bc2bcfdeb` | 单一用户长帖：压感对伸缩睡者无效、充气声、忘充电痛点；非对照研究 |

> 表中哈希为前缀；**完整 64 位 content/raw SHA-256、`canonical_item` 与逐字引用片段**见 [real-brief.json](../../evidence/v5/phase1/research/real-brief.json)。原始 stdout 在 [research/raw/](../../evidence/v5/phase1/research/raw)；离线测试会重算全部 raw 哈希、canonical item 哈希，并核对时间戳与引用逐字匹配。

- 三条**假设**（H1 侧睡视觉化 + 可调支撑；H2 噪声/断电/识别可靠性阻力；H3 轻量 7 天单变量实测系列）在简报里单列，并明确“**无来源、未验证，不得当事实引用**”。
- 局限：7 条发现来自 4 个来源的定向时点快照；B站发布时间缺失（用 fetched_at 与 stdout 哈希锚定）；YouTube 为联盟导购、新浪为体验稿、知乎为单用户帖，均非同行评审；web 搜索结果只保存 Reach/Exa 返回文本，未存网页完整 HTML；未抓取评论、未做随机抽样。

复现（**会联网并覆盖 research 证据，时间戳/哈希会变化**）：

```powershell
cd E:\ArmyWan
$ar = "$env:USERPROFILE\.local\bin\agent-reach.exe"
& $ar version
& $ar doctor
node tools/v5-research-drill.mjs
# 离线复核既有快照（不联网）：
node --test tests/v5-capabilities.test.mjs
```

### 2.3 shot-library — 6 张卡全部来自镜头库；是确定性选择，不是模型出片

- 调用：`packages/shot-library` 的 `loadLibrary()` + `planStoryboard()`（库根 `skills/pipelines/shot-library`）；输入想法“智能睡眠抱枕 15 秒产品短视频”，`mode=autonomous`。结果 `status=ready`、**library_hits 6/6**、shots 6、总时长 **15.8s / 474 帧**、`production_allowed=true`；8 项检查全部 PASS（`status_ready`、`production_allowed`、`library_hits_6_of_6`、`shot_count_is_6`、`six_distinct_cards`、`all_decisions_library`、`all_card_files_exist`、`all_reference_paths_in_repo`）。

| # | 用途 | 卡 / 风格 | 时长×帧 | 选择 |
|---|---|---|---|---|
| 1 | 开场钩子 | `brand-ink-open` | 3s / 90f | library（墨线描画 + 字标压印） |
| 2 | 产品特写 | `spotlight-hero-card` | 2.4s / 72f | library（暗场聚光主角卡；有 poster） |
| 3 | 卖点字幕卡（呼吸位） | `paper-title-card` | 1.8s / 54f | library（纸墨字卡；有 poster） |
| 4 | 功能演示 | `type-and-filter` | 3s / 90f | library（真实 UI 打字搜索→网格收敛） |
| 5 | 数据佐证 | `chart-live-moves`（style `oscilloscope-stream`） | 2.4s / 72f | library（图表生长/重排） |
| 6 | 结尾行动卡 | `outro-group-photo-launch` | 3.2s / 96f | library（元素合影→字标砸落） |

- **必须说清楚**：`invocation_kind=deterministic_local_shot_library_selection_not_model_output`，`model_generated` 不适用为 false，`rendered_video=false`；没有模型调用、没有视频渲染。所选 6 张卡片的**样例 MP4 在仓库中 0/6 存在**，poster JPG 2/6 存在（`spotlight-hero-card`、`paper-title-card`）；这是素材可用性限制，不在 8 项选择检查内，不应当成“已出成片”。
- 产物：[report.md](../../evidence/v5/phase1/shot-library/report.md)、[storyboard.json](../../evidence/v5/phase1/shot-library/storyboard.json)（6 镜分镜）、[drill.json](../../evidence/v5/phase1/shot-library/drill.json)。
- 复现：`node tools/v5-shot-library-drill.mjs`。

### 2.4 creator-skills — 5 个技能、5 个岗位映射，全部是本地契约样例

`node tools/v5-creator-samples.mjs` 对 5 个 `skills/creator-selected/*/SKILL.md` 逐一按规则生成/校验确定性样例，`invocation_kind=deterministic_local_sample`、`model_generated=false`、`model_called=false`（字段见 [summary.json](../../evidence/v5/phase1/creator-skills/summary.json)）。

| Skill | 岗位 | 样例与校验要点 | 结果 / 真实缺口 |
|---|---|---|---|
| `hook-3s-script` | 编剧岗 | 8 种钩子各 1 条；台词 ≤18 字、花字 ≤10 字；Top3；无绝对化词 | PASS（规则样例） |
| `viral-remake` | 编剧岗（结构复刻） | 8 维 + 5-beat + 3 角度 + 5 镜 storyboard；源为虚构口述，素材 TODO | PASS（合成样例） |
| `bri-chinese-typeset` | 图文岗 | 按 SKILL.md 做间距/范围号/专名样例；不改措辞 | PASS（规则样例） |
| `bri-cover-generate` | 图文岗 | 仅观点输出型**规划** + 四比例契约 | 规划样例 PASS；**未渲染 PNG**（本机缺 Pillow/NumPy、Swift/Apple Vision、真实视频） |
| `bri-video-srt` | 剪辑/字幕岗 | 合成 3 cue 示意 SRT + 剪间隙计算 | 合成样例 PASS；**未转写/未剪真实媒体**（有 Python 3.12.4、FFmpeg 9.0.2；缺 whisper-cli/模型/真实媒体） |

- 每个技能有 `sample.md` 与 `sample.json`，位于 [creator-skills/](../../evidence/v5/phase1/creator-skills)；环境探测在 [environment-probe.json](../../evidence/v5/phase1/creator-skills/environment-probe.json)，汇总说明在 [README.md](../../evidence/v5/phase1/creator-skills/README.md)。
- **不是让 5 个 Skill 调用大模型真实产出**；没有封面 PNG、没有音频/视频成品、没有媒体转写结果。仓库登记与 DSH 挂载是另两道门（35/35 preset 中包含这些技能路径），不要把这 5 个样例当成模型质量验收。
- 复现：`node tools/v5-creator-samples.mjs`。

### 2.5 director-pipeline — 7 阶段本地流水线，干净运行与 kill/恢复逐文件一致

`node tools/director-drill.mjs --out evidence/v5/phase1/director` 真实运行本地 7 阶段 worker（**research → proposal → script → scene_plan → assets → compose → qa**），`run_id=rq303-drill-20270101`，`pipeline_id=armywan-seven-stage`，总耗时 **2,726 ms**。**12/12** 项 drill 检查 PASS：

- 干净运行：exit 0、`status=complete`、7 阶段按序完成、`verifyRunChain ok`、QA **11/11 PASS**、`paid=0 / external=0 / within=true`（proposal、assets、compose 的 cost 均为 0）。
- kill 恢复：在 `compose` 阶段注入 kill，worker **exit 86 / KILLED_AT_STAGE**；已完成 `research,proposal,script,scene_plan,assets` 5 阶段，`next=compose`；仅留下 partial + tmp 两件半成品（`artifacts/compose.json.partial.json`、`checkpoints/06-compose.json.tmp`），未产生 stage artifact/checkpoint；`--resume` 后 exit 0、7 阶段 complete。
- 一致性：clean 与恢复后的文件树 **29 个文件、0 差异**；两者最终 digest 相同：`c90323724eb02906e4c126bccb56ed10e1cc366e67cc583694095be04fe30180`；最终 checkpoint hash 同为 `46bcdbf3e02b555ba3539c3a4734bf6edaa61101122b634759fe229e23c633b3`。
- 本地产物在 [director/clean/](../../evidence/v5/phase1/director/clean) 与 [director/recovery/killed/](../../evidence/v5/phase1/director/recovery/killed)：7 个阶段的 artifact JSON、QA/决策/检查点 JSON、**4 个 `assets/sc-0*.svg`**、**1 个 `artifacts/compose-preview.svg`**（共 5 个 SVG）。没有 MP4、没有模型生成内容、没有付费/外部调用；**是真实本地流水线运行，但不是 AI 导演/视频生成模型产出**。
- 交付边界：`compose-preview.svg` 是预览，不是成片；`drill-report.json` 的 12 checks、29 文件 manifest 与 digest 均可离线复核（测试也会校验）。
- 复现：`node tools/director-drill.mjs --out evidence/v5/phase1/director`；详细报告 [drill-report.json](../../evidence/v5/phase1/director/drill-report.json)、日志 [run.log](../../evidence/v5/phase1/director/run.log)。（脚本会重建该输出目录；只建议在需要重跑证据时执行。）

### 2.6 jianying — 已挂载，但运行时阻塞；没有真实剪辑

- 仓库登记：`INT-JIANYING-MCP`（[integrations-registry.yaml](../../integrations/integrations-registry.yaml) 中 staging 状态为 `not_called`）、`packages/refine/jianying.mjs`、导出 schema、refine 策略均在。
- DSH 挂载：live profile 的 `dsh-jianying-mcp@0.1.5` 在 bundles 中，会话中 `mcp__jianying__*` 工具可见；这是挂载观察，不是编辑器可用证明。
- 真实状态探测（`mcp__jianying__get_jianying_state({kind:'editor'})`）：返回 error，`installation.status=runtime_incompatible`，解析到 `C:\Users\<user>\AppData\Local\JianyingPro\Apps\11.9.7.14887\JianyingPro.exe`（11.9.7.14887，channel `jianyingpro_doubao2hub`）；`userGuidance.message=“已安装剪映，但该版本缺少 Hub Agent Host，请更新剪映。”`，`updateRequiredConfirmation=true`，`retryable=false`。
- 本机另有 `D:\Program Files\JianyingPro\12.1.0.15067\JianyingProTray.exe` 在运行（PID 23884；同目录还有 11.9.7.14887 / 12.0.0.15020 / 12.1.0.15056）；MCP 仍解析 AppData 下 11.9.7.14887，**此不一致未擅自修复**。完整记录见 [status.json](../../evidence/v5/phase1/jianying/status.json)。
- **没做的**：没有升级/重装客户端（需用户明确同意），没有打开、编辑、预览或导出任何 JianYing 工程，没有读取或保存凭据。因此 `real_invocation=false`、`status=blocked`；`invocation_kind=unverified_runtime_incompatible`。
- **需要 lead/用户决定**：如要继续剪映能力，需按工具指引向用户确认升级客户端（推荐文案见 jianying MCP 指引，不可静默覆盖安装）；升级后重新跑 `get_jianying_state`，再做真实工程/导出并更新本行证据。当前结论保持“阻塞”。
- 复现探测：在 DSH 会话调用 `mcp__jianying__get_jianying_state({kind:'editor'})`（工具需保持挂载）；期望复现上述 error JSON，而非成功状态。

### 2.7 openfilm — 真实 MCP 握手 + 26 工具 + DSH 可调用；未开工程、未出片

- 真实握手（[handshake.json](../../evidence/v5/phase1/openfilm/handshake.json)）：`"C:\Program Files\nodejs\npx.cmd" -y openfilm@0.6.4 mcp`，exit 0，耗时 3,844 ms；协议协商 **2025-06-18**；serverInfo `openfilm 0.6.4`；`tools.count=26`（如 `open`, `skill`, `list_files`, `film_export`, `film_render`, `canvas_apply`, `sound_mix` 等）；instructions **2,803 bytes**，SHA-256 `f3429862c7adacbb9027ba61ed7a64254775791e0253e620ad0d3919e5f8e56d`；实际调用 `skill`（`isError=false`，返回 2,803 bytes，哈希同 instructions）——证明不是只启动进程，而是完成了 JSON-RPC 初始化、工具发现与一次真实 tool call。
- DSH 可达（[dsh-mcp-probe.json](../../evidence/v5/phase1/openfilm/dsh-mcp-probe.json)）：lead 安装 MCP bundle 后，会话出现 `mcp__openfilm__*`；调用 `mcp__openfilm__list_files({})` 返回预期错误 **“No project is open yet: `open` one first.”**。这证明挂载后的 server 在应答；没有打开/创建 project，没有写文件、film、render、export 或付费媒体。
- 定级：`overall_status=three_gates_passed_handshake_only`、`invocation_kind=real_openfilm_mcp_jsonrpc_handshake_and_dsh_tool_reachability`；**只能声称握手/发现/挂载可达，不能声称真实剪辑或成片**。如后续要做电影/剪辑，需用户指定项目或明确新项目需求，并再跑真实 `open`/编辑/导出证据。
- 复现：`node tools/v5-openfilm-handshake.mjs`（重写 handshake.json，使用 `npx.cmd -y openfilm@0.6.4 mcp`，需网络/缓存）；DSH 置内调用 `mcp__openfilm__list_files({})` 应返回未开工程错误（或若已有用户工程则按其真实结果）。

## 3. MCP 配置与 live 挂载（供 lead 核对）

- Bundle：`integrations/v5-capabilities/mcp-servers-bundle`，包名 `@armywan/dsh-v5-mcp-servers@1.0.0`，config-only additive patch [cordis.patch.yml](../../integrations/v5-capabilities/mcp-servers-bundle/cordis.patch.yml)。它不替换 `config.servers`，不碰原有 jianying/windows/blender 行。当前 live desktop profile 已链接它（`dependencies["@armywan/dsh-v5-mcp-servers"]="link:E:/ArmyWan/integrations/v5-capabilities/mcp-servers-bundle"`），会话可见 `codebase-memory` 与 `openfilm` 两行。
- 关键注册行（原样摘要）：`armywan-v5-mcp-codebase-memory` → `@deepseek-ai/dsh-mcp-manager/server`，`serverName: codebase-memory`，stdio，`command: C:/Users/<user>/AppData/Local/Programs/codebase-memory-mcp/codebase-memory-mcp.exe`，`cwd: E:/ArmyWan`，启动超时 30,000 ms；`armywan-v5-mcp-openfilm` → 同 name，`serverName: openfilm`，stdio，`command: C:/Program Files/nodejs/npx.cmd`，`args: ['-y','openfilm@0.6.4','mcp']`，`cwd: E:/ArmyWan`，启动超时 120,000 ms。
- 同时 live profile 已链接 `@armywan/dsh-armywan-v5`（35 个 preset 所在的 main bundle）；MCP bundle 的 README 在 [README.md](../../integrations/v5-capabilities/mcp-servers-bundle/README.md)。**Agent-Reach 不是 MCP**：它是本地 CLI + DSH skill（会话技能目录列有 `agent-reach`），不要把 `mcp_mounted=false` 误读为未接入。

## 4. 复现与离线校验

```powershell
cd E:\ArmyWan

# 1) 生成/刷新能力三闸门矩阵（只读 live profile；写 evidence/v5/phase1 下两个 JSON）
node tools/v5-capabilities-status.mjs

# 2) 离线测试（11 项；含生成器动态性夹具、证据哈希/引用/时间戳复核、基线算术、director 7 阶段）
node --test tests/v5-capabilities.test.mjs

# 3) 真实基准与各能力 drill（会重写各自证据；research/handshake 需联网）
node tools/v5-capabilities-benchmark.mjs --iterations 7 --out evidence/v5/phase1/codebase-memory
node tools/v5-research-drill.mjs
node tools/v5-shot-library-drill.mjs
node tools/v5-creator-samples.mjs
node tools/director-drill.mjs --out evidence/v5/phase1/director
node tools/v5-openfilm-handshake.mjs

# 4) 交付总检（含独立扫描 live profile 的能力矩阵）
node tools/check-v5-delivery.mjs
```

**最近一次离线测试结果**（2027-01-01 14:17 +08，全文见 [test-results.txt](../../evidence/v5/phase1/test-results.txt)）：**11 tests / 11 pass / 0 fail**，耗时约 618 ms。测试会用临时 profile 夹具验证生成器不是硬编码：无 bundle 的 profile 不会声称挂载 preset 技能，34/35 个 preset 不算 mounted，缺 Agent-Reach 会话目录则不给挂载。**测试不是 live DSH 的替代**：live 状态由 `tools/v5-capabilities-status.mjs` 只读扫描 + `tools/check-v5-delivery.mjs` 独立重扫。

## 5. 未做 / 边界 / 留给 lead 与用户的事项

1. **剪映升级需用户明确同意**：`get_jianying_state` 报 `runtime_incompatible`（缺 Hub Agent Host）；升级/重装属于会改变用户安装的操作，本次未执行。需 lead 按剪映工具指引取得同意后再升级、重测；在成功前三闸门不得改为 true，状态保持 blocked。
2. **OpenFilm 未开工程**：只做到握手/发现/skill/DSH 可达；没有任何 film、clip、render、export 或付费媒体。若需要成片，需用户给项目或明确新制作需求，并按真实项目再补证据。
3. **shot-library / creator-skills 不是模型产物**：没有真实 LLM 出稿、没有封面 PNG、没有真实视频/音频/转写；所选镜头样例 MP4 未入库。不要用本报告宣称“AI 成片”或“5 个技能已真实生产”。
4. **director 是本地确定性流水线**：无 LLM/付费/外部调用；预览只有 SVG，无 MP4。7 阶段与 kill/resume 恢复已真实执行，但能力边界是“本地编排演示”，不是成片生成。
5. **CBM 索引是快照**：`watch.watched=false`（not_session_project）、1 个模板 parse_unusable、not_indexed 列表截断；仓库改动后需重跑 `node tools/codebase-memory.mjs index`。图路径时间比全仓读慢 3.02×，文件读取少 99.79%——两个数要一起说。
6. **Agent-Reach 渠道不是全绿**：当前 doctor 中 bilibili broken（subtitle 活检查失败），但研究时点 bilibili search/read 成功；其他可选平台 not_added；未登录任何账号、未存 cookie/密钥。重跑 doctor 可能随时间变化；bilibili subtitle 若需登录由用户处理。
7. **本工作流的持久本地变更**：Agent-Reach 1.6.3 的 `uv` 用户级安装；live DSH profile 的两个 `@armywan` bundle 链接由 lead 安装（本工作流仅只读核查与方法/证据生成，未改 profile）；未安装其他全局依赖、未提交凭据、未改现有工具/包/portal/README/package.json。

## 6. 主要文件索引

- 状态与快照：[capabilities-status.json](../../evidence/v5/phase1/capabilities-status.json)、[live-profile-snapshot.json](../../evidence/v5/phase1/mount/live-profile-snapshot.json)
- 生成器与测试：[tools/v5-capabilities-status.mjs](../../tools/v5-capabilities-status.mjs)、[tests/v5-capabilities.test.mjs](../../tests/v5-capabilities.test.mjs)、[test-results.txt](../../evidence/v5/phase1/test-results.txt)
- 各能力入口脚本：[v5-capabilities-benchmark.mjs](../../tools/v5-capabilities-benchmark.mjs)、[v5-research-drill.mjs](../../tools/v5-research-drill.mjs)、[v5-shot-library-drill.mjs](../../tools/v5-shot-library-drill.mjs)、[v5-creator-samples.mjs](../../tools/v5-creator-samples.mjs)、[director-drill.mjs](../../tools/director-drill.mjs)、[v5-openfilm-handshake.mjs](../../tools/v5-openfilm-handshake.mjs)
- 细项报告：[codebase-memory benchmark.json](../../evidence/v5/phase1/codebase-memory/benchmark.json)、[research real-brief.md](../../evidence/v5/phase1/research/real-brief.md)、[shot-library report.md](../../evidence/v5/phase1/shot-library/report.md)、[creator-skills README.md](../../evidence/v5/phase1/creator-skills/README.md)、[director drill-report.json](../../evidence/v5/phase1/director/drill-report.json)、[jianying status.json](../../evidence/v5/phase1/jianying/status.json)、[openfilm handshake.json](../../evidence/v5/phase1/openfilm/handshake.json)
