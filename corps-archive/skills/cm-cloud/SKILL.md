---
name: cm-cloud
description: 用军团账号操作中国移动云盘（个人云）——查空间、列目录、搜索、下载、上传、建目录、建分享链接。要「把东西传到云盘」「从云盘取一份」「看看云盘里有什么」「给合作方一个分享链接」时用它。写操作只会落在智能体专属目录。
---

# cm-cloud · 中国移动云盘

> 完整技能包在 `org/skills/cm-cloud-manage/`（176 个文件，含 CLI 与授权件）。
> **它是唯一一个带脚本、被允许留在技能库里的技能**：CLI 自己取票，任何人（包括你）都不许读凭据文件、
> 不许自己拼 HTTP 请求。本页只讲「怎么调、什么不能做」。

## 一、怎么调

在 `org/skills/cm-cloud-manage/` 目录下（或写全路径）：

```powershell
py -3 "<技能根>\scripts\cm_cloud_<domain>_api.py" <action> ... --format json
```

- `python` 命令在这台机器上**不存在**，必须写 `py -3`（Python 3.13.5）。
- **一律加 `--format json`**：人看的表格版你读不了，JSON 才有 `status` / `data` / `error`。
- `domain` 有：`files` `share` `album` `activity` `agent` `operation`；`cm_cloud_cli_api.py` 是总入口。
- 先看有哪些命令：`py -3 scripts\cm_cloud_cli_api.py capabilities --format json`（本机已验证 35 条命令）。
- 批量（一次做几步）用 `scripts\cm_cloud_batch_api.py --commands-file <json>`，
  比一步步调更省回合；`orchestrate` 支持 11 个可编排命令（上传/建目录/下载/复制/建分享/转存…）。

## 二、授权

| 情形 | 做法 |
|---|---|
| 第一次用 | `py -3 scripts\cm_cloud_auth_api.py login` → 把终端给出的**链接/二维码原样贴给创始人**，让他本人完成授权。**你不代签、不填密码。** |
| 回执说授权过期/无效 | `py -3 scripts\cm_cloud_auth_api.py reauthorize`，同上，把链接给创始人。 |
| 想知道当前账号 | `py -3 scripts\cm_cloud_agent_api.py info --format json`，看回执里的 `displayName`。 |

凭据存在本机加密文件里（没装 keyring 时也是加密文件，不是明文）。
**不要**打开、复制、贴出任何凭据文件或其内容；**不要**在交付物里写 token。

## 三、写操作的边界（最容易被拒的地方，先看这里）

1. **只能写进「智能体专属目录」。** 上传、新建目录、复制、转存都只允许落在专属目录下。
2. 创始人没指定位置 → **默认就用专属目录**，不要问、不要猜别处。
3. 创始人指定了专属目录**以外**的位置 → CLI 不会出确认计划，会直接提示不允许。
   这时**不要**绕着做（不要先上传到别处再改名），**回话给管家**：
   「云盘写操作只允许落在专属目录 <路径>，请创始人确认改到专属目录，或由创始人本人在云盘里移动。」
4. 不支持的云端操作：**删除、移动、改名、改描述、按画面内容检索**。需要这些就告诉管家走创始人人工操作。
5. 遇错误码 `16110013`（专属目录异常）：**先重查一次专属目录**（`files list` 看目录还在不在），
   **不要自动重试**原命令；查完按新目录重新出计划。

## 四、典型回合（照这个顺序走，别跳）

**取一份文件下来（下载到军团交付物目录）**

```
py -3 scripts\cm_cloud_files_api.py search --keyword "<关键词>" --format json
py -3 scripts\cm_cloud_files_api.py list --parent-ref "<上一步拿到的 parentRef>" --format json
py -3 scripts\cm_cloud_files_api.py download --resources "<fileRef>" --local-directory "<CORPS_HOME>\org\deliverables\<DC-xx>\<任务>" --format json
```
下载完**读一次**本地文件确认字节数 > 0，再写进交付物和台账路径。下载是 LOCAL_WRITE、需要确认，回执里会给计划。

**传一份上去**

```
py -3 scripts\cm_cloud_files_api.py mkdir --parent-ref "<专属目录 ref>" --name "<子目录名>" --format json
py -3 scripts\cm_cloud_files_api.py upload --local-file "<本地文件>" --destination-ref "<上一步的 ref>" --format json
```
上传是 WRITE、需要确认（`TRUSTED_PLAN`）：回执会先给「计划」，确认后才真传。
**大文件别一口气传**，先看计划里的目标位置对不对。

**给合作方一个链接**

```
py -3 scripts\cm_cloud_share_api.py create --resources "<fileRef>" --format json
```
回执里的分享链接可以原样贴给创始人；**有效期和密码按回执为准**，不要自己编。

## 五、交付物里怎么写

- 交东西时把**云盘路径**（不是本地路径）和**回执里的事实**（文件名、大小、创建时间）写进自证清单，
  例：`云盘 <专属目录>/2026-Q1/方案.pptx，18.2 MB，2026-12-20 10:31 上传成功（回执 status=SUCCESS）`。
- 不要写「已上传，详见云盘」——没有路径和回执事实等于没做（同 `ledger-check` 第 2 条）。
- 涉及创始人账号的隐私信息（空间容量、其他文件名清单）**不要**抄进交付物，除非本单就是要这个。

## 六、常见坑

| 现象 | 原因 | 做法 |
|---|---|---|
| `python 不是内部或外部命令` | 本机只装了 `py` 启动器 | 用 `py -3` |
| 输出是一大张表，读不出结果 | 没加 `--format json` | 加 `--format json` |
| `status: NEED_AUTH` / 授权无效 | 没登录或过期 | 走 `auth reauthorize`，给创始人链接 |
| 写操作返回「不在允许范围」 | 目标不是专属目录 | 见 §三-3，回话给管家，不绕 |
| 下载后文件是 0 字节 | 下载中断或 ref 过期 | 重新 `files info` 确认 ref，再下一次；仍 0 字节就报不行 |
