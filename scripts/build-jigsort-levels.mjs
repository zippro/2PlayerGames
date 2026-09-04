#!/usr/bin/env node
/**
 * build-jigsort-levels.mjs — turn a FOLDER of real photos into the full chunked
 * JigSort level set (Pack 1 bundled + packs 2+ streamed), optimizing every image
 * to WebP + LQIP. The batch counterpart to the in-editor "upload + slice" flow.
 *
 * Usage:
 *   node scripts/build-jigsort-levels.mjs --in assets/jigsort-photos
 *   node scripts/build-jigsort-levels.mjs --in <dir> [--grid 5x5] [--packSize 12]
 *                                         [--order name|mtime] [--dry]
 *
 * --grid WxH   force one grid for every level (else an easy→hard progression)
 * --dry        process + report only; write nothing
 *
 * Images are taken in sorted order and assigned ids 1..N. Replaces the level set
 * (keep all your puzzle photos in one folder and re-run to rebuild).
 */
import { readdir, readFile, writeFile, mkdir, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { processImage, fmtKB } from './lib/jigsort-image.mjs';
import { writeLevelSet, gridFor, diffFor } from './lib/jigsort-packs.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const IMG_DIR = path.join(ROOT, 'public/jigsort/img');
const SRC_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']);

function parseArgs(argv) {
  const a = { in: null, grid: null, packSize: 12, order: 'name', dry: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--in') a.in = argv[++i];
    else if (k === '--grid') a.grid = argv[++i];
    else if (k === '--packSize') a.packSize = Number(argv[++i]);
    else if (k === '--order') a.order = argv[++i];
    else if (k === '--dry') a.dry = true;
  }
  return a;
}

function parseGrid(g) {
  const m = /^(\d+)x(\d+)$/i.exec(g || '');
  return m ? { gridW: +m[1], gridH: +m[2] } : null;
}

// A stable per-level seed derived from the filename (deterministic scrambles).
function seedFromName(name) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 1000000) + 1;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.in) {
    console.error('✗ --in <dir> is required');
    process.exit(1);
  }
  const inDir = path.resolve(args.in);
  let files;
  try {
    files = (await readdir(inDir)).filter((f) => SRC_EXT.has(path.extname(f).toLowerCase()));
  } catch {
    console.error(`✗ input dir not found: ${inDir}`);
    process.exit(1);
  }
  if (!files.length) {
    console.error(`✗ no images in ${inDir}`);
    process.exit(1);
  }

  if (args.order === 'mtime') {
    const stats = await Promise.all(files.map(async (f) => ({ f, m: (await stat(path.join(inDir, f))).mtimeMs })));
    stats.sort((x, y) => x.m - y.m);
    files = stats.map((s) => s.f);
  } else {
    files.sort();
  }

  const forced = parseGrid(args.grid);
  if (!args.dry) {
    await mkdir(IMG_DIR, { recursive: true });
    // clear old level images so a smaller set doesn't leave orphans
    for (const f of await readdir(IMG_DIR).catch(() => [])) {
      if (/^level-\d+\.webp$/.test(f)) await rm(path.join(IMG_DIR, f)).catch(() => {});
    }
  }

  const levels = [];
  let total = 0;
  for (let i = 0; i < files.length; i++) {
    const id = i + 1;
    const src = await readFile(path.join(inDir, files[i]));
    const { gridW, gridH } = forced || gridFor(i, files.length);
    // Crop to the grid's aspect (cover, content-aware) so tiles stay square + undistorted.
    const cell = Math.floor(1080 / Math.max(gridW, gridH));
    const cropped = await sharp(src)
      .rotate()
      .resize(cell * gridW, cell * gridH, { fit: 'cover', position: 'attention' })
      .toBuffer();
    const { data, bytes, lqip } = await processImage(cropped);
    if (!args.dry) await writeFile(path.join(IMG_DIR, `level-${id}.webp`), data);
    total += bytes;
    levels.push({
      id,
      gridW,
      gridH,
      img: `img/level-${id}.webp`,
      seed: seedFromName(files[i]),
      difficulty: diffFor(gridW, gridH),
      lqip,
    });
    console.log(`  ${args.dry ? '[dry] ' : ''}${id}. ${files[i]} → ${gridW}×${gridH} ${diffFor(gridW, gridH)}  ${fmtKB(bytes)}`);
  }

  if (args.dry) {
    const packs = Math.ceil(levels.length / args.packSize);
    console.log(`\n[dry] ${levels.length} levels → ${fmtKB(total)} WebP, ${packs} pack(s) (Pack 1 = ${Math.min(args.packSize, levels.length)} bundled). Nothing written.`);
    return;
  }

  const r = await writeLevelSet(levels, { packSize: args.packSize, root: ROOT });
  console.log(
    `\n${r.total} levels, ${fmtKB(total)} WebP\n` +
      `  → lib/jigsortLevels.js  (Pack 1: ${r.bundled} bundled)\n` +
      `  → public/jigsort/packs/pack-2..${r.packCount}.json  (streamed)\n` +
      `  → public/jigsort/packs/manifest.json\n` +
      `Next: node scripts/push-jigsort-levels.mjs (publish), or just play /games/jigsort`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
