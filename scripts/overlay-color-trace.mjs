// Render traced arrows (raw image-space) on top of the original screenshot for visual debugging.
import sharp from 'sharp';
import { loadImg, calibrate, trace } from './lib/color-trace.mjs';

const PALETTE = ['#ff2d2d','#2dff2d','#2d6bff','#ffd92d','#ff2dff','#2dffff','#ff8c2d','#9b2dff','#ffffff','#00ffa2'];

async function overlay(id) {
  const path = `app/Screenshots/sub1-50/${id}.png`;
  const img = await loadImg(path);
  const grid = calibrate(img);
  const paths = trace(img, grid); // raw node coords
  const { ox, oy, cell, gridW, gridH } = grid;
  const PX = (n) => (ox + n * cell).toFixed(1);
  const PY = (n) => (oy + n * cell).toFixed(1);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${img.W}" height="${img.H}">`;
  // grid dots
  for (let iy = 0; iy <= gridH; iy++) for (let ix = 0; ix <= gridW; ix++)
    svg += `<circle cx="${PX(ix)}" cy="${PY(iy)}" r="1.2" fill="#ffffff" opacity="0.35"/>`;
  paths.forEach((p, i) => {
    const col = PALETTE[i % PALETTE.length];
    const pts = p.map(([x, y]) => `${PX(x)},${PY(y)}`).join(' ');
    svg += `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2.5" stroke-opacity="0.95" stroke-linejoin="round" stroke-linecap="round"/>`;
    const [hx, hy] = p[p.length - 1];
    svg += `<circle cx="${PX(hx)}" cy="${PY(hy)}" r="5" fill="none" stroke="${col}" stroke-width="2.5"/>`; // head ring
    const [tx, ty] = p[0];
    svg += `<rect x="${PX(tx) - 3}" y="${PY(ty) - 3}" width="6" height="6" fill="${col}"/>`; // tail square
  });
  svg += `</svg>`;
  const out = `app/Screenshots/sub1-50/_overlay_${id}.png`;
  await sharp(path).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).toFile(out);
  console.log(`L${id}: cell=${cell.toFixed(1)} grid=${gridW}x${gridH} arrows=${paths.length} → ${out}`);
}

for (const id of [13, 39]) await overlay(id);
