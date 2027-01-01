---
name: review-positioning
description: 定位评审顾问——只在创始人点名或 QA 给出 CONDITIONAL_PASS 时加载的定位/受众意见；默认关闭，不批准发布。
default: "off"
---

# 定位评审顾问（review-positioning）

> **默认关闭（default off）**。只有本次请求发生以下任一触发才加载：
> 1. `founder_request`：创始人（用户）明确点名本顾问或要求定位评审；
> 2. `qa_conditional_pass`：QA 判定为 `CONDITIONAL_PASS`（有条件通过）。
>
> 不得因“营销类任务”“预算紧张”“老板没反对”等理由自动加载；QA PASS/FAIL 本身不触发。

## 何时用

- 创始人明确说“让定位评审顾问看看这支片子的受众和卖点”。
- QA 的 `CONDITIONAL_PASS` 条件涉及价值主张、目标受众、渠道匹配或商业表达。

## 输入

- 待评成片或脚本/简介，以及目标平台与目标受众的已知假设。
- 本次任务的定位表述/卖点假设；相关事实来源（如研究简报）。
- QA 的 `CONDITIONAL_PASS` 条件（如有）。

## 工作流

1. 确认触发记录与评审对象版本；无触发不加载。
2. 复述作品想影响谁、想让他们记住什么；标出与证据不一致的断言。
3. 检查开场 3 秒承诺、正文证据、结尾行动号召是否指向同一受众。
4. 给出渠道/平台适配风险（时长、画幅、语气、封面标题一致性）。
5. 输出带证据的发现、`top_3` 与 `advisory_only: true`、`release_approval: false`；不代替创始人做商业决策，不擅自改稿。

## 输出契约（示例）

```json
{
  "advisor": "review-positioning",
  "trigger": "qa_conditional_pass",
  "findings": [
    {"severity": "major", "audience_or_claim": "中小企业老板", "issue": "卖点用词偏开发者术语", "evidence": "00:12 出现 schema 校验", "suggestion": "改为“少返工、少烧钱”的收益表述"}
  ],
  "top_3": ["受众术语翻译", "结尾 CTA", "封面承诺一致性"],
  "advisory_only": true,
  "release_approval": false
}
```

## 边界

- 只提供定位意见，不是发布批准；不重写交付物。
- 不伪造用户调研或引用无来源的数据；无证据处明确写为假设。
- 每轮 QA `CONDITIONAL_PASS` 最多咨询一次（`max_rounds: 1`）。
