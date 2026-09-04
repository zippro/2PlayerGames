// Batch-trace every level that has a reference image, using known grid dims, and validate
// the output against the existing hand-traced data (real accuracy, not just self-consistency).
// Usage: node scripts/trace-batch.mjs [--faint]
import { loadGray, inkThreshold, calibrateGrid, detectEdgesRobust, segment, orientSolvable } from './lib/trace-core.mjs';
import { createRequire } from 'module';
import { existsSync } from 'fs';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');
const useFaint = process.argv.includes('--faint');

const edgesOf = (arrows) => { const H=new Set(),V=new Set();
  for(const a of arrows){ const p=a.points||a; for(let i=0;i<p.length-1;i++){ let[x1,y1]=p[i]; const[x2,y2]=p[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    while(x1!==x2||y1!==y2){ if(dx!==0)H.add(`${Math.min(x1,x1+dx)},${y1}`); else V.add(`${x1},${Math.min(y1,y1+dy)}`); x1+=dx;y1+=dy; } } }
  return {H,V}; };

let okGrid=0, okCover=0, okSolve=0, total=0, sumJaccard=0, totT=0;
console.log('lvl  grid(known→auto)         lines  arrows  cover  solv  vs-existing-lines  ms');
console.log('─'.repeat(82));
for (const lv of LEVELS) {
  const path = `public/level${lv.id}-ref.png`;
  if (!existsSync(path)) continue;
  total++;
  const t0 = Date.now();
  const img = await loadGray(path);
  const thr = inkThreshold(img.g);
  const gridThr = Math.min(thr, 130);
  const autoGrid = calibrateGrid(img, gridThr, null, null);          // auto (no dims)
  const grid = calibrateGrid(img, gridThr, lv.gridW, lv.gridH);      // with known dims
  const edges = detectEdgesRobust(img, grid, gridThr, useFaint ? thr : gridThr);
  let arrows = segment(edges, grid);
  const sol = orientSolvable(arrows, grid); arrows = sol.arrows;
  const ms = Date.now()-t0; totT += ms;
  // self coverage
  const drawn = edgesOf(arrows.map(p=>({points:p})));
  let miss=0,extra=0;
  for(const k of edges.H) if(!drawn.H.has(k)) miss++; for(const k of edges.V) if(!drawn.V.has(k)) miss++;
  for(const k of drawn.H) if(!edges.H.has(k)) extra++; for(const k of drawn.V) if(!edges.V.has(k)) extra++;
  // accuracy vs existing hand-traced lines (Jaccard of edge sets)
  const ex = edgesOf(lv.arrows);
  let inter=0, uni=0; const all=new Set([...edges.H,...ex.H].map(k=>'H'+k).concat([...edges.V,...ex.V].map(k=>'V'+k)));
  for(const k of all){ const t=k[0],kk=k.slice(1); const a=(t==='H'?edges.H:edges.V).has(kk), b=(t==='H'?ex.H:ex.V).has(kk); if(a&&b)inter++; if(a||b)uni++; }
  const jac = uni?inter/uni:1; sumJaccard+=jac;
  const gridMatch = autoGrid.gridW===lv.gridW && autoGrid.gridH===lv.gridH;
  if(gridMatch)okGrid++; if(miss===0&&extra===0)okCover++; if(sol.solved)okSolve++;
  console.log(
    `${String(lv.id).padEnd(4)} ${(lv.gridW+'x'+lv.gridH).padEnd(8)}→${(autoGrid.gridW+'x'+autoGrid.gridH).padEnd(8)}${gridMatch?'✓':'✗'}  `+
    `${String(edges.H.size+edges.V.size).padStart(5)}  ${String(arrows.length).padStart(5)}  `+
    `${(miss===0&&extra===0?'  ✓ ':' '+miss+'/'+extra)}  ${sol.solved?'✓':'✗'}    ${(jac*100).toFixed(1).padStart(5)}%           ${ms}`
  );
}
console.log('─'.repeat(82));
console.log(`${total} levels | grid-auto-correct ${okGrid}/${total} | coverage✓ ${okCover}/${total} | solvable✓ ${okSolve}/${total} | mean line-accuracy ${(100*sumJaccard/total).toFixed(1)}% | avg ${(totT/total).toFixed(0)}ms`);
