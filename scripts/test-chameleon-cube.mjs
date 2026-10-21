#!/usr/bin/env node
/**
 * Chameleon Cube — headless proof that the shipped campaign is actually playable.
 *
 * The solver saying "solvable" is not the same claim as "a finger can do it":
 * findExitPath approximates the body, while stepWorm simulates it exactly. So
 * this does not check the campaign against the solver — it PLAYS every level
 * through stepWorm, the same function the drag handler calls, and only counts a
 * level as passing when every creature really walked into its hole.
 *
 *   node scripts/test-chameleon-cube.mjs
 */
import {
  ck, neighbors, areAdjacent, cellCenter, decodeLevel, createState, isSolved,
  activeWorms, findExitPath, postableMoves, stepWorm, endCell, solve,
  validateLevel, holeAccepts, faceRuns, faceLocalToWorld, HEAD, TAIL,
} from '../lib/chameleonCubeCore.js';
import { DIRS, step } from '../lib/arrowCubeCore.js';
import { LEVEL_SPECS, getLevel, LEVEL_COUNT } from '../lib/chameleonCubeLevels.js';

let failures = 0;
const fail = (msg) => { console.error('  ✗ ' + msg); failures += 1; };
const ok = (msg) => console.log('  ✓ ' + msg);

// ── 1. The surface itself ────────────────────────────────────────────────────
console.log('\ncube surface');
for (const G of [3, 4, 5]) {
  let bad = 0;
  let asym = 0;
  const seen = new Set();
  for (let f = 0; f < 6; f++) {
    for (let u = 0; u < G; u++) {
      for (let v = 0; v < G; v++) {
        const c = { f, u, v };
        seen.add(ck(c));
        const nb = neighbors(c, G);
        const uniq = new Set(nb.map(ck));
        if (nb.length !== 4 || uniq.size !== 4) bad += 1;
        for (const n of nb) {
          if (n.u < 0 || n.v < 0 || n.u >= G || n.v >= G) bad += 1;
          if (!areAdjacent(n, c, G)) asym += 1;    // adjacency must be mutual
        }
      }
    }
  }
  if (seen.size !== 6 * G * G) fail(`G=${G}: surface has ${seen.size} cells, expected ${6 * G * G}`);
  if (bad) fail(`G=${G}: ${bad} cells with a broken neighbour set`);
  else if (asym) fail(`G=${G}: ${asym} one-way adjacencies`);
  else ok(`G=${G}: ${seen.size} cells, every one with 4 mutual neighbours`);
}

// A straight walk around the cube must close in exactly 4G steps, back to the
// same cell AND the same heading — the check that catches a fold rule that is
// subtly off. It drives arrowCubeCore's own `step`, which is the fold both games
// share.
for (const G of [3, 4, 5]) {
  let st = { f: 0, u: 1 % G, v: 1 % G, d: DIRS[0] };
  const start = JSON.stringify([st.f, st.u, st.v, st.d]);
  let closed = 0;
  for (let i = 1; i <= 4 * G + 4; i++) {
    st = step(st, G);
    if (JSON.stringify([st.f, st.u, st.v, st.d]) === start) { closed = i; break; }
  }
  if (closed === 4 * G) ok(`G=${G}: a straight walk closes the loop in ${closed} steps, same heading`);
  else fail(`G=${G}: straight walk closed in ${closed || 'never'}, expected ${4 * G}`);
}

// Distinct cells must have distinct positions — a fold that lands two cells on
// top of each other would make bodies overlap in the render and nowhere else.
for (const G of [3, 4, 5]) {
  const pos = new Set();
  for (let f = 0; f < 6; f++) for (let u = 0; u < G; u++) for (let v = 0; v < G; v++) {
    pos.add(cellCenter({ f, u, v }, G).map((x) => x.toFixed(3)).join('/'));
  }
  if (pos.size === 6 * G * G) ok(`G=${G}: every cell has its own place in space`);
  else fail(`G=${G}: ${6 * G * G - pos.size} cells share a position with another`);
}

// ── 2. Every shipped level is structurally sound ─────────────────────────────
console.log('\ncampaign structure');
let structural = 0;
for (let n = 1; n <= LEVEL_COUNT; n++) {
  const errs = validateLevel(getLevel(n));
  if (errs.length) { fail(`level ${n}: ${errs.join('; ')}`); structural += 1; }
}
if (!structural) ok(`${LEVEL_COUNT} levels: bodies contiguous, nothing overlapping, all solvable`);

// ── 3. Play every level with the real steering function ──────────────────────
//
// This is the test that matters. It walks each creature along the route the
// engine found, one stepWorm call per cell, exactly as a finger would.
console.log('\nplaythrough (stepWorm, the function the drag handler calls)');

function playLevel(level) {
  const s = createState(level);
  let guard = 400;
  while (!isSolved(s) && guard-- > 0) {
    const moves = postableMoves(s);
    if (!moves.length) return `stuck with ${activeWorms(s).length} creature(s) left`;
    const m = moves[0];
    const w = s.worms.get(m.wormId);
    const holeCell = m.path[m.path.length - 1];
    const holeColor = level.holes.get(ck(holeCell));
    if (!holeAccepts(holeColor, w.color)) return `${m.wormId} was routed into a hole that rejects it`;

    // Walk the route cell by cell.
    for (let i = 1; i < m.path.length; i++) {
      const cur = endCell(s.worms.get(m.wormId), m.end);
      if (!areAdjacent(cur, m.path[i], level.grid)) {
        return `${m.wormId}: route jumps from ${ck(cur)} to ${ck(m.path[i])}`;
      }
      const res = stepWorm(s, m.wormId, m.end, m.path[i]);
      if (!res.ok) return `${m.wormId}: step onto ${ck(m.path[i])} refused mid-route`;
      if (res.done) break;
    }
    // At the hole now: keep biting until the whole body is in.
    let bites = level.grid * 6 + 4;
    while (s.worms.get(m.wormId).active && bites-- > 0) {
      const res = stepWorm(s, m.wormId, m.end, holeCell);
      if (!res.ok) return `${m.wormId}: swallowing stalled with body left over`;
    }
    if (s.worms.get(m.wormId).active) return `${m.wormId}: never finished entering its hole`;
  }
  return isSolved(s) ? null : 'ran out of moves';
}

let played = 0;
for (let n = 1; n <= LEVEL_COUNT; n++) {
  const err = playLevel(getLevel(n));
  if (err) fail(`level ${n}: ${err}`);
  else played += 1;
}
if (played === LEVEL_COUNT) ok(`${played}/${LEVEL_COUNT} levels played to completion, creature by creature`);

// ── 4. The rules the puzzle rests on actually bite ───────────────────────────
console.log('\nrules');
{
  // A foreign hole must be a wall, not a door.
  let tested = 0;
  let leaks = 0;
  for (let n = 1; n <= LEVEL_COUNT; n++) {
    const level = getLevel(n);
    const s = createState(level);
    for (const w of activeWorms(s)) {
      for (const [k, color] of level.holes) {
        if (holeAccepts(color, w.color)) continue;
        const target = { f: +k.slice(0, k.indexOf(':')), u: 0, v: 0 };
        const parts = k.slice(k.indexOf(':') + 1).split(',');
        target.u = +parts[0]; target.v = +parts[1];
        for (const end of [HEAD, TAIL]) {
          if (!areAdjacent(endCell(w, end), target, level.grid)) continue;
          tested += 1;
          if (stepWorm(s, w.id, end, target).ok) leaks += 1;
        }
      }
    }
  }
  if (leaks) fail(`${leaks} creature(s) walked into a hole of the wrong colour`);
  else ok(`foreign holes are solid (${tested} adjacent mismatches refused)`);
}
{
  // Posting only ever frees cells, so a creature that could go can always still
  // go — the property the greedy solver and the "no dead end" promise rest on.
  let broken = 0;
  for (let n = 1; n <= LEVEL_COUNT; n++) {
    const level = getLevel(n);
    const s = createState(level);
    let before = new Set(postableMoves(s).map((m) => m.wormId));
    while (before.size) {
      const victim = [...before][0];
      s.worms.get(victim).active = false; s.exits += 1;
      const after = new Set(postableMoves(s).map((m) => m.wormId));
      for (const id of before) if (id !== victim && !after.has(id)) broken += 1;
      before = after;
    }
  }
  if (broken) fail(`${broken} case(s) where posting one creature shut another one in`);
  else ok('posting a creature never blocks another — no tap can lose a level');
}

// ── 5. Every level opens on something you can act on ────────────────────────
//
// The board is see-through and the opening camera shows three faces; a level
// whose creatures all sit round the back opens looking finished, or broken.
// Generated content gets checked here rather than trusted to the generator.
console.log('\nopening camera');
{
  const VISIBLE_FACES = [0, 2, 4];
  let bare = 0;
  let unreachable = 0;
  let worst = 1;
  for (let n = 1; n <= LEVEL_COUNT; n++) {
    const level = getLevel(n);
    const bodyFaces = new Set();
    for (const w of level.worms) for (const c of w.cells) bodyFaces.add(c.f);
    if (VISIBLE_FACES.filter((f) => bodyFaces.has(f)).length < 2) bare += 1;
    const grabbable = level.worms.filter((w) => {
      const ends = [w.cells[0].f, w.cells[w.cells.length - 1].f];
      return ends.some((f) => VISIBLE_FACES.includes(f));
    }).length;
    worst = Math.min(worst, grabbable / level.worms.length);
    if (grabbable < Math.ceil(level.worms.length / 2)) unreachable += 1;
  }
  if (bare) fail(`${bare} level(s) show creatures on fewer than two visible faces`);
  else if (unreachable) fail(`${unreachable} level(s) open with under half their creatures reachable`);
  else ok(`every level opens with at least half its creatures grabbable (worst ${(worst * 100).toFixed(0)}%)`);
}

// ── 6. Fold seams weld in 3D ────────────────────────────────────────────────
//
// A body crossing a cube edge is drawn as two per-face polylines. They only read
// as one creature if the point where one ends and the point where the next
// begins are the SAME place in space. This is where "arrow corners float outside
// the box" came from in Arrow Cube, so it gets a test rather than an eyeball.
console.log('\nfold seams');
{
  const S = 300;
  let folds = 0;
  let split = 0;
  let outside = 0;
  for (let n = 1; n <= LEVEL_COUNT; n++) {
    const level = getLevel(n);
    const cellPx = S / level.grid;
    for (const w of level.worms) {
      const { runs } = faceRuns(w.cells, cellPx);
      for (let i = 1; i < runs.length; i++) {
        const a = runs[i - 1], b = runs[i];
        const pa = a.pts[a.pts.length - 1];
        const pb = b.pts[0];
        const wa = faceLocalToWorld(a.f, pa[0], pa[1], S);
        const wb = faceLocalToWorld(b.f, pb[0], pb[1], S);
        folds += 1;
        if (Math.hypot(wa[0] - wb[0], wa[1] - wb[1], wa[2] - wb[2]) > 0.001) split += 1;
        // Both halves must also stop AT the face, never hang off it.
        const half = S / 2 + 0.001;
        for (const [p, f] of [[pa, a.f], [pb, b.f]]) {
          if (p[0] < -0.001 || p[1] < -0.001 || p[0] > S + 0.001 || p[1] > S + 0.001) outside += 1;
          const wp = faceLocalToWorld(f, p[0], p[1], S);
          if (Math.max(...wp.map(Math.abs)) > half) outside += 1;
        }
      }
    }
  }
  if (split) fail(`${split}/${folds} fold seams do not meet in 3D — bodies would look severed`);
  else if (outside) fail(`${outside} seam point(s) land off their own face`);
  else ok(`${folds} fold seams meet exactly on the cube edge, none overhanging`);
}

console.log(failures ? `\n${failures} FAILURE(S)\n` : '\nall green\n');
process.exit(failures ? 1 : 0);
