# archive/ — Git 归档目录

本目录是 ArmyWan OS 仓库内**唯一**的 Git 归档位置，用于可控地保存：

- `skills/<id>/`：经筛选、可移植的 Skill 源码快照（含 `SKILL.md`）；
- `plugins/<id>/`：经审计的本地插件源码快照；
- `profile-snapshot/`：由门户导出、脱敏后的本机 DSH profile 非密钥配置（`cordis.patch.yml`、`package.json`、`pnpm-workspace.yaml`、`cordis.yml` 与 `MANIFEST.md`）。

`catalog.json` 是归档索引：`skills` 与 `plugins` 数组驱动门户「军团档案」页的归档清单与一键安装。当前为空（`skills: []`、`plugins: []`）。

## 现状（2027-01-01）

旧军团（旧 ArmyWan 仓 / 旧 profile / 旧存档）已在独立审计后整体清理，本目录**不保留**任何旧军团 Skill、插件或 profile 快照。新的归档内容只按新军团（ArmyWan OS）的筛选与安全规则逐步加入。

## 边界

- 归档只放源码、文档与脱敏配置；**不放**账号、Cookie、真实密钥或运行数据。
- 含 `<CORPS_HOME>` / `<USER_HOME>` 占位路径的条目不会被门户当成可一键安装项。
- 归档是快照：不保证与当前 profile 一致，也不会自动覆盖本机已安装版本。
