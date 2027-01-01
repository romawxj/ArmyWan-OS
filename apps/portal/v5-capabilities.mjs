/**
 * v5 capabilities / MCP status for the Settings page.
 *
 * Primary source of truth: evidence/v5/phase1/capabilities-status.json
 * (produced by the v5-capabilities workstream). When that artifact is missing
 * we probe only what can be proven locally and label the rest "未接入" — we
 * never claim a connection that has not been observed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EVIDENCE_REL = path.join('evidence', 'v5', 'phase1', 'capabilities-status.json');

const LABELS = { connected: '已连接', installed_not_wired: '已安装 · 未接入', not_connected: '未接入', unknown: '未验证' };

function exists(file) { try { return fs.statSync(file).isFile(); } catch { return false; } }

function readEvidence(root) {
  const file = path.join(root, EVIDENCE_REL);
  if (!exists(file)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || raw.schema !== 'armywan.v5.capabilities-status.v1' || !Array.isArray(raw.capabilities)) return null;
    return raw;
  } catch { return null; }
}

function fallbackItems() {
  const home = process.env.USERPROFILE || os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const items = [];
  const cbm = path.join(localAppData, 'Programs', 'codebase-memory-mcp', 'codebase-memory-mcp.exe');
  if (exists(cbm)) {
    items.push({
      id: 'codebase-memory', label: 'codebase-memory', status: 'installed_not_wired', status_label: LABELS.installed_not_wired,
      connected: false, mcp_mounted: false, binary_path: cbm, version: null,
      note: '本机已安装 codebase-memory 可执行文件；尚未观察到 DSH 挂载（v5-capabilities 证据文件未生成前按未接入显示）。',
    });
  } else {
    items.push({ id: 'codebase-memory', label: 'codebase-memory', status: 'not_connected', status_label: LABELS.not_connected, connected: false, mcp_mounted: false, binary_path: null, note: '未找到本机可执行文件与 DSH 挂载。' });
  }
  const reach = path.join(home, '.local', 'bin', 'agent-reach.exe');
  const reachSkill = path.join(home, '.agents', 'skills', 'agent-reach', 'SKILL.md');
  if (exists(reach) && exists(reachSkill)) {
    items.push({
      id: 'agent-reach', label: 'Agent-Reach', status: 'connected_cli_skill', status_label: '已连接（本地 CLI 技能，非 MCP）',
      connected: true, mcp_mounted: false, binary_path: reach, version: null,
      note: 'Agent-Reach 以本地 CLI 技能接入（~/.local/bin/agent-reach.exe 不在 PATH）；不是 MCP 连接。',
    });
  } else {
    items.push({ id: 'agent-reach', label: 'Agent-Reach', status: 'not_connected', status_label: LABELS.not_connected, connected: false, mcp_mounted: false, binary_path: null, note: '未找到 Agent-Reach CLI / 技能。' });
  }
  items.push({ id: 'openfilm', label: 'OpenFilm', status: 'not_connected', status_label: LABELS.not_connected, connected: false, mcp_mounted: false, binary_path: null, note: '当前没有已观察到的 OpenFilm MCP 连接（v5-capabilities 证据文件未生成前按未接入显示）。' });
  return items;
}

function normalizeEvidence(raw) {
  return raw.capabilities.map((c) => {
    const status = c.status ?? 'unknown';
    const connected = status === 'connected';
    let statusLabel = c.status_label ?? LABELS[status] ?? status;
    if (connected && c.mcp_mounted === false) statusLabel = '已连接（本地 CLI 技能，非 MCP）';
    return {
      id: c.id,
      label: c.label ?? c.id,
      status,
      status_label: statusLabel,
      connected,
      mcp_mounted: c.mcp_mounted === true,
      binary_path: c.binary_path ?? null,
      version: c.version ?? null,
      note: c.note ?? (Array.isArray(c.blockers) && c.blockers.length ? c.blockers.join('；') : null),
      evidence: Array.isArray(c.evidence) ? c.evidence.slice(0, 6) : [],
      repo_registered: c.repo_registered ?? null,
      real_invocation: c.real_invocation ?? null,
    };
  });
}

export function getCapabilityStatuses({ root } = {}) {
  const raw = readEvidence(root);
  const items = raw ? normalizeEvidence(raw) : fallbackItems();
  const connected = items.filter((i) => i.connected).length;
  return {
    schema: 'armywan.v5.capabilities-view.v1',
    source: raw ? EVIDENCE_REL.replace(/\\/g, '/') : 'apps/portal/v5-capabilities.mjs live fallback probe',
    source_kind: raw ? 'evidence' : 'fallback',
    generated_at: raw?.generated_at ?? null,
    checked_at: new Date().toISOString(),
    items,
    counts: { total: items.length, connected, not_connected: items.length - connected },
    mcp_config: raw?.mcp_config ?? null,
    notes: raw?.notes ?? [
      '证据文件 evidence/v5/phase1/capabilities-status.json 尚未生成：当前为本地兜底探测，只陈述已观察到的事实。',
      '「已连接」只用于 v5-capabilities 实测通过的项；Agent-Reach 是本地 CLI 技能，不是 MCP 连接。',
    ],
  };
}
