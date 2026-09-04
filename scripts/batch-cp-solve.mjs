/**
 * Batch solver: runs cp-solve on all failing levels and patches arrowLevels.js
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const LEVELS_FILE = join(ROOT, 'lib', 'arrowLevels.js');
const TIMEOUT = 300; // per level

const failed = [21, 22, 26, 32, 38, 41, 43, 44, 48, 49];
let solved = 0, still = [];

for (const lvl of failed) {
  process.stdout.write(`\nL${String(lvl).padStart(2)}: `);
  try {
    const out = execSync(
      `node scripts/cp-solve.mjs ${lvl} --timeout ${TIMEOUT}`,
      { cwd: ROOT, encoding: 'utf8', timeout: (TIMEOUT + 30) * 1000 }
    );
    
    if (out.includes('✅ SOLVABLE')) {
      // Extract the level code block
      const m = out.match(/(  \/\/ ── Level \d+[\s\S]*?\]},)/);
      if (m) {
        let content = readFileSync(LEVELS_FILE, 'utf8');
        // Find and replace the existing level block
        const blockRe = new RegExp(
          `\\s*\\/\\/ ── Level ${lvl} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`,
          'g'
        );
        const matches = [];
        let bm;
        while ((bm = blockRe.exec(content)) !== null) {
          matches.push({ start: bm.index, end: bm.index + bm[0].length });
        }
        if (matches.length > 0) {
          const last = matches[matches.length - 1];
          content = content.substring(0, last.start) + '\n' + m[1] + content.substring(last.end);
          writeFileSync(LEVELS_FILE, content);
          console.log('✅ SOLVED & PATCHED');
          solved++;
        } else {
          console.log('⚠️ solved but no block found to patch');
          still.push(lvl);
        }
      } else {
        console.log('⚠️ solved but no code block in output');
        still.push(lvl);
      }
    } else {
      console.log('❌ not solved');
      still.push(lvl);
    }
  } catch (e) {
    console.log('❌ timeout/error');
    still.push(lvl);
  }
}

console.log(`\n${'═'.repeat(40)}`);
console.log(`✅ Solved: ${solved} | ❌ Still failing: ${still.length}`);
if (still.length) console.log(`Remaining: ${still.join(', ')}`);
