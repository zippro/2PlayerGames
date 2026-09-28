/* MEASURES the Foil Cut campaign -- every board, from the real buildLevel -- and says what is
   wrong with it in numbers. Four questions, each one of which the owner asked out loud:
     1. is any board too NARROW to steer a swipe through?
     2. does every ITEM answer something the board asks?
     3. does every OBSTACLE actually obstruct?
     4. does the DIFFICULTY climb without spikes and without a chapter opening below the last?
   usage: node scripts/foilcut-measure.mjs [--json out.json] [--only 12,40,99] */
import fs from 'node:fs';
import { core } from './foilcut-core.mjs';
const { LEVELS, buildLevel, GW, GH, BORDER, EMPTY, CLAIMED, WALL, TACK_R, HAULER_R, DROP_AT } = core;

const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };

/* passage width: for every EMPTY cell, the run of non-wall cells through it along its row and
   along its column. A cell is NARROW when the shorter of the two is two or less -- a slot between
   a fixture and the rail, between two fixtures, or an hourglass waist -- because a swipe cannot
   be steered down a two-wide channel without touching the sides. A cell that merely touches ONE
   fixture with open board on the other side is not narrow, and the first cut of this metric
   counted exactly those, which put every four-tower board on the list. The run counts EMPTY
   ground only: the rail is where you stand, not where you cut, so a one-wide slot between a
   fixture and the rail IS a one-wide cutting channel -- the second cut of this metric let the
   rail widen it to three and missed a synthetic slot outright. */
function passage(grid) {
  const w = new Int8Array(GW * GH).fill(-1);
  for (let y = 0; y < GH; y++) {
    let x = 0;
    while (x < GW) {
      if (grid[y * GW + x] !== EMPTY) { x++; continue; }
      let x1 = x; while (x1 < GW && grid[y * GW + x1] === EMPTY) x1++;
      for (let k = x; k < x1; k++) w[y * GW + k] = x1 - x;
      x = x1;
    }
  }
  for (let x = 0; x < GW; x++) {
    let y = 0;
    while (y < GH) {
      if (grid[y * GW + x] !== EMPTY) { y++; continue; }
      let y1 = y; while (y1 < GH && grid[y1 * GW + x] === EMPTY) y1++;
      for (let k = y; k < y1; k++) { const i = k * GW + x; w[i] = Math.min(w[i], y1 - y); }
      y = y1;
    }
  }
  return w;
}

/* narrow: share of the interior sitting in a passage two or fewer wide, and the share of the
   interior you can reach from the rail WITHOUT ever entering one. */
function narrowness(grid, interior) {
  const w = passage(grid);
  const seen = new Uint8Array(GW * GH);
  const q = [];
  for (let i = 0; i < GW * GH; i++) if (grid[i] === CLAIMED) { seen[i] = 1; q.push(i); }
  let wide = 0;
  while (q.length) {
    const i = q.pop(), x = i % GW, y = (i / GW) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue;
      const j = yy * GW + xx;
      if (seen[j] || grid[j] !== EMPTY) continue;
      seen[j] = 1;
      if (w[j] >= 3) { wide++; q.push(j); }
    }
  }
  let tight = 0;
  for (let i = 0; i < GW * GH; i++) if (grid[i] === EMPTY && w[i] <= 2) tight++;
  return { wideShare: interior ? wide / interior : 1, tightCells: tight, tightShare: interior ? tight / interior : 0 };
}

/* straight cuts: every full-height and full-width line from rail to rail, and what the SMALLER
   side of it is worth. The marker keeps the bigger side more often than not, so this is the
   typical honest payout of a lazy line. */
function straightCuts(grid, interior) {
  const out = [];
  for (let x = BORDER + 1; x < GW - BORDER - 1; x++) {
    let ok = true, left = 0;
    for (let y = 0; y < GH; y++) { const v = grid[y * GW + x]; if (v === WALL) { ok = false; break; } }
    if (!ok) continue;
    for (let y = 0; y < GH; y++) for (let xx = 0; xx < x; xx++) if (grid[y * GW + xx] === EMPTY) left++;
    out.push(Math.min(left, interior - left) / interior * 100);
  }
  for (let y = BORDER + 1; y < GH - BORDER - 1; y++) {
    let ok = true, top = 0;
    for (let x = 0; x < GW; x++) { const v = grid[y * GW + x]; if (v === WALL) { ok = false; break; } }
    if (!ok) continue;
    for (let yy = 0; yy < y; yy++) for (let x = 0; x < GW; x++) if (grid[yy * GW + x] === EMPTY) top++;
    out.push(Math.min(top, interior - top) / interior * 100);
  }
  return { n: out.length, med: median(out), best: out.length ? Math.max(...out) : 0 };
}

export function measure(i) {
  const L = LEVELS[i];
  const s = buildLevel(i);
  const { grid, interior } = s;
  const nar = narrowness(grid, interior);
  const cuts = straightCuts(grid, interior);
  const enemies = s.enemies;
  const dens = enemies.filter((e) => e.t !== 'light').length / (interior / 1000);
  // obstacles that do not obstruct
  const weak = [];
  for (const e of enemies) {
    if (e.t === 'tack') {
      const nearRail = e.x < BORDER + TACK_R + 0.6 || e.y < BORDER + TACK_R + 0.6
        || e.x > GW - BORDER - TACK_R - 0.6 || e.y > GH - BORDER - TACK_R - 0.6;
      if (nearRail) weak.push('tack-on-rail');
    }
    if (e.t === 'hauler' && interior < 1100) weak.push('hauler-in-a-closet');
  }
  const items = [...s.pickups.map((p) => p.kind), ...s.fixtures.filter((f) => f.prize).map((f) => f.drop)];
  for (const k of items) {
    if (k === 'patch' && !(s.guardMax > 0)) weak.push('patch-without-cover');
    if (k === 'roller' && s.fixtures.length === 0 && interior > 1700) weak.push('roller-on-open-board');
    // an authored spare in the tutorial is taught by touch (the toast says what it did); every
    // other item before its card is a thing the player was never told about
    if (k !== 'spike' && k !== 'spare' && DROP_AT[k] != null && i < DROP_AT[k]) weak.push('item-before-taught:' + k);
  }
  const boss = enemies.some((e) => e.boss);
  const guard = s.guardMax || 0;
  const difficulty = 0.90 * (L.target / 100)
    + 0.60 * Math.min(1.2, dens / 3.2)
    // 90, not 60: every authored cover was rescaled x1.5 when a sector went from five seconds
    // to a minute, and at 60 the term read zero for the whole back half of the campaign.
    + 0.50 * (guard > 0 ? 1 - Math.min(1, guard / 90) : 0)
    + 0.25 * (enemies.length / 5)
    + 0.20 * (s.fixtures.length / 5)
    + 0.12 * (L.shape && L.shape !== 'rect' ? 1 : 0)
    + 0.35 * (boss ? 1 : 0)
    + 0.20 * (1 - Math.min(1, cuts.best / 85))
    + 0.15 * Math.min(1, nar.tightShare * 6);
  return {
    i: i + 1, name: L.name, target: L.target, shape: L.shape || 'rect', interior, dens: +dens.toFixed(2),
    enemies: enemies.length, fixtures: s.fixtures.length, guard, boss,
    wideShare: +nar.wideShare.toFixed(3), tightShare: +nar.tightShare.toFixed(3),
    cutMed: +cuts.med.toFixed(1), cutBest: +cuts.best.toFixed(1), cuts: cuts.n,
    items, weak, difficulty: +difficulty.toFixed(3),
  };
}

export function curve(rows) {
  const d = rows.map((r) => r.difficulty);
  const spikes = d.map((v, i) => {
    const nb = []; for (let k = Math.max(0, i - 5); k < Math.min(d.length, i + 6); k++) if (k !== i) nb.push(d[k]);
    const base = median(nb); return base > 0 ? v / base : 1;
  });
  const chapters = []; for (let k = 0; k * 50 < d.length; k++) chapters.push(+median(d.slice(k * 50, k * 50 + 50)).toFixed(2));
  const blocks = []; for (let b = 0; b * 10 < d.length; b++) { const seg = d.slice(b * 10, b * 10 + 10); blocks.push(+(Math.max(...seg) - Math.min(...seg)).toFixed(2)); }
  const drops = chapters.map((v, k) => (k && v < chapters[k - 1] ? k + 1 : 0)).filter(Boolean);
  return { spikes, chapters, drops, blockSpread: +median(blocks).toFixed(2), worst: spikes.map((v, i) => [+v.toFixed(2), i + 1]).sort((a, b) => b[0] - a[0]).slice(0, 6) };
}

if (process.argv[1] && process.argv[1].endsWith('foilcut-measure.mjs')) {
  const only = (process.argv.find((a) => a.startsWith('--only')) || '').split('=')[1];
  const idx = only ? only.split(',').map((n) => +n - 1) : LEVELS.map((_, i) => i);
  const rows = idx.map(measure);
  const c = curve(rows);
  const narrow = rows.filter((r) => r.wideShare < 0.88 || r.tightShare > 0.05);
  const weak = rows.filter((r) => r.weak.length);
  const tiny = rows.filter((r) => r.interior < 850);
  const oneCut = rows.filter((r) => r.cutBest > 88 && r.i > 9);
  const tooEasy = rows.filter((r) => r.target < r.cutMed + 8 && r.i > 9);
  console.log('boards', rows.length);
  console.log('NARROW (wide<88% or tight>5%):', narrow.length, narrow.slice(0, 14).map((r) => `${r.i}:${r.shape}/w${Math.round(r.wideShare * 100)}%/t${Math.round(r.tightShare * 100)}%`).join(' '));
  console.log('WEAK items/obstacles:', weak.length, weak.slice(0, 12).map((r) => `${r.i}:${r.weak.join('+')}`).join(' '));
  console.log('TINY (<850):', tiny.map((r) => r.i).join(',') || 'none');
  console.log('ONE-CUT (best>88):', oneCut.map((r) => r.i).join(',') || 'none');
  console.log('TOO-EASY (target<med+8):', tooEasy.map((r) => `${r.i}(t${r.target}/m${r.cutMed})`).join(',') || 'none');
  console.log('CURVE chapters', JSON.stringify(c.chapters), 'drops', c.drops.length ? c.drops : 'NONE',
    '| spikes>=1.5:', c.spikes.filter((v) => v >= 1.5).length, 'worst', c.worst.map(([v, i]) => i + ':' + v).join(' '),
    '| block spread', c.blockSpread);
  const jsonOut = (process.argv.find((a) => a.startsWith('--json')) || '').split('=')[1];
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ rows, curve: c }, null, 1));
}
