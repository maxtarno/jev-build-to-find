"""Pilot step 2: a Choice among the screen's top 60 marks at each step, with the partial sketch."""
from __future__ import annotations

import concurrent.futures as cf
import json
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import jev
from marks import crop, find_marks

HERE = Path(__file__).resolve().parent
TOP = 60


def choose(img, boxes, idx, sketch, seed, ask):
    order = idx[:]
    random.Random(seed).shuffle(order)
    A = jev.Assets()
    crit = {f"option_{n + 1}": A.add(crop(img, boxes[i])) for n, i in enumerate(order)}
    crit["none"] = "None of the options could be the finished logo."
    r = jev.ask({"sketch": A.add(sketch)}, {"pick": {"type": "choice", "instructions": ask, "criteria": crit}}, A, tag=f"probe choice s{seed}")
    pr = r["answers"]["pick"]["probabilities"]
    return {i: pr[f"option_{n + 1}"] for n, i in enumerate(order)} | {"none": pr["none"]}


def main(style, seed=0, only=()):
    d = json.loads((HERE / f"results/pilot-{style}-{seed}.json").read_text())
    img = Image.open(HERE / "input/puzzle.jpg").convert("RGB")
    boxes = find_marks(img)
    t = d["target"]
    ask = ("`sketch` is an unfinished drawing of a logo: some of its lines are still missing. "
           "Which option could be the finished logo? It may be drawn as a thin outline in a different colour.")
    for row in d["rows"]:
        k = row["k"]
        if only and k not in only:
            continue
        p = np.array(row["noul"])
        idx = [int(i) for i in np.argsort(-p)[:TOP]]
        sketch = Image.open(HERE / f"results/sketch-{style}-{seed}-{k:02d}.png").convert("RGB")
        with cf.ThreadPoolExecutor(3) as ex:
            runs = list(ex.map(lambda s: choose(img, boxes, idx, sketch, s, ask), range(3)))
        avg = {i: np.mean([r[i] for r in runs]) for i in idx}
        none = np.mean([r["none"] for r in runs])
        ranked = sorted(idx, key=lambda i: -avg[i])
        lp = avg.get(t, None)
        print(f"{style} {k:2d}/27: logo in top {TOP}: {t in idx}; Choice logo {lp if lp is None else round(float(lp), 3)}, "
              f"rank {ranked.index(t) + 1 if t in idx else '-'}; top {[round(float(avg[i]), 2) for i in ranked[:5]]}; none {none:.2f}   ${jev.spend():.3f}")


if __name__ == "__main__":
    main(sys.argv[1], 0, tuple(int(x) for x in sys.argv[2].split(",")) if len(sys.argv) > 2 else ())
