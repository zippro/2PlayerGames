#!/usr/bin/env node
/**
 * check-foilcut-shapes.mjs — the shaped-board gate for Wall Writer (components/games/FoilCut.js).
 *
 * A shaped level is a level whose playable area is not the 40x56 rectangle. Every system in
 * the game was written against that rectangle, so a mask can silently produce a board that
 * still LOOKS fine and is unplayable: a dog frozen inside the wall, a pickup nobody can reach,
 * a lobe that pays out for free, a target no sequence of cuts can meet.
 *
 * This proves the opposite, constructively. Exit 1 on any FAIL.
 *
 *   node scripts/check-foilcut-shapes.mjs            # all levels
 *   node scripts/check-foilcut-shapes.mjs --lvl 23   # one
 *   node scripts/check-foilcut-shapes.mjs --map 23   # print the board
 *
 * WHY THE WINNABILITY PROOF IS SOUND
 * closeLoop keeps every EMPTY region a seeding enemy can reach. With k seeders the enemy's
 * best possible placement is the k LARGEST open regions — any other placement gives the
 * player more. So "survivors = union of the k largest components" is the worst case a board
 * can present, and a greedy that beats the target against it is a constructive proof, not an
 * estimate. The number it reports is a LOWER bound on what a player can take.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GAME = path.join(HERE, '..', 'components', 'games', 'FoilCut.js');

/* ── constants, mirrored from the game ── */
const EMPTY = 0, CLAIMED = 1, TRAIL = 2, WALL = 3;
const GW = 40, GH = 56, BORDER = 2;
const SPEED_CUT = 24;                       // cells/s while spraying — turns cells into seconds
const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const VERB_SEEDS = { drift: 'body', lap: 'none', sweep: 'none' };
const DEFAULT_VERB = { drone: 'drift', dog: 'lap', light: 'sweep' };

/* Budgets. These are the gate, not the topology: with enough cuts almost any target is
   reachable, so what a shaped board has to prove is that it is reachable in a sane amount of
   EXPOSED LINE — which is what the fuse, the dog and the three hearts actually price. */
const LIMITS = {
  minInterior: 600,        // cells; below this the board is a corridor, not a level
  maxCuts: 9,              // seals to target under the worst-case seeder placement
  maxSeconds: 12,          // cells drawn / SPEED_CUT — the time the player is exposed
  minMargin: 3,            // points of headroom over the target
  maxDisplace: 2,          // cells a fx/fy may be nudged before the authoring intent is gone
};

/* ── the level table, read straight out of the game so the two can never drift ── */
function loadLevels() {
  const src = fs.readFileSync(GAME, 'utf8');
  const a = src.indexOf('const LEVELS = [');
  if (a < 0) throw new Error('LEVELS array not found in ' + GAME);
  const b = src.indexOf('\n];', a);
  // eslint-disable-next-line no-eval
  return eval(src.slice(a + 'const LEVELS = '.length, b + 2));
}

/* ── masks ────────────────────────────────────────────────────────────────────
   A shape is an ordered list of authored primitives, rasterised in order, each either
   adding to or subtracting from the playable area. Cell CENTRES are sampled: u = (x+0.5)/GW.
   Sampling x/(GW-1) instead puts column 39 and row 55 exactly on u=1/v=1, where a polygon's
   crossing test excludes them — which silently turns a 40-wide board into a 39-wide one. */
const HIT = {
  rect: (p, u, v) => u >= p.x && u <= p.x + p.w && v >= p.y && v <= p.y + p.h,
  ellipse: (p, u, v) => { const a = (u - p.cx) / p.rx, b = (v - p.cy) / p.ry; return a * a + b * b <= 1; },
  poly: (p, u, v) => {
    const q = p.pts; let inside = false;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const [xi, yi] = q[i], [xj, yj] = q[j];
      if ((yi > v) !== (yj > v) && u < (xj - xi) * (v - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  },
};
/* THE TEN AUTHORED SHAPES. Every number is DATA — no code decides a cell, so a designer can
   edit these in the admin console and publish them OTA without an app release (studio rule 3).
   The legacy string names in the shipped LEVELS resolve through here, which is also the
   migration: the primitives below are the string generators, re-authored as data. */
const PRESETS = {
  rect:      [{ op: 'add', kind: 'rect', x: 0, y: 0, w: 1, h: 1 }],
  rotunda:   [{ op: 'add', kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.50, ry: 0.50 }],
  waist:     [{ op: 'add', kind: 'poly', pts: [[0, 0], [1, 0], [0.68, 0.46], [0.68, 0.54], [1, 1], [0, 1], [0.32, 0.54], [0.32, 0.46]] }],
  gallery:   [{ op: 'add', kind: 'rect', x: 0, y: 0, w: 1, h: 0.34 },
              { op: 'add', kind: 'rect', x: 0.24, y: 0.34, w: 0.52, h: 0.66 }],
  towers:    [{ op: 'add', kind: 'rect', x: 0, y: 0.42, w: 1, h: 0.58 },
              { op: 'add', kind: 'rect', x: 0.05, y: 0, w: 0.24, h: 0.42 },
              { op: 'add', kind: 'rect', x: 0.38, y: 0.14, w: 0.24, h: 0.28 },
              { op: 'add', kind: 'rect', x: 0.71, y: 0.06, w: 0.24, h: 0.36 }],
  keyhole:   [{ op: 'add', kind: 'ellipse', cx: 0.5, cy: 0.30, rx: 0.50, ry: 0.30 },
              { op: 'add', kind: 'rect', x: 0.30, y: 0.28, w: 0.40, h: 0.72 }],
  ring:      [{ op: 'add', kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.50, ry: 0.50 },
              { op: 'sub', kind: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.20, ry: 0.20 }],
  yard:      [{ op: 'add', kind: 'rect', x: 0, y: 0, w: 1, h: 1 },
              { op: 'sub', kind: 'rect', x: 0.28, y: 0.34, w: 0.44, h: 0.32 }],
  stairwell: [{ op: 'add', kind: 'poly', pts: [[0, 0], [0.34, 0], [0.34, 0.30], [0.66, 0.30], [0.66, 0.60], [1, 0.60], [1, 1], [0, 1]] }],
  underpass: [{ op: 'add', kind: 'rect', x: 0, y: 0, w: 1, h: 0.44 },
              { op: 'add', kind: 'rect', x: 0, y: 0.56, w: 1, h: 0.44 },
              { op: 'add', kind: 'rect', x: 0.58, y: 0.44, w: 0.26, h: 0.12 }],
  chevron:   [{ op: 'add', kind: 'poly', pts: [[0, 0], [1, 0], [1, 0.34], [0.50, 1], [0, 0.34]] }],
};
/* the shipped string names, pointed at their replacements */
const LEGACY = { circle: 'rotunda', hourglass: 'waist', tee: 'gallery', skyline: 'towers',
  donut: 'ring', diamond: 'chevron', arch: 'keyhole', ell: 'stairwell', cross: 'yard' };
const maskOf = (shape) => (Array.isArray(shape) ? shape
  : PRESETS[shape] || PRESETS[LEGACY[shape]] || PRESETS.rect);

function rasterise(prims) {
  const inside = new Uint8Array(GW * GH);
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const u = (x + 0.5) / GW, v = (y + 0.5) / GH;
      let on = false;
      for (const p of prims) { if (HIT[p.kind] && HIT[p.kind](p, u, v)) on = p.op !== 'sub'; }
      inside[y * GW + x] = on ? 1 : 0;
    }
  }
  return inside;
}

/* ── the board build, mirroring buildLevel() ── */
function buildBoard(L) {
  const inside = rasterise(maskOf(L.shape));
  const grid = new Uint8Array(GW * GH);
  for (let i = 0; i < GW * GH; i++) if (!inside[i]) grid[i] = WALL;

  /* THE STARTING RING. A cell is painted when it is inside the shape and something outside
     it (or off the board) lies within Chebyshev distance BORDER. On the plain rectangle this
     reproduces the old 2-cell border exactly; on a donut it also lays a ring around the hole,
     which is what gives that board a second frontier to work from. */
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      if (!inside[i]) continue;
      let edge = false;
      for (let dy = -BORDER; dy <= BORDER && !edge; dy++) {
        for (let dx = -BORDER; dx <= BORDER && !edge; dx++) {
          const ax = x + dx, ay = y + dy;
          if (ax < 0 || ay < 0 || ax >= GW || ay >= GH || !inside[ay * GW + ax]) edge = true;
        }
      }
      if (edge) grid[i] = CLAIMED;
    }
  }

  const kindAt = new Uint8Array(GW * GH);
  const KIND_ID = { pipe: 1, drain: 1, ac: 2, window: 3, scaffold: 4 };
  const fixtures = [];
  for (const w of (L.walls || [])) {
    const [wx, wy, ww, wh, kind] = w;
    const kid = KIND_ID[kind] || 1;
    let placed = 0, total = 0;
    for (let y = Math.max(BORDER, wy); y < Math.min(GH - BORDER, wy + wh); y++) {
      for (let x = Math.max(BORDER, wx); x < Math.min(GW - BORDER, wx + ww); x++) {
        total++;
        const i = y * GW + x;
        if (grid[i] !== EMPTY) continue;
        kindAt[i] = kid; placed++;
        grid[i] = kid === 4 ? CLAIMED : WALL;
      }
    }
    fixtures.push({ w, placed, total });
  }
  let interior = 0;
  for (let i = 0; i < GW * GH; i++) if (grid[i] === EMPTY) interior++;
  return { grid, inside, kindAt, interior, fixtures };
}

/* ── graph helpers ── */
function componentsOf(grid, val) {
  const N = GW * GH, comp = new Int32Array(N).fill(-1), st = new Int32Array(N);
  const sizes = []; let id = 0;
  for (let i0 = 0; i0 < N; i0++) {
    if (grid[i0] !== val || comp[i0] >= 0) continue;
    let sp = 0; st[sp++] = i0; comp[i0] = id; let n = 0;
    while (sp) {
      const i = st[--sp]; n++;
      const x = i % GW, y = (i / GW) | 0;
      if (x + 1 < GW && grid[i + 1] === val && comp[i + 1] < 0) { comp[i + 1] = id; st[sp++] = i + 1; }
      if (x > 0 && grid[i - 1] === val && comp[i - 1] < 0) { comp[i - 1] = id; st[sp++] = i - 1; }
      if (y + 1 < GH && grid[i + GW] === val && comp[i + GW] < 0) { comp[i + GW] = id; st[sp++] = i + GW; }
      if (y > 0 && grid[i - GW] === val && comp[i - GW] < 0) { comp[i - GW] = id; st[sp++] = i - GW; }
    }
    sizes.push(n); id++;
  }
  return { comp, sizes, count: id };
}

/* the seal, against the worst placement of k seeders */
function applySeal(grid, k) {
  const { comp, sizes } = componentsOf(grid, EMPTY);
  const keep = new Set(sizes.map((n, i) => [n, i]).sort((a, b) => b[0] - a[0])
    .slice(0, Math.max(1, k)).map((p) => p[1]));
  let gained = 0;
  for (let i = 0; i < GW * GH; i++) {
    if (grid[i] === TRAIL) { grid[i] = CLAIMED; gained++; }
    else if (grid[i] === EMPTY && !keep.has(comp[i])) { grid[i] = CLAIMED; gained++; }
  }
  return gained;
}

/* every legal straight cut, plus 2-segment L cuts, from the current frontier */
function* candidates(grid, includeL) {
  const starts = [];
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      if (grid[y * GW + x] !== CLAIMED) continue;
      for (const [dx, dy] of DIRS4) {
        const ax = x + dx, ay = y + dy;
        if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
        if (grid[ay * GW + ax] === EMPTY) starts.push([x, y, dx, dy]);
      }
    }
  }
  for (const [sx, sy, dx, dy] of starts) {
    const path = []; let cx = sx + dx, cy = sy + dy;
    while (cx >= 0 && cy >= 0 && cx < GW && cy < GH && grid[cy * GW + cx] === EMPTY) {
      path.push(cy * GW + cx); cx += dx; cy += dy;
    }
    if (!path.length) continue;
    yield path;
    if (!includeL) continue;
    for (const [px, py] of (dx ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]])) {
      for (let n = 2; n <= path.length; n += 3) {
        const hx = sx + dx * n, hy = sy + dy * n;
        const arm = []; let ax = hx + px, ay = hy + py;
        while (ax >= 0 && ay >= 0 && ax < GW && ay < GH && grid[ay * GW + ax] === EMPTY) {
          arm.push(ay * GW + ax); ax += px; ay += py;
        }
        if (arm.length) yield path.slice(0, n).concat(arm);
      }
    }
  }
}

/* CONSTRUCTIVE PROOF: greedily play the board against the worst-case seeders. */
function solve(grid0, interior, target, k, maxSteps = 16) {
  const grid = Uint8Array.from(grid0);
  let claimed = 0, drawn = 0; const steps = [];
  for (let s = 0; s < maxSteps; s++) {
    let best = null;
    for (const path of candidates(grid, true)) {
      const g = Uint8Array.from(grid);
      for (const i of path) g[i] = TRAIL;
      const gain = applySeal(g, k);
      if (!best || gain > best.gain) best = { g, gain, len: path.length };
    }
    if (!best || !best.gain) break;
    grid.set(best.g); claimed += best.gain; drawn += best.len;
    steps.push({ len: best.len, gain: best.gain, pct: (claimed / interior) * 100 });
    if ((claimed / interior) * 100 >= target) break;
  }
  return { pct: (claimed / interior) * 100, steps, drawn, seconds: drawn / SPEED_CUT };
}

/* ── placement helpers, mirroring buildLevel() ── */
function freeCell(grid, x, y) {
  const cx = Math.max(BORDER, Math.min(GW - BORDER - 1, Math.round(x)));
  const cy = Math.max(BORDER, Math.min(GH - BORDER - 1, Math.round(y)));
  if (grid[cy * GW + cx] === EMPTY) return { x: cx, y: cy, ok: true, r: 0 };
  for (let r = 1; r <= 8; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const ax = cx + dx, ay = cy + dy;
        if (ax < BORDER || ay < BORDER || ax >= GW - BORDER || ay >= GH - BORDER) continue;
        if (grid[ay * GW + ax] === EMPTY) return { x: ax, y: ay, ok: true, r };
      }
    }
  }
  return { x: cx, y: cy, ok: false, r: 99 };
}
function findSpawn(grid) {
  let best = null, bd = Infinity;
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      if (grid[i] !== CLAIMED) continue;
      let touches = false;
      for (const [dx, dy] of DIRS4) {
        const ax = x + dx, ay = y + dy;
        if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
        if (grid[ay * GW + ax] === EMPTY) { touches = true; break; }
      }
      if (!touches) continue;
      const d = (x - GW / 2) ** 2 + y * y * 2.2;
      if (d < bd) { bd = d; best = { x, y }; }
    }
  }
  return best;
}
function dogEdgeCell(edge, at) {
  if (edge === 'top') return { x: Math.round(BORDER + at * (GW - BORDER * 2 - 1)), y: BORDER - 1 };
  if (edge === 'bottom') return { x: Math.round(BORDER + at * (GW - BORDER * 2 - 1)), y: GH - BORDER };
  if (edge === 'left') return { x: BORDER - 1, y: Math.round(BORDER + at * (GH - BORDER * 2 - 1)) };
  return { x: GW - BORDER, y: Math.round(BORDER + at * (GH - BORDER * 2 - 1)) };
}

/* ── the checks ── */
function checkLevel(L, n, out) {
  const b = buildBoard(L);
  const crew = L.crew || (L.blots || []).map((c) => ({ t: 'drone', ...c }));
  const seeders = crew.filter((c) => (VERB_SEEDS[c.verb || DEFAULT_VERB[c.t || 'drone']] || 'body') !== 'none').length;
  const F = (m) => out.push({ lvl: n, sev: 'FAIL', m });
  const W = (m) => out.push({ lvl: n, sev: 'warn', m });

  /* S1  the board is big enough to be a board */
  if (b.interior < LIMITS.minInterior) F(`interior ${b.interior} < ${LIMITS.minInterior} playable cells`);

  /* S2  every open region has a painted edge to start a line from */
  const open = componentsOf(b.grid, EMPTY);
  const anchored = new Set();
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      if (b.grid[i] !== EMPTY) continue;
      for (const [dx, dy] of DIRS4) {
        const ax = x + dx, ay = y + dy;
        if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
        if (b.grid[ay * GW + ax] === CLAIMED) { anchored.add(open.comp[i]); break; }
      }
    }
  }
  for (let c = 0; c < open.count; c++) {
    if (!anchored.has(c)) F(`open region of ${open.sizes[c]} cells has no painted edge — unreachable, and it stays in the denominator`);
  }

  /* S3  a lobe with no seeder in it pays out for the first nibble anywhere on the board.
         The ring is BORDER thick on each side, so any neck of <= 2*BORDER cells is SEALED
         by the starting ring and the shape ships pre-split. */
  if (open.count > Math.max(1, seeders)) {
    F(`${open.count} separate open regions but ${seeders} seeding ${seeders === 1 ? 'enemy' : 'enemies'} — `
      + `${open.count - seeders} region(s) are handed over on the first seal (sizes ${open.sizes.join('+')})`);
  }

  /* S4  a dog laps ONE painted frontier. A shape with a hole has two, and the dog can never
         cross between them, so half the board is unguarded and its bark never resolves. */
  const rings = componentsOf(b.grid, CLAIMED);
  if (rings.count > 1 && crew.some((c) => c.t === 'dog')) {
    W(`${rings.count} disjoint painted frontiers (${rings.sizes.join('/')}) with a dog on the board — it can only ever lap one`);
  }

  /* S5  the writer starts on painted ground next to something to paint */
  const sp = findSpawn(b.grid);
  if (!sp) F('no painted cell touches open ground — the writer cannot start');

  /* S6  a dog is authored by EDGE, which is a rectangle idea. On a shape the edge cell can be
         solid wall, and a dog with no walkable neighbour never takes a step for the whole level. */
  for (const c of crew) {
    if (c.t !== 'dog') continue;
    const d = dogEdgeCell(c.edge, c.at);
    const v = b.grid[d.y * GW + d.x];
    let nbr = 0;
    for (const [dx, dy] of DIRS4) {
      const ax = d.x + dx, ay = d.y + dy;
      if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
      if (b.grid[ay * GW + ax] === CLAIMED) nbr++;
    }
    if (v !== CLAIMED) F(`dog edge='${c.edge}' at=${c.at} spawns on ${v === WALL ? 'WALL' : 'open ground'} at (${d.x},${d.y}) — frozen for the whole level`);
    else if (!nbr) F(`dog edge='${c.edge}' at=${c.at} has no walkable neighbour — frozen`);
  }

  /* S7  fx/fy are fractions of the RECTANGLE. On a shape they can land in the wall; freeCell
         then walks up to 8 cells looking for open ground, or gives up and returns the wall. */
  for (const c of crew) {
    if (c.t !== 'drone') continue;
    const r = freeCell(b.grid, BORDER + c.fx * (GW - BORDER * 2), BORDER + c.fy * (GH - BORDER * 2));
    if (!r.ok) F(`drone fx=${c.fx} fy=${c.fy} has no open cell within 8 — it spawns inside the wall, seeds nothing, and vibrates there`);
    else if (r.r > LIMITS.maxDisplace) W(`drone fx=${c.fx} fy=${c.fy} displaced ${r.r} cells to (${r.x},${r.y})`);
  }
  for (const pk of (L.pickups || [])) {
    const r = freeCell(b.grid, BORDER + pk.fx * (GW - BORDER * 2), BORDER + pk.fy * (GH - BORDER * 2));
    if (!r.ok) F(`pickup '${pk.kind}' fx=${pk.fx} fy=${pk.fy} lands in the wall — uncollectable`);
    else if (r.r > LIMITS.maxDisplace) W(`pickup '${pk.kind}' displaced ${r.r} cells to (${r.x},${r.y}) — the authored position is gone`);
  }

  /* S8  fixtures are authored in absolute cells and clipped only to BORDER. On a shape a rect
         can land entirely outside and place nothing while still being DRAWN over the sky. */
  for (const f of b.fixtures) {
    const [wx, wy, ww, wh, kind] = f.w;
    if (!f.total) continue;
    if (!f.placed) F(`fixture '${kind}' [${wx},${wy},${ww},${wh}] places 0 cells — invisible to the sim, still drawn`);
    else if (f.placed / f.total < 0.6) W(`fixture '${kind}' [${wx},${wy},${ww},${wh}] is only ${Math.round(f.placed / f.total * 100)}% inside the shape`);
  }

  /* S9  WINNABLE, and winnable inside a work budget */
  const g = solve(b.grid, b.interior, L.target, seeders);
  if (g.pct < L.target) {
    F(`target ${L.target}% unreachable: best construction is ${g.pct.toFixed(1)}% after ${g.steps.length} cuts`);
  } else {
    if (g.pct < L.target + LIMITS.minMargin) W(`target ${L.target}% cleared by only ${(g.pct - L.target).toFixed(1)} points`);
    if (g.steps.length > LIMITS.maxCuts) F(`target needs ${g.steps.length} cuts (limit ${LIMITS.maxCuts})`);
    if (g.seconds > LIMITS.maxSeconds) F(`target needs ${g.drawn} cells of line = ${g.seconds.toFixed(1)}s exposed (limit ${LIMITS.maxSeconds}s)`);
  }

  /* S10 a single cut must never already win the level */
  const one = solve(b.grid, b.interior, 101, seeders, 1).pct;
  if (one >= L.target) W(`one cut already pays ${one.toFixed(1)}% >= target ${L.target}%`);

  return { b, g, seeders, open, rings };
}

/* ── cli ── */
const argv = process.argv.slice(2);
const pick = argv.includes('--lvl') ? Number(argv[argv.indexOf('--lvl') + 1]) : null;
const mapOf = argv.includes('--map') ? Number(argv[argv.indexOf('--map') + 1]) : null;
const LEVELS = loadLevels();

if (mapOf) {
  const b = buildBoard(LEVELS[mapOf - 1]);
  const ch = (v) => (v === WALL ? '#' : v === CLAIMED ? '+' : '.');
  console.log(`L${mapOf} ${LEVELS[mapOf - 1].name} — interior ${b.interior}`);
  for (let y = 0; y < GH; y++) {
    let r = ''; for (let x = 0; x < GW; x++) r += ch(b.grid[y * GW + x]);
    console.log(r);
  }
  process.exit(0);
}

const out = [];
const rows = [];
for (let i = 0; i < LEVELS.length; i++) {
  const n = i + 1;
  if (pick && n !== pick) continue;
  const r = checkLevel(LEVELS[i], n, out);
  rows.push([n, LEVELS[i].name, Array.isArray(LEVELS[i].shape) ? 'inline' : (LEGACY[LEVELS[i].shape] || LEVELS[i].shape || 'rect'),
    r.b.interior, LEVELS[i].target, r.seeders, r.g.steps.length, r.g.drawn, r.g.seconds, r.g.pct]);
}

console.log('lvl  name             shape       interior  target  seed  cuts  cells   secs   proven');
for (const [n, name, shape, interior, target, seeders, cuts, drawn, secs, pct] of rows) {
  console.log(String(n).padStart(3), String(name).padEnd(16), String(shape).padEnd(11),
    String(interior).padStart(8), String(target).padStart(7), String(seeders).padStart(5),
    String(cuts).padStart(5), String(drawn).padStart(6), secs.toFixed(1).padStart(6),
    (pct.toFixed(1) + '%').padStart(8));
}
const fails = out.filter((o) => o.sev === 'FAIL');
if (out.length) {
  console.log('');
  for (const o of out) console.log(`  ${o.sev === 'FAIL' ? 'FAIL' : 'warn'}  L${String(o.lvl).padStart(2, '0')}  ${o.m}`);
}
console.log(`\n${fails.length} FAIL, ${out.length - fails.length} warn across ${rows.length} levels`);
process.exit(fails.length ? 1 : 0);
