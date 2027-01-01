// Builds evidence/v5/T2/evidence-index.md from the real files on disk (paths, bytes, sha256).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = 'E:/ArmyWan';
process.chdir(ROOT);
const OUT = 'evidence/v5/T2/evidence-index.md';
const ORDER = JSON.parse(fs.readFileSync('evidence/v5/T2/order.json', 'utf8'));
const proof = JSON.parse(fs.readFileSync('evidence/v5/T2/dual-entry-proof.json', 'utf8'));
const cov = JSON.parse(fs.readFileSync('evidence/v5/T2/claims-coverage.json', 'utf8'));

const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const esc = (s) => String(s).replace(/\|/g, '\\|');

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === '__pycache__') continue;
    if (e.name.endsWith('.tmp.txt') || e.name.endsWith('.pyc')) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, acc); else acc.push(f.split(path.sep).join('/'));
  }
  return acc;
}

const PAGE = { '01-cover.jpg': '封面图', '02-phone.jpg': '内页 01 · 手机放远', '03-hero.jpg': '内页 02 · 抱起“月亮”', '04-knit.jpg': '内页 03 · 针织细节', '05-lamp.jpg': '内页 04 · 夜灯与窗', '06-closing.jpg': '内页 05 · 收尾' };
const role = (p) => {
  if (p.startsWith('deliverables/')) {
    const r = p.replace('deliverables/v5/T2/', '');
    if (r === 'copy/post.json') return '文案 v3（标题/封面文案/正文/配文/标签/声明）';
    if (r === 'copy/claims.json') return '声明与引用台账 v2（H1–H6 假设 / S1–S4 来源型）';
    if (r === 'docs/01-brief-and-fact-list.md') return '需求拆解 + 事实/假设清单';
    if (r === 'docs/acceptance-pending.md') return '验收单（PENDING，未签字）';
    if (r.startsWith('images/')) return '成品图 · ' + (PAGE[r.slice(7)] || r.slice(7));
    if (r === 'layout/contact-sheet.png') return '6 图 3×2 拼版（1596×1680）';
    if (r === 'layout/preview.html') return '自包含 HTML 预览（内联 CSS + base64 图）';
    return '';
  }
  if (p === 'docs/v5/T2.md') return 'T2 交付说明';
  const e = p.replace('evidence/v5/T2/', '');
  const exact = {
    'order.json': '订单记录（source=portal；时间线/角色模型/调用/成本/回炉/引用覆盖）',
    'dual-entry-proof.json': '同单双入口证明（portal + steward HTTP 200）',
    'claims-coverage.json': '声明覆盖核对输出（verify-claims：10/10）',
    'founder-acceptance.json': '创始人验收 PENDING（signer/signature/signed_at=null）',
    'data-pack-gap.json': '创始人数据包缺口核查（present=false）',
    'images-manifest.json': '图像来源清单（每卡 成品 sha256 + raw frame sha256 + clip sha256）',
    'video-generation-record.json': 'happywan 视频生成记录（4 条、taskId/requestId/sha256/抽帧映射）',
    'image-generation-attempts.json': 'qwen_image_generate 尝试记录（1 校验 + 5×403，0 图）',
    'vision-qa.json': 'qwen_vision_inspect 视觉 QA 记录（6 次）',
    'cost-estimate.json': '成本估算（actual 未确认；政策区间估算）',
    'preflight-run-log.json': '合规预检运行日志（main + 2 敏感性 + 1 阴性对照）',
    'preflight-run-log.v1.json': '预检运行日志 v1（历史）',
    'preflight-run-log.v2.json': '预检运行日志 v2（历史）',
    'ledger-check-final.json': '最终交付台账校验输出（tools/check-v5-delivery.mjs --json；T2 realPass=true）',
  };
  if (exact[e]) return exact[e];
  if (e.startsWith('compliance/')) {
    const rest = e.slice('compliance/'.length);
    if (rest.startsWith('v1/')) return '预检归档 v1 · ' + rest.slice(3);
    if (rest.startsWith('v2/')) return '预检归档 v2 · ' + rest.slice(3);
    return rest.startsWith('input') ? '预检输入 · ' + rest.slice(6, -5) : '预检报告（最终 v3）· ' + rest.slice(7, -5);
  }
  if (e.startsWith('copy-v1/')) return '文案归档 v1 · ' + e.slice(8);
  if (e.startsWith('copy-v2/')) return '文案归档 v2 · ' + e.slice(8);
  if (e.startsWith('archive/v2-local-illustrations/')) return 'v2 本地示意插画归档（superseded）· ' + e.slice(33);
  if (e.startsWith('generated/clips/')) return e.endsWith('.jsonl') ? 'qwen_video_generate 原始 manifest.jsonl' : 'happywan 原始 mp4（' + fs.statSync(p).size + ' B）';
  if (e.startsWith('generated/frames/')) return 'ffmpeg 抽帧（raw=成品用；cand=候选/评估）· ' + e.slice(20);
  if (e.startsWith('layout-qa/')) return e.endsWith('.png') ? '预览首屏截图 1280px（Chrome headless）' : '打印 QA PDF（非交付物；JS 图不打印）';
  if (e.startsWith('portal/')) {
    if (e === 'portal/order-id.txt') return '门户订单 ID';
    if (e === 'portal/create-request.json') return 'POST /api/v5/orders 请求体';
    if (e === 'portal/create-response.json') return 'POST /api/v5/orders 201 响应';
    if (e === 'portal/create-http.json') return '建单 HTTP 状态/时间';
    if (e === 'portal/approve-plan-request.json') return 'approve-plan 请求';
    if (e === 'portal/approve-plan-response.json') return 'approve-plan 响应（20 KB 订单视图）';
    if (e === 'portal/wake-dc-04-02-request.json') return 'wake dc-04-02 请求';
    if (e === 'portal/wake-dc-04-02-response.json') return 'wake dc-04-02 响应';
    if (e === 'portal/portal-actions-log.json') return '门户动作日志（建单/审批/唤醒）';
    if (e === 'portal/order-after-approval.json') return '订单快照 · 审批+唤醒后';
    if (e === 'portal/order-after-batch1.json') return '订单快照 · batch1（15 件）后';
    if (e === 'portal/order-after-batch2.json') return '订单快照 · batch2（25 件）后';
    if (e === 'portal/steward-state-after-batch1.json') return 'steward state 快照 · batch1 后';
    if (e === 'portal/steward-state-after-batch2.json') return 'steward state 快照 · batch2 后';
    if (e === 'portal/deliveries-batch1.json') return 'batch1 15 件交付日志（退出码/输出）';
    if (e === 'portal/deliveries-batch2.json') return 'batch2 10 件交付日志（退出码/输出）';
    if (e === 'portal/readback-batch1.json') return 'batch1 后两入口回读状态';
    if (e === 'portal/readback-batch2.json') return 'batch2 后两入口回读状态';
    if (e === 'portal/portal-view-response.json') return 'portal GET 响应原文（200）';
    if (e === 'portal/steward-view-response.json') return 'steward GET 响应原文（200）';
    if (e === 'portal/order-final-state.json') return '最终订单状态原文（batch2 后 GET 200，25 件）';
    if (e === 'portal/steward-state-final.json') return '最终 steward state（batch2 后 GET 200）';
    if (e === 'portal/final-readback.json') return '最终双入口读回摘要（14:14:17，25 件，awaiting_acceptance）';
    return '门户证据 · ' + e.slice(7);
  }
  if (e.startsWith('scripts/')) {
    const map = {
      'build-order.mjs': '生成 order.json（真实证据汇总）', 'build-preview.mjs': '生成 preview.html（自包含）', 'build-dual-entry-proof.mjs': '实发两 GET → dual-entry-proof.json',
      'portal-create-order.mjs': '建单脚本（真实 POST）', 'portal-approve-wake.mjs': '批准+唤醒脚本（演示代行）', 'portal-deliver.mjs': 'steward CLI 交付批处理（BATCH=1|2）',
      'build-datapack-gap.mjs': '数据包缺口核查', 'build-preflight-input.mjs': '构造预检输入', 'run-preflight.mjs': '运行仓库预检 4 次', 'verify-claims.mjs': '声明覆盖核对',
      'build-video-record.mjs': '汇总视频/抽帧记录', 'render_layout.py': 'v2 本地示意插画渲染（历史）', 'compose_cards_from_frames.py': 'v3 抽帧 + Pillow 排版 → 6 图/拼版/manifest',
      'inspect-order.mjs': '只读检查订单', 'show-facts.mjs': '打印事实摘要（内部）', 'show-ledger.mjs': '打印 ledger 检查 T2 段（内部）', 'build-evidence-index.mjs': '生成本索引', 'build-final-readback.mjs': 'batch2 后最终双入口读回',
    };
    return '脚本 · ' + (map[e.slice(8)] || e.slice(8));
  }
  return '';
};

const deliv = walk('deliverables/v5/T2');
const docs = ['docs/v5/T2.md'];
const evid = walk('evidence/v5/T2').filter((p) => p !== OUT);
const others = [];

const table = (files) => {
  // evidence-index.md lives at evidence/v5/T2/ → repo root is 3 levels up.
  const rows = files.map((p) => `| [\`${esc(p)}\`](../../../${p}) | ${fs.statSync(p).size} | \`${sha(p)}\` | ${esc(role(p))} |`);
  return rows.join('\n');
};

const totalBytes = (files) => files.reduce((n, p) => n + fs.statSync(p).size, 0);
const L = [];
L.push('# T2 证据索引 — 睡前关机仪式（`' + ORDER.order_id + '`）');
L.push('');
L.push(`- 生成时间：${new Date().toISOString()}（由 \`evidence/v5/T2/scripts/build-evidence-index.mjs\` 扫描落盘文件生成；本文件自身不列入表内）`);
L.push(`- 订单：\`${ORDER.order_id}\` · source \`${ORDER.source}\` · 快照状态 \`${ORDER.status_at_snapshot}\` · rework_count ${ORDER.rework_count} · 引用覆盖 ${cov.covered}/${cov.total_factual_claims} = ${cov.coverage_ratio * 100}%`);
L.push(`- 文件计数：交付物 ${deliv.length} · 证据 ${evid.length} · 文档 ${docs.length} · 合计 ${deliv.length + evid.length + docs.length}（${(totalBytes([...deliv, ...evid, ...docs]) / 1048576).toFixed(1)} MB）`);
L.push('- 每个文件的 SHA-256 均为本索引生成时对磁盘文件实算；图像三段哈希的对照见 `evidence/v5/T2/images-manifest.json` 与 §哈希核对。');
L.push('');
L.push('## 关键结论速查');
L.push('');
L.push('| 项 | 值 | 来源 |');
L.push(`|---|---|---|`);
L.push(`| 双入口 | portal HTTP ${proof.portal.http_status} + steward HTTP ${proof.steward.http_status}；same_order_id=${proof.same_order_id}；同 title/status/artifacts/updated_at=${Object.values(proof.checks).every(Boolean)} | \`dual-entry-proof.json\` |`);
L.push('| 合规 main | verdict PASS；counts 0 BLOCK / 0 WARN / 1 INFO；APPROVED | `compliance/report-main.json`（cmp-8def045fcfe8） |');
L.push('| 引用覆盖 | 10/10 = 100%（H1–H6 假设 6 + S1–S4 来源 4；外部商品事实核实 0；推荐语 13 不计） | `claims-coverage.json` |');
L.push('| 创始人验收 | PENDING（signer/signature/signed_at=null；无数据包） | `founder-acceptance.json` |');
L.push('| 成本 | 未确认（无账单）；估算仅政策区间：视频 $0.60–2.40、未执行的图片路径 $0.12–0.48 | `cost-estimate.json` |');
L.push('| 回炉 | rework_count=2（R1/R2 内容修订）+ layout_qa_fix_rounds=3；创始人批注 0 | `order.json` |');
L.push('| 图像 | 6 × 1080×1440 + 拼版 1596×1680；AI 视频抽帧（happywan）+ Pillow 排版；非照片 | `images-manifest.json` |');
L.push('| 发布 | 未发布（published=false；无平台/投放/链接/商单） | `order.json.external_actions` |');
L.push('');
L.push('## 边界（真实 vs 示例 vs 未做）');
L.push('');
L.push('- **真实**：门户订单（HTTP 201 建单、approve-plan/唤醒、25 件交付、两入口 HTTP 200）；4 条 happywan 视频生成；ffmpeg 抽帧 + Pillow 排版；仓库合规预检 4 次实跑；qwen_vision_inspect 6 次；claims 校验实跑。');
L.push('- **AI 生成**：6 图背景全部为 AI 生成视频帧（qwen_video_generate / happywan），非实拍；qwen_image_generate 因 5×HTTP 403 + 1 校验失败 0 产出（见 `image-generation-attempts.json`）。文案为 AI 写的示例草稿。');
L.push('- **示例假设**：产品名/形态/55×35cm/可拆洗针织外套/弯月形挂饰（H1–H4）、第一人称体验（H5–H6）都是假设；无创始人数据包（`data-pack-gap.json`）。');
L.push('- **未做/PENDING**：创始人验收与签字；发布；投放；创始人批注修订。');
L.push('');
L.push('## 哈希核对（images-manifest ↔ 磁盘）');
L.push('');
const man = JSON.parse(fs.readFileSync('evidence/v5/T2/images-manifest.json', 'utf8'));
let allOk = true;
L.push('| 卡片 | 成品 sha256 ✓ | raw frame sha256 ✓ | 源 clip sha256 ✓ |');
L.push('|---|---|---|---|');
for (const c of man.cards) {
  const a = sha(c.file) === c.sha256;
  const b = sha(c.frame.raw_frame) === c.frame.raw_sha256;
  const d = sha(c.source_clip.file) === c.source_clip.sha256;
  if (!(a && b && d)) allOk = false;
  L.push(`| ${c.file.split('/').pop()} | ${a ? 'match' : 'MISMATCH'} | ${b ? 'match' : 'MISMATCH'} | ${d ? 'match' : 'MISMATCH'} |`);
}
const cs = man.contact_sheet;
if (cs && cs.sha256) { const ok = sha(cs.file) === cs.sha256; if (!ok) allOk = false; L.push(`| contact-sheet | ${ok ? 'match' : 'MISMATCH'} | — | — |`); }
L.push('');
L.push(`**全部三段哈希一致：${allOk ? '是' : '否（需修）'}。**`);
L.push('');
L.push('## 交付物（deliverables/v5/T2）');
L.push('');
L.push('| 路径（仓库相对） | 字节 | SHA-256 | 说明 |');
L.push('|---|---:|---|---|');
L.push(table(deliv));
L.push('');
L.push('## 文档');
L.push('');
L.push('| 路径 | 字节 | SHA-256 | 说明 |');
L.push('|---|---:|---|---|');
L.push(table(docs));
L.push('');
L.push('## 证据（evidence/v5/T2）');
L.push('');
L.push('| 路径（仓库相对） | 字节 | SHA-256 | 说明 |');
L.push('|---|---:|---|---|');
L.push(table(evid));
L.push('');
L.push('## 复算命令');
L.push('');
L.push('```powershell');
L.push('cd E:\\ArmyWan');
L.push('node evidence/v5/T2/scripts/verify-claims.mjs            # 10/10, ok=true');
L.push('node evidence/v5/T2/scripts/run-preflight.mjs           # main PASS + 2 sensitivity + negative BLOCK');
L.push('node evidence/v5/T2/scripts/build-dual-entry-proof.mjs  # 需 127.0.0.1:4318 在线；两入口 HTTP 200');
L.push('node evidence/v5/T2/scripts/build-order.mjs');
L.push('node evidence/v5/T2/scripts/build-preview.mjs');
L.push('node tools/check-v5-delivery.mjs --json                 # T2: realPass=true, blockers=[], gaps=[]');
L.push('Get-FileHash deliverables\\v5\\T2\\images\\*.jpg -Algorithm SHA256   # 对照 images-manifest.json');
L.push('```');
L.push('');
L.push('## 不含 / 不要误用');
L.push('');
L.push('- `layout-qa/preview.pdf` 仅是打印 QA 留档（JS 图不打印），**不是交付预览**；评审请开 `deliverables/v5/T2/layout/preview.html`。');
L.push('- `archive/v2-local-illustrations/`、`copy-v1/`、`copy-v2/`、`compliance/v1|v2/` 是历史版本（superseded），不要当最终稿。');
L.push('- 本索引不包含 `evidence/v5/T2/scripts/__pycache__` 等运行缓存；`order.json` 的 `snapshot_file` 指向 batch2 哨兵（若为 batch2 之后）。');
L.push('');

fs.writeFileSync(OUT, L.join('\n') + '\n');
console.log('wrote', OUT, 'deliverables', deliv.length, 'evidence', evid.length, 'docs', docs.length, 'hashes_ok', allOk);
