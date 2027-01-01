// Build evidence/v5/T3/README.md (JSON index) for order T3-2027-01-budget.
// Usage: node evidence/v5/T3/provenance/build_index.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const EV = path.join(REPO, 'evidence/v5/T3');
const DEL = path.join(REPO, 'deliverables/v5/T3');

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const rel = (p) => path.relative(REPO, p).split(path.sep).join('/');
const art = (p, role) => {
  const abs = path.isAbsolute(p) ? p : path.join(REPO, p);
  if (!fs.existsSync(abs)) return null;
  const st = fs.statSync(abs);
  return { path: rel(abs), role, bytes: st.size, sha256: sha256(abs) };
};

const list = [];
const add = (p, role) => { const a = art(p, role); if (a) list.push(a); };
add('deliverables/v5/T3/report.md', '主报告（结论 + 限定 + 复现说明）');
add('deliverables/v5/T3/README.md', '交付入口 / 快速复算');
add('deliverables/v5/T3/model/calculate.mjs', '预算模型生成器（确定性）');
add('deliverables/v5/T3/model/verify.mjs', '独立验证器（不 import calculate）');
add('deliverables/v5/T3/model/test.mjs', 'node:test 测试（23 条）');
add('deliverables/v5/T3/model/sources.json', '8 个来源元数据：URL、抓取时间、哈希、标题');
add('deliverables/v5/T3/model/pricing-inputs.json', '42 facts + 5 rules，每条含 quote+regex');
add('deliverables/v5/T3/model/assumptions.json', '22 条假设 H01–H22');
add('deliverables/v5/T3/model/claims.json', '30 条 claims（S/H/calc 证据指针）');
add('deliverables/v5/T3/outputs/budget.json', '单条/月度成本、Runway 优化、上限、敏感性、阈值');
add('deliverables/v5/T3/outputs/monte-carlo.json', '10,000 次蒙特卡洛（seed 20270101）');
add('deliverables/v5/T3/outputs/sensitivity-retake.csv', 'r 敏感性 CSV');
add('deliverables/v5/T3/outputs/sensitivity-resolution.csv', '分辨率敏感性 CSV');
add('evidence/v5/T3/order-record.json', '订单记录（§8 字段；费用未确认；验收 PENDING）');
add('evidence/v5/T3/timeline.json', '时间线（含人工等待=0）');
add('evidence/v5/T3/founder-acceptance.json', '创始人验收记录（PENDING，未签字）');
add('evidence/v5/T3/verification-output.json', '验证器最终输出（机器可读）');
add('evidence/v5/T3/sources-manifest.json', '来源清单副本（与 model/sources.json 相同）');
add('evidence/v5/T3/source-url-check.txt', '8 个 URL 在线/重定向复核（快照抓取后）');
add('evidence/v5/T3/source-url-check.ps1', '在线复核脚本（可重跑）');
add('docs/v5/T3.md', 'v5 T3 索引页');
for (const f of fs.readdirSync(path.join(DEL, 'model/sources')).sort()) {
  if (f.endsWith('.html') || f.endsWith('.txt')) add(`deliverables/v5/T3/model/sources/${f}`, '来源快照（交付包内）');
}
for (const f of fs.readdirSync(path.join(HERE)).sort()) add(path.join(HERE, f), '溯源构建脚本');

let verification = null;
const vo = path.join(EV, 'verification-output.json');
if (fs.existsSync(vo)) {
  const v = JSON.parse(fs.readFileSync(vo, 'utf8'));
  verification = {
    pass: v.pass,
    checks_total: v.checks_total,
    checks_passed: v.checks_passed,
    failed: v.failed,
    generated_at_utc: v.generated_at_utc,
    command: v.command || null,
    categories: (v.categories || []).map((c) => ({ name: c.name, checks: c.checks, failed: c.failed })),
    summary: v.summary || null,
    note: '该输出由独立验证器 verify.mjs 生成；此处为摘要，完整明细见 verification-output.json。'
  };
}

let order = null;
try { order = JSON.parse(fs.readFileSync(path.join(EV, 'order-record.json'), 'utf8')); } catch {}
const fa = JSON.parse(fs.readFileSync(path.join(EV, 'founder-acceptance.json'), 'utf8'));

const index = {
  schema: 'armywan.v5.t3.evidence-index.v1',
  order_id: 'T3-2027-01-budget',
  task_board_ref: 'task-13',
  type: 'T3 non-content complex task — budget_model',
  title: 'ArmyWan v5 AI 短视频月度预算测算（30 条/月，15 s 竖屏）',
  generated_at_local: new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }) + '+08:00',
  status: verification && verification.pass === true ? 'ready_for_founder_review' : 'in_progress',
  founder_acceptance: fa.status,
  founder_acceptance_path: 'evidence/v5/T3/founder-acceptance.json',
  cost_status: order && order.cost ? order.cost.status : '未确认',
  verification,
  citation_coverage: order ? order.citation_coverage : null,
  sources: {
    count: 8,
    fetched_date_utc: '2027-01-01',
    manifest: 'deliverables/v5/T3/model/sources.json',
    evidence_manifest: 'evidence/v5/T3/sources-manifest.json',
    snapshots_dir: 'evidence/v5/T3/sources/',
    hashes_note: '每个来源的 SHA-256 在 sources.json 与 artifacts[] 中；verify.mjs 会重新计算 HTML 哈希并重抽价格 quote。'
  },
  rework_count: order ? order.rework_count : null,
  human_wait: order && order.timeline ? order.timeline.human_wait : null,
  total_artifacts: list.length,
  artifacts: list,
  how_to_verify: [
    'cd E:\\ArmyWan',
    'node deliverables/v5/T3/model/calculate.mjs',
    'node deliverables/v5/T3/model/verify.mjs --out evidence/v5/T3/verification-output.json',
    'node --test deliverables/v5/T3/model/test.mjs'
  ],
  reading_order: [
    'deliverables/v5/T3/report.md',
    'deliverables/v5/T3/README.md',
    'evidence/v5/T3/verification-output.json',
    'evidence/v5/T3/order-record.json',
    'evidence/v5/T3/founder-acceptance.json'
  ],
  state_notes: [
    '创始人验收 = PENDING：founder-acceptance.json 的 signature/accepted_at 为 null；不得由代理代签。',
    '费用 = 未确认：无真实账单；报告中的预算为公开列表价 + 22 条假设的测算，不是实际花费或已批预算。',
    '8 个引用来源均抓取于 2027-01-01（UTC 时间与哈希见 sources.json）；失败/遮挡的探测未用作引用。',
    '本索引由 evidence/v5/T3/provenance/build_index.mjs 生成；任何人工改动请重新运行验证器。'
  ]
};
fs.writeFileSync(path.join(EV, 'README.md'), JSON.stringify(index, null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ wrote: 'evidence/v5/T3/README.md', artifacts: list.length, verification: verification ? { pass: verification.pass, checks_total: verification.checks_total, checks_passed: verification.checks_passed } : null, founder_acceptance: index.founder_acceptance }, null, 1));
