# bri-cover-generate — 封面规划样例（未渲染，不是模型/图像输出）

- 角色：图文岗；调用类型：**deterministic_local_sample**；model_generated: **false**；rendered_images: **[]**
- 来源技能：`skills/creator-selected/bri-cover-generate/SKILL.md`；fixture 说明：仅验证观点输出型（opinion）分支的规划字段与四比例交付契约；没有渲染任何 PNG，因为本机缺少 Pillow/NumPy、Swift/Apple Vision，且没有真实用户视频。

## 规划输入

- 分支：**opinion**（演示选择；真实新任务未指定类型时须先单选确认，不可代选。）
- 标题两行：侧睡脖子 / 总悬空？（演示标题，未经作者确认）
- 符号：问号；视频：TODO/用户原视频.mp4（未提供）

## 计划产物（仅计划，未生成文件）

- 3:4: `TODO/封面/3x4.png`
- 4:3: `TODO/封面/4x3.png`
- 9:16: `TODO/封面/9x16.png`
- 16:9: `TODO/封面/16x9.png`
- overview: `TODO/封面/总预览图.jpg`

## 真实阻塞（本机）

- Python 3.12.4 is available via `py -3.12` (Python 3.12.4), but Pillow/NumPy are not: `py -c import PIL; print('PIL', PIL.__version__)` → exit 1 (Traceback (most recent call last):).
- Skill's opinion branch requires Swift and Apple Vision (SKILL.md:48); host is win32 and `swift --version` failed: ENOENT.
- No real user video or title provided; preparing a real cover is out of scope for this fixture.

## 自检

- PASS — `branch_opinion_selected`
- PASS — `four_ratio_plus_overview_planned`
- PASS — `honest_not_rendered`
- PASS — `blockers_recorded`
- PASS — `no_fake_images_or_success_claim`

**没有封面 PNG、没有总预览图、没有假装运行过 SKILL 的真实渲染。** 需要安装 Pillow/NumPy、macOS Swift/Apple Vision，并有用户真实视频/标题后，才能产出四比例成品。
