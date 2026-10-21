// Escape-ratio hill climb.
//
// Every generator lever plateaued near 0.24 because the construction peels from the
// outside in, which leaves a wide frontier however candidates are scored. A finished
// board still has one free variable per arrow: which END carries the tip. Reversing an
// arrow leaves its cells exactly where they are and only swaps its escape lane, so
// density is untouched and the only thing that can break is solvability — cheap to
// re-prove. Accept a reversal when the board still peels empty and the ratio drops.
// This optimises the quantity we care about instead of a proxy for it.
import { prepare, escapeRatio } from './FAST.mjs';
import { longestChain } from './CHAIN.mjs';

function selfBlocks(points, W, H) {
  const t = points[points.length - 1], p = points[points.length - 2];
  const dx = Math.sign(t[0] - p[0]), dy = Math.sign(t[1] - p[1]);
  const own = new Set();
  for (let i = 0; i < points.length - 1; i++) {
    let [x1, y1] = points[i]; const [x2, y2] = points[i + 1];
    const sx = Math.sign(x2 - x1), sy = Math.sign(y2 - y1);
    while (x1 !== x2 || y1 !== y2) { own.add(x1 + ',' + y1); x1 += sx; y1 += sy; }
  }
  own.add(t.join(','));
  let cx = t[0] + dx, cy = t[1] + dy;
  while (cx >= 0 && cy >= 0 && cx < W && cy < H) {
    if (own.has(cx + ',' + cy)) return true;
    cx += dx; cy += dy;
  }
  return false;
}

// `target` stops the climb once the board is hard enough. The campaign has to keep
// ramping, not bottom out: every level driven to the generator's floor would make
// level 2001 and level 4000 feel the same.
// `chainMax` (optional): a flip is refused when it would leave a same-direction tip chain longer
// than this — the climb otherwise builds the very rakes the generator just avoided.
export function optimize(level, rng, passes = 6, target = 0, chainMax = 0) {
  const W = level.gridW, H = level.gridH;
  let arrows = level.arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
  let best = escapeRatio(prepare({ gridW: W, gridH: H, arrows }));
  if (!best.solved) return null;
  let flips = 0;
  for (let pass = 0; pass < passes; pass++) {
    const order = arrows.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; const t = order[i]; order[i] = order[j]; order[j] = t; }
    let improved = false;
    for (const idx of order) {
      const rev = arrows[idx].points.slice().reverse();
      if (selfBlocks(rev, W, H)) continue;
      // Reversing makes the arrow's FIRST segment its head. If that segment is one cell
      // the result is a "head-turn": a long run with a single-cell flick at the tip, which
      // is the exact shape the studio rule forbids outright. Absorption grows arrows a cell
      // at a time at the tail, so their first segment is very often 1 — left unguarded this
      // climb turned a third of the campaign into head-turns.
      if (rev.length > 2) {
        const a = rev[rev.length - 2], b = rev[rev.length - 1];
        if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < 2) continue;
      }
      const trial = arrows.slice();
      trial[idx] = { id: arrows[idx].id, points: rev };
      const r = escapeRatio(prepare({ gridW: W, gridH: H, arrows: trial }));
      if (r.solved && r.mean < best.mean - 1e-9) {
        if (chainMax && longestChain({ gridW: W, gridH: H, arrows: trial }).n > chainMax) continue;
        arrows = trial; best = r; flips++; improved = true;
      }
      if (best.mean <= target) return { level: { ...level, arrows }, escape: best.mean, flips };
    }
    if (!improved) break;
  }
  return { level: { ...level, arrows }, escape: best.mean, flips };
}
