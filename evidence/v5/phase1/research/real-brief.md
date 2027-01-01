# V5 Phase 1 — 真实公开内容研究简报（Agent-Reach 实时抓取）

生成时间（UTC）：2027-01-01T05:37:56.756Z

**问题**：睡眠支撑类枕头（含智能可调枕）的公开内容框架与用户痛点线索是什么？用于 v5 内容/产品选题的假设生成，而非临床或市场结论。

## 方法与边界

- 工具：Agent-Reach 1.6.3（uv 安装，本地 CLI C:/Users/<user>/.local/bin/agent-reach.exe）；实时调用 bilibili / youtube / web 三个渠道，共 5 条业务命令，全部 ok。
- **没有调用大模型生成结论**：脚本先原样保存 CLI stdout，再按规范 JSON 计算 SHA-256；每个引用片段都在来源文本去掉多余空白后逐字匹配成功，匹配失败会使脚本报错退出。
- 内容哈希算法：`sha256(JSON.stringify(canonical_item))`，`canonical_item` 存在 [real-brief.json](real-brief.json) 的每条 finding 内；`raw_sha256` 是本次 CLI stdout 原始字节（UTF-8，去 BOM 前）的 SHA-256。抓取时间取对应命令开始时刻（UTC）。
- 这些来源是创作者自述/联盟导购/单篇用户评测；**只能说明公开内容如何表述与存在哪些痛点线索，不能证明任何产品功效**。

## 有来源的观察（findings）

### F1 — bilibili｜creator_claim

- **结论**：B站头部枕头测评视频（测评社，抓取时播放 117383）自述以“肌电仪实测 + 百人试睡 30 天”覆盖 58 款、30–3000 元枕头，并从贴合度、支撑力、透气性、舒适度四维筛出 4 款。
- **来源**：[【年度枕头推荐】58款枕头世纪大PK！30-3000全价位覆盖，实验室实测+真人试睡30天，谁才是睡眠王者？枕头怎么选？失眠必看！枕头测评/记忆棉枕乳胶枕眠同学](https://www.bilibili.com/video/BV11WUJzME7a)
- **作者**：测评社；**发布日期**：n/a（源未提供）
- **抓取时间（UTC）**：2027-01-01T05:37:31.249Z
- **URL**：https://www.bilibili.com/video/BV11WUJzME7a
- **内容哈希（SHA-256, canonical_item）**：`aa209c058fa433a873ea5b68ef4cdd7dea86129e99a1411dc8c7372a1fa5fae5`
- **原始响应哈希（SHA-256, raw stdout）**：`bb516a03ea12297de185ac6a2968b1eee35d9b2c1749f8bd167b29bfd52c420e`（[evidence/v5/phase1/research/raw/bilibili-read.stdout.txt](evidence/v5/phase1/research/raw/bilibili-read.stdout.txt)）
- **原文片段（逐字匹配）**：“集齐58款热门枕头，价格从30元到3000元全覆盖，记忆棉、乳胶、羽绒、棉花全材质一网打尽 …… 肌电仪实测+百人试睡，从贴合度、支撑力、透气性、舒适度四个维度综合测评，最终筛选出4款最佳枕头。”
- **限定/反面证据**：创作者在标题与简介中的自述；未独立验证样本来源、仪器与试睡设计。它是内容供给/营销话术证据，不是产品功效证据。

### F2 — bilibili｜search_snapshot

- **结论**：B站检索“枕头 测评 推荐”（limit 10）时，9/10 条结果标题直接围绕枕头；按播放量最高的为“【从夯到拉】锐评2026热门枕头！100-500全价位覆盖，真人试睡30天，看看谁谁更值得买？枕头｜枕头推荐｜枕头测评｜乳胶枕｜记忆棉枕｜亚朵｜眠同学深度测评”（4,125,246 次播放），标题主打全价位覆盖、真人试睡 30 天与“从夯到拉”锐评。
- **来源**：[【从夯到拉】锐评2026热门枕头！100-500全价位覆盖，真人试睡30天，看看谁谁更值得买？枕头｜枕头推荐｜枕头测评｜乳胶枕｜记忆棉枕｜亚朵｜眠同学深度测评](https://www.bilibili.com/video/BV1Hm6yB8E2Q)
- **作者**：枕头研究所；**发布日期**：n/a（源未提供）
- **抓取时间（UTC）**：2027-01-01T05:37:34.582Z
- **URL**：https://www.bilibili.com/video/BV1Hm6yB8E2Q
- **内容哈希（SHA-256, canonical_item）**：`e2d69bb34be162bb36b00488ae086e34f874c3d2ba3be935b31b995312472f9d`
- **原始响应哈希（SHA-256, raw stdout）**：`5ad6c088514be4473bd5c176c8dc391bee0dc9f43e1b8515b0d44f50b8f05572`（[evidence/v5/phase1/research/raw/bilibili-search.stdout.txt](evidence/v5/phase1/research/raw/bilibili-search.stdout.txt)）
- **原文片段（逐字匹配）**：“【从夯到拉】锐评2026热门枕头！100-500全价位覆盖，真人试睡30天，看看谁谁更值得买？枕头｜枕头推荐｜枕头测评｜乳胶枕｜记忆棉枕｜亚朵｜眠同学深度测评”
- **限定/反面证据**：搜索排序、标题和播放量是抓取时快照，会随时间变化；标题为创作者自述，不代表独立评价。

### F3 — youtube｜affiliate_content

- **结论**：YouTube“The Best Pillows for Neck Pain 2026 – Our Top 6 Picks!”（Sleep Doctor，发布 2026-07-30，抓取时播放 17,844）给出 6 款枕头，章节含“Best for Side Sleepers”“Best for Neck Support”，并声明由测试团队选品且存在联盟佣金披露。
- **来源**：[The Best Pillows for Neck Pain 2026 – Our Top 6 Picks!](https://www.youtube.com/watch?v=3hzYmkgK5Q4)
- **作者**：Sleep Doctor；**发布日期**：2026-07-30
- **抓取时间（UTC）**：2027-01-01T05:37:38.614Z
- **URL**：https://www.youtube.com/watch?v=3hzYmkgK5Q4
- **内容哈希（SHA-256, canonical_item）**：`5eafc1d72ea03c0db6824459838ee5a2fb5df01ab03f08921fa83e2161d75df9`
- **原始响应哈希（SHA-256, raw stdout）**：`c605b8324fbb7cae0876155ae17a9d1cd3d63edbeacf2ce893348e59528b635d`（[evidence/v5/phase1/research/raw/youtube-read.stdout.txt](evidence/v5/phase1/research/raw/youtube-read.stdout.txt)）
- **原文片段（逐字匹配）**：“At Sleep Doctor, our team of mattress testing experts does the hard work of testing each pillow we can get our hands on. …… we may earn affiliate commissions that support our work”
- **限定/反面证据**：品牌联盟导购视频（简介含返佣链接），属编辑推荐/营销材料；不是独立临床或疗效证据。

### F4 — youtube｜affiliate_content

- **结论**：同一视频在侧睡段落把 Eli & Elm Cotton Side Sleeper 描述为专为严格侧睡且颈肩紧张的人设计，并称可通过乳胶或记忆棉填充调整支撑以匹配体型。
- **来源**：[The Best Pillows for Neck Pain 2026 – Our Top 6 Picks!](https://www.youtube.com/watch?v=3hzYmkgK5Q4)
- **作者**：n/a；**发布日期**：n/a（源未提供）
- **抓取时间（UTC）**：2027-01-01T05:37:45.661Z
- **URL**：https://www.youtube.com/watch?v=3hzYmkgK5Q4
- **内容哈希（SHA-256, canonical_item）**：`cfb28bfbe743fe60660911979092876da45b6725795305ebcb0bf8c243d24a76`
- **原始响应哈希（SHA-256, raw stdout）**：`8640a7ab79a0ff35ffbb8f8b10103a17529619fcc4a4b9a4f3d4f557cd1b1e01`（[evidence/v5/phase1/research/raw/youtube-subtitle.stdout.txt](evidence/v5/phase1/research/raw/youtube-subtitle.stdout.txt)）
- **原文片段（逐字匹配）**：“If you're a strict side sleeper dealing with neck or shoulder tension, the Eli & Elm Cotton Side Sleeper Pillow was clearly designed with you in mind. …… It's also adjustable with fill options like latex or memory foam, so you can tweak the support level to match your body type.”
- **限定/反面证据**：口播/字幕来自含联盟返佣的视频；表达的是视频作者主张，未在独立样本上复测。字幕由 yt-dlp 获取，原句已做空白归一化后逐字匹配。

### F5 — youtube｜affiliate_content

- **结论**：同一视频把“颈部对齐”作为选枕核心标准（“neck alignment is everything”），并把可精调支撑、透气 Tencel 枕套与透气乳胶用于解释气流和湿气控制。
- **来源**：[The Best Pillows for Neck Pain 2026 – Our Top 6 Picks!](https://www.youtube.com/watch?v=3hzYmkgK5Q4)
- **作者**：n/a；**发布日期**：n/a（源未提供）
- **抓取时间（UTC）**：2027-01-01T05:37:45.661Z
- **URL**：https://www.youtube.com/watch?v=3hzYmkgK5Q4
- **内容哈希（SHA-256, canonical_item）**：`cfb28bfbe743fe60660911979092876da45b6725795305ebcb0bf8c243d24a76`
- **原始响应哈希（SHA-256, raw stdout）**：`8640a7ab79a0ff35ffbb8f8b10103a17529619fcc4a4b9a4f3d4f557cd1b1e01`（[evidence/v5/phase1/research/raw/youtube-subtitle.stdout.txt](evidence/v5/phase1/research/raw/youtube-subtitle.stdout.txt)）
- **原文片段（逐字匹配）**：“I always tell people, neck alignment is everything, and this pillow lets you really fine-tune it. …… The breathable Tencel cover combined with naturally airy latex helps with airflow and moisture control.”
- **限定/反面证据**：创作者/导购视频观点；未提供对照试验数据，只能说明头部内容如何表述卖点。

### F6 — web｜third_party_user_review

- **结论**：2022 年新浪众测一篇小白鲸智能枕体验文称：枕头以 100μm 超薄压力传感器判断睡姿并自动调高；侧睡可调 4–14cm、仰睡 2–7cm；内置 5000mAh 电池；充放气声仅 23.1dB。
- **来源**：[睡眠差？也许是枕头的锅！小白鲸智能枕体验_原创_新浪众测](https://zhongce.sina.com.cn/interface/article/view/146054/)
- **作者**：Cool说数码；**发布日期**：2022-09-09T00:00:00.000Z
- **抓取时间（UTC）**：2027-01-01T05:37:54.964Z
- **URL**：https://zhongce.sina.com.cn/interface/article/view/146054/
- **内容哈希（SHA-256, canonical_item）**：`5e6dfa9e41df1c5d447d40d15cc940e5ef17f3981b4c5c2d0af93263d1d960ee`
- **原始响应哈希（SHA-256, raw stdout）**：`584f855bc2bcfdeb946725b47725e2338ce36fbe86d0f21575a0191c20d831c7`（[evidence/v5/phase1/research/raw/web-search.stdout.txt](evidence/v5/phase1/research/raw/web-search.stdout.txt)）
- **原文片段（逐字匹配）**：“晚上睡觉时候不可能一个姿势到天亮，一般晚上都要翻身15-30次，智能枕头能够在我们改变睡姿的时候自动调整高度，让颈椎整晚都处在一个舒服的状态。 …… 内置100μm超薄压力传感器，可以通过感应压力变化来判断睡姿，从而根据预设数值调节枕头高度。 …… 小白鲸智能枕侧睡可调节的高度范围是4-14cm，仰睡可调节的高度范围是2-7cm …… 内置5000mAh的18650可充电电池 …… 充放气声音仅有23.1dB”
- **限定/反面证据**：单篇 2022-09-09 新浪众测体验稿（作者 Cool说数码），非独立实验室、非同行评审；参数与体验为作者/品牌口径，本次未复测，不能当作性能结论。

### F7 — web｜third_party_user_review

- **结论**：知乎一篇自费购买并拆机的用户长帖报告可升降智能枕的局限：侧卧压感方案“对伸缩睡者无效，除非改为压感背心”；有人反馈充气声影响睡眠；长期忘充电可能因阀门泄气或气囊充满带来不适、提醒不显著。
- **来源**：[护颈（椎）升降枕 篇二：侧边压感智能枕能侧卧充气仰卧放气（但对伸缩睡者无效，除非改为压感背心） - 知乎](https://zhuanlan.zhihu.com/p/368407188)
- **作者**：alpha boy；**发布日期**：2021-04-28T00:29:55.000Z
- **抓取时间（UTC）**：2027-01-01T05:37:54.964Z
- **URL**：https://zhuanlan.zhihu.com/p/368407188
- **内容哈希（SHA-256, canonical_item）**：`e3b32b4f32ae6872a45e83b4f49d4005d7471b73a7b48263aa9567bf2400728e`
- **原始响应哈希（SHA-256, raw stdout）**：`584f855bc2bcfdeb946725b47725e2338ce36fbe86d0f21575a0191c20d831c7`（[evidence/v5/phase1/research/raw/web-search.stdout.txt](evidence/v5/phase1/research/raw/web-search.stdout.txt)）
- **原文片段（逐字匹配）**：“对伸缩睡者无效，除非改为压感背心 …… 适高也有个别人反馈充气声音影响睡眠 …… 短期忘充电，会充满气囊让人早起不舒服，提醒充电 …… 长期忘充电的适高智能枕”
- **限定/反面证据**：单一用户 2021-04-28 帖子（含 2025-10-04 追加），自述样本为二手/个人使用，非对照研究；只能作为待验证的用户痛点线索。

## 假设（HYPOTHESIS — 无来源、未验证）

> 以下三条不是有来源的结论，不得在对外材料中当作事实引用；它们只是由上述观察触发、待验证的选题假设。

### H1 — hypothesis — 未验证，不是有来源结论

- **假设**：面向侧睡人群的视频内容，可优先用可视化方式演示“侧睡时颈部不悬空、肩不压”，再解释可调高度/填充与透气性，而不是堆叠材料参数。
- **触发观察**：F3、F4、F5（不是证据本身）
- **理由**：头部英文导购内容用“颈部对齐 + 侧睡专用设计 + 可调填充”来组织说服链。
- **如何验证**：对 3 个脚本做真人小样本盲评/访谈，观察完播、理解度与购买意愿；不能凭这些视频推断用户真实偏好。

### H2 — hypothesis — 未验证，不是有来源结论

- **假设**：自动调高类智能枕的潜在购买阻力可能集中在噪声、忘充电/供电、体动识别可靠性；可测试“断电仍可手动调、可拆洗、夜间静音模式”的差异化定位。
- **触发观察**：F6、F7（不是证据本身）
- **理由**：一篇 2022 年体验稿主打自动调节与 23.1dB 静音，而一篇用户长帖恰好报告噪声、充电与压感局限；两者形成需要验证的对照。
- **如何验证**：拆机/实测噪声与断电行为，访谈 8–12 名侧睡用户，再决定是否写进卖点。

### H3 — hypothesis — 未验证，不是有来源结论

- **假设**：B站高播放枕头内容采用“30 天真人试睡＋多价位榜单＋仪器”的重制作格式；小团队不宜直接复制，可测试轻量、单变量、连续记录的“7 天侧睡实测”系列作为切入。
- **触发观察**：F1、F2（不是证据本身）
- **理由**：检索头部结果反复出现“全价位 + 真人试睡 30 天 + 横评/榜單”，但这是供给侧格式观察，不代表观众一定偏好轻量格式。
- **如何验证**：先发 1 条单变量实测样片，对比同类选题的完播、收藏与评论；再决定是否系列化。

## 局限

- 这是 5 条命令、7 条证据片段的定向快照，不是穷尽检索或系统综述；搜索排序与互动数字随抓取时间变化。
- B站简介、YouTube 联盟视频、新浪众测体验稿和知乎用户长帖均为创作者/用户自述或营销材料；无独立实验室复测、无同行评审、无临床功效证据。
- Bilibili 返回 published_at 为 null（源未提供），因此以 fetched_at_utc 及原始 stdout 哈希锚定；YouTube 日期为 2026-07-30，新浪为 2022-09-09，知乎为 2021-04-28（含 2025-10-04 追加）。
- web 搜索结果正文来自 Agent-Reach/Exa 返回的摘录文本，未另行保存网页完整 HTML；引用只在返回文本内可核对。
- 没有调用图像/视频理解模型，也没有抓取评论；样本选择（BV11WUJzME7a、3hzYmkgK5Q4）是人工指定的头部样例，不代表随机抽样。
- H1–H3 是作者提出的待验证假设，没有来源，不得作为事实引用。
- 未在仓库存放任何账号、cookie 或 API 密钥；Agent-Reach 的本机登录状态仅由 CLI 自身读取。

## 复现

```powershell
# 前置：Agent-Reach 1.6.3 已安装（uv）；先看版本
$ar = "$env:USERPROFILE\.local\bin\agent-reach.exe"
& $ar version
# 一键实时重跑、保存原始 stdout 并重建本简报与 JSON
node tools/v5-research-drill.mjs
```

本次业务命令：

```powershell
& $ar bilibili read BV11WUJzME7a
& $ar bilibili search 枕头 测评 推荐 --limit 10
& $ar youtube read 3hzYmkgK5Q4
& $ar youtube subtitle 3hzYmkgK5Q4 --lang en,en-orig
& $ar web search 智能睡眠抱枕 护颈 侧睡 支撑 测评 --limit 5
```

离线核验既有快照（不联网）：`node --test tests/v5-capabilities.test.mjs`；会重新计算 raw stdout 与 canonical_item 的 SHA-256 并核对抓取时间与 URL 字段。
