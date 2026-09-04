#!/usr/bin/env node
/**
 * Fix all broken levels by finding the minimal nudge that makes each solvable.
 * 
 * For each broken level:
 * 1. Find stuck arrows
 * 2. For each stuck arrow, try nudging its LAST point by ±1 in each direction
 * 3. Validate the nudge doesn't create degenerate paths
 * 4. If greedy solve succeeds, apply the nudge and move on
 */
const fs = require('fs');
const path = require('path');

const LEVELS_FILE = path.join(__dirname, '..', 'lib', 'arrowLevels.js');

// Load levels module
function loadLevels() {
  // Clear require cache
  delete require.cache[require.resolve('../lib/arrowLevels.js')];
  return require('../lib/arrowLevels.js');
}

function getArrowCellsSafe(arrow) {
  const cells = new Set();
  const pts = arrow.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    if (dx === 0 && dy === 0) continue; // skip degenerate segment
    let cx = x1, cy = y1;
    let safety = 0;
    while ((cx !== x2 || cy !== y2) && safety < 1000) {
      cells.add(`${cx},${cy}`);
      cx += dx; cy += dy;
      safety++;
    }
    cells.add(`${x2},${y2}`);
  }
  return cells;
}

function getEscapeDirSafe(arrow) {
  const pts = arrow.points;
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  return {
    dx: Math.sign(last[0] - prev[0]),
    dy: Math.sign(last[1] - prev[1]),
  };
}

function canEscape(arrow, allArrows, gridW, gridH) {
  const otherCells = new Set();
  for (const a of allArrows) {
    if (a.id !== arrow.id) {
      for (const c of getArrowCellsSafe(a)) otherCells.add(c);
    }
  }
  const dir = getEscapeDirSafe(arrow);
  if (dir.dx === 0 && dir.dy === 0) return false; // degenerate
  const tip = arrow.points[arrow.points.length - 1];
  let sx = tip[0] + dir.dx, sy = tip[1] + dir.dy;
  while (sx >= 0 && sy >= 0 && sx < gridW && sy < gridH) {
    if (otherCells.has(`${sx},${sy}`)) return false;
    sx += dir.dx; sy += dir.dy;
  }
  return true;
}

function greedySolve(arrows, gridW, gridH) {
  let remaining = arrows.map(a => ({...a, points: a.points.map(p => [...p])}));
  let stuck = 0, removed = 0;
  while (remaining.length > 0) {
    let found = false;
    for (const arrow of remaining) {
      if (canEscape(arrow, remaining, gridW, gridH)) {
        remaining = remaining.filter(a => a.id !== arrow.id);
        found = true; stuck = 0; removed++; break;
      }
    }
    if (!found) { stuck++; if (stuck > remaining.length) break; remaining.push(remaining.shift()); }
  }
  return { removed, stuckCount: remaining.length, stuckIds: remaining.map(a => a.id) };
}

// Find broken levels
let { LEVELS } = loadLevels();
const broken = [];
for (const level of LEVELS) {
  const result = greedySolve(level.arrows, level.gridW, level.gridH);
  if (result.stuckCount > 0) broken.push({ id: level.id, ...result });
}

console.log(`Broken levels: ${broken.map(b => `L${b.id}(${b.stuckCount}/${b.stuckCount + b.removed})`).join(', ')}`);

const nudges = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
  [-1, -1], [1, 1], [-1, 1], [1, -1],
];

let fixedCount = 0;

for (const b of broken) {
  console.log(`\n--- Level ${b.id}: ${b.stuckCount} stuck arrows ---`);
  
  // Reload levels (may have been modified)
  ({ LEVELS } = loadLevels());
  const level = LEVELS.find(l => l.id === b.id);
  if (!level) { console.log('  Level not found!'); continue; }
  
  let solved = false;
  
  // Try nudging each stuck arrow's tip
  for (const stuckId of b.stuckIds) {
    if (solved) break;
    
    for (const [ndx, ndy] of nudges) {
      // Create modified arrows
      const arrows = level.arrows.map(a => ({...a, points: a.points.map(p => [...p])}));
      const target = arrows.find(a => a.id === stuckId);
      if (!target) continue;
      
      const tip = target.points[target.points.length - 1];
      const newTip = [tip[0] + ndx, tip[1] + ndy];
      
      // Bounds check
      if (newTip[0] < 0 || newTip[1] < 0 || newTip[0] >= level.gridW || newTip[1] >= level.gridH) continue;
      
      // Check not same as previous point (would create degenerate segment)
      const prevPt = target.points[target.points.length - 2];
      if (newTip[0] === prevPt[0] && newTip[1] === prevPt[1]) continue;
      
      // Check the segment direction is still axis-aligned (horizontal or vertical)
      const segDx = newTip[0] - prevPt[0];
      const segDy = newTip[1] - prevPt[1];
      if (segDx !== 0 && segDy !== 0 && Math.abs(segDx) !== Math.abs(segDy)) continue; // not axis/diagonal aligned
      
      // Check no overlap with other arrows' cells
      const otherCells = new Set();
      for (const a of arrows) {
        if (a.id !== stuckId) {
          for (const c of getArrowCellsSafe(a)) otherCells.add(c);
        }
      }
      if (otherCells.has(`${newTip[0]},${newTip[1]}`)) continue;
      
      // Apply nudge
      target.points[target.points.length - 1] = newTip;
      
      // Test solve
      const result = greedySolve(arrows, level.gridW, level.gridH);
      
      if (result.stuckCount === 0) {
        console.log(`  ✅ SOLVED by nudging ${stuckId} tip [${tip}] → [${newTip}]`);
        
        // Apply to file
        let src = fs.readFileSync(LEVELS_FILE, 'utf8');
        // Find the specific arrow's last point and change it
        const oldStr = `[${tip[0]},${tip[1]}]`;
        const newStr = `[${newTip[0]},${newTip[1]}]`;
        
        // Find this arrow in this level's block
        const levelStart = src.indexOf(`// ── Level ${b.id} `);
        const nextLevel = src.indexOf(`// ── Level ${b.id + 1} `, levelStart + 1);
        const levelEnd = nextLevel > 0 ? nextLevel : src.indexOf('];', levelStart);
        
        const block = src.substring(levelStart, levelEnd);
        const arrowIdx = block.indexOf(`id: '${stuckId}'`);
        if (arrowIdx >= 0) {
          // Find the last occurrence of the old tip in this arrow's points
          const arrowEnd = block.indexOf('}', arrowIdx);
          const arrowStr = block.substring(arrowIdx, arrowEnd);
          const lastIdx = arrowStr.lastIndexOf(oldStr);
          if (lastIdx >= 0) {
            const newArrowStr = arrowStr.substring(0, lastIdx) + newStr + arrowStr.substring(lastIdx + oldStr.length);
            const newBlock = block.substring(0, arrowIdx) + newArrowStr + block.substring(arrowEnd);
            src = src.substring(0, levelStart) + newBlock + src.substring(levelEnd);
            fs.writeFileSync(LEVELS_FILE, src);
            console.log(`  Applied to arrowLevels.js`);
            solved = true;
            fixedCount++;
            break;
          }
        }
        
        if (!solved) {
          console.log(`  ⚠️  Could not apply to file (string not found)`);
        }
        break;
      }
    }
  }
  
  if (!solved) {
    // Try trimming last point from stuck arrows
    console.log(`  Tip nudge failed. Trying last-point trim...`);
    for (const stuckId of b.stuckIds) {
      const arrows = level.arrows.map(a => ({...a, points: a.points.map(p => [...p])}));
      const target = arrows.find(a => a.id === stuckId);
      if (!target || target.points.length <= 2) continue;
      
      target.points.pop();
      const result = greedySolve(arrows, level.gridW, level.gridH);
      
      if (result.stuckCount === 0) {
        console.log(`  ✅ SOLVED by trimming last point from ${stuckId}`);
        
        let src = fs.readFileSync(LEVELS_FILE, 'utf8');
        // Find arrow and remove its last [x,y] from the points array
        const levelStart = src.indexOf(`// ── Level ${b.id} `);
        const nextLevel = src.indexOf(`// ── Level ${b.id + 1} `, levelStart + 1);
        const levelEnd = nextLevel > 0 ? nextLevel : src.indexOf('];', levelStart);
        const block = src.substring(levelStart, levelEnd);
        const arrowIdx = block.indexOf(`id: '${stuckId}'`);
        if (arrowIdx >= 0) {
          const arrowEnd = block.indexOf('} }', arrowIdx) + 3;
          const arrowStr = block.substring(arrowIdx, arrowEnd);
          // Remove the last [x,y] before '] }'
          const lastBracket = arrowStr.lastIndexOf(',[');
          if (lastBracket >= 0) {
            const closingBracket = arrowStr.indexOf(']', lastBracket + 1);
            const newArrowStr = arrowStr.substring(0, lastBracket) + arrowStr.substring(closingBracket + 1);
            const newBlock = block.substring(0, arrowIdx) + newArrowStr + block.substring(arrowEnd);
            src = src.substring(0, levelStart) + newBlock + src.substring(levelEnd);
            fs.writeFileSync(LEVELS_FILE, src);
            console.log(`  Applied trim to arrowLevels.js`);
            solved = true;
            fixedCount++;
            break;
          }
        }
      }
    }
  }
  
  if (!solved) {
    console.log(`  ❌ Could not fix L${b.id}`);
  }
}

// Final verification
console.log(`\n${'='.repeat(60)}`);
console.log('FINAL VERIFICATION');
console.log('='.repeat(60));
({ LEVELS } = loadLevels());
const remaining = [];
for (const level of LEVELS) {
  const result = greedySolve(level.arrows, level.gridW, level.gridH);
  if (result.stuckCount > 0) remaining.push(`L${level.id}(${result.stuckCount})`);
}
if (remaining.length === 0) {
  console.log(`✅ ALL ${LEVELS.length} LEVELS PASS!`);
} else {
  console.log(`Still broken: ${remaining.join(', ')}`);
  console.log(`Fixed: ${fixedCount}/${broken.length}`);
}
