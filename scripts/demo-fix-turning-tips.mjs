/**
 * Demonstrate the fix: Remove 1-cell direction-changing segments at arrow endpoints
 * Shows before/after for Level 100
 * 
 * Usage: node scripts/demo-fix-turning-tips.mjs
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS } = require('../lib/arrowLevels.js');

const level = LEVELS.find(l => l.id === 100);
const { gridW, gridH, arrows } = level;

function countCells(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
  }
  cells.add(`${pts[pts.length-1][0]},${pts[pts.length-1][1]}`);
  return cells.size;
}

function segLen(p1, p2) {
  return Math.abs(p1[0]-p2[0]) + Math.abs(p1[1]-p2[1]);
}

function segDir(p1, p2) {
  return p1[0] !== p2[0] ? 'H' : 'V';
}

/**
 * Clean arrow endpoints: remove 1-cell direction-changing segments
 * at the start and end of the path
 */
function cleanEndpoints(points) {
  let pts = [...points.map(p => [...p])];
  
  // Clean the END (last segment)
  let changed = true;
  while (changed && pts.length > 2) {
    changed = false;
    const last = pts[pts.length - 1];
    const prev = pts[pts.length - 2];
    const prev2 = pts[pts.length - 3];
    const lastLen = segLen(last, prev);
    const lastDir = segDir(last, prev);
    const prevDir = segDir(prev, prev2);
    if (lastLen === 1 && lastDir !== prevDir) {
      pts.pop();
      changed = true;
    }
  }
  
  // Clean the START (first segment)
  changed = true;
  while (changed && pts.length > 2) {
    changed = false;
    const first = pts[0];
    const second = pts[1];
    const third = pts[2];
    const firstLen = segLen(first, second);
    const firstDir = segDir(first, second);
    const secondDir = segDir(second, third);
    if (firstLen === 1 && firstDir !== secondDir) {
      pts.shift();
      changed = true;
    }
  }
  
  return pts;
}

console.log(`Level 100: ${gridW}×${gridH}, ${arrows.length} arrows`);
console.log(`\n${'═'.repeat(70)}`);
console.log(`BEFORE/AFTER ENDPOINT CLEANUP`);
console.log(`${'═'.repeat(70)}`);

let fixedTips = 0, fixedTails = 0, totalFixed = 0;
let removedArrows = 0;
const fixedArrows = [];

for (const a of arrows) {
  const origPts = a.points;
  const cleanPts = cleanEndpoints(origPts);
  const cleanCells = countCells(cleanPts);
  
  const origStr = origPts.map(p => `[${p}]`).join(' → ');
  const cleanStr = cleanPts.map(p => `[${p}]`).join(' → ');
  
  if (origStr !== cleanStr) {
    totalFixed++;
    const origCells = countCells(origPts);
    
    // Determine what changed
    const origFirst = origPts[0];
    const cleanFirst = cleanPts[0];
    const tailChanged = origFirst[0] !== cleanFirst[0] || origFirst[1] !== cleanFirst[1];
    
    const origLast = origPts[origPts.length-1];
    const cleanLast = cleanPts[cleanPts.length-1];
    const tipChanged = origLast[0] !== cleanLast[0] || origLast[1] !== cleanLast[1];
    
    if (tipChanged) fixedTips++;
    if (tailChanged) fixedTails++;
    
    const changes = [];
    if (tailChanged) changes.push('TAIL');
    if (tipChanged) changes.push('TIP');
    
    if (cleanCells < 4) {
      removedArrows++;
      console.log(`\n❌ ${a.id} (${changes.join('+')}) — WOULD BECOME TOO SHORT (${cleanCells} cells)`);
      console.log(`   BEFORE: ${origStr}`);
      console.log(`   AFTER:  ${cleanStr}`);
      fixedArrows.push({ ...a, points: origPts }); // Keep original
    } else {
      console.log(`\n✅ ${a.id} (${changes.join('+')}) — ${origPts.length}→${cleanPts.length} waypoints, ${origCells}→${cleanCells} cells`);
      console.log(`   BEFORE: ${origStr}`);
      console.log(`   AFTER:  ${cleanStr}`);
      
      // Show the escape direction change
      const origEscDir = origPts.length >= 2 ? 
        `${origLast[0] > origPts[origPts.length-2][0] ? 'RIGHT' : origLast[0] < origPts[origPts.length-2][0] ? 'LEFT' : origLast[1] > origPts[origPts.length-2][1] ? 'DOWN' : 'UP'}` : '?';
      const cleanEscDir = cleanPts.length >= 2 ?
        `${cleanLast[0] > cleanPts[cleanPts.length-2][0] ? 'RIGHT' : cleanLast[0] < cleanPts[cleanPts.length-2][0] ? 'LEFT' : cleanLast[1] > cleanPts[cleanPts.length-2][1] ? 'DOWN' : 'UP'}` : '?';
      
      if (origEscDir !== cleanEscDir) {
        console.log(`   ESCAPE: ${origEscDir} → ${cleanEscDir}`);
      }
      
      fixedArrows.push({ ...a, points: cleanPts });
    }
  } else {
    fixedArrows.push(a);
  }
}

console.log(`\n${'═'.repeat(70)}`);
console.log(`SUMMARY`);
console.log(`${'═'.repeat(70)}`);
console.log(`Total arrows: ${arrows.length}`);
console.log(`Fixed: ${totalFixed} (${fixedTips} tips, ${fixedTails} tails)`);
console.log(`Would become too short: ${removedArrows}`);
console.log(`\nRemaining issues after fix:`);

// Check for remaining turning tips/tails
let remainingTips = 0, remainingTails = 0;
for (const a of fixedArrows) {
  const pts = a.points;
  if (pts.length > 2) {
    const last = pts[pts.length-1], prev = pts[pts.length-2], prev2 = pts[pts.length-3];
    if (segLen(last, prev) === 1 && segDir(last, prev) !== segDir(prev, prev2)) remainingTips++;
    
    const first = pts[0], second = pts[1], third = pts[2];
    if (segLen(first, second) === 1 && segDir(first, second) !== segDir(second, third)) remainingTails++;
  }
}
console.log(`  Turning tips remaining: ${remainingTips}`);
console.log(`  Turning tails remaining: ${remainingTails}`);
