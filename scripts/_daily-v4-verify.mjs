// Prove the v4 daily boards with the game's own solver before anything is pushed: solvable,
// no overlap, no comb, no repeat — against each other AND against every board already in the
// three working sets (the dates we are not touching).
//   node scripts/_daily-v4-verify.mjs <dir> [game]
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import { check, escapable } from './campaign-gen/V.mjs';
import { profile, TARGET, show, dist } from './campaign-gen/PROFILE.mjs';
import { longestChain } from './campaign-gen/CHAIN.mjs';
const DIR = process.argv[2], ONLY = process.argv[3];
const GAMES = ['arrow', 'takemeout', 'wormmaze'].filter(g => !ONLY || g === ONLY);
const sig = (b) => b.gridW + 'x' + b.gridH + '|' + b.arrows.map(a => a.points.flat().join(',')).sort().join(';');
const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
function comb(a) {
  const P = a.points, segs = [];
  for (let i = 1; i < P.length; i++) segs.push({ dx: Math.sign(P[i][0]-P[i-1][0]), dy: Math.sign(P[i][1]-P[i-1][1]), n: Math.abs(P[i][0]-P[i-1][0]) + Math.abs(P[i][1]-P[i-1][1]) });
  const tooth = (i) => i + 2 < segs.length && segs[i].dx === -segs[i+2].dx && segs[i].dy === -segs[i+2].dy && segs[i].n >= 2 && segs[i+2].n >= 2 && segs[i+1].n <= 2;
  for (let s = 0; s < segs.length; s++) { if (!tooth(s)) continue; let run = 0, i = s; while (tooth(i)) { run++; i += 2; } if (run >= 3) return true; }
  return false;
}
const seen = new Map();
for (const g of GAMES) {             // every board already in the three working sets
  const f = `/tmp/dw_${{ arrow: 'arrow-sort-out', takemeout: 'take-me-out-62e81', wormmaze: 'worm-maze' }[g]}.firebasestorage.app.json`;
  if (!existsSync(f)) continue;
  for (const l of JSON.parse(readFileSync(f, 'utf8')).levels || []) seen.set(sig(l), `${g} mevcut ${l.id}`);
}
const bad = [], all = [], escs = [];
for (const g of GAMES) {
  const months = readdirSync(join(DIR, g)).filter(f => /^\d{4}-\d{2}\.json$/.test(f)).sort();
  let n = 0;
  for (const m of months) for (const [date, b] of Object.entries(JSON.parse(readFileSync(join(DIR, g, m), 'utf8')))) {
    n++; const l = { id: g + ' ' + date, gridW: b.gridW, gridH: b.gridH, arrows: b.arrows };
    const c = check(l); if (!c.ok) bad.push(`${g} ${date}: ${c.issues.join(',')}`);
    let stub = 0, combs = 0; for (const a of b.arrows) { if (cellsIn(a) < 2) stub++; if (comb(a)) combs++; }
    if (stub) bad.push(`${g} ${date}: ${stub} tek hücrelik ok`); if (combs) bad.push(`${g} ${date}: ${combs} TARAK`);
    const s = sig(b); if (seen.has(s)) bad.push(`${g} ${date}: tekrar (${seen.get(s)})`); else seen.set(s, `${g} yeni ${date}`);
    if (b.arrows.length < 30) bad.push(`${g} ${date}: ${b.arrows.length} ok`);
    const ch = longestChain(b).n; if (ch > 3) bad.push(`${g} ${date}: aynı-yön zincir ${ch}`);
    let two = 0; for (const a of b.arrows) if (cellsIn(a) <= 2) two++;
    if (two / b.arrows.length > 0.08) bad.push(`${g} ${date}: ≤2 hücrelik ok %${(100 * two / b.arrows.length).toFixed(0)}`);
    all.push(l); if (n % 6 === 0) escs.push(escapable(l));
  }
  console.log(`${g.padEnd(10)} ${n} tahta okundu`);
}
if (bad.length) { console.error(`ABORT: ${bad.length} ihlal: ${bad.slice(0, 10).join(' | ')}`); process.exit(1); }
escs.sort((a, b) => a - b);
console.log(`\nDOĞRULAMA TAMAM — ${all.length} günlük tahta, oyunun çözücüsüyle tek tek çözüldü; tarak 0, tek hücrelik 0, tekrar 0 (mevcut setlere karşı da)`);
console.log(`kaçış (örneklem ${escs.length}): med ${escs[escs.length >> 1].toFixed(3)}  [${escs[0].toFixed(3)} … ${escs[escs.length - 1].toFixed(3)}]   (rezerv 0.240)`);
show('HEDEF (rezerv en iyi)', { ...TARGET, arrowsPer: 0, combs: 0, n: 0 });
const p = profile(all); show('GÜNLÜK v4', p); console.log('  hedefe uzaklık ' + dist(p).toFixed(0) + '   (eski günlük 262, yeni kampanya 63)');
