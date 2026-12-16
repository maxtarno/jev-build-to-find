"""Build docs/data.js for the explainer page from the saved runs. Makes no Jev calls.
Run from the repo root: python site/export.py"""
from __future__ import annotations

import base64
import glob
import io
import json
import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build_search as B  # noqa: E402
import control as C  # noqa: E402
import inputs  # noqa: E402
import puzzles as P  # noqa: E402
import strokes as S  # noqa: E402
from marks import find_marks  # noqa: E402

DOCS = ROOT / "docs"


def png_url(arr: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def families(img: Image.Image, n: int, radius: int = 7) -> list[int]:
    """The direction family of each edge, labelled exactly as strokes.edges labels them (it numbers the
    vertical edges first, then the falling ones, then the rising ones)."""
    a = np.asarray(img.convert("RGB")).astype(int)
    sk = S.thin(a.sum(2) < 200)
    fam = np.zeros(sk.shape, int)
    for y, x in zip(*np.nonzero(sk)):
        py, px = np.nonzero(sk[max(0, y - radius):y + radius + 1, max(0, x - radius):x + radius + 1])
        if len(py) < 3:
            continue
        w, v = np.linalg.eigh(np.cov(np.stack([px, py])))
        ang = np.degrees(np.arctan2(v[1, 1], v[0, 1])) % 180
        if w[1] < 2.5 * max(w[0], 1e-6):
            continue
        fam[y, x] = 1 + int(min(range(3), key=lambda k: min(abs(ang - (90, 30, 150)[k]), 180 - abs(ang - (90, 30, 150)[k]))))
    out = []
    for f in (1, 2, 3):
        lab, k = ndi.label(fam == f, structure=np.ones((3, 3)))
        sizes = ndi.sum(np.ones_like(lab), lab, range(1, k + 1))
        out += [f - 1] * int((np.array(sizes) >= 8).sum())
    assert len(out) == n, (len(out), n)
    return out


def shape_map(img: Image.Image):
    owner, n = S.edges(img)
    a = np.asarray(img.convert("RGB")).astype(int)
    ink = a.sum(2) < 200
    m = np.zeros(owner.shape + (3,), np.uint8)
    m[..., 0] = owner
    m[..., 1] = ink * 255
    fam = families(img, n)  # 0 vertical, 1 falling (down to the right on screen), 2 rising
    return {"png": png_url(m), "n": int(n), "w": int(owner.shape[1]), "h": int(owner.shape[0]), "fam": fam}, owner, n


def patches(base: np.ndarray, var: np.ndarray):
    diff = np.abs(base.astype(int) - var.astype(int)).sum(2) > 0
    lab, _ = ndi.label(ndi.binary_dilation(diff, iterations=3))
    out = []
    for sl in ndi.find_objects(lab):
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        out.append({"x": int(x0), "y": int(y0), "png": png_url(var[y0:y1, x0:x1])})
    return out


def steps_out(steps, target):
    out = []
    for st in steps:
        p = np.array(st["noul"])
        top = [int(i) for i in np.argsort(-p)[:B.TOP]]
        rank = int((p > p[target]).sum()) + 1
        cand = sorted(((int(i), round(v, 4)) for i, v in st["choice"].items()), key=lambda t: -t[1])
        # the five marks carried into the next Choice, worked out as build_search does: full-precision shares,
        # ties in option order
        keep = [int(i) for i in sorted(st["choice"], key=lambda i: -st["choice"][i])[:B.KEEP]]
        out.append({"k": st["k"], "none": round(st["none"], 4), "cand": cand, "screen": top, "keep": keep,
                    "tn": round(float(p[target]), 3), "tr": rank})
    return out


def main():
    inputs.ensure()
    img0 = Image.open(ROOT / "input/puzzle.jpg").convert("RGB")
    base = np.asarray(img0)
    shutil.copy(ROOT / "input/puzzle.jpg", DOCS / "puzzle.jpg")

    data = {"puzzles": {}, "shapes": {}, "runs": []}
    data["puzzles"]["posted"] = {"boxes": [v for b in find_marks(img0) for v in b], "patches": []}
    logo = Image.open(ROOT / "input/logo.png").convert("RGB")
    data["shapes"]["logo"], owner, n = shape_map(logo)
    for kind in ("cube", "stairs"):
        data["shapes"][kind], _, _ = shape_map(C.shape(kind))

    files = sorted(glob.glob(str(ROOT / "results/run-*.json")))
    order = {"posted": 0, "moved": 1, "fresh": 2}
    runs = [json.load(open(f)) for f in files]
    runs.sort(key=lambda d: (order[d["puzzle"].rstrip("0123456789")], d["puzzle"], d["start_edge"]))
    for d in runs:
        name = d["puzzle"]
        if name not in data["puzzles"]:
            seed = int(name.lstrip("movedfresh"))
            var, _ = P.make(img0, 1, seed)
            data["puzzles"][name] = {"boxes": [v for b in find_marks(var) for v in b],
                                     "patches": patches(base, np.asarray(var))}
        lk, lm = B.lock_at(d["steps"])
        st = steps_out(d["steps"], d["target"])
        # the page recomputes the lock from rounded shares: check it agrees
        rk, rm = B.lock_at([{"k": s["k"], "choice": {str(i): v for i, v in s["cand"]}} for s in st])
        assert (rk, rm) == (lk, lm), (name, d["start_edge"], lk, lm, rk, rm)
        data["runs"].append({"id": f"{name}-e{d['start_edge']:02d}", "group": name.rstrip("0123456789"),
                             "puzzle": name, "shape": "logo", "start": d["start_edge"], "order": d["order"],
                             "target": d["target"], "truth": d["truth_box"], "lock": [lk, lm], "steps": st})
    ctrl = json.load(open(ROOT / "results/control.json"))
    for kind in ("cube", "stairs"):
        c = ctrl[kind]
        lk, lm = B.lock_at(c["steps"])
        st = steps_out(c["steps"], c["target"])
        rk, rm = B.lock_at([{"k": s["k"], "choice": {str(i): v for i, v in s["cand"]}} for s in st])
        assert (rk, rm) == (lk, lm), (kind, lk, lm, rk, rm)
        data["runs"].append({"id": f"control-{kind}", "group": "control", "puzzle": "posted", "shape": kind,
                             "start": 1, "order": c["order"], "target": c["target"], "truth": list(P.LOGO_BOX),
                             "lock": [lk, lm], "steps": st})
    show = json.load(open(ROOT / "results/run-posted-e01.json"))
    data["noul"] = {str(s["k"]): [int(round(v * 100)) for v in s["noul"]] for s in show["steps"]}
    (DOCS / "data.js").write_text("window.JEV=" + json.dumps(data, separators=(",", ":")) + ";\n")
    # the game page needs only the posted puzzle, the logo and the 6 runs on it (to answer offline)
    play = {"puzzles": {"posted": data["puzzles"]["posted"]}, "shapes": {"logo": data["shapes"]["logo"]},
            "runs": [r for r in data["runs"] if r["group"] == "posted"],
            "spots": [{"seed": s, "recorded": any(r["puzzle"].endswith(str(s)) for r in data["runs"])} for s in P.GAME_SPOTS]}
    (DOCS / "play-data.js").write_text("window.JEV=" + json.dumps(play, separators=(",", ":")) + ";\n")
    # the "move the logo" puzzles, one file each, fetched when a visitor picks one
    spots = DOCS / "spots"
    shutil.rmtree(spots, ignore_errors=True)
    spots.mkdir()
    for seed in P.GAME_SPOTS:
        var, truth = P.make(img0, 1, seed)
        boxes = find_marks(var)
        name = next((n for n in data["puzzles"] if n.endswith(str(seed))), None)
        spot = {"seed": seed, "target": P.match(boxes, truth)[0], "truth": list(truth[0]),
                "puzzle": data["puzzles"][name] if name else {"boxes": [v for b in boxes for v in b],
                                                            "patches": patches(base, np.asarray(var))},
                "runs": [r for r in data["runs"] if r["puzzle"] == name]}
        assert spot["target"] is not None and len(boxes) == 1476, seed
        assert all(r["target"] == spot["target"] for r in spot["runs"]), seed
        (spots / f"{seed}.json").write_text(json.dumps(spot, separators=(",", ":")))
    print("spots", len(P.GAME_SPOTS), "bytes", sum(f.stat().st_size for f in spots.iterdir()))
    print("play-data bytes", (DOCS / "play-data.js").stat().st_size)
    print("runs", len(data["runs"]), "puzzles", len(data["puzzles"]), "bytes", (DOCS / "data.js").stat().st_size)
    for r in data["runs"]:
        print(r["id"], "lock", r["lock"], "target", r["target"], "patches", len(data["puzzles"][r["puzzle"]]["patches"]))


if __name__ == "__main__":
    main()
