#!/usr/bin/env node
/**
 * build-jigsart-ladder.mjs — build a difficulty-laddered JigsArt level set from a small photo
 * folder: each photo is cropped to several grid sizes, so N photos → N × tiers levels with a smooth
 * easy→hard ramp (a standard casual-puzzle pattern — same art, progressively more pieces).
 *
 *   node scripts/build-jigsart-ladder.mjs --in ~/Desktop/JigJig [--packSize 12]
 *
 * Then: node scripts/push-jigsort-levels.mjs   (admin)
 *       node scripts/publish-jigsort-packs.mjs --deploy   (OTA)
 */
import { readdir, stat, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import sharp from 'sharp';
import { processImage, fmtKB } from './lib/jigsort-image.mjs';
import { writeLevelSet, diffFor } from './lib/jigsort-packs.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const IMG_DIR = path.join(ROOT, 'public/jigsort/img');
const SRC_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']);

// Easy → hard. Each tier cycles through every photo, so difficulty ramps once per full pass.
const TIERS = [
  { gridW: 3, gridH: 3 }, // 9  Easy
  { gridW: 3, gridH: 4 }, // 12 Easy
  { gridW: 4, gridH: 4 }, // 16 Easy
  { gridW: 4, gridH: 5 }, // 20 Normal
  { gridW: 5, gridH: 5 }, // 25 Hard
  { gridW: 5, gridH: 6 }, // 30 Hard
];

function arg(name, def) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : def; }
function seedFromName(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 1e6 + 1; }

async function main() {
  let inDir = arg('in');
  if (!inDir) { console.error('✗ --in <dir> is required'); process.exit(1); }
  inDir = inDir.replace(/^~(?=$|\/)/, homedir());
  const packSize = Number(arg('packSize', 12)) || 12;

  const MIN_BYTES = 150 * 1024; // skip thumbnails / low-res references — they'd upscale to blurry tiles
  let files = (await readdir(inDir)).filter((f) => SRC_EXT.has(path.extname(f).toLowerCase()));
  if (!files.length) { console.error('✗ no images in ' + inDir); process.exit(1); }
  // stable order (oldest first), drop too-small sources
  const withT = await Promise.all(files.map(async (f) => { const s = await stat(path.join(inDir, f)); return { f, m: s.mtimeMs, size: s.size }; }));
  const skipped = withT.filter((s) => s.size < MIN_BYTES).map((s) => s.f);
  if (skipped.length) console.log(`(skipping ${skipped.length} low-res source(s): ${skipped.join(', ')})`);
  files = withT.filter((s) => s.size >= MIN_BYTES).sort((a, b) => a.m - b.m).map((s) => s.f);

  await mkdir(IMG_DIR, { recursive: true });
  for (const f of await readdir(IMG_DIR).catch(() => [])) {
    if (/^level-\d+\.webp$/.test(f)) await rm(path.join(IMG_DIR, f)).catch(() => {});
  }

  const levels = [];
  let id = 0, totalKB = 0;
  for (const tier of TIERS) {
    const { gridW, gridH } = tier;
    const cell = Math.floor(1080 / Math.max(gridW, gridH));
    for (const f of files) {
      id += 1;
      const cropped = await sharp(path.join(inDir, f))
        .resize(cell * gridW, cell * gridH, { fit: 'cover', position: 'attention' })
        .toBuffer();
      const { data, bytes, lqip } = await processImage(cropped);
      await writeFile(path.join(IMG_DIR, `level-${id}.webp`), data);
      totalKB += bytes / 1024;
      levels.push({
        id, gridW, gridH, img: `img/level-${id}.webp`,
        seed: seedFromName(`${f}#${gridW}x${gridH}`),
        difficulty: diffFor(gridW, gridH), lqip,
      });
    }
  }

  const r = await writeLevelSet(levels, { packSize, root: ROOT });
  console.log(
    `Ladder built: ${files.length} photos × ${TIERS.length} tiers = ${levels.length} levels (${fmtKB(totalKB * 1024)})\n` +
      `  Pack 1 bundled: ${r.bundled} · packs: ${r.packCount} · tiers: ${TIERS.map((t) => `${t.gridW}x${t.gridH}`).join(', ')}\n` +
      `Next: node scripts/push-jigsort-levels.mjs  ·  node scripts/publish-jigsort-packs.mjs --deploy`,
  );
}
main().catch((e) => { console.error(e); process.exit(1); });
