import { readFileSync, writeFileSync } from 'fs';
import sharp from 'sharp';
const LQ = './lib/level-quality.mjs';
const { refine, stats, cleanValid } = await import(LQ);

const months=['2026-09','2026-10','2026-11','2026-12'];
const all=[];
for(const m of months){ const j=JSON.parse(readFileSync(`public/daily/${m}.json`,'utf8'));
  for(const d of Object.keys(j).sort()) all.push({date:d, ...j[d]}); }
all.forEach(l=>l._fill=stats(l).fill);
const sorted=[...all].sort((a,b)=>a._fill-b._fill);
const picks=[sorted[0], sorted[Math.floor(sorted.length/2)], sorted[sorted.length-1]];
console.log('picked:', picks.map(p=>`${p.date} ${(p._fill*100).toFixed(1)}%`).join('  |  '));

function svgBoard(level, newIds, cs, m){
  const W=level.gridW*cs+m*2, H=level.gridH*cs+m*2;
  const p=[`<rect width="${W}" height="${H}" fill="#0e1327"/>`];
  for(const a of level.arrows){
    const pts=a.points.map(([x,y])=>[m+x*cs, m+y*cs]);
    const d=pts.map((q,i)=>(i?'L':'M')+q[0]+' '+q[1]).join(' ');
    const col = newIds && newIds.has(String(a.id)) ? '#f5b301' : '#dfe6ff';
    p.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${cs*0.30}" stroke-linejoin="round" stroke-linecap="round"/>`);
    const tip=pts[pts.length-1], pv=pts[pts.length-2];
    const dx=Math.sign(tip[0]-pv[0]), dy=Math.sign(tip[1]-pv[1]); const s=cs*0.42;
    let a1,a2; if(dx!==0){a1=[tip[0]-dx*s,tip[1]-s];a2=[tip[0]-dx*s,tip[1]+s];} else {a1=[tip[0]-s,tip[1]-dy*s];a2=[tip[0]+s,tip[1]-dy*s];}
    p.push(`<polygon points="${tip[0]},${tip[1]} ${a1[0]},${a1[1]} ${a2[0]},${a2[1]}" fill="${col}"/>`);
  }
  return {svg:`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${p.join('')}</svg>`, W, H};
}

const cs=9, m=8, rows=[];
for(const src of picks){
  const before=svgBoard(src,null,cs,m);
  // Diff by GEOMETRY, not id — refine() re-ids everything, so an id diff paints every
  // preserved arrow gold and makes the board look fully regenerated when it is not.
  const sig=a=>a.points.map(q=>q.join(',')).join(';');
  const srcIds=new Set(src.arrows.map(sig));
  const r=refine(JSON.parse(JSON.stringify(src)),{crop:false,fillTarget:0.88,fillDeadlineMs:25000});
  const newIds=new Set(r.level.arrows.filter(a=>!srcIds.has(sig(a))).map(a=>String(a.id)));
  console.log(`     kept=${r.level.arrows.length-newIds.size} new=${newIds.size}` + (r.pass?'':`  VIOLATIONS: ${r.violations.join(' | ')}`));
  const after=svgBoard(r.level,newIds,cs,m);
  const ok=cleanValid(r.level.arrows,r.level.gridW,r.level.gridH);
  console.log(`${src.date}  ${(src._fill*100).toFixed(1)}% (${src.arrows.length}a) -> ${(r.stats.fill*100).toFixed(1)}% (${r.level.arrows.length}a)  dropped=${r.log.dropped} filled=${r.log.filled} pass=${r.pass} solvable=${ok}`);
  rows.push({before,after,label:`${src.date}   ${(src._fill*100).toFixed(1)}% -> ${(r.stats.fill*100).toFixed(1)}%`});
}
const LBL=26, gap=14;
const colW=rows[0].before.W, rowH=rows[0].before.H+LBL;
const TW=colW*2+gap*3, TH=rowH*rows.length+gap*(rows.length+1)+30;
const comps=[]; let y=gap+30;
for(const r of rows){
  comps.push({input:Buffer.from(r.before.svg), left:gap, top:y+LBL});
  comps.push({input:Buffer.from(r.after.svg),  left:gap*2+colW, top:y+LBL});
  comps.push({input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${LBL}"><text x="${gap}" y="18" font-family="Inter,sans-serif" font-size="14" fill="#cfd8ff">${r.label}</text></svg>`), left:0, top:y});
  y+=rowH+gap;
}
comps.push({input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="30"><text x="${gap}" y="20" font-family="Inter,sans-serif" font-size="15" fill="#fff" font-weight="700">SOL: mevcut    SAG: temizlenmis + dolduruldu (sari = yeni oklar)</text></svg>`), left:0, top:4});
await sharp({create:{width:TW,height:TH,channels:3,background:'#070a16'}}).composite(comps).png().toFile('/tmp/daily-compare.png');
console.log('wrote /tmp/daily-compare.png');
