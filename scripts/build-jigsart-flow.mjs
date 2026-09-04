#!/usr/bin/env node
/**
 * build-jigsart-flow.mjs — ONE image → ONE level, arranged into a balanced difficulty flow.
 *
 * Scans a photo folder RECURSIVELY (incl. subfolders), uses each image exactly once, scores its
 * intrinsic hardness (image distinguishability), and greedily assigns each image the SQUARE grid
 * that places its level on a smooth rising difficulty curve (gentle intro → Normal middle → Hard
 * end), reference-calibrated. No photo is reused; the grid emerges from a fair difficulty match so
 * uniform photos don't land on brutal grids. Each level carries a `dscore` (0..100).
 *
 *   node scripts/build-jigsart-flow.mjs --in ~/Desktop/JigJig [--packSize 12]
 * Then: sync-jigsort-content · push-jigsort-levels · publish-jigsort-packs --deploy
 */
import { readdir, stat, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import sharp from 'sharp';
import { processImage, fmtKB } from './lib/jigsort-image.mjs';
import { writeLevelSet } from './lib/jigsort-packs.mjs';
import { scoreImage, difficultyScore } from './lib/jigsort-difficulty.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const IMG_DIR = path.join(ROOT, 'public/jigsort/img');
const SRC_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']);
const MIN_BYTES = 150 * 1024;
const TIERS = [{ g: 3 }, { g: 4 }, { g: 5 }, { g: 6 }, { g: 7 }].map((t) => ({ gridW: t.g, gridH: t.g })); // square 9..49

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const seedFromName = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 1e6 + 1; };
const smoothstep = (t) => t * t * (3 - 2 * t);

async function findImages(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await findImages(p)));
    else if (SRC_EXT.has(path.extname(e.name).toLowerCase()) && (await stat(p)).size >= MIN_BYTES) out.push(p);
  }
  return out;
}

async function main() {
  let inDir = arg('in'); if (!inDir) { console.error('✗ --in <dir> required'); process.exit(1); }
  inDir = inDir.replace(/^~(?=$|\/)/, homedir());
  const packSize = Number(arg('packSize', 12)) || 12;

  const files = (await findImages(inDir)).sort(); // stable order across runs
  if (!files.length) { console.error('✗ no usable photos (≥150KB) under ' + inDir); process.exit(1); }
  console.log(`Found ${files.length} unique photos (recursive). Scoring …`);

  const N = files.length;
  // 1) intrinsic hardness per photo (representative 5×5 grid; hardness is ~grid-stable)
  const hardness = new Map();
  for (const f of files) {
    const small = await sharp(f).resize(560, 560, { fit: 'inside' }).toBuffer();
    hardness.set(f, (await scoreImage(small, 5, 5)).imageHardness);
  }

  // 2) target SQUARE-grid distribution — 5×5-centered like the reference, with a bit more intro for
  //    new players. Counts sum to N; the remainder goes to the highest-weight tiers first.
  const PROP = [[3, 0.07], [4, 0.13], [5, 0.50], [6, 0.21], [7, 0.09]]; // 5×5-DOMINANT baseline (room for relief between spikes)
  const counts = PROP.map(([g, p]) => ({ g, n: Math.floor(p * N) }));
  let rem = N - counts.reduce((s, c) => s + c.n, 0);
  const byWeight = counts.map((_, i) => i).sort((a, b) => PROP[b][1] - PROP[a][1]);
  for (let k = 0; rem > 0; k = (k + 1) % byWeight.length, rem--) counts[byWeight[k]].n++;

  // 3) FAIRNESS: hardest (most uniform) photos → SMALLEST grids; most distinct → biggest grids, so a
  //    featureless photo never lands on a brutal grid. Grid still dominates the score (0.55 weight),
  //    so difficulty still rises with grid size.
  const sorted = [...files].sort((a, b) => hardness.get(b) - hardness.get(a));
  const assigned = []; let idx = 0;
  for (const c of counts) {
    for (let k = 0; k < c.n; k++) {
      const f = sorted[idx++];
      const { score, label } = difficultyScore(c.g, c.g, hardness.get(f));
      assigned.push({ f, gridW: c.g, gridH: c.g, score, label });
    }
  }

  // 4) BALANCED FLOW (sawtooth) — NOT a monotonic easy→hard ramp. Mirrors the reference sheet:
  //    a short intro, then a 5×5 BASELINE with challenge SPIKES (6×6, then 7×7) that grow more
  //    frequent over the run, each spike followed by relief (a baseline level). Difficulty rises by
  //    spiking more often, not by raising the floor.
  const byGrid = (g) => assigned.filter((a) => a.gridW === g).sort((a, b) => a.score - b.score);
  const intro = [...byGrid(3), ...byGrid(4)];          // onboarding, easy → slightly harder
  const base = byGrid(5);                               // the comfortable baseline
  const spikes = [...byGrid(6), ...byGrid(7)];          // spikes, ordered so 7×7 peaks come last
  const main = [];
  let sinceSpike = 0; // start at 0 so the 5×5 baseline is ESTABLISHED before the first spike
  const total = base.length + spikes.length;
  while (main.length < total) {
    const t = total > 1 ? main.length / (total - 1) : 0;
    const spikeWant = 0.16 + 0.5 * t;                   // spike frequency rises from ~1-in-7 to ~1-in-2
    const gap = Math.max(1, Math.round(1 / spikeWant) - 1);
    if (spikes.length && (sinceSpike >= gap || base.length === 0)) { main.push(spikes.shift()); sinceSpike = 0; }
    else { main.push(base.shift()); sinceSpike += 1; }
  }
  const seq = [...intro, ...main].map((a) => ({ f: a.f, c: a }));

  // crop full-res + optimise + emit in curve order
  await mkdir(IMG_DIR, { recursive: true });
  for (const f of await readdir(IMG_DIR).catch(() => [])) if (/^level-\d+\.webp$/.test(f)) await rm(path.join(IMG_DIR, f)).catch(() => {});

  const levels = []; let id = 0, totalKB = 0;
  for (const { f, c } of seq) {
    id += 1;
    const cell = Math.floor(1080 / Math.max(c.gridW, c.gridH));
    const cropped = await sharp(f).resize(cell * c.gridW, cell * c.gridH, { fit: 'cover', position: 'attention' }).toBuffer();
    const { data, bytes, lqip } = await processImage(cropped);
    await writeFile(path.join(IMG_DIR, `level-${id}.webp`), data);
    totalKB += bytes / 1024;
    levels.push({ id, gridW: c.gridW, gridH: c.gridH, img: `img/level-${id}.webp`, seed: seedFromName(path.basename(f) + c.gridW), difficulty: c.label, dscore: c.score, lqip });
  }

  const r = await writeLevelSet(levels, { packSize, root: ROOT });
  const dist = ['Easy', 'Normal', 'Hard', 'Super Hard'].map((d) => `${d}:${levels.filter((l) => l.difficulty === d).length}`).join('  ');
  const grids = {}; levels.forEach((l) => { const k = `${l.gridW}×${l.gridH}`; grids[k] = (grids[k] || 0) + 1; });
  console.log(`\n✓ ${levels.length} levels (1 photo each), curve ${seq[0].c.score}→${seq[seq.length - 1].c.score}, ${fmtKB(totalKB * 1024)}`);
  console.log(`  ${dist}\n  grids: ${Object.entries(grids).map(([k, v]) => `${k}:${v}`).join('  ')}\n  Pack 1 bundled: ${r.bundled} · packs: ${r.packCount}\nNext: node scripts/sync-jigsort-content.mjs`);
}
main().catch((e) => { console.error(e); process.exit(1); });
