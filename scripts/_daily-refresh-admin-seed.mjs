// Refresh the dashboard's static daily seed (arrowadmin/daily-levels.json) from a month-file dir.
//
// WHY: getDailySet falls back to this flat array when the cloud working set is empty, and the Level
// Editor's Daily tab lists from it before the cloud answers. If it lags the boards actually shipped,
// a designer opens a day, sees the OLD board, edits it, and saves the old geometry back over the new.
// Format (verbatim from the file): [{ id: 'YYYY-MM-DD', date, gridW, gridH, arrows }, ...].
//
// Usage: node scripts/_daily-refresh-admin-seed.mjs <finalDir> [--months 2026-09,...] [--apply]
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

const dir = process.argv[2]; if (!dir) { console.error('usage: <finalDir> [--months a,b] [--apply]'); process.exit(2); }
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const MONTHS = arg('months', '2026-09,2026-10,2026-11,2026-12').split(',');
const apply = process.argv.includes('--apply');
const SEED = '/Users/narcadeteknolojiltd.sti./arrowadmin/daily-levels.json';

const seed = JSON.parse(readFileSync(SEED, 'utf8'));
if (!Array.isArray(seed)) throw new Error('seed is not an array');
const incoming = {};
for (const m of MONTHS) { const j = JSON.parse(readFileSync(join(dir, m + '.json'), 'utf8')); for (const [date, b] of Object.entries(j)) incoming[date] = b; }

let replaced = 0, added = 0;
const byId = new Map(seed.map(l => [l.id, l]));
for (const [date, b] of Object.entries(incoming)) {
  if (byId.has(date)) replaced++; else added++;
  byId.set(date, { id: date, date, gridW: b.gridW, gridH: b.gridH, arrows: b.arrows });
}
const next = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
console.log(`seed ${seed.length} boards → replace ${replaced}, add ${added}, untouched ${seed.length - replaced} → ${next.length}`);
if (!apply) { console.log('dry run — re-run with --apply to write ' + SEED); process.exit(0); }
writeFileSync(SEED, JSON.stringify(next));
console.log(`✓ wrote ${SEED} (${(readFileSync(SEED).length / 1048576).toFixed(1)} MB). Commit + push arrowadmin to main.`);
