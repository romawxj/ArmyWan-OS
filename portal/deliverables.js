/* ArmyWan · live employee deliverables (org repo + in-flight worktrees). Read-only, same-origin. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
  const S = { data: null, filter: 'all', query: '', loading: null, loaded: false, error: '', previewToken: null, returnFocus: null, expanded: new Set() };
  const TABS = [
    ['all', '全部'], ['rework', '复核未通过'], ['in-progress', '进行中'], ['unknown', '卡住 / 待识别'], ['draft', '验收前草稿'], ['done', '已通过'],
  ];
  const STATUS = {
    done: ['已验收通过', 'good'], rework: ['复核未通过 · 待返工', 'bad'],
    'in-progress': ['进行中 · 未验收', 'warn'], unknown: ['状态未识别', ''],
  };

  function fmtBytes(n) {
    if (!Number.isFinite(n)) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }
  function fmtDate(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  }
  function onDeliverablesRoute() { return window.location.hash === '#deliverables'; }
  function draftFiles(item) { return item.files.filter((file) => file.scope === 'worktree').length; }
  function matchesFilter(item) {
    if (S.filter === 'all') return true;
    if (S.filter === 'draft') return item.awaitingAcceptance;
    return item.status === S.filter;
  }
  function matchesQuery(item) {
    const q = S.query.trim().toLowerCase();
    if (!q) return true;
    return [item.caseId, item.title, item.request, item.owner, item.ownerCode, item.type, item.rawStatus, item.verdict, ...item.files.map((file) => file.relativePath)]
      .join(' ').toLowerCase().includes(q);
  }

  function renderStatus() {
    const node = $('dlv-status');
    if (!node) return;
    node.classList.remove('is-warn', 'is-error');
    const message = node.querySelector('span:last-child');
    if (S.error) {
      node.classList.add('is-error');
      message.textContent = `读取交付物失败：${S.error}`;
      return;
    }
    if (!S.data) { message.textContent = '读取组织仓库与工作树…'; return; }
    const d = S.data;
    if (!d.repoAvailable) {
      node.classList.add('is-warn');
      message.textContent = d.warnings.join(' ') || '找不到军团组织仓库。';
      return;
    }
    const worktreeText = d.worktreesAvailable ? `${d.summary.draftCases} 个任务有验收前工作树文件` : '工作树目录不可用，仅显示主仓已合并成果';
    const ledgerOnlyText = d.summary.ledgerOnly ? ` · 另有 ${d.summary.ledgerOnly} 条历史台账记录没有对应交付目录，未计入` : '';
    message.textContent = `组织仓库 ${d.orgRoot} · ${d.summary.total} 个任务 / ${d.summary.files} 份文件 · ${worktreeText}${ledgerOnlyText} · 读取于 ${fmtDate(d.generatedAt)}`;
    if (!d.worktreesAvailable) node.classList.add('is-warn');
  }

  function renderSummary() {
    const host = $('dlv-summary');
    if (!host) return;
    if (!S.data) { host.innerHTML = ''; return; }
    const s = S.data.summary;
    const pending = s.rework + s.inProgress + s.unknown;
    const cards = [
      ['总任务', s.total, '台账与交付目录', '', '个'],
      ['已验收通过', s.done, '主仓正式成果', 'is-done', '个'],
      ['待处理 / 阻塞', pending, `未通过 ${s.rework} · 进行中 ${s.inProgress} · 卡住/未知 ${s.unknown}`, pending ? 'is-urgent' : '', '个'],
      ['验收前草稿', s.draftFiles, `${s.draftCases} 个任务的工作树文件`, s.draftCases ? 'is-urgent' : '', '份'],
    ];
    host.innerHTML = cards.map(([label, value, sub, cls, unit]) => `<div class="dlv-stat ${cls}"><span class="num">${esc(value)}<small>${esc(unit)}</small></span><span class="lbl">${esc(label)}</span><span class="sub">${esc(sub)}</span></div>`).join('');
  }

  function renderTabs() {
    const host = $('dlv-tabs');
    if (!host || !S.data) return;
    host.innerHTML = TABS.map(([id, label]) => {
      const count = S.data.cases.filter((item) => {
        if (id === 'all') return true;
        if (id === 'draft') return item.awaitingAcceptance;
        return item.status === id;
      }).length;
      return `<button class="dlv-tab" type="button" data-dlv-filter="${esc(id)}" aria-pressed="${S.filter === id ? 'true' : 'false'}">${esc(label)} ${esc(count)}</button>`;
    }).join('');
  }

  function renderSources(item) {
    return item.sources.map((source) => {
      const label = source.scope === 'main' ? '主仓已合并' : '工作树草稿 · 验收前';
      return `<div class="dlv-source ${source.scope === 'worktree' ? 'worktree' : ''}">
        <span class="scope">${esc(label)}</span>
        <span class="src-main"><code>${esc(source.path)}</code><small>${esc(source.fileCount)} 份文件 · 最近修改 ${esc(fmtDate(source.modifiedAt))}</small></span>
      </div>`;
    }).join('');
  }

  function renderFiles(item) {
    const expanded = S.expanded.has(item.caseId);
    const previewLimit = 16;
    const visibleFiles = expanded ? item.files : item.files.slice(0, previewLimit);
    const more = item.files.length > previewLimit ? `<div class="dlv-more-row"><button class="dlv-mini" type="button" data-dlv-expand="${esc(item.caseId)}">${expanded ? '收起文件列表' : `展开全部 ${esc(item.files.length)} 份文件（还有 ${esc(item.files.length - previewLimit)} 份）`}</button><small>图片、视频、模型等文件只显示路径，可复制到本地目录打开。</small></div>` : '';
    return `<div class="dlv-files">${visibleFiles.map((file) => {
      const source = item.sources.find((s) => s.scope === file.scope);
      const absolute = source ? `${source.path}\\${file.relativePath.split('/').join('\\')}` : file.relativePath;
      const allowPreview = file.previewable && file.token;
      return `<div class="dlv-file">
        <span class="dlv-file-main">
          <span class="dlv-file-name">${esc(file.relativePath)}</span>
          <span class="dlv-file-info">${file.scope === 'worktree' ? '草稿 · ' : ''}${esc(fmtBytes(file.bytes))} · ${esc(fmtDate(file.modifiedAt))}</span>
        </span>
        <span class="dlv-file-actions">
          ${allowPreview ? `<button class="dlv-mini" type="button" data-dlv-preview="${esc(file.token)}" data-dlv-name="${esc(file.name)}">查看</button>` : ''}
          <button class="dlv-mini" type="button" data-dlv-copy="${esc(absolute)}">复制路径</button>
        </span>
      </div>`;
    }).join('')}</div>${more}`;
  }

  function renderCard(item) {
    const status = STATUS[item.status] || STATUS.unknown;
    const verdictFail = item.verdict && item.verdict.includes('不通过');
    const classNames = ['panel', 'dlv-card', item.status === 'rework' ? 'is-rework' : '', item.awaitingAcceptance ? 'is-draft' : ''].filter(Boolean).join(' ');
    const badgeDraft = item.awaitingAcceptance ? `<span class="dlv-badge warn">验收前草稿 · ${esc(draftFiles(item))} 份</span>` : '';
    return `<article class="${classNames}">
      <div class="dlv-card-head">
        <div><p class="dlv-case-id">${esc(item.caseId)}${item.ledgerMatched === false ? ' · 台账未登记' : ''}</p><h3>${esc(item.title)}</h3></div>
        <div class="dlv-badges"><span class="dlv-badge ${esc(status[1])}">${esc(item.statusLabel || status[0])}</span>${badgeDraft}${verdictFail ? '<span class="dlv-badge bad">验收不通过 · 不可当作正式成果</span>' : ''}</div>
      </div>
      ${item.request ? `<p class="dlv-request">${esc(item.request)}</p>` : ''}
      <div class="dlv-meta"><span><strong>负责人</strong>${esc(item.ownerName)}${item.ownerCode ? ` <code>${esc(item.ownerCode)}</code>` : ''}</span><span><strong>截止</strong>${esc(item.deadline)}</span><span><strong>类型</strong>${esc(item.type)}</span>${item.rawStatus && item.rawStatus !== '—' && item.rawStatus !== item.statusLabel ? `<span><strong>台账状态</strong>${esc(item.rawStatus)}</span>` : ''}${item.productsRef ? `<span><strong>产物登记</strong><code>${esc(item.productsRef)}</code></span>` : ''}</div>
      ${item.verdict && item.verdict !== '—' ? `<p class="dlv-request"><strong style="font-weight:600">验收结论：</strong>${esc(item.verdict)}</p>` : ''}
      <div class="dlv-sources">${renderSources(item)}</div>
      ${(item.warnings || []).map((w) => `<p class="dlv-warning">${esc(w)}</p>`).join('')}
      ${item.files.length ? renderFiles(item) : '<div class="dlv-empty" style="padding:0 21px 19px;text-align:left">还没有生成交付文件；台账状态如上，不把“已派单”当作“已交付”。</div>'}
    </article>`;
  }

  function renderList() {
    const host = $('dlv-list');
    if (!host) return;
    if (S.error) { host.innerHTML = `<div class="panel dlv-empty">${esc(S.error)}</div>`; return; }
    if (!S.data) { host.innerHTML = '<div class="panel dlv-empty">正在读取交付物…</div>'; return; }
    const rows = S.data.cases.filter((item) => matchesFilter(item) && matchesQuery(item));
    host.innerHTML = rows.length ? rows.map(renderCard).join('') : '<div class="panel dlv-empty">没有符合筛选条件的交付物。清空搜索或切到“全部”再试。</div>';
  }

  function renderAll() { renderStatus(); renderSummary(); renderTabs(); renderList(); }

  async function load(force = false) {
    if (S.loading) return S.loading;
    if (S.loaded && !force) return;
    S.error = '';
    if (!S.data) renderAll();
    S.loading = (async () => {
      try {
        const response = await fetch('/api/deliverables', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
        let data = null;
        try { data = await response.json(); } catch { /* shown below */ }
        if (!response.ok || !data?.ok) throw new Error(data?.error?.message || `请求失败（HTTP ${response.status}）`);
        S.data = data.state;
        S.loaded = true;
        renderAll();
      } catch (error) {
        S.error = error.message || '无法读取交付物。';
        S.loaded = false;
        renderAll();
      } finally { S.loading = null; }
    })();
    return S.loading;
  }

  async function copyPath(value, button) {
    let ok = false;
    try { await navigator.clipboard.writeText(value); ok = true; } catch { /* fallback */ }
    if (!ok) {
      try {
        const area = document.createElement('textarea');
        area.value = value; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
        document.body.appendChild(area); area.select(); ok = document.execCommand('copy'); area.remove();
      } catch { ok = false; }
    }
    const old = button.textContent;
    button.textContent = ok ? '已复制' : '复制失败';
    window.setTimeout(() => { if (button.isConnected) button.textContent = old; }, 1600);
  }

  function closePreview() {
    const modal = $('dlv-preview');
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    S.previewToken = null;
    $('dlv-preview-text').textContent = '';
    if (S.returnFocus && S.returnFocus.isConnected) S.returnFocus.focus();
    S.returnFocus = null;
  }

  async function openPreview(token, name, trigger) {
    S.previewToken = token;
    S.returnFocus = trigger || document.activeElement;
    $('dlv-preview-title').textContent = name || '交付物预览';
    $('dlv-preview-meta').textContent = '只读纯文本预览 · 不会执行文件里的脚本';
    $('dlv-preview-text').textContent = '正在读取…';
    $('dlv-preview').hidden = false;
    $('dlv-preview-close').focus();
    try {
      const response = await fetch(`/api/deliverables/file?token=${encodeURIComponent(token)}`, { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
      let data = null;
      try { data = await response.json(); } catch { /* shown below */ }
      if (!response.ok || !data?.ok) throw new Error(data?.error?.message || `读取失败（HTTP ${response.status}）`);
      if (S.previewToken !== token) return;
      const file = data.result;
      $('dlv-preview-title').textContent = file.name;
      $('dlv-preview-meta').textContent = `${fmtBytes(file.bytes)} · 修改于 ${fmtDate(file.modifiedAt)} · 只读纯文本预览`;
      $('dlv-preview-text').textContent = file.text || '（空文件）';
    } catch (error) {
      if (S.previewToken !== token) return;
      $('dlv-preview-meta').textContent = '读取失败';
      $('dlv-preview-text').textContent = error.message || '无法读取该文件。';
    }
  }

  function bind() {
    $('dlv-tabs').addEventListener('click', (event) => {
      const button = event.target.closest('[data-dlv-filter]');
      if (!button) return;
      S.filter = button.dataset.dlvFilter;
      renderTabs(); renderList();
    });
    $('dlv-query').addEventListener('input', (event) => { S.query = event.target.value; renderList(); });
    $('dlv-refresh').addEventListener('click', () => load(true));
    $('dlv-list').addEventListener('click', async (event) => {
      const expand = event.target.closest('[data-dlv-expand]');
      if (expand) {
        const id = expand.dataset.dlvExpand;
        if (S.expanded.has(id)) S.expanded.delete(id); else S.expanded.add(id);
        renderList();
        return;
      }
      const preview = event.target.closest('[data-dlv-preview]');
      if (preview) { await openPreview(preview.dataset.dlvPreview, preview.dataset.dlvName, preview); return; }
      const copy = event.target.closest('[data-dlv-copy]');
      if (copy) await copyPath(copy.dataset.dlvCopy, copy);
    });
    $('dlv-preview-close').addEventListener('click', closePreview);
    $('dlv-preview').addEventListener('click', (event) => { if (event.target === $('dlv-preview')) closePreview(); });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closePreview(); });
    window.addEventListener('hashchange', () => { if (onDeliverablesRoute()) load(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { bind(); if (onDeliverablesRoute()) load(); });
  else { bind(); if (onDeliverablesRoute()) load(); }
}());
