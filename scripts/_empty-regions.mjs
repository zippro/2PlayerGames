import { createRequire } from 'module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { getArrowCells } = require('../lib/arrowLevels.js');
const lv = JSON.parse(fs.readFileSync(process.env.F, 'utf8'));
const gw = lv.gridW, gh = lv.gridH;
const occ = new Set();
for (const a of lv.arrows) for (const k of getArrowCells(a)) occ.add(k);
const seen = new Set(), comps = [];
for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
  const k = x + ',' + y;
  if (occ.has(k) || seen.has(k)) continue;
  const stack = [[x, y]]; seen.add(k); const cells = [];
  while (stack.length) {
    const [cx, cy] = stack.pop(); cells.push([cx, cy]);
    for (const [nx, ny] of [[cx+1,cy],[cx-1,cy],[cx,cy+1],[cx,cy-1]]) {
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
      const nk = nx + ',' + ny;
      if (!occ.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push([nx, ny]); }
    }
  }
  comps.push(cells);
}
comps.sort((a, b) => b.length - a.length);
const totalEmpty = comps.reduce((s, c) => s + c.length, 0);
console.log(`grid ${gw}x${gh} · empty ${totalEmpty}/${gw*gh} (${Math.round(totalEmpty/(gw*gh)*100)}%)`);
console.log('empty regions (largest first):');
comps.slice(0, 10).forEach((c, i) => {
  const xs = c.map(p => p[0]), ys = c.map(p => p[1]);
  console.log(`  #${i+1}: ${c.length} cells  bbox x[${Math.min(...xs)}-${Math.max(...xs)}] y[${Math.min(...ys)}-${Math.max(...ys)}]`);
});
const big = comps.filter(c => c.length >= 4);
console.log(`regions >= 4 cells (candidate "meaningless emptiness"): ${big.length}`);
