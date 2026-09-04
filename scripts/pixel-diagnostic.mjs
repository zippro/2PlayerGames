/**
 * Pixel-level diagnostic for turning tips
 * Examines the raw pixel data around arrowhead locations to understand
 * why the tracer creates spurious 1-cell edges at turns
 * 
 * Usage: node scripts/pixel-diagnostic.mjs
 */
import sharp from 'sharp';

const imgPath = 'public/level100-ref.png';
const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, ch = info.channels;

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

// Run the same grid detection as the tracer
function findLinePositions(scanVertical) {
  const minX = 10, maxX = W - 10, minY = 10, maxY = H - 10;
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

// Detect content bounds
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

const hInfo = findLinePositions(true);
const vInfo = findLinePositions(false);
const cellSize = Math.round((hInfo.spacing + vInfo.spacing) / 2 * 2) / 2;

// Find best grid config (same as tracer)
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

// Now examine specific turning tip examples in detail
// Arrow a06: real path [5,8]→[10,8]→[10,5], spurious tip [11,5]
// The edge from (10,5) to (11,5) is the problem

const examples = [
  { label: 'a06 spurious edge', x1: 10, y1: 5, x2: 11, y2: 5, dir: 'horizontal' },
  { label: 'a15 spurious edge', x1: 31, y1: 8, x2: 32, y2: 8, dir: 'horizontal' },
  { label: 'a18 spurious edge', x1: 27, y1: 9, x2: 27, y2: 10, dir: 'vertical' },
  { label: 'a25 spurious edge', x1: 17, y1: 14, x2: 18, y2: 14, dir: 'horizontal' },
  { label: 'a28 spurious edge', x1: 34, y1: 15, x2: 33, y2: 15, dir: 'horizontal' },
  // Also test legitimate edges nearby for comparison
  { label: 'a06 REAL edge (10,8)→(10,7)', x1: 10, y1: 8, x2: 10, y2: 7, dir: 'vertical' },
  { label: 'a06 REAL edge (10,7)→(10,6)', x1: 10, y1: 7, x2: 10, y2: 6, dir: 'vertical' },
  { label: 'a06 REAL edge (10,6)→(10,5)', x1: 10, y1: 6, x2: 10, y2: 5, dir: 'vertical' },
  { label: 'a06 REAL edge (9,8)→(10,8)', x1: 9, y1: 8, x2: 10, y2: 8, dir: 'horizontal' },
];

console.log(`\n${'═'.repeat(70)}`);
console.log(`EDGE QUALITY ANALYSIS (hasEdge samples = 7 points, threshold = 5/7)`);
console.log(`${'═'.repeat(70)}`);

for (const ex of examples) {
  const { x1, y1, x2, y2 } = ex;
  const px1 = offX + x1 * cell, py1 = offY + y1 * cell;
  const px2 = offX + x2 * cell, py2 = offY + y2 * cell;
  
  let dc = 0;
  const samples = [];
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    const px = px1 + (px2 - px1) * t;
    const py = py1 + (py2 - py1) * t;
    
    // Check with the tolerance band
    let found = false;
    let darkOffsets = [];
    for (let d = -3; d <= 3; d++) {
      const testX = x1 === x2 ? px + d : px;
      const testY = x1 === x2 ? py : py + d;
      if (isDark(testX, testY)) { 
        found = true; 
        darkOffsets.push(d);
      }
    }
    if (found) dc++;
    samples.push({ t: t.toFixed(2), px: px.toFixed(1), py: py.toFixed(1), dark: found, offsets: darkOffsets });
  }
  
  const isEdge = dc >= 5;
  console.log(`\n${isEdge ? '✅' : '❌'} ${ex.label}: ${dc}/7 dark samples → ${isEdge ? 'EDGE DETECTED' : 'NO EDGE'}`);
  console.log(`   Pixel line: (${px1.toFixed(0)},${py1.toFixed(0)}) → (${px2.toFixed(0)},${py2.toFixed(0)})`);
  for (const s of samples) {
    console.log(`   t=${s.t} px=(${s.px},${s.py}) ${s.dark ? '⬛ DARK' : '⬜ light'} offsets=[${s.offsets.join(',')}]`);
  }
}

// Now let's check what percentage of edges are marginal (exactly 5/7)
console.log(`\n${'═'.repeat(70)}`);
console.log(`EDGE STRENGTH DISTRIBUTION`);
console.log(`${'═'.repeat(70)}`);

const edgeStrengths = {};
let totalEdges = 0, marginalEdges = 0;
for (let y = 0; y < gridH; y++) {
  for (let x = 0; x < gridW - 1; x++) {
    const px1 = offX + x * cell, py1 = offY + y * cell;
    const px2 = offX + (x+1) * cell, py2 = offY + y * cell;
    let dc = 0;
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const px = px1 + (px2 - px1) * t, py = py1 + (py2 - py1) * t;
      for (let d = -3; d <= 3; d++) {
        if (isDark(px, py + d)) { dc++; break; }
      }
    }
    if (dc >= 5) {
      totalEdges++;
      edgeStrengths[dc] = (edgeStrengths[dc] || 0) + 1;
      if (dc === 5) marginalEdges++;
    }
  }
}
for (let y = 0; y < gridH - 1; y++) {
  for (let x = 0; x < gridW; x++) {
    const px1 = offX + x * cell, py1 = offY + y * cell;
    const px2 = offX + x * cell, py2 = offY + (y+1) * cell;
    let dc = 0;
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const px = px1 + (px2 - px1) * t, py = py1 + (py2 - py1) * t;
      for (let d = -3; d <= 3; d++) {
        if (isDark(px + d, py)) { dc++; break; }
      }
    }
    if (dc >= 5) {
      totalEdges++;
      edgeStrengths[dc] = (edgeStrengths[dc] || 0) + 1;
      if (dc === 5) marginalEdges++;
    }
  }
}

console.log(`Total edges: ${totalEdges}, Marginal (5/7): ${marginalEdges}`);
for (const [strength, count] of Object.entries(edgeStrengths).sort((a,b) => a[0]-b[0])) {
  console.log(`  ${strength}/7: ${count} edges (${(count/totalEdges*100).toFixed(1)}%)`);
}
