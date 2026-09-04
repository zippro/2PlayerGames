// ─────────────────────────────────────────────────────────────────────────────
// ONE-COMMAND LIVE-OPS BACKEND SETUP  —  node scripts/setup-liveops-backend.mjs <game>
//
// The "why is this hard every time" fix. Wiring a game's admin Publish button to its
// Firebase project is the SAME 7 fiddly steps every launch, and missing one leaves the
// panel dead (stub config → no auth; internal functions → red ✗ INTERNAL; unpublished RC
// → empty values). This script does all of it, idempotently, from the central registry.
//
// Steps (each safe to re-run):
//   1. Ensure a WEB app exists on the project; read its SDK config + the Android app id.
//   2. Enable the required Google APIs (identitytoolkit, remoteconfig, functions, run…).
//   3. Enable the Email/Password auth provider (super-admin self-creates on first sign-in).
//   4. npm install + firebase deploy --only functions  (retries once past the 409 bucket race).
//   5. Grant allUsers roles/run.invoker on every function's Cloud Run service — the callable
//      "INTERNAL" fix (Firebase enforces admin auth INSIDE the call, so public invoke is safe).
//   6. Write the web config into arrowadmin/admin/<slug>-firebase.js and the real Android app
//      id into <slug>-values.html's APP_IDS.
//   7. Verify: an unauth call to setliveopsvalues must return the app-level "Sign in required"
//      (reachable), not an IAM block.
//
// PREREQUISITE (manual, one time, billing): the project must be on the Blaze plan — Cloud
// Functions require it. If step 4 fails to enable the functions API, upgrade to Blaze in the
// Firebase console and re-run. Everything else this script handles.
//
//   node scripts/setup-liveops-backend.mjs takemeout
//   node scripts/setup-liveops-backend.mjs jigdrop --project some-override   (registry is default)
// ─────────────────────────────────────────────────────────────────────────────
import { execSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { GAMES, game } from '../games.mjs';

const HOME = homedir();
const REGION = 'us-central1';
const ADMIN = join(HOME, 'arrowadmin', 'admin');
const argv = process.argv.slice(2);
const key = argv.find((a) => !a.startsWith('--'));
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };

const g = game(key);
if (!g) { console.error(`✗ Unknown game "${key}". Known: ${GAMES.map((x) => x.key).join(', ')}`); process.exit(1); }
const PROJECT = arg('project', g.firebaseProject);
const DIR = join(HOME, g.dir);
const SLUG = g.adminSlug;

const sh = (cmd, opts = {}) => execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });
const shOk = (cmd, opts) => { try { return { ok: true, out: sh(cmd, opts) }; } catch (e) { return { ok: false, out: (e.stdout || '') + (e.stderr || '') + (e.message || '') }; } };
const fb = (rest) => `npx -y firebase-tools ${rest} --project ${PROJECT}`;
const step = (n, t) => console.log(`\n\x1b[1m[${n}] ${t}\x1b[0m`);

console.log(`\x1b[1m▶ Live-ops backend setup — ${g.name} (${PROJECT})\x1b[0m`);

// ── 1. Web app + configs ────────────────────────────────────────────────────
step(1, 'Web app + SDK config');
let apps = shOk(fb('apps:list')).out;
if (!/WEB/.test(apps)) {
  console.log('  no WEB app → creating…');
  shOk(fb(`apps:create WEB "${g.name} Admin"`));
  apps = shOk(fb('apps:list')).out;
}
const sdk = shOk(fb('apps:sdkconfig WEB')).out;
const grab = (k) => (sdk.match(new RegExp(`"${k}":\\s*"([^"]+)"`)) || [])[1] || '';
const cfg = { apiKey: grab('apiKey'), authDomain: grab('authDomain'), projectId: grab('projectId'), storageBucket: grab('storageBucket'), messagingSenderId: grab('messagingSenderId'), appId: grab('appId') };
const androidAppId = (apps.match(/(1:\d+:android:[a-f0-9]+)/) || [])[1] || '';
const iosAppId = (apps.match(/(1:\d+:ios:[a-f0-9]+)/) || [])[1] || '';
if (!cfg.apiKey) { console.error('  ✗ could not read web config — is firebase-tools logged in? (npx firebase-tools login)'); process.exit(1); }
console.log(`  web appId ${cfg.appId}\n  android ${androidAppId || '(none)'}  ios ${iosAppId || '(none — Android-first)'}`);

// ── 2. Enable APIs ────────────────────────────────────────────────────────────
step(2, 'Enable Google APIs');
const apis = 'identitytoolkit.googleapis.com firebaseremoteconfig.googleapis.com cloudfunctions.googleapis.com cloudbuild.googleapis.com run.googleapis.com artifactregistry.googleapis.com';
const en = shOk(`gcloud services enable ${apis} --project ${PROJECT}`);
console.log(en.ok ? '  ✓ enabled (or already on)' : '  ⚠ ' + en.out.split('\n').slice(-3).join(' '));

// ── 3. Email/Password auth ──────────────────────────────────────────────────
step(3, 'Enable Email/Password auth');
const tok = shOk('gcloud auth print-access-token').out.trim();
const authRes = shOk(`curl -s -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config?updateMask=signIn.email.enabled,signIn.email.passwordRequired" -H "Authorization: Bearer ${tok}" -H "x-goog-user-project: ${PROJECT}" -H "Content-Type: application/json" -d '{"signIn":{"email":{"enabled":true,"passwordRequired":true}}}'`).out;
console.log(/"enabled":\s*true/.test(authRes) ? '  ✓ email/password ON' : '  ⚠ ' + authRes.slice(0, 160));

// ── 4. Deploy functions ──────────────────────────────────────────────────────
step(4, 'Deploy Cloud Functions');
const fnDir = join(DIR, 'functions');
// PATCH clone-leftover app ids in functions/index.js FIRST — a foreign/placeholder app id in
// PLATFORM_CONDITIONS/APP_IDS makes Remote Config REJECT every Values publish with
// CONDITION_ATOMS_FAIL_VALIDATION (silent — the button "works" but nothing saves). Rewrite every
// android/ios app-id literal to THIS project's real ids before deploying.
const idxFile = join(fnDir, 'index.js');
if (androidAppId && existsSync(idxFile)) {
  let src = readFileSync(idxFile, 'utf8'); const before = src;
  src = src.replace(/1:\d+:android:[a-f0-9]+/g, androidAppId);
  if (iosAppId) src = src.replace(/1:\d+:ios:[a-f0-9]+/g, iosAppId);
  // also fix the Admin SDK storageBucket — a clone-leftover bucket name makes EVERY cloud save
  // (levels/pools/dailies/publish) fail ("cloud saving failed") because the bucket doesn't exist.
  src = src.replace(/storageBucket:\s*'[^']*firebasestorage\.app'/g, `storageBucket: '${PROJECT}.firebasestorage.app'`);
  if (src !== before) { writeFileSync(idxFile, src); console.log(`  ✓ patched app ids in functions/index.js → ${androidAppId}${iosAppId ? '' : '  (⚠ no iOS app — verify PLATFORM_CONDITIONS.ios is null so publish doesn\'t fail)'}`); }
  else console.log('  app ids in functions/index.js already correct');
}
if (argv.includes('--skip-deploy')) { console.log('  (skipped deploy — --skip-deploy)'); }
else {
if (!existsSync(fnDir)) { console.error(`  ✗ no functions dir at ${fnDir}`); process.exit(1); }
if (!existsSync(join(fnDir, 'node_modules'))) { console.log('  npm install…'); shOk('npm install', { cwd: fnDir, stdio: 'inherit' }); }
let dep = shOk(fb('deploy --only functions --non-interactive'), { cwd: DIR });
if (!/Deploy complete|Successful create|Successful update/.test(dep.out)) {
  console.log('  first deploy incomplete (transient 409 bucket race is normal) — retrying once…');
  dep = shOk(fb('deploy --only functions --non-interactive'), { cwd: DIR });
}
console.log(/Deploy complete|Successful|already up to date/.test(dep.out) ? '  ✓ functions deployed' : '  ⚠ check: ' + dep.out.split('\n').slice(-4).join(' '));
}

// ── 5. Public invoker (the "INTERNAL" fix) ────────────────────────────────────
step(5, 'Grant public invoker to every function (auth still enforced in-app)');
const svcs = shOk(`gcloud run services list --project ${PROJECT} --region ${REGION} --format="value(metadata.name)"`).out.split('\n').map((s) => s.trim()).filter(Boolean);
let ok = 0;
for (const svc of svcs) {
  const r = shOk(`gcloud run services add-iam-policy-binding ${svc} --project ${PROJECT} --region ${REGION} --member=allUsers --role=roles/run.invoker`);
  if (r.ok) ok++; else console.log(`  ⚠ ${svc}: ${r.out.split('\n').slice(-2).join(' ')}`);
}
console.log(`  ✓ ${ok}/${svcs.length} functions now publicly invokable`);

// ── 6. Wire the admin front-end ──────────────────────────────────────────────
step(6, 'Wire admin config files');
const fbFile = join(ADMIN, `${SLUG}-firebase.js`);
if (existsSync(fbFile)) {
  let src = readFileSync(fbFile, 'utf8');
  const m = src.match(/window\.(\w+_FIREBASE)\s*=/);
  if (m) {
    const varName = m[1];
    const block = `window.${varName} = {\n  apiKey: '${cfg.apiKey}',\n  authDomain: '${cfg.authDomain}',\n  projectId: '${cfg.projectId}',\n  storageBucket: '${cfg.storageBucket}',\n  messagingSenderId: '${cfg.messagingSenderId}',\n  appId: '${cfg.appId}',\n};`;
    src = src.replace(new RegExp(`window\\.${varName}\\s*=\\s*(?:null|\\{[\\s\\S]*?\\});`), block);
    writeFileSync(fbFile, src);
    console.log(`  ✓ ${SLUG}-firebase.js → ${varName} set to ${PROJECT}`);
  } else console.log(`  ⚠ no *_FIREBASE assignment found in ${SLUG}-firebase.js — paste manually (see below)`);
} else console.log(`  ⚠ ${fbFile} not found — paste config manually (see below)`);

const valFile = join(ADMIN, `${SLUG}-values.html`);
if (existsSync(valFile) && androidAppId) {
  let src = readFileSync(valFile, 'utf8');
  if (/const APP_IDS\s*=/.test(src)) {
    src = src.replace(/const APP_IDS\s*=\s*\{[^}]*\};/, `const APP_IDS = { android:'${androidAppId}', ios:'${iosAppId || (SLUG.toUpperCase() + '-IOS-APP-ID-PENDING')}' };`);
    writeFileSync(valFile, src);
    console.log(`  ✓ ${SLUG}-values.html → APP_IDS.android = ${androidAppId}`);
  }
}

// ── 7. Verify reachability ────────────────────────────────────────────────────
step(7, 'Verify publish endpoint is reachable');
const url = shOk(`gcloud run services describe setliveopsvalues --project ${PROJECT} --region ${REGION} --format="value(status.url)"`).out.trim();
if (url) {
  const v = shOk(`curl -s -o /dev/null -w "%{http_code}" -X POST "${url}" -H "Content-Type: application/json" -d '{"data":{"platforms":{}}}'`).out.trim();
  const body = shOk(`curl -s -X POST "${url}" -H "Content-Type: application/json" -d '{"data":{"platforms":{}}}'`).out;
  const reachable = /Sign in required|PERMISSION_DENIED|UNAUTHENTICATED/.test(body);
  console.log(reachable ? `  ✓ reachable (HTTP ${v} → app-level auth: "Sign in required") — the INTERNAL block is gone` : `  ⚠ HTTP ${v}: ${body.slice(0, 120)}`);
}

console.log(`\n\x1b[1m✅ Done.\x1b[0m Commit + push ~/arrowadmin, then open the ${g.name} → Live-ops Values page and sign in`);
console.log(`   as the super-admin (zippro@gmail.com — account self-creates on first sign-in). Publish works from there.`);
if (!cfg.appId) console.log('   (Paste the web config manually — auto-read failed.)');
