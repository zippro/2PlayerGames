import { createRequire } from 'module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { getArrowCells, canArrowEscape } = require('../lib/arrowLevels.js');
const lv = JSON.parse(fs.readFileSync(process.env.F, 'utf8'));
const gw = lv.gridW, gh = lv.gridH;
const occ = new Set();
for (const a of lv.arrows) for (const k of getArrowCells(a)) occ.add(k);
function solvable(arrows) { let A = arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) })); let prog = true;
  while (prog) { prog = false; for (let i = 0; i < A.length; i++) { if (canArrowEscape(A[i], A, gw, gh)) { A.splice(i, 1); prog = true; i--; } } } return A.length === 0; }
// region #1 bbox from the analysis: x[2-10] y[13-20]
const [X0,X1,Y0,Y1] = (process.env.BBOX || '2,10,13,20').split(',').map(Number);
const DIRS = [[1,0],[-1,0],[0,1],[0,-1]];
let placeable = 0, tried = 0;
const wins = [];
for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
  if (occ.has(x+','+y)) continue;
  for (const [dx,dy] of DIRS) {
    // a minimal 2-cell straight arrow from (x,y) heading (dx,dy): cells (x,y),(x+dx,y+dy), head (x+dx,y+dy)
    const hx=x+dx, hy=y+dy; if (hx<0||hy<0||hx>=gw||hy>=gh || occ.has(hx+','+hy)) continue;
    tried++;
    const cand = { id:'test', points:[[x,y],[hx,hy]] };
    if (solvable([...lv.arrows, cand])) { placeable++; wins.push(`(${x},${y})->${dx?(dx>0?'R':'L'):(dy>0?'D':'U')}`); }
  }
}
console.log(`region bbox x[${X0}-${X1}] y[${Y0}-${Y1}] — tried ${tried} minimal placements, ${placeable} keep the level solvable`);
if (wins.length) console.log('  e.g.:', wins.slice(0,8).join('  '));
console.log(placeable ? '=> FILLABLE (fill just needs to try harder here)' : '=> NOT fillable — this is mandatory escape space');
