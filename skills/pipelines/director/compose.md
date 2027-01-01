# Stage 6 · Compose Director（故事板合成）

> 角色：把 4 张素材卡片按分镜时间轴排成一张 2×2 故事板预览，并核对"时间轴上每一格用的确实是 manifest 里那张图"。
> 上游参考：OpenMontage 的 compose / render 阶段（assemble + verify inputs + output hash）与 `compose-director` 技能（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`）。
> 机器可执行实现：`packages/director/handlers.mjs` 的 `composeHandler`、`renderContactSheetSvg`。

## 唯一目标

产出 `artifacts/compose.json`（时间线 + 预览哈希）与 `artifacts/compose-preview.svg`（1280×（168+4×380+40）的 SVG 故事板联系表）。

> ⚠️ 范围说明：本段产出的是**本地 SVG 故事板预览**，不是导出的 MP4 成片。没有渲染视频、没有编码、没有 TTS；RQ-304 的 post-render 媒体验收（ffprobe / 黑帧 / 静音 / 响度）不在 RQ-303 内，也不在此声称完成。

## 输入

- `artifacts/scene_plan.json`（时间、标题、句子分配）。
- `artifacts/assets.json` + `assets/*.svg`（素材文件在磁盘上）。
- 工具 `local.compose.storyboard`。

## 步骤

1. 读 manifest 与每个 `asset.path` 的**磁盘字节**；重新计算 sha256 并与 manifest 比对，不一致立即 `ASSET_HASH_MISMATCH`，不写产物。
2. 从分镜生成 `timeline[]`：`{order, scene_id, asset_id, asset_path, asset_sha256, start_s, end_s, sentence_ids[]}`，顺序与分镜一致、时间连续。
3. 渲染 2×2 联系表：每格含场景编号、`headline`、`subline`、句子标签（`s-01 · s-02`）；顶部写 `topic`；每格嵌入场景的强调色与能量条。
4. 计算预览文件字节数与 sha256，写 `preview {path:"artifacts/compose-preview.svg", sha256, bytes, kind:"svg_contact_sheet"}`。
5. 汇总 `scene_count`、`duration_s`、`assets_verified`、`paid_calls:0`、`external_calls:0`、`total_cost_usd:0`。
6. 写决策 `dec-compose-01`：比较合成方案（如"2×2 故事板联系表" vs "单张长图/视频编码"），说明本地与零成本取舍。

## 输出契约

- 文件：`artifacts/compose.json` + `artifacts/compose-preview.svg`；schema：`schemas/v3/director-compose.schema.json`（`armywan.director.compose-report.v1`）。
- 必需：`run_id`、`rendered_at`、`renderer`、`preview{path, sha256, bytes, kind}`、`timeline[]`、`scene_count`、`duration_s`、`assets_verified`、`paid_calls`、`external_calls`、`total_cost_usd`。
- 决策日志：`decisions/compose.json`。

## 通过条件

- `timeline.length === scene_count === 4`；从 0 到 45s 连续无缺口；`assets_verified === timeline.length`。
- 预览 SVG 可从磁盘复算哈希；时间线条目的 `asset_sha256` 与 manifest 和实际文件一致。

## 拒绝与回退

- 输入缺失 → `COMPOSE_INPUT_INVALID`；素材哈希漂移 → `ASSET_HASH_MISMATCH`；QA 发现时间线/预览问题 → `rework_to: "compose"`。

## 禁止

- 不要调用视频编码、云渲染、TTS 或任何外部服务；不要写成片 MP4 或声称已导出。
- 不要跳过哈希核对直接拼预览；不要引用 manifest 之外的素材。
- **本段是恢复演练的默认 kill 点**：进程在 compose 之前被杀时，前 5 段 checkpoint 已落盘，续跑只重做 compose 与 qa，最终所有文件哈希与干净运行一致。

## 恢复语义

`--kill-stage compose` 之后：保留 `checkpoints/05-assets.json` 及之前 5 个 checkpoint，留下 `artifacts/compose.json.partial.json` 与 `checkpoints/06-compose.json.tmp`（无 compose checkpoint）；`--resume` 清理残留、重算 compose、qa，`final_digest` 与 clean 运行相同。
