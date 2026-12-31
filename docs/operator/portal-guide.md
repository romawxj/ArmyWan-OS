# ArmyWan 本地控制台：DSH 设置、军团档案、打开与升级

仓库根目录的 `index.html` 是 ArmyWan 的本地 HTML 入口。它把“先做什么、去哪配置、军团有什么、交付物在哪、怎么用 DSH、怎么升级”放在同一页，并可把可改的设置真正写回本机。它是 **staging 的本地控制台**，不是生产放行面板。新增的 **DSH 设置** 页是 DSH 配置与军团档案的真实本地入口；平台 OAuth 登录、账号授权、付款/充值以及自动发布仍不在这里办理。

## 1. 打开控制台

在仓库根目录运行（需要 Node.js 24.5.0 或更高版本）：

```powershell
cd E:\ArmyWan
npm.cmd start
```

如果 PowerShell 允许运行 `npm.ps1`，也可以直接用 `npm start`；若提示“在此系统上禁止运行脚本”，用上面的 `npm.cmd start` 即可，不必修改系统执行策略。更省事的方式是双击根目录的 `start-armywan.cmd`（它直接调用 `node`，不经过 npm）。默认会打开 `http://127.0.0.1:4318/`，终端按 `Ctrl+C` 停止。常用参数（其他 shell 把 `npm.cmd` 换成 `npm`）：

```powershell
npm.cmd start -- --port 4319          # 4318 被占用时换端口
npm.cmd start -- --no-open            # 只启动，不自动打开浏览器
npm.cmd start -- --no-runtime-detect  # 离线检查界面，不调用本机 dsh --version
```

建议不要从 `index.html` 文件本身进入：浏览器以 `file://` 打开它时不能直接读写本机文件，因此只会显示启动提示。请点击页面上的“打开本地控制台”，或直接在地址栏输入 `http://127.0.0.1:4318/`；同时确认运行 `start-armywan.cmd` 的黑色终端窗口仍然开着（关掉它，服务就停止了）。通过本机 HTTP 地址打开后，页面才能读取 DSH/仓库登记并保存设置。

服务只绑定 loopback 本机地址（`127.0.0.1`、`localhost` 或 `::1`），不为公网或局域网提供服务；没有登录系统，不要用端口转发或反向代理把它暴露出去。地址栏中的 `#dsh` 可直达模型与工具页，`#corps` 可直达读取本机实时状态的军团档案页，`#deliverables` 可直达每人最终交付物索引。

## 2. 页面能做什么

| 页面 | 你会看到/能做什么 |
|---|---|
| 总览 · 开始第一单 | 当前发布旗标、管家开工样例、手工发布工作单入口；可从三种示例目标选一个，也可自己写需求 |
| 快速配置 | 修改称呼、空间名称、默认目标、优先平台、产出形式、语气和期望的下一步；修改 Worker 池并发与超时；处理前会要求保存或放弃未保存改动 |
| 军团 | 角色、能力及阻断状态、工作流、Worker 池、模型/路由、Skill、MCP/集成、插件 bundle 观测、DSH 适配与隔离候选观察 |
| 资产 | 最终审计报告与交付物、目录地图、阅读顺序、发布硬门；明确区分已复核能力和未验证项 |
| DSH 设置与军团档案 | **军团档案**读取当前 desktop profile 的实时 Provider、MCP、全部 Skill 来源、已登记插件与归档差异，不把旧 staging 清单混在正上方；**模型与工具**还可在页面内新增/编辑/删除本地配置。未安装且路径完整的归档项可一键安装，含 `<CORPS_HOME>` 占位符的插件会明确标为不可直接安装 |
| 交付物 | 只读实时汇总组织台账 `org/knowledge/05-台账.md`、每位责任人的主仓最终交付物及未验收工作树草稿；区分已验收通过、复核未通过待返工、待验收/进行中与台账未登记，可搜索、按状态筛选并只读预览文本/HTML/JSON 正文 |
| 上手与升级 | DSH 首次使用四步、从一句话开始的开工流程、DSH 升级步骤、官方入口、前后台能力边界、新手问答 |

其余页面读取仓库里的登记表、`docs/` 文档清单、`deliverables/` 报告、当前 Git 版本与本机 DSH 版本。缺失的 MCP 或账号资料会显示“未采集/未验证”，不会伪装成 0 或已授权。整体发布结论与阻断项来自 stage-control 最终检查器，保持 fail-closed。

DSH 页不直接把 `~/.dsh/.credentials.yaml` 原样发给浏览器：它只展示凭据名、脱敏指纹和账号记录名/类型。页面里看到的 MCP 是 profile 中可解析的配置（本机已有内置/插件提供的桥接，也可新增自定义的 stdio 或 streamable-http 服务）；是否启动、工具是否成功连接仍要看 DSH 自身，本页不做 MCP 进程探活。

## 3. 哪些设置会真正保存

### 3.1 ArmyWan 的三类原有写入

1. **沟通偏好** → `config/portal-settings.yaml`（schema `armywan.portal-preferences.v1`）。只允许白名单字段；写入经过 trim、长度、枚举、重复项、控制字符校验，并拒绝修改 `schema`、`version`、`updated_at` 等页面管理字段。更新时用临时文件加原子重命名。
2. **Worker 池** → `policies/worker-pools.yaml` 中现有池的 `concurrency`（1–16）和 `timeout_ms`（1000–600000）。不能增删池或修改熔断器等其它字段；不合法请求不会落盘。
3. **工作单** → 只写入被 Git 忽略的 `work-orders/<编号>/`。`POST /api/work-orders` 只接收 `brief`，把已保存的沟通偏好作为“仅作沟通参考”附在后面，再调用现有手工交付模块生成 `original-request.txt`、`steward-work-order.md`、`manual-publish-checklist.md` 与 `intake.json`。它不登录平台、不上传、不自动发布，也不把偏好当作平台授权。

### 3.2 DSH 配置写入（仅本机服务，显式提交才落盘）

只读接口 `GET /api/dsh/state` 从 `DSH_HOME`（未设置时为 `~/.dsh`）下的 `desktop` profile 汇总状态，不回传原始密钥、Cookie 或账号令牌。以下写操作都需要同源 CSRF 令牌、JSON Content-Type 和校验后的字段：

- **API Key 引用** → DSH 自己使用的 `.credentials.yaml` 顶层 `refs`。可以新增/替换或删除引用名；凭据值经本机 loopback 表单 POST 写入，不进入 ArmyWan 仓库、`config/`、静态文件或 `GET /api/dsh/state`，保存成功后输入框立即清空。状态只显示掩盖后的指纹，例如 `sk-a…wxyz`。修改前会再次核对文件是否被 DSH 并发改写；并发冲突返回 409，不覆盖外部改动。凭据文件写入是原子替换、尽力设为仅当前用户可读写；本页不自动备份也不导出密钥。新 Key 何时被 DSH 当前进程加载取决于 DSH；如引用未生效，重启 DSH 后再试。
- **Provider 路由** → profile 的 `cordis.patch.yml` 中 `llm-pi-ai` 行。`api` 和 `baseURL` 都可以留空：DSH 的 pi-ai 目录能为目录内模型自动继承协议和端点，页面会明确标注“继承内置目录”；新增的未知路由或自定义端点仍应填写这两个字段。`api` 非空时只接受 `openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai` 四种协议；模型 ID、可选 `apiKeyEnv` 引用名、Base URL 格式继续校验。保存保留未展示的 Provider 顶层字段（如 headers/routing）和同名模型既有元数据（显示名、上下文、输出上限等）；不能删除当前默认路由（409）。写回前保存 `providers-*.yml` 自动备份（同类保留最近 10 份）。
- **默认模型** → 同文件 `agent-default-model` 行；只能选择已存在 Provider 的已登记模型。写回前保存 `patch` 自动备份。模型路由和 MCP/Provider 改动通常需要在 DSH 重新加载后生效。
- **MCP 服务器** → 页面读取 profile bundle 提供和用户 overlay 的配置；内置/插件提供的服务器只可开关（写入 disabled overlay）或恢复，不能在此改命令。自定义 MCP 可新增/编辑/删除，使用 `custom-mcp-*` 行；状态只返回环境变量的**键名**，不回显值。编辑时环境变量输入留空会保留旧值，填写则替换。写入前备份 `cordis.patch.yml`。这属于改 DSH profile 配置，不是在 ArmyWan 里另造一套 MCP 管理器。
- **插件** → `~/.dsh/skills` 与 profile `package.json`/`node_modules` 的包登记状态会被列出；归档插件仅在本机未登记、无残留且归档文件不含 `<CORPS_HOME>` 占位符时一键安装到 profile 的 `node_modules`，并按归档中是否存在 `cordis.patch.yml` 决定是否追加 bundle。含占位符的快照在页面会标为不可一键安装，直接调用安装 API 也会返回 409 并保持 profile 不变。安装前自动备份 `package.json`；不覆盖 live 版本，不卸载/禁用插件（仍去 DSH 官方插件页）。安装结果是“已安装到文件”，需重启 DSH 后加载；归档外的 npm 依赖不由本页代为联网安装。
- **Skill** → 列出 DSH 安装包内置、已启用插件的运行时静态登记（如 `dshmarket` 注册的安装卡片）、插件附带、本机 `~/.dsh/skills`、Agents/Codex 外部目录与 Git 归档。内置/运行时项只读，不改写成可安装归档项；归档安装只把 `corps-archive/skills/<id>` 复制到 `~/.dsh/skills/<id>`。若目标已存在且内容一致则幂等成功；若已存在但内容不同返回 409，**不覆盖本机改动**。新技能通常在新会话或重启 DSH 后出现。运行时登记是基于已启用插件源码的只读静态识别，不执行插件代码；安装包或插件后来移除了某个 Skill，页面会以新的探测结果为准。
- **图像与视频生成模型** → 单列本机生成插件（如 `dsh-qwen-image-generate`）当前端点支持的全部目录模型与视频端点映射，包括 `happywan` / `happywan-prime` / `happywan-prime-us` 这些当前视频端点模型，以及使用另一端点的 `wan3.0-video*`/`happyhorse-*` 模型；标明每个模型所属端点、是否匹配本机配置的视频端点，以及缺失的凭据引用。这里只读展示，不发生成请求，不证明账号配额/付费可用。插件源码、preset 与模型目录变更后刷新页面；后端进程是旧版本时需重启控制台。
- **Agent 预设** → 读取 profile 的 `cordis.patch.yml` overlay 与当前用户 Agent 预设数据源，分类展示本机生效、用户覆盖/自定义和内置项，不把内置默认数当作已持久化的用户自定义项。

所有 DSH 写操作的结果均返回“重新读取后的安全状态”，仍不包含原始密钥。自动备份位于 profile 下的 `.armywan-backups/`，页面会显示其绝对路径；需要回退时请先退出相关修改并人工核对备份内容后替换，不要把含有本机路径的备份提交到 Git。

**不会在本页做的事**：平台 OAuth/账号登录授权、密码/验证码输入、订阅/充值/付费、外部发布、自动切换 live profile 或修改发布/迁移/付费旗标。DSH 账号页与平台官方流程仍是这些动作的唯一入口；页面也不会读取浏览器 Cookie、系统密钥链或运行中的 DSH 会话数据库。

## 4. 军团档案与一键安装

`corps-archive/` 是随 Git 备份的军团本地档案，不依赖 `E:` 原目录或网络下载。索引 `corps-archive/catalog.json` 记录 59 个 Skill 与 3 个本地插件（约 5.9 MB、370 个文件）；README 说明来源、许可与安全边界。第三方 Skill 的来源与链接按原元数据保留，不假称全部为军团原创。

- 59 个**归档** Skill 快照包含 `SKILL.md`、脚本、参考资料和图片；实时 Skills 总数还会加上 **DSH 安装包内置/运行时**、**插件附带**、**本机 Agents/全局目录** 与 **Codex 外部只读**项，互不重算。页面可按全部/已在本地/Git 归档/DSH 内置或运行时/插件附带/本机外部只读筛选并搜索，来源、状态与安装数都列出。例如 `happywan-director` 当前属于“Git 归档 · 可安装”，而 `computer-use`、`dsh-doc`、`office` 等属于“DSH 内置/运行时 · 可用”。
- 本地插件为 `dsh-blender-mcp`、`dsh-digital-corps`、`dsh-qwen-image-generate`；源码、测试、许可证和 package.json 一并入仓。页面分别列出本机已登记插件（内置/第三方）、本机可用 Skill（插件附带/外部目录）和归档差异；未收入归档的上游 npm 插件只标明来源，不声称已 Git 备份。
- 归档不含 `.git`、`node_modules`、`.env`、Cookie、账号或真实密钥；构建与使用不会启动外部网络下载或把本机原始目录写进清单。源文件中遗留的本机旧根路径已统一脱敏为 `<CORPS_HOME>` 占位符；其中 `dsh-digital-corps` 有 12 个文件含占位符（含生成好的 `cordis.patch.yml`/`presets.js`），仅设置 `DSH_CORPS_HOME` 不会替换这些字面量，所以不会被列为可一键安装。归档也**不包含**开发根目录的 `org/` 知识库、提示词、运行数据或依赖安装结果。归档可能来自比本机已装版本更新的开发源，页面只对照差异，不用 live 反向覆盖。临时导入清单 `.archive-import.json` 由 `.gitignore` 忽略。

## 4.1 交付物索引

`GET /api/deliverables` 是只读聚合，默认读取 `../数字军团/ArmyWan/org/knowledge/05-台账.md` 与 `../数字军团/ArmyWan/org/deliverables/`，并合并 `../dsh-workspace/worktrees/<RQ编号>/org/deliverables/` 中尚未验收的工作树文件。可用环境变量 `ARMYWAN_CORPS_ORG_ROOT` 与 `ARMYWAN_WORKTREES_ROOT` 指向别处的组织仓库与工作树目录；默认路径不存在时接口仍返回可用页面并给出告警，不会猜测或编造交付物。

- 状态严格取自台账第 10/11 列：已完成且独立复核通过为“已验收通过”；复核含“不通过”为“复核未通过 · 待返工”；台账“进行中/待验收/待批准”为进行中；其他保持“未识别”。没有对应交付目录的历史台账行单独显示数量，不混入任务卡片。
- 每个任务展示唯一负责人（如 `顾言 / DC-04`）、交付路径、状态、最后修改时间、来源（主仓或工作树）和文件明细。只有工作树草稿、且台账未通过的草稿会标注“尚未验收”，防止把 v01/v02 草稿误当最终交付。
- 点击 Markdown、TXT、JSON、HTML、YAML、CSV 或日志文件，经 `GET /api/deliverables/file?token=...` 在当前页面只读预览；服务端拒绝 320 KB 以上文件及不支持预览的扩展名，前端始终按转义文本渲染，不执行 HTML/脚本。图片、视频、压缩包、二进制和超大文件只显示相对路径，复制路径后用本机应用打开。
- 这是只读页面：不自动验收、不移动工作树产物、不修改台账、不提交、不推送、不发布。页面上的“刷新”只重新读取磁盘与台账，不缓存文件内容。生成结果的责任、验收判断和发布动作仍由组织流程与创始人负责。

重建索引与独立复验（不会写 DSH profile）：

```powershell
node tools/build-corps-catalog.mjs
node --test tests/dsh-settings-portal.test.mjs
```

## 5. 第一次使用 DSH

1. **启动。** 桌面端直接打开已安装的 DeepSeek Harness。使用官方 npm 预览渠道时，在已安装 Node.js 的终端运行 `npx @deepseek-ai/dsh web`，再打开命令打印出的本机地址。
2. **配置模型。** 打开 DSH 的 **设置 → 模型**，填写 DeepSeek API Key 并保存；也可以在本控制台 **DSH 设置** 页保存凭据并设置默认模型。密钥只保留在 DSH 的安全存储中，不要写进仓库或对话。
3. **选择工作区。** 在侧边栏点击“选择工作区”，添加本仓库的根目录并选中它。选中工作区前，会话输入框不可用；DSH 进程的启动目录只是默认文件系统位置，不等同于已经选中工作区。
4. **开始第一单。** 新开一个会话，把“总览”或“上手与升级”里的开工样例发给管家。需要先留本地记录时，在页面“开始第一单”生成工作单，或运行 `node tools/steward.mjs "你的业务需求"`；然后打开 `work-orders/<编号>/steward-work-order.md`，由你本人检查事实并在自己的平台账号里完成最终发布。

更详细的手工开工流程见 [`start-here.md`](start-here.md)。

## 6. 升级 DeepSeek Harness

页面顶部会显示本机检测到的 DSH 版本和仓库登记的适配状态。**检测到版本不等于已放行**：当前记录里的隔离候选 `0.4.0-rc.2` 仍有 6 个 bundle 跳过、3 个 patch 项缺失，`migration_ready=false`；这些事实来自 `compatibility/dsh.yaml` 与升级证据，不应被页面或手改 YAML 改成通过。

### 6.1 通用顺序

1. **记版本、先备份。** 记下页面顶部检测到的版本；退出 DSH 后，把旧 profile 与工作区数据备份到受控的本机位置，并准备旧安装包用于回退。备份不要进 Git，也不要发到对话里。
2. **读官方的发行/迁移说明与本仓兼容性登记。** 确认你所在渠道的更新时间、Node 要求、旧插件与 profile 的兼容性。破坏性变更在开发者预览阶段会出现；不要只因为版本号更大就直接替换。
3. **只在隔离环境试候选。** 把候选安装包或 npm 预览版本放到新的隔离 `DSH_HOME` / 非 `desktop` profile 中验证，复跑仓库的适配探针、测试与最终检查。不要改动或指向唯一的 desktop/live profile，也不要手工改安装目录里的 `app.asar`。
4. **按你的安装渠道更新。** 见下面“两条渠道”。
5. **重新验证后再决定是否放行。** 刷新本页核对检测版本与适配状态，然后在仓库根目录运行：

   ```powershell
   npm test
   npm run verify
   node tools/check-final-requirements.mjs
   ```

   这些命令验证 ArmyWan 的策略、登记、手工内容链、运行时与本机控制台，不会自动证明新 DSH 的所有工具都已验证，也不会把 `production_dispatch_allowed`、`live_profile_switch_allowed` 等发布旗标改为 `true`。若升级后手工发布链或本页的 DSH 配置接口不可用，先停下并用旧安装包与旧 profile 回退；不要强行写不兼容版本的 profile。

### 6.2 两条渠道

- **桌面端**：从 [DeepSeek Harness 官网](https://deepseek.com/harness/) 或 [官方文档](https://deepseek-harness.github.io/deepseek-harness/) 获取当前桌面端发布说明与安装包；退出正在运行的 DSH 后，按官方步骤安装新版到原位置，保留旧安装包。桌面端 profile 名称由应用保留，普通 npm CLI 不应管理它。
- **npm / npx 预览渠道**：官方 README 的启动方式是 `npx @deepseek-ai/dsh web`；需要明确使用最新版时可运行 `npx @deepseek-ai/dsh@latest web`。要复现某次验证，请固定 `@版本号`，不要把 `latest` 的结果当成已验证版本。升级后先用隔离 profile 验证，再另行决定是否切换。

官方资源：[官网（桌面端下载）](https://deepseek.com/harness/) · [官方文档](https://deepseek-harness.github.io/deepseek-harness/) · [GitHub 仓库](https://github.com/deepseek-ai/deepseek-harness) · [README（启动说明）](https://github.com/deepseek-ai/deepseek-harness/blob/master/README.zh.md)

本页不提供也不执行“一键升级”、live profile 切换或迁移。外部动作、付费、生产派发、迁移与 live 切换仍走原生审批与硬门。

## 7. 本机服务安全边界

- 静态资源只从固定白名单提供：根 `index.html` 和 `portal/` 下的 CSS、JS、SVG；没有目录遍历，没有外部 CDN、字体或脚本，断网也能渲染。
- 响应带 CSP（`default-src 'self'`、`script-src 'self'`、`frame-ancestors 'none'` 等）、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer` 与 `Cache-Control: no-store`。
- 所有写 API 必须同时满足：请求 `Host` 为本机 loopback；`Origin` 与当前服务同源；存在 `Sec-Fetch-Site` 时只能是 `same-origin`/`none`；携带 `GET /api/state` 发放的随机 CSRF 会话令牌；`Content-Type: application/json`；请求体不超过 64 KB。跨站页面不能借浏览器改配置或生成工作单。
- 写接口只接受固定 JSON 字段与校验后的值；工作单错误只返回公开元数据与相对目录标签，不暴露绝对路径或原始异常。DSH 错误只返回本页错误码和校验后的中文提示，不把密钥值写入错误或日志。
- **DSH 页是受控的本机配置客户端**：后端读取 `~/.dsh` 下配置，`GET /api/dsh/state` 只返回脱敏指纹、账号记录名/类型和配置字段；原始 API Key/自定义 MCP 环境变量值不会在读取状态中返回。页面不直接读取浏览器 Cookie、系统密钥链或运行进程数据库。请仍把本机控制台当作敏感管理面，不要把端口暴露给不可信网络或共用不可信账户。
- 明文密钥只在用户提交凭据表单时经 loopback HTTP 送往本机服务，并存进 DSH 自己的 `.credentials.yaml`（及自定义 MCP 的 profile 配置，若用户填写）；不落进 ArmyWan 的 `config/portal-settings.yaml`、工作单、日志或 Git。不要把 API Key、密码、验证码、Cookie 或真实客户隐私写进仓库、手工偏好、Agent 对话或问题单。

## 8. 排障与复验

- **页面只有“请启动本机服务”提示**：这是 `file://` 或服务未运行；回根目录运行 `npm start`，或双击 `start-armywan.cmd`，再打开终端显示的 `http://127.0.0.1:.../`。
- **端口已被占用**：用 `npm start -- --port 4319`，不要杀未知进程。
- **保存提示冲突或未保存**：页面会保留未保存标记；先保存或放弃，再切换设置页。本机偏好写入只有一份来源 `config/portal-settings.yaml`。
- **DSH 页显示无法读取/错误**：确认本机 `~/.dsh` 下有 `desktop` profile 且 `cordis.patch.yml` 顶层是列表；本页不会修复或重写异常形状的 YAML。若只改过运行中 DSH 设置，先点“重新读取”；并发修改时刷新重试，不会强行覆盖。
- **保存凭据后路由仍用旧 Key / 引用缺失**：确认 Provider 的 `apiKeyEnv` 名称与凭据名一致，并重启 DSH；页面会标出引用是否存在。API Key 指纹不等于已经验证该供应商可调用。
- **插件/Skill 已安装但当前会话没有出现**：插件需要重启 DSH；Skill 需要新会话或重启，然后检查分类与文件状态。不要为了强制出现而覆盖本机已有内容。
- **刷新后版本没变**：先确认 DSH 真的退出并切换了二进制/应用，再刷新本页；页面每次 `GET /api/state` 会重新检测，不缓存旧状态。
- **自动测试**：`node --test tests/portal.test.mjs tests/dsh-settings-portal.test.mjs` 覆盖设置校验、偏好与 Worker 池写回、工作单、本机服务安全头/来源/CSRF/请求大小、只读状态接口、DSH 安装包内置/插件运行时 Skill（含模拟 asar 与 `dshmarket` 静态登记）、媒体模型目录/预设，以及 DSH 配置的隔离 fixture 读写/脱敏/备份/不覆盖与归档安装；`npm test` 会连同既有治理与运行时测试一起跑。真实浏览器的隔离端到端脚本在 Git 忽略的 `var/`，不会修改 live profile。

相关代码：`apps/portal/index.mjs`（本机 HTTP 服务与 API）、`apps/portal/settings.mjs`（偏好与工作单合并）、`apps/portal/state.mjs`（只读状态聚合）、`apps/portal/dsh-settings.mjs`（DSH 状态/配置/归档安装）、`portal/portal.js` 与 `portal/dsh.js`、`portal/portal.css` 与 `portal/dsh.css`、`tools/portal.mjs`（启动器）、`tools/build-corps-catalog.mjs`（归档索引）、`tests/dsh-settings-portal.test.mjs`、`start-armywan.cmd`（Windows 双击入口）。
