import { readFileSync } from 'fs';
import { canArrowEscape, getArrowCells } from '../lib/arrowLevels.js';
const month = process.argv[2] || '2026-06';
const data = JSON.parse(readFileSync(`public/daily/${month}.json`,'utf8'));
function selfBad(points, gw, gh){
  const seq=[]; for(let i=0;i<points.length-1;i++){let[x1,y1]=points[i];const[x2,y2]=points[i+1];const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);while(x1!==x2||y1!==y2){seq.push(x1+','+y1);x1+=dx;y1+=dy;}}seq.push(points[points.length-1].join(','));
  const own=new Set(seq); const cross=seq.length!==own.size;
  const t=points[points.length-1],p=points[points.length-2];const dx=Math.sign(t[0]-p[0]),dy=Math.sign(t[1]-p[1]);let cx=t[0]+dx,cy=t[1]+dy,block=false;
  while(cx>=0&&cy>=0&&cx<gw&&cy<gh){if(own.has(cx+','+cy)){block=true;break;}cx+=dx;cy+=dy;} return {cross,block};
}
let bad={overlap:0,cross:0,block:0,unsolv:0}, badDays=[];
for(const [date,l] of Object.entries(data)){
  let issues=[];
  const own=new Set();let ov=0;for(const a of l.arrows)for(const c of getArrowCells(a)){if(own.has(c))ov++;else own.add(c);}
  let cr=0,bl=0;for(const a of l.arrows){const s=selfBad(a.points,l.gridW,l.gridH);if(s.cross)cr++;if(s.block)bl++;}
  let arr=l.arrows.map(a=>({id:a.id,points:a.points.map(p=>[...p])}));let pr=true;while(pr){pr=false;for(let i=0;i<arr.length;i++){if(canArrowEscape(arr[i],arr,l.gridW,l.gridH)){arr.splice(i,1);pr=true;i--;}}}
  if(ov){bad.overlap++;issues.push('ov'+ov);} if(cr){bad.cross++;issues.push('cross'+cr);} if(bl){bad.block++;issues.push('block'+bl);} if(arr.length){bad.unsolv++;issues.push('STUCK'+arr.length);}
  if(issues.length)badDays.push(date+':'+issues.join(','));
}
console.log(month+': '+Object.keys(data).length+' days | levels w/ overlaps:'+bad.overlap+' self-cross:'+bad.cross+' self-block:'+bad.block+' unsolvable:'+bad.unsolv);
console.log('sample bad days:', badDays.slice(0,6).join('  '));
