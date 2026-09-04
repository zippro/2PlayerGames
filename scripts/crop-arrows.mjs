/**
 * Extract and examine small regions of the screenshot around problematic arrows
 * Creates annotated crop images showing what the tracer sees vs what's really there
 * 
 * Usage: node scripts/crop-arrows.mjs
 */
import sharp from 'sharp';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');

const level = LEVELS.find(l => l.id === 100);
const imgPath = 'public/level100-ref.png';

const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, ch = info.channels;

// Reproduce the grid detection (same as tracer)
const bright = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  const idx = i * ch;
  bright[i] = Math.round((data[idx] + data[idx+1] + data[idx+2]) / 3);
}

function isDark(x, y) {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return false;
  return bright[iy * W + ix] < 120;
}

// Use the known grid params from the tracer
const offX = 16, offY = 11, cell = 10.5, gridW = 43, gridH = 59;

// For each problematic small arrow, dump the pixel pattern in its region
const problemArrows = [
  'a40', // [10,29]→[8,29]→[8,30] — would become too short
  'a60', // [28,42]→[27,42]→[27,43]→[28,43] — would become 2 cells  
  'a75', // [15,53]→[14,53]→[14,54]→[15,54] — would become 2 cells
  'a102', // [21,18]→[21,19]→[23,19]→[23,18] — would become 3 cells
  'a112', // [7,36]→[7,34]→[8,34]→[8,35] — would become 3 cells
  'a117', // [13,43]→[13,41]→[14,41]→[14,42] — would become 3 cells
  'a124', // [9,57]→[9,56]→[10,56]→[10,57] — would become 2 cells
];

for (const arrowId of problemArrows) {
  const arrow = level.arrows.find(a => a.id === arrowId);
  if (!arrow) continue;
  
  const pts = arrow.points;
  
  // Find bounding box of this arrow in grid coords
  let minC = 999, maxC = -1, minR = 999, maxR = -1;
  for (const [c, r] of pts) {
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
  }
  
  // Expand by 2 cells for context
  minC = Math.max(0, minC - 2);
  maxC = Math.min(gridW - 1, maxC + 2);
  minR = Math.max(0, minR - 2);
  maxR = Math.min(gridH - 1, maxR + 2);
  
  // Pixel bounds
  const px1 = Math.round(offX + minC * cell - cell/2);
  const py1 = Math.round(offY + minR * cell - cell/2);
  const px2 = Math.round(offX + (maxC + 1) * cell + cell/2);
  const py2 = Math.round(offY + (maxR + 1) * cell + cell/2);
  
  const cropW = Math.min(px2 - px1, W - px1);
  const cropH = Math.min(py2 - py1, H - py1);
  
  console.log(`\n${arrowId}: points=${JSON.stringify(pts)}`);
  console.log(`  Grid region: cols ${minC}-${maxC}, rows ${minR}-${maxR}`);
  console.log(`  Pixel crop: (${px1},${py1}) ${cropW}×${cropH}`);
  
  // Print ASCII representation of the dark pixels in this region
  // Using grid-aligned coordinates
  console.log(`\n  Grid cells (⬛=dark center, ⬜=light):`);
  let header = '    ';
  for (let c = minC; c <= maxC; c++) header += c.toString().padStart(3);
  console.log(header);
  
  for (let r = minR; r <= maxR; r++) {
    let line = `  ${r.toString().padStart(2)}: `;
    for (let c = minC; c <= maxC; c++) {
      const px = offX + c * cell;
      const py = offY + r * cell;
      
      // Check the center of the cell
      const centerDark = isDark(px, py);
      
      // Check if this cell belongs to the arrow
      let isArrowCell = false;
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
        const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
        let cx = x1, cy = y1;
        while (cx !== x2 || cy !== y2) {
          if (cx === c && cy === r) isArrowCell = true;
          cx += dx; cy += dy;
        }
      }
      if (pts[pts.length-1][0] === c && pts[pts.length-1][1] === r) isArrowCell = true;
      
      if (isArrowCell) {
        line += centerDark ? ' ██' : ' ░░';
      } else {
        line += centerDark ? ' ■ ' : ' · ';
      }
    }
    console.log(line);
  }
  
  // Show edge detection results for each edge in this region
  console.log(`\n  Edge detection (H=horizontal, V=vertical):`);
  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC - 1; c++) {
      const px1e = offX + c * cell, py1e = offY + r * cell;
      const px2e = offX + (c+1) * cell, py2e = offY + r * cell;
      let dc = 0;
      for (let i = 1; i < 8; i++) {
        const t = i / 8;
        const px = px1e + (px2e - px1e) * t;
        const py = py1e + (py2e - py1e) * t;
        for (let d = -3; d <= 3; d++) {
          if (isDark(px, py + d)) { dc++; break; }
        }
      }
      if (dc >= 5) {
        console.log(`    H [${c},${r}]→[${c+1},${r}]: ${dc}/7 ✅`);
      }
    }
  }
  for (let r = minR; r <= maxR - 1; r++) {
    for (let c = minC; c <= maxC; c++) {
      const px1e = offX + c * cell, py1e = offY + r * cell;
      const px2e = offX + c * cell, py2e = offY + (r+1) * cell;
      let dc = 0;
      for (let i = 1; i < 8; i++) {
        const t = i / 8;
        const px = px1e + (px2e - px1e) * t;
        const py = py1e + (py2e - py1e) * t;
        for (let d = -3; d <= 3; d++) {
          if (isDark(px + d, py)) { dc++; break; }
        }
      }
      if (dc >= 5) {
        console.log(`    V [${c},${r}]→[${c},${r+1}]: ${dc}/7 ✅`);
      }
    }
  }
}
