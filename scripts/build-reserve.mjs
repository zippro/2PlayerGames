// build-reserve.mjs ──────────────────────────────────────────────────────────
// Trace the 50 colour-coded screenshots in app/Screenshots/sub1-50/ into a SEPARATE
// reserve pool using the colour-aware tracer. Each level is verified solvable (game rule)
// + overlap-free before being written to lib/reserveLevels.js.
import { traceLevel } from './lib/color-trace.mjs';
import { levelToBlock } from './lib/build-level.mjs';
import { designSolvable } from './lib/completion.mjs';
import { solve, getArrowCells } from '../lib/arrowLevels.js';
import fs from 'fs';

const SRC = 'app/Screenshots/sub1-50';
const OUT = 'lib/reserveLevels.js';
const levels = [], reports = [];

for (let id = 1; id <= 50; id++) {
  const png = `${SRC}/${id}.png`;
  if (!fs.existsSync(png)) { reports.push({ id, status: 'MISSING' }); continue; }
  try {
    const { level, grid } = await traceLevel(png, id);
    const rawN = level.arrows.length;
    const cellsDisjoint = (arrows) => { const seen = new Set(); for (const a of arrows) for (const c of getArrowCells(a)) { if (seen.has(c)) return false; seen.add(c); } return true; };
    const rawOrder = solve(level.arrows, level.gridW, level.gridH);
    const rawValid = !!rawOrder && rawOrder.length === level.arrows.length && cellsDisjoint(level.arrows);
    let cleaned;
    if (rawValid) {
      // The raw trace is already solvable + overlap-free → keep it pristine (faithful to the screenshot).
      cleaned = { id, gridW: level.gridW, gridH: level.gridH, arrows: level.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points })) };
    } else {
      // Clean to guaranteed solvable + overlap-free (trims/orients/drops as needed).
      const design = designSolvable(level.arrows.map((a, i) => ({ id: 't' + i, points: a.points })), level.gridW, level.gridH, { saMs: 300 });
      cleaned = { id, gridW: level.gridW, gridH: level.gridH, arrows: design.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points })) };
    }
    const order = solve(cleaned.arrows, cleaned.gridW, cleaned.gridH);
    const solvable = !!order && order.length === cleaned.arrows.length;
    const seen = new Set(); let overlap = false;
    for (const a of cleaned.arrows) for (const c of getArrowCells(a)) { if (seen.has(c)) overlap = true; seen.add(c); }
    const drops = rawN - cleaned.arrows.length;
    const status = (solvable && !overlap) ? 'ok' : 'INVALID';
    reports.push({ id, grid: `${level.gridW}x${level.gridH}`, cell: grid.cell.toFixed(0), raw: rawN, arrows: cleaned.arrows.length, drops, solvable, overlap, status });
    if (status === 'ok') levels.push(cleaned);
  } catch (e) {
    reports.push({ id, status: 'ERROR', err: String(e && e.message || e).slice(0, 120) });
  }
}

const blocks = levels.map(levelToBlock).join('\n');
fs.writeFileSync(OUT,
`// reserveLevels.js — ${levels.length} reserve levels, traced (colour-aware) from ${SRC}/.
// Same shape as LEVELS in arrowLevels.js; each verified solvable + overlap-free at build time.
// A held-back pool, SEPARATE from the 1–300 main progression. ids are reserve-local (1..N).
export const RESERVE_LEVELS = [
${blocks}
];
`);

console.log('id  grid     cell raw→arr drop  status   (low drop = faithful)');
for (const r of reports) {
  if (r.status === 'MISSING' || r.status === 'ERROR') { console.log(`${String(r.id).padStart(2)}  ${r.status} ${r.err || ''}`); continue; }
  const faithful = r.drops <= Math.max(2, r.raw * 0.15) ? '★' : (r.drops <= r.raw * 0.4 ? '·' : '✗');
  console.log(`${String(r.id).padStart(2)}  ${(r.grid || '').padEnd(8)} ${String(r.cell).padStart(3)} ${String(r.raw).padStart(3)}→${String(r.arrows).padStart(3)} ${String(r.drops).padStart(4)}  ${r.status.padEnd(7)} ${faithful}`);
}
const ok = reports.filter(r => r.status === 'ok');
const bad = reports.filter(r => r.status && r.status !== 'ok');
console.log(`\nValid ${ok.length}/50 → ${OUT}.  arrows: total ${ok.reduce((s, r) => s + r.arrows, 0)}, avg ${(ok.reduce((s, r) => s + r.arrows, 0) / Math.max(1, ok.length)).toFixed(1)}`);
if (bad.length) console.log('Problems:', bad.map(r => `${r.id}(${r.status})`).join(', '));
