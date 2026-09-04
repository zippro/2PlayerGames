// Final comparison of our level 100 vs the reference image.
//  A) edge-level: every reference line present in ours and vice-versa (authoritative)
//  B) overlay: our arrows (red) drawn on the reference (gray) — should sit exactly on it
//  C) side-by-side: reference | our render (same style)
import sharp from 'sharp';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');
const lvl = LEVELS.find(l => l.id === 100);
const ox=16, oy=11, cell=10.5, gridW=43, gridH=59;
const { data, info } = await sharp('public/level100-ref.png').raw().toBuffer({ resolveWithObject:true });
const W=info.width, H=info.height, ch=info.channels;
const dk=(x,y)=>{const ix=Math.round(x),iy=Math.round(y);if(ix<0||iy<0||ix>=W||iy>=H)return 0;return ((data[iy*W*ch+ix*ch]+data[iy*W*ch+ix*ch+1]+data[iy*W*ch+ix*ch+2])/3)<120?1:0;};
function edgeDark(x1,y1,x2,y2){const px1=ox+x1*cell,py1=oy+y1*cell,px2=ox+x2*cell,py2=oy+y2*cell;let dc=0;
  for(let i=1;i<8;i++){const t=i/8;const px=px1+(px2-px1)*t,py=py1+(py2-py1)*t;let f=false;
    for(let d=-3;d<=3;d++){if(x1===x2?dk(px+d,py):dk(px,py+d)){f=true;break;}}if(f)dc++;}return dc>=5;}

// ---- A) edge diff ----
const drawH=new Set(),drawV=new Set();
for(const a of lvl.arrows){const p=a.points;for(let i=0;i<p.length-1;i++){let[x1,y1]=p[i];const[x2,y2]=p[i+1];const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);while(x1!==x2||y1!==y2){if(dx!==0)drawH.add(`${Math.min(x1,x1+dx)},${y1}`);else drawV.add(`${x1},${Math.min(y1,y1+dy)}`);x1+=dx;y1+=dy;}}}
let refTot=0,miss=0,extra=0;const refH=new Set(),refV=new Set();
for(let y=0;y<gridH;y++)for(let x=0;x<gridW-1;x++)if(edgeDark(x,y,x+1,y)){refH.add(`${x},${y}`);refTot++;if(!drawH.has(`${x},${y}`))miss++;}
for(let y=0;y<gridH-1;y++)for(let x=0;x<gridW;x++)if(edgeDark(x,y,x,y+1)){refV.add(`${x},${y}`);refTot++;if(!drawV.has(`${x},${y}`))miss++;}
for(const k of drawH)if(!refH.has(k))extra++;for(const k of drawV)if(!refV.has(k))extra++;
console.log(`A) EDGE CHECK: reference lines=${refTot}, ours=${drawH.size+drawV.size}`);
console.log(`   MISSING (in image, not ours)=${miss}   EXTRA (ours, not in image)=${extra}`);
console.log(`   => ${miss===0&&extra===0?'IDENTICAL line geometry ✓':'DIFFERENCES FOUND ✗'}`);

// ---- B) overlay our lines (red) on the reference ----
const ov=Buffer.alloc(W*H*4);
for(let i=0;i<W*H;i++){const s=i*ch,d=i*4;ov[d]=Math.min(255,data[s]+70);ov[d+1]=Math.min(255,data[s+1]+70);ov[d+2]=Math.min(255,data[s+2]+70);ov[d+3]=255;}
const gp=(gx,gy)=>[ox+gx*cell,oy+gy*cell];
function rline(ax,ay,bx,by){const L=Math.max(Math.abs(bx-ax),Math.abs(by-ay));for(let i=0;i<=L;i++){const t=L?i/L:0;const x=Math.round(ax+(bx-ax)*t),y=Math.round(ay+(by-ay)*t);if(x<0||y<0||x>=W||y>=H)continue;const d=(y*W+x)*4;ov[d]=230;ov[d+1]=20;ov[d+2]=20;}}
for(const a of lvl.arrows){const p=a.points;for(let i=0;i<p.length-1;i++){const[ax,ay]=gp(...p[i]),[bx,by]=gp(...p[i+1]);rline(ax,ay,bx,by);}}
await sharp(ov,{raw:{width:W,height:H,channels:4}}).png().toFile('public/level100-final-overlay.png');

// ---- C) our clean render (black lines + triangle heads) ----
const mine=Buffer.alloc(W*H*4);mine.fill(255);for(let i=0;i<W*H;i++)mine[i*4+3]=255;
const setm=(x,y)=>{const ix=Math.round(x),iy=Math.round(y);if(ix<0||iy<0||ix>=W||iy>=H)return;const d=(iy*W+ix)*4;mine[d]=mine[d+1]=mine[d+2]=25;};
function mstroke(ax,ay,bx,by){const L=Math.max(Math.abs(bx-ax),Math.abs(by-ay));for(let i=0;i<=L;i++){const t=L?i/L:0;const x=ax+(bx-ax)*t,y=ay+(by-ay)*t;for(let dx=-1;dx<=0;dx++)for(let dy=-1;dy<=0;dy++)setm(x+dx,y+dy);}}
function mtri(hx,hy,dx,dy){const ex=-dy,ey=dx,vl=5,hf=3;const vx=hx+dx*1.5,vy=hy+dy*1.5;for(let d=0;d<=vl;d++){const cx=vx-dx*d,cy=vy-dy*d,wf=hf*(d/vl);for(let w=-wf;w<=wf;w+=0.5)setm(cx+ex*w,cy+ey*w);}}
for(const a of lvl.arrows){const p=a.points;for(let i=0;i<p.length-1;i++){const[ax,ay]=gp(...p[i]),[bx,by]=gp(...p[i+1]);mstroke(ax,ay,bx,by);}const h=p[p.length-1],pr=p[p.length-2];mtri(...gp(...h),Math.sign(h[0]-pr[0]),Math.sign(h[1]-pr[1]));}
await sharp(mine,{raw:{width:W,height:H,channels:4}}).png().toFile('public/level100-final-mine.png');
const refImg=await sharp('public/level100-ref.png').resize(W,H,{fit:'fill'}).extend({right:16,background:{r:255,g:255,b:255,alpha:1}}).png().toBuffer();
await sharp({create:{width:W*2+16,height:H,channels:4,background:{r:255,g:255,b:255,alpha:1}}})
  .composite([{input:refImg,left:0,top:0},{input:await sharp(mine,{raw:{width:W,height:H,channels:4}}).png().toBuffer(),left:W+16,top:0}])
  .png().toFile('public/level100-final-side.png');
console.log('\nB) overlay  -> public/level100-final-overlay.png (red = our lines on the image)');
console.log('C) side-by-side -> public/level100-final-side.png (left=image, right=ours)');
