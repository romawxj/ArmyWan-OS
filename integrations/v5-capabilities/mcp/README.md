# MCP configuration for ArmyWan v5 Phase 1

This directory holds copy-ready snippets; none of them was applied to the live
profile by task-9. The recommended artifact is the installable config-only
bundle at `../mcp-servers-bundle/` (reads `cordis.patch.yml` there).

## Recommended: install the bundle

```
plugin_manager action=install_bundle target=E:\ArmyWan\integrations\v5-capabilities\mcp-servers-bundle
```

The bundle inserts two `@deepseek-ai/dsh-mcp-manager/server` rows. The manager
is already active (`include:mcp-manager`, `@deepseek-ai/dsh-mcp-manager`
0.3.0-rc.5, row id `mcp-manager`), so no new client plugin package is needed.
The two rows are additive: they cannot clobber existing MCP servers or the
manager's `config.servers` map.

## Fallback A: append the server-row insert to the profile patch

Append the top-level list block in `desktop-profile.patch.yml` to the end of
`C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml`. It is identical to
the bundle patch. Do **not** replace existing content.

## Fallback B: target the manager's `config.servers` map

`manager-servers.patch.yml` uses `- id: mcp-manager` + `config.servers`. Per the
DSH mcp-manager README a profile patch replaces the **complete** servers map;
use only when the manager has no other configured servers you need to keep.
Rows from the bundle/fallback A are per-row and therefore preferred.

## Why `@deepseek-ai/dsh-mcp-manager/server`

- The live DSH base web-app bundle defines the manager row `id: mcp-manager`.
- `@deepseek-ai/dsh-mcp-manager` exports `./server`: each row registers one
  entry with `ctx.mcpManager`, so the manager's fleet/status/tool mounting is
  shared with Settings-configured servers.
- Config schema for a row: `serverName`, `transport`, `command`, `args`, `cwd`,
  `startupTimeoutMs`; it rejects `enabled` (use the row's `disabled`).
- The managed server name `codebase-memory` matches
  `integrations/codebase-memory/registry.yaml`; `openfilm` matches the
  integrations/openfilm id. Both are `[A-Za-z0-9_-]{1,32}`.

## Health checks after reload

| Check | Expected |
|---|---|
| manager fleet status | both `codebase-memory` and `openfilm` ready/connected; no spawn error |
| namespaced tools | 17 `mcp__codebase-memory__*`, 26 `mcp__openfilm__*` |
| `mcp__codebase-memory__list_projects` | contains `armywan-os` |
| `mcp__codebase-memory__search_graph({project:"armywan-os", name_pattern:"^createManualWorkOrder$"})` | `packages/manual-delivery/index.mjs:42-149` + connected callers |
| `mcp__openfilm__skill({})` | `isError:false`, 2803 text bytes |

Actual post-install results are not yet measured; they become available only
after the lead installs the bundle and reloads DSH.
