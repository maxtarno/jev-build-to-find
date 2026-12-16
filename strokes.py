"""Split the TypeSafe logo into its straight edges, so it can be drawn a few lines at a time."""
from __future__ import annotations

import numpy as np
from PIL import Image
from scipy import ndimage as ndi


def thin(mask: np.ndarray) -> np.ndarray:
    """Zhang-Suen thinning: the one-pixel centre line of a binary shape."""
    img = np.pad(mask.astype(np.uint8), 1)
    while True:
        changed = False
        for step in (0, 1):
            P = [np.roll(np.roll(img, -dy, 0), -dx, 1) for dy, dx in
                 ((-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1))]
            B = sum(P)
            A = sum((P[i] == 0) & (P[(i + 1) % 8] == 1) for i in range(8))
            if step == 0:
                c = (P[0] * P[2] * P[4] == 0) & (P[2] * P[4] * P[6] == 0)
            else:
                c = (P[0] * P[2] * P[6] == 0) & (P[0] * P[4] * P[6] == 0)
            kill = (img == 1) & (B >= 2) & (B <= 6) & (A == 1) & c
            if kill.any():
                img[kill] = 0
                changed = True
        if not changed:
            return img[1:-1, 1:-1].astype(bool)


def edges(logo: Image.Image, radius: int = 7):
    """Label every dark logo pixel with the straight edge it belongs to.
    Skeleton pixels get a direction from the principal axis of their neighbourhood; the logo is isometric,
    so directions fall into three families (vertical, rising, falling). Connected runs of one family are
    the edges; every dark pixel takes the edge of its nearest skeleton pixel."""
    a = np.asarray(logo.convert("RGB")).astype(int)
    ink = a.sum(2) < 200
    sk = thin(ink)
    ys, xs = np.nonzero(sk)
    fam = np.zeros(sk.shape, int)
    for y, x in zip(ys, xs):
        y0, y1, x0, x1 = max(0, y - radius), y + radius + 1, max(0, x - radius), x + radius + 1
        py, px = np.nonzero(sk[y0:y1, x0:x1])
        if len(py) < 3:
            continue
        cov = np.cov(np.stack([px, py]))
        w, v = np.linalg.eigh(cov)
        dx, dy = v[:, 1]
        ang = np.degrees(np.arctan2(dy, dx)) % 180
        if w[1] < 2.5 * max(w[0], 1e-6):  # a corner or junction: no clear direction
            continue
        fam[y, x] = 1 + int(min(range(3), key=lambda k: min(abs(ang - (90, 30, 150)[k]), 180 - abs(ang - (90, 30, 150)[k]))))
    labels = np.zeros(sk.shape, int)
    n = 0
    for f in (1, 2, 3):
        lab, k = ndi.label(fam == f, structure=np.ones((3, 3)))
        sizes = ndi.sum(np.ones_like(lab), lab, range(1, k + 1))
        for j, s in enumerate(sizes, 1):
            if s >= 8:
                n += 1
                labels[lab == j] = n
    # every ink pixel joins its nearest labelled skeleton pixel
    # every pixel that isn't plain background (ink plus its anti-aliased rim) joins its nearest edge,
    # so a hidden edge leaves no faint outline behind
    pink = np.array([229, 81, 186])
    drawn = np.abs(a - pink).sum(2) > 12
    dist, (iy, ix) = ndi.distance_transform_edt(labels == 0, return_indices=True)
    owner = labels[iy, ix] * drawn
    return owner, n


def render(logo: Image.Image, owner: np.ndarray, shown: set[int]) -> Image.Image:
    """The logo with only the edges in `shown` drawn: black strokes on the logo's pink."""
    a = np.asarray(logo.convert("RGB")).copy()
    pink = np.array([229, 81, 186], np.uint8)
    hide = (owner > 0) & ~np.isin(owner, list(shown) or [-1])
    a[hide] = pink
    # ink pixels no edge claimed (corners) are drawn only once a neighbouring edge is
    return Image.fromarray(a)


def adjacency(owner: np.ndarray, n: int) -> dict[int, set[int]]:
    """Edges whose pixels touch."""
    adj = {i: set() for i in range(1, n + 1)}
    for i in range(1, n + 1):
        grown = ndi.binary_dilation(owner == i, iterations=3)
        for j in np.unique(owner[grown]):
            if j and j != i:
                adj[i].add(int(j))
    return adj


def pen_order(owner: np.ndarray, n: int, start: int) -> list[int]:
    """A connected drawing order: each next edge touches one already drawn (nearest-first by label)."""
    adj = adjacency(owner, n)
    order, seen = [start], {start}
    while len(order) < n:
        nxt = sorted({j for i in order for j in adj[i]} - seen) or sorted(set(range(1, n + 1)) - seen)
        order.append(nxt[0])
        seen.add(nxt[0])
    return order


def render_outline(logo: Image.Image, owner: np.ndarray, shown: set[int], ink_rgb=(230, 40, 140), width: int = 2) -> Image.Image:
    """The shown part of the logo drawn the way the puzzle draws it: a thin magenta outline on black."""
    a = np.asarray(logo.convert("RGB")).astype(int)
    ink = a.sum(2) < 200
    U = ink & np.isin(owner, list(shown) or [-1])
    edge = U & ~ndi.binary_erosion(U, iterations=width)
    edge = ndi.binary_dilation(edge, iterations=1)
    out = np.zeros(a.shape, np.uint8)
    out[edge] = ink_rgb
    return Image.fromarray(out)
