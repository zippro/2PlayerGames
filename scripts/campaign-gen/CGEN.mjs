// Campaign board generator for Arrow Sort Out levels 2001-4000.
//
// Solvability is structural. Arrows are placed one at a time and the removal order is
// the REVERSE of the placement order, so when we place an arrow its escape lane only
// has to clear what is ALREADY placed — cells still empty may be crossed, because
// whatever fills them later is removed earlier.
//
// Coverage comes from cutting one Hamiltonian path over the whole grid into runs, so
// every cell belongs to some arrow and the board packs wall to wall.
//
// Placement runs centre-outward: the already-placed mass grows as a blob in the middle
// and the free cells stay a ring touching the border, so a new arrow can nearly always
// find a lane out. Greedy nearest-fit placement dead-ends almost immediately.
//
// The difficulty knob is `occlusion`. An arrow whose lane crosses cells that are still
// free will be blocked by whatever lands there later — and since those are removed
// first, solvability is untouched while the arrow stays stuck for longer. Scoring
// candidates by how much of their lane is still free therefore lowers the escapable
// ratio (how many arrows can move at any step) without touching board size or density.
// That matters because the campaign has run out of the other levers: at level 2000 the
// median board is already 100% full and 35x44, which is as large as the game's zoom
// floor lets a player still read.

export function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// ── One Hamiltonian path over every cell ──────────────────────────────────────
// Boustrophedon seed, shuffled with backbite moves (each keeps the path Hamiltonian).
// Two phases, and the order matters: the seed is nothing but long horizontal runs, so
// straightening from the start never leaves it and the boards come out as stacked bars.
// Randomise fully first, straighten second.
//
// A backbite changes the turn count in exactly two places — where the reversed piece
// rejoins, and at the old endpoint, which stops being an endpoint. Counting only the
// first makes the straightening a no-op.
export function hamiltonian(W, H, rng, { burnIn = 0, straighten = 0, beta = 0 } = {}) {
  const N = W * H;
  const path = new Int32Array(N);
  let k = 0;
  for (let y = 0; y < H; y++) {
    if (y % 2 === 0) for (let x = 0; x < W; x++) path[k++] = y * W + x;
    else for (let x = W - 1; x >= 0; x--) path[k++] = y * W + x;
  }
  const pos = new Int32Array(N);
  for (let i = 0; i < N; i++) pos[path[i]] = i;

  const dirOf = (a, b) => {
    const ax = a % W, ay = (a / W) | 0, bx = b % W, by = (b / W) | 0;
    return (bx - ax) + 4 * (by - ay);
  };
  const turnAt = (p0, p1, p2) => (dirOf(p0, p1) !== dirOf(p1, p2)) ? 1 : 0;

  const burn = burnIn || N * 18;
  const straightMoves = straighten || N * 140;
  const moves = burn + straightMoves;

  for (let m = 0; m < moves; m++) {
    const b = m < burn ? 0 : beta;
    const head = rng() < 0.5;
    const end = path[head ? 0 : N - 1];
    const ex = end % W, ey = (end / W) | 0;
    const d = DIRS[(rng() * 4) | 0];
    const nx = ex + d[0], ny = ey + d[1];
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    const j = pos[ny * W + nx];
    if (head ? (j <= 1) : (j >= N - 2)) continue;

    if (b > 0) {
      let before, after;
      if (head) {
        before = turnAt(path[j - 1], path[j], path[j + 1]) + (j >= 2 ? turnAt(path[j - 2], path[j - 1], path[j]) : 0);
        after  = turnAt(end, path[j], path[j + 1]) + (j >= 2 ? turnAt(path[1], end, path[j]) : 0);
      } else {
        before = turnAt(path[j - 1], path[j], path[j + 1]) + (j + 2 <= N - 1 ? turnAt(path[j], path[j + 1], path[j + 2]) : 0);
        after  = turnAt(path[j - 1], path[j], end) + (j + 2 <= N - 1 ? turnAt(path[j], end, path[N - 2]) : 0);
      }
      const delta = after - before;
      if (delta > 0 && rng() > Math.exp(-b * delta)) continue;
    }

    if (head) {
      for (let a = 0, z = j - 1; a < z; a++, z--) {
        const t = path[a]; path[a] = path[z]; path[z] = t;
        pos[path[a]] = a; pos[path[z]] = z;
      }
    } else {
      for (let a = j + 1, z = N - 1; a < z; a++, z--) {
        const t = path[a]; path[a] = path[z]; path[z] = t;
        pos[path[a]] = a; pos[path[z]] = z;
      }
    }
    for (let i = 0; i < N; i++) pos[path[i]] = i;
  }
  return path;
}

export function pointsOf(cells, W) {
  const xy = (c) => [c % W, (c / W) | 0];
  const pts = [xy(cells[0])];
  for (let i = 1; i < cells.length - 1; i++) {
    const [px, py] = xy(cells[i - 1]), [cx, cy] = xy(cells[i]), [nx, ny] = xy(cells[i + 1]);
    if ((cx - px) !== (nx - cx) || (cy - py) !== (ny - cy)) pts.push([cx, cy]);
  }
  if (cells.length > 1) pts.push(xy(cells[cells.length - 1]));
  return pts;
}

export function build(W, H, path, rng, tune) {
  const N = W * H;
  const meanLen = tune.meanLen, sample = tune.sample || 40;
  const occl = tune.occlusion || 0, outW = tune.outWeight ?? 10, depthW = tune.depthWeight ?? 14;
  const blockW = tune.blockWeight ?? 0, edgePen = tune.edgePenalty ?? 0;

  const depth = new Int32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
    depth[y * W + x] = Math.min(x, y, W - 1 - x, H - 1 - y);

  const placed = new Uint8Array(N);
  // How many already-placed arrows have their escape lane running through each cell.
  // Covering one of those lanes is the difficulty lever: the arrow we are placing now
  // is removed BEFORE everything already on the board, so standing in an existing
  // arrow's lane is always safe — and it forces that arrow to wait, which is exactly
  // what drives the escapable ratio down. Rewarding the candidate's OWN lane instead
  // barely moves the number; the dependency has to be built from this side.
  const laneCount = new Int32Array(N);
  let intervals = [[0, N - 1]];
  const arrows = [];
  let dropped = 0;

  // Returns -1 when the lane is blocked by something already placed (or by the arrow's
  // own body), else the number of still-free cells the lane crosses. Those free cells
  // are what will keep this arrow stuck once they are filled.
  const laneScan = (tip, dx, dy, own) => {
    let x = (tip % W) + dx, y = ((tip / W) | 0) + dy, free = 0;
    while (x >= 0 && y >= 0 && x < W && y < H) {
      const c = y * W + x;
      if (placed[c] || own.has(c)) return -1;
      free++;
      x += dx; y += dy;
    }
    return free;
  };

  // Nothing shorter than MIN_LEN is ever cut. Stubs are the first thing the studio rule
  // rejects, and a 2-3 cell piece reads as debris next to arrows ten cells long.
  const MIN_LEN = tune.minLen || 4;
  // Absorption grows an arrow's tail one cell at a time and had no ceiling, so a single
  // arrow could snake through the leftovers for hundreds of cells and come out as a COMB —
  // a rake of parallel teeth. Measured: the longest arrow in the batch was 357 cells and
  // the average level's longest was 88, against 52 in the band this continues. Cap both the
  // cell count and the number of segments; the reference band tops out around 100 cells and
  // 18 segments.
  const MAX_LEN = tune.maxLen || 55;
  const MAX_SEGS = tune.maxSegs || 20;

  // Teeth: back-and-forth pairs of long runs inside ONE arrow. Length and segment caps
  // bound how big a comb can get but do not stop it being a comb — an arrow can rake back
  // and forth nine times inside 55 cells. This counts the rake directly.
  const MAX_TEETH = tune.maxTeeth ?? 3;
  const teethCount = (run) => {
    const segs = [];
    let dx = Math.sign((run[1] % W) - (run[0] % W)), dy = Math.sign(((run[1] / W) | 0) - ((run[0] / W) | 0));
    let n = 1;
    for (let i = 2; i < run.length; i++) {
      const ex = Math.sign((run[i] % W) - (run[i - 1] % W)), ey = Math.sign(((run[i] / W) | 0) - ((run[i - 1] / W) | 0));
      if (ex === dx && ey === dy) n++;
      else { segs.push({ dx, dy, n }); dx = ex; dy = ey; n = 1; }
    }
    segs.push({ dx, dy, n });
    let teeth = 0;
    for (let i = 0; i + 2 < segs.length; i++) {
      const a = segs[i], b = segs[i + 2];
      if (a.dx === -b.dx && a.dy === -b.dy && a.n >= 3 && b.n >= 3) teeth++;
    }
    return teeth;
  };

  // How many straight runs an arrow already has (a cheap proxy for "how comb-like").
  const segCount = (run) => {
    let n = 1;
    for (let i = 2; i < run.length; i++) {
      const ax = (run[i - 1] % W) - (run[i - 2] % W), ay = ((run[i - 1] / W) | 0) - ((run[i - 2] / W) | 0);
      const bx = (run[i] % W) - (run[i - 1] % W), by = ((run[i] / W) | 0) - ((run[i - 1] / W) | 0);
      if (ax !== bx || ay !== by) n++;
    }
    return n;
  };

  const consider = (a, b, isEnd, out) => {
    const len = b - a + 1;
    if (len < MIN_LEN || len > MAX_LEN) return;
    {
      const cells = [];
      for (let i = a; i <= b; i++) cells.push(path[i]);
      if (teethCount(cells) > MAX_TEETH) return;
    }
    const cells = [];
    for (let i = a; i <= b; i++) cells.push(path[i]);
    const own = new Set(cells);
    let turns = 0;
    for (let i = 1; i < cells.length - 1; i++) {
      const p = cells[i - 1], c = cells[i], n = cells[i + 1];
      if (((c % W) - (p % W)) !== ((n % W) - (c % W)) ||
          (((c / W) | 0) - ((p / W) | 0)) !== (((n / W) | 0) - ((c / W) | 0))) turns++;
    }
    let best = null;
    for (let flip = 0; flip < 2; flip++) {
      const run = flip ? cells.slice().reverse() : cells;
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      // A single-cell final segment is a "head-turn" — a long run with a one-cell flick at
      // the tip — and the studio rule bans it outright. Cutting a twisty path lands on one
      // about a third of the time, so it has to be rejected HERE: once the board is finished
      // the cell cannot be moved without opening a hole.
      {
        let i = run.length - 1, seg = 0;
        const hx = Math.sign((run[i] % W) - (run[i - 1] % W));
        const hy = Math.sign(((run[i] / W) | 0) - ((run[i - 1] / W) | 0));
        while (i > 0) {
          const sx = Math.sign((run[i] % W) - (run[i - 1] % W));
          const sy = Math.sign(((run[i] / W) | 0) - ((run[i - 1] / W) | 0));
          if (sx !== hx || sy !== hy) break;
          seg++; i--;
        }
        if (seg < 2) continue;
      }

      const laneFree = laneScan(tip, dx, dy, own);
      if (laneFree < 0) continue;
      // Deepest tips first, aimed outward: the lane then crosses only shallower cells,
      // which are either still free or will be placed later — and later means removed
      // earlier, so they are gone by the time this arrow moves. Taking whichever
      // orientation merely works buries deep arrows behind their own neighbours and
      // costs a third of the board.
      const tx = tip % W, ty = (tip / W) | 0;
      const outward = (dx > 0 ? W - 1 - tx : dx < 0 ? tx : dy > 0 ? H - 1 - ty : ty);
      const nearest = Math.min(tx, ty, W - 1 - tx, H - 1 - ty);
      const isOut = outward <= nearest ? 1 : 0;
      let blocks = 0;
      if (blockW) for (const c of cells) blocks += laneCount[c];
      const score = depth[tip] * depthW
                  + isOut * outW
                  + (isEnd ? 6 : 0)
                  - Math.abs(len - meanLen) * 0.4
                  + turns * 0.15
                  + laneFree * occl
                  + blocks * blockW
                  // An arrow whose tip sits ON the border has a zero-length lane: it can
                  // move from the very first tap and nothing can ever block it. Those are
                  // the whole early-game escapable ratio. The campaign's own tail carries
                  // 10-13 of them; left alone this generator makes 20. Pushing the tip one
                  // cell inside costs nothing — the border cell is still free when we place,
                  // so the lane is legal, and whatever fills it later is removed earlier.
                  - (laneFree === 0 ? edgePen : 0);
      if (!best || score > best.score) best = { a, b, run, score };
    }
    if (best) out.push(best);
  };

  while (intervals.length) {
    const cands = [];
    const order = intervals.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = order[i]; order[i] = order[j]; order[j] = t; }
    for (const ii of order.slice(0, sample)) {
      const [a, b] = intervals[ii];
      const size = b - a + 1;
      if (size < 2) continue;
      for (let t = 0; t < 3; t++) {
        let L = Math.max(MIN_LEN, Math.round(meanLen + (rng() * 2 - 1) * tune.lenJitter));
        L = Math.min(L, size);
        if (size - L > 0 && size - L < MIN_LEN) L = size;   // never strand an unusable remainder
        if (L > size) L = size;
        consider(a, a + L - 1, true, cands);
        consider(b - L + 1, b, true, cands);
      }
      if (size >= MIN_LEN * 2 + 4 && rng() < 0.35) {
        const L = Math.max(MIN_LEN, Math.min(size - MIN_LEN * 2, Math.round(meanLen)));
        const s = a + 2 + ((rng() * (size - L - 3)) | 0);
        consider(s, s + L - 1, false, cands);
      }
    }

    if (!cands.length) {
      // Nothing at the preferred length. Sweep every stretch for a short arrow before
      // giving up any cells — near the border a 2-4 cell piece usually still has a lane.
      for (let ii = 0; ii < intervals.length; ii++) {
        const [a, b] = intervals[ii];
        const size = b - a + 1;
        if (size < 2) continue;
        for (let L = MIN_LEN; L <= Math.min(9, size); L++) {
          if (size - L > 0 && size - L < MIN_LEN) continue;
          consider(a, a + L - 1, true, cands);
          consider(b - L + 1, b, true, cands);
        }
        for (let L = MIN_LEN; L <= Math.min(7, size - MIN_LEN * 2); L++)
          for (let st = a + MIN_LEN; st + L - 1 <= b - MIN_LEN; st += 2)
            consider(st, st + L - 1, false, cands);
      }
    }

    if (!cands.length) {
      // Genuinely stuck: shave ONE cell off the smallest stretch rather than discarding
      // it whole — a stretch that cannot be cut at its current length very often can be
      // once it is a cell shorter.
      let mi = 0, ms = Infinity;
      for (let i = 0; i < intervals.length; i++) {
        const s = intervals[i][1] - intervals[i][0] + 1;
        if (s < ms) { ms = s; mi = i; }
      }
      const [ia, ib] = intervals[mi];
      if (ib - ia + 1 <= MIN_LEN) { dropped += ib - ia + 1; intervals.splice(mi, 1); }
      else { intervals[mi] = rng() < 0.5 ? [ia + 1, ib] : [ia, ib - 1]; dropped += 1; }
      if (dropped > N * tune.maxEmpty) return null;
      continue;
    }

    cands.sort((p, q) => q.score - p.score);
    const pick = cands[0];
    for (const c of pick.run) placed[c] = 1;
    arrows.push(pick.run);

    {   // record this arrow's lane so later candidates can be scored on covering it
      const run = pick.run;
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
      while (x >= 0 && y >= 0 && x < W && y < H) { laneCount[y * W + x]++; x += dx; y += dy; }
    }

    const idx = intervals.findIndex(([a, b]) => a <= pick.a && pick.b <= b);
    const [a, b] = intervals[idx];
    const rest = [];
    if (pick.a - 1 >= a) rest.push([a, pick.a - 1]);
    if (b >= pick.b + 1) rest.push([pick.b + 1, b]);
    intervals.splice(idx, 1, ...rest.filter(([x, y]) => y - x + 1 >= 2));
    for (const [x, y] of rest) if (y - x + 1 < 2) dropped += y - x + 1;
    if (dropped > N * tune.maxEmpty) return null;
  }

  // ── Absorb what is left over ────────────────────────────────────────────────
  // An arrow escapes along the ray from its TIP, so growing it at the TAIL costs
  // nothing: the lane, the direction and the removal order are all untouched, and the
  // board only gets fuller. Every cell the cutting pass had to abandon is offered to
  // whichever arrow can reach it backwards. This is what carries the fill from ~75% to
  // the ~100% the campaign's own tail runs at — and because the absorbed cells stand in
  // other arrows' lanes, it drives the escapable ratio down at the same time.
  {
    // Which arrow may take a leftover cell is NOT free choice. Arrows come off the
    // board in reverse placement order, so the arrow placed at index i still has
    // arrows 0..i-1 standing when it moves — those, and only those, must stay out of
    // its lane. Growing arrow j into a cell that sits in the lane of some arrow placed
    // LATER (removed EARLIER) would therefore block a move that has already been
    // promised. Lanes never move during absorption (they depend only on tip and
    // direction), so one pass records, per cell, the latest-placed arrow whose lane
    // crosses it; a cell can then go to arrow j only when that index is below j.
    // Without this the fill rises but roughly half the boards come out unsolvable.
    const lastLane = new Int32Array(N).fill(-1);
    for (let i = 0; i < arrows.length; i++) {
      const run = arrows[i];
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
      while (x >= 0 && y >= 0 && x < W && y < H) {
        const c = y * W + x;
        if (i > lastLane[c]) lastLane[c] = i;
        x += dx; y += dy;
      }
    }

    const free = [];
    for (let c = 0; c < N; c++) if (!placed[c]) free.push(c);
    let grew = true;
    while (grew && free.length) {
      grew = false;
      for (let j = 0; j < arrows.length; j++) {
        const run = arrows[j];
        for (let fi = 0; fi < free.length; fi++) {
          const c = free[fi];
          if (placed[c]) { free.splice(fi, 1); fi--; continue; }
          if (lastLane[c] >= j) continue;              // promised to an earlier-removed arrow
          if (run.length >= MAX_LEN || segCount(run) >= MAX_SEGS) continue;   // no combs
          const tail = run[0];
          if (Math.abs((tail % W) - (c % W)) + Math.abs(((tail / W) | 0) - ((c / W) | 0)) !== 1) continue;
          if (teethCount([c, ...run]) > MAX_TEETH) continue;
          run.unshift(c);
          placed[c] = 1;
          free.splice(fi, 1); fi--;
          dropped--;
          grew = true;
        }
      }
    }
  }

  // ── Promote what absorption could not take ──────────────────────────────────
  // Leftover cells become new arrows slotted INTO the removal order, not stacked at the
  // front of it. Where an arrow may sit is decided by the lanes crossing its cells: an
  // arrow removed before another must never stand in that other's lane, so a run whose
  // cells sit under the lanes of arrows up to index i has to be placed after i — and
  // placed later means removed earlier. Its own lane in turn has to be clear of
  // everything placed before it.
  //
  // Stacking them all at the front instead (which the lane-free cells alone would allow)
  // makes every one of them independent and removable the moment the main board clears:
  // measured, the last fifth of the solve jumped to 0.7-0.9 of arrows free, against
  // 0.3-0.4 in the campaign's own tail. That is a trivial endgame, not just a bad metric.
  {
    const owner = new Int32Array(N).fill(-1);
    for (let i = 0; i < arrows.length; i++) for (const c of arrows[i]) owner[c] = i;

    const lastLane = new Int32Array(N).fill(-1);
    for (let i = 0; i < arrows.length; i++) {
      const run = arrows[i];
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
      while (x >= 0 && y >= 0 && x < W && y < H) { const c = y * W + x; if (i > lastLane[c]) lastLane[c] = i; x += dx; y += dy; }
    }

    const usable = new Uint8Array(N);
    for (let c = 0; c < N; c++) if (!placed[c]) usable[c] = 1;

    const nbr = (c) => {
      const x = c % W, y = (c / W) | 0, out = [];
      if (x > 0) out.push(c - 1);
      if (x < W - 1) out.push(c + 1);
      if (y > 0) out.push(c - W);
      if (y < H - 1) out.push(c + W);
      return out;
    };

    // Carve the free cells into runs first; where each run may sit comes after.
    const runs = [];
    for (let start = 0; start < N; start++) {
      if (!usable[start]) continue;
      const run = [start];
      usable[start] = 0;
      let cur = start, grew = true;
      while (grew && run.length < Math.min(MAX_LEN, meanLen + 6)) {
        grew = false;
        for (const n of nbr(cur)) { if (!usable[n]) continue; usable[n] = 0; run.push(n); cur = n; grew = true; break; }
      }
      if (run.length >= MIN_LEN) runs.push(run);
      else usable[start] = 1;
    }

    // Earliest slot a run may take: past every arrow whose lane covers one of its cells.
    for (const r of runs) { let k = 0; for (const c of r) if (lastLane[c] + 1 > k) k = lastLane[c] + 1; r.slot = k; }
    runs.sort((a, b) => a.slot - b.slot);

    const promotedCells = new Uint8Array(N);
    const promoted = [];
    for (const run of runs) {
      const k = run.slot;
      // Legal orientation: the lane must clear every arrow placed before this slot —
      // main arrows below index k, and the promoted runs already slotted in. Cells of
      // arrows placed after k are fine; they are gone before this one moves. Prefer the
      // orientation buried deepest, so the arrow stays stuck as long as possible.
      const check = (r) => {
      // A single-cell final segment is a "head-turn" — a long run with a one-cell flick at
      // the tip — and the studio rule bans it outright. Cutting a twisty path lands on one
      // about a third of the time, so it has to be rejected HERE: once the board is finished
      // the cell cannot be moved without opening a hole.
      {
        let i = r.length - 1, seg = 0;
        const hx = Math.sign((r[i] % W) - (r[i - 1] % W));
        const hy = Math.sign(((r[i] / W) | 0) - ((r[i - 1] / W) | 0));
        while (i > 0) {
          const sx = Math.sign((r[i] % W) - (r[i - 1] % W));
          const sy = Math.sign(((r[i] / W) | 0) - ((r[i - 1] / W) | 0));
          if (sx !== hx || sy !== hy) break;
          seg++; i--;
        }
        if (seg < 2) return -1;
      }
        const own = new Set(r);
        const tip = r[r.length - 1], prev = r[r.length - 2];
        const dx = Math.sign((tip % W) - (prev % W));
        const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
        let x = (tip % W) + dx, y = ((tip / W) | 0) + dy, cross = 0;
        while (x >= 0 && y >= 0 && x < W && y < H) {
          const c = y * W + x;
          if (own.has(c) || promotedCells[c]) return -1;
          if (owner[c] >= 0 && owner[c] < k) return -1;
          if (owner[c] >= 0) cross++;
          x += dx; y += dy;
        }
        return cross;
      };
      // One walk, one verdict left most of the leftovers on the floor: 91 of 116 free cells
      // sat in pockets big enough to hold an arrow, rejected because that particular trail
      // happened to end on a one-cell head or aim its lane into something older. Trimming
      // the far end changes both, so try every length down to the minimum first.
      let chosen = null;
      for (let L = run.length; L >= MIN_LEN && !chosen; L--) {
        const cut = run.slice(0, L);
        if (teethCount(cut) > MAX_TEETH) continue;
        const rev = cut.slice().reverse();
        const ca = check(cut), cb = check(rev);
        if (ca >= 0 && cb >= 0) chosen = ca >= cb ? cut : rev;
        else if (ca >= 0) chosen = cut;
        else if (cb >= 0) chosen = rev;
      }
      if (!chosen) continue;
      for (const c of run) if (!chosen.includes(c)) usable[c] = 1;   // hand the trimmed tail back
      for (const c of chosen) { placed[c] = 1; promotedCells[c] = 1; dropped--; }
      promoted.push({ run: chosen, pos: k - 0.5 });
    }

    if (promoted.length) {
      const merged = arrows.map((run, i) => ({ run, pos: i })).concat(promoted);
      merged.sort((a, b) => a.pos - b.pos);
      arrows.length = 0;
      for (const m of merged) arrows.push(m.run);
    }
  }

  // ── Absorb once more, now that promotion has reshuffled the order ───────────
  // Promotion works in runs of two cells or more, so it steps over stranded singles.
  // A second tail pass against the merged order picks those up; the rule is the same,
  // a cell may only go to an arrow placed after every arrow whose lane covers it.
  {
    const lastLane = new Int32Array(N).fill(-1);
    for (let i = 0; i < arrows.length; i++) {
      const run = arrows[i];
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
      while (x >= 0 && y >= 0 && x < W && y < H) { const c = y * W + x; if (i > lastLane[c]) lastLane[c] = i; x += dx; y += dy; }
    }
    const free = [];
    for (let c = 0; c < N; c++) if (!placed[c]) free.push(c);
    let grew = true;
    while (grew && free.length) {
      grew = false;
      for (let j = 0; j < arrows.length; j++) {
        const run = arrows[j];
        for (let fi = 0; fi < free.length; fi++) {
          const c = free[fi];
          if (placed[c]) { free.splice(fi, 1); fi--; continue; }
          if (lastLane[c] >= j) continue;
          if (run.length >= MAX_LEN || segCount(run) >= MAX_SEGS) continue;   // no combs
          const tail = run[0];
          if (Math.abs((tail % W) - (c % W)) + Math.abs(((tail / W) | 0) - ((c / W) | 0)) !== 1) continue;
          if (teethCount([c, ...run]) > MAX_TEETH) continue;
          run.unshift(c);
          placed[c] = 1;
          free.splice(fi, 1); fi--;
          dropped--;
          grew = true;
        }
      }
    }
  }

  let leftover = 0, leftoverFreeLane = 0;
  {
    const lastLane2 = new Int32Array(N).fill(-1);
    for (let i = 0; i < arrows.length; i++) {
      const run = arrows[i];
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
      while (x >= 0 && y >= 0 && x < W && y < H) { const c = y * W + x; if (i > lastLane2[c]) lastLane2[c] = i; x += dx; y += dy; }
    }
    for (let c = 0; c < N; c++) if (!placed[c]) { leftover++; if (lastLane2[c] === -1) leftoverFreeLane++; }
  }

  // Placement order is reverse removal order, so emit reversed: the app's greedy solver
  // then finds a movable arrow immediately instead of scanning the whole board.
  arrows.reverse();
  return { arrows, dropped, leftover, leftoverFreeLane };
}

export function genBoard(W, H, seed, opts = {}) {
  const tune = {
    meanLen: opts.meanLen ?? 12,
    lenJitter: opts.lenJitter ?? 4,
    maxEmpty: opts.maxEmpty ?? 0.06,
    sample: opts.sample ?? 40,
    minLen: opts.minLen ?? 4,
    maxLen: opts.maxLen ?? 55,
    maxSegs: opts.maxSegs ?? 20,
    maxTeeth: opts.maxTeeth ?? 3,
    occlusion: opts.occlusion ?? 0,
    outWeight: opts.outWeight,
    depthWeight: opts.depthWeight,
    blockWeight: opts.blockWeight,
    edgePenalty: opts.edgePenalty,
  };
  for (let t = 0; t < (opts.attempts || 4); t++) {
    const rng = mulberry32((seed * 7919 + t * 104729) >>> 0);
    const path = hamiltonian(W, H, rng, {
      beta: opts.beta ?? 2.0,
      burnIn: opts.burnIn, straighten: opts.straighten,
    });
    const r = build(W, H, path, rng, tune);
    if (!r) continue;
    return {
      gridW: W, gridH: H, dropped: r.dropped, leftover: r.leftover, leftoverFreeLane: r.leftoverFreeLane,
      arrows: r.arrows.map((run, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: pointsOf(run, W) })),
    };
  }
  return null;
}
