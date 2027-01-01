// Build docs/v5/audit.json + tables from verified evidence JSON. No source edits.
import fs from 'node:fs';
import crypto from 'node:crypto';
const AUD = 'E:/ArmyWan/evidence/v5/audit';
const old = JSON.parse(fs.readFileSync(AUD + '/old-profile-snapshot-preset-summary.json', 'utf8'));
const diff = JSON.parse(fs.readFileSync(AUD + '/source-vs-snapshot-diff.json', 'utf8'));
const matrix = JSON.parse(fs.readFileSync(AUD + '/persona-tools-matrix.json', 'utf8'));
const live = JSON.parse(fs.readFileSync(AUD + '/inventory-live-profile.json', 'utf8'));
const hashes = JSON.parse(fs.readFileSync(AUD + '/hashes.json', 'utf8'));

const DS = 'deepseek-v4.1-flash-1214', GLM = 'glm-5.3', QWEN = 'qwen3.8-flash';
const P = {
  'ai-steward': ['steward', 'steward', GLM, ['research-worker','text-worker','review-worker','image-worker','video-worker','audio-worker','report-worker'], true, '默认在岗候选（§4.4）；旧挂载 @local/dsh-digital-corps（corps-dispatch）'],
  'digital-worker': ['', '', DS, [], false, '通用数字员工模板位，建议不常驻'],
  'dc-01': ['', '', DS, [], false, '人事/组织职能在 roles.yaml 8 契约角色中无对应'],
  'dc-02': ['analyst', 'researcher', DS, ['research-worker','text-worker'], true, '默认在岗候选（§4.4）'],
  'dc-03': ['auditor', 'accountant', DS, ['review-worker','report-worker'], false, '会计档案存在，但 roles.yaml 无会计契约 id，暂借 auditor'],
  'dc-04': ['researcher', 'researcher', DS, ['research-worker'], true, '默认在岗候选（§4.4）'],
  'dc-05': ['copywriter', '', DS, ['text-worker'], false, '无对应档案，暂借 copywriter 契约'],
  'dc-06': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, ''],
  'dc-07': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, ''],
  'dc-08': ['copywriter', '', DS, ['text-worker'], false, '无对应档案，暂借 copywriter 契约'],
  'dc-09': ['', 'engineer', DS, [], false, '工程档案存在，但 roles.yaml 无 engineer 契约 id'],
  'dc-10': ['', 'engineer', DS, [], false, '工程档案存在，但 roles.yaml 无 engineer 契约 id'],
  'dc-12': ['auditor', 'qa', GLM, ['review-worker','report-worker'], true, '默认在岗候选（§4.4）；旧挂载 @local/dsh-digital-corps（corps-review）'],
  'dc-13': ['producer', 'producer', QWEN, ['image-worker','video-worker','audio-worker'], false, '图像查看档 qwen3.8-flash（§5.2）'],
  'dc-14': ['producer', 'producer', QWEN, ['image-worker','video-worker','audio-worker'], false, '图像查看档 qwen3.8-flash（§5.2）'],
  'dc-15': ['producer', 'producer', QWEN, ['image-worker','video-worker','audio-worker'], false, '图像查看档 qwen3.8-flash（§5.2）'],
  'dc-16': ['producer', 'producer', DS, ['image-worker','video-worker','audio-worker'], false, '视频组管理位；§4.4 仅点名 16-01..04 在岗'],
  'dc-17': ['producer', 'producer', QWEN, ['image-worker','video-worker','audio-worker'], false, '图像查看档 qwen3.8-flash（§5.2）'],
  'dc-01-01': ['auditor', 'qa', DS, ['review-worker','report-worker'], true, '默认在岗候选（§4.4）；源 presets.js 15 插件含 @local/dsh-digital-corps（corps-pxf），快照仅 14 插件'],
  'dc-02-01': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, ''],
  'dc-02-02': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, ''],
  'dc-04-01': ['researcher', 'researcher', DS, ['research-worker'], false, ''],
  'dc-04-02': ['producer', 'producer', DS, ['image-worker','video-worker','audio-worker'], false, ''],
  'dc-06-01': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, ''],
  'dc-06-02': ['copywriter', 'screenwriter', DS, ['text-worker'], false, ''],
  'dc-06-03': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, ''],
  'dc-06-04': ['analyst', 'researcher', DS, ['research-worker','text-worker'], false, '批量复核档 deepseek（§5.2）'],
  'dc-10-01': ['', 'engineer', DS, [], false, '工程档案存在，但 roles.yaml 无 engineer 契约 id'],
  'dc-10-02': ['', 'engineer', DS, [], false, '工程档案存在，但 roles.yaml 无 engineer 契约 id'],
  'dc-10-03': ['', 'engineer', DS, [], false, '工程档案存在，但 roles.yaml 无 engineer 契约 id'],
  'dc-11': ['producer', 'producer', DS, ['image-worker','video-worker','audio-worker'], false, ''],
  'dc-16-01': ['copywriter', 'screenwriter', GLM, ['text-worker'], true, '默认在岗候选（§4.4）；编导文本档 glm-5.3（§5.2）'],
  'dc-16-02': ['producer', 'producer', QWEN, ['image-worker','video-worker','audio-worker'], true, '默认在岗候选（§4.4）；成片核对档 qwen3.8-flash（§5.2）'],
  'dc-16-03': ['producer', 'producer', DS, ['image-worker','video-worker','audio-worker'], true, '默认在岗候选（§4.4）'],
  'dc-16-04': ['auditor', 'qa', DS, ['review-worker','report-worker'], true, '默认在岗候选（§4.4）；批量复核档 deepseek（§5.2）'],
};

const presets = old.presets.map((p, i) => {
  const m = P[p.id];
  if (!m) throw new Error('missing mapping for ' + p.id);
  const isSourceDiff = p.id === 'dc-01-01';
  return {
    index: i + 1,
    presetId: p.rowId,
    id: p.id,
    oldName: p.name,
    oldOrder: p.order,
    sourcePlugins: p.pluginCount + (isSourceDiff ? 1 : 0),
    snapshotPlugins: p.pluginCount,
    contractRole: m[0] || null,
    repoProfile: m[1] || null,
    suggestedModel: m[2],
    allowedPools: m[3],
    onDutyCandidate: m[4],
    note: m[5],
    status: '未挂载（live DSH 0 行）',
    draft: true,
  };
});
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
const sourcePluginsTotal = sum(presets, p => p.sourcePlugins);
const snapshotPluginsTotal = sum(presets, p => p.snapshotPlugins);
if (sourcePluginsTotal !== 464 || snapshotPluginsTotal !== 463) throw new Error('plugin totals unexpected ' + sourcePluginsTotal + '/' + snapshotPluginsTotal);
const onDuty = presets.filter(p => p.onDutyCandidate).map(p => p.id);

const upstreams = [
  { id: 1, name: 'OpenMontage', repoStatus: '仅七阶段导演机制（docs/v3/rq-303.md、skills/pipelines/director/），无完整流水线库', dshStatus: '旧 35 预设提及 0；无挂载', verdict: '方法借了，能力未挂载', phase0: 'DC-16-01 人设与挂载必须点名 director 流水线；给出真实入口与一次调用证据' },
  { id: 2, name: 'video-shotcraft', repoStatus: '完整复制 124 张镜头卡 + demos/gallery/guides（skills/pipelines/shot-library/）', dshStatus: '旧 35 预设提及 0；DC-16 人设未点名库路径', verdict: '仓库有货、DSH 没上架', phase0: '挂载到 DC-16-01/02，并实际选卡一次' },
  { id: 3, name: 'awesome-cn-creator-skills 等', repoStatus: '已选 5 个（skills/creator-selected/）：bri-chinese-typeset、bri-cover-generate、bri-video-srt、hook-3s-script、viral-remake；47+ 拒绝记录在 docs/v3/skill-screening.json', dshStatus: '旧 35 预设提及 0；人设声称的定价/文案类技能未挂载', verdict: '选了 5 个，没装到员工身上', phase0: '按岗挂载（封面→DC-14/15、字幕→DC-16-03、hook→编剧岗、viral-remake→DC-06-02、排版→图文岗）；人设声明与挂载一致' },
  { id: 4, name: 'Agent-Reach', repoStatus: '仅合成演练 tools/research-drill.mjs，明示不真正联网；无真实取证实现', dshStatus: '旧 35 预设无；live 仅 windows MCP（已排除 App/PowerShell/FileSystem），无取证 MCP', verdict: '两边都未真接入', phase0: '不得宣称联网取证；先真接一个情报渠道并留调用证据' },
  { id: 5, name: 'codebase-memory-mcp', repoStatus: '壳+文本回退 tools/codebase-memory.mjs、packages/codebase-memory；二进制不在仓库、索引不入 git', dshStatus: 'live 无该 MCP 注册', verdict: '仓库有壳、DSH 没装', phase0: '真装 MCP 并完成一次真实索引/查询' },
  { id: 6, name: 'OpenFilm', repoStatus: '润色演练 + 版本锁 openfilm@0.6.4；剪映导出构造器存在但标 UNVERIFIED', dshStatus: '旧 35 预设提及 0；未安装/未联网', verdict: '未接入', phase0: '不阻塞首单；真实 npx openfilm@0.6.4 mcp + 剪映真实打开后再取证' },
  { id: 7, name: 'agency-agents', repoStatus: '7 份蒸馏档案 roles/profiles/；roles.yaml 8 契约角色；policies/worker-pools.yaml 9 池', dshStatus: '旧 35 个 DC 预设是另一套人设，未对齐', verdict: '两套组织并行', phase0: '用 roles/mapping.md 一行一岗收敛，DSH 只认挂载清单，不认自述' },
  { id: 8, name: 'design.md', repoStatus: 'DESIGN.md + portal/tokens 等设计令牌已被 Portal 采用', dshStatus: '旧 35 预设提及 0', verdict: '仓库已用、DSH 无感', phase0: 'Portal 继续按 DESIGN.md；无需为 DSH 预设造设计岗' },
];

const staleTerms = ['ledger-check','happywan-director','editing-and-sound-craft','dc-16-01','corps_','org/skills','org/knowledge','ARMYWAN_CORPS_ORG_ROOT','cm-cloud','preset-','数字军团'];
const staleRefs = JSON.parse(fs.readFileSync(AUD + '/stale-refs.json', 'utf8'));

const deviations = [
  { id: 'D1', item: '35 个 preset-* 行缺失', oldSnapshot: '35 行（insert）', live: '0 行', action: '以 e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js 为生成源重建；不要用旧快照的 cordis.patch.yml 直接覆盖', severity: 'blocker' },
  { id: 'D2', item: 'preset-dc-01-01 内容差异', oldSnapshot: '14 插件（缺 @local/dsh-digital-corps）', live: '0 行；源 presets.js 为 15 插件（含 corps-pxf）', action: '以源 presets.js 为准；快照只有 463 实例，源 464 实例', severity: 'high' },
  { id: 'D3', item: '@local/dsh-digital-corps 插件缺失', oldSnapshot: '3 个挂载（ai-steward、dc-12、dc-01-01）；快照只含 2 处', live: 'local-plugins/ 与 node_modules 均无该包', action: '二选一：把插件从源重生成后正式安装进 live，或从 3 预设移除该挂载并同步删除 32 预设计 138 条 corps_* 未挂载声明', severity: 'blocker' },
  { id: 'D4', item: 'ui-settings 关闭', oldSnapshot: 'config.enabled=false', live: 'config.enabled=false', action: '非本次删除造成。Phase0 由创始人确认是保留关闭（在 Portal/指南写恢复路径）还是恢复启用；不要静默改', severity: 'decision' },
  { id: 'D5', item: 'better-sidebar 行消失但 bundle 仍在', oldSnapshot: 'row better-sidebar（guideRows:10 等）；bundles 含 dsh-better-sidebar', live: '22 bundles 含 dsh-better-sidebar，但 patch 无该行', action: '确认是否依赖 bundle 默认值；若旧行为需要，由 profiles 重新生成并加回，不要照抄旧快照整块', severity: 'medium' },
  { id: 'D6', item: 'Qwen 图像/视频插件', oldSnapshot: '启用；缺 vision 三键', live: '插入 dsh-qwen-image-generate，启用；defaultModel wan2.7-image-pro、默认视频 happywan 480P；新增 defaultVisionModel=qwen3.8-flash、visionApiKeyEnv=QWEN_TOKEN_PLAN_CN_API_KEY、visionTimeoutMs=120000', action: '保留 live 新三键为准；旧快照配置已过时。另见 D7', severity: 'info' },
  { id: 'D7', item: 'QWEN_HAPPYWAN_API_KEY 引用未找到凭据名', oldSnapshot: '旧 profile 也配 QWEN_HAPPYWAN_API_KEY（插件缺 vision 键）', live: '凭证文件 .credentials.yaml refs 仅 ANTHROPIC_API_KEY、QWEN_TOKEN_PLAN_API_KEY、QWEN_API_KEY、QWEN_TOKEN_PLAN_CN_API_KEY（4 个）；无 QWEN_HAPPYWAN_API_KEY；当前进程环境也无该变量', action: '静态证据显示图像/视频 key 名可能无来源；Phase0 必须用真实无害调用验证（或由创始人确认权益/密钥）；不要打印密钥值', severity: 'high' },
  { id: 'D8', item: 'llm-pi-ai / 默认模型', oldSnapshot: 'qwen-token-plan-cn 3 模型；默认 deepseek-v4.1-flash-1214', live: '相同', action: '保留；§5.2 的管家/DC-12/DC-16-01→glm-5.3 等绑定尚未写入预设，需在 presets.js 生成源里改后再重建', severity: 'high' },
  { id: 'D9', item: 'windows-mcp-bridge 配置差异', oldSnapshot: 'disabled:false；config 与 live 不同', live: 'disabled:false（覆盖 bundle 默认 disabled:true）；command=...windows-mcp.exe serve --exclude-tools App,PowerShell,FileSystem；telemetry off', action: '保留 live 行，不用旧快照覆盖；MCP 共 3 个 serverName=blender/jianying/windows', severity: 'info' },
  { id: 'D10', item: 'MCP 实况只有静态注册', oldSnapshot: '无 digital-corps/CBM/Agent-Reach/OpenFilm MCP', live: '3 个 MCP 注册：blender、jianying、windows；无 codebase-memory / Agent-Reach / OpenFilm', action: '连接是否成功、工具是否可调用本次未测试；Phase0 逐台握手并记录', severity: 'info' },
  { id: 'D11', item: '旧备份仍在本机', oldSnapshot: '—', live: 'backups/layout-20261228/ 5 个文件：cordis.patch.yml 954,571 B、presets.js 976,820 B（35 预设、33 POSTS、旧绝对路径 E:/<旧军团根>/ArmyWan、无 corps-pxf）、dispatch.js、scripts__build_presets.cjs、worktree.js', action: '备份不是权威源且含旧根路径；Phase0 决定清理/隔离，不能被 DSH 意外加载', severity: 'medium' },
  { id: 'D12', item: '旧 MCP 与已装 bundle 冲突', oldSnapshot: 'dc-16 家族 5 个预设在 presets.js 自带 mcp-client（serverName=jianying，旧 @capcut/jianying-mcp 启动路径）', live: '已启用 dsh-jianying-mcp bundle（serverName=jianying，command 为 js 计算）', action: '重建时删除旧 mcp-client 片段，复用已装 bundle 的 jianying MCP，避免重名', severity: 'medium' },
  { id: 'D13', item: 'archive 无军团档案', oldSnapshot: 'e6cb164 archive/ 不存在；corps-archive 在仓库根', live: 'HEAD archive/ 仅 README.md+catalog.json（catalog 为空）；e6cb164 的 59 技能/3 插件/6 快照已删除', action: 'v5 新档案库当前为空，旧物只在 git 历史；不要宣称 archive 可安装', severity: 'info' },
];

const audit = {
  schema: 'armywan.v5.audit.v1',
  generatedAt: new Date().toISOString(),
  timezone: 'Asia/Shanghai',
  readOnly: { sourceCodeEdited: false, commitsMade: 0, staged: 0, wrote: ['docs/v5/audit-report.md', 'docs/v5/audit.json', 'evidence/v5/audit/**'] },
  repo: { path: 'E:/ArmyWan', head: 'fc9fbfd', parent: 'e6cb164', worktreeNote: 'audit outputs untracked (docs/v5/); no source edits', changedFiles: { total: 416, deleted: 383, added: 2, modified: 31, insertions: 130, deletions: 95848 } },
  dsh: { version: '0.3.0-rc.5', profile: 'C:/Users/<user>/.dsh/profiles/desktop', dumpConfig: 'BLOCKED: profile "desktop" is managed exclusively by the Electron application (static files only)', bundlesCount: 22, dependenciesCount: 16, patchBytes: 7504, topLevelEntries: 12, rows: 11, inserts: 1, insertedPluginCount: 1, disabledRows: 3, presetRows: 0, uiSettingsEnabled: false, defaultModel: 'deepseek-v4.1-flash-1214', provider: 'qwen-token-plan-cn', mcpDistinct: ['blender','jianying','windows'] },
  counts: {
    oldSourcePresets: 35, oldSnapshotPresets: 35, sourcePluginInstances: 464, snapshotPluginInstances: 463,
    oldCorpsPluginFiles: 43, oldArchiveTotalFiles: 378, oldArchiveBytes: 7010458, oldSkills: 59, oldPlugins: 3, oldProfileSnapshotFiles: 6,
    archiveHeadFiles: 2, archiveCatalogItems: 0, livePresetRows: 0, liveDigitalCorpsMentions: 0,
    presetsWithDigitalCorpsMount: 3, presetsClaimingCorpsTools: 35, corpsToolClaims: 160,
    presetsClaimingUnmountedCorpsTools: 32, unmountedCorpsToolRefs: 138,
    presetsReferencingKnowledgePaths: 35, knowledgePathRefs: 466,
    presetsWithCustomOrgSkillsDir: 34, presetsMentioningOldSkillPaths: 28, oldSkillPathMentions: 37,
    presetsWithNamedSkillClaims: 15,
    qwenStopRules: 175, presetsWithQwenStopRule: 35, presetsWithOwnModelBinding: 0,
    onDutyDraft: onDuty.length, staleOrgKnowledgeFilesFoundLocal: 0,
  },
  orgKnowledge: { position: '3.2(b) 本机独有档案类，但本机原件亦不存在 → 声明退役、非权威、仓库无副本、本机无副本', verdict: 'DECLARED_RETIRED_NOT_AUTHORITATIVE_NO_COPY', localExists: false, repoHeadExists: false, everInGitHistory: false, filesFound: 0, note: 'E:/<旧军团根> 与 E:\\ArmyWan\\org 不存在；对 E:\\ArmyWan、E:\\dsh-workspace、C:\\Users\\<user>\\.dsh 递归按文件名搜索 05-台账.md / 品牌注册表.md 均 0 命中（未做全盘搜索）；git rev-list --all --objects 对 org/knowledge、org/skills、05-台账.md、品牌注册表.md 0 命中；corps-archive README 也声明不含 org/。故不能列为“本机独有档案清单+哈希”，只能声明已退役、无权威副本、引用必须标注本机档案缺失。' },
  presets,
  upstreams,
  deviations,
  residualSkills: [
    { name: 'ledger-check', archivePath: 'corps-archive/skills/ledger-check/SKILL.md (e6cb164)', disposition: '需修路径；已随 corps-archive 移除，未挂载', detail: '头注自认旧实现 org/check-deliverable.mjs 台账路径过期，现指向 org/knowledge/05-台账.md；台账在本机/仓库均不存在' },
    { name: 'happywan-director', archivePath: 'corps-archive/skills/happywan-director/SKILL.md (e6cb164)', disposition: '需修路径并保留纪律声明；已移除，未挂载', detail: '引用 org/knowledge/15、08；头注明确“默认 480P”已失效、实际档位须创始人书面批准；与 live 插件默认 happywan 480P 存在纪律/配置张力' },
    { name: 'editing-and-sound-craft', archivePath: 'corps-archive/skills/editing-and-sound-craft/SKILL.md (e6cb164)', disposition: '需修路径；已移除，未挂载', detail: '引用 org/knowledge/08、15、16 与 happywan-director' },
    { name: 'cm-cloud', archivePath: 'corps-archive/skills/cm-cloud/SKILL.md (e6cb164)', disposition: '需修路径；已移除，未挂载', detail: '指向 org/skills/cm-cloud-manage/（176 文件）；旧存档中另有 cm-cloud-manage 全量包，但 v5 HEAD 已全部删除' },
    { name: 'cm-cloud-manage', archivePath: 'corps-archive/skills/cm-cloud-manage/ (e6cb164)', disposition: '已作废仅存档；已移除，未挂载', detail: '旧 skills 中带脚本的技能包；v5 无任何挂载/调用证据' },
    { name: '其他 54 个 skills', archivePath: 'corps-archive/skills/* (e6cb164)', disposition: '已作废仅存档（git 历史 e6cb164）；v5 HEAD 不存在', detail: '59 个技能合计 279 文件在 fc9fbfd 全删；无 v5 挂载证据' },
    { name: 'org/skills/README.md（dc-12 声称）', archivePath: '—', disposition: '断链，非技能', detail: '旧 dc-12 人设引用 org/skills/README.md，但该目录/文件已不存在' },
  ],
  staleRefs: { terms: staleTerms, counts: Object.fromEntries(Object.entries(staleRefs).map(([k,v]) => [k, Array.isArray(v) ? v.length : 0])) },
  hashes: { manifest: 'evidence/v5/audit/hashes.json', key: {
    'source presets.js': hashes.files['git-e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js'],
    'source bundle cordis.patch.yml': hashes.files['git-e6cb164:corps-archive/plugins/dsh-digital-corps/cordis.patch.yml'],
    'snapshot cordis.patch.yml': hashes.files['git-e6cb164:corps-archive/profile-snapshot/cordis.patch.yml'],
    'live cordis.patch.yml': hashes.files['live-profile:cordis.patch.yml'],
    'live package.json': hashes.files['live-profile:package.json'],
    'backup presets.js': hashes.files['live-profile:backups/layout-20261228/presets.js'],
    'archive/README.md': hashes.files['git-HEAD:archive/README.md'],
    'archive/catalog.json': hashes.files['git-HEAD:archive/catalog.json'],
  } },
  credentials: { checked: 'names only; no values read into outputs', file: 'C:/Users/<user>/.dsh/.credentials.yaml', refs: ['ANTHROPIC_API_KEY','QWEN_TOKEN_PLAN_API_KEY','QWEN_API_KEY','QWEN_TOKEN_PLAN_CN_API_KEY'], hasHappywanKeyName: false, imagePluginApiKeyEnv: 'QWEN_HAPPYWAN_API_KEY', shellEnvHasHappywan: false },
  limits: [
    'static read-only audit; DSH not started; effective composed config not dumped (desktop profile is Electron-managed)',
    'MCP server connection and Qwen image/video generation were not live-tested; key-name absence is static evidence only',
    'e6cb164 snapshot hashes are git blob sha256; the checked-out extraction under v5-audit had CRLF line-ending differences (worktree artifact), row structure was parsed from the extraction',
    '35-row role/profile/model/pool mapping is an audit DRAFT; roles/mapping.md did not exist at audit time and is owned elsewhere',
    'roles.yaml (8 contract role ids) and roles/profiles (7 HR profiles) use overlapping but non-identical id sets; draft notes where a contract id is borrowed or absent',
    'no org/knowledge inventory with hashes can be given because no copy exists locally or in git history',
  ],
  evidencePaths: ['evidence/v5/audit/hashes.json','evidence/v5/audit/inventory-live-profile.json','evidence/v5/audit/inventory-old-repo-e6cb164.json','evidence/v5/audit/old-corps-archive-files-e6cb164.json','evidence/v5/audit/old-profile-snapshot-preset-summary.json','evidence/v5/audit/source-vs-snapshot-diff.json','evidence/v5/audit/snapshot-vs-live-diff.json','evidence/v5/audit/persona-tools-matrix.json','evidence/v5/audit/stale-refs.json','evidence/v5/audit/tables.md','evidence/v5/audit/upstream-table.md','evidence/v5/audit/deviation-table.md','evidence/v5/audit/commands.md'],
};
fs.writeFileSync('E:/ArmyWan/docs/v5/audit.json', JSON.stringify(audit, null, 2));

// markdown table rows
const esc = s => (s ?? '').replace(/\|/g, '\\|');
const table = presets.map(p => `| ${p.index} | \`${p.id}\` | ${esc(p.oldName)} | ${p.oldOrder} | ${p.sourcePlugins}/${p.snapshotPlugins} | ${p.contractRole ? '`' + p.contractRole + '`' : '—'} | ${p.repoProfile ? '`' + p.repoProfile + '`' : '—'} | ${p.suggestedModel} | ${p.allowedPools.length ? p.allowedPools.map(x => '`' + x + '`').join(' ') : '—'} | ${p.onDutyCandidate ? '在岗候选' : '休眠'} |`).join('\n');
fs.writeFileSync(AUD + '/tables.md', table + '\n');
const upstreamTable = upstreams.map(u => `| ${u.id} | ${u.name} | ${u.repoStatus} | ${u.dshStatus} | **${u.verdict}** | ${u.phase0} |`).join('\n');
fs.writeFileSync(AUD + '/upstream-table.md', upstreamTable + '\n');
const deviationTable = deviations.map(d => `| ${d.id} | ${d.item} | ${d.oldSnapshot} | ${d.live} | ${d.action} |`).join('\n');
fs.writeFileSync(AUD + '/deviation-table.md', deviationTable + '\n');
console.log('audit.json written; presets', presets.length, 'source', sourcePluginsTotal, 'snapshot', snapshotPluginsTotal, 'onDuty', onDuty.length, onDuty.join(','));
console.log('stale term counts', JSON.stringify(audit.staleRefs.counts));
