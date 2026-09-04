import { createRequire } from 'module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { getArrowCells, canArrowEscape } = require('../lib/arrowLevels.js');
const lv = JSON.parse(fs.readFileSync(process.env.F, 'utf8'));
const gw = lv.gridW, gh = lv.gridH;
const occ = new Set();
for (const a of lv.arrows) for (const k of getArrowCells(a)) occ.add(k);
const K = (x,y)=>x+','+y;
function solvable(arrows) { let A = arrows.map(a => ({ id:a.id, points:a.points.map(p=>[...p]) })); let prog=true;
  while (prog){ prog=false; for(let i=0;i<A.length;i++){ if(canArrowEscape(A[i],A,gw,gh)){A.splice(i,1);prog=true;i--;} } } return A.length===0; }
const [X0,X1,Y0,Y1] = (process.env.BBOX||'2,10,13,20').split(',').map(Number);
const DIRS=[[1,0],[-1,0],[0,1],[0,-1]];
const PERP={ '1,0':[[0,1],[0,-1]], '-1,0':[[0,1],[0,-1]], '0,1':[[1,0],[-1,0]], '0,-1':[[1,0],[-1,0]] };
// try L-shaped TURNING arrows: body b cells along d1, head h(>=2) cells along perpendicular d2
let ok=0, tried=0; const wins=[];
for (let y=Y0;y<=Y1;y++) for (let x=X0;x<=X1;x++){
  if (occ.has(K(x,y))) continue;
  for (const d1 of DIRS) for (const d2 of PERP[d1.join(',')]) for (const b of [1,2]) for (const h of [2,3]){
    // corner = (x,y)+b*d1 ; head = corner + h*d2
    const cx=x+d1[0]*b, cy=y+d1[1]*b, hx=cx+d2[0]*h, hy=cy+d2[1]*h;
    // all cells must be empty + in bounds
    const cells=[]; let bad=false;
    for(let i=1;i<=b;i++){ const px=x+d1[0]*i,py=y+d1[1]*i; if(px<0||py<0||px>=gw||py>=gh||occ.has(K(px,py))){bad=true;break;} cells.push([px,py]); }
    if(bad) continue;
    for(let i=1;i<=h;i++){ const px=cx+d2[0]*i,py=cy+d2[1]*i; if(px<0||py<0||px>=gw||py>=gh||occ.has(K(px,py))){bad=true;break;} cells.push([px,py]); }
    if(bad) continue;
    tried++;
    const cand={ id:'t', points:[[x,y],[cx,cy],[hx,hy]] };
    if(solvable([...lv.arrows,cand])){ ok++; wins.push(`(${x},${y}) b${b}h${h}`); }
  }
}
console.log(`region x[${X0}-${X1}] y[${Y0}-${Y1}] — tried ${tried} L-shaped TURNING placements, ${ok} keep solvable`);
if(wins.length) console.log('  e.g.:', wins.slice(0,6).join('  '));
console.log(ok ? '=> TURNING arrows CAN go here (improve fill)' : '=> No turning arrow fits here without breaking the puzzle');
