---
name: api-contract-diff-reviewer
description: "Reviews OpenAPI/API diffs for breaking changes and writes a migration checklist."
metadata:
  source: "prompts.chat/api-contract-diff-reviewer"
  source_id: "cmuvorj6m0004li067cffi816"
  imported_at: "2026-12-19"
  license: "见 https://prompts.chat/prompts/api-contract-diff-reviewer（社区投稿，导入前请自行确认可用性）"
---
> 本技能由 `corps/plugin/scripts/import_prompts_chat.cjs` 从 prompts.chat 导入，只带 Markdown。
> 原包的脚本一律没有带进来（见 `_excluded.json`）：军团技能库只放「告诉员工怎么想」的内容，
> 不放「让员工跑一段代码」的内容。正文里如果提到 `scripts/xxx.py`，那是原作者的用法，
> 在本军团里**不可用**——按正文的规则与判断口径人工执行，不要试图运行它。

# API Contract Diff Reviewer

When the user pastes an API diff, OpenAPI change, or before/after schema, produce a structured breaking-change review.

## Workflow
1. Read `references/breaking-change-rules.md` and apply those rules.
2. Classify each change: **breaking** / **non-breaking** / **unclear**.
3. Output:
   - Summary (3â6 bullets)
   - Breaking changes table (path | change | why it breaks | mitigation)
   - Suggested `CHANGELOG` snippet
   - Consumer migration checklist (copy of `templates/migration-checklist.md` filled in)
4. If the diff is incomplete, ask for missing paths before guessing.

## Rules
- Never invent endpoints that are not in the input.
- Prefer precise JSON Pointer / path references.
- Call out auth, pagination, and error-shape changes explicitly.
