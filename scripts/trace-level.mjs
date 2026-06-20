// ── trace-level.mjs ── Convert a reference screenshot into a level, self-verified.
// Usage: node scripts/trace-level.mjs public/level100-ref.png --id 100 [--w 43 --h 59]
import { loadGray, inkThreshold, calibrateGrid, detectEdges, detectEdgesRobust, segment, orientSolvable } from './lib/trace-core.mjs';
import sharp from 'sharp';

const args = process.argv.slice(2);
const imgPath = args.find(a => !a.startsWith('--'));
const opt = (n, d) => { const i = args.indexOf('--'+n); return i>=0 ? args[i+1] : d; };
const id = parseInt(opt('id','0'));
const forceW = opt('w') ? parseInt(opt('w')) : null;
const forceH = opt('h') ? parseInt(opt('h')) : null;
const useFaint = args.includes('--faint');   // also capture gray "bridging" lines
const t0 = Date.now();

const img = await loadGray(imgPath);
const thr = inkThreshold(img.g);            // adaptive ink threshold (captures gray lines)
const gridThr = Math.min(thr, 130);          // strict threshold: solid lines → precise grid
const grid = calibrateGrid(img, gridThr, forceW, forceH);
const edges = detectEdgesRobust(img, grid, gridThr, useFaint ? thr : gridThr);
let arrows = segment(edges, grid);
const sol = orientSolvable(arrows, grid);
arrows = sol.arrows;

// ── verify: re-derive edges from the output arrows, diff vs detected ──
const K=(x,y)=>`${x},${y}`;
const drawn={H:new Set(),V:new Set()};
for(const p of arrows){ for(let i=0;i<p.length-1;i++){ let[x1,y1]=p[i]; const[x2,y2]=p[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
  while(x1!==x2||y1!==y2){ if(dx!==0)drawn.H.add(K(Math.min(x1,x1+dx),y1)); else drawn.V.add(K(x1,Math.min(y1,y1+dy))); x1+=dx;y1+=dy; } } }
let lineMiss=0,lineExtra=0;
for(const k of edges.H) if(!drawn.H.has(k)) lineMiss++;
for(const k of edges.V) if(!drawn.V.has(k)) lineMiss++;
for(const k of drawn.H) if(!edges.H.has(k)) lineExtra++;
for(const k of drawn.V) if(!edges.V.has(k)) lineExtra++;

const elapsed = Date.now()-t0;
console.log(`\n══ trace-level: ${imgPath} ══`);
console.log(`grid           ${grid.gridW}×${grid.gridH}  cell=${grid.cell}  origin=(${grid.ox},${grid.oy})  thr=${gridThr}/${thr}`);
console.log(`lines detected ${edges.H.size+edges.V.size}  (${edges.solidCount} solid + ${edges.faintAdded.length} bridging-faint)`);
console.log(`arrows         ${arrows.length}`);
console.log(`coverage       MISSING=${lineMiss}  EXTRA=${lineExtra}   ${lineMiss===0&&lineExtra===0?'✓ output reproduces every detected line':'✗'}`);
console.log(`solvable       ${sol.solved?'✓ YES (0 stuck)':'✗ NO ('+sol.stuck.length+' stuck)'}`);
console.log(`time           ${elapsed}ms`);

// ── emit level block ──
const block = `  { id: ${id}, gridW: ${grid.gridW}, gridH: ${grid.gridH}, arrows: [\n` +
  arrows.map((p,i)=>`    { id: 'a${String(i+1).padStart(2,'0')}', points: [${p.map(q=>`[${q[0]},${q[1]}]`).join(', ')}] },`).join('\n') +
  `\n  ]},`;
const { writeFileSync } = await import('fs');
writeFileSync(`/tmp/level${id}-traced.txt`, block);
writeFileSync(`/tmp/level${id}-traced.json`, JSON.stringify({id, gridW:grid.gridW, gridH:grid.gridH, arrows:arrows.map((p,i)=>({id:'a'+String(i+1).padStart(2,'0'),points:p}))}));
console.log(`output         /tmp/level${id}-traced.txt  (paste-ready)  +  .json`);

// ── render comparison overlay (our lines red on the reference) ──
const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject:true });
const W=info.width,H=info.height,ch=info.channels;
const out=Buffer.alloc(W*H*4);
for(let i=0;i<W*H;i++){const s=i*ch,d=i*4;out[d]=Math.min(255,data[s]+70);out[d+1]=Math.min(255,data[s+1]+70);out[d+2]=Math.min(255,data[s+2]+70);out[d+3]=255;}
const gp=(gx,gy)=>[grid.ox+gx*grid.cell,grid.oy+gy*grid.cell];
const ln=(ax,ay,bx,by,r,g,b)=>{const L=Math.max(Math.abs(bx-ax),Math.abs(by-ay));for(let i=0;i<=L;i++){const t=L?i/L:0;const x=Math.round(ax+(bx-ax)*t),y=Math.round(ay+(by-ay)*t);if(x<0||y<0||x>=W||y>=H)continue;const d=(y*W+x)*4;out[d]=r;out[d+1]=g;out[d+2]=b;}};
for(const p of arrows){for(let i=0;i<p.length-1;i++){const[a,b]=gp(...p[i]),[c,d]=gp(...p[i+1]);ln(a,b,c,d,220,20,20);}
  const h=p[p.length-1],pr=p[p.length-2];const[hx,hy]=gp(...h);for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const ix=Math.round(hx+dx),iy=Math.round(hy+dy);if(ix<0||iy<0||ix>=W||iy>=H)continue;const di=(iy*W+ix)*4;out[di]=0;out[di+1]=120;out[di+2]=255;}}
await sharp(out,{raw:{width:W,height:H,channels:4}}).png().toFile(`public/level${id}-traced-overlay.png`);
console.log(`overlay        public/level${id}-traced-overlay.png  (red=lines, blue dot=head)`);
