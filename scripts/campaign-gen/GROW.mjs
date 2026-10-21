// Growth-based board generator.
//
// The previous generator cut arrows out of a HAMILTONIAN path — a single walk covering every
// cell. That guarantees a full board, but a space-filling walk on a grid has to double back
// with one cell of clearance, so 89% of every arrow's U-turns were one cell wide and each
// level carried 86 of them. The result reads as serpentine mush: long parallel strokes,
// arrows folding on themselves, no open shapes. No parameter fixes that; it is what a
// Hamiltonian path IS. The hand-made band sits at 59% one-cell turns and 37 per level.
//
// So arrows are GROWN instead, one at a time, with run lengths drawn at random. Solvability
// is unchanged and still structural: placement order is the reverse of removal order, so a
// new arrow's escape ray only has to clear what is ALREADY placed — cells still free may be
// crossed, because whatever fills them later comes off the board first.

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

export function growBoard(W, H, seed, opts = {}) {
  const N = W * H;
  const rng = mulberry32(seed);
  const MIN_LEN = opts.minLen ?? 4;
  const MAX_LEN = opts.maxLen ?? 40;
  const SEG_MIN = opts.segMin ?? 2;
  const SEG_MAX = opts.segMax ?? 7;
  const MAX_SEGS = opts.maxSegs ?? 7;
  const TARGET = opts.targetLen ?? 12;
  const MEANDER = opts.meander ?? 0.75;

  // A mask turns the board into a SILHOUETTE: cells outside it never take an arrow. Note it
  // is kept apart from `placed` on purpose — an escape ray is blocked only by another ARROW,
  // and a masked-out cell holds none, so rays cross the empty space freely and solvability is
  // untouched. What changes is that the empty space now reads as a deliberate shape instead
  // of as pockets the generator could not fill.
  const blocked = new Uint8Array(N);
  if (opts.mask) for (let c = 0; c < N; c++) if (!opts.mask[c]) blocked[c] = 1;

  const placed = new Uint8Array(N);
  // Depth = distance to the nearest cell that is off the board or outside the mask. Growing
  // from the deepest cells outward keeps the free space touching the silhouette's own rim,
  // which is what later arrows need in order to still reach an edge.
  const depth = new Int32Array(N).fill(-1);
  {
    const q = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = y * W + x;
      if (blocked[c]) continue;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1 ||
          blocked[c-1] || blocked[c+1] || blocked[c-W] || blocked[c+W]) { depth[c] = 0; q.push(c); }
    }
    for (let h = 0; h < q.length; h++) {
      const c = q[h], x = c % W, y = (c / W) | 0;
      for (const [nx, ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (blocked[j] || depth[j] >= 0) continue;
        depth[j] = depth[c] + 1; q.push(j);
      }
    }
  }

  const arrows = [];

  // Same-direction chains are prevented at the SOURCE. A chain is a row or column of adjacent
  // arrow tips all pointing one way — the rake of stubs along an edge that the fifth rejection's
  // screenshots boxed in red. Breaking them afterwards by reversing members fails on a third of
  // big boards, so the exit run now checks what its tip would join before it is chosen.
  const CHAIN_MAX = opts.chainMax ?? 0;                  // 0 = no guard
  const tipDir = new Map();                              // cell -> 'dx,dy' of a placed arrow's tip
  const registerTip = (cells) => {
    if (!CHAIN_MAX) return;
    const t = cells[cells.length - 1], p = cells[cells.length - 2];
    tipDir.set(t, Math.sign((t % W) - (p % W)) + ',' + Math.sign(((t / W) | 0) - ((p / W) | 0)));
  };
  // Length of the same-direction chain the tip `c` (pointing `d`) would sit in.
  const chainAt = (c, d) => {
    if (!CHAIN_MAX) return 0;
    const x = c % W, y = (c / W) | 0;
    let best = 1;
    for (const [ax, ay] of [[1, 0], [0, 1]]) {
      let n = 1;
      for (let k = 1; ; k++) { const nx = x + ax * k, ny = y + ay * k; if (nx >= W || ny >= H || tipDir.get(ny * W + nx) !== d) break; n++; }
      for (let k = 1; ; k++) { const nx = x - ax * k, ny = y - ay * k; if (nx < 0 || ny < 0 || tipDir.get(ny * W + nx) !== d) break; n++; }
      if (n > best) best = n;
    }
    return best;
  };

  // The ray from a tip must miss every cell already placed. Free cells are fine.
  const rayClear = (x, y, dx, dy, own) => {
    let cx = x + dx, cy = y + dy;
    while (cx >= 0 && cy >= 0 && cx < W && cy < H) {
      const c = cy * W + cx;
      if (placed[c] || own.has(c)) return false;
      cx += dx; cy += dy;
    }
    return true;
  };

  // Grow a body FORWARD from a TAIL seed.
  //
  // The first cut of this grew backwards from the tip instead, and that was the whole
  // problem: cells are seeded deepest-first, so the tip sat in the middle and the body
  // then had to walk INWARD into everything already placed. It was blocked within a few
  // cells, which is why the boards came out as 133 stubby arrows averaging 9 cells while
  // the hand-made band runs 77 arrows of 13.
  //
  // Forward growth matches the fill order: the tail starts deep, the body meanders
  // OUTWARD across the free ring, and the run that ends the arrow is chosen as an EXIT
  // run — a direction whose whole line to the border is clear. Since the arrow flies along
  // its head segment, that line IS the escape ray, so solvability is settled by
  // construction rather than by rejecting bodies afterwards. The exit run is always at
  // least two cells, so no arrow can end in the one-cell flick the studio rule bans.
  // Returns -1 if any ARROW (placed or the body's own) lies on the line out to the border — the
  // escape ray would be blocked. Otherwise the number of leading cells the head may occupy:
  // free AND inside the mask. Masked-out cells are transparent to the ray but not walkable;
  // without that distinction the exit run poked arrows a few cells out of every silhouette,
  // which is what made the shaped boards' edges ragged.
  const lineClear = (x, y, dx, dy, own) => {
    let cx = x + dx, cy = y + dy, n = 0, walk = true;
    while (cx >= 0 && cy >= 0 && cx < W && cy < H) {
      const c = cy * W + cx;
      if (placed[c] || own.has(c)) return -1;
      if (blocked[c]) walk = false;
      if (walk) n++;
      cx += dx; cy += dy;
    }
    return n;                                     // walkable cells before the border/mask edge
  };

  // `floor` is the depth front: the body may not wander shallower than the cell it was
  // seeded from. Everything shallower stays free until the front reaches it, which is what
  // keeps the exit lines clear as the fill closes in — without it, arrows placed earlier in
  // the same ring sit across the escape lines of the ones that follow and the board stalls
  // around three quarters full.
  // Run lengths. The hand-traced levels are 69% ONE-cell runs — staircases and tight folds —
  // with long straight runs rare (3% are six or more). A geometric draw gives that; the old
  // uniform draw gave 40% ones and 12% sixes, which is where "long arrows all facing the same
  // way" came from.
  const drawRun = (ph) => {
    // v4 model: a run is either a ONE-cell connector/jog (probability oneP) or an ARM of
    // 2 + geometric(armP) cells. The v3 geometric draw matched the reserve's run-length
    // HISTOGRAM but not its ORDER: it strung one-cell runs together into diagonal staircases
    // (77% of one-cell runs had a one-cell neighbour) with arms averaging 2.6 cells against the
    // reserve's 3.7 and the accepted 1001-2000 band's 4.4 — the "kıvrımlı yamuk" look.
    if (ph.oneP != null) {
      if (rng() < ph.oneP) return 1;
      let n = 2;
      while (n < ph.segMax && rng() < (ph.armP ?? 0.55)) n++;
      return n;
    }
    if (ph.runP == null) return ph.segMin + ((rng() * (ph.segMax - ph.segMin + 1)) | 0);
    let n = 1;
    while (n < ph.segMax && rng() < ph.runP) n++;
    return n;
  };
  // Arrow length is BIMODAL in the good levels: a third under five cells, and one in eight
  // over twenty-four, with the middle thin. A single target with ±40% spread put 44% of every
  // board into the 10-15 band and nothing above 24 — every arrow the same size, which reads
  // as the same board over and over.
  const drawTarget = (ph) => {
    if (!ph.targets) return Math.round(ph.target * (0.6 + 0.8 * rng()));
    let r = rng() * ph.targets.reduce((s, t) => s + t[0], 0);
    for (const [w, lo, hi] of ph.targets) { if (r < w) return lo + ((rng() * (hi - lo + 1)) | 0); r -= w; }
    return ph.targets[0][1];
  };

  // The COMB definition the verifier uses (MERGE3/BUILD3): teeth are opposed runs of 2+ cells at
  // segment indices i and i+2 joined by a connector of at most 2 cells; a chain of three such
  // teeth is a rake. The guard here uses the SAME definition, so bodies never grow into one —
  // the earlier guard (arms of 3+, last six segments) let 9 of 12 boards fail the gate.
  const combChain = (segs) => {
    const tooth = (i) => i + 2 < segs.length && segs[i].dx === -segs[i+2].dx && segs[i].dy === -segs[i+2].dy &&
                         segs[i].n >= 2 && segs[i+2].n >= 2 && segs[i+1].n <= 2;
    let best = 0;
    for (let st = 0; st < segs.length; st++) { if (!tooth(st)) continue; let run = 0, i = st; while (tooth(i)) { run++; i += 2; } if (run > best) best = run; }
    return best;
  };
  const COMB_MAX = opts.combMax ?? 2;                    // chains of 3+ teeth are refused
  const runSegs = (run) => {
    const segs = [];
    if (run.length < 2) return segs;
    let dx = Math.sign((run[1] % W) - (run[0] % W)), dy = Math.sign(((run[1] / W) | 0) - ((run[0] / W) | 0)), n = 1;
    for (let i = 2; i < run.length; i++) {
      const ex = Math.sign((run[i] % W) - (run[i-1] % W)), ey = Math.sign(((run[i] / W) | 0) - ((run[i-1] / W) | 0));
      if (ex === dx && ey === dy) n++; else { segs.push({ dx, dy, n }); dx = ex; dy = ey; n = 1; }
    }
    segs.push({ dx, dy, n });
    return segs;
  };
  const isComb = (run) => combChain(runSegs(run)) > COMB_MAX;

  const growBody = (sx, sy, ph, floor = -1) => {
    const minLen = ph.minLen ?? MIN_LEN;
    const headMin = ph.headMin ?? 2;
    const cells = [sy * W + sx];
    const own = new Set(cells);
    let cx = sx, cy = sy;
    let di = (rng() * 4) | 0;
    let [dx, dy] = DIRS[di];
    let lastLeft = null;
    const segLens = [];                               // for the comb guard
    const want = Math.max(minLen, Math.min(MAX_LEN, drawTarget(ph)));

    // Finish the arrow: pick a direction whose line runs clear all the way out, spend at
    // least two cells of it as the head, and stop. Turning into the exit is preferred over
    // carrying straight on so the arrow ends with a shape rather than a long dull stroke.
    const tryExit = () => {
      const opts2 = [];
      for (let k = 0; k < 4; k++) {
        const [ex, ey] = DIRS[k];
        if (ex === -dx && ey === -dy) continue;    // cannot double back on the last cell
        const avail = lineClear(cx, cy, ex, ey, own);
        if (avail < headMin) continue;
        const nd = depth[(cy + ey) * W + (cx + ex)] - depth[cy * W + cx];
        opts2.push({ ex, ey, avail, turn: (ex !== dx || ey !== dy), out: nd < 0 });
      }
      if (!opts2.length) return false;
      // The head length is decided here, once, so the chain check below looks at the cell the
      // tip will REALLY land on (an estimate of 2 checked the wrong cell and let rakes through).
      const headLen = drawRun(ph);
      for (const o of opts2) {
        const cap = ph.headMax ?? Math.max(3, ph.segMax);
        const room = Math.min(o.avail, cap, Math.max(headMin, want - cells.length));
        o.n = Math.max(headMin, Math.min(room, headLen));
        o.chain = CHAIN_MAX ? chainAt((cy + o.ey * o.n) * W + (cx + o.ex * o.n), o.ex + ',' + o.ey) : 0;
      }
      if (CHAIN_MAX) {
        const fine = opts2.filter((o) => o.chain < CHAIN_MAX);
        if (fine.length) opts2.splice(0, opts2.length, ...fine);
        else return false;                                // every exit would extend a rake — refuse the body
      }
      {
        // the head completes the segment list; an exit that turns the arrow into a comb is out
        const ok2 = opts2.filter((o) => combChain([...segLens, { dx: o.ex, dy: o.ey, n: o.n }]) <= COMB_MAX);
        if (ok2.length) opts2.splice(0, opts2.length, ...ok2);
        else return false;
      }
      // Heading for the nearest border keeps the arrow inside its own quarter of the board,
      // so the four sectors escape four different ways instead of all streaming one way.
      opts2.sort((a, b) => (b.out - a.out) || (b.turn - a.turn) || (rng() - 0.5));
      const outs = opts2.filter((o) => o.out);
      if (outs.length) opts2.splice(0, opts2.length, ...outs);
      const pick = opts2[0].turn === opts2[opts2.length - 1].turn
        ? opts2[(rng() * opts2.length) | 0]
        : opts2[(rng() * opts2.filter((o) => o.turn).length) | 0];
      // The head is a RUN like any other, not "everything left in the budget". Letting it
      // spend the whole remainder is what drew those full-height straight bars down the side
      // of the board — one arrow, forty cells, no shape.
      const n = pick.n;                                 // decided above, chain-checked
      for (let k = 0; k < n; k++) {
        cx += pick.ex; cy += pick.ey;
        const c = cy * W + cx;
        cells.push(c); own.add(c);
      }
      return true;
    };

    for (let seg = 0; seg < ph.segs; seg++) {
      const run = drawRun(ph);
      let moved = 0;
      while (moved < run && cells.length < want) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) break;
        const c = ny * W + nx;
        if (placed[c] || blocked[c] || own.has(c)) break;
        if (depth[c] < floor) break;
        cells.push(c); own.add(c); cx = nx; cy = ny; moved++;
      }
      if (moved) segLens.push({ dx, dy, n: moved });
      // Comb guard, same definition as the verifier. If the body has just completed a rake,
      // undo that last run and end the arrow with an exit instead (or give it up).
      if (moved && combChain(segLens) > COMB_MAX) {
        for (let k = 0; k < moved; k++) { own.delete(cells.pop()); }
        segLens.pop();
        const back = cells[cells.length - 1]; cx = back % W; cy = (back / W) | 0;
        const pv = cells[cells.length - 2];
        if (pv != null) { dx = Math.sign(cx - (pv % W)); dy = Math.sign(cy - ((pv / W) | 0)); }
        if (cells.length >= minLen && tryExit()) break;
        return null;
      }
      if (cells.length >= want - 2 && cells.length >= minLen - 2 && tryExit()) break;
      if (moved === 0) {
        // Boxed in along this heading — turn and try once more rather than give up.
        const alt = [];
        for (let k = 0; k < 4; k++) {
          const [ax, ay] = DIRS[k];
          if (ax === -dx && ay === -dy) continue;
          if (ax === dx && ay === dy) continue;
          const nx = cx + ax, ny = cy + ay;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const c = ny * W + nx;
          if (placed[c] || blocked[c] || own.has(c)) continue;
          if (depth[c] < floor) continue;
          alt.push(k);
        }
        if (!alt.length) break;
        [dx, dy] = DIRS[alt[(rng() * alt.length) | 0]];
        continue;
      }
      // Which side the next run turns to decides the arrow's character. Turning the same
      // way every time draws a SPIRAL — the arrow wraps its own body, which is exactly the
      // "each arrow just coils around itself" the band was rejected for. Alternating sides
      // draws an S, so the arrow keeps travelling and threads BETWEEN other arrows instead.
      let left;
      if (lastLeft === null) left = rng() < 0.5;
      else if (ph.sameSide != null) left = rng() < ph.sameSide ? lastLeft : !lastLeft;
      else if (rng() >= MEANDER) left = rng() < 0.5;
      else left = !lastLeft;
      lastLeft = left;
      const ndx = left ? dy : -dy, ndy = left ? -dx : dx;
      dx = ndx; dy = ndy;
    }

    if (cells.length < minLen) return null;
    // An arrow is only valid if its head run is a real exit. If the loop ran out of
    // segments without one, take a last shot from wherever it stopped.
    const tip = cells[cells.length - 1], prev = cells[cells.length - 2];
    const ex = Math.sign((tip % W) - (prev % W)), ey = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
    // Accepted as it stands only if the line is clear AND the tip does not extend a rake;
    // otherwise pick a proper exit (which applies both checks) or give the body up.
    if (lineClear(tip % W, (tip / W) | 0, ex, ey, own) < 0 || (CHAIN_MAX && chainAt(tip, ex + ',' + ey) >= CHAIN_MAX)) {
      cx = tip % W; cy = (tip / W) | 0; dx = ex; dy = ey;
      if (!tryExit()) return null;
    }
    // Head run must be at least headMin cells. (Two was the studio rule; the hand-traced
    // levels have a ONE-cell head on 55% of their bent arrows, so v3 passes headMin 1.)
    if (headMin >= 2) {
      const n = cells.length;
      const ax = Math.sign((cells[n-1] % W) - (cells[n-2] % W)), ay = Math.sign(((cells[n-1] / W) | 0) - ((cells[n-2] / W) | 0));
      const bx = n >= 3 ? Math.sign((cells[n-2] % W) - (cells[n-3] % W)) : ax;
      const by = n >= 3 ? Math.sign(((cells[n-2] / W) | 0) - ((cells[n-3] / W) | 0)) : ay;
      if (n >= 3 && (ax !== bx || ay !== by)) return null;   // head run is one cell
    }
    return cells;
  };

  // Several passes, each aiming shorter than the last. One pass of long arrows fills about
  // two thirds of the board and then stalls — every remaining pocket is too small for the
  // length it is asking for. Later passes ask for less and mop those up, so the fill climbs
  // without the arrows all becoming stubs.
  // Longer targets in the early phases keep the average arrow near the campaign's own 12.9
  // cells instead of collapsing to a swarm of short ones.
  const PHASES = opts.phases ?? [
    { target: Math.round(TARGET * 1.45), segMin: 3, segMax: SEG_MAX, segs: MAX_SEGS },
    { target: TARGET,                    segMin: 2, segMax: 6, segs: 7 },
    { target: Math.round(TARGET * 0.6),  segMin: 2, segMax: 4, segs: 5 },
    { target: MIN_LEN + 1,               segMin: 2, segMax: 3, segs: 4 },
  ];

  // Growth and absorption are run as one cycle, repeated until nothing moves. A single pass
  // stalls around 85% fill and leaves a scatter of small gaps — and a scattered gap is
  // exactly the "meaningless empty place" the band was rejected for. Absorbing reopens
  // pockets for the next growth pass and vice versa, so cycling closes them.
  const playableN = N - blocked.reduce((a, b) => a + b, 0);
  const fillNow = () => { let f = 0; for (let c = 0; c < N; c++) if (placed[c]) f++; return f / playableN; };
  const FILL_STOP = opts.fillStop ?? 1.01;

  const growPhases = (PH) => {
  for (const ph of PH) {
    if (fillNow() >= FILL_STOP) break;
    // Work the free cells deepest-first: filling from the middle outward leaves the free
    // space as a ring that still touches the border, so later arrows can still reach an edge.
    const free = [];
    for (let c = 0; c < N; c++) if (!placed[c] && !blocked[c]) free.push(c);
    // Strict depth order fills the board ring by ring, and it SHOWS: the boards came out with
    // concentric rectangular frames and whole borders of arrowheads lined up pointing out.
    // Jittering the order keeps the inside-out property — which is what holds the escape
    // lines open — while making the front ragged, so the structure reads as organic.
    const bw = ph.band ?? 1;
    const jit = ph.jitter ?? 0;
    const key = new Float64Array(N);
    for (const c of free) key[c] = Math.floor(depth[c] / bw) + (jit ? (rng() - 0.5) * jit : 0);
    free.sort((a, b) => (key[b] - key[a]) || (rng() - 0.5));
    // Each phase may carry its own ceiling, so long arrows take roughly half the board and
    // leave room for the medium and short ones that follow. Without it the long phase ran to
    // 90%+ on its own and the board had almost no short hooks — 17% under five cells against
    // the hand-traced 36%.
    const phaseStop = Math.min(FILL_STOP, ph.fillTo ?? 1.01);
    let placedCount = 0; for (let c = 0; c < N; c++) if (placed[c]) placedCount++;
    for (const start of free) {
      if (placed[start]) continue;
      if (placedCount / playableN >= phaseStop) break;   // full enough — leave the rest open
      const tx = start % W, ty = (start / W) | 0;
      let body = null;
      // The front is worked in BANDS rather than one ring at a time. A one-cell ring gives the
      // body nowhere to turn, so every U-turn inside it is one cell wide — the exact defect
      // the rewrite exists to remove. A band a few cells deep leaves room for a wide turn
      // while still keeping everything shallower than the band untouched, so the escape
      // lines stay open and the fill holds.
      const band = ph.band ?? 1;
      const floor = ph.free ? -1 : Math.floor(depth[start] / band) * band - (ph.dive ?? 0);
      for (let attempt = 0; attempt < (ph.tries ?? 4) && !body; attempt++) body = growBody(tx, ty, ph, floor);
      if (!body) continue;
      for (const c of body) placed[c] = 1;
      placedCount += body.length;
      arrows.push(body); registerTip(body);
    }
  }
  };
  growPhases(PHASES);

  const absorb = () => {
  // ── Absorb the leftovers ────────────────────────────────────────────────────
  // An arrow escapes along the ray from its TIP, so growing it at the TAIL is free: the
  // lane, the direction and the removal order are all untouched. The only rule is that a
  // cell may go to an arrow only if it lies in no EARLIER-removed arrow's lane — otherwise
  // it blocks a move that has already been promised. Caps keep this from undoing the point
  // of the rewrite: an unbounded tail turns back on itself and becomes a comb again.
  {
    const lane = new Int32Array(N).fill(-1);
    for (let i = 0; i < arrows.length; i++) {
      const run = arrows[i];
      const tip = run[run.length - 1], prev = run[run.length - 2];
      const dx = Math.sign((tip % W) - (prev % W));
      const dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
      let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
      while (x >= 0 && y >= 0 && x < W && y < H) { const c = y * W + x; if (i > lane[c]) lane[c] = i; x += dx; y += dy; }
    }
    const segCount = (run) => {
      let n = 1;
      for (let i = 2; i < run.length; i++) {
        const ax = (run[i-1] % W) - (run[i-2] % W), ay = ((run[i-1] / W) | 0) - ((run[i-2] / W) | 0);
        const bx = (run[i] % W) - (run[i-1] % W), by = ((run[i] / W) | 0) - ((run[i-1] / W) | 0);
        if (ax !== bx || ay !== by) n++;
      }
      return n;
    };
    // Absorption is where density is won back, but it is also where narrow turns creep in:
    // extending a tail by one cell beside its own body recreates the one-cell U-turn the
    // rewrite exists to remove. So the shape is checked after each candidate step.
    // Growing the TAIL can still ruin the HEAD. Feed a cell to a two-cell straight arrow and
    // it becomes a three-cell L whose last segment is one cell — a head-turn, the thing the
    // studio rule bans outright, and the one defect that survived every other guard because
    // the U-turn checks need three segments to see anything.
    const headBad = (run) => {
      const n = run.length;
      if (n < 3) return false;
      const ax = Math.sign((run[n-1] % W) - (run[n-2] % W)), ay = Math.sign(((run[n-1] / W) | 0) - ((run[n-2] / W) | 0));
      const bx = Math.sign((run[n-2] % W) - (run[n-3] % W)), by = Math.sign(((run[n-2] / W) | 0) - ((run[n-3] / W) | 0));
      return ax !== bx || ay !== by;
    };
    const narrowTurn = (run) => {
      const segs = [];
      let dx = Math.sign((run[1] % W) - (run[0] % W)), dy = Math.sign(((run[1] / W) | 0) - ((run[0] / W) | 0));
      let n = 1;
      for (let i = 2; i < run.length; i++) {
        const ex = Math.sign((run[i] % W) - (run[i-1] % W)), ey = Math.sign(((run[i] / W) | 0) - ((run[i-1] / W) | 0));
        if (ex === dx && ey === dy) n++;
        else { segs.push({ dx, dy, n }); dx = ex; dy = ey; n = 1; }
      }
      segs.push({ dx, dy, n });
      for (let i = 0; i + 2 < segs.length; i++) {
        const a = segs[i], m = segs[i+1], b = segs[i+2];
        if (a.dx === -b.dx && a.dy === -b.dy && a.n >= 2 && b.n >= 2 && m.n === 1) return true;
      }
      return false;
    };

    const free = [];
    for (let c = 0; c < N; c++) if (!placed[c] && !blocked[c]) free.push(c);
    let grew = true;
    while (grew && free.length) {
      grew = false;
      for (let j = 0; j < arrows.length; j++) {
        const run = arrows[j];
        if (run.length >= MAX_LEN || segCount(run) >= (opts.maxSegsTotal ?? 20)) continue;
        for (let fi = 0; fi < free.length; fi++) {
          const c = free[fi];
          if (placed[c]) { free.splice(fi, 1); fi--; continue; }
          if (lane[c] >= j) continue;
          const tail = run[0];
          if (Math.abs((tail % W) - (c % W)) + Math.abs(((tail / W) | 0) - ((c / W) | 0)) !== 1) continue;
          run.unshift(c);
          if ((opts.headMin ?? 2) >= 2 && headBad(run)) { run.shift(); continue; }
          if (opts.guardNarrow !== false && narrowTurn(run)) { run.shift(); continue; }
          if (isComb(run)) { run.shift(); continue; }        // the tail must not fold the arrow into a rake
          placed[c] = 1;
          free.splice(fi, 1); fi--;
          grew = true;
          break;
        }
      }
    }
    return free.filter((c) => !placed[c]).length;
  }
  };

  // The good levels are NOT full: 85% in the best hand-traced ones, 89-91% in the campaign
  // this continues. Filling to the last cell was one of the things that made every board the
  // same. `fillStop` ends the closing passes once the playable area is that full.

  // Cycle: mop the leftovers into tails, then grow short arrows into whatever reopened.
  // The last phase asks only for the minimum keepable length, which is what finally reaches
  // the pockets the long phases could never satisfy.
  // The closing phases lay SHORT arrows into whatever the long ones could not reach. The
  // hand-made band does the same — 7.3% of its arrows are two or three cells — and it is why
  // 89% of its levels are filled to the last cell while growth alone stalls at 92%. A two-cell
  // arrow is a straight domino: it adds no turn, so it costs nothing in shape.
  const MOP = opts.mop ?? [
    { target: 4, segMin: 2, segMax: 3, segs: 4, tries: 8, minLen: 3 },
    { target: 2, segMin: 2, segMax: 2, segs: 2, tries: 8, minLen: 2 },
  ];
  let left = fillNow() < FILL_STOP ? absorb() : 0;
  for (let cycle = 0; cycle < (opts.cycles ?? 6) && fillNow() < FILL_STOP; cycle++) {
    growPhases(MOP);
    const now = absorb();
    if (now >= left) break;                          // nothing moved — stop
    left = now;
  }


  // ── Slot the leftovers into the ORDER ───────────────────────────────────────
  // Whatever growth could not reach is left because the last arrow placed has to escape an
  // almost-full board. But an arrow does not have to be placed last: it can be slotted into
  // the middle of the order, back when the board was emptier. Two bounds decide where.
  //
  //   • Its own cells must not sit in the lane of any arrow removed after it, so its slot
  //     must come after every arrow whose lane crosses it   →   k > max(lane[c]).
  //   • Its escape line must be clear of every arrow removed after it, i.e. of everything
  //     placed before its slot                              →   k <= min(owner) on the line.
  //
  // Where those bounds leave room, the arrow drops in and the gap closes. This is what takes
  // the boards from 93% filled with a 13-cell hole apiece to filled outright — which is what
  // the hand-made band does on 89% of its levels.
  {
    const owner = new Int32Array(N).fill(1e9);
    const lane = new Int32Array(N);
    const recompute = () => {
      owner.fill(1e9); lane.fill(-1);
      for (let i = 0; i < arrows.length; i++) for (const c of arrows[i]) owner[c] = i;
      for (let i = 0; i < arrows.length; i++) {
        const run = arrows[i];
        const tip = run[run.length - 1], prev = run[run.length - 2];
        const dx = Math.sign((tip % W) - (prev % W)), dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
        let x = (tip % W) + dx, y = ((tip / W) | 0) + dy;
        while (x >= 0 && y >= 0 && x < W && y < H) { const c = y * W + x; if (i > lane[c]) lane[c] = i; x += dx; y += dy; }
      }
    };
    recompute();

    // A one-cell zigzag at the tail is the same defect as a one-cell U-turn in the body, so
    // fillers and tail growth are both checked for it before they are kept.
    const headOf = (run) => {
      const n = run.length;
      if (n < 3) return false;
      const ax = Math.sign((run[n-1] % W) - (run[n-2] % W)), ay = Math.sign(((run[n-1] / W) | 0) - ((run[n-2] / W) | 0));
      const bx = Math.sign((run[n-2] % W) - (run[n-3] % W)), by = Math.sign(((run[n-2] / W) | 0) - ((run[n-3] / W) | 0));
      return ax !== bx || ay !== by;
    };
    const narrowShape = (run) => {
      if (run.length < 4) return false;
      const segs = [];
      let dx = Math.sign((run[1] % W) - (run[0] % W)), dy = Math.sign(((run[1] / W) | 0) - ((run[0] / W) | 0)), n = 1;
      for (let i = 2; i < run.length; i++) {
        const ex = Math.sign((run[i] % W) - (run[i-1] % W)), ey = Math.sign(((run[i] / W) | 0) - ((run[i-1] / W) | 0));
        if (ex === dx && ey === dy) n++; else { segs.push({ dx, dy, n }); dx = ex; dy = ey; n = 1; }
      }
      segs.push({ dx, dy, n });
      for (let i = 0; i + 2 < segs.length; i++) {
        const a = segs[i], m = segs[i+1], b = segs[i+2];
        if (a.dx === -b.dx && a.dy === -b.dy && a.n >= 2 && b.n >= 2 && m.n === 1) return true;
      }
      return false;
    };

    // Where the leftover pocket bends, a straight filler cannot take it. A short self-avoiding
    // walk can, and it keeps the fillers from all being dull straight dominoes.
    const walkFiller = (c0, tries) => {
      let best = null;
      const fillerMin = opts.fillerMin ?? 2;
      for (let t = 0; t < tries; t++) {
        const path = [c0]; const own = new Set(path);
        let cx = c0 % W, cy = (c0 / W) | 0;
        let dir = (rng() * 4) | 0;
        for (let step = 0; step < (opts.fillerMax ?? 10); step++) {
          const cands = [];
          for (let k = 0; k < 4; k++) {
            const [ax, ay] = DIRS[(dir + k) % 4];
            const nx = cx + ax, ny = cy + ay;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const c = ny * W + nx;
            if (placed[c] || blocked[c] || own.has(c)) continue;
            cands.push([k, c, nx, ny]);
          }
          if (!cands.length) break;
          // Carrying straight on is preferred, so the walk lays runs rather than a jitter.
          cands.sort((a, b) => (a[0] === 0 ? -1 : 0) - (b[0] === 0 ? -1 : 0) || rng() - 0.5);
          const pick = rng() < 0.65 ? cands[0] : cands[(rng() * cands.length) | 0];
          dir = (dir + pick[0]) % 4;
          path.push(pick[1]); own.add(pick[1]); cx = pick[2]; cy = pick[3];

          if (path.length < 2) continue;
          const n = path.length;
          const ex = Math.sign((path[n-1] % W) - (path[n-2] % W));
          const ey = Math.sign(((path[n-1] / W) | 0) - ((path[n-2] / W) | 0));
          if (n >= 3 && (opts.headMin ?? 2) >= 2) {        // head run must be at least two
            const px = Math.sign((path[n-2] % W) - (path[n-3] % W));
            const py = Math.sign(((path[n-2] / W) | 0) - ((path[n-3] / W) | 0));
            if (px !== ex || py !== ey) continue;
          }
          if (opts.guardNarrow !== false && narrowShape(path)) continue;
          if (isComb(path)) continue;
          let kLo = 0;
          for (const c of path) kLo = Math.max(kLo, lane[c] + 1);
          let kHi = 1e9, selfHit = false;
          for (let px = cx + ex, py = cy + ey; px >= 0 && py >= 0 && px < W && py < H; px += ex, py += ey) {
            const cc = py * W + px;
            if (own.has(cc)) { selfHit = true; break; }  // an arrow cannot fly through itself
            if (!placed[cc] || blocked[cc]) continue;
            kHi = Math.min(kHi, owner[cc]);
          }
          if (selfHit || kLo > kHi) continue;
          if (path.length < fillerMin) continue;          // no two-cell dominoes when fillerMin is 3
          if (CHAIN_MAX && chainAt(path[n-1], ex + ',' + ey) >= CHAIN_MAX) continue;
          if (!best || path.length > best.cells.length)
            best = { k: Math.min(kLo, arrows.length), cells: path.slice() };
        }
      }
      return best;
    };

    let progress = true, guard = 0;
    while (progress && guard++ < 30 && fillNow() < FILL_STOP) {
      progress = false;
      for (let c0 = 0; c0 < N; c0++) {
        if (placed[c0] || blocked[c0]) continue;
        if ((c0 & 31) === 0 && fillNow() >= FILL_STOP) { progress = false; break; }
        // Feeding the cell to an existing tail is always better than adding another arrow:
        // it lengthens what is there instead of littering the board with dominoes.
        let ate = false;
        for (let j = arrows.length - 1; j >= 0; j--) {
          const run = arrows[j];
          if (run.length >= MAX_LEN || lane[c0] >= j) continue;
          const tail = run[0];
          if (Math.abs((tail % W) - (c0 % W)) + Math.abs(((tail / W) | 0) - ((c0 / W) | 0)) !== 1) continue;
          run.unshift(c0);
          if ((opts.guardNarrow !== false && narrowShape(run)) || ((opts.headMin ?? 2) >= 2 && headOf(run)) || isComb(run)) { run.shift(); continue; }
          placed[c0] = 1; recompute(); progress = true; ate = true; break;
        }
        if (ate) continue;
        // The head may also creep FORWARD along its own lane. The new tip sits further out,
        // so its escape line is a suffix of the old one and stays clear; the arrow simply
        // gets longer and the cell in front of it disappears. No turn is added either, since
        // the step continues the head run.
        for (let j = arrows.length - 1; j >= 0 && !ate; j--) {
          const run = arrows[j];
          if (run.length >= MAX_LEN || lane[c0] >= j) continue;
          const tip = run[run.length - 1], prev = run[run.length - 2];
          const dx = Math.sign((tip % W) - (prev % W)), dy = Math.sign(((tip / W) | 0) - ((prev / W) | 0));
          if ((tip % W) + dx !== (c0 % W) || ((tip / W) | 0) + dy !== ((c0 / W) | 0)) continue;
          if (CHAIN_MAX && chainAt(c0, dx + ',' + dy) >= CHAIN_MAX) continue;
          run.push(c0); if (isComb(run)) { run.pop(); continue; }
          placed[c0] = 1; if (CHAIN_MAX) { tipDir.delete(tip); registerTip(run); } recompute(); progress = true; ate = true;
        }
        if (ate) continue;
        // Rebuilding a NEIGHBOURING arrow so that it swallows the gap is tried BEFORE laying a
        // new one. Its cells plus the stray cell are a small region — a dozen or two — so a
        // path covering all of them can simply be searched for, and the board gains no extra
        // arrow. Order matters: with the filler first, a fifth of every board came out as
        // two- and three-cell dominoes, against 7% in the hand-made band. The rebuilt arrow
        // still has to earn its place — two-cell head, no one-cell U-turn, and a slot in the
        // removal order where its lane is clear.
        if (repairInto(c0)) { progress = true; continue; }
        const best = walkFiller(c0, opts.fillerTries ?? 14);
        if (best) {
          arrows.splice(best.k, 0, best.cells);
          for (const c of best.cells) placed[c] = 1;
          registerTip(best.cells);
          recompute();
          progress = true;
        }
      }
    }

    function repairInto(c0) {
      const nb = new Set();
      const x0 = c0 % W, y0 = (c0 / W) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = x0 + dx, ny = y0 + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const o = owner[ny * W + nx];
        if (o < arrows.length) nb.add(o);
      }
      const cands = [...nb].sort((a, b) => arrows[a].length - arrows[b].length);
      for (const j of cands) {
        const victim = arrows[j];
        if (victim.length + 1 > (opts.repairMax ?? 22)) continue;
        arrows.splice(j, 1);
        for (const c of victim) placed[c] = 0;
        if (CHAIN_MAX) tipDir.delete(victim[victim.length - 1]);
        recompute();

        const region = [...victim, c0];
        const inR = new Set(region);
        const found = hamPath(region, inR);
        if (found) {
          arrows.splice(found.k, 0, found.cells);
          for (const c of found.cells) placed[c] = 1;
          if (CHAIN_MAX) { for (const c of victim) tipDir.delete(c); registerTip(found.cells); }
          recompute();
          return true;
        }
        arrows.splice(j, 0, victim);                    // put it back untouched
        for (const c of victim) placed[c] = 1;
        registerTip(victim);
        recompute();
      }
      return false;
    }

    // Search the little region for a path that covers every one of its cells and is a legal
    // arrow. Node budget keeps a bad region from stalling the build.
    function hamPath(region, inR) {
      const need = region.length;
      let budget = opts.repairNodes ?? 40000;
      const seen = new Set();
      const path = [];
      let out = null;

      const legalTail = () => {
        const n = path.length;
        if (n < 2) return false;
        const ex = Math.sign((path[n-1] % W) - (path[n-2] % W));
        const ey = Math.sign(((path[n-1] / W) | 0) - ((path[n-2] / W) | 0));
        if (n >= 3 && (opts.headMin ?? 2) >= 2) {
          const px = Math.sign((path[n-2] % W) - (path[n-3] % W));
          const py = Math.sign(((path[n-2] / W) | 0) - ((path[n-3] / W) | 0));
          if (px !== ex || py !== ey) return false;      // one-cell head
        }
        return true;
      };
      const slotOf = () => {
        const n = path.length;
        const ex = Math.sign((path[n-1] % W) - (path[n-2] % W));
        const ey = Math.sign(((path[n-1] / W) | 0) - ((path[n-2] / W) | 0));
        if (CHAIN_MAX && chainAt(path[n-1], ex + ',' + ey) >= CHAIN_MAX) return null;   // would extend a rake
        let kLo = 0;
        for (const c of path) kLo = Math.max(kLo, lane[c] + 1);
        let kHi = 1e9;
        let px = (path[n-1] % W) + ex, py = ((path[n-1] / W) | 0) + ey;
        for (; px >= 0 && py >= 0 && px < W && py < H; px += ex, py += ey) {
          const cc = py * W + px;
          if (inR.has(cc)) return null;                  // an arrow cannot fly through itself
          if (!placed[cc] || blocked[cc]) continue;
          kHi = Math.min(kHi, owner[cc]);
        }
        return kLo <= kHi ? Math.min(kLo, arrows.length) : null;
      };

      const dfs = (c) => {
        if (out || budget-- < 0) return;
        path.push(c); seen.add(c);
        if (path.length === need && legalTail() && (opts.guardNarrow === false || !narrowShape(path)) && !isComb(path)) {
          const k = slotOf();
          if (k !== null) { out = { k, cells: path.slice() }; path.pop(); seen.delete(c); return; }
        }
        if (path.length < need) {
          const x = c % W, y = (c / W) | 0;
          for (const [dx, dy] of DIRS) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const nc = ny * W + nx;
            if (!inR.has(nc) || seen.has(nc)) continue;
            dfs(nc);
            if (out) break;
          }
        }
        path.pop(); seen.delete(c);
      };
      for (const start of region) { dfs(start); if (out) break; }
      return out;
    }
  }

  arrows.reverse();                                  // emit in removal order
  return { W, H, arrows, placed, blocked, playable: N - blocked.reduce((a, b) => a + b, 0) };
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
