# Changelog

## 2027-01-01 — legacy legion cleanup (staging only)

- Removed the old legion leftovers from the active staging repository per the founder instruction: deleted `corps-archive/` (59 archived Skills, 3 old plugins), `upgrade-reports/`, the old catalog builder and the stale smoke probe; replaced the archive with an empty `archive/` (`catalog.json` 0 Skills / 0 plugins) and its README.
- Deleted the superseded reports and rewrote `docs/migration/legacy-disposition.md` and `docs/migration/restore-and-rollback.md` for the three-environment model (`staging`, `production`, `archive`): no `legacy-production` role, no old-repo or old-profile fallback. README, portal guide and v3 docs no longer point to old paths; RQ-305 upstream clone moved to the Git-ignored `var/upstream/video-shotcraft` (overridable with `ARMYWAN_SHOTCRAFT_UPSTREAM`).
- The portal deliverables index no longer has hidden defaults to the old organization repository or old worktrees: set `ARMYWAN_CORPS_ORG_ROOT` / `ARMYWAN_WORKTREES_ROOT` explicitly, otherwise the page shows an empty index with a warning. Profile snapshot export no longer rewrites old root strings; only the user-home prefix is redacted.
- Desktop profile `desktop` now keeps only the two local source plugins `dsh-qwen-image-generate` and `dsh-blender-mcp` under `local-plugins/`; the old `dsh-digital-corps` plugin, its junctions, presets and MCP entry were removed. The old repository, old profiles, old worktrees and caches on this machine were deleted after backup.
## Unreleased — DSH HTML settings console and Git-backed corps archive (staging only)

- Added a **DSH 设置与军团档案** page to the local HTML portal (`#dsh`): reads the actual desktop profile through a loopback-only API, shows masked credential references/account record names, Provider routes and default model, MCP servers and switches, registered/archived plugins, and the full Skill list with origin/status. The page supports real local writes for credentials, Provider routes, default model, custom MCP servers, MCP enable/disable, archive Skill installation and installable local plugins. Raw API keys are not returned by the state endpoint, never enter static assets or Git, and are written only to DSH's own `.credentials.yaml`; Provider/model/MCP/plugin config changes keep pre-write backups in the profile's `.armywan-backups`. OAuth/account authorization and paid actions remain outside the page; release, migration and payment flags stay unchanged.
- Prepared the local corps backup under `corps-archive/`: **59 Skills, 3 local plugins, 370 files (about 5.9 MB)** plus a generated `catalog.json`, archive README and `tools/build-corps-catalog.mjs`. Skills install with one click into `~/.dsh/skills/<id>` without overwriting a differing local copy; plugins install from the archive only when not already registered, preserving the profile's `package.json` backup and requiring DSH restart. The archive contains source/docs/assets and no `.env`, account storage, cookies or embedded secrets found in the committed-file scan; machine-specific old root paths were replaced with a documented `<CORPS_HOME>` placeholder before re-indexing.
- Added `tests/dsh-settings-portal.test.mjs` for the isolated credential/provider/MCP/archive flows and concurrent/read-only safety; full suite now **77/77 passed**. Documentation records the write boundaries, archive provenance, loopback security model and manual rollback caveats. This is a staging configuration console and archive backup, not production approval or third-party security certification.

## Unreleased — modular runtime and local rich-media delivery (staging only)

- Added the ArmyWan local HTML portal (`npm start` / `start-armywan.cmd`): root `index.html` with overview, quick setup, army, assets and onboarding/upgrade pages; real local writes for non-sensitive communication preferences and existing worker-pool limits; plus DSH first-run and upgrade guidance in the page, README and `docs/operator/portal-guide.md`. The loopback-only service uses an asset allowlist, CSP, same-origin/CSRF checks and atomic writes; no credentials, profile switch, paid action, production dispatch or release flag was enabled. Added six portal tests; current full suite: 74/74.
- Added the in-process modular monolith under `apps/` and `packages/`: composition root, short-lived worker entry, SQLite DAG task engine, policy engine, capability/knowledge/model registries, audit, content pipeline, delivery and recovery modules. Existing directories and release flags are preserved; no live profile, external platform, paid model or migration was touched.
- Added seven versioned declarative registries with JSON Schemas and fail-closed validators, SQLite migrations, a legacy-path/deprecation map, linked-worktree baseline gate and residue scanner. `verify` now runs 11 checks.
- Added 13 runtime tests covering doctor/config validation, parallel DAG execution, local retries with exactly-once effects, paused-process resume, timeout/circuit breaker, product/account cache isolation, corrupt-state restore, path/report traversal, manifest integrity, stale-branch blocking and legacy residue rejection. Full suite at that merge: 65/65.
- Added offline local rich-media delivery: a 41-file, 6.6 MB preview package (HTML/PDF/Markdown, PNG/JPG, 720p preview video with AAC audio and captions, synthesized audio, manifest/index and review records), manifest hash checks, media decoding checks and relocated-headless-Edge desktop/mobile evidence. The package is staging evidence; all production/publish/paid/migration/live flags remain `false`.
- **Still blocked / not claimed**: real content facts and platform accounts are not verified, cloud-drive adapters are contract-only and disabled, no paid master was generated, and this does not alter `BLOCKED_NO_GO`.

## 0.2.0-internal.1 — 2026-12-29

- 建立独立验证仓：SQLite Ledger、Ed25519 一次性回执、五阶段、五门正式派发。
- 建立活动规则/审批/生命周期/技能/集成/兼容性登记簿与哈希锁。
- 建立 13 类 Schema 与 `npm run verify`（布局、锁、Schema、fail-closed、隐私/大文件、11 个核心正负向测试）。
- 内部商业探索→锁定→基线→五门→closed 演练通过；审核链 13 事件、SQLite 完整性正常。
- 冲突规则 legacy→新映射、恢复回滚演练与 DSH 迁移边界报告。
- **未完成**：DSH 0.4.0 runtime adapter、profile 实际切换、真实 GitHub 保护/审批、外部业务验收。

## 2026-12-30 — DSH adapter and candidate rc.2 isolated evidence

- Added the fail-closed ArmyWan DSH ToolGuard and isolated guard/custom-executor/real built-in `read`/`write` probes for installed DSH `0.3.0-rc.5`; no live profile was changed.
- Installed prerelease `@deepseek-ai/dsh@0.4.0-rc.2` only under ignored `var/` and verified 12 isolated raw probe processes under bundled Node `v24.22.3`; stable `0.4.0` remained unavailable (E404).
- Added a deterministic model→tool loop probe using the official MIT protocol mock, a title/main routing façade, and actual candidate DSH headless processes. Pre/closed `write` calls were denied and returned as tool errors; post-dispatch exactly one `write` created the exact target and returned success to the next main model request. This is not real LLM inference.
- Added two routing regression tests; `npm test` now runs 18 tests. `npm run verify` remains 7/7.
- **Still incomplete**: stable DSH `0.4.0` acceptance, real-LLM model loop, other model-driven tools, live profile cutover/rollback, staging GitHub publication/protection, and founder-signed production release. `dispatch_allowed` remains `false`.

## 2026-12-30 — rc.2 isolated profile config-load probe (partial, NOT migration-ready)

- Added `tools/dsh-profile-migration-probe.mjs`: copy the verified baseline desktop profile to an ignored, isolated `DSH_HOME`, give it the non-reserved name `desktop-isolated`, and ask the installed prerelease `@deepseek-ai/dsh@0.4.0-rc.2` CLI (bundled Node `v24.22.3`) for `--dump-config`. It records the source/copy/before/after tree digests, raw process facts, skipped bundles and missing patch entries; it does not start the desktop host, edit the live profile, request exemptions or change compatibility to PASS.
- Result: `PARTIAL_CONFIG_LOAD_WITH_SKIPPED_INCOMPATIBLE_BUNDLES`, `migration_ready=false`. Although exit code was 0, 6 bundles were skipped (`@crosery/dsh-viewer`, `@deepseek-ai/dsh-client-ui-sidechat`, `@deepseek-ai/dsh-desktop-host`, `@deepseek-ai/dsh-wecom`, `@dsh-gis/dsh-qwen-image-generate`, `dsh-blender-mcp`) and 3 `cordis.patch.yml` entries were missing (`deep-view`, `dot`, `dot-attribution`). The copied 16,646-file tree was unchanged by the dump. Archived evidence: `evidence/dsh-profile-migration-20261230/` (redacted raw stdout/stderr plus summary and hashes).
- **Still incomplete**: this is a partial isolated CLI config-load observation only, not a working migrated desktop, not Electron-host E2E, not live cutover/hot rollback and not stable `0.4.0` acceptance.

## 2026-12-30 — public staging snapshot and GitHub CI hardening

- Published the sanitized staging tree to public `romawxj/ArmyWan-OS` with public governance documents, CODEOWNERS and a read-only Actions workflow; `production_dispatch_allowed` and every other release/external-action flag remain `false`.
- Fixed the Windows GitHub Actions failure in `tools/recovery-drill.mjs`: when `--out` was omitted, the old argv lookup selected `argv[0]` (the running Node executable) as an output directory. Output resolution now defaults to the evidence directory, never uses `argv[0]`, and rejects an explicit `--out` without a non-option path. Two regression tests were added; `npm test` is now 52/52 and `npm run recovery` passes without `--out`.
