#!/usr/bin/env node
import { buildDemoDelivery } from '../apps/steward/demo-delivery.mjs';

try {
  const result = await buildDemoDelivery();
  const evidence = result.evidence;
  console.log(JSON.stringify({
    ok: true,
    packageDir: result.packageDir,
    manifest: evidence.manifest,
    audit: evidence.audit,
    offline: evidence.offline,
    performance: {
      total_wall_ms: evidence.performance.total_wall_ms,
      node_span_ms: evidence.performance.node_span_ms,
      duration_sum_ms: evidence.performance.duration_sum_ms,
      node_count: evidence.performance.node_durations.length,
      paid_calls: evidence.performance.paid_calls,
      model_cost_micros: evidence.performance.model_cost_micros,
    },
    assertions: evidence.assertions,
  }, null, 2));
} catch (error) {
  console.error('BUILD_DEMO_DELIVERY_FAILED', error?.stack ?? error);
  process.exitCode = 1;
}
