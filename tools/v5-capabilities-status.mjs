#!/usr/bin/env node
/**
 * ArmyWan-OS v5 Phase 1 capability status generator.
 *
 * Reads the immutable evidence already produced under evidence/v5/phase1/,
 * inspects the live DSH profile READ-ONLY, and writes:
 *   - evidence/v5/phase1/mount/live-profile-snapshot.json
 *   - evidence/v5/phase1/capabilities-status.json
 *
 * The output is intentionally honest: a gate only becomes true when its own
 * evidence exists, and DSH-mount claims are checked against what the installed
 * profile actually exposes. Re-run this after installing/removing a bundle:
 *   node tools/v5-capabilities-status.mjs
 *
 * This tool never writes to the DSH profile.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..');
export const EXPECTED_PRESET_COUNT = 35;
export const CAPABILITY_IDS = Object.freeze([
  'codebase-memory',
  'agent-reach',
  'shot-library',
  'creator-skills',
  'director-pipeline',
  'jianying',
  'openfilm',
]);

export const STATUS_REL = 'evidence/v5/phase1/capabilities-status.json';
export const SNAPSHOT_REL = 'evidence/v5/phase1/mount/live-profile-snapshot.json';
export const CATALOG_REL = 'evidence/v5/phase1/agent-reach/session-skill-catalog.json';

function readText(file, maxBytes = 300000) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > maxBytes) return null;
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

function readJson(file) {
  const text = readText(file, 50 * 1024 * 1024);
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function exists(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function escapeRe(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function walkFiles(dir, maxFiles = 200, acc = []) {
  if (acc.length >= maxFiles) return acc;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const entry of entries) {
    if (acc.length >= maxFiles) break;
    const abs = path.join(dir, entry.name);
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    let isDir = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        const st = fs.statSync(abs);
        isDir = st.isDirectory();
        isFile = st.isFile();
      } catch {}
    }
    if (isDir) walkFiles(abs, maxFiles, acc);
    else if (isFile && /\.(?:ya?ml|js|mjs|cjs|json)$/i.test(entry.name)) acc.push(abs);
  }
  return acc;
}

/**
 * Mirror of the live-profile rules in tools/check-v5-delivery.mjs.
 * Read-only: only stats/reads files under `profileDir`.
 */
export function inspectLiveProfile(profileDir, auditIds, expectedPresetCount = EXPECTED_PRESET_COUNT) {
  const live = {
    path: profileDir,
    readable: false,
    bundleNames: [],
    dependencies: [],
    candidateDirs: [],
    presetIds: [],
    presetCount: 0,
    allPresetsMounted: false,
    missingPresetIds: [],
    refs: {},
    mcpRefs: {},
    jianyingBundle: false,
    inspectedFiles: 0,
    notes: [],
  };
  if (!profileDir || !fs.existsSync(profileDir)) {
    live.notes.push('profile directory not found');
    return live;
  }
  let entries = [];
  try { entries = fs.readdirSync(profileDir, { withFileTypes: true }); } catch {
    live.notes.push('profile directory unreadable');
    return live;
  }
  live.readable = true;
  const pkg = readJson(path.join(profileDir, 'package.json')) || {};
  const deps = Object.keys(pkg.dependencies || {});
  const devDeps = Object.keys(pkg.devDependencies || {});
  const bundles = Array.isArray(pkg.dsh?.profile?.bundles)
    ? pkg.dsh.profile.bundles
    : (Array.isArray(pkg.dsh?.bundles) ? pkg.dsh.bundles : []);
  live.bundleNames = [...new Set([...deps, ...devDeps, ...bundles])];
  live.dependencies = [...deps, ...devDeps];

  const texts = [];
  const addFile = (abs) => {
    const text = readText(abs, 300000);
    if (text !== null) {
      texts.push(text);
      live.inspectedFiles += 1;
    }
  };
  const addAbs = (abs) => {
    if (exists(abs)) addFile(abs);
  };

  // 1) profile-level patch/config files (same filename rule as the delivery checker)
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (/^(cordis\.(patch\.)?ya?ml|.*\.patch\.ya?ml|ui-settings\.ya?ml|settings\.ya?ml)$/i.test(entry.name)) {
      addFile(path.join(profileDir, entry.name));
    }
  }

  // 2) candidate installed bundle directories with an ArmyWan/corps-looking name
  const interesting = (name) => /armywan|digital[-_]?corps|corps-v5|v5-presets/i.test(name);
  const candidateDirs = new Set();
  for (const name of live.bundleNames) {
    if (!interesting(name)) continue;
    candidateDirs.add(path.join(profileDir, 'node_modules', name));
    candidateDirs.add(path.join(profileDir, 'local-plugins', name));
  }
  for (const base of [path.join(profileDir, 'node_modules'), path.join(profileDir, 'local-plugins')]) {
    let names = [];
    try { names = fs.readdirSync(base, { withFileTypes: true }); } catch { continue; }
    for (const ent of names) {
      const abs = path.join(base, ent.name);
      let isDir = ent.isDirectory();
      if (ent.isSymbolicLink()) { try { isDir = fs.statSync(abs).isDirectory(); } catch {} }
      if (!isDir) continue;
      if (ent.name.startsWith('@')) {
        let scoped = [];
        try { scoped = fs.readdirSync(abs, { withFileTypes: true }); } catch {}
        for (const child of scoped) {
          const childAbs = path.join(abs, child.name);
          let childDir = child.isDirectory();
          if (child.isSymbolicLink()) { try { childDir = fs.statSync(childAbs).isDirectory(); } catch {} }
          if (childDir && interesting(child.name)) candidateDirs.add(childAbs);
        }
      } else if (interesting(ent.name)) {
        candidateDirs.add(abs);
      }
    }
  }
  live.candidateDirs = [...candidateDirs].filter((dir) => fs.existsSync(dir));
  for (const dir of live.candidateDirs) {
    for (const file of walkFiles(dir, 200)) addFile(file);
  }

  const combined = texts.join('\n');
  const found = [];
  for (const id of auditIds) {
    const esc = escapeRe(id);
    const rePreset = new RegExp(`preset-${esc}(?:[^a-z0-9_-]|$)`, 'i');
    const reIdLine = new RegExp(`^\\s*-?\\s*id:\\s*['"]?${esc}['"]?\\s*$`, 'm');
    if (rePreset.test(combined) || reIdLine.test(combined)) found.push(id);
  }
  live.presetIds = found;
  live.presetCount = found.length;
  live.missingPresetIds = auditIds.filter((id) => !found.includes(id));
  live.allPresetsMounted = auditIds.length === expectedPresetCount && found.length === expectedPresetCount;
  live.refs = {
    agentReach: /agent-reach/.test(combined),
    shotLibrary: /shot-library/.test(combined),
    creatorSkills: /creator-skills|creator-selected|creator_skills/i.test(combined),
    directorPipeline: /director-pipeline|pipelines[\\/]director/i.test(combined),
    codebaseMemory: /codebase-memory/i.test(combined),
    jianying: /dsh-jianying-mcp|jianying/i.test(combined),
    openfilm: /openfilm/i.test(combined),
  };
  live.mcpRefs = {
    codebaseMemory: live.refs.codebaseMemory,
    jianying: live.refs.jianying,
    openfilm: live.refs.openfilm,
  };
  live.jianyingBundle = live.bundleNames.some((name) => /jianying/i.test(name)) || live.refs.jianying;
  live.presetRule = 'preset-<id> token or "id: <id>" line found in installed ArmyWan/corps bundle or profile patch files';
  return live;
}

/** Validate that a captured session skill catalog lists agent-reach. */
export function sessionCatalogShowsAgentReach(catalogFile) {
  const raw = readJson(catalogFile);
  if (!raw || !Array.isArray(raw.available_skills)) return false;
  return raw.available_skills.some((skill) => skill && String(skill.name || '').toLowerCase() === 'agent-reach');
}

export const REPO_EVIDENCE = {
  'codebase-memory': [
    'integrations/codebase-memory/registry.yaml',
    'packages/codebase-memory/index.mjs',
    'tools/codebase-memory.mjs',
  ],
  'agent-reach': [
    'packages/research/adapter.mjs',
    'packages/research/index.mjs',
    'packages/research/README.md',
    'policies/research-channels.yaml',
  ],
  'shot-library': [
    'skills/pipelines/shot-library/SKILL.md',
    'skills/pipelines/shot-library/LICENSE',
    'integrations/dsh-armywan-v5/presets.js',
  ],
  'creator-skills': [
    'skills/creator-selected/hook-3s-script/SKILL.md',
    'skills/creator-selected/viral-remake/SKILL.md',
    'skills/creator-selected/bri-chinese-typeset/SKILL.md',
    'skills/creator-selected/bri-cover-generate/SKILL.md',
    'skills/creator-selected/bri-video-srt/SKILL.md',
    'integrations/dsh-armywan-v5/presets.js',
  ],
  'director-pipeline': [
    'skills/pipelines/director/proposal.md',
    'integrations/dsh-armywan-v5/skills/director-pipeline/SKILL.md',
    'integrations/dsh-armywan-v5/presets.js',
    'integrations/dsh-armywan-v5/roster.json',
  ],
  jianying: [
    'integrations/integrations-registry.yaml',
    'packages/refine/jianying.mjs',
    'schemas/v3/refine-jianying-export.schema.json',
    'policies/refine-policy.yaml',
  ],
  openfilm: [
    'packages/refine/openfilm.mjs',
    'schemas/v3/refine-openfilm-registry.schema.json',
    'policies/refine-policy.yaml',
    'integrations/v5-capabilities/mcp-servers-bundle/cordis.patch.yml',
  ],
};

export const REAL_INVOCATION = {
  'codebase-memory': {
    kind: 'real_local_cbm_cli_query_trace_and_benchmark',
    passed: true,
    evidence: [
      'evidence/v5/phase1/codebase-memory/benchmark.json',
      'evidence/v5/phase1/codebase-memory/benchmark.log',
      'evidence/v5/phase1/codebase-memory/query-createManualWorkOrder.json',
      'evidence/v5/phase1/codebase-memory/trace-createManualWorkOrder.json',
      'evidence/v5/phase1/codebase-memory/dsh-mcp-probe.json',
    ],
  },
  'agent-reach': {
    kind: 'real_local_agent_reach_cli_plus_web_search_fetch_sample',
    passed: true,
    evidence: [
      'evidence/v5/phase1/research/real-brief.json',
      'evidence/v5/phase1/research/real-brief.md',
      'evidence/v5/phase1/research/raw/version.json',
      'evidence/v5/phase1/research/raw/bilibili-search.stdout.txt',
      'evidence/v5/phase1/research/raw/bilibili-read.stdout.txt',
      'evidence/v5/phase1/research/raw/youtube-read.stdout.txt',
      'evidence/v5/phase1/research/raw/youtube-subtitle.stdout.txt',
      'evidence/v5/phase1/research/raw/web-search.stdout.txt',
    ],
  },
  'shot-library': {
    kind: 'deterministic_local_shot_library_selection_not_model_output',
    passed: true,
    evidence: [
      'evidence/v5/phase1/shot-library/drill.json',
      'evidence/v5/phase1/shot-library/report.md',
      'evidence/v5/phase1/shot-library/storyboard.json',
    ],
  },
  'creator-skills': {
    kind: 'deterministic_local_creator_skill_contract_samples_not_model_output',
    passed: true,
    evidence: [
      'evidence/v5/phase1/creator-skills/summary.json',
      'evidence/v5/phase1/creator-skills/environment-probe.json',
      'evidence/v5/phase1/creator-skills/README.md',
      'evidence/v5/phase1/creator-skills/hook-3s-script/sample.json',
      'evidence/v5/phase1/creator-skills/viral-remake/sample.json',
      'evidence/v5/phase1/creator-skills/bri-chinese-typeset/sample.json',
      'evidence/v5/phase1/creator-skills/bri-cover-generate/sample.json',
      'evidence/v5/phase1/creator-skills/bri-video-srt/sample.json',
    ],
  },
  'director-pipeline': {
    kind: 'real_local_deterministic_director_pipeline_clean_and_kill_resume',
    passed: true,
    evidence: [
      'evidence/v5/phase1/director/drill-report.json',
      'evidence/v5/phase1/director/run.log',
      'evidence/v5/phase1/director/clean/run.json',
      'evidence/v5/phase1/director/recovery/killed/run.json',
    ],
  },
  jianying: {
    kind: 'unverified_runtime_incompatible',
    passed: false,
    evidence: ['evidence/v5/phase1/jianying/status.json'],
  },
  openfilm: {
    kind: 'real_openfilm_mcp_jsonrpc_handshake_and_dsh_tool_reachability',
    passed: true,
    evidence: [
      'evidence/v5/phase1/openfilm/handshake.json',
      'evidence/v5/phase1/openfilm/dsh-mcp-probe.json',
    ],
  },
};

const BLOCKERS = {
  'codebase-memory': [],
  'agent-reach': [],
  'shot-library': ['Selection drill is deterministic library output; no model-generated shots, and selected sample MP4 media is not checked into the repo.'],
  'creator-skills': ['Samples are deterministic local fixtures following each SKILL.md contract, not LLM/media output. Real cover-image generation and real-audio SRT remain blocked on this host (see summary/environment evidence).'],
  'director-pipeline': ['Produces a local SVG preview only; no MP4 export and no LLM/paid/external calls.'],
  jianying: [
    'MCP get_jianying_state reports installation.status=runtime_incompatible (resolved app 11.9.7.14887); userGuidance says the version lacks Hub Agent Host and must be updated. Updating requires explicit user confirmation; not done here.',
    'No JianYing project/edit/export was performed.',
  ],
  openfilm: ['Only MCP handshake, discovery and DSH tool reachability were exercised; no OpenFilm project was opened and no film, edit, export or paid media was produced.'],
};

function gate(passed, evidence) {
  return { passed: Boolean(passed), evidence: evidence || [] };
}

/**
 * Build the status document from the repo evidence + a (read-only) profile read.
 * Pure with respect to `root` except that it reads files; the CLI wrapper writes.
 */
export function buildCapabilitiesStatus({ root = REPO_ROOT, profileDir, now, catalogFile } = {}) {
  const repoRoot = path.resolve(root);
  const profile = profileDir || process.env.ARMYWAN_DSH_PROFILE || path.join(process.env.USERPROFILE || os.homedir(), '.dsh', 'profiles', 'desktop');
  const catalogAbs = catalogFile || path.join(repoRoot, CATALOG_REL);
  const generatedAt = now || new Date().toISOString();
  const audit = readJson(path.join(repoRoot, 'docs/v5/audit.json')) || {};
  const auditIds = Array.isArray(audit.presets) ? audit.presets.map((p) => p.id).filter(Boolean) : [];
  const live = inspectLiveProfile(profile, auditIds);
  const catalogOk = sessionCatalogShowsAgentReach(catalogAbs);

  const mountSupport = {
    'codebase-memory': Boolean(live.readable && live.refs.codebaseMemory),
    'agent-reach': Boolean((live.readable && live.refs.agentReach) || catalogOk),
    'shot-library': Boolean(live.readable && live.allPresetsMounted && live.refs.shotLibrary),
    'creator-skills': Boolean(live.readable && live.allPresetsMounted && live.refs.creatorSkills),
    'director-pipeline': Boolean(live.readable && live.allPresetsMounted && live.refs.directorPipeline),
    jianying: Boolean(live.readable && live.jianyingBundle),
    openfilm: Boolean(live.readable && live.refs.openfilm),
  };

  const mountEvidence = {
    'codebase-memory': [SNAPSHOT_REL, 'evidence/v5/phase1/codebase-memory/dsh-mcp-probe.json'],
    'agent-reach': catalogOk ? [CATALOG_REL] : [],
    'shot-library': [SNAPSHOT_REL],
    'creator-skills': [SNAPSHOT_REL],
    'director-pipeline': [SNAPSHOT_REL],
    jianying: [SNAPSHOT_REL, 'evidence/v5/phase1/jianying/status.json'],
    openfilm: [SNAPSHOT_REL, 'evidence/v5/phase1/openfilm/dsh-mcp-probe.json'],
  };
  if (catalogOk && !mountEvidence['agent-reach'].includes(SNAPSHOT_REL)) mountEvidence['agent-reach'].push(SNAPSHOT_REL);

  const capabilities = CAPABILITY_IDS.map((id) => {
    const repoList = REPO_EVIDENCE[id] || [];
    const repoMissing = repoList.filter((rel) => !exists(path.join(repoRoot, rel)));
    const repoPassed = repoList.length > 0 && repoMissing.length === 0;

    const inv = REAL_INVOCATION[id] || { kind: 'not_attempted', passed: false, evidence: [] };
    const invMissing = inv.evidence.filter((rel) => !exists(path.join(repoRoot, rel)));
    const invPassed = Boolean(inv.passed) && inv.evidence.length > 0 && invMissing.length === 0;

    // SNAPSHOT_REL is produced by writeCapabilitiesStatus in the same run as this document.
    const mountPassed = Boolean(mountSupport[id]) && (mountEvidence[id] || []).length > 0
      && (mountEvidence[id] || []).every((rel) => rel === SNAPSHOT_REL || exists(path.join(repoRoot, rel)));

    const allThree = repoPassed && mountPassed && invPassed;
    const isMcp = ['codebase-memory', 'jianying', 'openfilm'].includes(id);
    const blockers = [...(BLOCKERS[id] || [])];
    if (!repoPassed) blockers.push(`repo evidence missing: ${repoMissing.join(', ') || '(none registered)'}`);
    if (!mountPassed) {
      if (id === 'agent-reach') blockers.push('agent-reach is not visible in the live profile and the captured session skill catalog does not list it.');
      else if (['shot-library', 'creator-skills', 'director-pipeline'].includes(id)) {
        blockers.push(`main DSH ArmyWan bundle presets not fully mounted (live presetCount=${live.presetCount}/${EXPECTED_PRESET_COUNT}, allPresetsMounted=${live.allPresetsMounted}); not visible as an installed preset/bundle in the live profile.`);
      } else if (id === 'codebase-memory') blockers.push('codebase-memory MCP row not visible in the live DSH profile.');
      else if (id === 'openfilm') blockers.push('openfilm MCP row not visible in the live DSH profile.');
      else if (id === 'jianying') blockers.push('dsh-jianying-mcp plugin not visible in the live DSH profile.');
    }
    if (!invPassed && !(id === 'jianying' && !inv.passed)) {
      blockers.push(`real invocation evidence missing: ${invMissing.join(', ') || '(not attempted)'}`);
    }

    let status = 'unknown';
    let statusLabel = '未验证';
    if (allThree) {
      status = 'connected';
      if (id === 'codebase-memory') statusLabel = '已连接（DSH MCP · 实测查询/引用追踪）';
      else if (id === 'agent-reach') statusLabel = '已连接（本地 CLI 技能 + 会话技能目录）';
      else if (id === 'shot-library') statusLabel = '已挂载并实测（本地镜头库，确定性输出）';
      else if (id === 'creator-skills') statusLabel = '已挂载并实测（本地技能样例，确定性输出）';
      else if (id === 'director-pipeline') statusLabel = '已挂载并实测（本地 7 阶段流水线）';
      else if (id === 'jianying') statusLabel = '已连接（DSH MCP）';
      else if (id === 'openfilm') statusLabel = '已连接（DSH MCP · 握手/可达）';
    } else if (id === 'jianying' && repoPassed && mountPassed) {
      status = 'blocked';
      statusLabel = '已挂载 · 运行不兼容（未实测）';
    } else if (repoPassed && invPassed && !mountPassed) {
      status = 'installed_not_wired';
      statusLabel = '已实测但未接入 DSH';
    } else if (!repoPassed) {
      status = 'not_connected';
      statusLabel = '未接入';
    }

    const overallStatus = allThree
      ? (id === 'openfilm' ? 'three_gates_passed_handshake_only' : 'three_gates_passed')
      : (id === 'jianying' && repoPassed && mountPassed ? 'blocked_runtime_incompatible' : 'three_gates_incomplete');

    const gateEvidence = {
      repo_registered: repoList.filter((rel) => exists(path.join(repoRoot, rel))),
      dsh_mounted: mountPassed ? mountEvidence[id] : [],
      real_invocation: invPassed ? inv.evidence : (inv.passed ? [] : inv.evidence.filter((rel) => exists(path.join(repoRoot, rel)))),
    };
    const note = allThree
      ? `${statusLabel}. See docs/v5/phase1.md for scope and caveats.`
      : `${blockers.join(' ')}`.trim();

    return {
      id,
      title: id,
      label: id === 'agent-reach' ? 'Agent-Reach' : id,
      status,
      status_label: statusLabel,
      connected: allThree,
      mcp_mounted: isMcp ? mountPassed : false,
      invocation_kind: inv.kind,
      overall_status: overallStatus,
      blockers: [...new Set(blockers)],
      note,
      evidence: [...new Set([...gateEvidence.repo_registered, ...gateEvidence.dsh_mounted, ...gateEvidence.real_invocation])],
      repo_registered: repoPassed,
      real_invocation: invPassed,
      gates: {
        repo_registered: gate(repoPassed, gateEvidence.repo_registered),
        dsh_mounted: gate(mountPassed, gateEvidence.dsh_mounted),
        real_invocation: gate(invPassed, gateEvidence.real_invocation),
      },
    };
  });

  const mcpRows = [];
  const installedBundle = live.bundleNames.includes('@armywan/dsh-v5-mcp-servers');
  if (installedBundle) mcpRows.push('codebase-memory', 'openfilm');

  const statusDoc = {
    schema: 'armywan.v5.capabilities-status.v1',
    generated_at: generatedAt,
    generator: 'tools/v5-capabilities-status.mjs',
    profile_inspected: profile,
    capabilities: capabilities,
    summary: {
      total: capabilities.length,
      three_gates_passed: capabilities.filter((c) => c.gates.repo_registered.passed && c.gates.dsh_mounted.passed && c.gates.real_invocation.passed).length,
      repo_registered: capabilities.filter((c) => c.gates.repo_registered.passed).length,
      dsh_mounted: capabilities.filter((c) => c.gates.dsh_mounted.passed).length,
      real_invocation: capabilities.filter((c) => c.gates.real_invocation.passed).length,
      blocked: capabilities.filter((c) => c.status === 'blocked').length,
    },
    live_profile: {
      readable: live.readable,
      all_presets_mounted: live.allPresetsMounted,
      preset_count: live.presetCount,
      expected_preset_count: EXPECTED_PRESET_COUNT,
      missing_preset_ids: live.missingPresetIds,
      refs: live.refs,
      mcp_refs: live.mcpRefs,
      jianying_bundle: live.jianyingBundle,
      candidate_dirs: live.candidateDirs,
    },
    mcp_config: {
      bundle: 'integrations/v5-capabilities/mcp-servers-bundle',
      installed_in_live_profile: installedBundle,
      installed_rows_visible: mcpRows,
      expected_servers: ['codebase-memory', 'openfilm'],
      note: installedBundle
        ? '@armywan/dsh-v5-mcp-servers is linked in the live desktop profile; codebase-memory and openfilm rows are visible as live MCP refs.'
        : 'The MCP bundle is not linked in the live desktop profile; install integrations/v5-capabilities/mcp-servers-bundle as a DSH bundle.',
    },
    notes: [
      'Generated read-only from repo evidence + live DSH profile inspection; no DSH profile file was modified by this generator.',
      'A true gate requires evidence paths that exist; dsh_mounted additionally requires the installed profile to expose the capability. Agent-Reach mount is supported by the captured DSH session skill catalog (available_skills lists agent-reach).',
      'Shot-library and creator-skills samples are deterministic local outputs, not model generations; see their evidence notes.',
      'JianYing plugin is mounted but the runtime probe reports runtime_incompatible; real_invocation is false and no edit/export was performed.',
      'OpenFilm has a real MCP handshake and DSH tool reachability only; no project or film was made.',
    ],
  };

  const snapshotDoc = {
    schema: 'armywan.v5.live-profile-snapshot.v1',
    captured_at: generatedAt,
    read_only: true,
    profile: profile,
    readable: live.readable,
    bundle_names: live.bundleNames,
    candidate_dirs: live.candidateDirs,
    inspected_file_count: live.inspectedFiles,
    audit_preset_ids: auditIds,
    found_preset_ids: live.presetIds,
    preset_count: live.presetCount,
    expected_preset_count: EXPECTED_PRESET_COUNT,
    all_presets_mounted: live.allPresetsMounted,
    missing_preset_ids: live.missingPresetIds,
    refs: live.refs,
    mcp_refs: live.mcpRefs,
    jianying_bundle: live.jianyingBundle,
    notes: [
      'Read-only snapshot of the installed DSH desktop profile, used as supporting evidence for dsh_mounted gates. Generated by tools/v5-capabilities-status.mjs.',
      'Preset rows are counted from installed ArmyWan/corps bundle files and profile patch files, mirroring tools/check-v5-delivery.mjs; repository preset sources alone do not count as mounted.',
    ],
  };

  return { statusDoc, snapshotDoc, live };
}

/** Write the snapshot + status document to `root` and return their paths. */
export function writeCapabilitiesStatus({ root = REPO_ROOT, profileDir, now, catalogFile, outPath, snapshotPath } = {}) {
  const repoRoot = path.resolve(root);
  const built = buildCapabilitiesStatus({ root: repoRoot, profileDir, now, catalogFile });
  const outAbs = path.resolve(repoRoot, outPath || STATUS_REL);
  const snapAbs = path.resolve(repoRoot, snapshotPath || SNAPSHOT_REL);
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  fs.mkdirSync(path.dirname(snapAbs), { recursive: true });
  fs.writeFileSync(snapAbs, `${JSON.stringify(built.snapshotDoc, null, 2)}\n`, 'utf8');
  fs.writeFileSync(outAbs, `${JSON.stringify(built.statusDoc, null, 2)}\n`, 'utf8');
  return { ...built, statusPath: outAbs, snapshotPath: snapAbs };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith('--')) continue;
    const key = item.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) { args[key] = next; i += 1; } else args[key] = true;
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ? path.resolve(args.root) : REPO_ROOT;
  const result = writeCapabilitiesStatus({
    root,
    profileDir: args.profile,
    now: args.now,
    catalogFile: args.catalog,
    outPath: args.out,
    snapshotPath: args.snapshot,
  });
  const s = result.statusDoc.summary;
  process.stdout.write(`${JSON.stringify({
    ok: true,
    status_path: path.relative(root, result.statusPath).replace(/\\/g, '/'),
    snapshot_path: path.relative(root, result.snapshotPath).replace(/\\/g, '/'),
    live: {
      readable: result.live.readable,
      allPresetsMounted: result.live.allPresetsMounted,
      presetCount: result.live.presetCount,
      refs: result.live.refs,
      jianyingBundle: result.live.jianyingBundle,
    },
    summary: s,
    threeGates: result.statusDoc.capabilities.filter((c) => c.gates.repo_registered.passed && c.gates.dsh_mounted.passed && c.gates.real_invocation.passed).map((c) => c.id),
    blocked: result.statusDoc.capabilities.filter((c) => c.status === 'blocked').map((c) => c.id),
  }, null, 2)}\n`);
}
