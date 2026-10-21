// Merge the v4 Arrow dailies into the repo's public/daily month files by DATE — dates not rebuilt
// (the already-played ones) stay exactly as they are.   node scripts/_daily-v4-merge-repo.mjs <dir>
import { readFileSync, writeFileSync, readdirSync, copyFileSync, mkdirSync } from 'fs';
import { join } from 'path';
const DIR = join(process.argv[2], 'arrow'), PUB = '/Users/narcadeteknolojiltd.sti./2PlayerGames/public/daily';
const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const BK = join('/Users/narcadeteknolojiltd.sti./2PlayerGames/backups', stamp + '-daily'); mkdirSync(BK, { recursive: true });
let replaced = 0, kept = 0;
for (const f of readdirSync(DIR).filter(f => /^\d{4}-\d{2}\.json$/.test(f))) {
  const cur = JSON.parse(readFileSync(join(PUB, f), 'utf8')), nu = JSON.parse(readFileSync(join(DIR, f), 'utf8'));
  copyFileSync(join(PUB, f), join(BK, f));
  for (const d of Object.keys(cur)) if (!(d in nu)) kept++;
  for (const [d, b] of Object.entries(nu)) { cur[d] = { gridW: b.gridW, gridH: b.gridH, arrows: b.arrows }; replaced++; }
  writeFileSync(join(PUB, f), JSON.stringify(Object.fromEntries(Object.entries(cur).sort(([a], [b]) => a.localeCompare(b)))));
}
console.log(`public/daily: ${replaced} tarih yenilendi, ${kept} tarih olduğu gibi kaldı; yedek → ${BK}`);
