---
name: dsh-upgrade-recovery
description: 当创始人对 DSH 说「我要更新 DSH，先备份」「升级完了，恢复」「升级保障状态」「取消这次升级恢复」时使用。调用 ArmyWan 本地 upgrade-guard：升级前做受保护且逐文件校验的快照，旧 DSH 完全退出后由后台收尾器恢复账号资料、凭据、插件配置与会话并核验，再重开。不覆盖程序、node_modules 或签署台账，不读取秘密值。
metadata:
  owner: ArmyWan
  version: "1.0.0"
  added_at: "2026-12-27"
---

# DSH 升级保障：备份、等退出、恢复、核验

这是创始人 2026-12-27 指定的升级流程。用户通知「要更新 DSH」就是授权本次 `prepare → restore 排定 →（退出后）恢复/核验/重开`；升级后在**新 DSH 会话**里说「升级完了，恢复」也是授权本次查询并收尾。不要把它扩大为日常自动备份、修改权限、重签台账或其他任务的授权。

工具入口在 ArmyWan 仓库的 `install/upgrade-guard.mjs`（本机仓库 `<CORPS_HOME>`）。它编排的仍是已测试的 `install/backup.ps1`、`restore.ps1`、`verify.ps1`；**不要用别的备份脚本、手工复制 profile、`-Force` 或删除状态文件来替代**。

## 一、先分情景

| 用户说什么 | 现在做什么 |
|---|---|
| 「我要更新 DSH，先备份」/「升级前准备」 | 走下面第二节：核当前状态 → `prepare` → 排定退出后恢复 → 交付备份事实与下一步 |
| 「升级完了，恢复」/「现在什么状态」 | 走第三节：先 `status` 查账，再按该状态决定，不重新制造一次「备份」 |
| 「取消这次升级恢复」 | 先 `status`；仅 `prepared`/`armed`/`failed` 可 `cancel`。`applied`/`attention`/`restoring` 不自动撤销，也不手工删文件 |
| 普通功能任务 | 不用本技能，不碰升级保障状态 |

统一入口（PowerShell）：

```powershell
$guard = '<CORPS_HOME>\install\upgrade-guard.mjs'
$root = 'D:\dsh-recovery-backups'
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
node $guard status --root $root --json
```

默认根 `D:\dsh-recovery-backups`；若真实状态文件记录的根或 DSH 数据目录不同，先报告，不拿另一个目录冒充同一计划。`status`、`prepare` 的错误码和 JSON 的 `state`/`status` 才是回执依据；只看命令已调用、脚本打印成功或 HTTP/进程存在不算完成。不要擅自把状态目录移进军团仓库或 Git。

## 二、升级前：先备份，再排定「退出后收尾」

1. **只读检查现状。** `status --json`。若已是 `prepared`/`armed`/`restoring`，不要覆盖已有计划：向用户报告原快照、计划 ID 与状态；只有用户明确要取消/重做才 `cancel` 后新准备。`applied`/`attention`/`failed`/`cancelled` 是上轮终态，新授权升级可新 `prepare`，但历史记录要保留。
2. **生成并核验新快照。**

   ```powershell
   node '<CORPS_HOME>\install\upgrade-guard.mjs' prepare --root $root --dsh-home $dshHome --repo '<CORPS_HOME>' --json
   ```

   成功的回执应是退出码 0、`status: prepared`、唯一新 `*-pre-upgrade` 快照、64 位 `snapshotManifestSha256`、正数 `snapshotFileCount`。工具实际执行严格稳定源备份、边车/清单核验、`restore.ps1 -VerifyOnly` 逐文件复验与 ACL 保护；含当前明文凭据的受保护副本。**不要把快照路径内容、凭据、清单原文发到 Git/公开渠道。**

   备份失败（源正持续变化、权限/磁盘/清单核验等）就以非 0 退出为准，如实报告退出码/日志路径；不自动加 `-SkipCredentials`、`-AllowLiveWrites` 或改 `restore.ps1 -Force` 绕过。不要沿用上一轮旧快照冒充这次升级前。
3. **现在就排定后台收尾。** `prepare` 只准备快照，不会自己开始等；在同一旧 DSH 会话执行：

   ```powershell
   node '<CORPS_HOME>\install\upgrade-guard.mjs' restore --root $root --wait-minutes 120 --json
   ```

   旧 DSH 正在运行，正常应返回 `outcome: armed`、`state.status: armed`、`workerPid` 为正整数、`workerAlive: true`。这**还不代表已恢复**；它只排定了一个短时后台收尾器。收尾器每约 2 秒查真实 DSH 进程，只有全部退出并静默确认后才在锁内执行一次事务恢复、核验、重开。它不触碰正在运行的配置。
4. **交付给创始人。** 说清：备份已验证、计划 ID/快照名/文件数、后台等待上限、现在可以正常退出并运行官方 DSH 更新。请用户更新完成、重新打开新 DSH 后说「升级完了，恢复」。不要声称已恢复；不要催助手/用户重新发卡或要求平台确认。

## 三、升级后：新 DSH 里先查账，再收尾

### 1. 永远先 `status --json`

- `applied` 且 `verified: true`：真实恢复后核验通过。报告已恢复、计划 ID、恢复时间、核验事实。`relaunch` 若成功显示新进程，否则如实说重开未成功；不要让用户误以为看的是旧快照。
- `applied` 但 `verified` 不是 `true`（理论上生产不该出现）：停止自动动作，报告需复核，不能伪称核验通过。
- `attention`：文件已经恢复但恢复后环境核验失败。报告具体状态与 `verify-last.log`/`worker.log` 路径；**不自动重复 `restore`、不删除 `.pre-restore-*`、不改签名台账**。从失败项查明是程序版本/插件路径/凭据或格式问题，由负责人决定；确属灾难回滚授权另说。
- `restoring`：可能正在或上次中断。不要重复覆盖，不杀进程，不删锁，报告并查 `worker.log`。
- `cancelled`：本轮已取消，目标未被这次恢复改写。若用户仍要保障，需要新的升级前授权/新备份，不能把取消计划直接重新启用。
- `failed`：上次未完成；读回执 `stage`/`error` 与日志。若是后台等退出超时、watcher 不在、恢复前拒绝等未写入目标的情况，可在新会话重新 `restore` 排定；若 `restore` 阶段失败，保留旧数据 `.pre-restore-*` 并报告，先查明，不能盲目反复恢复。
- `none`：没有本轮保障记录。不要凭空说已备份/已恢复；不要拿损坏后的现状新做一份「pre-upgrade」冒充。报告缺少准备，必要找回由用户明确选旧快照。

### 2. 状态为 `prepared` / `armed` / `failed`（可重试）时

```powershell
node '<CORPS_HOME>\install\upgrade-guard.mjs' restore --root $root --wait-minutes 120 --json
```

- 若现在没有任何真实 DSH 进程，工具会直接走「再验备份 → 恢复 → 恢复后核验 → 视需要重开」，返回 `applied` 或需关注的终态；按回执报告。
- 若用户正在新 DSH 会话里说「升级完了，恢复」，当前新 DSH 正在运行是正常情况。工具**不会热恢复**，通常返回/保持 `armed` 并让后台等本次 DSH 完全退出。此时必须明确告诉用户：**「备份已好，收尾已排定；当前新 DSH 还在运行，我不会热改。请保存后完全退出当前 DSH（包括托盘）；全部退出后后台会恢复、核验并自动重开。重开后对我说『升级完了，恢复』确认结果。」** 然后停下等用户关闭；不要尝试自行结束 DSH 进程、模拟按键或绕过进程检查。
- 若状态显示 `armed` 但 `workerAlive: false`，在同一次 `restore`（仍授权范围内）重新排定；检查新 `workerPid`/`workerAlive`。如果两次都无法拉起，如实报告，不自建计划任务、不直接 `restore.ps1 -Force`。
- `armed` 且 `workerAlive: true` 时再次 `restore` 是幂等查询，不重启/叠加第二个恢复。不要手动 kill 旧 worker；新计划由工具自己替换旧 token。

### 3. 限制与诚实边界

- 后台最多等 `--wait-minutes`（1–720，默认 60）；超时变 `failed` / `wait_timeout`，本次不动目标。电脑重启、DSH 安装器杀掉子进程或新 DSH 启动太快让收尾器没看到完整空窗，都可能让它没执行；这不是永久 Windows 服务。新 DSH 里按上一小节重新排定即可，收尾以完全退出为前提。
- 恢复范围固定：`sessions`、`attachments`、`storages`、`profiles`（配置/本地技能/签名钥等，不含 `node_modules` 等生成物）、`credentials` 与少量 `home` 元数据。**不回退程序文件、`.git/corps` 已签台账、权限或业务结论，不重签。** 新版本新增而清单没有的 profile 文件保留；同路径旧文件从快照回放，旧目标保留为相邻 `.pre-restore-<时间戳>`，不可自动清理。
- 核验成功后仍可能有程序与旧 profile 格式不兼容：如实报 `verify.ps1` 结果，不称所有插件/模型/账号一定可用，更不声称已做真实发送或付费调用。若需要从源码重装生成物、升级插件版本或回滚签名钥/台账，那是另一步且按对应授权，不能偷偷塞进 guard。
- 不输出/记录 `.credentials.yaml`、cookie、token、私钥内容；日志只允许路径、哈希、状态与校验事实。不要把 `D:\dsh-recovery-backups\.upgrade-guard` 或快照加入 Git。
