// Diagnostic: does a correct grid recover trace fidelity on the clean sub1-50 shots?
// Sweep a few grid dims per level and report similarity / arrows / drops.
import { buildLevel } from './lib/build-level.mjs';

const tests = [
  { id: 1, grids: [null, [7,5],[8,6],[9,6],[6,5],[10,7]] },
  { id: 6, grids: [null, [10,8],[11,9],[12,9],[9,7],[13,10]] },
];
for (const t of tests) {
  console.log(`\n── Level ${t.id} (app/Screenshots/sub1-50/${t.id}.png) ──`);
  console.log('grid       arrows drops sim%  band');
  for (const g of t.grids) {
    try {
      const { report } = await buildLevel(`app/Screenshots/sub1-50/${t.id}.png`, t.id, g ? g[0] : null, g ? g[1] : null);
      const label = g ? `${g[0]}x${g[1]}` : `auto(${report.grid})`;
      console.log(`${label.padEnd(11)} ${String(report.finalArrows).padStart(4)} ${String(report.drops).padStart(5)}  ${String(report.similarity).padStart(4)} ${report.band}`);
    } catch (e) { console.log(`${(g?`${g[0]}x${g[1]}`:'auto').padEnd(11)} ERROR ${String(e.message||e).slice(0,80)}`); }
  }
}
