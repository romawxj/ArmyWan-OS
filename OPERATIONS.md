# 运行、备份、恢复与演练

## 正常运行

```powershell
npm ci
npm run generate
npm run verify
npm run drill
```

`npm run drill` 只在 `evidence/final-audit/FINAL-AUD-20261229-01/14-business-drill` 写入隔离 SQLite/JSON，不代表真实商业结果。`evidence/`、`backups/`、`var/` 被 `.gitignore` 排除。

## 备份与回滚

`tools/recovery-drill.mjs` 在 `evidence/.../15-recovery-drill` 执行：创建隔离台账 → 检查点/关闭 → 复制备份与 SHA-256 清单 → 损坏活动文件 → 用备份恢复 → 复验审计与完整性。回滚以备份为准，不能“手工修一下数据库”。本演练只证明**隔离态文件恢复**，不替代真实 profile 恢复演练。

恢复任何真实数据前，必须：

1. 获取 founder `recovery.restore` 一次性批准，绑定备份哈希、目标与时间窗。
2. 保留当前活动文件只读副本与备份清单；先恢复到新路径并校验 SHA-256。
3. 在隔离路径跑 `sqlite integrity_check` 与 `verifyAudit`。
4. 通过后切换并保留旧目录；失败则自动/手动切回，状态必须如实写 FAIL。

## DSH / profile 边界

旧 profile 的最终备份由 `install/backup-profile.mjs` 在改动前完成，文件级哈希/统计写 `evidence/.../backup-profile-report.json`。备份包含本机配置，可能含凭据，必须留在本机限制访问，禁止粘到聊天、Git、截图或证据包。

目前**未**把旧 profile 切换到新内核，也未修改正在运行的 DSH；旧 profile、旧仓保持原状。`app/profile-staging` 如创建，仅用于隔离恢复演练，必须保持 ignored。没有找到 DSH 0.4.0/pip 包与对应 adapter 合同前，不伪造迁移 PASS。

## 停用/回退原则

如果以后接入生产：先移除运行时对新 adapter 的写入授权，验证旧路径仍可用，再恢复旧插件；保留迁移前备份与迁移记录。没有创始人批准，任何步骤都不得碰原 profile。

## 事件响应

发现秘密泄露：停止扩散 → 不重复输出秘密 → 由有权限的人轮换/撤销 → 记录事件 ID/影响范围/恢复证据 → 独立复验。助手不会替用户读取密码管理器、登录或付款。
