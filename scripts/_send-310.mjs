import { createRequire } from 'module';
import fs from 'node:fs';
import * as Q from './lib/level-quality.mjs';
const require = createRequire(import.meta.url);
const { solve } = require('../lib/arrowLevels.js');
const SC = process.env.SC;

const neu = JSON.parse(fs.readFileSync(SC + '/lvl310cmp.json', 'utf8')).neu;

function levelError(l) {
  if (!Number.isInteger(l.gridW) || !Number.isInteger(l.gridH) || l.gridW < 1 || l.gridH < 1) return 'bad grid';
  if (!Array.isArray(l.arrows) || !l.arrows.length) return 'no arrows';
  for (const a of l.arrows) {
    if (typeof a.id !== 'string' || !Array.isArray(a.points) || a.points.length < 2) return 'bad arrow';
    for (const p of a.points) {
      if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])) return 'bad point';
      if (p[0] < 0 || p[0] >= l.gridW || p[1] < 0 || p[1] >= l.gridH) return 'oob';
    }
  }
  if (solve(l.arrows, l.gridW, l.gridH) === null) return 'UNSOLVABLE';
  return null;
}

// current pool
const pool = JSON.parse(fs.readFileSync(SC + '/reserve-now.json', 'utf8'));
const ids = pool.levels.map(l => l.id);
const nextId = Math.max(...ids) + 1;

// normalize arrow ids a01.. and build the level
const arrows = neu.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points.map(p => [...p]) }));
const level = { id: nextId, gridW: neu.gridW, gridH: neu.gridH, arrows, folder: '310-fixed' };

// validate
const e = levelError({ ...level });
const a = Q.assess({ id: nextId, gridW: level.gridW, gridH: level.gridH, arrows: level.arrows });
console.log('server levelError:', e || 'OK');
console.log('quality assess: pass', a.pass, a.pass ? '' : '| ' + a.violations.join('; '));
console.log('stats:', JSON.stringify(a.stats));
if (e || !a.pass) { console.log('\n✗ VALIDATION FAILED — not writing'); process.exit(1); }

// build merged pool (append, preserve all existing byte-identical)
if (ids.includes(nextId)) throw new Error('id collision ' + nextId);
const merged = { rev: pool.rev + 1, levels: [...pool.levels, level], updatedAt: Date.now(), updatedBy: 'claude-reserve-import(310-fixed)' };
const untouched = pool.levels.every((l, i) => JSON.stringify(l) === JSON.stringify(merged.levels[i]));
fs.writeFileSync(SC + '/reserve-merged-310.json', JSON.stringify(merged));
console.log(`\nMERGED: rev ${pool.rev}->${merged.rev} · ${pool.levels.length}+1=${merged.levels.length} · new id ${nextId} folder "310-fixed" · existing untouched ${untouched}`);
console.log('expectRev=' + pool.rev);
