import fs from 'node:fs';
const file = process.argv[2] || 'evidence/v5/T2/ledger-check-final.json';
const j = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
console.log('generatedAt', j.generatedAt, 'ok', j.ok);
const t2 = j.orders?.T2 || {};
console.log('orders.T2:', JSON.stringify({
  found: t2.found, orderId: t2.orderId, source: t2.source, sourceOk: t2.sourceOk, qaOk: t2.qaOk, artifactsOk: t2.artifactsOk,
  citationOk: t2.citationOk, provenanceOk: t2.provenanceOk, realPass: t2.realPass, reworkCount: t2.reworkCount,
  blockers: t2.blockers, gaps: t2.gaps, timing: t2.timing && { totalMin: t2.timing.totalMin, draftMin: t2.timing.draftMin },
  artifacts: t2.artifacts, founder: t2.founder && { status: t2.founder.status, signed: t2.founder.signed, forged: t2.founder.forged, pendingGates: t2.founder.pendingGates },
}, null, 1));
console.log('phase3:', JSON.stringify(j.phases?.phase3 || null).slice(0, 500));
console.log('gaps T2:', JSON.stringify((j.gaps || []).filter((g) => String(g.message || '').includes('T2') || String(g.path || '').includes('T2')), null, 1));
console.log('violations:', JSON.stringify((j.violations || []).filter((v) => JSON.stringify(v).includes('T2')), null, 1).slice(0, 800));
