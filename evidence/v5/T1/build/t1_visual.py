#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""T1 15s product short film — deterministic frame composer (Pillow + numpy).

Usage:
  python t1_visual.py --stills 1.0,3.4,5.2,7.8,10.6,12.6,13.9,14.9
  python t1_visual.py --video E:/.../T1_video_only.mp4
  python t1_visual.py --cover E:/.../02_cover.png

All title / subtitle / chart layers are drawn here; the four AI-generated
footage clips were produced by qwen video (happywan) and are trimmed with
ffmpeg.  Values shown in the chart are explicitly labelled hypothetical.
"""
import argparse
import os
import subprocess
import sys
import math
import json

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 1080, 1920, 24

# ---------------------------------------------------------------- paths
HERE = os.path.dirname(os.path.abspath(__file__))
T1_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(HERE))))  # E:/ArmyWan
DELIV = os.path.join(T1_ROOT, "deliverables", "v5", "T1")
CLIPS = os.path.join(DELIV, "assets", "clips")
EVID = os.path.join(T1_ROOT, "evidence", "v5", "T1")
FFMPEG = os.path.expandvars(r"%USERPROFILE%\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin\ffmpeg.exe")
if not os.path.exists(FFMPEG):
    FFMPEG = "ffmpeg"

SERIF = "C:/Windows/Fonts/NotoSerifSC-VF.ttf"
SANS = "C:/Windows/Fonts/NotoSansSC-VF.ttf"

# ---------------------------------------------------------------- palette
CREAM = (247, 238, 222)
CREAM_SOFT = (236, 224, 204)
AMBER = (245, 185, 110)
AMBER_LT = (255, 206, 140)
AMBER_DEEP = (178, 108, 42)
INK = (30, 28, 32)
WHITE = (255, 250, 240)
DARK = (6, 10, 18)

# ---------------------------------------------------------------- shots
# global timeline (seconds) — must match narration + SRT + plan
SHOT_DUR = [2.50, 2.00, 2.25, 2.50, 2.75, 3.00]
SHOT_N = [int(round(d * FPS)) for d in SHOT_DUR]  # 60,48,54,60,66,72
SHOT_START = [0.0]
for _d in SHOT_DUR[:-1]:
    SHOT_START.append(SHOT_START[-1] + _d)
TOTAL_FRAMES = sum(SHOT_N)  # 360
assert TOTAL_FRAMES == 360
SHOT_INFO = [
    dict(id="S1", card="brand-ink-open", clip="video_20270101_132535_1.mp4", trim=0.35, kind="clip"),
    dict(id="S2", card="spotlight-hero-card", clip="video_20270101_132828_1.mp4", trim=1.25, kind="clip"),
    dict(id="S3", card="paper-title-card", clip=None, trim=0.0, kind="paper"),
    dict(id="S4", card="type-and-filter", clip="video_20270101_132848_1.mp4", trim=0.60, kind="clip"),
    dict(id="S5", card="chart-live-moves", clip=None, trim=0.0, kind="chart"),
    dict(id="S6", card="outro-group-photo-launch", clip="video_20270101_132820_1.mp4", trim=2.04, kind="clip"),
]

# narration: edge-tts zh-CN-XiaoxiaoNeural, rate +16%; trimmed clip windows
VO_TEXT = [
    "零点四十七，手机还亮着。",
    "月光睡眠抱枕。",
    "把手机放远，抱一会儿。",
    "先放下手机，再抱抱它。",
    "别让屏幕，替你决定几点睡。",
    "今晚，把手机放远一点。",
]
# trimmed VO clip start (global) and duration after cutting lead/tail silence
VO_START = [0.20, 2.70, 4.70, 6.95, 9.45, 12.30]
VO_DUR = [2.010, 1.191, 1.671, 1.892, 2.091, 1.863]
# raw source vo files, trim window inside raw file (seconds)
VO_TRIM = [
    (0.111, 2.121),
    (0.125, 1.316),
    (0.118, 1.789),
    (0.118, 2.010),
    (0.117, 2.208),
    (0.114, 1.977),
]
SEGMENTS = [
    dict(shot="S1", start=0.35, dur=2.50),
    dict(shot="S2", start=1.25, dur=2.00),
    dict(shot="S4", start=0.60, dur=2.50),
    dict(shot="S6", start=2.04, dur=3.00),
]

# ---------------------------------------------------------------- fonts
_FONTS = {}


def F(family, size, weight):
    key = (family, size, weight)
    f = _FONTS.get(key)
    if f is None:
        f = ImageFont.truetype(family, size)
        try:
            f.set_variation_by_axes([weight])
        except Exception as exc:  # pragma: no cover
            print("font variation failed", family, weight, exc, file=sys.stderr)
        _FONTS[key] = f
    return f


def clamp01(x):
    return 0.0 if x < 0 else (1.0 if x > 1 else x)


def eo(x):
    x = clamp01(x)
    return 1 - (1 - x) ** 3


def smooth(x):
    x = clamp01(x)
    return x * x * (3 - 2 * x)


def lerp(a, b, t):
    return a + (b - a) * t


# ---------------------------------------------------------------- text helpers
def T(d, x, y, txt, fnt, fill, anchor="la"):
    d.text((x, y), txt, font=fnt, fill=fill, anchor=anchor)


def TK(d, x, y, txt, fnt, fill, tracking=3, anchor="l"):
    """Letter-spaced text. Returns total width."""
    ws = [d.textlength(ch, font=fnt) for ch in txt]
    total = sum(ws) + tracking * max(0, len(txt) - 1)
    if anchor == "m":
        x = x - total / 2.0
    elif anchor == "r":
        x = x - total
    cx = x
    for ch, w in zip(txt, ws):
        d.text((cx, y), ch, font=fnt, fill=fill, anchor="la")
        cx += w + tracking
    return total


def alpha_fill(rgb, a):
    return (rgb[0], rgb[1], rgb[2], int(max(0, min(255, round(a)))))


def vgrad(top_rgb, bot_rgb, y_end=None):
    """Vertical gradient RGB numpy HxWx3."""
    y = np.linspace(0, 1, H)[:, None]
    arr = np.zeros((H, W, 3), np.float32)
    for c in range(3):
        arr[:, :, c] = top_rgb[c] * (1 - y) + bot_rgb[c] * y
    return arr


def grad_layer(color, alpha_1d):
    arr = np.zeros((H, W, 4), np.uint8)
    arr[..., 0], arr[..., 1], arr[..., 2] = color
    arr[..., 3] = np.clip(alpha_1d[:, None] * 255.0, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def make_top_grad(strength=0.86, y1=660, color=(6, 10, 18)):
    y = np.arange(H, dtype=np.float32)
    a = np.clip(1 - y / y1, 0, 1) ** 1.45 * strength
    return grad_layer(color, a)


def make_bottom_grad(strength=0.92, y0=1310, color=(5, 8, 14)):
    y = np.arange(H, dtype=np.float32)
    a = np.clip((y - y0) / (H - y0), 0, 1) ** 1.2 * strength
    return grad_layer(color, a)


TOP_GRAD = make_top_grad()
BOT_GRAD = make_bottom_grad()
BOT_GRAD_SOFT = make_bottom_grad(0.80, 1330)
BOT_GRAD_PAPER = make_bottom_grad(0.55, 1400, (42, 34, 28))
BOT_GRAD_CHART = make_bottom_grad(0.55, 1400, (4, 7, 13))


def dist_grad(strength=0.55, y0=1380, color=(6, 10, 18)):
    return make_bottom_grad(strength, y0, color)


# ---------------------------------------------------------------- subtitles
SUB_FONT = F(SANS, 54, 600)
SUB_CY = 1584


def draw_subtitle_layer(t):
    """RGBA layer with the active narration caption (if any)."""
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    active = None
    for i in range(6):
        s, e = VO_START[i], VO_START[i] + VO_DUR[i]
        if s <= t <= e:
            active = (i, s, e)
            break
    if active is None:
        return layer, None
    i, s, e = active
    k = min(1.0, (t - s) / 0.12, (e - t) / 0.12)
    k = clamp01(k)
    if k <= 0.001:
        return layer, None
    d = ImageDraw.Draw(layer)
    text = VO_TEXT[i]
    tw = d.textlength(text, font=SUB_FONT)
    pill_w = tw + 2 * 38
    pill_h = 98
    x0 = (W - pill_w) / 2
    y0 = SUB_CY - pill_h / 2
    d.rounded_rectangle([x0, y0, x0 + pill_w, y0 + pill_h], radius=30, fill=(7, 11, 19, 168))
    d.rounded_rectangle([x0, y0, x0 + pill_w, y0 + pill_h], radius=30, outline=(247, 238, 222, 46), width=2)
    d.text((W / 2, SUB_CY - 2), text, font=SUB_FONT, fill=(252, 246, 234, 255), anchor="mm")
    if k < 1.0:
        a = layer.getchannel("A").point(lambda v: int(v * k))
        layer.putalpha(a)
    return layer, text


# ---------------------------------------------------------------- badges
def make_badges():
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # top-right: hypothesis DRAFT pill
    f = F(SANS, 24, 600)
    txt = "假设草案 DRAFT · 非真实产品数据"
    tracking = 1.2
    ws = [d.textlength(ch, font=f) for ch in txt]
    tw = sum(ws) + tracking * (len(txt) - 1)
    pw = tw + 40
    x0 = 1008 - pw
    y0 = 86
    d.rounded_rectangle([x0, y0, x0 + pw, y0 + 48], radius=24, fill=(8, 13, 22, 176), outline=(245, 185, 110, 150), width=2)
    cx = x0 + 20
    for ch, w in zip(txt, ws):
        d.text((cx, y0 + 11), ch, font=f, fill=(250, 205, 145, 255), anchor="la")
        cx += w + tracking
    # bottom-right: AI synthetic disclosure
    f2 = F(SANS, 22, 500)
    d.text((1008, 1852), "画面：AI 合成示意 · 非实拍", font=f2, fill=(247, 238, 222, 150), anchor="ra")
    return layer


BADGES = make_badges()


# ---------------------------------------------------------------- base layers
def load_clip_frame(clip, t_abs):
    """Decode one frame (1080x1920 rgb24) at t_abs seconds within source clip."""
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-ss", f"{t_abs:.4f}", "-i", os.path.join(CLIPS, clip),
           "-frames:v", "1", "-vf", f"scale={W}:{H}:flags=lanczos,format=rgb24", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    raw = subprocess.run(cmd, stdout=subprocess.PIPE, check=True).stdout
    if len(raw) < W * H * 3:
        raise RuntimeError(f"short frame from {clip} at {t_abs}: {len(raw)}")
    return np.frombuffer(raw[:W * H * 3], dtype=np.uint8).reshape(H, W, 3).copy()


def iter_clip_frames(clip, start, dur, n):
    """Yield n frames starting at `start` seconds from clip via one ffmpeg pipe."""
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-ss", f"{start:.4f}", "-i", os.path.join(CLIPS, clip),
           "-frames:v", str(n), "-vf", f"fps={FPS},scale={W}:{H}:flags=lanczos,format=rgb24",
           "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    fb = W * H * 3
    try:
        for k in range(n):
            raw = p.stdout.read(fb)
            if len(raw) < fb:
                err = p.stderr.read().decode("utf-8", "replace")
                raise RuntimeError(f"clip {clip}: got {k} frames of {n}; ffmpeg: {err[:300]}")
            yield np.frombuffer(raw, dtype=np.uint8).reshape(H, W, 3).copy()
    finally:
        p.stdout.close()
        p.stderr.close()
        p.wait()


# ---- paper base (shot 3)
def make_paper_bg():
    rng = np.random.default_rng(20270101)
    top = np.array([253, 248, 239], np.float32)
    bot = np.array([236, 223, 204], np.float32)
    arr = np.zeros((H, W, 3), np.float32)
    y = np.linspace(0, 1, H)[:, None, None]
    arr[:] = top * (1 - y) + bot * y
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    # soft warm centre light
    r = ((xx - 540) / 760) ** 2 + ((yy - 900) / 900) ** 2
    glow = np.exp(-r * 1.5) * 0.55
    arr += glow[..., None] * np.array([255, 242, 218], np.float32) * 0.22
    # fine paper grain
    noise = rng.normal(0, 2.0, (H, W, 1)).astype(np.float32)
    arr += noise
    # vignette
    vig = 1 - 0.10 * (np.clip(r, 0, 1.6) ** 1.2)
    arr *= vig[..., None]
    arr = np.clip(arr, 0, 255).astype(np.uint8)
    return arr


PAPER_BG = make_paper_bg()


def paper_frame(lf, lt):
    return PAPER_BG.copy()


# ---- chart base (shot 5)
def make_chart_bg():
    y = np.linspace(0, 1, H)[:, None, None]
    top = np.array([10, 15, 27], np.float32)
    mid = np.array([19, 27, 44], np.float32)
    bot = np.array([5, 8, 14], np.float32)
    arr = np.where(y < 0.42, top + (mid - top) * (y / 0.42), mid + (bot - mid) * ((y - 0.42) / 0.58))
    arr = np.broadcast_to(arr, (H, W, 3)).astype(np.float32).copy()
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    # warm radial accent behind headline
    r = ((xx - 900) / 520) ** 2 + ((yy - 300) / 430) ** 2
    arr += np.exp(-r * 1.8)[..., None] * np.array([245, 185, 110], np.float32) * 0.14
    # cool glow behind chart card
    r2 = ((xx - 540) / 640) ** 2 + ((yy - 830) / 500) ** 2
    arr += np.exp(-r2 * 1.6)[..., None] * np.array([60, 92, 140], np.float32) * 0.20
    img = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGB")
    d = ImageDraw.Draw(img, "RGBA")
    # dotted grid
    for gy in range(40, H, 56):
        for gx in range(28, W, 56):
            d.ellipse([gx - 1, gy - 1, gx + 1, gy + 1], fill=(150, 170, 200, 26))
    return np.asarray(img).copy()


CHART_BG = make_chart_bg()


def chart_frame(lf, lt):
    return CHART_BG.copy()


# ---------------------------------------------------------------- gradients per shot
def in_shot(lf):
    for i, n in enumerate(SHOT_N):
        if lf < n:
            return i, lf
        lf -= n
    return 5, SHOT_N[5] - 1


# ---------------------------------------------------------------- shot overlays
def shot1_overlay(lt):
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    # typewriter kicker (card: letterpress wordmark -> typewriter kicker -> >=1s hold)
    kicker = "01 / 夜间仪式  MOONLIT HUG"
    fk = F(SANS, 27, 600)
    p = eo((lt - 0.46) / 0.34)
    n = int(round(len(kicker) * p))
    if n > 0:
        TK(d, 72, 110, kicker[:n], fk, (245, 185, 110, 240), tracking=3.5)
    # amber rule that draws in
    rw = eo((lt - 0.30) / 0.35) * 232
    if rw > 2:
        d.rounded_rectangle([72, 160, 72 + rw, 164], radius=2, fill=(245, 185, 110, 150))
    # wordmark letterpress: 月光睡眠 / 抱枕
    f1 = F(SERIF, 134, 860)
    t0 = 0.07
    x = 68
    y1 = 182
    for i, ch in enumerate("月光睡眠"):
        pp = eo((lt - (t0 + i * 0.065)) / 0.30)
        if pp > 0:
            w = d.textlength(ch, font=f1)
            d.text((x, y1 + (1 - pp) * 26), ch, font=f1, fill=(247, 238, 222, int(255 * pp)), anchor="la")
            x += w
    x = 68
    y2 = 330
    for i, ch in enumerate("抱枕"):
        pp = eo((lt - (t0 + 0.29 + i * 0.065)) / 0.30)
        if pp > 0:
            w = d.textlength(ch, font=f1)
            d.text((x, y2 + (1 - pp) * 26), ch, font=f1, fill=(247, 238, 222, int(255 * pp)), anchor="la")
            x += w
    # english sub-mark
    pa = eo((lt - 0.64) / 0.28)
    if pa > 0:
        f_en = F(SERIF, 46, 520)
        T(d, 76, 488, "Moonlit Hug", f_en, (245, 185, 110, int(235 * pa)), "la")
        wm = d.textlength("Moonlit Hug", font=f_en)
        T(d, 76 + wm + 22, 500, "/ 夜间仪式提案", F(SANS, 27, 500), (236, 224, 204, int(180 * pa)), "la")
    # hold then gentle lift/fade before the cut
    return ov


def shot2_overlay(lt):
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    a = eo((lt - 0.05) / 0.28)
    TK(d, 72, 92, "02 / 主角  ONE THING", F(SANS, 29, 600), (245, 185, 110, int(240 * a)), tracking=4)
    p1 = eo((lt - 0.12) / 0.40)
    p2 = eo((lt - 0.34) / 0.42)
    if p1 > 0:
        T(d, 68, 150 + (1 - p1) * 18, "把月亮，", F(SERIF, 116, 850), (247, 238, 222, int(255 * p1)), "la")
    if p2 > 0:
        f2 = F(SERIF, 116, 850)
        x = 68
        y = 296 + (1 - p2) * 18
        for seg, col in (("抱进", (247, 238, 222)), ("怀里", (245, 185, 110)), ("。", (247, 238, 222))):
            d.text((x, y), seg, font=f2, fill=(col[0], col[1], col[2], int(255 * p2)), anchor="la")
            x += d.textlength(seg, font=f2)
    # corner brackets framing the hero pillow (spotlight hero card)
    pb = smooth((lt - 0.14) / 0.45)
    if pb > 0:
        inset = (1 - pb) * 34
        x0, y0, x1, y1 = 66 + inset, 536 + inset, 1014 - inset, 1400 - inset
        L = 64
        col = (245, 185, 110, int(150 * pb))
        wd = 5
        for (cx, cy, sx, sy) in ((x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)):
            d.line([(cx, cy), (cx + sx * L, cy)], fill=col, width=wd)
            d.line([(cx, cy), (cx, cy + sy * L)], fill=col, width=wd)
        # tiny focus label top-left inside the frame
        T(d, x0 + 14, y0 - 44, "主体锁定  ·  HERO SHOT", F(SANS, 24, 600), (245, 185, 110, int(200 * pb)), "la")
    return ov


def shot3_overlay(lt):
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    a0 = eo(lt / 0.28)
    TK(d, 96, 106, "MOONLIT HUG  /  NIGHT RITUAL", F(SANS, 24, 600), (60, 52, 44, int(150 * a0)), tracking=3)
    # faint big page index
    d.text((1012, 150), "03", font=F(SERIF, 270, 300), fill=(120, 96, 66, 34), anchor="ra")
    # kicker
    ka = eo((lt - 0.06) / 0.3)
    TK(d, 98, 508, "睡前仪式  ·  STEP 03", F(SANS, 30, 650), (178, 108, 42, int(235 * ka)), tracking=4)

    f = F(SERIF, 124, 840)
    line1 = "放下手机，"
    x = 94
    y1 = 594
    for i, ch in enumerate(line1):
        pp = eo((lt - (0.14 + i * 0.042)) / 0.26)
        if pp > 0:
            w = d.textlength(ch, font=f)
            d.text((x, y1 + (1 - pp) * 20), ch, font=f, fill=(30, 28, 32, int(255 * pp)), anchor="la")
            x += w
    # second line "抱住今晚。" + underline on 抱住今晚
    line2 = "抱住今晚。"
    x = 94
    y2 = 760
    x_ul0 = 94
    for i, ch in enumerate(line2):
        pp = eo((lt - (0.46 + i * 0.045)) / 0.26)
        w = d.textlength(ch, font=f)
        if pp > 0:
            col = (30, 28, 32) if i < 4 else (30, 28, 32)
            d.text((x, y2 + (1 - pp) * 20), ch, font=f, fill=(col[0], col[1], col[2], int(255 * pp)), anchor="la")
        x += w
    ul_w = d.textlength("抱住今晚", font=f)
    up = eo((lt - 0.74) / 0.34)
    if up > 0:
        ux1 = x_ul0 + ul_w * up
        d.rounded_rectangle([x_ul0, y2 + 144, ux1, y2 + 153], radius=4, fill=(196, 124, 48, 235))
    # english microline
    ea = eo((lt - 0.92) / 0.3)
    if ea > 0:
        TK(d, 98, 962, "PUT IT DOWN.  HOLD SOMETHING SOFT.", F(SANS, 25, 600), (82, 68, 54, int(150 * ea)), tracking=4)
    # paper-cut crescent moon filling the lower breathing space
    ma = eo((lt - 0.55) / 0.55)
    if ma > 0:
        cx, cy, rr = 540, 1248, 192
        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glow)
        for k in range(11):
            g2 = rr + 24 + k * 19
            gd.ellipse([cx - g2, cy - g2, cx + g2, cy + g2], fill=(245, 185, 110, 9))
        glow = glow.filter(ImageFilter.GaussianBlur(20))
        if ma < 1.0:
            glow.putalpha(glow.getchannel("A").point(lambda v: int(v * ma)))
        ov = Image.alpha_composite(ov, glow)
        mask = Image.new("L", (W, H), 0)
        md = ImageDraw.Draw(mask)
        md.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=255)
        md.ellipse([cx - rr + 96, cy - rr - 52, cx + rr + 96, cy + rr - 52], fill=0)
        moon = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        moon.paste((226, 170, 96, 255), mask=mask)
        if ma < 1.0:
            moon.putalpha(moon.getchannel("A").point(lambda v: int(v * ma)))
        ov = Image.alpha_composite(ov, moon)
        d = ImageDraw.Draw(ov)
    # footer microtext
    d.text((W / 2, 1782), "月光睡眠抱枕 · 概念草案 DRAFT — 假设产品，非真实在售 · 示意文案", font=F(SANS, 24, 500),
           fill=(70, 58, 44, 120), anchor="ma")
    return ov


def shot4_overlay(lt):
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    a = eo((lt - 0.04) / 0.28)
    TK(d, 72, 88, "04 / 动作演示  ONE MOVE", F(SANS, 27, 600), (245, 185, 110, int(240 * a)), tracking=3.5)
    p1 = eo((lt - 0.08) / 0.40)
    if p1 > 0:
        f = F(SERIF, 86, 850)
        x = 68
        yy = 140 + (1 - p1) * 16
        for seg, col in (("关掉屏幕，", (247, 238, 222)), ("抱起月亮。", (245, 185, 110))):
            d.text((x, yy), seg, font=f, fill=(col[0], col[1], col[2], int(255 * p1)), anchor="la")
            x += d.textlength(seg, font=f)

    # search bar (type-and-filter motif)
    ba = eo((lt - 0.26) / 0.30)
    if ba > 0:
        x0, y0, x1, y1 = 72, 286, 1008, 376
        bar = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        bd = ImageDraw.Draw(bar)
        bd.rounded_rectangle([x0, y0, x1, y1], radius=45, fill=(8, 13, 22, 172), outline=(247, 238, 222, 54), width=2)
        # magnifier
        bd.ellipse([116, y0 + 25, 142, y0 + 51], outline=(245, 185, 110, 255), width=4)
        bd.line([(139, y0 + 49), (152, y0 + 62)], fill=(245, 185, 110, 255), width=4)
        if ba < 1.0:
            al = bar.getchannel("A").point(lambda v: int(v * ba))
            bar.putalpha(al)
        ov = Image.alpha_composite(ov, bar)
        d = ImageDraw.Draw(ov)
        query = "今晚，想早点睡"
        fq = F(SANS, 40, 500)
        nch = int(round(len(query) * clamp01((lt - 0.44) / 0.55)))
        qx, qy = 168, 331
        if nch > 0:
            T(d, qx, qy, query[:nch], fq, (247, 238, 222, int(250 * ba)), "lm")
        if 0.30 < lt < 1.05:
            if (int(lt * 5) % 2 == 0) or 0.44 < lt < 0.99:
                wq = d.textlength(query[:nch], font=fq) if nch else 0
                d.rectangle([qx + wq + 4, y0 + 26, qx + wq + 7, y0 + 64], fill=(245, 185, 110, 240))
        ra = eo((lt - 1.14) / 0.3)
        if ra > 0:
            T(d, 968, 331, "12 → 3 个仪式", F(SANS, 31, 600), (245, 185, 110, int(240 * ra)), "rm")

    # filter result chips over the bedding (below the hug)
    lab_a = eo((lt - 1.24) / 0.28)
    if lab_a > 0:
        flab = "筛选结果 · 3 个睡前仪式"
        flf = F(SANS, 27, 600)
        lw = d.textlength(flab, font=flf) + 48
        pill_l = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        pld = ImageDraw.Draw(pill_l)
        pld.rounded_rectangle([(W - lw) / 2, 1228, (W + lw) / 2, 1280], radius=26, fill=(8, 13, 22, 176), outline=(247, 238, 222, 46), width=2)
        pld.text((W / 2, 1253), flab, font=flf, fill=(247, 238, 222, 240), anchor="mm")
        if lab_a < 1.0:
            pill_l.putalpha(pill_l.getchannel("A").point(lambda v: int(v * lab_a)))
        ov = Image.alpha_composite(ov, pill_l)
        d = ImageDraw.Draw(ov)
    chips = ["放下手机", "抱一会儿", "慢呼吸"]
    fc = F(SANS, 39, 600)
    widths = []
    for c in chips:
        w = d.textlength(c, font=fc) + 64 + 38
        widths.append(w)
    gap = 22
    total = sum(widths) + gap * 2
    cx = (W - total) / 2
    for i, (c, w) in enumerate(zip(chips, widths)):
        pa = eo((lt - (1.34 + i * 0.15)) / 0.30)
        if pa <= 0:
            cx += w + gap
            continue
        yy = 1306 + (1 - pa) * 18
        chip = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        cd = ImageDraw.Draw(chip)
        cd.rounded_rectangle([cx, yy, cx + w, yy + 78], radius=39, fill=(8, 13, 22, 178), outline=(245, 185, 110, 170), width=2)
        cd.ellipse([cx + 22, yy + 25, cx + 50, yy + 53], fill=(245, 185, 110, 245))
        cd.line([(cx + 29, yy + 39), (cx + 35, yy + 45), (cx + 44, yy + 33)], fill=(20, 22, 30, 255), width=4)
        cd.text((cx + 64, yy + 39), c, font=fc, fill=(250, 243, 231, 250), anchor="lm")
        if pa < 1.0:
            al = chip.getchannel("A").point(lambda v: int(v * pa))
            chip.putalpha(al)
        ov = Image.alpha_composite(ov, chip)
        d = ImageDraw.Draw(ov)
        cx += w + gap
    return ov


def shot5_overlay(lt):
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    a = eo((lt - 0.03) / 0.26)
    TK(d, 72, 90, "05 / 数据示意  ·  HYPOTHESIS", F(SANS, 27, 600), (245, 185, 110, int(240 * a)), tracking=3.5)
    p1 = eo((lt - 0.08) / 0.40)
    if p1 > 0:
        T(d, 68, 140 + (1 - p1) * 16, "睡前 30 分钟，", F(SERIF, 92, 850), (247, 238, 222, int(255 * p1)), "la")
    p2 = eo((lt - 0.26) / 0.40)
    if p2 > 0:
        f = F(SERIF, 92, 850)
        x = 68
        y = 262 + (1 - p2) * 16
        for seg, col in (("屏幕", (245, 185, 110)), ("拿走了多少？", (247, 238, 222))):
            d.text((x, y), seg, font=f, fill=(col[0], col[1], col[2], int(255 * p2)), anchor="la")
            x += d.textlength(seg, font=f)
    # faint large 晚安 watermark in the lower field
    wa = eo((lt - 0.75) / 0.5)
    if wa > 0:
        T(d, W / 2, 1344, "假设情景 · 非实测 · 仅作版式演示", F(SANS, 34, 600), (245, 185, 110, int(165 * wa)), "ma")

    # ---- chart panel (fades in with pa)
    pa = eo((lt - 0.22) / 0.35)
    if pa > 0:
        panel = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        pd = ImageDraw.Draw(panel)
        x0, y0, x1, y1 = 68, 470, 1012, 1128
        pd.rounded_rectangle([x0, y0, x1, y1], radius=38, fill=(12, 19, 34, 212), outline=(247, 238, 222, 46), width=2)
        pd.text((104, 500), "假设基准 · 睡前 30 分钟手机使用", font=F(SANS, 31, 600), fill=(236, 224, 204, 230), anchor="la")
        TK(pd, 976, 504, "ASSUMPTION", F(SANS, 23, 700), (245, 185, 110, 230), tracking=3, anchor="r")
        pd.line([(104, 560), (976, 560)], fill=(247, 238, 222, 40), width=2)
        prog = eo((lt - 0.40) / 0.62)
        bx0, bx1 = 104, 976
        scale = (bx1 - bx0) / 30.0
        rows = [
            dict(label="刷手机时", value=28, y=592, bar_y=648, col=(245, 185, 110), vcol=(250, 198, 132)),
            dict(label="做完睡前仪式后", value=6, y=760, bar_y=816, col=(236, 224, 204), vcol=(247, 238, 222)),
        ]
        for r in rows:
            pd.text((bx0, r["y"]), r["label"], font=F(SANS, 37, 600), fill=(244, 236, 222, 240), anchor="la")
            vv = int(round(r["value"] * prog))
            pd.text((bx1, r["y"] - 2), f"{vv} min", font=F(SANS, 42, 700), fill=(r["vcol"][0], r["vcol"][1], r["vcol"][2], 250), anchor="ra")
            bw = r["value"] * scale * prog
            if bw > 8:
                pd.rounded_rectangle([bx0, r["bar_y"], bx0 + max(44, bw), r["bar_y"] + 44], radius=22, fill=(r["col"][0], r["col"][1], r["col"][2], 232))
            pd.line([(bx0, r["bar_y"] + 46), (bx1, r["bar_y"] + 46)], fill=(247, 238, 222, 22), width=2)
        ta = eo((lt - 0.55) / 0.4)
        if ta > 0:
            for mins in (0, 10, 20, 30):
                xx = bx0 + mins * scale
                pd.line([(xx, 884), (xx, 896)], fill=(247, 238, 222, int(90 * ta)), width=2)
                lab = f"{mins}" if mins < 30 else "30 min"
                pd.text((xx, 906), lab, font=F(SANS, 25, 500), fill=(236, 224, 204, int(160 * ta)), anchor="ra" if mins == 30 else "ma")
        if pa < 1.0:
            panel.putalpha(panel.getchannel("A").point(lambda v: int(v * pa)))
        ov = Image.alpha_composite(ov, panel)
        d = ImageDraw.Draw(ov)

    # ---- delta chip AFTER the panel so it stays fully legible
    da = eo((lt - 1.10) / 0.32)
    if da > 0:
        chip = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        cd = ImageDraw.Draw(chip)
        dtxt = "少了 22 分钟，留给自己"
        fdt = F(SANS, 38, 700)
        dw = cd.textlength(dtxt, font=fdt)
        cw = dw + 76
        cx0, cy0 = 104, 968
        cd.rounded_rectangle([cx0, cy0, cx0 + cw, cy0 + 80], radius=40, fill=(245, 185, 110, 250))
        cd.text((cx0 + 38, cy0 + 38), dtxt, font=fdt, fill=(22, 22, 28, 255), anchor="lm")
        if da < 1.0:
            chip.putalpha(chip.getchannel("A").point(lambda v: int(v * da)))
        ov = Image.alpha_composite(ov, chip)
        d = ImageDraw.Draw(ov)

    # ---- disclaimers under the panel
    da2 = eo((lt - 0.5) / 0.4)
    if da2 > 0:
        T(d, W / 2, 1152, "示意数据 · 非实测、非功效证据 · 仅用于演示版式", F(SANS, 29, 600), (245, 185, 110, int(235 * da2)), "ma")
        T(d, W / 2, 1196, "真实产品数据包缺失：数值为假设，不代表本产品或任何真实效果", F(SANS, 25, 500), (236, 224, 204, int(160 * da2)), "ma")
        TK(d, 72, 1796, "MOONLIT HUG  /  睡前仪式提案 01  /  FIGURE 01", F(SANS, 24, 600), (200, 190, 175, int(120 * da2)), tracking=3)
    return ov


PARTICLES = []
_rng = np.random.default_rng(7101)
for _i in range(34):
    PARTICLES.append(dict(x=float(_rng.uniform(0, W)), y0=float(_rng.uniform(0, H + 200)), sp=float(_rng.uniform(26, 66)),
                         ph=float(_rng.uniform(0, 6.28)), amp=float(_rng.uniform(8, 26)), r=float(_rng.uniform(1.6, 4.4)),
                         a=float(_rng.uniform(50, 150))))


def shot6_overlay(lt):
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    # rising warm dust (outro launch)
    for p in PARTICLES:
        yy = ((p["y0"] - p["sp"] * lt) % (H + 160)) - 60
        xx = p["x"] + math.sin(lt * 0.9 + p["ph"]) * p["amp"]
        aa = p["a"] * (0.55 + 0.45 * math.sin(lt * 1.6 + p["ph"]))
        d.ellipse([xx - p["r"], yy - p["r"], xx + p["r"], yy + p["r"]], fill=(255, 214, 150, int(max(0, aa))))

    # phase 1: narration headline
    a1 = 1 - smooth((lt - 1.38) / 0.28)
    if a1 > 0.001:
        ka = eo((lt - 0.06) / 0.28) * a1
        TK(d, 72, 92, "06 / 今晚  TONIGHT", F(SANS, 29, 600), (245, 185, 110, int(240 * ka)), tracking=4)
        p1 = eo((lt - 0.10) / 0.40) * a1
        if p1 > 0:
            T(d, 70, 150, "把夜晚，还给自己。", F(SERIF, 84, 850), (247, 238, 222, int(255 * p1)), "la")
        p2 = eo((lt - 0.52) / 0.40) * a1
        if p2 > 0:
            T(d, 70, 262, "然后，抱一会儿。", F(SERIF, 76, 700), (245, 185, 110, int(250 * p2)), "la")

    # phase 2: brand lockup + CTA chip
    a2 = smooth((lt - 1.50) / 0.40)
    if a2 > 0.001:
        dy = (1 - a2) * 22
        f = F(SERIF, 116, 860)
        d.text((W / 2, 132 + dy), "月光睡眠抱枕", font=f, fill=(250, 242, 228, int(255 * a2)), anchor="ma")
        TK(d, W / 2, 288 + dy, "MOONLIT HUG", F(SANS, 32, 600), (245, 185, 110, int(250 * a2)), tracking=12, anchor="m")
        # CTA pill
        ct = "今晚，抱一抱。"
        fc = F(SANS, 54, 700)
        cw = d.textlength(ct, font=fc)
        pw = cw + 104
        px0 = (W - pw) / 2
        py0 = 372 + dy
        pill = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        pd = ImageDraw.Draw(pill)
        pd.rounded_rectangle([px0, py0, px0 + pw, py0 + 102], radius=51, fill=(245, 185, 110, 250))
        pd.text((W / 2, py0 + 49), ct, font=fc, fill=(22, 22, 28, 255), anchor="mm")
        if a2 < 1.0:
            al = pill.getchannel("A").point(lambda v: int(v * a2))
            pill.putalpha(al)
        ov = Image.alpha_composite(ov, pill)
        d = ImageDraw.Draw(ov)
        T(d, W / 2, 505 + dy, "概念草案 · 假设产品，非真实在售商品 · 画面为 AI 合成示意", F(SANS, 27, 500),
          (247, 238, 222, int(210 * a2)), "ma")
    return ov


OVERLAYS = [shot1_overlay, shot2_overlay, shot3_overlay, shot4_overlay, shot5_overlay, shot6_overlay]


# ---------------------------------------------------------------- spotlight (shot 2)
_YY, _XX = np.mgrid[0:H, 0:W].astype(np.float32)


def apply_spotlight(base, lt):
    rad = np.exp(-(((_XX - 540) / 480) ** 2 + ((_YY - 1010) / 610) ** 2) * 1.55)
    inten = 0.30 + 0.70 * smooth(lt / 0.55)
    p = clamp01((lt - 0.28) / 1.05)
    band = np.zeros_like(rad)
    if 0 < p < 1:
        ys = 520 + p * 900
        band = np.exp(-((_YY - ys) / 78) ** 2) * (math.sin(math.pi * p) ** 1.3)
    glow = (0.62 * rad * inten + 0.85 * band * inten)[..., None] * np.array([255, 188, 118], np.float32) * 0.34
    return np.clip(base.astype(np.float32) + glow, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------- compose one frame
def compose(shot_idx, lf, base_rgb):
    lt = lf / FPS
    img = Image.fromarray(base_rgb, "RGB").convert("RGBA")
    # gradients behind text
    if shot_idx == 0:
        img = Image.alpha_composite(img, TOP_GRAD)
        img = Image.alpha_composite(img, BOT_GRAD)
    elif shot_idx == 1:
        if True:
            pass
        img = Image.alpha_composite(img, TOP_GRAD)
        img = Image.alpha_composite(img, BOT_GRAD)
    elif shot_idx == 2:
        img = Image.alpha_composite(img, BOT_GRAD_PAPER)
    elif shot_idx == 3:
        img = Image.alpha_composite(img, TOP_GRAD)
        img = Image.alpha_composite(img, BOT_GRAD)
    elif shot_idx == 4:
        img = Image.alpha_composite(img, BOT_GRAD_CHART)
    elif shot_idx == 5:
        img = Image.alpha_composite(img, TOP_GRAD)
        img = Image.alpha_composite(img, BOT_GRAD_SOFT)

    ov = OVERLAYS[shot_idx](lt)
    img = Image.alpha_composite(img, ov)

    sub_layer, _ = draw_subtitle_layer(SHOT_START[shot_idx] + lt)
    if sub_layer is not None:
        img = Image.alpha_composite(img, sub_layer)

    img = Image.alpha_composite(img, BADGES)

    # shot-specific finishing: fades for paper; gentle end-card darkening
    if shot_idx == 2:
        n = SHOT_N[2]
        k = min(1.0, (lf + 1) / 4.0, (n - lf) / 4.0)
        if k < 1.0:
            img = Image.blend(Image.new("RGBA", (W, H), (0, 0, 0, 255)), img, k)
    if shot_idx == 5:
        # very light fade from cut: 2 frames dark->normal so the cut is not a flash
        if lf < 2:
            img = Image.blend(Image.new("RGBA", (W, H), (0, 0, 0, 255)), img, (lf + 1) / 3.0)
    return img.convert("RGB")


def base_for(shot_idx, lf):
    info = SHOT_INFO[shot_idx]
    lt = lf / FPS
    if info["kind"] == "clip":
        return load_clip_frame(info["clip"], info["trim"] + lt)
    return paper_frame(lf, lt) if info["kind"] == "paper" else chart_frame(lf, lt)


# ---------------------------------------------------------------- stills
def render_stills(times, outdir):
    os.makedirs(outdir, exist_ok=True)
    made = []
    for t in times:
        lf = int(round(t * FPS))
        lf = max(0, min(TOTAL_FRAMES - 1, lf))
        si, lfi = in_shot(lf)
        base = base_for(si, lfi)
        if si == 1:
            base = apply_spotlight(base, lfi / FPS)
        frame = compose(si, lfi, base)
        p = os.path.join(outdir, f"still_{t:05.2f}_s{si+1}.jpg")
        frame.save(p, quality=92)
        made.append(p)
        print("still", p)
    return made


# ---------------------------------------------------------------- video render
def render_video(out_path):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-vcodec", "rawvideo",
           "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
           "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
           "-profile:v", "high", "-level", "4.2", "-r", str(FPS),
           "-vf", "setpts=PTS-STARTPTS", "-movflags", "+faststart", out_path]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    total = 0
    try:
        for si in range(6):
            info = SHOT_INFO[si]
            n = SHOT_N[si]
            if info["kind"] == "clip":
                gen = iter_clip_frames(info["clip"], info["trim"], SHOT_DUR[si], n)
            else:
                gen = (base_for(si, lf) for lf in range(n))
            for lf, base in enumerate(gen):
                if si == 1:
                    base = apply_spotlight(base, lf / FPS)
                frame = compose(si, lf, base)
                proc.stdin.write(frame.tobytes())
                total += 1
            print(f"shot {si+1} done ({n} frames)", flush=True)
        proc.stdin.close()
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"ffmpeg encoder exited {rc}")
    except Exception:
        try:
            proc.stdin.close()
        except Exception:
            pass
        proc.kill()
        raise
    print(f"video done: {out_path} frames={total}")


# ---------------------------------------------------------------- cover
def render_cover(out_path, w=1080, h=1440):
    """3:4 feed cover built from the hero product frame (clip B @ 3.10s)."""
    base = load_clip_frame("video_20270101_132828_1.mp4", 3.10)
    # crop 1080x1440 from the top (keep dark headroom; pillow fills lower 2/3)
    img = Image.fromarray(base, "RGB").convert("RGBA")
    img = img.crop((0, 0, W, h))
    # gradients for 1440 layout
    def grad_top(strength, y1):
        yy = np.arange(h, dtype=np.float32)
        a = np.clip(1 - yy / y1, 0, 1) ** 1.4 * strength
        arr = np.zeros((h, W, 4), np.uint8)
        arr[..., 0], arr[..., 1], arr[..., 2] = 6, 10, 18
        arr[..., 3] = (a[:, None] * 255).astype(np.uint8)
        return Image.fromarray(arr, "RGBA")

    def grad_bot(strength, y0):
        yy = np.arange(h, dtype=np.float32)
        a = np.clip((yy - y0) / (h - y0), 0, 1) ** 1.2 * strength
        arr = np.zeros((h, W, 4), np.uint8)
        arr[..., 0], arr[..., 1], arr[..., 2] = 5, 8, 14
        arr[..., 3] = (a[:, None] * 255).astype(np.uint8)
        return Image.fromarray(arr, "RGBA")

    img = Image.alpha_composite(img, grad_top(0.88, 620))
    img = Image.alpha_composite(img, grad_bot(0.94, 960))
    ov = Image.new("RGBA", (W, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    # kicker
    TK(d, 72, 64, "MOONLIT HUG  ·  夜间仪式提案 01", F(SANS, 28, 600), (245, 185, 110, 245), tracking=4)
    # title
    f = F(SERIF, 128, 860)
    d.text((66, 120), "把月亮，", font=f, fill=(247, 238, 222, 255), anchor="la")
    x = 66
    y = 268
    for seg, col in (("抱进", (247, 238, 222)), ("怀里", (245, 185, 110)), ("。", (247, 238, 222))):
        d.text((x, y), seg, font=f, fill=(col[0], col[1], col[2], 255), anchor="la")
        x += d.textlength(seg, font=f)
    T(d, 72, 452, "睡前，把手机放远一点。", F(SANS, 42, 500), (244, 235, 221, 240), "la")
    # small amber rule
    d.rounded_rectangle([72, 524, 300, 529], radius=2, fill=(245, 185, 110, 190))
    # bottom brand block
    d.text((70, 1128), "月光睡眠抱枕", font=F(SERIF, 68, 850), fill=(250, 242, 228, 255), anchor="la")
    TK(d, 74, 1230, "MOONLIT HUG  ·  15″ 产品短片  ·  提案 01", F(SANS, 26, 600), (245, 185, 110, 240), tracking=3)
    # DRAFT notice pill
    txt = "概念草案 DRAFT · 假设产品，无真实产品数据 · 画面为 AI 合成示意"
    f2 = F(SANS, 24, 600)
    tw = d.textlength(txt, font=f2)
    d.rounded_rectangle([72, 1300, 72 + tw + 44, 1352], radius=26, fill=(8, 13, 22, 178), outline=(245, 185, 110, 160), width=2)
    d.text((72 + 22, 1326), txt, font=f2, fill=(250, 205, 145, 255), anchor="lm")
    # top-right badge "COVER"
    TK(d, 1008, 68, "COVER 3:4", F(SANS, 24, 700), (247, 238, 222, 190), tracking=3, anchor="r")
    img = Image.alpha_composite(img, ov)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    img.convert("RGB").save(out_path, optimize=True)
    print("cover", out_path)


# ---------------------------------------------------------------- main
if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--stills", default="")
    ap.add_argument("--stills-dir", default=os.path.join(EVID, "inspect"))
    ap.add_argument("--video", default="")
    ap.add_argument("--cover", default="")
    args = ap.parse_args()
    if args.stills:
        times = [float(s) for s in args.stills.split(",") if s.strip()]
        render_stills(times, args.stills_dir)
    if args.video:
        render_video(args.video)
    if args.cover:
        render_cover(args.cover)
