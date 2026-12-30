/**
 * v3 插件装载冒烟：把军团插件装进真实 cordis 子集，验证九件工具经宿主注册后
 * 能走通「开单 → 派激活岗 → 管家预检 → DC-12 验收 → 管家按结论结单」。
 *
 *   & $env:DSH_NODE_EXECUTABLE corps/plugin/scripts/smoke.cjs
 *
 * 只在临时 Git 仓库、临时运行状态和临时镜像里运行。旧断言「七件工具、四类结果、
 * 一条 verdict=行 由管家自判」已随 v3 废止；细粒度门禁见 governance-v3-smoke.cjs。
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ASAR = path.join(path.dirname(process.execPath), 'resources', 'app.asar', 'dsh', 'node_modules');
const altAsar = 'D:/deepseek harness/resources/app.asar/dsh/node_modules';
const modules = fs.existsSync(path.join(ASAR, '@deepseek-ai')) ? ASAR : altAsar;
let fail = 0;
let pass = 0;
const ok = (s) => { pass++; console.log('  ✓', s); };
const bad = (s) => { fail++; console.error('  ✗', s); };
const check = (name, fn) => {
  try { fn(); ok(name); } catch (error) { bad(name + '：' + error.message); }
};

(async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-smoke-v3-'));
  const tmpCloud = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-smoke-v3-cloud-'));
  const git = (...args) => execFileSync('git', ['-C', tmpHome, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Corps Smoke');
  git('config', 'user.email', 'corps-smoke@local');
  const knowledge = path.join(tmpHome, 'org', 'knowledge');
  fs.mkdirSync(knowledge, { recursive: true });
  fs.writeFileSync(path.join(tmpHome, '.gitignore'), '/.worktrees/\n', 'utf8');
  fs.writeFileSync(path.join(tmpHome, 'notes.txt'), 'baseline\n', 'utf8');
  fs.writeFileSync(path.join(knowledge, '05-台账.md'), [
    '# 05 台账（冒烟临时本，11 列）', '',
    '| 编号 | 单据类型 | 谁提的 | 要什么 | 派给谁 | 交付物与路径 | 截止 | 派工计划 | 产物清单 | 流程状态 | 验收结论 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    '| `RQ-YYYYMMDD-99-VIBESOUL` | RQ 需求 | （示例） | （示例） | （示例） | （示例） | — | （示例） | （示例） | 进行中 | 待验收 |', '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(knowledge, '品牌注册表.md'), [
    '# 品牌注册表（临时）', '',
    '| 品牌代码 | 品牌名 | 状态 | 优先级 | 锚点卡路径 | 授权状态 | 备注 |',
    '|---|---|---|---|---|---|---|',
    '| VIBESOUL | VibeSoul | 在营 | 1 | [卡](卡.md) | 测试 | 在营 |', '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(knowledge, '17-岗位激活名单.md'), [
    '# 岗位激活名单（临时）', '',
    '| 岗位代码 | 姓名 | 职责 | 品牌 | 状态 | 说明 | 依据 |',
    '|---|---|---|---|---|---|---|',
    '| DC-05 | 韩渠 | 销售负责人 | VIBESOUL | **激活** | 冒烟 | §1 |',
    '| DC-06 | 苏肆 | 电商负责人 | VIBESOUL | 休眠 | 冒烟 | §1 |',
    '| DC-12 | 稽白 | 独立验收 | VIBESOUL | 激活 | 冒烟 | §1 |', '',
  ].join('\n'), 'utf8');
  git('add', '.gitignore', 'notes.txt', 'org/knowledge');
  git('commit', '-m', 'baseline: v3 plugin smoke');
  process.env.DSH_CORPS_HOME = tmpHome;
  process.env.DSH_CORPS_CLOUD_ROOT = tmpCloud;

  const { Context } = await import(pathToFileURL(path.join(modules, '@deepseek-ai/cordis/lib/index.js')).href)
    .then((m) => ({ Context: m.Context ?? m.default?.Context ?? m.default }));
  const plugin = await import(pathToFileURL(path.resolve(__dirname, '..', 'dispatch.js')).href);
  ok(`插件在真实 cordis 中装载：name=${plugin.name} inject=${JSON.stringify(plugin.inject)}`);

  const registered = [];
  const ids = new Map();
  const agents = new Map();
  let startedCount = 0;
  const subagents = {
    rootOf: () => ({ id: 'root' }),
    listDescendants: async () => [],
    capacityOf: () => ({ running: 0, limit: 4 }),
    resolveName: async (_sender, name) => {
      if (!ids.has(name)) throw new Error(`unknown member ${name}`);
      return ids.get(name);
    },
    sendMessage: async () => 'msg-ok',
    interrupt: async (id) => { const a = agents.get(id); if (a) a.status = 'interrupted'; },
    startActivation: async (opts) => {
      startedCount++;
      const name = `沈枢/员工-${startedCount}`;
      const id = `w${startedCount}`;
      ids.set(name, id);
      agents.set(id, { status: 'running', session: { id, presetId: 'dc-05', append() {} } });
      return { name, childId: id, dispose() {} };
    },
  };
  const systemPrompt = { getContextOrder: () => 10, context(opts) { this.last = opts; return () => {}; } };
  const ctx = new Context();
  ctx.tools = { register: (def) => registered.push(def) };
  ctx.subagents = subagents;
  ctx.agents = { get: (id) => agents.get(id) };
  ctx.systemPrompt = systemPrompt;
  ctx.get = (name) => {
    if (name === 'sandboxPolicy') return { overrideOf: () => 'workspace-write', registerWritableRoot: () => () => {} };
    if (name === 'agentPresets') return { presetForSession: (session) => session?.presetId, composedPreset: (agentCtx) => agentCtx?.presetId };
    return undefined;
  };
  plugin.apply(ctx, { posts: ['dc-05', 'dc-06', 'dc-12'], maxDepth: 2 });
  const registeredPrompt = systemPrompt.last;
  ok(`cordis 注册工具：${registered.map((d) => d.name).join(', ')}`);
  const tool = (name) => registered.find((d) => d.name === name);
  // 宿主给出的真实会话预置；不是由 corps_review 的 reviewer 入参取得的。
  const exec = { agent: { id: 'me', session: { id: 'smoke-dc12', presetId: 'dc-12' } }, signal: undefined };
  const called = async (name, args) => tool(name).execute(args, exec);

  check('十一件工具、参数与输出 schema 齐备', () => {
    assert.deepEqual(registered.map((d) => d.name).sort(), [
      'corps_check', 'corps_cloud_sync', 'corps_deliver', 'corps_hire', 'corps_knowledge_ingest',
      'corps_list', 'corps_open', 'corps_reopen', 'corps_repair', 'corps_review', 'corps_stop',
    ]);
    for (const d of registered) { assert.ok(d.name && d.execute); assert.ok(d.output && d.output.schema, `${d.name} 缺 output.schema`); }
    assert.equal(Boolean(tool('corps_cloud_sync').parameters.post), false);
    assert.ok(registeredPrompt, '没有登记 systemPrompt 上下文');
  });

  const c1 = 'RQ-20261223-01-VIBESOUL';
  const d1 = path.join(tmpHome, 'org', 'deliverables', 'VIBESOUL', `${c1}-smoke`);
  const relTask = path.join('org', 'deliverables', 'VIBESOUL', `${c1}-smoke`);
  const plan = JSON.stringify({
    goal: 'v3 插件装载冒烟', steps: [{ id: 's1', what: '写成片说明', post: 'dc-05', output: '成品.md' }],
    dependencies: [], parallel: [], pxfNodes: ['卖点表', '脚本', '低清校样', '成片'], founderApprovalNodes: ['发布前'], risks: ['临时冒烟'],
    preReading: [{ path: 'notes.txt', why: '冒烟先读基线说明' }],
    products: [{ name: '成品说明', type: '文档', owner: 'dc-05', path: '成品.md', templateVersion: 'v3', exists: false, acceptanceStatus: '待验收', rightsStatus: '原创', sha256: '' }],
  });
  const openArgs = { case_no: c1, brand_code: 'VIBESOUL', asked_by: '创始人', ask: '冒烟：v3 插件装载', owner: '韩渠（DC-05）', deliver_to: d1, due: '2026-12-23', plan_json: plan };
  const listOut = await called('corps_list', {});
  check('corps_list 输出成员与容量', () => { assert.ok(Array.isArray(listOut.members)); assert.equal(listOut.limit, 4); });
  let rejectedUnknownBrand = false;
  try { await called('corps_open', { ...openArgs, brand_code: 'UNKNOWN' }); } catch (error) { rejectedUnknownBrand = /在营品牌/.test(error.message); }
  check('非在营品牌不得开单', () => assert.equal(rejectedUnknownBrand, true));
  const opened = await called('corps_open', openArgs);
  check('开单写 11 列台账，流程为进行中', () => {
    assert.equal(opened.case_no, c1);
    const row = fs.readFileSync(path.join(knowledge, '05-台账.md'), 'utf8').split(/\r?\n/).find((l) => l.includes('`' + c1 + '`'));
    assert.equal(row.split('|').slice(1, -1).length, 11);
    assert.match(row, /进行中/); assert.match(row, /待验收\s*\|$/);
  });
  let rejectedDormant = false;
  try { await called('corps_hire', { post: 'dc-06', title: '休眠岗', order: '不应成功', case_no: c1, deliver_to: d1 }); } catch (error) { rejectedDormant = /不在当前激活名单/.test(error.message); }
  check('休眠岗硬拒绝', () => assert.equal(rejectedDormant, true));
  const hired = await called('corps_hire', { post: 'dc-05', title: '写说明', order: '写成品说明', case_no: c1, deliver_to: d1 });
  const wt = path.join(tmpHome, '.worktrees', c1);
  check('派激活岗后使用本单独立工作树', () => { assert.equal(hired.worktree, wt); assert.ok(fs.existsSync(wt)); assert.equal(git('status', '--porcelain'), ''); });
  fs.mkdirSync(path.join(wt, relTask), { recursive: true });
  const smokeDeliverable = [
    '# v3 冒烟成品', '',
    '自证清单',
    '- 已核事实与数据：与开单说明一致；证据：成品.md 第 3 段',
    '- 已核受众与禁区：仅用于本次冒烟验收；证据：成品.md 第 4 段',
    '- 已核格式与交付：文件已在本单任务目录；证据：成品.md 第 5 段', '',
    '交付说明。', '',
  ].join('\n');
  fs.writeFileSync(path.join(wt, relTask, '成品.md'), smokeDeliverable, 'utf8');
  let refusedBeforeReview = false;
  try { await called('corps_deliver', { case_no: c1, deliver_to: d1 }); } catch (error) { refusedBeforeReview = /no valid acceptance conclusion/.test(error.message); }
  check('无 DC-12 有效结论，管家直接 corps_deliver 被拒', () => assert.equal(refusedBeforeReview, true));
  await called('corps_check', { case_no: c1, result: '齐', evidence: 'CHK-smoke：形式齐' });
  assert.match(fs.readFileSync(path.join(knowledge, '05-台账.md'), 'utf8'), new RegExp(`\\| \`${c1}\` .* \\| 待验收 \\| 待DC-12验收 \\|`));
  const reviewed = await called('corps_review', { case_no: c1, reviewer: 'dc-12', result: '通过', evidence: 'REV-smoke：临时验收通过' });
  check('管家核对不等于验收：DC-12 通过后仍未自动结单', () => {
    assert.match(reviewed.review_id, /^REV-/);
    assert.match(fs.readFileSync(path.join(knowledge, '05-台账.md'), 'utf8'), new RegExp(`\\| \`${c1}\` .* \\| 待验收 \\| 通过（待结单） \\|`));
  });
  const out = await called('corps_deliver', { case_no: c1, deliver_to: d1 });
  check('管家按有效结论结单：任务目录合入、状态已完成、证据入登记', () => {
    assert.equal(out.status, '已完成'); assert.equal(out.integrated, true); assert.equal(out.worktree_cleaned, true);
    assert.match(out.release_id, /^REL-/); assert.equal(out.release_evidence_id, reviewed.review_id);
    const row = fs.readFileSync(path.join(knowledge, '05-台账.md'), 'utf8').split(/\r?\n/).find((l) => l.includes('`' + c1 + '`'));
    assert.match(row, /已完成/); assert.match(row, /通过\s*\|$/);
    assert.equal(fs.readFileSync(path.join(d1, '成品.md'), 'utf8').replace(/\r\n/g, '\n'), smokeDeliverable);
    assert.equal(fs.existsSync(path.join(wt, 'outside-does-not-exist.txt')), false);
    assert.equal(fs.existsSync(wt), false);
    assert.equal(fs.existsSync(path.join(tmpCloud, `${c1}-smoke`, '成品.md')), true);
    const state = JSON.parse(fs.readFileSync(path.join(tmpHome, '.git', 'corps', 'state.json'), 'utf8'));
    assert.equal(state.cases[c1].releases.length, 1); assert.equal(state.cases[c1].releases[0].acceptance.evidenceId, reviewed.review_id);
    assert.equal(git('status', '--porcelain'), '');
  });
  let d7Blocked = false;
  try { await called('corps_cloud_sync', { action: 'prepare', case_no: c1 }); } catch (error) { d7Blocked = /D7/.test(error.message); }
  check('D7 生效：已完成单调用 prepare 仍被拒', () => assert.equal(d7Blocked, true));
  const rendered = tool('corps_deliver').output.render({}, out);
  check('corps_deliver render 输出本地镜像落点', () => assert.ok(JSON.stringify(rendered).includes('local delivery mirror')));

  console.log(fail === 0 ? `\n✓ v3 插件装载冒烟通过（${pass} 项）` : `\n✗ ${fail} 项失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((error) => { console.error('✗ ' + (error.stack || error)); process.exit(1); });
