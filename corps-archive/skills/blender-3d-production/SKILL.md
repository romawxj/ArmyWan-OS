---
name: blender-3d-production
description: "Blender 5.3 3D 制作：从需求到建模、材质、灯光、摄像机、渲染与验收，使用无头 Blender 产出真实可打开的场景/帧/视频素材。用于产品三维、角色场景、动态镜头与 3D 素材补缺。"
metadata:
  source: "军团自写（本机 Blender 5.3.1 实测）"
  imported_at: "2026-12-21"
---

# Blender 三维制作

## 受控三维基线：EL4CTEO 技法库（2026-12-21 创始人批准 P1）

- **固定只读副本**：`org/tools/vendor/el4cteo-blender-skills/`，来自 `https://github.com/EL4CTEO/blender-skills`，固定提交 `164b01d081a3a45920402b527c0dddb4b02a3b14`（MIT，Agent Skills 2.1.1）；只纳入 12 个上游技能包/71 文件（`blender-core`、`scene-setup`、`hardsurface-modeling`、`pbr-materials`、`lighting-lookdev`、`camera-framing`、`rendering`、`compositing`、`animation`、`export-pipelines`、`asset-qa`、`pipeline-automation`），来源、许可、文件清单与 SHA-256 见该目录 `UPSTREAM.md`、`SHA256SUMS.txt`。不是 28 个全装；不自动更新、不改上游文件/脚本、不复制进 `org/skills/`。
- **怎么用**：先读 `org/tools/vendor/el4cteo-blender-skills/skills/blender-core/SKILL.md`，按当前任务只加载所需的一个或几个包，再读对应 specialist `SKILL.md`。本机 Blender 5.3.1 用自己的 Python 启动固定脚本，从 ArmyWan 根目录调用，例如 `& 'C:\Program Files\Blender Foundation\Blender 5.3\5.3\python\bin\python.exe' -X utf8 org\tools\vendor\el4cteo-blender-skills\skills\blender-core\scripts\run_in_blender.py --list`；实际 flag 以 `--which`/`--list`/`--tool NAME -- --help` 的 JSON 为准。入口版本 smoke 通过不等于所有工具或你的资产已实测。
- **安全边界**：只从该目录 `skills/**/scripts/` 调有名字的 allowlist 工具，任务脚本与输出写在自己的工作树；`--expr`、`batch_process --op script --script` 是开发用任意代码执行，不接外部/用户任意脚本；不加 `--user-prefs`。默认后台 `--factory-startup` 空场景/单输入；不借工具读无关文件、不联网、不改全局配置。退出码 0 只说明执行了，`ok` 不是 `pass`；必须检查 JSON、复开工程并抽帧/看图核实际输出。

## 可选上游：Sculta 快速几何原型（2026-12-21 v1.5 受控试用）

- Sculta 不是 Blender 的替代品，也不是 EL4CTEO 的替代品：它是 B 路早期可选的无头参数化硬表面原型 CLI，只负责快速几何草稿→GLB 等导出；正式材质、灯光、镜头、动画、写实渲染和最终验收仍由本技能 + EL4CTEO 做。只有硬表面概念/尺寸布局的快速试错有实际价值时才用，不为用工具而绕路；不用于角色/绑定/有机雕刻/最终成片。
- 用前先读 `sculta-3d-prototyping` 与 `org/knowledge/11-Sculta快速3D原型评估与组合路由.md`。只跑本机已校验的 v0.4.7 `.tools` CLI 或按该技能哈希核验的官方包；不装 `sculta-mcp`、不改全局配置、不自动跟随 main。脚本/源/输出都放本单任务目录；无实测参数只能标概念白模。
- 交接：先核 Sculta 的 `parts=`/尺寸/`WT=ok NM=0 B=0`/lint 无不明警告并打开预览，再把 `.glb`（本机实测可导入）或后续已验证格式导入 Blender `--background --factory-startup`，用自写任务脚本复开查对象数、材质名和 **world bbox**（按键 `object.location` 可能为 0 而顶点已烘焙）。Sculta 的 PNG/exit0 不是 Blender 校样，也不代替抽帧验收；达不到门槛就保留失败证据，回 Blender 直接做或已批准的其他路线。

## 开工前

1. 确认任务要的是**静态图、透明底素材、序列帧还是视频**；写清画幅、分辨率、帧率、时长、画风与交付路径。
2. 收集尺寸/比例、参考图、材质与品牌色、镜头运动、授权范围。
3. 本机已验证 Blender 5.3.1；路径 `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`。换机时先 `blender --version`，不要假定版本。
4. 先用 `--background --factory-startup` 跑最小场景验证渲染器，再做正式模型；不要打开无关项目。

## 建模

- 先白模/灰模确认轮廓、比例和构图，再上材质。每一阶段保存可回退版本。
- 物体命名、分集合（Collection）；摄像机、灯光、主模型分开，便于动画和重渲染。
- 3D 到 2D 的关键轮廓、UV、法线、材质尺度要和参考图对齐；角色比例以角色圣经为准。

## 灯光与镜头

- 每个镜头使用独立摄像机；定焦/焦段、机位高度和构图先确定。
- 主光、补光、轮廓光分别命名；写清色温（K）和大致光比。用实际渲染检查高光、阴影和材质。
- 画面色调不靠猜；检查渲染结果后才调曝光、对比和金亮背景。

## 无头渲染示例

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --factory-startup --python .\build_scene.py -- --out .\renders\still.png
```

本机 5.3 的 Eevee 标识为 `BLENDER_EEVEE`，不是旧名 `BLENDER_EEVEE_NEXT`；遇到无效引擎枚举先核对本机版本文档。脚本写在**任务工作树**，不要把业务脚本塞进 `org/skills`。

## 出片与验收

- 先渲 1 张低采样稿核对构图；定稿再提采样、分辨率并逐帧渲染。
- 检查实际文件：存在且不为 0 字节、尺寸/帧率正确、帧序列连续、图像可打开且不是全黑/全白。
- 渲染错误整段看日志，不以「命令退出」当作成功。用 ffprobe/看图/抽帧核验最终视频。
- 交付 `.blend` 工程、素材/贴图、渲染帧或成片路径；工程要可重开，尽可能打包外部资源。
- 交付 `渲染清单.md`：场景版本、输出路径、分辨率、帧率、帧范围、渲染器、重跑命令、已知问题。

## 红线

- 不伪造输出路径、渲染成功或视频时长；不拿测试图冒充成片。
- 不把 Blender 渲染说成文生视频模型生成；素材来源和生成方式要如实写明。
- 不用未授权模型/贴图/字体；下载资产先记录来源与许可。

## 素材来源与授权（2026-12-21 追加）

- 模型、贴图、HDRI、字体等外来资产按 `material-sourcing-and-rights` 三条路取用并登记《素材来源与授权表》的来源/许可/署名，证据存 `licenses/`：创始人本地 `E:\移动云盘\素材` 只读／自找 GitHub/网络开源免费素材并逐件核 LICENSE／实际可用的 AI 生成并标注。无许可或来源不明的资产不入工程；三路都不通写缺口。员工预设已注册 `qwen_image_generate` / `qwen_video_generate`（Qwen Token Plan，产物落会话工作区）；只有真实落盘产出才登记模型、提示词、参数、路径与条款并内部如实登记来源、模型、参数与许可（对外成片/主文案不主动出现「AI生成」，法律或平台强制标识不得删），调用失败或需要 Blender 自建/渲染就如实注明来源。
