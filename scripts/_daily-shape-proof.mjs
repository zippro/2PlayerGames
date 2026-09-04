// Can we build a SILHOUETTE daily like the competitor's ellipse, at their apparent density?
// keepEmpty takes rects, so an arbitrary mask = one 1x1 rect per cell OUTSIDE the shape.
import { writeFileSync } from 'fs';
import sharp from 'sharp';
import { fillEmptiness, assess, stats, cleanValid } from './lib/level-quality.mjs';

const GW=38, GH=46;
const inEllipse=(x,y)=>{ const cx=(GW-1)/2, cy=(GH-1)/2, rx=GW/2-0.5, ry=GH/2-0.5;
  const dx=(x-cx)/rx, dy=(y-cy)/ry; return dx*dx+dy*dy <= 1; };
const outside=[]; let inCells=0;
for(let y=0;y<GH;y++) for(let x=0;x<GW;x++){ if(inEllipse(x,y)) inCells++; else outside.push({x,y,w:1,h:1}); }
console.log(`elips maskesi: ${inCells} hucre icerde, ${outside.length} disarda (${GW}x${GH})`);

const t0=Date.now();
const r=fillEmptiness({gridW:GW,gridH:GH,arrows:[]}, 0.99, { keepEmpty:outside, deadlineMs: 120000 });
const lv=r.level;
const covered=new Set();
for(const a of lv.arrows){ for(let i=0;i<a.points.length-1;i++){ const [x1,y1]=a.points[i],[x2,y2]=a.points[i+1];
  const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1); let x=x1,y=y1; covered.add(x+','+y);
  while(x!==x2||y!==y2){x+=dx;y+=dy;covered.add(x+','+y);} } }
const inFill = covered.size/inCells;
const ok = cleanValid(lv.arrows, GW, GH);
console.log(`  ${lv.arrows.length} ok, sekil ICINDE doluluk ${(inFill*100).toFixed(1)}%, cozulebilir=${ok}, ${((Date.now()-t0)/1000).toFixed(0)}s`);
const outsideHit = [...covered].filter(k=>{const [x,y]=k.split(',').map(Number); return !inEllipse(x,y);}).length;
console.log(`  sekil DISINA tasan hucre: ${outsideHit} (0 olmali)`);

function svg(level,cs,m){ const W=level.gridW*cs+m*2,H=level.gridH*cs+m*2;
  const p=[`<rect width="${W}" height="${H}" fill="#ffffff"/>`];
  for(const a of level.arrows){ const q=a.points.map(([x,y])=>[m+x*cs,m+y*cs]);
    p.push(`<path d="${q.map((v,i)=>(i?'L':'M')+v[0]+' '+v[1]).join(' ')}" fill="none" stroke="#16205c" stroke-width="${cs*0.30}" stroke-linejoin="round" stroke-linecap="round"/>`);
    const t=q[q.length-1],v=q[q.length-2]; const dx=Math.sign(t[0]-v[0]),dy=Math.sign(t[1]-v[1]),s=cs*0.40;
    let a1,a2; if(dx!==0){a1=[t[0]-dx*s,t[1]-s];a2=[t[0]-dx*s,t[1]+s];}else{a1=[t[0]-s,t[1]-dy*s];a2=[t[0]+s,t[1]-dy*s];}
    p.push(`<polygon points="${t[0]},${t[1]} ${a1[0]},${a1[1]} ${a2[0]},${a2[1]}" fill="#16205c"/>`); }
  return {svg:`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${p.join('')}</svg>`,W,H}; }

const cur=JSON.parse((await import('fs')).readFileSync('scratch-daily/2026-09.json','utf8'))['2026-09-01'];
const A=svg({gridW:cur.gridW,gridH:cur.gridH,arrows:cur.arrows},11,10), B=svg(lv,11,10);
const TW=A.W+B.W+36, TH=Math.max(A.H,B.H)+46;
await sharp({create:{width:TW,height:TH,channels:3,background:'#eef1f8'}}).composite([
  {input:Buffer.from(A.svg),left:12,top:38},{input:Buffer.from(B.svg),left:24+A.W,top:38},
  {input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="34"><text x="12" y="23" font-family="Inter,sans-serif" font-size="15" font-weight="700" fill="#16205c">BIZIM (dikdortgen, ${cur.arrows.length} ok)</text><text x="${24+A.W}" y="23" font-family="Inter,sans-serif" font-size="15" font-weight="700" fill="#16205c">ELIPS denemesi (${lv.arrows.length} ok, ${(inFill*100).toFixed(0)}% dolu)</text></svg>`),left:0,top:2},
]).png().toFile('/tmp/shape-proof.png');
console.log('wrote /tmp/shape-proof.png');
