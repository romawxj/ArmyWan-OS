---
name: social-account-profile
description: 建或更新社媒账号画像：把定位、受众、语气、内容支柱、平台习惯写成可回查的结构化依据，区分观察、提供与推断，并用 content-ops profile-check 校验。用于新账号冷启动、定位模糊、账号复盘或内容选题前。
metadata:
  owner: ArmyWan
  version: "1.0.0"
  added_at: "2026-12-27"
  inspiration: "账号画像是内容运营方法；结构与工具为军团独立实现"
---

# 社媒账号画像

先有可回查的画像，再谈选题与风格。画像不是刻板印象或平台玄学，是**带证据、可被推翻的工作假设**。

## 何时用

- 新账号/新内容线冷启动，不知道对谁说什么；
- 账号定位、语气或内容支柱混在一起，需要先写清；
- 准备平台原生改写、选题评估或发布复盘之前；
- 新证据足以修订画像时，升版本而不是悄悄改口径。

不用于采集私人资料、规避平台风控、批量操控账号或购买数据。

## 五类结论，分开写

| area | 写什么 | 常见错误 |
|---|---|---|
| `positioning` | 对谁提供什么独特价值、不做什么 | 把口号当定位；同时讨好所有人 |
| `audience` | 具体场景、任务、阻碍、待验证需求 | 用“18–35岁女性”代替真实需求；把一条评论当全体 |
| `voice` | 语气、用词边界、信任如何建立 | 把竞品文风直接当自己的 |
| `content_pillar` | 能长期验证的主题群及各自目标 | 按形式堆栏目，没有业务作用 |
| `platform_convention` | 该账号已验证的格式、节奏、互动习惯 | 把个人印象当平台官方规则；忽略时效 |

未知、矛盾、样本不足的内容写到 `unknowns`，不要为了填满表格编造。

## 步骤

1. **写清业务目标与服务对象**：`objective` 一句话；确认品牌代码和平台枚举（`xiaohongshu`、`douyin`、`kuaishou`、`bilibili`、`zhihu`、`weixin_channels`、`wechat_official`）。
2. **只取合法来源**：公开主页/公开笔记的人工观察（记观察日期、样本数、选取方式）、创始人或品牌负责人明确提供的信息、经授权的自有后台汇总。不要保存 Cookie、密码、访客个人信息或未授权私信摘录。不得绕过登录/风控或自动抓取。
3. **逐条登记依据 `evidence`**：`kind` 是 `first_party_data` / `platform_observation` / `owner_input` / `third_party_research`；`level` 是 `observed` / `provided` / `inference`。`sourceRef` 写可回查的相对路径、公开链接或访谈记录编号，写清日期与样本限制。
4. **结论引用依据 `findings`**：每条只写一个可核对的 conclusion，附 `evidenceIds` 与 `confidence`（high/medium/low）。只有推断支撑时降置信度；一条高赞评论不能升级为受众事实。
5. **运行确定性检查**（仓库根目录，可用工作副本的相应相对路径）：

   ```powershell
   node org/tools/content-ops/cli.mjs profile-check --input <画像.json> --format markdown
   ```

   可用 [`account-profile.example.json`](../../tools/content-ops/templates/account-profile.example.json) 起稿，复制到本单任务目录再改，不要改公共模板为真实画像。退出码 `0` 结构有效（有警告仍须看），`1` 有阻断，`2` 输入/运行错误。
6. **写成可评审交付**：画像 JSON、检查报告、需要谁提供什么证据的 `unknowns` 清单。`active` 只表示可当当前口径使用，有强警告（例如只有推断却标 high）先降级或补证；`draft`/`uncertain` 可明说。
7. **修订留痕**：只在业务复盘批准后改；`version` 单调增加，`updatedAt` 记录带时区时间，旧版本仍从 Git 历史可回查。不要抹掉与结论相反的证据；写清为什么改、影响哪些选题。

## 尺度与边界

- 工具只校验结构、引用与标注，不判断画像是否真实；检查通过不等于用户研究通过。
- 画像用于选题、起草与解释。发现与预测不符时更新画像，不拿“人设”压过真实反馈。
- 画像只提供方向；产品事实仍以品牌/产品锚点卡为准，不能把推测当卖点。
- 新增行业断言或平台规则要核对当期官方来源；不编造平台算法、年龄画像、转化率或市场规模。
- 不得把画像、依据或报告写成军团签署台账/验收结论。涉及外发、付费调研或个人信息仍按既有授权与合规边界办理。
