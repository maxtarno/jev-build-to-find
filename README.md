# Finding the TypeSafe logo by building it

My entry for [@prodnotgod's challenge](https://x.com/prodnotgod/status/2132626327610278035): use Jev to find the @typesafeai logo in the puzzle.

I draw the logo one edge at a time, and after every step Jev picks which of the puzzle's 1,476 marks could be the finished version. Its running pick locked onto the real logo in all 18 runs, with between 6 and 20 of the logo's 27 edges drawn, so Jev never needed the finished logo to find it.

![Left: the logo being drawn edge by edge. Right: the puzzle, with this step's Choice candidates ringed in yellow and Jev's running pick boxed in cyan, which locks onto the real logo at 6 of 27 edges](results/build.gif)

The GIF is one run: the posted puzzle, with the pen starting at the top of the logo's central vertical edge.

**Draw it yourself:** [maxtarno.github.io/jev-build-to-find](https://maxtarno.github.io/jev-build-to-find). Trace the logo on the posted puzzle or on one with the logo moved, or draw freehand. After every two edges, or each time you stop drawing, Jev answers the same two questions about your drawing, live. [How it works](https://maxtarno.github.io/jev-build-to-find/how.html) replays every run.

## How it works

1. Split the logo into its 27 straight edges. Thin it to a one-pixel centre line, then group the line by direction. The logo is isometric, so every edge is vertical, rising or falling. Four of the 27 are short corner pieces. The edges are drawn in pen order, so each new edge touches one already drawn, as a thin magenta outline on black (the way the puzzle draws its marks).
2. Cut the puzzle into its 1,476 marks: connected magenta regions 10 to 60 px across. No model is involved.
3. Draw two more edges, then ask Jev about the sketch so far:
   - A Noul screen of every mark: "If this mark is that logo, every line in `sketch` appears in the mark… Does this mark contain the drawing in `sketch`?" 60 marks per request, each mark's image inside its own question.
   - One Choice among the screen's 60 best plus the previous step's top 5: "Which option could be the finished logo?", with a "none" option. It's asked in 3 option orders and averaged.
4. Add up each mark's Choice share over every step so far. That total is the running pick. It locks when the leader has at least twice the runner-up's total at two steps in a row.

## Results

| Puzzle | Runs | Pen starts at | Locked on the real logo | Edges drawn at lock (of 27) |
|---|---|---|---|---|
| As posted | 6 | 6 different edges | 6 of 6 | 6, 6, 12, 16, 18, 20 |
| Logo moved to 6 other spots | 6 | the same edge | 6 of 6 | 6 in every run |
| Logo moved to 6 new spots, run after the lock rule was committed | 6 | 6 different edges | 6 of 6 | 6, 6, 12, 14, 14, 18 |

No run locked onto a wrong mark. At no step in any run, 252 in all, did Jev give a wrong mark at least 0.3 and three times the runner-up. The real logo was Jev's top Choice at 207 of the 252 steps.

Early luck matters. All 10 runs that started from one of the two vertical edges at the logo's centre locked at 6 edges, and the other 8 locked at 12 to 20. But starting from edge 6 or edge 11 gives the same sketches from 4 edges on, and on the posted puzzle those two runs locked at 6 and at 16. The difference was whether the real logo made the first Choice and got carried forward.

The carry-forward does real work. The Noul screen is weak: the real logo was outside its top 60 at 85 of the 252 steps. At 68 of those, it was still in the Choice because it had been in the previous step's top 5, and 58 of the 207 steps where it was the top Choice were steps like that. 10 of the 18 locks relied on at least one of them.

## Controls

The real logo is one of the two least-filled marks in the puzzle, so Jev might just pick the thin line drawing whatever the sketch shows. To check, I ran the same search on the posted puzzle with sketches of two shapes that aren't the logo, drawn the same way: an isometric cube and a staircase (`control.py`, `results/control.json`).

- **Cube:** no lock. The TypeSafe mark led the running pick for three steps, but never by more than 1.4 times the runner-up, and its Choice share fell from 0.16 to 0.05.
- **Staircase:** the TypeSafe mark never got more than 0.03, but the lock went to a hexagon outline with lines inside it, at 12 of 13 edges.

So line drawings do get a head start when nothing in the puzzle fits, and the lock rule always ends up somewhere: it can't say "not in this picture". "None" was higher in the controls (a median of 0.37 for the cube and 0.51 for the staircase, against 0.28 in the real runs), but I haven't turned that into a rule. With the real logo's sketch, the lead is decisive.

## What didn't work, and how the rules were set

`pilot.py` and `choice_probe.py` are the first tries (`results/pilot-*.json`, `results/pilot-notes.md`).

- **Noul alone can't do it.** Against a partial sketch, its answers are flat: the median mark scored 0.05 to 0.18 at every step. Even with the whole logo drawn in outline, the real logo beat the next mark only 0.32 to 0.30. A Choice among the screen's top 60 is much sharper. In the pilot, with 9 of 27 edges drawn, the real logo got 0.38 and the next mark 0.03.
- **The first sketches were hard to read.** Drawn in random order as thick black bands, the logo didn't lead the Choice until 18 of 27 edges. Drawn in pen order as a thin outline, with the screen asking whether the mark contains the sketch, it led at 9. I changed all three at once, so I can't say which mattered most.
- **Single steps wobble.** In one run, the logo's share went 0.54, 0.14, 0.40 over three steps. Before the first 12 runs I'd written down a stricter rule for "found": at least 0.3, three times the runner-up, and the top pick at every later step. It found the logo in 8 of those 12, often late. Adding the steps up fixed the wobble.
- **When the lock rule was set.** I chose it after seeing the first 12 runs and committed it to git (`d4d74d0`, 23:58:54 ET on Dec 15). The run on 6 new spots had started 7 seconds earlier. By the commit, 20 of its first 25 screen requests had been logged and no Choice had come back, and I hadn't looked at any of its output. The lock is computed afterwards from the saved answers. `results/calls-index.jsonl` has the time, tag and status of every Jev request.

## Limits

- Every puzzle is the posted image, sometimes with the logo moved. A moved logo replaces a filled icon, at 85% to 115% of its size, and another filled icon covers its old spot. Every other mark is the same in all of them, and nothing here tests other pictures or other logos.
- The test on new spots is 6 runs.
- At a single step, Jev is unsure: the real logo's share is usually 0.1 to 0.5, and "none" takes 0.1 to 0.4. The lock depends on adding the steps up.
- The controls are two shapes on one puzzle.
- A run takes about 2.5 minutes and 25 to 30 cents of Jev calls. The 6 runs on new spots took twice as long because of a logging bug, since fixed.

## The game

`docs/` is the page, and `live/server.py` holds the API key. The server accepts only a drawing (edge numbers 1 to 27, or up to 60 strokes on a 400 px pad), which puzzle, and the five marks carried over from the last step, so the key can't be used to ask Jev anything else. The puzzle is the posted one or one of 24 with the logo moved (`puzzles.GAME_SPOTS`). 12 of those have recorded runs, and Jev sees the other 12 for the first time when someone plays one. A freehand stroke is drawn as a band as wide as the logo's lines and outlined the way `strokes.render_outline` outlines the logo. The server asks the same Noul screen and Choice as `build_search.py` and caches the answers by sketch, starting with all 18 recorded runs.

It stops asking Jev after `LIVE_BUDGET_USD` of live spend in total, which it keeps in a file that survives restarts, or `LIVE_USD_PER_HOUR` in one hour, and it allows each visitor `LIVE_STEPS_PER_HOUR` new steps an hour. When it's off, the page answers only drawings Jev has already answered. `site/export.py` builds the page's data from `results/`, and `render.yaml` deploys the server on Render.

```sh
TYPESAFE_API_KEY=... python live/server.py   # port 8812
python -m http.server -d docs 8811            # then open 127.0.0.1:8811
```

## Running it

```sh
pip install -r requirements.txt
export TYPESAFE_API_KEY=...
python make_build_gif.py                         # the GIF above, from saved answers, no Jev calls
JEV_BUDGET_USD=4 python build_search.py          # the first 12 runs, about $3
JEV_BUDGET_USD=6 python build_search.py fresh    # the 6 new spots, about $1.85 more
JEV_BUDGET_USD=7 python control.py               # the two controls, about $0.30
```

`build_search.py` skips runs whose results are already saved, so delete `results/run-*.json` to run them again. `pilot.py` saves the sketches that `choice_probe.py` reads, so run it first. Each Jev request is logged to `calls.jsonl` (without image bytes), and requests stop once the logged spend reaches `JEV_BUDGET_USD` (default $1).

`strokes.py` splits the logo into edges and draws partial sketches, `build_search.py` runs the search, `puzzles.py` moves the logo, `marks.py` cuts the puzzle into marks, `inputs.py` downloads and checks the two input images, and `jev.py` is a small Jev client for image questions.
