import { LEVELS, getArrowCells } from '../lib/arrowLevels.js';

// Check only levels 15-19
for (let id = 15; id <= 19; id++) {
  const level = LEVELS.find(l => l.id === id);
  if (!level) { console.log(`Level ${id}: NOT FOUND`); continue; }
  
  // Check bounds
  let oob = [];
  for (const a of level.arrows) {
    for (const [x,y] of a.points) {
      if (x < 0 || y < 0 || x >= level.gridW || y >= level.gridH)
        oob.push(`${a.id}:[${x},${y}]`);
    }
  }
  
  // Check overlaps
  const cellMap = new Map();
  for (const a of level.arrows) {
    for (const c of getArrowCells(a)) {
      if (cellMap.has(c)) cellMap.get(c).push(a.id);
      else cellMap.set(c, [a.id]);
    }
  }
  const overlaps = [...cellMap.entries()].filter(([,ids]) => ids.length > 1);
  
  console.log(`Level ${id}: ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows${oob.length ? ' ⚠️OOB: ' + oob.join(', ') : ' ✅bounds'}${overlaps.length ? ' ⚠️OVERLAP: ' + overlaps.length + ' cells' : ' ✅no-overlaps'}`);
  for (const [cell, ids] of overlaps) {
    console.log(`  overlap at ${cell}: ${ids.join(', ')}`);
  }
}
