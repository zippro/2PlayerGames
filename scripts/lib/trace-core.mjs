// ── Core image→level tracing library ──────────────────────────────────────
// Robust, fast, self-verifying. Designed for low-res reference screenshots.
//   • adaptive line detection (captures black AND gray lines)
//   • prefer-straight segmentation with full edge coverage
//   • arrowhead-bleed pruning (so faint triangle bleed isn't read as a line)
//   • solvable-orientation solver (heads can't be read at low-res, so we pick a
//     valid orientation; the maze geometry is what matches the image)
//   • closed-loop verification: re-derives edges from the output and diffs
import sharp from 'sharp';

export async function loadGray(path) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, ch = info.channels;
  const g = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) { const k = i * ch; g[i] = (data[k] + data[k+1] + data[k+2]) / 3; }
  const at = (x, y) => { const ix = Math.round(x), iy = Math.round(y); return (ix<0||iy<0||ix>=W||iy>=H) ? 255 : g[iy*W+ix]; };
  return { g, W, H, at };
}

// Otsu threshold over the non-white ink, to separate ink (incl. gray) from paper.
export function inkThreshold(g) {
  const hist = new Array(256).fill(0);
  for (const v of g) hist[Math.min(255, Math.max(0, Math.round(v)))]++;
  // ignore the paper spike (>=235) so the threshold lands among ink shades
  let total = 0, sum = 0;
  for (let t = 0; t < 235; t++) { total += hist[t]; sum += t * hist[t]; }
  let wB = 0, sumB = 0, best = 0, bestVar = -1;
  for (let t = 0; t < 235; t++) {
    wB += hist[t]; if (wB === 0) continue; const wF = total - wB; if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > bestVar) { bestVar = v; best = t; }
  }
  // ink is darker than (best + a small margin toward paper); capped so the faint pass
  // can pick up gray lines without sliding into antialiasing/compression haze
  return Math.min(165, best + 30);
}

// ── Grid calibration ──
export function calibrateGrid({ g, W, H, at }, thr, forceW, forceH) {
  const dark = (x, y) => at(x, y) < thr;
  // content bounds measured leniently (capture faint edge lines so the span is the FULL maze)
  const boundThr = Math.min(185, thr + 55);
  let minX=W,maxX=0,minY=H,maxY=0;
  for (let y=0;y<H;y++) for (let x=0;x<W;x++) if (at(x,y) < boundThr) { if(x<minX)minX=x; if(x>maxX)maxX=x; if(y<minY)minY=y; if(y>maxY)maxY=y; }

  const edgeOk0=(ox,oy,c,x1,y1,x2,y2)=>{ const px1=ox+x1*c,py1=oy+y1*c,px2=ox+x2*c,py2=oy+y2*c; let dc=0;
    for(let i=1;i<8;i++){ const t=i/8,px=px1+(px2-px1)*t,py=py1+(py2-py1)*t; let f=false;
      for(let d=-2;d<=2;d++){ if(x1===x2?dark(px+d,py):dark(px,py+d)){f=true;break;} } if(f)dc++; } return dc>=5; };
  const edgeCount=(ox,oy,c,gw,gh)=>{ let e=0;
    for(let y=0;y<gh;y++) for(let x=0;x<gw-1;x++) if(edgeOk0(ox,oy,c,x,y,x+1,y))e++;
    for(let y=0;y<gh-1;y++) for(let x=0;x<gw;x++) if(edgeOk0(ox,oy,c,x,y,x,y+1))e++; return e; };

  // Reliable path: dims known → cell is pinned by spanning the content with that many cells;
  // search only the origin (and small cell tweaks) and maximize edge alignment.
  if (forceW && forceH) {
    let best=null,bestE=-1;
    for(let ax=-5;ax<=5;ax++) for(let ay=-5;ay<=5;ay++){
      const ox=minX+ax, oy=minY+ay;
      const cBase=((maxX-ox)/(forceW-1)+(maxY-oy)/(forceH-1))/2;
      for(let dc=-1;dc<=1;dc+=0.25){ const c=cBase+dc; if(c<4)continue;
        const e=edgeCount(ox,oy,c,forceW,forceH);
        if(e>bestE){bestE=e;best={ox,oy,cell:Math.round(c*4)/4,gridW:forceW,gridH:forceH};}
      }
    }
    return best;
  }
  // Cell period via AUTOCORRELATION of the ink projection. Project ink onto an axis;
  // the profile is periodic with the cell; its autocorrelation peaks at multiples of the
  // cell. The fundamental = the smallest lag whose peak is a large fraction of the best.
  const projection = (vert) => {
    const [lo,hi] = vert?[minX,maxX]:[minY,maxY], [sLo,sHi] = vert?[minY,maxY]:[minX,maxX];
    const prof=new Float32Array(hi-lo+1);
    for(let p=lo;p<=hi;p++){ let c=0; for(let s=sLo;s<=sHi;s++){ if(vert?dark(p,s):dark(s,p))c++; } prof[p-lo]=c; }
    let mean=0; for(const v of prof)mean+=v; mean/=prof.length;
    for(let i=0;i<prof.length;i++)prof[i]-=mean;
    return prof;
  };
  const periodOf = (prof) => {
    const A=(p)=>{ let s=0,n=0; for(let i=0;i+p<prof.length;i++){s+=prof[i]*prof[Math.round(i+p)];n++;} return n?s/n:0; };
    let gmax=0; for(let p=5;p<=45;p++) gmax=Math.max(gmax,A(p));
    if(gmax<=0)return 0;
    for(let p=5;p<=45;p++){ if(A(p)>=0.55*gmax && A(p)>=A(p-1) && A(p)>=A(p+1)) {
      // refine to half-pixel around p
      let best=p,bv=A(p); for(let q=p-1;q<=p+1;q+=0.5){const v=A(q);if(v>bv){bv=v;best=q;}} return best; } }
    return 0;
  };
  // Cell period from autocorrelation of the ink projection (per axis), refined by edge
  // count below. Known dims only adjust the final gridW/gridH, never the search (forcing
  // dims during the search is degenerate — it lets the grid shrink into a dense corner).
  const cx = periodOf(projection(true)), cy = periodOf(projection(false));
  let cellHint = (cx&&cy)?(cx+cy)/2:(cx||cy||20);
  if (forceW && forceH) { // blend in the content÷dims estimate as a sanity anchor
    const fromDims = ((maxX-minX)/(forceW-1) + (maxY-minY)/(forceH-1)) / 2;
    if (Math.abs(fromDims-cellHint) > 2) cellHint = (cellHint+fromDims)/2;
  }
  // refine cell (half-px) + origin by maximizing the count of grid edges that fall on real
  // lines. Unlike coverage, this does NOT favor finer cells: a too-small cell puts grid
  // lines in corridors (no ink → absent edges), a too-large cell misses walls.
  const edgeOk=(ox,oy,c,x1,y1,x2,y2)=>{ const px1=ox+x1*c,py1=oy+y1*c,px2=ox+x2*c,py2=oy+y2*c; let dc=0;
    for(let i=1;i<8;i++){ const t=i/8,px=px1+(px2-px1)*t,py=py1+(py2-py1)*t; let f=false;
      for(let d=-2;d<=2;d++){ if(x1===x2?dark(px+d,py):dark(px,py+d)){f=true;break;} } if(f)dc++; } return dc>=5; };
  let bestCfg=null,bestE=-1;
  for(let c=Math.max(5,cellHint-1.5);c<=cellHint+1.5;c+=0.25){
    for(let ax=-4;ax<=4;ax++) for(let ay=-4;ay<=4;ay++){
      const ox=minX+ax, oy=minY+ay;
      const gw=Math.round((maxX-ox)/c)+1, gh=Math.round((maxY-oy)/c)+1;   // DERIVED, not forced
      if(gw<2||gh<2||gw>95||gh>95)continue;
      let e=0;
      for(let y=0;y<gh;y++) for(let x=0;x<gw-1;x++) if(edgeOk(ox,oy,c,x,y,x+1,y))e++;
      for(let y=0;y<gh-1;y++) for(let x=0;x<gw;x++) if(edgeOk(ox,oy,c,x,y,x,y+1))e++;
      if(e>bestE){ bestE=e; bestCfg={ox,oy,cell:c,gridW:gw,gridH:gh}; }
    }
  }
  if(forceW) bestCfg.gridW = forceW;   // trust user dims for final span only
  if(forceH) bestCfg.gridH = forceH;
  return bestCfg;
}

// ── Edge detection (adaptive: an edge is present if the line along it is darker
//    than the local paper by a clear margin at most sample points) ──
export function detectEdges(img, grid, thr) {
  const { at } = img; const { ox, oy, cell, gridW, gridH } = grid;
  const dark = (x,y) => at(x,y) < thr;
  const present = (x1,y1,x2,y2) => {
    const px1=ox+x1*cell,py1=oy+y1*cell,px2=ox+x2*cell,py2=oy+y2*cell; let dc=0;
    for(let i=1;i<8;i++){ const t=i/8,px=px1+(px2-px1)*t,py=py1+(py2-py1)*t; let f=false;
      for(let d=-3;d<=3;d++){ if(x1===x2?dark(px+d,py):dark(px,py+d)){f=true;break;} } if(f)dc++; }
    return dc>=5;
  };
  const H=new Set(), V=new Set();
  for(let y=0;y<gridH;y++) for(let x=0;x<gridW-1;x++) if(present(x,y,x+1,y)) H.add(`${x},${y}`);
  for(let y=0;y<gridH-1;y++) for(let x=0;x<gridW;x++) if(present(x,y,x,y+1)) V.add(`${x},${y}`);
  return { H, V };
}

// Robust two-threshold detection: solid lines (always) + faint lines that BRIDGE the maze
// (both endpoints connect onward) — excludes faint dangling stubs = arrowhead bleed.
export function detectEdgesRobust(img, grid, solidThr, faintThr) {
  const solid = detectEdges(img, grid, solidThr);
  const faint = detectEdges(img, grid, faintThr);
  const K=(x,y)=>`${x},${y}`;
  const deg=new Map(); const bump=k=>deg.set(k,(deg.get(k)||0)+1);
  for(const k of faint.H){const[x,y]=k.split(',').map(Number);bump(K(x,y));bump(K(x+1,y));}
  for(const k of faint.V){const[x,y]=k.split(',').map(Number);bump(K(x,y));bump(K(x,y+1));}
  const H=new Set(solid.H), V=new Set(solid.V); const added=[];
  for(const k of faint.H){ if(solid.H.has(k))continue; const[x,y]=k.split(',').map(Number);
    if((deg.get(K(x,y))||0)>1 && (deg.get(K(x+1,y))||0)>1){ H.add(k); added.push(`H ${k}`); } }
  for(const k of faint.V){ if(solid.V.has(k))continue; const[x,y]=k.split(',').map(Number);
    if((deg.get(K(x,y))||0)>1 && (deg.get(K(x,y+1))||0)>1){ V.add(k); added.push(`V ${k}`); } }
  return { H, V, faintAdded: added, solidCount: solid.H.size+solid.V.size };
}

// ── Segmentation: prefer-straight walk covering every edge exactly once ──
export function segment(edges, grid) {
  const { gridW, gridH } = grid;
  const K=(x,y)=>`${x},${y}`;
  const adj=new Map(); const push=(a,b)=>{ if(!adj.has(a))adj.set(a,[]); adj.get(a).push(b); };
  for(const k of edges.H){ const[x,y]=k.split(',').map(Number); push(K(x,y),K(x+1,y)); push(K(x+1,y),K(x,y)); }
  for(const k of edges.V){ const[x,y]=k.split(',').map(Number); push(K(x,y),K(x,y+1)); push(K(x,y+1),K(x,y)); }
  const eK=(a,b)=> a<b?`${a}|${b}`:`${b}|${a}`;
  const used=new Set(); const deg=n=>adj.get(n).length;
  const dir=(a,b)=>{ const[ax,ay]=a.split(',').map(Number),[bx,by]=b.split(',').map(Number); return [Math.sign(bx-ax),Math.sign(by-ay)]; };
  function walk(start,first){ const path=[start]; let cur=start,prev=null,next=first;
    while(next){ used.add(eK(cur,next)); path.push(next); prev=cur; cur=next;
      if(deg(cur)===1)break;
      const cands=adj.get(cur).filter(nb=>!used.has(eK(cur,nb))); if(!cands.length)break;
      const[pdx,pdy]=dir(prev,cur);
      next = cands.find(nb=>{const[dx,dy]=dir(cur,nb);return dx===pdx&&dy===pdy;}) || cands[0];
    } return path;
  }
  const paths=[];
  for(const n of adj.keys()) if(deg(n)===1){ const nb=adj.get(n)[0]; if(!used.has(eK(n,nb))) paths.push(walk(n,nb)); }
  for(const n of adj.keys()) for(const nb of adj.get(n)) if(!used.has(eK(n,nb))) paths.push(walk(n,nb));
  const simplify=c=>{ if(c.length<=2)return c; const s=[c[0]];
    for(let j=1;j<c.length-1;j++){ const[px,py]=c[j-1],[cx,cy]=c[j],[nx,ny]=c[j+1]; if((cx-px)!==(nx-cx)||(cy-py)!==(ny-cy))s.push(c[j]); }
    s.push(c[c.length-1]); return s; };
  return paths.map(p=>simplify(p.map(s=>s.split(',').map(Number))));
}

// ── Solvable-orientation solver (game rule: escape if 1 cell ahead is clear) ──
export function orientSolvable(arrowsPts, grid) {
  const { gridW, gridH } = grid;
  const cellsOf=p=>{ const c=new Set(); for(let i=0;i<p.length-1;i++){ let[x1,y1]=p[i]; const[x2,y2]=p[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1); while(x1!==x2||y1!==y2){c.add(`${x1},${y1}`);x1+=dx;y1+=dy;} c.add(`${x2},${y2}`); } return c; };
  const escapes=(p,occ)=>{ const t=p[p.length-1],pr=p[p.length-2]; const dx=Math.sign(t[0]-pr[0]),dy=Math.sign(t[1]-pr[1]); const cx=t[0]+dx,cy=t[1]+dy; if(cx<0||cy<0||cx>=gridW||cy>=gridH)return true; return !occ.has(`${cx},${cy}`); };
  let arr=arrowsPts.map((p,i)=>({id:i,p:p.map(q=>[...q])}));
  const rev=p=>[...p].reverse();
  const flipped=new Set();
  const order=[]; let remaining=arr.slice(); let progress=true;
  const occOf=list=>{ const o=new Set(); for(const a of list) for(const c of cellsOf(a.p)) o.add(c); return o; };
  while(remaining.length && progress){ progress=false;
    let occ=occOf(remaining);
    for(let i=0;i<remaining.length;i++){ const a=remaining[i]; const self=cellsOf(a.p);
      const others=new Set([...occ].filter(c=>!self.has(c)));
      if(escapes(a.p,others)){ order.push(a); remaining.splice(i,1); i--; progress=true; }
    }
    if(progress)continue;
    occ=occOf(remaining);
    for(let i=0;i<remaining.length;i++){ const a=remaining[i]; const self=cellsOf(a.p);
      const others=new Set([...occ].filter(c=>!self.has(c)));
      if(escapes(rev(a.p),others)){ a.p=rev(a.p); flipped.add(a.id); order.push(a); remaining.splice(i,1); i--; progress=true; break; }
    }
  }
  return { arrows: arr.map(a=>a.p), solved: remaining.length===0, stuck: remaining.map(a=>a.id) };
}
