# @armywan/dsh-armywan-v5

ArmyWan-OS v5 **Phase 0** DSH bundle: 35 rebuilt agent presets (`preset-ai-steward` … `preset-dc-16-04`), one scoped §5.2 model-router row per preset, and mountable skill dirs. Generated from the legacy source at git `e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js` — nothing in `cordis.patch.yml` or `presets.js` is hand-edited.

- Status: static checks pass (12/12 tests); installed into the live DSH profile as `5.0.0-phase0.1` and all 35 presets are listed by host `Config.listConfigs` (total 40 = 5 built-in + 35 armywan). Runtime per-preset model selection / skill listing / MCP handshake are **not yet verified**.
- Full report, source anchors, audit D1–D13 disposition and open items: [`../../docs/v5/phase0.md`](../../docs/v5/phase0.md)
- Evidence: [`../../evidence/v5/phase0/`](../../evidence/v5/phase0/)

## Install / refresh

`plugin_manager { action: "install_bundle", target: "E:/ArmyWan/integrations/dsh-armywan-v5" }` (already applied once by the lead; re-run after a rebuild / path move). Do not copy files into the live profile by hand.

## Layout

| Path | Role |
|---|---|
| `package.json` | bundle manifest: name, version, `dsh.bundle.patch: ./cordis.patch.yml`, exports, files |
| `presets.js` | **source of truth** for the 35 presets (config `{id,name,description,order,plugins}`); adds `armywan:model-router` placeholder + per-role `customSkillDirs` |
| `scripts/rebuild_legacy_presets.cjs` | deterministic `git show e6cb164:...` → transforms → `presets.js` |
| `scripts/build_meta.cjs` | writes `meta/preset-meta.json` (roles/pool/models/skills from audit + roles.yaml) |
| `scripts/build_presets.cjs` | `presets.js` + meta → `cordis.patch.yml`, `meta/preset-build-report.json`, `roster.json`, `roles/mapping.md`; `--check` verifies freshness |
| `scripts/build_roster.cjs` | `meta/preset-meta.json` + `presets.js` + `roles/roles.yaml` → `roster.json`, `roles/mapping.md`; `--check` |
| `scripts/js-yaml-tag.cjs` | `!!js` YAML tag used by DSH's loader (js-yaml custom tag) |
| `cordis.patch.yml` | **generated** DSH bundle patch: 35 `insert` rows, `cordis:group` wrapper per preset, scoped `armywan-model-router` row (absolute file URL) |
| `model-router.js` | ESM plugin (`name`, `inject`, `apply`): on `agent/created` → `agent.model.select({provider, model})`; no fallback |
| `roster.json` | 35-row machine-readable roster (duty, role, profile, worker_pool, model, skills, skill_mounts, mcp, mcp_planned) |
| `skills/director-pipeline/SKILL.md` | bridge skill so `director` pipeline is mountable (repo `skills/pipelines/director/*.md` have no frontmatter) |
| `meta/` | `preset-meta.json`, `preset-build-report.json`, `roster-build-report.json` |

## Rebuild / verify

Run from `E:/ArmyWan` (requires Node ≥ 18 and the repo's `yaml` devDependency; legacy source is read via `git show e6cb164:...`):

```powershell
node integrations/dsh-armywan-v5/scripts/rebuild_legacy_presets.cjs
node integrations/dsh-armywan-v5/scripts/build_meta.cjs
node integrations/dsh-armywan-v5/scripts/build_presets.cjs
node integrations/dsh-armywan-v5/scripts/build_roster.cjs
node integrations/dsh-armywan-v5/scripts/build_presets.cjs --check
node --test tests/v5-presets.test.mjs
```

`presets.js` changes (e.g. prompt edits) are made in `rebuild_legacy_presets.cjs` transforms or in `presets.js` only with a matching rebuild; `cordis.patch.yml` must always come from `build_presets.cjs`. The router row's name is an **absolute file URL** to `model-router.js`, regenerated from the bundle location — if the repo moves, rebuild before installing.

## Model binding (§5.2)

`provider: qwen-token-plan-cn` for all 35: `glm-5.3` for `ai-steward`, `dc-12`, `dc-16-01`; `qwen3.8-flash` for `dc-13`, `dc-14`, `dc-15`, `dc-17`, `dc-16-02`; `deepseek-v4.1-flash-1214` for the other 27. DSH's `agent-default-model` is process-wide, so each preset gets its own scoped router row. `integrations/dsh-settings/model-registry.yaml` is **not** edited (its `assigned_roles` is schema-locked to 7 legacy keys/const models); see `evidence/v5/phase0/registry-sync.json`.

## Skills and MCP

- 8 presets carry `customSkillDirs` (7 real dirs): `ai-steward` → director bridge; `dc-14` → bri-cover-generate; `dc-15` → bri-cover-generate + bri-chinese-typeset; `dc-04-02` → bri-chinese-typeset; `dc-06-02` → viral-remake; `dc-16-01` → hook-3s-script + shot-library + director; `dc-16-02` → bri-cover-generate + shot-library; `dc-16-03` → bri-video-srt. `includeDefaultRoots: false`.
- `jianying` MCP is provided by the installed `dsh-jianying-mcp` bundle for `dc-16`, `dc-16-01..04`; the old per-preset duplicate rows are removed (audit D12). `openfilm` / `codebase-memory` / `agent-reach` are planned only (not mounted, listed in `mcp_planned`).
- On duty (10): `ai-steward`, `dc-02`, `dc-04`, `dc-12`, `dc-16`, `dc-16-01`, `dc-16-02`, `dc-16-03`, `dc-16-04`, `dc-01-01`; other 25 sleeping.
