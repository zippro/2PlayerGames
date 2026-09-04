#!/usr/bin/env node
/**
 * Batch orientation solver for unsolvable levels.
 * Uses random-restart with sequential solve() check.
 * For each level: randomly flip orientations, test with solve(), keep best.
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// Clear cache and load
delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS, canArrowEscape, solve } = require('../lib/arrowLevels.js');

const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');
const TIMEOUT_PER_LEVEL = 30; // seconds per level for orientation search
const SOLVE_DEADLINE = 2000; // ms for each solve() attempt

// Find unsolvable levels
const unsolvable = [];
for (const l of LEVELS) {
  const s = solve(l.arrows, l.gridW, l.gridH, Date.now() + SOLVE_DEADLINE);
  if (!s) unsolvable.push(l.id);
}

console.log(`\n🔧 ${unsolvable.length} unsolvable levels to fix: ${unsolvable.join(', ')}\n`);

let fixed = 0;
const fixes = {}; // levelId -> fixed arrows array

for (const id of unsolvable) {
  const level = LEVELS.find(l => l.id === id);
  const N = level.arrows.length;
  const W = level.gridW, H = level.gridH;
  
  process.stdout.write(`L${String(id).padStart(2)} (${N}arr): `);
  
  const start = Date.now();
  const timeLimit = start + TIMEOUT_PER_LEVEL * 1000;
  let bestScore = 0;
  let bestConfig = null;
  let attempts = 0;
  
  // Quick score: count how many arrows can escape (not full solve, but fast)
  function quickScore(arrows) {
    return arrows.filter(a => canArrowEscape(a, arrows, W, H)).length;
  }
  
  // For small levels, try full solve with each random config
  // For large levels, use quick score to find promising configs, then solve
  
  while (Date.now() < timeLimit) {
    attempts++;
    
    // Random orientation
    const test = level.arrows.map(a => ({
      ...a,
      points: Math.random() < 0.5 ? [...a.points] : [...a.points].reverse()
    }));
    
    // Quick check first
    const qs = quickScore(test);
    
    if (qs > bestScore) {
      bestScore = qs;
      bestConfig = test.map(a => ({ ...a, points: [...a.points] }));
      
      if (qs >= 3) {
        // Try full solve on promising configs
        const solveTime = Math.min(SOLVE_DEADLINE, timeLimit - Date.now());
        if (solveTime > 100) {
          const result = solve(test, W, H, Date.now() + solveTime);
          if (result) {
            bestScore = N;
            bestConfig = test.map(a => ({ ...a, points: [...a.points] }));
            break;
          }
        }
      }
    } else if (qs >= bestScore && qs >= 3) {
      // Also try solve on configs matching best score
      const solveTime = Math.min(500, timeLimit - Date.now());
      if (solveTime > 100 && Math.random() < 0.1) {
        const result = solve(test, W, H, Date.now() + solveTime);
        if (result) {
          bestScore = N;
          bestConfig = test.map(a => ({ ...a, points: [...a.points] }));
          break;
        }
      }
    }
  }
  
  const elapsed = Math.round((Date.now() - start) / 1000);
  
  if (bestScore === N) {
    console.log(`✅ SOLVED (${attempts} attempts, ${elapsed}s)`);
    fixes[id] = bestConfig;
    fixed++;
  } else {
    // Even if not fully solved, use the best orientation found
    console.log(`⚠️ best ${bestScore}/${N} (${attempts} attempts, ${elapsed}s)`);
    if (bestConfig) {
      fixes[id] = bestConfig;
    }
  }
}

console.log(`\n📊 Fully solved: ${fixed}/${unsolvable.length}`);

// Patch the file
if (Object.keys(fixes).length > 0) {
  let src = readFileSync(LEVELS_FILE, 'utf8');
  let patched = 0;
  
  for (const [idStr, arrows] of Object.entries(fixes)) {
    const id = parseInt(idStr);
    const level = LEVELS.find(l => l.id === id);
    
    // Build new level code
    const arrowCode = arrows.map(a => 
      `    { id: '${a.id}', points: [${a.points.map(p => `[${p}]`).join(', ')}] }`
    ).join(',\n');
    
    const newCode = `  // ── Level ${id} — ${level.gridW}×${level.gridH}, ${arrows.length} arrows ──\n  { id: ${id}, gridW: ${level.gridW}, gridH: ${level.gridH}, arrows: [\n${arrowCode},\n  ]}`;
    
    // Find and replace
    const re = new RegExp(
      `  // ── Level ${id} —[^\\n]*\\n  \\{ id: ${id},[\\s\\S]*?\\]}`,
      'm'
    );
    
    if (re.test(src)) {
      src = src.replace(re, newCode);
      patched++;
    }
  }
  
  writeFileSync(LEVELS_FILE, src);
  console.log(`✅ Patched ${patched} levels`);
}

// Final verify
console.log('\n🔍 Final verification...');
delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS: L2, solve: solve2 } = require('../lib/arrowLevels.js');
let ok = 0, stillBad = [];
for (const l of L2) {
  const s = solve2(l.arrows, l.gridW, l.gridH, Date.now() + 5000);
  if (s) ok++; else stillBad.push(l.id);
}
console.log(`Solvable: ${ok}/${L2.length}`);
if (stillBad.length > 0) console.log(`Still unsolvable: ${stillBad.join(', ')}`);
