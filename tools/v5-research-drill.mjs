#!/usr/bin/env node
/**
 * Real research drill for ArmyWan-OS v5, phase 1.
 *
 * Runs the locally installed Agent-Reach CLI against live public sources, stores
 * the exact stdout, and builds a quote-grounded brief. Every finding carries its
 * source URL, fetch timestamp, a SHA-256 of the canonical source item, and the
 * SHA-256 of the raw CLI response. Hypotheses are labelled separately and are
 * NOT presented as sourced findings.
 *
 * No model is invoked and no credential is read or written by this script.
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "..");
export const OUT_DIR = path.join(REPO_ROOT, "evidence", "v5", "phase1", "research");
export const AGENT_REACH_BIN =
  process.env.AGENT_REACH_BIN || path.join(os.homedir(), ".local", "bin", "agent-reach.exe");

export const RESEARCH_QUERY = "枕头 测评 推荐";
export const WEB_QUERY = "智能睡眠抱枕 护颈 侧睡 支撑 测评";
export const BILIBILI_VIDEO = "BV11WUJzME7a";
export const YOUTUBE_VIDEO = "3hzYmkgK5Q4";

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const rel = (p) => path.relative(REPO_ROOT, p).replaceAll("\\", "/");

function clip(s, n = 96) {
  const t = norm(s);
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function runAgentReach(args, { timeout = 180000 } = {}) {
  const started = new Date();
  const result = spawnSync(AGENT_REACH_BIN, args, {
    encoding: null,
    timeout,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  const finished = new Date();
  const rawBuffer = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.alloc(0);
  const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString("utf8") : "";
  const text = rawBuffer.toString("utf8").replace(/^\uFEFF/, "").trim();
  let parsed = null;
  let parseError = null;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    parseError = String(err?.message ?? err);
  }
  return {
    args,
    started_at_utc: started.toISOString(),
    finished_at_utc: finished.toISOString(),
    fetched_at_utc: started.toISOString(),
    raw_buffer: rawBuffer,
    stdout_text: text,
    stderr: stderr.trim(),
    exit_code: result.status,
    signal: result.signal ?? null,
    spawn_error: result.error ? String(result.error.message ?? result.error) : null,
    parsed,
    parse_error: parseError,
  };
}

function assertOk(record, id) {
  const p = record.parsed;
  if (record.spawn_error) throw new Error(`${id}: spawn failed: ${record.spawn_error}`);
  if (!p) throw new Error(`${id}: CLI output was not JSON: ${record.parse_error}; stderr=${record.stderr.slice(0, 500)}`);
  if (!p.ok) throw new Error(`${id}: Agent-Reach reported error: ${JSON.stringify(p.error)}`);
  return p;
}

function contentFor(kind, item, extra = {}) {
  if (kind === "bilibili-read") {
    return { channel: "bilibili", action: "read", url: item.url, title: item.title, author: item.author, published_at: item.published_at ?? null, text: norm(item.text) };
  }
  if (kind === "bilibili-search") {
    return { channel: "bilibili", action: "search", query: RESEARCH_QUERY, url: item.url, title: item.title, author: item.author, published_at: item.published_at ?? null, play: extra.play ?? item.raw?.play ?? null, duration: extra.duration ?? item.raw?.duration ?? null };
  }
  if (kind === "youtube-read") {
    return { channel: "youtube", action: "read", url: item.url, title: item.title, author: item.author, published_at: item.published_at ?? null, text: norm(item.text) };
  }
  if (kind === "youtube-subtitle") {
    return { channel: "youtube", action: "subtitle", url: item.url, title: item.title, published_at: item.published_at ?? null, text: norm(item.text) };
  }
  if (kind === "web-search") {
    return { channel: "web", action: "search", query: WEB_QUERY, url: item.url, title: item.title, author: item.author, published_at: item.published_at ?? null, text: norm(item.text) };
  }
  throw new Error(`unknown content kind ${kind}`);
}

const CANONICAL_NOTE = "sha256 of UTF-8 JSON.stringify(canonical item shown in this object's fields)";

export function buildResearchBrief(runDir = OUT_DIR) {
  const rawDir = path.join(runDir, "raw");
  fs.rmSync(rawDir, { recursive: true, force: true });
  fs.mkdirSync(rawDir, { recursive: true });

  // 1. version / provenance
  const versionRec = runAgentReach(["version"]);
  const versionJson = assertOk(versionRec, "version");
  const agentReachVersion = versionJson.result?.version ?? "unknown";

  // 2. live commands. Each response is saved byte-for-byte before it is parsed.
  const specs = [
    { id: "bilibili-read", argv: ["bilibili", "read", BILIBILI_VIDEO] },
    { id: "bilibili-search", argv: ["bilibili", "search", RESEARCH_QUERY, "--limit", "10"] },
    { id: "youtube-read", argv: ["youtube", "read", YOUTUBE_VIDEO] },
    { id: "youtube-subtitle", argv: ["youtube", "subtitle", YOUTUBE_VIDEO, "--lang", "en,en-orig"] },
    { id: "web-search", argv: ["web", "search", WEB_QUERY, "--limit", "5"] },
  ];
  const results = {};
  for (const spec of specs) {
    const rec = runAgentReach(spec.argv);
    const json = assertOk(rec, spec.id);
    const rawFile = path.join(rawDir, `${spec.id}.stdout.txt`);
    fs.writeFileSync(rawFile, rec.raw_buffer);
    rec.rawFile = rawFile;
    rec.rawSha256 = sha256(rec.raw_buffer);
    rec.json = json;
    rec.record = {
      id: spec.id,
      command: ["agent-reach", ...spec.argv].join(" "),
      argv: spec.argv,
      fetched_at_utc: rec.fetched_at_utc,
      started_at_utc: rec.started_at_utc,
      finished_at_utc: rec.finished_at_utc,
      exit_code: rec.exit_code,
      ok: true,
      schema_version: json.schema_version,
      channel: json.channel ?? "meta",
      action: json.action ?? spec.id,
      backend: json.backend ?? null,
      declared_elapsed_ms: json.meta?.elapsed_ms ?? json.meta?.elapsed_ms ?? null,
      attempts: json.meta?.attempts ?? null,
      item_count: Array.isArray(json.items) ? json.items.length : 0,
      raw_file: rel(rawFile),
      raw_bytes: rec.raw_buffer.length,
      raw_sha256: rec.rawSha256,
      stderr: rec.stderr || null,
    };
    results[spec.id] = rec;
  }
  fs.writeFileSync(path.join(rawDir, "version.json"), versionRec.raw_buffer);

  const biliRead = results["bilibili-read"];
  const biliSearch = results["bilibili-search"];
  const ytRead = results["youtube-read"];
  const ytSub = results["youtube-subtitle"];
  const web = results["web-search"];

  const bItem = biliRead.json.items[0];
  const yItem = ytRead.json.items[0];
  const sItem = ytSub.json.items[0];

  // Pillow-focused search hit with the highest play count at snapshot time.
  const pillowHits = biliSearch.json.items.filter((it) => /枕/.test(it.title || ""));
  if (!pillowHits.length) throw new Error("bilibili search returned no pillow-titled items");
  const topPillow = [...pillowHits].sort((a, b) => (b.raw?.play ?? 0) - (a.raw?.play ?? 0))[0];

  const sina = web.json.items.find((it) => /zhongce\.sina\.com\.cn\/interface\/article\/view\/146054/.test(it.url || ""));
  const zhihu = web.json.items.find((it) => /zhuanlan\.zhihu\.com\/p\/368407188/.test(it.url || ""));
  if (!sina) throw new Error("Sina Zhongce article 146054 not returned by live web search");
  if (!zhihu) throw new Error("Zhihu article 368407188 not returned by live web search");

  const findings = [];
  const addFinding = ({ id, claim, channel, source, kind, extra, quotes, caveat, evidence_type, record }) => {
    const canonical = contentFor(kind, source, extra);
    const canonicalText = norm(canonical.text ?? "");
    const quoteFragments = quotes.map((q) => norm(q));
    if (!quoteFragments.length) throw new Error(`${id}: no quotes`);
    for (const q of quoteFragments) {
      const haystack = canonicalText || norm(JSON.stringify(canonical));
      if (!haystack.includes(q)) throw new Error(`${id}: quote not found in source item: ${q.slice(0, 80)}`);
    }
    const contentHash = sha256(JSON.stringify(canonical));
    findings.push({
      id,
      claim,
      channel,
      evidence_type,
      source: {
        title: canonical.title ?? null,
        author: canonical.author ?? null,
        url: canonical.url,
        published_at: canonical.published_at ?? null,
      },
      fetched_at_utc: record.fetched_at_utc,
      content_hash: { algorithm: "sha256", value: contentHash, canonicalization: CANONICAL_NOTE },
      canonical_item: canonical,
      quote_fragments: quoteFragments,
      quotes_display: quoteFragments.join(" …… "),
      raw_file: rel(record.rawFile),
      raw_sha256: record.rawSha256,
      caveat,
    });
  };

  addFinding({
    id: "F1",
    claim: `B站头部枕头测评视频（测评社，抓取时播放 ${bItem.raw?.stats?.view ?? "n/a"}）自述以“肌电仪实测 + 百人试睡 30 天”覆盖 58 款、30–3000 元枕头，并从贴合度、支撑力、透气性、舒适度四维筛出 4 款。`,
    channel: "bilibili",
    source: bItem,
    kind: "bilibili-read",
    extra: {},
    quotes: [
      "集齐58款热门枕头，价格从30元到3000元全覆盖，记忆棉、乳胶、羽绒、棉花全材质一网打尽",
      "肌电仪实测+百人试睡，从贴合度、支撑力、透气性、舒适度四个维度综合测评，最终筛选出4款最佳枕头。",
    ],
    caveat: "创作者在标题与简介中的自述；未独立验证样本来源、仪器与试睡设计。它是内容供给/营销话术证据，不是产品功效证据。",
    evidence_type: "creator_claim",
    record: biliRead,
  });

  addFinding({
    id: "F2",
    claim: `B站检索“${RESEARCH_QUERY}”（limit 10）时，${pillowHits.length}/${biliSearch.json.items.length} 条结果标题直接围绕枕头；按播放量最高的为“${clip(topPillow.title, 80)}”（${topPillow.raw?.play?.toLocaleString?.("en-US") ?? topPillow.raw?.play ?? "n/a"} 次播放），标题主打全价位覆盖、真人试睡 30 天与“从夯到拉”锐评。`,
    channel: "bilibili",
    source: topPillow,
    kind: "bilibili-search",
    extra: { play: topPillow.raw?.play ?? null, duration: topPillow.raw?.duration ?? null },
    quotes: [topPillow.title],
    caveat: "搜索排序、标题和播放量是抓取时快照，会随时间变化；标题为创作者自述，不代表独立评价。",
    evidence_type: "search_snapshot",
    record: biliSearch,
  });

  addFinding({
    id: "F3",
    claim: `YouTube“${yItem.title}”（Sleep Doctor，发布 ${yItem.published_at ?? "日期不详"}，抓取时播放 ${yItem.raw?.view_count?.toLocaleString?.("en-US") ?? yItem.raw?.view_count ?? "n/a"}）给出 6 款枕头，章节含“Best for Side Sleepers”“Best for Neck Support”，并声明由测试团队选品且存在联盟佣金披露。`,
    channel: "youtube",
    source: yItem,
    kind: "youtube-read",
    extra: {},
    quotes: [
      "At Sleep Doctor, our team of mattress testing experts does the hard work of testing each pillow we can get our hands on.",
      "we may earn affiliate commissions that support our work",
    ],
    caveat: "品牌联盟导购视频（简介含返佣链接），属编辑推荐/营销材料；不是独立临床或疗效证据。",
    evidence_type: "affiliate_content",
    record: ytRead,
  });

  addFinding({
    id: "F4",
    claim: "同一视频在侧睡段落把 Eli & Elm Cotton Side Sleeper 描述为专为严格侧睡且颈肩紧张的人设计，并称可通过乳胶或记忆棉填充调整支撑以匹配体型。",
    channel: "youtube",
    source: sItem,
    kind: "youtube-subtitle",
    extra: {},
    quotes: [
      "If you're a strict side sleeper dealing with neck or shoulder tension, the Eli & Elm Cotton Side Sleeper Pillow was clearly designed with you in mind.",
      "It's also adjustable with fill options like latex or memory foam, so you can tweak the support level to match your body type.",
    ],
    caveat: "口播/字幕来自含联盟返佣的视频；表达的是视频作者主张，未在独立样本上复测。字幕由 yt-dlp 获取，原句已做空白归一化后逐字匹配。",
    evidence_type: "affiliate_content",
    record: ytSub,
  });

  addFinding({
    id: "F5",
    claim: "同一视频把“颈部对齐”作为选枕核心标准（“neck alignment is everything”），并把可精调支撑、透气 Tencel 枕套与透气乳胶用于解释气流和湿气控制。",
    channel: "youtube",
    source: sItem,
    kind: "youtube-subtitle",
    extra: {},
    quotes: [
      "I always tell people, neck alignment is everything, and this pillow lets you really fine-tune it.",
      "The breathable Tencel cover combined with naturally airy latex helps with airflow and moisture control.",
    ],
    caveat: "创作者/导购视频观点；未提供对照试验数据，只能说明头部内容如何表述卖点。",
    evidence_type: "affiliate_content",
    record: ytSub,
  });

  addFinding({
    id: "F6",
    claim: "2022 年新浪众测一篇小白鲸智能枕体验文称：枕头以 100μm 超薄压力传感器判断睡姿并自动调高；侧睡可调 4–14cm、仰睡 2–7cm；内置 5000mAh 电池；充放气声仅 23.1dB。",
    channel: "web",
    source: sina,
    kind: "web-search",
    extra: {},
    quotes: [
      "晚上睡觉时候不可能一个姿势到天亮，一般晚上都要翻身15-30次，智能枕头能够在我们改变睡姿的时候自动调整高度，让颈椎整晚都处在一个舒服的状态。",
      "内置100μm超薄压力传感器，可以通过感应压力变化来判断睡姿，从而根据预设数值调节枕头高度。",
      "小白鲸智能枕侧睡可调节的高度范围是4-14cm，仰睡可调节的高度范围是2-7cm",
      "内置5000mAh的18650可充电电池",
      "充放气声音仅有23.1dB",
    ],
    caveat: "单篇 2022-09-09 新浪众测体验稿（作者 Cool说数码），非独立实验室、非同行评审；参数与体验为作者/品牌口径，本次未复测，不能当作性能结论。",
    evidence_type: "third_party_user_review",
    record: web,
  });

  addFinding({
    id: "F7",
    claim: "知乎一篇自费购买并拆机的用户长帖报告可升降智能枕的局限：侧卧压感方案“对伸缩睡者无效，除非改为压感背心”；有人反馈充气声影响睡眠；长期忘充电可能因阀门泄气或气囊充满带来不适、提醒不显著。",
    channel: "web",
    source: zhihu,
    kind: "web-search",
    extra: {},
    quotes: [
      "对伸缩睡者无效，除非改为压感背心",
      "适高也有个别人反馈充气声音影响睡眠",
      "短期忘充电，会充满气囊让人早起不舒服，提醒充电",
      "长期忘充电的适高智能枕",
    ],
    caveat: "单一用户 2021-04-28 帖子（含 2025-10-04 追加），自述样本为二手/个人使用，非对照研究；只能作为待验证的用户痛点线索。",
    evidence_type: "third_party_user_review",
    record: web,
  });

  const hypotheses = [
    {
      id: "H1",
      label: "hypothesis — 未验证，不是有来源结论",
      text: "面向侧睡人群的视频内容，可优先用可视化方式演示“侧睡时颈部不悬空、肩不压”，再解释可调高度/填充与透气性，而不是堆叠材料参数。",
      basis_findings: ["F3", "F4", "F5"],
      rationale: "头部英文导购内容用“颈部对齐 + 侧睡专用设计 + 可调填充”来组织说服链。",
      how_to_test: "对 3 个脚本做真人小样本盲评/访谈，观察完播、理解度与购买意愿；不能凭这些视频推断用户真实偏好。",
    },
    {
      id: "H2",
      label: "hypothesis — 未验证，不是有来源结论",
      text: "自动调高类智能枕的潜在购买阻力可能集中在噪声、忘充电/供电、体动识别可靠性；可测试“断电仍可手动调、可拆洗、夜间静音模式”的差异化定位。",
      basis_findings: ["F6", "F7"],
      rationale: "一篇 2022 年体验稿主打自动调节与 23.1dB 静音，而一篇用户长帖恰好报告噪声、充电与压感局限；两者形成需要验证的对照。",
      how_to_test: "拆机/实测噪声与断电行为，访谈 8–12 名侧睡用户，再决定是否写进卖点。",
    },
    {
      id: "H3",
      label: "hypothesis — 未验证，不是有来源结论",
      text: "B站高播放枕头内容采用“30 天真人试睡＋多价位榜单＋仪器”的重制作格式；小团队不宜直接复制，可测试轻量、单变量、连续记录的“7 天侧睡实测”系列作为切入。",
      basis_findings: ["F1", "F2"],
      rationale: "检索头部结果反复出现“全价位 + 真人试睡 30 天 + 横评/榜單”，但这是供给侧格式观察，不代表观众一定偏好轻量格式。",
      how_to_test: "先发 1 条单变量实测样片，对比同类选题的完播、收藏与评论；再决定是否系列化。",
    },
  ];

  const brief = {
    schema: "armywan.v5.research-brief.v1",
    generated_at_utc: new Date().toISOString(),
    question: "睡眠支撑类枕头（含智能可调枕）的公开内容框架与用户痛点线索是什么？用于 v5 内容/产品选题的假设生成，而非临床或市场结论。",
    method: {
      tool: "Agent-Reach",
      tool_version: agentReachVersion,
      install_method: versionJson.result?.install_method ?? null,
      binary: rel(AGENT_REACH_BIN),
      channels_used: ["bilibili", "youtube", "web"],
      mode: "live CLI calls; raw stdout saved then canonicalized by script",
      model_generated: false,
      summary: "5 条实时命令（bilibili read/search、youtube read/subtitle、web search），全部返回 ok；所有引用片段在对应内容归一化后逐字匹配。",
    },
    commands: [
      { ...versionRec.record ?? {}, id: "version", command: "agent-reach version", raw_file: rel(path.join(rawDir, "version.json")), raw_sha256: sha256(versionRec.raw_buffer), fetched_at_utc: versionRec.fetched_at_utc, ok: true, result: versionJson.result ?? null },
      ...Object.values(results).map((r) => r.record),
    ],
    channel_coverage: [...new Set(findings.map((f) => f.channel))],
    findings,
    hypotheses,
    limitations: [
      "这是 5 条命令、7 条证据片段的定向快照，不是穷尽检索或系统综述；搜索排序与互动数字随抓取时间变化。",
      "B站简介、YouTube 联盟视频、新浪众测体验稿和知乎用户长帖均为创作者/用户自述或营销材料；无独立实验室复测、无同行评审、无临床功效证据。",
      "Bilibili 返回 published_at 为 null（源未提供），因此以 fetched_at_utc 及原始 stdout 哈希锚定；YouTube 日期为 2026-07-30，新浪为 2022-09-09，知乎为 2021-04-28（含 2025-10-04 追加）。",
      "web 搜索结果正文来自 Agent-Reach/Exa 返回的摘录文本，未另行保存网页完整 HTML；引用只在返回文本内可核对。",
      "没有调用图像/视频理解模型，也没有抓取评论；样本选择（BV11WUJzME7a、3hzYmkgK5Q4）是人工指定的头部样例，不代表随机抽样。",
      "H1–H3 是作者提出的待验证假设，没有来源，不得作为事实引用。",
      "未在仓库存放任何账号、cookie 或 API 密钥；Agent-Reach 的本机登录状态仅由 CLI 自身读取。",
    ],
    reproduction: {
      binary: rel(AGENT_REACH_BIN),
      version: agentReachVersion,
      command: "node tools/v5-research-drill.mjs",
      note: "脚本会重新发起实时网络请求并覆盖本目录的 raw/ 与简报；若网络/搜索排序变化，结果与哈希会变化。验证既有快照请运行 node --test tests/v5-capabilities.test.mjs（只读既有文件，不联网）。",
      install: "在本机用 uv 安装 Agent-Reach 1.6.3 后，二进制位于 %USERPROFILE%\\.local\\bin\\agent-reach.exe；安装命令与 setup/check 记录见 evidence/v5/phase1/research/install.log（若提供）。",
    },
  };
  return brief;
}

function mdEscape(s) {
  return String(s ?? "").replaceAll("|", "\\|").replace(/\r?\n/g, " ");
}

export function renderResearchMarkdown(brief) {
  const lines = [];
  lines.push("# V5 Phase 1 — 真实公开内容研究简报（Agent-Reach 实时抓取）");
  lines.push("");
  lines.push(`生成时间（UTC）：${brief.generated_at_utc}`);
  lines.push("");
  lines.push(`**问题**：${brief.question}`);
  lines.push("");
  lines.push("## 方法与边界");
  lines.push("");
  lines.push(`- 工具：Agent-Reach ${brief.method.tool_version}（${brief.method.install_method} 安装，本地 CLI ${brief.method.binary}）；实时调用 ${brief.method.channels_used.join(" / ")} 三个渠道，共 5 条业务命令，全部 ok。`);
  lines.push("- **没有调用大模型生成结论**：脚本先原样保存 CLI stdout，再按规范 JSON 计算 SHA-256；每个引用片段都在来源文本去掉多余空白后逐字匹配成功，匹配失败会使脚本报错退出。");
  lines.push("- 内容哈希算法：`sha256(JSON.stringify(canonical_item))`，`canonical_item` 存在 [real-brief.json](real-brief.json) 的每条 finding 内；`raw_sha256` 是本次 CLI stdout 原始字节（UTF-8，去 BOM 前）的 SHA-256。抓取时间取对应命令开始时刻（UTC）。");
  lines.push("- 这些来源是创作者自述/联盟导购/单篇用户评测；**只能说明公开内容如何表述与存在哪些痛点线索，不能证明任何产品功效**。");
  lines.push("");
  lines.push("## 有来源的观察（findings）");
  lines.push("");
  for (const f of brief.findings) {
    lines.push(`### ${f.id} — ${f.channel}｜${f.evidence_type}`);
    lines.push("");
    lines.push(`- **结论**：${f.claim}`);
    lines.push(`- **来源**：[${mdEscape(f.source.title)}](${f.source.url})`);
    lines.push(`- **作者**：${f.source.author ?? "n/a"}；**发布日期**：${f.source.published_at ?? "n/a（源未提供）"}`);
    lines.push(`- **抓取时间（UTC）**：${f.fetched_at_utc}`);
    lines.push(`- **URL**：${f.source.url}`);
    lines.push(`- **内容哈希（SHA-256, canonical_item）**：\`${f.content_hash.value}\``);
    lines.push(`- **原始响应哈希（SHA-256, raw stdout）**：\`${f.raw_sha256}\`（[${f.raw_file}](${f.raw_file})）`);
    lines.push(`- **原文片段（逐字匹配）**：“${f.quotes_display}”`);
    lines.push(`- **限定/反面证据**：${f.caveat}`);
    lines.push("");
  }
  lines.push("## 假设（HYPOTHESIS — 无来源、未验证）");
  lines.push("");
  lines.push("> 以下三条不是有来源的结论，不得在对外材料中当作事实引用；它们只是由上述观察触发、待验证的选题假设。");
  lines.push("");
  for (const h of brief.hypotheses) {
    lines.push(`### ${h.id} — ${h.label}`);
    lines.push("");
    lines.push(`- **假设**：${h.text}`);
    lines.push(`- **触发观察**：${h.basis_findings.join("、")}（不是证据本身）`);
    lines.push(`- **理由**：${h.rationale}`);
    lines.push(`- **如何验证**：${h.how_to_test}`);
    lines.push("");
  }
  lines.push("## 局限");
  lines.push("");
  for (const l of brief.limitations) lines.push(`- ${l}`);
  lines.push("");
  lines.push("## 复现");
  lines.push("");
  lines.push("```powershell");
  lines.push("# 前置：Agent-Reach 1.6.3 已安装（uv）；先看版本");
  lines.push("$ar = \"$env:USERPROFILE\\.local\\bin\\agent-reach.exe\"");
  lines.push("& $ar version");
  lines.push("# 一键实时重跑、保存原始 stdout 并重建本简报与 JSON");
  lines.push("node tools/v5-research-drill.mjs");
  lines.push("```");
  lines.push("");
  lines.push("本次业务命令：");
  lines.push("");
  lines.push("```powershell");
  for (const c of brief.commands) {
    if (c.id === "version") continue;
    lines.push(`& $ar ${c.argv.map((a) => (/\\s/.test(a) ? `"${a}"` : a)).join(" ")}`);
  }
  lines.push("```");
  lines.push("");
  lines.push("离线核验既有快照（不联网）：`node --test tests/v5-capabilities.test.mjs`；会重新计算 raw stdout 与 canonical_item 的 SHA-256 并核对抓取时间与 URL 字段。");
  lines.push("");
  return lines.join("\n");
}

export function writeResearchBrief(outDir = OUT_DIR) {
  const brief = buildResearchBrief(outDir);
  fs.writeFileSync(path.join(outDir, "real-brief.json"), `${JSON.stringify(brief, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "real-brief.md"), renderResearchMarkdown(brief));
  return brief;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const brief = writeResearchBrief(OUT_DIR);
    console.log(`research drill ok: ${brief.findings.length} findings, ${brief.hypotheses.length} hypotheses, ${brief.commands.length} recorded commands`);
    for (const f of brief.findings) console.log(`${f.id} ${f.channel} ${f.fetched_at_utc} ${f.content_hash.value.slice(0, 16)}… ${f.source.url}`);
    console.log(`wrote ${rel(path.join(OUT_DIR, "real-brief.json"))} and real-brief.md`);
  } catch (err) {
    console.error(`research drill failed: ${err?.stack ?? err}`);
    process.exitCode = 1;
  }
}
