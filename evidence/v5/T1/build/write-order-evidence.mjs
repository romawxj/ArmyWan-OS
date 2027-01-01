// T1 evidence pack generator — writes order.json, calls/provider-calls, citations,
// timeline, founder-acceptance, manifest, index. Run from E:/ArmyWan:
//   node evidence/v5/T1/build/write-order-evidence.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EV = path.resolve(HERE, '..');
const ROOT = path.resolve(EV, '..', '..', '..');
const DEL = path.join(ROOT, 'deliverables', 'v5', 'T1');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const stat = (p) => fs.statSync(p);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const writeJson = (p, obj) => { fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n', 'utf8'); };

const ORDER_ID = 'ORD-V5-T1-20270101-MOONLIT-HUG';
const DELIVERABLE_ID = 'T1-V5-20270101-MOONLIT-HUG-DRAFT';
const now = new Date();
const localIso = (d) => new Date(d.getTime() + 8 * 3600 * 1000).toISOString().replace('Z', '+08:00').replace(/\.\d{3}\+/, '+');
const COMPLETED = localIso(now);
const T0 = '2027-01-01T13:17:37+08:00';
const TDRAFT = '2027-01-01T13:52:53+08:00';
const min = (a, b) => Math.round(((Date.parse(b) - Date.parse(a)) / 60000) * 10) / 10;

const originalWords = `You are teammate on ArmyWan-OS v5 at E:\\ArmyWan (Windows). Work autonomously. First read E:\\ArmyWan\\docs\\v5\\requirements-v5.md fully (§8, §9 T1, §10, §11). Then claim team task task-11 and execute it. Own write scope only: deliverables/v5/T1/**, evidence/v5/T1/**, docs/v5/T1.md. Do NOT edit code, package.json, README, portal, roles/presets or other agents files. Build the T1 15-second product short-video evidence pack using real tools: use qwen_image_generate/qwen_video_generate and/or existing real assets if credentials/tools work, ffmpeg for assembly, existing repo QA tools for real validation. Need script, cover image, six storyboard shots chosen from skills/pipelines/shot-library (card ids/usages), final playable MP4 (15s or <=15s; audio + subtitles aligned) with SRT, QA dual-gate report and frame checks. Record full order metadata: source=chat, original words, timeline, participating roles/models (truthfully observed), calls, cost 未确认 where unknown, rework count, citation coverage. If founder product data pack absent (likely org/knowledge missing), treat example product as an explicitly labeled hypothesis/illustrative DRAFT: prominently record missing real product data and PENDING founder G1/G2 signatures/acceptance; never forge signatures or claim fully accepted. If a tool fails, record truthful blocker and provide best real artifact; label synthetic. Do not invent success. Produce docs/v5/T1.md + evidence index. Complete task-11 with concise result: artifact paths, what is real vs pending, blockers. Watch paid-generation calls: use reasonable minimal generation (e.g. cover 1 image; 3x5s clips or one 15s clip) and record actual paths.`;

// ------------------------------------------------------------------ founder acceptance (PENDING only)
const founderAcceptance = {
  schema: 'armywan.founder-acceptance.v1',
  order_id: ORDER_ID,
  deliverable_id: DELIVERABLE_ID,
  status: 'PENDING',
  signed: false,
  signature: null,
  signer: null,
  signedAt: null,
  accepted: false,
  gates: {
    G1: {
      name: '方向 / 脚本 / 素材口径确认',
      working_definition: '需求与 GOVERNANCE 只出现 G1/G2 节点名、未给出操作定义；此处为管家工作定义，需创始人确认。',
      status: 'PENDING', signed: false, signer: null, signed_at: null, artifact: null,
      what_needs_decision: '确认产品方向、假设产品名、6 句口播/画面文案与"假设"标注口径；确认真实产品数据包是否提供。',
    },
    G2: {
      name: '成片验收',
      working_definition: '对最终 MP4/封面/字幕与 QA 双门证据做人工验收签字。',
      status: 'PENDING', signed: false, signer: null, signed_at: null, artifact: null,
      what_needs_decision: '观看 04_T1_15s_product_short.mp4 与 06_qa-report.*，确认是否接受为可对外版本（当前仅授权审阅，不授权发布）。',
    },
  },
  required_signatory: 'roma wan（创始人 / 本机验收人，见 docs/v5/requirements-v5.md 抬头）',
  note: '本文件仅为 PENDING 占位：没有任何签名、没有签名图/回执。创始人尚未对 G1 或 G2 作出任何确认；本交付只能作为 DRAFT / HYPOTHESIS 审阅稿，不得对外发布，也不得宣称"已验收"。',
  generated_at: COMPLETED,
};
writeJson(path.join(EV, 'founder-acceptance.json'), founderAcceptance);

// ------------------------------------------------------------------ calls
const IMG_PROMPT = '封面/产品静物 3:4 竖版概念图：奶油色针织睡眠抱枕（约 55×35cm）带月牙刺绣，卧室橡木床头柜，合上的深色手机，琥珀色台灯，午夜蓝柔焦背景，底部留出排版区，无人物/文字/水印。— 所有图片模型调用均被 403 拒绝，无任何输出文件；封面实际由程序化合成（t1_visual.py:render_cover）。';
const prompts = {
  IMG_cover_still_life: IMG_PROMPT,
  VID_01_woman_scrolling_phone: 'Vertical 9:16 cinematic lifestyle shot, night bedroom. A young East Asian woman in comfortable cream loungewear lies on her side in bed, the only light is the cold blue glow of a smartphone on her face and a very dim warm bedside lamp. Her thumb scrolls; she looks restless and reluctant to sleep. Slow push-in, shallow depth of field, film grain, muted midnight-blue palette. No on-screen text, no logos, no captions.',
  VID_02_hugging_crescent_pillow: 'Vertical 9:16 cinematic lifestyle shot, night bedroom. A young East Asian woman in cream knit loungewear lies peacefully on her side in bed, hugging a plump cream ribbed-knit crescent-moon sleep pillow, a soft content smile, eyes closed. Warm amber bedside lamp glow, deep blue night, a phone lying face down on the nightstand in soft focus. Slow gentle pull-back, calm healing atmosphere, shallow depth of field, film grain. No on-screen text, no logos.',
  VID_03_hero_still_life: 'Vertical 9:16 premium product commercial shot, night. A plump cream-colored ribbed-knit sleep pillow with a small embroidered crescent moon sits on a warm oak bedside table, a dark smartphone lying face down beside it. A small amber bedside lamp behind casts a soft warm spotlight and halo; deep midnight-blue bedroom bokeh, linen bedding. Slow cinematic push-in with gentle light sweep, luxury still-life, realistic knit texture, film grain. No people, no text, no logos, no watermark.',
  VID_04_put_phone_down_then_hug: 'Vertical 9:16 cinematic lifestyle shot, cozy night bedroom lit by a warm amber bedside lamp and faint cool moonlight. A young East Asian woman in cream knit loungewear sits on the bed; first she puts her glowing smartphone face down on the wooden nightstand, then she picks up a plump cream ribbed-knit crescent-moon sleep pillow and hugs it to her chest, eyes softly closing. Calm, gentle, unhurried motion, shallow depth of field, warm tones, film grain. No on-screen text, no logos.',
};

const http403 = 'HTTP 403: Access denied by API-Key restrictions (no output generated)';
const calls = [];
let seq = 0;
const add = (rec) => { seq += 1; calls.push({ seq, ...rec }); };

// 6 qwen_image_generate tool invocations: 1 local validation reject + 5 provider 403
[
  ['IMG-01', '13:21:34', 'wan2.7-image-pro', 'blocked_local_validation', null, false,
    'output_dir must stay inside the session workspace (E:\\dsh-workspace); got E:\\ArmyWan\\deliverables\\v5\\T1\\assets\\images — rejected before any provider call'],
  ['IMG-02', '13:21:45', 'wan2.7-image-pro', 'failed_http_403', 'f0b08f20-1cbd-9a07-92a8-2fbe927e11f8', true, http403],
  ['IMG-03', '13:22:13', 'qwen-image-3.0-pro', 'failed_http_403', '37a44b42-06e7-9d67-aeae-c263420ebbcf', true, http403],
  ['IMG-04', '13:22:23', 'qwen-image-2.0-pro', 'failed_http_403', '5ed702e4-8114-9f2c-9508-30d4b3f91aa6', true, http403],
  ['IMG-05', '13:22:30', 'wan2.7-image', 'failed_http_403', '6e755d47-4016-91c5-8d0a-9f4477241036', true, http403],
  ['IMG-06', '13:25:39', 'qwen-image-2.0', 'failed_http_403', '4a5f1d5c-6f5e-9b42-8a73-0011a6baf4bd', true, http403],
].forEach(([id, at, model, status, req, providerCalled, err]) => add({
  id, category: 'image_generation', tool: 'qwen_image_generate', model,
  at_local: at, time_precision: 'exact_to_second_from_call_log',
  provider_called: providerCalled, status, request_id: req,
  prompt_key: 'IMG_cover_still_life', output: null, bytes: 0, error: err,
  note: '封面图未由图片模型生成；后改为 t1_visual.py:render_cover 程序化合成（见 callCount 与 README）。',
}));

// 5 qwen_video_generate invocations: 1 403 + 4 happywan success
add({
  id: 'VID-01', category: 'video_generation', tool: 'qwen_video_generate', model: 'wan3.0-video',
  at_local: '13:22:30', time_precision: 'exact_to_second_from_call_log', provider_called: true,
  status: 'failed_http_403', request_id: '56783838-aedc-9964-9a6d-632a56cb6d9c', task_id: null,
  prompt_key: 'VID_01_woman_scrolling_phone', resolution: '720P', duration_s: 5, ratio: '9:16',
  output: null, bytes: 0, error: http403,
});
[
  ['VID-02', '13:25:35', '720P', 'VID_01_woman_scrolling_phone', 'fc31a7f1-2fe8-4069-802c-23eb87691761', '73b0b99b-f7e4-9a91-8828-1528166f40b5', 'video_20270101_132535_1.mp4', 2803058],
  ['VID-03', '13:28:20', '720P', 'VID_02_hugging_crescent_pillow', 'fef05f09-90b4-439f-ac96-13fdde43d15a', '4c3d410d-86ee-9a97-a016-1ca61b6d5aa3', 'video_20270101_132820_1.mp4', 4258235],
  ['VID-04', '13:28:28', '1080P', 'VID_03_hero_still_life', 'bd1b7d12-dbb3-4254-9a0a-e1a75903775c', '886ba969-3c91-9470-a721-e4534b9859ad', 'video_20270101_132828_1.mp4', 10372904],
  ['VID-05', '13:28:48', '720P', 'VID_04_put_phone_down_then_hug', 'bba60fc5-64e6-457e-b4b2-b7d5cc3fab0e', 'e5a44743-0b92-9786-977b-12cb9cdb8693', 'video_20270101_132848_1.mp4', 3423082],
].forEach(([id, at, res, pk, taskId, req, file, bytes]) => add({
  id, category: 'video_generation', tool: 'qwen_video_generate', model: 'happywan',
  at_local: at, time_precision: 'exact_to_second_from_generation_manifest_createdAt_plus8h',
  provider_called: true, status: 'success', task_id: taskId, request_id: req,
  prompt_key: pk, resolution: res, duration_s: 5, ratio: '9:16', watermark: false, prompt_extend: true,
  output: `deliverables/v5/T1/assets/clips/${file}`, bytes,
  note: '生成文件 5.04 s @24fps, 无音轨；用于裁剪窗口见 storyboard.plan.json / qa/qa-plan.json。createdAt(UTC)=05:xx:xx.xxxZ。',
}));

// 5 vision review invocations (approximate timestamps for the 3 middle ones)
add({
  id: 'VIS-01', category: 'vision_review', tool: 'qwen_vision_inspect', model_label: 'qwen3.8-flash',
  at_local: '13:29:52', time_precision: 'exact_to_second_from_call_log', provider_called: true, status: 'completed',
  target: 'evidence/v5/T1/source-review/source-clips-contact-sheet.jpg',
  purpose: '4 条 AI 底片（12 帧拼图）源素材复核，确定可用段落',
  outcome: '确认 A 取前段（后段表情皱眉）、B 静物最佳（方形月亮刺绣抱枕）、C 放手机→抱枕（0.6s 手部略怪）、D 灯亮前不可用（需 3.6s 后）；抱枕形状不一致被记录为已知缺陷。',
});
add({
  id: 'VIS-02', category: 'vision_review', tool: 'qwen_vision_inspect', model_label: 'qwen3.8-flash',
  at_local: '≈13:38', time_precision: 'approx_minute', provider_called: true, status: 'completed',
  target: '裁剪候选帧（A 0.6/2.7, B 1.3/3.1, C 1.2/3.0, D 3.0/3.6/4.3 s）',
  purpose: '复核每镜裁剪窗口是否避开缺陷', outcome: '确认使用窗口：A 0.35–2.85、B 1.25–3.25、C 0.60–3.10、D 2.04–5.04（灯亮段）。',
});
add({
  id: 'VIS-03', category: 'vision_review', tool: 'qwen_vision_inspect', model_label: 'qwen3.8-flash',
  at_local: '≈13:44', time_precision: 'approx_minute', provider_called: true, status: 'completed',
  target: '首版成片静帧（evidence/v5/T1/inspect/still_*.jpg 早期版本）',
  purpose: '第一轮视觉评审（发现问题→返工）',
  outcome: '问题清单：S3/S5 下半留白不宜、S5 右缘溢出、S6 标题/CTA 层级、字幕条对比度、kicker 与徽章间距等；触发第二轮渲染调整。',
});
add({
  id: 'VIS-04', category: 'vision_review', tool: 'qwen_vision_inspect', model_label: 'qwen3.8-flash',
  at_local: '≈13:50', time_precision: 'approx_minute', provider_called: true, status: 'completed',
  target: '修复后重渲染静帧（evidence/v5/T1/inspect/still_* 终版）',
  purpose: '修复复审', outcome: '主要问题已修复；仍有小字对比度偏低的提示（保留为非阻断）。',
});
add({
  id: 'VIS-05', category: 'vision_review', tool: 'qwen_vision_inspect', model_label: 'qwen3.8-flash',
  at_local: '13:59:53', time_precision: 'exact_to_second_from_call_log', provider_called: true, status: 'completed',
  target: 'evidence/v5/T1/qa/qa-frames/frame-01..06.jpg',
  purpose: '成片 QA 6 个采样帧最终视觉检查',
  outcome: 'PASS；仅提示 frame-3 / frame-5 的免责声明/说明小字对比度偏低（非阻断，记入 QA 备注）。',
});

// 31 edge-tts synthesis invocations across 6 batch rows: 1 test + 5 six-line batches
add({
  id: 'TTS-01', category: 'tts', tool: 'edge-tts (py -3 -m edge_tts)', model: 'zh-CN-XiaoxiaoNeural',
  at_local: '13:22:23', time_precision: 'file_mtime', provider_called: true, status: 'success', invocations: 1,
  rate: '-4%', text: '凌晨零点四十七，你还举着手机吗？', output: 'E:/dsh-workspace/v5-t1-assets/audio/test_tts.mp3 (stage; 3.768 s)',
  note: '音色/可联网性测试，未进入成片。',
});
[
  ['TTS-02', '13:30:06–13:30:19', '+3%', 6, 'line01..06.mp3', '初版 6 句文案（+3%）：每句时长 3.336/1.968/2.496/4.512/2.976/3.936 s，总长不合 15s；随后改写文案。文件保留在 stage E:/dsh-workspace/v5-t1-assets/audio/，未进成片。'],
  ['TTS-03', '≈13:31:05', '+8%', 6, 'vo01..06.mp3（后被覆盖）', '缩短后的 6 句 @+8%：2.736/1.896/2.376/2.616/2.832/2.616 s（总 15.072s，含尾静音仍偏长）；后弃用。'],
  ['TTS-04', '13:31:24–13:31:38', '+15%', 6, 'vo01..06.mp3（后被覆盖）', '6 句 @+15%：2.592/1.872/2.232/2.472/2.664/2.448 s；用于确定语音窗口，后弃用。'],
  ['TTS-05', '13:31:59–13:32:13', '+5%', 6, 'vo01..06.mp3（后被覆盖）', '6 句 @+5%（评估更慢的睡前语调）：2.832/1.944/2.448/2.688/2.904/2.688 s；因总长偏长未采用。'],
  ['TTS-06', '13:34:43–13:34:57', '+16%', 6, 'vo01..06.mp3（最终版，已复制进 deliverables）', '定稿 6 句 @+16%：2.568/1.872/2.232/2.448/2.640/2.424 s；经 t1_audio.py 裁剪为 2.010/1.191/1.671/1.892/2.091/1.863 s 并置于 0.20/2.70/4.70/6.95/9.45/12.30 s。'],
].forEach(([id, at, rate, invocations, output, note]) => add({
  id, category: 'tts', tool: 'edge-tts (py -3 -m edge_tts)', model: 'zh-CN-XiaoxiaoNeural',
  at_local: at, time_precision: 'approx_or_range_from_file_mtimes', provider_called: true, status: 'success',
  invocations, rate, output, note, text: '6 句定稿文案（每句一次合成调用）。',
}));

const ttsInvocations = calls.filter(c => c.category === 'tts').reduce((s, c) => s + (c.invocations || 1), 0);
const providerGenCalls = calls.filter(c => c.category === 'image_generation' || c.category === 'video_generation').length;
const providerCallsAll = calls.filter(c => c.provider_called).reduce((s, c) => s + (c.invocations || 1), 0);
const callCount = calls.reduce((s, c) => s + (c.invocations || 1), 0);

const callsDoc = {
  schema: 'armywan.t1.provider-calls.v1',
  order_id: ORDER_ID,
  generated_at: COMPLETED,
  timezone: 'Asia/Shanghai (+08:00)',
  counts: {
    total_observed_invocations: callCount,
    call_records: calls.length,
    provider_reached_invocations: providerCallsAll,
    paid_generation_tool_invocations: providerGenCalls,
    image_generation_tool_invocations: calls.filter(c => c.category === 'image_generation').length,
    video_generation_tool_invocations: calls.filter(c => c.category === 'video_generation').length,
    video_generations_succeeded: calls.filter(c => c.category === 'video_generation' && c.status === 'success').length,
    image_generations_succeeded: 0,
    vision_review_invocations: calls.filter(c => c.category === 'vision_review').length,
    tts_synthesis_invocations: ttsInvocations,
  },
  cost: {
    currency: 'USD', status: '未确认', actual_usd: null, estimated_usd: null, known: false,
    note: '生成工具回执未给出用量/价格/账单；happywan 4 次成功调用的计费未在工具输出中披露；5 次图片 403 与 1 次 wan3.0-video 403 均无产物（是否计费未知）；edge-tts 为 Microsoft Edge 在线合成（免费通道，未鉴权计费）；ffmpeg/Pillow/numpy/本地 QA 无 API 费用。因此本单费用为「未确认」，不编造金额。',
  },
  time_precision_note: '图像/视频/部分视觉/最终 TTS 批次时间取自会话调用日志（±数秒）；3 次视觉复核与若干 TTS 批次时间为文件 mtime 或近似到分钟（time_precision 字段逐条标注）。',
  prompts,
  calls,
};
writeJson(path.join(EV, 'calls.json'), callsDoc);
writeJson(path.join(EV, 'provider-calls.json'), callsDoc);

// ------------------------------------------------------------------ citations
const hyp = (id, claim, surface, declared, note = '') => ({
  id, claim, type: 'hypothesis', label: 'hypothesis', covered: true,
  surface, declared_on_screen: declared, source_refs: [], unsupported: false,
  note: note || '无外部来源：假设情景/假设文案；按 §7.3 与 §10 标 hypothesis 并在画面显著处标注未核实。',
});
const src = (id, claim, surface, refs, note = '') => ({
  id, claim, type: 'sourced', label: 'sourced', covered: true,
  surface, declared_on_screen: false, source_refs: refs, unsupported: false, note,
});
const proc = (id, claim, surface, refs, note = '') => ({
  id, claim, type: 'process', label: 'process-evidence', covered: true,
  surface, declared_on_screen: false, source_refs: refs, unsupported: false, note,
});

const citationItems = [
  hyp('C-H01', '产品名「月光睡眠抱枕」/ 英文「MOONLIT HUG」— 假设产品名称，不是已核实商品名。', ['S1', 'S2', 'S3', 'S6', '封面', 'VO-2'], 'S1 角标「假设草案 DRAFT · 非真实产品数据」；S2/S3 脚注「概念草案 DRAFT — 假设产品，非真实在售」；封面 DRAFT 提示条；S6「概念草案 · 假设产品，非真实在售商品」。'),
  hyp('C-H02', '场景「零点四十七，手机还亮着。」— 想象情景（非用户调研/非真实访谈）。', ['S1', 'VO-1', '字幕-1'], 'S1 角标 DRAFT；全片片尾声明。'),
  hyp('C-H03', '目标人群/痛点「熬夜刷手机的人，想早点睡」— 假设受众洞察。', ['brief', 'S4 搜索框「今晚，想早点睡」', '封面副标', 'S5 标题'], 'S5「假设情景 · 非实测 · 仅作版式演示」；S4 为假设 UI 文案；全片片尾声明。'),
  hyp('C-H04', '产品形态「月牙形护颈/睡眠抱枕」（S4/S6 画面与 S2 hero/Pillow 形态）— 假设产品概念，非真实产品规格；且 S2 静物底片为方形月亮刺绣抱枕，与 S4/S6 月牙形不一致（AI 底片缺陷）。', ['S2', 'S4', 'S6', '封面', 'VO-2'], 'S2 脚注、S6 脚注、封面 DRAFT 提示条；S2 角标 DRAFT。'),
  hyp('C-H05', '核心主张「把手机放远，抱一会儿」— 假设仪式主张，不是经证实的功效。', ['S3', 'VO-3', '封面副标', '字幕-3'], 'S3 底脚「概念草案 DRAFT — 假设产品…」；S3 处无疗效宣称。'),
  hyp('C-H06', '行动「先放下手机，再抱抱它。」— 假设使用动作（S4 演示）。', ['S4', 'VO-4', '字幕-4'], 'S4 顶部「04 / 动作演示」；全片片尾声明；无功效证据。'),
  hyp('C-H07', '价值主张「别让屏幕，替你决定几点睡。」— 假设情绪/价值表述。', ['S5', 'VO-5', '字幕-5'], 'S5「假设情景 · 非实测 · 仅作版式演示」及 4 处免责声明。'),
  hyp('C-H08', '行动号召「今晚，把手机放远一点。／今晚，抱一抱。」— 假设 CTA。', ['S6', 'VO-6', '封面副标', '字幕-6'], 'S6 脚注「概念草案 · 假设产品，非真实在售商品」；封面 DRAFT 提示条。'),
  hyp('C-H09', '「睡前 30 分钟」— 假设基准窗口，无任何实测/研究来源。', ['S5'], 'S5「假设基准 · 睡前 30 分钟手机使用」。'),
  hyp('C-H10', '「刷手机时 28 min」— 假设示意数值，不是真实测量。', ['S5'], 'S5「示意数据 · 非实测、非功效证据 · 仅用于演示版式」「假设情景 · 非实测」。', '25 px 小字免责声明对比度偏低（视觉终审提示，非阻断）；同时出现在三个不同位置。'),
  hyp('C-H11', '「做完睡前仪式后 6 min」— 假设示意数值，不是真实测量。', ['S5'], '同 C-H10。'),
  hyp('C-H12', '「少了 22 分钟，留给自己」— 由假设数值 28−6 推导的示意差值（非实测收益）。', ['S5'], 'S5 顶部 HYPOTHESIS / 非实测 / 非功效证据 / 数据缺失显著声明。'),
  hyp('C-H13', '「12 → 3 个仪式」「筛选结果 · 3 个睡前仪式」— 假设 UI 示意数字/结果。', ['S4'], 'S4 为假设动作演示；全片为 DRAFT/HYPOTHESIS；无真实产品数据包。'),
  hyp('C-H14', '标题「把月亮，抱进怀里。」— 假设品牌诗性文案（封面/S2）。', ['S2', '封面'], 'S2 脚注、封面 DRAFT 提示条。'),
  hyp('C-H15', '标题「把夜晚，还给自己。／然后，抱一会儿。」— 假设品牌诗性文案（S6）。', ['S6'], 'S6 脚注 DRAFT。'),
  hyp('C-H16', '「睡前仪式 STEP 03」（暗示 STEP 01/02 存在）— 假设仪式流程的版式字，无真实流程来源。', ['S2', 'S3'], '全片「假设草案」声明；无真实产品流程数据包。'),
  src('C-S17', '镜头卡 `brand-ink-open` 的类型/用途与 S1 对应：开场字标墨印压印 + 打字机副标。', ['S1', 'storyboard'], ['skills/pipelines/shot-library/shots/opening/brand-ink-open.md', 'evidence/v5/T1/storyboard.plan.json', 'evidence/v5/T1/qa/qa-plan.json']),
  src('C-S18', '镜头卡 `spotlight-hero-card` 的用途与 S2 对应：聚光灯扫过锁定单一主角（产品 hero）。', ['S2', 'storyboard'], ['skills/pipelines/shot-library/shots/opening/spotlight-hero-card.md', 'evidence/v5/T1/storyboard.plan.json']),
  src('C-S19', '镜头卡 `paper-title-card` 的用途与 S3 对应：纸感标题卡 + 单句压印 + 一处 accent 下划线。', ['S3', 'storyboard'], ['skills/pipelines/shot-library/shots/typography/paper-title-card.md', 'evidence/v5/T1/storyboard.plan.json']),
  src('C-S20', '镜头卡 `type-and-filter` 的用途与 S4 对应：打字输入 + 筛选结果标签的动作演示。', ['S4', 'storyboard'], ['skills/pipelines/shot-library/shots/interaction/type-and-filter.md', 'evidence/v5/T1/storyboard.plan.json']),
  src('C-S21', '镜头卡 `chart-live-moves` 的用途与 S5 对应：生长对比条 + delta chip 的数据叙事版式。', ['S5', 'storyboard'], ['skills/pipelines/shot-library/shots/data/chart-live-moves.md', 'evidence/v5/T1/storyboard.plan.json']),
  src('C-S22', '镜头卡 `outro-group-photo-launch` 的用途与 S6 对应：元素汇聚/合影式收束 + CTA。', ['S6', 'storyboard'], ['skills/pipelines/shot-library/shots/outro/outro-group-photo-launch.md', 'evidence/v5/T1/storyboard.plan.json']),
  src('C-S23', '6 张唯一镜头库卡被选入（hits 6/6）：brand-ink-open、spotlight-hero-card、paper-title-card、type-and-filter、chart-live-moves、outro-group-photo-launch；计划总长 15.8 s → 重定时为 15.0 s。', ['storyboard'], ['evidence/v5/T1/storyboard.plan.json', 'evidence/v5/T1/build/plan-storyboard.mjs', 'skills/pipelines/shot-library/library.mjs']),
  src('C-S24', '双门 QA 判定：pre_compose PASS（7/7 checks），post_render PASS（16/16 checks，violations []，warnings []），结论 PASS（attempt 2）。阈值来自 policies/qa-policy.yaml；T1 交付 profile 只把 1080×1920 加入 allowed_resolutions，其余阈值未变。', ['qa'], ['policies/qa-policy.yaml', 'evidence/v5/T1/qa/qa-policy.t1.yaml', 'evidence/v5/T1/qa/qa-report.json', 'evidence/v5/T1/qa/qa-pre-compose.json', 'evidence/v5/T1/qa/qa-post-render.json', 'evidence/v5/T1/qa/attempts/attempt-1/qa-report.json']),
  src('C-S25', '成片技术规格：15.0 s、1080×1920、24 fps、H.264 (h264) + AAC 48 kHz stereo；360 帧；6 条采样帧全部 ok（0 black / 0 corrupt）。', ['qa', 'deliverable'], ['evidence/v5/T1/qa/qa-post-render.json', 'evidence/v5/T1/qa/qa-report.json', 'deliverables/v5/T1/04_T1_15s_product_short.mp4']),
  src('C-S26', '字幕对齐：6 条字幕（cue_count 6，valid 6）；voice_coverage 0.9979（阈值 ≥0.98）、subtitle_coverage 0.9993（阈值 ≥0.98）；音轨 voiced_ratio 0.7157，integrated −17 LUFS，true peak −2.7 dBFS。', ['qa', 'subtitles'], ['evidence/v5/T1/qa/qa-post-render.json', 'evidence/v5/T1/qa/qa-report.json', 'deliverables/v5/T1/05_subtitles.srt', 'deliverables/v5/T1/assets/audio/narration_timeline.json']),
  proc('C-P27', '4 条底片由真实 AI 视频模型 happywan 生成（qwen_video_generate），非现有素材；每次成功调用 taskId/requestId/文件字节数均记录。', ['assets/clips'], ['evidence/v5/T1/source-review/video-generation.manifest.jsonl', 'evidence/v5/T1/calls.json']),
  proc('C-P28', '封面 `02_cover.png` 为程序化合成的 3:4 图（取 happywan 静物底片 3.10 s 帧 + 暗部渐变 + 衬线标题 + DRAFT 提示），非 Qwen 图片模型输出；5 个图片模型 403 的尝试已记录，另 1 次为 output_dir 本地校验拒绝。', ['封面', 'assets/images'], ['evidence/v5/T1/build/t1_visual.py', 'evidence/v5/T1/calls.json', 'deliverables/v5/T1/02_cover.png']),
  proc('C-P29', '口播为 edge-tts 合成语音 zh-CN-XiaoxiaoNeural @+16%（非真人），共 31 次合成调用（1 测试 + 5 轮 × 6 句：+3%/+8%/+15%/+5%/+16%），成片只用 +16% 的 vo01..06；中间轮被覆盖，仅留在调用记录。', ['assets/audio', 'VO-1..6'], ['evidence/v5/T1/calls.json', 'evidence/v5/T1/build/audio-build-report.json', 'deliverables/v5/T1/assets/audio/vo01.mp3']),
  proc('C-P30', '配乐为 numpy 合成 sine pad（无外部采样/无版权素材），且只垫在 6 个口播窗口内（8 ms 余弦门控），因此口播间隙是真空静音；这是 attempt-2 相对 attempt-1 的修复。', ['assets/audio'], ['evidence/v5/T1/build/audio-build-report.json', 'evidence/v5/T1/build/t1_audio.py', 'evidence/v5/T1/qa/qa-report.json']),
  proc('C-P31', '全片按「假设草案」标识：所有 6 镜均带 DRAFT/假设 声明或片尾统一声明；S5 有 4 处「假设/非实测/非功效证据/真实产品数据包缺失」声明；片尾声明「画面为 AI 合成示意 · 非实拍」。', ['全片 6 镜'], ['evidence/v5/T1/build/t1_visual.py', 'deliverables/v5/T1/01_script-and-copy.md', 'deliverables/v5/T1/assets/frames/contact-sheet.jpg']),
  src('C-P32', '真实产品数据包缺失（已查：organization/ 仅 departments/members/roles；knowledge/ 无产品包，仅 research-briefs/来源清单；全库检索「月光/月亮/睡眠抱枕/Moonlit Hug」无创始人产品资料，仅需求文档与旧演示案例）→ 本单产品事实全部按 hypothesis 处理。', ['order', 'pack'], ['evidence/v5/T1/order.json', 'docs/v5/T1.md', 'docs/v5/requirements-v5.md']),
  proc('C-P33', '创始人 G1/G2 签字 PENDING（无签名/无验收）：`evidence/v5/T1/founder-acceptance.json` status=PENDING, signed=false, signature=null。', ['order', 'acceptance'], ['evidence/v5/T1/founder-acceptance.json', 'evidence/v5/T1/order.json']),
  proc('C-P34', '成本「未确认」：工具回执未披露 happywan/其他调用计费；未编造金额（actual_usd=null, status=未确认）。', ['order', 'calls'], ['evidence/v5/T1/calls.json', 'evidence/v5/T1/order.json']),
];
const citationSummary = {
  total: citationItems.length,
  covered: citationItems.filter(c => c.covered).length,
  unsupported: citationItems.filter(c => !c.covered).length,
  hypothesis: citationItems.filter(c => c.type === 'hypothesis').length,
  sourced: citationItems.filter(c => c.type === 'sourced').length,
  process: citationItems.filter(c => c.type === 'process').length,
  coverage_ratio: +(citationItems.filter(c => c.covered).length / citationItems.length).toFixed(4),
  coverage_pct: +(100 * citationItems.filter(c => c.covered).length / citationItems.length).toFixed(2),
};
const citationsDoc = {
  schema: 'armywan.citations.v1',
  order_id: ORDER_ID,
  generated_at: COMPLETED,
  rule: 'requirements-v5 §10：每一句事实性表述要么有来源，要么明确标 hypothesis；本文件登记全部可检出的事实/主张/素材断言。hypothesis = 声明为假设（画面已显著标注），不代表已核实；sourced = 仓库内可核来源；process = 生产过程中可复验的客观事实。',
  summary: citationSummary,
  unsupported: [],
  items: citationItems,
};
writeJson(path.join(EV, 'citations.json'), citationsDoc);

// ------------------------------------------------------------------ timeline
const events = [
  ['13:17:37', 'intake', '收到 T1 订单（team lead 对话式派单 + team task-11 rev2）；开始阅读 requirements-v5。', '会话时间戳 m00004；team_task_list task-11'],
  ['13:21:33', 'intake', 'T1 交付/证据工作目录建立。', 'deliverables/v5/T1、evidence/v5/T1 目录 mtime 13:21:33'],
  ['13:21:34', 'assets', 'qwen_image_generate 第 1 次：output_dir 在会话工作区外，被本地校验拒绝（未触达 provider）。', 'calls.json IMG-01'],
  ['13:21:45', 'assets', 'qwen_image_generate（wan2.7-image-pro）→ HTTP 403。', 'calls.json IMG-02'],
  ['13:22:13', 'assets', 'qwen_image_generate（qwen-image-3.0-pro）→ HTTP 403。', 'calls.json IMG-03'],
  ['13:22:23', 'assets', 'qwen-image-2.0-pro → HTTP 403；同时边缘 TTS 测试 test_tts.mp3（−4%，3.768 s）成功。', 'calls.json IMG-04 / TTS-01；test_tts.vtt mtime'],
  ['13:22:30', 'assets', 'qwen-image-2.0 / wan2.7-image → HTTP 403；wan3.0-video → HTTP 403。', 'calls.json IMG-05, VID-01'],
  ['13:25:35', 'assets', 'happywan 视频 1 成功 → video_20270101_132535_1.mp4（720P，2,803,058 B）。', 'source-review/video-generation.manifest.jsonl'],
  ['13:25:39', 'assets', 'qwen-image-2.0 → HTTP 403（最后一次图片尝试；共 5 个模型被拒）。', 'calls.json IMG-06'],
  ['13:28:20', 'assets', 'happywan 视频 2 成功 → video_20270101_132820_1.mp4（720P，4,258,235 B）。', 'manifest.jsonl'],
  ['13:28:28', 'assets', 'happywan 视频 3 成功 → video_20270101_132828_1.mp4（1080P，10,372,904 B）。', 'manifest.jsonl'],
  ['13:28:48', 'assets', 'happywan 视频 4 成功 → video_20270101_132848_1.mp4（720P，3,423,082 B）。', 'manifest.jsonl'],
  ['13:29:52', 'assets', 'qwen_vision_inspect 复核 4 条底片 12 帧拼图，确定可用窗口；记录抱枕形态不一致缺陷。', 'calls.json VIS-01'],
  ['13:30:06', 'assets', 'edge-tts +3%：初版 6 句（line01–06，总 19.2 s，含尾静音）→ 需缩短文案。', 'calls.json TTS-02；stage audio mtimes'],
  ['13:30:19', 'assets', 'line01–06 最后一句落盘（13:30:06–13:30:19）。', 'stage audio mtimes'],
  ['13:31:05', 'assets', 'edge-tts +8%：改写后 6 句（vo01–06，总 15.072 s）→ 仍偏长，弃用（文件后被覆盖）。', 'calls.json TTS-03'],
  ['13:31:24', 'assets', 'edge-tts +15%：6 句（总 14.28 s）→ 确定语音段边界。', 'calls.json TTS-04'],
  ['13:31:59', 'assets', 'edge-tts +5%：6 句评估更慢语速 → 总长偏长，未采用。', 'calls.json TTS-05'],
  ['13:34:43', 'assets', 'edge-tts +16% 定稿 6 句成功（vo01–06，13:34:43–13:34:57，最终使用）。', 'calls.json TTS-06；deliverables/v5/T1/assets/audio/vo01..06.mp3 mtime'],
  ['13:38:00', 'assets', 'qwen_vision_inspect 复核裁剪候选帧，确认各镜 source window。', 'calls.json VIS-02（时间近似）'],
  ['13:40:11', 'plan', 'plan-storyboard.mjs 运行，调用 shot-library planStoryboard（autonomous）。', 'build/plan-storyboard.mjs mtime'],
  ['13:40:15', 'plan', 'storyboard.plan.json 落盘：6 卡、hits 6/6、计划 15.8 s/474 帧。', 'evidence/v5/T1/storyboard.plan.json'],
  ['13:44:00', 'compose', '首轮成片静帧 qwen 视觉评审：列出 S3/S5 留白、S5 溢出、S6 标题、字幕条对比度、kicker 间距等问题。', 'calls.json VIS-03（时间近似）；evidence/v5/T1/inspect/ 早期静帧'],
  ['13:46:25', 'compose', '开始落盘修复轮静帧（still_00.10_s1 等）。', 'inspect/ mtimes'],
  ['13:50:00', 'compose', '修复后静帧复审（qwen vision）；主要问题已修复，保留小字低对比提示。', 'calls.json VIS-04（时间近似）'],
  ['13:51:49', 'compose', 't1_visual.py 终稿（帧合成器）落盘。', 'build/t1_visual.py mtime'],
  ['13:52:03', 'compose', '封面 02_cover.png（1080×1440，程序化合成）落盘。', '02_cover.png mtime'],
  ['13:52:53', 'compose', '成片画面 T1_video_only.mp4 渲染完成（360 帧、15.0 s）+ 05_subtitles.srt 生成。', 'assets/video/T1_video_only.mp4 / 05_subtitles.srt mtime；logs/render-video.log'],
  ['13:52:55', 'compose', '05_subtitles.vtt 落盘 → 首个完整可审草稿时点（draft_ready_at）。', '05_subtitles.vtt mtime'],
  ['13:56:14', 'qa1', 'T1 QA profile qa-policy.t1.yaml 落盘：基于 policies/qa-policy.yaml，仅 allowed_resolutions 追加 1080×1920。', 'qa/qa-policy.t1.yaml'],
  ['13:56:43', 'qa1', 'QA 从成片抽取 6 采样帧（1.25/3.75/6.25/8.75/11.25/13.75 s）并输出静帧。', 'qa/qa-frames/；assets/frames/'],
  ['13:57:06', 'qa1', 'QA attempt-1 结论 FAIL：post_render 违规 SUBTITLE_VOICE_COVERAGE_LOW（voice_coverage 0.7261 < 硬阈值 0.9，连续 BGM 让全程被判 voiced）。', 'qa/attempts/attempt-1/qa-report.json'],
  ['13:57:29', 'fix', '纯口播测试 vo_only_test.wav：纯口播 voiced 约 10.72 s，确认问题来自连续 pad 铺底。', 'build/vo_only_test.wav mtime；_probe_audio.mjs'],
  ['13:57:55', 'fix', '修改 t1_audio.py：pad 改为只垫 6 个口播窗口（8 ms 余弦门控）。', 'build/t1_audio.py mtime'],
  ['13:58:03', 'fix', '合成 pad + 重混：bgm_pad_synthetic...wav、T1_final_mix_48k_stereo.wav（−17.0 LUFS，峰值 −2.7 dBFS）。', 'build/audio-build-report.json；audio mtimes 13:58:02–03'],
  ['13:58:12', 'qa2', '重封装成片：h264 画面 copy + final_mix → AAC 192k（ffmpeg）；mux 日志开始。', 'logs/mux.log；T1_final_mix...；run-qa.mjs'],
  ['13:58:13', 'qa2', '最终 MP4 落盘：04_T1_15s_product_short.mp4（6,843,389 B）。', 'deliverables/v5/T1/04_T1_15s_product_short.mp4 mtime'],
  ['13:58:17', 'qa2', 'QA attempt-2 结论 PASS：pre_compose PASS（7/7）、post_render PASS（16/16，0 violation / 0 warning）；voice_cov 0.9979、subtitle_cov 0.9993；decision log 追加。', 'qa/qa-report.json；qa/decision-log.jsonl mtime'],
  ['13:59:53', 'qa2', 'qwen_vision_inspect 终审成片 6 采样帧 → PASS（frame-3/5 小字对比度提示，非阻断）。', 'calls.json VIS-05'],
  ['14:00:18', 'report', 'gen-qa-docs.mjs 写入；06_qa-report.md/.html 生成，并复制到 evidence/v5/T1/qa/。', 'build/gen-qa-docs.mjs mtime；06_qa-report.md/html'],
  ['14:00:47', 'report', 'Edge headless 打印 06_qa-report.pdf（约 4 页，6 张 QA 帧内嵌）。', '06_qa-report.pdf mtime'],
  ['14:06:56', 'report', '01_script-and-copy.md 定稿（脚本/口播/逐镜文案/依据/限制）。', 'deliverables/v5/T1/01_script-and-copy.md mtime'],
  ['14:07:11', 'report', '03_storyboard.md 定稿（6 分镜 × 镜头卡 id/用法/窗口/重定时）。', 'deliverables/v5/T1/03_storyboard.md mtime'],
  [localIso(now).slice(11, 19), 'report', 'order.json / calls.json / citations.json / timeline.json / manifest.json / index.json / founder-acceptance.json 与 docs/v5/T1.md 落盘；交付完成，进入 founder G1/G2 PENDING 验收等待。', 'evidence/v5/T1/order.json 等 mtime'],
];
const phases = [
  { id: 'P0_intake', name: '接单与阅读需求', start: T0, end: '2027-01-01T13:21:34+08:00' },
  { id: 'P1_assets', name: '工具探测 / 底片生成 / 源素材评审 / TTS 选型', start: '2027-01-01T13:21:34+08:00', end: '2027-01-01T13:34:57+08:00' },
  { id: 'P2_plan', name: '镜头库选卡与 6 分镜重定时', start: '2027-01-01T13:34:57+08:00', end: '2027-01-01T13:40:15+08:00' },
  { id: 'P3_compose', name: '帧合成器编写 / 首轮视觉评审返工 / 渲染 / 字幕', start: '2027-01-01T13:40:15+08:00', end: '2027-01-01T13:52:55+08:00' },
  { id: 'P4_qa_attempt1', name: 'QA attempt-1（抽帧/双门）→ FAIL 语音覆盖', start: '2027-01-01T13:52:55+08:00', end: '2027-01-01T13:57:06+08:00' },
  { id: 'P5_fix_audio', name: '返工：pad 门控到 6 个口播窗 + 重混', start: '2027-01-01T13:57:06+08:00', end: '2027-01-01T13:58:03+08:00' },
  { id: 'P6_remux_qa2', name: '重封装 + QA attempt-2 → PASS + 视觉终审', start: '2027-01-01T13:58:03+08:00', end: '2027-01-01T13:59:53+08:00' },
  { id: 'P7_report', name: 'QA 报告 md/html/pdf、脚本、故事板、订单证据与交付文档', start: '2027-01-01T13:59:53+08:00', end: COMPLETED },
].map(p => ({ ...p, duration_min: min(p.start, p.end) }));

const timelineDoc = {
  schema: 'armywan.t1.timeline.v1',
  order_id: ORDER_ID,
  timezone: 'Asia/Shanghai (+08:00)',
  started_at: T0,
  draft_ready_at: TDRAFT,
  completed_at: COMPLETED,
  elapsed: {
    total_min: min(T0, COMPLETED),
    to_draft_min: min(T0, TDRAFT),
    from_draft_to_complete_min: min(TDRAFT, COMPLETED),
    manual_wait_min: 0,
    acceptance_wait: 'NOT_STARTED_COUNTING — 交付后进入 founder G1/G2 PENDING；签字/验收等待不计入制作耗时，也未完成。',
  },
  clock_note: 'started_at 取自会话首条 T1 指令时间 13:17:37（system time sample）；其余事件时间取自文件 mtime / 调用日志 / manifest createdAt；少数视觉复核对齐到分钟（events 中标注）。draft_ready_at=13:52:53 为画面+Srt 首个完整可审草稿落盘时点。',
  phases,
  events: events.map(([at, phase, event, evidence]) => ({ at: at.includes('T') ? at : `2027-01-01T${at}+08:00`, phase, event, evidence })),
  manual_wait: { minutes: 0, note: '本单为自治单：制作过程中无人工确认/人工等待，没有 G1/G2 门禁阻断制作（签字仍 PENDING，未开始）。' },
};
writeJson(path.join(EV, 'timeline.json'), timelineDoc);

// ------------------------------------------------------------------ order
const deliverablesMap = {
  video: 'deliverables/v5/T1/04_T1_15s_product_short.mp4',
  final_video: 'deliverables/v5/T1/04_T1_15s_product_short.mp4',
  mp4: 'deliverables/v5/T1/04_T1_15s_product_short.mp4',
  cover: 'deliverables/v5/T1/02_cover.png',
  cover_image: 'deliverables/v5/T1/02_cover.png',
  poster: 'deliverables/v5/T1/02_cover.png',
  srt: 'deliverables/v5/T1/05_subtitles.srt',
  subtitle: 'deliverables/v5/T1/05_subtitles.srt',
  subtitles: 'deliverables/v5/T1/05_subtitles.srt',
  vtt: 'deliverables/v5/T1/05_subtitles.vtt',
  script: 'deliverables/v5/T1/01_script-and-copy.md',
  script_md: 'deliverables/v5/T1/01_script-and-copy.md',
  storyboard: 'deliverables/v5/T1/03_storyboard.md',
  storyboard_md: 'deliverables/v5/T1/03_storyboard.md',
  qa_report: 'deliverables/v5/T1/06_qa-report.md',
  qa_report_md: 'deliverables/v5/T1/06_qa-report.md',
  qa_report_html: 'deliverables/v5/T1/06_qa-report.html',
  qa_report_pdf: 'deliverables/v5/T1/06_qa-report.pdf',
  qa_report_json: 'deliverables/v5/T1/06_qa-report.json',
  qa_frames_dir: 'deliverables/v5/T1/assets/frames',
  qa_frames_contact_sheet: 'deliverables/v5/T1/assets/frames/contact-sheet.jpg',
  cover_source_frame: 'deliverables/v5/T1/assets/frames/shot-02_spotlight-hero-card.jpg',
  readme: 'deliverables/v5/T1/README.md',
  raw_video_only: 'deliverables/v5/T1/assets/video/T1_video_only.mp4',
  raw_content_clips_dir: 'deliverables/v5/T1/assets/clips',
  raw_audio_dir: 'deliverables/v5/T1/assets/audio',
};

const qaReport = readJson(path.join(EV, 'qa', 'qa-report.json'));
const qaPost = readJson(path.join(EV, 'qa', 'qa-post-render.json'));
const audioReport = readJson(path.join(EV, 'build', 'audio-build-report.json'));

const roles = [
  { role: 'order_owner / 总控（派单与交卷接收）', agent: 'v5-lead（team lead）', observed: true, participation: '通过对话下达 T1 制作要求并接收交卷；未参与脚本/素材/剪辑制作，未签字。' },
  { role: 'producer / 制作执行（管家角色）', agent: 'v5-t1-video', observed: true, participation: '选卡、脚本、TTS、视频生成、帧合成、剪辑、混音、QA、证据与文档全部由本 agent 亲自执行。' },
  { role: 'delivery checker（只读独立校验）', agent: 'v5-ledger', observed: true, participation: '独立提出 checkT1 字段要求并复跑 tools/check-v5-delivery.mjs；未参与制作、未签字。' },
  { role: 'visual reviewer（视觉 QA 模型）', agent: 'qwen_vision_inspect', model_label: 'qwen3.8-flash', observed: true, participation: '5 次视觉复核：源底片/裁剪/首轮静帧/修复复审/成片 QA 帧（calls.json VIS-01..05）。' },
  { role: 'founder / 验收签字（需求指定的验收人）', agent: 'roma wan（创始人）', observed: false, participation: '未参与；G1（方向/脚本/素材口径）与 G2（成片验收）均 PENDING，无任何签字。' },
];

const models = [
  { model: 'happywan', via: 'qwen_video_generate', outcome: '4/4 成功（VID-02..05），4 条底片进入成片；5 s 720P×3 + 1080P×1，无音轨。' },
  { model: 'wan3.0-video', via: 'qwen_video_generate', outcome: '1 次 HTTP 403，无产物。' },
  { model: 'qwen-image-3.0-pro', via: 'qwen_image_generate', outcome: '1 次 HTTP 403，无产物。' },
  { model: 'qwen-image-2.0-pro', via: 'qwen_image_generate', outcome: '1 次 HTTP 403，无产物。' },
  { model: 'qwen-image-2.0', via: 'qwen_image_generate', outcome: '2 次 HTTP 403（13:22:30、13:25:39），无产物。' },
  { model: 'wan2.7-image', via: 'qwen_image_generate', outcome: '1 次 HTTP 403；wan2.7-image-pro 另 2 次：1 次本地校验未触达、1 次 HTTP 403。无产物。' },
  { model: 'qwen3.8-flash（工具返回的视觉模型标签）', via: 'qwen_vision_inspect', outcome: '5 次视觉复核（calls.json VIS-01..05）。' },
  { model: 'edge-tts zh-CN-XiaoxiaoNeural', via: 'py -3 -m edge_tts', outcome: '31 次合成调用（1 测试 + 5 轮×6 句）；成片仅用 +16% 的 vo01..06。' },
  { model: 'Pillow 12.3.0 + numpy（本地程序化）', via: 'evidence/v5/T1/build/t1_visual.py, t1_audio.py', outcome: '全部排版/图形/动画帧、合成 pad、封面、混音；非 AI 模型调用。' },
  { model: 'ffmpeg 9.0.2 / ffprobe', via: 'local CLI', outcome: '抽帧/探测/重封装/QA；无 API 费用。' },
  { model: 'ArmyWan QA engine（packages/qa）', via: 'evidence/v5/T1/build/run-qa.mjs', outcome: 'pre-compose + post-render 双门、抽帧、音轨/字幕覆盖实际计算；attempt-1 FAIL / attempt-2 PASS。' },
];

const order = {
  schema: 'armywan.order.v5',
  order_id: ORDER_ID,
  deliverable_id: DELIVERABLE_ID,
  type: 'T1',
  title: 'T1 · 15 秒产品短视频《月光睡眠抱枕》— 假设草案（DRAFT / HYPOTHESIS）',
  status: 'DRAFT_PENDING_FOUNDER_ACCEPTANCE',
  status_label: 'DRAFT · HYPOTHESIS 提案 — G1/G2 PENDING，未验收，不可对外发布',
  source: 'chat',
  source_detail: '对话式发起：team lead 在会话中下达 T1 制作指令；team task-11（rev2）为同一订单的任务卡。',
  original_words: originalWords,
  original_words_source: 'team lead 对话派单原文（2027-01-01 13:17 会话）。注：未在本次委派上下文中收到更早的人类原话，故以所收到的派单原文为 original words，未编造。',
  original_words_language: 'en',
  order_created_at: T0,
  started_at: T0,
  draft_ready_at: TDRAFT,
  completed_at: COMPLETED,
  timezone: 'Asia/Shanghai (+08:00)',
  task_family: 'T1 / short_video / product_short_15s',
  task_ref: 'team task-11 (rev2)',
  phase: 'delivered_pending_founder_acceptance',
  timestamps: {
    order_created_at: T0,
    draft_ready_at: TDRAFT,
    completed_at: COMPLETED,
    started_at: T0,
    timezone: 'Asia/Shanghai (+08:00)',
    total_min: min(T0, COMPLETED),
    to_draft_min: min(T0, TDRAFT),
    manual_wait_min: 0,
    clock_note: 'order_created_at = 会话首条 T1 指令时间 13:17:37；draft_ready_at = 画面+Srt 首个完整草稿落盘 13:52:53；completed_at = 订单证据落盘时刻。无人工等待；G1/G2 验收等待从 completed_at 起为 PENDING，未计入。',
  },
  timeline_file: 'evidence/v5/T1/timeline.json',
  phases: phases.map(p => ({ id: p.id, name: p.name, start: p.start, end: p.end, duration_min: p.duration_min })),
  timeline: timelineDoc.events,
  manual_wait: { minutes: 0, note: '自治执行，无人工确认等待；G1/G2 尚未开始/未签字。' },
  roles,
  models,
  callCount,
  calls_file: 'evidence/v5/T1/calls.json',
  callCountBreakdown: {
    total_observed_invocations: callCount,
    call_records: calls.length,
    image_generation_tool_invocations: 6,
    image_generation_provider_calls: 5,
    image_generation_succeeded: 0,
    video_generation_tool_invocations: 5,
    video_generation_succeeded: 4,
    video_generation_http403: 1,
    vision_review_invocations: 5,
    tts_synthesis_invocations: ttsInvocations,
    paid_generation_tool_invocations: 11,
    provider_reached_invocations: providerCallsAll,
    note: '图像：6 次工具调用=1 次本地 output_dir 校验拒绝+5 次 provider 403；视频：5 次=1 次 403+4 次 happywan 成功；视觉：5 次 qwen_vision_inspect；TTS：31 次 edge-tts（1 测试 + 5 轮×6 句）。总观测调用=47。',
  },
  cost: {
    currency: 'USD', status: '未确认', actual_usd: null, estimated_usd: null, known: false,
    note: '生成工具回执未披露计费/用量，happywan 4 次成功调用与其余被拒调用费用未确认；不编造金额。edge-tts 官方免费通道；本地合成/QA 无费用。',
    calls_file: 'evidence/v5/T1/calls.json',
  },
  reworkCount: 1,
  rework: [
    {
      round: 1,
      stage: 'post_render QA',
      trigger: 'attempt-1 FAIL — SUBTITLE_VOICE_COVERAGE_LOW: voice_coverage 0.7261 < hard minimum 0.9（连续 BGM pad 让 14.76 s 全程被 silencedetect 判 voiced，而字幕只覆盖 10.72 s）',
      evidence: ['evidence/v5/T1/qa/attempts/attempt-1/qa-report.json', 'evidence/v5/T1/qa/attempts/attempt-1/qa-post-render.json'],
      fix: 't1_audio.py：合成 pad 改为只垫在 6 个口播窗口内（8 ms 升余弦门控）；重混 → 重封装 → 重跑 QA attempt-2',
      result: 'attempt-2 PASS：voice_coverage 0.9979、subtitle_coverage 0.9993、0 violation / 0 warning',
      evidence_after: ['evidence/v5/T1/qa/qa-report.json', 'evidence/v5/T1/qa/decision-log.jsonl'],
    },
  ],
  rework_other: {
    qa_rounds: 1,
    visual_review_rounds: 1,
    script_voice_batches: 6,
    note: '正式 QA 返工 1 轮（attempt-1→attempt-2）。另有 1 轮视觉评审后返工（未计入 QA reworkCount）与 6 轮 TTS/文案试验（1 测试+5 批）。',
  },
  qaStatus: 'PASS',
  qa: {
    status: 'PASS', verdict: 'PASS', conclusion: 'PASS',
    subtitle_alignment: true, subtitleAlignment: true, subtitle_sync: true,
    attempts: 2, first_attempt: 'FAIL', final_attempt: 'PASS',
    pre_compose: 'PASS', post_render: 'PASS',
    voice_coverage: qaPost.subtitles.voice_coverage,
    subtitle_coverage: qaPost.subtitles.subtitle_coverage,
    report: 'evidence/v5/T1/qa/qa-report.json',
    report_md: 'deliverables/v5/T1/06_qa-report.md',
    report_html: 'deliverables/v5/T1/06_qa-report.html',
    report_pdf: 'deliverables/v5/T1/06_qa-report.pdf',
    pre_compose_file: 'evidence/v5/T1/qa/qa-pre-compose.json',
    post_render_file: 'evidence/v5/T1/qa/qa-post-render.json',
    frames_dir: 'evidence/v5/T1/qa/qa-frames',
    decision_log: 'evidence/v5/T1/qa/decision-log.jsonl',
    attempt_1_report: 'evidence/v5/T1/qa/attempts/attempt-1/qa-report.json',
    policy: 'evidence/v5/T1/qa/qa-policy.t1.yaml',
    policy_base: 'policies/qa-policy.yaml',
    policy_delta: 'policies/qa-policy.yaml 的副本，仅在 post_render.video.allowed_resolutions 追加 {width:1080,height:1920}；其余阈值不变（原策略只允许 320×180 占位档）。base policy 未改。',
    policy_sha256: qaReport.policy.sha256,
    verdict_scope: 'QA 双门 PASS 只表示技术/版式/音轨/字幕对齐通过，不代表事实核实、合规批准或创始人验收。',
  },
  subtitleAlignment: true,
  citation_coverage: {
    ratio: citationSummary.coverage_ratio,
    covered: citationSummary.covered,
    total: citationSummary.total,
    unsupported: citationSummary.unsupported,
    percent: citationSummary.coverage_pct,
    hypothesis_items: citationSummary.hypothesis,
    sourced_items: citationSummary.sourced,
    process_items: citationSummary.process,
    file: 'evidence/v5/T1/citations.json',
    note: 'hypothesis 项按 §10 以显著声明作为覆盖（非事实核实）；全部 34/34 有登记。',
  },
  realVsSynthetic: {
    label: 'SYNTHETIC_PRODUCTION + HYPOTHESIS_DRAFT',
    summary: '真实工具运行产物，但内容是 AI 合成 + 程序化排版 + 合成语音/音乐的「假设草案」：不是实拍，不含真实产品数据，无真人证言，未验收。',
    realToolCalls: ['happywan 视频生成 4 次成功（qwen_video_generate，真实 API 调用）', 'edge-tts 31 次合成调用（真实在线 TTS）', 'qwen_vision_inspect 5 次视觉复核（真实多模态模型）', 'ffmpeg 9.0.2 抽帧/探测/封装', 'ArmyWan packages/qa 真实双门 QA（attempt-1 FAIL → attempt-2 PASS）', 'qwen_image_generate 5 个模型均 HTTP 403（真实失败，未出图）'],
    syntheticElements: ['4 条 AI 生成底片 assets/clips/*.mp4（happywan）', 'edge-tts 合成口播 assets/audio/vo*.mp3（非真人）', 'numpy 合成 pad assets/audio/bgm_pad_synthetic_48k_stereo.wav', '全部排版/图形/动画帧（Pillow/numpy，t1_visual.py）', '程序化封面 02_cover.png（基于 AI 底片帧）'],
    notReal: ['真实产品（月光睡眠抱枕为假设示例）', '真实产品数据包/规格/价格/功效/用户评价', '实拍人物/实拍产品/真人配音', '真实投放表现数据（S5 全部数字为假设示意）', '创始人 G1/G2 签字/验收', '已确认的成本金额'],
    containsSynthetic: true, containsAIGenerated: true, isDraftHypothesis: true,
    hypothesisData: true, founderAccepted: false, canPublish: false,
    dataPackStatus: 'MISSING',
    disclaimerOnScreen: true,
    disclaimerTexts: ['假设草案 DRAFT · 非真实产品数据', '画面：AI 合成示意 · 非实拍', '概念草案 DRAFT — 假设产品，非真实在售 · 示意文案', '假设情景 · 非实测 · 仅作版式演示', '示意数据 · 非实测、非功效证据 · 仅用于演示版式', '真实产品数据包缺失：数值为假设，不代表本产品或任何真实效果', '概念草案 · 假设产品，非真实在售商品 · 画面为 AI 合成示意'],
    note: 'realVsSynthetic 非空且为对象；order 顶层未标 synthetic=true —— 本单是真实工具链跑出的合成内容草案，不是伪造真实素材。',
  },
  provenance: {
    order_id: ORDER_ID, generated_at: COMPLETED,
    working_dir: 'E:/ArmyWan', host: 'Windows',
    evidence_index: 'evidence/v5/T1/index.json',
    manifest: 'evidence/v5/T1/manifest.json',
    calls: 'evidence/v5/T1/calls.json',
    citations: 'evidence/v5/T1/citations.json',
    timeline: 'evidence/v5/T1/timeline.json',
    storyboard_plan: 'evidence/v5/T1/storyboard.plan.json',
    qa_report: 'evidence/v5/T1/qa/qa-report.json',
    founder_acceptance: 'evidence/v5/T1/founder-acceptance.json',
    scripts: ['evidence/v5/T1/build/t1_visual.py', 'evidence/v5/T1/build/t1_audio.py', 'evidence/v5/T1/build/plan-storyboard.mjs', 'evidence/v5/T1/build/run-qa.mjs', 'evidence/v5/T1/build/gen-qa-docs.mjs', 'evidence/v5/T1/build/write-order-evidence.mjs'],
    raw_inputs: {
      base_clips: ['assets/clips/video_20270101_132535_1.mp4', 'assets/clips/video_20270101_132820_1.mp4', 'assets/clips/video_20270101_132828_1.mp4', 'assets/clips/video_20270101_132848_1.mp4'],
      voice: 'assets/audio/vo01..06.mp3 (edge-tts synthetic; +16%)',
      music: 'assets/audio/bgm_pad_synthetic_48k_stereo.wav (numpy synthetic pad; gated)',
      final_mix: 'assets/audio/T1_final_mix_48k_stereo.wav',
      video_only: 'assets/video/T1_video_only.mp4',
    },
    tool_versions: { ffmpeg: '9.0.2-full_build', pillow: '12.3.0', edge_tts: '7.2.7', node: process.version },
    note: '生产事实均可由 manifest 的 sha256 + 构建脚本复验。',
  },
  product_data: {
    found: false,
    actual_product_name: null,
    treated_as: 'HYPOTHESIS_DRAFT — 示例产品「月光睡眠抱枕 / MOONLIT HUG」为假设，不是创始人提供的真实产品',
    searched: ['E:/ArmyWan/organization/ → 仅 departments/members/roles 等；无产品资料', 'E:/ArmyWan/knowledge/ → research-briefs 缓存、sources.yaml、research-sources.yaml；无产品数据包', 'E:/ArmyWan/org/knowledge/ → 不存在', '全库关键词检索 月亮/月光/睡眠抱枕/Moonlit Hug → 仅需求文档、旧 CASE-20261230-001 演示案例与内部研究缓存，无创始人产品数据包'],
    impact: '所有产品名/卖点/场景/数字均为 hypothesis，在脚本与画面显著标注；不得作为真实产品广告对外发布。',
  },
  data_pack_status: 'MISSING',
  hypothesis: true,
  contains_synthetic_media: true,
  real: {
    tool_execution: true, video_generated_by_model: true, assets_are_synthetic_ai: true,
    qa_run_real: true, transcript_audio_is_synthetic_tts: true, cover_is_ai_image: false,
  },
  limitations: [
    '真实产品数据包缺失：产品名、形态、场景、卖点、S5 数字（30/28/6/22 min）与 S4 的 12→3 全为假设示意，无任何真实依据。',
    '抱枕形态不一致：S2 静物为方形月亮刺绣抱枕，S4/S6 为月牙形抱枕；4 条底片为 AI 合成示意，不是同一实物连续拍摄。',
    '封面不是 Qwen 图片模型输出（5 个模型 HTTP 403），而是基于 happywan 静物帧的程序化合成。',
    '口播为 edge-tts 合成语音，未做真人试听/母语审听；语速 +16% 为时长约束折衷。',
    '未做平台广告合规预检、商标/版权检索、真实投放/转化测试；未做真人用户调研。',
    '创始人 G1/G2 未签字（PENDING）；不得宣称已验收或可发布。',
    '费用未确认（happywan 计费未披露）。',
    'QA PASS 仅代表技术/版式/音轨/字幕覆盖达标，不等于事实/功效/合规通过。',
  ],
  deliverables: deliverablesMap,
  pending: [
    { gate: 'G1', what: '方向 / 脚本 / 素材口径确认（工作定义）', status: 'PENDING', signer: 'roma wan（创始人）', file: 'evidence/v5/T1/founder-acceptance.json' },
    { gate: 'G2', what: '成片验收（工作定义）', status: 'PENDING', signer: 'roma wan（创始人）', file: 'evidence/v5/T1/founder-acceptance.json' },
    { gate: 'product_data', what: '真实产品数据包（产品名/规格/卖点/可验证数据/品牌素材）', status: 'MISSING', owner: 'founder', impact: '若提供，需据此事实核查、去 hypothesis 标注并重做相应镜头/文案。' },
    { gate: 'cost', what: '成本确认', status: '未确认', note: '工具未披露计费。' },
  ],
  blockers: [
    '真实产品数据包缺失 → 只能交付假设草案（外部 blockers: 无 org/knowledge 数据；非本次会话可补齐）。',
    'qwen_image_generate 所有模型 403（API-Key restrictions）→ 封面未由生图模型产出，改用程序化合成（已记录）。',
    '创始人 G1/G2 签字尚未进行（PENDING）；不得对外发布。',
  ],
  not_claimed: ['未声称通过创始人验收', '未声称真实产品事实已核实', '未声称费用已知', '未声称无缺陷', '未声称可对外投放'],
  founder: {
    founder: 'roma wan（创始人 / 需求抬头所示验收人）',
    status: 'PENDING', signed: false, accepted: false,
    g1: 'PENDING', g2: 'PENDING',
    gate_meaning: 'G1=方向/脚本/素材口径确认；G2=成片验收（需求/治理只给了节点名，此处为管家工作定义，需创始人确认）。',
    file: 'evidence/v5/T1/founder-acceptance.json',
    note: '未伪造签名；无签名图/回执；未宣称验收通过。',
  },
  signatures: { g1: 'PENDING', g2: 'PENDING' },
  founder_acceptance: 'PENDING',
  founderSigned: false,
  accepted: false,
  generated_at: COMPLETED,
  evidence_index: 'evidence/v5/T1/index.json',
  manifest: 'evidence/v5/T1/manifest.json',
  output_language: 'zh-CN',
};
writeJson(path.join(EV, 'order.json'), order);

// ------------------------------------------------------------------ manifest + index
function walk(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) { if (name === '__pycache__') continue; out.push(...walk(p)); }
    else if (st.isFile()) out.push(p);
  }
  return out;
}
const manifestPath = path.join(EV, 'manifest.json');
const indexPath = path.join(EV, 'index.json');
const skipEvidence = new Set([manifestPath, indexPath]);
const deliverFiles = walk(DEL).map(p => ({ path: rel(p), bytes: stat(p).size, sha256: sha256(p), mtime: localIso(stat(p).mtime).replace(/\.\d{3}\+/, '+') }));
const evidenceFiles = walk(EV).filter(p => !skipEvidence.has(p)).map(p => ({ path: rel(p), bytes: stat(p).size, sha256: sha256(p), mtime: localIso(stat(p).mtime).replace(/\.\d{3}\+/, '+') }));
const totalBytes = [...deliverFiles, ...evidenceFiles].reduce((s, f) => s + f.bytes, 0);

const manifest = {
  schema: 'armywan.manifest.v5',
  order_id: ORDER_ID,
  generated_at: COMPLETED,
  algorithm: 'sha256',
  root: 'E:/ArmyWan',
  note: '本文件对 deliverables/v5/T1 与 evidence/v5/T1 下所有文件（除 manifest.json 与 index.json 自身及 __pycache__）记录 sha256/bytes/mtime。index.json 含 manifest.json 的 sha256，见 index.json.self_hashes。',
  counts: { deliverables_files: deliverFiles.length, evidence_files: evidenceFiles.length, total_files: deliverFiles.length + evidenceFiles.length, deliverable_bytes: deliverFiles.reduce((s, f) => s + f.bytes, 0), evidence_bytes: evidenceFiles.reduce((s, f) => s + f.bytes, 0), total_bytes: totalBytes },
  deliverables: deliverFiles,
  evidence: evidenceFiles,
};
writeJson(manifestPath, manifest);
const manifestSha = sha256(manifestPath);

const index = {
  schema: 'armywan.evidence-index.v5',
  order_id: ORDER_ID,
  deliverable_id: DELIVERABLE_ID,
  tier: 'T1',
  title: 'T1 · 15 秒产品短视频《月光睡眠抱枕》— 假设草案证据索引',
  status: 'DRAFT_PENDING_FOUNDER_ACCEPTANCE',
  generated_at: COMPLETED,
  quick_status: {
    deliverables_complete: true,
    playable_mp4: true, duration_s: 15.0, resolution: '1080x1920', fps: 24,
    audio_and_subtitles_aligned: true,
    qa: 'PASS (attempt 2; attempt 1 FAIL kept as rework evidence)',
    source: 'chat',
    cost: '未确认',
    callCount, reworkCount: 1,
    citation_coverage: { ratio: 1.0, covered: citationSummary.covered, total: citationSummary.total },
    real_vs_synthetic: 'AI-synthesized draft (happywan clips + edge-tts voice + numpy pad + Pillow layout); cover procedurally composed; real tool execution & real QA gates',
    product_data: 'MISSING → all product claims HYPOTHESIS',
    founder_G1: 'PENDING', founder_G2: 'PENDING',
    can_publish: false,
  },
  read_order: [
    'deliverables/v5/T1/README.md — 先读：交付包导航 + DRAFT 警示 + 限制',
    'deliverables/v5/T1/01_script-and-copy.md — 口播稿与逐镜文案',
    'deliverables/v5/T1/03_storyboard.md — 六分镜 × 镜头库卡 id/用法',
    'deliverables/v5/T1/04_T1_15s_product_short.mp4 — 成片（15.0 s，带音轨与烧录字幕）',
    'deliverables/v5/T1/06_qa-report.md / .html / .pdf — 双门 QA 报告',
    'docs/v5/T1.md — T1 交付说明与验收对照',
    'evidence/v5/T1/order.json — 订单全量元数据',
    'evidence/v5/T1/calls.json — 47 次观测调用（22 条记录）与费用未确认',
    'evidence/v5/T1/citations.json — 34/34 引用覆盖（hypothesis/sourced/process）',
    'evidence/v5/T1/timeline.json — 时间线（13:17:37 开始 → 草稿 13:52:53 → 完成）',
    'evidence/v5/T1/founder-acceptance.json — G1/G2 PENDING 占位（无签名）',
    'evidence/v5/T1/manifest.json — 全量 sha256 清单',
  ],
  deliverables: [
    { name: 'README.md', role: '交付包导航 + 重要声明', path: 'deliverables/v5/T1/README.md' },
    { name: '01_script-and-copy.md', role: '口播稿、逐镜画面文案、声明与限制', path: 'deliverables/v5/T1/01_script-and-copy.md' },
    { name: '02_cover.png', role: '3:4 封面 1080×1440（程序化合成自 hero 底片帧）', path: 'deliverables/v5/T1/02_cover.png' },
    { name: '03_storyboard.md', role: '六分镜故事板（镜头库卡 id / usage / 裁剪窗口 / 重定时）', path: 'deliverables/v5/T1/03_storyboard.md' },
    { name: '04_T1_15s_product_short.mp4', role: '成片 15.0 s / 1080×1920 / 24fps / H.264+AAC 48k；烧录字幕+音轨', path: 'deliverables/v5/T1/04_T1_15s_product_short.mp4' },
    { name: '05_subtitles.srt', role: '外挂 SRT（6 cue，与成片/口播对齐）', path: 'deliverables/v5/T1/05_subtitles.srt' },
    { name: '05_subtitles.vtt', role: 'WebVTT 同内容', path: 'deliverables/v5/T1/05_subtitles.vtt' },
    { name: '06_qa-report.md', role: 'QA 双门报告（可读文本）', path: 'deliverables/v5/T1/06_qa-report.md' },
    { name: '06_qa-report.html', role: 'QA 双门报告（HTML，内嵌 6 帧 base64）', path: 'deliverables/v5/T1/06_qa-report.html' },
    { name: '06_qa-report.pdf', role: 'QA 双门报告（PDF 打印版）', path: 'deliverables/v5/T1/06_qa-report.pdf' },
    { name: '06_qa-report.json', role: 'QA 双门报告（机器可读）', path: 'deliverables/v5/T1/06_qa-report.json' },
    { name: 'assets/frames/shot-01..06_*.jpg + contact-sheet.jpg', role: '成片采样静帧（QA 帧）与拼图；六分镜预览', path: 'deliverables/v5/T1/assets/frames/' },
    { name: 'assets/clips/*.mp4 (4)', role: 'happywan 生成的原始底片（AI 合成示意）', path: 'deliverables/v5/T1/assets/clips/' },
    { name: 'assets/audio/vo01..06.mp3 + bgm_pad_synthetic_48k_stereo.wav + T1_final_mix_48k_stereo.wav + narration_timeline.json', role: '合成口播、合成 pad、最终混音、旁白时间线', path: 'deliverables/v5/T1/assets/audio/' },
    { name: 'assets/video/T1_video_only.mp4', role: '无声画面（raw_media，渲染产物）', path: 'deliverables/v5/T1/assets/video/T1_video_only.mp4' },
  ],
  evidence: [
    { name: 'order.json', role: '订单主记录：source/original words/timeline/roles/models/calls/cost/rework/citation/QA/pending', path: 'evidence/v5/T1/order.json' },
    { name: 'manifest.json', role: '全量文件 sha256/bytes 清单', path: 'evidence/v5/T1/manifest.json' },
    { name: 'calls.json', role: '47 次观测调用（22 条记录）：图像 6、视频 5、视觉 5、TTS 31；cost 未确认', path: 'evidence/v5/T1/calls.json' },
    { name: 'provider-calls.json', role: 'calls.json 同内容别名（便于按 provider-calls 命名查找）', path: 'evidence/v5/T1/provider-calls.json' },
    { name: 'citations.json', role: '34 条主张/断言登记：hypothesis 16 / sourced 10 / process 8；coverage 34/34', path: 'evidence/v5/T1/citations.json' },
    { name: 'timeline.json', role: '事件时间线（文件 mtime / 调用日志）与阶段耗时', path: 'evidence/v5/T1/timeline.json' },
    { name: 'storyboard.plan.json', role: 'planStoryboard 原始选卡输出（6 卡，hits 6/6，15.8s→重定时）', path: 'evidence/v5/T1/storyboard.plan.json' },
    { name: 'founder-acceptance.json', role: 'G1/G2 签字 PENDING 占位（无签名）；创始人验收人 roma wan', path: 'evidence/v5/T1/founder-acceptance.json' },
    { name: 'qa/qa-report.json', role: 'QA 双门最终报告（PASS, attempt 2）', path: 'evidence/v5/T1/qa/qa-report.json' },
    { name: 'qa/qa-pre-compose.json', role: '第一门 pre-compose 原始报告（PASS）', path: 'evidence/v5/T1/qa/qa-pre-compose.json' },
    { name: 'qa/qa-post-render.json', role: '第二门 post-render 原始报告（PASS；帧/音轨/字幕指标）', path: 'evidence/v5/T1/qa/qa-post-render.json' },
    { name: 'qa/attempts/attempt-1/*', role: 'attempt-1 FAIL 原始证据（SUBTITLE_VOICE_COVERAGE_LOW 0.7261）+ 6 帧', path: 'evidence/v5/T1/qa/attempts/attempt-1/' },
    { name: 'qa/qa-frames/frame-01..06.jpg', role: '成片 QA 采样帧 1.25/3.75/6.25/8.75/11.25/13.75 s', path: 'evidence/v5/T1/qa/qa-frames/' },
    { name: 'qa/qa-policy.t1.yaml', role: 'T1 交付 QA profile（仅加 1080×1920 允许分辨率；其余阈值同 policies/qa-policy.yaml）', path: 'evidence/v5/T1/qa/qa-policy.t1.yaml' },
    { name: 'qa/qa-plan.json', role: '送入 QA 的 T1 计划（6 镜/重定时/交付字段）', path: 'evidence/v5/T1/qa/qa-plan.json' },
    { name: 'qa/decision-log.jsonl', role: 'QA 决策日志（attempt 1 & 2 追加）', path: 'evidence/v5/T1/qa/decision-log.jsonl' },
    { name: 'qa/qa-report.md / .html', role: 'QA 报告副本（evidence）', path: 'evidence/v5/T1/qa/' },
    { name: 'source-review/video-generation.manifest.jsonl', role: 'happywan 4 条成功视频的原始生成清单（taskId/requestId/prompt/bytes）', path: 'evidence/v5/T1/source-review/video-generation.manifest.jsonl' },
    { name: 'source-review/source-clips-contact-sheet.jpg', role: '4 条底片 12 帧源素材复核拼图', path: 'evidence/v5/T1/source-review/source-clips-contact-sheet.jpg' },
    { name: 'build/t1_visual.py', role: '确定性帧合成器（Pillow+numpy）：6 镜、封面、字幕、声明文字', path: 'evidence/v5/T1/build/t1_visual.py' },
    { name: 'build/t1_audio.py + audio-build-report.json', role: '口播裁剪/放置、合成 pad、混音与测量报告', path: 'evidence/v5/T1/build/' },
    { name: 'build/plan-storyboard.mjs', role: '调用 shot-library planStoryboard 的脚本', path: 'evidence/v5/T1/build/plan-storyboard.mjs' },
    { name: 'build/run-qa.mjs', role: '调用 packages/qa 双门的 T1 QA runner', path: 'evidence/v5/T1/build/run-qa.mjs' },
    { name: 'build/gen-qa-docs.mjs', role: '生成 QA md/html 报告', path: 'evidence/v5/T1/build/gen-qa-docs.mjs' },
    { name: 'build/write-order-evidence.mjs', role: '生成本订单全部证据 JSON 的脚本', path: 'evidence/v5/T1/build/write-order-evidence.mjs' },
    { name: 'inspect/still_*.jpg', role: '视觉评审用静帧（含首轮问题稿与修复稿）', path: 'evidence/v5/T1/inspect/' },
    { name: 'logs/render-video.log + mux.log', role: '渲染与封装日志', path: 'evidence/v5/T1/logs/' },
  ],
  pitfalls_to_read_first: [
    '这是 DRAFT / HYPOTHESIS：真实产品数据包缺失，产品名、卖点、场景、数字全为假设示意。',
    'G1/G2 创始人签字 PENDING（无签名）；不可对外发布、不可宣称已验收。',
    'TTS 为合成语音；4 条底片为 AI 合成示意且抱枕形态不一致（S2 方形 vs S4/S6 月牙）。',
    '封面不是 Qwen 图片模型输出（全部 403）；为 happywan 帧 + 程序化排版。',
    'QA PASS 是技术/版式/字幕/音轨对齐结果，不是事实/功效/合规结论。',
    '费用未确认；未做真人试听/真实投放/平台合规预检。',
  ],
  self_hashes: { 'manifest.json': manifestSha },
  counts: { deliverables_files: deliverFiles.length, evidence_files: evidenceFiles.length, total_files: deliverFiles.length + evidenceFiles.length + 2 },
};
writeJson(indexPath, index);

console.log(JSON.stringify({
  ok: true,
  order: 'evidence/v5/T1/order.json',
  callCount, callRecords: calls.length, ttsInvocations, providerCallsAll,
  citations: citationSummary,
  files: manifest.counts,
  started_at: T0, draft_ready_at: TDRAFT, completed_at: COMPLETED,
  total_min: min(T0, COMPLETED), to_draft_min: min(T0, TDRAFT),
  manifest_sha256: manifestSha,
}, null, 2));
