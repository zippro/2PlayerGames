// Clean + densify the DAILY challenge boards through the level-quality gate.
//
// WHY: measured over Sept-Dec 2026 the shipped dailies carry 2,126 one-cell arrows and 3,711
// head-turns (both are meant to be ZERO) and average 75.8% fill with days as low as 61.8% —
// the "stub arrows + empty patches" the user rejects. Their SHAPE is fine (run length 2.88,
// horizontal 49.7%, turn share 67%), so this is a targeted repair, not a regeneration.
//
// TWO THINGS THIS MUST NOT DO:
//   1. CROP. The daily grid (32x40 Easy → 40x48 Kabus) is a settled design — grid size sets cell
//      size which sets line thickness. Cropping would shrink the board and thin nothing but change
//      the whole tier look. Hence crop:false, and the grid is asserted unchanged afterwards.
//   2. Ship an unsolvable or duplicate-id board. Both are verified per day before it is kept.
//
// Usage: node scripts/_daily-refine.mjs [--months 2026-09,...] [--target 0.90] [--tries 3] [--out DIR]
//        node scripts/_daily-refine.mjs --slice i/N   (internal worker)
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { fork } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { refine, stats, cleanValid, duplicateIds } from './lib/level-quality.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const MONTHS = arg('months', '2026-09,2026-10,2026-11,2026-12').split(',');
const TARGET = parseFloat(arg('target', '0.90'));
const TRIES  = parseInt(arg('tries', '3'), 10);
const OUT    = arg('out', join(ROOT, 'scratch-daily'));
const slice  = arg('slice', null);
const ONLY   = (arg('only','')||'').split(',').filter(Boolean);

function loadDays() {
  const days = [];
  for (const m of MONTHS) {
    const j = JSON.parse(readFileSync(join(ROOT, 'public/daily', m + '.json'), 'utf8'));
    for (const date of Object.keys(j).sort()) {
      if (ONLY.length && !ONLY.includes(date)) continue;
      days.push({ month: m, date, board: j[date] });
    }
  }
  return days;
}

function fixOne(d) {
  const src = { id: d.date, gridW: d.board.gridW, gridH: d.board.gridH, arrows: d.board.arrows };
  const before = stats(src);
  let best = null;
  for (let t = 0; t < TRIES; t++) {
    const r = refine(JSON.parse(JSON.stringify(src)), { crop: false, fillTarget: TARGET, fillDeadlineMs: parseInt(arg('fillms','25000'),10) });
    const lv = r.level;
    // Hard invariants. A day that trips any of these is DISCARDED, never shipped.
    const gridKept = lv.gridW === src.gridW && lv.gridH === src.gridH;
    const ok = gridKept && cleanValid(lv.arrows, lv.gridW, lv.gridH);
    if (!ok) continue;
    const cand = { level: lv, pass: r.pass, violations: r.violations, stats: r.stats, log: r.log };
    // NEVER SHIP A DAY EMPTIER THAN IT STARTED. Deleting stub arrows frees space the fill cannot
    // always repack in its time budget; without this guard 21 of 122 days came out up to 10 points
    // SPARSER than the source — the opposite of the ask. A candidate below the source density is
    // kept only as a last resort, and only if nothing denser is found.
    cand.dense = cand.stats.fill >= before.fill;
    const better = !best
      || (cand.dense && !best.dense)                                   // density guard first
      || (cand.dense === best.dense && cand.pass && !best.pass)        // then the quality gate
      || (cand.dense === best.dense && cand.pass === best.pass && cand.stats.fill > best.stats.fill);
    if (better) best = cand;
    if (best.pass && best.dense) break;
  }
  if (!best || !best.dense) return { date: d.date, month: d.month, failed: true, reason: best ? 'could not reach source density' : 'no valid candidate', before };
  // re-id sequentially — daily boards use d01.. and duplicate ids are a known killer
  best.level.arrows = best.level.arrows.map((a, i) => ({ id: 'd' + String(i + 1).padStart(3, '0'), points: a.points }));
  const dups = duplicateIds(best.level.arrows);
  if (dups.length) return { date: d.date, month: d.month, failed: true, reason: 'dup ids', before };
  return {
    date: d.date, month: d.month, failed: false, pass: best.pass, violations: best.violations,
    before: { fill: before.fill, arrows: d.board.arrows.length },
    after:  { fill: best.stats.fill, arrows: best.level.arrows.length },
    log: best.log,
    board: { gridW: best.level.gridW, gridH: best.level.gridH, arrows: best.level.arrows },
  };
}

if (slice) {                                   // ── worker
  const [i, n] = slice.split('/').map(Number);
  const days = loadDays().filter((_, k) => k % n === i);
  const out = [];
  for (const d of days) { out.push(fixOne(d)); process.send && process.send({ tick: 1 }); }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `part-${i}.json`), JSON.stringify(out));
  process.exit(0);
}

// ── driver
const days = loadDays();
const N = Math.min(6, Math.max(1, (await import('os')).cpus().length - 2));
console.log(`refining ${days.length} daily boards across ${MONTHS.join(', ')} — target ${TARGET}, ${TRIES} tries, ${N} workers`);
mkdirSync(OUT, { recursive: true });
let done = 0;
await Promise.all(Array.from({ length: N }, (_, i) => new Promise((res, rej) => {
  const c = fork(fileURLToPath(import.meta.url), ['--slice', `${i}/${N}`, '--out', OUT, '--target', String(TARGET), '--tries', String(TRIES), '--months', MONTHS.join(',')], { stdio: ['ignore','ignore','inherit','ipc'] });
  c.on('message', () => { done++; if (done % 10 === 0) console.log(`  ${done}/${days.length}`); });
  c.on('exit', (code) => code === 0 ? res() : rej(new Error('worker ' + i + ' exited ' + code)));
})));

const results = [];
for (let i = 0; i < N; i++) results.push(...JSON.parse(readFileSync(join(OUT, `part-${i}.json`), 'utf8')));
results.sort((a, b) => a.date.localeCompare(b.date));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));

// write the refined month files to staging (NOT over public/daily)
for (const m of MONTHS) {
  const obj = {};
  for (const r of results) if (r.month === m && !r.failed) obj[r.date] = r.board;
  writeFileSync(join(OUT, m + '.json'), JSON.stringify(obj));
}
const okd = results.filter(r => !r.failed);
const passed = okd.filter(r => r.pass);
const avg = (f) => okd.reduce((s, r) => s + f(r), 0) / okd.length;
console.log('');
console.log(`refined ${okd.length}/${results.length}   gate PASS ${passed.length}/${okd.length}`);
console.log(`fill   ${(avg(r => r.before.fill) * 100).toFixed(1)}%  ->  ${(avg(r => r.after.fill) * 100).toFixed(1)}%`);
console.log(`arrows ${avg(r => r.before.arrows).toFixed(0)}     ->  ${avg(r => r.after.arrows).toFixed(0)}`);
console.log(`staged in ${OUT}`);
if (results.some(r => r.failed)) console.log('FAILED days: ' + results.filter(r => r.failed).map(r => r.date).join(', '));
