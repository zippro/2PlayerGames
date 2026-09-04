#!/usr/bin/env node
/**
 * Re-trace and solve all 10 unsolvable levels from original screenshots.
 * Strategy:
 * 1. Fast-trace from screenshot → get pixel-perfect paths
 * 2. Insert into arrowLevels.js
 * 3. Fix self-crossing arrows (trim last point)
 * 4. Run game-logic solver (SA, no self-cross check — matches actual game)
 * 5. If solver succeeds, auto-patch
 * 6. If solver still fails, nudge stuck arrows by 1 cell and retry
 */
import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');

const targets = [21, 22, 26, 32, 38, 41, 43, 44, 48, 49];

function run(cmd) {
  try {
    return execSync(cmd, { cwd: join(__dirname, '..'), encoding: 'utf8', timeout: 30000 });
  } catch (e) {
    return e.stdout || e.message;
  }
}

for (const lvl of targets) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Level ${lvl}: Re-tracing from screenshot...`);
  console.log(`${'='.repeat(60)}`);
  
  // Step 1: Re-trace
  const traceOut = run(`node scripts/fast-trace.mjs public/level${lvl}-ref.png --id ${lvl} --no-solve`);
  
  // Extract the level code block from trace output
  const codeMatch = traceOut.match(/(  \/\/ ── Level \d+[\s\S]*?\n  \]\},)/);
  if (!codeMatch) {
    console.error(`❌ Could not extract level code for L${lvl}`);
    console.log(traceOut.substring(0, 500));
    continue;
  }
  
  const levelCode = codeMatch[1];
  console.log(`  Traced: ${(levelCode.match(/id: '/g) || []).length} arrows`);
  
  // Step 2: Replace in arrowLevels.js
  let src = readFileSync(LEVELS_FILE, 'utf8');
  const blockRe = new RegExp(`\\s*\\/\\/ ── Level ${lvl} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`, 'g');
  const matches = [];
  let bm;
  while ((bm = blockRe.exec(src)) !== null) {
    matches.push({ start: bm.index, end: bm.index + bm[0].length });
  }
  
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    src = src.substring(0, last.start) + '\n' + levelCode + src.substring(last.end);
    writeFileSync(LEVELS_FILE, src);
    console.log(`  ✅ Inserted into arrowLevels.js`);
  } else {
    console.error(`  ❌ Could not find level block for L${lvl}`);
    continue;
  }
  
  // Step 3: Check self-crossing and fix
  const crossCheck = run(`node -e "
    const {LEVELS, getArrowCells, getEscapeDir} = require('./lib/arrowLevels.js');
    const level = LEVELS.find(l => l.id === ${lvl});
    if (!level) { console.log('NOT FOUND'); process.exit(1); }
    let fixes = [];
    for (const a of level.arrows) {
      const fCells = getArrowCells(a);
      const fDir = getEscapeDir(a);
      const fTip = a.points[a.points.length-1];
      let fwdCross = false;
      let cx = fTip[0]+fDir.dx, cy = fTip[1]+fDir.dy;
      while(cx>=0&&cy>=0&&cx<level.gridW&&cy<level.gridH){
        if(fCells.has(cx+','+cy)){fwdCross=true;break;}cx+=fDir.dx;cy+=fDir.dy;
      }
      const rev = [...a.points].reverse();
      const rCells = getArrowCells({points:rev});
      const rDir = getEscapeDir({points:rev});
      const rTip = rev[rev.length-1];
      let revCross = false;
      cx=rTip[0]+rDir.dx;cy=rTip[1]+rDir.dy;
      while(cx>=0&&cy>=0&&cx<level.gridW&&cy<level.gridH){
        if(rCells.has(cx+','+cy)){revCross=true;break;}cx+=rDir.dx;cy+=rDir.dy;
      }
      if(fwdCross&&revCross) fixes.push(a.id);
    }
    console.log(JSON.stringify(fixes));
  "`);
  
  let crossIds = [];
  try { crossIds = JSON.parse(crossCheck.trim()); } catch(e) {}
  
  if (crossIds.length > 0) {
    console.log(`  ⚠️  ${crossIds.length} self-crossing arrows — trimming last points...`);
    // Trim last point from each self-crossing arrow
    src = readFileSync(LEVELS_FILE, 'utf8');
    for (const aid of crossIds) {
      // Find the arrow and remove the last point
      const arrowRe = new RegExp(`(\\{ id: '${aid}', points: \\[(?:\\[[^\\]]+\\],?)+)\\[\\d+,\\d+\\]\\] \\}`);
      src = src.replace(arrowRe, '$1] }');
    }
    writeFileSync(LEVELS_FILE, src);
    console.log(`  ✅ Fixed self-crossing arrows`);
  }
  
  // Step 4: Run game-logic solver (60s timeout)
  console.log(`  Running game-logic solver (60s)...`);
  const solveOut = run(`node scripts/game-solve.mjs ${lvl} --timeout 60`);
  
  if (solveOut.includes('✅ SOLVABLE')) {
    console.log(`  ✅ SOLVED — auto-patched`);
  } else {
    // Extract best score
    const bestMatch = solveOut.match(/Best: (\d+)\/(\d+)/);
    const best = bestMatch ? `${bestMatch[1]}/${bestMatch[2]}` : 'unknown';
    console.log(`  ❌ Solver got ${best}. Trying cp-solve (120s)...`);
    
    // Try CP solver
    const cpOut = run(`node scripts/cp-solve.mjs ${lvl} --timeout 120`);
    if (cpOut.includes('SOLVABLE')) {
      console.log(`  ✅ CP-SOLVED — auto-patched`);
    } else {
      const cpBest = cpOut.match(/best:\s*(\d+\/\d+)/);
      console.log(`  ❌ CP solver got ${cpBest ? cpBest[1] : 'unknown'}`);
      console.log(`  ⚠️  Level ${lvl} needs manual fixing`);
    }
  }
}

// Final validation
console.log(`\n${'='.repeat(60)}`);
console.log('Final validation of ALL levels...');
console.log(`${'='.repeat(60)}`);

const finalCheck = run(`node -e "
  const {LEVELS, canArrowEscape} = require('./lib/arrowLevels.js');
  let broken = [];
  for (const level of LEVELS) {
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
      if (!found) { stuck++; if (stuck > arrows.length) { broken.push(level.id); break; } arrows.push(arrows.shift()); }
    }
  }
  if (broken.length) console.log('❌ Broken levels: ' + broken.join(', '));
  else console.log('✅ All ' + LEVELS.length + ' levels pass');
"`);

console.log(finalCheck.trim());
