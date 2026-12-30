/**
 * 岗位身份冒烟：校验生成的 35 套预设使用正式岗位名、清楚的职责和直属关系。
 * 只读 presets.js；不写仓库或运行态。
 *   node corps/plugin/scripts/role-identity-smoke.cjs
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { DISPLAY_NAMES, LEGACY_ALIASES } = require('./role-display-names.cjs');
const { ROLE_IDENTITIES } = require('./role-identities.cjs');

(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '..', 'presets.js')).href);
  const presets = mod.CORPS_PRESETS;
  assert.equal(presets.length, 35, '预设总数应为 35');
  const ids = new Set(presets.map(p => p.config.id));
  for (const id of Object.keys(DISPLAY_NAMES)) assert.ok(ids.has(id), '缺预设 ' + id);
  for (const id of Object.keys(ROLE_IDENTITIES)) assert.ok(ids.has(id), '身份表含未知预设 ' + id);

  const personaOf = p => p.config.plugins.find(r => r.id === 'persona')?.config?.prefix || '';
  for (const p of presets) {
    const id = p.config.id;
    const per = personaOf(p);
    assert.equal(p.config.name, /^dc-/.test(id) ? DISPLAY_NAMES[id] + '（' + id.toUpperCase() + '）' : DISPLAY_NAMES[id], '显示名漂移：' + id);
    assert.ok(typeof p.config.description === 'string' && p.config.description.length > 8 && p.config.description.length <= 200, '描述缺失或超长：' + id);
    assert.ok(per.length > 100, 'persona 缺失：' + id);
    const text = [p.config.name, p.config.description, per].join('\n');
    for (const oldName of Object.keys(LEGACY_ALIASES)) assert.ok(!text.includes(oldName), '运行态仍含旧文学名 ' + oldName + '：' + id);
    for (const stale of ['内部代号', '制度在册成员', '当前管线待部署', '按岗位手册履职', '名字位写名字', '职能描述，非名字']) assert.ok(!text.includes(stale), '运行态仍含旧口径「' + stale + '」：' + id);
    assert.ok(!/[。！？]。。|。\s*。/.test(per.slice(0, 260)), 'persona 开头标点重复：' + id);
  }

  const byId = new Map(presets.map(p => [p.config.id, p]));
  const head = id => personaOf(byId.get(id)).split('\n', 1)[0];
  const desc = id => byId.get(id).config.description;
  for (const [id, meta] of Object.entries(ROLE_IDENTITIES)) {
    assert.match(head(id), new RegExp('^你是' + DISPLAY_NAMES[id] + '（' + id.toUpperCase() + '）'), '主卡开场称谓不符：' + id);
    assert.ok(head(id).includes(meta.reports), '主卡汇报关系缺失：' + id);
    if (meta.scope === 'legacy') { assert.match(desc(id), /历史保留预设/); assert.match(head(id), /未列入现行岗位激活名单/); }
    else assert.ok(!desc(id).includes('历史保留预设'), '现行岗误标历史：' + id);
  }
  assert.match(head('dc-16'), /^你是视频制作经理（DC-16），视频制作条线负责人，向创始人送签并汇报。职责：统筹抱枕 15 秒主镜头/);
  assert.ok(!head('dc-01').includes('历史保留预设'));
  assert.ok(desc('ai-steward').includes('只调度，不生产、不判验收、不接管员工'));
  const generic = personaOf(byId.get('digital-worker'));
  assert.ok(generic.startsWith('你是数字军团通用「数字员工」执行模板。'));
  assert.ok(!generic.startsWith('你是数字军团中的一名「数字员工」'));

  const memberExpect = {
    'dc-01-01': ['人力', 'DC-01'], 'dc-02-01': ['产品经理', 'DC-02'], 'dc-02-02': ['产品经理', 'DC-02'],
    'dc-04-01': ['市场经理', 'DC-04'], 'dc-04-02': ['市场经理', 'DC-04'], 'dc-11': ['市场经理', 'DC-04'],
    'dc-06-01': ['电商运营经理', 'DC-06'], 'dc-06-02': ['电商运营经理', 'DC-06'], 'dc-06-03': ['电商运营经理', 'DC-06'], 'dc-06-04': ['电商运营经理', 'DC-06'],
    'dc-10-01': ['研发经理', 'DC-10'], 'dc-10-02': ['研发经理', 'DC-10'], 'dc-10-03': ['研发经理', 'DC-10'],
    'dc-16-01': ['视频制作经理', 'DC-16'], 'dc-16-02': ['视频制作经理', 'DC-16'], 'dc-16-03': ['视频制作经理', 'DC-16'], 'dc-16-04': ['视频制作经理', 'DC-16'],
  };
  assert.equal(Object.keys(memberExpect).length, 17);
  for (const [id, [parentName, parentCode]] of Object.entries(memberExpect)) {
    const first = head(id);
    assert.ok(first.startsWith('你是' + DISPLAY_NAMES[id] + '（' + id.toUpperCase() + '），'), '成员开场称谓不符：' + id);
    assert.ok(first.includes('专业成员，直接上级为' + parentName + '（' + parentCode + '）'), '成员直属上级不符：' + id);
    assert.ok(first.includes('。职责：') && first.endsWith('。') && !first.includes('。。'), '成员职责句式不符：' + id);
    assert.ok(!first.includes('我的AI管家') && !first.includes('数字员工'), '成员仍是通用员工身份：' + id);
  }
  assert.match(head('dc-01-01'), /PXF 评审单由管家按单派工，只评审不生产/);
  assert.match(desc('dc-10-02'), /平台执行——按 RA 单在隔离登录态下执行浏览器操作，不碰账号与密码/);
  assert.ok(!desc('dc-16').includes('待部署') && head('dc-16').includes('视频编导、视觉制作、声音字幕、成片质检'));
  console.log('✓ 岗位身份冒烟通过：35 个名称与预设、16 个主卡身份、17 个成员归属、0 处旧称谓/兜底职责');
})().catch(err => { console.error(err); process.exit(1); });
