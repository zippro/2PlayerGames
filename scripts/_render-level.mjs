// Render a built level to PNG for visual QA. Usage: node scripts/_render-level.mjs <id> [<id>...]
import { buildLevel } from './lib/build-level.mjs';
import sharp from 'sharp';

const refRange = (id)=> id<=50?'1-50':id<=100?'51-100':id<=150?'101-150':id<=200?'151-200':id<=250?'201-250':id<=300?'251-300':id<=350?'301-350':id<=400?'351-400':id<=450?'401-450':'451-500';

function svgFor(level) {
  const cs = 14, m = 14;
  const W = level.gridW * cs + m*2, H = level.gridH * cs + m*2;
  const parts = [`<rect width="${W}" height="${H}" fill="#fff"/>`];
  for (const a of level.arrows) {
    const pts = a.points.map(([x,y])=>[m+x*cs, m+y*cs]);
    const d = pts.map((p,i)=>(i?'L':'M')+p[0]+' '+p[1]).join(' ');
    parts.push(`<path d="${d}" fill="none" stroke="#1a1a3a" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"/>`);
    // arrowhead at tip (last point), pointing along the last segment
    const tip = pts[pts.length-1], prev = pts[pts.length-2];
    const dx = Math.sign(tip[0]-prev[0]), dy = Math.sign(tip[1]-prev[1]);
    const s = 6;
    let p1,p2;
    if (dx!==0){ p1=[tip[0]-dx*s, tip[1]-s]; p2=[tip[0]-dx*s, tip[1]+s]; }
    else { p1=[tip[0]-s, tip[1]-dy*s]; p2=[tip[0]+s, tip[1]-dy*s]; }
    parts.push(`<polygon points="${tip[0]},${tip[1]} ${p1[0]},${p1[1]} ${p2[0]},${p2[1]}" fill="#1a1a3a"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}

for (const arg of process.argv.slice(2)) {
  const id = +arg;
  const { level, report } = await buildLevel(`app/Screenshots/${refRange(id)}/${id}.png`, id);
  const out = `/tmp/built-${id}.png`;
  await sharp(Buffer.from(svgFor(level))).png().toFile(out);
  console.log(`${id}: ${level.gridW}x${level.gridH} ${level.arrows.length}arr sim ${Math.round(report.similarity*100)}% ${report.band} -> ${out}`);
}
