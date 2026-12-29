# 贡献流程

1. 在独立分支改小范围；禁止直接推 `main`。
2. 规则变化必须改 YAML 源并运行 `npm run generate`；不要手改锁文件/Schema。
3. 每个 bug 修先加一个会失败的负向测试，再修到通过。
4. PR 必填：风险、影响范围、验证命令、回滚、是否有账务/对外行为。
5. CI 至少跑 `npm run verify`。合并前必须有独立评审；高风险动作由 founder 在原生 GitHub 保护/审批授权下确认。
6. 不提交 `backups/`、`evidence/`、`node_modules/`、`.env`、私钥、会话 DB、真实客户数据。大二进制只提交清单/哈希，正文在批准存储。

本地提交签名身份应为占位机构身份（仓库配置 `ArmyWan Builder <builder@armywan.invalid>`），不要把个人机器用户名/邮箱写入提交。
