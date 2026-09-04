#!/usr/bin/env node
/**
 * Batch trace levels from screenshots.
 * Usage: node scripts/batch-trace.mjs [startLevel] [endLevel]
 *
 * Two-pass approach:
 *   Pass 1: Trace all screenshots, collect level codes
 *   Pass 2: For each traced level, insert → solve → replace → verify
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const start = parseInt(process.argv[2] || '1');
const end = parseInt(process.argv[3] || '50');

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const LEVELS_FILE = path.join(ROOT, 'lib', 'arrowLevels.js');

function extractLevelCode(output) {
  const m = output.match(/(  \/\/ ── Level \d+[\s\S]*?\]\},)/);
  return m ? m[1] : null;
}

/**
 * Replace a level block in arrowLevels.js. 
 * Finds ALL occurrences of "// ── Level N" and removes all but the last,
 * then replaces the last with newCode.
 */
function replaceLevelInFile(lvl, newCode) {
  let content = fs.readFileSync(LEVELS_FILE, 'utf8');

  // Find all blocks for this level
  const blockRe = new RegExp(`(\\s*\\/\\/ ── Level ${lvl}[^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},)`, 'g');
  const matches = [];
  let m;
  while ((m = blockRe.exec(content)) !== null) {
    matches.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  }

  if (matches.length > 0) {
    // Remove ALL existing blocks (in reverse order)
    for (let i = matches.length - 1; i >= 0; i--) {
      let end = matches[i].end;
      // Consume trailing whitespace
      while (end < content.length && content[end] === '\n') end++;
      content = content.substring(0, matches[i].start) + (i === 0 ? '' : '') + content.substring(end);
    }
    // Now find where to insert (before next higher level or before ];)
    const levelNums = [...content.matchAll(/\/\/ ── Level (\d+)/g)].map(m => ({
      id: parseInt(m[1]), index: m.index
    }));
    const nextHigher = levelNums.find(lp => lp.id > lvl);
    if (nextHigher) {
      let insertAt = nextHigher.index;
      while (insertAt > 0 && content[insertAt - 1] !== '\n') insertAt--;
      content = content.substring(0, insertAt) + newCode + '\n\n' + content.substring(insertAt);
    } else {
      const closeIdx = content.lastIndexOf('];');
      content = content.substring(0, closeIdx) + newCode + '\n\n' + content.substring(closeIdx);
    }
  } else {
    // Level doesn't exist yet — find insertion point
    const levelNums = [...content.matchAll(/\/\/ ── Level (\d+)/g)].map(m => ({
      id: parseInt(m[1]), index: m.index
    }));
    const nextHigher = levelNums.find(lp => lp.id > lvl);
    if (nextHigher) {
      let insertAt = nextHigher.index;
      while (insertAt > 0 && content[insertAt - 1] !== '\n') insertAt--;
      content = content.substring(0, insertAt) + newCode + '\n\n' + content.substring(insertAt);
    } else {
      const closeIdx = content.lastIndexOf('];');
      content = content.substring(0, closeIdx) + newCode + '\n\n' + content.substring(closeIdx);
    }
  }

  fs.writeFileSync(LEVELS_FILE, content);
}

let successes = 0;
let failures = [];

for (let lvl = start; lvl <= end; lvl++) {
  const refImg = path.join(ROOT, 'public', `level${lvl}-ref.png`);
  if (!fs.existsSync(refImg)) {
    console.log(`⏭  Level ${lvl}: No screenshot`);
    continue;
  }

  process.stdout.write(`L${String(lvl).padStart(2)}: `);

  // Step 1: Trace
  let traceOutput;
  try {
    traceOutput = execSync(
      `node scripts/fast-trace.mjs "${refImg}" --id ${lvl} --no-solve`,
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 }
    );
  } catch (e) {
    console.log(`❌ trace error`);
    failures.push(lvl);
    continue;
  }

  const traceCode = extractLevelCode(traceOutput);
  if (!traceCode) {
    console.log(`❌ no code`);
    failures.push(lvl);
    continue;
  }

  const arrowMatch = traceCode.match(/(\d+) arrows/);
  const cnt = arrowMatch ? arrowMatch[1] : '?';
  process.stdout.write(`${cnt}→`);

  // Step 2: Insert traced code (removes old if exists)
  replaceLevelInFile(lvl, traceCode);

  // Step 3: Run orientation solver
  let solveOutput;
  try {
    solveOutput = execSync(
      `node scripts/solve-orientations.mjs ${lvl} --timeout 30`,
      { cwd: ROOT, encoding: 'utf8', timeout: 60000 }
    );
  } catch (e) {
    console.log(`❌ solver err`);
    failures.push(lvl);
    continue;
  }

  if (!solveOutput.includes('✅ SOLVABLE')) {
    console.log(`❌ no sol`);
    failures.push(lvl);
    continue;
  }

  // Step 4: Replace with solver-verified code
  const solverCode = extractLevelCode(solveOutput);
  if (solverCode) {
    replaceLevelInFile(lvl, solverCode);
  }

  // Step 5: Final verify with game solver
  try {
    const vOut = execSync(
      `node -e "const {solve,LEVELS}=require('./lib/arrowLevels.js');const l=LEVELS.find(l=>l.id===${lvl});if(!l)process.exit(1);const s=solve(l.arrows.map(a=>({...a,points:a.points.map(p=>[...p])})),l.gridW,l.gridH,Date.now()+10000);console.log(s?'OK'+s.length:'FAIL');"`,
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 }
    );
    if (vOut.trim().startsWith('OK')) {
      console.log(`✅ ${cnt}arr`);
      successes++;
    } else {
      console.log(`❌ verify`);
      failures.push(lvl);
    }
  } catch {
    console.log(`❌ verify err`);
    failures.push(lvl);
  }
}

console.log(`\n${'═'.repeat(40)}`);
console.log(`✅ ${successes} | ❌ ${failures.length}`);
if (failures.length) console.log(`Failed: ${failures.join(', ')}`);
