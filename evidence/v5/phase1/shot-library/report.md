# Shot-library drill — 6 cards (deterministic package selection, not model output)

- Generated: 2027-01-01T05:40:08.174Z
- Idea: 智能睡眠抱枕 15 秒产品短视频 (mode: autonomous)
- Tool: `packages/shot-library` → `loadLibrary()` + `planStoryboard()`; library root `skills/pipelines/shot-library`
- Result: status **ready**, library_hits **6/6**, shots **6**, total **15.8s**, production_allowed **true**
- Invocation kind: **deterministic_local_package** (no model called, no video rendered)

| # | purpose | card | style_key | seconds × frames | decision | card md exists | poster exists | why |
|---|---|---|---|---|---|---|---|---|
| 1 | 开场钩子 | `brand-ink-open` | `brand-ink-open` | 3s / 90f | library | yes | no | 墨线描画 + 字标压印，低能量品牌开场，Ink Press 模板第 1 行锚点。 |
| 2 | 产品特写 | `spotlight-hero-card` | `spotlight-hero-card` | 2.4s / 72f | library | yes | yes | 聚光主角卡：暗场里一盏光把产品托出来，中能量，Ink Press 模板第 1 行锚点。 |
| 3 | 卖点字幕卡（呼吸位） | `paper-title-card` | `paper-title-card` | 1.8s / 54f | library | yes | yes | 纸墨字卡，约 1.8s/55f、低能量，Ink Press 模板字卡（①–④）锚点，功能段之间的呼吸位。 |
| 4 | 功能演示 | `type-and-filter` | `type-and-filter` | 3s / 90f | library | yes | no | 真实 UI 上打字搜索→网格收敛→点击穿透进详情（约 2.5s、中能量），Ink Press 第 3 行锚点。 |
| 5 | 数据佐证 | `chart-live-moves` | `oscilloscope-stream` | 2.4s / 72f | library | yes | no | 图表实时生长/重排（约 6.4s、中高），示波器流式曲线最适合数据佐证。 |
| 6 | 结尾行动卡 | `outro-group-photo-launch` | `outro-group-photo-launch` | 3.2s / 96f | library | yes | no | 元素合影组装 → 铅印字标砸落（4.8s、峰值），Ink Press 第 10 行锚点。 |

## Checks

- PASS — `status_ready`
- PASS — `production_allowed`
- PASS — `library_hits_6_of_6`
- PASS — `shot_count_is_6`
- PASS — `six_distinct_cards`
- PASS — `all_decisions_library`
- PASS — `all_card_files_exist`
- PASS — `all_reference_paths_in_repo`

Asset availability (informational, excluded from overall_passed):

- selected sample MP4s present: 0/6
- selected card posters present: 2/6 (missing: brand-ink-open, type-and-filter, chart-live-moves, outro-group-photo-launch)

## Honest limits

- This is a deterministic selection from the installed shot library; it is not model output.
- Selected card(s): brand-ink-open, spotlight-hero-card, paper-title-card, type-and-filter, chart-live-moves, outro-group-photo-launch
- Sample media: the selector's sample_url is ./media/<name>.mp4, but the repo contains only gallery/media/poster JPGs for a subset of cards; no selected sample MP4 is checked into the repo. sample_media_exists_in_repo is therefore recorded false where not found and is NOT part of overall_passed (it is an availability limitation, not a library-selection failure).
- Poster existence is recorded per shot; missing posters do not invalidate the six selected cards (markdown card files and reference_implementation paths are what the repo ships).

Full storyboard: [storyboard.json](storyboard.json). Machine-readable drill: [drill.json](drill.json). Re-run: `node tools/v5-shot-library-drill.mjs`.
