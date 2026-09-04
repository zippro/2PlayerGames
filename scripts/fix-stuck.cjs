#!/usr/bin/env node
/**
 * Fix unsolvable levels by finding stuck arrows and making minimal
 * point adjustments (nudge tip by 1 cell) to break deadlocks.
 * 
 * Strategy:
 * 1. Run the game solver to find WHICH arrows get stuck
 * 2. For stuck arrows, try nudging their last point ±1 cell in each direction
 * 3. After nudging, re-run SA to see if it becomes solvable
 * 4. Pick the minimal nudge that makes the level solvable
 * 
 * Usage: node scripts/fix-stuck.mjs <level-id> [--timeout 60]
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const cwd = path.join(__dirname, '..');
const LEVELS_FILE = path.join(cwd, 'lib', 'arrowLevels.js');

const levelId = parseInt(process.argv[2] || '0');
const timeout = parseInt(process.argv.find((a,i,arr) => arr[i-1] === '--timeout') || '60');
if (!levelId) { console.error('Usage: node scripts/fix-stuck.mjs <level-id>'); process.exit(1); }

function run(cmd, t = 30000) {
  try { return execSync(cmd, { cwd, encoding: 'utf8', timeout: t, maxBuffer: 50*1024*1024 }); }
  catch(e) { return (e.stdout||'') + (e.stderr||''); }
}

// Step 1: Identify which arrows get stuck
console.log(`Level ${levelId}: Finding stuck arrows...`);

const stuckCheck = run(`node -e "
  const {LEVELS, canArrowEscape, getArrowCells} = require('./lib/arrowLevels.js');
  const level = LEVELS.find(l => l.id === ${levelId});
  if (!level) { console.log('NOT_FOUND'); process.exit(1); }
  
  // Try removing arrows greedily — which ones remain?
  let arrows = level.arrows.map(a => ({...a, points: a.points.map(p=>[...p])}));
  let stuck = 0;
  while (arrows.length > 0) {
    let found = false;
    for (const arrow of arrows) {
      if (canArrowEscape(arrow, arrows, level.gridW, level.gridH)) {
        arrows = arrows.filter(a => a.id !== arrow.id);
        found = true; stuck = 0; break;
      }
    }
    if (!found) { stuck++; if (stuck > arrows.length) break; arrows.push(arrows.shift()); }
  }
  
  // Output stuck arrow IDs
  const stuckIds = arrows.map(a => a.id);
  console.log(JSON.stringify({ total: level.arrows.length, stuck: stuckIds.length, ids: stuckIds }));
"`);

console.log('Stuck analysis:', stuckCheck.trim());

let stuckData;
try { stuckData = JSON.parse(stuckCheck.trim()); } catch(e) {
  console.error('Failed to parse stuck data');
  process.exit(1);
}

if (stuckData.stuck === 0) {
  console.log('✅ Level is already solvable!');
  process.exit(0);
}

console.log(`\n${stuckData.stuck}/${stuckData.total} arrows stuck: ${stuckData.ids.slice(0,10).join(', ')}${stuckData.ids.length > 10 ? '...' : ''}`);

// Step 2: For each stuck arrow, try nudging the tip point
// The tip is the LAST point — we try moving it ±1 in each axis direction
console.log(`\nTrying tip nudges for stuck arrows...`);

const nudges = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [-1, -1], [1, -1], [-1, 1],
];

for (const stuckId of stuckData.ids.slice(0, 15)) { // Try first 15 stuck arrows
  for (const [ndx, ndy] of nudges) {
    // Read current source, nudge the tip, write, test
    const nudgeResult = run(`node -e "
      const {LEVELS, canArrowEscape} = require('./lib/arrowLevels.js');
      const level = LEVELS.find(l => l.id === ${levelId});
      const arrows = level.arrows.map(a => ({...a, points: a.points.map(p=>[...p])}));
      
      // Nudge the stuck arrow's tip
      const target = arrows.find(a => a.id === '${stuckId}');
      if (!target) { console.log('0'); process.exit(0); }
      const tip = target.points[target.points.length - 1];
      const newTip = [tip[0] + ${ndx}, tip[1] + ${ndy}];
      
      // Check bounds
      if (newTip[0] < 0 || newTip[1] < 0 || newTip[0] >= level.gridW || newTip[1] >= level.gridH) {
        console.log('0'); process.exit(0);
      }
      
      // Check no overlap with other arrows
      const {getArrowCells} = require('./lib/arrowLevels.js');
      const allOtherCells = new Set();
      for (const a of arrows) {
        if (a.id !== '${stuckId}') {
          for (const c of getArrowCells(a)) allOtherCells.add(c);
        }
      }
      if (allOtherCells.has(newTip[0]+','+newTip[1])) {
        console.log('0'); process.exit(0);
      }
      
      target.points[target.points.length - 1] = newTip;
      
      // Greedy solve with this nudge
      let remaining = [...arrows];
      let stuck = 0;
      while (remaining.length > 0) {
        let found = false;
        for (const arrow of remaining) {
          if (canArrowEscape(arrow, remaining, level.gridW, level.gridH)) {
            remaining = remaining.filter(a => a.id !== arrow.id);
            found = true; stuck = 0; break;
          }
        }
        if (!found) { stuck++; if (stuck > remaining.length) break; remaining.push(remaining.shift()); }
      }
      console.log(remaining.length === 0 ? 'SOLVED' : remaining.length);
    "`);
    
    const result = nudgeResult.trim();
    if (result === 'SOLVED') {
      console.log(`✅ SOLVED by nudging ${stuckId} tip by (${ndx},${ndy})`);
      
      // Apply the nudge to arrowLevels.js
      let src = fs.readFileSync(LEVELS_FILE, 'utf8');
      // Find the arrow in the level and modify its last point
      // We need to find the specific arrow within this level's block
      const levelBlockRe = new RegExp(`(// ── Level ${levelId} [^\\n]*\\n[\\s\\S]*?)\\}\\s*,\\s*(?=\\n\\s*// ── Level ${levelId + 1}|\\n\\];)`);
      const lm = levelBlockRe.exec(src);
      if (lm) {
        let block = lm[0];
        // Find this arrow's points and modify the last point
        const arrowRe = new RegExp(`(\\{ id: '${stuckId}', points: \\[[\\s\\S]*?,)\\[(\\d+),(\\d+)\\]\\] \\}`);
        const am2 = arrowRe.exec(block);
        if (am2) {
          const oldTip = `[${am2[2]},${am2[3]}]`;
          const newX = parseInt(am2[2]) + ndx;
          const newY = parseInt(am2[3]) + ndy;
          const newTip = `[${newX},${newY}]`;
          block = block.replace(
            `{ id: '${stuckId}', points: ` + am2[0].substring(am2[0].indexOf('[')),
            `{ id: '${stuckId}', points: ` + am2[0].substring(am2[0].indexOf('[')).replace(oldTip + '] }', newTip + '] }')
          );
          src = src.replace(lm[0], block);
          fs.writeFileSync(LEVELS_FILE, src);
          console.log(`  Applied: ${stuckId} tip ${oldTip} → ${newTip}`);
        }
      }
      
      // Now try to solve the rest with the game-solve SA
      console.log(`  Running full SA solve to optimize all orientations...`);
      const solveOut = run(`node scripts/game-solve.mjs ${levelId} --timeout ${timeout}`, (timeout + 10) * 1000);
      if (solveOut.includes('SOLVABLE')) {
        console.log(`  ✅ Level ${levelId} fully solved!`);
      } else {
        console.log(`  ⚠️  SA solver didn't find full solution, but greedy works. Continuing...`);
      }
      process.exit(0);
    }
    
    const remaining = parseInt(result);
    if (!isNaN(remaining) && remaining < stuckData.stuck) {
      process.stdout.write(`  ${stuckId}+(${ndx},${ndy}): ${remaining} stuck (improved from ${stuckData.stuck}) `);
    }
  }
}

console.log(`\n❌ Single-nudge approach couldn't solve L${levelId}. Trying multi-nudge...`);

// Step 3: Try nudging multiple stuck arrows at once
// For each stuck arrow, try removing it entirely (shortening by removing last segment)
for (const stuckId of stuckData.ids.slice(0, 10)) {
  const trimResult = run(`node -e "
    const {LEVELS, canArrowEscape} = require('./lib/arrowLevels.js');
    const level = LEVELS.find(l => l.id === ${levelId});
    const arrows = level.arrows.map(a => ({...a, points: a.points.map(p=>[...p])}));
    
    // Remove last segment (trim last point) from stuck arrow
    const target = arrows.find(a => a.id === '${stuckId}');
    if (!target || target.points.length <= 2) { console.log('SKIP'); process.exit(0); }
    target.points.pop();
    
    let remaining = [...arrows];
    let stuck = 0;
    while (remaining.length > 0) {
      let found = false;
      for (const arrow of remaining) {
        if (canArrowEscape(arrow, remaining, level.gridW, level.gridH)) {
          remaining = remaining.filter(a => a.id !== arrow.id);
          found = true; stuck = 0; break;
        }
      }
      if (!found) { stuck++; if (stuck > remaining.length) break; remaining.push(remaining.shift()); }
    }
    console.log(remaining.length === 0 ? 'SOLVED' : remaining.length);
  "`);
  
  if (trimResult.trim() === 'SOLVED') {
    console.log(`✅ SOLVED by trimming last point from ${stuckId}`);
    // Apply trim
    let src = fs.readFileSync(LEVELS_FILE, 'utf8');
    // Find the arrow and remove last point
    const arrowRe = new RegExp(`(\\{ id: '${stuckId}', points: \\[[^\\]]*(?:\\]\\s*,\\s*\\[[^\\]]*)*),\\[\\d+,\\d+\\]\\] \\}`);
    src = src.replace(arrowRe, '$1] }');
    fs.writeFileSync(LEVELS_FILE, src);
    console.log(`  Applied trim. Running full SA solve...`);
    const solveOut = run(`node scripts/game-solve.mjs ${levelId} --timeout ${timeout}`, (timeout + 10) * 1000);
    console.log(solveOut.includes('SOLVABLE') ? '  ✅ Fully solved!' : '  ⚠️  Greedy works but SA didn\'t optimize');
    process.exit(0);
  }
}

console.log(`\n❌ Could not fix L${levelId} with nudge/trim approach.`);
process.exit(1);
