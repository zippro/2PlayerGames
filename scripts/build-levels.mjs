#!/usr/bin/env node
/**
 * Phase 2: Build arrowLevels.js from traced-levels.json.
 * For each level: write temp file → solve orientations → verify → write final.
 * Usage: node scripts/build-levels.mjs [start] [end]
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const start = parseInt(process.argv[2] || '1');
const end = parseInt(process.argv[3] || '50');

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const CACHE = path.join(ROOT, 'scripts', 'traced-levels.json');
const LEVELS_FILE = path.join(ROOT, 'lib', 'arrowLevels.js');

// Load traced data
const traced = JSON.parse(fs.readFileSync(CACHE, 'utf8'));

// Read current arrowLevels.js — we need the header (exports, functions, etc.)
const currentContent = fs.readFileSync(LEVELS_FILE, 'utf8');

// Split file: everything before LEVELS array and everything after
const levelsStartMatch = currentContent.match(/const LEVELS\s*=\s*\[/);
if (!levelsStartMatch) {
  console.error('Could not find LEVELS array in arrowLevels.js');
  process.exit(1);
}

const headerEnd = levelsStartMatch.index + levelsStartMatch[0].length;
const header = currentContent.substring(0, headerEnd);

// Find closing of LEVELS array
const closingIdx = currentContent.lastIndexOf('];');
const footer = currentContent.substring(closingIdx); // ]; and everything after (exports)

// Parse existing levels that are OUTSIDE our range (keep them)
const existingLevelRe = /  \/\/ ── Level (\d+)[\s\S]*?\]\},/g;
const existingLevels = {};
let m;
while ((m = existingLevelRe.exec(currentContent)) !== null) {
  const id = parseInt(m[1]);
  existingLevels[id] = m[0];
}

function levelToCode(level) {
  const { id, gridW, gridH, arrows } = level;
  let code = `  // ── Level ${id} — ${gridW}×${gridH}, ${arrows.length} arrows ──\n`;
  code += `  { id: ${id}, gridW: ${gridW}, gridH: ${gridH}, arrows: [\n`;
  for (const a of arrows) {
    const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(',');
    code += `    { id: '${a.id}', points: [${pts}] },\n`;
  }
  code += `  ]},`;
  return code;
}

// Process levels
let successes = 0, failures = [];
const finalLevels = {};

// Keep all existing levels first
for (const [id, code] of Object.entries(existingLevels)) {
  finalLevels[parseInt(id)] = code;
}

for (let lvl = start; lvl <= end; lvl++) {
  if (!traced[lvl]) {
    process.stdout.write(`L${String(lvl).padStart(2)}: ⏭ no trace\n`);
    continue;
  }

  process.stdout.write(`L${String(lvl).padStart(2)}: `);
  const level = traced[lvl];

  // Write a temporary single-level arrowLevels.js for the solver
  const tempCode = `${header}\n${levelToCode(level)}\n${footer}`;
  fs.writeFileSync(LEVELS_FILE, tempCode);

  // Run orientation solver
  let solverOutput;
  try {
    solverOutput = execSync(
      `node scripts/solve-orientations.mjs ${lvl} --timeout 45`,
      { cwd: ROOT, encoding: 'utf8', timeout: 90000 }
    );
  } catch (e) {
    process.stdout.write(`❌ solver err\n`);
    failures.push(lvl);
    // Keep the unverified version
    finalLevels[lvl] = levelToCode(level);
    continue;
  }

  if (solverOutput.includes('✅ SOLVABLE')) {
    // Parse the solver's output code to get the reoriented arrows
    const solverCodeMatch = solverOutput.match(/(  \/\/ ── Level \d+[\s\S]*?\]\},)/);
    if (solverCodeMatch) {
      finalLevels[lvl] = solverCodeMatch[1];
      process.stdout.write(`✅ ${level.arrows.length}arr\n`);
      successes++;
    } else {
      finalLevels[lvl] = levelToCode(level);
      process.stdout.write(`⚠️ no code\n`);
      failures.push(lvl);
    }
  } else {
    process.stdout.write(`❌ unsolvable\n`);
    failures.push(lvl);
    finalLevels[lvl] = levelToCode(level);
  }
}

// Build final file — all levels sorted by id
const allIds = Object.keys(finalLevels).map(Number).sort((a, b) => a - b);
let body = '';
for (const id of allIds) {
  body += finalLevels[id] + '\n\n';
}

const finalContent = header + '\n' + body + footer;
fs.writeFileSync(LEVELS_FILE, finalContent);

// Final verification
console.log(`\nFinal verification...`);
try {
  const vOut = execSync(
    `node -e "
const {solve, LEVELS} = require('./lib/arrowLevels.js');
let ok=0, fail=[];
for (const l of LEVELS) {
  const s = solve(l.arrows.map(a=>({...a,points:a.points.map(p=>[...p])})),l.gridW,l.gridH,Date.now()+5000);
  if (s) ok++; else fail.push(l.id);
}
console.log('Total: '+LEVELS.length+', Pass: '+ok+', Fail: '+fail.join(','));
"`,
    { cwd: ROOT, encoding: 'utf8', timeout: 120000 }
  );
  console.log(vOut.trim());
} catch (e) {
  console.log('Verification error:', e.message);
}

console.log(`\n${'═'.repeat(40)}`);
console.log(`✅ ${successes} | ❌ ${failures.length}`);
if (failures.length) console.log(`Failed: ${failures.join(', ')}`);
