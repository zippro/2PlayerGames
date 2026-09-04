// sync-all.mjs — make EVERY local copy of the levels match the CLOUD (the source of truth for what
// ships), so a new AAB always carries exactly what admins published: added levels, reserve swaps,
// difficulty changes — all of it.
//
//   node scripts/sync-all.mjs --dry    → pull cloud, show what WOULD change, write nothing (preview)
//   node scripts/sync-all.mjs          → back up everything, then write all local copies from cloud
//   node scripts/sync-all.mjs --force  → also allow shrinking (cloud has FEWER levels than a local copy)
//
// Writes (geometry → arrowLevels.js, labels → levelDifficulty.js, matching the current architecture):
//   • arrow-sort-out/src/lib/arrowLevels.js + levelDifficulty.js   (AAB bundle — what a fresh install ships)
//   • 2PlayerGames/lib/arrowLevels.js + levelDifficulty.js         (dev master)
//   • 2PlayerGames/public/level-editor-levels.json                 (dashboard local copy)
//
// SAFETY: timestamped backup of every target into backups/<ts>/ BEFORE any write; aborts if any cloud
// level isn't solvable + overlap-free; refuses to shrink without --force. Auth via the same env vars
// as firebase-publish (ARROW_ADMIN_EMAIL / ARROW_ADMIN_PASSWORD — never stored).
import { writeFileSync, readFileSync, mkdirSync, copyFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { serializeLevel, replaceLEVELS, difficultyFile, compactLevelsFile } from './lib/level-sources.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');                                  // 2PlayerGames
const STANDALONE = join(ROOT, '..', 'arrow-sort-out');               // ship target
const dry = process.argv.includes('--dry');
const force = process.argv.includes('--force');

const API_KEY = 'AIzaSyBorPk7THGhwyEkMfAO4kiNuL4ESx0CgC0';
const FN = (n) => `https://us-central1-arrow-sort-out.cloudfunctions.net/${n}`;
// --from-file <path> reads the working set from a local JSON instead of the callable.
// The same file is one `gcloud storage cp` away for anyone with owner access:
//   gcloud storage cp gs://arrow-sort-out.firebasestorage.app/admin/levels-working.json ws.json
//   node scripts/sync-all.mjs --from-file ws.json
// Everything after this point is identical either way — same validation, same shrink
// guard, same backups — so this is only a route around the sign-in, not around the checks.
const fromFileIdx = process.argv.indexOf('--from-file');
const FROM_FILE = fromFileIdx > -1 ? process.argv[fromFileIdx + 1] : null;

const email = process.env.ARROW_ADMIN_EMAIL, password = process.env.ARROW_ADMIN_PASSWORD;
if (!FROM_FILE && (!email || !password)) {
  console.log('⚠ Set admin credentials first (never stored):');
  console.log("    export ARROW_ADMIN_EMAIL='zippro@gmail.com'");
  console.log("    export ARROW_ADMIN_PASSWORD='your-admin-password'");
  console.log('    node scripts/sync-all.mjs --dry   # preview');
  console.log('  …or read a downloaded working set directly:');
  console.log('    node scripts/sync-all.mjs --from-file ws.json');
  process.exit(0);
}

// ── game-rule validators (imported from the real source) ──
const { solve, getArrowCells } = await import('../lib/arrowLevels.js?t=' + Date.now());
const { encodeLevelLine } = await import(join(STANDALONE, 'src', 'lib', 'levelCodec.js'));
function levelOK(l) {
  if (!l || !Array.isArray(l.arrows) || !l.arrows.length) return 'no arrows';
  for (const a of l.arrows) for (const p of a.points) if (p[0] < 0 || p[1] < 0 || p[0] >= l.gridW || p[1] >= l.gridH) return 'out of bounds';
  const seen = new Set(); for (const a of l.arrows) for (const c of getArrowCells(a)) { if (seen.has(c)) return 'overlap'; seen.add(c); }
  const order = solve(l.arrows, l.gridW, l.gridH);
  if (!order || order.length !== l.arrows.length) return 'unsolvable';
  return null;
}

// ── auth + cloud pull ──
async function signIn() {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
  const d = await r.json(); if (!r.ok || !d.idToken) throw new Error('sign-in failed: ' + (d.error?.message || r.status));
  return d.idToken;
}
async function call(name, data, token) {
  const r = await fetch(FN(name), { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify({ data }) });
  const d = await r.json().catch(() => ({})); if (!r.ok || d.error) throw new Error(`${name}: ` + (d.error?.message || r.status));
  return d.result;
}

// Counts either shape: the object literal, or the compact one-line-per-level block whose
// lines start with `<id>;<gridW>;<gridH>`.
const countIds = (path) => {
  try {
    const src = readFileSync(path, 'utf8');
    const lit = (src.match(/\{\s*id:\s*\d+\s*,\s*gridW:/g) || []).length;
    if (lit) return lit;
    const m = src.match(/const LEVEL_LINES = "((?:[^"\\]|\\.)*)"/);
    if (!m) return 0;
    return (m[1].match(/\\n/g) || []).length + 1;
  } catch { return 0; }
};

try {
  let cloud;
  if (FROM_FILE) {
    console.log(`Reading working set from ${FROM_FILE}…`);
    const raw = JSON.parse(readFileSync(FROM_FILE, 'utf8'));
    cloud = Array.isArray(raw) ? raw : (raw.levels || []);
    if (raw && raw.rev != null) console.log(`  file says rev ${raw.rev}`);
  } else {
    console.log('Signing in…');
    const token = await signIn();
    const res = await call('getLevelSet', {}, token);
    cloud = (res && res.levels) || [];
  }
  if (!cloud.length) throw new Error('cloud working set is empty — aborting (nothing to sync)');
  cloud.sort((a, b) => a.id - b.id);
  console.log(`☁️  Cloud working set: ${cloud.length} levels (ids ${cloud[0].id}–${cloud[cloud.length - 1].id}).`);

  // validate EVERY cloud level before we let it touch the ship sources
  const bad = []; for (const l of cloud) { const why = levelOK(l); if (why) bad.push(`L${l.id}: ${why}`); }
  if (bad.length) { console.error(`✗ ${bad.length} cloud levels are invalid — NOT syncing:\n  ${bad.slice(0, 10).join('\n  ')}`); process.exit(1); }
  const diffCount = cloud.filter((l) => l.difficulty).length;
  console.log(`✓ all ${cloud.length} cloud levels solvable + overlap-free. (${diffCount} carry a difficulty label)`);

  const targets = [
    // The shipping copy gets the compact form (boot cost); the dev master keeps the
    // literal, which a dozen scripts in scripts/ read by regex.
    { name: 'standalone arrowLevels.js', path: join(STANDALONE, 'src', 'lib', 'arrowLevels.js'), kind: 'compact' },
    { name: 'standalone levelDifficulty.js', path: join(STANDALONE, 'src', 'lib', 'levelDifficulty.js'), kind: 'diff' },
    { name: 'dev arrowLevels.js', path: join(ROOT, 'lib', 'arrowLevels.js'), kind: 'levels' },
    { name: 'dev levelDifficulty.js', path: join(ROOT, 'lib', 'levelDifficulty.js'), kind: 'diff' },
    { name: 'dashboard JSON', path: join(ROOT, 'public', 'level-editor-levels.json'), kind: 'json' },
  ];

  // shrink guard
  for (const t of targets) { if (t.kind === 'levels' || t.kind === 'compact') { const cur = countIds(t.path); if (cur > cloud.length && !force) { console.error(`✗ ${t.name} has ${cur} levels but cloud has ${cloud.length} — this would DELETE ${cur - cloud.length}. Re-run with --force if intended.`); process.exit(1); } } }

  if (dry) {
    console.log('\n--dry preview (no writes):');
    for (const t of targets) console.log(`  would write ${t.name}  (current ${t.kind === 'levels' ? countIds(t.path) + ' levels' : 'n/a'} → ${cloud.length})`);
    process.exit(0);
  }

  // ── backup everything first (insurance) ──
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const bdir = join(ROOT, 'backups', ts); mkdirSync(bdir, { recursive: true });
  for (const t of targets) if (existsSync(t.path)) copyFileSync(t.path, join(bdir, t.name.replace(/[ /]/g, '_')));
  console.log(`\n💾 backed up current files → backups/${ts}/`);

  // ── write ──
  for (const t of targets) {
    if (t.kind === 'compact') writeFileSync(t.path, compactLevelsFile(t.path, cloud, encodeLevelLine));
    else if (t.kind === 'levels') writeFileSync(t.path, replaceLEVELS(t.path, cloud));
    else if (t.kind === 'diff') writeFileSync(t.path, difficultyFile(cloud));
    // Compact, not pretty-printed: at 4000 dense levels the 2-space indent turned a
    // 14 MB file into 126 MB, which is a file nobody can commit or serve.
    else writeFileSync(t.path, JSON.stringify(cloud));
    console.log(`  ✓ ${t.name}`);
  }

  // ── verify consistency ──
  const counts = targets.filter((t) => t.kind === 'levels' || t.kind === 'compact').map((t) => countIds(t.path));
  const ok = counts.every((c) => c === cloud.length);
  console.log(`\n${ok ? '✅' : '❌'} verify: all level sources = ${cloud.length} levels  ${ok ? '(consistent)' : '(MISMATCH: ' + counts.join(',') + ')'}`);
  console.log('Next: rebuild the AAB (it now bundles the cloud levels), and `node scripts/push-levels.mjs` to refresh the dashboard.');
  if (!ok) process.exit(1);
} catch (e) { console.error('✗ ' + e.message); process.exit(1); }
