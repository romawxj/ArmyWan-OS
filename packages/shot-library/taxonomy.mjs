/**
 * ArmyWan-OS v3 / RQ-305 — shot taxonomy: content-type → candidate cards,
 * the Ink Press template anchors, and the six-beat storyboard skeleton.
 *
 * Every `card` below is a real card from the upstream video-shotcraft library
 * (see card-manifest.json). Roles: `preferred` = the first choice for the
 * content type; `alternative` = swap-in when the preferred card is excluded,
 * already used elsewhere in the film ("一种手法只当一次主角") or a different
 * energy/tone is required. `variant` is the upstream A/B/C variant letter;
 * the selector maps it to the matching gallery style key and preview sample.
 */

export const CONTENT_TYPE_SCHEMA = 'armywan.shot-content-types.v1';

export const CONTENT_TYPES = Object.freeze([
  {
    id: 'hook-open',
    label: '开场钩子',
    aliases: ['品牌开场', '开场', '钩子开场', '片头', 'opening', 'hook', 'brand-open', 'opening-hook'],
    purpose: '开场 0–3 秒抓住注意力，把品牌或主张先钉在屏幕上；能量低，给后面的爬升留空间。',
    default_energy: 'low',
    candidates: [
      { card: 'brand-ink-open', role: 'preferred', why: '墨线描画 + 字标压印，低能量品牌开场，Ink Press 模板第 1 行锚点。' },
      { card: 'stroke-segment-build', role: 'alternative', why: '断笔成字、前 70% 不可读的悬念型开场，低起中收。' },
      { card: 'letterspace-materialize', role: 'alternative', why: '字距收拢显形，克制、低能量的纯文字开场。' },
      { card: 'type-entrance-moves', role: 'alternative', why: '字符掉落弹跳的物理喜剧感，适合轻松调性的破冰开场（中高）。' },
      { card: 'text-as-mask', role: 'alternative', why: '文字视窗遮罩透出产品界面，让品牌主张与产品同框。' },
    ],
  },
  {
    id: 'talking-head-open',
    label: '口播开场',
    aliases: ['口播', '口播片头', '口播钩子', '主播开场', 'talking-head', 'talking head', 'talking-head-open', 'talkinghead'],
    purpose: '真人口播开场：字幕/标题要快、稳、低压过口播第一句，不跟人物抢注意力。',
    default_energy: 'low',
    candidates: [
      { card: 'marker-underline-title', role: 'preferred', why: '马克笔划线标题，1.5s 快节奏、低能量，口播首句压字最稳。' },
      { card: 'lead-word-zoom-assemble', role: 'alternative', why: '首词放大聚拢成标题（约 2.8s，中高），让开场第一句的关键词成为视觉重音。' },
      { card: 'blur-slide', role: 'alternative', why: '虚焦滑入的轻量字幕入场，4s、低能量，适合知识口播。' },
      { card: 'type-entrance-moves', role: 'alternative', why: '字符掉落弹跳，适合轻松口播破冰（中高，5s）。' },
      { card: 'paper-title-card', role: 'alternative', why: '纸墨字卡（约 1.8s、低能量），口播里的章节呼吸位。' },
    ],
  },
  {
    id: 'product-hero',
    label: '产品特写',
    aliases: ['产品展示', '产品登场', '产品主角', '主角产品', '产品镜头', 'product-closeup', 'product-hero', 'hero', 'product closeup'],
    purpose: '主角产品第一次清晰、体面地亮相：给足可读性，镜头的荣誉归产品。',
    default_energy: 'mid',
    candidates: [
      { card: 'spotlight-hero-card', role: 'preferred', why: '聚光主角卡：暗场里一盏光把产品托出来，中能量，Ink Press 模板第 1 行锚点。' },
      { card: 'product-card-progressive-assemble', role: 'alternative', why: '产品卡渐进装配（约 5.7s、中能量），卖点标签逐层生长。' },
      { card: 'graze-face-tour', role: 'alternative', why: '贴面巡游微距（5s、中高），适合强调材质与做工的产品特写。' },
      { card: 'steep-tilt-glide', role: 'alternative', why: '60° 强透视侧立页面滑移（4s、中高），长页/多区块的冷峻产品展。' },
      { card: 'card-stack', role: 'alternative', why: '卡片堆叠（5s、中高），多产品/多形态同台时用它。' },
    ],
  },
  {
    id: 'selling-point-caption',
    label: '卖点字幕卡',
    aliases: ['卖点字卡', '字幕卡', '卖点字幕', '卖点卡', '字卡', 'caption', 'caption-card', 'selling-point', 'selling-point-card', 'key-point-card'],
    purpose: '把一句卖点钉进观众脑子里；低能量呼吸位，或自带时间性的短字幕卡。',
    default_energy: 'low',
    candidates: [
      { card: 'paper-title-card', role: 'preferred', why: '纸墨字卡，约 1.8s/55f、低能量，Ink Press 模板字卡（①–④）锚点，功能段之间的呼吸位。' },
      { card: 'typewriter-moves', role: 'alternative', why: '打字机 error-retype：误删重打的"改口"三幕剧（约 5.3s、中低），适合反常识/怀疑式卖点。' },
      { card: 'marker-underline-title', role: 'alternative', why: '马克笔划线标题（1.5s、低能量），快节奏的卖点短句。' },
      { card: 'outline-word-fill', role: 'alternative', why: '描边大字被色块填满（3s、高能量），需要一次强重音时用。' },
      { card: 'vertical-word-roll-blur-cycle', role: 'alternative', why: '句尾词竖滚换词（5s、中能量），"Crafted for ___" 式一句话卖点。' },
      { card: 'gradient-word-sweep', role: 'alternative', why: '渐变扫过字面（2s、高能量），短促的质感型卖点字。' },
    ],
  },
  {
    id: 'feature-demo',
    label: '功能演示',
    aliases: ['功能展示', '操作演示', '交互演示', '功能', '演示', 'demo', 'feature-demo', 'feature', 'feature-showcase'],
    purpose: '让观众"跟着做一遍"：看清输入、界面怎么响应、点了哪里；节奏要像人手，不能像脚本。',
    default_energy: 'mid',
    candidates: [
      { card: 'type-and-filter', role: 'preferred', why: '真实 UI 上打字搜索→网格收敛→点击穿透进详情（约 2.5s、中能量），Ink Press 第 3 行锚点。' },
      { card: 'autolayout-gap-dial', role: 'alternative', why: '自动布局间距旋钮（5s、中能量），把一个参数变化演成可读的操作叙事。' },
      { card: 'picker-carousel-feature-cycle', role: 'alternative', why: '选择器轮播切功能（3.6s、中能量），多开关/多模式轮换。' },
      { card: 'collab-cursor-moves', role: 'alternative', why: '多人光标协作（5.2s、中低），协作功能演示。' },
      { card: 'voice-waveform-live', role: 'alternative', why: '录音胶囊实时声纹（5.7s、中能量），语音/AI 听写类功能。' },
    ],
  },
  {
    id: 'feature-detail',
    label: '细节特写',
    aliases: ['细节放大', '详情特写', '细节展示', '细节', 'detail', 'feature-detail', 'closeup-detail'],
    purpose: '钻进界面或参数里看细节：一条条元素嵌进来、扫到的每一处都可读。',
    default_energy: 'mid',
    candidates: [
      { card: 'row-embed', role: 'preferred', why: '详情页行元素逐条嵌入（约 2s、中能量），Ink Press 第 4 行锚点。' },
      { card: 'scanline-annotate-focus', role: 'alternative', why: '扫描线标注聚焦（5s、中能量），把注意力引到某个细节上。' },
      { card: 'cursor-flyover', role: 'alternative', why: '光标飞越长页面（约 8s、中能量），连续巡览多个细节区。' },
      { card: 'graze-face-tour', role: 'alternative', why: '贴面巡游微距（5s、中高），材质/工艺细节。' },
    ],
  },
  {
    id: 'feature-list',
    label: '功能阵列',
    aliases: ['卖点清单', '功能清单', '功能列表', '清单', '阵列', 'feature-list', 'feature-list-card', 'feature-grid', 'grid', 'list'],
    purpose: '把 N 个功能/卖点铺成一屏阵列：看清楚"有这么多"，又不能让观众读不过来。',
    default_energy: 'high',
    candidates: [
      { card: 'deck-deal-flyin', role: 'preferred', why: '发牌飞入网格（约 5s、高能量），Ink Press 第 3 行锚点；飞入必须落进真实槽位。' },
      { card: 'list-stack-press', role: 'alternative', why: '论文雷达列表堆叠压入 + 计数器（3s、中能量），Ink Press 第 6 行锚点。' },
      { card: 'wall-reveal-moves', role: 'alternative', style: 'bento-light-up', why: '整墙 bento 逐格点亮（5s、中能量），"亮起来"而不是"涌进来"的阵列。' },
      { card: 'page-waterfall-wall', role: 'alternative', why: '页面瀑布墙（6s、中能量），数量感最强的整墙入场。' },
      { card: 'research-card-stack-scroll', role: 'alternative', why: '论文雷达堆叠滚动（4.8s、中高），证据型清单。' },
      { card: 'scroll-brake-moves', role: 'alternative', style: 'changelog-scroll-brake', why: '列表急速滚动后急刹（5s、曲线高开中收），长清单的"很多"感。' },
    ],
  },
  {
    id: 'data-proof',
    label: '数据佐证',
    aliases: ['数据可视化', '数据', '数据证明', '图表', '指标', '数据卡片', 'data', 'data-proof', 'chart', 'metrics', 'dataviz'],
    purpose: '用一张会动的图表/仪表把可信度推高：先让数字长出来，再让结论落下来。',
    default_energy: 'mid_high',
    candidates: [
      { card: 'chart-live-moves', role: 'preferred', style: 'oscilloscope-stream', why: '图表实时生长/重排（约 6.4s、中高），示波器流式曲线最适合数据佐证。' },
      { card: 'gauge-readout-moves', role: 'alternative', style: 'needle-sweep-selftest', why: '仪表读数指针扫动（4.7s、中高），一个关键指标被"测量"出来。' },
      { card: 'value-stagger-gradient', role: 'alternative', why: '错峰延迟 + 四属性数值梯度柱状入场（5s、中高），参数/频段/均衡器类数据。' },
      { card: 'timeline-travel', role: 'alternative', why: '时间轴横移（5s、中高），版本史/里程碑用时间线而不是柱状图。' },
      { card: 'before-after-slider-scrub', role: 'alternative', why: '前后对比刮擦滑块（5s、中能量），效果对比即证据。' },
    ],
  },
  {
    id: 'social-proof',
    label: '口碑案例',
    aliases: ['口碑', '案例', '用户证言', '用户评价', '评价', '证言', 'social-proof', 'testimonial', 'review', 'case-study'],
    purpose: '用用户的话、案例截图、名单或文档来背书：证据与观点同屏，或让数字自己说话。',
    default_energy: 'mid_low',
    candidates: [
      { card: 'word-relay-filmstrip', role: 'preferred', why: '左列证据截图胶片步进 + 右侧大字接力（约 2–6s、中低），最适合逐条口碑/案例轮播。' },
      { card: 'research-card-stack-scroll', role: 'alternative', why: '论文雷达堆叠滚动（4.8s、中高），研究/专业背书型口碑。' },
      { card: 'list-reveal', role: 'alternative', why: '列表逐条显现（4s、低能量），克制的客户名单/评价列表。' },
      { card: 'avatar-bracket-carousel', role: 'alternative', why: '头像括号轮播（5.2s、中能量），人物证言切换。' },
      { card: 'document-typewriter-reveal', role: 'alternative', why: '文档打字机自写（5s、中低），用一封感谢信/周报做口碑证据。' },
    ],
  },
  {
    id: 'transition-bridge',
    label: '转场衔接',
    aliases: ['转场', '串场', '过渡', '衔接', 'transition', 'transition-bridge', 'bridge', 'wipe'],
    purpose: '两个镜头之间的缝合：要么"交棒"（收尾→入场），要么"穿越"（钻进字腔/几何边界扫过）。',
    default_energy: null,
    candidates: [
      { card: 'shot-transitions', role: 'preferred', style: 'flash-cut', why: '技法卡：白闪硬切 flash-cut / 甩镜 / 遮罩擦除三式（不占能量位），按剪辑点语义选 style。' },
      { card: 'wipe-transitions', role: 'alternative', why: '百叶窗几何擦拭（约 4.4s、中能量），新旧页都不动的通用擦除转场。' },
      { card: 'transition-hidden-cut', role: 'alternative', style: 'invisible-cut', why: '隐切三式（前景遮挡/对撞/漏光；不占能量位），要"看不见剪刀"时用。' },
      { card: 'card-flip-reveal', role: 'alternative', why: '卡片翻面揭示（5s、中高），卡面语义的转场。' },
      { card: 'tear-streak-transitions', role: 'alternative', why: '撕裂 glitch-displace（约 4.5s、高能量），故障/断裂语义的暴烈换页。' },
    ],
  },
  {
    id: 'ending-cta',
    label: '结尾行动卡',
    aliases: ['结尾行动', '结尾', '收尾', '落版', '行动号召', '行动卡', '结尾卡', 'cta', 'ending-cta', 'call-to-action', 'outro', 'end-card'],
    purpose: '最后 3–5 秒把全片收到一个峰值：品牌落版 + 一句行动词，字标 hold 足够久。',
    default_energy: 'peak',
    candidates: [
      { card: 'outro-group-photo-launch', role: 'preferred', why: '元素合影组装 → 铅印字标砸落（4.8s、峰值），Ink Press 第 10 行锚点。' },
      { card: 'logo-shrink-wordmark-lockup', role: 'alternative', why: '字标收拢锁定（4.4s、中能量），更克制的品牌落版。' },
      { card: 'ui-to-brand-morph', role: 'alternative', style: 'icon-flip-bloom', why: 'UI 元素变形成品牌标志（约 4.3s、中高），"你用的东西就是品牌"。' },
      { card: 'ui-strip-away-outro', role: 'alternative', why: '减法式收尾：UI 层层褪去只留按钮与字标（4.8s、中能量）。' },
      { card: 'grain-dissolve', role: 'alternative', why: '颗粒溶解落版（2s、中高），短促的质感收尾。' },
      { card: 'neon-triple-marquee', role: 'alternative', why: '霓虹三连 marquee（5s、中高），高调的能量收尾。' },
    ],
  },
]);

export const CONTENT_TYPE_BY_ID = Object.freeze(Object.fromEntries(CONTENT_TYPES.map((t) => [t.id, t])));

/** Ink Press template (upstream template/TEMPLATE.md), 10 timeline blocks. */
export const TEMPLATE_META = Object.freeze({
  id: 'ink-press',
  name: 'Ink Press',
  style: '纸墨晨读风产品宣传片',
  width: 1920,
  height: 1080,
  fps: 30,
  total_frames: 1085,
  total_seconds: 36.2,
  sound: 'SFX-only（无 BGM）',
  source: 'skills/pipelines/shot-library/template/TEMPLATE.md',
  hold_budget: '字标落定后 hold ≥ 1s（30f）；批量动效收尾 ≥ 0.5s（15f）；开场主体动作 ≥ 3s；全片两处 wordmark hold ≥ 1s',
  invariants: [
    '只换素材、文案、坐标；不改缓动曲线、时长配比、hold 帧预算与 SFX 钉帧结构',
    '文字在推近后必须锐利：2x 纹理 + CSS zoom，特写镜头另做 4x 裁切',
    '飞入的元素必须落进真实槽位，不允许悬空后凭空消失',
    '一种动效手法全片只当一次主角',
    'SFX 用电影系词汇；结尾按 riser → impact → sparkle 钉帧',
    '确定性渲染：禁止 Math.random / Date.now 参与画面',
  ],
});

/** 10 Ink Press blocks → 12 card slots (block 1 and block 3 each hold two cards). */
export const TEMPLATE_BLOCKS = Object.freeze([
  { block: 1, start_frame: 0, end_frame: 220, seconds: 7.3, scene: 'live/SceneOpen.tsx', phase: '品牌开场', cards: ['brand-ink-open', 'spotlight-hero-card'], note: '墨线描画 + 字标压印开场 → dashboard 全景 → 聚光主角卡' },
  { block: 2, start_frame: 220, end_frame: 275, seconds: 1.8, scene: 'PaperTitleCard', phase: '字卡①', cards: ['paper-title-card'], note: '字卡呼吸位 ①' },
  { block: 3, start_frame: 275, end_frame: 465, seconds: 6.3, scene: 'live/SceneFlyIn.tsx', phase: '功能阵列', cards: ['deck-deal-flyin', 'type-and-filter'], note: '牌堆特写环绕 → 发牌飞入网格 → 滚动 → 搜索打字 → 筛选 → 点击推近' },
  { block: 4, start_frame: 465, end_frame: 565, seconds: 3.3, scene: 'live/SceneDetail.tsx', phase: '细节特写', cards: ['row-embed'], note: '详情页宏观特写：行元素逐条嵌入' },
  { block: 5, start_frame: 565, end_frame: 620, seconds: 1.8, scene: 'PaperTitleCard', phase: '字卡②', cards: ['paper-title-card'], note: '字卡呼吸位 ②' },
  { block: 6, start_frame: 620, end_frame: 725, seconds: 3.5, scene: 'live/ScenePapers.tsx', phase: '证据阵列', cards: ['list-stack-press'], note: '论文雷达列表堆叠压入 + 计数器' },
  { block: 7, start_frame: 725, end_frame: 775, seconds: 1.8, scene: 'PaperTitleCard', phase: '字卡③', cards: ['paper-title-card'], note: '字卡呼吸位 ③' },
  { block: 8, start_frame: 775, end_frame: 885, seconds: 3.7, scene: 'live/SceneWbr.tsx', phase: '功能叙事', cards: ['document-typewriter-reveal'], note: '周报"自己写自己"打字机 + 历史周报 pop' },
  { block: 9, start_frame: 885, end_frame: 940, seconds: 1.8, scene: 'PaperTitleCard', phase: '字卡④', cards: ['paper-title-card'], note: '字卡呼吸位 ④' },
  { block: 10, start_frame: 940, end_frame: 1085, seconds: 4.8, scene: 'live/SceneOutroLive.tsx', phase: '结尾峰值', cards: ['outro-group-photo-launch'], note: '虚焦 → 元素合影组装 → 铅印字标砸落 → 1s hold' },
]);

const SLOT_CONTENT_TYPES = {
  'brand-ink-open': ['hook-open'],
  'spotlight-hero-card': ['product-hero'],
  'paper-title-card': ['selling-point-caption'],
  'deck-deal-flyin': ['feature-list'],
  'type-and-filter': ['feature-demo'],
  'row-embed': ['feature-detail', 'feature-demo'],
  'list-stack-press': ['feature-list', 'social-proof'],
  'document-typewriter-reveal': ['feature-demo', 'social-proof'],
  'outro-group-photo-launch': ['ending-cta'],
};

/** 12 ordered template slots derived from the 10 Ink Press blocks. */
export const TEMPLATE_ANCHORS = Object.freeze(
  TEMPLATE_BLOCKS.flatMap((b) =>
    b.cards.map((card, i) => ({
      slot: TEMPLATE_BLOCKS.slice(0, b.block - 1).reduce((n, x) => n + x.cards.length, 0) + i + 1,
      block: b.block,
      order: i + 1,
      card,
      start_frame: b.start_frame,
      end_frame: b.end_frame,
      seconds: b.seconds,
      scene: b.scene,
      phase: b.phase,
      shared_block: b.cards.length > 1,
      content_types: SLOT_CONTENT_TYPES[card] ?? [],
      note: b.note,
    })),
  ),
);

export const TEMPLATE_ANCHOR_BY_SLOT = Object.freeze(Object.fromEntries(TEMPLATE_ANCHORS.map((a) => [a.slot, a])));

/** Six-beat storyboard skeleton used by autonomous / co-creation modes. */
export const STORYBOARD_BEATS = Object.freeze([
  { index: 1, purpose: '开场钩子', content_type: 'hook-open', energy: 'low', seconds: 3.0, frames: 90, note: '0–3s 先定调，把品牌或主张钉住，给后面的功能段留爬升空间' },
  { index: 2, purpose: '产品特写', content_type: 'product-hero', energy: 'mid', seconds: 2.4, frames: 72, note: '主角产品第一次清晰、体面地亮相' },
  { index: 3, purpose: '卖点字幕卡（呼吸位）', content_type: 'selling-point-caption', energy: 'low', seconds: 1.8, frames: 54, note: '低能量字卡呼吸位：一句卖点落地，约 50–55f，全片 2–4 次' },
  { index: 4, purpose: '功能演示', content_type: 'feature-demo', energy: 'mid_high', seconds: 3.0, frames: 90, note: '真实 UI 操作把卖点演出来：输入 → 响应 → 点击' },
  { index: 5, purpose: '数据佐证', content_type: 'data-proof', energy: 'high', seconds: 2.4, frames: 72, note: '一个硬指标把可信度推高，图表先长出来再下结论' },
  { index: 6, purpose: '结尾行动卡', content_type: 'ending-cta', energy: 'peak', seconds: 3.2, frames: 96, note: '峰值收束 + 品牌/行动词；落版字标 hold ≥ 1s（30f）' },
]);

/** Six Ink Press beats for template-mode storyboards (slots 1,2,3,4,8,12). */
export const TEMPLATE_STORYBOARD_SLOTS = Object.freeze([1, 2, 3, 4, 8, 12]);

/** Default energy arc from upstream references/sequences/promo-energy-arc.md. */
export const REFERENCE_ENERGY_ARC = Object.freeze({
  source: 'skills/pipelines/shot-library/sequences/promo-energy-arc.md',
  segments: [
    { id: 'brand-open', label: '品牌开场', share: '8–12%', energy: '低', card: 'brand-ink-open' },
    { id: 'single-hero', label: '单主角立传', share: '12–15%', energy: '中', card: 'spotlight-hero-card' },
    { id: 'feature-climb', label: '功能爬升段', share: '55–65%', energy: '中高 ⇄ 低交替', cards: ['deck-deal-flyin', 'type-and-filter', 'list-stack-press', 'row-embed', 'document-typewriter-reveal'] },
    { id: 'launch-finale', label: '发布会收场', share: '13–16%', energy: '峰值', card: 'outro-group-photo-launch' },
  ],
  breathing_card: 'paper-title-card',
  breathing_rule: '每 1–2 个功能镜头插 1 张字卡，约 50–55f（~1.8s），全片 2–4 张',
  hold_rules: {
    wordmark_hold_frames_min: 30,
    batch_finish_hold_frames_min: 15,
    opening_subject_action_frames_min: 90,
  },
});

/** How to select a shot: mode semantics from the upstream docs (pipeline / guided-free-creation / TEMPLATE). */
export const MODES = Object.freeze({
  template: {
    id: 'template',
    label: '模板复刻（Ink Press）',
    authority: 'template-anchor',
    requires_user_confirmation: false,
    self_created_allowed: false,
    summary: '模板复刻走 Ink Press 替换流：卡片由模板 10 个 block / 12 个 slot 锁定，只换素材、文案、坐标，不动缓动、时长配比、hold 与 SFX 钉帧结构。',
    gate: null,
  },
  autonomous: {
    id: 'autonomous',
    label: '自主自由创作',
    authority: 'agent',
    requires_user_confirmation: false,
    self_created_allowed: true,
    summary: '自主自由创作：Agent 按 pipeline 阶段 0–3 自行决策并记录，不逐阶段等待用户确认，然后连续进入阶段 4–7；没有合适卡可新写，但必须在设计 spec 说明范围与验证风险。',
    gate: null,
  },
  'co-creation': {
    id: 'co-creation',
    label: '共同创作',
    authority: 'user',
    requires_user_confirmation: true,
    self_created_allowed: true,
    summary: '共同创作：先给每个功能"首选卡 + 备选卡"并附带 Gallery 名称/预览，等用户在分镜确认（制作放行）时确认后才制作；不跳过确认直接开工。',
    gate: '分镜确认（制作放行）',
  },
});

function norm(s) {
  return String(s ?? '').trim().toLowerCase().replace(/[\s_]+/g, '').replace(/[（）()·\-_/]+/g, '');
}

/**
 * Resolve a content-type input (id, Chinese label or alias; case/space/dash
 * insensitive) to a taxonomy entry, or null.
 */
export function resolveContentType(input) {
  if (!input) return null;
  const n = norm(input);
  for (const t of CONTENT_TYPES) {
    if (norm(t.id) === n || norm(t.label) === n) return t;
    if (t.aliases.some((a) => norm(a) === n)) return t;
  }
  return null;
}

/** Majority-keyword inference for free-form purpose strings; returns null when nothing matches. */
export function inferContentType(text) {
  const s = String(text ?? '').toLowerCase();
  const rules = [
    [/口播|主播|talking[\s-]?head|talkinghead/, 'talking-head-open'],
    [/结尾|行动|号召|落版|收尾|cta|call[\s-]?to[\s-]?action|outro|end[\s-]?card/, 'ending-cta'],
    [/转场|串场|过渡|衔接|transition|wipe|bridge/, 'transition-bridge'],
    [/数据|图表|指标|曲线|chart|metric|dataviz|data[\s-]?proof/, 'data-proof'],
    [/口碑|评价|评论|案例|证言|testimonial|review|social[\s-]?proof/, 'social-proof'],
    [/卖点字幕|字幕卡|字卡|卖点卡|caption|slogan/, 'selling-point-caption'],
    [/细节|放大|微观|detail/, 'feature-detail'],
    [/产品|特写|主视觉|product|hero/, 'product-hero'],
    [/清单|列表|阵列|网格|feature[\s-]?list|grid/, 'feature-list'],
    [/演示|功能|交互|操作|demo|feature/, 'feature-demo'],
    [/开场|钩子|品牌|片头|hook|opening|brand/, 'hook-open'],
  ];
  for (const [re, id] of rules) if (re.test(s)) return id;
  return null;
}

export const SUPPORTED_MODES = Object.freeze(Object.keys(MODES));
