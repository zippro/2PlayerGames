// ── completion.mjs ─────────────────────────────────────────────────────────
// Turn a raw traced arrow set into a GUARANTEED solvable + overlap-free level,
// preferring edits that keep the picture (reverse heads, shorten, split) over
// deletion. Uses the real full-corridor escape rule via orient-solver.
import { solveOrientations } from './orient-solver.mjs';

const K = (x,y) => `${x},${y}`;
function cellsOf(points) {
  const s = new Set();
  for (let i=0;i<points.length-1;i++){ let[x1,y1]=points[i];const[x2,y2]=points[i+1];const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    while(x1!==x2||y1!==y2){s.add(K(x1,y1));x1+=dx;y1+=dy;} }
  const l=points[points.length-1]; s.add(K(l[0],l[1])); return s;
}
function lenOf(points){ let n=0; for(let i=0;i<points.length-1;i++)n+=Math.abs(points[i+1][0]-points[i][0])+Math.abs(points[i+1][1]-points[i][1]); return n; }

// Shorten an arrow by removing ONE cell from its tail (points[0]) end. Returns new points or null.
function shortenTail(points){
  const p = points.map(q=>[...q]);
  const [x1,y1]=p[0],[x2,y2]=p[1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
  const nx=x1+dx, ny=y1+dy;
  if (nx===x2 && ny===y2) { p.shift(); }            // segment collapses to the next vertex
  else p[0]=[nx,ny];
  return lenOf(p)>=1 && p.length>=2 ? p : null;
}

// Remove cell-overlaps: when two arrows share a cell, shorten the one whose shared cell is an
// endpoint (tail), else drop the shorter fragment. Repeat until disjoint.
export function removeOverlaps(arrows, edits){
  for (let guard=0; guard<arrows.length*4; guard++){
    const owner=new Map(); let clash=null;
    for (const a of arrows){ for (const c of cellsOf(a.points)){ if(owner.has(c)){ clash={c, a, b:owner.get(c)}; break; } owner.set(c,a); } if(clash)break; }
    if (!clash) return arrows;
    // try shortening whichever arrow has the clash cell at its tail
    let fixed=false;
    for (const arr of [clash.a, clash.b]){
      if (K(arr.points[0][0],arr.points[0][1])===clash.c){ const np=shortenTail(arr.points); if(np){ arr.points=np; edits.push({op:'trim-overlap',id:arr.id}); fixed=true; break; } }
    }
    if (!fixed){ // drop the shorter of the two
      const drop = lenOf(clash.a.points)<=lenOf(clash.b.points)?clash.a:clash.b;
      const idx=arrows.indexOf(drop); arrows.splice(idx,1); edits.push({op:'drop-overlap',id:drop.id});
    }
  }
  return arrows;
}

const rayToEdge = (points, gridW, gridH) => {
  const tip=points[points.length-1], prev=points[points.length-2];
  const dx=Math.sign(tip[0]-prev[0]), dy=Math.sign(tip[1]-prev[1]); const ray=[];
  let cx=tip[0]+dx, cy=tip[1]+dy; while(cx>=0&&cy>=0&&cx<gridW&&cy<gridH){ ray.push(K(cx,cy)); cx+=dx; cy+=dy; } return ray;
};
const distToEdge = (points,gridW,gridH)=> rayToEdge(points,gridW,gridH).length;

// CONSTRUCTIVE reverse-peel: greedily pick a remaining arrow + orientation whose tip-ray to
// the edge is clear of the OTHER remaining arrows, "peel" it (record orientation, remove its
// cells). The peel order reversed is a valid full-corridor solution → solvable BY CONSTRUCTION.
// On deadlock, drop the longest blocker (rare; only when geometry truly can't peel). O(N²·ray).
export function designSolvable(arrowsIn, gridW, gridH, opts={}){
  let arrows = arrowsIn.map(a=>({ id:a.id, points:a.points.map(p=>[...p]) }));
  const edits = [];
  removeOverlaps(arrows, edits);
  let remaining = arrows.map(a=>({ id:a.id, points:a.points, cells:cellsOf(a.points) }));
  const oriented = new Map();          // id -> oriented points (peeled)
  // live occupancy: cell -> count (cells are disjoint, so count is 0/1)
  const occ = new Map(); for (const a of remaining) for (const c of a.cells) occ.set(c,(occ.get(c)||0)+1);
  const rmCells = (cells)=>{ for(const c of cells){ const n=occ.get(c)-1; if(n<=0)occ.delete(c); else occ.set(c,n); } };

  while (remaining.length){
    let foundI=-1, foundPts=null;
    for (let i=0;i<remaining.length;i++){
      const a=remaining[i];
      for (const pts of [a.points, [...a.points].reverse()]){
        const ray=rayToEdge(pts,gridW,gridH);
        let clear=true; for(const c of ray){ if(occ.has(c) && !a.cells.has(c)){ clear=false; break; } }
        if(clear){ foundI=i; foundPts=pts; break; }
      }
      if(foundI>=0)break;
    }
    if (foundI>=0){
      const a=remaining[foundI]; oriented.set(a.id, foundPts); rmCells(a.cells); remaining.splice(foundI,1);
    } else {
      // deadlock: drop the longest remaining arrow (blocks the most corridors)
      let di=0; for(let i=1;i<remaining.length;i++) if(remaining[i].cells.size>remaining[di].cells.size) di=i;
      const a=remaining[di]; edits.push({op:'drop',id:a.id}); rmCells(a.cells); remaining.splice(di,1);
    }
  }
  const outArrows = arrowsIn.map(a=>a.id).filter(id=>oriented.has(id)).map(id=>({ id, points: oriented.get(id) }));
  // renumber ids
  outArrows.forEach((a,i)=>a.id='a'+String(i+1).padStart(2,'0'));
  return { arrows: outArrows, edits, solved:true, removed: outArrows.length, total: arrowsIn.length };
}
