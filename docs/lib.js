/* Build to find: code shared by the game (index.html) and the explainer (how.html). Draws from
   Jev's recorded answers in data.js / play-data.js; the live game also asks the server, in play.js. */
(() => {
  'use strict';
  const D = window.JEV || { runs: [], puzzles: {}, shapes: {}, noul: {} };

  const IMG_W = 1671, IMG_H = 941;
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => RM.matches;
  // colours on the black "puzzle world" canvases (the same in light and dark)
  const W = { cand: '#ffcf5c', pick: '#3fe0d0', truth: '#ffffff', ink: [218, 28, 114], fam: ['#a78bfa', '#fb923c', '#4ade80'] };
  const FAM = ['vertical', 'falling', 'rising'];
  const $ = (s, el = document) => el.querySelector(s);
  const cssv = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
  const ord = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] || 'th'));
  const easeOut = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
  const dprOf = () => Math.min(2, window.devicePixelRatio || 1);
  const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  function tween(ms, fn, done) {
    if (reduced() || ms <= 0) { fn(1); if (done) done(); return { stop() {} }; }
    let stopped = false, raf;
    const t0 = performance.now();
    const step = now => {
      if (stopped) return;
      const t = Math.min(1, (now - t0) / ms);
      fn(easeOut(t));
      if (t < 1) raf = requestAnimationFrame(step); else if (done) done();
    };
    raf = requestAnimationFrame(step);
    return { stop() { stopped = true; cancelAnimationFrame(raf); } };
  }
  const wait = ms => new Promise(r => setTimeout(r, reduced() ? 0 : ms));

  /* ---------- data ---------- */
  const runById = new Map(D.runs.map(r => [r.id, r]));
  const logoRuns = D.runs.filter(r => r.shape === 'logo');
  const boxCache = new Map();
  function boxes(p) {
    if (!boxCache.has(p)) {
      const b = D.puzzles[p].boxes, out = [];
      for (let i = 0; i < b.length; i += 4) out.push([b[i], b[i + 1], b[i + 2], b[i + 3]]);
      boxCache.set(p, out);
    }
    return boxCache.get(p);
  }
  const centre = b => [b[0] + b[2] / 2, b[1] + b[3] / 2];
  const edgesOf = run => D.shapes[run.shape].n;

  // running totals and the lock rule, exactly as build_search.lock_at
  function analyse(run) {
    if (run._a) return run._a;
    const acc = new Map();
    let streak = [null, 0], lockIdx = -1, lockMark = null;
    const steps = run.steps.map((st, i) => {
      for (const [m, p] of st.cand) acc.set(m, (acc.get(m) || 0) + p);
      const sorted = [...acc.entries()].sort((a, b) => b[1] - a[1]);
      const [m1, a1] = sorted[0];
      const [m2, a2] = sorted[1] || [null, 0];
      const ok = a1 >= 2 * a2;
      streak = ok && streak[0] === m1 ? [m1, streak[1] + 1] : (ok ? [m1, 1] : [null, 0]);
      if (lockIdx < 0 && streak[1] >= 2) { lockIdx = i; lockMark = m1; }
      return { k: st.k, leader: m1, a1, second: m2, a2, totals: new Map(acc) };
    });
    const want = run.lock[0] === null ? -1 : run.steps.findIndex(s => s.k === run.lock[0]);
    if (want !== lockIdx || (lockIdx >= 0 && lockMark !== run.lock[1])) console.warn('lock differs from the saved result', run.id);
    run._a = { steps, lockIdx, lockMark };
    return run._a;
  }

  function runLabel(run) {
    const seed = parseInt(run.puzzle.replace(/\D/g, ''), 10);
    if (run.group === 'posted') return `As posted, pen starting at edge ${run.start}`;
    if (run.group === 'moved') return `Logo moved to spot ${seed - 7009}, pen starting at edge ${run.start}`;
    if (run.group === 'fresh') return `Logo at new spot ${seed - 7009}, pen starting at edge ${run.start}`;
    return run.shape === 'cube' ? 'Control: a cube sketch on the posted puzzle' : 'Control: a staircase sketch on the posted puzzle';
  }

  /* ---------- images ---------- */
  const imgCache = new Map();
  function loadImg(src) {
    if (!imgCache.has(src)) imgCache.set(src, new Promise((res, rej) => {
      const im = new Image(); im.decoding = 'async'; im.onload = () => res(im); im.onerror = () => rej(new Error('image ' + src.slice(0, 40))); im.src = src;
    }));
    return imgCache.get(src);
  }
  const puzCache = new Map();
  function puzzle(name) {
    if (!puzCache.has(name)) puzCache.set(name, (async () => {
      const base = await loadImg('puzzle.jpg');
      const c = mkCanvas(base.naturalWidth, base.naturalHeight), g = c.getContext('2d');
      g.drawImage(base, 0, 0);
      for (const p of D.puzzles[name].patches) g.drawImage(await loadImg(p.png), p.x, p.y);
      return c;
    })());
    return puzCache.get(name);
  }
  const shapeCache = new Map();
  function shape(name) {
    if (!shapeCache.has(name)) shapeCache.set(name, (async () => {
      const s = D.shapes[name], im = await loadImg(s.png);
      const c = mkCanvas(s.w, s.h), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, s.w, s.h).data, N = s.w * s.h;
      const owner = new Uint8Array(N), ink = new Uint8Array(N);
      for (let i = 0; i < N; i++) { owner[i] = d[i * 4]; ink[i] = d[i * 4 + 1] > 127 ? 1 : 0; }
      return { name, ...s, owner, ink };
    })());
    return shapeCache.get(name);
  }

  // strokes.render_outline: the shown edges' ink, minus a 2-step erosion, grown by one pixel
  const outlineCache = new Map();
  function outline(sh, shown) {
    const key = sh.name + '|' + [...shown].sort((a, b) => a - b).join(',');
    if (outlineCache.has(key)) return outlineCache.get(key);
    const { w, h, owner, ink } = sh, N = w * h;
    const on = new Uint8Array(256);
    for (const e of shown) on[e] = 1;
    const U = new Uint8Array(N);
    for (let i = 0; i < N; i++) U[i] = ink[i] && on[owner[i]] ? 1 : 0;
    let E = U;
    for (let it = 0; it < 2; it++) {
      const n = new Uint8Array(N);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (E[i] && E[i - 1] && E[i + 1] && E[i - w] && E[i + w]) n[i] = 1;
      }
      E = n;
    }
    const out = new Uint8Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!(U[i] && !E[i])) continue;
      out[i] = 1;
      if (x > 0) out[i - 1] = 1; if (x < w - 1) out[i + 1] = 1;
      if (y > 0) out[i - w] = 1; if (y < h - 1) out[i + w] = 1;
    }
    outlineCache.set(key, out);
    if (outlineCache.size > 400) outlineCache.delete(outlineCache.keys().next().value);
    return out;
  }

  // marks.crop: a square around the mark, 1.7 times its longer side
  function cropInto(cv, pc, b, css) {
    const d = dprOf(), px = Math.round(css * d);
    cv.width = px; cv.height = px;
    const g = cv.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, px, px);
    const s = Math.trunc(Math.max(b[2], b[3]) * 1.7);
    const l = Math.trunc(b[0] + b[2] / 2 - s / 2), t = Math.trunc(b[1] + b[3] / 2 - s / 2);
    const sx0 = Math.max(0, l), sy0 = Math.max(0, t), sx1 = Math.min(pc.width, l + s), sy1 = Math.min(pc.height, t + s);
    const k = px / s;
    g.imageSmoothingQuality = 'high';
    if (sx1 > sx0 && sy1 > sy0) g.drawImage(pc, sx0, sy0, sx1 - sx0, sy1 - sy0, (sx0 - l) * k, (sy0 - t) * k, (sx1 - sx0) * k, (sy1 - sy0) * k);
    return cv;
  }
  const thumbUrlCache = new Map();
  function thumbUrl(pc, puzzleName, m) {
    const key = puzzleName + '|' + m;
    if (!thumbUrlCache.has(key)) thumbUrlCache.set(key, cropInto(mkCanvas(1, 1), pc, boxes(puzzleName)[m], 40).toDataURL());
    return thumbUrlCache.get(key);
  }

  /* ---------- the sketch ---------- */
  class Sketch {
    constructor(cv) {
      this.cv = cv; this.g = cv.getContext('2d'); this.tok = 0; this.prev = null; this.anim = null;
      this.base = mkCanvas(cv.width, cv.height); this.flash = mkCanvas(cv.width, cv.height);
      this.clear();
    }
    clear() { this.prev = null; this.g.fillStyle = '#000'; this.g.fillRect(0, 0, this.cv.width, this.cv.height); }
    async show(shapeName, shown, flash = true) {
      const tok = ++this.tok;
      const sh = await shape(shapeName);
      if (tok !== this.tok) return;
      if (this.cv.width !== sh.w) { this.cv.width = sh.w; this.cv.height = sh.h; this.base = mkCanvas(sh.w, sh.h); this.flash = mkCanvas(sh.w, sh.h); }
      const mask = outline(sh, shown);
      const N = sh.w * sh.h;
      const bd = new ImageData(sh.w, sh.h), fd = new ImageData(sh.w, sh.h);
      let fresh = 0;
      const prev = this.prev && this.prev.length === N ? this.prev : null;
      for (let i = 0; i < N; i++) {
        const j = i * 4;
        bd.data[j + 3] = 255;
        if (mask[i]) {
          bd.data[j] = W.ink[0]; bd.data[j + 1] = W.ink[1]; bd.data[j + 2] = W.ink[2];
          if (!prev || !prev[i]) { fd.data[j] = 255; fd.data[j + 1] = 236; fd.data[j + 2] = 246; fd.data[j + 3] = 255; fresh++; }
        }
      }
      this.base.getContext('2d').putImageData(bd, 0, 0);
      this.flash.getContext('2d').putImageData(fd, 0, 0);
      this.prev = mask;
      if (this.anim) this.anim.stop();
      const paint = a => {
        this.g.globalAlpha = 1; this.g.drawImage(this.base, 0, 0);
        if (a > 0) { this.g.globalAlpha = a; this.g.drawImage(this.flash, 0, 0); this.g.globalAlpha = 1; }
      };
      if (!flash || !fresh || !prev) paint(0);
      else this.anim = tween(900, t => paint(1 - t));
    }
  }

  /* ---------- the puzzle ---------- */
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  class PuzzleView {
    constructor(cv, opts = {}) {
      this.c = cv; this.g = cv.getContext('2d'); this.opts = opts;
      this.src = null; this.bx = null; this.o = null; this.view = null; this.ringA = 1; this.pickBox = null;
      this.loupe = null; this.anims = {}; this.heatA = 0;
      new ResizeObserver(() => this.resize()).observe(cv);
      if (opts.clickZoom) {
        cv.addEventListener('click', e => {
          if (this.locked) return;
          const r = cv.getBoundingClientRect();
          if (this.zoomed()) this.fit(650);
          else { const v = this.cur(); const tx = this.W / 2 - v.cx * v.s, ty = this.H / 2 - v.cy * v.s;
            this.zoomTo((e.clientX - r.left - tx) / v.s, (e.clientY - r.top - ty) / v.s, 5, 700); }
        });
      }
      if (opts.loupe) {
        cv.addEventListener('pointermove', e => {
          if (e.pointerType !== 'mouse' || this.zoomed() || this.locked) { if (this.loupe) { this.loupe = null; this.draw(); } return; }
          const r = cv.getBoundingClientRect(); this.loupe = { x: e.clientX - r.left, y: e.clientY - r.top }; this.draw();
        });
        cv.addEventListener('pointerleave', () => { this.loupe = null; this.draw(); });
      }
    }
    resize() {
      const r = this.c.getBoundingClientRect(); if (!r.width) return;
      this.dpr = dprOf(); this.W = r.width; this.H = r.height;
      this.c.width = Math.round(r.width * this.dpr); this.c.height = Math.round(r.height * this.dpr);
      this.draw();
    }
    fitS() { return Math.max(this.W / IMG_W, this.H / IMG_H); }
    cur() {
      const fs = this.fitS();
      const v = this.view || { cx: IMG_W / 2, cy: IMG_H / 2, s: fs };
      const s = Math.max(fs, v.s);
      const hw = this.W / (2 * s), hh = this.H / (2 * s);
      return { s, cx: Math.min(Math.max(v.cx, hw), IMG_W - hw), cy: Math.min(Math.max(v.cy, hh), IMG_H - hh) };
    }
    zoomed() { return this.view && this.view.s > this.fitS() * 1.05; }
    animView(to, ms, done) {
      const from = this.cur();
      if (this.anims.view) this.anims.view.stop();
      this.anims.view = tween(ms, t => {
        const s = Math.exp(Math.log(from.s) + (Math.log(to.s) - Math.log(from.s)) * t);
        this.view = { cx: from.cx + (to.cx - from.cx) * t, cy: from.cy + (to.cy - from.cy) * t, s };
        this.draw();
      }, () => { if (done) done(); this.syncCursor(); if (this.opts.onZoom) this.opts.onZoom(this.zoomed()); });
    }
    zoomTo(cx, cy, factor, ms = 700, done) { this.loupe = null; this.animView({ cx, cy, s: this.fitS() * factor }, ms, done); }
    fit(ms = 650, done) { this.animView({ cx: IMG_W / 2, cy: IMG_H / 2, s: this.fitS() }, ms, () => { this.view = null; this.draw(); if (done) done(); }); }
    syncCursor() { this.c.classList.toggle('zoomed', !!this.zoomed()); }
    setSource(pc, bx) { this.src = pc; this.bx = bx; this.draw(); }
    set(o, animate = true) {
      const prev = this.o;
      this.o = o;
      const B = this.bx;
      const target = o && o.pick != null && B ? B[o.pick] : null;
      if (this.anims.pick) this.anims.pick.stop();
      if (target && this.pickBox && animate && (!prev || prev.pick !== o.pick)) {
        const from = this.pickBox.slice();
        this.anims.pick = tween(520, t => { this.pickBox = from.map((v, i) => v + (target[i] - v) * t); this.draw(); });
      } else this.pickBox = target ? target.slice() : null;
      if (this.anims.ring) this.anims.ring.stop();
      if (this.anims.heat) this.anims.heat.stop();
      // the Noul screen: every mark glows by its score, then fades as the Choice options ring in
      if (animate && o && o.heat && (!prev || prev.heat !== o.heat) && !reduced()) this.anims.heat = tween(2200, t => { this.heatA = 1 - t; this.draw(); });
      else this.heatA = 0;
      if (animate && o && o.cands && (!prev || prev.cands !== o.cands)) this.anims.ring = tween(o.heat ? 1100 : 420, t => { this.ringA = t; this.draw(); });
      else { this.ringA = 1; this.draw(); }
    }
    draw() {
      const g = this.g; if (!this.W) return;
      g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#000'; g.fillRect(0, 0, this.c.width, this.c.height);
      if (!this.src) return;
      const v = this.cur(), tx = this.W / 2 - v.cx * v.s, ty = this.H / 2 - v.cy * v.s;
      this.paint(g, v.s, tx, ty);
      if (this.loupe) {
        const { x, y } = this.loupe, R = Math.min(84, this.W * 0.16), m = 5;
        const s2 = v.s * m, px = (x - tx) / v.s, py = (y - ty) / v.s;
        g.save(); g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.clip();
        g.fillStyle = '#000'; g.fillRect(x - R, y - R, 2 * R, 2 * R);
        this.paint(g, s2, x - px * s2, y - py * s2);
        g.restore();
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.5; g.stroke();
      }
    }
    paint(g, s, tx, ty) {
      const d = this.dpr;
      g.setTransform(d * s, 0, 0, d * s, d * tx, d * ty);
      g.imageSmoothingEnabled = s < 2;
      g.drawImage(this.src, 0, 0);
      const o = this.o, B = this.bx; if (!o || !B) return;
      const lw = px => px / s;
      if (o.heat && this.heatA > 0.01) {
        if (o.heatHi == null) { o.heatLo = Math.min(...o.heat); o.heatHi = Math.max(...o.heat); }
        g.fillStyle = W.cand;
        for (let i = 0; i < B.length; i++) {
          const a = (o.heat[i] - o.heatLo) / Math.max(1, o.heatHi - o.heatLo);
          if (a < 0.2) continue;
          const b = B[i], [cx, cy] = centre(b);
          g.globalAlpha = this.heatA * a * a * 0.75;
          g.beginPath(); g.arc(cx, cy, Math.max(b[2], b[3]) * 0.72, 0, Math.PI * 2); g.fill();
        }
        g.globalAlpha = 1;
      }
      if (o.allBoxes) {
        const z = s / this.fitS();
        g.strokeStyle = `rgba(255,255,255,${Math.min(0.6, Math.max(0.1, (z - 1) / 3)).toFixed(2)})`; g.lineWidth = lw(1); g.beginPath();
        for (const b of B) g.rect(b[0] - 1.5, b[1] - 1.5, b[2] + 3, b[3] + 3);
        g.stroke();
      }
      if (o.cands && this.ringA > 0) {
        const max = Math.max(1e-6, ...o.cands.map(c => c[1]));
        g.strokeStyle = W.cand; g.lineWidth = lw(1.7);
        for (const [m, p] of o.cands) {
          const b = B[m], [cx, cy] = centre(b);
          g.globalAlpha = this.ringA * (0.38 + 0.62 * Math.min(1, p / max));
          g.beginPath(); g.arc(cx, cy, Math.max(b[2], b[3]) * 0.62 + 3, 0, Math.PI * 2); g.stroke();
        }
        g.globalAlpha = 1;
      }
      if (o.showTruth && o.truth != null) {
        const b = B[o.truth], [cx, cy] = centre(b);
        g.setLineDash([lw(4), lw(3)]); g.strokeStyle = W.truth; g.lineWidth = lw(1.8);
        g.beginPath(); g.arc(cx, cy, Math.max(b[2], b[3]) * 0.62 + 3 + lw(6), 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
      }
      if (this.pickBox) {
        const [x, y, w, h] = this.pickBox, pad = 4;
        g.strokeStyle = W.pick; g.lineWidth = lw(o.locked ? 3 : 2);
        g.strokeRect(x - pad, y - pad, w + 2 * pad, h + 2 * pad);
        if (o.label) {
          g.setTransform(d, 0, 0, d, 0, 0);
          g.font = '600 11px Geist, system-ui, sans-serif';
          const text = o.label.toUpperCase(), tw = g.measureText(text).width, bw = tw + 12, bh = 19;
          const sx = (x - pad) * s + tx, sy = (y - pad) * s + ty;
          let bx = Math.min(Math.max(4, sx), this.W - bw - 4), by = sy - bh - 5;
          if (by < 4) by = (y + h + pad) * s + ty + 5;
          g.fillStyle = o.locked ? W.pick : 'rgba(0,0,0,.8)'; roundRect(g, bx, by, bw, bh, 4); g.fill();
          if (!o.locked) { g.strokeStyle = W.pick; g.lineWidth = 1; g.stroke(); }
          g.fillStyle = o.locked ? '#04201d' : W.pick; g.fillText(text, bx + 6, by + 13.5);
          g.setTransform(d * s, 0, 0, d * s, d * tx, d * ty);
        }
      }
    }
  }

  /* ---------- bars ---------- */
  function renderBars(el, run, i, { showTruth = false, limit = 6 } = {}) {
    const st = run.steps[i], A = analyse(run), pick = A.steps[i].leader;
    const top = st.cand.slice(0, limit);
    const max = Math.max(top.length ? top[0][1] : 0, st.none, 1e-4);
    const rows = [];
    const row = (m, p, name) => {
      const r = document.createElement('div');
      r.className = 'bar-row' + (m == null ? ' none' : '') + (m === pick ? ' pick' : '') + (showTruth && m === run.target ? ' truth' : '');
      const th = m == null ? document.createElement('span') : document.createElement('canvas');
      th.className = 'thumb' + (m == null ? ' thumb-none' : '');
      if (m == null) th.textContent = '∅';
      const mid = document.createElement('div');
      if (name) { const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = name; mid.append(nm); }
      const tr = document.createElement('div'); tr.className = 'track';
      const fill = document.createElement('i'); tr.append(fill);
      mid.append(tr);
      const val = document.createElement('span'); val.className = 'val'; val.textContent = f2(p);
      r.append(th, mid, val);
      rows.push([r, fill, p / max, th, m]);
      return r;
    };
    const ranked = st.cand.map(c => c[0]);
    for (const [m, p] of top) {
      const bits = [];
      if (m === pick) bits.push(i >= A.lockIdx && A.lockIdx >= 0 ? 'locked pick' : 'running pick');
      if (showTruth && m === run.target) bits.push('real logo');
      row(m, p, bits.join(' \u00b7 '));
    }
    row(null, st.none, 'none of them');
    el.replaceChildren(...rows.map(r => r[0]));
    if (showTruth) {
      const idx = ranked.indexOf(run.target);
      if (idx >= limit) {
        const p = document.createElement('p'); p.className = 'bars-note';
        p.textContent = `The real logo got ${f2(st.cand[idx][1])}, ${ord(idx + 1)} of ${ranked.length} options.`;
        el.append(p);
      } else if (idx < 0) {
        const p = document.createElement('p'); p.className = 'bars-note';
        p.textContent = 'The real logo wasn’t among the options at this step.';
        el.append(p);
      }
    }
    requestAnimationFrame(() => requestAnimationFrame(() => rows.forEach(([, f, w]) => f.style.setProperty('--w', Math.max(0.004, w)))));
    puzzle(run.puzzle).then(pc => rows.forEach(([, , , th, m]) => { if (m != null) cropInto(th, pc, boxes(run.puzzle)[m], 36); })).catch(() => {});
  }

  /* ---------- running-totals chart ---------- */
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (t, a = {}) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
  async function chart(svg, run, { upto = null, animate = false, showTruth = true } = {}) {
    const tok = svg._tok = (svg._tok || 0) + 1;
    const A = analyse(run), n = run.steps.length;
    const Wd = Math.max(260, svg.getBoundingClientRect().width || svg.parentNode.clientWidth), H = +(svg.dataset.h || 240);
    const narrow = Wd < 460;
    const pad = { l: 34, r: narrow ? 40 : 100, t: 22, b: 40 };
    const x = i => pad.l + (n === 1 ? 0 : i * (Wd - pad.l - pad.r) / (n - 1));
    const pickMark = A.lockMark != null ? A.lockMark : A.steps[n - 1].leader;
    const fin = A.steps[n - 1].totals;
    const set = new Set();
    A.steps.forEach(s => { set.add(s.leader); if (s.second != null) set.add(s.second); });
    let marks = [...set].sort((a, b) => (fin.get(b) || 0) - (fin.get(a) || 0)).slice(0, 5);
    for (const must of [pickMark, run.target]) if (!marks.includes(must)) marks[marks.length - 1] = must;
    marks = [...new Set(marks)];
    let ymax = 0;
    A.steps.forEach(s => { ymax = Math.max(ymax, s.a1, 2 * s.a2); });
    const stepY = ymax > 4 ? 1 : ymax > 2 ? 0.5 : ymax > 1 ? 0.25 : 0.2;
    ymax = Math.ceil(ymax * 1.06 / stepY) * stepY;
    const y = v => H - pad.b - (v / ymax) * (H - pad.t - pad.b);
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${Wd} ${H}`); svg.setAttribute('height', H);
    svg.classList.toggle('draw', animate && !reduced());
    const clipId = 'c' + Math.random().toString(36).slice(2, 8);
    const defs = sv('defs'); const cp = sv('clipPath', { id: clipId });
    cp.append(sv('rect', { x: 0, y: 0, width: upto == null ? Wd : x(upto) + 1.5, height: H })); defs.append(cp); svg.append(defs);
    for (let v = 0; v <= ymax + 1e-9; v += stepY) {
      svg.append(sv('line', { class: 'tick', x1: pad.l, x2: Wd - pad.r + 8, y1: y(v), y2: y(v) }));
      const t = sv('text', { x: pad.l - 8, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = v.toFixed(stepY < 0.5 ? (stepY < 0.25 ? 1 : 2) : 1).replace(/\.0+$/, '').replace(/^0$/, '0'); svg.append(t);
    }
    const every = (Wd - pad.l - pad.r) / Math.max(1, n - 1) < 26 ? 2 : 1;
    run.steps.forEach((s, i) => {
      if (i % every && i !== n - 1) return;
      const t = sv('text', { x: x(i), y: H - pad.b + 18, 'text-anchor': 'middle' }); t.textContent = s.k; svg.append(t);
    });
    const xl = sv('text', { x: x(n - 1), y: H - 2, 'text-anchor': 'end' }); xl.textContent = 'edges drawn'; svg.append(xl);
    const yl = sv('text', { x: pad.l - 8, y: pad.t - 10, 'text-anchor': 'start' }); yl.textContent = 'running total'; svg.append(yl);
    const g = sv('g', { 'clip-path': `url(#${clipId})` }); svg.append(g);
    const path = vals => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    g.append(sv('path', { class: 'ln ln-thr', d: path(A.steps.map(s => 2 * s.a2)) }));
    const order = marks.slice().sort((a, b) => (a === pickMark) - (b === pickMark) || (a === run.target) - (b === run.target));
    for (const m of order) {
      const cls = m === pickMark ? 'ln-pick' : (showTruth && m === run.target) ? 'ln-truth' : 'ln-other';
      g.append(sv('path', { class: 'ln ' + cls, d: path(A.steps.map(s => s.totals.get(m) || 0)), pathLength: 1 }));
    }
    if (A.lockIdx >= 0 && (upto == null || upto >= A.lockIdx)) {
      const lx = x(A.lockIdx), ly = y(A.steps[A.lockIdx].totals.get(A.lockMark));
      svg.append(sv('circle', { class: 'pick-dot', cx: lx, cy: ly, r: 5 }));
      const t = sv('text', { class: 'lbl-pick', x: lx + 8, y: ly - 9, 'text-anchor': lx > Wd * 0.6 ? 'end' : 'start' });
      if (lx > Wd * 0.6) t.setAttribute('x', lx - 8);
      t.textContent = `locked at ${A.steps[A.lockIdx].k}`; svg.append(t);
    }
    if (upto != null) svg.append(sv('line', { class: 'head', x1: x(upto), x2: x(upto), y1: pad.t - 4, y2: H - pad.b }));
    // end labels with thumbnails of the marks
    const last = upto == null ? n - 1 : upto;
    const ends = marks.filter(m => m === pickMark || (showTruth && m === run.target)).map(m => ({ m, yy: y(A.steps[last].totals.get(m) || 0) }));
    ends.sort((a, b) => a.yy - b.yy);
    for (let j = 1; j < ends.length; j++) if (ends[j].yy - ends[j - 1].yy < 24) ends[j].yy = ends[j - 1].yy + 24;
    let pc;
    try { pc = await puzzle(run.puzzle); } catch (e) { return; }
    if (tok !== svg._tok) return;
    for (const e of ends) {
      const ex = x(last) + 8;
      const im = sv('image', { x: ex, y: e.yy - 10, width: 20, height: 20, href: thumbUrl(pc, run.puzzle, e.m) });
      svg.append(im);
      if (!narrow) {
        const t = sv('text', { class: e.m === pickMark ? 'lbl-pick' : 'lbl-truth', x: ex + 26, y: e.yy + 4 });
        const locked = A.lockIdx >= 0 && last >= A.lockIdx;
        t.textContent = showTruth ? (e.m === run.target ? 'real logo' : (locked ? 'locked mark' : 'running pick')) : (locked ? 'locked mark' : 'running pick');
        svg.append(t);
      }
    }
  }


  /* ---------- page chrome ---------- */
  function chrome() {
    const bar = $('#bar');
    const onScroll = () => bar.classList.toggle('scrolled', window.scrollY > 8);
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
    $('#theme').addEventListener('click', () => {
      const root = document.documentElement;
      const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
      root.dataset.theme = dark ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch (e) {}
      document.dispatchEvent(new Event('themechange'));
    });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => document.dispatchEvent(new Event('themechange')));
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    document.querySelectorAll('.reveal').forEach(el => io.observe(el));
    const links = [...document.querySelectorAll('.nav a')];
    const so = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) links.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }), { rootMargin: '-45% 0px -50% 0px' });
    document.querySelectorAll('main section[id]').forEach(s => so.observe(s));
  }
  function fail(fig, text) {
    fig.classList.remove('loading');
    if (!fig.querySelector('.err')) fig.insertAdjacentHTML('beforeend', `<div class="err">${text}</div>`);
  }

  window.BTF = { D, IMG_W, IMG_H, W, FAM, $, cssv, f2, ord, easeOut, dprOf, mkCanvas, tween, wait, reduced,
    runById, logoRuns, boxes, centre, edgesOf, analyse, runLabel, loadImg, puzzle, shape, outline, cropInto,
    thumbUrl, Sketch, roundRect, PuzzleView, renderBars, chart, chrome, fail };
})();
