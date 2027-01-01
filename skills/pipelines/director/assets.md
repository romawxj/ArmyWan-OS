# Stage 5 · Assets Director（本地素材）

> 角色：把分镜里的 4 个镜头变成 4 张**本地原创 SVG 卡片**。不调用付费模型、不发任何外网请求、不下载第三方素材。
> 上游参考：OpenMontage 的 `assets` 段（asset manifest + 每件资产带 sha256 与授权字段）与 `assets-director` 技能（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`）。
> 机器可执行实现：`packages/director/handlers.mjs` 的 `assetsHandler`、`renderCardSvg`。

## 唯一目标

为 `scene_plan.scenes[]` 每场生成一张 1280×720 的 SVG 卡片，写 `assets/sc-01.svg … sc-04.svg`，并把路径、字节数、sha256、授权、是否付费登记进 `artifacts/assets.json`。

## 输入

- `artifacts/scene_plan.json`（每场 `asset_spec.headline / subline` 与 `energy`；强调色由素材段按场景序号自行选取）。
- 工具 `local.assets.svg_cards`（free / local / offline）。

## 步骤

1. 逐场渲染卡片：深色底 + 强调色条 + 场景序号 `01/04` + 自动换行的 `headline`（最多 3 行）+ `subline` + 情绪能量条。
2. 计算每张 SVG 的 UTF-8 字节数与 `sha256`（原始字节，不做规范化）。
3. 生成 manifest：`assets[] = {asset_id:"asset-sc-01", scene_id:"sc-01", kind:"svg_card", path:"assets/sc-01.svg", sha256, bytes, licence:"local-original", paid:false}`。
4. 汇总 `asset_count`、`total_cost_usd: 0`、`paid_calls: 0`、`external_calls: 0`、`producer_tool`。
5. 写决策 `dec-assets-01`：比较素材方案（如"本地原创 SVG 卡片" vs "外部生成图"），把付费/联网方案放进 `alternatives` 并说明为何不选。

## 输出契约

- 文件：`artifacts/assets.json` + `assets/sc-0X.svg`；schema：`schemas/v3/director-assets.schema.json`（`armywan.director.asset-manifest.v1`）。
- 必需：`run_id`、`created_at`、`producer_tool`、`assets[]`（≥3）、`asset_count`、`total_cost_usd`、`paid_calls`、`external_calls`。
- 决策日志：`decisions/assets.json`。

## 通过条件

- 每个场景恰好一件素材；`asset_count === assets.length`；文件存在且字节数、sha256 与 manifest 一致（QA 会从磁盘重算）。
- 全部 `paid:false`、`licence:"local-original"`，零付费、零外呼。

## 拒绝与回退

- 分镜缺失/不合法 → `ASSET_INPUT_INVALID`；素材与 manifest 不一致 → `ASSET_HASH_MISMATCH`；QA 发现哈希问题 → `rework_to: "assets"`。

## 禁止

- 不要调用图像生成、字体下载、图库或任何外部请求；本段工具在注册表里就是 local / free。
- 不要手改 manifest 里的 sha256 而不重算文件；不要写 `artifacts/compose.json`。
- 不要在 SVG 里写脚本（`<script>`）、外链或外部位图。

## 恢复语义

kill 在 assets 或更晚：续跑只重算未提交段；重新生成的 SVG 与 manifest 字节一致。若 kill 在 compose，assets 及其 checkpoint 原样复用，不重写。
