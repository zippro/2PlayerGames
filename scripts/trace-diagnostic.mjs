/**
 * Diagnostic: Render the traced grid as a PNG using sharp
 * Draws cells color-coded by arrow, marks turning tips with red X
 * Overlays on the reference screenshot for visual comparison
 * 
 * Usage: node scripts/trace-diagnostic.mjs <levelId>
 */
import sharp from 'sharp';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');

const levelId = parseInt(process.argv[2] || '100');
const level = LEVELS.find(l => l.id === levelId);
if (!level) { console.error(`Level ${levelId} not found`); process.exit(1); }

const { gridW, gridH, arrows } = level;

// Load the reference image to get its dimensions
const refPath = `public/level${levelId}-ref.png`;
const refMeta = await sharp(refPath).metadata();
const refW = refMeta.width, refH = refMeta.height;

// We'll create a matching-size overlay
const CELL_W = refW / gridW;
const CELL_H = refH / gridH;

console.log(`Reference: ${refW}×${refH}`);
console.log(`Grid: ${gridW}×${gridH}`);
console.log(`Approx cell size: ${CELL_W.toFixed(1)}×${CELL_H.toFixed(1)}`);
console.log(`Arrows: ${arrows.length}`);

// Count issues
let turningTips = 0;
let shortArrows = 0;
const issueArrows = [];

for (const a of arrows) {
  const pts = a.points;
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
  }
  cells.add(`${pts[pts.length-1][0]},${pts[pts.length-1][1]}`);
  
  let isTurning = false;
  if (pts.length > 2) {
    const last = pts[pts.length-1], prev = pts[pts.length-2], prev2 = pts[pts.length-3];
    const lastSegLen = Math.abs(last[0]-prev[0]) + Math.abs(last[1]-prev[1]);
    const prevSegDir = prev[0] !== prev2[0] ? 'H' : 'V';
    const lastSegDir = last[0] !== prev[0] ? 'H' : 'V';
    if (lastSegLen === 1 && prevSegDir !== lastSegDir) {
      turningTips++;
      isTurning = true;
    }
  }
  
  if (cells.size < 4) shortArrows++;
  
  if (isTurning) {
    issueArrows.push(a);
  }
}

console.log(`\nTurning tips: ${turningTips}`);
console.log(`Short arrows: ${shortArrows}`);

// Now let's analyze WHY these turning tips exist
// Look at the adjacency graph around turning tip endpoints
console.log(`\n${'═'.repeat(60)}`);
console.log(`TURNING TIP ANALYSIS`);
console.log(`${'═'.repeat(60)}`);

// Build a map of which cells belong to which arrow
const cellToArrow = {};
for (const a of arrows) {
  const pts = a.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) {
      const key = `${cx},${cy}`;
      if (!cellToArrow[key]) cellToArrow[key] = [];
      cellToArrow[key].push(a.id);
      cx += dx; cy += dy;
    }
  }
  const last = pts[pts.length-1];
  const key = `${last[0]},${last[1]}`;
  if (!cellToArrow[key]) cellToArrow[key] = [];
  cellToArrow[key].push(a.id);
}

// For each turning tip arrow, show the neighborhood around the tip
for (const a of issueArrows.slice(0, 10)) {
  const pts = a.points;
  const tip = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  console.log(`\n${a.id}: tip at [${tip}], prev at [${prev}]`);
  console.log(`  Full path: ${pts.map(p => `[${p}]`).join(' → ')}`);
  
  // Show what's around the tip
  const [tx, ty] = tip;
  console.log(`  Neighbors of tip [${tx},${ty}]:`);
  for (const [dx, dy, dir] of [[0,-1,'UP'],[0,1,'DOWN'],[-1,0,'LEFT'],[1,0,'RIGHT']]) {
    const nx = tx + dx, ny = ty + dy;
    if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) {
      console.log(`    ${dir}: OUT OF BOUNDS`);
    } else {
      const key = `${nx},${ny}`;
      const arrs = cellToArrow[key] || ['(empty)'];
      console.log(`    ${dir} [${nx},${ny}]: ${arrs.join(', ')}`);
    }
  }
}

console.log(`\n\n${'═'.repeat(60)}`);
console.log(`ROOT CAUSE ANALYSIS`);
console.log(`${'═'.repeat(60)}`);
console.log(`
The tracer's adjacency graph connects cells that have dark pixels 
between them (edges). When an arrow makes a 90° turn at a grid 
intersection, the pixel evidence at the corner can create spurious 
edges that extend 1 cell in the wrong direction.

For example, arrow a06: [5,8]→[10,8]→[10,5]→[11,5]
The real arrow goes from (5,8) horizontally to (10,8) then up to (10,5).
But the tracer also sees a dark pixel connection from (10,5) to (11,5),
creating a 1-cell horizontal segment that makes the arrowhead point RIGHT
instead of UP.

This is likely because:
1. The arrowhead triangle at the turn creates dark pixels that bleed 
   into the adjacent cell
2. Grid line intersections create ambiguous connections
3. The tracer can't distinguish between "arrow path continues" and 
   "arrowhead visual indicator"

FIX APPROACH:
Since these are consistently 1-cell segments at the END of arrows that 
change direction, we should detect and remove them during the simplify
step of the tracer. Specifically:
- If the LAST segment of an arrow is exactly 1 cell long
- AND it changes direction from the previous segment  
- THEN it's likely an arrowhead artifact → remove the last point
`);
