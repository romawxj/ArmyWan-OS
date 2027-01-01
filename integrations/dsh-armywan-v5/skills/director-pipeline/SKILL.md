---
name: director-pipeline
description: ArmyWan 导演流水线（Director Pipeline）的挂载桥接技能。按七阶段读取 E:/ArmyWan/skills/pipelines/director 下的真实阶段文档：Research → Proposal → Script → Scene Plan → Assets → Compose → QA；用于管家拆解导演任务与视频编导（DC-16-01）按阶段交付。仅在这些阶段文档的原意范围内工作，不替代 shot-library 选镜或技能验收。
---

# director-pipeline — 导演流水线挂载桥

`skills/pipelines/director/` 的七份阶段文档是流水线定义本体，目前没有各自的
`SKILL.md` 头（也无 YAML frontmatter），`dsh-skill-filesystem` 不会把裸目录识别
成技能。本技能是 v5 bundle 内的桥接入口：它本身可被发现，内容只做导航，不复制、
不改写阶段规则。**规则以仓库里的阶段文档原文为准**（绝对路径如下，读文件时按原文
执行；若两者有出入，以仓库原文为准）。

## 七阶段（按顺序）

| 阶段 | 文档（absolute path） | 主标题 |
|---|---|---|
| 1 | `E:/ArmyWan/skills/pipelines/director/research.md` | Stage 1 · Research Director（资料研究） |
| 2 | `E:/ArmyWan/skills/pipelines/director/proposal.md` | Stage 2 · Proposal Director（提案与事前估价） |
| 3 | `E:/ArmyWan/skills/pipelines/director/script.md` | Stage 3 · Script Director（事实句脚本） |
| 4 | `E:/ArmyWan/skills/pipelines/director/scene_plan.md` | Stage 4 · Scene Plan Director（分镜规划） |
| 5 | `E:/ArmyWan/skills/pipelines/director/assets.md` | Stage 5 · Assets Director（本地素材） |
| 6 | `E:/ArmyWan/skills/pipelines/director/compose.md` | Stage 6 · Compose Director（故事板合成） |
| 7 | `E:/ArmyWan/skills/pipelines/director/qa.md` | Stage 7 · QA Director（流水线验收） |

## 使用方式

1. **先读后做**：接到导演类任务时，先读对应阶段的文档全文，再按该阶段的输入、
   输出与闸门执行；不得跳过 QA 或把未验证内容说成已验收。
2. **按阶段交接**：上一阶段的产物是下一阶段的输入；需要回退时回到产生问题的阶段
   重做，不带着未解决项继续（具体规则见各阶段文档）。
3. **角色边界**：
   - 管家（ai-steward）：用本流水线把创始人需求拆成阶段任务、指定归属（DC-16-01
     主导编导；DC-16-02/03/04 分别做视觉、声音字幕与成片质检），并汇总验收；
   - 视频编导（DC-16-01）：按七阶段产出研究、提案、脚本、分镜、素材清单、
     故事板合成方案与 QA 记录。选镜/镜头卡库用 `shot-library` 技能，与本技能
     分工不重叠；本流水线文档里引用的 `shot-library` 即该技能。
4. **不越权**：阶段文档若要求创始人确认、估价或合规预检，照原文停下来报告，
   不代替创始人批准；不编造素材、报价或能力。

## 相关但独立的技能

- `shot-library`（`E:/ArmyWan/skills/pipelines/shot-library/SKILL.md`）：只做选镜与
  分镜草稿；由 `skills/pipelines/shot-library` 目录单独挂载给 DC-16-01/DC-16-02。
- 五份 creator-selected 技能按岗位单独挂载（见 `roles/mapping.md`）。
- 本桥接技能不挂载 `armywan-content-preflight`（那是 staging 内容预检，由内容相关
  岗位按需使用；v5 Phase 0 的挂载清单以 `roster.json` / `roles/mapping.md` 为准）。
