#!/usr/bin/env node
/**
 * Batch create levels 51-100 from reference screenshots.
 * Pipeline: trace → insert → solve orientations (tiered) → patch → verify
 * 
 * Uses exhaustive hill-climbing orientation solver (proven effective on L1-50).
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const ROOT = join(__dirname, '..');
const LEVELS_FILE = join(ROOT, 'lib', 'arrowLevels.js');

const START_LEVEL = 51;
const END_LEVEL = 100;
const SOLVE_TIMEOUT = 120; // seconds per level for orientation solving

console.log(`\n🚀 Creating levels ${START_LEVEL}-${END_LEVEL} from reference screenshots\n`);

// ─── Phase 1: Trace all levels ───
console.log('═══ PHASE 1: TRACING ═══\n');

const traced = {};

for (let id = START_LEVEL; id <= END_LEVEL; id++) {
  const refImg = join(ROOT, 'public', `level${id}-ref.png`);
  process.stdout.write(`L${String(id).padStart(3)}: `);
  
  try {
    const out = execSync(
      `node scripts/fast-trace.mjs "${refImg}" --id ${id} --no-solve`,
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 }
    );
    
    const codeMatch = out.match(/LEVEL CODE[^\n]*\n═+\n\n([\s\S]*?)\n\n═+/);
    const gridMatch = out.match(/Grid: (\d+)×(\d+)/);
    const arrowMatch = out.match(/Traced (\d+) arrows/);
    
    if (codeMatch && gridMatch) {
      const gridW = parseInt(gridMatch[1]);
      const gridH = parseInt(gridMatch[2]);
      const arrowCount = arrowMatch ? parseInt(arrowMatch[1]) : 0;
      let code = codeMatch[1].trim();
      if (code.endsWith(',')) code = code.slice(0, -1);
      
      traced[id] = { code, gridW, gridH, arrowCount };
      console.log(`${gridW}×${gridH} ${arrowCount}arr ✓`);
    } else {
      console.log('❌ no code extracted');
    }
  } catch (e) {
    console.log(`❌ ${e.message.split('\n')[0].substring(0, 60)}`);
  }
}

const tracedCount = Object.keys(traced).length;
console.log(`\n📊 Traced: ${tracedCount}/${END_LEVEL - START_LEVEL + 1}\n`);

if (tracedCount === 0) {
  console.log('❌ No levels traced, aborting');
  process.exit(1);
}

// ─── Phase 2: Append all traced levels to arrowLevels.js ───
console.log('═══ PHASE 2: INSERTING INTO arrowLevels.js ═══\n');

let src = readFileSync(LEVELS_FILE, 'utf8');

// Find the end of the LEVELS array (last "];" in the file)
const lastBracket = src.lastIndexOf('];');
if (lastBracket === -1) {
  console.log('❌ Could not find LEVELS array end');
  process.exit(1);
}

// Build new level entries
const newLevels = Object.entries(traced)
  .sort(([a], [b]) => parseInt(a) - parseInt(b))
  .map(([, data]) => data.code)
  .join(',\n\n');

// Insert before the closing "];""
src = src.substring(0, lastBracket) + ',\n\n' + newLevels + '\n' + src.substring(lastBracket);

writeFileSync(LEVELS_FILE, src);
console.log(`✅ Inserted ${tracedCount} levels\n`);

// Verify syntax
try {
  delete require.cache[require.resolve('../lib/arrowLevels.js')];
  const m = require('../lib/arrowLevels.js');
  console.log(`✅ File loads OK — ${m.LEVELS.length} total levels\n`);
} catch (e) {
  console.log(`❌ Syntax error: ${e.message.split('\n')[0]}`);
  process.exit(1);
}

// ─── Phase 3: Solve orientations using exhaustive hill-climbing ───
console.log('═══ PHASE 3: SOLVING ORIENTATIONS ═══\n');

delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS, canArrowEscape, solve } = require('../lib/arrowLevels.js');

let solved = 0, unsolvable = [];
const fixes = {};

for (let id = START_LEVEL; id <= END_LEVEL; id++) {
  if (!traced[id]) continue;
  
  const level = LEVELS.find(l => l.id === id);
  if (!level) { console.log(`L${id}: NOT FOUND in LEVELS`); continue; }
  
  const N = level.arrows.length;
  const W = level.gridW, H = level.gridH;
  
  // Quick check if already solvable
  const quickSolve = solve(level.arrows, W, H, Date.now() + 3000);
  if (quickSolve) {
    console.log(`L${String(id).padStart(3)} (${N}arr): ✅ already solvable`);
    solved++;
    continue;
  }
  
  process.stdout.write(`L${String(id).padStart(3)} (${N}arr): solving... `);
  
  const start = Date.now();
  const timeLimit = start + SOLVE_TIMEOUT * 1000;
  let bestDepth = 0;
  let bestConfig = null;
  let isSolved = false;
  let attempts = 0;
  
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
  
  while (Date.now() < timeLimit && !isSolved) {
    attempts++;
    
    let current = level.arrows.map(a => ({
      ...a,
      points: Math.random() < 0.5 ? [...a.points] : [...a.points].reverse()
    }));
    
    let currentDepth = solveDepth(current);
    
    // Exhaustive hill climbing
    let improved = true;
    while (improved && Date.now() < timeLimit && !isSolved) {
      improved = false;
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
            const s = solve(current, W, H, Date.now() + 10000);
            if (s) {
              isSolved = true;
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
  
  if (isSolved) {
    console.log(`✅ SOLVED (${attempts} restarts, ${elapsed}s)`);
    solved++;
    fixes[id] = bestConfig;
  } else {
    console.log(`⚠️ best ${bestDepth}/${N} (${attempts} restarts, ${elapsed}s)`);
    unsolvable.push(id);
    if (bestConfig) fixes[id] = bestConfig;
  }
}

console.log(`\n📊 Phase 3: ${solved}/${tracedCount} solved`);
if (unsolvable.length > 0) console.log(`⚠️ Unsolvable: ${unsolvable.join(', ')}`);

// ─── Phase 4: Patch orientations ───
if (Object.keys(fixes).length > 0) {
  console.log('\n═══ PHASE 4: PATCHING ORIENTATIONS ═══\n');
  
  let patchSrc = readFileSync(LEVELS_FILE, 'utf8');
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
    
    if (re.test(patchSrc)) {
      patchSrc = patchSrc.replace(re, '\n' + newBlock);
      patched++;
    }
  }
  
  writeFileSync(LEVELS_FILE, patchSrc);
  console.log(`✅ Patched ${patched} levels\n`);
}

// ─── Phase 5: Final verification ───
console.log('═══ PHASE 5: FINAL VERIFICATION ═══\n');

delete require.cache[require.resolve('../lib/arrowLevels.js')];
const { LEVELS: finalLevels, solve: finalSolve } = require('../lib/arrowLevels.js');

console.log(`Total levels in file: ${finalLevels.length}`);

let finalOk = 0, finalBad = [];
for (const l of finalLevels) {
  if (l.id < START_LEVEL || l.id > END_LEVEL) continue;
  const s = finalSolve(l.arrows, l.gridW, l.gridH, Date.now() + 10000);
  if (s) finalOk++; else finalBad.push(l.id);
}

console.log(`Levels ${START_LEVEL}-${END_LEVEL}: ${finalOk}/${tracedCount} solvable`);
if (finalBad.length > 0) console.log(`Unsolvable: ${finalBad.join(', ')}`);
console.log('\n✅ Done!');
