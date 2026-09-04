#!/usr/bin/env node
/**
 * Phase 1: Trace all screenshots into a JSON cache.
 * Usage: node scripts/trace-all.mjs [start] [end]
 *
 * Saves results to scripts/traced-levels.json
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const start = parseInt(process.argv[2] || '1');
const end = parseInt(process.argv[3] || '50');

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const CACHE = path.join(ROOT, 'scripts', 'traced-levels.json');

// Load existing cache
let cache = {};
if (fs.existsSync(CACHE)) {
  try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
}

let traced = 0, failed = 0;

for (let lvl = start; lvl <= end; lvl++) {
  const refImg = path.join(ROOT, 'public', `level${lvl}-ref.png`);
  if (!fs.existsSync(refImg)) {
    console.log(`⏭  Level ${lvl}: no screenshot`);
    continue;
  }

  process.stdout.write(`L${String(lvl).padStart(2)}: `);

  try {
    const out = execSync(
      `node scripts/fast-trace.mjs "${refImg}" --id ${lvl} --no-solve`,
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 }
    );

    // Extract level code
    const m = out.match(/(  \/\/ ── Level \d+[\s\S]*?\]\},)/);
    if (!m) {
      console.log(`❌ no code`);
      failed++;
      continue;
    }

    // Parse the code to extract structured data
    const codeBlock = m[1];
    const gridMatch = codeBlock.match(/gridW:\s*(\d+),\s*gridH:\s*(\d+)/);
    const gridW = gridMatch ? parseInt(gridMatch[1]) : 0;
    const gridH = gridMatch ? parseInt(gridMatch[2]) : 0;

    // Extract arrows
    const arrowRe = /\{\s*id:\s*'([^']+)',\s*points:\s*\[([^\]]*(?:\[[^\]]*\][^\]]*)*)\]\s*\}/g;
    const arrows = [];
    let am;
    while ((am = arrowRe.exec(codeBlock)) !== null) {
      const pts = [];
      const ptRe = /\[(\d+),\s*(\d+)\]/g;
      let pm;
      while ((pm = ptRe.exec(am[2])) !== null) {
        pts.push([parseInt(pm[1]), parseInt(pm[2])]);
      }
      if (pts.length >= 2) {
        arrows.push({ id: am[1], points: pts });
      }
    }

    if (arrows.length < 2) {
      console.log(`❌ ${arrows.length} arrows`);
      failed++;
      continue;
    }

    cache[lvl] = { id: lvl, gridW, gridH, arrows };
    console.log(`✅ ${gridW}×${gridH}, ${arrows.length} arrows`);
    traced++;
  } catch (e) {
    console.log(`❌ error`);
    failed++;
  }
}

fs.writeFileSync(CACHE, JSON.stringify(cache, null, 2));
console.log(`\n✅ ${traced} traced | ❌ ${failed} failed | Cache: ${Object.keys(cache).length} levels`);
