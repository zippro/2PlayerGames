// One-off: trace ~/Desktop/1_50/1.png..50.png into reserve levels 181..230, folder "9july26".
import { buildLevel } from './lib/build-level.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SRC = path.join(os.homedir(), 'Desktop', '1_50');
const OUT = process.env.OUT || '/tmp/reserve-9july26.json';
const START_ID = 181;
const FOLDER = '9july26';

const out = [];
const rows = [];
for (let n = 1; n <= 50; n++) {
  const ref = path.join(SRC, `${n}.png`);
  if (!fs.existsSync(ref)) { rows.push(`${n}\tMISSING`); continue; }
  const id = START_ID + (n - 1);
  try {
    const { level, report } = await buildLevel(ref, id);
    // normalize arrow ids -> a01, a02, ...
    const arrows = level.arrows.map((a, i) => ({
      id: 'a' + String(i + 1).padStart(2, '0'),
      points: a.points,
    }));
    out.push({ id, gridW: level.gridW, gridH: level.gridH, arrows, folder: FOLDER });
    rows.push(`${n}\t-> id ${id}\t${level.gridW}x${level.gridH}\tarrows ${arrows.length}\tdrops ${report.drops}\tsim ${(report.similarity*100|0)}%\t${report.band}\t${report.status}`);
  } catch (e) {
    rows.push(`${n}\tERROR ${e.message}`);
  }
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 0));
console.log(rows.join('\n'));
console.log('\n=== summary ===');
console.log('built', out.length, '/ 50 levels ->', OUT);
const drops = out.reduce((s,l,i)=>s,0);
console.log('ids', out.length ? out[0].id + '..' + out[out.length-1].id : 'none');
