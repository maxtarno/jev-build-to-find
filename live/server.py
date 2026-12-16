"""Live Jev for the drawing game.

The page sends what a visitor has drawn, in one of two forms, and the five marks it is carrying over from
the last step (numbers 0-1475):

- trace: the logo edges drawn so far (numbers 1-27), on the posted puzzle or on one of the puzzles in
  puzzles.GAME_SPOTS, where the logo has been moved;
- free: pen strokes (points on a 400 x 400 pad), drawn as a band as wide as the logo's lines.

The server draws the sketch the way build_search.py does (a thin magenta outline on black), asks Jev the
same two questions (a Noul screen of all 1,476 marks, then one Choice asked in 3 option orders), and returns
the answers. It holds the API key and accepts nothing but those numbers, so the key can't be used to ask Jev
anything else.

Answers are cached by sketch, and the 18 recorded runs are loaded into the cache at start.

Spend: every Jev request's tokens count against LIVE_BUDGET_USD (total, kept in LIVE_LEDGER so a restart
doesn't reset it) and LIVE_USD_PER_HOUR (across everyone). Each visitor gets LIVE_STEPS_PER_HOUR new steps
an hour, one at a time.

Run: TYPESAFE_API_KEY=... python live/server.py
"""
from __future__ import annotations

import base64
import collections
import concurrent.futures as cf
import glob
import hashlib
import ipaddress
import io
import json
import os
import random
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build_search as B  # noqa: E402  (the prompts, INK, TOP, KEEP, CHOICES)
import inputs  # noqa: E402
import puzzles as P  # noqa: E402
import strokes as S  # noqa: E402
from marks import crop, find_marks  # noqa: E402

PORT = int(os.environ.get("PORT", "8812"))
BUDGET = float(os.environ.get("LIVE_BUDGET_USD", "10"))            # stop asking Jev past this much live spend
PER_HOUR_USD = float(os.environ.get("LIVE_USD_PER_HOUR", "4"))     # live spend per hour, across everyone
PER_IP_HOUR = int(os.environ.get("LIVE_STEPS_PER_HOUR", "60"))     # new (uncached) steps per visitor per hour
BEHIND_PROXY = os.environ.get("LIVE_BEHIND_PROXY") == "1"          # Cloud Run: the visitor is the last X-Forwarded-For entry
IP_HEADER = os.environ.get("LIVE_IP_HEADER", "")
SALT = uuid.uuid4().hex  # per boot: /health's visitor hash can't be traced back to an IP                   # Render: CF-Connecting-IP, which its Cloudflare edge sets
ORIGINS = set(filter(None, os.environ.get(
    "LIVE_ORIGINS", "https://maxtarno.github.io,http://127.0.0.1:8811,http://localhost:8811").split(",")))
STATE = Path(os.environ.get("LIVE_STATE", ROOT / "live" / "state"))
LEDGER = Path(os.environ.get("LIVE_LEDGER", STATE / "spent.json"))
URL, MODEL, PRICE = "https://api.typesafe.ai/v1/systemone", "jev-latest", 0.042 / 1_000_000
N_EDGES, N_MARKS, PAD, BAND = 27, 1476, 400, 20  # BAND: the logo's line width on the 400 px pad
MAX_STROKES, MAX_POINTS = 60, 3000

http = httpx.Client(timeout=60.0)
slots = threading.BoundedSemaphore(8)  # Jev requests in flight, across every visitor
lock = threading.Lock()


class EmptyDrawing(Exception):
    pass


class OutOfCredit(Exception):
    pass


def png64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


_pending: dict[str, cf.Future] = {}
_pool = cf.ThreadPoolExecutor(4)


def once(key: str, fn):
    """Run fn once per key even when several visitors ask for the same thing at the same moment."""
    with lock:
        fut = _pending.get(key)
        if fut is None:
            fut = _pending[key] = _pool.submit(fn)
    try:
        return fut.result()
    finally:
        with lock:
            if _pending.get(key) is fut and fut.done():
                del _pending[key]


# ---------- puzzles ----------
inputs.ensure()
IMG = Image.open(ROOT / "input/puzzle.jpg").convert("RGB")
LOGO = Image.open(ROOT / "input/logo.png").convert("RGB")
OWNER, n = S.edges(LOGO)
assert n == N_EDGES, n


class Puzzle:
    """The posted puzzle (spot 0), or puzzles.make(posted, 1, spot): the logo moved to a new place."""

    def __init__(self, spot: int, base: "Puzzle | None" = None):
        img, truth = (IMG, [P.LOGO_BOX]) if spot == 0 else P.make(IMG, 1, spot)
        self.img, self.boxes, self.base = img, find_marks(img), base
        assert len(self.boxes) == N_MARKS, (spot, len(self.boxes))
        self.target = P.match(self.boxes, truth)[0]
        self._crops: dict[int, str] = {}
        self._same: dict[int, int] = {}
        if base is not None:  # a mark whose crop no moved pixel touches has the posted puzzle's crop
            changed = np.any(np.asarray(img) != np.asarray(IMG), axis=2)
            where = {b: i for i, b in enumerate(base.boxes)}
            for i, b in enumerate(self.boxes):
                x, y, w, h = b
                s = int(max(w, h) * 1.7)
                left, top = max(0, int(x + w / 2 - s / 2)), max(0, int(y + h / 2 - s / 2))
                if b in where and not changed[top:top + s + 1, left:left + s + 1].any():
                    self._same[i] = where[b]
            for i in range(N_MARKS):  # the ~11 marks the move touched; then the image can go (memory)
                if i not in self._same:
                    self._crops[i] = png64(crop(img, self.boxes[i]))
            self.img = None

    def crop64(self, i: int) -> str:
        if i in self._same:
            return self.base.crop64(self._same[i])
        if i not in self._crops:
            self._crops[i] = png64(crop(self.img, self.boxes[i]))
        return self._crops[i]


POSTED = Puzzle(0)
for _i in range(N_MARKS):  # about 15 s; a request that has to wait on these runs ~20x slower
    POSTED.crop64(_i)
SPOTS = set(P.GAME_SPOTS)
_puzzles: dict[int, Puzzle] = {0: POSTED}


def puzzle(spot: int) -> Puzzle:
    if spot not in _puzzles:
        _puzzles.setdefault(spot, once(f"p{spot}", lambda: Puzzle(spot, POSTED)))
    return _puzzles[spot]


# ---------- spend ----------
MOUNT = os.environ.get("LIVE_REQUIRE_MOUNT")  # Render: the disk at /var/data, so a restart keeps the spend total
if MOUNT and not os.path.ismount(MOUNT):
    raise SystemExit(f"{MOUNT} is not a mounted disk: the spend cap would reset on every restart")
STATE.mkdir(parents=True, exist_ok=True)
LOG = STATE / "calls.jsonl"


def _load_tokens() -> int:
    logged = sum(json.loads(l).get("tokens") or 0 for l in LOG.open()) if LOG.exists() else 0
    if not LEDGER.exists():
        return logged
    try:
        kept = int(json.loads(LEDGER.read_text())["tokens"])
    except (OSError, ValueError, KeyError, TypeError) as e:  # never start again from $0 by accident
        raise SystemExit(f"can't read the spend ledger {LEDGER}: {type(e).__name__}") from e
    return max(logged, kept)


_tokens = _load_tokens()
_saved = [_tokens]
_ledger_lock = threading.Lock()
_hour: collections.deque = collections.deque()  # (time, tokens) of every Jev request in the last hour


def spent() -> float:
    return _tokens * PRICE


def hour_spent() -> float:
    now = time.time()
    with lock:
        while _hour and _hour[0][0] < now - 3600:
            _hour.popleft()
        return sum(t for _, t in _hour) * PRICE


def save_ledger():
    """Write the spend total if it changed (LIVE_LEDGER can be in a mounted bucket: once per step, not per request)."""
    with _ledger_lock:
        t = _tokens
        if t == _saved[0]:
            return
        try:
            LEDGER.parent.mkdir(parents=True, exist_ok=True)
            tmp = LEDGER.with_suffix(".tmp")
            tmp.write_text(json.dumps({"tokens": t, "usd": round(t * PRICE, 4)}))
            os.replace(tmp, LEDGER)  # whole file or none of it
            _saved[0] = t
        except OSError as e:
            sys.stderr.write(f"ledger write failed: {type(e).__name__}\n")


def _keep_ledger():
    while True:  # a backstop; each new step also saves before it replies
        time.sleep(3)
        save_ledger()


def ask(state_ref: str, sketch64: str, questions: dict, images: dict[str, str], kind: str) -> dict:
    """One Jev request (images on). `images` maps fresh UUID refs to base64 PNGs."""
    global _tokens
    assets = {ref: {"type": "image", "format": "png", "data_base64": b} for ref, b in images.items()}
    assets[state_ref] = {"type": "image", "format": "png", "data_base64": sketch64}
    payload = {"model": MODEL, "state": {"sketch": state_ref}, "questions": questions, "assets": assets}
    headers = {"Authorization": "Bearer " + os.environ["TYPESAFE_API_KEY"], "TypeSafe-Danger-Zone-Images": "true"}
    t0 = time.perf_counter()
    with slots:
        if spent() >= BUDGET:
            raise OutOfCredit("budget")
        for attempt in range(4):
            try:
                r = http.post(URL, json=payload, headers=headers)
            except httpx.TransportError:
                if attempt == 3:
                    raise
                time.sleep(1.5 * 2 ** attempt)
                continue
            if r.status_code not in (429, 500, 502, 503, 504):
                break
            time.sleep(1.5 * 2 ** attempt)
    ok = r.status_code == 200
    data = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    tokens = (data.get("usage") or {}).get("input_tokens") if ok else None
    with lock, LOG.open("a") as f:
        _tokens += tokens or 0
        _hour.append((time.time(), tokens or 0))
        f.write(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "kind": kind, "status": r.status_code,
                            "seconds": round(time.perf_counter() - t0, 2), "tokens": tokens}) + "\n")
    if r.status_code == 402:
        raise OutOfCredit("credits")
    if not ok:
        raise RuntimeError(f"Jev returned HTTP {r.status_code}")
    return data["answers"]


# ---------- the two questions, as build_search.screen and build_search.choose ask them ----------
_chunks: dict[tuple[str, int], list[float]] = {}  # screen parts already paid for, until the whole screen is in


def screen(pz: Puzzle, sketch64: str, key: str) -> list[float]:
    def one(start):
        if (key, start) in _chunks:
            return _chunks[(key, start)]
        refs = {str(uuid.uuid4()): pz.crop64(i) for i in range(start, min(start + 60, N_MARKS))}
        qs = {f"m{j:02d}": {"type": "noul", "instructions": f"The mark: {ref}. {B.SCREEN_ASK}"} for j, ref in enumerate(refs)}
        ans = ask(str(uuid.uuid4()), sketch64, qs, refs, "screen")
        part = _chunks[(key, start)] = [float(ans[f"m{j:02d}"]["noul"]) for j in range(len(qs))]
        return part

    with cf.ThreadPoolExecutor(8) as ex:
        out = [x for part in ex.map(one, range(0, N_MARKS, 60)) for x in part]
    for start in range(0, N_MARKS, 60):
        _chunks.pop((key, start), None)
    return out


def choose(pz: Puzzle, sketch64: str, idx: list[int]) -> tuple[dict[int, float], float]:
    def run(s):
        order = idx[:]
        random.Random(s).shuffle(order)
        refs = {str(uuid.uuid4()): pz.crop64(i) for i in order}
        crit = {f"option_{n + 1}": ref for n, ref in enumerate(refs)}
        crit["none"] = "None of the options could be the finished logo."
        ans = ask(str(uuid.uuid4()), sketch64, {"pick": {"type": "choice", "instructions": B.CHOICE_ASK, "criteria": crit}},
                  refs, "choice")
        pr = ans["pick"]["probabilities"]
        return {**{i: pr[f"option_{n + 1}"] for n, i in enumerate(order)}, "none": pr["none"]}

    with cf.ThreadPoolExecutor(B.CHOICES) as ex:
        runs = list(ex.map(run, range(B.CHOICES)))
    return {i: float(np.mean([r[i] for r in runs])) for i in idx}, float(np.mean([r["none"] for r in runs]))


# ---------- sketches ----------
def trace_sketch(edges) -> Image.Image:
    return S.render_outline(LOGO, OWNER, set(edges), ink_rgb=B.INK)


def free_mask(strokes) -> np.ndarray:
    """The strokes as a band BAND px wide with round ends, outlined the way render_outline outlines the logo."""
    im = Image.new("L", (PAD, PAD), 0)
    d = ImageDraw.Draw(im)
    r = BAND / 2
    for s in strokes:
        pts = list(zip(s[::2], s[1::2]))
        if len(pts) > 1:
            d.line(pts, fill=255, width=BAND, joint="curve")
        for x, y in (pts[0], pts[-1]):
            d.ellipse((x - r, y - r, x + r, y + r), fill=255)
    U = np.asarray(im) > 0
    edge = U & ~ndi.binary_erosion(U, iterations=2)
    return ndi.binary_dilation(edge, iterations=1)


def free_sketch(mask: np.ndarray) -> Image.Image:
    out = np.zeros((PAD, PAD, 3), np.uint8)
    out[mask] = B.INK
    return Image.fromarray(out)


# ---------- cache, seeded with the recorded runs ----------
screens: dict[str, np.ndarray] = {}
recorded_opts: dict[str, list[int]] = {}  # sketch|carry -> the options build_search asked for that step
choices: dict[str, tuple[dict[int, float], float]] = {}
CACHE = STATE / "answers.jsonl"


def skey(shown) -> str:
    return ",".join(map(str, sorted(shown)))


def options(key: str, p, carry: list[int]) -> list[int]:
    # a recorded step: the exact options build_search asked (it broke Noul ties with numpy's default sort, whose
    # tie order differs between machines). Otherwise its top 60 by Noul, ties by mark number, then the carried marks
    rec = recorded_opts.get(key + "|" + skey(carry))
    if rec is not None:
        return rec
    return list(dict.fromkeys([int(i) for i in np.argsort(-np.asarray(p), kind="stable")[:B.TOP]] + carry))


def seed():
    for path in sorted(glob.glob(str(ROOT / "results/run-*.json"))):
        r = json.load(open(path))
        name = r["puzzle"]
        spot = 0 if name == "posted" else int(name.lstrip("movedfresh"))
        if spot and spot not in SPOTS:
            continue
        prev: list[int] = []
        for st in r["steps"]:
            key = f"{spot}:" + skey(r["order"][:st["k"]])
            screens[key] = np.asarray(st["noul"], np.float32)
            idx = [int(m) for m in st["choice"]]  # the options build_search asked, in its order
            avg = {int(m): v for m, v in st["choice"].items()}
            recorded_opts[key + "|" + skey(prev)] = idx
            choices[key + "|" + ",".join(map(str, idx))] = (avg, st["none"])
            prev = sorted(idx, key=lambda i: -avg[i])[:B.KEEP]  # the carry into the next step, as build_search kept it
    if CACHE.exists():
        for line in CACHE.open():
            e = json.loads(line)
            if "noul" in e:
                screens[e["key"]] = np.asarray(e["noul"], np.float32)
            else:
                choices[e["key"]] = ({int(m): v for m, v in e["avg"].items()}, e["none"])


seed()


def _remember(entry: dict):
    with lock, CACHE.open("a") as f:
        f.write(json.dumps(entry) + "\n")


def step(req: dict) -> dict:
    t0 = time.perf_counter()
    carry = req["carry"]
    if req["mode"] == "free":
        mask = free_mask(req["strokes"])
        if not mask.any():
            raise EmptyDrawing
        pz, key = POSTED, "f:" + hashlib.md5(np.packbits(mask).tobytes()).hexdigest()
        make = lambda: png64(free_sketch(mask))  # noqa: E731
    else:
        pz = puzzle(req["spot"])
        key = f"{req['spot']}:" + skey(req["edges"])
        make = lambda: png64(trace_sketch(req["edges"]))  # noqa: E731
    sketch64 = None
    fresh = False
    if key not in screens:
        sketch64 = make()

        def run_screen():
            p = screen(pz, sketch64, key)
            screens[key] = np.asarray(p, np.float32)  # 6 KB a sketch instead of 47
            _remember({"key": key, "noul": p})
            return p

        once("s" + key, run_screen)
        fresh = True
    p = screens[key]
    idx = options(key, p, carry)
    ckey = key + "|" + ",".join(map(str, idx))
    if ckey not in choices:
        sketch64 = sketch64 or make()

        def run_choice():
            res = choose(pz, sketch64, idx)
            choices[ckey] = res
            _remember({"key": ckey, "avg": {str(i): v for i, v in res[0].items()}, "none": res[1]})
            return res

        once("c" + ckey, run_choice)
        fresh = True
    avg, none = choices[ckey]
    ranked = sorted(idx, key=lambda i: -avg[i])  # stable: ties stay in option order, as in build_search
    return {"screen": idx[:B.TOP], "noul": [round(float(x) * 100) for x in p], "cand": [[i, avg[i]] for i in ranked],
            "none": none, "keep": ranked[:B.KEEP], "target": pz.target, "cached": not fresh,
            "ms": round((time.perf_counter() - t0) * 1000)}


def is_cached(req: dict) -> bool:
    if req["mode"] == "free":
        return False  # the drawing has to be rendered to know; a cached free step costs nothing anyway
    key = f"{req['spot']}:" + skey(req["edges"])
    return key in screens and key + "|" + ",".join(map(str, options(key, screens[key], req["carry"]))) in choices


# ---------- HTTP ----------
recent: dict[str, collections.deque] = {}
busy: set[str] = set()
down_until = [0.0]


def admit(ip: str) -> str | None:
    """None if this visitor may start a new step now, else the reason they can't."""
    now = time.time()
    if now < down_until[0] or spent() >= BUDGET:
        return "budget"
    if hour_spent() >= PER_HOUR_USD:
        return "hour"
    with lock:
        if len(recent) > 20000:  # forget visitors with nothing in the last hour
            for k in [k for k, q in recent.items() if not q or q[-1] < now - 3600]:
                del recent[k]
        q = recent.get(ip)
        while q and q[0] < now - 3600:
            q.popleft()
        if q is not None and len(q) >= PER_IP_HOUR:
            return "visitor_hour"
        if ip in busy:
            return "busy"
        recent.setdefault(ip, collections.deque()).append(now)
        busy.add(ip)
        return None


def _ints(xs, lo, hi) -> bool:
    return isinstance(xs, list) and all(type(v) is int and lo <= v <= hi for v in xs)


def parse(body: bytes) -> dict:
    d = json.loads(body)
    carry = d.get("carry", [])
    if not (_ints(carry, 0, N_MARKS - 1) and len(carry) <= B.KEEP and len(set(carry)) == len(carry)):
        raise ValueError
    if "strokes" in d:
        st = d["strokes"]
        if not (isinstance(st, list) and 1 <= len(st) <= MAX_STROKES
                and all(_ints(s, 0, PAD) and 2 <= len(s) and len(s) % 2 == 0 for s in st)
                and sum(len(s) for s in st) <= 2 * MAX_POINTS):
            raise ValueError
        return {"mode": "free", "strokes": st, "carry": carry}
    edges, spot = d.get("edges"), d.get("spot", 0)
    if not (_ints(edges, 1, N_EDGES) and 1 <= len(edges) <= N_EDGES and len(set(edges)) == len(edges)
            and type(spot) is int and (spot == 0 or spot in SPOTS)):
        raise ValueError
    return {"mode": "trace", "edges": edges, "spot": spot, "carry": carry}


MESSAGES = {"busy": "one drawing at a time", "visitor_hour": "too many new drawings from you this hour",
            "hour": "the live budget for this hour is used up", "budget": "the live budget is used up"}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "jev-live"
    timeout = 20  # seconds a connection may sit idle or half-sent

    def log_message(self, fmt, *args):  # the request line and status only: no IPs in the logs
        sys.stderr.write(time.strftime("%H:%M:%S ") + (fmt % args) + "\n")

    def log_error(self, fmt, *args):
        sys.stderr.write(time.strftime("%H:%M:%S ") + "connection closed (timeout or bad request)\n")

    def client_ip(self) -> str:
        if IP_HEADER:  # set by the host's edge, which overwrites whatever the visitor sent
            ip = (self.headers.get(IP_HEADER) or "").strip() or "no-ip"
        else:
            xff = [s.strip() for s in (self.headers.get("X-Forwarded-For") or "").split(",") if s.strip()]
            ip = xff[-1] if BEHIND_PROXY and xff else self.client_address[0]
        if ":" in ip:  # one IPv6 connection holds a whole /64
            try:
                return str(ipaddress.ip_network(ip + "/64", strict=False))
            except ValueError:
                pass
        return ip

    def cors(self):
        o = self.headers.get("Origin")
        if o in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Vary", "Origin")

    def reply(self, code: int, obj: dict):
        body = json.dumps(obj, separators=(",", ":")).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def refuse(self, code: int, why: str):
        return self.reply(code, {"error": MESSAGES.get(why, why), "code": why})

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if self.path.split("?")[0] != "/health":
            return self.refuse(404, "not found")
        live = time.time() >= down_until[0] and spent() < BUDGET and hour_spent() < PER_HOUR_USD
        you = hashlib.sha256((SALT + self.client_ip()).encode()).hexdigest()[:8]
        self.reply(200, {"live": live, "cached_sketches": len(screens), "you": you})

    def do_POST(self):
        if self.path != "/step":
            return self.refuse(404, "not found")
        try:
            size = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            size = -1
        if not 0 < size <= 32768:
            self.close_connection = True
            return self.refuse(413, "send a drawing under 32 KB")
        try:
            req = parse(self.rfile.read(size))
        except (ValueError, TypeError, AttributeError, KeyError, json.JSONDecodeError):
            return self.refuse(400, "send edges 1-27 or strokes on a 400 px pad, and up to 5 marks 0-1475")
        ip = None
        if not is_cached(req):
            ip = self.client_ip()
            why = admit(ip)
            if why:
                ip = None
                return self.refuse(429 if why in ("busy", "visitor_hour") else 503, why)
        try:
            res = step(req)
            if not res["cached"]:
                save_ledger()
            return self.reply(200, res)
        except OutOfCredit:
            save_ledger()
            down_until[0] = time.time() + 600
            return self.refuse(503, "budget")
        except EmptyDrawing:
            return self.refuse(400, "draw something first")
        except Exception as e:  # noqa: BLE001
            sys.stderr.write(f"step failed: {type(e).__name__}: {str(e)[:120]}\n")
            return self.refuse(502, "Jev didn't answer")
        finally:
            if ip is not None:
                with lock:
                    busy.discard(ip)


if __name__ == "__main__":
    if not os.environ.get("TYPESAFE_API_KEY"):
        raise SystemExit("Set TYPESAFE_API_KEY first.")
    threading.Thread(target=_keep_ledger, daemon=True).start()
    host = os.environ.get("HOST", "127.0.0.1")
    print(f"jev-live on {host}:{PORT}: {len(screens)} sketches cached, ${spent():.2f} of ${BUDGET:.2f} spent", flush=True)
    ThreadingHTTPServer((host, PORT), Handler).serve_forever()
