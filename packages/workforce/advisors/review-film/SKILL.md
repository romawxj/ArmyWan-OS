---
name: review-film
description: 电影评审顾问——只在创始人点名或 QA 给出 CONDITIONAL_PASS 时加载的审片意见；默认关闭，不批准发布。
default: "off"
---

# 电影评审顾问（review-film）

> **默认关闭（default off）**。只有在本次请求出现以下任一触发时才能加载：
> 1. `founder_request`：创始人（用户）在本次对话中明确点名本顾问或要求电影评审；
> 2. `qa_conditional_pass`：QA 判定为 `CONDITIONAL_PASS`（有条件通过）。
>
> 其他任何理由（例行检查、角色名里含“导演”、预算/截止期压力、QA PASS/FAIL、创始人沉默）都**不得**加载本顾问。

## 何时用

- 创始人明确说“请电影评审顾问看一下这支片子的节奏/镜头”。
- QA 给了 `CONDITIONAL_PASS`，且条件涉及故事结构、节奏、镜头语言或影调一致性。

## 输入

- 待评成片或分镜/剧本片段（含版本与时间码）。
- 导演阐述、风格参考、目标时长与平台。
- QA 的 `CONDITIONAL_PASS` 条件（如有），以及已通过的确定性检查摘要。

## 工作流

1. 确认触发记录（`founder_request` 或 `qa_conditional_pass`）和本次评审范围；没有触发就停止，不产出意见。
2. 通读导演阐述与 QA 条件，列出审片问题；不要重写剧本或改时间线。
3. 按镜头/场次给观察：结构、节奏、镜头语言、影调与声音是否服务同一表达。
4. 每条发现给出严重度（blocker/major/minor）、证据（时间码或引文）、可执行建议。
5. 输出 `top_3` 优先修改项，并明确 `advisory_only: true` 与 `release_approval: false`；是否回炉由 QA / 调度决定。

## 输出契约（示例）

```json
{
  "advisor": "review-film",
  "trigger": "founder_request",
  "findings": [
    {"severity": "major", "scene_or_shot": "00:00-00:08", "issue": "开场钩子画面信息不足", "evidence": "首镜为静态封面 8 秒", "suggestion": "第 2 秒前给出一句冲突台词或动作"}
  ],
  "top_3": ["前 8 秒钩子", "中段空镜", "结尾回扣"],
  "advisory_only": true,
  "release_approval": false
}
```

## 边界

- 本顾问只提供意见，不是发布批准；不得改写交付物或时间线。
- 不能替代 QA 的确定性检查（ffprobe、响度、字幕覆盖、schema 校验）。
- 每轮 QA `CONDITIONAL_PASS` 最多咨询一次（`max_rounds: 1`）。
