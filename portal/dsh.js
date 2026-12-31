/* ArmyWan · DSH model/tool control room. Same-origin only; secrets are never stored in this script or localStorage. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
  const text = (value) => esc(value) || '—';
  const S = {
    data: null, csrfToken: '', loading: null, loaded: false, error: '',
    skillFilter: 'all', pluginFilter: 'third-party', skillQuery: '', pluginQuery: '',
    editingProviderId: null, editingMcpId: null,
  };
  const SKILL_STATUS = {
    installed: ['已在本机', 'badge-good'], 'not-installed': ['Git 归档 · 可安装', 'badge-neutral'],
    modified: ['本机版本不同', 'badge-warn'], bundled: ['插件附带 · 可用', 'badge-good'],
    builtin: ['DSH 内置/运行时 · 可用', 'badge-good'], external: ['本机外部 · 只读', 'badge-neutral'],
  };
  const PLUGIN_STATUS = {
    same: ['与归档一致', 'badge-good'], modified: ['与归档不同', 'badge-warn'],
    missing: ['未安装 · 可从归档装', 'badge-neutral'], incomplete: ['登记不完整', 'badge-blocked'],
  };
  const ORIGIN_LABEL = { archive: 'Git 归档', builtin: 'DSH 内置/运行时', bundled: '插件附带', agents: 'Agents 本机', codex: 'Codex 本机', global: 'DSH 全局' };

  function toast(message, { bad = false } = {}) {
    let root = document.querySelector('.dsh-toast-root');
    if (!root) {
      root = document.createElement('div');
      root.className = 'dsh-toast-root';
      root.setAttribute('aria-live', 'polite');
      document.body.appendChild(root);
    }
    const item = document.createElement('div');
    item.className = `dsh-toast${bad ? ' bad' : ''}`;
    item.textContent = message;
    root.appendChild(item);
    while (root.children.length > 3) root.firstElementChild.remove();
    window.setTimeout(() => item.remove(), bad ? 6500 : 4200);
  }

  function showError(id, message) {
    const node = $(id);
    if (!node) return;
    node.textContent = message || '';
    node.hidden = !message;
  }

  function setBusy(form, busy) {
    if (!form) return;
    form.querySelectorAll('button, input, select, textarea').forEach((node) => { node.disabled = busy; });
  }

  async function api(method, route, body) {
    let response;
    try {
      response = await fetch(route, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(['GET', 'HEAD'].includes(method) ? {} : { 'X-Armywan-CSRF': S.csrfToken || '' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error('无法连接本地控制台，请确认启动它的终端仍在运行。');
    }
    let data = null;
    try { data = await response.json(); } catch { /* reported below */ }
    if (!response.ok || !data?.ok) {
      const error = new Error(data?.error?.message || `请求失败（HTTP ${response.status}）`);
      error.code = data?.error?.code || '';
      throw error;
    }
    if (data.state) {
      S.data = data.state;
      renderAll();
    }
    return data;
  }

  async function ensureLoaded(force = false) {
    if (S.loading) return S.loading;
    if (S.loaded && !force) return;
    if (window.location.protocol === 'file:') {
      S.error = '请通过本机控制台地址打开这个页面（运行 start-armywan.cmd 或 npm start），不要直接双击 index.html。';
      renderShell();
      return;
    }
    S.error = '';
    S.loading = (async () => {
      try {
        const [portalResponse, dshResponse] = await Promise.all([
          fetch('/api/state', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } }),
          fetch('/api/dsh/state', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } }),
        ]);
        let portalData = null;
        let dshData = null;
        try { portalData = await portalResponse.json(); } catch { /* handled below */ }
        try { dshData = await dshResponse.json(); } catch { /* handled below */ }
        if (!portalResponse.ok || !portalData?.ok) throw new Error(portalData?.error?.message || `读取门户状态失败（HTTP ${portalResponse.status}）`);
        if (!dshResponse.ok || !dshData?.ok) throw new Error(dshData?.error?.message || `读取 DSH 配置失败（HTTP ${dshResponse.status}）`);
        S.csrfToken = portalData.csrfToken || '';
        S.data = dshData.state;
        S.loaded = true;
        renderAll();
      } catch (error) {
        S.error = error.message || '读取 DSH 配置失败。';
        S.loaded = false;
        renderShell();
      } finally {
        S.loading = null;
      }
    })();
    return S.loading;
  }

  function renderShell() {
    const root = $('dsh-app');
    if (!root) return;
    const errorBox = $('dsh-app-error');
    const loading = $('dsh-loading');
    if (S.error) {
      errorBox.innerHTML = `<div class="dsh-callout-mark">!</div><div><strong>DSH 配置暂时读取失败</strong><p>${esc(S.error)}</p><p><button class="btn ghost small" type="button" data-dsh-action="refresh">重试读取</button></p></div>`;
      errorBox.hidden = false;
      loading.hidden = true;
      return;
    }
    errorBox.hidden = true;
    if (!S.data) {
      loading.hidden = false;
      return;
    }
    loading.hidden = true;
    const warnings = Array.isArray(S.data.warnings) ? S.data.warnings : [];
    $('dsh-warning').innerHTML = warnings.length
      ? `<div class="dsh-callout-mark" aria-hidden="true">!</div><div><strong>读取时发现以下提示</strong><ul class="dsh-warning-list">${warnings.map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul></div>`
      : '';
    $('dsh-warning').hidden = !warnings.length;
    renderSummary();
    renderAccountsAndCredentials();
    renderProviders();
    renderDefaultModelForm();
    renderMedia();
    renderMcp();
    renderSkills();
    renderPlugins();
    renderProfile();
  }

  function renderAll() {
    renderShell();
    renderCorpsLive();
  }

  function renderSummary() {
    const s = S.data;
    const archiveSkills = s.skills.filter((skill) => skill.origin === 'archive');
    const liveInstalledSkills = s.skills.filter((skill) => skill.installed && skill.origin !== 'codex').length;
    const thirdParty = s.plugins.installed.filter((plugin) => !plugin.builtin);
    const localArchiveNames = new Set(s.plugins.archived.map((plugin) => plugin.packageName).filter(Boolean));
    const localPlugins = thirdParty.filter((plugin) => localArchiveNames.has(plugin.name)).length;
    const enabledMcp = s.mcp.filter((entry) => entry.enabled).length;
    const textModels = s.providers.reduce((sum, provider) => sum + provider.models.length, 0);
    const mediaModels = Array.isArray(s.media?.models) ? s.media.models : [];
    const imageModels = mediaModels.filter((model) => model.category === 'image').length;
    const videoModels = mediaModels.filter((model) => model.category === 'video').length;
    const presets = Array.isArray(s.presets) ? s.presets : [];
    const stats = [
      { n: s.providers.length, label: 'Provider 路由', sub: `${s.credentials.length} 个凭据引用` },
      { n: textModels + mediaModels.length, label: '模型目录', sub: `文本 ${textModels} · 图像 ${imageModels} · 视频 ${videoModels}` },
      { n: presets.length, label: '军团编制预设', sub: `${presets.filter((preset) => preset.enabled).length} 个已启用 · profile 预设` },
      { n: s.mcp.length, label: 'MCP 服务器', sub: `${enabledMcp} 个已启用 · 当前 profile` },
      { n: s.skills.length, label: 'Skill 总数', sub: `${liveInstalledSkills} 个当下可用 · ${archiveSkills.length} 个 Git 归档` },
      { n: s.plugins.installed.length, label: '已登记插件', sub: `第三方 npm ${thirdParty.length - localPlugins} · Git 本地源码 ${localPlugins} · 归档 ${s.plugins.archived.length}` },
    ];
    $('dsh-summary').innerHTML = stats.map((item) => `<div class="dsh-stat"><span class="num">${esc(item.n)}</span><span class="lbl">${esc(item.label)}</span><span class="sub">${esc(item.sub)}</span></div>`).join('');
  }

  function renderAccountsAndCredentials() {
    const s = S.data;
    $('dsh-accounts').innerHTML = s.accountRecords.length
      ? s.accountRecords.map((record) => `<div class="dsh-account"><code>${esc(record.name)}</code><small>${esc(record.kind || '类型未标注')}</small></div>`).join('')
      : '<p class="dsh-card-desc">没有读到账号记录。登录、授权码与付费动作不在这个页面处理。</p>';
    const usageText = (cred) => {
      const used = Array.isArray(cred.usedBy) ? cred.usedBy : [];
      if (!used.length) return '本页未读到 Provider / MCP / 媒体插件对它的直接引用';
      const labels = { provider: 'Provider', mcp: 'MCP', media: '图像 / 视频插件' };
      return `用于 ${used.map((item) => `${labels[item.kind] || item.kind} ${item.id}`).join('、')}`;
    };
    $('dsh-credentials').innerHTML = s.credentials.length
      ? s.credentials.map((cred) => `<div class="dsh-row"><div class="dsh-row-main"><code>${esc(cred.name)}</code><small>${esc(cred.preview)}</small><small>${esc(usageText(cred))}</small></div><div class="dsh-actions"><button class="btn ghost small" type="button" data-dsh-action="cred-edit" data-name="${esc(cred.name)}">更新</button><button class="btn ghost small dsh-danger" type="button" data-dsh-action="cred-delete" data-name="${esc(cred.name)}">删除</button></div></div>`).join('')
      : '<p class="dsh-card-desc">还没有凭据引用。可在右侧写入本机 DSH 凭据库，或到官方设置页配置。</p>';
    const datalist = $('dsh-cred-names');
    if (datalist) datalist.innerHTML = s.credentials.map((cred) => `<option value="${esc(cred.name)}"></option>`).join('');
  }

  function credentialConfigured(name) {
    return Boolean(name) && (S.data.credentials || []).some((cred) => cred.name === name);
  }

  function renderProviders() {
    const s = S.data;
    const root = $('dsh-providers');
    if (!s.providers.length) {
      root.innerHTML = '<div class="dsh-empty">当前 profile 没有在 DSH patch 中登记 Provider。可以点击“新增 Provider”建立第一条路由。</div>';
    } else {
      root.innerHTML = s.providers.map((provider) => {
        const isDefault = s.defaultModel?.provider === provider.id;
        const credOK = provider.apiKeyEnv ? credentialConfigured(provider.apiKeyEnv) : true;
        const models = provider.models.map((model) => `<div class="dsh-model-row"><code>${esc(model.id)}</code><small>${esc(model.name || '未登记显示名')} · 上下文 ${esc(model.contextWindow ?? '—')} · 输出上限 ${esc(model.maxTokens ?? '—')}</small></div>`).join('');
        return `<article class="panel dsh-provider">
          <div class="dsh-provider-head"><div><p class="dsh-kicker">PROVIDER ROUTE</p><h3>${esc(provider.id)}</h3></div><div class="dsh-badges">${isDefault ? '<span class="badge badge-good">当前默认路由</span>' : ''}${provider.api ? '' : '<span class="badge badge-neutral">协议继承内置目录</span>'}</div></div>
          <dl class="dsh-meta">
            <dt>Base URL</dt><dd>${provider.baseURL ? `<code>${esc(provider.baseURL)}</code>` : '<span class="badge badge-neutral">未填写：继承 pi-ai 内置目录端点</span>'}</dd>
            <dt>API 协议</dt><dd>${provider.api ? `<code>${esc(provider.api)}</code>` : '<span class="badge badge-neutral">未填写：继承 pi-ai 内置目录协议</span>'}</dd>
            <dt>API Key 引用</dt><dd>${provider.apiKeyEnv ? `<code>${esc(provider.apiKeyEnv)}</code> <span class="badge ${credOK ? 'badge-good' : 'badge-warn'}">${credOK ? '引用已配置' : '引用尚未配置'}</span>` : '<span class="badge badge-neutral">不使用密钥引用</span>'}</dd>
            <dt>模型（${provider.models.length}）</dt><dd><div class="dsh-model-list">${models || '<small>暂无模型</small>'}</div></dd>
            ${provider.extraKeys?.length ? `<dt>高级字段</dt><dd><code>${esc(provider.extraKeys.join(', '))}</code> <small>保存时会原样保留</small></dd>` : ''}
          </dl>
          <div class="dsh-actions dsh-actions-gap">${provider.apiKeyEnv && !credOK ? `<button class="btn ghost small" type="button" data-dsh-action="provider-key" data-name="${esc(provider.apiKeyEnv)}">补配凭据</button>` : ''}<button class="btn ghost small" type="button" data-dsh-action="provider-edit" data-id="${esc(provider.id)}">编辑路由</button><button class="btn ghost small dsh-danger" type="button" data-dsh-action="provider-delete" data-id="${esc(provider.id)}">删除</button></div>
        </article>`;
      }).join('');
    }
    const select = $('dsh-provider-api');
    if (select && select.options.length <= 1) {
      if (select.options.length === 1) select.options[0].textContent = '继承内置目录（可留空）';
      (s.backend?.protocols || []).forEach((protocol) => {
        const option = document.createElement('option');
        option.value = protocol; option.textContent = protocol;
        select.appendChild(option);
      });
    }
    if (!S.editingProviderId) showError('dsh-provider-error', '');
  }

  function openProviderForm(id = null) {
    const form = $('dsh-provider-form');
    const provider = id ? S.data.providers.find((entry) => entry.id === id) : null;
    S.editingProviderId = provider ? provider.id : null;
    $('dsh-provider-form-title').textContent = provider ? `编辑 Provider · ${provider.id}` : '新增 Provider 路由';
    $('dsh-provider-id').value = provider?.id || '';
    $('dsh-provider-id').readOnly = Boolean(provider);
    $('dsh-provider-api').value = provider?.api || '';
    $('dsh-provider-base').value = provider?.baseURL || '';
    $('dsh-provider-key-env').value = provider?.apiKeyEnv || '';
    $('dsh-provider-models').value = provider ? provider.models.map((model) => model.id).join('\n') : '';
    showError('dsh-provider-error', '');
    form.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (provider ? $('dsh-provider-base') : $('dsh-provider-id')).focus({ preventScroll: true });
  }

  function closeProviderForm() {
    S.editingProviderId = null;
    $('dsh-provider-form').hidden = true;
    showError('dsh-provider-error', '');
  }

  function modelOptionsFor(providerId, selected) {
    const provider = S.data?.providers.find((entry) => entry.id === providerId);
    const models = provider?.models || [];
    return models.length
      ? models.map((model) => `<option value="${esc(model.id)}"${model.id === selected ? ' selected' : ''}>${esc(model.name || model.id)} · ${esc(model.id)}</option>`).join('')
      : '<option value="">此 Provider 没有模型</option>';
  }

  function renderDefaultModelForm() {
    const s = S.data;
    const providerSelect = $('dsh-default-provider');
    const modelSelect = $('dsh-default-model');
    if (!providerSelect || !modelSelect) return;
    const currentProvider = s.defaultModel?.provider || s.providers[0]?.id || '';
    providerSelect.innerHTML = s.providers.length
      ? s.providers.map((provider) => `<option value="${esc(provider.id)}"${provider.id === currentProvider ? ' selected' : ''}>${esc(provider.id)}</option>`).join('')
      : '<option value="">还没有 Provider</option>';
    modelSelect.innerHTML = modelOptionsFor(currentProvider, s.defaultModel?.model);
    $('dsh-default-current').textContent = s.defaultModel?.provider && s.defaultModel?.model
      ? `${s.defaultModel.provider} / ${s.defaultModel.model}` : '尚未设置默认模型';
  }

  function renderMcp() {
    const s = S.data;
    const root = $('dsh-mcp-list');
    if (!s.mcp.length) {
      root.innerHTML = '<div class="dsh-empty">当前 profile 中没有读到 MCP 服务器。可以点击“新增自定义 MCP”添加 stdio 或 streamable-http 服务。</div>';
      return;
    }
    root.innerHTML = s.mcp.map((entry) => mcpCardHtml(entry, true)).join('');
  }

  function mcpCardHtml(entry, withActions = false) {
    const command = entry.transport === 'stdio'
      ? `${entry.command || ''}${entry.args?.length ? ` ${entry.args.map((arg) => (/\s/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')}` : ''}`
      : entry.url || '';
    const source = entry.isCustom ? '自定义' : entry.fromBundle ? '内置/插件提供' : 'profile 条目';
    const actions = withActions
      ? `<div class="dsh-actions dsh-actions-gap"><button class="btn ghost small" type="button" data-dsh-action="mcp-toggle" data-id="${esc(entry.id)}" data-enabled="${entry.enabled ? '1' : '0'}">${entry.enabled ? '停用' : '启用'}</button>${entry.editable ? `<button class="btn ghost small" type="button" data-dsh-action="mcp-edit" data-id="${esc(entry.id)}">编辑</button>` : ''}${entry.isCustom ? `<button class="btn ghost small dsh-danger" type="button" data-dsh-action="mcp-delete" data-id="${esc(entry.id)}">删除</button>` : ''}</div>`
      : '';
    return `<article class="panel dsh-mcp ${entry.enabled ? '' : 'is-off'}">
        <div class="dsh-card-head"><div><p class="dsh-kicker">MCP SERVER</p><h3>${esc(entry.serverName)} <span class="dsh-mono">· ${esc(entry.id)}</span></h3></div><div class="dsh-badges"><span class="badge ${entry.enabled ? 'badge-good' : 'badge-neutral'}">${entry.enabled ? '已启用' : '已停用'}</span><span class="badge badge-neutral">${esc(entry.transport)}</span><span class="badge badge-neutral">${esc(source)}</span>${entry.overridden ? '<span class="badge badge-warn">profile 覆盖</span>' : ''}</div></div>
        <code class="dsh-command">${esc(command || '（没有命令或 URL）')}</code>
        <dl class="dsh-meta">
          ${entry.cwd ? `<dt>工作目录</dt><dd><code>${esc(entry.cwd)}</code></dd>` : ''}
          ${entry.envKeys?.length ? `<dt>环境变量名</dt><dd><code>${esc(entry.envKeys.join(', '))}</code></dd>` : ''}
          <dt>编辑范围</dt><dd>${entry.editable ? '本页可编辑或删除的自定义配置' : '只允许在本页启停；修改命令/地址仍回官方设置页或所在插件'}</dd>
        </dl>
        ${actions}
      </article>`;
  }

  function setMcpTransportFields() {
    const transport = $('dsh-mcp-transport')?.value || 'stdio';
    document.querySelectorAll('[data-mcp-only]').forEach((node) => {
      node.hidden = node.dataset.mcpOnly !== transport;
    });
  }

  function openMcpForm(id = null) {
    const form = $('dsh-mcp-form');
    const entry = id ? S.data.mcp.find((item) => item.id === id) : null;
    S.editingMcpId = entry?.id || null;
    $('dsh-mcp-form-title').textContent = entry ? `编辑自定义 MCP · ${entry.id}` : '新增自定义 MCP';
    $('dsh-mcp-server-name').value = entry?.serverName || '';
    $('dsh-mcp-transport').value = entry?.transport || 'stdio';
    $('dsh-mcp-command').value = entry?.command || '';
    $('dsh-mcp-args').value = (entry?.args || []).join('\n');
    $('dsh-mcp-cwd').value = entry?.cwd || '';
    $('dsh-mcp-env').value = '';
    $('dsh-mcp-url').value = entry?.url || '';
    setMcpTransportFields();
    showError('dsh-mcp-error', '');
    form.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('dsh-mcp-server-name').focus({ preventScroll: true });
  }

  function closeMcpForm() {
    S.editingMcpId = null;
    $('dsh-mcp-form').hidden = true;
    $('dsh-mcp-env').value = '';
    showError('dsh-mcp-error', '');
  }

  function skillStatus(skill) {
    if (SKILL_STATUS[skill.status]) return SKILL_STATUS[skill.status];
    if (skill.origin === 'archive') return ['Git 归档', 'badge-neutral'];
    return [String(skill.status || '未标注'), 'badge-neutral'];
  }

  function renderSkills() {
    const s = S.data;
    const all = s.skills;
    const counts = {
      all: all.length,
      installed: all.filter((skill) => skill.installed).length,
      archive: all.filter((skill) => skill.origin === 'archive').length,
      builtin: all.filter((skill) => skill.origin === 'builtin').length,
      bundled: all.filter((skill) => skill.origin === 'bundled').length,
      external: all.filter((skill) => !['archive', 'builtin', 'bundled'].includes(skill.origin)).length,
    };
    const tabs = [['all', '全部'], ['installed', '已在本地'], ['archive', 'Git 归档可装/快照'], ['builtin', 'DSH 内置/运行时'], ['bundled', '插件附带'], ['external', '本机外部只读']];
    $('dsh-skill-filters').innerHTML = tabs.map(([id, label]) => `<button class="dsh-tab" type="button" data-dsh-action="skill-filter" data-value="${id}" aria-pressed="${S.skillFilter === id}">${label} <b>${counts[id]}</b></button>`).join('');
    const query = S.skillQuery.trim().toLowerCase();
    const list = all.filter((skill) => {
      if (S.skillFilter === 'installed' && !skill.installed) return false;
      if (S.skillFilter === 'archive' && skill.origin !== 'archive') return false;
      if (S.skillFilter === 'builtin' && skill.origin !== 'builtin') return false;
      if (S.skillFilter === 'bundled' && skill.origin !== 'bundled') return false;
      if (S.skillFilter === 'external' && ['archive', 'builtin', 'bundled'].includes(skill.origin)) return false;
      if (query && ![skill.name, skill.id, skill.description, skill.source, skill.origin].some((value) => String(value || '').toLowerCase().includes(query))) return false;
      return true;
    });
    const archive = all.filter((skill) => skill.origin === 'archive');
    const localArchive = archive.filter((skill) => /本地原创|军团自写|军团本地|自写/.test(String(skill.source || ''))).length;
    const external = counts.external;
    $('dsh-skill-note').textContent = `当前共 ${all.length} 个 Skill：DSH 安装包内置/运行时 ${counts.builtin} 个、插件附带 ${counts.bundled} 个；Git 归档 ${archive.length} 个（其中本地原创/军团自写 ${localArchive} 个，来自存档快照，可一键安装）；本机外部目录 ${external} 个另列，未说成已归档。运行时注册项来自已启用插件源码的静态识别，未执行插件代码。`;
    $('dsh-skill-count').textContent = `显示 ${list.length} / ${all.length}`;
    if (!list.length) {
      $('dsh-skills').innerHTML = '<div class="dsh-empty">没有符合搜索或筛选条件的 Skill。清空搜索框即可看到全部清单。</div>';
      return;
    }
    $('dsh-skills').innerHTML = list.map((skill) => skillCardHtml(skill, true)).join('');
  }

  function skillCardHtml(skill, withAction = true) {
    const [statusLabel, badgeClass] = skillStatus(skill);
    const source = ORIGIN_LABEL[skill.origin] || skill.origin || '未知来源';
    const action = withAction && skill.installable
      ? `<button class="btn primary small" type="button" data-dsh-action="skill-install" data-id="${esc(skill.id)}">一键安装</button>`
      : '';
    return `<article class="dsh-skill${skill.installed ? ' is-installed' : ''}">
        <div class="dsh-card-head"><h3>${esc(skill.name)}</h3><span class="badge ${badgeClass}">${esc(statusLabel)}</span></div>
        <p class="dsh-skill-desc" title="${esc(skill.description || '')}">${esc(skill.description || '（归档未提供说明）')}</p>
        <div class="dsh-badges"><span class="badge badge-neutral">${esc(source)}</span><small class="dsh-mono">${esc(skill.id)}</small></div>
        <div class="dsh-skill-foot"><small>${esc(skill.source || '来源未标注')}</small>${action}</div>
      </article>`;
  }

  function renderPlugins() {
    const s = S.data;
    const installed = s.plugins.installed;
    const archived = s.plugins.archived;
    const thirdParty = installed.filter((plugin) => !plugin.builtin).length;
    const builtin = installed.filter((plugin) => plugin.builtin).length;
    const tabs = [['all', '全部已装'], ['third-party', '第三方'], ['builtin', '内置'], ['archive', 'Git 归档']];
    const counts = { all: installed.length, 'third-party': thirdParty, builtin, archive: archived.length };
    $('dsh-plugin-filters').innerHTML = tabs.map(([id, label]) => `<button class="dsh-tab" type="button" data-dsh-action="plugin-filter" data-value="${id}" aria-pressed="${S.pluginFilter === id}">${label} <b>${counts[id]}</b></button>`).join('');
    const query = S.pluginQuery.trim().toLowerCase();
    const matches = (value) => !query || [value.name, value.title, value.description, value.packageName, value.id, value.version].some((item) => String(item || '').toLowerCase().includes(query));
    let list = [];
    let archiveView = false;
    if (S.pluginFilter === 'archive') {
      archiveView = true;
      list = archived.filter(matches);
    } else {
      list = installed.filter((plugin) => {
        if (S.pluginFilter === 'third-party' && plugin.builtin) return false;
        if (S.pluginFilter === 'builtin' && !plugin.builtin) return false;
        return matches(plugin);
      });
    }
    $('dsh-plugin-count').textContent = `显示 ${list.length} 条`;
    $('dsh-plugin-note').textContent = `当前 profile 已登记 ${installed.length} 个插件（第三方 ${thirdParty}、内置 ${builtin}）；Git 归档 ${archived.length} 个，其中可从归档一键安装 ${archived.filter((plugin) => plugin.installable).length} 个。插件启停、卸载与配置仍以 DSH 官方插件页为准。`;
    if (!list.length) {
      $('dsh-plugins').innerHTML = '<div class="dsh-empty">没有符合搜索或筛选条件的插件。</div>';
      return;
    }
    $('dsh-plugins').innerHTML = list.map((plugin) => {
      if (archiveView) {
        let [statusLabel, badgeClass] = PLUGIN_STATUS[plugin.status] || [String(plugin.status || '未标注'), 'badge-neutral'];
        if (plugin.requiresMaterialization && !plugin.installed) { statusLabel = `未安装 · ${plugin.placeholderFiles} 个占位文件`; badgeClass = 'badge-warn'; }
        const blockedReason = plugin.requiresMaterialization
          ? `含 &lt;CORPS_HOME&gt; 占位路径，未替换前不能一键安装（${esc((plugin.placeholderPaths || []).slice(0, 3).join('、'))}${plugin.placeholderFiles > 3 ? ' 等' : ''}）`
          : '当前状态不可直接安装';
        return `<article class="panel dsh-plugin">
          <div class="dsh-card-head"><div><p class="dsh-kicker">ARCHIVED PLUGIN</p><h3>${esc(plugin.title || plugin.name)}</h3></div><div class="dsh-badges"><span class="badge ${badgeClass}">${esc(statusLabel)}</span><span class="badge badge-neutral">Git 归档</span></div></div>
          <p class="dsh-mono">${esc(plugin.packageName)} · ${esc(plugin.version || '版本未登记')} · id ${esc(plugin.id)}</p>
          <p class="dsh-card-desc">${esc(plugin.description || '归档没有提供描述。')}</p>
          <div class="dsh-actions">${plugin.installable ? `<button class="btn primary small" type="button" data-dsh-action="plugin-install" data-id="${esc(plugin.id)}">从 Git 归档一键安装</button>` : `<span class="badge badge-neutral">${plugin.installed ? '当前 profile 已有 live 版本，不用覆盖' : blockedReason}</span>`}<code>${esc(plugin.archivePath)}</code></div>
        </article>`;
      }
      return `<article class="panel dsh-plugin">
        <div class="dsh-card-head"><div><p class="dsh-kicker">${plugin.builtin ? 'BUILT-IN' : 'PROFILE PLUGIN'}</p><h3>${esc(plugin.title || plugin.name)}</h3></div><div class="dsh-badges"><span class="badge ${plugin.builtin ? 'badge-neutral' : 'badge-good'}">${plugin.builtin ? '内置' : '第三方'}</span><span class="badge ${plugin.enabled ? 'badge-good' : 'badge-neutral'}">${plugin.enabled ? '已启用' : '已安装 · 未启用'}</span></div></div>
        <p class="dsh-mono">${esc(plugin.name)} · ${esc(plugin.version || '版本未登记')}</p>
        <p class="dsh-card-desc">${esc(plugin.description || '没有提供描述。')}</p>
      </article>`;
    }).join('');
  }

  function renderProfile() {
    const s = S.data;
    const profile = s.profile;
    if (!profile) {
      $('dsh-profile').innerHTML = '<p class="dsh-card-desc">读取不到 DSH profile。请检查本机 DSH_HOME 与 desktop profile 是否已初始化。</p>';
      return;
    }
    const rows = [
      ['profile 名称', profile.name], ['profile 目录', profile.dir], ['package.json', profile.packageFile],
      ['cordis.patch.yml', profile.patchFile], ['自动备份目录', profile.backupDir],
      ['Git 归档目录', s.backend?.archiveRoot || '—'], ['凭据库', s.backend?.credentialsFile || '—'],
      ['DSH 官方 GUI', s.backend?.dshGuiUrl || '—'], ['持久化写入目标', s.backend?.persistentTarget || '—'],
    ];
    $('dsh-profile').innerHTML = `<dl class="dsh-profile-dl">${rows.map(([label, value]) => `<dt>${esc(label)}</dt><dd><code>${esc(value || '—')}</code></dd>`).join('')}</dl>
      <p class="dsh-form-help dsh-help-spaced">profile 版本：${esc(profile.version || '未在 package.json 标注')} · bundles ${esc(profile.bundleCount)} · dependencies ${esc(profile.dependencyCount)}。保存配置时，本机服务会把旧 YAML 复制到上面的自动备份目录再原子替换；备份不是 Git，Git 归档只收录可分发快照，不收录账号、Cookie 或凭据。</p>`;
  }

  function mediaEndpointBadge(status) {
    if (status === 'current-endpoint') return ['当前视频端点适配', 'badge-good'];
    if (status === 'needs-other-endpoint') return ['需切换视频端点', 'badge-warn'];
    return ['端点适配未验证', 'badge-neutral'];
  }

  function mediaModelHtml(model) {
    let meta = '图像生成';
    if (model.category === 'video') {
      const [low, high] = Array.isArray(model.durationRange) ? model.durationRange : [];
      const durations = Number.isFinite(low) && Number.isFinite(high) ? `${low}–${high} 秒${String(model.id).startsWith('happywan') ? '（-1 自动）' : ''}` : '时长未标注';
      const resolutions = Array.isArray(model.resolutions) && model.resolutions.length ? model.resolutions.join(' / ') : '分辨率未标注';
      const [label, cls] = mediaEndpointBadge(model.endpointStatus);
      meta = `${esc(resolutions)} · ${esc(durations)} · <span class="badge ${cls}">${esc(label)}</span>`;
    }
    return `<div class="dsh-model-row dsh-media-model${model.default ? ' is-default' : ''}">
        <div class="dsh-media-model-head"><code>${esc(model.id)}</code>${model.default ? '<span class="badge badge-good">当前默认</span>' : ''}</div>
        <small>${meta}</small>
      </div>`;
  }

  function mediaPluginHtml(plugin, allModels, warnings = []) {
    const models = allModels.filter((model) => model.pluginId === plugin.id);
    const images = models.filter((model) => model.category === 'image');
    const videos = models.filter((model) => model.category === 'video');
    const credLabel = plugin.credentialStatus === 'configured' ? '凭据引用已配置' : plugin.credentialStatus === 'reference-missing' ? '凭据引用缺失' : '不需要密钥引用';
    const credClass = plugin.credentialStatus === 'configured' ? 'badge-good' : plugin.credentialStatus === 'reference-missing' ? 'badge-warn' : 'badge-neutral';
    const catalogLabel = plugin.catalogSource === 'installed-source' ? '读取已安装插件 src/config.js' : '门户内置回退目录（未读到安装源码）';
    const warningsHtml = warnings.length
      ? `<div class="dsh-inline-warning"><strong>这一项需要留意</strong><ul class="dsh-warning-list">${warnings.map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul></div>`
      : '';
    const missingKeyAction = plugin.credentialStatus === 'reference-missing' && plugin.apiKeyEnv
      ? `<div class="dsh-actions"><button class="btn ghost small" type="button" data-dsh-action="provider-key" data-name="${esc(plugin.apiKeyEnv)}">补配 ${esc(plugin.apiKeyEnv)}</button></div>`
      : '';
    return `<article class="panel dsh-media-card${plugin.enabled ? '' : ' is-off'}">
      <div class="dsh-card-head">
        <div><p class="dsh-kicker">MEDIA CATALOG · ${esc(plugin.version ? `v${plugin.version}` : '版本未知')}</p><h3>${esc(plugin.title)}</h3></div>
        <div class="dsh-badges"><span class="badge badge-neutral">${esc(plugin.counts?.total ?? models.length)} 个声明模型</span><span class="badge ${plugin.enabled ? 'badge-good' : 'badge-neutral'}">${plugin.enabled ? '已启用' : '已停用'}</span><span class="badge ${credClass}">${esc(credLabel)}</span></div>
      </div>
      <p class="dsh-mono">${esc(plugin.packageName)} · <span>${esc(plugin.id)}</span> · 目录来源：${esc(catalogLabel)}</p>
      <p class="dsh-card-desc">不只列默认项：把图像与视频生成模型全部展开，并把默认项、当前端点适配和凭据引用分开标注。${plugin.description ? ` ${esc(plugin.description)}` : ''}</p>
      <dl class="dsh-meta">
        <dt>图像模型</dt><dd>${esc(plugin.counts?.image ?? images.length)} 个 · 默认 <code>${esc(plugin.defaultImageModel)}</code> · 默认尺寸 <code>${esc(plugin.imageSize)}</code></dd>
        <dt>视频模型</dt><dd>${esc(plugin.counts?.video ?? videos.length)} 个 · 默认 <code>${esc(plugin.defaultVideoModel)}</code> · 默认 ${esc(plugin.videoDefaults?.resolution)} / ${esc(plugin.videoDefaults?.ratio)} / ${esc(plugin.videoDefaults?.duration)} 秒</dd>
        <dt>图像端点</dt><dd><code>${esc(plugin.baseUrl)}</code></dd>
        <dt>视频端点</dt><dd><code>${esc(plugin.videoBaseUrl)}</code></dd>
        <dt>API Key 引用</dt><dd><code>${esc(plugin.apiKeyEnv || '（不使用）')}</code> <span class="badge ${credClass}">${esc(credLabel)}</span>${plugin.credentialStatus === 'reference-missing' ? ' <small>只表示 .credentials.yaml 中未读到，不能断言 DSH 启动环境也没有。</small>' : ''}</dd>
        <dt>输出目录</dt><dd>${plugin.outputDir ? `<code>${esc(plugin.outputDir)}</code>` : '未单独指定（使用会话工作目录）'}</dd>
      </dl>
      <div class="dsh-media-groups">
        <section class="dsh-media-group" aria-label="图像模型"><h4>图像模型 <span>${images.length}</span></h4><div class="dsh-model-list">${images.map(mediaModelHtml).join('') || '<div class="dsh-empty">未声明图像模型。</div>'}</div></section>
        <section class="dsh-media-group" aria-label="视频模型"><h4>视频模型 <span>${videos.length}</span></h4><div class="dsh-model-list">${videos.map(mediaModelHtml).join('') || '<div class="dsh-empty">未声明视频模型。</div>'}</div></section>
      </div>
      ${missingKeyAction}
      ${warningsHtml}
      <p class="dsh-form-help">这是配置目录，不是调用测试。端点适配来自插件契约；即使标记“适配”，也要有可用凭据并且 DSH 运行时确实加载了该插件，才可能生成。</p>
    </article>`;
  }

  function renderMedia() {
    const s = S.data;
    const media = s.media || { plugins: [], models: [], warnings: [] };
    const plugins = Array.isArray(media.plugins) ? media.plugins : [];
    const models = Array.isArray(media.models) ? media.models : [];
    const warnings = Array.isArray(media.warnings) ? media.warnings : [];
    const images = models.filter((model) => model.category === 'image').length;
    const videos = models.filter((model) => model.category === 'video').length;
    $('dsh-media-count').textContent = plugins.length ? `${plugins.length} 个插件 · ${images} 图像 · ${videos} 视频` : '未读到媒体插件';
    $('dsh-media-note').textContent = plugins.length
      ? `从 profile 的 patch 条目找到 ${plugins.length} 个媒体插件，共声明 ${models.length} 个生成模型。`
      : '当前 profile 的 patch 没有读到媒体生成插件（例如 dsh-qwen-image-generate）。这里不会把未安装的插件列成可用模型。';
    $('dsh-media').innerHTML = plugins.length
      ? plugins.map((plugin) => mediaPluginHtml(plugin, models, warnings.filter((warning) => warning.includes(plugin.id)))).join('')
      : '<div class="dsh-empty">没有读到图像 / 视频生成插件。若已在其他地方安装，请以 DSH 官方工具页为准。</div>';
  }

  function renderCorpsModels() {
    const root = $('corps-live-models');
    if (!root) return;
    const s = S.data;
    const media = s.media || { plugins: [], models: [], warnings: [] };
    const mediaPlugins = Array.isArray(media.plugins) ? media.plugins : [];
    const mediaModels = Array.isArray(media.models) ? media.models : [];
    const images = mediaModels.filter((model) => model.category === 'image').length;
    const videos = mediaModels.filter((model) => model.category === 'video').length;
    const textModels = s.providers.reduce((sum, provider) => sum + provider.models.length, 0);
    $('corps-live-models-count').textContent = `文本 ${textModels} · 图像 ${images} · 视频 ${videos} · 共 ${textModels + mediaModels.length} 个`;
    const textCards = s.providers.map((provider) => {
      const isDefault = s.defaultModel?.provider === provider.id;
      const credOK = provider.apiKeyEnv ? credentialConfigured(provider.apiKeyEnv) : true;
      const models = provider.models.map((model) => `<div class="dsh-model-row"><code>${esc(model.id)}</code><small>${esc(model.name || '未登记显示名')}${model.contextWindow ? ` · 上下文 ${esc(model.contextWindow)}` : ''}${model.maxTokens ? ` · 输出上限 ${esc(model.maxTokens)}` : ''}</small></div>`).join('');
      return `<article class="panel dsh-media-card">
        <div class="dsh-card-head"><div><p class="dsh-kicker">TEXT / CHAT MODELS</p><h3>${esc(provider.name || provider.id)} <span class="dsh-mono">· ${esc(provider.id)}</span></h3></div><div class="dsh-badges"><span class="badge badge-neutral">${provider.models.length} 个文本模型</span>${isDefault ? '<span class="badge badge-good">当前默认路由</span>' : ''}</div></div>
        <p class="dsh-mono">${provider.api ? `协议 ${esc(provider.api)}` : '协议继承内置目录'} · ${provider.baseURL ? `<code>${esc(provider.baseURL)}</code>` : '端点继承内置目录'}</p>
        <div class="dsh-model-list">${models || '<div class="dsh-empty">这个 Provider 没有显式模型，使用内置目录默认模型。</div>'}</div>
        <p class="dsh-form-help">${provider.apiKeyEnv ? `API Key 引用 <code>${esc(provider.apiKeyEnv)}</code> · <span class="badge ${credOK ? 'badge-good' : 'badge-warn'}">${credOK ? '引用已配置' : '引用尚未配置'}</span>` : '不使用 API Key 引用'} · 编辑在 <a class="inline-link" href="#dsh">模型与工具</a>。</p>
      </article>`;
    });
    const mediaCards = mediaPlugins.map((plugin) => mediaPluginHtml(plugin, mediaModels, Array.isArray(media.warnings) ? media.warnings.filter((warning) => warning.includes(plugin.id)) : []));
    const empty = '<div class="dsh-empty">当前 profile 没有读到文本或媒体模型目录。</div>';
    root.innerHTML = [...textCards, ...mediaCards].join('') || empty;
  }

  function renderCorpsPresets() {
    const root = $('corps-live-presets');
    if (!root) return;
    const presets = Array.isArray(S.data.presets) ? S.data.presets : [];
    const enabled = presets.filter((preset) => preset.enabled).length;
    $('corps-live-presets-count').textContent = presets.length ? `${presets.length} 个编制预设 · ${enabled} 个已启用` : '未读到编制预设';
    root.innerHTML = presets.length
      ? `<div class="dsh-preset-grid">${presets.map((preset) => `<article class="dsh-preset${preset.enabled ? '' : ' is-off'}">
          <div class="dsh-card-head"><h3>${esc(preset.name)}</h3><span class="badge ${preset.enabled ? 'badge-good' : 'badge-neutral'}">${preset.enabled ? '已启用' : '已停用'}</span></div>
          <p class="dsh-preset-meta"><code>${esc(preset.id)}</code>${preset.configId && preset.configId !== preset.id ? ` · 配置 ${esc(preset.configId)}` : ''}${Number.isFinite(preset.order) ? ` · 排序 ${esc(preset.order)}` : ''}</p>
          <p class="dsh-preset-desc" title="${esc(preset.description || '')}">${esc(preset.description || '（没有提供岗位说明）')}</p>
        </article>`).join('')}</div>`
      : '<div class="dsh-empty">当前 profile patch 没有读到 @deepseek-ai/dsh-agent-preset 编制预设。</div>';
  }

  function renderCorpsLive() {
    const loading = $('corps-live-loading');
    const body = $('corps-live-body');
    const errorBox = $('corps-live-error');
    if (!loading || !body || !errorBox) return;
    if (S.error) {
      loading.hidden = true;
      body.hidden = true;
      errorBox.innerHTML = `<div class="dsh-callout-mark">!</div><div><strong>本机军团档案暂时读取失败</strong><p>${esc(S.error)}</p><p><button class="btn ghost small" type="button" data-dsh-action="refresh">重试读取</button></p></div>`;
      errorBox.hidden = false;
      return;
    }
    if (!S.data) {
      loading.hidden = false;
      body.hidden = true;
      errorBox.hidden = true;
      return;
    }
    loading.hidden = true;
    body.hidden = false;
    errorBox.hidden = true;
    const s = S.data;
    const archiveSkills = s.skills.filter((skill) => skill.origin === 'archive');
    const codexSkills = s.skills.filter((skill) => skill.origin === 'codex').length;
    const availableSkills = s.skills.filter((skill) => skill.installed && skill.origin !== 'codex');
    const builtinSkills = s.skills.filter((skill) => skill.origin === 'builtin').length;
    const bundledSkills = s.skills.filter((skill) => skill.origin === 'bundled').length;
    const externalSkills = s.skills.filter((skill) => ['agents', 'global', 'codex'].includes(skill.origin)).length;
    const installedPlugins = s.plugins.installed;
    const thirdParty = installedPlugins.filter((plugin) => !plugin.builtin);
    const builtin = installedPlugins.length - thirdParty.length;
    const archivedPlugins = s.plugins.archived;
    const archiveByPackage = new Map(archivedPlugins.map((plugin) => [plugin.packageName, plugin]));
    const aligned = archivedPlugins.filter((plugin) => plugin.status === 'same').length;
    const modified = archivedPlugins.filter((plugin) => plugin.status === 'modified').length;
    const missing = archivedPlugins.filter((plugin) => plugin.installable).length;
    const enabledMcp = s.mcp.filter((entry) => entry.enabled).length;
    const media = s.media || { plugins: [], models: [], warnings: [] };
    const mediaModels = Array.isArray(media.models) ? media.models : [];
    const imageModels = mediaModels.filter((model) => model.category === 'image').length;
    const videoModels = mediaModels.filter((model) => model.category === 'video').length;
    const textModels = s.providers.reduce((sum, provider) => sum + provider.models.length, 0);
    const presets = Array.isArray(s.presets) ? s.presets : [];
    const localThird = thirdParty.filter((plugin) => archiveByPackage.has(plugin.name)).length;
    const stats = [
      { n: s.providers.length, label: 'Provider 路由', sub: s.defaultModel?.provider ? `默认 ${s.defaultModel.provider} / ${s.defaultModel.model}` : '尚未设置默认模型' },
      { n: textModels + mediaModels.length, label: '模型目录', sub: `文本 ${textModels} · 图像 ${imageModels} · 视频 ${videoModels}` },
      { n: presets.length, label: '军团编制预设', sub: `${presets.filter((preset) => preset.enabled).length} 个已启用 · 来自 profile` },
      { n: s.mcp.length, label: 'MCP 服务器', sub: `${enabledMcp} 个已启用 · 来自本机 profile / 插件` },
      { n: s.skills.length, label: 'Skill 可查总数', sub: `本机可用 ${availableSkills.length}（内置/运行时 ${builtinSkills}）· Git 归档 ${archiveSkills.length}` },
      { n: installedPlugins.length, label: '已登记插件', sub: `第三方 npm ${thirdParty.length - localThird} · Git 本地源码 ${localThird} · 内置 ${builtin} · 归档一致 ${aligned} / 有差异 ${modified} / 可装 ${missing}` },
    ];
    $('corps-live-summary').innerHTML = stats.map((item) => `<div class="dsh-stat"><span class="num">${esc(item.n)}</span><span class="lbl">${esc(item.label)}</span><span class="sub">${esc(item.sub)}</span></div>`).join('');

    renderCorpsModels();
    renderCorpsPresets();

    $('corps-live-mcp-count').textContent = `${s.mcp.length} 个 · ${enabledMcp} 已启用`;
    $('corps-live-mcp').innerHTML = s.mcp.length
      ? s.mcp.map((entry) => mcpCardHtml(entry, false)).join('')
      : '<div class="dsh-empty">当前 desktop profile 没有读到 MCP 定义。</div>';

    $('corps-live-skills-live-count').textContent = `${availableSkills.length} 个本机当下可用`;
    $('corps-live-skills-live').innerHTML = availableSkills.length
      ? availableSkills.map((skill) => skillCardHtml(skill, false)).join('')
      : '<div class="dsh-empty">当前 profile 没有读到本机可用的 Skill。</div>';

    $('corps-live-skills-archive-count').textContent = `${archiveSkills.length} 个快照 · ${archiveSkills.filter((skill) => skill.installable).length} 个待安装`;
    $('corps-live-skills-archive').innerHTML = archiveSkills.length
      ? archiveSkills.map((skill) => {
        const action = skill.installable
          ? `<button class="btn ghost small" type="button" data-dsh-action="skill-install" data-id="${esc(skill.id)}">一键安装</button>`
          : `<span class="badge ${skill.installed ? 'badge-good' : 'badge-neutral'}">${esc(skill.installed ? '已安装' : '已归档')}</span>`;
        return `<div class="dsh-row corps-inv-row"><div class="dsh-row-main"><strong>${esc(skill.name)}</strong><code>${esc(skill.id)}</code><small>${esc(skill.source || '来源未标注')}</small></div><div class="dsh-actions">${action}</div></div>`;
      }).join('')
      : '<div class="dsh-empty">Git 归档没有 Skill 快照。</div>';

    $('corps-live-plugins-installed-count').textContent = `${installedPlugins.length} 个已登记`;
    $('corps-live-plugins-installed').innerHTML = installedPlugins.length
      ? installedPlugins.map((plugin) => {
        const archived = archiveByPackage.get(plugin.name);
        const archiveBadge = !archived
          ? '<span class="badge badge-neutral">上游包 · 未收入源码快照</span>'
          : archived.status === 'same'
            ? '<span class="badge badge-good">Git 归档一致</span>'
            : archived.status === 'modified'
              ? '<span class="badge badge-warn">Git 归档有差异</span>'
              : '<span class="badge badge-blocked">Git 归档不完整</span>';
        return `<div class="dsh-row corps-inv-row">
          <div class="dsh-row-main"><strong>${esc(plugin.title || plugin.name)}</strong><code>${esc(plugin.name)}</code><small>v${esc(plugin.version || '未知')} · ${plugin.builtin ? 'DSH 内置' : '第三方'}</small></div>
          <div class="dsh-badges"><span class="badge ${plugin.enabled ? 'badge-good' : 'badge-neutral'}">${plugin.enabled ? '已启用' : '已安装 · 未启用'}</span>${archiveBadge}</div>
        </div>`;
      }).join('')
      : '<div class="dsh-empty">当前 profile 没有读到已登记插件。</div>';

    $('corps-live-plugins-archive-count').textContent = `${archivedPlugins.length} 个本地开发插件快照`;
    $('corps-live-plugins-archive').innerHTML = archivedPlugins.length
      ? archivedPlugins.map((plugin) => {
        const [statusLabel, badgeClass] = PLUGIN_STATUS[plugin.status] || [String(plugin.status || '未标注'), 'badge-neutral'];
        const action = plugin.installable
          ? `<button class="btn primary small" type="button" data-dsh-action="plugin-install" data-id="${esc(plugin.id)}">从 Git 归档一键安装</button>`
          : plugin.requiresMaterialization && !plugin.installed
            ? `<span class="badge badge-warn">含占位路径 · 不可一键装</span>`
            : `<span class="badge ${badgeClass}">${esc(statusLabel)}</span>`;
        return `<div class="dsh-row corps-inv-row">
          <div class="dsh-row-main"><strong>${esc(plugin.title || plugin.id)}</strong><code>${esc(plugin.packageName)}</code><small>${esc(plugin.description || plugin.archivePath || '本地开发插件快照')}</small></div>
          <div class="dsh-actions">${action}</div>
        </div>`;
      }).join('')
      : '<div class="dsh-empty">Git 归档没有本地插件快照。</div>';

    const upstreamThird = thirdParty.filter((plugin) => !archiveByPackage.has(plugin.name)).length;
    const snapshot = s.snapshot || null;
    const snapshotChanged = snapshot?.exists ? (snapshot.changed.length + snapshot.added.length + snapshot.removed.length) : 0;
    let snapshotHtml;
    if (!snapshot || !snapshot.exists) {
      snapshotHtml = `<p><strong>本机 profile 配置尚未导出到 Git</strong>：cordis.patch.yml、package.json 等目前只在这台电脑上。点“导出 profile 配置快照”会写入仓库 <code>corps-archive/profile-snapshot/</code>（不含任何密钥值），之后用 git 提交即完成备份。</p>`;
    } else if (snapshotChanged > 0) {
      snapshotHtml = `<p><strong>profile 配置与上次快照有 ${snapshotChanged} 处差异</strong>（${[...snapshot.changed, ...snapshot.added].slice(0, 4).map((name) => `<code>${esc(name)}</code>`).join('、')}${snapshotChanged > 4 ? ' 等' : ''}${snapshot.removed.length ? ` · 归档多余 ${snapshot.removed.length} 个` : ''}）。建议重新导出并提交，避免换机时丢配置。</p>`;
    } else {
      snapshotHtml = `<p><strong>profile 配置已同步进 Git</strong>：${snapshot.unchanged.length} 个文件与本机一致${snapshot.lastSnapshotAt ? `（上次导出 ${esc(snapshot.lastSnapshotAt.slice(0, 16).replace('T', ' '))}）` : ''}。</p>`;
    }
    $('corps-live-coverage').innerHTML = `
      <strong>归档边界，别把清单当成全部已备份</strong>
      <p>Git 里是 ${archiveSkills.length} 个 Skill 快照和 ${archivedPlugins.length} 个本地开发插件源码快照（${aligned} 个与当前 live 一致、${modified} 个不同）。这些快照可能比本机已装版本新，页面只比较并标注差异，不会用旧 live 覆盖归档。当前本机可用 Skill ${availableSkills.length} 个：DSH 安装包内置/运行时 ${builtinSkills} 个、插件附带 ${bundledSkills} 个、Agents 等本机目录 ${externalSkills - codexSkills} 个；另有 ${codexSkills} 个 Codex 目录技能仅作本机外部只读展示，不计入 DSH 运行时可用数。这些技能随安装包或本机目录提供，不在这份归档里。另有 ${upstreamThird} 个第三方 npm 插件和 ${builtin} 个 DSH 内置包只登记在 profile，需要靠原安装来源恢复。</p>
      <p>含 &lt;CORPS_HOME&gt; 占位路径的归档插件不会显示“一键安装”，服务端也会拒绝直接复制；生成的 patch 和模块常量需要先换成真实开发根目录。该根目录下被插件引用的 org 知识库、提示词和运行数据也不在这份归档里。</p>
      <p>本页 ${s.mcp.length} 条 MCP 定义均已列在上方；其中内置 / 插件提供的定义随插件加载，profile 覆盖与自定义 MCP 及密钥值只留在本机，不复制到 Git。写入凭据、登录授权和插件运行数据也不会进入归档。</p>
      ${snapshotHtml}
      <p><button class="btn primary small" type="button" data-dsh-action="snapshot-export">导出 profile 配置快照</button> <span class="dsh-form-help">导出内容只有非密钥配置文件与凭据引用名单；写完后仍需 git commit。</span></p>`;
  }

  /* ---------- mutations ---------- */
  async function saveCredential(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = $('dsh-cred-name').value.trim();
    const valueInput = $('dsh-cred-value');
    const value = valueInput.value.trim();
    showError('dsh-credential-error', '');
    if (!/^[A-Z][A-Z0-9_]{1,127}$/.test(name)) { showError('dsh-credential-error', '凭据名称需为 2–128 位大写字母、数字或下划线，并以字母开头。'); return; }
    if (!value) { showError('dsh-credential-error', '请填写要写入本机 DSH 凭据库的 API Key。'); return; }
    setBusy(form, true);
    try {
      const data = await api('PUT', `/api/dsh/credentials/${encodeURIComponent(name)}`, { value });
      toast(`${name} 已写入本机 DSH 凭据库（${data.result?.preview || '已脱敏'}）。`);
      valueInput.value = '';
      showError('dsh-credential-error', '');
    } catch (error) {
      showError('dsh-credential-error', error.message);
    } finally {
      setBusy(form, false);
      valueInput.value = '';
    }
  }

  async function saveProvider(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const id = $('dsh-provider-id').value.trim();
    const apiValue = $('dsh-provider-api').value;
    const baseURL = $('dsh-provider-base').value.trim();
    const apiKeyEnv = $('dsh-provider-key-env').value.trim();
    const models = $('dsh-provider-models').value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const payload = { api: apiValue, baseURL, apiKeyEnv, models };
    showError('dsh-provider-error', '');
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) { showError('dsh-provider-error', 'Provider ID 需以小写字母开头，只含小写字母、数字和连字符（最多 48 位）。'); return; }
    if (!models.length) { showError('dsh-provider-error', '请至少填写一个模型 ID，每行一个。'); return; }
    setBusy(form, true);
    try {
      if (S.editingProviderId) await api('PUT', `/api/dsh/providers/${encodeURIComponent(id)}`, payload);
      else await api('POST', '/api/dsh/providers', { id, ...payload });
      toast(`Provider ${id} 已保存${apiValue ? '' : '（API 协议继承内置目录）'}；旧配置已备份到本机 .armywan-backups。`);
      closeProviderForm();
    } catch (error) {
      showError('dsh-provider-error', error.message);
    } finally { setBusy(form, false); }
  }

  async function saveDefaultModel(event) {
    event.preventDefault();
    const provider = $('dsh-default-provider').value;
    const model = $('dsh-default-model').value;
    showError('dsh-default-error', '');
    if (!provider || !model) { showError('dsh-default-error', '请先选择一个有效的 Provider 与模型。'); return; }
    setBusy($('dsh-default-form'), true);
    try {
      await api('PUT', '/api/dsh/default-model', { provider, model });
      toast(`默认模型已设为 ${provider} / ${model}。`);
    } catch (error) { showError('dsh-default-error', error.message); }
    finally { setBusy($('dsh-default-form'), false); }
  }

  async function saveMcp(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const transport = $('dsh-mcp-transport').value;
    const payload = {
      serverName: $('dsh-mcp-server-name').value.trim(), transport,
      ...(transport === 'stdio'
        ? { command: $('dsh-mcp-command').value.trim(), args: $('dsh-mcp-args').value, cwd: $('dsh-mcp-cwd').value.trim(), envPairs: $('dsh-mcp-env').value }
        : { url: $('dsh-mcp-url').value.trim() }),
    };
    showError('dsh-mcp-error', '');
    setBusy(form, true);
    try {
      if (S.editingMcpId) await api('PUT', `/api/dsh/mcp/${encodeURIComponent(S.editingMcpId)}`, payload);
      else await api('POST', '/api/dsh/mcp', payload);
      toast(`MCP 服务 ${payload.serverName} 已保存到 profile；如工具列表未更新，请重启 DSH。`);
      closeMcpForm();
    } catch (error) { showError('dsh-mcp-error', error.message); }
    finally { setBusy(form, false); }
  }

  async function handleAction(button) {
    const action = button.dataset.dshAction;
    if (!S.data) {
      if (action === 'refresh') await ensureLoaded(true);
      return;
    }
    if (action === 'refresh') { await ensureLoaded(true); toast('已重新读取 DSH 状态。'); return; }
    if (action === 'cred-edit') {
      $('dsh-cred-name').value = button.dataset.name || '';
      $('dsh-cred-value').value = '';
      showError('dsh-credential-error', '');
      $('dsh-credential-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('dsh-cred-value').focus({ preventScroll: true });
      return;
    }
    if (action === 'cred-delete') {
      const name = button.dataset.name || '';
      if (!window.confirm(`从本机 DSH 凭据库删除 ${name}？使用这个引用的 Provider 或 MCP 可能随即失效。`)) return;
      button.disabled = true;
      try {
        await api('DELETE', `/api/dsh/credentials/${encodeURIComponent(name)}`);
        toast(`${name} 已从本机凭据库删除。`);
        $('dsh-cred-value').value = '';
      } catch (error) { toast(error.message, { bad: true }); button.disabled = false; }
      return;
    }
    if (action === 'provider-key') {
      $('dsh-cred-name').value = button.dataset.name || '';
      $('dsh-cred-value').value = '';
      showError('dsh-credential-error', '');
      $('dsh-credential-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('dsh-cred-value').focus({ preventScroll: true });
      return;
    }
    if (action === 'provider-new') { openProviderForm(); return; }
    if (action === 'provider-edit') { openProviderForm(button.dataset.id || ''); return; }
    if (action === 'provider-cancel') { closeProviderForm(); return; }
    if (action === 'provider-delete') {
      const id = button.dataset.id || '';
      if (!window.confirm(`删除 Provider ${id}？正在被默认模型使用的 Provider 会被服务端拒绝删除。`)) return;
      button.disabled = true;
      try {
        await api('DELETE', `/api/dsh/providers/${encodeURIComponent(id)}`);
        if (S.editingProviderId === id) closeProviderForm();
        toast(`Provider ${id} 已删除。`);
      } catch (error) { toast(error.message, { bad: true }); button.disabled = false; }
      return;
    }
    if (action === 'mcp-add') { openMcpForm(); return; }
    if (action === 'mcp-edit') { openMcpForm(button.dataset.id || ''); return; }
    if (action === 'mcp-cancel') { closeMcpForm(); return; }
    if (action === 'mcp-toggle') {
      const id = button.dataset.id || '';
      const enabled = button.dataset.enabled !== '1';
      button.disabled = true;
      try {
        await api('PATCH', `/api/dsh/mcp/${encodeURIComponent(id)}/enabled`, { enabled });
        toast(`${id} 已${enabled ? '启用' : '停用'}；如工具列表未更新，请重启 DSH。`);
      } catch (error) { toast(error.message, { bad: true }); button.disabled = false; }
      return;
    }
    if (action === 'mcp-delete') {
      const id = button.dataset.id || '';
      if (!window.confirm(`删除自定义 MCP ${id}？此操作只影响你自己创建的 custom-mcp-* 条目。`)) return;
      button.disabled = true;
      try {
        await api('DELETE', `/api/dsh/mcp/${encodeURIComponent(id)}`);
        if (S.editingMcpId === id) closeMcpForm();
        toast(`自定义 MCP ${id} 已删除。`);
      } catch (error) { toast(error.message, { bad: true }); button.disabled = false; }
      return;
    }
    if (action === 'skill-filter') { S.skillFilter = button.dataset.value || 'all'; renderSkills(); return; }
    if (action === 'plugin-filter') { S.pluginFilter = button.dataset.value || 'all'; renderPlugins(); return; }
    if (action === 'skill-install') {
      const id = button.dataset.id || '';
      button.disabled = true;
      button.textContent = '安装中…';
      try {
        const data = await api('POST', `/api/dsh/skills/${encodeURIComponent(id)}/install`);
        toast(data.result?.changed === false ? `Skill ${id} 已经在 ~/.dsh/skills 中，无需重装。` : `Skill ${id} 已安装到 ~/.dsh/skills；新会话或重启 DSH 后可用。`);
      } catch (error) { toast(error.message, { bad: true }); if (S.data) renderAll(); }
      return;
    }
    if (action === 'plugin-install') {
      const id = button.dataset.id || '';
      button.disabled = true;
      button.textContent = '安装中…';
      try {
        const data = await api('POST', `/api/dsh/plugins/${encodeURIComponent(id)}/install`);
        toast(data.result?.restartRequired ? `插件 ${id} 已从 Git 归档安装到 profile；重启 DSH 后加载。` : `插件 ${id} 已安装或已存在。`);
      } catch (error) { toast(error.message, { bad: true }); if (S.data) renderAll(); }
      return;
    }
    if (action === 'snapshot-export') {
      button.disabled = true;
      const original = button.textContent;
      button.textContent = '导出中…';
      try {
        const data = await api('POST', '/api/dsh/profile-snapshot');
        const result = data.result || {};
        toast(`profile 配置快照已写入 corps-archive/profile-snapshot/（${(result.written || []).length} 个文件，凭据仅名单 ${result.refCount ?? 0} 条）。记得 git commit。`);
      } catch (error) {
        toast(error.message, { bad: true });
      } finally {
        button.disabled = false;
        button.textContent = original;
        await ensureLoaded(true);
      }
      return;
    }
  }

  function bind() {
    const app = $('dsh-app');
    if (!app) return;
    app.addEventListener('click', (event) => {
      const button = event.target.closest('[data-dsh-action]');
      if (!button || button.disabled) return;
      handleAction(button).catch((error) => toast(error.message || '操作失败。', { bad: true }));
    });
    $('dsh-refresh').addEventListener('click', () => ensureLoaded(true));
    $('dsh-credential-form').addEventListener('submit', saveCredential);
    $('dsh-provider-form').addEventListener('submit', saveProvider);
    $('dsh-default-form').addEventListener('submit', saveDefaultModel);
    $('dsh-mcp-form').addEventListener('submit', saveMcp);
    $('dsh-mcp-transport').addEventListener('change', setMcpTransportFields);
    $('dsh-default-provider').addEventListener('change', () => {
      $('dsh-default-model').innerHTML = modelOptionsFor($('dsh-default-provider').value, '');
    });
    $('dsh-skill-search').addEventListener('input', (event) => { S.skillQuery = event.target.value; if (S.data) renderSkills(); });
    $('dsh-plugin-search').addEventListener('input', (event) => { S.pluginQuery = event.target.value; if (S.data) renderPlugins(); });
    const corpsLive = $('corps-live');
    if (corpsLive) {
      corpsLive.addEventListener('click', (event) => {
        const button = event.target.closest('[data-dsh-action]');
        if (!button || button.disabled) return;
        handleAction(button).catch((error) => toast(error.message || '操作失败。', { bad: true }));
      });
    }
    window.addEventListener('hashchange', () => {
      if (['#dsh', '#corps'].includes(window.location.hash)) ensureLoaded();
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    bind();
    if (['#dsh', '#corps'].includes(window.location.hash)) ensureLoaded();
  });
}());
