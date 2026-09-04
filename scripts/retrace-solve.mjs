#!/usr/bin/env node
/**
 * Advanced retrace + solve pipeline for stubborn levels.
 * 
 * Key insight: The game allows ANY removal order. An arrow can escape
 * if its escape ray is clear of OTHER arrows. Once removed, it frees cells.
 * 
 * This solver uses BFS removal ordering: try to remove arrows in all possible
 * orders until all are gone. Combined with SA orientation search.
 * 
 * Usage: node scripts/retrace-solve.mjs [level-ids...]
 * Default: all 10 failing levels
 */
import { readFileSync, writeFileSync } from 'fs';
import { execSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');
const cwd = join(__dirname, '..');

const defaultTargets = [21, 22, 26, 32, 38, 41, 43, 44, 48, 49];
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const targets = args.length > 0 ? args.map(Number) : defaultTargets;

function run(cmd, timeoutMs = 30000) {
  try {
    return execSync(cmd, { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 50 * 1024 * 1024 });
  } catch (e) {
    return (e.stdout || '') + (e.stderr || '');
  }
}

// Step 1: Re-trace all levels from screenshots (no trimming, no solving)
console.log('Step 1: Re-tracing all levels from screenshots...\n');
for (const lvl of targets) {
  const out = run(`node scripts/fast-trace.mjs public/level${lvl}-ref.png --id ${lvl} --no-solve`);
  const codeMatch = out.match(/(  \/\/ ── Level \d+[\s\S]*?\n  \]\},)/);
  if (!codeMatch) {
    console.log(`❌ L${lvl}: trace failed`);
    continue;
  }
  
  // Replace in arrowLevels.js
  let src = readFileSync(LEVELS_FILE, 'utf8');
  const blockRe = new RegExp(`\\s*\\/\\/ ── Level ${lvl} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`, 'g');
  const matches = [];
  let bm;
  while ((bm = blockRe.exec(src)) !== null) {
    matches.push({ start: bm.index, end: bm.index + bm[0].length });
  }
  
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    src = src.substring(0, last.start) + '\n' + codeMatch[1] + src.substring(last.end);
    writeFileSync(LEVELS_FILE, src);
    const arrowCount = (codeMatch[1].match(/id: '/g) || []).length;
    console.log(`✅ L${lvl}: ${arrowCount} arrows traced & inserted`);
  } else {
    console.log(`❌ L${lvl}: block not found in arrowLevels.js`);
  }
}

// Step 2: Run game-logic solver on each (longer timeout, more iterations)
console.log('\nStep 2: Solving with game-logic solver (120s each)...\n');
const results = {};
for (const lvl of targets) {
  process.stdout.write(`L${lvl}: `);
  const out = run(`node scripts/game-solve.mjs ${lvl} --timeout 120`, 150000);
  
  if (out.includes('SOLVABLE')) {
    console.log('✅ SOLVED & patched');
    results[lvl] = 'solved';
  } else {
    const bestMatch = out.match(/best:\s*(\d+)\/(\d+)/i) || out.match(/Best:\s*(\d+)\/(\d+)/i);
    const best = bestMatch ? `${bestMatch[1]}/${bestMatch[2]}` : 'unknown';
    console.log(`❌ best: ${best}`);
    results[lvl] = best;
  }
}

// Step 3: For unsolved levels, try with 300s timeout
const unsolved = targets.filter(l => results[l] !== 'solved');
if (unsolved.length > 0) {
  console.log(`\nStep 3: Extended solving for ${unsolved.length} remaining levels (300s each)...\n`);
  for (const lvl of unsolved) {
    process.stdout.write(`L${lvl}: `);
    const out = run(`node scripts/game-solve.mjs ${lvl} --timeout 300`, 330000);
    
    if (out.includes('SOLVABLE')) {
      console.log('✅ SOLVED & patched');
      results[lvl] = 'solved';
    } else {
      const bestMatch = out.match(/best:\s*(\d+)\/(\d+)/i) || out.match(/Best:\s*(\d+)\/(\d+)/i);
      const best = bestMatch ? `${bestMatch[1]}/${bestMatch[2]}` : 'unknown';
      console.log(`❌ best: ${best}`);
      results[lvl] = best;
    }
  }
}

// Step 4: Final validation
console.log('\n' + '='.repeat(60));
console.log('Final Results:');
console.log('='.repeat(60));
for (const lvl of targets) {
  console.log(`  L${lvl}: ${results[lvl] === 'solved' ? '✅ SOLVED' : '❌ ' + results[lvl]}`);
}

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
  if (broken.length) console.log('Broken: ' + broken.join(', '));
  else console.log('All ' + LEVELS.length + ' levels pass');
"`);
console.log('\n' + finalCheck.trim());
