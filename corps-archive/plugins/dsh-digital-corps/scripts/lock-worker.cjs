/** 写锁冒烟的子进程：拿到跨进程锁后留下 marker，并持锁一小段时间。 */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

(async () => {
  const runtime = await import(pathToFileURL(path.resolve(__dirname, '..', 'runtime.js')).href);
  const [home, marker] = process.argv.slice(2);
  await runtime.withCorpsLock(home, 'smoke-hold', async () => {
    fs.writeFileSync(marker, 'held', 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 1200));
  });
})().catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
