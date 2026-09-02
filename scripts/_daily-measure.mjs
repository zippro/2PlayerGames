// Independent audit of daily boards — reads the FILES, not any generator's own report.
import { readFileSync } from 'fs';
const dir = process.argv[2], months = process.argv.slice(3);
const cellsOf=(pts)=>{const s=new Set();for(let i=0;i<pts.length-1;i++){const[x1,y1]=pts[i],[x2,y2]=pts[i+1];
  const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);let x=x1,y=y1;s.add(x+','+y);
  while(x!==x2||y!==y2){x+=dx;y+=dy;s.add(x+','+y);}}return s;};
const segLens=(p)=>{const o=[];for(let i=0;i<p.length-1;i++)o.push(Math.abs(p[i+1][0]-p[i][0])+Math.abs(p[i+1][1]-p[i][1]));return o;};
const escDir=(p)=>{const a=p[p.length-2],b=p[p.length-1];const dx=Math.sign(b[0]-a[0]);return dx===1?'R':dx===-1?'L':Math.sign(b[1]-a[1])===1?'D':'U';};
const agg=[];
for(const m of months){ const j=JSON.parse(readFileSync(`${dir}/${m}.json`,'utf8'));
  for(const date of Object.keys(j).sort()){ const d=j[date],arr=d.arrows||[];
    const cov=new Set(); let segT=0,segN=0,hor=0,r8=0,bend=0,short=0,one=0,ht=0,len=0; const dirs={};
    for(const a of arr){ for(const c of cellsOf(a.points)) cov.add(c);
      const S=segLens(a.points),L=S.reduce((x,y)=>x+y,0); len+=L; if(L<4)short++; if(L<=1)one++;
      if(S.length>1)bend++; if(S.length>1&&S[S.length-1]<2)ht++;
      for(let i=0;i<S.length;i++){segT+=S[i];segN++;if(S[i]>=8)r8++;const p=a.points[i],q=a.points[i+1];if(p[1]===q[1])hor++;}
      dirs[escDir(a.points)]=(dirs[escDir(a.points)]||0)+1; }
    agg.push({date,n:arr.length,fill:cov.size/(d.gridW*d.gridH),avgLen:len/arr.length,
      shortPct:short/arr.length,one,ht,turn:bend/arr.length,maxDir:Math.max(...Object.values(dirs))/arr.length,
      run:segT/segN,r8:r8/segN,hor:hor/segN,grid:d.gridW+'x'+d.gridH}); }}
const avg=k=>agg.reduce((s,r)=>s+r[k],0)/agg.length, pc=x=>(x*100).toFixed(1)+'%';
console.log(`${agg.length} gun  ${agg[0].date} -> ${agg[agg.length-1].date}`);
const row=(n,k,f)=>{const v=agg.map(r=>r[k]);console.log(`  ${n.padEnd(18)} ${f(avg(k)).padStart(8)}  (min ${f(Math.min(...v))} / max ${f(Math.max(...v))})`);};
row('doluluk','fill',pc); row('ok/gun','n',x=>x.toFixed(0)); row('ort ok uzunluk','avgLen',x=>x.toFixed(2));
row('donus orani','turn',pc); row('max yon payi','maxDir',pc);
row('run uzunlugu','run',x=>x.toFixed(2)); row('8+ hucre kosu','r8',pc); row('yatay pay','hor',pc);
console.log(`  kafa-donusu TOPLAM: ${agg.reduce((s,r)=>s+r.ht,0)}   1-hucrelik TOPLAM: ${agg.reduce((s,r)=>s+r.one,0)}`);
console.log(`  gridler: ${[...new Set(agg.map(r=>r.grid))].join(', ')}`);
