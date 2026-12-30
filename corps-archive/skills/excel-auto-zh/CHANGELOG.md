# CHANGELOG — wj-excel-auto-zh

## 1.3.3（2026-10-12）

新增「独占内容」：内置 3 套真实业务模板 + 一键生成脚本，把付费版与同源免费版的能力差距做实。

### 新增

- `templates/销售月报.spec.json`：销售顾问带看量 / 成交台数 / 成交额 / 毛利率 / 转化率，含合计与平均行。
- `templates/库存车龄分析.spec.json`：在库天数、资金占用费、滞销预警、建议调价公式。
- `templates/成本利润核算.spec.json`：收车价 → 整备 → 过户 → 总成本 → 毛利 → 毛利率全链路公式。
- `scripts/make_samples.py`（72 行）：一条命令把 3 套模板渲染成可直接打开的 xlsx 成品。
- 展示层同步更新为「5 个脚本 + 3 套业务模板」，tags 增加库存车龄分析、成本利润核算、报表模板。

## 1.3.2（2026-10-12）

将图标更换为「表格 + 闪电」专用图标，摆脱与同源免费技能雷同的 Excel 绿 X。

## 1.3.1（2026-10-12）

差异化定位：与同源免费技能 `@user_7871dce1/excel-auto-zh`（12.3 万下载、纯提示词）重名竞争，重做展示层，把"内置可运行脚本"顶到最前面。

### 变更

- 展示名：`Excel / WPS 表格自动化工具` → `Excel/WPS 表格自动化（4 个脚本开箱即用）`。
- summary 重写：开篇即点明「自带 4 个可直接运行的 Python 脚本（不是只给思路）」，并补充财务、考勤、销售等中文场景关键词。
- description / description_zh / description_en 重写：明确列出 `create_report` / `merge_sheets` / `parse_xlsm` / `xlsx_style` 四个脚本。
- tags 扩充长尾词：财务报表生成、考勤汇总、销售月报、xlsm解析、多表合并。
- 正文新增「为什么选这个版本」脚本对照表（脚本名 / 行数 / 用途）。

## 1.3.0（2026-10-12）

接入支付宝 AI 按量付费（Pay Skill）。

### 新增

- 新增 `scripts/excel-auto-zh-paid.mjs`：probe / pay / complete 三阶段付费流程，走支付宝 402 协议。
- SKILL.md 新增「计费与支付」章节；frontmatter 增加 `permissions: [network, env]`、`allowed-tools` 与 `metadata.pricing`。
- 定价 ¥0.50 / 次，收款经计费端点 `/api/a2m/invoke`。

## 1.2.0（2026-09-08）

针对市场审核"应用名称与申请主体无明确归属，暂不支持通过认证"的归属类驳回。

### 归属修复

- 应用更名：`excel-auto-zh` → `wj-excel-auto-zh`，展示名 →「WJ 的 Excel / WPS 表格自动化工具」，符合"个人主体：昵称/姓名 + 功能标识"的命名规则。
- frontmatter 新增 `author: WJ` 与 `publisher` 署名，description 中英文均注明"由开发者 WJ 出品维护"。
- SKILL.md 正文增加开发者署名与责任声明；MARKETPLACE.md 新增「申请主体归属说明」（名称归属 + 主体关联关系），可直接复制到上架表单备注栏。
- 归属标识一致性：应用名称 = frontmatter author = 技能包目录名 = 技术标识名（`wj-excel-auto-zh`），审核可交叉核验。

## 1.1.0（2026-09-07）

针对市场审核"沙箱评测表现未达标"反馈的针对性修复与增强。

### 修复

- **frontmatter 校验失败**：`description` 原使用 YAML 折叠语法 `>`，本地校验器会将其识别为含尖括号的非法值；改为单行规范字符串，并补充 `agent_created: true`。
- **merge_sheets.py**：汇总页 SUMIF 跨表引用 `合并数据!$A:$A` 未加单引号，违反本技能 formatting-standards 中"跨表引用表名一律加单引号"的规范；已修复为 `'合并数据'!$A:$A`。
- **create_report.py demo**：提成公式硬编码 `D{r}` 列号，改为由 key→列字母映射生成；参数表图例改为合并单元格，避免撑宽 A 列。
- **xlsx_style.auto_width**：改为只从表头行开始测宽并跳过合并单元格锚点，标题/图例长文本不再把首列撑到宽度上限。
- **create_report.py from-json**：无数据行时不再生成引用空区域的汇总公式；行数据支持数组形式（与既有注释语义对齐）。

### 增强

- 依赖缺失降级：create_report.py / merge_sheets.py 在缺 openpyxl 时输出中文安装提示并退出（exit 2），不再抛裸堆栈；parse_xlsm.py 保持零依赖。
- 新增 `xlsx_style.band_rows()`：数据区隔行浅色，create_report / merge_sheets 全部接入（此前文档承诺但无实现）。
- parse_xlsm.py：`--head` 可单独使用（预览全部工作表），不再被静默忽略。
- SKILL.md：新增"常见报错速查"表（缺依赖 / 文件被占用 / Windows 无 python3 / 加密文件 / 编码），明确 Windows 下用 `python` 替代 `python3`。
- 全链路实测：demo、from-json（含 SKILL.md 示例 spec）、from-csv（UTF-8 与 GBK）、verify、merge（xlsx/csv）、parse_xlsm（--list / --head / --json --formulas / --all / --vba / 加密文件提示）在 Windows + Python 3.13 + openpyxl 3.1.5 下全部通过。

## 1.0.0（2026-09-06）

- 首版：三色规则报表生成（demo / from-json / from-csv / verify）、零依赖 xlsm/xlsx 解析（含 VBA 模块清单、大文件流式）、多工作簿/工作表批量合并。
