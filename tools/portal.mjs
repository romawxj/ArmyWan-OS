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

async function isArmyWanPortal(url) {
  try {
    const response = await fetch(new URL('api/state', url), { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return false;
    const data = await response.json();
    return data?.ok === true && data?.state?.schema === 'armywan.portal-state.v1';
  } catch {
    return false;
  }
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
    '边界：只监听本机；可查看本机 DSH profile 与实际工具目录，并在确认后保存模型路由、MCP、Skill/插件引用或写入本机凭据库（旧 YAML 自动备份）。不会登录、发布或迁移。',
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
    const visibleHost = values.host.includes(':') ? `[${values.host}]` : values.host;
    const existingUrl = `http://${visibleHost}:${port}/`;
    if (await isArmyWanPortal(existingUrl)) {
      const shouldOpen = !values['no-open'] && process.env.ARMYWAN_PORTAL_NO_OPEN !== '1';
      process.stdout.write(`ArmyWan 本地控制台已经在运行：${existingUrl}\n无需重复启动；${shouldOpen ? '已为你打开现有控制台。' : '请直接在浏览器打开上面的地址。'}\n`);
      if (shouldOpen) openBrowser(existingUrl);
    } else {
      process.stderr.write(`端口 ${port} 已被其他程序占用。请关闭占用它的程序，或换端口启动：npm.cmd start -- --port 4319\n（cmd 或其他 shell 可用 npm start -- --port 4319）\n`);
      process.exitCode = 1;
    }
  } else if (error?.message === 'PORTAL_LOOPBACK_ONLY') {
    process.stderr.write('为保护本地配置，控制台只允许绑定 127.0.0.1、localhost 或 ::1。\n');
    process.exitCode = 1;
  } else {
    process.stderr.write(`控制台启动失败：${error?.message ?? error}\n`);
    process.exitCode = 1;
  }
}
