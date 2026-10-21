// Regenerate a list of 2001-4000 ids with an EXPLICIT silhouette assignment (SHAPES2), so that
// every shape appears once in the band and the rest of the formerly-shaped ids become rectangles.
//   node REGEN4.mjs <assign.json> <shardIndex> <shardCount>
// assign.json: [{ id, shape }]  (shape null → rectangle). Output: $SP/V4S_<shard>.json, same
// row format as REGEN3 (so SPLICE4 can gate and splice it).
import fs from 'fs';
import { growBoard, pointsOf, mulberry32 } from './GROW.mjs';
import { shapeMask2, boardForShape, shapeAspect } from './SHAPES2.mjs';
import { optimize } from './OPT.mjs';
import { checkFast } from './V.mjs';
import { longestChain, breakChains } from './CHAIN.mjs';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const [assignPath, shardIdx, shardCnt] = process.argv.slice(2);
const ASSIGN = JSON.parse(fs.readFileSync(assignPath, 'utf8')).filter((_, i) => i % +shardCnt === +shardIdx);
const TRIES = +process.env.TRIES || 400;
const EARLY = +process.env.EARLY || 80;      // stop early once this many tries produced a candidate that hit its escape target

const ONEP = +process.env.ONEP || 0.35, ARMP = +process.env.ARMP || 0.75;
const L = (targets, segs, segMax, fillTo, minLen) =>
  ({ targets, segs, segMin: 1, segMax, oneP: ONEP, armP: ARMP, sameSide: 0.5, headMin: 1, free: true, tries: 6, jitter: 8, fillTo, minLen });
const PHASES = [ L([[100, 20, 48]], 40, 10, 0.50, 4), L([[100, 6, 12]], 20, 7, 0.68, 4), L([[100, 3, 6]], 8, 4, 1.01, 3) ];
const FILL_STOP = +process.env.FILL || 0.96;
const HOLE_MAX = +process.env.HOLE_MAX || 12;
const CHAIN_MAX = +process.env.CHAIN_MAX || 3;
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
const escTarget = (id) => { const b = Math.floor((id - 2001) / 100); return 0.27 - (0.27 - 0.19) * (b / 19); };
function toLevel(b, id) {
  return { id, gridW: b.W, gridH: b.H,
    arrows: b.arrows.map((cells, i) => ({ id: 'a' + String(i + 1).padStart(3, '0'), points: pointsOf(cells, b.W) })) };
}
const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
const TEETH_ARM = 2;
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
const SEG2_MAX = +process.env.SEG2_MAX || 0.40;
function quality(l) {
  let stub = 0, longArrow = 0, combs = 0, shortN = 0, seg2 = 0;
  for (const a of l.arrows) {
    const n = cellsIn(a);
    if (n < 2) stub++; if (n < 5) shortN++; if (n > 48) longArrow++; if (comb(a)) combs++; if (a.points.length - 1 <= 2) seg2++;
  }
  return { stub, longArrow, combs, shortShare: shortN / l.arrows.length, seg2Share: seg2 / l.arrows.length,
           bad: stub > 0 || longArrow > 0 || combs > 0 || shortN / l.arrows.length > 0.50 || seg2 / l.arrows.length > SEG2_MAX };
}
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

const out = [];
const t0 = Date.now();
for (const { id, shape } of ASSIGN) {
  const base = hash('arrowv5:' + id) >>> 0;
  const target = escTarget(id);
  const t = (id - 2001) / 1999;
  let best = null, hits = 0;
  for (let a = 0; a < TRIES; a++) {
    const rng = mulberry32(base + a * 7919);
    let W, H, mask = null, playable;
    if (shape) {
      // board follows the silhouette's proportions; width ramps 30→38 across the band with jitter
      // pictograms cover ~50% of their box, so they get the band's wide end (33→38) and wide
      // shapes (car, cloud, whale…) may go to 44 columns, a width levels 1-2000 already use.
      let w0 = Math.max(30, Math.min(38, 33 + Math.round(5 * t) + ((rng() * 5) | 0) - 2));
      const ar = shapeAspect(shape);
      if (ar >= 1.1) w0 = Math.min(44, Math.round(w0 * Math.min(ar, 1.3)));
      [W, H] = boardForShape(shape, w0);
      if (H > 58) { const ar = W / H; H = 58; W = Math.max(26, Math.min(38, Math.round(58 * ar))); }
      const m = shapeMask2(shape, W, H);
      if (!m) continue;
      mask = m.mask; playable = m.cells;
    } else { [W, H] = boardFor(rng, t); playable = W * H; }
    const b = growBoard(W, H, (base + a * 104729) >>> 0, { ...GROW_OPTS, mask });
    const lv = toLevel(b, id);
    if (lv.arrows.length < 20) continue;
    let filled = 0; for (let c = 0; c < W * H; c++) if (b.placed[c]) filled++;
    const fill = filled / playable;
    if (fill < 0.88 || fill > 0.985) continue;
    const hole = biggestHole(b);
    if (hole > HOLE_MAX) continue;
    if (mask) { let o = 0; for (let c = 0; c < W * H; c++) if (b.placed[c] && !mask[c]) o++; if (o) continue; }
    if (quality(lv).bad) continue;
    if (!checkFast(lv).ok) continue;
    const opt = optimize(lv, mulberry32(base + a * 31), 8, target, CHAIN_MAX);
    if (!opt) continue;
    const unchained = breakChains({ gridW: W, gridH: H, arrows: opt.level.arrows }, CHAIN_MAX);
    if (!unchained || longestChain(unchained).n > CHAIN_MAX) continue;
    const level = { ...opt.level, arrows: unchained.arrows };
    const q = quality(level);
    if (q.bad) continue;
    const miss = Math.max(0, opt.escape - target);
    const score = miss * 100 + hole * 0.05;
    if (!best || score < best.score) best = { score, lv: level, esc: opt.escape, fill, hole, W, H, shape, playable, shortShare: q.shortShare };
    if (miss === 0) hits++;
    if (hits >= 3 && a >= EARLY) break;
  }
  if (!best) { out.push({ id, shape, failed: true }); continue; }
  out.push({ id, level: { id, gridW: best.W, gridH: best.H, arrows: best.lv.arrows },
             esc: best.esc, target, fill: best.fill, hole: best.hole, playable: best.playable, shape: best.shape, arrows: best.lv.arrows.length, shortShare: best.shortShare });
  fs.writeFileSync(`${SP}/V4S_${shardIdx}.json`, JSON.stringify(out.filter(r => !r.failed)));
}
fs.writeFileSync(`${SP}/V4S_${shardIdx}.json`, JSON.stringify(out.filter(r => !r.failed)));
const good = out.filter(o => !o.failed);
const avg = (k) => good.reduce((s, o) => s + o[k], 0) / (good.length || 1);
console.log(`parça ${shardIdx}: ${good.length}/${out.length} üretildi (${((Date.now()-t0)/60000).toFixed(1)} dk) | kaçış ${avg('esc').toFixed(3)} | doluluk %${(100*avg('fill')).toFixed(0)} | boşluk ${avg('hole').toFixed(1)} | ok ${avg('arrows').toFixed(0)} | şekilli ${good.filter(o=>o.shape).length} | başarısız: ${out.filter(r=>r.failed).map(r=>r.id+(r.shape?'('+r.shape+')':'')).join(' ') || '-'}`);
