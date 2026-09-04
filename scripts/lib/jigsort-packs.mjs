/**
 * Shared pack-writer for JigSort level builders.
 *
 * Splits a flat levels array into the chunked delivery layout:
 *   Pack 1 (first packSize)  -> lib/jigsortLevels.js   (bundled)
 *   Pack 2+                   -> public/jigsort/packs/pack-N.json (streamed)
 *   manifest                 -> public/jigsort/packs/manifest.json
 *
 * A level object: { id, gridW, gridH, img, seed, difficulty, lqip }.
 * `img` is stored RELATIVE to the pack base URL (e.g. "img/level-3.webp").
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const lvl = (l) =>
  `  { id: ${l.id}, gridW: ${l.gridW}, gridH: ${l.gridH}, img: ${JSON.stringify(l.img)}, seed: ${l.seed}, difficulty: ${JSON.stringify(l.difficulty)},${l.dscore != null ? ` dscore: ${l.dscore},` : ''} lqip: ${JSON.stringify(l.lqip)} }`;

export async function writeLevelSet(levels, { packSize = 12, root }) {
  const PACKS_DIR = path.join(root, 'public/jigsort/packs');
  const LEVELS_OUT = path.join(root, 'lib/jigsortLevels.js');
  await mkdir(PACKS_DIR, { recursive: true });
  // clear stale pack-N.json from a previous (larger) build so they don't ship orphaned
  const { readdir, rm } = await import('node:fs/promises');
  for (const f of await readdir(PACKS_DIR).catch(() => [])) if (/^pack-\d+\.json$/.test(f)) await rm(path.join(PACKS_DIR, f)).catch(() => {});

  const total = levels.length;
  const packCount = Math.max(1, Math.ceil(total / packSize));
  const pack1 = levels.slice(0, packSize);

  const body =
    '// AUTO-GENERATED — do not edit by hand.\n' +
    '// Bundled "Pack 1" — ships in the app for instant offline first-run.\n' +
    '// Packs 2+ stream on demand via lib/jigsortPacks.js (keeps the binary small).\n\n' +
    `export const JIGSORT_PACK_SIZE = ${packSize};\n` +
    `export const JIGSORT_TOTAL_LEVELS = ${total};\n\n` +
    'export const JIGSORT_LEVELS = [\n' +
    pack1.map(lvl).join(',\n') +
    (pack1.length ? ',' : '') +
    '\n];\n';
  await writeFile(LEVELS_OUT, body);

  // Write pack-1.json too (the app reads Pack 1 from the bundle, but tooling
  // like push-jigsort-levels.mjs / the admin reads the full set as JSON).
  for (let n = 1; n <= packCount; n++) {
    const slice = levels.slice((n - 1) * packSize, n * packSize);
    await writeFile(path.join(PACKS_DIR, `pack-${n}.json`), JSON.stringify({ pack: n, levels: slice }));
  }
  await writeFile(
    path.join(PACKS_DIR, 'manifest.json'),
    JSON.stringify({ packSize, totalLevels: total, packs: packCount }, null, 2),
  );

  return { total, packCount, bundled: pack1.length };
}

/** Grid size for the i-th level (0-based) across a set — easy → hard progression. */
export function gridFor(index, total) {
  const TIERS = [
    { gridW: 3, gridH: 3 },
    { gridW: 4, gridH: 4 },
    { gridW: 4, gridH: 5 },
    { gridW: 5, gridH: 5 },
    { gridW: 5, gridH: 6 },
  ];
  const per = Math.max(1, Math.ceil(total / TIERS.length));
  return TIERS[Math.min(Math.floor(index / per), TIERS.length - 1)];
}

/** Difficulty label from grid area. */
export function diffFor(gridW, gridH) {
  const cells = gridW * gridH;
  if (cells <= 16) return 'Easy';
  if (cells <= 20) return 'Normal';
  if (cells <= 30) return 'Hard';
  return 'Super Hard';
}
