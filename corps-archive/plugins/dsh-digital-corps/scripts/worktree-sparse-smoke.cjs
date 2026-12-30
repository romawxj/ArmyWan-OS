/**
 * 外部稀疏工作树冒烟：临时 Git 仓库 + 临时仓库外 storage。
 * 覆盖：新工作树落在 worktreeRoot；稀疏后只留规则/源码、本单任务目录与 preReading；
 * 其他单交付物不复制；工作树与 main 均保持干净；默认 .worktrees 全量路径仍可用。
 *
 *   node corps/plugin/scripts/worktree-sparse-smoke.cjs
 */
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'corps-wt-sparse-'));
const repo = path.join(tmpRoot, 'repo');
const store = path.join(tmpRoot, 'outside-worktrees');
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
let fail = 0;
const check = (name, fn) => {
  try { fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};
const checkAsync = async (name, fn) => {
  try { await fn(); console.log('  ✓', name); } catch (error) { fail++; console.error('  ✗', name, '\n   ', error.message); }
};

(async () => {
  try {
    fs.mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-b', 'main');
    git(repo, 'config', 'user.name', 'Corps Sparse Smoke');
    git(repo, 'config', 'user.email', 'corps-smoke@local');
    git(repo, 'config', 'core.autocrlf', 'false');
    const write = (rel, content) => {
      const file = path.join(repo, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
    };
    write('.gitignore', '/.worktrees/\n');
    write('README.md', '# 冒烟仓库\n');
    write('corps/plugin/a.js', '// source\n');
    write('roles/a.AGENTS.md', '# role\n');
    write('docs/guide.md', '# guide\n');
    write('_review/raw.json', '{}\n');
    write('org/knowledge/a.md', '# knowledge\n');
    write('org/skills/x.md', '# skill\n');
    write('org/deliverables/TESTBRAND/RQ-OWN/成品.md', '# own\n');
    write('org/deliverables/TESTBRAND/RQ-OTHER/big.txt', 'other task deliverable\n');
    write('archive/pre.md', '# pre-reading\n');
    write('archive/ignore.md', '# not in this task\n');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-m', 'baseline');

    const worktreeUrl = pathToFileURL(path.resolve(__dirname, '..', 'worktree.js')).href;
    const dispatchUrl = pathToFileURL(path.resolve(__dirname, '..', 'dispatch.js')).href;
    const presetsUrl = pathToFileURL(path.resolve(__dirname, '..', 'presets.js')).href;
    const worktree = await import(worktreeUrl);
    const dispatch = await import(dispatchUrl);
    const presets = await import(presetsUrl);
    const steward = presets.CORPS_PRESETS.find((preset) => preset?.config?.id === 'ai-steward');
    const dispatchRow = steward.config.plugins.find((row) => row.id === 'corps-dispatch');

    check('steward corps-dispatch carries external root + sparse rules', () => {
      assert.equal(dispatchRow.config.worktreeRoot, '../../dsh-workspace/worktrees');
      assert.ok(Array.isArray(dispatchRow.config.sparseCheckout) && dispatchRow.config.sparseCheckout.length > 0);
      assert.ok(dispatchRow.config.sparseCheckout.includes('!/org/deliverables/'));
    });

    const ownDir = path.join(repo, 'org', 'deliverables', 'TESTBRAND', 'RQ-OWN');
    check('sparseTaskPatterns adds deliver_to dir and preReading files only', () => {
      const patterns = dispatch.sparseTaskPatterns(repo, ownDir, [{ path: 'archive/pre.md' }, { path: './org/knowledge/a.md' }]);
      assert.deepEqual(new Set(patterns), new Set(['/org/deliverables/TESTBRAND/RQ-OWN/', '/archive/pre.md', '/org/knowledge/a.md']));
    });

    const id = 'RQ-20261228-99-SPARSE';
    const wt = await worktree.ensureCaseWorktree(repo, id, {
      worktreeRoot: store,
      sparseCheckout: dispatchRow.config.sparseCheckout,
      sparseExtra: dispatch.sparseTaskPatterns(repo, ownDir, [{ path: 'archive/pre.md' }]),
    });
    const exists = (rel) => fs.existsSync(path.join(wt.path, rel));
    check('worktree lives under external worktreeRoot on its case branch', () => {
      assert.equal(wt.path, path.join(store, id));
      assert.equal(wt.created, true);
      assert.equal(git(wt.path, 'branch', '--show-current'), `corps/${id}`);
      assert.ok(fs.statSync(path.join(wt.path, '.git')).isFile());
      assert.equal(fs.existsSync(path.join(repo, '.worktrees')), false);
    });
    check('sparse worktree keeps rules, source, own task and preReading', () => {
      for (const rel of ['README.md', 'corps/plugin/a.js', 'roles/a.AGENTS.md', 'docs/guide.md', '_review/raw.json',
        'org/knowledge/a.md', 'org/skills/x.md', 'org/deliverables/TESTBRAND/RQ-OWN/成品.md', 'archive/pre.md']) {
        assert.equal(exists(rel), true, `missing ${rel}`);
      }
    });
    check('sparse worktree leaves out other tasks deliverables and unrelated files', () => {
      assert.equal(exists('org/deliverables/TESTBRAND/RQ-OTHER/big.txt'), false);
      assert.equal(exists('archive/ignore.md'), false);
    });
    check('worktree and main remain clean after sparse setup', () => {
      assert.equal(git(wt.path, 'status', '--porcelain'), '');
      assert.equal(git(repo, 'status', '--porcelain'), '');
    });

    const legacyId = 'RQ-20261228-99-LEGACY';
    const legacy = await worktree.ensureCaseWorktree(repo, legacyId);
    check('default path without sparse config stays .worktrees and full checkout', () => {
      assert.equal(legacy.path, path.join(repo, '.worktrees', legacyId));
      assert.equal(fs.existsSync(path.join(legacy.path, 'org/deliverables/TESTBRAND/RQ-OTHER/big.txt')), true);
    });
    await checkAsync('refuses worktreeRoot equal to repository root', async () => {
      await assert.rejects(() => worktree.ensureCaseWorktree(repo, 'RQ-20261228-99-ROOT', { worktreeRoot: repo }), /must not be the repository root/);
    });
    await worktree.discardCaseWorktree(repo, id);
    await worktree.discardCaseWorktree(repo, legacyId);
    check('discard removes both temporary worktrees', () => {
      assert.equal(fs.existsSync(wt.path), false);
      assert.equal(fs.existsSync(legacy.path), false);
      assert.equal(git(repo, 'status', '--porcelain'), '');
    });
  } catch (error) {
    fail++;
    console.error('  ✗ unexpected failure', '\n   ', error.stack || error.message);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log(fail ? `外部稀疏工作树冒烟：失败 ${fail}` : '外部稀疏工作树冒烟：通过');
  process.exitCode = fail ? 1 : 0;
})();
