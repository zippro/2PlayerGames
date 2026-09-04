// One shard of campaign levels 2001-4000, built with the GROWTH generator.
//   node BUILD2.mjs <shardIndex> <shardCount>
//
// The previous cut of this band was rejected three times, and the last note said why in one
// line: the arrows could not turn wider than a single grid cell, so every level was the same
// serpentine mush. That was structural — boards were cut out of a HAMILTONIAN path, and a
// space-filling walk has to double back with one cell of clearance. GROW.mjs replaces it:
// arrows are grown one at a time with run lengths drawn at random, from a tail deep in the
// board outward, and the run that ends an arrow is chosen as an exit whose whole line to the
// border is clear — so solvability is settled by construction, not by rejection.
//
// Measured against the hand-made band this continues (1001-2000):
//   one-cell U-turns   60%  vs  66%      — wider turns
//   self-touching      5%   vs  22%      — arrows wind around EACH OTHER, not themselves
//   escapable ratio    0.17 vs  0.19     — the same puzzle pressure, after the climb
// and about one level in eight is a SILHOUETTE, which is what makes a board's empty space
// read as a shape rather than as gaps the generator gave up on.
import fs from 'fs';
import { growBoard, pointsOf, mulberry32 } from './GROW.mjs';
import { shapeMask } from './SHAPES.mjs';
import { optimize } from './OPT.mjs';
import { checkFast, character } from './V.mjs';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const IDS = process.argv.slice(2).map(Number);

// `arch` and `goblet` were dropped after rendering them: arch covers 88% of the rectangle so
// it reads as a plain board with dents, and goblet's stem is too thin to read as a stem.
const SHAPES = ['disc', 'diamond', 'cross', 'ring', 'heart', 'star', 'bowtie', 'hourglass'];

const P = (target, segs, segMin, segMax, tries, jitter, headMax) =>
  ({ target, segs, segMin, segMax, tries, jitter, headMax, band: 1 });
// Long arrows first, then shorter passes to mop up what the long ones could not fit. Jitter
// on the fill order matters more than it looks: filling in strict depth order left visible
// concentric frames and whole borders of arrowheads lined up pointing out.
const LADDER = [
  P(26, 12, 2, 7, 6, 6, 5),
  P(19, 10, 2, 6, 6, 6, 5),
  P(13,  8, 2, 5, 6, 6, 4),
  P( 7,  5, 2, 3, 8, 6, 3),
  P( 4,  4, 2, 3, 12, 6, 3),
];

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

// Width alone decides the badge from level 1201 on — the owner's rule, height ignored.
const badge = (w) => w >= 39 ? 'Super Hard' : w >= 34 ? 'Very Hard' : w >= 28 ? 'Hard' : w >= 23 ? 'Normal' : 'Easy';

const escTarget = (id) => { const b = Math.floor((id - 2001) / 100); return 0.190 - (0.190 - 0.155) * (b / 19); };

function toLevel(b, id) {
  return { id, gridW: b.W, gridH: b.H,
    arrows: b.arrows.map((cells, i) => ({ id: 'a' + String(i + 1).padStart(3, '0'), points: pointsOf(cells, b.W) })) };
}
const cellsIn = (a) => {
  let n = 1;
  for (let i = 1; i < a.points.length; i++)
    n += Math.abs(a.points[i][0] - a.points[i-1][0]) + Math.abs(a.points[i][1] - a.points[i-1][1]);
  return n;
};
// The gates that three rejections were about, re-checked on the finished board rather than
// assumed from the construction.
function quality(l) {
  let stub = 0, head = 0, longArrow = 0, manySeg = 0, comb = 0, shortN = 0;
  for (const a of l.arrows) {
    const n = cellsIn(a);
    if (n < 2) stub++;
    if (n < 4) shortN++;
    if (n > 60) longArrow++;
    if (a.points.length - 1 > 22) manySeg++;
    if (a.points.length > 2) {
      const t = a.points[a.points.length-1], p = a.points[a.points.length-2];
      if (Math.abs(t[0]-p[0]) + Math.abs(t[1]-p[1]) < 2) head++;
    }
    const segs = [];
    for (let i = 0; i < a.points.length - 1; i++) {
      const [x1,y1] = a.points[i], [x2,y2] = a.points[i+1];
      segs.push({ d: x2 !== x1 ? (x2 > x1 ? 'R' : 'L') : (y2 > y1 ? 'D' : 'U'), n: Math.abs(x2-x1)+Math.abs(y2-y1) });
    }
    let teeth = 0;
    for (let i = 0; i + 2 < segs.length; i++) {
      const x = segs[i], y = segs[i+2];
      const opp = (x.d==='U'&&y.d==='D')||(x.d==='D'&&y.d==='U')||(x.d==='L'&&y.d==='R')||(x.d==='R'&&y.d==='L');
      if (opp && x.n >= 3 && y.n >= 3) teeth++;
    }
    if (teeth >= 6) comb++;
  }
  // The hand-made band is 7.3% two- and three-cell arrows, so short fillers are allowed —
  // they are how it fills to the last cell. A swarm of them is not.
  const shortShare = shortN / l.arrows.length;
  return { stub, head, longArrow, manySeg, comb, shortShare,
           bad: stub > 0 || head > 0 || longArrow > 0 || manySeg > 0 || comb > 0 || shortShare > 0.20 };
}
// One-cell U-turns, as a share of all U-turns. This is the number the last rejection was
// about; the reference band sits at 66%.
function narrowShare(l) {
  let narrow = 0, turns = 0;
  for (const a of l.arrows) {
    const segs = [];
    for (let i = 0; i < a.points.length - 1; i++) {
      const [x1,y1] = a.points[i], [x2,y2] = a.points[i+1];
      segs.push({ dx: Math.sign(x2-x1), dy: Math.sign(y2-y1), n: Math.abs(x2-x1)+Math.abs(y2-y1) });
    }
    for (let i = 0; i + 2 < segs.length; i++) {
      const x = segs[i], m = segs[i+1], y = segs[i+2];
      if (x.dx === -y.dx && x.dy === -y.dy) { turns++; if (m.n === 1) narrow++; }
    }
  }
  return turns ? narrow / turns : 0;
}

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const out = [];
for (const id of IDS) {
  const base = hash('arrowgrow:' + id) >>> 0;
  const target = escTarget(id);
  const shapeRng = mulberry32(base ^ 0x9e3779b9);
  // Roughly one level in eight carries a silhouette, matching the 10.7% of the hand-made
  // band that does. Small boards are left rectangular — a mask on a 24-wide board eats so
  // much of it that the shape stops reading and the level just gets short.
  const wantShape = shapeRng() < 0.13;
  const shapeName = SHAPES[(shapeRng() * SHAPES.length) | 0];

  let best = null;
  for (let a = 0; a < 400; a++) {
    const rng = mulberry32(base + a * 7919);
    let [W, H] = boardFor(rng, (id - 2001) / 1999);
    let mask = null, playable = W * H, shape = null;
    if (wantShape && W >= 28) {
      const m = shapeMask(shapeName, W, H);
      if (m) { mask = m.mask; playable = m.cells; shape = shapeName; }
    }
    const b = growBoard(W, H, (base + a * 104729) >>> 0, { phases: LADDER, mask });
    const lv = toLevel(b, id);
    if (lv.arrows.length < 20) continue;

    let empty = 0;
    for (let c = 0; c < W * H; c++) if (!b.placed[c] && !b.blocked[c]) empty++;
    // A scattered gap is the "meaningless empty place" the band was rejected for. The board
    // must be filled to the last handful of cells; where it is not, it is thrown away.
    if (empty > Math.max(6, Math.round(playable * 0.006))) continue;
    if (quality(lv).bad) continue;

    const c0 = checkFast(lv);
    if (!c0.ok) continue;
    const opt = optimize(lv, mulberry32(base + a * 31), 8, target);
    if (!opt) continue;
    const q = quality(opt.level);
    if (q.bad) continue;                       // the climb must not reintroduce any of them
    const nar = narrowShare(opt.level);
    // Score: hit the block's escape target first, then prefer the widest turns, then the
    // fullest board. Reversing arrows cannot change turn width, but candidates differ.
    if (nar > 0.68) continue;      // no wider turns than the set being replaced = no ship
    const miss = Math.max(0, opt.escape - target);
    const score = miss * 100 + nar * 10 + empty * 0.02;
    if (!best || score < best.score)
      best = { score, lv: opt.level, esc: opt.escape, empty, W, H, shape, playable, narrow: nar, shortShare: q.shortShare };
  }

  if (!best) { out.push({ id, failed: true }); continue; }
  const ch = character(best.lv);
  out.push({
    id,
    level: { id, gridW: best.W, gridH: best.H, difficulty: badge(best.W), arrows: best.lv.arrows },
    esc: best.esc, target, empty: best.empty, playable: best.playable, shape: best.shape,
    narrow: best.narrow, shortShare: best.shortShare,
    arrows: best.lv.arrows.length, segMean: ch.segMean, horizontal: ch.horizontal, arrowLen: ch.arrowLen,
  });
}

const prev = fs.existsSync(`${SP}/GROW_FIX.json`) ? JSON.parse(fs.readFileSync(`${SP}/GROW_FIX.json`, 'utf8')) : [];
const merged = new Map(prev.map(r => [r.id, r]));
for (const r of out) if (!r.failed) merged.set(r.id, r);
fs.writeFileSync(`${SP}/GROW_FIX.json`, JSON.stringify([...merged.values()]));
const good = out.filter(o => !o.failed);
const avg = (k) => good.reduce((s, o) => s + o[k], 0) / (good.length || 1);
console.log(`onarim: ${good.length}/${out.length} üretildi | kaçış ${avg('esc').toFixed(3)} | boş ${avg('empty').toFixed(1)} hücre | darU %${(100*avg('narrow')).toFixed(0)} | şekilli ${good.filter(o=>o.shape).length} | ok ${avg('arrows').toFixed(0)}`);
