import fs from 'node:fs';
const R = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const order = R('evidence/v5/T2/order.json');
console.log('ORDER KEYS:', Object.keys(order).join(', '));
for (const k of ['order_id','source','title','status_at_snapshot','rework_count','citation_coverage','compliance','cost','timestamps']) console.log(k, '=', JSON.stringify(order[k]).slice(0, 900));
console.log('calls:', JSON.stringify(order.calls).slice(0, 600));
console.log('roles_and_models:', JSON.stringify(order.roles_and_models).slice(0, 700));
console.log('artifact ids:', (order.artifacts||[]).map(a => `${a.id}:${a.title}:${a.bytes || a.size || ''}`).join(' | ').slice(0, 1200));
console.log('snapshot:', JSON.stringify(order.portal_snapshot_summary).slice(0, 700));

const cov = R('evidence/v5/T2/claims-coverage.json');
console.log('COVERAGE:', JSON.stringify(cov).slice(0, 900));

const man = R('evidence/v5/T2/images-manifest.json');
console.log('MANIFEST keys:', Object.keys(man).join(', '));
console.log('manifest meta:', JSON.stringify({...man, cards: (man.cards||[]).map(c => ({file:c.file||c.final||c.output, shot:c.shot||c.id||c.name, bytes:c.bytes||c.size, sha:c.sha256}))}).slice(0, 1400));
console.log('cards0:', JSON.stringify((man.cards||[])[0], null, 1).slice(0, 1200));

const cost = R('evidence/v5/T2/cost-estimate.json');
console.log('COST:', JSON.stringify(cost).slice(0, 1500));

const vid = R('evidence/v5/T2/video-generation-record.json');
console.log('VIDEO keys:', Object.keys(vid).join(', '));
console.log('VIDEO clips:', JSON.stringify((vid.clips||vid.videos||[]).map(c => ({id:c.id||c.label, taskId:c.taskId||c.task_id, model:c.model, duration:c.duration||c.seconds, resolution:c.resolution, file:c.file, bytes:c.bytes, shot:c.shot}))).slice(0, 1400));

const att = R('evidence/v5/T2/image-generation-attempts.json');
console.log('ATTEMPTS:', JSON.stringify(att).slice(0, 1600));

const vq = R('evidence/v5/T2/vision-qa.json');
console.log('VISIONQA keys:', Object.keys(vq).join(', '));
console.log('VISIONQA:', JSON.stringify({calls_count:(vq.calls||[]).length, final:vq.final||vq.final_verdict, overall:vq.overall, models:[...new Set((vq.calls||[]).map(c=>c.model))]}).slice(0, 500));

const plog = R('evidence/v5/T2/preflight-run-log.json');
console.log('PLOG keys:', Object.keys(plog).join(', '), 'runs:', (plog.runs||[]).length, JSON.stringify((plog.runs||[]).map(r => ({run:r.run||r.id, name:r.name, exit:r.exit_code, verdict:r.verdict, report:r.report_id, counts:r.counts}))).slice(0, 900));

const main = R('evidence/v5/T2/compliance/report-main.json');
console.log('MAIN:', JSON.stringify({report_id:main.report_id, evaluated_at:main.evaluated_at, verdict:main.verdict, counts:main.counts, approval:main.approval, content_hash:main.content_hash, rules_evaluated:main.rules_evaluated, findings:main.findings, limitations:main.limitations}).slice(0, 1600));

const fa = R('evidence/v5/T2/founder-acceptance.json');
console.log('FOUNDER:', JSON.stringify(fa).slice(0, 500));

console.log('files:', fs.readdirSync('deliverables/v5/T2/images').join(', '));
console.log('layout:', fs.readdirSync('deliverables/v5/T2/layout').join(', '));
console.log('evidence:', fs.readdirSync('evidence/v5/T2').join(', '));
