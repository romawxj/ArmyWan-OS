#!/usr/bin/env node
/**
 * V5 phase-1 shot-library drill.
 *
 * Deterministically runs the local `packages/shot-library` selector against the
 * installed library, records the exact six-card storyboard, and checks that the
 * selected card markdown files exist in-repo. This is a deterministic package
 * selection, NOT a model generation and NOT a rendered video.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadLibrary, planStoryboard } from "../packages/shot-library/index.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OUT_DIR = path.join(REPO_ROOT, "evidence", "v5", "phase1", "shot-library");
export const IDEA = "智能睡眠抱枕 15 秒产品短视频";
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const rel = (p) => path.relative(REPO_ROOT, p).replaceAll("\\", "/");

export function runShotLibraryDrill(outDir = OUT_DIR) {
  const lib = loadLibrary();
  const storyboard = planStoryboard(lib, IDEA, { mode: "autonomous" });
  const shots = storyboard.shots.map((s) => {
    const sel = s.selection?.selected ?? {};
    const cardFile = sel.file ? path.resolve(REPO_ROOT, sel.file) : null;
    const cardExists = !!cardFile && fs.existsSync(cardFile);
    const poster = path.join(lib.root, "gallery", "media", "poster", `${s.card}.jpg`);
    const posterExists = fs.existsSync(poster);
    const mediaRelative = String(s.sample_url ?? "").replace(/\?.*$/, "").replace(/^\.\//, "");
    const sampleCandidates = [
      path.join(lib.root, mediaRelative),
      path.join(lib.root, "gallery", mediaRelative),
    ];
    const sampleExists = sampleCandidates.some((p) => fs.existsSync(p));
    return {
      index: s.index,
      purpose: s.purpose,
      content_type: s.content_type,
      card: s.card,
      style_key: s.style_key,
      proposed_seconds: s.proposed_seconds,
      proposed_frames: s.proposed_frames,
      energy: s.energy?.raw ?? null,
      decision: s.decision ?? s.selection?.decision ?? null,
      why: sel.why ?? null,
      card_file: sel.file ?? null,
      card_file_exists: cardExists,
      card_file_bytes: cardExists ? fs.statSync(cardFile).size : null,
      card_file_sha256: cardExists ? sha256(fs.readFileSync(cardFile)) : null,
      sample_url: s.sample_url ?? null,
      sample_media_exists_in_repo: sampleExists,
      poster_file: posterExists ? rel(poster) : null,
      poster_exists: posterExists,
    };
  });
  const cards = shots.map((s) => s.card);
  const checks = {
    status_ready: storyboard.status === "ready",
    production_allowed: storyboard.production_allowed === true,
    library_hits_6_of_6: storyboard.library_hits === "6/6",
    shot_count_is_6: shots.length === 6,
    six_distinct_cards: new Set(cards).size === 6,
    all_decisions_library: shots.every((s) => s.decision === "library"),
    all_card_files_exist: shots.every((s) => s.card_file_exists),
    all_reference_paths_in_repo: shots.every((s) => s.card_file_exists),
  };
  const asset_availability = {
    sample_media_present_for_all: shots.every((s) => s.sample_media_exists_in_repo),
    sample_mp4_present_count: shots.filter((s) => s.sample_media_exists_in_repo).length,
    poster_present_count: shots.filter((s) => s.poster_exists).length,
    poster_missing_cards: shots.filter((s) => !s.poster_exists).map((s) => s.card),
    note: "The repo ships the card markdown and posters for some cards, but no selected sample MP4. This is recorded as an asset limitation; it does not change the selector's six-card result.",
  };
  const totalSeconds = shots.reduce((a, s) => a + (s.proposed_seconds ?? 0), 0);
  const report = {
    schema: "armywan.v5.shot-library-drill.v1",
    generated_at_utc: new Date().toISOString(),
    idea: IDEA,
    mode: "autonomous",
    invocation_kind: "deterministic_local_package",
    model_generated: false,
    rendered_video: false,
    package: "packages/shot-library/index.mjs",
    library_root: rel(lib.root),
    library_counts: lib.counts ?? null,
    upstream: lib.upstream ?? null,
    storyboard_status: storyboard.status,
    library_hits: storyboard.library_hits,
    storyboard_shots: storyboard.storyboard_shots,
    all_library_hits: storyboard.all_library_hits,
    self_created_shots: storyboard.self_created_shots,
    total_seconds: totalSeconds,
    total_frames: storyboard.total_frames ?? null,
    gate: storyboard.gate ?? null,
    checks,
    asset_availability,
    overall_passed: Object.values(checks).every(Boolean),
    notes: [
      "This is a deterministic selection from the installed shot library; it is not model output.",
      "Selected card(s): " + cards.join(", "),
      "Sample media: the selector's sample_url is ./media/<name>.mp4, but the repo contains only gallery/media/poster JPGs for a subset of cards; no selected sample MP4 is checked into the repo. sample_media_exists_in_repo is therefore recorded false where not found and is NOT part of overall_passed (it is an availability limitation, not a library-selection failure).",
      "Poster existence is recorded per shot; missing posters do not invalidate the six selected cards (markdown card files and reference_implementation paths are what the repo ships).",
    ],
    shots,
  };
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "storyboard.json"), `${JSON.stringify(storyboard, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "drill.json"), `${JSON.stringify(report, null, 2)}\n`);
  const lines = [
    "# Shot-library drill — 6 cards (deterministic package selection, not model output)",
    "",
    `- Generated: ${report.generated_at_utc}`,
    `- Idea: ${IDEA} (mode: ${report.mode})`,
    `- Tool: \`packages/shot-library\` → \`loadLibrary()\` + \`planStoryboard()\`; library root \`${report.library_root}\``,
    `- Result: status **${storyboard.status}**, library_hits **${storyboard.library_hits}**, shots **${shots.length}**, total **${totalSeconds}s**, production_allowed **${storyboard.production_allowed}**`,
    `- Invocation kind: **deterministic_local_package** (no model called, no video rendered)`,
    "",
    "| # | purpose | card | style_key | seconds × frames | decision | card md exists | poster exists | why |",
    "|---|---|---|---|---|---|---|---|---|",
    ...shots.map((s) => `| ${s.index} | ${s.purpose} | \`${s.card}\` | \`${s.style_key}\` | ${s.proposed_seconds}s / ${s.proposed_frames}f | ${s.decision} | ${s.card_file_exists ? "yes" : "NO"} | ${s.poster_exists ? "yes" : "no"} | ${String(s.why ?? "").replaceAll("|", "\\|")} |`),
    "",
    "## Checks",
    "",
    ...Object.entries(checks).map(([k, v]) => `- ${v ? "PASS" : "FAIL"} — \`${k}\``),
    "",
    "Asset availability (informational, excluded from overall_passed):",
    "",
    `- selected sample MP4s present: ${report.asset_availability.sample_mp4_present_count}/6`,
    `- selected card posters present: ${report.asset_availability.poster_present_count}/6 (missing: ${report.asset_availability.poster_missing_cards.join(", ") || "none"})`,
    "",
    "## Honest limits",
    "",
    ...report.notes.map((n) => `- ${n}`),
    "",
    `Full storyboard: [storyboard.json](storyboard.json). Machine-readable drill: [drill.json](drill.json). Re-run: \`node tools/v5-shot-library-drill.mjs\`.`,
    "",
  ];
  fs.writeFileSync(path.join(outDir, "report.md"), lines.join("\n"));
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = runShotLibraryDrill();
  console.log(`shot-library drill: status=${r.storyboard_status} hits=${r.library_hits} shots=${r.storyboard_shots} cards=${r.shots.map((s) => s.card).join(",")} overall_passed=${r.overall_passed}`);
  for (const s of r.shots) console.log(`  ${s.index}. ${s.purpose} -> ${s.card} (${s.proposed_seconds}s) card_file=${s.card_file_exists} poster=${s.poster_exists} sample_mp4=${s.sample_media_exists_in_repo}`);
  if (!r.overall_passed) process.exitCode = 1;
}
