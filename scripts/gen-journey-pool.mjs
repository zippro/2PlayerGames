#!/usr/bin/env node
/**
 * GROW THE JOURNEY LADDER — generate more levels, pool them with the existing ones, and lay the
 * whole thing back down in rising order.
 *
 *   node scripts/gen-journey-pool.mjs --add 300           # 6 shards in parallel, then merge
 *   node scripts/gen-journey-pool.mjs --add 300 --dry     # report only
 *   node scripts/gen-journey-pool.mjs --shard 0 --of 6 --add 300   # one worker (internal)
 *
 * WHY THIS SHAPE
 * The old generator tied each SLOT to a difficulty target, which made the ladder a function of
 * its own length — regenerating at a different count rewrote every level. Since the ladder is
 * now laid out by SORTING the pool on worm count, generation no longer has to care about slot
 * position at all: it just has to produce a good spread of valid boards. That makes growing the
 * ladder additive (keep what exists, generate more, re-sort) and makes it shard perfectly.
 *
 * Every level still passes the same gate as the campaign: buildCandidate()'s strict verify
 * (in bounds, axis-aligned, no overlap, no self-cross, no self-block, solve() removes EVERY
 * worm) plus assess() from lib/level-quality.mjs.
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';
import { pathToFileURL } from 'url';
import { execFile } from 'child_process';
import { FAMILIES, buildCandidate } from './gen-pattern-levels.mjs';
import { assess, refine } from './lib/level-quality.mjs';
import { journeySeconds } from './lib/journey-time.mjs';
import { getEscapeDir } from '../lib/arrowLevels.js';

// bricks + serpent lean 74-86% horizontal, combs 19-38% — measured; they never pass dirBalanced()
const BALANCED = FAMILIES.filter((f) => !['bricks', 'serpent', 'combs'].includes(f.name));

/** Between 30% and 70% of the worms escape horizontally — outside that the board reads as bars. */
export function dirBalanced(lvl) {
  let h = 0; for (const a of lvl.arrows) { const d = getEscapeDir(a); if (d && d.dx) h++; }
  const r = h / Math.max(1, lvl.arrows.length); return r >= 0.3 && r <= 0.7;
}

const OUT = '/Users/narcadeteknolojiltd.sti./wormmaze/src/lib/journeyLevels.js';
const TMP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/cb813052-8304-436e-a279-2d5c9bf8d9e4/scratchpad/jr-pool';
const CHEST_EVERY = 25;
const SHARDS = 6;

// Boards span the same range the shipped ladder already covers, so adding levels makes the ramp
// FINER rather than moving its endpoints.
const SIZE_MIN = 15, SIZE_MAX = 30;


function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One valid board somewhere in the range. `t` (0..1) picks where on the size/fill ramp it sits.
 *
 * The pass rate matters more than it looks: a big packed board clears assess() maybe 1 in 5
 * tries, so a handful of attempts yields almost nothing (the first version tried 4 and returned
 * 9 levels out of 50). This walks seeds AND families until one passes.
 */
function makeOne(seedBase, t) {
  for (let attempt = 0; attempt < 8; attempt++) {
    for (let k = 0; k < 6; k++) {
      const seed = seedBase + attempt * 7919111 + k * 104729;
      const rng = mulberry32(seed);
      const w = Math.round(SIZE_MIN + t * (SIZE_MAX - SIZE_MIN) + rng() * 1.4);
      const h = Math.round(w * (1.24 + rng() * 0.16));
      const fill = Math.min(0.96, 0.80 + t * 0.14 + attempt * 0.015);
      const fam = BALANCED[(attempt * 6 + k) % BALANCED.length];
      let c;
      try { c = buildCandidate(fam, w, h, seed, fill); } catch { c = null; }
      if (!c || !c.level) continue;
      let lvl = c.level, ok = assess(lvl);
      if (!ok.pass && w * h <= 700) { try { const r = refine(lvl); if (r && r.pass) { lvl = r.level; ok = r; } } catch { /* keep reject */ } }   // refine is ~12 s on a 30x40 board and rarely rescues one
      if (!ok.pass) continue;
      if (!dirBalanced(lvl)) continue;   // 74 of the first 557 shipped with 70-95% of worms on one axis — dead bars; assess() never checked
      return { gridW: lvl.gridW, gridH: lvl.gridH, arrows: lvl.arrows,
               seconds: journeySeconds(lvl, c.score) };
    }
  }
  return null;
}

const argv = process.argv.slice(2);
const arg = (k, d) => { const j = argv.indexOf(k); return j >= 0 ? Number(argv[j + 1]) : d; };
const add = arg('--add', 300), shard = arg('--shard', -1), of = arg('--of', SHARDS);
const dry = argv.includes('--dry');

// ── worker: build this shard's share, spread evenly over the size ramp ──
if (shard >= 0) {
  const mine = [];
  let done = 0;
  for (let n = shard; n < add; n += of) {
    const t = n / Math.max(1, add - 1);
    const t0 = Date.now();
    const lvl = makeOne((n + 1) * 2654435 + shard * 40961, t);
    if (lvl) mine.push(lvl);
    done++;
    console.log(`shard ${shard}: ${done}/${Math.ceil((add - shard) / of)} t=${t.toFixed(2)} ${lvl ? lvl.arrows.length + ' ok ' + lvl.seconds + 's' : 'yok'} (${Math.round((Date.now() - t0) / 1000)}s)`);
    writeFileSync(`${TMP}-${shard}.json`, JSON.stringify(mine));   // incremental: a killed run keeps what it made
  }
  console.log(`shard ${shard}: ${mine.length}`);
  process.exit(0);
}

// ── coordinator ──
const mod = await import(pathToFileURL(OUT).href);
const existing = mod.JOURNEY_LEVELS.map((l) => ({ gridW: l.gridW, gridH: l.gridH, seconds: l.seconds, arrows: l.arrows }));
console.log(`\n  mevcut ${existing.length} level + ${add} yeni → ${existing.length + add}\n`);
if (dry) { console.log('  --dry: yazilmadi.\n'); process.exit(0); }

const t0 = Date.now();
console.log(`  ${SHARDS} paralel is…\n`);
await Promise.all(Array.from({ length: SHARDS }, (_, s) => new Promise((res) => {
  execFile(process.execPath, [process.argv[1], '--shard', String(s), '--of', String(SHARDS), '--add', String(add)],
    { maxBuffer: 1 << 26 }, (err, so) => { process.stdout.write('    ' + (so || String(err)).trim() + '\n'); res(); });
})));

const fresh = [];
for (let s = 0; s < SHARDS; s++) {
  const f = `${TMP}-${s}.json`;
  if (!existsSync(f)) continue;
  fresh.push(...JSON.parse(readFileSync(f, 'utf8')));
  unlinkSync(f);
}
console.log(`\n  uretilen: ${fresh.length}/${add}  (${Math.round((Date.now() - t0) / 1000)}s)`);

// Pool and lay down in rising order. Sorting is what makes growth additive: worm count rises
// across the run AND inside every 25-block, so each block opens light and peaks at its chest.
// Dedupe by board signature before laying down — a seed collision between batches would ship
// the same puzzle twice under two ids.
const seen = new Set();
const pool = existing.concat(fresh).filter((l) => { const k = JSON.stringify(l.arrows); if (seen.has(k)) return false; seen.add(k); return true; })
  .sort((a, b) => a.arrows.length - b.arrows.length || a.seconds - b.seconds);
const out = pool.map((l, i) => ({ id: i + 1, gridW: l.gridW, gridH: l.gridH, seconds: l.seconds,
                                  chest: (i + 1) % CHEST_EVERY === 0, arrows: l.arrows }));

const body = out.map((l) => {
  const a = l.arrows.map((x) => `{id:${JSON.stringify(x.id)},points:${JSON.stringify(x.points)}}`).join(',');
  return `{id:${l.id},gridW:${l.gridW},gridH:${l.gridH},seconds:${l.seconds}${l.chest ? ',chest:true' : ''},arrows:[${a}]}`;
}).join(',\n');

writeFileSync(OUT, `// AUTO-GENERATED by 2PlayerGames/scripts/gen-journey-pool.mjs — do not edit by hand.
// The JOURNEY ladder: ${out.length} timed levels, ordered so worm count rises across the run and
// inside every ${CHEST_EVERY}-level block (each block opens light and peaks at its chest).
//
// Every level passed the SAME gate the campaign uses: strict verify (in bounds, axis-aligned, no
// overlap, no self-cross, no self-block, and solve() removes EVERY worm) plus assess() from
// scripts/lib/level-quality.mjs. \`seconds\` is the baked countdown; \`chest\` marks every ${CHEST_EVERY}th.

export const JOURNEY_CHEST_EVERY = ${CHEST_EVERY};
export const JOURNEY_LEVELS = [
${body},
];

/** The level object for a 1-based ladder position, or null past the end. */
export function journeyLevel(n) { return JOURNEY_LEVELS[n - 1] || null; }
export const JOURNEY_COUNT = JOURNEY_LEVELS.length;
`);

const ar = out.map((l) => l.arrows.length), sec = out.map((l) => l.seconds);
console.log(`  → ${out.length} level yazildi`);
console.log(`    ok ${Math.min(...ar)}-${Math.max(...ar)}  sure ${Math.min(...sec)}-${Math.max(...sec)}s  sandik ${out.filter((l) => l.chest).length}\n`);
