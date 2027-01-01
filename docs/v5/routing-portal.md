# v5 Portal · 模型与配额（Routing Portal）

> 任务：task-17（routing-portal）。入口：v5 Portal 顶栏「模型与配额」，hash 路由 **`#routing`**。
> 相关文件：`apps/portal/v5-routing.mjs`（后端 API/校验/一致性）、`apps/portal/index.mjs`（挂载与静态资源）、
> `portal/v5-routing.js` + `portal/v5-routing.css`（视图）、`portal/v5.js`（路由/导航）、`index.html`（nav + `#view-routing`）、
> `tests/v5-portal-routing.test.mjs` + `tests/v5-portal-routing-fixture.mjs`。
> 运行时数据：`var/v5/routing-draft.json`、`var/v5/routing-audit.jsonl`、`var/v5/routing-trial-log.jsonl`、`var/v5/routing-last-confirmation.json`。

## 1. 入口与本地运行

```powershell
cd E:\ArmyWan
node tools\portal.mjs --port 4318 --no-open      # 或 npm start（默认 4318，只绑定 127.0.0.1）
# 浏览器打开： http://127.0.0.1:4318/#routing
```

- `#routing` 与 `#settings`（worker pool 设置）同为一级视图；顶栏高亮「模型与配额」，刷新/直达/后退按钮都可用（`portal/v5.js` 的 `VIEWS` 已加入 `routing`，`#routing`、`#routing/…` 均可）。
- 视图只调用同源 `/api/v5/routing/*`；不加载外部资源，不使用 `innerHTML` 注入未转义的用户输入（统一 `esc()`）。
- 若 `tools/routing-trial.mjs` / `integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs` 不存在，后端会返回可执行的错误（不会伪造成功）；`state.runners` 会显示 `present:false` 与期望命令。

## 2. HTTP API

所有响应 `Content-Type: application/json; charset=utf-8`、`Cache-Control: no-store`。错误统一为
`{ "ok": false, "error": { "code": "…", "message": "…", "details": … } }`。
JSON 请求体上限 64KB（超出 413 `PAYLOAD_TOO_LARGE`）；不接受未知字段（400 `UNKNOWN_FIELD`）。
`GET /api/v5/routing/state` 是只读的；另外四个 POST 全部是写操作。

### 2.1 鉴权 / CSRF（沿用 Portal 既有约定，未新开旁路）

- 仅接受 loopback `Host`（非 loopback → 403 `HOST_REJECTED`）。
- 所有非 GET 的 `/api/*`（含本页 4 个 POST）必须：
  1. `Origin` 为同源（`http://127.0.0.1:<port>` / `http://localhost:<port>` 按 Portal 既有 `isSameOriginWrite` 规则）；缺失或不符 → 403 `ORIGIN_REJECTED`。
  2. 若带 `Sec-Fetch-Site`，只能是 `same-origin` 或 `none`；否则 403 `CROSS_SITE_REJECTED`。
  3. `X-Armywan-CSRF` 等于当前 Portal 会话令牌（`GET /api/state` 返回的 `csrfToken`；页面自身通过它获取）；否则 403 `CSRF_TOKEN_REJECTED`。
- 无登录/多用户体系：这是本机单用户控制台，「actor」只是审计里的操作者标签（`founder` 或调用方给的 1–80 字符字符串），**不是身份认证**。
- 不接受任意命令/路径：模型只按 id 在注册表 `models` 中匹配；试跑命令固定为 `node tools/routing-trial.mjs --model <注册表内 id> [--segment <注册表内 id>] --reason <清理后的短文本>`，`spawn(..., { shell:false })`；`--allow-paid --founder-approval` 仅在预算门**通过且判定为付费调用**时由后端追加。审批回执号、note、reason 不会进入任何命令行参数（receipt 仅在审计记录里）。
- 不读取/不回显/不写入任何密钥值：`key_status` 只回答“环境变量是否存在”或“`%USERPROFILE%\.dsh\.credentials.yaml` 的 `refs` 里是否有这个 key 名”，只返回 `status / key_name / exists` 等布尔或状态字段；页面**没有**密钥输入框。读取凭据库也只做 key 名存在性判断，值不进入响应、日志或状态。

### 2.2 `GET /api/v5/routing/state` → `{ ok:true, routing: state }`

`state.schema = "armywan.v5.routing.state.v1"`，每次请求实时读取磁盘（注册表、presets、roster、草稿、审计、trial log），字段：

| 字段 | 说明 |
|---|---|
| `registry` | `{path, sha256, bytes, registry_version, schema, generated_at, status}`（路径为仓库相对路径） |
| `providers` / `key_status` | provider 视图 + 密钥状态（仅布尔/状态；`api_key_env` 的名字可见） |
| `models` | 模型目录：id、provider、tiers、capabilities、`validation_status`（当前全 `UNVALIDATED`）、`cost_status`、`billing_mode`、`gated`、`price`、`trial_gate` 等；`unverified=true` 的模型在 UI 显示醒目红色 **UNVALIDATED / 未验证** 徽章 |
| `tiers` | 每个 tier：`primary`, `fallback`, `eligible`, `eligible_models`, `requires`, `calls_model`, 当前绑定是否有效（`valid`/问题）等。确定性 tier（`calls_model:false`）只读，不可选模型 |
| `segments` | 注册表 `routing_segments` 当前生效的 `primary/fallback/allow_fallback` 等 |
| `routing_policy` | 注册表策略对象（原样） |
| `budgets` | `{schema, currency, allow_paid, per_task_cap, per_task_cap_enabled, per_generation_cap, per_generation_cap_enabled, strong_quota_warning_percent, unknown_cost_policy, over_cap_action, paid_gate_reason, updated_at, updated_by}` |
| `draft` | `{exists, revision, stale, base_registry_sha256, changes, before, after, updated_at, updated_by, note}`；`stale=true` 表示保存后注册表已变 |
| `audit` / `audit_count` | 最近 40 条审计（新→旧）+ 总数；`audit_error` 若无 |
| `last_confirmation` | 最近一次确认/重建/一致性摘要（`var/v5/routing-last-confirmation.json`） |
| `trial_log` | 最近 10 次试跑（含 blocked），新→旧 |
| `consistency` | 三处一致性报告：`{ok, status, summary, registry:{ok, problems}, presets:{ok, problems, counts}, roster:{ok, problems, ...}, registry_ok, presets_ok, roster_ok, problem_count}` |
| `runners` | `rebuild` / `trial` 的 `{path, present, default, command}`：默认 CLI 是否存在、是否被测试注入 |

### 2.3 `POST /api/v5/routing/draft` — 保存层级草稿（只写 `var/v5/routing-draft.json`，不动注册表）

请求体字段（只允许这些）：`tiers`（或别名 `changes`，二选一）`{ <tierId>: { primary: "<model id>", fallback: ["<model id>", …] }, … }`、`expected_revision`（可选 ≥0 整数，乐观锁）、`actor`（可选）、`note`（可选 ≤500 字）。

校验（任一失败 → 400，无写入）：

- 只接受注册表 `tiers` 中存在的层级；`deterministic`（`calls_model:false`）及 unknown tier 拒绝；
- `primary` 必须非空且**必须是注册表 `models` 里的模型 id**；
- primary 必须属于该 tier 的 `eligible`（注册表 eligible 列表），且该模型的 `capabilities` 覆盖 tier 的 `requires`（缺失能力会报 `*_CAPABILITY_MISSING` 一类错误）；
- `fallback` 必须是数组、元素为字符串、都是 eligible 且满足 requires 的模型 id、去重、不能等于 primary、长度有上限；
- 若提交值与当前注册表相同则该 tier 从草稿中移除（无改动即删除草稿文件，`deleted:true, saved:false, revision:0`）。
- `expected_revision` 与现有草稿不符 → 409 `DRAFT_REVISION_CONFLICT`（附 `current_revision`）。并发修改由 revision 保护。

行为：合并已有草稿（未提及的 tier 保留其待确认改动）；记录 `base_registry_sha256`（当前注册表哈希）；revision +1 写入草稿（临时文件+rename 原子写）。返回 `{ok:true, routing, draft, revision, saved:true}`。

### 2.4 `POST /api/v5/routing/confirm` — 凭审批回执确认草稿

请求体：`approval_receipt`（**必填非空字符串**，trim 后 1–200 字符、无控制字符）、`expected_revision`（可选，须等于当前草稿 revision）、`actor`（可选）、`note`（可选）。`approval_receipt` 缺失/空/纯空白 → 400 `APPROVAL_RECEIPT_REQUIRED`；类型不对/超长/控制字符 → 400 `INVALID_APPROVAL_RECEIPT`；**均不写注册表、不写审计、不调用 rebuild**。没有草稿 → 409 `NO_DRAFT`；revision 不符 → 409 `DRAFT_REVISION_CONFLICT`；保存草稿后注册表已变（sha 不同）→ 409 `DRAFT_STALE`；草稿与当前注册表一致 → 409 `DRAFT_EMPTY`。

通过后按顺序：

1. 取当前注册表 `doc.clone()`；对草稿涉及的 tier 写 `tiers[tier].primary` 与 `tiers[tier].fallback`；
2. **所有** `routing_segments` 跟随其 tier 重写：`primary = tiers[seg.tier].primary`；若 `seg.fallback_policy === 'no_fallback'` 则 `fallback=[]`，否则 `fallback=[...tiers[seg.tier].fallback]`；`allow_fallback = fallback.length>0`。`fallback_policy`、`tier_override_reason` 等其它字段原样保留。代码同时按 `changes`（编辑后的值）而非旧 tier 计算（已修复并测试）。
3. 仅修改 tier/segment 绑定字段并保留 YAML 其余内容：`doc.toString({lineWidth:0})` 后重新解析校验（长度、tier 值生效、结构不变），再原子写（同目录临时文件 + `fs.renameSync`）；写后重读并比对 `sha256`；若原文不变则 500 `REGISTRY_WRITE_NOOP`，不写。
4. 追加审计 `tier_change`（`id`, `kind`, `at`, `who`, `approval_receipt`, `note`, `changed_tiers`, `before:{tiers,segments}`, `after:{tiers,segments}`, `registry_path`, `before_sha256`, `after_sha256`, `rebuild:{status:"pending"}`）；**先写审计**再执行重建。草稿随即删除，重建失败时也不能被重复确认。
5. 调用重建 CLI：默认 `node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs --json`，cwd=仓库根，env 带 `ARMYWAN_REGISTRY_PATH`，超时 180s。捕获 exit code / stdout / stderr；**仅当 exit=0 且 stdout JSON `ok:true` 才视为重建成功**。
6. 追加 `rebuild_result` 审计（`confirmation_id`, `rebuild:{ok,error,exit_code,duration_ms,parsed}`）。
7. 重新读注册表并做三处一致性检查；写 `routing-last-confirmation.json`。
8. 返回：
   - 成功：HTTP 200 `{ok:true, routing, confirmation, rebuild, consistency, warning, message}`。`confirmation` 含 `id`（`ra-…`）、`at`、`who`、`approval_receipt`、`changed_tiers`、`before/after`（tiers+segments）、`before_sha256/after_sha256`、`rebuild` 摘要、`consistency` 摘要。即使重建成功，若一致性不通过仍 `ok:true` 但 `warning:"CONSISTENCY_MISMATCH"` 且 message 明确提示（UI 标为不一致）。
   - 重建失败：HTTP **502** `REBUILD_FAILED`，`error.details = {confirmation, rebuild, consistency}`；注册表已写入、审计已记录，但**不声称成功**，UI 显示失败原因与「寄存器已被写入，但 DSH presets/roster 未确认更新」。`confirmation` 中保留 rebuild 的 stderr/stdout 尾部与解析结果。
   - 一致性失败不会回滚已写注册表；报告会列出 problems。

### 2.5 `POST /api/v5/routing/budgets` — 预算设置立即保存

请求体：允许字段 `per_task_cap`、`per_generation_cap`（数字，0–1,000,000，四舍五入 2 位）、`per_task_cap_enabled`、`per_generation_cap_enabled`、`allow_paid`（布尔）、`strong_quota_warning_percent`（1–100 整数）、`approval_receipt`、`actor`、`note`。至少提供一个预算字段否则 400 `NO_BUDGET_FIELDS`。

规则：`per_task_cap_enabled=true` 时 `per_task_cap` 必须 >0（否则 400 `CAP_MUST_BE_POSITIVE`）；`per_generation_cap_enabled=true` 时 `per_generation_cap` 必须 >0；**从 `allow_paid=false` 改成 `true` 时必须带非空 `approval_receipt`**（400 `APPROVAL_RECEIPT_REQUIRED`）；关闭付费/普通修改不要求回执。其它字段沿用注册表里现有 `budgets` 值（未在 schema 中出现的字段保持不变）。

行为：`doc.clone()` 设置 `budgets.*` 及各字段，写 `updated_at`（ISO 时间）与 `updated_by`（actor）；校验解析后值确实生效；原子写注册表；追加 `budget_change` 审计（`id`, `at`, `who`, `approval_receipt?`, `note?`, `before:{budgets}`, `after:{budgets}`, `changed_fields`, `before_sha256`, `after_sha256`）。返回 `{ok:true, routing, budgets, changed:true, audit_id, changed_fields}`；若值全部未变则 `{ok:true, routing, budgets, changed:false, unchanged:true, audit_id:null}`（不写文件/不写审计）。
**不调用 rebuild**（预算不进入 presets/roster）；`state.consistency` 的 `registry` 侧会重新读取 budgets（`registry` 检查含 YAML 可解析、tier/segment 引用、预算字段合法性等）。

### 2.6 `POST /api/v5/routing/trial` — 一键真实试跑（预算门 + 真实 CLI）

请求体：`model`（或别名 `model_id`）**必须是注册表 `models` 内 id**；可选 `segment`（必须存在于 `routing_segments`）、`reason`（≤200 字符、无控制字符，默认 `portal_one_click_trial`）、`actor`。不接受任意命令、URL、路径、密钥。

流程：

1. 取模型；Portal 侧先跑与 `tools/routing-engine.mjs` 同规则的预算门 `evaluatePortalTrialGate`：
   - 小型文本试跑仅在 `billing_mode ∈ {subscription_quota, free_local}` **且** `cost_status === 'CONFIRMED'` 时允许为非付费（`subscription_quota_small_text_trial_allowed`）；当前注册表全部 `cost_status=NOT_CONFIRMED`，所以都走付费门。
   - 付费门需同时满足：`allow_paid === true`、`cost_status === 'CONFIRMED'`、对应上限为正且已启用（文本模型看 `per_task_cap(_enabled)`，媒体模型看 `per_generation_cap(_enabled)`）。`gated` / 媒体 / `per_generation` 模型在付费门未完全打开时额外记 `paid_or_media_model_gated`。
   - 未通过：**不调用任何 CLI、不发起任何模型调用**；追加 `trial_log`（`status:"blocked", real:false, call_performed:false`）并返回 HTTP 200 `{ok:true, trial:{status:"blocked", reason:"budget_gate", reasons:[...], gate, real:false, call_performed:false, evidence_path:null, ...}}`。可能 reasons：`subscription_billing_unconfirmed`、`paid_or_media_model_gated`、`cost_status_not_confirmed`、`allow_paid_false`、`cap_zero`。
2. 通过：`spawn` 固定 CLI `node tools/routing-trial.mjs --model <id> [--segment <id>] --reason <reason>`；若判定为付费调用则后端追加 `--allow-paid --founder-approval`（CLI 再校验一次预算门并要求这两项）。CLI 缺失 → 503 `TRIAL_RUNNER_MISSING`（不调用）。超时 180s。
3. 解析 CLI stdout（单个 JSON；容忍最后一行 JSON）与 exit code：
   - exit 0 且 `parsed.ok===true && parsed.status==='completed' && parsed.real===true` → `trial.status:'completed', ok:true, real:true, call_performed:true`；展示 `evidence_path`（仅接受仓库相对、位于 `evidence/v5/routing/…` 且文件真实存在；否则 `evidence_warning` 并置 `evidence_exists:false`）。
   - exit 3 或 `status:'blocked'` → `blocked`（`ok:false`）。
   - exit 4 或 `status:'invalid_request'` → `invalid_request`。
   - 其它（含超时、不可解析输出、runner 失败、退出 0 但 `real!==true`）→ `failed`，`ok:false`；**绝不**把非真实调用显示成成功。
4. 追加 `trial_log` 并返回 `{ok:true, trial}`（试跑自身失败仍是 HTTP 200 + `trial.ok:false`，与 API 层错误区分）。`state.trial_log` 可查看历史（含 blocked）。

## 3. 页面结构与操作流程（`#routing`）

自上而下：顶部状态条（可点刷新、当前草稿 revision、registry sha、一致性状态）→ **① 层级主备草稿** → **② 待确认草稿 · 审批回执** → **最近一次确认与重建结果**（before→after、approval ID、重建步骤/一致性）→ **预算与配额上限** → **一键真实试跑** → **模型目录与验证状态** → **路由段** → **Provider 与密钥状态（只读）** → **审批与审计轨迹**。

标准流程：

1. 打开 `#routing`，看顶部状态与「三处模型一致性」（绿色 CONSISTENT 或红色 MISMATCH + problems）。
2. 在「① 层级主备草稿」为需要的 tier 选 primary / fallback（候选只列该 tier eligible 且满足 requires 的模型；每个候选旁显式标 `UNVALIDATED/未验证` 等状态；已选的未验证模型同样标红）。点「保存草稿」→ POST draft → 显示「待确认草稿 revision N」及 before→after 预览。此步**不修改注册表**。也可点「放弃草稿/重置」。
3. 在「② 待确认草稿」核对变更前后，填**审批回执号 approval_receipt**（必填、非空、≤200 字；填真实可追溯的审批编号，例如 `AP-2027-010`），点确认 → POST confirm（带 expected_revision）。成功时显示确认 ID、注册表前后哈希、每个被重写路由段、重建 CLI 的退出码/步骤、以及 registry / DSH presets / roster 三处一致性结果。重建失败则显示 502 错误与重建输出尾部，**不显示成功**。若草稿过期（stale）或 revision 冲突，按提示刷新后重新保存。
4. 在「预算与配额上限」改 `per_task_cap`、`per_generation_cap`（含各自启用开关）、`strong_quota_warning_percent`；`allow_paid` 默认关闭，由关→开时必须填审批回执。点「保存预算」立即 POST budgets 并写入注册表；页面显示最近保存时间/操作者及当前生效值。当前保守默认：`per_task_cap=0`、`per_generation_cap=0`、`strong_quota_warning_percent=80`、`allow_paid=false`、`currency=CNY`。
5. 在「一键真实试跑」选择注册表内模型（可填 segment、reason），点「试跑」。如果预算门拦截（当前真实注册表全部 `UNVALIDATED` + `NOT_CONFIRMED`、`allow_paid=false`、cap=0），会看到红色 blocked 徽章、拦截原因列表（`paid_or_media_model_gated`、`cost_status_not_confirmed`、`allow_paid_false`、`cap_zero`）与「未发起任何调用、无花费」；不产生 evidence。若通过门，CLI 真实执行，页面显示完成/失败状态与 evidence 路径（可点击/复制）。**不会**实际花付费媒体钱，除非管理员先通过预算 API（带审批回执）开启 allow_paid + 已确认成本模型 + 启用正数上限，且 CLI 再次校验。
6. 审计轨迹按时间倒序展示 `tier_change` / `budget_change` / `rebuild_result` / 试跑记录：who、when、before→after、审批回执、前后 registry sha；完整内容在 `var/v5/routing-audit.jsonl`。

## 4. 三处一致性与 before→after 判定

`computeConsistency()` 每次实时读三个产物（不缓存）：

- **registry**：YAML 可解析；`models`/`tiers`/`routing_segments` 存在；tier primary/fallback 与 model 引用、tier 自身有效性；每个 segment 的 `primary/fallback/allow_fallback` 必须等于其 tier 解析值（`no_fallback` 段 fallback 为空）；无 tier 切换后残留不一致；预算字段基本合法性；注册表 `routing_registry` 摘要一致（若存在）。
- **DSH presets**（`integrations/dsh-armywan-v5/presets.js` 的 `ARMYWAN_PRESETS`，或回退读取）：逐 preset 比较其 `armywan-model-router` 插件配置：默认 segment、`tier`、`primary`、`fallback`、`allow_fallback`、`fallback_bindings`、以及 `segments[]`（含 gated 媒体段）与 registry 解析结果一致；数量、preset 集合、各 preset 默认段对应关系一致。
- **roster**（`integrations/dsh-armywan-v5/roster.json`）：`rows[].routing` 的 `segment_id`/`tier`/`primary`/`fallback`/`allow_fallback` 与 `segments[]` 各段与 registry 一致，含 `routing_registry.sha256 === registry sha`（若 roster 提供）；行覆盖全部 preset；media 等段的 gated 绑定正确。

`problem_count>0` 时 `status:"MISMATCH"` 并逐条列出（最多截断展示）。`confirmation.before/after` 是本次确认的写入前后：`before` 取草稿前注册表/路由段，`after` 取写入后的 tier 绑定 + 实际重写的 segment 子集。若外部改动发生在保存草稿之后，确认会以 `DRAFT_STALE` 拒绝，必须先重新保存草稿（避免把未审阅的差异一起提交）。

## 5. 审批回执（approval_receipt）语义与安全说明

- **是什么**：调用方提供的、可追溯的审批编号/回执文本（如 `AP-2027-010`），用于把本次变跟线下审批记录关联起来，记录在 `tier_change`/`budget_change` 审计与响应 `confirmation.approval_receipt` 中。**不是**密钥、不是签名、不由服务器验证其真实存在；服务器只做「非空、字符串、1–200 字符、无控制字符」校验。缺失/空白一律拒绝且零写入（测试覆盖：无回执 400、错误类型/空白 400、不产生注册表/审计/rebuild 调用）。
- 确认（tier 改动）**必须**回执；预算保存仅在关闭→开启 `allow_paid` 时必须回执。回执不会出现在命令行参数、日志文件名或任何对外请求中；只存在审计 JSON 与响应/状态里。
- 审计：`var/v5/routing-audit.jsonl` 仅追加（一行一 JSON），包含 `who`/`at`/`before`/`after`/`approval_receipt`/前后 sha；`rebuild_result` 单独一条并引用 `confirmation_id`。`routing-last-confirmation.json` 是最近一次确认的便利缓存。
- 审计/日志永远不包含 API key 值；`key_status` 仅 `exists`/状态布尔与 env/key 名称。凭据库（`~/.dsh/.credentials.yaml`）仅按 key 名判断存在（支持 env 直查与凭据库 `refs` 键）。
- 原子性：所有写（草稿、注册表、last-confirmation）均临时文件+rename；注册表写前做结构校验与重新解析，写后重读比 sha。草稿先删后 rebuild，防重复确认；重建失败不回滚注册表（审计与 502 明确告知），不会把失败显示成成功。
- 并发：草稿 revision 乐观锁 + `base_registry_sha256` 校验；每次 GET/POST 都实时读盘（其它 agent 可并发改 registry，随后 GET 会反映新 sha，过时草稿确认会被 409）。
- 不会执行任意客户端字符串：固定命令与固定参数槽位；模型/segment 必须命中注册表白名单；`spawn(shell:false)`，path 解析基于 `root` 参数（默认仓库根），测试用临时 root/注入 runner。
- 试跑付费门：后端预检（同 CLI 规则）先拦截，未通过不启动 CLI；通过后 CLI 还会再次校验 registry budgets。默认保守预算（allow_paid=false、cap 0、所有模型 cost NOT_CONFIRMED）下，真实注册表上点试跑只会得到 blocked，不会发生付费调用或媒体花费。

## 6. 测试（离线 HTTP，Windows / `node --test`）

```powershell
cd E:\ArmyWan
node --test tests\v5-portal-routing.test.mjs
```

`tests/v5-portal-routing-fixture.mjs` 生成临时仓库（临时 registry/presets/roster、假 rebuild CLI、假 trial CLI、假 credentials home），`startPortal({ root: tmpRoot, routingRebuildCmd, routingTrialCmd, …})` 在 `127.0.0.1:0` 启动真实 HTTP 服务；全部离线、不写真实注册表、不调用任何模型。测试注入点：`startPortal` 的 `routingRebuildCmd` / `routingTrialCmd`（数组 argv），也支持环境变量 `ARMYWAN_ROUTING_REBUILD_CMD` / `ARMYWAN_ROUTING_TRIAL_CMD`（命令字符串）；默认则执行仓库根下真实 `scripts/rebuild_from_registry.cjs --json` / `tools/routing-trial.mjs`。

覆盖（7 个测试，最近一次 `7 pass / 0 fail`）：

1. `GET /api/v5/routing/state`：模型/层级/路由段/预算/一致性结构；**未验证标记**（`unverified`/`validation_status=UNVALIDATED` 等）与密钥状态只给布尔/名称、不泄露值（env sentinel 不出现在响应）；未验证模型不能当作已验证。
2. 草稿校验与拒绝确认：非法 primary/不在 eligible/缺 requires 能力/fallback 重复或等于 primary 等 → 400 且无写入；确认缺回执、空白回执、错误类型 → 400 且 registry 哈希不变、无审计、rebuild 调用次数 0；revision 冲突/stale 拒绝。
3. 成功确认：draft → confirm 带回执 → 注册表被原子更新（tier + 所有 segment 跟随，`no_fallback` 段 fallback 空、`allow_fallback` 正确）、审计 `tier_change`+`rebuild_result` 记录 who/when/before/after/receipt、fake rebuild 被调用、返回 consistency（registry/presets/roster 均 ok；测试同时覆盖一致性不一致时 warning/502 路径）。
4. 预算保存：字段校验、布尔/百分比边界、开启 cap 需正数、关闭→开启 allow_paid 需回执；保存后 GET 状态反映新 budget 并写审计；未变时 unchanged。
5. 试跑：默认预算门拦截（gated/NOT_CONFIRMED/allow_paid=false/cap=0）→ 无 CLI 调用、无花费；补齐 CONFIRMED 订阅模型允许非付费小文本；付费模型在预算门全开且 CONFIRMED 时以 `--allow-paid --founder-approval` 调 fake runner 并显示 evidence 路径；CLI 失败/输出不可解析/谎报 real 不显示成功；缺失 runner 给可执行错误。
6. 重建失败：fake rebuild exit 1 → confirm 返回 502 `REBUILD_FAILED`，`ok:false`，不声称成功；注册表确已写入（sha 变化）且审计有 `tier_change`+`rebuild_result(ok:false, exit 1)`，草稿已删、rebuild 只调用一次；consistency 为 `ok:false`、`presets_ok:false`、`roster_ok:false`（旧产物未更新），而 `registry_ok:true`（注册表本身已合法写入）。
7. 静态 UI 契约：`index.html` 有 `#view-routing`/nav；`v5.js`/`v5-routing.js` 包含 `#routing` 视图、`approval_receipt`、draft/confirm/budgets/trial 调用；routing 视图区域**没有** `type="password"`/密钥输入；页面不内联密钥；静态资源 `/portal/v5-routing.{js,css}` 200。

同一轮回归（2026-01-01，registry 的 v3 roster 重建后）：`node --test tests\v5-portal.test.mjs tests\v5-portal-http.test.mjs tests\v5-portal-routing.test.mjs` → **17 pass / 0 fail**；`node --test tests\portal.test.mjs tests\portal-v3.test.mjs tests\dsh-settings-portal.test.mjs` → **23 pass / 0 fail**。其中因 v3 roster 把确定性岗位 `dc-12`（合规检查）改为 `model:{provider:null,model:null}`（默认 `qa_program_review`）而同步的三处小修：`apps/portal/v5-model.mjs` 的 `presetsFromRoster` 把该选择器对归一化为 `model:null`（避免页面渲染成 `[object Object]`）；`apps/portal/v5-store.mjs` 的 `modelBindings()` 跳过无模型绑定的确定性 preset（不再生成“未绑定”假模型组）；`tests/v5-portal.test.mjs` 与 `tests/v5-portal-http.test.mjs` 中对“每个 step 必须有 owner_model”的断言允许 `dc-12` 的 `owner_model:null`。`tests/v5-portal-http.test.mjs` 其余断言未动。

另做过（2027-01-01）**真实 CLI 临时副本冒烟**（完整复制 repo 到 `%TEMP%`，不触真实注册表）：初始三处一致性 `CONSISTENT`；draft `strong: {primary:"deepseek-v4.1-flash-1214", fallback:["glm-5.3"]}` → confirm 200 ok；真实 `rebuild_from_registry.cjs` exit 0，`build_meta/build_presets/build_roster` 全 true（`preset_count 35`）；8 个 strong 段按规则重写（`steward_planning`/`director_storyboard_plan` 因 `no_fallback` 保持空 fallback，其余 6 段 fallback=[glm-5.3]、`allow_fallback:true`）；确认后一致性 `CONSISTENT`；真实 trial POST 被预算门 blocked（无 CLI 调用）。真实注册表 `GET state` 三处一致性 `CONSISTENT`（registry sha 以文件为准）。

## 7. 手动演示（只读安全版；不写真实注册表）

1. `node tools\portal.mjs --port 4318 --no-open`，打开 `http://127.0.0.1:4318/#routing`。
2. 查看顶部三处一致性徽章（`CONSISTENT`）、模型目录中的红色 `UNVALIDATED` 徽章与 `NOT_CONFIRMED`，以及 Provider/密钥状态（只读布尔，无输入框）。
3. （不点确认）在层级草稿里改 `strong` 的 fallback 或 primary → 保存草稿 → 显示待确认 before→after；**不要**在真实仓库点确认，除非确实要写真实 `model-registry.yaml`（该操作会改真文件并调用 rebuild；应只在评审过的变更上执行）。
4. 在预算面板看当前保守默认值（0 / 80 / allow_paid=false）；可试保存（会写真实 registry 的 budgets 并记审计——演示时若只想读，勿点保存）。
5. 点「一键真实试跑」任一模型：当前真实注册表下应显示红色 **blocked / budget_gate**，原因含 `paid_or_media_model_gated`、`cost_status_not_confirmed`、`allow_paid_false`、`cap_zero`，且 `real:false`、`call_performed:false`、`evidence_path:null`。这是预期的安全结果（没有付费调用）。
6. 如果只想零风险演练「保存草稿→确认→重建→一致性」全套，**不要**在真实仓库点确认：用离线测试 `node --test tests\v5-portal-routing.test.mjs`（假 runner、临时仓库），或在**临时副本**里用脚本 `startPortal({ root: tempRoot })` 启动（`root` 指向副本根，默认 rebuild/trial 命令就会使用副本内的脚本与文件）。完整写入流程已由测试的假 runner 与 2026-01-01 的真实-CLI 临时副本冒烟验证；真实仓库的注册表只应通过评审后的真实变更来修改。

## 8. 文件清单与边界

- `apps/portal/v5-routing.mjs`（新增，~1600 行）：`createRouting()`、`handleRoutingApi()`；动态解析 registry/presets/roster/rebuild/trial 路径（基于 `root`，可用 `ARMYWAN_REGISTRY_PATH` 与 `startPortal` 的 `routingRegistryPath/routingPresetsPath/routingRosterPath/routingRebuildCmd/routingTrialCmd` 覆盖）。
- `apps/portal/index.mjs`（改）：import、`STATIC_FILES` 加 `/portal/v5-routing.css`、`/portal/v5-routing.js`，`startPortal` 新选项 `routing*`，创建 `routing` 并在 `/api/v5/routing*` 前缀分派到 `handleRoutingApi`（在通用 `/api/*` 同源+CSRF 校验之后）。
- `portal/v5-routing.js`（新增）、`portal/v5-routing.css`（新增）、`portal/v5.js`（改：`VIEWS`/`titles`/render dispatch/route alias）、`index.html`（改：nav 项、`#view-routing` section、静态引用）。
- `apps/portal/v5-model.mjs`（改：`presetsFromRoster` 对确定性 preset 的 `{provider:null,model:null}` 选择器对归一化为 `model:null`）、`apps/portal/v5-store.mjs`（改：`modelBindings()` 跳过无模型绑定的确定性 preset）；`tests/v5-portal.test.mjs`、`tests/v5-portal-http.test.mjs`（各一行断言适配 `dc-12` 确定性 owner_model:null）。
- `tests/v5-portal-routing.test.mjs`、`tests/v5-portal-routing-fixture.mjs`（新增）。
- `docs/v5/routing-portal.md`（本文件）。
- 未修改：`integrations/dsh-armywan-v5/**`、`integrations/dsh-settings/model-registry.yaml`、`docs/v5/final-report.md`、ledger、plan、requirements；未 git add/commit/push。Registry 的变更通过运行时 API 原子写入；与 registry agent 的 schema 约定同步（`budgets` 字段、roster `routing` 新形状、segment 跟随 tier 规则）。

## 9. 已知约束 / 备注

- 真实重建 CLI 的 `build_meta` 会读取 `docs/v5/audit.json` 并记录 `audit_model_alignment`；2027-01-01 前其曾因 `audit.suggestedModel` 与 registry 默认不一致拒绝重建，现已按 registry 权威放宽（registry agent 16:43 更新），portal 侧的真实临时副本 primary 互换冒烟已通过；如再次出现同类失败，portal 会按 `REBUILD_FAILED` 如实报告（不会伪成功）。
- `roster.json` 的 `routing` 新形状（`segment_id`、`segments[]`、`routing_registry`、顶层 `tiers/routing_policy/budgets`）由 registry agent 的 `build_roster.cjs` 生成；旧形状会导致 consistency `MISMATCH` 并列出 problems（设计如此，不静默通过）。真实仓库现为 `CONSISTENT`。
- 真实注册表所有模型目前 `UNVALIDATED` / `NOT_CONFIRMED`；在 registry 将某模型标为 `CONFIRMED` 并开放预算门（`allow_paid=true` + 正数已启用上限，带审批回执）之前，真实试跑会一直 blocked。这是预期安全行为。
- `test` 里的临时 fixture 是离线假 runner；真实 CLI 冒烟在完整副本中进行，不会触碰真实 `var/v5` 或 `evidence`（试跑被门拦截）。
