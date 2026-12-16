"""results/build.gif: the logo drawing itself, edge by edge, next to the puzzle with each step's Choice
candidates ringed and Jev's running pick boxed.
Uses saved answers only (results/run-*.json); makes no Jev calls."""
from __future__ import annotations

import json
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFont

import build_search as B
import puzzles as P
import strokes as S
from marks import crop, find_marks

CYAN, WHITE, GREY, YELLOW = (80, 255, 255), (255, 255, 255), (150, 150, 150), (255, 220, 60)


def frames(name: str, start: int):
    d = json.loads((B.RESULTS / f"run-{name}-e{start:02d}.json").read_text())
    img0 = Image.open(B.HERE / "input/puzzle.jpg").convert("RGB")
    img = img0 if name == "posted" else P.make(img0, 1, int(name.replace("moved", "").replace("fresh", "")))[0]
    boxes = find_marks(img)
    logo = Image.open(B.HERE / "input/logo.png").convert("RGB")
    owner, n = S.edges(logo)
    lock_k, lock_m = B.lock_at(d["steps"])
    scale = 0.62
    pw, ph = int(img.width * scale), int(img.height * scale)
    side = ph
    W, H = side + pw + 30, ph + 80 + 135
    big, mid = ImageFont.load_default(size=34), ImageFont.load_default(size=24)
    dim = ImageEnhance.Brightness(img).enhance(0.22)
    acc = {}
    out = []
    for st in d["steps"]:
        k = st["k"]
        for m, p in st["choice"].items():
            acc[m] = acc.get(m, 0) + p
        lead = sorted(acc.items(), key=lambda kv: -kv[1])
        (m1, a1), (m2, a2) = lead[0], lead[1]
        cand = [int(m) for m in st["choice"]]
        canvas = Image.new("RGB", (W, H), (0, 0, 0))
        sketch = S.render_outline(logo, owner, set(d["order"][:k]), ink_rgb=B.INK).resize((side, side), Image.LANCZOS)
        canvas.paste(sketch, (10, 80))
        pz = dim.copy()
        bright = img.copy()
        mask = Image.new("L", img.size, 0)
        md = ImageDraw.Draw(mask)
        for i in cand:
            x, y, w, h = boxes[i]
            md.rectangle((x - 3, y - 3, x + w + 3, y + h + 3), fill=255)
        pz.paste(bright, (0, 0), mask)
        pd = ImageDraw.Draw(pz)
        for i in cand:
            x, y, w, h = boxes[i]
            r = max(w, h) * 0.9
            pd.ellipse((x + w / 2 - r, y + h / 2 - r, x + w / 2 + r, y + h / 2 + r), outline=YELLOW, width=2)
        x, y, w, h = boxes[int(m1)]
        locked = lock_k is not None and k >= lock_k
        pd.rectangle((x - 12, y - 12, x + w + 12, y + h + 12), outline=CYAN, width=5 if locked else 3)
        canvas.paste(pz.resize((pw, ph), Image.LANCZOS), (side + 20, 80))
        z = crop(img, boxes[int(m1)], side=110, pad=0.6)
        canvas.paste(z, (W - 120, ph + 92))
        cd = ImageDraw.Draw(canvas)
        cd.rectangle((W - 121, ph + 91, W - 10, ph + 202), outline=CYAN, width=3)
        cd.text((14, 18), f"Edges drawn: {k} of {n}", font=big, fill=WHITE)
        cd.text((side + 20, 18), f"Jev's candidates: {len(cand)} of {len(boxes):,} marks", font=big, fill=WHITE)
        share = a1 / sum(acc.values())
        status = (f"Locked at {lock_k} of {n} edges" if locked else "Running pick, not locked yet")
        cd.text((14, ph + 110), f"Jev's running pick (cyan box): {share:.0%} of its picks so far, next best {a2 / sum(acc.values()):.0%}.",
                font=mid, fill=WHITE)
        cd.text((14, ph + 150), status,
                font=mid, fill=CYAN if locked else GREY)
        out.append(canvas)
    return out


def _no_calls(*args, **kwargs):
    raise SystemExit("make_build_gif.py only uses saved answers")


def main(name="posted", start=1):
    B.jev.ask = _no_calls
    B.inputs.ensure()
    fs = frames(name, start)
    fs = [f.resize((f.width * 3 // 4, f.height * 3 // 4), Image.LANCZOS) for f in fs]
    durations = [900] * (len(fs) - 1) + [3500]
    fs[0].save(B.RESULTS / "build.gif", save_all=True, append_images=fs[1:], duration=durations, loop=0)
    fs[-1].save(B.RESULTS / "build-last.png")
    fs[3].save(B.RESULTS / "build-step4.png")
    print("results/build.gif", fs[0].size, len(fs))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "posted", int(sys.argv[2]) if len(sys.argv) > 2 else 1)
