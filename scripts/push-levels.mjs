// Publish campaign levels to the admin dashboard.
//
// Bakes each level's difficulty label (from getDifficulty → per-block map in
// lib/levelDifficulty.js) into level-editor-levels.json, writes it locally
// (public/) and into the arrowadmin repo clone, then commits + pushes to `main`.
// The dashboard (zippro/arrowadmin, Vercel) reads that JSON, so a push makes the
// new levels + difficulty show up live.
//
// Usage:
//   node scripts/push-levels.mjs           # bake + push
//   node scripts/push-levels.mjs --dry      # bake + write local only, no git
//
// Override the clone location with ARROWADMIN_DIR=/path node scripts/push-levels.mjs
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { execSync } from 'child_process';
import { homedir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const dry = process.argv.includes('--dry');
const REPO_URL = 'https://github.com/zippro/arrowadmin.git';
const REPO_DIR = process.env.ARROWADMIN_DIR || join(homedir(), 'arrowadmin');
const JSON_NAME = 'level-editor-levels.json';

// ── 1. Load levels + difficulty, bake the label into each level ──
const m = await import('../lib/arrowLevels.js?t=' + Date.now());
const { LEVELS, getDifficulty } = m;
const baked = LEVELS.map((l) => {
  const o = {
    id: l.id,
    gridW: l.gridW,
    gridH: l.gridH,
    arrows: l.arrows.map((a) => ({ id: a.id, points: a.points.map((p) => [p[0], p[1]]) })),
  };
  const label = getDifficulty(l)?.label;
  if (label) o.difficulty = label;
  return o;
});
const json = JSON.stringify(baked, null, 2);

const dist = {};
for (const l of baked) dist[l.difficulty] = (dist[l.difficulty] || 0) + 1;
console.log(`Baked ${baked.length} levels (ids ${baked[0].id}–${baked[baked.length - 1].id}).`);
console.log('difficulty distribution:', dist);

// ── 2. Write the local copy (used by the in-repo editor) ──
writeFileSync(join(ROOT, 'public', JSON_NAME), json);
console.log(`Wrote public/${JSON_NAME}`);

if (dry) {
  console.log('\n--dry: not cloning/pushing.');
  process.exit(0);
}

// ── 3. Ensure the arrowadmin clone, sync it, drop in the JSON ──
if (!existsSync(join(REPO_DIR, '.git'))) {
  console.log(`\nCloning ${REPO_URL} → ${REPO_DIR}`);
  mkdirSync(dirname(REPO_DIR), { recursive: true });
  execSync(`git clone ${REPO_URL} "${REPO_DIR}"`, { stdio: 'inherit' });
} else {
  console.log(`\nUsing existing clone ${REPO_DIR}`);
  try { execSync('git pull --ff-only', { cwd: REPO_DIR, stdio: 'inherit' }); } catch {}
}
writeFileSync(join(REPO_DIR, JSON_NAME), json);

// ── 4. Commit + push ──
const stat = execSync('git status --porcelain ' + JSON_NAME, { cwd: REPO_DIR }).toString().trim();
if (!stat) {
  console.log('\n✓ arrowadmin already up to date — nothing to push.');
  process.exit(0);
}
execSync('git add ' + JSON_NAME, { cwd: REPO_DIR, stdio: 'inherit' });
const msg = `levels: ${baked.length} campaign levels + per-block difficulty`;
execSync(`git commit -m ${JSON.stringify(msg)}`, { cwd: REPO_DIR, stdio: 'inherit' });
execSync('git push origin HEAD:main', { cwd: REPO_DIR, stdio: 'inherit' });
console.log(`\n✓ pushed ${baked.length} levels to zippro/arrowadmin (Vercel will redeploy the dashboard).`);

// ── 5. Also save to the Firebase cloud the GAME reads (when admin creds are present) ──
// Pass --publish through to go live (OTA); default just saves the cloud working set.
if (process.env.ARROW_ADMIN_EMAIL && process.env.ARROW_ADMIN_PASSWORD) {
  console.log('\nFirebase credentials detected → saving to the cloud the game reads…');
  const fwd = process.argv.includes('--publish') ? ' --publish' : '';
  execSync(`node ${join(__dirname, 'firebase-publish.mjs')}${fwd}`, { cwd: ROOT, stdio: 'inherit' });
} else {
  console.log('\nℹ Set ARROW_ADMIN_EMAIL / ARROW_ADMIN_PASSWORD to also save to Firebase (the cloud the game reads).');
  console.log('  Or run: node scripts/firebase-publish.mjs [--publish]');
}

// ── 6. Resync the dashboard "Live Game" bundle (built from these levels) so it can't go stale ──
// The Live Game is a separate built bundle; rebuild + redeploy it unless --no-game is passed.
if (!process.argv.includes('--no-game')) {
  try {
    console.log('\nResyncing the dashboard Live Game bundle…');
    execSync(`node ${join(__dirname, 'sync-live-game.mjs')}`, { cwd: ROOT, stdio: 'inherit' });
  } catch (e) {
    console.log('⚠ Live Game resync failed (levels still pushed): ' + (e.message || e));
    console.log('  Re-run it alone: node scripts/sync-live-game.mjs');
  }
} else {
  console.log('\nℹ Skipped Live Game rebuild (--no-game). Run it later: node scripts/sync-live-game.mjs');
}
