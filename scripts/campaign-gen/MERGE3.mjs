// Merge the v3 shards and prove the band with the game's own solver before anything is
// written anywhere. Rules re-derived from the FINISHED data, and — this time — only the rules
// the hand-traced reserve levels actually obey.
import fs from 'fs';
import { check } from './V.mjs';
import { lazyLevelFromLine } from '/Users/narcadeteknolojiltd.sti./arrow-sort-out/src/lib/levelCodec.js';
import { longestChain } from './CHAIN.mjs';
const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const { profile, TARGET, show, dist } = await import('./PROFILE.mjs');
const fail = (m) => { console.error('ABORT: ' + m); process.exit(1); };

const byId = new Map();
for (let s = 0; s < 8; s++) for (const r of JSON.parse(fs.readFileSync(`${SP}/V3_${s}.json`, 'utf8'))) byId.set(r.id, r);
for (const f of fs.readdirSync(SP).filter(n => /^V3_FIX_.*\.json$/.test(n))) for (const r of JSON.parse(fs.readFileSync(`${SP}/${f}`, 'utf8'))) if (!r.failed) byId.set(r.id, r);
const rows = [...byId.values()].sort((a, b) => a.id - b.id);
const failed = rows.filter(r => r.failed);
if (failed.length) fail(`${failed.length} seviye üretilemedi: ${failed.slice(0, 12).map(f => f.id).join(' ')}`);
if (rows.length !== 2000) fail(`${rows.length} seviye var, 2000 olmalı`);
for (let i = 0; i < rows.length; i++) if (rows[i].id !== 2001 + i) fail(`id boşluğu ${rows[i].id}`);

const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
function comb(a) {
  const P = a.points, segs = [];
  for (let i = 1; i < P.length; i++) segs.push({ dx: Math.sign(P[i][0]-P[i-1][0]), dy: Math.sign(P[i][1]-P[i-1][1]), n: Math.abs(P[i][0]-P[i-1][0]) + Math.abs(P[i][1]-P[i-1][1]) });
  const tooth = (i) => i + 2 < segs.length && segs[i].dx === -segs[i+2].dx && segs[i].dy === -segs[i+2].dy && segs[i].n >= 2 && segs[i+2].n >= 2 && segs[i+1].n <= 2;
  for (let s = 0; s < segs.length; s++) { if (!tooth(s)) continue; let run = 0, i = s; while (tooth(i)) { run++; i += 2; } if (run >= 3) return true; }
  return false;
}
const bad = [];
for (const r of rows) {
  const c = check(r.level);
  if (!c.ok) bad.push(r.id + ':' + c.issues.join(','));
  const fill = c.used / r.playable;
  // ~98% since the fill stop went to 0.96: interior voids were rejection three's complaint and
  // the reserve's own 85% is a ragged outline, not holes.
  if (fill < 0.88 || fill > 0.995) bad.push(r.id + ':doluluk %' + (100 * fill).toFixed(0));
  if (r.hole > 10) bad.push(r.id + ':boşluk ' + r.hole + ' hücre');
  let stub = 0, combs = 0, shortN = 0, longA = 0;
  for (const a of r.level.arrows) { const n = cellsIn(a); if (n < 2) stub++; if (n < 5) shortN++; if (n > 48) longA++; if (comb(a)) combs++; }
  if (stub) bad.push(r.id + ':' + stub + ' tek hücrelik ok');
  if (combs) bad.push(r.id + ':' + combs + ' TARAK');
  if (longA) bad.push(r.id + ':' + longA + ' aşırı uzun ok');
  if (shortN / r.level.arrows.length > 0.5) bad.push(r.id + ':kısa ok %' + (100 * shortN / r.level.arrows.length).toFixed(0));
  if (r.level.arrows.length < 20) bad.push(r.id + ':' + r.level.arrows.length + ' ok');
  // rejection five: same-direction tip chains (a rake of stubs along an edge) and two-cell dominoes
  const ch = longestChain(r.level).n; if (ch > 3) bad.push(r.id + ':aynı-yön zincir ' + ch);
  let two = 0; for (const a of r.level.arrows) if (cellsIn(a) <= 2) two++;
  if (two / r.level.arrows.length > 0.08) bad.push(r.id + ':≤2 hücrelik ok %' + (100 * two / r.level.arrows.length).toFixed(0));
}
if (bad.length) fail(`${bad.length} kural ihlali: ${bad.slice(0, 10).join(' | ')}`);

// uniqueness against 1-2000 and within the band
const sig = (l) => l.gridW + 'x' + l.gridH + '|' + l.arrows.map(a => a.points.flat().join(',')).sort().join(';');
const src = fs.readFileSync('/Users/narcadeteknolojiltd.sti./arrow-sort-out/src/lib/arrowLevels.js', 'utf8');
const lines = JSON.parse('"' + src.match(/LEVEL_LINES\s*=\s*"([\s\S]*?)"\s*;/)[1] + '"').split('\n');
const seen = new Map();
for (const line of lines) { const id = +line.slice(0, line.indexOf(';')); if (id > 2000) continue; seen.set(sig(lazyLevelFromLine(line)), 'kampanya#' + id); }
let dup = 0, first = '';
for (const r of rows) { const s = sig(r.level); if (seen.has(s)) { dup++; if (!first) first = r.id + '=' + seen.get(s); } else seen.set(s, 'yeni#' + r.id); }
if (dup) fail(`tekrar eden tahta: ${dup} (${first})`);

fs.writeFileSync(`${SP}/V3_MERGED.json`, JSON.stringify(rows.map(r => r.level)));
const p = profile(rows.map(r => r.level));
const avg = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
const shaped = rows.filter(r => r.shape); const sh = {}; for (const r of shaped) sh[r.shape] = (sh[r.shape] || 0) + 1;
const dh = {}; for (const r of rows) dh[r.level.difficulty] = (dh[r.level.difficulty] || 0) + 1;
console.log('DOĞRULAMA TAMAM — 2000 seviye (2001-4000), oyunun kendi çözücüsüyle tek tek çözüldü');
console.log('  tek hücrelik ok 0 · tarak 0 · tekrar 0 · ok sayısı ort ' + avg('arrows').toFixed(0) + ' · farklı boyut ' + new Set(rows.map(r => r.level.gridW + 'x' + r.level.gridH)).size);
console.log('  kaçış oranı ' + avg('esc').toFixed(3) + '  (rezerv en iyi: 0.240)');
console.log('  şekilli ' + shaped.length + ' — ' + Object.entries(sh).map(([k, v]) => k + ' ' + v).join(', '));
console.log('  zorluk ' + Object.entries(dh).map(([k, v]) => k + ' ' + v).join(', '));
console.log('');
show('HEDEF (rezerv en iyi)', { ...TARGET, arrowsPer: 0, combs: 0, n: 0 });
show('YENİ 2001-4000', p);
console.log('  hedefe uzaklık ' + dist(p).toFixed(0) + '  (reddedilen set: ~250)');
