#!/usr/bin/env python3
"""T2 图文种草 — compose the 6 final 3:4 cards from real qwen_video_generate (happywan) frames.

For each card: take a high-res frame extracted from a happywan clip, crop to 3:4, add the
compliance-checked copy from post.json as typography (same text as preflight), save 1080x1440.
Writes deliverables/v5/T2/images/*.jpg, deliverables/v5/T2/layout/contact-sheet.png and
evidence/v5/T2/images-manifest.json with full provenance.
"""
import hashlib
import json
import os
import sys
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageDraw, ImageEnhance, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import render_layout as RL  # noqa: E402  (reuses typography / scrim helpers, W=1080,H=1440)

ROOT = r"E:/ArmyWan"
EVID = os.path.join(ROOT, "evidence/v5/T2")
IMG_DIR = os.path.join(ROOT, "deliverables/v5/T2/images")
LAYOUT = os.path.join(ROOT, "deliverables/v5/T2/layout")
FRAMES = os.path.join(EVID, "generated/frames")
CLIPS = os.path.join(EVID, "generated/clips")
POST = os.path.join(ROOT, "deliverables/v5/T2/copy/post.json")
MANIFEST_SRC = os.path.join(CLIPS, "qwen-video-manifest.jsonl")

W, H = 1080, 1440


def iso_now():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_clip_manifest():
    rows = {}
    with open(MANIFEST_SRC, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                j = json.loads(line)
                rows[os.path.basename(j["file"])] = j
    return rows


# frame, clip, time, crop_y, copy slot
CARDS = [
    {"out": "01-cover.jpg", "page": "cover", "tag": "A", "clip": "video_20270101_133331_1.mp4", "t": 0.6, "crop_y": 0, "raw": "raw-A-0.6s.png", "scrim": [780, 248]},
    {"out": "02-phone.jpg", "page": "01", "tag": "B", "clip": "video_20270101_133521_1.mp4", "t": 1.5, "crop_y": 160, "raw": "raw-B-1.5s.png"},
    {"out": "03-hero.jpg", "page": "02", "tag": "A", "clip": "video_20270101_133331_1.mp4", "t": 1.5, "crop_y": 0, "raw": "raw-A-1.5s.png", "scrim": [780, 250]},
    {"out": "04-knit.jpg", "page": "03", "tag": "C", "clip": "video_20270101_133713_1.mp4", "t": 2.4, "crop_y": 80, "raw": "raw-C-2.4s.png", "scrim": [760, 250]},
    {"out": "05-lamp.jpg", "page": "04", "tag": "B", "clip": "video_20270101_133521_1.mp4", "t": 0.6, "crop_y": 160, "raw": "raw-B-0.6s.png"},
    # (vision QA 13:47) D@1.5s showed a square cushion, not the crescent moon pillow; switched the
    # closing card to A@2.4s (clear crescent silhouette + phone + lamp). Crop bottom-aligned and
    # a stronger top scrim so the headline stays readable over the bright cream knit.
    {"out": "06-closing.jpg", "page": "05", "tag": "A", "clip": "video_20270101_133331_1.mp4", "t": 2.4, "crop_y": 480, "raw": "raw-A-2.4s.png", "scrim": [780, 248]},
]


def semantic_lines(text, font, maxw=918):
    """Wrap a footer at '·' separator boundaries (never mid-phrase)."""
    if RL.tw(text, font) <= maxw:
        return [text]
    parts = [p.strip() for p in text.split("·") if p.strip()]
    lines, cur = [], ""
    for p in parts:
        cand = (cur + " · " + p) if cur else p
        if RL.tw(cand, font) <= maxw:
            cur = cand
        else:
            if cur:
                lines.append(cur)
                cur = "· " + p
            else:
                cur = p
    if cur:
        lines.append(cur)
    return lines


def fit_font(text, maxw, start=21, min_size=12):
    """Shrink a single line until it fits maxw (contact-sheet header/footer)."""
    size = start
    while size > min_size:
        f = RL.fnt(RL.FONT_SANS, size)
        if RL.tw(text, f) <= maxw:
            return f
        size -= 1
    return RL.fnt(RL.FONT_SANS, min_size)


def draw_footer(im, footer, y_bottom=1392):
    """Footer with semantic wrapping (the v5 QA 13:46 vision pass flagged the mid-phrase break
    '…视频 / 抽帧…' on card 05). Same styling as render_layout.draw_footer."""
    d = ImageDraw.Draw(im)
    f = RL.fnt(RL.FONT_SANS, 27)
    lines = semantic_lines(footer, f, 918)
    if len(lines) > 2:
        f = RL.fnt(RL.FONT_SANS, 24)
        lines = semantic_lines(footer, f, 918)
    lh = 38
    y = y_bottom - lh * len(lines)
    d.line([(RL.M, y - 20), (RL.W - RL.M, y - 20)], fill=(*RL.GOLD_SOFT, 90), width=2)
    for i, ln in enumerate(lines):
        wln = RL.tw(ln, f)
        d.text(((RL.W - wln) / 2, y + i * lh), ln, font=f, fill=(*RL.CREAM_DIM, 238))
    return lines


def main():
    with open(POST, encoding="utf-8") as fh:
        post = json.load(fh)
    clips = load_clip_manifest()
    subs = post["subtitles"]
    os.makedirs(IMG_DIR, exist_ok=True)
    os.makedirs(LAYOUT, exist_ok=True)
    out_cards = []

    for i, c in enumerate(CARDS):
        raw_path = os.path.join(FRAMES, c["raw"])
        raw = Image.open(raw_path).convert("RGB")
        rw, rh = raw.size
        ch = int(round(rw * 4 / 3))  # 1440 for 1080-wide, 960 for 720-wide
        y0 = c["crop_y"]
        assert 0 <= y0 and y0 + ch <= rh, (c["out"], rw, rh, ch, y0)
        crop = raw.crop((0, y0, rw, y0 + ch)).resize((W, H), Image.Resampling.LANCZOS)
        # gentle grade: lift the night slightly, keep lamps warm
        crop = ImageEnhance.Brightness(crop).enhance(1.06)
        crop = ImageEnhance.Contrast(crop).enhance(1.03)
        canvas = crop.convert("RGBA")
        scrim = c.get("scrim", [650, 236])
        RL.top_scrim(canvas, scrim[0], scrim[1])
        RL.bottom_scrim(canvas, 270, 200)
        if c["page"] == "cover":
            parts = post["cover_copy"].split("\n")
            rendered = parts
            parts_used = RL.cover_text(canvas, parts)
            extra = {"headline_split": parts_used}
            foot_font = RL.fnt(RL.FONT_SANS, 27)
            extra["footer_rendered_lines"] = semantic_lines(parts[2], foot_font, 918)
        else:
            sub = subs[i - 1]
            parts = sub.split("\n")
            rendered = parts
            if len(parts) == 2:
                mids = []
                footer = parts[1]
            else:
                mids = [parts[1]]
                footer = parts[2]
            num, head = parts[0].split("｜", 1)
            RL.header_text(canvas, num, head, mids)
            footer_lines = draw_footer(canvas, footer)
            extra = {"footer_rendered_lines": footer_lines}
        out_path = os.path.join(IMG_DIR, c["out"])
        canvas.convert("RGB").save(out_path, "JPEG", quality=93, subsampling=0, optimize=True)
        clip = clips[c["clip"]]
        entry = {
            "file": f"deliverables/v5/T2/images/{c['out']}", "page": c["page"],
            "width": W, "height": H, "bytes": os.path.getsize(out_path), "sha256": sha(out_path),
            "rendered_lines": rendered, **extra,
            "top_scrim": {"height": scrim[0], "max_alpha": scrim[1]},
            "frame": {
                "raw_frame": f"evidence/v5/T2/generated/frames/{c['raw']}",
                "raw_size": [rw, rh], "raw_sha256": sha(raw_path), "frame_time_s": c["t"],
                "extract_cmd": f"ffmpeg -y -v error -ss {c['t']} -i evidence/v5/T2/generated/clips/{c['clip']} -frames:v 1 evidence/v5/T2/generated/frames/{c['raw']}",
                "crop_box_in_raw": [0, y0, rw, y0 + ch], "scaled_to": [W, H],
            },
            "source_clip": {
                "file": f"evidence/v5/T2/generated/clips/{c['clip']}", "sha256": sha(os.path.join(CLIPS, c["clip"])),
                "bytes": os.path.getsize(os.path.join(CLIPS, c["clip"])),
                "task_id": clip["taskId"], "request_id": clip["requestId"], "model": clip["model"],
                "resolution": clip["resolution"], "ratio": clip["ratio"], "duration_s": clip["duration"],
                "created_at": clip["createdAt"], "prompt": clip["prompt"],
            },
        }
        out_cards.append(entry)
        print("composed", c["out"], entry["bytes"], "raw", c["raw"], "crop_y", y0)

    # ------------------------------------------------------------------ contact sheet
    cols, rows = 3, 2
    cw, chh = 480, 640
    gap, margin = 34, 44
    header_h, label_h, footer_h = 156, 50, 86
    sheet_w = margin * 2 + cols * cw + (cols - 1) * gap
    sheet_h = header_h + rows * chh + (rows - 1) * gap + rows * label_h + footer_h + 24
    sheet = Image.new("RGB", (sheet_w, sheet_h), (10, 16, 31))
    sd = ImageDraw.Draw(sheet)
    sd.text((margin, 32), "ArmyWan-OS v5 · T2 图文种草", font=RL.fnt(RL.FONT_SERIF, 54), fill=RL.CREAM)
    sub = "画面：qwen_video_generate · happywan · 3 秒 9:16 视频抽帧 + 本地排版叠加文字 · AI 生成画面（非实拍）· 示例草稿未发布 · 合规预检 PASS（0 BLOCK）"
    sd.text((margin, 102), sub, font=fit_font(sub, sheet_w - 2 * margin, 21), fill=(210, 200, 184))
    labels = [
        "封面｜睡前关机仪式",
        "01｜手机放远一点，开勿扰",
        "02｜抱起这只“月亮”",
        "03｜针织外套，可拆洗〔假设H3〕",
        "04｜关大灯，留一盏小夜灯",
        "05｜今晚，给自己一个“关机”理由",
    ]
    for i in range(6):
        r, c = divmod(i, cols)
        x = margin + c * (cw + gap)
        y = header_h + r * (chh + label_h + gap)
        thumb = Image.open(os.path.join(IMG_DIR, CARDS[i]["out"])).convert("RGB").resize((cw, chh), Image.Resampling.LANCZOS)
        sheet.paste(thumb, (x, y))
        sd = ImageDraw.Draw(sheet)
        sd.rectangle([x, y, x + cw - 1, y + chh - 1], outline=(70, 80, 110), width=2)
        sd.text((x + 4, y + chh + 12), labels[i], font=RL.fnt(RL.FONT_SANS, 22), fill=(232, 223, 208))
    fy = sheet_h - footer_h + 8
    sd.line([(margin, fy - 10), (sheet_w - margin, fy - 10)], fill=(80, 72, 58), width=2)
    foot_text = "示例草稿 · 产品信息为假设（H1–H4）· 创始人验收 PENDING · 画面 = qwen_video_generate 抽帧（AI 生成，非 qwen_image_generate 输出）· 详见 deliverables/v5/T2/layout/preview.html"
    sd.text((margin, fy), foot_text, font=fit_font(foot_text, sheet_w - 2 * margin, 20), fill=(196, 170, 120))
    sheet_path = os.path.join(LAYOUT, "contact-sheet.png")
    sheet.save(sheet_path, "PNG", optimize=True)
    print("wrote contact-sheet.png", os.path.getsize(sheet_path), sheet.size)

    manifest = {
        "schema": "armywan.t2.images-manifest.v2",
        "generated_at": iso_now(),
        "generator": "qwen_video_generate (happywan) frames via ffmpeg + local Pillow typography overlay (evidence/v5/T2/scripts/compose_cards_from_frames.py)",
        "is_qwen_image_generate_output": False,
        "is_qwen_video_generate_frame": True,
        "is_photograph": False,
        "ai_generated_scene": True,
        "image_model_403": "evidence/v5/T2/image-generation-attempts.json",
        "disclosure": "AI 生成画面（示例草稿）· 产品信息为假设 · 视频抽帧·非实拍",
        "post_source": "deliverables/v5/T2/copy/post.json",
        "cards": out_cards,
        "contact_sheet": {
            "file": "deliverables/v5/T2/layout/contact-sheet.png",
            "width": sheet_w, "height": sheet_h, "bytes": os.path.getsize(sheet_path), "sha256": sha(sheet_path),
        },
        "superseded_illustrations": "evidence/v5/T2/archive/v2-local-illustrations/ (Pillow illustrations used after image-model 403 and before the lead-directed video-frame pivot; no longer referenced by deliverables)",
        "text_integrity": {
            "rule": "Every rendered string comes from post.json cover_copy / subtitles (the exact strings passed to compliance preflight); only line breaks and the ｜ separator were used as layout devices.",
            "normalization": "strip whitespace and '｜' from both sides before compare",
        },
    }
    with open(os.path.join(EVID, "images-manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print("manifest written")


if __name__ == "__main__":
    main()
