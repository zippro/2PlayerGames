// Daily challenge builder v2 — dense boards with SHAPE variety, gated by level-quality.
//
// WHY A V2. Measured against the competitor's dailies (Sept 2026 screenshots): they run ~152
// arrows on boards that read as full, and alternate silhouettes (an ellipse on the 2nd) with
// rectangles. Ours were 131 arrows at 75.8% fill, with 2,126 one-cell arrows and 3,711
// head-turns across Sept-Dec, and 122/122 days were rectangles. Same generator family, two
// changes: (1) a SHAPE MASK threaded into the maze walk, (2) the level-quality refine pass to
// delete stubs and repack the freed space — never below the maze's own density.
//
// WHAT IS KEPT FROM V1, EXACTLY. Tier per date (the 14-day CYCLE counted from 2026-06-01),
// theme per date, the seeds — so difficulty progression and per-day identity are unchanged.
// The grid per tier is unchanged too: grid sets cell size sets line thickness (a settled design),
// and growing it would only deepen the auto-zoom every tier already triggers.
//
// WHY THE MASK GOES INTO THE WALKER, NOT THE FILL. fillEmptiness alone on an empty ellipse makes
// a board that fails the gate on four counts (monotonous, no long run, repetitive, no spirals) —
// it is a gap-filler, not a board generator. The maze walk is what gives a board character;
// masking it keeps that character inside the silhouette, and refine then only tops up gaps.
//
// Usage: node scripts/build-daily-v2.mjs [--months 2026-09,...] [--dates d1,d2] [--target 0.92]
//        [--tries 4] [--fillms 60000] [--out DIR] [--redo DIR]   (--slice i/N is the worker)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { fork } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { solve, getArrowCells } from '../lib/arrowLevels.js';
import { designSolvable } from './lib/completion.mjs';
import { refine, cleanValid, duplicateIds, RULES } from './lib/level-quality.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const MONTHS = arg('months', '2026-09,2026-10,2026-11,2026-12').split(',');
const DATES  = (arg('dates', '') || '').split(',').filter(Boolean);
const TARGET = parseFloat(arg('target', '0.92'));
const TRIES  = parseInt(arg('tries', '4'), 10);
const FILLMS = parseInt(arg('fillms', '60000'), 10);
const OUT    = arg('out', join(ROOT, 'scratch-daily-v2'));
// The v1-refined fallback is now OPT-IN (--redo <dir>). It preferred whichever board was DENSER, and
// with the stroke knobs on that silently discarded every tuned rectangle: a sweep showed all 8 rect
// days coming back "kept v1-refined 8" with the old 17.8% short-and-winding profile, so the tuning
// could not reach the very days it was aimed at. Density is no longer the only axis worth winning.
const REDO   = arg('redo', '');
const slice  = arg('slice', null);

// ── SWEEP / LENGTH KNOBS ──────────────────────────────────────────────────────────────────────
// Measured against the studio's own best content: campaign 1000-1500 runs 9.0% short-and-winding
// arrows (<=6 cells with 2+ turns), 14.5% long arrows (20+) and a 11.86-cell mean, while the daily
// sat at 18.0% / 7.1% / 8.85 — hand-made-typical for curliness but the shortest strokes anywhere in
// the game. Nearly half the daily's arrows were <=6 cells because the gap fill packs with 3-cell
// pieces. These raise the floor on fill pieces and the share of long winders in the maze walk.
// They trade density for stroke length, so they are swept, not guessed (--sweep below).
const FILL_MIN = parseInt(arg('fillmin', '0'), 10);      // 0 = leave RULES.FILL_MIN_LEN alone
const SEG_LONG = parseFloat(arg('seglong', '0'));        // 0 = leave RULES.SEG_LONG_P alone
const LONG_MULT = parseFloat(arg('longmult', '1'));      // scales each theme's longChance
if (FILL_MIN) RULES.FILL_MIN_LEN = FILL_MIN;
if (SEG_LONG) RULES.SEG_LONG_P = SEG_LONG;

// ── verbatim from gen-daily-challenges.mjs: same tiers, cycle, themes, seeds ──────────────────
const TIERS = {
  E:  { label: 'Easy',      gridW: 32, gridH: 40, dens: 0.93 },
  M:  { label: 'Medium',    gridW: 34, gridH: 42, dens: 0.93 },
  H:  { label: 'Hard',      gridW: 36, gridH: 44, dens: 0.94 },
  VH: { label: 'Very Hard', gridW: 38, gridH: 46, dens: 0.94 },
  K:  { label: 'Kabus',     gridW: 40, gridH: 48, dens: 0.95 },
};
const CYCLE = ['H', 'VH', 'K', 'H', 'M', 'VH', 'H', 'K', 'VH', 'H', 'E', 'VH', 'H', 'K'];
const THEMES = {
  organic: { longChance: 0.32, longMax: 26 },
  long:    { longChance: 0.55, longMax: 48 },
  snake:   { longChance: 0.40, longMax: 34 },
  mixed:   { longChance: 0.45, longMax: 40 },
};
const THEME_KEYS = Object.keys(THEMES);
function mulberry32(seed) { let t = seed >>> 0; return function () { t = (t + 0x6d2b79f5) | 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
function dateHash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return Math.abs(h); }
const EPOCH = Date.UTC(2026, 5, 1);
const dayIndexOf = (date) => Math.round((Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) - EPOCH) / 86400000);

// ── shapes: all fitted to the FULL bbox so no row/column is entirely empty (the gate's
//    MAX_EMPTY_LINE would otherwise reject a floating silhouette) ─────────────────────────────
const SHAPES = {
  rect:    () => true,
  ellipse: (dx, dy) => dx * dx + dy * dy <= 1,
  diamond: (dx, dy) => Math.abs(dx) + Math.abs(dy) <= 1,
  hexagon: (dx, dy) => Math.abs(dy) + 0.5 * Math.abs(dx) <= 1,          // pointed top/bottom, flat sides — reads distinct from the ellipse
  octagon: (dx, dy) => Math.abs(dx) + Math.abs(dy) <= 1.45,             // a rectangle with the corners cut
  heart:   (dx, dy) => { const X = dx * 1.3, Y = -dy * 1.25 + 0.15; const q = X * X + Y * Y - 1; return q * q * q - X * X * Y * Y * Y <= 0; },
  cross:   (dx, dy) => Math.abs(dx) <= 0.42 || Math.abs(dy) <= 0.42,
};
// Every silhouette must reach all four edges of the tier grid, or the gate's MAX_EMPTY_LINE rule
// rejects it for the empty rows/columns around it (the first heart failed exactly that way: lobes
// short of the top corners, point short of the bottom). Rather than hand-tune each formula,
// measure the shape's real extent once and stretch it to the unit box.
const EXTENTS = {};
function normalised(shape) {
  if (EXTENTS[shape]) return EXTENTS[shape];
  const f = SHAPES[shape]; let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
  for (let i = -1.5; i <= 1.5; i += 0.005) for (let j = -1.5; j <= 1.5; j += 0.005) if (f(i, j)) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j); }
  const sx = (x1 - x0) / 2, sy = (y1 - y0) / 2, ox = (x0 + x1) / 2, oy = (y0 + y1) / 2;
  return (EXTENTS[shape] = (dx, dy) => f(ox + dx * sx, oy + dy * sy));
}
const SHAPE_ROTA = ['ellipse', 'diamond', 'heart', 'hexagon', 'octagon', 'cross'];
// ~3 shaped days in 7 (positions 2, 4, 6 of each week from the epoch), cycling the six shapes so
// the same silhouette comes back roughly every fortnight — variety without a gimmick every day.
// --shapes off forces every day to a full rectangle. Needed for TAKE ME OUT: its picture-reveal
// paints EVERY grid cell — cells no arrow covers get a spur or a round "dab" from the nearest arrow
// when it escapes (computeOrphanFills). On a rectangle that is ~217 cells (13%, the normal case), but
// a silhouette leaves 569-1060 (31-55%), so TMO would carpet the outside of the shape in paint dabs:
// the picture gets revealed anyway, the silhouette never reads as a shape, and it looks like splatter.
// Worm Maze has no such reveal, so it takes the shaped boards unchanged.
const SHAPES_OFF = (arg('shapes', '') === 'off');
function shapeFor(date) {
  if (SHAPES_OFF) return 'rect';
  const di = dayIndexOf(date), pos = di % 7, slot = [2, 4, 6].indexOf(pos);
  if (slot < 0) return 'rect';
  return SHAPE_ROTA[(Math.floor(di / 7) * 3 + slot) % SHAPE_ROTA.length];
}
function buildMask(gw, gh, shape) {
  const f = shape === 'rect' ? SHAPES.rect : normalised(shape), cx = (gw - 1) / 2, cy = (gh - 1) / 2, rx = (gw - 1) / 2, ry = (gh - 1) / 2;
  const inside = new Set(), outside = [];
  // A cell is inside if its CENTRE or any CORNER is. Testing centres only left the outermost row
  // and column empty on every curved shape: the normalised extreme point sits at dx=0, and on an
  // even-width grid no cell centre is at dx=0 — the two middle cells straddle it. Their shared
  // corner does land on it, so corner sampling makes every silhouette touch all four edges.
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    let hit = false;
    for (const [ox, oy] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
      if (f((x + ox - cx) / rx, (y + oy - cy) / ry)) { hit = true; break; }
    }
    if (hit) inside.add(x + ',' + y); else outside.push({ x, y, w: 1, h: 1 });
  }
  return { inside, outside };
}

// ── the v1 maze walk, with the mask pre-seeded into `used` so the walk never leaves the shape ──
function genMazeMasked(gw, gh, rng, density, longChance, longMax, mask) {
  const used = new Set(); for (const r of mask.outside) used.add(r.x + ',' + r.y);
  const arrows = []; const total = mask.inside.size;
  const free = (x, y) => x >= 0 && y >= 0 && x < gw && y < gh && !used.has(`${x},${y}`);
  let misses = 0, placed = 0;
  while (placed / total < density && misses < total * 2) {
    let sx, sy, tries = 0;
    do { sx = Math.floor(rng() * gw); sy = Math.floor(rng() * gh); tries++; } while (used.has(`${sx},${sy}`) && tries < 60);
    if (used.has(`${sx},${sy}`)) { misses++; continue; }
    const maxLen = rng() < longChance ? 16 + Math.floor(rng() * longMax) : 8 + Math.floor(rng() * 10);
    const pts = [[sx, sy]]; used.add(`${sx},${sy}`); placed++; let cx = sx, cy = sy, dir = null;
    for (let i = 0; i < maxLen; i++) {
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => free(cx + dx, cy + dy));
      if (!opts.length) break;
      const straight = dir && opts.find(([dx, dy]) => dx === dir[0] && dy === dir[1]);
      const pick = (straight && rng() < 0.85) ? straight : opts[Math.floor(rng() * opts.length)];
      cx += pick[0]; cy += pick[1]; pts.push([cx, cy]); used.add(`${cx},${cy}`); placed++; dir = pick;
    }
    if (pts.length < 2) { misses++; continue; }
    const s = [pts[0]];
    for (let j = 1; j < pts.length - 1; j++) { const [px, py] = pts[j - 1], [ax, ay] = pts[j], [nx, ny] = pts[j + 1]; if ((ax - px) !== (nx - ax) || (ay - py) !== (ny - ay)) s.push(pts[j]); }
    s.push(pts[pts.length - 1]);
    arrows.push({ id: 't' + arrows.length, points: s }); misses = 0;
  }
  return arrows;
}

const coveredCells = (arrows) => { const s = new Set(); for (const a of arrows) for (const c of getArrowCells(a)) s.add(c); return s; };
const inShapeFill = (arrows, mask) => coveredCells(arrows).size / mask.inside.size;
const outsideHits = (arrows, mask) => { let n = 0; for (const c of coveredCells(arrows)) if (!mask.inside.has(c)) n++; return n; };
function fullySolvable(level) {
  const copy = level.arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
  const sol = solve(copy, level.gridW, level.gridH, Date.now() + 30000);
  return !!sol && sol.length === level.arrows.length;
}

function buildOne(date) {
  const di = dayIndexOf(date), tierKey = CYCLE[di % CYCLE.length], tier = TIERS[tierKey];
  const baseHash = dateHash(date), theme = THEME_KEYS[baseHash % THEME_KEYS.length];
  const shape = shapeFor(date);
  const mask = buildMask(tier.gridW, tier.gridH, shape);
  let best = null;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const rng = mulberry32(baseHash + attempt * 7919);
    const lc = Math.min(0.95, THEMES[theme].longChance * LONG_MULT);
    const maze = genMazeMasked(tier.gridW, tier.gridH, rng, tier.dens, lc, THEMES[theme].longMax, mask);
    const ds = designSolvable(maze, tier.gridW, tier.gridH, { saMs: 500 });
    const base = { gridW: tier.gridW, gridH: tier.gridH, arrows: ds.arrows.map((a, i) => ({ id: 'b' + i, points: a.points })) };
    const baseFill = inShapeFill(base.arrows, mask);
    const r = refine(JSON.parse(JSON.stringify(base)), { crop: false, fillTarget: TARGET, keepEmpty: mask.outside, fillDeadlineMs: FILLMS });
    const lv = r.level;
    // hard invariants — a board that trips any of these is never a candidate
    if (lv.gridW !== tier.gridW || lv.gridH !== tier.gridH) continue;
    if (outsideHits(lv.arrows, mask) > 0) continue;
    if (!cleanValid(lv.arrows, lv.gridW, lv.gridH)) continue;
    const fill = inShapeFill(lv.arrows, mask);
    const cand = { level: lv, pass: r.pass, violations: r.violations, fill, baseFill, dense: fill >= baseFill - 0.005, log: r.log, attempt };
    const better = !best
      || (cand.dense && !best.dense)
      || (cand.dense === best.dense && cand.pass && !best.pass)
      || (cand.dense === best.dense && cand.pass === best.pass && cand.fill > best.fill);
    if (better) best = cand;
    if (best.pass && best.dense) break;
  }
  const meta = { date, tier: tierKey, theme, shape, gridW: tier.gridW, gridH: tier.gridH, insideCells: mask.inside.size };
  if (!best) return { ...meta, failed: true, reason: 'no valid candidate' };
  best.level.arrows = best.level.arrows.map((a, i) => ({ id: 'd' + String(i + 1).padStart(3, '0'), points: a.points }));
  if (duplicateIds(best.level.arrows).length) return { ...meta, failed: true, reason: 'dup ids' };
  if (!fullySolvable(best.level)) return { ...meta, failed: true, reason: 'game solver: not fully solvable' };
  let source = 'v2';
  // Rectangle days have a v1-refined board already; keep whichever is better so v2 can only add.
  if (REDO && shape === 'rect' && existsSync(join(REDO, date.slice(0, 7) + '.json'))) {
    const redo = JSON.parse(readFileSync(join(REDO, date.slice(0, 7) + '.json'), 'utf8'))[date];
    if (redo) {
      const rf = inShapeFill(redo.arrows, mask);
      if ((!best.pass) || rf > best.fill + 0.01) { best.level = { gridW: redo.gridW, gridH: redo.gridH, arrows: redo.arrows }; best.fill = rf; source = 'v1-refined'; }
    }
  }
  return { ...meta, failed: false, source, pass: best.pass, violations: best.violations, fill: best.fill, baseFill: best.baseFill,
           arrows: best.level.arrows.length, attempt: best.attempt, board: { gridW: best.level.gridW, gridH: best.level.gridH, arrows: best.level.arrows } };
}

function allDates() {
  const out = [];
  for (const m of MONTHS) {
    const [y, mo] = m.split('-').map(Number), dim = new Date(y, mo, 0).getDate();
    for (let d = 1; d <= dim; d++) { const date = `${m}-${String(d).padStart(2, '0')}`; if (!DATES.length || DATES.includes(date)) out.push(date); }
  }
  return out;
}

// --check-masks: prove every silhouette reaches all four grid edges BEFORE a 122-day run — an
// empty row or column anywhere in the mask means the gate will reject every day of that shape.
if (process.argv.includes('--check-masks')) {
  let bad = 0;
  for (const shape of Object.keys(SHAPES)) {
    const gw = 38, gh = 46, mask = buildMask(gw, gh, shape);
    const rows = new Array(gh).fill(false), cols = new Array(gw).fill(false);
    for (const k of mask.inside) { const [x, y] = k.split(',').map(Number); rows[y] = true; cols[x] = true; }
    const er = rows.filter(v => !v).length, ec = cols.filter(v => !v).length;
    if (er || ec) bad++;
    console.log(`  ${shape.padEnd(8)} inside ${(mask.inside.size / (gw * gh) * 100).toFixed(0).padStart(3)}%   empty rows ${er}  empty cols ${ec}${er || ec ? '   <-- WILL FAIL THE GATE' : ''}`);
  }
  process.exit(bad ? 1 : 0);
}

if (slice) {
  const [i, n] = slice.split('/').map(Number);
  const out = [];
  for (const date of allDates().filter((_, k) => k % n === i)) { out.push(buildOne(date)); try { process.send && process.send({ tick: 1 }); } catch {} }
  mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, `part-${i}.json`), JSON.stringify(out)); process.exit(0);
}

const dates = allDates();
const N = Math.min(6, Math.max(1, (await import('os')).cpus().length - 2));
console.log(`building ${dates.length} daily boards — target ${TARGET}, ${TRIES} tries, fill ${FILLMS}ms, ${N} workers`);
mkdirSync(OUT, { recursive: true });
let done = 0;
await Promise.all(Array.from({ length: N }, (_, i) => new Promise((res, rej) => {
  const c = fork(fileURLToPath(import.meta.url), [...process.argv.slice(2), '--slice', `${i}/${N}`], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  c.on('message', () => { done++; if (done % 10 === 0 || done === dates.length) console.log(`  ${done}/${dates.length}`); });
  c.on('exit', code => code === 0 ? res() : rej(new Error('worker ' + i + ' exited ' + code)));
})));
const results = [];
for (let i = 0; i < N; i++) results.push(...JSON.parse(readFileSync(join(OUT, `part-${i}.json`), 'utf8')));
results.sort((a, b) => a.date.localeCompare(b.date));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
for (const m of MONTHS) { const o = {}; for (const r of results) if (r.date.startsWith(m) && !r.failed) o[r.date] = r.board; writeFileSync(join(OUT, m + '.json'), JSON.stringify(o)); }
const ok = results.filter(r => !r.failed), avg = f => ok.reduce((s, r) => s + f(r), 0) / Math.max(1, ok.length);
console.log(`\nbuilt ${ok.length}/${results.length}   gate PASS ${ok.filter(r => r.pass).length}/${ok.length}   from v2 ${ok.filter(r => r.source === 'v2').length}, kept v1-refined ${ok.filter(r => r.source === 'v1-refined').length}`);
console.log(`in-shape fill ${(avg(r => r.fill) * 100).toFixed(1)}%   arrows/day ${avg(r => r.arrows).toFixed(0)}`);
{ // stroke profile — the thing being tuned. Benchmark: campaign 1000-1500 = 9.0% / 14.5% / 11.86
  const segLens = (p) => { const o = []; for (let i = 0; i < p.length - 1; i++) o.push(Math.abs(p[i+1][0]-p[i][0]) + Math.abs(p[i+1][1]-p[i][1])); return o; };
  let tot = 0, sw = 0, lg = 0, sum = 0;
  for (const r of ok) for (const a of r.board.arrows) { const S = segLens(a.points), L = S.reduce((x,y)=>x+y,0);
    tot++; sum += L; if (L <= 6 && S.length - 1 >= 2) sw++; if (L >= 20) lg++; }
  console.log(`stroke: short+winding ${(sw/tot*100).toFixed(1)}%  long20+ ${(lg/tot*100).toFixed(1)}%  mean ${(sum/tot).toFixed(2)}   (target 9.0 / 14.5 / 11.86)`);
}
const byShape = {}; for (const r of ok) { (byShape[r.shape] ||= []).push(r); }
for (const [s, rs] of Object.entries(byShape)) console.log(`  ${s.padEnd(8)} ${String(rs.length).padStart(3)} days  fill ${(rs.reduce((a, r) => a + r.fill, 0) / rs.length * 100).toFixed(1)}%  pass ${rs.filter(r => r.pass).length}/${rs.length}`);
if (results.some(r => r.failed)) console.log('FAILED: ' + results.filter(r => r.failed).map(r => `${r.date} (${r.reason})`).join(', '));
console.log(`staged in ${OUT}`);
