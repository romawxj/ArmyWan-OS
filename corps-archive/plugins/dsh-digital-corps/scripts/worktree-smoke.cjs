/**
 * 工作树隔离冒烟（治理 v3）：在临时 Git 仓库里装入真实 dispatch 插件（假 subagents、真 git）。
 * 覆盖：每单一个工作树/分支、并行隔离、DC-12 不通过保留、同单续派、不越界合入、
 * 已完成幂等、合入后发布失败重试、台账写崩溃恢复、并发登记、重装插件后归属保留。
 *
 * 只验证工具自己负责的机械项；验收结论由测试显式调用 DC-12 corps_review 落下。
 *
 *   $env:ELECTRON_RUN_AS_NODE='1'; & 'D:\\deepseek harness\\DeepSeek Harness.exe' corps/plugin/scripts/worktree-smoke.cjs
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-wt-v3-'));
const tmpCloud = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-wt-v3-cloud-'));
const git = (...args) => execFileSync('git', ['-C', tmpHome, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitAt = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let fail = 0;
const lf = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const check = (name, fn) => {
  try { fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const selfProof = [
  '自证清单',
  '- 已核事实与数据：内容与本次返工件一致；证据：成品.md 第 3 段',
  '- 已核受众与禁区：仅交付本单验收使用；证据：成品.md 第 4 段',
  '- 已核格式与交付：文件名与产物清单一致；证据：成品.md 第 5 段',
  '',
].join('\n');
const c1FinalText = `# 甲 v2\n\n${selfProof}`;
const c7FinalText = `# 恢复单成品\n\n${selfProof}`;

(async () => {
  git('init', '-b', 'main');
  git('config', 'user.name', 'Corps Smoke');
  git('config', 'user.email', 'corps-smoke@local');
  const knowledge = path.join(tmpHome, 'org', 'knowledge');
  fs.mkdirSync(knowledge, { recursive: true });
  fs.writeFileSync(path.join(tmpHome, '.gitignore'), '/.worktrees/\n', 'utf8');
  fs.writeFileSync(path.join(tmpHome, 'notes.txt'), 'main baseline\n', 'utf8');
  fs.writeFileSync(path.join(knowledge, '品牌注册表.md'), [
    '# 品牌注册表（冒烟）', '',
    '| 代码 | 品牌 | 状态 | 备注 |', '|---|---|---|---|',
    '| `TESTBRAND` | 冒烟测试品牌 | 在营 | 自动测试 |', '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(knowledge, '17-岗位激活名单.md'), [
    '# 岗位激活名单（冒烟）', '',
    '| 岗位代码 | 岗位 | 组 | 职责 | 状态 | 卡号 | 人名 |', '|---|---|---|---|---|---|---|',
    '| `DC-05` | 文案 | 内容 | 写作 | 激活 | DC-05 | 测试员 |', '',
  ].join('\n'), 'utf8');
  const ledgerRel = 'org/knowledge/05-台账.md';
  const ledger = path.join(tmpHome, ledgerRel);
  fs.writeFileSync(ledger, [
    '# 05 台账（工作树 v3 冒烟临时本）', '',
    '| 编号 | 单据类型 | 谁提的 | 要什么 | 派给谁 | 交付物与路径 | 截止 | 派工计划 | 产物清单 | 流程状态 | 验收结论 |',
    '|---|---|---|---|---|---|---|---|---|---|---|', '',
  ].join('\n'), 'utf8');
  git('add', '.gitignore', 'notes.txt', ledgerRel, 'org/knowledge/品牌注册表.md', 'org/knowledge/17-岗位激活名单.md');
  git('commit', '-m', 'baseline');
  process.env.DSH_CORPS_HOME = tmpHome;
  process.env.DSH_CORPS_CLOUD_ROOT = tmpCloud;

  const plugin = await import(pathToFileURL(path.resolve(__dirname, '..', 'dispatch.js')).href);
  const runtime = await import(pathToFileURL(path.resolve(__dirname, '..', 'runtime.js')).href);
  const registered = [];
  const started = [];
  const sent = [];
  const ids = new Map();
  const agents = new Map();
  let n = 0;
  const subagents = {
    async resolveName(_sender, name) { if (!ids.has(name)) throw new Error(`unknown member ${name}`); return ids.get(name); },
    async sendMessage(_sender, id, parts) { sent.push([id, parts[0].text]); return `m-${id}`; },
    async startActivation(opts) {
      started.push(opts); n++;
      const name = `沈枢/员工-${n}`; const id = `w${n}`;
      ids.set(name, id);
      agents.set(id, {
        status: 'running', post: 'dc-05',
        session: {
          id, presetId: 'dc-05', sandboxMode: 'danger-full-access',
          append(code, payload) { if (code === 'sandbox/mode') this.sandboxMode = payload.mode; },
        },
      });
      return { name, childId: id, dispose() {} };
    },
    async interrupt(id) { const a = agents.get(id); if (a) a.status = 'interrupted'; },
  };
  const ctx = {
    tools: { register: (def) => registered.push(def) }, subagents,
    agents: { get: (id) => agents.get(id) },
    get: (name) => {
      if (name === 'sandboxPolicy') return {
        overrideOf: (session) => session?.sandboxMode || 'danger-full-access',
        registerWritableRoot: () => () => {},
      };
      if (name === 'agentPresets') return {
        presetForSession: (session) => session?.presetId,
        composedPreset: (agentCtx) => agentCtx?.presetId,
      };
      return undefined;
    },
    systemPrompt: { getContextOrder: () => 10, context() {} },
  };
  plugin.apply(ctx, { posts: ['dc-05'], maxDepth: 2 });
  const tool = (name, list = registered) => list.find((d) => d.name === name);
  const exec = { agent: { id: 'me', session: { id: 'worktree-smoke-dc12', presetId: 'dc-12' } }, signal: undefined };

  const cases = new Map();
  const planFor = (caseNo) => ({
    goal: `完成 ${caseNo} 的文字成品与封面并交验收`,
    steps: [{ id: 's1', what: '写成品并补封面', post: 'dc-05', output: '成品.md、封面.txt' }],
    dependencies: [], parallel: [], pxfNodes: ['卖点表', '脚本', '低清校样', '成片'],
    founderApprovalNodes: ['成片对外发布前创始人批准'], risks: ['仅用于自动测试的虚拟素材'],
    preReading: [{ path: 'notes.txt', why: '本单测试基线必读' }],
    products: [{ name: '成品.md', type: '文稿', owner: 'dc-05', path: '成品.md', templateVersion: 'v1', exists: false,
      acceptanceStatus: '待验收', rightsStatus: '原创测试文案', sha256: '' }],
  });
  const open = async (caseNo, label, useTool = tool('corps_open')) => {
    const deliverTo = path.join(tmpHome, 'org', 'deliverables', 'TESTBRAND', label);
    const out = await useTool.execute({
      brand_code: 'TESTBRAND', asked_by: '创始人（自动测试）', ask: `冒烟任务 ${caseNo}`, owner: '文案岗（DC-05）',
      deliver_to: deliverTo, due: '2026-12-31', case_no: caseNo, plan_json: JSON.stringify(planFor(caseNo)),
    }, exec);
    cases.set(caseNo, deliverTo);
    return out;
  };
  const deliverToOf = (caseNo) => cases.get(caseNo);
  const hire = (caseNo, title, member, useTool = tool('corps_hire')) => useTool.execute({
    post: 'dc-05', title, order: `写 ${title} 的成品与封面；先看自己的任务目录映射。`,
    case_no: caseNo, deliver_to: deliverToOf(caseNo), ...(member ? { member } : {}),
  }, exec);
  const checkCase = (caseNo, result, evidence, note) => tool('corps_check').execute({
    case_no: caseNo, result, evidence, ...(note ? { note } : {}),
  }, exec);
  const reviewCase = (caseNo, result, evidence, note) => tool('corps_review').execute({
    case_no: caseNo, reviewer: 'dc-12', result, evidence, ...(note ? { note } : {}),
  }, exec);
  const deliver = (caseNo, extra = {}) => tool('corps_deliver').execute({
    case_no: caseNo, deliver_to: deliverToOf(caseNo), ...extra,
  }, exec);
  const rowCells = (caseNo) => {
    const line = lf(ledger).split('\n').find((l) => l.includes('`' + caseNo + '`') && l.startsWith('|'));
    assert.ok(line, `ledger row missing for ${caseNo}`);
    return line.split('|').slice(1, -1).map((c) => c.trim());
  };

  const c1 = 'RQ-20261220-01-TESTBRAND';
  const c2 = 'RQ-20261220-02-TESTBRAND';
  const c7 = 'RQ-20261220-07-TESTBRAND';
  const c8 = 'RQ-20261220-08-TESTBRAND';
  const c9 = 'RQ-20261220-09-TESTBRAND';
  const c10 = 'RQ-20261220-10-TESTBRAND';
  const c11 = 'RQ-20261220-11-TESTBRAND';
  const d1 = path.join(tmpHome, 'org', 'deliverables', 'TESTBRAND', `${c1}-alpha`);
  const d2 = path.join(tmpHome, 'org', 'deliverables', 'TESTBRAND', `${c2}-beta`);
  await open(c1, `${c1}-alpha`);
  await open(c2, `${c2}-beta`);
  check('v3 台账行是 11 列（流程状态与验收结论分开）', () => {
    assert.equal(rowCells(c1).length, 11);
    assert.equal(rowCells(c1)[7], `state.json#${c1}.plan.v1`);
    assert.match(rowCells(c1)[8], new RegExp(`^state\\.json#${c1}\\.products\\.v1`));
    assert.equal(rowCells(c1)[9], '进行中');
    assert.equal(rowCells(c1)[10], '待验收');
  });

  const h1 = await hire(c1, '甲单');
  const h2 = await hire(c2, '乙单');
  const wt1 = path.join(tmpHome, '.worktrees', c1);
  const wt2 = path.join(tmpHome, '.worktrees', c2);
  check('两单各有独立工作树、分支、cwd，main 仍干净', () => {
    assert.equal(started[0].cwd, wt1);
    assert.equal(started[1].cwd, wt2);
    assert.notEqual(started[0].cwd, started[1].cwd);
    assert.equal(h1.branch, `corps/${c1}`);
    assert.equal(h1.worktree, wt1);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('ls-files', '.worktrees'), '');
  });

  let legacyRejected = false;
  try { await tool('corps_hire').execute({ post: 'dc-05', title: '旧路', order: '不该成功', deliver_to: d1 }, exec); }
  catch (error) { legacyRejected = /case_no and deliver_to are required/.test(error.message); }
  check('Git 军团根不再允许不带 case_no 的共享 cwd 派单', () => assert.equal(legacyRejected, true));

  fs.mkdirSync(path.join(wt1, 'org', 'deliverables', 'TESTBRAND', `${c1}-alpha`), { recursive: true });
  fs.writeFileSync(path.join(wt1, 'org', 'deliverables', 'TESTBRAND', `${c1}-alpha`, '成品.md'), '# 甲 v1\n');
  fs.mkdirSync(path.join(wt2, 'org', 'deliverables', 'TESTBRAND', `${c2}-beta`), { recursive: true });
  fs.writeFileSync(path.join(wt2, 'org', 'deliverables', 'TESTBRAND', `${c2}-beta`, '成品.md'), '# 乙 v1\n');
  check('并行员工各写各的工作树，main 仍没有未提交成品', () => {
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(fs.existsSync(d1), false);
    assert.equal(lf(path.join(wt2, 'org', 'deliverables', 'TESTBRAND', `${c2}-beta`, '成品.md')), '# 乙 v1\n');
  });

  let noConclusionRejected = false;
  try { await deliver(c1); } catch (error) { noConclusionRejected = /no valid acceptance conclusion/.test(error.message); }
  check('没有 DC-12 验收结论时 corps_deliver 拒绝结单', () => {
    assert.equal(noConclusionRejected, true);
    assert.equal(fs.existsSync(d1), false);
  });

  const firstCheck = await checkCase(c1, '齐', '成品 v1 已写入本单工作树；齐只代表形式核对完毕');
  const rejectedReview = await reviewCase(c1, '不通过', '缺封面，且无版本号', '缺封面');
  check('齐 → 待DC-12验收；DC-12 不通过 → 进行中（不合并、不发布、工作树保留）', () => {
    assert.equal(firstCheck.status, '待验收');
    assert.equal(rejectedReview.status, '进行中');
    assert.equal(rowCells(c1)[9], '进行中');
    assert.match(rowCells(c1)[10], /^不通过/);
    assert.equal(fs.existsSync(wt1), true);
  });
  const rework = await deliver(c1, { note: '缺封面' });
  check('不通过后的结单入口只返工：台账写进行中，不合入 main', () => {
    assert.equal(rework.status, '进行中');
    assert.equal(rowCells(c1)[9], '进行中');
    assert.match(rowCells(c1)[10], /^不通过/);
    assert.equal(fs.existsSync(d1), false);
    assert.equal(fs.existsSync(wt1), true);
  });

  const sentBeforeRework = sent.length;
  const again = await hire(c1, '甲单返工', h1.member);
  check('同单返工续派原成员、原工作树（不新开员工）', () => {
    assert.equal(again.continuous, true);
    assert.equal(again.worktree, wt1);
    assert.equal(started.length, 2);
    assert.equal(sent.length, sentBeforeRework + 1, '续派只能在权限收紧后追加一条实际订单');
    assert.match(sent[sentBeforeRework][1], new RegExp(`${c1}-alpha`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
  let crossRejected = false;
  try { await hire(c2, '串单', h1.member); } catch (error) { crossRejected = /belongs to/.test(error.message); }
  check('同一工作树成员不能跨单派发', () => assert.equal(crossRejected, true));

  // 员工顺手改越界文件并暂存一个越界新文件：验收只取本单任务目录快照。
  fs.writeFileSync(path.join(wt1, 'notes.txt'), 'worker tried to overwrite main notes\n');
  fs.writeFileSync(path.join(wt1, 'outside-staged.txt'), 'staged outside\n');
  gitAt(wt1, 'add', 'outside-staged.txt');
  fs.writeFileSync(path.join(wt1, 'org', 'deliverables', 'TESTBRAND', `${c1}-alpha`, '成品.md'), c1FinalText);
  fs.writeFileSync(path.join(wt1, 'org', 'deliverables', 'TESTBRAND', `${c1}-alpha`, '封面.txt'), '封面\n');
  const passedCheck = await checkCase(c1, '齐', '复验 成品 v2、封面.txt 均在；等待 DC-12 独立验收');
  assert.equal(passedCheck.status, '待验收');
  const passedReview = await reviewCase(c1, '通过', '已看对应文件，同意验收');
  assert.equal(passedReview.status, '待验收');
  const accepted = await deliver(c1);
  check('DC-12 通过后结单：只合本单任务目录快照，发布到本地临时镜像并清理工作树', () => {
    assert.equal(accepted.status, '已完成');
    assert.equal(accepted.integrated, true);
    assert.equal(accepted.worktree_cleaned, true);
    assert.equal(fs.existsSync(wt1), false);
    assert.equal(git('branch', '--list', `corps/${c1}`), '');
    assert.equal(lf(path.join(d1, '成品.md')), c1FinalText.replace(/\n/g, '\n'));
    assert.equal(lf(path.join(d1, '封面.txt')), '封面\n');
    assert.equal(fs.existsSync(path.join(d1, '交付卡.md')), true);
    const report = lf(path.join(d1, 'report.html'));
    assert.ok(report.includes(`<title>${c1} · 交付报告</title>`));
    assert.ok(report.includes('data-path="交付卡.md"'));
    assert.ok(report.includes('data-path="成品.md"'));
    assert.ok(report.includes('甲 v2'));
    assert.equal(fs.existsSync(path.join(accepted.published, 'report.html')), true);
    assert.equal(lf(path.join(accepted.published, '成品.md')), c1FinalText);
    assert.equal(lf(path.join(tmpHome, 'notes.txt')), 'main baseline\n');
    assert.equal(fs.existsSync(path.join(tmpHome, 'outside-staged.txt')), false);
    assert.ok(accepted.outside_scope.includes('notes.txt'));
    assert.ok(accepted.outside_scope.includes('outside-staged.txt'));
    assert.equal(rowCells(c1)[9], '已完成');
    assert.equal(rowCells(c1)[10], '通过');
    assert.equal(git('log', '--merges', '-1', '--pretty=%s'), `merge: accept ${c1}`);
    assert.equal(fs.existsSync(path.join(wt2, 'org', 'deliverables', 'TESTBRAND', `${c2}-beta`, '成品.md')), true);
  });

  const headAfterAccept = git('rev-parse', 'HEAD');
  const againAccepted = await deliver(c1);
  check('已完成单再次结单：只重发镜像，不新建提交、不重建工作树', () => {
    assert.equal(againAccepted.status, '已完成');
    assert.equal(againAccepted.integrated, undefined);
    assert.equal(againAccepted.worktree_cleaned, undefined);
    assert.equal(git('rev-parse', 'HEAD'), headAfterAccept);
    assert.equal(fs.existsSync(wt1), false);
    assert.equal(fs.existsSync(path.join(againAccepted.published, '交付卡.md')), true);
  });
  let noReuse = false;
  try { await hire(c1, '已结单再派', h1.member); } catch (error) { noReuse = /status is 已完成|no active worktree|already accepted/.test(error.message); }
  check('单已结单清理后，旧成员不会悄悄跑回已删除的工作树', () => assert.equal(noReuse, true));

  // 合入成功但本地镜像发布失败：保留工作树，修好环境后同单重试；期间任务快照变了要拒绝。
  const d7 = path.join(tmpHome, 'org', 'deliverables', 'TESTBRAND', `${c7}-recover`);
  await open(c7, `${c7}-recover`);
  const h7 = await hire(c7, '发布失败恢复单');
  const wt7 = path.join(tmpHome, '.worktrees', c7);
  const task7 = path.join(wt7, 'org', 'deliverables', 'TESTBRAND', `${c7}-recover`);
  fs.mkdirSync(task7, { recursive: true });
  fs.writeFileSync(path.join(task7, '成品.md'), c7FinalText, 'utf8');
  await checkCase(c7, '齐', '恢复单成品已写入任务目录');
  await reviewCase(c7, '通过', '恢复单经 DC-12 检查通过');
  const realCloudRoot = process.env.DSH_CORPS_CLOUD_ROOT;
  const blockedRoot = path.join(os.tmpdir(), `corps-cloud-root-is-a-file-${process.pid}-${Date.now()}`);
  fs.writeFileSync(blockedRoot, 'not a directory', 'utf8');
  process.env.DSH_CORPS_CLOUD_ROOT = blockedRoot;
  let publishFailure;
  try { await deliver(c7); } catch (error) { publishFailure = error; }
  process.env.DSH_CORPS_CLOUD_ROOT = realCloudRoot;
  const merge7 = git('log', '--merges', '-1', '--pretty=%H');
  check('合入成功但发布失败：状态仍待验收、成品已在 main、工作树保留供重试', () => {
    assert.ok(publishFailure);
    assert.match(publishFailure.message, /corps_publish/);
    assert.equal(rowCells(c7)[9], '待验收');
    assert.match(rowCells(c7)[10], /^通过/);
    assert.equal(fs.existsSync(wt7), true);
    assert.equal(lf(path.join(d7, '成品.md')), c7FinalText);
    assert.equal(fs.existsSync(path.join(d7, '交付卡.md')), true);
    assert.equal(git('log', '--merges', '-1', '--pretty=%s'), `merge: accept ${c7}`);
  });
  fs.appendFileSync(path.join(task7, '成品.md'), '\nlate change after merge\n', 'utf8');
  let changedAfterMergeRejected = false;
  try { await deliver(c7); } catch (error) { changedAfterMergeRejected = /changed since then/.test(error.message); }
  check('合入后重试前工作树又改动：拒绝覆盖，不悄悄丢掉新改动', () => {
    assert.equal(changedAfterMergeRejected, true);
    assert.equal(rowCells(c7)[9], '待验收');
  });
  fs.writeFileSync(path.join(task7, '成品.md'), c7FinalText, 'utf8');
  const retried7 = await deliver(c7);
  check('发布失败后同单重试：不重复合入，补发本地镜像、落台账并清理', () => {
    assert.equal(retried7.status, '已完成');
    assert.equal(retried7.integrated, true);
    assert.equal(retried7.worktree_cleaned, true);
    assert.equal(git('log', '--merges', '-1', '--pretty=%H'), merge7);
    assert.equal(rowCells(c7)[9], '已完成');
    assert.equal(rowCells(c7)[10], '通过');
    assert.equal(lf(path.join(retried7.published, '成品.md')), c7FinalText);
    assert.equal(fs.existsSync(wt7), false);
    assert.equal(git('status', '--porcelain'), '');
  });
  const lateAgain = await deliver(c7, { note: '迟到的否决' });
  check('已完成单不能被迟到的意见覆盖', () => {
    assert.equal(lateAgain.status, '已完成');
    assert.equal(rowCells(c7)[9], '已完成');
    assert.equal(rowCells(c7)[10], '通过');
  });

  // 两单不能共用一个任务目录；崩溃遗留的台账写入未提交会在下一笔写前补提交。
  await open(c8, `${c8}-pending`);
  let duplicatePathRejected = false;
  try { await open(c9, `${c8}-pending`); } catch (error) { duplicatePathRejected = /already another case's task folder/.test(error.message); }
  check('两单不能共用同一个任务目录', () => {
    assert.equal(duplicatePathRejected, true);
    assert.equal(lf(ledger).includes('`' + c9 + '`'), false);
  });
  const pendingState = await runtime.readCorpsState(tmpHome);
  pendingState.pendingLedger = { message: 'ledger: simulated crash recovery', startedAt: new Date().toISOString() };
  await runtime.writeCorpsState(tmpHome, pendingState);
  fs.appendFileSync(ledger, '\n<!-- simulated ledger write before crash -->\n', 'utf8');
  await open(c9, `${c9}-after-recovery`);
  const clearedState = await runtime.readCorpsState(tmpHome);
  check('崩溃遗留的台账写完未提交，会被下一笔写操作先补提交', () => {
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('log', '-1', '--pretty=%s', 'HEAD~1'), 'ledger: simulated crash recovery');
    assert.match(git('show', `HEAD~1:${ledgerRel}`), /simulated ledger write before crash/);
    assert.equal(clearedState.pendingLedger, undefined);
    assert.equal(rowCells(c9)[9], '进行中');
  });

  const d10 = path.join(tmpHome, 'org', 'deliverables', 'TESTBRAND', `${c10}-restart`);
  const d11 = path.join(tmpHome, 'org', 'deliverables', 'TESTBRAND', `${c11}-restart`);
  await Promise.all([open(c10, `${c10}-restart`), open(c11, `${c11}-restart`)]);
  check('并发登记两单不丢行', () => {
    const rows = lf(ledger);
    assert.ok(rows.includes('`' + c10 + '`'));
    assert.ok(rows.includes('`' + c11 + '`'));
  });
  const h10 = await hire(c10, '重启单');
  const registered2 = [];
  plugin.apply({ ...ctx, tools: { register: (def) => registered2.push(def) } }, { posts: ['dc-05'], maxDepth: 2 });
  const tool2 = (name) => tool(name, registered2);
  const sentBeforeRestart = sent.length;
  const again10 = await tool2('corps_hire').execute({ post: 'dc-05', title: '重启后续派', order: '继续写', member: h10.member, case_no: c10, deliver_to: d10 }, exec);
  check('插件重新装载后仍能从 state 认出成员所属单并续派到原工作树', () => {
    assert.equal(again10.continuous, true);
    assert.equal(again10.worktree, path.join(tmpHome, '.worktrees', c10));
    assert.equal(sent.length, sentBeforeRestart + 1);
    assert.match(sent[sentBeforeRestart][1], new RegExp(c10));
  });
  let crossAfterRestart = false;
  try { await tool2('corps_hire').execute({ post: 'dc-05', title: '重启后串单', order: '不该成功', member: h10.member, case_no: c11, deliver_to: d11 }, exec); }
  catch (error) { crossAfterRestart = /already belongs to|belongs to/.test(error.message); }
  check('插件重新装载后，持久归属仍能阻止同一成员跨单', () => assert.equal(crossAfterRestart, true));

  console.log(fail === 0 ? '\n✓ 工作树 v3 冒烟通过' : `\n✗ ${fail} 项失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
