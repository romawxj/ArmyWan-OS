# Stage 4 · Scene Plan Director（分镜规划）

> 角色：把 8 句旁白编成 4 个连续镜头，规定每个镜头"讲什么、用哪几句、画面主标题是什么、情绪强度多少"。
> 上游参考：OpenMontage 的 scene_plan / shot-list 产物设计与 `scene-director` 技能（commit `cdf36a075870201b164c1d865c00dbf7243c9ac0`）。
> 机器可执行实现：`packages/director/handlers.mjs` 的 `scenePlanHandler`。

## 唯一目标

产出 `artifacts/scene_plan.json`：`scene_count = 4` 个连续场景，完整、不重不漏地承载 `script.sentences[]`，并给素材段提供可渲染的 `asset_spec`。

## 输入

- `artifacts/script.json`（句子、时长、引用）。
- `artifacts/research.json`（用于给镜头挑可引用的事实标题）。
- 流水线 `scene_count = 4`；工具 `local.scene.planner`。

## 步骤

1. 读脚本句子；按语义把 8 句分成 4 组：`(s-01,s-02)`、`(s-03,s-04)`、`(s-05,s-06)`、`(s-07,s-08)`。
2. 每个场景给出：`scene_id "sc-01"…`、`index`（1–4）、`title`（中文短标题）、`sentence_ids[]`、`start_s / end_s / duration_s`（由句子边界推出）、`visual`（底色/构图/能量条的画面说明）、`energy`（0–1）、`asset_spec {kind:"svg_card", headline, subline}`。
3. 校验：场景连续覆盖 0→45s；每个 `sentence_id` 恰好出现一次；`scene_count === scenes.length === 4`；`total_duration_s = 45`。
4. 写决策 `dec-scene_plan-01`：比较分组方案（如"四镜均衡" vs "三镜长镜头"），写清选择理由。

## 输出契约

- 文件：`artifacts/scene_plan.json`；schema：`schemas/v3/director-scene-plan.schema.json`（`armywan.director.scene-plan.v1`）。
- 必需：`run_id`、`planned_at`、`scene_count`、`total_duration_s`、`scenes[]`（全部字段见 `schemas/v3/director-scene-plan.schema.json`）。
- 每个 scene：`{scene_id, index, title, sentence_ids, start_s, end_s, duration_s, visual, energy, asset_spec{kind, headline, subline}}`。
- 决策日志：`decisions/scene_plan.json`。

## 通过条件

- 场景数 ≥3、默认 4；时间轴连续无缺口；所有句子被恰好分配一次；每个场景 `end_s - start_s = duration_s`。
- `asset_spec.headline` 是给素材段/故事板预览的最终文案，必须非空且不臆造新事实（可用研究标题与已批准口号）。

## 拒绝与回退

- 脚本缺失/缺字段 → `SCENE_PLAN_INPUT_INVALID`。

## 禁止

- 不要在分镜里新增脚本没有的句子或改变句序（这会让 QA `timeline_coverage` 失败）。
- 不要让一个句子出现在两个场景里，也不要留下空场景。
- 不要直接生成 SVG（那是 assets 段的事）。

## 恢复语义

kill 在 compose 或更早：已完成的此段 checkpoint 与产物直接复用；续跑只从第一个缺失 checkpoint 开始，时间戳与哈希保持确定。
