// Drop the duplicate level 421 (identical puzzle to 419) and renumber 422..500 -> 421..499
// so the campaign stays contiguous. Reuses build-all's exact serializer (levelToBlock).
import { readFileSync, writeFileSync } from 'fs';
import { levelToBlock } from './lib/build-level.mjs';

const DROP = 421;
const { LEVELS } = await import('../lib/arrowLevels.js?u=' + Date.now());

const out = [];
for (const l of LEVELS) {
  if (l.id === DROP) continue;
  out.push(l.id > DROP ? { ...l, id: l.id - 1 } : l);
}
out.sort((a, b) => a.id - b.id);

// integrity: contiguous ids + no identical puzzles remain
const ids = out.map(l => l.id);
const gaps = []; for (let i = 1; i <= ids[ids.length - 1]; i++) if (!ids.includes(i)) gaps.push(i);
const seen = new Map(), dups = [];
for (const l of out) { const k = l.gridW + 'x' + l.gridH + '|' + JSON.stringify(l.arrows); if (seen.has(k)) dups.push(seen.get(k) + '==' + l.id); else seen.set(k, l.id); }

const src = readFileSync('lib/arrowLevels.js', 'utf8');
const head = src.slice(0, src.indexOf('export const LEVELS = ['));
writeFileSync('lib/arrowLevels.js', head + 'export const LEVELS = [\n' + out.map(levelToBlock).join('\n') + '\n];\n');

console.log('wrote', out.length, 'levels · ids 1..' + ids[ids.length - 1]);
console.log('gaps:', gaps.length ? gaps.join(',') : 'none');
console.log('identical pairs remaining:', dups.length ? dups.join(' ') : 'NONE');
