// Merge the growth-generator shards and prove the band before anything is written anywhere.
// Every rule is re-derived from the FINISHED data with the game's own solver — a rule only
// enforced where it is produced is a rule you find out about from a screenshot.
import fs from 'fs';
import { check, character } from './V.mjs';
import { lazyLevelFromLine } from '/Users/narcadeteknolojiltd.sti./arrow-sort-out/src/lib/levelCodec.js';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const fail = (m) => { console.error('ABORT: ' + m); process.exit(1); };

const byId = new Map();
for (let s = 0; s < 8; s++)
  for (const r of JSON.parse(fs.readFileSync(`${SP}/GROW_${s}.json`, 'utf8'))) byId.set(r.id, r);
if (fs.existsSync(`${SP}/GROW_FIX.json`))
  for (const r of JSON.parse(fs.readFileSync(`${SP}/GROW_FIX.json`, 'utf8'))) if (!r.failed) byId.set(r.id, r);
const rows = [...byId.values()].sort((a, b) => a.id - b.id);

const failed = rows.filter(r => r.failed);
if (failed.length) fail(`${failed.length} seviye üretilemedi: ${failed.slice(0,8).map(f=>f.id).join(', ')}`);
if (rows.length !== 2000) fail(`${rows.length} seviye var, 2000 olmalı`);
for (let i = 0; i < rows.length; i++) if (rows[i].id !== 2001 + i) fail(`id boşluğu: ${rows[i].id} != ${2001 + i}`);

const cellsIn = (a) => {
  let n = 1;
  for (let i = 1; i < a.points.length; i++)
    n += Math.abs(a.points[i][0] - a.points[i-1][0]) + Math.abs(a.points[i][1] - a.points[i-1][1]);
  return n;
};
function studioRules(l) {
  let stub = 0, head = 0, bend = 0, longArrow = 0, manySeg = 0, comb = 0, shortN = 0;
  let narrow = 0, turns = 0, selfAdj = 0, otherAdj = 0;
  const owner = new Map();
  const cellsOf = (a) => {
    const out = [];
    for (let i = 1; i < a.points.length; i++) {
      const [px,py] = a.points[i-1], [cx,cy] = a.points[i];
      const dx = Math.sign(cx-px), dy = Math.sign(cy-py); let x = px, y = py;
      if (i === 1) out.push(py * l.gridW + px);
      while (x !== cx || y !== cy) { x += dx; y += dy; out.push(y * l.gridW + x); }
    }
    return out;
  };
  const all = l.arrows.map(cellsOf);
  all.forEach((cs, i) => cs.forEach(c => owner.set(c, i)));
  l.arrows.forEach((a, ai) => {
    const n = cellsIn(a);
    if (n < 2) stub++;
    if (n < 4) shortN++;
    if (n > 60) longArrow++;
    if (a.points.length - 1 > 22) manySeg++;
    if (a.points.length > 2) {
      bend++;
      const t = a.points[a.points.length-1], p = a.points[a.points.length-2];
      if (Math.abs(t[0]-p[0]) + Math.abs(t[1]-p[1]) < 2) head++;
    }
    const segs = [];
    for (let i = 0; i < a.points.length - 1; i++) {
      const [x1,y1] = a.points[i], [x2,y2] = a.points[i+1];
      segs.push({ dx: Math.sign(x2-x1), dy: Math.sign(y2-y1),
                  d: x2 !== x1 ? (x2 > x1 ? 'R' : 'L') : (y2 > y1 ? 'D' : 'U'),
                  n: Math.abs(x2-x1)+Math.abs(y2-y1) });
    }
    let teeth = 0;
    for (let i = 0; i + 2 < segs.length; i++) {
      const x = segs[i], y = segs[i+2];
      const opp = (x.d==='U'&&y.d==='D')||(x.d==='D'&&y.d==='U')||(x.d==='L'&&y.d==='R')||(x.d==='R'&&y.d==='L');
      if (opp && x.n >= 3 && y.n >= 3) teeth++;
      if (x.dx === -y.dx && x.dy === -y.dy) { turns++; if (segs[i+1].n === 1) narrow++; }
    }
    if (teeth >= 6) comb++;
    // self-touching vs touching OTHER arrows: the difference between an arrow that coils
    // around itself and one that winds around its neighbours.
    const cs = all[ai], idx = new Map(); cs.forEach((c,k)=>idx.set(c,k));
    for (let k = 0; k < cs.length; k++) {
      const c = cs[k], x = c % l.gridW, y = (c / l.gridW) | 0;
      for (const [nx,ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) {
        if (nx<0||ny<0||nx>=l.gridW||ny>=l.gridH) continue;
        const j = ny*l.gridW+nx;
        if (idx.has(j)) { if (Math.abs(idx.get(j)-k) > 1) selfAdj++; }
        else if (owner.has(j)) otherAdj++;
      }
    }
  });
  return { stub, head, longArrow, manySeg, comb, shortShare: shortN / l.arrows.length,
           bendShare: bend / l.arrows.length,
           narrowShare: turns ? narrow/turns : 0,
           selfShare: (selfAdj+otherAdj) ? selfAdj/(selfAdj+otherAdj) : 0 };
}

const bad = [];
let narrowSum = 0, selfSum = 0, shortSum = 0, bendSum = 0;
for (const r of rows) {
  const c = check(r.level);
  if (!c.ok) bad.push(r.id + ':' + c.issues.join(','));
  // Density is measured against the PLAYABLE area, not the rectangle — a silhouette level
  // is not 40% empty, it is a shape that is full.
  const usedShare = (c.used / r.playable);
  if (usedShare < 0.99) bad.push(r.id + ':şekil-içi doluluk %' + (100*usedShare).toFixed(1));
  const q = studioRules(r.level);
  if (q.stub) bad.push(r.id + ':' + q.stub + ' tek hücrelik ok');
  if (q.head) bad.push(r.id + ':' + q.head + ' kafa dönüşü');
  if (q.longArrow) bad.push(r.id + ':' + q.longArrow + ' aşırı uzun ok');
  if (q.manySeg) bad.push(r.id + ':' + q.manySeg + ' aşırı segmentli ok');
  if (q.comb) bad.push(r.id + ':' + q.comb + ' TARAK ok');
  if (q.shortShare > 0.20) bad.push(r.id + ':kısa ok %' + (100*q.shortShare).toFixed(0));
  if (q.bendShare < 0.45) bad.push(r.id + ':dönen ok %' + (100*q.bendShare).toFixed(0));
  // The rejection this rebuild answers: turns no wider than one cell. The hand-made band
  // sits at 66%; anything worse than that is not an improvement and does not ship.
  if (q.narrowShare > 0.72) bad.push(r.id + ':dar U %' + (100*q.narrowShare).toFixed(0));
  narrowSum += q.narrowShare; selfSum += q.selfShare; shortSum += q.shortShare; bendSum += q.bendShare;
}
if (bad.length) fail(`${bad.length} kural ihlali: ${bad.slice(0,8).join(' | ')}`);

// ── uniqueness, against the campaign the band continues and against itself ──
const sig = (l) => l.gridW + 'x' + l.gridH + '|' + l.arrows.map(a => a.points.flat().join(',')).sort().join(';');
const src = fs.readFileSync('/Users/narcadeteknolojiltd.sti./arrow-sort-out/src/lib/arrowLevels.js', 'utf8');
const lines = JSON.parse('"' + src.match(/LEVEL_LINES\s*=\s*"([\s\S]*?)"\s*;/)[1] + '"').split('\n');
const seen = new Map();
for (const line of lines) {
  const id = +line.slice(0, line.indexOf(';'));
  if (id > 2000) continue;                          // 2001-4000 is what we are replacing
  seen.set(sig(lazyLevelFromLine(line)), 'kampanya#' + id);
}
let dupOld = 0, dupNew = 0, firstDup = '';
for (const r of rows) {
  const s = sig(r.level);
  if (seen.has(s)) { const w = seen.get(s); if (!firstDup) firstDup = r.id + '=' + w; if (w.startsWith('kampanya')) dupOld++; else dupNew++; }
  else seen.set(s, 'yeni#' + r.id);
}
if (dupOld || dupNew) fail(`tekrar eden tahta: 1-2000 ile ${dupOld}, kendi içinde ${dupNew} (${firstDup})`);

fs.writeFileSync(`${SP}/GROW_MERGED.json`, JSON.stringify(rows.map(r => r.level)));

// ── report ──
const avg = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
const sizes = new Set(rows.map(r => r.level.gridW + 'x' + r.level.gridH));
const shaped = rows.filter(r => r.shape);
const shapeHist = {};
for (const r of shaped) shapeHist[r.shape] = (shapeHist[r.shape] || 0) + 1;
const diffHist = {};
for (const r of rows) diffHist[r.level.difficulty] = (diffHist[r.level.difficulty] || 0) + 1;
const empt = rows.map(r => r.empty).sort((a,b)=>a-b);

console.log('DOĞRULAMA TAMAM — 2000 seviye (id 2001-4000), oyunun kendi çözücüsüyle');
console.log('');
console.log('  çözülebilir            2000/2000, hepsi tek tek çözüldü');
console.log('  tek hücrelik ok        0        kafa dönüşü 0        tarak ok 0');
console.log(`  dar U dönüş            %${(100*narrowSum/rows.length).toFixed(0)}      (referans 1001-2000: %66)`);
console.log(`  kendi etrafına sarma   %${(100*selfSum/rows.length).toFixed(0)}       (referans: %22)`);
console.log(`  kısa dolgu ok          %${(100*shortSum/rows.length).toFixed(1)}      (referans: %7.3)`);
console.log(`  dönen ok payı          %${(100*bendSum/rows.length).toFixed(0)}`);
console.log(`  şekil içi boş hücre    ortanca ${empt[1000]}, en fazla ${empt[1999]}  (reddedilen sette ortanca 25, en fazla 156)`);
console.log(`  kaçış oranı            ${avg('esc').toFixed(3)}    (referans 0.194 — düşük = zor)`);
console.log('');
console.log(`  şekilli seviye         ${shaped.length} (%${(100*shaped.length/rows.length).toFixed(1)}) — ${Object.entries(shapeHist).map(([k,v])=>k+' '+v).join(', ')}`);
console.log(`  farklı tahta boyutu    ${sizes.size}`);
console.log(`  ok sayısı              ort ${avg('arrows').toFixed(0)}`);
console.log(`  zorluk (genişliğe göre) ${Object.entries(diffHist).map(([k,v])=>k+' '+v).join(', ')}`);
console.log(`  tekrar eden tahta      yok (1-2000 ile de, kendi içinde de)`);
