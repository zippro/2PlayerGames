#!/usr/bin/env node
/**
 * Re-solve remaining failed levels using the smart solver.
 * Usage: node scripts/smart-batch.mjs
 */
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LEVELS_FILE = path.join(ROOT, 'lib', 'arrowLevels.js');

const failed = [6, 10, 16, 20, 21, 22, 24, 25, 26, 28, 29, 30, 31, 32, 33, 37, 38, 39, 40, 41, 42, 43, 44, 45, 48, 49, 50];
const TIMEOUT = 60;

let successes = 0, stillFailed = [];

for (const lvl of failed) {
  process.stdout.write(`L${String(lvl).padStart(2)}: `);

  try {
    const out = execSync(
      `node scripts/smart-solve.mjs ${lvl} --timeout ${TIMEOUT}`,
      { cwd: ROOT, encoding: 'utf8', timeout: (TIMEOUT + 30) * 1000 }
    );

    if (out.includes('✅ SOLVABLE')) {
      const m = out.match(/(  \/\/ ── Level \d+[\s\S]*?\]\},)/);
      if (m) {
        let content = fs.readFileSync(LEVELS_FILE, 'utf8');
        // Find and replace this level's block
        const blockRe = new RegExp(`\\s*\\/\\/ ── Level ${lvl} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`, 'g');
        const matches = [];
        let bm;
        while ((bm = blockRe.exec(content)) !== null) {
          matches.push({ start: bm.index, end: bm.index + bm[0].length });
        }
        if (matches.length > 0) {
          const last = matches[matches.length - 1];
          content = content.substring(0, last.start) + '\n' + m[1] + content.substring(last.end);
          fs.writeFileSync(LEVELS_FILE, content);
        }
        console.log(`✅`);
        successes++;
      } else {
        console.log(`⚠️ no code`);
        stillFailed.push(lvl);
      }
    } else {
      console.log(`❌`);
      stillFailed.push(lvl);
    }
  } catch (e) {
    console.log(`❌ timeout`);
    stillFailed.push(lvl);
  }
}

console.log(`\n${'═'.repeat(40)}`);
console.log(`✅ ${successes} | ❌ ${stillFailed.length}`);
if (stillFailed.length) console.log(`Still failed: ${stillFailed.join(', ')}`);
