#!/usr/bin/env node
/**
 * Batch re-trace all mismatched levels from reference images.
 * Traces paths, attempts orientation solving, outputs JS code.
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const LEVELS_FILE = join(ROOT, 'lib', 'arrowLevels.js');

// Levels that are already correct — DO NOT re-trace
const CORRECT = new Set([1, 2, 3, 15, 31, 42]);

// All levels to re-trace
const TO_RETRACE = [];
for (let i = 1; i <= 50; i++) {
  if (!CORRECT.has(i)) TO_RETRACE.push(i);
}

console.log(`\n🔄 Batch re-tracing ${TO_RETRACE.length} levels...\n`);

const results = {};
let successCount = 0;
let failCount = 0;

for (const id of TO_RETRACE) {
  const refImg = join(ROOT, 'public', `level${id}-ref.png`);
  process.stdout.write(`L${String(id).padStart(2)}: tracing... `);
  
  try {
    // Trace with --no-solve first to get paths quickly
    const traceOut = execSync(
      `node scripts/fast-trace.mjs "${refImg}" --id ${id} --no-solve`,
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 }
    );
    
    // Extract level code from output
    const codeMatch = traceOut.match(/LEVEL CODE[\s\S]*?\n([\s\S]*?)\n═{10,}/);
    if (!codeMatch) {
      console.log('❌ no code in output');
      failCount++;
      continue;
    }
    
    let levelCode = codeMatch[1].trim();
    
    // Extract arrow count
    const arrowMatch = traceOut.match(/Traced (\d+) arrows/);
    const arrowCount = arrowMatch ? parseInt(arrowMatch[1]) : 0;
    
    // Extract grid info
    const gridMatch = traceOut.match(/Grid: (\d+)×(\d+)/);
    const gridW = gridMatch ? parseInt(gridMatch[1]) : 0;
    const gridH = gridMatch ? parseInt(gridMatch[2]) : 0;
    
    process.stdout.write(`${gridW}×${gridH} ${arrowCount}arr `);
    
    // Now try solving orientations (with timeout based on arrow count)
    const solveTimeout = arrowCount <= 15 ? 10 : arrowCount <= 25 ? 20 : arrowCount <= 35 ? 40 : 60;
    
    try {
      const solveOut = execSync(
        `node scripts/fast-trace.mjs "${refImg}" --id ${id}`,
        { cwd: ROOT, encoding: 'utf8', timeout: (solveTimeout + 10) * 1000 }
      );
      
      const solvedMatch = solveOut.match(/LEVEL CODE[\s\S]*?\n([\s\S]*?)\n═{10,}/);
      if (solvedMatch) {
        // Check if it found a solvable orientation
        if (solveOut.includes('Could not find solvable orientation')) {
          process.stdout.write('⚠️ best-guess ');
        } else {
          process.stdout.write('✅ solved ');
        }
        levelCode = solvedMatch[1].trim();
      }
    } catch (e) {
      process.stdout.write('⏰ timeout, using unsolved ');
    }
    
    results[id] = levelCode;
    successCount++;
    console.log('✓');
    
  } catch (e) {
    console.log(`❌ trace failed: ${e.message.split('\n')[0]}`);
    failCount++;
  }
}

console.log(`\n📊 Results: ${successCount} traced, ${failCount} failed\n`);

// Now patch arrowLevels.js
if (successCount > 0) {
  let src = readFileSync(LEVELS_FILE, 'utf8');
  let patchCount = 0;
  
  for (const [idStr, code] of Object.entries(results)) {
    const id = parseInt(idStr);
    
    // Find existing level block and replace it
    // Match from "{ id: XX," to the closing "]}" 
    const re = new RegExp(
      `(  \\/\\/ ── Level ${id} —[^\\n]*\\n)?  \\{ id: ${id},\\s*gridW:\\s*\\d+,\\s*gridH:\\s*\\d+,\\s*arrows:\\s*\\[[\\s\\S]*?\\]\\s*\\}`,
      'm'
    );
    
    if (re.test(src)) {
      src = src.replace(re, code);
      patchCount++;
    } else {
      console.log(`⚠️  Could not find level ${id} in arrowLevels.js to replace`);
    }
  }
  
  writeFileSync(LEVELS_FILE, src);
  console.log(`✅ Patched ${patchCount} levels in arrowLevels.js`);
}

// Verify
console.log('\n🔍 Verifying...');
try {
  const verifyOut = execSync(
    `node -e "
      const { LEVELS, canArrowEscape, solve } = require('./lib/arrowLevels');
      let ok = 0, fail = 0, short = 0;
      for (const l of LEVELS) {
        const s = solve(l.arrows, l.gridW, l.gridH, Date.now() + 2000);
        const hasShort = l.arrows.some(a => a.points.length < 3);
        if (hasShort) short++;
        if (s) ok++; else fail++;
      }
      console.log('Solvable: ' + ok + '/' + LEVELS.length);
      console.log('Unsolvable: ' + fail);
      console.log('Have short arrows: ' + short);
    "`,
    { cwd: ROOT, encoding: 'utf8', timeout: 60000 }
  );
  console.log(verifyOut);
} catch (e) {
  console.log('Verification error:', e.message.split('\n')[0]);
}
