// ─────────────────────────────────────────────────────────────────────────────
// LEVEL QUALITY RULE — the standard every NEW Arrow Sort Out level must pass.
// (2026-07-10, user, for LEVELS-TO-COME only — existing levels are NOT touched.)
//
// Exact requirements the user set:
//   • ZERO 1-cell head-turns   — an arrow that turns then heads out for only 1 cell. Strict.
//   • ≤ ONE_CELL_MAX 1-cell arrows per level — a few tiny straight dashes are OK, not many.
//   • NO emptiness — FILL gaps with LONG arrows (generate them; don't just crop).
//   • NO isolated strays ("two arrows at top, meaningless").
//   • NO monotony ("too many arrows all the same way, no turning").
//   + hard invariants: solvable, no overlap, no self-block, no self-cross, in-bounds.
//
// Pipeline:  refine(level) = autoFix → fillEmptiness → assess
//   autoFix       — extend/drop head-turns to zero, cap 1-cell arrows, drop strays, crop tight.
//   fillEmptiness — add LONG straight arrows in empty space, each with a clear escape ray so the
//                   level stays solvable by construction (reverse-peel), until it's dense.
//   assess        — strict gate; a level that still fails is EXCLUDED + reported (send a new shot).
// ─────────────────────────────────────────────────────────────────────────────
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { getArrowCells, getEscapeDir, canArrowEscape } = require('../../lib/arrowLevels.js');

export const RULES = {
  MIN_HEAD: 2,         // a TURNING arrow's last segment must be >= this (zero 1-cell head-turns)
  MIN_KEEP_LEN: 2,     // 2-cell arrows are LEGITIMATE — 8% of the hand-made 701-900 arrows are
                       //   2-3 cells. The old 4 flagged the studio's own 100%-dense levels.
                       //   2-3 cell nubs) are DELETED and REPLACED with fresh long turning arrows —
                       //   never nudged "one grid longer" (which still leaves a stub).
  ONE_CELL_MAX: 0,     // implied by MIN_KEEP_LEN — zero 1-cell arrows
  FILL_TARGET: 0.40,   // fallback density target (refine() overrides this ADAPTIVELY to the source's
                       //   own density, capped at FILL_CAP, so fixing a level never adds emptiness)
  FILL_CAP: 1.00,      // 100% IS reachable — 159 shipped levels already are, and the mask/snake
                       //   generator hits it reliably. The old 0.88 ceiling capped good levels.
  MIN_GOOD_FILL: 0.80, // measured: the hand-made 701-900 band averages 96% and the campaign
                       //   median is 83%. 0.65 passed levels that read as empty.
  FILL_MIN_LEN: 3,     // fill arrows must VARY, not all be long. Measured over 13,796 hand-made
                       //   arrows: 8% are 2-3 cells, 54% are 4-10, 10% are 23-60 (mean 11.9,
                       //   sd 10.3). A uniform length is what makes a board read as wallpaper.
  LEN_SD_MIN: 6,       // a level whose arrow lengths barely vary is REJECTED as monotonous
  LEN_MAX_MIN: 20,     // at least one long arrow must cross the board
  STRAIGHT_SHARE: [0.10, 0.28], // 0-bend arrows: hand-made run 17.3%. Banning them entirely
                       //   cost 12 points of density and made every board look the same.
  SHAPE_FAMILY_MAX: 0.26, // no single turn-pattern (e.g. 'LL') may exceed this share; the
                       //   rejected batch had 31% U-shapes and read as a repeating texture.
  SPIRAL_SHARE_MIN: 0.12, // arrows that wrap around themselves (LLL/RRR): hand-made 23.5%
  // ── THE ZIGZAG RULE ──────────────────────────────────────────────────────
  // Length and bend COUNT can both match the hand-made boards while the level
  // still reads as machine texture. The tell is how far an arrow runs straight
  // BEFORE it turns. Measured over the hand-made 701-1000 band: 41.3% of all
  // polyline segments are a single cell, mean straight run 2.49 cells. A board
  // that goes much past that is an arrow changing direction almost every cell —
  // it curls into itself in a tiny space instead of making a long sweeping
  // stroke, which is the single most common complaint about generated levels.
  // Thresholds are the 95th percentile of the hand-made 701-1000 band measured
  // SEPARATELY for each board type, so a real hand-made level almost never trips
  // this and only a genuine outlier does.
  SEG1_MAX: 0.45,      // full-rectangle boards: hand-made median 38%, p95 45%
  SEG1_MAX_FIGURE: 0.62, // silhouette boards (moon, walking man, cross...) run higher
                       //   by nature — a narrow limb has no room for a long straight
                       //   run. Hand-made median 42%, p95 61%. A looser bar, not a pass.
  MEAN_SEG_MIN: 2.00,  // mean straight run in cells (hand-made mean 2.49, p05 2.06)
  // The straight-run length distribution of the hand-made boards (1,2,3..8+ cells), measured over
  // 86,817 segments in the 701-1000 band. Reference for the checks above and for tuning SEG_LONG_P —
  // do NOT sample it directly to build arrows, see drawSeg() for why that measured worse.
  SEG_WEIGHTS: [0.413, 0.258, 0.144, 0.075, 0.040, 0.021, 0.014, 0.035],
  SEG_LONG_P: 0.12,    // chance a run goes LONG (6+ cells) when there is room. Hand-made: 7.0% of
                       //   segments are 6+. Tuned above that because a fill only rarely HAS the room,
                       //   so asking more often lands on the measured share. Verify with LQ_bench.
  MIN_FILL: 0.24,      // reject if still below this after filling (couldn't be made dense enough)
  MIX_FILL_TARGET: 0.92, // Mixer default density — mixed boards must come out PACKED, not gappy
                       //   (the adaptive rule used to bottom out at MIN_GOOD_FILL and look broken)
  MAX_DIR_SHARE: 0.50, // most-common escape direction may cover at most this fraction ("different ways")
  LOCAL_CLUSTER_RADIUS: 5, // arrows within this Chebyshev distance count as "neighbours" for LOCAL variety
  LOCAL_CLUSTER_MAX: 2, // flip an arrow when ≥ this many neighbours point the SAME way (breaks "all-down" clumps)
  MIN_TURN_SHARE: 0.45,// at least this fraction of arrows must BEND — forces complex turning levels,
                       //   not boring straight parallel runs (good demo levels sit at 0.47-0.69)
  MIN_STRAIGHT_RUN_OK: true, // (marker) straightness is bounded by MIN_TURN_SHARE above
  MAX_EMPTY_LINE: 0.10,// at most this fraction of rows (and cols) may be fully empty
  MIN_ARROWS: 8, MAX_ARROWS: 260,
  FRAG_MIN_CELLS: 8,   // a disconnected blob smaller than max(this, 6% of cells) is a stray
};

// ── geometry ──
const K = (x,y) => x+','+y;
const segLens = (p) => { const s=[]; for(let i=0;i<p.length-1;i++) s.push(Math.abs(p[i+1][0]-p[i][0])+Math.abs(p[i+1][1]-p[i][1])); return s; };
export const totalLen = (p) => segLens(p).reduce((a,b)=>a+b,0);
export const lastSeg  = (p) => { const s=segLens(p); return s.length?s[s.length-1]:0; };
const hasTurn = (p) => { for(let i=1;i<p.length-1;i++){ const ax=Math.sign(p[i][0]-p[i-1][0]),ay=Math.sign(p[i][1]-p[i-1][1]),bx=Math.sign(p[i+1][0]-p[i][0]),by=Math.sign(p[i+1][1]-p[i][1]); if(ax!==bx||ay!==by) return true; } return false; };
const dirOf = (a) => { const {dx,dy}=getEscapeDir(a); return dy>0?'D':dy<0?'U':dx>0?'R':'L'; };
const isHeadTurn = (a) => hasTurn(a.points) && lastSeg(a.points) < RULES.MIN_HEAD;
const isOneCell  = (a) => totalLen(a.points) === 1;

// ── invariants ──
function overlapFree(arrows){ const o={}; for(const a of arrows) for(const k of getArrowCells(a)){ if(o[k]!=null&&o[k]!==a.id) return false; o[k]=a.id; } return true; }
function selfBlocks(a,gw,gh){ const c=getArrowCells(a),t=a.points[a.points.length-1],{dx,dy}=getEscapeDir(a); let x=t[0]+dx,y=t[1]+dy; while(x>=0&&x<gw&&y>=0&&y<gh){ if(c.has(K(x,y))) return true; x+=dx; y+=dy; } return false; }
function isSimple(p){ const seen=new Set(); for(let i=0;i<p.length-1;i++){ let x=p[i][0],y=p[i][1]; const x2=p[i+1][0],y2=p[i+1][1]; const dx=Math.sign(x2-x),dy=Math.sign(y2-y); while(x!==x2||y!==y2){ const k=K(x,y); if(seen.has(k)) return false; seen.add(k); x+=dx; y+=dy; } } const l=p[p.length-1]; if(seen.has(K(l[0],l[1]))) return false; return true; }
// Ids are normalised to a guaranteed-unique index BEFORE peeling. canArrowEscape() treats "self" as
// "same id", so two arrows sharing an id each ignore the other as a blocker and appear to escape
// through solid geometry — a level with duplicate ids could therefore report SOLVABLE when it is not
// (this is exactly how an unsolvable expanded level passed the editor's check and shipped). Solvability
// depends only on geometry, so index ids are both safe and collision-proof.
function solvable(arrows,gw,gh){ let a=arrows.map((x,i)=>({id:'#'+i,points:x.points.map(q=>[...q])})); let prog=true; while(prog){prog=false; for(let i=0;i<a.length;i++){ if(canArrowEscape(a[i],a,gw,gh)){a.splice(i,1);prog=true;i--;} }} return a.length===0; }
export const duplicateIds=(arrows)=>{ const s=new Set(), d=new Set(); for(const a of arrows){ const k=String(a.id); if(s.has(k)) d.add(k); s.add(k); } return [...d]; };
export const cleanValid = (arrows,gw,gh) => arrows.length>0 && overlapFree(arrows) && arrows.every(a=>!selfBlocks(a,gw,gh)) && arrows.every(a=>isSimple(a.points)) && solvable(arrows,gw,gh);

// ── connected components (4-connectivity over occupied cells) ──
function components(arrows){ const owner=new Map(); arrows.forEach((a,i)=>{ for(const k of getArrowCells(a)) owner.set(k,i); });
  const seen=new Set(), comps=[];
  for(const start of owner.keys()){ if(seen.has(start)) continue; const stack=[start]; let cells=0; const aset=new Set(); seen.add(start);
    while(stack.length){ const k=stack.pop(); cells++; aset.add(owner.get(k)); const [x,y]=k.split(',').map(Number);
      for(const [nx,ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]){ const nk=K(nx,ny); if(owner.has(nk)&&!seen.has(nk)){seen.add(nk);stack.push(nk);} } }
    comps.push({cells,arrows:[...aset]}); }
  return comps;
}

// ── auto-fix ──
function extendHead(p,gw,gh){ const q=p.map(c=>[...c]); const n=q.length,t=q[n-1],pr=q[n-2]; const dx=Math.sign(t[0]-pr[0]),dy=Math.sign(t[1]-pr[1]); const need=RULES.MIN_HEAD-lastSeg(q); const nt=[t[0]+dx*need,t[1]+dy*need]; if(nt[0]<0||nt[1]<0||nt[0]>=gw||nt[1]>=gh) return null; q[n-1]=nt; return q; }

export function autoFix(level, opts={}){
  let gw=level.gridW, gh=level.gridH;
  let arrows=level.arrows.map((a,i)=>({id:a.id||('a'+i),points:a.points.map(p=>[...p])}));
  const log={extended:0,dropped:0,strays:0,cropped:false,filled:0};

  // 1. Fix head-turns on LONG arrows by REVERSING them (the long body becomes the head → a full,
  //    proper arrow, no cells lost). We do NOT extend: nudging a stub "one grid longer" still leaves
  //    a stub, which is exactly what the user rejected.
  log.reversed=0;
  let changed=true;
  while(changed){ changed=false;
    for(let i=0;i<arrows.length;i++){ const a=arrows[i]; if(!isHeadTurn(a)) continue;
      const rp=a.points.slice().reverse();
      if(!isHeadTurn({points:rp})){ const trial=arrows.map((x,j)=>j===i?{id:x.id,points:rp}:x); if(cleanValid(trial,gw,gh)){ arrows=trial; log.reversed++; changed=true; } }
    }
  }
  // 2. DELETE every SHORT (< MIN_KEEP_LEN) or still-head-turning arrow. The fill step then REPLACES
  //    the freed space with fresh LONG, varied, turning arrows — "delete them and create new arrows
  //    which are longer, fill the empty areas, looking different ways."
  { const before=arrows.length; arrows=arrows.filter(a=>totalLen(a.points)>=RULES.MIN_KEEP_LEN && !isHeadTurn(a)); log.dropped+=before-arrows.length; }

  // 3. Isolated strays → drop (small disconnected blobs).
  if(arrows.length){ const totalCells=arrows.reduce((s,a)=>s+getArrowCells(a).size,0); const minComp=Math.max(RULES.FRAG_MIN_CELLS,totalCells*0.06);
    const comps=components(arrows); const keep=new Set(); for(const c of comps) if(c.cells>=minComp) c.arrows.forEach(i=>keep.add(i));
    if(keep.size&&keep.size<arrows.length){ log.strays=arrows.length-keep.size; arrows=arrows.filter((_,i)=>keep.has(i)); }
  }

  // 4. CROP tight to the arrows (kills border emptiness; solvability preserved). Skipped when
  //    opts.crop===false — the interactive editor wants to KEEP the grid and FILL it, not shrink it.
  if(arrows.length && opts.crop!==false){ let mnX=Infinity,mnY=Infinity,mxX=-Infinity,mxY=-Infinity;
    for(const a of arrows) for(const p of a.points){ mnX=Math.min(mnX,p[0]);mnY=Math.min(mnY,p[1]);mxX=Math.max(mxX,p[0]);mxY=Math.max(mxY,p[1]); }
    if(mnX>0||mnY>0||mxX<gw-1||mxY<gh-1){ log.cropped=true; arrows=arrows.map(a=>({id:a.id,points:a.points.map(([x,y])=>[x-mnX,y-mnY])})); gw=mxX-mnX+1; gh=mxY-mnY+1; }
  }
  arrows=arrows.map((a,i)=>({id:'a'+String(i+1).padStart(2,'0'),points:a.points}));
  return { level:{...level,gridW:gw,gridH:gh,arrows}, log };
}

// ── fill empty space with LONG, TURNING arrows (reverse-construction keeps it solvable) ──
const DIRS=[[1,0],[-1,0],[0,1],[0,-1]];
const PERP={ '1,0':[[0,1],[0,-1]], '-1,0':[[0,1],[0,-1]], '0,1':[[1,0],[-1,0]], '0,-1':[[1,0],[-1,0]] };
function occSet(arrows){ const s=new Set(); for(const a of arrows) for(const k of getArrowCells(a)) s.add(k); return s; }
// L-shaped fill: a body run along d1 from the anchor, then a head run >=2 along perpendicular d2,
// with d2's escape ray clear. Prefer these so filled space TURNS (not boring straight lines).
function tryL(ex,ey,d1,d2,gw,gh,occ){
  const [ax,ay]=d1,[bx,by]=d2;
  if(occ.has(K(ex,ey))) return null;
  let cx=ex,cy=ey,body=0; while(true){ const nx=cx+ax,ny=cy+ay; if(nx<0||ny<0||nx>=gw||ny>=gh||occ.has(K(nx,ny))) break; cx=nx; cy=ny; body++; }
  if(body<1) return null;                                    // need a body before the turn
  let hx=cx,hy=cy,head=0; while(true){ const nx=hx+bx,ny=hy+by; if(nx<0||ny<0||nx>=gw||ny>=gh||occ.has(K(nx,ny))) break; hx=nx; hy=ny; head++; }
  if(head<RULES.MIN_HEAD) return null;                       // head segment >=2 (never a head-turn)
  if(body+head < RULES.FILL_MIN_LEN) return null;            // long overall
  let rx=hx+bx,ry=hy+by; while(rx>=0&&ry>=0&&rx<gw&&ry<gh){ if(occ.has(K(rx,ry))) return null; rx+=bx; ry+=by; }
  return { points:[[ex,ey],[cx,cy],[hx,hy]] };
}
function shuffled(a){ a=a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
// Draw a straight-run length in [lo,hi].
// NOT a straight sample of RULES.SEG_WEIGHTS — that was tried and measured WORSE (mean 1.98 vs the
// uniform draw's 2.14). The hand-made 41% one-cell share is what those boards look like when long
// runs are AVAILABLE; replaying that shape inside a cramped fill just truncates to short runs.
// What the fill was actually missing is the tail: the 7% of hand-made segments that run 6+ cells and
// give a board its long sweeping strokes. So: plain spread over the room available, plus that tail.
function drawSeg(lo,hi){
  if(hi<=lo) return lo;
  if(hi>=6 && Math.random()<RULES.SEG_LONG_P) return 6+Math.floor(Math.random()*(hi-5));
  const top=Math.max(lo,Math.min(hi,5));
  return lo+Math.floor(Math.random()*(top-lo+1));
}
// How far a walk could travel from (x,y) in direction d before hitting a wall or a used cell.
function roomFor(x,y,d,gw,gh,occ,used){ let n=0,cx=x,cy=y;
  while(true){ const nx=cx+d[0],ny=cy+d[1],k=K(nx,ny);
    if(nx<0||ny<0||nx>=gw||ny>=gh||occ.has(k)||used.has(k)) break; cx=nx;cy=ny;n++; }
  return n; }
// A self-avoiding orthogonal WALK: 2–4 segments, each PERPENDICULAR to the previous (so every
// segment is a TURN), each a RANDOM length. The head segment is ≥2 with a clear escape ray. This is
// how the "hard points" the trace couldn't read get filled — with zigzag arrows that turn different
// ways at different lengths, never a boring straight run.
function tryWalk(sx,sy,gw,gh,occ,requireRay=true,segCap=5){
  for(let attempt=0; attempt<16; attempt++){
    const used=new Set([K(sx,sy)]); const pts=[[sx,sy]]; let x=sx,y=sy,prev=null;
    const nseg=2+Math.floor(Math.random()*3);            // 2..4 segments = 1..3 turns
    let good=true;
    for(let s=0;s<nseg;s++){
      const isHead=(s===nseg-1);
      const cand=prev ? DIRS.filter(d=>d[0]*prev[0]+d[1]*prev[1]===0) : DIRS;  // perpendicular ⇒ a turn
      let stepped=false;
      // Turn toward the side that has ROOM. Taking the first direction that merely fits is what makes
      // an arrow change direction almost every cell in tight space — the defect players read as the
      // arrow "curling into itself". Roomiest first, with a 1-in-4 swap so boards keep some variety.
      const ranked=shuffled(cand).map(d=>({d, room:roomFor(x,y,d,gw,gh,occ,used)})).sort((a,b)=>b.room-a.room);
      if(ranked.length>1 && Math.random()<0.25){ const t=ranked[0]; ranked[0]=ranked[1]; ranked[1]=t; }
      for(const {d,room:maxStep} of ranked){
        const minStep=isHead?RULES.MIN_HEAD:1;
        if(maxStep<minStep) continue;
        // segCap is a floor on ambition now, not a hard ceiling: the long runs live past it and they
        // are what give a board its sweeping strokes. drawSeg keeps them as rare as the hand-made ones.
        const cap=Math.min(maxStep, isHead?Math.min(6,segCap+1):segCap+4);
        const len=drawSeg(minStep, cap);                                 // hand-made length spread
        let ex=x,ey=y; for(let i=0;i<len;i++){ ex+=d[0]; ey+=d[1]; }
        // requireRay: head's escape ray must be clear NOW (immediately escapable). When false (pocket
        // pass) we skip it and let the caller's solvable() gate decide — the arrow escapes LATER.
        if(isHead && requireRay){ let rx=ex+d[0],ry=ey+d[1],clear=true; while(rx>=0&&ry>=0&&rx<gw&&ry<gh){ const rk=K(rx,ry); if(occ.has(rk)||used.has(rk)){clear=false;break;} rx+=d[0];ry+=d[1]; } if(!clear) continue; }
        let mx=x,my=y; for(let i=0;i<len;i++){ mx+=d[0]; my+=d[1]; used.add(K(mx,my)); }
        pts.push([ex,ey]); x=ex; y=ey; prev=d; stepped=true; break;
      }
      if(!stepped){ good=false; break; }
    }
    if(good && pts.length>=3 && totalLen(pts)>=RULES.FILL_MIN_LEN) return { points:pts };
  }
  return null;
}
// opts.keepEmpty — array of {x,y,w,h} rects (grid coords) the fill must LEAVE ALONE. Used by the Mixer
// so a designer can carve deliberate breathing space; everything OUTSIDE the rects is packed to target.
// Reserved cells are seeded into `occ` (so nothing is ever placed there) but excluded from BOTH sides of
// the density ratio, otherwise the reserved area would count as "filled" and the loop would stop early.
export function fillEmptiness(level, target=RULES.FILL_TARGET, opts={}){
  let {gridW:gw,gridH:gh}=level; let arrows=level.arrows.map(a=>({id:a.id,points:a.points.map(p=>[...p])}));
  let occ=occSet(arrows);
  let reserved=0;
  for(const r of (opts.keepEmpty||[])){
    const x0=Math.max(0,Math.floor(r.x||0)), y0=Math.max(0,Math.floor(r.y||0));
    const x1=Math.min(gw,x0+Math.max(0,Math.floor(r.w||0))), y1=Math.min(gh,y0+Math.max(0,Math.floor(r.h||0)));
    for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++){ const k=K(x,y); if(!occ.has(k)){ occ.add(k); reserved++; } }
  }
  const total=Math.max(1, gw*gh-reserved); let added=0;
  const filledNow=()=>occ.size-reserved;   // arrow cells only
  // Hard TIME BUDGET so a huge grid can never hang the UI: each solvability re-check is O(arrows²), and a
  // big enlarged grid has thousands of empty cells → without this, fill (and expand, which fills a grown
  // grid) could run for minutes. On timeout we stop with whatever we've placed — still valid + solvable.
  const deadline = Date.now() + (opts.deadlineMs || 2500);
  const order=[]; for(let y=0;y<gh;y++) for(let x=0;x<gw;x++) order.push([x,y]);
  const pass=(requireRay)=>{ let tries=0, maxTries=total*(requireRay?10:12);
    // pocket pass builds SHORT contained arrows (segCap 2) so they stay inside the empty region and
    // don't cross into other arrows' escape paths; the open pass can run long zigzags.
    const segCap=requireRay?5:3;
    while(filledNow()/total < target && tries<maxTries){ tries++;
      if((tries & 63)===0 && Date.now()>deadline) break;   // time budget — bail with a valid partial fill
      const [ex,ey]=order[(tries*97)%order.length]; if(occ.has(K(ex,ey))) continue;
      let cand=tryWalk(ex,ey,gw,gh,occ,requireRay,segCap);
      if(!cand && requireRay){ let best=null; for(const d1 of DIRS) for(const d2 of PERP[d1.join(',')]){ const c=tryL(ex,ey,d1,d2,gw,gh,occ); if(c&&(!best||totalLen(c.points)>totalLen(best.points))) best=c; } cand=best; }
      if(cand){ const arrow={id:'__t'+added,points:cand.points}; const trial=[...arrows,arrow];   // temp id: must not collide with an existing id or the id-keyed validity checks below misjudge it (final ids assigned after the passes)
        // A requireRay arrow was built with a CLEAR escape ray over the current board → it's immediately
        // escapable, so adding it can never break solvability (remove it first; the rest is unchanged).
        // Skip the O(arrows²) solvable() check for those — that check was the bottleneck that left big
        // expanded grids nearly EMPTY (it bailed on the time budget after only a few placements).
        const safe = overlapFree(trial) && trial.every(a=>isSimple(a.points)) && !selfBlocks(arrow,gw,gh) && (requireRay || solvable(trial,gw,gh));
        if(safe){ arrows=trial; for(const k of getArrowCells(arrow)) occ.add(k); added++; }
      }
    }
  };
  pass(true);    // 1) immediately-escapable zigzags — fills open regions fast
  pass(false);   // 2) ENCLOSED POCKETS — arrow escapes later; the solvable() gate above keeps it valid
  // opts.keepIds (interactive "Fill spaces"): leave EXISTING arrows byte-identical (same id + order) so
  // the board doesn't visually reshuffle — only the newly-added fill arrows are relabelled. Default
  // renumbers everything (clean output for the generation pipeline).
  // Fill ids must be unique against the ids ALREADY on the level, not restart at f01 every run — the
  // editor's Fill/Expand can run repeatedly on the same board, and a second run used to re-emit f01,
  // f02… colliding with the first run's fill arrows. Duplicate ids are corrupting in the game: removal
  // is `arrows.filter(a => a.id !== tapped)` (one tap deletes BOTH), React keys collide, and the
  // id-keyed escapable/blocked-red Sets collapse — which surfaced as a win firing with arrows still on
  // the board. Skip past any id already in use.
  if(opts.keepIds){ const base=level.arrows.length;
    const used=new Set(level.arrows.map(a=>String(a.id)));
    let n=0;
    arrows=arrows.map((a,i)=>{ if(i<base) return a;
      let id; do { id='f'+String(++n).padStart(2,'0'); } while(used.has(id));
      used.add(id); return {id,points:a.points}; }); }
  else arrows=arrows.map((a,i)=>({id:'a'+String(i+1).padStart(2,'0'),points:a.points}));
  return { level:{...level,gridW:gw,gridH:gh,arrows}, added };
}

// ── SURGICAL "make short arrows + short-head-turns longer" ──────────────────────────────────────────
// ONLY touches arrows that are too short (totalLen < MIN_KEEP_LEN) or head-turns (turn then a <MIN_HEAD
// head). Each is EXTENDED IN PLACE — grow the head forward into free cells (best), else grow the tail
// back, else (head-turn) reverse so the long body becomes the head. Every OTHER arrow is left exactly
// as-is (same id, same order → same colour). Never deletes, never adds, never fills, never renumbers.
export function lengthenShort(level){
  const {gridW:gw,gridH:gh}=level;
  let arrows=level.arrows.map(a=>({id:a.id,points:a.points.map(p=>[...p])}));
  const otherCells=(i)=>{ const s=new Set(); arrows.forEach((b,j)=>{ if(j!==i) for(const k of getArrowCells(b)) s.add(k); }); return s; };
  const okReplace=(i,pts)=>{ const na={id:arrows[i].id,points:pts}; const trial=arrows.map((b,j)=>j===i?na:b);
    return isSimple(pts) && !selfBlocks(na,gw,gh) && overlapFree(trial) && solvable(trial,gw,gh) ? trial : null; };
  let fixed=0;
  for(let i=0;i<arrows.length;i++){
    const a=arrows[i];
    const short=totalLen(a.points)<RULES.MIN_KEEP_LEN, headTurn=isHeadTurn(a);
    if(!short && !headTurn) continue;
    const other=otherCells(i);
    // 1) grow the HEAD forward (escape direction) into free cells
    const {dx,dy}=getEscapeDir(a); let done=false;
    if(dx||dy){ let tip=a.points[a.points.length-1], nx=tip[0], ny=tip[1], grew=0;
      while(grew<8){ const cx=nx+dx, cy=ny+dy; if(cx<0||cy<0||cx>=gw||cy>=gh||other.has(cx+','+cy)) break; nx=cx; ny=cy; grew++;
        const cand=a.points.slice(0,-1).concat([[nx,ny]]);
        if(totalLen(cand)>=RULES.MIN_KEEP_LEN && lastSeg(cand)>=RULES.MIN_HEAD){ const t=okReplace(i,cand); if(t){arrows=t; fixed++; done=true;} break; } }
    }
    if(done) continue;
    // 2) grow the TAIL backward (opposite of the first segment) into free cells
    if(a.points.length>=2){ const p0=a.points[0],p1=a.points[1]; const bx=Math.sign(p0[0]-p1[0]), by=Math.sign(p0[1]-p1[1]);
      if(bx||by){ let nx=p0[0], ny=p0[1], grew=0;
        while(grew<8){ const cx=nx+bx, cy=ny+by; if(cx<0||cy<0||cx>=gw||cy>=gh||other.has(cx+','+cy)) break; nx=cx; ny=cy; grew++;
          const cand=[[nx,ny]].concat(a.points.slice(1));
          if(totalLen(cand)>=RULES.MIN_KEEP_LEN){ const t=okReplace(i,cand); if(t){arrows=t; fixed++; done=true;} break; } } }
    }
    if(done) continue;
    // 3) head-turn with no room to grow → reverse (long body becomes the head)
    if(headTurn){ const rp=a.points.slice().reverse(); if(!isHeadTurn({points:rp})){ const t=okReplace(i,rp); if(t){arrows=t; fixed++;} } }
  }
  const lvl={...level,gridW:gw,gridH:gh,arrows};
  return { level:lvl, fixed, ...assess(lvl) };
}

// ── direction rebalance ──
// autoFix deletes short stubs (often the minority-direction arrows), which can push one escape
// direction over MAX_DIR_SHARE ("too same-way"). Fix WITHOUT losing arrows: REVERSE arrows whose head
// points the dominant way (flip 180°) wherever the reversed arrow is still a proper, solvable arrow.
// Same cells → overlap stays clean; we re-check self-block, head-turn and full solvability each flip.
export function rebalanceDirections(level, opts={}){
  const {gridW:gw,gridH:gh}=level;
  // Designer gap rects (see fillEmptiness): reroute() regrows arrow HEADS up to 8 cells, so without
  // this it happily grew them straight into a reserved region that the seed + fill passes had kept clear.
  const reservedCells=new Set();
  for(const r of (opts.keepEmpty||[])){
    const x0=Math.max(0,Math.floor(r.x||0)), y0=Math.max(0,Math.floor(r.y||0));
    const x1=Math.min(gw,x0+Math.max(0,Math.floor(r.w||0))), y1=Math.min(gh,y0+Math.max(0,Math.floor(r.h||0)));
    for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) reservedCells.add(K(x,y));
  }
  let arrows=level.arrows.map(a=>({id:a.id,points:a.points.map(p=>[...p])}));
  const centroid=(a)=>{ let sx=0,sy=0,n=0; for(const k of getArrowCells(a)){ const [x,y]=k.split(',').map(Number); sx+=x;sy+=y;n++; } return [sx/n,sy/n]; };
  // Reverse arrow i (down↔up / left↔right — same cells, opposite direction) IF the result is still a
  // proper solvable arrow. Returns true on success.
  const flip=(i)=>{ const a=arrows[i], rp=a.points.slice().reverse();
    if(dirOf({points:rp})===dirOf(a)) return false;          // symmetric — reversal wouldn't change dir
    if(isHeadTurn({points:rp})||selfBlocks({points:rp},gw,gh)||!isSimple(rp)) return false;
    const trial=arrows.map((x,j)=>j===i?{id:x.id,points:rp}:x);
    if(!solvable(trial,gw,gh)) return false;
    arrows=trial; return true; };
  // RE-ROUTE arrow i's HEAD to escape a DIFFERENT direction (≠ avoid): keep the body up to an elbow
  // near the tip, then regrow the last segment into a perpendicular lane with a clear escape ray. This
  // is what breaks EDGE clusters — a left-edge column of left-arrows can't be reversed (their ray would
  // cross the whole board) but many CAN bend to escape up/down. Returns the new dir letter or null.
  const reroute=(i,avoid)=>{ const a=arrows[i], P=a.points; if(P.length<2) return null;
    const other=new Set(); arrows.forEach((b,j)=>{ if(j!==i) for(const k of getArrowCells(b)) other.add(k); });
    const T=P[P.length-1], Q=P[P.length-2];
    const sx=Math.sign(T[0]-Q[0]), sy=Math.sign(T[1]-Q[1]);              // last-segment (head) direction
    const segLen=Math.abs(T[0]-Q[0])+Math.abs(T[1]-Q[1]);
    // Bend the HEAD at the tip (back=0 keeps EVERY cell, only adds a perpendicular head), then 1–2 cells
    // back toward the tail if the tip is boxed in. Keeping the long body is what stops reroute from
    // truncating a straight arrow into a stub + leaving a gap. Solvability — NOT an immediately-clear ray
    // — is the escape test, because a dense-board arrow escapes only after its neighbours have peeled off.
    for(let back=0; back<=Math.min(2,segLen-1); back++){
      const elbow=[T[0]-sx*back, T[1]-sy*back];
      const base = back===0 ? P.map(p=>[...p]) : P.slice(0,P.length-1).map(p=>[...p]).concat([elbow]);
      const keepSet=getArrowCells({points: base.length>=2?base:[base[0],base[0]]});
      for(const [dx,dy] of DIRS){
        if(dx===sx && dy===sy) continue;                                // must turn off the incoming segment
        if(dx===-sx && dy===-sy) continue;                              // don't fold back along the body
        const nd = dy>0?'D':dy<0?'U':dx>0?'R':'L'; if(nd===avoid) continue;
        let hx=elbow[0],hy=elbow[1],len=0;
        while(len<8){ const nx=hx+dx,ny=hy+dy,k=nx+','+ny; if(nx<0||ny<0||nx>=gw||ny>=gh||other.has(k)||keepSet.has(k)||reservedCells.has(k)) break; hx=nx;hy=ny;len++; }
        if(len<RULES.MIN_HEAD) continue;
        const np=base.concat([[hx,hy]]), na={id:a.id,points:np};
        if(!isSimple(np)||isHeadTurn(na)||selfBlocks(na,gw,gh)||dirOf(na)===avoid) continue;
        const trial=arrows.map((x,j)=>j===i?na:x);
        if(!overlapFree(trial)||!solvable(trial,gw,gh)) continue;        // solvability is the ONLY escape test
        arrows=trial; return nd;
      }
    }
    return null; };
  // 1) GLOBAL: keep the dominant escape direction under MAX_DIR_SHARE.
  const counts=()=>{ const d={U:0,D:0,L:0,R:0}; for(const a of arrows) d[dirOf(a)]++; return d; };
  const share=(d)=>Math.max(...Object.values(d))/(arrows.length||1);
  let guard=0, cap=arrows.length*2;
  while(share(counts())>RULES.MAX_DIR_SHARE && guard++<cap){
    const d=counts(); const dom=Object.keys(d).reduce((a,b)=>d[a]>=d[b]?a:b);
    let flipped=false;
    for(let i=0;i<arrows.length;i++){ if(dirOf(arrows[i])!==dom) continue; if(flip(i)){ flipped=true; break; } }
    if(!flipped) break;
  }
  // 2) LOCAL: break up CLUSTERS of same-direction arrows — the real "looks like they all point down"
  //    problem. For each arrow, count near neighbours (Chebyshev ≤ RADIUS) pointing the SAME way; if
  //    there are too many, flip THIS one (never below the global gate — a flip that would re-monotone
  //    globally is naturally rejected because it just moves the count, and we re-check the global cap).
  //    Reversal keeps the arrow's cells, so its centroid is stable across flips — compute once.
  const cents=arrows.map(centroid);   // reversal keeps an arrow's cells → centroid is stable across flips
  const R=RULES.LOCAL_CLUSTER_RADIUS, MAXSAME=RULES.LOCAL_CLUSTER_MAX;
  const localSame=(i)=>{ const di=dirOf(arrows[i]); let s=0;
    for(let j=0;j<arrows.length;j++){ if(j===i) continue; if(Math.abs(cents[i][0]-cents[j][0])<=R && Math.abs(cents[i][1]-cents[j][1])<=R && dirOf(arrows[j])===di) s++; } return s; };
  for(let pass=0; pass<5; pass++){ let any=false;
    const order=arrows.map((_,i)=>i).sort((i,j)=>localSame(j)-localSame(i)); // most-clustered first
    for(const i of order){
      const s0=localSame(i); if(s0<MAXSAME) continue;
      const saved=arrows[i].points.map(p=>[...p]), dir0=dirOf(arrows[i]);
      // (a) cheap reverse (down↔up / left↔right) — keeps cells
      if(flip(i)){ if(localSame(i)<s0){ any=true; continue; } arrows=arrows.map((x,j)=>j===i?{id:x.id,points:saved}:x); }
      // (b) re-route the head to a perpendicular escape — the fix for EDGE clusters where reverse can't work
      if(reroute(i,dir0)){ cents[i]=centroid(arrows[i]); if(localSame(i)<s0){ any=true; } else { arrows=arrows.map((x,j)=>j===i?{id:x.id,points:saved}:x); cents[i]=centroid(arrows[i]); } }
    }
    if(!any) break;
  }
  return {...level,arrows};
}

// ── metrics ──
export function stats(level){ const {gridW:gw,gridH:gh,arrows}=level; const dirs={U:0,D:0,L:0,R:0}; let turns=0,occ=0;
  const rowHit=new Array(gh).fill(false),colHit=new Array(gw).fill(false);
  for(const a of arrows){ dirs[dirOf(a)]++; if(hasTurn(a.points))turns++; for(const k of getArrowCells(a)){ occ++; const [x,y]=k.split(',').map(Number); if(y>=0&&y<gh)rowHit[y]=true; if(x>=0&&x<gw)colHit[x]=true; } }
  const n=arrows.length||1;
  return { arrows:arrows.length, grid:`${gw}x${gh}`, maxDirShare:+(Math.max(...Object.values(dirs))/n).toFixed(2),
    turnShare:+(turns/n).toFixed(2), fill:+(occ/(gw*gh)).toFixed(2),
    emptyRows:+(rowHit.filter(v=>!v).length/gh).toFixed(2), emptyCols:+(colHit.filter(v=>!v).length/gw).toFixed(2),
    oneCell:arrows.filter(isOneCell).length, headTurns:arrows.filter(isHeadTurn).length,
    shortArrows:arrows.filter(a=>totalLen(a.points)<RULES.MIN_KEEP_LEN).length,
    minLen:arrows.length?Math.min(...arrows.map(a=>totalLen(a.points))):0,
    avgLen:arrows.length?+(arrows.reduce((s,a)=>s+totalLen(a.points),0)/arrows.length).toFixed(1):0,
    ...segStats(arrows) };
}

// Straight-run statistics: how long an arrow travels before it turns. seg1 is the
// share of polyline segments only one cell long — the zigzag number. See SEG1_MAX.
function segStats(arrows){ let one=0,tot=0,sum=0;
  for(const a of arrows){ const p=a.points;
    for(let i=1;i<p.length;i++){ const n=Math.abs(p[i][0]-p[i-1][0])+Math.abs(p[i][1]-p[i-1][1]);
      if(n>0){ tot++; sum+=n; if(n===1)one++; } } }
  return { seg1: tot?+(one/tot).toFixed(3):0, meanSeg: tot?+(sum/tot).toFixed(2):0 };
}

// ── strict gate ──
export function assess(level){ const s=stats(level), v=[]; const {gridW:gw,gridH:gh,arrows:A}=level;
  if(A.length<RULES.MIN_ARROWS) v.push(`too few arrows (${A.length} < ${RULES.MIN_ARROWS})`);
  if(A.length>RULES.MAX_ARROWS) v.push(`too many arrows (${A.length})`);
  if(s.headTurns>0) v.push(`${s.headTurns} one-cell head-turn(s) — must be zero`);
  if(s.shortArrows>0) v.push(`${s.shortArrows} short arrow(s) < ${RULES.MIN_KEEP_LEN} cells — must be deleted + replaced with long ones`);
  if(s.maxDirShare>RULES.MAX_DIR_SHARE) v.push(`monotone — ${Math.round(s.maxDirShare*100)}% one way (max ${Math.round(RULES.MAX_DIR_SHARE*100)}%)`);
  if(s.turnShare<RULES.MIN_TURN_SHARE) v.push(`too few turns — ${Math.round(s.turnShare*100)}% bend (min ${Math.round(RULES.MIN_TURN_SHARE*100)}%)`);
  if(s.fill<RULES.MIN_FILL) v.push(`too empty — ${Math.round(s.fill*100)}% filled (min ${Math.round(RULES.MIN_FILL*100)}%)`);
  if(s.emptyRows>RULES.MAX_EMPTY_LINE) v.push(`${Math.round(s.emptyRows*100)}% empty rows`);
  if(s.emptyCols>RULES.MAX_EMPTY_LINE) v.push(`${Math.round(s.emptyCols*100)}% empty cols`);
  // VARIETY CHECKS — a level can pass every rule above and still read as wallpaper. These are the
  // properties that separate the hand-made boards from a uniform machine fill (measured over the
  // 701-900 band: length sd 10.3, 17.3% straight, no turn-family above ~12%, 23.5% self-wrapping).
  { const L=A.map(a=>getArrowCells(a).size);
    const mean=L.reduce((x,y)=>x+y,0)/Math.max(1,L.length);
    const sd=Math.sqrt(L.reduce((x,y)=>x+(y-mean)**2,0)/Math.max(1,L.length));
    if(L.length>=12 && sd<RULES.LEN_SD_MIN*0.6 && Math.max(...L)<RULES.LEN_MAX_MIN*1.6)
      v.push(`monotonous — every arrow is about the same length (spread ${sd.toFixed(1)}, min ${RULES.LEN_SD_MIN}); mix short 2-4 cell pieces with long 20+ cell runs`);
    if(L.length>=12 && Math.max(...L)<RULES.LEN_MAX_MIN)
      v.push(`no long arrow — the longest is ${Math.max(...L)} cells (want at least ${RULES.LEN_MAX_MIN}); a board needs a few big runs to give it shape`);
    // ZIGZAG — arrows that change direction almost every cell. A silhouette board
    // (fill well under 100%) gets the looser bar: a narrow limb cannot hold a long run.
    { const isFigure=s.fill<0.99, cap=isFigure?RULES.SEG1_MAX_FIGURE:RULES.SEG1_MAX;
      if(L.length>=8 && s.seg1>cap)
        v.push(`zigzag — ${Math.round(s.seg1*100)}% of segments are a single cell (max ${Math.round(cap*100)}%${isFigure?' for a figure board':''}); arrows curl into themselves instead of running straight before they turn`);
      if(L.length>=8 && s.meanSeg<RULES.MEAN_SEG_MIN && !isFigure)
        v.push(`straight runs too short — ${s.meanSeg} cells between turns (min ${RULES.MEAN_SEG_MIN}, hand-made 2.49)`); }
    const turnsOf=(a)=>{const p=a.points,t=[];for(let i=1;i<p.length-1;i++){const d1=[Math.sign(p[i][0]-p[i-1][0]),Math.sign(p[i][1]-p[i-1][1])],d2=[Math.sign(p[i+1][0]-p[i][0]),Math.sign(p[i+1][1]-p[i][1])];t.push(d1[0]*d2[1]-d1[1]*d2[0]>0?'R':'L');}return t.join('');};
    const T=A.map(turnsOf);
    const straight=T.filter(t=>t==='').length/Math.max(1,T.length);
    if(L.length>=12 && straight>RULES.STRAIGHT_SHARE[1])
      v.push(`too many straight arrows — ${Math.round(straight*100)}% (max ${Math.round(RULES.STRAIGHT_SHARE[1]*100)}%)`);
    const fam={}; for(const t of T) fam[t]=(fam[t]||0)+1;
    const worst=Object.entries(fam).filter(([k])=>k!=='').sort((a,b)=>b[1]-a[1])[0];
    if(L.length>=12 && worst && worst[1]/T.length>RULES.SHAPE_FAMILY_MAX)
      v.push(`repetitive — ${Math.round(100*worst[1]/T.length)}% of arrows are the same '${worst[0]}' shape (max ${Math.round(RULES.SHAPE_FAMILY_MAX*100)}%); vary the turn patterns`);
    const spiral=T.filter(t=>/LLL|RRR/.test(t)).length/Math.max(1,T.length);
    if(L.length>=20 && spiral<RULES.SPIRAL_SHARE_MIN)
      v.push(`too plain — only ${Math.round(spiral*100)}% of arrows wrap around themselves (want ${Math.round(RULES.SPIRAL_SHARE_MIN*100)}%+ spiralling shapes)`);
  }
  for(const a of A) for(const p of a.points) if(!(p[0]>=0&&p[0]<gw&&p[1]>=0&&p[1]<gh)){ v.push('point out of bounds'); break; }
  { const d=duplicateIds(A); if(d.length) v.push(`duplicate arrow id(s): ${d.slice(0,6).join(', ')}${d.length>6?'…':''} — one tap would delete every arrow sharing an id`); }
  if(!overlapFree(A)) v.push('overlap');
  if(A.some(a=>selfBlocks(a,gw,gh))) v.push('self-blocking arrow');
  if(!A.every(a=>isSimple(a.points))) v.push('self-crossing arrow');
  if(!solvable(A,gw,gh)) v.push('UNSOLVABLE');
  return { pass:v.length===0, violations:v, stats:s };
}

export function refine(level, opts={}){
  // Refill to at least the SOURCE's own density (and never below MIN_GOOD_FILL), capped, so removing
  // bad arrows never leaves emptiness — even a big cleared region gets repacked with turning arrows.
  // opts.fillTarget overrides that adaptive target outright (the Mixer packs much denser — a mix seed
  // is sparse by nature, so the adaptive rule bottomed out at MIN_GOOD_FILL and shipped gappy boards).
  // opts.fillDeadlineMs raises fillEmptiness's time budget; opts.keepEmpty reserves designer gaps.
  const target = opts.fillTarget != null
    ? Math.min(RULES.FILL_CAP, Math.max(0.05, Number(opts.fillTarget)))
    : Math.min(RULES.FILL_CAP, Math.max(RULES.MIN_GOOD_FILL, stats(level).fill));
  const f1=autoFix(level, opts);
  const f2=fillEmptiness(f1.level, target, { deadlineMs: opts.fillDeadlineMs, keepEmpty: opts.keepEmpty });
  const f3=rebalanceDirections(f2.level, { keepEmpty: opts.keepEmpty }); const a=assess(f3); // rebalanceDirections returns the level directly (not {level})
  return { level:f3, log:{...f1.log,filled:f2.added,fillTarget:+target.toFixed(2)}, ...a }; }

// ── MIXER ── create a NEW level by blending the arrow SHAPES from 2+ source levels, then refining to
// quality. The output reuses the sources' real arrows (so it "feels" like a hybrid of them) but is
// guaranteed solvable + valid + on-rule: we greedily place source arrows that fit without overlap and
// keep the board solvable, then refine() fills gaps + varies directions + enforces the quality gate.
//   strategy 'blend'  — pool every source arrow, shuffle, place what fits (spatial overlay of shapes).
//   strategy 'splice' — give each source its own vertical band of the target grid (recognisable halves).
// opts: { strategy, gridW, gridH }. Returns { level, pass, violations, stats, seeded }.
export function mixLevels(sources, opts={}) {
  if (!Array.isArray(sources) || !sources.length) return null;
  const src = sources.filter(s => s && Array.isArray(s.arrows) && s.arrows.length);
  if (!src.length) return null;
  const CAP = 44;
  const gw = Math.max(4, Math.min(CAP, opts.gridW || Math.max(...src.map(s=>s.gridW||8))));
  const gh = Math.max(4, Math.min(CAP, opts.gridH || Math.max(...src.map(s=>s.gridH||8))));
  let cands = [];
  if ((opts.strategy||'blend') === 'splice' && src.length >= 2) {
    const n = Math.min(src.length, 4), bandW = gw / n;
    src.slice(0, n).forEach((s, i) => {
      const x0 = Math.round(i * bandW);
      for (const a of s.arrows) { const xs = a.points.map(p=>p[0]); const dx = x0 - Math.min(...xs);
        cands.push({ points: a.points.map(([x,y]) => [x+dx, y]) }); }
    });
  } else {
    for (const s of src) for (const a of s.arrows) cands.push({ points: a.points.map(p=>[...p]) });
  }
  cands = shuffled(cands);
  let placed = [], occ = new Set(), i = 0;
  // Designer gaps must be honoured by the SEED pass too, not just the filler — source arrows are laid
  // down before refine() runs, so without this a mixed board came back with arrows sitting inside the
  // very rect the designer asked to keep clear. Pre-marking the cells as occupied makes every
  // placement check below skip them for free.
  for (const r of (opts.keepEmpty || [])) {
    const x0 = Math.max(0, Math.floor(r.x || 0)), y0 = Math.max(0, Math.floor(r.y || 0));
    const x1 = Math.min(gw, x0 + Math.max(0, Math.floor(r.w || 0))), y1 = Math.min(gh, y0 + Math.max(0, Math.floor(r.h || 0)));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) occ.add(K(x, y));
  }
  for (const c of cands) {
    if (placed.length >= RULES.MAX_ARROWS) break;
    if (!c.points.every(([x,y]) => x>=0 && y>=0 && x<gw && y<gh)) continue;   // fits the target grid
    if (!isSimple(c.points)) continue;
    const cells = getArrowCells({ points: c.points });
    let clash = false; for (const k of cells) if (occ.has(k)) { clash = true; break; }
    if (clash) continue;
    const arrow = { id: 'm'+(i++), points: c.points };
    if (selfBlocks(arrow, gw, gh)) continue;
    const trial = [...placed, arrow];
    if (!solvable(trial, gw, gh)) continue;                                   // never break solvability
    placed = trial; for (const k of cells) occ.add(k);
  }
  // PACK IT SOLID. A mix seed only covers whatever source arrows happened to fit, so refine()'s
  // adaptive target bottomed out at MIN_GOOD_FILL (0.65) — and on a big grid the default 2.5s fill
  // budget expired long before even that, which is what shipped the gappy, broken-looking boards
  // ("çıkartılan levelların içerikleri genelde boşluklu"). Aim near FILL_CAP and give the packer real
  // time (it scales with the cell count), so every grid the mixer uses comes back full of arrows.
  // opts.fillTarget / opts.keepEmpty let the editor dial density and carve deliberate gaps.
  const cells = gw * gh;
  const fillTarget = opts.fillTarget != null ? Number(opts.fillTarget) : RULES.MIX_FILL_TARGET;
  const fillDeadlineMs = opts.fillDeadlineMs || Math.min(20000, Math.max(4000, Math.round(cells * 7)));
  const r = refine({ gridW: gw, gridH: gh, arrows: placed },
    { crop: false, fillTarget, fillDeadlineMs, keepEmpty: opts.keepEmpty }); // fill gaps + vary + gate

  // opts.balanceEdges — EVEN MARGINS on all four sides ("köşelerini eşitle: sağ sol aşağı yukarı eşit").
  // The packer works cell-by-cell and routinely leaves the board lopsided: a fat empty band down one
  // edge and none on the opposite one. This re-centres the whole design inside the grid so the left
  // and right margins match (±1 cell, unavoidable when the slack is odd) and likewise top/bottom.
  // It is a RIGID translation of every arrow, so overlap, self-block, simplicity and solvability are
  // all mathematically preserved — arrows keep their exact relative positions, and an escape ray that
  // reached the border still reaches it. Re-assessed afterwards anyway so reported stats stay honest.
  if (opts.balanceEdges && r && r.level && r.level.arrows.length) {
    const lv = r.level;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const a of lv.arrows) for (const k of getArrowCells(a)) {
      const [x, y] = k.split(',').map(Number);
      if (x < minX) minX = x; if (y < minY) minY = y;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y;
    }
    if (Number.isFinite(minX)) {
      const dx = Math.floor(((lv.gridW - 1 - maxX) - minX) / 2);
      const dy = Math.floor(((lv.gridH - 1 - maxY) - minY) / 2);
      if (dx || dy) {
        const moved = lv.arrows.map(a => ({ id: a.id, points: a.points.map(([x, y]) => [x + dx, y + dy]) }));
        const inBounds = moved.every(a => a.points.every(([x, y]) => x >= 0 && y >= 0 && x < lv.gridW && y < lv.gridH));
        if (inBounds) { const bal = { gridW: lv.gridW, gridH: lv.gridH, arrows: moved }; return { ...r, level: bal, ...assess(bal), seeded: placed.length, balanced: { dx, dy } }; }
      }
    }
  }
  return { ...r, seeded: placed.length };
}
