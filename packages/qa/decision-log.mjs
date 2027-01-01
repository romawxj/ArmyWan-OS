// RQ-304 FAIL auto-return tickets + append-only QA decision log (JSONL).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Build the machine-readable return ticket for a FAIL report. The target stage
// is the earliest stage in policy.stages among all failing violations, so the
// deliverable is sent back to where the root cause sits (e.g. scene_plan
// before compose) and must re-run the whole dual gate from there.
export function createQaReturnTicket({ report, policy, policyMeta, attempt = report?.attempt ?? 1, now = new Date() } = {}) {
  if (!report || !report.gates) throw new TypeError('createQaReturnTicket requires a QA report');
  if (report.conclusion !== policy.verdicts.fail) return null;
  const preViolations = report.gates.pre_compose?.violations ?? [];
  const postViolations = report.gates.post_render?.violations ?? [];
  const reasons = [
    ...preViolations.map((v) => ({ gate: 'pre_compose', ...v })),
    ...postViolations.map((v) => ({ gate: 'post_render', ...v })),
  ];
  const stages = Array.isArray(policy.stages) ? policy.stages : [];
  let targetStage = null;
  let targetIndex = Number.POSITIVE_INFINITY;
  for (const reason of reasons) {
    const idx = stages.indexOf(reason.return_stage);
    if (idx >= 0 && idx < targetIndex) {
      targetIndex = idx;
      targetStage = reason.return_stage;
    }
  }
  if (!targetStage) targetStage = reasons[0]?.return_stage ?? 'compose';
  return {
    schema: 'armywan.qa-return-ticket.v1',
    quest: 'RQ-304',
    ticket_id: `RET-${report.deliverable_id}-a${attempt}`,
    report_id: report.report_id,
    deliverable_id: report.deliverable_id,
    created_at: now.toISOString(),
    conclusion: report.conclusion,
    auto_return: true,
    target_stage: targetStage,
    reason_codes: [...new Set(reasons.map((r) => r.code))],
    reasons,
    failed_gates: [...(report.failed_gates ?? [])],
    policy: policyMeta ?? report.policy,
    status: 'open',
  };
}

export function createDecisionLogEntry(report, ticket, { now = new Date() } = {}) {
  const conclusion = report.conclusion;
  const action = conclusion === 'FAIL' ? 'FAIL_AUTO_RETURN' : conclusion === 'CONDITIONAL_PASS' ? 'CONDITIONAL_PASS' : 'PASS';
  return {
    schema: 'armywan.qa-decision.v1',
    quest: 'RQ-304',
    ts: now.toISOString(),
    actor: 'qa-gate',
    action,
    report_id: report.report_id,
    deliverable_id: report.deliverable_id,
    attempt: report.attempt ?? 1,
    conclusion,
    target_stage: ticket ? ticket.target_stage : null,
    reason_codes: ticket ? [...ticket.reason_codes] : [],
    ticket_id: ticket ? ticket.ticket_id : null,
    failed_gates: [...(report.failed_gates ?? [])],
    conditions: [...(report.conditions ?? [])],
    gates: {
      pre_compose: report.gates.pre_compose?.conclusion ?? null,
      post_render: report.gates.post_render?.conclusion ?? 'NOT_RUN',
    },
    policy: report.policy,
  };
}

export function appendDecisionLog(logPath, entry) {
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

export function readDecisionLog(logPath) {
  if (!existsSync(logPath)) return [];
  return readFileSync(logPath, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}
