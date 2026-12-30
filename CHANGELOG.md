# Changelog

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
