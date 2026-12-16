"""Negative control: run the same build-to-find search with sketches of shapes that are NOT the TypeSafe
logo (an isometric cube and a staircase). If Jev locks onto the TypeSafe mark anyway, it is picking the
thin line-art mark, not following the sketch."""
from __future__ import annotations

import json
import math

import numpy as np
from PIL import Image, ImageDraw

import build_search as B
import inputs
import jev
import puzzles as P
import strokes as S
from marks import find_marks

PINK = (229, 81, 186)


def shape(kind: str) -> Image.Image:
    im = Image.new("RGB", (400, 400), PINK)
    d = ImageDraw.Draw(im)
    w = 17
    def L(pts):
        d.line(pts, fill=(23, 23, 23), width=w, joint="curve")
    c, r = (200, 200), 130
    if kind == "cube":
        v = [(c[0] + r * math.cos(math.radians(90 + 60 * i)), c[1] - r * math.sin(math.radians(90 + 60 * i))) for i in range(6)]
        L(v + [v[0]])
        for i in (1, 3, 5):
            L([c, v[i]])
    else:  # staircase: three isometric steps
        dx, dy = 52, 30
        pts = [(80, 300)]
        for i in range(3):
            x, y = pts[-1]
            pts += [(x, y - 60), (x + dx, y - 60 - dy)]
        x, y = pts[-1]
        pts += [(x, y + 180), (80 + dx * 0, 300 + 0)]
        L(pts)
        L([(80, 300), (80 + dx, 300 + dy), (x + dx, y + 180 + dy)])
        L([(x, y + 180), (x + dx, y + 180 + dy)])
    return im


def main():
    inputs.ensure()
    img = Image.open(B.HERE / "input/puzzle.jpg").convert("RGB")
    boxes = find_marks(img)
    target = P.match(boxes, [P.LOGO_BOX])[0]
    out = {}
    for kind in ("cube", "stairs"):
        logo = shape(kind)
        logo.save(B.RESULTS / f"control-{kind}.png")
        owner, n = S.edges(logo)
        order = S.pen_order(owner, n, 1)
        steps, prev = [], []
        for k in list(range(2, n, 2)) + [n]:
            sketch = S.render_outline(logo, owner, set(order[:k]), ink_rgb=B.INK)
            sketch.save(B.RESULTS / f"control-{kind}-{k:02d}.png")
            p = B.screen(img, boxes, sketch)
            idx = list(dict.fromkeys([int(i) for i in np.argsort(-np.array(p))[:B.TOP]] + prev))
            avg, none, runs = B.choose(img, boxes, idx, sketch)
            prev = sorted(avg, key=lambda i: -avg[i])[:B.KEEP]
            ranked = sorted(avg, key=lambda i: -avg[i])
            rank = ranked.index(target) + 1 if target in avg else None
            steps.append({"k": k, "noul": p, "choice": {str(i): v for i, v in avg.items()}, "none": none, "runs": runs})
            print(f"{kind} k={k:2d}/{n}: TypeSafe mark Choice {avg.get(target, 0):.2f} rank {rank}  top {[round(avg[i], 2) for i in ranked[:3]]}  none {none:.2f}  ${jev.spend():.3f}", flush=True)
        lk, lm = B.lock_at(steps)
        print(f"==> {kind}: {n} edges, lock {lk} on mark {lm} ({'THE TYPESAFE LOGO' if lm == target else 'not the logo' if lm is not None else 'no lock'})", flush=True)
        out[kind] = {"edges": n, "order": order, "target": target, "lock_k": lk, "lock_mark": lm, "steps": steps}
        (B.RESULTS / "control.json").write_text(json.dumps(out))


if __name__ == "__main__":
    main()
