/* ArmyWan local command desk — vanilla JS, same-origin only. */
(function () {
  'use strict';

  const ROUTES = ['home', 'config', 'corps', 'dsh', 'deliverables', 'assets', 'guide'];
  const ROUTE_TITLES = {
    home: '总览', config: '快速配置', corps: '军团档案', dsh: '模型与工具',
    deliverables: '交付物总览', assets: '交付与目录', guide: '上手与升级',
  };
  const GITHUB = 'https://github.com/romawxj/ArmyWan-OS';
  const THEME_KEY = 'armywan-portal-theme';
  const app = {
    state: null, csrfToken: null, view: 'home', lastOrder: null,
    prefsDirty: false, poolsDirty: false, populating: false, booted: false,
  };

  const ROLE_META = {
    steward: { name: '管家', tagline: '统筹全局，守住交付' },
    researcher: { name: '研究员', tagline: '找资料，标出缺口' },
    analyst: { name: '分析师', tagline: '把素材变成判断' },
    copywriter: { name: '文案', tagline: '把想法说成人话' },
    reviewer: { name: '审稿人', tagline: '先挑错，再放行' },
    producer: { name: '制作人', tagline: '把脚本做成预览' },
    auditor: { name: '审计官', tagline: '证据与合规的最后一道门' },
    publisher: { name: '发布官', tagline: '只走已批准的发布通道' },
  };
  const CAPABILITY_META = {
    'research.local': '本地研究整理',
    'draft.local': '本地起草',
    'review.local': '只读审核',
    'generate.preview': '本地预览生成',
    'deliver.package': '本地交付打包',
    'publish.external': '外部发布',
    'media.generate.master': '高成本母版生成',
    'browser.publish': '浏览器发布',
  };
  const POOL_META = {
    'research-worker': { name: '研究与资料整理', desc: '资料检索、竞品梳理与来源整理' },
    'text-worker': { name: '文案与策划', desc: '文案、脚本与内容策划' },
    'review-worker': { name: '一致性与策略审核', desc: '事实一致性、语气与规则审核' },
    'image-worker': { name: '图片预览与封面', desc: '本地图片预览与封面方案' },
    'video-worker': { name: '视频预览与剪辑', desc: '本地视频预览与剪辑草稿' },
    'audio-worker': { name: '配音与音频', desc: '本地配音与音频草稿' },
    'browser-worker': { name: '浏览器任务', desc: '当前被能力门控，不用于自动发布' },
    'publish-worker': { name: '发布任务', desc: '当前被能力门控，只保留给人工发布' },
    'report-worker': { name: '报告与交付打包', desc: '报告、清单与本地交付包' },
  };
  const MODEL_NOTE = {
    'deepseek-v4.1-flash-1214': '两个逻辑角色指向同一个真实供应商模型，不是双供应商冗余；证据只覆盖隔离 staging 的受控 read/write 循环，不代表生产可用。',
    happywan: '只用于受控参考视频生成或编辑，不担任 primary-planner 或 internal-test；费用、账号配额、更高分辨率与生产路径都未验收。',
  };
  const DIRECTORY_HREF = (path) => `${GITHUB}/blob/main/${String(path).split('/').map(encodeURIComponent).join('/')}`;

  function $(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }
  function truncate(value, max = 140) {
    const text = String(value ?? '');
    return text.length > max ? `${text.slice(0, max)}…` : text;
  }
  function fmtDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(date);
  }
  function fmtTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(date);
  }
  function fmtBytes(value) {
    if (value === null || value === undefined) return '—';
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }
  function labelOf(options, id) {
    return (options || []).find((item) => item.id === id)?.label ?? id ?? '—';
  }
  function roleName(id) { return ROLE_META[id]?.name ?? id ?? '—'; }
  function capName(id) { return CAPABILITY_META[id] ?? id ?? '—'; }

  /* ---------- Theme + routing ---------- */
  function setupTheme() {
    let theme = null;
    try { theme = window.localStorage.getItem(THEME_KEY); } catch { /* private mode */ }
    if (!['light', 'dark'].includes(theme)) {
      theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    applyTheme(theme);
  }
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const button = $('theme-toggle');
    if (button) {
      const next = theme === 'dark' ? '浅色' : '深色';
      button.setAttribute('aria-label', `切换到${next}主题`);
      button.title = `切换到${next}主题`;
    }
  }
  function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { window.localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
  }
  function handleRoute() {
    const hash = window.location.hash.replace(/^#/, '');
    const route = ROUTES.includes(hash) ? hash : 'home';
    app.view = route;
    document.querySelectorAll('[data-view]').forEach((view) => {
      view.hidden = view.dataset.view !== route;
    });
    document.querySelectorAll('[data-route]').forEach((link) => {
      if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    const workspace = app.state?.settings?.preferences?.workspace_label || 'ArmyWan 军团';
    document.title = `${workspace} · ${ROUTE_TITLES[route] || '本地控制台'}`;
    if (app.booted) window.scrollTo({ top: 0, behavior: 'smooth' });
    else if (!app.booted) window.scrollTo(0, 0);
  }

  /* ---------- Network ---------- */
  async function loadState() {
    const boot = $('boot');
    const message = $('boot-message');
    const retry = $('boot-retry');
    const open = $('boot-open');
    if (window.location.protocol === 'file:') {
      boot.hidden = false;
      boot.classList.add('boot-error');
      retry.hidden = true;
      open.hidden = false;
      message.textContent = '你打开的是静态 index.html 文件，不是正在运行的控制台地址。请保持 start-armywan.cmd 启动后的黑色窗口开着，然后点击下方“打开本地控制台”。如果服务还没启动，请回到仓库根目录双击 start-armywan.cmd（或运行 npm.cmd start）。';
      return;
    }
    if (!app.state) {
      boot.hidden = false;
      boot.classList.remove('boot-error');
      retry.hidden = true;
      message.textContent = '读取本地登记表与交付状态…';
    }
    try {
      const response = await fetch('/api/state', {
        cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' },
      });
      let data = null;
      try { data = await response.json(); } catch { /* handled below */ }
      if (!response.ok || !data?.ok) throw new Error(data?.error?.message || `读取状态失败（HTTP ${response.status}）`);
      app.state = data.state;
      app.csrfToken = data.csrfToken;
      hydrate();
      boot.hidden = true;
      app.booted = true;
      handleRoute();
      if (Array.isArray(data.state.warnings) && data.state.warnings.length) {
        toast(`有 ${data.state.warnings.length} 个只读登记项暂时无法读取，详见控制台输出。`, { bad: true });
        console.warn('[ArmyWan portal] state warnings:', data.state.warnings);
      }
    } catch (error) {
      if (app.state) {
        toast(`刷新状态失败：${error.message}`, { bad: true });
      } else {
        boot.classList.add('boot-error');
        message.textContent = `读取失败：${error.message}。请确认本地控制台仍在运行，然后重试。`;
        retry.hidden = false;
      }
    }
  }
  async function apiWrite(path, method, payload) {
    let response;
    try {
      response = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Armywan-CSRF': app.csrfToken || '',
        },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error('无法连接本地控制台，请确认启动它的终端仍在运行。');
    }
    let data = null;
    try { data = await response.json(); } catch { /* non-JSON response */ }
    if (!response.ok || !data?.ok) {
      throw new Error(data?.error?.message || `请求没有成功（HTTP ${response.status}）`);
    }
    return data;
  }
  function toast(message, { bad = false } = {}) {
    const root = $('toast-root');
    if (!root) return;
    const item = document.createElement('div');
    item.className = `toast${bad ? ' toast-bad' : ''}`;
    item.textContent = message;
    root.appendChild(item);
    while (root.children.length > 3) root.firstElementChild.remove();
    window.setTimeout(() => item.remove(), bad ? 5200 : 3800);
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* fall through to the older API */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.className = 'sr-only';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch { return false; }
  }

  /* ---------- Identity and shared home bits ---------- */
  function renderIdentity() {
    const s = app.state;
    const prefs = s.settings.preferences;
    const workspace = prefs.workspace_label || 'ArmyWan 军团';
    $('workspace-name').textContent = workspace;
    $('repo-version').textContent = `${s.repository.name}${s.repository.version ? ` · ${s.repository.version}` : ''}`;
    const cleanText = s.repository.clean === true ? '工作树干净' : s.repository.clean === false ? '工作树有改动' : 'Git 状态未检测';
    $('footer-meta').textContent = `只监听本机 · Node ${s.runtime.node} · ${cleanText}`;
    const top = $('top-status');
    const manual = s.release.operator_modes?.manual_publish?.status === 'AVAILABLE_FOR_OWNER_MANUAL_PUBLISH';
    top.className = `status-pill ${s.release.ready ? 'status-manual' : 'status-blocked'}`;
    top.innerHTML = `<span class="status-dot"></span>${s.release.ready ? '生产已放行' : manual ? '手工发布可用 · 自动未放行' : '自动发布未放行'}`;
    const hour = new Date().getHours();
    const hello = hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
    $('hero-hello').textContent = `${hello}，${prefs.address_as}。`;
  }
  function chipSpan(text, extra = '') {
    const span = document.createElement('span');
    span.className = `chip${extra ? ` ${extra}` : ''}`;
    span.textContent = text;
    return span;
  }
  function renderPrefChips() {
    const s = app.state;
    const prefs = s.settings.preferences;
    const options = s.settings.options;
    const chips = [
      chipSpan(`称呼 · ${prefs.address_as}`),
      chipSpan(`目标 · ${labelOf(options.goals, prefs.default_goal)}`, 'chip-accent'),
      chipSpan(`语气 · ${labelOf(options.tones, prefs.default_tone)}`),
      prefs.preferred_platforms.length
        ? chipSpan(`平台 · ${prefs.preferred_platforms.map((id) => labelOf(options.platforms, id)).join(' / ')}`)
        : chipSpan('平台 · 听建议', 'chip-muted'),
      prefs.preferred_formats.length
        ? chipSpan(`形式 · ${prefs.preferred_formats.map((id) => labelOf(options.formats, id)).join(' / ')}`)
        : chipSpan('形式 · 听建议', 'chip-muted'),
    ];
    $('active-pref-chips').replaceChildren(...chips);
  }
  function renderPulse() {
    const s = app.state;
    const release = s.release;
    const counts = release.counts || {};
    $('pulse-verdict').textContent = release.verdict || 'BLOCKED';
    $('pulse-manual').textContent = release.operator_modes?.manual_publish?.status === 'AVAILABLE_FOR_OWNER_MANUAL_PUBLISH' ? '可用' : '不可用';
    $('pulse-knowledge').textContent = String(counts.knowledge_sources ?? 0);
    $('pulse-platforms').textContent = String(counts.platforms_staging_verified ?? 0);
    $('pulse-platforms-total').textContent = String(counts.platforms ?? 6);
  }
  function renderRecentOrders() {
    const list = app.state.work_orders || [];
    const root = $('recent-orders');
    if (!list.length) {
      root.innerHTML = '<div class="recent-empty">还没有工作单。写完上面这一轮想做的事，它会出现在这里；只保存在本机。</div>';
      return;
    }
    root.innerHTML = list.map((order) => `
      <article class="recent-card">
        <div class="recent-card-top"><code class="recent-id">${esc(order.id)}</code><time class="recent-time">${esc(fmtDateTime(order.created_at))}</time></div>
        <p class="recent-preview">${esc(order.preview || '（这单没有留下文字预览）')}</p>
        <div class="recent-meta"><span class="badge badge-good">手工发布</span><span class="recent-path">${esc(order.path_label || '')}</span></div>
      </article>
    `).join('');
  }
  function renderOrderResult(order) {
    const result = $('order-result');
    result.hidden = false;
    result.innerHTML = `
      <div class="order-result-head">
        <div><p class="mini-kicker">WORK ORDER RECORDED</p><h3>工作单已记下 <span class="badge badge-good">仅本机</span></h3></div>
        <span class="meta-note">${esc(fmtDateTime(order.created_at))}</span>
      </div>
      <p class="order-message">${esc(order.message || '需求已记录。没有登录、上传或发布动作。')}</p>
      <p class="order-meta-row"><span>单号 <code>${esc(order.work_order_id)}</code></span><span>本机路径 <code>${esc(order.directory_label)}</code></span></p>
      <p class="order-quote">把这句话发给管家，继续这一单：<br><strong>“${esc(stewardCue(order))}”</strong></p>
      <div class="order-actions">
        <button class="btn primary small" type="button" data-copy-order>复制给管家的下一句话</button>
        <button class="btn ghost small" type="button" data-new-order>再开一单</button>
      </div>
      <div class="order-paths">
        ${Object.values(order.files || {}).map((name) => `<code>${esc(order.directory_label)}/${esc(name)}</code>`).join('')}
      </div>
    `;
  }
  function stewardCue(order) {
    return `管家，按工作单 ${order.work_order_id} 开始干活。先给我首版可评审的内容；账号资料先不需要，我会自己手工发布。`;
  }
  function updateBriefCount() {
    const input = $('brief-input');
    $('brief-count').textContent = String(input.value.length);
  }
  function setOrderError(message) {
    const error = $('order-error');
    if (message) { error.textContent = message; error.hidden = false; }
    else { error.textContent = ''; error.hidden = true; }
  }
  async function createOrder() {
    if (!app.state) return;
    const input = $('brief-input');
    const brief = input.value.trim();
    setOrderError('');
    if (!brief) {
      setOrderError('先写下这一轮想完成什么，再生成工作单。');
      input.focus();
      return;
    }
    const button = $('create-order-btn');
    const original = button.innerHTML;
    button.disabled = true;
    button.textContent = '正在记下这一单…';
    try {
      const data = await apiWrite('/api/work-orders', 'POST', { brief: input.value });
      const order = data.order;
      app.lastOrder = order;
      renderOrderResult(order);
      app.state.work_orders = app.state.work_orders || [];
      app.state.work_orders.unshift({
        id: order.work_order_id, created_at: order.created_at, status: order.status,
        mode: order.mode, preview: brief.replace(/\s+/g, ' ').slice(0, 180),
        path_label: order.directory_label, owner_manual_publish_required: true,
      });
      app.state.work_orders = app.state.work_orders.slice(0, 8);
      renderRecentOrders();
      input.value = '';
      updateBriefCount();
      toast('工作单已生成，只保存在本机。');
      $('order-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (error) {
      setOrderError(error.message);
      toast(`没有生成工作单：${error.message}`, { bad: true });
    } finally {
      button.disabled = false;
      button.innerHTML = original;
    }
  }

  /* ---------- Config: preferences ---------- */
  function setStatus(element, message, kind) {
    if (!element) return;
    element.textContent = message || '';
    element.className = 'form-status';
    if (kind) element.classList.add(`is-${kind}`);
  }
  function fillSelect(select, options, selected) {
    select.replaceChildren();
    for (const option of options || []) {
      const node = document.createElement('option');
      node.value = option.id;
      node.textContent = option.label;
      select.appendChild(node);
    }
    if (selected && Array.from(select.options).some((option) => option.value === selected)) select.value = selected;
  }
  function renderCheckTiles(container, options, selected, name) {
    const set = new Set(selected || []);
    container.replaceChildren();
    for (const option of options || []) {
      const label = document.createElement('label');
      label.className = 'check-tile';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.name = name;
      input.value = option.id;
      input.checked = set.has(option.id);
      const text = document.createElement('span');
      text.textContent = option.label;
      label.append(input, text);
      container.appendChild(label);
    }
  }
  function updateGoalHelp() {
    const select = $('pref-goal');
    const options = app.state?.settings?.options?.goals || [];
    const current = options.find((item) => item.id === select.value);
    if (current) $('pref-goal-help').textContent = current.hint || '选择后，新的工作单会把它带给管家。';
  }
  function setPreferencesForm(preferences) {
    app.populating = true;
    const options = app.state.settings.options;
    $('pref-address').value = preferences.address_as;
    $('pref-workspace').value = preferences.workspace_label;
    fillSelect($('pref-goal'), options.goals, preferences.default_goal);
    fillSelect($('pref-tone'), options.tones, preferences.default_tone);
    renderCheckTiles($('pref-platforms'), options.platforms, preferences.preferred_platforms, 'platform');
    renderCheckTiles($('pref-formats'), options.formats, preferences.preferred_formats, 'format');
    $('pref-cta').value = preferences.cta_preference || '';
    updateGoalHelp();
    app.populating = false;
    app.prefsDirty = false;
  }
  function renderPrefMeta() {
    const prefs = app.state.settings.preferences;
    $('pref-saved-time').textContent = prefs.updated_at
      ? `上次保存 ${fmtDateTime(prefs.updated_at)}`
      : '尚未保存过 · 使用默认值';
  }
  function populatePreferencesForm() {
    setPreferencesForm(app.state.settings.preferences);
    renderPrefMeta();
    setStatus($('preferences-status'), '', null);
  }
  function readPreferencesForm() {
    const checked = (containerId) => Array.from(document.querySelectorAll(`#${containerId} input:checked`)).map((input) => input.value);
    return {
      address_as: $('pref-address').value,
      workspace_label: $('pref-workspace').value,
      default_goal: $('pref-goal').value,
      preferred_platforms: checked('pref-platforms'),
      preferred_formats: checked('pref-formats'),
      default_tone: $('pref-tone').value,
      cta_preference: $('pref-cta').value,
    };
  }
  function editableDefaults(defaults) {
    return {
      address_as: defaults.address_as,
      workspace_label: defaults.workspace_label,
      default_goal: defaults.default_goal,
      preferred_platforms: [...defaults.preferred_platforms],
      preferred_formats: [...defaults.preferred_formats],
      default_tone: defaults.default_tone,
      cta_preference: defaults.cta_preference,
    };
  }
  async function submitPreferences(payload, { button, busyLabel, successMessage }) {
    const original = button ? button.innerHTML : null;
    if (button) { button.disabled = true; button.textContent = busyLabel; }
    setStatus($('preferences-status'), '', null);
    try {
      const data = await apiWrite('/api/preferences', 'PUT', payload);
      const saved = data.preferences;
      app.state.settings.preferences = saved;
      setPreferencesForm(saved);
      renderPrefMeta();
      renderIdentity();
      renderPrefChips();
      setStatus($('preferences-status'), successMessage || `已保存 · ${fmtTime(saved.updated_at)}`, 'ok');
      toast('偏好已保存到本机 config/portal-settings.yaml。');
      return true;
    } catch (error) {
      setStatus($('preferences-status'), `没有保存：${error.message}`, 'error');
      toast(`偏好未保存：${error.message}`, { bad: true });
      return false;
    } finally {
      if (button) { button.disabled = false; button.innerHTML = original; }
    }
  }
  async function onPreferencesSubmit(event) {
    event.preventDefault();
    if (!app.state) return;
    await submitPreferences(readPreferencesForm(), {
      button: $('save-preferences-btn'), busyLabel: '正在保存…',
      successMessage: `已保存 · ${fmtTime(new Date().toISOString())}`,
    });
  }
  async function onPreferencesReset() {
    if (!app.state) return;
    const defaults = editableDefaults(app.state.settings.defaults);
    await submitPreferences(defaults, {
      button: $('reset-preferences-btn'), busyLabel: '正在恢复…', successMessage: '已恢复默认值',
    });
  }

  /* ---------- Config: worker pools ---------- */
  function renderPoolRows(items) {
    const limits = app.state.settings.worker_pools.limits;
    const rows = (items || []).map((pool) => {
      const meta = POOL_META[pool.name] || { name: pool.name, desc: '受控 Worker 池' };
      const name = esc(pool.name);
      return `
        <tr class="pool-row" data-pool="${esc(pool.name)}">
          <td><div class="pool-name"><code>${name}</code><span class="pool-role">${esc(meta.name === pool.name ? 'worker pool' : meta.name)}</span></div></td>
          <td class="pool-desc">${esc(meta.desc || '受控 Worker 池')}</td>
          <td><input class="pool-input" data-field="concurrency" type="number" inputmode="numeric" step="1" min="${esc(limits.concurrency.min)}" max="${esc(limits.concurrency.max)}" value="${esc(pool.concurrency)}" aria-label="${name} 并发上限"></td>
          <td><input class="pool-input" data-field="timeout_ms" type="number" inputmode="numeric" step="1000" min="${esc(limits.timeout_ms.min)}" max="${esc(limits.timeout_ms.max)}" value="${esc(pool.timeout_ms)}" aria-label="${name} 超时毫秒数"></td>
        </tr>
      `;
    }).join('');
    $('pools-body').innerHTML = rows;
    const w = app.state.settings.worker_pools;
    $('pools-limit-badge').textContent = `并发 ${limits.concurrency.min}–${limits.concurrency.max} · 超时 ${limits.timeout_ms.min}–${limits.timeout_ms.max} ms`;
    $('pools-saved-time').textContent = `文件更新于 ${fmtDateTime(w.saved_at)}`;
  }
  function populatePoolsForm() {
    renderPoolRows(app.state.settings.worker_pools.items);
    setStatus($('pools-status'), '', null);
    app.poolsDirty = false;
  }
  function readPoolsForm() {
    return Array.from(document.querySelectorAll('#pools-body .pool-row')).map((row) => ({
      name: row.dataset.pool,
      concurrency: Number(row.querySelector('[data-field="concurrency"]').value),
      timeout_ms: Number(row.querySelector('[data-field="timeout_ms"]').value),
    }));
  }
  async function onPoolsSubmit(event) {
    event.preventDefault();
    if (!app.state) return;
    const button = $('save-pools-btn');
    const original = button.innerHTML;
    button.disabled = true;
    button.textContent = '正在保存…';
    setStatus($('pools-status'), '', null);
    try {
      const data = await apiWrite('/api/worker-pools', 'PUT', { pools: readPoolsForm() });
      app.state.settings.worker_pools.items = data.pools;
      app.state.settings.worker_pools.saved_at = data.saved_at;
      renderPoolRows(data.pools);
      app.poolsDirty = false;
      setStatus($('pools-status'), `已保存 · ${fmtTime(data.saved_at)}`, 'ok');
      toast('Worker 池参数已写回 policies/worker-pools.yaml。');
    } catch (error) {
      setStatus($('pools-status'), `没有保存：${error.message}`, 'error');
      toast(`运行参数未保存：${error.message}`, { bad: true });
    } finally {
      button.disabled = false;
      button.innerHTML = original;
    }
  }

  /* ---------- Corps ---------- */
  function statCard(kicker, value, label, sub, extraClass = '') {
    return `<article class="stat-card${extraClass ? ` ${extraClass}` : ''}">
      <p class="stat-kicker">${esc(kicker)}</p>
      <p class="stat-value">${value}</p>
      <p class="stat-label">${esc(label)}</p>
      <p class="stat-sub">${esc(sub)}</p>
    </article>`;
  }
  function renderCorps() {
    const s = app.state;
    const { composition, models, skills, mcp, dependencies, dsh } = s;
    const c = composition.summary;
    $('corps-stats').innerHTML = [
      statCard('ROLES', esc(c.roles), '个角色', '从调研、起草到审计与发布边界'),
      statCard('CAPABILITIES', esc(c.available_capabilities), '项已复核', `登记 ${c.capabilities} 项，其中 ${c.blocked_capabilities} 项仍被阻断`, 'stat-card-good'),
      statCard('WORKER POOLS', esc(c.worker_pools), '个独立池', '并发与超时可在“快速配置”调整'),
      statCard('WORKFLOWS', esc(c.workflows), '条工作流', '增长 / 演练 / 升级 / 恢复'),
    ].join('');

    $('roles-grid').innerHTML = composition.roles.map((role, index) => {
      const meta = ROLE_META[role.id] || { name: role.id, tagline: '受控角色' };
      const caps = (role.allowed_capabilities || []).map((id) => `<span class="chip">${esc(capName(id))}</span>`).join('');
      return `<article class="role-card">
        <div class="role-top"><span class="role-index">${String(index + 1).padStart(2, '0')}</span><span class="role-code">${esc(role.id)}</span></div>
        <h3 class="role-name">${esc(meta.name)}</h3>
        <p class="role-tagline">${esc(meta.tagline)}</p>
        <p class="role-desc">${esc(role.description || '在授权范围内承担对应职责。')}</p>
        <div class="role-tags">${caps || '<span class="chip chip-muted">无直接能力</span>'}</div>
        <details class="role-details"><summary>授权范围</summary>
          <dl>
            <dt>节点</dt><dd>${esc((role.allowed_node_types || []).join(' · ') || '—')}</dd>
            <dt>Worker</dt><dd>${esc((role.allowed_pools || []).join(' · ') || '—')}</dd>
            <dt>能力</dt><dd>${esc((role.allowed_capabilities || []).map(capName).join(' · ') || '—')}</dd>
            <dt>并发</dt><dd>每案最多 ${esc(role.max_parallel_per_case ?? '—')}</dd>
          </dl>
        </details>
      </article>`;
    }).join('');

    $('capabilities-list').innerHTML = composition.capabilities.map((cap) => {
      const reviewed = cap.status === 'reviewed';
      const status = reviewed ? { cls: 'badge-good', label: '已复核' } : cap.status === 'blocked' ? { cls: 'badge-blocked', label: '阻断' } : { cls: 'badge-warn', label: cap.status || '未知' };
      return `<div class="cap-row${reviewed ? '' : ' cap-row-blocked'}">
        <div class="cap-main">
          <div class="cap-title-line"><span class="cap-name">${esc(capName(cap.id))}</span><code class="cap-id">${esc(cap.id)}</code></div>
          <p class="cap-desc">${esc(cap.description || '未登记说明。')}</p>
        </div>
        <div class="cap-badges">
          <span class="badge ${status.cls}">${esc(status.label)}</span>
          <span class="badge badge-neutral">${esc(cap.kind || 'capability')}</span>
          <span class="chip chip-muted">${esc(roleName(cap.owner_role))}</span>
        </div>
        <div class="cap-perm">${esc((cap.permissions || []).join(' · ') || '—')}</div>
      </div>`;
    }).join('');

    renderModels();
    renderMcpAndSkills();
    renderDependencies();
    renderDshGuide();

    $('models-meta').textContent = `${models.items.length} 个登记模型 · 仅 staging 证据`;
    $('deps-meta').textContent = `Node ${dependencies.runtime_node} · ${dependencies.platform}/${dependencies.arch}`;
  }

  function categoryLabel(category) {
    return ({ text_reasoning: '文本推理', video: '视频生成', image: '图片生成', speech_audio: '语音与音频', embedding_retrieval: '检索与向量' })[category] || category || '模型';
  }
  function modelStatus(status) {
    if (/STAGING_REAL_MODEL/.test(status || '')) return { label: '隔离已验证 · 未放行', cls: 'badge-warn' };
    if (/STAGING_RUNTIME_VERIFIED_VIDEO/.test(status || '')) return { label: '隔离视频已验证 · 未放行', cls: 'badge-warn' };
    return { label: truncate(status || '状态未登记', 22), cls: 'badge-neutral' };
  }
  function exactLabel(value) {
    return ({
      RUNTIME_TEST_PASSED_STAGING_ONLY: '仅 staging 运行测试通过',
      RUNTIME_TEST_PASSED_STAGING: '仅 staging 运行测试通过',
    })[value] || value || '';
  }
  function modeLabel(value) {
    return ({ text_to_video: '文本生成视频', image_plus_text_to_video: '图 + 文生成视频' })[value] || value;
  }
  function modelFacts(model) {
    const facts = [];
    facts.push(`在 DSH 设置中登记：${model.configured ? '是' : '否'}；运行已验证：${model.runtime_verified ? '是' : '否'}`);
    const scope = model.verified_scope || {};
    if (scope.environment) facts.push(`验证范围：${scope.environment}${scope.candidate_dsh ? ` · 候选 DSH ${scope.candidate_dsh}` : ''}`);
    if (scope.real_model_requests) facts.push(`真实模型请求 ${scope.real_model_requests} 次 · 工具 ${(scope.observed_tools || []).join(' / ') || '未记录'}`);
    if (scope.modes) facts.push(`${scope.modes.map(modeLabel).join(' + ')} · ${scope.tested_resolution || '—'} · ${scope.tested_duration_seconds ?? '—'} 秒 · ${scope.provider_tasks ?? '—'} 次`);
    if (scope.exact_verification) facts.push(`证据：${exactLabel(scope.exact_verification)}`);
    if (scope.wider_use_verified === false) facts.push('更广泛使用尚未验证');
    return facts.map((fact) => `<li>${esc(fact)}</li>`).join('');
  }
  function renderModels() {
    const models = app.state.models;
    $('models-grid').innerHTML = models.items.map((model) => {
      const status = modelStatus(model.status);
      const roles = (model.assigned_roles || []).map((role) => `<span class="chip chip-accent">${esc(role)}</span>`).join('');
      const note = MODEL_NOTE[model.id] || model.role_scope_note || model.intended_use || '';
      return `<article class="model-card">
        <div class="model-top">
          <div><p class="mini-kicker">${esc(categoryLabel(model.category))}</p><h3>${esc(model.official_name)}</h3></div>
          <span class="badge ${status.cls}">${esc(status.label)}</span>
        </div>
        <p class="model-route"><code>${esc(model.provider || 'Provider 未登记')}</code><span aria-hidden="true">→</span><code>${esc(model.model_ref || model.id)}</code></p>
        <div class="model-tags">${roles || '<span class="chip chip-muted">未分配规划角色</span>'}<span class="chip chip-muted">${esc(model.id)}</span></div>
        <ul class="model-facts">${modelFacts(model)}</ul>
        ${note ? `<p class="model-note">${esc(note)}</p>` : ''}
      </article>`;
    }).join('');
    const adapters = models.adapters || [];
    $('adapters-list').innerHTML = adapters.map((adapter) => {
      const kind = ({ text: '文本', audio: '音频', video: '视频', image: '图片' })[adapter.kind] || adapter.kind || '其他';
      const cost = adapter.cost_policy === 'paid' ? '付费 · 门控' : adapter.cost_policy === 'free' ? '免费 / 本地' : (adapter.cost_policy || '费用未登记');
      const status = adapter.status === 'available' ? '可用' : adapter.status === 'gated' ? '阻断' : (adapter.status || '未知');
      return `<span class="adapter-chip"><code>${esc(adapter.id)}</code><small>${esc(kind)} · ${esc(adapter.provider || '—')} · ${esc(cost)} · ${esc(status)}${adapter.production ? ' · 生产' : ' · 非生产'}</small></span>`;
    }).join('');
    $('models-authority-note').textContent = `模型登记只是非密钥的契约与证据状态；实际模型选择、Provider 路由与凭据请到“模型与工具”页或 DSH 设置页管理。${models.authority?.repository_role || '仓库从不保存密钥值。'}`;
  }

  function statusBadge(status, map, fallbackClass = 'badge-neutral') {
    const known = map[status];
    if (known) return `<span class="badge ${known.cls}">${esc(known.label)}</span>`;
    return `<span class="badge ${fallbackClass}">${esc(truncate(status || '未知', 20))}</span>`;
  }
  function renderMcpAndSkills() {
    const { mcp, skills } = app.state;
    const connectors = mcp.connectors || [];
    if (mcp.collection_status === 'NOT_COLLECTED' && connectors.length === 0) {
      $('mcp-status').innerHTML = `<div class="notice notice-warn">
        <div class="notice-mark" aria-hidden="true">?</div>
        <div><strong>这里是 staging 登记：未采集，不等于本机没有 MCP</strong>
        <p>此分区只展示仓库里的 staging 证据。当前 desktop profile 的 MCP 清单与启停操作，请到本控制台 <a class="inline-link" href="#dsh">模型与工具</a> 或 DSH 设置页查看。</p>
        <small>登记来源：${esc(mcp.source_of_truth || 'DSH Settings MCP servers page')} · 内部 staging 验证环没有调用任何 MCP 连接器 · 本分区不读取或修改本机 MCP 配置</small></div>
      </div>`;
    } else if (connectors.length) {
      $('mcp-status').innerHTML = `<div class="notice notice-good"><div class="notice-mark" aria-hidden="true">✓</div><div><strong>staging 已登记 ${connectors.length} 个 MCP 连接器</strong><p>${esc(connectors.map((item) => item.reference || item.name || item.id || '未命名').join('、'))}</p><small>采集状态：${esc(mcp.collection_status || '未知')} · 本机实际配置与连接状态请到“模型与工具”或 DSH 设置页查看</small></div></div>`;
    } else {
      $('mcp-status').innerHTML = `<div class="notice notice-warn"><div class="notice-mark" aria-hidden="true">?</div><div><strong>staging MCP 清单状态：${esc(mcp.collection_status || '未知')}</strong><p>这里没有可展示的 staging MCP 登记。本机实际配置请以“模型与工具”页或 DSH 设置页为准。</p></div></div>`;
    }

    const integrationTypes = { local_runtime: '本地运行时', git_remote: 'Git 远端', host_runtime: 'DSH 宿主', mcp: 'MCP', paid_api: '付费 API' };
    const integrationStatuses = {
      available_in_staging: { label: '隔离可用', cls: 'badge-good' },
      not_published: { label: '未发布', cls: 'badge-neutral' },
      isolated_builtin_read_write_probe_verified_no_model_e2e: { label: '仅隔离探针', cls: 'badge-warn' },
      not_called: { label: '未调用', cls: 'badge-neutral' },
      not_configured_not_called: { label: '未配置 · 未调用', cls: 'badge-neutral' },
    };
    $('integrations-list').innerHTML = (mcp.integrations || []).map((item) => `
      <div class="integration-row">
        <div><code>${esc(item.id)}</code><p>${esc(integrationTypes[item.type] || item.type || '集成')}</p></div>
        ${statusBadge(item.status, integrationStatuses)}
      </div>`).join('');

    const bundleMap = {
      INSTALLED_CONFIG_ACCEPTED_RUNTIME_NOT_TESTED: { label: '配置接受 · 未测运行', cls: 'badge-warn' },
      NO_COMPATIBLE_REGISTRY_RELEASE_FOUND: { label: '无兼容发布', cls: 'badge-blocked' },
      UNRESOLVED_DISTRIBUTION_SOURCE: { label: '来源未解析', cls: 'badge-blocked' },
    };
    $('bundles-list').innerHTML = (mcp.bundles || []).slice(0, 7).map((bundle) => `
      <div class="bundle-row">
        <div><code>${esc(bundle.id)}</code><small>${bundle.installed_version ? `安装版本 ${esc(bundle.installed_version)}` : '未解析安装版本'}</small></div>
        ${statusBadge(bundle.resolution_status, bundleMap, 'badge-warn')}
      </div>`).join('');

    const active = skills.active || [];
    const catalog = skills.catalog || [];
    const activeHtml = active.map((skill) => `
      <div class="skill-card">
        <h4>${esc(skill.name)}</h4>
        <code>${esc(skill.id)}</code>
        <p>隔离 staging 中经过一次真实模型加载演练；${skill.production_release_granted ? '已获生产发布（请核实）' : '未获生产发布'}。</p>
        <div class="chip-row">
          <span class="badge badge-warn">隔离已验证 · 未放行</span>
          ${(skill.allowed_tools || []).map((tool) => `<span class="chip chip-muted">${esc(tool)}</span>`).join('')}
        </div>
      </div>`).join('');
    const catalogHtml = `
      <div class="skill-card">
        <h4>技能目录</h4>
        <code>skills/skills-registry.yaml</code>
        <p>${catalog.length} 条登记：${catalog.filter((item) => item.status === 'implemented_in_staging').length} 条在 staging 已实现，${catalog.filter((item) => item.status === 'proposed_only').length} 条仅提案。提案不当作可用能力。</p>
        <div class="skill-catalog-lines">
          ${catalog.map((item) => `<span class="skill-catalog-line"><span>${esc(capName(item.id) === item.id ? item.id : item.id)}</span><span>${esc(item.status === 'implemented_in_staging' ? 'staging 已实现' : item.status === 'proposed_only' ? '仅提案' : item.status || '—')}</span></span>`).join('')}
        </div>
      </div>`;
    $('skills-grid').innerHTML = activeHtml + catalogHtml;
  }
  function renderDependencies() {
    const { dependencies, dsh } = app.state;
    const deps = (dependencies.items || []).map((dep) => `<span class="adapter-chip"><code>${esc(dep.name)}</code><small>${esc(dep.installed || dep.spec || '未安装')}</small></span>`).join('');
    $('dependencies-grid').innerHTML = `
      <article class="dep-card"><p class="stat-kicker">NODE.JS</p><div class="dep-value">${esc(dependencies.engine || '—')}</div><strong>运行时要求</strong><p>当前进程：<code>${esc(dependencies.runtime_node)}</code><br>只在 Windows 上使用 Node 内置 <code>node:sqlite</code>；实验警告不影响退出码。</p></article>
      <article class="dep-card"><p class="stat-kicker">PORTAL ENVIRONMENT</p><div class="dep-value">${esc(`${dependencies.platform}/${dependencies.arch}`)}</div><strong>本地入口环境</strong><p>只监听本机 loopback；页面没有外部脚本、字体或图片 CDN，断网也能打开。</p></article>
      <article class="dep-card"><p class="stat-kicker">NPM PACKAGES</p><div class="adapter-list">${deps || '<span class="chip chip-muted">没有第三方包</span>'}</div><strong>已安装依赖</strong><p>依赖来自 <code>package.json</code> 并锁定在 <code>package-lock.json</code>；未在此浏览器执行安装。</p></article>
      <article class="dep-card"><p class="stat-kicker">DSH BASE</p><div class="dep-value">${esc(dsh.observed_runtime || '—')}</div><strong>DSH 兼容性登记</strong><p>本机检测：<code>${esc(dsh.detected_version || '未检测到')}</code><br>仅 staging 证据；不代表 desktop profile 已升级。</p></article>
    `;
  }

  /* ---------- DSH guide ---------- */
  function adapterPresentation(adapter) {
    const version = adapter.version || '';
    if (version === '0.4.0') return { label: '目标版本未找到', cls: 'badge-blocked' };
    if (/0\.4\.0-rc/.test(version)) return { label: '隔离候选 · 未迁移', cls: 'badge-warn' };
    if (version === '0.3.0-rc.5') return { label: '当前隔离基线', cls: 'badge-neutral' };
    return { label: truncate(adapter.status || '状态未知', 20), cls: 'badge-neutral' };
  }
  function adapterSummary(adapter) {
    if (adapter.version === '0.4.0') return '稳定版 0.4.0 在 npm 返回 E404；本仓没有把它登记为可用目标。';
    if (/0\.4\.0-rc/.test(adapter.version || '')) {
      let text = '仅在隔离 DSH_HOME 中做了原始探针、真实文本模型工具循环与部分 profile 配置加载。';
      if (adapter.profile_load_status) text += ` profile 加载：仅部分可加载，跳过 ${adapter.skipped_bundles ?? '—'} 个 bundle，migration_ready=${adapter.migration_ready ? 'true' : 'false'}。`;
      return text;
    }
    if (adapter.version === '0.3.0-rc.5') return '仅隔离的 guard / 工具执行 / 内置 read-write 探针通过；不是模型级或生产验收。';
    return truncate(adapter.status || '未提供摘要', 150);
  }
  function renderDshGuide() {
    const dsh = app.state.dsh;
    const rollout = dsh.rollout || {};
    const badge = $('dsh-rollout-badge');
    badge.textContent = rollout.dispatch_allowed ? '派发已允许' : '派发未放行';
    badge.className = `badge ${rollout.dispatch_allowed ? 'badge-good' : 'badge-warn'}`;

    $('dsh-version-card').innerHTML = `
      <div class="version-grid">
        <div class="version-item"><span>本机检测</span><strong>${esc(dsh.detected_version || '未检测到')}</strong><small>${esc(dsh.detection_source || '只读探测')}</small></div>
        <div class="version-item"><span>仓库登记</span><strong>${esc(dsh.observed_runtime || '—')}</strong><small>观测于 ${esc(fmtDateTime(dsh.observed_at))}</small></div>
        <div class="version-item"><span>用户声明 / 目标</span><strong>${esc(dsh.declared_by_user || '—')}</strong><small>目标不等于已安装或已放行</small></div>
      </div>
      <p class="version-foot">当前派发闸门：<code>rollout.dispatch_allowed = ${rollout.dispatch_allowed ? 'true' : 'false'}</code> · 本页只读展示，不会执行升级、迁移或切换 profile。</p>
    `;

    $('dsh-adapters').innerHTML = (dsh.adapters || []).map((adapter) => {
      const presentation = adapterPresentation(adapter);
      return `<div class="adapter-version-row">
        <div><strong>DSH ${esc(adapter.version)}</strong><p>${esc(adapterSummary(adapter))}</p><small>${esc(truncate(adapter.status || '未登记状态', 150))}</small></div>
        <span class="badge ${presentation.cls}">${esc(presentation.label)}</span>
      </div>`;
    }).join('');

    const blockerLabels = {
      CONTENT_BLOCKED_KNOWLEDGE_MISSING: '缺少已确认的产品与业务知识源',
      PLATFORMS_NOT_VALIDATED_IN_STAGING_6: '6 个平台尚未在隔离 staging 中验证',
      PLATFORM_ACCOUNTS_NOT_VALIDATED_6: '6 个平台账号尚未验证',
      PLATFORM_ACCOUNTS_NOT_COLLECTED: '平台账号资料未采集',
    };
    const blockers = app.state.release.blockers || [];
    $('guide-blockers').innerHTML = blockers.length
      ? blockers.map((code) => `<li>${esc(blockerLabels[code] || code)}</li>`).join('')
      : '<li>登记表当前没有阻断项，但仍需签署与发布旗标证据。</li>';
  }

  /* ---------- Assets + guide static side data ---------- */
  function renderAssets() {
    const s = app.state;
    const release = s.release;
    const flags = release.flags || {};
    const closedFlags = Object.entries(flags).filter(([, value]) => value === false).map(([key]) => key);
    $('assets-verdict').innerHTML = `<div class="notice notice-blocked">
      <div class="notice-mark" aria-hidden="true">!</div>
      <div><strong>放行结论：${esc(release.verdict)}${release.ready ? '' : ' · 仍未 ready'}</strong>
      <p>configuration_valid=${esc(release.configuration_valid)} · ${release.blockers.length} 项阻断。${closedFlags.length ? `仍为 false 的旗标：${esc(closedFlags.slice(0, 5).join('、'))}${closedFlags.length > 5 ? ' 等' : ''}。` : ''}</p>
      <small>绿色测试只证明工程与受控契约可复验，不是生产放行。本仓是 staging 审计快照。</small></div>
    </div>`;

    const d = s.deliverables;
    const inv = d.inventory || [];
    const has = (name) => inv.some((item) => item.name === name);
    const packages = (d.summary?.source_zips || 0) + (d.summary?.evidence_zips || 0) + (d.summary?.audit_zips || 0);
    $('deliverables-summary').innerHTML = [
      statCard('AUDIT REPORTS', esc(d.summary?.reports ?? 0), '份审计报告', 'FINAL-AUD-*.md 增量审计'),
      statCard('ARCHIVE PACKAGES', esc(packages), '个本地归档', `源码 zip ${d.summary?.source_zips ?? 0} · 证据 zip ${d.summary?.evidence_zips ?? 0} · 整包 zip ${d.summary?.audit_zips ?? 0}`),
      statCard('RELEASE MANIFEST', has('RELEASE-MANIFEST.json') ? '1' : '—', '份发布清单', '机器可读的交付登记'),
      statCard('SHA-256', has('SHA256SUMS.txt') ? '1' : '—', '份校验和', '用于核对归档是否被动过'),
    ].join('');

    const latest = d.latest;
    $('latest-deliverable').innerHTML = latest ? `
      <div><p class="mini-kicker">LATEST AUDIT REPORT</p><h3>${esc(latest.title)}</h3>
      <p class="latest-file"><code>${esc(latest.name)}</code> · ${esc(fmtBytes(latest.bytes))} · ${esc(fmtDateTime(latest.modified_at))}</p>
      <p>这是目录中按文件名排序最新的审计增量报告。完整内容、证据和边界说明请打开原文阅读，不要只摘取一句“已验证”。</p></div>
      <div class="latest-actions"><a class="btn primary small" href="${DIRECTORY_HREF(`deliverables/${latest.name}`)}" target="_blank" rel="noopener noreferrer">在 GitHub 查看报告 ↗</a><a class="btn ghost small" href="${GITHUB}/tree/main/deliverables" target="_blank" rel="noopener noreferrer">打开交付目录 ↗</a></div>
    ` : '<p class="mini-kicker">LATEST AUDIT REPORT</p><h3>还没有审计报告</h3><p>交付目录为空或尚未生成。请先运行内部演练或最终检查。</p>';

    $('deliverables-inventory').innerHTML = inv.length
      ? inv.map((item) => `<div class="inventory-row"><span class="inventory-name">${esc(item.name)}${item.kind === 'dir' ? '/' : ''}</span><span class="inventory-kind">${item.kind === 'dir' ? 'DIR' : esc(fmtBytes(item.bytes))}</span></div>`).join('')
      : '<div class="inventory-row"><span class="inventory-name">交付目录暂时为空</span><span class="inventory-kind">—</span></div>';

    $('directory-list').innerHTML = (s.directory.top || []).map((entry) => {
      const children = entry.children || [];
      const shown = children.slice(0, 10).map((child) => `<span>${esc(child)}</span>`).join('');
      const more = children.length > 10 ? `<span>+${children.length - 10}</span>` : '';
      return `<article class="dir-card">
        <div class="dir-head"><code class="dir-path">${esc(entry.name)}/</code><span class="dir-label">${esc(entry.label)}</span></div>
        <p>${esc(entry.description)}</p>
        ${(shown || more) ? `<div class="dir-children">${shown}${more}</div>` : ''}
      </article>`;
    }).join('');

    $('reading-list').innerHTML = (s.directory.reading_order || []).map((item, index) => `
      <a class="reading-item" href="${DIRECTORY_HREF(item.path)}" target="_blank" rel="noopener noreferrer">
        <span class="reading-index">${String(index + 1).padStart(2, '0')}</span>
        <span><strong>${esc(item.label)}</strong><code>${esc(item.path)}</code></span>
        <span aria-hidden="true">↗</span>
      </a>`).join('');
  }

  function hydrate() {
    renderIdentity();
    renderPrefChips();
    renderPulse();
    renderRecentOrders();
    populatePreferencesForm();
    populatePoolsForm();
    renderCorps();
    renderAssets();
    updateBriefCount();
  }

  /* ---------- Events ---------- */
  function bindEvents() {
    $('theme-toggle').addEventListener('click', toggleTheme);
    $('boot-retry').addEventListener('click', loadState);
    $('hero-start').addEventListener('click', () => {
      const workbench = $('workbench');
      workbench.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.setTimeout(() => $('brief-input').focus({ preventScroll: true }), 360);
    });
    $('brief-input').addEventListener('input', () => { updateBriefCount(); setOrderError(''); });
    $('example-row').addEventListener('click', (event) => {
      const chip = event.target.closest('[data-example]');
      if (!chip) return;
      const input = $('brief-input');
      input.value = chip.dataset.example;
      updateBriefCount();
      setOrderError('');
      input.focus();
    });
    $('create-order-btn').addEventListener('click', createOrder);
    $('order-result').addEventListener('click', async (event) => {
      if (event.target.closest('[data-copy-order]')) {
        if (!app.lastOrder) return;
        const ok = await copyText(stewardCue(app.lastOrder));
        toast(ok ? '已复制。把它发给管家就能继续这一单。' : '复制没有成功，请手动选择上面的句子。', { bad: !ok });
      } else if (event.target.closest('[data-new-order]')) {
        $('order-result').hidden = true;
        $('order-result').innerHTML = '';
        app.lastOrder = null;
        $('brief-input').focus();
        $('workbench').scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    $('preferences-form').addEventListener('submit', onPreferencesSubmit);
    $('reset-preferences-btn').addEventListener('click', onPreferencesReset);
    $('preferences-form').addEventListener('input', () => {
      if (app.populating) return;
      app.prefsDirty = true;
      setStatus($('preferences-status'), '有未保存的更改', null);
    });
    $('preferences-form').addEventListener('change', () => {
      if (app.populating) return;
      app.prefsDirty = true;
      updateGoalHelp();
      setStatus($('preferences-status'), '有未保存的更改', null);
    });

    $('pools-form').addEventListener('submit', onPoolsSubmit);
    $('pools-form').addEventListener('input', () => {
      if (app.populating) return;
      app.poolsDirty = true;
      setStatus($('pools-status'), '有未保存的更改', null);
    });

    document.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-copy-target]');
      if (!button) return;
      const target = $(button.dataset.copyTarget);
      if (!target) return;
      const ok = await copyText(target.textContent);
      toast(ok ? '已复制到剪贴板。' : '复制没有成功，请手动选择这段文字。', { bad: !ok });
    });
    window.addEventListener('hashchange', handleRoute);
  }

  function init() {
    setupTheme();
    bindEvents();
    loadState();
  }
  init();
}());
