# bri-chinese-typeset — 确定性本地样例（不是 LLM 输出）

- 角色：图文岗；调用类型：**deterministic_local_sample**；model_generated: **false**
- 来源技能：`skills/creator-selected/bri-chinese-typeset/SKILL.md`；fixture 说明：输入是作者为样例手写的演示文案，非真实用户稿件；应用 SKILL.md 的间距/范围号/专名规则，不变更事实与措辞。

## 输入（原始）

```text
用AI写稿，共12页；2-3个小时后对比，效率提升15%。支持C++与HTML5，用Github管理。
```

## 输出（排版后全文）

```text
用 AI 写稿，共 12 页；2～3 个小时后对比，效率提升 15%。支持 C++ 与 HTML5，用 GitHub 管理。
```

## 应用规则

- 汉字与拉丁字母/数字之间加一个半角空格（AI、12、15、HTML5 等）
- 数值与单位之间的空格（页、个小时）
- 范围号 - → ～ 且两侧不留空格（2-3个小时 → 2～3 个小时）
- 表示组合的 + 两侧留空格（支持C++与 → 支持 C++ 与），但保留 C++ 内部加号
- 只规范可确定的专名大小写：Github → GitHub
- 百分号紧贴数字，带符号数值整体与相邻中文分隔（15%）

## 自检

- PASS — `cjk_latin_numeric_spacing`
- PASS — `range_to_fullwidth_wave`
- PASS — `plus_operator_spacing_but_keep_cpp`
- PASS — `github_case_only_change`
- PASS — `cpp_and_html5_names_intact`
- PASS — `no_wording_rewrite`
- PASS — `protected_tokens_unchanged`
- PASS — `differs_from_input_in_spacing`

未改词、未改数字值；未使用 `-` 作为范围号；保护 `C++` / `HTML5`。
