#!/usr/bin/env python3
"""T2 图文种草 — local programmatic 3:4 editorial placeholder illustrations (no qwen output).

Draws 6 cards (cover + 5 inner pages) from the compliance-checked post.json strings only,
then a 3x2 contact sheet. All image text is taken from post.json fields (title/cover_copy/
subtitles) so what is drawn is exactly what the compliance preflight checked.

This is the free local fallback after qwen_image_generate returned HTTP 403 for all 5 models.
It is NOT a photograph and NOT a qwen image-generate output; the copy says so explicitly.
"""
import hashlib
import json
import math
import os
import random
import sys
from datetime import datetime, timezone, timedelta

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = r"E:/ArmyWan"
POST_PATH = os.path.join(ROOT, "deliverables/v5/T2/copy/post.json")
OUT_IMG = os.path.join(ROOT, "deliverables/v5/T2/images")
OUT_LAYOUT = os.path.join(ROOT, "deliverables/v5/T2/layout")
EVID = os.path.join(ROOT, "evidence/v5/T2")
W, H = 1080, 1440
M = 84

FONT_SERIF = r"C:/Windows/Fonts/STZHONGS.TTF"
FONT_SANS = r"C:/Windows/Fonts/msyh.ttc"
FONT_SANS_B = r"C:/Windows/Fonts/msyhbd.ttc"
FONT_NUM = r"C:/Windows/Fonts/georgia.ttf"

CREAM = (246, 238, 224)
CREAM_DIM = (226, 218, 205)
GOLD = (218, 180, 116)
GOLD_SOFT = (196, 160, 104)

_DUMMY = ImageDraw.Draw(Image.new("RGBA", (8, 8)))


def now_iso():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")


def fnt(path, size):
    return ImageFont.truetype(path, size)


def tw(text, font):
    return _DUMMY.textlength(text, font=font)


def fit(text, path, start, max_width, min_size=30):
    size = start
    while size > min_size:
        f = fnt(path, size)
        if tw(text, f) <= max_width:
            return f, size
        size -= 2
    return fnt(path, min_size), min_size


def wrap(text, font, max_width):
    """Character-wise wrap for CJK; keeps closing punctuation off line starts."""
    no_start = set("，。、；：？！）》””’·…")
    lines, cur = [], ""
    for ch in text:
        if not cur or tw(cur + ch, font) <= max_width:
            cur += ch
        elif ch in no_start and len(cur) > 1:
            cur += ch
            lines.append(cur)
            cur = ""
        else:
            lines.append(cur)
            cur = ch
    if cur:
        lines.append(cur)
    return lines


def bg(glows, seed=0, star_count=64):
    yy = np.linspace(0, 1, H, dtype=np.float32)[:, None, None]
    top = np.array([9, 14, 30], dtype=np.float32)[None, None, :]
    bot = np.array([23, 31, 56], dtype=np.float32)[None, None, :]
    arr = np.repeat(top * (1 - yy) + bot * yy, W, axis=1)
    ygrid, xgrid = np.mgrid[0:H, 0:W].astype(np.float32)
    for (cx, cy, rx, ry, color, strength) in glows:
        d = ((xgrid - cx) / rx) ** 2 + ((ygrid - cy) / ry) ** 2
        a = (np.exp(-2.0 * d) * strength)[..., None]
        col = np.array(color, dtype=np.float32)[None, None, :]
        arr = arr * (1 - a) + col * a
    im = Image.fromarray(np.clip(arr + 0.5, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    rnd = random.Random(1000 + seed)
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    for _ in range(star_count):
        x = rnd.randint(10, W - 10)
        y = rnd.randint(10, int(H * 0.72))
        r = rnd.choice([1, 1, 1, 2, 2, 2, 3])
        a = rnd.randint(40, 140)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(246, 238, 224, a))
    im.alpha_composite(ov)
    rgb = np.asarray(im.convert("RGB")).astype(np.float32)
    noise = np.random.default_rng(seed + 7).normal(0, 2.0, (H, W, 1))
    im = Image.fromarray(np.clip(rgb + noise, 0, 255).astype(np.uint8), "RGB").convert("RGBA")
    return im


def crescent(im, x, y, s, color=(244, 233, 210, 255), angle=0.0):
    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    md.ellipse([0, 0, s - 1, s - 1], fill=255)
    md.ellipse([int(s * 0.32), int(-s * 0.10), int(s * 1.10), int(s * 0.90)], fill=0)
    col = Image.new("RGBA", (s, s), color)
    col.putalpha(mask)
    if angle:
        col = col.rotate(angle, resample=Image.Resampling.BICUBIC, expand=False)
    im.alpha_composite(col, (int(x), int(y)))


def vgrad_round(w, h, r, c_top, c_bot):
    yy = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
    arr = np.array(c_top, dtype=np.float32)[None, None, :] * (1 - yy) + np.array(c_bot, dtype=np.float32)[None, None, :] * yy
    arr = np.repeat(arr, w, axis=1).astype(np.uint8)
    im = Image.fromarray(arr, "RGB").convert("RGBA")
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    im.putalpha(mask)
    return im


def shadow(im, box, radius, blur=28, alpha=135, offset=(0, 22)):
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(sh)
    d.rounded_rectangle([box[0] + offset[0], box[1] + offset[1], box[2] + offset[0], box[3] + offset[1]], radius=radius, fill=(0, 0, 0, alpha))
    im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(blur)))


def knit_texture(w, h, radius, cols=18, rows=14, alpha=70, width=3):
    tex = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    td = ImageDraw.Draw(tex)
    stepx = w / cols
    stepy = h / rows
    for j in range(rows + 1):
        for i in range(cols + 1):
            cx = i * stepx + (stepx / 2 if j % 2 else 0)
            cy = j * stepy
            td.line([(cx - stepx * 0.30, cy), (cx, cy + stepy * 0.42)], fill=(104, 84, 60, alpha), width=width)
            td.line([(cx, cy + stepy * 0.42), (cx + stepx * 0.30, cy)], fill=(104, 84, 60, alpha), width=width)
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
    tex.putalpha(ImageChops.multiply(tex.getchannel("A"), mask))
    return tex


def pillow(w, h, radius_frac=0.24, cols=18, rows=12, alpha=70):
    r = int(min(w, h) * radius_frac)
    layer = vgrad_round(w, h, r, (240, 229, 209), (206, 189, 164))
    layer.alpha_composite(knit_texture(w, h, r, cols=cols, rows=rows, alpha=alpha, width=max(2, w // 190)))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([5, 5, w - 6, h - 6], radius=r, outline=(255, 249, 236, 110), width=3)
    # soft highlight band near the top edge
    hl = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(hl).ellipse([int(w * 0.05), int(-h * 0.30), int(w * 0.80), int(h * 0.35)], fill=(255, 250, 240, 34))
    layer.alpha_composite(hl)
    return layer, r


def place_rot(im, layer, cx, cy, angle=0.0):
    if angle:
        layer = layer.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    lw, lh = layer.size
    im.alpha_composite(layer, (int(cx - lw / 2), int(cy - lh / 2)))
    return lw, lh


def top_scrim(im, h=430, max_alpha=150):
    y = np.arange(H, dtype=np.float32)[:, None]
    a = np.clip(1 - y / h, 0, 1) ** 1.25 * max_alpha
    ov = np.zeros((H, W, 4), dtype=np.uint8)
    ov[..., 3] = np.repeat(a.astype(np.uint8), W, axis=1)
    im.alpha_composite(Image.fromarray(ov, "RGBA"))


def bottom_scrim(im, h=230, max_alpha=150):
    y = np.arange(H, dtype=np.float32)[:, None]
    a = np.clip((y - (H - h)) / h, 0, 1) ** 1.2 * max_alpha
    ov = np.zeros((H, W, 4), dtype=np.uint8)
    ov[..., 3] = np.repeat(a.astype(np.uint8), W, axis=1)
    im.alpha_composite(Image.fromarray(ov, "RGBA"))


def draw_footer(im, footer, y_bottom=1392):
    d = ImageDraw.Draw(im)
    f = fnt(FONT_SANS, 27)
    lines = wrap(footer, f, 918)
    if len(lines) > 2:
        f = fnt(FONT_SANS, 24)
        lines = wrap(footer, f, 918)
    lh = 38
    y = y_bottom - lh * len(lines)
    d.line([(M, y - 20), (W - M, y - 20)], fill=(*GOLD_SOFT, 90), width=2)
    for i, ln in enumerate(lines):
        wln = tw(ln, f)
        d.text(((W - wln) / 2, y + i * lh), ln, font=f, fill=(*CREAM_DIM, 238))


def header_text(im, num, head, mids, top=84):
    d = ImageDraw.Draw(im)
    # number + rule
    fn = fnt(FONT_NUM, 52)
    d.text((M, top), num, font=fn, fill=GOLD)
    wn = tw(num, fn)
    d.line([(M + wn + 22, top + 34), (M + wn + 92, top + 34)], fill=GOLD, width=3)
    # headline
    fh, hs = fit(head, FONT_SERIF, 84, W - 2 * M)
    y = top + 86
    d.text((M + 3, y + 3), head, font=fh, fill=(4, 8, 18, 200))
    d.text((M, y), head, font=fh, fill=CREAM)
    y += hs + 30
    for m in mids:
        fm, ms = fit(m, FONT_SANS, 46, W - 2 * M)
        d.text((M + 2, y + 2), m, font=fm, fill=(4, 8, 18, 180))
        d.text((M, y), m, font=fm, fill=(235, 227, 214))
        y += ms + 14
    return y


def cover_text(im, cover_lines):
    d = ImageDraw.Draw(im)
    small, headline, footer = cover_lines[0], cover_lines[1], cover_lines[2]
    f_small = fnt(FONT_SANS, 42)
    d.text((M, 88), small, font=f_small, fill=GOLD)
    d.line([(M + tw(small, f_small) + 24, 112), (M + tw(small, f_small) + 24 + 70, 112)], fill=GOLD, width=3)
    # split headline at the Chinese comma so the second phrase can be huge
    idx = headline.find("，")
    if idx == -1:
        parts = [headline]
    else:
        parts = [headline[: idx + 1], headline[idx + 1 :]]
    y = 184
    for i, part in enumerate(parts):
        fh, hs = fit(part, FONT_SERIF, 96 if i == 0 else 128, W - 2 * M)
        d.text((M + 4, y + 4), part, font=fh, fill=(4, 8, 18, 220))
        d.text((M, y), part, font=fh, fill=CREAM)
        y += hs + 14
    draw_footer(im, footer)
    return parts


# --------------------------------------------------------------------------- slides

def slide_cover(post):
    im = bg([(760, 930, 520, 420, (232, 176, 102), 0.38), (300, 1180, 420, 300, (90, 74, 110), 0.30)], seed=1)
    im.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, 0)))
    # moon peeking behind pillow
    crescent(im, 760, 470, 250, (238, 224, 194, 235), angle=12)
    # pillow
    layer, r = pillow(760, 500, cols=17, rows=12, alpha=80)
    shadow(im, [155, 700, 905, 1215], 110, blur=34, alpha=150)
    lw, lh = place_rot(im, layer, 540, 930, angle=-5)
    # brass crescent charm hanging from the right corner
    d = ImageDraw.Draw(im)
    d.line([(802, 1065), (830, 1128)], fill=(*GOLD, 230), width=4)
    d.ellipse([820, 1118, 842, 1140], outline=(*GOLD, 255), width=4)
    crescent(im, 786, 1120, 80, (*GOLD, 255), angle=-18)
    top_scrim(im, 470, 140)
    bottom_scrim(im, 190, 120)
    parts = cover_text(im, post["cover_copy"].split("\n"))
    return im.convert("RGB"), {"type": "cover", "rendered_lines": post["cover_copy"].split("\n"), "headline_split": parts}


def slide_phone(post, sub, num):
    im = bg([(850, 1010, 430, 400, (238, 182, 108), 0.52), (180, 1080, 360, 300, (56, 66, 116), 0.40)], seed=2)
    # nightstand surface
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([-140, 1120, W + 140, H + 160], radius=80, fill=(42, 31, 26, 255))
    d.line([(-50, 1124), (W + 50, 1124)], fill=(148, 108, 72, 100), width=4)
    d.rounded_rectangle([-140, 1150, W + 140, H + 160], radius=60, fill=(30, 24, 22, 255))
    # soft phone shadow
    shadow(im, [360, 640, 720, 1230], 70, blur=40, alpha=180, offset=(12, 26))

    layer = vgrad_round(360, 600, 56, (42, 47, 64), (20, 23, 36))
    p = ImageDraw.Draw(layer)
    p.rounded_rectangle([8, 8, 351, 591], radius=50, outline=(112, 120, 142, 130), width=3)
    p.rounded_rectangle([34, 34, 156, 156], radius=30, fill=(14, 16, 26, 255), outline=(88, 95, 114, 170), width=2)
    p.ellipse([54, 54, 96, 96], fill=(8, 10, 18, 255), outline=(70, 77, 96, 255), width=3)
    p.ellipse([54, 104, 96, 146], fill=(8, 10, 18, 255), outline=(70, 77, 96, 255), width=3)
    p.ellipse([108, 80, 130, 102], fill=(242, 222, 172, 140))
    # (vision QA 13:30) removed a translucent highlight stripe that read as a dark band on the
    # face-down phone back: ImageDraw on RGBA replaces alpha, so a low-alpha direct line cut a hole.
    place_rot(im, layer, 520, 880, angle=-8)

    # a soft "do not disturb" moon badge floating above the phone
    badge = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge)
    bd.ellipse([720, 520, 880, 680], fill=(246, 238, 224, 22), outline=(*GOLD, 150), width=3)
    im.alpha_composite(badge)
    crescent(im, 758, 552, 86, (*GOLD, 240), angle=-14)

    top_scrim(im, 430, 150)
    bottom_scrim(im, 190, 110)
    parts = sub.split("\n")
    head = parts[0].split("｜", 1)[1]
    header_text(im, num, head, [parts[1]])
    draw_footer(im, parts[2])
    return im.convert("RGB"), {"type": "inner", "rendered_lines": parts}


def slide_hero(post, sub, num):
    im = bg([(540, 880, 560, 480, (240, 190, 120), 0.50), (900, 520, 380, 340, (120, 106, 150), 0.35)], seed=3)
    crescent(im, 720, 420, 230, (244, 233, 210, 225), angle=14)
    layer, r = pillow(800, 520, cols=17, rows=13, alpha=85)
    shadow(im, [140, 690, 940, 1220], 115, blur=36, alpha=160)
    place_rot(im, layer, 540, 930, angle=-3)
    d = ImageDraw.Draw(im)
    d.line([(870, 1010), (888, 1082)], fill=(*GOLD, 235), width=4)
    d.ellipse([878, 1072, 900, 1094], outline=(*GOLD, 255), width=4)
    crescent(im, 850, 1080, 84, (*GOLD, 255), angle=-16)
    top_scrim(im, 430, 150)
    bottom_scrim(im, 190, 110)
    parts = sub.split("\n")
    head = parts[0].split("｜", 1)[1]
    header_text(im, num, head, [parts[1]])
    draw_footer(im, parts[2])
    return im.convert("RGB"), {"type": "inner", "rendered_lines": parts}


def slide_knit(post, sub, num):
    im = bg([(240, 900, 440, 460, (226, 172, 104), 0.35), (860, 1180, 420, 360, (86, 72, 110), 0.30)], seed=4)
    sw = 720
    sx, sy = (W - sw) // 2, 545
    shadow(im, [sx, sy, sx + sw, sy + sw], 48, blur=32, alpha=165)
    layer = vgrad_round(sw, sw, 46, (238, 226, 204), (198, 180, 154))
    layer.alpha_composite(knit_texture(sw, sw, 46, cols=11, rows=10, alpha=100, width=7))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([5, 5, sw - 6, sw - 6], radius=46, outline=(255, 249, 236, 110), width=3)
    # two fabric edges around the zipper
    cx = sw // 2
    edge_ov = Image.new("RGBA", (sw, sw), (0, 0, 0, 0))
    ed = ImageDraw.Draw(edge_ov)
    ed.rectangle([cx - 34, 40, cx + 34, sw - 40], fill=(58, 46, 40, 60))
    layer.alpha_composite(edge_ov)
    # zipper teeth
    d = ImageDraw.Draw(layer)
    for ty in range(80, sw - 90, 22):
        d.rounded_rectangle([cx - 15, ty, cx + 15, ty + 12], radius=4, fill=(*GOLD, 255))
    d.line([(cx, 52), (cx, sw - 60)], fill=(72, 54, 40, 120), width=3)
    # pull tab + ring
    d.rounded_rectangle([cx - 26, 128, cx + 26, 236], radius=13, fill=(*GOLD, 255))
    d.rounded_rectangle([cx - 11, 144, cx + 11, 172], radius=5, fill=(94, 72, 48, 255))
    d.ellipse([cx - 22, 240, cx + 22, 284], outline=(*GOLD, 255), width=7)
    im.alpha_composite(layer, (sx, sy))
    top_scrim(im, 430, 150)
    bottom_scrim(im, 190, 110)
    parts = sub.split("\n")
    head = parts[0].split("｜", 1)[1]
    header_text(im, num, head, [parts[1]])
    draw_footer(im, parts[2])
    return im.convert("RGB"), {"type": "inner", "rendered_lines": parts}


def slide_lamp(post, sub, num):
    im = bg([(390, 930, 470, 460, (248, 196, 120), 0.62), (850, 900, 360, 360, (92, 88, 140), 0.28)], seed=5)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([-140, 1140, W + 140, H + 160], radius=80, fill=(40, 30, 26, 255))
    d.line([(-50, 1144), (W + 50, 1144)], fill=(148, 108, 72, 110), width=4)
    # warm light cone from the lamp shade
    cone = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(cone).polygon([(230, 1000), (570, 1000), (760, 1290), (60, 1290)], fill=(250, 206, 140, 34))
    im.alpha_composite(cone.filter(ImageFilter.GaussianBlur(14)))
    d = ImageDraw.Draw(im)
    # shade (trapezoid) with warm fill, subtle inner top
    shade = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade)
    sd.polygon([(330, 720), (480, 720), (575, 1010), (235, 1010)], fill=(244, 214, 166, 248))
    sd.polygon([(330, 720), (480, 720), (500, 780), (310, 780)], fill=(255, 240, 208, 150))
    sd.line([(330, 720), (480, 720)], fill=(120, 92, 62, 255), width=6)
    im.alpha_composite(shade.filter(ImageFilter.GaussianBlur(2)))
    d = ImageDraw.Draw(im)
    # stem and base
    d.rounded_rectangle([386, 1008, 424, 1135], radius=14, fill=(168, 134, 90, 255))
    d.ellipse([300, 1112, 510, 1186], fill=(86, 66, 52, 255))
    d.ellipse([330, 1120, 480, 1170], fill=(116, 90, 68, 255))
    # tiny warm night-light dots / sparkle
    for (x, y, s) in [(720, 760, 5), (760, 820, 3), (690, 850, 3), (820, 700, 4), (640, 690, 3)]:
        d.ellipse([x - s, y - s, x + s, y + s], fill=(250, 220, 160, 190))
    top_scrim(im, 430, 150)
    bottom_scrim(im, 190, 110)
    parts = sub.split("\n")
    head = parts[0].split("｜", 1)[1]
    header_text(im, num, head, [parts[1]])
    draw_footer(im, parts[2])
    return im.convert("RGB"), {"type": "inner", "rendered_lines": parts}


def slide_window(post, sub, num):
    im = bg([(540, 900, 560, 420, (242, 196, 128), 0.40), (260, 1050, 380, 360, (86, 84, 140), 0.30)], seed=6)
    d = ImageDraw.Draw(im)
    # window outer frame
    d.rounded_rectangle([242, 400, 838, 1008], radius=22, fill=(52, 42, 38, 255))
    d.rounded_rectangle([266, 424, 814, 984], radius=8, fill=(8, 12, 28, 255))
    # stars inside the window
    rnd = random.Random(77)
    for _ in range(46):
        x, y = rnd.randint(280, 800), rnd.randint(440, 960)
        r = rnd.choice([1, 1, 2, 2, 3])
        a = rnd.randint(60, 180)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(246, 238, 224, a))
    # moon inside window
    crescent(im, 610, 500, 150, (244, 233, 210, 250), angle=16)
    # mullions
    d = ImageDraw.Draw(im)
    d.rectangle([528, 424, 552, 984], fill=(52, 42, 38, 255))
    d.rectangle([266, 692, 814, 712], fill=(52, 42, 38, 255))
    # windowsill
    d.rounded_rectangle([170, 1002, 910, 1062], radius=16, fill=(64, 51, 43, 255))
    d.line([(190, 1004), (890, 1004)], fill=(170, 130, 88, 120), width=3)
    # bed foreground with a pillow resting on it
    d.rounded_rectangle([-140, 1170, W + 140, H + 200], radius=90, fill=(27, 27, 45, 255))
    d.line([(-60, 1172), (W + 60, 1172)], fill=(120, 108, 140, 80), width=4)
    layer, r = pillow(520, 330, cols=14, rows=9, alpha=80)
    shadow(im, [270, 1010, 790, 1350], 80, blur=30, alpha=120)
    place_rot(im, layer, 540, 1150, angle=-4)
    crescent(im, 660, 1088, 62, (*GOLD, 250), angle=-14)
    top_scrim(im, 430, 150)
    bottom_scrim(im, 190, 140)
    parts = sub.split("\n")
    head = parts[0].split("｜", 1)[1]
    header_text(im, num, head, [])
    draw_footer(im, parts[1])
    return im.convert("RGB"), {"type": "inner", "rendered_lines": parts}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    os.makedirs(OUT_IMG, exist_ok=True)
    os.makedirs(OUT_LAYOUT, exist_ok=True)
    with open(POST_PATH, encoding="utf-8") as fh:
        post = json.load(fh)
    subs = post["subtitles"]
    files = ["01-cover.jpg", "02-phone.jpg", "03-hero.jpg", "04-knit.jpg", "05-lamp.jpg", "06-window.jpg"]
    builders = [
        ("cover", lambda: slide_cover(post)),
        ("01", lambda: slide_phone(post, subs[0], "01")),
        ("02", lambda: slide_hero(post, subs[1], "02")),
        ("03", lambda: slide_knit(post, subs[2], "03")),
        ("04", lambda: slide_lamp(post, subs[3], "04")),
        ("05", lambda: slide_window(post, subs[4], "05")),
    ]
    out_entries = []
    for fname, (key, fn) in zip(files, builders):
        im, meta = fn()
        assert im.size == (W, H), im.size
        path = os.path.join(OUT_IMG, fname)
        im.save(path, "JPEG", quality=93, subsampling=0, optimize=True)
        out_entries.append({
            "file": f"deliverables/v5/T2/images/{fname}", "page": key, "width": W, "height": H,
            "bytes": os.path.getsize(path), "sha256": sha256_file(path), **meta,
        })
        print("wrote", fname, os.path.getsize(path))

    # ---------------------------------------------------------------- contact sheet (3x2)
    cols, rows = 3, 2
    cw, ch = 480, 640
    gap, margin = 34, 44
    header_h, label_h, footer_h = 152, 50, 84
    sheet_w = margin * 2 + cols * cw + (cols - 1) * gap
    sheet_h = header_h + rows * ch + (rows - 1) * gap + rows * label_h + footer_h + 24
    sheet = Image.new("RGB", (sheet_w, sheet_h), (10, 16, 31))
    sd = ImageDraw.Draw(sheet)
    sd.text((margin, 34), "ArmyWan-OS v5 · T2 图文种草", font=fnt(FONT_SERIF, 54), fill=CREAM)
    sd.text((margin, 104), "6 图版式预览 · 程序化示意插画（非实拍、非 qwen 输出）· 示例草稿未发布 · 合规预检 PASS（0 BLOCK）",
            font=fnt(FONT_SANS, 23), fill=(210, 200, 184))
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
        y = header_h + r * (ch + label_h + gap)
        thumb = Image.open(os.path.join(OUT_IMG, files[i])).convert("RGB").resize((cw, ch), Image.Resampling.LANCZOS)
        sheet.paste(thumb, (x, y))
        sd = ImageDraw.Draw(sheet)
        sd.rectangle([x, y, x + cw - 1, y + ch - 1], outline=(70, 80, 110), width=2)
        sd.text((x + 4, y + ch + 12), labels[i], font=fnt(FONT_SANS, 22), fill=(232, 223, 208))
    fy = sheet_h - footer_h + 8
    sd.line([(margin, fy - 10), (sheet_w - margin, fy - 10)], fill=(80, 72, 58), width=2)
    sd.text((margin, fy), "示例草稿 · 产品信息为假设（H1–H4）· 创始人验收 PENDING · 详见 deliverables/v5/T2/layout/preview.html",
            font=fnt(FONT_SANS, 22), fill=(196, 170, 120))
    sheet_path = os.path.join(OUT_LAYOUT, "contact-sheet.png")
    sheet.save(sheet_path, "PNG", optimize=True)
    print("wrote contact-sheet.png", os.path.getsize(sheet_path), sheet.size)

    manifest = {
        "schema": "armywan.t2.images-manifest.v1",
        "generated_at": now_iso(),
        "generator": "local Pillow/numpy programmatic layout illustrations (evidence/v5/T2/scripts/render_layout.py)",
        "is_qwen_output": False,
        "is_photograph": False,
        "why_not_qwen": "qwen_image_generate returned HTTP 403 API-Key restrictions for all 5 allowed models (see image-generation-attempts.json)",
        "disclosure": "AI 生成（示例草稿）· 产品信息为假设 · 示意插画（非实拍）",
        "post_source": "deliverables/v5/T2/copy/post.json",
        "images": out_entries,
        "contact_sheet": {
            "file": "deliverables/v5/T2/layout/contact-sheet.png",
            "width": sheet_w, "height": sheet_h, "bytes": os.path.getsize(sheet_path), "sha256": sha256_file(sheet_path),
        },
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
