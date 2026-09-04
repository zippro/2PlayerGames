import { canArrowEscape, getArrowCells } from '/Users/narcadeteknolojiltd.sti./2PlayerGames/lib/arrowLevels.js';
function selfBad(points, gw, gh) {
  const seq = [];
  for (let i = 0; i < points.length - 1; i++) {
    let [x1,y1]=points[i]; const [x2,y2]=points[i+1];
    const dx=Math.sign(x2-x1), dy=Math.sign(y2-y1);
    while (x1!==x2||y1!==y2) { seq.push(x1+','+y1); x1+=dx; y1+=dy; }
  }
  seq.push(points[points.length-1].join(','));
  const own = new Set(seq);
  const cross = seq.length !== own.size;
  const t=points[points.length-1], p=points[points.length-2];
  const dx=Math.sign(t[0]-p[0]), dy=Math.sign(t[1]-p[1]);
  let cx=t[0]+dx, cy=t[1]+dy, block=false;
  while (cx>=0&&cy>=0&&cx<gw&&cy<gh) { if(own.has(cx+','+cy)){block=true;break;} cx+=dx; cy+=dy; }
  return { cross, block };
}
export function check(l) {
  const W=l.gridW, H=l.gridH, issues=[];
  const own=new Set(); let used=0;
  for (const a of l.arrows) {
    if (!a.points || a.points.length < 2) { issues.push('degenerate'); continue; }
    for (const [x,y] of a.points) if (x<0||y<0||x>=W||y>=H) issues.push('oob');
    for (const c of getArrowCells(a)) { if(own.has(c)) issues.push('overlap'); else { own.add(c); used++; } }
  }
  for (const a of l.arrows) {
    const s = selfBad(a.points, W, H);
    if (s.cross) issues.push('selfcross');
    if (s.block) issues.push('selfblock');
  }
  const ids = l.arrows.map(a=>a.id);
  if (new Set(ids).size !== ids.length) issues.push('dupArrowId');
  let left = l.arrows.map(a=>({id:a.id, points:a.points.map(p=>[...p])}));
  let prog = true;
  while (prog) { prog=false; for(let i=0;i<left.length;i++){ if(canArrowEscape(left[i],left,W,H)){left.splice(i,1);prog=true;i--;} } }
  if (left.length) issues.push('STUCK'+left.length);
  return { ok: issues.length===0, issues:[...new Set(issues)], density: used/(W*H), used };
}
export function escapable(l) {
  let left = l.arrows.map(a=>({id:a.id, points:a.points.map(p=>[...p])}));
  const r=[]; let g=left.length*3;
  while (left.length && g-->0) {
    const f = left.filter(a=>canArrowEscape(a,left,l.gridW,l.gridH));
    if (!f.length) break;
    r.push(f.length/left.length);
    const d=f[0].id; left=left.filter(a=>a.id!==d);
  }
  return r.length ? r.reduce((s,v)=>s+v,0)/r.length : 0;
}
export function character(l) {
  let segs=[],hor=0,ver=0,turns=[],lens=[];
  for (const a of l.arrows) {
    let n=0;
    for (let i=0;i<a.points.length-1;i++){
      const[x1,y1]=a.points[i],[x2,y2]=a.points[i+1];
      const d=Math.abs(x2-x1)+Math.abs(y2-y1); segs.push(d); n+=d;
      if(x2!==x1)hor+=d; else ver+=d;
    }
    turns.push(a.points.length-2); lens.push(n+1);
  }
  const m=v=>v.reduce((a,b)=>a+b,0)/v.length;
  return { segMean:m(segs), longShare:100*segs.filter(s=>s>=8).length/segs.length,
           horizontal:100*hor/(hor+ver), turns:m(turns), arrowLen:m(lens) };
}

// Fast validity check. The peel in `check()` above re-derives "every other arrow's cells"
// for every arrow at every step, which costs tens of seconds on a 100-arrow board and made
// a full campaign regeneration impractical. Solvability here comes from the same blocker-
// count peel the escape-ratio evaluator uses; the rest (bounds, overlap, self-block,
// duplicate arrow ids) is linear anyway.
import { prepare, escapeRatio } from './FAST.mjs';

export function checkFast(l) {
  const W = l.gridW, H = l.gridH, issues = [];
  const own = new Set();
  let used = 0;
  for (const a of l.arrows) {
    if (!a.points || a.points.length < 2) { issues.push('degenerate'); continue; }
    for (const [x, y] of a.points) if (x < 0 || y < 0 || x >= W || y >= H) issues.push('oob');
    for (const c of getArrowCells(a)) { if (own.has(c)) issues.push("overlap"); else { own.add(c); used++; } }
  }
  const ids = l.arrows.map((a) => a.id);
  if (new Set(ids).size !== ids.length) issues.push('dupArrowId');
  for (const a of l.arrows) {
    const pts = a.points, t = pts[pts.length - 1], p = pts[pts.length - 2];
    const dx = Math.sign(t[0] - p[0]), dy = Math.sign(t[1] - p[1]);
    const mine = new Set();
    for (let i = 0; i < pts.length - 1; i++) {
      let [x1, y1] = pts[i]; const [x2, y2] = pts[i + 1];
      const sx = Math.sign(x2 - x1), sy = Math.sign(y2 - y1);
      if (x1 !== x2 && y1 !== y2) issues.push('diagonal');
      while (x1 !== x2 || y1 !== y2) { if (mine.has(x1 + ',' + y1)) issues.push('selfcross'); mine.add(x1 + ',' + y1); x1 += sx; y1 += sy; }
    }
    mine.add(t.join(','));
    let cx = t[0] + dx, cy = t[1] + dy;
    while (cx >= 0 && cy >= 0 && cx < W && cy < H) { if (mine.has(cx + ',' + cy)) { issues.push('selfblock'); break; } cx += dx; cy += dy; }
  }
  if (!issues.length) {
    const r = escapeRatio(prepare(l));
    if (!r.solved) issues.push('STUCK');
  }
  return { ok: issues.length === 0, issues: [...new Set(issues)], density: used / (W * H), used };
}
