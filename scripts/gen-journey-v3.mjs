#!/usr/bin/env node
/**
 * JOURNEY LADDER, v3 — built with the SAME growth generator that finally passed for Arrow
 * levels 2001-4000 (scripts/campaign-gen: GROW + OPT + V), measured against the hand-traced
 * reserve profile (PROFILE.mjs). The first Journey ladder came from gen-pattern-levels.mjs
 * families and sat at profile distance ~297 — further from the reserve than the set the owner
 * rejected four times (~250); v3 campaign boards sit at ~63.
 *
 *   node scripts/gen-journey-v3.mjs --run   --count 1000        # 8 shards, then merge
 *   node scripts/gen-journey-v3.mjs --shard k --of 8 --count N  # one worker (internal)
 *   node scripts/gen-journey-v3.mjs --merge --count N           # merge + verify + write
 *
 * Journey differences from the campaign build:
 *  · the ramp is WORM COUNT (9 → 135 across the ladder), so boards are sized from the target
 *    count (~10.2 cells per arrow at ~95% fill) instead of growing past the zoom floor;
 *  · escape-ratio target ramps 0.32 → 0.20 (reserve median 0.24; the timed mode opens easier);
 *  · countdown from scripts/lib/journey-time.mjs (base follows worm count, hunt bonus);
 *  · the ladder is laid down SORTED by worm count, chest every 25th.
 */
import fs from 'fs';
import { execFile } from 'child_process';
import { growBoard, pointsOf, mulberry32 } from './campaign-gen/GROW.mjs';
import { optimize } from './campaign-gen/OPT.mjs';
import { checkFast, check, escapable } from './campaign-gen/V.mjs';
import { longestChain, breakChains } from './campaign-gen/CHAIN.mjs';
import { shapeMask } from './campaign-gen/SHAPES.mjs';
import { profile, dist } from './campaign-gen/PROFILE.mjs';
import { solve, getEscapeDir } from '../lib/arrowLevels.js';
import { singleMoveSteps, baseSeconds, JOURNEY_TIME as T } from './lib/journey-time.mjs';
import { encodeArrow } from '/Users/narcadeteknolojiltd.sti./wormmaze/src/lib/arrowLevels.js';   // the app's own compact codec (mirror of scripts/lib/level-codec.mjs)

const OUT = '/Users/narcadeteknolojiltd.sti./wormmaze/src/lib/journeyLevels.js';
const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/cb813052-8304-436e-a279-2d5c9bf8d9e4/scratchpad';
const CHEST_EVERY = 25;
const argv = process.argv.slice(2);
const arg = (k, d) => { const j = argv.indexOf(k); return j >= 0 ? Number(argv[j + 1]) : d; };
const COUNT = arg('--count', 1000), SHARDS = arg('--of', 8), SHARD = arg('--shard', -1);
const TRIES = +process.env.TRIES || 12;

// ── the recipe, verbatim from BUILD3 (v4 run model, 2026-09-05): one-cell runs with probability
// ONEP, else arms of 2+geometric(ARMP). v3's geometric runs strung one-cell steps into staircases
// with 2.6-cell arms — the "kıvrımlı yamuk" rejection. Short phase starts at 3 cells; same-direction
// tip chains are broken/gated (CHAIN_MAX); straight-or-single-bend share is capped (SEG2_MAX). ──
const ONEP = 0.35, ARMP = 0.75;
const L = (targets, segs, segMax, fillTo, minLen) =>
  ({ targets, segs, segMin: 1, segMax, oneP: ONEP, armP: ARMP, sameSide: 0.5, headMin: 1, free: true, tries: 6, jitter: 8, fillTo, minLen });
const PHASES = [
  L([[100, 20, 48]], 40, 10, 0.50, 4),
  L([[100, 6, 12]],  20, 7, 0.68, 4),
  L([[100, 3, 6]],    8, 4, 1.01, 3),
];
const CHAIN_MAX = 3, SEG2_MAX = 0.40;
// Silhouettes, as in the campaign: ~12% of boards wear a shape mask (a masked cell holds no worm
// but escape rays cross it freely, so solvability is untouched). The board is grown a little
// larger so the worm count still lands on the slot's target.
const SHAPES = ['disc', 'diamond', 'cross', 'ring', 'heart', 'star', 'bowtie', 'hourglass'];
const SHAPE_SHARE = 0.12, SHAPE_MIN_W = 20;
const GROW_OPTS = { phases: PHASES, headMin: 1, guardNarrow: false, fillStop: 0.94, mop: [], maxLen: 48, fillerMin: 3, chainMax: CHAIN_MAX };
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
const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
const TEETH_ARM = 2;
function comb(a) {
  const P = a.points, segs = [];
  for (let i = 1; i < P.length; i++) segs.push({ dx: Math.sign(P[i][0]-P[i-1][0]), dy: Math.sign(P[i][1]-P[i-1][1]), n: Math.abs(P[i][0]-P[i-1][0]) + Math.abs(P[i][1]-P[i-1][1]) });
  const tooth = (i) => i + 2 < segs.length && segs[i].dx === -segs[i+2].dx && segs[i].dy === -segs[i+2].dy &&
                       segs[i].n >= TEETH_ARM && segs[i+2].n >= TEETH_ARM && segs[i+1].n <= 2;
  for (let start = 0; start < segs.length; start++) {
    if (!tooth(start)) continue;
    let run = 0, i = start; while (tooth(i)) { run++; i += 2; }
    if (run >= 3) return true;
  }
  return false;
}
function quality(l) {
  let stub = 0, longArrow = 0, combs = 0, shortN = 0, seg2 = 0;
  for (const a of l.arrows) { const n = cellsIn(a); if (n < 2) stub++; if (n < 5) shortN++; if (n > 48) longArrow++; if (comb(a)) combs++; if (a.points.length - 1 <= 2) seg2++; }
  return { stub, longArrow, combs, shortShare: shortN / l.arrows.length, seg2Share: seg2 / l.arrows.length,
           bad: stub > 0 || longArrow > 0 || combs > 0 || shortN / l.arrows.length > 0.50 || seg2 / l.arrows.length > SEG2_MAX };
}
const horShare = (l) => { let h = 0; for (const a of l.arrows) { const d = getEscapeDir(a); if (d && d.dx) h++; } return h / l.arrows.length; };
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const toLevel = (b) => ({ gridW: b.W, gridH: b.H, arrows: b.arrows.map((cells, i) => ({ id: 'a' + String(i + 1).padStart(3, '0'), points: pointsOf(cells, b.W) })) });

// ── Journey ramp ──
const tOf = (i) => (i - 1) / Math.max(1, COUNT - 1);
// Owner (2026-09-03): "start its level one from 50" — Journey opens at campaign level 18 (a
// 43-worm board), so a 7-worm opener read as a toy. Level 1 now carries what campaign 45-55 does
// (~35 worms) and the ramp runs to 145; the escape target opens tighter too (0.28 → 0.19).
const WORMS_START = 35, WORMS_END = 115;   // v4's longer arms cap a 31x44 phone board at ~110 worms; a 145 target only starved the top slots
const wormTarget = (i) => Math.round(WORMS_START + (WORMS_END - WORMS_START) * Math.pow(tOf(i), 1.1));
const escTarget = (i) => 0.28 - 0.09 * tOf(i);
const CELLS_PER_ARROW = 12.8, FILL = 0.95;   // v4 arms are longer than v3's (len ~12.5 vs 9.9): size the board for it or the top slots starve

// ── worker ──
if (SHARD >= 0) {
  const out = []; const t0 = Date.now();
  for (let i = 1; i <= COUNT; i++) {
    if ((i - 1) % SHARDS !== SHARD) continue;
    const nT = wormTarget(i), escT = escTarget(i), base = hash('journeyv3:' + i);
    const shapeRng = mulberry32(base ^ 0x9e3779b9);
    const wantShape = shapeRng() < SHAPE_SHARE;
    const shapeName = SHAPES[(shapeRng() * SHAPES.length) | 0];
    let best = null, scale = 1;
    for (let a = 0; a < TRIES; a++) {
      const rng = mulberry32(base + a * 7919);
      const aspect = 1.25 + 0.25 * rng();
      const area = (nT * CELLS_PER_ARROW / FILL) * (0.94 + 0.12 * rng()) * scale;
      const grow = wantShape ? 1.22 : 1;   // a silhouette covers ~65-75% of its rectangle
      const W = Math.max(7, Math.min(31, Math.round(Math.sqrt(area * grow / aspect))));
      const H = Math.max(9, Math.min(44, Math.round(area * grow / W)));
      let mask = null, playable = W * H, shape = null;
      if (wantShape && W >= SHAPE_MIN_W) { const m = shapeMask(shapeName, W, H); if (m) { mask = m.mask; playable = m.cells; shape = shapeName; } }
      const b = growBoard(W, H, (base + a * 104729) >>> 0, { ...GROW_OPTS, mask });
      const lv = toLevel(b); const n = lv.arrows.length;
      const tol = Math.max(3, nT * 0.2);   // ±20%, but never tighter than ±3 on the tiny opening boards
      if (n < Math.max(5, nT - tol) || n > nT + tol) { scale *= Math.pow(nT / Math.max(1, n), 0.8); continue; }   // steer the next try's board size toward the target
      let filled = 0, leak = 0; for (let c = 0; c < W * H; c++) if (b.placed[c]) { filled++; if (mask && !mask[c]) leak++; }
      if (leak) continue;                       // nothing outside the silhouette (the campaign's mask-leak gate)
      const fill = filled / playable;
      if (fill < 0.88 || fill > 0.985) continue;
      const hole = biggestHole(b), holeMax = Math.min(14, Math.max(3, Math.round(playable / 60)));
      if (hole > holeMax) continue;
      const q0 = quality(lv); if (q0.stub || q0.longArrow || q0.combs || q0.shortShare > 0.50 || q0.seg2Share > SEG2_MAX) continue;
      if (!checkFast(lv).ok) continue;
      const opt = optimize(lv, mulberry32(base + a * 31), 8, escT, CHAIN_MAX);
      if (!opt) continue;
      // same-direction tip chains (a rake of parallel stubs) are broken by reversing a member; anything still over CHAIN_MAX is rejected
      const unchained = breakChains({ gridW: W, gridH: H, arrows: opt.level.arrows }, CHAIN_MAX);
      if (!unchained || longestChain(unchained).n > CHAIN_MAX) continue;
      const q = quality(unchained); if (q.bad) continue;
      const hs = horShare(unchained); if (hs < 0.3 || hs > 0.7) continue;
      const miss = Math.max(0, opt.escape - escT);
      const score = miss * 100 + Math.abs(n - nT) * 0.5 + hole * 0.05;
      if (!best || score < best.score) best = { score, level: { gridW: W, gridH: H, arrows: unchained.arrows }, esc: opt.escape, n, fill, hole, shape };
    }
    out.push(best ? { slot: i, nT, escT, ...best } : { slot: i, nT, failed: true });
    fs.writeFileSync(`${SP}/jv3-${SHARD}.json`, JSON.stringify(out));   // incremental
  }
  const good = out.filter((o) => !o.failed);
  console.log(`shard ${SHARD}: ${good.length}/${out.length} | ${Math.round((Date.now() - t0) / 1000)}s`);
  process.exit(0);
}

// ── coordinator ──
if (argv.includes('--run')) {
  const t0 = Date.now(); console.log(`\n  ${SHARDS} shard, ${COUNT} slot…`);
  await Promise.all(Array.from({ length: SHARDS }, (_, s) => new Promise((res) => {
    execFile(process.execPath, [process.argv[1], '--shard', String(s), '--of', String(SHARDS), '--count', String(COUNT)],
      { maxBuffer: 1 << 26 }, (err, so) => { process.stdout.write('    ' + (so || String(err)).trim() + '\n'); res(); });
  })));
  console.log(`  uretim ${Math.round((Date.now() - t0) / 1000)}s`);
}
if (argv.includes('--run') || argv.includes('--merge')) {
  const rows = [];
  for (let s = 0; s < SHARDS; s++) { const f = `${SP}/jv3-${s}.json`; if (fs.existsSync(f)) rows.push(...JSON.parse(fs.readFileSync(f, 'utf8'))); }
  const good = rows.filter((r) => !r.failed);
  console.log(`  slot: ${rows.length}, uretilen: ${good.length}, basarisiz: ${rows.length - good.length}`);
  // dedupe, then lay down in rising worm count (stable on slot)
  const seen = new Set(); const pool = [];
  for (const r of good.sort((a, b) => a.slot - b.slot)) { const k = JSON.stringify(r.level.arrows); if (seen.has(k)) continue; seen.add(k); pool.push(r); }
  pool.sort((a, b) => a.level.arrows.length - b.level.arrows.length || a.slot - b.slot);
  // --cap N: the ramp is built over more slots than needed (yield ~92%), then thinned EVENLY so
  // the ladder lands on a round count without losing either end of the ramp
  const CAP = arg('--cap', 0);
  if (CAP && pool.length > CAP) { const keep = []; for (let i = 0; i < CAP; i++) keep.push(pool[Math.floor(i * pool.length / CAP)]); pool.length = 0; pool.push(...keep); }
  // countdown: base follows worm count and never steps down; hunt bonus per single-move step
  const lv = pool.map((r) => ({ gridW: r.level.gridW, gridH: r.level.gridH, arrows: r.level.arrows }));
  const rowsT = lv.map((l) => ({ base: baseSeconds(l.arrows.length), single: singleMoveSteps(l) }));
  for (let i = 1; i < rowsT.length; i++) if (rowsT[i].base < rowsT[i - 1].base) rowsT[i].base = rowsT[i - 1].base;
  const out = lv.map((l, i) => ({ id: i + 1, gridW: l.gridW, gridH: l.gridH,
    seconds: Math.max(T.MIN, Math.min(T.MAX, Math.round((rowsT[i].base + T.HUNT_BONUS * rowsT[i].single) / 5) * 5)),
    chest: (i + 1) % CHEST_EVERY === 0, arrows: l.arrows }));
  // prove every board with the game's own solver + the v3 gates before writing
  let bad = 0, combs = 0, dirOff = 0;
  for (const l of out) {
    const s = solve(l.arrows.map((a) => ({ id: a.id, points: a.points.map((p) => [...p]) })), l.gridW, l.gridH);
    if (!s || s.length !== l.arrows.length) bad++;
    if (!check(l).ok) bad++;
    for (const a of l.arrows) if (comb(a)) combs++;
    const hs = horShare(l); if (hs < 0.3 || hs > 0.7) dirOff++;
  }
  if (bad || combs) { console.log(`  DURDU: cozulemeyen/gecersiz ${bad}, tarak ${combs}`); process.exit(1); }
  // COMPACT, not an object literal: 2000 boards as a literal were a 9.8 MB chunk (the campaign hit
  // the same wall at 4000 levels — 26 MB / 690 ms of V8 parse). One codec line per level parses
  // as a header only; a board's arrows decode the first time it is opened (lazyLevelFromLine).
  const lines = out.map((l) => l.id + ';' + l.gridW + ';' + l.gridH + '|' + l.arrows.map((a) => encodeArrow(a, l.id)).join('|'));
  const secs = out.map((l) => l.seconds);
  const header = [
    '// AUTO-GENERATED by 2PlayerGames/scripts/gen-journey-v3.mjs — do not edit by hand.',
    '// The JOURNEY ladder: ' + out.length + ' timed levels built with the v3 growth generator (the one Arrow',
    '// levels 2001-4000 were accepted with), laid down so worm count rises across the run and inside',
    '// every ' + CHEST_EVERY + '-level block. Every board passed the game\'s own solver, the v3 quality gates (no',
    '// stub, no comb, no over-long arrow), a 30-70% direction balance, and is unique.',
    '//',
    '// COMPACT FORMAT: one codec line per level ("id;gridW;gridH|arrow|arrow…", the campaign\'s own',
    '// codec) — the module parses headers only and a level\'s arrows decode on first access, so 2000',
    '// boards cost single-digit ms to load instead of a 9.8 MB object-literal parse.',
    '// "seconds" (scripts/lib/journey-time.mjs, calibrated on real play) and "chest" (every ' + CHEST_EVERY + 'th)',
    '// are attached to each header.',
    "import { lazyLevelFromLine } from './arrowLevels.js';",
    "import { paceLabels } from './pacing.js';",
    '',
    'export const JOURNEY_CHEST_EVERY = ' + CHEST_EVERY + ';',
    'const SECS = [' + secs.join(',') + '];',
    'const LINES = [',
  ].join('\n');
  const footer = [
    '];',
    "// Difficulty badges as pacing (src/lib/pacing.js); worm count = '|' segments, no board decoded.",
    "// Without it a Journey level fell through getDifficulty to the CAMPAIGN label table by id.",
    "const DIFFS = paceLabels(LINES.map((s) => s.split('|').length - 1), 21);",
    'export const JOURNEY_LEVELS = LINES.map((s, i) => {',
    '  const l = lazyLevelFromLine(s);',
    '  l.seconds = SECS[i];',
    '  l.difficulty = DIFFS[i];',
    '  if ((i + 1) % JOURNEY_CHEST_EVERY === 0) l.chest = true;',
    '  return l;',
    '});',
    '',
    '/** The level object for a 1-based ladder position, or null past the end. */',
    'export function journeyLevel(n) { return JOURNEY_LEVELS[n - 1] || null; }',
    'export const JOURNEY_COUNT = JOURNEY_LEVELS.length;',
    '',
  ].join('\n');
  fs.writeFileSync(OUT, header + '\n' + lines.map((x) => JSON.stringify(x)).join(',\n') + ',\n' + footer);
  const spw = out.map((l) => l.seconds / l.arrows.length);
  console.log(`  → ${out.length} level yazildi | ok ${out[0].arrows.length}→${out[out.length - 1].arrows.length} | sure ${Math.min(...out.map(l=>l.seconds))}-${Math.max(...out.map(l=>l.seconds))}s | sn/ok ${Math.min(...spw).toFixed(2)}-${(spw.reduce((a,b)=>a+b,0)/spw.length).toFixed(2)}-${Math.max(...spw).toFixed(2)} | yon disi ${dirOff}`);
  const bands = [[0, 200], [200, 600], [600, out.length]];
  for (const [a, b] of bands) { const p = profile(out.slice(a, b)); console.log(`  profil ${a + 1}-${b}: dist ${dist(p).toFixed(0)} | fill ${p.fill} len ${(+p.len).toFixed(1)} uPer ${(+p.uPer).toFixed(2)} head1 ${p.head1} run1 ${p.run[0]}% seg7+ ${p.seg[6]}% | stair ${p.stair} arm ${(+p.arm).toFixed(2)} tiny ${p.tiny} chain4 ${p.chain4}`); }
  const esc = pool.map((r) => r.esc); console.log(`  kacis orani ${Math.min(...esc).toFixed(2)}-${Math.max(...esc).toFixed(2)} (hedef 0.28→0.19)`);
}
