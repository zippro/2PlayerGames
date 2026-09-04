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

// De-fragment: merge two arrows whose endpoints are ADJACENT cells into one path. Adds NO
// new cells (both endpoints already exist) → the picture is unchanged; it only removes the
// arrowhead between them. Targets over-fragmentation (prefer merges involving a 1-cell arrow).
const lenP = points => { let n=0; for(let i=0;i<points.length-1;i++)n+=Math.abs(points[i+1][0]-points[i][0])+Math.abs(points[i+1][1]-points[i][1]); return n; };
const simplifyPts = c => { if(c.length<=2)return c; const s=[c[0]]; for(let j=1;j<c.length-1;j++){const[px,py]=c[j-1],[cx,cy]=c[j],[nx,ny]=c[j+1]; if((cx-px)!==(nx-cx)||(cy-py)!==(ny-cy))s.push(c[j]);} s.push(c[c.length-1]); return s; };
export function defragment(arrowsIn, onlyShort=true){
  let arrows = arrowsIn.map(a=>({ id:a.id, points:a.points.map(p=>[...p]) }));
  for (let pass=0; pass<arrows.length*2; pass++){
    // endpoint index: cell -> { arrow index, atStart }
    const ep = new Map();
    arrows.forEach((a,i)=>{ ep.set(K(a.points[0][0],a.points[0][1]),{i,s:true}); ep.set(K(a.points[a.points.length-1][0],a.points[a.points.length-1][1]),{i,s:false}); });
    let did=false;
    for (let i=0;i<arrows.length && !did;i++){
      const A=arrows[i];
      for (const atStart of [true,false]){
        const eA = atStart? A.points[0] : A.points[A.points.length-1];
        for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
          const nb = ep.get(K(eA[0]+dx, eA[1]+dy));
          if (!nb || nb.i===i) continue;
          const B = arrows[nb.i];
          if (onlyShort && lenP(A.points)>1 && lenP(B.points)>1) continue;   // only de-frag if one is a stub
          const aPath = atStart ? [...A.points].reverse() : A.points.map(p=>[...p]);  // ends at eA
          const bPath = nb.s ? B.points.map(p=>[...p]) : [...B.points].reverse();      // starts at nb endpoint
          const merged = simplifyPts([...aPath, ...bPath]);
          if (!isSimple(merged)) continue;                  // never create a self-crossing arrow
          arrows[i] = { id:A.id, points:merged }; arrows.splice(nb.i,1); did=true; break;
        }
        if (did) break;
      }
    }
    if (!did) break;
  }
  return arrows;
}

const ESCAPE_DIST = 99;   // full corridor (>= any grid dim) — an arrow is blocked by ANYTHING
                          // in its full path, so it never flies over another arrow or itself
const rayToEdge = (points, gridW, gridH) => {
  const tip=points[points.length-1], prev=points[points.length-2];
  const dx=Math.sign(tip[0]-prev[0]), dy=Math.sign(tip[1]-prev[1]); const ray=[];
  let cx=tip[0]+dx, cy=tip[1]+dy; for(let d=0; d<ESCAPE_DIST && cx>=0&&cy>=0&&cx<gridW&&cy<gridH; d++){ ray.push(K(cx,cy)); cx+=dx; cy+=dy; } return ray;
};
// ordered cells of a path
function expandCells(points){ const cells=[]; for(let i=0;i<points.length-1;i++){ let[x1,y1]=points[i]; const[x2,y2]=points[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
  while(x1!==x2||y1!==y2){ cells.push([x1,y1]); x1+=dx;y1+=dy; } } cells.push([...points[points.length-1]]); return cells; }
// split a path at a given cell, dropping that one cell. Keeps only pieces of >= minCells cells — a
// piece shorter than that is a "stub" (a head with barely a body: the exact 1-grid / turning-only
// / head-only arrow the design must avoid), so we discard it rather than keep it. minCells=2 is the
// old behaviour (keep everything); the deadlock splitter passes MIN_ARROW_CELLS to suppress stubs.
function splitAtCell(points, clashKey, minCells=2){ const cells=expandCells(points); const idx=cells.findIndex(c=>K(c[0],c[1])===clashKey); if(idx<0)return [];
  const out=[]; const before=cells.slice(0,idx), after=cells.slice(idx+1);
  if(before.length>=minCells) out.push(simplifyPts(before)); if(after.length>=minCells) out.push(simplifyPts(after)); return out; }
// Minimum cells for a "real" arrow. Arrows below this read as head-only / 1-grid stubs, which the
// user rejects, so the design solver both avoids CREATING them (splitAtCell) and prunes any that
// survive from the trace/overlap-trim/reshape steps before returning. Removal only frees corridors,
// so pruning never breaks the solvability guarantee.
const MIN_ARROW_CELLS = 3;
const pruneStubs = (list) => list.filter(a => cellsOf(a.points).size >= MIN_ARROW_CELLS);
const distToEdge = (points,gridW,gridH)=> rayToEdge(points,gridW,gridH).length;
// a path is simple if it never revisits a cell
function isSimple(points){ const seen=new Set(); for(let i=0;i<points.length-1;i++){ let[x1,y1]=points[i]; const[x2,y2]=points[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
  while(x1!==x2||y1!==y2){ if(seen.has(K(x1,y1)))return false; seen.add(K(x1,y1)); x1+=dx;y1+=dy; } }
  const l=points[points.length-1]; if(seen.has(K(l[0],l[1])))return false; return true; }
// split a self-crossing path into simple pieces at the first revisited cell
function splitSimple(points){
  const cells=[]; for(let i=0;i<points.length-1;i++){ let[x1,y1]=points[i]; const[x2,y2]=points[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    while(x1!==x2||y1!==y2){ cells.push([x1,y1]); x1+=dx;y1+=dy; } } cells.push([...points[points.length-1]]);
  const pieces=[]; let start=0; const seen=new Set();
  for(let i=0;i<cells.length;i++){ const k=K(cells[i][0],cells[i][1]);
    if(seen.has(k)){ if(i-start>=2)pieces.push(cells.slice(start,i)); start=i; seen.clear(); seen.add(k); }
    else seen.add(k); }
  if(cells.length-start>=2)pieces.push(cells.slice(start));
  return pieces.map(simplifyPts);
}

// CONSTRUCTIVE reverse-peel: greedily pick a remaining arrow + orientation whose tip-ray to
// the edge is clear of the OTHER remaining arrows, "peel" it (record orientation, remove its
// cells). The peel order reversed is a valid full-corridor solution → solvable BY CONSTRUCTION.
// On deadlock, drop the longest blocker (rare; only when geometry truly can't peel). O(N²·ray).
export function designSolvable(arrowsIn, gridW, gridH, opts={}){
  let merged = mergeCollinear(arrowsIn, opts.gapDark);
  // split any self-crossing path into simple pieces (an arrow can't occupy a cell twice)
  let arrows = [];
  for (const a of merged){ if(isSimple(a.points)) arrows.push({id:a.id, points:a.points.map(p=>[...p])});
    else for(const piece of splitSimple(a.points)) if(piece.length>=2) arrows.push({id:a.id, points:piece}); }
  const edits = [];
  removeOverlaps(arrows, edits);

  // self-block test for an oriented path: does the head-ray hit its own body?
  const headIntoSelf = (pts)=>{ const own=cellsOf(pts); const ray=rayToEdge(pts, gridW, gridH); for(const c of ray) if(own.has(c)) return true; return false; };
  // reshape true spirals (self-block in BOTH orientations) by shortening until one end is clean
  for (const a of arrows){ let g=0;
    while (g++<30 && lenOf(a.points)>=2 && headIntoSelf(a.points) && headIntoSelf([...a.points].reverse())){
      const np=shortenTail(a.points); if(!np)break; a.points=np; }
  }
  // PREFER REORIENTATION: search for a fully-solvable, self-clean orientation that keeps every
  // arrow (no removal). Only if none exists do we fall through to the reshape/peel path.
  const sa = solveOrientations(arrows, gridW, gridH, { timeoutMs: opts.saMs ?? 1500, noSelfBlock: true });
  if (sa.solved){
    const out = pruneStubs(arrows.map((a,i)=> sa.orient[i] ? { id:a.id, points:[...a.points].reverse() } : { id:a.id, points:a.points }));
    out.forEach((a,i)=>a.id='a'+String(i+1).padStart(2,'0'));
    return { arrows: out, edits, solved:true, removed: out.length, total: arrowsIn.length };
  }

  let remaining = arrows.map(a=>({ id:a.id, points:a.points, cells:cellsOf(a.points) }));
  const oriented = new Map();
  const occ = new Map(); for (const a of remaining) for (const c of a.cells) occ.set(c, a);  // cell -> owner
  const rmArrow = (a)=>{ for(const c of a.cells) if(occ.get(c)===a) occ.delete(c); };
  const recell = (a)=>{ a.cells = cellsOf(a.points); };
  // a ray is clear iff no cell is occupied by ANOTHER arrow AND no cell is the arrow's OWN body
  // (own-body in the ray = the arrow would "pass inside itself" — forbidden)
  const rayClear = (a, pts)=>{ const ray=rayToEdge(pts,gridW,gridH);
    for(const c of ray){ if(a.cells.has(c)) return false; const o=occ.get(c); if(o && o!==a) return false; } return true; };

  const tryPeel = ()=>{ for(let i=0;i<remaining.length;i++){ const a=remaining[i];
    for(const pts of [a.points,[...a.points].reverse()]){ if(rayClear(a,pts)) return {i,pts}; } } return null; };

  let guard = (arrowsIn.length+10)*4;
  while (remaining.length && guard-->0){
    const peel = tryPeel();
    if (peel){ const a=remaining[peel.i]; oriented.set(a.id,peel.pts); rmArrow(a); remaining.splice(peel.i,1); continue; }
    // deadlock: rank by (#other-blockers, self-blocked?). Fix the easiest: shorten the offending
    // blocker, or — if an arrow's BOTH ends point into its own body — shorten that arrow itself.
    let best=null;
    for(const a of remaining){ for(const pts of [a.points,[...a.points].reverse()]){ const ray=rayToEdge(pts,gridW,gridH);
      const others=[]; let self=false; for(const c of ray){ if(a.cells.has(c))self=true; const o=occ.get(c); if(o&&o!==a)others.push(c); }
      const score=others.length+(self?100:0);
      if(!best || score<best.score){ best={a,pts,others,self,score}; } } }
    let acted=false;
    const reshape = (B, atStart)=>{ const np = atStart ? shortenTail(B.points) : shortenTail([...B.points].reverse());
      const fixed = atStart ? np : (np? [...np].reverse() : null);
      if(fixed){ for(const cc of B.cells) if(occ.get(cc)===B) occ.delete(cc); B.points=fixed; recell(B); for(const cc of B.cells) occ.set(cc,B); return true; } return false; };
    if (best && best.others.length){            // open the corridor at the FIRST blocking cell
      const c = best.others[0]; const B = occ.get(c);
      // if c is B's tail/tip endpoint → trim it (cheap). Otherwise SPLIT B at c, keeping BOTH
      // pieces (only one cell is lost) — this preserves density instead of dropping a whole arrow.
      let done=false;
      for (const atStart of [true,false]){ const e = atStart? B.points[0] : B.points[B.points.length-1];
        if (K(e[0],e[1])===c && reshape(B,atStart)){ edits.push({op:'shorten',id:B.id}); done=true; break; } }
      if (!done){ const pieces = splitAtCell(B.points, c, MIN_ARROW_CELLS);
        rmArrow(B); remaining.splice(remaining.indexOf(B),1);
        for (const pp of pieces){ const na={ id:B.id, points:pp, cells:cellsOf(pp) }; remaining.push(na); for(const cc of na.cells) occ.set(cc,na); }
        edits.push({op:'split',id:B.id}); done=true; }
      acted=done;
    } else if (best && best.self){               // self-enclosing arrow: shorten it until it points out
      const B=best.a; if(lenOf(B.points)>=2 && (reshape(B,true)||reshape(B,false))){ edits.push({op:'unloop',id:B.id}); acted=true; }
    }
    if (!acted){ let di=0; for(let i=1;i<remaining.length;i++) if(remaining[i].cells.size<remaining[di].cells.size) di=i;
      const a=remaining[di]; edits.push({op:'drop',id:a.id}); rmArrow(a); remaining.splice(di,1); }
  }
  // any leftover (guard hit) → drop, keeps the guarantee
  for(const a of remaining) edits.push({op:'drop',id:a.id});
  const outArrows = pruneStubs([...oriented.entries()].map(([id,points])=>({id,points})));
  outArrows.forEach((a,i)=>a.id='a'+String(i+1).padStart(2,'0'));
  return { arrows: outArrows, edits, solved:true, removed: outArrows.length, total: arrowsIn.length };
}
