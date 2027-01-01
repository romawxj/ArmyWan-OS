// RQ-312 中文创作者技能筛选：候选登记 + 本地确定性试跑评分器。
// 纯数据/纯函数；不联网、不调模型、不写外部。全部为本地 staging 演练，不是平台真实效果验证。

export const SCREENING_VERSION = 'armywan.creator-skills-screening.v1';
export const DRILL_RESULT_VERSION = 'armywan.creator-skills-drill-result.v1';
export const SELECTED_DIR = 'skills/creator-selected';

export const TOPIC = '工位午餐：上班族 15 分钟吃上热饭';

export const COMMITS = {
  'bridge-wang/creator-skills': {
    repo: 'bridge-wang/creator-skills',
    url: 'https://github.com/bridge-wang/creator-skills',
    commit: 'c31a289a3d5a25944e4f61847eb081f067b5594a',
    license: 'MIT',
    short: 'creator-skills',
  },
  'xianyu110/ecommerce-video-skills': {
    repo: 'xianyu110/ecommerce-video-skills',
    url: 'https://github.com/xianyu110/ecommerce-video-skills',
    commit: 'ade4c5914f9278a071c15f9a1f8da12cc6ce8181',
    license: 'MIT (见仓库 LICENSE)',
    short: 'ecommerce-video-skills',
  },
};

// 上游 awesome-cn-creator-skills 的 catalog 快照（50 条）由包内 awesome-catalog-snapshot.json 提供；
// 这里只登记被 clone/检视过的短名单。
export const WORKFLOW_LABELS = {
  topic_selection: '选题',
  title: '标题',
  cover: '封面',
  subtitle_calibration: '字幕校准',
  short_post: '短图文',
};

const DIMS = ['hook_type', 'first_3s_visual', 'beat_timeline', 'emotion', 'caption_rhythm', 'proof', 'cta', 'reusable'];
const BEATS = ['hook', 'problem', 'solution', 'proof', 'cta'];
const ABS = /最强|第一|顶级|绝对|100%|万能|神器|永久|必备|立刻见效/;
const filled = (v) => (typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null);
const han = (s) => (String(s).match(/[\u4e00-\u9fff]/g) || []).length;

// ---------------------------------------------------------------------------
// 五类试跑用例（同一选题：工位午餐）。每类都有 before（不用技能/凭感觉）与 after（按技能流程）成稿。
// ---------------------------------------------------------------------------
export const TRIALS = [
  {
    slug: 'topic-selection',
    skill: 'viral-remake',
    workflow: 'topic_selection',
    source_repo: 'xianyu110/ecommerce-video-skills',
    upstream_path: 'skills/viral-remake/SKILL.md',
    how: '按 viral-remake：8 维拆解 → 5-beat → 3 个复刻角度（保守同构/同构换钩子/同构换证明）→ 映射到自家商品。纯文本流程，人工按技能步骤逐步执行。',
    before: {
      title: '用前（无技能：凭感觉选题）',
      angles: [{ name: '做一个电热饭盒测评', mapping: '', desc: '最强神器，上班族必备' }],
      dimensions: { hook_type: '直接测评', first_3s_visual: '产品特写', beat_timeline: '开场-介绍-总结' },
      beats: ['Hook', 'Solution'],
      reuse_notes: '全部可复用',
      verbatim_copied_lines: 1,
    },
    after: {
      title: '用后（按 viral-remake 流程产出）',
      dimensions: {
        hook_type: '痛点提问 + 结果先行',
        first_3s_visual: '源片 0–3s：工位微波炉前排长队，花字“还要等多久？”',
        beat_timeline: '0–3s Hook / 3–6s Problem / 6–9s Solution / 9–13s Proof / 13–15s CTA',
        emotion: '焦虑 → 松一口气',
        caption_rhythm: '每 2–3 秒一行花字，关键词放大',
        proof: '现场计时 15 分钟 + 热饭开盖冒热气实拍',
        cta: '评论区扣“饭盒”领清单',
        reusable: '可复用：5-beat、痛点提问、计时证明；不可复用：原片博主口播、品牌 logo、原片 BGM',
      },
      beats: ['Hook', 'Problem', 'Solution', 'Proof', 'CTA'],
      angles: [
        { name: 'A 保守同构', mapping: '目标商品：工位电热饭盒；保留 5-beat 与痛点提问，换成自家 15 分钟计时实拍' },
        { name: 'B 同构换钩子', mapping: '目标商品：工位电热饭盒；Hook 换成“左边排队，右边开饭”对比，后段结构不变' },
        { name: 'C 同构换证明', mapping: '目标商品：工位电热饭盒；Proof 换成连续 3 天带饭实测记录' },
      ],
      reuse_notes: '可复用：节拍结构、钩子类型、证明方式；不可复用：原片台词、原片画面、原片 BGM、博主个人经历',
      verbatim_copied_lines: 0,
      source_note: '源爆款拆解为本地演示用虚构样本（未抓取真实平台爆款），仅演示方法。',
    },
  },
  {
    slug: 'title',
    skill: 'hook-3s-script',
    workflow: 'title',
    source_repo: 'xianyu110/ecommerce-video-skills',
    upstream_path: 'skills/hook-3s-script/SKILL.md',
    how: '按 hook-3s-script：8 种钩子类型各写 1 条，台词 ≤18 汉字、花字 ≤10 字、每条配画面、逐条合规自检、给 Top 3。纯文本流程，人工按技能步骤执行。',
    before: {
      title: '用前（无技能：自夸式标题）',
      hooks: [
        { type: '自夸', line: '上班族必备神器！这款电热饭盒是我用过最强的，15 分钟就能吃上热饭', visual: '', huazi: '' },
        { type: '自夸', line: '打工人必看！100% 不踩雷的电热饭盒分享', visual: '', huazi: '' },
        { type: '自夸', line: '神器来了', visual: '产品图', huazi: '' },
      ],
      compliance_checked: false,
      recommended: [0],
    },
    after: {
      title: '用后（按 hook-3s-script：8 类钩子 × 台词/画面/花字）',
      hooks: [
        { type: '痛点提问', line: '中午又排队热饭？', visual: '工位微波炉前排长队，手机计时 20 分钟', huazi: '还要等多久？' },
        { type: '反差', line: '看着像普通饭盒，其实会自己加热', visual: '普通饭盒打开，热气升起', huazi: '会自己加热的饭盒' },
        { type: '结果先行', line: '12 点 05 分，在工位吃上热饭', visual: '工位桌面开盖冒热气的热饭', huazi: '工位开饭' },
        { type: '数字', line: '15 分钟，热饭不用等', visual: '计时器从 15:00 走到 00:00，饭盒开盖', huazi: '15 分钟开饭' },
        { type: '场景代入', line: '午休只有 15 分钟的时候', visual: '午休时钟特写 + 伏案改稿的工位', huazi: '午休 15 分钟' },
        { type: '错误示范', line: '别再抱着饭盒去排队了', visual: '抱着饭盒站在微波炉长队里', huazi: '别再排队了' },
        { type: '对比', line: '左边排队等，右边 15 分钟开饭', visual: '分屏：左微波炉长队 / 右工位热饭', huazi: '左边 vs 右边' },
        { type: '第一人称', line: '我带饭三年，留下了这个饭盒', visual: '第一视角打开工位抽屉里的饭盒', huazi: '带饭三年' },
        { type: '悬念', line: '选电热饭盒看这 3 点', visual: '三根手指逐一点数 + 饭盒三个部位特写', huazi: '看这 3 点' },
      ],
      compliance_checked: true,
      recommended: [0, 1, 3],
    },
  },
  {
    slug: 'cover',
    skill: 'bri-cover-generate',
    workflow: 'cover',
    source_repo: 'bridge-wang/creator-skills',
    upstream_path: 'skills/bri-cover-generate/SKILL.md',
    how: '按 bri-cover-generate（观点输出型）：先定类型 → 标题 1–2 行（最多 3 行）→ 安全区（左右 ≥8%、3:4 与横版上下 ≥18%、9:16 下沿 ≤1508px）→ 四比例（3:4/9:16/16:9/4:3）同帧独立布局。**本轮只做规范级试跑（版式规格成稿），未运行 cover.py Python 渲染管线（本机 Python 缺 Pillow/NumPy）**。',
    before: {
      title: '用前（无技能：一张图随便裁）',
      branch: '',
      title_source: '午休15分钟·在工位吃上热饭',
      title_lines: ['上班族必备神器！15分钟吃上热饭，电热饭盒真实测评，太香了（随便裁一张图）'],
      ratios: ['3:4'],
      safe_area: { side_margin_pct: 0, top_bottom_margin_pct: 0, portrait_916_title_bottom_max_px: 1900 },
      same_frame: false,
      independent_layouts: false,
    },
    after: {
      title: '用后（按 bri-cover-generate 观点输出型规范）',
      branch: 'opinion',
      title_source: '午休15分钟·在工位吃上热饭',
      title_lines: ['午休 15 分钟', '在工位吃上热饭'],
      ratios: ['3:4', '9:16', '16:9', '4:3'],
      safe_area: { side_margin_pct: 8, top_bottom_margin_pct: 18, portrait_916_title_bottom_max_px: 1508 },
      same_frame: true,
      independent_layouts: true,
      render_note: '版式规格稿：四比例同一原帧、独立布局；3:4 与 9:16 上方人像/下方米白撕纸标题、横版左人右字；未执行上游 Python 渲染。',
    },
  },
  {
    slug: 'subtitle-calibration',
    skill: 'bri-video-srt',
    workflow: 'subtitle_calibration',
    source_repo: 'bridge-wang/creator-skills',
    upstream_path: 'skills/bri-video-srt/SKILL.md',
    how: '调用所选技能自带脚本 srt_calibrate.py（Python 3.11）：对演示用 3 条长字幕执行 auto --no-preserve-timing 拆分到每行 ≤11 字符，再 lint 校验。真实运行了上游脚本，非人工假造。',
    tool_run: {
      interpreter: 'python (PATH; override with ARMYWAN_PYTHON)',
      command: 'python skills/creator-selected/bri-video-srt/scripts/srt_calibrate.py auto <before.srt> --output <after.srt> --no-preserve-timing',
      lint_before: ['cue 1: over display length (23>11)', 'cue 2: over display length (14>11)', 'cue 3: over display length (40>11)'],
      lint_after: 'OK',
      lint_before_exit: 1,
      lint_after_exit: 0,
      stdout_summary: 'splits: 7; max display chars: 11',
    },
    before: `1
00:00:00,000 --> 00:00:03,400
今天教你用这个电热饭盒，十五分钟搞定工位热饭。

2
00:00:03,400 --> 00:00:05,700
先放米和水，然后按下加热键。

3
00:00:05,700 --> 00:00:11,000
我第一次用的时候也怕它漏水，结果完全不会，还特别省时间，中午再也不用排队等微波炉
`,
    after: `1
00:00:00,000 --> 00:00:01,781
今天教你用这个电热饭盒

2
00:00:01,781 --> 00:00:03,400
十五分钟搞定工位热饭。

3
00:00:03,400 --> 00:00:04,358
先放米和水

4
00:00:04,358 --> 00:00:05,700
然后按下加热键。

5
00:00:05,700 --> 00:00:06,846
我第一次用的时候

6
00:00:06,846 --> 00:00:07,562
也怕它漏水

7
00:00:07,562 --> 00:00:08,422
结果完全不会

8
00:00:08,422 --> 00:00:09,281
还特别省时间

9
00:00:09,281 --> 00:00:10,141
中午再也不用

10
00:00:10,141 --> 00:00:11,000
排队等微波炉
`,
  },
  {
    slug: 'short-post',
    skill: 'bri-chinese-typeset',
    workflow: 'short_post',
    source_repo: 'bridge-wang/creator-skills',
    upstream_path: 'skills/bri-chinese-typeset/SKILL.md',
    how: '按 bri-chinese-typeset：保留措辞与数字，只做中英文/数字间距、全角标点、单位空格、范围号～、组合加号两侧空格。纯文本流程，人工按技能规则排版。',
    topic_label: '短图文《工位午餐 15 分钟：一个电热饭盒的真实记录》',
    before: '用Python3.11整理15-20分钟的中文文案,点击率提升2-3倍!实测AI+HTML方案,3天省下8 GB空间,温度25°C。',
    after: '用 Python 3.11 整理 15～20 分钟的中文文案，点击率提升 2～3 倍！实测 AI + HTML 方案，3 天省下 8 GB 空间，温度 25 °C。',
  },
];

// ---------------------------------------------------------------------------
// 评分器（确定性；每个 check 是评审清单的一项；返工轮次 = 未通过项数，模拟逐项打回）
// ---------------------------------------------------------------------------
export function evalTopicSelection(d) {
  const dims = d.dimensions || {};
  const beats = (d.beats || []).map((x) => String(x).toLowerCase());
  const angles = d.angles || [];
  const checks = [
    ['dims8', '8 维拆解齐全（钩子/前3秒画面/节拍/情绪/花字节奏/证明/CTA/可复用）', DIMS.every((k) => filled(dims[k])), `有内容维度 ${DIMS.filter((k) => filled(dims[k])).length}/8`],
    ['beats5', '5-beat 节拍齐全（Hook→Problem→Solution→Proof→CTA）', BEATS.every((b) => beats.includes(b)), `命中 ${BEATS.filter((b) => beats.includes(b)).length}/5`],
    ['angles3', '给出 3 个复刻角度且各自映射到目标商品', angles.length >= 3 && angles.every((a) => filled(a.mapping)), `角度 ${angles.length} 个，带映射 ${angles.filter((a) => filled(a.mapping)).length} 个`],
    ['reuse', '标注可复用与不可复用', typeof d.reuse_notes === 'string' && d.reuse_notes.includes('可复用') && d.reuse_notes.includes('不可复用'), String(d.reuse_notes || '')],
    ['abs', '无绝对化/无法证明说法', !ABS.test(JSON.stringify({ angles: d.angles, beats: d.beats })), ''],
    ['original', '不照抄原片台词/画面（照抄行数 = 0）', d.verbatim_copied_lines === 0, `照抄行数 ${d.verbatim_copied_lines}`],
  ];
  return toChecks(checks);
}

export function evalTitle(d) {
  const hooks = d.hooks || [];
  const types = new Set(hooks.map((h) => h.type));
  const badLen = hooks.filter((h) => han(h.line) > 18).map((h) => h.type);
  const badHuazi = hooks.filter((h) => !filled(h.huazi) || han(h.huazi) > 10).map((h) => h.type);
  const noVisual = hooks.filter((h) => !filled(h.visual)).map((h) => h.type);
  const checks = [
    ['count', '6–10 条钩子', hooks.length >= 6 && hooks.length <= 10, `共 ${hooks.length} 条`],
    ['types', '覆盖 ≥5 种钩子类型', types.size >= 5, `${types.size} 种`],
    ['len18', '每条台词 ≤18 个汉字', hooks.length > 0 && badLen.length === 0, badLen.length ? `超长：${badLen.join('、')}` : '全部达标'],
    ['visual', '每条都配画面', hooks.length > 0 && noVisual.length === 0, noVisual.length ? `缺画面：${noVisual.join('、')}` : '全部达标'],
    ['huazi', '每条花字 ≤10 个汉字', hooks.length > 0 && badHuazi.length === 0, badHuazi.length ? `不合格：${badHuazi.join('、')}` : '全部达标'],
    ['compliance', '合规自检：已自检且无绝对化/无法证明说法', d.compliance_checked === true && !ABS.test(hooks.map((h) => `${h.line} ${h.huazi}`).join(' ')), ''],
    ['top3', '给出推荐 Top 3', Array.isArray(d.recommended) && d.recommended.length === 3, `推荐 ${(d.recommended || []).length} 条`],
  ];
  return toChecks(checks);
}

const normTitle = (s) => String(s).replace(/[·\s]/g, '');
export function evalCover(d) {
  const lines = d.title_lines || [];
  const ratios = new Set(d.ratios || []);
  const sa = d.safe_area || {};
  const wordsOk = normTitle(lines.join('')) === normTitle(d.title_source || '') && !ABS.test(lines.join(' '));
  const checks = [
    ['branch', '先确定封面类型（opinion / practical）', ['opinion', 'practical'].includes(d.branch), `branch=${JSON.stringify(d.branch || '')}`],
    ['lines', '标题 2–3 行且逐行非空（最多 3 行）', lines.length >= 2 && lines.length <= 3 && lines.every(filled), `${lines.length} 行`],
    ['ratios', '四比例齐全：3:4 / 9:16 / 16:9 / 4:3', ['3:4', '9:16', '16:9', '4:3'].every((r) => ratios.has(r)), [...ratios].join(' ')],
    ['safe', '安全区：左右 ≥8%，3:4 与横版上下 ≥18%', Number(sa.side_margin_pct) >= 8 && Number(sa.top_bottom_margin_pct) >= 18, `左右 ${sa.side_margin_pct}% / 上下 ${sa.top_bottom_margin_pct}%`],
    ['916', '9:16 标题字面下沿 ≤1508px', Number(sa.portrait_916_title_bottom_max_px) > 0 && Number(sa.portrait_916_title_bottom_max_px) <= 1508, `下沿 ${sa.portrait_916_title_bottom_max_px}px`],
    ['framing', '同一原帧、四图独立布局', d.same_frame === true && d.independent_layouts === true, ''],
    ['words', '标题用字与用户原文一致且无绝对化用语', wordsOk, ''],
  ];
  return toChecks(checks);
}

export function parseSrt(text) {
  const blocks = String(text).replace(/\r/g, '').trim().split(/\n{2,}/);
  return blocks.map((b) => {
    const [idLine, timing, ...lines] = b.split('\n');
    const m = /^(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/.exec(timing || '');
    if (!m) throw new Error(`bad srt timing: ${timing}`);
    const ms = (h, mi, s, x) => ((+h * 60 + +mi) * 60 + +s) * 1000 + +x;
    return { id: Number(idLine), start: ms(m[1], m[2], m[3], m[4]), end: ms(m[5], m[6], m[7], m[8]), lines: lines.map((l) => l.trim()) };
  });
}

export function evalSubtitle(text) {
  const cues = parseSrt(text);
  const overlaps = [];
  for (let i = 1; i < cues.length; i++) if (cues[i].start < cues[i - 1].end) overlaps.push(cues[i].id);
  const timingOk = cues.length > 0 && cues.every((c) => c.end > c.start) && overlaps.length === 0;
  const over = cues.filter((c) => c.lines.some((l) => l.length > 11)).map((c) => c.id);
  const multiline = cues.filter((c) => c.lines.length > 2).map((c) => c.id);
  const spaced = cues.filter((c) => /[\u4e00-\u9fff] +[\u4e00-\u9fff]/.test(c.lines.join('\n'))).map((c) => c.id);
  const checks = [
    ['timing', '时间轴单调、无重叠', timingOk, overlaps.length ? `重叠 cue ${overlaps.join(',')}` : `${cues.length} 条`],
    ['density', '每条每行 ≤11 个显示字符', over.length === 0, over.length ? `超长 cue ${over.join(',')}` : '全部 ≤11'],
    ['singleline', '单条不超过 2 行', multiline.length === 0, ''],
    ['spacing', '清理汉字之间多余的半角空格', spaced.length === 0, spaced.length ? `cue ${spaced.join(',')}` : '无'],
  ];
  return toChecks(checks);
}

export function evalShortPost(text, source) {
  const strip = (s) => String(s).replace(/[\s，。！？；：、,.!?;:\-–～+]/g, '');
  const checks = [
    ['cjk_latin', '汉字与拉丁字母/数字边界补一个半角空格', !/[\u4e00-\u9fff][A-Za-z0-9]|[A-Za-z0-9][\u4e00-\u9fff]/.test(text), ''],
    ['fullwidth', '中文语境用全角标点（无 ASCII , ! ? ;）', /[，。！？；：]/.test(text) && !/[\u4e00-\u9fff][,!?;]|[!?;,][\u4e00-\u9fff]/.test(text), ''],
    ['unit', '数值与单位之间一个空格（8 GB / 3 天 / 25 °C）', /\d GB/.test(text) && /\d 天/.test(text) && /\d °C/.test(text), ''],
    ['range', '范围号用全角波浪线～且两侧无空格', /\d～\d/.test(text) && !/\d\s*[-–]\s*\d/.test(text), ''],
    ['plus', '组合加号两侧各留一个半角空格', /AI \+ HTML/.test(text), ''],
    ['punct_space', '全角标点紧邻文字、前面不留多余空格', !/\s+[，。！？；：]/.test(text), ''],
    ['wording', '未改词、未改数字、未改结构（自动比对原文）', strip(text) === strip(source), ''],
  ];
  return toChecks(checks);
}

function toChecks(rows) {
  return rows.map(([id, label, passed, detail]) => ({ id, label, passed: !!passed, detail: detail || '' }));
}

export function evaluateTrial(trial) {
  let cb;
  let ca;
  if (trial.workflow === 'topic_selection') cb = evalTopicSelection(trial.before), ca = evalTopicSelection(trial.after);
  else if (trial.workflow === 'title') cb = evalTitle(trial.before), ca = evalTitle(trial.after);
  else if (trial.workflow === 'cover') cb = evalCover(trial.before), ca = evalCover(trial.after);
  else if (trial.workflow === 'subtitle_calibration') cb = evalSubtitle(trial.before), ca = evalSubtitle(trial.after);
  else if (trial.workflow === 'short_post') cb = evalShortPost(trial.before, trial.before), ca = evalShortPost(trial.after, trial.before);
  else throw new Error(`unknown workflow ${trial.workflow}`);
  const fail = (cs) => cs.filter((c) => !c.passed).length;
  const reworkBefore = fail(cb);
  const reworkAfter = fail(ca);
  return {
    slug: trial.slug,
    skill: trial.skill,
    workflow: trial.workflow,
    workflow_label: WORKFLOW_LABELS[trial.workflow],
    topic: TOPIC,
    checks_before: cb,
    checks_after: ca,
    rework_before: reworkBefore,
    rework_after: reworkAfter,
    improved: reworkAfter < reworkBefore && reworkAfter === 0,
    effective: reworkAfter === 0 && reworkBefore > 0,
  };
}

export function evaluateAll() {
  return TRIALS.map(evaluateTrial);
}

// ---------------------------------------------------------------------------
// 候选登记（全部为 2027-01-01 本地 staging 检查时的事实）
// ---------------------------------------------------------------------------
export const CANDIDATES = [
  { id: 'bridge-wang/creator-skills:bri-chinese-typeset', skill: 'bri-chinese-typeset', repo: 'bridge-wang/creator-skills', upstream_path: 'skills/bri-chinese-typeset/SKILL.md', disposition: 'selected', trialled: true, workflow: 'short_post', reason: '覆盖短图文排版；本地试跑 用前 5 项返工 → 用后 0 项；保留措辞与数字。' },
  { id: 'bridge-wang/creator-skills:bri-video-srt', skill: 'bri-video-srt', repo: 'bridge-wang/creator-skills', upstream_path: 'skills/bri-video-srt/SKILL.md', disposition: 'selected', trialled: true, workflow: 'subtitle_calibration', reason: '覆盖字幕校准；真实运行其 srt_calibrate.py：lint 3 条超长 → 拆为 10 条后 lint OK。' },
  { id: 'bridge-wang/creator-skills:bri-cover-generate', skill: 'bri-cover-generate', repo: 'bridge-wang/creator-skills', upstream_path: 'skills/bri-cover-generate/SKILL.md', disposition: 'selected', trialled: true, workflow: 'cover', reason: '覆盖封面；覆盖观点输出型规范（类型/行列/四比例/安全区/9:16 下沿/同帧独立布局），规范级试跑 用前 7 项返工 → 用后 0；未运行 Python 渲染管线。' },
  { id: 'xianyu110/ecommerce-video-skills:hook-3s-script', skill: 'hook-3s-script', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/hook-3s-script/SKILL.md', disposition: 'selected', trialled: true, workflow: 'title', reason: '覆盖标题/前 3 秒；8 类钩子 × 台词/画面/花字 + 合规自检 + Top3；用前 7 项返工 → 用后 0。' },
  { id: 'xianyu110/ecommerce-video-skills:viral-remake', skill: 'viral-remake', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/viral-remake/SKILL.md', disposition: 'selected', trialled: true, workflow: 'topic_selection', reason: '覆盖选题；8 维拆解 + 5-beat + 3 个复刻角度映射；用前 6 项返工 → 用后 0。' },
  { id: 'bridge-wang/creator-skills:bri-content-tag', skill: 'bri-content-tag', repo: 'bridge-wang/creator-skills', upstream_path: 'skills/bri-content-tag/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '场景外：发布话题/标签推荐不属于本轮五类试跑（选题、标题、封面、字幕校准、短图文），未试跑；建议作为后续 RQ 候选保留。' },
  { id: 'xianyu110/ecommerce-video-skills:cover-title-ab', skill: 'cover-title-ab', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/cover-title-ab/SKILL.md', disposition: 'rejected', trialled: false, workflow: 'cover', reason: '与已入选 bri-cover-generate 同场景重复；封面脚本需 Pillow + ffmpeg 且本机 Python 缺 Pillow，未跑通，效果未验证，暂不入选。' },
  { id: 'xianyu110/ecommerce-video-skills:ai-voiceover-edge-tts', skill: 'ai-voiceover-edge-tts', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/ai-voiceover-edge-tts/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：配音/TTS 需外部服务，不属于本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:ffmpeg-auto-assemble', skill: 'ffmpeg-auto-assemble', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/ffmpeg-auto-assemble/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：自动剪辑/合成的重运行时管线，不属于本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:image-to-video-shots', skill: 'image-to-video-shots', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/image-to-video-shots/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：图生视频提示词，非本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:live-stream-clips', skill: 'live-stream-clips', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/live-stream-clips/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：直播切片，非本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:multi-model-shot-prompts', skill: 'multi-model-shot-prompts', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/multi-model-shot-prompts/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：多模型分镜提示词，非本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:multilingual-dubbing', skill: 'multilingual-dubbing', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/multilingual-dubbing/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：多语种配音，非本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:platform-spec-export', skill: 'platform-spec-export', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/platform-spec-export/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：平台规格导出，非本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:selling-point-storyboard', skill: 'selling-point-storyboard', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/selling-point-storyboard/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：卖点分镜脚本，非本轮五类场景，未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:subtitles-and-text-effects', skill: 'subtitles-and-text-effects', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/subtitles-and-text-effects/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：字幕特效样式，非本轮“字幕校准”（后者由 bri-video-srt 覆盖），未试跑。' },
  { id: 'xianyu110/ecommerce-video-skills:unboxing-comparison-review', skill: 'unboxing-comparison-review', repo: 'xianyu110/ecommerce-video-skills', upstream_path: 'skills/unboxing-comparison-review/SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '元数据初筛：开箱对比测评模板，非本轮五类场景，未试跑。' },
  { id: 'alchaincyf/huashu-design:huashu-design', skill: 'huashu-design', repo: 'alchaincyf/huashu-design', commit: '186aea4961e30b8104580717fddaa034828336b8', upstream_path: 'SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '检视后淘汰：通用设计/HTML/PPT/动画工具（需 Node、浏览器等），非本轮五类创作场景。' },
  { id: 'Talen-Labs/viral-content-skill:viral-content-skill', skill: 'viral-content-skill', repo: 'Talen-Labs/viral-content-skill', commit: 'c97a2aed00bc6df857c3c5db4874530c40b8d4c0', upstream_path: 'SKILL.md', disposition: 'rejected', trialled: false, workflow: null, reason: '检视后淘汰：需工具怪付费 API 取社媒链接数据，非离线选题技能，未试跑。' },
];

export const REJECTED_REASONS = {
  metadata_triage: 'awesome-cn-creator-skills 目录中其余 47 条仅按 catalog 元数据（分类：media 数据抓取/导出、feishu 飞书协作、video 视频生成/混剪/配音、agent 通用 Agent/设计工具）初筛淘汰，未 clone、未试跑；可能漏掉适合的候选。',
};

export function summarise(trials) {
  const selected = CANDIDATES.filter((c) => c.disposition === 'selected');
  const rejected = CANDIDATES.filter((c) => c.disposition === 'rejected');
  return {
    selected_count: selected.length,
    rejected_count: rejected.length,
    trialled_count: trials.length,
    workflows_covered: [...new Set(trials.map((t) => t.workflow))],
    total_rework_before: trials.reduce((a, t) => a + t.rework_before, 0),
    total_rework_after: trials.reduce((a, t) => a + t.rework_after, 0),
    all_effective: trials.every((t) => t.effective),
  };
}
