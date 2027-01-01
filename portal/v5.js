/* ArmyWan-OS v5 Phase 2 — unified task desk UI (vanilla JS, same-origin only).
 * Routes: #desk (default) · #task/<order-id> · #legion · #settings · #delivery · #routing (模型与配额)
 * The legacy routes (#home, #config, #corps, #dsh, #deliverables, #assets, #guide)
 * are left untouched: handleRoute() hands back to portal.js when route() returns false.
 */
(function () {
  'use strict';

  const DATA = {
    data: null, view: 'desk', orderId: null, flash: null,
    filter: 'all', legionGroup: 'all', legionDuty: 'all', deliveryTab: 'founder', loading: null,
  };
  const VIEWS = ['desk', 'task', 'legion', 'settings', 'delivery', 'routing'];
  const STATUS_LABEL = {
    awaiting_plan_approval: '待批准计划', awaiting_wake: '待唤醒岗位', in_progress: '执行中',
    awaiting_acceptance: '待验收', changes_requested: '待按批注修订', blocked: '已阻塞', completed: '已完成',
    plan_rejected: '计划已退回', cancelled: '已取消',
  };
  const STEP_LABEL = { pending: '待开始', in_progress: '进行中', done: '已完成', blocked: '阻塞' };
  const ACTOR_LABEL = { founder: '你', steward: '管家', system: '系统' };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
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
  function fmtClock(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  function fmtSize(n) {
    if (n == null) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }
  function fmtCny(n) {
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '—';
    return `¥${Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  }
  function short(text, max) {
    const s = String(text == null ? '' : text);
    return s.length > max ? `${s.slice(0, max)}…` : s;
  }
  function badge(text, tone) { return `<span class="v5-badge ${tone || ''}">${esc(text)}</span>`; }
  function statusTone(status) {
    return ({
      awaiting_plan_approval: 'warn', awaiting_wake: 'brass', in_progress: 'info',
      awaiting_acceptance: 'info', changes_requested: 'warn', blocked: 'bad', completed: 'good',
    })[status] || 'plain';
  }
  function statusLabel(order) { return order.display?.status_label || STATUS_LABEL[order.status] || order.status; }
  function familyLabel(order) { return order.display?.family_label || order.task_family_label || order.task_family || '—'; }
  function sourceLabel(order) { return order.display?.source_label || (order.source === 'chat' ? '管家对话' : '门户工作台'); }
  function ownerTone(owner) { return owner === 'founder' ? 'brass' : owner === 'steward' ? 'info' : 'plain'; }

  /* ------------------------------------------------------------------ */
  /* network                                                             */
  /* ------------------------------------------------------------------ */

  async function load() {
    if (DATA.loading) return DATA.loading;
    DATA.loading = (async () => {
      const res = await fetch('/api/v5/state', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
      let payload = null;
      try { payload = await res.json(); } catch { /* handled below */ }
      if (!res.ok || !payload || payload.ok === false) {
        throw new Error(payload?.error?.message || `读取 v5 状态失败（HTTP ${res.status}）`);
      }
      DATA.data = payload;
      return payload;
    })();
    try { return await DATA.loading; } finally { DATA.loading = null; }
  }

  async function api(path, opts) {
    const o = opts || {};
    let res;
    try {
      res = await fetch(path, {
        method: o.method || 'GET',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Armywan-CSRF': DATA.data?.csrfToken || '',
        },
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
      });
    } catch (err) {
      const e = new Error('无法连接本地控制台，请确认启动它的终端仍在运行。');
      e.code = 'NETWORK'; throw e;
    }
    let payload = null;
    try { payload = await res.json(); } catch { /* non JSON */ }
    if (!res.ok || !payload || payload.ok === false) {
      const e = new Error(payload?.error?.message || `请求没有成功（HTTP ${res.status}）`);
      e.code = payload?.error?.code || `HTTP_${res.status}`;
      e.details = payload?.error?.details || null;
      e.status = res.status;
      throw e;
    }
    return payload;
  }

  /* ------------------------------------------------------------------ */
  /* routing                                                             */
  /* ------------------------------------------------------------------ */

  function go(hash) {
    const target = `#${hash}`;
    if (window.location.hash === target) {
      DATA.flash = DATA.flash || null;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      window.location.hash = target;
    }
  }

  function applyChrome() {
    $$('[data-view]').forEach((el) => { el.hidden = el.dataset.view !== DATA.view; });
    const navFor = DATA.view === 'task' ? 'desk' : DATA.view;
    $$('[data-route]').forEach((link) => {
      if (link.dataset.route === navFor) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const titles = { desk: '任务台', task: '工作单', legion: '军团', settings: '设置', delivery: '交付', routing: '模型与配额' };
    document.title = `ArmyWan 管家 · ${titles[DATA.view] || '任务台'}`;
  }

  function render() {
    applyChrome();
    try {
      if (DATA.view === 'desk') renderDesk();
      else if (DATA.view === 'task') renderTask();
      else if (DATA.view === 'legion') renderLegion();
      else if (DATA.view === 'settings') renderSettings();
      else if (DATA.view === 'delivery') renderDelivery();
      else if (DATA.view === 'routing') {
        const root = document.getElementById('view-routing');
        if (root) {
          if (window.ArmyWanV5Routing && typeof window.ArmyWanV5Routing.render === 'function') {
            window.ArmyWanV5Routing.render(root);
          } else {
            root.innerHTML = `<section class="v5-panel"><p class="v5-kicker">ROUTING</p><h2>模型与配额</h2><p class="v5-lead">正在加载路由视图…若长时间没有内容，请刷新页面。</p></section>`;
          }
        }
      }
    } catch (err) {
      const root = document.getElementById(`view-${DATA.view}`);
      if (root) root.innerHTML = `<div class="v5-panel bad"><p class="v5-kicker">UI ERROR</p><h2>页面渲染出错了</h2><p class="v5-lead">${esc(err && err.message ? err.message : String(err))}</p><div class="v5-row"><button class="v5-btn primary" type="button" data-v5-action="refresh">重新读取</button></div></div>`;
    }
  }

  async function refresh() {
    try {
      await load();
      render();
    } catch (err) {
      flashBad(`读取失败：${err.message}`);
      render();
    }
  }

  function flashBanner() {
    if (!DATA.flash) return '';
    const kind = DATA.flash.kind || 'info';
    const ico = kind === 'bad' ? '✕' : kind === 'warn' ? '!' : '✓';
    return `<div class="v5-banner ${kind}" role="status"><span class="v5-banner-ico" aria-hidden="true">${ico}</span><div class="v5-grow"><p>${esc(DATA.flash.text)}</p></div><button class="v5-btn ghost small" type="button" data-v5-action="dismiss-flash">知道了</button></div>`;
  }
  function flashGood(text) { DATA.flash = { kind: 'good', text }; }
  function flashBad(text) { DATA.flash = { kind: 'bad', text }; }

  function route(hash) {
    const raw = String(hash == null ? window.location.hash : hash).replace(/^#\/?/, '').trim();
    const parts = raw.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
    const top = (parts[0] || 'desk').toLowerCase();
    const alias = { desk: 'desk', tasks: 'desk', task: 'task', order: 'task', legion: 'legion', settings: 'settings', delivery: 'delivery', routing: 'routing' };
    if (!(top in alias)) return false;
    let view = alias[top];
    let orderId = view === 'task' ? (parts[1] || '') : null;
    if (view === 'task' && !orderId) { view = 'desk'; orderId = null; }
    const changed = view !== DATA.view || orderId !== DATA.orderId;
    DATA.view = view;
    DATA.orderId = orderId;
    if (changed) DATA.flash = null;

    const renderNow = () => render();
    if (!DATA.data) {
      const boot = document.getElementById('boot');
      load().then(renderNow).catch((err) => {
        if (boot) boot.hidden = true;
        const root = document.getElementById(`view-${DATA.view}`) || document.getElementById('view-desk');
        if (root) {
          root.hidden = false;
          root.innerHTML = `<div class="v5-panel bad"><p class="v5-kicker">OFFLINE</p><h2>v5 状态读取失败</h2><p class="v5-lead">${esc(err.message)}</p><div class="v5-row"><button class="v5-btn primary" type="button" data-v5-action="refresh">重试</button></div></div>`;
        }
      });
    } else {
      renderNow();
    }
    if (changed) window.scrollTo(0, 0);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* small html helpers                                                  */
  /* ------------------------------------------------------------------ */

  function panelHead(kicker, title, sub, extra) {
    return `<div class="v5-panel-head"><div><p class="v5-kicker">${esc(kicker)}</p><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${extra || ''}</div>`;
  }
  function kv(cells) {
    return `<div class="v5-kv">${cells.map((c) => `<div class="v5-kv-cell"><div class="k">${esc(c.k)}</div><div class="v">${c.v}</div>${c.s ? `<div class="s">${c.s}</div>` : ''}</div>`).join('')}</div>`;
  }
  function errBox(form) {
    return `<p class="v5-form-error" data-v5-error role="alert" hidden></p>`;
  }
  function setFormError(form, msg) {
    const el = form.querySelector('[data-v5-error]');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }
  function setBusy(formOrBtn, busy, label) {
    const btn = formOrBtn && formOrBtn.tagName === 'BUTTON' ? formOrBtn : formOrBtn ? formOrBtn.querySelector('button[type="submit"]') : null;
    if (!btn) return;
    if (busy) { btn.dataset.old = btn.textContent; btn.textContent = label || '处理中…'; btn.disabled = true; }
    else { if (btn.dataset.old) { btn.textContent = btn.dataset.old; delete btn.dataset.old; } btn.disabled = false; }
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return Promise.resolve(ok);
    } catch { return Promise.resolve(false); }
  }

  /* ------------------------------------------------------------------ */
  /* DESK                                                                */
  /* ------------------------------------------------------------------ */

  function exampleIntents() {
    const f = (id) => DATA.data.families.find((x) => x.id === id)?.label || id;
    return [
      `给每天通勤两小时的上班族做一款可折叠的助眠眼罩，输出 30 秒口播稿和封面`,
      `把上个月的经营数据整理成一份老板能看懂的复盘报告`,
      `为新品发布写一份活动策划案，包含流程、分工和预算`,
    ].map((t) => ({ t, f: '' }));
  }

  function renderDesk() {
    const root = document.getElementById('view-desk');
    const d = DATA.data;
    const ui = d.settings?.settings?.ui || {};
    const orders = d.orders || [];
    const counts = {
      all: orders.length,
      awaiting_plan_approval: orders.filter((o) => o.status === 'awaiting_plan_approval').length,
      active: orders.filter((o) => ['in_progress', 'awaiting_wake', 'changes_requested'].includes(o.status)).length,
      awaiting_acceptance: orders.filter((o) => o.status === 'awaiting_acceptance').length,
      blocked: orders.filter((o) => o.status === 'blocked').length,
      completed: orders.filter((o) => o.status === 'completed').length,
    };
    const filterDefs = [
      ['all', '全部'], ['awaiting_plan_approval', '待批准'], ['active', '进行中'],
      ['awaiting_acceptance', '待验收'], ['blocked', '阻塞'], ['completed', '已完成'],
    ];
    const filterFn = {
      all: () => true,
      awaiting_plan_approval: (o) => o.status === 'awaiting_plan_approval',
      active: (o) => ['in_progress', 'awaiting_wake', 'changes_requested'].includes(o.status),
      awaiting_acceptance: (o) => o.status === 'awaiting_acceptance',
      blocked: (o) => o.status === 'blocked',
      completed: (o) => o.status === 'completed',
    }[DATA.filter] || (() => true);
    const filtered = orders.filter(filterFn);
    const needsMe = orders.filter((o) => o.next_action && o.next_action.owner === 'founder');

    const familyOptions = ['<option value="">自动判断（推荐）</option>']
      .concat(d.families.map((f) => `<option value="${esc(f.id)}"${ui.default_family === f.id ? ' selected' : ''}>${esc(f.label)}</option>`)).join('');
    const optionalInputs = (d.optional_fields || []).map((f) => `<label class="v5-field"><span class="v5-label">${esc(f.label)}</span><input class="v5-input" name="opt" data-field-key="${esc(f.key)}" maxlength="1000" placeholder="${esc(f.label)}（可选）"></label>`).join('');

    const orderCards = filtered.length ? filtered.map((o) => {
      const na = o.next_action || {};
      const c = o.counts || {};
      return `<a class="v5-order-card" href="#task/${encodeURIComponent(o.id)}">
        <div class="v5-row between"><span>${badge(statusLabel(o), statusTone(o.status))}</span><span class="v5-small v5-muted">${esc(sourceLabel(o))}</span></div>
        <h3>${esc(o.title)}</h3>
        <div class="v5-meta"><span>${esc(familyLabel(o))}</span><span>·</span><span>${c.steps_done || 0}/${c.steps_total || 0} 步</span><span>·</span><span>v${o.current_version || 0}</span>${c.open_annotations ? `<span>·</span><span>${c.open_annotations} 条待修订批注</span>` : ''}</div>
        <div class="v5-next"><strong>下一步：</strong>${esc(na.label || '—')}${na.hint ? `<br><span class="v5-muted">${esc(na.hint)}</span>` : ''}</div>
        <div class="v5-meta"><span class="v5-mono">${esc(o.id)}</span><span>·</span><span>更新 ${esc(fmtDT(o.updated_at))}</span></div>
      </a>`;
    }).join('') : `<div class="v5-empty">${orders.length ? '这个筛选下没有工作单。' : '还没有工作单。上面写一句话，或者去 <a href="/steward">管家对话</a> 开一张。'}</div>`;

    const pendingList = needsMe.length ? `<div class="v5-stack tight">${needsMe.map((o) => `
      <a class="v5-order-card" href="#task/${encodeURIComponent(o.id)}">
        <div class="v5-row between"><strong>${esc(short(o.title, 30))}</strong>${badge(statusLabel(o), statusTone(o.status))}</div>
        <div class="v5-next"><strong>${esc(o.next_action.label)}</strong>${o.next_action.hint ? `<br><span class="v5-muted">${esc(o.next_action.hint)}</span>` : ''}</div>
      </a>`).join('')}</div>` : `<div class="v5-empty">现在没有需要你点确认的事。管家执行中或已完成的任务会出现在左侧。</div>`;

    root.innerHTML = `
      ${flashBanner()}
      <section class="v5-hero" aria-labelledby="v5-hero-title">
        <p class="v5-kicker">V5 · 一句话任务台 · 门户与管家对话共用同一张工单</p>
        <h1 id="v5-hero-title">把想法说出来，<br>剩下的交给管家。</h1>
        <p class="v5-lead">写一句话，管家给出计划、预算、步骤与验收标准；你批准后才开工。每张工单都有同一个编号、同一个存储，门户和管家对话看到的是同一张单。</p>
        <form class="v5-hero-form" data-v5-form="create-order" id="v5-create-form" novalidate>
          <label class="v5-label" for="v5-create-intent">一句话说清你要什么</label>
          <textarea id="v5-create-intent" class="v5-hero-input" name="intent" rows="2" maxlength="2000" placeholder="例如：给每天通勤两小时的上班族做一款可折叠的助眠眼罩，输出 30 秒口播稿和封面" spellcheck="false"></textarea>
          <details class="v5-optional"${ui.show_optional_fields ? '' : ''}>
            <summary>补充条件（可选）：任务族、平台、期限、验收口径…</summary>
            <div class="v5-optional-grid">
              <label class="v5-field"><span class="v5-label">任务族（可留空，管家按内容判断）</span><select class="v5-select" name="task_family">${familyOptions}</select></label>
              ${optionalInputs}
            </div>
            <p class="v5-hero-hint" style="margin-top:8px">都可以留空。写得多，计划更贴你的预期；之后在工单里也能补充。</p>
          </details>
          <div class="v5-hero-actions">
            <button class="v5-btn primary" type="submit">交给管家 →</button>
            <span class="v5-hero-hint">先看计划与预算，批准后才开工；不调用外部模型、不自动发布。</span>
            <a class="v5-ghost-link" href="/steward" style="margin-left:auto">也可以去管家对话开单 →</a>
          </div>
          <p class="v5-hero-err v5-form-error" data-v5-error role="alert" hidden></p>
          <div class="v5-hero-examples" aria-label="示例需求">
            ${exampleIntents().map((x) => `<button type="button" class="v5-xs" data-v5-action="example" data-text="${esc(x.t)}">${esc(short(x.t, 26))}</button>`).join('')}
          </div>
        </form>
      </section>

      <div class="v5-grid">
        <section class="v5-panel" aria-labelledby="v5-orders-title">
          ${panelHead('WORK ORDERS', '工作单', `${counts.all} 张单 · 每一张都可以从门户或管家对话打开`, `<a class="v5-btn ghost small" href="#task/__none__" data-v5-action="noop" hidden></a>`)}
          <div class="v5-row" style="margin-bottom:12px">
            <div class="v5-tabs" role="tablist" aria-label="按状态筛选">
              ${filterDefs.map(([id, label]) => `<button class="v5-tab" type="button" role="tab" aria-pressed="${DATA.filter === id}" data-v5-action="desk-filter" data-filter="${id}">${label}<span class="count">${counts[id]}</span></button>`).join('')}
            </div>
          </div>
          <div class="v5-cards" id="v5-orders-title">${orderCards}</div>
        </section>

        <div class="v5-stack">
          <section class="v5-panel" aria-labelledby="v5-needs-title">
            <div class="v5-panel-head"><div><p class="v5-kicker">WAITING ON YOU</p><h2 id="v5-needs-title">需要你确认 <span class="v5-badge brass plain">${needsMe.length}</span></h2><p>批准计划、唤醒岗位、验收交付物 —— 都在这几步里。</p></div></div>
            ${pendingList}
          </section>
          <section class="v5-panel flat" aria-label="快捷入口">
            <p class="v5-kicker">QUICK LINKS</p>
            <div class="v5-row" style="margin-top:8px">
              <a class="v5-btn ghost small" href="#legion">军团 · ${d.legion?.counts?.on_duty || 0}/${d.legion?.counts?.total || 0} 在岗</a>
              <a class="v5-btn ghost small" href="#delivery">交付 · ${d.delivery?.founder?.count || 0} 项已验收</a>
              <a class="v5-btn ghost small" href="#settings">设置 · 预算与模型</a>
              <a class="v5-btn ghost small" href="/steward">管家对话</a>
            </div>
            <p class="v5-muted v5-small" style="margin-top:10px">存储：<code>var/v5/orders/</code>（共享） · 门户和管家读取同一个状态接口。</p>
          </section>
        </div>
      </div>`;
  }

  async function submitCreateOrder(form) {
    setFormError(form, '');
    const intent = String(form.elements.intent.value || '').trim();
    if (intent.length < 4) { setFormError(form, '请用一句话说清你要什么（至少 4 个字）。'); form.elements.intent.focus(); return; }
    const body = { intent };
    const fam = form.elements.task_family.value;
    if (fam) body.task_family = fam;
    const fields = {};
    $$('[data-field-key]', form).forEach((el) => { const v = String(el.value || '').trim(); if (v) fields[el.dataset.fieldKey] = v; });
    if (Object.keys(fields).length) body.fields = fields;
    const btn = form.querySelector('button[type="submit"]');
    setBusy(btn, true, '管家正在拟计划…');
    try {
      const res = await api('/api/v5/orders', { method: 'POST', body });
      DATA.flash = { kind: 'good', text: `已创建工单 ${res.order.id}：管家拟好了 ${res.order.plan.steps.length} 步计划，等你批准计划与预算。` };
      await load();
      go(`task/${res.order.id}`);
    } catch (err) {
      setFormError(form, err.message);
      setBusy(btn, false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* TASK PAGE                                                           */
  /* ------------------------------------------------------------------ */

  function budgetBits(b) {
    const e = b.estimate || {};
    const a = b.actual || {};
    const cap = Number(b.cap_cny);
    const actual = a.cny == null ? null : Number(a.cny);
    const ratio = actual != null && cap > 0 ? actual / cap : null;
    const label = b.frozen ? '冻结待批' : b.status === 'approved' ? '已批准' : b.status === 'over_cap' ? '超支冻结' : b.approved ? '已批准' : '在限内';
    return { e, a, cap, actual, ratio, label };
  }

  function budgetText(b) {
    const { e, cap, label } = budgetBits(b);
    const est = Number(e.known_max_cny || 0) > 0 ? `已知登记上限 ${fmtCny(e.known_max_cny)}` : '无已登记价目';
    const parts = [`单笔上限 ${fmtCny(cap)}`, est];
    if (e.unpriced_count) parts.push(`${e.unpriced_count} 个未定价步骤`);
    return `${parts.join(' · ')} · ${label}`;
  }

  function tasksHelp(order) {
    const pendingSteps = order.plan.steps.filter((s) => s.state !== 'done').map((s) => s.id).join(' ');
    const nextStep = order.plan.steps.find((s) => s.state !== 'done');
    let cmd;
    if (order.status === 'awaiting_plan_approval') cmd = `node apps/steward/v5-chat.mjs show --order ${order.id}`;
    else if (order.status === 'awaiting_wake') cmd = `# 先去军团页确认唤醒；唤醒后自动继续\nnode apps/steward/v5-chat.mjs show --order ${order.id}`;
    else if (order.status === 'changes_requested') cmd = `node apps/steward/v5-chat.mjs deliver --order ${order.id} --step ${nextStep ? nextStep.id : 's1'} --title "按批注修订的交付物" --file <修订后的文件路径> --summary "按批注修订 v${order.current_version + 1}"`;
    else if (order.status === 'awaiting_acceptance') cmd = `# 等你在门户验收 v${order.current_version}；或先留批注要求修订\nnode apps/steward/v5-chat.mjs show --order ${order.id}`;
    else if (order.status === 'blocked') cmd = `node apps/steward/v5-chat.mjs show --order ${order.id}`;
    else if (order.status === 'completed') cmd = `node apps/steward/v5-chat.mjs show --order ${order.id}`;
    else cmd = `node apps/steward/v5-chat.mjs deliver --order ${order.id} --step ${nextStep ? nextStep.id : 's1'} --title "<交付物标题>" --file <绝对路径>`;
    return { cmd, pendingSteps };
  }

  function artifactCard(order, a) {
    const isImage = a.kind === 'image';
    const isText = ['markdown', 'text', 'json', 'table'].includes(a.kind);
    const current = a.version === order.current_version;
    return `<article class="v5-art${current ? ' is-current' : ''}">
      <div class="v5-art-head">
        <div class="v5-row"><h4>${esc(a.title)}</h4>${badge(`v${a.version}`, current ? 'info' : 'plain')}${badge(a.kind || 'file', 'plain')}${a.step_title ? `<span class="v5-muted v5-small">${esc(a.step_id || '')} · ${esc(a.step_title)}</span>` : ''}</div>
        <div class="v5-row"><a class="v5-btn ghost small" href="${esc(a.url)}" target="_blank" rel="noopener">打开</a><a class="v5-btn ghost small" href="${esc(a.download_url || (a.url + '?download=1'))}" download>下载</a></div>
      </div>
      <div class="v5-art-meta"><span class="v5-mono">${esc(a.id)}</span><span>${esc(a.file_name)}</span><span>${esc(fmtSize(a.size_bytes))}</span><span>管家交付于 ${esc(fmtDT(a.uploaded_at))}</span><span class="v5-mono" title="${esc(a.sha256 || '')}">sha256 ${esc(short(a.sha256 || '', 16))}…</span></div>
      ${a.note ? `<p class="v5-art-note">${esc(a.note)}</p>` : ''}
      ${isImage ? `<img class="v5-preview-img" src="${esc(a.url)}" alt="${esc(a.title)}" loading="lazy">` : ''}
      ${isText || a.kind === 'html' ? `<details class="v5-more" data-v5-preview data-url="${esc(a.url)}"><summary>预览内容</summary><div class="v5-preview-body"><p class="v5-muted v5-small">加载中…</p></div></details>` : (!isImage ? `<details class="v5-more" data-v5-preview data-url="${esc(a.url)}"><summary>查看原始文本</summary><div class="v5-preview-body"><p class="v5-muted v5-small">加载中…</p></div></details>` : '')}
    </article>`;
  }

  function blockersHtml(order) {
    const blockers = (order.blockers || []).filter((b) => !b.resolved);
    const resolved = (order.blockers || []).filter((b) => b.resolved);
    if (!blockers.length && !resolved.length) return '';
    const items = blockers.map((b) => {
      const tone = b.type === 'budget' ? 'bad' : b.type === 'wake' ? 'warn' : 'bad';
      let form = '';
      if (b.type === 'wake') {
        form = `<div class="v5-row"><a class="v5-btn small primary" href="#legion">去军团页确认唤醒 ${esc(b.preset_name || b.preset_id || '')} →</a><span class="v5-muted v5-small">唤醒是一次创始人确认 + 一条台账；确认后本单自动继续。</span></div>`;
      } else if (b.type === 'budget' && order.available_actions?.resolve_budget) {
        const { cap, actual } = budgetBits(order.budget);
        const suggested = Math.max(Number(cap || 0), Number(actual || 0));
        form = `<form class="v5-stack tight" data-v5-form="resolve-budget" data-order="${esc(order.id)}">
          <div class="v5-form-row">
            <label class="v5-field"><span class="v5-label">新的本单上限（CNY，≥ 实际支出）</span><input class="v5-input" type="number" name="new_cap_cny" min="0" step="0.01" value="${esc(suggested)}"></label>
            <label class="v5-field"><span class="v5-label">说明（可选，记入审批台账）</span><input class="v5-input" name="note" maxlength="500" placeholder="为什么同意超支"></label>
          </div>
          <label class="v5-check"><input type="checkbox" name="confirm"> 我确认批准这次超支、把上限调高并解冻预算（清空阻塞后继续执行）</label>
          ${errBox()}
          <div class="v5-row"><button class="v5-btn danger small" type="submit">批准超支并继续</button></div>
        </form>`;
      } else if (b.type === 'steward' && order.available_actions?.unblock) {
        form = `<form class="v5-stack tight" data-v5-form="unblock" data-order="${esc(order.id)}">
          <label class="v5-field"><span class="v5-label">给管家的说明（可选）</span><input class="v5-input" name="note" maxlength="500" placeholder="例如：素材已补充，请继续"></label>
          <label class="v5-check"><input type="checkbox" name="confirm"> 我确认阻塞已解决，让管家继续执行</label>
          ${errBox()}
          <div class="v5-row"><button class="v5-btn small primary" type="submit">解除阻塞并继续</button></div>
        </form>`;
      }
      return `<div class="v5-banner ${tone}" id="blocker-${esc(b.id)}">
        <span class="v5-banner-ico" aria-hidden="true">${b.type === 'wake' ? '⏻' : b.type === 'budget' ? '¥' : '!'}</span>
        <div class="v5-grow"><span class="v5-kicker">${b.type === 'wake' ? 'WAKE APPROVAL' : b.type === 'budget' ? 'BUDGET OVER CAP' : 'STEWARD BLOCKED'} · ${esc(b.id)}</span><strong>${esc(b.what)}</strong><p>${esc(fmtDT(b.since))} 起 · 待你处理</p>${form ? `<div style="margin-top:8px">${form}</div>` : ''}</div>
      </div>`;
    }).join('');
    const resolvedHtml = resolved.length ? `<details class="v5-more"><summary>已解决的阻塞 ${resolved.length} 条</summary><div class="v5-stack tight" style="margin-top:8px">${resolved.map((b) => `<div class="v5-ann included"><div class="v5-ann-head"><span class="v5-mono">${esc(b.id)}</span><span>${esc(b.type)}</span><span>${esc(fmtDT(b.resolved_at))}</span><span>${esc(b.resolved_by || '')}</span></div><p>${esc(b.what)}</p><p class="v5-muted v5-small">处理：${esc(b.resolution || '')}</p></div>`).join('')}</div></details>` : '';
    return `<section class="v5-panel${blockers.some((b) => b.type === 'budget') ? ' bad' : blockers.some((b) => b.type === 'wake') ? ' warn' : ''}" aria-labelledby="v5-blockers-title">
      ${panelHead('BLOCKERS', `阻塞与待处理 <span class="v5-badge ${blockers.length ? 'bad' : 'good'} plain">${blockers.length}</span>`, '阻塞不藏起来：原因、谁该处理、怎么解，都写在同一张单上。')}
      <div class="v5-stack">${items || '<p class="v5-muted">当前没有未解决的阻塞。</p>'}</div>
      ${resolvedHtml ? `<div style="margin-top:12px">${resolvedHtml}</div>` : ''}
    </section>`;
  }

  function taskHtml(order) {
    const id = order.id;
    const na = order.next_action || {};
    const status = order.status;
    const v = order.current_version || 0;
    const counts = order.counts || {};
    const approvedBudget = order.budget.approved === true;
    const isUnpriced = (order.budget.estimate?.unpriced_count || 0) > 0;
    const cap = Number(order.budget.cap_cny || 0);
    const cfgCap = Number(DATA.data.settings?.settings?.budget?.per_order_cap_cny ?? 0);
    const overCap = cap > cfgCap;
    const help = tasksHelp(order);
    const artifacts = (order.artifacts || []).slice().sort((a, b) => b.version - a.version || String(a.step_id || '').localeCompare(String(b.step_id || '')));
    const annotations = order.review?.annotations || [];
    const openAnn = annotations.filter((a) => a.state === 'open');
    const versions = order.review?.versions || [];
    const available = order.available_actions || {};
    const curArtifacts = artifacts.filter((a) => a.version === v);

    const approveForm = status === 'awaiting_plan_approval' ? `<form class="v5-stack tight" data-v5-form="approve-plan" data-order="${esc(id)}" id="v5-approve-form" style="margin-top:14px;padding:14px 16px;border:1px dashed var(--line-strong);border-radius:12px;background:var(--surface-2)">
        <div class="v5-row between"><strong>轮到你：批准计划与预算</strong>${badge('创始人确认', 'brass')}</div>
        <p class="v5-muted v5-small">批准才开工。下面的确认只对本次计划与预算有效，会记入审批台账。</p>
        <label class="v5-check"><input type="checkbox" name="allow_unpriced"${isUnpriced ? '' : ' disabled'}${isUnpriced ? '' : ' checked'}> ${isUnpriced ? `<span>我知道有 <strong>${order.budget.estimate.unpriced_count}</strong> 个步骤的模型调用价目未登记，同意按单笔上限 ${fmtCny(cap)} 内实报（allow_unpriced）</span>` : '<span>本单没有未定价步骤。</span>'}</label>
        <label class="v5-check"><input type="checkbox" name="allow_over_cap"${overCap ? '' : ' disabled'}${overCap ? '' : ' checked'}> ${overCap ? `<span>本单估算上限 ${fmtCny(cap)} 高于当前单笔上限 ${fmtCny(cfgCap)}，我明确批准超额（allow_over_cap）</span>` : `<span>未超出当前单笔上限 ${fmtCny(cfgCap)}，无需超额批准。</span>`}</label>
        <label class="v5-field"><span class="v5-label">审批备注（可选）</span><input class="v5-input" name="note" maxlength="500" placeholder="例如：同意，按这个方案做"></label>
        ${errBox()}
        <div class="v5-row"><button class="v5-btn primary" type="submit">批准计划与预算，开始执行</button><span class="v5-muted v5-small">批准后：${(order.wake_needed || []).length ? `还需唤醒 ${(order.wake_needed || []).map((w) => esc(w.preset_name || w.preset_id)).join('、')}` : '管家立即可以开工'}</span></div>
      </form>
      <details class="v5-more" style="margin-top:10px"><summary>不批准？退回这份计划</summary>
        <form class="v5-stack tight" data-v5-form="reject-plan" data-order="${esc(id)}" style="margin-top:8px">
          <label class="v5-field"><span class="v5-label">退回原因（可选）</span><input class="v5-input" name="note" maxlength="500" placeholder="例如：预算太高，先改方案"></label>
          ${errBox()}
          <div class="v5-row"><button class="v5-btn danger small" type="submit">退回计划</button></div>
        </form>
      </details>` : '';

    const stepsHtml = order.plan.steps.map((s, idx) => {
      const tone = s.state === 'done' ? 'done' : s.state === 'in_progress' ? 'active' : (status === 'blocked' && s.state !== 'done') ? 'blocked' : '';
      const awake = s.needs_wake && !s.on_duty_now && s.state !== 'done';
      return `<div class="v5-step ${tone}">
        <div class="v5-step-num" aria-hidden="true">${s.state === 'done' ? '✓' : idx + 1}</div>
        <div class="v5-step-body">
          <div class="v5-step-head"><h3>${esc(s.title)}</h3>${badge(STEP_LABEL[s.state] || s.state, s.state === 'done' ? 'good' : s.state === 'in_progress' ? 'info' : 'plain')}${awake ? badge('休眠 · 需唤醒', 'brass') : ''}${s.deliverable_version ? badge(`交付 v${s.deliverable_version}`, 'plain') : ''}</div>
          <p class="v5-step-why">${esc(s.purpose || '')}</p>
          ${s.outputs ? `<div class="v5-step-meta"><span>产出：${esc(Array.isArray(s.outputs) ? s.outputs.join('、') : s.outputs)}</span></div>` : ''}
          <div class="v5-step-meta"><span>负责：<a href="#legion" style="text-decoration:none"><strong>${esc(s.owner_name || s.owner_preset)}</strong></a> <span class="v5-mono">${esc(s.owner_preset)}</span></span><span>·</span><span>模型 <span class="v5-mono">${esc(s.owner_model || '—')}</span></span><span>·</span><span>粗估 ${s.estimate?.pricing === 'local' ? '本地' : (s.estimate?.pricing === 'unregistered' ? '价目未登记' : '模型调用')} ${fmtCny(s.estimate?.min_cny)}–${fmtCny(s.estimate?.max_cny)}</span><span>·</span><span>约 ${s.eta_minutes?.min ?? '—'}–${s.eta_minutes?.max ?? '—'} 分钟</span>${(s.mcp || []).length ? `<span>·</span><span>MCP ${esc((s.mcp || []).join('、'))}</span>` : ''}</div>
          ${s.note ? `<p class="v5-art-note">${esc(s.note)}</p>` : ''}
        </div>
      </div>`;
    }).join('');

    const artifactsHtml = artifacts.length ? `<div class="v5-stack">${artifacts.map((a) => artifactCard(order, a)).join('')}</div>` : `<div class="v5-empty">还没有交付物。管家用 <code>v5-chat deliver</code> 交付后，这里会出现 v1${status === 'changes_requested' ? `，修订版是 v${v + 1}` : ''}。</div>`;

    const annotationList = annotations.length ? annotations.map((a) => {
      const included = a.state === 'included';
      return `<div class="v5-ann${included ? ' included' : ''}">
        <div class="v5-ann-head"><span class="v5-mono">${esc(a.id)}</span>${badge(included ? `已在 v${a.included_in_version} 修订` : '待修订', included ? 'good' : 'warn')}<span>${esc(a.target_label || '整单')}</span><span>写于 v${a.created_on_version}</span><span>${esc(fmtDT(a.at))}</span></div>
        ${a.quote ? `<blockquote>“${esc(a.quote)}”</blockquote>` : ''}
        <p>${esc(a.note)}</p>
      </div>`;
    }).join('') : `<p class="v5-muted v5-small">还没有批注。交付 v1 后，你可以指出要改哪里；管家会按批注修订 v${v + 1}。</p>`;

    const annotateForm = available.annotate ? `<form class="v5-stack tight" data-v5-form="annotate" data-order="${esc(id)}" id="v5-annotate-form" style="margin-top:12px">
        <div class="v5-row between"><strong>${status === 'changes_requested' ? `继续补批注（当前 v${v}，将汇总到 v${v + 1}）` : `留批注，请管家修订 v${v + 1}`}</strong>${badge('批注 → 修订 → 再验收', 'warn')}</div>
        <div class="v5-form-row">
          <label class="v5-field"><span class="v5-label">批注对象</span><select class="v5-select" name="artifact_id"><option value="">整单（全部交付物）</option>${curArtifacts.map((a) => `<option value="${esc(a.id)}">v${a.version} · ${esc(a.title)}（${esc(a.file_name)}）</option>`).join('')}</select></label>
          <label class="v5-field"><span class="v5-label">引用原句（可选，≤500 字）</span><input class="v5-input" name="quote" maxlength="500" placeholder="交付物里你想改的那句原话"></label>
        </div>
        <label class="v5-field"><span class="v5-label">批注内容（2–1500 字）：改哪里 → 希望改成什么</span><textarea class="v5-textarea" name="note" rows="3" maxlength="1500" placeholder="例如：第二段的受众描述太宽泛，改成只针对「每天通勤两小时」的上班族；封面标题再短一点。"></textarea></label>
        ${errBox()}
        <div class="v5-row"><button class="v5-btn primary small" type="submit">提交批注，请管家修订 v${v + 1}</button><span class="v5-muted v5-small">提交后本单进入「待按批注修订」，v${v + 1} 交付后再验收。</span></div>
      </form>` : '';

    const acceptForm = available.accept ? `<form class="v5-stack tight" data-v5-form="accept" data-order="${esc(id)}" id="v5-accept-form" style="margin-top:12px;padding:14px 16px;border:1px dashed var(--line-strong);border-radius:12px;background:var(--surface-2)">
        <div class="v5-row between"><strong>验收 v${v}</strong>${badge('验收入交付页', 'good')}</div>
        <input type="hidden" name="version" value="${v}">
        <label class="v5-field"><span class="v5-label">验收备注（可选）</span><input class="v5-input" name="note" maxlength="500" placeholder="例如：可以，按这版交付"></label>
        <label class="v5-check"><input type="checkbox" name="confirm"> 我已核对 <strong>v${v}</strong> 的 ${curArtifacts.length} 个交付物，确认验收并把它们放进「交付 · 创始人交付」</label>
        ${errBox()}
        <div class="v5-row"><button class="v5-btn primary" type="submit">验收通过 v${v}</button><span class="v5-muted v5-small">不满意？先在下面留批注，不点验收。</span></div>
      </form>` : (status === 'awaiting_acceptance' && openAnn.length ? `<div class="v5-banner warn" style="margin-top:12px"><span class="v5-banner-ico">!</span><div class="v5-grow"><strong>还有 ${openAnn.length} 条批注未修订</strong><p>管家提交 v${v + 1} 并用修订回应全部批注后，才能验收。</p></div></div>` : '');

    const reviewBadge = v === 0 ? ''
      : status === 'completed' ? badge(`已验收 v${v}`, 'good')
      : status === 'changes_requested' ? badge(`待按批注修订 v${v}`, 'warn')
      : status === 'awaiting_acceptance' ? badge(`待验收 v${v}`, 'info')
      : badge(`当前 v${v}`, 'info');
    const reviewPanel = `<section class="v5-panel" aria-labelledby="v5-review-title">
      ${panelHead('REVIEW & VERSIONS', '交付物、批注与验收', order.review ? `当前版本 v${v} · ${versions.length} 个版本 · ${annotations.length} 条批注（${openAnn.length} 条待修订）` : `当前版本 v${v} · 尚未交付`, reviewBadge)}
      ${status === 'changes_requested' ? `<div class="v5-banner warn" style="margin-bottom:12px"><span class="v5-banner-ico">✎</span><div class="v5-grow"><strong>已留 ${openAnn.length} 条批注，等管家修订并交付 v${v + 1}</strong><p>管家交付 v${v + 1} 后，全部待修订批注会标为「已修订」，版本升到 v${v + 1}，再请你验收。</p></div></div>` : ''}
      ${versions.length ? `<div class="v5-row" style="margin-bottom:12px">${versions.map((vr) => `<span class="v5-tag ${vr.n === v ? 'brass' : ''}">v${vr.n} · ${esc(fmtDT(vr.at))}${vr.n === v ? ' · 当前' : ''}</span>`).join('')}${order.review?.accepted ? `<span class="v5-tag good">已验收 v${order.review.accepted.version}</span>` : ''}</div>` : ''}
      ${artifactsHtml}
      <div style="margin-top:16px"><h3 style="margin-bottom:8px">批注 · ${annotations.length}</h3><div class="v5-stack tight">${annotationList}</div></div>
      ${annotateForm}
      ${acceptForm}
    </section>`;

    const approvalsHtml = (order.approvals || []).length ? `<details class="v5-more"${status === 'awaiting_plan_approval' ? ' open' : ''}><summary>审批记录 ${order.approvals.length} 条</summary><div class="v5-table-wrap" style="margin-top:8px"><table class="v5-table"><thead><tr><th>审批项</th><th>状态</th><th>申请</th><th>决定</th><th>说明</th></tr></thead><tbody>${order.approvals.map((a) => `<tr><td>${esc(a.title)} <span class="v5-mini v5-mono">${esc(a.id)}</span></td><td>${badge(a.status === 'approved' ? '已批准' : a.status === 'rejected' ? '已退回' : '待批准', a.status === 'approved' ? 'good' : a.status === 'rejected' ? 'bad' : 'warn')}</td><td>${esc(fmtDT(a.requested_at))}<div class="v5-mini">${esc(a.requested_by || '')}</div></td><td>${esc(fmtDT(a.decided_at))}<div class="v5-mini">${esc(a.decided_by || '')}</div></td><td class="v5-mini">${esc(a.decided_note || (a.decided_by ? '已确认' : '等待你确认'))}${a.detail ? `<br>预算状态 ${esc(a.detail.budget_status || '')} · 未定价 ${esc(a.detail.unpriced_count ?? 0)} 项 · 上限 ${fmtCny(a.detail.cap_cny)}` : ''}</td></tr>`).join('')}</tbody></table></div></details>` : '';

    /* cost + timing + evidence */
    const b = order.budget;
    const bb = budgetBits(b);
    const costRows = (order.cost_entries || []).length ? `<div class="v5-table-wrap"><table class="v5-table"><thead><tr><th>时间</th><th class="num">金额</th><th>依据 / 备注</th><th>登记人</th></tr></thead><tbody>${order.cost_entries.map((c) => `<tr><td>${esc(fmtDT(c.at))}</td><td class="num">${esc(fmtCny(c.cny))}</td><td>${esc(c.note)}</td><td>${esc(c.by || 'steward')}</td></tr>`).join('')}</tbody></table></div>` : `<p class="v5-muted v5-small">还没有已确认的花费记录。管家可登记已确认金额，或标记「未确认」。</p>`;
    const recordCostForm = available.record_cost ? `<form class="v5-stack tight" data-v5-form="record-cost" data-order="${esc(id)}" style="margin-top:10px">
        <div class="v5-row between"><strong>登记实际花费（管家动作，此处代登记）</strong>${badge(approvedBudget ? '预算已批准' : '预算未批准', approvedBudget ? 'good' : 'warn')}</div>
        <div class="v5-form-row">
          <label class="v5-field"><span class="v5-label">登记方式</span><select class="v5-select" name="mode"><option value="recorded">已确认金额（CNY）</option><option value="unknown">拿不到账单 —— 标记未确认</option></select></label>
          <label class="v5-field"><span class="v5-label">金额（CNY，已确认时必填）</span><input class="v5-input" type="number" name="cny" min="0" step="0.01" placeholder="例如 0.8"></label>
        </div>
        <label class="v5-field"><span class="v5-label">依据 / 备注（≥2 字，必填）</span><input class="v5-input" name="note" maxlength="500" placeholder="例如：DeepSeek 调用 1 次，账单截图见附件 / 账单未出"></label>
        ${errBox()}
        <div class="v5-row"><button class="v5-btn ghost small" type="submit">登记花费</button><span class="v5-muted v5-small">累计超过上限会冻结预算并阻塞工单，等你批准超支。</span></div>
      </form>` : '';
    const costPanel = `<section class="v5-panel" aria-labelledby="v5-cost-title">
      ${panelHead('COST & TIME', '成本、用时与证据链', '预算上限、估算、实际花费与每一步的证据，都在这一张单里。')}
      ${kv([
        { k: '单笔预算上限', v: esc(fmtCny(bb.cap)), s: `设置里的当前上限 ${fmtCny(cfgCap)}` },
        { k: '估算（已知登记）', v: esc(fmtCny(bb.e.known_max_cny || 0)), s: `未定价步骤 ${esc(bb.e.unpriced_count || 0)} 个` },
        { k: '实际花费', v: esc(bb.a.cny == null ? '未登记' : fmtCny(bb.a.cny)), s: esc(bb.a.status === 'unconfirmed' ? (bb.a.note || '未确认') : (bb.a.note || '已登记')) },
        { k: '预算状态', v: badge(bb.label, b.frozen ? 'bad' : b.approved ? 'good' : 'warn'), s: esc(b.reason || '') },
      ])}
      ${bb.ratio != null ? `<p class="v5-muted v5-small" style="margin-top:8px">已用 ${Math.round(bb.ratio * 100)}% 的单笔上限${bb.a.warning ? '（已过预警线）' : ''}。${b.approval ? `批准人 ${esc(b.approval.by)} · ${esc(fmtDT(b.approval.at))}` : ''}</p>` : ''}
      <div style="margin-top:12px">${costRows}</div>
      ${recordCostForm}
      <div class="v5-kv" style="margin-top:14px">
        ${kv([
          { k: '创建', v: esc(fmtDT(order.timing?.created_at)), s: esc(sourceLabel(order)) },
          { k: '批准计划', v: esc(fmtDT(order.timing?.approved_at)), s: `计划预估 ${order.plan.eta?.min_minutes ?? '—'}–${order.plan.eta?.max_minutes ?? '—'} 分钟` },
          { k: '首次交付', v: esc(fmtDT(order.timing?.first_delivery_at)), s: '' },
          { k: '验收 / 实际用时', v: esc(fmtDT(order.timing?.accepted_at)), s: order.timing?.actual_minutes != null ? `${order.timing.actual_minutes} 分钟（按批准→验收）` : '' },
        ])}
      </div>
    </section>`;

    const shaRows = artifacts.length ? `<div class="v5-table-wrap"><table class="v5-table"><thead><tr><th>版本</th><th>交付物</th><th>文件</th><th>大小</th><th>sha256</th><th>交付时间</th></tr></thead><tbody>${artifacts.map((a) => `<tr><td><span class="v5-tag">v${a.version}</span></td><td>${esc(a.title)}<div class="v5-mini v5-mono">${esc(a.id)}</div></td><td>${esc(a.file_name)}</td><td>${esc(fmtSize(a.size_bytes))}</td><td class="v5-mono" style="max-width:280px;word-break:break-all;font-size:.7rem">${esc(a.sha256)}</td><td>${esc(fmtDT(a.uploaded_at))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="v5-muted v5-small">暂无交付物证据。</p>';
    const activity = (order.activity || []).slice().reverse();
    const activityHtml = activity.length ? `<ul class="v5-activity">${activity.map((e) => `<li><span class="t">${esc(fmtDT(e.at))}</span><span class="who ${esc(e.actor || 'system')}">${esc(ACTOR_LABEL[e.actor] || e.actor || 'system')}</span><span class="txt">${esc(e.text)}</span></li>`).join('')}</ul>` : '<p class="v5-muted v5-small">暂无活动记录。</p>';

    const views = order.views || { portal: `/#task/${id}`, steward: `/steward#${id}` };
    const embedCode = `# 同一张单，两个入口\n门户工作台  http://127.0.0.1:4318${views.portal || `/#task/${id}`}\n管家对话    http://127.0.0.1:4318${views.steward || `/steward#${id}`}\n接口        /api/v5/orders/${id}\n共享存储    var/v5/orders/${id}.json`;

    return `
      ${flashBanner()}
      <div class="v5-task-head">
        <div class="v5-crumb"><a href="#desk">← 任务台</a><span>/</span><span>工作单</span><span>/</span><span class="v5-mono">${esc(id)}</span></div>
        <div class="v5-row between" style="align-items:flex-start">
          <div class="v5-stack tight"><p class="v5-kicker">WORK ORDER · 同一张单，两个入口</p><h1>${esc(order.title)}</h1></div>
          <div class="v5-row"><button class="v5-btn ghost small" type="button" data-v5-action="refresh">↻ 刷新这张单</button><a class="v5-btn ghost small" href="/steward#${encodeURIComponent(id)}">在管家对话里看 →</a></div>
        </div>
        <div class="v5-task-meta">
          ${badge(statusLabel(order), statusTone(status))}
          ${badge(`来源：${sourceLabel(order)}`, 'plain')}
          ${badge(`任务族：${familyLabel(order)}`, 'plain')}
          ${badge(`v${v}`, 'plain')}
          <button class="v5-idchip" type="button" data-v5-action="copy" data-copy="${esc(id)}" title="点击复制工单号">${esc(id)} ⧉</button>
          <span class="v5-muted v5-small">创建 ${esc(fmtDT(order.created_at))} · 更新 ${esc(fmtDT(order.updated_at))}</span>
        </div>
        <div class="v5-banner ${na.owner === 'founder' ? 'warn' : na.owner === 'steward' ? 'info' : 'good'}">
          <span class="v5-banner-ico" aria-hidden="true">${na.owner === 'founder' ? '☞' : na.owner === 'steward' ? '⚙' : '✓'}</span>
          <div class="v5-grow"><span class="v5-kicker">${na.owner === 'founder' ? '轮到你' : na.owner === 'steward' ? '管家在执行' : '已归档'} · NEXT ACTION</span><strong>${esc(na.label || statusLabel(order))}</strong>${na.hint ? `<p>${esc(na.hint)}</p>` : ''}</div>
          ${status === 'awaiting_wake' ? '<a class="v5-btn small primary" href="#legion">去军团页确认唤醒 →</a>' : ''}${status === 'completed' ? '<a class="v5-btn small primary" href="#delivery">在交付页看结果 →</a>' : ''}
        </div>
      </div>

      <section class="v5-panel" aria-labelledby="v5-plan-title">
        ${panelHead('PLAN & BUDGET', '计划、步骤与预算', `管家拟的 ${order.plan.steps.length} 步计划 · ${esc(order.plan.basis || '')}`, `<span class="v5-tag">模板 ${esc(order.plan.template || '—')}</span>`)}
        ${kv([
          { k: '状态', v: badge(statusLabel(order), statusTone(status)), s: order.status },
          { k: '预计用时', v: `${order.plan.eta?.min_minutes ?? '—'}–${order.plan.eta?.max_minutes ?? '—'} 分钟`, s: '粗估，不是承诺；验收后记录实际' },
          { k: '预算', v: esc(budgetText(order.budget)), s: esc(order.budget.reason || '') },
          { k: '当前版本', v: v ? `v${v}` : '尚未交付', s: counts.steps_done ? `${counts.steps_done}/${counts.steps_total} 步已交付` : `${counts.steps_total || order.plan.steps.length} 步待执行` },
        ])}
        ${approveForm}
        <div class="v5-steps" style="margin-top:14px">${stepsHtml}</div>
        <div class="v5-more" style="margin-top:10px">${approvalsHtml}</div>
      </section>

      ${blockersHtml(order)}

      ${reviewPanel}

      <div class="v5-grid">
        <section class="v5-panel" aria-labelledby="v5-evidence-title">
          ${panelHead('EVIDENCE', '交付物证据（哈希与版本）', '交付物的 sha256、大小、交付时间与负责人，可用于复核「同一张单」的结果。')}
          ${shaRows}
          <h3 style="margin:14px 0 8px">活动记录</h3>
          ${activityHtml}
        </section>
        <div class="v5-stack">
          <section class="v5-panel flat" aria-label="同一个工单的两个入口">
            <p class="v5-kicker">SAME ORDER · SAME STORE</p>
            <h3 style="margin:4px 0 8px">这张单，从两个入口都能打开</h3>
            <p class="v5-muted v5-small">门户与管家对话读写同一个 <code>var/v5/orders/${esc(id)}.json</code>，不是两份数据、不是同步副本。下列链接指向同一个工单号。</p>
            <div class="v5-row" style="margin-top:8px">
              <a class="v5-btn ghost small" href="${esc(views.portal || `/#task/${id}`)}">门户：/#task/${esc(id)}</a>
              <a class="v5-btn ghost small" href="${esc(views.steward || `/steward#${id}`)}">管家：/steward#${esc(id)}</a>
              <button class="v5-btn ghost small" type="button" data-v5-action="copy" data-copy="${esc(embedCode)}">复制入口与命令</button>
            </div>
            <pre class="v5-pre" style="margin-top:10px">${esc(embedCode)}</pre>
          </section>
          <section class="v5-panel flat" aria-label="管家下一步命令">
            <p class="v5-kicker">FOR THE STEWARD (T2)</p>
            <h3 style="margin:4px 0 8px">管家下一步怎么接</h3>
            <p class="v5-muted v5-small">管家在命令行 / 对话里用同一个工单号继续。${help.pendingSteps ? `未完成步骤：<span class="v5-mono">${esc(help.pendingSteps)}</span>` : ''}</p>
            <pre class="v5-pre" id="v5-steward-cmd" style="margin-top:8px">${esc(help.cmd)}</pre>
            <div class="v5-row" style="margin-top:8px"><button class="v5-btn ghost small" type="button" data-v5-action="copy" data-copy="${esc(help.cmd)}">复制命令</button><span class="v5-muted v5-small">完整命令见 <a href="/steward#${encodeURIComponent(id)}">管家对话页</a> 的「下一步」。</span></div>
          </section>
        </div>
      </div>`;
  }

  function renderTask() {
    const root = document.getElementById('view-task');
    const order = (DATA.data.orders || []).find((o) => o.id === DATA.orderId);
    if (!order) {
      root.innerHTML = `${flashBanner()}<div class="v5-panel bad"><p class="v5-kicker">NOT FOUND</p><h2>没有找到这张工单</h2><p class="v5-lead">工单 <span class="v5-mono">${esc(DATA.orderId || '')}</span> 不在共享存储里。可能链接里的编号不完整，或它来自另一份存储。</p><div class="v5-row" style="margin-top:14px"><a class="v5-btn primary" href="#desk">回到任务台</a><button class="v5-btn ghost" type="button" data-v5-action="refresh">重新读取</button></div></div>`;
      return;
    }
    root.innerHTML = taskHtml(order);
  }

  /* ------------------------------------------------------------------ */
  /* LEGION                                                              */
  /* ------------------------------------------------------------------ */

  function renderLegion() {
    const root = document.getElementById('view-legion');
    const lg = DATA.data.legion || { presets: [], counts: {} };
    const presets = lg.presets || [];
    const counts = lg.counts || {};
    const groups = [];
    presets.forEach((p) => { const g = p.group || '未分组'; if (!groups.includes(g)) groups.push(g); });
    const filtered = presets.filter((p) => {
      if (DATA.legionGroup !== 'all' && (p.group || '未分组') !== DATA.legionGroup) return false;
      const duty = p.duty === 'on_duty' ? (p.woken ? 'woken' : 'on_duty') : 'sleeping';
      return DATA.legionDuty === 'all' || DATA.legionDuty === duty;
    });
    const dutyTabs = [['all', '全部', presets.length], ['on_duty', '在岗', (counts.on_duty || 0) - (counts.woken || 0)], ['woken', '已唤醒', counts.woken || 0], ['sleeping', '休眠', counts.sleeping || 0]];
    const pending = lg.pending_orders || [];
    const ledger = lg.ledger || [];

    const pendingHtml = pending.length ? `<div class="v5-banner warn"><span class="v5-banner-ico">⏻</span><div class="v5-grow"><strong>${pending.length} 张工单在等这些岗位被唤醒</strong>${pending.map((p) => `<p><a href="#task/${encodeURIComponent(p.id)}" class="v5-mono">${esc(p.id)}</a> · ${esc(p.title)} · 等 ${esc((p.waiting_for || []).join('、'))}</p>`).join('')}</div></div>` : '';

    const cards = filtered.length ? filtered.map((p) => {
      const woken = p.duty === 'on_duty' && p.woken;
      const onDuty = p.duty === 'on_duty';
      const cls = woken ? 'woken' : onDuty ? 'on-duty' : 'sleeping';
      const skills = p.skills || [];
      const mcp = p.mcp || [];
      const wakeForm = !onDuty ? `<form class="v5-approve-box" data-v5-form="wake-preset" data-preset="${esc(p.id)}">
          <div class="v5-row between"><strong>唤醒审批</strong>${badge('需创始人确认 + 记台账', 'brass')}</div>
          <label class="v5-field"><span class="v5-label">唤醒原因（≥4 字，写入台账）</span><input class="v5-input" name="reason" maxlength="300" minlength="4" required placeholder="例如：工单 ${esc((pending[0] && pending[0].id) || 'V5-…')} 需要 ${esc(p.name)} 出手"></label>
          <label class="v5-check"><input type="checkbox" name="confirm"> 我确认唤醒「${esc(p.name)}」（${esc(p.id)}），并同意记入唤醒台账（谁批准、何时、为何）</label>
          ${errBox()}
          <div class="v5-actions"><button class="v5-btn primary small" type="submit">确认唤醒并记台账</button><span class="v5-muted v5-small">唤醒后，等待该岗位的工单会自动继续。</span></div>
        </form>` : '';
      const sleepForm = p.woken ? `<details class="v5-more"><summary>让它回休眠（需确认，也记台账）</summary><form class="v5-approve-box" data-v5-form="sleep-preset" data-preset="${esc(p.id)}" style="margin-top:8px">
          <label class="v5-field"><span class="v5-label">回休眠原因（≥4 字）</span><input class="v5-input" name="reason" maxlength="300" minlength="4" required placeholder="例如：本单已结束，恢复休眠"></label>
          <label class="v5-check"><input type="checkbox" name="confirm"> 我确认让它回休眠并记台账</label>
          ${errBox()}
          <div class="v5-actions"><button class="v5-btn ghost small" type="submit">确认回休眠</button></div>
        </form></details>` : '';
      const wakeInfo = woken && p.wake ? `<div class="v5-ann included"><div class="v5-ann-head"><span>创始人 ${esc(p.wake.by || 'founder')} 于 ${esc(fmtDT(p.wake.at))} 唤醒</span><span class="v5-mono">${esc(p.wake.ledger_id || '')}</span>${p.wake.order_id ? `<a href="#task/${encodeURIComponent(p.wake.order_id)}" class="v5-mono">${esc(p.wake.order_id)}</a>` : ''}</div><p>原因：${esc(p.wake.reason || '')}</p></div>` : '';
      const orders = p.orders || [];
      return `<article class="v5-preset ${cls}">
        <h3>${esc(p.name)} <span class="v5-preset-id">${esc(p.id)}</span>${onDuty ? badge(woken ? '已唤醒 · 在岗' : '在岗', woken ? 'brass' : 'good') : badge('休眠', 'plain')}</h3>
        <div class="v5-preset-row"><span class="v5-tag">${esc(p.group || '未分组')}</span><span>基础值守：${esc(p.base_duty === 'on_duty' ? '在岗' : '休眠')}</span><span>·</span><span>模型 <span class="v5-mono">${esc(p.model || '—')}</span></span>${p.provider ? `<span>·</span><span>${esc(p.provider)}</span>` : ''}${p.active_work ? `<span>·</span><span>在办 ${p.active_work} 单</span>` : ''}</div>
        <div class="v5-preset-tags">${skills.map((s) => `<span class="v5-tag">${esc(s)}</span>`).join('')}${mcp.length ? mcp.map((m) => `<span class="v5-tag brass">MCP · ${esc(m)}</span>`).join('') : '<span class="v5-tag">未挂 MCP</span>'}</div>
        ${orders.length ? `<div class="v5-preset-row">在办工单：${orders.map((oid) => `<a href="#task/${encodeURIComponent(oid)}" class="v5-mono">${esc(oid)}</a>`).join(' · ')}</div>` : ''}
        ${wakeInfo}
        ${wakeForm}
        ${sleepForm}
      </article>`;
    }).join('') : `<div class="v5-empty" style="grid-column:1/-1">这个筛选下没有岗位。</div>`;

    root.innerHTML = `${flashBanner()}
      <div class="v5-task-head">
        <p class="v5-kicker">LEGION · ${counts.total || presets.length} 个预设岗位</p>
        <h1>军团：谁在岗、谁休眠、<br>唤醒谁要你点头。</h1>
        <p class="v5-lead">${counts.total || presets.length} 个预设岗位都写明了职责（duty）、模型、技能与 MCP。休眠岗位要你一次明确确认并记台账，才能接单；唤醒后等待它的工单会自动继续。</p>
        <div class="v5-kv">
          <div class="v5-kv-cell"><div class="k">预设总数</div><div class="v">${counts.total || presets.length}</div><div class="s">roster ${esc(lg.roster?.source || '—')}</div></div>
          <div class="v5-kv-cell"><div class="k">在岗</div><div class="v">${counts.on_duty || 0}</div><div class="s">其中本次唤醒 ${counts.woken || 0}</div></div>
          <div class="v5-kv-cell"><div class="k">休眠</div><div class="v">${counts.sleeping || 0}</div><div class="s">需唤醒审批</div></div>
          <div class="v5-kv-cell"><div class="k">待唤醒工单</div><div class="v">${pending.length}</div><div class="s">${pending.length ? '见下方提示' : '没有工单在等'}</div></div>
        </div>
        ${pendingHtml}
      </div>
      <div class="v5-row between">
        <div class="v5-tabs" role="tablist" aria-label="按值守状态筛选">
          ${dutyTabs.map(([id, label, n]) => `<button class="v5-tab" type="button" role="tab" aria-pressed="${DATA.legionDuty === id}" data-v5-action="legion-duty" data-duty="${id}">${label}<span class="count">${n}</span></button>`).join('')}
        </div>
        <div class="v5-row">
          <label class="v5-field" style="flex-direction:row;align-items:center;gap:6px"><span class="v5-label">分组</span><select class="v5-select" style="min-width:150px;padding:6px 10px" data-v5-change="legion-group"><option value="all">全部分组</option>${groups.map((g) => `<option value="${esc(g)}"${DATA.legionGroup === g ? ' selected' : ''}>${esc(g)}</option>`).join('')}</select></label>
          <span class="v5-muted v5-small">显示 ${filtered.length} / ${presets.length}</span>
        </div>
      </div>
      <div class="v5-cards" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">${cards}</div>
      <details class="v5-panel v5-ledger-details"${ledger.length ? '' : ' '}>
        <summary>唤醒台账 · ${ledger.length} 条（${esc(lg.ledger_file || 'var/v5/legion-ledger.jsonl')}）</summary>
        ${ledger.length ? `<div class="v5-table-wrap" style="margin-top:10px"><table class="v5-table"><thead><tr><th>时间</th><th>动作</th><th>岗位</th><th>批准人</th><th>原因</th><th>关联工单</th><th>台账号</th></tr></thead><tbody>${ledger.map((e) => `<tr><td>${esc(fmtDT(e.at))}</td><td>${badge(e.action === 'wake' ? '唤醒' : '回休眠', e.action === 'wake' ? 'brass' : 'plain')}</td><td>${esc(e.name || '')} <span class="v5-mini v5-mono">${esc(e.preset_id || '')}</span></td><td>${esc(e.approved_by || 'founder')}</td><td>${esc(e.reason || '')}</td><td>${e.order_id ? `<a href="#task/${encodeURIComponent(e.order_id)}" class="v5-mono">${esc(e.order_id)}</a>` : '—'}</td><td class="v5-mono v5-mini">${esc(e.ledger_id || '')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="v5-muted v5-small" style="margin-top:8px">还没有唤醒记录。每次确认唤醒都会追加一行：谁批准、何时、为什么、关联哪张单。</p>'}
      </details>`;
  }

  /* ------------------------------------------------------------------ */
  /* SETTINGS                                                            */
  /* ------------------------------------------------------------------ */

  function capTone(status) {
    if (status === 'connected' || status === 'connected_cli_skill') return 'good';
    if (status === 'installed_not_wired') return 'warn';
    return 'plain';
  }

  function renderSettings() {
    const root = document.getElementById('view-settings');
    const s = DATA.data.settings || {};
    const cfg = s.settings || {};
    const ui = cfg.ui || {};
    const budget = cfg.budget || {};
    const guidance = s.guidance || {};
    const mb = s.model_bindings || {};
    const caps = DATA.data.capabilities || s.mcp || { items: [], counts: {} };
    const usage = s.budget_usage || {};
    const families = DATA.data.families || [];

    const mcpRows = (caps.items || []).map((c) => `<tr><td><strong>${esc(c.label || c.id)}</strong><div class="v5-mini v5-mono">${esc(c.id)}</div></td><td>${badge(c.status_label || c.status, capTone(c.status))}</td><td>${c.mcp_mounted ? '是' : '否'}</td><td>${c.real_invocation ? '已实测' : '未实测'}</td><td class="v5-mini">${esc(c.note || (c.blockers || []).join('；') || '—')}</td></tr>`).join('');
    const modelGroups = (mb.groups || []).map((g) => `<tr><td><span class="v5-mono">${esc(g.model)}</span><div class="v5-mini">${esc(g.provider || '')}</div></td><td>${(g.presets || []).map((p) => `<span class="v5-tag">${esc(p)}</span>`).join(' ')}</td></tr>`).join('');

    root.innerHTML = `${flashBanner()}
      <div class="v5-task-head">
        <p class="v5-kicker">SETTINGS · 管家工作台设置</p>
        <h1>设置：预算、界面偏好与工具状态</h1>
        <p class="v5-lead">这里改的是管家工作台的偏好与预算上限，不保存任何 API Key，也不覆盖 DSH 的外观设置。界面外观（主题、字号、窗口布局）请用 DSH 的 <strong>ui-settings</strong> 技能/设置页。</p>
      </div>
      <div class="v5-grid">
        <section class="v5-panel" aria-labelledby="v5-budget-settings-title">
          ${panelHead('BUDGET', '预算上限与预警线', '按单笔生效；超过上限的花费会冻结预算并阻塞工单，等你批准超支。')}
          <form class="v5-stack" data-v5-form="settings-budget" id="v5-settings-budget">
            <div class="v5-form-row">
              <label class="v5-field"><span class="v5-label">单笔预算上限（CNY，0–100000）</span><input class="v5-input" type="number" name="per_order_cap_cny" min="0" max="100000" step="0.01" required value="${esc(budget.per_order_cap_cny ?? 20)}"></label>
              <label class="v5-field"><span class="v5-label">预警线（占上限比例，0.1–1）</span><input class="v5-input" type="number" name="warning_ratio" min="0.1" max="1" step="0.05" required value="${esc(budget.warning_ratio ?? 0.8)}"></label>
            </div>
            <p class="v5-muted v5-small">当前：上限 ${esc(fmtCny(budget.per_order_cap_cny))} · 预警线 ${Math.round((budget.warning_ratio ?? 0.8) * 100)}% · 已登记实际花费合计 ${esc(fmtCny(usage.actual_cny_total ?? 0))}（${usage.completed_orders ?? 0} 单已完成 / ${usage.open_orders ?? 0} 单未结）。</p>
            ${errBox()}
            <div class="v5-row"><button class="v5-btn primary small" type="submit">保存预算设置</button><span class="v5-muted v5-small">改动会写入 settings-ledger.jsonl。</span></div>
          </form>
        </section>

        <section class="v5-panel" aria-labelledby="v5-ui-settings-title">
          ${panelHead('WORKBENCH PREFERENCES', '管家工作台偏好', '只影响任务台与管家视图，不改变 DSH 的外观。')}
          <div class="v5-banner info" style="margin-bottom:12px"><span class="v5-banner-ico">i</span><div class="v5-grow"><span class="v5-kicker">UI-SETTINGS GUIDANCE</span><strong>改主题、字号、窗口布局？请用 DSH 的 ui-settings 技能/设置页。</strong><p>${esc(guidance.ui_settings || '')}</p></div></div>
          <form class="v5-stack" data-v5-form="settings-ui" id="v5-settings-ui">
            <label class="v5-field"><span class="v5-label">给创始人的界面说明（4–600 字，会显示在设置页）</span><textarea class="v5-textarea" name="guidance" maxlength="600" rows="3">${esc(ui.guidance || guidance.text || '')}</textarea></label>
            <div class="v5-form-row">
              <label class="v5-field"><span class="v5-label">任务台密度</span><select class="v5-select" name="desk_density"><option value="comfortable"${ui.desk_density !== 'compact' ? ' selected' : ''}>comfortable · 宽松</option><option value="compact"${ui.desk_density === 'compact' ? ' selected' : ''}>compact · 紧凑</option></select></label>
              <label class="v5-field"><span class="v5-label">新单默认任务族</span><select class="v5-select" name="default_family"><option value="auto"${ui.default_family === 'auto' || !ui.default_family ? ' selected' : ''}>auto · 自动判断</option>${families.map((f) => `<option value="${esc(f.id)}"${ui.default_family === f.id ? ' selected' : ''}>${esc(f.label)}</option>`).join('')}</select></label>
            </div>
            <label class="v5-check"><input type="checkbox" name="show_optional_fields"${ui.show_optional_fields !== false ? ' checked' : ''}> 在任务台展开「补充条件（可选）」字段（任务族、平台、期限、验收口径等 8 个）</label>
            ${errBox()}
            <div class="v5-row"><button class="v5-btn primary small" type="submit">保存工作台偏好</button><button class="v5-btn ghost small" type="button" data-v5-action="reset-settings">恢复默认设置…</button><span class="v5-muted v5-small">${ui.saved_at ? `上次保存 ${esc(fmtDT(ui.saved_at))}` : '尚未个性化'}</span></div>
          </form>
        </section>
      </div>

      <section class="v5-panel" aria-labelledby="v5-model-title">
        ${panelHead('MODELS', '模型绑定（只读）', '来自 roster 的岗位绑定；本页不写入凭据。实际可用性以 DSH 设置页与 /api/state 为准。', `<span class="v5-tag">来源 ${esc(mb.source || '—')}</span>`)}
        <div class="v5-kv">
          ${['text', 'vision', 'writing'].map((k) => mb[k] ? `<div class="v5-kv-cell"><div class="k">${esc(mb[k].label)}</div><div class="v">${esc(mb[k].model)}</div><div class="s">${esc(mb[k].note || '')}</div></div>` : '').join('')}
        </div>
        <div class="v5-table-wrap" style="margin-top:12px"><table class="v5-table"><thead><tr><th>模型</th><th>绑定的岗位</th></tr></thead><tbody>${modelGroups || '<tr><td colspan="2">—</td></tr>'}</tbody></table></div>
        <p class="v5-muted v5-small" style="margin-top:8px">${esc(mb.configured_note || '')}</p>
      </section>

      <section class="v5-panel" aria-labelledby="v5-mcp-title">
        ${panelHead('MCP & TOOLS', 'MCP / 工具连接状态', `来自 Phase 1 capabilities 报告与本机探测（不读凭据、不调用工具）。检查时间 ${esc(fmtDT(caps.checked_at || caps.generated_at || ''))}。`, `<span class="v5-tag">${esc(caps.source_kind || 'detector')}</span>`)}
        <div class="v5-table-wrap"><table class="v5-table"><thead><tr><th>能力</th><th>状态</th><th>DSH 已挂载</th><th>真实调用</th><th>说明</th></tr></thead><tbody>${mcpRows || '<tr><td colspan="5">暂无探测结果</td></tr>'}</tbody></table></div>
        ${caps.note ? `<p class="v5-muted v5-small" style="margin-top:8px">${esc(caps.note)}</p>` : ''}
      </section>

      <section class="v5-panel flat" aria-label="设置存储">
        <p class="v5-kicker">WHERE IT LIVES</p>
        <p class="v5-muted v5-small" style="margin-top:6px">设置保存在 <code>${esc(s.ledger_file || 'var/v5/settings-ledger.jsonl')}</code> 与 <code>var/v5/settings.json</code>；与工单同属一份 <code>var/v5</code> 本地存储。DSH 外观设置不在这里改。</p>
      </section>`;
  }

  /* ------------------------------------------------------------------ */
  /* DELIVERY                                                            */
  /* ------------------------------------------------------------------ */

  function renderDelivery() {
    const root = document.getElementById('view-delivery');
    const dv = DATA.data.delivery || { founder: { count: 0, items: [] }, ledger: { count: 0, orders: [] } };
    const founder = dv.founder || { count: 0, items: [] };
    const ledger = dv.ledger || { count: 0, orders: [] };
    const tab = DATA.deliveryTab;

    const founderHtml = founder.items.length ? founder.items.map((it) => `<article class="v5-delivery-card">
        <div class="v5-row between" style="align-items:flex-start"><div><p class="v5-kicker">ACCEPTED DELIVERABLE</p><h2 style="margin-top:4px">${esc(it.title)}</h2></div>${badge(`已验收 v${it.accepted_version}`, 'good')}</div>
        <p class="v5-muted v5-small">验收于 ${esc(fmtDT(it.accepted_at))}${it.summary ? ` · ${esc(it.summary)}` : ''}</p>
        <div class="v5-stack tight">${it.files.map((f) => `<div class="v5-deliverable">
            <div><div class="v5-fname">${esc(f.title)}</div><div class="v5-fmeta">${esc(f.file_name)} · ${esc(fmtSize(f.size_bytes))} · ${esc(f.kind)}</div></div>
            <div class="v5-row"><a class="v5-btn small ghost" href="${esc(f.url)}" target="_blank" rel="noopener">打开</a><a class="v5-btn small primary" href="${esc(f.download_url || (f.url + '?download=1'))}" download>下载</a></div>
          </div>`).join('')}</div>
      </article>`).join('') : `<div class="v5-empty">还没有已验收的交付物。工单完成验收后，结果文件会出现在这里 —— 只显示结果，不显示单号、成本或内部记录。</div>`;

    const ledgerHtml = ledger.orders.length ? `<div class="v5-table-wrap"><table class="v5-table"><thead><tr><th>工单</th><th>状态</th><th>来源</th><th>任务族</th><th>版本</th><th>预算 / 实际</th><th>步骤负责人</th><th>成本条目</th></tr></thead><tbody>${ledger.orders.map((o) => {
      const b = o.budget || {};
      const actual = b.actual && b.actual.cny != null ? fmtCny(b.actual.cny) : '未登记';
      return `<tr>
        <td><a href="#task/${encodeURIComponent(o.order_id)}" class="v5-mono">${esc(o.order_id)}</a><div class="v5-mini">${esc(o.title)}</div></td>
        <td>${badge(o.status_label || o.status, statusTone(o.status))}</td>
        <td>${esc(o.source_label || o.source)}</td>
        <td>${esc(o.task_family_label || o.task_family)}</td>
        <td>v${esc(o.current_version)}</td>
        <td>${esc(fmtCny(b.cap_cny))} / ${esc(actual)}<div class="v5-mini">${esc(b.status || '')}${b.frozen ? ' · 冻结' : ''}</div></td>
        <td>${(o.steps || []).map((s) => `<div class="v5-mini"><span class="v5-tag">${esc(s.state)}</span> ${esc(s.owner_name || s.owner_preset)} <span class="v5-mono">${esc(s.owner_model || '')}</span></div>`).join('')}</td>
        <td>${(o.cost_entries || []).length} 条</td>
      </tr>`;
    }).join('')}</tbody></table></div>
      <div class="v5-stack" style="margin-top:14px">${ledger.orders.map((o) => `<details class="v5-panel flat v5-ledger-details"><summary>内部台账详情 · ${esc(o.order_id)} · 活动 ${o.activity.length} 条 / 批注 ${o.annotations.length} 条 / 审批 ${o.approvals.length} 条</summary>
        <div class="v5-stack" style="margin-top:12px">
          <div class="v5-table-wrap"><table class="v5-table"><thead><tr><th>版本</th><th>交付物</th><th>文件</th><th>大小</th><th>sha256</th><th>上传</th></tr></thead><tbody>${(o.artifacts || []).map((a) => `<tr><td>v${esc(a.version)}</td><td>${esc(a.title)}</td><td>${esc(a.file_name)}</td><td>${esc(fmtSize(a.size_bytes))}</td><td class="v5-mono" style="max-width:260px;word-break:break-all;font-size:.7rem">${esc(a.sha256)}</td><td>${esc(fmtDT(a.uploaded_at))}</td></tr>`).join('') || '<tr><td colspan="6">无交付物</td></tr>'}</tbody></table></div>
          ${(o.annotations || []).length ? `<div><h4 style="margin-bottom:6px">批注</h4><div class="v5-stack tight">${o.annotations.map((a) => `<div class="v5-ann${a.state === 'included' ? ' included' : ''}"><div class="v5-ann-head"><span class="v5-mono">${esc(a.id)}</span>${badge(a.state === 'included' ? `已在 v${a.included_in_version} 修订` : '待修订', a.state === 'included' ? 'good' : 'warn')}<span>${esc(a.target_label || '整单')}</span></div>${a.quote ? `<blockquote>“${esc(a.quote)}”</blockquote>` : ''}<p>${esc(a.note)}</p></div>`).join('')}</div></div>` : ''}
          <div><h4 style="margin-bottom:6px">审批</h4><div class="v5-table-wrap"><table class="v5-table"><thead><tr><th>审批项</th><th>状态</th><th>决定时间</th><th>决定人</th><th>备注</th></tr></thead><tbody>${(o.approvals || []).map((a) => `<tr><td>${esc(a.title)}</td><td>${esc(a.status)}</td><td>${esc(fmtDT(a.decided_at))}</td><td>${esc(a.decided_by || '')}</td><td>${esc(a.decided_note || '')}</td></tr>`).join('')}</tbody></table></div></div>
          <div><h4 style="margin-bottom:6px">活动与成本</h4><ul class="v5-activity">${(o.activity || []).slice().reverse().map((e) => `<li><span class="t">${esc(fmtDT(e.at))}</span><span class="who ${esc(e.actor || 'system')}">${esc(ACTOR_LABEL[e.actor] || e.actor || 'system')}</span><span class="txt">${esc(e.text)}</span></li>`).join('')}</ul></div>
        </div>
      </details>`).join('')}</div>` : `<div class="v5-empty">台账还是空的。任何状态的工单都会出现在内部台账里。</div>`;

    root.innerHTML = `${flashBanner()}
      <div class="v5-task-head">
        <p class="v5-kicker">DELIVERY · 两层分离，不混排</p>
        <h1>交付：给创始人的结果，<br>和给审计的内部台账。</h1>
        <p class="v5-lead">创始人层只给已验收版本的结果文件，能直接打开、下载；内部台账另放一个页签：单号、岗位、模型、成本、哈希与活动记录都在那里。两层不混排。</p>
      </div>
      <div class="v5-tabs" role="tablist" aria-label="交付视图切换">
        <button class="v5-tab" type="button" role="tab" aria-selected="${tab === 'founder'}" data-v5-action="delivery-tab" data-tab="founder">创始人交付<span class="count">${founder.count || 0}</span></button>
        <button class="v5-tab" type="button" role="tab" aria-selected="${tab === 'ledger'}" data-v5-action="delivery-tab" data-tab="ledger">内部台账<span class="count">${ledger.count || 0}</span></button>
      </div>
      ${tab === 'founder' ? `<div class="v5-stack">${founderHtml}<p class="v5-muted v5-small">只展示已验收的结果文件。单号、岗位、模型、哈希、成本、活动记录不在此层 —— 需要审计请切到「内部台账」。</p></div>` : `<div class="v5-stack">${ledgerHtml}<p class="v5-muted v5-small">台账含内部标识、sha256、成本与活动日志；共 ${ledger.count || 0} 张单。</p></div>`}`;
  }

  /* ------------------------------------------------------------------ */
  /* form actions                                                        */
  /* ------------------------------------------------------------------ */

  const ACTION_FLASH = {
    'approve-plan': (r) => r.order.status === 'awaiting_wake' ? '计划与预算已批准；还有休眠岗位要你去军团页确认唤醒。' : '计划与预算已批准，管家可以开工了。',
    'reject-plan': () => '已退回计划。',
    'annotate': (r) => `批注已提交；管家修订并交付 v${r.order.current_version + 1} 后，请你重新验收。`,
    'accept': () => '已验收：交付物已进入「交付 · 创始人交付」，内部台账也保留了记录。',
    'resolve-budget': () => '已批准超支并解冻预算，工单继续。',
    'unblock': () => '已解除阻塞，管家可以继续。',
    'record-cost': () => '花费已登记，预算与台账已更新。',
  };

  async function orderAction(form, leaf) {
    setFormError(form, '');
    const id = form.dataset.order;
    let body = {};
    if (leaf === 'approve-plan') {
      body = {
        allow_unpriced: form.elements.allow_unpriced ? form.elements.allow_unpriced.checked === true : false,
        allow_over_cap: form.elements.allow_over_cap ? form.elements.allow_over_cap.checked === true : false,
        note: form.elements.note ? String(form.elements.note.value || '').trim() : '',
      };
    } else if (leaf === 'reject-plan') {
      body = { note: form.elements.note ? String(form.elements.note.value || '').trim() : '' };
    } else if (leaf === 'annotate') {
      const note = String(form.elements.note.value || '').trim();
      if (note.length < 2) { setFormError(form, '请写清要改哪里、希望改成什么样（至少 2 个字）。'); form.elements.note.focus(); return; }
      body = { note, quote: String(form.elements.quote.value || '').trim() };
      if (form.elements.artifact_id.value) body.artifact_id = form.elements.artifact_id.value;
    } else if (leaf === 'accept') {
      if (!form.elements.confirm.checked) { setFormError(form, '请先勾选确认：你已核对当前版本的交付物。'); return; }
      body = { version: Number(form.elements.version.value), note: String(form.elements.note.value || '').trim() };
    } else if (leaf === 'resolve-budget') {
      if (!form.elements.confirm.checked) { setFormError(form, '请先勾选确认：批准这次超支并把上限调高。'); return; }
      const newCap = Number(form.elements.new_cap_cny.value);
      if (!Number.isFinite(newCap) || newCap < 0) { setFormError(form, '新的上限必须是 ≥0 的数字。'); return; }
      body = { confirmed: true, approve_over_cap: true, new_cap_cny: newCap, note: String(form.elements.note.value || '').trim() };
    } else if (leaf === 'unblock') {
      if (!form.elements.confirm.checked) { setFormError(form, '请先勾选确认：阻塞已解决，让管家继续。'); return; }
      body = { confirmed: true, note: String(form.elements.note.value || '').trim() };
    } else if (leaf === 'record-cost') {
      const note = String(form.elements.note.value || '').trim();
      if (note.length < 2) { setFormError(form, '登记花费必须写明依据/备注（至少 2 个字）。'); form.elements.note.focus(); return; }
      if (form.elements.mode.value === 'unknown') body = { unknown: true, note };
      else {
        const cny = Number(form.elements.cny.value);
        if (form.elements.cny.value === '' || !Number.isFinite(cny) || cny < 0) { setFormError(form, '请填写 ≥0 的金额；拿不到账单就选「标记未确认」。'); form.elements.cny.focus(); return; }
        body = { cny, note };
      }
    }
    const btn = form.querySelector('button[type="submit"]');
    setBusy(btn, true, '提交中…');
    try {
      const res = await api(`/api/v5/orders/${encodeURIComponent(id)}/${leaf}`, { method: 'POST', body });
      DATA.flash = { kind: 'good', text: (ACTION_FLASH[leaf] || (() => '已完成。'))(res) };
      await load();
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setFormError(form, err.message);
      setBusy(btn, false);
    }
  }

  async function presetAction(form, action) {
    setFormError(form, '');
    const id = form.dataset.preset;
    const reason = String(form.elements.reason.value || '').trim();
    if (reason.length < 4) { setFormError(form, '请写明原因（至少 4 个字），会记入台账。'); form.elements.reason.focus(); return; }
    if (!form.elements.confirm.checked) { setFormError(form, action === 'wake' ? '请勾选确认：我确认唤醒该岗位并同意记台账。' : '请勾选确认：我确认让它回休眠并记台账。'); return; }
    const btn = form.querySelector('button[type="submit"]');
    setBusy(btn, true, action === 'wake' ? '唤醒中…' : '休眠中…');
    try {
      const res = await api(`/api/v5/legion/presets/${encodeURIComponent(id)}/${action}`, { method: 'POST', body: { reason, confirmed: true } });
      if (action === 'wake') {
        const resumed = res.result?.resumed_orders || [];
        DATA.flash = { kind: 'good', text: `已唤醒「${res.result?.preset?.name || id}」并记台账 ${res.result?.ledger?.ledger_id || ''}。${resumed.length ? `自动恢复了 ${resumed.length} 张等待中的工单：${resumed.join('、')}` : '相关工单会在下一步继续。'}` };
      } else {
        DATA.flash = { kind: 'good', text: `「${res.result?.preset?.name || id}」已回休眠，台账 ${res.result?.ledger?.ledger_id || ''}。` };
      }
      await load();
      render();
    } catch (err) {
      setFormError(form, err.message);
      setBusy(btn, false);
    }
  }

  async function submitSettings(form, kind) {
    setFormError(form, '');
    let body;
    if (kind === 'budget') {
      const cap = Number(form.elements.per_order_cap_cny.value);
      const ratio = Number(form.elements.warning_ratio.value);
      if (!Number.isFinite(cap) || cap < 0 || cap > 100000) { setFormError(form, '单笔预算上限需在 0–100000 之间。'); return; }
      if (!Number.isFinite(ratio) || ratio < 0.1 || ratio > 1) { setFormError(form, '预警线需在 0.1–1 之间。'); return; }
      body = { budget: { per_order_cap_cny: cap, warning_ratio: ratio } };
    } else {
      body = { ui: {
        guidance: String(form.elements.guidance.value || '').trim(),
        desk_density: form.elements.desk_density.value,
        default_family: form.elements.default_family.value,
        show_optional_fields: form.elements.show_optional_fields.checked === true,
      } };
    }
    const btn = form.querySelector('button[type="submit"]');
    setBusy(btn, true, '保存中…');
    try {
      await api('/api/v5/settings', { method: 'PUT', body });
      await load();
      DATA.flash = { kind: 'good', text: kind === 'budget' ? '预算设置已保存。' : '工作台偏好已保存（不影响 DSH 外观设置）。' };
      render();
    } catch (err) {
      setFormError(form, err.message);
      setBusy(btn, false);
    }
  }

  async function resetSettings() {
    const ok = window.confirm('恢复默认设置？这会重置单笔预算上限、预警线与工作台偏好；已创建的工单不受影响。');
    if (!ok) return;
    try {
      const res = await api('/api/v5/settings/reset', { method: 'POST', body: { confirmed: true } });
      await load();
      DATA.flash = { kind: 'good', text: `已恢复默认设置：单笔上限 ${fmtCny(res.settings?.settings?.budget?.per_order_cap_cny)}。` };
      render();
    } catch (err) {
      flashBad(`恢复默认失败：${err.message}`);
      render();
    }
  }

  /* ------------------------------------------------------------------ */
  /* event delegation                                                    */
  /* ------------------------------------------------------------------ */

  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest ? ev.target.closest('form[data-v5-form]') : null;
    if (!form) return;
    ev.preventDefault();
    const kind = form.dataset.v5Form;
    if (kind === 'create-order') submitCreateOrder(form);
    else if (kind === 'approve-plan') orderAction(form, 'approve-plan');
    else if (kind === 'reject-plan') orderAction(form, 'reject-plan');
    else if (kind === 'annotate') orderAction(form, 'annotate');
    else if (kind === 'accept') orderAction(form, 'accept');
    else if (kind === 'resolve-budget') orderAction(form, 'resolve-budget');
    else if (kind === 'unblock') orderAction(form, 'unblock');
    else if (kind === 'record-cost') orderAction(form, 'record-cost');
    else if (kind === 'wake-preset') presetAction(form, 'wake');
    else if (kind === 'sleep-preset') presetAction(form, 'sleep');
    else if (kind === 'settings-budget') submitSettings(form, 'budget');
    else if (kind === 'settings-ui') submitSettings(form, 'ui');
  });

  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest ? ev.target.closest('[data-v5-action]') : null;
    if (!el || el.tagName === 'A') return;
    const action = el.dataset.v5Action;
    if (action === 'example') {
      const ta = document.getElementById('v5-create-intent');
      if (ta) { ta.value = el.dataset.text || ''; ta.focus(); ta.setSelectionRange(0, 0); }
    } else if (action === 'desk-filter') {
      DATA.filter = el.dataset.filter || 'all';
      render();
    } else if (action === 'legion-duty') {
      DATA.legionDuty = el.dataset.duty || 'all';
      render();
    } else if (action === 'delivery-tab') {
      DATA.deliveryTab = el.dataset.tab === 'ledger' ? 'ledger' : 'founder';
      render();
    } else if (action === 'dismiss-flash') {
      DATA.flash = null;
      render();
    } else if (action === 'refresh') {
      await refresh();
    } else if (action === 'copy') {
      const ok = await copyText(el.dataset.copy || '');
      const prev = el.textContent;
      el.textContent = ok ? '已复制 ✓' : '复制失败，请手动选择';
      setTimeout(() => { if (el.isConnected) el.textContent = prev; }, 1400);
      if (!ok) window.alert(el.dataset.copy || '');
    } else if (action === 'reset-settings') {
      await resetSettings();
    }
  });

  document.addEventListener('change', (ev) => {
    const el = ev.target.closest ? ev.target.closest('[data-v5-change="legion-group"]') : null;
    if (!el) return;
    DATA.legionGroup = el.value || 'all';
    render();
  });

  document.addEventListener('toggle', async (ev) => {
    const el = ev.target;
    if (!el || el.tagName !== 'DETAILS' || !el.matches || !el.matches('details[data-v5-preview]')) return;
    if (!el.open || el.dataset.loaded === '1') return;
    el.dataset.loaded = '1';
    const body = el.querySelector('.v5-preview-body');
    if (!body) return;
    try {
      const res = await fetch(el.dataset.url, { credentials: 'same-origin', headers: { Accept: 'text/plain, */*' } });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      body.innerHTML = `<pre class="v5-pre">${esc(text)}</pre>`;
    } catch (err) {
      body.innerHTML = `<p class="v5-form-error">预览加载失败：${esc(err.message)}</p>`;
    }
  }, true);

  window.ArmyWanV5 = { route: route, rerender: render, reload: refresh, get state() { return DATA.data; }, get view() { return DATA.view; } };

  // When a v5 hash is already present at load time, route immediately (portal.js will also call route()).
  if (window.location.hash) route(window.location.hash);
}());
