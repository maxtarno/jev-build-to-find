"""Find the logo by building it: draw the TypeSafe logo one edge at a time, and after each step ask Jev
which of the puzzle's marks could be the finished version.

Each step: a Noul screen of every mark against the partial sketch, then one Choice (asked in 3 option
orders, averaged) among the 60 best plus the previous step's top 5.

FOUND (fixed before the first 12 runs): the first step where the top option has at least 0.3 and at least
3x the runner-up, and the same mark stays the top option at every later step.

RUNNING BELIEF and LOCK (fixed after the first 12 runs, before the 6 fresh ones):
- running belief of a mark = the sum of its Choice shares over every step so far
- LOCK = the first step where the running leader has at least 2x the runner-up's running belief, at two
  steps in a row with the same leader. A lock on the wrong mark counts as a failure.
"""
from __future__ import annotations

import concurrent.futures as cf
import hashlib
import json
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import inputs
import jev
import puzzles as P
import strokes as S
from marks import crop, find_marks

HERE = Path(__file__).resolve().parent
RESULTS, CACHE = HERE / "results", HERE / "cache"
INK = (218, 28, 114)
TOP, KEEP, CHOICES = 60, 5, 3
STEPS = list(range(2, 27, 2)) + [27]
SCREEN_ASK = ("`sketch` is part of a logo, drawn so far: some of its lines are still missing. "
              "If this mark is that logo, every line in `sketch` appears in the mark, and the mark may have more. "
              "Does this mark contain the drawing in `sketch`?")
CHOICE_ASK = ("`sketch` is an unfinished drawing of a logo: some of its lines are still missing. "
              "Which option could be the finished logo? It may be drawn as a thin outline in a different colour.")


def screen(img, boxes, sketch):
    key = hashlib.sha256(f"{jev.image_hash(img)}|{jev.image_hash(sketch)}|{SCREEN_ASK}|{jev.MODEL}".encode()).hexdigest()[:16]
    path = CACHE / f"screen-{key}.json"
    if path.exists():
        return json.loads(path.read_text())

    def one(start):
        A = jev.Assets()
        qs = {f"m{j:02d}": {"type": "noul", "instructions": f"The mark: {A.add(crop(img, b))}. {SCREEN_ASK}"}
              for j, b in enumerate(boxes[start:start + 60])}
        ans = jev.ask({"sketch": A.add(sketch)}, qs, A, tag=f"build screen@{start}")["answers"]
        return [ans[f"m{j:02d}"]["noul"] for j in range(len(qs))]

    with cf.ThreadPoolExecutor(8) as ex:
        p = [x for part in ex.map(one, range(0, len(boxes), 60)) for x in part]
    CACHE.mkdir(exist_ok=True)
    path.write_text(json.dumps(p))
    return p


def choose(img, boxes, idx, sketch):
    def once(s):
        order = idx[:]
        random.Random(s).shuffle(order)
        A = jev.Assets()
        crit = {f"option_{n + 1}": A.add(crop(img, boxes[i])) for n, i in enumerate(order)}
        crit["none"] = "None of the options could be the finished logo."
        r = jev.ask({"sketch": A.add(sketch)}, {"pick": {"type": "choice", "instructions": CHOICE_ASK, "criteria": crit}},
                    A, tag=f"build choice s{s}")
        pr = r["answers"]["pick"]["probabilities"]
        return {**{str(i): pr[f"option_{n + 1}"] for n, i in enumerate(order)}, "none": pr["none"]}

    with cf.ThreadPoolExecutor(CHOICES) as ex:
        runs = list(ex.map(once, range(CHOICES)))
    avg = {i: float(np.mean([r[str(i)] for r in runs])) for i in idx}
    return avg, float(np.mean([r["none"] for r in runs])), runs


def found_at(steps, target=None):
    """Apply the FOUND rule. Returns (step index or None, mark)."""
    for s, st in enumerate(steps):
        top = sorted(st["choice"].items(), key=lambda kv: -kv[1])
        (m, p1), (_, p2) = top[0], top[1]
        if p1 >= 0.3 and p1 >= 3 * p2 and all(max(x["choice"], key=x["choice"].get) == m for x in steps[s:]):
            return s, int(m)
    return None, None


def lock_at(steps):
    """The LOCK rule. Returns (k, mark) or (None, None)."""
    acc, streak = {}, (None, 0)
    for st in steps:
        for m, p in st["choice"].items():
            acc[m] = acc.get(m, 0) + p
        (m1, a1), (m2, a2) = sorted(acc.items(), key=lambda kv: -kv[1])[:2]
        ok = a1 >= 2 * a2
        streak = (m1, streak[1] + 1) if ok and streak[0] == m1 else ((m1, 1) if ok else (None, 0))
        if streak[1] >= 2:
            return st["k"], int(m1)
    return None, None


def run(name, img, truth_box, start_edge):
    img = img.convert("RGB")
    logo = Image.open(HERE / "input/logo.png").convert("RGB")
    owner, n = S.edges(logo)
    order = S.pen_order(owner, n, start_edge)
    boxes = find_marks(img)
    target = P.match(boxes, [truth_box])[0]
    steps, prev = [], []
    for k in STEPS:
        sketch = S.render_outline(logo, owner, set(order[:k]), ink_rgb=INK)
        p = screen(img, boxes, sketch)
        idx = list(dict.fromkeys([int(i) for i in np.argsort(-np.array(p))[:TOP]] + prev))
        avg, none, runs = choose(img, boxes, idx, sketch)
        prev = sorted(avg, key=lambda i: -avg[i])[:KEEP]
        ranked = sorted(avg, key=lambda i: -avg[i])
        steps.append({"k": k, "noul": p, "choice": {str(i): v for i, v in avg.items()}, "none": none, "runs": runs})
        lr = ranked.index(target) + 1 if target in avg else None
        print(f"{name} start {start_edge} k={k:2d}: logo Choice {avg.get(target, 0):.2f} rank {lr}  top {[round(avg[i], 2) for i in ranked[:3]]}  "
              f"none {none:.2f}  ${jev.spend():.3f}", flush=True)
    s, m = found_at(steps)
    res = {"puzzle": name, "start_edge": start_edge, "order": order, "edges": n, "target": target, "truth_box": list(truth_box),
           "found_step": None if s is None else STEPS[s], "found_mark": m, "found_right": m == target, "steps": steps}
    RESULTS.mkdir(exist_ok=True)
    (RESULTS / f"run-{name}-e{start_edge:02d}.json").write_text(json.dumps(res))
    print(f"==> {name} start {start_edge}: found at {res['found_step']} of {n} edges, right mark: {res['found_right']}", flush=True)
    return res


def main(which="first"):
    inputs.ensure()
    img0 = Image.open(HERE / "input/puzzle.jpg").convert("RGB")
    if which == "first":
        jobs = [("posted", img0, P.LOGO_BOX, e) for e in (1, 6, 11, 16, 21, 26)]
        for seed in (7010, 7011, 7012, 7013, 7014, 7015):
            im, truth = P.make(img0, 1, seed)
            jobs.append((f"moved{seed}", im, truth[0], 1))
    else:  # fresh puzzles, run after the running-belief rules were fixed on the first 12
        jobs = []
        for seed, e in zip((7016, 7017, 7018, 7019, 7020, 7021), (1, 6, 11, 16, 21, 26)):
            im, truth = P.make(img0, 1, seed)
            jobs.append((f"fresh{seed}", im, truth[0], e))
    for name, im, tb, e in jobs:
        if (RESULTS / f"run-{name}-e{e:02d}.json").exists():
            continue
        run(name, im, tb, e)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "first")
