# ArmyWan v5 — Routing trials (RQ-322 / task-18)

Real-call evidence for the v5 model-routing engine: tier trials, all routing
segments, a real quality-triggered escalation and a real transport-failure
fallback. Companion machine-readable summary:
[`evidence/v5/routing/coverage.json`](../../evidence/v5/routing/coverage.json).

- **Run date:** 2027-01-01 local (+08:00); evidence timestamps are UTC (`08:09Z`–`08:16Z`).
- **Registry at trial time:** `integrations/dsh-settings/model-registry.yaml`, registry
  version **3**, sha256 `745816c473b52bf040567c88f1ce8b2ed81525698698d414f8e84d932d1bd659`
  (20 routing segments, 35 preset→default-segment mappings). All real calls in this
  evidence set were made under this revision.
- **Final registry (after the billing/gating correction):** same file, registry version
  **3**, sha256 `a169f7d8105852d7142f74fd1699de341463545edbc4394503b7a0bf81cd2694`,
  generated `2027-01-01T16:25:00+08:00`: **all 5 models and both providers are
  `per_generation`, `gated:true`, `cost_status:NOT_CONFIRMED`; `allow_paid:false`,
  `per_generation_cap:0`, `per_task_cap:0`**. Coverage was regenerated at
  `2027-01-01T08:40:18Z` against this final registry, from existing evidence only.
- **No commit was made.**

### Registry revision timeline (why hashes differ)

| Moment | Registry sha256 | Gating | Real provider calls |
|---|---|---|---|
| Trial round (`08:09Z`–`08:16Z`) | `745816c4…` | Pre-correction text route recorded as small-text-allowable under the explicit trial instruction; media blocked | **All 23 headline successful responses** + 1 rejected HTTP 404 fallback probe + 4 responses from two aborted escalation drills (+ earlier development probes) — **all before the correction** |
| Billing/gating correction and coverage regen (`08:25Z`–`08:41Z`) | `a169f7d8…` | **Every model and provider gated**: per_generation / NOT_CONFIRMED / allow_paid=false / caps 0 | **0 new provider calls** — only registry metadata, coverage JSON, tests and docs were updated |

## Billing caveat — read this first

These trials were run **before the billing investigation completed**. At call time the
`qwen-token-plan-cn` route had not been verified as a Token Plan (`sk-sp` / `token-plan`)
domain and **could be pay-as-you-go**. All trials were small text calls made through the
existing, user-authorised DSH credential.

- `cost_status` is **`NOT_CONFIRMED`** in every evidence file. Actual billing basis and
  charge amount are **unverified**; no subscription allowance is claimed.
- The budget-gate reason string `subscription_quota_small_text_trial_allowed` and
  `billing_mode: subscription_quota` recorded in the evidence are the
  **pre-investigation labels** derived from the registry/provider source; they are not a
  billing confirmation.
- Paid per-generation media models were **not** called: they stayed blocked by the
  budget gate (`allow_paid=false`, caps 0, `cost_status=NOT_CONFIRMED`).
- **Post-trial gating correction:** after the billing investigation the registry was
  conservatively corrected. **All 23 calls occurred before the billing/gating
  correction** (as did the rejected 404 probe, the 4 aborted-drill responses and the
  development probes). No provider call was made after the correction, including to
  regenerate coverage. Under the final registry every model is blocked by the budget
  gate before provider contact (`paid_or_media_model_gated`,
  `cost_status_not_confirmed`, `allow_paid_false`, `cap_zero`), so the text-trial and
  drill rerun commands below are **expected to be blocked (exit 3 / blocked evidence,
  zero spend)** unless budgets are explicitly changed with founder approval. See
  `coverage.json` → `final_gating` and §E.
- The billing investigation artifacts live alongside this document in
  `evidence/v5/routing/billing/` and at `evidence/v5/routing/coverage.json` →
  `billing_caveat`. See also `docs/v5/` billing notes produced by the billing task.

## Result at a glance

| Item | Result |
|---|---|
| Tier trials — cheap `deepseek-v4.1-flash-1214` | **real call, completed** (2 trials, both passed) |
| Tier trials — strong `glm-5.3` | **real call, completed** |
| Tier trials — vision `qwen3.8-flash` with a real local image | **real call, completed**, image tokens 122, correct reading |
| Tier trials — media_image `wan2.7-image-pro` | **GATED / blocked**, no call, no spend |
| Tier trials — media_video `happywan` | **GATED / blocked**, no call, no spend |
| Tier trials — media_speech | **no model** (primary null), no call possible |
| Routing segments — new real primary-model call | **16 / 20** (`status=completed`) |
| Routing segments — primary exists but blocked by budget gate | **2** (`producer_image`, `producer_video`) |
| Routing segments — no model by design | **2** (`qa_program_review` deterministic, `producer_speech` primary null) |
| Preset default segments — existing real smoke reused | **34 / 35 matched**; **1 mismatch** (`dc-12` now maps to deterministic `qa_program_review`); **0 new** preset-bound calls |
| Real escalation triggered (cheap fails validator → strong succeeds) | **YES** (natural `low_confidence` failure, exactly 1 escalation) |
| Real fallback triggered (primary unavailable → same-tier fallback succeeds) | **YES** (real 404 `model_not_found` → strong-tier fallback success) |
| Final conservative registry budget gate (post-trial correction) | **all 5 models blocked** (`per_generation`, `gated:true`, `NOT_CONFIRMED`, `allow_paid:false`, caps 0); **0 calls after correction** |
| Unit tests (`node --test tests/v5-routing-trials.test.mjs`) | **25 / 25 pass** |

Headline new successful provider responses counted in the final evidence set: **23**
(16 segment calls + 4 tier calls + 2 escalation calls + 1 fallback success) plus **1**
rejected HTTP 404 primary request (not billed, used for the fallback drill). Additional
diagnostic calls from two aborted drill attempts (4 responses, preserved as
`escalation/attempt*.json`) and development probes (`.scratch/routing-*.mjs`) are
documented below and are **not** counted in coverage. **All 23 calls occurred before
the billing/gating correction**; no new provider calls were made afterwards.

## Implementation (what was built in this task)

| File | Role |
|---|---|
| `tools/routing-engine.mjs` | Registry loader, route resolution (`resolveRoute`), budget gate (`evaluateBudgetGate`), provider HTTP call (`callProviderChat`), validators (`validateStructuredProbe`, `validateGroundedQa`, `validateSegmentResponse`, `validateVisionProof`), router loop (`runRoute`: primary → same-tier fallback; quality failure → at most 1 escalation; escalation target may use its same-tier fallback), secret redaction, digest helpers, DSH credential-store read. |
| `tools/routing-trial.mjs` | Portal backend hook: `node tools/routing-trial.mjs --model <id> [--segment <id>]`. One JSON object on stdout; evidence JSON under `evidence/v5/routing/trials/`; exit codes 0 completed, 2 call/credential failed, 3 budget-gate blocked, 4 invalid request. |
| `tools/routing-evidence.mjs` | Atomic evidence writes, index append, evidence scanning helpers. |
| `tools/routing-trials-runner.mjs` | Sweep/drill runner: `segments`, `escalation`, `fallback`, `reuse-smoke`, `coverage`, `media-speech`. Uses the same engine/gate/validators. |
| `tests/v5-routing-trials.test.mjs` | 25 `node:test` tests (route selection, max-1 escalation, fallback, budget gate, coverage metadata binding, validators, digests, redaction, evidence safety/integrity). |

Credentials come from the local DSH credential store through
`resolveProviderCredential`; they are held in memory, never printed by the CLI, and
never written to evidence. Evidence files pass the tests' secret/synthetic-marker scan
(`SYNTHETIC` / `NOT_PROVIDER_BILLING` / `synthetic_fixture` / `simulated_call` absent
from real evidence; no API-key material present). No fabricated output was recorded:
every `real:true` file carries provider HTTP status, response id/finish reason where
available, duration, usage, and a bounded output excerpt.

## A. Tier trials (new real calls)

Evidence folder: `evidence/v5/routing/trials/`; index:
[`trials/index.json`](../../evidence/v5/routing/trials/index.json). All real calls were
direct OpenAI-compatible `chat/completions` calls via the DSH credential mapping for
provider `qwen-token-plan-cn` (not the DSH CLI smoke harness), with `enable_thinking`
left on where the model requires it.

| Tier | Model | Status | HTTP | Duration | Usage (in/out/total; reasoning) | Validator | Evidence |
|---|---|---|---|---|---|---|---|
| cheap | `deepseek-v4.1-flash-1214` | completed | 200 | 1554 ms | 111 / 130 / 241; reasoning 108 | `structured_probe_v1` PASS | [trial…b29f.json](../../evidence/v5/routing/trials/trial--deepseek-v4.1-flash-1214--tier-cheap--20270101T081005733Z-b29f.json) |
| cheap (first run) | `deepseek-v4.1-flash-1214` | completed | 200 | 1346 ms | 111 / 115 / 226; reasoning 90 | `structured_probe_v1` PASS | [trial…7d7f.json](../../evidence/v5/routing/trials/trial--deepseek-v4.1-flash-1214--tier-cheap--20270101T080931622Z-7d7f.json) |
| strong | `glm-5.3` | completed | 200 | 3486 ms | 90 / 226 / 316; reasoning 206 | `structured_probe_v1` PASS | [trial…978e.json](../../evidence/v5/routing/trials/trial--glm-5.3--tier-strong--20270101T081007675Z-978e.json) |
| vision | `qwen3.8-flash` | completed | 200 | 2316 ms | 264 / 82 / 346; reasoning 58, **image 122** | `vision_proof_v1` PASS | [trial…06f7.json](../../evidence/v5/routing/trials/trial--qwen3.8-flash--tier-vision--20270101T081011549Z-06f7.json) |
| media_image | `wan2.7-image-pro` | **blocked** (no call) | — | 0 ms | null | — | [blocked…6270.json](../../evidence/v5/routing/trials/blocked--wan2.7-image-pro--tier-media_image--20270101T081014212Z-6270.json) |
| media_video | `happywan` | **blocked** (no call) | — | 0 ms | null | — | [blocked…5da6.json](../../evidence/v5/routing/trials/blocked--happywan--tier-media_video--20270101T081628276Z-5da6.json) |
| media_speech | — (primary null) | **not_applicable_no_model** | — | 0 ms | null | — | [no_model…media_speech.json](../../evidence/v5/routing/trials/no_model--media_speech--tier-media_speech.json) |

Notes:

- **Vision input was a real image**, not a text-only prompt: local 640×200 PNG
  [`fixtures/vision-proof-7429.png`](../../evidence/v5/routing/fixtures/vision-proof-7429.png)
  containing the code `ARMYWAN-7429` and a red circle. It was sent as an `image_url`
  data URL over the provider HTTP API (the model mapping came from the same DSH
  credential config), because the DSH CLI smoke preset path did not take a local image.
  The model's extracted answer matched the fixture:
  `{"code":"ARMYWAN-7429","shape":"circle","color":"red"}`; usage includes
  `image_tokens: 122`. This is flagged as a direct provider image call, not a preset call.
- The two blocked media files carry `real:false`, `call_performed:false`,
  `evidence_kind:"budget_gate_blocked_no_call"`, and gate reasons
  `paid_or_media_model_gated`, `cost_status_not_confirmed`, `allow_paid_false`, `cap_zero`.
  The gate fires **before** any provider contact (`duration_ms:0`, no usage).
- `media_speech` has no model (`primary:null`), so only an honest no-model record exists.
- Every `completed` call in this table predates the final billing/gating correction; under
  the final registry it would be blocked before provider contact (see §E).
- Prior real T1 `happywan` clips from earlier phase evidence are **not** relabelled as
  new tier trials and are not counted here.

## B. Role-segment real calls

All 20 registry `routing_segments` were processed; 16 callable primaries each made one
new real call with their **primary** model (all before the final gating correction). Evidence:
`evidence/v5/routing/segments/<segment>.json`, index
[`segments/index.json`](../../evidence/v5/routing/segments/index.json).

| Segment | Tier | Primary model | Presets | New real primary call | Duration / usage tokens | Escalation triggered | Evidence |
|---|---|---|---|---|---|---|---|
| steward_triage | cheap | deepseek-v4.1-flash-1214 | 1 | completed | 1376 ms / 240 | no | [json](../../evidence/v5/routing/segments/steward_triage.json) |
| steward_planning | strong | glm-5.3 | 1 | completed | 4822 ms / 613 | no | [json](../../evidence/v5/routing/segments/steward_planning.json) |
| qa_program_review | deterministic | — (no model) | 2 | not_applicable_no_model | — | no | [json](../../evidence/v5/routing/segments/qa_program_review.json) |
| qa_semantic_review | strong | glm-5.3 | 1 | completed | 5305 ms / 619 | no | [json](../../evidence/v5/routing/segments/qa_semantic_review.json) |
| director_storyboard_plan | strong | glm-5.3 | 1 | completed | 4281 ms / 484 | no | [json](../../evidence/v5/routing/segments/director_storyboard_plan.json) |
| researcher_extract | cheap | deepseek-v4.1-flash-1214 | 11 | completed | 1091 ms / 230 | no | [json](../../evidence/v5/routing/segments/researcher_extract.json) |
| researcher_synthesis | strong | glm-5.3 | 11 | completed | 5238 ms / 554 | no | [json](../../evidence/v5/routing/segments/researcher_synthesis.json) |
| copywriter_draft | cheap | deepseek-v4.1-flash-1214 | 3 | completed | 730 ms / 194 | no | [json](../../evidence/v5/routing/segments/copywriter_draft.json) |
| copywriter_revise | strong | glm-5.3 | 3 | completed | 4853 ms / 569 | no | [json](../../evidence/v5/routing/segments/copywriter_revise.json) |
| engineer_code_qa | cheap | deepseek-v4.1-flash-1214 | 5 | completed | 1053 ms / 221 | no | [json](../../evidence/v5/routing/segments/engineer_code_qa.json) |
| engineer_code_change | strong | glm-5.3 | 5 | completed | 5660 ms / 760 | no | [json](../../evidence/v5/routing/segments/engineer_code_change.json) |
| accountant_ledger | cheap | deepseek-v4.1-flash-1214 | 1 | completed | 901 ms / 214 | no | [json](../../evidence/v5/routing/segments/accountant_ledger.json) |
| accountant_analysis | strong | glm-5.3 | 1 | completed | 3479 ms / 426 | no | [json](../../evidence/v5/routing/segments/accountant_analysis.json) |
| vision_review | vision | qwen3.8-flash | 5 | completed (with image input) | 1317 ms / 333 | no | [json](../../evidence/v5/routing/segments/vision_review.json) |
| batch_qa_report | cheap | deepseek-v4.1-flash-1214 | 3 | completed | 1047 ms / 234 | no | [json](../../evidence/v5/routing/segments/batch_qa_report.json) |
| batch_qa_rejudge | strong | glm-5.3 | 3 | completed | 4290 ms / 543 | no | [json](../../evidence/v5/routing/segments/batch_qa_rejudge.json) |
| producer_coordination | cheap | deepseek-v4.1-flash-1214 | 4 | completed | 1355 ms / 418 | no | [json](../../evidence/v5/routing/segments/producer_coordination.json) |
| producer_image | media_image | wan2.7-image-pro | 9 | **blocked by budget gate** (no call) | — | no | [json](../../evidence/v5/routing/segments/producer_image.json) |
| producer_video | media_video | happywan | 9 | **blocked by budget gate** (no call) | — | no | [json](../../evidence/v5/routing/segments/producer_video.json) |
| producer_speech | media_speech | — (primary null) | 9 | not_applicable_no_model | — | no | [json](../../evidence/v5/routing/segments/producer_speech.json) |

Coverage numbers from `coverage.json` totals:

```
routing_segments: 20
segments_with_primary_model: 18
segments_with_new_real_primary_call: 16
segments_primary_covered_new_real: 16
segments_primary_blocked_budget_gate: 2
segments_no_model_by_design: 2
default_presets: 35
preset_default_rows_reused_real_smoke: 34
preset_default_rows_new: 0
```

After the final registry correction one preset row mismatches (`dc-12` → deterministic
`qa_program_review`, primary `null`, while the phase0 smoke selected `glm-5.3`); the
rebuilt `preset-default-coverage.json` records 34 matched / 1 mismatched. The 16
new-real-primary segment results above are historical trial-time results from before the
correction.

Every new segment call used `validateSegmentResponse` for that segment's prompt and
passed; all 16 had `escalation_triggered:false`, `fallback_triggered:false` (the primary
answered and passed its validator). Call failures would stop the sweep honestly rather
than be counted — none occurred. No uncompensated gap: `not_run` is empty.

### Reused prior real smoke (not counted as new)

`node tools/routing-trials-runner.mjs reuse-smoke` cross-checked all 35 preset rows in
[`evidence/v5/routing/preset-default-coverage.json`](../../evidence/v5/routing/preset-default-coverage.json)
against [`evidence/v5/phase0/runtime-smoke.json`](../../evidence/v5/phase0/runtime-smoke.json)
and its per-preset records:

- **34 / 35** preset rows match under the final registry: preset belongs to the segment,
  the reused smoke record's selected model equals that segment's registry primary, and
  the smoke exited 0 (`PASS`). One row mismatches: `dc-12` now maps to deterministic
  `qa_program_review` (primary `null`), while the phase0 smoke selected `glm-5.3`; the
  mismatch is recorded with `mismatch_reasons` and a `registry_changed_since_smoke`
  reason rather than hidden.
- Every row is marked `source:"existing_real_smoke_reused"`, `new_call:false`; this round
  made **zero new DSH-preset-bound calls**. The recorded smoke durations range from
  2.2 s to 22 s, but token usage was not captured by the phase0 smoke, so `usage_tokens`
  is `null` with an explicit note.
- Distribution: `researcher_extract` 11, `engineer_code_qa` 5, `vision_review` 5,
  `producer_coordination` 4, `copywriter_draft` 3, `batch_qa_report` 3,
  `steward_planning` 1, `accountant_ledger` 1, `qa_semantic_review` 1,
  `director_storyboard_plan` 1.
- Caveat: the vision preset rows (`dc-13`, `dc-14`, `dc-15`, `dc-17`, `dc-16-02`) reused
  text-prompt smoke calls; the new real **image-input** evidence for vision is the tier
  trial and the `vision_review` segment call above.

## C. Real escalation drill — triggered and completed

Evidence: [`evidence/v5/routing/escalation/real-escalation.json`](../../evidence/v5/routing/escalation/real-escalation.json)
(timestamp `2027-01-01T08:15:49.797Z`).

- **Route:** segment `researcher_extract` (cheap) → `deepseek-v4.1-flash-1214`; escalation
  target = segment `researcher_synthesis` (strong) → `glm-5.3`, whose own same-tier
  fallback is `deepseek-v4.1-flash-1214`. `max_escalations: 1` (hard cap 1 in engine).
- **Task/validator:** `grounded_qa_v1` over a compact 3-claim grounded-QA material
  (`ESCALATION_QA_MATERIAL`: a project weekly report; claims E1 supported, E2 supported,
  E3 unsupported; `min_confidence: 0.85`; schema requires per-claim verdict + verbatim
  quote + confidence, wrong verdict or confidence below threshold fails). The 6-claim
  fixture was too long for strong-model thinking and was replaced after the aborted
  attempts documented below; the failure here is a **natural** validator failure, not a
  scripted fake.
- **Call 1 — primary** `deepseek-v4.1-flash-1214` (real, HTTP 200, `finish_reason:stop`,
  `response_id:8d56ccbe-…`, 4725 ms, usage 308/929/1237 total, reasoning 836):
  answered all three verdicts correctly but gave E2 confidence **0.82 < 0.85**
  (`{"id":"E2","verdict":"supported","quote":"其中云资源占比 42%","confidence":0.82}`).
  Validator FAIL → signals `["low_confidence"]` (whitelisted in `escalate_on`:
  `citation_missing`, `low_confidence`, `schema_invalid`).
- **Call 2 — escalation** `glm-5.3` (real, HTTP 200, `finish_reason:stop`,
  `response_id:chatcmpl-02b36e84-…`, 10213 ms, usage 291/1276/1567 total, reasoning 1159):
  returned the full quote and E2 confidence 0.90; validator **PASS**.
- **Outcome:** `status:"completed"`, `ok:true`, `escalation_triggered:true`,
  `escalation_count:1`, `max_escalations:1`, `final_model:"glm-5.3"`,
  `reason:"primary_failed_quality_validator_escalated_once_and_passed"`.
  Totals: 14938 ms, 599/2205/2804 tokens, reasoning 1995.
- **Second-failure stop (max 1) is real, not just unit-tested:** see the two aborted
  real drills preserved as
  [`attempt1--both-truncated-at-low-max-tokens.json`](../../evidence/v5/routing/escalation/attempt1--both-truncated-at-low-max-tokens.json)
  and
  [`attempt2--glm-truncated-at-4096-max-tokens.json`](../../evidence/v5/routing/escalation/attempt2--glm-truncated-at-4096-max-tokens.json).
  In attempt1 cheap+strong both hit `finish_reason:length` → `schema_invalid`; in
  attempt2 cheap failed `citation_missing+qa_failed`, strong again hit `length` →
  `schema_invalid`; both ended `stopped_escalation_exhausted` after exactly two calls,
  no third attempt, no extra spend. A scratch probe showed `glm-5.3` needing >8k
  reasoning tokens on the 6-claim fixture (finish `length`, 8190 reasoning tokens), so
  the envelope was not raised; the compact 3-claim fixture produced the successful drill.
- Unit tests additionally cover: max 1 clamp even if caller asks for more; secondary
  failure stops with no third call; empty/ non-whitelisted signal does not escalate;
  escalation target transport failure falls back once within the same tier.

## D. Real fallback drill — triggered and completed

Evidence: [`evidence/v5/routing/fallback/real-fallback.json`](../../evidence/v5/routing/fallback/real-fallback.json)
(timestamp `2027-01-01T08:16:11.244Z`).

- **Route:** segment `researcher_synthesis` (strong, primary `glm-5.3`, same-tier fallback
  `deepseek-v4.1-flash-1214`). Validator `structured_probe_v1`; prompt echoed a small
  structured probe (`{"ok":true,"sum":5,"lang":"zh","echo":"收到，试跑成功。"}` is the
  fallback answer).
- **Fault injection (honest, per-call only):** primary was intentionally requested under
  the invalid model name `glm-5.3--unavailable-probe` on the **same valid credential and
  endpoint**; registry was untouched. This is recorded under `fault_injection`
  (`type:"invalid_primary_model_name"`, original primary `glm-5.3`). No wrong key was
  used.
- **Call 1 — primary** (real): HTTP **404**, `failure_class:"model_unavailable"`,
  provider body `{"error":{"code":"model_not_found","message":"Model not exist.",…}}`,
  701 ms, no usage.
- **Call 2 — fallback** `deepseek-v4.1-flash-1214` (real): HTTP 200, `finish_reason:stop`,
  `response_id:ef0fc429-…`, 856 ms, usage 111/113/224 total (reasoning 89), validator
  PASS.
- **Outcome:** `status:"completed"`, `ok:true`, `fallback_triggered:true`,
  `final_model:"deepseek-v4.1-flash-1214"`, `reason:"primary_unavailable_fallback_succeeded"`.
  The task completed uninterrupted; 1557 ms total. The fallback's answer was validated
  (a bad fallback answer would not silently pass — unit-tested).
- Only the `model_unavailable` (404) class was exercised for real; timeout/network/5xx
  fallback paths are covered by unit tests only (`failure_class` classification), not by
  a live fault.

## E. Budget gate — final registry blocks everything (post-trial correction)

`evaluateBudgetGate` runs before any provider contact, using the registry's `budgets`.

**Final registry (sha256 `a169f7d8…`, generated `2027-01-01T16:25:00+08:00`):** all five
models and both providers are `per_generation`, `gated:true`, `cost_status:NOT_CONFIRMED`;
`allow_paid:false`, per-generation and per-task caps 0. For every model the gate returns
`allowed:false`, `decision:"block"`, reasons `paid_or_media_model_gated`,
`cost_status_not_confirmed`, `allow_paid_false`, `cap_zero` — **including the small text
models**. No trial or drill can reach a provider under this registry. The stored probe is
`coverage.json` → `final_gating.model_gate_probe` (`glm-5.3`, blocked, zero provider
contact). Because the follow-up allowed no new provider calls, no blocked rerun evidence
was generated; the expected result of any real-call command now is exit 3 with blocked
evidence and zero spend. The allowance branch was hardened to require
`is_text && !media_kind && model.gated !== true && (subscription_quota || free_local)`;
a synthetic test confirms a gated or mislabeled-media model cannot enter it.

**At trial time (sha256 `745816c4…`, before the correction):**

- `wan2.7-image-pro` (media_image) and `happywan` (media_video): `allowed:false`,
  `decision:"block"`, reasons `paid_or_media_model_gated`,
  `cost_status_not_confirmed`, `allow_paid_false`, `cap_zero`. Both the tier trial CLI
  and the `segments` sweep wrote blocked evidence with **zero provider contact**.
- Small text calls were permitted only under the user's explicit trial instruction;
  `allow_paid` was never widened. That did not make billing confirmed (see caveat), and
  the allowance is now closed by the final registry.
- `media_speech`: `primary:null`; no call possible; honest `not_applicable_no_model`
  evidence (tier and segment).
- The small-call envelope (oversized trial, mislabeled media) is exercised only with a
  synthetic in-memory pre-correction fixture now. Under the final registry gating
  short-circuits first; `trial_not_small` ordering was left after the gate because
  allowing the envelope check to precede the gate would weaken it. No engine ordering fix
  was needed for safety.

## F. Unit tests

```
node --test tests/v5-routing-trials.test.mjs
```

Latest run: **25 tests, 25 pass, 0 fail** (~0.55 s). Coverage includes:

- registry loads (20 segments, 35 preset defaults); route selection for cheap escalation,
  strong same-tier fallback, deterministic/null-primary no-call segments, preset mapping
  consistency;
- budget gate: final registry blocks all five models (per_generation, gated,
  NOT_CONFIRMED, allow_paid false, caps 0), including small text trials even with
  `allowPaidFlag` + `founderApproval`; a synthetic un-gated `subscription_quota` fixture
  still allows the small-call envelope and blocks oversized/mislabeled calls; final gated
  registry short-circuits oversized trials before the envelope check (so `trial_not_small`
  is unreachable under the final registry);
- coverage metadata: bound to the final registry sha256, records the post-trial gating
  correction, 34/35 preset matches, and the `dc-12` mismatch honestly;
- escalate once on whitelisted quality failure; max 1 clamp; secondary quality failure
  stops with no third call; escalation target transport failure falls back once;
  empty/ non-whitelisted signal does not escalate;
- same-tier fallback on transport failure completes; all-candidates-fail stops; fallback
  output is still validated; validator good/bad distinctions;
- digests deterministic and input-hiding; secret redaction; evidence safety flags
  synthetic claims/leaked secrets;
- CLI `--help`/flag contract; real evidence integrity (files exist, `real:true` carries
  provider proof fields, no secret or synthetic markers); escalation/fallback evidence
  truly triggered and completed; media evidence is honest blocked/no-model.

## G. Gaps and non-claims

1. **Billing is not confirmed** — see caveat; **all 23 calls occurred before the
   billing/gating correction**, actual charge is unverified and no subscription allowance
   is claimed. No new provider calls were made afterwards.
2. **Paid media models were not called** (`wan2.7-image-pro`, `happywan`) because
   `cost_status` is `NOT_CONFIRMED` and paid allowance/caps are off; `media_speech` has
   no model. These are deliberate gaps, not failures.
3. **Preset coverage is reused prior real smoke only** — after the final registry change
   **34/35** rows match (`dc-12` → deterministic `qa_program_review` has primary `null`;
   the phase0 smoke selected `glm-5.3` for that preset). No new preset-bound calls were
   made and the phase0 records lack token usage; vision preset rows reused text-prompt
   smoke, not image calls.
4. **Escalation** was exercised for one real natural failure (`low_confidence`) on
   `researcher_extract`; a real second-failure stop is evidenced by the two preserved
   aborted attempts. Other segments' escalation paths are covered by unit tests, not
   live calls.
5. **Fallback** was exercised for a real `model_unavailable` HTTP 404 (invalid model
   name on the same valid endpoint). Timeout / 5xx / network failure classes are
   unit-tested only.
6. **Vision via provider HTTP** (image data URL) rather than a DSH preset/SDK image
   call; flagged as such in evidence notes.
7. **`qa_program_review`** is deterministic and calls no model by design;
   **`producer_speech`** has a null primary. Neither is an unrun gap.
8. Registry version/hash: trial evidence is bound to registry v3 sha256 `745816c4…`
   (at call time). Final coverage metadata is bound to the **final** registry v3 sha256
   `a169f7d8…` (generated `2027-01-01T16:25:00+08:00`). If the registry changes, rerun
   `reuse-smoke` and `coverage` (no network; they recompute hashes) — real trials need a
   budget decision first.
9. **Final gating correction happened after all real calls.** Every model/provider now
   has `per_generation`, `gated:true`, `cost_status:NOT_CONFIRMED`, `allow_paid:false`,
   caps 0. The 16/20 new primary-segment coverage and the escalation/fallback drills are
   historical results from before the correction, not evidence that calls are currently
   allowed. Reruns under the final registry are expected to be blocked with zero spend.

## Rerun commands

**Under the final registry every real-call command below is expected to be blocked by the
budget gate before provider contact (exit 3, blocked evidence, zero spend).** They are
listed for when founder-approved budgets explicitly reopen a route; do not enable budgets
casually. No real calls were made after the gating correction. Only the no-network
commands (unit tests, `reuse-smoke`, `coverage`) were rerun against the final registry.

```powershell
# Unit tests (no network)
node --test tests/v5-routing-trials.test.mjs

# These now exit 3 (blocked by final gate) and make no provider call:
node tools/routing-trial.mjs --model deepseek-v4.1-flash-1214
node tools/routing-trial.mjs --model glm-5.3 --segment researcher_synthesis
node tools/routing-trial.mjs --model qwen3.8-flash
node tools/routing-trial.mjs --model happywan          # exits 3, blocked evidence, no call

# Sweep and drills (real calls; currently blocked by final gate, zero spend)
node tools/routing-trials-runner.mjs segments            # all callable segments; ~60 s
node tools/routing-trials-runner.mjs segments --ids producer_speech
node tools/routing-trials-runner.mjs escalation          # default researcher_extract
node tools/routing-trials-runner.mjs fallback            # default researcher_synthesis
node tools/routing-trials-runner.mjs reuse-smoke         # no new calls; re-check 34/35 presets
node tools/routing-trials-runner.mjs coverage            # no new calls; rebuild coverage.json
```

Evidence paths are repo-relative in JSON; absolute root is `E:\ArmyWan\`.

## Evidence index

- [`evidence/v5/routing/coverage.json`](../../evidence/v5/routing/coverage.json) — totals, tiers, segments, gaps, billing caveat, `final_gating` (regenerated `2027-01-01T08:40:18Z` against final registry sha256 `a169f7d8…`; all 23 calls predate this correction).
- [`evidence/v5/routing/trials/index.json`](../../evidence/v5/routing/trials/index.json) — tier trial index (7 entries: 4 real calls [cheap ×2, strong, vision], 2 blocked no-call, 1 no-model).
- [`evidence/v5/routing/segments/index.json`](../../evidence/v5/routing/segments/index.json) — 20 segment entries.
- [`evidence/v5/routing/preset-default-coverage.json`](../../evidence/v5/routing/preset-default-coverage.json) — 35 reused preset rows: 34 matched, 1 mismatch (`dc-12`).
- [`evidence/v5/routing/escalation/real-escalation.json`](../../evidence/v5/routing/escalation/real-escalation.json) — successful real escalation drill.
- [`evidence/v5/routing/fallback/real-fallback.json`](../../evidence/v5/routing/fallback/real-fallback.json) — successful real fallback drill.
- `evidence/v5/routing/escalation/attempt1--…json`, `attempt2--…json` — preserved real aborted drills (truncation / second-failure stop).
- `evidence/v5/routing/fixtures/vision-proof-7429.png` — local vision proof image.
- `evidence/v5/routing/billing/` — billing investigation artifacts (separate task; not produced by these trials).
