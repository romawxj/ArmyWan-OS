# packages/research — RQ-302 只读取证与引用简报（Agent-Reach）

本包实现 v3 的 **RQ-302**：把 Agent-Reach 的本地渠道能力收窄为「只读、可审计、可缓存、可登记」的调研取证层，并产出一份带来源哈希的调研简报。它不发起任何外部写操作，不做付费调用，不保存登录状态。

- 设计/验收说明：[docs/v3/rq-302.md](../../docs/v3/rq-302.md)
- 演练证据：[evidence/v3/rq-302/](../../evidence/v3/rq-302/)
- 策略文件：[policies/research-channels.yaml](../../policies/research-channels.yaml)
- 简报 schema：[schemas/v3/research-brief.schema.json](../../schemas/v3/research-brief.schema.json)
- 登记簿：[knowledge/research-sources.yaml](../../knowledge/research-sources.yaml)（当前基线 `knowledge/sources.yaml` **未**改动）
- 最新简报：[knowledge/research-briefs/latest.json](../../knowledge/research-briefs/latest.json)

## 模块

| 文件 | 职责 |
| --- | --- |
| `index.mjs` | 公共出口（只导出本包 API，不引入宿主/UI 依赖） |
| `errors.mjs` | `ResearchError` 与稳定的 `ERROR_CODES` / `errorPayload` |
| `guards.mjs` | 参数守卫：凭证类 key 检测（`CREDENTIAL_KEY_RE`）、纯对象判定、深拷贝 |
| `policy.mjs` | 解析/校验 `policies/research-channels.yaml`；14 个渠道、7 类知识源、有效期、fail-closed 规则 |
| `adapter.mjs` | `LocalCorpusAdapter`（本地合成夹具）、`AgentReachCliAdapter`（Agent-Reach CLI 只读适配，注入式 run，不自动触网） |
| `cache.mjs` | 72h 只读响应缓存，key = sha256(canonicalJson({channel,action,params}))，落盘 `knowledge/research-briefs/cache/` |
| `gateway.mjs` | `ResearchGateway`：唯一出口；动作白名单、凭证拒绝、缓存命中/复用、内容哈希、审计 JSONL、统计 |
| `brief.mjs` | `buildBrief`（无来源自动降级 hypothesis）、AJV 2020-12 schema 校验 + 语义校验 |
| `registry.mjs` | 七类知识源登记、按类别 `fresh_until`、`latest.json` + history、只读 `freshnessReport` |
| `portal.mjs` | `loadResearchPortalState({root, now})` 给 portal 读取的稳定视图 |
| `cli.mjs` | 只读 CLI：`channels` / `portal-state [--now ISO]` / `freshness [--now ISO]` / `validate <brief.json>`（`--root DIR` 可选） |

## 公共 API（from `packages/research/index.mjs`）

```js
loadResearchPolicy({ root, policyFile })      // 解析策略；弱策略/非 strict/非 read_only 直接抛错
portalChannels(policy)                        // [{id,label,enabled,read_only}]
SEVEN_CATEGORIES                              // ['product','brand','audience','evidence','business-goal','material','platform-rule']

new ResearchGateway({ root, policy, adapter, clock, cache, auditFile })
gateway.search(channel, query, {limit})       // 只读 search
gateway.read(channel, url)                    // 只读 read
gateway.discover(channel, {query, limit})     // search 优先，无 search 的渠道回退 hot / hot_posts / hot_stocks
gateway.dispatch(channel, action, params)     // 其他只读动作；白名单外一律 READ_ONLY_VIOLATION
gateway.snapshotStats() / gateway.auditJsonLines()

buildBrief({ root, policy, topic, findings, createdAt, provenanceClass, provenance })
validateBriefSchema(brief, {root})            // 仅 JSON Schema
validateResearchBrief(brief, {root, policy})  // schema + 语义（stats/brief_id/哈希/状态一致性）
expectedBriefId(topic)                        // rb-<sha256(topic.trim().toLowerCase()).slice(0,12)>

registerBrief({ root, policy, brief, now })   // 写登记簿 + latest + history；幂等（同 brief 重登记去重）
freshnessReport({ root, policy, now })        // 纯读；返回过期条目与复采提醒
loadResearchRegistry({root, policy})

loadResearchPortalState({ root, now })        // portal 用：见下
AgentReachCliAdapter / buildAgentReachArgv / parseAgentReachEnvelope
```

### Gateway 语义

- **只读白名单**：`read_only.allowed_actions` 解析为 READ_ONLY 集合；`post` / `comment` / `publish` 等任一未列动作在 `dispatch()` 入口即被拒绝（`READ_ONLY_VIOLATION`），adapter 永远不会被调用。
- **未知即拒绝**：策略 `read_only.unknown_policy: deny`、`mode: strict`；若策略被改弱（非 strict / 非 read_only / 无效 YAML）加载即抛 `POLICY_INVALID`。
- **凭证不入库**：`cookie/token/password/secret/authorization/session/api_key/...` 等参数 key 在进入 adapter 前被拒（`CREDENTIAL_PARAM_REJECTED`），审计只记参数键名、不记值；登录态留在本机渠道侧，本包不读不存。
- **缓存**：只读响应按 `(channel, action, params)` 的 canonical JSON 哈希落盘；TTL 72h；过期后重新抓取并覆盖。缓存条目包含 `content_hash` 与 `fetched_at`，第 2 次相同调用 0 次 adapter 调用。
- **来源指纹**：每条归一化 item 的 `content_hash = sha256(content)`（`sha256Hex`）；`fetched_at` 由注入时钟生成并固定在缓存里。
- **审计**：`audit-log.jsonl` 逐条 `{seq, at, channel, action, params_hash, cache, outcome, duration_ms}`；blocked 事件记录拒绝码。

### 简报（`armywan.research-brief.v1`）

- `claims[]` 每条：`id, statement, category, classification(evidence|hypothesis), confidence, source`。
- `evidence` 的 `source` 必须含：`url`（https 或本地 fixture 域）、`channel`（必须是已启用渠道）、`fetched_at`、`content_hash`（64 位 sha256）。
- **自动降级**：`buildBrief` 对 `source` 缺失/不合法（非 http(s)、渠道未启用、哈希/时间不合法）的 finding 强制 `classification:'hypothesis'`、`source:null`、`confidence ≤ 0.5`、`downgrade_reason` 为 `no_source` 或 `invalid_source`；调用方无法用 confidence 绕过。`validateResearchBrief` 会重算 stats/brief_id，篡改 evidence/hash/stats 即校验失败。
- `registration`：`{status:'unregistered'|'registered', registered_at, registry_path, entry_ids, valid_until}`。
- 七类有效期（`policies/research-channels.yaml` `validity_days`）：product 14d、brand 30d、audience 30d、evidence 14d、business-goal 90d、material 30d、platform-rule 7d。**简报 `valid_until` 取七类中最早到期的那个（platform-rule 7d）**；每条 evidence 条目写自己的 `fresh_until`；hypothesis 条目不设 `fresh_until`、不参与过期提醒。

### 登记与复采

- `registerBrief` 写 `knowledge/research-sources.yaml`（entries 以 `research:<category>:<brief_id>:<claim_id>` 为 id；`briefs` 里存 brief 级元数据），同时写 `knowledge/research-briefs/latest.json` 与 `history/<brief_id>.json`；同 `brief_id` 重登记是幂等替换。
- `freshnessReport({now})` 纯读：返回 `{checked_at,total_entries,evidence_entries,hypothesis_entries,active_evidence_entries,expired_evidence_entries,expired_entries,briefs,expired_briefs,reminders}`；有 `reminders[] = {kind:'refetch', action:'refetch', brief_id, topic, valid_until, categories, message}`。演练 `now+40d`：7 条 evidence 中 6 条过期（business-goal 90d 仍 active），brief 过期并产生 1 条 refetch 提醒。不改登记簿/最新简报。
- `loadResearchPortalState` 只读、**不抛异常**（坏文件/缺文件降到 warnings/status）：

```js
{
  generated_at,
  channels: [{ id, label, enabled, read_only }],   // 14 个；enabled 来自策略开关
  cloud_mcp: { enabled:false, mode:'on_demand' },
  upstream: { repo, commit },
  warnings: [],
  brief: {                                          // 无简报时仍返回对象
    status,                 // 'missing' | 'draft' | 'fresh' | 'expired' | 'invalid' | 'policy_invalid' ...
    brief_id, topic, registration_status, created_at, registered_at, valid_until,
    claims_total, evidence_claims, hypothesis_claims, hashed_sources,
    categories, provenance_class, reminders, source, registry_path,
    freshness, needs_refetch, days_remaining
  }
}
```

Portal 接入方只需 `import { loadResearchPortalState } from '../../packages/research/index.mjs'`（按实际相对路径）并渲染 `channels[].enabled/read_only` 与 `brief.status`；不需要也不应该直接解析内部缓存/YAML。

## 演练与测试

```powershell
node tools/research-drill.mjs                          # 合成夹具演练 → evidence/v3/rq-302/
node --test tests/research-brief.test.mjs              # 12 项 RQ-302 测试
node scripts/check-legacy-paths.mjs                    # 新代码不得 import 遗留目录

# 只读 CLI（portal/验收排障用）
node packages/research/cli.mjs channels
node packages/research/cli.mjs portal-state
node packages/research/cli.mjs freshness --now 2027-02-10T00:00:00Z
node packages/research/cli.mjs validate evidence/v3/rq-302/brief.json
```

- 演练入口：`tools/research-drill.mjs`（全程使用本地合成夹具 `LocalCorpusAdapter`，`http_backend_calls_in_drill: 0`）。
- 当前结果：**drill 58/58 checks**，`elapsed_ms` ≈ 320ms（见 `evidence/v3/rq-302/drill-result.json` 与 `run.log`）；`node --test tests/research-brief.test.mjs` 12/12 pass；全量 `npm test` 105/105 pass。
- 演练流程：加载策略 → 写合成语料 → 7 个渠道只读发现+读取（13 次调用，7 条哈希来源）→ 尝试 2 个平台写动作 + 1 个带凭证参数（3 次拒绝，0 外部写）→ 生成 7 证据 + 2 自动降级假设 → 按七类登记 → 读 portal 状态 → 相同调用第 2 遍 13/13 命中缓存、0 adapter 调用 → `now+40d` 只读复采探测。

## 边界与注意

1. **演练是合成夹具**（`provenance_class:'synthetic-fixture'`，`fixture.armywan.local` URL，文中标明合成）；未调用真实 Agent-Reach、未访问外网、未使用任何账号/cookie。`AgentReachCliAdapter` 只做 argv/env 映射与 envelope 解析并有单测（注入 run），尚未对真实二进制做联调。
2. `LocalCorpusAdapter` 只支持 `search` / `read` / `hot` / `hot_posts` / `hot_stocks` 动作；`xueqiu` 上游无 `read`，演练中直接引用其 `hot_posts` 发现项（同样带内容哈希/fetched_at）；`v2ex` 用 `hot` 回退。
3. 演练的缓存与审计写在 `evidence/v3/rq-302/`（`audit-log.jsonl`、`audit-pass2.jsonl`），不触碰真实运行期审计文件；`knowledge/research-briefs/cache/` 是真实缓存目录，演练写入 13 个只读缓存文件。
4. 基线 `knowledge/sources.yaml` 未改；本包新增独立登记簿 `knowledge/research-sources.yaml`。全局校验器若需要把 research 登记纳入，由 lead 在 `tools/verify.mjs` / 校验器接线（本任务写入范围不含）。
5. Portal 文件不在本任务写入范围；`loadResearchPortalState` 已导出，等待 portal agent 接线。
