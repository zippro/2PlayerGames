#!/usr/bin/env node
/**
 * import-jigsort-editor.mjs — ingest a JigsArt Level Editor export into the game.
 *
 * The admin Level Editor (admin/jigsort-editor.html) exports a folder with the
 * already-optimized WebPs (level-1.webp …) + a levels.json (with embedded LQIPs).
 * This copies the images into public/jigsort/img/ and rewrites the chunked packs.
 *
 * Usage:
 *   node scripts/import-jigsort-editor.mjs ~/Downloads/jigsart-export [--packSize 12]
 * Then publish: node scripts/push-jigsort-levels.mjs   (and /publish-jigsort-packs.mjs for OTA)
 */
import { readdir, readFile, mkdir, copyFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { writeLevelSet } from './lib/jigsort-packs.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const IMG_DIR = path.join(ROOT, 'public/jigsort/img');

async function main() {
  const argv = process.argv.slice(2);
  const dir = argv.find((a) => !a.startsWith('--'));
  const packSize = Number((argv[argv.indexOf('--packSize') + 1] || 12)) || 12;
  if (!dir) {
    console.error('✗ usage: node scripts/import-jigsort-editor.mjs <export-dir> [--packSize N]');
    process.exit(1);
  }
  const exportDir = path.resolve(dir);

  let levels;
  try {
    levels = JSON.parse(await readFile(path.join(exportDir, 'levels.json'), 'utf8'));
  } catch {
    console.error(`✗ no levels.json in ${exportDir} (export from the Level Editor first)`);
    process.exit(1);
  }
  if (!Array.isArray(levels) || !levels.length) {
    console.error('✗ levels.json is empty');
    process.exit(1);
  }

  // clear old level images, copy the exported ones
  await mkdir(IMG_DIR, { recursive: true });
  for (const f of await readdir(IMG_DIR).catch(() => [])) {
    if (/^level-\d+\.webp$/.test(f)) await rm(path.join(IMG_DIR, f)).catch(() => {});
  }
  let copied = 0;
  for (const lv of levels) {
    const name = `level-${lv.id}.webp`;
    await copyFile(path.join(exportDir, name), path.join(IMG_DIR, name));
    copied++;
  }

  const r = await writeLevelSet(levels, { packSize, root: ROOT });
  console.log(
    `Imported ${levels.length} levels (${copied} images)\n` +
      `  → lib/jigsortLevels.js (Pack 1: ${r.bundled} bundled) + public/jigsort/packs/ (${r.packCount} packs)\n` +
      `Next: node scripts/push-jigsort-levels.mjs  (admin)  ·  node scripts/publish-jigsort-packs.mjs --deploy  (OTA)`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
