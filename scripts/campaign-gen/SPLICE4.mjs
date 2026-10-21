// Splice the regenerated (unique-silhouette) ids into the working set, gate them, relabel
// 1201-4000 by arrow count, bump rev, write the new working set.
//   node SPLICE4.mjs <ws-in.json> <ws-out.json> <rows.json...>
import fs from 'fs';
import { check } from './V.mjs';
import { longestChain } from './CHAIN.mjs';
import { relabel } from './LABEL4.mjs';
const [wsIn, wsOut, ...rowFiles] = process.argv.slice(2);
const ws = JSON.parse(fs.readFileSync(wsIn, 'utf8'));
const rows = rowFiles.flatMap(f => JSON.parse(fs.readFileSync(f, 'utf8')));
const sig = (l) => l.gridW + 'x' + l.gridH + '|' + l.arrows.map(a => a.points.map(p => p.join(',')).join(';')).sort().join('/');
const seen = new Map(ws.levels.map(l => [sig(l), l.id]));
const cellsIn = (a) => { let n = 1; for (let i = 1; i < a.points.length; i++) n += Math.abs(a.points[i][0]-a.points[i-1][0]) + Math.abs(a.points[i][1]-a.points[i-1][1]); return n; };
let ok = 0; const bad = [];
const byId = new Map(ws.levels.map(l => [l.id, l]));
for (const r of rows) {
  const l = r.level;
  const why = [];
  if (l.id < 2001 || l.id > 4000) why.push('id');
  if (l.arrows.length < 20) why.push('az ok');
  if (r.fill < 0.88 || r.fill > 0.995) why.push('doluluk ' + r.fill.toFixed(2));
  if (r.hole > 12) why.push('boşluk ' + r.hole);
  if (l.arrows.some(a => cellsIn(a) < 2)) why.push('stub');
  if (l.arrows.some(a => cellsIn(a) > 48)) why.push('uzun');
  if (l.arrows.filter(a => cellsIn(a) <= 2).length / l.arrows.length > 0.08) why.push('2-hücre');
  if (longestChain(l).n > 3) why.push('zincir');
  const s = sig(l); if (seen.has(s) && seen.get(s) !== l.id) why.push('kopya ' + seen.get(s));
  const c = check(l); if (!c.ok) why.push('çözülemez');
  if (why.length) { bad.push(l.id + ':' + why.join(',')); continue; }
  seen.set(s, l.id);
  byId.set(l.id, { id: l.id, gridW: l.gridW, gridH: l.gridH, arrows: l.arrows, shape: r.shape || undefined });
  ok++;
}
ws.levels = [...byId.values()].sort((a, b) => a.id - b.id);
for (let i = 0; i < ws.levels.length; i++) if (ws.levels[i].id !== i + 1) throw new Error('id boşluğu ' + (i + 1));
for (const l of ws.levels) delete l.shape;   // shape is bookkeeping only; the working set stays flat
const stats = relabel(ws.levels, 1201, 4000);
ws.rev = (ws.rev || 0) + 1; ws.updatedAt = new Date().toISOString(); ws.updatedBy = 'campaign-gen v5 (unique silhouettes + arrow-count badges)';
fs.writeFileSync(wsOut, JSON.stringify(ws));
console.log(`eklendi ${ok}/${rows.length} | reddedilen: ${bad.join(' ') || '-'}`);
console.log(`etiketler 1201-4000: ${JSON.stringify(stats)} | rev ${ws.rev}`);
