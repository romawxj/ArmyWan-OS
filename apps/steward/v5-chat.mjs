#!/usr/bin/env node
/**
 * ArmyWan-OS v5 — steward chat entrance (CLI) onto the SAME work-order store
 * the portal uses. Nothing here talks to the network: both entrances write the
 * same var/v5/orders/<id>.json file and read the same view builder.
 *
 *   node apps/steward/v5-chat.mjs order --intent "…" [--title "…"] [--family 内容生产] [--field k=v …]
 *   node apps/steward/v5-chat.mjs list
 *   node apps/steward/v5-chat.mjs show --order <id>
 *   node apps/steward/v5-chat.mjs deliver --order <id> --step s2 --title "…" --file <abs path> [--kind markdown] [--note "…"] [--summary "按批注修订 v2"]
 *   node apps/steward/v5-chat.mjs cost --order <id> --cny 1.20 --note "依据"
 *   node apps/steward/v5-chat.mjs cost --order <id> --unknown --note "供应商账单未出"
 *   node apps/steward/v5-chat.mjs block --order <id> --reason "…"
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createV5Store } from '../portal/v5-store.mjs';
import { V5Error } from '../portal/v5-errors.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
// Tests / drills may point the CLI at an isolated store; the default is the
// same var/v5 store the portal server uses.
const STORE_DIR = process.env.ARMYWAN_V5_DIR ? path.resolve(process.env.ARMYWAN_V5_DIR) : undefined;
const PORTAL = process.env.ARMYWAN_PORTAL_URL || 'http://127.0.0.1:4318';

function parseArgv(argv) {
  const positional = [];
  const flags = {};
  let i = 0;
  while (i < argv.length) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > -1) { flags[token.slice(2, eq)] = token.slice(eq + 1); i += 1; continue; }
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) { flags[key] = true; i += 1; continue; }
      if (key === 'field') {
        flags.fields = flags.fields ?? [];
        flags.fields.push(next);
      } else {
        flags[key] = next;
      }
      i += 2;
    } else { positional.push(token); i += 1; }
  }
  return { command: positional[0] ?? 'help', positional: positional.slice(1), flags };
}

function bool(v) { return v === true || v === 'true' || v === '1' || v === 'yes'; }

function printJson(value) { process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); }

function statusLine(order) {
  const a = order.available_actions ?? {};
  return `[${order.status}] ${order.display?.status_label ?? order.status} · ${order.display?.source_label ?? order.source} → 下一步(${order.next_action?.owner}): ${order.next_action?.label}`;
}

function printOrder(order, { verbose = true } = {}) {
  const out = [];
  out.push(`工单 ${order.id} · ${order.title}`);
  out.push(`  来源：${order.display.source_label} · 任务族：${order.display.family_label} · 状态：${order.display.status_label}`);
  out.push(`  门户：${PORTAL}/#task/${order.id}`);
  out.push(`  管家入口：${PORTAL}/steward#${order.id} （同一单号、同一存储）`);
  out.push(`  下一步：${order.next_action.owner === 'founder' ? '等你（founder）' : order.next_action.owner === 'steward' ? '等管家（steward）' : '—'} — ${order.next_action.label}${order.next_action.hint ? `（${order.next_action.hint}）` : ''}`);
  if (!verbose) return out.join('\n');
  out.push('  计划：');
  for (const s of order.plan.steps) {
    const wake = s.needs_wake ? (s.on_duty_now ? ' [已唤醒]' : ' [休眠·待唤醒]') : '';
    out.push(`    ${s.id} [${s.state}] ${s.title} — ${s.owner_name} (${s.owner_preset})${wake}`);
    out.push(`       产出：${s.outputs} · 估算：${s.estimate.pricing === 'local' ? '¥0（本地）' : '未登记价目'} · 交付物：${s.deliverable_ids.length ? s.deliverable_ids.join(', ') : '—'}`);
  }
  out.push(`  预算：${order.budget.status} · 单笔上限 ¥${order.budget.cap_cny} · 未定价步骤 ${order.budget.estimate.unpriced_count} · 已登记实际支出：${order.budget.actual?.status === 'recorded' ? `¥${order.budget.actual.cny}` : '未确认'}${order.budget.frozen ? ' · 已冻结待批' : ''}`);
  out.push(`  耗时：计划 ${order.plan.eta.min_minutes}–${order.plan.eta.max_minutes} 分钟 · 实际 ${order.timing.actual_minutes === null ? '进行中' : `${order.timing.actual_minutes} 分钟`} · 当前版本 v${order.current_version}`);
  if (order.blockers.filter((b) => !b.resolved).length) {
    out.push('  阻塞：');
    for (const b of order.blockers.filter((x) => !x.resolved)) out.push(`    - [${b.type}] ${b.what}`);
  }
  if (order.artifacts.length) {
    out.push('  交付物：');
    for (const a of order.artifacts) out.push(`    - v${a.version} · ${a.id} · ${a.kind} · ${a.title} (${a.file_name}, ${a.size_bytes} B) → ${a.url}`);
  }
  if (order.review) {
    const anns = order.review.annotations;
    out.push(`  评审：round ${order.review.round} · ${order.review.status} · 验收版本 ${order.review.accepted ? `v${order.review.accepted.version}` : '—'}`);
    for (const a of anns) out.push(`    批注 ${a.id} [${a.state}${a.included_in_version ? ` → v${a.included_in_version}` : ''}] ${a.artifact_title ? `@${a.artifact_title}` : '@整单'}${a.quote ? ` “${a.quote}”` : ''}：${a.note}`);
  }
  out.push(`  最近动态（${order.activity.length} 条）：`);
  for (const e of order.activity.slice(-8)) out.push(`    ${e.at.slice(11, 19)} [${e.actor}] ${e.text}`);
  return out.join('\n');
}

function fail(error) {
  if (error instanceof V5Error) {
    process.stderr.write(`✗ [${error.code}] ${error.message}\n`);
    if (error.status === 409 && error.code === 'PLAN_NOT_APPROVED') process.stderr.write('  → 需要 founder 在门户工单页点「批准计划与预算」后才能继续。\n');
    if (error.status === 409 && error.code === 'WAKE_REQUIRED') process.stderr.write('  → 需要 founder 去 /#legion 确认唤醒该休眠岗位（会记台账）。\n');
    if (error.details) process.stderr.write(`  details: ${JSON.stringify(error.details)}\n`);
  } else {
    process.stderr.write(`✗ ${error?.stack ?? error}\n`);
  }
  process.exitCode = 1;
}

function main() {
  const { command, positional, flags } = parseArgv(process.argv.slice(2));
  const store = createV5Store({ root: ROOT, dir: STORE_DIR });

  if (command === 'help' || flags.help) {
    process.stdout.write([
      'ArmyWan-OS v5 管家对话入口（与门户共用同一工单存储）',
      '',
      '  order   --intent "一句话需求" [--title "标题"] [--family 内容生产|内容生产.../id] [--field 键=值 ...]',
      '  list    [--json]',
      '  show    --order <id> [--json]',
      '  deliver --order <id> --step <s1..s4> --title "交付物标题" --file <路径> [--kind markdown|image|html|pdf|json|table|text|other] [--note "说明"] [--summary "版本说明"]',
      '  cost    --order <id> --cny <元> --note "依据"   |   --order <id> --unknown --note "账单未出"',
      '  block   --order <id> --reason "阻塞原因"',
      '',
      '工单提交后需要 founder 在门户 /#task/<id> 批准计划与预算（无价目登记的步骤默认冻结待批），之后才可交付。',
    ].join('\n') + '\n');
    return;
  }

  if (command === 'list') {
    const state = store.stewardState();
    if (flags.json) { printJson(state); return; }
    process.stdout.write(`共 ${state.orders.length} 张 v5 工单（同一存储：${state.store.orders_glob}）\n`);
    for (const o of state.orders) process.stdout.write(`\n${printOrder(o, { verbose: false })}\n`);
    if (!state.orders.length) process.stdout.write('还没有工单。用 `order --intent "…"` 或门户首页一句话工作台创建。\n');
    return;
  }

  if (command === 'show') {
    if (!flags.order) throw new Error('show 需要 --order <id>');
    const view = store.getOrderView(String(flags.order));
    if (flags.json) { printJson(view); return; }
    process.stdout.write(`${printOrder(view.order)}\n`);
    return;
  }

  if (command === 'order') {
    let body = {};
    if (flags.body) body = JSON.parse(fs.readFileSync(String(flags.body), 'utf8'));
    if (flags.intent) body.intent = String(flags.intent);
    if (flags.title) body.title = String(flags.title);
    if (flags.family) body.task_family = String(flags.family);
    if (flags.fields?.length) {
      const fields = {};
      for (const pair of flags.fields) { const i = pair.indexOf('='); if (i < 1) throw new Error(`--field 需要 key=value 形式：${pair}`); fields[pair.slice(0, i)] = pair.slice(i + 1); }
      body.fields = fields;
    }
    const view = store.createOrder({ ...body, source: 'chat' }, { defaultSource: 'chat' });
    if (flags.json) { printJson(view); return; }
    process.stdout.write(`${printOrder(view.order, { verbose: false })}\n`);
    process.stdout.write('\n下一步：等 founder 在门户点「批准计划与预算」（未定价步骤默认冻结待批）；批准后 `deliver` 交付。\n');
    return;
  }

  if (command === 'deliver') {
    const orderId = flags.order ? String(flags.order) : '';
    const stepId = flags.step ? String(flags.step) : '';
    if (!orderId) throw new Error('deliver 需要 --order <id>');
    if (!stepId) throw new Error('deliver 需要 --step <步骤 id>');
    if (!flags.file) throw new Error('deliver 需要 --file <本机文件路径>');
    const filePath = path.resolve(String(flags.file));
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error(`找不到交付文件：${filePath}`);
    const content = fs.readFileSync(filePath);
    const input = {
      step_id: stepId,
      title: flags.title ? String(flags.title) : path.basename(filePath),
      kind: flags.kind ? String(flags.kind) : undefined,
      name: path.basename(filePath),
      content,
      note: flags.note ? String(flags.note) : undefined,
      summary: flags.summary ? String(flags.summary) : undefined,
    };
    const view = store.deliver(orderId, input);
    if (flags.json) { printJson(view); return; }
    const last = view.order.artifacts[view.order.artifacts.length - 1];
    process.stdout.write(`✓ 已交付：${last.id} · v${last.version} · ${last.kind} · ${last.title}（${last.size_bytes} 字节，sha256 ${last.sha256.slice(0, 12)}…）\n`);
    process.stdout.write(`  工单 ${view.order.id} 现在：${view.order.display.status_label} · 下一步（${view.order.next_action.owner}）：${view.order.next_action.label}\n`);
    process.stdout.write(`  门户查看：${PORTAL}/#task/${view.order.id}\n`);
    return;
  }

  if (command === 'cost') {
    if (!flags.order) throw new Error('cost 需要 --order <id>');
    const input = { note: flags.note ? String(flags.note) : '' };
    if (bool(flags.unknown)) input.unknown = true; else input.cny = flags.cny;
    const view = store.recordCost(String(flags.order), input);
    if (flags.json) { printJson(view); return; }
    process.stdout.write(`✓ 花费登记：${view.order.budget.actual.status === 'recorded' ? `累计 ¥${view.order.budget.actual.cny}` : '未确认'} · 预算 ${view.order.budget.status} · 工单 ${view.order.display.status_label}\n`);
    if (view.order.budget.frozen) process.stdout.write('  ⚠ 已超上限并冻结：需要 founder 在工单页批准超支后才能继续。\n');
    return;
  }

  if (command === 'block') {
    if (!flags.order) throw new Error('block 需要 --order <id>');
    const view = store.blockOrder(String(flags.order), { reason: flags.reason ? String(flags.reason) : '' });
    if (flags.json) { printJson(view); return; }
    process.stdout.write(`✓ 阻塞已记录：${view.order.id} · ${view.order.next_action.hint}\n`);
    return;
  }

  throw new Error(`未知命令：${command}（用 help 查看）`);
}

try { main(); } catch (error) { fail(error); }
