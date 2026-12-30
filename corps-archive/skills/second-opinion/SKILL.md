---
name: second-opinion
description: "Second Opinion from Codex and Gemini CLI for Claude Code"
metadata:
  source: "prompts.chat/second-opinion"
  source_id: "cmlclefzg0001if04v3tuu43n"
  imported_at: "2026-12-19"
  license: "见 https://prompts.chat/prompts/second-opinion（社区投稿，导入前请自行确认可用性）"
---
> 本技能由 `corps/plugin/scripts/import_prompts_chat.cjs` 从 prompts.chat 导入，只带 Markdown。
> 原包的脚本一律没有带进来（见 `_excluded.json`）：军团技能库只放「告诉员工怎么想」的内容，
> 不放「让员工跑一段代码」的内容。正文里如果提到 `scripts/xxx.py`，那是原作者的用法，
> 在本军团里**不可用**——按正文的规则与判断口径人工执行，不要试图运行它。

# Second Opinion

When invoked:

1. **Summarize the problem** from conversation context (~100 words)

2. **Spawn both subagents in parallel** using Task tool:
   - `gemini-consultant` with the problem summary
   - `codex-consultant` with the problem summary

3. **Present combined results** showing:
   - Gemini's perspective
   - Codex's perspective  
   - Where they agree/differ
   - Recommended approach

## CLI Commands Used by Subagents

```bash
gemini -p "I'm working on a coding problem... [problem]"
codex exec "I'm working on a coding problem... [problem]"
```
