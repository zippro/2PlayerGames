#!/usr/bin/env node
/**
 * PATCH THE WEAK SLOTS of the Journey ladder — sharded, so it finishes in minutes.
 *
 *   node scripts/patch-journey-weak.mjs                    # run all shards in parallel, then merge
 *   node scripts/patch-journey-weak.mjs --shard 0 --of 6   # one worker (used internally)
 *   node scripts/patch-journey-weak.mjs --dry              # report only
 *
 * WHY THIS EXISTS
 * gen-journey-levels.mjs picks the candidate whose intrinsic difficulty SCORE is closest to the
 * slot's target. That score does not track ARROW COUNT, so a slot can land on "8 very long
 * worms" — scores hard, plays in 8 taps. Measured on the built ladder: block averages rise
 * smoothly 27 -> 67, but 17% of levels fall under 20 worms and level 1 opened on 8. Those are
 * the ones that read as "very easy".
 *
 * TWO THINGS THE FIRST VERSION GOT WRONG (it ran 64 minutes and produced nothing):
 *  · It re-rolled seeds at the SAME board size. Arrow count scales with area x fill, so a slot
 *    that yielded 8 worms will keep yielding ~8 however many seeds you try. The board has to
 *    GROW — this version solves for the size that produces the wanted count and escalates.
 *  · It ran all ~51 slots in one process. They are independent, so they sharded trivially.
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';
import { pathToFileURL } from 'url';
import { execFile } from 'child_process';
import { FAMILIES, buildCandidate } from './gen-pattern-levels.mjs';
import { assess, refine } from './lib/level-quality.mjs';
import { journeySeconds } from './lib/journey-time.mjs';

const OUT = '/Users/narcadeteknolojiltd.sti./wormmaze/src/lib/journeyLevels.js';
const TMP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/cb813052-8304-436e-a279-2d5c9bf8d9e4/scratchpad/jr-shard';
const CHEST_EVERY = 25;

// The worm count a slot SHOULD carry: 20 at the start, 90 at the end. Floor is 70% of it —
// variance is good pacing, collapse is not.
const targetArrows = (i, count) => 20 + (i / Math.max(1, count - 1)) * 70;
const floorArrows = (i, count) => Math.round(targetArrows(i, count) * 0.70);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Rebuild one slot big enough to carry `want` worms.
 * `had` is what the slot produced before, at `hadW x hadH` — worms scale with area, so the
 * area is scaled by want/had (capped) and grown further on each retry.
 */
function rebuild(i, want, had, hadW, hadH) {
  let best = null;
  for (let attempt = 0; attempt < 5 && !best; attempt++) {
    const grow = Math.sqrt(Math.min(3.2, (want / Math.max(4, had)) * (1 + attempt * 0.18)));
    const w = Math.max(14, Math.min(30, Math.round(hadW * grow)));
    const h = Math.max(18, Math.min(40, Math.round(hadH * grow)));
    const fill = Math.min(0.97, 0.86 + attempt * 0.025);

    for (let k = 0; k < 7; k++) {
      const seed = (i + 1) * 15486 + k * 40961 + attempt * 7919111;
      const fam = FAMILIES[(i + k + attempt * 3) % FAMILIES.length];
      let c;
      try { c = buildCandidate(fam, w, h, seed, fill); } catch { c = null; }
      if (!c || !c.level) continue;

      let lvl = c.level, ok = assess(lvl);
      if (!ok.pass) { try { const r = refine(lvl); if (r && r.pass) { lvl = r.level; ok = r; } } catch { /* keep reject */ } }
      if (!ok.pass || lvl.arrows.length < want) continue;   // the whole point: no thin boards

      const gap = Math.abs(lvl.arrows.length - want);
      if (!best || gap < best.gap) best = { level: lvl, score: c.score, gap };
    }
  }
  return best;
}

const argv = process.argv.slice(2);
const arg = (k, d) => { const j = argv.indexOf(k); return j >= 0 ? Number(argv[j + 1]) : d; };
const shard = arg('--shard', -1), of = arg('--of', 6);
const dry = argv.includes('--dry');

const mod = await import(pathToFileURL(OUT).href);
const L = mod.JOURNEY_LEVELS;
const count = L.length;
const weak = L.map((l, i) => ({ l, i })).filter(({ l, i }) => l.arrows.length < floorArrows(i, count));

// ── worker ──
if (shard >= 0) {
  const mine = weak.filter((_, n) => n % of === shard);
  const out = [];
  for (const { l, i } of mine) {
    const b = rebuild(i, floorArrows(i, count), l.arrows.length, l.gridW, l.gridH);
    if (!b) continue;
    out.push({ id: l.id, before: l.arrows.length, after: b.level.arrows.length,
      gridW: b.level.gridW, gridH: b.level.gridH,
      seconds: journeySeconds(b.level, b.score),
      chest: l.id % CHEST_EVERY === 0, arrows: b.level.arrows });
  }
  writeFileSync(`${TMP}-${shard}.json`, JSON.stringify(out));
  console.log(`shard ${shard}: ${out.length}/${mine.length}`);
  process.exit(0);
}

// ── coordinator ──
console.log(`\n  ${weak.length}/${count} level esigin altinda (hedef ${Math.round(targetArrows(0, count))} → ${Math.round(targetArrows(count - 1, count))} ok)`);
if (!weak.length) { console.log('  yapacak bir sey yok.\n'); process.exit(0); }
if (dry) {
  console.log('  ' + weak.slice(0, 14).map(({ l, i }) => `L${l.id}:${l.arrows.length}<${floorArrows(i, count)}`).join('  '));
  console.log('\n  --dry: yazilmadi.\n'); process.exit(0);
}

const t0 = Date.now();
const SHARDS = 6;
console.log(`  ${SHARDS} paralel is baslatiliyor…\n`);
await Promise.all(Array.from({ length: SHARDS }, (_, sIdx) => new Promise((res) => {
  execFile(process.execPath, [process.argv[1], '--shard', String(sIdx), '--of', String(SHARDS)],
    { maxBuffer: 1 << 26 }, (err, so) => { process.stdout.write('    ' + (so || String(err)).trim() + '\n'); res(); });
})));

const fixed = [];
for (let sIdx = 0; sIdx < SHARDS; sIdx++) {
  const f = `${TMP}-${sIdx}.json`;
  if (!existsSync(f)) continue;
  fixed.push(...JSON.parse(readFileSync(f, 'utf8')));
  unlinkSync(f);
}
console.log(`\n  yenilendi: ${fixed.length}/${weak.length}  (${Math.round((Date.now() - t0) / 1000)}s)`);
for (const f of fixed.slice(0, 10)) console.log(`    L${f.id}: ${f.before} → ${f.after} ok`);

// Re-serialize the WHOLE ladder from the parsed module rather than splicing text. The first
// version used a lazy `.*?` regex to find each level's object and stopped at the first "]}"
// INSIDE the arrows array — every patched level kept the tail of the old one grafted on, and
// the script reported success while corrupting the file. Rebuilding from parsed data cannot
// do that: what is written is exactly what parses.
const byId = new Map(fixed.map((f) => [f.id, f]));
const merged = L.map((l) => {
  const f = byId.get(l.id);
  return f ? { id: l.id, gridW: f.gridW, gridH: f.gridH, seconds: f.seconds, chest: l.id % CHEST_EVERY === 0, arrows: f.arrows }
           : { id: l.id, gridW: l.gridW, gridH: l.gridH, seconds: l.seconds, chest: l.id % CHEST_EVERY === 0, arrows: l.arrows };
});
const body = merged.map((l) => {
  const a = l.arrows.map((x) => `{id:${JSON.stringify(x.id)},points:${JSON.stringify(x.points)}}`).join(',');
  return `{id:${l.id},gridW:${l.gridW},gridH:${l.gridH},seconds:${l.seconds}${l.chest ? ',chest:true' : ''},arrows:[${a}]}`;
}).join(',\n');
const src = readFileSync(OUT, 'utf8');
const head = src.slice(0, src.indexOf('export const JOURNEY_LEVELS = ['));
writeFileSync(OUT, head + 'export const JOURNEY_LEVELS = [\n' + body + ',\n];\n\n'
  + '/** The level object for a 1-based ladder position, or null past the end. */\n'
  + 'export function journeyLevel(n) { return JOURNEY_LEVELS[n - 1] || null; }\n'
  + 'export const JOURNEY_COUNT = JOURNEY_LEVELS.length;\n');
const patched = fixed.length;
console.log(`\n  → ${patched} level dosyaya yazildi\n`);
