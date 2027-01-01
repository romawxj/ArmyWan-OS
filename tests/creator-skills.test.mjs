// RQ-312 中文创作者技能筛选：单元/证据测试。
// 运行：node --test tests/creator-skills.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cs from '../packages/creator-skills/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const han = (s) => (String(s).match(/[\u4e00-\u9fff]/g) || []).length;
const afterOf = (workflow) => cs.TRIALS.find((t) => t.workflow === workflow).after;

test('候选登记：5 入选 / 14 淘汰，每条都有来源与理由', () => {
  assert.equal(cs.CANDIDATES.length, 19);
  const selected = cs.CANDIDATES.filter((c) => c.disposition === 'selected');
  const rejected = cs.CANDIDATES.filter((c) => c.disposition === 'rejected');
  assert.equal(selected.length, 5);
  assert.equal(rejected.length, 14);
  assert.equal(new Set(cs.CANDIDATES.map((c) => c.id)).size, 19);
  for (const c of cs.CANDIDATES) {
    assert.ok(c.repo && c.skill && c.upstream_path, `缺少来源：${c.id}`);
    assert.ok(typeof c.reason === 'string' && c.reason.length >= 8, `淘汰/入选理由过短：${c.id}`);
    assert.equal(c.trialled, c.disposition === 'selected');
  }
  // 入选必须来自已验证 commit 的两个仓库
  for (const c of selected) {
    assert.ok(cs.COMMITS[c.repo], `未登记 commit 的仓库：${c.repo}`);
    assert.ok(c.reason.includes('返工') || c.reason.includes('lint') || c.reason.includes('试跑'), `入选理由缺少试跑依据：${c.id}`);
  }
});

test('五类场景各有一个入选技能，且与试跑一一对应', () => {
  const selected = cs.CANDIDATES.filter((c) => c.disposition === 'selected');
  const workflows = selected.map((c) => c.workflow).sort();
  assert.deepEqual(workflows, ['cover', 'short_post', 'subtitle_calibration', 'title', 'topic_selection']);
  assert.equal(new Set(selected.map((c) => c.workflow)).size, 5);
  for (const c of selected) {
    const t = cs.TRIALS.find((x) => x.workflow === c.workflow);
    assert.ok(t, `没有试跑：${c.workflow}`);
    assert.equal(t.skill, c.skill);
    assert.equal(t.source_repo, c.repo);
    assert.equal(t.upstream_path, c.upstream_path);
  }
  assert.deepEqual(Object.keys(cs.WORKFLOW_LABELS).sort(), ['cover', 'short_post', 'subtitle_calibration', 'title', 'topic_selection']);
});

test('入选技能已复制，SKILL.md 与 SOURCE.json 的 commit 对得上', () => {
  const selected = cs.CANDIDATES.filter((c) => c.disposition === 'selected');
  const dirs = fs.readdirSync(path.join(ROOT, cs.SELECTED_DIR), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(dirs, selected.map((c) => c.skill).sort());
  for (const c of selected) {
    const base = `${cs.SELECTED_DIR}/${c.skill}`;
    assert.ok(exists(`${base}/SKILL.md`), `${base}/SKILL.md 缺失`);
    assert.ok(read(`${base}/SKILL.md`).length > 500, `${base}/SKILL.md 内容过短`);
    const src = JSON.parse(read(`${base}/SOURCE.json`));
    assert.equal(src.skill, c.skill);
    assert.equal(src.source_repo, c.repo);
    assert.equal(src.source_commit, cs.COMMITS[c.repo].commit);
    assert.equal(src.upstream_path, c.upstream_path);
    assert.match(src.source_commit, /^[0-9a-f]{40}$/);
    assert.match(src.source_url, /^https:\/\/github\.com\//);
    assert.ok(src.license && src.copied && src.copied_files && src.trial_evidence);
  }
  assert.ok(exists(`${cs.SELECTED_DIR}/LICENSE-bridge-wang-creator-skills.txt`));
  assert.ok(exists(`${cs.SELECTED_DIR}/LICENSE-xianyu110-ecommerce-video-skills.txt`));
});

test('封面技能未复制 43MB 字体目录（有省略说明），仓库体积保持轻量', () => {
  assert.ok(!exists(`${cs.SELECTED_DIR}/bri-cover-generate/assets/fonts`), '字体目录不应被复制');
  const src = JSON.parse(read(`${cs.SELECTED_DIR}/bri-cover-generate/SOURCE.json`));
  assert.ok(Array.isArray(src.omitted) && src.omitted.some((x) => x.includes('NotoSansSC')));
  let bytes = 0;
  const walk = (p) => {
    for (const d of fs.readdirSync(p, { withFileTypes: true })) {
      const f = path.join(p, d.name);
      if (d.isDirectory()) walk(f);
      else bytes += fs.statSync(f).size;
    }
  };
  walk(path.join(ROOT, cs.SELECTED_DIR));
  assert.ok(bytes < 3 * 1024 * 1024, `creator-selected 体积异常：${bytes}`);
});

test('上游 catalog 快照：50 条、commit 固定、分类合法', () => {
  const snap = JSON.parse(read('packages/creator-skills/awesome-catalog-snapshot.json'));
  assert.equal(snap.source_commit, '4b639b0231203a91a726941168aafd2b0968149b');
  assert.equal(snap.source_url, 'https://github.com/Talen-Labs/awesome-cn-creator-skills');
  assert.equal(snap.items.length, 50);
  assert.equal(new Set(snap.items.map((i) => i.url)).size, 50);
  for (const it of snap.items) {
    assert.ok(it.name && it.url.startsWith('https://github.com/') && it.category);
  }
  // 登记里 clone 检视的 3 个候选必须都出现在 catalog 中，防止编造候选
  for (const c of ['xianyu110/ecommerce-video-skills', 'alchaincyf/huashu-design', 'Talen-Labs/viral-content-skill']) {
    assert.ok(snap.items.some((i) => i.name === c), `catalog 中找不到 ${c}`);
  }
  assert.equal(snap.note.includes('47'), true);
});

test('试跑：5 条全部有效，用前返工 26 → 用后 0，检查项 31 → 31 全通过', () => {
  const trials = cs.evaluateAll();
  assert.equal(trials.length, 5);
  assert.equal(trials.every((t) => t.effective === true), true);
  assert.equal(trials.every((t) => t.rework_after === 0), true);
  assert.equal(trials.every((t) => t.rework_before > 0), true);
  assert.equal(trials.every((t) => t.checks_after.every((c) => c.passed === true)), true);
  assert.equal(trials.reduce((a, t) => a + t.rework_before, 0), 26);
  assert.equal(trials.reduce((a, t) => a + t.rework_after, 0), 0);
  assert.equal(trials.reduce((a, t) => a + t.checks_before.length, 0), 31);
  assert.equal(trials.reduce((a, t) => a + t.checks_after.length, 0), 31);
  assert.deepEqual(trials.map((t) => [t.workflow, t.rework_before, t.rework_after]), [
    ['topic_selection', 6, 0],
    ['title', 7, 0],
    ['cover', 7, 0],
    ['subtitle_calibration', 1, 0],
    ['short_post', 5, 0],
  ]);
  const s = cs.summarise(trials);
  assert.equal(s.all_effective, true);
  assert.equal(s.selected_count, 5);
  assert.equal(s.rejected_count, 14);
  assert.equal(s.total_rework_before, 26);
  assert.equal(s.total_rework_after, 0);
  assert.equal(s.workflows_covered.length, 5);
});

test('选题：8 维拆解 + 5-beat + 3 个映射角度；用前 6 项不通过', () => {
  const before = cs.evalTopicSelection(cs.TRIALS.find((t) => t.workflow === 'topic_selection').before);
  const after = cs.evalTopicSelection(afterOf('topic_selection'));
  assert.deepEqual(before.filter((c) => !c.passed).map((c) => c.id), ['dims8', 'beats5', 'angles3', 'reuse', 'abs', 'original']);
  assert.equal(after.every((c) => c.passed), true);
  const t = cs.TRIALS.find((x) => x.workflow === 'topic_selection').after;
  assert.equal(Object.keys(t.dimensions).length, 8);
  assert.deepEqual(t.beats, ['Hook', 'Problem', 'Solution', 'Proof', 'CTA']);
  assert.equal(t.angles.length, 3);
  assert.equal(t.verbatim_copied_lines, 0);
  assert.match(t.reuse_notes, /可复用/);
  assert.match(t.reuse_notes, /不可复用/);
  // 只写“可复用”不算
  const onlyReuse = structuredClone(t);
  onlyReuse.reuse_notes = '全部可复用';
  assert.equal(cs.evalTopicSelection(onlyReuse).find((c) => c.id === 'reuse').passed, false);
});

test('标题：9 条钩子、≥5 类、台词 ≤18 汉字、花字 ≤10；注入绝对化/超长会被抓出', () => {
  const t = afterOf('title');
  assert.ok(t.hooks.length >= 6 && t.hooks.length <= 10);
  assert.equal(t.hooks.length, 9);
  assert.ok(new Set(t.hooks.map((h) => h.type)).size >= 5);
  for (const h of t.hooks) {
    assert.ok(han(h.line) <= 18, `${h.type} 台词超 18 汉字：${h.line}`);
    assert.ok(han(h.huazi) <= 10, `${h.type} 花字超 10 汉字：${h.huazi}`);
    assert.ok(h.visual.trim().length > 0);
  }
  assert.equal(cs.evalTitle(t).every((c) => c.passed), true);
  assert.deepEqual(cs.evalTitle(cs.TRIALS.find((x) => x.workflow === 'title').before).filter((c) => !c.passed).map((c) => c.id), ['count', 'types', 'len18', 'visual', 'huazi', 'compliance', 'top3']);
  const abs = structuredClone(t);
  abs.hooks[0].line = '上班族最强神器';
  const r = cs.evalTitle(abs);
  assert.equal(r.find((c) => c.id === 'compliance').passed, false);
  assert.equal(r.find((c) => c.id === 'len18').passed, true);
  const long = structuredClone(t);
  long.hooks[1].line = '这是一个非常非常非常非常非常非常长的标题台词超过十八个汉字限制';
  assert.equal(cs.evalTitle(long).find((c) => c.id === 'len18').passed, false);
  const noCheck = structuredClone(t);
  noCheck.compliance_checked = false;
  assert.equal(cs.evalTitle(noCheck).find((c) => c.id === 'compliance').passed, false);
});

test('封面：四比例 + 安全区（左右 8% / 上下 18% / 9:16 下沿 1508px）边界可判', () => {
  const t = afterOf('cover');
  assert.equal(cs.evalCover(t).every((c) => c.passed), true);
  assert.deepEqual(t.ratios, ['3:4', '9:16', '16:9', '4:3']);
  const side = structuredClone(t);
  side.safe_area.side_margin_pct = 7;
  assert.equal(cs.evalCover(side).find((c) => c.id === 'safe').passed, false);
  const topBottom = structuredClone(t);
  topBottom.safe_area.top_bottom_margin_pct = 17;
  assert.equal(cs.evalCover(topBottom).find((c) => c.id === 'safe').passed, false);
  const bottom = structuredClone(t);
  bottom.safe_area.portrait_916_title_bottom_max_px = 1509;
  assert.equal(cs.evalCover(bottom).find((c) => c.id === '916').passed, false);
  const edge = structuredClone(t);
  edge.safe_area.portrait_916_title_bottom_max_px = 1508;
  edge.safe_area.side_margin_pct = 8;
  edge.safe_area.top_bottom_margin_pct = 18;
  assert.equal(cs.evalCover(edge).every((c) => c.passed), true);
  const noRatio = structuredClone(t);
  noRatio.ratios = ['3:4', '9:16', '16:9'];
  assert.equal(cs.evalCover(noRatio).find((c) => c.id === 'ratios').passed, false);
  const noBranch = structuredClone(t);
  noBranch.branch = '';
  assert.equal(cs.evalCover(noBranch).find((c) => c.id === 'branch').passed, false);
  const fourLines = structuredClone(t);
  fourLines.title_lines = ['午休 15 分钟', '在工位', '吃上热饭'];
  assert.equal(cs.evalCover(fourLines).find((c) => c.id === 'lines').passed, true);
  fourLines.title_lines = ['午休 15 分钟', '在工位', '吃上', '热饭'];
  assert.equal(cs.evalCover(fourLines).find((c) => c.id === 'lines').passed, false);
});

test('字幕校准：3 条超长 → 拆成 10 条，每行 ≤11 字符，时间轴单调不重叠', () => {
  const t = cs.TRIALS.find((x) => x.workflow === 'subtitle_calibration');
  const before = cs.parseSrt(t.before);
  const after = cs.parseSrt(t.after);
  assert.equal(before.length, 3);
  assert.equal(after.length, 10);
  assert.deepEqual(before.map((c) => Math.max(...c.lines.map((l) => l.length))), [23, 14, 40]);
  for (const c of after) {
    assert.ok(c.end > c.start);
    for (const l of c.lines) assert.ok(l.length <= 11, `超长字幕行（${l.length}）：${l}`);
  }
  for (let i = 1; i < after.length; i++) assert.ok(after[i].start >= after[i - 1].end, `cue ${after[i].id} 与上一条重叠`);
  assert.equal(after[0].start, 0);
  assert.equal(after.at(-1).end, 11000);
  assert.deepEqual(cs.evalSubtitle(t.before).filter((c) => !c.passed).map((c) => c.id), ['density']);
  assert.equal(cs.evalSubtitle(t.after).every((c) => c.passed), true);
  // 单条 2 行可以，3 行不行；重叠会被抓
  const threeLines = '1\n00:00:00,000 --> 00:00:01,000\n第一行\n第二行\n第三行\n';
  assert.equal(cs.evalSubtitle(threeLines).find((c) => c.id === 'singleline').passed, false);
  const overlap = '1\n00:00:00,000 --> 00:00:02,000\n第一句\n\n2\n00:00:01,000 --> 00:00:03,000\n第二句\n';
  assert.equal(cs.evalSubtitle(overlap).find((c) => c.id === 'timing').passed, false);
});

test('短图文：只动排版不动措辞；用前 5 项不通过、用后全过', () => {
  const t = cs.TRIALS.find((x) => x.workflow === 'short_post');
  const stripped = (s) => s.replace(/[\s，。！？；：、,.!?;:\-–～+]/g, '');
  assert.equal(stripped(t.after), stripped(t.before), '排版不得改词/改数字');
  assert.deepEqual(cs.evalShortPost(t.before, t.before).filter((c) => !c.passed).map((c) => c.id), ['cjk_latin', 'fullwidth', 'unit', 'range', 'plus']);
  assert.equal(cs.evalShortPost(t.after, t.before).every((c) => c.passed), true);
  assert.match(t.after, /用 Python 3\.11 整理 15～20 分钟/);
  assert.match(t.after, /AI \+ HTML/);
  assert.match(t.after, /8 GB/);
  assert.match(t.after, /25 °C/);
  // 改一个数字就必须判 wording 失败
  const changed = t.after.replace('3 天', '5 天');
  assert.equal(cs.evalShortPost(changed, t.before).find((c) => c.id === 'wording').passed, false);
  // 缺一个半角空格 → cjk_latin 失败
  const tight = t.after.replace('用 Python', '用Python');
  assert.equal(cs.evalShortPost(tight, t.before).find((c) => c.id === 'cjk_latin').passed, false);
});

test('无效返工 → effective 判定为 false（不是所有 after 都自动算有效）', () => {
  const trial = structuredClone(cs.TRIALS.find((t) => t.workflow === 'short_post'));
  trial.after = trial.after.replace('3 天', '5 天');
  const r = cs.evaluateTrial(trial);
  assert.equal(r.rework_after, 1);
  assert.equal(r.effective, false);
  assert.equal(r.improved, false);
  const t2 = structuredClone(cs.TRIALS.find((t) => t.workflow === 'title'));
  t2.after.hooks = t2.after.hooks.slice(0, 2);
  const r2 = cs.evaluateTrial(t2);
  assert.equal(r2.effective, false);
  assert.equal(r2.checks_after.find((c) => c.id === 'count').passed, false);
});

test('筛选表与演练证据落盘，且数字与实时试跑一致', () => {
  const j = JSON.parse(read('docs/v3/skill-screening.json'));
  const trials = cs.evaluateAll();
  assert.equal(j.version, cs.SCREENING_VERSION);
  assert.equal(j.topic, cs.TOPIC);
  assert.equal(j.trials.length, 5);
  assert.equal(j.summary.selected, 5);
  assert.equal(j.summary.rejected, 14);
  assert.equal(j.summary.reworked, undefined);
  assert.equal(j.summary.rework_before, 26);
  assert.equal(j.summary.rework_after, 0);
  assert.equal(j.summary.checks_before, 31);
  assert.equal(j.summary.checks_after, 31);
  assert.equal(j.summary.candidates_reviewed, 19);
  assert.equal(j.summary.catalog_repos_metadata_triaged, 47);
  assert.equal(j.selected_skills.length, 5);
  assert.equal(j.rejected_candidates.length, 14);
  for (const t of j.trials) {
    const live = trials.find((x) => x.workflow === t.workflow);
    assert.deepEqual([t.rework_before, t.rework_after], [live.rework_before, live.rework_after]);
    assert.ok(exists(t.after_evidence), `缺成稿证据：${t.after_evidence}`);
    assert.ok(exists(t.before_evidence));
    assert.ok(exists(t.trial_json));
    const ev = JSON.parse(read(t.trial_json));
    assert.equal(ev.rework_after, 0);
    assert.equal(ev.effective, true);
    assert.ok(read(t.after_evidence).includes('用后'));
  }
  for (const s of j.selected_skills) {
    assert.ok(exists(`${s.path}/SOURCE.json`));
    assert.equal(s.source_commit, cs.COMMITS[s.source_repo].commit);
    assert.ok(exists(s.trial_evidence));
  }
  assert.ok(exists('docs/v3/skill-screening.md'));
  const md = read('docs/v3/skill-screening.md');
  for (const s of j.selected_skills) assert.ok(md.includes(s.skill), `筛选表 MD 缺 ${s.skill}`);
  assert.ok(md.includes('26 → 0') || md.includes('**26** → **0**') || (md.includes('| **26** | **0** |')));
  assert.ok(md.includes('本地 staging'));
  assert.ok(md.includes('不是线上平台'));
});

test('演练证据完整：drill-result / timing / srt lint / 逐场景 trial.json', () => {
  const d = JSON.parse(read('evidence/v3/rq-312/drill-result.json'));
  assert.equal(d.version, cs.DRILL_RESULT_VERSION);
  assert.ok(typeof d.elapsed_ms === 'number' && d.elapsed_ms > 0);
  assert.equal(d.trial_metrics.length, 5);
  assert.deepEqual(d.trial_metrics.map((t) => [t.workflow, t.rework_before, t.rework_after]), [
    ['topic_selection', 6, 0],
    ['title', 7, 0],
    ['cover', 7, 0],
    ['subtitle_calibration', 1, 0],
    ['short_post', 5, 0],
  ]);
  assert.equal(d.summary.all_effective, true);
  assert.equal(d.srt_evidence.ran, true);
  assert.equal(d.srt_evidence.lint_before_exit, 1);
  assert.equal(d.srt_evidence.lint_after_exit, 0);
  assert.equal(d.srt_evidence.auto_exit, 0);
  assert.equal(d.srt_evidence.auto_rerun_matches_after, true);
  assert.equal(d.srt_evidence.cues_before, 3);
  assert.equal(d.srt_evidence.cues_after, 10);
  assert.ok(!exists('evidence/v3/rq-312/subtitle_calibration/after.generated.srt'), '临时生成文件不应残留');
  for (const f of ['before.md', 'after.md', 'trial.json']) assert.ok(exists(`evidence/v3/rq-312/subtitle_calibration/${f}`));
  assert.ok(exists('evidence/v3/rq-312/subtitle_calibration/before.srt'));
  assert.ok(exists('evidence/v3/rq-312/subtitle_calibration/after.srt'));
  assert.ok(read('evidence/v3/rq-312/subtitle_calibration/srt-lint.log').includes('over display length (23>11)'));
  assert.ok(read('evidence/v3/rq-312/subtitle_calibration/srt-lint.log').includes('OK'));
  const timing = JSON.parse(read('evidence/v3/rq-312/timing.json'));
  assert.ok(timing.elapsed_ms > 0 && timing.checks_before_total === 31 && timing.checks_after_total === 31);
  const log = read('evidence/v3/rq-312/drill.log');
  assert.ok(log.includes('本地 staging') || log.includes('staging'));
  for (const w of ['topic_selection', 'title', 'cover', 'short_post']) {
    const t = JSON.parse(read(`evidence/v3/rq-312/${w}/trial.json`));
    assert.equal(t.rework_after, 0);
    assert.equal(t.effective, true);
    assert.equal(t.checks_after.every((c) => c.passed), true);
  }
  // 旧问题：drill 里不能留下"试跑结果自动等于有效"的旁路
  assert.equal(cs.evaluateTrial(structuredClone({ ...cs.TRIALS[0], after: cs.TRIALS[0].before })).effective, false);
});
