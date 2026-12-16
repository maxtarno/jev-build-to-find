# The live Jev server for the drawing game (live/server.py). The host sets PORT.
FROM python:3.14-slim
WORKDIR /app
COPY live/requirements.txt live/requirements.txt
RUN pip install --no-cache-dir -r live/requirements.txt
COPY build_search.py inputs.py jev.py marks.py puzzles.py strokes.py ./
# the puzzle and the logo, from the challenge post and TypeSafe's site, checked against the files every saved result used
RUN python -c "import hashlib, inputs; inputs.ensure(); bad = [n for n, (u, h) in inputs.FILES.items() if hashlib.sha256((inputs.HERE / 'input' / n).read_bytes()).hexdigest() != h]; assert not bad, bad"
COPY results/run-*.json results/
COPY live/server.py live/server.py
# Render sets PORT; render.yaml moves LIVE_STATE onto its disk. Two malloc arenas keep the threads' memory under 512 MB
ENV HOST=0.0.0.0 LIVE_STATE=/tmp/jev-live PYTHONUNBUFFERED=1 MALLOC_ARENA_MAX=2
CMD ["python", "live/server.py"]
