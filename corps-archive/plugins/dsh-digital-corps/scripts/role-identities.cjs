/**
 * 岗位身份口径（2026-12-27 命名改制）：与 role-display-names.cjs 的显示名配套。
 * 只负责让预设的 description 与 persona 开头使用正式岗位名、职能条线和汇报关系；
 * 不改工具、权限、职责边界、汇报链路或激活状态。
 */
const { DISPLAY_NAMES } = require('./role-display-names.cjs');

// scope=lead：正式主卡；scope=legacy：仅保留在 raw 预设、未列入现行岗位激活名单的原创意岗。
const ROLE_IDENTITIES = Object.freeze({
  'dc-01': { scope: 'lead', track: '人力与组织', reports: '汇报对象：创始人（经管家派单/送达）' },
  'dc-02': { scope: 'lead', track: '产品', reports: '汇报对象：创始人（经总协调）' },
  'dc-03': { scope: 'lead', track: '财务', reports: '汇报对象：创始人（经总协调）' },
  'dc-04': { scope: 'lead', track: '市场', reports: '汇报对象：创始人（经总协调）' },
  'dc-05': { scope: 'lead', track: '销售', reports: '汇报对象：创始人（经总协调）' },
  'dc-06': { scope: 'lead', track: '电商运营', reports: '汇报对象：创始人（经总协调）' },
  'dc-07': { scope: 'lead', track: '供应链', reports: '汇报对象：创始人（经总协调）' },
  'dc-08': { scope: 'lead', track: '售后', reports: '汇报对象：创始人（经总协调）' },
  'dc-09': { scope: 'lead', track: '硬件研发', reports: '汇报对象：创始人（经总协调）' },
  'dc-10': { scope: 'lead', track: '软件研发', reports: '汇报对象：创始人（经总协调）' },
  'dc-12': { scope: 'lead', track: '交付验收（独立复核）', reports: '直接向创始人汇报，不经管家审批或改写结论' },
  'dc-13': { scope: 'legacy', track: '设计', reports: '历史保留预设，未列入现行岗位激活名单' },
  'dc-14': { scope: 'legacy', track: '设计', reports: '历史保留预设，未列入现行岗位激活名单' },
  'dc-15': { scope: 'legacy', track: '设计', reports: '历史保留预设，未列入现行岗位激活名单' },
  'dc-16': { scope: 'lead', track: '视频制作', reports: '向创始人送签并汇报', duty: '统筹抱枕 15 秒主镜头从卖点表、G1、G2 到发布签字门的视频制作，组织视频编导、视觉制作、声音字幕、成片质检协作；不越过任何未签环节。' },
  'dc-17': { scope: 'legacy', track: '设计', reports: '历史保留预设，未列入现行岗位激活名单' },
});

const STEWARD_DESCRIPTION = '管家（AI总管）：接需求、派单、形式核对、登记与汇总待批；只调度，不生产、不判验收、不接管员工。';
const WORKER_DESCRIPTION = '通用数字员工执行模板：按派单的岗位手册、职责与边界完成单个任务；具体员工使用各自独立的岗位预设。';
const WORKER_OPENING = '你是数字军团中的一名「数字员工」，本次任务由你的上级「我的AI管家」派发。';
const WORKER_TEMPLATE_OPENING = '你是数字军团通用「数字员工」执行模板。实际派单中的每名员工使用自己的岗位名称、所属条线和直接上级；具体任务目标、验收标准与边界以派单和岗位手册为准。';

function replaceOpening(prefix, opening, replacement, id) {
  if (typeof prefix !== 'string' || !prefix.startsWith(opening)) throw new Error('预设 persona 开头与预期不符：' + id);
  return replacement + prefix.slice(opening.length);
}

function clipDescription(text, id) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (clean.length > 200) throw new Error('预设描述超过 200 字：' + id + '（' + clean.length + '）');
  return clean;
}

/**
 * 从主卡 raw 第一行取出原职责全文；旧自称整句被替换，但职责及附注原样保留。
 * 例：你是产品（DC-02），内部代号产品经理。职能：拆需求… -> 返回「拆需求…」。
 */
function takeLegacyDuty(prefix, id) {
  const firstLine = String(prefix).split('\n', 1)[0];
  const m = /^你是[^（\n]+（DC-\d{2}），内部代号[^。\n]+。职能：([\s\S]+)$/.exec(firstLine);
  if (!m) throw new Error('主卡旧自称格式无法识别，拒绝猜测：' + id);
  return m[1].trim();
}

/**
 * 统一 35 套预设的身份。members 为 build_presets 从 roles 抽出的 17 位成员（含已核实的上级）。
 * 只写 config.description 与 persona 开头；完整规则与工具行不动。
 */
function applyRoleIdentities(presets, members) {
  const metaById = new Map(members.map(m => [m.id, m]));
  const seen = new Set();
  for (const preset of presets) {
    const id = preset.config.id;
    seen.add(id);
    const title = DISPLAY_NAMES[id];
    if (!title) throw new Error('身份表缺少显示名：' + id);
    const persona = preset.config.plugins.find(r => r.id === 'persona');
    if (!persona || typeof persona.config?.prefix !== 'string') throw new Error('预设缺 persona.prefix：' + id);
    if (id === 'ai-steward') {
      preset.config.description = clipDescription(STEWARD_DESCRIPTION, id);
      continue;
    }
    if (id === 'digital-worker') {
      preset.config.description = clipDescription(WORKER_DESCRIPTION, id);
      persona.config.prefix = replaceOpening(persona.config.prefix, WORKER_OPENING, WORKER_TEMPLATE_OPENING, id);
      continue;
    }
    const mem = metaById.get(id);
    if (mem) {
      const parentKey = String(mem.parent).toLowerCase();
      const parentTitle = DISPLAY_NAMES[parentKey];
      const parentMeta = ROLE_IDENTITIES[parentKey];
      if (!parentTitle || !parentMeta) throw new Error('成员上级身份缺失：' + id + ' -> ' + mem.parent);
      if (/^DC-\d{2}-\d{2}$/.test(mem.code) && mem.code.slice(0, 5).toUpperCase() !== parentKey.toUpperCase()) throw new Error('成员与上级卡号不一致：' + id + ' -> ' + mem.parent);
      const extra = id === 'dc-01-01' ? '；PXF 评审单由管家按单派工，只评审不生产' : '';
      const duty = String(mem.func).replace(/[。\s]+$/u, '');
      const header = '你是' + title + '（' + mem.code + '），' + parentMeta.track + '条线的专业成员，直接上级为' + parentTitle + '（' + parentKey.toUpperCase() + '）' + extra + '。职责：' + duty + '。';
      persona.config.prefix = replaceOpening(persona.config.prefix, WORKER_OPENING, header, id);
      preset.config.description = clipDescription(title + '（' + mem.code + '）｜' + parentMeta.track + '条线，直属' + parentTitle + '（' + parentKey.toUpperCase() + '）：' + duty, id);
      continue;
    }
    const meta = ROLE_IDENTITIES[id];
    if (!meta || !['lead', 'legacy'].includes(meta.scope)) throw new Error('岗位身份元数据缺失：' + id);
    let duty;
    if (meta.duty) duty = meta.duty;
    else if (id === 'dc-16') throw new Error('视频制作经理缺少现行职责摘要');
    else duty = takeLegacyDuty(persona.config.prefix, id);
    const dutyLead = duty.split('。', 1)[0];
    const isManager = meta.scope === 'lead' || id === 'dc-13';
    const roleLabel = isManager ? meta.track + '条线负责人' : meta.track + '条线的专业岗位';
    const roleLabelFinal = id === 'dc-12' ? '独立复核岗位' : roleLabel;
    let header;
    if (id === 'dc-16') {
      header = '你是' + title + '（DC-16），' + roleLabelFinal + '，' + meta.reports + '。职责：' + duty;
      persona.config.prefix = replaceOpening(persona.config.prefix, WORKER_OPENING, header, id);
    } else {
      header = '你是' + title + '（' + id.toUpperCase() + '），' + roleLabelFinal + '，' + meta.reports + '。职责：' + duty;
      const old = String(persona.config.prefix).split('\n', 1)[0];
      persona.config.prefix = header + persona.config.prefix.slice(old.length);
    }
    const trackLabel = id === 'dc-12' ? '独立复核' : meta.track + '条线';
    preset.config.description = clipDescription(title + '（' + id.toUpperCase() + '）｜' + trackLabel + (meta.scope === 'legacy' ? '·历史保留预设' : '') + '：' + dutyLead, id);
  }
  if (seen.size !== Object.keys(DISPLAY_NAMES).length) throw new Error('身份统一覆盖数与显示名不一致：' + seen.size + '/' + Object.keys(DISPLAY_NAMES).length);
  for (const id of Object.keys(DISPLAY_NAMES)) if (!seen.has(id)) throw new Error('身份统一遗漏预设：' + id);
  for (const id of Object.keys(ROLE_IDENTITIES)) if (!seen.has(id)) throw new Error('身份表含未知主卡：' + id);
  return presets;
}

module.exports = { ROLE_IDENTITIES, WORKER_OPENING, applyRoleIdentities, takeLegacyDuty, replaceOpening, clipDescription };
