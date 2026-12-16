/* Build to find: the explainer page (how.html). Replays Jev's recorded answers from data.js. */
(() => {
  'use strict';
  const { D, W, FAM, $, cssv, f2, ord, dprOf, tween, wait, reduced, runById, boxes, centre, edgesOf, analyse,
    runLabel, puzzle, shape, Sketch, PuzzleView, renderBars, chart, chrome, fail } = window.BTF;
  chrome();
  if (!D.runs.length) { document.querySelectorAll('.loading').forEach(f => fail(f, 'The recorded answers didn’t load. Refresh to try again.')); return; }
  /* ---------- hero ---------- */
  async function hero() {
    const run = runById.get('posted-e01'), A = analyse(run), n = edgesOf(run);
    const fig = $('#hero-fig'), status = $('#hero-status'), kEl = $('#hero-k');
    const pv = new PuzzleView($('#hero-canvas'), { clickZoom: true, loupe: true });
    const sk = new Sketch($('#hero-sketch'));
    let pc;
    try { pc = await puzzle('posted'); } catch (e) { fail(fig, 'The puzzle image didn’t load. Refresh to try again.'); return; }
    pv.setSource(pc, boxes('posted'));
    fig.classList.remove('loading');
    let gen = 0;
    const setStatus = html => { status.innerHTML = html; };
    async function play() {
      const my = ++gen; pv.locked = true;
      pv.fit(0); pv.set(null, false); sk.clear(); kEl.textContent = `0 / ${n}`;
      setStatus('Drawing the first edges…');
      await wait(500);
      for (let i = 0; i <= A.lockIdx; i++) {
        if (my !== gen) return;
        const st = run.steps[i], a = A.steps[i], locked = i === A.lockIdx;
        kEl.textContent = `${st.k} / ${n}`;
        sk.show('logo', run.order.slice(0, st.k));
        await wait(450);
        if (my !== gen) return;
        pv.set({ cands: st.cand, pick: a.leader, locked, label: locked ? 'Locked' : 'Running pick' });
        setStatus(`<span class="num">${st.k} of ${n}</span> edges drawn · <span class="num">${st.cand.length}</span> options · ${locked ? `<b>locked on</b> at ${st.k} edges` : `leader <span class="num">${f2(a.a1)}</span>, runner-up <span class="num">${f2(a.a2)}</span>`}`);
        await wait(locked ? 1300 : 1900);
      }
      if (my !== gen) return;
      const lb = boxes('posted')[A.lockMark], [cx, cy] = centre(lb);
      pv.zoomTo(cx, cy, 9, 1200);
      await wait(1300);
      for (let k = run.steps[A.lockIdx].k + 1; k <= n; k++) {
        if (my !== gen) return;
        kEl.textContent = `${k} / ${n}`;
        sk.show('logo', run.order.slice(0, k), !reduced());
        await wait(70);
      }
      if (my !== gen) return;
      setStatus(`Locked on the real logo at <span class="num">6 of ${n}</span> edges, shown here next to the finished drawing.`);
      pv.locked = false; pv.syncCursor();
    }
    $('#hero-replay').addEventListener('click', () => play());
    if (reduced()) {
      const i = A.lockIdx, st = run.steps[i];
      pv.set({ cands: st.cand, pick: A.lockMark, locked: true, label: 'Locked' }, false);
      sk.show('logo', run.order, false); kEl.textContent = `${n} / ${n}`;
      setStatus(`Locked on the real logo at <span class="num">6 of ${n}</span> edges.`);
      pv.locked = false;
      return;
    }
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); play(); } }, { threshold: 0.35 });
    io.observe(fig);
  }


  /* ---------- 01 edges ---------- */
  async function edgesFigure() {
    const cv = $('#edges-canvas'), g = cv.getContext('2d'), tip = $('#edge-tip'), hoverEl = $('#edge-hover');
    const range = $('#edge-range'), kEl = $('#edge-k'), starts = $('#edge-starts');
    const sk = new Sketch($('#edge-sketch'));
    const sh = await shape('logo'), n = sh.n;
    const orders = new Map(D.runs.filter(r => r.group === 'posted').map(r => [r.start, r.order]));
    let start = 1, k = 6, hover = 0, played = false;
    const fams = sh.fam.map(f => W.fam[f]).map(h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
    function render() {
      const order = orders.get(start), drawn = new Uint8Array(256), rank = new Uint8Array(256);
      order.forEach((e, j) => { rank[e] = j + 1; if (j < k) drawn[e] = 1; });
      const im = g.createImageData(sh.w, sh.h), d = im.data;
      for (let i = 0; i < sh.w * sh.h; i++) {
        const o = sh.owner[i], j = i * 4; d[j + 3] = 255;
        if (!o || !sh.ink[i]) continue;
        let c = fams[o - 1], a = drawn[o] ? 1 : 0.3;
        if (o === hover) { c = [255, 255, 255]; a = 1; }
        d[j] = c[0] * a; d[j + 1] = c[1] * a; d[j + 2] = c[2] * a;
      }
      g.putImageData(im, 0, 0);
      kEl.textContent = `${k} / ${n}`;
      range.value = k; range.style.setProperty('--p', ((k - 1) / (n - 1) * 100) + '%');
      sk.show('logo', order.slice(0, k));
      [...starts.children].forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.e === start)));
      return rank;
    }
    let rank = render();
    for (const e of [...orders.keys()].sort((a, b) => a - b)) {
      const b = document.createElement('button'); b.className = 'chip'; b.dataset.e = e; b.textContent = `Edge ${e}`;
      b.addEventListener('click', () => { start = e; rank = render(); });
      starts.append(b);
    }
    rank = render();
    range.addEventListener('input', () => { k = +range.value; rank = render(); });
    function at(e) {
      const r = cv.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * sh.w), y = Math.floor((e.clientY - r.top) / r.height * sh.h);
      let best = 0, bd = 1e9;
      for (let dy = -7; dy <= 7; dy++) for (let dx = -7; dx <= 7; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= sh.w || yy >= sh.h) continue;
        const o = sh.owner[yy * sh.w + xx]; if (o && dx * dx + dy * dy < bd) { bd = dx * dx + dy * dy; best = o; }
      }
      return { o: best, px: e.clientX - r.left + cv.offsetLeft, py: e.clientY - r.top + cv.offsetTop };
    }
    cv.addEventListener('pointermove', e => {
      const { o, px, py } = at(e);
      if (o !== hover) { hover = o; rank = render(); }
      if (o) { tip.textContent = `Edge ${o} · ${FAM[sh.fam[o - 1]]} · drawn ${ord(rank[o])}`; tip.style.left = px + 'px'; tip.style.top = py + 'px'; tip.classList.add('on'); hoverEl.textContent = `edge ${o}`; }
      else { tip.classList.remove('on'); hoverEl.textContent = String(n); }
    });
    cv.addEventListener('pointerleave', () => { hover = 0; tip.classList.remove('on'); hoverEl.textContent = String(n); rank = render(); });
    cv.addEventListener('click', e => { const { o } = at(e); if (o && orders.has(o)) { start = o; rank = render(); } });
    // draw it once, edge by edge, the first time it comes into view
    const io = new IntersectionObserver(async es => {
      if (played || !es.some(x => x.isIntersecting)) return;
      played = true; io.disconnect();
      if (reduced()) return;
      for (let j = 1; j <= n; j++) { k = j; rank = render(); await wait(90); }
      await wait(500);
      k = 6; rank = render();
    }, { threshold: 0.5 });
    io.observe(cv);
  }

  /* ---------- 02 marks ---------- */
  async function marksFigure() {
    const fig = $('#marks-fig');
    const pv = new PuzzleView($('#marks-canvas'), { clickZoom: true, loupe: true });
    try { pv.setSource(await puzzle('posted'), boxes('posted')); } catch (e) { fail(fig, 'The puzzle image didn’t load.'); return; }
    fig.classList.remove('loading');
    pv.set({ allBoxes: true }, false);
  }

  /* ---------- 03 asking ---------- */
  async function askFigure() {
    const run = runById.get('posted-e01'), range = $('#ask-range'), cv = $('#strip'), read = $('#strip-read'), bars = $('#ask-bars'), nEl = $('#ask-n');
    range.max = run.steps.length - 1;
    const jit = i => (((i + 1) * 2654435761) >>> 0) / 4294967296;
    let cur = null, anim = null, idx = 1;
    function paint(vals, st) {
      const r = cv.getBoundingClientRect(), d = dprOf();
      if (!r.width) return;
      cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
      const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, r.width, r.height);
      const pl = 6, pr = 6, pt = 8, pb = 22, w = r.width - pl - pr, h = r.height - pt - pb;
      const X = v => pl + v * w;
      g.strokeStyle = cssv('--line'); g.lineWidth = 1;
      g.fillStyle = cssv('--muted'); g.font = '500 11px "Geist Mono", ui-monospace, monospace'; g.textAlign = 'center';
      for (const t of [0, 0.25, 0.5, 0.75, 1]) { g.beginPath(); g.moveTo(X(t), pt); g.lineTo(X(t), pt + h); g.stroke(); g.fillText(t === 0 ? '0' : t === 1 ? '1' : String(t), Math.min(Math.max(X(t), 10), r.width - 12), r.height - 6); }
      const top = new Set(st.screen), muted = cssv('--muted'), cand = cssv('--cand');
      g.globalAlpha = 0.45; g.fillStyle = muted;
      for (let i = 0; i < vals.length; i++) if (!top.has(i)) { g.beginPath(); g.arc(X(vals[i]), pt + 4 + jit(i) * (h - 8), 1.8, 0, Math.PI * 2); g.fill(); }
      g.globalAlpha = 1; g.fillStyle = cand;
      for (const i of top) { g.beginPath(); g.arc(X(vals[i]), pt + 4 + jit(i) * (h - 8), 2.6, 0, Math.PI * 2); g.fill(); }
      const t = run.target, tx = X(vals[t]), ty = pt + 4 + jit(t) * (h - 8);
      g.strokeStyle = cssv('--truth'); g.lineWidth = 1.6; g.setLineDash([3, 2.5]); g.beginPath(); g.arc(tx, ty, 7, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    }
    function show(i, animate) {
      idx = i;
      const st = run.steps[i], target = D.noul[String(st.k)].map(v => v / 100);
      target[run.target] = st.tn;
      range.value = i; range.style.setProperty('--p', (i / (run.steps.length - 1) * 100) + '%');
      const sorted = target.slice().sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
      const cut = Math.min(...st.screen.map(j => target[j]));
      read.innerHTML = `<b>${st.k} of 27</b> edges drawn · median mark <b>${f2(median)}</b> · top-60 cut-off <b>${f2(cut)}</b> · real logo <b>${f2(st.tn)}</b>, ${st.screen.includes(run.target) ? 'in the top 60' : 'left out of the top 60'}`;
      range.setAttribute('aria-valuetext', `${st.k} edges drawn`);
      nEl.textContent = st.cand.length;
      renderBars(bars, run, i, { showTruth: true });
      const from = cur || target;
      if (anim) anim.stop();
      anim = tween(animate ? 600 : 0, t => { const v = target.map((x, j) => from[j] + (x - from[j]) * t); cur = v; paint(v, st); });
    }
    range.addEventListener('input', () => show(+range.value, true));
    new ResizeObserver(() => { if (cur) paint(cur, run.steps[idx]); }).observe(cv);
    document.addEventListener('themechange', () => { if (cur) paint(cur, run.steps[idx]); });
    show(1, false);
  }

  /* ---------- 04 adding up ---------- */
  function sumFigure() {
    const svg = $('#sum-chart'), seg = $('#sum-runs');
    const ids = [['posted-e01', 'Pen from edge 1'], ['posted-e11', 'Pen from edge 11']];
    let cur = ids[0][0], drawn = false;
    for (const [id, label] of ids) {
      const b = document.createElement('button'); b.className = 'chip'; b.textContent = label; b.dataset.id = id;
      b.addEventListener('click', () => { cur = id; draw(true); });
      seg.append(b);
    }
    function draw(animate) {
      [...seg.children].forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === cur)));
      chart(svg, runById.get(cur), { animate });
    }
    draw(false);
    const io = new IntersectionObserver(es => { if (!drawn && es.some(e => e.isIntersecting)) { drawn = true; io.disconnect(); draw(true); } }, { threshold: 0.4 });
    io.observe(svg);
    new ResizeObserver(() => { if (drawn) draw(false); }).observe(svg.parentNode);
  }

  /* ---------- every run ---------- */
  function explorer() {
    const groups = [['posted', 'As posted'], ['moved', 'Logo moved'], ['fresh', 'New spots'], ['control', 'Controls']];
    const gEl = $('#ex-groups'), rEl = $('#ex-runs'), range = $('#ex-range'), play = $('#ex-play'), state = $('#ex-state');
    const fig = $('#ex-fig'), truth = $('#ex-truth'), zoomBtn = $('#ex-zoom'), back = $('#ex-back');
    const sk = new Sketch($('#ex-sketch'));
    const pv = new PuzzleView($('#ex-canvas'), { clickZoom: true, loupe: true, onZoom: z => setZoomBtn(z) });
    let run, i = 0, timer = null, loaded = null, autoplayed = false;
    function setZoomBtn(z) { zoomBtn.innerHTML = z ? '<svg class="icon"><use href="#i-fit"/></svg>Whole puzzle' : '<svg class="icon"><use href="#i-zoom"/></svg>Zoom to the pick'; }
    function chipLabel(r) {
      if (r.group === 'posted') return `Edge ${r.start}`;
      if (r.group === 'control') return r.shape === 'cube' ? 'Cube' : 'Staircase';
      const spot = parseInt(r.puzzle.replace(/\D/g, ''), 10) - 7009;
      return r.group === 'fresh' ? `Spot ${spot} · edge ${r.start}` : `Spot ${spot}`;
    }
    for (const [g, label] of groups) {
      const b = document.createElement('button'); b.className = 'chip'; b.dataset.g = g; b.textContent = label;
      b.addEventListener('click', () => select(D.runs.find(r => r.group === g).id));
      gEl.append(b);
    }
    async function select(id, { autoplay = false } = {}) {
      stop();
      run = runById.get(id); i = 0;
      [...gEl.children].forEach(b => b.setAttribute('aria-pressed', String(b.dataset.g === run.group)));
      rEl.replaceChildren(...D.runs.filter(r => r.group === run.group).map(r => {
        const b = document.createElement('button'); b.className = 'chip'; b.textContent = chipLabel(r);
        b.setAttribute('aria-pressed', String(r.id === run.id)); b.title = runLabel(r);
        b.addEventListener('click', () => select(r.id));
        return b;
      }));
      range.max = run.steps.length - 1;
      sk.clear();
      const my = loaded = run.puzzle;
      fig.classList.add('loading');
      try {
        const pc = await puzzle(run.puzzle);
        if (loaded !== my) return;
        pv.setSource(pc, boxes(run.puzzle));
      } catch (e) { fail(fig, 'The puzzle image didn’t load.'); return; }
      fig.classList.remove('loading');
      if (pv.zoomed()) pv.fit(0);
      show(0, false);
      if (autoplay) start();
    }
    function show(j, animate = true) {
      i = j;
      const st = run.steps[i], A = analyse(run), a = A.steps[i], n = edgesOf(run);
      const locked = A.lockIdx >= 0 && i >= A.lockIdx;
      $('#ex-k').textContent = `${st.k} / ${n}`;
      $('#ex-kk').textContent = `${st.k} of ${n}`;
      range.value = i; range.style.setProperty('--p', (i / (run.steps.length - 1) * 100) + '%'); range.setAttribute('aria-valuetext', `${st.k} edges drawn`);
      sk.show(run.shape, run.order.slice(0, st.k), animate);
      pv.set({ cands: st.cand, pick: locked ? A.lockMark : a.leader, locked, label: locked ? 'Locked' : null, truth: run.target, showTruth: truth.checked }, animate);
      if (pv.zoomed() && animate) { const [cx, cy] = centre(boxes(run.puzzle)[locked ? A.lockMark : a.leader]); pv.zoomTo(cx, cy, pv.view.s / pv.fitS(), 500); }
      const isLogo = run.shape === 'logo';
      let html;
      if (locked) {
        const right = A.lockMark === run.target;
        html = `<span class="pill lock">Locked</span>${isLogo ? (right ? 'On the real logo' : 'On a wrong mark') : (right ? 'On the TypeSafe mark' : 'On a mark that isn’t the TypeSafe logo')} at ${run.steps[A.lockIdx].k} of ${n} edges.`;
      } else {
        html = `<span class="pill">${A.lockIdx < 0 && i === run.steps.length - 1 ? 'No lock' : 'Searching'}</span>Leader’s total <span class="num">${f2(a.a1)}</span>, runner-up <span class="num">${f2(a.a2)}</span>.`;
      }
      state.innerHTML = html;
      renderBars($('#ex-bars'), run, i, { showTruth: truth.checked });
      chart($('#ex-chart'), run, { upto: i, showTruth: truth.checked });
    }
    function stop() { if (timer) { clearTimeout(timer); timer = null; } play.innerHTML = '<svg class="icon"><use href="#i-play"/></svg>'; play.setAttribute('aria-label', 'Play'); }
    function start() {
      if (i >= run.steps.length - 1) show(0, false);
      play.innerHTML = '<svg class="icon"><use href="#i-pause"/></svg>'; play.setAttribute('aria-label', 'Pause');
      const tick = () => {
        if (i >= run.steps.length - 1) { stop(); return; }
        show(i + 1);
        timer = setTimeout(tick, reduced() ? 900 : 1500);
      };
      timer = setTimeout(tick, 700);
    }
    play.addEventListener('click', () => (timer ? stop() : start()));
    $('#ex-prev').addEventListener('click', () => { stop(); if (i > 0) show(i - 1); });
    $('#ex-next').addEventListener('click', () => { stop(); if (i < run.steps.length - 1) show(i + 1); });
    range.addEventListener('input', () => { stop(); show(+range.value); });
    truth.addEventListener('change', () => show(i, false));
    zoomBtn.addEventListener('click', () => {
      if (pv.zoomed()) pv.fit(600);
      else { const A = analyse(run), a = A.steps[i], m = A.lockIdx >= 0 && i >= A.lockIdx ? A.lockMark : a.leader; const [cx, cy] = centre(boxes(run.puzzle)[m]); pv.zoomTo(cx, cy, 6, 700); }
    });
    new ResizeObserver(() => { if (run) chart($('#ex-chart'), run, { upto: i, showTruth: truth.checked }); }).observe($('#ex-chart').parentNode);
    back.addEventListener('click', () => { back.hidden = true; });
    select('posted-e11');
    const io = new IntersectionObserver(es => { if (!autoplayed && es.some(e => e.isIntersecting)) { autoplayed = true; io.disconnect(); if (!reduced()) start(); } }, { threshold: 0.45 });
    io.observe(fig);
    // replay buttons in the controls section
    document.querySelectorAll('[data-replay]').forEach(b => b.addEventListener('click', () => {
      autoplayed = true; io.disconnect();
      select(b.dataset.replay, { autoplay: !reduced() });
      back.hidden = false;
      $('#runs').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' });
    }));
  }

  /* ---------- controls cards ---------- */
  function cards() {
    for (const [id, name] of [['card-logo', 'logo'], ['card-cube', 'cube'], ['card-stairs', 'stairs']]) {
      const s = D.shapes[name];
      new Sketch($('#' + id)).show(name, Array.from({ length: s.n }, (_, j) => j + 1), false);
    }
  }
  hero();
  edgesFigure();
  marksFigure();
  askFigure();
  sumFigure();
  explorer();
  cards();
})();
