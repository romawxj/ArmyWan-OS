# Routing provider onboarding — six-step flow, template and validator (RQ-323, task-19)

Checked **2027-01-01** (Asia/Shanghai). This guide operationalizes [model-routing-plan.md](model-routing-plan.md) **§6 (lines 111–159)**, plus **§8 (175–183)** and **§10.7 (211)**. It does not replace the plan. Billing facts and account unknowns are in [routing-billing.md](routing-billing.md) and [summary.json](../../evidence/v5/routing/billing/summary.json).

This task wrote **documents, a template, a JSON Schema, an offline validator and tests only**. It added **no provider or model**, made **no trial or paid call**, edited **no registry/generator/portal**, and changed **no release flag**. The shipped example requests are `DRAFT`/`UNVALIDATED` placeholders and are never trial evidence. The reserved speech example is **not connected**: `media_speech` and `producer_speech` stay `primary: null`, `eligible: []`, `gated: true`, `status: UNVALIDATED`, `billing_mode: null`.

## 0. Artifacts and quick commands

| Artifact | Path |
|---|---|
| Canonical onboarding template (DRAFT placeholder) | [integrations/dsh-settings/provider-onboarding.template.yaml](../../integrations/dsh-settings/provider-onboarding.template.yaml) |
| Structural JSON Schema (Draft 2020-12) | [schemas/v5/provider-onboarding.template.json](../../schemas/v5/provider-onboarding.template.json) |
| Offline semantic validator + CLI | [tools/validate-routing-provider.mjs](../../tools/validate-routing-provider.mjs) |
| Offline tests | [tests/v5-routing-provider.test.mjs](../../tests/v5-routing-provider.test.mjs) |
| happywan-style plugin DRAFT example (illustrative, not a connection) | [evidence/v5/routing/billing/examples/happywan-plugin.draft.example.yaml](../../evidence/v5/routing/billing/examples/happywan-plugin.draft.example.yaml) |
| Reserved speech-overflow DRAFT example (placeholder; **not connected**) | [evidence/v5/routing/billing/examples/speech-overflow-channel.reserved.example.yaml](../../evidence/v5/routing/billing/examples/speech-overflow-channel.reserved.example.yaml) |
| Billing report / evidence | [routing-billing.md](routing-billing.md), [summary.json](../../evidence/v5/routing/billing/summary.json), [sources.md](../../evidence/v5/routing/billing/sources.md) |

```powershell
# validate the template or any onboarding request; exit 0 = valid, 1 = invalid
node tools/validate-routing-provider.mjs integrations/dsh-settings/provider-onboarding.template.yaml
node tools/validate-routing-provider.mjs <request.yaml> [<more.yaml> ...] --json

# offline tests (no network, no provider calls)
node --test tests/v5-routing-provider.test.mjs
```

Result at check time: **18 tests pass, 0 fail**; the template and both DRAFT examples validate. Passing this validator is a **structural/evidence-consistency check, not founder approval and not a trial**.

## 1. Non-negotiable rules

1. **The request is not the registry and never releases anything.** It proposes a provider/model candidate. The registry owner applies accepted candidates to `integrations/dsh-settings/model-registry.yaml`; the generator then rebuilds presets and DSH confirms the mount. `release_effect` must stay `NONE`.
2. **Five release flags never move through onboarding:** `production_dispatch_allowed`, `migration_ready`, `external_publish_allowed`, `paid_action_allowed`, `live_profile_switch_allowed` (all `false` at check time, as is `founder_signature_verified`). Adding a provider or model is not one of the three-order/production acceptance conditions, so these flags are not touched (plan §8, §10; plan line 217).
3. **Credential references only, never values.** `api_key_env` is a DSH credential-store reference name matching `^[A-Z][A-Z0-9_]{2,63}$`; all aliases must be unique. The value is entered only by the founder in the DSH local credential store. Portal/registry/docs/templates/requests/evidence carry the name only and show at most "configured". There is no key-paste field anywhere. The shipped examples use `QWEN_HAPPYWAN_API_KEY` / `EXAMPLE_SPEECH_PROVIDER_API_KEY` as names only; they configure nothing.
4. **Unknown billing is paid and blocked.** Before console verification: `cost_status: NOT_CONFIRMED`, `billing_mode_source` recorded as registry-intent-only / `NOT_CONFIRMED` (the mode label is a design intent, not account evidence), quota fields `null` with `status: NOT_CONFIRMED`, budgets `allow_paid: false` with caps `0`. `CONFIRMED` requires real account evidence; the validator also requires provider `quota.status: CONFIRMED` and a non-null model `price_ref`. A public list price may be attached as a `price_ref` for estimation, but does not by itself make cost `CONFIRMED` (see [billing §7](routing-billing.md#7-evidence-standard--what-can-and-cannot-change-cost_status)).
5. **`per_generation` is gated everywhere.** Provider and every model must set `gated: true`. Do not add a gated `per_generation` model, raise a cap, or enable `allow_paid` from this request; tier caps live in the registry's `tiers`/`budgets` and stay closed until the founder approves paid calls.
6. **No promotion without real trials.** `STAGING_VERIFIED` requires a genuine capability trial and a genuine job trial for each promoted model, with real provider task ids, timestamps and evidence files under `evidence/`. Fixtures, mocks, examples, templates, synthetic files, local manifests or a successful "hello" HTTP call are not trial evidence. The validator checks the *claims*; a human reviewer must check the underlying evidence is true and belongs to this account.
7. **Speech stays reserved.** The plan's speech overflow channel is an example, not a connection. Do not register the placeholder in the speech tier; until a real speech provider passes this whole flow, `media_speech` stays null/empty/gated/`UNVALIDATED` with `billing_mode: null`.

## 2. Trigger conditions — when onboarding may start (plan §6, lines 113–116)

Any **one** real trigger is enough. Record the type (`trigger.type`), what was observed, and evidence paths (`trigger.evidence_refs`). `DRAFT` may leave `evidence_refs: []`; every non-`DRAFT` request must cite at least one existing, real file under `evidence/`.

| `trigger.type` | When it applies | What the evidence should show |
|---|---|---|
| `capability_gap` | A required role/tier cannot be served by admitted models — e.g. the empty `media_speech` tier or a modality/capability no current model declares | The job needing it, the missing capability, current eligible list or a real failed/unsupported trial |
| `quality_gap` | A real job trial's pass rate is below the target for the role | Trial record with the predefined criteria, job count, pass rate and failure examples |
| `quota_gap` | Subscription quota is often exhausted and an independent-key overflow channel is needed | Console usage/quota evidence or blocked-call records; never a guess that "quota may run out" |
| `speed_gap` | Latency drags the task below its target | Timed trial records and the threshold missed |

A preference for another vendor, a public price, or a catalogue listing is not a trigger by itself. A `quota_gap` for Token Plan is not established by this task's billing investigation — account quota remains unknown.

## 3. The six-step flow (plan §6, lines 118–159)

Run in order. If a step's evidence is missing, **stop and keep the candidate `UNVALIDATED`**; do not skip ahead or fill gaps with estimates.

### Step 1 — Register the provider candidate (request `DRAFT`)

Copy the template to a new request file under an owned, non-fixture path (e.g. `evidence/v5/routing/onboarding/<request-id>.yaml` or wherever the coordinating plan assigns requests; do not overwrite this template). Fill:

- provider `id`, `display_name`, `kind`;
- `openai_compatible`: `api` (`openai-completions` or `openai-responses`), `base_url` (HTTPS, no embedded `user:pass@`), `compat.supports_developer_role`;
- `dsh_plugin`: `plugin.name`, `plugin.version`, `plugin.mount`, `plugin.default_model` (must equal provider `default_model`; do not also set `api`/`base_url`/`compat`);
- `api_key_env` **name only**, `credential_store: dsh-local`, `default_model`;
- intended `billing_mode`, `cost_status: NOT_CONFIRMED`, `gated` (true for `per_generation` and, at check time, for the unconfirmed text route too), and `quota` nulls with `status: NOT_CONFIRMED`.

The founder then provisions the named credential in the **DSH local credential store** (not Portal, not this repo). A name in a request or even in live config does not prove a usable value exists — live `QWEN_HAPPYWAN_API_KEY` was absent at check time. Portal, if it participates, only shows whether the reference is configured.

### Step 2 — Register candidate models (`UNVALIDATED`)

For each model record `id`, `display_name`, `modality` (`text|vision|image|video|speech`), declared `capabilities` (`text`, `structured_output`, `tool_call`, `image_input`, `image_generation`, `video_generation`, `speech_generation`, `speech_recognition`), `context_tokens`, `max_output_tokens`, `default_model`, `billing_mode`, `cost_status`, `gated`, `price_ref`, `status: UNVALIDATED`, and empty `trials` (`NOT_RUN`). One capability entry per capability that will be trialed in Step 3.

- OpenAI-compatible text/vision candidates must declare a `text` capability and positive `context_tokens` and `max_output_tokens` before promotion.
- `per_generation` candidates need a registered `price_ref` before `STAGING_VERIFIED`. Null means "price not yet registered" and keeps the route out of formal use. A public price snapshot (e.g. the Wan 2.7 image list price in [billing §4.3](routing-billing.md#43-wan27-image-pro--public-list-price)) is acceptable as a list-price reference but not as confirmed account cost.

### Step 3 — Capability trial (real small call, per declared capability)

Make one small **real provider call for each declared capability**: structured JSON for `structured_output`, an actual tool call for `tool_call`, reading a real proof image for `image_input`, generating one cover for `image_generation`, one 5-second clip for `video_generation`, one short synthesized utterance for `speech_generation`, etc. Record model, input digest or non-secret prompt, output path, duration, timestamp, and the provider task/request id in a real evidence file under `evidence/`; then set that model's `trials.capability` to `PASS` with `real_provider_call: true`, `provider_task_id`, `completed_at`, `evidence_paths`. Set the request status `CAPABILITY_TRIAL_PENDING` while waiting/running.

Policy: media models are for the media tier; they do not satisfy planning/acceptance trials. A `PASS` claim without a real call, provider task id and valid timestamp is rejected by the validator. Keep the raw output or a non-secret receipt; do not record Authorization headers or full API keys.

### Step 4 — Job trial (5–10 real target-role jobs, predefined criteria)

Run **5–10 real jobs** in the target role with acceptance criteria fixed **before** seeing results (schema-valid output, references complete, QA/listening pass, etc.). Record every job (pass/fail), the criteria reference, the evidence path(s), and the pass rate. Promote only if the predefined bar is met. Then set model/request status to `STAGING_VERIFIED` only when **every** model in the request is `STAGING_VERIFIED`.

Validator-enforced checks for `STAGING_VERIFIED` (each must hold):

- trigger `evidence_refs` non-empty and real; `release_effect: NONE`;
- each model: capability trial `PASS`, `real_provider_call: true`, non-empty `provider_task_id`, valid `completed_at`, existing non-empty, non-fixture/synthetic `evidence_paths`;
- job trial: `PASS`, real call, valid `completed_at`, existing non-fixture evidence, `jobs_total >= 5`, `criteria_ref` set, `pass_rate` equal to `jobs_passed / jobs_total`;
- `per_generation`: provider and all models `gated: true`; non-null `price_ref` per model;
- OpenAI-compatible: only `text`/`vision` modality, `text` capability present, positive `context_tokens` and `max_output_tokens`;
- any model `STAGING_VERIFIED` ⇒ request `STAGING_VERIFIED` (and vice versa);
- `CONFIRMED` cost ⇒ provider quota `CONFIRMED` and a non-null model `price_ref`.

Evidence paths must be relative to the repo/fixture root and begin `evidence/`; the validator rejects any path whose segments include `fixture(s)`, `mock(s)`, `example(s)`, `synthetic`, `template(s)`, or `..`; missing files, empty files, and files declaring themselves synthetic (`"synthetic": true`, `TRIAL_EVIDENCE_SYNTHETIC`, `SYNTHETIC_ONLY`, `MOCK_ONLY`) are rejected. **Test fixtures under `tests/` exist only to exercise the validator and are not trial evidence.** Those checks cannot prove the call happened; the reviewer still inspects the evidence.

### Step 5 — Enter the routing table (registry, generator, DSH mount)

State in the request/notes which tier and role/segment the candidate fills or replaces, its fallback-chain position, and any escalation relation. After acceptance the registry owner adds the provider/model, adjusts **tier eligibility and caps**, and the generator rebuilds presets; DSH must confirm the new mount. Nothing is live until the registry, generated presets and mounted model agree. Do not duplicate an existing registry model; check the current registry first.

### Step 6 — Budget gate (price evidence, caps, approvals)

- `per_generation`: register unit price or archive console pricing evidence; pre-estimate each order; founder sets a per-order cap. No registered price ⇒ no call. Over cap ⇒ freeze pending approval.
- `subscription_quota`: register total Credits, reset cycle, usage estimate; strong calls counted separately; below threshold downgrade strong to pending.
- `free_local`: local rendering/speech via ffmpeg only; prefer it; record time only. Never label a paid external provider `free_local`.

Paid calls remain blocked under `allow_paid: false` / caps `0` until the founder explicitly approves. `approval.founder_approved` requires `approval.approved_ref`; `paid_calls_approved: true` requires `founder_approved: true`. Approval is a separate decision from validation: the validator checks consistency only and grants no permission. `STAGING_VERIFIED` is not production release; the five flags and the three-order acceptance gate remain unchanged.

## 4. Template anatomy

Top level (all required): `schema: armywan.routing-provider-onboarding.v1`, `request_id` (lowercase slug), `status`, `trigger`, `provider`, `models`, `approval`, `release_effect: NONE`; optional `notes`. Unknown properties are rejected.

- Request status: `DRAFT`, `CAPABILITY_TRIAL_PENDING`, `JOB_TRIAL_PENDING`, `STAGING_VERIFIED`, `REJECTED`.
- Model status: `UNVALIDATED`, `STAGING_VERIFIED`, `REJECTED`.
- Provider kind: `openai_compatible` or `dsh_plugin`.
- Billing mode: `subscription_quota`, `per_generation`, `free_local`.
- Cost status: `NOT_CONFIRMED`, `CONFIRMED`. Quota status: `UNKNOWN`, `NOT_CONFIRMED`, `CONFIRMED`.
- `approval`: `{founder_approved, paid_calls_approved, approved_ref}`.
- Trial blocks: capability `{status, real_provider_call, provider_task_id, completed_at, evidence_paths}`; job `{status, real_provider_call, completed_at, evidence_paths, jobs_total, jobs_passed, criteria_ref, pass_rate}`; statuses `NOT_RUN|PENDING|PASS|FAIL`.

The canonical commented template is the source of truth for every key; the schema is structural and the validator adds the semantic rules above. `schema` is not a substitute for running the CLI. The validator prints `VALID` or per-field errors, supports several files and `--json`, and exits `1` on invalid input; errors never echo secret values.

## 5. Pattern A — happywan-style DSH plugin (`wan2.7-image-pro`, plugins, speech)

Plugin-mounted media/vision/speech providers use `kind: dsh_plugin`, not `openai_compatible` (the validator accepts only text/vision with `text` capability on the OpenAI-compatible path). Minimal shape, matching the shipped DRAFT example:

```yaml
provider:
  id: happywan
  display_name: "HappyWan DSH plugin (placeholder, not connected)"
  kind: dsh_plugin
  plugin:
    name: "@dsh-gis/dsh-qwen-image-generate"
    version: "1.8.0"
    mount: insert
    default_model: wan2.7-image-pro
  api_key_env: QWEN_HAPPYWAN_API_KEY   # name only
  credential_store: dsh-local
  default_model: wan2.7-image-pro      # must equal plugin.default_model
  billing_mode: per_generation
  cost_status: NOT_CONFIRMED
  gated: true
  quota: {total: null, reset_cycle: null, used_estimate: null, used_actual: null, status: NOT_CONFIRMED}
models:
  - id: wan2.7-image-pro
    modality: image
    capabilities: [image_generation]
    context_tokens: null
    max_output_tokens: null
    default_model: true
    billing_mode: per_generation
    cost_status: NOT_CONFIRMED
    gated: true
    price_ref: null                    # set to a registered/public list reference before STAGING_VERIFIED
    status: UNVALIDATED
    trials: {capability: {...NOT_RUN...}, job: {...NOT_RUN...}}
```

What to do for **adding `wan2.7-image-pro`** (or another happywan-family model):

1. Check the registry first. At check time `wan2.7-image-pro` and `happywan` were **already present** in `model-registry.yaml` (both `gated: true`, `cost_status: NOT_CONFIRMED`, `UNVALIDATED`). Do not duplicate them; the example shows the onboarding shape only.
2. For a genuinely new plugin model, use the installed plugin's real name/version/mount/default model, a dedicated `api_key_env` name, and `plugin.default_model == provider.default_model`. Live install was **1.8.0**, while the staging verification record cites **1.7.0** — confirm the installed fork version and behavior before trusting staging results. Live config had `apiKeyEnv: QWEN_HAPPYWAN_API_KEY`, but that reference was absent from the local store; do not repeat the request name as if the credential existed.
3. Keep `per_generation`, `gated: true`, `cost_status: NOT_CONFIRMED`, and a list-price reference such as [billing §4.3](routing-billing.md#43-wan27-image-pro--public-list-price) (Beijing 0.50 CNY per successful image; 50-image Beijing newcomer quota, 90-day window — applicability unknown). Actual charge/quota stays unconfirmed until the founder's console checks C7–C8/C10 in [billing §9](routing-billing.md#9-what-remains-for-the-founder--exact-console-checks-c1c10). `tier caps` (per-order cap, calls/task limit) are **not** in this request; the registry owner keeps `media_image` caps closed and gated.
4. Run Steps 3–4 with real image generations (a capability image plus 5–10 real cover jobs), then hand off to the registry owner. No image generation was run by this task, so `wan2.7-image-pro` stays `UNVALIDATED`.

What to do for a **new voice/speech provider**:

- The reserved example [speech-overflow-channel.reserved.example.yaml](../../evidence/v5/routing/billing/examples/speech-overflow-channel.reserved.example.yaml) is a placeholder only. It validates as `DRAFT` so the schema is ready, but it is **not a provider, not a connection, not a trial**, and must not be copied into the registry as-is.
- To make it real: establish a real `capability_gap`/`quota_gap` trigger with evidence; install a real DSH speech plugin and record its actual `plugin.name`, `version`, `mount`, `default_model`; choose a dedicated `api_key_env` and have the founder set it in the DSH local credential store; register the model with `modality: speech`, capability `speech_generation` (TTS) or `speech_recognition` (ASR), `per_generation` with `gated: true` and a registered price per request/character/second; run a real synthesized-audio capability trial and 5–10 real job trials with predefined objective/QA criteria.
- Only then may the model reach `STAGING_VERIFIED`. The registry owner would add it to tier `media_speech` / segment `producer_speech` and the generator would rebuild presets. **Until that happens — and it has not — `media_speech` stays `primary: null`, `eligible: []`, `gated: true`, `status: UNVALIDATED`, `billing_mode: null`.** No speech price or provider is claimed anywhere in this task's deliverables.

## 6. Pattern B — OpenAI-compatible text provider (e.g. another Qwen-compatible endpoint)

For a text/vision model exposed through an OpenAI-compatible endpoint, use `kind: openai_compatible` with `api: openai-completions` or `openai-responses`, an `https://` `base_url` with no embedded credentials, and `compat: {supports_developer_role: <bool>}`. The provider block also needs `api_key_env`, `credential_store: dsh-local`, `default_model`, intended `billing_mode`, `cost_status`, `gated`, `quota`. In live DSH a text provider is configured under `llm-pi-ai` with `apiKeyEnv`, `api`, `baseURL`, `models`, `compat.supportsDeveloperRole`; that file carries no billing/quota fields, so the registry remains the place for billing state.

- If the endpoint is Qwen Token Plan for **this account**, do not assume the current route's DashScope URL is correct: official material requires the plan-specific domain and key. An intended Token Plan route should be labelled `subscription_quota` with `cost_status: NOT_CONFIRMED` until the founder confirms the console (C1–C5); treat it as paid and gated meanwhile.
- The validator rejects `http://`, userinfo/credentials inside URLs, unsupported `api`, missing `compat`; at promotion it requires `modality` in `text|vision`, a `text` capability, and positive `context_tokens`/`max_output_tokens`. Declare `context_tokens` from a provider-published limit, not a guess.
- The same six steps, trigger evidence and trial rules apply. Registering a second OpenAI-compatible key does not by itself create an overflow channel or evidence that quota is exhausted.

## 7. Validator scope, tests and what still needs a human

`tools/validate-routing-provider.mjs` is offline and deterministic: YAML/JSON parse, schema-shape checks, environment-name format, secret/field-name scanning, OpenAI-compatible wiring rules, gated rules, status/evidence rules, evidence existence and synthetic detection. It never calls a provider, never reads the credential store, and never changes the registry.

Offline tests (`node --test tests/v5-routing-provider.test.mjs`) cover the positive path (template, happywan plugin DRAFT, reserved speech DRAFT, a complete staging fixture) and negative paths: `STAGING_VERIFIED` with `NOT_RUN` trials; `PASS` without real call/task id/timestamp; missing/fixture/synthetic evidence; fewer than five jobs or no `price_ref`; inconsistent pass rate; ungated `per_generation`; plaintext key values (asserted never echoed); lowercase/hyphenated env names and duplicates; secret-shaped field names; bad OpenAI-compatible URLs/protocol/compat/modality/token limits; `CONFIRMED` cost without confirmed quota and price. The fixture's `STAGING_VERIFIED` object is a **validator self-test only** and must never be cited as trial evidence.

Still human/owner work after a green CLI result: verify the evidence is genuine and tied to this account, confirm founder approval and budget caps, review the registry diff, regenerate presets and confirm the DSH mount. Owner handoffs: **routing-registry** applies accepted entries and gates/caps; **routing-trials** produces real trial evidence; **routing-portal** may display provider state without ever accepting a key; the **founder** performs credential entry in DSH, console verification C1–C10 and any paid-call approval.

## 8. What remains open

- No provider/model was added or promoted by this task. `happywan-plugin.draft.example.yaml` and `speech-overflow-channel.reserved.example.yaml` remain illustrative DRAFTs; speech remains null/UNVALIDATED and unconnected.
- Registry owner to decide `gated` for `qwen-token-plan-cn` and keep all six current models `NOT_CONFIRMED` pending console checks; see [billing §8](routing-billing.md#8-recommended-registry-fields-recommendation-only--registry-owned-by-routing-registry).
- Real trials (capability + 5–10 jobs) for any promotion are still outstanding; none were run here.
- Founder console checks C1–C10 remain the only path to change `cost_status`; dedicated credentials (`QWEN_HAPPYWAN_API_KEY`) are not in the local store at check time.

## 9. Sources

- Policies: [model-routing-plan.md](model-routing-plan.md) §5, §6, §8, §9, §10.1, §10.7, §10.8 and line 217.
- Billing and public prices: [routing-billing.md](routing-billing.md), [summary.json](../../evidence/v5/routing/billing/summary.json), [sources.md](../../evidence/v5/routing/billing/sources.md).
- Registry at check time (owned by routing-registry; not edited here): [model-registry.yaml](../../integrations/dsh-settings/model-registry.yaml).
- Validator, schema, template, examples and tests linked in §0.
