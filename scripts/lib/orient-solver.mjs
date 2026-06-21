// ── orient-solver.mjs ──────────────────────────────────────────────────────
// Game-accurate orientation solver + difficulty metric. Refactor of the proven
// scripts/game-solve.mjs core (greedy peel + simulated annealing) into a reusable,
// fast, file-I/O-free library. Uses the REAL game escape rule: an arrow escapes iff
// the entire ray from tip+1 to the board edge is clear of other live arrows.

// deterministic PRNG so batch builds are reproducible
function mulberry32(seed) { let a = seed >>> 0; return () => { a|=0; a=(a+0x6D2B79F5)|0; let t=Math.imul(a^(a>>>15),1|a); t=(t+Math.imul(t^(t>>>7),61|t))^t; return ((t^(t>>>14))>>>0)/4294967296; }; }

export function computeCells(pts, gridW) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(cy*gridW+cx); cx += dx; cy += dy; }
  }
  const last = pts[pts.length-1]; cells.add(last[1]*gridW+last[0]);
  return cells;
}
// must match ESCAPE_DIST in lib/arrowLevels.js — full corridor (blocked by anything in path)
export const ESCAPE_DIST = 99;
export function computeEscRay(pts, gridW, gridH) {
  const tip = pts[pts.length-1], prev = pts[pts.length-2];
  const dx = Math.sign(tip[0]-prev[0]), dy = Math.sign(tip[1]-prev[1]);
  const ray = []; let cx = tip[0]+dx, cy = tip[1]+dy;
  for (let d=0; d<ESCAPE_DIST && cx>=0 && cy>=0 && cx<gridW && cy<gridH; d++) { ray.push(cy*gridW+cx); cx += dx; cy += dy; }
  return ray;
}

// One greedy peel for a given orientation bit-vector. Optionally instrument metrics.
// selfBlk[i][o]=1 means orientation o of arrow i points into its OWN body → never escapable
// (forbidden, so the solver reorients away from it).
function greedyPeel(N, cellSets, raySets, orient, rng, metrics, selfBlk) {
  const cellToArrows = new Map();
  for (let i=0;i<N;i++) for (const c of cellSets[i][orient[i]]) { let s=cellToArrows.get(c); if(!s){s=new Set();cellToArrows.set(c,s);} s.add(i); }
  const alive = new Uint8Array(N).fill(1);
  const order = []; let removed = 0;
  const branching = [];
  for (let round=0; round<N; round++) {
    const escapable = [];
    const idxs = [...Array(N).keys()];
    if (rng) for (let i=idxs.length-1;i>0;i--){ const j=Math.floor(rng()*(i+1)); [idxs[i],idxs[j]]=[idxs[j],idxs[i]]; }
    for (const i of idxs) {
      if (!alive[i]) continue;
      if (selfBlk && selfBlk[i][orient[i]]) continue;   // self-blocking orientation never escapes
      const ray = raySets[i][orient[i]]; let blocked = false;
      for (const cell of ray) { const occ = cellToArrows.get(cell); if (occ) { for (const j of occ) if (j!==i && alive[j]) { blocked=true; break; } } if (blocked) break; }
      if (!blocked) escapable.push(i);
    }
    if (escapable.length === 0) break;
    if (metrics) branching.push(escapable.length);
    const pick = rng ? escapable[Math.floor(rng()*escapable.length)] : escapable[0];
    alive[pick] = 0;
    for (const c of cellSets[pick][orient[pick]]) { const occ=cellToArrows.get(c); if(occ){ occ.delete(pick); if(occ.size===0)cellToArrows.delete(c);} }
    order.push(pick); removed++;
  }
  if (metrics) { metrics.branching = branching; }
  return { removed, order };
}

export function solveOrientations(arrows, gridW, gridH, opts = {}) {
  const { timeoutMs = 1500, greedyStarts = 200, seed = 12345, noSelfBlock = false } = opts;
  const N = arrows.length;
  if (N === 0) return { orient: new Uint8Array(0), solved: true, removed: 0, order: [], stuck: [], ms: 0 };
  const rng = mulberry32(seed);
  const cellSets = [], raySets = [];
  for (let i=0;i<N;i++) { const fp=arrows[i].points, rp=[...fp].reverse();
    cellSets.push([computeCells(fp,gridW), computeCells(rp,gridW)]);
    raySets.push([computeEscRay(fp,gridW,gridH), computeEscRay(rp,gridW,gridH)]); }
  // self-block flags: does this orientation's escape ray pass through its OWN cells?
  let selfBlk = null;
  if (noSelfBlock) { selfBlk = []; for (let i=0;i<N;i++){ const row=[0,0];
    for (let o=0;o<2;o++){ const own=cellSets[i][o]; for(const c of raySets[i][o]){ if(own.has(c)){ row[o]=1; break; } } } selfBlk.push(row); } }
  // seed orientation away from self-blocking ends where one side is clean
  const seedO = new Uint8Array(N);
  if (selfBlk) for(let i=0;i<N;i++){ if(selfBlk[i][0] && !selfBlk[i][1]) seedO[i]=1; }
  const t0 = Date.now();
  let best = new Uint8Array(N), bestScore = -1, bestOrder = [];
  { const o=new Uint8Array(seedO); const r=greedyPeel(N,cellSets,raySets,o,null,null,selfBlk); if(r.removed>bestScore){bestScore=r.removed;best=new Uint8Array(o);bestOrder=r.order;} }
  for (let t=0; t<greedyStarts && bestScore<N; t++) { const o=new Uint8Array(N); for(let i=0;i<N;i++)o[i]=(selfBlk&&selfBlk[i][0]&&!selfBlk[i][1])?1:(selfBlk&&selfBlk[i][1]&&!selfBlk[i][0])?0:(rng()<0.5?0:1); const r=greedyPeel(N,cellSets,raySets,o,rng,null,selfBlk); if(r.removed>bestScore){bestScore=r.removed;best=new Uint8Array(o);bestOrder=r.order;} }
  let cur=new Uint8Array(best), curScore=bestScore;
  while (Date.now()-t0 < timeoutMs && bestScore < N) {
    const elapsed=(Date.now()-t0)/timeoutMs; const temp=Math.max(0.05, 8.0*(1-elapsed));
    const cand=new Uint8Array(cur); const flips=1+Math.floor(rng()*3);
    for(let f=0;f<flips;f++){ const ri=Math.floor(rng()*N); cand[ri]=1-cand[ri]; }
    let score=0,order=[]; for(let t2=0;t2<5;t2++){ const r=greedyPeel(N,cellSets,raySets,cand,rng,null,selfBlk); if(r.removed>score){score=r.removed;order=r.order;} }
    if(score>=N){best=cand;bestScore=N;bestOrder=order;break;}
    const d=score-curScore; if(d>0||rng()<Math.exp(d/temp)){cur=cand;curScore=score; if(score>bestScore){best=new Uint8Array(cand);bestScore=score;bestOrder=order;}}
  }
  // determine stuck set under best orientation (arrows never removed)
  const removedSet = new Set(bestOrder);
  const stuck = []; for(let i=0;i<N;i++) if(!removedSet.has(i)) stuck.push(i);
  return { orient: best, solved: bestScore===N, removed: bestScore, order: bestOrder, stuck, ms: Date.now()-t0,
           _cellSets: cellSets, _raySets: raySets };
}

// Difficulty 0..1 from a solved orientation. Cheap: one instrumented peel.
export function difficulty(arrows, gridW, gridH, orient) {
  const N = arrows.length; if (N===0) return { score:0, band:'EMPTY' };
  const cellSets=[], raySets=[];
  for(let i=0;i<N;i++){ const pts = orient[i]? [...arrows[i].points].reverse() : arrows[i].points;
    cellSets.push([computeCells(pts,gridW)]); raySets.push([computeEscRay(pts,gridW,gridH)]); }
  const o0=new Uint8Array(N); const m={}; const r=greedyPeel(N,cellSets,raySets,o0,null,m);
  const br=m.branching||[]; const depth=br.length||1;
  const escapableAtStart = br[0]||1;
  const forcedSteps = br.filter(b=>b===1).length;
  const avgBranching = br.length? br.reduce((a,b)=>a+b,0)/br.length : 1;
  const hForced = forcedSteps/N;
  const hBranch = 1-Math.min(1,Math.max(0,(avgBranching-1)/Math.max(1,N-1)));
  const hStart = 1-Math.min(1,Math.max(0,(escapableAtStart-1)/Math.max(1,N-1)));
  const score = 0.45*hBranch + 0.30*hStart + 0.25*hForced;
  const band = score<0.20?'TRIVIAL':score<0.45?'EASY':score<0.70?'GOOD':score<0.88?'HARD':'BRUTAL';
  return { score:+score.toFixed(3), band, escapableAtStart, forcedSteps, avgBranching:+avgBranching.toFixed(2), solvedDepth:r.removed };
}
