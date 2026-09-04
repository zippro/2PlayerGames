// Resync the dashboard "Live Game" with the current campaign levels.
//
// The admin dashboard's **Live Game** tab loads a BUILT standalone bundle
// (arrowadmin/game/assets/index-*.js) whose levels are baked in at build time — separate from
// Thumbnails/Level-Editor, which read the live set. So it goes STALE after any level change until
// rebuilt. This does the whole chain in one command:
//   1. write the current dev-master levels (geometry + difficulty) into arrow-sort-out/src/lib
//   2. vite build the standalone game
//   3. verify the built bundle matches the current set, then rsync dist/ → the arrowadmin clone's
//      game/ and commit + push main (Vercel auto-redeploys the dashboard)
//
// Usage:
//   node scripts/sync-live-game.mjs            # sync + build + deploy + push
//   node scripts/sync-live-game.mjs --dry       # sync + build only (no deploy/push)
//
// NOTE: this only fixes the dashboard Live Game (a bundle). Real PLAYERS get levels over-the-air
// from Firebase — publish those separately with `firebase-publish.mjs --publish` / dashboard Publish.
import { existsSync, readdirSync, readFileSync } from 'fs';
import { execSync } from 'child_process';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { writeAABSource } from './lib/level-sources.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const STANDALONE = join(ROOT, '..', 'arrow-sort-out');
const REPO_DIR = process.env.ARROWADMIN_DIR || join(homedir(), 'arrowadmin');
const REPO_URL = 'https://github.com/zippro/arrowadmin.git';
const dry = process.argv.includes('--dry');

if (!existsSync(join(STANDALONE, 'package.json'))) {
  console.error('✗ standalone game not found at ' + STANDALONE + ' — cannot rebuild the Live Game.');
  process.exit(1);
}

// ── 1. sync src/lib from the dev master (geometry + per-level difficulty) ──
const m = await import('../lib/arrowLevels.js?t=' + Date.now());
const { LEVELS, getDifficulty } = m;
const levels = LEVELS.map((l) => {
  const o = { id: l.id, gridW: l.gridW, gridH: l.gridH, arrows: l.arrows.map((a) => ({ id: a.id, points: a.points.map((p) => [p[0], p[1]]) })) };
  const label = getDifficulty(l)?.label; if (label) o.difficulty = label;
  return o;
});
const r = await writeAABSource(levels, ROOT);
console.log(`1/3  synced standalone src/lib: ${r.count} levels (backup ${r.backup.split('/').pop()})`);

// ── 2. build ──
console.log('2/3  building standalone game (vite build)…');
execSync('npm run build', { cwd: STANDALONE, stdio: 'inherit' });

// verify the freshly built bundle actually contains the current geometry (sampled)
const distAssets = join(STANDALONE, 'dist', 'assets');
// The shipping bundle stores levels as one compact line each ("id;gridW;gridH;|arrow|…"),
// not as object literals, so both shapes have to be recognised — looking only for the
// literal made this abort on a perfectly good build.
function findLevelBundle(dir) {
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const c = readFileSync(join(dir, f), 'utf8');
    if ((c.match(/gridW:\d+/g) || []).length > 50) return { path: join(dir, f), compact: false };
    if ((c.match(/;\|a/g) || []).length > 50) return { path: join(dir, f), compact: true };
  }
  return null;
}
const found = findLevelBundle(distAssets);
if (!found) { console.error('✗ no level bundle found in dist (build failed?) — aborting.'); process.exit(1); }
const bundle = found.path;
const bsrc = readFileSync(bundle, 'utf8');
let mism = 0, sampled = 0;
for (let i = 0; i < levels.length; i += 29) {
  const l = levels[i]; sampled++;
  let mt;
  if (found.compact) {
    // The minifier turns the compact block into a TEMPLATE literal, so the separator ends
    // up as a real newline character rather than the two-character \n escape. Search for
    // the actual newline.
    let at = bsrc.indexOf('\n' + l.id + ';');
    // The very first level opens the block, so it has no newline in front of it.
    if (at < 0) { const b = bsrc.indexOf('`' + l.id + ';'); if (b >= 0) at = b; }
    const head = at < 0 ? null : bsrc.slice(at + 1, at + 1 + 24).split(';');
    mt = head && head.length >= 3 ? [null, head[1], head[2]] : null;
  } else {
    mt = bsrc.match(new RegExp('id:' + l.id + ',gridW:(\\d+),gridH:(\\d+)'));
  }
  if (!mt || +mt[1] !== l.gridW || +mt[2] !== l.gridH) mism++;
}
if (mism > 0) { console.error(`✗ ${mism}/${sampled} sampled levels mismatch in the built bundle — aborting deploy.`); process.exit(1); }
console.log(`     verified bundle ${bundle.split('/').pop()} matches the current ${levels.length}-set (${sampled} sampled).`);

if (dry) { console.log('\n--dry: built + verified, not deploying. dist/ is at ' + join(STANDALONE, 'dist')); process.exit(0); }

// ── 3. deploy: rsync dist → arrowadmin/game, commit + push ──
if (!existsSync(join(REPO_DIR, '.git'))) {
  console.log('cloning arrowadmin → ' + REPO_DIR);
  execSync(`git clone ${REPO_URL} "${REPO_DIR}"`, { stdio: 'inherit' });
}
try { execSync('git pull --ff-only', { cwd: REPO_DIR, stdio: 'inherit' }); } catch {}
execSync(`rsync -a --delete "${join(STANDALONE, 'dist')}/" "${join(REPO_DIR, 'game')}/"`, { stdio: 'inherit' });
try { execSync('git config user.email zippro@gmail.com', { cwd: REPO_DIR }); } catch {}   // Vercel deploy gate
const stat = execSync('git status --porcelain game', { cwd: REPO_DIR }).toString().trim();
if (!stat) { console.log('\n✓ Live Game already up to date — nothing to push.'); process.exit(0); }
execSync('git add game', { cwd: REPO_DIR, stdio: 'inherit' });
execSync(`git commit -m ${JSON.stringify('chore(game): resync Live Game bundle with current ' + levels.length + '-level set')}`, { cwd: REPO_DIR, stdio: 'inherit' });
execSync('git push origin HEAD:main', { cwd: REPO_DIR, stdio: 'inherit' });
console.log(`\n✓ Live Game resynced (${levels.length} levels) → pushed to zippro/arrowadmin (Vercel redeploys). Players still need a Firebase publish.`);
