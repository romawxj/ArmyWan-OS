#!/usr/bin/env node
// Re-run the real shot-library storyboard selector for T1 and persist its output.
// Usage: node evidence/v5/T1/build/plan-storyboard.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLibrary, planStoryboard } from '../../../../packages/shot-library/index.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'storyboard.plan.json');
const LIB_DIR = join(HERE, '..', '..', '..', '..', 'skills', 'pipelines', 'shot-library');
const IDEA = '月光睡眠抱枕 Moonlit Hug：给熬夜刷手机的人，一个放下手机、抱一会儿的夜间仪式。15 秒竖屏产品短视频（假设产品草案，真实产品数据包缺失）。';

const library = loadLibrary({ root: LIB_DIR });
const plan = planStoryboard(library, IDEA, { mode: 'autonomous' });
const slim = {
  schema: plan.schema,
  generated_by: 'packages/shot-library planStoryboard(library, idea, {mode:"autonomous"})',
  idea: plan.idea,
  mode: plan.mode,
  mode_label: plan.mode_label,
  decision_authority: plan.decision_authority,
  status: plan.status,
  production_allowed: plan.production_allowed,
  storyboard_shots: plan.storyboard_shots,
  all_library_hits: plan.all_library_hits,
  library_hits: plan.library_hits,
  self_created_shots: plan.self_created_shots,
  total_seconds: plan.total_seconds,
  total_frames: plan.total_frames,
  timing_note: plan.timing_note,
  shots: plan.shots.map((s) => ({
    index: s.index,
    purpose: s.purpose,
    content_type: s.content_type,
    content_type_label: s.content_type_label,
    energy_target: s.energy_target,
    energy: s.energy,
    proposed_seconds: s.proposed_seconds,
    proposed_frames: s.proposed_frames,
    note: s.note,
    card: s.card,
    style_key: s.style_key,
    decision: s.decision,
    library_file: s.selection?.selected?.file ?? null,
    sample_url: s.sample_url,
    reference_paths: s.selection?.selected?.reference_implementation?.paths ?? [],
  })),
  library_sources: plan.library_sources,
  energy_curve: plan.energy_curve,
  decision_log: plan.decision_log,
  generated_at: new Date().toISOString(),
  t1_adaptation_note: '卡片由 shot-library 真实选出（6/6 命中）。T1 在 15.0s 约束下把每镜建议时长等比/微调到 2.5/2.0/2.25/2.5/2.75/3.0s；落地为 1080x1920@24fps 实拍感 AI 生成素材 + 程序化动效字/图表，未逐帧复刻卡片参考实现（见 deliverables/v5/T1/03_storyboard.md 的用法与偏差）。',
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(slim, null, 2) + '\n', 'utf8');
process.stdout.write(JSON.stringify({
  out: OUT,
  library_hits: slim.library_hits,
  total_seconds: slim.total_seconds,
  cards: slim.shots.map((s) => `${s.index}:${s.card}@${s.proposed_seconds}s`),
}, null, 2) + '\n');
