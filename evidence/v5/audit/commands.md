# v5 审计复跑命令与口径

> 审计时点：2027-01-01（Asia/Shanghai）。所有命令在 `E:\ArmyWan` 仓库根执行（PowerShell 7 / Node v24.5.0）。
> 只读：不运行任何会写入 DSH profile 的命令；不调用模型/图像/视频/MCP；脚本输出仅落 `evidence/v5/audit/` 与 `docs/v5/audit.json`。
> 哈希/大小以 **git blob** 为准；`E:\dsh-workspace\v5-audit\` 下的旧源/旧快照检出副本仅用于脚本解析（Windows 换行转换可能使字节数不同），不更改仓库。

## 1. 环境与快照前提

```powershell
Set-Location E:\ArmyWan
git rev-parse HEAD                       # fc9fbfd…
git rev-parse HEAD^                      # e6cb164…
dsh --version                            # 0.3.0-rc.5
Test-Path 'E:/<旧军团根>'                   # False（本机旧档案不存在）
Test-Path 'E:\ArmyWan\org\knowledge'      # False（仓库无 org/knowledge）
Test-Path 'C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml'   # True

# org 文件的本机常见位置抽查（0 命中；非全盘搜索）
foreach ($r in 'E:\ArmyWan','E:\dsh-workspace','C:\Users\<user>\.dsh') {
  foreach ($f in '05-台账.md','品牌注册表.md') {
    Get-ChildItem -LiteralPath $r -Recurse -File -Filter $f -ErrorAction SilentlyContinue
  }
}
```

旧源与旧快照的分析用检出（若不存在则重建；**不要**往仓库里写）：

```powershell
$v5 = 'E:\dsh-workspace\v5-audit'
New-Item -ItemType Directory -Force -Path "$v5\old-digital-corps", "$v5\old-profile-snapshot-e6cb164" | Out-Null
git archive e6cb164 corps-archive/plugins/dsh-digital-corps | tar -x -C "$v5\old-digital-corps"
# 旧 profile 快照（分析副本；逐文件导出等价于 git show e6cb164:corps-archive/profile-snapshot/<name>）
git archive e6cb164 corps-archive/profile-snapshot | tar -x -C "$v5\old-profile-snapshot-e6cb164"
```

> 注意：本次实际使用的快照副本是逐文件 `git show` 导出，带 Windows 换行转换（如 `cordis.patch.yml` 1,184,061 B vs git blob 1,166,408 B）。脚本只解析其 YAML 结构；**报告与哈希一律引用 `hashes.json` 的 `git-e6cb164:*` 条目**。若用 `git archive` 重新展开得到 LF 版本，解析结果相同（35 行 / 463 实例），字节数与 `old-profile-snapshot-preset-summary.json` 里记录的检出哈希可能不同。

## 2. 一键复跑（按依赖顺序）

以下 12 个脚本都已在本次审计中实际运行过；全部用绝对路径，运行前先确保上文两个分析目录存在。

```powershell
Set-Location E:\ArmyWan
$S = 'E:\ArmyWan\evidence\v5\audit\scripts'
node "$S\inventory-old-repo.mjs"          # → inventory-old-repo-e6cb164.json, old-corps-archive-files-e6cb164.json
node "$S\inventory-live-profile.mjs"      # → inventory-live-profile.json（只读 live profile；凭据只记名称）
node "$S\analyze-presets.mjs"             # → old-profile-snapshot-preset-summary.json（35 行 / 463 实例 / 逐行插件）
node "$S\persona-tools-matrix.mjs"        # → persona-tools-matrix.json（35 行人设 vs 挂载矩阵）
node "$S\diff-source-vs-snapshot.mjs"     # → source-vs-snapshot-diff.json（只差 dc-01-01）
node "$S\compare-snapshot-live.mjs"       # → snapshot-vs-live-diff.json
node "$S\collect-stale-refs.mjs"          # → stale-refs.json（git grep -F HEAD）
node "$S\hash-evidence.mjs"               # → hashes.json（77 个关键文件）
node "$S\build-audit.mjs"                 # → docs/v5/audit.json + tables.md / upstream-table.md / deviation-table.md
```

仅打印、不落盘的分析脚本（本次用于人工核验，可复跑）：

```powershell
node "$S\analyze-source-presets.mjs"      # 源 presets.js：35 定义 / 464 实例 / 逐插件频次 / CORPS_HOME 占位
node "$S\analyze-old-profile.mjs"         # 旧快照 patch 顶层结构、35 行、463 实例、non-preset 插件频次
node "$S\inspect-old.mjs"                 # 旧 corps-archive 目录结构
node "$S\probe-persona-and-tools.mjs"     # 人设文本里的工具/路径字符串探针（grep 辅助）
node "$S\probe-snapshot-structure.mjs"    # 旧快照顶层 key 结构
node "$S\analyze-source-presets.mjs" | Select-String 'CORPS_PRESETS|plugin instances'  # 期望 35 / 464
```

> `build-audit.mjs` 内含 `readOnly.wrote` 清单；它生成 `docs/v5/audit.json` 与 3 个表片段，`docs/v5/audit-report.md` 由人工写入（同属授权输出范围）。

## 3. 直接用 git / 文件系统的核对命令

```powershell
# 3.1 fc9fbfd 删除边界
git diff --name-status e6cb164 fc9fbfd
git diff --shortstat e6cb164 fc9fbfd                   # 416 files changed, 130 insertions(+), 95848 deletions(-)
git ls-tree -r -l e6cb164 corps-archive | Measure-Object -Line     # 378
git ls-tree -r -l fc9fbfd archive | Measure-Object -Line           # 2（README.md, catalog.json）
git ls-tree -r -l e6cb164 archive | Measure-Object -Line           # 0

# 3.2 org/knowledge 从未入 git
git log --all --oneline -- org/knowledge org/skills '**/05-台账.md'
git rev-list --all --objects | Select-String 'org/knowledge|org/skills|05-台账.md|品牌注册表.md'   # 0 命中

# 3.3 旧源 / 快照的关键对象（hash-object = git blob）
git rev-parse e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js
git cat-file -s e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js           # 1088751
git rev-parse e6cb164:corps-archive/profile-snapshot/cordis.patch.yml
git cat-file -s e6cb164:corps-archive/profile-snapshot/cordis.patch.yml             # 1166408
Get-FileHash -Algorithm SHA256 'C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml'
Get-FileHash -Algorithm SHA256 'C:\Users\<user>\.dsh\profiles\desktop\package.json'

# 3.4 live 关键事实（只读）
Select-String -Path 'C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml' -Pattern 'enabled: false|preset-|insert:|serverName|defaultModel|defaultVisionModel|visionApiKeyEnv|defaultVideoResolution' -Context 0,1
(Select-String -Path 'C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml','C:\Users\<user>\.dsh\profiles\desktop\package.json' -Pattern 'digital-corps' -SimpleMatch | Measure-Object).Count   # 0
Get-ChildItem 'C:\Users\<user>\.dsh\profiles\desktop\backups\layout-20261228' | Select-Object Name,Length

# 3.5 残留引用（HEAD）
git grep -n -F 'ledger-check' -- . ; git grep -n -F 'happywan-director' -- . ; git grep -n -F 'editing-and-sound-craft' -- .
git grep -n -F 'org/knowledge' -- . ; git grep -n -F 'org/skills' -- . ; git grep -n -F 'corps-archive' -- . | Measure-Object -Line
git grep -n -F 'ARMYWAN_CORPS_ORG_ROOT' -- . ; git grep -n -F 'cm-cloud' -- . ; git grep -n -F 'preset-' -- . ; git grep -n -F '数字军团' -- .

# 3.6 archive 空库证据
Get-Content archive\catalog.json        # skills/plugins/files/bytes 全 0
```

补充：本次用 `Get-FileHash` / Node crypto 核对 live 与备份文件；凭据文件只做键名统计，绝不输出值（命令示例：仅 `Select-String -Pattern '^\s*-\s*[A-Z0-9_]+|^[A-Z0-9_]+:'` 取名称，不打印整行）。**不要在最终报告或回复里粘贴任何密钥**。

## 4. 交付前后状态核对

```powershell
git status --short
# 期望：无已跟踪文件修改（git diff / git diff --cached 为空）；未跟踪项包括 docs/v5/audit-report.md、docs/v5/audit.json（及 requirements-v5.md）。
# 注意：.gitignore:3 忽略 evidence/，所以 evidence/v5/audit/** 不出现在 git status，属正常；并行同事的 apps/portal/v5-*.mjs 未跟踪文件不是本审计产物。
git diff --stat
git diff --cached --stat
```

## 5. 已知限制（与报告 §1.3 一致）

- 不做真实模型/图像/视频/MCP 调用；`QWEN_HAPPYWAN_API_KEY` 是否有可用来源只做了静态名称核对，需 Phase 0 真实验证。
- `dsh --dump-config --profile desktop` 被桌面端拒绝；live 状态以 profile 文件与已安装 bundle patch 的静态读取为准。
- 旧 `org/knowledge` 原件（`E:/<旧军团根>`）已不存在，无法生成清单/哈希；报告不伪造。
- `roles/mapping.md` 审计时不存在；报告第 3.1 节映射为草案，非权威。
- 备份 `layout-20261228` 为旧版（缺 `corps-pxf`），与生成源并不一致；不能作重建输入。
