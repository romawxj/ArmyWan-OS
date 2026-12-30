---
name: sculta-3d-prototyping
description: "Sculta 快速三维原型：在视频/产品三维 B 路早期用无头参数化建模快速试硬表面外形、开孔、按键布局与尺寸变体，导出 GLB/3MF/STEP 后交 Blender 复验和深化。仅在快速几何构思有价值时用；不替代 Blender 的写实材质、灯光、镜头、渲染或动画，也不把概念白模当真实产品。"
metadata:
  source: "军团自写（2026-12-21 官方 v0.4.7 Windows 受控实跑）"
  installed_at: "2026-12-21"
---

# Sculta 快速三维原型（受控试用）

**一句话**：Sculta 是 Blender 前面的「快速几何草稿纸」，不是替代品、不是 MCP、不是新的渲染器。只把它用于 B 路早期的硬表面概念、尺寸/布局变体和快速试错；正式产品镜仍交 Blender。完整评估与边界见 `<CORPS_HOME>\org\knowledge\11-Sculta快速3D原型评估与组合路由.md`。

## 先判断值不值得用

- **适合**：产品硬表面白模/概念；盒体、外壳、面板、按键、开孔、接口、支架等尺寸关系明确的几何；要快速比较几组尺寸/布局方案，或把同一套参数快速导出给 Blender 深化。
- **不适合**：写实材质/金属反射/绒布等 CMF 表现、产品英雄镜的最终渲染、复杂有机曲面/雕刻、角色绑定/表情/动画、开合动画、庞大场景与最终镜头合成。这些继续用 Blender 5.3.1 + `blender-3d-production` 的受控 EL4CTEO；氛围/表演按 `video-production-routing` 走 C，不拿 Sculta 抢 C 的活。
- **信息门槛**：没有真实尺寸/工程输入时，只能叫「概念白模」，文件名、提示词和交付都写清“概念、未按实测尺寸”。有真实输入也要拿尺寸/参考核对，不能把脚本写出的数当客户规格。
- **不预装到所有任务**：只在批准路由的 B 路中，由 DC-16-02 视觉制作评估后使用；DC-16 决定是否把时间留给参数试验。无需因此新开专岗或 MCP。

## 入口（只认校验值）

- 本机稳定入口：`<CORPS_HOME>\.tools\sculta\0.4.7\win-x64\sculta.exe`（目录是本机工具缓存，不入 git）。先 `& $sc --version`，应为 `sculta 0.4.7`；没有这个文件时不要从陌生站点抓，按下面重新取得官方包。
- 官方来源只有 `https://github.com/wrong-nebula/sculta/releases/tag/v0.4.7`。下载该 release 的 `sculta-windows-x86_64.zip` 与 `.sha256`，核对 zip SHA-256 为 `e3219806d314595138a8cba5ab9cbee6c8dc3f2d212ceaa5bbff75808eb30eea`；解压后 `sculta.exe` 的 SHA-256 应为 `9cba7fc88b806b938131be514e0370b28c3f49d01be3ac9f7ffba17a9acfed4f`。哈希不符就不执行，报缺口。
- 不运行上游 README 里的 `curl | bash` / `agent-setup` 一键脚本，不装 `sculta-mcp`，不打开来路不明的 `sculta.cc` 或第三方镜像。不要把外部下载的 `.sculta` 脚本当数据直接执行；只跑本单自己写、自己读过的脚本。
- 许可 `GPL-3.0-or-later`；官方 Windows exe 本机 `Get-AuthenticodeSignature` 为未签名，版本变化快，安全/质量未做独立审计。只是本机分离进程内的低风险受控试用；不要嵌入闭源产品、不要随产品分发，不借它读无关文件。需要再分发/商用合规时交人审。

## 小步执行

1. 在**本单任务目录**建 `sculta/`，只写该目录的输入、脚本和输出。先跑最小 `--version`，需要 DSL 语法时用 `& $sc spec` / `& $sc spec --topic deform`；别一次加载全部参考。脚本用 mm，部件显式命名；多部件必须加 `--scene`，否则只会导出/渲染部分件。
2. 从窄范围开始：先外形轮廓 + 关键尺寸/位置；有白模和尺寸核对表后再加按键、屏幕、开孔等细节。参数是输入假设，逐项记来源；未知写未知。
3. 用本机已跑通的形态做 eval（入口路径按上面，当前目录为本单 `sculta`）：

```powershell
$sc = '<CORPS_HOME>\.tools\sculta\0.4.7\win-x64\sculta.exe'
& $sc eval --strict --scene --critique --out concept.glb,concept.3mf,concept.step --render preview.png --draw blueprint.svg .\concept.sculta *> .\eval.log
$LASTEXITCODE
```

4. **验收而不是只看 exit 0**：看 `eval.log` 的 `parts=`、`unit=mm`、每个件的 `WT=ok NM=0 B=0`、bbox/尺寸；`--strict` 非水密会回滚失败，`--critique` 的 PART_INTERSECTION / GRAZING_GAP 等警告要调整模型（本机概念在 0.20 mm 间隙下干净），不接受不明警告。确认五个真实输出存在且非空、实际尺寸/部件与假设一致，打开 `preview.png` 看构图，不能把图当写实渲染。多部件脚本曾因只创建两件却声明更多件而 `parts=2`，以及 `display`/`controls` 名称未注册，必须查打印件数和命名。
5. **交 Blender 才叫进入成片链**：用 Blender 5.3.1 `--background --factory-startup --python` 导入 `concept.glb`（本机实测 Y-up glTF 导入成功，5 个对象独立、材质名保留；原 Sculta 的 `.blend` bridge 未在此次试用验证，优先 GLB）。复开保存的 `.blend` 查对象数/材质名/世界 bbox；按键 `object.location` 可能是 0 而顶点已烘焙，必须看世界坐标。渲染一张 Blender 校样后再做正式材质/灯光/镜头/动画。Sculta 预览不是 Blender 渲染，也不等于父镜头通过。

## 交接清单

B 路若用了 Sculta，在 `渲染清单.md`（或同单素材登记）增加一行工具与边界：Sculta 版本 `0.4.7`、exe 路径/SHA-256、`.sculta` 源、假设/参数来源、eval 日志、GLB/3MF/STEP/PNG/SVG 路径与 SHA-256；标「程序化概念白模，未按实测尺寸」或经核实的真实输入范围。下游只看可打开的源、导出件、预览、Blender 复验件；缺任何一项只算概念，不给成片主镜通过。素材/资产仍按 `material-sourcing-and-rights` 登记；不使用 AI 生成、也不冒充实拍。

## 红线

- 不把 Sculta 叫“Blender 替代/更快的成片渲染器/3D 大模型”；本机只验证一份合成硬表面（5 件，总体 warm 约 0.04–0.08 s）和 GLB 导入，不外推复杂模型、毛刺、写实、动画或全公司产能。
- 不改 `org/skills/blender-3d-production` 的 EL4CTEO 固定副本，不把 Sculta 放进该副本，不加 MCP 行，不安装 `sculta-mcp`，不新设 3D 专岗。
- 不用 Sculta 结果替代实测、工程级公差/结构强度认证、法务结论或真实产品摄影；不伪造命令成功、路径、尺寸或验收。失败保留日志，写清卡在哪、证据、影响与选项并上报；未获书面批准不得自行回退 Blender 或换其他路线。
- 只用本单自写脚本，不越权读凭据、不联网扫目标、不安装或更新任何全局包。需要更新版本时先记录新 tag/SHA-256 并另评，不自动跟随 main（当前 main 已到 0.4.8-dev，与本次实测的 v0.4.7 不是同一版）。
