// Publish the campaign working set to PLAYERS: publishPack({type:'levels', version, pack}).
// The callable validates every level server-side (shape, solvable, unique ids, no self-block),
// uploads levels/v{N}.json gzipped and flips Remote Config. Same call the dashboard's Publish makes.
//   node scripts/_publish-levels-ota.mjs <working-set.json> <version>
import { readFileSync } from 'fs';
import { call } from './_admin-call-any.mjs';
const [wsPath, verArg] = process.argv.slice(2);
const ws = JSON.parse(readFileSync(wsPath, 'utf8'));
const levels = ws.levels.map(l => ({ id: l.id, gridW: l.gridW, gridH: l.gridH, arrows: l.arrows, ...(l.difficulty ? { difficulty: l.difficulty } : {}) }));
const version = parseInt(verArg, 10);
console.log(`publishPack levels v${version}: ${levels.length} seviye, gövde ${(JSON.stringify(levels).length / 1048576).toFixed(1)} MB`);
const t0 = Date.now();
const res = await call('arrow', 'publishPack', { type: 'levels', version, pack: { levels } });
console.log(`HTTP ${res.status} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
console.log(typeof res.body === 'string' ? res.body.slice(0, 800) : JSON.stringify(res.body, null, 1));
process.exit(res.ok ? 0 : 1);
