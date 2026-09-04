/**
 * Create a pixel-accurate overlay of traced arrows on the reference screenshot.
 * Draws colored lines on top of the actual image so we can visually compare.
 * 
 * Usage: node scripts/overlay-trace.mjs <levelId>
 */
import sharp from 'sharp';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');

const levelId = parseInt(process.argv[2] || '100');
const level = LEVELS.find(l => l.id === levelId);
if (!level) { console.error(`Level ${levelId} not found`); process.exit(1); }

const refPath = `public/level${levelId}-ref.png`;

// Load the reference image
const { data: refData, info: refInfo } = await sharp(refPath).raw().toBuffer({ resolveWithObject: true });
const W = refInfo.width, H = refInfo.height, ch = refInfo.channels;

console.log(`Image: ${W}×${H}, ${ch} channels`);
console.log(`Level: ${level.gridW}×${level.gridH}, ${level.arrows.length} arrows`);

// Re-detect grid (same as tracer)
const bright = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  const idx = i * ch;
  bright[i] = Math.round((refData[idx] + refData[idx+1] + refData[idx+2]) / 3);
}

function isDark(x, y) {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return false;
  return bright[iy * W + ix] < 120;
}

// Find content bounds
let minX = W, maxX = 0, minY = H, maxY = 0;
for (let y = 0; y < H; y += 2) {
  for (let x = 0; x < W; x += 2) {
    if (isDark(x, y)) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
}

function findLinePositions(scanVertical) {
  const [lo, hi] = scanVertical ? [minX, maxX] : [minY, maxY];
  const [sLo, sHi] = scanVertical ? [minY, maxY] : [minX, maxX];
  const testPositions = [];
  for (let p = lo + (hi - lo) * 0.2; p < lo + (hi - lo) * 0.8; p += (hi - lo) * 0.08) {
    testPositions.push(Math.round(p));
  }
  let bestLines = [];
  for (const tp of testPositions) {
    let inDark = false, start = 0;
    const lines = [];
    for (let s = sLo; s <= sHi; s++) {
      const dark = scanVertical ? isDark(tp, s) : isDark(s, tp);
      if (dark && !inDark) { start = s; inDark = true; }
      if (!dark && inDark) {
        if (s - start < 15) lines.push(Math.round((start + s) / 2));
        inDark = false;
      }
    }
    if (lines.length > bestLines.length) bestLines = lines;
  }
  const spacings = {};
  for (let i = 1; i < bestLines.length; i++) {
    const s = Math.round((bestLines[i] - bestLines[i-1]) * 2) / 2;
    spacings[s] = (spacings[s] || 0) + 1;
  }
  let best = 30, bestCnt = 0;
  for (const [s, c] of Object.entries(spacings)) {
    if (c > bestCnt) { bestCnt = c; best = parseFloat(s); }
  }
  return { lines: bestLines, spacing: best };
}

const hInfo = findLinePositions(true);
const vInfo = findLinePositions(false);
const cellSize = Math.round((hInfo.spacing + vInfo.spacing) / 2 * 2) / 2;

function hasEdge(offX, offY, cell, x1, y1, x2, y2) {
  const px1 = offX + x1 * cell, py1 = offY + y1 * cell;
  const px2 = offX + x2 * cell, py2 = offY + y2 * cell;
  let dc = 0;
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    const px = px1 + (px2 - px1) * t, py = py1 + (py2 - py1) * t;
    let found = false;
    for (let d = -3; d <= 3; d++) {
      if (x1 === x2 ? isDark(px + d, py) : isDark(px, py + d)) { found = true; break; }
    }
    if (found) dc++;
  }
  return dc >= 5;
}

let bestConfig = null, bestEdgeCount = 0;
for (let cellTest = cellSize - 2; cellTest <= cellSize + 2; cellTest += 0.5) {
  for (let oxOff = -4; oxOff <= 4; oxOff += 1) {
    for (let oyOff = -4; oyOff <= 4; oyOff += 1) {
      const ox = minX + oxOff, oy = minY + oyOff;
      const gw = Math.round((maxX - ox) / cellTest) + 1;
      const gh = Math.round((maxY - oy) / cellTest) + 1;
      if (gw < 3 || gh < 3 || gw > 60 || gh > 60) continue;
      let edges = 0;
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw - 1; x++) {
        if (hasEdge(ox, oy, cellTest, x, y, x + 1, y)) edges++;
      }
      for (let y = 0; y < gh - 1; y++) for (let x = 0; x < gw; x++) {
        if (hasEdge(ox, oy, cellTest, x, y, x, y + 1)) edges++;
      }
      if (edges > bestEdgeCount) {
        bestEdgeCount = edges;
        bestConfig = { offX: ox, offY: oy, cell: cellTest, gridW: gw, gridH: gh };
      }
    }
  }
}

const { offX, offY, cell, gridW, gridH } = bestConfig;
console.log(`Grid: ${gridW}×${gridH}, cell=${cell}, origin=(${offX},${offY})`);

// Create overlay image (RGBA)
const overlay = Buffer.alloc(W * H * 4);
// Copy reference image into overlay with transparency
for (let i = 0; i < W * H; i++) {
  const si = i * ch;
  const di = i * 4;
  overlay[di] = refData[si];        // R
  overlay[di + 1] = refData[si + 1]; // G
  overlay[di + 2] = refData[si + 2]; // B
  overlay[di + 3] = 255;             // A
}

function setPixel(x, y, r, g, b, a = 200) {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return;
  const di = (iy * W + ix) * 4;
  const alpha = a / 255;
  overlay[di] = Math.round(overlay[di] * (1 - alpha) + r * alpha);
  overlay[di + 1] = Math.round(overlay[di + 1] * (1 - alpha) + g * alpha);
  overlay[di + 2] = Math.round(overlay[di + 2] * (1 - alpha) + b * alpha);
}

function drawLine(x1, y1, x2, y2, r, g, b) {
  const len = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
  for (let i = 0; i <= len; i++) {
    const t = len === 0 ? 0 : i / len;
    const px = x1 + (x2 - x1) * t;
    const py = y1 + (y2 - y1) * t;
    for (let d = -1; d <= 1; d++) {
      setPixel(px + d, py, r, g, b);
      setPixel(px, py + d, r, g, b);
    }
  }
}

// Draw grid dots at intersections (small cyan dots)
for (let gy = 0; gy < gridH; gy++) {
  for (let gx = 0; gx < gridW; gx++) {
    const px = offX + gx * cell;
    const py = offY + gy * cell;
    setPixel(px, py, 0, 255, 255, 120);
  }
}

// Draw each arrow in a distinct color
const arrows = level.arrows;
for (let ai = 0; ai < arrows.length; ai++) {
  const a = arrows[ai];
  const hue = (ai / arrows.length) * 360;
  // HSL to RGB
  const s = 1.0, l = 0.5;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = l - c / 2;
  let r1, g1, b1;
  if (hue < 60) { r1 = c; g1 = x; b1 = 0; }
  else if (hue < 120) { r1 = x; g1 = c; b1 = 0; }
  else if (hue < 180) { r1 = 0; g1 = c; b1 = x; }
  else if (hue < 240) { r1 = 0; g1 = x; b1 = c; }
  else if (hue < 300) { r1 = x; g1 = 0; b1 = c; }
  else { r1 = c; g1 = 0; b1 = x; }
  const R = Math.round((r1 + m) * 255);
  const G = Math.round((g1 + m) * 255);
  const B = Math.round((b1 + m) * 255);

  const pts = a.points;
  // Draw segments
  for (let i = 0; i < pts.length - 1; i++) {
    const [gx1, gy1] = pts[i];
    const [gx2, gy2] = pts[i + 1];
    const px1 = offX + gx1 * cell;
    const py1 = offY + gy1 * cell;
    const px2 = offX + gx2 * cell;
    const py2 = offY + gy2 * cell;
    drawLine(px1, py1, px2, py2, R, G, B);
  }

  // Draw arrowhead marker (red circle at tip)
  const tip = pts[pts.length - 1];
  const tipPx = offX + tip[0] * cell;
  const tipPy = offY + tip[1] * cell;
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      if (dx * dx + dy * dy <= 9) {
        setPixel(tipPx + dx, tipPy + dy, 255, 0, 0, 200);
      }
    }
  }
}

// Save overlay
const outPath = `public/level${levelId}-overlay.png`;
await sharp(overlay, { raw: { width: W, height: H, channels: 4 } })
  .png()
  .toFile(outPath);

console.log(`✅ Saved overlay: ${outPath}`);
console.log(`Open in browser or view to compare traced arrows vs reference`);
