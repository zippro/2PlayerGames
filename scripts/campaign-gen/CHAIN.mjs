// Same-direction chains: adjacent arrow TIPS in a row or column that all point the same way —
// a rake of parallel stubs along an edge. The reserve levels top out at 5 and only 3% of boards
// have a chain of 4+; v3 had them on 74% of boards (max 12). Not visible to any per-arrow rule.
import { prepare, escapeRatio } from './FAST.mjs';

export function tipMap(level) {
  const m = new Map();
  for (const a of level.arrows) {
    const P = a.points, t = P[P.length - 1], p = P[P.length - 2];
    m.set(t[0] + ',' + t[1], { a, d: Math.sign(t[0] - p[0]) + ',' + Math.sign(t[1] - p[1]) });
  }
  return m;
}
// Longest chain and the arrows in it.
export function longestChain(level) {
  const m = tipMap(level);
  let best = { n: 0, arrows: [] };
  for (const [k, v] of m) {
    const [x, y] = k.split(',').map(Number);
    for (const [ax, ay] of [[1, 0], [0, 1]]) {
      const px = x - ax, py = y - ay;
      const prev = m.get(px + ',' + py);
      if (prev && prev.d === v.d) continue;               // not the start of the chain
      const members = [v.a]; let cx = x + ax, cy = y + ay, cur;
      while ((cur = m.get(cx + ',' + cy)) && cur.d === v.d) { members.push(cur.a); cx += ax; cy += ay; }
      if (members.length > best.n) best = { n: members.length, arrows: members };
    }
  }
  return best;
}
const reversed = (a) => ({ id: a.id, points: a.points.slice().reverse() });
const selfBlocks = (points, W, H) => {
  const t = points[points.length - 1], p = points[points.length - 2];
  const dx = Math.sign(t[0] - p[0]), dy = Math.sign(t[1] - p[1]);
  const own = new Set();
  for (let i = 0; i < points.length - 1; i++) { let [x1, y1] = points[i]; const [x2, y2] = points[i + 1];
    const sx = Math.sign(x2 - x1), sy = Math.sign(y2 - y1); while (x1 !== x2 || y1 !== y2) { own.add(x1 + ',' + y1); x1 += sx; y1 += sy; } }
  own.add(t.join(','));
  for (let cx = t[0] + dx, cy = t[1] + dy; cx >= 0 && cy >= 0 && cx < W && cy < H; cx += dx, cy += dy) if (own.has(cx + ',' + cy)) return true;
  return false;
};
// Break every chain longer than `max` by reversing one of its members (cells unchanged, only the
// head flips), keeping the board solvable. Returns the fixed level or null if a chain would not break.
export function breakChains(level, max = 3, rounds = 40) {
  const W = level.gridW, H = level.gridH;
  let lv = { ...level, arrows: level.arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) })) };
  for (let r = 0; r < rounds; r++) {
    const ch = longestChain(lv);
    if (ch.n <= max) return lv;
    let done = false;
    // try the middle members first — flipping one splits the chain in two shorter halves
    const order = ch.arrows.slice().sort((a, b) => Math.abs(ch.arrows.indexOf(a) - ch.n / 2) - Math.abs(ch.arrows.indexOf(b) - ch.n / 2));
    for (const a of order) {
      const rev = reversed(a);
      if (selfBlocks(rev.points, W, H)) continue;
      const trial = { ...lv, arrows: lv.arrows.map(x => x === a ? rev : x) };
      const er = escapeRatio(prepare({ gridW: W, gridH: H, arrows: trial.arrows }));
      if (!er.solved) continue;
      lv = trial; done = true; break;
    }
    if (!done) {
      // No single member flips solvably — try flipping TWO members at once (chains are short,
      // so the pair count is small). This is what recovers most of the "unbreakable" boards.
      const A = ch.arrows;
      outer: for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) {
        const ri = reversed(A[i]), rj = reversed(A[j]);
        if (selfBlocks(ri.points, W, H) || selfBlocks(rj.points, W, H)) continue;
        const trial = { ...lv, arrows: lv.arrows.map(x => x === A[i] ? ri : x === A[j] ? rj : x) };
        if (!escapeRatio(prepare({ gridW: W, gridH: H, arrows: trial.arrows })).solved) continue;
        if (longestChain(trial).n >= ch.n) continue;
        lv = trial; done = true; break outer;
      }
      if (!done) return null;
    }
  }
  return longestChain(lv).n <= max ? lv : null;
}
