/**
 * EXACT edge-set diff between traced arrows and the reference maze.
 * For every grid edge (between two adjacent intersections) we decide:
 *   - refHas:   is there a dark line along this edge in the reference?
 *   - drawHas:  does any arrow's path cover this edge?
 * Then:
 *   MISSING (red)  = refHas && !drawHas  → a line we still need to add
 *   EXTRA   (blue) = drawHas && !refHas  → a segment we drew that isn't there
 *
 * Output: public/level<ID>-edgediff.png + a printed actionable list.
 * Usage: node scripts/edge-diff.mjs <levelId>
 */
import sharp from 'sharp';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');

const levelId = parseInt(process.argv[2] || '100');
const level = LEVELS.find(l => l.id === levelId);
if (!level) { console.error(`Level ${levelId} not found`); process.exit(1); }

const refPath = `public/level${levelId}-ref.png`;
const { data: refData, info } = await sharp(refPath).raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, ch = info.channels;
const bright = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) { const idx=i*ch; bright[i]=Math.round((refData[idx]+refData[idx+1]+refData[idx+2])/3); }
const isDark = (x, y) => { const ix=Math.round(x),iy=Math.round(y);
  if(ix<0||iy<0||ix>=W||iy>=H)return false; return bright[iy*W+ix]<120; };

// --- grid detection (same as overlay-trace) ---
let minX=W,maxX=0,minY=H,maxY=0;
for(let y=0;y<H;y+=2)for(let x=0;x<W;x+=2)if(isDark(x,y)){if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;}
function findSpacing(scanV){const[lo,hi]=scanV?[minX,maxX]:[minY,maxY];const[sLo,sHi]=scanV?[minY,maxY]:[minX,maxX];let best=[];
  for(let p=lo+(hi-lo)*0.2;p<lo+(hi-lo)*0.8;p+=(hi-lo)*0.08){const tp=Math.round(p);let inD=false,st=0;const lines=[];
    for(let s=sLo;s<=sHi;s++){const d=scanV?isDark(tp,s):isDark(s,tp);if(d&&!inD){st=s;inD=true;}if(!d&&inD){if(s-st<15)lines.push((st+s)/2);inD=false;}}
    if(lines.length>best.length)best=lines;}
  const sp={};for(let i=1;i<best.length;i++){const s=Math.round((best[i]-best[i-1])*2)/2;sp[s]=(sp[s]||0)+1;}
  let bs=30,bc=0;for(const[s,c]of Object.entries(sp))if(c>bc){bc=c;bs=parseFloat(s);}return bs;}
const cellSize=Math.round((findSpacing(true)+findSpacing(false))/2*2)/2;
function edgeDark(ox,oy,cell,x1,y1,x2,y2){const px1=ox+x1*cell,py1=oy+y1*cell,px2=ox+x2*cell,py2=oy+y2*cell;let dc=0;
  for(let i=1;i<8;i++){const t=i/8;const px=px1+(px2-px1)*t,py=py1+(py2-py1)*t;let f=false;
    for(let d=-3;d<=3;d++){if(x1===x2?isDark(px+d,py):isDark(px,py+d)){f=true;break;}}if(f)dc++;}return dc>=5;}
let bestCfg=null,bestE=0;
for(let c=cellSize-2;c<=cellSize+2;c+=0.5)for(let ox=-4;ox<=4;ox++)for(let oy=-4;oy<=4;oy++){
  const X=minX+ox,Y=minY+oy,gw=Math.round((maxX-X)/c)+1,gh=Math.round((maxY-Y)/c)+1;if(gw<3||gh<3||gw>60||gh>60)continue;let e=0;
  for(let y=0;y<gh;y++)for(let x=0;x<gw-1;x++)if(edgeDark(X,Y,c,x,y,x+1,y))e++;
  for(let y=0;y<gh-1;y++)for(let x=0;x<gw;x++)if(edgeDark(X,Y,c,x,y,x,y+1))e++;
  if(e>bestE){bestE=e;bestCfg={offX:X,offY:Y,cell:c,gridW:gw,gridH:gh};}}
const {offX,offY,cell,gridW,gridH}=bestCfg;
console.log(`Grid ${gridW}x${gridH} cell=${cell} origin=(${offX},${offY})`);

// --- reference edge sets ---
const refH=new Set(), refV=new Set();
for(let y=0;y<gridH;y++)for(let x=0;x<gridW-1;x++)if(edgeDark(offX,offY,cell,x,y,x+1,y))refH.add(`${x},${y}`);
for(let y=0;y<gridH-1;y++)for(let x=0;x<gridW;x++)if(edgeDark(offX,offY,cell,x,y,x,y+1))refV.add(`${x},${y}`);

// --- drawn edge sets from arrow points (unit-step each segment) ---
const drawH=new Set(), drawV=new Set();
for(const a of level.arrows){const p=a.points;
  for(let i=0;i<p.length-1;i++){let[x1,y1]=p[i];const[x2,y2]=p[i+1];
    const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    while(x1!==x2||y1!==y2){
      if(dx!==0){const xa=Math.min(x1,x1+dx);drawH.add(`${xa},${y1}`);}
      else{const ya=Math.min(y1,y1+dy);drawV.add(`${x1},${ya}`);}
      x1+=dx;y1+=dy;}}}

// --- diff ---
const miss=[],extra=[];
for(const k of refH)if(!drawH.has(k))miss.push(`H ${k}`);
for(const k of refV)if(!drawV.has(k))miss.push(`V ${k}`);
for(const k of drawH)if(!refH.has(k))extra.push(`H ${k}`);
for(const k of drawV)if(!refV.has(k))extra.push(`V ${k}`);
console.log(`ref edges: ${refH.size+refV.size}  drawn edges: ${drawH.size+drawV.size}`);
console.log(`MISSING (in ref, not drawn): ${miss.length}`);
console.log(miss.join('  '));
console.log(`\nEXTRA (drawn, not in ref): ${extra.length}`);
console.log(extra.join('  '));

// --- render: faint ref, green agreement, red missing, blue extra ---
const S=14, PAD=10; const OW=gridW*S+PAD*2, OH=gridH*S+PAD*2;
const out=Buffer.alloc(OW*OH*4); out.fill(250); for(let i=0;i<OW*OH;i++)out[i*4+3]=255;
function px(gx,gy){return[PAD+gx*S,PAD+gy*S];}
function line(x1,y1,x2,y2,r,g,b,wd=2){const len=Math.max(Math.abs(x2-x1),Math.abs(y2-y1));
  for(let i=0;i<=len;i++){const t=len?i/len:0;const X=Math.round(x1+(x2-x1)*t),Y=Math.round(y1+(y2-y1)*t);
    for(let a=-wd;a<=wd;a++)for(let bb=-wd;bb<=wd;bb++){const ix=X+a,iy=Y+bb;if(ix<0||iy<0||ix>=OW||iy>=OH)continue;
      const di=(iy*OW+ix)*4;out[di]=r;out[di+1]=g;out[di+2]=b;}}}
// agreement (green) first
for(const k of refH){const[x,y]=k.split(',').map(Number);if(drawH.has(k)){const[a,b]=px(x,y),[c,d]=px(x+1,y);line(a,b,c,d,150,210,150,1);}}
for(const k of refV){const[x,y]=k.split(',').map(Number);if(drawV.has(k)){const[a,b]=px(x,y),[c,d]=px(x,y+1);line(a,b,c,d,150,210,150,1);}}
// extra (blue)
for(const e of extra){const[t,k]=e.split(' ');const[x,y]=k.split(',').map(Number);
  const[a,b]=px(x,y),[c,d]=t==='H'?px(x+1,y):px(x,y+1);line(a,b,c,d,40,90,230,2);}
// missing (red) on top
for(const m of miss){const[t,k]=m.split(' ');const[x,y]=k.split(',').map(Number);
  const[a,b]=px(x,y),[c,d]=t==='H'?px(x+1,y):px(x,y+1);line(a,b,c,d,230,30,30,2);}
await sharp(out,{raw:{width:OW,height:OH,channels:4}}).png().toFile(`public/level${levelId}-edgediff.png`);
console.log(`\nSaved public/level${levelId}-edgediff.png  (green=ok, red=missing, blue=extra)`);
