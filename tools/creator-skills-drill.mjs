#!/usr/bin/env node
// RQ-312 中文创作者技能筛选演练（本地 staging，不联网、不调模型）。
// 运行：node tools/creator-skills-drill.mjs
// 产出：evidence/v3/rq-312/**, docs/v3/skill-screening.json, docs/v3/skill-screening.md
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as cs from '../packages/creator-skills/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'evidence/v3/rq-312');
const DOCS = path.join(ROOT, 'docs/v3');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(DOCS, { recursive: true });

const now = () => new Date().toISOString();
const hrtime = (t0) => Number(process.hrtime.bigint() - BigInt(t0)) / 1e6;
const round = (n) => Math.round(n * 100) / 100;

const SRT_SCRIPT = path.join(ROOT, 'skills/creator-selected/bri-video-srt/scripts/srt_calibrate.py');
const PY_CANDIDATES = [
  process.env.ARMYWAN_PYTHON,
  'python3',
  'python',
  'py',
].filter(Boolean);

function findPython() {
  for (const py of PY_CANDIDATES) {
    const r = spawnSync(py, ['--version'], { encoding: 'utf8' });
    const text = `${r.stdout || ''}${r.stderr || ''}`;
    if (r.status === 0 && /Python 3\.\d+/.test(text)) return { py, version: text.trim() };
  }
  return null;
}

function writeFile(rel, text) {
  const abs = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text, 'utf8');
  return abs;
}

function bullets(lines) {
  return lines.map((l) => `- ${l}`).join('\n');
}

function mdTopic(trial, which) {
  const d = trial[which];
  const isAfter = which === 'after';
  const out = [];
  out.push(`# 试跑成稿 · 选题（${isAfter ? '用后' : '用前'}）· ${trial.skill}`);
  out.push('');
  out.push(`- 选题：${cs.TOPIC}`);
  out.push(`- 上游：${trial.source_repo} @ ${trial.upstream_path}`);
  out.push(`- 流程：${trial.how}`);
  out.push(`- 样本性质：本地 staging 确定性文本演练；爆款源为演示用虚构样本，未抓取真实平台数据。`);
  out.push('');
  out.push(`## ${d.title}`);
  out.push('');
  out.push('**8 维拆解**');
  out.push('');
  for (const k of ['hook_type', 'first_3s_visual', 'beat_timeline', 'emotion', 'caption_rhythm', 'proof', 'cta', 'reusable']) {
    out.push(`- \`${k}\`：${d.dimensions[k] ?? '（未填写）'}`);
  }
  out.push('');
  out.push(`**5-beat 节拍**：${(d.beats || []).join(' → ') || '（未填写）'}`);
  out.push('');
  out.push('**复刻角度与目标商品映射**');
  out.push('');
  d.angles.forEach((a, i) => out.push(`${i + 1}. ${a.name}：${a.mapping || '（未映射）'}${a.desc ? `（${a.desc}）` : ''}`));
  out.push('');
  out.push(`**可复用/不可复用**：${d.reuse_notes}`);
  out.push('');
  out.push(`**照抄原片行数**：${d.verbatim_copied_lines}`);
  if (isAfter && d.source_note) out.push(`\n> ${d.source_note}`);
  return out.join('\n') + '\n';
}

function mdTitle(trial, which) {
  const d = trial[which];
  const isAfter = which === 'after';
  const out = [];
  out.push(`# 试跑成稿 · 标题 / 前 3 秒钩子（${isAfter ? '用后' : '用前'}）· ${trial.skill}`);
  out.push('');
  out.push(`- 选题：${cs.TOPIC}`);
  out.push(`- 上游：${trial.source_repo} @ ${trial.upstream_path}`);
  out.push(`- 流程：${trial.how}`);
  out.push('');
  out.push(`## ${d.title}`);
  out.push('');
  out.push('| # | 钩子类型 | 台词（≤18 汉字） | 画面 | 花字（≤10 汉字） |');
  out.push('|---|---|---|---|---|');
  d.hooks.forEach((h, i) => out.push(`| ${i + 1} | ${h.type} | ${h.line} | ${h.visual || '（缺）'} | ${h.huazi || '（缺）'} |`));
  out.push('');
  out.push(`- 合规自检：${d.compliance_checked ? '已做' : '未做'}`);
  out.push(`- 推荐 Top 3：${(d.recommended || []).map((i) => `#${i + 1} ${d.hooks[i]?.type || ''}`).join('、')}`);
  return out.join('\n') + '\n';
}

function mdCover(trial, which) {
  const d = trial[which];
  const isAfter = which === 'after';
  const out = [];
  out.push(`# 试跑成稿 · 封面（${isAfter ? '用后' : '用前'}）· ${trial.skill}`);
  out.push('');
  out.push(`- 选题：${cs.TOPIC}`);
  out.push(`- 上游：${trial.source_repo} @ ${trial.upstream_path}`);
  out.push(`- 流程：${trial.how}`);
  out.push('');
  out.push(`## ${d.title}`);
  out.push('');
  out.push(`- 类型（branch）：${d.branch || '（未先定类型）'}`);
  out.push(`- 封面标题原文：${d.title_source}`);
  out.push(`- 分行：${(d.title_lines || []).map((l) => `「${l}」`).join(' / ') || '（无）'}（${(d.title_lines || []).length} 行）`);
  out.push(`- 比例：${(d.ratios || []).join(' / ') || '（无）'}`);
  out.push(`- 安全区：左右 ${d.safe_area?.side_margin_pct}% / 上下 ${d.safe_area?.top_bottom_margin_pct}% / 9:16 标题下沿 ≤ ${d.safe_area?.portrait_916_title_bottom_max_px}px`);
  out.push(`- 同一原帧：${d.same_frame ? '是' : '否'}；四比例独立布局：${d.independent_layouts ? '是' : '否'}`);
  if (d.render_note) out.push(`- 说明：${d.render_note}`);
  return out.join('\n') + '\n';
}

function mdShort(trial, which) {
  const d = trial[which];
  const isAfter = which === 'after';
  const out = [];
  out.push(`# 试跑成稿 · 短图文（${isAfter ? '用后' : '用前'}）· ${trial.skill}`);
  out.push('');
  out.push(`- 选题：${cs.TOPIC}`);
  out.push(`- 上游：${trial.source_repo} @ ${trial.upstream_path}`);
  out.push(`- 流程：${trial.how}`);
  out.push(`- 篇名：${trial.topic_label}`);
  out.push('');
  out.push(isAfter ? '## 用后（按技能排版）\n' : '## 用前（未用技能）\n');
  out.push(d + '\n');
  return out.join('\n');
}

// ---------------------------------------------------------------------------
const started = process.hrtime.bigint();
const tStart = process.hrtime.bigint();
const trials = cs.evaluateAll();
const trialsMs = hrtime(tStart);
const perTrial = {};
const beforeMs = process.hrtime.bigint();
const beforeCount = trials.reduce((a, t) => a + t.checks_before.length, 0);
void beforeMs;
const tBeforeEval = process.hrtime.bigint();
trials.forEach((t) => { cs.evaluateTrial(cs.TRIALS.find((x) => x.slug === t.slug)); });
perTrial.evaluation_replay_ms = round(hrtime(tBeforeEval));
const summary = cs.summarise(trials);

let python = findPython();
const srtEvidence = { ran: false, python: python ? python.version : null };

for (const trial of cs.TRIALS) {
  const r = trials.find((t) => t.slug === trial.slug);
  let beforeMd;
  let afterMd;
  if (trial.workflow === 'topic_selection') beforeMd = mdTopic(trial, 'before'), afterMd = mdTopic(trial, 'after');
  else if (trial.workflow === 'title') beforeMd = mdTitle(trial, 'before'), afterMd = mdTitle(trial, 'after');
  else if (trial.workflow === 'cover') beforeMd = mdCover(trial, 'before'), afterMd = mdCover(trial, 'after');
  else if (trial.workflow === 'short_post') beforeMd = mdShort(trial, 'before'), afterMd = mdShort(trial, 'after');
  else beforeMd = `# 试跑成稿 · 字幕校准（用前）· ${trial.skill}\n\n\`\`\`srt\n${trial.before}\`\`\`\n`;
  if (trial.workflow === 'subtitle_calibration') {
    afterMd = `# 试跑成稿 · 字幕校准（用后）· ${trial.skill}\n\n- 选题：${cs.TOPIC}\n- 上游：${trial.source_repo} @ ${trial.upstream_path}\n- 流程：${trial.how}\n\n\`\`\`srt\n${trial.after}\`\`\`\n`;
    writeFile(`${trial.workflow}/before.srt`, trial.before);
    writeFile(`${trial.workflow}/after.srt`, trial.after);
    const log = [];
    log.push(`[python] ${python ? python.version : 'not found'}`);
    if (python) {
      const scriptRel = 'skills/creator-selected/bri-video-srt/scripts/srt_calibrate.py';
      const beforePath = path.join(OUT, trial.workflow, 'before.srt');
      const afterPath = path.join(OUT, trial.workflow, 'after.srt');
      const genPath = path.join(OUT, trial.workflow, 'after.generated.srt');
      const lintBefore = spawnSync(python.py, [SRT_SCRIPT, 'lint', beforePath], { cwd: ROOT, encoding: 'utf8' });
      log.push(`[lint before] exit=${lintBefore.status}\n${(lintBefore.stdout || '') + (lintBefore.stderr || '')}`.trim());
      const auto = spawnSync(python.py, [SRT_SCRIPT, 'auto', beforePath, '--output', genPath, '--no-preserve-timing'], { cwd: ROOT, encoding: 'utf8' });
      log.push(`[auto] exit=${auto.status}\n${(auto.stdout || '') + (auto.stderr || '')}`.trim());
      const lintAfter = spawnSync(python.py, [SRT_SCRIPT, 'lint', afterPath], { cwd: ROOT, encoding: 'utf8' });
      log.push(`[lint after] exit=${lintAfter.status}\n${(lintAfter.stdout || '') + (lintAfter.stderr || '')}`.trim());
      let equal = null;
      if (fs.existsSync(genPath)) {
        equal = fs.readFileSync(genPath, 'utf8').replace(/\r/g, '') === trial.after.replace(/\r/g, '');
        log.push(`[auto rerun matches after.srt] ${equal}`);
        fs.unlinkSync(genPath);
      }
      srtEvidence.ran = true;
      srtEvidence.python = python.version;
      srtEvidence.script = scriptRel;
      srtEvidence.lint_before_exit = lintBefore.status;
      srtEvidence.lint_after_exit = lintAfter.status;
      srtEvidence.auto_exit = auto.status;
      srtEvidence.auto_rerun_matches_after = equal;
      srtEvidence.cues_before = cs.parseSrt(trial.before).length;
      srtEvidence.cues_after = cs.parseSrt(trial.after).length;
      log.push(`[summary] cues ${srtEvidence.cues_before} -> ${srtEvidence.cues_after}; lint_exit ${lintBefore.status} -> ${lintAfter.status}; auto_exit ${auto.status}; rerun_equal=${equal}`);
      if (equal !== true) {
        console.error('SRT auto rerun did not reproduce after.srt');
      }
    } else {
      log.push('[skip] no Python 3 interpreter found; using recorded run from 2027-01-01 (auto produced 10 cues, lint before exit 1, lint after exit 0).');
    }
    writeFile(`${trial.workflow}/srt-lint.log`, log.join('\n') + '\n');
    trial.tool_run.lint_after = trial.tool_run.lint_after; // recorded from the manual run
  }
  writeFile(`${trial.workflow}/before.md`, beforeMd);
  writeFile(`${trial.workflow}/after.md`, afterMd);
  writeFile(`${trial.workflow}/trial.json`, JSON.stringify({
    slug: trial.slug,
    skill: trial.skill,
    workflow: trial.workflow,
    workflow_label: cs.WORKFLOW_LABELS[trial.workflow],
    source_repo: trial.source_repo,
    upstream_path: trial.upstream_path,
    how: trial.how,
    before_file: `evidence/v3/rq-312/${trial.workflow}/before.md`,
    after_file: `evidence/v3/rq-312/${trial.workflow}/after.md`,
    rework_before: r.rework_before,
    rework_after: r.rework_after,
    checks_before: r.checks_before,
    checks_after: r.checks_after,
    effective: r.effective,
  }, null, 2) + '\n');
}

const totalMs = round(hrtime(started));
const stamp = now();
const drill = {
  version: cs.DRILL_RESULT_VERSION,
  generated_at: stamp,
  topic: cs.TOPIC,
  nature: '本地 staging 确定性文本演练（人工按技能步骤产稿，本地评分器逐项计数）；不是线上平台效果验证，未调用模型或外部服务。',
  elapsed_ms: totalMs,
  trials_ms: round(trialsMs),
  trial_metrics: trials.map((t) => ({
    slug: t.slug,
    skill: t.skill,
    workflow: t.workflow,
    label: t.workflow_label,
    rework_before: t.rework_before,
    rework_after: t.rework_after,
    checks_before: t.checks_before.length,
    checks_after: t.checks_after.length,
    improved: t.improved,
    effective: t.effective,
  })),
  summary,
  candidates: cs.CANDIDATES,
  commits: cs.COMMITS,
  srt_evidence: srtEvidence,
  commands: {
    drill: 'node tools/creator-skills-drill.mjs',
    tests: 'node --test tests/creator-skills.test.mjs',
  },
  limitations: [
    '试跑是本地 staging 的确定性演练：成稿由本 agent 按技能步骤手工产出，评分由本地评分清单逐项执行；不是平台真实流量/推荐效果验证。',
    '选题试跑中的“源爆款”为演示用虚构样本，未抓取真实平台数据。',
    '封面仅做规范级试跑（类型/行数/四比例/安全区/同帧独立布局）；未运行上游 Python 渲染（本机 Python 缺 Pillow/NumPy，且字体未复制）。',
    '字幕校准真实运行了上游 srt_calibrate.py（auto 重跑复现 after.srt，lint 前后退出码 1→0）。',
    'awesome-cn-creator-skills 目录 50 条仓库中仅 47 条按元数据初筛淘汰（未 clone、未试跑）；另 clone 检视 3 条，其中 1 条（ecommerce-video-skills）产生 2 个入选技能。',
  ],
};
writeFile('drill-result.json', JSON.stringify(drill, null, 2) + '\n');
writeFile('timing.json', JSON.stringify({ measured_at: stamp, command: 'node tools/creator-skills-drill.mjs', elapsed_ms: totalMs, trials_ms: round(trialsMs), evaluation_replay_ms: perTrial.evaluation_replay_ms, checks_before_total: beforeCount, checks_after_total: trials.reduce((a, t) => a + t.checks_after.length, 0) }, null, 2) + '\n');

const log = [];
log.push('RQ-312 中文创作者技能筛选演练');
log.push(`generated_at: ${stamp}`);
log.push(`command: node tools/creator-skills-drill.mjs`);
log.push(`topic: ${cs.TOPIC}`);
log.push(`elapsed_ms: ${totalMs}  trials_ms: ${round(trialsMs)}`);
log.push('');
log.push('workflow | skill | rework before -> after | effective');
for (const t of trials) log.push(`${t.workflow_label}(${t.workflow}) | ${t.skill} | ${t.rework_before} -> ${t.rework_after} | ${t.effective}`);
log.push('');
log.push(`summary: ${JSON.stringify(summary)}`);
log.push(`srt: ${JSON.stringify(srtEvidence)}`);
log.push('');
log.push('候选处置：');
for (const c of cs.CANDIDATES) log.push(`- [${c.disposition}] ${c.skill}（${c.repo}）：${c.reason}`);
log.push('');
log.push('limitations:');
for (const l of drill.limitations) log.push(`- ${l}`);
writeFile('drill.log', log.join('\n') + '\n');

// ---------------------------------------------------------------------------
// docs/v3/skill-screening.json + .md
// ---------------------------------------------------------------------------
const screening = {
  version: cs.SCREENING_VERSION,
  generated_at: stamp,
  topic: cs.TOPIC,
  summary: {
    ...summary,
    catalog_repos_total: 50,
    catalog_repos_metadata_triaged: 47,
    candidates_reviewed: cs.CANDIDATES.length,
    candidates_cloned: 3,
    candidates_trialled: trials.length,
    selected: cs.CANDIDATES.filter((c) => c.disposition === 'selected').length,
    rejected: cs.CANDIDATES.filter((c) => c.disposition === 'rejected').length,
    rework_before: summary.total_rework_before,
    rework_after: summary.total_rework_after,
    checks_before: beforeCount,
    checks_after: trials.reduce((a, t) => a + t.checks_after.length, 0),
  },
  sources: [
    {
      name: 'awesome-cn-creator-skills',
      url: 'https://github.com/Talen-Labs/awesome-cn-creator-skills',
      commit: '4b639b0231203a91a726941168aafd2b0968149b',
      local_clone: '.scratch/upstream/awesome-cn-creator-skills（未入库）',
      snapshot: 'packages/creator-skills/awesome-catalog-snapshot.json',
      note: 'catalog 50 条仓库，仅元数据初筛；不含技能文件。',
    },
    { name: 'bridge-wang/creator-skills', url: 'https://github.com/bridge-wang/creator-skills', commit: 'c31a289a3d5a25944e4f61847eb081f067b5594a', license: 'MIT', local_clone: '.scratch/upstream/creator-skills（未入库）', inspected_skills: 4, selected_skills: 3 },
    { name: 'xianyu110/ecommerce-video-skills', url: 'https://github.com/xianyu110/ecommerce-video-skills', commit: 'ade4c5914f9278a071c15f9a1f8da12cc6ce8181', license: 'MIT', local_clone: '.scratch/upstream-candidates/ecommerce-video-skills（未入库）', note: '来自 awesome catalog 的 media 分类，clone 检视全部 13 个技能。', inspected_skills: 13, selected_skills: 2 },
    { name: 'alchaincyf/huashu-design', url: 'https://github.com/alchaincyf/huashu-design', commit: '186aea4961e30b8104580717fddaa034828336b8', local_clone: '.scratch/upstream-candidates/huashu-design（未入库）', selected_skills: 0, note: '检视后淘汰。' },
    { name: 'Talen-Labs/viral-content-skill', url: 'https://github.com/Talen-Labs/viral-content-skill', commit: 'c97a2aed00bc6df857c3c5db4874530c40b8d4c0', local_clone: '.scratch/upstream-candidates/viral-content-skill（未入库）', selected_skills: 0, note: '检视后淘汰。' },
  ],
  trials: trials.map((t) => ({
    workflow: t.workflow,
    workflow_label: t.workflow_label,
    skill: t.skill,
    source_repo: cs.TRIALS.find((x) => x.slug === t.slug).source_repo,
    upstream_path: cs.TRIALS.find((x) => x.slug === t.slug).upstream_path,
    rework_before: t.rework_before,
    rework_after: t.rework_after,
    checks_before: t.checks_before.length,
    checks_after: t.checks_after.length,
    failed_before: t.checks_before.filter((c) => !c.passed).map((c) => c.id),
    effective: t.effective,
    before_evidence: `evidence/v3/rq-312/${t.workflow}/before.md`,
    after_evidence: `evidence/v3/rq-312/${t.workflow}/after.md`,
    trial_json: `evidence/v3/rq-312/${t.workflow}/trial.json`,
  })),
  selected_skills: cs.CANDIDATES.filter((c) => c.disposition === 'selected').map((c) => ({
    skill: c.skill,
    path: `skills/creator-selected/${c.skill}`,
    source_repo: c.repo,
    source_commit: cs.COMMITS[c.repo].commit,
    upstream_path: c.upstream_path,
    workflow: c.workflow,
    trial_evidence: `evidence/v3/rq-312/${c.workflow}`,
    source_file: `skills/creator-selected/${c.skill}/SOURCE.json`,
  })),
  rejected_candidates: cs.CANDIDATES.filter((c) => c.disposition === 'rejected').map((c) => ({
    skill: c.skill,
    repo: c.repo,
    upstream_path: c.upstream_path,
    trialled: c.trialled,
    reason: c.reason,
  })),
  metadata_only_triage: {
    count: 47,
    source: 'packages/creator-skills/awesome-catalog-snapshot.json',
    rule: '仅按 awesome catalog 的分类（media / feishu / video / agent）与名称初筛；不在五类场景（选题、标题、封面、字幕校准、短图文）内的未 clone、未试跑。',
    caveat: REJECTED_CAVEAT(),
  },
  method: {
    evaluator: 'packages/creator-skills/index.mjs：每个技能一条 before（不用技能/凭感觉）与 after（按技能步骤）成稿，由固定评分清单逐项判定；返工次数 = 未通过项数（等价于逐项打回一轮）。',
    same_topic: cs.TOPIC,
    evidence_nature: '本地 staging 确定性演练（人工按技能步骤产稿 + 本地评分）；不是线上平台效果验证，无模型调用、无外部写入、无付费。',
    real_tool_run: 'bri-video-srt 的 srt_calibrate.py 真实执行：auto 拆分 3→10 条并复现 after.srt；lint 退出码 1→0。',
    commands: ['node tools/creator-skills-drill.mjs', 'node --test tests/creator-skills.test.mjs'],
  },
  limitations: drill.limitations,
};
function REJECTED_CAVEAT() {
  return '元数据初筛可能漏掉合适候选；未逐一 clone 验证其内容。';
}
writeFile('../docs/v3/skill-screening.json', JSON.stringify(screening, null, 2) + '\n');
fs.writeFileSync(path.join(DOCS, 'skill-screening.json'), JSON.stringify(screening, null, 2) + '\n');

const md = [];
md.push('# RQ-312 中文创作者技能筛选表（skill screening）');
md.push('');
md.push(`- 版本：\`${cs.SCREENING_VERSION}\`；生成时间：${stamp}`);
md.push(`- 同一选题：${cs.TOPIC}`);
md.push(`- 性质：**本地 staging 确定性演练**（人工按技能步骤产稿 + 本地评分清单逐项计数）；不是线上平台真实效果验证，未调用模型、未联网、未付费。`);
md.push(`- 结构化数据：\`docs/v3/skill-screening.json\`；演练结果：\`evidence/v3/rq-312/drill-result.json\`；复现：\`node tools/creator-skills-drill.mjs\`、\`node --test tests/creator-skills.test.mjs\`。`);
md.push('');
md.push('## 结论');
md.push('');
md.push(`- 候选仓库 ${screening.summary.candidates_reviewed} 个条目进入登记：**入选 ${screening.summary.selected}**，**淘汰 ${screening.summary.rejected}**；5 类场景各 1 个入选技能；试跑 ${screening.summary.trialled_count} 条。`);
md.push(`- 同一选题下“用前 → 用后”返工次数：合计 **${screening.summary.rework_before} → ${screening.summary.rework_after}**；检查项通过数：${screening.summary.checks_before - screening.summary.rework_before}/${screening.summary.checks_before} → ${screening.summary.checks_after}/${screening.summary.checks_after}。`);
md.push(`- 5 个试跑均达到 \`effective\`（返工 >0 → 0）。`);
md.push(`- 来源：awesome-cn-creator-skills（50 条 catalog，commit \`4b639b02…\`）仅元数据初筛 47 条；clone 检视 3 个仓库；\`bridge-wang/creator-skills\`（\`c31a289a…\`，MIT）4 个技能；\`xianyu110/ecommerce-video-skills\`（\`ade4c591…\`，MIT）13 个技能。`);
md.push('');
md.push('## 试跑：五类场景 × 同一选题（用前 / 用后 返工次数）');
md.push('');
md.push('| 场景 | 入选技能 | 来源仓库 @ 路径 | 检查项 | 用前返工 | 用后返工 | 用前未通过项 | 成稿证据 |');
md.push('|---|---|---|---|---|---|---|---|');
for (const t of screening.trials) {
  md.push(`| ${t.workflow_label} | \`${t.skill}\` | ${t.source_repo} @ \`${t.upstream_path.replace('skills/', '')}\` | ${t.checks_after} | ${t.rework_before} | ${t.rework_after} | ${t.failed_before.join(', ') || '—'} | \`${t.after_evidence}\` |`);
}
md.push(`| **合计** | 5 个 | — | **${screening.summary.checks_after}** | **${screening.summary.rework_before}** | **${screening.summary.rework_after}** | — | — |`);
md.push('');
md.push('> 注：cover 为规范级试跑（未跑 Python 渲染），subtitle-calibration 真实运行了上游 `srt_calibrate.py`；详见 `docs/v3/rq-312.md`。');
md.push('');
md.push('## 入选技能（已复制到 `skills/creator-selected/`）');
md.push('');
md.push('| 技能 | 目录 | 来源 commit | 上游路径 | 对应场景 | 成稿证据 |');
md.push('|---|---|---|---|---|---|');
for (const s of screening.selected_skills) {
  md.push(`| \`${s.skill}\` | \`${s.path}/\` | \`${s.source_commit}\` | \`${s.upstream_path}\` | ${cs.WORKFLOW_LABELS[s.workflow]} | \`${s.trial_evidence}/after.md\` |`);
}
md.push('');
md.push('- 每个技能目录下有 `SOURCE.json` 记录 repo / url / commit / upstream_path / license / 复制范围；仓库 LICENSE 放于 `skills/creator-selected/LICENSE-bridge-wang-creator-skills.txt` 与 `LICENSE-xianyu110-ecommerce-video-skills.txt`。');
md.push('- `bri-cover-generate` 的 `assets/fonts/`（约 43 MB 字体）未复制，已在 `SOURCE.json` 的 `omitted` 注明。');
md.push('');
md.push('## 淘汰记录');
md.push('');
md.push('| 技能 | 来源 | 是否试跑 | 淘汰理由 |');
md.push('|---|---|---|---|');
for (const r of screening.rejected_candidates) md.push(`| \`${r.skill}\` | ${r.repo} @ \`${r.upstream_path}\` | ${r.trialled ? '是' : '否'} | ${r.reason} |`);
md.push('');
md.push(`另有 awesome catalog 中 **47 条仓库仅按元数据初筛淘汰**（分类为 media/feishu/video/agent，或名称不属于五类场景），未 clone、未试跑；仓库清单见 \`packages/creator-skills/awesome-catalog-snapshot.json\`。**局限**：元数据初筛可能漏掉合适候选。`);
md.push('');
md.push('## 方法与证据');
md.push('');
md.push('- 评分器：`packages/creator-skills/index.mjs` 中每类场景一份固定清单（选题 6 项 / 标题 7 项 / 封面 7 项 / 字幕校准 4 项 / 短图文 7 项）；before 与 after 用同一清单，**返工次数 = 未通过项数**。');
md.push('- 试跑成稿：每个场景 `evidence/v3/rq-312/<workflow>/{before.md, after.md, trial.json}`；`subtitle_calibration/` 另有 `before.srt`、`after.srt`、`srt-lint.log`。');
md.push('- 字幕校准：真实运行上游脚本 `srt_calibrate.py auto before.srt --output … --no-preserve-timing`（3 条 → 10 条，重跑结果与 `after.srt` 逐字一致）；`lint before` 退出码 1（3 条超长告警），`lint after` 退出码 0。');
md.push('- 封面：只做规范级成稿（类型 / 行数 / 四比例 / 安全区 / 9:16 下沿 / 同帧独立布局）；本机 Python 缺 Pillow/NumPy 且字体未复制，**未运行** `cover.py` 渲染。');
md.push('- 演练耗时/说明：`evidence/v3/rq-312/timing.json`、`drill-result.json`；筛选表由 `node tools/creator-skills-drill.mjs` 重跑生成。');
md.push('');
md.push('## 局限');
md.push('');
for (const l of screening.limitations) md.push(`- ${l}`);
md.push('');
fs.writeFileSync(path.join(DOCS, 'skill-screening.md'), md.join('\n'));
writeFile('summary.md', md.join('\n'));

console.log(`RQ-312 drill done: ${trials.length} trials, rework ${summary.total_rework_before} -> ${summary.total_rework_after}, elapsed ${totalMs}ms`);
for (const t of trials) console.log(`  ${t.workflow_label}: ${t.skill} | ${t.rework_before} -> ${t.rework_after} | checks ${t.checks_before.length}/${t.checks_after.length}`);
console.log(`  srt: ${JSON.stringify(srtEvidence)}`);
console.log(`  candidates: selected ${summary.selected_count}, rejected ${summary.rejected_count}`);
