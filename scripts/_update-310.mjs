import { createRequire } from 'module';
import fs from 'node:fs';
import * as Q from './lib/level-quality.mjs';
const require = createRequire(import.meta.url);
const { solve } = require('../lib/arrowLevels.js');
const SC = process.env.SC;

const neu = JSON.parse(fs.readFileSync(SC + '/lvl310cmp.json', 'utf8')).neu;
const pool = JSON.parse(fs.readFileSync(SC + '/reserve-now2.json', 'utf8'));

function levelError(l) {
  if (!Number.isInteger(l.gridW) || !Number.isInteger(l.gridH)) return 'bad grid';
  for (const a of l.arrows) { if (typeof a.id !== 'string' || !Array.isArray(a.points) || a.points.length < 2) return 'bad arrow';
    for (const p of a.points) { if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])) return 'bad point';
      if (p[0] < 0 || p[0] >= l.gridW || p[1] < 0 || p[1] >= l.gridH) return 'oob'; } }
  if (solve(l.arrows, l.gridW, l.gridH) === null) return 'UNSOLVABLE';
  return null;
}

const idx = pool.levels.findIndex(l => l.id === 295);
if (idx < 0) throw new Error('id 295 not in pool');
const arrows = neu.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points.map(p => [...p]) }));
const updated = { id: 295, gridW: neu.gridW, gridH: neu.gridH, arrows, folder: pool.levels[idx].folder || '310-fixed' };

const e = levelError(updated);
const a = Q.assess({ id: 295, gridW: updated.gridW, gridH: updated.gridH, arrows });
console.log('server levelError:', e || 'OK', '| quality pass:', a.pass, a.pass ? '' : a.violations.join('; '));
console.log('stats:', JSON.stringify(a.stats));
if (e || !a.pass) { console.log('✗ VALIDATION FAILED'); process.exit(1); }

const levels = pool.levels.map((l, i) => i === idx ? updated : l);
const merged = { rev: pool.rev + 1, levels, updatedAt: Date.now(), updatedBy: 'claude-reserve-update(310-fixed v2)' };
const untouched = pool.levels.every((l, i) => i === idx || JSON.stringify(l) === JSON.stringify(merged.levels[i]));
fs.writeFileSync(SC + '/reserve-merged-310b.json', JSON.stringify(merged));
console.log(`MERGED: rev ${pool.rev}->${merged.rev} · ${merged.levels.length} levels · id 295 replaced · others untouched ${untouched}`);
console.log('expectRev=' + pool.rev);
