#!/usr/bin/env node
/**
 * Aggressive orientation solver for remaining 16 unsolvable levels.
 * Full hill-climbing with exhaustive flips, 120s per level.
 */
import { createRequire } from 'module';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS, canArrowEscape, solve } = require('../lib/arrowLevels.js');
const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');

const TARGET = [16, 20, 21, 22, 26, 29, 32, 38, 40, 42, 43, 44, 45, 48, 49, 50];
const TIMEOUT = 120; // seconds per level

console.log(`\n🔧 Aggressive solver for ${TARGET.length} levels (${TIMEOUT}s each)\n`);

let fixed = 0;
const fixes = {};

for (const id of TARGET) {
  const level = LEVELS.find(l => l.id === id);
  const N = level.arrows.length;
  const W = level.gridW, H = level.gridH;
  
  process.stdout.write(`L${String(id).padStart(2)} (${N}arr): `);
  
  const start = Date.now();
  const timeLimit = start + TIMEOUT * 1000;
  let bestDepth = 0;
  let bestConfig = null;
  let attempts = 0;
  let solved = false;
  
  function solveDepth(arrows, maxMs = 300) {
    let remaining = [...arrows];
    let depth = 0;
    const deadline = Date.now() + maxMs;
    while (remaining.length > 0 && Date.now() < deadline) {
      const escapable = remaining.filter(a => canArrowEscape(a, remaining, W, H));
      if (escapable.length === 0) break;
      remaining = remaining.filter(a => a.id !== escapable[0].id);
      depth++;
    }
    return remaining.length === 0 ? N : depth;
  }
  
  while (Date.now() < timeLimit && !solved) {
    attempts++;
    
    // Random start
    let current = level.arrows.map(a => ({
      ...a,
      points: Math.random() < 0.5 ? [...a.points] : [...a.points].reverse()
    }));
    
    let currentDepth = solveDepth(current);
    
    // Exhaustive hill climbing: try flipping EVERY arrow
    let improved = true;
    while (improved && Date.now() < timeLimit && !solved) {
      improved = false;
      // Shuffle order for diversity
      const order = [...Array(N).keys()].sort(() => Math.random() - 0.5);
      
      for (const i of order) {
        if (Date.now() >= timeLimit) break;
        
        const flipped = current.map((a, j) => 
          j === i ? { ...a, points: [...a.points].reverse() } : a
        );
        const fd = solveDepth(flipped);
        
        if (fd > currentDepth) {
          current = flipped;
          currentDepth = fd;
          improved = true;
          
          if (currentDepth > bestDepth) {
            bestDepth = currentDepth;
            bestConfig = current.map(a => ({ ...a, points: [...a.points] }));
          }
          
          if (currentDepth === N) {
            // Full solve verify
            const s = solve(current, W, H, Date.now() + 10000);
            if (s) {
              solved = true;
              bestConfig = current.map(a => ({ ...a, points: [...a.points] }));
              bestDepth = N;
              break;
            }
          }
        }
      }
    }
    
    if (currentDepth > bestDepth) {
      bestDepth = currentDepth;
      bestConfig = current.map(a => ({ ...a, points: [...a.points] }));
    }
  }
  
  const elapsed = Math.round((Date.now() - start) / 1000);
  
  if (solved) {
    console.log(`✅ SOLVED (${attempts} restarts, ${elapsed}s)`);
    fixed++;
  } else {
    console.log(`⚠️ best ${bestDepth}/${N} (${attempts} restarts, ${elapsed}s)`);
  }
  
  if (bestConfig) fixes[id] = bestConfig;
}

console.log(`\n📊 Solved: ${fixed}/${TARGET.length}`);

// Patch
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
    
    const re = new RegExp(
      `\\s*// ── Level ${id} —[^\\n]*\\n\\s*\\{ id: ${id},[\\s\\S]*?\\]}`,
      'm'
    );
    
    if (re.test(src)) {
      src = src.replace(re, '\n' + newBlock);
      patched++;
    }
  }
  
  writeFileSync(LEVELS_FILE, src);
  console.log(`✅ Patched ${patched} levels`);
}

// Final verify
delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS: L2, solve: solve2 } = require('../lib/arrowLevels.js');
let ok = 0, bad = [];
for (const l of L2) {
  const s = solve2(l.arrows, l.gridW, l.gridH, Date.now() + 10000);
  if (s) ok++; else bad.push(l.id);
}
console.log(`\n🔍 Final: ${ok}/${L2.length} solvable`);
if (bad.length > 0) console.log(`Still unsolvable: ${bad.join(', ')}`);
