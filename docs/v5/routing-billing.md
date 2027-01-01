# Routing billing verification — RQ-323 (task-19)

Checked **2027-01-01** (Asia/Shanghai) against the founder's live DSH desktop profile and public official provider pages. This is a read-only billing investigation; it made **no provider call**, opened **no console**, and changed **no registry, generator, portal or release flag**.

> **Verdict: `NOT_CONFIRMED` / account-level `UNKNOWN`.** No account plan, quota, usage, invoice, discount or actual charge was observed. Public list prices are known; they are not this account's bill.
>
> **Risk: HIGH.** The live route named `qwen-token-plan-cn` points at `dashscope.aliyuncs.com` and stores a legacy `sk-`-class key, while official Token Plan material requires `token-plan.maas.qianwenaiapi.com` and a dedicated `sk-sp-` key. The route name alone must not be read as a subscription, and the official docs warn that the wrong key/base URL produces pay-as-you-go charges that Credits cannot offset or refund. Treat this route as paid and unverified until the founder completes the console checks below.

Machine-readable roll-up: [summary.json](../../evidence/v5/routing/billing/summary.json) (`providers`, `public_pricing`, `founder_console_checks`, `evidence_standard`, `recommended_registry_fields`, `cost_status_language`). Extraction/citation record: [sources.md](../../evidence/v5/routing/billing/sources.md). Provider onboarding procedure: [routing-provider-onboarding.md](routing-provider-onboarding.md).

## 1. Bottom line

| Route | Intended billing shape | What local evidence actually shows | `cost_status` | Gated? |
|---|---|---|---|---|
| `qwen-token-plan-cn` — `deepseek-v4.1-flash-1214`, `glm-5.3`, `qwen3.8-flash` | `subscription_quota` (Token Plan Credits, per plan §5) | Provider id/name says Token Plan, but base URL is DashScope paygo-style and the referenced credential is in the legacy `sk-` family, not `sk-sp-`. Subscription existence, Credits total/used/reset and any paygo charges are unobserved. | **`NOT_CONFIRMED`** | Recommendation: gate text too until clarified. Registry is owned by routing-registry; at check time the provider had `gated: false`. |
| `happywan` (video, `per_generation`) | Pay per generated video; must be pre-estimated and gated | Public Beijing list price is known (0.30/0.60/1.20 CNY per input or output video second at 480P/720P/1080P); no free quota listed. Two real staging tasks at 480P/5 s passed, but their `cost.amount` is `null` and `billing_status` is `NOT_CONFIRMED`. Actual discount/charge/quota unknown. | **`NOT_CONFIRMED`** | **Yes**, `gated: true` is correct. |
| `wan2.7-image-pro` (image, `per_generation`) | Pay per successful generated image; must be pre-estimated and gated | Public Beijing list price 0.50 CNY/image plus a 50-image newcomer quota (90-day window, Beijing only); applicability/balance and images generated on this account are unknown. | **`NOT_CONFIRMED`** | **Yes**, `gated: true` is correct. |
| `media_speech` (reserved) | Not a connected route | Tier has no primary/eligible provider, `status: UNVALIDATED`, `billing_mode: null`. No speech provider is onboarded and no speech billing recommendation applies. | n/a | **Yes**, reserved/gated. |

No model may be described as "verified billing", "quota confirmed", "subscription active", "free", "charged 3.00 CNY" or "invoice total" without a dated console artifact. The exact allowed/rejected evidence is in [§7](#7-evidence-standard--what-can-and-cannot-change-cost_status) and in `summary.json.evidence_standard`.

## 2. Scope, method and secrets

- **In scope:** local DSH provider configuration, installed plugin configuration/source, local credential-store metadata (names and key-family prefix class only), the routing registry at check time, and public official Qwen Token Plan / Alibaba Cloud Bailian pricing and API documentation.
- **Out of scope / not accessed:** the founder's Qwen or Alibaba Cloud console, account identity, billing statements, invoices, quotas, usage, discounts, enterprise contract, any provider API call. Those remain **UNKNOWN / NOT_CONFIRMED**.
- **Secrets:** no credential value was copied into any artifact. The local credential store was parsed in memory only to list reference names and classify the leading `sk-` key-family class. No suffix, hash, length, full key or screenshot is recorded. Portal/registry/docs/evidence must keep only `api_key_env` **names**; values belong only in the founder's DSH credential store.
- **Public retrieval:** direct official URLs were read. The web-search backend was unavailable (it returned an HTTP 402 "Insufficient Balance"); that is a search-tool error, not a Qwen account statement, and no search snippets were used as price evidence. The full source list with retrieval notes is [sources.md](../../evidence/v5/routing/billing/sources.md).
- **No fabricated evidence:** there are no console screenshots. Public pages are cited by URL only. The staging video files and provider task ids are real runtime evidence for reachability, not billing evidence.

## 3. What the local DSH setup contains (and does not)

### 3.1 Text provider — `llm-pi-ai`

Live profile: `%USERPROFILE%/.dsh/profiles/desktop` (`cordis.patch.yml`). Non-secret values only:

| Field | Observed value |
|---|---|
| Provider id | `qwen-token-plan-cn` |
| Base URL | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| Credential reference | `apiKeyEnv: QWEN_TOKEN_PLAN_CN_API_KEY` |
| Models configured | `deepseek-v4.1-flash-1214`, `glm-5.3`, `qwen3.8-flash` (display names: DeepSeek V4.1 Flash 1214, GLM-5.3, Qwen3.8 Flash) |
| Default agent model | `qwen-token-plan-cn / deepseek-v4.1-flash-1214` |
| `api` override | absent (uses the DSH default protocol for this profile) |

The DSH `llm-pi-ai` provider-profile definition has fields for display name, `apiKeyEnv`, `api`, `baseURL`, `models`, overrides, compatibility, context/token defaults, headers, transport and retry. **There is no subscription, quota, Credits, usage, price, invoice or cost field.** `apiKeyEnv` is documented as a credential reference (environment-variable name) resolved per request through `ctx.credentials`. DSH config therefore cannot answer "which billing bucket was charged?"; at best the registry can hold the intended billing mode, and the console can establish the actual one.

### 3.2 Image/video/vision plugin — `@dsh-gis/dsh-qwen-image-generate`

| Field | Observed non-secret value |
|---|---|
| Installed version | **1.8.0** (the staging record cites plugin **1.7.0**; live code is not byte-identical to the verified snapshot) |
| Live plugin config | `apiKeyEnv: QWEN_HAPPYWAN_API_KEY`; image endpoint `https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`; video endpoint `https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis` |
| Default models | image `wan2.7-image-pro`; video `happywan`; vision `qwen3.8-flash` |
| Live video defaults | `480P`, `5` s, `16:9` |
| Vision credential ref | `QWEN_TOKEN_PLAN_CN_API_KEY` |
| Local credential store | `QWEN_HAPPYWAN_API_KEY` and `DASHSCOPE_API_KEY` are **absent**. References present: `ANTHROPIC_API_KEY`, `QWEN_TOKEN_PLAN_API_KEY`, `QWEN_API_KEY`, `QWEN_TOKEN_PLAN_CN_API_KEY`, all in the legacy `sk-` class. No `sk-sp-` or `sk-ws-` class was observed. No relevant `QWEN_*`/`DASHSCOPE_*` variable in process env; no `.env` at repo, `.dsh` or profile roots. |
| Plugin credential resolution | Image/video call `resolveAnyApiKey(ctx, [config.apiKeyEnv, ...config.apiKeyEnvAliases])`; default aliases include `QWEN_TOKEN_PLAN_CN_API_KEY`, `QWEN_API_KEY`, `QWEN_TOKEN_PLAN_API_KEY`. Vision uses the configured Token Plan reference directly. Resolution tries the credential store, then process env, first non-blank wins. |
| Plugin ledger/manifest | Records generated files and pending provider tasks only. No charge, quota, invoice or usage amount. Staging record confirms the provider tool result/manifest carried none. |

**Static inference (not runtime-tested here):** because `QWEN_HAPPYWAN_API_KEY` is not present, image and video resolve through the alias list and will use `QWEN_TOKEN_PLAN_CN_API_KEY`; vision uses it directly. Text, image, video and vision may therefore all share the same legacy credential layer. A dedicated credential reference would make attribution possible, but is not by itself a billing confirmation.

**Version drift:** the plugin README describes the ArmyWan fork of upstream 1.7.0 (2026-12-26), repointed to DashScope pay-as-you-go with `sk-ws-`/`sk-` keys, while upstream Token Plan used `token-plan.maas.qianwenaiapi.com` with an `sk-sp-` key. The live install is 1.8.0 and the staging verification was 1.7.0. Confirm the installed version before relying on staging behaviour for production.

### 3.3 Sources in the repo that are **not** billing evidence

- `integrations/happywan-staging/verification.json` — status `RUNTIME_TEST_PASSED_STAGING_ONLY`: two real successful calls (text-to-video and image-to-video with first frame), `happywan`, 480P, requested 5 s, outputs 5.041667 s at 854×480; provider tasks recorded. Its `cost.amount`, `cost_record.actual_amount` and `estimated_amount` are all **`null`**, `billing_status: NOT_CONFIRMED`. Basis only for the public-list **estimate**: 2 calls × 5 s × 0.30 CNY/s = **3.00 CNY** before discount/rounding — `ESTIMATE_ONLY_NOT_CONFIRMED`, not a charge.
- Plugin outputs, manifests, local ledgers, provider task ids and HTTP 200 responses prove reachability at most. They do not reveal which billing bucket or price applied.
- Public list prices and docs prove only what the provider publishes.

## 4. Public official pricing and rules (not account state)

All prices below are **public official list prices retrieved 2027-01-01**. They are not invoices; promotions, discounts, free quotas, plan eligibility and region availability must be confirmed in the console. Full citations and extraction notes: [sources.md](../../evidence/v5/routing/billing/sources.md).

### 4.1 Qwen Token Plan

| Topic | Public statement |
|---|---|
| Product | 千问AI平台 Token Plan subscription for AI models, metered by **Credits** (not tokens), personal and team plans; current region 华北2（北京） |
| Endpoint and key | Plan-specific domain `token-plan.maas.qianwenaiapi.com` and a dedicated `sk-sp-` Token Plan API key. Paygo regional endpoints are not applicable. Paygo keys are `sk-ws-` (older `sk-`); they cannot deduct subscription Credits. |
| Official DSH provider ids | personal `qwen-token-plan-individual-cn`; team `qwen-token-plan-cn`. For a built-in Token Plan provider the official guide says to delete custom `api`/`baseURL` lines. A custom provider example uses `https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1`, `api: openai-completions`, `compat.supportsDeveloperRole: false`. |
| Deduction order | Subscription monthly plan quota first, then top-up balance. When exhausted, calls are blocked; there is **no automatic paygo conversion**. Reset per subscription month on the subscription date, not the 1st; unused plan quota is not carried over. |
| Wrong key/URL warning | Official usage/quota page lists using the wrong key/Base URL as a common cause of unexpected **pay-as-you-go** charges (e.g. using paygo `cn-beijing.maas.qianwenaiapi.com` or a Coding Plan key with Token Plan). Paygo charges already incurred **cannot be offset or refunded** by Token Plan Credits. |
| Usage views | 工作台 → 用量分析 → Token Plan: personal `https://platform.qianwenai.com/home/analytics/token-plan/individual`; team `.../team`. Shows total Credits, used Credits and percentage. Third-party tools may show fewer tokens than the console because hidden prompts, tool schemas, history and reasoning are counted. |
| Personal list prices | Lite ¥39/月 for 20,000 Credits (displayed promo ¥19.5); Essential ¥79/月 for 45,000 (promo ¥39.5); Standard ¥139/月 for 80,000; Pro ¥312/月 for 200,000. Top-up ¥100 = 20,000 Credits; max 5 held; one-month validity; no refund. Page's promo end was 2027-01-01 00:00 UTC+8 — treat promo figures as expired/unreliable and confirm in console. Five API keys per account share Credits. |
| Team list prices | 标准 ¥150/seat/月 for 25,000 Credits; 高级 ¥550/seat/月 for 100,000; 尊享 ¥1,298/seat/月 for 250,000. Team top-up ¥5,000 = 625,000 Credits, shared across seats, one month validity. |
| Supported models relevant here | Team list includes `deepseek-v4.1-flash-1214`, `glm-5.3`, `qwen3.8-flash`, `wan2.7-image-pro`, `wan2.7-image`, `wan3.0-video`, `happywan`. Support in a catalogue does not establish this account's billing or eligibility. |
| Discounts | Limited-time night discount 22:00–08:00 on some qwen models (40%); DeepSeek off-peak 50% on selected models including `deepseek-v4.1-flash-1214` (peak weekdays 9–12/14–18; other times and weekends/holidays all day). Confirm live promotions in the console before estimating. |
| **Usage restriction** | Official team material limits Token Plan to **interactive use in compatible AI coding/agent tools** and excludes **automated scripts or application backends**. Automated ArmyWan routing on a team plan is a compliance question for the founder/provider. |
| Free trial | FAQ: no free trial credits on Token Plan plans. |

### 4.2 HappyWan video — public list price

| Region / variant | 480P | 720P | 1080P | 4K | Free quota |
|---|---|---|---|---|---|
| Beijing — `happywan` (input / output, CNY per video second) | 0.30 / 0.30 | 0.60 / 0.60 | 1.20 / 1.20 | — | **None listed** (all regions) |
| Beijing — `happywan-prime` (input / output) | 0.27 / 0.45 | 0.54 / 0.90 | 1.08 / 1.80 | 1.98 / 3.30 (4K HDR 1.98 / 3.80) | None listed |

- Billing rule: input video and output video are both billed by video second; the unit price depends on the output-video resolution. Audio on/off is the same price. Video extension bills input video and extended segment (full clip plus input for bidirectional), so a longer output can cost more than the output seconds alone. Confirm the exact rule before estimating any non-t2v job.
- API host: official HappyWan documentation says the HappyWan series can **only** be called through the workspace-specific `{WorkspaceId}.{region}.maas.aliyuncs.com` domain, and `dashscope.aliyuncs.com` is not supported. The installed plugin and the successful 480P/5 s staging calls use `dashscope.aliyuncs.com`. Staging success proves runtime reachability, not production compliance or tariff. Founder must confirm the intended workspace host/region/key in the console.
- Staging estimate: two 5 s 480P calls × 0.30 CNY/s ≈ **3.00 CNY** at list, `ESTIMATE_ONLY_NOT_CONFIRMED`; actual promo/discount, rounding, quota and invoice are unknown.

### 4.3 `wan2.7-image-pro` — public list price

| Item | Public statement |
|---|---|
| Beijing list unit price | **0.50 CNY per generated image** (wan2.7-image 0.20; wan2.6-image 0.20) |
| Free quota | Beijing only: **50 images**, valid 90 days from activation/model release/approval (whichever is later). Whether this account still has any/all of it is **unknown**. |
| Billing rule | Billing is by **successfully generated images**; failed calls do not charge and do not consume the newcomer free quota. `n` multiplies generated images. Call settings that produce multiple images therefore multiply cost. |
| What is unknown | Number of images already generated on this account, free-quota balance, any discount, and actual charge. No account-specific estimate is possible; do not invent one. |

## 5. Account-level status — all `UNKNOWN`

| Account question | Status |
|---|---|
| Does a Token Plan subscription exist? Which tier/seats/period/reset date? | **UNKNOWN / NOT_CONFIRMED** |
| What is the Token Plan Credits total, used, remaining; when does it reset? | **UNKNOWN / NOT_CONFIRMED** |
| What key family is actually stored under `QWEN_TOKEN_PLAN_CN_API_KEY`? Is it accepted by Token Plan? | Local prefix class is legacy `sk-`, which official docs say is **not** the Token Plan key. Account-side key identity/status: **UNKNOWN**. |
| Have the text calls incurred pay-as-you-go charges, how much, on which invoice? | **UNKNOWN / NOT_CONFIRMED** |
| What were the actual charges/discounts for the two happywan staging calls? | **UNKNOWN / NOT_CONFIRMED** (staging record has null amounts) |
| What did wan2.7-image-pro generate on this account; what free-quota balance remains? | **UNKNOWN / NOT_CONFIRMED** |
| What account/workspace/region are the local credentials bound to? Is automated team-plan routing permitted? | **UNKNOWN** |
| Actual invoice total or payment method | **UNKNOWN / not accessed** |

No console login was attempted. There are no console screenshots. This task cannot read account state.

## 6. Billing-form risk and why the label is not enough

1. **Name vs configuration.** The provider id is `qwen-token-plan-cn` (the team Token Plan id in the official DSH guide), but the live `baseURL` is the DashScope paygo-style host and the key class is legacy `sk-`. The official guide says built-in Token Plan should not override `api`/`baseURL`, and the official usage page says wrong key/Base URL leads to paygo charges. Billing form therefore cannot be inferred from the id; the plausible alternative is ordinary pay-as-you-go.
2. **Credential aliasing.** Because `QWEN_HAPPYWAN_API_KEY` is absent, image/video fall through to `QWEN_TOKEN_PLAN_CN_API_KEY`; vision uses it directly. All four modalities likely share one legacy credential, so even a later key swap affects more than text.
3. **Plan terms.** Team Token Plan material restricts use to interactive coding/agent tools and excludes automated scripts/application backends. Automated routing may not be permitted on that plan. This is a founder/provider question (C9).
4. **Endpoint scope.** Official HappyWan docs require the workspace `maas.aliyuncs.com` host while the plugin/staging use `dashscope.aliyuncs.com`. Do not claim the current endpoint is officially compliant or that the staging success defines production billing.
5. **No runtime/account test was performed by this task.** The inference about credential fallback is static code reading. Only the founder's console can settle actuals.

## 7. Evidence standard — what can and cannot change `cost_status`

**Only dated account-level evidence from the signed-in provider console** (or an official invoice/billing statement tied to the founder's account) may change `billing_mode`/`cost_status` from conservative defaults. Store it under `evidence/v5/routing/billing/console/`, redacted for keys/personal data, and cite the path with capture date/time and the fields observed.

**Not sufficient on their own:**

- **A self-reported founder instruction** — e.g. "we bought the Token Plan", "treat the key as subscription quota". Record it as `owner_note`/context only. Because only the founder can read the console, the missing evidence is their dated console artifact, not their recollection.
- **The current key, key name or prefix** — a configured `api_key_env` proves only that a reference exists. Legacy `sk-` is not Token Plan; even an `sk-sp-` prefix would not prove an active subscription, quota, reset cycle or absence of paygo charges.
- **A route name, provider id or URL containing "token-plan"** — not billing evidence; the live mismatch proves why.
- **A successful call, generated file or provider task id** — proves reachability, not the billing bucket. Staging cost fields are `null` / `NOT_CONFIRMED`.
- **Public list prices, docs or catalogues** — published rules only; no account discount, free-quota balance or invoice.
- **Local manifests, ledgers, token counters or estimates** — label any derived number `ESTIMATE_ONLY_NOT_CONFIRMED`. Never call it measured or "free".

Until a console artifact and explicit founder approval exist, keep `cost_status: NOT_CONFIRMED`, quotas null with `status: NOT_CONFIRMED`, budgets `allow_paid: false` with caps `0`, and treat unknown-cost calls as paid and blocked. This is the machine-readable `evidence_standard` object in [summary.json](../../evidence/v5/routing/billing/summary.json).

## 8. Recommended registry fields (recommendation only — registry owned by routing-registry)

This task's write scope excludes `integrations/dsh-settings/model-registry.yaml`; the observed registry was not edited. The registry may have advanced since check time; apply the same language and re-read it before changing. Exact machine-readable recommendations are in `summary.json.recommended_registry_fields`.

### 8.1 Shared rules

- Keep `cost_status: NOT_CONFIRMED` and a specific `cost_status_source` on every model/provider until console evidence exists. Also record **`billing_mode_source`** as `NOT_CONFIRMED` / registry-intent-only: the current `subscription_quota`/`per_generation` labels come from plan §5 design intent, not from account evidence. Never fill `quota.total`, `quota.reset_cycle` or `quota.used_estimate` with guesses; null + `NOT_CONFIRMED` means unknown.
- `per_generation` requires `gated: true` on provider, model, tier and segment. Also recommend gating the unconfirmed text route so budget treats it as paid (plan §5: before verification, budget runs as paid). At check time the registry had `gated: false` for the qwen provider; recommend changing that to `true` or documenting the founder's paid gate explicitly.
- Do not claim a free or included quota from a public page; the image 50-image quota and any plan Credits are account-level unknowns until C1–C3/C8.
- Keep `price_ref: null` vs public snapshot separate: you may attach a public price reference/snapshot for estimation, but keep `cost_status: NOT_CONFIRMED` and label it list price, not account tariff.
- Only `api_key_env` names belong in registry/portal (`QWEN_TOKEN_PLAN_CN_API_KEY`, `QWEN_HAPPYWAN_API_KEY`); no values.

### 8.2 `qwen-token-plan-cn` provider and three text models

- `billing_mode`: at check time the registry uses `subscription_quota` as the intended label and `cost_status: NOT_CONFIRMED`. That is acceptable only if the registry/schema clearly marks it as intended/unverified; the conservative alternative is to avoid implying a verified subscription entirely. If the schema supports it, add `billing_mode_status: NOT_CONFIRMED` / evidence note; do not claim a verified subscription quota.
- `cost_status`: **`NOT_CONFIRMED`**; all three models remain `UNVALIDATED` until real capability/job trials per plan §6 (trials are another task's scope).
- `billing_mode_source`: **`NOT_CONFIRMED`** — registry/plan §5 intent only, no console evidence; local static evidence (DashScope host + legacy `sk-` key) suggests pay-as-you-go likely, actual form UNKNOWN.
- `quota`: `{total: null, reset_cycle: null, used_estimate: null, status: "NOT_CONFIRMED"}`.
- `gated`: recommend **`true`** for provider and text models while billing is unconfirmed.
- `api_key_env`: `QWEN_TOKEN_PLAN_CN_API_KEY`; `endpoint_ref`: `dsh-existing-config`.
- `price_ref`: **null** (paygo price varies by model/input/output/promo; subscription Credits price is not an invoice).
- Suggested `cost_status_source` (exact wording also in summary):
  > Local DSH route qwen-token-plan-cn pins dashscope.aliyuncs.com and a legacy sk- credential; official Token Plan requires token-plan.maas.qianwenaiapi.com and an sk-sp- key. Billing form, Credits quota and usage are unconfirmed; treat as paid. Pending founder console verification (C1-C5).
- Suggested `cost_status_language`: **"NOT_CONFIRMED — local route uses a paygo-style DashScope host and legacy sk- credential; Token Plan subscription/quota not verified; treat as paid until founder confirms plan, key family, endpoint and console usage."**
- Minor flag observations (not billing evidence, registry owner to confirm semantics): `configured_in_dsh_settings: false` for `glm-5.3` and `qwen3.8-flash` understates live setup — both are in the `llm-pi-ai` model list and `qwen3.8-flash` is also plugin `defaultVisionModel`; `wan2.7-image-pro` is the plugin `defaultModel` though its flag was false.

### 8.3 `happywan` provider / model

- Keep `billing_mode: per_generation`, `cost_status: NOT_CONFIRMED`, `gated: true`, `api_key_env: QWEN_HAPPYWAN_API_KEY`, `endpoint_ref: dsh-plugin-config`. Record `billing_mode_source` as `NOT_CONFIRMED` (registry/plan design label; public list price retrieved, actual billing form/tariff unknown).
- `quota`: nulls + `status: NOT_CONFIRMED`; record `api_key_env_status: "declared but absent in local store; effective static fallback is QWEN_TOKEN_PLAN_CN_API_KEY"` if the schema/notes allow it — this helps attribution.
- `price_ref`: point at the public list price evidence (e.g. `evidence/v5/routing/billing/sources.md` or a dedicated snapshot) and mark `price_ref_kind: public_list_price_not_account_tariff`. Suggested snapshot: CNY per output video second, region `cn-beijing`: input `{480P:0.30, 720P:0.60, 1080P:1.20}`, output `{480P:0.30, 720P:0.60, 1080P:1.20}`, free quota none listed, retrieved 2027-01-01. This is a list price, not this account's tariff.
- Keep the staging verification cost fields null/`NOT_CONFIRMED`; if adding an estimate, use `3.00 CNY public-list estimate` labelled `ESTIMATE_ONLY_NOT_CONFIRMED`.
- Suggested `cost_status_source`:
  > Actual charge/discount/quota not confirmed. Public Beijing list price for happywan: 0.30/0.60/1.20 CNY per video second at 480P/720P/1080P (input video and output video), no free quota listed; two staging calls at 480P/5s give a public-list estimate of about 3.00 CNY, not an invoice. Quota and actual usage unknown. Pending founder console verification (C6-C7).

### 8.4 `wan2.7-image-pro` model

- Keep `billing_mode: per_generation`, `cost_status: NOT_CONFIRMED`, `gated: true`, `price_ref` public list snapshot (mark kind). Record `billing_mode_source` as `NOT_CONFIRMED` (registry/plan design label; public list price retrieved, actual billing form/tariff unknown).
- Snapshot: CNY 0.50 per successful image, region `cn-beijing`, free quota `{images: 50, region: cn-beijing, validity_days: 90, status: NOT_CONFIRMED}`, retrieved 2027-01-01. No paid image count is verified, so do not compute an account estimate.
- Suggested `cost_status_source`: **"NOT_CONFIRMED — public Beijing list price 0.50 CNY/image, 50-image Beijing newcomer quota (90-day window) applicability unknown; actual generated count, charge and quota balance unknown; per_generation gated:true."**
- `configured_in_dsh_settings` is observed false while the live plugin's `defaultModel` is `wan2.7-image-pro`; registry owner should confirm flag semantics.

### 8.5 Budgets and reserved speech

- Budgets at check time: `allow_paid: false`, per-task cap `0`, per-generation cap `0`, unknown-cost policy "treat as paid and blocked", over-cap "freeze pending approval". Recommendation: keep these until console evidence and explicit founder approval; even after confirmation, paid actions remain subject to the existing `allowPaid` gate.
- `media_speech`: leave `primary: null`, `eligible: []`, `gated: true`, `status: UNVALIDATED`, `billing_mode: null` (both tier and `producer_speech` segment). The plan's example of a speech overflow channel is **reserved**; the onboarding guide has a dedicated reserved DRAFT example, [speech-overflow-channel.reserved.example.yaml](../../evidence/v5/routing/billing/examples/speech-overflow-channel.reserved.example.yaml), validated only as a placeholder. It is not connected, not registered and not trial evidence. Do not register a placeholder as connected; no speech billing applies until a real speech provider completes the six-step onboarding with real trials.

## 9. What remains for the founder — exact console checks (C1–C10)

The machine-readable list is `summary.json.founder_console_checks`. Do these in order; do not paste key values into chat/repo/Portal/evidence.

| # | Where | What to record |
|---|---|---|
| **C1** | Qwen platform 工作台 (region 华北2/北京) → Token Plan/订阅 overview | Whether a Token Plan exists (personal or team), plan tier, seats, current billing cycle/renewal or reset date, non-secret subscription id. |
| **C2** | `https://platform.qianwenai.com/home/api-keys` | Which key family the credential stored locally under `QWEN_TOKEN_PLAN_CN_API_KEY` belongs to (Token Plan `sk-sp-` vs paygo `sk-ws-`/legacy `sk-`). Prefer a dedicated Token Plan key if a plan is intended. Do not paste the value. |
| **C3** | `https://platform.qianwenai.com/home/analytics/token-plan/individual` (personal) or `.../team` (team) | Total Credits, used Credits, remaining/percent, period and reset date. If it says no plan/zero quota, record that explicitly. This is the authoritative subscription usage view, not DSH token counts. |
| **C4** | Alibaba Cloud/Qianwen billing or usage analysis filtered to pay-as-you-go, models `deepseek-v4.1-flash-1214`, `glm-5.3`, `qwen3.8-flash`, date range covering staging/trials | Whether any paygo charges/credits were incurred, amounts, dates, invoice ids, and whether unexpected charges exist. |
| **C5** | DSH desktop profile (founder-controlled; this task did not modify it) | Decide intended config: official Token Plan built-in route `qwen-token-plan-cn` (team) / `qwen-token-plan-individual-cn` (personal) with Token Plan base URL and `sk-sp-` key and no custom override, **or** keep current DashScope endpoint/legacy key and classify the route as paygo. Record chosen host/endpoint in registry after approval. |
| **C6** | Alibaba Cloud 费用与成本 → 账单详情 / Bailian Model Studio usage; filter `happywan` around 2026-12-30 06:10–06:13 UTC (14:10–14:13 UTC+8) plus current month | Actual charges/credit deductions for the two 480P/5 s staging tasks, unit price/discount, invoice line, any free quota/coupon; compare with ~3.00 CNY list estimate. |
| **C7** | Bailian/Model Studio console credential and workspace settings | Whether to set a dedicated `QWEN_HAPPYWAN_API_KEY` in the local DSH credential store (not chat/repo/Portal); confirm intended account/region and acceptance at the chosen endpoint; confirm whether the account expects the official workspace-specific `maas.aliyuncs.com` host. |
| **C8** | Bailian/Model Studio usage and free-quota view, 华北2（北京） | Number of images generated on this account (paid and free), remaining 50-image Beijing free quota, 90-day window status, actual unit price/discount, charges. |
| **C9** | Official plan terms (see §4.1) | If a team Token Plan: confirm with provider/founder that automated ArmyWan model routing is permitted (team material excludes automated scripts/application backends). |
| **C10** | After C1–C5, via routing-registry owner | Write billing mode conclusion, quota total/reset/used_estimate/status, `cost_status`, `cost_status_source`; attach console evidence path. Move `cost_status` to `CONFIRMED` only with the dated artifact and explicit founder approval. |

Suggested evidence capture format: a dated, redacted screenshot/export under `evidence/v5/routing/billing/console/` plus a small `record.json`/note stating capture time, account/region non-secret label, page/metric read, observed values and what remains unknown. Do not include full API keys, cookies, personal email or payment details. Public list pages do not substitute for these checks.

## 10. Files and verification

| Artifact | Path |
|---|---|
| Machine-readable billing summary (this investigation) | [evidence/v5/routing/billing/summary.json](../../evidence/v5/routing/billing/summary.json) |
| Source/citation/extraction record | [evidence/v5/routing/billing/sources.md](../../evidence/v5/routing/billing/sources.md) |
| This report | [docs/v5/routing-billing.md](routing-billing.md) |
| Provider onboarding guide | [docs/v5/routing-provider-onboarding.md](routing-provider-onboarding.md) |
| Onboarding template (placeholder, DRAFT) | [integrations/dsh-settings/provider-onboarding.template.yaml](../../integrations/dsh-settings/provider-onboarding.template.yaml) |
| Template JSON Schema | [schemas/v5/provider-onboarding.template.json](../../schemas/v5/provider-onboarding.template.json) |
| Offline validator | [tools/validate-routing-provider.mjs](../../tools/validate-routing-provider.mjs) |
| Validator tests | [tests/v5-routing-provider.test.mjs](../../tests/v5-routing-provider.test.mjs) |
| happywan-style plugin DRAFT example (not connected) | [evidence/v5/routing/billing/examples/happywan-plugin.draft.example.yaml](../../evidence/v5/routing/billing/examples/happywan-plugin.draft.example.yaml) |
| Reserved speech-overflow DRAFT example (not connected; `media_speech` stays null/UNVALIDATED) | [evidence/v5/routing/billing/examples/speech-overflow-channel.reserved.example.yaml](../../evidence/v5/routing/billing/examples/speech-overflow-channel.reserved.example.yaml) |
| Policy authority | [docs/v5/model-routing-plan.md](model-routing-plan.md) §5, §6, §10.1 |
| Registry (owned by routing-registry; not edited here) | [integrations/dsh-settings/model-registry.yaml](../../integrations/dsh-settings/model-registry.yaml) |

Checks run for this task: `node --test tests/v5-routing-provider.test.mjs` → **18 pass, 0 fail**; `node tools/validate-routing-provider.mjs integrations/dsh-settings/provider-onboarding.template.yaml` → `VALID`; both DRAFT examples validate; `summary.json` is valid JSON and contains no credential values. No provider call, console login, registry edit, git add/commit/push, or release-flag change was performed by this task.
