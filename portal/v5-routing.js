/* ArmyWan-OS v5 — 「模型与配额」 view client (vanilla JS, same-origin only).
 * Hash route: #routing. Talks only to GET /api/v5/routing/state and POST /api/v5/routing/{draft,confirm,budgets,trial}.
 * Owned by task-17. No key input exists on this page; key status is boolean/status only. */
(function () {
  'use strict';

  const API = '/api/v5/routing';
  const RS = {
    routing: null, loading: null, error: null, flash: null, busy: false,
    lastTrial: null, trialError: null, confirmError: null,
  };
  const TIER_LABEL = {
    cheap: '快档 · cheap', strong: '强档 · strong', vision: '视觉 · vision',
    media_image: '图像生成 · media_image', media_video: '视频生成 · media_video',
    media_speech: '语音生成 · media_speech', deterministic: '确定性 · deterministic',
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function badge(text, tone) { return `<span class="v5-badge ${tone || 'plain'}">${esc(text)}</span>`; }
  function mono(value) { return `<code class="rt-mono">${esc(value == null ? '—' : value)}</code>`; }
  function fmtDT(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function sha(value) { return value ? String(value).slice(0, 12) : '—'; }
  function money(n) {
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '—';
    return `¥${Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  }
  function tierName(id) { return TIER_LABEL[id] || id; }
  function bindingBadge(status, verified) {
    if (verified) return badge(`已验证 · ${status || 'VERIFIED'}`, 'good');
    return badge(`未验证 · ${status || 'UNVALIDATED'}`, 'bad');
  }
  function modelLabel(m) { return `${m.id} · ${m.provider || '—'}${m.unvalidated ? ' · 未验证' : ' · 已验证'}`; }
  function fallbackText(arr) { return Array.isArray(arr) && arr.length ? arr.join(' , ') : '（无）'; }

  /* ------------------------------------------------------------------ */
  /* network                                                             */
  /* ------------------------------------------------------------------ */

  async function load() {
    if (RS.loading) return RS.loading;
    RS.loading = (async () => {
      try {
        const res = await fetch(`${API}/state`, { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
        let payload = null;
        try { payload = await res.json(); } catch { /* handled below */ }
        if (!res.ok || !payload || payload.ok === false) {
          throw new Error(payload?.error?.message || `读取模型与配额状态失败（HTTP ${res.status}）`);
        }
        RS.routing = payload.routing;
        RS.error = null;
        return payload.routing;
      } catch (err) {
        RS.error = err && err.message ? err.message : String(err);
        throw err;
      } finally {
        RS.loading = null;
      }
    })();
    return RS.loading;
  }

  async function write(path, body) {
    const token = (window.ArmyWanV5 && window.ArmyWanV5.state && window.ArmyWanV5.state.csrfToken) || '';
    let res;
    try {
      res = await fetch(`${API}${path}`, {
        method: 'POST', credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Armywan-CSRF': token },
        body: JSON.stringify(body || {}),
      });
    } catch {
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

  function rerender() {
    if (window.ArmyWanV5 && typeof window.ArmyWanV5.rerender === 'function') { window.ArmyWanV5.rerender(); return; }
    const root = document.getElementById('view-routing');
    if (root) render(root);
  }

  /* ------------------------------------------------------------------ */
  /* small html                                                          */
  /* ------------------------------------------------------------------ */

  function flashHtml() {
    const f = RS.flash;
    if (!f) return '';
    const kind = f.kind || 'info';
    const ico = kind === 'bad' ? '✕' : kind === 'warn' ? '!' : kind === 'good' ? '✓' : 'i';
    return `<div class="v5-banner ${esc(kind)}" role="status"><span class="v5-banner-ico" aria-hidden="true">${ico}</span><div class="v5-grow"><p>${esc(f.text)}</p></div><button class="v5-btn ghost small" type="button" data-routing-action="dismiss-flash">知道了</button></div>`;
  }
  function formError() { return '<p class="v5-form-error" data-rt-error role="alert" hidden></p>'; }
  function setFormError(form, msg) {
    const el = form.querySelector('[data-rt-error]');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  /* ------------------------------------------------------------------ */
  /* sections                                                            */
  /* ------------------------------------------------------------------ */

  function headHtml(r) {
    const reg = r.registry;
    const missing = [];
    if (r.runners && r.runners.rebuild && !r.runners.rebuild.present) missing.push(`重建 CLI 尚未就绪：${r.runners.rebuild.path}`);
    if (r.runners && r.runners.trial && !r.runners.trial.present) missing.push(`试跑 CLI 尚未就绪：${r.runners.trial.path}`);
    return `<header class="rt-head">
      <p class="v5-kicker">V5 · ROUTING &amp; BUDGET</p>
      <h1>模型与配额</h1>
      <p class="v5-lead">按层级挑选主用与备用模型：先存草稿（不写注册表），再凭审批回执确认。确认会原子写回 <code class="rt-mono">model-registry.yaml</code>，重建 DSH presets，并核对 registry ↔ presets ↔ roster 三处一致。预算改动即时写入注册表；试跑经过预算门。</p>
      <div class="v5-row rt-meta">
        ${badge(`registry v${reg.registry_version == null ? '?' : reg.registry_version}`, 'info')}
        <span class="v5-small v5-muted">sha256</span> ${mono(`${sha(reg.sha256)}…`)}
        <span class="v5-small v5-muted">生成于 ${esc(fmtDT(reg.generated_at))}</span>
        <button class="v5-btn ghost small" type="button" data-routing-action="refresh">重新读取</button>
      </div>
      ${missing.length ? `<div class="v5-banner warn" role="status"><span class="v5-banner-ico" aria-hidden="true">!</span><div class="v5-grow"><p>${missing.map(esc).join('；')}。相关按钮会报告可操作的错误，不会伪造成功。</p></div></div>` : ''}
    </header>`;
  }

  function consistencyHtml(r) {
    const c = r.consistency;
    const okTone = (ok) => (ok ? 'good' : 'bad');
    const cards = [
      ['registry', '模型注册表（registry 内部）', c.registry && c.registry.ok,
        c.registry ? `${c.registry.segments_checked} 个路由段跟随 tiers；${c.registry.tiers_checked} 个层级通过能力/准入检查` : ''],
      ['presets', 'DSH presets', c.presets && c.presets.ok,
        c.presets && c.presets.error ? (c.presets.message || c.presets.error) : `${c.presets ? c.presets.count_actual : 0}/${c.presets ? c.presets.count_expected : 0} 个预设的 warrior-router 配置与 registry 一致`],
      ['roster', 'roster 名单', c.roster && c.roster.ok,
        c.roster && c.roster.error ? (c.roster.message || c.roster.error) : `${c.roster ? c.roster.rows_checked : 0}/${c.roster ? c.roster.rows_expected : 0} 条岗位的默认模型与 routing 一致`],
    ];
    const problems = Array.isArray(c.problems) ? c.problems : [];
    const problemHtml = problems.length ? `<details class="rt-details" ${c.ok ? '' : 'open'}><summary>问题清单（${c.problem_count} 项${c.problems_truncated ? '，仅显示前 20 项' : ''}）</summary><ul class="rt-problems">${problems.map((p) => `<li><code class="rt-mono">${esc(p.where || '')}</code> ${esc(p.code || '')}${p.preset ? ` · 预设 <code class="rt-mono">${esc(p.preset)}</code>` : ''}${p.row ? ` · 行 <code class="rt-mono">${esc(p.row)}</code>` : ''}${p.segment ? ` · 段 <code class="rt-mono">${esc(p.segment)}</code>` : ''}${p.message ? ` — ${esc(p.message)}` : ''}${p.expected !== undefined && p.expected !== null ? `（期望 ${esc(typeof p.expected === 'string' ? p.expected : JSON.stringify(p.expected))}，实际 ${esc(p.actual === undefined ? '—' : typeof p.actual === 'string' ? p.actual : JSON.stringify(p.actual))}）` : ''}</li>`).join('')}</ul></details>` : '';
    return `<section class="v5-panel ${c.ok ? 'ok' : 'bad'}" aria-labelledby="rt-consistency-title">
      ${panelHead('CONSISTENCY', '三处模型一致性', esc(c.summary || ''), badge(c.ok ? '一致 CONSISTENT' : '不一致 MISMATCH', okTone(c.ok)))}
      <div class="rt-cons-grid" id="rt-consistency-title">
        ${cards.map(([, name, ok, detail]) => `<div class="rt-cons-card ${ok ? 'ok' : 'bad'}">
          <div class="rt-cons-top"><span class="rt-cons-dot" aria-hidden="true">${ok ? '✓' : '✕'}</span><strong>${esc(name)}</strong>${badge(ok ? '一致' : '不一致', okTone(ok))}</div>
          <p class="v5-small v5-muted">${esc(detail || '')}</p>
        </div>`).join('')}
      </div>
      <p class="v5-small v5-muted rt-note">检查时间 ${esc(fmtDT(c.checked_at))} · registry sha ${mono(`${sha(c.registry_sha256)}…`)}。重建失败或任一处不一致都会如实显示，不会算作成功。</p>
      ${problemHtml}
    </section>`;
  }

  function panelHead(kicker, title, sub, extra) {
    return `<div class="v5-panel-head"><div><p class="v5-kicker">${esc(kicker)}</p><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${extra || ''}</div>`;
  }

  function eligibleModels(r, t) {
    const byId = {};
    for (const m of r.models || []) byId[m.id] = m;
    return (t.eligible || []).map((id) => byId[id]).filter(Boolean);
  }

  function tierEditor(r, t) {
    const d = r.draft;
    const after = d.exists ? d.after[t.id] : null;
    const primary = after ? after.primary : (t.primary == null ? '' : t.primary);
    const fallback = after ? after.fallback : (t.fallback || []);
    const candidates = eligibleModels(r, t);
    const primaryOptions = candidates.map((m) => `<option value="${esc(m.id)}" ${m.id === primary ? 'selected' : ''}>${esc(m.id)} — ${esc(m.provider || '—')}${m.unvalidated ? ' · 未验证 UNVALIDATED' : ' · 已验证'}</option>`).join('');
    const fallbackBoxes = candidates.map((m) => `<label class="v5-check rt-fb">
        <input type="checkbox" data-rt-fallback="${esc(t.id)}" value="${esc(m.id)}" ${fallback.includes(m.id) ? 'checked' : ''} ${m.id === primary ? 'disabled' : ''}>
        <span><code class="rt-mono">${esc(m.id)}</code> ${bindingBadge(m.binding_status, m.verified)} <span class="v5-small v5-muted">${esc((m.capabilities || []).join(', ') || '—')}</span></span>
      </label>`).join('');
    const declared = candidates.some((m) => m.unvalidated) ? `<p class="rt-inline-warn v5-small">${badge('候选含未验证模型', 'bad')} 未验证（UNVALIDATED）只可在草稿里预配置，<strong>不等于可用或已验证</strong>；不会因此获得派发资格。</p>` : '';
    return `<fieldset class="rt-tier" data-rt-tier="${esc(t.id)}">
      <legend><span class="rt-tier-name">${esc(tierName(t.id))}</span> <span class="v5-small v5-muted">${esc(t.purpose || '')}</span></legend>
      <div class="rt-tier-grid">
        <label class="v5-field"><span class="v5-label">主模型 primary（只能从 eligible 选）</span>
          <select class="v5-select" data-rt-primary="${esc(t.id)}" aria-label="${esc(t.id)} 主模型">${primaryOptions}</select>
        </label>
        <div class="v5-field"><span class="v5-label">备选 fallback（可多选；按候选顺序生效；不能与主模型相同）</span>
          <div class="rt-fb-list">${fallbackBoxes || '<span class="v5-small v5-muted">无候选模型</span>'}</div>
        </div>
      </div>
      <p class="v5-small v5-muted">要求能力 requires：${esc((t.requires || []).join(', ') || '无')} · 当前主备：${mono(t.primary == null ? '（空）' : t.primary)} / fallback ${mono(fallbackText(t.fallback))}</p>
      ${declared}
    </fieldset>`;
  }

  function draftEditorHtml(r) {
    const editable = (r.tiers || []).filter((t) => t.editable);
    const readonly = (r.tiers || []).filter((t) => !t.editable);
    const d = r.draft;
    const editableHtml = editable.length
      ? `<form data-routing-form="draft" class="v5-stack" novalidate>
          <p class="v5-small v5-muted">保存草稿只写 <code class="rt-mono">var/v5/routing-draft.json</code>，<strong>不会改注册表</strong>。草稿与 registry 绑定；若 registry 之后有变，确认会被拒绝并要求重新保存。</p>
          <div class="v5-banner warn" role="note"><span class="v5-banner-ico" aria-hidden="true">!</span><div class="v5-grow"><p><strong>当前注册表里所有模型均为未验证（UNVALIDATED / NOT_CONFIRMED）。</strong> 未验证模型在这里只是候选，不会被标成已验证；预算门也按未确认成本处理。</p></div></div>
          ${editable.map((t) => tierEditor(r, t)).join('')}
          <div class="v5-form-row">
            <label class="v5-field"><span class="v5-label">草稿备注（可选，不进入审计；审计用确认时的 note）</span><input class="v5-input" name="note" maxlength="500" placeholder="例如：把 strong 的 fallback 改为 deepseek flash"></label>
          </div>
          <input type="hidden" name="expected_revision" value="${d.exists ? d.revision : 0}">
          <div class="v5-row">
            <button class="v5-btn primary" type="submit">保存草稿（不写注册表）</button>
            ${d.exists ? `<span class="v5-small v5-muted">当前草稿 revision ${d.revision} · 保存于 ${esc(fmtDT(d.updated_at))} · ${esc(d.updated_by || '—')}</span>` : '<span class="v5-small v5-muted">当前尚无草稿。</span>'}
          </div>
          ${formError()}
        </form>`
      : '<p class="v5-lead">注册表里没有可编辑的层级。</p>';
    const roHtml = readonly.length
      ? `<details class="rt-details rt-ro-tiers"><summary>不可在 Portal 编辑的层级（${readonly.length}）</summary><ul class="rt-ro-list">${readonly.map((t) => `<li><code class="rt-mono">${esc(t.id)}</code> ${badge('不选模型 / 无准入模型', 'plain')} <span class="v5-small v5-muted">${esc(t.note || t.purpose || '')}</span></li>`).join('')}</ul></details>`
      : '';
    return `<section class="v5-panel" aria-labelledby="rt-tiers-title">
      ${panelHead('STEP 1 · DRAFT', '① 层级主备草稿', '为每个可编辑层级选主模型与备选；保存后进入待确认草稿。', '<span class="v5-small v5-muted" id="rt-tiers-title">写前校验：eligible · 能力 requires · fallback 去重 · 不能等于 primary</span>')}
      ${editableHtml}
      ${roHtml}
    </section>`;
  }

  function diffRows(r) {
    const d = r.draft;
    if (!d.exists) return '';
    const rows = Object.keys(d.after || {}).map((tierId) => {
      const b = d.before[tierId] || {};
      const a = d.after[tierId] || {};
      return `<tr>
        <td><code class="rt-mono">${esc(tierId)}</code></td>
        <td><span class="rt-was">${esc(b.primary == null ? '（空）' : b.primary)}</span> <span class="rt-arrow" aria-hidden="true">→</span> <strong>${esc(a.primary == null ? '（空）' : a.primary)}</strong></td>
        <td><span class="rt-was">${esc(fallbackText(b.fallback))}</span> <span class="rt-arrow" aria-hidden="true">→</span> <strong>${esc(fallbackText(a.fallback))}</strong></td>
      </tr>`;
    }).join('');
    return `<div class="v5-table-wrap"><table class="v5-table rt-table">
      <thead><tr><th>层级</th><th>主模型 before → after</th><th>fallback before → after</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3" class="v5-muted">（无差异）</td></tr>'}</tbody>
    </table></div>`;
  }

  function draftPanelHtml(r) {
    const d = r.draft;
    if (!d.exists) {
      return `<section class="v5-panel flat" aria-labelledby="rt-confirm-title">
        ${panelHead('STEP 2 · CONFIRM', '② 待确认草稿 · 审批回执', '还没有待确认草稿。先在上方修改并保存草稿。')}
        <div class="v5-empty" id="rt-confirm-title">尚无待确认草稿 —— 确认步骤需要先保存草稿。</div>
      </section>`;
    }
    const affected = (r.segments || []).filter((s) => Object.prototype.hasOwnProperty.call(d.changes || {}, s.tier));
    const affectedHtml = affected.length
      ? `<p class="v5-small v5-muted">确认时这些路由段会跟随所属层级重写 primary / fallback / allow_fallback（保留 fallback_policy 与 tier_override_reason）：${affected.map((s) => `<code class="rt-mono">${esc(s.id)}</code>`).join(' ')}</p>`
      : '';
    const staleBanner = d.stale
      ? `<div class="v5-banner bad" role="alert"><span class="v5-banner-ico" aria-hidden="true">✕</span><div class="v5-grow"><p><strong>草稿已过期：</strong> 注册表在保存草稿后发生了变化（草稿基线 sha ${mono(sha(d.base_registry_sha256))} ≠ 当前 ${mono(sha(r.registry.sha256))}）。请回到上方重新保存草稿，再确认最新差异。</p></div></div>`
      : '';
    return `<section class="v5-panel ${d.stale ? 'bad' : ''}" aria-labelledby="rt-confirm-title">
      ${panelHead('STEP 2 · CONFIRM', '② 待确认草稿 · 审批回执', `待确认草稿 revision ${d.revision} · 保存于 ${esc(fmtDT(d.updated_at))} · ${esc(d.updated_by || '—')}${d.note ? ` · 备注：${esc(d.note)}` : ''}`,
        `<div class="v5-row">${badge(d.stale ? '草稿过期，需重存' : `待确认 · ${Object.keys(d.changes || {}).length} 个层级`, d.stale ? 'bad' : 'warn')}<button class="v5-btn ghost small" type="button" data-routing-action="discard-draft">放弃草稿</button></div>`)}
      <div id="rt-confirm-title" class="v5-stack">
        ${staleBanner}
        <h3>变更前后（before → after）</h3>
        ${diffRows(r)}
        ${affectedHtml}
        <form data-routing-form="confirm" class="v5-stack">
          <input type="hidden" name="expected_revision" value="${d.revision}">
          <label class="v5-field"><span class="v5-label">审批回执号 approval_receipt（必填，非空）</span>
            <input class="v5-input" name="approval_receipt" type="text" required maxlength="200" autocomplete="off" spellcheck="false" placeholder="例如 AP-2027-0101-01 —— 来自审批记录；仅作为审计字段保存，不是密钥">
          </label>
          <label class="v5-field"><span class="v5-label">确认备注 note（可选）</span><input class="v5-input" name="note" maxlength="500" placeholder="审批上下文 / 变更原因"></label>
          <div class="v5-row">
            <button class="v5-btn primary" type="submit" ${d.stale ? 'disabled' : ''}>确认并写入注册表</button>
            <span class="v5-small v5-muted">确认会：校验回执 → 原子写 registry → 记录审计（who / when / before / after / receipt）→ 调重建 CLI → 三方一致性检查。重建失败不会算成功。</span>
          </div>
          ${formError()}
        </form>
      </div>
    </section>`;
  }

  function confirmationHtml(r) {
    const c = r.last_confirmation || (RS.confirmError && RS.confirmError.confirmation) || null;
    if (!c) return '';
    const rebuildOk = Boolean(c.rebuild && c.rebuild.ok);
    const consOk = Boolean(c.consistency && c.consistency.ok);
    const tone = rebuildOk && consOk ? 'good' : 'bad';
    const before = (c.before && c.before.tiers) || {};
    const after = (c.after && c.after.tiers) || {};
    const rows = Object.keys(after).map((tierId) => `<tr><td><code class="rt-mono">${esc(tierId)}</code></td><td><span class="rt-was">${esc(before[tierId] ? (before[tierId].primary == null ? '（空）' : before[tierId].primary) : '—')}</span> <span class="rt-arrow" aria-hidden="true">→</span> <strong>${esc(after[tierId].primary == null ? '（空）' : after[tierId].primary)}</strong></td><td><span class="rt-was">${esc(before[tierId] ? fallbackText(before[tierId].fallback) : '—')}</span> <span class="rt-arrow" aria-hidden="true">→</span> <strong>${esc(fallbackText(after[tierId].fallback))}</strong></td></tr>`).join('');
    const segsBefore = (c.before && c.before.segments) || {};
    const segsAfter = (c.after && c.after.segments) || {};
    const segRows = Object.keys(segsAfter).map((id) => `<tr><td><code class="rt-mono">${esc(id)}</code></td><td><span class="rt-was">${esc(segsBefore[id] ? (segsBefore[id].primary == null ? '（空）' : segsBefore[id].primary) : '—')}</span> <span class="rt-arrow" aria-hidden="true">→</span> <strong>${esc(segsAfter[id].primary == null ? '（空）' : segsAfter[id].primary)}</strong></td><td><span class="rt-was">${esc(segsBefore[id] ? fallbackText(segsBefore[id].fallback) : '—')}</span> <span class="rt-arrow" aria-hidden="true">→</span> <strong>${esc(fallbackText(segsAfter[id].fallback))}</strong></td></tr>`).join('');
    return `<section class="v5-panel ${tone === 'good' ? 'ok' : 'bad'}" aria-labelledby="rt-last-title">
      ${panelHead('LAST CONFIRMATION', '最近一次确认与重建结果', `审批 ID ${esc(c.id || '—')} · ${esc(fmtDT(c.at))} · 操作人 ${esc(c.who || '—')}`,
        `<div class="v5-row">${badge(rebuildOk ? '重建成功' : '重建失败', rebuildOk ? 'good' : 'bad')}${badge(consOk ? '三处一致' : '一致性未通过', consOk ? 'good' : 'bad')}</div>`)}
      <div id="rt-last-title" class="v5-stack">
        ${!rebuildOk ? `<div class="v5-banner bad" role="alert"><span class="v5-banner-ico" aria-hidden="true">✕</span><div class="v5-grow"><p><strong>重建失败，不能视为成功。</strong> ${esc(c.rebuild && c.rebuild.message ? c.rebuild.message : '重建 CLI 未成功执行；注册表已写入，但 DSH presets / roster 未确认更新。')}</p></div></div>` : ''}
        ${!consOk ? `<div class="v5-banner warn" role="status"><span class="v5-banner-ico" aria-hidden="true">!</span><div class="v5-grow"><p><strong>一致性检查未通过：</strong> ${esc((c.consistency && c.consistency.summary) || '请查看上方一致性面板的问题清单。')}</p></div></div>` : ''}
        <div class="v5-kv">
          <div class="v5-kv-cell"><div class="k">审批回执号 approval_receipt</div><div class="v">${mono(c.approval_receipt || '—')}</div></div>
          <div class="v5-kv-cell"><div class="k">操作人 who / 时间</div><div class="v">${esc(c.who || '—')}</div><div class="s">${esc(fmtDT(c.at))}</div></div>
          <div class="v5-kv-cell"><div class="k">registry 写入 sha256</div><div class="v">${mono(sha(c.before_sha256))} → ${mono(sha(c.after_sha256))}</div><div class="s">${esc(c.registry_path || 'integrations/dsh-settings/model-registry.yaml')}</div></div>
          <div class="v5-kv-cell"><div class="k">重建 CLI</div><div class="v">${rebuildOk ? 'exit 0 · ok' : `失败 · exit ${esc(c.rebuild && c.rebuild.exit_code != null ? c.rebuild.exit_code : '—')}`}</div><div class="s">${esc(c.rebuild && c.rebuild.duration_ms != null ? `${c.rebuild.duration_ms} ms` : '')}${c.rebuild && c.rebuild.error ? ` · ${esc(c.rebuild.error)}` : ''}</div></div>
        </div>
        ${c.note ? `<p class="v5-small"><span class="v5-muted">note：</span>${esc(c.note)}</p>` : ''}
        <h3>层级变更（before → after）</h3>
        <div class="v5-table-wrap"><table class="v5-table rt-table"><thead><tr><th>层级</th><th>主模型</th><th>fallback</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="v5-muted">（无）</td></tr>'}</tbody></table></div>
        ${segRows ? `<h3>跟随重写的路由段（${Object.keys(segsAfter).length} 个）</h3><div class="v5-table-wrap"><table class="v5-table rt-table"><thead><tr><th>路由段</th><th>主模型</th><th>fallback</th></tr></thead><tbody>${segRows}</tbody></table></div>` : ''}
        ${c.consistency ? `<p class="v5-small v5-muted">一致性：${esc(c.consistency.summary || '')}（registry ${c.consistency.registry_ok ? '✓' : '✕'} · presets ${c.consistency.presets_ok ? '✓' : '✕'} · roster ${c.consistency.roster_ok ? '✓' : '✕'}）</p>` : ''}
      </div>
    </section>`;
  }

  function budgetsHtml(r) {
    const b = r.budgets || {};
    return `<section class="v5-panel" aria-labelledby="rt-budget-title">
      ${panelHead('BUDGETS', '预算与配额上限', '保存后立即写入注册表 budgets，并追加一条 budget_change 审计。字段来自 registry 当前值。', badge(`currency ${b.currency || 'CNY'}`, 'info'))}
      <form data-routing-form="budgets" class="v5-stack" id="rt-budget-title" novalidate>
        <div class="rt-budget-grid">
          <div class="rt-budget-box">
            <label class="v5-field"><span class="v5-label">每单上限 per_task_cap（${esc(b.currency || 'CNY')}）</span>
              <input class="v5-input" type="number" name="per_task_cap" min="0" max="1000000" step="0.01" value="${esc(b.per_task_cap)}">
            </label>
            <label class="v5-check"><input type="checkbox" name="per_task_cap_enabled" ${b.per_task_cap_enabled ? 'checked' : ''}><span>启用每单上限（开启时上限必须 &gt; 0）</span></label>
            <p class="v5-small v5-muted">默认每任务花费上限。付费调用时要求：上限启用且 &gt; 0、cost_status=CONFIRMED、allow_paid=true。</p>
          </div>
          <div class="rt-budget-box">
            <label class="v5-field"><span class="v5-label">单次生成上限 per_generation_cap（${esc(b.currency || 'CNY')}）</span>
              <input class="v5-input" type="number" name="per_generation_cap" min="0" max="1000000" step="0.01" value="${esc(b.per_generation_cap)}">
            </label>
            <label class="v5-check"><input type="checkbox" name="per_generation_cap_enabled" ${b.per_generation_cap_enabled ? 'checked' : ''}><span>启用单次生成上限（视频 / 图像等按次生成；必须 &gt; 0）</span></label>
            <p class="v5-small v5-muted">媒体生成类模型的付费门使用该上限；即使全部放行，Portal 试跑也不会自动发起付费媒体调用。</p>
          </div>
          <div class="rt-budget-box">
            <label class="v5-field"><span class="v5-label">强配额告警阈值 strong_quota_warning_percent（%）</span>
              <input class="v5-input" type="number" name="strong_quota_warning_percent" min="1" max="100" step="1" value="${esc(b.strong_quota_warning_percent)}">
            </label>
            <p class="v5-small v5-muted">配额用到该百分比时应出现强提醒（1–100 的整数）。当前配额用量与计费形态均未确认，界面不会伪造已用量进度。</p>
          </div>
        </div>
        <div class="rt-budget-paid">
          <label class="v5-check"><input type="checkbox" name="allow_paid" ${b.allow_paid ? 'checked' : ''}><span><strong>允许按次付费 allow_paid</strong>（当前：${b.allow_paid ? '开启' : '关闭'}）。默认关闭；从关闭改为开启时必须同时填写审批回执号，并写入 budget_change 审计。即使开启，也只有 cost_status=CONFIRMED、上限已启用且试跑带确认标志时才放行。</span></label>
          <label class="v5-field"><span class="v5-label">开启付费时的审批回执号 approval_receipt（由关闭→开启时必填）</span>
            <input class="v5-input" name="approval_receipt" type="text" maxlength="200" autocomplete="off" spellcheck="false" placeholder="仅开启 allow_paid 时需要；不是密钥">
          </label>
        </div>
        <div class="v5-kv">
          <div class="v5-kv-cell"><div class="k">unknown_cost_policy（只读）</div><div class="v">${esc(b.unknown_cost_policy || '—')}</div></div>
          <div class="v5-kv-cell"><div class="k">over_cap_action（只读）</div><div class="v">${esc(b.over_cap_action || '—')}</div></div>
          <div class="v5-kv-cell"><div class="k">最近保存</div><div class="v">${esc(fmtDT(b.updated_at))}</div><div class="s">${esc(b.updated_by || '—')}</div></div>
        </div>
        <p class="v5-small v5-muted">${esc(b.paid_gate_reason || '')}</p>
        <div class="v5-row"><button class="v5-btn primary" type="submit">保存预算（立即写入注册表）</button><span class="v5-small v5-muted">保存即写入 registry budgets，无需重建；会刷新 registry sha（草稿若存在会提示过期）。</span></div>
        ${formError()}
      </form>
    </section>`;
  }

  function gateText(g) {
    if (!g) return '—';
    return g.allowed ? `放行（${g.paid ? '付费门已通过' : '非付费小文本 · 成本已确认'}）` : `拦截（${(g.reasons || []).join(', ') || g.reason}）`;
  }

  function trialResultHtml(t) {
    if (!t) return '';
    const tone = t.status === 'completed' ? 'good' : t.status === 'blocked' ? 'warn' : 'bad';
    const label = ({ completed: '试跑成功（真实调用已完成）', blocked: '预算门拦截 · 未调用', failed: '试跑失败', invalid_request: '请求无效' })[t.status] || t.status;
    const evidence = t.evidence_path
      ? `${mono(t.evidence_path)} ${t.evidence_exists ? badge('证据文件存在', 'good') : badge('证据文件未找到', 'warn')}`
      : '<span class="v5-muted">无（未发起调用或被拦截）</span>';
    const gate = t.gate || {};
    return `<div class="rt-trial-result ${tone}" role="status">
      <div class="v5-row">${badge(label, tone)}<code class="rt-mono">${esc(t.model || '—')}</code><span class="v5-small v5-muted">${esc(fmtDT(t.at))}</span></div>
      ${t.detail ? `<p>${esc(t.detail)}</p>` : ''}
      <div class="v5-kv">
        <div class="v5-kv-cell"><div class="k">真实调用 real / call_performed</div><div class="v">${t.real ? '是' : '否'} / ${t.call_performed ? '是' : '否'}</div></div>
        <div class="v5-kv-cell"><div class="k">预算门</div><div class="v">${esc(gateText(gate))}</div><div class="s">${esc(gate.detail || '')}</div></div>
        <div class="v5-kv-cell"><div class="k">证据文件 evidence_path</div><div class="v">${evidence}</div></div>
        <div class="v5-kv-cell"><div class="k">退出码 / 耗时</div><div class="v">exit ${esc(t.exit_code == null ? '—' : t.exit_code)} · ${esc(t.duration_ms == null ? '—' : t.duration_ms)} ms</div><div class="s">reason: ${esc(t.reason || '—')}</div></div>
      </div>
      ${t.budget_reason ? `<p class="v5-small v5-muted">budget_reason: ${esc(t.budget_reason)}</p>` : ''}
      ${t.stdout_tail || t.stderr_tail ? `<details class="rt-details"><summary>runner 输出尾部（排障）</summary><pre class="rt-pre">${esc([t.stdout_tail, t.stderr_tail].filter(Boolean).join('\n--- stderr ---\n'))}</pre></details>` : ''}
    </div>`;
  }

  function trialHtml(r) {
    const models = r.models || [];
    const options = models.map((m) => {
      const g = m.trial_gate || {};
      const tag = g.allowed ? '试跑：允许' : '试跑：预算门拦截';
      return `<option value="${esc(m.id)}" ${m.id === (RS.trialModel || '') ? 'selected' : ''}>${esc(modelLabel(m))} · ${esc(m.cost_status)} · ${tag}</option>`;
    }).join('');
    const selected = RS.trialModel || (models[0] && models[0].id) || '';
    const selectedModel = models.find((m) => m.id === selected) || models[0] || null;
    const gate = selectedModel ? selectedModel.trial_gate : null;
    const gateLine = gate ? `<p class="v5-small v5-muted">当前所选预算门：${badge(gate.allowed ? '允许' : '拦截', gate.allowed ? 'good' : 'warn')} ${esc(gate.detail || '')}</p>` : '';
    const log = Array.isArray(r.trial_log) ? r.trial_log : [];
    const logHtml = log.length ? `<details class="rt-details"><summary>最近试跑记录（${log.length} 条）</summary><ul class="rt-proba">${log.map((x) => `<li><code class="rt-mono">${esc(x.at || '')}</code> ${esc(x.model || '')} · ${esc(x.status || '')}${x.real ? ' · 真实调用' : ' · 未调用'}${x.evidence_path ? ` · ${mono(x.evidence_path)}` : ''}</li>`).join('')}</ul></details>` : '';
    return `<section class="v5-panel" aria-labelledby="rt-trial-title">
      ${panelHead('TRIAL', '一键真实试跑', 'POST /api/v5/routing/trial → 后端预算门 → node tools/routing-trial.mjs --model &lt;id&gt;。只对注册表内模型开放；预算门在后端与 CLI 双重校验。被拦截时不发起调用、不产生花费。', badge('真实调用 · 受预算门约束', 'brass'))}
      <div class="v5-stack" id="rt-trial-title">
        <form data-routing-form="trial" class="v5-stack" novalidate>
          <div class="v5-form-row">
            <label class="v5-field"><span class="v5-label">试跑模型（来自注册表，只读选择）</span>
              <select class="v5-select" name="model" data-rt-trial-model>${options || '<option value="">（注册表无模型）</option>'}</select>
            </label>
            <label class="v5-field"><span class="v5-label">试跑说明 reason（可选，写入试跑审计日志）</span>
              <input class="v5-input" name="reason" maxlength="200" placeholder="例如：验证文本通路是否可用">
            </label>
          </div>
          ${gateLine}
          <div class="v5-row">
            <button class="v5-btn primary" type="submit" ${models.length ? '' : 'disabled'}>一键真实试跑</button>
            <span class="v5-small v5-muted">只有成本状态 CONFIRMED 的非付费小文本路径，或付费门全部通过（CONFIRMED + allow_paid + 正数上限 + 显式同意）时才放行。当前计费形态（订阅配额 vs 按次付费）与金额都未确认，因此一律拦截、不发起调用；被拦截不产生任何花费。</span>
          </div>
          ${formError()}
        </form>
        ${RS.trialError ? `<div class="v5-banner bad" role="alert"><span class="v5-banner-ico" aria-hidden="true">✕</span><div class="v5-grow"><p>${esc(RS.trialError)}</p></div></div>` : ''}
        ${trialResultHtml(RS.lastTrial)}
        ${logHtml}
      </div>
    </section>`;
  }

  function modelsHtml(r) {
    const rows = (r.models || []).map((m) => `<tr>
      <td><code class="rt-mono">${esc(m.id)}</code><div class="v5-small v5-muted">${esc(m.official_name || '')}</div></td>
      <td>${esc(m.provider_display_name || m.provider || '—')}</td>
      <td>${(m.tiers || []).map((t) => `<span class="rt-chip">${esc(t)}</span>`).join(' ') || '—'}</td>
      <td><span class="v5-small">${esc((m.capabilities || []).join(', ') || '—')}</span></td>
      <td>${bindingBadge(m.binding_status, m.verified)}</td>
      <td>${badge(m.cost_status || 'NOT_CONFIRMED', m.cost_status === 'CONFIRMED' ? 'good' : 'bad')}<div class="v5-small v5-muted">${esc(m.billing_mode || '—')}${m.billing_mode_status ? ` · 计费形态 ${esc(m.billing_mode_status)}` : ''}${m.gated ? ' · 受预算门限制' : ''}</div></td>
      <td>${m.key_status ? badge(m.key_status.status === 'PRESENT' ? '已配置（仅布尔）' : '未检测到', m.key_status.status === 'PRESENT' ? 'good' : 'warn') : '—'}</td>
      <td>${m.trial_gate ? badge(m.trial_gate.allowed ? (m.trial_gate.paid ? '允许 · 付费门通过' : '允许 · 非付费已确认') : '预算门拦截', m.trial_gate.allowed ? (m.trial_gate.paid ? 'warn' : 'good') : 'warn') : '—'}</td>
    </tr>`).join('');
    return `<section class="v5-panel" aria-labelledby="rt-models-title">
      ${panelHead('MODELS', '模型目录与验证状态', '全部来自注册表 models。未验证（UNVALIDATED）是醒目红色徽章，绝不当成已验证；未确认成本（NOT_CONFIRMED）同样如实标出。', badge(`${(r.models || []).length} 个模型`, 'info'))}
      <details class="rt-details" open><summary id="rt-models-title">展开 / 收起模型目录</summary>
        <div class="v5-table-wrap"><table class="v5-table rt-table">
          <thead><tr><th>模型 id / 名称</th><th>Provider</th><th>层级</th><th>能力</th><th>绑定验证状态</th><th>成本 / 计费</th><th>密钥状态</th><th>试跑门</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="8" class="v5-muted">注册表没有模型。</td></tr>'}</tbody>
        </table></div>
      </details>
    </section>`;
  }

  function segmentsHtml(r) {
    const rows = (r.segments || []).map((s) => `<tr>
      <td><code class="rt-mono">${esc(s.id)}</code>${s.default ? ` ${badge('默认段', 'info')}` : ''}<div class="v5-small v5-muted">${esc(s.role_label || '')}</div></td>
      <td><span class="rt-chip">${esc(s.tier)}</span></td>
      <td><code class="rt-mono">${esc(s.primary == null ? '（空）' : s.primary)}</code></td>
      <td><code class="rt-mono">${esc(fallbackText(s.fallback))}</code></td>
      <td>${s.allow_fallback ? badge('允许', 'plain') : badge('不允许', 'plain')}</td>
      <td><span class="v5-small">${esc(s.fallback_policy || '—')}</span></td>
      <td class="num">${(s.preset_ids || []).length}</td>
    </tr>`).join('');
    return `<section class="v5-panel" aria-labelledby="rt-segments-title">
      ${panelHead('SEGMENTS', '路由段：注册表当前生效绑定', '确认时每个路由段都会跟随其 tier 重写 primary / fallback / allow_fallback；no_fallback 段保持空 fallback。若注册表内部不一致，一致性面板会列出。', badge(`${(r.segments || []).length} 个路由段`, 'info'))}
      <details class="rt-details"><summary id="rt-segments-title">展开 / 收起路由段表（${(r.segments || []).length}）</summary>
        <div class="v5-table-wrap"><table class="v5-table rt-table">
          <thead><tr><th>路由段 / 岗位</th><th>层级</th><th>主模型</th><th>fallback</th><th>allow_fallback</th><th>fallback_policy</th><th class="num">预设数</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="v5-muted">没有路由段。</td></tr>'}</tbody>
        </table></div>
      </details>
    </section>`;
  }

  function providersHtml(r) {
    const rows = (r.providers || []).map((p) => {
      const k = p.key_status || {};
      return `<tr>
        <td><code class="rt-mono">${esc(p.id)}</code><div class="v5-small v5-muted">${esc(p.display_name || '')}</div></td>
        <td>${badge(p.billing_mode || '—', p.billing_mode === 'subscription_quota' ? 'info' : 'warn')}</td>
        <td>${k.key_name ? mono(k.key_name) : '<span class="v5-muted">未声明</span>'}</td>
        <td>${k.env_present ? badge('存在', 'good') : badge('未检测到', 'plain')}</td>
        <td>${k.credential_name_present ? badge('索引中有该名称', 'good') : badge('索引中无', 'plain')}</td>
        <td>${badge(k.status || 'UNKNOWN', k.status === 'PRESENT' ? 'good' : k.status === 'ABSENT' ? 'warn' : 'plain')}</td>
        <td>${badge(p.cost_status || 'NOT_CONFIRMED', p.cost_status === 'CONFIRMED' ? 'good' : 'bad')}${p.gated ? ` ${badge('需付费审批', 'warn')}` : ''}</td>
      </tr>`;
    }).join('');
    return `<section class="v5-panel" aria-labelledby="rt-providers-title">
      ${panelHead('PROVIDERS &amp; KEYS', 'Provider 与密钥状态（只读 · 仅布尔）', '密钥状态只回答“环境变量是否存在 / 凭据库索引里是否有这个 key 名”，不读取、不回显、不接收密钥值。本页没有任何密钥输入框。', badge('无密钥输入', 'good'))}
      <div class="v5-table-wrap" id="rt-providers-title"><table class="v5-table rt-table">
        <thead><tr><th>Provider</th><th>计费方式</th><th>密钥环境变量名</th><th>环境变量存在</th><th>凭据库有该名称</th><th>状态</th><th>成本</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="v5-muted">注册表没有 providers。</td></tr>'}</tbody>
      </table></div>
      <p class="v5-small v5-muted rt-note">凭据库索引仅检查 <code class="rt-mono">%USERPROFILE%/.dsh/.credentials.yaml</code> 的 key 名列表（refs / records 的键）；不读取任何值，也不把文件内容放入响应。status：PRESENT / ABSENT / UNKNOWN（provider 未声明可用的环境变量名）。</p>
    </section>`;
  }

  function auditBody(a) {
    if (a.kind === 'tier_change') {
      const ch = Object.keys(a.after?.tiers || {});
      const detail = ch.map((id) => {
        const b = a.before?.tiers?.[id] || {};
        const af = a.after?.tiers?.[id] || {};
        return `${id}: ${b.primary == null ? '（空）' : b.primary} → ${af.primary == null ? '（空）' : af.primary}; fallback [${(b.fallback || []).join(', ')}] → [${(af.fallback || []).join(', ')}]`;
      }).join(' · ');
      const segCount = Object.keys(a.after?.segments || {}).length;
      return `改动层级 ${ch.map((id) => `<code class="rt-mono">${esc(id)}</code>`).join(' ')} · 审批回执 ${mono(a.approval_receipt || '—')} · registry sha ${mono(sha(a.before_sha256))} → ${mono(sha(a.after_sha256))}${segCount ? ` · 跟随重写 ${segCount} 个路由段` : ''}${a.note ? ` · 备注：${esc(a.note)}` : ''}<div class="v5-small v5-muted rt-audit-detail">${esc(detail)}</div>`;
    }
    if (a.kind === 'rebuild_result') {
      return `确认 ${mono(a.confirmation_id || '—')} 的重建结果：${a.rebuild && a.rebuild.ok ? badge('成功', 'good') : badge('失败', 'bad')} · exit ${esc(a.rebuild && a.rebuild.exit_code != null ? a.rebuild.exit_code : '—')} · ${esc(a.rebuild && a.rebuild.duration_ms != null ? `${a.rebuild.duration_ms} ms` : '')}${a.rebuild && a.rebuild.error ? ` · ${esc(a.rebuild.error)}` : ''}`;
    }
    if (a.kind === 'budget_change') {
      const fields = a.changed_fields || [];
      const detail = fields.map((k) => `${k}: ${a.before?.budgets?.[k]} → ${a.after?.budgets?.[k]}`).join(' · ');
      return `改动预算字段 ${fields.map((k) => `<code class="rt-mono">${esc(k)}</code>`).join(' ')}${a.approval_receipt ? ` · 审批回执 ${mono(a.approval_receipt)}` : ''} · registry sha ${mono(sha(a.before_sha256))} → ${mono(sha(a.after_sha256))}${a.note ? ` · 备注：${esc(a.note)}` : ''}<div class="v5-small v5-muted rt-audit-detail">${esc(detail)}</div>`;
    }
    return esc(JSON.stringify(a).slice(0, 300));
  }

  function auditHtml(r) {
    const items = Array.isArray(r.audit) ? r.audit : [];
    const body = items.length ? `<ul class="rt-audit-list">${items.map((a) => {
      const tone = a.kind === 'budget_change' ? 'info' : a.kind === 'rebuild_result' ? (a.rebuild && a.rebuild.ok ? 'good' : 'bad') : 'brass';
      const label = a.kind === 'tier_change' ? '层级变更' : a.kind === 'rebuild_result' ? '重建结果' : a.kind === 'budget_change' ? '预算变更' : (a.kind || '记录');
      return `<li class="rt-audit-item"><div class="rt-audit-top">${mono(a.id || '—')} ${badge(label, tone)}<span class="v5-small v5-muted">${esc(fmtDT(a.at))} · who: ${esc(a.who || '—')}</span></div><div class="rt-audit-body">${auditBody(a)}</div></li>`;
    }).join('')}</ul>` : '<div class="v5-empty">暂无审计记录。确认层级变更或保存预算后会在此出现。</div>';
    return `<section class="v5-panel" aria-labelledby="rt-audit-title">
      ${panelHead('AUDIT TRAIL', '审批与审计轨迹', `来源：var/v5/routing-audit.jsonl（追加写）。共 ${r.audit_count || 0} 条，显示最近 ${items.length} 条（新→旧）。`, badge('who / when / before / after / receipt', 'brass'))}
      <div id="rt-audit-title">${r.audit_error ? `<p class="v5-small">${esc(r.audit_error)}</p>` : ''}${body}</div>
    </section>`;
  }

  /* ------------------------------------------------------------------ */
  /* render                                                              */
  /* ------------------------------------------------------------------ */

  function render(root) {
    if (!root) return;
    const r = RS.routing;
    if (!r) {
      if (RS.error) {
        root.innerHTML = `<section class="v5-panel bad"><p class="v5-kicker">ROUTING · OFFLINE</p><h2>模型与配额状态读取失败</h2><p class="v5-lead">${esc(RS.error)}</p><div class="v5-row"><button class="v5-btn primary" type="button" data-routing-action="retry">重新读取</button></div></section>`;
        return;
      }
      root.innerHTML = `<section class="v5-panel"><p class="v5-kicker">ROUTING</p><h2>模型与配额</h2><p class="v5-lead">正在读取注册表、草稿与一致性状态…</p></section>`;
      if (!RS.loading) load().then(rerender).catch(() => rerender());
      return;
    }
    root.innerHTML = [
      headHtml(r), flashHtml(), consistencyHtml(r),
      draftEditorHtml(r), draftPanelHtml(r), confirmationHtml(r),
      budgetsHtml(r), trialHtml(r), modelsHtml(r), segmentsHtml(r), providersHtml(r), auditHtml(r),
    ].join('');
  }

  function refreshFrom(payload) {
    if (payload && payload.routing) RS.routing = payload.routing;
  }
  function setFlash(kind, text) { RS.flash = { kind, text }; }

  /* ------------------------------------------------------------------ */
  /* actions                                                             */
  /* ------------------------------------------------------------------ */

  function busyButton(form, busy, label) {
    const btn = form.querySelector('button[type="submit"]');
    if (!btn) return;
    if (busy) { btn.dataset.old = btn.textContent; btn.textContent = label || '处理中…'; btn.disabled = true; }
    else if (btn.dataset.old) { btn.textContent = btn.dataset.old; delete btn.dataset.old; btn.disabled = false; }
  }

  async function onDraft(form) {
    const tiers = {};
    for (const fs of form.querySelectorAll('[data-rt-tier]')) {
      const id = fs.dataset.rtTier;
      const sel = fs.querySelector('select[data-rt-primary]');
      const fallback = [];
      for (const cb of fs.querySelectorAll('input[data-rt-fallback]')) if (cb.checked) fallback.push(cb.value);
      tiers[id] = { primary: sel ? sel.value : null, fallback };
    }
    const noteEl = form.querySelector('[name="note"]');
    const revEl = form.querySelector('[name="expected_revision"]');
    const body = { tiers, expected_revision: Number(revEl ? revEl.value : 0) || 0, actor: 'founder' };
    if (noteEl && noteEl.value.trim()) body.note = noteEl.value.trim();
    const res = await write('/draft', body);
    refreshFrom(res);
    setFlash('good', res.draft && res.draft.exists
      ? `草稿已保存（revision ${res.revision}）。尚未写入注册表；请填写审批回执号后确认。`
      : '草稿内容与当前注册表一致，没有待确认的差异；草稿已清空。');
  }

  async function onConfirm(form) {
    const receiptEl = form.querySelector('[name="approval_receipt"]');
    const receipt = receiptEl ? receiptEl.value.trim() : '';
    if (!receipt) { setFormError(form, '确认改动必须填写审批回执号（approval_receipt），不能为空。'); if (receiptEl) receiptEl.focus(); return; }
    const noteEl = form.querySelector('[name="note"]');
    const revEl = form.querySelector('[name="expected_revision"]');
    const body = { approval_receipt: receipt, expected_revision: Number(revEl ? revEl.value : 0) || 0, actor: 'founder' };
    if (noteEl && noteEl.value.trim()) body.note = noteEl.value.trim();
    try {
      const res = await write('/confirm', body);
      RS.confirmError = null;
      refreshFrom(res);
      setFlash(res.consistency && res.consistency.ok ? 'good' : 'warn', res.message || '已确认。');
    } catch (err) {
      if (err.details && err.details.confirmation) RS.confirmError = err.details;
      try { await load(); } catch { /* keep the error */ }
      setFlash('bad', err.message || '确认失败。');
    }
  }

  async function onBudgets(form) {
    const val = (name) => { const el = form.querySelector(`[name="${name}"]`); return el ? el.value : ''; };
    const chk = (name) => { const el = form.querySelector(`[name="${name}"]`); return Boolean(el && el.checked); };
    const body = {
      per_task_cap: Number(val('per_task_cap')),
      per_task_cap_enabled: chk('per_task_cap_enabled'),
      per_generation_cap: Number(val('per_generation_cap')),
      per_generation_cap_enabled: chk('per_generation_cap_enabled'),
      strong_quota_warning_percent: Number(val('strong_quota_warning_percent')),
      allow_paid: chk('allow_paid'),
      actor: 'founder',
    };
    const receipt = val('approval_receipt').trim();
    if (receipt) body.approval_receipt = receipt;
    const res = await write('/budgets', body);
    refreshFrom(res);
    setFlash('good', res.changed
      ? `预算已立即写入注册表（改动字段：${(res.changed_fields || []).join(', ')}；审计 ${res.audit_id || ''}）。`
      : '预算与注册表当前值一致，无需保存。');
  }

  async function onTrial(form) {
    const sel = form.querySelector('[name="model"]');
    const reasonEl = form.querySelector('[name="reason"]');
    const model = sel ? sel.value : '';
    if (!model) { setFormError(form, '请选择一个注册表内的模型。'); return; }
    const body = { model, actor: 'founder' };
    if (reasonEl && reasonEl.value.trim()) body.reason = reasonEl.value.trim();
    RS.trialError = null;
    try {
      const res = await write('/trial', body);
      RS.lastTrial = res.trial || null;
      if (res.trial && res.trial.status === 'blocked') setFlash('warn', '预算门拦截：未发起调用、没有花费。详情见下方试跑结果。');
      else if (res.trial && res.trial.status === 'completed') setFlash('good', '真实试跑完成，证据路径见下方。');
      else setFlash('bad', res.trial && res.trial.detail ? res.trial.detail : '试跑未成功，请查看下方结果。');
      try { await load(); } catch { /* keep lastTrial */ }
    } catch (err) {
      RS.trialError = err.message || String(err);
      RS.lastTrial = null;
      setFlash('bad', RS.trialError);
    }
  }

  async function onDiscardDraft() {
    const r = RS.routing;
    const d = r && r.draft;
    if (!d || !d.exists) return;
    const tiers = {};
    for (const id of Object.keys(d.changes || {})) {
      const b = (d.before && d.before[id]) || {};
      tiers[id] = { primary: b.primary == null ? null : b.primary, fallback: Array.isArray(b.fallback) ? b.fallback.slice() : [] };
    }
    const res = await write('/draft', { tiers, expected_revision: d.revision, actor: 'founder' });
    refreshFrom(res);
    setFlash('info', '草稿已放弃；注册表未被修改。');
  }

  document.addEventListener('submit', async (ev) => {
    const form = ev.target && ev.target.closest ? ev.target.closest('form[data-routing-form]') : null;
    if (!form) return;
    ev.preventDefault();
    if (RS.busy) return;
    setFormError(form, '');
    RS.busy = true;
    busyButton(form, true, '处理中…');
    try {
      const kind = form.dataset.routingForm;
      if (kind === 'draft') await onDraft(form);
      else if (kind === 'confirm') await onConfirm(form);
      else if (kind === 'budgets') await onBudgets(form);
      else if (kind === 'trial') await onTrial(form);
    } catch (err) {
      // Re-render only when the action may have changed server state (confirm / trial).
      const kind = form.dataset.routingForm;
      if (kind === 'confirm' || kind === 'trial') { setFlash('bad', err.message || '请求失败。'); RS.trialError = kind === 'trial' ? (err.message || '请求失败。') : RS.trialError; rerender(); }
      else { setFormError(form, err.message || '请求失败。'); busyButton(form, false); }
    } finally {
      RS.busy = false;
      if (form.isConnected) busyButton(form, false);
    }
    rerender();
  });

  document.addEventListener('click', async (ev) => {
    const el = ev.target && ev.target.closest ? ev.target.closest('[data-routing-action]') : null;
    if (!el) return;
    const action = el.dataset.routingAction;
    if (action === 'refresh' || action === 'retry') {
      RS.error = null;
      try { await load(); setFlash('info', '已重新读取注册表、草稿与一致性状态。'); } catch (err) { setFlash('bad', `读取失败：${err.message}`); }
      rerender();
    } else if (action === 'dismiss-flash') {
      RS.flash = null; rerender();
    } else if (action === 'discard-draft') {
      if (RS.busy) return;
      RS.busy = true;
      try { await onDiscardDraft(); } catch (err) { setFlash('bad', `放弃草稿失败：${err.message}`); } finally { RS.busy = false; }
      rerender();
    }
  });

  document.addEventListener('change', (ev) => {
    const target = ev.target;
    if (!target || !target.closest) return;
    const sel = target.closest('select[data-rt-primary]');
    if (sel) {
      const fs = sel.closest('[data-rt-tier]');
      if (!fs) return;
      for (const cb of fs.querySelectorAll('input[data-rt-fallback]')) {
        const same = cb.value === sel.value;
        if (same) cb.checked = false;
        cb.disabled = same;
      }
      return;
    }
    const trialSel = target.closest('select[data-rt-trial-model]');
    if (trialSel) {
      RS.trialModel = trialSel.value;
      rerender();
    }
  });

  window.ArmyWanV5Routing = { render: render, get routing() { return RS.routing; }, reload: load };
  window.addEventListener('hashchange', () => {
    if (window.location.hash.replace(/^#\/?/, '').split('/')[0].toLowerCase() === 'routing') {
      RS.error = null;
      load().then(rerender).catch(() => rerender());
    }
  });

  // Direct load on #routing: v5.js may have rendered its placeholder before this module
  // executed (it runs first and calls route() at load). Render the real view now.
  if (window.ArmyWanV5 && typeof window.ArmyWanV5.route === 'function'
      && window.location.hash.replace(/^#\/?/, '').split('/')[0].toLowerCase() === 'routing') {
    window.ArmyWanV5.route(window.location.hash);
  }
}());
