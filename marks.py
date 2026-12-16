"""Cut the puzzle into its marks. No model and no logo matching: this only finds where each mark is."""
from __future__ import annotations

import numpy as np
from PIL import Image
from scipy import ndimage


def ink(img: Image.Image) -> np.ndarray:
    """How magenta each pixel is, 0 to 1 (red minus green), so black background reads as 0."""
    a = np.asarray(img.convert("RGB"), dtype=np.float32)
    return np.clip((a[..., 0] - a[..., 1]) / 255.0, 0, 1)


def find_marks(img: Image.Image, thresh: float = 0.3, min_side: int = 10, max_side: int = 60) -> list[tuple[int, int, int, int]]:
    """Bounding boxes (x, y, w, h) of every connected magenta mark of a plausible size."""
    mask = ndimage.binary_closing(ink(img) > thresh, structure=np.ones((2, 2)))
    lab, _ = ndimage.label(mask, structure=np.ones((3, 3)))
    boxes = []
    for sl in ndimage.find_objects(lab):
        y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
        if min_side <= y1 - y0 <= max_side and min_side <= x1 - x0 <= max_side:
            boxes.append((int(x0), int(y0), int(x1 - x0), int(y1 - y0)))
    return boxes


def crop(img: Image.Image, box, side: int = 280, pad: float = 0.35) -> Image.Image:
    """A square crop around one mark, with a margin, scaled to `side` px (Jev's minimum is 280)."""
    x, y, w, h = box
    s = int(max(w, h) * (1 + 2 * pad))
    left, top = int(x + w / 2 - s / 2), int(y + h / 2 - s / 2)
    return img.convert("RGB").crop((left, top, left + s, top + s)).resize((side, side), Image.LANCZOS)
