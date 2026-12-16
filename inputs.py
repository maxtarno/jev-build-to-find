"""Download the puzzle and the logo on first run, and check they are the files every saved result used."""
from __future__ import annotations

import hashlib
from pathlib import Path

import httpx

HERE = Path(__file__).resolve().parent
FILES = {
    "puzzle.jpg": ("https://pbs.twimg.com/media/HZicDELakAAsa1W.jpg?name=orig",  # the image in the challenge post
                   "2b374ae7a68eebcf6bbe798e197581b2d5b959a2c551b59e192a7306f60dc56b"),
    "logo.png": ("https://framerusercontent.com/images/kcuF2BEp5XaVfkmFB634IPRKQH0.png",  # TypeSafe's logo, from their site
                 "40fe116f8438653bf6bad9b198f23371627f52b52b8654d6852e8345a014e585"),
}


def ensure():
    for name, (url, sha) in FILES.items():
        path = HERE / "input" / name
        if not path.exists():
            path.parent.mkdir(exist_ok=True)
            r = httpx.get(url, timeout=60, follow_redirects=True)
            r.raise_for_status()
            path.write_bytes(r.content)
        if hashlib.sha256(path.read_bytes()).hexdigest() != sha:
            print(f"warning: {path} differs from the file the saved results used")
