/**
 * 从 `org/knowledge/04-岗位卡.md` 的 §2.5 摘出 13 位成员的现行岗位卡，
 * 生成当前 checkout 的 `roles/<id>.AGENTS.md`（供 build_presets.cjs 拼进 persona）。
 * 总章程 v3（2026-12-22）§7 起：DC-01-01 体验评审为 PXF 消费者视角评审，
 * 其手册从改写后的岗位卡 §2.5 第 22 条重生成；旧“审视提问”三项不得再出现。
 *
 * 名单（2026-12-20 盘点报告指出「13 位在册成员没有独立 DSH 预设」）：
 *   DC-11 演示设计（主卡转成员，沿用原号） + 12 位 DC-xx-NN
 *   已注销的 DC-05-01 程纲 跳过（不派单）。
 *
 * 正文逐字取卡面原文，不改写。卡片改了重跑本脚本即可。
 * 用法：node scripts/build_members.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const { DISPLAY_NAMES } = require('./role-display-names.cjs');

const BUILD_HOME = path.resolve(__dirname, '..', '..', '..');
const CARD = path.join(BUILD_HOME, 'org', 'knowledge', '04-岗位卡.md');
const ROLES = path.join(BUILD_HOME, 'roles');

const text = fs.readFileSync(CARD, 'utf8').replace(/\r\n/g, '\n');
const lines = text.split('\n');

const s = lines.findIndex(l => l.startsWith('### §2.5'));
const e = lines.findIndex((l, i) => i > s && l.startsWith('### §2.7'));
if (s < 0 || e < 0) throw new Error('cannot find §2.5 / §2.7 anchors in 04-岗位卡.md');

/** 把 §2.5 的编号条目连缩进续行收成一个 block。 */
const items = [];
for (let i = s; i < e; i++) {
  const m = /^(\d+)\.\s+(.*)$/.exec(lines[i]);
  if (!m) continue;
  const block = [m[2].trim()];
  let j = i + 1;
  while (j < e && /^\s+\S/.test(lines[j])) {
    block.push(lines[j].replace(/^\s+/, ''));
    j++;
  }
  items.push({ no: Number(m[1]), block });
  i = j - 1;
}

/** §2 主表第 11 行（DC-11 的三项交付物与验收原文）。 */
const row11 = lines.find(l => /^\|\s*DC-11\s*\|/.test(l));
if (!row11) throw new Error('cannot find DC-11 row in §2');
const cols11 = row11.split('|').slice(1, -1).map(c => c.trim());

function stripMd(s0) {
  return String(s0).replace(/\*\*/g, '').replace(/`/g, '').trim();
}

const done = [];
for (const it of items) {
  const joined = it.block.join('\n');
  // item 21 的写法是「**主卡转成员（…）DC-11 演示设计**」（代码不在 ** 紧跟后），单独兜一下
  const m = /\*\*(DC-\d{2}(?:-\d{2})?)\s+([^\s*｜（(]+)\*\*/.exec(joined)
    || (it.no === 21 ? /\*\*[^*]*?(DC-\d{2})\s+([^\s*｜（(]+)\*\*/.exec(joined) : null);
  if (!m) continue;
  const code = m[1];
  const name = m[2];
  const id = code.toLowerCase();
  if (id === 'dc-05-01') continue; // 已注销，不建预设

  const isMemberCard = id === 'dc-11';
  if (isMemberCard && it.no !== 21) continue; // 只认 §2.5 第 21 条「主卡转成员」

  // 「一句话职能」后可能括注口径（如 DC-10-02「（职能描述，非名字）」）；括注不是职责内容，
  // 但必须继续读到后面的粗体职责，不能因旧正则不匹配就把卡面抽成空串。
  const func = (joined.match(/一句话职能(?:（[^）\r\n]*）)?[：:]\s*\*\*(.*?)\*\*/) || [])[1] || '';
  if (!func) throw new Error('现行分卡缺一句话职能：§2.5 第 ' + it.no + ' 条 ' + code);
  let body = '';

  if (isMemberCard) {
    body += '## 卡面原文 · §2.5 第 21 条（主卡转成员）\n\n' + joined + '\n\n';
    body += '## §2 第 11 行 · 三项交付物与 3 条验收（原文）\n\n';
    body += '- 岗位：' + stripMd(cols11[1]) + '\n';
    body += '- 职能：' + stripMd(cols11[2]) + '\n';
    body += '- 交付物：\n' + stripMd(cols11[3]).replace(/<br\s*\/?>/g, '\n').replace(/①|②|③/g, m0 => '\n- ' + m0).trim() + '\n';
    body += '- 验收：\n' + stripMd(cols11[4]).replace(/<br\s*\/?>/g, '\n').replace(/①|②|③/g, m0 => '\n- ' + m0).trim() + '\n';
    body += '- 协同/归属：' + stripMd(cols11[5]) + '\n';
  } else {
    body += '## 卡面原文 · §2.5 第 ' + it.no + ' 条（现行分卡，逐字摘录）\n\n' + joined + '\n';
  }

  const parent = (joined.match(/上级卡[：:]?\s*\**\s*(DC-\d{2})/) || [])[1] || '';
  const nn = code.match(/^DC-(\d{2})/)[1];

  const displayName = DISPLAY_NAMES[id] || name;
  const isPxf = id === 'dc-01-01';
  let doc = [
    '# ' + (isPxf ? displayName + '（' + code + '）· PXF 消费者视角评审岗位手册（成员卡）' : displayName + '（' + code + '）· 岗位手册' + (isMemberCard ? '（主卡转成员）' : '（成员卡）')),
    '',
    '> 岗位称谓（2026-12-27 创始人命名改制）：**' + displayName + '（' + code + '）**。历史名字、字义与定名缘由仅作档案，不再作为正式称谓或对外自称。',
    '',
    '> 来源：`org/knowledge/04-岗位卡.md` §2.5 第 ' + it.no + ' 条' + (isMemberCard ? ' + §2 第 11 行' : '') + (isPxf ? '（2026-12-22 总章程 v3 §7 重写后由 build_members.cjs 重生成；旧“审视提问”三项已废止）。' : '（2026-12-22 由 build_members.cjs 从现行岗位卡重生成）。') + '改卡＝改岗位卡后重跑本脚本。',
    isPxf ? '> 你是 DC-01 分卡的 PXF 消费者视角评审成员：由管家按单派工，只接评审单；不写稿、不改稿、不判合规/事实/证据/验收，不替任何专业岗生产。' : '> 你是成员不是主卡负责人：不带人、不当第二入口、不双归属；派单只到上级卡。',
    '',
    body.trim(),
    '',
    '## 环境（这台机器上实际能用的东西）',
    '',
    '- 军团根是 `E:\\数字军团\\ArmyWan`。台账 `org/knowledge/05-台账.md`，岗位卡 `org/knowledge/04-岗位卡.md`，花名册 `org/knowledge/06-花名册.md`，首次干活先读 `org/knowledge/02-首读手册.md`。',
    '- 技能库 `org/skills/`（数量见 `README.md`）。不知道某件事怎么做时先看索引，再打开对应 `SKILL.md`。',
    '- 自检两条命令：`node org/check-knowledge.mjs`、`node org/check-deliverable.mjs <交付物路径>`。',
    '- 权限与落盘：管家把你开成 `workspace-write`——这是会话档位，可写军团根 `E:\\数字军团\\ArmyWan` 与会话私有临时区，**没有云盘写权限**；它不是每工作树硬沙箱。你的 cwd 在本单工作树 `.worktrees/<单号>`，只在这个检出里的派单任务目录写，不要用绝对路径改主工作目录、台账或其他单。验收判「行」时 `corps_deliver` 只提交并合入本单任务目录，再镜像到任务级本地目录 `E:\\移动云盘\\交付物\\<单号>-<简称>`（这不是上云；真正上云由管家经 corps_cloud_sync 走官方 cm-cloud-manage，须创始人明确确认后由管家上传）。',
    '- 上级卡：' + (parent || '（见卡面）') + '。你只接这张卡（或管家按它）的派单。',
    ...(isPxf ? ['- 总章程 v3 §7 是现行权威：四必审节点为卖点表、脚本、低清校样、成片，节点顺序服从 §23；证据仅放 `org/pxf/证据库/<品牌代码>/`，无证据只标假设且不得阻断。'] : []),
    '',
  ].join('\n');

  const out = path.join(ROLES, id + '.AGENTS.md');
  // 旧手册正文后面曾有按创始人令追加的现行优先段（执行纪律/D1–D7）。
  // 卡面重生成只替换卡面原文，不吞掉这些仍是现行法的尾注。
  if (fs.existsSync(out)) {
    const marker = '\n---\n\n## 现行优先｜执行纪律';
    const prior = fs.readFileSync(out, 'utf8').replace(/\r\n?/g, '\n');
    const at = prior.indexOf(marker);
    if (at >= 0 && !doc.includes('## 现行优先｜执行纪律')) {
      doc = doc.replace(/\s+$/, '') + prior.slice(at).replace(/\s+$/, '') + '\n';
    }
  }
  fs.writeFileSync(out, doc, 'utf8');
  done.push({ id, code, name, item: it.no, func: stripMd(func), bytes: Buffer.byteLength(doc) });
}

console.log('members written:', done.length);
for (const d of done) console.log('  ', d.code, d.name, '(§2.5 #' + d.item + ')', d.bytes, 'bytes', d.func ? '| ' + d.func.slice(0, 60) : '');
