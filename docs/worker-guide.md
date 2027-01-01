# ArmyWan 工程师 / 管家接单工作规程

这份规程是 RQ-301 的落地入口：**先查工程图谱，再精读文件；图谱查不到时自动回退文本搜索，不卡单。** 适用于工程改码、管家拆单和影响面评估。图谱只读，不修改代码、不访问外部网络、不写业务数据。

## 1. 本地安装与登记

- 工具：`codebase-memory-mcp` **0.13.0**，上游 [`DeusData/codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp)，commit `eb2ca234c8b4ea9d6f630479ce76250b9f5fd552`（MIT，未复制上游源码，只使用官方发布二进制）。
- 已装在本机用户目录 `%LOCALAPPDATA%\Programs\codebase-memory-mcp\codebase-memory-mcp.exe`，安装器已校验下载校验和；未改动现有 DSH / Agent 配置。
- 登记文件：[`integrations/codebase-memory/registry.yaml`](../integrations/codebase-memory/registry.yaml)。它记录来源、commit、版本、17 个工具名、索引项目和回退规则，供升级或回滚使用。
- 可移植覆盖：设置环境变量 `ARMYWAN_CBM_BIN` 指向二进制；不把个人目录写进仓库或用例。
- 从上游安装器重装示例：`install.ps1 --skip-config`（Windows PowerShell）。升级时把新版本与 commit 更新进登记文件，重跑 `npm test`、`npm run verify` 和本页的基准脚本。

## 2. 接单第一步：先查图

工程师或管家接到“改某函数 / 判断某字段影响面 / 修某行为”的任务，按下面顺序做，**不要一上来全仓搜索或整文件通读**：

1. **查符号**：确认编辑点是否真实存在、在哪个文件、哪几行、有多少入边/出边。
   ```powershell
   npm run graph:query -- createManualWorkOrder
   ```
   返回 `mode: "graph"` 时，`results[].file`、`results[].lines` 是精读入口；`results[].connected` 是相连的调用方、依赖和测试线索（如 `tests/manual-delivery.test.mjs`、`tools/steward.mjs`）。
2. **查调用方**：改动函数签名、返回值、抛错语义前，先看谁调用、有没有测试调用。
   ```powershell
   npm run graph:trace -- createManualWorkOrder
   ```
   返回入边 caller 列表和 `test: true/false`；`test: true` 的 caller 必须看对应测试。
3. **查依赖与影响面**：先用 `connected` / `trace` 圈定范围；只精读编辑点、直接测试、签名受影响或必须同步修改的调用方。能靠图谱确认“不受影响”的文件，不重复打开。需要复杂关系时可直接用登记的上游 17 个工具（`query_graph`、`trace_path`、`get_code_snippet` 等），但只做只读查询。
4. **改码后**：先跑定向测试，再跑全量 `npm test`；改动多文件或改公开符号后重建索引（见第 4 节），避免下一次查询拿到旧行号。
5. **写决策记录**：工作单/证据中留下查了哪个符号、哪些 caller/测试、实际读了哪些文件、为何够用。复用 `evidence/v3/RQ-301/graph-benchmark.json` 的指标格式即可。

### 例子（RQ-301 自身的真实改码任务）

任务：修复 `createManualWorkOrder` / `newWorkOrderId` 对非法 `createdAt` 抛 `RangeError` 而不是 `ManualIntakeError(CREATED_AT_INVALID)` 的缺陷，并补回归测试。

- 不查图：用 `git grep -l -F createdAt` 命中 **27** 个文件，逐个整读约 **668,617 字节**。
- 查图：`search_graph(createManualWorkOrder, include-connected)` 一次返回编辑点和相连测试 `tests/manual-delivery.test.mjs`，只精读 **2** 个文件、**10,695 字节**。
- 结果：读文件数 **27 → 2（-92.59%）**，读取字节 **-98.40%**，达到“重复读文件减少 50%”目标。
- 按 UTF-8 字节/4 估算上下文 token：不查图约 **167,155**，查图约 **2,674（-98.4%）**。
- 耗时也如实记录：不查图 `109.09 ms`，查图 `1047.74 ms`（其中 CBM CLI 查询 `1046.93 ms`，读文件本身约 `0.81 ms`）。在本仓库这种小体量下，图谱省的是读取量和 token，不是总墙钟时间；大任务或复用暖 daemon / 持久索引时才能把查询开销摊薄。不要用“更省时”掩盖这个事实。
- 证据：`evidence/v3/RQ-301/graph-benchmark.json`（脚本 `npm run graph:benchmark -- --json-out evidence/v3/RQ-301/graph-benchmark.json` 可重放），改码与回归测试日志同目录。

## 3. 查不到时：自动回退，不卡单

`npm run graph:query -- <symbol>` 调用 `packages/codebase-memory/index.mjs` 的 `queryGraphWithFallback`，以下情况自动改走本地文本搜索并返回 `mode: "fallback"`：

- 二进制没装、路径失效或被环境策略禁用（`reason: "binary-missing"`）；
- 图谱没有命中（`reason: "graph-empty"`）；
- 查询报错、超时或返回坏 JSON（`reason: "graph-query-failed"`，`detail` 保留诊断）。

回退结果给 `file`、`line`、`text`，工程师据此再用 `read`/`git grep` 精读；不联网、不写文件、不阻塞工作单。`npm run graph:trace` 失败时会提示改用 `query` 回退。缺索引或索引损坏时不要等待修复：先用回退完成当前任务，再在 `evidence/v3/RQ-301/` 留一条原因，重建索引留到改动稳定时做。

## 4. 索引生命周期

- 索引项目名固定 `armywan-os`，仓库 `E:\ArmyWan`（以当前工作副本为准），`mode=full`，17 个工具全部保留，索引写入本机用户态缓存而非仓库；`.gitignore` 同时忽略 `.codebase-memory/`，`verify` 会检查没有此类文件进入 Git 候选集或索引。
- 首次/重建：
  ```powershell
  npm run graph:index
  ```
  等价的底层命令：`codebase-memory-mcp.exe cli --json index_repository --repo-path <repo> --mode full --persistence false --name armywan-os`。
- 有多个 worker 同时改文件时，索引可能返回 `aborted_previous_preserved`：旧索引仍可查询，这不代表源码损坏。等并行写入告一段落再重试；当前任务用旧索引定位或回退搜索即可。
- 暖 daemon 可减少冷启动但本机实测每条 CLI 仍有约 1 秒固定开销：`codebase-memory-mcp.exe daemon start` / `daemon status` / `daemon stop`。不是必需步骤。
- 不上传索引、不提交二进制、不提交缓存库；升级/回滚只改登记文件中的版本与 commit，并重跑验收。

## 5. 验收对照（RQ-301）

| 要求 | 落点 |
| --- | --- |
| 本地安装并登记 MCP、17 工具全开、索引仓库 | 登记文件；`evidence/v3/RQ-301/` 的安装/索引日志；`list_projects` 查到 `armywan-os` |
| 先查符号、调用方、依赖、影响面，再精读 | 本页第 2 节；`packages/codebase-memory/index.mjs` 的 `searchSymbolGraph` / `traceCallers` |
| 查不到自动回退、不卡单 | `queryGraphWithFallback` + `fallbackTextSearch`；`tests/codebase-memory.test.mjs` 的 missing / empty / failed 三例 |
| 对比查图前后读文件数与耗时并登记台账 | `scripts/codebase-memory-benchmark.mjs`；`evidence/v3/RQ-301/graph-benchmark.json`；`docs/v3/delivery-ledger.json` 的 RQ-301 条目 |
| 索引不入 Git，`verify` 检查 | `.gitignore`；`tools/verify.mjs` 的 `codebase-memory-index-not-in-git` 检查 |
