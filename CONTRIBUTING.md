# 贡献流程

感谢你帮助验证 ArmyWan OS 的治理、安全与可复现证据。请记住：**本仓是专有软件的公开审计快照，不是开放生产服务。** 提交贡献不代表你获准操作任何 ArmyWan/DSH profile、云账号、客户数据或第三方平台。

## 开发与验证

1. 从最新 `main` 建独立分支或 fork，以小范围变更提交 PR；不要把本地实验、真实业务数据或账户凭据带入公开仓库。
2. 环境要求 Node.js >= 24.5.0；仓库已忽略 `node_modules/`、`var/`、`backups/`、`evidence/` 与交付归档。
3. 本地至少运行：

   ```powershell
   npm ci
   npm test
   npm run verify
   node tools/check-final-requirements.mjs
   ```

   当前基线为 50/50 测试、`verify` 8/8 PASS；最终检查器应报告 `configuration_valid=true`、`ready=false`、`verdict=BLOCKED_NO_GO`。不要把退出 0 或 BLOCKED 解释成生产放行；`npm run verify` 必须所有硬门通过才退出 0。
4. 规则、审批矩阵或生成式文档变化时，修改对应 YAML/生成源并运行 `npm run generate`，确认 `git diff` 只包含预期的锁/登记簿/Schema 变化；不要手改锁文件。
5. 修 bug 先加一个能重现问题的负向测试；不要删除或弱化现有 fail-closed 断言来换绿色。
6. PR 描述请写清：变更目的/影响范围、风险、实际执行的验证命令与结果、回滚方式、是否涉及账号、费用、外部发布、数据迁移或生产环境。没有执行过的验证写“未执行”，不要推测 PASS。
7. 所有第三方代码、图像、字体、模型输出与素材都需要明确许可、来源和人工审核；未经确认的健康、睡眠、疗效、业务或品牌表述只能标记为假设。

## GitHub 合并门

- 禁止直接向 `main` 强推或删除；变更通过 PR 进入。
- `.github/workflows/verify.yml` 在 `windows-latest` 上以只读默认令牌运行测试、最终要求检查器、`npm run verify`、演练并上传脱敏证据；`verify` 是必需状态检查。
- `.github/CODEOWNERS` 指定 [`@romawxj`](https://github.com/romawxj) 为维护者。当前是单一维护者审计仓，**不宣称已完成独立双人评审**；需要额外人工评审或创始人签署的高风险动作仍保持阻断，直到真实人员与原生授权到位。
- 仓库默认 Actions 权限为只读，允许的 Actions 限于 GitHub 官方维护的动作；任何提升权限、增加秘密/eval、改变受保护分支或启用外部写操作都需要单独审查和真实授权。

## 禁止提交与数据处理

- 禁止提交 API key、OAuth token、密码、cookie、私钥、`.env`、原始 DSH profile、会话/浏览器数据库、客户个人资料、真实商业合同或未公开经营活动材料。
- 不提交 `backups/`、`evidence/`、`node_modules/`、`var/` 或大二进制；需要复核的证据应以脱敏清单、哈希、最小复现和明确授权保存。
- 不要把个人机器路径、内部用户名、账号密钥或非公开 URL 写进代码、测试、日志、截图和 commit message。
- 禁止用占位/模拟模型结果冒充真实 provider 推理，禁止把 mock、pre-release 或一次孤立测试写成生产验收。所有输出需保留来源、版本、时间与限制。

## 安全与行为

- 安全漏洞不要以公开 issue/PR 提交，按 [SECURITY.md](SECURITY.md) 私下报告。
- 尊重第三方平台条款、robots、速率限制与审核；不编写绕过验证码、风控或权限的代码。
- 提交即表示你声明对贡献有合法权利并同意按仓库 [LICENSE](LICENSE) 的专有条款处理；公开可见不构成开源授权。

提交建议使用机构占位身份或 GitHub noreply 地址，避免公开个人邮箱。提交签名/receipt 应保持可校验且一次性，不复用本地秘密。
