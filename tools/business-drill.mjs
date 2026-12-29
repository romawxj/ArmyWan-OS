#!/usr/bin/env node
/** Controlled local business drill. No network, no paid call, no customer data, no external publication. */
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseYamlFile, ROOT } from './generate-registries.mjs';
import { Ledger } from '../core/ledger.mjs';
import { issueApproval } from '../core/issuer.mjs';
import { publicKeyId } from '../core/approvals.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const out = resolve(ROOT, arg('--out', 'evidence/audits/AUD-20261229-01/business-drill'));
if (!out.startsWith(ROOT)) throw new Error('drill output must stay inside the new repository root');
mkdirSync(out, { recursive: true });
for (const f of ['drill.sqlite', 'drill.sqlite-wal', 'drill.sqlite-shm']) { if (existsSync(resolve(out, f))) rmSync(resolve(out, f)); }
const policy = parseYamlFile('governance/registries/approval-matrix.yaml');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const ledger = new Ledger({ dbPath: resolve(out, 'drill.sqlite'), publicKey, approvalPolicy: policy });
const started = new Date().toISOString();
const id = 'aw-drill-20261229-01';
const title = '内部业务演练：智能睡眠抱枕内容计划（非真实生产）';
const brief = '我想做一个智能睡眠抱枕的视频，重点是让消费者产生共鸣并愿意传播。';
const opportunities = ['睡前放松仪式','夜里易醒的第二天','共同睡眠被打断','送给长期失眠的人','柔和的触感联想','安静的产品演示','换季收纳场景','起床后的精神状态','用真实故事解释产品事实'];
const directions = [{ id: 'd1', text: '从“夜里睡不好、白天没精神”的真实共鸣切入，克制叙事，不承诺治疗。' }, { id: 'd2', text: '从产品事实和结构拆解切入。' }, { id: 'd3', text: '从清晨状态变化对比切入。' }];
const questions = ['你更想打动“自己睡不好”的人，还是“想送给伴侣”的人？', '你希望这支片更偏“情绪共鸣”还是“产品解释”？'];
ledger.createCase({ id, title, brief });
ledger.beginExploration(id);
ledger.registerExploration(id, { opportunities, directions, recommendation: 'd1' });
ledger.converge(id);
let n = 0;
const ttl = 900;
const sign = (action, subject, approver) => issueApproval(privateKey, { id: `AR-DRILL-${String(++n).padStart(3, '0')}`, action, subject, scope: id, approver, issuedAt: new Date(), ttlSeconds: ttl });
// Before explicit founder lock, the only possible state is converging; no production transition exists.
const preLock = { phase: ledger.getCase(id).phase, production_dispatched: 0 };
const dirSubject = { purpose: 'direction-lock', case_id: id, direction_id: 'd1', title };
ledger.lockDirection(id, { directionId: 'd1', token: sign('business.lock_direction', dirSubject, 'founder') });
const revision = 'v1';
const subject = { case_id: id, direction_id: 'd1', title, revision };
ledger.recordBaseline(id, { revision, token: sign('business.baseline', { purpose: 'baseline', ...subject }, 'founder') });
const beforeGates = ledger.getCase(id).phase;
const tokens = {
  'business.g1': sign('business.g1', subject, 'founder'),
  'business.g2': sign('business.g2', subject, 'founder'),
  'review.pxf': sign('review.pxf', subject, 'dc-01-01'),
  'review.dc12': sign('review.dc12', subject, 'dc-12'),
  'production.dispatch': sign('production.dispatch', subject, 'founder'),
};
const dispatched = ledger.dispatch(id, { tokens, subject });
ledger.closeCase(id, { reason: 'internal-drill-only' });
const audit = ledger.verifyAudit();
const integrity = ledger.integrity();
const summary = ledger.approvalSummary();
const exportedEvents = ledger.auditEvents();
ledger.close();
const result = {
  schema: 'armywan.business-drill.v1', kind: 'internal_drill_only', real_customer_data: false,
  paid_call_executed: false, external_publication: false, delivery_state: 'internal_not_released',
  started_at: started, finished_at: new Date().toISOString(), case_id: id, verbatim_brief: brief,
  output: { title, opportunities_count: opportunities.length, directions_count: directions.length, recommendation: 'd1', key_questions_count: questions.length, key_questions: questions },
  pre_lock: preLock, phase_before_gate: beforeGates, dispatch: dispatched, phase_final: 'closed', approval_summary: summary, audit, sqlite_integrity: integrity.sqlite, public_key_id: publicKeyId(publicKey),
  claims: { pxf_is_commercial_approval: false, dc12_is_founder_release: false, internal_drill_is_commercial_success: false, production_publication_is_approved: false },
};
writeFileSync(resolve(out, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
writeFileSync(resolve(out, 'audit-events.json'), JSON.stringify(ledgerAuditLike(out), null, 2) + '\n', 'utf8');
console.log(JSON.stringify({ ok: true, out: '14-business-drill/result.json', phase: result.phase_final, gates: dispatched.gatesConsumed.length, audit: audit.count }));

function ledgerAuditLike() {
  // Read the audit trail with a separate read-only query before closing would require keeping the
  // handle open; write the compact exported event list captured just before close instead.
  return { schema: 'armywan.business-drill.audit.v2', event_count: audit.count, head: audit.head, verified: audit.valid, events: exportedEvents };
}
