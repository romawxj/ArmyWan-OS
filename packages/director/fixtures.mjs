// Deterministic local fixture data for the director pipeline drills.
// Everything here is original ArmyWan text bundled in-repo: no network, no paid
// services, no upstream files copied. The knowledge cards describe the pipeline
// itself so the demo run is a self-explaining 45-second storyboard.

export const DEFAULT_SPEC = Object.freeze({
  run_id: 'rq303-drill-20270101',
  topic: '七段导演流水线：让本地内容交付可检查、可恢复',
  audience: '本地内容团队与创始人',
  pipeline_id: 'armywan-seven-stage',
  seed: 7,
  clock_start: '2027-01-01T02:30:00.000Z',
  budget_cap_usd: 0.5,
});

export const LOCAL_CARDS = Object.freeze([
  {
    id: 'lc-01',
    title: '七段顺序，一段都不能跳',
    publisher: 'ArmyWan 本地知识卡',
    url: 'local://armywan/knowledge/lc-01',
    channel: 'local-card',
    retrieved_at: '2026-12-30T00:00:00.000Z',
    valid_until: '2028-01-01T00:00:00.000Z',
    body: 'ArmyWan 导演流水线把一次内容制作拆成七个顺序阶段：research、proposal、script、scene_plan、assets、compose、qa。每个阶段都有技能说明、产物 schema 与决策日志；跳过任意阶段会被状态机拒绝。',
    facts: [
      { id: 'fact-01', text: 'ArmyWan 导演流水线把制作拆成 research 到 qa 七个顺序阶段。', confidence: 0.96 },
      { id: 'fact-02', text: '每个阶段都有技能说明、产物 schema 与决策日志，跳过任意阶段会被状态机拒绝。', confidence: 0.95 },
    ],
  },
  {
    id: 'lc-02',
    title: '先估后花：提案处的人审预算门',
    publisher: 'ArmyWan 本地知识卡',
    url: 'local://armywan/knowledge/lc-02',
    channel: 'local-card',
    retrieved_at: '2026-12-30T00:00:00.000Z',
    valid_until: '2028-01-01T00:00:00.000Z',
    body: '提案阶段先向创始人展示范围、交付物与估算成本；只有创始人明确批准，后续阶段才允许执行。预检在动工前把估算成本与预算上限比较，超限即停。',
    facts: [
      { id: 'fact-03', text: '提案阶段先给出范围、交付物与估算成本，等待创始人明确批准。', confidence: 0.94 },
      { id: 'fact-04', text: '预检会比较估算成本与预算上限，超限即停。', confidence: 0.97 },
    ],
  },
  {
    id: 'lc-03',
    title: '每一句事实都要有出处',
    publisher: 'ArmyWan 本地知识卡',
    url: 'local://armywan/knowledge/lc-03',
    channel: 'local-card',
    retrieved_at: '2026-12-30T00:00:00.000Z',
    valid_until: '2028-01-01T00:00:00.000Z',
    body: '脚本中的每一句事实陈述必须挂接 knowledge source ID；无法由来源支撑的句子必须显式标记为 hypothesis。验收时事实句引用覆盖率为 100%，缺一条即退回。',
    facts: [
      { id: 'fact-05', text: '每句事实陈述都必须挂接 knowledge source ID，撑不起来源的句子只能显式标为 hypothesis。', confidence: 0.98 },
      { id: 'fact-06', text: '验收时事实句引用覆盖率必须达到 100%，缺一条即退回。', confidence: 0.97 },
    ],
  },
  {
    id: 'lc-04',
    title: '断点续跑：哈希链与一致的产物',
    publisher: 'ArmyWan 本地知识卡',
    url: 'local://armywan/knowledge/lc-04',
    channel: 'local-card',
    retrieved_at: '2026-12-30T00:00:00.000Z',
    valid_until: '2028-01-01T00:00:00.000Z',
    body: '每个阶段完成后写 checkpoint，记录产物和决策日志的 sha256，并以上一个 checkpoint 的哈希串联成链。进程在任意阶段被杀后，从最近的 checkpoint 恢复会重放剩余阶段，且最终产物哈希一致。',
    facts: [
      { id: 'fact-07', text: '每个阶段完成后写 checkpoint，记录产物和决策日志的哈希，并链接到上一个 checkpoint。', confidence: 0.99 },
      { id: 'fact-08', text: '进程在任意阶段被杀后从最近 checkpoint 恢复，重放出的产物哈希与干净运行一致。', confidence: 0.93 },
    ],
  },
]);

export const LOCAL_HYPOTHESES = Object.freeze([
  { id: 'hyp-01', text: '在任意一步被杀后，这一步的产物哈希仍然复现得出来。', basis: '基于本地确定性处理器与冻结时钟的推断，尚未由第三方复演。' },
  { id: 'hyp-02', text: '四张本地知识卡足以支撑一段 45 秒的入门讲解。', basis: '按 8 句、每句约 5 秒的节奏估算，未做观众测试。' },
]);

/** Deep copy of the bundled local knowledge cards so callers cannot mutate the fixture. */
export function localKnowledgeCards() {
  return structuredClone(LOCAL_CARDS);
}

export function localHypotheses() {
  return structuredClone(LOCAL_HYPOTHESES);
}

/** Merge overrides into a copy of the default drill spec. */
export function demoSpec(overrides = {}) {
  return { ...DEFAULT_SPEC, ...overrides };
}
