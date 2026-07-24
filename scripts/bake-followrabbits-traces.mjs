// ─────────────────────────────────────────────────────────────────────────────
// FOLLOW RABBITS CAMPAIGN TRACE BAKE — node scripts/bake-followrabbits-traces.mjs
//
// Solves every campaign level with a generous budget and writes the winning
// step traces to arrowadmin/admin/followrabbits-data/campaign-traces.json:
//   { "2": { steps: [[pitId,row,col],...], collections } , ... }
// The Playable Studio uses a baked trace as the ad's auto-play/hint script and
// as the "ad-ready" proof (same role as Bus Sort's campaign verdicts). Levels
// with no entry are proof-pending — the studio solves them on pick.
// Incremental: existing entries are kept; only missing levels are attempted.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { createRequire } from 'module';

const HOME = homedir();
const DATA = join(HOME, 'arrowadmin', 'admin', 'followrabbits-data');
const OUT = join(DATA, 'campaign-traces.json');
const require = createRequire(import.meta.url);
const S = require(join(HOME, 'arrowadmin', 'admin', 'followrabbits-sim.js'));

const camp = JSON.parse(readFileSync(join(DATA, 'campaign.json'), 'utf8'));
const traces = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};

const GREEDY_ATTEMPTS = +process.argv[2] || 12;
const BUDGET_MS = +process.argv[3] || 25000;

let solved = 0, failed = [], had = 0;
for (const entry of camp.levels) {
  if (traces[entry.level]) { had++; continue; }
  const { level, ...dto } = entry;
  const L = S.fromDto(dto);
  const t0 = Date.now();
  const r = S.canFinish(L, GREEDY_ATTEMPTS, BUDGET_MS);
  if (r && r.finished) {
    traces[entry.level] = { steps: r.trace.map((s) => [s.pit, s.anchor[0], s.anchor[1]]), collections: r.collections };
    solved++;
    console.log(`L${entry.level} ✓ ${r.trace.length} steps ${((Date.now() - t0) / 1000).toFixed(1)}s${r.viaBeam ? ' (beam)' : ''}`);
  } else {
    failed.push(entry.level);
    console.log(`L${entry.level} ✗ ${r ? r.collections : 0} collected ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
  // write incrementally so an interrupted bake keeps its progress
  if ((solved + failed.length) % 10 === 0) writeFileSync(OUT, JSON.stringify(traces));
}
writeFileSync(OUT, JSON.stringify(traces));
console.log(`\n=== baked ${Object.keys(traces).length}/${camp.levels.length} (${had} existing, +${solved} new) — ${failed.length} unproven`);
if (failed.length) console.log('unproven:', failed.join(','));
