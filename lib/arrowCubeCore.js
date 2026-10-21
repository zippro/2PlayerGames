/**
 * Arrow Cube — core engine for the cube-surface arrow puzzle.
 *
 * The board is the SURFACE of a cube: six G×G grids. Arrows are turtle paths
 * (start cell + heading + move string) that may wrap over cube edges. Tapping
 * an arrow launches it along its heading; it flies straight off, tangent to
 * the face its tip sits on. It escapes only if every cell from the tip to
 * that face's edge (same face only — the flight leaves the surface there)
 * is free of other arrows.
 *
 * Coordinates are CSS-world: +x right, +y down, +z toward the viewer, so the
 * renderer can feed face bases straight into matrix3d. All vectors are unit
 * integer triples, which keeps folds and turns exact.
 *
 * Fold rule (convex cube): stepping off face F (normal n) while moving along
 * direction d lands on the face whose normal is d, now moving along -n.
 */

// ─── Faces: name, outward normal, u-axis (SVG x), v-axis (SVG y) ───
export const FACES = [
  { name: 'F', n: [0, 0, 1],  eu: [1, 0, 0],  ev: [0, 1, 0] },
  { name: 'B', n: [0, 0, -1], eu: [-1, 0, 0], ev: [0, 1, 0] },
  { name: 'R', n: [1, 0, 0],  eu: [0, 0, -1], ev: [0, 1, 0] },
  { name: 'L', n: [-1, 0, 0], eu: [0, 0, 1],  ev: [0, 1, 0] },
  { name: 'U', n: [0, -1, 0], eu: [1, 0, 0],  ev: [0, 0, -1] },
  { name: 'D', n: [0, 1, 0],  eu: [1, 0, 0],  ev: [0, 0, 1] },
];

const keyOf = (v) => `${v[0]},${v[1]},${v[2]}`;
const FACE_BY_NORMAL = new Map(FACES.map((f, i) => [keyOf(f.n), i]));

const neg = (v) => [-v[0], -v[1], -v[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const cellKey = (f, u, v) => `${f}:${u},${v}`;

// ─── One surface step. state = { f, u, v, d } with d a 3D tangent vector ───
// Returns the new state; folds over the edge when the step leaves the face.
export function step(state, G) {
  const { f, u, v, d } = state;
  const face = FACES[f];
  const du = dot(d, face.eu);
  const dv = dot(d, face.ev);
  const nu = u + du;
  const nv = v + dv;
  if (nu >= 0 && nu < G && nv >= 0 && nv < G) {
    return { f, u: nu, v: nv, d };
  }
  // Fold: world position of the departing cell center, then rotate over the edge.
  // World pos in cell units, cube centered at origin, half-side H = G/2.
  const H = G / 2;
  const P = [0, 1, 2].map((i) =>
    face.n[i] * H + face.eu[i] * (u + 0.5 - H) + face.ev[i] * (v + 0.5 - H),
  );
  const nf = FACE_BY_NORMAL.get(keyOf(d));
  const nd = neg(face.n);
  const P2 = [0, 1, 2].map((i) => P[i] + 0.5 * d[i] + 0.5 * nd[i]);
  const f2 = FACES[nf];
  const u2 = Math.round(dot(P2, f2.eu) + H - 0.5);
  const v2 = Math.round(dot(P2, f2.ev) + H - 0.5);
  return { f: nf, u: u2, v: v2, d: nd };
}

// Turn the heading 90° within the current face plane.
export function turn(state, dir) {
  const n = FACES[state.f].n;
  const d = dir === 'L' ? cross(n, state.d) : cross(state.d, n);
  return { ...state, d };
}

// ─── Expand an arrow spec into its cell path ───
// spec: { s: [f, u, v], d: dirIndex(0-5 into DIRS), m: "FFLFR..." }
// Returns { cells: [{f,u,v}...tail→tip], tip: last state (heading = escape dir) }
export const DIRS = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];

export function expandArrow(spec, G) {
  let st = { f: spec.s[0], u: spec.s[1], v: spec.s[2], d: DIRS[spec.d] };
  const cells = [{ f: st.f, u: st.u, v: st.v }];
  for (const c of spec.m) {
    if (c === 'L' || c === 'R') st = turn(st, c);
    st = step(st, G);
    cells.push({ f: st.f, u: st.u, v: st.v });
  }
  return { cells, tip: st };
}

// ─── Occupancy ───
export function occupiedCells(arrows, G, exceptId = null) {
  const set = new Set();
  for (const a of arrows) {
    if (a.id === exceptId) continue;
    for (const c of expandArrow(a, G).cells) set.add(cellKey(c.f, c.u, c.v));
  }
  return set;
}

// ─── Escape check: ray from tip to the tip-face edge must be clear ───
// Returns { free: true } or { free: false, dist } where dist = cells the tip
// can advance before hitting the blocker (for the bounce animation).
export function checkEscape(arrow, arrows, G) {
  const { tip } = expandArrow(arrow, G);
  const others = occupiedCells(arrows, G, arrow.id);
  const face = FACES[tip.f];
  const du = dot(tip.d, face.eu);
  const dv = dot(tip.d, face.ev);
  let u = tip.u + du;
  let v = tip.v + dv;
  let dist = 1;
  while (u >= 0 && u < G && v >= 0 && v < G) {
    if (others.has(cellKey(tip.f, u, v))) return { free: false, dist: dist - 1 };
    u += du; v += dv; dist++;
  }
  return { free: true };
}

export function getEscapableIds(arrows, G) {
  return arrows.filter((a) => checkEscape(a, arrows, G).free).map((a) => a.id);
}

// ─── Solver ───
// Removing an arrow never blocks another (occupancy only shrinks), so the
// puzzle is monotone: greedy removal is complete. Returns a full removal
// order, or null if the level dead-ends.
export function solve(arrows, G) {
  let left = arrows.slice();
  const order = [];
  while (left.length) {
    const free = left.filter((a) => checkEscape(a, left, G).free);
    if (!free.length) return null;
    // Take the currently-free arrow with the longest body first — keeps the
    // difficulty metric honest (fewest simultaneous options recorded below).
    order.push(...free.map((a) => a.id));
    const gone = new Set(free.map((a) => a.id));
    left = left.filter((a) => !gone.has(a.id));
  }
  return order;
}

// ─── Difficulty metrics used by the generator and the HUD tag ───
export function rateLevel(arrows, G) {
  let left = arrows.slice();
  let minChoices = Infinity;
  let waves = 0;
  while (left.length) {
    const free = left.filter((a) => checkEscape(a, left, G).free);
    if (!free.length) return null;
    minChoices = Math.min(minChoices, free.length);
    waves++;
    const gone = new Set(free.map((a) => a.id));
    left = left.filter((a) => !gone.has(a.id));
  }
  const faces = new Set();
  let wraps = 0;
  for (const a of arrows) {
    const { cells } = expandArrow(a, G);
    const fs = new Set(cells.map((c) => c.f));
    fs.forEach((f) => faces.add(f));
    if (fs.size > 1) wraps++;
  }
  return { arrows: arrows.length, waves, minChoices, facesUsed: faces.size, wraps };
}

// ─── Level validation: no overlaps, all cells in range, solvable ───
export function validateLevel(level) {
  const { grid: G, arrows } = level;
  const seen = new Set();
  for (const a of arrows) {
    const { cells } = expandArrow(a, G);
    if (cells.length < 2) return `arrow ${a.id}: shorter than 2 cells`;
    for (const c of cells) {
      if (c.u < 0 || c.u >= G || c.v < 0 || c.v >= G) return `arrow ${a.id}: out of range`;
      const k = cellKey(c.f, c.u, c.v);
      if (seen.has(k)) return `arrow ${a.id}: overlap at ${k}`;
      seen.add(k);
    }
  }
  if (!solve(arrows, G)) return 'unsolvable';
  return null;
}
