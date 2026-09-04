// Re-date the rebuilt Arrow daily boards for Take Me Out and Worm Maze, so all three games run the
// same quality of board but never the same board on the same day.
//
// THE ONE CONSTRAINT THAT MATTERS: shuffle WITHIN a tier, never across tiers. In all three games the
// tier for a date is the same (measured: 122/122 identical grids per date), and the tier IS the grid
// size — which sets cell size, line thickness, and the difficulty ladder. A free shuffle would drop a
// 40x48 Kabus board onto a day the game lays out as a 32x40 Easy, breaking both. Shuffling inside the
// tier group keeps every date's grid and difficulty exactly as designed and still moves every board.
//
// Also guaranteed: no board keeps its own date (a derangement — any fixed point is swapped out), and
// the two games get different permutations from different seeds, checked and reported.
//
// TMO takes RECT-ONLY boards (its picture-reveal paints every cell, so a silhouette gets carpeted in
// paint dabs — see --shapes off in build-daily-v2.mjs). Pass its extra rect dir with --rectDir.
//
// Usage: node scripts/_daily-crossgame-shuffle.mjs [--src DIR] [--rectDir DIR] [--apply]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const SRC = arg('src', '/Users/narcadeteknolojiltd.sti./2PlayerGames/scratch-v3-shapes');
const RECT = arg('rectDir', '/Users/narcadeteknolojiltd.sti./2PlayerGames/scratch-v3-rect');
const MONTHS = arg('months', '2026-09,2026-10,2026-11,2026-12').split(',');
const apply = process.argv.includes('--apply');
const OUT = arg('out', '/Users/narcadeteknolojiltd.sti./2PlayerGames/scratch-daily-crossgame');

const GAMES = [
  { name: 'takemeout', repo: '/Users/narcadeteknolojiltd.sti./takemeout', seed: 0x7a3c91, rectOnly: true },
  { name: 'wormmaze',  repo: '/Users/narcadeteknolojiltd.sti./wormmaze',  seed: 0x2f10bd, rectOnly: false },
];

const mulberry32 = (s) => { let t = s >>> 0; return () => { t = (t + 0x6d2b79f5) | 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; };
const cellsOf = (pts) => { const s = new Set(); for (let i = 0; i < pts.length - 1; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[i + 1]; const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1); let x = x1, y = y1; s.add(x + ',' + y); while (x !== x2 || y !== y2) { x += dx; y += dy; s.add(x + ',' + y); } } return s; };
const sig = (b) => b.arrows.map(a => a.points.map(p => p.join(',')).join(';')).join('|');

// ── load the source pool (Arrow's rebuilt boards) + which shape each date got ──
const results = JSON.parse(readFileSync(join(SRC, 'results.json'), 'utf8'));
const shapeOf = Object.fromEntries(results.map(r => [r.date, r.shape]));
const pool = {};   // date -> board
for (const m of MONTHS) { const j = JSON.parse(readFileSync(join(SRC, m + '.json'), 'utf8')); for (const [d, b] of Object.entries(j)) pool[d] = b; }
const dates = Object.keys(pool).sort();

// rect-only substitutes for the dates Arrow made a silhouette
const rectExtra = {};
if (existsSync(join(RECT, 'results.json'))) {
  for (const m of MONTHS) { const p = join(RECT, m + '.json'); if (existsSync(p)) for (const [d, b] of Object.entries(JSON.parse(readFileSync(p, 'utf8')))) rectExtra[d] = b; }
}

function poolFor(game) {
  if (!game.rectOnly) return { ...pool };
  const out = {};
  for (const d of dates) out[d] = shapeOf[d] === 'rect' ? pool[d] : rectExtra[d];
  const missing = dates.filter(d => !out[d]);
  if (missing.length) throw new Error(`${game.name}: ${missing.length} rect board(s) missing (${missing.slice(0, 3).join(',')}…) — run build-daily-v2.mjs --shapes off for them`);
  return out;
}

// ── within-tier derangement ──
function reDate(game) {
  const src = poolFor(game);
  const byTier = {};
  for (const d of dates) { const k = src[d].gridW + 'x' + src[d].gridH; (byTier[k] ||= []).push(d); }
  const rng = mulberry32(game.seed);
  const map = {};        // target date -> source date
  for (const [tier, ds] of Object.entries(byTier)) {
    const from = ds.slice();
    for (let i = from.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [from[i], from[j]] = [from[j], from[i]]; }
    // repair fixed points: a board must not keep its own date
    for (let i = 0; i < ds.length; i++) if (from[i] === ds[i]) { const j = (i + 1) % ds.length; [from[i], from[j]] = [from[j], from[i]]; }
    ds.forEach((d, i) => { map[d] = from[i]; });
  }
  const out = {};
  for (const d of dates) {
    const b = src[map[d]];
    if (b.gridW + 'x' + b.gridH !== src[d].gridW + 'x' + src[d].gridH) throw new Error(`${game.name} ${d}: tier changed — shuffle escaped its group`);
    out[d] = { gridW: b.gridW, gridH: b.gridH, arrows: b.arrows.map((a, i) => ({ id: 'd' + String(i + 1).padStart(3, '0'), points: a.points })) };
  }
  return { out, map, src };
}

const built = {};
for (const g of GAMES) {
  const { out, map, src } = reDate(g);
  // invariants
  let kept = 0, dup = 0, bad = 0;
  for (const d of dates) {
    if (map[d] === d) kept++;
    const b = out[d];
    if (new Set(b.arrows.map(a => a.id)).size !== b.arrows.length) dup++;
    const cov = new Set(); let overlap = false;
    for (const a of b.arrows) for (const c of cellsOf(a.points)) { if (cov.has(c)) overlap = true; cov.add(c); }
    for (const a of b.arrows) for (const p of a.points) if (p[0] < 0 || p[1] < 0 || p[0] >= b.gridW || p[1] >= b.gridH) bad++;
    if (overlap) bad++;
  }
  const sameAsArrow = dates.filter(d => sig(out[d]) === sig(pool[d])).length;
  const shapes = {}; for (const d of dates) { const s = shapeOf[map[d]] || (g.rectOnly ? 'rect' : '?'); shapes[g.rectOnly ? 'rect' : s] = (shapes[g.rectOnly ? 'rect' : s] || 0) + 1; }
  console.log(`${g.name}: ${dates.length} gun  kendi tarihinde kalan ${kept}  Arrow ile ayni tahta ${sameAsArrow}  dup-id ${dup}  gecersiz ${bad}`);
  if (!g.rectOnly) console.log(`  sekil dagilimi: ${Object.entries(shapes).map(([k, v]) => k + ' ' + v).join(', ')}`);
  built[g.name] = out;
}
// The two games draw from overlapping pools (both hold Arrow's 70 rect boards), so independent
// shuffles can still land the same board on the same day. Repair by swapping the Worm assignment
// with another date IN THE SAME TIER — never across tiers, and never into a fixed point.
{
  const tierOf = (d) => built.wormmaze[d].gridW + 'x' + built.wormmaze[d].gridH;
  const groups = {}; for (const d of dates) (groups[tierOf(d)] ||= []).push(d);
  const clashesAt = (d) => sig(built.takemeout[d]) === sig(built.wormmaze[d]);
  let fixed = 0;
  for (const d of dates) {
    if (!clashesAt(d)) continue;
    for (const e of groups[tierOf(d)]) {
      if (e === d) continue;
      const a = built.wormmaze[d], b = built.wormmaze[e];
      built.wormmaze[d] = b; built.wormmaze[e] = a;
      if (!clashesAt(d) && !clashesAt(e) && sig(built.wormmaze[d]) !== sig(pool[d]) && sig(built.wormmaze[e]) !== sig(pool[e])) { fixed++; break; }
      built.wormmaze[d] = a; built.wormmaze[e] = b;   // undo, try the next date
    }
  }
  if (fixed) console.log(`  cakisma onarildi: ${fixed} gun (tier icinde takas)`);
}
const clash = dates.filter(d => sig(built.takemeout[d]) === sig(built.wormmaze[d])).length;
const stillArrow = dates.filter(d => sig(built.wormmaze[d]) === sig(pool[d]) || sig(built.takemeout[d]) === sig(pool[d])).length;
console.log(`TMO ile Worm ayni gunde ayni tahta: ${clash}   Arrow ile ayni gunde ayni tahta: ${stillArrow}`);

mkdirSync(OUT, { recursive: true });
for (const g of GAMES) {
  for (const m of MONTHS) {
    const o = {}; for (const d of dates) if (d.startsWith(m)) o[d] = built[g.name][d];
    const dir = join(OUT, g.name); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, m + '.json'), JSON.stringify(o));
    if (apply) writeFileSync(join(g.repo, 'public', 'daily', m + '.json'), JSON.stringify(o));
  }
}
console.log(apply ? `✓ ${GAMES.map(g => g.repo + '/public/daily').join(' + ')} yazildi (kopya: ${OUT})` : `dry run — ${OUT} altinda hazir; --apply ile repolara yaz`);
