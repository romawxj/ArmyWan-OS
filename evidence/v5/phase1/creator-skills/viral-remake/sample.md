# viral-remake — 确定性本地样例（不是 LLM 输出）

- 角色：编剧岗（结构复刻）；调用类型：**deterministic_local_sample**；model_generated: **false**
- 来源技能：`skills/creator-selected/viral-remake/SKILL.md`；fixture 说明：源视频不是实际抓取/观看的视频：只是虚构的 5-beat 口述骨架，用于验证 viral-remake 的拆解和映射流程。没有复刻任何真实视频的画面、配乐或台词。

## 8 维拆解

| 维度 | 源口述骨架 | 映射到演示商品 |
|---|---|---|
| 钩子类型 | 痛点提问（口述演示） | 保留痛点提问 |
| 前 3 秒画面 | 侧睡剪影，镜头指向颈部与枕头之间的悬空处 | 重拍为同主题新画面，标 TODO |
| 5-beat | Hook 0–3s → Problem 3–5s → Solution 5–8s → Proof 8–13s → CTA 13–15s | 保留节拍 |
| 情绪温度 | 先共情烦躁，再冷静解释 | 先共情后冷静 |
| 花字节奏 | 每镜一个关键词高亮；CTA 单独大字 | 每镜 1 关键词 |
| 证明方式 | 可视化手压演示＋侧面贴合观察（不写数字） | 只做可视化演示，不造数据 |
| CTA | 点下方链接 | 点下方链接 |
| 可复用 vs 不可复用 | ✅ 节拍、钩子类型、证明方式；❌ 品牌梗/画面/配乐/原台词/未证实数据 | 全部重写，素材标 TODO |

## 三个复刻角度

- **A 保守同构**：5-beat、钩子类型、证明方式都对齐演示骨架，只换成本商品与待确认卖点。（适用：默认演示角度；用户未确认前不进入真实制作。）
- **B 同构换钩子**：节拍与证明不变，把 Hook 换成对比或悬念，可回派 hook-3s-script 出多版。（适用：同题材已有人用过痛点提问时。）
- **C 同构换证明**：节拍与钩子不变，把 Proof 从手压演示换成侧面贴合/材质细节或用户真实试用。（适用：有真实可用素材或已确认卖点时。）

选用：**A** — demo_default_A_not_user_confirmed（真实制作前需用户确认）。

## storyboard.json（可在补素材后交给 ffmpeg-auto-assemble）

```json
{
  "title": "侧睡护颈枕（演示用） · 爆款结构复刻 15s（演示）",
  "voice": "zh-CN-YunxiNeural",
  "rate": "+12%",
  "bgm": "auto",
  "tag": "演示样例 · 结构复刻（非真实商品）",
  "shots": [
    {
      "image": "TODO/assets/side-sleeper-hook.webp",
      "motion": "punch",
      "transition": "slideup",
      "line": "侧睡到半夜，脖子是不是悬空了？",
      "sub": "侧睡**脖子悬空**？",
      "title": "脖子悬空了？",
      "beat": "Hook",
      "time": "0–3s"
    },
    {
      "image": "TODO/assets/shoulder-pain.webp",
      "motion": "zoom_in",
      "transition": "fade",
      "line": "翻个身，肩膀又被压醒了。",
      "sub": "翻个身，**肩膀被压醒**",
      "title": "肩膀被压醒",
      "beat": "Problem",
      "time": "3–5s"
    },
    {
      "image": "TODO/assets/pillow-side.webp",
      "fit": "cover",
      "motion": "pan_down",
      "transition": "slideleft",
      "line": "这只枕头，先看侧面贴合。",
      "sub": "先看**侧面贴合**",
      "title": "先看侧面",
      "beat": "Solution",
      "time": "5–8s"
    },
    {
      "image": "TODO/assets/hand-press-demo.webp",
      "motion": "zoom_out",
      "transition": "fade",
      "line": "手压一下，看它怎么托住颈部。",
      "sub": "手压演示 **看支撑**",
      "title": "压一下看支撑",
      "beat": "Proof",
      "time": "8–13s"
    },
    {
      "image": "TODO/assets/end-card.png",
      "motion": "zoom_in",
      "min": 3,
      "line": "想试侧睡高度，点下方看看。",
      "sub": "",
      "cta": "点击下方链接 ›",
      "beat": "CTA",
      "time": "13–15s"
    }
  ]
}
```

## 自检

- PASS — `eight_dimensions`
- PASS — `five_beats_present`
- PASS — `hook_and_cta_present`
- PASS — `three_angles`
- PASS — `storyboard_five_shots`
- PASS — `missing_assets_marked_todo`
- PASS — `cta_min_ge_3s`
- PASS — `json_serializable`

**未渲染、未生成图片**；所有 image 均为 `TODO/` 占位。所有数字/效果均未写；源为虚构口述，不是真实视频。
