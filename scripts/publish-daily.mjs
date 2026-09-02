// Publish DAILY-challenge levels over the air — the daily counterpart to firebase-publish.mjs.
//
// ┌──────────────────────────────────────────────────────────────────────────────────────────┐
// │ ⚠ THIS ROUTE IS DEAD (verified 2026-09-01). Firebase Hosting's live release is 2026-06-22; │
// │ the files this script staged on 2026-07-04 were never deployed and /daily/*.json 404s.   │
// │ The route players ACTUALLY use is publishPack({type:'daily'}) — dashboard → Publish →    │
// │ Daily pack — which reads the Level Editor's cloud working set (admin/daily-working.json), │
// │ uploads to the Storage bucket as daily/v{N}/, and flips daily_pack_base_url + version.    │
// │ To ship rebuilt boards: scripts/_daily-push-working.mjs --apply, then press that button.   │
// └──────────────────────────────────────────────────────────────────────────────────────────┘
// Daily boards live in public/daily/<YYYY-MM>.json (date-keyed). The game already prefers an OTA
// copy: lib/dailyChallenges.js fetches `${daily_pack_base_url}/<month>.json` first, then falls back
// to the bundled /daily/ copy. So shipping changed daily boards to players is just:
//   1. host the month files on Firebase Hosting (arrow-sort-out.web.app/daily/)
//   2. point the daily_pack_base_url Remote Config key at them
// No app build, no Cloud-Function change, no game change. Players adopt on next launch (then cached).
//
// Usage:
//   node scripts/publish-daily.mjs --dry        # validate + stage only (no deploy, no RC change)
//   node scripts/publish-daily.mjs              # validate + stage + deploy hosting + flip RC → LIVE
//   node scripts/publish-daily.mjs --month 2026-06 [2026-07 …]   # only those months (default: all)
//
// Auth:
//   • Hosting deploy uses your existing `firebase login` (firebase-tools) — `firebase` on PATH,
//     else `npx firebase-tools`.
//   • The Remote Config flip signs in with an admin email/password (same as firebase-publish.mjs;
//     never written to disk):
//       export ARROW_ADMIN_EMAIL='zippro@gmail.com'
//       export ARROW_ADMIN_PASSWORD='…'
//
// NOTE — OTA updates BOARDS for dates the app already knows (bundled DAILY_DATES index). Adding
// brand-new dates still needs a rebuild (the index ships in the bundle). Changing existing days is
// fully OTA. The bundled /daily/ copy stays the offline fallback — this also mirrors the files into
// the standalone so a fresh build matches; rebuild the AAB/Live Game to ship that baseline too.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'fs';
import { execSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');                       // 2PlayerGames (dev master — canonical daily)
const STANDALONE = join(ROOT, '..', 'arrow-sort-out');    // Vite game + Firebase hosting (ota-host)
const SRC_DIR = join(ROOT, 'public', 'daily');
const OTA_DIR = join(STANDALONE, 'ota-host', 'daily');    // firebase.json hosting.public = ota-host
const BUNDLE_DIR = join(STANDALONE, 'public', 'daily');   // offline fallback baked into the bundle
const PROJECT = 'arrow-sort-out';
const BASE_URL = process.env.ARROW_DAILY_BASE || `https://${PROJECT}.web.app/daily`;

const API_KEY = 'AIzaSyBorPk7THGhwyEkMfAO4kiNuL4ESx0CgC0'; // public web API key (from firebase-init.js)
const REGION = 'us-central1';
const FN = (name) => `https://${REGION}-${PROJECT}.cloudfunctions.net/${name}`;

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const onlyMonths = (() => {
  const i = argv.indexOf('--month');
  if (i === -1) return null;
  const ms = argv.slice(i + 1).filter((a) => /^\d{4}-\d{2}$/.test(a));
  return ms.length ? ms : null;
})();

// ── 1. collect + validate month files (geometry only — daily boards are huge; the generator
//        already guarantees solvability, same policy as the Level Editor's daily Save) ──
if (!existsSync(SRC_DIR)) { console.error('✗ no daily folder at ' + SRC_DIR); process.exit(1); }
let files = readdirSync(SRC_DIR).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort();
if (onlyMonths) files = files.filter((f) => onlyMonths.includes(f.replace('.json', '')));
if (!files.length) { console.error('✗ no matching daily month files in ' + SRC_DIR); process.exit(1); }

function validateMonth(month, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${month}: not a date-keyed object`);
  const dates = Object.keys(data);
  if (!dates.length) throw new Error(`${month}: no days`);
  for (const d of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`${month}: bad date key "${d}"`);
    const l = data[d];
    if (!l || !Number.isInteger(l.gridW) || !Number.isInteger(l.gridH) || l.gridW < 1 || l.gridH < 1) throw new Error(`${d}: bad grid`);
    if (!Array.isArray(l.arrows) || !l.arrows.length) throw new Error(`${d}: no arrows`);
    for (const a of l.arrows) {
      if (!a || typeof a.id !== 'string' || !Array.isArray(a.points) || a.points.length < 2) throw new Error(`${d}: bad arrow`);
      for (const p of a.points) {
        if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1])) throw new Error(`${d}: bad point`);
        if (p[0] < 0 || p[0] >= l.gridW || p[1] < 0 || p[1] >= l.gridH) throw new Error(`${d}: point out of bounds`);
      }
    }
  }
  return dates.length;
}

let totalDays = 0;
const months = [];
for (const f of files) {
  const month = f.replace('.json', '');
  let data;
  try { data = JSON.parse(readFileSync(join(SRC_DIR, f), 'utf8')); }
  catch (e) { console.error(`✗ ${f}: invalid JSON — ${e.message}`); process.exit(1); }
  let days;
  try { days = validateMonth(month, data); }
  catch (e) { console.error('✗ ' + e.message); process.exit(1); }
  totalDays += days;
  months.push({ month, file: f, days });
}
console.log(`1/4  validated ${months.length} month(s), ${totalDays} days:`);
for (const m of months) console.log(`       ${m.month}  ${m.days} days`);

// ── 2. stage → ota-host/daily/ (hosting) + mirror → standalone public/daily/ (offline fallback) ──
mkdirSync(OTA_DIR, { recursive: true });
mkdirSync(BUNDLE_DIR, { recursive: true });
for (const m of months) {
  copyFileSync(join(SRC_DIR, m.file), join(OTA_DIR, m.file));
  copyFileSync(join(SRC_DIR, m.file), join(BUNDLE_DIR, m.file));
}
console.log(`2/4  staged ${months.length} file(s) → ota-host/daily/  (+ mirrored to standalone public/daily/)`);

if (dry) {
  console.log('\n--dry: validated + staged only. Nothing deployed, Remote Config unchanged.');
  console.log('     Re-run without --dry to deploy hosting and point players at ' + BASE_URL + '.');
  process.exit(0);
}

// ── 3. deploy Firebase Hosting (serves ota-host/) ──
function firebaseCmd() {
  try { execSync('firebase --version', { stdio: 'ignore' }); return 'firebase'; }
  catch { return 'npx --yes firebase-tools'; }
}
const fb = firebaseCmd();
console.log(`3/4  deploying Firebase Hosting via "${fb}" (this serves arrow-sort-out.web.app/daily/)…`);
try {
  execSync(`${fb} deploy --only hosting --project ${PROJECT} --non-interactive`, { cwd: STANDALONE, stdio: 'inherit' });
} catch (e) {
  console.error('\n✗ Hosting deploy failed. Make sure firebase-tools is installed and you are logged in:');
  console.error('    npm i -g firebase-tools && firebase login');
  console.error('  The month files are already staged in ota-host/daily/ — re-run to retry the deploy.');
  process.exit(1);
}

// ── 4. point daily_pack_base_url at the hosted files (Remote Config, via setLiveopsValues) ──
const email = process.env.ARROW_ADMIN_EMAIL;
const password = process.env.ARROW_ADMIN_PASSWORD;
if (!email || !password) {
  console.log('\n4/4  ⚠ Hosting deployed, but ARROW_ADMIN_EMAIL / ARROW_ADMIN_PASSWORD are not set, so the');
  console.log('     daily_pack_base_url Remote Config key was NOT flipped — players still use the bundled copy.');
  console.log('     Finish going live with:');
  console.log("       export ARROW_ADMIN_EMAIL='zippro@gmail.com'");
  console.log("       export ARROW_ADMIN_PASSWORD='your-admin-password'");
  console.log('       node scripts/publish-daily.mjs            # re-run (re-deploy is a no-op) to flip the key');
  console.log('     …or set daily_pack_base_url = ' + BASE_URL + ' in the dashboard Values screen.');
  process.exit(0);
}

async function signIn() {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const d = await r.json();
  if (!r.ok || !d.idToken) throw new Error('sign-in failed: ' + (d.error?.message || r.status));
  return d.idToken;
}
async function call(name, data, idToken) {
  const r = await fetch(FN(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ data }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(`${name}: ` + (d.error?.message || JSON.stringify(d.error) || r.status));
  return d.result;
}

try {
  const token = await signIn();
  const res = await call('setLiveopsValues', { values: { daily_pack_base_url: { value: BASE_URL, valueType: 'STRING' } } }, token);
  if (res && Array.isArray(res.skipped) && res.skipped.includes('daily_pack_base_url')) {
    throw new Error('daily_pack_base_url was refused by setLiveopsValues (protected key?)');
  }
  console.log(`4/4  🚀 daily_pack_base_url → ${BASE_URL}  (Remote Config published)`);
  console.log(`\n✓ Daily LIVE: ${totalDays} days across ${months.length} month(s). Players fetch the new boards on`);
  console.log('  next launch, then cache them (offline-safe). Brand-new dates still need an app rebuild (index).');
} catch (e) {
  console.error('\n✗ Hosting deployed, but the Remote Config flip failed: ' + e.message);
  console.error('  Set daily_pack_base_url = ' + BASE_URL + ' in the dashboard Values screen to finish.');
  process.exit(1);
}
