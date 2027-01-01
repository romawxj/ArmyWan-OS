# `packages/director` — RQ-303 ArmyWan seven-stage director pipeline

A dependency-free, deterministic Node ESM package that runs an idea through seven
directed stages, writing a schema-validated artifact, a decision log and a hash
checkpoint for each stage:

```
research → proposal → script → scene_plan → assets → compose → qa
```

Everything runs locally: zero paid calls, zero outbound network calls. The compose
stage renders an SVG storyboard contact sheet, **not** an MP4; post-render media
acceptance (ffprobe, black frames, loudness) belongs to RQ-304.

Upstream reference: OpenMontage commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`
(read-only local clone). The pipeline selection, preflight, tool-registry, per-stage
checkpoint and decision-log mechanisms were adapted and re-implemented here; no
upstream code is imported at runtime.

## Commands

```powershell
node --test tests/director.test.mjs          # 14 tests
node tools/director-drill.mjs                # clean run + kill at compose + resume → PASS 12/12
node tools/recovery-v3.mjs                   # kill/resume at ALL seven stages → 7/7 cases, 50/50 checks
node tools/director-drill.mjs --help         # CLI flags
node tools/recovery-v3.mjs --help
```

Standalone kill / resume (a real child process exits 86 on the kill, then a fresh
child resumes from disk):

```powershell
node tools/director-drill.mjs --out evidence/v3/rq-303/recovery --kill-stage compose   # writes clean*, kill*, then resumes
node tools/director-drill.mjs --resume --run-dir evidence/v3/rq-303/recovery/killed    # resume an interrupted run
```

Evidence is written to `evidence/v3/rq-303/`:

| Path | Contents |
| --- | --- |
| `clean/` | Reference run: 29 files (run record, 7 artifacts, 4 SVG assets + preview, 7 decision logs, 7 checkpoints, approval, run report) |
| `recovery/killed/` | Run interrupted before `compose` (partial artifact + truncated `.tmp`, no compose checkpoint) |
| `recovery/reference/`, `recovery/kill-<stage>/` | Clean reference + one kill/resume pair per stage |
| `drill-report.json`, `recovery/recovery-report.json` | Verdict, checks, hashes, compare result, elapsed_ms |
| `run.log`, `recovery/run.log` | Command transcript |

## Layout

| Path | Purpose |
| --- | --- |
| `constants.mjs` | Stage list, default stage→tool map, file names, prompt/schema ids, error codes |
| `errors.mjs` | `DirectorError {code, message, details}` and `DirectorKilledError` |
| `hashing.mjs` | `canonicalJson`, `sha256Canonical`, `sha256Bytes`, `prettyJson` |
| `schemas.mjs` | Small JSON-Schema (draft 2020-12 subset) validator; loads `schemas/v3/director-*.schema.json` |
| `pipelines.mjs`, `pipelines.json` | Pipeline registry: `armywan-seven-stage@1.0.0` available; `openmontage-explainer-port` planned (rejected as `PIPELINE_NOT_AVAILABLE`) |
| `tools.mjs`, `tool-registry.json` | Tool registry (10 tools: 7 local free, 2 paid/unavailable, 1 degraded network), policy checks, cost estimator |
| `preflight.mjs` | 13 preflight checks; throws `PREFLIGHT_FAILED` with failing checks listed |
| `citation.mjs` | `auditCitations(script, research)` → `{coverage, errors, summary, …}`; `assertCitations` throws on dangling facts |
| `decisions.mjs` | Validates decision logs: `{alternatives≥2, selected∈alternatives, confidence 0–1, rationale≥10 chars, cost.usd, timestamp}` |
| `checkpoints.mjs` | `buildCheckpoint`, `verifyCheckpointChain`; link artifact sha256 + decision-log sha256 + previous checkpoint hash |
| `handlers.mjs` | Deterministic local stage handlers + SVG card / contact-sheet renderers |
| `qa.mjs` | 11-check QA gate (`PASS` / `FAIL` + `rework_to`) |
| `engine.mjs` | State machine: `initRun`, `runStage`, `approveProposal`, `runPipeline`, `runFresh`, `resumeRun`, `getStatus`, `verifyRunChain` |
| `fixtures.mjs` | Frozen local knowledge cards and hypothesis seeds |
| `index.mjs` | Public API barrel |

Skills: `skills/pipelines/director/<stage>.md` — one readable director skill per
stage (goal, inputs, numbered steps, output contract, pass conditions, forbidden
actions, resume semantics).

Schemas: `schemas/v3/director-*.schema.json` — 13 schemas: 7 stage artifacts
(`research`, `proposal`, `script`, `scene-plan`, `assets`, `compose`, `qa`), decision
log, approval, checkpoint, run, run-report, and the input/tool/pipeline registries
are covered by registry schema files in the same directory.

## Run directory

```
run.json                       frozen spec + preflight (includes stage_tools)
approvals/proposal.json        founder approval bound to proposal sha256
artifacts/
  research.json proposal.json script.json scene_plan.json assets.json
  compose.json qa.json compose-preview.svg
assets/sc-01.svg … sc-04.svg   content-addressed local cards (manifest in assets.json)
decisions/<stage>.json         decision log per stage
checkpoints/NN-<stage>.json    checkpoint per stage (01-research … 07-qa)
run-report.json                digest, per-stage hashes, QA summary
```

`run.json` freezes `run_id`, topic, seed, clock start, budget and the tool choice.
Nothing in a normal run reads the wall clock, so two clean runs are byte-identical
(including the run report and its `final_digest`).

## Public API (from `index.mjs`)

```js
import {
  runPipeline, runFresh, resumeRun, runStage, initRun,
  approveProposal, inspectApproval, getStatus, verifyRunChain, verifyCheckpointChain,
  runPreflight, selectPipeline, loadToolRegistry, queryTools, estimateCost,
  auditCitations, assertCitations, validate, STAGES, ERROR_CODES,
} from './packages/director/index.mjs';
```

### Clean run with the founder gate

```js
const dir = 'tmp/demo-run';
let result = runPipeline({ runDir: dir, fresh: true });     // autoApprove defaults to false
// result.status === 'awaiting_approval', completed_stages === ['research','proposal'], next_stage === 'script'
runStage({ runDir: dir, stage: 'script' });                  // throws APPROVAL_REQUIRED
approveProposal(dir, { approved_by: 'founder', approval_ref: 'founder-email-001' });
result = runPipeline({ runDir: dir });                       // → complete
verifyRunChain(dir).ok === true;
```

`approveProposal` stores `proposal_sha256`; if the proposal artifact changes after
approval, the next stage throws `APPROVAL_MISMATCH`. `runFresh({runDir})` is the
drill shortcut (`fresh: true`, `autoApprove: true`).

### Stage-by-stage control

```js
initRun({ runDir: dir, spec });                              // writes run.json after preflight
runStage({ runDir: dir });                                   // runs exactly the next stage
runStage({ runDir: dir, stage: 'assets' });                  // before research → SKIP_REJECTED
                                                             // with details.missing_stages
runStage({ runDir: dir, stage: 'research' });                // after it completed → STAGE_ALREADY_COMPLETED
```

`runStage` returns `{ stage, checkpoint_hash, artifact_sha256, decisions_sha256,
completed_stages, next_stage }`.

### Kill / resume

```js
try {
  runFresh({ runDir: dir, autoApprove: true, killStage: 'compose' });
} catch (error) {
  // error instanceof DirectorKilledError; error.code === ERROR_CODES.KILLED_AT_STAGE;
  // error.stage === 'compose'; the CLI maps this to exit code 86 (KILL_EXIT_CODE).
}
resumeRun({ runDir: dir, autoApprove: true });                // recomputes compose + qa only
```

After a kill at stage N: checkpoints 1..N−1 exist, a `.partial.json` artifact and a
truncated `checkpoints/NN-<stage>.json.tmp` remain, no checkpoint exists for N.
Resume discards uncommitted state, rebuilds from the first missing checkpoint, and
every file is byte-identical to the clean reference (`final_digest` and `head` too).

### Verification

- `getStatus(runDir)` → `{status, completed_stages, next_stage, head, approval, uncommitted_files}`
- `verifyCheckpointChain(runDir, {runId, pipelineId})` → `{checkpoints, head}`; throws
  `CHECKPOINT_TAMPERED` when an artifact, decision log, checkpoint hash or chain link changed.
  Stops at the first missing checkpoint (a deleted middle checkpoint makes the run
  incomplete from there; resume recomputes it).
- `verifyRunChain(runDir)` → `{ok, problems, head, final_digest, qa_verdict, checkpoints}`
- `validate(kind, value)` → `{valid, errors?}`; kinds: stage names + `decision_log`,
  `approval`, `checkpoint`, `run`, `run_report`, `tool_registry`, `pipeline_registry`.

### QA gate

`evaluateQa` checks 11 things: `stage_sequence`, `artifact_checkpoint_binding`,
`approval_recorded`, `schemas_valid`, `decision_logs_complete`, `citation_coverage`,
`assets_hash_match`, `compose_hash_match`, `timeline_coverage`,
`zero_paid_and_external`, `budget_within_cap`. A failure writes `artifacts/qa.json`
with `verdict: "FAIL"` and `rework_to`, throws `QA_GATE_FAILED` with
`details.failed_checks`, and **does not** commit checkpoint 7 or the run report.

### Decision logs

`decisions/<stage>.json` = `{schema:"armywan.director.decision-log.v1", run_id, stage,
decisions:[…]}`. Each entry carries everything RQ-303 asks for:

```json
{
  "id": "dec-pipeline-01",
  "stage": "research",
  "subject": "选择哪条流水线",
  "alternatives": [{"id": "armywan-seven-stage", "label": "…", "summary": "…"}, {"id": "openmontage-explainer-port", "label": "…", "summary": "…"}],
  "selected": "armywan-seven-stage",
  "confidence": 0.9,
  "rationale": "至少 10 个字符的理由",
  "cost": {"usd": 0, "kind": "free_local", "note": "本地确定性处理，无付费调用"},
  "timestamp": "2027-01-01T02:30:00.000Z"
}
```

With the default zero-cost profile every `cost.usd` must be `0`; `estimateCost` still
prices the paid alternatives so the proposal can show what was rejected and why.

## Stable error codes

`RUN_NOT_FOUND`, `RUN_INVALID`, `RUN_SPEC_MISMATCH`, `STAGE_UNKNOWN`,
`STAGE_ALREADY_COMPLETED`, `SKIP_REJECTED`, `KILLED_AT_STAGE`, `APPROVAL_REQUIRED`,
`APPROVAL_MISMATCH`, `PREFLIGHT_FAILED`, `PIPELINE_UNKNOWN`, `PIPELINE_NOT_AVAILABLE`,
`TOOL_UNKNOWN`, `TOOL_POLICY_DENIED`, `SCHEMA_VALIDATION_FAILED`,
`DECISION_LOG_INVALID`, `CITATION_UNRESOLVED`, `CITATION_COVERAGE_BELOW_100`,
`CHECKPOINT_TAMPERED`, `ASSET_HASH_MISMATCH`, `ASSET_INPUT_INVALID`,
`COMPOSE_INPUT_INVALID`, `QA_GATE_FAILED`, `HANDLER_CONTRACT_VIOLATION`.

## Deliberate scope limits

- The stage handlers are local deterministic fixtures (four seeded knowledge cards,
  eight sentences, four SVG cards). They prove the contract, ordering, citations,
  hashes, cost arithmetic and recovery — they are **not** a model-quality benchmark.
- No TTS, no image/video generation, no MP4 encode, no upload, no network access.
- QA here is the director pack's acceptance gate (structure/citations/hashes/cost).
  RQ-304's post-render media gate is separate and not claimed.
- Paid tools (`external.tts.cloud`, `external.video.cloud`) are registered but
  `unavailable`; preflight rejects selecting them in this profile.
