/**
 * ArmyWan-OS v5 Phase 2 — one shared work-order store for both entrances.
 *
 *   Portal desk  (POST /api/work-orders)  ─┐
 *                                           ├─▶ var/v5/orders/<id>.json
 *   Steward CLI  (apps/steward/v5-chat.mjs) ─┘
 *
 * The steward view (GET /api/v5/steward/state, /steward#<id>) and the portal
 * task page (GET /api/v5/orders/<id>, /#task/<id>) read the very same file, so
 * the order id is the single handle in both directions.
 *
 * State machine (happy path):
 *   awaiting_plan_approval → (founder approves plan+budget) → in_progress
 *     ↳ awaiting_wake (if a step is owned by a sleeping preset; resolved by a
 *       founder-approved wake) → in_progress
 *   in_progress → (steward delivers all steps) → awaiting_acceptance
 *   awaiting_acceptance → (founder annotates) → changes_requested
 *   changes_requested → (steward revises, v2) → awaiting_acceptance
 *   awaiting_acceptance → (founder accepts) → completed
 *   blocked (steward block / actual cost over cap) → resumed after resolution
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import {
  V5_SCHEMA, V5_SETTINGS_SCHEMA, TASK_FAMILIES, OPTIONAL_FIELDS, DEFAULT_ON_DUTY,
  buildPlan, estimateBudget, defaultSettings, resolveFamily, normalizeFields, listFamilies,
} from './v5-model.mjs';
import { createLegion } from './v5-legion.mjs';
import { getCapabilityStatuses } from './v5-capabilities.mjs';
import { V5Error, v5BadRequest, v5NotFound, v5Conflict } from './v5-errors.mjs';

const SOURCE_LABELS = { portal: '门户工作台', chat: '管家对话' };
const STATUS_LABELS = {
  awaiting_plan_approval: '待你批准计划与预算',
  awaiting_wake: '待唤醒休眠岗位',
  in_progress: '执行中',
  blocked: '已阻塞',
  awaiting_acceptance: '待你验收',
  changes_requested: '已批注 · 待修订',
  completed: '已完成 · 已验收',
  cancelled: '已撤回',
  plan_rejected: '计划被退回',
};
const KIND_BY_EXT = {
  '.md': 'markdown', '.markdown': 'markdown', '.txt': 'text', '.html': 'html', '.htm': 'html',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image', '.svg': 'image',
  '.pdf': 'pdf', '.json': 'json', '.csv': 'table', '.xlsx': 'table', '.xls': 'table',
};
const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };
const MAX_ARTIFACT_BYTES = 30 * 1024 * 1024;

function nowIso(now) { return now().toISOString(); }
function pad(n, w = 2) { return String(n).padStart(w, '0'); }
function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function safeFile(name) {
  const base = String(name ?? 'artifact').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'artifact';
  return base.slice(0, 120);
}
function shortId(bytes = 3) { return randomBytes(bytes).toString('hex'); }

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

function clip(text, max) { const s = String(text ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max)}…` : s; }

export function createV5Store({
  root,
  dir,
  now = () => new Date(),
  legion = null,
  capabilityDetector = null,
} = {}) {
  if (!root) throw new Error('V5_STORE_ROOT_REQUIRED');
  const baseDir = dir ?? path.join(root, 'var', 'v5');
  const ordersDir = path.join(baseDir, 'orders');
  const artifactsDir = path.join(baseDir, 'artifacts');
  const settingsFile = path.join(baseDir, 'settings.json');
  const settingsLedgerFile = path.join(baseDir, 'settings-ledger.jsonl');
  fs.mkdirSync(ordersDir, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });

  const legionApi = legion ?? createLegion({ root, dir: baseDir, now });
  let capabilityCache = null;
  let capabilityCacheAt = 0;

  /* ---------------- settings ---------------- */

  function normalizeSettings(saved) {
    const base = defaultSettings();
    if (!saved || saved.schema !== V5_SETTINGS_SCHEMA) return base;
    return {
      schema: V5_SETTINGS_SCHEMA,
      budget: { ...base.budget, ...(saved.budget ?? {}) },
      ui: { ...base.ui, ...(saved.ui ?? {}) },
      updated_at: saved.updated_at ?? null,
    };
  }
  function readSettings() { return normalizeSettings(readJson(settingsFile)); }

  function validateSettingsPatch(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw v5BadRequest('INVALID_SETTINGS', '设置内容必须是一个对象。');
    const allowed = new Set(['budget', 'ui', 'schema']);
    for (const key of Object.keys(body)) if (!allowed.has(key)) throw v5BadRequest('INVALID_SETTINGS_FIELD', `不支持的设置字段：${key}`);
    const patch = {};
    if (body.budget !== undefined) {
      if (!body.budget || typeof body.budget !== 'object' || Array.isArray(body.budget)) throw v5BadRequest('INVALID_SETTINGS', 'budget 必须是对象。');
      for (const key of Object.keys(body.budget)) {
        if (!['per_order_cap_cny', 'warning_ratio'].includes(key)) throw v5BadRequest('INVALID_SETTINGS_FIELD', `不支持的预算字段：${key}`);
      }
      patch.budget = {};
      if (body.budget.per_order_cap_cny !== undefined) {
        const cap = Number(body.budget.per_order_cap_cny);
        if (!Number.isFinite(cap) || cap < 0 || cap > 100000) throw v5BadRequest('INVALID_BUDGET_CAP', '单笔预算上限必须是 0–100000 之间的数字（CNY）。');
        patch.budget.per_order_cap_cny = round2(cap);
      }
      if (body.budget.warning_ratio !== undefined) {
        const ratio = Number(body.budget.warning_ratio);
        if (!Number.isFinite(ratio) || ratio < 0.1 || ratio > 1) throw v5BadRequest('INVALID_WARNING_RATIO', '预警线必须在 0.1–1 之间。');
        patch.budget.warning_ratio = ratio;
      }
    }
    if (body.ui !== undefined) {
      if (!body.ui || typeof body.ui !== 'object' || Array.isArray(body.ui)) throw v5BadRequest('INVALID_SETTINGS', 'ui 必须是对象。');
      for (const key of Object.keys(body.ui)) {
        if (!['guidance', 'desk_density', 'show_optional_fields', 'default_family'].includes(key)) throw v5BadRequest('INVALID_SETTINGS_FIELD', `不支持的界面设置字段：${key}`);
      }
      patch.ui = {};
      if (body.ui.guidance !== undefined) {
        const g = String(body.ui.guidance ?? '').trim();
        if (g.length < 4 || g.length > 600) throw v5BadRequest('INVALID_UI_GUIDANCE', 'ui-settings 指引需为 4–600 字。');
        patch.ui.guidance = g;
      }
      if (body.ui.desk_density !== undefined) {
        if (!['comfortable', 'compact'].includes(body.ui.desk_density)) throw v5BadRequest('INVALID_DENSITY', 'desk_density 只能是 comfortable 或 compact。');
        patch.ui.desk_density = body.ui.desk_density;
      }
      if (body.ui.show_optional_fields !== undefined) {
        if (typeof body.ui.show_optional_fields !== 'boolean') throw v5BadRequest('INVALID_SHOW_OPTIONAL', 'show_optional_fields 必须是布尔值。');
        patch.ui.show_optional_fields = body.ui.show_optional_fields;
      }
      if (body.ui.default_family !== undefined) {
        if (body.ui.default_family !== 'auto' && !TASK_FAMILIES.some((f) => f.id === body.ui.default_family)) throw v5BadRequest('INVALID_DEFAULT_FAMILY', 'default_family 必须是 auto 或九个任务族之一。');
        patch.ui.default_family = body.ui.default_family;
      }
    }
    return patch;
  }

  function updateSettings(body, { by = 'founder' } = {}) {
    const patch = validateSettingsPatch(body);
    const t = nowIso(now);
    const current = readSettings();
    const next = normalizeSettings({
      ...current,
      budget: { ...current.budget, ...(patch.budget ?? {}) },
      ui: { ...current.ui, ...(patch.ui ?? {}), ...(patch.ui ? { saved_at: t } : {}) },
      updated_at: t,
    });
    writeJsonAtomic(settingsFile, next);
    appendJsonl(settingsLedgerFile, { at: t, by, action: 'update', patch });
    return settingsState();
  }

  function resetSettings({ confirmed, by = 'founder' } = {}) {
    if (confirmed !== true) throw v5BadRequest('RESET_CONFIRMATION_REQUIRED', '恢复默认设置需要二次确认（confirmed=true）。');
    const t = nowIso(now);
    const next = defaultSettings();
    next.updated_at = t;
    writeJsonAtomic(settingsFile, next);
    appendJsonl(settingsLedgerFile, { at: t, by, action: 'reset' });
    return settingsState();
  }

  function appendJsonl(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(value)}\n`, 'utf8');
  }

  function capabilities(force = false) {
    const t = Date.now();
    if (!force && capabilityCache && t - capabilityCacheAt < 4000) return capabilityCache;
    const detector = capabilityDetector ?? getCapabilityStatuses;
    let result;
    try { result = detector({ root }); } catch (error) { result = { items: [], error: String(error?.message ?? error) }; }
    capabilityCache = result;
    capabilityCacheAt = t;
    return result;
  }

  function settingsState() {
    const settings = readSettings();
    const caps = capabilities();
    const orders = listOrders().map(decorate);
    const actualTotal = round2(orders.reduce((n, o) => n + (typeof o.budget?.actual?.cny === 'number' ? o.budget.actual.cny : 0), 0));
    return {
      settings,
      defaults: defaultSettings(),
      families: listFamilies(),
      optional_fields: OPTIONAL_FIELDS,
      model_bindings: modelBindings(),
      mcp: caps,
      guidance: {
        ui_settings: '界面外观（主题、字号、窗口布局）请使用 DSH 的 ui-settings 技能；本页的「界面」只保存管家工作台偏好（密度/可选字段/默认任务族），不会覆盖 DSH 外观。',
        text: settings.ui.guidance,
      },
      budget_usage: {
        currency: 'CNY',
        open_orders: orders.filter((o) => !['completed', 'cancelled', 'plan_rejected'].includes(o.status)).length,
        completed_orders: orders.filter((o) => o.status === 'completed').length,
        actual_cny_total: actualTotal,
        per_order_cap_cny: settings.budget.per_order_cap_cny,
        note: '预算上限按单笔生效；无价目登记的步骤在批准计划时由你一并批准（或冻结待批）。',
      },
      ledger_file: path.relative(root, settingsLedgerFile).replace(/\\/g, '/'),
    };
  }

  function modelBindings() {
    const presets = legionApi.presets();
    const byModel = new Map();
    for (const p of presets) {
      // Deterministic presets (for example dc-12) have no model binding at
      // all; they are not a "未绑定" model group. Keep model_bindings.groups
      // to actual model names.
      if (p.model == null) continue;
      const key = p.model ?? '未绑定';
      if (!byModel.has(key)) byModel.set(key, { model: key, provider: p.provider ?? null, presets: [], vision: [], writing: [] });
      const row = byModel.get(key);
      row.presets.push(p.id);
    }
    return {
      source: legionApi.roster().source,
      text: { model: 'deepseek-v4.1-flash-1214', label: '文本主力', note: '多数岗位的默认文本模型' },
      vision: { model: 'qwen3.8-flash', label: '视觉 / 审图', note: '设计、图像、版式与审图岗位' },
      writing: { model: 'glm-5.3', label: '高阶写作与验收', note: '管家、交付验收、视频编导' },
      groups: [...byModel.values()],
      configured_note: '此处显示 roster 绑定（读取 integrations/dsh-armywan-v5/roster.json）；实际可用性以 DSH 设置页与 /api/state.models 为准，本页不写入凭据。',
    };
  }

  /* ---------------- low-level order IO ---------------- */

  function orderFile(id) { return path.join(ordersDir, `${id}.json`); }

  function newOrderId(date) {
    const y = date.getFullYear(); const m = pad(date.getMonth() + 1); const d = pad(date.getDate());
    const hh = pad(date.getHours()); const mm = pad(date.getMinutes()); const ss = pad(date.getSeconds());
    for (let i = 0; i < 20; i += 1) {
      const id = `V5-${y}${m}${d}-${hh}${mm}${ss}-${shortId(3)}`;
      if (!fs.existsSync(orderFile(id))) return id;
    }
    throw new Error('V5_ORDER_ID_COLLISION');
  }

  function loadOrder(id) {
    if (!/^V5-\d{8}-\d{6}-[a-f0-9]{6}$/.test(String(id ?? ''))) throw v5NotFound('工单号格式不正确，没有找到这张工单。');
    const order = readJson(orderFile(id));
    if (!order) throw v5NotFound(`没有找到这张工单：${id}`);
    return order;
  }

  function saveOrder(order) {
    order.updated_at = nowIso(now);
    writeJsonAtomic(orderFile(order.id), order);
    return order;
  }

  function listOrders() {
    let names = [];
    try { names = fs.readdirSync(ordersDir).filter((n) => /^V5-.*\.json$/.test(n)); } catch { return []; }
    const rows = [];
    for (const name of names) {
      const o = readJson(path.join(ordersDir, name));
      if (o && o.schema === V5_SCHEMA) rows.push(o);
    }
    return rows.sort((a, b) => String(b.updated_at ?? b.created_at).localeCompare(String(a.updated_at ?? a.created_at)));
  }

  function pushActivity(order, type, text, actor = 'system', data = undefined) {
    const entry = { at: nowIso(now), actor, type, text };
    if (data !== undefined) entry.data = data;
    order.activity.push(entry);
    return entry;
  }

  /* ---------------- derived views ---------------- */

  function openAnnotations(order) {
    return (order.review?.annotations ?? []).filter((a) => a.state === 'open');
  }
  function unresolvedBlockers(order) {
    return (order.blockers ?? []).filter((b) => !b.resolved);
  }
  function nextAction(order) {
    const open = openAnnotations(order).length;
    switch (order.status) {
      case 'awaiting_plan_approval':
        return {
          owner: 'founder', label: '批准计划与预算', href: `#task/${order.id}`,
          hint: order.budget.estimate.unpriced_count > 0
            ? `${order.budget.estimate.unpriced_count} 个步骤的模型调用价目未登记（${order.budget.reason}）`
            : '核对计划与估算区间，点批准后管家才开工',
        };
      case 'awaiting_wake': {
        const names = unresolvedBlockers(order).filter((b) => b.preset_id).map((b) => b.preset_name ?? b.preset_id);
        return { owner: 'founder', label: `去军团唤醒 ${names.join('、')}`, hint: '休眠岗位要你点一次确认唤醒，记台账后才可执行', href: '#legion' };
      }
      case 'in_progress': {
        const active = order.plan.steps.find((s) => s.state === 'in_progress');
        return { owner: 'steward', label: active ? `管家执行中：${active.title}` : '管家执行中', hint: '等待 steward 交付物；交付后这里会出现待验收版本' };
      }
      case 'awaiting_acceptance':
        return { owner: 'founder', label: `验收 v${order.current_version}`, href: `#task/${order.id}`, hint: open ? `还有 ${open} 条批注未修订` : '看交付物 / 留批注，满意后点验收；有批注则管家修订 v2' };
      case 'changes_requested':
        return { owner: 'steward', label: `管家按批注修订 v${order.current_version + 1}`, hint: `已留 ${open} 条批注，等待管家按批注修订并提交新版本` };
      case 'blocked': {
        const b = unresolvedBlockers(order)[0];
        return { owner: 'founder', label: '处理阻塞', hint: b ? b.what : '有未解决的阻塞项', href: `#task/${order.id}` };
      }
      case 'completed':
        return { owner: 'none', label: '已完成 · 已验收', hint: `验收版本 v${order.review?.accepted?.version ?? order.current_version}` };
      default:
        return { owner: 'none', label: STATUS_LABELS[order.status] ?? order.status, hint: '' };
    }
  }

  function availableActions(order) {
    const open = openAnnotations(order).length;
    const blockers = unresolvedBlockers(order);
    return {
      approve_plan: order.status === 'awaiting_plan_approval',
      annotate: ['awaiting_acceptance', 'changes_requested'].includes(order.status) && Boolean(order.review),
      accept: order.status === 'awaiting_acceptance' && Boolean(order.review) && open === 0,
      resolve_budget: order.status === 'blocked' && blockers.some((b) => b.type === 'budget'),
      unblock: order.status === 'blocked' && blockers.some((b) => b.type === 'steward'),
      record_cost: !['completed', 'cancelled', 'plan_rejected'].includes(order.status) && Boolean(order.budget?.approved),
    };
  }

  function decorate(order) {
    const o = clone(order);
    const open = openAnnotations(o).length;
    o.display = {
      source_label: SOURCE_LABELS[o.source] ?? o.source,
      family_label: listFamilies().find((f) => f.id === o.task_family)?.label ?? o.task_family,
      status_label: STATUS_LABELS[o.status] ?? o.status,
    };
    o.next_action = nextAction(o);
    o.available_actions = availableActions(o);
    o.views = views(o.id);
    o.counts = {
      steps_done: o.plan.steps.filter((s) => s.state === 'done').length,
      steps_total: o.plan.steps.length,
      artifacts: o.artifacts.length,
      open_annotations: open,
      annotations: (o.review?.annotations ?? []).length,
      wake_needed: o.plan.steps.filter((s) => s.needs_wake && s.state !== 'done').map((s) => s.owner_preset).filter((v, i, a) => a.indexOf(v) === i),
    };
    return o;
  }

  function views(id) {
    return {
      order_id: id,
      same_order_id: true,
      same_store: true,
      portal: `/#task/${id}`,
      steward: `/steward#${id}`,
      portal_api: `/api/v5/orders/${id}`,
      steward_api: '/api/v5/steward/state',
    };
  }

  function getOrderView(id) {
    const order = loadOrder(id);
    const decorated = decorate(order);
    return { order: decorated, views: views(id) };
  }

  /* ---------------- create ---------------- */

  function normalizeCreate(body, defaultSource = 'portal') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw v5BadRequest('INVALID_REQUEST', '请求内容必须是一个对象。');
    const allowed = new Set(['intent', 'title', 'task_family', 'fields', 'source', 'quick', 'notes']);
    for (const key of Object.keys(body)) if (!allowed.has(key)) throw v5BadRequest('INVALID_REQUEST', `v5 工单接口不接受字段：${key}（可用：intent、title、task_family、fields、source）`);
    const intent = String(body.intent ?? '').trim();
    if (intent.length < 4) throw v5BadRequest('INTENT_REQUIRED', '请用一句话说清你要什么（至少 4 个字）。');
    if (intent.length > 2000) throw v5BadRequest('INTENT_TOO_LONG', '一句话需求最多 2000 字，详细附件请留给交付步骤。');
    const titleRaw = String(body.title ?? '').trim();
    if (titleRaw.length > 120) throw v5BadRequest('TITLE_TOO_LONG', '标题最多 120 字。');
    const title = titleRaw || clip(intent, 38);
    let source = body.source === undefined || body.source === null || body.source === '' ? defaultSource : String(body.source);
    if (source === 'steward') source = 'chat'; // legacy alias: chat is the canonical value per requirements §4.1
    if (!['portal', 'chat'].includes(source)) throw v5BadRequest('INVALID_SOURCE', 'source 只能是 portal 或 chat（管家对话）。');
    const family = resolveFamily(body.task_family, intent, title);
    if (!family) throw v5BadRequest('UNKNOWN_TASK_FAMILY', 'task_family 不在九个通用任务族里（可留空自动判断或传中文名/英文 id）。', { families: listFamilies() });

    let fields = [];
    if (body.fields !== undefined && body.fields !== null) {
      if (typeof body.fields !== 'object' || Array.isArray(body.fields)) throw v5BadRequest('INVALID_FIELDS', 'fields 必须是 {字段: 值} 对象。');
      const entries = Object.entries(body.fields);
      if (entries.length > 24) throw v5BadRequest('TOO_MANY_FIELDS', '可选字段最多 24 个。');
      const clean = {};
      for (const [k, v] of entries) {
        if (!k || k.length > 60) throw v5BadRequest('INVALID_FIELD_KEY', '字段名需为 1–60 个字符。');
        if (v === null || v === undefined) continue;
        if (typeof v === 'object') throw v5BadRequest('INVALID_FIELD_VALUE', `字段 ${k} 的值必须是字符串、数字或布尔值。`);
        const s = String(v).trim();
        if (!s) continue;
        if (s.length > 1000) throw v5BadRequest('FIELD_TOO_LONG', `字段 ${k} 的值最多 1000 字。`);
        clean[k] = s;
      }
      fields = normalizeFields(clean);
    }
    return { intent, title, source, family, fields };
  }

  function createOrder(body, { defaultSource = 'portal', by = null } = {}) {
    const input = normalizeCreate(body, defaultSource);
    const t = nowIso(now);
    const id = newOrderId(now());
    const planRaw = buildPlan({ familyId: input.family.id, title: input.title, intent: input.intent, fields: input.fields });
    const presetCache = new Map(legionApi.presets().map((p) => [p.id, p]));

    const steps = planRaw.steps.map((s) => {
      const preset = presetCache.get(s.owner);
      const dutyNow = preset?.duty === 'on_duty';
      const etaMin = s.estimate.pricing === 'local' ? 4 : 12;
      const etaMax = s.estimate.pricing === 'local' ? 8 : 25;
      return {
        id: s.id,
        title: s.title,
        purpose: s.purpose,
        outputs: s.outputs,
        owner_preset: s.owner,
        owner_name: preset?.name ?? s.owner,
        owner_group: preset?.group ?? null,
        owner_model: preset?.model ?? null,
        variant: s.variant ?? null,
        mcp: s.mcp ?? [],
        on_duty_now: dutyNow,
        needs_wake: !dutyNow,
        estimate: {
          pricing: s.estimate.pricing,
          basis: s.estimate.basis,
          min_cny: s.estimate.min_cny,
          max_cny: s.estimate.max_cny,
          calls: s.estimate.pricing === 'local' ? '0 次外部调用' : '≥1 次模型调用（次数待执行时登记）',
        },
        state: 'pending',
        started_at: null,
        completed_at: null,
        deliverable_ids: [],
        deliverable_version: null,
        eta_minutes: { min: etaMin, max: etaMax },
        note: null,
      };
    });

    const settings = readSettings();
    const budget = estimateBudget(steps, settings.budget.per_order_cap_cny);
    budget.requested_at = t;

    const wakeNeeded = [];
    for (const s of steps) {
      if (s.needs_wake && !wakeNeeded.some((w) => w.preset_id === s.owner_preset)) {
        wakeNeeded.push({ preset_id: s.owner_preset, preset_name: s.owner_name, for_step: s.id, step_title: s.title });
      }
    }

    const order = {
      schema: V5_SCHEMA,
      id,
      short_code: id.slice(-6),
      source: input.source,
      created_at: t,
      updated_at: t,
      closed_at: null,
      status: 'awaiting_plan_approval',
      title: input.title,
      intent: input.intent,
      task_family: input.family.id,
      task_family_label: input.family.label,
      family_detected: !body.task_family,
      fields: input.fields,
      plan: {
        template: planRaw.template,
        generated_at: t,
        generated_by: 'steward-desk (规则计划，v5 Phase 2)',
        basis: `任务族「${input.family.label}」· 模板 ${planRaw.template} · ${steps.length} 步；审批前可看全部步骤与验收标准`,
        steps,
        eta: {
          min_minutes: steps.reduce((n, s) => n + s.eta_minutes.min, 0),
          max_minutes: steps.reduce((n, s) => n + s.eta_minutes.max, 0),
          basis: '按步骤类型粗估，不是承诺；实际用时在验收后记录',
        },
        approved: false,
        approved_at: null,
        approved_by: null,
      },
      budget,
      approvals: [{
        id: `AP-${shortId(3)}`,
        type: 'plan_budget',
        status: 'pending',
        title: '批准计划与预算',
        requested_at: t,
        requested_by: 'steward',
        decided_at: null,
        decided_by: null,
        detail: {
          budget_status: budget.status,
          unpriced_count: budget.estimate.unpriced_count,
          known_max_cny: budget.estimate.known_max_cny,
          cap_cny: budget.cap_cny,
          wake_needed: wakeNeeded,
        },
      }],
      wake_needed: wakeNeeded,
      blockers: [],
      artifacts: [],
      review: null,
      current_version: 0,
      timing: {
        created_at: t, approved_at: null, first_delivery_at: null, accepted_at: null,
        plan_minutes: { min: steps.reduce((n, s) => n + s.eta_minutes.min, 0), max: steps.reduce((n, s) => n + s.eta_minutes.max, 0) },
        actual_minutes: null,
      },
      activity: [],
      delivery_note: null,
      cost_entries: [],
      source_detail: { created_via: input.source === 'portal' ? 'POST /api/v5/orders' : 'POST /api/v5/steward/orders | apps/steward/v5-chat.mjs' },
    };
    if (input.source === 'portal') order.source_detail.entrance = '门户工作台首页一句话工作台';
    else order.source_detail.entrance = '管家对话（/steward 或 apps/steward/v5-chat.mjs）';

    pushActivity(order, 'order.created', `${SOURCE_LABELS[input.source]} 创建工单：${clip(input.title, 40)}（任务族：${input.family.label}）`, input.source === 'portal' ? 'founder' : 'steward', { source: input.source });
    pushActivity(order, 'plan.generated', `管家拟了 ${steps.length} 步计划，粗估 ${order.plan.eta.min_minutes}–${order.plan.eta.max_minutes} 分钟；预算${budget.frozen ? '冻结待批' : '在上限内'}。`, 'steward');
    if (wakeNeeded.length) pushActivity(order, 'wake.needed', `${wakeNeeded.map((w) => `${w.preset_name}（${w.preset_id}）`).join('、')} 当前休眠；批准计划后需你确认唤醒。`, 'steward');

    saveOrder(order);
    return getOrderView(id);
  }

  /* ---------------- founder: approve plan / budget ---------------- */

  function findOrderByApproval(order, approvalId) { return (order.approvals ?? []).find((a) => a.id === approvalId); }

  function approvePlan(orderId, body = {}, { by = 'founder' } = {}) {
    const order = loadOrder(orderId);
    if (order.status !== 'awaiting_plan_approval') {
      throw v5Conflict('INVALID_STATE', `当前状态「${STATUS_LABELS[order.status] ?? order.status}」不能再次批准计划。`);
    }
    const pending = findOrderByApproval(order, body.approval_id) ?? (order.approvals ?? []).find((a) => a.status === 'pending');
    if (body.approval_id && !findOrderByApproval(order, body.approval_id)) throw v5BadRequest('APPROVAL_NOT_FOUND', '没有找到这个待批准项（可能已处理或已过期，请刷新）。');
    if (pending && pending.type !== 'plan_budget') throw v5BadRequest('APPROVAL_TYPE_MISMATCH', '这个待批准项不是计划/预算批准。');
    if (pending && pending.status !== 'pending') throw v5Conflict('APPROVAL_ALREADY_DECIDED', '这个待批准项已经处理过了。');
    const settings = readSettings();
    const budget = order.budget;
    const unpriced = budget.estimate.unpriced_count;
    if (unpriced > 0 && body.allow_unpriced !== true) {
      throw v5Conflict('BUDGET_UNPRICED_APPROVAL_REQUIRED', `本单有 ${unpriced} 个步骤的模型调用价目未登记，按规则冻结待批。请确认「批准计划与预算」(allow_unpriced=true) 后才可开工。`, { unpriced_count: unpriced });
    }
    if (budget.cap_cny > settings.budget.per_order_cap_cny) {
      if (body.allow_over_cap !== true) throw v5Conflict('BUDGET_OVER_CAP', `本单估算上限 ¥${budget.cap_cny} 高于当前单笔上限 ¥${settings.budget.per_order_cap_cny}，需要明确批准超额。`, { cap_cny: budget.cap_cny, per_order_cap_cny: settings.budget.per_order_cap_cny });
    }
    const t = nowIso(now);
    const note = String(body.note ?? '').trim().slice(0, 500);
    budget.approved = true;
    budget.frozen = false;
    budget.status = 'approved';
    budget.approval = { by, at: t, cap_cny: settings.budget.per_order_cap_cny, allow_unpriced: unpriced > 0, allow_over_cap: body.allow_over_cap === true, note: note || null };
    budget.reason = unpriced > 0 ? `已批准：${unpriced} 个未定价步骤按单笔上限 ¥${settings.budget.per_order_cap_cny} 内实报` : '已批准';
    order.plan.approved = true;
    order.plan.approved_at = t;
    order.plan.approved_by = by;
    order.timing.approved_at = t;
    if (pending) { pending.status = 'approved'; pending.decided_at = t; pending.decided_by = by; pending.decided_note = note || null; pending.decision = { allow_unpriced: unpriced > 0, allow_over_cap: body.allow_over_cap === true, cap_cny: settings.budget.per_order_cap_cny }; }

    pushActivity(order, 'plan.approved', `你批准了计划与预算（单笔上限 ¥${settings.budget.per_order_cap_cny}${unpriced ? `，含 ${unpriced} 个未定价步骤按上限内实报` : ''}）。`, 'founder', { allow_unpriced: unpriced > 0, allow_over_cap: body.allow_over_cap === true });

    // Which step owners are still sleeping right now?
    const presetById = new Map(legionApi.presets().map((p) => [p.id, p]));
    for (const s of order.plan.steps) {
      if (s.needs_wake) {
        const p = presetById.get(s.owner_preset);
        s.on_duty_now = p?.duty === 'on_duty';
      }
    }
    const wakeSteps = order.plan.steps.filter((s) => s.needs_wake && !s.on_duty_now);
    if (wakeSteps.length) {
      order.status = 'awaiting_wake';
      for (const s of wakeSteps) {
        if (!order.blockers.some((b) => !b.resolved && b.type === 'wake' && b.preset_id === s.owner_preset)) {
          order.blockers.push({
            id: `BL-${shortId(3)}`, type: 'wake', preset_id: s.owner_preset, preset_name: s.owner_name,
            what: `「${s.owner_name}」(${s.owner_preset}) 在休眠，需你确认唤醒后才能执行「${s.title}」`,
            owner: 'founder', since: t, resolved: false, step_id: s.id,
            action: { type: 'wake', preset_id: s.owner_preset, label: '去军团唤醒', href: '#legion' },
          });
        }
      }
      pushActivity(order, 'wake.awaiting', '计划已批准，但还有休眠岗位未唤醒；唤醒后自动继续。', 'system');
    } else {
      order.status = 'in_progress';
      pushActivity(order, 'order.started', '计划已批准，管家开始执行。', 'system');
    }
    saveOrder(order);
    return getOrderView(orderId);
  }

  function rejectPlan(orderId, body = {}, { by = 'founder' } = {}) {
    const order = loadOrder(orderId);
    if (order.status !== 'awaiting_plan_approval') throw v5Conflict('INVALID_STATE', '只有待批准的计划可以退回。');
    const t = nowIso(now);
    const note = String(body.note ?? '').trim().slice(0, 500);
    order.status = 'plan_rejected';
    order.closed_at = t;
    for (const a of order.approvals ?? []) if (a.status === 'pending') { a.status = 'rejected'; a.decided_at = t; a.decided_by = by; a.decided_note = note || null; }
    pushActivity(order, 'plan.rejected', `你退回了计划${note ? `：${note}` : ''}。`, 'founder');
    saveOrder(order);
    return getOrderView(orderId);
  }

  /* ---------------- founder: wake / sleep via legion ---------------- */

  function wakePreset(presetId, opts = {}) {
    const result = legionApi.wake(presetId, opts);
    const t = nowIso(now);
    const resumed = [];
    for (const order of listOrders()) {
      if (order.status !== 'awaiting_wake' && order.status !== 'awaiting_plan_approval') continue;
      let changed = false;
      for (const s of order.plan.steps) {
        if (s.owner_preset === presetId) { s.on_duty_now = true; changed = changed || s.needs_wake; }
      }
      for (const b of order.blockers) {
        if (!b.resolved && b.type === 'wake' && b.preset_id === presetId) {
          b.resolved = true; b.resolved_at = t; b.resolved_by = 'founder'; b.resolution = 'founder 已确认唤醒并记台账'; changed = true;
        }
      }
      if (!changed) continue;
      pushActivity(order, 'legion.woken', `你确认唤醒「${result.preset.name}」(${presetId})：${result.ledger.reason}（台账 ${result.ledger.ledger_id}）。`, 'founder', { ledger_id: result.ledger.ledger_id, preset_id: presetId });
      if (order.status === 'awaiting_wake' && order.plan.approved && !unresolvedBlockers(order).some((b) => b.type === 'wake')) {
        order.status = 'in_progress';
        pushActivity(order, 'order.started', '休眠岗位已唤醒，管家继续执行。', 'system');
        resumed.push(order.id);
      }
      saveOrder(order);
    }
    return { ...result, resumed_orders: resumed };
  }

  function sleepPreset(presetId, opts = {}) {
    const busy = listOrders().filter((o) => !['completed', 'cancelled', 'plan_rejected'].includes(o.status)
      && o.plan.steps.some((s) => s.owner_preset === presetId && ['pending', 'in_progress'].includes(s.state)));
    if (busy.length) throw v5Conflict('PRESET_IN_USE', `还有未完成工单需要 ${presetId}（${busy.map((o) => o.id).join('、')}），不能让它回休眠。`);
    const result = legionApi.sleep(presetId, opts);
    for (const order of listOrders()) {
      if (order.status === 'completed' || order.status === 'cancelled') continue;
      let changed = false;
      for (const s of order.plan.steps) if (s.owner_preset === presetId && s.state === 'pending') { s.on_duty_now = false; changed = true; }
      if (changed) { pushActivity(order, 'legion.sleeping', `「${result.preset.name}」回到休眠；相关步骤再执行前需重新唤醒。`, 'founder'); saveOrder(order); }
    }
    return result;
  }

  /* ---------------- steward: start / deliver / revise ---------------- */

  function gateForWork(order, stepId) {
    if (!order.plan.approved) throw v5Conflict('PLAN_NOT_APPROVED', '计划与预算尚未被批准，不能开工。');
    if (order.budget.frozen || order.budget.status === 'over_cap') throw v5Conflict('BUDGET_FROZEN', `预算处于冻结状态（${order.budget.reason}），不能开工。`);
    if (order.status === 'blocked') throw v5Conflict('ORDER_BLOCKED', `工单已阻塞：${unresolvedBlockers(order)[0]?.what ?? '请先处理阻塞'}`);
    if (order.status === 'completed') throw v5Conflict('ORDER_COMPLETED', '工单已验收完成，不能再改动。');
    if (order.status === 'awaiting_wake') {
      const waiting = unresolvedBlockers(order).filter((b) => b.type === 'wake');
      throw v5Conflict('WAKE_REQUIRED', `本单还在等休眠岗位唤醒：${waiting.map((b) => `${b.preset_name ?? b.preset_id}(${b.preset_id})`).join('、')}。请 founder 去军团页确认唤醒（会记台账），唤醒后自动继续。`, { preset_ids: waiting.map((b) => b.preset_id) });
    }
    const step = stepId ? order.plan.steps.find((s) => s.id === stepId) : null;
    if (stepId && !step) throw v5BadRequest('STEP_NOT_FOUND', `计划里没有步骤 ${stepId}。可用步骤：${order.plan.steps.map((s) => s.id).join('、')}`);
    if (step) {
      const preset = legionApi.getPreset(step.owner_preset);
      if (preset && preset.duty !== 'on_duty') {
        throw v5Conflict('WAKE_REQUIRED', `步骤 ${step.id}「${step.title}」的负责岗位 ${step.owner_preset} ${preset.name} 正在休眠，需要 founder 先在军团页确认唤醒（并记台账）。`, { preset_id: step.owner_preset, step_id: step.id });
      }
    }
    return step;
  }

  function startStep(orderId, stepId, { by = 'steward' } = {}) {
    const order = loadOrder(orderId);
    const step = gateForWork(order, stepId);
    if (step.state === 'in_progress') return getOrderView(orderId);
    if (step.state === 'done') throw v5Conflict('STEP_ALREADY_DONE', `步骤 ${step.id} 已交付完成。`);
    const t = nowIso(now);
    step.state = 'in_progress';
    step.started_at = t;
    pushActivity(order, 'step.started', `管家开始步骤 ${step.id}「${step.title}」（${step.owner_name}）。`, by);
    order.status = 'in_progress';
    saveOrder(order);
    return getOrderView(orderId);
  }

  function inferKind(fileName, given) {
    if (given) {
      const k = String(given).toLowerCase();
      if (['markdown', 'text', 'image', 'html', 'pdf', 'json', 'table', 'other'].includes(k)) return k;
    }
    return KIND_BY_EXT[path.extname(String(fileName ?? '')).toLowerCase()] ?? 'other';
  }

  /**
   * Steward delivers one artifact for one plan step.
   * - first delivery in the order → v1
   * - additional deliveries while in_progress/awaiting_acceptance stay on the same version
   * - a delivery while status === 'changes_requested' bumps to the next version and
   *   marks every open annotation as "included in vN" (v1 → v2 revision loop).
   */
  function deliver(orderId, input = {}, { by = 'steward' } = {}) {
    const order = loadOrder(orderId);
    if (!input.step_id) throw v5BadRequest('STEP_REQUIRED', '交付物必须指定 --step <步骤 id>。', { steps: order.plan.steps.map((s) => s.id) });
    const step = gateForWork(order, input.step_id);
    const title = String(input.title ?? '').trim();
    if (title.length < 1 || title.length > 140) throw v5BadRequest('DELIVERABLE_TITLE_REQUIRED', '交付物标题需为 1–140 字。');
    const fileName = String(input.name ?? input.file_name ?? '').trim();
    if (!fileName) throw v5BadRequest('DELIVERABLE_FILE_REQUIRED', '交付物需要文件名 / --file。');
    let content = input.content;
    if (typeof content === 'string') content = Buffer.from(content, 'utf8');
    if (!Buffer.isBuffer(content) || content.length === 0) throw v5BadRequest('DELIVERABLE_EMPTY', '交付物文件为空或缺失。');
    if (content.length > MAX_ARTIFACT_BYTES) throw v5BadRequest('DELIVERABLE_TOO_LARGE', '单个交付物最大 30MB。');
    const kind = inferKind(fileName, input.kind);
    const t = nowIso(now);

    let version = order.current_version;
    const revising = order.status === 'changes_requested';
    if (version === 0) version = 1;
    else if (revising) version = version + 1;
    // else: same round → keep version

    const artifactId = `AR-${version}-${shortId(4)}`;
    const ext = path.extname(fileName).toLowerCase().slice(0, 10) || '.bin';
    const storedName = `${artifactId}${ext}`;
    const targetDir = path.join(artifactsDir, order.id);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, storedName), content);
    const sha256 = createHash('sha256').update(content).digest('hex');

    const artifact = {
      id: artifactId,
      order_id: order.id,
      version,
      step_id: step.id,
      step_title: step.title,
      title,
      kind,
      file_name: fileName,
      stored_name: storedName,
      size_bytes: content.length,
      sha256,
      note: String(input.note ?? '').trim().slice(0, 1000) || null,
      uploaded_at: t,
      uploaded_by: by,
      url: `/api/v5/orders/${order.id}/artifacts/${artifactId}/raw`,
      download_url: `/api/v5/orders/${order.id}/artifacts/${artifactId}/raw?download=1`,
    };
    order.artifacts.push(artifact);

    // Step bookkeeping
    if (step.state !== 'done') { step.state = 'done'; step.completed_at = t; step.started_at = step.started_at ?? t; }
    if (!step.deliverable_ids.includes(artifactId)) step.deliverable_ids.push(artifactId);
    step.deliverable_version = version;

    order.current_version = version;
    if (!order.timing.first_delivery_at) order.timing.first_delivery_at = t;

    // Review / versions
    if (!order.review) {
      order.review = {
        round: 1,
        status: 'open',
        opened_at: t,
        updated_at: t,
        annotations: [],
        versions: [],
        accepted: null,
      };
    }
    const included = [];
    if (revising) {
      for (const a of order.review.annotations) {
        if (a.state === 'open') { a.state = 'included'; a.included_in_version = version; included.push(a.id); }
      }
    }
    let vrow = order.review.versions.find((v) => v.n === version);
    if (!vrow) { vrow = { n: version, at: t, note: null, artifact_ids: [], included_annotation_ids: [] }; order.review.versions.push(vrow); }
    vrow.artifact_ids.push(artifactId);
    if (included.length) vrow.included_annotation_ids = [...new Set([...vrow.included_annotation_ids, ...included])];
    vrow.note = String(input.summary ?? input.note ?? '').trim().slice(0, 500) || vrow.note || (version > 1 ? `按批注修订 v${version}` : `首次交付 v${version}`);
    order.review.updated_at = t;
    order.review.status = 'open';

    const allDone = order.plan.steps.every((s) => s.state === 'done');
    pushActivity(order, revising ? 'revision.delivered' : 'artifact.delivered',
      revising
        ? `管家提交 v${version} 修订：${step.id}「${title}」${included.length ? `（回应 ${included.length} 条批注）` : ''}。`
        : `管家交付 ${step.id}「${title}」→ v${version}（${artifact.file_name}，${artifact.size_bytes} 字节）。`,
      by, { artifact_id: artifactId, version, included_annotations: included });
    if (revising && included.length) pushActivity(order, 'annotations.included', `${included.length} 条批注已在 v${version} 中回应，等待你重新验收。`, 'system', { ids: included });

    if (allDone) {
      order.status = 'awaiting_acceptance';
      order.review.status = 'open';
      pushActivity(order, 'version.ready', `v${version} 已就绪，等待你验收${included.length ? '（批注已修订）' : ''}。`, 'system', { version });
    } else {
      order.status = 'in_progress';
    }
    saveOrder(order);
    return getOrderView(orderId);
  }

  function annotate(orderId, body = {}, { by = 'founder' } = {}) {
    const order = loadOrder(orderId);
    if (!order.review || order.current_version === 0) throw v5Conflict('NOTHING_TO_REVIEW', '还没有交付版本可批注；等管家交付 v1 后再留言。');
    if (!['awaiting_acceptance', 'changes_requested'].includes(order.status)) {
      throw v5Conflict('INVALID_STATE', `当前状态「${STATUS_LABELS[order.status] ?? order.status}」不能批注；交付 v1 后进入待验收才可批注。`);
    }
    const note = String(body.note ?? '').trim();
    if (note.length < 2 || note.length > 1500) throw v5BadRequest('ANNOTATION_NOTE_REQUIRED', '批注内容需为 2–1500 字：希望管家改哪里、改成什么样。');
    const quote = String(body.quote ?? '').trim().slice(0, 500);
    let artifact = null;
    let targetLabel = '整单（全部交付物）';
    if (body.artifact_id) {
      artifact = order.artifacts.find((a) => a.id === body.artifact_id && a.version === order.current_version);
      if (!artifact) throw v5BadRequest('ARTIFACT_NOT_FOUND', '批注指向的交付物不在当前版本里，请刷新后重试。');
      targetLabel = `v${artifact.version} · ${artifact.title}`;
    }
    const t = nowIso(now);
    const ann = {
      id: `AN-${shortId(3)}`,
      at: t,
      author: by,
      artifact_id: artifact?.id ?? null,
      artifact_title: artifact?.title ?? null,
      target_label: targetLabel,
      quote: quote || null,
      note,
      state: 'open',
      included_in_version: null,
      created_on_version: order.current_version,
    };
    order.review.annotations.push(ann);
    order.review.status = 'changes_requested';
    order.review.updated_at = t;
    order.status = 'changes_requested';
    pushActivity(order, 'annotation.added', `你留了批注 ${ann.id}${quote ? `（引用：“${clip(quote, 30)}”）` : ''}：${clip(note, 60)}。`, by, { annotation_id: ann.id, artifact_id: ann.artifact_id });
    pushActivity(order, 'revision.requested', `已通知管家按批注修订 v${order.current_version + 1}。`, 'system');
    saveOrder(order);
    return getOrderView(orderId);
  }

  function accept(orderId, body = {}, { by = 'founder' } = {}) {
    const order = loadOrder(orderId);
    if (order.status !== 'awaiting_acceptance' || !order.review || order.current_version === 0) {
      const open = openAnnotations(order).length;
      if (order.status === 'changes_requested' && open > 0) throw v5Conflict('ANNOTATIONS_OPEN', `还有 ${open} 条批注待管家修订；v${order.current_version + 1} 交付后再验收。`, { open_annotations: open });
      throw v5Conflict('INVALID_STATE', `当前状态「${STATUS_LABELS[order.status] ?? order.status}」不能验收。`);
    }
    const open = openAnnotations(order);
    if (open.length) throw v5Conflict('ANNOTATIONS_OPEN', `还有 ${open.length} 条批注未修订，不能直接验收；请等管家提交 v${order.current_version + 1}。`, { open_annotations: open.length });
    const requested = body.version === undefined ? order.current_version : Number(body.version);
    if (!Number.isInteger(requested) || requested !== order.current_version) {
      throw v5Conflict('VERSION_MISMATCH', `只能验收当前版本 v${order.current_version}；你请求的是 v${body.version}。`, { current_version: order.current_version });
    }
    const t = nowIso(now);
    const note = String(body.note ?? '').trim().slice(0, 500);
    order.review.accepted = { version: requested, by, at: t, note: note || null, artifact_ids: order.artifacts.filter((a) => a.version === requested).map((a) => a.id) };
    order.review.status = 'approved';
    order.review.updated_at = t;
    order.status = 'completed';
    order.closed_at = t;
    order.timing.accepted_at = t;
    const startedAt = order.timing.approved_at ?? order.created_at;
    order.timing.actual_minutes = Math.max(0, Math.round((new Date(t).getTime() - new Date(startedAt).getTime()) / 60000));
    pushActivity(order, 'version.accepted', `你验收通过了 v${requested}${note ? `：${note}` : '（无附加说明）'}。`, by, { version: requested });
    pushActivity(order, 'order.completed', '工单完成并归档：交付物、批注修订记录、成本与验收单都在同一张单里。', 'system');
    saveOrder(order);
    return getOrderView(orderId);
  }

  /* ---------------- steward: block / cost ---------------- */

  function blockOrder(orderId, body = {}, { by = 'steward' } = {}) {
    const order = loadOrder(orderId);
    if (['completed', 'cancelled', 'plan_rejected'].includes(order.status)) throw v5Conflict('INVALID_STATE', '已结束的工单不能阻塞。');
    if (order.status === 'blocked') throw v5Conflict('ALREADY_BLOCKED', '工单已经处于阻塞状态。');
    const reason = String(body.reason ?? body.what ?? '').trim();
    if (reason.length < 4) throw v5BadRequest('BLOCKER_REASON_REQUIRED', '请写清阻塞原因（至少 4 个字）。');
    const t = nowIso(now);
    order.blocked_from = order.status;
    order.status = 'blocked';
    order.blockers.push({
      id: `BL-${shortId(3)}`, type: 'steward', what: reason, owner: 'founder', since: t, resolved: false,
      action: { type: 'unblock', label: '解除阻塞并继续', href: `#task/${order.id}` },
    });
    pushActivity(order, 'order.blocked', `管家报告阻塞：${reason}`, by);
    saveOrder(order);
    return getOrderView(orderId);
  }

  function unblockOrder(orderId, body = {}, { by = 'founder' } = {}) {
    const order = loadOrder(orderId);
    const pending = unresolvedBlockers(order).filter((b) => b.type === 'steward');
    if (order.status !== 'blocked' || !pending.length) throw v5Conflict('NOT_BLOCKED', '没有可解除的管家阻塞。');
    if (body.confirmed !== true) throw v5BadRequest('UNBLOCK_CONFIRMATION_REQUIRED', '解除阻塞需要确认（confirmed=true）。');
    const t = nowIso(now);
    const note = String(body.note ?? '').trim().slice(0, 500);
    for (const b of pending) { b.resolved = true; b.resolved_at = t; b.resolved_by = by; b.resolution = note || 'founder 已确认继续'; }
    order.status = order.blocked_from && order.blocked_from !== 'blocked' ? order.blocked_from : 'in_progress';
    order.blocked_from = null;
    pushActivity(order, 'order.unblocked', `你解除了阻塞${note ? `：${note}` : ''}。`, by);
    saveOrder(order);
    return getOrderView(orderId);
  }

  function recordCost(orderId, input = {}, { by = 'steward' } = {}) {
    const order = loadOrder(orderId);
    if (!order.budget?.approved) throw v5Conflict('BUDGET_NOT_APPROVED', '预算尚未批准，不能登记花费（不许先花后报）。');
    if (['cancelled', 'plan_rejected'].includes(order.status)) throw v5Conflict('INVALID_STATE', '已取消的工单不登记花费。');
    const note = String(input.note ?? '').trim();
    if (note.length < 2) throw v5BadRequest('COST_NOTE_REQUIRED', '登记花费必须写明依据/备注（至少 2 个字），拿不到账单请用 --unknown 保持「未确认」。');
    const t = nowIso(now);
    if (input.unknown === true) {
      order.budget.actual = { ...(order.budget.actual ?? {}), cny: order.budget.actual?.cny ?? null, status: 'unconfirmed', note: note, recorded_at: t, entries: order.cost_entries.length };
      pushActivity(order, 'cost.unconfirmed', `管家登记花费：未确认（${note}）。`, by);
      saveOrder(order);
      return getOrderView(orderId);
    }
    const cny = Number(input.cny);
    if (!Number.isFinite(cny) || cny < 0) throw v5BadRequest('INVALID_COST', '--cny 必须是 ≥0 的数字（人民币元）。');
    order.cost_entries.push({ at: t, cny: round2(cny), note, by });
    const total = round2(order.cost_entries.reduce((n, e) => n + e.cny, 0));
    const budget = order.budget;
    budget.actual = { cny: total, status: 'recorded', note: note, recorded_at: t, entries: order.cost_entries.length };
    const cap = budget.cap_cny;
    const warningAt = round2(cap * readSettings().budget.warning_ratio);
    budget.actual.warning = total >= warningAt;
    pushActivity(order, 'cost.recorded', `管家登记实际花费 ¥${round2(cny)}（累计 ¥${total} / 单笔上限 ¥${cap}）：${note}。`, by);
    if (total > cap) {
      budget.frozen = true;
      budget.status = 'over_cap';
      budget.reason = `实际支出 ¥${total} 超过单笔上限 ¥${cap}，已冻结待你批准`;
      if (order.status !== 'blocked') order.blocked_from = order.status;
      order.status = 'blocked';
      if (!order.blockers.some((b) => !b.resolved && b.type === 'budget')) {
        order.blockers.push({
          id: `BL-${shortId(3)}`, type: 'budget', what: `实际支出 ¥${total} 已超过单笔上限 ¥${cap}（超 ¥${round2(total - cap)}），已冻结；需你批准超支后才可继续。`,
          owner: 'founder', since: t, resolved: false, actual_cny: total, cap_cny: cap,
          action: { type: 'resolve_budget', label: '批准超支并继续', href: `#task/${order.id}` },
        });
      }
      pushActivity(order, 'budget.over_cap', `实际支出 ¥${total} 超过上限 ¥${cap}，预算已冻结、工单阻塞，等你批准。`, 'system');
    }
    saveOrder(order);
    return getOrderView(orderId);
  }

  function resolveBudget(orderId, body = {}, { by = 'founder' } = {}) {
    const order = loadOrder(orderId);
    if (order.status !== 'blocked' || !unresolvedBlockers(order).some((b) => b.type === 'budget')) throw v5Conflict('NOT_OVER_CAP', '当前没有需要批准的超支项。');
    if (body.confirmed !== true || body.approve_over_cap !== true) throw v5BadRequest('OVER_CAP_APPROVAL_REQUIRED', '批准超支需要明确确认（confirmed=true 且 approve_over_cap=true）。');
    const t = nowIso(now);
    const actual = Number(order.budget?.actual?.cny ?? 0);
    const newCap = Math.max(Number(body.new_cap_cny ?? order.budget.cap_cny), actual);
    if (!Number.isFinite(newCap) || newCap < actual) throw v5BadRequest('INVALID_NEW_CAP', '新的预算上限必须 ≥ 实际支出。');
    const note = String(body.note ?? '').trim().slice(0, 500);
    order.budget.cap_cny = round2(newCap);
    order.budget.approval = { ...(order.budget.approval ?? {}), over_cap_amendments: [...((order.budget.approval?.over_cap_amendments) ?? []), { at: t, by, previous_cap_cny: order.budget.cap_cny, new_cap_cny: round2(newCap), actual_cny: actual, note: note || null }] };
    order.budget.frozen = false;
    order.budget.status = 'approved';
    order.budget.reason = `已批准超支：单笔上限调高到 ¥${round2(newCap)}（实际 ¥${actual}）`;
    for (const b of order.blockers) if (!b.resolved && b.type === 'budget') { b.resolved = true; b.resolved_at = t; b.resolved_by = by; b.resolution = note || `批准上限 ¥${round2(newCap)}`; }
    order.status = order.blocked_from && order.blocked_from !== 'blocked' ? order.blocked_from : 'in_progress';
    order.blocked_from = null;
    pushActivity(order, 'budget.over_cap_approved', `你批准了超支：单笔上限调高到 ¥${round2(newCap)}（实际 ¥${actual}），预算解冻继续。`, by);
    saveOrder(order);
    return getOrderView(orderId);
  }

  /* ---------------- artifacts / read ---------------- */

  function findArtifact(order, artifactId) {
    const art = order.artifacts.find((a) => a.id === artifactId);
    if (!art) throw new V5Error(404, 'ARTIFACT_NOT_FOUND', `没有找到交付物：${artifactId}`);
    return art;
  }

  function readArtifact(orderId, artifactId) {
    const order = loadOrder(orderId);
    const art = findArtifact(order, artifactId);
    const file = path.join(artifactsDir, order.id, art.stored_name);
    if (!fs.existsSync(file)) throw new V5Error(404, 'ARTIFACT_FILE_MISSING', '交付物文件缺失（记录存在但磁盘文件不在）。');
    const buffer = fs.readFileSync(file);
    const ext = path.extname(art.stored_name).toLowerCase();
    let mime = 'application/octet-stream';
    if (art.kind === 'image') mime = IMAGE_MIME[ext] ?? 'application/octet-stream';
    else if (art.kind === 'html') mime = 'text/html; charset=utf-8';
    else if (['markdown', 'text', 'json', 'table'].includes(art.kind)) mime = 'text/plain; charset=utf-8';
    else if (ext === '.pdf') mime = 'application/pdf';
    return { buffer, mime, artifact: art, order };
  }

  /* ---------------- listing / steward view ---------------- */

  function listOrderViews() {
    return listOrders().map((o) => decorate(o));
  }

  function stewardState() {
    const orders = listOrderViews();
    const counts = { total: orders.length };
    for (const status of Object.keys(STATUS_LABELS)) counts[status] = orders.filter((o) => o.status === status).length;
    const needsFounder = orders.filter((o) => ['awaiting_plan_approval', 'awaiting_wake', 'awaiting_acceptance', 'blocked'].includes(o.status));
    const stewardQueue = orders.filter((o) => ['in_progress', 'changes_requested'].includes(o.status));
    const lp = legionApi.snapshot();
    return {
      schema: 'armywan.v5.steward-state.v1',
      generated_at: nowIso(now),
      store: { dir: path.relative(root, baseDir).replace(/\\/g, '/'), orders_glob: 'var/v5/orders/V5-*.json', shared_with_portal: true },
      counts,
      orders,
      steward_queue: stewardQueue.map((o) => ({ id: o.id, title: o.title, status: o.status, next_action: o.next_action, steps: o.plan.steps.map((s) => ({ id: s.id, title: s.title, state: s.state, owner_preset: s.owner_preset })) })),
      needs_founder: needsFounder.map((o) => ({ id: o.id, title: o.title, status: o.status, status_label: o.display.status_label, next_action: o.next_action, href: `/#task/${o.id}` })),
      legion: { on_duty: lp.on_duty, counts: lp.counts, woken: lp.wakes.map((w) => w.preset_id), ledger_file: lp.ledger_file },
      links: { portal_desk: '/', steward_view: '/steward', order_page_template: '/#task/<order-id>', steward_order_link: '/steward#<order-id>' },
      help: {
        create: 'node apps/steward/v5-chat.mjs order --intent "<一句话需求>" --title "<标题>" [--family 内容生产]',
        deliver: 'node apps/steward/v5-chat.mjs deliver --order <id> --step s2 --title "<交付物标题>" --file <绝对路径> [--kind markdown]',
        revise: 'node apps/steward/v5-chat.mjs deliver --order <id> --step s2 --file <v2 文件> --title "<标题>" --summary "按批注修订 v2"',
        cost: 'node apps/steward/v5-chat.mjs cost --order <id> --cny 0.8 --note "<依据>"  |  --unknown --note "账单未出"',
        block: 'node apps/steward/v5-chat.mjs block --order <id> --reason "<阻塞原因>"',
        list: 'node apps/steward/v5-chat.mjs show --order <id> | node apps/steward/v5-chat.mjs list',
      },
    };
  }

  function legionView() {
    const snap = legionApi.snapshot();
    const orders = listOrders();
    for (const p of snap.presets) {
      p.orders = orders.filter((o) => o.plan.steps.some((s) => s.owner_preset === p.id) && !['completed', 'cancelled', 'plan_rejected'].includes(o.status)).map((o) => o.id);
      p.active_work = p.orders.length;
    }
    snap.pending_orders = orders.filter((o) => o.status === 'awaiting_wake').map((o) => ({ id: o.id, title: o.title, next_action: nextAction(o), waiting_for: unresolvedBlockers(o).filter((b) => b.type === 'wake').map((b) => b.preset_id) }));
    snap.ledger = legionApi.ledger().slice(0, 30);
    return snap;
  }

  /**
   * Delivery page view: two strictly separated layers.
   *  - founder: only accepted result files of completed orders (human readable, no internal ids/sha/cost/roles shown by the UI)
   *  - ledger: the full internal process record (order ids, presets, models, budget, cost entries, activity, annotations, approvals)
   */
  function deliveryView() {
    const orders = listOrders().map(decorate);
    const founderItems = [];
    for (const o of orders) {
      if (o.status !== 'completed' || !o.review?.accepted) continue;
      const version = o.review.accepted.version;
      // The accepted result = the latest deliverable of EVERY step at the accepted order version
      // (e.g. v2 only redelivers s2; s1/s3/s4 from v1 are still the accepted files of those steps).
      const latestByStep = new Map();
      for (const a of o.artifacts) {
        if (a.version > version) continue;
        const key = a.step_id || a.id;
        const prev = latestByStep.get(key);
        if (!prev || a.version >= prev.version) latestByStep.set(key, a);
      }
      const files = [...latestByStep.values()]
        .sort((a, b) => String(a.step_id ?? '').localeCompare(String(b.step_id ?? '')) || a.version - b.version)
        .map((a) => ({
          id: a.id, title: a.title, kind: a.kind, file_name: a.file_name, size_bytes: a.size_bytes,
          url: a.url, download_url: a.download_url,
        }));
      founderItems.push({
        title: o.title,
        accepted_at: o.review.accepted.at,
        accepted_version: version,
        summary: o.delivery_note ?? o.review.accepted.note ?? null,
        files,
      });
    }
    const ledger = orders.map((o) => ({
      order_id: o.id, title: o.title, status: o.status, status_label: o.display.status_label,
      source: o.source, source_label: o.display.source_label,
      task_family: o.task_family, task_family_label: o.task_family_label,
      created_at: o.created_at, updated_at: o.updated_at, closed_at: o.closed_at,
      current_version: o.current_version,
      steps: o.plan.steps.map((s) => ({ id: s.id, title: s.title, owner_preset: s.owner_preset, owner_name: s.owner_name, owner_model: s.owner_model, state: s.state, deliverable_version: s.deliverable_version })),
      artifacts: o.artifacts.map((a) => ({ id: a.id, version: a.version, title: a.title, file_name: a.file_name, sha256: a.sha256, size_bytes: a.size_bytes, url: a.url, uploaded_at: a.uploaded_at })),
      annotations: o.review?.annotations ?? [],
      approvals: o.approvals ?? [],
      blockers: o.blockers ?? [],
      budget: {
        currency: o.budget.currency, cap_cny: o.budget.cap_cny, status: o.budget.status, frozen: o.budget.frozen,
        estimate: o.budget.estimate, actual: o.budget.actual ?? null, approval: o.budget.approval ?? null,
      },
      cost_entries: o.cost_entries ?? [],
      timing: o.timing,
      activity: o.activity,
    }));
    return {
      schema: 'armywan.v5.delivery.v1',
      generated_at: nowIso(now),
      note: '创始人层只给已验收版本的结果文件；内部台账（单号、岗位、模型、成本、活动日志、证据哈希）是另一个页签，两层不混排。',
      founder: { count: founderItems.length, items: founderItems },
      ledger: { count: ledger.length, orders: ledger },
      store: { dir: path.relative(root, baseDir).replace(/\\/g, '/'), shared_with_portal_and_steward: true },
    };
  }

  function findOrderByToken(token) { return null; }

  return {
    root, dir: baseDir, ordersDir, artifactsDir, settingsFile,
    legion: legionApi,
    getOrderView,
    listOrderViews,
    createOrder,
    approvePlan,
    rejectPlan,
    startStep,
    deliver,
    annotate,
    accept,
    blockOrder,
    unblockOrder,
    recordCost,
    resolveBudget,
    wakePreset,
    sleepPreset,
    legionView,
    stewardState,
    settingsState,
    updateSettings,
    resetSettings,
    deliveryView,
    readArtifact,
    listFamilies,
    capabilities,
  };
}
