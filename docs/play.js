/* Build to find: the game. Three ways to play, all asking Jev the same two questions as build_search.py
   (live/server.py holds the key):
   - trace: draw the logo edge by edge, in any order; Jev looks after every two edges;
   - free: draw anything; Jev looks after every stroke;
   - spot: trace the logo on a puzzle where it has been moved.
   The running pick locks under build_search.lock_at's rule. Drawings Jev has already answered (the recorded
   runs) are answered here without a call, and they are all that works when the live server is off. */
(() => {
  'use strict';
  const { D, W, $, f2, mkCanvas, tween, wait, reduced, boxes, centre, shape, outline, cropInto, puzzle, PuzzleView,
    chrome, fail } = window.BTF;
  chrome();

  const API = new URLSearchParams(location.search).has('offline') ? ''
    : /^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? 'http://127.0.0.1:8812' : (window.JEV_LIVE || '');
  const SPOTS = D.spots || [];
  const PAD = 400, BAND = 20, MAX_STROKES = 60, MAX_POINTS = 3000;
  const el = {
    status: $('#status'), say: $('#say'), padK: $('#pad-k'), padTitle: $('#pad-title'), padNote: $('#pad-note'),
    undo: $('#undo'), again: $('#again'), move: $('#move'), finish: $('#finish'), retry: $('#retry'),
    puzWorld: $('#puz-world'), puzTitle: $('#puz-title'), lockPill: $('#lock-pill'), bars: $('#bars'), meter: $('#meter'),
    cv: $('#pad'), allow: $('#pad-allow'),
  };
  const setStatus = html => { el.status.innerHTML = html; };
  const say = text => { el.say.textContent = ''; requestAnimationFrame(() => { el.say.textContent = text; }); };
  const sleep = ms => new Promise(r => setTimeout(r, ms)); // real time, even with reduced motion
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /* ---------- tracing pad: the logo's 27 edges ---------- */
  class TracePad {
    constructor(cv, sh, game) {
      this.cv = cv; this.g = cv.getContext('2d'); this.sh = sh; this.game = game;
      const { w, h, owner } = sh, N = this.N = w * h;
      this.w = w; this.h = h;
      this.layer = mkCanvas(w, h); this.img = this.layer.getContext('2d').createImageData(w, h);
      this.ghost = this.paintMask(outline(sh, new Set(Array.from({ length: sh.n }, (_, i) => i + 1))), W.ink, 0.46);
      this.hovers = new Map();
      this.drawn = new Set(); this.allowed = null; this.hover = 0; this.enabled = true; this.down = false;
      this.target = new Uint8Array(N); this.list = []; this.revealAt = new Float64Array(N).fill(Infinity); this.raf = 0;
      // nearest edge to every pixel up to 16 px away, and how far: a tap counts up to 16 px off, a drag 5
      const near = this.near = new Uint8Array(N), dist = this.dist = new Uint8Array(N).fill(255), q = new Int32Array(N);
      let qh = 0, qt = 0;
      for (let i = 0; i < N; i++) if (owner[i]) { near[i] = owner[i]; dist[i] = 0; q[qt++] = i; }
      while (qh < qt) {
        const i = q[qh++], d = dist[i] + 1; if (d > 16) continue;
        const x = i % w, y = (i - x) / w;
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (j >= 0 && dist[j] > d) { dist[j] = d; near[j] = near[i]; q[qt++] = j; }
        }
      }
    }
    attach() {
      this.on = true;
      const { cv, w, h } = this, ac = this.ac = new AbortController(), o = { signal: ac.signal };
      const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * w, (e.clientY - r.top) / r.height * h]; };
      const at = ([x, y], reach) => {
        const xx = Math.floor(x), yy = Math.floor(y);
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) return 0;
        const i = yy * w + xx; return this.dist[i] <= reach ? this.near[i] : 0;
      };
      const move = (e, inkReach) => {
        const p = pt(e), ed = at(p, 16);
        if (ed !== this.hover) { this.hover = ed; this.draw(); }
        const hit = inkReach ? at(p, inkReach) : 0;
        if (!hit || !this.enabled) return;
        if (inkReach === 16) { this.game.ink(hit, p); return; } // a tap
        // a drag inks an edge only once it has stayed on it a moment, so a swipe across a corner piece doesn't draw it
        const n = (this.dwell.get(hit) || 0) + 1; this.dwell.set(hit, n);
        if (n >= 3) this.game.ink(hit, p);
      };
      cv.addEventListener('pointerdown', e => { if (!this.enabled) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); this.down = true; this.dwell = new Map(); move(e, 16); }, o);
      cv.addEventListener('pointermove', e => move(e, this.down ? 5 : 0), o);
      const up = () => { this.down = false; };
      cv.addEventListener('pointerup', up, o); cv.addEventListener('pointercancel', up, o);
      cv.addEventListener('pointerleave', () => { if (!this.down && this.hover) { this.hover = 0; this.draw(); } }, o);
      cv.addEventListener('keydown', e => {
        const open = Array.from({ length: this.sh.n }, (_, i) => i + 1).filter(x => !this.drawn.has(x) && (!this.allowed || this.allowed.has(x)));
        if (!open.length || !this.enabled) return;
        if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
          e.preventDefault();
          const j = open.indexOf(this.hover), fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
          this.hover = j < 0 ? open[0] : open[(j + (fwd ? 1 : open.length - 1)) % open.length];
          this.draw(); say(`Edge ${this.hover} of ${this.sh.n}. Enter draws it.`);
        } else if ((e.key === 'Enter' || e.key === ' ') && this.hover) {
          e.preventDefault(); this.game.ink(this.hover, null);
        }
      }, o);
      cv.setAttribute('aria-label', 'Drawing pad. Arrow keys choose an edge of the logo, Enter draws it.');
      this.draw();
    }
    detach() { this.on = false; if (this.ac) this.ac.abort(); this.setAllowed(null); }
    paintMask(mask, rgb, a) {
      const c = mkCanvas(this.w, this.h), g = c.getContext('2d'), im = g.createImageData(this.w, this.h);
      for (let i = 0; i < this.N; i++) if (mask[i]) { const j = i * 4; im.data[j] = rgb[0]; im.data[j + 1] = rgb[1]; im.data[j + 2] = rgb[2]; im.data[j + 3] = 255 * a; }
      g.putImageData(im, 0, 0);
      return c;
    }
    hoverCanvas(e) {
      if (!this.hovers.has(e)) this.hovers.set(e, this.paintMask(outline(this.sh, new Set([e])), [255, 170, 214], 0.85));
      return this.hovers.get(e);
    }
    // with the live server off: the edges that keep the drawing on a recorded path glow (a CSS pulse)
    setAllowed(set) {
      this.allowed = set;
      const g = el.allow.getContext('2d'); g.clearRect(0, 0, PAD, PAD);
      el.allow.hidden = !(set && set.size);
      if (set && set.size) g.drawImage(this.paintMask(outline(this.sh, set), [255, 255, 255], 0.8), 0, 0);
      this.draw();
    }
    // show these edges; new ink spreads out from p (where the pen touched), as if drawn
    set(drawn, p) {
      this.drawn = new Set(drawn);
      const next = outline(this.sh, this.drawn), now = performance.now(), w = this.w;
      if (!p) { for (let i = 0; i < this.N; i++) if (next[i] && !this.target[i]) { p = [i % w, Math.floor(i / w)]; break; } }
      const speed = reduced() ? Infinity : 0.32; // px per ms
      this.list = [];
      for (let i = 0; i < this.N; i++) {
        if (next[i]) {
          this.list.push(i);
          if (!this.target[i] && p) { const dx = i % w - p[0], dy = Math.floor(i / w) - p[1]; this.revealAt[i] = now + Math.sqrt(dx * dx + dy * dy) / speed; }
        } else this.revealAt[i] = Infinity;
      }
      this.target = next;
      this.kick();
    }
    reset() { this.target = new Uint8Array(this.N); this.list = []; this.revealAt.fill(Infinity); this.drawn = new Set(); this.hover = 0; this.kick(); }
    kick() { if (!this.raf) this.raf = requestAnimationFrame(t => this.frame(t)); }
    frame(now) {
      this.raf = 0;
      const d = this.img.data; d.fill(0);
      let busy = false;
      for (const i of this.list) {
        const t = now - this.revealAt[i]; if (t < 0) { busy = true; continue; }
        const f = t < 500 ? 1 - t / 500 : 0; if (f > 0) busy = true;
        const j = i * 4;
        d[j] = W.ink[0] + (255 - W.ink[0]) * f; d[j + 1] = W.ink[1] + (236 - W.ink[1]) * f; d[j + 2] = W.ink[2] + (246 - W.ink[2]) * f; d[j + 3] = 255;
      }
      this.layer.getContext('2d').putImageData(this.img, 0, 0);
      this.draw();
      if (busy) this.kick(); // stops once the ink has settled
    }
    draw() {
      if (!this.on) return; // the free pad has the canvas
      const g = this.g, { width: cw, height: ch } = this.cv;
      g.imageSmoothingEnabled = false;
      g.fillStyle = '#000'; g.fillRect(0, 0, cw, ch);
      g.drawImage(this.ghost, 0, 0, cw, ch);
      if (this.hover && !this.drawn.has(this.hover) && this.enabled) g.drawImage(this.hoverCanvas(this.hover), 0, 0, cw, ch);
      g.drawImage(this.layer, 0, 0, cw, ch);
    }
  }

  /* ---------- freehand pad: strokes drawn as a band as wide as the logo's lines, outlined as Jev sees them ---------- */
  class FreePad {
    constructor(cv, game) {
      this.cv = cv; this.g = cv.getContext('2d'); this.game = game;
      this.band = mkCanvas(PAD, PAD); this.bg = this.band.getContext('2d', { willReadFrequently: true });
      this.layer = mkCanvas(PAD, PAD); this.img = this.layer.getContext('2d').createImageData(PAD, PAD);
      this.strokes = []; this.cur = null; this.enabled = true; this.raf = 0;
    }
    points() { return this.strokes.reduce((n, s) => n + s.length / 2, 0); }
    attach() {
      this.on = true;
      const { cv } = this, ac = this.ac = new AbortController(), o = { signal: ac.signal };
      const pt = e => { const r = cv.getBoundingClientRect(); return [Math.max(0, Math.min(PAD, Math.round((e.clientX - r.left) / r.width * PAD))), Math.max(0, Math.min(PAD, Math.round((e.clientY - r.top) / r.height * PAD)))]; };
      cv.addEventListener('pointerdown', e => {
        if (!this.enabled || this.strokes.length >= MAX_STROKES || this.points() >= MAX_POINTS) return;
        e.preventDefault(); cv.setPointerCapture(e.pointerId);
        this.cur = [...pt(e)]; this.strokes.push(this.cur); this.kick(); this.game.strokeStart();
      }, o);
      cv.addEventListener('pointermove', e => {
        if (!this.cur) return;
        const [x, y] = pt(e), n = this.cur.length, dx = x - this.cur[n - 2], dy = y - this.cur[n - 1];
        if (dx * dx + dy * dy >= 9 && this.points() < MAX_POINTS) { this.cur.push(x, y); this.kick(); }
      }, o);
      const up = () => { if (!this.cur) return; this.cur = null; this.kick(); this.game.strokeEnd(); };
      cv.addEventListener('pointerup', up, o); cv.addEventListener('pointercancel', up, o);
      cv.setAttribute('aria-label', 'Drawing pad for freehand drawing with a mouse, finger or pen.');
      this.kick();
    }
    detach() { this.on = false; if (this.ac) this.ac.abort(); this.cur = null; }
    reset() { this.strokes = []; this.cur = null; this.kick(); }
    undo() { this.strokes.pop(); this.kick(); }
    kick() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); }
    // the same outline live/server.py draws: the band, minus a 2-step erosion, grown by one pixel
    render() {
      if (!this.on) return; // the tracing pad has the canvas
      const b = this.bg;
      b.clearRect(0, 0, PAD, PAD);
      b.strokeStyle = b.fillStyle = '#fff'; b.lineWidth = BAND; b.lineCap = 'round'; b.lineJoin = 'round';
      for (const s of this.strokes) {
        b.beginPath(); b.moveTo(s[0], s[1]);
        if (s.length === 2) b.lineTo(s[0] + 0.01, s[1]); else for (let i = 2; i < s.length; i += 2) b.lineTo(s[i], s[i + 1]);
        b.stroke();
      }
      const a = b.getImageData(0, 0, PAD, PAD).data, N = PAD * PAD, U = new Uint8Array(N);
      for (let i = 0; i < N; i++) U[i] = a[i * 4 + 3] > 127 ? 1 : 0;
      let E = U;
      for (let it = 0; it < 2; it++) {
        const n = new Uint8Array(N);
        for (let y = 1; y < PAD - 1; y++) for (let x = 1; x < PAD - 1; x++) {
          const i = y * PAD + x; if (E[i] && E[i - 1] && E[i + 1] && E[i - PAD] && E[i + PAD]) n[i] = 1;
        }
        E = n;
      }
      const d = this.img.data; d.fill(0);
      const set = i => { const j = i * 4; d[j] = W.ink[0]; d[j + 1] = W.ink[1]; d[j + 2] = W.ink[2]; d[j + 3] = 255; };
      for (let y = 0; y < PAD; y++) for (let x = 0; x < PAD; x++) {
        const i = y * PAD + x; if (!(U[i] && !E[i])) continue;
        set(i); if (x > 0) set(i - 1); if (x < PAD - 1) set(i + 1); if (y > 0) set(i - PAD); if (y < PAD - 1) set(i + PAD);
      }
      this.layer.getContext('2d').putImageData(this.img, 0, 0);
      const g = this.g, { width: cw, height: ch } = this.cv;
      g.imageSmoothingEnabled = false;
      g.fillStyle = '#000'; g.fillRect(0, 0, cw, ch);
      g.drawImage(this.layer, 0, 0, cw, ch);
    }
  }

  /* ---------- Jev's pick: running totals and the lock ---------- */
  function meterRow(cls, name) {
    const r = document.createElement('div'); r.className = 'm-row ' + cls;
    const th = document.createElement('canvas'); th.className = 'thumb'; th.setAttribute('role', 'img');
    const mid = document.createElement('div');
    const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = name;
    const tr = document.createElement('div'); tr.className = 'track';
    const fill = document.createElement('i'); tr.append(fill);
    mid.append(nm, tr);
    const val = document.createElement('span'); val.className = 'val';
    r.append(th, mid, val);
    return { r, th, tr, fill, val };
  }
  const M = { lead: meterRow('lead', 'Leader'), second: meterRow('second', 'Runner-up') };
  const thr = document.createElement('b'); thr.className = 'thr'; M.lead.tr.append(thr);
  const pips = document.createElement('div'); pips.className = 'pips';
  pips.innerHTML = '<span>Lock</span><i></i><i></i>';
  el.meter.append(M.lead.r, M.second.r, pips);

  async function showMeter(key, a1, m1, a2, m2, run) {
    el.meter.classList.toggle('empty', m1 == null);
    // bars in units of the runner-up: the leader locks past the dashed line (twice the runner-up) two looks in a row
    const lead = m1 == null ? 0 : (a2 > 0 ? a1 / a2 : 3), SC = 2.5;
    M.lead.fill.style.setProperty('--w', Math.min(1, lead / SC));
    M.second.fill.style.setProperty('--w', m2 == null ? 0 : 1 / SC);
    thr.style.left = (m1 == null ? 0 : 2 / SC * 100) + '%';
    M.lead.val.textContent = m1 == null ? '' : `${lead >= 10 ? Math.round(lead) : lead.toFixed(1)}×`;
    M.second.val.textContent = m2 == null ? '' : '1×';
    [...pips.querySelectorAll('i')].forEach((p, j) => p.classList.toggle('on', j < run));
    pips.setAttribute('aria-label', `${run} of 2 steps in a row at twice the runner-up`);
    const pc = await puzzle(key).catch(() => null);
    for (const [row, m] of [[M.lead, m1], [M.second, m2]]) {
      row.th.setAttribute('aria-label', m == null ? 'none yet' : `mark ${m}`);
      if (m == null || !pc) { const g = row.th.getContext('2d'); g.clearRect(0, 0, row.th.width, row.th.height); }
      else cropInto(row.th, pc, boxes(key)[m], 36);
    }
  }

  async function showOptions(key, step, pick) {
    const top = step.cand.slice(0, 5), max = Math.max(top.length ? top[0][1] : 0, step.none, 1e-4);
    const rows = [];
    const row = (m, p, name) => {
      const r = document.createElement('div'); r.className = 'bar-row' + (m == null ? ' none' : '') + (m === pick ? ' pick' : '');
      const th = m == null ? document.createElement('span') : document.createElement('canvas');
      th.className = 'thumb' + (m == null ? ' thumb-none' : ''); if (m == null) th.textContent = '∅';
      else { th.setAttribute('role', 'img'); th.setAttribute('aria-label', `mark ${m}`); }
      const mid = document.createElement('div');
      if (name) { const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = name; mid.append(nm); }
      const tr = document.createElement('div'); tr.className = 'track'; const fill = document.createElement('i'); tr.append(fill); mid.append(tr);
      const val = document.createElement('span'); val.className = 'val'; val.textContent = f2(p);
      r.append(th, mid, val); rows.push([r, fill, p / max, th, m]);
    };
    for (const [m, p] of top) row(m, p, m === pick ? 'pick so far' : '');
    row(null, step.none, 'none of them');
    el.bars.replaceChildren(...rows.map(r => r[0]));
    requestAnimationFrame(() => requestAnimationFrame(() => rows.forEach(([, f, w]) => f.style.setProperty('--w', Math.max(0.004, w)))));
    const pc = await puzzle(key).catch(() => null);
    if (pc) rows.forEach(([, , , th, m]) => { if (m != null) cropInto(th, pc, boxes(key)[m], 36); });
  }

  /* ---------- the game ---------- */
  async function main() {
    let sh;
    try { sh = await shape('logo'); } catch (e) { fail($('#pad-world'), 'The drawing pad didn’t load. Refresh to try again.'); return; }
    const pv = new PuzzleView($('#puz'), { clickZoom: true, loupe: true });
    const tracePad = new TracePad(el.cv, sh, { ink: (e, p) => ink(e, p) });
    const freePad = new FreePad(el.cv, { strokeStart: () => clearTimeout(lookTimer), strokeEnd: () => strokeEnd() });
    let lookTimer = 0;
    // the logo in the freehand pad's corner, to draw from (Jev sees only the strokes)
    {
      const ref = $('#pad-ref'), g = ref.getContext('2d'), m = mkCanvas(sh.w, sh.h), mg = m.getContext('2d');
      const im = mg.createImageData(sh.w, sh.h);
      for (let i = 0; i < sh.owner.length; i++) if (sh.owner[i]) { im.data.set([W.ink[0], W.ink[1], W.ink[2], 255], i * 4); }
      mg.putImageData(im, 0, 0); g.imageSmoothingQuality = 'high';
      const f = Math.min(ref.width / sh.w, ref.height / sh.h), dw = sh.w * f, dh = sh.h * f;
      g.drawImage(m, (ref.width - dw) / 2, (ref.height - dh) / 2, dw, dh);
    }

    // live: null = not known yet, true = answered, false = off (why: unreachable, budget, hour, visitor_hour)
    let mode = 'trace', key = 'posted', spot = 0, target = D.runs.length ? D.runs[0].target : 964, runs = D.runs;
    let live = API ? null : false, why = API ? null : 'off', lastHealth = 0;
    let drawn, asks, acc, streak, lock, busy, gen = 0, carry, inflight = null, pending = false;
    const pad = () => (mode === 'free' ? freePad : tracePad);

    const sameSet = (a, b) => a.size === b.length && b.every(e => a.has(e));
    const fits = r => asks.every((a, j) => r.steps[j] && r.steps[j].k === a.k && sameSet(a.set, r.order.slice(0, a.k)));
    // a drawing Jev already answered in one of the recorded runs on this puzzle, with the same history
    function recorded(set) {
      for (const r of runs) {
        const st = r.steps[asks.length];
        if (st && st.k === set.size && fits(r) && sameSet(set, r.order.slice(0, st.k))) return st;
      }
      return null;
    }
    // the edges that keep the drawing on a recorded path
    function allowedEdges() {
      const set = new Set(drawn), out = new Set();
      for (const r of runs) {
        const st = r.steps[asks.length]; if (!st || !fits(r)) continue;
        const want = r.order.slice(0, st.k);
        if (![...set].every(e => want.includes(e))) continue;
        want.forEach(e => { if (!set.has(e)) out.add(e); });
      }
      return out;
    }
    // the fastest recorded runs that still fit the drawing: their next edges are the path to follow
    function guideEdges() {
      const set = new Set(drawn); let best = Infinity, out = new Set();
      for (const r of runs) {
        const st = r.steps[asks.length]; if (!st || !fits(r)) continue;
        const want = r.order.slice(0, st.k);
        if (![...set].every(e => want.includes(e))) continue;
        const at = r.lock && r.lock[0] ? r.lock[0] : Infinity;
        if (at > best) continue;
        if (at < best) { best = at; out = new Set(); }
        want.forEach(e => { if (!set.has(e)) out.add(e); });
      }
      return out;
    }
    // pen order, as in every recorded run: a new edge touches one already drawn
    const touch = Array.from({ length: sh.n + 1 }, () => new Set());
    for (let i = 0; i < sh.owner.length; i++) {
      const e = sh.owner[i]; if (!e) continue;
      const x = i % sh.w, y = (i - x) / sh.w;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= sh.w || yy >= sh.h) continue;
        const f = sh.owner[yy * sh.w + xx]; if (f && f !== e) touch[e].add(f);
      }
    }
    function touching() {
      if (!drawn.length) return null;
      const out = new Set(); for (const e of drawn) for (const f of touch[e]) if (!drawn.includes(f)) out.add(f);
      return out;
    }
    // what glows: offline, the recorded paths; live, the fastest recorded path, or off it every edge that touches the drawing
    function glowEdges() {
      if (live === false) return allowedEdges();
      const t = touching(), g = guideEdges(), on = t ? new Set([...g].filter(e => t.has(e))) : g;
      return on.size ? on : t;
    }
    const nextAt = () => Math.min(sh.n, (asks.length ? asks[asks.length - 1].k : 0) + 2);
    const lastK = () => (asks.length ? asks[asks.length - 1].k : 0);

    function offlineText() {
      return {
        off: 'Live Jev is off right now',
        unreachable: 'Jev’s live server isn’t answering',
        budget: 'Live Jev has used up its budget for this page',
        hour: 'Live Jev has used up its budget for this hour',
        visitor_hour: 'That’s the most new drawings one visitor gets this hour',
      }[why] || 'Live Jev is off right now';
    }
    function prompt() {
      if (busy || lock) return;
      if (mode === 'free') {
        if (live === false) setStatus(`${offlineText()}, and freehand drawings need it. Tracing the logo still works.`);
        else if (!freePad.strokes.length) setStatus('Draw anything. Jev looks each time you pause.');
        return;
      }
      if (live === false) {
        const ok = allowedEdges().size;
        setStatus(ok ? `${offlineText()}, so only drawings Jev has already answered work: follow the glowing edges.`
          : `${offlineText()}, and this drawing is new to Jev. Start over to follow a drawing it has already answered.`);
        return;
      }
      const left = nextAt() - drawn.length, glow = tracePad.allowed && tracePad.allowed.size;
      const first = glow ? 'Draw along a glowing edge. Jev looks after every two.' : 'Draw two edges, and Jev takes its first look.';
      if (!drawn.length) setStatus(mode === 'spot' ? `The logo is somewhere else in this puzzle. ${first}` : first);
      else setStatus(left === 1 ? 'One more edge, then Jev looks.' : 'Two more edges, then Jev looks again.');
    }
    function syncButtons() {
      const n = mode === 'free' ? freePad.strokes.length : drawn.length;
      el.undo.hidden = !(!busy && !lock && (mode === 'free' ? n > 0 && live !== false : drawn.length > 0));
      el.move.hidden = mode !== 'spot';
      el.padK.textContent = mode === 'free' ? plural(n, 'stroke', 'strokes') : `${n} / ${sh.n}`;
    }

    function reset() {
      gen++; if (inflight) inflight.abort(); inflight = null; clearTimeout(lookTimer);
      drawn = []; asks = []; acc = new Map(); streak = [null, 0]; lock = null; busy = false; carry = []; pending = false;
      tracePad.reset(); freePad.reset();
      const p = pad(); p.enabled = !(mode === 'free' && live === false);
      el.cv.classList.remove('busy');
      el.finish.hidden = true; el.retry.hidden = true; el.lockPill.hidden = true;
      el.puzWorld.classList.remove('scanning');
      el.padNote.hidden = !(mode === 'free' && live === false);
      el.padNote.textContent = 'Freehand drawings need live Jev.';
      pv.locked = false; if (pv.zoomed()) pv.fit(500);
      clearAnswers();
      if (mode !== 'free') tracePad.setAllowed(glowEdges());
      syncButtons(); prompt();
      if (live === false && API && why !== 'visitor_hour' && performance.now() - lastHealth > 20000) health();
    }

    async function health() {
      lastHealth = performance.now();
      let ok = false;
      try { const r = await fetch(API + '/health', { signal: AbortSignal.timeout(25000) }); ok = !!(await r.json()).live; } catch (e) { ok = false; }
      if (ok && live === false) { live = null; why = null; if (!drawn.length && !freePad.strokes.length && !busy) reset(); else { if (mode !== 'free') tracePad.setAllowed(glowEdges()); prompt(); } }
      else if (!ok && live !== true) {
        live = false; why = why || 'unreachable';
        if (!busy) { if (mode !== 'free') tracePad.setAllowed(allowedEdges()); else { freePad.enabled = false; el.padNote.hidden = false; } syncButtons(); prompt(); }
      }
    }

    async function setPuzzle() {
      el.puzWorld.classList.add('loading');
      try {
        if (mode === 'spot') {
          const pool = SPOTS.filter(s => (live === true ? true : s.recorded) && s.seed !== spot);
          const pick = (pool.length ? pool : SPOTS)[Math.floor(Math.random() * (pool.length || SPOTS.length))];
          const k2 = 's' + pick.seed;
          if (!D.puzzles[k2]) {
            const r = await fetch(`spots/${pick.seed}.json`); if (!r.ok) throw new Error('spot ' + pick.seed);
            const j = await r.json(); D.puzzles[k2] = j.puzzle; D['spot' + pick.seed] = j;
          }
          spot = pick.seed; key = k2; runs = D['spot' + spot].runs; target = D['spot' + spot].target;
          el.puzTitle.textContent = 'puzzle.jpg · logo moved · 1,476 marks';
        } else {
          spot = 0; key = 'posted'; runs = mode === 'free' ? [] : D.runs; target = D.runs.length ? D.runs[0].target : 964;
          el.puzTitle.textContent = 'puzzle.jpg · 1,476 marks';
        }
        const pc = await puzzle(key);
        pv.setSource(pc, boxes(key)); el.puzWorld.classList.remove('loading');
      } catch (e) { fail(el.puzWorld, 'The puzzle image didn’t load. Refresh to try again.'); }
    }

    async function setMode(m, fromHash) {
      if (busy && m === mode) return;
      mode = m;
      document.querySelectorAll('.mode').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
      if (!fromHash) history.replaceState(null, '', m === 'trace' ? location.pathname + location.search : '#' + m);
      tracePad.detach(); freePad.detach();
      pad().attach();
      el.padTitle.textContent = mode === 'free' ? 'freehand' : 'your drawing';
      $('#pad-ref').hidden = mode !== 'free';
      gen++; if (inflight) inflight.abort();
      await setPuzzle();
      reset();
    }

    function ink(e, p) {
      if (busy || lock || drawn.includes(e) || drawn.length >= nextAt()) return;
      if (live === false) { if (tracePad.allowed && !tracePad.allowed.has(e)) return; }
      else { const t = touching(); if (t && !t.has(e)) return; }
      drawn.push(e);
      tracePad.set(drawn, p);
      if (drawn.length >= nextAt()) { tracePad.down = false; ask(); }
      else { tracePad.setAllowed(glowEdges()); syncButtons(); prompt(); }
    }

    function strokeEnd() {
      syncButtons();
      if (lock || live === false) return;
      if (busy) { pending = true; setStatus('Jev looks at your new strokes next.'); return; }
      clearTimeout(lookTimer); lookTimer = setTimeout(() => { if (!busy && !lock) ask(); }, 600); // one look per pause, not per stroke
    }

    async function liveStep(body, my) {
      const t0 = performance.now();
      let delay = 1500;
      for (;;) {
        const ctl = inflight = new AbortController(), timer = setTimeout(() => ctl.abort(), 90000);
        let r;
        try {
          r = await fetch(API + '/step', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
        } catch (e) {
          clearTimeout(timer);
          if (my !== gen) throw new Error('stale');
          if (!ctl.signal.aborted && performance.now() - t0 < 12000) { await sleep(delay); delay = Math.min(delay * 1.5, 6000); continue; }
          throw new Error('unreachable');
        } finally { clearTimeout(timer); }
        const j = await r.json().catch(() => ({}));
        if (my !== gen) throw new Error('stale');
        if (r.ok) return { ...j, wall: performance.now() - t0 };
        // the visitor's last step still running, or Cloud Run turning a burst away: wait and try again
        if ((j.code === 'busy' || (r.status === 429 && !j.code)) && performance.now() - t0 < 45000) {
          await sleep(delay); delay = Math.min(delay * 1.5, 6000);
          if (my !== gen) throw new Error('stale');
          continue;
        }
        throw new Error(j.code || (r.status === 503 ? 'unreachable' : 'failed'));
      }
    }

    async function ask() {
      const my = gen, free = mode === 'free';
      const set = new Set(drawn), k = free ? freePad.strokes.length : drawn.length;
      const body = free ? { strokes: freePad.strokes.map(s => s.slice()), carry } : { edges: drawn.slice(), carry, spot };
      busy = true; pending = false; el.retry.hidden = true;
      if (!free) { tracePad.enabled = false; el.cv.classList.add('busy'); tracePad.setAllowed(null); } // freehand keeps drawing; Jev looks at the new strokes next
      syncButtons();
      let step = free ? null : recorded(set), source = 'recorded';
      if (!step && live === false) { busy = false; pad().enabled = true; el.cv.classList.remove('busy'); if (!free) tracePad.setAllowed(allowedEdges()); syncButtons(); prompt(); return; }
      if (!step) {
        el.puzWorld.classList.add('scanning');
        setStatus('Jev is looking at your drawing…');
        try { step = await liveStep(body, my); source = step.cached ? 'cached' : 'live'; }
        catch (err) {
          if (my !== gen || err.message === 'stale') return;
          el.puzWorld.classList.remove('scanning');
          busy = false; el.cv.classList.remove('busy');
          if (['unreachable', 'budget', 'hour', 'visitor_hour'].includes(err.message)) {
            live = false; why = err.message;
            if (free) { el.padNote.hidden = false; freePad.enabled = false; setStatus(`${offlineText()}, and freehand drawings need it. Tracing the logo still works.`); }
            else { tracePad.enabled = true; tracePad.setAllowed(allowedEdges()); prompt(); }
            say(offlineText() + '.');
          } else {
            pad().enabled = true;
            setStatus('Jev didn’t answer that one.'); say('Jev didn’t answer that one.');
            el.retry.hidden = false;
          }
          syncButtons();
          return;
        }
        el.puzWorld.classList.remove('scanning');
      }
      return answer(step, source, my, k, set);
    }

    // take one answer into the running pick, and show it
    async function answer(step, source, my, k, set) {
      const free = mode === 'free';
      if (my !== gen) return;
      if (live === null && (source === 'live' || source === 'cached')) live = true;
      asks.push({ k, set, step });
      for (const [m, p] of step.cand) acc.set(m, (acc.get(m) || 0) + p);
      const sorted = [...acc.entries()].sort((a, b) => b[1] - a[1]);
      const [m1, a1] = sorted[0], [m2, a2] = sorted[1] || [null, 0];
      const ok = a1 >= 2 * a2;
      streak = ok && streak[0] === m1 ? [m1, streak[1] + 1] : (ok ? [m1, 1] : [null, 0]);
      if (streak[1] >= 2) lock = { k, mark: m1 };
      carry = step.keep;
      pv.set({ cands: step.cand, pick: m1, locked: !!lock, label: lock ? 'Locked' : 'Jev’s pick', heat: step.noul || null });
      showMeter(key, a1, m1, a2, m2, streak[1]);
      showOptions(key, step, m1);
      const how = source === 'live' ? `Jev answered in <span class="num">${(step.wall / 1000).toFixed(1)}</span>&#8239;s.` : 'Jev has answered this drawing before.';
      const next = free ? 'Keep drawing.' : 'Draw two more edges.';
      busy = false; el.cv.classList.remove('busy');
      const after = free ? `after ${plural(k, 'stroke', 'strokes')}` : `after ${k} of ${sh.n} edges`;
      if (lock) {
        pad().enabled = false; el.lockPill.hidden = false;
        el.finish.hidden = free || k >= sh.n;
        const right = lock.mark === target;
        let text;
        if (free) text = right ? `<b>Locked onto the TypeSafe logo</b> ${after}.` : `<b>Jev locked onto this mark</b> ${after}: the one it thinks your drawing could become.`;
        else if (right) text = mode === 'spot' ? `<b>Locked onto the logo in its new spot</b> ${after}.` : `<b>Locked onto the real logo</b> ${after}. My 18 runs locked at 6 to 20.`;
        else text = `<b>Locked onto a mark that isn’t the logo</b>, ${after}.`;
        setStatus(text); say(el.status.textContent);
        syncButtons();
        await wait(700); if (my !== gen) return;
        const [cx, cy] = centre(boxes(key)[lock.mark]);
        pv.locked = true; pv.zoomTo(cx, cy, 7, 1200, () => { pv.locked = false; });
        return;
      }
      if (!free && k >= sh.n) {
        pad().enabled = false;
        setStatus(`<b>No lock</b> with all ${sh.n} edges drawn.`); say(el.status.textContent);
      } else {
        pad().enabled = true;
        if (!free) tracePad.setAllowed(glowEdges());
        setStatus(`${how} ${next}`); say(`Jev answered. Its pick so far is mark ${m1}.`);
      }
      syncButtons();
      if (free && pending && freePad.strokes.length !== k) ask();
    }

    // the running pick from these looks only
    function rewind(list) {
      asks = list; acc = new Map(); streak = [null, 0];
      for (const a of asks) {
        for (const [m, p] of a.step.cand) acc.set(m, (acc.get(m) || 0) + p);
        const [[m1, a1], [, a2] = [null, 0]] = [...acc.entries()].sort((x, y) => y[1] - x[1]);
        streak = a1 >= 2 * a2 && streak[0] === m1 ? [m1, streak[1] + 1] : (a1 >= 2 * a2 ? [m1, 1] : [null, 0]);
      }
      carry = asks.length ? asks[asks.length - 1].step.keep : [];
    }
    function clearAnswers() {
      pv.set(null, false); showMeter(key, 0, null, 0, null, 0);
      el.bars.innerHTML = '<p class="bars-empty">Jev’s options show up here after its first look.</p>';
    }

    el.again.addEventListener('click', () => reset());
    el.move.addEventListener('click', async () => { gen++; if (inflight) inflight.abort(); await setPuzzle(); reset(); });
    el.retry.addEventListener('click', () => ask());
    el.undo.addEventListener('click', () => {
      if (busy || lock) return;
      if (mode === 'free') {
        freePad.undo(); const n = freePad.strokes.length;
        if (!n) { reset(); return; }
        const kept = asks.filter(a => a.k <= n), last = kept[kept.length - 1];
        if (last && last.k === n) { rewind(kept.slice(0, -1)); answer(last.step, 'again', gen, n, last.set); } // asked already
        else { rewind(kept); ask(); }
        syncButtons(); return;
      }
      if (!drawn.length) return;
      drawn.pop(); tracePad.set(drawn, null);
      if (drawn.length < lastK()) { // the edge was part of a look: take that look back, and show the one before it
        const kept = asks.filter(a => a.k <= drawn.length), last = kept[kept.length - 1];
        if (last) { rewind(kept.slice(0, -1)); answer(last.step, 'again', gen, last.k, last.set); }
        else { rewind([]); clearAnswers(); }
      }
      tracePad.enabled = true; tracePad.setAllowed(glowEdges());
      syncButtons(); prompt();
    });
    el.finish.addEventListener('click', async () => {
      el.finish.hidden = true;
      const my = gen, left = Array.from({ length: sh.n }, (_, i) => i + 1).filter(e => !drawn.includes(e));
      // pen order: always the next edge that touches the drawing
      while (left.length && my === gen) {
        const cur = outline(sh, new Set(drawn));
        let best = 0, bd = Infinity;
        for (const e of left) {
          let d = Infinity;
          for (let i = 0; i < sh.owner.length && d > 0; i += 3) if (sh.owner[i] === e) { const x = i % sh.w, y = (i - x) / sh.w; for (let r = -3; r <= 3; r += 3) for (let c = -3; c <= 3; c += 3) { const j = (y + r) * sh.w + x + c; if (j >= 0 && j < cur.length && cur[j]) d = 0; } }
          if (d < bd) { bd = d; best = e; }
        }
        if (bd > 0) best = left[0];
        left.splice(left.indexOf(best), 1); drawn.push(best);
        tracePad.set(drawn, null); syncButtons();
        await wait(110);
      }
    });
    document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => { if (b.dataset.mode !== mode || mode === 'spot') setMode(b.dataset.mode); }));
    window.addEventListener('hashchange', () => { const m = location.hash.slice(1); if (['trace', 'free', 'spot'].includes(m) && m !== mode) setMode(m, true); });

    const start = location.hash.slice(1);
    await setMode(['free', 'spot'].includes(start) ? start : 'trace', true);
    if (API) health();
  }
  main();
})();
