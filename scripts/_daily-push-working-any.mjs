// Seed / update the daily EDITOR WORKING SET for any of the three arrow-family games.
//
// publishPack({type:'daily'}) reads admin/daily-working.json from the game's own Storage bucket and
// refuses when it is empty ("No saved daily edits to publish"). Arrow's set already existed; Take Me
// Out and Worm Maze have never had one, so their first publish needs it seeded from the month files.
//
// Seeds from ALL months present in the repo's public/daily, not just the rebuilt ones, so the pack
// the button ships is complete rather than a partial that silently falls back to the bundled copy.
//
// Usage: node scripts/_daily-push-working-any.mjs <arrow|takemeout|wormmaze> <dailyDir> [--apply]
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'fs';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { GAMES } from './_admin-call-any.mjs';

const [game, dir] = process.argv.slice(2);
const apply = process.argv.includes('--apply');
if (!game || !dir || !GAMES[game]) { console.error('usage: <arrow|takemeout|wormmaze> <dailyDir> [--apply]'); process.exit(2); }
const OBJ = `gs://${GAMES[game].bucket}/admin/daily-working.json`;
const CUR = `/tmp/dw-${game}.cur.json`, NEXT = `/tmp/dw-${game}.next.json`;

let ws = { rev: 0, levels: [] }, gen = null;
try {
  execFileSync('gcloud', ['storage', 'cp', OBJ, CUR], { stdio: 'ignore' });
  gen = execFileSync('gcloud', ['storage', 'objects', 'describe', OBJ, '--format=value(generation)']).toString().trim();
  ws = JSON.parse(readFileSync(CUR, 'utf8'));
  console.log(`existing working set: rev ${ws.rev}, ${(ws.levels || []).length} boards, generation ${gen}`);
} catch { console.log('no working set yet — seeding a new one'); }

const months = readdirSync(dir).filter(f => /^\d{4}-\d{2}\.json$/.test(f)).sort();
const byId = new Map((ws.levels || []).map(l => [l.id, l]));
let replaced = 0, added = 0;
for (const f of months) {
  const j = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  for (const [date, b] of Object.entries(j)) {
    if (byId.has(date)) replaced++; else added++;
    const prev = byId.get(date) || {};
    // keep the day's own picture/caption (Take Me Out dailies carry image+title) — a rebuild must never drop them
    byId.set(date, { id: date, date, gridW: b.gridW, gridH: b.gridH, arrows: b.arrows, ...(prev.image ? { image: prev.image } : {}), ...(prev.title ? { title: prev.title } : {}) });
  }
}
const levels = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
// Guard the two things the server's validateDaily rejects, before spending a round trip on it.
const ids = new Set(); for (const l of levels) { if (ids.has(l.id)) throw new Error('duplicate date ' + l.id); ids.add(l.id); }
for (const l of levels) { const seen = new Set(); for (const a of l.arrows) { if (seen.has(a.id)) throw new Error(`duplicate arrow id ${a.id} on ${l.id}`); seen.add(a.id); } }
const next = { ...ws, levels, rev: (ws.rev || 0) + 1, updatedAt: Date.now(), updatedBy: 'zippro@gmail.com (daily rebuild)' };
console.log(`  months ${months.length}  replace ${replaced}  add ${added}  → rev ${next.rev}, ${levels.length} boards`);
writeFileSync(NEXT, JSON.stringify(next));
if (!apply) { console.log(`dry run — staged at ${NEXT}. Re-run with --apply.`); process.exit(0); }
const args = ['storage', 'cp', NEXT, OBJ, '--content-type=application/json'];
if (gen) args.push(`--if-generation-match=${gen}`);   // only when replacing: guards a concurrent edit
execFileSync('gcloud', args, { stdio: 'inherit' });
console.log(`✓ wrote ${OBJ} as rev ${next.rev}`);
