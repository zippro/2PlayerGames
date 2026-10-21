// Character profile of a set of levels — the same histograms as the reserve measurement, so
// generator output and the hand-traced target are compared on identical numbers.
export function profile(levels) {
  const segH=[0,0,0,0,0,0,0], runH=[0,0,0,0,0,0], lenH=[0,0,0,0,0], uW=[0,0,0,0];
  let fillS=0,uN=0,arrows=0,cells=0,bent=0,head1=0,combs=0;
  for (const l of levels) {
    const W=l.gridW,H=l.gridH,used=new Uint8Array(W*H);
    for (const a of l.arrows) {
      arrows++; const P=a.points, segs=[]; let n=1;
      for (let i=1;i<P.length;i++){const[px,py]=P[i-1],[cx,cy]=P[i];const d=Math.abs(cx-px)+Math.abs(cy-py);n+=d;
        segs.push({dx:Math.sign(cx-px),dy:Math.sign(cy-py),n:d});runH[Math.min(d,6)-1]++;
        let x=px,y=py;if(i===1)used[py*W+px]=1;while(x!==cx||y!==cy){x+=Math.sign(cx-x);y+=Math.sign(cy-y);used[y*W+x]=1;}}
      cells+=n;segH[Math.min(segs.length,7)-1]++;lenH[n<5?0:n<10?1:n<16?2:n<24?3:4]++;
      if (P.length>2){bent++;const t=P[P.length-1],p=P[P.length-2];if(Math.abs(t[0]-p[0])+Math.abs(t[1]-p[1])===1)head1++;}
      let teeth=0,run=0;
      for (let i=0;i+2<segs.length;i++){const x=segs[i],y=segs[i+2];
        if(x.dx===-y.dx&&x.dy===-y.dy){uN++;uW[Math.min(segs[i+1].n,4)-1]++;
          if(x.n>=3&&y.n>=3){run++;teeth=Math.max(teeth,run);}else run=0;} else run=0;}
      if (teeth>=4) combs++;
    }
    let f=0;for(let i=0;i<W*H;i++)if(used[i])f++;fillS+=f/(W*H);
  }
  // structure: how one-cell runs are USED, how long the arms are, and cross-arrow same-direction chains
  let ones=0,stair=0,armLen=0,arms=0,tiny=0,chainBoards=0;
  for (const l of levels) {
    const tips=new Map();
    for (const a of l.arrows) {
      const P=a.points, segs=[]; let cells=1;
      for (let i=1;i<P.length;i++){const n=Math.abs(P[i][0]-P[i-1][0])+Math.abs(P[i][1]-P[i-1][1]);segs.push(n);cells+=n;}
      if (cells<=2) tiny++;
      for (let i=0;i<segs.length;i++){ if(segs[i]===1){ones++; if((segs[i-1]===1)||(segs[i+1]===1)) stair++;} else {armLen+=segs[i];arms++;} }
      const t=P[P.length-1],p=P[P.length-2]; tips.set(t[0]+','+t[1], Math.sign(t[0]-p[0])+','+Math.sign(t[1]-p[1]));
    }
    let best=0;
    for (const [k,d] of tips){const [x,y]=k.split(',').map(Number);for(const [ax,ay] of [[1,0],[0,1]]){let n=1,cx=x+ax,cy=y+ay;while(tips.get(cx+','+cy)===d){n++;cx+=ax;cy+=ay;}if(n>best)best=n;}}
    if (best>=4) chainBoards++;
  }
  const pct=(h)=>{const t=h.reduce((a,b)=>a+b,0)||1;return h.map(v=>Math.round(100*v/t));};
  return { n:levels.length, fill:Math.round(100*fillS/levels.length), len:cells/arrows, arrowsPer:arrows/levels.length,
    seg:pct(segH), run:pct(runH), lenH:pct(lenH), uW:pct(uW), uPer:uN/arrows, head1:bent?Math.round(100*head1/bent):0, combs,
    stair: ones?Math.round(100*stair/ones):0, arm: arms?armLen/arms:0, tiny: Math.round(100*tiny/arrows), chain4: Math.round(100*chainBoards/levels.length) };
}
// Histogram targets = reserve best; STRUCTURE targets sit between the reserve (all) and the accepted
// 1001-2000 band: staircase share ≤60% (reserve-all 74, 1001-2000 43), arm ≥3.7 (3.7 / 4.4),
// tiny ≤8% (12 / 3), boards with a same-direction chain of 4+ ≤5% (3 / 20).
export const TARGET = { fill:85, len:10.5, seg:[25,11,17,7,6,5,28], run:[69,18,6,3,2,3], lenH:[36,30,12,10,12], uW:[71,16,6,7], uPer:1.85, head1:55,
  stair:60, arm:3.8, tiny:8, chain4:5 };
export function show(name, p) {
  const f=(a)=>a.map(v=>String(v).padStart(3)).join("");
  console.log(name.padEnd(26)+"dol %"+String(p.fill).padStart(3)+"  uz "+p.len.toFixed(1).padStart(5)+"  seg"+f(p.seg)+"  kosu"+f(p.run)+"  boy"+f(p.lenH)+"  Uw"+f(p.uW)+"  U/ok "+p.uPer.toFixed(2)+"  kafa1 %"+p.head1+(p.combs?"  TARAK "+p.combs:"")
    +"  | basamak %"+(p.stair??"-")+"  kol "+(p.arm!=null?p.arm.toFixed(1):"-")+"  ≤2h %"+(p.tiny??"-")+"  zincir4 %"+(p.chain4??"-"));
}
// distance to target: sum of abs differences across the histograms (lower = closer)
export function dist(p) {
  let d=Math.abs(p.fill-TARGET.fill)+Math.abs(p.head1-TARGET.head1)/2+Math.abs(p.uPer-TARGET.uPer)*20;
  // structure counts only when WORSE than the target (these are ceilings/floors, not means)
  if (p.stair!=null) d+=Math.max(0,p.stair-TARGET.stair)+Math.max(0,TARGET.arm-p.arm)*20+Math.max(0,p.tiny-TARGET.tiny)*2+Math.max(0,p.chain4-TARGET.chain4)*2;
  for (const k of ["seg","run","lenH","uW"]) for (let i=0;i<TARGET[k].length;i++) d+=Math.abs(p[k][i]-TARGET[k][i]);
  return d;
}
