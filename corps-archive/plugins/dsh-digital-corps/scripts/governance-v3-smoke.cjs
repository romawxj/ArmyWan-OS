/**
 * v3 第 2 批治理冒烟（N5–N10 / R6 / C1–C3）。
 *
 *   node corps/plugin/scripts/governance-v3-smoke.cjs
 *
 * 只在临时 Git 仓库和临时本地镜像里运行，不碰真台账、真运行状态或移动云盘。
 * 覆盖面：11 列台账与开单计划门禁；在营品牌/激活岗位；工作树隔离；
 * 齐/不齐只动状态；无有效结论不得结单；伪造授权在工作树模块被拒；
 * DC-12 通过后只合入任务目录、台账和 runtime 同步；上游未验收不得开单。
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-v3-smoke-'));
const tmpCloud = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-v3-cloud-'));
const git = (...args) => execFileSync('git', ['-C', tmpHome, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ledgerRel = 'org/knowledge/05-台账.md';
const ledgerFile = path.join(tmpHome, ledgerRel);
let fail = 0;
let negatives = 0;
const check = (name, fn) => {
  try { fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};
const rejects = async (fn, pattern, label) => {
  let error;
  try { await fn(); } catch (caught) { error = caught; }
  assert.ok(error, `${label}: expected rejection, but call succeeded`);
  if (pattern) assert.match(String(error.message), pattern);
  negatives++;
  console.log('  ✓ 负例：' + label + ' → ' + String(error.message).replace(/\s+/g, ' ').slice(0, 180));
};
const readState = () => JSON.parse(fs.readFileSync(path.join(tmpHome, '.git', 'corps', 'state.json'), 'utf8'));
const cellsOf = (line) => line.split('|').slice(1, -1).map((x) => x.trim());
const ledgerRow = (caseNo) => fs.readFileSync(ledgerFile, 'utf8').split(/\r?\n/).find((l) => l.includes('`' + caseNo + '`') && !l.includes('（示例）'));
const clean = () => assert.equal(git('status', '--porcelain'), '', 'main must be clean');
const waitFor = async (predicate, message, timeoutMs = 2000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(message || 'waitFor timeout');
};

(async () => {
  git('init', '-b', 'main');
  git('config', 'user.name', 'Corps V3 Smoke');
  git('config', 'user.email', 'corps-v3-smoke@local');
  fs.mkdirSync(path.join(tmpHome, 'org', 'knowledge'), { recursive: true });
  fs.writeFileSync(path.join(tmpHome, '.gitignore'), '/.worktrees/\n', 'utf8');
  fs.writeFileSync(path.join(tmpHome, 'notes.txt'), 'baseline\nsecond line\nthird line\n', 'utf8');
  fs.writeFileSync(ledgerFile, [
    '# 治理 v3 冒烟临时台账（11 列）', '',
    '| 编号 | 单据类型 | 谁提的 | 要什么 | 派给谁 | 交付物与路径 | 截止 | 派工计划 | 产物清单 | 流程状态 | 验收结论 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
    '| `RQ-YYYYMMDD-99-VIBESOUL` | RQ 需求 | （示例） | （示例） | （示例） | （示例） | — | （示例） | （示例） | 进行中 | 待验收 |',
    '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(tmpHome, 'org', 'knowledge', '品牌注册表.md'), [
    '# 品牌注册表（临时）', '',
    '| 品牌代码 | 品牌名 | 状态 | 优先级 | 锚点卡路径 | 授权状态 | 备注 |',
    '|---|---|---|---|---|---|---|',
    '| VIBESOUL | VibeSoul | 在营 | 1 | [卡](卡.md) | 测试 | 在营 |',
    '| PAUSEDBRAND | 暂停品牌 | 暂停 | 2 | [卡](卡.md) | 测试 | 不应可开单 |',
    '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(tmpHome, 'org', 'knowledge', '17-岗位激活名单.md'), [
    '# 岗位激活名单（临时）', '',
    '| 岗位代码 | 姓名 | 职责 | 品牌 | 状态 | 说明 | 依据 |',
    '|---|---|---|---|---|---|---|',
    '| DC-05 | 韩渠 | 销售负责人 | VIBESOUL | **激活** | 冒烟 | §1 |',
    '| DC-06 | 苏肆 | 电商负责人 | VIBESOUL | 休眠 | 冒烟 | §1 |',
    '| DC-12 | 稽白 | 独立验收 | VIBESOUL | 激活 | 冒烟 | §1 |',
    '',
  ].join('\n'), 'utf8');
  git('add', '.gitignore', 'notes.txt', ledgerRel,
    'org/knowledge/品牌注册表.md', 'org/knowledge/17-岗位激活名单.md');
  git('commit', '-m', 'baseline: v3 smoke home');

  process.env.DSH_CORPS_HOME = tmpHome;
  process.env.DSH_CORPS_CLOUD_ROOT = tmpCloud;
  process.env.DSH_CORPS_STATE_KEY_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'corps-v3-key-')), 'state-signing.key');
  process.env.DSH_CORPS_STOP_SETTLE_MS = '30';
  const plugin = await import(pathToFileURL(path.resolve(__dirname, '..', 'dispatch.js')).href);
  const runtime = await import(pathToFileURL(path.resolve(__dirname, '..', 'runtime.js')).href);
  const worktree = await import(pathToFileURL(path.resolve(__dirname, '..', 'worktree.js')).href);
  const publisher = await import(pathToFileURL(path.resolve(__dirname, '..', 'publisher.js')).href);
  const cloud = await import(pathToFileURL(path.resolve(__dirname, '..', 'cloud.js')).href);
  const gate = await import(pathToFileURL(path.resolve(__dirname, '..', 'acceptance-gate.js')).href);
  const presetModule = await import(pathToFileURL(path.resolve(__dirname, '..', 'presets.js')).href);

  const registered = [];
  const guards = [];
  const toolResultListeners = [];
  let rootGuardCalls = 0;
  let scopedGuardCalls = 0;
  const started = [];
  const sent = [];
  const ids = new Map();
  const agents = new Map();
  let approvalAvailable = true;
  let approvalHandler = async () => 'unavailable';
  let interruptRefuses = false;
  const approvalRequests = [];
  const approval = {
    async request(request) {
      approvalRequests.push(request);
      if (!approvalAvailable) throw new Error('smoke approval unavailable');
      return approvalHandler(request);
    },
  };
  let n = 0;
  const subagents = {
    rootOf: () => ({ id: 'root' }),
    listDescendants: async () => [],
    capacityOf: () => ({ running: 0, limit: 4 }),
    async resolveName(_sender, name) {
      if (!ids.has(name)) throw new Error(`unknown member ${name}`);
      return ids.get(name);
    },
    async sendMessage(_sender, id, parts) { sent.push([id, parts[0].text]); return `m-${id}`; },
    async startActivation(opts) {
      started.push(opts);
      n++;
      const name = `沈枢/员工-${n}`;
      const id = `w${n}`;
      ids.set(name, id);
      const session = {
        id, recordedPreset: opts.agentPreset, appended: [], sandboxOverride: undefined,
        append(type, payload) {
          this.appended.push([type, payload]);
          if (type === 'sandbox/mode') this.sandboxOverride = payload.mode;
        },
      };
      agents.set(id, {
        id,
        status: 'running',
        session,
        ctx: { composedPreset: opts.agentPreset },
      });
      return { name, childId: id, dispose() {} };
    },
    async interrupt(id) { const a = agents.get(id); if (a) { a.interruptCalls = (a.interruptCalls || 0) + 1; if (!interruptRefuses) a.status = 'interrupted'; } },
  };
  const agentPresets = {
    presetForSession: (session) => session?.recordedPreset,
    composedPreset: (agentCtx) => agentCtx?.composedPreset,
  };
  const sandboxPolicy = {
    overrideOf: (session) => session?.sandboxOverride ?? 'workspace-write',
    resolve: (request = {}) => ({ mode: sandboxPolicy.overrideOf(request.session) }),
  };
  const tools = {
    register: (def) => registered.push(def),
    guard: (fn) => { scopedGuardCalls++; guards.push(fn); return () => { const at = guards.indexOf(fn); if (at >= 0) guards.splice(at, 1); }; },
  };
  const ctx = {
    tools,
    on(name, fn) {
      if (name !== 'tools/result') return () => {};
      toolResultListeners.push(fn);
      return () => { const at = toolResultListeners.indexOf(fn); if (at >= 0) toolResultListeners.splice(at, 1); };
    },
    subagents,
    agents: { get: (id) => agents.get(id) },
    get: (name) => name === 'sandboxPolicy'
      ? sandboxPolicy
      : name === 'agentPresets' ? agentPresets : name === 'approval' ? approval : undefined,
    systemPrompt: { getContextOrder: () => 10, context() {} },
  };
  // 真实 Cordis：预置插件拿到的是带 scope 的子上下文；根上下文用
  // Symbol.for('cordis.root') 取得。模拟根上独立的 unscoped tools.guard，
  // 以抓出“只在管家 scope 注册”的假防御。
  ctx[Symbol.for('cordis.root')] = { tools: {
    guard: (fn) => { rootGuardCalls++; guards.push(fn); return () => { const at = guards.indexOf(fn); if (at >= 0) guards.splice(at, 1); }; },
  } };
  plugin.apply(ctx, { posts: ['dc-05', 'dc-06', 'dc-12'], maxDepth: 2 });
  const tool = (name) => registered.find((d) => d.name === name);
  const exec = {
    agent: { id: 'me', session: { id: 'sess-smoke-dc12', recordedPreset: 'dc-12' }, ctx: { composedPreset: 'dc-12' } },
    signal: undefined,
  };
  const nonDc12Exec = {
    agent: { id: 'steward', session: { id: 'sess-smoke-steward', recordedPreset: 'ai-steward' }, ctx: { composedPreset: 'ai-steward' } },
    signal: undefined,
  };
  const pxfExec = {
    agent: { id: 'pxf-smoke', session: { id: 'sess-smoke-pxf', recordedPreset: 'dc-01-01' }, ctx: { composedPreset: 'dc-01-01' } },
    signal: undefined,
  };

  check('注册 13 件 v3 工具（含受限技术自修、创始人确认与 PXF 评审）', () => {
    assert.deepEqual(registered.map((d) => d.name).sort(), [
      'corps_approve', 'corps_check', 'corps_cloud_sync', 'corps_deliver', 'corps_hire', 'corps_knowledge_ingest',
      'corps_list', 'corps_open', 'corps_pxf_review', 'corps_reopen', 'corps_repair', 'corps_review', 'corps_stop',
    ]);
  });
  check('GG-08-D1：撤销闸注册在 Cordis 根上下文的 unscoped guard，而非管家 scope', () => {
    assert.equal(rootGuardCalls, 1);
    assert.equal(scopedGuardCalls, 0);
  });
  check('GG-01：DC-12 预置只挂复核工具，且工具注册受 onlyTools 白名单过滤', () => {
    const dc12 = presetModule.CORPS_PRESETS.find((p) => p.config.id === 'dc-12');
    const mounted = dc12?.config.plugins.find((p) => p.id === 'corps-review');
    assert.equal(mounted?.name, '@local/dsh-digital-corps');
    assert.deepEqual(mounted?.config.onlyTools, ['corps_review']);
    const filtered = [];
    plugin.apply({ ...ctx, tools: {
      register: (def) => filtered.push(def),
      guard: (fn) => { guards.push(fn); return () => {}; },
    } }, { onlyTools: ['corps_review'] });
    assert.deepEqual(filtered.map((d) => d.name), ['corps_review']);
  });
  check('GG-01-D1/G13：真实预置只在管家、DC-12 与 DC-01-01 内挂插件，不存在全局继承', () => {
    const mounts = presetModule.CORPS_PRESETS.flatMap((p) => p.config.plugins
      .filter((row) => row.name === '@local/dsh-digital-corps')
      .map((row) => ({ preset: p.config.id, row })));
    assert.deepEqual(mounts.map((m) => `${m.preset}:${m.row.id}`).sort(), ['ai-steward:corps-dispatch', 'dc-01-01:corps-pxf', 'dc-12:corps-review']);
    const steward = mounts.find((m) => m.preset === 'ai-steward').row;
    assert.deepEqual([...steward.config.onlyTools].sort(), [
      'corps_approve', 'corps_check', 'corps_cloud_sync', 'corps_deliver', 'corps_hire', 'corps_knowledge_ingest',
      'corps_list', 'corps_open', 'corps_reopen', 'corps_repair', 'corps_stop',
    ]);
    assert.ok(!steward.config.onlyTools.includes('corps_review'));
    assert.ok(!steward.config.onlyTools.includes('corps_pxf_review'));
    const pxf = mounts.find((m) => m.preset === 'dc-01-01').row;
    assert.deepEqual(pxf.config.onlyTools, ['corps_pxf_review']);
    assert.ok(!pxf.config.onlyTools.includes('corps_approve'));
    const patch = fs.readFileSync(path.resolve(__dirname, '..', '..', 'patch', '01-corps-rows.yml'), 'utf8');
    assert.match(patch, /# @@CORPS_ROWS_BEGIN@@\r?\n- insert:\r?\n  - id: "preset-ai-steward"/);
    assert.doesNotMatch(patch, /-\s*id:\s*"corps-dispatch"\s*\r?\n\s*name:\s*"@local\/dsh-digital-corps"\s*\r?\n\s*config:\s*\{\s*\}/);
  });
  check('runtime 导出唯一五状态字典，v1 状态可只读迁移', () => {
    assert.deepEqual([...runtime.CASE_STATES], ['进行中', '待验收', '卡住', '待批准', '已完成']);
    const legacy = runtime.migrateCorpsState({ version: 1, cases: { 'RQ-OLD': { status: '不行' } }, members: {}, stops: {} });
    assert.equal(legacy.version, 2);
    assert.equal(legacy.cases['RQ-OLD'].migratedFromV1, true);
    assert.equal(legacy.cases['RQ-OLD'].checks.length, 0);
  });

  const c1 = 'RQ-20261222-11-VIBESOUL';
  const d1 = path.join(tmpHome, 'org', 'deliverables', 'VIBESOUL', `${c1}-视频成片`);
  const makePlan = (deliverTo, deps = []) => JSON.stringify({
    goal: '验证 v3 治理门禁与验收链',
    steps: [{ id: 's1', what: '写出成片交付件', post: 'dc-05', output: path.join('成片.md') }],
    dependencies: deps,
    parallel: [],
    pxfNodes: ['卖点表', '脚本', '低清校样', '成片'],
    founderApprovalNodes: ['成片发布前'],
    risks: ['冒烟临时件'],
    preReading: [{ path: 'notes.txt', why: '冒烟必读基线' }],
    products: [{ name: '成片说明', type: '文档', owner: 'dc-05', path: '成片.md', templateVersion: 'v3', exists: false, acceptanceStatus: '待验收', rightsStatus: '原创', sha256: '' }],
  });
  const open = (caseNo, brand, deliverTo, plan = makePlan(deliverTo), deps = []) => tool('corps_open').execute({
    case_no: caseNo, brand_code: brand, asked_by: '创始人', ask: `冒烟 ${caseNo}`,
    owner: '韩渠（DC-05）', deliver_to: deliverTo, due: '2026-12-23', plan_json: plan,
  }, exec);

  await rejects(() => open(c1, 'UNKNOWN', d1), /在营品牌/, '未知品牌不得开单');
  const incomplete = JSON.parse(makePlan(d1)); incomplete.pxfNodes = ['脚本'];
  await rejects(() => open(c1, 'VIBESOUL', d1, JSON.stringify(incomplete)), /PXF 必审节点/, 'PXF 节点不全不得开单');
  const noFounder = JSON.parse(makePlan(d1)); noFounder.founderApprovalNodes = [];
  await rejects(() => open(c1, 'VIBESOUL', d1, JSON.stringify(noFounder)), /founderApprovalNodes 至少登记一个需创始人批准的节点/, '缺创始人批准节点不得开单');
  const noProducts = JSON.parse(makePlan(d1)); noProducts.products = [];
  await rejects(() => open(c1, 'VIBESOUL', d1, JSON.stringify(noProducts)), /产物清单 products 不能为空/, '缺产物清单不得开单');
  const escapeProduct = JSON.parse(makePlan(d1)); escapeProduct.products[0].path = '../outside.md';
  await rejects(() => open(c1, 'VIBESOUL', d1, JSON.stringify(escapeProduct)), /products\[0\]\.path 必须位于本单任务目录内/, '产物路径越出本单任务目录不得开单');
  const noReading = JSON.parse(makePlan(d1)); delete noReading.preReading;
  await rejects(() => open(c1, 'VIBESOUL', d1, JSON.stringify(noReading)), /preReading[^\n]*开工前必读清单/, '缺开工前必读清单不得开单');
  const fakeReading = JSON.parse(makePlan(d1)); fakeReading.preReading = [{ path: 'no-such-reading.md', why: '不存在' }];
  await rejects(() => open(c1, 'VIBESOUL', d1, JSON.stringify(fakeReading)), /preReading\[0\]\.path 不存在/, '开工前必读清单列了不存在的文件不得开单');
  const o1 = await open(c1, 'VIBESOUL', d1);
  check('带在营品牌、11 列台账、计划/产物引用齐全才开单', () => {
    assert.equal(o1.case_no, c1);
    const row = cellsOf(ledgerRow(c1));
    assert.equal(row.length, 11);
    assert.equal(row[7], `state.json#${c1}.plan.v1`);
    assert.equal(row[8], `state.json#${c1}.products.v1(1)`);
    assert.equal(row[9], '进行中');
    assert.equal(row[10], '待验收');
    const s = readState();
    assert.equal(s.version, 2);
    assert.equal(s.cases[c1].status, '进行中');
    assert.equal(s.cases[c1].plan.steps.length, 1);
    assert.equal(s.cases[c1].products.length, 1);
    clean();
  });

  const h0 = await tool('corps_list').execute({}, exec);
  assert.ok(Array.isArray(h0.members));

  await rejects(() => tool('corps_hire').execute({ post: 'dc-06', title: '休眠岗', order: '不应派', case_no: c1, deliver_to: d1 }, exec), /不在当前激活名单/, '休眠岗不得派工');
  const h1 = await tool('corps_hire').execute({ post: 'dc-05', title: '成片单', order: '写 成片.md', case_no: c1, deliver_to: d1 }, exec);
  const wt1 = path.join(tmpHome, '.worktrees', c1);
  const wt1Expected = fs.realpathSync.native(wt1);
  check('开单后才可派激活岗，工作树独立且订单写的是工作树路径', () => {
    assert.equal(h1.worktree, wt1Expected);
    assert.equal(started[0].cwd, wt1Expected);
    assert.doesNotMatch(started[0].prompt[0].text, /成片说明|成片\.md|落盘要求/, '启动握手不得携带实际订单');
    assert.ok(fs.existsSync(path.join(wt1, ledgerRel)), 'case worktree should include the ledger baseline');
    assert.match(sent[0][1], /成片说明|成片\.md|落盘要求/);
    assert.match(sent[0][1], /开工前必读清单[\s\S]*notes\.txt[\s\S]*冒烟必读基线/, '开工订单应带上本单开工前必读清单');
    clean();
  });

  // ------------------------------------------------ GG-10：必读清单绑定阅读证据与版本
  const worker1SessionId = ids.get(h1.member);
  const notesFile = path.join(wt1, 'notes.txt');
  const notesOriginal = fs.readFileSync(notesFile, 'utf8');
  const notesCanonical = Buffer.from(notesOriginal.replace(/\r\n/g, '\n'), 'utf8');
  const notesCanonicalSha = require('node:crypto').createHash('sha256').update(notesCanonical).digest('hex');
  const readGateFor = (id = worker1SessionId) => Object.values(readState().readingGates || {})
    .find((entry) => entry.sessionId === id);
  await waitFor(() => readGateFor()?.status === 'pending', 'GG-10：派工后应异步落账 pending 阅读闸');
  const initialReadGate = readGateFor();
  check('GG-10：派工后登记必读文件、版本摘要与字节数，阅读闸处于 pending', () => {
    assert.ok(initialReadGate);
    assert.equal(initialReadGate.caseNo, c1);
    assert.equal(initialReadGate.worktree, wt1Expected);
    assert.equal(initialReadGate.required.length, 1);
    assert.equal(initialReadGate.required[0].path, 'notes.txt');
    assert.equal(initialReadGate.required[0].bytes, notesCanonical.length);
    assert.equal(initialReadGate.required[0].sha256, notesCanonicalSha);
    assert.equal(initialReadGate.receipts.length, 0);
  });

  const readingGuardDenial = (sessionId) => guards[0]({
    name: 'fs_write', agent: { session: { id: sessionId } }, arguments: { path: notesFile },
  });
  await rejects(async () => {
    const message = readingGuardDenial(worker1SessionId);
    if (message) throw new Error(message);
  }, /GG-10:.*notes\.txt/, 'GG-10：未读必读文件前，worker 的写工具被宿主 guard 拒绝');
  check('GG-10：阅读闸未满足时只放行 read，不拦截其补读', () => {
    assert.match(String(readingGuardDenial(worker1SessionId)), /GG-10/);
    assert.equal(guards[0]({ name: 'read', agent: { session: { id: worker1SessionId } }, arguments: { path: notesFile } }), undefined);
  });

  const noteLines = notesOriginal.split(/\r?\n/);
  if (noteLines.at(-1) === '') noteLines.pop();
  const emitRead = (valuePath, first, last, { callId, totalLines = noteLines.length, isError = false } = {}) => {
    const lines = [];
    for (let number = first; number <= last; number++) lines.push({ number, text: noteLines[number - 1] ?? '' });
    const result = isError
      ? { isError: true, content: [{ type: 'text', text: 'simulated read error' }] }
      : { isError: false, value: { path: valuePath, offset: first, lines, totalLines } };
    for (const listener of toolResultListeners) {
      listener({ name: 'read', callId, agent: { session: { id: worker1SessionId } } }, result);
    }
  };

  await rejects(async () => {
    emitRead(path.join(wt1, ledgerRel), 1, 1, { callId: 'gg10-wrong-path', totalLines: 10 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const message = readingGuardDenial(worker1SessionId);
    if (message) throw new Error(message);
  }, /GG-10/, 'GG-10：伪造同会话读取其它文件的结果，不能解开 notes.txt 必读闸');
  await rejects(async () => {
    emitRead(notesFile, 1, noteLines.length, { callId: 'gg10-error-result', isError: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const message = readingGuardDenial(worker1SessionId);
    if (message) throw new Error(message);
  }, /GG-10/, 'GG-10：isError=true 的失败 read 不能伪装成已读证据');
  await rejects(async () => {
    emitRead(notesFile, 1, 1, { callId: 'gg10-partial' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const message = readingGuardDenial(worker1SessionId);
    if (message) throw new Error(message);
  }, /GG-10/, 'GG-10：只读到第 1 行（总 3 行）不能通过，写工具仍被拒');
  await rejects(async () => {
    emitRead(notesFile, 2, 3, { callId: 'gg10-partial' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const message = readingGuardDenial(worker1SessionId);
    if (message) throw new Error(message);
  }, /GG-10/, 'GG-10：用相同 callId 重放剩余行的 read 结果不能补成覆盖');
  await rejects(async () => {
    fs.appendFileSync(notesFile, 'tampered after registration\n', 'utf8');
    emitRead(notesFile, 1, noteLines.length + 1, { callId: 'gg10-stale-version', totalLines: noteLines.length + 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const message = readingGuardDenial(worker1SessionId);
    fs.writeFileSync(notesFile, notesOriginal, 'utf8');
    if (message) throw new Error(message);
  }, /GG-10/, 'GG-10：必读文件在登记后被改动，即使读完当前内容也不能解闸');

  emitRead(notesFile, 2, noteLines.length, { callId: 'gg10-remaining-lines' });
  await waitFor(() => readGateFor()?.status === 'satisfied', 'GG-10：覆盖整份必读文件后应异步落账 satisfied', 10000);
  const satisfiedReadGate = readGateFor();
  const readingAudit = await runtime.readAuditTail(tmpHome, 100);
  check('GG-10：连续的全量阅读覆盖整份文件后才解闸，回执与状态签名落账', () => {
    assert.equal(satisfiedReadGate.status, 'satisfied');
    assert.equal(satisfiedReadGate.receipts.length, 2);
    assert.deepEqual(satisfiedReadGate.receipts.map((entry) => [entry.firstLine, entry.lastLine, entry.totalLines]),
      [[1, 1, 3], [2, 3, 3]]);
    assert.equal(satisfiedReadGate.receipts.at(-1).callId, 'gg10-remaining-lines');
    assert.equal(satisfiedReadGate.required[0].sha256, notesCanonicalSha);
    assert.equal(readingGuardDenial(worker1SessionId), undefined);
    assert.ok(readingAudit.some((event) => event.event === 'reading-evidence'
      && event.sessionId === worker1SessionId && event.status === 'satisfied'));
  });
  {
    const realStart = subagents.startActivation;
    const realGet = ctx.agents.get;
    const realInterrupt = subagents.interrupt;
    const marker = 'GG-03-D1-缺失会话-实际订单绝不可送达';
    const fakeId = 'w-gg03-missing-session';
    let disposeCalls = 0;
    let interruptCall = null;
    subagents.startActivation = async (opts) => {
      started.push(opts);
      return { name: '缺会话员工', childId: fakeId, dispose() { disposeCalls++; } };
    };
    ctx.agents.get = (id) => id === fakeId ? { id, status: 'running', ctx: { composedPreset: 'dc-05' } } : realGet(id);
    subagents.interrupt = async (id, authority) => {
      interruptCall = { id, authority };
      throw new Error('simulated host interrupt refusal');
    };
    try {
      await rejects(() => tool('corps_hire').execute({
        post: 'dc-05', title: '缺会话负例', order: marker, case_no: c1, deliver_to: d1,
      }, exec), /新员工权限建立\/订单投递失败.*interrupt=false.*dispose=true.*write_revoked=true.*interrupt: simulated host interrupt refusal/, 'GG-03-D1：缺 session 时拒派工，即使 interrupt 失败也尝试 dispose 并保留撤销');
    } finally {
      subagents.startActivation = realStart;
      ctx.agents.get = realGet;
      subagents.interrupt = realInterrupt;
    }
    check('GG-03-D1：缺 session 时启动提示与全部 sendMessage 均不含订单，使用宿主祖先权限中断', () => {
      assert.deepEqual(interruptCall, { id: fakeId, authority: { kind: 'ancestor', agent: exec.agent } });
      assert.equal(disposeCalls, 1);
      assert.ok(!started.at(-1).prompt.some((p) => String(p.text || '').includes(marker)), '启动握手绝对不能带订单');
      assert.ok(!sent.some(([, text]) => String(text || '').includes(marker)), '拒派后不得向该会话发送订单');
      const revoked = guards.some((fn) => String(fn({ agent: { session: { id: fakeId } } }) || '').includes(fakeId));
      assert.ok(revoked, '撤销标记必须保留，防宿主中断失败后 worker 继续工作');
    });
  }
  {
    const realStart = subagents.startActivation;
    const realSend = subagents.sendMessage;
    const realInterrupt = subagents.interrupt;
    const marker = 'GG-03-D1-权限收紧后投递失败-实际订单绝不可送达';
    let handle = null;
    let interruptCall = null;
    subagents.startActivation = async (opts) => {
      const startedHandle = await realStart(opts);
      handle = { ...startedHandle, disposeCalled: false, dispose() { handle.disposeCalled = true; return startedHandle.dispose(); } };
      return handle;
    };
    subagents.sendMessage = async () => { throw new Error('simulated sendMessage refusal after confinement'); };
    subagents.interrupt = async (id, authority) => { interruptCall = { id, authority }; return realInterrupt(id, authority); };
    try {
      await rejects(() => tool('corps_hire').execute({
        post: 'dc-05', title: '发送失败负例', order: marker, case_no: c1, deliver_to: d1,
      }, exec), /新员工权限建立\/订单投递失败.*sendMessage refusal.*dispose=true.*inactive=true.*write_revoked=true/, 'GG-03-D1：权限收紧后订单发送失败同样整单拒绝并撤回写权限');
    } finally {
      subagents.startActivation = realStart;
      subagents.sendMessage = realSend;
      subagents.interrupt = realInterrupt;
    }
    check('GG-03-D1：sendMessage 失败后已收回 read-only、宿主中断并 dispose，guard 仍拒绝该会话', () => {
      assert.ok(handle, '需要实际走完 startActivation');
      assert.equal(handle.disposeCalled, true);
      const live = agents.get(handle.childId);
      assert.equal(live.status, 'interrupted');
      assert.equal(live.session.sandboxOverride, 'read-only');
      assert.deepEqual(interruptCall, { id: handle.childId, authority: { kind: 'ancestor', agent: exec.agent } });
      const guardText = String(guards.map((fn) => fn({ agent: { session: { id: live.session.id } } })).find(Boolean) || '');
      assert.match(guardText, new RegExp(handle.childId));
      assert.ok(!started.at(-1).prompt.some((p) => String(p.text || '').includes(marker)), '启动握手绝对不能带订单');
      assert.ok(!sent.some(([, text]) => String(text || '').includes(marker)), '投递失败后 sent 中没有实际订单');
    });
  }
  await rejects(() => tool('corps_hire').execute({
    post: 'dc-12', title: '续派时偷改岗位', order: '不应送达', member: h1.member, case_no: c1, deliver_to: d1,
  }, exec), /GG-07:.*已登记岗位 dc-05.*不得改写为 dc-12/, 'GG-07：续派时把 dc-05 成员改成 dc-12 被拒');
  {
    const stateFile7 = path.join(tmpHome, '.git', 'corps', 'state.json');
    const original = fs.readFileSync(stateFile7, 'utf8');
    const forged = JSON.parse(original);
    for (const memberRecord of Object.values(forged.members)) {
      if (memberRecord.post === 'dc-05') memberRecord.post = 'dc-12';
    }
    await runtime.writeCorpsState(tmpHome, forged);
    await rejects(() => tool('corps_hire').execute({
      post: 'dc-12', title: '连 state 一起伪造', order: '不应送达', member: h1.member, case_no: c1, deliver_to: d1,
    }, exec), /GG-07:.*真实宿主预置为 dc-05.*与续派岗位 dc-12 不一致/, 'GG-07：即使改写台账成员岗位，仍以宿主真实 preset 读回值拒绝续派');
    fs.writeFileSync(stateFile7, original, 'utf8');
  }
  const h1continued = await tool('corps_hire').execute({
    post: 'dc-05', title: '同岗续派', order: '再补一段说明', member: h1.member, case_no: c1, deliver_to: d1,
  }, exec);
  check('GG-07：同岗续派保留成员岗位且只向原成员发订单', () => {
    assert.equal(h1continued.continuous, true);
    assert.equal(h1continued.post, 'dc-05');
    assert.equal(sent.length, 2);
    assert.equal(sent[1][0], ids.get(h1.member));
    assert.equal(readState().members[ids.get(h1.member)].post, 'dc-05');
    clean();
  });

  const taskRel = path.join('org', 'deliverables', 'VIBESOUL', `${c1}-视频成片`);
  fs.mkdirSync(path.join(wt1, taskRel), { recursive: true });
  fs.writeFileSync(path.join(wt1, taskRel, '成片.md'), [
    '# 冒烟交付件', '',
    '自证清单',
    '- 已核事实与数据：成片说明与登记内容一致；证据：成片.md 第 3 段',
    '- 已核受众与禁区：面向本单读者，无未授权声明；证据：成片.md 第 4 段',
    '- 已核格式与交付：文件名与产物清单一致；证据：成片.md 第 5 段', '',
    '内容通过。', '',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(wt1, 'outside.txt'), '越界测试，不得合入 main\n', 'utf8');

  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /no valid acceptance conclusion/, '无验收结论不得结单');
  const k1 = await tool('corps_check').execute({ case_no: c1, result: '不齐', evidence: '缺一页', note: '缺一页' }, exec);
  check('管家预检「不齐」只把流程推到卡住，不写验收结论', () => {
    assert.equal(k1.status, '卡住');
    assert.equal(cellsOf(ledgerRow(c1))[9], '卡住');
    assert.equal(readState().cases[c1].status, '卡住');
    clean();
  });
  {
    const dirtyDoc = path.join(tmpHome, 'org', '调度', '冒烟_卡住返工指令.md');
    fs.mkdirSync(path.dirname(dirtyDoc), { recursive: true });
    fs.writeFileSync(dirtyDoc, '卡住后管家直接追加的调度文档，未手动 commit。\n', 'utf8');
    const rework = await tool('corps_hire').execute({
      post: 'dc-05', member: h1.member, title: '按缺页意见返工', order: '补齐缺页并回报', case_no: c1, deliver_to: d1,
    }, exec);
    check('卡住可原地返工：自动提交管家调度文档 checkpoint 后派回原成员', () => {
      assert.equal(rework.continuous, true);
      assert.equal(rework.member, h1.member);
      assert.equal(git('status', '--porcelain'), '');
      assert.match(git('log', '-1', '--format=%s'), /checkpoint steward docs/);
      assert.equal(readState().cases[c1].status, '卡住');
      clean();
    });
    const stray = path.join(tmpHome, 'stray-source.js');
    fs.writeFileSync(stray, '// 不是管家文档，不能被自动提交\n', 'utf8');
    await rejects(() => tool('corps_hire').execute({
      post: 'dc-05', member: h1.member, title: '不该派出', order: '不应派', case_no: c1, deliver_to: d1,
    }, exec), /is not clean.*stray-source\.js/, '非调度/知识文档的脏路径仍被 fail-closed 拒绝');
    fs.unlinkSync(stray);
  }
  const k2 = await tool('corps_check').execute({ case_no: c1, result: '齐', evidence: '临时验收检查单 CHK-smoke' }, exec);
  check('管家预检「齐」只推进待验收，不冒充通过', () => {
    assert.equal(k2.status, '待验收');
    assert.equal(readState().cases[c1].reviews.length, 0);
    clean();
  });
  const deliverablesRoot = path.join(tmpHome, 'org', 'deliverables');
  await rejects(() => publisher.publishDeliverable({
    caseNo: c1, deliverTo: d1, allowedRoot: deliverablesRoot, root: tmpCloud,
  }), /acceptance gate: refusing release/, 'C9：发布器自身拒绝无有效验收结论的直接调用');
  {
    const ledgerBeforeForge = fs.readFileSync(ledgerFile, 'utf8');
    const forgedLines = ledgerBeforeForge.split(/\r?\n/);
    const forgedAt = forgedLines.findIndex((line) => line.includes('`' + c1 + '`') && !line.includes('（示例）'));
    const forgedCells = forgedLines[forgedAt].split('|');
    forgedCells[10] = ' 已完成 '; forgedCells[11] = ' 通过 ';
    forgedLines[forgedAt] = forgedCells.join('|');
    fs.writeFileSync(ledgerFile, forgedLines.join('\n'), 'utf8');
    await rejects(() => publisher.publishDeliverable({
      caseNo: c1, deliverTo: d1, allowedRoot: deliverablesRoot, root: tmpCloud,
    }), /acceptance gate: refusing release/, 'C9：只改台账「已完成/通过」不改运行状态，发布器仍拒绝');
    fs.writeFileSync(ledgerFile, ledgerBeforeForge, 'utf8');
    clean();
  }
  await rejects(() => tool('corps_review').execute({
    case_no: c1, reviewer: 'dc-12', result: '通过', evidence: '非 DC-12 会话自报 reviewer=dc-12',
  }, nonDc12Exec), /GG-01:.*ai-steward.*仅 dc-12/, 'GG-01：非 DC-12 会话即使传 reviewer=dc-12 也被宿主预设拦下');
  await rejects(() => tool('corps_review').execute({
    case_no: c1, reviewer: 'dc-12', result: '通过', evidence: '没有宿主会话也想自报',
  }, { agent: { id: 'forged-without-session' }, signal: undefined }), /GG-01: 调用者没有宿主会话/, 'GG-01：缺少宿主会话时无身份来源，拒绝写入结论');
  await rejects(() => tool('corps_review').execute({ case_no: c1, reviewer: 'steward', result: '通过', evidence: '自签' }, exec), /only DC-12|must be one of|enum|invalid/i, '非 DC-12 不得写验收');
  await rejects(() => tool('corps_hire').execute({ post: 'dc-05', title: '补单', order: '不应派', case_no: c1, deliver_to: d1 }, exec), /status is 待验收/, '待验收中不得继续派工');
  const hReview = await tool('corps_hire').execute({
    post: 'dc-12', title: '独立复核', order: '按本轮齐预检独立复核并记录结论', case_no: c1, deliver_to: d1,
  }, exec);
  check('待验收首次齐预检后可新开 dc-12 复核（无需预先登记 reviewer）', () => {
    assert.equal(hReview.post, 'dc-12');
    assert.equal(hReview.continuous, false);
    assert.equal(started.at(-1).agentPreset, 'dc-12');
    assert.equal(readState().cases[c1].reviews.length, 0);
    clean();
  });
  const r1 = await tool('corps_review').execute({ case_no: c1, reviewer: 'dc-12', result: '通过', evidence: 'REV 临时验收检查单' }, exec);
  check('DC-12 真实评审通过只留在待验收（待结单）', () => {
    assert.equal(r1.status, '待验收');
    assert.equal(r1.review_id.startsWith('REV-'), true);
    assert.equal(cellsOf(ledgerRow(c1))[9], '待验收');
    assert.equal(cellsOf(ledgerRow(c1))[10], '通过（待结单）');
    clean();
  });
  await rejects(() => tool('corps_hire').execute({
    post: 'dc-12', title: '重复复核', order: '已出本轮结论，不应再派', case_no: c1, deliver_to: d1,
  }, exec), /status is 待验收/, '本轮已出 DC-12 结论后不得再派复核');
  await rejects(() => tool('corps_review').execute({
    case_no: c1, reviewer: 'dc-12', result: '不通过', evidence: 'GG-09：不补新证据就改写已经落账的通过结论',
  }, exec), /GG-09:.*already used.*new 齐 check/, 'GG-09：通过后无新验收周期不得改写为不通过');
  check('GG-09：被拒的覆盖不改变旧通过结论，结论绑定其齐检查与轮次', () => {
    const s = readState();
    assert.equal(s.cases[c1].reviews.length, 1);
    assert.equal(s.cases[c1].reviews[0].result, '通过');
    assert.equal(s.cases[c1].conclusion, '通过（待结单）');
    assert.equal(s.cases[c1].reviews[0].check_id, s.cases[c1].checks.at(-1).id);
    assert.equal(s.cases[c1].reviews[0].round, 1);
    clean();
  });
  await rejects(() => publisher.publishDeliverable({
    caseNo: c1,
    deliverTo: path.join(deliverablesRoot, 'VIBESOUL', 'wrong-target'),
    allowedRoot: deliverablesRoot,
    root: tmpCloud,
  }), /does not match the case's recorded task folder/, 'C9：发布目标必须绑定该单落账任务目录');
  await rejects(() => worktree.integrateCaseWorktree(tmpHome, {
    caseNo: c1, deliverTo: d1, post: 'forge', authorization: { kind: 'dc-12', caseNo: c1, verdict: '通过', evidenceId: 'REV-forged' },
  }), /no genuine host-issued founder delivery approval|no matching recorded dc-12 acceptance conclusion/, '工作树模块拒绝伪造授权');
  await rejects(() => tool('corps_check').execute({ case_no: c1, result: '不齐', evidence: '复审补件', note: '想推翻通过' }, exec), /cannot overwrite/, '管家form核对不能改写 DC-12 已记录的通过结论');
  await rejects(() => tool('corps_check').execute({ case_no: c1, result: '通过', evidence: '想直接验收' }, exec), /齐|不齐|enum|invalid/i, '预检只能填齐/不齐，不得写验收通过');

  // GG-08：让宿主中断调用“返回成功但 worker 拒绝停下”，负例必须验证宿主
  // guard 确实挡住它继续写文件，并且回执不得把这种情况下报成已停稳。
  interruptRefuses = true;
  const worker1 = agents.get(ids.get(h1.member));
  const held = await tool('corps_stop').execute({ case_no: c1, reason: '停线挂起测试：等待批准' }, exec);
  check('停令把受影响未结单挂为待批准，保留原流程状态和通过结论', () => {
    assert.equal(held.status, 'held');
    const s = readState();
    assert.equal(s.cases[c1].status, '待批准');
    assert.equal(s.stops[held.stop_id].statusBeforeHold[c1], '待验收');
    const row = cellsOf(ledgerRow(c1));
    assert.equal(row[9], '待批准');
    assert.equal(row[10], '通过（待结单）');
    clean();
  });
  check('GG-08：停令持久撤回写权限；拒绝停止时回执如实 inactive_confirmed=false', () => {
    const action = readState().stops[held.stop_id].actions.find((a) => a.id === worker1.id);
    assert.equal(action.interrupt_accepted, true);
    assert.equal(action.write_revoked, true);
    assert.equal(action.observed_status, 'running');
    assert.equal(action.inactive_confirmed, false);
    assert.equal(worker1.status, 'running');
    assert.equal(sandboxPolicy.overrideOf(worker1.session), 'read-only');
    assert.deepEqual(worker1.session.appended.at(-1), ['sandbox/mode', { mode: 'read-only' }]);
  });
  const gg08Marker = path.join(tmpHome, 'GG-08-refused-worker-write.txt');
  const workerAttemptWrite = (agent, target) => {
    const denied = guards.map((fn) => fn({ agent, name: 'fs_write', callId: 'call-GG-08-write', arguments: { path: target, content: 'WORKER WROTE AFTER STOP' } })).find(Boolean);
    if (denied) throw new Error(denied);
    fs.writeFileSync(target, 'WORKER WROTE AFTER STOP\n', 'utf8');
  };
  await rejects(() => Promise.resolve().then(() => workerAttemptWrite(worker1, gg08Marker)), /GG-08:.*强制冻结.*拒绝此工具调用/, 'GG-08：拒绝停止的 worker 继续写文件被宿主全局 guard 在执行前拦住');
  check('GG-08：被拦住的写入没有落盘，未受停令的会话不被误拦', () => {
    assert.equal(fs.existsSync(gg08Marker), false);
    assert.equal(guards.map((fn) => fn({ agent: exec.agent, name: 'fs_write', arguments: {} })).find(Boolean), undefined);
    clean();
  });
  await rejects(() => publisher.publishDeliverable({
    caseNo: c1, deliverTo: d1, allowedRoot: deliverablesRoot, root: tmpCloud,
  }), /acceptance gate: refusing release.*frozen by active stop/, 'C9：停令中的单即使曾有通过评审也不能直接发布');
  await rejects(() => tool('corps_hire').execute({ post: 'dc-05', title: '停令补派', order: '不应派', case_no: c1, deliver_to: d1 }, exec), /正被停令 .* 冻结/, '停令期间不得派工');
  await rejects(() => tool('corps_review').execute({ case_no: c1, reviewer: 'dc-12', result: '通过', evidence: '停令期间复审' }, exec), /is held/, '停令期间不得写评审结论');
  await rejects(() => tool('corps_check').execute({ case_no: c1, result: '齐', evidence: '停令期间预检' }, exec), /is held/, '停令期间不得做预检');
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /正被停令 .* 冻结/, '待批准期间不得结单');
  await rejects(() => tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, confirmed_by: '创始人', note: '继续' }, exec), /GG-04: 未获创始人本次明确批准.*unavailable/, 'GG-04：只填创始人字符串不得绕过宿主批准');
  const noSession = { ...exec, agent: { ...exec.agent, session: { ...exec.agent.session, id: '' } } };
  await rejects(() => tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, note: '无宿主会话' }, noSession), /当前调用没有宿主会话身份/, 'GG-04：没有宿主会话身份不得申请或解冻');
  approvalHandler = async () => 'rejected';
  await rejects(() => tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, note: '拒绝放行' }, exec), /GG-04: 未获创始人本次明确批准.*rejected/, 'GG-04：创始人拒绝本次批准时停令保持');
  assert.equal(readState().stops[held.stop_id].status, 'held');
  approvalAvailable = false;
  await rejects(() => tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, note: '服务不可用' }, exec), /GG-04: 宿主批准请求失败/, 'GG-04：批准服务异常时停令保持');
  approvalAvailable = true;
  approvalHandler = async () => {
    const changed = readState();
    changed.cases[c1].changedDuringApproval = true;
    await runtime.writeCorpsState(tmpHome, changed);
    return 'allowed-once';
  };
  await rejects(() => tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, note: '批准期间状态变化' }, exec), /GG-04: 批准请求后停令状态或版本发生变化/, 'GG-04：批准后状态变化会使之前批准失效');
  assert.equal(readState().stops[held.stop_id].status, 'held');
  const restoreApprovalState = readState(); delete restoreApprovalState.cases[c1].changedDuringApproval;
  await runtime.writeCorpsState(tmpHome, restoreApprovalState);
  approvalHandler = async () => 'allowed-once';
  const approvalCountBefore = approvalRequests.length;
  const reopened = await tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, confirmed_by: '创始人', approval_id: 'APR-old-replayed', note: '测试：只解除冻结，不重启员工' }, exec);
  check('GG-04：宿主批准绑定决定/对象/范围/版本/摘要/时刻/真实会话，且只解冻不重启', () => {
    assert.equal(reopened.status, 'lifted');
    assert.equal(reopened.resume_instruction.includes('不自动重启'), true);
    assert.equal(approvalRequests.length, approvalCountBefore + 1);
    const ask = approvalRequests.at(-1);
    assert.equal(ask.toolName, 'corps_reopen');
    assert.match(ask.reason, /GG-04 创始人放行确认/);
    assert.match(ask.reason, /状态摘要（SHA-256）：[0-9a-f]{64}/);
    assert.equal(reopened.approved_by_session, 'sess-smoke-dc12');
    assert.equal(reopened.approval_id.startsWith('APR-'), true);
    assert.equal(reopened.approved_at, readState().stops[held.stop_id].approval.decidedAt);
    const s = readState();
    assert.equal(s.cases[c1].status, '待验收');
    assert.equal(s.cases[c1].conclusion, '通过（待结单）');
    assert.equal(s.stops[held.stop_id].approval.stateVersion, 2);
    assert.equal(s.stops[held.stop_id].approval.decision, 'lift-stop');
    assert.equal(s.stops[held.stop_id].approval.object.caseNo, c1);
    assert.deepEqual(s.stops[held.stop_id].approval.object.scope, [c1]);
    assert.match(s.stops[held.stop_id].approval.stateDigest, /^[0-9a-f]{64}$/);
    assert.equal(s.stops[held.stop_id].approval.approver.kind, 'dsh-host-approval');
    assert.equal(s.stops[held.stop_id].approval.approver.hostSessionId, 'sess-smoke-dc12');
    assert.equal(s.founderApprovals.length, 1);
    assert.equal(s.founderApprovals[0].approvalId, reopened.approval_id);
    assert.equal(cellsOf(ledgerRow(c1))[9], '待验收');
    assert.equal(cellsOf(ledgerRow(c1))[10], '通过（待结单）');
    assert.equal(sandboxPolicy.overrideOf(worker1.session), 'workspace-write');
    assert.equal(guards.map((fn) => fn({ agent: worker1, name: 'fs_write', arguments: {} })).find(Boolean), undefined);
    clean();
  });
  approvalHandler = async () => 'allowed-once';
  const replayCount = approvalRequests.length;
  await rejects(() => tool('corps_reopen').execute({ case_no: c1, stop_id: held.stop_id, approval_id: reopened.approval_id, approved_by_session: exec.agent.session.id, note: '重放旧批准' }, exec), /is already lifted/, 'GG-04：旧批准和旧回执重放被拒');
  check('GG-04：重放不会再次询问或写入回执', () => {
    assert.equal(approvalRequests.length, replayCount);
    assert.equal(readState().founderApprovals.length, 1);
  });
  interruptRefuses = false;
  const heldAgain = await tool('corps_stop').execute({ case_no: c1, reason: 'GG-08 停稳定正例复验' }, exec);
  check('GG-08：宿主中断后读回 inactive，写权限已收回才可确认停稳', () => {
    const action = readState().stops[heldAgain.stop_id].actions.find((a) => a.id === worker1.id);
    assert.equal(action.interrupt_accepted, true);
    assert.equal(action.write_revoked, true);
    assert.equal(action.observed_status, 'interrupted');
    assert.equal(action.inactive_confirmed, true);
    assert.equal(worker1.status, 'interrupted');
    assert.equal(sandboxPolicy.overrideOf(worker1.session), 'read-only');
    assert.match(guards.map((fn) => fn({ agent: worker1, name: 'fs_write', arguments: {} })).find(Boolean) || '', /GG-08:/);
    clean();
  });
  approvalHandler = async () => 'allowed-once';
  const reopenedAgain = await tool('corps_reopen').execute({ case_no: c1, stop_id: heldAgain.stop_id, note: 'GG-08 复验批准放行' }, exec);
  check('GG-08：停令解除后才恢复原执行模式并撤销对应的宿主 guard', () => {
    assert.equal(reopenedAgain.status, 'lifted');
    assert.equal(sandboxPolicy.overrideOf(worker1.session), 'workspace-write');
    assert.equal(guards.map((fn) => fn({ agent: worker1, name: 'fs_write', arguments: {} })).find(Boolean), undefined);
    clean();
  });

  const c2 = 'RQ-20261222-12-VIBESOUL';
  const d2 = path.join(tmpHome, 'org', 'deliverables', 'VIBESOUL', `${c2}-下游单`);
  await rejects(() => open(c2, 'VIBESOUL', d2, makePlan(d2, [c1]), [c1]), /上游单 .* 尚未验收完成/, '上游未验收不得开依赖单');

  // GG-13-PXF：先验证真实工具面、身份与四节点门禁；伪造评审参数或错岗均被拒。
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /GG-13-PXF:.*缺少.*PXF 通过证据/, '四个 PXF 节点没有真实通过证据时不得结单');
  await rejects(() => tool('corps_pxf_review').execute({
    case_no: c1, node: '成片', verdict: '通过', evidence: '冷启动冒充 DC-01-01', artifact: readState().cases[c1].products[0].path,
  }, exec), /GG-13-PXF:.*仅 dc-01-01/, 'DC-12 不得自写 PXF 证据');
  const pxfFiltered = [];
  plugin.apply({ ...ctx, tools: {
    register: (def) => pxfFiltered.push(def),
    guard: (fn) => { guards.push(fn); return () => {}; },
  } }, { onlyTools: ['corps_pxf_review'] });
  assert.deepEqual(pxfFiltered.map((d) => d.name), ['corps_pxf_review']);
  const pxfProduct = readState().cases[c1].products[0].path;
  for (const node of ['卖点表', '脚本', '低清校样', '成片']) {
    await tool('corps_pxf_review').execute({
      case_no: c1, node, verdict: '通过', evidence: `冒烟脱敏体验评审：${node}节点打动目标受众`, artifact: pxfProduct,
    }, pxfExec);
  }
  check('GG-13-PXF：四个节点均有真实 DC-01-01 会话、复核产物摘要的通过记录', () => {
    const s = readState().cases[c1];
    assert.equal(s.pxfReviews.length, 4);
    assert.deepEqual(s.pxfReviews.map((r) => r.node), ['卖点表', '脚本', '低清校样', '成片']);
    assert.ok(s.pxfReviews.every((r) => r.schema === 'corps-pxf-review/v1' && r.reviewer.preset === 'dc-01-01'
      && r.reviewer.sessionId === 'sess-smoke-pxf' && /^[0-9a-f]{64}$/.test(r.artifact.sha256) && r.evidence.startsWith('冒烟脱敏')));
  });
  // 没有创始人当前轮次/当前字节的宿主批准回执，PXF 齐全也不能结单。
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /GG-13:.*尚无.*创始人批准回执/, '仅 PXF 通过还不够，必须有当前产物摘要绑定的创始人批准');
  approvalHandler = async () => 'allowed-once';
  const deliveryApproval = await tool('corps_approve').execute({ case_no: c1, note: '冒烟：批准验收当前产物快照，仅用于本地结单测试' }, exec);
  assert.equal(deliveryApproval.status, 'approved');
  const deliveryApprovalAsk = approvalRequests.at(-1);
  assert.equal(deliveryApprovalAsk.toolName, 'corps_approve');
  assert.match(deliveryApprovalAsk.reason, new RegExp(readState().cases[c1].reviews.at(-1).id));
  // GG-13 负例：有一张“看起来正确”的回执还不够。过期、已消费、摘要变化、审批后改文件
  // 都必须拒绝；测试用已签名的 writeCorpsState 构造确定性的边界态，每轮后恢复原回执。
  const approvedStateBeforeNegative = readState();
  const badExpiry = readState();
  badExpiry.founderApprovals.at(-1).expiresAt = new Date(Date.now() - 1000).toISOString();
  await runtime.writeCorpsState(tmpHome, badExpiry);
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /GG-13:.*创始人批准回执/, 'GG-13：过期回执不得消费');
  assert.equal(readState().cases[c1].status, '待验收');
  await runtime.writeCorpsState(tmpHome, approvedStateBeforeNegative);
  const badConsumed = readState();
  badConsumed.founderApprovals.at(-1).consumedAt = new Date().toISOString();
  badConsumed.founderApprovals.at(-1).consumedBy = 'corps_deliver';
  await runtime.writeCorpsState(tmpHome, badConsumed);
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /GG-13:.*创始人批准回执/, 'GG-13：已消费回执不得重复消费');
  await runtime.writeCorpsState(tmpHome, approvedStateBeforeNegative);
  const badDigest = readState();
  badDigest.founderApprovals.at(-1).objectDigest = '0'.repeat(64);
  await runtime.writeCorpsState(tmpHome, badDigest);
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /GG-13:.*创始人批准回执/, 'GG-13：对象摘要变化后旧回执失效');
  await runtime.writeCorpsState(tmpHome, approvedStateBeforeNegative);
  const approvedProductPath = path.join(wt1, taskRel, ...path.relative(d1, readState().cases[c1].products[0].path).split(path.sep));
  const originalApprovedBytes = fs.readFileSync(approvedProductPath);
  fs.writeFileSync(approvedProductPath, Buffer.concat([originalApprovedBytes, Buffer.from('\n审批后篡改\n')]));
  await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec), /GG-13.*(?:创始人批准回执|PXF)/, 'GG-13：批准后改动产物字节导致对象摘要不匹配');
  fs.writeFileSync(approvedProductPath, originalApprovedBytes);
  await runtime.writeCorpsState(tmpHome, readState());
  // 绕过 corps_deliver 直接调工作树模块同样要按回执 + 当前字节复核，不能只信“有一张回执”。
  const directBad = readState();
  directBad.founderApprovals.at(-1).consumedAt = new Date().toISOString();
  await runtime.writeCorpsState(tmpHome, directBad);
  await rejects(() => worktree.integrateCaseWorktree(tmpHome, {
    caseNo: c1, deliverTo: d1, post: 'forge', authorization: { kind: 'dc-12', caseNo: c1, verdict: '通过', evidenceId: readState().cases[c1].reviews.at(-1).id },
  }), /no genuine host-issued founder delivery approval/, 'GG-13：直接合入入口也拒绝已消费回执');
  await runtime.writeCorpsState(tmpHome, approvedStateBeforeNegative);

  const smokeOneLiner = 'v3 治理冒烟成片已独立验收，可结单交付';
  const done = await tool('corps_deliver').execute({ case_no: c1, deliver_to: d1, one_liner: smokeOneLiner }, exec);
  check('按 DC-12 通过结论结单：合入任务目录、发布本地镜像、台账与 runtime 同源', () => {
    assert.equal(done.status, '已完成');
    assert.equal(done.integrated, true);
    assert.equal(done.worktree_cleaned, true);
    const row = cellsOf(ledgerRow(c1));
    assert.equal(row[9], '已完成');
    assert.equal(row[10], '通过');
    assert.ok(fs.existsSync(path.join(tmpHome, taskRel, '成片.md')));
    assert.equal(fs.existsSync(path.join(tmpHome, 'outside.txt')), false);
    assert.ok(fs.existsSync(path.join(tmpCloud, `${c1}-视频成片`, '成片.md')));
    assert.equal(done.one_liner, smokeOneLiner);
    assert.match(fs.readFileSync(path.join(tmpHome, taskRel, '交付卡.md'), 'utf8'), new RegExp(`^- 一句话：${smokeOneLiner}$`, 'm'));
    assert.match(fs.readFileSync(path.join(tmpCloud, `${c1}-视频成片`, '交付卡.md'), 'utf8'), new RegExp(`^- 一句话：${smokeOneLiner}$`, 'm'));
    assert.equal(done.overview, path.join(tmpCloud, '总览.md'));
    assert.equal(done.overview_error, undefined);
    assert.ok(fs.existsSync(path.join(tmpCloud, '总览.md')), '结单后应自动重建总览');
    assert.ok(fs.existsSync(path.join(tmpCloud, '交付归档.md')), '结单后应自动重建归档');
    assert.match(fs.readFileSync(path.join(tmpCloud, '总览.md'), 'utf8'), new RegExp(smokeOneLiner));
    assert.match(fs.readFileSync(path.join(tmpCloud, '交付归档.md'), 'utf8'), new RegExp(smokeOneLiner));
    const s = readState();
    assert.equal(s.cases[c1].status, '已完成');
    assert.equal(s.cases[c1].conclusion, '通过');
    assert.equal(s.cases[c1].reviews.length, 1);
    const product = s.cases[c1].products[0];
    assert.equal(product.exists, true);
    assert.equal(product.acceptanceStatus, `通过（${s.cases[c1].reviews[0].id}）`);
    assert.equal(product.sha256, require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(tmpHome, taskRel, '成片.md'))).digest('hex'));
    assert.equal(fs.existsSync(wt1), false);
    clean();
  });
  check('C9：本地放行证据入登记（评审编号、证据、目标与审计同源）', () => {
    const s = readState();
    const releases = s.cases[c1].releases;
    assert.equal(releases.length, 1);
    const release = releases[0];
    assert.equal(release.channel, 'local-mirror');
    assert.equal(release.target, path.join(tmpCloud, `${c1}-视频成片`));
    assert.equal(release.acceptance.evidenceKind, 'dc-12');
    assert.equal(release.acceptance.evidenceId, s.cases[c1].reviews[0].id);
    assert.equal(release.acceptance.evidence, 'REV 临时验收检查单');
    assert.equal(done.release_id, release.id);
    assert.equal(done.release_evidence_id, s.cases[c1].reviews[0].id);
    const audit = fs.readFileSync(path.join(tmpHome, '.git', 'corps', 'audit.jsonl'), 'utf8')
      .trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.ok(audit.some((event) => event.event === 'release-recorded'
      && event.releaseId === release.id && event.acceptance.evidenceId === release.acceptance.evidenceId));
    assert.equal(gate.CLOUD_UPLOAD_POLICY.decision, 'D7');
    assert.equal(gate.CLOUD_UPLOAD_POLICY.allowed, false);
  });
  const doneAgain = await tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec);
  check('重复结单不重复发放发布登记，产物状态保持真实', () => {
    const s = readState();
    assert.equal(doneAgain.status, '已完成');
    assert.equal(doneAgain.one_liner, smokeOneLiner);
    assert.equal(doneAgain.overview_error, undefined);
    assert.match(fs.readFileSync(path.join(tmpHome, taskRel, '交付卡.md'), 'utf8'), new RegExp(`^- 一句话：${smokeOneLiner}$`, 'm'));
    assert.equal(s.cases[c1].releases.length, 1);
    assert.equal(doneAgain.release_id, s.cases[c1].releases[0].id);
    assert.equal(s.cases[c1].products[0].exists, true);
    assert.match(s.cases[c1].products[0].sha256, /^[0-9a-f]{64}$/);
    clean();
  });
  {
    const stateFile = path.join(tmpHome, '.git', 'corps', 'state.json');
    const goodStateText = fs.readFileSync(stateFile, 'utf8');
    const laterFail = JSON.parse(goodStateText);
    laterFail.cases[c1].reviews.push({ id: 'REV-later-fail', reviewer: 'dc-12', result: '不通过', evidence: '复审发现新问题', at: '2026-12-22T23:59:00.000Z' });
    laterFail.cases[c1].status = '待验收';
    laterFail.cases[c1].conclusion = '不通过：复审发现新问题';
    await runtime.writeCorpsState(tmpHome, laterFail);
    await rejects(() => publisher.publishDeliverable({
      caseNo: c1, deliverTo: d1, allowedRoot: deliverablesRoot, root: tmpCloud,
    }), /acceptance gate: refusing release/, 'C9：早期有通过但最后一条是不通过，直接发布仍被拒');
    fs.writeFileSync(stateFile, goodStateText, 'utf8');
  }
  const neverAccepted = 'RQ-20261222-98-VIBESOUL';
  await rejects(() => cloud.prepareCloudSync({ caseNo: neverAccepted }), /acceptance gate: refusing release/, 'C9：云端 prepare 先验验收，未验收单不得生成计划');
  await rejects(() => cloud.confirmCloudSync({ caseNo: neverAccepted, operationRef: 'OP-never', planHash: 'H-never' }), /acceptance gate: refusing release/, 'C9：云端 confirm 先验验收，不能只凭计划编号执行');
  await rejects(() => cloud.confirmCloudSync({ operationRef: 'OP-never', planHash: 'H-never' }), /case_no/, 'C9：云端 confirm 必须重申 case_no');
  await rejects(() => tool('corps_cloud_sync').execute({ action: 'prepare', case_no: c1 }, exec), /D7/, 'D7：已完成单的 prepare 仍被拒，不启动 cm-cloud');
  await rejects(() => tool('corps_cloud_sync').execute({ action: 'confirm', case_no: c1, operation_ref: 'OP-D7', plan_hash: 'H-D7' }, exec), /D7/, 'D7：已完成单的 confirm 仍被拒，不启动 cm-cloud');
  await rejects(() => cloud.confirmCloudSync({ caseNo: c1, operationRef: 'OP-D7', planHash: 'H-D7' }), /D7/, 'D7：云端函数层同样硬拒 confirm');

  const o2 = await open(c2, 'VIBESOUL', d2, makePlan(d2, [c1]), [c1]);
  check('上游已有 DC-12 通过并合入后可开依赖单', () => {
    assert.equal(o2.case_no, c2);
    const row = cellsOf(ledgerRow(c2));
    assert.equal(row[9], '进行中');
    assert.equal(row[10], '待验收');
    clean();
  });
  {
    const stateFile5 = path.join(tmpHome, '.git', 'corps', 'state.json');
    const snap = fs.readFileSync(stateFile5, 'utf8');
    const cleared = JSON.parse(snap);
    cleared.cases[c2].dependencies = [];
    await runtime.writeCorpsState(tmpHome, cleared);
    await rejects(() => tool('corps_hire').execute({ post: 'dc-05', title: '清空依赖绕过', order: '不应派', case_no: c2, deliver_to: d2 }, exec), /GG-05|dependencies 与已登记计划不一致/, 'GG-05：清空 dependencies 后派工必须被拒');
    fs.writeFileSync(stateFile5, snap, 'utf8');
    const noMerge = JSON.parse(snap);
    noMerge.cases[c1].mergeCommit = '';
    await runtime.writeCorpsState(tmpHome, noMerge);
    await rejects(() => tool('corps_hire').execute({ post: 'dc-05', title: '无合入证据', order: '不应派', case_no: c2, deliver_to: d2 }, exec), /尚未验收完成并合入 main/, 'GG-05：上游无真实 main 合入证据必须被拒');
    fs.writeFileSync(stateFile5, snap, 'utf8');
  }
  {
    const originalGet = ctx.get;
    const before = started.length;
    ctx.get = (name) => name === 'sandboxPolicy' ? undefined : originalGet(name);
    await rejects(() => tool('corps_hire').execute({ post: 'dc-05', title: '无沙箱策略绕过', order: '不应派', case_no: c2, deliver_to: d2 }, exec), /GG-03: sandboxPolicy 不可用/, 'GG-03：sandboxPolicy 缺失时派工必须被拒');
    assert.equal(started.length, before);
    ctx.get = originalGet;
  }
  await rejects(() => tool('corps_review').execute({ case_no: c2, reviewer: 'dc-12', result: '通过', evidence: '未预检想直接验收' }, exec), /must be 待验收|current status 进行中/, '未经齐预检不得直接写验收结论');
  await tool('corps_check').execute({ case_no: c2, result: '齐', evidence: 'GG-09：返工前 v1 预检齐' }, exec);
  const firstReview = await tool('corps_review').execute({ case_no: c2, reviewer: 'dc-12', result: '不通过', evidence: 'GG-09：v1 返工检查发现缺陷' }, exec);
  check('GG-09：首轮不通过退回进行中并保留结论', () => {
    const s = readState();
    assert.equal(s.cases[c2].status, '进行中');
    assert.equal(s.cases[c2].reviews.length, 1);
    assert.equal(s.cases[c2].reviews[0].result, '不通过');
  });
  await rejects(() => tool('corps_review').execute({ case_no: c2, reviewer: 'dc-12', result: '通过', evidence: 'GG-09：没有返工就不能用旧周期翻案' }, exec), /must be 待验收|current status 进行中/, 'GG-09：不通过后未新预检不得直接改为通过');
  const recheck = await tool('corps_check').execute({ case_no: c2, result: '齐', evidence: 'GG-09：返工后 v2 新版本与新证据预检齐' }, exec);
  check('GG-09：返工后的新齐检查绑定旧结论并进入下一轮', () => {
    const s = readState();
    assert.equal(s.cases[c2].checks.at(-1).id, recheck.check_id);
    assert.equal(s.cases[c2].checks.at(-1).after_review_id, firstReview.review_id);
    assert.equal(s.cases[c2].checks.at(-1).round, 2);
  });
  const secondReview = await tool('corps_review').execute({ case_no: c2, reviewer: 'dc-12', result: '通过', evidence: 'GG-09：返工后 v2 独立复验通过' }, exec);
  check('GG-09：新证据重验收成功，旧不通过结论仍保留且可追溯', () => {
    const s = readState();
    assert.equal(secondReview.status, '待验收');
    assert.equal(s.cases[c2].reviews.length, 2);
    assert.equal(s.cases[c2].reviews[0].result, '不通过');
    assert.equal(s.cases[c2].reviews[1].result, '通过');
    assert.equal(s.cases[c2].reviews[1].previous_review_id, firstReview.review_id);
    assert.equal(s.cases[c2].reviews[1].check_id, recheck.check_id);
    assert.equal(s.cases[c2].reviews[1].round, 2);
  });
  {
    const stateFile = path.join(tmpHome, '.git', 'corps', 'state.json');
    const sealedBefore = fs.readFileSync(stateFile, 'utf8');
    const forgedReview = JSON.parse(sealedBefore);
    forgedReview.cases[c1].reviews.at(-1).result = '不通过';
    forgedReview.cases[c1].conclusion = '不通过：手改文件';
    fs.writeFileSync(stateFile, JSON.stringify(forgedReview), 'utf8');
    await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec),
      /state integrity verification failed; refusing hand-edited state/,
      'GG-02：直接手改 state.json 的 reviews 后被 HMAC 验签发现并拒绝');
    fs.writeFileSync(stateFile, sealedBefore, 'utf8');
    const forgedApproval = JSON.parse(sealedBefore);
    forgedApproval.cases[c1].approvals.push({ id: 'APR-forged', reviewer: '创始人', result: '通过', evidence: '手写批准' });
    fs.writeFileSync(stateFile, JSON.stringify(forgedApproval), 'utf8');
    await rejects(() => tool('corps_deliver').execute({ case_no: c1, deliver_to: d1 }, exec),
      /state integrity verification failed; refusing hand-edited state/,
      'GG-02：直接手改 state.json 的 approvals 后被 HMAC 验签发现并拒绝');
    fs.writeFileSync(stateFile, sealedBefore, 'utf8');
    check('GG-02：撤掉伪造后原签名状态仍可验签，结论未被改动', () => {
      const s = readState();
      assert.equal(s.cases[c1].reviews.length, 1);
      assert.equal(s.cases[c1].reviews[0].result, '通过');
      assert.equal(s.cases[c1].approvals.length, 0);
    });
  }

  // ------------------------------------------------ GG-06：知识校验器接入唯一写入口
  const knowledgeEntry = {
    id: 'GG06-METHOD-001', title: 'GG-06 入库冒烟方法', zone: '经验', scope: '军团制度',
    statement: '知识条目必须先经校验器，再经唯一写入口落盘；不得用手写文件绕过。',
    evidence: ['notes.txt'], verification: '已核实', updatedAt: '2026-12-23',
    review: { layer: '方法层', proposer: 'DC-05 冒烟', reviewer: 'DC-01', status: 'DC-01审核通过', reviewedAt: '2026-12-23' },
  };
  const knowledgeDir = path.join(tmpHome, 'org', 'knowledge', '知识库', '经验');
  const knowledgeFile = path.join(knowledgeDir, 'GG06-METHOD-001.json');
  const knowledgeReceipt = await tool('corps_knowledge_ingest').execute(
    { entry_json: JSON.stringify(knowledgeEntry) }, nonDc12Exec,
  );
  const knowledgeAudit = await runtime.readAuditTail(tmpHome, 100);
  check('GG-06：正常路径经现有校验器后不可覆盖写入，并留 signed-state 回执与审计', () => {
    assert.equal(knowledgeReceipt.ok, true);
    assert.equal(knowledgeReceipt.path, 'org/knowledge/知识库/经验/GG06-METHOD-001.json');
    assert.ok(fs.existsSync(knowledgeFile));
    const content = fs.readFileSync(knowledgeFile, 'utf8');
    assert.equal(knowledgeReceipt.sha256, require('node:crypto').createHash('sha256').update(content, 'utf8').digest('hex'));
    const state = readState();
    assert.equal(state.knowledge.entries[knowledgeEntry.id].sha256, knowledgeReceipt.sha256);
    assert.deepEqual(state.knowledge.entries[knowledgeEntry.id].evidence, ['notes.txt']);
    assert.equal(state.knowledge.entries[knowledgeEntry.id].reviewer, 'DC-01');
    assert.ok(knowledgeAudit.some((event) => event.event === 'knowledge-ingested'
      && event.id === knowledgeEntry.id && event.sha256 === knowledgeReceipt.sha256));
  });

  await rejects(() => tool('corps_knowledge_ingest').execute(
    { entry_json: JSON.stringify({ ...knowledgeEntry, statement: '试图覆盖旧审核' }) }, nonDc12Exec,
  ), /已存在，拒绝覆盖/, 'GG-06：同 id 改写正文试图覆盖已入库条目，被拒绝且旧文件不变');
  const untouched = JSON.parse(fs.readFileSync(knowledgeFile, 'utf8'));
  check('GG-06：覆盖失败后旧条目的正文与摘要未被改写', () => {
    assert.equal(untouched.statement, knowledgeEntry.statement);
    assert.equal(readState().knowledge.entries[knowledgeEntry.id].sha256, knowledgeReceipt.sha256);
  });

  await rejects(async () => {
    const message = guards[0]({
      agent: nonDc12Exec.agent, name: 'write',
      arguments: { path: path.join('org', 'knowledge', '知识库', '经验', 'GG06-BYPASS.json'), content: '{}' },
    });
    if (message) throw new Error(message);
  }, /GG-06: 知识库条目的唯一写入口是 corps_knowledge_ingest/, 'GG-06：绕过校验器直接 write 到知识库，被宿主 guard 拦住');
  await rejects(async () => {
    const message = guards[0]({
      agent: nonDc12Exec.agent, name: 'pwsh',
      arguments: { command: `Set-Content -LiteralPath '${path.join(tmpHome, 'org', 'knowledge', '知识库', '经验', 'GG06-SHELL.json')}' -Value '{}'` },
    });
    if (message) throw new Error(message);
  }, /GG-06: 知识库条目的唯一写入口是 corps_knowledge_ingest/, 'GG-06：绕过工具用 shell 直接写知识库，被宿主 guard 拦住');
  check('GG-06：只读工具读取知识库路径不被误拦', () => {
    assert.equal(guards[0]({ agent: nonDc12Exec.agent, name: 'read', arguments: { path: knowledgeFile } }), undefined);
    assert.equal(fs.existsSync(path.join(knowledgeDir, 'GG06-BYPASS.json')), false);
    assert.equal(fs.existsSync(path.join(knowledgeDir, 'GG06-SHELL.json')), false);
  });

  const forgedKnowledge = {
    ...knowledgeEntry, id: 'GG06-FORGED-001',
    review: { ...knowledgeEntry.review, reviewer: 'ai-steward', status: '管家已通过' },
  };
  await rejects(() => tool('corps_knowledge_ingest').execute(
    { entry_json: JSON.stringify(forgedKnowledge) }, nonDc12Exec,
  ), /review\.reviewer 必须是 DC-01/, 'GG-06：伪造 DC-01 审核人走入库入口，被现有校验器拒绝');
  check('GG-06：校验失败的条目没有落盘，也没有 signed-state 回执', () => {
    assert.equal(fs.existsSync(path.join(knowledgeDir, 'GG06-FORGED-001.json')), false);
    assert.equal(readState().knowledge.entries['GG06-FORGED-001'], undefined);
  });

  fs.unlinkSync(knowledgeFile);
  await rejects(() => tool('corps_knowledge_ingest').execute(
    { entry_json: JSON.stringify(knowledgeEntry) }, nonDc12Exec,
  ), /已有入库回执，拒绝重放或覆盖/, 'GG-06：手动删文件后重放旧 id，signed-state 回执仍拒绝重建');
  check('GG-06：删文件绕过未恢复条目，历史回执仍保留', () => {
    assert.equal(fs.existsSync(knowledgeFile), false);
    assert.equal(readState().knowledge.entries[knowledgeEntry.id].sha256, knowledgeReceipt.sha256);
  });

  // -------------------------------------- GG-12：交付物巡检接交付闸
  {
    const c12 = 'RQ-20261222-14-VIBESOUL';
    const d12 = path.join(tmpHome, 'org', 'deliverables', 'VIBESOUL', `${c12}-巡检拦截`);
    const rel12 = path.join('org', 'deliverables', 'VIBESOUL', `${c12}-巡检拦截`);
    const plan12 = JSON.parse(makePlan(d12));
    plan12.products[0].sha256 = '0'.repeat(64);
    // 回归：用仓库根相对写法登记产物，开单时必须归一为本单文件，不能把任务目录拼两次。
    plan12.products[0].path = path.relative(tmpHome, path.join(d12, '成片.md')).replace(/\\/g, '/');
    assert.match(plan12.products[0].path, /^org\/deliverables\/VIBESOUL\//);
    await open(c12, 'VIBESOUL', d12, JSON.stringify(plan12));
    check('GG-12-D1：产物清单的仓库相对路径归一为本单绝对路径，不重复拼接', () => {
      const parsed = readState().cases[c12];
      assert.equal(parsed.products[0].path, path.join(d12, '成片.md'));
      assert.equal(parsed.plan.products[0].path, path.join(d12, '成片.md'));
    });
    await tool('corps_hire').execute({ post: 'dc-05', title: '巡检拦截负例', order: '写 成片.md', case_no: c12, deliver_to: d12 }, exec);
    const wt12 = path.join(tmpHome, '.worktrees', c12);
    const task12 = path.join(wt12, rel12);
    const file12 = path.join(task12, '成片.md');
    fs.mkdirSync(task12, { recursive: true });
    await tool('corps_check').execute({ case_no: c12, result: '齐', evidence: 'GG-12 负例：预检齐' }, exec);
    await tool('corps_review').execute({ case_no: c12, reviewer: 'dc-12', result: '通过', evidence: 'GG-12 负例：结论已落，但交付物仍需实测' }, exec);
    const headBeforeBadDelivery = git('rev-parse', 'HEAD');
    const deliver12 = () => tool('corps_deliver').execute({ case_no: c12, deliver_to: d12 }, exec);
    const goodText = [
      '# GG-12 合法交付', '',
      '自证清单',
      '- 已核事实与数据：正文与登记一致；证据：成片.md 第 3 段',
      '- 已核受众与禁区：仅用于本单验收；证据：成片.md 第 4 段',
      '- 已核格式与交付：文件与产物清单一致；证据：成片.md 第 5 段', '',
      '正文。', '',
    ].join('\n');

    await rejects(deliver12, /GG-12: products\[0\].*实物不存在/, 'GG-12：清单登记了实物但文件缺失，结单被拒');
    fs.writeFileSync(file12, '# GG-12 绕过\n\n只有正文，尚未提供所需材料。\n', 'utf8');
    await rejects(deliver12, /GG-12: products\[0\].*机械巡检不通过.*缺「自证清单」/, 'GG-12：缺自证清单的文本交付被拒');
    fs.writeFileSync(file12, `${goodText}\n本条含禁用词：赋能\n`, 'utf8');
    await rejects(deliver12, /GG-12: products\[0\].*机械巡检不通过.*禁用词：赋能/, 'GG-12：正文含禁用词的文本交付被拒');
    fs.writeFileSync(file12, goodText, 'utf8');
    await rejects(deliver12, /GG-12: products\[0\].*SHA-256 与产物清单不符/, 'GG-12：实际文件与登记哈希不符，结单被拒');
    // Use unlinkSync for this single-file removal. On this Windows/Node
    // runtime rmSync returned while the old file name was still present,
    // making the immediate same-named mkdir below fail with EEXIST.
    fs.unlinkSync(file12);
    assert.equal(fs.existsSync(file12), false, 'GG-12 fixture: file must be gone before same-named mkdir');
    fs.mkdirSync(file12);
    await rejects(deliver12, /GG-12: products\[0\].*不是普通文件/, 'GG-12：用同名目录冒充产物，结单被拒');
    check('GG-12：四次实际绕过均未合入、未发布、未改状态，工作树保留待补正', () => {
      const s = readState();
      assert.equal(s.cases[c12].status, '待验收');
      assert.equal(s.cases[c12].reviews.at(-1).result, '通过');
      assert.equal(s.cases[c12].products[0].exists, false);
      assert.equal(s.cases[c12].products[0].sha256, '0'.repeat(64));
      assert.equal(git('rev-parse', 'HEAD'), headBeforeBadDelivery);
      assert.equal(fs.existsSync(d12), false);
      assert.equal(fs.existsSync(task12), true);
      assert.equal(fs.existsSync(path.join(task12, '交付卡.md')), false);
      assert.equal(fs.existsSync(wt12), true);
      clean();
    });
    const failedState = readState().cases[c12];
    const oldReviewId = failedState.reviews.at(-1).id;
    const failedCheckId = failedState.checks.at(-1).id;
    check('GG-12-D1：机械巡检失败已落账为证据，DC-12 原结论不被篡改', () => {
      assert.equal(failedState.deliveryFailures.length, 5);
      assert.ok(failedState.deliveryFailures.every((f) => f.id.startsWith('GGF-') && f.reviewId === oldReviewId && f.checkId === failedCheckId && f.message.startsWith('GG-12:') && f.at));
      assert.equal(failedState.status, '待验收');
      assert.equal(failedState.reviews.at(-1).result, '通过');
      assert.equal(failedState.conclusion, '通过（待结单）');
    });
    await rejects(() => tool('corps_check').execute({ case_no: c12, result: '齐', evidence: 'GG-12-D1：不得覆盖通过结论直接放行' }, exec), /cannot overwrite/, 'GG-12-D1：有未结的巡检失败时，管家不能直接记齐放行');
    check('GG-12-D1：错误记齐被拒后仍是原状态、原结论、原失败记录', () => {
      const c = readState().cases[c12];
      assert.equal(c.status, '待验收');
      assert.equal(c.checks.length, 1);
      assert.equal(c.reviews.length, 1);
      assert.equal(c.deliveryFailures.length, 5);
    });
    const reworkCheck = await tool('corps_check').execute({ case_no: c12, result: '不齐', evidence: 'GG-12 机械巡检四次不过：缺自证清单与禁用词', note: '退回原主责补齐自证三行并去掉禁用词；保留机械巡检，不得绕过' }, exec);
    check('GG-12-D1：仅凭未结失败允许记不齐，原单退回卡住由主责返工', () => {
      const c = readState().cases[c12];
      assert.equal(reworkCheck.status, '卡住');
      assert.equal(c.status, '卡住');
      assert.equal(c.checks.length, 2);
      assert.equal(c.checks.at(-1).result, '不齐');
      assert.equal(c.checks.at(-1).round, c.reviews.at(-1).round + 1);
      assert.equal(c.checks.at(-1).after_review_id, oldReviewId);
      assert.equal(c.reviews.at(-1).id, oldReviewId);
      assert.equal(c.reviews.at(-1).result, '通过');
      assert.match(ledgerRow(c12), /卡住/);
    });
    await tool('corps_hire').execute({ post: 'dc-05', title: 'GG-12-D1 返工补正', order: '补自证清单三行证据，替换禁用词后原目录重交', case_no: c12, deliver_to: d12 }, exec);
    assert.equal(fs.statSync(file12).isDirectory(), true, 'GG-12-D1 fixture: 同名目录负例仍在');
    fs.rmdirSync(file12);
    fs.writeFileSync(file12, goodText, 'utf8');
    const fixedCheck = await tool('corps_check').execute({ case_no: c12, result: '齐', evidence: 'GG-12-D1：原主责已补自证三行并去除禁用词，请重新独立复核' }, exec);
    check('GG-12-D1：主责返工后管家可记新齐，进入新一轮待验收', () => {
      const c = readState().cases[c12];
      assert.equal(fixedCheck.status, '待验收');
      assert.equal(c.status, '待验收');
      assert.equal(c.checks.at(-1).result, '齐');
      assert.equal(c.checks.at(-1).after_review_id, oldReviewId);
      assert.equal(c.reviews.at(-1).id, oldReviewId);
    });
    await tool('corps_hire').execute({ post: 'dc-12', title: 'GG-12-D1 返工后独立复核', order: '只读复核返工快照，重新给出通过或不通过；仍须遵守机械巡检', case_no: c12, deliver_to: d12 }, exec);
    await tool('corps_review').execute({ case_no: c12, reviewer: 'dc-12', result: '通过', evidence: 'GG-12-D1：仅复核返工后的文本；哈希负例保留为结单闸测试夹具' }, exec);
    check('GG-12-D1：新齐后 DC-12 可独立复验，保留旧结论并生成新结论', () => {
      const c = readState().cases[c12];
      assert.equal(c.status, '待验收');
      assert.equal(c.reviews.length, 2);
      assert.notEqual(c.reviews.at(-1).id, oldReviewId);
      assert.equal(c.reviews.at(-1).result, '通过');
      assert.equal(c.conclusion, '通过（待结单）');
      assert.equal(c.reviews.some((r) => r.id === oldReviewId && r.result === '通过'), true);
      assert.equal(c.deliveryFailures.length, 5);
    });
  }

  await rejects(() => open('RQ-20261222-13-VIBESOUL', 'VIBESOUL', path.join(tmpHome, 'org', 'deliverables', 'OTHER', 'wrong-brand'), makePlan(d2), []), /交付目录必须是/, '错误品牌路径不得开单');

  console.log(fail === 0 ? `\n✓ 治理 v3 冒烟通过（${negatives} 个负例实际被拦住）` : `\n✗ ${fail} 项失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
