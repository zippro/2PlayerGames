#!/usr/bin/env node
/**
 * build-jigsart-curve.mjs — build a JigsArt level set ordered by REAL difficulty.
 *
 * Unlike build-jigsart-ladder (which ramps grid size in fixed blocks), this scores every
 * (photo × grid) combo with the image-aware scorer (scripts/lib/jigsort-difficulty.mjs) and
 * orders levels along a smooth difficulty curve — so a uniform photo at 4×4 can rank harder than
 * a distinct photo at 5×5, and the per-level `difficulty` label reflects TRUE hardness, not just
 * piece count. Each level carries a `dscore` (0..100). Same photo is spaced out, not back-to-back.
 *
 *   node scripts/build-jigsart-curve.mjs --in ~/Desktop/JigJig [--packSize 12]
 * Then: node scripts/sync-jigsort-content.mjs · push-jigsort-levels.mjs · publish-jigsort-packs.mjs --deploy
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
// Genre-standard SQUARE grids = the reference game's exact piece counts (9·16·25·36·49). Square
// avoids distorting the photo and gives a proper hard ceiling (7×7) that our old 5×6 max lacked.
const TIERS = [
  { gridW: 3, gridH: 3 }, // 9
  { gridW: 4, gridH: 4 }, // 16
  { gridW: 5, gridH: 5 }, // 25  ← reference baseline
  { gridW: 6, gridH: 6 }, // 36
  { gridW: 7, gridH: 7 }, // 49
];
const MIN_BYTES = 150 * 1024;

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
function seedFromName(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 1e6 + 1; }

// Reorder by score, but never place the same photo within `gap` of itself (greedy).
function spaceOut(sorted, gap = 2) {
  const out = [];
  const pool = sorted.slice();
  while (pool.length) {
    let pick = 0;
    while (pick < pool.length && out.slice(-gap).some((o) => o.photo === pool[pick].photo)) pick++;
    if (pick === pool.length) pick = 0; // give up the constraint rather than loop forever
    out.push(pool.splice(pick, 1)[0]);
  }
  return out;
}

async function main() {
  let inDir = arg('in'); if (!inDir) { console.error('✗ --in <dir> required'); process.exit(1); }
  inDir = inDir.replace(/^~(?=$|\/)/, homedir());
  const packSize = Number(arg('packSize', 12)) || 12;

  let files = (await readdir(inDir)).filter((f) => SRC_EXT.has(path.extname(f).toLowerCase()));
  const withMeta = await Promise.all(files.map(async (f) => ({ f, size: (await stat(path.join(inDir, f))).size })));
  files = withMeta.filter((s) => s.size >= MIN_BYTES).map((s) => s.f);
  if (!files.length) { console.error('✗ no usable photos'); process.exit(1); }

  // 1) score every (photo × tier) candidate
  console.log(`Scoring ${files.length} photos × ${TIERS.length} grids …`);
  const cands = [];
  for (const f of files) {
    for (const t of TIERS) {
      const { imageHardness } = await scoreImage(path.join(inDir, f), t.gridW, t.gridH);
      const { score, label } = difficultyScore(t.gridW, t.gridH, imageHardness);
      cands.push({ photo: f, gridW: t.gridW, gridH: t.gridH, imageHardness, score, label });
    }
  }

  // 2) order by score (smooth ramp), then space same-photo apart
  cands.sort((a, b) => a.score - b.score || (a.gridW * a.gridH) - (b.gridW * b.gridH));
  const ordered = spaceOut(cands, 2);

  // 3) crop + optimise + emit, id following the curve
  await mkdir(IMG_DIR, { recursive: true });
  for (const f of await readdir(IMG_DIR).catch(() => [])) if (/^level-\d+\.webp$/.test(f)) await rm(path.join(IMG_DIR, f)).catch(() => {});

  const levels = []; let id = 0, totalKB = 0;
  for (const c of ordered) {
    id += 1;
    const cell = Math.floor(1080 / Math.max(c.gridW, c.gridH));
    const cropped = await sharp(path.join(inDir, c.photo)).resize(cell * c.gridW, cell * c.gridH, { fit: 'cover', position: 'attention' }).toBuffer();
    const { data, bytes, lqip } = await processImage(cropped);
    await writeFile(path.join(IMG_DIR, `level-${id}.webp`), data);
    totalKB += bytes / 1024;
    levels.push({ id, gridW: c.gridW, gridH: c.gridH, img: `img/level-${id}.webp`, seed: seedFromName(`${c.photo}#${c.gridW}x${c.gridH}`), difficulty: c.label, dscore: c.score, lqip });
  }

  const r = await writeLevelSet(levels, { packSize, root: ROOT });
  const span = `${ordered[0].score}→${ordered[ordered.length - 1].score}`;
  const dist = ['Easy', 'Normal', 'Hard', 'Super Hard'].map((d) => `${d}:${levels.filter((l) => l.difficulty === d).length}`).join('  ');
  console.log(`\n✓ ${levels.length} levels, difficulty ${span}, ${fmtKB(totalKB * 1024)}\n  ${dist}\n  Pack 1 bundled: ${r.bundled} · packs: ${r.packCount}\nNext: node scripts/sync-jigsort-content.mjs`);
}
main().catch((e) => { console.error(e); process.exit(1); });
