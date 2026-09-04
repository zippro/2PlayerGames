import { LEVELS, solve, canArrowEscape } from '../lib/arrowLevels.js';

console.log(`\n═══ VERIFYING ALL ${LEVELS.length} LEVELS ═══\n`);

let pass = 0, fail = 0, timeout = 0;

for (const level of LEVELS) {
  const arrows = level.arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
  
  // Check bounds
  let oob = false;
  for (const a of arrows) {
    for (const [x, y] of a.points) {
      if (x < 0 || y < 0 || x >= level.gridW || y >= level.gridH) {
        oob = true;
      }
    }
  }
  
  // Solve with timeout
  const start = Date.now();
  const deadline = start + 10000; // 10s timeout
  let solved = false;
  let timedOut = false;
  let steps = 0;
  
  function solveT(remaining) {
    if (Date.now() > deadline) return null;
    if (remaining.length === 0) return [];
    for (const arrow of remaining) {
      if (canArrowEscape(arrow, remaining, level.gridW, level.gridH)) {
        const rest = remaining.filter(a => a.id !== arrow.id);
        const sub = solveT(rest);
        if (sub !== null) return [arrow, ...sub];
      }
    }
    return null;
  }
  
  const solution = solveT(arrows);
  const elapsed = Date.now() - start;
  
  if (solution === null && elapsed >= 9900) {
    console.log(`⏱️  Level ${level.id}: TIMEOUT (${elapsed}ms) — ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows`);
    timeout++;
  } else if (solution === null) {
    console.log(`❌ Level ${level.id}: UNSOLVABLE — ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows${oob ? ' ⚠️OOB' : ''}`);
    fail++;
  } else {
    console.log(`✅ Level ${level.id}: ${solution.length} steps (${elapsed}ms) — ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows${oob ? ' ⚠️OOB' : ''}`);
    pass++;
  }
}

console.log(`\n═══ SUMMARY ═══`);
console.log(`✅ Pass: ${pass}`);
console.log(`❌ Fail: ${fail}`);
console.log(`⏱️  Timeout: ${timeout}`);
console.log(`Total: ${LEVELS.length} levels`);

if (fail === 0 && timeout === 0) {
  console.log('\n🎉 ALL LEVELS VERIFIED SOLVABLE! 🎉\n');
} else {
  console.log('\n⚠️  SOME LEVELS HAVE ISSUES\n');
  process.exit(1);
}
