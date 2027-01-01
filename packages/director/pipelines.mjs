// Pipeline selection (adapted from OpenMontage pipeline_loader.py): a registry of
// candidate pipelines; only `status: "available"` can be chosen, and the choice
// itself is recorded as a decision with the rejected candidates as alternatives.

import { DirectorError, ERROR_CODES } from './errors.mjs';
import { loadPipelineRegistry } from './tools.mjs';

export function listPipelines(registry = loadPipelineRegistry()) {
  return registry.pipelines.map((pipeline) => ({
    id: pipeline.id,
    version: pipeline.version,
    status: pipeline.status,
    title: pipeline.title,
    is_default: pipeline.is_default === true,
    available: pipeline.status === 'available',
    reason: pipeline.not_selectable_reason ?? null,
  }));
}

export function getPipeline(registry, pipelineId) {
  return registry.pipelines.find((pipeline) => pipeline.id === pipelineId) ?? null;
}

export function defaultPipeline(registry = loadPipelineRegistry()) {
  return registry.pipelines.find((pipeline) => pipeline.is_default === true && pipeline.status === 'available')
    ?? registry.pipelines.find((pipeline) => pipeline.status === 'available')
    ?? null;
}

/**
 * Select a pipeline by id. Unknown ids raise PIPELINE_UNKNOWN; planned/unavailable
 * pipelines raise PIPELINE_NOT_AVAILABLE with the registry's reason.
 */
export function selectPipeline(pipelineId, registry = loadPipelineRegistry()) {
  const pipeline = getPipeline(registry, pipelineId);
  if (!pipeline) {
    throw new DirectorError(ERROR_CODES.PIPELINE_UNKNOWN, `pipeline "${pipelineId}" is not registered`, {
      pipeline_id: pipelineId,
      registered: registry.pipelines.map((entry) => entry.id),
    });
  }
  if (pipeline.status !== 'available') {
    throw new DirectorError(
      ERROR_CODES.PIPELINE_NOT_AVAILABLE,
      `pipeline "${pipelineId}" is ${pipeline.status}: ${pipeline.not_selectable_reason ?? 'not selectable'}`,
      { pipeline_id: pipelineId, status: pipeline.status, reason: pipeline.not_selectable_reason ?? null },
    );
  }
  return pipeline;
}

/**
 * Build the pipeline-selection decision entry: chosen pipeline plus every other
 * registered candidate as a considered alternative (with why it was rejected).
 * Deterministic: timestamps come from `timestamp`, ids from stable ordering.
 */
export function pipelineSelectionDecision({ registry, pipelineId, timestamp, rationale = undefined }) {
  const selected = selectPipeline(pipelineId, registry);
  const alternatives = registry.pipelines.map((pipeline) => {
    if (pipeline.id === selected.id) {
      return {
        id: pipeline.id,
        label: `${pipeline.title} (${pipeline.version})`,
        summary: `已选：${pipeline.status}，${pipeline.scene_count} 场景 / ${pipeline.target_duration_s}s 目标，预算上限 $${pipeline.budget_cap_usd}。`,
      };
    }
    return {
      id: pipeline.id,
      label: `${pipeline.title} (${pipeline.version})`,
      summary: pipeline.status === 'available'
        ? `可用但非本次默认：${pipeline.scene_count} 场景 / ${pipeline.target_duration_s}s，适配${pipeline.title}。`
        : `未选：状态 ${pipeline.status}；${pipeline.not_selectable_reason ?? '尚不可用'}。`,
    };
  });
  return {
    id: `dec-pipeline-${String(registry.registry_version.split('.')[0] || '1').padStart(2, '0')}`,
    stage: 'research',
    subject: '选择本次运行的流水线',
    alternatives,
    selected: selected.id,
    confidence: 0.9,
    rationale: rationale
      ?? `仅状态 available 的流水线可被执行；${selected.id} 是默认本地剖面，七段齐全、零付费零外呼，其余候选或未就绪或不适配本次范围。`,
    cost: { usd: 0, kind: 'free_local', note: 'registry lookup, no tool call' },
    timestamp,
  };
}
