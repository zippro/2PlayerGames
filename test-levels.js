// Test script to verify all levels are solvable
const { LEVELS, solve } = require('./lib/arrowLevels');

let allPass = true;
for (const level of LEVELS) {
  const arrows = level.arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
  const solution = solve(arrows, level.gridW, level.gridH);
  if (solution) {
    console.log(`✅ Level ${level.id}: solvable (${solution.length} arrows, order: ${solution.map(a => a.id).join('→')})`);
  } else {
    console.log(`❌ Level ${level.id}: UNSOLVABLE!`);
    allPass = false;
  }
}
console.log(allPass ? '\n🎉 All levels pass!' : '\n💥 Some levels FAIL!');
