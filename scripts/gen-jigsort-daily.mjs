#!/usr/bin/env node
/**
 * gen-jigsort-daily.mjs — generate dated "Daily Puzzle" levels (the reference's
 * Daily calendar). Each day gets one puzzle, lazy-loaded a month at a time like
 * the Arrow daily system.
 *
 *   public/jigsort/daily/<YYYY-MM>.json   { "YYYY-MM-DD": {level}, ... }
 *   public/jigsort/daily/img/<date>.webp  (WebP + LQIP)
 *   public/jigsort/daily/index.json       { dates: [...] }
 *
 * Usage: node scripts/gen-jigsort-daily.mjs [--month 2026-06 2026-07] [--grid 5x6]
 */
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { processImage, fmtKB } from './lib/jigsort-image.mjs';
import { sceneSVG } from './lib/jigsort-scene.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DAILY_DIR = path.join(ROOT, 'public/jigsort/daily');
const IMG_DIR = path.join(DAILY_DIR, 'img');

function parseArgs(argv) {
  const a = { months: [], grid: '5x6' };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--month') {
      while (argv[i + 1] && !argv[i + 1].startsWith('--')) a.months.push(argv[++i]);
    } else if (argv[i] === '--grid') a.grid = argv[++i];
  }
  if (!a.months.length) a.months = ['2026-06', '2026-07'];
  return a;
}

// Deterministic seed from a date string.
function seedFromDate(d) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < d.length; i++) {
    h ^= d.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 1000000) + 1;
}

async function main() {
  const args = parseArgs(process.argv);
  const [gw, gh] = args.grid.split('x').map(Number);
  await mkdir(IMG_DIR, { recursive: true });

  const allDates = [];
  let total = 0;

  for (const month of args.months) {
    const [y, m] = month.split('-').map(Number);
    const days = new Date(y, m, 0).getDate();
    const monthData = {};
    for (let day = 1; day <= days; day++) {
      const date = `${month}-${String(day).padStart(2, '0')}`;
      const seed = seedFromDate(date);
      const cell = Math.floor(900 / Math.max(gw, gh));
      const png = await sharp(Buffer.from(sceneSVG(cell * gw, cell * gh, { hue: (seed % 360), seed }))).png().toBuffer();
      const { data, bytes, lqip } = await processImage(png);
      await writeFile(path.join(IMG_DIR, `${date}.webp`), data);
      total += bytes;
      monthData[date] = {
        gridW: gw,
        gridH: gh,
        img: `daily/img/${date}.webp`,
        seed,
        difficulty: 'Hard',
        lqip,
      };
      allDates.push(date);
    }
    await writeFile(path.join(DAILY_DIR, `${month}.json`), JSON.stringify(monthData));
    console.log(`  ${month}: ${days} daily puzzles`);
  }

  // merge dates into the index (so previously generated months survive)
  let existing = [];
  try {
    existing = JSON.parse(await readFile(path.join(DAILY_DIR, 'index.json'), 'utf8')).dates || [];
  } catch {}
  const dates = [...new Set([...existing, ...allDates])].sort();
  await writeFile(path.join(DAILY_DIR, 'index.json'), JSON.stringify({ dates }));

  console.log(`\n${allDates.length} daily puzzles, ${fmtKB(total)} WebP → public/jigsort/daily/  (${dates.length} dates indexed)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
