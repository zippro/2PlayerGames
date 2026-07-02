/**
 * Reserve Level Generator — appends creative levels to lib/reserveLevels.js.
 *
 * Mix per block of 10: geometric PATTERN levels (families from gen-pattern-levels.mjs)
 * + ORGANIC maze levels (long winding arrows, the look of the traced originals).
 * Every block ladders easy → hard (intrinsic solving-complexity targets), sizes cycle
 * in waves so the pool stays varied. No short arrows (each ≥ 3 cells; solver stubs
 * are deleted — removal never breaks solvability). Every level passes the strict
 * verifier (bounds / axis / no-overlap / no-self-cross / no-self-block / fully solvable).
 *
 * Usage: node scripts/gen-reserve-levels.mjs [--dry] [--from 140 --to 500]
 */
import { readFileSync, writeFileSync, copyFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { FAMILIES, SLOT_TARGETS, buildCandidate, mulberry32 } from './gen-pattern-levels.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FILE = join(__dirname, '..', 'lib', 'reserveLevels.js');

// Organic family: a few long anchor bars; the filler (inside buildCandidate) grows the
// winding maze around them — same look as the traced reference levels.
const ORGANIC = {
  name: 'organic',
  ease: 0.55,
  gen(w, h, rng) {
    const paths = [];
    const bars = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < bars; i++) {
      if (rng() < 0.5) { const y = 2 + Math.floor(rng() * (h - 4)); paths.push({ points: [[1, y], [w - 2, y]] }); }
      else { const x = 2 + Math.floor(rng() * (w - 4)); paths.push({ points: [[x, 1], [x, h - 2]] }); }
    }
    return paths;
  },
};

const SEEDS = 4;

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const fromId = parseInt(args[args.indexOf('--from') + 1]) || 140;
  const toId = parseInt(args[args.indexOf('--to') + 1]) || 500;

  const results = [];
  const famUse = Object.fromEntries([...FAMILIES, ORGANIC].map(f => [f.name, 0]));
  const bands = {};

  for (let id = fromId; id <= toId; id++) {
    const i = id - fromId;
    const blockIdx = Math.floor(i / 10), slotIdx = i % 10;
    const target = SLOT_TARGETS[slotIdx];
    const seedBase = 900000 + id * 6151;
    const rng0 = mulberry32(seedBase);

    // size waves: cycle small → large every 8 blocks, slight growth over the pool
    const wave = blockIdx % 8;
    const base = 14 + wave * 2 + Math.floor(blockIdx / 8) + Math.floor(rng0() * 4);
    const w = base + (slotIdx >= 7 ? 2 : 0) + (slotIdx === 9 ? 3 : 0);
    const h = Math.floor(w * (1.3 + rng0() * 0.2));

    // ~40% organic (inspired by the traced levels) — but only on medium+ slots: organic's
    // interlock overshoots easy targets, so easy slots stay pure sparse patterns.
    const organicFirst = target >= 0.4 && rng0() < 0.55;
    const ranked = FAMILIES
      .map(f => ({ f, fit: Math.abs(f.ease - target) + famUse[f.name] * 0.05 + rng0() * 0.08 }))
      .sort((a, b) => a.fit - b.fit)
      .map(r => r.f);
    const order = organicFirst ? [ORGANIC, ...ranked]
      : target < 0.4 ? ranked                                  // easy slots: patterns only
      : [...ranked.slice(0, 2), ORGANIC, ...ranked.slice(2)];

    const fillAmt = target >= 0.7 ? 0.72 + 0.8 * (target - 0.7)
      : target >= 0.55 ? 0.5
      : target >= 0.4 ? 0.28 : 0.12; // organic easies still need some fill to exist

    let best = null, bestErr = 1e9, bestFam = null;
    for (let s = 0; s < SEEDS; s++) {
      const fam = order[s % Math.min(3, order.length)];
      const fa = fam.name === 'organic' ? Math.max(fillAmt, 0.3) : fillAmt;
      const cand = buildCandidate(fam, w, h, seedBase + s * 131, fa);
      if (!cand) continue;
      const err = Math.abs(cand.score - target);
      if (err < bestErr) { best = cand; bestErr = err; bestFam = fam.name; }
      if (err < 0.08) break;
    }
    if (!best) {
      for (let s = 0; s < 12 && !best; s++) {
        best = buildCandidate(ORGANIC, Math.max(12, w - 2), Math.max(16, h - 3), seedBase + 7000 + s, 0.5);
        bestFam = 'organic';
      }
    }
    if (!best) { console.error(`R${id}: FAILED`); process.exit(1); }

    famUse[bestFam]++;
    bands[best.band] = (bands[best.band] || 0) + 1;
    best.level.id = id;
    results.push({ id, fam: bestFam, ...best });
    if (id % 20 === 0 || id === toId) console.log(`R${id}  ${best.level.gridW}x${best.level.gridH}  ${bestFam.padEnd(8)} arrows ${best.kept}  score ${best.score.toFixed(2)} (${best.band})`);
  }

  console.log('\nbands:', JSON.stringify(bands), '\nfamilies:', JSON.stringify(famUse));
  if (dry) { console.log('--dry: not writing.'); return; }

  copyFileSync(FILE, FILE + '.bak');
  let src = readFileSync(FILE, 'utf8');
  const marker = src.lastIndexOf('\n];');
  if (marker < 0) { console.error('closing `];` not found'); process.exit(1); }
  const blocks = results.map(r => {
    const arrows = r.level.arrows.map(a => `    { id: '${a.id}', points: [${a.points.map(p => `[${p[0]},${p[1]}]`).join(', ')}] },`).join('\n');
    return `  // ── Level ${r.id} — ${r.level.gridW}×${r.level.gridH}, ${r.level.arrows.length} arrows (generated: ${r.fam}) ──\n  { id: ${r.id}, gridW: ${r.level.gridW}, gridH: ${r.level.gridH}, arrows: [\n${arrows}\n  ]},`;
  }).join('\n');
  src = src.slice(0, marker) + '\n' + blocks + src.slice(marker);
  writeFileSync(FILE, src);
  console.log(`wrote ${results.length} reserve levels ${fromId}–${toId} → lib/reserveLevels.js (backup .bak)`);
}

main();
