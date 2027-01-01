# ArmyWan-OS v5 最终报告（以机器台账为准）

> 本报告由 v5 交付台账核对器 `tools/check-v5-delivery.mjs` 的当次读数人工/脚本化汇总而成。
> 机器可读快照：[`docs/v5/delivery-ledger.json`](delivery-ledger.json)；重跑 `npm run v5:check` 会重新核对并刷新它。
> **任何"现状"以重跑后的台账为准**；本报告中的数字是生成时点（`generatedAt` 见台账）的读数。
> v5 **不改变 v3 的放行旗标与历史证据**。
>
> **模型路由修订（2027-01-01 后续）**：创始人批准的
> [`model-routing-plan.md`](model-routing-plan.md) 以 **registry v3** 的层级/分段主备、升级与预算门
> 取代旧 §5.2 固定绑定。当前模型路由的实现、真实试跑读数与**未通过项**以
> [`model-routing-report.md`](model-routing-report.md) 为准；本页 §3 保留的 3/27/5 计数是 Phase 0 时点的
> 历史快照，不再代表当前绑定。总台账的"可试用"结论没有因此被放宽。

## §11 固定格式结论块

```
【结论】可试用（三单技术证据 realPass=3/3，但创始人验收签字 T1/T2/T3 均 PENDING，§10 指标仅 2/6 达标；不满足"可干活"）
对账结果：DSH 与仓库差异 13 项，已收敛 3（D1、D2、D12；按 Phase 0 §8 状态表 ✅ 计数；D3、D8 为部分收敛，D4/D5/D7/D10/D11 仍开放），本机独有档案 0（org/knowledge 已退役，仓库/本机均无副本）
三单结果：T1 技术通过 / 创始人签字 PENDING（草稿 35.3 分钟、总 59.9 分钟；费用 未确认；evidence/v5/T1/）｜ T2 技术通过 / 创始人签字 PENDING（总 16.7 分钟，草稿耗时不可计；费用 未确认；evidence/v5/T2/）｜ T3 技术通过 / 创始人签字 PENDING（草稿 20.7 分钟、总 25 分钟；费用 未确认；evidence/v5/T3/）
未验证项：创始人验收签字（T1/T2/T3 全 PENDING）；DSH 桌面主程序重启后的 GUI 会话（`dsh_restarted=false`；35/35 独立 headless 会话已实测会话挂载 / 按角色选模型 / 技能目录）与 MCP 握手；Qwen 图像/视频真实调用与凭据（审计 D7）；T1 的 Qwen 图像路径（5 次 403，封面为程序化合成）；三单均无创始人数据包（产品事实为假设示例）；三单实际支出金额（均"未确认"）；剪映真机编辑/导出（运行时版本不兼容）；OpenFilm 项目/成片操作（仅握手）；§10 的 30 分钟草稿、首轮 QA 通过、平均返工≤1、成本已知四项；外部发布
仍保持 false 的旗标：production_dispatch_allowed=false、migration_ready=false、external_publish_allowed=false、paid_action_allowed=false、live_profile_switch_allowed=false、founder_signature_verified=false、ui-settings.enabled=false  外部发布：仍为创始人手工
```

**判定规则（检查器实现，不放宽）**：`可干活` 仅当 T1/T2/T3 三单全部 realPass、三单创始人验收签字齐全、§10 指标全部达标且无不变量违规；出现任何真实不变量违规即 `不可干活`；否则只要至少一单 realPass 为 `可试用`，三单全不过为 `不可干活`。三单签字占位文件都是 `PENDING`、签名为 `null`，检查器会拒绝任何把未签状态说成已签的台账。

---

## 1. 怎么复跑、怎么读

```powershell
# 工作目录 E:\ArmyWan
npm run v5:check                                 # 人读摘要 + 检查不变量；不写文件
node tools/check-v5-delivery.mjs --json           # 完整机器 JSON（stdout）
node tools/check-v5-delivery.mjs --write          # 重新生成 docs/v5/delivery-ledger.json 与 evidence/v5/ledger/
node tools/check-v5-delivery.mjs --require-ready  # 只有结论为"可干活"才 exit 0；当前 exit 3
node --test tests/v5-delivery-ledger.test.mjs     # 正/负向回归测试，离线、临时目录
npm test                                          # 全仓测试
```

- 退出码：`0` = 不变量全部通过（**即使结论是可试用/不可干活，只要不是违规**）；`1` = 有不变量违规（伪造签字、缺证据却声称通过、密钥泄漏、台账与当前读数不符等）；`2` = 用法错误；`3` = 加了 `--require-ready` 但结论还不是"可干活"（当前即此）。
- 检查器只读仓库文件 + 只读探查本机 DSH profile（`~/.dsh/profiles/desktop`），不联网、不调用模型、不写 git、不提交。
- 台账含：`generatedAt`、`head`、`audit`、`phases`、`reconciliation`、`capabilityMatrix`、`orders`、`founderAcceptance`、`metrics`、`conclusion`、`gaps`、`violations`、`claims`、`secretScan`、`finalRequirements`、`hashes`（关键文件 sha256）、`fixedOutputBlockHint`。

## 2. 对账结果（审计报告 / audit.json 自校验）

- 检查器校验 `docs/v5/audit.json` 与 `docs/v5/audit-report.md` 的内部一致性：**17/17 项通过**（预设 35、偏差 13、来源/快照插件实例 464/463 合计、报告 35 条预设行与 13 条偏差行、`org/knowledge` 退役且无副本措辞等）。
- 计数：旧预设 **35**，偏差 **13**（D1–D13），上游 8，残留 Skill 7，旧 Skill 59，旧档案 378 文件，来源插件实例 464 / 快照 463。
- `org/knowledge`：`DECLARED_RETIRED_NOT_AUTHORITATIVE_NO_COPY`；仓库副本 `false`、本机副本 `false`、检出文件 0。**不重建、不从旧军团/旧备份复制、旧路径引用全部失效**。首单需由创始人提供真实数据包（见 README「首单数据包」）。
- 收敛口径：按 [`docs/v5/phase0.md`](phase0.md) §8 状态表的"截至 Phase 0"判定（检查器解析该表，不由人或断言生成）：
  - ✅ 已收敛 3：D1、D2、D12；
  - ⚠️ 部分收敛 2：D3、D8；
  - ⛔ 仍开放 5：D4（ui-settings 关闭）、D5（better-sidebar）、D7（Qwen 凭据未验证）、D10（MCP 握手）、D11（旧备份）；
  - — 非任务/维持现状 3：D6、D9、D13；本机独有档案 0。
  - 说明：D10 在 Phase 0 表中列为"握手"仍开放；Phase 1 能力册记录 7 个能力的仓库/DSH 挂载为 true，但真正 MCP 握手只对部分能力做了（openfilm 仅握手、剪映运行时不可用），所以本报告不把 D10 计入"已收敛"。这是两个阶段的记录时点不同，不是账目冲突；详见 §4。
- 证据：`docs/v5/audit-report.md`（348 行）、`docs/v5/audit.json`、`evidence/v5/audit/**`（13/13 在盘）。审计**不修补历史**，只如实登记偏差。

## 3. Phase 0（预设重建、模型绑定、映射表、Qwen 定性、live 安装）

检查器读数：`phase0.ok=true`，`complete=false`（headless 35/35 运行时已实测；当前 DSH 桌面主程序未重启，`dsh_restarted=false`，见下）。

- 35 个预设按源重建：`integrations/dsh-armywan-v5/presets.js`、`cordis.patch.yml`、`roster.json`、`model-router.js`；模型路由 35 行（glm-5.3 ×3、deepseek-v4.1-flash-1214 ×27、qwen3.8-flash ×5）；在岗 10 / 休眠 25；`roles/mapping.md` 35 条；挂载技能 7 个。
- 清理（按 2026-12-26 创始人权益决定的静态文案对齐）：`qwenStopOrders` 156→0、`staleRoots` 149→0、`localToolClaims` 206→0、`oldSkillRefs` 659→0。
- 静态验证 12 项测试 12 pass / 0 fail；`docs/v5/phase0.md`、`evidence/v5/phase0/{presets-build,static-verification,live-mount,runtime-smoke}.json`、`runtime-smoke/records/*.json` 等均在盘。
- **live 安装**：`@armywan/dsh-armywan-v5` 5.0.0-phase0.1 已装入本机 profile（`plugin_manager` application=`applied`，安装文件与源 byte-identical）。只读探查：**35/35 preset 定义**（`roster.json` 等）可在 `node_modules/@armywan/dsh-armywan-v5` 找到；DSH Config 列出 40 条 = 5 内置 + 35 `preset-*`；用户 `cordis.patch.yml` 未被改；`ui-settings` 仍 `enabled:false`；**未重启 DSH**。
- **headless 运行时 smoke 已实测**：在独立 DSH SDK 进程中加载同一 live profile 的已装 bundle，对 **35/35** 预设逐个跑真实小任务。35/35 PASS：会话 header 预设挂载一致、`model/selection` 与绑定模型一致（glm-5.3 ×3 / deepseek-v4.1-flash-1214 ×27 / qwen3.8-flash ×5）、实际技能目录与期望一致（共 7 个自定义技能）；总 291.9 秒、均 8.34 秒（min 6.88 / max 10.30）。因此 `live-mount.json` 的 `session_mounted_with_preset`、`per_preset_model_selection_observed`、`skill_filesystem_listing_observed` 为 true；证据 `evidence/v5/phase0/runtime-smoke.json`（37KB）+ `runtime-smoke/records/` 35 份；检查器新增校验每行模型、技能、记录文件与计数。
- **仍 OPEN（不给 true）**：`mcp_handshake_observed=false`、`qwen_image_video_real_call_observed=false`、**`dsh_restarted=false`**。当前 DSH 桌面主程序未重启，因此 `phase0.complete=false`，gap `PHASE0_DESKTOP_RESTART_UNVERIFIED`；`dispatch_ready` 35/35 仍 false。另记录 `qa_caveats`：少数模型回复把提示词中的 `motion-graphics-packaging`（`presets.js` 仍 7 处旧 prose）或通用技能说成已挂载，实际目录只有 7 个技能；属质量/静态 prose 残余，不能拿自述当挂载证据。
- **Qwen**：只做了按创始人 2026-12-26 权益决策的文案清理；审计 D7 仍 OPEN —— `QWEN_HAPPYWAN_API_KEY` 凭据名/来源未验证、未发起真实 Qwen 图像/视频调用；gap `PHASE0_QWEN_CREDENTIALS_UNVERIFIED`。不要宣称"图像/视频就绪"。
- 注意：三单中 T1/T2 实际能调通 `happywan` 视频模型是运行期事实（见 §6），但这不等于审计 D7 的凭据名与图像路径已验证；两者分别记录，不互相覆盖。
- **后续修订（2027-01-01 16:25 +08:00 起）**：35 个预设已按 `model-registry.yaml` v3 重新生成（20 个职责段、7 个层级），旧 3/27/5 绑定、`dc-12` 旧固定模型与 Qwen 媒体未验证等均已按新契约调整；当前默认映射与真实/受阻试跑见 [`model-routing-report.md`](model-routing-report.md)。本页上文描述的是 Phase 0 当时状态。

## 4. Phase 1（能力三闸矩阵：仓库注册 / DSH 挂载 / 真实调用）

来源：`evidence/v5/phase1/capabilities-status.json`、`docs/v5/phase1.md`。检查器对每条证据路径做存在性核对，并要求 DSH 闸在 **live 支持**（本机 profile 实查）与 `claimed` 同时成立时才为 true；真实调用闸必须有非否定的调用类型/证据。

| 能力 | 仓库注册 | DSH 挂载 | 真实调用 | 三闸 | 说明 / 保留 |
|---|---|---|---|---|---|
| codebase-memory | true | true | true | ✅ | 真实本地 CBM CLI 查询、trace、benchmark |
| Agent-Reach | true | true | true | ✅ | 真实本地 Agent-Reach CLI + web_search/fetch 样本 |
| shot-library | true | true | true | ✅ | 库内确定性选镜（6 张卡命中）；非模型生成镜头，样例视频未入仓 |
| creator-skills | true | true | true | ✅ | 确定性本地 fixture 遵循各 SKILL.md 契约；非 LLM/媒体输出；真实封面图/音频转字幕在本机受限 |
| director-pipeline | true | true | true | ✅ | 本地 SVG 预览；无 MP4 导出、无 LLM/付费/外部调用 |
| jianying（剪映） | true | true | **false** | ❌ | 运行时版本不兼容（11.9.7.14887 缺 Hub Agent Host，需用户确认升级）；**没有做剪映项目/编辑/导出** |
| openfilm | true | true | true | ✅（仅握手） | 只做了 MCP 握手/发现/DSH 工具可达；**没有开项目、没有成片/编辑/导出/付费媒体** |

- 7 个能力仓库注册、DSH 挂载均为 true；**6/7 三闸齐**；`jianying` 的 realInvocation 为 false（不是隐藏而是显式阻塞）。
- OpenFilm 的"真实调用"严格限定为锁版连通一次（握手），不构成成片能力证明；T1–T3 均未使用 OpenFilm。
- 检查器输出 `capabilityMatrix`（含 `repoRegistered/dshMounted/realInvocation/gates/overall/caveats`）供复核；任何把 jianying 写成 true 的台账都会被拒绝。

## 5. Phase 2（Portal / Steward 双入口同一单）

- `docs/v5/phase2.md`、`apps/portal/index.mjs`、`apps/steward/v5-chat.mjs`、`tests/v5-portal.test.mjs` 及 v5 模块在盘；`evidence/v5/phase2/**` 共 500 文件（20 个 JSON，含截图 `portal-task.png`、`steward-task.png`、`screens.json`、`live-e2e-summary.json` 等）。
- 实测（Phase 2 证据）：`npm start` → `http://127.0.0.1:4318/`（默认 `#desk`），Portal 建单 / 管家对话建单均落到同一工单库/同一张单；审批、唤醒、交付、批注修订、验收均在工作单上进行。
- 说明：Portal 上 **没有独立的数据包上传/登记页**，只有「补充条件（可选）」里的「创始人数据包」「创始人验收」文本框；`#legion` 展示 35 个预设（全部/在岗/已唤醒/休眠）并可带理由唤醒；`#desk` 不选角色，负责人来自任务族模板。README 已按实际 UI 写。
- 检查器对 Phase 2 只验文件/结构/证据 JSON 存在与关键通过标记；**不重跑全部 UI 测试**（重跑见 `npm test`）。README 的说明与页面实态一致，无"数据包页面"虚构。

## 6. 三单结果（真实执行证据）

> `realPass=true` 是检查器对"工单证据、产物存在/非空/签名、QA、引用覆盖、来源/归属"的技术核对结论。**它不等于创始人验收，也不等于可干活**。三单验收签字文件均为 `status=PENDING`、`signature=null`。

| 单 | order_id | 来源 | 产物/证据 | 草稿→总耗时 | 返工 | 技术结论 | 创始人 |
|---|---|---|---|---|---|---|---|
| T1 | `ORD-V5-T1-20270101-MOONLIT-HUG` | Agent Teams lead 的 T1 brief（`source=chat`；`original_words` 为 lead 原话） | `deliverables/v5/T1/`（15s 竖屏短片 1080×1920/24fps、封面、脚本、分镜、SRT/VTT、QA 报告）；`evidence/v5/T1/` 55 文件 | 35.3 → 59.9 分钟 | 1 | realPass；QA PASS（attempt 2；attempt 1 字幕/语音覆盖 0.7261<0.9 失败，补齐 6 段后 attempt 2 过；pre 7/7、post 16/16、语音覆盖 0.9979、字幕覆盖 0.9993） | PENDING |
| T2 | `V5-20270101-135705-72ce0c` | 真实 Portal HTTP API 建单（`source=portal`；POST 201，GET 回读 200） | `deliverables/v5/T2/`（正文、6 张 1080×1440 图、contact sheet、`layout/preview.html`）；`evidence/v5/T2/` 110 文件 | 不可计 → 16.7 分钟 | 2 轮内容修订（+3 轮版式 QA） | realPass；`awaiting_acceptance` 批次快照 25 产物；合规 4 次（主 PASS 0 BLOCK、2 个敏感变体、1 负控 BLOCK）；引用覆盖 100% | PENDING |
| T3 | `T3-2027-01-budget` | Agent Teams 派单（`source=agent_team`；**非 Portal、非创始人直接建单**） | `deliverables/v5/T3/`（报告可复核、模型 23 个文件、verify 可跑）；`evidence/v5/T3/` 29 文件 | 20.7 → 25 分钟 | 3 | realPass；`verify` 结果与 23 tests/0 fail 记录；30/30 claims 可追溯、8/8 来源、覆盖 100% | PENDING |

- **费用**：三单 `cost.status` 均为 **`未确认`**、`actual_usd=null`（拿不到真实账单只写未确认）。T1/T2 观察到 `happywan` 视频生成成功回执（T1 4 条、T2 4 条）但无计费/余额证据；T2 的 0.6–2.4 USD 是政策区间估算，不是报价或支出；T1 封面为程序化合成（Qwen 图像 5×403 未成功）；T3 未调用付费 API，报告里的 $138.25/月 是假设测算，不是本单花费。
- **T1 真实 vs 合成**：`realVsSynthetic.label=SYNTHETIC_PRODUCTION + HYPOTHESIS_DRAFT`。真实：47 次工具调用（含 4 条 `happywan` 生成的 AI 视频底片、edge-tts TTS 31 次合成、ffmpeg/Pillow/numpy 合成与对齐、仓库 QA 引擎实跑）；合成：AI 视频、程序化画面/封面、TTS 配音；假设：产品名/规格/卖点/部分时长数值为假设并在片中声明（`hypothesis=16`，引用 34/34）。无创始人数据包。
- **T2 真实 vs 合成**：真实：Portal 工单创建/审批/唤醒、4 次 `qwen_video_generate happywan`、ffmpeg 抽 6 帧、Pillow 排版合成 6 张最终图（1080×1440）+ 3×2 contact sheet、合规与 claims 脚本；合成/假设：产品「睡前关机仪式」是假设示例（无创始人数据包），6 张图中的"画面"来自 AI 生成视频帧，不是实拍或真实用户证言；`founder_annotation_rounds=0`；未发布。
- **T3 真实 vs 合成**：真实：Agent Teams 执行、模型脚本实算、`verify` 与 23 个测试、30 条 claim 溯源到真实来源快照（8/8 sources）；假设：预算模型本身为假设驱动（非真实企业预算/报价）；未调用付费 API。
- **口径提醒（必须与签字一起看）**：
  - 三单虽真实执行，但**建单发起者均为 v5 团队/代理**（T1=T1 brief、T2=代理调 Portal API、T3=Agent Teams 派单），**不是创始人本人亲自在客户端/Portal 输入**；这层"创始人下单"未被验证，不应写成"三单均由创始人下达"。
  - T2 的 `draft_ready_at` 早于工单 `order_created_at`（复用了此前已产出的稿件），所以检查器把它的草稿耗时记为 `null`，不计入 30 分钟指标；`totalMin` 按建单→完成记录。T1/T2/T3 的计时均来自各自时间戳（T1/T2 起始时间与 T3 起始时间不同阶段），不构成端到端统一 SLA 证明。
  - T3 的 `timeline.started_local` 早于跨单 T3 报告等后续状态；以其 order-record 为准。

## 7. §10 指标核对（检查器从三单字段计算，不手填）

| 指标 | 要求 | 实测 | 结果 |
|---|---|---|---|
| 草稿 ≤30 分钟 | 3 单 | 已知 2 单中 1 单（T1 35.3 分钟；T2 复用未计；T3 20.7 分钟） | ❌ 未达标（1/3 known） |
| 交付 ≤4 小时 | 3 单 | 3/3（59.9 / 16.7 / 25 分钟） | ✅ |
| 首轮 QA 至少 2/3 | 3 单 | 0/3（返工 1 / 2 / 3，均非首轮通过） | ❌ |
| 平均返工 ≤1 | 3 单 | 平均 2（(1+2+3)/3） | ❌ |
| 引用覆盖 100% | 3 单 | 3/3 | ✅ |
| 成本已知且在预算内 | 3 单 | 0/3（均"未确认"） | ❌ |

`metrics.met=false`（2/6）。即使三单技术过关，**未达 §10 指标同样阻止"可干活"**。

## 8. 仍保持 false 的旗标与最终要求检查器

- `node tools/check-final-requirements.mjs`：`configuration_valid=true`、`ready=false`、`verdict=BLOCKED`、`invariantErrors=0`、exit 0；`--require-ready` 模式 exit 1（检查器实际跑出，未改其口径/阈值）。blockers：`CONTENT_BLOCKED_KNOWLEDGE_MISSING`、`PLATFORMS_NOT_VALIDATED_IN_STAGING_6`、`PLATFORM_ACCOUNTS_NOT_VALIDATED_6`、`PLATFORM_ACCOUNTS_NOT_COLLECTED`。
- 保持 false 的 release 旗标：`production_dispatch_allowed`、`migration_ready`、`external_publish_allowed`、`paid_action_allowed`、`live_profile_switch_allowed`；另 `founder_signature_verified=false`。`ui-settings.enabled` 仍 false（审计 D4）。
- **外部发布：仍为创始人手工。** v5 没有任何自动对外发布；T2 未发布，T1/T3 未发布，`external_publish_allowed=false`。
- **干净克隆复测**（[`evidence/v5/clean-clone/summary.json`](../evidence/v5/clean-clone/summary.json)，克隆于 `3ffd9519e50e64c988af3469cf8b4a6d1d11b469`）：`npm ci` exit 0；`npm test` **286 pass / 2 skipped / 0 fail**（288 项中 2 项因干净 clone 没有本机可选 `var/upstream/video-shotcraft` 等上游副本而 skip；主工作区同一源码 **288/288 pass**）；`npm run verify` **18/18 pass**；`node tools/check-final-requirements.mjs` exit 0（`configuration_valid=true, ready=false, verdict=BLOCKED`，四个 blockers 同 §8）。GitHub Actions `verify` run `53107374088`（同一 `3ffd951`）success。`npm run v5:check` 需本地未入库的 `deliverables/v5`，按 runbook 在完整工作目录运行，不作为 clone 的通过条件。
- **可复现性修复**：首版 v5 提交 `93ed636` 的 clone 暴露了换行（research raw stdout 的 CRLF vs clone LF）与绝对根路径（bundle 的 file URL / skill mounts / roster）两类差异；`8631e24` 让 `build_presets --check`、`build_roster --check` 与 `tests/v5-presets.test.mjs` 能识别纯 relocation，`3ffd951` 把 5 个 research raw 统一为 LF 并更新 manifest 的 raw sha256。`3ffd951` 即本次 clone 与 CI 的绿色提交；在真实安装到新路径前仍应按 runbook 重建 bundle。

## 9. 未验证项（逐项，不写"无"）

1. **创始人验收签字**：T1、T2、T3 `founder-acceptance.json` 均 `status=PENDING`、`signature=null`、未调用接受接口；检查器 `founderAcceptance.overall=PENDING`。
2. **DSH 桌面主程序重启后的 GUI 会话（与 MCP 握手）**：预设已装且 Config 可见；独立 DSH SDK headless 进程对 35/35 预设逐个完成真实小任务，会话挂载、模型路由、技能目录均已实测（`evidence/v5/phase0/runtime-smoke.json`）。但**当前 DSH 桌面主程序没有重启**（`dsh_restarted=false`），所以不把它称为桌面重启验收；MCP 握手仍未测。
3. **Qwen 图像/视频凭据与真实调用（审计 D7）**：凭据引用名/来源未验证；无真实 Qwen 图像/视频调用。T1 的 Qwen 图像 5×403（未成功）；T1/T2 成功的 `happywan` 视频是工具侧回执，不解决 D7 的凭据与图像就绪判断。
4. **真实数据包**：三单均无创始人数据包（`org/knowledge` 已退役且无副本）；T1/T2 产品为假设示例，T3 预算测算为假设；不得作为真实商品推荐/商业结论。
5. **实际费用**：三单均"未确认"；无账单、扣费或余额证据；不可声称成本已知或预算内。
6. **剪映**：运行时版本不兼容（11.9.7.14887，缺 Hub Agent Host，升级需用户明确同意）；没有做项目/编辑/导出。
7. **OpenFilm**：仅 MCP 握手/工具可达；没有项目、成片、导出或付费调用。
8. **§10 四项指标**：30 分钟草稿、首轮 QA 通过 ≥2/3、平均返工 ≤1、成本已知——未达标/不可验证。
9. **创始人亲手建单**：三单来源均为团队/代理（见 §6）；没有创始人本人在 Portal/客户端操作的证据。
10. **外部发布/平台账号**：外部发布保持手工；平台账号未验证（最终要求 blockers 明列）。
11. **UI 端到端重跑**：检查器只做证据/结构核对；全量 UI 测试需 `npm test`（本报告仅记录检查器读数，不替代重跑）。
12. **T3 来源覆盖**：T3 为 Agent Teams 派单而非 Portal；T3 的"真实订单"地位依赖 lead 的授权，但在证据口径上非 Portal 单。
13. **预设回复质量与旧 prose 残余**：少数小任务回复把 `presets.js` 提示词里的旧技能名 `motion-graphics-packaging`（仍 7 处）或通用技能（如 `diagnose-windows-sandbox-acl`）说成自己已挂载，与实际技能目录不符；`qa_caveats` 已逐条记入 `runtime-smoke.json`。挂载成立看目录/会话证据，不采信模型自述；该批小任务不能作为交付质量证明。

## 10. 证据索引

- 需求与审计：[`docs/v5/requirements-v5.md`](requirements-v5.md)、[`docs/v5/audit-report.md`](audit-report.md)、[`docs/v5/audit.json`](audit.json)、`evidence/v5/audit/**`
- Phase 0：[`docs/v5/phase0.md`](phase0.md)、`evidence/v5/phase0/{presets-build,static-verification,live-mount,runtime-smoke,presets-rebuild,registry-sync}.json`、`runtime-smoke/records/`、`build-checks.log`、`node-test.log`；产物 `integrations/dsh-armywan-v5/`、`roles/mapping.md`
- Phase 1：[`docs/v5/phase1.md`](phase1.md)、`evidence/v5/phase1/capabilities-status.json`、`integrations/v5-capabilities/`
- Phase 2：[`docs/v5/phase2.md`](phase2.md)、`evidence/v5/phase2/**`、`apps/portal/`、`apps/steward/v5-chat.mjs`、`tests/v5-portal*.test.mjs`
- 三单：[`docs/v5/T1.md`](T1.md)、[`docs/v5/T2.md`](T2.md)、[`docs/v5/T3.md`](T3.md)；`evidence/v5/T1|T2|T3/`；`deliverables/v5/T1|T2|T3/`
- 台账：[`docs/v5/delivery-ledger.json`](delivery-ledger.json)、`evidence/v5/ledger/`（最近运行输出/历史快照）；校验器 `tools/check-v5-delivery.mjs`；测试 `tests/v5-delivery-ledger.test.mjs`
- 模型路由专项：[`docs/v5/model-routing-plan.md`](model-routing-plan.md)、[`docs/v5/model-routing-report.md`](model-routing-report.md)、[`docs/v5/routing-registry.md`](routing-registry.md)、[`docs/v5/routing-trials.md`](routing-trials.md)、[`docs/v5/routing-billing.md`](routing-billing.md)、[`docs/v5/routing-portal.md`](routing-portal.md)、[`docs/v5/routing-provider-onboarding.md`](routing-provider-onboarding.md)；`evidence/v5/routing/**`
- 使用与排障：[`README.md`](../../README.md)「ArmyWan-OS v5：如何下达第一个任务」、[`docs/v5/troubleshooting.md`](troubleshooting.md)、[`docs/v5/runbook.md`](runbook.md)

## 11. 建议给创始人的一句话

v5 的三单**真实执行**已走通（T1 短片、T2 双入口真实 Portal 单、T3 预算单），技术证据齐全，可以按 `README` 试用；但**三单验收都还没签字、成本都还未知、§10 指标只达标 2/6**，所以当前只能写 **可试用**，不能写"可干活"。35/35 预设已在独立 DSH SDK headless 进程中逐个实测，但**当前 DSH 桌面主程序未重启、MCP 握手与 Qwen 图像/视频真调用仍未验证**。请创始人按 `evidence/v5/T*/founder-acceptance.json` 对应的验收清单逐单签字，补真实数据包/账单，并在重启 DSH 桌面后复核 GUI 会话与 Qwen 路径，再让台账重新判定。
