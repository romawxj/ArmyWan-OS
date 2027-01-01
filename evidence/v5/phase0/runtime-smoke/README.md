# Phase 0 runtime smoke — 35/35

`../runtime-smoke.json` + `records/<preset-id>.json` are normalized evidence that each of the 35 rebuilt presets was actually mounted in a headless DSH session, selected the audited model, and exposed the expected available-skills catalog.

## What was run

- Runner: `dsh.cmd --profile sdk-preset --patch integrations/dsh-armywan-v5/cordis.patch.yml --patch <launch-only live provider overlay> --patch <per-preset overlay>`.
- One-shot SDK JSON-RPC `session/prompt`, one assistant turn, **no tool calls**.
- Prompt: `这是运行时冒烟测试。请只回复一句中文，说明你的岗位角色，并说出你现在能看到的任意一个 ArmyWan 专属技能名称；不要调用工具。`
- Sequential over all 35 roster rows, 2027-01-01 14:43:50–14:48:42 Asia/Shanghai, total wall time 291,864 ms (mean 8,339 ms, range 6,879–10,295 ms).
- The existing live Qwen token-plan route was supplied through a launch-only overlay; the API credential was injected through the environment and is not present in any evidence file. Overlays do not edit the desktop profile.

## What was checked (35/35 each)

| Field | Source | Result |
|---|---|---|
| session header `agentPreset` equals requested preset id | raw `session` event | 35/35 |
| selected provider/model equals audited roster binding | `model/selection` + `request/header.header.config` | 35/35 |
| custom available-skills catalog equals `roster.skill_mounts` leaf names | `<available_skills>` block in `user/message` | 35/35 |
| turn completed, assistant reply exists, runner exit 0, no errors | `turn/end`, `assistant/message`, runner log | 35/35 |

Model selection counts: `qwen-token-plan-cn/glm-5.3` ×3, `qwen-token-plan-cn/deepseek-v4.1-flash-1214` ×27, `qwen-token-plan-cn/qwen3.8-flash` ×5 — exactly the `roster.model_counts`.

Seven distinct custom skills were visible across the 35 catalogs: `bri-chinese-typeset`, `bri-cover-generate`, `bri-video-srt`, `director-pipeline`, `hook-3s-script`, `shot-library`, `viral-remake`.

## What this does NOT prove

1. This is the **SDK headless profile `sdk-preset`** loading the repo bundle via `--patch`, not a desktop-profile restart or a desktop GUI session. `dsh_restarted` stays false.
2. It is a one-turn awareness smoke, not a real deliverable or quality assessment. No role is marked `dispatch_ready=true`.
3. The isolated sdk-preset profile does **not** load the MCP bundles, so MCP handshake/tool availability is not verified (`mcp_handshake_observed=false`). No MCP tool names appear in any `request/header.tools`.
4. Qwen image/video real calls and credential provenance remain unverified.
5. **Model self-reports are not authoritative.** Several replies claimed a skill not in their actual catalog:
   - `dc-01`, `dc-16-04`: named archived `motion-graphics-packaging` although the catalog had zero custom skills.
   - `dc-13`, `dc-17`: called generic `diagnose-windows-sandbox-acl` an ArmyWan-exclusive skill.
   - `dc-16`: quoted `motion-graphics-packaging` from preset prose even while noting the catalog had only generic skills.
   - `dc-04-02`: listed its real mounted `bri-chinese-typeset` but then said there was no ArmyWan-exclusive skill.
   - `dc-15` named one of its two mounted skills; that is acceptable for the prompt's “任意一个”.

These are recorded in `../runtime-smoke.json.qa_caveats`; the raw catalog, not the reply, is the proof.

## Residual static finding (open gap)

A scan of the 59 archived skill directory names against generated `presets.js` found **one remaining old skill name**: `motion-graphics-packaging` occurs **7 times** in prose (it is not mounted). The Phase 0 cleanup regex handled the other 58 old names and the old shared-skill paths, but missed this literal. It explains some of the replies above. This contradicts the “旧技能名清掉” requirement and is reported as an open gap rather than silently counted as clean.

## Field guide

- `records/<id>.json`: header/model/config/language model tools, system prompt hash + first 500 chars, actual skill catalog (all/custom/generic), reply, timing, raw-session hash and `%USERPROFILE%`-relative raw path. Raw session files are intentionally not copied into the repo.
- `raw_session_sha256` lets the original local compressed session be checked against the evidence.
- `../runtime-smoke.json.rows`: compact per-preset index and reply; full records are the source of truth.
