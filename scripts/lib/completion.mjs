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

// Merge collinear arrows separated by a 1-cell gap (a missed connection) into one longer
// arrow — reduces over-fragmented 1-cell stubs. Only straight joins, kept cell-disjoint.
const endDir = (points, atStart) => { const i=atStart?0:points.length-1, n=atStart?1:points.length-2;
  return [Math.sign(points[i][0]-points[n][0]), Math.sign(points[i][1]-points[n][1])]; };
export function mergeCollinear(arrowsIn, gapDark){
  let arrows = arrowsIn.map(a=>({ id:a.id, points:a.points.map(p=>[...p]) }));
  for (let pass=0; pass<arrows.length; pass++){
    let merged=false;
    const occ = new Map(); for(const a of arrows) for(const c of cellsOf(a.points)) occ.set(c, a);
    outer:
    for (let i=0;i<arrows.length;i++){
      const A=arrows[i];
      for (const aStart of [true,false]){
        const ae = aStart? A.points[0] : A.points[A.points.length-1];
        const [adx,ady] = endDir(A.points, aStart);              // outward dir at this end
        const gapXY = [ae[0]+adx, ae[1]+ady];
        const gap = K(gapXY[0], gapXY[1]);                       // the 1-cell-gap cell
        const bend = K(ae[0]+adx*2, ae[1]+ady*2);                // where the next arrow would start
        if (occ.has(gap)) continue;                              // gap cell must be unowned
        if (gapDark && !gapDark(ae[0], ae[1], gapXY[0], gapXY[1])) continue; // connecting edge must be a REAL line
        const B = occ.get(bend); if(!B || B===A) continue;
        // B must have an endpoint at bend, continuing straight (collinear)
        for (const bStart of [true,false]){
          const be = bStart? B.points[0] : B.points[B.points.length-1];
          if (be[0]!==ae[0]+adx*2 || be[1]!==ae[1]+ady*2) continue;
          const [bdx,bdy]=endDir(B.points,bStart);
          if (bdx!==-adx || bdy!==-ady) continue;                // B's end points back toward A → collinear
          // build merged path: A (from far end → ae) + gap + B (be → far end)
          const aPath = aStart? [...A.points].reverse() : A.points.map(p=>[...p]);
          const bPath = bStart? B.points.map(p=>[...p]) : [...B.points].reverse();
          const mid = [ae[0]+adx, ae[1]+ady];
          const newPts = [...aPath, mid, ...bPath];
          // simplify collinear vertices
          const s=[newPts[0]]; for(let j=1;j<newPts.length-1;j++){const[px,py]=newPts[j-1],[cx,cy]=newPts[j],[nx,ny]=newPts[j+1]; if((cx-px)!==(nx-cx)||(cy-py)!==(ny-cy))s.push(newPts[j]);} s.push(newPts[newPts.length-1]);
          arrows[i]={id:A.id, points:s}; arrows.splice(arrows.indexOf(B),1); merged=true; break outer;
        }
      }
    }
    if(!merged) break;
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
  let arrows = mergeCollinear(arrowsIn, opts.gapDark).map(a=>({ id:a.id, points:a.points.map(p=>[...p]) }));
  const edits = [];
  removeOverlaps(arrows, edits);
  let remaining = arrows.map(a=>({ id:a.id, points:a.points, cells:cellsOf(a.points) }));
  const oriented = new Map();
  const occ = new Map(); for (const a of remaining) for (const c of a.cells) occ.set(c, a);  // cell -> owner
  const rmArrow = (a)=>{ for(const c of a.cells) if(occ.get(c)===a) occ.delete(c); };
  const recell = (a)=>{ a.cells = cellsOf(a.points); };

  const tryPeel = ()=>{ for(let i=0;i<remaining.length;i++){ const a=remaining[i];
    for(const pts of [a.points,[...a.points].reverse()]){ const ray=rayToEdge(pts,gridW,gridH);
      let clear=true; for(const c of ray){ if(occ.has(c) && occ.get(c)!==a){clear=false;break;} } if(clear) return {i,pts}; } } return null; };

  while (remaining.length){
    const peel = tryPeel();
    if (peel){ const a=remaining[peel.i]; oriented.set(a.id,peel.pts); rmArrow(a); remaining.splice(peel.i,1); continue; }
    // deadlock: pick the arrow nearest escaping (fewest blockers in its best ray), then SHORTEN a
    // blocker whose endpoint sits in that ray to open the corridor. Drop only if nothing helps.
    let best=null;
    for(const a of remaining){ for(const pts of [a.points,[...a.points].reverse()]){ const ray=rayToEdge(pts,gridW,gridH);
      const blockers=[]; for(const c of ray){ const o=occ.get(c); if(o&&o!==a)blockers.push(c); }
      if(!best || blockers.length<best.blockers.length){ best={a,pts,blockers}; } } }
    let acted=false;
    if (best && best.blockers.length){
      const c = best.blockers[0]; const B = occ.get(c);
      // if c is B's tail or tip endpoint, trim it off B (frees the corridor cell)
      for (const atStart of [true,false]){ const e = atStart? B.points[0] : B.points[B.points.length-1];
        if (K(e[0],e[1])===c && lenOf(B.points)>=1){
          const np = atStart ? shortenTail(B.points) : shortenTail([...B.points].reverse());
          const fixed = atStart ? np : (np? [...np].reverse() : null);
          if (fixed){ for(const cc of B.cells) if(occ.get(cc)===B) occ.delete(cc); B.points=fixed; recell(B); for(const cc of B.cells) occ.set(cc,B); edits.push({op:'shorten',id:B.id}); acted=true; break; }
        }
      }
    }
    if (!acted){ // last resort: drop the shortest remaining arrow (loses the least)
      let di=0; for(let i=1;i<remaining.length;i++) if(remaining[i].cells.size<remaining[di].cells.size) di=i;
      const a=remaining[di]; edits.push({op:'drop',id:a.id}); rmArrow(a); remaining.splice(di,1);
    }
  }
  const outArrows = [...oriented.entries()].map(([id,points])=>({id,points}));
  outArrows.forEach((a,i)=>a.id='a'+String(i+1).padStart(2,'0'));
  return { arrows: outArrows, edits, solved:true, removed: outArrows.length, total: arrowsIn.length };
}
