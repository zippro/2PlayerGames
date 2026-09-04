/**
 * FAST Arrow Tracer — CLI tool
 * 
 * Usage: node scripts/fast-trace.mjs <image.png> [--gridW N] [--gridH N] [--id N] [--minCell N]
 * 
 * Reads a screenshot, detects grid, traces all arrows, determines orientations,
 * verifies solvability, and outputs ready-to-paste JS level code.
 * 
 * The whole process takes < 2 seconds for most images.
 */
import sharp from 'sharp';

// ─── Parse args ───
const args = process.argv.slice(2);
const imgPath = args.find(a => !a.startsWith('--'));
if (!imgPath) {
  console.error('Usage: node scripts/fast-trace.mjs <image.png> [--gridW N] [--gridH N] [--id N]');
  process.exit(1);
}

let forceGridW = null, forceGridH = null, levelId = 'LEVEL_ID', forceMinCell = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--gridW' && args[i+1]) forceGridW = parseInt(args[i+1]);
  if (args[i] === '--gridH' && args[i+1]) forceGridH = parseInt(args[i+1]);
  if (args[i] === '--id' && args[i+1]) levelId = args[i+1];
  if (args[i] === '--minCell' && args[i+1]) forceMinCell = parseInt(args[i+1]);
}

const t0 = Date.now();

// ─── Load image ───
const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, ch = info.channels;
console.log(`📷 Image: ${W}×${H} (${ch}ch) — ${imgPath}`);

// ─── Build brightness map ───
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

// ─── Step 1: Find content bounds ───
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
console.log(`📐 Content: (${minX},${minY}) → (${maxX},${maxY})`);

// ─── Step 2: Detect cell size ───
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
  
  // Find mode spacing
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
console.log(`📏 Cell: ${cellSize}px (h=${hInfo.spacing}, v=${vInfo.spacing})`);

// ─── Step 3: Find optimal grid alignment ───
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
      const gw = forceGridW || (Math.round((maxX - ox) / cellTest) + 1);
      const gh = forceGridH || (Math.round((maxY - oy) / cellTest) + 1);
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
console.log(`🔲 Grid: ${gridW}×${gridH}, cell=${cell}, origin=(${offX},${offY}), edges=${bestEdgeCount}`);

// ─── Step 4: Build adjacency graph ───
const maxCol = gridW - 1, maxRow = gridH - 1;
const k = (x, y) => `${x},${y}`;
const adj = {};
let edgeCount = 0;

for (let y = 0; y <= maxRow; y++) {
  for (let x = 0; x < maxCol; x++) {
    if (hasEdge(offX, offY, cell, x, y, x + 1, y)) {
      const k1 = k(x, y), k2 = k(x + 1, y);
      if (!adj[k1]) adj[k1] = []; if (!adj[k2]) adj[k2] = [];
      adj[k1].push(k2); adj[k2].push(k1);
      edgeCount++;
    }
  }
}
for (let y = 0; y < maxRow; y++) {
  for (let x = 0; x <= maxCol; x++) {
    if (hasEdge(offX, offY, cell, x, y, x, y + 1)) {
      const k1 = k(x, y), k2 = k(x, y + 1);
      if (!adj[k1]) adj[k1] = []; if (!adj[k2]) adj[k2] = [];
      adj[k1].push(k2); adj[k2].push(k1);
      edgeCount++;
    }
  }
}

// ─── Step 5: Trace paths from endpoints ───
const deg1 = Object.entries(adj).filter(([_, n]) => n.length === 1).map(([node]) => node);
const visited = new Set();
const paths = [];

for (const start of deg1) {
  if (visited.has(start)) continue;
  const path = [start]; visited.add(start); let cur = start;
  while (true) {
    const next = adj[cur]?.find(n => !visited.has(n));
    if (!next) break;
    visited.add(next); path.push(next); cur = next;
  }
  paths.push(path.map(p => p.split(',').map(Number)));
}

// ─── Step 6: Simplify (remove collinear intermediates) ───
function simplify(coords) {
  if (coords.length <= 2) return coords;
  const s = [coords[0]];
  for (let j = 1; j < coords.length - 1; j++) {
    const [px, py] = coords[j-1], [cx, cy] = coords[j], [nx, ny] = coords[j+1];
    if ((cx - px) !== (nx - cx) || (cy - py) !== (ny - cy)) s.push(coords[j]);
  }
  s.push(coords[coords.length - 1]);
  return s;
}

const rawArrowsAll = paths.map((path, i) => ({
  id: 'a' + String(i + 1).padStart(2, '0'),
  points: simplify(path)
}));

// Filter out short arrows (< 4 cells) — these are tracing artifacts
const MIN_ARROW_CELLS = 4;

function countPathCells(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i+1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    if (dx === 0 && dy === 0) continue;
    let cx = x1, cy = y1, s = 0;
    while ((cx !== x2 || cy !== y2) && s < 500) { cells.add(cx+','+cy); cx += dx; cy += dy; s++; }
  }
  cells.add(pts[pts.length-1][0]+','+pts[pts.length-1][1]);
  return cells.size;
}

const shortArrows = rawArrowsAll.filter(a => countPathCells(a.points) < MIN_ARROW_CELLS);
const rawArrows = rawArrowsAll.filter(a => countPathCells(a.points) >= MIN_ARROW_CELLS)
  .map((a, i) => ({ ...a, id: 'a' + String(i + 1).padStart(2, '0') }));

if (shortArrows.length > 0) {
  console.log(`\n⚠️  Filtered out ${shortArrows.length} arrows shorter than ${MIN_ARROW_CELLS} cells`);
}

// ─── Step 6b: Size-gated endpoint cleanup ───
// Arrowhead triangles at corners bleed dark pixels into adjacent cells,
// creating phantom 1-cell segments that change direction at arrow endpoints.
// For arrows ≥ 6 cells these are ALWAYS arrowhead artifacts.
// For arrows < 6 cells these are genuine small L/U/S shaped arrows — keep them.
const ENDPOINT_CLEANUP_MIN_CELLS = 6;

function cleanEndpoints(points) {
  let pts = points.map(p => [...p]);

  // Clean the END — remove 1-cell direction-changing last segment
  let changed = true;
  while (changed && pts.length > 2) {
    changed = false;
    const last = pts[pts.length - 1], prev = pts[pts.length - 2], prev2 = pts[pts.length - 3];
    const lastLen = Math.abs(last[0] - prev[0]) + Math.abs(last[1] - prev[1]);
    const lastDir = last[0] !== prev[0] ? 'H' : 'V';
    const prevDir = prev[0] !== prev2[0] ? 'H' : 'V';
    if (lastLen === 1 && lastDir !== prevDir) {
      pts.pop();
      changed = true;
    }
  }

  // Clean the START — remove 1-cell direction-changing first segment
  changed = true;
  while (changed && pts.length > 2) {
    changed = false;
    const first = pts[0], second = pts[1], third = pts[2];
    const firstLen = Math.abs(first[0] - second[0]) + Math.abs(first[1] - second[1]);
    const firstDir = first[0] !== second[0] ? 'H' : 'V';
    const secondDir = second[0] !== third[0] ? 'H' : 'V';
    if (firstLen === 1 && firstDir !== secondDir) {
      pts.shift();
      changed = true;
    }
  }

  return pts;
}

let endpointFixes = 0;
for (let i = 0; i < rawArrows.length; i++) {
  const a = rawArrows[i];
  const cellCount = countPathCells(a.points);
  if (cellCount >= ENDPOINT_CLEANUP_MIN_CELLS) {
    const cleaned = cleanEndpoints(a.points);
    const cleanedCells = countPathCells(cleaned);
    // Only apply if the result is still ≥ MIN_ARROW_CELLS
    if (cleanedCells >= MIN_ARROW_CELLS && cleaned.length >= 2 &&
        JSON.stringify(cleaned) !== JSON.stringify(a.points)) {
      rawArrows[i] = { ...a, points: cleaned };
      endpointFixes++;
    }
  }
}

if (endpointFixes > 0) {
  console.log(`\n🔧 Fixed ${endpointFixes} arrows with arrowhead-artifact endpoints (≥${ENDPOINT_CLEANUP_MIN_CELLS} cells)`);
}

console.log(`\n🏹 Traced ${rawArrows.length} arrows from ${edgeCount} edges:`);
rawArrows.forEach(a => {
  const pts = a.points.map(p => `[${p}]`).join('→');
  console.log(`   ${a.id}: ${pts}`);
});

// ─── Step 7: Detect arrowhead orientations ───
function arrowheadScore(gx, gy, dir) {
  const px = offX + gx * cell, py = offY + gy * cell;
  let c = 0;
  for (let d = 3; d <= 14; d++) {
    let tx = px, ty = py;
    if (dir === 'R') tx += d;
    else if (dir === 'L') tx -= d;
    else if (dir === 'D') ty += d;
    else ty -= d;
    if (isDark(tx, ty)) c++;
  }
  return c;
}

function getEndDir(points, isStart) {
  const idx = isStart ? 0 : points.length - 1;
  const nIdx = isStart ? 1 : points.length - 2;
  const p = points[idx], n = points[nIdx];
  return p[0] > n[0] ? 'R' : p[0] < n[0] ? 'L' : p[1] > n[1] ? 'D' : 'U';
}

function flip(a) { return { id: a.id, points: [...a.points].reverse() }; }

// Filter out invalid single-point arrows (tracing artifacts)
const validArrows = rawArrows.filter(a => a.points.length >= 2);

// Score each arrow
const oriented = validArrows.map(a => {
  const pts = a.points;
  const sDir = getEndDir(pts, true);
  const eDir = getEndDir(pts, false);
  const sScore = arrowheadScore(pts[0][0], pts[0][1], sDir);
  const eScore = arrowheadScore(pts[pts.length-1][0], pts[pts.length-1][1], eDir);
  
  // Start has arrowhead evidence → flip so arrowhead is at end
  const shouldFlip = sScore > eScore;
  const confidence = Math.abs(sScore - eScore);
  
  return { arrow: a, shouldFlip, confidence, sScore, eScore };
});

// ─── Step 8: Solver ───
function getCells(a) {
  const c = new Set(); const p = a.points;
  for (let i = 0; i < p.length - 1; i++) {
    const [x1, y1] = p[i], [x2, y2] = p[i+1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { c.add(`${cx},${cy}`); cx += dx; cy += dy; }
    c.add(`${x2},${y2}`);
  }
  return c;
}

function escDir(a) {
  const p = a.points; const l = p[p.length-1], pr = p[p.length-2];
  return { dx: Math.sign(l[0] - pr[0]), dy: Math.sign(l[1] - pr[1]) };
}

function canEsc(a, all) {
  const oc = new Set();
  for (const b of all) if (b.id !== a.id) for (const c of getCells(b)) oc.add(c);
  const t = a.points[a.points.length-1]; const { dx, dy } = escDir(a);
  let cx = t[0] + dx, cy = t[1] + dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    if (oc.has(`${cx},${cy}`)) return false;
    cx += dx; cy += dy;
  }
  return true;
}

function solve(arr, deadline) {
  if (!arr.length) return [];
  if (Date.now() > deadline) return null;
  for (const a of arr) {
    if (canEsc(a, arr)) {
      const rest = arr.filter(b => b.id !== a.id);
      const sub = solve(rest, deadline);
      if (sub !== null) return [a, ...sub];
    }
  }
  return null;
}

// ─── Step 9: Find correct orientations ───
const skipSolve = args.includes('--no-solve');

if (skipSolve) {
  console.log(`\n⏭  Skipping orientation solve (--no-solve)`);
  // Use best-guess orientations from arrowhead detection
  var finalArrows = oriented.map(o => o.shouldFlip ? flip(o.arrow) : { ...o.arrow });
} else {
  console.log(`\n🔄 Finding orientations...`);

  const confidentThreshold = 2;
  const confident = oriented.filter(o => o.confidence >= confidentThreshold);
  const uncertain = oriented.filter(o => o.confidence < confidentThreshold);

  console.log(`   Confident: ${confident.length}, Uncertain: ${uncertain.length}`);

  // Apply confident orientations
  const base = oriented.filter(o => o.confidence >= confidentThreshold)
    .map(o => o.shouldFlip ? flip(o.arrow) : { ...o.arrow });
  const uncertainArrows = uncertain.map(o => o.arrow);

  var finalArrows = null;
  const solveDeadline = Date.now() + 4000; // Hard 4s time limit

  if (uncertainArrows.length <= 18) {
    // Brute force for small counts
    const totalCombos = Math.pow(2, uncertainArrows.length);
    console.log(`   Trying ${totalCombos} combinations...`);
    for (let mask = 0; mask < totalCombos; mask++) {
      if (Date.now() > solveDeadline) break;
      const test = [...base];
      for (let i = 0; i < uncertainArrows.length; i++) {
        test.push((mask >> i) & 1 ? flip(uncertainArrows[i]) : { ...uncertainArrows[i] });
      }
      const sol = solve(test, Date.now() + 500);
      if (sol) {
        finalArrows = [];
        for (const orig of rawArrows) finalArrows.push(test.find(t => t.id === orig.id));
        console.log(`\n✅ SOLVABLE! Solution: ${sol.map(a => a.id).join(' → ')}`);
        break;
      }
    }
  } else {
    // Random sampling for large counts
    const maxAttempts = 50000;
    console.log(`   Random sampling ${maxAttempts} orientations (${uncertainArrows.length} uncertain)...`);
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (Date.now() > solveDeadline) break;
      const test = [...base];
      for (let i = 0; i < uncertainArrows.length; i++) {
        test.push(Math.random() < 0.5 ? flip(uncertainArrows[i]) : { ...uncertainArrows[i] });
      }
      const sol = solve(test, Date.now() + 200);
      if (sol) {
        finalArrows = [];
        for (const orig of rawArrows) finalArrows.push(test.find(t => t.id === orig.id));
        console.log(`\n✅ SOLVABLE! (attempt ${attempt + 1}) Solution: ${sol.map(a => a.id).join(' → ')}`);
        break;
      }
    }
  }

  if (!finalArrows) {
    console.log(`\n⚠️  Could not find solvable orientation in time — using best guesses`);
    finalArrows = oriented.map(o => o.shouldFlip ? flip(o.arrow) : { ...o.arrow });
  }
}

// ─── Step 10: Output level code ───
const elapsed = Date.now() - t0;
console.log(`\n⏱  Total time: ${elapsed}ms`);
console.log(`\n${'═'.repeat(60)}`);
console.log(`LEVEL CODE (paste into arrowLevels.js):`);
console.log(`${'═'.repeat(60)}\n`);

console.log(`  // ── Level ${levelId} — ${gridW}×${gridH}, ${finalArrows.length} arrows ──`);
console.log(`  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [`);
for (const a of finalArrows) {
  const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(', ');
  console.log(`    { id: '${a.id}', points: [${pts}] },`);
}
console.log(`  ]},`);
console.log(`\n${'═'.repeat(60)}`);
