#!/usr/bin/env node
/**
 * sync-jigsort-content.mjs — copy generated JigsArt CONTENT from this dev monorepo
 * (~/2PlayerGames) into the standalone shipping app (~/jigsort).
 *
 * The level/daily generators (build-jigsart-ladder, build-jigsort-levels, gen-jigsort-daily)
 * write into THIS repo. The standalone has its own src/lib + public/jigsort, so after generating
 * content you MUST sync it here or the shipping app ships stale levels (this once caused the app to
 * bundle 10 levels while OTA served 60). Run this, then `cd ~/jigsort && npm run build`.
 *
 *   node scripts/sync-jigsort-content.mjs            # → ~/jigsort
 *   node scripts/sync-jigsort-content.mjs --app /path/to/jigsort
 *
 * Synced: lib/jigsortLevels.js (bundled Pack 1 + totals) and public/jigsort/{img,packs,daily}.
 * NOT synced: game components (they have diverged — .jsx, no next/navigation, etc.).
 */
import { cp, rm, mkdir, readdir, stat, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';

const DEV = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const argv = process.argv.slice(2);
const APP = (argv[argv.indexOf('--app') + 1] && !argv[argv.indexOf('--app') + 1].startsWith('--'))
  ? path.resolve(argv[argv.indexOf('--app') + 1])
  : path.join(homedir(), 'jigsort');

async function syncDir(rel) {
  const from = path.join(DEV, rel);
  const to = path.join(APP, rel);
  try { await stat(from); } catch { return `(skip ${rel} — not in dev)`; }
  await rm(to, { recursive: true, force: true });
  await mkdir(path.dirname(to), { recursive: true });
  await cp(from, to, { recursive: true });
  let n = 0; try { n = (await readdir(to, { recursive: true })).length; } catch {}
  return `${rel} (${n} entries)`;
}

async function main() {
  try { await stat(APP); } catch { console.error(`✗ standalone app not found at ${APP}`); process.exit(1); }
  // 1. bundled level data (Pack 1 + JIGSORT_TOTAL_LEVELS)
  await mkdir(path.join(APP, 'src/lib'), { recursive: true });
  await copyFile(path.join(DEV, 'lib/jigsortLevels.js'), path.join(APP, 'src/lib/jigsortLevels.js'));
  // 2. public assets (images, pack JSONs, daily)
  const results = [];
  for (const rel of ['public/jigsort/img', 'public/jigsort/packs', 'public/jigsort/daily']) {
    results.push(await syncDir(rel));
  }
  const grep = (s, k) => (s.match(new RegExp(k + ' = (\\d+)')) || [])[1] || '?';
  const { readFileSync } = await import('node:fs');
  const total = grep(readFileSync(path.join(APP, 'src/lib/jigsortLevels.js'), 'utf8'), 'JIGSORT_TOTAL_LEVELS');
  console.log(`✓ synced → ${APP}\n  src/lib/jigsortLevels.js (TOTAL_LEVELS=${total})\n  ${results.join('\n  ')}\nNext: cd ${APP} && npm run build`);
}
main().catch((e) => { console.error(e); process.exit(1); });
