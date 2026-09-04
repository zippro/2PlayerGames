#!/usr/bin/env node
/**
 * Clean rebuild of arrowLevels.js from traced reference images.
 * Generates a fresh, clean file with all 50 levels.
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const LEVELS_FILE = join(ROOT, 'lib', 'arrowLevels.js');

// Read current file header (everything before LEVEL DATA)
const currentSrc = readFileSync(LEVELS_FILE, 'utf8');
const headerMatch = currentSrc.match(/^([\s\S]*?)(\/\/ ─── LEVEL DATA|export const LEVELS)/m);
let header;
if (headerMatch) {
  header = headerMatch[1];
} else {
  // Fallback — extract the function definitions
  const funcEnd = currentSrc.indexOf('export const LEVELS');
  header = funcEnd > 0 ? currentSrc.substring(0, funcEnd) : '';
}

// Clean up header — remove any garbage
header = header.replace(/^═+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

console.log('📋 Header extracted (' + header.length + ' chars)');

// Levels that already have correct data — extract from current file  
const CORRECT = new Set([1, 2, 3, 15, 31, 42]);

// Trace each level
const levelCodes = [];

for (let id = 1; id <= 50; id++) {
  const refImg = join(ROOT, 'public', `level${id}-ref.png`);
  process.stdout.write(`L${String(id).padStart(2)}: `);
  
  try {
    // Use fast-trace with orientation solving
    const timeout = 15; // seconds for solver per level
    const out = execSync(
      `node scripts/fast-trace.mjs "${refImg}" --id ${id}`,
      { cwd: ROOT, encoding: 'utf8', timeout: (timeout + 30) * 1000 }
    );
    
    // Extract just the level object code (between the ═══ separators)
    const codeMatch = out.match(/LEVEL CODE[^\n]*\n═+\n\n([\s\S]*?)\n\n═+/);
    if (codeMatch) {
      let code = codeMatch[1].trim();
      // Remove trailing comma if present
      if (code.endsWith(',')) code = code.slice(0, -1);
      
      const arrowMatch = out.match(/Traced (\d+) arrows/);
      const gridMatch = out.match(/Grid: (\d+)×(\d+)/);
      const solved = !out.includes('Could not find solvable orientation');
      
      console.log(
        `${gridMatch ? gridMatch[1]+'×'+gridMatch[2] : '?'} ` +
        `${arrowMatch ? arrowMatch[1] : '?'}arr ` +
        `${solved ? '✅' : '⚠️'}`
      );
      
      levelCodes.push(code);
    } else {
      console.log('❌ no code extracted');
    }
  } catch (e) {
    console.log(`❌ failed: ${e.message.split('\n')[0].substring(0, 80)}`);
  }
}

console.log(`\n📊 Extracted ${levelCodes.length} / 50 levels\n`);

if (levelCodes.length < 45) {
  console.log('❌ Too many failures, aborting');
  process.exit(1);
}

// Build the clean file
const output = `${header}

// ─── LEVEL DATA — ${levelCodes.length} levels ───
// ═══════════════════════════════════════════════════

export const LEVELS = [
${levelCodes.map(c => c).join(',\n\n')}
];
`;

writeFileSync(LEVELS_FILE, output);
console.log(`✅ Wrote clean arrowLevels.js with ${levelCodes.length} levels (${output.length} bytes)`);

// Verify syntax
try {
  execSync(`node -e "require('./lib/arrowLevels.js')"`, { cwd: ROOT, timeout: 5000 });
  console.log('✅ Syntax OK');
} catch (e) {
  console.log('❌ Syntax error — file needs manual repair');
  console.log(e.stderr?.toString().split('\n')[0] || e.message);
}
