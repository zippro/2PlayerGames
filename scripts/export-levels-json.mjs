/**
 * Extract all levels from arrowLevels.js and write to public/level-editor-levels.json
 * Run: node scripts/export-levels-json.mjs
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(__dirname, '..', 'lib', 'arrowLevels.js'), 'utf8');

// Find each level block using balanced bracket matching
const levels = [];
// difficulty is optional and sits between gridH and arrows
const levelStartRe = /\{\s*id:\s*(\d+)\s*,\s*gridW:\s*(\d+)\s*,\s*gridH:\s*(\d+)\s*,\s*(?:difficulty:\s*'([^']*)'\s*,\s*)?arrows:\s*\[/g;
let lm;

while ((lm = levelStartRe.exec(src)) !== null) {
  const level = {
    id: parseInt(lm[1]),
    gridW: parseInt(lm[2]),
    gridH: parseInt(lm[3]),
    arrows: []
  };
  if (lm[4]) level.difficulty = lm[4];
  
  // Find the matching close of the arrows array using bracket counting
  const arrowsStart = lm.index + lm[0].length;
  let depth = 1, i = arrowsStart;
  while (i < src.length && depth > 0) {
    if (src[i] === '[') depth++;
    if (src[i] === ']') depth--;
    i++;
  }
  const arrowsSrc = src.substring(arrowsStart, i - 1);
  
  // Parse individual arrows
  const arrowRe = /\{\s*id:\s*'([^']+)'\s*,\s*points:\s*\[([\s\S]*?)\]\s*\}/g;
  let am;
  while ((am = arrowRe.exec(arrowsSrc)) !== null) {
    const points = [];
    const ptRe = /\[(\d+)\s*,\s*(\d+)\]/g;
    let pm;
    while ((pm = ptRe.exec(am[2])) !== null) {
      points.push([parseInt(pm[1]), parseInt(pm[2])]);
    }
    level.arrows.push({ id: am[1], points });
  }
  
  levels.push(level);
}

const outPath = join(__dirname, '..', 'public', 'level-editor-levels.json');
writeFileSync(outPath, JSON.stringify(levels, null, 2));
console.log(`✅ Exported ${levels.length} levels to ${outPath}`);

// Quick verification
const l27 = levels.find(l => l.id === 27);
if (l27) console.log(`   Level 27: ${l27.gridW}×${l27.gridH}, ${l27.arrows.length} arrows`);
