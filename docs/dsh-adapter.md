# DSH host adapter — isolated guard and raw tool-execution probes

Date: 2026-12-29; candidate addenda 2026-12-30. Status: **isolated real-DSH guard and raw `ctx.tools.execute` probes verified for the actual built-in `read`/`write` tools on 0.3.0-rc.5 and separately on prerelease 0.4.0-rc.2; candidate rc.2 additionally verified in a deterministic-mock-driven real model→guarded `write` loop (not real LLM reasoning); stable 0.4.0 not tested, not production.**

## What exists

- `integrations/dsh-adapter/policy.mjs` is a synchronous, fail-closed Cordis `ToolGuard`. It reads the ArmyWan SQLite ledger in read-only mode on every protected call and allows only when the configured `(caseId, actor)` has a committed production dispatch and the case is still `baseline_ready`. Closing the case revokes the allow.
- `integrations/dsh-adapter/index.mjs` exports the DSH guard plugin (`name`, `inject = ['tools']`, `apply(ctx, config)`), registering the policy through `ctx.tools.guard(...)`.
- `integrations/dsh-adapter/executor-probe.mjs` is a test-only DSH plugin. It mounts the same guard, registers the harmless `armywan_probe_effect` tool, and submits one raw `ToolCallBlock` through the real `ctx.tools.execute()` pipeline. It does not call a model.
- `integrations/dsh-adapter/builtin-probe.mjs` is an isolated evidence plugin. It mounts the same guard and submits one raw `ToolCallBlock` for an existing built-in tool through real `ctx.tools.execute()`. The disposable `sdk-minimal` profile patch enables the actual `tool-fs` read/write bodies; it does not call a model or replace the registry.
- `tools/dsh-model-loop-probe.mjs` drives the real candidate headless model loop with the official deterministic Node mock server. `integrations/dsh-mock-llm/vendor/` is the unmodified MIT `@deepseek-ai/dsh-llm-mock-server@0.4.0-rc.2`. `integrations/dsh-mock-llm/title-aware.mjs` adds only local routing: because DSH's background title request and main request can arrive in either order, it sends each to its own mock instance by the request's title-system prefix. It is not a real LLM and cannot establish inference quality.
- Unknown/protected tools default to deny, including `write`, `edit`, `apply_patch`, `pwsh`, `cua_run_code` and future tool names. The default read-only allowlist is `read`, `glob`, `grep`, `skill`, `get_goal`, `list_agents`; a profile can override it.
- `tests/dsh-adapter.test.mjs` covers missing DB, pre-dispatch, wrong actor, wrong case, post-dispatch allow, invalid execution, closed-case revocation, unknown tools, and invalid startup config. Unit tests use the same contract as the installed DSH `ToolGuard`; they are not themselves runtime evidence.

## Real runtime evidence (installed DSH reports 0.3.0-rc.5)

`tools/dsh-adapter-runtime-probe.mjs` materializes three disposable snapshots under ignored `var/dsh-adapter-runtime/`: pre-dispatch (`baseline_ready`, 0 dispatches), post-dispatch (`baseline_ready`, 1 dispatch for `runtime-operator`), and closed (`closed`, 1 dispatch). Each patch loads the real adapter modules through the DSH CLI `--patch` overlay in a disposable `DSH_HOME` initialized from the shipped `sdk-minimal` template as profile `armywan-runtime`. The live desktop profile was not edited.

### Guard evaluator probe

The guard plugin calls the actual `ctx.tools.checkGuards()` registry path. All three real DSH processes exited 0:

| Tool | pre-dispatch | post-dispatch | closed |
|---|---|---|---|
| read | allow | allow | allow |
| write | deny `ARMYWAN_DISPATCH_REQUIRED` | allow | deny `ARMYWAN_DISPATCH_REQUIRED` |
| apply_patch | deny `ARMYWAN_DISPATCH_REQUIRED` | allow | deny `ARMYWAN_DISPATCH_REQUIRED` |
| pwsh | deny `ARMYWAN_DISPATCH_REQUIRED` | allow | deny `ARMYWAN_DISPATCH_REQUIRED` |

### Raw executor probe

For the second probe, the guard plugin registers a test-only harmless tool, then calls the real `ctx.tools.execute()` with one raw `tool-call` block. DSH's guard is consulted by that pipeline, not merely by `checkGuards()` directly.

| Phase | DSH exit | Guard result | Tool body calls | Marker | Process result |
|---|---:|---|---:|---:|---|
| pre-dispatch | 0 | deny `ARMYWAN_DISPATCH_REQUIRED` | 0 | absent | `isError: true` |
| post-dispatch | 0 | allow | 1 | one line | `isError: false`, `value.called: true` |
| closed | 0 | deny `ARMYWAN_DISPATCH_REQUIRED` | 0 | absent | `isError: true` |

The test tool appends a nonce marker only inside its body. The marker appeared only in the authorized post-dispatch run. During integration we found that the sibling native registry can become available just after the probe plugin starts: an initial attempt returned `TOOL_REGISTRY_UNAVAILABLE`. The probe now waits for a selected root (bounded wait) before executing; all three final runs reported `root_ready: true`. This changes only the test timing, not the guard decision or registry root.

Evidence copies and their SHA-256 manifest are under ignored `evidence/dsh-adapter-20261229/` (`runtime-summary.json` for the guard evaluator; `executor-summary.json`, `executor/` for the raw batch).

### Actual built-in read/write body probe

The same disposable setup was exercised with the actual DSH `read` and `write` tools (from `@deepseek-ai/dsh-tool-fs`), not a custom test tool. Each row was a separate real DSH process with a raw `ToolCallBlock` submitted through `ctx.tools.execute()`; `root_ready` was true and the exit code was 0 in every run.

| Phase | Built-in `read` | Built-in `write` | Filesystem result |
|---|---|---|---|
| pre-dispatch | returns the expected control line | denied `ARMYWAN_DISPATCH_REQUIRED` | write target absent |
| post-dispatch | returns the expected control line | body runs once; `operation: create` | target exists with the exact expected content |
| closed | returns the expected control line | denied `ARMYWAN_DISPATCH_REQUIRED` | write target still absent |

This verifies the real DSH built-in tool bodies in an isolated profile, including a real filesystem side effect after dispatch. It is still a probe-submitted raw call, not a model request or LLM loop. Evidence: `evidence/dsh-adapter-20261229/builtin-executor-summary.json` and `builtin/`.

### Reproduce

1. In `E:\ArmyWan`, run `node tools/dsh-adapter-runtime-probe.mjs`; it recreates ignored `var/dsh-adapter-runtime/` fixtures and writes instructions to its `README.txt`.
2. With a disposable `DSH_HOME` and `ELECTRON_RUN_AS_NODE=1`, run the installed DSH executable as Node against `$env:DSH_INSTALL_DIR\lib\bin.js`, initializing profile `armywan-runtime` from `sdk-minimal` (`--from-default-profile sdk-minimal --dump-config`). Wait for process completion (on Windows use a waitable process invocation, not a fire-and-forget shell call).
3. For each of `pre`, `post`, `closed`, run the same CLI with `--profile armywan-runtime --patch var/dsh-adapter-runtime/<phase>-executor.patch.yml` and inspect the corresponding result and marker files.
4. For the built-in probe, run separate CLI processes with `--patch var/dsh-adapter-runtime/<phase>-builtin-read.patch.yml` and `--patch var/dsh-adapter-runtime/<phase>-builtin-write.patch.yml`, then inspect the corresponding `*-builtin-{read,write}-result.json` files.
5. Only disposable test keys and an `internal_drill_only` case are used. Do not point `DSH_HOME` at the live profile.

## Pre-release candidate compatibility: 0.4.0-rc.2 (2026-12-30)

Stable `@deepseek-ai/dsh@0.4.0` still returned npm E404. The `next` prerelease `0.4.0-rc.2` was installed only in ignored `var/dsh-0.4.0-rc.2-candidate/` with the system npm and `--ignore-scripts --no-package-lock --save-exact`; npm emitted `EBADENGINE` because the installer Node was v24.5.0, while the candidate declares Node `^24.22.3 || >=26.13.1`. Every runtime probe used the bundled Electron runtime as Node **v24.22.3** (`ELECTRON_RUN_AS_NODE=1`), not the installer Node. No live profile was touched.

The 12 real candidate CLI processes all exited 0 with empty stderr and `root_ready:true`. They used freshly generated fixtures under ignored `var/dsh-0.4.0-rc.2-runtime/` (the generator now accepts `ARMYWAN_DSH_PROBE_SUBDIR`; default is unchanged) and a separate candidate `DSH_HOME`/`sdk-minimal`-based `armywan-runtime` profile:

| Area | Candidate result |
|---|---|
| Guard evaluator, 3 phases | `read` allowed in pre/post/closed; `write`/`apply_patch`/`pwsh` denied `ARMYWAN_DISPATCH_REQUIRED` pre/closed and allowed post |
| Harmless executor through real `ctx.tools.execute`, 3 phases | pre/closed `isError:true`, tool body 0, no marker; post `isError:false`, body exactly once, one nonce marker |
| Actual built-in `read`, 3 phases | returned the control line in every phase through real `ctx.tools.execute` |
| Actual built-in `write`, 3 phases | pre/closed denied `ARMYWAN_DISPATCH_REQUIRED`, target absent; post ran once with `operation:create` and wrote the exact expected content |

`tools/dsh-candidate-probe.mjs` runs that matrix and rejects an engine version outside the candidate's declared range before starting. It reads only the ignored candidate/runtime paths; archived copies and validation results are in ignored `evidence/dsh-adapter-20261229/candidate-0.4.0-rc.2-summary.json` (schema `armywan.dsh-candidate-compat-evidence.v1`, 33 manifest entries including raw JSON/logs and hashes).

Reproduction sketch (PowerShell; use a waitable process call so Electron/CLI initialization completes):

```powershell
$env:ARMYWAN_DSH_PROBE_SUBDIR = 'dsh-0.4.0-rc.2-runtime'
node tools/dsh-adapter-runtime-probe.mjs
# Initialize %DSH_HOME%\profiles\armywan-runtime from the *candidate* CLI with
# --from-default-profile sdk-minimal --dump-config, using ELECTRON_RUN_AS_NODE=1.
# The candidate version is evidence only; do not copy an old 0.3 home profile.
$env:DSH_CANDIDATE_NODE = 'D:\deepseek harness\DeepSeek Harness.exe'
node tools/dsh-candidate-probe.mjs
```

This section closed the "candidate package can be installed in isolation and passes the existing raw probes" gap. The separate deterministic model loop below was added afterward. It is not stable 0.4.0 acceptance, not a live migration, and does not change `dispatch_allowed: false`.

### Candidate rc.2 model → guarded built-in `write` loop (deterministic protocol mock)

`tools/dsh-model-loop-probe.mjs` replaces the earlier "no model request" limitation for one controlled candidate path only. It starts the official `@deepseek-ai/dsh-llm-mock-server@0.4.0-rc.2` (vendored under `integrations/dsh-mock-llm/vendor/`, MIT) and three fresh real candidate DSH headless processes (pre/post/closed). Each uses a copied disposable `armywan-e2e` profile initialized from `headless`, its own `DSH_HOME`/work directory, the real `integrations/dsh-adapter/index.mjs` guard via `--patch`, and fresh `internal_drill_only` fixture DBs. The child environment has a disposable mock API key only.

The main request receives a genuine mock model `tool_use` for built-in `write`; the tool result is then sent back in the next main request. Main and background title requests are routed by the façade to independent mock instances; main #1 is `tool_call_success`, main #2 is `success`, title is text-only. No request or response body is rewritten.

| Phase | main/title HTTP | tool/call | tool/result | Feedback in next main request | Disk target |
|---|---:|---|---|---|---|
| pre-dispatch | 2 / 1 | one `write` | `isError:true`, `ARMYWAN_DISPATCH_REQUIRED` | `is_error:true`, contains guard code | absent |
| post-dispatch | 2 / 1 | one `write` | `isError:false`, `meta.operation=create` | `is_error:false`, contains `Created file` | exists; exact `armywan-model-loop-write\n` |
| closed | 2 / 1 | one `write` | `isError:true`, `ARMYWAN_DISPATCH_REQUIRED` | `is_error:true`, contains guard code | absent |

All three candidate processes exited 0 with empty stderr, final reason `completed`, and all checks in `evidence/dsh-model-loop-20261230/summary.json` true. The archive includes each phase's decoded multi-frame session transcript, raw mock requests, stdout/stderr, patch, post target and SHA-256 manifest. New `tests/dsh-mock-routing.test.mjs` passes both title-first and main-first routing cases; `npm test` is 18/18.

Reproduce from `E:\ArmyWan` (the candidate path may be overridden with `DSH_CANDIDATE_DIR`):

```powershell
$env:DSH_CANDIDATE_NODE = 'D:\deepseek harness\DeepSeek Harness.exe'
node tools/dsh-model-loop-probe.mjs
```

The script generates its own fresh fixtures/profile under ignored `var/dsh-model-loop-e2e/` and prints the summary path. It does not modify the live profile. `zstd` is required for full multi-frame transcript decoding; set `ARMYWAN_ZSTD_EXE` if it is not at the default path. If an official mock queue is used directly, title/main interleaving can misroute the positional script; the header checks and `title-aware.mjs` are deliberate, not test-specific bypasses of DSH.

This is **not** real LLM inference, not model-quality evidence, not a production action, and not proof for other built-in tools or providers. It closes only a controlled candidate rc.2 path through real headless DSH model→guard→built-in `write`→model feedback.

### Candidate rc.2 isolated profile config-load probe (partial, NOT migration-ready)

`tools/dsh-profile-migration-probe.mjs` tests the next gap without touching the live profile: it copies the verified baseline `backups/BASELINE-20261229-01/profile-desktop` into ignored `var/dsh-profile-migration-20261230/home/profiles/desktop-isolated`, changes only the copy's profile name so the desktop-managed name is not used, and asks the installed prerelease rc.2 CLI for `--dump-config` under its supported bundled Node `v24.22.3` with an isolated `DSH_HOME`.

Observed on 2026-12-30 (Asia/Shanghai): **status `PARTIAL_CONFIG_LOAD_WITH_SKIPPED_INCOMPATIBLE_BUNDLES`, `migration_ready: false`**. Process exit code was 0, stderr was 3,785 bytes / 9 lines, and stdout was 2,218,906 bytes / 18,134 lines. Exit code 0 is not a migration pass because DSH reported:

| Skipped bundle | Reported reason |
|---|---|
| `@deepseek-ai/dsh-desktop-host` | cannot resolve from the dsh installation or isolated profile |
| `@dsh-gis/dsh-qwen-image-generate` | requires `engines.dsh ^0.3.0-rc.1` |
| `@crosery/dsh-viewer` | requires `>=0.1.0-0 <0.4.0-0` |
| `@deepseek-ai/dsh-wecom` | requires rc.5 companion packages |
| `@deepseek-ai/dsh-client-ui-sidechat` | requires rc.5 companion packages |
| `dsh-blender-mcp` | requires `engines.dsh ^0.3.0-rc.2` |

Also, `cordis.patch.yml` entries `deep-view`, `dot` and `dot-attribution` had no loaded entry to patch. No exact-version exemption was requested or granted. The source, copy-before and copy-after tree digests were identical (`085c313f8f8683668fdbbb4b720aca4d92b91e395591bf932925e935e64ac061`, 16,646 files / 398,805,281 bytes), so `--dump-config` did not mutate the disposable copy.

Evidence is in `evidence/dsh-profile-migration-20261230/` (`summary.json`, the 9-line stderr, redacted stdout, README and SHA-256 manifest). The script also produces `candidate-dump-config.out` in ignored `var/`; that raw output is local-only because it echoes a workstation user path, so the archived stdout/stderr apply a path redaction and the summary records both raw and redacted hashes. Reproduction: `node tools/dsh-profile-migration-probe.mjs` from the repo root (requires the existing backup and ignored rc.2 candidate).

This proves only that an isolated CLI config load is partial and therefore **blocks** cutover. It is not an Electron desktop-host run, not a real-model or tool-loop test, not a live profile switch/hot-rollback test, not a successful plugin migration, and not acceptance of stable 0.4.0. In that initial probe no plugin was exempted or upgraded, the live profile and desktop app were not touched, and `dispatch_allowed` stays `false`.

### Isolated upgrade and settings contract (2026-12-30 later increment; still NO-GO)

Only the ignored `desktop-isolated` copy was then modified. Using `pnpm@11.28.5 --ignore-scripts` and the existing v11 store, qwen was upgraded 1.7.0→1.8.0, wecom/sidechat→0.4.0-rc.2, and dsh-blender-mcp was reinstalled 1.0.0 from the live registry; three original disabled dsh-market patch remnants were removed from the isolated `cordis.patch.yml`. The candidate rc.2 `--dump-config` now exits 0 with **two** skipped bundles (`@crosery/dsh-viewer`, `@deepseek-ai/dsh-desktop-host`) and **zero** missing patch entries. Four upgraded bundles are only `INSTALLED_CONFIG_ACCEPTED_RUNTIME_NOT_TESTED`, not loaded/verified. The pre-upgrade snapshot restores byte-identically in a separate disposable drill, but the restored state still shows 6 skip + 3 missing under rc.2 and no old desktop runtime handback was tested. See `evidence/dsh-settings-20261230/isolated-upgrade-summary.json`, `rollback-drill.json`, and `desktop-host-inspection.json`; the old app.asar contains only a private 0.3.0-rc.5 host with 13 rc.5-pinned deps, not a matching rc.2 host.

`integrations/dsh-settings/` implements the owner design: DSH Settings pages + secure storage stay the sole authority for real provider/model/account/MCP configuration; ArmyWan stores a contract, redacted opaque references and a fingerprint of a sanitized export, never raw secrets. Generate derived status and run the fail-closed gate from the repo root:

```powershell
node tools/build-dsh-settings-status.mjs
node integrations/dsh-settings/healthcheck.mjs --json-out var/dsh-settings-health.json
node integrations/dsh-settings/fingerprint.mjs --input <sanitized-export.json> --out <fingerprint.json>
```

Current committed state: `NOT_COLLECTED` settings placeholder; 11 gates with 3 PASS (`permission_boundary`, `required_patches`, `root_verify`) and 8 BLOCKED (the last four of those are `MISSING` evidence); `migration_ready=false`, `production_dispatch_allowed=false`, exit 1. `root_verify` uses the real 7/7 report from this repository copied to `evidence/dsh-profile-migration-20261230/root-verify.json` (origin: final-audit `16-final-verify.json`), not a fabricated status. The four config-accepted bundles remain counted unresolved until runtime evidence; the two missing bundles also remain. A fingerprint is accepted only from a well-formed sanitized export and never implies account authorization. Pending real evidence: actual candidate Settings-page export and capabilities, account/MCP verification, isolated real-provider harmless tool loop, candidate desktop host with all required bundles, and a rollback that returns to a tested runnable state. Until then no live switch or founder release is claimed.

## Limits that keep rollout blocked

- The 0.3.0-rc.5 raw probes used manually submitted `tool-call` blocks. The candidate rc.2 model loop is deterministic protocol mock, not real LLM reasoning. Actual built-in `read` and `write` bodies and the post-dispatch write's filesystem side effect were verified; `edit`/`apply_patch`/`pwsh`, subagent, MCP, network, paid or production actions were not executed through the model loop (their raw built-in bodies were also not tested, except the guard evaluator names).
- The guard binds one actor/case per DSH process by config. There is no dynamic multi-session identity mapping, per-call approval issuance, or proof for tool calls dispatched outside the guarded registry.
- The tool registry guard is an in-process runtime control, not an OS filesystem ACL or a substitute for sandbox confinement. Host/OS fallback behavior is untested.
- Stable `0.4.0` is still unavailable from npm (`BLOCKED_TARGET_NOT_FOUND`, E404). The observed installed package self-reports `0.3.0-rc.5`, not the user-declared 0.3.5; prerelease `0.4.0-rc.2` was tested separately only as a disposable candidate.
- The initial isolated rc.2 config-load probe returned partial (six bundles skipped, three patch entries missing). After isolated-only upgrades/cleanup it still skips two bundles and no longer misses patch entries; four upgraded bundles have config acceptance only, not runtime evidence. No migrated profile has been validated in the desktop host, real LLM has not been run through the adapter, and no live switch/rollback was executed.
- No live profile migration, rollback-on-running-desktop test, client acceptance, real account/paid/MCP action, or founder signature was performed. `dispatch_allowed` remains false.
