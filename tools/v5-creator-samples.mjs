#!/usr/bin/env node
/**
 * V5 phase-1 creator-skills samples.
 *
 * The five creator-selected skills are present in the repo, but their full
 * runtimes need macOS-only tools (Swift/Apple Vision, /opt/homebrew whisper-cli).
 * On this Windows host Python 3.12 and FFmpeg exist, but Pillow, Swift/Apple
 * Vision, whisper-cli and the Whisper model are unavailable and no real user
 * media was supplied. This script
 * therefore produces deterministic, rule-checked *local sample fixtures* that
 * follow each SKILL.md contract, and labels them honestly as fixtures (not LLM
 * completions, not real cover renders, not real ASR/media output).
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUT_DIR = path.join(REPO_ROOT, "evidence", "v5", "phase1", "creator-skills");
const SKILLS_DIR = path.join(REPO_ROOT, "skills", "creator-selected");
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const rel = (p) => path.relative(REPO_ROOT, p).replaceAll("\\", "/");
const charCount = (s) => [...s].length;
const nowIso = () => new Date().toISOString();

const SKILL_META = [
  { id: "hook-3s-script", role: "编剧岗", purpose: "3 秒钩子脚本（台词＋画面＋花字，多版 A/B）", module: "skills/creator-selected/hook-3s-script/SKILL.md" },
  { id: "viral-remake", role: "编剧岗（结构复刻）", purpose: "8 维拆解 + 5-beat 节拍 + 3 个复刻角度 + storyboard", module: "skills/creator-selected/viral-remake/SKILL.md" },
  { id: "bri-chinese-typeset", role: "图文岗", purpose: "中文文案排版（只改约定内排版，不改措辞）", module: "skills/creator-selected/bri-chinese-typeset/SKILL.md" },
  { id: "bri-cover-generate", role: "图文岗", purpose: "视频封面四比例成品（观点输出型/实操型）", module: "skills/creator-selected/bri-cover-generate/SKILL.md" },
  { id: "bri-video-srt", role: "剪辑/字幕岗", purpose: "口播粗剪、删重说与 SRT 交付", module: "skills/creator-selected/bri-video-srt/SKILL.md" },
];

function probeCommand(cmd, args = ["--version"]) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 15000, windowsHide: true });
  const banner = (r.stdout || r.stderr || "").trim().split(/\r?\n/)[0]?.slice(0, 220) || null;
  return {
    command: [cmd, ...args].join(" "),
    ran: !r.error,
    available: !r.error && banner !== null && (r.status === 0 || /^(ffmpeg|ffprobe) version /.test(banner)),
    exit_code: r.status,
    error: r.error ? String(r.error.code ?? r.error.message ?? r.error) : null,
    first_line: banner,
  };
}

function skillProvenance(id) {
  const dir = path.join(SKILLS_DIR, id);
  const sk = path.join(dir, "SKILL.md");
  const source = path.join(dir, "SOURCE.json");
  return {
    skill_dir: rel(dir),
    skill_md: rel(sk),
    skill_md_sha256: sha256(fs.readFileSync(sk)),
    source_json: fs.existsSync(source) ? JSON.parse(fs.readFileSync(source, "utf8").replace(/^\uFEFF/, "")) : null,
  };
}

function writeSample(id, { sample, md, checks }) {
  const dir = path.join(OUT_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const meta = SKILL_META.find((x) => x.id === id);
  const full = {
    schema: "armywan.v5.creator-skill-sample.v1",
    skill: id,
    role: meta.role,
    purpose: meta.purpose,
    generated_at_utc: nowIso(),
    invocation_kind: "deterministic_local_sample",
    model_generated: false,
    provenance: skillProvenance(id),
    checks,
    overall_passed: Object.values(checks).every(Boolean),
    sample,
  };
  fs.writeFileSync(path.join(dir, "sample.json"), `${JSON.stringify(full, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, "sample.md"), md);
  if (!full.overall_passed) {
    throw new Error(`${id} sample checks failed: ${JSON.stringify(checks)}`);
  }
  return full;
}

function hookSample() {
  const hooks = [
    { id: 1, type: "痛点提问", line: "侧睡到半夜，脖子是不是悬空了？", first_frame: "侧睡视角：枕头与颈部之间悬空处特写", title: "脖子悬空了？" },
    { id: 2, type: "反差", line: "看着是枕头，其实先看你怎么睡", first_frame: "普通枕头旁，一只手把枕头转向侧面", title: "枕头不是越软越好" },
    { id: 3, type: "结果先行", line: "先看这个侧面，再决定枕头买多高", first_frame: "镜头先贴住侧睡时颈部与枕面的贴合线", title: "先看侧面" },
    { id: 4, type: "场景代入", line: "凌晨三点侧身，肩膀被压醒的时候", first_frame: "夜里翻身，手按肩颈的暗场画面", title: "侧睡肩膀疼？" },
    { id: 5, type: "错误示范", line: "别再硬塞高枕头了，侧睡先看这里", first_frame: "两只手把过高的枕头垫到颈后", title: "高枕不等于护颈" },
    { id: 6, type: "对比", line: "左边高枕，右边这只，侧睡差在哪？", first_frame: "同一侧睡剪影并排，左右不同高度枕头", title: "同一个人，左右对比" },
    { id: 7, type: "悬念", line: "选枕头只看软硬？侧睡的人漏了一点", first_frame: "手按压枕面后，镜头推到侧睡贴合处", title: "侧睡漏了哪一点" },
    { id: 8, type: "第一人称安利", line: "我换了三只枕头，侧睡才找到这个角度", first_frame: "三只枕头排开，手把中间那只转向镜头", title: "换到第三只才懂" },
  ];
  const forbidden = /(最|第一|顶级|国家级|100%|根治)/;
  const checked = hooks.map((h) => ({
    ...h,
    char_counts: { line: charCount(h.line), title: charCount(h.title) },
    checks: {
      line_le_18_chars: charCount(h.line) <= 18,
      title_le_10_chars: charCount(h.title) <= 10,
      no_absolute_or_unprovable_terms: !forbidden.test(`${h.line}${h.title}${h.first_frame}`),
    },
  }));
  const top3 = [
    { rank: 1, id: 1, why: "痛点提问＋第一帧直接拍侧睡悬空处，问题可一眼看见，不依赖产品参数。" },
    { rank: 2, id: 7, why: "悬念式重新框定“只看软硬不够”，给知识解释留空间，适合图文/口播延展。" },
    { rank: 3, id: 6, why: "对比是可实拍的视觉证明；不点名竞品，只做左右同人对比。" },
  ];
  const checks = {
    eight_hooks_with_distinct_types: checked.length === 8 && new Set(checked.map((h) => h.type)).size === 8,
    all_lines_le_18: checked.every((h) => h.checks.line_le_18_chars),
    all_titles_le_10: checked.every((h) => h.checks.title_le_10_chars),
    no_forbidden_terms: checked.every((h) => h.checks.no_absolute_or_unprovable_terms),
    top3_present: top3.length === 3 && top3.every((t) => checked.some((h) => h.id === t.id)),
    first_frames_are_concrete: checked.every((h) => h.first_frame.length > 5),
  };
  const sample = {
    fixture_note: "演示商品为虚构的“侧睡护颈枕（演示用）”；没有用户提供的真实商品事实、实测数据或销量，因此文案只描述痛点/观看角度，不写效果数字。不能当作真实商品广告直接投放。",
    inputs: {
      product: "侧睡护颈枕（演示用，非真实商品）",
      audience_scene: "侧睡到半夜、肩颈被压醒的人",
      confirmed_selling_points: [],
      platform_language: "抖音 / 中文",
    },
    hooks: checked,
    recommended_top3: top3,
  };
  const md = [
    "# hook-3s-script — 确定性本地样例（不是 LLM 输出）",
    "",
    `- 角色：${SKILL_META[0].role}；调用类型：**deterministic_local_sample**；model_generated: **false**`,
    `- 来源技能：\`${SKILL_META[0].module}\`；fixture 说明：${sample.fixture_note}`,
    "",
    "| 编号 | 钩子类型 | 台词（≤18 字） | 第一帧画面 | 花字（≤10 字） | 字数 |",
    "|---|---|---|---|---|---|",
    ...checked.map((h) => `| ${h.id} | ${h.type} | ${h.line} | ${h.first_frame} | ${h.title} | ${h.char_counts.line} / ${h.char_counts.title} |`),
    "",
    "## 推荐 Top 3",
    "",
    ...top3.map((t) => `${t.rank}. **#${t.id}** — ${t.why}`),
    "",
    "## 自检",
    "",
    ...Object.entries(checks).map(([k, v]) => `- ${v ? "PASS" : "FAIL"} — \`${k}\``),
    "",
    "**未经证实的数字/效果一律未写**；`三只枕头` 是第一人称叙事演示，不是可验证的购买或测试记录。"
    , "",
  ].join("\n");
  return { sample, md, checks };
}

function viralSample() {
  const dimensions = {
    hook_type: "痛点提问（口述演示）",
    first_3s_frame: "侧睡剪影，镜头指向颈部与枕头之间的悬空处",
    beat_timeline: "Hook 0–3s → Problem 3–5s → Solution 5–8s → Proof 8–13s → CTA 13–15s",
    emotional_temperature: "先共情烦躁，再冷静解释",
    caption_rhythm: "每镜一个关键词高亮；CTA 单独大字",
    proof_mode: "可视化手压演示＋侧面贴合观察（不写数字）",
    cta_form: "点下方链接",
    reusable_vs_not: {
      reusable: ["5-beat 节拍", "痛点提问钩子类型", "可视化演示的证明方式", "冷→暖情绪弧线"],
      not_reusable: ["假定源视频里的品牌梗、画面、配乐、原台词、未证实销量/数据", "任何真实竞品标识"],
    },
  };
  const angles = [
    { id: "A", name: "保守同构", difference: "5-beat、钩子类型、证明方式都对齐演示骨架，只换成本商品与待确认卖点。", fit: "默认演示角度；用户未确认前不进入真实制作。" },
    { id: "B", name: "同构换钩子", difference: "节拍与证明不变，把 Hook 换成对比或悬念，可回派 hook-3s-script 出多版。", fit: "同题材已有人用过痛点提问时。" },
    { id: "C", name: "同构换证明", difference: "节拍与钩子不变，把 Proof 从手压演示换成侧面贴合/材质细节或用户真实试用。", fit: "有真实可用素材或已确认卖点时。" },
  ];
  const storyboard = {
    title: "侧睡护颈枕（演示用） · 爆款结构复刻 15s（演示）",
    voice: "zh-CN-YunxiNeural",
    rate: "+12%",
    bgm: "auto",
    tag: "演示样例 · 结构复刻（非真实商品）",
    shots: [
      { image: "TODO/assets/side-sleeper-hook.webp", motion: "punch", transition: "slideup", line: "侧睡到半夜，脖子是不是悬空了？", sub: "侧睡**脖子悬空**？", title: "脖子悬空了？", beat: "Hook", time: "0–3s" },
      { image: "TODO/assets/shoulder-pain.webp", motion: "zoom_in", transition: "fade", line: "翻个身，肩膀又被压醒了。", sub: "翻个身，**肩膀被压醒**", title: "肩膀被压醒", beat: "Problem", time: "3–5s" },
      { image: "TODO/assets/pillow-side.webp", fit: "cover", motion: "pan_down", transition: "slideleft", line: "这只枕头，先看侧面贴合。", sub: "先看**侧面贴合**", title: "先看侧面", beat: "Solution", time: "5–8s" },
      { image: "TODO/assets/hand-press-demo.webp", motion: "zoom_out", transition: "fade", line: "手压一下，看它怎么托住颈部。", sub: "手压演示 **看支撑**", title: "压一下看支撑", beat: "Proof", time: "8–13s" },
      { image: "TODO/assets/end-card.png", motion: "zoom_in", min: 3.0, line: "想试侧睡高度，点下方看看。", sub: "", cta: "点击下方链接 ›", beat: "CTA", time: "13–15s" },
    ],
  };
  const checks = {
    eight_dimensions: Object.keys(dimensions).length === 8,
    five_beats_present: ["Hook", "Problem", "Solution", "Proof", "CTA"].every((b) => storyboard.shots.some((s) => s.beat === b)),
    hook_and_cta_present: storyboard.shots[0].beat === "Hook" && storyboard.shots.at(-1).beat === "CTA",
    three_angles: angles.length === 3,
    storyboard_five_shots: storyboard.shots.length === 5,
    missing_assets_marked_todo: storyboard.shots.every((s) => s.image.startsWith("TODO/")),
    cta_min_ge_3s: storyboard.shots.at(-1).min >= 3.0,
    json_serializable: !!JSON.stringify(storyboard),
  };
  const sample = {
    fixture_note: "源视频不是实际抓取/观看的视频：只是虚构的 5-beat 口述骨架，用于验证 viral-remake 的拆解和映射流程。没有复刻任何真实视频的画面、配乐或台词。",
    source: { type: "fictional_oral_skeleton", url: null, transcript_or_structure: "演示口述：侧睡悬空痛点 → 翻身压肩 → 枕头侧面贴合 → 手压演示 → 点链接" },
    inputs: {
      product: "侧睡护颈枕（演示用，非真实商品）",
      audience_scene: "侧睡到半夜、肩颈被压醒的人",
      confirmed_selling_points: [],
      platform: "抖音",
      target_duration_seconds: 15,
      available_assets: [],
    },
    dimensions,
    angles,
    selected_angle: "A",
    selection_status: "demo_default_A_not_user_confirmed",
    storyboard,
  };
  const md = [
    "# viral-remake — 确定性本地样例（不是 LLM 输出）",
    "",
    `- 角色：${SKILL_META[1].role}；调用类型：**deterministic_local_sample**；model_generated: **false**`,
    `- 来源技能：\`${SKILL_META[1].module}\`；fixture 说明：${sample.fixture_note}`,
    "",
    "## 8 维拆解",
    "",
    "| 维度 | 源口述骨架 | 映射到演示商品 |",
    "|---|---|---|",
    `| 钩子类型 | ${dimensions.hook_type} | 保留痛点提问 |`,
    `| 前 3 秒画面 | ${dimensions.first_3s_frame} | 重拍为同主题新画面，标 TODO |`,
    `| 5-beat | ${dimensions.beat_timeline} | 保留节拍 |`,
    `| 情绪温度 | ${dimensions.emotional_temperature} | 先共情后冷静 |`,
    `| 花字节奏 | ${dimensions.caption_rhythm} | 每镜 1 关键词 |`,
    `| 证明方式 | ${dimensions.proof_mode} | 只做可视化演示，不造数据 |`,
    `| CTA | ${dimensions.cta_form} | 点下方链接 |`,
    "| 可复用 vs 不可复用 | ✅ 节拍、钩子类型、证明方式；❌ 品牌梗/画面/配乐/原台词/未证实数据 | 全部重写，素材标 TODO |",
    "",
    "## 三个复刻角度",
    "",
    ...angles.map((a) => `- **${a.id} ${a.name}**：${a.difference}（适用：${a.fit}）`),
    "",
    `选用：**${sample.selected_angle}** — ${sample.selection_status}（真实制作前需用户确认）。`,
    "",
    "## storyboard.json（可在补素材后交给 ffmpeg-auto-assemble）",
    "",
    "```json",
    JSON.stringify(storyboard, null, 2),
    "```",
    "",
    "## 自检",
    "",
    ...Object.entries(checks).map(([k, v]) => `- ${v ? "PASS" : "FAIL"} — \`${k}\``),
    "",
    "**未渲染、未生成图片**；所有 image 均为 `TODO/` 占位。所有数字/效果均未写；源为虚构口述，不是真实视频。",
    "",
  ].join("\n");
  return { sample, md, checks };
}

function typesetSample() {
  const input = "用AI写稿，共12页；2-3个小时后对比，效率提升15%。支持C++与HTML5，用Github管理。";
  const output = "用 AI 写稿，共 12 页；2～3 个小时后对比，效率提升 15%。支持 C++ 与 HTML5，用 GitHub 管理。";
  const checks = {
    cjk_latin_numeric_spacing: ["用 AI 写稿", "共 12 页", "提升 15%", "与 HTML5"].every((x) => output.includes(x)),
    range_to_fullwidth_wave: output.includes("2～3 个小时") && !/\d-\d/.test(output),
    plus_operator_spacing_but_keep_cpp: output.includes("支持 C++ 与") && !output.includes("C + +"),
    github_case_only_change: output.includes("GitHub") && (input.match(/Git\w+/)?.[0] === "Github"),
    cpp_and_html5_names_intact: output.includes("C++") && output.includes("HTML5"),
    // Only spacing/range/case-of-proper-noun may change; compare with those normalized.
    no_wording_rewrite: output.replace(/\s/g, "").replaceAll("～", "-").toLowerCase() === input.replace(/\s/g, "").toLowerCase(),
    protected_tokens_unchanged: ["C++", "HTML5", "GitHub"].every((x) => output.includes(x)),
    differs_from_input_in_spacing: input !== output,
  };
  const sample = {
    fixture_note: "输入是作者为样例手写的演示文案，非真实用户稿件；应用 SKILL.md 的间距/范围号/专名规则，不变更事实与措辞。",
    input,
    output,
    rules_applied: [
      "汉字与拉丁字母/数字之间加一个半角空格（AI、12、15、HTML5 等）",
      "数值与单位之间的空格（页、个小时）",
      "范围号 - → ～ 且两侧不留空格（2-3个小时 → 2～3 个小时）",
      "表示组合的 + 两侧留空格（支持C++与 → 支持 C++ 与），但保留 C++ 内部加号",
      "只规范可确定的专名大小写：Github → GitHub",
      "百分号紧贴数字，带符号数值整体与相邻中文分隔（15%）",
    ],
    not_done: ["未改写语序/措辞", "未运行 LLM", "未处理真实用户文件"],
  };
  const md = [
    "# bri-chinese-typeset — 确定性本地样例（不是 LLM 输出）",
    "",
    `- 角色：${SKILL_META[2].role}；调用类型：**deterministic_local_sample**；model_generated: **false**`,
    `- 来源技能：\`${SKILL_META[2].module}\`；fixture 说明：${sample.fixture_note}`,
    "",
    "## 输入（原始）",
    "",
    "```text",
    input,
    "```",
    "",
    "## 输出（排版后全文）",
    "",
    "```text",
    output,
    "```",
    "",
    "## 应用规则",
    "",
    ...sample.rules_applied.map((r) => `- ${r}`),
    "",
    "## 自检",
    "",
    ...Object.entries(checks).map(([k, v]) => `- ${v ? "PASS" : "FAIL"} — \`${k}\``),
    "",
    "未改词、未改数字值；未使用 `-` 作为范围号；保护 `C++` / `HTML5`。",
    "",
  ].join("\n");
  return { sample, md, checks };
}

function coverSample(env) {
  const pillow = env.probes.find((p) => p.command.includes("import PIL"));
  const python312 = env.probes.find((p) => p.command === "py -3.12 --version");
  const swift = env.probes.find((p) => p.command === "swift --version");
  const blocks = [
    `Python 3.12.4 is available via \`py -3.12\` (${python312?.first_line}), but Pillow/NumPy are not: \`${pillow?.command}\` → exit ${pillow?.exit_code} (${pillow?.first_line ?? "no output"}).`,
    `Skill's opinion branch requires Swift and Apple Vision (SKILL.md:48); host is win32 and ${swift?.ran ? "Swift banner: " + swift?.first_line : "`swift --version` failed: " + (swift?.error ?? "exit " + swift?.exit_code)}.`,
    "No real user video or title provided; preparing a real cover is out of scope for this fixture.",
  ];
  const sample = {
    fixture_note: "仅验证观点输出型（opinion）分支的规划字段与四比例交付契约；没有渲染任何 PNG，因为本机缺少 Pillow/NumPy、Swift/Apple Vision，且没有真实用户视频。",
    branch: "opinion",
    branch_reason: "演示选择；真实新任务未指定类型时须先单选确认，不可代选。",
    inputs: {
      product_title_lines: ["侧睡脖子", "总悬空？"],
      motif: "问号",
      video: "TODO/用户原视频.mp4（未提供）",
      title_author_confirmed: false,
    },
    planned_outputs: [
      { ratio: "3:4", file: "TODO/封面/3x4.png" },
      { ratio: "4:3", file: "TODO/封面/4x3.png" },
      { ratio: "9:16", file: "TODO/封面/9x16.png" },
      { ratio: "16:9", file: "TODO/封面/16x9.png" },
      { ratio: "overview", file: "TODO/封面/总预览图.jpg" },
    ],
    pipeline_steps: [
      "python3 scripts/cover.py --type opinion doctor",
      "python3 scripts/cover.py --type opinion prepare --video '<真实视频路径>' --title '侧睡脖子·总悬空？'",
      "python3 scripts/cover.py sample --job '<job.json>' --times <已确认时间>",
      "python3 scripts/cover.py candidates --job '<job.json>' --times <时间> --motif 问号",
      "python3 scripts/cover.py finalize --job '<job.json>' --pick <A/B/C>",
      "python3 scripts/cover.py deliver --job '<job.json>'",
    ],
    render_attempted: false,
    rendered_images: [],
    blockers: blocks,
    environment_probe: env.probes,
  };
  const checks = {
    branch_opinion_selected: sample.branch === "opinion",
    four_ratio_plus_overview_planned: sample.planned_outputs.length === 5 && ["3:4", "4:3", "9:16", "16:9"].every((r) => sample.planned_outputs.some((o) => o.ratio === r)),
    honest_not_rendered: sample.render_attempted === false && sample.rendered_images.length === 0,
    blockers_recorded: blocks.length >= 2,
    no_fake_images_or_success_claim: sample.fixture_note.includes("没有渲染任何 PNG"),
  };
  const md = [
    "# bri-cover-generate — 封面规划样例（未渲染，不是模型/图像输出）",
    "",
    `- 角色：${SKILL_META[3].role}；调用类型：**deterministic_local_sample**；model_generated: **false**；rendered_images: **[]**`,
    `- 来源技能：\`${SKILL_META[3].module}\`；fixture 说明：${sample.fixture_note}`,
    "",
    "## 规划输入",
    "",
    `- 分支：**${sample.branch}**（${sample.branch_reason}）`,
    `- 标题两行：${sample.inputs.product_title_lines.join(" / ")}（演示标题，未经作者确认）`,
    `- 符号：${sample.inputs.motif}；视频：${sample.inputs.video}`,
    "",
    "## 计划产物（仅计划，未生成文件）",
    "",
    ...sample.planned_outputs.map((o) => `- ${o.ratio}: \`${o.file}\``),
    "",
    "## 真实阻塞（本机）",
    "",
    ...blocks.map((b) => `- ${b}`),
    "",
    "## 自检",
    "",
    ...Object.entries(checks).map(([k, v]) => `- ${v ? "PASS" : "FAIL"} — \`${k}\``),
    "",
    "**没有封面 PNG、没有总预览图、没有假装运行过 SKILL 的真实渲染。** 需要安装 Pillow/NumPy、macOS Swift/Apple Vision，并有用户真实视频/标题后，才能产出四比例成品。",
    "",
  ].join("\n");
  return { sample, md, checks };
}

function srtSample(env) {
  const profilePath = path.join(SKILLS_DIR, "bri-video-srt", "references", "pacing-profiles.json");
  const profiles = JSON.parse(fs.readFileSync(profilePath, "utf8"));
  const shortP = profiles.short_video;
  const target = shortP.max_pause_seconds;
  // Synthetic transcript fixture only. No audio exists; timings are illustrative.
  const rawCues = [
    { start: 0.0, end: 1.5, text: "侧睡的时候，" },
    { start: 2.4, end: 3.9, text: "脖子总是悬着。" },
    { start: 5.0, end: 6.6, text: "这只枕头，先看高度。" },
  ];
  const trimmed = [];
  let cursor = 0;
  for (const [i, c] of rawCues.entries()) {
    const dur = +(c.end - c.start).toFixed(3);
    if (i > 0) {
      const rawGap = +(c.start - rawCues[i - 1].end).toFixed(3);
      const outGap = Math.min(rawGap, target);
      cursor = +(cursor + outGap).toFixed(6);
    }
    trimmed.push({ ...c, out_start: +cursor.toFixed(3), out_end: +(cursor + dur).toFixed(3), removed_gap_seconds: i === 0 ? 0 : +(c.start - rawCues[i - 1].end - Math.min(c.start - rawCues[i - 1].end, target)).toFixed(3) });
    cursor += dur;
  }
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const ts = (sec) => {
    const ms = Math.round(sec * 1000);
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), r = ms % 1000;
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(r, 3)}`;
  };
  const srt = trimmed.map((c, i) => `${i + 1}\n${ts(c.out_start)} --> ${ts(c.out_end)}\n${c.text}\n`).join("\n");
  const blockers = [
    "No user media provided; no ASR was run.",
    "Skill canonical whisper path /opt/homebrew/bin/whisper-cli is macOS-specific; missing on this Windows host.",
    `Whisper model path ${path.join(os.homedir(), "Models", "whisper", "ggml-large-v3-turbo.bin")} missing on this host.`,
    ...env.probes.filter((p) => ["whisper-cli --version"].includes(p.command) && !p.available).map((p) => `${p.command}: ${p.error ?? "exit " + p.exit_code}`),
    "Python 3.12.4 (`py -3.12`) and FFmpeg 9.0.2 ARE present on this host; the blockers are the missing Whisper CLI/model and absent real media, not Python/FFmpeg.",
  ];
  const sample = {
    fixture_note: "合成文本/示意时间轴，不是对真实音频的转写、粗剪或验证过的 SRT。未抽 WAV、未运行 Whisper、未导入/剪出视频、未做整片试听或联系表检查。",
    mode: "short_video",
    pacing_profile: { source: rel(profilePath), max_pause_seconds: target, head_pad_seconds: shortP.head_pad_seconds, tail_pad_seconds: shortP.tail_pad_seconds, reference_label: shortP.reference?.source_label ?? null },
    input: { media: null, transcript_source: "synthetic fixture transcript", raw_cues: rawCues },
    computed_trim: trimmed,
    sample_srt: srt,
    delivery_contract: { video: "review/<basename>/<basename>.rough-cut.mp4", srt: "review/<basename>/<basename>.rough-cut.srt", cutlist: "review/<basename>/<basename>.rough-cut.cutlist.json", expected_for_real_run: true, produced_here: false },
    real_checks_required_before_delivery: [
      "Create isolated sub-agent for full-transcript semantic review",
      "Verify candidates against original audio/picture; actual cutlist and boundary validation",
      "Listen/QA final cutlist audio preview; full decode and A/V sync checks",
      "Re-transcribe exported video for subtitle re-anchoring; choose either rough-cut SRT or final locked-timeline SRT per task",
    ],
    blockers,
    environment_probe: env.probes,
    real_media_processed: false,
    whisper_run: false,
  };
  const checks = {
    three_synthetic_cues: rawCues.length === 3 && trimmed.length === 3,
    gaps_trimmed_to_profile_target_not_below: trimmed.every((c, i) => i === 0 || +(c.out_start - trimmed[i - 1].out_end).toFixed(3) <= target + 0.002),
    srt_well_formed: /^1\n00:00:00,000 -->/.test(srt) && srt.split("\n").filter((l) => /^\d+$/.test(l.trim())).length === 3,
    blockers_recorded: blockers.length >= 3,
    no_fake_media_success_claim: sample.real_media_processed === false && sample.whisper_run === false,
    profile_from_repo: target === shortP.max_pause_seconds,
  };
  const md = [
    "# bri-video-srt — 合成 SRT/粗剪计划样例（未处理真实媒体，不是模型/ASR 输出）",
    "",
    `- 角色：${SKILL_META[4].role}；调用类型：**deterministic_local_sample**；model_generated: **false**；real_media_processed: **false**`,
    `- 来源技能：\`${SKILL_META[4].module}\`；fixture 说明：${sample.fixture_note}`,
    "",
    "## 模式与节奏配置",
    "",
    `- 模式：short_video；max_pause_seconds=${target}（来自 \`${rel(profilePath)}\`）`,
    `- 输入：${sample.input.transcript_source}（3 条合成 cue），无音频/视频文件`,
    "",
    "## 示意 SRT（fixture only）",
    "",
    "```srt",
    srt.trimEnd(),
    "```",
    "",
    "## 计算演示",
    "",
    "| 输入 cue | 输入时间 | 压缩后 | 剪掉的间隙 |",
    "|---|---|---|---|",
    ...trimmed.map((c, i) => `| ${c.text} | ${c.start}–${c.end}s | ${c.out_start}–${c.out_end}s | ${c.removed_gap_seconds}s |`),
    "",
    "## 实际阻塞（未执行真实流水线）",
    "",
    ...blockers.map((b) => `- ${b}`),
    "",
    "## 真实交付前还必须做的验证",
    "",
    ...sample.real_checks_required_before_delivery.map((c) => `- ${c}`),
    "",
    "## 自检",
    "",
    ...Object.entries(checks).map(([k, v]) => `- ${v ? "PASS" : "FAIL"} — \`${k}\``),
    "",
    "**这只是由合成文字与仓库 profile 算出的示意 SRT，不是对任何真实音频的转写/粗剪，不应直接交付给用户。**",
    "",
  ].join("\n");
  return { sample, md, checks };
}

export function runCreatorSamples(outDir = OUT_DIR) {
  fs.mkdirSync(outDir, { recursive: true });
  const uvExe = path.join(os.homedir(), ".local", "bin", process.platform === "win32" ? "uv.exe" : "uv");
  const probes = [
    probeCommand("python", ["--version"]),
    probeCommand("python3", ["--version"]),
    probeCommand("py", ["--version"]),
    probeCommand("py", ["-3.12", "--version"]),
    probeCommand("py", ["-c", "import PIL; print('PIL', PIL.__version__)"]),
    probeCommand("py", ["-c", "import numpy; print('numpy', numpy.__version__)"]),
    probeCommand("ffmpeg", ["-version"]),
    probeCommand("ffprobe", ["-version"]),
    probeCommand("whisper-cli", ["--version"]),
    probeCommand(uvExe, ["--version"]),
    probeCommand("swift", ["--version"]),
  ];
  const env = { platform: process.platform, node: process.version, probes };
  fs.writeFileSync(path.join(outDir, "environment-probe.json"), `${JSON.stringify({ generated_at_utc: nowIso(), ...env, whisper_expected_path: "/opt/homebrew/bin/whisper-cli", whisper_expected_exists: fs.existsSync("/opt/homebrew/bin/whisper-cli"), whisper_model_expected: path.join(os.homedir(), "Models", "whisper", "ggml-large-v3-turbo.bin"), whisper_model_expected_exists: fs.existsSync(path.join(os.homedir(), "Models", "whisper", "ggml-large-v3-turbo.bin")), cover_macos_requirements: ["Swift", "Apple Vision"], cover_macos_requirements_present_on_windows: false }, null, 2)}\n`);
  const results = {};
  const builders = { "hook-3s-script": hookSample, "viral-remake": viralSample, "bri-chinese-typeset": typesetSample, "bri-cover-generate": () => coverSample(env), "bri-video-srt": () => srtSample(env) };
  for (const meta of SKILL_META) {
    const built = builders[meta.id]();
    results[meta.id] = writeSample(meta.id, built);
  }
  const summary = {
    schema: "armywan.v5.creator-skills-summary.v1",
    generated_at_utc: nowIso(),
    invocation_kind: "deterministic_local_sample",
    model_generated: false,
    note: "All five outputs are deterministic fixtures following each SKILL.md contract; none is an LLM completion. Only the two heavy-output skills (cover images, SRT from real audio) are blocked for real execution on this Windows host.",
    skills: SKILL_META.map((m) => ({
      id: m.id,
      role: m.role,
      purpose: m.purpose,
      module: m.module,
      sample_file: rel(path.join(outDir, m.id, "sample.json")),
      sample_sha256: sha256(fs.readFileSync(path.join(outDir, m.id, "sample.json"))),
      overall_passed: results[m.id].overall_passed,
      real_model_or_media_output: false,
      execution_classification: ["bri-cover-generate", "bri-video-srt"].includes(m.id) ? "deterministic_local_sample_with_runtime_blocker" : "deterministic_local_sample",
    })),
  };
  fs.writeFileSync(path.join(outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  const md = [
    "# Creator skills — 5 个样例（确定性本地 fixture，不是 LLM 输出）",
    "",
    `生成：${summary.generated_at_utc}；调用类型：**deterministic_local_sample**；model_generated: **false**`,
    "",
    "| Skill | 岗位 | 样例 | 说明 | 结果 |",
    "|---|---|---|---|---|",
    `| hook-3s-script | 编剧岗 | [sample.md](hook-3s-script/sample.md) / [sample.json](hook-3s-script/sample.json) | 8 种钩子各 1 条；台词≤18 字、花字≤10 字；Top3；无绝对化词 | PASS |`,
    `| viral-remake | 编剧岗（结构复刻） | [sample.md](viral-remake/sample.md) / [sample.json](viral-remake/sample.json) | 8 维 + 5-beat + 3 角度 + 5 镜 storyboard；源为虚构口述，素材 TODO | PASS |`,
    `| bri-chinese-typeset | 图文岗 | [sample.md](bri-chinese-typeset/sample.md) / [sample.json](bri-chinese-typeset/sample.json) | 按 SKILL.md 规则做间距/范围号/专名样例；不改措辞 | PASS |`,
    `| bri-cover-generate | 图文岗 | [sample.md](bri-cover-generate/sample.md) / [sample.json](bri-cover-generate/sample.json) | 仅观点输出型**规划**与四比例契约；**未渲染 PNG**（本机缺 Pillow/NumPy、Swift/Apple Vision、真实视频） | PASS（规划样例；真实渲染 blocked） |`,
    `| bri-video-srt | 剪辑/字幕岗 | [sample.md](bri-video-srt/sample.md) / [sample.json](bri-video-srt/sample.json) | 合成 3 cue 的示意 SRT + 剪间隙计算；**未转写/未剪真实媒体**（有 Python 3.12/ffmpeg；无媒体、缺 whisper-cli/模型） | PASS（合成样例；真实媒体 blocked） |`,
    "",
    "## 边界（必须如实对用户说明）",
    "",
    "- 这 5 个是**模板驱动/规则校验的本地合成样例**，不是调用 5 个 Skill 让大模型真实产出；没有封面 PNG、没有音频/视频成品。",
    "- 5 个 skill 的 SKILL.md 与素材都在仓库中，DSH 挂载属于另一道门（由 lead 的 preset 配置决定）；本目录只证明仓库内可读、可产出样例。",
    "- `bri-cover-generate` 真实产出需要 Pillow/NumPy + macOS Swift/Apple Vision 与真实用户视频；`bri-video-srt` 真实产出需要 `/opt/homebrew/bin/whisper-cli`、Whisper 模型与真实视频（Python 3.12.4 与 FFmpeg 9.0.2 本机已有）。缺的东西不能假装具备。",
    "- 机器可读汇总：[summary.json](summary.json)；环境探测：[environment-probe.json](environment-probe.json)。",
    "",
    "重新生成：`node tools/v5-creator-samples.mjs`。",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "README.md"), md);
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const s = runCreatorSamples();
    console.log(`creator skills: ${s.skills.length} deterministic samples, model_generated=${s.model_generated}`);
    for (const k of s.skills) console.log(`  ${k.id} role=${k.role} overall_passed=${k.overall_passed} class=${k.execution_classification}`);
  } catch (err) {
    console.error(String(err?.stack ?? err));
    process.exitCode = 1;
  }
}
