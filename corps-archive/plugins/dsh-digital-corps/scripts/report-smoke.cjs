/**
 * 静态交付报告冒烟：Markdown 渲染、原文保留、内嵌转义、目录顺序与 CLI 重建。
 *
 *   node corps/plugin/scripts/report-smoke.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

let fail = 0;
const check = (name, fn) => {
  try { fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};
const checkAsync = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};

(async () => {
  const report = await import(pathToFileURL(path.resolve(__dirname, '..', 'report.js')).href);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-report-smoke-'));
  const root = path.join(tmp, '任务 甲');
  fs.mkdirSync(path.join(root, 'DC-01'), { recursive: true });
  fs.mkdirSync(path.join(root, '.hidden'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });

  const card = '# 交付卡\n\n- 结论：行\n- 有一行<br>换行\n\n<script>alert("x")</script>\n\n[坏链接](javascript:alert(1))\n\n![图](javascript:alert(2))\n';
  const one = '# 甲文档\n\n## 小节\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[乙](DC-01/乙.md)\n';
  const two = '# 乙文档\n\n```\nconst a = 1 < 2\n```\n';
  fs.writeFileSync(path.join(root, '交付卡.md'), card);
  fs.writeFileSync(path.join(root, 'DC-01', '乙.md'), two);
  fs.writeFileSync(path.join(root, 'DC-01', '甲.md'), one);
  fs.writeFileSync(path.join(root, 'DC-01', '图.png'), Buffer.from([1, 2, 3, 4]));
  fs.writeFileSync(path.join(root, 'DC-01', '表.xlsx'), Buffer.from([5, 6]));
  fs.writeFileSync(path.join(root, '.hidden', '秘密.md'), '# 不应出现\n');
  fs.writeFileSync(path.join(root, 'node_modules', '依赖.md'), '# 也不应出现\n');
  fs.writeFileSync(path.join(root, 'report.html'), '旧报告');
  const before = fs.readFileSync(path.join(root, 'DC-01', '甲.md'), 'utf8');

  const source = await report.collectReportSource(root);
  const first = await report.renderReport({
    rootDir: root,
    title: '甲 <img src=x onerror=alert(1)>',
    subtitle: '副标题 & 说明',
  });
  const html = fs.readFileSync(first.file, 'utf8');
  const dataStart = html.indexOf('<script id="report-data" type="application/json">');
  const dataEnd = html.indexOf('</script>', dataStart);
  const data = JSON.parse(html.slice(dataStart + '<script id="report-data" type="application/json">'.length, dataEnd));

  check('读取文档、附件并跳过隐藏目录/旧报告', () => {
    assert.equal(first.documents.length, 3);
    assert.deepEqual(first.documents.map(doc => doc.path), ['交付卡.md', 'DC-01/甲.md', 'DC-01/乙.md']);
    assert.equal(first.attachments.length, 2);
    assert.ok(first.attachments.every(item => /\.(png|xlsx)$/.test(item.path)));
    assert.ok(first.attachments.every(item => item.size && item.bytes > 0));
  });
  check('首标题做文档名，原 H1 不重复显示', () => {
    assert.equal(first.documents[0].title, '交付卡');
    assert.equal(first.documents[1].title, '甲文档');
    assert.ok(!source.documents[0].html.includes('<h1'));
    assert.ok(data.docs[0].search.includes('交付卡.md'));
  });
  check('生成的报告不开放脚本注入，也不保留 javascript: 链接', () => {
    const docStart = html.indexOf('<article class="doc');
    const docEnd = html.indexOf('</article>', docStart);
    const article = html.slice(docStart, docEnd);
    assert.ok(!article.includes('<script>alert("x")</script>'));
    assert.ok(article.includes('&lt;script&gt;alert('));
    assert.ok(article.includes('&lt;/script&gt;'));
    assert.ok(!article.includes('href="javascript:'));
    assert.ok(!article.includes('src="javascript:'));
    assert.ok(article.includes('有一行<br>换行'));
    assert.ok(!article.includes('onclick='));
    assert.ok(!/<script[^>]+src=/i.test(html));
    assert.ok(!/<link[^>]+href=["']https?:/i.test(html));
  });
  check('标题与副标题转义，统计正确', () => {
    assert.ok(html.includes('<title>甲 &lt;img src=x onerror=alert(1)&gt;</title>'));
    assert.ok(html.includes('<h1>甲 &lt;img src=x onerror=alert(1)&gt;</h1>'));
    assert.ok(html.includes('副标题 &amp; 说明'));
    assert.ok(html.includes('3</strong><span>篇文档'));
    assert.ok(html.includes('2</strong><span>个附件'));
  });
  check('内嵌 JSON 不含裸尖括号，客户端资源齐全', () => {
    assert.ok(!html.slice(dataStart, dataEnd).includes('</script>'));
    assert.ok(html.includes('id="searchInput"'));
    assert.ok(html.includes('id="themeToggle"'));
    assert.ok(html.includes('id="report-data"'));
    assert.ok(html.includes('class="md"'));
    assert.equal(data.docs.length, 3);
  });
  check('原 Markdown 不被改写', () => {
    assert.equal(fs.readFileSync(path.join(root, 'DC-01', '甲.md'), 'utf8'), before);
  });

  const again = await report.renderReport({ rootDir: root, title: '甲 <img src=x onerror=alert(1)>', subtitle: '副标题 & 说明' });
  check('第二次渲染字节一致', () => {
    assert.equal(again.bytes, first.bytes);
    assert.equal(fs.readFileSync(again.file, 'utf8'), html);
  });
  await checkAsync('输出名只能是同目录内 .html 文件名', async () => {
    await assert.rejects(() => report.renderReport({ rootDir: root, outputName: '../逃逸.html' }), /plain \.html filename/);
  });

  const cli = path.resolve(__dirname, 'render-report.cjs');
  let cliOut = '';
  try {
    cliOut = execFileSync(process.execPath, [cli, '--root', root, '--json'], { encoding: 'utf8', env: process.env });
  } catch (error) { throw new Error(`CLI 退出异常：${error.stderr || error.message}`); }
  check('CLI --root 可调用并输出 JSON', () => {
    const result = JSON.parse(cliOut.trim());
    assert.equal(result.documents, 3);
    assert.equal(result.file, path.join(root, 'report.html'));
  });
  check('CLI 帮作文本', () => {
    assert.ok(execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }).includes('--case'));
  });
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}

  if (fail) {
    console.error(`\n✗ 报告冒烟失败：${fail} 项`);
    process.exit(1);
  }
  console.log('\n✓ 报告冒烟通过');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
