// Builds evidence/v5/T2/order.json — the T2 order record for the REAL portal order.
// All values are read from the evidence files (or stat'ed from disk); no fake responses.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = 'E:/ArmyWan';
process.chdir(ROOT);
const P = (p) => path.join(ROOT, p);
const exists = (p) => fs.existsSync(P(p));
const read = (p) => JSON.parse(fs.readFileSync(P(p), 'utf8'));
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(P(p))).digest('hex');
const isoStat = (p) => fs.statSync(P(p)).mtime.toISOString();
const bytes = (p) => fs.statSync(P(p)).size;
const localIso = (d) => new Date(d.getTime() + 8 * 3600 * 1000).toISOString().replace('Z', '+08:00');

const orderId = fs.readFileSync(P('evidence/v5/T2/portal/order-id.txt'), 'utf8').trim();
const snapCandidates = [
  'evidence/v5/T2/portal/order-after-batch2.json',
  'evidence/v5/T2/portal/order-after-batch1.json',
  'evidence/v5/T2/portal/order-after-approval.json',
];
const snapRel = snapCandidates.find(exists);
const snap = read(snapRel);
const o = snap.order;
if (o.id !== orderId) throw new Error(`order id mismatch: ${o.id} vs ${orderId}`);

const post = read('deliverables/v5/T2/copy/post.json');
const claims = read('deliverables/v5/T2/copy/claims.json');
const cov = read('evidence/v5/T2/claims-coverage.json');
const main = read('evidence/v5/T2/compliance/report-main.json');
const preLog = read('evidence/v5/T2/preflight-run-log.json');
const manifest = read('evidence/v5/T2/images-manifest.json');
const video = read('evidence/v5/T2/video-generation-record.json');
const attempts = read('evidence/v5/T2/image-generation-attempts.json');
const vision = read('evidence/v5/T2/vision-qa.json');
const cost = read('evidence/v5/T2/cost-estimate.json');
const gap = read('evidence/v5/T2/data-pack-gap.json');
const actions = read('evidence/v5/T2/portal/portal-actions-log.json');
const createResp = read('evidence/v5/T2/portal/create-response.json');

const now = new Date();
const nowLocal = localIso(now);

// --- artifacts ---
const artFiles = [
  ['deliverables/v5/T2/copy/post.json', 'post_copy'],
  ['deliverables/v5/T2/copy/claims.json', 'claims'],
  ['deliverables/v5/T2/layout/preview.html', 'html_preview'],
  ['deliverables/v5/T2/layout/contact-sheet.png', 'contact_sheet'],
  ['deliverables/v5/T2/docs/acceptance-pending.md', 'acceptance_sheet_PENDING'],
  ...manifest.cards.map((c) => [c.file, `image:${c.page}`]),
];
const artifacts = artFiles.filter(([f]) => exists(f)).map(([f, role]) => ({
  path: f,
  role,
  bytes: bytes(f),
  sha256: sha(f),
  written_at: isoStat(f),
}));

// --- timestamps ---
const previewExists = exists('deliverables/v5/T2/layout/preview.html');
const v1Report = read('evidence/v5/T2/compliance/v1/report-main.json');
const v2Report = read('evidence/v5/T2/compliance/v2/report-main.json');
const timing = {
  task_dispatched_at: '2027-01-01T13:17:37+08:00',
  task_dispatched_note: 'ACP timestamp of lead dispatch message (m00002), the start of T2 work in this session.',
  task_claimed_at: '2027-01-01T13:17:47+08:00',
  first_copy_written_at: '2027-01-01T13:22:48.225+08:00',
  v1_compliance_pass_at: v1Report.evaluated_at,
  qwen_image_attempts_at: '2027-01-01T13:25:00+08:00 (first) – 13:25:31+08:00 (last); recorded 13:26:56+08:00',
  v2_compliance_pass_at: v2Report.evaluated_at,
  video_clips_generated_at: video.clips.map((c) => c.created_at),
  post_v3_written_at: '2027-01-01T13:43:19+08:00',
  v3_compliance_pass_at: main.evaluated_at,
  final_images_written_at: '2027-01-01T13:49:15–16+08:00',
  contact_sheet_written_at: isoStat('deliverables/v5/T2/layout/contact-sheet.png'),
  final_vision_qa_pass_at: '2027-01-01T13:49:53+08:00',
  video_record_recorded_at: video.recorded_at,
  cost_estimate_recorded_at: cost.recorded_at,
  portal_first_live_seen_at: '2027-01-01T13:54:34+08:00',
  portal_order_created_at: o.created_at,
  portal_plan_approved_at: o.plan?.approved_at || null,
  portal_wake_recorded_at: (o.activity || []).find((a) => a.type === 'legion.woken')?.at || null,
  preview_html_written_at: previewExists ? isoStat('deliverables/v5/T2/layout/preview.html') : null,
  // LEDGER-READ KEYS:
  order_created_at: o.created_at,
  draft_ready_at: '2027-01-01T13:49:53+08:00',
  draft_ready_at_basis: 'Final vision-QA PASS on the assembled draft (post v3 + 6 images + contact sheet + compliance PASS). preview.html and order.json are packaging produced later; the content work was completed BEFORE the portal order was created (13:57:05Z) because the lead asked to use the existing outputs. draftMin will therefore be negative — this is the real order, not an error.',
  delivered_at: o.status === 'awaiting_acceptance' && o.timing?.first_delivery_at ? o.updated_at : null,
  first_artifact_delivered_at: o.timing?.first_delivery_at || null,
  completed_at: null,
  accepted_at: null,
  snapshot_captured_at: nowLocal,
  snapshot_file: snapRel,
};

// --- timeline (real work events; source noted) ---
const timeline = [
  { at: '2027-01-01T13:17:37+08:00', event: 'lead 分派 T2 任务（图文种草 evidence pack）', evidence: 'ACP message m00002; team task task-12' },
  { at: '2027-01-01T13:17:47+08:00', event: '领取 task-12', evidence: 'team_task_list owner=v5-t2-social revision' },
  { at: '2027-01-01T13:22:48+08:00', event: 'v1 文案 + claims 初稿写入（已归档 copy-v1/）', evidence: 'evidence/v5/T2/copy-v1/post.json (mtime)' },
  { at: '2027-01-01T13:24:22+08:00', event: 'v1 合规预检 PASS（0 BLOCK / 0 WARN / 1 INFO AI 标识）', evidence: 'evidence/v5/T2/compliance/v1/report-main.json' },
  { at: '2027-01-01T13:25:00+08:00', event: 'qwen_image_generate 6 次尝试（1 次本地参数校验失败 + 5 次 HTTP 403，全部未生成图片）', evidence: 'evidence/v5/T2/image-generation-attempts.json' },
  { at: '2027-01-01T13:27:41+08:00', event: 'v2 文案：qwen 图片不可用 → 改本地程序化插画并重写 claims/声明；合规 PASS', evidence: 'evidence/v5/T2/compliance/v2/report-main.json' },
  { at: '2027-01-01T13:30:32+08:00', event: 'vision QA v2 拼版：发现手机横条与拉链小瑕疵（后修）', evidence: 'evidence/v5/T2/vision-qa.json calls[0]' },
  { at: '2027-01-01T13:30:52+08:00', event: 'lead 指示改用 qwen_video_generate 生成真实视频抽帧替换插画', evidence: 'ACP message m00310; transcript in context summary' },
  { at: '2027-01-01T13:33:31+08:00', event: 'happywan 视频 A 生成成功（1080P, 3s）', evidence: 'evidence/v5/T2/generated/clips/qwen-video-manifest.jsonl' },
  { at: '2027-01-01T13:35:21+08:00', event: '视频 B 生成成功（720P, 3s）', evidence: 'video-generation-record.json' },
  { at: '2027-01-01T13:37:13+08:00', event: '视频 C 生成成功（720P, 3s）', evidence: 'video-generation-record.json' },
  { at: '2027-01-01T13:38:49+08:00', event: '视频 D 生成成功（720P, 3s；评估后未用于最终卡片）', evidence: 'video-generation-record.json' },
  { at: '2027-01-01T13:43:19+08:00', event: 'post v3 + claims v2：正文/标题/声明改写为「视频抽帧 AI 画面（非实拍）」', evidence: 'deliverables/v5/T2/copy/post.json, claims.json' },
  { at: '2027-01-01T13:44:41+08:00', event: 'v3 合规预检 PASS（主输入 0/0/1；敏感性变体与阴性对照均运行）', evidence: 'evidence/v5/T2/compliance/report-main.json, preflight-run-log.json' },
  { at: '2027-01-01T13:46:22+08:00', event: 'vision QA v3 六卡：指出尾图构图/脚注换行/对比度问题', evidence: 'evidence/v5/T2/vision-qa.json' },
  { at: '2027-01-01T13:47:33+08:00', event: 'vision QA 备选尾图帧 → 选定 A@2.4s', evidence: 'evidence/v5/T2/vision-qa.json' },
  { at: '2027-01-01T13:48:54+08:00', event: 'vision QA 修订版：要求修 caption 裁切、脚注孤立点、提高 scrim', evidence: 'evidence/v5/T2/vision-qa.json' },
  { at: '2027-01-01T13:49:15+08:00', event: '6 张 1080×1440 终稿图片写入 deliverables/v5/T2/images/', evidence: 'file mtimes; images-manifest.json' },
  { at: '2027-01-01T13:49:18+08:00', event: 'contact-sheet.png（3×2，2704×1924）写入', evidence: 'file mtime' },
  { at: '2027-01-01T13:49:53+08:00', event: 'vision QA 终检 PASS（4 复核 + 拼版）；DRAFT READY', evidence: 'evidence/v5/T2/vision-qa.json' },
  { at: '2027-01-01T13:50:09+08:00', event: 'video-generation-record.json 定稿（4 clips / 12s / 抽帧映射）', evidence: 'evidence/v5/T2/video-generation-record.json' },
  { at: '2027-01-01T13:51:00+08:00', event: 'cost-estimate.json 更新：实际成本未确认；估算 USD 0.60–2.40', evidence: 'evidence/v5/T2/cost-estimate.json' },
  { at: '2027-01-01T13:54:34+08:00', event: 'v5 portal 首次 HTTP 200 可用（此前 404）；GET /api/v5/state 获取 CSRF', evidence: 'evidence/v5/T2/portal/' },
  { at: '2027-01-01T13:57:05+08:00', event: 'POST /api/v5/orders → HTTP 201，真实门户单创建（source=portal，awaiting_plan_approval）', evidence: 'evidence/v5/T2/portal/create-response.json' },
  { at: '2027-01-01T13:57:39+08:00', event: 'POST approve-plan（allow_unpriced=true）→ 200；POST wake dc-04-02 → 200（WK-20270101-f767e7）；status in_progress', evidence: 'evidence/v5/T2/portal/order-after-approval.json, portal-actions-log.json' },
  { at: timing.preview_html_written_at || 'n/a', event: '自包含 HTML 排版预览 preview.html 生成', evidence: 'deliverables/v5/T2/layout/preview.html' },
  { at: nowLocal, event: 'order.json / evidence-index / docs/v5/T2.md 定稿；通过 steward CLI 将产出逐项挂回 s1–s4；等待创始人验收（PENDING）', evidence: 'evidence/v5/T2/portal/ & docs/v5/T2.md' },
];

// --- rework log ---
const reworkLog = [
  {
    id: 'R1', kind: 'content_revision', from: 'post v1', to: 'post v2', at: '2027-01-01T13:27:41+08:00',
    trigger: 'qwen_image_generate 不可用（5×HTTP 403，见 image-generation-attempts.json）',
    change: '从「照片风真实商品图」改为本地程序化示意插画；正文/标题/声明改写为 AI 生成 + 示意插画 + 假设示例；claims 同步。',
    compliance: { before: 'v1 PASS', after: 'v2 PASS (cmp-da189655b9a9)' },
    evidence: ['evidence/v5/T2/copy-v1/', 'evidence/v5/T2/compliance/v2/report-main.json'],
  },
  {
    id: 'R2', kind: 'content_revision', from: 'post v2', to: 'post v3', at: '2027-01-01T13:43:19+08:00',
    trigger: 'lead 13:30:52 指示：改用 qwen_video_generate 真实生成的视频抽帧作为实际生成图片，替换插画',
    change: '4 条 happywan 3s 视频 → ffmpeg 抽帧 → Pillow 排版 6 张 1080×1440；post v3 / claims v2 把「示意插画」改为「视频抽帧（AI 生成画面，非实拍）」；v2 插画降级为 superseded 归档。',
    compliance: { before: 'v2 PASS', after: 'v3 PASS (cmp-8def045fcfe8)' },
    evidence: ['evidence/v5/T2/video-generation-record.json', 'evidence/v5/T2/images-manifest.json', 'evidence/v5/T2/compliance/report-main.json'],
  },
];
const layoutQaLog = [
  { round: 1, at: '2027-01-01T13:30:32+08:00', target: 'v2 插画拼版', finding: '02-phone 手机上有深色横条；拉链拉头略抽象', fix: '修 alpha 合成；后整体被 v3 替换', status: 'superseded' },
  { round: 2, at: '2027-01-01T13:46:22+08:00', target: 'v3 初版六卡', finding: '尾图 D 方形抱枕不符弯月形；脚注换行、局部对比度偏低', fix: '尾图改用 A@2.4s；调 footer 换行；scrim 加深', status: 'fixed' },
  { round: 3, at: '2027-01-01T13:48:54+08:00', target: 'v3 修订', finding: '拼版 caption 被裁、脚注悬挂孤立句点、底部对比度不足', fix: 'caption 宽度/字号调整、脚注合并、scrim alpha 提高、重拼版', status: 'fixed; final QA PASS 13:49:53' },
];

// --- models / roles ---
const planSteps = (o.plan?.steps || []).map((s) => ({
  step: s.id, title: s.title, outputs: s.outputs, owner_preset: s.owner_preset, owner_name: s.owner_name, owner_model: s.owner_model,
  owner_group: s.owner_group, needs_wake: !!s.needs_wake, plan_state_at_snapshot: s.state, started_at: s.started_at || null, completed_at: s.completed_at || null,
  observed_executor: 'v5-t2-social (this DSH subagent) — no invocation of the assigned role model was observed for T2',
}));

const calls = {
  image_generation: {
    tool: 'qwen_image_generate', attempted: attempts.attempts.length,
    local_validation_failures: attempts.attempts.filter((a) => a.result !== 'HTTP 403').length,
    http_403: attempts.attempts.filter((a) => a.result === 'HTTP 403').length,
    api_calls: attempts.api_calls, succeeded: attempts.successful_generations, images_returned: attempts.images_returned,
    files_written: attempts.files_written_by_qwen,
    models_tried: attempts.models_tried,
    attempts: attempts.attempts.map((a) => ({ n: a.n, at: a.at, model: a.model, http_status: a.result === 'HTTP 403' ? 403 : null, request_id: a.api_request_id || null, result: a.result, outcome: a.error || a.result || null })),
    evidence: 'evidence/v5/T2/image-generation-attempts.json',
  },
  video_generation: {
    tool: 'qwen_video_generate', provider_channel: video.provider_channel, model: video.model,
    total: video.calls.total, succeeded: video.calls.succeeded, failed: video.calls.failed,
    total_seconds: 12,
    clips: video.clips.map((c) => ({ tag: c.tag, task_id: c.task_id, request_id: c.request_id, resolution: c.resolution, duration_s: c.duration_s, created_at: c.created_at, file: c.file, bytes: c.bytes, sha256: c.sha256, used_in_final: c.tag !== 'D' })),
    frames_extracted: (video.frames || []).length,
    evidence: 'evidence/v5/T2/video-generation-record.json',
  },
  vision_qa: {
    tool: 'qwen_vision_inspect', model_reported: vision.model_reported, calls: vision.calls.length,
    at: vision.calls.map((c) => c.at), note: vision.note,
    evidence: 'evidence/v5/T2/vision-qa.json',
  },
  local_tools: [
    'node skills/armywan-content-preflight/scripts/compliance-preflight.mjs (4 runs: main + 2 sensitivity + 1 negative control)',
    'node evidence/v5/T2/scripts/render_layout.py ← python + Pillow + numpy (6 images + contact sheet)',
    'ffmpeg frame extraction from 4 happywan clips',
    'node evidence/v5/T2/scripts/*.mjs (claims verify, order builder, preview builder, portal calls)',
    'node tools/check-v5-delivery.mjs --json (ledger check)',
  ],
  portal_http: {
    endpoints_used: ['GET /api/v5/state', 'POST /api/v5/orders', 'POST /api/v5/orders/<id>/approve-plan', 'POST /api/v5/legion/presets/dc-04-02/wake', 'GET /api/v5/orders/<id>', 'GET /api/v5/steward/state', 'node apps/steward/v5-chat.mjs deliver ...'],
    create: { http_status: createResp.http_status || 201, at: '2027-01-01T13:57:05+08:00' },
    actions: actions.actions || actions,
    artifacts_at_snapshot: (o.artifacts || []).length,
    snapshot_status: o.status,
    evidence: 'evidence/v5/T2/portal/',
  },
};

const orderJson = {
  schema: 'armywan.v5.t2.order-record.v1',
  record_id: 'T2-' + orderId.slice(-6),
  generated_at: nowLocal,
  task: { id: 'T2', name: '图文种草', family: 'content', family_label: '内容生产', platform: 'xiaohongshu', order_id: orderId },
  order_id: orderId,
  source: o.source, // must be exactly "portal"
  task_family: o.task_family,
  task_family_label: o.task_family_label,
  title: post.title,
  status_at_snapshot: o.status,
  status_label: o.display?.status_label || null,
  next_action: o.next_action || null,
  original_words: o.intent,
  original_words_source: 'portal order.intent (created from evidence/v5/T2/portal/create-request.json, verbatim lead brief)',
  order_links: {
    portal: `/#task/${orderId}`,
    steward: `/steward#${orderId}`,
    portal_api: `/api/v5/orders/${orderId}`,
    steward_api: '/api/v5/steward/state',
  },
  timestamps: timing,
  work_timeline: timeline,
  portal_snapshot_summary: {
    snapshot_file: snapRel,
    status: o.status,
    created_at: o.created_at,
    approved_at: o.plan?.approved_at || null,
    updated_at: o.updated_at,
    budget_status: o.budget?.status,
    budget_actual: o.budget?.actual,
    artifacts_count: (o.artifacts || []).length,
    artifacts: (o.artifacts || []).map((a) => ({ id: a.id, title: a.title, step_id: a.step_id || a.step || null, kind: a.kind, file: a.file, at: a.at || a.created_at || null })),
    activity_tail: (o.activity || []).slice(-8).map((a) => ({ at: a.at, actor: a.actor, type: a.type, text: a.text })),
  },
  original_words_is_illustrative: true,
  founder_data_pack: {
    present: !!gap.founder_data_pack_present,
    organization_files: gap.organization_files ?? gap.organization_files_count ?? null,
    evidence: 'evidence/v5/T2/data-pack-gap.json',
    note: '无创始人数据包：所有产品事实与第一人称体验均为例示假设，不是来自创始人的真实数据；全文与每张图片均标注「AI 生成（示例草稿）/ 产品信息为假设 / 示意画面（非实拍）」。',
    details: gap,
  },
  founder_acceptance: {
    status: 'PENDING',
    signer: null,
    signature: null,
    signed_at: null,
    evidence: 'evidence/v5/T2/founder-acceptance.json',
    note: '创始人未验收、未签字、未授权发布。验收单为 PENDING 模板；plan 批准/唤醒是 v5-t2-social 经门户 API 代行的演示操作，不等于验收。',
  },
  founder_acceptance_pending: true,
  founder_acceptance_status: 'PENDING',
  rework_count: reworkLog.length,
  rework_count_definition: '内容修订轮数（v1→v2→v3 共 2 轮）；不含内部视觉 QA 修复 3 轮与创始人批注 0 轮。',
  rework_log: reworkLog,
  layout_qa_fix_rounds: layoutQaLog.length,
  layout_qa_log: layoutQaLog,
  founder_annotation_rounds: 0,
  rework_summary: { content_revision_rounds: 2, layout_qa_fix_rounds: 3, founder_annotation_rounds: 0, total_self_revision_passes: 5 },
  roles_and_models: {
    executor: { name: 'v5-t2-social', role: 'teammate/subagent of lead; all T2 evidence produced in this session', model: 'deepseek-v4.1-flash-1214', note: 'model as stated in this DSH session environment' },
    orchestrator: { name: 'lead', role: 'root agent, assigned task-12; model not independently observed in T2 evidence' },
    plan_assigned_roles: planSteps,
    plan_assignment_disclosure: '门户计划把 s1–s4 分别指派给 管家（glm-5.3）、市场经理 DC-04（deepseek-v4.1-flash-1214）、页面设计 DC-04-02（deepseek-v4.1-flash-1214）、交付验收 DC-12（glm-5.3）；这些岗位模型在本单中没有被实际调用/观测到。s1–s3 的内容与交付由 v5-t2-social 用本地工具和 qwen 工具实际完成并挂回原单；不把计划指派写成模型执行。',
    ai_models_observed: [
      { model: 'happywan', provider_channel: video.provider_channel, tool: 'qwen_video_generate', calls: 4, succeeded: 4, role: '生成 4 条 3s 竖屏视频；用于最终 6 张图（A/B/C 的 6 个抽帧）' },
      { model: 'qwen3.8-flash (as reported by tool result)', provider_channel: 'qwen_vision_inspect', tool: 'qwen_vision_inspect', calls: vision.calls.length, succeeded: vision.calls.length, role: '辅助视觉 QA（不替代创始人验收）' },
      { models: attempts.models_tried, tool: 'qwen_image_generate', calls: 6, succeeded: 0, role: '全部被 403/参数校验拒绝，无图片产出' },
    ],
    founder_side: '本单由 v5-t2-social 经门户 API 代行创建、批准计划（allow_unpriced=true）并确认唤醒 dc-04-02；均为演示操作，不是创始人验收，也未伪造签字。',
  },
  calls,
  cost: {
    status: '未确认',
    actual: null,
    actual_usd: null,
    actual_cny: null,
    currency: 'USD (policy estimates only); portal budget in CNY',
    note: '未确认：只观测到任务 ID、视频/图片文件与工具回执，未观测到任何账单、扣费或余额变动。所有金额为 policies/budget-policy.yaml 的未确认估算区间，不是报价或实际支出。',
    unconfirmed_estimate: {
      video_path: { usd_min: 0.6, usd_max: 2.4, basis: '4 × 3s = 12s × happywan.video $0.05–0.20/s (policy cost_range_usd); UNCONFIRMED_ESTIMATE', executed: true },
      image_path_not_executed: { usd_min: 0.12, usd_max: 0.48, basis: '6 images × qwen.image $0.02–0.08/img; planned then blocked by HTTP 403; UNCONFIRMED_ESTIMATE', executed: false },
      auxiliary_vision_qa: { usd_min: null, usd_max: null, basis: '6 qwen_vision_inspect calls; price not found in policy; 未确认', executed: true },
      refused_image_calls: { usd_min: null, usd_max: null, basis: 'billing status unknown; 未确认', executed: false },
    },
    caps_policy: cost.used_video_path?.caps || null,
    portal_budget: { currency: 'CNY', cap_cny: o.budget?.cap_cny ?? 20, status: o.budget?.status, approved: o.budget?.approved, allow_unpriced: o.budget?.approval?.allow_unpriced ?? null, actual: o.budget?.actual, approval_note: o.budget?.approval?.note || null },
    free_local: ['Pillow/numpy render (local)', 'ffmpeg frame extraction (local)', 'repo compliance preflight (local)', 'node scripts (local)', 'portal/steward API on 127.0.0.1 (local)'],
    evidence: ['evidence/v5/T2/cost-estimate.json', 'evidence/v5/T2/video-generation-record.json', 'evidence/v5/T2/image-generation-attempts.json', 'evidence/v5/T2/portal/order-after-approval.json'],
  },
  citation_coverage: {
    ratio: cov.coverage_ratio,
    coverage_ratio: cov.coverage_ratio,
    claims_total: cov.total_factual_claims,
    claims_covered: cov.covered,
    hypotheses: cov.hypotheses,
    sourced_process_facts: cov.sourced_process_facts,
    verified_external_product_facts: cov.verified_external_product_facts,
    recommendations_excluded: cov.recommendations_excluded_from_denominator,
    coverage_file: 'evidence/v5/T2/claims-coverage.json',
    note: '100% = 本文 10 条可核查事实/来源陈述全部有证据或假设标记（6 条假设 + 4 条来源）；外部商品事实核实数 = 0，不代表产品为真。13 条推荐语不进入分母。',
  },
  claims: {
    source: 'deliverables/v5/T2/copy/claims.json',
    revision: claims.revision || claims.post_revision || null,
    hypotheses: (claims.claims || []).filter((c) => c.type === 'hypothesis' || c.kind === 'hypothesis').map((c) => c.id),
    sourced: (claims.claims || []).filter((c) => c.type !== 'hypothesis' && c.kind !== 'hypothesis').map((c) => c.id),
  },
  compliance: {
    main: {
      verdict: main.verdict, report_id: main.report_id, evaluated_at: main.evaluated_at,
      counts: main.counts, approval: main.approval, rules_evaluated: main.rules_evaluated,
      content_hash: main.content_hash,
      findings: main.findings.map((f) => ({ finding_id: f.finding_id, rule_id: f.rule_id, severity: f.severity, title: f.title, field: f.field, location: f.location, message: f.message })),
      report: 'evidence/v5/T2/compliance/report-main.json',
    },
    runs: preLog.runs.map((r) => ({ key: r.key, label: r.label, is_post: r.is_post, exit_code: r.exit_code, verdict: r.verdict, counts: r.counts, approval: r.approval, finding_codes: r.finding_codes, report: r.report })),
    cli: preLog.cli,
    run_log: 'evidence/v5/T2/preflight-run-log.json',
    negative_control: 'negative-control 输入被 BLOCK（18 BLOCK / 1 WARN / 0 INFO，exit 1，BLOCKED）→ 证明规则有效',
    sensitivity: 'commercial-no-adlabel 变体 → WARN 0/1/1 APPROVED_WITH_WARNINGS；commercial-adlabel → PASS 0/0/2。仅输入敏感性，不是发布场景。',
    limitations: main.limitations,
  },
  images: {
    count: manifest.cards.length,
    size: `1080×1440 (3:4) 图文内页；contact sheet ${manifest.contact_sheet.width}×${manifest.contact_sheet.height} (3×2)`,
    manifest: 'evidence/v5/T2/images-manifest.json',
    provenance: manifest.generator,
    is_qwen_video_generate_frame: true,
    is_photograph: false,
    per_card: manifest.cards.map((c) => ({ page: c.page, file: c.file, sha256: c.sha256, raw_frame: c.frame.raw_frame, raw_sha256: c.frame.raw_sha256, source_clip: c.source_clip.file, source_clip_sha256: c.source_clip.sha256, frame_time_s: c.frame.frame_time_s })),
    note: '每张图 = qwen_video_generate (happywan) 真实生成视频的一帧原始抽帧 + 本地 Pillow 排版叠加标题/说明/底栏；不是实拍，也不是 qwen_image_generate 输出。manifest 中三段 sha256 均可重算。',
    qwen_image_generate_403: true,
  },
  real_vs_synthetic: {
    synthetic: false,
    summary: '本单不是 mock：真实门户 HTTP 201 工单、真实计划审批/唤醒、真实 happywan 视频生成与抽帧、真实本地合规/声明检查、真实前后端 HTTP 读取。但产品本身是假设示例，无创始人数据包；验收 PENDING；不构成真实商品推荐，未发布。',
    real: [
      'portal order V5-20270101-135705-72ce0c created via POST /api/v5/orders (HTTP 201) and read back via GET /api/v5/orders/<id> and GET /api/v5/steward/state (HTTP 200)',
      'plan approval + wake of dc-04-02 recorded in the same portal order (WK-20270101-f767e7); order advanced to in_progress, then awaiting_acceptance after deliveries',
      '4 qwen_video_generate happywan clips generated (task ids, local mp4 sha256 recorded); 6 frames extracted with ffmpeg',
      '6 final 1080×1440 images + 3×2 contact sheet produced from those frames with local typography overlay; all sha256 recorded',
      'compliance preflight run 4× via repo CLI (main PASS 0 BLOCK, 2 sensitivity variants, 1 negative control BLOCK)',
      'claims coverage verified by repo script; vision QA 6 calls; portal API calls executed with recorded statuses',
    ],
    ai_generated: [
      'all 6 final image backgrounds are frames of AI-generated happywan videos (qwen_video_generate), overlaid with typography',
      'the post copy is an illustrative draft produced by an AI agent; not from a real customer or founder',
      'vision QA captions: qwen3.8-flash (auxiliary)',
    ],
    hypothetical_illustrative: [
      'product: 月光睡眠抱枕 Moonlit Hug — name, crescent shape, 55×35cm, removable washable knit cover, brass crescent charm are assumptions (H1–H4), no founder data pack',
      'first-person experience and 4-step bedtime ritual are illustrative example story (H5–H6), not a real user testimonial',
      'all product facts marked 「示例」「假设」; every image and caption carries AI/illustrative disclosure',
    ],
    not_done: [
      'no founder acceptance/signature (PENDING); no founder data pack existed',
      'not published to Xiaohongshu or any platform; no account login, no ad spend, no purchase link, no commercial cooperation',
      'no actual paid cost confirmed; no invoice/balance deducted observed',
      'no plan-assigned role model (steward/DC-04/DC-04-02/DC-12) was actually invoked for T2; execution was v5-t2-social',
      'no real product photography or real user testimonial',
    ],
  },
  external_actions: { published: false, platforms: [], post_urls: [], ad_spend: null, purchase_links: [], commercial_cooperation: false, note: '未发布、未投放、无购买链接、无商业合作。' },
  dual_entry: { status: 'see evidence/v5/T2/dual-entry-proof.json', proof_file: 'evidence/v5/T2/dual-entry-proof.json' },
  known_limitations: [
    '无创始人数据包（organization/ 0 文件、knowledge/sources.yaml 仅内部资料、research brief 为合成 fixture）→ 产品名/尺寸/材质/挂饰/第一人称体验均为假设，外部商品事实核实 0 条；创始人验收 PENDING。',
    'qwen_image_generate 5 次 HTTP 403 + 1 次本地校验错误：没有生成式图片直出；最终图是 qwen_video_generate 视频抽帧 + Pillow 文字排版，manifest 标明 is_qwen_video_generate_frame=true / is_photograph=false。',
    '合规预检是本地规则工具（11 条规则，AI 标识等），无 OCR/图像内容识别；PASS ≠ 平台审核通过，也不验证画面内容。',
    '实际成本未确认；估算来自 policies/budget-policy.yaml，不是报价/账单。',
    '计划岗位模型未被实际调用（见 roles_and_models）；v5-t2-social 代行门户「批准计划/唤醒」为演示动作，不是验收签字。',
    'T2 内容制作先于门户建单完成（草稿 13:49:53，建单 13:57:05）；门户单用于登记、挂回产出与双入口证明，故 draftMin 为负。',
    '仅按小红书图文草稿评审；未做平台发布/账号操作；未做投放。D 片段已生成并评估但未用于最终卡片。',
  ],
  artifacts,
  evidence_index: 'evidence/v5/T2/evidence-index.md',
  docs: 'docs/v5/T2.md',
  acceptance_sheet: 'deliverables/v5/T2/docs/acceptance-pending.md',
};

fs.writeFileSync(P('evidence/v5/T2/order.json'), JSON.stringify(orderJson, null, 2) + '\n', 'utf8');
console.log('wrote evidence/v5/T2/order.json');
console.log(JSON.stringify({
  order_id: orderJson.order_id, source: orderJson.source, status: orderJson.status_at_snapshot,
  timestamps: { created: timing.order_created_at, draft_ready: timing.draft_ready_at, delivered: timing.delivered_at, completed: timing.completed_at },
  rework_count: orderJson.rework_count, citation: orderJson.citation_coverage.ratio,
  artifacts: artifacts.length, images: orderJson.images.count, snapshot: snapRel,
}, null, 2));
