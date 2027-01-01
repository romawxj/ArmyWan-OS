---
name: ArmyWan-OS Design System
description: ArmyWan-OS v3 的纸面墨绿设计系统。用于创始人本地控制台（portal）、封面与字幕样式；一份 DESIGN.md 同时是设计规范、token 来源与官方 lint 的输入。
colors:
  # ── 纸面与层次 · 亮色 ─────────────────────────────────────────────
  paper: "#f3eee2" # 页面底色 · 暖纸；控制台 body 背景
  paper-deep: "#e9e1d0" # 页脚 / 页眉带状凹陷区
  surface: "#fcf9f1" # 卡片 / 面板表面
  surface-2: "#f6f0e3" # 次级卡片、输入框底色
  surface-3: "#eee6d5" # hover、已选 chip、轻微抬起的块
  ink: "#15251e" # 主文字
  ink-soft: "#3e5249" # 次级正文
  muted: "#58655e" # 辅助说明、脚注、标签
  line: "#d9cfbb" # 常规分隔线 / 边框
  line-strong: "#beb19a" # 强调边框、下划线
  primary: "#0b6048" # 主色 · 深墨绿；主按钮、链接
  primary-strong: "#084635" # 主色 hover / 按下
  primary-soft: "#dcecdf" # 主色浅底；次级按钮、提示条
  primary-ink: "#0b4b38" # 浅底上的主色文字
  brass: "#8a5a1c" # 点缀 · 黄铜；编号、仪式感标签
  brass-soft: "#f1e3c9" # 黄铜浅底
  danger: "#9d4033" # 阻断 / 风险 / 跌（涨红跌绿中的“跌色”）
  danger-soft: "#f2dfd7" # 风险浅底
  danger-line: "#dcb8ab" # 风险描边与图表跌柱
  good: "#2f6a4f" # 通过 / 正常 / 涨（涨红跌绿中的“涨色”）
  good-soft: "#dcece1" # 通过浅底
  warn: "#7d5619" # 待确认 / 注意
  warn-soft: "#f3e7cd" # 待确认浅底
  deep-panel: "#0b4535" # 深墨绿面板（封面 / hero 图）
  deep-panel-ink: "#f6f0e1" # 深色面板上的主文字
  deep-panel-muted: "#c1d6ca" # 深色面板上的次级文字
  glow-a: "rgba(11, 96, 72, 0.18)" # hero 光晕 A（径向渐变起点）
  glow-b: "rgba(170, 116, 44, 0.05)" # hero 光晕 B
  focus: "#b0782c" # 键盘焦点环
  selection: "rgba(170, 116, 44, 0.24)" # 文本选区底色
  shadow-color: "rgba(55, 42, 19, 0.08)" # 大阴影色（--shadow 引用）
  shadow-soft-color: "rgba(55, 42, 19, 0.045)" # 轻阴影色（--shadow-soft 引用）
  on-accent: "#f9f5e9" # 主按钮 / 主色块上的文字
  on-danger: "#fff8ed" # 风险按钮上的文字
  overlay: "rgba(7, 21, 18, 0.64)" # 预览遮罩
  deep-veil: "rgba(255, 255, 255, 0.09)" # 深色面板内的分隔 / 胶囊底
  deep-rule: "rgba(255, 255, 255, 0.14)" # 深色面板内的细线
  # ── 纸面与层次 · 暗色（CSS 中变量名去掉 dark- 前缀，覆盖同名变量） ──
  dark-paper: "#0c1612" # 暗色页面底色
  dark-paper-deep: "#09120e" # 暗色带状区
  dark-surface: "#13211b" # 暗色卡片
  dark-surface-2: "#182a22" # 暗色输入框 / 次级卡片
  dark-surface-3: "#1e342a" # 暗色 hover / chip
  dark-ink: "#eff3e9" # 暗色主文字
  dark-ink-soft: "#c3d1c9" # 暗色次级正文
  dark-muted: "#93a59b" # 暗色辅助说明
  dark-line: "#2b4136" # 暗色分隔线
  dark-line-strong: "#496153" # 暗色强调边框
  dark-primary: "#82d8b2" # 暗色主色 · 薄荷绿
  dark-primary-strong: "#a5e9ce" # 暗色主色 hover
  dark-primary-soft: "#173b2e" # 暗色主色浅底
  dark-primary-ink: "#b9eed8" # 暗色浅底上的主色文字
  dark-brass: "#e0b372" # 暗色黄铜
  dark-brass-soft: "#352a17" # 暗色黄铜浅底
  dark-danger: "#f0a394" # 暗色风险 / 跌
  dark-danger-soft: "#3a201c" # 暗色风险浅底
  dark-danger-line: "#633c33" # 暗色风险描边
  dark-good: "#8edbb3" # 暗色通过 / 涨
  dark-good-soft: "#173b2c" # 暗色通过浅底
  dark-warn: "#e9c281" # 暗色待确认
  dark-warn-soft: "#342815" # 暗色待确认浅底
  dark-deep-panel: "#132e25" # 暗色深面板
  dark-deep-panel-ink: "#eef4e9" # 暗色深面板主文字
  dark-deep-panel-muted: "#abc5b7" # 暗色深面板次级文字
  dark-glow-a: "rgba(130, 216, 178, 0.13)" # 暗色 hero 光晕 A
  dark-glow-b: "rgba(224, 179, 114, 0.06)" # 暗色 hero 光晕 B
  dark-focus: "#e7bc7d" # 暗色键盘焦点环
  dark-selection: "rgba(224, 179, 114, 0.28)" # 暗色文本选区
  dark-shadow-color: "rgba(0, 0, 0, 0.29)" # 暗色大阴影色
  dark-shadow-soft-color: "rgba(0, 0, 0, 0.2)" # 暗色轻阴影色
  dark-on-accent: "#082018" # 暗色主色块上的文字
  dark-on-danger: "#2b100c" # 暗色风险按钮上的文字
  dark-overlay: "rgba(0, 0, 0, 0.72)" # 暗色预览遮罩
  dark-deep-veil: "rgba(255, 255, 255, 0.09)" # 暗色深面板胶囊底
  dark-deep-rule: "rgba(255, 255, 255, 0.14)" # 暗色深面板细线
typography:
  sans:
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "0em"
  display:
    fontFamily: '"Palatino Linotype", "Book Antiqua", "Songti SC", "Noto Serif SC", Georgia, serif'
    fontSize: "2.35rem"
    fontWeight: 600
    lineHeight: 1.16
    letterSpacing: "-0.02em"
  mono:
    fontFamily: '"Cascadia Code", "SFMono-Regular", Consolas, "Liberation Mono", monospace'
    fontSize: "0.86rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  title:
    fontFamily: '"Palatino Linotype", "Book Antiqua", "Songti SC", "Noto Serif SC", Georgia, serif'
    fontSize: "2.35rem"
    fontWeight: 600
    lineHeight: 1.16
    letterSpacing: "-0.02em"
  heading:
    fontFamily: '"Palatino Linotype", "Book Antiqua", "Songti SC", "Noto Serif SC", Georgia, serif'
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.28
    letterSpacing: "-0.01em"
  subheading:
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif'
    fontSize: "1.05rem"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "0em"
  body:
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "0em"
  small:
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif'
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  caption:
    fontFamily: '"Cascadia Code", "SFMono-Regular", Consolas, "Liberation Mono", monospace'
    fontSize: "0.73rem"
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: "0.08em"
spacing:
  1: "4px" # 微调、图标与文字间隙
  2: "8px" # 紧凑控件内边距
  3: "12px" # 标签、行内间距
  4: "16px" # 卡片内边距下限
  5: "20px" # 常规控件组间距
  6: "24px" # 卡片标准内边距
  7: "32px" # 章节内块间距
  8: "40px" # 章节间距
  9: "48px" # 大区块间距
  10: "64px" # hero 上下留白
  11: "80px" # 页面级留白
  12: "96px" # 最大留白（宽屏 hero）
rounded:
  none: "0px" # 贴边区块、表格、分隔线
  xs: "4px" # 小标签、代码行
  sm: "8px" # 输入框、内嵌 chip
  md: "12px" # 次级卡片、提示条
  lg: "14px" # 旧 --radius-small 的等价物
  xl: "22px" # 卡片、面板（旧 --radius 的等价物）
  2xl: "28px" # 大面板、弹层
  pill: "999px" # 按钮、胶囊、进度条
components:
  # 表面与文字
  canvas-light:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
  canvas-dark:
    backgroundColor: "{colors.dark-paper}"
    textColor: "{colors.dark-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
  page-band-light:
    backgroundColor: "{colors.paper-deep}"
    textColor: "{colors.ink-soft}"
    typography: "{typography.small}"
    rounded: "{rounded.none}"
  page-band-dark:
    backgroundColor: "{colors.dark-paper-deep}"
    textColor: "{colors.dark-ink-soft}"
    typography: "{typography.small}"
    rounded: "{rounded.none}"
  sheet-light:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
  sheet-dark:
    backgroundColor: "{colors.dark-surface}"
    textColor: "{colors.dark-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
  inset-light:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-soft}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
  inset-dark:
    backgroundColor: "{colors.dark-surface-2}"
    textColor: "{colors.dark-ink-soft}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
  raised-light:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.ink}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  raised-dark:
    backgroundColor: "{colors.dark-surface-3}"
    textColor: "{colors.dark-ink}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  caption-light:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.none}"
  caption-dark:
    backgroundColor: "{colors.dark-paper}"
    textColor: "{colors.dark-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.none}"
  divider-light:
    backgroundColor: "{colors.line}"
    rounded: "{rounded.none}"
  divider-dark:
    backgroundColor: "{colors.dark-line}"
    rounded: "{rounded.none}"
  divider-strong-light:
    backgroundColor: "{colors.line-strong}"
    rounded: "{rounded.none}"
  divider-strong-dark:
    backgroundColor: "{colors.dark-line-strong}"
    rounded: "{rounded.none}"
  # 按钮
  button-primary-light:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-accent}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-primary-dark:
    backgroundColor: "{colors.dark-primary}"
    textColor: "{colors.dark-on-accent}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-primary-hover-light:
    backgroundColor: "{colors.primary-strong}"
    textColor: "{colors.on-accent}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-primary-hover-dark:
    backgroundColor: "{colors.dark-primary-strong}"
    textColor: "{colors.dark-on-accent}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-secondary-light:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary-ink}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-secondary-dark:
    backgroundColor: "{colors.dark-primary-soft}"
    textColor: "{colors.dark-primary-ink}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-danger-light:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-danger}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  button-danger-dark:
    backgroundColor: "{colors.dark-danger}"
    textColor: "{colors.dark-on-danger}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
  # 状态徽章
  badge-good-light:
    backgroundColor: "{colors.good-soft}"
    textColor: "{colors.good}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
  badge-good-dark:
    backgroundColor: "{colors.dark-good-soft}"
    textColor: "{colors.dark-good}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
  badge-warn-light:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
  badge-warn-dark:
    backgroundColor: "{colors.dark-warn-soft}"
    textColor: "{colors.dark-warn}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
  badge-danger-light:
    backgroundColor: "{colors.danger-soft}"
    textColor: "{colors.danger}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
  badge-danger-dark:
    backgroundColor: "{colors.dark-danger-soft}"
    textColor: "{colors.dark-danger}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
  brass-tag-light:
    backgroundColor: "{colors.brass-soft}"
    textColor: "{colors.brass}"
    typography: "{typography.caption}"
    rounded: "{rounded.xs}"
  brass-tag-dark:
    backgroundColor: "{colors.dark-brass-soft}"
    textColor: "{colors.dark-brass}"
    typography: "{typography.caption}"
    rounded: "{rounded.xs}"
  swatch-danger-line-light:
    backgroundColor: "{colors.danger-line}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
  swatch-danger-line-dark:
    backgroundColor: "{colors.dark-danger-line}"
    textColor: "{colors.dark-ink}"
    rounded: "{rounded.sm}"
  # 深色面板（hero / 封面 / 深色提示）
  deep-panel-light:
    backgroundColor: "{colors.deep-panel}"
    textColor: "{colors.deep-panel-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
  deep-panel-dark:
    backgroundColor: "{colors.dark-deep-panel}"
    textColor: "{colors.dark-deep-panel-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
  deep-panel-note-light:
    backgroundColor: "{colors.deep-panel}"
    textColor: "{colors.deep-panel-muted}"
    typography: "{typography.small}"
    rounded: "{rounded.xl}"
  deep-panel-note-dark:
    backgroundColor: "{colors.dark-deep-panel}"
    textColor: "{colors.dark-deep-panel-muted}"
    typography: "{typography.small}"
    rounded: "{rounded.xl}"
  deep-veil-chip-light:
    backgroundColor: "{colors.deep-veil}"
    rounded: "{rounded.sm}"
  deep-veil-chip-dark:
    backgroundColor: "{colors.dark-deep-veil}"
    rounded: "{rounded.sm}"
  deep-rule-light:
    backgroundColor: "{colors.deep-rule}"
    rounded: "{rounded.none}"
  deep-rule-dark:
    backgroundColor: "{colors.dark-deep-rule}"
    rounded: "{rounded.none}"
  # 光晕、遮罩、焦点、选区、阴影
  hero-halo-light:
    backgroundColor: "{colors.glow-a}"
    rounded: "{rounded.pill}"
  hero-halo-dark:
    backgroundColor: "{colors.dark-glow-a}"
    rounded: "{rounded.pill}"
  hero-halo-b-light:
    backgroundColor: "{colors.glow-b}"
    rounded: "{rounded.pill}"
  hero-halo-b-dark:
    backgroundColor: "{colors.dark-glow-b}"
    rounded: "{rounded.pill}"
  overlay-light:
    backgroundColor: "{colors.overlay}"
    rounded: "{rounded.xl}"
  overlay-dark:
    backgroundColor: "{colors.dark-overlay}"
    rounded: "{rounded.xl}"
  focus-ring-light:
    backgroundColor: "{colors.focus}"
    rounded: "{rounded.pill}"
  focus-ring-dark:
    backgroundColor: "{colors.dark-focus}"
    rounded: "{rounded.pill}"
  selection-light:
    backgroundColor: "{colors.selection}"
    rounded: "{rounded.xs}"
  selection-dark:
    backgroundColor: "{colors.dark-selection}"
    rounded: "{rounded.xs}"
  shadow-elevated-light:
    backgroundColor: "{colors.shadow-color}"
    rounded: "{rounded.xl}"
  shadow-elevated-dark:
    backgroundColor: "{colors.dark-shadow-color}"
    rounded: "{rounded.xl}"
  shadow-soft-light:
    backgroundColor: "{colors.shadow-soft-color}"
    rounded: "{rounded.xl}"
  shadow-soft-dark:
    backgroundColor: "{colors.dark-shadow-soft-color}"
    rounded: "{rounded.xl}"
---

# ArmyWan-OS Design System

> 版本 v3 · 来源：`DESIGN.md`（本文件） · 生成物：`portal/tokens.css` · 校验：`tools/design-lint.mjs`、`tools/design-audit.mjs`
>
> 本文件采用 [google-labs-code/design.md](https://github.com/google-labs-code/design.md) 的官方结构（提交 `326ec860e51fce0241ce4d750df0fe880a374759`）：YAML front matter 声明 token，正文为设计规范。`tools/design-tokens.mjs --write` 从 front matter 生成 `portal/tokens.css`，本文件是**唯一来源**；不要手改生成物。

## Overview

ArmyWan-OS 是创始人一个人的内容作战系统。创始人只与本地控制台（`http://127.0.0.1:4318`）打交道：写一句想法、批准草稿、看阻断状态、复制给下游同事的成片包。控制台的美学因此不是「后台管理」，而是**一张摊在书桌上的信笺**：暖纸底、墨绿主色、黄铜点缀，克制、安静、可读。

三个原则：

1. **纸面优先。** 页面以暖纸色（`paper`）为底，信息写在略亮的纸片（`surface`）上；阴影极轻，靠**边框与留白**分层，而不是靠重投影或玻璃拟态。任何装饰都不能抢夺正文的对比度。
2. **墨绿是动作，黄铜是仪式。** `primary` 只用于可点击、可推进的动作（创建、提交、继续）；`brass` 只用于编号、时间戳、章节标记这些「仪式性」的小字。风险用 `danger`（也是涨跌语义里的「跌色」），通过用 `good`（「涨色」）。语义色不拿来做大面积装饰。
3. **一条流水线。** 本文件的 front matter 是 token 的唯一来源 → `portal/tokens.css` → `portal.css` / `dsh.css` / `deliverables.css` 与封面、字幕样式全部使用 `var(--…)`。全站不允许出现字面色值（`#hex`、`rgb()`、`hsl()`、命名色）；`tools/design-audit.mjs` 硬性检查。不允许外部字体、CDN、图片或脚本——所有资源由本地 `tools/portal.mjs` 提供。
4. **规范与实现同版本。** 修改颜色、字号、间距、圆角时：先改本文件 → 运行 `node tools/design-tokens.mjs --write` 重新生成 → 再改样式与组件；`tools/design-tokens.mjs --check` 与 `tests/design-tokens.test.mjs` 会在 CI/verify 中阻止漂移。

本规范的章节按官方 linter 的规范顺序排列（官方 10 节中的 8 节；`Shapes` 并入「Elevation & Depth」，`Do's and Don'ts` 并入「Voice & Content Strategy」）。`tools/design-lint.mjs` 忠实移植官方的 11 条规则（`broken-ref`、`contrast-ratio`、`missing-primary`、`missing-sections`、`missing-typography`、`omitted-rules`、`orphaned-tokens`、`section-order`、`token-like-ignored`、`token-summary`、`unknown-key`），严重级别与官方一致；当前设计稿为 **0 error / 0 warning**（仅 info 级 token 摘要）。

## Colors

所有颜色成对出现：亮色 token 使用裸名，暗色 token 在 YAML 中以 `dark-` 为前缀，生成到 CSS 时**去掉前缀覆盖同名变量**。页面在 `@media (prefers-color-scheme: dark)` 下自动切换，也可由 `:root[data-theme="dark"]` / `:root[data-theme="light"]` 手动覆盖。主题切换只改变变量值，不改变组件语义。

### 语义角色

| 角色 | 亮色 token（值） | 暗色 token（值） | 用途 |
| --- | --- | --- | --- |
| 页底 | `paper` `#f3eee2` | `dark-paper` `#0c1612` | `body` 背景；页面最底层 |
| 卡片 | `surface` `#fcf9f1` | `dark-surface` `#13211b` | `.panel`、`.card`、`.sheet` 的表面 |
| 输入/嵌块 | `surface-2` `#f6f0e3` | `dark-surface-2` `#182a22` | 输入框、代码块、次级条带 |
| 轻抬块 | `surface-3` `#eee6d5` | `dark-surface-3` `#1e342a` | hover、选中 chip、无边框小块 |
| 主文字 | `ink` `#15251e` | `dark-ink` `#eff3e9` | 标题、正文、主要数字 |
| 次文字 | `ink-soft` `#3e5249` | `dark-ink-soft` `#c3d1c9` | 说明、摘要、列表正文 |
| 辅助文字 | `muted` `#58655e` | `dark-muted` `#93a59b` | 脚注、计数、meta、caption |
| 分隔线 | `line` `#d9cfbb` | `dark-line` `#2b4136` | 卡片描边、表格线、hr |
| 强分隔 | `line-strong` `#beb19a` | `dark-line-strong` `#496153` | 被选中轮廓、下划线、输入框 focus 前态 |
| 主动作 | `primary` `#0b6048` | `dark-primary` `#82d8b2` | 主按钮底、链接、进度条、tab 选中 |
| 主动作 hover | `primary-strong` `#084635` | `dark-primary-strong` `#a5e9ce` | 主按钮 hover / active |
| 主色浅底 | `primary-soft` `#dcecdf` | `dark-primary-soft` `#173b2e` | 次级按钮、选中行、提示条 |
| 浅底上的主色字 | `primary-ink` `#0b4b38` | `dark-primary-ink` `#b9eed8` | 在 `primary-soft` 上的文字与图标 |
| 黄铜点缀 | `brass` `#8a5a1c` | `dark-brass` `#e0b372` | 编号、kicker、时间戳、强调标签字 |
| 黄铜浅底 | `brass-soft` `#f1e3c9` | `dark-brass-soft` `#352a17` | 黄铜标签底 |
| 风险/跌 | `danger` `#9d4033` | `dark-danger` `#f0a394` | 阻断、错误、破坏性按钮、跌柱 |
| 风险浅底 | `danger-soft` `#f2dfd7` | `dark-danger-soft` `#3a201c` | 错误条、风险徽章底 |
| 风险描边 | `danger-line` `#dcb8ab` | `dark-danger-line` `#633c33` | 错误卡片描边、跌柱、图表面积 |
| 通过/涨 | `good` `#2f6a4f` | `dark-good` `#8edbb3` | 通过、已注册、可继续、涨柱 |
| 通过浅底 | `good-soft` `#dcece1` | `dark-good-soft` `#173b2c` | 通过徽章底 |
| 待确认 | `warn` `#7d5619` | `dark-warn` `#e9c281` | 待确认、需注意、部分就绪 |
| 待确认浅底 | `warn-soft` `#f3e7cd` | `dark-warn-soft` `#342815` | 待确认徽章底 |
| 深色面板 | `deep-panel` `#0b4535` | `dark-deep-panel` `#132e25` | hero 插画底、封面主视觉、深色提示 |
| 深面板主字 | `deep-panel-ink` `#f6f0e1` | `dark-deep-panel-ink` `#eef4e9` | 深面板标题、封面主标题 |
| 深面板次字 | `deep-panel-muted` `#c1d6ca` | `dark-deep-panel-muted` `#abc5b7` | 深面板说明、来源行 |
| 光晕 A/B | `glow-a` / `glow-b` | `dark-glow-a` / `dark-glow-b` | hero 径向渐变的两个色标 |
| 焦点 / 选区 | `focus` / `selection` | `dark-focus` / `dark-selection` | `:focus-visible` 轮廓、`::selection` |
| 阴影 | `shadow-color` / `shadow-soft-color` | `dark-shadow-color` / `dark-shadow-soft-color` | 由 `--shadow` / `--shadow-soft` 间接引用 |
| 主色块上的字 | `on-accent` `#f9f5e9` | `dark-on-accent` `#082018` | 主按钮、主色徽章上的文字 |
| 风险按钮上的字 | `on-danger` `#fff8ed` | `dark-on-danger` `#2b100c` | 破坏性确认按钮文字 |
| 遮罩 | `overlay` | `dark-overlay` | 预览 / 弹层遮罩（仅背景，不承载文字） |
| 深面板胶囊/细线 | `deep-veil` / `deep-rule` | `dark-deep-veil` / `dark-deep-rule` | 深面板中的 chip 底、分隔线（仅背景） |

### 用法与对比度

- **对比度基线：** `components` 中每一对 `backgroundColor` + `textColor` 都按 WCAG 相对亮度公式实算，要求 ≥ **4.5:1**（正文 AA）。全量结果见 `evidence/v3/rq-309/contrast-report.json`：亮色最小配对为 `brass-tag-light`（黄铜字 / 黄铜浅底）与 `badge-warn-light`，暗色最小配对为 `badge-danger-dark`；两者均过线，完整 56 组组件在两种主题下的最差值为 4.65:1（亮）/ 6.42:1 级（暗）。
- **非文本色**（`focus` 焦点环、`selection` 选区、`shadow-*`、`glow-*`、`line`、`overlay`）不参与文本对比度配对，但仍受官方 lint 的孤儿 token 规则约束：每一个 token 必须被至少一个组件引用，否则 `orphaned-tokens` 发出 warning。
- **涨跌语义（A 股 / 内容数据口径）：** 中文语境「红涨绿跌」。不要把 `good`/`danger` 当作审美装饰：`danger` 用于负向变化、阻断、风险；`good` 用于正向变化、通过、已注册。图表、KPI delta、状态徽章必须同时有文字或符号标记，不能只依赖颜色（无障碍）。
- **颜色不许手写。** 三个 portal CSS 与 `packages/design/cover-subtitle.css` 中只允许 `var(--…)`；`tools/design-audit.mjs` 统计字面色值，当前必须为 **0**。确需拍照/内嵌图像时，在 `evidence/` 中输出，不放回源码。
- **alpha 色只做背景/装饰。** `glow-*`、`overlay`、`shadow-*`、`selection`、`deep-veil`、`deep-rule` 不能在其上直接放文字并声称对比度达标；需要文字时叠在不透明面板（`deep-panel`）上。

## Typography

全部字族为**本机已装字体**（Windows/macOS/常见 Linux 回退），不加载任何网络字体。`sans` 用于界面，`display`（衬线）用于标题、hero 与封面大标题，`mono` 用于数字、编号、命令、时间戳。

| token | 字族 | 字号 | 字重 | 行高 | 字距 | 用途 |
| --- | --- | --- | --- | --- | --- | --- |
| `title` | display | 2.35rem | 600 | 1.16 | -0.02em | 首页 H1、视图标题 |
| `heading` | display | 1.5rem | 600 | 1.28 | -0.01em | 区块 H2、卡片大标题、封面标题 |
| `subheading` | sans | 1.05rem | 700 | 1.4 | 0em | 卡片 H3、列表项粗体、表单分组 |
| `body` | sans | 1rem | 400 | 1.65 | 0em | 正文、说明段落、口播稿 |
| `small` | sans | 0.875rem | 400 | 1.55 | 0em | 徽章、按钮、表单项、次级说明 |
| `caption` | mono | 0.73rem | 500 | 1.45 | 0.08em | kicker、编号、时间戳、数据标签、字幕角标 |
| `sans` / `display` / `mono` | 基础字族 | — | — | — | — | 作为 `--font-sans` / `--font-display` / `--font-mono` 导出，供组件与旧 CSS 直接引用 |

用法：

- 每个视图只有**一个** `title`（视图 H1）；hero 之外的区块用 `heading`；同一张卡片内的标题层级不超过三级（`heading` → `subheading` → `body`）。
- `caption` 是等宽大写感的「仪表标记」，全大写拉丁字母 + 字距 0.08em；中文短标签用 `small`。数字（金额、计数、耗时）优先用 `caption` 或 `mono`，保持对齐。
- 口播稿、文案段落用 `body`，**不要**手动调 `font-size`；需要更紧凑的列表用 `small`。封面大标题与字幕的 token 映射见 [Components](#components) 与 `packages/design/cover-subtitle.css`。
- 生成器把每个 typography token 导出为 `--type-<name>-{family,size,weight,line-height,letter-spacing}`（`sans`/`display`/`mono` 另导出 `--font-<name>`）。旧 CSS 中的 `--font-sans` 等名字保持不变，迁移零成本。

## Layout

布局以 **4px 为原子**，间距 token `space-1`…`space-12` 映射到 4/8/12/16/20/24/32/40/48/64/80/96 px。卡片内部用 16–24px，区块之间用 32–48px，页面垂直留白用 64–96px。禁止在 CSS 里写 `margin: 13px` 这类不在刻度上的数字（用就近 token；真正的例外仅限 1px 描边与 `0`）。

| token | 值 | 典型用途 |
| --- | --- | --- |
| `--space-1` | 4px | 图标与文字、徽章内边距、微调 |
| `--space-2` | 8px | 紧凑控件内边距、chip 间距 |
| `--space-3` | 12px | 列表行内间距、标签组 |
| `--space-4` | 16px | 卡片最小内边距、表单行距 |
| `--space-5` | 20px | 常规按钮组、段落间距 |
| `--space-6` | 24px | 卡片标准内边距、面板内 padding |
| `--space-7` | 32px | 章节内块间距、hero 内边距 |
| `--space-8` | 40px | 章节间距 |
| `--space-9` | 48px | 大区块、页脚上下留白 |
| `--space-10` | 64px | hero 上下留白（桌面） |
| `--space-11` | 80px | 页面级留白（宽屏） |
| `--space-12` | 96px | 最大留白（宽屏 hero） |

- **容器：** 页面内容最大宽度 1180px，左右 gutter 在窄屏为 20px（`--space-5`）、宽屏 ≥ 1024px 为 32px（`--space-7`）。单栏阅读列（口播稿、说明）不超过 760px。
- **结构：** 首屏从上到下：hero（标题 + 一句想法输入 + 主按钮）→ 创作台草稿卡 → 一屏状态 → 最近工作单。任何状态下，idea 输入都在首屏可见（不需要先切视图、不依赖网络）。
- **栅格：** 状态卡用 `repeat(auto-fit, minmax(180px, 1fr))`；分镜/草稿卡可双列（`minmax(280px, 1fr)`）。窄于 720px 一律单列；按钮在窄屏可换行但不能溢出。
- **密度：** 一屏状态最多展示 5 个 flags + 4 个 blockers + QA/预算 2 行 + 最新交付 + 研究渠道；超出用「查看全部」链接跳转，不无限堆叠。触控目标 ≥ 36px 高；行高不小于 1.45，正文段落最大宽度 70ch。
- **断点：** 以内容为准的 3 档：`< 640px` 手机单列，`640–1023px` 平板，`≥ 1024px` 桌面双栏/多列；所有布局必须在 320px 宽度下不横向滚动。

## Elevation & Depth

深度是**编辑设计**式的：像一叠信笺，上层纸片略亮、带 1px 暖边，阴影只是给纸片一点厚度。禁止重投影、玻璃模糊、霓虹发光。

| 层级 | 组成 | 何时使用 |
| --- | --- | --- |
| L0 纸底 | `var(--paper)`，无边框 | `body`、页面背景 |
| L1 纸片 | `var(--surface)` + `1px solid var(--line)` + `var(--shadow-soft)` + `var(--radius-xl)` | 面板、工作单卡、状态卡 |
| L2 浮起 | `var(--surface-2)` 或 `var(--surface-3)` + `1px solid var(--line)` | 输入框、内嵌块、hover 的列表项 |
| L3 深面板 | `var(--deep-panel)` + `var(--deep-panel-ink)` + `var(--shadow)` | hero 插画、封面主视觉、需要强调的深色提示条 |
| 遮罩 | `var(--overlay)`（仅背景） | 预览弹层、模态背后 |
| 焦点 | `outline: 2px solid var(--focus); outline-offset: 2px` | 所有可交互元素的 `:focus-visible` |

- **阴影变量：** 生成器导出 `--shadow: 0 24px 65px var(--shadow-color)` 与 `--shadow-soft: 0 8px 28px var(--shadow-soft-color)`；暗色主题下 `--shadow-color` / `--shadow-soft-color` 被同名覆盖，阴影自动变深，无需单独写暗色规则。
- **边框优先：** 能用 `1px solid var(--line)` 表达的层级就不要加阴影；同一张卡片最多一种阴影。内嵌的块用 `var(--surface-2)`，不再套阴影。
- **不使用纯黑纯白：** 阴影是暖棕（亮色）或透明黑（暗色）；深面板不是 `#000`。

### Shapes

圆角是**纸片的柔和度**：小标签利落（`xs` 4px），卡片温润（`xl` 22px），按钮与胶囊全圆（`pill`）。同一张卡内不要混用超过两种圆角级别；`pill` 仅用于按钮、徽章、进度条等短元素，不用于大面板。

| token | 值 | 典型用途 |
| --- | --- | --- |
| `--radius-none` | 0px | 分隔线、表格、贴边区块 |
| `--radius-xs` | 4px | 黄铜标签、代码行、小色块 |
| `--radius-sm` | 8px | 输入框、内嵌 chip、小色块 |
| `--radius-md` | 12px | 次级卡片、提示条 |
| `--radius-lg` | 14px | 旧 `--radius-small` 的等价物 |
| `--radius-xl` | 22px | 卡片、面板（旧 `--radius` 的等价物） |
| `--radius-2xl` | 28px | 大面板、弹层 |
| `--radius-pill` | 999px | 按钮、胶囊、进度条 |

## Motion & Micro-interaction

动效只用来**解释状态变化**，不做开场动画、不做自动轮播、不制造等待。全部使用 `transform` / `opacity`；颜色与阴影过渡跟随主题。

| 场景 | 时长 | 缓动 | 说明 |
| --- | --- | --- | --- |
| hover / focus 颜色 | 120ms | `ease-out` | 按钮、链接、列表项的颜色微变 |
| 徽章、chip 出现 | 180ms | `ease-out` | 状态切换（`prefers-reduced-motion` 下 0ms） |
| 视图切换 / 折叠展开 | 220ms | `cubic-bezier(0.2, 0.7, 0.2, 1)` | hash 路由切换只需淡入，不滑动整页 |
| 骨架 / 加载脉冲 | 1.8s 循环 | `ease-in-out` | 仅首页 `boot` 与异步状态占位；不使用旋转菊花 |
| 草稿保存成功 | 240ms | `ease-out` | `#order-result` 的轻微上浮 + 成功徽章；不弹全屏 toast |

- **`prefers-reduced-motion: reduce`：** 所有 `animation` / `transition` 时长压到 0.01ms 或直接 `none`；状态变化仍必须通过文字与 `aria-live` 告知。
- **反馈必须文本化：** 提交后的按钮文案变成「已保存 v2」并写进版本链；不能只靠颜色或脉冲。错误条带 `role="alert"`，焦点保持在被操作控件附近。
- **加载不阻塞输入：** idea 输入框始终可编辑；提交中禁用发送按钮并显示「正在起草…」，失败后保留用户输入并可重试；页面内所有写操作都必须带 CSRF 头（由 `portal.js` 统一附加）。

## Voice & Content Strategy

**语气：** 对创始人说人话，像一位靠谱的编辑同事：直接、具体、克制。中文为主，技术名词保留英文原词（draft、v2、token、QA gate、blocker）。动词开头，少用「请」「您」，不用感叹号。

- **标题：** 用「做什么 + 结果」命名，例如「一屏状态」「创作台 · 一句想法变草稿」「最近工作单」；不用「欢迎使用」「管理中心」这类空洞标题。
- **按钮：** 动词 + 对象：`生成草稿`、`按批注改 v2`、`重试`、`复制成片包`。不要「提交」「确定」单独出现（除非是系统对话框）。
- **错误：** 说清发生了什么、数据是否还在、下一步做什么。例：「草稿版本冲突：版本 2 已存在。请刷新后重试，你刚才的批注尚未保存。」不要只给错误码；错误码放括号里供排查。
- **空状态：** 告诉用户下一步能做什么，而不是「暂无数据」。例：「还没有草稿。在上面写一句想法，按『生成草稿』，v1 会立刻出现在这里（口播稿、标题、封面、六分镜）。」
- **状态词：** `通过 / 待确认 / 阻断` 三种，绝不混用「完成」「成功」来表达「已注册但未验证」。QA gate 写「已注册（未运行）」而不是「QA 通过」。
- **数字与事实：** 草稿由**离线确定性模板**从一句想法生成，不联网、不调用模型、不编造数据。涉及事实、数字、来源时，草稿必须写 `【待核实】` 或把主张列入批注清单；封面与字幕不得出现未核实的具体数字或引语。
- **封面与字幕口吻：** 封面标题 ≤ 16 字、钩子式、不标题党；字幕短句，一条一个意思（≤ 38 字），与口播稿逐句对应。`guardComposition` 会检查它们的颜色/字体是否全部来自 token；不合规 → `CONDITIONAL_PASS`，并在草稿卡上列出条件，绝不静默通过。

### Do's and Don'ts

| Do | Don't |
| --- | --- |
| 用 `var(--…)` 引用颜色、字号、间距、圆角 | 在 CSS / 内联样式 / JS 里写 `#hex`、`rgb()`、命名色或魔法数字 |
| 一个视图一个 `title`，层级递减 | 为了「大气」把标题层级跳级、全页大字号 |
| 深色面板只有 `deep-panel` 一种，文字用 `deep-panel-ink/muted` | 在浅色卡片上叠深色文字凑对比度、用纯黑纯白 |
| 状态同时用文字 + 颜色（`good`/`warn`/`danger` + 徽章文案） | 只用红绿颜色区分涨跌、通过与否 |
| 错误说明「数据是否还在 + 下一步」 | 只给 `INTERNAL_ERROR` 或空的失败状态 |
| 先改 `DESIGN.md` 再生成 `tokens.css` | 手改 `portal/tokens.css`、或只改 CSS 不改规范 |
| 新组件先查 `components` 里是否已有可复用的语义组合 | 为单个页面发明一次性颜色或新 token 却不在本文件登记 |
| 动效 ≤ 240ms，并尊重 `prefers-reduced-motion` | 自动播放、长入场动画、加载中的无限旋转 |
| 草稿里的事实主张标 `【待核实】`、给出批注入口 | 让模板草稿编造具体数据、引语或来源 |

## Components

`components` 中定义了 56 个语义组件（28 组 × 亮/暗），全部用 `{colors.*}` / `{typography.*}` / `{rounded.*}` 引用，官方 lint 的 `orphaned-tokens` 规则会核对每个 token 都被引用。组件不是 CSS 类名清单，而是**在何种表面用哪种前景色、字体与圆角**的决策表；portal 的真实类名映射如下，样式全部使用对应变量。

### 表面与容器

| 组件 | 对应 portal 选择器 / 场景 | 关键变量 |
| --- | --- | --- |
| `canvas-*` | `body` | `--paper` / `--ink`、`--type-body-*` |
| `page-band-*` | 页眉页脚带、`.band` | `--paper-deep` / `--ink-soft` |
| `sheet-*` | `.panel`、`.card`、`.pane`、`.status-card` | `--surface`、`--ink`、`--radius-xl` |
| `inset-*` | `input`、`textarea`、`.field`、`.brief-box`、`code` 块 | `--surface-2`、`--ink-soft`、`--radius-md` |
| `raised-*` | hover 列表项、`.chip[aria-pressed=true]`、`.pill` | `--surface-3`、`--ink`、`--radius-pill` |
| `caption-*` | `.kicker`、`.meta`、`.caption`、`.muted` | `--muted`、`--type-caption-*` |
| `divider-*` / `divider-strong-*` | `hr`、`.divider`、卡片边框、被选中的下划线 | `--line` / `--line-strong`、`--radius-none` |

### 动作、状态与强调

| 组件 | 对应 portal 选择器 / 场景 | 关键变量 |
| --- | --- | --- |
| `button-primary-*` | `.btn.primary`、`#create-order-btn`、`#hero-start` 主 CTA | `--primary` → `--on-accent` |
| `button-primary-hover-*` | `.btn.primary:hover`、`:active` | `--primary-strong` → `--on-accent` |
| `button-secondary-*` | `.btn`（默认）、`.btn.ghost`、`.btn.quiet`、示例 chip | `--primary-soft` → `--primary-ink` |
| `button-danger-*` | 破坏性确认按钮（删除、停止） | `--danger` → `--on-danger` |
| `badge-good-*` | `.badge.good`、已通过 / 已注册状态 | `--good-soft` → `--good` |
| `badge-warn-*` | `.badge.warn`、待确认 / 未运行 | `--warn-soft` → `--warn` |
| `badge-danger-*` | `.badge.bad` / `.badge.danger`、阻断 / 风险 | `--danger-soft` → `--danger` |
| `brass-tag-*` | `.section-no`、`.kicker` 编号、版本号标签（`v2`） | `--brass-soft` → `--brass`、`--radius-xs` |
| `swatch-danger-line-*` | 图表跌柱、风险面积块、错误描边预览 | `--danger-line`、`--radius-sm` |
| `deep-panel-*` | `.hero-art`、封面卡、`.prompt` 深色条 | `--deep-panel` → `--deep-panel-ink`、`--radius-xl` |
| `deep-panel-note-*` | 深面板内的来源 / 说明行 | `--deep-panel-muted` |
| `deep-veil-chip-*` | 深面板上的半透明胶囊（`封面 · v1`） | `--deep-veil`、`--radius-sm` |
| `deep-rule-*` | 深面板内的分隔线 | `--deep-rule` |
| `hero-halo-*` / `hero-halo-b-*` | `.hero-halo` 径向渐变两端 | `--glow-a` / `--glow-b`、`--radius-pill` |
| `overlay-*` | `.preview-backdrop`、弹层遮罩（不承载文字） | `--overlay`、`--radius-xl` |
| `focus-ring-*` | `:focus-visible` 的 `outline` / `box-shadow` 扩散环 | `--focus`、`--radius-pill` |
| `selection-*` | `::selection` | `--selection`、`--radius-xs` |
| `shadow-elevated-*` / `shadow-soft-*` | `--shadow` / `--shadow-soft` 的色源 | `--shadow-color` / `--shadow-soft-color` |

### 封面与字幕 token 约定（style-guard）

`packages/design/cover-subtitle.css` 是封面（`.cover*`）与字幕（`.subtitle*`）的**唯一**样式来源；在 `portal.css` 之后加载，样式只引用 token 变量。

| 部位 | 允许的 token（provenance） |
| --- | --- |
| 封面底 `.cover` | `--deep-panel`（背景）、`--deep-panel-ink`（标题）、`--deep-panel-muted`（副题/来源）、`--radius-2xl`、`--shadow` |
| 封面 kicker `.cover-kicker` | `--brass`、`--brass-soft`、`--type-caption-*`、`--radius-xs` |
| 封面标题 `.cover-title` | `--deep-panel-ink`、`--type-heading-*`（family/size/weight/line-height/letter-spacing） |
| 封面副题 `.cover-sub` | `--deep-panel-muted`、`--type-small-*` |
| 封面眉线 `.cover-rule` | `--deep-rule` 或 `--brass` |
| 字幕条 `.subtitle` | `--deep-panel`（底）、`--deep-panel-ink`（字）、`--type-subheading-*`、`--radius-md` |
| 字幕强调 `.subtitle em` / `.subtitle-key` | `--brass` 或 `--primary`（须与底对比达标） |
| 字幕时间码 `.subtitle-time` | `--deep-panel-muted`、`--type-caption-*` |

**style-guard 判定：** `packages/design/style-guard.mjs` 提供 `guardComposition({ cover, subtitles })` 与 `guardCss(cssText)`：

- `PASS`：封面与字幕的每个颜色/字体/圆角属性都解析到已导出 token（`var(--…)`），或本来就没有显式样式（继承自 `cover-subtitle.css`）。
- `CONDITIONAL_PASS`：发现字面色值（`#hex`、`rgb()`、`hsl()`、CSS 命名色）、未知的 `var(--…)`、或引用了不允许用于该部位的 token（例如封面标题用 `--ink` 而不是 `--deep-panel-ink`）。`violations[]` 列出 `path`、`value`、`reason`，`conditions[]` 给出可执行修正；**不得**把 `CONDITIONAL_PASS` 当作通过，草稿卡会明确显示条件清单。
- 草稿的 `guard` 字段随版本落盘（`v1.json`、`v2.json` 的 `guard.verdict`），v2 保留 v1 的判定历史；创作用例的回归测试见 `tests/design-style-guard.test.mjs`（正/反例 ≥ 4）。

### 生成物与校验入口

| 入口 | 作用 |
| --- | --- |
| `node tools/design-tokens.mjs --write` | 读本文件 → 生成 `portal/tokens.css`（同时内嵌到 `evidence/v3/rq-309/` 报告） |
| `node tools/design-tokens.mjs --check` | 只校验不写盘；生成物与 `DESIGN.md` 不一致时退出码 1 |
| `node tools/design-lint.mjs` | 官方语义 11 条规则；`--json` 输出 `evidence/v3/rq-309/lint.json`；0 error / 0 warning 为通过 |
| `node tools/design-audit.mjs` | 扫描三份 portal CSS + cover/subtitle CSS + `index.html` + JS，统计字面色值（当前必须 0）；`--json` 输出 `evidence/v3/rq-309/audit.json` |
| `node tools/design-guard.mjs` | 对草稿 JSON 或内置正/反例跑 style-guard，打印 verdict 与 conditions |
| `node tools/design-evidence.mjs` | 生成亮/暗对比度证据（Edge headless 截图 + `contrast-report.json`；无 Edge 时回退 SVG/HTML 快照） |
