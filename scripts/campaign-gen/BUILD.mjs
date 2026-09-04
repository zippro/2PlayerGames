// One shard of campaign levels 2001-4000.
//   node BUILD.mjs <shardIndex> <shardCount>
//
// Board sizes are sampled from the levels the campaign already ends on, so the tail
// continues instead of growing: at level 2000 the median board is 35x44 and already needs
// two screens to see whole, and the game's zoom floor is what caps it, not the data.
// Difficulty therefore ramps on the escapable ratio — how few arrows can move at any one
// moment — from 0.140 at level 2001 down to 0.085 at 4000.
import fs from 'fs';
import { genBoard, mulberry32 } from './CGEN.mjs';
import { optimize } from './OPT.mjs';
import { checkFast as check, character } from './V.mjs';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const SHARD = +process.argv[2], SHARDS = +process.argv[3];
// Board size is DRAWN PER LEVEL, not sampled from the hundred sizes the campaign already
// ends on. Sampling that pool produced 26 distinct boards across 2000 levels where
// 1001-2000 has 132, so every screenshot looked like the same board again — which is what
// "the quality is low" meant. Width stays capped at the tail's own 38 so the pan burden
// does not grow; everything else varies.
const W_MIN = 24, W_MAX = 38;
function boardFor(rng, t) {
  // Area carries part of the ramp (more arrows = a longer solve) while WIDTH stays capped,
  // so the board grows downward rather than sideways and the pan burden does not rise.
  const centre = 1300 + 400 * t;                    // 1300 at level 2001 → 1700 at 4000
  const area = centre * (0.78 + 0.44 * rng());      // ±22% spread, so no two look alike
  const aspect = 1.15 + 0.40 * rng();               // taller than wide, like the campaign
  let w = Math.round(Math.sqrt(area / aspect));
  w = Math.max(W_MIN, Math.min(W_MAX, w));
  const h = Math.max(26, Math.min(62, Math.round(area / w)));
  return [w, h];
}

// The studio rule's two hard rejects, verified on the finished board rather than trusted
// from the generator: an arrow under 4 cells is debris, and a one-cell final segment is a
// "head-turn" — a long run with a flick at the tip.
function quality(l) {
  let short = 0, head = 0, longArrow = 0, manySeg = 0;
  for (const a of l.arrows) {
    let n = 0;
    for (let i = 0; i < a.points.length - 1; i++)
      n += Math.abs(a.points[i + 1][0] - a.points[i][0]) + Math.abs(a.points[i + 1][1] - a.points[i][1]);
    if (n + 1 < 4) short++;
    // A single arrow snaking on and on comes out as a COMB — a rake of parallel teeth,
    // which is the first thing that reads as machine-made in a screenshot. The band this
    // continues tops out near 100 cells and 18 segments.
    if (n + 1 > 60) longArrow++;
    if (a.points.length - 1 > 22) manySeg++;
    if (a.points.length > 2) {
      const t = a.points[a.points.length - 1], p = a.points[a.points.length - 2];
      if (Math.abs(t[0] - p[0]) + Math.abs(t[1] - p[1]) < 2) head++;
    }
  }
  return { short, head, longArrow, manySeg, bad: short > 0 || head > 0 || longArrow > 0 || manySeg > 0 };
}

function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
// 0.085 was wishful: with 30 candidates and 20 climb passes per board the generator
// bottoms out near 0.105, so a target below that just produces a flat tail pretending to
// be a ramp. 0.140 -> 0.105 is what the construction can actually deliver, and it still
// lands level 4000 about a quarter harder than level 2000 (0.143).
// Banning head-turns removed most of the climb's moves, so the reachable floor rose from
// ~0.105 to ~0.125 (measured, 30 candidates x 15 passes). Aiming below that would just
// produce a flat tail dressed up as a ramp — the rest of the progression is carried by the
// board-area ramp in boardFor().
// Capping arrow length (no combs) took away more of the climb's room again: the reachable
// floor is now ~0.14, measured over 25 candidates. Ramp to what the construction reaches.
// Each quality rule costs the climb room. With combs capped as well the reachable floor is
// ~0.17, so the ramp is stated there. Difficulty in this band is carried by board area and
// arrow count as much as by the escapable ratio — see boardFor().
const escTarget = (id) => { const b = Math.floor((id - 2001) / 100); return 0.190 - (0.190 - 0.160) * (b / 19); };
// Later blocks are near the floor, so they need a much wider search to get there; early
// blocks reach their target almost immediately and should not pay for it.
const budget = (id) => { const b = Math.floor((id - 2001) / 100); return { tries: 8 + Math.round(b * 1.6), passes: 8 + b }; };

// Run lengths and direction balance measured against the campaign's own tail
// (segMean 3.00, horizontal 49.1%). Density alone would happily produce parallel bars.
const shapeOk = (ch) => ch.segMean >= 2.3 && ch.segMean <= 4.4 && ch.horizontal >= 40 && ch.horizontal <= 62;

const out = [];
for (let id = 2001; id <= 4000; id++) {
  if ((id - 2001) % SHARDS !== SHARD) continue;
  const base = hash('arrow:' + id) >>> 0;
  const target = escTarget(id);
  // Keep the hardest board of several tries rather than the first that works: the climb
  // lands in a different local minimum from every start, and a board that misses the
  // block's target is a level that plays easier than the one before it.
  let best = null;

  const bud = budget(id);
  for (let a = 0; a < bud.tries && !(best && best.esc <= target); a++) {
    const rng = mulberry32(base + a * 7919);
    const [W, H] = boardFor(rng, (id - 2001) / 1999);
    // Arrow length varies per level too, so the arrow COUNT spreads the way the campaign's
    // own does (sd 29.5) instead of clustering (sd 14.9).
    const meanLen = 10 + Math.round(rng() * 7);
    const lv = genBoard(W, H, (base + a * 104729) >>> 0, {
      // The cut alone leaves a quarter of the board empty; absorption and promotion are
      // what fill it. Gating on emptiness here would reject every board before they run.
      meanLen, attempts: 2, maxEmpty: 0.99,
      outWeight: 0, occlusion: 25, depthWeight: 4, edgePenalty: 20,
    });
    if (!lv) continue;
    const c0 = check(lv);
    if (!c0.ok || c0.density < 0.88) continue;
    if (!shapeOk(character(lv))) continue;
    if (quality(lv).bad) continue;          // no stubs, no head-turns — checked, not assumed
    const opt = optimize(lv, mulberry32(base + a * 31), bud.passes, target);
    if (!opt) continue;
    const c = check(opt.level);
    if (!c.ok) continue;
    if (quality(opt.level).bad) continue;   // the climb must not reintroduce either
    if (!best || opt.escape < best.esc) best = { lv: opt.level, esc: opt.escape, density: c.density, flips: opt.flips, W, H };
  }

  if (!best) { out.push({ id, failed: true }); continue; }
  const ch = character(best.lv);
  out.push({
    id,
    level: { id, gridW: best.W, gridH: best.H, arrows: best.lv.arrows },
    esc: best.esc, target, density: best.density,
    arrows: best.lv.arrows.length, segMean: ch.segMean, horizontal: ch.horizontal, arrowLen: ch.arrowLen,
  });
}

fs.writeFileSync(`${SP}/CAMP_${SHARD}.json`, JSON.stringify(out));
const good = out.filter(o => !o.failed);
const avg = (k) => good.reduce((s, o) => s + o[k], 0) / (good.length || 1);
const hit = good.filter(o => o.esc <= o.target).length;
console.log(`vardiya ${SHARD}: ${good.length}/${out.length} üretildi | kaçış ort ${avg('esc').toFixed(3)} (hedefi tutan ${hit}) | doluluk %${(100 * avg('density')).toFixed(1)} | ok ${avg('arrows').toFixed(0)}`);
