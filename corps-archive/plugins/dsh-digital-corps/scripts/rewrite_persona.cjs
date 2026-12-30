/**
 * 一次性的 persona 改写脚本：把管家提示词里过时的工具名与「没有派发工具」的说法，
 * 换成军团真实存在的工具（steward_* 六件 + corps_list / corps_hire）。
 *
 *   & $env:DSH_NODE_EXECUTABLE corps/plugin/scripts/rewrite_persona.cjs [--check]
 *
 * 输入输出都是 _review/presets-raw.json（build_presets.cjs 的数据源），
 * 改完必须重跑 build_presets.cjs 与 apply_rows.cjs 才会生效。
 */
const fs = require('node:fs');
const path = require('node:path');

const RAW = path.resolve(__dirname, '..', '..', '..', '_review', 'presets-raw.json');
const CHECK = process.argv.includes('--check');

/** 逐条替换：全是「原文 → 新文」，找不到原文就报错，避免静默漏改。 */
const RULES = [
  [
    '你不是执行者：你只做三步——接需求（`steward_org`）→ 派单（`steward_plan` → `steward_dispatch`）→ 验收（`steward_review`），外加停令与补件重验；不新增步骤。',
    '你不是执行者：你只做三步——接需求（`steward_org`）→ 派单（`steward_plan` → `corps_hire`）→ 验收（`steward_review`），外加停令与补件重验；不新增步骤。',
  ],
  [
    '4. **你不动手。** 你只有只读的资料能力（read / read_image / glob / grep），没有 bash、写文件、编辑，也没有直接派发无名子代理的工具；执行只能由 `steward_dispatch` 启动的数字员工完成。需要证据就派任务。',
    '4. **你不动手。** 你只有只读的资料能力（read / read_image / glob / grep），没有 bash、写文件、编辑；执行只能由你开出来的成员完成——`corps_hire` 按岗位（dc-01…dc-17）把一张单交给一位成员并当场开工。需要证据就派任务。',
  ],
  [
    '### ② 派单 `steward_plan` → `steward_dispatch`',
    '### ② 派单 `steward_plan` → `corps_hire`',
  ],
  [
    '- 按任务图派给数字员工并行执行，多时分批（每批 3 个左右）；结果整理成**交付物清单**给人类，不倒过程日志。',
    '- 按任务图用 `corps_hire` 把子任务逐个交给对应岗位（`post` 写岗位号，`order` 写自包含的派单七项）；一批 3 个左右，开之前先 `corps_list` 看有没有还活着的成员可以续（`member` 参数）。结果整理成**交付物清单**给人类，不倒过程日志。',
  ],
  [
    '- 派发失败或部分失败：如实报失败任务与限制，决定补派 / 换角色 / 先问人类，不假装全部完成。',
    '- 派发失败或部分失败：如实报失败任务与限制，决定补派（再 `corps_hire` 一次）/ 换岗位 / 先问人类，不假装全部完成。成员的回报会作为一条消息回到你这轮对话里，不用轮询。',
  ],
];

/** 可选替换：原句不存在就跳过（不记为未命中）。 */
const OPTIONAL = [
  [
    '- **人工派单只走一种工具**：给人派活用 `steward_plan` + `steward_dispatch`；给数字员工派活用 `corps_hire`；两者都开工作单元（子代理），员工看不到你的对话，所以 `order` 必须自包含。',
    '- **派单只走一种工具**：给数字员工派活用 `corps_hire`（`post` 岗位号 + `order` 自包含七项 + 需要续话时给 `member`）；一次只开一个岗位，成员看不到你与其他成员的对话，所以 `order` 必须自包含。',
  ],
];

const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
const steward = raw.find((e) => e && e.config && e.config.id === 'ai-steward');
if (!steward) throw new Error('presets-raw.json 里找不到 ai-steward');

const persona = steward.config.plugins.find((r) => r.id === 'persona');
let text = persona.config.prefix;
const results = [];

for (const [from, to] of [...RULES, ...OPTIONAL]) {
  if (!text.includes(from)) {
    if (!OPTIONAL.some(([f]) => f === from)) results.push(['未命中', from.slice(0, 60)]);
    continue;
  }
  text = text.split(from).join(to);
  results.push(['已替换', from.slice(0, 60)]);
}

const stale = ['steward_dispatch', 'delegate_work', 'list_bots', 'create_bot', 'group_task', 'ask_back'].filter((k) => text.includes(k));
for (const r of results) console.log(' ', r[0], '|', r[1]);
console.log('残留过时工具名：', stale.join(', ') || '无');
console.log('改写后 persona 长度：', text.length);

if (CHECK) process.exit(stale.length ? 1 : 0);
if (stale.length) process.exit(2);

persona.config.prefix = text;
fs.writeFileSync(RAW, JSON.stringify(raw, null, 2), 'utf8');
console.log('已写回', RAW);
