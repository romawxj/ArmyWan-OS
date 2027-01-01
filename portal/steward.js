/* ArmyWan-OS v5 Phase 2 — steward chat view (vanilla JS, same-origin only).
 *
 * This is the SECOND entrance to the SAME unified work-order store as the portal
 * task desk (var/v5/orders). It never invents a second dataset:
 *   reads  : GET /api/v5/state  (families, csrf)  +  GET /api/v5/steward/state
 *   writes : POST /api/v5/steward/orders  → source=chat
 * Founder decisions (approve plan / wake / accept) stay in the portal task page,
 * linked from here with the SAME order id.
 */
(function () {
  'use strict';

  const ROOT = document.getElementById('steward-root');
  const S = { data: null, steward: null, selectedId: null, flash: null };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtDT(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fmtSize(n) {
    const num = Number(n || 0);
    if (num >= 1048576) return `${(num / 1048576).toFixed(1)} MB`;
    if (num >= 1024) return `${(num / 1024).toFixed(1)} KB`;
    return `${num} B`;
  }
  function short(v, n) { const s = String(v == null ? '' : v); return s.length > n ? `${s.slice(0, n)}…` : s; }
  function statusTone(status) {
    if (status === 'completed') return 'good';
    if (['awaiting_plan_approval', 'awaiting_wake', 'awaiting_acceptance'].includes(status)) return 'warn';
    if (status === 'blocked') return 'bad';
    if (status === 'in_progress') return 'info';
    return 'plain';
  }
  function badge(text, tone) { return `<span class="v5-badge ${tone || ''}">${esc(text)}</span>`; }
  function sourceLabel(o) {
    return (o.display && o.display.source_label) || (o.source === 'chat' ? '管家对话' : '门户工作台');
  }
  function orders() { return (S.steward && S.steward.orders) || []; }
  function familyOptions(selected) {
    const list = (S.data && S.data.families) || [];
    return ['<option value="">自动判断（推荐）</option>'].concat(list.map((f) => `<option value="${esc(f.id)}"${selected === f.id ? ' selected' : ''}>${esc(f.label)}</option>`)).join('');
  }

  /* ------------------------------------------------------------------ */
  /* selection + loading                                                 */
  /* ------------------------------------------------------------------ */

  function hashId() {
    let raw = String(window.location.hash || '').replace(/^#\/?/, '').trim();
    try { raw = decodeURIComponent(raw); } catch { /* keep raw */ }
    return raw.replace(/^task\//, '').replace(/^order\//, '');
  }

  function pickSelected() {
    const list = orders();
    const want = hashId();
    if (want && list.some((o) => o.id === want)) { S.selectedId = want; return; }
    if (S.selectedId && list.some((o) => o.id === S.selectedId)) return;
    const active = list.find((o) => o.status !== 'completed');
    S.selectedId = list.length ? (active || list[0]).id : null;
  }

  async function load() {
    const headers = { Accept: 'application/json' };
    const [stateRes, stewardRes] = await Promise.all([
      fetch('/api/v5/state', { headers, credentials: 'same-origin' }),
      fetch('/api/v5/steward/state', { headers, credentials: 'same-origin' }),
    ]);
    if (!stateRes.ok) throw new Error(`GET /api/v5/state 失败（HTTP ${stateRes.status}）`);
    if (!stewardRes.ok) throw new Error(`GET /api/v5/steward/state 失败（HTTP ${stewardRes.status}）`);
    const data = await stateRes.json();
    const st = await stewardRes.json();
    if (!data || data.ok === false) throw new Error((data && data.error && data.error.message) || '读取 /api/v5/state 没有成功');
    if (!st || st.ok === false) throw new Error((st && st.error && st.error.message) || '读取 /api/v5/steward/state 没有成功');
    S.data = data;
    S.steward = st.steward || data.steward || null;
    if (!S.steward) throw new Error('服务端没有返回 steward 视图。');
    pickSelected();
  }

  async function api(path, body) {
    let res;
    try {
      res = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Armywan-CSRF': (S.data && S.data.csrfToken) || '',
        },
        body: JSON.stringify(body || {}),
      });
    } catch (err) {
      throw new Error('无法连接本地控制台，请确认启动它的终端仍在运行。');
    }
    let payload = null;
    try { payload = await res.json(); } catch (err) { /* non JSON */ }
    if (!res.ok || !payload || payload.ok === false) {
      const e = new Error((payload && payload.error && payload.error.message) || `请求没有成功（HTTP ${res.status}）`);
      e.code = payload && payload.error && payload.error.code;
      throw e;
    }
    return payload;
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Promise.resolve(ok);
    } catch (err) { return Promise.resolve(false); }
  }

  /* ------------------------------------------------------------------ */
  /* rendering                                                           */
  /* ------------------------------------------------------------------ */

  function flashHtml() {
    if (!S.flash) return '';
    const kind = S.flash.kind || 'info';
    const ico = kind === 'bad' ? '✕' : kind === 'warn' ? '!' : '✓';
    return `<div class="v5-banner ${kind}" role="status"><span class="v5-banner-ico" aria-hidden="true">${ico}</span><div class="v5-grow"><p>${esc(S.flash.text)}</p></div><button class="v5-btn ghost small" type="button" data-st-action="dismiss-flash">知道了</button></div>`;
  }

  function headHtml() {
    const st = S.steward;
    const c = st.counts || {};
    const needs = (st.needs_founder || []).length;
    const queue = (st.steward_queue || []).length;
    return `<header class="v5-task-head">
      <p class="v5-kicker">STEWARD CHAT · 管家对话</p>
      <h1>管家对话：同一张工单的另一个入口</h1>
      <p class="v5-lead">在对话里开单、看进度、接下一步。这里读写的每一张单，都和门户任务台共用同一份存储（<code>${esc((st.store && st.store.dir) || 'var/v5')}</code>${st.store && st.store.shared_with_portal ? ' · shared_with_portal: true' : ''}），不是第二套数据。</p>
      <div class="v5-row wrap">
        <span class="v5-tag">全部 ${esc(c.total == null ? orders().length : c.total)} 张</span>
        <span class="v5-tag">待创始人确认 ${needs}</span>
        <span class="v5-tag">管家队列 ${queue}</span>
        <span class="v5-tag">已完成 ${esc(c.completed == null ? 0 : c.completed)}</span>
        <button class="v5-btn ghost small" type="button" data-st-action="refresh">↻ 刷新</button>
      </div>
    </header>`;
  }

  function createPanelHtml() {
    const dflt = (S.data.settings && S.data.settings.settings && S.data.settings.settings.ui && S.data.settings.settings.ui.default_family) || '';
    return `<section class="v5-panel">
      <div class="v5-panel-head"><div><p class="v5-kicker">SAY IT IN CHAT · 在对话里开单</p><h2>对管家说一句</h2></div></div>
      <form class="steward-create" data-steward-form="create" novalidate>
        <label class="v5-field" for="st-intent"><span class="v5-label">一句话需求</span>
          <textarea class="v5-textarea" id="st-intent" name="intent" rows="3" maxlength="2000" placeholder="例：帮我做一份开年全员会的 10 分钟演讲稿，先给大纲再定稿。" required></textarea></label>
        <div class="v5-form-row">
          <label class="v5-field" for="st-title"><span class="v5-label">标题（可选）</span><input class="v5-input" id="st-title" name="title" maxlength="120" placeholder="留空则由管家起标题"></label>
          <label class="v5-field" for="st-family"><span class="v5-label">类型（可选）</span><select class="v5-select" id="st-family" name="task_family">${familyOptions(dflt)}</select></label>
        </div>
        <button class="v5-btn primary" type="submit">交给管家开单 →</button>
        <p class="v5-form-error" data-steward-error role="alert" hidden></p>
      </form>
      <p class="v5-muted v5-small">来源记为「管家对话」（<code>source=chat</code>），走 <code>POST /api/v5/steward/orders</code>。开单后，批准计划、唤醒岗位、验收等创始人决定仍到门户的同一张工作单里完成。</p>
    </section>`;
  }

  function threadsHtml(selectedId) {
    const list = orders().slice().sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    if (!list.length) {
      return `<section class="v5-panel"><div class="v5-panel-head"><div><p class="v5-kicker">THREADS · 工单</p><h2>对话列表</h2></div></div><div class="v5-empty">还没有工单。对管家说一句，开出第一张。</div></section>`;
    }
    return `<section class="v5-panel">
      <div class="v5-row between"><p class="v5-kicker" style="margin:0">THREADS · 工单（${list.length}）</p><span class="v5-muted v5-small">按最近更新排序</span></div>
      <div class="steward-thread" role="list">
        ${list.map((o) => `<a class="steward-msg" role="listitem" href="#${encodeURIComponent(o.id)}" data-order-link="${esc(o.id)}"${o.id === selectedId ? ' aria-current="true"' : ''}>
          <div class="v5-msg-top"><span class="v5-tag">${esc(sourceLabel(o))}</span><span class="v5-muted v5-small">${esc(fmtDT(o.updated_at))}</span></div>
          <strong>${esc(o.title)}</strong>
          <div class="v5-msg-next">${badge((o.display && o.display.status_label) || o.status, statusTone(o.status))} 下一步 · ${esc((o.next_action && o.next_action.label) || '—')}</div>
          <div class="v5-muted v5-small v5-mono">${esc(o.id)}</div>
        </a>`).join('')}
      </div>
    </section>`;
  }

  function founderQueueHtml() {
    const list = S.steward.needs_founder || [];
    if (!list.length) return '';
    return `<section class="v5-panel flat">
      <div class="v5-row between"><p class="v5-kicker" style="margin:0">WAITING FOR FOUNDER · 等你确认</p><span class="v5-tag">${list.length}</span></div>
      <div class="v5-stack tight" style="margin-top:10px">
        ${list.map((o) => `<a class="v5-order-card" href="${esc(o.href || `/#task/${o.id}`)}">
          <div class="v5-row between"><strong>${esc(short(o.title, 26))}</strong>${badge(o.status_label || o.status, statusTone(o.status))}</div>
          <div class="v5-next">${esc((o.next_action && o.next_action.label) || '处理')} <span class="v5-muted">→ 在门户工作单里完成</span></div>
        </a>`).join('')}
      </div>
    </section>`;
  }

  function stewardCommand(o) {
    const pending = (o.plan.steps || []).filter((s) => s.state !== 'done');
    const nextStep = pending[0];
    const sid = nextStep ? nextStep.id : 's1';
    let cmd;
    if (o.status === 'awaiting_plan_approval') cmd = `node apps/steward/v5-chat.mjs show --order ${o.id}`;
    else if (o.status === 'awaiting_wake') cmd = `# 先到军团页确认唤醒；唤醒后本单自动继续\nnode apps/steward/v5-chat.mjs show --order ${o.id}`;
    else if (o.status === 'changes_requested') cmd = `node apps/steward/v5-chat.mjs deliver --order ${o.id} --step ${sid} --title "按批注修订的交付物" --file <修订后的文件路径> --summary "按批注修订 v${(o.current_version || 1) + 1}"`;
    else if (o.status === 'awaiting_acceptance') cmd = `# 等创始人在门户验收 v${o.current_version || 1}；或先留批注要求修订\nnode apps/steward/v5-chat.mjs show --order ${o.id}`;
    else if (o.status === 'blocked' || o.status === 'completed' || o.status === 'plan_rejected' || o.status === 'cancelled') cmd = `node apps/steward/v5-chat.mjs show --order ${o.id}`;
    else cmd = `node apps/steward/v5-chat.mjs deliver --order ${o.id} --step ${sid} --title "<交付物标题>" --file <绝对路径>`;
    return { cmd, pending, nextStep };
  }

  function artifactRow(o, a) {
    const current = a.version === o.current_version;
    return `<article class="v5-art${current ? ' is-current' : ''}">
      <div class="v5-art-head">
        <div class="v5-row"><h4>${esc(a.title)}</h4>${badge(`v${a.version}`, current ? 'info' : 'plain')}${badge(a.kind || 'file', 'plain')}${a.step_title ? `<span class="v5-muted v5-small">${esc(a.step_id || '')} · ${esc(a.step_title)}</span>` : ''}</div>
        <div class="v5-row"><a class="v5-btn ghost small" href="${esc(a.url)}" target="_blank" rel="noopener">打开</a><a class="v5-btn ghost small" href="${esc(a.download_url || (a.url + '?download=1'))}" download>下载</a></div>
      </div>
      <div class="v5-art-meta"><span class="v5-mono">${esc(a.file_name)}</span><span>${esc(fmtSize(a.size_bytes))}</span><span>管家交付于 ${esc(fmtDT(a.uploaded_at))}</span></div>
      ${a.note ? `<p class="v5-art-note">${esc(a.note)}</p>` : ''}
    </article>`;
  }

  function artifactsPanelHtml(o) {
    const all = (o.artifacts || []).slice().sort((a, b) => (b.version || 0) - (a.version || 0));
    const current = all.filter((a) => a.version === o.current_version);
    const older = all.filter((a) => a.version !== o.current_version);
    let body;
    if (!all.length) {
      body = `<div class="v5-empty">还没有交付物。管家在自己的终端里用 <code>v5-chat deliver --order ${esc(o.id)} --step ${esc(stewardCommand(o).pending[0] ? stewardCommand(o).pending[0].id : 's1')} …</code> 交付后，这里会出现 v1。</div>`;
    } else {
      body = `<div class="v5-stack">${current.map((a) => artifactRow(o, a)).join('')}</div>` +
        (older.length ? `<details class="v5-more"><summary>历史版本（${older.length} 个文件）</summary><div class="v5-stack">${older.map((a) => artifactRow(o, a)).join('')}</div></details>` : '');
    }
    return `<section class="v5-panel">
      <div class="v5-panel-head"><div><p class="v5-kicker">DELIVERABLES · 交付物</p><h2>这张单的交付物</h2><p>当前版本 v${esc(o.current_version || 0)}${o.review && o.review.accepted ? ` · 已验收 v${esc(o.review.accepted.version)}` : ''}</p></div><span class="v5-tag">${all.length} 个文件</span></div>
      ${body}
    </section>`;
  }

  function chatPanelHtml(o) {
    const activity = (o.activity || []).slice();
    const actorMap = { founder: ['创始人', '你'], steward: ['管家', '管'], system: ['系统', '系'] };
    const bubbles = activity.length
      ? activity.map((e) => {
          const who = e.actor || 'system';
          const m = actorMap[who] || actorMap.system;
          return `<div class="steward-bubble ${esc(who)}">
            <span class="avatar" aria-hidden="true">${esc(m[1])}</span>
            <div class="bubble"><div class="v5-msg-top"><strong>${esc(m[0])}</strong><span class="v5-muted v5-small">${esc(fmtDT(e.at))}</span></div><p>${esc(e.text)}</p></div>
          </div>`;
        }).join('')
      : '<div class="v5-empty">这张单还没有对话记录。</div>';
    return `<section class="v5-panel">
      <div class="v5-panel-head"><div><p class="v5-kicker">CONVERSATION · 同一张单的对话</p><h2>谁在什么时候说了什么</h2><p>来自工单自己的 <code>activity</code>：门户上的操作、管家的交付、系统的阻塞，都在这条时间线里。</p></div><span class="v5-tag">${activity.length} 条</span></div>
      <div class="steward-chat">${bubbles}</div>
    </section>`;
  }

  function nextTurnHtml(o) {
    const help = stewardCommand(o);
    const pendingText = help.pending.length
      ? help.pending.map((s) => `${s.id} · ${s.title}（${s.state === 'in_progress' ? '进行中' : '待开始'}）`).join('　')
      : '所有步骤已完成。';
    const owner = (o.next_action && o.next_action.owner) || 'none';
    const ownerText = owner === 'founder' ? '下一步轮到创始人（在门户里完成）' : owner === 'steward' ? '下一步轮到管家' : '目前没有待办';
    const ownerLink = owner === 'founder'
      ? `<a class="v5-btn primary small" href="/#task/${encodeURIComponent(o.id)}">去门户工作单处理 →</a>`
      : '';
    const allHelp = (S.steward.help || {});
    const helpRows = ['create', 'deliver', 'cost', 'block', 'show', 'revise', 'list']
      .filter((k) => allHelp[k])
      .map((k) => `<div><p class="v5-kicker" style="margin-bottom:2px">${esc(k)}</p><pre class="v5-pre">${esc(allHelp[k])}</pre></div>`).join('');
    return `<section class="v5-panel flat">
      <div class="v5-panel-head"><div><p class="v5-kicker">STEWARD TURN · 下一步怎么接</p><h2>${esc(ownerText)}</h2><p>${esc((o.next_action && o.next_action.hint) || '')}</p></div>${ownerLink}</div>
      <p class="v5-muted v5-small" style="margin-bottom:4px">待交付步骤：${esc(pendingText)}</p>
      <p class="v5-label">管家在自己的终端里运行（CLI 入口同样写这份共享存储）：</p>
      <pre class="v5-pre" id="steward-cmd">${esc(help.cmd)}</pre>
      <div class="v5-row wrap"><button class="v5-btn ghost small" type="button" data-st-action="copy" data-copy="${esc(help.cmd)}">复制命令</button></div>
      <details class="v5-more"><summary>管家 CLI 全部命令（apps/steward/v5-chat.mjs）</summary><div class="v5-stack tight" style="margin-top:8px">${helpRows}</div></details>
    </section>`;
  }

  function detailHtml(o) {
    if (!o) {
      return `<section class="v5-stack"><div class="v5-panel"><p class="v5-kicker">NO ORDER YET</p><h2>还没有可看的工单</h2><p class="v5-lead">在左边对管家说一句（至少 4 个字），开出第一张单；它同时也会出现在门户 <a href="/#desk">任务台</a>。</p></div></section>`;
    }
    const st = (o.display && o.display.status_label) || o.status;
    const origin = `${window.location.origin}/#task/${encodeURIComponent(o.id)}`;
    return `<section class="v5-stack">
      <article class="v5-panel">
        <div class="v5-row between wrap">
          <div>
            <p class="v5-kicker">SAME ORDER · 同一张工单</p>
            <h2>${esc(o.title)}</h2>
            <div class="v5-row wrap">${badge(st, statusTone(o.status))}${badge(`来源：${sourceLabel(o)}`, 'plain')}${o.task_family_label ? badge(o.task_family_label, 'plain') : ''}${badge(`当前版本 v${o.current_version || 0}`, 'plain')}</div>
          </div>
          <div class="v5-row wrap"><a class="v5-btn primary small" href="/#task/${encodeURIComponent(o.id)}">在门户打开这张单 ↗</a><button class="v5-btn ghost small" type="button" data-st-action="copy" data-copy="${esc(origin)}">复制门户链接</button></div>
        </div>
        <p class="v5-muted v5-small">工单号 <code>${esc(o.id)}</code> · 两个入口同号：门户 <code>/#task/${esc(o.id)}</code> ↔ 管家 <code>/steward#${esc(o.id)}</code> · 同一存储 <code>${esc((S.steward.store && S.steward.store.dir) || 'var/v5')}</code> · 创建于 ${esc(fmtDT(o.created_at))} · 更新于 ${esc(fmtDT(o.updated_at))}</p>
        <div class="v5-banner info"><span class="v5-banner-ico" aria-hidden="true">→</span><div class="v5-grow"><p>下一步：<strong>${esc((o.next_action && o.next_action.label) || '—')}</strong>${o.next_action && o.next_action.hint ? ` — ${esc(o.next_action.hint)}` : ''}</p></div></div>
        ${o.next_action && o.next_action.owner === 'founder' ? `<p class="v5-muted v5-small">这一步需要创始人在门户里确认（批准计划 / 唤醒岗位 / 验收 / 处理阻塞）。<a href="/#task/${encodeURIComponent(o.id)}">打开同一张单 →</a></p>` : ''}
      </article>
      ${chatPanelHtml(o)}
      ${artifactsPanelHtml(o)}
      ${nextTurnHtml(o)}
    </section>`;
  }

  function render() {
    if (!S.data || !S.steward) return;
    const list = orders();
    const o = list.find((x) => x.id === S.selectedId) || null;
    ROOT.innerHTML = headHtml() + flashHtml() + `<div class="steward-layout">
      <aside class="steward-side">
        ${createPanelHtml()}
        ${threadsHtml(o ? o.id : null)}
        ${founderQueueHtml()}
        <section class="v5-panel flat">
          <p class="v5-kicker" style="margin-bottom:4px">API · 两个入口，一份数据</p>
          <p class="v5-muted v5-small"><code>GET /api/v5/steward/state</code> 读管家视图；<code>POST /api/v5/steward/orders</code> 以 <code>source=chat</code> 开单；<code>GET /api/v5/state</code> 是门户任务台读的同一个 store。</p>
        </section>
      </aside>
      <div class="steward-main" id="steward-detail">${detailHtml(o)}</div>
    </div>`;
    document.title = o ? `ArmyWan 管家 · ${o.title}` : 'ArmyWan 管家 · 管家对话';
  }

  /* ------------------------------------------------------------------ */
  /* actions                                                             */
  /* ------------------------------------------------------------------ */

  async function submitCreate(form) {
    const errEl = form.querySelector('[data-steward-error]');
    const showErr = (msg) => { if (errEl) { errEl.textContent = msg || ''; errEl.hidden = !msg; } };
    showErr('');
    const intent = String(form.elements.intent.value || '').trim();
    const title = String(form.elements.title.value || '').trim();
    const family = String(form.elements.task_family.value || '');
    if (intent.length < 4) {
      showErr('请用一句话说清你要什么（至少 4 个字）。');
      if (form.elements.intent.focus) form.elements.intent.focus();
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    const oldLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '管家正在开单…'; }
    try {
      const body = { intent };
      if (title) body.title = title;
      if (family) body.task_family = family;
      const payload = await api('/api/v5/steward/orders', body);
      const id = payload.order && payload.order.id;
      S.flash = { kind: 'good', text: `已通过管家对话开出 ${id}；它和门户任务台是同一张单（source=chat）。` };
      await load();
      if (id) {
        S.selectedId = id;
        const target = `#${encodeURIComponent(id)}`;
        if (window.location.hash !== target) window.history.replaceState(null, '', target);
      }
      render();
      window.scrollTo(0, 0);
    } catch (err) {
      showErr((err && err.message) || String(err));
      if (btn) { btn.disabled = false; btn.textContent = oldLabel; }
    }
  }

  document.addEventListener('submit', async (ev) => {
    const form = ev.target && ev.target.closest ? ev.target.closest('[data-steward-form="create"]') : null;
    if (!form) return;
    ev.preventDefault();
    await submitCreate(form);
  });

  document.addEventListener('click', async (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('[data-st-action]') : null;
    if (!el) return;
    const action = el.dataset.stAction;
    if (action === 'copy') {
      const ok = await copyText(el.dataset.copy || '');
      const prev = el.textContent;
      el.textContent = ok ? '已复制 ✓' : '复制失败，请手动选择';
      setTimeout(() => { if (el.isConnected) el.textContent = prev; }, 1400);
      if (!ok) window.alert(el.dataset.copy || '');
    } else if (action === 'refresh') {
      try { await load(); render(); } catch (err) { alert(`刷新失败：${err.message || err}`); }
    } else if (action === 'dismiss-flash') {
      S.flash = null; render();
    }
  });

  window.addEventListener('hashchange', () => {
    const id = hashId();
    if (!id) return;
    if (orders().some((o) => o.id === id)) {
      S.selectedId = id;
      S.flash = null;
      render();
      window.scrollTo(0, 0);
    }
  });

  async function boot() {
    try {
      await load();
      render();
    } catch (err) {
      ROOT.innerHTML = `<div class="v5-panel bad"><p class="v5-kicker">OFFLINE · 管家对话读取失败</p><h2>读不到共享工单存储</h2><p class="v5-lead">${esc((err && err.message) || String(err))}</p><p class="v5-muted v5-small">本页读取 <code>GET /api/v5/state</code> 与 <code>GET /api/v5/steward/state</code>。请确认本地控制台正在运行。</p><div class="v5-row"><button class="v5-btn primary" type="button" data-st-action="refresh">重新读取</button><a class="v5-btn ghost" href="/#desk">回门户任务台</a></div></div>`;
    }
  }

  boot();
}());
