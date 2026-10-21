#!/usr/bin/env node
/**
 * Chameleon Cube level generator → writes lib/chameleonCubeLevels.js
 *
 * INSERTION CONSTRUCTION, the same trick that makes the Arrow Cube campaign
 * honest: creatures are added one at a time, and creature k is only accepted if
 * it can reach a matching hole with creatures 1..k-1 already on the board. The
 * REVERSE of the placement order is then a valid solution by construction —
 * posting the newest creature first is exactly the situation each acceptance
 * test verified.
 *
 * Nothing ships on that argument alone: every level is then re-solved and
 * re-validated through the engine the game itself runs, and gated on shape
 * (faces used, route length, wrap rate, the visible-face rule).
 *
 * Deterministic — seeded RNG per level, so a re-run reproduces the file byte for
 * byte.
 *
 *   node scripts/gen-chameleon-cube-levels.mjs [--to 60] [--write] [--report]
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { FACES, DIRS, step, turn } from '../lib/arrowCubeCore.js';
import {
  ck, neighbors, decodeLevel, createState, findExitPath, solve, rateLevel,
  validateLevel, holeAccepts, canPossiblyReach, HEAD, TAIL,
} from '../lib/chameleonCubeCore.js';

// ─────────────────────────────────────────────────────────────────────────────
// Which creatures are shut in — the CHEAP reading, used only for scoring.
//
// A plain flood fill that lets a creature walk through its own body. That is
// optimistic: it can call a creature free when the exact rule would not, so it
// under-counts blocking and never over-claims it. Acceptance still runs the real
// findExitPath, which is the only thing a shipped level rests on. The exact
// search carries a time axis for the body; running it thousands of times per
// level to rank candidates is what made this generator take minutes a level.
// ─────────────────────────────────────────────────────────────────────────────
function shutIn(level, upTo) {
  const G = level.grid;
  const owner = new Map();
  for (const w of level.worms) for (const c of w.cells) owner.set(ck(c), w.id);
  let count = 0;
  for (let i = 0; i < upTo; i++) {
    const w = level.worms[i];
    const q = [w.cells[0], w.cells[w.cells.length - 1]];
    const seen = new Set(q.map(ck));
    let found = false;
    while (q.length && !found) {
      for (const nb of neighbors(q.shift(), G)) {
        const k = ck(nb);
        if (seen.has(k) || level.rocks.has(k)) continue;
        const own = owner.get(k);
        if (own && own !== w.id) continue;
        const hole = level.holes.get(k);
        if (hole !== undefined) { if (holeAccepts(hole, w.color)) { found = true; break; } continue; }
        seen.add(k); q.push(nb);
      }
    }
    if (!found) count += 1;
  }
  return count;
}

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── seeded RNG ───────────────────────────────────────────────────────────────
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const shuffled = (rng, arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const tangentDirs = (f) => DIRS.filter((d) => dot(d, FACES[f].n) === 0);
const dirIndex = (d) => DIRS.findIndex((x) => x[0] === d[0] && x[1] === d[1] && x[2] === d[2]);

// The three faces the opening camera shows (HOME_RX -26 / HOME_RY -36 puts F, R
// and U toward the viewer). A level that paints none of them opens on a blank
// cube and reads as broken — Arrow Cube learned that the expensive way.
const VISIBLE_FACES = [0, 2, 4];

const allCells = (G) => {
  const out = [];
  for (let f = 0; f < 6; f++) for (let u = 0; u < G; u++) for (let v = 0; v < G; v++) out.push({ f, u, v });
  return out;
};

// ─────────────────────────────────────────────────────────────────────────────
// TIERS — how the campaign ramps.
//
// `maxPostable` is a floor calibrated against what the mechanic actually
// delivers at each creature count, not a wish. It is coarse when counts are
// small — with four creatures the share can only land on quarters, so a genuine
// two-wave board reads as 0.88 — and the numbers below are the measured medians
// per tier. What carries the difficulty claim is the BAND curve the --report
// prints (1.00 -> 0.86 -> 0.69 -> 0.63 across the four tiers, monotonic), not
// any single level's figure.
//
// Board size is a readability budget: the cube scales to fit a phone, so a face
// wider than 5 cells leaves each cell under ~12px on a 375px viewport. Growth
// therefore comes from creature count, colours and congestion, not from grid.
// ─────────────────────────────────────────────────────────────────────────────
function tierFor(n) {
  if (n <= 4)  return { g: 3, worms: [1, 2], colors: 2, len: [2, 3], holes: 0, rocks: 0, diff: 'easy',   minRoute: 1, faces: 3, waves: 1, maxPostable: 1.00, showAll: true };
  if (n <= 12) return { g: 3, worms: [2, 3], colors: 2, len: [2, 4], holes: 1, rocks: 0, diff: 'easy',   minRoute: 2, faces: 3, waves: 1, maxPostable: 1.00, showAll: true };
  if (n <= 24) return { g: 4, worms: [3, 5], colors: 3, len: [3, 5], holes: 1, rocks: 0, diff: 'medium', minRoute: 3, faces: 4, waves: 2, maxPostable: 0.88, corral: 1 };
  if (n <= 40) return { g: 4, worms: [6, 8], colors: 4, len: [3, 6], holes: 2, rocks: 2, diff: 'medium', minRoute: 3, faces: 5, waves: 3, maxPostable: 0.72, corral: 2 };
  return         { g: 5, worms: [9, 12], colors: 5, len: [4, 7], holes: 2, rocks: 3, diff: 'hard',   minRoute: 4, faces: 6, waves: 3, maxPostable: 0.66, corral: 2 };
}

// ─────────────────────────────────────────────────────────────────────────────
// Grow one creature as a turtle walk, so its body is contiguous over cube folds
// by construction — the same notation Arrow Cube stores, decoded by the same
// expandArrow. Returns a spec or null if the walk painted itself into a corner.
// ─────────────────────────────────────────────────────────────────────────────
function growWorm(rng, G, startCell, blocked, length) {
  const d0 = pick(rng, tangentDirs(startCell.f));
  let st = { f: startCell.f, u: startCell.u, v: startCell.v, d: d0 };
  const used = new Set([ck(startCell)]);
  const cells = [{ f: st.f, u: st.u, v: st.v }];
  let m = '';
  let straightRun = 0;

  for (let i = 1; i < length; i++) {
    // Prefer bending once a straight run gets long: a body that reads as a
    // creature rather than a stick, and bends are what make a cube board legible.
    const opts = shuffled(rng, ['F', 'L', 'R']).sort((a, b) => {
      const w = (c) => (c === 'F' ? (straightRun >= 2 ? 2 : 0) : 1);
      return w(a) - w(b);
    });
    let moved = false;
    for (const mv of opts) {
      let nx = st;
      if (mv === 'L' || mv === 'R') nx = turn(nx, mv);
      nx = step(nx, G);
      const k = ck(nx);
      if (used.has(k) || blocked.has(k)) continue;
      st = nx; used.add(k); cells.push({ f: st.f, u: st.u, v: st.v });
      m += mv;
      straightRun = mv === 'F' ? straightRun + 1 : 0;
      moved = true;
      break;
    }
    if (!moved) return null;
  }
  return { spec: { c: 0, s: [startCell.f, startCell.u, startCell.v], d: dirIndex(d0), m }, cells };
}

// ─────────────────────────────────────────────────────────────────────────────
// One level attempt. Returns a spec or null.
// ─────────────────────────────────────────────────────────────────────────────
function buildLevel(id, tier, seed) {
  const rng = mulberry32(seed);
  const G = tier.g;
  const cells = allCells(G);
  const wormCount = randInt(rng, tier.worms[0], tier.worms[1]);
  const palette = shuffled(rng, [1, 2, 3, 4, 5, 6, 7, 8]).slice(0, tier.colors);

  // ── holes ──
  // One per colour in play, plus decoys. Decoys matter as much as the matching
  // ones: a hole of the wrong colour is a WALL, which is where this puzzle's
  // pressure comes from.
  const blocked = new Set();
  const holes = [];
  // Faces are handed out in a rotation that starts with the three the opening
  // camera shows, so the board is spread over the cube instead of piling into
  // whichever face the RNG liked.
  const faceOrder = [...VISIBLE_FACES, ...shuffled(rng, [1, 3, 5])];
  let faceTurn = 0;
  const placeHole = (color) => {
    const want = faceOrder[faceTurn++ % faceOrder.length];
    for (let t = 0; t < 160; t++) {
      const c = t < 100 ? pick(rng, cells.filter((x) => x.f === want)) : pick(rng, cells);
      const k = ck(c);
      if (blocked.has(k)) continue;
      // Two holes rim to rim make a wall segment nothing can cross; keep them apart
      // early so the opening boards stay readable.
      if (id <= 24 && neighbors(c, G).some((n) => blocked.has(ck(n)))) continue;
      blocked.add(k);
      holes.push({ c: color, p: [c.f, c.u, c.v] });
      return true;
    }
    return false;
  };
  const wormColors = Array.from({ length: wormCount }, (_, i) => palette[i % palette.length]);
  for (const color of new Set(wormColors)) if (!placeHole(color)) return null;
  for (let i = 0; i < tier.holes; i++) placeHole(pick(rng, palette));

  // ── corral ──
  // "Holes can block each other" is the flat game's own tutorial line, and on a
  // cube it is the only thing that reliably creates an ORDER. Foreign holes
  // pinch the approaches to a real one down to a lane or two; a creature parked
  // in that lane then genuinely shuts the hole, which is what the player has to
  // see. Never pinch below two open approaches — that is how a hole becomes
  // unreachable rather than merely awkward.
  if (tier.corral) {
    for (const h of holes.slice()) {
      const around = shuffled(rng, neighbors({ f: h.p[0], u: h.p[1], v: h.p[2] }, G))
        .filter((c) => !blocked.has(ck(c)));
      const decoys = palette.filter((p) => p !== h.c);
      const n = Math.min(tier.corral, Math.max(0, around.length - 2));
      for (let i = 0; i < n && decoys.length; i++) {
        const c = around[i];
        blocked.add(ck(c));
        holes.push({ c: pick(rng, decoys), p: [c.f, c.u, c.v] });
      }
    }
  }

  // ── rocks ──
  const rocks = [];
  for (let i = 0; i < tier.rocks; i++) {
    for (let t = 0; t < 60; t++) {
      const c = pick(rng, cells);
      const k = ck(c);
      if (blocked.has(k)) continue;
      blocked.add(k); rocks.push([c.f, c.u, c.v]); break;
    }
  }

  // ── creatures, inserted one at a time ──
  //
  // Placement is not just "does it fit". A creature that blocks nobody is
  // scenery: the board opens with every creature postable and the player has
  // nothing to work out. So each slot generates a pool of legal candidates and
  // prefers the one that CUTS THE MOST already-placed creatures off from their
  // holes — that is what turns a board into an order to be found.
  //
  // Cutting earlier creatures off never risks solvability: creature k's route
  // was verified against creatures 1..k-1, which is exactly the board it faces
  // when the solution posts them newest-first.
  //
  // Blocking alone would pile every creature into one corner, though — a cluster
  // blocks well — and the cube is see-through, so a bare face the opening camera
  // shows reads as a broken board. Coverage of a still-bare visible face
  // therefore outranks blocking; among candidates that cover equally, the best
  // blocker wins.
  // Seeded from BODIES ONLY. Counting a hole as "this face is painted" is what
  // let a level open on three faces of holes with every chameleon parked round
  // the back — the board looked finished before the player had touched it.
  const paintedFaces = new Set();
  const wormSpecs = [];
  for (let i = 0; i < wormCount; i++) {
    const color = wormColors[i];
    const newId = `w${wormSpecs.length}`;

    // The cells the creatures already placed are actually walking through. A body
    // dropped on a random free cell almost never blocks anything — the cube
    // surface has no dead ends and always offers a way round — so most candidates
    // start ON a route in use, where a body is worth something.
    const routeCells = [];
    if (wormSpecs.length) {
      const st0 = createState(decodeLevel({ id, g: G, d: tier.diff, w: wormSpecs, h: holes, r: rocks }));
      for (let j = 0; j < wormSpecs.length; j++) {
        for (const end of [HEAD, TAIL]) {
          const route = findExitPath(st0, `w${j}`, end);
          if (route) for (const c of route) if (!blocked.has(ck(c))) routeCells.push(c);
        }
      }
    }

    const cands = [];
    for (let t = 0; t < 320 && cands.length < 24; t++) {
      const start = routeCells.length && rng() < 0.75 ? pick(rng, routeCells) : pick(rng, cells);
      if (blocked.has(ck(start))) continue;
      const len = randInt(rng, tier.len[0], tier.len[1]);
      const grown = growWorm(rng, G, start, blocked, len);
      if (!grown) continue;

      const trial = decodeLevel({
        id, g: G, d: tier.diff,
        w: [...wormSpecs, { ...grown.spec, c: color }],
        h: holes, r: rocks,
      });
      const st = createState(trial);

      // Does it reach a matching hole with everything placed so far in its way?
      // This one is the exact rule — it is what makes the level solvable.
      if (!canPossiblyReach(st, st.worms.get(newId))) continue;
      const head = findExitPath(st, newId, HEAD);
      const tail = findExitPath(st, newId, TAIL);
      const route = Math.max(head ? head.length - 1 : -1, tail ? tail.length - 1 : -1);
      if (route < tier.minRoute) continue;

      // How many of the earlier creatures does this one shut in? Scoring only.
      const blocks = shutIn(trial, wormSpecs.length);
      // One score, so the two goals trade off instead of one silently winning
      // every time: a bare face the player can SEE is worth more than any amount
      // of blocking, a bare hidden face is worth about one block, and past that
      // the best blocker wins.
      const cover = new Set(grown.cells.map((c) => c.f));
      const gain = VISIBLE_FACES.filter((f) => !paintedFaces.has(f) && cover.has(f)).length * 4
        + [1, 3, 5].filter((f) => !paintedFaces.has(f) && cover.has(f)).length * 1.2;
      cands.push({ spec: { ...grown.spec, c: color }, cells: grown.cells, blocks, route, score: gain + blocks });
    }
    if (!cands.length) return null;

    cands.sort((a, b) => (b.score - a.score) || (b.route - a.route));
    const top = cands.filter((c) => c.score === cands[0].score);
    const placed = pick(rng, top.slice(0, 4));

    wormSpecs.push(placed.spec);
    for (const c of placed.cells) { blocked.add(ck(c)); paintedFaces.add(c.f); }
  }

  return { id, g: G, d: tier.diff, w: wormSpecs, h: holes, r: rocks };
}

// ─────────────────────────────────────────────────────────────────────────────
// Shape gate — what a level must LOOK like, on top of being solvable.
// ─────────────────────────────────────────────────────────────────────────────
function shapeOk(level, rating, tier) {
  if (!rating) return 'unsolvable';
  if (rating.faces < tier.faces) return `only ${rating.faces} faces used`;
  // The cube is see-through and opens on F/R/U; an empty visible face reads as a
  // broken board, not as an easy one.
  const painted = new Set();
  const bodyFaces = new Set();
  for (const w of level.worms) for (const c of w.cells) { painted.add(c.f); bodyFaces.add(c.f); }
  for (const k of level.holes.keys()) painted.add(+k.slice(0, k.indexOf(':')));
  for (const f of VISIBLE_FACES) if (!painted.has(f)) return `opening: visible face ${f} is bare`;

  // Content is not the same as something to DO. The opening camera has to show
  // creatures, and enough of them to have a choice: an end on a visible face is
  // an end the player can actually grab.
  const shownBodies = VISIBLE_FACES.filter((f) => bodyFaces.has(f)).length;
  if (shownBodies < Math.min(2, tier.faces)) return `opening: creatures on only ${shownBodies} visible face(s)`;
  const grabbable = level.worms.filter((w) => {
    const ends = [w.cells[0].f, w.cells[w.cells.length - 1].f];
    return ends.some((f) => VISIBLE_FACES.includes(f));
  }).length;
  const need = tier.showAll ? level.worms.length : Math.ceil(level.worms.length / 2);
  if (grabbable < need) return `opening: only ${grabbable}/${level.worms.length} creatures grabbable`;
  if (rating.routeMax < tier.minRoute) return 'every route is a single step';
  // Difficulty here is "can you spot the one you can post" — a board where every
  // creature is postable from the start is scenery, not a puzzle. Two readings of
  // the same thing: how many rounds the solve takes, and the mean share of the
  // remaining creatures that are free at each round.
  if (rating.waves < tier.waves) return `only ${rating.waves} wave(s) of ordering`;
  if (rating.postableShare > tier.maxPostable) return `postable share ${rating.postableShare.toFixed(2)} too high`;
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const TO = Number(args[args.indexOf('--to') + 1]) || 60;
const WRITE = args.includes('--write');
const REPORT = args.includes('--report');

// Gate failures that can never be traded away for a difficulty number: each one
// means the level opens as something the player cannot read or act on.
// Matched on the RULE, not on the numbers in the message — a list of literal
// counts silently let "only 5/12 creatures grabbable" through.
const HARD_MISS = ['opening:'];

const out = [];
const report = [];
const relaxed = [];
const ATTEMPTS = 150;

for (let n = 1; n <= TO; n++) {
  const tier = tierFor(n);
  const t0 = Date.now();
  let chosen = null;
  let fallback = null;      // best board that is legal but misses a shape target
  let why = 'no attempt';
  let attempt = 0;

  for (; attempt < ATTEMPTS && !chosen; attempt++) {
    const spec = buildLevel(n, tier, n * 9973 + attempt * 7919 + 13);
    if (!spec) { why = 'placement failed'; continue; }
    const level = decodeLevel(spec);
    const errs = validateLevel(level);
    if (errs.length) { why = errs[0]; continue; }
    const rating = rateLevel(level);
    const bad = shapeOk(level, rating, tier);
    if (!bad) { chosen = { spec, rating }; break; }
    why = bad;
    // Keep the best near-miss — but only for the DIFFICULTY targets. What the
    // opening camera shows is not a target, it is whether the board can be read
    // and acted on at all, so those misses may never be traded for a number.
    if (!HARD_MISS.some((h) => bad.startsWith(h))) {
      const score = rating.waves * 10 - rating.postableShare;
      if (!fallback || score > fallback.score) fallback = { spec, rating, score, bad };
    }
  }

  if (!chosen && fallback) {
    chosen = fallback;
    relaxed.push({ n, why: fallback.bad });
  }
  if (!chosen) { console.error(`level ${n}: GAVE UP after ${attempt} attempts (${why})`); process.exit(1); }
  out.push(chosen.spec);
  report.push({ n, ...chosen.rating });
  process.stderr.write(`level ${String(n).padStart(3)}  ${attempt + 1} tries  ${Date.now() - t0}ms  ` +
    `waves ${chosen.rating.waves}  postable ${chosen.rating.postableShare.toFixed(2)}` +
    `${chosen === fallback ? '  [relaxed: ' + fallback.bad + ']' : ''}\n`);
}

if (relaxed.length) {
  console.error(`\n${relaxed.length} level(s) missed a difficulty target and shipped as the best board found:`);
  for (const r of relaxed) console.error(`  level ${r.n}: ${r.why}`);
}

if (REPORT) {
  console.log('lvl  worms waves postable wrapped routeMax routeMean faces fill  colors');
  for (const r of report) {
    console.log(
      String(r.n).padStart(3),
      String(r.worms).padStart(6),
      String(r.waves).padStart(5),
      r.postableShare.toFixed(2).padStart(8),
      r.wrappedShare.toFixed(2).padStart(7),
      String(r.routeMax).padStart(8),
      r.routeMean.toFixed(1).padStart(9),
      String(r.faces).padStart(5),
      r.fill.toFixed(2).padStart(5),
      String(r.colors).padStart(6),
    );
  }
  const band = (a, b) => {
    const s = report.slice(a - 1, b);
    return (s.reduce((t, r) => t + r.postableShare, 0) / s.length).toFixed(2);
  };
  console.log(`\npostable share by band — 1-12: ${band(1, 12)}  13-24: ${band(13, 24)}  25-40: ${band(25, 40)}  41-${TO}: ${band(41, TO)}`);
}

if (WRITE) {
  const body = out.map((s) => JSON.stringify(s)).join(',\n  ');
  const file = `// GENERATED by scripts/gen-chameleon-cube-levels.mjs — do not edit by hand.
//
// Each level is built by insertion construction and then re-solved and
// re-validated through lib/chameleonCubeCore.js, so everything in here is
// solvable under the exact rules the game runs.
//
//   { id, g: grid, d: difficulty,
//     w: creatures  { c: colour, s: [face,u,v], d: dirIndex, m: turtle moves },
//     h: holes      { c: colour, p: [face,u,v] },
//     r: rocks      [face,u,v] }
import { decodeLevel } from './chameleonCubeCore.js';

export const LEVEL_SPECS = [
  ${body},
];

export const LEVEL_COUNT = LEVEL_SPECS.length;

const cache = new Map();

/** Levels are decoded on demand and cached — a level is immutable once built. */
export function getLevel(n) {
  const i = Math.max(1, Math.min(LEVEL_COUNT, n)) - 1;
  if (!cache.has(i)) cache.set(i, decodeLevel(LEVEL_SPECS[i]));
  return cache.get(i);
}
`;
  writeFileSync(join(__dirname, '..', 'lib', 'chameleonCubeLevels.js'), file);
  console.log(`wrote lib/chameleonCubeLevels.js — ${out.length} levels`);
} else {
  console.log(`${out.length} levels built (dry run; pass --write to save)`);
}
