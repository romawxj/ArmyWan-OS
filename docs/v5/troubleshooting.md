# ArmyWan v5 排障手册

五类最常见卡点，每类一条：**怎么认出来 → 为什么 → 怎么做 → 怎么确认好了**。
所有命令都在仓库根目录 `E:\ArmyWan` 执行（PowerShell 7）。

> 总原则：v5 不自动发布、不保存 API Key、不自动替你点"批准"。卡住时优先看**门户上的待批卡 / 阻塞原因**，不要绕过确认，也不要把密钥、密码、Cookie 贴进工单、Portal 或聊天记录。

先看全局状态（不需要启动门户）：

```powershell
npm run v5:check                 # 人读结论 + gaps；有真实不变量违规才退出非零
node tools/check-v5-delivery.mjs --json | ConvertFrom-Json | Select-Object -ExpandProperty gaps
```

`gaps` 里的每一项都带 `code / message / path`（或等价字段），先按它定位，不要只看红字。

---

## 1. 服务没起来（门户打不开 / 一直转圈 / "v5 状态读取失败"）

**你会看到**

- 浏览器打不开 `http://127.0.0.1:4318/`，或页面停在 "v5 状态读取失败" / `OFFLINE`；
- 浏览器控制台 `Failed to fetch`、`ECONNREFUSED 127.0.0.1:4318`；
- 管家对话页 `/steward` 同样打不开。此时工单数据没有丢：它们都在 `var/v5/` 里，只是没有进程在读写。

**为什么**：v5 门户是本地 Node 服务（`tools/portal.mjs` → `apps/portal/index.mjs`），默认只监听 loopback `127.0.0.1:4318`。没运行、被关掉了、或端口被别的程序占了，页面就取不到 `/api/v5/state`。

**怎么做**

```powershell
node --version                              # 需 Node 20+（与仓库其它脚本一致）
npm start                                   # 等价于 node tools/portal.mjs，默认 4318，会尝试开浏览器
# 端口被占或只想手动打开时：
node tools/portal.mjs --port 4319 --no-open # 然后手动访问 http://127.0.0.1:4319/#desk
```

- 保持这个终端窗口开着；Ctrl+C 才会停服务。重启不会清掉 `var/v5` 的工单、台账和设置。
- 若报端口占用，换 `--port 4319`（或别的空闲端口），别同时开两个实例写同一个 `var/v5`。
- 只想检查交付状态、不想开门户时，用 `npm run v5:check` / `node --test tests/v5-delivery-ledger.test.mjs`，它们不依赖服务。

**怎么确认好了**

```powershell
Invoke-WebRequest http://127.0.0.1:4318/api/v5/state -UseBasicParsing | Select-Object StatusCode
# 200，且页面 #desk 能输入一句话、军团页能看到岗位卡片
```

---

## 2. 模型没绑 / 路由或配额问题（岗位卡片 model 是 `—`，或执行阶段报"模型未绑"）

> **2027-01-01 修订**：旧 §5.2 的固定"角色 → 单一模型"表已被 [`model-routing-plan.md`](model-routing-plan.md) 取代。
> 当前唯一事实源是 [`integrations/dsh-settings/model-registry.yaml`](integrations/dsh-settings/model-registry.yaml)（registry v3：
> provider / 5 个模型 / 7 个 tier / 20 个职责段），DSH 预设、roster 与 `roles/mapping.md` 由它生成。

**你会看到**

- 军团页某岗位卡片上 `模型 —`，或显示的模型与 [`roles/mapping.md`](roles/mapping.md)、`roster.json` 的当前 registry 派生值不一致；
- Portal **`#routing` 模型与配额**页的三处一致性（registry ↔ DSH presets ↔ roster）出现 `不一致`，或保存草稿/确认时报错；
- 管家在执行播报/阻塞原因里写"模型未绑"或预算门 blocked；方案可以拟，但被闸门挡住的段不能派单；
- `node tools/check-v5-delivery.mjs --json` 的 `gaps`、`violations` 或 `phases.phase0` 给出缺口/不一致。

**为什么**：现在不存在"按岗位组写死 glm / qwen / deepseek"的规则。默认段、主模型、同级备选、升级目标都在 `model-registry.yaml` 的 `routing_segments` / `routing_policy.default_segment_by_preset` 里；生成物不得手改。**所有模型当前都是 `UNVALIDATED` / `NOT_CONFIRMED` / `gated:true`，预算门 `allow_paid=false`、caps=0**，因此 text 之外的图像/视频/语音与任何付费动作会被有意挡住。**Portal `#routing` 没有密钥输入框，也不能绑凭据**；凭据只来自本机环境变量或 DSH 本机凭据库。

**怎么做**

1. 只读核查：`npm run v5:check`；机器读 `node tools/check-v5-delivery.mjs --json`。看三处一致性是否 `CONSISTENT`，再分别看 `phases.phase0`、`gaps`、`violations`（不要只看退出码 0，它只表示无不变量违规）。
2. 要改路由：只编辑 `integrations/dsh-settings/model-registry.yaml`（schema 见 `schemas/v5/model-routing.schema.json`），然后重建，**不要手改** `presets.js` / `cordis.patch.yml` / `roster.json` / `roles/mapping.md`：

   ```powershell
   node integrations/dsh-armywan-v5/scripts/rebuild_from_registry.cjs
   node integrations/dsh-armywan-v5/scripts/build_roster.cjs --check
   node integrations/dsh-armywan-v5/scripts/build_presets.cjs --check
   npm test
   ```

   也可以在 Portal `#routing` 里保存**草稿** → 确认并提交重建（会留确认回执与审计记录）；页面草稿落 `var/v5/routing-draft.json`，不是直接改注册表。详见 [`routing-portal.md`](routing-portal.md)。
3. 凭据/通道问题在 **DSH 设置**里处理：确认对应 provider 已有可用路由与已保存凭据（不要把 Key 发到对话或 Portal）。当前文本路由的 baseURL 是 `dashscope.aliyuncs.com` 且用 legacy `sk-` 凭据，**不能**当作已确认的 Token Plan 订阅；先由创始人按 [`routing-billing.md`](routing-billing.md) 的 C1–C5 在控制台核实计费形态。未核实前不要打开 `allow_paid` 或提高 cap。
4. 媒体段无模型/被预算门挡住是诚实状态：`media_image` / `media_video` 未过闸、`media_speech` primary=null；不要用别的模型悄悄顶替或伪造成功。若补不上，按阻塞说明摘出派单名单。

**怎么确认好了**

```powershell
npm run v5:check
node --test tests/v5-presets.test.mjs tests/v5-routing-registry.test.mjs tests/v5-routing-trials.test.mjs tests/v5-portal-routing.test.mjs
```

并确认 Portal `#routing` 的三处一致性为 `CONSISTENT`；若改了注册表，按上面的重建命令重新生成并重跑检查。当前整体读数、真实试跑范围与未通过项见 [`model-routing-report.md`](model-routing-report.md)。

---

## 3. 渠道没登录（要发的小红书/视频号等没有登录态）

**你会看到**

- 发布包、成片、文案都在（T1/T2 产物可评审可下载），但发布平台没有登录会话；外部发布步骤做不下去；
- 或 `gaps` / `claims` 明确写着"渠道未登录/未验证""外部发布：仍为创始人手工"。

**为什么**：v5 **不做自动发布**，也不代管你的平台账号。三单交付的是"可评审的本地成稿 + 发布包"：T2 的小红书图文草稿状态是 `illustrative-draft-not-published`，T1 成片同样是待创始人验收 + 手工发布。没有登录态时，正确结果就是**停在手工发布这一步并如实写未验证**，而不是把"已生成"说成"已发布"。

**怎么做**

1. 先评审本地产物：门户 **交付 / 任务页**，或 `deliverables/v5/T1`、`deliverables/v5/T2`。这一步不需要渠道登录。
2. 要真发时，由创始人用平台自己的客户端/网页登录（扫码即可），不要在 Portal、工单、聊天里填账号密码或 Cookie；v5 没有"发布"按钮。
3. 按发布包手工上传：T2 用 `deliverables/v5/T2/copy/post.json` 的标题/正文/标签 + 6 张图；T1 用成片与字幕/封面说明（见 `deliverables/v5/T1/` 和 docs）。
4. 若平台规则（广告标识、AI 生成声明、敏感词）在登录后的页面里与预检不一致，以平台实时提示为准并回写批注；**不要伪造"已发布"或截图**。发布完成后如实回填链接/时间到你的发布记录；没有发布就写"未发布/未验证"。

**怎么确认好了**

- 未登录时，交付结论仍然是"可试用/待创始人验收"，不是"可干活"；
- 登录并发布后，由创始人给出真实发布凭证（链接/后台截图）再更新状态；`external publish` 始终标"仍为创始人手工"。

---

## 4. 超限冻结（预算超支 / 估算未定价 → 工单被冻结）

**你会看到**

- 任务页变成"已阻塞 / 预算超支 · 待你处理"，`blockers` 里有 `type: "budget"` 的项，`budget.frozen=true` 或 `budget.status="over_cap"`；
- 服务日志/接口返回 `409 BUDGET_OVER_CAP`、`BUDGET_FROZEN`、`BUDGET_UNPRICED_APPROVAL_REQUIRED`（批准计划时）或 `NOT_OVER_CAP`（点错按钮时）；
- 任务页预算条显示上限、已登记花费、未定价步骤数。

**为什么**：v5 的规则是"先估后花、超限冻结、创始人点批"：
- 计划里有模型调用没登记价目（`unpriced_count>0`）→ 批准时需要明确勾选 `allow_unpriced`（"我知道有 N 个步骤价目未登记…"）；
- 估算上限高于当前单笔上限 → 需 `allow_over_cap`（"我明确批准超额"）；
- 执行中登记的实际花费累计超过上限 → 预算自动冻结并阻塞，等你批准超支。

**怎么做**

1. 在任务页 **阻塞/待批卡**里处理：`预算超支` 卡片填"说明（可选）"→ 勾选"我确认批准这次超支、把上限调高并解冻预算（清空阻塞后继续执行）"→ 点 **"批准超支并继续"**（等价接口 `POST /api/v5/orders/<id>/resolve-budget`，需确认；新的上限必须 ≥ 已登记的实际支出）。
2. 若只是计划审批时选错：回到待批准页面重新勾选 `allow_unpriced` / `allow_over_cap` 后"批准计划与预算，开始执行"；或者先在 **设置 → 预算上限与预警线** 调高 `单笔预算上限（CNY）` 再批（改设置会写 `var/v5/settings-ledger.jsonl`）。
3. 管家侧：拿不到账单时不要瞎填金额——用 `node apps/steward/v5-chat.mjs cost --order <id> --unknown --note "账单未出"` 保持"未确认"，不要为绕过冻结填假花费。
4. 每次超支批准都留审批记录；批准人（创始人）与登记执行人分开，不要由执行方替你点批准。

**怎么确认好了**

- 任务页 `budget.frozen` 变为 `false`、`blockers` 清空、状态回到执行/待验收；
- `var/v5/ledger.jsonl` 与任务页审批记录里有这次批准的时间、说明和新上限。

---

## 5. 预设休眠（工单卡在"待唤醒岗位"）

**你会看到**

- 任务页状态"待唤醒岗位 / 待唤醒"，或执行到某步时报 `409 WAKE_REQUIRED`，消息列出等哪个 `preset_id`（如 `xx(role-id)`）；
- **军团**页对应岗位卡片是"休眠"，顶部提示"N 张工单在等这些岗位被唤醒"；`counts.woken` 不含它。

**为什么**：v5 军团默认只有 9 个在岗预设（`ai-steward`、`dc-01-01`、`dc-02`、`dc-04`、`dc-12`、`dc-16-01`~`04`），其余 26 个默认休眠，不接单。休眠岗必须**创始人明确确认 + 写原因 + 记台账**才唤醒；这是保护，不是故障。

**怎么做**

1. 打开门户 **军团**（`/#legion`），筛选"休眠"或按上方待唤醒工单提示找到岗位卡。
2. 在卡片 **唤醒审批** 里填"唤醒原因（≥4 字，写入台账）"（例如"工单 V5-… 需要 xx 出手"）。
3. 勾选"我确认唤醒「岗位名」（preset id），并同意记入唤醒台账（谁批准、何时、为何）"→ 点 **"确认唤醒并记台账"**。
4. 唤醒后等待该岗位的工单会**自动继续**，不需要重新下单。台账在 `var/v5/legion-ledger.jsonl`，军团页底部"唤醒台账"可查。
5. 用完后想让它回休眠：展开卡片"让它回休眠（需确认，也记台账）"，填原因（≥4 字）并确认。若还有未完成工单需要它，会被 `PRESET_IN_USE` 拒绝，先结单或换岗，不要强关。
6. 如果军团页根本没有这个岗位：先修 Phase 0 的 roster/挂载（`npm run v5:check` 的 phase0 项），不要手工往 `var/v5` 里造岗位。

**怎么确认好了**

```powershell
# 门户军团页该岗位变为"已唤醒 · 在岗"；或看台账文件最后一行
Get-Content var/v5/legion-ledger.jsonl -Tail 1
# 任务页状态离开"待唤醒"，继续到执行/待验收
```

---

## 附：快速判断"这是不是 v5 的问题"

| 现象 | 先看 | 常见结论 |
| --- | --- | --- |
| 页面完全打不开 | 终端是否还有 `npm start` | 服务未启动（第 1 条） |
| 能开页面但岗位模型是 `—` | `npm run v5:check -- --json` → `phase0.modelBindings` | 模型未绑（第 2 条） |
| 成片/图文都齐但发布不了 | 平台登录态、外部发布声明 | 渠道未登录（第 3 条），手工发布 |
| 工单突然 blocked | 任务页预算卡 / `budget.frozen` | 超限冻结（第 4 条） |
| 工单等某个岗位 | 军团页待唤醒提示 | 预设休眠（第 5 条） |
| 只是想确认交付是否可信 | `npm run v5:check` + `docs/v5/delivery-ledger.json` | 以 ledger 的 gates/gaps 为准，不以本手册为准 |

> 本手册只描述恢复动作；**当前是否可干活、哪些旗标仍是 false、创始人签字是否 PENDING，一律以 `docs/v5/delivery-ledger.json` 与 `docs/v5/final-report.md` 的当次检查为准**。
