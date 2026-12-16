"""Pilot: how many edges of the logo does Jev need before the real logo stands out among 1,476 marks?"""
from __future__ import annotations

import concurrent.futures as cf
import json
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import jev
import strokes as S
from marks import crop, find_marks

HERE = Path(__file__).resolve().parent
LOGO_BOX = (1176, 600, 21, 28)
ASK_CONTAIN = ("`sketch` is part of a logo, drawn so far: some of its lines are still missing. "
               "If this mark is that logo, every line in `sketch` appears in the mark, and the mark may have more. "
               "Does this mark contain the drawing in `sketch`?")
ASK = ("`sketch` is an unfinished drawing of a logo: only some of its lines are drawn so far. "
       "Could this mark be the finished version of that logo? It may be drawn as a thin outline in a different colour.")


def screen(img, boxes, sketch, tag, ask=None):
    ask = ask or ASK
    def one(start):
        A = jev.Assets()
        qs = {f"m{j:02d}": {"type": "noul", "instructions": f"The mark: {A.add(crop(img, b))}. {ask}"}
              for j, b in enumerate(boxes[start:start + 60])}
        ans = jev.ask({"sketch": A.add(sketch)}, qs, A, tag=f"{tag}@{start}")["answers"]
        return [ans[f"m{j:02d}"]["noul"] for j in range(len(qs))]
    with cf.ThreadPoolExecutor(8) as ex:
        return [p for part in ex.map(one, range(0, len(boxes), 60)) for p in part]


def main(order_seed=0, steps=(3, 6, 9, 13, 18, 27), style="bands"):
    import inputs
    inputs.ensure()
    img = Image.open(HERE / "input/puzzle.jpg").convert("RGB")
    logo = Image.open(HERE / "input/logo.png").convert("RGB")
    boxes = find_marks(img)
    target = next(i for i, b in enumerate(boxes) if tuple(b) == LOGO_BOX)
    owner, n = S.edges(logo)
    order = list(range(1, n + 1))
    random.Random(order_seed).shuffle(order)
    if style == "outline":
        order = S.pen_order(owner, n, order[0])
    out = Path(HERE / "results"); out.mkdir(exist_ok=True)
    rows = []
    for k in steps:
        if style == "outline":
            sketch = S.render_outline(logo, owner, set(order[:k]), ink_rgb=(218, 28, 114))
            p = screen(img, boxes, sketch, f"pilot2 o{order_seed} k{k}", ASK_CONTAIN)
        else:
            sketch = S.render(logo, owner, set(order[:k]))
            p = screen(img, boxes, sketch, f"pilot o{order_seed} k{k}")
        sketch.save(out / f"sketch-{style}-{order_seed}-{k:02d}.png")
        ranks = np.argsort(-np.array(p))
        rank = int(np.where(ranks == target)[0][0]) + 1
        rows.append({"k": k, "of": n, "noul": p, "logo_p": p[target], "logo_rank": rank,
                     "top": [round(p[i], 3) for i in ranks[:8]]})
        print(f"{k:2d}/{n} edges: logo p {p[target]:.2f}, rank {rank}, marks at or above it {int((np.array(p) >= p[target]).sum())}, "
              f"top {[round(p[i], 2) for i in ranks[:5]]}   ${jev.spend():.3f}", flush=True)
        (out / f"pilot-{style}-{order_seed}.json").write_text(json.dumps({"order": order, "target": target, "rows": rows}))


if __name__ == "__main__":
    main(int(sys.argv[1]), tuple(int(x) for x in sys.argv[2].split(",")), sys.argv[3])
