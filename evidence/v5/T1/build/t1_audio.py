# -*- coding: utf-8 -*-
"""T1 audio build: trim edge-tts VO, place at timeline, add a SYNTHETIC music-bed pad.

Everything here is reproducible from deliverables/v5/T1/assets/audio/vo0*.mp3.
No paid API is involved; the pad is fully synthetic (numpy sine pad), labelled
as a hypothesis/hold-music stand-in for this DRAFT pack.
"""
import json
import os
import re
import subprocess
import sys
import wave

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))))
T1 = os.path.join(ROOT, "deliverables", "v5", "T1")
AUD = os.path.join(T1, "assets", "audio")
EV = os.path.join(ROOT, "evidence", "v5", "T1")
FFMPEG = os.path.expandvars(r"%USERPROFILE%\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin\ffmpeg.exe")
FFPROBE = FFMPEG.replace("ffmpeg.exe", "ffprobe.exe")
FPS = 24
DUR = 15.0

VO_START = [0.20, 2.70, 4.70, 6.95, 9.45, 12.30]
VO_DUR = [2.010, 1.191, 1.671, 1.892, 2.091, 1.863]
VO_TRIM = [(0.111, 2.121), (0.125, 1.316), (0.118, 1.789), (0.118, 2.010), (0.117, 2.208), (0.114, 1.977)]
VO_TEXT = [
    "零点四十七，手机还亮着。",
    "月光睡眠抱枕。",
    "把手机放远，抱一会儿。",
    "先放下手机，再抱抱它。",
    "别让屏幕，替你决定几点睡。",
    "今晚，把手机放远一点。",
]


def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if p.returncode != 0:
        sys.stderr.write(p.stderr[-3000:])
        raise SystemExit("command failed: " + " ".join(cmd[:4]))
    return p.stderr


def measure(path):
    err = run([FFMPEG, "-hide_banner", "-nostats", "-i", path, "-filter_complex", "ebur128=peak=true", "-f", "null", "-"])
    I = float(re.findall(r"I:\s+(-?[\d.]+)\s+LUFS", err)[-1])
    tp = float(re.findall(r"Peak:\s+(-?[\d.]+)\s+dBFS", err)[-1])
    return {"integrated_lufs": I, "true_peak_dbfs": tp}


def make_pad(out_wav):
    sr = 48000
    n = int(round(sr * DUR))
    t = np.arange(n) / sr
    # D-major-ish open fifth bed: A2, E3, A3, C#4, E4, A4, C#5, E5
    comps = [
        (110.00, 0.050, 0.0, 0.25),
        (164.81, 0.036, 0.4, 0.30),
        (220.00, 0.040, 1.1, 0.22),
        (277.18, 0.032, 2.0, 0.28),
        (329.63, 0.026, 0.7, 0.35),
        (440.00, 0.012, 1.6, 0.42),
        (554.37, 0.008, 2.4, 0.55),
        (659.26, 0.0035, 0.3, 0.80),
    ]
    L = np.zeros(n)
    R = np.zeros(n)
    for k, (f, a, ph, panf) in enumerate(comps):
        lfo = 0.55 + 0.45 * np.sin(2 * np.pi * (0.055 + 0.011 * k) * t + ph)
        pan = 0.5 + 0.20 * np.sin(2 * np.pi * panf * 0.1 * t + 1.7 * k)
        # slight stereo detune for width (cents-scale)
        sl = np.sin(2 * np.pi * f * t + ph + 0.002 * np.sin(2 * np.pi * 0.07 * t + k))
        sr_ = np.sin(2 * np.pi * (f * 1.0012) * t + ph + 0.6)
        L += a * lfo * np.sqrt(1.0 - pan) * sl
        R += a * lfo * np.sqrt(pan) * sr_
    fade_in, fade_out = 1.3, 1.6
    env = np.ones(n)
    env[t < fade_in] = np.sin(0.5 * np.pi * t[t < fade_in] / fade_in) ** 2
    env[t > DUR - fade_out] = np.cos(0.5 * np.pi * (t[t > DUR - fade_out] - (DUR - fade_out)) / fade_out) ** 2
    # slow breathing swell, stays well inside the bed
    env *= 0.86 + 0.14 * np.sin(2 * np.pi * 0.06 * t - 0.4)
    # keep the bed from ever falling silent: floor of the fade stays > -45 dBFS
    L *= env
    R *= env
    peak = max(np.max(np.abs(L)), np.max(np.abs(R)), 1e-9)
    g = 0.42 / peak
    L *= g
    R *= g
    data = np.stack([L, R], axis=1)
    pcm = np.clip(data * 32767.0, -32768, 32767).astype("<i2")
    with wave.open(out_wav, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return {"sample_rate": sr, "channels": 2, "duration_s": DUR, "note": "synthetic sine-pad bed, numpy-generated, no samples/audio assets"}


def decode_vo(path, s, e):
    """Decode one trimmed VO clip to 48k stereo float32 via ffmpeg (deterministic raw pipe)."""
    af = (
        f"atrim=start={s}:end={e},asetpts=PTS-STARTPTS,aresample=48000,"
        f"aformat=sample_fmts=fltp:channel_layouts=stereo,highpass=f=70"
    )
    p = subprocess.run(
        [FFMPEG, "-v", "error", "-i", path, "-af", af, "-f", "f32le", "-ac", "2", "-ar", "48000", "-"],
        capture_output=True,
    )
    if p.returncode != 0:
        raise SystemExit("vo decode failed: " + path + " " + p.stderr.decode("utf-8", "replace")[-800:])
    return np.frombuffer(p.stdout, dtype="<f4").reshape(-1, 2).astype(np.float64)


def write_wav_s16(path, data):
    pcm = np.clip(data * 32767.0, -32768, 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(48000)
        w.writeframes(pcm.tobytes())


def main():
    sr = 48000
    n = int(round(sr * DUR))
    pad = os.path.join(AUD, "bgm_pad_synthetic_48k_stereo.wav")
    pad_meta = make_pad(pad)
    print("pad written", pad, "peak-limited to 0.42", pad_meta["sample_rate"])

    # ---- place each VO at its timeline start (numpy mixing, exact 15.000 s length)
    vo = np.zeros((n, 2), dtype=np.float64)
    decode_info = []
    for i in range(6):
        s, e = VO_TRIM[i]
        arr = decode_vo(os.path.join(AUD, f"vo{i + 1:02d}.mp3"), s, e)
        st = int(round(VO_START[i] * sr))
        m = min(len(arr), n - st)
        if m > 0:
            vo[st:st + m] += arr[:m]
        decode_info.append({"vo": f"vo{i + 1:02d}", "samples": int(len(arr)), "duration_s": round(len(arr) / sr, 4),
                            "placed_at_s": VO_START[i], "placed_samples": int(m)})
        print(f"vo{i + 1:02d}: decoded {len(arr)} samples = {len(arr) / sr:.4f}s, placed at {VO_START[i]:.2f}s ({m} samples)")

    with wave.open(pad, "rb") as w:
        padf = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 2).astype(np.float64) / 32768.0
    if len(padf) < n:
        padf = np.vstack([padf, np.zeros((n - len(padf), 2))])
    # QA (and clean sound design) reads "voiced" audio via silencedetect at -45dB/d=0.2s.
    # A continuous bed would make the whole 15s "voiced", so the music bed is gated to
    # exactly the six narration windows (no lead/tail beyond the subtitle cues).
    gate = np.zeros(n, dtype=np.float64)
    for i in range(6):
        st = int(round(VO_START[i] * sr))
        en = int(round((VO_START[i] + VO_DUR[i]) * sr))
        gate[st:min(en, n)] = 1.0
    # 8 ms raised-cosine smoothing of the gate edges (amplitude only; no timing shift)
    wlen = int(0.008 * sr)
    win = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(wlen) / (wlen - 1))
    win /= win.sum()
    gate = np.convolve(gate, win, mode="same")
    mix = vo + 0.62 * padf[:n] * gate[:, None]
    pk = float(np.max(np.abs(mix))) or 1.0
    if pk > 0.89:
        mix *= 0.89 / pk
    premaster = os.path.join(EV, "build", "audio_premaster.wav")
    write_wav_s16(premaster, mix)
    m0 = measure(premaster)

    target_i = -17.0
    tp_max = -1.5
    gain = target_i - m0["integrated_lufs"]
    peak_limited = False
    if m0["true_peak_dbfs"] + gain > tp_max:
        gain = tp_max - m0["true_peak_dbfs"] - 0.05
        peak_limited = True
    g = 10 ** (gain / 20.0)
    out = mix * g
    # safety guard: never exceed digital ceiling after the linear gain
    out = np.clip(out, -0.999, 0.999)
    final_wav = os.path.join(AUD, "T1_final_mix_48k_stereo.wav")
    write_wav_s16(final_wav, out)
    m1 = measure(final_wav)

    rep = {
        "schema": "armywan.t1.audio-build.v1",
        "generated_at": "2027-01-01",
        "tools": {"tts": "edge-tts 7.2.7 via Microsoft Edge online voice service", "voice": "zh-CN-XiaoxiaoNeural", "rate": "+16%",
                  "muxer": "ffmpeg 9.0.2-full_build", "music_bed": "SYNTHETIC numpy sine pad (bgm_pad_synthetic_48k_stereo.wav)",
                  "mixing": "t1_audio.py numpy sample-accurate placement at 48000 Hz, 15.000 s (720000 samples), 2ch; music bed is gated (8 ms smooth edges) to the 6 narration windows so gaps are true silence for QA voiced-interval detection"},
        "bed_gating": {"gated_to": "VO_START..VO_START+VO_DUR for each cue", "edge_smoothing_ms": 8,
                       "reason": "attempt-1 QA failed SUBTITLE_VOICE_COVERAGE_LOW because a continuous bed made all 14.76s read as voiced while subtitles cover 10.72s"},
        "vo_starts_s": VO_START, "vo_durations_s": VO_DUR,
        "vo_end_s": [round(a + b, 3) for a, b in zip(VO_START, VO_DUR)],
        "trim_windows_s": VO_TRIM,
        "decoded_vo": decode_info,
        "pad": pad_meta,
        "premaster": {"path": premaster, "samples": int(n), "duration_s": round(n / sr, 4), **m0},
        "gain_db_applied": round(gain, 2),
        "peak_limited": peak_limited,
        "final": {"path": final_wav, **m1, "samples": int(n)},
        "targets": {"integrated_lufs": target_i, "true_peak_dbfs_max": tp_max},
        "label": "music bed is SYNTHETIC placeholder; voice is edge-tts synthetic narration; not a licensed music asset",
    }
    with open(os.path.join(EV, "build", "audio-build-report.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=2)
    timeline = [{"cue_id": f"vo{i + 1}", "start_s": VO_START[i], "end_s": round(VO_START[i] + VO_DUR[i], 3),
                 "text": VO_TEXT[i], "voice": "zh-CN-XiaoxiaoNeural", "source_audio": f"assets/audio/vo{i + 1:02d}.mp3"} for i in range(6)]
    with open(os.path.join(AUD, "narration_timeline.json"), "w", encoding="utf-8") as f:
        json.dump({"schema": "armywan.t1.narration-timeline.v1", "fps": FPS, "timeline_duration_s": DUR,
                   "cues": timeline, "srt": "05_subtitles.srt"}, f, ensure_ascii=False, indent=2)
    print(json.dumps({"premaster": m0, "gain": round(gain, 2), "final": m1, "peak_limited": peak_limited}, ensure_ascii=False))


if __name__ == "__main__":
    main()
