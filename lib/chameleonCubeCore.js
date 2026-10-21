// ─────────────────────────────────────────────────────────────────────────────
// CHAMELEON CUBE — the core rules engine.
//
// Chameleon Out's mechanic (a creature is an orthogonal snake; grab it by the
// HEAD or the TAIL, steer that end one cell at a time, post it into a hole of
// its own colour — and A HOLE IS ALSO A WALL, so a foreign hole is solid) put
// on the SURFACE of a rotatable cube.
//
// Everything that made the flat game work is preserved; what changes is the
// board. A cell is (face, u, v) instead of (x, y), and a step off the edge of a
// face FOLDS onto the neighbouring face — so a chameleon can crawl right around
// the cube, and the hole it needs may be on a side you cannot currently see.
//
// The surface walk is Arrow Cube's, imported rather than re-derived: one fold
// rule for both games means a cube-geometry fix can never land in one game and
// not the other.
//
// This module is PURE — no React, no DOM, no timers. The component drives it and
// the generator/solver import the same functions, so a level that verified on
// the command line behaves identically in the player's hands.
// ─────────────────────────────────────────────────────────────────────────────

import { FACES, DIRS, step, expandArrow } from './arrowCubeCore.js';

export const HEAD = 'head';
export const TAIL = 'tail';

// ── Colours ──────────────────────────────────────────────────────────────────
// Index 0 does double duty, exactly as in the flat game: on a creature it means
// "colour not yet revealed", on a hole it means WILDCARD — swallows anything.
export const WILDCARD = 0;
export const CHAMELEON_COLORS = [
  '#C9C4B4', // 0 — wildcard hole / hidden creature (neutral clay)
  '#35C71B', // 1  vivid green
  '#FF3D8A', // 2  hot pink
  '#FF8E00', // 3  vivid orange
  '#00B8F0', // 4  vivid sky
  '#9440FF', // 5  electric grape
  '#FF3131', // 6  vivid red
  '#00CE92', // 7  emerald
  '#FFC800', // 8  golden yellow
];
export const COLOR_COUNT = CHAMELEON_COLORS.length - 1;

export const DIFFICULTIES = ['easy', 'medium', 'hard'];

// ── Surface geometry ─────────────────────────────────────────────────────────

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const negv = (v) => [-v[0], -v[1], -v[2]];

/** A world direction expressed in a face's own (u, v) basis. */
const tangent2 = (d, face) => [dot(d, face.eu), dot(d, face.ev)];

/** The four in-plane directions of a face, as world unit vectors. */
export const tangentDirs = (f) => DIRS.filter((d) => dot(d, FACES[f].n) === 0);

/** Cell key. Faces are indices into FACES, so this is stable across reloads. */
export const ck = (c) => `${c.f}:${c.u},${c.v}`;
export const unck = (k) => {
  const i = k.indexOf(':');
  const j = k.indexOf(',', i);
  return { f: +k.slice(0, i), u: +k.slice(i + 1, j), v: +k.slice(j + 1) };
};

/**
 * The four neighbours of a surface cell, folding over cube edges.
 *
 * Every cell has exactly four — including the ones sitting against an edge,
 * whose neighbour simply lives on the next face. (Around the eight corners the
 * surface closes up in three steps rather than four; that is a real property of
 * a cube, not a bug, and the puzzle is happy to use it.)
 */
export function neighbors(c, G) {
  const out = [];
  for (const d of tangentDirs(c.f)) {
    const s = step({ f: c.f, u: c.u, v: c.v, d }, G);
    out.push({ f: s.f, u: s.u, v: s.v });
  }
  return out;
}

/**
 * The same four neighbours, each with the WORLD direction the step travels in.
 *
 * Steering needs the direction, not just the destination. A neighbour around an
 * edge sits on a face that is angled away, so its projected position can be
 * nowhere near where the finger is pulling — but the direction it is reached by
 * still points that way on screen, which is what makes walking a creature over
 * the horizon feel like one continuous drag.
 */
export function neighborSteps(c, G) {
  const out = [];
  for (const d of tangentDirs(c.f)) {
    const s = step({ f: c.f, u: c.u, v: c.v, d }, G);
    out.push({ f: s.f, u: s.u, v: s.v, d });
  }
  return out;
}

export function areAdjacent(a, b, G) {
  for (const n of neighbors(a, G)) if (n.f === b.f && n.u === b.u && n.v === b.v) return true;
  return false;
}

/** World-space centre of a cell, in cell units, cube centred on the origin. */
export function cellCenter(c, G) {
  return cellPointOn(c, G, 'cube');
}

// ─────────────────────────────────────────────────────────────────────────────
// SHAPES
//
// The board is the same either way. A ball is the cube's own surface pushed out
// to a constant radius — the six-grid topology, the fold, the neighbours and
// every level are untouched, and only where a cell SITS in space changes. That
// is why a ball needs no engine of its own and why the whole campaign plays on
// it unaltered.
// ─────────────────────────────────────────────────────────────────────────────

// Radius of the ball, in cell units, chosen so a ball fills about as much of the
// screen as the cube it is made from.
export const ballRadius = (G) => (G / 2) * 1.25;

/**
 * A point on the board's surface. (ou, ov) are offsets within the cell, so 0.5,
 * 0.5 is the centre and the corners are 0/1 — the renderer needs the corners to
 * draw a tile that curves with the ball.
 */
export function cellPointOn(c, G, shape, ou = 0.5, ov = 0.5) {
  const face = FACES[c.f];
  const H = G / 2;
  const p = [0, 1, 2].map((i) =>
    face.n[i] * H + face.eu[i] * (c.u + ou - H) + face.ev[i] * (c.v + ov - H));
  if (shape !== 'ball') return p;
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  const R = ballRadius(G);
  return [p[0] / l * R, p[1] / l * R, p[2] / l * R];
}

/** Outward normal at a point — the face normal on a cube, the point itself on a ball. */
export function cellNormalOn(c, G, shape, ou = 0.5, ov = 0.5) {
  if (shape !== 'ball') return FACES[c.f].n;
  const p = cellPointOn(c, G, shape, ou, ov);
  const l = Math.hypot(p[0], p[1], p[2]) || 1;
  return [p[0] / l, p[1] / l, p[2] / l];
}

// ── Level format ─────────────────────────────────────────────────────────────
//
//   { id, g: grid, d: 'easy'|'medium'|'hard',
//     w: [{ c: colour, s: [face,u,v], d: dirIndex, m: 'FFLFR' }],  ← tail→head
//     h: [{ c: colour, p: [face,u,v] }],
//     r: [[face,u,v]] }
//
// A creature body is a turtle path in exactly Arrow Cube's notation, so it is
// contiguous over folds by construction — there is no way to author a body with
// a gap in it. The LAST cell is the head, the first is the tail.

export function decodeLevel(spec) {
  const G = spec.g;
  const worms = spec.w.map((w, i) => ({
    id: `w${i}`,
    color: w.c,
    cells: expandArrow({ s: w.s, d: w.d, m: w.m || '' }, G).cells,
  }));
  const holes = new Map();
  for (const h of spec.h) holes.set(ck({ f: h.p[0], u: h.p[1], v: h.p[2] }), h.c);
  const rocks = new Set();
  for (const r of spec.r || []) rocks.add(ck({ f: r[0], u: r[1], v: r[2] }));
  return { id: spec.id, grid: G, diff: spec.d || 'easy', worms, holes, rocks, spec };
}

// ── State ────────────────────────────────────────────────────────────────────

export function createState(level) {
  const worms = new Map();
  for (const w of level.worms) {
    worms.set(w.id, {
      id: w.id,
      color: w.color,
      cells: w.cells.map((c) => ({ f: c.f, u: c.u, v: c.v })),
      active: true,
    });
  }
  return { level, worms, exits: 0, order: [] };
}

export function cloneState(s) {
  const worms = new Map();
  for (const [id, w] of s.worms) {
    worms.set(id, { ...w, cells: w.cells.map((c) => ({ f: c.f, u: c.u, v: c.v })) });
  }
  return { level: s.level, worms, exits: s.exits, order: s.order.slice() };
}

export const isSolved = (s) => {
  for (const w of s.worms.values()) if (w.active) return false;
  return true;
};

export function activeWorms(s) {
  const out = [];
  for (const w of s.worms.values()) if (w.active) out.push(w);
  return out;
}

/** Will this hole take this creature? A wildcard hole takes anything. */
export const holeAccepts = (holeColor, creatureColor) =>
  holeColor === WILDCARD || holeColor === creatureColor;

/** Every cell currently occupied by a creature → creature id. */
export function occupancy(s, exceptId = null) {
  const map = new Map();
  for (const w of s.worms.values()) {
    if (!w.active || w.id === exceptId) continue;
    for (const c of w.cells) map.set(ck(c), w.id);
  }
  return map;
}

/** The whole cube surface is floor; only rocks are missing from it. */
export const isFloor = (lv, c) => !lv.rocks.has(ck(c));

export const endCell = (w, end) => (end === HEAD ? w.cells[w.cells.length - 1] : w.cells[0]);

// ── Exit search ──────────────────────────────────────────────────────────────

/**
 * Breadth-first search for a route that gets `end` of `wormId` into a matching
 * hole.
 *
 * The search state is the creature's WHOLE BODY, not just the cell its leading
 * end is on, and a move is legal under exactly the test stepWorm applies. That
 * costs more than tracking (cell, time), but the cheaper model is wrong in a way
 * that is invisible until a finger tries it:
 *
 *  - it lets the route double back through a cell the creature has just laid
 *    body into, and
 *  - "how long until this segment moves off" runs the OTHER way round — the FAR
 *    end frees up after one step, the cell behind the leading end frees up last.
 *
 * Both produce routes that verify offline and are then refused mid-drag. Sharing
 * one rule with the live game is the whole point of this module, so the search
 * simulates rather than approximates.
 *
 * Sound always; complete up to `maxNodes`. A route it fails to find is a route
 * the generator will not build a level on, which is the safe direction to err.
 */
export function findExitPath(s, wormId, end, { maxNodes = 60000 } = {}) {
  const w = s.worms.get(wormId);
  if (!w || !w.active) return null;

  const lv = s.level;
  const G = lv.grid;
  const occ = occupancy(s, wormId);
  const color = w.color;

  // Body ordered leading-end first, so body[0] is what the finger holds and the
  // last entry is the end that vacates as the creature moves.
  const body0 = end === HEAD ? w.cells.slice().reverse() : w.cells.slice();
  const keyOf = (b) => { let k = ''; for (const c of b) k += ck(c) + '>'; return k; };

  const k0 = keyOf(body0);
  const q = [{ body: body0, k: k0 }];
  const prev = new Map([[k0, null]]);
  const seen = new Set([k0]);
  let nodes = 0;
  let qi = 0;

  const rebuild = (fromKey, holeCell) => {
    const cells = [holeCell];
    let cur = fromKey;
    while (cur) {
      const rec = prev.get(cur);
      if (!rec) break;
      cells.push(rec.cell);
      cur = rec.pk;
    }
    cells.push(body0[0]);
    cells.reverse();
    return cells;
  };

  while (qi < q.length) {
    if (++nodes > maxNodes) return null;
    const { body, k } = q[qi++];
    const lead = body[0];

    for (const nb of neighbors(lead, G)) {
      if (!isFloor(lv, nb)) continue;
      const nk = ck(nb);
      if (occ.has(nk)) continue;

      // Own body blocks, except the far end — it is stepping off as we step on.
      let self = false;
      for (let i = 0; i < body.length - 1; i++) if (ck(body[i]) === nk) { self = true; break; }
      if (self) continue;

      const hole = lv.holes.get(nk);
      if (hole !== undefined) {
        if (!holeAccepts(hole, color)) continue;   // a foreign hole is solid
        return rebuild(k, nb);
      }

      const nbody = [nb, ...body.slice(0, body.length - 1)];
      const nkey = keyOf(nbody);
      if (seen.has(nkey)) continue;
      seen.add(nkey);
      prev.set(nkey, { pk: k, cell: nb });
      q.push({ body: nbody, k: nkey });
    }
  }
  return null;
}

/**
 * Could this creature POSSIBLY reach a matching hole? A plain flood fill that
 * lets it walk through its own body.
 *
 * Optimistic by construction — it removes one real constraint and adds none — so
 * a "no" here is a guaranteed "no" from the exact search. That makes it a sound
 * prefilter, and a valuable one: on a crowded board most creatures are shut in,
 * and the exact search's worst case is exactly those, where it has to enumerate
 * every body configuration it can reach before giving up.
 */
export function canPossiblyReach(s, w) {
  const lv = s.level;
  const G = lv.grid;
  const occ = occupancy(s, w.id);
  const q = [w.cells[0], w.cells[w.cells.length - 1]];
  const seen = new Set(q.map(ck));
  let qi = 0;
  while (qi < q.length) {
    for (const nb of neighbors(q[qi++], G)) {
      const k = ck(nb);
      if (seen.has(k) || occ.has(k) || !isFloor(lv, nb)) continue;
      const hole = lv.holes.get(k);
      if (hole !== undefined) { if (holeAccepts(hole, w.color)) return true; continue; }
      seen.add(k);
      q.push(nb);
    }
  }
  return false;
}

/** Which (creature, end) pairs could be posted right now. */
export function postableMoves(s) {
  const out = [];
  for (const w of activeWorms(s)) {
    if (!canPossiblyReach(s, w)) continue;
    for (const end of [HEAD, TAIL]) {
      const path = findExitPath(s, w.id, end);
      if (path) { out.push({ wormId: w.id, end, path }); break; }
    }
  }
  return out;
}

/** Post a creature: take it off the board and tick the exit counter. */
export function applyExit(s, wormId) {
  const w = s.worms.get(wormId);
  if (!w || !w.active) return s;
  w.active = false;
  s.exits += 1;
  s.order.push(wormId);
  return s;
}

// ── Live steering ────────────────────────────────────────────────────────────

/**
 * Advance one cell. Returns { ok, swallowed, done }.
 *
 * Unlike the solver this permits any legal step, including routes that double
 * back, because the body is simulated exactly rather than approximated.
 */
export function stepWorm(s, wormId, end, target) {
  const w = s.worms.get(wormId);
  if (!w || !w.active) return { ok: false };
  const lv = s.level;
  const G = lv.grid;

  const cur = endCell(w, end);
  if (!areAdjacent(cur, target, G)) return { ok: false };
  if (!isFloor(lv, target)) return { ok: false };

  const tk = ck(target);
  if (occupancy(s, wormId).has(tk)) return { ok: false };

  // The far end vacates as we move, so stepping onto it is legal.
  const farIdx = end === HEAD ? 0 : w.cells.length - 1;
  for (let i = 0; i < w.cells.length; i++) {
    if (i === farIdx) continue;
    if (ck(w.cells[i]) === tk) return { ok: false };
  }

  const hole = lv.holes.get(tk);
  if (hole !== undefined) {
    if (!holeAccepts(hole, w.color)) return { ok: false };
    // Swallow one cell per step. The leading end disappears INTO the hole while
    // the body slides up behind it, so the cell that vacates is the FAR one and
    // the leading end stays parked next to the hole, ready for the next bite.
    if (end === HEAD) w.cells.shift(); else w.cells.pop();
    if (w.cells.length === 0) { applyExit(s, wormId); return { ok: true, swallowed: 1, done: true }; }
    return { ok: true, swallowed: 1, done: false };
  }

  if (end === HEAD) { w.cells.push({ ...target }); w.cells.shift(); }
  else { w.cells.unshift({ ...target }); w.cells.pop(); }
  return { ok: true, swallowed: 0, done: false };
}

// ── Solver ───────────────────────────────────────────────────────────────────

/**
 * Posting a creature only ever REMOVES obstacles — holes are static and bodies
 * only vanish — so the puzzle is monotone and greedy removal is complete: if a
 * creature can be posted now it can still be posted later, and if nothing can be
 * posted the level is dead. Returns the removal order, or null.
 */
export function solve(level) {
  const s = createState(level);
  const order = [];
  let guard = level.worms.length + 4;
  while (!isSolved(s) && guard-- > 0) {
    const moves = postableMoves(s);
    if (!moves.length) return null;
    for (const m of moves) { applyExit(s, m.wormId); order.push(m.wormId); }
  }
  return isSolved(s) ? order : null;
}

/**
 * Difficulty, measured the way Arrow Cube measures it: the mean share of the
 * remaining creatures that can be posted at each stage of the solve. Removing a
 * creature only frees lanes, so no move can lose the level — the whole of the
 * difficulty is how hard it is to SPOT the one you can post, and to see the
 * route it has to take. Lower share = harder. Reported alongside the shape
 * facts the generator gates on.
 */
export function rateLevel(level) {
  const s = createState(level);
  const shares = [];
  let routeMax = 0;
  let routeSum = 0;
  let routes = 0;
  let guard = level.worms.length + 4;
  while (!isSolved(s) && guard-- > 0) {
    const moves = postableMoves(s);
    if (!moves.length) return null;
    shares.push(moves.length / activeWorms(s).length);
    for (const m of moves) {
      const len = m.path.length - 1;
      routeMax = Math.max(routeMax, len);
      routeSum += len; routes += 1;
      applyExit(s, m.wormId);
    }
  }
  if (!isSolved(s)) return null;

  let wrapped = 0;
  let cells = 0;
  const faces = new Set();
  for (const w of level.worms) {
    cells += w.cells.length;
    let crosses = false;
    for (let i = 1; i < w.cells.length; i++) if (w.cells[i].f !== w.cells[i - 1].f) crosses = true;
    if (crosses) wrapped += 1;
    for (const c of w.cells) faces.add(c.f);
  }
  for (const k of level.holes.keys()) faces.add(unck(k).f);

  return {
    worms: level.worms.length,
    waves: shares.length,
    postableShare: shares.reduce((a, b) => a + b, 0) / shares.length,
    wrappedShare: wrapped / level.worms.length,
    routeMax,
    routeMean: routes ? routeSum / routes : 0,
    faces: faces.size,
    fill: cells / (6 * level.grid * level.grid),
    colors: new Set(level.worms.map((w) => w.color)).size,
  };
}

/** Structural check — everything that must hold before a level may ship. */
export function validateLevel(level) {
  const G = level.grid;
  const errs = [];
  const seen = new Map();

  for (const w of level.worms) {
    if (w.cells.length < 2) errs.push(`${w.id}: shorter than two cells`);
    for (let i = 0; i < w.cells.length; i++) {
      const c = w.cells[i];
      if (c.u < 0 || c.v < 0 || c.u >= G || c.v >= G) errs.push(`${w.id}: cell off face`);
      const k = ck(c);
      if (seen.has(k)) errs.push(`${w.id}: overlaps ${seen.get(k)} at ${k}`);
      seen.set(k, w.id);
      if (level.holes.has(k)) errs.push(`${w.id}: body sits on a hole at ${k}`);
      if (level.rocks.has(k)) errs.push(`${w.id}: body sits on a rock at ${k}`);
      if (i && !areAdjacent(w.cells[i - 1], c, G)) errs.push(`${w.id}: body breaks at ${k}`);
    }
    const hasHole = [...level.holes.values()].some((hc) => holeAccepts(hc, w.color));
    if (!hasHole) errs.push(`${w.id}: no hole accepts colour ${w.color}`);
  }
  for (const k of level.holes.keys()) if (level.rocks.has(k)) errs.push(`hole on a rock at ${k}`);
  if (!solve(level)) errs.push('unsolvable');
  return errs;
}

// ─────────────────────────────────────────────────────────────────────────────
// RENDER GEOMETRY
//
// Lives here, next to the fold rule, rather than in the component: a body that
// crosses a cube edge is drawn as two per-face polylines, and the only thing
// stopping that from reading as two severed fragments is that the two halves
// meet EXACTLY on the shared edge in 3D. That is a property of the fold, so it
// is testable offline — and it is tested (scripts/test-chameleon-cube.mjs).
// ─────────────────────────────────────────────────────────────────────────────

/** Local face coordinates (SVG px) → world px, for a cube of side S. */
export function faceLocalToWorld(f, x, y, S) {
  const face = FACES[f];
  const h = S / 2;
  return [0, 1, 2].map((i) => face.n[i] * h + face.eu[i] * (x - h) + face.ev[i] * (y - h));
}

/**
 * Split a run of surface cells into per-face polylines.
 *
 * At a fold the step is halved: half a cell out of the departing face and half a
 * cell into the receiving one, which puts both endpoints on the shared edge. The
 * weld dots returned alongside are what round off that corner on both faces.
 */
export function faceRuns(cells, cellPx) {
  const C = (c) => [(c.u + 0.5) * cellPx, (c.v + 0.5) * cellPx];
  if (!cells.length) return { runs: [], welds: [] };
  const runs = [];
  const welds = [];
  let cur = { f: cells[0].f, pts: [C(cells[0])] };
  for (let i = 1; i < cells.length; i++) {
    const prev = cells[i - 1], c = cells[i];
    if (c.f === prev.f) { cur.pts.push(C(c)); continue; }
    // The step that leaves face `prev` travels along the NEW face's normal, and
    // arrives on the new face travelling along minus the old face's normal.
    const outDir = tangent2(FACES[c.f].n, FACES[prev.f]);
    const inDir = tangent2(negv(FACES[prev.f].n), FACES[c.f]);
    const a = C(prev), b = C(c);
    const exit = [a[0] + 0.5 * cellPx * outDir[0], a[1] + 0.5 * cellPx * outDir[1]];
    const enter = [b[0] - 0.5 * cellPx * inDir[0], b[1] - 0.5 * cellPx * inDir[1]];
    cur.pts.push(exit);
    runs.push(cur);
    welds.push({ f: prev.f, pt: exit }, { f: c.f, pt: enter });
    cur = { f: c.f, pts: [enter, b] };
  }
  runs.push(cur);
  return { runs, welds };
}

/** Heading of a creature's leading end, in that end's own face basis. */
export function endHeading(cells, end) {
  const i = end === HEAD ? cells.length - 1 : 0;
  const j = end === HEAD ? cells.length - 2 : 1;
  const tip = cells[i], prev = cells[j];
  if (!prev) return [0, -1];
  if (prev.f === tip.f) {
    const d = [tip.u - prev.u, tip.v - prev.v];
    const l = Math.hypot(d[0], d[1]) || 1;
    return [d[0] / l, d[1] / l];
  }
  return tangent2(negv(FACES[prev.f].n), FACES[tip.f]);
}
