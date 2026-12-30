/**
 * 跨进程写锁冒烟：另一个 Node 进程持锁时本进程必须等待并超时，不写任何东西；
 * 持锁进程退出后可取得锁；两个并发写法串行；过期心跳的锁可回收。
 *
 *   node corps/plugin/scripts/runtime-smoke.cjs
 */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-lock-smoke-'));
const marker = path.join(tmpHome, 'worker-is-holding-lock');
let fail = 0;
const check = (name, fn) => {
  try { fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};

async function waitForFile(file, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!fs.existsSync(file)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${file}`);
    await sleep(20);
  }
}

(async () => {
  const runtime = await import(pathToFileURL(path.resolve(__dirname, '..', 'runtime.js')).href);

  const child = spawn(process.execPath, [path.join(__dirname, 'lock-worker.cjs'), tmpHome, marker], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const childExit = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  await waitForFile(marker, 10000);

  let timedOut = false;
  let ran = false;
  try {
    await runtime.withCorpsLock(tmpHome, 'smoke-waiter', async () => { ran = true; }, { timeoutMs: 250 });
  } catch (error) {
    timedOut = /timed out .*waiting for write lock/.test(error.message);
  }
  check('另一进程持锁时等待超时，锁内任务没有执行', () => {
    assert.equal(timedOut, true);
    assert.equal(ran, false);
  });

  const code = await childExit;
  check('持锁子进程正常结束', () => assert.equal(code, 0, stderr));
  let after = false;
  await runtime.withCorpsLock(tmpHome, 'smoke-after', async () => { after = true; }, { timeoutMs: 3000 });
  check('子进程释放后下一笔可以取得锁', () => assert.equal(after, true));

  const order = [];
  const runner = (name) => runtime.withCorpsLock(tmpHome, `smoke-${name}`, async () => {
    order.push(`${name}-start`);
    await sleep(120);
    order.push(`${name}-end`);
  }, { timeoutMs: 5000 });
  await Promise.all([runner('A'), runner('B')]);
  check('同一进程并发申请也串行，不会交叉执行', () => {
    assert.deepEqual(order.map((item) => item.split('-')[1]), ['start', 'end', 'start', 'end']);
    assert.equal(order[0].split('-')[0], order[1].split('-')[0]);
    assert.equal(order[2].split('-')[0], order[3].split('-')[0]);
    assert.notEqual(order[0], order[2]);
  });

  const lockDir = path.join(tmpHome, '.corps-runtime', 'locks', 'write.lock');
  fs.mkdirSync(lockDir, { recursive: true });
  fs.writeFileSync(path.join(lockDir, 'owner.json'), JSON.stringify({
    pid: process.pid,
    hostname: os.hostname(),
    token: 'crashed-holder',
    operation: 'smoke-crashed',
    createdAt: Date.now() - 10000,
    heartbeatAt: Date.now() - 10000,
  }), 'utf8');
  let recovered = false;
  await runtime.withCorpsLock(tmpHome, 'smoke-recover', async () => { recovered = true; }, { timeoutMs: 3000, staleMs: 1000 });
  check('心跳过期的遗留锁可以回收，锁内任务正常执行', () => assert.equal(recovered, true));

  console.log(fail === 0 ? '\n✓ 写锁冒烟通过' : `\n✗ ${fail} 项失败`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
