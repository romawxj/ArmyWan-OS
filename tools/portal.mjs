#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { startPortal } from '../apps/portal/index.mjs';
import { REPO_ROOT } from '../apps/portal/state.mjs';

function openBrowser(url) {
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `start "" "${url}"`], {
        detached: true, stdio: 'ignore', windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {});
    child.unref();
  } catch { /* the URL is always printed; opening the browser is a convenience */ }
}

let values;
try {
  ({ values } = parseArgs({
    options: {
      port: { type: 'string', default: '4318' },
      host: { type: 'string', default: '127.0.0.1' },
      'no-open': { type: 'boolean', default: false },
      'no-runtime-detect': { type: 'boolean', default: false },
      'no-git-detect': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }));
} catch (error) {
  process.stderr.write(`${error.message}\n用法：node tools/portal.mjs [--port 4318] [--no-open]\n`);
  process.exit(1);
}

if (values.help) {
  process.stdout.write([
    'ArmyWan 本地控制台',
    '用法：npm start 或 node tools/portal.mjs',
    '  --port <端口>    默认 4318；只绑定本机 loopback',
    '  --no-open        不自动打开浏览器',
    '  --no-runtime-detect / --no-git-detect  离线或测试环境跳过外部探测',
    '',
  ].join('\n'));
  process.exit(0);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  process.stderr.write('端口必须是 0–65535 的整数。\n');
  process.exit(1);
}

try {
  const portal = await startPortal({
    root: REPO_ROOT,
    host: values.host,
    port,
    detectRuntime: !values['no-runtime-detect'],
    detectGit: !values['no-git-detect'],
  });
  process.stdout.write([
    'ArmyWan 本地控制台已启动',
    `打开：${portal.url}`,
    `仓库：${portal.root}`,
    '边界：只监听本机；配置写回仅限沟通偏好与 Worker 池并发/超时；不会登录、发布、迁移或读取凭据。',
    '按 Ctrl+C 停止。',
    '',
  ].join('\n'));
  const shouldOpen = !values['no-open'] && process.env.ARMYWAN_PORTAL_NO_OPEN !== '1';
  if (shouldOpen) openBrowser(portal.url);

  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    await portal.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (error) {
  if (error?.code === 'EADDRINUSE') {
    process.stderr.write(`端口 ${port} 已被占用。请关闭占用它的程序，或运行：npm start -- --port 4319\n`);
  } else if (error?.message === 'PORTAL_LOOPBACK_ONLY') {
    process.stderr.write('为保护本地配置，控制台只允许绑定 127.0.0.1、localhost 或 ::1。\n');
  } else {
    process.stderr.write(`控制台启动失败：${error?.message ?? error}\n`);
  }
  process.exitCode = 1;
}
