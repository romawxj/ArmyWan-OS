/**
 * 每周调度日志冒烟：七项指标、五状态、PXF 阻断/采纳、§28.2 花费、缺数据不造假。
 *
 *   node corps/plugin/scripts/weekly-smoke.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

let fail = 0;
async function check(name, fn) {
  try { await fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
}

function cells(no, deadline, status, conclusion) {
  return ['`' + no + '`', '需求', '创始人', '测试单', '测试岗', 'tmp/', deadline, '见计划', '见清单', status, conclusion];
}
function commit(repo, file, text, iso, message) {
  fs.writeFileSync(path.join(repo, file), text);
  execFileSync('git', ['-C', repo, 'add', file]);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', message], {
    env: { ...process.env, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso },
  });
}

(async () => {
  const weekly = await import(pathToFileURL(path.resolve(__dirname, '..', 'weekly-log.js')).href);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-weekly-smoke-'));
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, 'org', 'knowledge'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'org', '调度'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'org', 'evidence'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git', 'corps'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'org', 'evidence', 'weekly-raw.md'), '# 本周原始证据索引\n');
  let eventSeq = 0;
  const event = (kind, extra = {}) => ({
    eventId: `EV-${++eventSeq}`, kind, occurredAt: '2026-12-23T10:00:00+08:00',
    caseNo: 'RQ-20261222-01-ALPHA', evidence: 'org/evidence/weekly-raw.md', ...extra,
  });
  const occurrences = Array.from({ length: 8 }, () => event('error_occurrence'));
  const rawEvents = [
    ...occurrences,
    ...Array.from({ length: 2 }, (_, i) => event('error_recurrence', { sourceEventId: occurrences[i].eventId })),
    ...Array.from({ length: 6 }, () => event('case_completed')),
    event('rework'),
    ...Array.from({ length: 4 }, () => event('knowledge_reference')),
    ...Array.from({ length: 4 }, () => event('postmortem')),
    ...Array.from({ length: 2 }, () => event('knowledge_candidate')),
  ];
  const eventsPath = 'org/调度/知识度量原始事件-2026-12-27.jsonl';
  fs.writeFileSync(path.join(repo, eventsPath), rawEvents.map(x => JSON.stringify(x)).join('\n') + '\n');
  const header = ['编号', '单据类型', '谁提的', '要什么', '派给谁', '交付物与路径', '截止', '派工计划', '产物清单', '流程状态', '验收结论'];
  const rows = [
    cells('RQ-20261222-01-ALPHA', '2026-12-24', '已完成', '通过'),
    cells('RQ-20261222-02-ALPHA', '2026-12-22', '进行中', '待DC-12验收'),
    cells('RQ-20261215-01-ALPHA', '2026-12-25', '已完成', '通过'),
    cells('RQ-20261210-01-ALPHA', '2026-12-12', '已完成', '不通过（历史）'),
  ];
  fs.writeFileSync(path.join(repo, 'org', 'knowledge', '05-台账.md'), [header, ...rows].map(r => '| ' + r.join(' | ') + ' |').join('\n') + '\n');
  fs.writeFileSync(path.join(repo, '.git', 'corps', 'state.json'), JSON.stringify({
    cases: {
      'RQ-20261222-01-ALPHA': { completedAt: '2026-12-23T08:00:00+08:00' },
      'RQ-20261215-01-ALPHA': { completedAt: '2026-12-22T08:00:00+08:00' },
    },
    stops: {
      S1: { createdAt: '2026-12-22T10:00:00+08:00', liftedAt: '2026-12-22T12:00:00+08:00' },
      S2: { createdAt: '2026-12-23T09:00:00+08:00', status: 'held' },
      OLD: { createdAt: '2026-12-10T09:00:00+08:00', liftedAt: '2026-12-10T10:00:00+08:00' },
    },
  }));
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'smoke@example.invalid']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Smoke']);
  commit(repo, 'a.txt', 'a', '2026-12-22T09:00:00+08:00', 'feat: approved change\n\nApproved-by: founder test approval');
  commit(repo, 'b.txt', 'b', '2026-12-23T09:00:00+08:00', 'docs: unlinked change');
  commit(repo, 'old.txt', 'old', '2026-12-20T09:00:00+08:00', 'chore: outside week');

  const input = {
    week: { since: '2026-12-21', until: '2026-12-27' },
    delayReasons: { 'RQ-20261222-02-ALPHA': '供应商未回' },
    blockers: [{ type: '素材缺口' }, { type: '素材缺口' }, { type: '待确认' }],
    stewardHandsOn: [{ caseNo: 'RQ-20261222-02-ALPHA', detail: '改正文' }],
    upstreamBypass: [],
    pxf: [
      { caseNo: 'RQ-20261222-01-ALPHA', severity: '阻断', adopted: true },
      { caseNo: 'RQ-20261222-02-ALPHA', severity: '阻断', adopted: false, reason: '事实未核实' },
      { caseNo: 'RQ-20261222-01-ALPHA', severity: '建议', adopted: true },
    ],
    spend: [{ purpose: '渲染', caseNo: 'RQ-20261222-01-ALPHA', calls: 2, costYuan: 3.5, approvedBy: '创始人' }],
    review: { reviewer: 'DC-12', evidence: '抽查台账与 git', reviewedAt: '2026-12-28T09:00:00+08:00' },
    knowledgeMetrics: { eventsPath },
  };
  fs.writeFileSync(path.join(repo, 'org', '调度', '周报数据-2026-12-27.json'), JSON.stringify(input));

  const r = await weekly.collectWeeklyLog({ repoDir: repo, since: '2026-12-21', until: '2026-12-27' });
  await check('七项指标与五状态齐全，派单/按期/延期可核对', () => {
    assert.deepEqual(r.cases.dispatched, ['RQ-20261222-01-ALPHA', 'RQ-20261222-02-ALPHA']);
    assert.equal(r.cases.due.length, 3);
    assert.equal(r.cases.onTime.length, 2);
    assert.deepEqual(r.cases.delayed, ['RQ-20261222-02-ALPHA']);
    assert.equal(r.cases.delayReasons['RQ-20261222-02-ALPHA'], '供应商未回');
    assert.deepEqual(r.statusCounts, { 进行中: 1, 待验收: 0, 卡住: 0, 待批准: 0, 已完成: 3 });
    for (const s of weekly.WEEKLY_STATES) assert.ok(r.markdown.includes(s));
  });
  await check('GG-11 台账按真实列读取派给谁与截止（非旧索引）', () => {
    const parsed = weekly.parseLedger([header, ...rows].map(rr => '| ' + rr.join(' | ') + ' |').join('\n') + '\n');
    assert.equal(parsed.rows[0].owner, '测试岗');
    assert.equal(parsed.rows[0].deadline, '2026-12-24');
    assert.equal(parsed.rows[0].status, '已完成');
    assert.equal(parsed.rows[0].conclusion, '通过');
    assert.ok(r.cases.due.includes('RQ-20261222-02-ALPHA'));
  });
  await check('卡点、停线时长、人工登记事实按实际数据汇总', () => {
    assert.equal(r.blockers.count, 3);
    assert.equal(r.blockers.byType['素材缺口'], 2);
    assert.equal(r.stops.count, 2);
    assert.equal(r.stops.avgMinutes, 120);
    assert.equal(r.stops.ongoing, 1);
    assert.equal(r.stewardHandsOn.count, 1);
    assert.equal(r.upstreamBypass.count, 0);
  });
  await check('Git 提交只计周内，区分有/无批准依据', () => {
    assert.equal(r.git.available, true);
    assert.equal(r.git.commits.length, 2);
    assert.equal(r.git.commits.filter(c => c.approval).length, 1);
    assert.ok(r.gaps.some(g => g.includes('1 笔未登记 Approved-by')));
  });
  await check('PXF 阻断/采纳/未采纳原因与 §28.2 花费均列出', () => {
    assert.equal(r.pxf.blocking, 2);
    assert.equal(r.pxf.adopted, 1);
    assert.equal(r.pxf.unadopted[0].reason, '事实未核实');
    assert.equal(r.spend.totalCostYuan, 3.5);
    assert.equal(r.spend.calls, 2);
    assert.match(r.markdown, /PXF.*阻断意见 2 条；采纳 1 条；未采纳 1 条/);
    assert.match(r.markdown, /合计 ¥3\.50/);
    assert.match(r.markdown, /DC-12 复核：已登记/);
    assert.equal(r.review.pending, undefined);
  });
  await check('给创始人的日志控制在一页内（≤60 行）', () => {
    assert.ok(r.markdown.split('\n').length <= 60, `lines=${r.markdown.split('\n').length}`);
  });
  await check('补充 §31.5 四项知识度量仅从原始事件统计并绑定文件哈希', () => {
    assert.equal(r.knowledgeMetrics.errorRecurrence.display, '25.0%');
    assert.equal(r.knowledgeMetrics.rework.display, '16.7%');
    assert.equal(r.knowledgeMetrics.references.display, '4 次');
    assert.equal(r.knowledgeMetrics.production.display, '50.0%');
    assert.equal(r.knowledgeMetrics.errorRecurrence.eventIds.length, 10);
    assert.match(r.knowledgeMetrics.references.rawEventsSha256, /^[a-f0-9]{64}$/);
    assert.match(r.markdown, /同类错误复发率：25\.0%；分子 2，分母 8；来源：org\/调度\/知识度量原始事件-2026-12-27\.jsonl（原始事件 10 条；SHA-256 [a-f0-9]{12}…）/);
    assert.match(r.markdown, /知识引用次数：4 次；分子 4，分母 不适用（计数型）/);
  });

  const noInputRepo = path.join(tmp, 'no-input');
  fs.mkdirSync(path.join(noInputRepo, 'org', 'knowledge'), { recursive: true });
  fs.writeFileSync(path.join(noInputRepo, 'org', 'knowledge', '05-台账.md'), [header, ...rows.slice(0, 1)].map(rr => '| ' + rr.join(' | ') + ' |').join('\n') + '\n');
  const m = await weekly.collectWeeklyLog({ repoDir: noInputRepo, since: '2026-12-21', until: '2026-12-27' });
  await check('缺少登记时说未登记，不把未知当 0', () => {
    assert.equal(m.blockers, null);
    assert.equal(m.pxf, null);
    assert.equal(m.spend, null);
    assert.equal(m.knowledgeMetrics, null);
    assert.match(m.markdown, /卡点\*\*：未登记（不能当作 0）/);
    assert.match(m.markdown, /花费\*\*：未登记（不能推定本周零花费）/);
    assert.match(m.markdown, /知识度量（补充 §31\.5）\*\*：未提供数据/);
    assert.match(m.markdown, /DC-12 复核：待复核/);
    assert.ok(m.gaps.length >= 5);
  });
  const partialInput = path.join(tmp, 'weekly-partial.json');
  fs.writeFileSync(partialInput, JSON.stringify({
    ...input,
    knowledgeMetrics: { errorRecurrence: { numerator: 2, denominator: 0, source: '来源' } },
  }));
  await check('GG-11 负例：旧的自报分子/分母格式被拒，不再入账', async () => {
    await assert.rejects(() => weekly.collectWeeklyLog({ repoDir: repo, since: '2026-12-21', until: '2026-12-27', inputPath: partialInput }), /只接受原始事件文件/);
  });
  const oneEvent = event('knowledge_candidate');
  const partialEventsPath = 'org/调度/partial-events.jsonl';
  fs.writeFileSync(path.join(repo, partialEventsPath), JSON.stringify(oneEvent) + '\n');
  const partialRaw = path.join(tmp, 'weekly-partial-raw.json');
  fs.writeFileSync(partialRaw, JSON.stringify({ ...input, knowledgeMetrics: { eventsPath: partialEventsPath } }));
  const partial = await weekly.collectWeeklyLog({ repoDir: repo, since: '2026-12-21', until: '2026-12-27', inputPath: partialRaw });
  await check('知识度量分母为 0 时显示未提供数据，不伪造 0%', () => {
    assert.equal(partial.knowledgeMetrics.errorRecurrence.value, null);
    assert.equal(partial.knowledgeMetrics.errorRecurrence.display, '未提供数据');
    assert.equal(partial.knowledgeMetrics.rework.value, null);
    assert.ok(partial.gaps.some(g => g.includes('同类错误复发率') && g.includes('缺有效分母')));
    assert.equal(partial.knowledgeMetrics.references.value, 0);
    assert.match(partial.markdown, /同类错误复发率：未提供数据/);
  });
  const badEvents = [{ ...oneEvent, eventId: 'BAD-1', evidence: '../outside.md' }];
  const badEventsPath = 'org/调度/bad-events.jsonl';
  fs.writeFileSync(path.join(repo, badEventsPath), badEvents.map(x => JSON.stringify(x)).join('\n') + '\n');
  const badRaw = path.join(tmp, 'weekly-bad-raw.json');
  fs.writeFileSync(badRaw, JSON.stringify({ ...input, knowledgeMetrics: { eventsPath: badEventsPath } }));
  const bad = await weekly.collectWeeklyLog({ repoDir: repo, since: '2026-12-21', until: '2026-12-27', inputPath: badRaw });
  await check('GG-11 负例：原始事件证据越界时所有知识度量拒绝出数', () => {
    assert.equal(bad.knowledgeMetrics.references.value, null);
    assert.equal(bad.knowledgeMetrics.production.value, null);
    assert.ok(bad.gaps.some(g => g.includes('知识度量原始事件') && g.includes('evidence 越出仓库范围')));
  });

  const out = path.join(tmp, 'weekly.md');
  const cli = path.resolve(__dirname, 'render-report.cjs');
  const run = spawnSync(process.execPath, [cli, '--repo', repo, '--weekly', '--since', '2026-12-21', '--until', '2026-12-27', '--out', out, '--json'], { encoding: 'utf8' });
  await check('CLI --weekly 可调用并写出 Markdown/JSON 指标', () => {
    assert.equal(run.status, 0, run.stderr);
    const result = JSON.parse(run.stdout.trim());
    assert.equal(result.file, out);
    assert.equal(result.week.since, '2026-12-21');
    assert.equal(result.statusCounts.已完成, 3);
    assert.equal(result.gitCommits.length, 2);
    assert.ok(fs.existsSync(out));
    assert.match(fs.readFileSync(out, 'utf8'), /军团每周调度日志/);
    assert.ok(execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }).includes('--weekly'));
  });
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  if (fail) { console.error(`\n✗ 周报冒烟失败：${fail} 项`); process.exit(1); }
  console.log('\n✓ 周报冒烟通过');
})().catch(error => { console.error(error); process.exit(1); });
