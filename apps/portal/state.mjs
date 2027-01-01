import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { loadPolicy } from '../../packages/policy-engine/index.mjs';
import { readControlDocs, evaluateFinalRequirements } from '../../integrations/stage-control/control-plane.mjs';
import {
  freshPreferences, readPreferences, PREFERENCES_FILE, WORKER_POOLS_FILE, POOL_LIMITS,
  GOAL_OPTIONS, PLATFORM_OPTIONS, FORMAT_OPTIONS, TONE_OPTIONS,
} from './settings.mjs';

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

function readText(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function readYaml(root, rel) {
  return YAML.parse(readText(root, rel));
}

function readJson(root, rel) {
  return JSON.parse(readText(root, rel));
}

function cleanModelScope(scope = {}) {
  const keys = [
    'environment', 'profile_id', 'candidate_dsh', 'route', 'runtime', 'real_model_requests',
    'observed_tools', 'model_loop_phases', 'modes', 'tested_resolution', 'tested_duration_seconds',
    'provider_tasks', 'wider_use_verified', 'structured_json_text_observed',
    'provider_json_schema_enforced', 'exact_verification',
  ];
  return Object.fromEntries(keys.filter((key) => scope[key] !== undefined).map((key) => [key, scope[key]]));
}

function detectCommand(command, args, options = {}) {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8', timeout: 5000, windowsHide: true, ...options,
    });
    if (result.error || result.status !== 0) return null;
    return { stdout: String(result.stdout ?? '').trim(), stderr: String(result.stderr ?? '').trim() };
  } catch {
    return null;
  }
}

export function detectDshRuntime(root = REPO_ROOT, { detectCli = true } = {}) {
  const compatibility = readYaml(root, 'compatibility/dsh.yaml');
  const host = compatibility.host ?? {};
  let detectedVersion = null;
  let detectionSource = '未检测（--no-runtime-detect 或不可用）';
  if (detectCli) {
    const result = process.platform === 'win32'
      ? detectCommand(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'dsh --version'])
      : detectCommand('dsh', ['--version']);
    const match = result && /\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/.exec(result.stdout);
    if (match) {
      detectedVersion = match[0];
      detectionSource = '本机 dsh --version';
    } else {
      detectionSource = '本机未能运行 dsh --version；以下仅展示仓库登记值';
    }
  }
  return {
    observed_runtime: host.observed_runtime ?? null,
    declared_by_user: host.declared_by_user ?? null,
    observed_at: compatibility.observed_at ?? null,
    detected_version: detectedVersion,
    detection_source: detectionSource,
    targeting: {
      stage: 'staging-isolated-only',
      live_profile_switch_allowed: false,
      production_dispatch_allowed: false,
    },
    adapters: (compatibility.adapters ?? []).map((adapter) => ({
      version: adapter.version,
      status: adapter.status,
      ...(adapter.profile_config_load_probe ? {
        profile_load_status: adapter.profile_config_load_probe.status ?? null,
        migration_ready: adapter.profile_config_load_probe.migration_ready === true,
        skipped_bundles: adapter.profile_config_load_probe.skipped_bundles ?? null,
      } : {}),
    })),
    rollout: {
      dispatch_allowed: compatibility.rollout?.dispatch_allowed === true,
      reason: compatibility.rollout?.reason ?? '',
    },
  };
}

export function detectRepository(root = REPO_ROOT, { detectGit = true } = {}) {
  const pkg = readJson(root, 'package.json');
  let branch = null;
  let commit = null;
  let subject = null;
  let clean = null;
  if (detectGit) {
    branch = detectCommand('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root })?.stdout ?? null;
    const latest = detectCommand('git', ['log', '-1', '--format=%h%n%s'], { cwd: root })?.stdout ?? null;
    if (latest) [commit, subject] = latest.split(/\r?\n/, 2);
    const status = detectCommand('git', ['status', '--porcelain'], { cwd: root });
    clean = status ? status.stdout.length === 0 : null;
  }
  return {
    name: pkg.name ?? 'armywan-os',
    version: pkg.version ?? null,
    branch,
    commit,
    subject,
    clean,
  };
}

function listRecentWorkOrders(directory, limit = 8) {
  if (!fs.existsSync(directory)) return [];
  const entries = fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^WO-\d{8}-\d{6}-[a-f0-9]{6}$/.test(entry.name));
  const orders = [];
  for (const entry of entries) {
    const orderDir = path.join(directory, entry.name);
    try {
      const intake = JSON.parse(fs.readFileSync(path.join(orderDir, 'intake.json'), 'utf8'));
      if (intake.work_order_id !== entry.name) continue;
      let preview = '';
      try {
        const original = fs.readFileSync(path.join(orderDir, 'original-request.txt'), 'utf8');
        preview = original.split(/\r?\n---\r?\n【来自军团控制台的工作偏好/)[0].replace(/\s+/g, ' ').trim().slice(0, 180);
      } catch { /* intake is enough to list a historical order */ }
      orders.push({
        id: entry.name,
        created_at: intake.created_at ?? null,
        status: intake.status ?? null,
        mode: intake.mode ?? null,
        preview,
        path_label: `work-orders/${entry.name}`,
        owner_manual_publish_required: intake.owner_manual_publish_required === true,
        files: ['steward-work-order.md', 'manual-publish-checklist.md'],
      });
    } catch { /* ignore an incomplete or foreign directory */ }
  }
  return orders
    .sort((a, b) => String(b.created_at ?? b.id).localeCompare(String(a.created_at ?? a.id)))
    .slice(0, limit);
}

function readDeliverables(root) {
  const directory = path.join(root, 'deliverables');
  if (!fs.existsSync(directory)) return { reports: [], latest: null, inventory: [], summary: {} };
  const inventory = [];
  const reports = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    let bytes = null;
    let modified_at = null;
    try {
      const stat = fs.statSync(absolute);
      bytes = entry.isDirectory() ? null : stat.size;
      modified_at = stat.mtime.toISOString();
    } catch { /* ignore transient file */ }
    inventory.push({ name: entry.name, kind: entry.isDirectory() ? 'dir' : 'file', bytes });
    if (entry.isFile() && /^FINAL-AUD-\d{8}-\d+\.md$/.test(entry.name)) {
      let title = entry.name;
      try {
        const first = fs.readFileSync(absolute, 'utf8').split(/\r?\n/, 1)[0].replace(/^#\s*/, '').trim();
        if (first) title = first.slice(0, 160);
      } catch { /* file name is enough */ }
      reports.push({ name: entry.name, title, bytes, modified_at });
    }
  }
  reports.sort((a, b) => b.name.localeCompare(a.name));
  inventory.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  const summary = {
    reports: reports.length,
    source_zips: inventory.filter((item) => /^ArmyWan-.*\.zip$/.test(item.name)).length,
    evidence_zips: inventory.filter((item) => /^FINAL-AUD-\d{8}-\d+-evidence\.zip$/.test(item.name)).length,
    audit_zips: inventory.filter((item) => /^FINAL-AUD-\d{8}-\d+\.zip$/.test(item.name)).length,
    entries: inventory.length,
  };
  return { reports, latest: reports[0] ?? null, inventory, summary };
}

/** RQ-311 read-only status: research channels + latest brief, resilient when upstream files are absent or partial. */
function readResearchState(root) {
  const out = {
    available: false,
    channels: { total: 0, enabled: 0, read_only: 0, items: [] },
    brief: null,
    policy_path: 'policies/research-channels.yaml',
    brief_path: 'knowledge/research-briefs/latest.json',
    errors: [],
  };
  try {
    const doc = readYaml(root, 'policies/research-channels.yaml');
    const items = Array.isArray(doc.channels) ? doc.channels : [];
    out.available = true;
    out.channels = {
      total: items.length,
      enabled: items.filter((item) => item.enabled === true).length,
      read_only: items.filter((item) => item.read_only === true).length,
      items: items.map((item) => ({
        id: item.id, label: item.label ?? item.id, level: item.level ?? null,
        enabled: item.enabled === true, read_only: item.read_only === true,
        actions: Array.isArray(item.actions) ? item.actions : [],
      })),
    };
  } catch (error) { out.errors.push(`研究渠道策略：${error.message}`); }
  try {
    const brief = readJson(root, 'knowledge/research-briefs/latest.json');
    if (brief && typeof brief === 'object' && brief.brief_id) {
      const stats = brief.stats ?? {};
      out.brief = {
        brief_id: brief.brief_id,
        topic: brief.topic ?? '',
        created_at: brief.created_at ?? null,
        status: brief.status ?? 'unknown',
        provenance_class: brief.provenance_class ?? null,
        synthetic: brief.provenance?.synthetic === true,
        network: brief.provenance?.network ?? null,
        adapter: brief.provenance?.adapter ?? null,
        claims_total: stats.total_claims ?? (Array.isArray(brief.claims) ? brief.claims.length : 0),
        evidence_claims: stats.evidence_claims ?? null,
        hypothesis_claims: stats.hypothesis_claims ?? null,
        hashed_sources: stats.hashed_sources ?? null,
        registration_status: brief.registration?.status ?? null,
        note: brief.provenance?.note ?? null,
      };
    }
  } catch (error) { out.errors.push(`研究简报：${error.message}`); }
  return out;
}

/** RQ-311 read-only status: QA gate policy + latest drill/report/decision evidence. */
function readQaGateState(root) {
  const out = {
    available: false, policy_id: null, version: null, verdicts: {}, stages: [],
    thresholds: null, drill: null, latest_report: null, latest_decision: null,
    policy_path: 'policies/qa-policy.yaml', errors: [],
  };
  try {
    const policy = readYaml(root, 'policies/qa-policy.yaml');
    const pre = policy.pre_compose ?? {};
    out.available = true;
    out.policy_id = policy.id ?? null;
    out.version = policy.version ?? null;
    out.verdicts = policy.verdicts ?? {};
    out.stages = Array.isArray(policy.stages) ? policy.stages : [];
    out.thresholds = { min_shots: pre.min_shots ?? null, total_duration_s: pre.total_duration_s ?? null };
  } catch (error) { out.errors.push(`QA 策略：${error.message}`); }
  try {
    const drill = readJson(root, 'evidence/v3/rq-304/qa-drill.json');
    const scenarios = Array.isArray(drill.scenarios) ? drill.scenarios : [];
    out.drill = {
      verdict: drill.verdict ?? null, generated_at: drill.generated_at ?? null,
      scenarios: scenarios.length,
      passed: scenarios.filter((item) => item.matched_expected !== false).length,
      scenarios_summary: scenarios.map((item) => ({
        id: item.id, expected: item.expected_conclusion ?? null, observed: item.observed_conclusion ?? null,
        matched: item.matched_expected !== false, target_stage: item.target_stage ?? null,
      })),
      assertions_total: Array.isArray(drill.assertions) ? drill.assertions.length : 0,
      assertions_passed: Array.isArray(drill.assertions) ? drill.assertions.filter((item) => item.ok === true).length : 0,
    };
  } catch (error) { out.errors.push(`QA 演练：${error.message}`); }
  try {
    const raw = fs.readFileSync(path.join(root, 'evidence/v3/rq-304/decision-log.json'), 'utf8');
    const entries = raw.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
    const last = entries.at(-1);
    if (last) out.latest_decision = {
      ts: last.ts ?? null, action: last.action ?? null, report_id: last.report_id ?? null,
      deliverable_id: last.deliverable_id ?? null, target_stage: last.target_stage ?? null,
      conditions: Array.isArray(last.conditions) ? last.conditions.length : 0,
    };
  } catch (error) { out.errors.push(`QA 决策日志：${error.message}`); }
  return out;
}

/** RQ-311 read-only status: budget caps + drill totals + current ledger snapshot. */
function readBudgetState(root) {
  const out = {
    available: false, policy_id: null, currency: null, caps: null, comparison: null,
    usage: null, drill: null, ledger_path: null, frozen_runs: [],
    policy_path: 'policies/budget-policy.yaml', errors: [],
  };
  try {
    const policy = readYaml(root, 'policies/budget-policy.yaml');
    out.available = true;
    out.policy_id = policy.id ?? null;
    out.currency = policy.currency ?? 'USD';
    out.caps = policy.caps ?? null;
    out.comparison = policy.caps?.comparison ?? null;
  } catch (error) { out.errors.push(`预算策略：${error.message}`); }
  try {
    const drill = readJson(root, 'evidence/v3/rq-306/drill-result.json');
    out.drill = {
      ok: drill.ok === true, generated_at: drill.generated_at ?? null,
      checks_passed: drill.checks_passed ?? null, checks_total: drill.checks_total ?? null,
    };
    const totals = drill.totals ?? {};
    out.usage = {
      runs: totals.runs ?? 0, completed: totals.completed ?? 0, frozen: totals.frozen ?? 0,
      awaiting_approval: totals.approved_waiting_resume ?? 0, variance_review: totals.variance_review ?? 0,
      actual_total_usd: totals.actual_total_usd ?? 0, outstanding_reserved_usd: totals.outstanding_reserved_usd ?? 0,
      source: 'evidence/v3/rq-306/ledger/budget-ledger.json',
    };
  } catch { /* drill evidence optional; fall through to a ledger snapshot */ }
  const ledgerCandidates = ['evidence/v3/rq-306/ledger/budget-ledger.json', 'var/budget/budget-ledger.json'];
  for (const rel of ledgerCandidates) {
    let ledger;
    try { ledger = readJson(root, rel); } catch { continue; }
    const runs = Object.values(ledger.runs ?? {});
    out.ledger_path = rel;
    out.frozen_runs = runs.filter((run) => run.status !== 'completed').map((run) => ({
      run_id: run.run_id ?? null, title: run.title ?? '', status: run.status ?? 'unknown',
    })).slice(0, 6);
    if (!out.usage) {
      const actual = runs.reduce((sum, run) => {
        const value = Number(run.actuals?.total_usd ?? run.actual_total_usd ?? 0);
        return sum + (Number.isFinite(value) ? value : 0);
      }, 0);
      out.usage = {
        runs: runs.length,
        completed: runs.filter((run) => run.status === 'completed').length,
        frozen: runs.filter((run) => run.status === 'frozen').length,
        awaiting_approval: runs.filter((run) => run.status === 'awaiting_founder_approval').length,
        variance_review: runs.filter((run) => run.status === 'variance_review').length,
        actual_total_usd: Math.round(actual * 100) / 100,
        outstanding_reserved_usd: null,
        source: rel,
      };
    }
    break;
  }
  return out;
}

const TOP_DIRECTORY_GUIDE = [
  ['portal', '入口前端', '本地控制台页面与原生交互，无外部 CDN、无框架依赖。', 1],
  ['apps', '应用层', '门户、运行时、管家、worker、查看器等可启动入口。', 2],
  ['config', '门户配置', '控制台偏好设置的唯一可写来源，只含沟通偏好，不含密钥。', 3],
  ['core', '授权内核', '最小授权：单事务账本、Ed25519 一次性批准回执、审计哈希链。', 4],
  ['packages', '能力包', '策略引擎、任务 DAG、交付、恢复、手工发布等可复验模块。', 5],
  ['capabilities', '能力登记', '哪些能力已复核、哪些能力仍被策略或发布旗标阻断。', 6],
  ['roles', '军团角色', '8 个角色的职责、可用节点、worker 池与能力边界。', 7],
  ['policies', '运行策略', '放行旗标、审批范围、预算与 worker 并发/超时。', 8],
  ['workflows', '工作流', '增长、内部演练、升级与恢复四类流程。', 9],
  ['skills', '技能目录', '受控 Skill 的登记、状态与实现位置。', 10],
  ['integrations', '集成与 DSH 适配', '模型登记、DSH 设置契约、健康门、内容与平台接入。', 11],
  ['knowledge', '知识源', '产品事实与来源登记；目前没有已确认的知识源。', 12],
  ['schemas', '数据结构', '策略与声明式登记表的 JSON Schema。', 13],
  ['docs', '使用与验收文档', '新手开工指南、DSH 适配、平台矩阵、模块化运行时与门户说明。', 14],
  ['tests', '自动测试', 'Node 内置测试，覆盖正常路径、负向安全门与回归。', 15],
  ['tools', '工具', '验证器、管家工作单、证据探针与本地门户启动器。', 16],
  ['compatibility', 'DSH 兼容性', '当前 DSH 版本、适配状态与隔离 candidates 的兼容性登记。', 17],
  ['deliverables', '交付物', '最终审计报告、发布清单、校验和与本地产物归档。', 18],
  ['migrations', '数据迁移', 'SQLite 迁移文件。', 19],
  ['governance', '治理', '治理规则、审批矩阵与可复现锁。', 20],
  ['assets', '演示素材', '受控演练用素材；不得放入真实客户隐私或凭据。', 21],
  ['scripts', '构建脚本', '旧路径基线检查、合并检查与演示交付构建。', 22],
  ['templates', '模板', '本地交付与报告模板。', 23],
  ['cases', '案例', '个案工作区或占位。', 24],
  ['organization', '组织扩展位', '组织数据与扩展占位。', 25],
  ['install', '安装辅助', '安装边界与辅助文件。', 26],
  ['upgrade-reports', '升级报告', '升级前基线与兼容性观察记录。', 27],
  ['evidence', '验收入口', '可复验的验收证据；多数运行证据不入 Git。', 28],
  ['var', '运行期数据', '本地数据库、草稿与临时输出；Git 忽略。', 29],
  ['backups', '备份', '恢复演练备份；Git 忽略。', 30],
  ['work-orders', '本机工作单', '控制台生成的工作单、原始需求与手工发布清单；Git 忽略。', 31],
];

export function readDirectoryMap(root) {
  const guide = new Map(TOP_DIRECTORY_GUIDE.map(([name, label, description, order]) => [name, { label, description, order }]));
  const entries = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => !['.git', 'node_modules', '.github'].includes(entry.name) && !entry.name.startsWith('.'))
    .filter((entry) => entry.isDirectory());
  const top = entries.map((entry) => {
    const info = guide.get(entry.name) ?? { label: entry.name, description: '仓库目录。', order: 900 };
    const item = { name: entry.name, label: info.label, description: info.description, order: info.order };
    if (['apps', 'packages'].includes(entry.name)) {
      item.children = fs.readdirSync(path.join(root, entry.name), { withFileTypes: true })
        .filter((child) => child.isDirectory()).map((child) => child.name).sort();
    }
    if (entry.name === 'portal') {
      item.children = fs.readdirSync(path.join(root, entry.name)).sort();
    }
    return item;
  }).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return {
    top,
    reading_order: [
      { path: 'README.md', label: '总说明：定位、发布边界、验证命令与完整地图' },
      { path: 'docs/operator/start-here.md', label: '老板开工指南：不用配置也能先做第一份内容' },
      { path: 'docs/operator/portal-guide.md', label: '门户使用与 DSH 升级指引' },
      { path: 'docs/dsh-adapter.md', label: 'DSH 适配与隔离升级证据' },
      { path: 'docs/modular-runtime-and-rich-delivery.md', label: '模块化运行时与本地交付' },
    ],
  };
}

export function collectPortalState({
  root = REPO_ROOT,
  workOrdersDir = process.env.ARMYWAN_WORK_ORDER_DIR || path.join(root, 'work-orders'),
  runtime = null,
  repository = null,
  now = new Date(),
} = {}) {
  const warnings = [];
  const attempt = (label, work, fallback) => {
    try { return work(); } catch (error) {
      warnings.push(`${label}：${error.message}`);
      return fallback;
    }
  };
  const pkg = readJson(root, 'package.json');
  const loadedPolicy = loadPolicy(root);
  const final = evaluateFinalRequirements(readControlDocs());
  const preferences = attempt('偏好设置', () => readPreferences(root), freshPreferences());
  const runtimeInfo = runtime ?? detectDshRuntime(root);
  const repositoryInfo = repository ?? detectRepository(root);
  const poolsFile = path.join(root, WORKER_POOLS_FILE);
  const poolStat = fs.statSync(poolsFile);

  const capabilitiesRaw = readYaml(root, 'capabilities/registry.yaml');
  const workflowsRaw = readYaml(root, 'workflows/workflow-registry.yaml');
  const integrationsRaw = readYaml(root, 'integrations/integrations-registry.yaml');
  const modelRaw = readYaml(root, 'integrations/dsh-settings/model-registry.yaml');
  const adaptersRaw = readYaml(root, 'integrations/model-adapters.yaml');
  const mcpRaw = readYaml(root, 'integrations/dsh-settings/mcp-references.yaml');
  const mcpStatus = readJson(root, 'integrations/dsh-settings/mcp-status.json');
  const bundlesRaw = readJson(root, 'integrations/dsh-settings/bundle-status.json');
  const skillDshRaw = readYaml(root, 'integrations/dsh-settings/skill-registry.yaml');
  const skillCatalogRaw = readYaml(root, 'skills/skills-registry.yaml');
  const accountsRaw = readJson(root, 'integrations/dsh-settings/account-status.json');

  const models = modelRaw.models.map((model) => ({
    id: model.id,
    official_name: model.official_name,
    category: model.category,
    status: model.status,
    provider: model.provider_ref ?? model.provider ?? null,
    model_ref: model.model_ref ?? null,
    configured: model.configured_in_dsh_settings === true,
    runtime_verified: model.runtime_verified === true,
    assigned_roles: model.assigned_roles ?? [],
    role_scope_note: model.assigned_roles_scope ?? null,
    intended_use: model.intended_use ?? null,
    verified_scope: cleanModelScope(model.verified_scope),
    supports: Object.entries(model.supports ?? {}).filter(([, value]) => value === true).map(([key]) => key),
    missing_result: model.missing_or_unverified_result ?? null,
  }));

  const capabilities = capabilitiesRaw.capabilities.map((item) => ({
    id: item.id,
    kind: item.kind,
    version: item.version,
    status: item.status,
    owner_role: item.owner_role,
    entry: item.entry ?? null,
    permissions: item.permissions ?? [],
    requires_release_flag: item.requires_release_flag ?? null,
    description: item.description ?? '',
  }));

  const roles = loadedPolicy.roles.roles.map((role) => ({
    id: role.id,
    description: role.description ?? '',
    allowed_node_types: role.allowed_node_types ?? [],
    allowed_pools: role.allowed_pools ?? [],
    allowed_capabilities: role.allowed_capabilities ?? [],
    max_parallel_per_case: role.max_parallel_per_case ?? null,
  }));

  const dependencies = Object.entries(pkg.dependencies ?? {}).map(([name, spec]) => {
    let installed = null;
    try { installed = readJson(root, `node_modules/${name}/package.json`).version; } catch { /* not installed */ }
    return { name, spec, installed };
  });

  return {
    schema: 'armywan.portal-state.v1',
    generated_at: now.toISOString(),
    warnings,
    repository: repositoryInfo,
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      portal: 'ArmyWan 本地控制台',
    },
    release: {
      verdict: final.verdict,
      ready: final.ready === true,
      configuration_valid: final.configuration_valid === true,
      flags: final.release ?? {},
      blockers: final.blockers ?? [],
      counts: final.counts ?? {},
      operator_modes: final.operator_modes ?? {},
      invariant_errors: final.invariant_errors ?? [],
      note: final.note ?? null,
    },
    composition: {
      summary: {
        roles: roles.length,
        capabilities: capabilities.length,
        available_capabilities: capabilities.filter((item) => item.status === 'reviewed').length,
        blocked_capabilities: capabilities.filter((item) => item.status !== 'reviewed').length,
        workflows: (workflowsRaw.workflows ?? []).length,
        worker_pools: loadedPolicy.pools.pools.length,
      },
      roles,
      capabilities,
      workflows: workflowsRaw.workflows ?? [],
      pools: loadedPolicy.pools.pools,
    },
    models: {
      registry_status: modelRaw.status ?? null,
      generated_at: modelRaw.generated_at ?? null,
      authority: modelRaw.authority ?? {},
      items: models,
      adapters: (adaptersRaw.adapters ?? []).map((adapter) => ({
        id: adapter.id,
        kind: adapter.kind,
        provider: adapter.provider ?? null,
        status: adapter.status ?? null,
        cost_policy: adapter.cost_policy ?? null,
        production: adapter.production === true,
      })),
    },
    skills: {
      active: (skillDshRaw.active_bindings ?? []).map((binding) => ({
        id: binding.id,
        name: binding.name,
        status: binding.status,
        provider: binding.provider ?? null,
        model: binding.model ?? null,
        allowed_tools: binding.allowed_tools_during_rehearsal ?? [],
        production_release_granted: binding.production_install_or_release_granted === true,
      })),
      catalog: (skillCatalogRaw.skills ?? []).map((skill) => ({
        id: skill.id,
        category: skill.category ?? null,
        status: skill.status ?? null,
        purpose: skill.purpose ?? '',
      })),
    },
    mcp: {
      collection_status: mcpRaw.collection_status ?? 'NOT_COLLECTED',
      source_of_truth: mcpRaw.source_of_truth ?? null,
      connectors: mcpStatus.connectors ?? mcpRaw.connectors ?? [],
      notes: mcpRaw.notes ?? [],
      status_record: mcpStatus,
      integrations: (integrationsRaw.integrations ?? []).map((item) => ({
        id: item.id, type: item.type, status: item.status, note: item.note ?? '',
      })),
      bundles: (bundlesRaw.bundles ?? []).map((bundle) => ({
        id: bundle.id,
        installed_version: bundle.installed_version ?? null,
        resolution_status: bundle.resolution_status ?? null,
        observed_loading: bundle.observed_loading ?? null,
      })),
    },
    accounts: {
      collection_status: accountsRaw.collection_status ?? 'NOT_COLLECTED',
      validated_platforms: final.counts?.platforms_staging_verified ?? 0,
      total_platforms: final.counts?.platforms ?? 6,
    },
    dsh: runtimeInfo,
    dependencies: {
      engine: pkg.engines?.node ?? null,
      runtime_node: process.version,
      platform: process.platform,
      arch: process.arch,
      items: dependencies,
      third_party_cdn: false,
      notes: [
        '控制台页面不引用外部脚本、字体或图片 CDN，断网也能打开。',
        '模型、账号、Cookie、API Key 不在本仓库或本页面保存；由 DSH 设置页与安全存储管理。',
      ],
    },
    deliverables: readDeliverables(root),
    research: readResearchState(root),
    qa_gate: readQaGateState(root),
    budget: readBudgetState(root),
    directory: readDirectoryMap(root),
    settings: {
      file: PREFERENCES_FILE,
      preferences,
      defaults: freshPreferences(),
      options: {
        goals: GOAL_OPTIONS,
        platforms: PLATFORM_OPTIONS,
        formats: FORMAT_OPTIONS,
        tones: TONE_OPTIONS,
      },
      worker_pools: {
        file: WORKER_POOLS_FILE,
        saved_at: poolStat.mtime.toISOString(),
        limits: POOL_LIMITS,
        items: loadedPolicy.pools.pools,
      },
    },
    work_orders: listRecentWorkOrders(workOrdersDir),
  };
}
