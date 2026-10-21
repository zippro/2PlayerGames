// Campaign 2001-4000, third build — the one measured against levels a player actually liked.
//   node BUILD3.mjs <shardIndex> <shardCount>        (env TRIES, default 10)
//
// The first two builds of this band were tuned to rules I had written down myself: no
// one-cell head, no one-cell U-turn, fill to the last cell, no arrow under four cells. The
// owner rejected both as joyless, and when the hand-traced reserve levels (the ones traced
// from the real game's screenshots) were finally MEASURED, every one of those rules turned
// out to be backwards:
//     one-cell heads      55% of bent arrows      (I had banned them)
//     one-cell U-turns    71% of all U-turns      (I had banned them)
//     arrows under 5 cells 36%                    (I had banned them)
//     fill                85%                     (I had forced 100%)
//     runs of ONE cell    69%, six-plus runs 3%   (mine: 40% and 12% — the "long arrows all
//                                                  facing the same way")
//     arrows with 7+ segments 28%, over 24 cells 12%   (mine: 9% and 1%)
// The only rules that survive contact with the good levels: solvable, no overlap, no COMB
// (a rake of 4+ back-and-forth teeth: 4 arrows in 4159), and don't repeat a board.
//
// So v3 grows arrows as staircase meanders with geometric run lengths, in three phases by
// size — long first while there is room, then medium, then two-to-five-cell hooks — and stops
// filling at ~88%. Every histogram of the result sits on the reserve's (see profile.mjs).
import fs from 'fs';
import { growBoard, pointsOf, mulberry32 } from './GROW.mjs';
import { shapeMask } from './SHAPES.mjs';
import { optimize } from './OPT.mjs';
import { checkFast } from './V.mjs';
import { longestChain, breakChains } from './CHAIN.mjs';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const IDS = process.argv.slice(2).map(Number);
const TRIES = 400;

const SHAPES = ['disc', 'diamond', 'cross', 'ring', 'heart', 'star', 'bowtie', 'hourglass'];

// v4 run model (see GROW.drawRun): one-cell runs with probability ONEP, else arms of 2+geometric(ARMP).
// v3's geometric runs matched the reserve's histogram but strung one-cell steps into staircases
// with 2.6-cell arms — the "kıvrımlı yamuk" rejection. Shortest phase now starts at 3 cells.
const ONEP = +process.env.ONEP || 0.35, ARMP = +process.env.ARMP || 0.75;   // swept 2026-09-05: arm 3.75, 7+seg 35%, chain4 0%, 90% accept
const L = (targets, segs, segMax, fillTo, minLen) =>
  ({ targets, segs, segMin: 1, segMax, oneP: ONEP, armP: ARMP, sameSide: 0.5, headMin: 1, free: true, tries: 6, jitter: 8, fillTo, minLen });
const PHASES = [
  L([[100, 20, 48]], 40, 10, 0.50, 4),     // long meanders take about half the board (arms up to 10)
  L([[100, 6, 12]],  20, 7, 0.68, 4),      // medium arrows to ~70%
  L([[100, 3, 6]],    8, 4, 1.01, 3),      // short hooks to the fill stop (no two-cell dominoes)
];
// 0.88 left interior VOIDS on plain boards (median biggest hole 20 cells, p90 37) — the
// "meaningless empty place" of rejection three. The reserve's 85% is a ragged OUTLINE, not
// holes; its interiors are full. So fill to ~94% and gate the biggest hole as well.
const FILL_STOP = +process.env.FILL || 0.94;
const HOLE_MAX = +process.env.HOLE_MAX || 14;
const CHAIN_MAX = +process.env.CHAIN_MAX || 3;   // same-direction adjacent tips; reserve tops out at 5, 3% of boards ≥4
const GROW_OPTS = { phases: PHASES, headMin: 1, guardNarrow: false, fillStop: FILL_STOP, mop: [], maxLen: 48, fillerMin: 3, chainMax: CHAIN_MAX };
function biggestHole(b) {
  const { W, H, placed, blocked } = b, seen = new Uint8Array(W * H); let best = 0;
  for (let i = 0; i < W * H; i++) {
    if (placed[i] || blocked[i] || seen[i]) continue;
    const q = [i]; seen[i] = 1; let n = 0;
    while (q.length) { const c = q.pop(); n++; const x = c % W, y = (c / W) | 0;
      for (const [nx, ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx;
        if (!placed[j] && !blocked[j] && !seen[j]) { seen[j] = 1; q.push(j); } } }
    if (n > best) best = n;
  }
  return best;
}

const W_MIN = 24, W_MAX = 38;
function boardFor(rng, t) {
  const centre = 1300 + 400 * t;
  const area = centre * (0.78 + 0.44 * rng());
  const aspect = 1.15 + 0.40 * rng();
  let w = Math.round(Math.sqrt(area / aspect));
  w = Math.max(W_MIN, Math.min(W_MAX, w));
  const h = Math.max(26, Math.min(62, Math.round(area / w)));
  return [w, h];
}
const badge = (w) => w >= 39 ? 'Super Hard' : w >= 34 ? 'Very Hard' : w >= 28 ? 'Hard' : w >= 23 ? 'Normal' : 'Easy';
// The reserve's best levels sit at an escape ratio of 0.24 (p25 0.17, p75 0.30). Ramp from
// the easy side of that band to the hard side across the two thousand levels.
const escTarget = (id) => { const b = Math.floor((id - 2001) / 100); return 0.27 - (0.27 - 0.19) * (b / 19); };

function toLevel(b, id) {
  return { id, gridW: b.W, gridH: b.H,
    arrows: b.arrows.map((cells, i) => ({ id: 'a' + String(i + 1).padStart(3, '0'), points: pointsOf(cells, b.W) })) };
}
const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
// Comb: a CHAIN of back-and-forth teeth — opposed arms of TEETH_ARM+ cells joined by a short
// connector, at segment indices i, i+2, i+4… In the reserve's best levels a chain of three or
// more is 0.6% of arrows; one (a U) and two (a Z-fold) are ordinary. Three plus is the rake.
const TEETH_ARM = +process.env.TEETH_ARM || 2;
function comb(a) {
  const P = a.points, segs = [];
  for (let i = 1; i < P.length; i++) segs.push({ dx: Math.sign(P[i][0]-P[i-1][0]), dy: Math.sign(P[i][1]-P[i-1][1]), n: Math.abs(P[i][0]-P[i-1][0]) + Math.abs(P[i][1]-P[i-1][1]) });
  const tooth = (i) => i + 2 < segs.length && segs[i].dx === -segs[i+2].dx && segs[i].dy === -segs[i+2].dy &&
                       segs[i].n >= TEETH_ARM && segs[i+2].n >= TEETH_ARM && segs[i+1].n <= 2;
  for (let start = 0; start < segs.length; start++) {
    if (!tooth(start)) continue;
    let run = 0, i = start;
    while (tooth(i)) { run++; i += 2; }
    if (run >= 3) return true;
  }
  return false;
}
// SEG2_MAX: share of arrows that are straight or single-bend (≤2 segments). The accepted 1001-2000
// band sits at a 40% median; thin-armed silhouettes (star, bowtie) pushed a few v4 boards to 52%,
// which is the last trace of the "1x ok" complaint. Over the cap → try again / fall back to a rectangle.
const SEG2_MAX = +process.env.SEG2_MAX || 0.40;
function quality(l) {
  let stub = 0, longArrow = 0, combs = 0, shortN = 0, seg2 = 0;
  for (const a of l.arrows) {
    const n = cellsIn(a);
    if (n < 2) stub++;
    if (n < 5) shortN++;
    if (n > 48) longArrow++;
    if (comb(a)) combs++;
    if (a.points.length - 1 <= 2) seg2++;
  }
  return { stub, longArrow, combs, shortShare: shortN / l.arrows.length, seg2Share: seg2 / l.arrows.length,
           bad: stub > 0 || longArrow > 0 || combs > 0 || shortN / l.arrows.length > 0.50 || seg2 / l.arrows.length > SEG2_MAX };
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const out = [];
for (const id of IDS) {
  const base = hash('arrowv3:' + id) >>> 0;
  const target = escTarget(id);
  const shapeRng = mulberry32(base ^ 0x9e3779b9);
  const wantShape = process.env.NOSHAPE === '1' ? false : shapeRng() < 0.12;
  const shapeName = SHAPES[(shapeRng() * SHAPES.length) | 0];

  let best = null;
  for (let a = 0; a < TRIES; a++) {
    const rng = mulberry32(base + a * 7919);
    const [W, H] = boardFor(rng, (id - 2001) / 1999);
    let mask = null, playable = W * H, shape = null;
    if (wantShape && W >= 28) { const m = shapeMask(shapeName, W, H); if (m) { mask = m.mask; playable = m.cells; shape = shapeName; } }
    const b = growBoard(W, H, (base + a * 104729) >>> 0, { ...GROW_OPTS, mask });
    const lv = toLevel(b, id);
    if (lv.arrows.length < 20) continue;
    let filled = 0; for (let c = 0; c < W * H; c++) if (b.placed[c]) filled++;
    const fill = filled / playable;
    if (fill < 0.88 || fill > 0.985) continue;
    const hole = biggestHole(b);
    if (hole > HOLE_MAX) continue;
    if (mask) { let out = 0; for (let c = 0; c < W * H; c++) if (b.placed[c] && !mask[c]) out++; if (out) continue; }   // nothing outside the silhouette
    if (quality(lv).bad) continue;
    if (!checkFast(lv).ok) continue;
    const opt = optimize(lv, mulberry32(base + a * 31), 8, target, CHAIN_MAX);
    if (!opt) continue;
    // Same-direction chains (a rake of parallel stubs along an edge) are broken by reversing a
    // member — cells unchanged, still solvable — and anything still over CHAIN_MAX is rejected.
    const unchained = breakChains({ gridW: W, gridH: H, arrows: opt.level.arrows }, CHAIN_MAX);
    if (!unchained || longestChain(unchained).n > CHAIN_MAX) continue;
    const level = { ...opt.level, arrows: unchained.arrows };
    const q = quality(level);
    if (q.bad) continue;
    const miss = Math.max(0, opt.escape - target);
    const score = miss * 100 + hole * 0.05;
    if (!best || score < best.score) best = { score, lv: level, esc: opt.escape, fill, hole, W, H, shape, playable, shortShare: q.shortShare };
  }
  if (!best) { out.push({ id, failed: true }); continue; }
  out.push({ id, level: { id, gridW: best.W, gridH: best.H, difficulty: badge(best.W), arrows: best.lv.arrows },
             esc: best.esc, target, fill: best.fill, hole: best.hole, playable: best.playable, shape: best.shape, arrows: best.lv.arrows.length, shortShare: best.shortShare });
}
const TAG = process.env.FIXTAG || 'A';
fs.writeFileSync(`${SP}/V3_FIX_${TAG}.json`, JSON.stringify(out.filter(r => !r.failed)));
console.log('başarısız: ' + out.filter(r => r.failed).map(r => r.id).join(' '));
const good = out.filter(o => !o.failed);
const avg = (k) => good.reduce((s, o) => s + o[k], 0) / (good.length || 1);
console.log(`onarım: ${good.length}/${out.length} üretildi | kaçış ${avg('esc').toFixed(3)} | doluluk %${(100*avg('fill')).toFixed(0)} | boşluk ort ${avg('hole').toFixed(1)} | ok ${avg('arrows').toFixed(0)} | şekilli ${good.filter(o=>o.shape).length}`);
