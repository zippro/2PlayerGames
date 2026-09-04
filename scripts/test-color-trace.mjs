import { traceLevel } from './lib/color-trace.mjs';
import { solve, getArrowCells } from '../lib/arrowLevels.js';

function ascii(level) {
  const W = level.gridW, H = level.gridH;
  const g = Array.from({ length: H + 1 }, () => Array(W + 1).fill('·'));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  level.arrows.forEach((a, i) => {
    const ch = letters[i % letters.length];
    const p = a.points;
    for (let s = 0; s < p.length - 1; s++) {
      let [x, y] = p[s]; const [x2, y2] = p[s + 1]; const dx = Math.sign(x2 - x), dy = Math.sign(y2 - y);
      while (x !== x2 || y !== y2) { if (g[y] && g[y][x] !== undefined) g[y][x] = ch; x += dx; y += dy; }
    }
    const [hx, hy] = p[p.length - 1]; if (g[hy] && g[hy][hx] !== undefined) g[hy][hx] = ch.toLowerCase() === ch ? '*' : ch; // head marker
    if (g[hy]) g[hy][hx] = '#'; // head as '#'
  });
  return g.map(r => r.join('')).join('\n');
}

for (const id of [1, 6]) {
  const { level, grid } = await traceLevel(`app/Screenshots/sub1-50/${id}.png`, id);
  const order = solve(level.arrows, level.gridW, level.gridH);
  const solvable = !!order && order.length === level.arrows.length;
  const seen = new Set(); let ov = 0;
  for (const a of level.arrows) for (const c of getArrowCells(a)) { if (seen.has(c)) ov++; seen.add(c); }
  console.log(`\n══════ Level ${id} ══════`);
  console.log(`cell=${grid.cell.toFixed(1)} sw=${grid.sw} grid=${level.gridW}x${level.gridH} arrows=${level.arrows.length} | solvable=${solvable} overlaps=${ov}`);
  console.log('(# = arrowhead)\n' + ascii(level));
}
