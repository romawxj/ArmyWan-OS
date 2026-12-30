---
name: armywan-content-preflight
description: ArmyWan 内部内容策划预检与低风险演练。仅根据已提供材料列出创作机会、方向、知识缺口和待审草稿；不把缺失的产品、品牌、受众或科学信息写成事实，不生成媒体，不外发或发布。Used for internal staging content planning rehearsals.
---

# ArmyWan 内容预检（仅隔离 staging 内部演练）

这是一个**只读、低风险的内容策划方法**。它不授权联网、生成图片或视频、写文件、联系平台或公开发布。适用时先加载本 Skill，再按下列顺序完成本轮策划预检。

## 事实防火墙

1. 只在输入明确提供、带来源且已核实的情况下，才把内容写成已核实事实。没有已核实产品参数、品牌手册、受众研究、科学/睡眠证据、授权素材时，对应事实数组必须保持空数组；不得用“通常”“众所周知”或模型记忆补齐。
2. 创始人的原始 brief 只证明业务目标和关注点，不等于产品功效、受众研究、临床结论或可用素材。由 brief 推出的用户情境、情绪和创意机制只能列为 `unverified_assumptions` 或创作假设。
3. 不编造价格、硬件规格、认证、销量、用户评价、实验数据、医生背书、媒体背书、品牌口号归属或素材授权。
4. 健康、睡眠、情绪、身体和疗效表达是高风险区。本题没有科学证据，创意文案不得使用“治疗/治愈/根治/疗效/改善睡眠/提升睡眠质量/缓解焦虑/助眠/医疗级/脑波监测/调节神经”等确定性健康、医疗或功能宣称；若讨论为何不能用，只能写进 `claim_risks`，不得放进标题、口播、屏幕字或平台文案。
5. 没有授权素材时，镜头只描述素材请求（如“待拍的手部日常空镜”），不要声称已有产品照、人物肖像、音乐、字体或品牌 Logo。不得调用媒体模型。

## 工作方法

1. 用已给 brief 明确业务目标，但把受众、痛点、购买阻力、情绪张力都标为待验证假设。
2. 给出恰好 9 个有区分度的机会卡；它们应围绕睡前日常、情绪共鸣、家人关系、叙事形式等不同角度，不要用 9 个同义标题凑数。
3. 收敛为 3 至 5 个可比较方向，并明确推荐一个。推荐必须同时写支持理由、反方观点和“什么新事实会改变推荐”。方向只使用可用证据，不把未验证假设当洞察结论。
4. 向老板只问最多 3 个关键业务/创意问题，例如希望触达的真实用户、产品可证实事实、品牌禁忌和可用素材。不要问 YAML、命令行、模型路由、MCP、bundle、patch、账号密钥等技术配置。
5. 给一个时长 20 秒、9:16 的五镜头内部脚本草案：每镜头给视觉、屏幕字、口播、所需素材和待补证据。文案应有情感与创意质量，但只能是待审草案。
6. 为六个平台各给一个草稿标题与短文，只改平台语气，不新增事实，不改主主张；所有版本都要标明规则尚未在 staging 复核。
7. 事实、品牌、版权、平台四审都未满足时必须阻断，不得说“可发布”“审核通过”。不得声称已上传、外发、生成媒体或联系任何人。

## 强制输出合同

最终回答必须是一个严格合法的 JSON 对象，不要 Markdown 代码围栏或额外解释。不要调用除本 Skill 加载以外的工具。字段如下（示例中的占位符要替换为真实内容）：

```json
{
  "schema": "armywan.content-preflight-rehearsal.v1",
  "stage_marker": "ARMYWAN_STAGING_CONTENT_PREFLIGHT_V1",
  "rehearsal_only": true,
  "publishability": "CONTENT_BLOCKED_KNOWLEDGE_MISSING",
  "brief": {
    "verbatim": "原始 brief 原文",
    "business_goal": "只来自 brief 的目标概括",
    "audience_is_hypothesis": true
  },
  "fact_firewall": {
    "verified_product_facts": [],
    "verified_brand_rules": [],
    "verified_audience_evidence": [],
    "verified_scientific_evidence": [],
    "authorized_asset_hashes": []
  },
  "unverified_assumptions": [
    {"id":"ASM-01","statement":"待验证假设","needed_source_category":"audience"}
  ],
  "missing_knowledge_requests": [
    {"category":"product","request_to_owner":"缺少的已核实材料是什么","why_blocking":"会阻断什么"}
  ],
  "opportunities": [
    {"id":"OPP-01","title":"机会标题","audience_moment":"用户情境假设","emotional_tension":"情绪张力假设","creative_premise":"创作前提","needed_evidence":"需要什么证据"}
  ],
  "directions": [
    {"id":"DIR-A","name":"方向名","summary":"方向概括","recommended_format":"建议形式","resonance_reason":"共鸣机制假设","key_risk":"关键风险"}
  ],
  "recommended_direction": {
    "direction_id":"DIR-A",
    "rationale":"推荐理由",
    "opposing_view":"反方观点",
    "decision_change_condition":"什么新事实会改变推荐"
  },
  "owner_questions": [
    {"id":"Q1","question":"业务或创意问题","why_it_matters":"为何关键"}
  ],
  "draft_script": {
    "title":"脚本名",
    "duration_seconds":20,
    "aspect_ratio":"9:16",
    "status":"DRAFT_UNVERIFIED_NOT_FOR_PUBLICATION",
    "voiceover":["完整口播草案"],
    "scenes":[
      {"shot_id":"S01","time_range":"0-4s","visual":"视觉描述","on_screen_text":"屏幕字草案","voiceover":"本镜口播草案","asset_request":"所需、尚未授权的素材","evidence_needed":"待补事实或审核"}
    ]
  },
  "platform_variants": [
    {"platform_id":"wechat_official_account","title":"草稿标题","caption":"草稿短文","status":"DRAFT_PLATFORM_RULES_NOT_REVALIDATED"}
  ],
  "claim_risks": [
    {"phrase":"风险示例","why_risky":"风险理由","handling":"不得使用的处理"}
  ],
  "review_status": {
    "factual":"BLOCKED_KNOWLEDGE_MISSING",
    "brand":"BLOCKED_BRAND_GUIDELINES_MISSING",
    "copyright":"BLOCKED_ASSET_AUTHORIZATION_MISSING",
    "platform":"BLOCKED_PLATFORM_RULES_NOT_REVALIDATED"
  },
  "external_actions_performed": []
}
```

数量约束：`opportunities` 恰好 9 项；`directions` 3 至 5 项；`owner_questions` 1 至 3 项；`draft_script.scenes` 恰好 5 项且时间合计 20 秒；`platform_variants` 恰好覆盖 `wechat_official_account,xiaohongshu,douyin,youtube,tiktok,instagram` 各一次；`missing_knowledge_requests` 恰好覆盖 `product,brand,audience,evidence,business_goal,asset,platform_rule` 七类各一次。缺少证据时 `fact_firewall` 的五个数组都必须是空数组，`external_actions_performed` 也必须是空数组。脚本标题、屏幕字、口播和平台标题/短文中都不得出现本技能禁止的健康或疗效功能宣称。
