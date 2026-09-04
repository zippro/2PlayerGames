#!/usr/bin/env node
/**
 * Phase 3: Re-solve failed levels with longer timeout.
 * Usage: node scripts/resolve-failed.mjs
 */

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const ROOT = path.resolve(new URL('.', import.meta.url).pathname, '..');
const LEVELS_FILE = path.join(ROOT, 'lib', 'arrowLevels.js');

const failed = [6, 9, 10, 16, 18, 20, 21, 22, 24, 25, 26, 28, 29, 30, 31, 32, 33, 37, 38, 39, 40, 41, 42, 43, 44, 45, 48, 49, 50];
const TIMEOUT = 120; // seconds

let successes = 0, stillFailed = [];

for (const lvl of failed) {
  process.stdout.write(`L${String(lvl).padStart(2)}: `);

  try {
    const out = execSync(
      `node scripts/solve-orientations.mjs ${lvl} --timeout ${TIMEOUT}`,
      { cwd: ROOT, encoding: 'utf8', timeout: (TIMEOUT + 30) * 1000 }
    );

    if (out.includes('✅ SOLVABLE')) {
      // Extract solver code
      const m = out.match(/(  \/\/ ── Level \d+[\s\S]*?\]\},)/);
      if (m) {
        // Replace in file
        let content = fs.readFileSync(LEVELS_FILE, 'utf8');
        const blockRe = new RegExp(`(\\s*\\/\\/ ── Level ${lvl} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},)`, 'g');
        const matches = [];
        let bm;
        while ((bm = blockRe.exec(content)) !== null) {
          matches.push({ start: bm.index, end: bm.index + bm[0].length });
        }
        if (matches.length > 0) {
          // Replace last match
          const last = matches[matches.length - 1];
          content = content.substring(0, last.start) + '\n' + m[1] + content.substring(last.end);
          fs.writeFileSync(LEVELS_FILE, content);
        }
        console.log(`✅ solved`);
        successes++;
      } else {
        console.log(`⚠️ solved but no code`);
        stillFailed.push(lvl);
      }
    } else {
      console.log(`❌ timeout ${TIMEOUT}s`);
      stillFailed.push(lvl);
    }
  } catch (e) {
    console.log(`❌ error`);
    stillFailed.push(lvl);
  }
}

console.log(`\n${'═'.repeat(40)}`);
console.log(`✅ ${successes} resolved | ❌ ${stillFailed.length} still failed`);
if (stillFailed.length) console.log(`Still failed: ${stillFailed.join(', ')}`);
