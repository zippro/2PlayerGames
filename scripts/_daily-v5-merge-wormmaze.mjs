// Merge the v5 dailies into WORM MAZE's public/daily month files by DATE — dates not rebuilt
// (the already-played ones, before the regeneration window) stay exactly as they are. The games do
// NOT share boards: build-daily-v5 gives each game its own seed and its own silhouette rota, so
// this reads the `wormmaze/` subdir, never `arrow/`.
//   node scripts/_daily-v5-merge-wormmaze.mjs <scratch-dir>
import { readFileSync, writeFileSync, readdirSync, copyFileSync, mkdirSync } from 'fs';
import { join } from 'path';
const DIR = join(process.argv[2], 'wormmaze'), PUB = '/Users/narcadeteknolojiltd.sti./wormmaze/public/daily';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const BK = join('/Users/narcadeteknolojiltd.sti./2PlayerGames/backups', stamp + '-wormmaze-daily');
mkdirSync(BK, { recursive: true });
let replaced = 0, kept = 0;
for (const f of readdirSync(DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f))) {
  const cur = JSON.parse(readFileSync(join(PUB, f), 'utf8')), nu = JSON.parse(readFileSync(join(DIR, f), 'utf8'));
  copyFileSync(join(PUB, f), join(BK, f));
  for (const d of Object.keys(cur)) if (!(d in nu)) kept++;
  for (const [d, b] of Object.entries(nu)) { cur[d] = { gridW: b.gridW, gridH: b.gridH, arrows: b.arrows }; replaced++; }
  writeFileSync(join(PUB, f), JSON.stringify(Object.fromEntries(Object.entries(cur).sort(([a], [b]) => a.localeCompare(b)))));
}
console.log(`wormmaze public/daily: ${replaced} tarih yenilendi, ${kept} tarih olduğu gibi kaldı; yedek → ${BK}`);
