// Fast escapable-ratio evaluator.
//
// The straightforward version rebuilds "every other arrow's cells" for every arrow at
// every step — O(n² · cells) per solve, about 19M operations on a 113-arrow board, which
// makes any search over boards hopeless. Instead: precompute each arrow's cells and its
// escape lane once, index which arrows' lanes cover each cell, and keep a per-arrow count
// of how many lane cells are still occupied. An arrow is free exactly when that count is
// zero, and removing an arrow only decrements the counts of arrows whose lane it stood in.
// One full peel then costs about the total lane length, not the square of the arrow count.

export function prepare(level) {
  const W = level.gridW, H = level.gridH, N = W * H;
  const n = level.arrows.length;
  const cells = [], lanes = [];
  for (const a of level.arrows) {
    const pts = a.points, cs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      let [x1, y1] = pts[i]; const [x2, y2] = pts[i + 1];
      const sx = Math.sign(x2 - x1), sy = Math.sign(y2 - y1);
      while (x1 !== x2 || y1 !== y2) { cs.push(y1 * W + x1); x1 += sx; y1 += sy; }
    }
    cs.push(pts[pts.length - 1][1] * W + pts[pts.length - 1][0]);
    cells.push(cs);
    const t = pts[pts.length - 1], p = pts[pts.length - 2];
    const dx = Math.sign(t[0] - p[0]), dy = Math.sign(t[1] - p[1]);
    const ln = [];
    let x = t[0] + dx, y = t[1] + dy;
    while (x >= 0 && y >= 0 && x < W && y < H) { ln.push(y * W + x); x += dx; y += dy; }
    lanes.push(ln);
  }
  // cell -> arrows whose lane covers it
  const head = new Int32Array(N).fill(-1);
  let total = 0; for (const ln of lanes) total += ln.length;
  const next = new Int32Array(total), who = new Int32Array(total);
  let k = 0;
  for (let i = 0; i < n; i++) for (const c of lanes[i]) { who[k] = i; next[k] = head[c]; head[c] = k; k++; }
  return { W, H, N, n, cells, lanes, head, next, who };
}

export function escapeRatio(P) {
  const { n, cells, lanes, head, next, who } = P;
  const owner = new Int32Array(P.N).fill(-1);
  for (let i = 0; i < n; i++) for (const c of cells[i]) owner[c] = i;
  const block = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (const c of lanes[i]) if (owner[c] >= 0 && owner[c] !== i) b++;
    block[i] = b;
  }
  const gone = new Uint8Array(n);
  let remaining = n, sum = 0, steps = 0;
  while (remaining > 0) {
    let freeCount = 0, pick = -1;
    for (let i = 0; i < n; i++) if (!gone[i] && block[i] === 0) { freeCount++; if (pick < 0) pick = i; }
    if (!freeCount) return { mean: Infinity, solved: false };
    sum += freeCount / remaining; steps++;
    gone[pick] = 1; remaining--;
    for (const c of cells[pick]) {
      owner[c] = -1;
      for (let e = head[c]; e !== -1; e = next[e]) { const b = who[e]; if (!gone[b] && b !== pick) block[b]--; }
    }
  }
  return { mean: sum / steps, solved: true };
}
