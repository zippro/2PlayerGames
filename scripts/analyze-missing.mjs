import sharp from 'sharp';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');
const level = LEVELS.find(l => l.id === 100);
const ox=16, oy=11, cell=10.5, gridW=43, gridH=59;
const { data, info } = await sharp('public/level100-ref.png').raw().toBuffer({ resolveWithObject: true });
const W=info.width,H=info.height,ch=info.channels;
const bright=new Uint8Array(W*H);
for(let i=0;i<W*H;i++){const k=i*ch;bright[i]=Math.round((data[k]+data[k+1]+data[k+2])/3);}
const isDark=(x,y)=>{const ix=Math.round(x),iy=Math.round(y);if(ix<0||iy<0||ix>=W||iy>=H)return false;return bright[iy*W+ix]<120;};
function edgeDark(x1,y1,x2,y2){const px1=ox+x1*cell,py1=oy+y1*cell,px2=ox+x2*cell,py2=oy+y2*cell;let dc=0;
  for(let i=1;i<8;i++){const t=i/8;const px=px1+(px2-px1)*t,py=py1+(py2-py1)*t;let f=false;
    for(let d=-3;d<=3;d++){if(x1===x2?isDark(px+d,py):isDark(px,py+d)){f=true;break;}}if(f)dc++;}return dc>=5;}
const refH=new Set(),refV=new Set();
for(let y=0;y<gridH;y++)for(let x=0;x<gridW-1;x++)if(edgeDark(x,y,x+1,y))refH.add(`${x},${y}`);
for(let y=0;y<gridH-1;y++)for(let x=0;x<gridW;x++)if(edgeDark(x,y,x,y+1))refV.add(`${x},${y}`);
const drawH=new Set(),drawV=new Set();
for(const a of level.arrows){const p=a.points;for(let i=0;i<p.length-1;i++){let[x1,y1]=p[i];const[x2,y2]=p[i+1];
  const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);while(x1!==x2||y1!==y2){
    if(dx!==0)drawH.add(`${Math.min(x1,x1+dx)},${y1}`);else drawV.add(`${x1},${Math.min(y1,y1+dy)}`);x1+=dx;y1+=dy;}}}
// missing edges as objects
const missing=[];
for(const k of refH)if(!drawH.has(k)){const[x,y]=k.split(',').map(Number);missing.push({t:'H',x,y});}
for(const k of refV)if(!drawV.has(k)){const[x,y]=k.split(',').map(Number);missing.push({t:'H'==='V'?'V':'V',x,y});}
// fix V tag
missing.length=0;
for(const k of refH)if(!drawH.has(k)){const[x,y]=k.split(',').map(Number);missing.push({t:'H',x,y});}
for(const k of refV)if(!drawV.has(k)){const[x,y]=k.split(',').map(Number);missing.push({t:'V',x,y});}
// connected components: an edge connects nodes; group edges sharing a node
const nodeKey=(x,y)=>`${x},${y}`;
const edgeNodes=e=> e.t==='H'?[[e.x,e.y],[e.x+1,e.y]]:[[e.x,e.y],[e.x,e.y+1]];
const parent=new Map(); const find=k=>{while(parent.get(k)!==k){parent.set(k,parent.get(parent.get(k)));k=parent.get(k);}return k;};
const node2edges=new Map();
missing.forEach((e,i)=>{parent.set(i,i);for(const[nx,ny]of edgeNodes(e)){const nk=nodeKey(nx,ny);if(!node2edges.has(nk))node2edges.set(nk,[]);node2edges.get(nk).push(i);}});
for(const[,eis]of node2edges)for(let i=1;i<eis.length;i++){const a=find(eis[0]),b=find(eis[i]);if(a!==b)parent.set(a,b);}
const groups=new Map();
missing.forEach((e,i)=>{const r=find(i);if(!groups.has(r))groups.set(r,[]);groups.get(r).push(e);});
const runs=[...groups.values()].sort((a,b)=>b.length-a.length);
console.log(`${missing.length} missing edges in ${runs.length} connected runs:`);
// Does a run touch an existing arrow endpoint (tail or tip)? then it's an EXTENSION
const arrowEnds=new Set();
for(const a of level.arrows){const p=a.points;arrowEnds.add(nodeKey(...p[0]));arrowEnds.add(nodeKey(...p[p.length-1]));}
// Does a run touch ANY existing drawn cell node?
const drawnNodes=new Set();
for(const a of level.arrows)for(const p of a.points)drawnNodes.add(nodeKey(...p));
for(const a of level.arrows){const p=a.points;for(let i=0;i<p.length-1;i++){let[x1,y1]=p[i];const[x2,y2]=p[i+1];const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);while(x1!==x2||y1!==y2){drawnNodes.add(nodeKey(x1,y1));x1+=dx;y1+=dy;}drawnNodes.add(nodeKey(x2,y2));}}
runs.forEach((r,i)=>{
  const nodes=new Set();for(const e of r)for(const[nx,ny]of edgeNodes(e))nodes.add(nodeKey(nx,ny));
  let touchesEnd=false,touchesBody=false;
  for(const n of nodes){if(arrowEnds.has(n))touchesEnd=true;if(drawnNodes.has(n))touchesBody=true;}
  const xs=[...nodes].map(n=>+n.split(',')[0]),ys=[...nodes].map(n=>+n.split(',')[1]);
  const tag=touchesEnd?'EXTEND-end':touchesBody?'TOUCH-body':'NEW';
  console.log(`run#${i} len=${r.length} bbox(${Math.min(...xs)},${Math.min(...ys)})-(${Math.max(...xs)},${Math.max(...ys)}) ${tag}`);
});
