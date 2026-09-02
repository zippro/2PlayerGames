// Render daily boards from a month-file directory into one PNG grid for visual QA.
// Usage: node scripts/_daily-render.mjs <dir> <out.png> <date> [<date>...]   (labels from results.json if present)
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import sharp from 'sharp';

const [dir, outPng, ...dates] = process.argv.slice(2);
const results = existsSync(join(dir, 'results.json')) ? Object.fromEntries(JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')).map(r => [r.date, r])) : {};
const monthCache = {};
const boardOf = (date) => { const m = date.slice(0, 7); monthCache[m] ||= JSON.parse(readFileSync(join(dir, m + '.json'), 'utf8')); return monthCache[m][date]; };

function svg(level, cs, m) {
  const W = level.gridW * cs + m * 2, H = level.gridH * cs + m * 2;
  const p = [`<rect width="${W}" height="${H}" fill="#ffffff"/>`];
  for (const a of level.arrows) {
    const q = a.points.map(([x, y]) => [m + x * cs, m + y * cs]);
    p.push(`<path d="${q.map((v, i) => (i ? 'L' : 'M') + v[0] + ' ' + v[1]).join(' ')}" fill="none" stroke="#16205c" stroke-width="${cs * 0.30}" stroke-linejoin="round" stroke-linecap="round"/>`);
    const t = q[q.length - 1], v = q[q.length - 2]; const dx = Math.sign(t[0] - v[0]), dy = Math.sign(t[1] - v[1]), s = cs * 0.40;
    let a1, a2; if (dx !== 0) { a1 = [t[0] - dx * s, t[1] - s]; a2 = [t[0] - dx * s, t[1] + s]; } else { a1 = [t[0] - s, t[1] - dy * s]; a2 = [t[0] + s, t[1] - dy * s]; }
    p.push(`<polygon points="${t[0]},${t[1]} ${a1[0]},${a1[1]} ${a2[0]},${a2[1]}" fill="#16205c"/>`);
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${p.join('')}</svg>`, W, H };
}

const cs = 8, m = 8, LBL = 30, gap = 12, cols = Math.min(4, dates.length);
const tiles = dates.map(d => { const b = boardOf(d); const r = results[d] || {}; const s = svg(b, cs, m);
  const label = `${d}  ${r.shape || ''} ${r.tier || ''}  ${b.arrows.length} ok  ${r.fill != null ? (r.fill * 100).toFixed(0) + '%' : ''}  ${r.pass === false ? 'GATE FAIL' : r.pass ? 'pass' : ''}`.replace(/\s+/g, ' ');
  return { ...s, label }; });
const tw = Math.max(...tiles.map(t => t.W)), th = Math.max(...tiles.map(t => t.H)) + LBL;
const rows = Math.ceil(tiles.length / cols);
const TW = cols * tw + (cols + 1) * gap, TH = rows * th + (rows + 1) * gap;
const comps = [];
tiles.forEach((t, i) => { const c = i % cols, r = Math.floor(i / cols); const x = gap + c * (tw + gap), y = gap + r * (th + gap);
  comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tw}" height="${LBL}"><text x="0" y="20" font-family="Inter,sans-serif" font-size="13" font-weight="700" fill="#16205c">${t.label}</text></svg>`), left: x, top: y });
  comps.push({ input: Buffer.from(t.svg), left: x, top: y + LBL }); });
await sharp({ create: { width: TW, height: TH, channels: 3, background: '#eef1f8' } }).composite(comps).png().toFile(outPng);
console.log(`wrote ${outPng} (${tiles.length} boards)`);
