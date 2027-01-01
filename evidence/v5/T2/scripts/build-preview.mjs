// Builds deliverables/v5/T2/layout/preview.html — self-contained (inline CSS + base64 images).
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'E:/ArmyWan';
process.chdir(ROOT);
const P = (p) => path.join(ROOT, p);
const read = (p) => JSON.parse(fs.readFileSync(P(p), 'utf8'));
const exists = (p) => fs.existsSync(P(p));
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const order = read('evidence/v5/T2/order.json');
const post = read('deliverables/v5/T2/copy/post.json');
const claims = read('deliverables/v5/T2/copy/claims.json');
const cov = read('evidence/v5/T2/claims-coverage.json');
const main = read('evidence/v5/T2/compliance/report-main.json');
const preLog = read('evidence/v5/T2/preflight-run-log.json');
const manifest = read('evidence/v5/T2/images-manifest.json');
const video = read('evidence/v5/T2/video-generation-record.json');
const attempts = read('evidence/v5/T2/image-generation-attempts.json');
const vision = read('evidence/v5/T2/vision-qa.json');
const cost = read('evidence/v5/T2/cost-estimate.json');
const gap = read('evidence/v5/T2/data-pack-gap.json');
const snap = read('evidence/v5/T2/' + (order.timestamps.snapshot_file || 'portal/order-after-approval.json').replace(/^evidence\/v5\/T2\//, ''));
const o = snap.order || snap;
const proof = exists('evidence/v5/T2/dual-entry-proof.json') ? read('evidence/v5/T2/dual-entry-proof.json') : null;
const dual = order.dual_entry_summary || (proof && proof.summary) || null;

const labels = { cover: '封面', phone: '手机放远', hero: '月亮入怀', knit: '针织细节', lamp: '小夜灯', closing: '收尾' };
const pageKeys = manifest.cards.map((c) => c.page);
const IMG = {};
manifest.cards.forEach((c) => {
  const k = c.page === 'cover' ? 'cover' : c.page;
  IMG[k] = 'data:image/jpeg;base64,' + fs.readFileSync(P(c.file)).toString('base64');
});
const contactB64 = 'data:image/png;base64,' + fs.readFileSync(P(manifest.contact_sheet.file)).toString('base64');

const status = o.status || order.status_at_snapshot;
const statusLabel = o.display?.status_label || status;
const pending = status !== 'awaiting_acceptance' && status !== 'accepted';
const statusText = status === 'awaiting_acceptance' ? '待创始人验收（PENDING）' : status === 'in_progress' ? '执行中（产出待挂回）' : status;

// ---- claims / coverage table ----
const covById = {};
(cov.claims || []).forEach((c) => { covById[c.id] = c; });
const claimRows = claims.claims.map((c) => {
  const hit = covById[c.id] || {};
  const ok = c.status === 'hypothesis' ? '假设（已标注）' : (hit.found ? '有来源 · 已覆盖' : '缺失');
  const badge = c.status === 'hypothesis' ? 'b-hyp' : 'b-ok';
  return `<tr><td class="mono">${esc(c.id)}</td><td>${esc(c.kind || '')}</td><td><span class="badge ${badge}">${esc(ok)}</span><br><span class="tiny">${esc(c.status)}</span></td><td>${esc(c.excerpt)}</td><td class="tiny">${c.evidence_ref ? `<span class="mono">${esc(c.evidence_ref)}</span>` : esc(c.why || '假设示例，无外部来源')}</td></tr>`;
}).join('\n');

// ---- compliance rows ----
const compRows = preLog.runs.map((r) => `<tr><td class="mono">${esc(r.key)}</td><td>${esc(r.label)}</td><td><span class="badge ${r.verdict === 'PASS' ? 'b-ok' : r.verdict === 'BLOCK' ? 'b-bad' : 'b-warn'}">${esc(r.verdict)}</span></td><td>${r.counts.block} / ${r.counts.warn} / ${r.counts.info}</td><td>${esc(r.approval)}</td><td>exit ${r.exit_code}</td></tr>`).join('\n');
const findingRows = main.findings.map((f) => `<tr><td class="mono">${esc(f.finding_id)}</td><td class="mono">${esc(f.rule_id)}</td><td><span class="badge ${f.severity === 'INFO' ? 'b-info' : f.severity === 'WARN' ? 'b-warn' : 'b-bad'}">${esc(f.severity)}</span></td><td>${esc(f.title)}</td><td>${esc(f.message)}</td><td class="tiny">${esc(f.location || f.field || '')}</td></tr>`).join('\n');

// ---- video clips rows ----
const clipRows = video.clips.map((c) => `<tr><td class="mono">${esc(c.tag)}</td><td class="mono tiny">${esc(c.task_id)}</td><td>${esc(c.resolution)} · ${c.duration_s}s</td><td>${esc((c.created_at || '').replace('T', ' ').replace('Z', 'Z'))}</td><td>${c.tag === 'D' ? '<span class="badge b-warn">生成并评估，未用</span>' : esc(c.label)}</td></tr>`).join('\n');

// ---- card/frame rows ----
const frameRows = manifest.cards.map((c) => {
  const tag = c.source_clip.tag || c.source_clip.label || '';
  return `<tr><td class="mono">${esc(path.basename(c.file))}</td><td>${esc(labels[c.page] || c.page)}</td><td class="tiny mono">${esc(c.frame.raw_frame.split('/').pop())}</td><td>${c.frame.frame_time_s}s</td><td class="tiny mono">${esc(c.sha256.slice(0, 16))}…</td></tr>`;
}).join('\n');

// ---- timeline rows ----
const timeline = (order.work_timeline || []).map((t) => `<li><span class="tl-time">${esc(t.at)}</span><span class="tl-text">${esc(t.event)}</span></li>`).join('\n');

// ---- images JSON for gallery ----
const imgScript = 'const IMG = ' + JSON.stringify(IMG) + ';\nconst META = ' + JSON.stringify(manifest.cards.reduce((a, c) => { a[c.page] = { label: labels[c.page] || c.page, file: c.file.split('/').pop(), tag: c.source_clip.tag || '', time: c.frame.frame_time_s }; return a; }, {})) + ';';

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>T2 图文种草预览 · ${esc(post.title)} · 示例草稿</title>
<style>
:root{--ink:#18212d;--ink2:#39424f;--muted:#6e7581;--paper:#f4efe6;--card:#fffdf8;--line:#e0d8c9;--navy:#132033;--cream:#f3e7d1;--amber:#b97a2f;--good:#1c7550;--warn:#8d6413;--bad:#a63a2b;--info:#2c5f91}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--ink);font-family:"PingFang SC","Microsoft YaHei","Noto Sans SC",system-ui,sans-serif;line-height:1.78;font-size:15.5px;-webkit-font-smoothing:antialiased}
a{color:#7a4a22}
.wrap{max-width:1140px;margin:0 auto;padding:0 26px}
.mono{font-family:"Cascadia Mono","SFMono-Regular",Consolas,monospace}
.tiny{font-size:12px;color:var(--muted);line-height:1.55}
.ribbon{background:#101a29;color:#f2e5cc;text-align:center;font-size:12.5px;letter-spacing:.3px;padding:8px 14px}
.hero{background:radial-gradient(900px 420px at 82% -10%,#3a2f24 0%,rgba(58,47,36,0) 62%),linear-gradient(160deg,#132033 0%,#1b2a3e 62%,#273343 100%);color:#f5eee2;padding:46px 0 38px}
.kicker{font-size:12px;letter-spacing:2.6px;text-transform:uppercase;color:#d7b98c;font-weight:600}
h1{font-family:"Songti SC","STZhongsong","SimSun",Georgia,serif;font-weight:700;font-size:clamp(28px,4.2vw,46px);line-height:1.28;margin:14px 0 10px;letter-spacing:.5px}
.hero p.lead{max-width:780px;color:#cfd6de;margin:0 0 22px;font-size:15.5px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{border:1px solid rgba(240,225,200,.28);background:rgba(255,255,255,.05);border-radius:999px;padding:4px 12px;font-size:12.5px;color:#e7dcc8}
.chip.good{border-color:rgba(97,196,148,.55);color:#b6ecd0;background:rgba(28,117,80,.22)}
.chip.warn{border-color:rgba(231,180,90,.55);color:#f4d79d;background:rgba(141,100,19,.25)}
nav.toc{position:sticky;top:0;z-index:40;background:rgba(244,239,230,.94);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
nav.toc .wrap{display:flex;gap:4px;overflow-x:auto;padding-top:9px;padding-bottom:9px}
nav.toc a{text-decoration:none;color:var(--ink2);font-size:13px;padding:4px 11px;border-radius:999px;white-space:nowrap}
nav.toc a:hover{background:#e9e0cf;color:#111}
section{padding:46px 0 8px}
.sec-head{display:flex;align-items:baseline;gap:14px;margin-bottom:6px}
.sec-no{font-family:Georgia,serif;color:var(--amber);font-size:13px;letter-spacing:1.6px;font-weight:700}
h2{font-family:"Songti SC","STZhongsong","SimSun",Georgia,serif;font-size:clamp(22px,2.6vw,29px);margin:0;letter-spacing:.3px}
.sec-sub{color:var(--muted);margin:2px 0 20px;max-width:860px;font-size:14.5px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 1px 0 rgba(30,25,15,.03);padding:22px}
.grid-a{display:grid;grid-template-columns:minmax(0,500px) minmax(0,1fr);gap:34px;align-items:start}
.shotwrap{position:relative}
#shot{width:100%;display:block;border-radius:18px;box-shadow:0 18px 40px rgba(18,25,38,.22);border:1px solid #d9cfbd}
.shotcap{display:flex;justify-content:space-between;gap:10px;margin-top:9px;font-size:12px;color:var(--muted)}
.thumbs{display:grid;grid-template-columns:repeat(6,1fr);gap:7px;margin-top:12px}
.thumbs button{appearance:none;border:1px solid var(--line);background:#fbf7ef;border-radius:10px;padding:7px 2px 6px;cursor:pointer;font:inherit;color:var(--ink2);font-size:11.5px;line-height:1.3;text-align:center}
.thumbs button b{display:block;font-family:Georgia,serif;font-size:13px;color:var(--ink)}
.thumbs button[aria-pressed="true"]{border-color:var(--amber);box-shadow:0 0 0 1px var(--amber) inset;background:#fff4e1}
.postcard h3{font-family:"Songti SC","STZhongsong","SimSun",serif;font-size:25px;line-height:1.45;margin:0 0 6px}
.postmeta{display:flex;gap:8px;align-items:center;margin-bottom:12px;font-size:12px;color:var(--muted)}
.avatar{width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,#1d2d44,#3d5069);color:#f6e7cd;display:inline-flex;align-items:center;justify-content:center;font-family:Georgia,serif;font-size:13px}
.postbody{font-size:15px;color:#2a3340}
.postbody p{margin:.55em 0}
.postbody p:first-child{margin-top:0}
.postbody .em{color:#1a2432;font-weight:600}
.captionbox{margin-top:14px;background:#f6f1e6;border:1px dashed #d8cbb5;border-radius:12px;padding:12px 14px;font-size:13px;color:#464e59}
.tags{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}
.tag{background:#eef3f8;color:#2f5b86;border-radius:999px;padding:3px 11px;font-size:12.5px}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:16px 0 22px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:15px 17px}
.stat .v{font-family:Georgia,serif;font-size:30px;line-height:1.2;color:var(--ink)}
.stat .l{font-size:12px;color:var(--muted);letter-spacing:.4px}
.stat .m{font-size:11.5px;color:var(--muted);margin-top:4px}
.tblwrap{overflow-x:auto;border:1px solid var(--line);border-radius:14px;background:var(--card)}
table.tbl{width:100%;border-collapse:collapse;font-size:13px;min-width:760px}
.tbl th{text-align:left;font-size:11.5px;letter-spacing:.7px;text-transform:uppercase;color:#6f6552;background:#efe9dc;padding:9px 12px;font-weight:600;white-space:nowrap}
.tbl td{padding:10px 12px;border-top:1px solid #ece5d8;vertical-align:top}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:600;letter-spacing:.2px;white-space:nowrap}
.b-ok{background:#e2f2e9;color:var(--good)}
.b-hyp{background:#f7ecd6;color:#845c13}
.b-warn{background:#f9edd2;color:var(--warn)}
.b-bad{background:#f8e0db;color:var(--bad)}
.b-info{background:#e3edf6;color:var(--info)}
.verdict{display:flex;flex-wrap:wrap;gap:22px;align-items:center;background:linear-gradient(135deg,#f6fbf7,#fffdf8);border:1px solid #cfe3d6;border-radius:16px;padding:22px 24px;margin-bottom:16px}
.verdict .big{font-family:Georgia,serif;font-size:46px;line-height:1;color:var(--good);letter-spacing:1px}
.verdict .meta{font-size:13px;color:var(--ink2)}
.verdict .meta b{font-weight:600}
.note{border-left:3px solid var(--amber);background:#fbf4e6;padding:11px 15px;border-radius:0 10px 10px 0;font-size:13.5px;color:#4f4229;margin:14px 0}
ul.clean{margin:10px 0;padding-left:1.25em}
ul.clean li{margin:.32em 0}
.images-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:16px}
figure.fig{margin:0;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:9px 9px 11px;cursor:zoom-in}
figure.fig img{width:100%;display:block;border-radius:9px}
figure.fig figcaption{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:8px 4px 0;font-size:12.5px;color:var(--ink2)}
figure.fig figcaption .t{font-weight:600;font-family:"Songti SC","SimSun",serif;font-size:14px}
.contact{margin-top:18px;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px}
.contact img{width:100%;display:block;border-radius:9px}
.contact figcaption{font-size:12px;color:var(--muted);padding:8px 4px 2px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.kv{display:grid;grid-template-columns:142px 1fr;gap:6px 12px;font-size:13px}
.kv dt{color:var(--muted)}
.kv dd{margin:0;word-break:break-word}
.timeline{list-style:none;margin:12px 0 0;padding:0 0 0 4px}
.timeline li{display:grid;grid-template-columns:190px 1fr;gap:12px;padding:7px 0 7px 16px;border-left:2px solid #e2d5bf;position:relative;font-size:13px}
.timeline li:before{content:"";position:absolute;left:-5px;top:14px;width:8px;height:8px;border-radius:50%;background:var(--amber)}
.tl-time{color:var(--muted);font-size:12px;font-family:"Cascadia Mono",Consolas,monospace}
.pending{border:2px dashed #c9a25d;background:repeating-linear-gradient(135deg,#fffaf0,#fffaf0 12px,#fbf3e2 12px,#fbf3e2 24px);border-radius:16px;padding:26px 28px}
.pending .stamp{font-family:Georgia,serif;font-size:38px;letter-spacing:4px;color:#9a6a12;line-height:1.1}
.pending p{max-width:800px}
footer{margin-top:52px;padding:26px 0 48px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px}
footer a{margin-right:10px}
#lightbox{display:none;position:fixed;inset:0;z-index:100;background:rgba(11,16,24,.93);align-items:center;justify-content:center;flex-direction:column;padding:22px;cursor:zoom-out}
#lightbox.on{display:flex}
#lightbox img{max-width:min(92vw,760px);max-height:84vh;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.5)}
#lightbox .lbcap{color:#e8dfcc;font-size:13px;margin-top:12px;text-align:center}
@media (max-width:920px){.grid-a{grid-template-columns:1fr}.two{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}.images-grid{grid-template-columns:repeat(2,1fr)}}
@media (max-width:620px){.images-grid{grid-template-columns:1fr}.stats{grid-template-columns:1fr 1fr}.timeline li{grid-template-columns:1fr}.thumbs{grid-template-columns:repeat(3,1fr)}.wrap{padding:0 16px}.kv{grid-template-columns:1fr}}
@media print{nav.toc{display:none}.hero{background:#132033 !important;-webkit-print-color-adjust:exact}}
</style>
</head>
<body>
<div class="ribbon">示例草稿 · 未发布 · AI 生成画面（视频抽帧，非实拍）· 产品信息为假设 · 无创始人数据包 · 创始人验收 PENDING</div>
<header class="hero">
  <div class="wrap">
    <div class="kicker">ArmyWan-OS v5 · T2 图文种草 · 交付预览</div>
    <h1>${esc(post.title)}</h1>
    <p class="lead">一组「睡前关机仪式」小红书图文示例：1 张封面 + 5 张内页（1080×1440），6 张图全部来自 qwen_video_generate（happywan）真实生成的视频抽帧，再由本地 Pillow 排版叠加文字；合规预检真实运行，结果为 PASS（0 BLOCK）；门户单已创建并挂回产出，等待创始人验收。</p>
    <div class="chips">
      <span class="chip">门户单 ${esc(order.order_id)}</span>
      <span class="chip">source = ${esc(order.source)}</span>
      <span class="chip">post v${esc(post.revision)} · 修订 ${esc(order.rework_count)} 轮</span>
      <span class="chip">6 图 · 3:4 · 1080×1440</span>
      <span class="chip good">合规 PASS · 0 BLOCK / 0 WARN / 1 INFO</span>
      <span class="chip warn">状态：${esc(statusText)}</span>
      <span class="chip warn">创始人验收 PENDING</span>
    </div>
  </div>
</header>
<nav class="toc"><div class="wrap">
  <a href="#preview">01 图文预览</a><a href="#images">02 六图与拼版</a><a href="#claims">03 声明与引用</a><a href="#compliance">04 合规预检</a><a href="#provenance">05 生成链路</a><a href="#order">06 订单与双入口</a><a href="#acceptance">07 验收 PENDING</a>
</div></nav>

<main class="wrap">
<section id="preview">
  <div class="sec-head"><span class="sec-no">01</span><h2>图文预览</h2></div>
  <p class="sec-sub">左侧为按小红书图文节奏排的 6 张内页（点缩略图切换）；右侧为同一份 post.json 的标题、正文、配文与话题标签。图片上的每一行声明都是图片本身的一部分，不是网页叠加的。</p>
  <div class="grid-a">
    <div>
      <div class="shotwrap"><img id="shot" alt="封面：睡前关机仪式" src="${IMG.cover}"></div>
      <div class="shotcap"><span id="shotcap-l">01 · 封面</span><span id="shotcap-r">1080×1440 · AI 生成画面（视频抽帧）</span></div>
      <div class="thumbs" role="group" aria-label="切换六张图">
        ${manifest.cards.map((c, i) => `<button type="button" data-key="${esc(c.page)}" aria-pressed="${i === 0 ? 'true' : 'false'}"><b>${String(i + 1).padStart(2, '0')}</b>${esc(labels[c.page] || c.page)}</button>`).join('\n        ')}
      </div>
      <p class="tiny" style="margin-top:10px">点击缩略图切换；点开大图可放大（ESC 关闭）。原图：<span class="mono">deliverables/v5/T2/images/</span>。</p>
    </div>
    <article class="postcard card">
      <div class="postmeta"><span class="avatar">月</span><span><b style="color:#2a3340">ArmyWan 示例草稿</b> · 小红书图文 · 未发布</span></div>
      <h3>${esc(post.title)}</h3>
      <div class="postbody">
        ${post.script.map((p) => `<p>${esc(p)}</p>`).join('\n        ')}
      </div>
      <div class="captionbox"><b>发布配文：</b>${esc(post.caption)}</div>
      <div class="tags">${post.hashtags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>
    </article>
  </div>
</section>

<section id="images">
  <div class="sec-head"><span class="sec-no">02</span><h2>六图与拼版</h2></div>
  <p class="sec-sub">6 张 1080×1440 JPG（≥ 8 KB）与一张 3×2 拼版。每张图的底图是 happywan 视频的一帧，上层的标题、说明、AI 声明由 Pillow 绘制。</p>
  <div class="images-grid">
    ${manifest.cards.map((c, i) => `<figure class="fig" data-key="${esc(c.page)}"><img data-shot="${esc(c.page)}" alt="${esc(labels[c.page] || c.page)}"><figcaption><span class="t">${String(i + 1).padStart(2, '0')} · ${esc(labels[c.page] || c.page)}</span><span class="mono" data-meta="${esc(c.page)}"></span></figcaption></figure>`).join('\n    ')}
  </div>
  <figure class="contact"><img alt="六图拼版 contact sheet" src="${contactB64}"><figcaption><span>拼版 · contact-sheet.png · ${manifest.contact_sheet.width}×${manifest.contact_sheet.height}</span><span class="mono">${esc(manifest.contact_sheet.sha256.slice(0, 24))}…</span></figcaption></figure>
</section>

<section id="claims">
  <div class="sec-head"><span class="sec-no">03</span><h2>事实、假设与引用覆盖</h2></div>
  <p class="sec-sub">无创始人数据包：产品名称 / 尺寸 / 材质 / 挂饰 / 第一人称体验全部是按 lead 简报写的假设示例（H1–H6），并在正文与图上逐条标注；4 条来源型声明（S1–S4）指向真实证据文件。覆盖率 100% 指「每条声明都有来源或假设标记」，不代表外部商品事实已核实（0 条）。</p>
  <div class="stats">
    <div class="stat"><div class="l">可核查声明</div><div class="v">${cov.total_factual_claims}</div><div class="m">6 假设 + 4 来源型</div></div>
    <div class="stat"><div class="l">引用覆盖</div><div class="v">${Math.round(cov.coverage_ratio * 100)}%</div><div class="m">${cov.covered} / ${cov.total_factual_claims} 已覆盖 · 校验 ${cov.ok ? '通过' : '待重跑'}</div></div>
    <div class="stat"><div class="l">外部商品事实核实</div><div class="v">${cov.verified_external_product_facts}</div><div class="m">无数据包，0 条真实商品依据</div></div>
    <div class="stat"><div class="l">不进分母的推荐语</div><div class="v">${cov.recommendations_excluded_from_denominator}</div><div class="m">主观推荐 / 氛围句，已单独列出</div></div>
  </div>
  <div class="tblwrap"><table class="tbl">
    <thead><tr><th>ID</th><th>类型</th><th>状态</th><th>原文摘录</th><th>依据 / 假设理由</th></tr></thead>
    <tbody>${claimRows}</tbody>
  </table></div>
  <p class="tiny" style="margin-top:10px">校验脚本：<span class="mono">evidence/v5/T2/scripts/verify-claims.mjs</span> → <span class="mono">evidence/v5/T2/claims-coverage.json</span>（evaluated_at ${esc(cov.evaluated_at)}，ok=${cov.ok}）。</p>
</section>

<section id="compliance">
  <div class="sec-head"><span class="sec-no">04</span><h2>合规预检（真实运行）</h2></div>
  <p class="sec-sub">使用仓库现有 <span class="mono">skills/armywan-content-preflight/scripts/compliance-preflight.mjs</span> 对最终 post（post v3 / claims v2）真实运行 4 次：主输入、两个敏感性变体、一个阴性对照。主输入无 BLOCK、无 WARN；阴性对照被 BLOCK 证明规则生效。</p>
  <div class="verdict">
    <div class="big">${esc(main.verdict)}</div>
    <div class="meta"><b>0 BLOCK · 0 WARN · 1 INFO</b><br>${esc(main.approval?.decision)} — ${esc(main.approval?.reason)}<br>report_id <span class="mono">${esc(main.report_id)}</span> · evaluated_at <span class="mono">${esc(main.evaluated_at)}</span> · rules ${main.rules_evaluated}</div>
  </div>
  <div class="tblwrap"><table class="tbl">
    <thead><tr><th>运行 key</th><th>输入说明</th><th>verdict</th><th>B / W / I</th><th>approval</th><th>exit</th></tr></thead>
    <tbody>${compRows}</tbody>
  </table></div>
  <h3 style="font-family:'Songti SC','SimSun',serif;font-size:19px;margin:24px 0 8px">主输入的发现项</h3>
  <div class="tblwrap"><table class="tbl">
    <thead><tr><th>ID</th><th>规则</th><th>级别</th><th>标题</th><th>说明</th><th>位置</th></tr></thead>
    <tbody>${findingRows}</tbody>
  </table></div>
  <div class="note"><b>怎么读：</b>唯一的 INFO 是 AI-LABEL-PRESENT（AI 生成合成内容已声明，须保留标识）。敏感性变体「商业 + 无广告标识」得到 WARN 且 approval=APPROVED_WITH_WARNINGS；加上广告标识的变体为 PASS。它们只是输入变体，不是本次发布场景。</div>
  <details style="margin-top:10px"><summary style="cursor:pointer;font-size:13.5px;color:var(--ink2)">工具限制（原文摘要）</summary><ul class="clean tiny">${(main.limitations || []).map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul></details>
  <p class="tiny">content_hash <span class="mono" style="word-break:break-all">${esc(main.content_hash)}</span><br>报告：<span class="mono">evidence/v5/T2/compliance/report-main.json</span> · 运行日志：<span class="mono">evidence/v5/T2/preflight-run-log.json</span></p>
</section>

<section id="provenance">
  <div class="sec-head"><span class="sec-no">05</span><h2>图片来自哪里：生成链路</h2></div>
  <p class="sec-sub">qwen_image_generate 因 API Key 权限被拒（5 次 HTTP 403 + 1 次本地参数校验失败），没有生成式图片直出。按 lead 13:30:52 的指示，改用 qwen_video_generate（happywan）真实生成的 4 条 3 秒视频 → ffmpeg 抽帧 → Pillow 排版 6 张图。D 片段生成并评估后未用于最终卡片。每张图的 raw frame / 源 clip / 成品图三段 sha256 都在 manifest 里，可重算。</p>
  <div class="two">
    <div class="card">
      <h3 style="font-family:'Songti SC','SimSun',serif;font-size:18px;margin:0 0 8px">qwen_video_generate · happywan · 4 条 / 12 秒</h3>
      <div class="tblwrap"><table class="tbl" style="min-width:0">
        <thead><tr><th>片段</th><th>task_id</th><th>规格</th><th>生成时间 (UTC)</th><th>用于</th></tr></thead>
        <tbody>${clipRows}</tbody>
      </table></div>
    </div>
    <div class="card">
      <h3 style="font-family:'Songti SC','SimSun',serif;font-size:18px;margin:0 0 8px">qwen_image_generate：未产出</h3>
      <ul class="clean" style="font-size:13.5px;margin-top:0">
        <li>尝试 6 次：1 次本地参数校验失败（output_dir 校验）+ 5 次 HTTP 403（API-Key 权限限制）。</li>
        <li>尝试模型：wan2.7-image-pro、wan2.7-image、qwen-image-3.0-pro、qwen-image-2.0-pro、qwen-image-2.0。</li>
        <li>产出图片 0 张，落盘 0 个；<span class="mono">qwen_image_list</span> 查询 0 条。</li>
        <li>证据：<span class="mono">evidence/v5/T2/image-generation-attempts.json</span></li>
      </ul>
    </div>
  </div>
  <div class="tblwrap" style="margin-top:16px"><table class="tbl">
    <thead><tr><th>成品图</th><th>页</th><th>raw frame（1080×1920 原帧）</th><th>取帧时间</th><th>成品 sha256 前 16 位</th></tr></thead>
    <tbody>${frameRows}</tbody>
  </table></div>
  <details style="margin-top:12px"><summary style="cursor:pointer;font-size:13.5px;color:var(--ink2)">视觉 QA 记录（qwen_vision_inspect，6 次；辅助检查，不替代创始人验收）</summary>
    <ul class="clean tiny">${vision.calls.map((c) => `<li><b>${esc(c.at)}</b> · ${esc(c.scope)} → ${esc(c.result)}</li>`).join('')}</ul>
  </details>
  <p class="tiny">清单：<span class="mono">evidence/v5/T2/images-manifest.json</span> · 视频记录：<span class="mono">evidence/v5/T2/video-generation-record.json</span> · 说明：这 6 张图 <b>不是实拍，也不是 qwen_image_generate 输出</b>；是 qwen_video_generate 视频抽帧 + 本地文字排版。</p>
</section>

<section id="order">
  <div class="sec-head"><span class="sec-no">06</span><h2>订单、双入口与时间线</h2></div>
  <p class="sec-sub">真实门户单：POST /api/v5/orders 返回 HTTP 201；随后经门户 API 批准计划并唤醒 dc-04-02，状态 in_progress。门户与管家两个入口读同一订单存储（同一 order_id）。</p>
  <div class="two">
    <div class="card">
      <dl class="kv">
        <dt>order_id</dt><dd class="mono">${esc(order.order_id)}</dd>
        <dt>source / family</dt><dd><b>${esc(order.source)}</b> · ${esc(order.task_family)}（${esc(order.task_family_label)}）</dd>
        <dt>当前状态</dt><dd><span class="badge ${status === 'awaiting_acceptance' ? 'b-ok' : 'b-hyp'}">${esc(status)}</span> ${esc(statusLabel)}</dd>
        <dt>建单</dt><dd class="mono">${esc(order.timestamps.order_created_at)}</dd>
        <dt>草稿就绪</dt><dd class="mono">${esc(order.timestamps.draft_ready_at)}<br><span class="tiny">内容制作早于门户建单 → draftMin 为负，是真实顺序</span></dd>
        <dt>首次交付</dt><dd class="mono">${esc(order.timestamps.first_artifact_delivered_at || 'PENDING (batch 尚未挂回)')}</dd>
        <dt>创始人验收</dt><dd><span class="badge b-warn">PENDING</span> completed_at = null</dd>
        <dt>修订 / 返工</dt><dd>内容修订 ${order.rework_count} 轮（v1→v2→v3）；视觉 QA 修复 ${order.layout_qa_fix_rounds} 轮；创始人批注 0 轮</dd>
        <dt>成本</dt><dd><b>未确认</b>（actual = 未确认）；估算 USD 0.60–2.40（视频，UNCONFIRMED_ESTIMATE）</dd>
      </dl>
      <div class="note" style="font-size:12.5px"><b>来源：</b>${esc(order.source)}。计划审批与唤醒由 v5-t2-social 经门户 API 代行演示（allow_unpriced=true，单笔上限 ¥20），<b>不是创始人验收，也未伪造签字</b>。</div>
    </div>
    <div class="card">
      <h3 style="font-family:'Songti SC','SimSun',serif;font-size:18px;margin:0 0 8px">双入口（同一 store）</h3>
      <ul class="clean" style="font-size:13px">
        <li>门户视图：<span class="mono">http://127.0.0.1:4318/#task/${esc(order.order_id)}</span></li>
        <li>管家视图：<span class="mono">http://127.0.0.1:4318/steward#${esc(order.order_id)}</span></li>
        <li>门户 API：<span class="mono">GET /api/v5/orders/${esc(order.order_id)}</span></li>
        <li>管家 API：<span class="mono">GET /api/v5/steward/state</span></li>
      </ul>
      ${dual ? `<div class="note" style="font-size:12.5px"><b>同单证明：</b>same_order_id = ${dual.same_order_id}；portal HTTP ${dual.portal?.http_status ?? '—'} / steward HTTP ${dual.steward?.http_status ?? '—'}；快照见 <span class="mono">evidence/v5/T2/dual-entry-proof.json</span>。</div>` : `<p class="tiny">同单证明快照：<span class="mono">evidence/v5/T2/dual-entry-proof.json</span>（生成中）。</p>`}
      <h3 style="font-family:'Songti SC','SimSun',serif;font-size:18px;margin:18px 0 6px">实际工作事件</h3>
      <ul class="timeline" style="max-height:330px;overflow:auto">
${timeline}
      </ul>
    </div>
  </div>
</section>

<section id="acceptance">
  <div class="sec-head"><span class="sec-no">07</span><h2>验收：PENDING（未签字）</h2></div>
  <div class="pending">
    <div class="stamp">PENDING</div>
    <p style="margin-top:8px"><b>无创始人数据包，无创始人签字，无发布授权。</b>本文件是 T2 内部验收示例草稿：产品名称、尺寸、材质、挂饰与第一人称体验均为假设（H1–H6），全文与每张图片均带「AI 生成画面（示例草稿）· 产品信息为假设 · 视频抽帧·非实拍」标注；未对外发布、无商业合作、无购买链接。</p>
    <p class="tiny">验收单模板：<span class="mono">deliverables/v5/T2/docs/acceptance-pending.md</span> · 机器可读：<span class="mono">evidence/v5/T2/founder-acceptance.json</span>（status=PENDING, signer=null, signature=null, signed_at=null）。门户计划批准与唤醒是演示操作，不等于验收。</p>
  </div>
  <p class="tiny" style="margin-top:14px">证据索引：<a href="../../../../evidence/v5/T2/evidence-index.md">evidence/v5/T2/evidence-index.md</a> · 订单记录：<a href="../../../../evidence/v5/T2/order.json">evidence/v5/T2/order.json</a> · 说明：<a href="../../../../docs/v5/T2.md">docs/v5/T2.md</a> · 原始帖子：<a href="../copy/post.json">deliverables/v5/T2/copy/post.json</a></p>
</section>
</main>

<footer><div class="wrap">
  T2 图文种草 · ArmyWan-OS v5 · 门户单 ${esc(order.order_id)} · preview generated ${esc(order.generated_at)} · 自包含 HTML（CSS 内联、6 图 + 拼版 base64 内嵌，无外部请求）<br>
  交付物：6 张 1080×1440 JPG、contact-sheet.png、preview.html、post.json / claims.json、acceptance-pending.md。
</div></footer>

<div id="lightbox" role="dialog" aria-modal="true"><img id="lbimg" alt=""><div class="lbcap" id="lbcap"></div></div>
<script>
${imgScript}
(function(){
  var shot=document.getElementById('shot');
  var capL=document.getElementById('shotcap-l'), capR=document.getElementById('shotcap-r');
  var btns=[].slice.call(document.querySelectorAll('.thumbs button'));
  function pick(key){
    shot.src=IMG[key];
    btns.forEach(function(b){b.setAttribute('aria-pressed', b.getAttribute('data-key')===key ? 'true':'false');});
    var m=META[key]; var idx=Object.keys(META).indexOf(key)+1;
    capL.textContent=(idx<10?'0':'')+idx+' · '+m.label+' · '+m.file;
    capR.textContent='源片段 '+m.tag+' @'+m.time+'s · 1080×1440 · AI 生成画面（视频抽帧）';
  }
  btns.forEach(function(b){b.addEventListener('click',function(){pick(b.getAttribute('data-key'));});});
  pick('cover');
  [].slice.call(document.querySelectorAll('[data-shot]')).forEach(function(el){el.src=IMG[el.getAttribute('data-shot')];});
  [].slice.call(document.querySelectorAll('figure.fig')).forEach(function(fig){
    var key=fig.getAttribute('data-key'); var m=META[key];
    var meta=fig.querySelector('[data-meta]'); if(meta){meta.textContent='片段 '+m.tag+' @'+m.time+'s';}
    fig.addEventListener('click',function(){openLb(key);});
  });
  var lb=document.getElementById('lightbox'), lbimg=document.getElementById('lbimg'), lbcap=document.getElementById('lbcap');
  function openLb(key){var m=META[key]; lbimg.src=IMG[key]; lbcap.textContent=m.label+' · '+m.file+' · 源片段 '+m.tag+' @'+m.time+'s · AI 生成画面（视频抽帧）'; lb.classList.add('on');}
  lb.addEventListener('click',function(){lb.classList.remove('on');});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'){lb.classList.remove('on');}});
})();
</script>
</body>
</html>
`;

fs.mkdirSync(P('deliverables/v5/T2/layout'), { recursive: true });
fs.writeFileSync(P('deliverables/v5/T2/layout/preview.html'), html, 'utf8');
console.log('wrote deliverables/v5/T2/layout/preview.html', (Buffer.byteLength(html) / 1024 / 1024).toFixed(2) + ' MB');
