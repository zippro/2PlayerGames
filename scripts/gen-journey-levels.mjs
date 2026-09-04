#!/usr/bin/env node
/**
 * JOURNEY LEVEL GENERATOR (ORIGINAL, SLOT-TARGETED) — SUPERSEDED.
 *
 * ⚠ Do NOT run this against the shipped ladder. journeyLevels.js is now laid out by SORTING a
 * pool on worm count (scripts/gen-journey-pool.mjs); this script targets a difficulty score per
 * slot and would overwrite that ordering. Kept only as the record of how the first 300 were
 * built. Grow the ladder with:  node scripts/gen-journey-pool.mjs --add N
 *
 * (Originally 'Time Attack'; the mode was renamed Journey on 2026-08-28.)
 *
 *   node scripts/gen-journey-levels.mjs --count 300   # legacy
 *   node scripts/gen-journey-levels.mjs --count 12 --dry   # legacy smoke test
 *
 * WHY A SEPARATE SET
 * The campaign's 2000 boards are built for relaxed play — they run 14→32 cells wide and
 * routinely take minutes. A countdown mode needs the opposite: boards you can read in a
 * glance and clear in under a minute, so the clock is the pressure rather than the board
 * being big. So this generates its own ladder instead of re-timing the campaign.
 *
 * HOW A LEVEL IS MADE (all of it reused, none of it new)
 *   buildCandidate()  (gen-pattern-levels.mjs) — a geometric family (rings/spiral/combs/…)
 *                     → designSolvable() orients heads → strict verify: in-bounds, axis-
 *                     aligned, no overlap, no self-cross, no self-block, and solve()
 *                     removes EVERY arrow. A candidate that fails any of it returns null.
 *   assess()          (lib/level-quality.mjs) — the standing quality gate: zero one-cell
 *                     head-turns, no stub arrows, not monotone, not empty, enough turning.
 *                     Its variety checks self-disable below 12 arrows, which is exactly the
 *                     right behaviour here — a 9-arrow board cannot hold a 20-cell run.
 *   refine()          second chance for a near-miss (repairs + refills), then re-assessed.
 *                     Only `pass:true` levels are ever written.
 *
 * Every level is generated from a DETERMINISTIC seed (mulberry32), so a rerun with the same
 * --count reproduces the same ladder byte for byte.
 */
import { writeFileSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { FAMILIES, buildCandidate } from './gen-pattern-levels.mjs';
import { assess, refine } from './lib/level-quality.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = '/Users/narcadeteknolojiltd.sti./wormmaze/src/lib/journeyLevels.js';

const CHEST_EVERY = 25;      // a chest node every 25th level (12 chests over 300)
const SEEDS_PER_SLOT = 14;   // candidates tried per level; best passing one closest to target wins

// ── the ladder's shape ───────────────────────────────────────────────────────
// TUNED TWICE, both times because the ladder played too easy. Two things were learned by
// measuring rather than guessing:
//
//  1. The intrinsic difficulty SCORE saturates at ~0.6-0.82 no matter the settings, so it is
//     not a lever. ARROW COUNT is — and it is bought with board size x fill:
//       12x16 @0.86 -> 13 worms   15x20 @0.86 -> 24   18x23 @0.86 -> 30
//       21x27 @0.86 -> 39         24x31 @0.72 -> 49
//  2. In a COUNTDOWN mode the real difficulty is SECONDS PER WORM, not the board alone. A big
//     board with a generous clock still plays easy. The first pass paid ~3.8 s/worm, which is
//     roughly double what a focused player needs; this one pays ~2.6 s/worm.
//
// So: boards run 15x19 -> 28x36 (the campaign tops out at 32x42, so this stays inside
// precedent), fill climbs to 0.96, and the clock is tightened by ~30%.
const SCORE_MIN = 0.50, SCORE_MAX = 0.82;   // used only to pick a pattern family

function targetScore(i, count) {
  const run = i / Math.max(1, count - 1);
  const s = (i % CHEST_EVERY) / (CHEST_EVERY - 1);
  return Math.min(SCORE_MAX, SCORE_MIN + run * 0.26 + s * 0.06);
}

// Fill climbs with the run; a packed board is harder to read AND worth more worms.
const fillFor = (i, count) => {
  const run = i / Math.max(1, count - 1);
  const s = (i % CHEST_EVERY) / (CHEST_EVERY - 1);
  return Math.min(0.96, 0.80 + run * 0.14 + s * 0.04);
};

// 15x19 -> 28x36. Level 1 now opens on a board bigger than the OLD ladder's last one.
function sizeFor(i, count, rng) {
  const run = i / Math.max(1, count - 1);
  const w = Math.round(15 + run * 12.5 + rng() * 1.3);
  return { w, h: Math.round(w * (1.24 + rng() * 0.16)) };
}

// ~2.6 s per worm at mid-ladder, against the first pass's ~3.8. Arrow count is the strongest
// predictor of clear time; the score adds a little headroom because a tangled board costs
// thinking time, not just taps. Floor 40s so a small board is never a panic; cap 200s so a
// 90-worm board stays a sprint rather than a sitting.
function timeLimitFor(arrows, score) {
  const raw = (10 + arrows * 2.0) * (1 + score * 0.18);
  return Math.max(40, Math.min(200, Math.round(raw / 5) * 5));
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildOne(i, count, salt = 0) {
  const target = targetScore(i, count);
  const best = { level: null, score: 0, gap: Infinity, family: null, repaired: false };

  // Pass 1 aims at the slot's target. If nothing survives the gate, pass 2+ widens the search
  // (easier fill, every family) rather than leaving a hole in the ladder.
  for (let attempt = 0; attempt < 3 && !best.level; attempt++) {
    const relax = attempt * 0.12;
    for (let k = 0; k < SEEDS_PER_SLOT; k++) {
      const seed = (i + 1) * 7919 + k * 104729 + attempt * 15485863 + salt * 2654435761;
      const rng = mulberry32(seed ^ 0x5f3759df);
      const { w, h } = sizeFor(i, count, rng);
      const fillAmount = Math.max(0.55, fillFor(i, count) - relax);
      // Families are ordered easy->hard by their own `ease`; pick one near this slot's target so
      // the pattern itself carries some difficulty instead of leaning on fill alone. Later
      // attempts fan out across families instead of insisting on the closest one.
      const fam = attempt === 0
        ? FAMILIES.reduce((a, b) => (Math.abs(b.ease - target) < Math.abs(a.ease - target) ? b : a), FAMILIES[0])
        : FAMILIES[(i + k + attempt) % FAMILIES.length];

      let c;
      try { c = buildCandidate(fam, w, h, seed, fillAmount); } catch { c = null; }
      if (!c || !c.level) continue;

      let lvl = c.level, ok = assess(lvl), repaired = false;
      if (!ok.pass) {
        try { const r = refine(lvl); if (r && r.pass) { lvl = r.level; ok = r; repaired = true; } } catch { /* keep the reject */ }
      }
      if (!ok.pass) continue;

      const gap = Math.abs(c.score - target);
      if (gap < best.gap) { best.level = lvl; best.score = c.score; best.gap = gap; best.family = fam.name; best.repaired = repaired; }
    }
  }
  return best.level ? best : null;
}

function main() {
  const args = process.argv.slice(2);
  const count = parseInt(args[args.indexOf('--count') + 1]) || 300;
  const dry = args.includes('--dry');

  const out = [];
  const t0 = Date.now();
  let retries = 0;

  // The ladder must be CONTIGUOUS — level 1..count with no holes, because the map draws one
  // node per position and progress is "highest reached". So we fill SLOT out.length until it
  // yields, re-seeding each time, rather than advancing past a slot that failed.
  let guard = 0;
  while (out.length < count && guard < count * 4) {
    const slot = out.length;
    const b = buildOne(slot, count, guard);
    guard++;
    if (!b) { retries++; continue; }
    const id = slot + 1;
    const arrows = b.level.arrows.length;
    out.push({
      id,
      gridW: b.level.gridW,
      gridH: b.level.gridH,
      seconds: timeLimitFor(arrows, b.score),
      chest: id % CHEST_EVERY === 0,
      arrows: b.level.arrows,
      _score: b.score, _family: b.family, _repaired: b.repaired,
    });
    if (id % 25 === 0 || id === count) {
      process.stdout.write(`  ${id}/${count}  (${Math.round((Date.now() - t0) / 1000)}s)\n`);
    }
  }
  const misses = out.length < count ? [`only ${out.length} built`] : [];

  // ── report ──
  const secs = out.map((l) => l.seconds);
  const arrowsN = out.map((l) => l.arrows.length);
  const avg = (a) => Math.round((a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)) * 10) / 10;
  console.log(`\n  uretilen: ${out.length}/${count}   yeniden denenen slot: ${retries}${misses.length ? '  UYARI: ' + misses.join(',') : ''}`);
  console.log(`  sure:  ${Math.min(...secs)}-${Math.max(...secs)}s  ort ${avg(secs)}s`);
  console.log(`  ok:    ${Math.min(...arrowsN)}-${Math.max(...arrowsN)}  ort ${avg(arrowsN)}`);
  console.log(`  grid:  ${out[0].gridW}x${out[0].gridH} → ${out[out.length - 1].gridW}x${out[out.length - 1].gridH}`);
  console.log(`  onarilan (refine): ${out.filter((l) => l._repaired).length}`);
  const fams = {}; out.forEach((l) => { fams[l._family] = (fams[l._family] || 0) + 1; });
  console.log(`  aile:  ${Object.entries(fams).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`  sandik: ${out.filter((l) => l.chest).length}`);

  if (dry) { console.log('\n  --dry: yazilmadi.\n'); return; }

  const body = out.map((l) => {
    const arrows = l.arrows.map((a) => `{id:${JSON.stringify(a.id)},points:${JSON.stringify(a.points)}}`).join(',');
    return `{id:${l.id},gridW:${l.gridW},gridH:${l.gridH},seconds:${l.seconds}${l.chest ? ',chest:true' : ''},arrows:[${arrows}]}`;
  }).join(',\n');

  writeFileSync(OUT, `// AUTO-GENERATED by 2PlayerGames/scripts/gen-journey-levels.mjs — do not edit by hand.
// The JOURNEY ladder: ${out.length} levels built for countdown play — small boards (7x9 → ${out[out.length - 1].gridW}x${out[out.length - 1].gridH})
// meant to be cleared in ${Math.min(...secs)}-${Math.max(...secs)}s, not the campaign's minutes.
//
// Every level here passed the SAME gate the campaign uses and nothing weaker:
//   · strict verify — in bounds, axis-aligned, no overlap, no self-cross, no self-block,
//     and solve() removes every single arrow (no partial solutions).
//   · assess() from scripts/lib/level-quality.mjs — zero one-cell head-turns, no stub
//     arrows, not monotone, not empty, enough turning.
// \`seconds\` is the countdown baked per level; \`chest\` marks every ${CHEST_EVERY}th level (checkpoint reward).

export const JOURNEY_CHEST_EVERY = ${CHEST_EVERY};
export const JOURNEY_LEVELS = [
${body},
];

/** The level object for a 1-based ladder position, or null past the end. */
export function journeyLevel(n) { return JOURNEY_LEVELS[n - 1] || null; }
export const JOURNEY_COUNT = JOURNEY_LEVELS.length;
`);
  console.log(`\n  → ${OUT}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
