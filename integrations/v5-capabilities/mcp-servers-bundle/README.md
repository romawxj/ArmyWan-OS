# ArmyWan v5 MCP servers bundle

Config-only DeepSeek Harness bundle that adds **codebase-memory** and **OpenFilm**
to the existing shared `@deepseek-ai/dsh-mcp-manager` fleet as additive server
rows. It does not replace the manager's `config.servers` map and does not touch
existing `jianying-mcp`, `windows-mcp-bridge` or `blender-mcp` rows.

## What it inserts

| Managed server | Row id | Transport | Command |
|---|---|---|---|
| `codebase-memory` | `armywan-v5-mcp-codebase-memory` | stdio | `C:/Users/<user>/AppData/Local/Programs/codebase-memory-mcp/codebase-memory-mcp.exe` |
| `openfilm` | `armywan-v5-mcp-openfilm` | stdio | `C:/Program Files/nodejs/npx.cmd -y openfilm@0.6.4 mcp` |

`@deepseek-ai/dsh-mcp-manager/server` is exported by the DSH 0.3.0-rc.5 runtime
already installed in this profile (manager row id `mcp-manager`, base bundle
`@deepseek-ai/dsh-web-app`). A server row registers its entry with
`ctx.mcpManager`, so it appears in the manager's live fleet exactly like a
`config.servers` entry. Rows take `disabled: true` (not `enabled`) if they ever
need switching off.

## Install (lead/owner action — NOT done by task-9)

The live profile `C:\Users\<user>\.dsh\profiles\desktop\` was deliberately left
untouched. Preferred installation, from the DSH side:

1. `plugin_manager` → `action: "install_bundle"`, `target` =
   `E:\ArmyWan\integrations\v5-capabilities\mcp-servers-bundle` (absolute local
   package directory from the DSH docs' fallback install path).
2. Approve/apply the profile change; reload/restart DSH if the bundle list asks
   for it.
3. Verify the rows are live and tools exist (below).

Alternative, if installing a new bundle is not wanted: append the top-level
`insert` block in `../mcp/desktop-profile.patch.yml` to the end of the profile's
`cordis.patch.yml`. Do not replace the file. A direct `mcp-manager.config.servers`
snippet is also in `../mcp/manager-servers.patch.yml` (complete-map replacement,
use only when no other managed servers exist).

## Health expectations after reload

- MCP manager fleet status should list `codebase-memory` and `openfilm` as
  connected/ready with no `waiting-credentials`, no spawn error and no reconnect
  exhaustion. Both are credential-free stdio commands. Environment variables
  from the manager are scrubbed, but PATH/SystemRoot/USERPROFILE remain; absolute
  commands are used for that reason.
- Agent tools should gain the namespaced sets `mcp__codebase-memory__*`
  (17 tools in 0.13.0) and `mcp__openfilm__*` (26 tools in 0.6.4).
- Read-only health calls:
  - `mcp__codebase-memory__list_projects` → includes `armywan-os` (index of
    `E:\ArmyWan`, stored outside git; do not create a second project).
  - `mcp__codebase-memory__search_graph` with project `armywan-os` and name
    pattern `^createManualWorkOrder$` → `packages/manual-delivery/index.mjs`
    lines 42-149 plus the connected callers.
  - `mcp__openfilm__skill` with `{}` → succeeds, 2803-byte instructions, sha256
    `f3429862...` (full digest in `evidence/v5/phase1/openfilm/handshake.json`).
- `openfilm` has a 120 s startup budget because `npx` may resolve the registry on
  a cold cache. The drill already populated the npm cache and measured 3.8 s.
- The npm MCP SDK uses `cross-spawn` with `shell: false`, so `npx.cmd` is run
  through the `.cmd` shim without a shell; the pinned CLI handshake used the same
  `npx.cmd -y openfilm@0.6.4 mcp` invocation.

Health results after install are an owner (lead) step: task-9 cannot claim
`dsh_mounted` from this bundle until it is actually installed and visible.
