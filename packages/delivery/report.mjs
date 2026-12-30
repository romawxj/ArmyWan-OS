import { validateHtmlResources } from './validate.mjs';

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function clock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function collectReportResources(model) {
  const refs = new Set(['manifest.json', 'index.json']);
  for (const g of model.gallery ?? []) { for (const k of ['file', 'thumb']) if (g[k]) refs.add(g[k]); }
  if (model.video) for (const k of ['src', 'poster', 'vtt', 'srt', 'transcriptPath', 'storyboardPdf']) if (model.video[k]) refs.add(model.video[k]);
  for (const a of [model.audio?.narration, model.audio?.music]) if (a) for (const k of ['src', 'transcriptPath']) if (a[k]) refs.add(a[k]);
  for (const d of model.documents ?? []) refs.add(d.path);
  return refs;
}

const REPORT_CSS = `
:root{--ink:#142126;--muted:#59696e;--paper:#f5f2ea;--panel:#fffdf8;--line:#dfd7c8;--navy:#0e2c35;--navy2:#16454e;--gold:#c38b47;--gold-soft:#f4e7d2;--mint:#dcebe4;--green:#1e6a58;--red:#9b3f35;--shadow:0 14px 40px rgba(14,44,53,.09);--radius:22px}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.7 "Segoe UI","Microsoft YaHei","PingFang SC",system-ui,sans-serif;text-rendering:optimizeLegibility}
a{color:var(--navy2);text-underline-offset:3px}a:hover{color:#0b7285}button,input{font:inherit}button{cursor:pointer}.skip{position:absolute;left:-999px}.skip:focus{left:16px;top:16px;z-index:100;background:white;padding:10px 16px;border-radius:10px}
.hero{position:relative;overflow:hidden;padding:56px clamp(22px,5vw,76px) 48px;color:#f6f1e6;background:radial-gradient(circle at 82% 12%,rgba(205,157,91,.45) 0 1px,transparent 2px),radial-gradient(circle at 12% 92%,rgba(144,207,190,.22),transparent 32%),linear-gradient(125deg,#081b22,#10353f 58%,#174f55)}
.hero:after{content:"";position:absolute;right:-8vw;top:-13vw;width:44vw;height:44vw;border:1px solid rgba(255,255,255,.16);border-radius:50%;box-shadow:0 0 0 5vw rgba(255,255,255,.025),0 0 0 11vw rgba(255,255,255,.018);pointer-events:none}
.eyebrow{display:flex;align-items:center;gap:12px;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#e8c793;font-weight:700}.eyebrow:before{content:"";width:34px;height:1px;background:#e8c793}
.hero h1{font-family:"SimSun","Noto Serif SC",Georgia,serif;font-weight:600;letter-spacing:.035em;font-size:clamp(36px,5.8vw,76px);line-height:1.12;margin:22px 0 14px;max-width:920px;position:relative;z-index:1}
.hero .subtitle{font-size:clamp(16px,1.7vw,21px);max-width:760px;color:#d8e5df;margin:0 0 26px}.badges{display:flex;flex-wrap:wrap;gap:8px;position:relative;z-index:1}.badge{display:inline-flex;align-items:center;gap:6px;border:1px solid rgba(255,255,255,.2);border-radius:999px;padding:5px 11px;font-size:11px;letter-spacing:.06em;background:rgba(7,26,32,.27)}
.badge.warn{border-color:#e8c793;color:#ffe5b8}.badge.good{background:rgba(144,207,190,.14);border-color:rgba(144,207,190,.4);color:#c9f0df}.hero-meta{display:flex;flex-wrap:wrap;gap:10px 28px;margin-top:30px;padding-top:18px;border-top:1px solid rgba(255,255,255,.14);font-size:11px;letter-spacing:.05em;color:#a9c3bf;position:relative;z-index:1}.hero-meta strong{display:block;color:#f1e9d9;font-size:12px;letter-spacing:.02em;font-weight:600;margin-bottom:2px}
.shell{display:grid;grid-template-columns:232px minmax(0,1fr);max-width:1540px;margin:0 auto;padding:34px clamp(16px,4vw,56px) 70px;gap:clamp(18px,3vw,48px)}
.toc{position:sticky;top:22px;align-self:start;font-size:13px}.toc-box{background:rgba(255,253,248,.6);border:1px solid var(--line);border-radius:18px;padding:18px 14px}.toc-title{font-size:10px;letter-spacing:.18em;font-weight:700;text-transform:uppercase;color:var(--muted);padding:0 8px 8px}
.search{width:100%;border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:#fffdf8;color:var(--ink);outline:none;font-size:12px}.search:focus{border-color:var(--gold);box-shadow:0 0 0 3px rgba(195,139,71,.15)}
.toc nav{display:flex;flex-direction:column;margin-top:12px}.toc nav a{padding:8px 9px;border-radius:8px;text-decoration:none;color:var(--muted);display:flex;gap:10px;align-items:baseline}.toc nav a span{font-size:10px;color:#ac7a43;letter-spacing:.04em}.toc nav a:hover,.toc nav a:focus{background:var(--gold-soft);color:var(--navy)}.toc nav a.hidden{display:none}.toc-foot{border-top:1px solid var(--line);margin-top:12px;padding:12px 8px 0;color:var(--muted);font-size:10px;line-height:1.6}
.search-count{font-size:10px;color:var(--muted);padding:8px 8px 0;min-height:26px}.no-results{display:none;padding:20px;border:1px dashed var(--line);border-radius:14px;color:var(--muted)}
main{min-width:0}.section{margin:0 0 64px;scroll-margin-top:24px}.section.hidden{display:none}.section-head{display:flex;align-items:flex-end;flex-wrap:wrap;justify-content:space-between;gap:10px;margin-bottom:20px;border-bottom:1px solid var(--line);padding-bottom:14px}
.section-index{font-size:10px;font-weight:700;letter-spacing:.2em;color:var(--gold);text-transform:uppercase;margin-bottom:4px}.section h2{font-family:"SimSun","Noto Serif SC",Georgia,serif;font-size:clamp(27px,3vw,38px);font-weight:600;letter-spacing:.02em;margin:0;line-height:1.25}.section h3{font-size:17px;letter-spacing:.02em;margin:0 0 8px}.section-head p{margin:0;color:var(--muted);font-size:12px;max-width:430px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);box-shadow:0 4px 20px rgba(14,44,53,.035)}.pad{padding:clamp(20px,2.7vw,30px)}.notice{display:flex;gap:12px;align-items:flex-start;padding:16px 18px;border-radius:15px;background:var(--gold-soft);border:1px solid #e3cba5;color:#583d1e;font-size:13px;margin-bottom:24px}.notice strong{display:block;color:#3e2d17;margin-bottom:2px}.notice-mark{flex:0 0 auto;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:#c38b47;color:#fff8e8;font-weight:700;font-size:13px}
.lead{font-size:clamp(17px,1.8vw,22px);line-height:1.75;color:var(--navy);max-width:860px;margin:0 0 12px;font-family:Georgia,"SimSun","Noto Serif SC",serif}.muted{color:var(--muted)}.small{font-size:12px}.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:26px 0 0}.metric{padding:19px;border-radius:16px;background:linear-gradient(150deg,#fffdf8,#f1ecdf);border:1px solid var(--line)}.metric .v{font-family:Georgia,"SimSun",serif;font-size:30px;line-height:1.2;color:var(--navy);margin:5px 0 4px}.metric .l{font-size:10px;letter-spacing:.13em;text-transform:uppercase;color:var(--gold);font-weight:700}.metric .n{font-size:11px;color:var(--muted)}
.decision-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px}.decision{padding:22px;border-top:3px solid var(--gold)}.decision .label{display:inline-block;padding:3px 8px;border-radius:6px;background:var(--gold-soft);font-size:10px;font-weight:700;color:#765226;letter-spacing:.05em;margin-bottom:12px}.decision h3{line-height:1.45}.decision p{font-size:13px;color:var(--muted);margin:8px 0 0}
.two-col{display:grid;grid-template-columns:1.1fr .9fr;gap:16px}.pillars{display:grid;gap:12px}.pillar{padding:19px 20px;border-left:3px solid var(--gold);background:rgba(255,253,248,.55);border-radius:0 14px 14px 0}.pillar p{font-size:13px;color:var(--muted);margin:5px 0 0}.gap-list{margin:0;padding:0 0 0 18px;color:var(--muted);font-size:13px}.gap-list li{margin-bottom:7px}.stamp{display:inline-flex;align-items:center;gap:6px;font-size:10px;letter-spacing:.06em;text-transform:uppercase;border:1px solid #e3cba5;border-radius:999px;padding:4px 9px;color:#785426;background:#fbf4e8}.stamp.reviewed{border-color:#a8d4c6;background:#ebf5f0;color:#1e6a58}.stamp.rejected{border-color:#e2aea5;background:#f9eae7;color:#8f372f}
.gallery-tools{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:16px}.filter{display:inline-flex;align-items:center;gap:7px;background:none;border:1px solid var(--line);border-radius:999px;padding:7px 13px;font-size:12px;color:var(--muted)}.filter:hover{border-color:var(--gold);color:var(--navy)}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:18px}.gallery-card{padding:0;background:var(--panel);border:1px solid var(--line);border-radius:20px;overflow:hidden;text-align:left;color:inherit;box-shadow:0 5px 22px rgba(14,44,53,.04);transition:transform .2s,box-shadow .2s;display:none}.gallery-card:not(.history-card),.show-history .gallery-card{display:flex;flex-direction:column}.gallery-card:hover{transform:translateY(-3px);box-shadow:0 15px 35px rgba(14,44,53,.1)}.gallery-thumb{position:relative;aspect-ratio:4/5;overflow:hidden;background:#e8e2d6;display:block}.gallery-thumb img{display:block;width:100%;height:100%;object-fit:cover;transition:transform .35s}.gallery-card:hover img{transform:scale(1.025)}.thumb-tip{position:absolute;right:10px;bottom:10px;background:rgba(8,27,34,.75);color:#fff;border-radius:999px;padding:4px 9px;font-size:10px;backdrop-filter:blur(6px)}
.gallery-body{padding:17px 18px 18px;display:flex;flex-direction:column;gap:7px;flex:1}.gallery-body h3{font-size:16px;margin:0}.gallery-summary{font-size:12px;color:var(--muted);margin:0;line-height:1.65}.gallery-meta{display:flex;flex-wrap:wrap;gap:6px 10px;font-size:10px;color:var(--muted);margin-top:3px}.gallery-foot{margin-top:auto;padding-top:12px;display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:10px;color:var(--muted)}.gallery-foot a{text-decoration:none;font-weight:600}.gallery-foot code{font-size:9px;color:#7a8b8e}.contact-row{margin-top:18px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:13px 17px;border:1px dashed var(--line);border-radius:14px;font-size:12px}.contact-row img{width:96px;height:62px;object-fit:cover;border-radius:8px;border:1px solid var(--line)}
.player{overflow:hidden}.player-media{background:#071a20;padding:0}.player-media video{display:block;width:100%;height:auto;aspect-ratio:16/9;background:#071a20}.player-body{padding:22px 24px}.player-title-row{display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px}.player h3{font-size:20px;margin:0}.player .meta-line{font-size:11px;color:var(--muted);margin-top:5px}.downloads{display:flex;flex-wrap:wrap;gap:8px;margin-top:15px}.dl{display:inline-flex;align-items:center;gap:6px;padding:7px 11px;border:1px solid var(--line);border-radius:9px;text-decoration:none;font-size:11px;background:#fffaf2;color:var(--navy)}.dl:hover{border-color:var(--gold);background:var(--gold-soft)}.dl.primary{background:var(--navy);border-color:var(--navy);color:#fdf6e9}.dl.primary:hover{background:var(--navy2)}.dl svg{width:13px;height:13px;flex:0 0 auto}
.subtitles{margin-top:20px;border-top:1px solid var(--line);padding-top:17px}.subtitles-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:8px}.subtitles-head h4,.transcript h4{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--gold);margin:0}.cue{display:grid;grid-template-columns:44px 1fr;gap:10px;width:100%;border:0;background:none;text-align:left;border-radius:8px;padding:7px 8px;color:var(--muted);font-size:12px;line-height:1.65}.cue:hover{background:#f4eee2;color:var(--ink)}.cue time{font-family:ui-monospace,Consolas,monospace;font-size:10px;color:var(--gold);padding-top:2px}.cue.active{background:var(--mint);color:var(--navy)}.transcript{font-size:13px;line-height:1.8;color:#354e54}.transcript p{margin:0 0 8px}.transcript-wrap{padding:20px 24px;border-top:1px solid var(--line);background:rgba(244,238,226,.45)}
.audio-grid{display:grid;gap:14px}.audio-card{padding:20px 22px}.audio-card audio{display:block;width:100%;margin:10px 0 3px}.audio-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.audio-top h3{margin:0;font-size:16px}.audio-meta{font-size:11px;color:var(--muted)}.doc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.doc-card{padding:17px 18px;text-decoration:none;color:inherit;display:flex;flex-direction:column;gap:5px;transition:border-color .2s,transform .2s}.doc-card:hover{border-color:var(--gold);transform:translateY(-2px)}.doc-kind{font-size:9px;letter-spacing:.15em;font-weight:700;color:var(--gold);text-transform:uppercase}.doc-card strong{font-size:14px;line-height:1.5}.doc-card small{font-size:11px;color:var(--muted);line-height:1.6;flex:1}.doc-open{font-size:11px;color:var(--navy2);font-weight:600;margin-top:6px}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:16px;background:var(--panel)}table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);font-weight:700;background:#f4efe5;padding:11px 14px;white-space:nowrap}td{padding:11px 14px;border-top:1px solid #ebe4d8;vertical-align:top}td code,.hash{font-family:ui-monospace,Consolas,monospace;font-size:10px;color:#5e7379;word-break:break-all}.status-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--gold);margin-right:6px}.status-dot.good{background:var(--green)}
.checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:10px}.check{padding:14px 15px;border:1px solid var(--line);border-radius:13px;background:rgba(255,253,248,.55)}.check strong{display:block;font-size:12px;margin:5px 0 2px}.check small{font-size:10px;color:var(--muted);line-height:1.55;display:block}.flag-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:14px}.flag{display:flex;justify-content:space-between;align-items:center;border:1px solid var(--line);border-radius:10px;padding:9px 11px;font:11px ui-monospace,Consolas,monospace;background:#fffaf2}.flag b{color:var(--red)}
.footer{border-top:1px solid var(--line);padding-top:20px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;color:var(--muted);font-size:11px}.footer strong{color:var(--navy);font-weight:600}
dialog.lightbox{width:min(92vw,1100px);max-height:92vh;border:1px solid rgba(255,255,255,.22);border-radius:18px;padding:0;background:#0b2229;color:#f7f3e9;box-shadow:0 30px 100px rgba(0,0,0,.42);overflow:hidden}dialog.lightbox::backdrop{background:rgba(3,14,18,.82);backdrop-filter:blur(6px)}.lightbox-inner{display:flex;flex-direction:column;max-height:92vh}.lightbox-bar{display:flex;justify-content:space-between;align-items:center;gap:15px;padding:12px 16px 12px 20px;background:#0e2c35;font-size:12px}.lightbox-close{border:1px solid rgba(255,255,255,.28);border-radius:999px;background:transparent;color:#fff;padding:4px 11px}.lightbox-close:hover{background:rgba(255,255,255,.1)}.lightbox-scroll{overflow:auto;display:grid;place-items:center;padding:18px;background:radial-gradient(circle at 50% 20%,#173e48,#071a20 75%)}.lightbox-scroll img{display:block;max-width:100%;max-height:72vh;width:auto;height:auto;border-radius:10px;box-shadow:0 20px 50px rgba(0,0,0,.35)}.lightbox-note{padding:12px 20px 16px;background:#0b2229;color:#c6d6d0;font-size:12px;line-height:1.65}
.no-results{display:none}.no-results.show{display:block}.print-only{display:none}
@media(max-width:1040px){.shell{grid-template-columns:1fr;padding-top:22px}.toc{position:static;order:-1}.toc-box{padding:12px 12px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}.toc-title{padding:0 4px 0 0}.search{width:170px}.toc nav{flex-direction:row;overflow:auto;flex-wrap:nowrap;width:100%;margin-top:0;padding-bottom:2px}.toc nav a{white-space:nowrap;padding:6px 8px}.toc-foot,.search-count{display:none}.two-col{grid-template-columns:1fr}}
@media(max-width:680px){body{font-size:14px}.hero{padding-top:38px;padding-bottom:32px}.hero:after{width:75vw;height:75vw;right:-30vw;top:-20vw}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.metrics .metric{padding:15px}.metric .v{font-size:25px}.section{margin-bottom:46px}.pad{padding:19px}.player-body,.transcript-wrap{padding:17px}.gallery{grid-template-columns:repeat(2,minmax(0,1fr));gap:11px}.gallery-body{padding:12px 11px 13px}.gallery-body h3{font-size:13px}.gallery-summary{font-size:10px;line-height:1.55}.gallery-foot{font-size:9px}.thumb-tip{font-size:9px;bottom:6px;right:6px}.gallery-meta{display:none}.search{flex:1;min-width:120px}.two-col{gap:12px}.player h3{font-size:17px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}.gallery-card,.gallery-thumb img{transition:none}}
@media print{@page{size:A4;margin:14mm}body{background:#fff;color:#142126;font-size:10pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}.no-print,.toc,dialog,.lightbox,.notice-mark,.search{display:none!important}.hero{padding:34px 34px 30px;border-radius:0;background:#10353f!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.hero h1{font-size:38pt}.hero:after{display:none}.shell{display:block;padding:24px 0 0;max-width:none}.section{margin-bottom:34px;break-inside:auto}.section.hidden{display:block!important}.history-card{display:flex!important}.section-head{break-after:avoid}.card,.gallery-card,.metric,.decision,.pillar,.player,.audio-card,.doc-card,.check{box-shadow:none!important}.card{break-inside:avoid}.gallery{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.gallery-body{padding:11px}.gallery-summary{font-size:8pt}.gallery-thumb{aspect-ratio:4/5}.player-media{max-height:290px;overflow:hidden}.player-media video{max-height:290px;object-fit:contain}.audio-grid{gap:9px}.audio-card audio{height:32px}.doc-grid{grid-template-columns:repeat(3,1fr)}.table-wrap{overflow:visible}table{font-size:8pt}th,td{padding:7px 9px}.flag-grid{grid-template-columns:repeat(5,1fr)}.footer{break-before:avoid}.print-only{display:block}}
`;

const REPORT_JS = `(function(){
  var input=document.getElementById('search');
  var sections=Array.prototype.slice.call(document.querySelectorAll('.section'));
  var links=Array.prototype.slice.call(document.querySelectorAll('.toc nav a'));
  var count=document.getElementById('search-count');var empty=document.getElementById('no-results');
  function filter(){
    var q=(input.value||'').trim().toLowerCase();var shown=0;
    sections.forEach(function(s){var ok=!q||(s.textContent||'').toLowerCase().indexOf(q)!==-1;s.classList.toggle('hidden',!ok);if(ok)shown++;});
    links.forEach(function(a){var target=document.querySelector(a.getAttribute('href'));a.classList.toggle('hidden',!!target&&target.classList.contains('hidden'));});
    if(count)count.textContent=q?('匹配 '+shown+' 个章节'):('共 '+sections.length+' 个章节');if(empty)empty.classList.toggle('show',shown===0);
  }
  if(input)input.addEventListener('input',filter);
  var history=document.getElementById('history-toggle');if(history)history.addEventListener('click',function(){var on=document.body.classList.toggle('show-history');history.setAttribute('aria-pressed',String(on));history.textContent=on?'隐藏历史版本':'显示历史版本';});
  var dlg=document.getElementById('lightbox');var fullImg=document.getElementById('lightbox-img');var cap=document.getElementById('lightbox-caption');var note=document.getElementById('lightbox-note');
  document.querySelectorAll('.gallery-card').forEach(function(card){card.addEventListener('click',function(ev){if(ev.target.closest('a'))return;var img=card.querySelector('img');var full=card.getAttribute('data-full');if(!full||!dlg)return;fullImg.src=full;fullImg.alt=img?img.alt:'';cap.textContent=card.getAttribute('data-caption')||'';note.textContent=card.getAttribute('data-note')||'';if(typeof dlg.showModal==='function')dlg.showModal();else dlg.setAttribute('open','');});});
  var close=document.getElementById('lightbox-close');if(close)close.addEventListener('click',function(){if(typeof dlg.close==='function')dlg.close();else{ dlg.removeAttribute('open');fullImg.removeAttribute('src');}});
  if(dlg)dlg.addEventListener('close',function(){fullImg.removeAttribute('src');});
  var video=document.getElementById('preview-video');var cues=Array.prototype.slice.call(document.querySelectorAll('.cue'));
  function mark(t){cues.forEach(function(c){var a=Number(c.getAttribute('data-start')),b=Number(c.getAttribute('data-end'));c.classList.toggle('active',t>=a&&t<b);});}
  cues.forEach(function(c){c.addEventListener('click',function(){if(!video)return;video.currentTime=Number(c.getAttribute('data-start'))||0;if(video.paused){var p=video.play();if(p&&p.catch)p.catch(function(){});}mark(video.currentTime);});});
  if(video)video.addEventListener('timeupdate',function(){mark(video.currentTime);});
  window.__armywanReport={ready:true,filter:filter,mark:mark};
})();`;

function statusLabel(value) {
  const map = { pending_review: '待审核 · 仅预览', approved: '已批准', rejected: '已退回', superseded: '已被新版本替代', draft: '草稿', pending: '待验证', passed: '通过', not_performed: '未执行', blocked: '已阻止', false: 'false' };
  return map[value] ?? value;
}

function stamp(value) {
  const cls = value === 'approved' || value === 'passed' ? ' reviewed' : value === 'rejected' ? ' rejected' : '';
  return `<span class="stamp${cls}">${esc(statusLabel(value))}</span>`;
}

function galleryCards(model) {
  return (model.gallery ?? []).map((g) => {
    const id = `gallery-${esc(g.id)}`;
    const note = `${g.model ?? '本地模板'} · ${g.license ?? '内部演示许可'} · prompt ${g.promptVersion ?? 'n/a'} · ${g.changeReason ?? ''}`;
    return `<button type="button" class="gallery-card${g.history ? ' history-card' : ''}" id="${id}" data-full="./${esc(g.file)}" data-caption="${esc(g.title)}" data-note="${esc(note)}" aria-label="查看大图：${esc(g.title)}">
      <span class="gallery-thumb"><img src="./${esc(g.thumb)}" alt="${esc(g.alt ?? g.title)}" loading="lazy" decoding="async" width="${esc(g.width ?? 800)}" height="${esc(g.height ?? 1000)}"><span class="thumb-tip">点击查看大图</span></span>
      <span class="gallery-body"><span>${g.recommended ? '<span class="stamp reviewed">当前推荐预览</span>' : '<span class="stamp">历史版本</span>'} ${g.stage === 'master' ? '<span class="stamp reviewed">master</span>' : ''}</span><h3>${esc(g.title)}</h3><p class="gallery-summary">${esc(g.summary)}</p><span class="gallery-meta"><span>版本 v${esc(g.version)}</span><span>${esc(g.width)} × ${esc(g.height)}</span><span>${esc(g.reviewStatus)}</span></span><span class="gallery-foot"><span>${esc(g.variantId ?? g.assetId ?? g.id)}</span><a href="./${esc(g.file)}" download>PNG 原图 ↓</a></span></span>
    </button>`;
  }).join('\n');
}

function documentCards(docs) {
  return (docs ?? []).map((d) => `<a class="card doc-card" href="./${esc(d.path)}" download><span class="doc-kind">${esc(d.kind ?? 'FILE')}</span><strong>${esc(d.title)}</strong><small>${esc(d.description ?? '')}</small><span class="doc-open">打开 / 下载 →</span></a>`).join('\n');
}

function cueRows(captions) {
  return (captions ?? []).map((c) => `<button type="button" class="cue" data-start="${Number(c.start)}" data-end="${Number(c.end)}"><time>${clock(c.start)}</time><span>${esc(c.text)}</span></button>`).join('\n');
}

function messageBody(model) {
  const p = model.publish ?? {};
  const flags = Object.entries(p.flags ?? {});
  return `
<section id="summary" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">00 / Executive view</div><h2>先看这一页</h2></div><p>这页是本地演示稿的阅读入口；所有富媒体文件均随包保存，不依赖网络。</p></div>
  <div class="card pad">
    <div class="notice"><span class="notice-mark">i</span><div><strong>演示边界 · 不可作为对外营销或已研究结论</strong>${esc(model.disclaimer)}</div></div>
    <p class="lead">${esc(model.summary)}</p>
    <div class="metrics">${(model.metrics ?? []).map((m) => `<div class="metric"><div class="l">${esc(m.label)}</div><div class="v">${esc(m.value)}</div><div class="n">${esc(m.note)}</div></div>`).join('')}</div>
  </div>
  <h3 style="margin:28px 0 12px">需要老板决定的事</h3>
  <div class="decision-grid">${(model.decisions ?? []).map((d) => `<div class="card decision"><span class="label">${esc(d.status ?? '待决定')} · ${esc(d.owner ?? '创始人')}</span><h3>${esc(d.question)}</h3><p>${esc(d.impact)}</p></div>`).join('')}</div>
</section>
<section id="strategy" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">01 / Positioning</div><h2>策划案：先定假设，再谈出街</h2></div><p>策略文本是可审阅源文档；未通过事实与品牌审核前只用于内部讨论。</p></div>
  <div class="two-col"><div class="pillars card pad"><h3>${esc(model.strategy.headline)}</h3><p class="muted" style="font-size:13px;margin-top:0">${esc(model.strategy.brief)}</p>${(model.strategy.pillars ?? []).map((x) => `<div class="pillar"><h3>${esc(x.title)}</h3><p>${esc(x.body)}</p></div>`).join('')}</div><div class="card pad"><h3>受众假设</h3><p style="font-size:13px;color:var(--muted)">${esc(model.strategy.audience)}</p><h3 style="margin-top:22px">未核实清单 · 阻断发布</h3><ul class="gap-list">${(model.strategy.boundaries ?? []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul><div class="notice" style="margin:18px 0 0;padding:12px"><span class="notice-mark">!</span><div>${esc(model.knowledge?.note ?? '')}</div></div></div></div>
</section>
<section id="gallery" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">02 / Visual gallery</div><h2>图文资产 · 先拼图，后放大</h2></div><p>卡片先加载缩略图，点击后在灯箱按需加载原图；旧版本保留，不覆盖原文件。</p></div>
  <div class="gallery-tools"><div class="muted small">${(model.gallery ?? []).length} 个版本 · 推荐：${esc(model.video?.recommendedLabel ?? '当前预览')}</div><button type="button" id="history-toggle" class="filter" aria-pressed="false">显示历史版本</button></div>
  <div class="gallery">${galleryCards(model)}</div>
  <div class="contact-row"><span>联系表（contact sheet）先看全局：<a href="./${esc(model.galleryContactSheet)}" download>下载 JPG</a></span><img src="./${esc(model.galleryContactSheet)}" alt="图文资产联系表缩略图" loading="lazy" width="480" height="320"></div>
</section>
<section id="video" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">03 / Moving preview</div><h2>视频：先审低成本预览</h2></div><p>播放器、字幕与转录属于同一交付包；master 不在此阶段生成。</p></div>
  <div class="card player">
    <div class="player-media"><video id="preview-video" controls preload="metadata" poster="./${esc(model.video.poster)}" width="${esc(model.video.width)}" height="${esc(model.video.height)}" playsinline><source src="./${esc(model.video.src)}" type="${esc(model.video.mime ?? 'video/mp4')}"><track kind="subtitles" src="./${esc(model.video.vtt)}" srclang="zh" label="中文字幕">您的浏览器不支持 HTML5 视频，可<a href="./${esc(model.video.src)}" download>直接下载预览视频</a>。</video></div>
    <div class="player-body"><div class="player-title-row"><div><h3>${esc(model.video.title)}</h3><div class="meta-line">${esc(model.video.width)} × ${esc(model.video.height)} · ${esc(model.video.durationLabel)} · ${esc(model.video.codecLabel ?? 'H.264 / AAC, MP4')} · ${esc(statusLabel(model.video.reviewStatus))}</div></div>${stamp(model.video.reviewStatus)}</div>
      <div class="downloads"><a class="dl primary" href="./${esc(model.video.src)}" download>↓ MP4 预览</a><a class="dl" href="./${esc(model.video.storyboardPdf)}" download>分镜 PDF</a><a class="dl" href="./${esc(model.video.srt)}" download>字幕 SRT</a><a class="dl" href="./${esc(model.video.vtt)}" download>字幕 VTT</a><a class="dl" href="./${esc(model.video.transcriptPath)}" download>旁白文字稿</a></div>
      <div class="muted small" style="margin-top:12px">${esc(model.video.note ?? '')}</div>
      <div class="subtitles"><div class="subtitles-head"><h4>可点击字幕 · 时间码驱动播放器</h4><span class="muted" style="font-size:10px">点击任意一句跳到对应画面</span></div>${cueRows(model.video.captions)}</div>
    </div>
    <div class="transcript-wrap transcript"><h4>Narration transcript</h4><p>${esc(model.video.transcript ?? '')}</p></div>
  </div>
</section>
<section id="audio" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">04 / Listen</div><h2>声音：旁白可听，来源可查</h2></div><p>合成旁白与程序化环境音均为本轮本地生成的演示素材，不代表真人配音或授权曲库。</p></div>
  <div class="audio-grid">
    <div class="card audio-card"><div class="audio-top"><h3>${esc(model.audio.narration.title)}</h3><span class="stamp">${esc(model.audio.narration.durationLabel)}</span></div><audio controls preload="metadata" src="./${esc(model.audio.narration.src)}">可<a href="./${esc(model.audio.narration.src)}" download>下载旁白音频</a>。</audio><div class="audio-meta">${esc(model.audio.narration.model)} · ${esc(model.audio.narration.license)} · <a href="./${esc(model.audio.narration.transcriptPath)}" download>文字稿</a></div><div class="transcript" style="margin-top:14px"><h4 style="margin-bottom:6px">文字稿</h4>${(model.audio.narration.transcriptLines ?? []).map((line) => `<p>${esc(line)}</p>`).join('')}</div></div>
    <div class="card audio-card"><div class="audio-top"><h3>${esc(model.audio.music.title)}</h3><span class="stamp">${esc(model.audio.music.durationLabel)}</span></div><audio controls preload="metadata" src="./${esc(model.audio.music.src)}">可<a href="./${esc(model.audio.music.src)}" download>下载环境音</a>。</audio><div class="audio-meta">${esc(model.audio.music.model)} · ${esc(model.audio.music.license)}</div><p class="muted small" style="margin-bottom:0">${esc(model.audio.music.note)}</p></div>
  </div>
</section>
<section id="documents" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">05 / Documents</div><h2>固定版、源文档与机器清单</h2></div><p>同一内容、不同用途：HTML 负责浏览与媒体，PDF 负责固定与打印，Markdown 负责审阅与版本差异。</p></div>
  <div class="doc-grid">${documentCards(model.documents)}</div>
</section>
<section id="versions" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">06 / Lineage</div><h2>版本与审核状态</h2></div><p>媒体变化必须产生新版本；已有审核决定只追加，不覆盖。</p></div>
  <div class="table-wrap"><table><thead><tr><th>版本</th><th>类型</th><th>阶段</th><th>审核状态</th><th>关系</th><th>变更原因</th><th>创建时间</th></tr></thead><tbody>${(model.versions ?? []).map((v) => `<tr><td><code>${esc(v.id)}</code>${v.recommended ? ' <span class="stamp reviewed">推荐</span>' : ''}</td><td>${esc(v.kind)}</td><td>${esc(v.stage)}</td><td>${stamp(v.reviewStatus)}</td><td>${v.replaces ? '替代 <code>' + esc(v.replaces) + '</code>' : v.parentAssetId ? '派生自 <code>' + esc(v.parentAssetId) + '</code>' : '初始版本'}</td><td>${esc(v.changeReason ?? '')}</td><td>${esc(String(v.createdAt ?? '').slice(0, 19).replace('T', ' '))}</td></tr>`).join('')}</tbody></table></div>
  <div class="card pad" style="margin-top:16px"><h3>资产来源字段</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>资产</th><th>许可</th><th>模型 / 模板</th><th>提示词版本</th><th>SHA-256</th></tr></thead><tbody>${(model.assetMetadata ?? []).map((a) => `<tr><td>${esc(a.label)}</td><td>${esc(a.license)}</td><td>${esc(a.model)}</td><td>${esc(a.promptVersion)}</td><td><span class="hash">${esc(a.sha256)}</span></td></tr>`).join('')}</tbody></table></div></div>
</section>
<section id="trust" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">07 / Review & receipts</div><h2>审核、发布回执与证据</h2></div><p>技术检查通过不等于老板批准，更不等于发布。</p></div>
  <div class="checks">${(model.checks ?? []).map((c) => `<div class="check"><span class="status-dot ${c.status === 'passed' ? 'good' : ''}"></span><span class="muted" style="font-size:10px">${esc(c.status === 'passed' ? '技术检查通过' : '待处理')}</span><strong>${esc(c.label)}</strong><small>${esc(c.detail)}</small></div>`).join('')}</div>
  <div class="card pad" style="margin-top:16px"><h3>审核记录</h3><div class="table-wrap" style="border:0"><table><thead><tr><th>对象</th><th>决定</th><th>审核人</th><th>时间</th><th>备注</th></tr></thead><tbody>${(model.reviews ?? []).length ? (model.reviews ?? []).map((r) => `<tr><td>${esc(r.title)}</td><td>${stamp(r.decision)}</td><td>${esc(r.reviewer)}</td><td>${esc(r.at)}</td><td>${esc(r.note)}</td></tr>`).join('') : '<tr><td colspan="5" class="muted">尚无人工批准记录。所有演示媒体均为待审核的预览版本。</td></tr>'}</tbody></table></div></div>
  <div class="card pad" style="margin-top:16px"><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between"><div><h3 style="margin:0">发布状态：${esc(statusLabel(p.status))}</h3><p class="muted small" style="margin:4px 0 0">${esc(p.note ?? '')}</p></div>${stamp(p.status === 'not_performed' ? 'blocked' : p.status)}</div><div class="flag-grid">${flags.map(([k, v]) => `<div class="flag"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('')}</div><p class="muted small" style="margin:12px 0 0">外部发布回执：<strong>${(p.receipts ?? []).length} 条</strong>；没有执行任何平台登录、上传、发布或付费调用。</p></div>
</section>
<section id="manifest" class="section" data-search-item>
  <div class="section-head"><div><div class="section-index">08 / Package integrity</div><h2>同一交付包，可复核的清单</h2></div><p>旁路校验：清单登记每个成员的大小和 SHA-256；禁止绝对路径、临时路径、秘密与未登记远程资源。</p></div>
  <div class="card pad"><p style="margin-top:0;font-size:13px" class="muted">${esc(model.manifestNote ?? '')}</p><div class="downloads"><a class="dl primary" href="./manifest.json" download>manifest.json</a><a class="dl" href="./index.json" download>index.json</a><a class="dl" href="./report.md" download>report.md 源文档</a></div><div class="table-wrap" style="margin-top:16px"><table><thead><tr><th>资产文件</th><th>字节</th><th>SHA-256</th></tr></thead><tbody>${(model.hashRows ?? []).map((r) => `<tr><td>${esc(r.label)}</td><td>${esc(r.size)}</td><td><span class="hash">${esc(r.sha256)}</span></td></tr>`).join('')}</tbody></table></div><p class="muted small" style="margin-bottom:0">生成时间：${esc(model.generatedAt)} · 报告版本 ${esc(model.version)} · 阅读文件自身的哈希、PDF 哈希和其余所有成员以随包 manifest 为准。</p></div>
</section>
<div class="footer"><div><strong>ArmyWan · 本地富媒体交付</strong><br>${esc(model.title)}</div><div>${esc(model.packageId)} · v${esc(model.version)}<br>离线 HTML · 无远程依赖 · 相对路径资源</div></div>`;
}

/**
 * Generates the offline reader and rejects unsafe references BEFORE returning
 * HTML.  Final manifest verification repeats the check against registered files.
 */
export function renderReportHtml(model) {
  if (!model?.title || !model?.summary || !model?.video || !model?.audio) throw new Error('REPORT_MODEL_INCOMPLETE');
  const allowedResources = collectReportResources(model);
  const sections = messageBody(model);
  const nav = [
    ['summary', '00', '摘要与决策'], ['strategy', '01', '策划案'], ['gallery', '02', '图文资产'], ['video', '03', '视频预览'], ['audio', '04', '音频试听'], ['documents', '05', '文档下载'], ['versions', '06', '版本与审核'], ['trust', '07', '回执与证据'], ['manifest', '08', '交付清单']
  ];
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; media-src 'self' file: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src 'self' file:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>${esc(model.title)} · ArmyWan 交付报告</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<a class="skip" href="#summary">跳到摘要</a>
<header class="hero">
  <div class="eyebrow">ARMYWAN / LOCAL DELIVERY REPORT</div>
  <h1>${esc(model.title)}</h1>
  <p class="subtitle">${esc(model.subtitle)}</p>
  <div class="badges"><span class="badge">STAGING · 内部演示</span><span class="badge">LOCAL ONLY · 未同步云端</span><span class="badge warn">${esc(model.releaseBadge ?? '仅预览 · 未发布')}</span><span class="badge good">离线可读</span></div>
  <div class="hero-meta"><div><strong>${esc(model.packageId)}</strong>交付包编号</div><div><strong>${esc(model.version)}</strong>报告版本</div><div><strong>${esc(model.generatedAt)}</strong>生成时间</div><div><strong>${esc(model.caseId)}</strong>关联 case</div></div>
</header>
<div class="shell">
  <aside class="toc no-print" aria-label="报告目录">
    <div class="toc-box">
      <div class="toc-title">Contents</div>
      <input id="search" class="search" type="search" placeholder="搜索目录与内容…" aria-label="搜索报告内容" autocomplete="off">
      <div id="search-count" class="search-count" aria-live="polite">共 9 个章节</div>
      <nav>${nav.map(([id, n, label]) => `<a href="#${id}"><span>${n}</span>${label}</a>`).join('')}</nav>
      <div class="toc-foot">离线相对路径交付<br>点击图片放大 · 视频可播 · 音频可听<br>没有外链脚本或远端媒体</div>
    </div>
  </aside>
  <main>
    ${sections}
    <div id="no-results" class="no-results">没有匹配项。试试“视频”“版本”“预览”或清空搜索。</div>
  </main>
</div>
<dialog id="lightbox" class="lightbox no-print" aria-label="大图查看">
  <div class="lightbox-inner"><div class="lightbox-bar"><span id="lightbox-caption"></span><button type="button" id="lightbox-close" class="lightbox-close" aria-label="关闭大图">关闭 ×</button></div><div class="lightbox-scroll"><img id="lightbox-img" alt=""></div><div id="lightbox-note" class="lightbox-note"></div></div>
</dialog>
<script>${REPORT_JS}</script>
</body>
</html>`;
  validateHtmlResources(html, { fromFile: 'report.html', allowedResources });
  return html;
}

export function renderStrategyHtml({ title, strategy, galleryThumb, posterLabels = [] }) {
  if (!title || !strategy?.headline) throw new Error('STRATEGY_MODEL_INCOMPLETE');
  const allowed = new Set(['report.html', 'report.md', 'strategy.pdf', 'strategy.md', '01-策划案/strategy.pdf', '01-策划案/strategy.md', '02-图文资产/contact-sheet.jpg']);
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)} · 策划案（演示稿）</title><style>
*{box-sizing:border-box}body{margin:0;background:#f4f0e7;color:#142126;font:15px/1.8 "Segoe UI","Microsoft YaHei","PingFang SC",sans-serif}.page{max-width:940px;margin:0 auto;padding:52px 24px 70px}.eyebrow{font-size:10px;letter-spacing:.2em;color:#9b6a2f;font-weight:700}.top h1{font-family:"SimSun","Noto Serif SC",Georgia,serif;font-weight:600;font-size:clamp(33px,5vw,58px);line-height:1.2;margin:14px 0 10px}.lead{font-size:18px;color:#315159;max-width:730px}.chips{display:flex;gap:8px;flex-wrap:wrap;margin:22px 0 34px}.chip{border:1px solid #d9c9ae;border-radius:999px;padding:5px 11px;font-size:11px;background:#fbf6eb}.grid{display:grid;grid-template-columns:1.1fr .9fr;gap:20px}.panel{background:#fffdf8;border:1px solid #dfd7c8;border-radius:18px;padding:26px}.panel h2{font-family:"SimSun",Georgia,serif;font-size:24px;font-weight:600;margin:0 0 14px}.pillar{border-left:3px solid #c38b47;padding:3px 0 3px 16px;margin:0 0 18px}.pillar h3{font-size:16px;margin:0 0 4px}.pillar p{font-size:13px;color:#59696e;margin:0}.warn{background:#f4e7d2;border:1px solid #e3cba5;color:#583d1e;border-radius:12px;padding:13px 15px;font-size:12px;line-height:1.65}.gap{padding-left:17px;font-size:13px;color:#59696e}.gap li{margin-bottom:5px}.figure{margin-top:20px}.figure img{display:block;width:100%;height:auto;border-radius:13px;border:1px solid #dfd7c8}.caption{font-size:11px;color:#59696e;margin-top:8px}.links{display:flex;gap:8px;flex-wrap:wrap;margin-top:26px}.links a{display:inline-block;text-decoration:none;font-size:12px;border:1px solid #dfd7c8;border-radius:9px;padding:8px 12px;color:#0e2c35;background:#fffdf8}.links a.primary{background:#0e2c35;color:#fff7ea;border-color:#0e2c35}.foot{border-top:1px solid #dfd7c8;margin-top:30px;padding-top:16px;font-size:11px;color:#59696e;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}@media(max-width:720px){.grid{grid-template-columns:1fr}.page{padding-top:32px}.panel{padding:20px}}@media print{@page{size:A4;margin:15mm}body{background:#fff;font-size:10pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}.page{padding:0;max-width:none}.links{display:none}.grid{gap:12px}.panel{padding:18px;box-shadow:none}.figure{break-inside:avoid}.chips{margin-bottom:20px}}
</style></head><body><main class="page"><header class="top"><div class="eyebrow">ARMYWAN / STRATEGY DRAFT · INTERNAL PREVIEW</div><h1>${esc(title)}</h1><p class="lead">${esc(strategy.headline)}</p><div class="chips"><span class="chip">演示稿 · 非已核实市场研究</span><span class="chip">未审核 · 未发布 · staging</span><span class="chip">本地资产 · 相对路径</span></div></header>
<div class="grid"><section class="panel"><h2>方向与边界</h2><p style="font-size:14px;color:#315159;margin-top:0">${esc(strategy.brief)}</p>${(strategy.pillars ?? []).map((x) => `<div class="pillar"><h3>${esc(x.title)}</h3><p>${esc(x.body)}</p></div>`).join('')}</section><section class="panel"><h2>受众假设</h2><p style="font-size:13px;color:#59696e">${esc(strategy.audience)}</p><h2 style="margin-top:24px">发布前仍需补齐</h2><ul class="gap">${(strategy.boundaries ?? []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul><div class="warn" style="margin-top:18px"><strong>这份文档能证明什么：</strong>能证明本地内容源、固定版和富媒体报告可以由同一条离线流水线一致地产生。它不能证明任何产品功效、市场判断或品牌合规结论。</div></section></div>
<section class="panel figure"><h2>视觉基线 · 联系表</h2><img src="../02-图文资产/contact-sheet.jpg" alt="图文资产联系表"><div class="caption">${esc(posterLabels.join(' · '))}</div></section>
<div class="links"><a class="primary" href="../report.html#summary">打开富媒体报告</a><a href="./strategy.pdf">PDF 固定版</a><a href="./strategy.md">Markdown 源文档</a><a href="../report.md">总报告源文档</a></div>
<footer class="foot"><span>ArmyWan 模块化单体 · 本地交付样板</span><span>来源与哈希以 manifest.json 为准</span></footer></main></body></html>`;
  validateHtmlResources(html, { fromFile: '01-策划案/strategy.html', allowedResources: allowed });
  return html;
}
