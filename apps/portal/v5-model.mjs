/**
 * ArmyWan-OS v5 Phase 2 — shared model for the dual-entry work-order desk.
 *
 * This module is pure data / pure functions: task families, the 35-preset
 * roster fallback (the authoritative copy is
 * integrations/dsh-armywan-v5/roster.json once v5-presets lands it), the plan
 * templates and the pricing rule ("registered price × calls, otherwise
 * freeze-and-ask").
 */

export const V5_SCHEMA = 'armywan.v5.work-order.v1';
export const V5_SETTINGS_SCHEMA = 'armywan.v5.settings.v1';
export const V5_LEGION_SCHEMA = 'armywan.v5.legion.v1';

/* ------------------------------------------------------------------ */
/* Nine generic task families                                          */
/* ------------------------------------------------------------------ */

export const TASK_FAMILIES = [
  { id: 'content', label: '内容生产', hint: '图文、视频、文案、脚本、封面', keywords: ['图文', '小红书', '视频', '文案', '脚本', '口播', '封面', '公众号', '种草', '标题', '短片', 'T1', 'T2', '海报'] },
  { id: 'research', label: '调研取证', hint: '竞品、用户、信源、数据核实', keywords: ['调研', '竞品', '取证', '访谈', '信源', '核实', '用户研究', '市场研究'] },
  { id: 'product_brand', label: '产品与品牌', hint: '卖点、定位、包装、品牌口径', keywords: ['产品', '品牌', '包装', '卖点', '定位', '新品', '品类'] },
  { id: 'finance', label: '经营财务', hint: '成本、报价、对账、利润', keywords: ['财务', '成本', '报价', '预算', '发票', '对账', '利润', '毛利', '记账'] },
  { id: 'ecommerce', label: '电商运营', hint: '店铺、详情页、上新、大促、差评', keywords: ['电商', '店铺', '详情页', '上新', '大促', '差评', '客服', '淘宝', '天猫', '抖音小店', '商品页'] },
  { id: 'acquisition', label: '获客增长', hint: '投放、线索、私域、转化', keywords: ['获客', '投放', '增长', '线索', '私域', '转化', '广告', '拉新'] },
  { id: 'delivery', label: '交付与验收', hint: '验收标准、复验、整改、归档', keywords: ['验收', '交付', '质检', '复验', '整改', '上线前', '终验'] },
  { id: 'engineering', label: '研发与自动化', hint: '工具、脚本、接口、页面、权限', keywords: ['研发', '代码', '自动化', '系统', '接口', '脚本工具', '页面开发', '权限', '程序', 'bug', '修复'] },
  { id: 'people', label: '人事与行政', hint: '招聘、入职、培训、绩效、排班', keywords: ['招聘', '人事', '行政', '入职', '培训', '绩效', '排班', '考勤', '岗位'] },
];

export function listFamilies() {
  return TASK_FAMILIES.map(({ id, label, hint }) => ({ id, label, hint }));
}

export function resolveFamily(raw, intent = '', title = '') {
  const value = String(raw ?? '').trim();
  if (value) {
    const byId = TASK_FAMILIES.find((f) => f.id === value.toLowerCase());
    if (byId) return byId;
    const byLabel = TASK_FAMILIES.find((f) => f.label === value || f.label.includes(value) || value.includes(f.label));
    if (byLabel) return byLabel;
    // Friendly alias: a value from the family's own keyword list ("图文种草" → 内容生产).
    if (value.length >= 2) {
      const byKeyword = TASK_FAMILIES.find((f) => f.keywords.some((k) => k.length >= 2 && (value.includes(k) || k.includes(value))));
      if (byKeyword) return byKeyword;
    }
    return null;
  }
  const haystack = `${title}\n${intent}`;
  let best = null;
  let bestScore = 0;
  for (const family of TASK_FAMILIES) {
    let score = 0;
    for (const kw of family.keywords) if (haystack.includes(kw)) score += 1;
    if (score > bestScore) { best = family; bestScore = score; }
  }
  return best ?? TASK_FAMILIES[0];
}

export function familyLabel(id) {
  return TASK_FAMILIES.find((f) => f.id === id)?.label ?? id;
}

/* ------------------------------------------------------------------ */
/* Optional desk fields (portal one-line input keeps only `intent`)    */
/* ------------------------------------------------------------------ */

export const OPTIONAL_FIELDS = [
  { key: 'product', label: '产品 / 对象' },
  { key: 'platform', label: '平台 / 渠道' },
  { key: 'deliverable', label: '期望交付' },
  { key: 'due', label: '期望时间' },
  { key: 'constraints', label: '约束 / 口径' },
  { key: 'reference', label: '参考 / 素材' },
  { key: 'founder_data_pack', label: '创始人数据包' },
  { key: 'founder_acceptance', label: '创始人验收' },
];

const FIELD_ALIASES = {
  product: 'product', 产品: 'product', 对象: 'product',
  platform: 'platform', 平台: 'platform', 渠道: 'platform',
  deliverable: 'deliverable', 期望交付: 'deliverable', 交付物: 'deliverable',
  due: 'due', 期望时间: 'due', 截止: 'due', deadline: 'due',
  constraints: 'constraints', 约束: 'constraints', 口径: 'constraints',
  reference: 'reference', 参考: 'reference', 素材: 'reference',
  founder_data_pack: 'founder_data_pack', founder_acceptance: 'founder_acceptance',
};

export function fieldLabel(key) {
  return OPTIONAL_FIELDS.find((f) => f.key === key)?.label ?? key;
}

/** Normalise the optional fields object (already validated by the API layer). */
export function normalizeFields(fields) {
  if (fields === undefined || fields === null) return [];
  if (Array.isArray(fields)) {
    return fields
      .filter((f) => f && typeof f === 'object' && typeof f.value === 'string' && f.value.trim())
      .map((f) => {
        const key = FIELD_ALIASES[String(f.key ?? f.label ?? '').trim()] ?? String(f.key ?? '').trim() ?? 'field';
        return { key, label: f.label && String(f.label).trim() || fieldLabel(key), value: f.value.trim() };
      });
  }
  if (typeof fields !== 'object') return [];
  return Object.entries(fields)
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
    .map(([rawKey, v]) => {
      const key = FIELD_ALIASES[rawKey] ?? rawKey;
      return { key, label: fieldLabel(key), value: String(v).trim() };
    });
}

/* ------------------------------------------------------------------ */
/* 35-preset roster fallback (same ids as the legacy profile snapshot) */
/* ------------------------------------------------------------------ */

const TEXT_MODEL = 'deepseek-v4.1-flash-1214';
const WRITE_MODEL = 'glm-5.3';
const VISION_MODEL = 'qwen3.8-flash';
const TEXT_PROVIDER = 'qwen-token-plan-cn';
const VISION_PROVIDER = 'qwen-token-plan-cn';

const SKILL = (name) => `skills/creator-selected/${name}`;
const PIPELINE = (name) => `skills/pipelines/${name}`;

const BASE_PRESETS = [
  ['ai-steward', '管家（AI Steward）', '管家', 'on_duty', WRITE_MODEL, [PIPELINE('director')], [], 'dispatcher'],
  ['digital-worker', '数字员工', '通用', 'sleeping', TEXT_MODEL, [], [], 'generalist'],
  ['dc-01', '人力经理（DC-01）', '人力与行政', 'sleeping', TEXT_MODEL, [], [], 'people'],
  ['dc-02', '产品经理（DC-02）', '产品', 'on_duty', TEXT_MODEL, [], [], 'product'],
  ['dc-03', '财务经理（DC-03）', '财务', 'sleeping', TEXT_MODEL, [], [], 'finance'],
  ['dc-04', '市场经理（DC-04）', '市场品牌', 'on_duty', TEXT_MODEL, [], [], 'marketing'],
  ['dc-05', '销售经理（DC-05）', '销售', 'sleeping', TEXT_MODEL, [], [], 'sales'],
  ['dc-06', '电商运营经理（DC-06）', '电商', 'sleeping', TEXT_MODEL, [], [], 'ecommerce'],
  ['dc-07', '供应链经理（DC-07）', '供应链', 'sleeping', TEXT_MODEL, [], [], 'supply'],
  ['dc-08', '售后经理（DC-08）', '售后', 'sleeping', TEXT_MODEL, [], [], 'service'],
  ['dc-09', '硬件研发经理（DC-09）', '硬件研发', 'sleeping', TEXT_MODEL, [], [], 'hardware'],
  ['dc-10', '研发经理（DC-10）', '研发', 'sleeping', TEXT_MODEL, [], ['codebase-memory'], 'engineering'],
  ['dc-12', '交付验收（DC-12）', '交付验收', 'on_duty', WRITE_MODEL, [], [], 'acceptance'],
  ['dc-13', '设计经理（DC-13）', '设计', 'sleeping', VISION_MODEL, [], [], 'design'],
  ['dc-14', '图像生成（DC-14）', '图像生成', 'sleeping', VISION_MODEL, [SKILL('bri-cover-generate')], [], 'image'],
  ['dc-15', '版式设计（DC-15）', '版式设计', 'sleeping', VISION_MODEL, [SKILL('bri-cover-generate'), SKILL('bri-chinese-typeset')], [], 'layout'],
  ['dc-16', '视频制作经理（DC-16）', '视频制作', 'on_duty', TEXT_MODEL, [], [], 'video'],
  ['dc-17', '款式设计（DC-17）', '款式设计', 'sleeping', VISION_MODEL, [], [], 'style'],
  ['dc-01-01', '体验评审（DC-01-01）', '体验评审', 'on_duty', TEXT_MODEL, [], [], 'review'],
  ['dc-02-01', '戒指产品策划（DC-02-01）', '产品', 'sleeping', TEXT_MODEL, [], [], 'product'],
  ['dc-02-02', '手串产品策划（DC-02-02）', '产品', 'sleeping', TEXT_MODEL, [], [], 'product'],
  ['dc-04-01', '竞品调研（DC-04-01）', '市场品牌', 'sleeping', TEXT_MODEL, [], ['agent-reach'], 'research'],
  ['dc-04-02', '页面设计（DC-04-02）', '市场品牌', 'sleeping', TEXT_MODEL, [SKILL('bri-chinese-typeset')], [], 'page-design'],
  ['dc-06-01', '店铺运营（DC-06-01）', '电商', 'sleeping', TEXT_MODEL, [], [], 'ecommerce'],
  ['dc-06-02', '内容排期（DC-06-02）', '电商', 'sleeping', TEXT_MODEL, [SKILL('viral-remake')], [], 'content-ops'],
  ['dc-06-03', '大促运营（DC-06-03）', '电商', 'sleeping', TEXT_MODEL, [], [], 'campaign'],
  ['dc-06-04', '差评归因（DC-06-04）', '电商', 'sleeping', TEXT_MODEL, [], [], 'qa'],
  ['dc-10-01', '权限管理（DC-10-01）', '研发', 'sleeping', TEXT_MODEL, [], ['codebase-memory'], 'security'],
  ['dc-10-02', '平台执行（DC-10-02）', '研发', 'sleeping', TEXT_MODEL, [], ['codebase-memory'], 'platform'],
  ['dc-10-03', '页面开发（DC-10-03）', '研发', 'sleeping', TEXT_MODEL, [], ['codebase-memory'], 'frontend'],
  ['dc-11', '演示设计（DC-11）', '演示设计', 'sleeping', TEXT_MODEL, [], [], 'deck'],
  ['dc-16-01', '视频编导（DC-16-01）', '视频制作', 'on_duty', WRITE_MODEL, [SKILL('hook-3s-script'), PIPELINE('shot-library'), PIPELINE('director')], ['openfilm'], 'director'],
  ['dc-16-02', '视觉制作（DC-16-02）', '视频制作', 'on_duty', VISION_MODEL, [SKILL('bri-cover-generate'), PIPELINE('shot-library')], ['openfilm'], 'visual'],
  ['dc-16-03', '声音字幕（DC-16-03）', '视频制作', 'on_duty', TEXT_MODEL, [SKILL('bri-video-srt')], [], 'audio'],
  ['dc-16-04', '成片质检（DC-16-04）', '视频制作', 'on_duty', TEXT_MODEL, [], ['openfilm'], 'qa'],
];

/** Presets that are "on duty by default" per requirements §4.4 (literal 10 ids). */
export const DEFAULT_ON_DUTY = ['ai-steward', 'dc-02', 'dc-04', 'dc-12', 'dc-16', 'dc-16-01', 'dc-16-02', 'dc-16-03', 'dc-16-04', 'dc-01-01'];

export function fallbackPresets() {
  return BASE_PRESETS.map(([id, name, group, duty, model, skills, mcp, board]) => ({
    id, name, group, duty, model, provider: model === VISION_MODEL ? VISION_PROVIDER : TEXT_PROVIDER,
    skills, mcp, board,
    role: null, profile: null, worker_pool: null,
    duty_source: 'apps/portal/v5-model.mjs 内置快照（rolster.json 未就绪时的兜底）',
  }));
}

/**
 * Load the 35-preset roster from v5-presets' generated artifact when present.
 * Returns { presets, source, on_duty } or null (caller falls back).
 */
export function presetsFromRoster(roster) {
  if (!roster || roster.preset_count !== 35 || !Array.isArray(roster.rows) || roster.rows.length !== 35) return null;
  const presets = roster.rows.map((row) => ({
    id: row.id,
    name: row.name ?? row.id,
    group: row.group ?? groupOf(row.id),
    duty: row.duty === 'on-duty' || row.duty === 'on_duty' ? 'on_duty' : 'sleeping',
    // The v3 roster describes a deterministic preset with a null model selector
    // pair ({provider:null, model:null}) or a plain null. Keep it null in the
    // portal so rendering never stringifies the pair to "[object Object]".
    model: row.model?.model ?? (typeof row.model === 'string' ? row.model : null),
    provider: row.model?.provider ?? null,
    skills: Array.isArray(row.skills) ? row.skills : [],
    mcp: Array.isArray(row.mcp) ? row.mcp : [],
    board: row.board ?? null,
    role: row.role ?? null,
    profile: row.profile ?? null,
    worker_pool: row.worker_pool ?? null,
    duty_source: 'integrations/dsh-armywan-v5/roster.json (v5-presets)',
  }));
  return { presets, source: 'integrations/dsh-armywan-v5/roster.json', generated_at: roster.generated_at ?? null, on_duty: roster.on_duty ?? presets.filter((p) => p.duty === 'on_duty').map((p) => p.id) };
}

function groupOf(id) {
  if (id === 'ai-steward') return '管家';
  if (id === 'digital-worker') return '通用';
  if (id === 'dc-01-01') return '体验评审';
  if (id === 'dc-11') return '演示设计';
  if (id === 'dc-12') return '交付验收';
  if (id === 'dc-13') return '设计';
  if (id === 'dc-14') return '图像生成';
  if (id === 'dc-15') return '版式设计';
  if (id === 'dc-16') return '视频制作';
  if (id === 'dc-17') return '款式设计';
  const parts = id.split('-');
  const groups = { '01': '人力与行政', '02': '产品', '03': '财务', '04': '市场品牌', '05': '销售', '06': '电商', '07': '供应链', '08': '售后', '09': '硬件研发', '10': '研发' };
  return groups[parts[1]] ?? '其他';
}

/* ------------------------------------------------------------------ */
/* Plan templates                                                      */
/* ------------------------------------------------------------------ */

const STEP_ESTIMATE_LOCAL = (basis) => ({ pricing: 'local', basis, min_cny: 0, max_cny: 0 });
const STEP_ESTIMATE_MODEL = (basis) => ({ pricing: 'unregistered', basis, min_cny: null, max_cny: null });

function step(id, title, purpose, owner, outputs, estimate, extra = {}) {
  return { id, title, purpose, owner, outputs, estimate, ...extra };
}

/**
 * Build the plan for one order. Every step names its owner from the roster;
 * a step owned by a sleeping preset carries needs_wake=True and must wait for
 * the founder's one-click wake approval before it can be worked on.
 */
export function buildPlan({ familyId, title, intent, fields = [] }) {
  const field = (key) => fields.find((f) => f.key === key)?.value ?? '';
  const hay = `${title}\n${intent}\n${field('platform')}\n${field('deliverable')}`;
  const isVideo = /视频|短片|口播|成片|T1|video|分镜/i.test(hay) && !/图文|小红书/.test(hay);
  const isGraphic = !isVideo;
  const graphicOwner = isVideo ? 'dc-16-01' : 'dc-04-02';
  let templateKey = familyId;
  let steps;

  if (familyId === 'content') {
    templateKey = isVideo ? 'content.video' : 'content.graphic';
    steps = [
      step('s1', '需求拆解与事实清单', '把一句话目标拆成受众、场景、必须遵守的口径，列出不能编造的事实清单。', 'ai-steward', '需求拆解 + 事实/假设清单', STEP_ESTIMATE_LOCAL('管家本地整理，无外部调用')),
      step('s2', isVideo ? '脚本 / 分镜起草' : '标题与正文起草', isVideo ? '按镜头写出口播/字幕脚本与分镜意图。' : '按平台语气起草标题、正文与话题标签。', 'dc-04', isVideo ? '脚本 + 分镜表' : '标题 + 正文 + 话题标签', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s3', isVideo ? '镜头与画面制作' : '视觉与版式制作', isVideo ? '按分镜制作/选取镜头，输出可拼接的成片素材。' : '封面 + 内页多图排版，输出可评审预览与拼版图。', graphicOwner, isVideo ? '分镜成片素材 + 封面' : '封面 + 内页多图 + 可评审预览', STEP_ESTIMATE_MODEL(isVideo ? '视觉/视频生成调用，价目未登记' : '图像/排版模型调用，价目未登记'), { variant: isVideo ? 'video' : 'graphic' }),
      step('s4', '合规预检与交付验收', '按 armywan-content-preflight 做 BLOCK/WARN 预检，核对事实标注与验收清单。', 'dc-12', '合规预检结论 + 验收单', STEP_ESTIMATE_LOCAL('本地规则预检与验收，无外部调用')),
    ];
  } else if (familyId === 'research') {
    steps = [
      step('s1', '研究问题与取证口径', '明确要回答的问题、信源等级与不得越过的推断边界。', 'dc-04', '研究问题清单 + 取证口径', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '竞品 / 信源取证', '按渠道只读取证，逐条保留出处与原始摘录。', 'dc-04-01', '取证记录表（含出处）', STEP_ESTIMATE_MODEL('Agent-Reach 只读取证 + 文本整理，价目未登记'), { mcp: ['agent-reach'] }),
      step('s3', '交叉核对与结论', '对照多个来源核对事实，标出未证实项。', 'dc-02', '结论摘要 + 未证实项', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s4', '证据归档与验收', '检查引用闭环与可复核性，归档证据。', 'dc-12', '证据包 + 验收单', STEP_ESTIMATE_LOCAL('本地验收')),
    ];
  } else if (familyId === 'product_brand') {
    steps = [
      step('s1', '产品事实与卖点清单', '只列可验证事实，未知项写未知。', 'dc-02', '产品事实表 + 卖点清单', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '品牌口径与表达', '给出对外可使用的统一口径与禁用表述。', 'dc-04', '品牌口径 + 话术卡', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s3', '物料 / 包装视觉', '将口径落到包装或主视觉草图。', 'dc-15', '包装/主视觉方案', STEP_ESTIMATE_MODEL('图像/排版模型调用，价目未登记')),
      step('s4', '体验评审与验收', '按体验与合规清单评审。', 'dc-01-01', '体验评审单 + 验收结论', STEP_ESTIMATE_LOCAL('本地评审')),
    ];
  } else if (familyId === 'finance') {
    steps = [
      step('s1', '口径与科目拆解', '对齐统计口径、币种与科目。', 'dc-03', '口径说明 + 科目表', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '数据整理与测算', '按口径测算并保留公式与来源。', 'dc-03', '测算表 + 公式说明', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s3', '复核与验收', '复核数字、口径与边界，不替财务背书。', 'dc-12', '复核意见 + 验收单', STEP_ESTIMATE_LOCAL('本地复核')),
      step('s4', '台账登记', '登记本次成本与花费（拿不到账单写未确认）。', 'ai-steward', '成本台账记录', STEP_ESTIMATE_LOCAL('本地台账')),
    ];
  } else if (familyId === 'ecommerce') {
    steps = [
      step('s1', '店铺 / 商品现状核对', '核对商品页现存信息、评价与类目约束。', 'dc-06', '现状核对表', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '运营方案与内容排期', '给出可执行的运营动作与排期。', 'dc-06', '运营方案 + 排期表', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s3', '页面 / 活动素材制作', '产出详情页或活动页面的可评审稿。', 'dc-04-02', '页面稿 + 预览', STEP_ESTIMATE_MODEL('图像/排版模型调用，价目未登记')),
      step('s4', '合规预检与验收', '检查广告法、绝对化用语与事实标注。', 'dc-12', '合规预检 + 验收单', STEP_ESTIMATE_LOCAL('本地规则预检')),
    ];
  } else if (familyId === 'acquisition') {
    steps = [
      step('s1', '目标人群与渠道假设', '列清人群、场景、渠道与验证指标。', 'dc-04', '人群/渠道假设表', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '投放 / 增长方案', '给出预算分配、素材组合与停投条件。', 'dc-05', '投放方案 + 指标口径', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s3', '素材制作', '产出投放所需主图/封面素材。', 'dc-14', '投放素材包', STEP_ESTIMATE_MODEL('图像生成调用，价目未登记')),
      step('s4', '口径复核与验收', '复核承诺、价格与合规风险。', 'dc-12', '合规意见 + 验收单', STEP_ESTIMATE_LOCAL('本地复核')),
    ];
  } else if (familyId === 'delivery') {
    steps = [
      step('s1', '验收标准与清单', '把“交付什么、怎样算过”写成可勾选清单。', 'dc-12', '验收清单', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '交付物核对 / 复验', '逐项核对实物与声明，记录证据位置。', 'dc-01-01', '复验记录', STEP_ESTIMATE_LOCAL('本地核对')),
      step('s3', '问题整改', '对不合格项给出整改结果或说明。', 'dc-16-04', '整改记录 + 复检结论', STEP_ESTIMATE_MODEL('文本/视觉复核调用，价目未登记')),
      step('s4', '验收结论归档', '出具验收结论并归档。', 'dc-12', '验收结论 + 归档索引', STEP_ESTIMATE_LOCAL('本地归档')),
    ];
  } else if (familyId === 'engineering') {
    steps = [
      step('s1', '需求与约束梳理', '明确输入输出、边界、不得改动的范围。', 'dc-10', '需求/约束说明', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '实现 / 自动化脚本', '按约束实现并保留可复跑命令。', 'dc-10', '实现代码 + 运行说明', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记'), { mcp: ['codebase-memory'] }),
      step('s3', '测试与回归', '运行相关测试并记录结果，不破坏既有行为。', 'dc-12', '测试记录 + 回归结果', STEP_ESTIMATE_LOCAL('本地测试')),
      step('s4', '交付说明与验收', '写清变更范围、回滚方式与未验证项。', 'dc-12', '交付说明 + 验收单', STEP_ESTIMATE_LOCAL('本地整理')),
    ];
  } else {
    steps = [
      step('s1', '岗位 / 需求澄清', '明确岗位、对象、流程与合规边界。', 'dc-01', '需求澄清表', STEP_ESTIMATE_LOCAL('本地整理')),
      step('s2', '方案起草', '起草流程/文档/沟通方案。', 'dc-01', '方案文档', STEP_ESTIMATE_MODEL('文本模型调用，价目未登记')),
      step('s3', '口径与合规复核', '复核劳动用工、隐私与措辞风险。', 'dc-12', '复核意见', STEP_ESTIMATE_LOCAL('本地复核')),
      step('s4', '归档与验收', '归档文档并给出验收结论。', 'ai-steward', '归档索引 + 验收单', STEP_ESTIMATE_LOCAL('本地归档')),
    ];
  }

  return { template: templateKey, steps, isVideo, isGraphic };
}

/* ------------------------------------------------------------------ */
/* Cost estimation                                                     */
/* ------------------------------------------------------------------ */

/**
 * Price rule: registered price × calls, else "unregistered -> freeze & ask".
 * No model-call price is registered in Phase 2, so any step that calls a model
 * carries pricing='unregistered' and the order's budget must be approved by
 * the founder before work can start.
 */
export function estimateBudget(steps, capCny) {
  const registered = steps.filter((s) => s.estimate?.pricing !== 'unregistered');
  const unpriced = steps.filter((s) => s.estimate?.pricing === 'unregistered');
  const knownMin = registered.reduce((n, s) => n + (s.estimate.min_cny ?? 0), 0);
  const knownMax = registered.reduce((n, s) => n + (s.estimate.max_cny ?? 0), 0);
  const cap = Number(capCny);
  const overCap = knownMax > cap;
  const needsApproval = unpriced.length > 0 || overCap;
  return {
    currency: 'CNY',
    cap_cny: cap,
    estimate: {
      known_min_cny: round2(knownMin),
      known_max_cny: round2(knownMax),
      unpriced_steps: unpriced.map((s) => s.id),
      unpriced_count: unpriced.length,
      pricing: unpriced.length ? (registered.length ? 'partial' : 'unregistered') : 'registered',
      basis: '登记价 × 调用次数；未登记价目不计入估算，须先批准再执行（不许先花后报）',
    },
    approved: false,
    approval: null,
    actual: { cny: null, status: 'unconfirmed', note: '未确认：尚无实际账单登记', recorded_at: null, entries: 0 },
    frozen: needsApproval,
    status: needsApproval ? 'awaiting_approval' : 'clear',
    reason: needsApproval
      ? (unpriced.length ? `${unpriced.length} 个步骤的模型调用价目未登记，按规则冻结待批` : '估算上限超出单笔预算上限，需批准')
      : '全部步骤为本地处理或已登记价目，且在上限内',
  };
}

function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

export function defaultSettings({ perOrderCapCny = 20 } = {}) {
  return {
    schema: V5_SETTINGS_SCHEMA,
    budget: {
      currency: 'CNY',
      per_order_cap_cny: perOrderCapCny,
      warning_ratio: 0.8,
      unpriced_policy: 'freeze_awaiting_approval',
      note: '无价目登记默认冻结待批；单笔上限内的未定价步骤在批准计划时一并批准。',
    },
    ui: {
      guidance: '界面设置请优先用 DSH 的 ui-settings 技能/设置页完成（主题、字号、窗口布局），本页只保存管家的工作偏好，不覆盖 DSH 外观设置。',
      desk_density: 'comfortable',
      show_optional_fields: true,
      default_family: 'auto',
      saved_at: null,
    },
    updated_at: null,
  };
}
