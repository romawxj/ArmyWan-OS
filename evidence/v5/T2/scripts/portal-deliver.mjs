// Delivers T2 outputs to the REAL portal order through steward CLI (same store as portal).
// Usage: BATCH=1 node evidence/v5/T2/scripts/portal-deliver.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = 'E:/ArmyWan';
process.chdir(ROOT);
const orderId = fs.readFileSync('evidence/v5/T2/portal/order-id.txt', 'utf8').trim();
const batch = process.env.BATCH || '1';
const BASE = 'http://127.0.0.1:4318';

const batches = {
  1: [
    ['s1', 'T2 需求拆解 + 事实/假设清单 + 数据包缺口', 'deliverables/v5/T2/docs/01-brief-and-fact-list.md', 'markdown', 'lead 原始需求逐字保留；H1–H6 假设与 S1–S4 来源型声明；无创始人数据包。', 'v1 · s1 brief/fact list'],
    ['s1', '数据包缺口核查（无创始人数据包）', 'evidence/v5/T2/data-pack-gap.json', 'json', 'organization/ 0 文件；仅内部资料；research brief 为合成 fixture。', 'v1 · data-pack-gap'],
    ['s2', '小红书图文文案 v3（标题/正文/配文/话题标签）', 'deliverables/v5/T2/copy/post.json', 'json', 'post.json revision 3；示例草稿，全文标注假设与 AI 画面。', 'v1 · post v3'],
    ['s2', '声明与引用清单 v2（H1–H6 假设 / S1–S4 来源）', 'deliverables/v5/T2/copy/claims.json', 'json', 'claims.json：6 假设 + 4 来源型 + 13 条不进入分母的推荐语。', 'v1 · claims v2'],
    ['s2', '引用覆盖核对结果（10/10 = 100%）', 'evidence/v5/T2/claims-coverage.json', 'json', 'verify-claims.mjs 实跑：ok=true，coverage_ratio=1，外部商品事实核实 0 条。', 'v1 · claims coverage'],
    ['s3', '01 封面 · 睡前关机仪式（1080×1440）', 'deliverables/v5/T2/images/01-cover.jpg', 'image', 'happywan 视频 A @0.6s 抽帧 + Pillow 文字排版；AI 生成画面（非实拍）。', 'v1 · cover'],
    ['s3', '02 手机放远一点（1080×1440）', 'deliverables/v5/T2/images/02-phone.jpg', 'image', 'happywan 视频 B @1.5s 抽帧 + Pillow 文字排版；AI 生成画面（非实拍）。', 'v1 · page 02'],
    ['s3', '03 抱起这只“月亮”（1080×1440）', 'deliverables/v5/T2/images/03-hero.jpg', 'image', 'happywan 视频 A @1.5s 抽帧 + Pillow 文字排版；产品信息为假设。', 'v1 · page 03'],
    ['s3', '04 针织细节（1080×1440）', 'deliverables/v5/T2/images/04-knit.jpg', 'image', 'happywan 视频 C @2.4s 抽帧 + Pillow 文字排版；可拆洗等为假设。', 'v1 · page 04'],
    ['s3', '05 关大灯，留一盏小夜灯（1080×1440）', 'deliverables/v5/T2/images/05-lamp.jpg', 'image', 'happywan 视频 B @0.6s 抽帧 + Pillow 文字排版；AI 生成画面（非实拍）。', 'v1 · page 05'],
    ['s3', '06 收尾：今晚给自己一个“关机”理由（1080×1440）', 'deliverables/v5/T2/images/06-closing.jpg', 'image', 'happywan 视频 A @2.4s 抽帧 + Pillow 文字排版；不承诺功效、未发布声明。', 'v1 · page 06'],
    ['s3', '六图拼版 contact sheet（3×2，1596×1680）', 'deliverables/v5/T2/layout/contact-sheet.png', 'image', '6 张图按封面→01→02→03→04→05 顺序拼版；底部带声明。', 'v1 · contact sheet'],
    ['s3', '图像来源清单（raw frame/clip/final sha256）', 'evidence/v5/T2/images-manifest.json', 'json', '每张 card 三段 sha256（成品 / raw frame / 源 clip），is_qwen_video_generate_frame=true。', 'v1 · images manifest'],
    ['s4', '合规预检报告（PASS · 0 BLOCK / 0 WARN / 1 INFO）', 'evidence/v5/T2/compliance/report-main.json', 'json', 'repo compliance-preflight.mjs 实跑；report cmp-8def045fcfe8；content_hash 8def045f…', 'v1 · compliance PASS'],
    ['s4', '验收单（PENDING，未签字）', 'deliverables/v5/T2/docs/acceptance-pending.md', 'markdown', '创始人验收 PENDING；signer=null / signature=null / signed_at=null；无数据包。', 'v1 · acceptance sheet PENDING'],
  ],
  2: [
    ['s3', '可评审 HTML 预览（自包含，内联 CSS + base64 图）', 'deliverables/v5/T2/layout/preview.html', 'html', '6 图切换 + 全文 + claims + 合规 + 生成链路 + 双入口 + PENDING 验收。', 'v1 · preview.html'],
    ['s3', '生成链路记录：4 条 happywan 视频 / 12s', 'evidence/v5/T2/video-generation-record.json', 'json', '4 条 qwen_video_generate 任务、文件、sha256、抽帧映射；D 未用。', 'v1 · video record'],
    ['s3', 'qwen_image_generate 尝试记录（0 产出）', 'evidence/v5/T2/image-generation-attempts.json', 'json', '6 次尝试：5×HTTP 403 + 1×本地参数校验失败；0 图产出。', 'v1 · image attempts'],
    ['s4', '合规预检运行日志（4 runs）', 'evidence/v5/T2/preflight-run-log.json', 'json', '主输入 PASS；2 个敏感性变体；阴性对照 BLOCK 18/1/0 exit1。', 'v1 · preflight log'],
    ['s4', '视觉 QA 记录（6 次 qwen_vision_inspect）', 'evidence/v5/T2/vision-qa.json', 'json', '辅助视觉检查；终检 PASS；不替代创始人验收。', 'v1 · vision QA'],
    ['s4', '成本估算（实际未确认）', 'evidence/v5/T2/cost-estimate.json', 'json', 'actual=未确认；视频路径估算 USD 0.60–2.40 UNCONFIRMED_ESTIMATE。', 'v1 · cost estimate'],
    ['s4', '订单记录 order.json（source=portal）', 'evidence/v5/T2/order.json', 'json', '同一 order_id；时间线、模型/角色、calls、成本未确认、rework=2、引用覆盖 100%。', 'v1 · order record'],
    ['s4', '同单双入口证明 dual-entry-proof.json', 'evidence/v5/T2/dual-entry-proof.json', 'json', '同一 order_id 经 /api/v5/orders/<id> 与 /api/v5/steward/state 两入口 HTTP 200 读取。', 'v1 · dual-entry proof'],
    ['s4', '证据索引 evidence-index.md', 'evidence/v5/T2/evidence-index.md', 'markdown', 'T2 全部证据文件、哈希、复算命令与真实/示例边界。', 'v1 · evidence index'],
    ['s4', 'T2 交付说明 docs/v5/T2.md', 'docs/v5/T2.md', 'markdown', '任务结果、合规、双入口、成本/模型、真实 vs 示例、PENDING 验收、复算步骤。', 'v1 · T2 doc'],
  ],
};

const list = batches[batch];
if (!list) throw new Error('BATCH must be 1 or 2');
const log = [];
for (const [step, title, rel, kind, note, summary] of list) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) throw new Error('missing file ' + rel);
  const args = ['apps/steward/v5-chat.mjs', 'deliver', '--order', orderId, '--step', step, '--title', title, '--file', abs, '--kind', kind, '--note', note, '--summary', summary];
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const row = { step, title, file: rel, kind, exit_code: r.status, stdout: (r.stdout || '').trim().slice(-1500), stderr: (r.stderr || '').trim().slice(-1500) };
  log.push(row);
  console.log(`[${r.status === 0 ? 'OK' : 'FAIL'}] ${step} ← ${rel} :: ${(r.stdout || '').split('\n').filter(Boolean).slice(-1)[0] || ''}`);
  if (r.status !== 0) { console.error(r.stderr); break; }
}

fs.writeFileSync(`evidence/v5/T2/portal/deliveries-batch${batch}.json`, JSON.stringify({ schema: 'armywan.t2.deliveries-log.v1', batch: Number(batch), recorded_at: new Date().toISOString(), order_id: orderId, deliveries: log }, null, 2) + '\n');

// Read both entries back and store snapshots (real HTTP statuses).
async function getJson(url) {
  const res = await fetch(url);
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch {}
  return { status: res.status, body, text };
}
const portalGet = await getJson(`${BASE}/api/v5/orders/${orderId}`);
const stewardGet = await getJson(`${BASE}/api/v5/steward/state`);
if (portalGet.status === 200) {
  fs.writeFileSync(`evidence/v5/T2/portal/order-after-batch${batch}.json`, JSON.stringify(portalGet.body, null, 2) + '\n');
  const o = portalGet.body.order;
  const a = o.artifacts || [];
  console.log(`portal order status=${o.status} artifacts=${a.length} current_version=${o.current_version} first_delivery=${o.timing?.first_delivery_at}`);
}
if (stewardGet.status === 200) {
  fs.writeFileSync(`evidence/v5/T2/portal/steward-state-after-batch${batch}.json`, JSON.stringify(stewardGet.body, null, 2) + '\n');
  const list = stewardGet.body.steward?.orders || stewardGet.body.orders || [];
  const hit = list.find((x) => (x.id || x.order_id) === orderId);
  console.log(`steward state=${stewardGet.status} orders=${list.length} same_order_present=${!!hit} status=${hit?.status || 'n/a'}`);
}
fs.writeFileSync(`evidence/v5/T2/portal/readback-batch${batch}.json`, JSON.stringify({ recorded_at: new Date().toISOString(), order_id: orderId, portal_get: { url: `${BASE}/api/v5/orders/${orderId}`, http_status: portalGet.status }, steward_get: { url: `${BASE}/api/v5/steward/state`, http_status: stewardGet.status, orders_count: (stewardGet.body?.steward?.orders || stewardGet.body?.orders || []).length } }, null, 2) + '\n');
