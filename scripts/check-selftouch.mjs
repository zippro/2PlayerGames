// Detect arrows whose path crosses itself (revisits a cell) or touches itself (two
// non-consecutive cells are adjacent) — both look like "the arrow passes inside itself".
import { LEVELS } from '../lib/arrowLevels.js';

function cellSeq(points){
  const seq=[];
  for(let i=0;i<points.length-1;i++){ let[x1,y1]=points[i]; const[x2,y2]=points[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    while(x1!==x2||y1!==y2){ seq.push(x1+','+y1); x1+=dx; y1+=dy; } }
  seq.push(points[points.length-1].join(',')); return seq;
}
export function selfBad(points, gridW=999, gridH=999){
  const seq=cellSeq(points); const uniq=new Set(seq);
  const cross = seq.length!==uniq.size;                    // path revisits a cell
  // self-block: the head's escape ray runs straight into the arrow's OWN body
  const own=new Set(seq);
  const tip=points[points.length-1], prev=points[points.length-2];
  const dx=Math.sign(tip[0]-prev[0]), dy=Math.sign(tip[1]-prev[1]);
  let cx=tip[0]+dx, cy=tip[1]+dy, block=false;
  while(cx>=0&&cy>=0&&cx<gridW&&cy<gridH){ if(own.has(cx+','+cy)){ block=true; break; } cx+=dx; cy+=dy; }
  return { cross, block };
}

let crossLv=new Set(), blockLv=new Set(), totalCross=0, totalBlock=0;
for(const l of LEVELS){
  for(const a of l.arrows){ const b=selfBad(a.points, l.gridW, l.gridH);
    if(b.cross){ crossLv.add(l.id); totalCross++; }
    if(b.block){ blockLv.add(l.id); totalBlock++; } }
}
console.log(`self-CROSSING arrows: ${totalCross} across ${crossLv.size} levels: ${[...crossLv].sort((a,b)=>a-b).join(',')}`);
console.log(`self-BLOCKING arrows: ${totalBlock} across ${blockLv.size} levels: ${[...blockLv].sort((a,b)=>a-b).join(',')}`);
for(const id of [4,5]){ const l=LEVELS.find(x=>x.id===id); console.log(`\nL${id}:`);
  l.arrows.forEach(a=>{ const b=selfBad(a.points, l.gridW, l.gridH); if(b.cross||b.block) console.log(`  ${a.id}${b.cross?' CROSS':''}${b.block?' BLOCK':''} ${JSON.stringify(a.points)}`); }); }
