# v5 Phase 2 — 双入口统一工单 + 升级版门户

> 状态：**已实现并通过现场验证**（2027-01-01，owner：v5-portal / task-10）
> 范围：`apps/portal/**`、`apps/steward/**`、`portal/**`、`index.html`、`tests/v5-*.test.mjs`、`docs/v5/phase2.md`、`evidence/v5/phase2/**`
> 未改动：README、package.json、tools/verify、skills、roles/mapping、presets 等其他人的文件；原有门户路由、`/api/state`、`/api/work-orders`、旧页面与旧测试全部保留。

---

## 0. 一分钟看懂

| 入口 | 地址 | 说明 |
|---|---|---|
| 门户 · 一句话任务台 | <http://127.0.0.1:4318/#desk> | 一句话需求 → 自动识别任务族 → 立刻建单；展开「补充条件（可选）」填平台/产品/交付/时间等 |
| 门户 · 工作单 | `http://127.0.0.1:4318/#task/<order-id>` | 计划与预算、交付物、批注→v2、验收、成本/耗时/证据、阻塞原因、同单链接、活动记录 |
| 门户 · 军团 | <http://127.0.0.1:4318/#legion> | 35 个预设岗位（值守/模型/技能/MCP/在办单），休眠岗位唤醒需填理由 + 勾选确认，并记审批台账 |
| 门户 · 设置 | <http://127.0.0.1:4318/#settings> | 预算上限、模型绑定、MCP 真实状态（实时探测）、工作台偏好；内联 `ui-settings` 指引 |
| 门户 · 交付 | <http://127.0.0.1:4318/#delivery> | 「创始人交付」与「内部台账」两层分离，不混排 |
| 管家对话 | <http://127.0.0.1:4318/steward> | 与门户**同一张工单、同一个存储**；聊天里下单，门户里可见可批；门户下单，管家线程里也在 |

同一张工单两个入口（本机 4318 现场演示单）：

- 门户来源（已完成 v2，1 条批注→修订）：`V5-20270101-135811-5ea228` — 周末慢启动｜小红书图文种草（双入口演示单）
  - 门户：<http://127.0.0.1:4318/#task/V5-20270101-135811-5ea228>
  - 管家：<http://127.0.0.1:4318/steward#V5-20270101-135811-5ea228>
- 管家对话来源（待批准计划与预算）：`V5-20270101-135811-4ea0b5` — 差旅报销与发票对账（管家入口演示单）
  - 两个入口同一 id：`/#task/<id>` 与 `/steward#<id>`
- 第三方（T2）经门户 API 创建的实单：`V5-20270101-135705-72ce0c` — 睡前关机仪式｜把手机放远，抱一会儿（`source=portal`，`task_family=content`，15 个交付物；验证时 `awaiting_acceptance` v1）
  - 门户：<http://127.0.0.1:4318/#task/V5-20270101-135705-72ce0c>
  - 管家：<http://127.0.0.1:4318/steward#V5-20270101-135705-72ce0c>

> 以上现场单保存在 `var/v5/`（本地演示数据，重启不丢）；若在别的机器/目录重跑，id 与时间会不同，但流程一致。

---

## 1. 对照 task-10 的实现清单

| 要求 | 落点 |
|---|---|
| 1. 门户与管家对话共用一套工单存储；`source: chat｜portal`、原话、计划、状态、交付物、成本、验收、证据 | `apps/portal/v5-store.mjs`（单一 store，`var/v5`）；`source` 由入口决定，客户端改不了（门户 POST 强制 `portal`，管家 POST/CLI 写 `chat`）；原话在 `intent`，`original_words` 视图由 store 给出 |
| 2. 通用九大任务族（不只视频）；首页即任务台：一句话 + 可选补充字段 + 最近工单 + 待你确认；不强制视频模板字段 | `apps/portal/v5-model.mjs` 的 `TASK_FAMILIES`（9 族，见 §3）；`#desk` 仅一个必填「一句话需求」，其余在「补充条件（可选）」折叠区；`intent` 关键词/`task_family` 自动识别，未知族报 `UNKNOWN_TASK_FAMILY` 而不是套视频模板 |
| 3. 任务页：状态流、计划、按步交付物预览、批注→v2、成本/耗时/证据、阻塞原因 | `portal/v5.js` `renderTask()`；`#task/<id>`；见 §5 |
| 4. 军团页：从 roles/mapping/roster 读 35 个预设，值守/模型/技能/MCP/唤醒审批并记台账 | `apps/portal/v5-legion.mjs` + `portal/v5.js` `renderLegion()` + `roster.json`；`POST /api/v5/legion/presets/<id>/wake`（需 ≥4 字理由 + `confirm:true`）写入 `var/v5/legion-ledger.jsonl` |
| 5. 设置页：模型绑定、MCP 真实状态、预算上限、`ui-settings` 指引 | `settings` 对象 + `v5-capabilities.mjs` 实时探测 + `GET/PUT /api/v5/settings`、`POST /api/v5/settings/reset`；见 §5.4 |
| 6. 交付页：创始人结果 vs 内部台账分离 | `deliveryView()`；`#delivery` 两个页签「创始人交付 / 内部台账」；接口 `GET /api/v5/delivery` 两层字段互不放行（创始人层不含 order_id/成本/哈希/活动；台账层含 sha256/成本/活动） |
| 7. 共享协议：聊天来源单在门户可见，门户来源单在管家线程/状态可见；提供 demo 命令与同一 id 证据 | `POST /api/v5/steward/orders`、`apps/steward/v5-chat.mjs` 与门户共用 store；`evidence/v5/phase2/run-live-e2e.mjs` 现场跑通「两张单 × 两个入口」；证据见 §7 |

---

## 2. 共用存储与工单协议

- 目录：`var/v5/`（`ARMYWAN_V5_DIR` 可覆盖；测试用临时目录，不污染现场数据）
  - `orders/<order-id>.json` — 一张单的完整记录（含 `activity` 活动日志）
  - `artifacts/<order-id>/<artifact-id>.<ext>` — 交付物字节；记录里保存 sha256、大小、MIME、标题、步号、版本
  - `legion.json`、`legion-ledger.jsonl` — 岗位值守覆盖与唤醒审批台账
- 两个入口只写同一 store：
  - 门户：`/api/v5/orders`（`POST` 强制 `source:'portal'`，`by:'founder'`）
  - 管家对话：`/api/v5/steward/orders`（`POST` 强制 `source:'chat'`，`by:'steward'`）；CLI `apps/steward/v5-chat.mjs order …` 走 store 的 `createOrder(..., source:'chat')`
  - 读：`/api/v5/state` 同时返回 `orders`（门户视图）、`steward`（管家会话）、`legion`、`settings`、`capabilities`、`delivery`；`/api/v5/steward/state` 只返回管家视图，且含全部门户单
- 工单主要字段（`GET /api/v5/orders/<id>` 的 `order`）：
  `id, short_code, source (portal|chat), created_at, updated_at, closed_at, status, title, intent, task_family, task_family_label, family_detected, fields[], plan{template,steps[],eta,approved…}, budget{currency,cap_cny,estimate,approved,actual,status,reason}, approvals[], wake_needed[], blockers[], artifacts[], review{round,status,annotations,versions,accepted}, current_version, timing, activity[], delivery_note, cost_entries[], source_detail, display{source_label,family_label,status_label}, next_action, available_actions[], views{portal,steward,order_id,same_order_id}, counts`
  - `views.portal = "/#task/<id>"`，`views.steward = "/steward#<id>"`，`views.same_order_id = true`（两个入口指向同一 id）
- 状态机（`status`）：
  `awaiting_plan_approval` →（批准计划与预算）→ `in_progress`（或 `awaiting_wake`，需先唤醒休眠岗位）→ 交付 v1 → `awaiting_acceptance` →（批注）→ `changes_requested` → 交付 v2 → `awaiting_acceptance` →（验收）→ `completed`；随时可 `blocked`（带 `blockers[].reason`，可 `unblock`）；计划可被 `reject-plan` → `plan_rejected`。
  - `plan` 为 4 步（s1..s4），按任务族不同标题/产出；无价目登记的步骤 `unpriced`，批准时必须显式 `allow_unpriced:true`，超出单笔上限需 `allow_over_cap:true`，否则 409。

---

## 3. 九大任务族与可选字段

`GET /api/v5/state` → `families`（`id=label`）：

| id | 标签 |
|---|---|
| `content` | 内容生产 |
| `research` | 调研取证 |
| `product_brand` | 产品与品牌 |
| `finance` | 经营财务 |
| `ecommerce` | 电商运营 |
| `acquisition` | 获客增长 |
| `delivery` | 交付与验收 |
| `engineering` | 研发与自动化 |
| `people` | 人事与行政 |

- 识别：`POST /api/v5/orders` 可省略 `task_family`：按 `intent`/`title` 关键词+标签自动判断（`family_detected` 记录是否自动）；也可显式传 `task_family`（id 或中文标签，如 `content` / `内容生产` / `图文种草` 这类关键词别名）。显式传了无法识别的值 → HTTP 400 `UNKNOWN_TASK_FAMILY`，不会静默套默认族。
- `optional_fields`（首页「补充条件（可选）」）：`product 产品/对象`、`platform 平台/渠道`、`deliverable 期望交付`、`due 期望时间`、`constraints 约束/口径`、`reference 参考/素材`、`founder_data_pack 创始人数据包`、`founder_acceptance 创始人验收`。全部可选；首页不强制填写。

---

## 4. HTTP API 一览（全部本机 4318，JSON）

读：`GET`，无需鉴权。写：`POST/PUT`，必须带与页面同源的 `Origin: http://127.0.0.1:4318` 且带 `X-Armywan-CSRF: <csrfToken>`（`csrfToken` 来自 `GET /api/v5/state` 或 `GET /api/state`；不通过返回 403 `ORIGIN_REJECTED` / `CSRF_TOKEN_REJECTED` / `CROSS_SITE_REJECTED`）。

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/v5/state` | 全量门户状态：`csrfToken, families, optional_fields, orders, steward, legion, settings, capabilities, delivery, generated_at` |
| GET | `/api/v5/orders` | `{orders:[…]}`（门户视图，含全部来源） |
| POST | `/api/v5/orders` | 门户建单（`source=portal`）：`{intent, title?, task_family?, quick?, fields?:{key:value}, …}` → 201 `{order, views}`，初始 `awaiting_plan_approval` |
| GET | `/api/v5/orders/<id>` | `{order, views}` |
| POST | `/api/v5/orders/<id>/approve-plan` | 批准计划与预算：`{allow_unpriced?:true, allow_over_cap?:true, note?}`；未定价步骤/超上限时缺对应开关 → 409；可能返回 `wake`/`wake_needed` |
| POST | `/api/v5/orders/<id>/reject-plan` | 退回计划 |
| POST | `/api/v5/orders/<id>/annotate` | 留批注：`{note, artifact_id?, quote?}` → `changes_requested`，下一版交付后批注标「已修订」 |
| POST | `/api/v5/orders/<id>/accept` | 验收：`{version, note?}`，把当前版本放进创始人交付 → `completed` |
| POST | `/api/v5/orders/<id>/record-cost` | 登记实际花费：`{mode:'recorded', cny, note}` 或 `{mode:'unknown', note}` |
| POST | `/api/v5/orders/<id>/resolve-budget` | 处理预算冻结/超支：批准超支或调整上限 |
| POST | `/api/v5/orders/<id>/unblock` | 解除阻塞（需 `note`/理由） |
| POST | `/api/v5/orders/<id>/steps/<step>/start` | 将步骤标为进行中（可选） |
| GET | `/api/v5/orders/<id>/artifacts/<aid>/raw` | 交付物字节（`?download=1` 触发下载；html/svg 加 sandbox CSP）；交付物预览用 `<details data-v5-preview>` 同 URL 取文本 |
| GET | `/api/v5/steward/state` | `{steward:{orders, threads, timeline, …}}`（管家视图含全部门户单） |
| GET/POST | `/api/v5/steward/orders` | 管家对话建单（`source=chat`），返回 `{order, views, steward}` |
| GET | `/api/v5/legion` | `{legion:{counts,presets[35],wakes,ledger,pending_orders,…}}` |
| POST | `/api/v5/legion/presets/<presetId>/wake` | 唤醒休眠岗位：`{reason(≥4字), confirm:true}`；写 `legion-ledger.jsonl` |
| POST | `/api/v5/legion/presets/<presetId>/sleep` | 休眠已唤醒岗位 |
| GET/PUT | `/api/v5/settings` | 读/改设置；`PUT` 只接受 `budget{per_order_cap_cny, warning_ratio}` 与 `ui{guidance, desk_density, show_optional_fields, default_family}`（`model_bindings` 由 roster 派生，只读展示） |
| POST | `/api/v5/settings/reset` | 重置设置为默认（需 `{confirmed:true}`；台账保留） |
| GET | `/api/v5/delivery` | `{delivery:{founder, ledger}}` 两层 |

### 4.1 给 T2 / 外部脚本：通过门户下一张单

方式 A（推荐）：浏览器打开 <http://127.0.0.1:4318/#desk>，在「一句话需求」写原话（例：`睡前把手机放远一点，抱一会儿。给我做一组小红书图文`），点「补充条件（可选）」可按需填平台/产品/交付，点 **「交给管家 →」**。新单立刻出现在「WORK ORDERS」和「WAITING ON YOU · 待批准」，点进 `/#task/<id>` 点「批准计划与预算」即可开工。

方式 B（脚本，T2 实际用的路径）：`POST /api/v5/orders`。CSRF 是**会话级**的：先 GET 状态拿 token，再带两个头 POST。PowerShell 7：

```powershell
$base = 'http://127.0.0.1:4318'
$s = Invoke-RestMethod "$base/api/v5/state"
$headers = @{ 'X-Armywan-CSRF' = $s.csrfToken; 'Origin' = $base }
$body = @{
  intent = '睡前把手机放远一点，抱一会儿。给我做一组小红书图文，讲清楚「为什么睡前要关机」。'   # 原话，必填
  title  = '睡前关机仪式｜把手机放远，抱一会儿'                                              # 可选
  task_family = '图文种草'                                                             # 可选；不传自动识别，中文标签/关键词也可以
  quick = $true
  fields = @{ platform = '小红书'; product = '月光睡眠抱枕 Moonlit Hug（示例）'; deliverable = '标题 + 正文 + 6 张图' }
} | ConvertTo-Json -Depth 5
$r = Invoke-RestMethod -Method Post "$base/api/v5/orders" -Headers $headers -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json; charset=utf-8'
$id = $r.order.id            # 形如 V5-20270101-135705-72ce0c
"http://127.0.0.1:4318/#task/$id"
"http://127.0.0.1:4318/steward#$id"
```

注意：`source` **不用也不能**由调用方指定——门户接口一律 `portal`；想演示「管家对话来源」用 `POST /api/v5/steward/orders`（同样要 CSRF/Origin）或 CLI `node apps/steward/v5-chat.mjs order --intent "…"`（`source=chat`）。

之后由管家（或你代管家的脚本）继续：
1. `POST /api/v5/orders/<id>/approve-plan` body `{"allow_unpriced":true,"allow_over_cap":true}`（无价目步骤必须显式允许；返回里若 `wake_needed` 非空，先在 `/#legion` 点唤醒）。现场演示的两张单在批准时均无需唤醒。
2. 按 `plan.steps[].id`（s1..s4）交付：CLI `node apps/steward/v5-chat.mjs deliver --order <id> --step s1 --title "…" --file <绝对路径> [--kind markdown|image|html|pdf|json|table|text|other] [--note "…"] [--summary "版本说明"]`（4 步全部交付后进入 `awaiting_acceptance`，`current_version=1`）。
3. 创始人/代理在 `/#task/<id>` 留批注（`POST …/annotate`：`{artifact_id?, quote?, note}`）→ `changes_requested`；管家对第 2 步等重新 `deliver … --summary "回应批注…"` → `current_version=2`，批注标「已修订」。
4. `POST /api/v5/orders/<id>/accept` body `{"version":2,"note":"…"}` → `completed`；`/#delivery` 的「创始人交付」立即出现结果文件，台账同步。

---

## 5. 页面（`portal/v5.js` + `portal/v5.css`，无任何外部前端依赖/构建）

路由由 `portal.js` 的 `handleRoute()` 先交给 `portal/v5.js` 的 `route(hash)`；v5 不认识的 hash（`#home`、`#config`、`#corps`、`#dsh`、`#deliverables`、`#assets`、`#guide` 等旧路由）原样落回旧 `portal.js`。`index.html` 只新增了 5 个 `<section class="view v5">` 占位（`view-desk/task/legion/settings/delivery`）并引入 `portal/v5.js`、`portal/v5.css`；旧 DOM/旧 id/旧脚本未动。

### 5.1 `#desk` — 一句话任务台（首页）

- 顶部 hero：「把想法说出来，剩下的交给管家。」+ 一个必填 `textarea`（一句话需求）+ 折叠的「补充条件（可选）」（8 个可选字段，均为选填，不强制视频模板）。
- 「交给管家 →」按钮：先看计划与预算，批准后才开工（初始 `awaiting_plan_approval`）；前端带 CSRF 同源 POST `/api/v5/orders`。
- 3 个示例 chips（点击填入）。下方：**WORK ORDERS · 工作单**（筛选 tab：全部 / 待批准 / 进行中 / 待验收 / 阻塞 / 已完成；卡片显示状态、来源、任务族、进度 n/4 步、版本 vN、耗时）；右侧 **WAITING ON YOU · 需要你确认**（待批计划、待验收）+ 快捷入口（军团 35 预设、交付、设置、管家对话）。
- 新单创建成功后直接跳到 `/#task/<id>` 并提示下一步。

### 5.2 `#task/<id>` — 工作单

- Hero：标题、状态徽章、来源（门户工作台 / 管家对话）、任务族、创建/更新时间、单号；按钮「刷新这张单」「在管家对话里看 →」「在交付页看结果 →」。
- **NEXT ACTION** 卡：当前状态该谁做什么（待批准→去批准计划与预算；待验收→去看交付物并验收；已完成→已归档）。
- **PLAN & BUDGET**：每步标题/岗位/预计耗时/交付物；总预计周期（如 `32–66 分钟`）、预算上限（`¥20`）、批准记录；待批时可改预算/是否允许未定价步骤并「批准计划与预算」或「退回计划」；阻塞时显示 `blockers[].reason` 与「解除阻塞」表单。
- **REVIEW & VERSIONS**：版本条（v1…当前/已验收）；交付物按步分组——标题、文件大小、类型、版本、预览（markdown/文本内联预览；图片/HTML/PDF 提供打开/下载链接）、sha256 摘要；**批注表单**（选交付物、引用原句、批注内容）→ 下一版；**验收表单**（勾选确认 + 可选备注）。徽章随状态变：`待验收 vN` / `待按批注修订 vN` / `已验收 vN`。
- **EVIDENCE**：每个交付物的 sha256、大小、交付时间。
- **COST & TIME**：预计耗时、预算/实际花费表（`cost_entries`）、「登记实际花费」表单（已确认金额 / 未确认）。
- **SAME ORDER · SAME STORY**：同一 id 的门户/管家两个链接 + 复制按钮；**FOR THE STEWARD**：下一步给管家的 CLI 命令（`show --order <id>` 等）；**活动记录**时间线。

### 5.3 `#legion` — 军团（35 个预设岗位）

- 数据源：`integrations/dsh-armywan-v5/roster.json`（由 `roles/mapping.md` 生成，`presetsFromRoster` 读取；只读，不在本页改 roles/mapping）。
- 顶部统计：预设总数 35 / 在岗 / 休眠 / 已唤醒 / 待唤醒工单；tab：全部 / 在岗 / 已唤醒 / 休眠；分组下拉。
- 每卡：名称+代号、状态徽章（在岗/休眠）、职能与基础值守、**绑定模型**、token plan、**技能**、**MCP 状态**、在办工单（可点进 `/#task/<id>`）、**唤醒审批**：≥4 字理由 + 勾选「我确认唤醒…」+「确认唤醒并记台账」。休眠岗位必须走该审批；调用 `POST /api/v5/legion/presets/<id>/wake`，写入 `var/v5/legion-ledger.jsonl`，并更新 `wakes`。已唤醒岗位可「恢复休眠」。

### 5.4 `#settings` — 设置

- **预算**：单笔上限 `per_order_cap_cny`（默认 ¥20）、当前用量（`budget_usage`: 在办/完成单数、实际花费合计）；保存走 `PUT /api/v5/settings`。
- **模型绑定**：各岗位预设/任务族的模型绑定表（`model_bindings`，从 `integrations/dsh-armywan-v5/roster.json` 派生，只读展示）：文本主力 `deepseek-v4.1-flash-1214`、视觉 `qwen3.8-flash`、高阶写作/验收 `glm-5.3`，并按岗位分组列出。
- **MCP / 工具状态**：`v5-capabilities.mjs` 实时探测（读 `evidence/v5/phase1/capabilities-status.json`，缺失/过期时 fallback 本机探测）；每项显示 `已连接 / 已安装待接线 / 未接入` 与依据，不把本地 CLI 技能写成 MCP。含 codebase-memory / agent-reach / openfilm / jianying 等（以实际探测为准）。
- **界面偏好**（`ui.desk_density` comfortable|compact、`ui.show_optional_fields`、`ui.default_family` auto|九个任务族之一）。
- **`ui-settings` 指引**：页内明确提示——界面外观（主题、字号、窗口布局）请用 DSH 的 `ui-settings` 技能/设置页；本页「界面」只保存管家工作台偏好，不会覆盖 DSH 外观（`settings.guidance.ui_settings` 同时由接口返回，供其他入口复用）。

### 5.5 `#delivery` — 交付（两层分离）

- 页签 **创始人交付（N）**：只列已验收版本的结果文件——标题、文件、大小/类型、已验收版本与时间、打开/下载按钮。**不显示**单号、岗位、模型、哈希、成本、活动记录（`delivery.founder` 中也没有这些字段）。
- 页签 **内部台账（M）**：按单列出单号、状态、来源、任务族、岗位/模型、当前/验收版本、成本、预算、活动、sha256 证据、批注数等，供审计。
- 现场演示时（两张单已验收）：创始人层 2 项 / 4 个文件；台账层 5 张单。

### 5.6 `/steward` — 管家对话（`portal/steward.html` + `portal/steward.js`）

- 左侧「SAY IT IN CHAT · 对管家说一句」：自然语言需求 + 可选标题/类型 → POST `/api/v5/steward/orders`（`source=chat`）；下方 THREADS 工单列表（全部/待创始人确认/管家队列/已完成/刷新）。
- 右侧「SAME ORDER · 同一张工单」：显示当前线程对应的**同一 id**、来源、状态、当前版本、两个入口链接（「在门户打开这张单 ↗」「复制门户链接」），按状态给「下一步」按钮（去门户批准/验收/看交付）；「CONVERSATION」该单对话（管家消息）；「DELIVERABLES · 交付物」该单产物；「STEWARD TURN」步骤与 CLI 提示。
- 深链 `/steward#<order-id>` 直接选中该单（已现场验证，选中项=门户来源单 `5ea228`）。线程切换用 `history.replaceState` + hashchange，不整页刷新。

---

## 6. 管家 CLI / 对话（`apps/steward/v5-chat.mjs`）

与门户共用 `var/v5` 存储与同一模型层：

```
node apps/steward/v5-chat.mjs order   --intent "一句话需求" [--title "标题"] [--family 内容生产|id] [--field 键=值 …]
node apps/steward/v5-chat.mjs list    [--json]
node apps/steward/v5-chat.mjs show    --order <id> [--json]
node apps/steward/v5-chat.mjs deliver --order <id> --step s1..s4 --title "交付物标题" --file <路径> [--kind markdown|image|html|pdf|json|table|text|other] [--note "说明"] [--summary "版本说明"]
node apps/steward/v5-chat.mjs cost    --order <id> --cny <元> --note "依据"   |   --order <id> --unknown --note "账单未出"
node apps/steward/v5-chat.mjs block   --order <id> --reason "阻塞原因"
```

- `order` 走 `source=chat`；因此 chat 来源单会出现在门户 `/#desk` 列表与 `/api/v5/orders` 中。
- 默认门户地址 `ARMYWAN_PORTAL_URL || http://127.0.0.1:4318`；store 目录 `ARMYWAN_V5_DIR || <repo>/var/v5`。
- 说明：`start` 步骤的 HTTP 接口为 `POST /api/v5/orders/<id>/steps/<sN>/start`，CLI 的 `deliver` 会自动把该步标为完成。

---

## 7. 现场证据（`evidence/v5/phase2/`）

由 `node evidence/v5/phase2/run-live-e2e.mjs`（针对运行中的 4318 实测，会新建两张演示单）生成：

| 文件 | 内容 |
|---|---|
| `00-initial-state.json` | 开始前状态（任务族 9、已有单数） |
| `01-portal-create.request.json` / `.response.json` | 门户 POST `/api/v5/orders` 的请求/201 响应（`source:portal`） |
| `02-same-order-both-views.json` | 同一 id 在门户 `orders` 与管家 `steward` 里都存在；`same_order_id:true`；两个深链 |
| `03-steward-create.response.json` | 管家对话 POST `/api/v5/steward/orders`（`source:chat`） |
| `04-both-entrances-one-store.json` | 门户列表同时含 portal 单与 chat 单；管家视图同理 |
| `05-approve-plan.response.json` / `05b-wake.response.json` | 批准计划与预算（`allow_unpriced:true, allow_over_cap:true`）；wake 列表（演示单为空） |
| `06-deliver-v1.response.json` | 4 步交付 v1 → `awaiting_acceptance`，4 个 markdown 交付物 |
| `07-annotate.response.json` | 对 v1 的 s2 交付物留引用原句的批注 → `changes_requested` |
| `08-deliver-v2.response.json` | 修订 s2 再交付 → `current_version:2`，批注 `resolved`（已改 v2） |
| `09-accept.response.json` | 验收 v2 → `completed` |
| `10-delivery-layers.json` | 创始人层 vs 台账层：字段差异断言（创始人层无 order_id/成本/哈希/活动；台账有） |
| `11-final-state.json` | 收尾状态：全部 5 张单、交付两层、管家视图 |
| `live-e2e-summary.json` | 本次运行的紧凑摘要（portal_order / chat_order id、URL、步骤时间线、断言） |
| `live-artifacts/*.md` | 演示交付物原文（v1-01…04、v2-s2-layout） |
| `portal-task.png`（1440×3769 全页）、`steward-task.png`（1440×2790）、`portal-desk.png`（1440×2187）、`portal-legion.png`（1440×5924）、`portal-settings.png`、`portal-delivery.png` | 真实页面截图（Chrome DevTools Protocol 全页截图，见下） |
| `screens.json` | 截图时的 DOM 状态断言：activeViews、hash、标题、v5view、steward 选中线程、页面高度 |
| `portal-task.dom.html` / `steward-task.dom.html` | 同一页的 DOM 快照（可直接 grep 到同一 id、批注、v2、已验收） |
| `run-live-e2e.mjs`、`capture-screens.mjs` | 可重跑脚本 |

**重跑**（服务需在 4318 运行；`run-live-e2e` 每次新建 2 张单）：

```powershell
cd E:\ArmyWan
node evidence\v5\phase2\run-live-e2e.mjs        # 输出 LIVE E2E OK + 两张新单 id
node evidence\v5\phase2\capture-screens.mjs     # 对最近一次演示的 portal 单 id 截全页图；可传 orderId 参数
```

- `capture-screens.mjs` 用 headless Chrome + DevTools Protocol：等 `location.hash`、`window.ArmyWanV5.view`、activeView、标题文本都满足才是 OK；整页 `Page.captureScreenshot(captureBeyondViewport)`。截图时 `screens.json` 记录 `portal-task`: `view-task`, heading `周末慢启动｜小红书图文种草（双入口演示单）`；`steward-task`: 选中线程 `门户工作台 … 周末慢启动… V5-…-5ea228`；`portal-legion`: `view-legion`；等。
- 人工核对（Qwen 视觉检查）：task 页 badge 已从早先的「待验收 v2」修正为「已验收 v2」（与 completed 一致）；批注区块显示 `批注 · 1`、`已改 v2 修订`；交付页 founder 层列出 4 个结果文件且无单号/成本/哈希；steward 页选中同一门户单；legion 页 `35 预设 / 显示 35 / 35`、在岗 11、休眠 24、已唤醒 1。
- 说明：早期用 `chrome --headless --screenshot URL#hash` 时，Chrome 偶发在 fragment 生效前抓图，导致抓到 desk 而非 task 页；已改用 CDP 显式设 hash + 等待视图断言，`capture-screens.mjs` 结果稳定（`screens.json` 的 `ok:true`）。

---

## 8. 测试

| 命令 | 结果（2027-01-01 14:08 +08） |
|---|---|
| `node --test tests\v5-*.test.mjs` | **40 pass / 0 fail**（v5-portal、v5-portal-http、v5-presets、v5-delivery-ledger 等） |
| `node --test tests/*.test.mjs`（全量） | **276 pass / 0 fail**（基线 236；v5 新增 27 + 其他队友新增 13） |

新增测试（未改任何既有测试断言）：

- `tests/v5-portal.test.mjs` — v5 model/store 单元：9 任务族与识别（含 `UNKNOWN_TASK_FAMILY`、中文别名 `图文种草`→content）、可选字段、一句话建单、状态机（待批→批准→交付 v1→批注→v2→验收/驳回/阻塞/解除/预算冻结/超支/记录花费/未确认花费）、版本与批注追加、证据 sha256、交付两层（创始人层不放内部字段）、35 预设来自 roster、休眠岗位唤醒需理由+确认并记台账、设置默认值/预算/`ui-settings` 指引、重置。
- `tests/v5-portal-http.test.mjs` — 起真实 `createPortalServer`（临时 `var/v5`）走 HTTP：CSRF/Origin 拒绝、`POST /api/v5/orders` 强制 `source=portal`、`POST /api/v5/steward/orders` 为 `chat`、同 id 可在 `/api/v5/orders` 与 `/api/v5/steward/state` 互相看到、404/400/409 错误码、审批→交付→批注→v2→验收→交付两层全链路、legion 唤醒、settings、artifact 原始字节（含 HTML sandbox CSP）、旧路由/旧 `/api/state` 仍在。
- `tests/v5-delivery-ledger.test.mjs`、`tests/v5-presets.test.mjs` 等（仓库已有 / 队友补充）— 交付台账与 35 预设基线。

---

## 9. 现场重启与运维备注

- 4318 上运行的是仓库 `tools/portal.mjs`（`node tools\portal.mjs --no-open`）。改动服务端/前端文件后：
  - 前端静态文件（`portal/v5.js`、`portal/v5.css`、`portal/steward.js`）**按请求从磁盘读取，刷新即生效**，无需重启。
  - 改了 `apps/portal/*` 或 `apps/steward/*`（服务端）才需重启：`Stop-Process -Id <pid>` 后 `Start-Process node -ArgumentList 'tools\portal.mjs','--no-open' -WorkingDirectory E:\ArmyWan -WindowStyle Hidden -RedirectStandardOutput evidence\v5\phase2\portal-4318.out.log -RedirectStandardError evidence\v5\phase2\portal-4318.err.log`；随后 `Invoke-WebRequest http://127.0.0.1:4318/api/v5/state` 应为 200。重启不会丢 `var/v5` 里的现场单。
- 本机 4318 当前进程：`node tools\portal.mjs --no-open`（v5-portal 启动；已含 Phase 2 代码）。
- 数据是本地文件 `var/v5/`，没有外网调用、没有模型 API 调用；「模型绑定」是登记/展示，不触发真实调用；「MCP」状态是探测结果（`connected` / `installed_not_wired` / `not_connected`）。
- 旧门户功能（home/config/corps/dsh/deliverables/assets/guide、`/api/state`、`/api/work-orders`、dsh 等）未改；v5 只是新增 hash 路由和接口。

---

## 10. 已知边界 / 待办（不在 Phase 2 范围内）

- 预算「实际花费」只能手工登记或标记未确认；没有真实计费/账单对接。
- MCP 探测依赖本机安装/配置；未接入的以 `not_connected` 如实显示，不伪造已连接。
- 交付物「打开」是浏览器内联/下载原始文件（md/txt/json 走文本预览）；富文本/图片渲染以浏览器原生为准。
- 演示数据（`var/v5`）含 v5-portal 两轮 E2E 与 T2 的一张实单；正式使用前可自行清空 `var/v5`（或用 `ARMYWAN_V5_DIR` 指向新目录）——清空前请保留需要审计的台账。
