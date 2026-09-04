#!/usr/bin/env node
/**
 * optimize-images.mjs — batch-optimize a folder of source pictures into the
 * lean WebP set that JigSort ships. THE size-control entry point.
 *
 * Usage:
 *   node scripts/optimize-images.mjs --in assets/jigsort-src --out public/jigsort/img
 *   node scripts/optimize-images.mjs --in <dir> [--out <dir>] [--max 1080] [--quality 72] [--dry]
 *
 * Writes <out>/<name>.webp for each source image and an images.json manifest:
 *   { "<name>": { file, w, h, bytes, lqip } }
 *
 * The manifest's lqip + dimensions feed the level builder (scripts/build-jigsort-levels.mjs)
 * and the admin editor so they never re-decode the source.
 */
import { readdir, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { processImage, fmtKB } from './lib/jigsort-image.mjs';

const SRC_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff']);

function parseArgs(argv) {
  const a = { in: 'assets/jigsort-src', out: 'public/jigsort/img', max: 1080, quality: 72, dry: false };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--in') a.in = argv[++i];
    else if (k === '--out') a.out = argv[++i];
    else if (k === '--max') a.max = Number(argv[++i]);
    else if (k === '--quality') a.quality = Number(argv[++i]);
    else if (k === '--dry') a.dry = true;
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  const inDir = path.resolve(args.in);
  const outDir = path.resolve(args.out);

  let entries;
  try {
    entries = (await readdir(inDir)).filter((f) => SRC_EXT.has(path.extname(f).toLowerCase()));
  } catch {
    console.error(`✗ input dir not found: ${inDir}`);
    process.exit(1);
  }
  if (!entries.length) {
    console.error(`✗ no source images in ${inDir} (looked for ${[...SRC_EXT].join(', ')})`);
    process.exit(1);
  }

  if (!args.dry) await mkdir(outDir, { recursive: true });

  const manifest = {};
  let srcTotal = 0;
  let outTotal = 0;

  for (const file of entries.sort()) {
    const name = path.basename(file, path.extname(file));
    const src = await readFile(path.join(inDir, file));
    const srcBytes = (await stat(path.join(inDir, file))).size;
    const { data, width, height, bytes, lqip } = await processImage(src, {
      maxEdge: args.max,
      quality: args.quality,
    });
    if (!args.dry) await writeFile(path.join(outDir, `${name}.webp`), data);
    manifest[name] = { file: `${name}.webp`, w: width, h: height, bytes, lqip };
    srcTotal += srcBytes;
    outTotal += bytes;
    console.log(`  ${name}: ${fmtKB(srcBytes)} → ${fmtKB(bytes)}  (${width}×${height})`);
  }

  if (!args.dry) await writeFile(path.join(outDir, 'images.json'), JSON.stringify(manifest, null, 2));

  const saved = srcTotal ? Math.round((1 - outTotal / srcTotal) * 100) : 0;
  console.log(
    `\n${args.dry ? '[dry] ' : ''}${entries.length} images  ${fmtKB(srcTotal)} → ${fmtKB(outTotal)}  (−${saved}%)`,
  );
  if (!args.dry) console.log(`→ ${path.relative(process.cwd(), outDir)}/ (+ images.json)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
