#!/usr/bin/env node
/**
 * Fixed batch orientation solver.
 * Uses random-restart + greedy hill climbing with sequential solve().
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS, canArrowEscape, solve } = require('../lib/arrowLevels.js');
const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');

const TIMEOUT_PER_LEVEL = 45; // seconds
const SOLVE_MS = 3000; // ms per solve attempt

// Find unsolvable
const unsolvable = [];
for (const l of LEVELS) {
  const s = solve(l.arrows, l.gridW, l.gridH, Date.now() + SOLVE_MS);
  if (!s) unsolvable.push(l.id);
}
console.log(`\n🔧 ${unsolvable.length} unsolvable levels\n`);

let fixed = 0;
const fixes = {};

for (const id of unsolvable) {
  const level = LEVELS.find(l => l.id === id);
  const N = level.arrows.length;
  const W = level.gridW, H = level.gridH;
  
  process.stdout.write(`L${String(id).padStart(2)} (${N}arr): `);
  
  const start = Date.now();
  const timeLimit = start + TIMEOUT_PER_LEVEL * 1000;
  let bestSolveDepth = 0; // how many arrows we could remove sequentially
  let bestConfig = null;
  let attempts = 0;
  
  // Sequential removal depth: how many arrows can be removed before getting stuck
  function solveDepth(arrows) {
    let remaining = [...arrows];
    let depth = 0;
    const deadline = Date.now() + 200; // fast check
    while (remaining.length > 0 && Date.now() < deadline) {
      const escapable = remaining.filter(a => canArrowEscape(a, remaining, W, H));
      if (escapable.length === 0) break;
      remaining = remaining.filter(a => a.id !== escapable[0].id);
      depth++;
    }
    return depth;
  }
  
  while (Date.now() < timeLimit) {
    attempts++;
    
    // Random orientation
    const test = level.arrows.map(a => ({
      ...a,
      points: Math.random() < 0.5 ? [...a.points] : [...a.points].reverse()
    }));
    
    // Greedy hill climbing: flip arrows that improve depth
    let current = test;
    let currentDepth = solveDepth(current);
    
    if (currentDepth > bestSolveDepth) {
      bestSolveDepth = currentDepth;
      bestConfig = current.map(a => ({ ...a, points: [...a.points] }));
      
      if (currentDepth === N) {
        // Verify with full solve
        const s = solve(current, W, H, Date.now() + SOLVE_MS);
        if (s) { fixed++; console.log(`✅ SOLVED (${attempts} att, ${Math.round((Date.now()-start)/1000)}s)`); break; }
      }
    }
    
    // Hill climb: try flipping each arrow, keep if improves
    if (currentDepth >= 2 && Math.random() < 0.3) {
      for (let flip = 0; flip < Math.min(N, 10) && Date.now() < timeLimit; flip++) {
        const i = Math.floor(Math.random() * N);
        const flipped = current.map((a, j) => j === i ? { ...a, points: [...a.points].reverse() } : a);
        const fd = solveDepth(flipped);
        if (fd > currentDepth) {
          current = flipped;
          currentDepth = fd;
          if (currentDepth > bestSolveDepth) {
            bestSolveDepth = currentDepth;
            bestConfig = current.map(a => ({ ...a, points: [...a.points] }));
          }
        }
        if (currentDepth === N) {
          const s = solve(current, W, H, Date.now() + SOLVE_MS);
          if (s) { 
            bestSolveDepth = N;
            bestConfig = current.map(a => ({ ...a, points: [...a.points] }));
            fixed++;
            console.log(`✅ SOLVED via hillclimb (${attempts} att, ${Math.round((Date.now()-start)/1000)}s)`);
            break;
          }
        }
      }
      if (bestSolveDepth === N) continue; // already solved, next level
    }
  }
  
  if (bestSolveDepth < N) {
    console.log(`⚠️ best ${bestSolveDepth}/${N} (${attempts} att, ${Math.round((Date.now()-start)/1000)}s)`);
  }
  
  if (bestConfig) fixes[id] = bestConfig;
}

console.log(`\n📊 Fully solved: ${fixed}/${unsolvable.length}`);

// Patch file  
if (Object.keys(fixes).length > 0) {
  let src = readFileSync(LEVELS_FILE, 'utf8');
  let patched = 0;
  
  for (const [idStr, arrows] of Object.entries(fixes)) {
    const id = parseInt(idStr);
    const level = LEVELS.find(l => l.id === id);
    
    const arrowCode = arrows.map(a => 
      `    { id: '${a.id}', points: [${a.points.map(p => `[${p}]`).join(', ')}] }`
    ).join(',\n');
    
    const newBlock = `// ── Level ${id} — ${level.gridW}×${level.gridH}, ${arrows.length} arrows ──\n  { id: ${id}, gridW: ${level.gridW}, gridH: ${level.gridH}, arrows: [\n${arrowCode},\n  ]}`;
    
    // Match the actual format in file (comment may or may not have leading spaces)
    const re = new RegExp(
      `\\s*// ── Level ${id} —[^\\n]*\\n\\s*\\{ id: ${id},[\\s\\S]*?\\]}`,
      'm'
    );
    
    if (re.test(src)) {
      src = src.replace(re, '\n' + newBlock);
      patched++;
    } else {
      console.log(`⚠️ L${id}: regex didn't match`);
    }
  }
  
  writeFileSync(LEVELS_FILE, src);
  console.log(`✅ Patched ${patched} levels`);
  
  // Verify syntax
  try {
    delete require.cache[require.resolve('../lib/arrowLevels.js')];
    require('../lib/arrowLevels.js');
    console.log('✅ Syntax OK');
  } catch (e) {
    console.log('❌ Syntax error:', e.message.split('\n')[0]);
  }
}

// Final count
delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS: L2, solve: solve2 } = require('../lib/arrowLevels.js');
let ok = 0, bad = [];
for (const l of L2) {
  const s = solve2(l.arrows, l.gridW, l.gridH, Date.now() + 5000);
  if (s) ok++; else bad.push(l.id);
}
console.log(`\n🔍 Final: ${ok}/${L2.length} solvable`);
if (bad.length > 0) console.log(`Unsolvable: ${bad.join(', ')}`);
