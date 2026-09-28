/* A PLAYER, not a solver: the bot every pace number in the 2026-09-27 rebalance came from.
   Paste into the console of the dev build (npm run dev, open /games/foil-cut, enter any board so
   window.__FOIL exists), then:
       await __BOT.run(169, 200, -0.35)   // board 170, give up at 200 s, accept a little risk
   It plays the way a careful human does -- short rectangular bites out of the frontier, each one
   checked against every body's time-to-arrive and the beam's actual sweep -- and it reports the
   game-time to clear, hearts lost, and how many were lost on the ground after the cover ran out.
   What it deliberately does NOT do: cut diagonals, use items, hide in window shadows, dodge warden
   shots, or take the spike. So its times are an UPPER bound on a competent player's, and a late
   board it cannot finish is "hard", not "impossible". margin > 0 plays timid, < 0 plays bold. */
window.__BOT = (() => {
  const F = window.__FOIL, GW = 40, GH = 56, EMPTY = 0, CLAIMED = 1, TRAIL = 2, WALL = 3;
  const idx = (x, y) => y * GW + x;
  // the real claim rule: every room holding NO holder is paid out
  function fillGain(grid, path, holders) {
    const g = Int8Array.from(grid); for (const i of path) g[i] = TRAIL;
    const c = new Int32Array(GW * GH).fill(-1); let id = 0; const st = [];
    for (let i0 = 0; i0 < GW * GH; i0++) {
      if (g[i0] !== EMPTY || c[i0] >= 0) continue; let sp = 0; st[sp++] = i0; c[i0] = id;
      while (sp) {
        const i = st[--sp], x = i % GW, y = (i / GW) | 0;
        if (x + 1 < GW && g[i + 1] === EMPTY && c[i + 1] < 0) { c[i + 1] = id; st[sp++] = i + 1; }
        if (x > 0 && g[i - 1] === EMPTY && c[i - 1] < 0) { c[i - 1] = id; st[sp++] = i - 1; }
        if (y + 1 < GH && g[i + GW] === EMPTY && c[i + GW] < 0) { c[i + GW] = id; st[sp++] = i + GW; }
        if (y > 0 && g[i - GW] === EMPTY && c[i - GW] < 0) { c[i - GW] = id; st[sp++] = i - GW; }
      }
      id++;
    }
    const wild = new Set();
    for (const h of holders) { const k = c[idx(Math.floor(h.x), Math.floor(h.y))]; if (k >= 0) wild.add(k); else return -1; }
    // a closed line always takes a side: when every room holds somebody the smallest goes
    if (holders.length && id >= 2 && wild.size >= id) {
      const sz = new Int32Array(id); for (let i = 0; i < GW * GH; i++) if (g[i] === EMPTY) sz[c[i]]++;
      let small = 0; for (let q = 1; q < id; q++) if (sz[q] < sz[small]) small = q;
      wild.delete(small);
    }
    if (!holders.length) {
      const sz = new Map(); for (let i = 0; i < GW * GH; i++) if (c[i] >= 0) sz.set(c[i], (sz.get(c[i]) || 0) + 1);
      let b = -1, bs = -1; for (const [k, v] of sz) if (v > bs) { bs = v; b = k; } wild.add(b);
    }
    let gain = path.length; for (let i = 0; i < GW * GH; i++) if (g[i] === EMPTY && !wild.has(c[i])) gain++;
    return gain;
  }
  // U-shaped bites out of the frontier: in d, along w, back out
  function candidates(s) {
    const out = [], g = s.grid, dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let y = 0; y < GH; y += 2) for (let x = 0; x < GW; x += 2) {
      if (g[idx(x, y)] !== CLAIMED) continue;
      for (const [nx, ny] of dirs) {
        const ax = x + nx, ay = y + ny; if (ax < 0 || ay < 0 || ax >= GW || ay >= GH || g[idx(ax, ay)] !== EMPTY) continue;
        // the obvious human move as well: straight across to the far side
        {
          const path = []; let px = x, py = y, ok = true, sealed = false;
          for (let k = 0; k < 60; k++) {
            px += nx; py += ny;
            if (px < 0 || py < 0 || px >= GW || py >= GH) { ok = false; break; }
            const v = g[idx(px, py)]; if (v === WALL) { ok = false; break; }
            if (v === CLAIMED) { sealed = path.length > 0; break; }
            path.push(idx(px, py));
          }
          if (ok && sealed && path.length) out.push({ sx: x, sy: y, seq: [[nx, ny, path.length + 2]], path });
        }
        for (const [tx, ty] of (nx ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]])) {
          for (const d of [3, 5, 8, 12, 18]) for (const w of [4, 7, 11, 16, 24]) {
            const path = []; let px = x, py = y, ok = true, sealed = false;
            const seq = [[nx, ny, d], [tx, ty, w], [-nx, -ny, d + 2]];
            outer: for (const [dx, dy, n] of seq) {
              for (let k = 0; k < n; k++) {
                px += dx; py += dy;
                if (px < 0 || py < 0 || px >= GW || py >= GH) { ok = false; break outer; }
                const v = g[idx(px, py)]; if (v === WALL) { ok = false; break outer; }
                if (v === CLAIMED) { if (path.length) { sealed = true; break outer; } ok = false; break outer; }
                path.push(idx(px, py));
              }
            }
            if (ok && sealed && path.length) out.push({ sx: x, sy: y, seq, path });
          }
        }
      }
    }
    return out;
  }
  // seconds of slack between the cut finishing and the first thing that could reach it (<0 = late)
  function danger(s, path) {
    const T = path.length / 16 + 0.35; let worst = 1e9;
    for (const e of s.enemies) {
      if (e.t === 'light') {       // the beam hits the HEAD: sweep both, with bounces
        const lo = 2, hi = GW - 3; let p = e.pos, v = e.vel || 8, bad = false;
        for (let tt = 0; tt <= T + 0.3; tt += 0.04) {
          const k = Math.min(path.length - 1, Math.floor(tt * 16)); const hx = (path[k] % GW) + 0.5;
          if (Math.abs(hx - p) < (e.width || 1.5) + 1.2) { bad = true; break; }
          p += v * 0.04; if (p < lo) { p = lo + (lo - p); v = -v; } if (p > hi) { p = hi - (p - hi); v = -v; }
        }
        if (bad) worst = Math.min(worst, -1);
        continue;
      }
      const spd = Math.max(0.1, Math.hypot(e.vx || 0, e.vy || 0) || e.spd || 8) * (e.t === 'dog' ? 1.45 : 1);
      let d = 1e9;
      for (const i of path) { const x = i % GW + 0.5, y = ((i / GW) | 0) + 0.5; d = Math.min(d, Math.hypot(x - e.x, y - e.y) - (e.rad || 0.6)); }
      if (e.t === 'tack') { if (d < 1.8) worst = Math.min(worst, -1); continue; }
      worst = Math.min(worst, d / spd - T);
    }
    return worst;
  }
  function bfs(s, from, to) {
    const g = s.grid, prev = new Int32Array(GW * GH).fill(-2), q = [from]; prev[from] = -1; let h = 0;
    while (h < q.length) {
      const i = q[h++]; if (i === to) break; const x = i % GW, y = (i / GW) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ax = x + dx, ay = y + dy; if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
        const j = idx(ax, ay); if (prev[j] !== -2 || g[j] !== CLAIMED) continue; prev[j] = i; q.push(j);
      }
    }
    if (prev[to] === -2) return null; const p = []; for (let i = to; i !== -1; i = prev[i]) p.push(i); return p.reverse();
  }
  async function run(level, maxSecs = 180, margin = 0.1) {
    F.level(level); await new Promise((r) => setTimeout(r, 40));
    let s = F.state(); s.phase = 'play'; s.peekT = 0; s.brief = null;
    let t = 0, cuts = 0, paid = 0, idle = 0, groundLost = 0; const h0 = s.hearts; const why = { hit: 0, severed: 0, other: 0 };
    const tickN = (n) => {
      for (let k = 0; k < n; k++) {
        const hb = F.state().hearts, cb = F.state().cutting; F.step(16, 1); t += 0.016;
        if (F.state().hearts < hb && !cb) groundLost++;
      }
    };
    while (t < maxSecs) {
      s = F.state(); if (s.phase === 'win' || s.phase === 'lose') break;
      if (s.phase !== 'play' || s.cutting) { tickN(1); continue; }
      const holders = s.enemies.filter((e) => e.holds);
      let best = null;
      for (const c of candidates(s)) {
        if (danger(s, c.path) <= margin) continue;
        const gain = fillGain(s.grid, c.path, holders); if (gain <= c.path.length) continue;
        const walk = bfs(s, idx(s.px, s.py), idx(c.sx, c.sy)); if (!walk) continue;
        const score = gain / (c.path.length + walk.length * 0.6 + 6);
        if (!best || score > best.score) best = { ...c, gain, walk, score };
      }
      if (!best) { idle++; tickN(10); continue; }
      for (let k = 1; k < best.walk.length; k++) {
        const x = best.walk[k] % GW, y = (best.walk[k] / GW) | 0; s = F.state();
        s.dir = { x: Math.sign(x - s.px), y: Math.sign(y - s.py) }; s.pending = null;
        let guard = 0;
        while ((s.px !== x || s.py !== y) && guard++ < 60) { tickN(1); s = F.state(); if (s.phase !== 'play' || s.cutting) break; }
        if (s.phase !== 'play' || s.cutting) break;
      }
      s = F.state(); if (s.phase !== 'play' || s.cutting) continue;
      if (s.px !== best.sx || s.py !== best.sy) { s.dir = { x: 0, y: 0 }; continue; }
      if (danger(s, best.path) <= margin * 0.5) { s.dir = { x: 0, y: 0 }; tickN(4); continue; }
      cuts++;
      const pct0 = s.pct, h1 = s.hearts, sev1 = s.severed || 0; let begun = false;
      for (const [dx, dy, n] of best.seq) {
        s = F.state(); s.dir = { x: dx, y: dy }; s.pending = null;
        const sx = s.px, sy = s.py; let guard = 0;
        while (guard++ < 200) {
          tickN(1); s = F.state(); if (s.cutting) begun = true;
          if (s.phase !== 'play' || (begun && !s.cutting)) break;
          if (Math.abs(s.px - sx) + Math.abs(s.py - sy) >= n) break;
        }
        if (s.phase !== 'play' || (begun && !s.cutting)) break;
      }
      let guard = 0; while (F.state().cutting && F.state().phase === 'play' && guard++ < 300) tickN(1);
      while (F.state().phase === 'rewind') tickN(1);
      s = F.state();
      if (s.pct > pct0) paid++; else if (s.hearts < h1) why.hit++; else if ((s.severed || 0) > sev1) why.severed++; else why.other++;
      s.dir = { x: 0, y: 0 };
    }
    s = F.state();
    return { lvl: level + 1, result: s.phase, secs: +t.toFixed(1), pct: +s.pct.toFixed(1), target: s.L.target,
      cuts, paid, why, heartsLost: h0 - s.hearts, groundLost, idle };
  }
  return { run };
})();
