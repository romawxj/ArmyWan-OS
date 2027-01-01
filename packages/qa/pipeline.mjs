// RQ-304 dual-gate orchestrator: pre-compose structural gate first (render is
// only allowed after it passes), then post-render media gate. Produces the
// verdict (PASS / CONDITIONAL_PASS / FAIL), the auto-return ticket for FAIL,
// and an append-only decision log entry.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { resolveQaPolicyContext } from './policy.mjs';
import { runPreComposeGate } from './pre-compose.mjs';
import { runPostRenderGate } from './post-render.mjs';
import { appendDecisionLog, createDecisionLogEntry, createQaReturnTicket } from './decision-log.mjs';

export function writeQaReport(reportPath, report) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return reportPath;
}

export function runQaPipeline(options = {}) {
  const t0 = performance.now();
  const nowFn = options.now ?? (() => new Date());
  const { policy, meta } = resolveQaPolicyContext(options.policy, options.policyMeta);
  const verdicts = policy.verdicts;
  const plan = options.plan;
  const deliverableId = typeof plan?.deliverable_id === 'string' && plan.deliverable_id.length > 0 ? plan.deliverable_id : 'unknown';
  const attempt = Number.isInteger(options.attempt) && options.attempt > 0 ? options.attempt : 1;

  // ---- gate 1: pre-compose (blocks rendering) ------------------------------
  const pre = runPreComposeGate(plan, { policy, policyMeta: meta, assetRoot: options.assetRoot, now: nowFn });
  let post = null;
  let videoPath = options.video_path ?? null;
  let videoLabel = options.video_label ?? null;
  let renderCalled = false;
  let renderBlocked = false;

  if (pre.conclusion === verdicts.fail) {
    renderBlocked = true;
  } else {
    if (!videoPath && typeof options.render === 'function') {
      renderCalled = true;
      const rendered = options.render({ plan, attempt });
      if (typeof rendered === 'string') videoPath = rendered;
      else if (rendered && typeof rendered.video_path === 'string') {
        videoPath = rendered.video_path;
        if (typeof rendered.video_label === 'string') videoLabel = rendered.video_label;
      }
    }
    if (!videoPath) {
      const err = new Error('QA pipeline: pre-compose passed but no rendered video path was supplied (or returned by render())');
      err.code = 'QA_ARTIFACT_REQUIRED';
      throw err;
    }
    // ---- gate 2: post-render media gate -----------------------------------
    post = runPostRenderGate({
      video_path: videoPath,
      video_label: videoLabel ?? undefined,
      plan,
      subtitles: options.subtitles ?? plan?.subtitles,
      policy,
      policyMeta: meta,
      framesDir: options.framesDir,
      framesLabel: options.framesLabel,
      now: nowFn,
    });
  }

  let conclusion;
  if (pre.conclusion === verdicts.fail || post?.conclusion === verdicts.fail) conclusion = verdicts.fail;
  else if (post?.conclusion === verdicts.conditional) conclusion = verdicts.conditional;
  else conclusion = verdicts.pass;

  const warnings = post?.warnings ?? [];
  const failedGates = [];
  if (pre.conclusion === verdicts.fail) failedGates.push('pre_compose');
  if (post?.conclusion === verdicts.fail) failedGates.push('post_render');

  const report = {
    schema: 'armywan.qa-report.v1',
    report_id: `QA-${deliverableId}-a${attempt}`,
    quest: 'RQ-304',
    deliverable_id: deliverableId,
    title: typeof plan?.title === 'string' ? plan.title : null,
    order_id: typeof plan?.order_id === 'string' ? plan.order_id : null,
    generated_at: nowFn().toISOString(),
    attempt,
    conclusion,
    gates: { pre_compose: pre, post_render: post },
    failed_gates: failedGates,
    render: {
      called: renderCalled,
      blocked_by_pre_compose: renderBlocked,
      video_path_label: post?.video?.path ?? videoLabel ?? null,
      video_sha256: post?.video?.sha256 ?? null,
    },
    frame_evidence: post ? { frames_dir: post.frames.frames_dir, sample_count: post.frames.sample_count, extracted: post.frames.extracted } : null,
    warnings,
    conditions: conclusion === verdicts.fail ? [] : warnings.map((w) => w.message),
    return_ticket: null,
    decision_log_entry: null,
    policy: meta,
    elapsed_ms: 0,
  };

  const ticket = createQaReturnTicket({ report, policy, policyMeta: meta, attempt, now: nowFn() });
  report.return_ticket = ticket;
  const entry = createDecisionLogEntry(report, ticket, { now: nowFn() });
  report.decision_log_entry = entry;
  if (options.decisionLogPath) {
    appendDecisionLog(options.decisionLogPath, entry);
    report.decision_log = options.decisionLogLabel ?? null;
  }
  report.elapsed_ms = Math.round((performance.now() - t0) * 100) / 100;
  return report;
}
