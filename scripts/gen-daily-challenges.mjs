/**
 * Daily Challenge Generator — June 2026 → December 2026
 *
 * Produces BIG, DENSE, varied, *guaranteed-solvable* Arrow-Escape levels that
 * pack the board nearly wall-to-wall (like the reference "Kabus" screenshot).
 *
 * ── Solvability guarantee (reverse construction) ──
 *   Arrows are placed one at a time. When we place an arrow we require its
 *   escape ray (tip → grid edge) to be clear of all PREVIOUSLY placed arrows.
 *   The removal order = reverse of placement order: each arrow, at the moment
 *   it is removed, only has earlier-placed arrows left on the board, and its
 *   ray is clear of those by construction. Removing arrows only frees cells,
 *   so this is always a full solution. Every level is also re-checked with the
 *   real solver from arrowLevels.js.
 *
 * ── Density (no more emptiness) ──
 *   "Tip-first" placement: pick a free cell as the TIP, pick an escape
 *   direction whose ray to the edge is currently clear, then grow the body
 *   backward into free cells. Escape corridors get filled by later-placed
 *   (earlier-removed) arrows, so the board can pack to ~90%. We keep placing
 *   arrows — shrinking them as the board fills — until almost nothing fits.
 *
 * ── Variety ──
 *   Escape directions are balanced globally (no walls of identical arrows) and
 *   body shapes vary by theme. Arrows are finally stored escapable-first so the
 *   in-app greedy solver / hint stays fast even on the huge boards.
 *
 * Output: lib/dailyChallengeData.js
 * Run:    node scripts/gen-daily-challenges.mjs
 */

import { writeFileSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { solve, getArrowCells, getEscapeDir } from '../lib/arrowLevels.js';
import { designSolvable } from './lib/completion.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Seeded PRNG ───
function mulberry32(seed) {
  let t = seed >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function dateHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const DIRS = [
  { dx: 1, dy: 0 },   // 0 right
  { dx: -1, dy: 0 },  // 1 left
  { dx: 0, dy: 1 },   // 2 down
  { dx: 0, dy: -1 },  // 3 up
];
function dirIndex(dx, dy) {
  if (dy === 0) return dx > 0 ? 0 : 1;
  return dy > 0 ? 2 : 3;
}

// ─── Difficulty tiers ───
// BIG boards so we can fit a high arrow count (avg ≥250/day) WITHOUT cramming:
// targetDensity ~0.55 (not "very dense"), and arrows are long (min 3 cells, no
// 1-cell stubs). arrows ≈ density × cells / avgLen, hence the large grids.
// Daily boards are intentionally HUGE — 5×–10× a normal level (L82 = 23×24 = 552 cells,
// 63 arrows). At density 0.6 these pack ~315 (Easy, ≈5× L82) up to ~660 (Kabus, ≈10×) arrows.
// dens = raw maze fill target; designSolvable then trims it ~15pts to a solvable board
// (e.g. raw 0.82 → ~66% filled, matching original L80). Higher tiers pack a bit denser.
// BOLD + AIRY: bigger cells (≈20-24px → thick lines) AND lower density (wide empty lanes between
// arrows). Two knobs moved together = "more grid gap + more thickness at once". The earlier
// "chunky/touching" look came from packing big cells DENSELY (~67%); at ~52% the same big cells read
// as bold wires with clear lanes. A bigger grid (44×54) gives fine THIN lines (too thin); these
// moderate grids fit the screen whole while letting each wire be thick and well-separated.
// BIG CELLS (small grid) + LOW density. Big cells (~24-28px) make the proportional 22% stroke read
// as a clean bold line (not fat), give the arrowheads room to look big, and make the gaps between
// arrows wide. Low density (~45%) adds even more lane. This is the originals' look (cf. L8). The
// cost is fewer arrows/day — bold+clean+big-heads needs big cells, which a screen can only fit so
// many of. Do NOT enlarge the grid to add arrows without re-checking thickness/heads/gaps.
const TIERS = {
  E:  { label: 'Easy',      gridW: 26, gridH: 32, dens: 0.52 },
  M:  { label: 'Medium',    gridW: 28, gridH: 34, dens: 0.52 },
  H:  { label: 'Hard',      gridW: 30, gridH: 36, dens: 0.54 },
  VH: { label: 'Very Hard', gridW: 32, gridH: 38, dens: 0.54 },
  K:  { label: 'Kabus',     gridW: 34, gridH: 40, dens: 0.56 },
};

// Hard-leaning fortnightly rhythm — most days are Hard / Very-Hard / Kabus,
// with just one Medium and one Easy breather per 14 days. (~86% H+VH+K.)
const CYCLE = ['H', 'VH', 'K', 'H', 'M', 'VH', 'H', 'K', 'VH', 'H', 'E', 'VH', 'H', 'K'];

// Body-shape themes (escape directions are balanced separately). Lengths are
// LONG — winding multi-segment arrows like the reference, not short stubs.
// longChance = fraction of arrows that are long winders; longMax = extra length range.
const THEMES = {
  organic: { longChance: 0.12, longMax: 24 },
  long:    { longChance: 0.24, longMax: 46 },  // dramatic board-spanning winders
  snake:   { longChance: 0.16, longMax: 32 },
  mixed:   { longChance: 0.18, longMax: 38 },
};
const THEME_KEYS = Object.keys(THEMES);

// Clear escape directions for a tip cell: rays to the edge free of `used`.
// Returns array of { di, len } (len = cells to the edge).
function clearDirs(tx, ty, gridW, gridH, used) {
  const cand = [];
  for (let di = 0; di < 4; di++) {
    const d = DIRS[di];
    let ex = tx + d.dx, ey = ty + d.dy, len = 0, clear = true;
    while (ex >= 0 && ey >= 0 && ex < gridW && ey < gridH) {
      if (used.has(`${ex},${ey}`)) { clear = false; break; }
      ex += d.dx; ey += d.dy; len++;
    }
    if (clear) cand.push({ di, len });
  }
  return cand;
}

// ─── Tip-first arrow builder ───
// Grows the body BACKWARD from a chosen tip so the final forward segment points
// along the (verified-clear) escape direction. Maintains the reverse-construction
// invariant + the skill's rules (no self-cross, no self-block).
// `minFirst` = minimum length of the escape segment → keeps arrows long (no stubs).
function buildArrowAt(tx, ty, gridW, gridH, used, minFirst, maxLen, maxBends, dirCount, rng) {
  const cand = clearDirs(tx, ty, gridW, gridH, used);
  if (cand.length === 0) return null;
  // strong global balance: least-used escape direction wins, tiny random tie-break.
  cand.sort((a, b) => (dirCount[a.di] - dirCount[b.di]) * 4 + (rng() - 0.5));

  for (const { di } of cand) {
    const d = DIRS[di];
    const body = new Set([`${tx},${ty}`]);
    const back = [[tx, ty]];
    let cx = tx, cy = ty;
    let seg = { dx: -d.dx, dy: -d.dy };
    const segCount = 1 + Math.floor(rng() * (maxBends + 1));
    let firstAdv = 0, ok = true;

    for (let s = 0; s < segCount; s++) {
      const lo = s === 0 ? minFirst : 1;
      const want = lo + Math.floor(rng() * (maxLen - lo + 1));
      let adv = 0;
      for (let i = 0; i < want; i++) {
        const nx = cx + seg.dx, ny = cy + seg.dy;
        if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) break;
        const key = `${nx},${ny}`;
        if (used.has(key) || body.has(key)) break;
        cx = nx; cy = ny; body.add(key); adv++;
      }
      if (s === 0) firstAdv = adv;
      if (adv > 0) back.push([cx, cy]);
      if (adv === 0) break;
      if (seg.dx !== 0) seg = { dx: 0, dy: rng() < 0.5 ? 1 : -1 };
      else seg = { dx: rng() < 0.5 ? 1 : -1, dy: 0 };
    }
    if (firstAdv < minFirst || back.length < 2) continue;

    // Self-block guard (skill rule #3): the escape ray must NOT cross this arrow's
    // own body — canArrowEscape ignores self-cells, so such arrows render invalid.
    let bx = tx + d.dx, by = ty + d.dy, selfBlock = false;
    while (bx >= 0 && by >= 0 && bx < gridW && by < gridH) {
      if (body.has(`${bx},${by}`)) { selfBlock = true; break; }
      bx += d.dx; by += d.dy;
    }
    if (selfBlock) continue;

    return { points: back.slice().reverse(), cells: body, dirIdx: di };
  }
  return null;
}

// ─── Dense maze of long winding arrows (like the traced reference levels) ───
// Pack the grid with self-avoiding random walks: mostly medium, occasionally a long
// winder that snakes across the board. This produces the dense, varied, maze-like look
// of the original levels (not sparse scattered stubs). Cells are disjoint (walk avoids
// `used` + its own path) → no overlaps, no self-cross.
function genMaze(gridW, gridH, rng, density, longChance, longMax) {
  const used = new Set(); const arrows = []; const total = gridW * gridH;
  const free = (x, y) => x >= 0 && y >= 0 && x < gridW && y < gridH && !used.has(`${x},${y}`);
  let misses = 0;
  while (used.size / total < density && misses < total * 2) {
    let sx, sy, tries = 0;
    do { sx = Math.floor(rng() * gridW); sy = Math.floor(rng() * gridH); tries++; } while (used.has(`${sx},${sy}`) && tries < 60);
    if (used.has(`${sx},${sy}`)) { misses++; continue; }
    const maxLen = rng() < longChance ? 14 + Math.floor(rng() * longMax) : 5 + Math.floor(rng() * 9);
    const pts = [[sx, sy]]; used.add(`${sx},${sy}`); let cx = sx, cy = sy, dir = null;
    for (let i = 0; i < maxLen; i++) {
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => free(cx + dx, cy + dy));
      if (!opts.length) break;
      const straight = dir && opts.find(([dx, dy]) => dx === dir[0] && dy === dir[1]);
      // strong straight bias → long clean runs like the original levels (not jittery wandering)
      const pick = (straight && rng() < 0.85) ? straight : opts[Math.floor(rng() * opts.length)];
      cx += pick[0]; cy += pick[1]; pts.push([cx, cy]); used.add(`${cx},${cy}`); dir = pick;
    }
    if (pts.length < 2) { misses++; continue; }
    const s = [pts[0]];
    for (let j = 1; j < pts.length - 1; j++) { const [px, py] = pts[j - 1], [ax, ay] = pts[j], [nx, ny] = pts[j + 1]; if ((ax - px) !== (nx - ax) || (ay - py) !== (ny - ay)) s.push(pts[j]); }
    s.push(pts[pts.length - 1]);
    arrows.push({ id: 't' + arrows.length, points: s }); misses = 0;
  }
  return arrows;
}

// ─── Build one big level: dense maze → designSolvable (orient + split to make it
// strictly full-corridor solvable while keeping density, exactly like the traced levels) ───
function buildLevel(gridW, gridH, theme, targetDens, rng) {
  const t = THEMES[theme];
  const maze = genMaze(gridW, gridH, rng, targetDens, t.longChance, t.longMax);
  const r = designSolvable(maze, gridW, gridH, { saMs: 500 });
  const arrows = r.arrows.map((a, i) => ({ id: `d${String(i + 1).padStart(2, '0')}`, points: a.points }));
  let cells = 0; for (const a of arrows) cells += getArrowCells(a).size;
  return { gridW, gridH, arrows, density: cells / (gridW * gridH) };
}

// ─── Verify: bounds, axis-aligned, no overlap, fully solvable ───
function verifyLevel(level) {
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
        if ((px === x) === (py === y)) return 'not-axis'; // exactly one axis changes
      }
    }
    // Self-cross: the path must never revisit a cell (count ordered cells vs unique).
    let pathLen = 0;
    for (let i = 0; i < a.points.length - 1; i++) {
      const [x1, y1] = a.points[i], [x2, y2] = a.points[i + 1];
      pathLen += Math.abs(x2 - x1) + Math.abs(y2 - y1);
    }
    if (getArrowCells(a).size !== pathLen + 1) return 'self-cross';
    for (const c of getArrowCells(a)) {
      if (seen.has(c)) return 'overlap';
      seen.add(c);
    }
    // Self-block: escape ray must not pass through the arrow's own cells.
    const cells = getArrowCells(a);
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

// Stats helper: average cells/arrow + % of "short" arrows (≤2 cells).
function levelStats(level) {
  let cells = 0, shortN = 0;
  for (const a of level.arrows) {
    const n = getArrowCells(a).size;
    cells += n;
    if (n <= 2) shortN++;
  }
  return { avgLen: cells / level.arrows.length, shortPct: shortN / level.arrows.length };
}

// ─── Date helpers ───
function pad(n) { return String(n).padStart(2, '0'); }
function* dateRange(sy, sm, sd, ey, em, ed) {
  let y = sy, m = sm, d = sd;
  while (true) {
    yield `${y}-${pad(m)}-${pad(d)}`;
    if (y === ey && m === em && d === ed) break;
    const dim = new Date(y, m, 0).getDate();
    d++;
    if (d > dim) { d = 1; m++; if (m > 12) { m = 1; y++; } }
  }
}

// ─── Generate everything ───
const out = {};
const summary = {};
const densBy = {};
let dayIndex = 0, totalArrows = 0, failures = 0;
const t0 = Date.now();

// Optional: generate a single month, e.g. `--month 6` for June only (others preserved).
const onlyMonth = process.argv.includes('--month') ? parseInt(process.argv[process.argv.indexOf('--month') + 1]) : null;
const lastDay = onlyMonth ? new Date(2026, onlyMonth, 0).getDate() : 31;
const RANGE = onlyMonth ? [2026, onlyMonth, 1, 2026, onlyMonth, lastDay] : [2026, 6, 1, 2026, 12, 31];

for (const dateStr of dateRange(...RANGE)) {
  const tierKey = CYCLE[dayIndex % CYCLE.length];
  const tier = TIERS[tierKey];
  const baseHash = dateHash(dateStr);
  const theme = THEME_KEYS[baseHash % THEME_KEYS.length];

  let best = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const rng = mulberry32(baseHash + attempt * 7919);
    const level = buildLevel(tier.gridW, tier.gridH, theme, tier.dens, rng);
    if (verifyLevel(level) !== 'ok') continue;
    if (!best || level.arrows.length > best.arrows.length) best = level;
    if (best.arrows.length >= 300) break;
  }

  if (!best) {
    failures++;
    console.error(`✗ ${dateStr} [${tierKey}/${theme}] FAILED`);
    dayIndex++;
    continue;
  }

  const st = levelStats(best);
  out[dateStr] = { gridW: best.gridW, gridH: best.gridH, arrows: best.arrows };
  summary[tierKey] = (summary[tierKey] || 0) + 1;
  densBy[tierKey] = densBy[tierKey] || { dens: [], n: [], avgLen: [], shortPct: [] };
  densBy[tierKey].dens.push(best.density);
  densBy[tierKey].n.push(best.arrows.length);
  densBy[tierKey].avgLen.push(st.avgLen);
  densBy[tierKey].shortPct.push(st.shortPct);
  totalArrows += best.arrows.length;
  dayIndex++;
}

const dates = Object.keys(out);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log(`\nGenerated ${dates.length} levels (${failures} failures) in ${((Date.now() - t0) / 1000).toFixed(0)}s.`);
console.log('Tier distribution:', summary);
for (const k of ['E', 'M', 'H', 'VH', 'K']) {
  if (!densBy[k]) continue;
  const b = densBy[k];
  console.log(`  ${k.padEnd(2)} ${TIERS[k].gridW}x${TIERS[k].gridH}  arrows ${mean(b.n).toFixed(0)}  density ${(mean(b.dens) * 100).toFixed(0)}%  avgLen ${mean(b.avgLen).toFixed(1)}  short ${(mean(b.shortPct) * 100).toFixed(0)}%`);
}
console.log('Total arrows:', totalArrows, '| AVG/day:', (totalArrows / dates.length).toFixed(0));

// ─── Emit: per-month JSON in public/daily/ (lazy-loaded) + tiny bundled index ───
// The boards are huge (avg ~260 arrows/day, ~2 MB total), so they are NOT bundled.
// The app fetches one month file on demand; only the list of dates ships in JS.
const publicDir = join(__dirname, '..', 'public', 'daily');
mkdirSync(publicDir, { recursive: true });

const byMonth = {};
for (const d of dates) {
  const m = d.slice(0, 7);
  (byMonth[m] = byMonth[m] || {})[d] = out[d];
}
let jsonBytes = 0;
for (const m of Object.keys(byMonth)) {
  const p = join(publicDir, `${m}.json`);
  const txt = JSON.stringify(byMonth[m]);
  writeFileSync(p, txt);
  jsonBytes += txt.length;
}
console.log(`Wrote ${Object.keys(byMonth).length} month files to public/daily/ (${(jsonBytes / 1024).toFixed(0)} KB total)`);

// Tiny index module: ALL dates across every month file present in public/daily/ (so a
// single-month regen keeps the other months' dates intact).
const { readdirSync, readFileSync: rf } = await import('fs');
const allDates = [];
for (const f of readdirSync(publicDir).filter(f => /^\d{4}-\d{2}\.json$/.test(f)).sort()) {
  for (const d of Object.keys(JSON.parse(rf(join(publicDir, f), 'utf8')))) allDates.push(d);
}
allDates.sort();
let idx = '/**\n * Daily Challenge index — list of dates that have a challenge.\n';
idx += ' * AUTO-GENERATED by scripts/gen-daily-challenges.mjs — do not edit by hand.\n';
idx += ' * Actual level data is fetched on demand from /daily/<YYYY-MM>.json.\n */\n\n';
idx += 'export const DAILY_DATES = ' + JSON.stringify(allDates) + ';\n';
const idxPath = join(__dirname, '..', 'lib', 'dailyChallengeData.js');
writeFileSync(idxPath, idx);
console.log('Wrote', idxPath, `(${(idx.length / 1024).toFixed(1)} KB index)`);
