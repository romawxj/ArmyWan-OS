# DSH host adapter — scoped guard prototype

Date: 2026-12-29. Status: **isolated real-DSH guard probe verified; not end-to-end, not 0.4.0, not production.**

## What exists

- `integrations/dsh-adapter/policy.mjs` is a synchronous, fail-closed Cordis `ToolGuard`.
  It reads the ArmyWan SQLite ledger in read-only mode on every protected call and
  allows only when the configured `(caseId, actor)` has a committed production
  dispatch and the case is still `baseline_ready`. Closing the case revokes the allow.
- `integrations/dsh-adapter/index.mjs` exports the DSH plugin `name`, `inject = ['tools']`
  and `apply(ctx, config)`, registering the policy through `ctx.tools.guard(...)`.
- Unknown/protected tools default to deny, including `write`, `edit`, `apply_patch`,
  `pwsh`, `cua_run_code` and future tool names. The default read-only allowlist is
  `read`, `glob`, `grep`, `skill`, `get_goal`, `list_agents`; a profile can override it.
- `tests/dsh-adapter.test.mjs` covers missing DB, pre-dispatch, wrong actor, wrong case,
  post-dispatch allow, invalid execution, closed-case revocation, unknown tools, and
  invalid startup config. Unit tests use the same contract as the installed DSH
  `ToolGuard`; they are not themselves runtime evidence.

## Real runtime evidence (installed DSH reports 0.3.0-rc.5)

`tools/dsh-adapter-runtime-probe.mjs` materializes three disposable snapshots under
ignored `var/dsh-adapter-runtime/`: pre-dispatch (`baseline_ready`, 0 dispatches),
post-dispatch (`baseline_ready`, 1 dispatch for `runtime-operator`), and closed
(`closed`, 1 dispatch). Each patch loads the real adapter module through the DSH CLI
`--patch` overlay. The adapter calls `ctx.tools.checkGuards()` on the real registry to
record four observations. The actual DSH process exited 0 and produced:

| Tool | pre-dispatch | post-dispatch | closed |
|---|---|---|---|
| read | allow | allow | allow |
| write | deny `ARMYWAN_DISPATCH_REQUIRED` | allow | deny `ARMYWAN_DISPATCH_REQUIRED` |
| apply_patch | deny `ARMYWAN_DISPATCH_REQUIRED` | allow | deny `ARMYWAN_DISPATCH_REQUIRED` |
| pwsh | deny `ARMYWAN_DISPATCH_REQUIRED` | allow | deny `ARMYWAN_DISPATCH_REQUIRED` |

The run used an isolated `DSH_HOME` under `var/dsh-adapter-runtime/home` and the
shipped `sdk-minimal` profile template named `armywan-runtime`; the desktop/live
profile was not edited. Evidence copies and hashes are under ignored
`evidence/dsh-adapter-20261229/`.

## Limits that keep rollout blocked

- The probe invokes the actual `ToolsService.checkGuards()` path directly. It does
  **not** run a model request that executes a real tool body through `ctx.tools.execute`;
  plugin mount is not a full end-to-end governance proof.
- The guard binds one actor/case per DSH process by config. There is no dynamic
  multi-session identity mapping, per-call approval issuance, or proof for tool
  calls dispatched outside the guarded registry.
- The tool registry guard is an in-process runtime control, not an OS filesystem ACL
  or a substitute for sandbox confinement. Host/OS fallback behavior is untested.
- No 0.4.0 package exists at the target (`BLOCKED_TARGET_NOT_FOUND`); the observed
  package self-reports `0.3.0-rc.5`, not the user-declared 0.3.5.
- No live profile migration, rollback-on-running-desktop test, real GitHub governance,
  real account/paid/MCP action, client acceptance or founder signature was performed.
  `dispatch_allowed` remains false.
