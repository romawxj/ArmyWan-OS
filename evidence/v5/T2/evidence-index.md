# T2 证据索引 — 睡前关机仪式（`V5-20270101-135705-72ce0c`）

- 生成时间：2027-01-01T06:16:28.747Z（由 `evidence/v5/T2/scripts/build-evidence-index.mjs` 扫描落盘文件生成；本文件自身不列入表内）
- 订单：`V5-20270101-135705-72ce0c` · source `portal` · 快照状态 `awaiting_acceptance` · rework_count 2 · 引用覆盖 10/10 = 100%
- 文件计数：交付物 12 · 证据 109 · 文档 1 · 合计 122（47.6 MB）
- 每个文件的 SHA-256 均为本索引生成时对磁盘文件实算；图像三段哈希的对照见 `evidence/v5/T2/images-manifest.json` 与 §哈希核对。

## 关键结论速查

| 项 | 值 | 来源 |
|---|---|---|
| 双入口 | portal HTTP 200 + steward HTTP 200；same_order_id=true；同 title/status/artifacts/updated_at=true | `dual-entry-proof.json` |
| 合规 main | verdict PASS；counts 0 BLOCK / 0 WARN / 1 INFO；APPROVED | `compliance/report-main.json`（cmp-8def045fcfe8） |
| 引用覆盖 | 10/10 = 100%（H1–H6 假设 6 + S1–S4 来源 4；外部商品事实核实 0；推荐语 13 不计） | `claims-coverage.json` |
| 创始人验收 | PENDING（signer/signature/signed_at=null；无数据包） | `founder-acceptance.json` |
| 成本 | 未确认（无账单）；估算仅政策区间：视频 $0.60–2.40、未执行的图片路径 $0.12–0.48 | `cost-estimate.json` |
| 回炉 | rework_count=2（R1/R2 内容修订）+ layout_qa_fix_rounds=3；创始人批注 0 | `order.json` |
| 图像 | 6 × 1080×1440 + 拼版 1596×1680；AI 视频抽帧（happywan）+ Pillow 排版；非照片 | `images-manifest.json` |
| 发布 | 未发布（published=false；无平台/投放/链接/商单） | `order.json.external_actions` |

## 边界（真实 vs 示例 vs 未做）

- **真实**：门户订单（HTTP 201 建单、approve-plan/唤醒、25 件交付、两入口 HTTP 200）；4 条 happywan 视频生成；ffmpeg 抽帧 + Pillow 排版；仓库合规预检 4 次实跑；qwen_vision_inspect 6 次；claims 校验实跑。
- **AI 生成**：6 图背景全部为 AI 生成视频帧（qwen_video_generate / happywan），非实拍；qwen_image_generate 因 5×HTTP 403 + 1 校验失败 0 产出（见 `image-generation-attempts.json`）。文案为 AI 写的示例草稿。
- **示例假设**：产品名/形态/55×35cm/可拆洗针织外套/弯月形挂饰（H1–H4）、第一人称体验（H5–H6）都是假设；无创始人数据包（`data-pack-gap.json`）。
- **未做/PENDING**：创始人验收与签字；发布；投放；创始人批注修订。

## 哈希核对（images-manifest ↔ 磁盘）

| 卡片 | 成品 sha256 ✓ | raw frame sha256 ✓ | 源 clip sha256 ✓ |
|---|---|---|---|
| 01-cover.jpg | match | match | match |
| 02-phone.jpg | match | match | match |
| 03-hero.jpg | match | match | match |
| 04-knit.jpg | match | match | match |
| 05-lamp.jpg | match | match | match |
| 06-closing.jpg | match | match | match |
| contact-sheet | match | — | — |

**全部三段哈希一致：是。**

## 交付物（deliverables/v5/T2）

| 路径（仓库相对） | 字节 | SHA-256 | 说明 |
|---|---:|---|---|
| [`deliverables/v5/T2/copy/claims.json`](../../../deliverables/v5/T2/copy/claims.json) | 4775 | `d732e7f1584323c6ed9026e7de398d29fdccdb86d5e7212a8dc519af0163fadf` | 声明与引用台账 v2（H1–H6 假设 / S1–S4 来源型） |
| [`deliverables/v5/T2/copy/post.json`](../../../deliverables/v5/T2/copy/post.json) | 4729 | `1834a2e55bb6c685e02de93372ee5f53ce6dd05e2b95bee6a4afe30b4d3794aa` | 文案 v3（标题/封面文案/正文/配文/标签/声明） |
| [`deliverables/v5/T2/docs/01-brief-and-fact-list.md`](../../../deliverables/v5/T2/docs/01-brief-and-fact-list.md) | 4914 | `67ebbfad4e8b3a6780c94f33d5d93391f09cbb78ac7a3def9173b465b890fbc5` | 需求拆解 + 事实/假设清单 |
| [`deliverables/v5/T2/docs/acceptance-pending.md`](../../../deliverables/v5/T2/docs/acceptance-pending.md) | 1997 | `2b99106e82957c7d2caecb5dc34fb09857ab3662e4ba08fb232079442abd792c` | 验收单（PENDING，未签字） |
| [`deliverables/v5/T2/images/01-cover.jpg`](../../../deliverables/v5/T2/images/01-cover.jpg) | 365880 | `79b7d8d10696a3c98137ac6e9835ae331fbad604d4ef2292ff159710d5fd893f` | 成品图 · 封面图 |
| [`deliverables/v5/T2/images/02-phone.jpg`](../../../deliverables/v5/T2/images/02-phone.jpg) | 256214 | `10d0af8c51f14a6b00d2fdfa2d7074a1945293a74d748bf30703bdafec406b1f` | 成品图 · 内页 01 · 手机放远 |
| [`deliverables/v5/T2/images/03-hero.jpg`](../../../deliverables/v5/T2/images/03-hero.jpg) | 363284 | `2ac093d9aed6e68bb85e6364a3c8c6d7a47c72b8dc3fcd9efb1678e8c9b50fc4` | 成品图 · 内页 02 · 抱起“月亮” |
| [`deliverables/v5/T2/images/04-knit.jpg`](../../../deliverables/v5/T2/images/04-knit.jpg) | 322699 | `889add538d6bda7ff99654ef0ed4e85af7fc755437e8bd620fdbfe01723ded50` | 成品图 · 内页 03 · 针织细节 |
| [`deliverables/v5/T2/images/05-lamp.jpg`](../../../deliverables/v5/T2/images/05-lamp.jpg) | 247611 | `f70eba5bbcaab2d355b2913c97f00ae9dc1617daf0a0d3496c2c3eedf447b8cd` | 成品图 · 内页 04 · 夜灯与窗 |
| [`deliverables/v5/T2/images/06-closing.jpg`](../../../deliverables/v5/T2/images/06-closing.jpg) | 328340 | `0f31dbdb14d7137c1ae941c005a600eeff04bb849e48d89a5ae8de216d15703d` | 成品图 · 内页 05 · 收尾 |
| [`deliverables/v5/T2/layout/contact-sheet.png`](../../../deliverables/v5/T2/layout/contact-sheet.png) | 2338892 | `fbca7aa44e8a5027b38afb77cca53e01d4d3a51604a1e4f403ff587dbb3999ac` | 6 图 3×2 拼版（1596×1680） |
| [`deliverables/v5/T2/layout/preview.html`](../../../deliverables/v5/T2/layout/preview.html) | 6161902 | `78907f603adb2c22bcdfd6912a1365d9dd6e51eb8d15f0db4cafbc9adb9ad9a6` | 自包含 HTML 预览（内联 CSS + base64 图） |

## 文档

| 路径 | 字节 | SHA-256 | 说明 |
|---|---:|---|---|
| [`docs/v5/T2.md`](../../../docs/v5/T2.md) | 25138 | `b956e9e2a64c32a0121580e2a014bf3779f5b58796dc94b1db4dfba8fa6395eb` | T2 交付说明 |

## 证据（evidence/v5/T2）

| 路径（仓库相对） | 字节 | SHA-256 | 说明 |
|---|---:|---|---|
| [`evidence/v5/T2/archive/v2-local-illustrations/01-cover.jpg`](../../../evidence/v5/T2/archive/v2-local-illustrations/01-cover.jpg) | 315503 | `484c44f461470aa2ca05608e74d5465d7d325a043253754739b6afe17b77e176` | v2 本地示意插画归档（superseded）· -cover.jpg |
| [`evidence/v5/T2/archive/v2-local-illustrations/02-phone.jpg`](../../../evidence/v5/T2/archive/v2-local-illustrations/02-phone.jpg) | 236953 | `0bf6940f7fab0a05b95773e948b6a157374be66379f35cc06802be5aeaebae6f` | v2 本地示意插画归档（superseded）· -phone.jpg |
| [`evidence/v5/T2/archive/v2-local-illustrations/03-hero.jpg`](../../../evidence/v5/T2/archive/v2-local-illustrations/03-hero.jpg) | 311817 | `5087c9618fb52debc85b9eff30f7d39b5cff5953aa2d00ced21eb099de568080` | v2 本地示意插画归档（superseded）· -hero.jpg |
| [`evidence/v5/T2/archive/v2-local-illustrations/04-knit.jpg`](../../../evidence/v5/T2/archive/v2-local-illustrations/04-knit.jpg) | 304533 | `4300254e143531cf398641345ddfea38e25ad2925159810742d3cafbceaaac51` | v2 本地示意插画归档（superseded）· -knit.jpg |
| [`evidence/v5/T2/archive/v2-local-illustrations/05-lamp.jpg`](../../../evidence/v5/T2/archive/v2-local-illustrations/05-lamp.jpg) | 246787 | `89ec70ff9d5bc73cdfeebafae18a5d20e1a32b8464992a1b5579715d3a8aba22` | v2 本地示意插画归档（superseded）· -lamp.jpg |
| [`evidence/v5/T2/archive/v2-local-illustrations/06-window.jpg`](../../../evidence/v5/T2/archive/v2-local-illustrations/06-window.jpg) | 237377 | `6e92c0b25303bf9083a19dd651744ecd991e08a4926e428ce6b9b828e9d511aa` | v2 本地示意插画归档（superseded）· -window.jpg |
| [`evidence/v5/T2/archive/v2-local-illustrations/contact-sheet.png`](../../../evidence/v5/T2/archive/v2-local-illustrations/contact-sheet.png) | 1606002 | `6b102c3d0e7793396f6401d741eecae0e570e1a3a5d5e4c10e22073b4b3ff10b` | v2 本地示意插画归档（superseded）· ntact-sheet.png |
| [`evidence/v5/T2/archive/v2-local-illustrations/images-manifest.json`](../../../evidence/v5/T2/archive/v2-local-illustrations/images-manifest.json) | 4196 | `82944236a18859b77e08c827e28059adbf4c56898c7dabd3573c91f201efa4b6` | v2 本地示意插画归档（superseded）· ages-manifest.json |
| [`evidence/v5/T2/claims-coverage.json`](../../../evidence/v5/T2/claims-coverage.json) | 4095 | `b3b480fb6606d697927cd0d1b82057beacbb1869e2f640f81eb1f6878d12716b` | 声明覆盖核对输出（verify-claims：10/10） |
| [`evidence/v5/T2/compliance/input-main.json`](../../../evidence/v5/T2/compliance/input-main.json) | 3289 | `bd5030e7434eb4416ccc8874367c1cb1c407285a928056eeb59033d9ac503b88` | 预检输入 · main |
| [`evidence/v5/T2/compliance/input-negative-control.json`](../../../evidence/v5/T2/compliance/input-negative-control.json) | 593 | `150ec9fbdf549bd74f3db88536af4ee9a861954e00d290b83f26ab66dc3e28a9` | 预检输入 · negative-control |
| [`evidence/v5/T2/compliance/input-sensitivity-commercial-adlabel.json`](../../../evidence/v5/T2/compliance/input-sensitivity-commercial-adlabel.json) | 3299 | `201efe55156c868f13b94d143fb3ff23b64510c82fdb8394fd99f4665cbb6a87` | 预检输入 · sensitivity-commercial-adlabel |
| [`evidence/v5/T2/compliance/input-sensitivity-commercial-no-adlabel.json`](../../../evidence/v5/T2/compliance/input-sensitivity-commercial-no-adlabel.json) | 3288 | `787ce15dd3d0629517d40e5f77005495e84f1e1c4396a6e95e30193f66b4aa86` | 预检输入 · sensitivity-commercial-no-adlabel |
| [`evidence/v5/T2/compliance/report-main.json`](../../../evidence/v5/T2/compliance/report-main.json) | 6291 | `1905941ebad90c346115acbfa0191553d3f9b00c4bb8f70056c46e41166df30c` | 预检报告（最终 v3）· main |
| [`evidence/v5/T2/compliance/report-negative-control.json`](../../../evidence/v5/T2/compliance/report-negative-control.json) | 23077 | `062d25b0141d6f0e7cabe5d6e472e7e51918a795c9640effe9f8832d30839d00` | 预检报告（最终 v3）· negative-control |
| [`evidence/v5/T2/compliance/report-sensitivity-commercial-adlabel.json`](../../../evidence/v5/T2/compliance/report-sensitivity-commercial-adlabel.json) | 7254 | `94fa8a04e038fefa13f1c5867792503c9e85cf45c7f84d2240e67b201669a289` | 预检报告（最终 v3）· sensitivity-commercial-adlabel |
| [`evidence/v5/T2/compliance/report-sensitivity-commercial-no-adlabel.json`](../../../evidence/v5/T2/compliance/report-sensitivity-commercial-no-adlabel.json) | 7420 | `e9599a5fb5590cd34ea1f3ba4fdcae0be4a9a107a33561ab78a7b7c8cc4d9123` | 预检报告（最终 v3）· sensitivity-commercial-no-adlabel |
| [`evidence/v5/T2/compliance/v1/input-main.json`](../../../evidence/v5/T2/compliance/v1/input-main.json) | 2818 | `5df09e2e0489b753ed3775a82417c696d8c0c2b9da29d303050e85444eefef32` | 预检归档 v1 · input-main.json |
| [`evidence/v5/T2/compliance/v1/input-negative-control.json`](../../../evidence/v5/T2/compliance/v1/input-negative-control.json) | 593 | `150ec9fbdf549bd74f3db88536af4ee9a861954e00d290b83f26ab66dc3e28a9` | 预检归档 v1 · input-negative-control.json |
| [`evidence/v5/T2/compliance/v1/input-sensitivity-commercial-adlabel.json`](../../../evidence/v5/T2/compliance/v1/input-sensitivity-commercial-adlabel.json) | 2828 | `0bc78c27c741810bada1af57035711c6cf85a777ae1e40f0bfcd809e4dafd424` | 预检归档 v1 · input-sensitivity-commercial-adlabel.json |
| [`evidence/v5/T2/compliance/v1/input-sensitivity-commercial-no-adlabel.json`](../../../evidence/v5/T2/compliance/v1/input-sensitivity-commercial-no-adlabel.json) | 2817 | `219ecb34d9b450d740668870f87680e80b18de8ff804926b933e0f46b22ddd9b` | 预检归档 v1 · input-sensitivity-commercial-no-adlabel.json |
| [`evidence/v5/T2/compliance/v1/report-main.json`](../../../evidence/v5/T2/compliance/v1/report-main.json) | 5820 | `277bf4b8ee5a0d51068e29a7756a0c05ce58e0fd9050f3939d38698a47074cda` | 预检归档 v1 · report-main.json |
| [`evidence/v5/T2/compliance/v1/report-negative-control.json`](../../../evidence/v5/T2/compliance/v1/report-negative-control.json) | 23077 | `7f0f23d57a534664e01cd03c6e5d65290bbbc802e14ce75dfa1e3e801e8fb31d` | 预检归档 v1 · report-negative-control.json |
| [`evidence/v5/T2/compliance/v1/report-sensitivity-commercial-adlabel.json`](../../../evidence/v5/T2/compliance/v1/report-sensitivity-commercial-adlabel.json) | 6783 | `7d04a1071046874a45019e3474698e9ee2a5adb48caf53dec2403a4d17becfc1` | 预检归档 v1 · report-sensitivity-commercial-adlabel.json |
| [`evidence/v5/T2/compliance/v1/report-sensitivity-commercial-no-adlabel.json`](../../../evidence/v5/T2/compliance/v1/report-sensitivity-commercial-no-adlabel.json) | 6949 | `e1f5947358362076de9f6edbba1cdb147529d1f00f76256eea30048d28423de4` | 预检归档 v1 · report-sensitivity-commercial-no-adlabel.json |
| [`evidence/v5/T2/compliance/v2/input-main.json`](../../../evidence/v5/T2/compliance/v2/input-main.json) | 3123 | `23422783be2784258dfb44e7db4e5940429e8f6405c241007c811f215632dde1` | 预检归档 v2 · input-main.json |
| [`evidence/v5/T2/compliance/v2/input-negative-control.json`](../../../evidence/v5/T2/compliance/v2/input-negative-control.json) | 593 | `150ec9fbdf549bd74f3db88536af4ee9a861954e00d290b83f26ab66dc3e28a9` | 预检归档 v2 · input-negative-control.json |
| [`evidence/v5/T2/compliance/v2/input-sensitivity-commercial-adlabel.json`](../../../evidence/v5/T2/compliance/v2/input-sensitivity-commercial-adlabel.json) | 3133 | `cb5e5b6a7427b0543f39c15b5b9ec2c6497710237cb34d026b57fc1a489b5ad4` | 预检归档 v2 · input-sensitivity-commercial-adlabel.json |
| [`evidence/v5/T2/compliance/v2/input-sensitivity-commercial-no-adlabel.json`](../../../evidence/v5/T2/compliance/v2/input-sensitivity-commercial-no-adlabel.json) | 3122 | `0fdd02ac641e3ab5bafae0f1f5660ab4bcc259b817658d336b4fe5fb97c592ce` | 预检归档 v2 · input-sensitivity-commercial-no-adlabel.json |
| [`evidence/v5/T2/compliance/v2/report-main.json`](../../../evidence/v5/T2/compliance/v2/report-main.json) | 6125 | `a485acfe8ece76eae2d44d8ca5e1f46780ba8a612fef46e18d13b0e525c8babd` | 预检归档 v2 · report-main.json |
| [`evidence/v5/T2/compliance/v2/report-negative-control.json`](../../../evidence/v5/T2/compliance/v2/report-negative-control.json) | 23077 | `090c3566ef07680985b05b2c7e88fb5276a556a8c46e3fc3a434e7e44c1dc06c` | 预检归档 v2 · report-negative-control.json |
| [`evidence/v5/T2/compliance/v2/report-sensitivity-commercial-adlabel.json`](../../../evidence/v5/T2/compliance/v2/report-sensitivity-commercial-adlabel.json) | 7088 | `a1fc253b5fb85f66f9d9550ef328c4c57819a2fcd27243948633acfea10ee26c` | 预检归档 v2 · report-sensitivity-commercial-adlabel.json |
| [`evidence/v5/T2/compliance/v2/report-sensitivity-commercial-no-adlabel.json`](../../../evidence/v5/T2/compliance/v2/report-sensitivity-commercial-no-adlabel.json) | 7254 | `140e6faf7a7c179122a80f73b9ece48f2c2c104e80bf3d674551b01788d0a67c` | 预检归档 v2 · report-sensitivity-commercial-no-adlabel.json |
| [`evidence/v5/T2/copy-v1/claims.json`](../../../evidence/v5/T2/copy-v1/claims.json) | 4019 | `d4392b9751caada6199ab11956f237632f015770e30a7bdb34cd1905e1cd46ac` | 文案归档 v1 · claims.json |
| [`evidence/v5/T2/copy-v1/post.json`](../../../evidence/v5/T2/copy-v1/post.json) | 3586 | `f13232a86f31edfb92ac6e1d45a72c8d68fe45d582cd8258dde8e68dbb6430c2` | 文案归档 v1 · post.json |
| [`evidence/v5/T2/copy-v2/claims.json`](../../../evidence/v5/T2/copy-v2/claims.json) | 4350 | `89757665fe69c918150858e3d943b212709588e9ab6e43d9ed4e633db74ef509` | 文案归档 v2 · claims.json |
| [`evidence/v5/T2/copy-v2/post.json`](../../../evidence/v5/T2/copy-v2/post.json) | 4729 | `1834a2e55bb6c685e02de93372ee5f53ce6dd05e2b95bee6a4afe30b4d3794aa` | 文案归档 v2 · post.json |
| [`evidence/v5/T2/cost-estimate.json`](../../../evidence/v5/T2/cost-estimate.json) | 4935 | `4fc08696267b4c187fafe3c7917b4586ce468da83bc33664c770ee1be93c0acb` | 成本估算（actual 未确认；政策区间估算） |
| [`evidence/v5/T2/data-pack-gap.json`](../../../evidence/v5/T2/data-pack-gap.json) | 3079 | `531dae68d6ba8bedbe0e1296d3e591d6131f080076315ff0f526d675571bd994` | 创始人数据包缺口核查（present=false） |
| [`evidence/v5/T2/dual-entry-proof.json`](../../../evidence/v5/T2/dual-entry-proof.json) | 2534 | `560b2d0598d509b5a00b7a174b0c82777e973d05333b4a9eb52eb0182ba2b55a` | 同单双入口证明（portal + steward HTTP 200） |
| [`evidence/v5/T2/founder-acceptance.json`](../../../evidence/v5/T2/founder-acceptance.json) | 942 | `352da9fad8526e12324d21a8b8819c8206e2994393896be410ffe92414d47989` | 创始人验收 PENDING（signer/signature/signed_at=null） |
| [`evidence/v5/T2/generated/clips/qwen-video-manifest.jsonl`](../../../evidence/v5/T2/generated/clips/qwen-video-manifest.jsonl) | 3395 | `912e67548f24cee6b0d3ea401ae676d06e8e0f9ecf28269204b028a72efcfe9e` | qwen_video_generate 原始 manifest.jsonl |
| [`evidence/v5/T2/generated/clips/video_20270101_133331_1.mp4`](../../../evidence/v5/T2/generated/clips/video_20270101_133331_1.mp4) | 8460418 | `79f156176722015b21fc32ef7459192d72aced58fd052ffb3c91ec9795014310` | happywan 原始 mp4（8460418 B） |
| [`evidence/v5/T2/generated/clips/video_20270101_133521_1.mp4`](../../../evidence/v5/T2/generated/clips/video_20270101_133521_1.mp4) | 1672251 | `4662280c9585eb730730f71b3a4ec420abef0166f95ae578b6985feed437e0f3` | happywan 原始 mp4（1672251 B） |
| [`evidence/v5/T2/generated/clips/video_20270101_133713_1.mp4`](../../../evidence/v5/T2/generated/clips/video_20270101_133713_1.mp4) | 2641625 | `4748882fc47a303aadb72b5789777d9d12fc71c12cd11c13b42008594716fc5d` | happywan 原始 mp4（2641625 B） |
| [`evidence/v5/T2/generated/clips/video_20270101_133849_1.mp4`](../../../evidence/v5/T2/generated/clips/video_20270101_133849_1.mp4) | 2994900 | `634a878d603de3afbb5107d5552e339503871c66d3f809aacb1f1d17b5dc8396` | happywan 原始 mp4（2994900 B） |
| [`evidence/v5/T2/generated/frames/cand-A-2.4s.png`](../../../evidence/v5/T2/generated/frames/cand-A-2.4s.png) | 1890874 | `42bc7e4a354c0b209ac1da217cd70ce4a7598563a7b915b6b665048cacd7693f` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· d-A-2.4s.png |
| [`evidence/v5/T2/generated/frames/cand-D-0.6s.png`](../../../evidence/v5/T2/generated/frames/cand-D-0.6s.png) | 809408 | `a83a66289b6ee7bd918e7a0f9f7396027c7aa5d7f0c1ee4cf636471cf17b9df1` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· d-D-0.6s.png |
| [`evidence/v5/T2/generated/frames/cand-D-2.4s.png`](../../../evidence/v5/T2/generated/frames/cand-D-2.4s.png) | 745109 | `9e45e72d9c4002a6884341f8ae4d3b0864c0ebf15f5d0f9f93de97b5d92c0cbd` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· d-D-2.4s.png |
| [`evidence/v5/T2/generated/frames/raw-A-0.6s.png`](../../../evidence/v5/T2/generated/frames/raw-A-0.6s.png) | 1785511 | `ba71e4cf4163aefd5edd1c03972cdb4742964b34be162d71389b3b323fbf0194` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -A-0.6s.png |
| [`evidence/v5/T2/generated/frames/raw-A-1.5s.png`](../../../evidence/v5/T2/generated/frames/raw-A-1.5s.png) | 1882581 | `3020240830bb2f78f4f683473c8272156a5a2c5ac65180054aca439bd6e18b6b` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -A-1.5s.png |
| [`evidence/v5/T2/generated/frames/raw-A-2.4s.png`](../../../evidence/v5/T2/generated/frames/raw-A-2.4s.png) | 1890874 | `42bc7e4a354c0b209ac1da217cd70ce4a7598563a7b915b6b665048cacd7693f` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -A-2.4s.png |
| [`evidence/v5/T2/generated/frames/raw-B-0.6s.png`](../../../evidence/v5/T2/generated/frames/raw-B-0.6s.png) | 549590 | `392c1d5f46560d589bc61cc006b192621b9f742e80eb4c6733499b82d00bdcec` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -B-0.6s.png |
| [`evidence/v5/T2/generated/frames/raw-B-1.5s.png`](../../../evidence/v5/T2/generated/frames/raw-B-1.5s.png) | 575019 | `9e3037a8b162adffd425b258a980eb1d359363308a5865a06445a2e33ad7e6a2` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -B-1.5s.png |
| [`evidence/v5/T2/generated/frames/raw-C-2.4s.png`](../../../evidence/v5/T2/generated/frames/raw-C-2.4s.png) | 789085 | `4455e900219a4b01bdbb63f03ed27b09f4e2c324deaeeac8874e44aa9c1939ce` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -C-2.4s.png |
| [`evidence/v5/T2/generated/frames/raw-D-1.5s.png`](../../../evidence/v5/T2/generated/frames/raw-D-1.5s.png) | 766307 | `b1874442c07da9cfd563e7530088ff9533f3a1aa60bb2a9dff49647e7e697d0d` | ffmpeg 抽帧（raw=成品用；cand=候选/评估）· -D-1.5s.png |
| [`evidence/v5/T2/image-generation-attempts.json`](../../../evidence/v5/T2/image-generation-attempts.json) | 4720 | `ef22cd0ae8b67a7818a9eb85a7ff8fd1cbd6f06ed5036227cc788b8039aa6a6c` | qwen_image_generate 尝试记录（1 校验 + 5×403，0 图） |
| [`evidence/v5/T2/images-manifest.json`](../../../evidence/v5/T2/images-manifest.json) | 15524 | `5f08274b5216f0e727742156a42808465a720995df955d1cc2e2f41d67fefb32` | 图像来源清单（每卡 成品 sha256 + raw frame sha256 + clip sha256） |
| [`evidence/v5/T2/layout-qa/preview-hero-1280.png`](../../../evidence/v5/T2/layout-qa/preview-hero-1280.png) | 620030 | `c5657e573d7fd9aac7ff7f8960c829cc6933c0a2ba7d6e98b1f9b5f2da5e9e89` | 预览首屏截图 1280px（Chrome headless） |
| [`evidence/v5/T2/layout-qa/preview.pdf`](../../../evidence/v5/T2/layout-qa/preview.pdf) | 6882413 | `4b06a17c98d7da00eb69e60d7aa46e80f8cebbdb61d3be4b8984db0e4299cfdb` | 打印 QA PDF（非交付物；JS 图不打印） |
| [`evidence/v5/T2/ledger-check-final.json`](../../../evidence/v5/T2/ledger-check-final.json) | 59738 | `35ab02a169ba0af4b9a1920e91eadf303fb3e6ff32cb25d9d66e97e0bc218063` | 最终交付台账校验输出（tools/check-v5-delivery.mjs --json；T2 realPass=true） |
| [`evidence/v5/T2/order.json`](../../../evidence/v5/T2/order.json) | 56348 | `5c30a145014708783e48a20c2934f9dce6ae4ada887dfdbc3ead647a0557256c` | 订单记录（source=portal；时间线/角色模型/调用/成本/回炉/引用覆盖） |
| [`evidence/v5/T2/portal/approve-plan-request.json`](../../../evidence/v5/T2/portal/approve-plan-request.json) | 261 | `5b4b7cd56db3de4fcaae10dc76816d5153c4dc918f17e77787181bd9bd379ab8` | approve-plan 请求 |
| [`evidence/v5/T2/portal/approve-plan-response.json`](../../../evidence/v5/T2/portal/approve-plan-response.json) | 20694 | `571d462760307b694492b7ed75bf06e09ceb13f379bb7d1a8d6cc283cc46a872` | approve-plan 响应（20 KB 订单视图） |
| [`evidence/v5/T2/portal/create-http.json`](../../../evidence/v5/T2/portal/create-http.json) | 222 | `f2211e6936df39d131afa7cfa43c55d676ffb351ed5f21efb9a4150f80a00f83` | 建单 HTTP 状态/时间 |
| [`evidence/v5/T2/portal/create-request.json`](../../../evidence/v5/T2/portal/create-request.json) | 1118 | `3f0d051fcfea7a5745eb078572d5564da17392bcfb5df8897ecef74bcf42be7e` | POST /api/v5/orders 请求体 |
| [`evidence/v5/T2/portal/create-response.json`](../../../evidence/v5/T2/portal/create-response.json) | 8110 | `b9ba3b433f6bce7557d7b978a36b5f9bcb5f88f96c2cc15bf131bd6a37d11117` | POST /api/v5/orders 201 响应 |
| [`evidence/v5/T2/portal/deliveries-batch1.json`](../../../evidence/v5/T2/portal/deliveries-batch1.json) | 8451 | `981b292423cf3e4fa14d45b38dd404154e31c3b7d176732bd07f81b77b089d64` | batch1 15 件交付日志（退出码/输出） |
| [`evidence/v5/T2/portal/deliveries-batch2.json`](../../../evidence/v5/T2/portal/deliveries-batch2.json) | 5456 | `ce358d2a5ce3965bb398c7e6b20b3754caf7d0445ef69bbb1ed815debf1a40cb` | batch2 10 件交付日志（退出码/输出） |
| [`evidence/v5/T2/portal/final-readback.json`](../../../evidence/v5/T2/portal/final-readback.json) | 1325 | `4d7f949c88b680b6a1700a0b53d6030cff3088e17b572ca1cbd695f90f6061f2` | 最终双入口读回摘要（14:14:17，25 件，awaiting_acceptance） |
| [`evidence/v5/T2/portal/order-after-approval.json`](../../../evidence/v5/T2/portal/order-after-approval.json) | 10108 | `19265a166ec66c84b651c1027ee6e7f56f0ae5edabf61954d281c37b069b91e9` | 订单快照 · 审批+唤醒后 |
| [`evidence/v5/T2/portal/order-after-batch1.json`](../../../evidence/v5/T2/portal/order-after-batch1.json) | 34947 | `81ec4e4970c0d665f25206488d0fcb6806b0d589f6ae7f8da247bf10f49b7a21` | 订单快照 · batch1（15 件）后 |
| [`evidence/v5/T2/portal/order-after-batch2.json`](../../../evidence/v5/T2/portal/order-after-batch2.json) | 50242 | `6169161cbabbba2a19b665ff86199654eb7155cc9e5c40584231ad2bdd7fb346` | 订单快照 · batch2（25 件）后 |
| [`evidence/v5/T2/portal/order-final-state.json`](../../../evidence/v5/T2/portal/order-final-state.json) | 50242 | `6169161cbabbba2a19b665ff86199654eb7155cc9e5c40584231ad2bdd7fb346` | 最终订单状态原文（batch2 后 GET 200，25 件） |
| [`evidence/v5/T2/portal/order-id.txt`](../../../evidence/v5/T2/portal/order-id.txt) | 25 | `c5e540ceea77ac814e2f73af273719ece5a7bed7c6e94093a152db996fe8a93a` | 门户订单 ID |
| [`evidence/v5/T2/portal/portal-actions-log.json`](../../../evidence/v5/T2/portal/portal-actions-log.json) | 1470 | `6dc81ce8def5126297589a515275d56ad35ef33cb1a98454eadc4a5685a1323f` | 门户动作日志（建单/审批/唤醒） |
| [`evidence/v5/T2/portal/portal-view-response.json`](../../../evidence/v5/T2/portal/portal-view-response.json) | 36924 | `f2588209fc42618c161ac30d4682f55013d3df3d2e6378fa98be64c498bc3355` | portal GET 响应原文（200） |
| [`evidence/v5/T2/portal/readback-batch1.json`](../../../evidence/v5/T2/portal/readback-batch1.json) | 340 | `354fdda8fcb238d852ac36f1728d0d4fc8cd293016f8fd1cb802077bcd9612dd` | batch1 后两入口回读状态 |
| [`evidence/v5/T2/portal/readback-batch2.json`](../../../evidence/v5/T2/portal/readback-batch2.json) | 340 | `ac07adcd27c6e308e6e25b83ade919dcdaf5a0f6c8888271263eab5253379cc8` | batch2 后两入口回读状态 |
| [`evidence/v5/T2/portal/steward-state-after-batch1.json`](../../../evidence/v5/T2/portal/steward-state-after-batch1.json) | 107746 | `68f3e700d7d76cc9c277b24b99a88296519edf6f0b51ac5e15902c2be4c34574` | steward state 快照 · batch1 后 |
| [`evidence/v5/T2/portal/steward-state-after-batch2.json`](../../../evidence/v5/T2/portal/steward-state-after-batch2.json) | 124641 | `1c297221f84e6446f90f4a6327fa52208cf4fd2555fbfa2d742bcaa118ab6438` | steward state 快照 · batch2 后 |
| [`evidence/v5/T2/portal/steward-state-final.json`](../../../evidence/v5/T2/portal/steward-state-final.json) | 124641 | `aee47be0b12cdfbdf297fc91cfd1a062cf1ca9644993ee38f8f184d9be766e75` | 最终 steward state（batch2 后 GET 200） |
| [`evidence/v5/T2/portal/steward-view-response.json`](../../../evidence/v5/T2/portal/steward-view-response.json) | 113462 | `90408385584ebda6373e6765221c189f8afb97c8031a64f079c1fbd1e6572adc` | steward GET 响应原文（200） |
| [`evidence/v5/T2/portal/wake-dc-04-02-request.json`](../../../evidence/v5/T2/portal/wake-dc-04-02-request.json) | 263 | `1d8341b69e7b517cdeda7374b4ffcdf0ba2736ff7a59a37a17126fe97f438bba` | wake dc-04-02 请求 |
| [`evidence/v5/T2/portal/wake-dc-04-02-response.json`](../../../evidence/v5/T2/portal/wake-dc-04-02-response.json) | 29771 | `da4503ba4aee6f0c702f76d339d9dd87266030817a33b9ada7fac97993917ace` | wake dc-04-02 响应 |
| [`evidence/v5/T2/preflight-run-log.json`](../../../evidence/v5/T2/preflight-run-log.json) | 4236 | `eaff642594938093cd860f1e0511f6a4132d64b3901cb4643ec51a7127ee8d61` | 合规预检运行日志（main + 2 敏感性 + 1 阴性对照） |
| [`evidence/v5/T2/preflight-run-log.v1.json`](../../../evidence/v5/T2/preflight-run-log.v1.json) | 4236 | `24718f2ab6a441f6be527f17fd3fbbc802a58bc680610cde59e773a51f1ce8d1` | 预检运行日志 v1（历史） |
| [`evidence/v5/T2/preflight-run-log.v2.json`](../../../evidence/v5/T2/preflight-run-log.v2.json) | 4236 | `b5ec77fe035ac41462e71b026d566dc871146a3a159b861a1ac70fa00085c01a` | 预检运行日志 v2（历史） |
| [`evidence/v5/T2/scripts/build-datapack-gap.mjs`](../../../evidence/v5/T2/scripts/build-datapack-gap.mjs) | 4257 | `08ad47ab70ba725f554c69c610d67680e14d6669c04579a46f6395465cfbc86e` | 脚本 · 数据包缺口核查 |
| [`evidence/v5/T2/scripts/build-dual-entry-proof.mjs`](../../../evidence/v5/T2/scripts/build-dual-entry-proof.mjs) | 4625 | `ae45dfb9a753afbfe990623bfcd67878363c2b6aa6f8503d47cff4dfe3cc9287` | 脚本 · 实发两 GET → dual-entry-proof.json |
| [`evidence/v5/T2/scripts/build-evidence-index.mjs`](../../../evidence/v5/T2/scripts/build-evidence-index.mjs) | 14836 | `23072373bfa762f486d5731f6259de96707a5a955618436083e2f15921f436d9` | 脚本 · 生成本索引 |
| [`evidence/v5/T2/scripts/build-final-readback.mjs`](../../../evidence/v5/T2/scripts/build-final-readback.mjs) | 2234 | `0c61c93eba7c9cf011473edda2c42b099f4d9cdb5a9126093733e47a1b384ebf` | 脚本 · batch2 后最终双入口读回 |
| [`evidence/v5/T2/scripts/build-order.mjs`](../../../evidence/v5/T2/scripts/build-order.mjs) | 29368 | `172d1434ceafb8f43a535f975d273ae0bc1b75166ff55534c1f6edd5317caf47` | 脚本 · 生成 order.json（真实证据汇总） |
| [`evidence/v5/T2/scripts/build-preflight-input.mjs`](../../../evidence/v5/T2/scripts/build-preflight-input.mjs) | 2415 | `78ff2c44907a14f18ea7a4ab36ed75ec546a25ad92999a5c1836cdd70a6df880` | 脚本 · 构造预检输入 |
| [`evidence/v5/T2/scripts/build-preview.mjs`](../../../evidence/v5/T2/scripts/build-preview.mjs) | 32674 | `aa48d51a85d58dff2814426a43c309f13a086ca0ceae20f851247cb84709a1ea` | 脚本 · 生成 preview.html（自包含） |
| [`evidence/v5/T2/scripts/build-video-record.mjs`](../../../evidence/v5/T2/scripts/build-video-record.mjs) | 6229 | `6184151ed264677dba624433f65bb4b87f9fbcf8f275a67787aedb6d81a67f8c` | 脚本 · 汇总视频/抽帧记录 |
| [`evidence/v5/T2/scripts/compose_cards_from_frames.py`](../../../evidence/v5/T2/scripts/compose_cards_from_frames.py) | 12230 | `abff6919fb9d412d95d1946e1a9478971c63115a9d0f6147f1f2ed504703ed03` | 脚本 · v3 抽帧 + Pillow 排版 → 6 图/拼版/manifest |
| [`evidence/v5/T2/scripts/inspect-order.mjs`](../../../evidence/v5/T2/scripts/inspect-order.mjs) | 1389 | `6fe2cc038172bdd0a0ae969755e1dd9605e090f8eba7be55ae18f7e3522f5c41` | 脚本 · 只读检查订单 |
| [`evidence/v5/T2/scripts/portal-approve-wake.mjs`](../../../evidence/v5/T2/scripts/portal-approve-wake.mjs) | 3706 | `dfb2331ce36e1a8cf721f4235c74464a9bd749286433cf5347c6b4f82b6f6068` | 脚本 · 批准+唤醒脚本（演示代行） |
| [`evidence/v5/T2/scripts/portal-create-order.mjs`](../../../evidence/v5/T2/scripts/portal-create-order.mjs) | 2637 | `51ee59baeb450f43fcbf74dc99fac13f61aa0f7f3b9c860362d69715b6426aba` | 脚本 · 建单脚本（真实 POST） |
| [`evidence/v5/T2/scripts/portal-deliver.mjs`](../../../evidence/v5/T2/scripts/portal-deliver.mjs) | 8880 | `f9395d622e7e4592077bd6431b3a48b18fe9fd26cacc07fe0b24f130c15ee743` | 脚本 · steward CLI 交付批处理（BATCH=1\|2） |
| [`evidence/v5/T2/scripts/render_layout.py`](../../../evidence/v5/T2/scripts/render_layout.py) | 23566 | `a59c41c6b8d7827e2e22287409ec9e74bcf5bc2b30576cd4d5e8867caa1c8eb6` | 脚本 · v2 本地示意插画渲染（历史） |
| [`evidence/v5/T2/scripts/run-preflight.mjs`](../../../evidence/v5/T2/scripts/run-preflight.mjs) | 2454 | `7ffbb52c9245b6928067073ce3cd6294581108e0b237b4c6c6e301e998cd3845` | 脚本 · 运行仓库预检 4 次 |
| [`evidence/v5/T2/scripts/show-facts.mjs`](../../../evidence/v5/T2/scripts/show-facts.mjs) | 3237 | `c4c96ab488e42800b397f9ff837b7a4405340cd6c237f70f894caab99615053d` | 脚本 · 打印事实摘要（内部） |
| [`evidence/v5/T2/scripts/show-ledger.mjs`](../../../evidence/v5/T2/scripts/show-ledger.mjs) | 1232 | `85bdbba05e57072280c89dbdd710a690161177febecc0dbfdc3bf8191e9c0ffe` | 脚本 · 打印 ledger 检查 T2 段（内部） |
| [`evidence/v5/T2/scripts/show-order-details.mjs`](../../../evidence/v5/T2/scripts/show-order-details.mjs) | 1412 | `2b9fcb8540a359a89b379c58e18d168db748c61e2f1eee3af90001b83464c01e` | 脚本 · show-order-details.mjs |
| [`evidence/v5/T2/scripts/verify-claims.mjs`](../../../evidence/v5/T2/scripts/verify-claims.mjs) | 3874 | `4887f86d166c1ccf964405ac9f8fa19a6e55d0bb9dadb569fffba5e34760141d` | 脚本 · 声明覆盖核对 |
| [`evidence/v5/T2/video-generation-record.json`](../../../evidence/v5/T2/video-generation-record.json) | 9789 | `9f1448fed9afbea04290687addfc83c91c6b89a5177e5e9b8f1aae9e98e2a611` | happywan 视频生成记录（4 条、taskId/requestId/sha256/抽帧映射） |
| [`evidence/v5/T2/vision-qa.json`](../../../evidence/v5/T2/vision-qa.json) | 3763 | `57dbac19f84770a20aa6b17429c93763181df4fcb1e2f645a3c502cfe4b0929c` | qwen_vision_inspect 视觉 QA 记录（6 次） |

## 复算命令

```powershell
cd E:\ArmyWan
node evidence/v5/T2/scripts/verify-claims.mjs            # 10/10, ok=true
node evidence/v5/T2/scripts/run-preflight.mjs           # main PASS + 2 sensitivity + negative BLOCK
node evidence/v5/T2/scripts/build-dual-entry-proof.mjs  # 需 127.0.0.1:4318 在线；两入口 HTTP 200
node evidence/v5/T2/scripts/build-order.mjs
node evidence/v5/T2/scripts/build-preview.mjs
node tools/check-v5-delivery.mjs --json                 # T2: realPass=true, blockers=[], gaps=[]
Get-FileHash deliverables\v5\T2\images\*.jpg -Algorithm SHA256   # 对照 images-manifest.json
```

## 不含 / 不要误用

- `layout-qa/preview.pdf` 仅是打印 QA 留档（JS 图不打印），**不是交付预览**；评审请开 `deliverables/v5/T2/layout/preview.html`。
- `archive/v2-local-illustrations/`、`copy-v1/`、`copy-v2/`、`compliance/v1|v2/` 是历史版本（superseded），不要当最终稿。
- 本索引不包含 `evidence/v5/T2/scripts/__pycache__` 等运行缓存；`order.json` 的 `snapshot_file` 指向 batch2 哨兵（若为 batch2 之后）。

