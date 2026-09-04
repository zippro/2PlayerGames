import sharp from 'sharp';
import { readFileSync } from 'fs';

const imgPath = process.argv[2];
if (!imgPath) { console.error('Usage: node trace-arrows.mjs <image.png>'); process.exit(1); }

// Load image
const { data, info } = await sharp(imgPath).raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, channels = info.channels;
console.log(`Image: ${W}x${H}, ${channels}ch`);

// Build brightness array
const brightness = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) {
  const idx = i * channels;
  brightness[i] = Math.round((data[idx] + data[idx + 1] + data[idx + 2]) / 3);
}

function isDark(x, y) {
  const ix = Math.round(x), iy = Math.round(y);
  if (ix < 0 || iy < 0 || ix >= W || iy >= H) return false;
  return brightness[iy * W + ix] < 120;
}

// Step 1: Find content bounds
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
console.log(`Content bounds: (${minX},${minY}) to (${maxX},${maxY})`);

// Step 2: Find cell size by scanning for horizontal line spacings
function findSpacings(scanVertical) {
  const testPositions = [];
  const [lo, hi] = scanVertical ? [minX, maxX] : [minY, maxY];
  const [sLo, sHi] = scanVertical ? [minY, maxY] : [minX, maxX];
  for (let p = lo + (hi - lo) * 0.2; p < lo + (hi - lo) * 0.8; p += (hi - lo) * 0.1) {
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
    const s = Math.round((bestLines[i] - bestLines[i - 1]) * 2) / 2;
    spacings[s] = (spacings[s] || 0) + 1;
  }
  let best = 30, bestCnt = 0;
  for (const [s, c] of Object.entries(spacings)) {
    if (c > bestCnt) { bestCnt = c; best = parseFloat(s); }
  }
  return { lines: bestLines, spacing: best };
}

const hInfo = findSpacings(true);   // horizontal lines (scanning vertically)
const vInfo = findSpacings(false);  // vertical lines (scanning horizontally)
const cellSize = Math.round((hInfo.spacing + vInfo.spacing) / 2 * 2) / 2;
console.log(`Cell size: ${cellSize} (h=${hInfo.spacing}, v=${vInfo.spacing})`);

// Step 3: Try multiple cell sizes to find the best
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
for (let cellTest = cellSize - 3; cellTest <= cellSize + 3; cellTest += 0.5) {
  for (let oxOff = -5; oxOff <= 5; oxOff += 1) {
    for (let oyOff = -5; oyOff <= 5; oyOff += 1) {
      const ox = minX + oxOff, oy = minY + oyOff;
      const gw = Math.round((maxX - ox) / cellTest) + 1;
      const gh = Math.round((maxY - oy) / cellTest) + 1;
      if (gw < 3 || gh < 3 || gw > 40 || gh > 40) continue;
      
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

console.log(`Best grid: offX=${bestConfig.offX}, offY=${bestConfig.offY}, cell=${bestConfig.cell}, ${bestConfig.gridW}x${bestConfig.gridH}, edges=${bestEdgeCount}`);

const { offX, offY, cell, gridW, gridH } = bestConfig;
const maxCol = gridW - 1, maxRow = gridH - 1;

// Step 4: Build adjacency graph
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

console.log(`Edges: ${edgeCount}`);

// Check degree distribution
const deg1 = [], deg3plus = [];
for (const [node, neighbors] of Object.entries(adj)) {
  if (neighbors.length === 1) deg1.push(node);
  if (neighbors.length >= 3) deg3plus.push({ node, deg: neighbors.length });
}
console.log(`Degree-1 (endpoints): ${deg1.length}, Degree-3+: ${deg3plus.length}`);
if (deg3plus.length > 0) {
  console.log('  Junctions:', deg3plus.map(d => `${d.node}:${d.deg}`).join(', '));
}

// Step 5: Trace paths from endpoints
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

// Step 6: Simplify paths
function simplify(coords) {
  if (coords.length <= 2) return coords;
  const s = [coords[0]];
  for (let j = 1; j < coords.length - 1; j++) {
    const [px, py] = coords[j - 1], [cx, cy] = coords[j], [nx, ny] = coords[j + 1];
    if ((cx - px) !== (nx - cx) || (cy - py) !== (ny - cy)) s.push(coords[j]);
  }
  s.push(coords[coords.length - 1]);
  return s;
}

// Step 7: Create arrows (both orientations to test)
const arrows = paths.map((path, i) => ({
  id: 'h' + String(i + 1).padStart(2, '0'),
  points: simplify(path)
}));

console.log(`\nTraced ${arrows.length} arrows:`);
arrows.forEach(a => {
  const pts = a.points.map(p => `[${p}]`).join('→');
  console.log(`  ${a.id}: ${pts}`);
});

// Step 8: Solver
function getCells(a) {
  const c = new Set(); const p = a.points;
  for (let i = 0; i < p.length - 1; i++) {
    const [x1, y1] = p[i], [x2, y2] = p[i + 1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { c.add(`${cx},${cy}`); cx += dx; cy += dy; }
    c.add(`${x2},${y2}`);
  }
  return c;
}
function escDir(a) {
  const p = a.points; const l = p[p.length - 1], pr = p[p.length - 2];
  return { dx: Math.sign(l[0] - pr[0]), dy: Math.sign(l[1] - pr[1]) };
}
function canEsc(a, all) {
  const oc = new Set();
  for (const b of all) if (b.id !== a.id) for (const c of getCells(b)) oc.add(c);
  const t = a.points[a.points.length - 1]; const { dx, dy } = escDir(a);
  let cx = t[0] + dx, cy = t[1] + dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    if (oc.has(`${cx},${cy}`)) return false; cx += dx; cy += dy;
  }
  return true;
}
function solve(arr) {
  if (!arr.length) return [];
  for (const a of arr) {
    if (canEsc(a, arr)) {
      const rest = arr.filter(b => b.id !== a.id);
      const sub = solve(rest);
      if (sub !== null) return [a, ...sub];
    }
  }
  return null;
}
function flip(a) { return { id: a.id, points: [...a.points].reverse() }; }

// Step 9: Find correct orientations by trying all 2^N combinations
// Use iterative approach with pruning
console.log(`\nFinding correct orientations for ${arrows.length} arrows...`);

function findOrientations(arrows) {
  const N = arrows.length;
  
  // Detect which endpoints have clear arrowheads
  function hasArrowhead(gx, gy, dir) {
    const px = offX + gx * cell, py = offY + gy * cell;
    let c = 0;
    for (let d = 3; d <= 12; d++) {
      let tx = px, ty = py;
      if (dir === 'R') tx += d; else if (dir === 'L') tx -= d;
      else if (dir === 'D') ty += d; else ty -= d;
      if (isDark(tx, ty)) c++;
    }
    return c;
  }
  
  // Score each arrow's orientation confidence
  const orientedArrows = arrows.map(a => {
    const pts = a.points;
    const s = pts[0], e = pts[pts.length - 1];
    const sN = pts[1], eN = pts[pts.length - 2];
    
    const sDir = s[0] > sN[0] ? 'R' : s[0] < sN[0] ? 'L' : s[1] > sN[1] ? 'D' : 'U';
    const eDir = e[0] > eN[0] ? 'R' : e[0] < eN[0] ? 'L' : e[1] > eN[1] ? 'D' : 'U';
    
    const sScore = hasArrowhead(s[0], s[1], sDir);
    const eScore = hasArrowhead(e[0], e[1], eDir);
    
    // Higher score = more likely to be arrowhead = should be at end
    const confidence = Math.abs(sScore - eScore);
    const shouldFlip = sScore > eScore; // start has more arrowhead evidence
    
    return {
      arrow: a,
      shouldFlip,
      confidence,
      sScore,
      eScore
    };
  });
  
  // Sort by confidence (most confident first)
  orientedArrows.sort((a, b) => b.confidence - a.confidence);
  
  // Use threshold of 2 to maximize confident classifications
  const confidentThreshold = 2;
  const confident = orientedArrows.filter(o => o.confidence >= confidentThreshold);
  const uncertain = orientedArrows.filter(o => o.confidence < confidentThreshold);
  
  console.log(`  Confident orientations: ${confident.length}, Uncertain: ${uncertain.length}`);
  confident.forEach(o => {
    console.log(`    ${o.arrow.id}: s=${o.sScore} e=${o.eScore} -> ${o.shouldFlip ? 'FLIP' : 'KEEP'} (conf=${o.confidence})`);
  });
  
  // Apply confident orientations
  const base = [];
  for (const o of orientedArrows) {
    if (o.confidence >= confidentThreshold) {
      base.push(o.shouldFlip ? flip(o.arrow) : { ...o.arrow });
    }
  }
  
  // For uncertain arrows, try all 2^uncertain.length combinations
  const uncertainArrows = uncertain.map(o => o.arrow);
  const uncertainCount = uncertainArrows.length;
  const totalCombinations = Math.pow(2, uncertainCount);
  console.log(`  Trying ${totalCombinations} combinations for ${uncertainCount} uncertain arrows...`);
  
  if (totalCombinations > 1000000) {
    // Too many — use guided random sampling with confident arrows locked
    console.log('  (Using guided random sampling)');
    for (let attempt = 0; attempt < 500000; attempt++) {
      const test = [...base];
      for (let i = 0; i < uncertainCount; i++) {
        test.push(Math.random() < 0.5 ? flip(uncertainArrows[i]) : { ...uncertainArrows[i] });
      }
      const sol = solve(test);
      if (sol) {
        const result = [];
        for (const orig of arrows) {
          result.push(test.find(t => t.id === orig.id));
        }
        return result;
      }
    }
    return null;
  }
  
  for (let mask = 0; mask < totalCombinations; mask++) {
    const test = [...base];
    for (let i = 0; i < uncertainCount; i++) {
      test.push((mask >> i) & 1 ? flip(uncertainArrows[i]) : { ...uncertainArrows[i] });
    }
    const sol = solve(test);
    if (sol) {
      // Reconstruct with original IDs in order
      const result = [];
      for (const orig of arrows) {
        const found = test.find(t => t.id === orig.id);
        result.push(found);
      }
      return result;
    }
  }
  
  return null;
}

const t0 = Date.now();
const oriented = findOrientations(arrows);
const elapsed = Date.now() - t0;

if (oriented) {
  console.log(`\n✅ SOLVABLE! Found in ${elapsed}ms`);
  
  // Show which were flipped
  for (let i = 0; i < arrows.length; i++) {
    const orig = JSON.stringify(arrows[i].points);
    const final = JSON.stringify(oriented[i].points);
    if (orig !== final) console.log(`  FLIPPED: ${arrows[i].id}`);
  }
  
  // Verify
  const sol = solve(oriented);
  console.log(`\nSolution order: ${sol.map(a => a.id).join(' → ')}`);
  
  // Output JS level data
  console.log('\n// ═══ LEVEL DATA ═══');
  console.log(`  {`);
  console.log(`    id: LEVEL_ID, gridW: ${gridW}, gridH: ${gridH},`);
  console.log(`    arrows: [`);
  for (const a of oriented) {
    const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(', ');
    console.log(`      { id: '${a.id}', points: [${pts}] },`);
  }
  console.log(`    ],`);
  console.log(`  }`);
} else {
  console.log(`\n❌ No solvable orientation found in ${elapsed}ms`);
  // Still output the traced data for manual fixing
  console.log('\n// ═══ UNVERIFIED LEVEL DATA (needs manual orientation fix) ═══');
  console.log(`  {`);
  console.log(`    id: LEVEL_ID, gridW: ${gridW}, gridH: ${gridH},`);
  console.log(`    arrows: [`);
  for (const a of arrows) {
    const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(', ');
    console.log(`      { id: '${a.id}', points: [${pts}] },`);
  }
  console.log(`    ],`);
  console.log(`  }`);
}
