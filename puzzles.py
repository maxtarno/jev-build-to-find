"""Test puzzles with 0 to 5 logos, made from the posted puzzle.

The logo's original spot gets an ordinary filled icon, so nothing marks where it was. Each copy replaces
one existing filled icon (no black square around it) at a random size between 85% and 115%, so copies
are not pixel-identical. Copies are at least 120 px apart.
"""
from __future__ import annotations

import random

from PIL import Image, ImageDraw

from marks import find_marks, ink

LOGO_BOX = (1176, 600, 21, 28)  # where the logo sits in the posted puzzle (found by find_logo.py)
COUNTS = (0, 1, 2, 3, 5)
DEV = {k: [3000 + 10 * k + i for i in range(4)] for k in COUNTS}   # used to choose the counting rule
TEST = {k: [5000 + 10 * k + i for i in range(6)] for k in COUNTS}  # first test (single screen, single Choice)
TEST2 = {k: [7000 + 10 * k + i for i in range(6)] for k in COUNTS}  # fresh puzzles for the final method
# the drawing game's "move the logo" puzzles: the 12 one-logo puzzles the search was run on, and 12 more
GAME_SPOTS = tuple(range(7010, 7022)) + tuple(range(9000, 9011)) + (9012,)


def _filled(fg, box) -> float:
    x, y, w, h = box
    return float((fg[y:y + h, x:x + w] > 0.3).mean())


def _centre(b):
    return b[0] + b[2] / 2, b[1] + b[3] / 2


def make(img: Image.Image, k: int, seed: int, scales=(0.85, 1.15)):
    """The posted puzzle with its logo replaced by an ordinary icon and k logos placed at random.
    Returns (image, list of logo boxes)."""
    rng = random.Random(seed)
    img = img.convert("RGB")
    fg = ink(img)
    x, y, w, h = LOGO_BOX
    m = 2
    blobs = [b for b in find_marks(img) if _filled(fg, b) >= 0.6 and abs(b[2] - w) <= 8 and abs(b[3] - h) <= 8]
    logo = img.crop((x - m, y - m, x + w + m, y + h + m))
    out = img.copy()
    d = ImageDraw.Draw(out)

    filler = rng.choice(blobs)
    d.rectangle((x - m, y - m, x + w + m, y + h + m), fill=(0, 0, 0))
    fp = img.crop((filler[0] - m, filler[1] - m, filler[0] + filler[2] + m, filler[1] + filler[3] + m))
    out.paste(fp, (int(x + w / 2 - fp.width / 2), int(y + h / 2 - fp.height / 2)))

    pool = [b for b in blobs if b != filler]
    rng.shuffle(pool)
    placed = []
    for b in pool:
        if len(placed) == k:
            break
        cx, cy = _centre(b)
        if (cx - x - w / 2) ** 2 + (cy - y - h / 2) ** 2 < 80 ** 2:
            continue
        if any((cx - _centre(p)[0]) ** 2 + (cy - _centre(p)[1]) ** 2 < 120 ** 2 for p in placed):
            continue
        s = rng.uniform(*scales)
        patch = logo.resize((round(logo.width * s), round(logo.height * s)), Image.LANCZOS)
        d.rectangle((b[0] - m, b[1] - m, b[0] + b[2] + m, b[1] + b[3] + m), fill=(0, 0, 0))
        out.paste(patch, (int(cx - patch.width / 2), int(cy - patch.height / 2)))
        lw, lh = round(w * s), round(h * s)
        placed.append((int(cx - lw / 2), int(cy - lh / 2), lw, lh))
    if len(placed) < k:
        raise ValueError(f"seed {seed}: room for {len(placed)} logos, not {k}")
    return out, placed


def match(boxes, logos, tol=6):
    """Index of the mark at each logo's position (None if segmentation merged or split it)."""
    out = []
    for lb in logos:
        lx, ly = _centre(lb)
        near = [i for i, b in enumerate(boxes) if abs(_centre(b)[0] - lx) <= tol and abs(_centre(b)[1] - ly) <= tol]
        out.append(near[0] if near else None)
    return out
