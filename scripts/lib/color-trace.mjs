// color-trace.mjs ─────────────────────────────────────────────────────────────
// Trace a CLEAN, COLOUR-CODED arrow-puzzle screenshot into a level.
// Each arrow is one solid colour on a dark background (a pale tutorial hand may be present).
// Strategy: vivid-only mask (drops bg / dark edges / pale hand) → grid calibration from
// stroke geometry (cell ≈ 4.6×strokeWidth, disambiguated by stroke-centre spacing) →
// sample colour at each grid intersection → connect same-colour neighbours into arrows →
// order each path + detect the arrowhead end.
import sharp from 'sharp';

const R_CELL_SW = 4.6; // cell ≈ 4.6 × stroke width (calibrated from the dense levels)

export async function loadImg(path) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const rgbAt = (x, y) => { const i = (y * W + x) * C; return [data[i], data[i + 1], data[i + 2]]; };
  const corners = [rgbAt(2, 2), rgbAt(W - 3, 2), rgbAt(2, H - 3), rgbAt(W - 3, H - 3)];
  const bg = [0, 1, 2].map(k => Math.round(corners.reduce((s, c) => s + c[k], 0) / 4));
  const vivid = new Uint8Array(W * H);
  const cr = new Uint8Array(W * H), cg = new Uint8Array(W * H), cb = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = rgbAt(x, y); const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const v = mx / 255, s = mx > 0 ? (mx - mn) / mx : 0;
    if (s > 0.35 && v > 0.42) { const i = y * W + x; vivid[i] = 1; cr[i] = r; cg[i] = g; cb[i] = b; }
  }
  return { W, H, vivid, cr, cg, cb, bg };
}

function strokeWidth(img) {
  const { W, H, vivid } = img; const runs = new Map();
  const add = r => { if (r > 0 && r < 40) runs.set(r, (runs.get(r) || 0) + 1); };
  for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { if (vivid[y * W + x]) r++; else { add(r); r = 0; } } add(r); }
  for (let x = 0; x < W; x++) { let r = 0; for (let y = 0; y < H; y++) { if (vivid[y * W + x]) r++; else { add(r); r = 0; } } add(r); }
  let sw = 5, c = 0; for (const [r, n] of runs) if (n > c) { c = n; sw = r; } return sw;
}

function centers(P, n, frac = 0.22) {
  const mx = Math.max(...P), th = mx * frac, cs = []; let s = -1;
  for (let i = 0; i < n; i++) { if (P[i] >= th) { if (s < 0) s = i; } else { if (s >= 0) { cs.push((s + i - 1) / 2); s = -1; } } }
  if (s >= 0) cs.push((s + n - 1) / 2); return cs;
}

export function calibrate(img, cellForce) {
  const { W, H, vivid } = img;
  const sw = strokeWidth(img);
  const cellA = R_CELL_SW * sw;
  const colP = new Int32Array(W), rowP = new Int32Array(H);
  let minX = W, maxX = 0, minY = H, maxY = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (vivid[y * W + x]) {
    colP[x]++; rowP[y]++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const xc = centers(colP, W), yc = centers(rowP, H);
  // cell: reduce each centre-to-centre gap to a per-cell value using cellA as the integer guide.
  const reduced = [];
  for (const arr of [xc, yc]) for (let i = 1; i < arr.length; i++) {
    const d = arr[i] - arr[i - 1]; if (d < cellA * 0.55) continue; // ignore sub-cell jitter
    const k = Math.max(1, Math.round(d / cellA)); if (k <= 4) reduced.push(d / k);
  }
  reduced.sort((a, b) => a - b);
  // cellForce: caller-supplied cell size to override auto-derivation. Auto-calibration assumes thick
  // multi-colour strokes on a dark bg; it mis-fires on low-colour / thin-stroke renders (e.g. a 3-colour
  // butterfly). A forced cell (measured from siblings) recovers the correct lattice for those.
  const cell = cellForce || (reduced.length ? reduced[Math.floor(reduced.length / 2)] : cellA);
  // origin: offset in [0,cell) maximising centres landing on the lattice
  const fit = (arr, off) => arr.reduce((s, p) => s + (Math.abs(p - off - Math.round((p - off) / cell) * cell) < sw ? 1 : 0), 0);
  const bestOff = (arr, base) => { let bo = base % cell, bs = -1; for (let o = 0; o < cell; o += 1) { const f = fit(arr, o); if (f > bs) { bs = f; bo = o; } } return bo; };
  const ox = minX - ((minX - bestOff(xc, minX)) % cell + cell) % cell;
  const oy = minY - ((minY - bestOff(yc, minY)) % cell + cell) % cell;
  const gridW = Math.round((maxX - ox) / cell), gridH = Math.round((maxY - oy) / cell);
  return { sw, cell, ox, oy, gridW, gridH, minX, maxX, minY, maxY };
}

// Sample whether a small disk around pixel (px,py) is vivid; return [vivid?, r,g,b avg]
function sampleDisk(img, px, py, rad) {
  const { W, H, vivid, cr, cg, cb } = img; let n = 0, vn = 0, R = 0, G = 0, B = 0;
  const x0 = Math.max(0, Math.round(px - rad)), x1 = Math.min(W - 1, Math.round(px + rad));
  const y0 = Math.max(0, Math.round(py - rad)), y1 = Math.min(H - 1, Math.round(py + rad));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { n++; const i = y * W + x; if (vivid[i]) { vn++; R += cr[i]; G += cg[i]; B += cb[i]; } }
  if (vn === 0) return [0, 0, 0, 0, 0]; return [vn / Math.max(1, n), Math.round(R / vn), Math.round(G / vn), Math.round(B / vn), vn];
}

export function trace(img, grid) {
  const { cell, ox, oy, gridW, gridH } = grid;
  const cd2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // node occupancy + colour at each intersection
  const nidx = (ix, iy) => iy * (gridW + 1) + ix;
  const occ = new Uint8Array((gridW + 1) * (gridH + 1));
  const ncol = [];
  for (let iy = 0; iy <= gridH; iy++) for (let ix = 0; ix <= gridW; ix++) {
    const [cov, r, g, b] = sampleDisk(img, ox + ix * cell, oy + iy * cell, Math.max(2, grid.sw * 0.8));
    if (cov > 0.33) { occ[nidx(ix, iy)] = 1; ncol[nidx(ix, iy)] = [r, g, b]; }
  }
  // connect same-colour orthogonal neighbours (edge present only if the segment midpoint is vivid too)
  const COLT = 42 * 42 * 3; // colour-similarity tolerance (squared) — tighter = fewer merged neighbours
  const adj = (ix, iy) => {
    const out = []; const id = nidx(ix, iy); if (!occ[id]) return out;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const jx = ix + dx, jy = iy + dy; if (jx < 0 || jy < 0 || jx > gridW || jy > gridH) continue;
      const jd = nidx(jx, jy); if (!occ[jd]) continue;
      // midpoint must be vivid (so we don't bridge across a gap) and colours must match
      const [mc] = sampleDisk(img, ox + (ix + dx * 0.5) * cell, oy + (iy + dy * 0.5) * cell, Math.max(2, grid.sw * 0.7));
      if (mc < 0.3) continue;
      if (cd2(ncol[id], ncol[jd]) < COLT) out.push([jx, jy]);
    }
    return out;
  };
  // flood-fill connected components (arrows)
  const seen = new Uint8Array((gridW + 1) * (gridH + 1));
  const arrows = [];
  for (let iy = 0; iy <= gridH; iy++) for (let ix = 0; ix <= gridW; ix++) {
    const id = nidx(ix, iy); if (!occ[id] || seen[id]) continue;
    const nodes = []; const st = [[ix, iy]]; seen[id] = 1;
    while (st.length) { const [cx, cy] = st.pop(); nodes.push([cx, cy]); for (const [nx, ny] of adj(cx, cy)) { const ndd = nidx(nx, ny); if (!seen[ndd]) { seen[ndd] = 1; st.push([nx, ny]); } } }
    if (nodes.length < 2) continue;
    arrows.push(nodes);
  }
  // ── Phase 1: order each component's nodes into a simplified polyline (+ its colour) ──
  const simplify = (path) => { if (path.length < 3) return path.slice();
    const s = [path[0]];
    for (let i = 1; i < path.length - 1; i++) { const a = path[i - 1], b = path[i], c = path[i + 1];
      if (Math.sign(b[0] - a[0]) !== Math.sign(c[0] - b[0]) || Math.sign(b[1] - a[1]) !== Math.sign(c[1] - b[1])) s.push(b); }
    s.push(path[path.length - 1]); return s; };
  const frags = [];
  for (const nodes of arrows) {
    const set = new Set(nodes.map(([x, y]) => x + ',' + y));
    const nb = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [x + dx, y + dy]).filter(([a, b]) => set.has(a + ',' + b));
    let ends = nodes.filter(([x, y]) => nb(x, y).length === 1);
    if (ends.length < 1) ends = [nodes[0]];
    const walk = (start) => {
      const path = [start]; const vis = new Set([start.join(',')]); let cur = start;
      while (true) { const nxts = nb(cur[0], cur[1]).filter(p => !vis.has(p.join(','))); if (!nxts.length) break;
        let nxt = nxts[0]; if (path.length >= 2) { const pd = [cur[0] - path[path.length - 2][0], cur[1] - path[path.length - 2][1]];
          const straight = nxts.find(p => p[0] - cur[0] === pd[0] && p[1] - cur[1] === pd[1]); if (straight) nxt = straight; }
        path.push(nxt); vis.add(nxt.join(',')); cur = nxt; }
      return path;
    };
    let best = walk(ends[0]); for (const e of ends) { const p = walk(e); if (p.length > best.length) best = p; }
    const cnode = nodes[Math.floor(nodes.length / 2)]; const col = ncol[nidx(cnode[0], cnode[1])] || [200, 200, 200];
    frags.push({ pts: simplify(best), col });
  }
  // ── Phase 2: merge collinear, same-colour fragments split by the tutorial hand (≤2-cell gap) ──
  const dirOf = (a, b) => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
  let didMerge = true;
  while (didMerge) {
    didMerge = false;
    search:
    for (let i = 0; i < frags.length; i++) for (let j = i + 1; j < frags.length; j++) {
      if (cd2(frags[i].col, frags[j].col) > COLT) continue;
      for (const ea of [0, 1]) for (const eb of [0, 1]) {
        const A = frags[i].pts, B = frags[j].pts;
        const pa = ea ? A[A.length - 1] : A[0], pb = eb ? B[B.length - 1] : B[0];
        const dx = pb[0] - pa[0], dy = pb[1] - pa[1], gap = Math.abs(dx) + Math.abs(dy);
        if (gap < 1 || gap > 2 || (dx !== 0 && dy !== 0)) continue;     // ≤2 cells, axis-aligned
        const axis = dx !== 0 ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
        const dA = dirOf(A[0], A[A.length - 1]), dB = dirOf(B[0], B[B.length - 1]);
        const along = d => (d[0] === axis[0] && d[1] === axis[1]) || (d[0] === -axis[0] && d[1] === -axis[1]);
        if (!along(dA) || !along(dB)) continue;                         // both run along the gap axis
        const aOrd = ea ? A.slice() : A.slice().reverse();              // ends at pa
        const bOrd = eb ? B.slice().reverse() : B.slice();             // starts at pb
        frags[i] = { pts: simplify(aOrd.concat(bOrd)), col: frags[i].col };
        frags.splice(j, 1); didMerge = true; break search;
      }
    }
  }
  // ── Phase 3: head + turn-into-head capture. Probe the arrowhead triangle in each outward
  //    direction from both ends; the strongest is the head, its direction is the escape ray. ──
  const probe = (node, dx, dy) => sampleDisk(img, ox + (node[0] + dx * 0.55) * cell, oy + (node[1] + dy * 0.55) * cell, cell * 0.5)[0];
  const evalEnd = (end, inner) => { const back = [Math.sign(inner[0] - end[0]), Math.sign(inner[1] - end[1])];
    let bd = [Math.sign(end[0] - inner[0]), Math.sign(end[1] - inner[1])], bs = -1;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { if (dx === back[0] && dy === back[1]) continue;
      const s = probe(end, dx, dy); if (s > bs) { bs = s; bd = [dx, dy]; } }
    return { score: bs, dir: bd }; };
  const out = [];
  for (const { pts: simp } of frags) {
    if (simp.length < 2) continue;
    const A = evalEnd(simp[0], simp[1]), Z = evalEnd(simp[simp.length - 1], simp[simp.length - 2]);
    let pts = simp, head = Z;
    if (A.score > Z.score) { pts = simp.slice().reverse(); head = A; }
    const last = pts[pts.length - 1], prev = pts[pts.length - 2];
    const ld = [Math.sign(last[0] - prev[0]), Math.sign(last[1] - prev[1])];
    if ((head.dir[0] !== ld[0] || head.dir[1] !== ld[1]) && head.score > 0.22) pts = pts.concat([[last[0] + head.dir[0], last[1] + head.dir[1]]]);
    out.push(simplify(pts));
  }
  return out;
}

// Full pipeline → level object with normalised coords.
export async function traceLevel(path, id, opts = {}) {
  const img = await loadImg(path);
  const grid = calibrate(img, opts.cell);
  let paths = trace(img, grid);
  // normalise so min coord = 0
  let mnx = 1e9, mny = 1e9, mxx = -1e9, mxy = -1e9;
  for (const p of paths) for (const [x, y] of p) { mnx = Math.min(mnx, x); mny = Math.min(mny, y); mxx = Math.max(mxx, x); mxy = Math.max(mxy, y); }
  paths = paths.map(p => p.map(([x, y]) => [x - mnx, y - mny]));
  // gridW/gridH = max coord + 1 (matches arrowLevels.js: points range 0..gridW-1).
  const level = { id, gridW: mxx - mnx + 1, gridH: mxy - mny + 1, arrows: paths.map((p, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: p })) };
  return { level, grid };
}
