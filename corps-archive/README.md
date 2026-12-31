# 军团本地档案

这里把原先散落在本机的军团 Skill 与本地开发插件收进仓库，随 Git 一起备份，并由 ArmyWan 本地控制台的 **军团档案 / DSH 设置** 页展示实时本机清单、归档差异与安装入口。普通 Skill 和路径完整的插件可以直接复制安装；依赖本机开发目录的插件会明确标出限制，不把源码快照冒充可移植安装包。

## 内容

- 59 个 Skill 快照，位于 `skills/<id>/`；每个目录保留原 `SKILL.md` 及其随附脚本、参考资料和素材。`catalog.json` 保留名称、说明、来源、来源链接及文件统计；来源为第三方时按原元数据标注，不是军团原创。
- 3 个本地开发插件快照：`dsh-blender-mcp`、`dsh-digital-corps`、`dsh-qwen-image-generate`。它们来自本机开发目录，保留各自的 `package.json`、源码、测试和既有许可证文件。
- `catalog.json` 是本页与安装 API 使用的索引。它不包含 API Key、Cookie、OAuth 令牌、账号凭据或对话记录。

归档快照已去除本机旧根路径：源码、提示词与 Skill 文档里出现的 `<CORPS_HOME>` 是 ArmyWan 开发仓库根目录的占位符，不是实际可执行路径。`dsh-digital-corps` 当前有 12 个文件含该占位符（包括已经生成的 `cordis.patch.yml`、`presets.js` 及其脚本），只设置 `DSH_CORPS_HOME` **不会**让这些字面量自动恢复。控制台因此把含占位符的插件标为“不可一键安装”，安装 API 也会返回 409 且不改动 profile。请从原开发目录安装，或先以真实路径重新生成不含占位符的快照。普通 Skill 安装不依赖这个占位符。

归档只备份插件源码，不包含开发根目录的 `org/` 知识库、提示词、会话、运行数据、第三方依赖安装结果或真实凭据。因此它是代码备份和版本对照，不是可移植的完整运行环境；第三方 npm 包也不由本页代装。文件内容和 `catalog.json` 已按脱敏后的内容重新计算校验值。

这不是对全部第三方内容的独立安全审计。归档里的脚本与插件会以本机用户权限运行；安装前请查看对应源码与许可证，不要把“已备份”当成“已审核/已执行”。

## 查看与一键安装

```powershell
npm.cmd start
```

浏览器打开 `http://127.0.0.1:4318/`，从 **军团档案** 或 **模型与工具 → Skill / 插件** 查看。未安装的 Skill 会标为「Git 归档 · 可安装」，点击后会复制到本机 `~/.dsh/skills/<id>`；新会话或重启 DSH 后可用。插件按 DSH profile 的已登记包状态显示，只有本机未登记、没有残留且全部文件不含 `<CORPS_HOME>` 时才会显示「从 Git 归档一键安装」。安装前会在 profile 的自动备份目录保存 `package.json`；不覆盖已安装的 live 版本，也不会用较旧的 live 文件反向覆盖归档。归档来自开发源，可能比本机已装 live 版本新；页面只展示一致/有差异，不会自动更新 live 插件。

## 重建索引

```powershell
node tools/build-corps-catalog.mjs
node --test tests/dsh-settings-portal.test.mjs
```

`tools/build-corps-catalog.mjs` 只读取本目录并重建 `catalog.json`，不会联网下载，也不会回读原始工作目录；Git 归档本身就是安装来源。
