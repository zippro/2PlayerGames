// Merge rebuilt daily boards into the EDITOR WORKING SET in Cloud Storage — the object the
// dashboard's "Publish → Daily pack" (publishPack type:'daily') reads and ships to players.
//
// WHY THIS PATH. There are two daily OTA routes in the codebase and only one is alive:
//   - scripts/publish-daily.mjs → Firebase Hosting /daily/*.json. DEAD: the site's last release is
//     2026-06-22, the files staged on Jul 4 were never deployed, and /daily/*.json 404s.
//   - publishPack({type:'daily'}) → bucket daily/v{N}/*.json + Remote Config pointer. ALIVE: v1 and
//     v2 exist, are public, and v2 (2026-07-10) is what players fetch.
// publishPack reads admin/daily-working.json, so that is where new boards must land. The publish
// itself needs an admin session, which only the dashboard has — this script stops at the working
// set and the button press is a human step.
//
// Safety: dry by default (prints what would change). --apply writes with --if-generation-match so a
// concurrent editor save can never be silently overwritten; rev is bumped like saveDailySet does.
//
// Usage: node scripts/_daily-push-working.mjs <finalDir> [--months 2026-09,...] [--apply]
import { readFileSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';

const dir = process.argv[2]; if (!dir) { console.error('usage: <finalDir> [--months a,b] [--apply]'); process.exit(2); }
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i >= 0 ? process.argv[i + 1] : d; };
const MONTHS = arg('months', '2026-09,2026-10,2026-11,2026-12').split(',');
const apply = process.argv.includes('--apply');
const OBJ = 'gs://arrow-sort-out.firebasestorage.app/admin/daily-working.json';
const TMP = '/tmp/daily-working.cur.json', OUTF = '/tmp/daily-working.next.json';

execFileSync('gcloud', ['storage', 'cp', OBJ, TMP], { stdio: 'ignore' });
const gen = execFileSync('gcloud', ['storage', 'objects', 'describe', OBJ, '--format=value(generation)']).toString().trim();
const ws = JSON.parse(readFileSync(TMP, 'utf8'));
if (!Array.isArray(ws.levels)) throw new Error('working set has no levels[]');

const incoming = {};
for (const m of MONTHS) { const j = JSON.parse(readFileSync(join(dir, m + '.json'), 'utf8')); for (const [date, b] of Object.entries(j)) incoming[date] = b; }

let replaced = 0, added = 0, untouched = 0;
const byId = new Map(ws.levels.map(l => [l.id, l]));
for (const [date, b] of Object.entries(incoming)) {
  const prev = byId.get(date) || {};
  // keep the day's own picture/caption (Take Me Out dailies carry image+title) — a rebuild must never drop them
  const next = { id: date, date, gridW: b.gridW, gridH: b.gridH, arrows: b.arrows, ...(prev.image ? { image: prev.image } : {}), ...(prev.title ? { title: prev.title } : {}) };
  if (byId.has(date)) { replaced++; byId.set(date, next); } else { added++; byId.set(date, next); }
}
for (const l of ws.levels) if (!incoming[l.id]) untouched++;
const levels = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
const next = { ...ws, levels, rev: (ws.rev || 0) + 1, updatedAt: Date.now(), updatedBy: 'zippro@gmail.com (build-daily-v2)' };

console.log(`working set rev ${ws.rev} (generation ${gen}), ${ws.levels.length} boards, last by ${ws.updatedBy}`);
console.log(`  replace ${replaced}   add ${added}   untouched ${untouched}   → rev ${next.rev}, ${levels.length} boards`);
writeFileSync(OUTF, JSON.stringify(next));
if (!apply) { console.log(`dry run — staged at ${OUTF}. Re-run with --apply to write.`); process.exit(0); }
execFileSync('gcloud', ['storage', 'cp', OUTF, OBJ, `--if-generation-match=${gen}`, '--content-type=application/json'], { stdio: 'inherit' });
console.log(`✓ wrote ${OBJ} as rev ${next.rev}. Next: dashboard → Publish → Daily pack (publishPack uploads daily/v${'{N+1}'} and flips daily_pack_base_url).`);
