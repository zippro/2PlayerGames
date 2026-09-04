import fs from 'fs';
import { check, character } from './V.mjs';
const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';

const rows = [];
for (let s = 0; s < 8; s++) rows.push(...JSON.parse(fs.readFileSync(`${SP}/CAMP_${s}.json`, 'utf8')));
rows.sort((a, b) => a.id - b.id);
const fail = (m) => { console.error('ABORT: ' + m); process.exit(1); };

const failed = rows.filter(r => r.failed);
if (failed.length) fail(`${failed.length} seviye üretilemedi: ${failed.slice(0,5).map(f=>f.id).join(', ')}`);
if (rows.length !== 2000) fail(`${rows.length} seviye var, 2000 olmalı`);
for (let i = 0; i < rows.length; i++) if (rows[i].id !== 2001 + i) fail(`id boşluğu: ${rows[i].id} != ${2001 + i}`);

// ── her tahta oyunun kendi çözücüsüyle yeniden kontrol + stüdyo kuralları ──
// The generator enforces these, but a rule that is only enforced where it is produced is a
// rule you find out about from a screenshot. Re-derive them from the finished data.
function studioRules(l) {
  let short = 0, head = 0, bend = 0, longArrow = 0, manySeg = 0, comb = 0;
  for (const a of l.arrows) {
    let n = 0;
    for (let i = 0; i < a.points.length - 1; i++)
      n += Math.abs(a.points[i+1][0] - a.points[i][0]) + Math.abs(a.points[i+1][1] - a.points[i][1]);
    if (n + 1 < 4) short++;
    if (n + 1 > 60) longArrow++;
    if (a.points.length - 1 > 22) manySeg++;
    // Comb: four or more back-and-forth pairs of long runs inside ONE arrow.
    let teeth = 0;
    const segs = [];
    for (let i = 0; i < a.points.length - 1; i++) {
      const [x1,y1] = a.points[i], [x2,y2] = a.points[i+1];
      segs.push({ d: x2 !== x1 ? (x2 > x1 ? 'R' : 'L') : (y2 > y1 ? 'D' : 'U'),
                  n: Math.abs(x2-x1) + Math.abs(y2-y1) });
    }
    for (let i = 0; i + 2 < segs.length; i++) {
      const x = segs[i], y = segs[i+2];
      const opp = (x.d==='U'&&y.d==='D')||(x.d==='D'&&y.d==='U')||(x.d==='L'&&y.d==='R')||(x.d==='R'&&y.d==='L');
      if (opp && x.n >= 3 && y.n >= 3) teeth++;
    }
    if (teeth >= 6) comb++;
    if (a.points.length > 2) {
      bend++;
      const t = a.points[a.points.length-1], p = a.points[a.points.length-2];
      if (Math.abs(t[0]-p[0]) + Math.abs(t[1]-p[1]) < 2) head++;
    }
  }
  return { short, head, longArrow, manySeg, comb, bendShare: bend / l.arrows.length };
}

let bad = [];
let totShort = 0, totHead = 0, bendSum = 0;
for (const r of rows) {
  const c = check(r.level);
  if (!c.ok) bad.push(r.id + ':' + c.issues.join(','));
  if (c.density < 0.86) bad.push(r.id + ':yoğunluk%' + (100*c.density).toFixed(0));
  const q = studioRules(r.level);
  if (q.short) bad.push(r.id + ':' + q.short + ' kısa ok');
  if (q.head) bad.push(r.id + ':' + q.head + ' kafa dönüşü');
  if (q.longArrow) bad.push(r.id + ':' + q.longArrow + ' aşırı uzun ok');
  if (q.manySeg) bad.push(r.id + ':' + q.manySeg + ' aşırı segmentli ok');
  if (q.comb) bad.push(r.id + ':' + q.comb + ' TARAK ok');
  if (q.bendShare < 0.45) bad.push(r.id + ':dönen ok %' + (100*q.bendShare).toFixed(0));
  totShort += q.short; totHead += q.head; bendSum += q.bendShare;
}
if (bad.length) fail(`${bad.length} kural ihlali: ${bad.slice(0,6).join(' | ')}`);

// ── benzersizlik: mevcut kampanyaya VE kendi içine karşı ──
const sig = (l) => l.gridW + 'x' + l.gridH + '|' + l.arrows.map(a => a.points.flat().join(',')).sort().join(';');
const cloud = JSON.parse(fs.readFileSync('/tmp/cloudws.json', 'utf8'));
const seen = new Map();
for (const l of (cloud.levels || [])) seen.set(sig(l), 'kampanya#' + l.id);
let dupOld = 0, dupNew = 0;
for (const r of rows) {
  const s = sig(r.level);
  if (seen.has(s)) { const w = seen.get(s); if (w.startsWith('kampanya')) dupOld++; else dupNew++; }
  else seen.set(s, 'yeni#' + r.id);
}
if (dupOld || dupNew) fail(`tekrar eden tahta: mevcut kampanyayla ${dupOld}, kendi içinde ${dupNew}`);

// ── zorluk etiketi: blok içinde ÖLÇÜLEN zorluğa göre ──
// Kampanyada sonu 0 olan seviyelerin %61,5'i hard-tier: assign-difficulty blok içinde
// sıralarken tahta bloğun sonuna doğru büyüdüğü için zor etiket hep 10'un katına düşüyor.
// Burada etiket ölçülen kaçış oranından geliyor ve o ölçüm blok içinde konumla ilişkili
// olmadığı için duvar kendiliğinden oluşmuyor — aşağıda doğruluyorum.
const LABELS = ['Super Hard', 'Very Hard', 'Hard', 'Hard', 'Normal', 'Normal', 'Normal', 'Normal', 'Normal', 'Normal'];
for (let b = 0; b < rows.length; b += 10) {
  const blk = rows.slice(b, b + 10);
  const order = blk.map((r, i) => ({ i, e: r.esc })).sort((x, y) => x.e - y.e);
  order.forEach((o, rank) => { blk[o.i].level.difficulty = LABELS[rank]; });
}

const posHard = new Array(10).fill(0);
for (const r of rows) {
  const d = r.level.difficulty;
  if (d === 'Hard' || d === 'Very Hard' || d === 'Super Hard') posHard[(r.id % 10 + 10) % 10]++;
}

// ── rapor ──
const avg = (a, k) => a.reduce((s, r) => s + r[k], 0) / a.length;
console.log('DOĞRULAMA TAMAM — 2000 seviye (id 2001-4000)');
console.log(`  geçersiz tahta: 0 | mevcut kampanyayla tekrar: 0 | kendi içinde tekrar: 0`);
console.log(`  ortalama: kaçış ${avg(rows,'esc').toFixed(3)} | doluluk %${(100*avg(rows,'density')).toFixed(1)} | ok ${avg(rows,'arrows').toFixed(0)} | segOrt ${avg(rows,'segMean').toFixed(2)} | yatay %${avg(rows,'horizontal').toFixed(1)}`);
const sizes = new Set(rows.map(r => r.level.gridW + 'x' + r.level.gridH));
const okc = rows.map(r => r.level.arrows.length);
const mean = okc.reduce((a,b)=>a+b,0)/okc.length;
const sd = Math.sqrt(okc.reduce((a,b)=>a+(b-mean)**2,0)/okc.length);
console.log(`  stüdyo kuralları: kısa ok ${totShort} | kafa dönüşü ${totHead} | dönen ok ort %${(100*bendSum/rows.length).toFixed(0)}`);
console.log(`  çeşitlilik: ${sizes.size} farklı tahta boyutu | ok sayısı sd ${sd.toFixed(1)}   (1001-2000: 132 boyut, sd 29.5)`);
console.log('\n  blok           kaçış   hedef   doluluk  ok   tahta(medyan)');
for (let b = 0; b < 20; b++) {
  const blk = rows.slice(b*100, b*100+100);
  const areas = blk.map(r => r.level.gridW * r.level.gridH).sort((x,y)=>x-y);
  console.log(`  ${blk[0].id}-${blk[99].id}   ${avg(blk,'esc').toFixed(3)}   ${blk[0].target.toFixed(3)}   %${(100*avg(blk,'density')).toFixed(1)}   ${avg(blk,'arrows').toFixed(0)}   ${areas[50]}`);
}
console.log('\n  mod-10 duvarı kontrolü — id son hanesine göre zor etiketli seviye sayısı:');
console.log('   ', posHard.map((n,i)=>i+':'+n).join('  '));

fs.writeFileSync(`${SP}/campaign-2001-4000.json`, JSON.stringify(rows.map(r => r.level)));
console.log(`\n  yazıldı: campaign-2001-4000.json (${(fs.statSync(SP+'/campaign-2001-4000.json').size/1048576).toFixed(2)} MB)`);
