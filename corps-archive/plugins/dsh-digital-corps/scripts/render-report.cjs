/**
 * 从 Markdown 重建一份离线 HTML 交付报告。
 *
 *   node corps/plugin/scripts/render-report.cjs
 *   node corps/plugin/scripts/render-report.cjs --case RQ-20261220-03
 *   node corps/plugin/scripts/render-report.cjs --root <CORPS_HOME>/org/deliverables
 *   node corps/plugin/scripts/render-report.cjs --weekly --since 2026-12-21 --until 2026-12-27
 *
 * 不带参数默认重建当前仓库的整本 org/deliverables 报告。`--case` 按单号前缀找任务目录。
 * 这是验收后的重建/总览工具，不代替 corps_deliver；原 Markdown 永远不会被改写。
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const USAGE = `用法：node render-report.cjs [选项]

  --root <目录>      要入报告的目录（默认：仓库的 org/deliverables）
  --repo <目录>      ArmyWan 仓库根（默认：从当前目录或脚本位置找 Git 根）
  --case <单号>      只找这个单号前缀的任务目录（可给完整单号，如 RQ-20261220-03）
  --title <标题>     报告大标题
  --subtitle <说明>  报告副标题
  --weekly           生成《军团每周调度日志》Markdown（默认写 org/调度）
  --since <日期>     周报起始日（北京时间自然日，含；与 --until 成对）
  --until <日期>     周报截止日（北京时间自然日，含；与 --since 成对）
  --input <文件>     管家登记的周报数据 JSON（默认 org/调度/周报数据-<截止日>.json）
  --out <文件>       周报 Markdown 输出路径（默认 org/调度/周报-<起>至<止>.md）
  --json             输出一行 JSON（给脚本调用）
  -h, --help         显示本帮助

例：
  node corps/plugin/scripts/render-report.cjs
  node corps/plugin/scripts/render-report.cjs --case RQ-20261220-03
  node corps/plugin/scripts/render-report.cjs --root E:/移动云盘/交付物/RQ-20261220-03-简称
`;

function fail(message) {
  console.error(`render-report: ${message}`);
  process.exitCode = 1;
}

function parseArgs(argv) {
  const out = { json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') out.help = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--weekly') out.weekly = true;
    else if (['--root', '--repo', '--case', '--title', '--subtitle', '--since', '--until', '--input', '--out'].includes(arg)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${arg} 后面缺少值`);
      out[arg.slice(2)] = value;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return out;
}

function gitTop(cwd) {
  const run = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (run.status !== 0) return '';
  return String(run.stdout || '').trim();
}

async function walkDirs(dir, out = []) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    out.push(full);
    await walkDirs(full, out);
  }
  return out;
}

async function findCaseDir(deliverablesRoot, caseNo) {
  const wanted = String(caseNo).trim();
  if (!/^RQ-[0-9]{8}-[0-9]{2}(?:-[A-Za-z0-9][A-Za-z0-9_-]*)?$/i.test(wanted)) {
    throw new Error(`--case 要完整单号（如 RQ-20261220-03 或 RQ-20261220-03-VIBESOUL），收到：${caseNo}`);
  }
  const found = (await walkDirs(deliverablesRoot))
    .filter(dir => path.basename(dir).startsWith(wanted))
    .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  if (!found.length) throw new Error(`在 ${deliverablesRoot} 下没找到 ${wanted} 开头的任务目录`);
  if (found.length > 1) {
    throw new Error(`找到 ${found.length} 个 ${wanted} 开头的目录，请用 --root 指定：\n  ${found.join('\n  ')}`);
  }
  return found[0];
}

(async () => {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    fail(error.message);
    console.error(USAGE);
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }

  try {
    const repo = options.repo
      ? path.resolve(options.repo)
      : (gitTop(process.cwd()) || gitTop(__dirname) || path.resolve(process.cwd()));
    const deliverablesRoot = path.join(repo, 'org', 'deliverables');
    if (options.weekly) {
      if (options.root || options.case || options.title || options.subtitle) throw new Error('--weekly 不能与 --root/--case/--title/--subtitle 同用');
      if (Boolean(options.since) !== Boolean(options.until)) throw new Error('--since 与 --until 请成对给出');
      const shNow = new Date(Date.now() + 8 * 60 * 60 * 1000);
      const today = shNow.toISOString().slice(0, 10);
      const mondayMs = Date.parse(today + 'T00:00:00Z') - ((shNow.getUTCDay() + 6) % 7) * 86400000;
      const since = options.since || new Date(mondayMs).toISOString().slice(0, 10);
      const until = options.until || new Date(mondayMs + 6 * 86400000).toISOString().slice(0, 10);
      const report = await import(pathToFileURL(path.resolve(__dirname, '..', 'report.js')).href);
      const result = await report.writeWeeklyLog({
        repoDir: repo, since, until,
        ...(options.input ? { inputPath: options.input } : {}),
        ...(options.out ? { outputPath: options.out } : {}),
      });
      const r = result.report;
      if (options.json) {
        console.log(JSON.stringify({ file: result.file, bytes: result.bytes, week: r.week, statusCounts: r.statusCounts, gaps: r.gaps, review: r.review, gitCommits: r.git.commits, knowledgeMetrics: r.knowledgeMetrics }));
      } else {
        console.log(`已生成 ${result.file}`);
        console.log(`  ${r.week.since} 至 ${r.week.until}；DC-12 复核：${r.review.pending ? '待复核' : '已登记'}；数据缺口 ${r.gaps.length} 项`);
      }
      return;
    }
    let rootDir = options.root ? path.resolve(options.root) : deliverablesRoot;
    if (options.root && options.case) throw new Error('--root 与 --case 只能给一个');
    if (options.case) rootDir = await findCaseDir(deliverablesRoot, options.case);
    if (!fs.existsSync(rootDir)) throw new Error(`目录不存在：${rootDir}`);
    const report = await import(pathToFileURL(path.resolve(__dirname, '..', 'report.js')).href);
    const result = await report.renderReport({
      rootDir,
      ...(options.title ? { title: options.title } : {}),
      ...(options.subtitle ? { subtitle: options.subtitle } : {}),
    });
    if (options.json) {
      console.log(JSON.stringify({ file: result.file, title: result.title, documents: result.documents.length, attachments: result.attachments.length, bytes: result.bytes }));
    } else {
      console.log(`已生成 ${result.file}`);
      console.log(`  ${result.documents.length} 篇 Markdown，${result.attachments.length} 个附件，${result.bytes} 字节`);
    }
  } catch (error) {
    fail(error.message);
  }
})();
