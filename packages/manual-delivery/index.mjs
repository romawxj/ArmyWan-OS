import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK_ORDER_ID_PATTERN = /^WO-\d{8}-\d{6}-[a-f0-9]{6}$/;
const MAX_BRIEF_CHARS = 20000;

export const MANUAL_WORK_ORDER_SCHEMA = 'armywan.manual-work-order.v1';
export const DEFAULT_WORK_ORDER_ROOT = path.join(REPO_ROOT, 'work-orders');

export class ManualIntakeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ManualIntakeError';
    this.code = code;
  }
}

function workOrderTimestamp(createdAt) {
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt);
  if (Number.isNaN(date.getTime())) throw new ManualIntakeError('CREATED_AT_INVALID', '创建时间不合法。');
  return date.toISOString();
}

export function newWorkOrderId(createdAt = new Date()) {
  const iso = workOrderTimestamp(createdAt);
  const stamp = iso.slice(0, 19).replaceAll('-', '').replaceAll(':', '').replace('T', '-');
  return `WO-${stamp}-${randomBytes(3).toString('hex')}`;
}

function quoted(text) {
  return text.split(/\r?\n/).map((line) => `> ${line}`).join('\n');
}

/**
 * Record a manual-first business request. Platform accounts are deliberately
 * not an input: they are only relevant to automated publishing, never to the
 * owner's local drafts or publish-by-hand checklist.
 */
export function createManualWorkOrder({
  brief,
  root = process.env.ARMYWAN_WORK_ORDER_DIR || DEFAULT_WORK_ORDER_ROOT,
  createdAt = new Date(),
  id = newWorkOrderId(createdAt),
} = {}) {
  if (typeof brief !== 'string' || !brief.trim()) {
    throw new ManualIntakeError('BRIEF_REQUIRED', '请先写下你想做的事，哪怕只有一句。');
  }
  const text = brief.trim();
  if (text.length > MAX_BRIEF_CHARS) {
    throw new ManualIntakeError('BRIEF_TOO_LONG', `需求请控制在 ${MAX_BRIEF_CHARS} 字以内；长材料可先放一份文档。`);
  }
  if (!WORK_ORDER_ID_PATTERN.test(id)) {
    throw new ManualIntakeError('WORK_ORDER_ID_INVALID', '工作单编号不合法。');
  }
  const at = workOrderTimestamp(createdAt);

  const rootAbs = path.resolve(root);
  const directory = path.resolve(rootAbs, id);
  if (path.dirname(directory) !== rootAbs) {
    throw new ManualIntakeError('WORK_ORDER_PATH_UNSAFE', '工作单必须创建在指定目录内。');
  }
  fs.mkdirSync(rootAbs, { recursive: true });
  try {
    fs.mkdirSync(directory);
  } catch (error) {
    if (error?.code === 'EEXIST') throw new ManualIntakeError('WORK_ORDER_EXISTS', '同名工作单已存在，不会覆盖。');
    throw error;
  }

  const order = {
    schema: MANUAL_WORK_ORDER_SCHEMA,
    work_order_id: id,
    created_at: at,
    mode: 'manual_publish',
    status: 'INTAKE_RECORDED',
    owner_manual_publish_required: true,
    system_auto_publish_enabled: false,
    account_information_required: false,
    platform_accounts_read_or_used: false,
    external_actions_performed: [],
    next_action: 'STEWARD_TO_PRODUCE_FIRST_REVIEW_DRAFT',
    files: {
      request: 'original-request.txt',
      work_order: 'steward-work-order.md',
      publish_checklist: 'manual-publish-checklist.md',
    },
  };

  const workOrderMd = [
    `# 管家手工发布工作单 ${id}`,
    '',
    '这份工作单只用于**老板自己手工发布**的内容协作。账号资料不是必填项；缺少账号不会阻塞策划、文案、脚本或本地交付包。',
    '',
    '## 你的原始需求',
    '',
    quoted(text),
    '',
    '## 当前状态',
    '',
    '- 已记录需求，等待管家产出首版可评审内容。',
    '- 工作模式：`manual_publish`（老板手工发布）。',
    '- 账号信息：**不需要提供**。系统不读取账号登记表，也不会登录、上传、发布或声称已经发布。',
    '- 未确认的产品参数、价格、功效、用户评价等只能作为待确认项，不能写成既定事实。',
    '',
    '## 下一步',
    '',
    '把下面这句话发给 DSH 管家；同时补充你手头真实的产品资料、图片或链接即可：',
    '',
    `> 管家，按工作单 ${id} 开始干活。先给我首版可评审内容，我手工发布。`,
    '',
    '首版至少应包含：方向建议、主推方向及理由、短视频口播/分镜或图文文案、各平台草稿版本、素材清单、需要你确认的事实，以及手工发布检查清单。',
    '',
  ].join('\n');

  const checklistMd = [
    `# 手工发布前检查清单｜${id}`,
    '',
    '这份清单给老板自己用；系统不会替你做最终发布。',
    '',
    '- [ ] 产品名称、规格、价格、活动规则都是我确认过的真实信息。',
    '- [ ] 健康、睡眠、医疗或功效表述有可靠证据；没有证据的已删掉或改成非功效描述。',
    '- [ ] 图片、视频、音乐、字体、人物肖像和品牌标识都有权使用。',
    '- [ ] 我在平台内人工确认了字数、封面、标签、链接和平台规则。',
    '- [ ] 账号由我本人在平台登录；我没有把密码、验证码、Cookie 或密钥发给别人或写进仓库。',
    '- [ ] 我本人检查并点击最终发布。',
    '- [ ] 发布后我自己记录平台链接、发布时间和需要修改的地方。',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(directory, 'original-request.txt'), `${text}\n`, 'utf8');
  fs.writeFileSync(path.join(directory, 'intake.json'), `${JSON.stringify(order, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(directory, 'steward-work-order.md'), workOrderMd, 'utf8');
  fs.writeFileSync(path.join(directory, 'manual-publish-checklist.md'), checklistMd, 'utf8');

  return {
    ...order,
    directory,
    files: {
      request: path.join(directory, 'original-request.txt'),
      work_order: path.join(directory, 'steward-work-order.md'),
      publish_checklist: path.join(directory, 'manual-publish-checklist.md'),
      intake: path.join(directory, 'intake.json'),
    },
    message: '需求已记录。账号资料不需要提供，系统没有执行任何登录、上传或发布动作。',
  };
}

export { REPO_ROOT as MANUAL_DELIVERY_REPO_ROOT };
