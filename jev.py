"""A small Jev client for image questions. Reads TYPESAFE_API_KEY from the environment.

Every request is appended to calls.jsonl (question shapes, answers and token counts; image bytes are
left out), and spend() totals it, so a run can stop itself before it costs more than you meant.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import threading
import time
import uuid
from pathlib import Path

import httpx
from PIL import Image

URL = "https://api.typesafe.ai/v1/systemone"
MODEL = "jev-latest"
PRICE_PER_TOKEN = 0.042 / 1_000_000  # input tokens; output is free (docs.typesafe.ai/models)
LOG = Path(__file__).resolve().parent / "calls.jsonl"
BUDGET_USD = float(os.environ.get("JEV_BUDGET_USD", "1.00"))

_client = httpx.Client(timeout=180.0)


class Assets:
    """The images for one request. Each gets a fresh UUID reference, as the image docs recommend."""

    def __init__(self):
        self.assets: dict[str, dict] = {}

    def add(self, img: Image.Image) -> str:
        img = img.convert("RGB")
        if max(img.size) > 1568:  # Jev's largest allowed side
            s = 1568 / max(img.size)
            img = img.resize((round(img.width * s), round(img.height * s)), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, "PNG")
        ref = str(uuid.uuid4())
        self.assets[ref] = {"type": "image", "format": "png", "data_base64": base64.b64encode(buf.getvalue()).decode()}
        return ref


_tokens = None  # logged input tokens, read from LOG once and then kept up to date in memory
_lock = threading.Lock()


def spend() -> float:
    global _tokens
    with _lock:
        if _tokens is None:
            _tokens = sum(json.loads(l).get("input_tokens") or 0 for l in LOG.open()) if LOG.exists() else 0
        return _tokens * PRICE_PER_TOKEN


def _without_pixels(obj):
    if isinstance(obj, dict):
        return {k: ("<image>" if k == "data_base64" else _without_pixels(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_without_pixels(v) for v in obj]
    return obj


def ask(state, questions: dict, assets: Assets, tag: str = "") -> dict:
    """One System One request with images turned on. Returns the parsed response."""
    if spend() >= BUDGET_USD:
        raise RuntimeError(f"stopping: logged spend has reached ${BUDGET_USD:.2f} (raise JEV_BUDGET_USD to continue)")
    # requests already in flight on other threads still finish, so a run can pass the cap by one screen (~2 cents)
    if not os.environ.get("TYPESAFE_API_KEY"):
        raise SystemExit("Set TYPESAFE_API_KEY to your TypeSafe API key first.")
    payload = {"model": MODEL, "state": state, "questions": questions, "assets": assets.assets}
    headers = {"Authorization": "Bearer " + os.environ["TYPESAFE_API_KEY"], "TypeSafe-Danger-Zone-Images": "true"}
    t0 = time.perf_counter()
    for attempt in range(6):
        try:
            r = _client.post(URL, json=payload, headers=headers)
        except httpx.TransportError:  # dropped connection or DNS hiccup: wait and try again
            if attempt == 5:
                raise
            time.sleep(2 ** attempt)
            continue
        if r.status_code not in (429, 500, 502, 503, 504):
            break
        time.sleep(2 ** attempt)
    data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {"text": r.text[:500]}
    tokens = (data.get("usage") or {}).get("input_tokens") if r.status_code == 200 else None
    spend()
    global _tokens
    with _lock, LOG.open("a") as f:
        _tokens += tokens or 0
        f.write(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "tag": tag, "status": r.status_code,
                            "seconds": round(time.perf_counter() - t0, 2), "input_tokens": tokens,
                            "questions": _without_pixels(questions), "answers": data.get("answers"),
                            "error": None if r.status_code == 200 else data}) + "\n")
    if r.status_code != 200:
        raise RuntimeError(f"Jev returned HTTP {r.status_code}: {json.dumps(data)[:300]}")
    return data


def image_hash(img: Image.Image) -> str:
    return hashlib.sha256(img.convert("RGB").tobytes()).hexdigest()[:16]
