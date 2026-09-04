#!/usr/bin/env node
/**
 * push-jigsort-levels.mjs — publish the JigSort level set + images into the
 * shared admin dashboard repo (~/arrowadmin), so JigSort can be managed from the
 * SAME admin panel as Arrow. Mirrors scripts/push-levels.mjs for Arrow.
 *
 * Reads every pack JSON (public/jigsort/packs/pack-*.json), flattens them, and
 * writes into the admin under admin/jigsort-data/ (kept under admin/ so it also
 * works on the local python http.server whose root is the admin/ folder):
 *   admin/jigsort-data/levels.json   { total, packSize, packs, levels:[...] }
 *   admin/jigsort-data/img/level-N.webp
 *
 * Does NOT git-push — copies files locally. Commit/push to deploy to Vercel.
 *
 * Usage: node scripts/push-jigsort-levels.mjs [--admin <dir>] [--dry]
 */
import { readdir, readFile, writeFile, mkdir, copyFile, stat, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const PACKS_DIR = path.join(ROOT, 'public/jigsort/packs');
const IMG_DIR = path.join(ROOT, 'public/jigsort/img');

function parseArgs(argv) {
  const a = { admin: process.env.ARROWADMIN_DIR || path.join(os.homedir(), 'arrowadmin'), dry: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--admin') a.admin = argv[++i];
    else if (argv[i] === '--dry') a.dry = true;
  }
  return a;
}

async function main() {
  const args = parseArgs(process.argv);
  const adminRoot = path.resolve(args.admin);
  try {
    await stat(path.join(adminRoot, 'admin'));
  } catch {
    console.error(`✗ admin repo not found at ${adminRoot} (set --admin <dir> or ARROWADMIN_DIR)`);
    process.exit(1);
  }
  const OUT = path.join(adminRoot, 'admin', 'jigsort-data');
  const OUT_IMG = path.join(OUT, 'img');

  // 1. read + flatten packs
  const manifest = JSON.parse(await readFile(path.join(PACKS_DIR, 'manifest.json'), 'utf8'));
  const levels = [];
  for (let n = 1; n <= manifest.packs; n++) {
    const p = JSON.parse(await readFile(path.join(PACKS_DIR, `pack-${n}.json`), 'utf8'));
    for (const lv of p.levels || []) levels.push({ ...lv, pack: n });
  }
  levels.sort((a, b) => a.id - b.id);

  if (args.dry) {
    console.log(`[dry] would publish ${levels.length} levels (${manifest.packs} packs) + images → ${OUT}`);
    return;
  }

  // 2. write flattened level set
  await mkdir(OUT_IMG, { recursive: true });
  await writeFile(
    path.join(OUT, 'levels.json'),
    JSON.stringify({ total: levels.length, packSize: manifest.packSize, packs: manifest.packs, levels }, null, 2),
  );

  // 3. copy images (clear old ones first so a changed set leaves no orphans)
  for (const f of await readdir(OUT_IMG).catch(() => [])) {
    if (f.endsWith('.webp')) await rm(path.join(OUT_IMG, f)).catch(() => {});
  }
  const imgs = (await readdir(IMG_DIR)).filter((f) => f.endsWith('.webp'));
  for (const f of imgs) await copyFile(path.join(IMG_DIR, f), path.join(OUT_IMG, f));

  console.log(
    `Published ${levels.length} JigSort levels + ${imgs.length} images\n` +
      `  → ${path.relative(adminRoot, OUT)}/levels.json + img/\n` +
      `Open the admin → switch Game to JigSort. (Commit + push ${adminRoot} to deploy to Vercel.)`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
