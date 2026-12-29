# DSH host adapter — isolated guard and raw tool-execution probes

Date: 2026-12-29. Status: **isolated real-DSH guard and raw `ctx.tools.execute` probes verified for the actual built-in `read`/`write` tools; no model end-to-end, not 0.4.0, not production.**

## What exists

- `integrations/dsh-adapter/policy.mjs` is a synchronous, fail-closed Cordis `ToolGuard`. It reads the ArmyWan SQLite ledger in read-only mode on every protected call and allows only when the configured `(caseId, actor)` has a committed production dispatch and the case is still `baseline_ready`. Closing the case revokes the allow.
- `integrations/dsh-adapter/index.mjs` exports the DSH guard plugin (`name`, `inject = ['tools']`, `apply(ctx, config)`), registering the policy through `ctx.tools.guard(...)`.
- `integrations/dsh-adapter/executor-probe.mjs` is a test-only DSH plugin. It mounts the same guard, registers the harmless `armywan_probe_effect` tool, and submits one raw `ToolCallBlock` through the real `ctx.tools.execute()` pipeline. It does not call a model.
- `integrations/dsh-adapter/builtin-probe.mjs` is an isolated evidence plugin. It mounts the same guard and submits one raw `ToolCallBlock` for an existing built-in tool through real `ctx.tools.execute()`. The disposable `sdk-minimal` profile patch enables the actual `tool-fs` read/write bodies; it does not call a model or replace the registry.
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

## Limits that keep rollout blocked

- The raw executor probes used manually submitted `tool-call` blocks. No model request or LLM loop was exercised. Actual built-in `read` and `write` bodies and the post-dispatch write's filesystem side effect were verified; built-in `edit`/`apply_patch`/`pwsh`, subagent, MCP, network, paid or production actions were not executed through `ctx.tools.execute`.
- The guard binds one actor/case per DSH process by config. There is no dynamic multi-session identity mapping, per-call approval issuance, or proof for tool calls dispatched outside the guarded registry.
- The tool registry guard is an in-process runtime control, not an OS filesystem ACL or a substitute for sandbox confinement. Host/OS fallback behavior is untested.
- No 0.4.0 package exists at the target (`BLOCKED_TARGET_NOT_FOUND`); the observed package self-reports `0.3.0-rc.5`, not the user-declared 0.3.5.
- No live profile migration, rollback-on-running-desktop test, client acceptance, real account/paid/MCP action, or founder signature was performed. `dispatch_allowed` remains false.
