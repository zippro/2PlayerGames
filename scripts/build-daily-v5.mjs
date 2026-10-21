// Daily challenge builder v4 — the GROWTH generator (campaign-gen/GROW.mjs, v3 options), tuned to
// the hand-traced reserve profile, for all three arrow-family games.
//
// WHY A V4. The v2/v3 dailies were built to rules I had written myself, and when the reserve levels
// (traced from the real game) were finally measured every one of those rules was backwards. The
// daily set scored 262 on the reserve-profile distance — worse than the rejected campaign band
// (~250): 8% of arrows with 7+ segments (reserve 28%), 13% six-plus straight runs (reserve 3%),
// 34 comb arrows, five board sizes. See scripts/campaign-gen/PROFILE.mjs and BUILD3.mjs.
//
// KEPT EXACTLY: tier per date (14-day cycle from 2026-06-01 — the grid IS the tier in all three
// games), the shape schedule (positions 2, 4, 6 of each week, six-shape rota), Take Me Out rect-only.
// Each game gets its own seed, so the three never share a board on a date; checked, not assumed.
//
// v5: SHAPES2 silhouettes on shaped days from 2026-09-08 (see shape2For).
// Usage: node scripts/build-daily-v5.mjs --from 2026-09-06 --to 2026-12-31 [--out DIR] [--tries 10]
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { growBoard, pointsOf, mulberry32 } from './campaign-gen/GROW.mjs';
import { shapeMask } from './campaign-gen/SHAPES.mjs';
import { DAILY_NAMES, shapeMask2, boardForShape, shapeAspect } from './campaign-gen/SHAPES2.mjs';
import { optimize } from './campaign-gen/OPT.mjs';
import { checkFast } from './campaign-gen/V.mjs';
import { longestChain, breakChains } from './campaign-gen/CHAIN.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const FROM = arg('from', '2026-09-06'), TO = arg('to', '2026-12-31');
const OUT = arg('out', join(ROOT, 'scratch-daily-v5'));
const TRIES = parseInt(arg('tries', '10'), 10);
const ONLY = arg('game', '');                       // optional: one game
const DATES = (arg('dates', '') || '').split(',').filter(Boolean);   // optional: explicit date list

// ── verbatim tiers / cycle / shape schedule (build-daily-v2.mjs) ──
const TIERS = {
  E:  { label: 'Easy',      gridW: 32, gridH: 40, esc: 0.28 },
  M:  { label: 'Medium',    gridW: 34, gridH: 42, esc: 0.26 },
  H:  { label: 'Hard',      gridW: 36, gridH: 44, esc: 0.24 },
  VH: { label: 'Very Hard', gridW: 38, gridH: 46, esc: 0.22 },
  K:  { label: 'Kabus',     gridW: 40, gridH: 48, esc: 0.20 },
};
const RECT_ARROWS = { Easy: 125, Medium: 140, Hard: 156, 'Very Hard': 171, Kabus: 184 };   // medians of the published rectangle dailies per tier
const CYCLE = ['H', 'VH', 'K', 'H', 'M', 'VH', 'H', 'K', 'VH', 'H', 'E', 'VH', 'H', 'K'];
const EPOCH = Date.UTC(2026, 5, 1);
const dayIndexOf = (date) => Math.round((Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) - EPOCH) / 86400000);
const tierOf = (date) => TIERS[CYCLE[dayIndexOf(date) % CYCLE.length]];
const SHAPE_ROTA = ['ellipse', 'diamond', 'heart', 'hexagon', 'octagon', 'cross'];
function shapeFor(date) {
  const di = dayIndexOf(date), pos = di % 7, slot = [2, 4, 6].indexOf(pos);
  if (slot < 0) return 'rect';
  return SHAPE_ROTA[(Math.floor(di / 7) * 3 + slot) % SHAPE_ROTA.length];
}
// v5 (owner, 2026-09-07: "dailyde de sürekli aynı şekiller var" → "şekiller oyunla aynı oldu"): from
// SHAPES2_FROM on, a shaped day takes the next silhouette of a per-game order drawn from the DAILY-ONLY
// pool (DAILY_NAMES — never used by the campaign). The two shaped games start from disjoint halves of
// the pool, so a silhouette is unique within a game and shared across games only on different dates.
// When a game's order is exhausted the day is a rectangle rather than a repeat.
const SHAPES2_FROM = '2026-09-08';
const DAILY_MINFRAC = 0.22;                       // thinner pictograms allowed; the board is sized by playable cells anyway
const isShapedDay = (date) => [2, 4, 6].includes(dayIndexOf(date) % 7);
const shapedIndex = (date) => { let k = 0; for (let t = Date.UTC(2026, 8, 8); t < Date.UTC(+date.slice(0,4), +date.slice(5,7)-1, +date.slice(8,10)); t += 86400000) if (isShapedDay(new Date(t).toISOString().slice(0, 10))) k++; return k; };
// Only silhouettes that cover ≥42% of their box: thinner ones (saturn 24%, question 26%, crab 38%…)
// cannot reach a daily's arrow count inside a 64x72 board, so they stay out of the daily pool.
const COVER_MIN = 0.42;
const VALID2 = DAILY_NAMES.filter(n => { const [W, H] = boardForShape(n, 36); const m = shapeMask2(n, W, H, DAILY_MINFRAC); return m && m.cells / (W * H) >= COVER_MIN; });
function shuffled(seed, list) { const r = mulberry32(seed), a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = (r() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; }
const POOL = shuffled(0x5a11ce, VALID2), HALF = Math.ceil(POOL.length / 2);
const ORDER = { arrow: [...POOL.slice(0, HALF), ...shuffled(0x1234, POOL.slice(HALF))], wormmaze: [...POOL.slice(HALF), ...shuffled(0x4321, POOL.slice(0, HALF))] };
function shape2For(game, date) {
  if (date < SHAPES2_FROM || !isShapedDay(date) || !ORDER[game]) return null;
  if ((process.env.RECT_DATES || '').split(',').includes(date)) return null;   // a shaped day that could not reach its arrow count → plain rectangle (owner: "çeşitlendiremiyorsan azalt")
  const o = ORDER[game], k = shapedIndex(date); return k < o.length ? o[k] : null;
}
// coverage of a silhouette inside its box, measured once at a reference size
const COVER = {}; for (const n of VALID2) { const [W, H] = boardForShape(n, 36); COVER[n] = shapeMask2(n, W, H, DAILY_MINFRAC).cells / (W * H); }
function dateHash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return Math.abs(h); }

const GAMES = [
  { name: 'arrow',     seed: 0x51a7e3, rectOnly: false },
  { name: 'takemeout', seed: 0x7a3c91, rectOnly: true  },
  { name: 'wormmaze',  seed: 0x2f10bd, rectOnly: false },
].filter(g => !ONLY || g.name === ONLY);

// ── the v3 generator settings, as shipped for campaign 2001-4000 (BUILD3.mjs) ──
const ONEP = +process.env.ONEP || 0.35, ARMP = +process.env.ARMP || 0.75, CHAIN_MAX = +process.env.CHAIN_MAX || 3;
const L = (targets, segs, segMax, fillTo, minLen) =>
  ({ targets, segs, segMin: 1, segMax, oneP: ONEP, armP: ARMP, sameSide: 0.5, headMin: 1, free: true, tries: 6, jitter: 8, fillTo, minLen });
const PHASES = [L([[100, 20, 48]], 40, 10, 0.50, 4), L([[100, 6, 12]], 20, 7, 0.68, 4), L([[100, 3, 6]], 8, 4, 1.01, 3)];
// Shaped days (and the rectangles that replace a shape that could not reach its count) use SHORTER
// arrows — the published rectangle dailies sit at a 7-cell median, the campaign phases give 11+ on open boards.
const PHASES_SHAPED = [L([[100, 10, 24]], 40, 6, 0.45, 4), L([[100, 5, 10]], 20, 6, 0.68, 4), L([[100, 3, 6]], 8, 4, 1.01, 3)];
const GROW_OPTS = { phases: PHASES, headMin: 1, guardNarrow: false, fillStop: 0.96, mop: [], maxLen: 48, fillerMin: 3, chainMax: CHAIN_MAX };
const HOLE_MAX = 10;

const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
function comb(a) {
  const P = a.points, segs = [];
  for (let i = 1; i < P.length; i++) segs.push({ dx: Math.sign(P[i][0]-P[i-1][0]), dy: Math.sign(P[i][1]-P[i-1][1]), n: Math.abs(P[i][0]-P[i-1][0]) + Math.abs(P[i][1]-P[i-1][1]) });
  const tooth = (i) => i + 2 < segs.length && segs[i].dx === -segs[i+2].dx && segs[i].dy === -segs[i+2].dy && segs[i].n >= 2 && segs[i+2].n >= 2 && segs[i+1].n <= 2;
  for (let s = 0; s < segs.length; s++) { if (!tooth(s)) continue; let run = 0, i = s; while (tooth(i)) { run++; i += 2; } if (run >= 3) return true; }
  return false;
}
const SEG2_MAX = +process.env.SEG2_MAX || 0.40;   // straight + single-bend arrows, share cap (see BUILD3)
const bad = (l) => {
  let stub = 0, longA = 0, combs = 0, shortN = 0, seg2 = 0;
  for (const a of l.arrows) { const n = cellsIn(a); if (n < 2) stub++; if (n < 5) shortN++; if (n > 48) longA++; if (comb(a)) combs++; if (a.points.length - 1 <= 2) seg2++; }
  return stub > 0 || longA > 0 || combs > 0 || shortN / l.arrows.length > 0.5 || seg2 / l.arrows.length > SEG2_MAX;
};
function biggestHole(b) {
  const { W, H, placed, blocked } = b, seen = new Uint8Array(W * H); let best = 0;
  for (let i = 0; i < W * H; i++) {
    if (placed[i] || blocked[i] || seen[i]) continue;
    const q = [i]; seen[i] = 1; let n = 0;
    while (q.length) { const c = q.pop(); n++; const x = c % W, y = (c / W) | 0;
      for (const [nx, ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) { if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx; if (!placed[j] && !blocked[j] && !seen[j]) { seen[j] = 1; q.push(j); } } }
    if (n > best) best = n;
  }
  return best;
}
const toBoard = (b, prefix) => ({ gridW: b.W, gridH: b.H, arrows: b.arrows.map((cells, i) => ({ id: prefix + String(i + 1).padStart(3, '0'), points: pointsOf(cells, b.W) })) });

function buildOne(game, date) {
  const tier = tierOf(date);
  const s2 = game.rectOnly ? null : shape2For(game.name, date);
  const shape = game.rectOnly ? 'rect' : (s2 || (date >= SHAPES2_FROM ? 'rect' : shapeFor(date)));
  const base = (dateHash(date) ^ game.seed ^ (s2 ? 0x5e1f : 0)) >>> 0;
  let mask = null, playable = tier.gridW * tier.gridH, W = tier.gridW, H = tier.gridH;
  if (s2) {
    // A daily must stay hard (owner: "ok sayısını çok daha fazla tut"): the silhouette gets as many
    // PLAYABLE cells as the tier's rectangle, so its arrow count matches a rectangular daily of the
    // same tier. Box area = tier cells / coverage, proportions from the shape, capped at 60x66.
    // Big open silhouettes let the long phase wander (15 cells/arrow vs 10.4 on the tier rectangles),
    // so shaped days also get shorter arrows (maxLen 30, arms ≤8) and 15% more area.
    const ar = shapeAspect(s2), area = tier.gridW * tier.gridH * 1.2 / COVER[s2];
    W = Math.round(Math.sqrt(area * ar)); H = Math.round(W / ar);
    if (H > 72) { H = 72; W = Math.round(H * ar); }
    if (W > 64) { W = 64; H = Math.min(72, Math.round(W / ar)); }
    const m = shapeMask2(s2, W, H, DAILY_MINFRAC); if (!m) return { date, game: game.name, failed: true, shape };
    mask = m.mask; playable = m.cells;
  } else if (shape !== 'rect') { const m = shapeMask(shape, tier.gridW, tier.gridH); if (m) { mask = m.mask; playable = m.cells; } }
  let best = null; const why = {};
  const nope = (k) => { why[k] = (why[k] || 0) + 1; };
  for (let a = 0; a < TRIES; a++) {
    const dense = date >= SHAPES2_FROM && isShapedDay(date) && !game.rectOnly;
    const b = growBoard(W, H, (base + a * 104729) >>> 0, dense ? { ...GROW_OPTS, phases: PHASES_SHAPED, maxLen: 24, mask } : { ...GROW_OPTS, mask });
    const lv = { gridW: b.W, gridH: b.H, arrows: toBoard(b, 'd').arrows };
    if (lv.arrows.length < (s2 ? Math.round(0.75 * RECT_ARROWS[tier.label]) : 30)) { nope('az_ok'); continue; }   // a shaped daily carries at least 75% of its tier's rectangle median
    let filled = 0; for (let c = 0; c < b.W * b.H; c++) if (b.placed[c]) filled++;
    const fill = filled / playable;
    if (fill < 0.88) { nope('doluluk'); continue; }
    const hole = biggestHole(b);
    if (hole > (s2 ? 12 : HOLE_MAX)) { nope('boşluk'); continue; }
    // Not one arrow cell outside the silhouette. The exit run used to leak ~40 cells a board past
    // the mask edge; the gate makes sure that stays fixed.
    if (mask) { let out = 0; for (let c = 0; c < b.W * b.H; c++) if (b.placed[c] && !mask[c]) out++; if (out) { nope('dışarı'); continue; } }
    if (bad(lv)) { nope('kalite'); continue; }
    if (!checkFast(lv).ok) { nope('çözüm'); continue; }
    const opt = optimize(lv, mulberry32(base + a * 31), 8, tier.esc, CHAIN_MAX);
    if (!opt) { nope('opt'); continue; }
    const unchained = breakChains({ gridW: b.W, gridH: b.H, arrows: opt.level.arrows }, CHAIN_MAX);
    if (!unchained || longestChain(unchained).n > CHAIN_MAX) { nope('zincir'); continue; }
    if (bad({ gridW: b.W, gridH: b.H, arrows: unchained.arrows })) { nope('kalite2'); continue; }
    const score = Math.max(0, opt.escape - tier.esc) * 100 + hole * 0.05;
    if (!best || score < best.score) best = { score, board: { gridW: b.W, gridH: b.H, arrows: unchained.arrows }, esc: opt.escape, fill, hole, shape, tier: tier.label };
  }
  return best ? { date, game: game.name, ...best } : { date, game: game.name, failed: true, shape, W, H, why };
}

const dates = [];
if (DATES.length) dates.push(...DATES);
else for (let t = Date.UTC(+FROM.slice(0,4), +FROM.slice(5,7)-1, +FROM.slice(8,10)); t <= Date.UTC(+TO.slice(0,4), +TO.slice(5,7)-1, +TO.slice(8,10)); t += 86400000)
  dates.push(new Date(t).toISOString().slice(0, 10));

const slice = arg('slice', null);
if (slice) {                                   // worker: "i/N"
  const [i, n] = slice.split('/').map(Number);
  const out = [];
  for (const g of GAMES) for (const d of dates.filter((_, k) => k % n === i)) out.push(buildOne(g, d));
  mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, `part-${i}.json`), JSON.stringify(out)); process.exit(0);
}
// parent: fan out, then assemble month files per game
import { fork } from 'child_process';
const N = 8;
mkdirSync(OUT, { recursive: true });
console.log(`günlük v5: ${dates.length} tarih x ${GAMES.length} oyun, ${N} işçi`);
await Promise.all(Array.from({ length: N }, (_, i) => new Promise((res, rej) => {
  const c = fork(fileURLToPath(import.meta.url), [...process.argv.slice(2), '--slice', `${i}/${N}`], { stdio: 'inherit' });
  c.on('exit', (code) => code === 0 ? res() : rej(new Error('worker ' + i + ' exit ' + code)));
})));
const results = [];
for (let i = 0; i < N; i++) results.push(...JSON.parse(readFileSync(join(OUT, `part-${i}.json`), 'utf8')));
results.sort((a, b) => a.game.localeCompare(b.game) || a.date.localeCompare(b.date));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results.map(({ board, ...r }) => r), null, 1));
const months = [...new Set(dates.map(d => d.slice(0, 7)))];
for (const g of GAMES) {
  mkdirSync(join(OUT, g.name), { recursive: true });
  for (const m of months) {
    const o = {}; for (const r of results) if (r.game === g.name && r.date.startsWith(m) && !r.failed) o[r.date] = r.board;
    writeFileSync(join(OUT, g.name, m + '.json'), JSON.stringify(o));
  }
  const mine = results.filter(r => r.game === g.name), ok = mine.filter(r => !r.failed);
  const avg = (f) => ok.reduce((s, r) => s + f(r), 0) / Math.max(1, ok.length);
  console.log(`${g.name.padEnd(10)} ${ok.length}/${mine.length} üretildi | kaçış ${avg(r => r.esc).toFixed(3)} | şekil içi doluluk %${(100 * avg(r => r.fill)).toFixed(0)} | ok/gün ${avg(r => r.board.arrows.length).toFixed(0)} | şekilli ${ok.filter(r => r.shape !== 'rect').length}` + (mine.length - ok.length ? `  BAŞARISIZ: ${mine.filter(r => r.failed).map(r => r.date).join(' ')}` : ''));
}
// same-date clash across games, and any repeat at all
const sig = (b) => b.gridW + 'x' + b.gridH + '|' + b.arrows.map(a => a.points.flat().join(',')).sort().join(';');
const seen = new Map(); let clash = 0;
for (const r of results) { if (r.failed) continue; const s = sig(r.board); if (seen.has(s)) clash++; seen.set(s, r.game + ' ' + r.date); }
console.log(`tekrar eden tahta (oyunlar arası dahil): ${clash}`);
