// ── build-level.mjs ────────────────────────────────────────────────────────
// Reference image → complete, guaranteed-solvable, overlap-free level.
//   trace (lines) → designSolvable (constructive reverse-peel) → difficulty + similarity.
import { loadGray, inkThreshold, calibrateGrid, detectEdgesRobust, segment } from './trace-core.mjs';
import { designSolvable, defragment } from './completion.mjs';
import { difficulty } from './orient-solver.mjs';

export async function buildLevel(refPng, id, gridW=null, gridH=null, opts={}){
  const t0 = Date.now();
  const img = await loadGray(refPng);
  const thr = inkThreshold(img.g);
  const gridThr = Math.min(thr, 130);
  const grid = calibrateGrid(img, gridThr, gridW, gridH);
  const edges = detectEdgesRobust(img, grid, gridThr, opts.faint ? thr : gridThr);
  const tracedPaths = segment(edges, grid);
  let tracedArrows = tracedPaths.map((p,i)=>({ id:'t'+i, points:p }));

  // over-fragmented levels (many 1-cell stubs from prefer-straight splitting L-arrows at
  // junctions) get de-fragmented: merge stubs into neighbors — same picture, fewer tiny arrows.
  const lenA = a => { let n=0; for(let i=0;i<a.points.length-1;i++)n+=Math.abs(a.points[i+1][0]-a.points[i][0])+Math.abs(a.points[i+1][1]-a.points[i][1]); return n; };
  const oneCellRatio = tracedArrows.length ? tracedArrows.filter(a=>lenA(a)===1).length/tracedArrows.length : 0;
  const defragged = oneCellRatio > 0.28;
  if (defragged) tracedArrows = defragment(tracedArrows, true);

  // the connecting edge (gx1,gy1)->(gx2,gy2) counts as a real missed line only if it reads dark
  // along most of its length (the 5/7 rule), so arrowhead-tip bleed doesn't trigger a merge
  const lenient = Math.min(185, thr + 30);
  const gapDark = (gx1,gy1,gx2,gy2)=>{ const px1=grid.ox+gx1*grid.cell,py1=grid.oy+gy1*grid.cell,px2=grid.ox+gx2*grid.cell,py2=grid.oy+gy2*grid.cell;
    const vert = gx1===gx2; let dc=0;
    for(let i=1;i<8;i++){ const t=i/8,px=px1+(px2-px1)*t,py=py1+(py2-py1)*t; let f=false;
      for(let d=-2;d<=2;d++){ if(vert?img.at(px+d,py)<lenient:img.at(px,py+d)<lenient){f=true;break;} } if(f)dc++; }
    return dc>=5; };
  const design = designSolvable(tracedArrows, grid.gridW, grid.gridH, { gapDark, saMs: 700 });

  // similarity: IoU of final-level edges vs detected reference edges
  const edgeSet = (arrows)=>{ const H=new Set(),V=new Set();
    for(const a of arrows){ const p=a.points; for(let i=0;i<p.length-1;i++){ let[x1,y1]=p[i];const[x2,y2]=p[i+1];const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
      while(x1!==x2||y1!==y2){ if(dx!==0)H.add(Math.min(x1,x1+dx)+','+y1); else V.add(x1+','+Math.min(y1,y1+dy)); x1+=dx;y1+=dy; } } } return {H,V}; };
  const fin = edgeSet(design.arrows);
  let inter=0, uni=0;
  for (const s of ['H','V']){ const all=new Set([...edges[s],...fin[s]]); for(const k of all){ const a=edges[s].has(k),b=fin[s].has(k); if(a&&b)inter++; if(a||b)uni++; } }
  const similarity = uni? inter/uni : 1;

  const diff = difficulty(design.arrows, grid.gridW, grid.gridH, new Uint8Array(design.arrows.length));
  const drops = design.edits.filter(e=>e.op.startsWith('drop')).length;
  const trims = design.edits.filter(e=>e.op.includes('trim')||e.op==='shorten').length;

  const level = { id, gridW: grid.gridW, gridH: grid.gridH, arrows: design.arrows };
  const report = {
    id, grid:`${grid.gridW}x${grid.gridH}`, gridProvided: !!(gridW&&gridH),
    tracedArrows: tracedArrows.length, finalArrows: design.arrows.length,
    drops, trims, defragged, similarity:+(similarity*100).toFixed(1),
    difficulty: diff.score, band: diff.band,
    ms: Date.now()-t0, status: drops===0 ? 'faithful' : (similarity>=0.85 ? 'completed' : 'reworked'),
  };
  return { level, report };
}

// Serialize a level object to the arrowLevels.js block format.
export function levelToBlock(level){
  const arrows = level.arrows.map((a,i)=>`    { id: 'a${String(i+1).padStart(2,'0')}', points: [${a.points.map(p=>`[${p[0]},${p[1]}]`).join(', ')}] },`).join('\n');
  return `  // ── Level ${level.id} — ${level.gridW}×${level.gridH}, ${level.arrows.length} arrows (auto-built) ──\n  { id: ${level.id}, gridW: ${level.gridW}, gridH: ${level.gridH}, arrows: [\n${arrows}\n  ]},`;
}
