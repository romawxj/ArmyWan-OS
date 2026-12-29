import { generateKeyPairSync } from 'node:crypto';
import { parseYamlFile, ROOT } from '../tools/generate-registries.mjs';
import { Ledger } from '../core/ledger.mjs';
import { issueApproval } from '../core/issuer.mjs';
import { resolve } from 'node:path';

export function fixture({ dbPath = ':memory:' } = {}) {
  const policy = parseYamlFile('governance/registries/approval-matrix.yaml');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  let clock = Date.parse('2026-12-29T13:00:00.000Z');
  let n = 0;
  const ledger = new Ledger({ dbPath, publicKey, approvalPolicy: policy, now: () => new Date(clock) });
  const signer = (action, subject, scope, overrides = {}) => issueApproval(privateKey, {
    id: `AR-${String(++n).padStart(4, '0')}`, action, subject, scope,
    approver: { 'business.lock_direction': 'founder', 'business.baseline': 'founder', 'business.g1': 'founder', 'business.g2': 'founder', 'review.pxf': 'dc-01-01', 'review.dc12': 'dc-12', 'production.dispatch': 'founder' }[action] ?? 'founder',
    issuedAt: new Date(clock), ttlSeconds: 900, ...overrides,
  });
  const seedExploring = (id = 'aw-20261229-01', title = '内部演练：智能睡眠抱枕内容计划') => {
    ledger.createCase({ id, title, brief: '我想做一个智能睡眠抱枕的视频，重点是让消费者产生共鸣并愿意传播。' });
    ledger.beginExploration(id);
    const opportunities = ['睡前放松', '夜里易醒', '早晨精神', '礼物场景', '共同睡眠', '换季收纳', '静音触感', '情绪陪伴', '内容科普'];
    const directions = [{ id: 'd1', text: '深夜失眠共鸣叙事' }, { id: 'd2', text: '产品事实拆解' }, { id: 'd3', text: '起床后精神状态对比' }];
    ledger.registerExploration(id, { opportunities, directions, recommendation: 'd1' });
    ledger.converge(id);
    return { id, title, directionId: 'd1', directionSubject: { purpose: 'direction-lock', case_id: id, direction_id: 'd1', title } };
  };
  return { ledger, privateKey, publicKey, signer, tick(ms) { clock += ms; }, now() { return new Date(clock); }, seedExploring, root: ROOT, policy };
}

export function lockAndBaseline(fx) {
  const c = fx.seedExploring();
  const { id, title, directionId, directionSubject } = c;
  fx.ledger.lockDirection(id, { directionId, token: fx.signer('business.lock_direction', directionSubject, id) });
  const revision = 'v1';
  const subject = { case_id: id, direction_id: directionId, title, revision };
  fx.ledger.recordBaseline(id, { revision, token: fx.signer('business.baseline', { purpose: 'baseline', ...subject }, id) });
  return { ...c, revision, subject };
}

export function gateTokens(fx, subject, scope) {
  return {
    'business.g1': fx.signer('business.g1', subject, scope),
    'business.g2': fx.signer('business.g2', subject, scope),
    'review.pxf': fx.signer('review.pxf', subject, scope),
    'review.dc12': fx.signer('review.dc12', subject, scope),
    'production.dispatch': fx.signer('production.dispatch', subject, scope),
  };
}

export function expectCode(fn, code) {
  let error;
  try { fn(); } catch (e) { error = e; }
  if (!error) throw new Error(`expected ${code}, but no error was thrown`);
  if (error.code !== code) throw new Error(`expected ${code}, got ${error.code}: ${error.message}`);
  return error;
}
