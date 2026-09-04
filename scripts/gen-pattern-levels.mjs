/**
 * Pattern Level Generator — levels 401–500.
 *
 * Creates NEW levels from designed GEOMETRIC PATTERNS (not screenshot traces):
 * rings, spirals, parquet weave, serpentines, pinwheels, combs, staircases,
 * corner brackets, brick courses, diamonds — the "inspired by our levels but
 * creative" set. Every arrow is LONG (≥ MIN_CELLS cells — no stubs), and each
 * level is made strictly solvable under the full-corridor rule:
 *
 *   pattern paths → designSolvable (orients heads / minimal edits)
 *                 → delete any short piece the solver split off (removal never
 *                   breaks solvability — it only frees space)
 *                 → strict verify (bounds/axis/no-overlap/no-self-cross/
 *                   no-self-block + solve() removes EVERY arrow)
 *
 * Difficulty: each block of 10 levels mixes easy → hard by INTRINSIC solving
 * complexity (orient-solver difficulty score), sized so early blocks are small
 * boards and late blocks big ones. Best-of-K seeds per slot picks the candidate
 * closest to the slot's target score.
 *
 * Usage:  node scripts/gen-pattern-levels.mjs [--dry] [--from 401 --to 500]
 * Output: appends level blocks to lib/arrowLevels.js (before the closing `];`)
 *         via the same block format build-all.mjs uses, then revalidates.
 */
import { readFileSync, writeFileSync, copyFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { solve, getArrowCells, getEscapeDir } from '../lib/arrowLevels.js';
import { designSolvable } from './lib/completion.mjs';
import { difficulty } from './lib/orient-solver.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');

const MIN_CELLS = 3;          // no arrow shorter than this (user: no short arrows)
const SEEDS_PER_SLOT = 6;     // best-of-K candidates per level slot

// ── deterministic RNG ──
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cellCount = (a) => getArrowCells(a).size;

// ─────────────────────────────────────────────────────────────────────────────
// Pattern families. Each returns an array of paths ({points}) on a w×h grid,
// all axis-aligned, cell-disjoint, every path ≥ MIN_CELLS cells. Heads are
// provisional — designSolvable picks final orientations.
// ─────────────────────────────────────────────────────────────────────────────

// Concentric rectangular rings; each ring = 4 side arrows (corners split).
function pRings(w, h, rng, { gap = 2 } = {}) {
  const paths = [];
  for (let k = 0; k + gap < Math.floor(Math.min(w, h) / 2); k += gap) {
    const x0 = k, y0 = k, x1 = w - 1 - k, y1 = h - 1 - k;
    if (x1 - x0 < MIN_CELLS || y1 - y0 < MIN_CELLS) break;
    paths.push({ points: [[x0, y0], [x1 - 1, y0]] });          // top (row y0)
    paths.push({ points: [[x1, y0], [x1, y1 - 1]] });          // right
    paths.push({ points: [[x1, y1], [x0 + 1, y1]] });          // bottom
    paths.push({ points: [[x0, y1], [x0, y0 + 1]] });          // left
  }
  return paths;
}

// One or two interleaved inward spirals — dramatic board-spanning winders.
function pSpiral(w, h, rng, { arms = 1, band = 2 } = {}) {
  const paths = [];
  for (let arm = 0; arm < arms; arm++) {
    const off = arm * band;
    const pts = [];
    let x0 = off, y0 = off, x1 = w - 1 - off, y1 = h - 1 - off;
    let x = x0, y = y0;
    pts.push([x, y]);
    const step = arms * band;
    while (x1 - x0 > step && y1 - y0 > step) {
      x = x1; pts.push([x, y]);                    // →
      y = y1; pts.push([x, y]);                    // ↓
      x = x0 + step; pts.push([x, y]);             // ←
      y = y0 + step; pts.push([x, y]);             // ↑
      x0 += step; y0 += step; x1 -= step; y1 -= step;
      x = x0; y = y0;
      if (pts.length > 60) break;
    }
    if (pts.length >= 2) paths.push({ points: pts });
  }
  return paths;
}

// Parquet weave: b×b blocks alternate horizontal / vertical strips.
function pParquet(w, h, rng, { b = 5 } = {}) {
  const paths = [];
  for (let by = 0; by + b <= h; by += b) {
    for (let bx = 0; bx + b <= w; bx += b) {
      const horiz = ((bx / b) + (by / b)) % 2 === 0;
      for (let i = 0; i < b; i++) {
        if (horiz) paths.push({ points: [[bx, by + i], [bx + b - 1, by + i]] });
        else paths.push({ points: [[bx + i, by], [bx + i, by + b - 1]] });
      }
    }
  }
  return paths;
}

// Serpentine snakes: each covers `rows` rows, sweeping right then left.
function pSerpent(w, h, rng, { rows = 2, margin = 1 } = {}) {
  const paths = [];
  for (let y = margin; y + rows <= h - margin; y += rows + 1) {
    const pts = [];
    let dir = (paths.length % 2 === 0) ? 1 : -1;
    for (let r = 0; r < rows; r++) {
      const yy = y + r;
      const [xa, xb] = dir === 1 ? [margin, w - 1 - margin] : [w - 1 - margin, margin];
      if (r === 0) pts.push([xa, yy]);
      pts.push([xb, yy]);
      if (r < rows - 1) pts.push([xb, yy + 1]);
      dir = -dir;
    }
    paths.push({ points: pts });
  }
  return paths;
}

// Pinwheel: 4 rotationally-symmetric L-arms at several radii around the center.
function pPinwheel(w, h, rng, { step = 3 } = {}) {
  const paths = [];
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
  for (let r = 2; r < Math.min(cx, cy) - 1; r += step) {
    const arm = Math.max(MIN_CELLS, r);
    // four rotations of an L: out along an axis then turn 90°
    paths.push({ points: [[cx - 1, cy - r], [cx - 1 + arm, cy - r]] });
    paths.push({ points: [[cx + r, cy - 1], [cx + r, cy - 1 + arm]] });
    paths.push({ points: [[cx + 1, cy + r], [cx + 1 - arm, cy + r]] });
    paths.push({ points: [[cx - r, cy + 1], [cx - r, cy + 1 - arm]] });
  }
  return paths.filter(p => p.points.every(([x, y]) => x >= 0 && y >= 0 && x < w && y < h));
}

// Interlocking combs: long vertical teeth alternating from top and bottom.
function pCombs(w, h, rng, { pitch = 2, reach = 0.72 } = {}) {
  const paths = [];
  const len = Math.max(MIN_CELLS, Math.floor(h * reach));
  for (let x = 1; x < w - 1; x += pitch) {
    const fromTop = ((x / pitch) | 0) % 2 === 0;
    if (fromTop) paths.push({ points: [[x, 0], [x, len - 1]] });
    else paths.push({ points: [[x, h - 1], [x, h - len]] });
  }
  return paths;
}

// Parallel staircases: axis-aligned zigzags running diagonally across the board.
function pStairs(w, h, rng, { run = 2, lanes = 3 } = {}) {
  const paths = [];
  const laneGap = Math.floor(Math.min(w, h) / (lanes + 1));
  for (let l = 1; l <= lanes; l++) {
    const off = l * laneGap;
    const pts = [];
    let x = Math.max(0, off - h + 1) ? 0 : 0, y = 0;
    x = 0; y = off;
    if (y >= h) { y = h - 1; x = off - (h - 1); }
    if (x < 0 || x >= w) continue;
    pts.push([x, y]);
    while (x + run < w && y - 1 >= 0) {
      x += run; pts.push([x, y]);
      y -= 1; pts.push([x, y]);
      if (y - 1 < 0 || x + run >= w) break;
    }
    if (pts.length >= 4) paths.push({ points: pts });
  }
  return paths;
}

// Nested corner brackets (⌐ L-shapes) growing from each of the four corners.
function pBrackets(w, h, rng, { gap = 2 } = {}) {
  const paths = [];
  const armW = Math.floor(w / 2) - 1, armH = Math.floor(h / 2) - 1;
  for (let k = 0; k + gap < Math.min(armW, armH); k += gap) {
    const ax = armW - k, ay = armH - k;
    if (ax < MIN_CELLS || ay < MIN_CELLS) break;
    paths.push({ points: [[k, ay + k], [k, k], [ax + k, k]] });                              // TL
    paths.push({ points: [[w - 1 - ax - k, k], [w - 1 - k, k], [w - 1 - k, ay + k]] });      // TR
    paths.push({ points: [[w - 1 - k, h - 1 - ay - k], [w - 1 - k, h - 1 - k], [w - 1 - ax - k, h - 1 - k]] }); // BR
    paths.push({ points: [[ax + k, h - 1 - k], [k, h - 1 - k], [k, h - 1 - ay - k]] });      // BL
  }
  return paths;
}

// Brick courses: long horizontal bars, offset every other row, vertical ties in gaps.
function pBricks(w, h, rng, { len = 7, rowGap = 1 } = {}) {
  const paths = [];
  let course = 0;
  for (let y = 1; y < h - 1; y += 1 + rowGap) {
    const off = (course % 2) * Math.floor(len / 2);
    for (let x = off ? 0 : 1; x + 1 < w - 0; x += len + 1) {
      const x0 = x, x1 = Math.min(w - 1, x + len - 1);
      if (x1 - x0 + 1 >= MIN_CELLS) paths.push({ points: [[x0, y], [x1, y]] });
    }
    course++;
  }
  return paths;
}

// Concentric diamonds: each ring is 4 staircase quarters (axis-aligned zigzags).
function pDiamond(w, h, rng, { step = 3 } = {}) {
  const paths = [];
  const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
  const maxR = Math.min(cx, cy, w - 1 - cx, h - 1 - cy);
  for (let r = 3; r <= maxR - 1; r += step) {
    // quarter: from (cx, cy-r) staircase to (cx+r, cy) etc. — 4 rotations
    const qs = [
      { sx: cx, sy: cy - r, dx: 1, dy: 1 },
      { sx: cx + r, sy: cy, dx: -1, dy: 1 },
      { sx: cx, sy: cy + r, dx: -1, dy: -1 },
      { sx: cx - r, sy: cy, dx: 1, dy: -1 },
    ];
    for (const q of qs) {
      const pts = [[q.sx, q.sy]];
      let x = q.sx, y = q.sy;
      for (let i = 0; i < r - 1; i++) {
        x += q.dx; pts.push([x, y]);
        y += q.dy; pts.push([x, y]);
      }
      if (pts.length >= 3) paths.push({ points: pts });
    }
  }
  return paths;
}

// Lane maze: long straight corridor runs with alternating side stubs of full lane
// length — a readable "circuit board" look built only from long runs.
function pCircuit(w, h, rng, { lane = 3 } = {}) {
  const paths = [];
  for (let y = 1; y + 1 < h - 1; y += lane) {
    const kind = ((y / lane) | 0) % 3;
    if (kind < 2) {
      paths.push({ points: [[1, y], [w - 2, y]] });
      if (y + 1 < h - 1 && kind === 0) paths.push({ points: [[w - 2, y + 1], [1, y + 1]] });
    } else {
      // vertical rungs row
      for (let x = 1; x + 1 < w - 1; x += lane) {
        const y1 = Math.min(h - 2, y + lane - 1);
        if (y1 - y + 1 >= MIN_CELLS) paths.push({ points: [[x, y], [x, y1]] });
      }
    }
  }
  return paths;
}

export const FAMILIES = [
  { name: 'rings',    gen: pRings,    ease: 0.30 },
  { name: 'parquet',  gen: pParquet,  ease: 0.35 },
  { name: 'bricks',   gen: pBricks,   ease: 0.30 },
  { name: 'brackets', gen: pBrackets, ease: 0.45 },
  { name: 'pinwheel', gen: pPinwheel, ease: 0.50 },
  { name: 'diamond',  gen: pDiamond,  ease: 0.55 },
  { name: 'stairs',   gen: pStairs,   ease: 0.50 },
  { name: 'circuit',  gen: pCircuit,  ease: 0.60 },
  { name: 'combs',    gen: pCombs,    ease: 0.70 },
  { name: 'serpent',  gen: pSerpent,  ease: 0.75 },
  { name: 'spiral',   gen: pSpiral,   ease: 0.85 },
];

// ── overlap-safe union of a pattern + optional filler winders in leftover space ──
function dedupe(paths, w, h) {
  const used = new Set();
  const out = [];
  for (const p of paths) {
    const a = { id: 'x', points: p.points };
    let ok = true;
    const cells = [...getArrowCells(a)];
    for (const c of cells) {
      const [x, y] = c.split(',').map(Number);
      if (x < 0 || y < 0 || x >= w || y >= h || used.has(c)) { ok = false; break; }
    }
    if (cells.length < MIN_CELLS) ok = false;
    if (!ok) continue;
    cells.forEach(c => used.add(c));
    out.push(p);
  }
  return { paths: out, used };
}

// long filler winders in the gaps (same style as gen-daily's maze walk, min length enforced)
function fill(paths, used, w, h, rng, amount) {
  const total = w * h;
  const free = (x, y) => x >= 0 && y >= 0 && x < w && y < h && !used.has(`${x},${y}`);
  let misses = 0;
  const out = paths.slice();
  while (used.size / total < amount && misses < total) {
    let sx = Math.floor(rng() * w), sy = Math.floor(rng() * h);
    if (!free(sx, sy)) { misses++; continue; }
    const maxLen = 5 + Math.floor(rng() * 14);
    const pts = [[sx, sy]]; const mine = new Set([`${sx},${sy}`]);
    let cx = sx, cy = sy, dir = null;
    for (let i = 0; i < maxLen; i++) {
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => free(cx + dx, cy + dy) && !mine.has(`${cx + dx},${cy + dy}`));
      if (!opts.length) break;
      const straight = dir && opts.find(([dx, dy]) => dx === dir[0] && dy === dir[1]);
      const pick = (straight && rng() < 0.8) ? straight : opts[Math.floor(rng() * opts.length)];
      cx += pick[0]; cy += pick[1]; pts.push([cx, cy]); mine.add(`${cx},${cy}`); dir = pick;
    }
    if (pts.length < MIN_CELLS) { misses++; continue; }
    // simplify collinear
    const s = [pts[0]];
    for (let j = 1; j < pts.length - 1; j++) {
      const [px, py] = pts[j - 1], [ax, ay] = pts[j], [nx, ny] = pts[j + 1];
      if ((ax - px) !== (nx - ax) || (ay - py) !== (ny - ay)) s.push(pts[j]);
    }
    s.push(pts[pts.length - 1]);
    mine.forEach(c => used.add(c));
    out.push({ points: s });
    misses = 0;
  }
  return out;
}

// ── strict verifier (same invariants as gen-daily + min length) ──
export function verifyStrict(level) {
  const { gridW, gridH, arrows } = level;
  const seen = new Set();
  for (const a of arrows) {
    if (a.points.length < 2) return 'too-short';
    for (let i = 0; i < a.points.length; i++) {
      const [x, y] = a.points[i];
      if (!Number.isInteger(x) || !Number.isInteger(y)) return 'non-int';
      if (x < 0 || y < 0 || x >= gridW || y >= gridH) return 'oob';
      if (i > 0) {
        const [px, py] = a.points[i - 1];
        if ((px === x) === (py === y)) return 'not-axis';
      }
    }
    let pathLen = 0;
    for (let i = 0; i < a.points.length - 1; i++) {
      const [x1, y1] = a.points[i], [x2, y2] = a.points[i + 1];
      pathLen += Math.abs(x2 - x1) + Math.abs(y2 - y1);
    }
    const cells = getArrowCells(a);
    if (cells.size !== pathLen + 1) return 'self-cross';
    if (cells.size < MIN_CELLS) return 'short-arrow';
    for (const c of cells) { if (seen.has(c)) return 'overlap'; seen.add(c); }
    const { dx, dy } = getEscapeDir(a);
    const tip = a.points[a.points.length - 1];
    let bx = tip[0] + dx, by = tip[1] + dy;
    while (bx >= 0 && by >= 0 && bx < gridW && by < gridH) {
      if (cells.has(`${bx},${by}`)) return 'self-block';
      bx += dx; by += dy;
    }
  }
  const copy = arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
  const sol = solve(copy, gridW, gridH, Date.now() + 30000);
  if (!sol) return 'unsolvable';
  if (sol.length !== arrows.length) return 'partial';
  return 'ok';
}

// ── build one candidate level ──
export function buildCandidate(family, w, h, seed, fillAmount) {
  const rng = mulberry32(seed);
  const params = {};
  // gentle per-seed param jitter for variety
  if (family.name === 'rings') params.gap = 2 + Math.floor(rng() * 2);
  if (family.name === 'parquet') params.b = 4 + Math.floor(rng() * 3);
  if (family.name === 'bricks') { params.len = 6 + Math.floor(rng() * 4); params.rowGap = rng() < 0.5 ? 1 : 2; }
  if (family.name === 'serpent') params.rows = 2 + Math.floor(rng() * 2);
  if (family.name === 'spiral') { params.arms = rng() < 0.5 ? 1 : 2; params.band = 2 + Math.floor(rng() * 2); }
  if (family.name === 'pinwheel') params.step = 3 + Math.floor(rng() * 2);
  if (family.name === 'diamond') params.step = 3 + Math.floor(rng() * 2);
  if (family.name === 'combs') params.pitch = 2 + Math.floor(rng() * 2);
  if (family.name === 'stairs') params.lanes = 2 + Math.floor(rng() * 3);
  if (family.name === 'circuit') params.lane = 3 + Math.floor(rng() * 2);

  let paths = family.gen(w, h, rng, params);
  const { paths: clean, used } = dedupe(paths, w, h);
  if (clean.length < 1) return null; // spiral may be a single huge arrow — filler adds the rest
  const withFill = fillAmount > 0 ? fill(clean, used, w, h, rng, fillAmount) : clean;
  if (withFill.length < 4) return null;

  const input = withFill.map((p, i) => ({ id: 't' + i, points: p.points.map(pt => [...pt]) }));
  const r = designSolvable(input, w, h, { saMs: 700 });
  if (!r || !r.arrows || !r.arrows.length) return null;

  // No short arrows: delete any piece the solver shortened/split below MIN_CELLS.
  // (Deleting an arrow can never make a solvable level unsolvable.)
  let arrows = r.arrows.filter(a => cellCount(a) >= MIN_CELLS);
  arrows = arrows.map((a, i) => ({ id: `a${String(i + 1).padStart(2, '0')}`, points: a.points }));
  if (arrows.length < 4) return null;

  const level = { gridW: w, gridH: h, arrows };
  if (verifyStrict(level) !== 'ok') return null;

  const d = difficulty(arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) })), w, h, new Uint8Array(arrows.length));
  let cells = 0; for (const a of arrows) cells += cellCount(a);
  return { level, score: d.score, band: d.band, density: cells / (w * h), kept: arrows.length, total: withFill.length };
}

// ── campaign plan: 10 blocks × 10 slots; sizes grow, each block spans easy→hard ──
// Slot targets within a block (intrinsic difficulty score to aim for):
export const SLOT_TARGETS = [0.15, 0.25, 0.35, 0.40, 0.50, 0.55, 0.62, 0.70, 0.78, 0.88];

function sizeFor(blockIdx, slotIdx, rng) {
  // early blocks small, late blocks large; harder slots slightly bigger + fuller
  const base = 14 + blockIdx * 2;                       // 14 → 32
  const w = base + Math.floor(rng() * 4) + (slotIdx >= 7 ? 2 : 0) + (slotIdx === 9 ? 3 : 0);
  const hh = Math.floor(w * (1.3 + rng() * 0.2));
  return { w, h: hh };
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const fromId = parseInt(args[args.indexOf('--from') + 1]) || 401;
  const toId = parseInt(args[args.indexOf('--to') + 1]) || 500;

  const results = [];
  const famUse = Object.fromEntries(FAMILIES.map(f => [f.name, 0]));

  for (let id = fromId; id <= toId; id++) {
    const i = id - fromId;
    const blockIdx = Math.floor(i / 10), slotIdx = i % 10;
    const target = SLOT_TARGETS[slotIdx];
    const seedBase = id * 7919;
    const rng0 = mulberry32(seedBase);
    const { w, h } = sizeFor(blockIdx, slotIdx, rng0);

    // family choice: rotate for variety, biased toward families whose ease ≈ target
    const ranked = FAMILIES
      .map(f => ({ f, fit: Math.abs(f.ease - target) + famUse[f.name] * 0.05 + rng0() * 0.08 }))
      .sort((a, b) => a.fit - b.fit);

    let best = null, bestErr = 1e9, bestFam = null;
    for (let s = 0; s < SEEDS_PER_SLOT; s++) {
      const fam = ranked[s % Math.min(3, ranked.length)].f;
      // harder slots get filler to raise interlock; easy slots stay pure pattern
      const fillAmt = target >= 0.7 ? 0.72 + 0.8 * (target - 0.7)
        : target >= 0.55 ? 0.5
        : target >= 0.4 ? 0.25 : 0;
      const cand = buildCandidate(fam, w, h, seedBase + s * 131, fillAmt);
      if (!cand) continue;
      const err = Math.abs(cand.score - target);
      if (err < bestErr) { best = cand; bestErr = err; bestFam = fam.name; }
      if (err < 0.06) break;
    }
    if (!best) {
      // fallback: plain serpent (always constructible) at reduced size
      for (let s = 0; s < 10 && !best; s++) {
        best = buildCandidate(FAMILIES.find(f => f.name === 'serpent'), Math.max(12, w - 4), Math.max(16, h - 6), seedBase + 9000 + s, 0);
        bestFam = 'serpent';
      }
    }
    if (!best) { console.error(`L${id}: FAILED to build any candidate`); process.exit(1); }

    famUse[bestFam]++;
    best.level.id = id;
    results.push({ id, fam: bestFam, ...best });
    console.log(`L${id}  ${String(best.level.gridW).padStart(2)}x${String(best.level.gridH).padStart(2)}  ${bestFam.padEnd(8)} arrows ${String(best.kept).padStart(3)}  dens ${(best.density * 100).toFixed(0).padStart(2)}%  score ${best.score.toFixed(2)} (${best.band})  target ${target}`);
  }

  // summary
  const bands = {};
  results.forEach(r => { bands[r.band] = (bands[r.band] || 0) + 1; });
  console.log('\nbands:', JSON.stringify(bands), '\nfamilies:', JSON.stringify(famUse));

  if (dry) { console.log('\n--dry: not writing.'); return; }

  // append blocks to lib/arrowLevels.js before the closing `];` of LEVELS
  copyFileSync(LEVELS_FILE, LEVELS_FILE + '.bak');
  let src = readFileSync(LEVELS_FILE, 'utf8');
  const marker = src.lastIndexOf('\n];');
  if (marker < 0) { console.error('LEVELS closing `];` not found'); process.exit(1); }
  const blocks = results.map(r => {
    const arrows = r.level.arrows.map(a => `    { id: '${a.id}', points: [${a.points.map(p => `[${p[0]},${p[1]}]`).join(', ')}] },`).join('\n');
    return `  // ── Level ${r.id} — ${r.level.gridW}×${r.level.gridH}, ${r.level.arrows.length} arrows (pattern: ${r.fam}) ──\n  { id: ${r.id}, gridW: ${r.level.gridW}, gridH: ${r.level.gridH}, arrows: [\n${arrows}\n  ]},`;
  }).join('\n');
  src = src.slice(0, marker) + '\n' + blocks + src.slice(marker);
  writeFileSync(LEVELS_FILE, src);
  console.log(`\nwrote ${results.length} levels ${fromId}–${toId} → lib/arrowLevels.js (backup .bak)`);
}

// Run only when invoked directly (this module is also imported by gen-reserve-levels.mjs).
import { pathToFileURL } from 'url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
