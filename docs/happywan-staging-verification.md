# HappyWan staging 配置回绑与真实运行验证

日期：2026-12-30（Asia/Shanghai）  
环境：隔离 `staging`，不是 live profile，不是 production。  
结论：**两项受控真实调用通过；正式放行仍为 `false`。**

## 结论先说

这不是“从未配置”的模型。现场先用只读方式发现了旧桌面 DSH profile / 已安装插件中已有的 HappyWan 声明与模型相关设置，再把兼容凭据引用通过隔离 staging DSH 的安全存储重建为 `QWEN_HAPPYWAN_API_KEY`。没有导出、打印、复制进报告或改写旧 profile 中的秘密值。

自动恢复成功，因此本轮**不需要老板手工执行操作卡**：没有让老板编辑 YAML、运行命令、迁移 profile 或配置 MCP。`owner_manual_action_required=false`，`owner_action_card=null`。

## 状态判定

下列是 `integrations/happywan-staging/verification.json` 中记录的状态轨迹；后两项只覆盖本轮实际运行的窄范围：

| 状态 | 观察 | 范围 |
|---|---|---|
| `FOUND_IN_LEGACY_PROFILE` | 是 | 读旧桌面 profile 的声明与已安装插件；未导出秘密值 |
| `FOUND_IN_DSH_SETTINGS` | 是 | 发现旧 DSH 设置声明了 HappyWan、视频默认 480P 和 `QWEN_API_KEY`；不是新建模型 |
| `REBOUND_IN_STAGING` | 是 | 只把目标引用 `QWEN_HAPPYWAN_API_KEY` 安全回绑到隔离 staging DSH 安全存储；临时明文只在内存，往返匹配后丢弃 |
| `HEALTH_CHECK_PASSED` | 是 | DSH 插件工具登记可加载，凭据在 Settings 安全存储可写、可解析；未把密钥写入仓库 |
| `RUNTIME_TEST_PASSED` | 是，范围受限 | 真实文本→视频、真实图片→视频，均提供商 `succeeded` |
| `REAUTH_REQUIRED` | 否 | 自动恢复成功，未请求老板重新登录或重新授权 |
| `NOT_FOUND` | 否 | 旧配置存在；仅回绑前目标别名缺失，不等于模型/能力从未配置 |

## 模型声明与默认分辨率

- HappyWan 登记为独立 `video` 模型，`assigned_roles: []`；不是 `primary-planner`，也不是 `internal-test`。它没有 function calling / structured output，不能充当管家或规划器。
- **ArmyWan staging 默认**：480P、5 秒、16:9、显式传 `model: happywan`、`resolution: 480P`。已实际测试 480P、5 秒。
- 设置必须允许以后选择 720P / 1080P；配置声明三个档位，但本轮只验证 480P，没有真实跑 720P / 1080P、长片段或其他模式。
- 阿里云当前 HappyWan API 文档写的**提供商默认**是 1080P。这里不是说供应商默认已是 480P，而是 DSH staging 的配置和本次请求明确指定 480P。

## 本轮真实调用

共同边界：无客户数据、无真实商业素材、不公开、不外发、不发布到任何平台、不切换 live profile、不执行生产派单。输入为本次生成的内部无害抽象渐变图与受控提示词。

| 模式 | 模型 / 分辨率 / 时长 | 结果 | 输出哈希（SHA-256） |
|---|---|---|---|
| 文本生成视频 | `happywan` / 480P / 5 秒 | provider `succeeded`；H.264 yuv420p 854×480，24fps，AAC 48kHz stereo，MP4 容器 5.041667 秒 | `4603adf670def5363bfc1af29b504cbcd0dd66ba2f7257a87ac52deb5df68101` |
| 图片 + 文本生成视频 | `happywan` / 480P / 5 秒 | provider `succeeded`；同规格；首帧与输入抽象图高度相似（均值 PSNR 42.172 dB） | `d540f6af5b5bc4354f79df92256fc6d16769e0b1fb619cc638802385167ba6a6` |

- 配置来源：旧 profile 只读发现 + 隔离 staging DSH 设置/安全存储自动回绑。
- 账号引用：`dsh-credential-ref:QWEN_HAPPYWAN_API_KEY`；上游兼容引用 `QWEN_API_KEY`。**仅引用，不是账号身份、余额或计费证明**；没有采集或输出秘密值、账号 token、姓名、手机、邮箱或账单号。
- 区域：`cn-beijing`；实际走已安装 staging 插件的 DashScope 兼容端点。
- 提示词版本：`armywan-happywan-staging-20261230-v1`；提示词哈希、任务 ID、请求 ID、输入哈希、输出路径/大小、ffprobe 技术参数均在脱敏证据中。
- 本地独立校验：两文件均已按哈希核对，`ffmpeg -f null -xerror` 全部帧解码通过；未发现黑段；音轨存在。
- 费用：两次请求均**没有返回可确认的实际扣费金额**，所以 `cost.amount=null`，`billing_status=NOT_CONFIRMED`。不能写成 0 元、免费或精确金额；潜在计费按官方“输出秒数 × 输出分辨率”口径提示，真实账单需账号侧确认。

**官方资料与实测的差异风险**：截至本轮，官方 HappyWan API 文档要求使用 workspace 专属 `maas.aliyuncs.com` 域名，并称 `dashscope.aliyuncs.com` 不支持 HappyWan；但已安装 staging 插件的 legacy DashScope 主机在两次真实调用中都返回了 `happywan` 的成功任务且输出可解码。这个结果证明“本机 staging 窄路径当下能跑”，不能推断长期兼容、生产合规或所有区域都一样。正式接入前须复核官方推荐域名与插件升级路径。

## 验收控制与边界

- `tools/happywan-staging.mjs`：只操作 ignored `var/happywan-staging/` 的隔离 DSH runtime；发现阶段只读旧 profile；在 staging 安全存储中设置目标引用；不打印秘密值；数据仅进入 ignored `evidence/happywan-staging-20261230/`。
- `tools/happywan-evidence.mjs`：从被忽略的原始运行证据重建脱敏的 `integrations/happywan-staging/verification.json`，重新计算视频和输入哈希、独立解码，并把声明边界写入证据。不访问网络、不读凭据。
- `control-plane.mjs`：校验两份成功模式、480P/5 秒、只独立视频角色、无发行/外发/客户数据、费用不编造、安全存储不泄露等；不满足就阻断并报具体缺口。`model-registry.yaml` 已从“未配置”更新为“staging 窄路径已实测、未放行”。
- 17 项 stage-control 测试通过，全仓 **41/41** 测试通过；root verify **8/8 PASS**。最终控制面仍为 `ready=false`；生产派单、迁移、外发、付费、live profile 切换全仍 `false`。

## 仍缺什么

1. 真实文本规划模型与内部测试模型的配置、账号和真实工具循环；HappyWan 不能兼任。
2. 720P/1080P、更长时长、编辑/续写等未验证；实际账单/配额/正式账单主体未确认。
3. 已审核且生效的知识源、六平台 staging 验证/真实账号授权、桌面宿主与恢复端到端证据、创始人最终签署。
4. workspace 专属域名的官方兼容性差异未消除；不得把本次 staging 成功当作 production 放行。

只有未来出现缺失的真实授权/登录/业务事实/高影响批准时，才应由 DSH 生成“老板只需执行”的操作卡；本轮不存在该待办。
