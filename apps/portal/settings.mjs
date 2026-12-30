import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

export const PREFERENCES_SCHEMA = 'armywan.portal-preferences.v1';
export const PREFERENCES_FILE = 'config/portal-settings.yaml';
export const WORKER_POOLS_FILE = 'policies/worker-pools.yaml';
export const MAX_BRIEF_CHARS = 20000;

export const GOAL_OPTIONS = Object.freeze([
  { id: 'content_acquisition', label: '内容获客', hint: '先做能手工发布的内容，拿到真实反馈。' },
  { id: 'launch_offer', label: '发布新品或服务', hint: '把已有产品或服务讲清楚，让对的人看懂。' },
  { id: 'validate_market', label: '验证市场', hint: '用少量内容试探受众、卖点与表达方式。' },
  { id: 'personal_brand', label: '积累个人品牌', hint: '围绕专业能力与真实经验建立信任。' },
  { id: 'other', label: '其他目标', hint: '在每次的具体需求里说明。' },
]);

export const PLATFORM_OPTIONS = Object.freeze([
  { id: 'xiaohongshu', label: '小红书' },
  { id: 'douyin', label: '抖音' },
  { id: 'wechat', label: '微信公众号' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
]);

export const FORMAT_OPTIONS = Object.freeze([
  { id: 'short_video', label: '短视频 / 口播分镜' },
  { id: 'image_text', label: '图文 / 轮播' },
  { id: 'long_article', label: '长文章 / 推文' },
  { id: 'livestream_plan', label: '直播提纲' },
]);

export const TONE_OPTIONS = Object.freeze([
  { id: 'warm_practical', label: '温暖、实在、说人话' },
  { id: 'concise_direct', label: '简洁、直接、有重点' },
  { id: 'professional', label: '专业、克制、有依据' },
  { id: 'founder_voice', label: '创始人第一人称、真诚分享' },
]);

const EDITABLE_KEYS = [
  'address_as', 'workspace_label', 'default_goal', 'preferred_platforms',
  'preferred_formats', 'default_tone', 'cta_preference',
];
const ALLOWED_DOC_KEYS = ['schema', 'version', 'updated_at', ...EDITABLE_KEYS];
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export class PortalSettingsError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'PortalSettingsError';
    this.code = code;
    this.status = status;
  }
}

export function freshPreferences() {
  return {
    schema: PREFERENCES_SCHEMA,
    version: 1,
    updated_at: null,
    address_as: '老板',
    workspace_label: 'ArmyWan 军团',
    default_goal: 'content_acquisition',
    preferred_platforms: [],
    preferred_formats: ['short_video', 'image_text'],
    default_tone: 'warm_practical',
    cta_preference: '',
  };
}

export function preferencesPath(root) {
  return path.resolve(root, PREFERENCES_FILE);
}

function requireObject(value, message = '设置内容必须是一个 JSON 对象。') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new PortalSettingsError('PREFERENCES_INVALID', message);
  }
}

function trimText(value, field, label, { min, max }) {
  if (typeof value !== 'string') {
    throw new PortalSettingsError('PREFERENCES_INVALID', `${label}必须是文本。`);
  }
  const cleaned = value.trim();
  if (CONTROL_CHARS.test(cleaned)) {
    throw new PortalSettingsError('PREFERENCES_INVALID', `${label}不能包含换行或控制字符。`);
  }
  if (cleaned.length < min || cleaned.length > max) {
    throw new PortalSettingsError('PREFERENCES_INVALID', `${label}需要保留 ${min}–${max} 个字符。`);
  }
  return cleaned;
}

function pickIds(value, options, label) {
  if (!Array.isArray(value)) {
    throw new PortalSettingsError('PREFERENCES_INVALID', `${label}必须是列表。`);
  }
  const allowed = new Set(options.map((item) => item.id));
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string' || !allowed.has(item)) {
      throw new PortalSettingsError('PREFERENCES_INVALID', `${label}包含不认识的选项。`);
    }
    if (result.includes(item)) {
      throw new PortalSettingsError('PREFERENCES_INVALID', `${label}不能重复选择同一项。`);
    }
    result.push(item);
  }
  return result;
}

/** Validate only owner-editable fields. Server-managed metadata is rejected. */
export function validateEditablePreferences(input) {
  requireObject(input);
  const keys = Object.keys(input);
  const unknown = keys.filter((key) => !EDITABLE_KEYS.includes(key));
  if (unknown.length) {
    throw new PortalSettingsError('PREFERENCES_INVALID', `包含不可编辑的字段：${unknown.join('、')}。`);
  }
  const missing = EDITABLE_KEYS.filter((key) => !(key in input));
  if (missing.length) {
    throw new PortalSettingsError('PREFERENCES_INVALID', `缺少设置字段：${missing.join('、')}。`);
  }
  if (!GOAL_OPTIONS.some((item) => item.id === input.default_goal)) {
    throw new PortalSettingsError('PREFERENCES_INVALID', '默认目标不在支持范围内。');
  }
  if (!TONE_OPTIONS.some((item) => item.id === input.default_tone)) {
    throw new PortalSettingsError('PREFERENCES_INVALID', '默认语气不在支持范围内。');
  }
  return {
    address_as: trimText(input.address_as, 'address_as', '称呼', { min: 1, max: 16 }),
    workspace_label: trimText(input.workspace_label, 'workspace_label', '空间名称', { min: 1, max: 24 }),
    default_goal: input.default_goal,
    preferred_platforms: pickIds(input.preferred_platforms, PLATFORM_OPTIONS, '优先平台'),
    preferred_formats: pickIds(input.preferred_formats, FORMAT_OPTIONS, '产出形式'),
    default_tone: input.default_tone,
    cta_preference: trimText(input.cta_preference, 'cta_preference', '期望的下一步', { min: 0, max: 120 }),
  };
}

function editableFrom(full) {
  return Object.fromEntries(EDITABLE_KEYS.map((key) => [key, full[key]]));
}

function validateStoredPreferences(raw) {
  requireObject(raw, '本地设置文件的格式不正确。');
  const unknown = Object.keys(raw).filter((key) => !ALLOWED_DOC_KEYS.includes(key));
  if (unknown.length || raw.schema !== PREFERENCES_SCHEMA || raw.version !== 1) {
    throw new PortalSettingsError('PREFERENCES_INVALID', '本地设置文件的版本或字段不符合要求。');
  }
  const editable = validateEditablePreferences(editableFrom(raw));
  if (raw.updated_at !== null && (typeof raw.updated_at !== 'string' || Number.isNaN(Date.parse(raw.updated_at)))) {
    throw new PortalSettingsError('PREFERENCES_INVALID', '本地设置文件的更新时间无效。');
  }
  return { schema: PREFERENCES_SCHEMA, version: 1, updated_at: raw.updated_at, ...editable };
}

/** Read saved preferences; a missing file means built-in defaults. */
export function readPreferences(root) {
  const file = preferencesPath(root);
  if (!fs.existsSync(file)) return freshPreferences();
  let raw;
  try {
    raw = YAML.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new PortalSettingsError('PREFERENCES_INVALID', '本地设置文件不是有效的 YAML。');
  }
  return validateStoredPreferences(raw);
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, text, 'utf8');
    fs.renameSync(temp, file);
  } finally {
    try { fs.rmSync(temp, { force: true }); } catch { /* best-effort cleanup */ }
  }
}

export function updatePreferences(root, input, { now = new Date() } = {}) {
  const editable = validateEditablePreferences(input);
  const next = {
    schema: PREFERENCES_SCHEMA,
    version: 1,
    updated_at: now.toISOString(),
    ...editable,
  };
  const text = [
    '# ArmyWan 本地控制台偏好的唯一可写来源。',
    '# 这里只保存沟通偏好，不保存账号、API Key、Cookie 或平台凭据。',
    YAML.stringify(next, { lineWidth: 0 }),
  ].join('\n');
  atomicWrite(preferencesPath(root), text);
  return next;
}

export function labelFor(options, id) {
  return options.find((item) => item.id === id)?.label ?? id ?? '';
}

/** Append non-secret communication preferences to a manual brief. */
export function composeBrief(brief, preferences) {
  const base = typeof brief === 'string' ? brief.trim() : '';
  if (!base) throw new PortalSettingsError('BRIEF_REQUIRED', '先写下这轮想完成什么，再生成工作单。');
  const platforms = preferences.preferred_platforms.length
    ? preferences.preferred_platforms.map((id) => labelFor(PLATFORM_OPTIONS, id)).join('、')
    : '未指定，听管家建议';
  const formats = preferences.preferred_formats.length
    ? preferences.preferred_formats.map((id) => labelFor(FORMAT_OPTIONS, id)).join('、')
    : '未指定，听管家建议';
  const lines = [
    '',
    '---',
    '【来自军团控制台的工作偏好｜仅作沟通参考】',
    `称呼：${preferences.address_as}`,
    `这一阶段更想完成：${labelFor(GOAL_OPTIONS, preferences.default_goal)}`,
    `优先平台：${platforms}`,
    `产出形式：${formats}`,
    `表达语气：${labelFor(TONE_OPTIONS, preferences.default_tone)}`,
  ];
  if (preferences.cta_preference) lines.push(`希望读者下一步：${preferences.cta_preference}`);
  lines.push('说明：偏好不计为平台授权；系统仍不登录、不自动发布、不读取平台账号。');
  const text = `${base}\n${lines.join('\n')}`;
  if (text.length > MAX_BRIEF_CHARS) {
    throw new PortalSettingsError('BRIEF_TOO_LONG', `需求加上偏好合计不能超过 ${MAX_BRIEF_CHARS} 字，请精简这轮需求。`);
  }
  return text;
}

export const POOL_LIMITS = Object.freeze({
  concurrency: { min: 1, max: 16 },
  timeout_ms: { min: 1000, max: 600000 },
});

function requireIntegerInRange(value, field, limits) {
  if (!Number.isInteger(value) || value < limits.min || value > limits.max) {
    throw new PortalSettingsError('WORKER_POOLS_INVALID', `${field} 需要是 ${limits.min}–${limits.max} 的整数。`);
  }
  return value;
}

/** Change only concurrency and timeout for existing pools; circuit breakers stay untouched. */
export function updateWorkerPools(root, input) {
  if (!Array.isArray(input)) {
    throw new PortalSettingsError('WORKER_POOLS_INVALID', 'Worker 池设置必须是列表。');
  }
  const file = path.resolve(root, WORKER_POOLS_FILE);
  if (!fs.existsSync(file)) {
    throw new PortalSettingsError('WORKER_POOLS_UNAVAILABLE', '没有找到 policies/worker-pools.yaml。', 404);
  }
  let doc;
  try { doc = YAML.parseDocument(fs.readFileSync(file, 'utf8')); } catch {
    throw new PortalSettingsError('WORKER_POOLS_INVALID', 'worker-pools.yaml 无法解析。');
  }
  if (doc.errors.length) throw new PortalSettingsError('WORKER_POOLS_INVALID', 'worker-pools.yaml 格式无效。');
  const current = doc.toJS();
  const currentPools = Array.isArray(current.pools) ? current.pools : [];
  if (input.length !== currentPools.length) {
    throw new PortalSettingsError('WORKER_POOLS_INVALID', '只能修改已有 Worker 池，不能增删。');
  }
  const seen = new Set();
  for (const update of input) {
    if (!update || typeof update.name !== 'string' || seen.has(update.name)) {
      throw new PortalSettingsError('WORKER_POOLS_INVALID', 'Worker 池名称不能重复，也不能为空。');
    }
    seen.add(update.name);
    const index = currentPools.findIndex((pool) => pool.name === update.name);
    if (index < 0) throw new PortalSettingsError('WORKER_POOLS_INVALID', `不认识的 Worker 池：${update.name}`);
    const unknown = Object.keys(update).filter((key) => !['name', 'concurrency', 'timeout_ms'].includes(key));
    if (unknown.length) throw new PortalSettingsError('WORKER_POOLS_INVALID', `包含不可编辑的字段：${unknown.join('、')}。`);
    const concurrency = requireIntegerInRange(update.concurrency, '并发数', POOL_LIMITS.concurrency);
    const timeout = requireIntegerInRange(update.timeout_ms, '超时毫秒数', POOL_LIMITS.timeout_ms);
    doc.setIn(['pools', index, 'concurrency'], concurrency);
    doc.setIn(['pools', index, 'timeout_ms'], timeout);
  }
  for (const pool of currentPools) {
    if (!seen.has(pool.name)) throw new PortalSettingsError('WORKER_POOLS_INVALID', '需要提交所有现有 Worker 池，不能遗漏。');
  }
  const nextText = doc.toString({ lineWidth: 0 });
  const next = YAML.parse(nextText);
  input.forEach((update) => {
    const stored = next.pools.find((pool) => pool.name === update.name);
    if (!stored || stored.concurrency !== update.concurrency || stored.timeout_ms !== update.timeout_ms) {
      throw new PortalSettingsError('WORKER_POOLS_INVALID', '写回后的校验失败，未修改本地文件。', 500);
    }
  });
  atomicWrite(file, nextText.endsWith('\n') ? nextText : `${nextText}\n`);
  return next.pools;
}
