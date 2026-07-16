#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// NEW-GAME SCAFFOLDER — clone the canonical template into a correctly-named game.
//
//   1. Add the game to games.mjs (identity: key, name, dir, bundle, firebaseProject…).
//   2. node scripts/new-game.mjs <key>          # DRY RUN — prints the plan, writes nothing
//   3. node scripts/new-game.mjs <key> --go     # actually create ~/<dir>
//   4. Work NEW-GAME.md (console setup) → node scripts/audit-integrations.mjs --game <key>
//
// It rewrites every IDENTITY string from the registry (bundle across gradle/pbxproj/
// capacitor + the Android package dir, display name, version reset, .firebaserc) so
// the stale-identifier bugs (JigDrop shipped with the JigArts iOS bundle + old app id)
// can't happen. Firebase config files are dropped as LOUD placeholders — the audit
// flags them red until you replace them with the real downloads. Options:
//   --from <key>   template game to clone (default: arrow — most complete, all guards)
//   --go           execute (default is dry run)
// ─────────────────────────────────────────────────────────────────────────────
import { execSync, execFileSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync, renameSync, readdirSync, statSync } from 'fs';
import { homedir } from 'os';
import { join, dirname } from 'path';
import { GAMES, game } from '../games.mjs';

const H = homedir();
const args = process.argv.slice(2);
const KEY = args.find((a) => !a.startsWith('--'));
const GO = args.includes('--go');
const FROM = (() => { const i = args.indexOf('--from'); return i >= 0 ? args[i + 1] : 'arrow'; })();

function die(m) { console.error('\n✗ ' + m + '\n'); process.exit(1); }
if (!KEY) die('usage: node scripts/new-game.mjs <key> [--go] [--from <templateKey>]   (key must exist in games.mjs)');
const G = game(KEY); if (!G) die(`"${KEY}" is not in games.mjs — add its registry entry first (see NEW-GAME.md step 0).`);
const T = game(FROM); if (!T) die(`template "${FROM}" is not in games.mjs`);
if (KEY === FROM) die('a game cannot be its own template');

const SRC = join(H, T.dir);
const DST = join(H, G.dir);
if (!existsSync(SRC)) die(`template repo not found: ${SRC}`);
if (existsSync(DST) && GO) die(`${DST} already exists — refusing to overwrite. Remove it first if you really mean to re-scaffold.`);

// Identity we rewrite (template value → new value).
const TPL_BUNDLE = T.bundle.android;            // e.g. com.arrow.sortout
const TPL_BUNDLE_IOS = T.bundle.ios;
const TPL_NAME = T.name;                         // e.g. Arrow Sort Out
const TPL_PKGPATH = TPL_BUNDLE.replace(/\./g, '/');
const NEW_PKGPATH = G.bundle.android.replace(/\./g, '/');

const EXCLUDES = ['node_modules', 'dist', '.git', 'build', '.gradle', 'Pods', 'DerivedData',
  '.DS_Store', '*.xcuserstate', 'ota-host', 'backups', '.vite'];

// Files whose IDENTIFIERS we rewrite. We do NOT touch binaries or the huge lock files.
const TEXT_RE = /\.(js|jsx|ts|tsx|json|gradle|plist|pbxproj|xml|java|kt|swift|html|md|mjs|cjs|properties|entitlements|xcprivacy|rc|txt|yml|yaml)$/i;
const SKIP_FILES = /package-lock\.json$|yarn\.lock$/i;

function walk(dir, base = dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (EXCLUDES.some((e) => e.includes('*') ? name.endsWith(e.slice(1)) : name === e)) continue;
    const p = join(dir, name); const st = statSync(p);
    if (st.isDirectory()) walk(p, base, out); else out.push(p);
  }
  return out;
}

// The identity substitutions applied to file CONTENTS.
function rewrite(text, isIos) {
  let s = text;
  s = s.split(isIos ? TPL_BUNDLE_IOS : TPL_BUNDLE).join(isIos ? G.bundle.ios : G.bundle.android);
  if (!isIos) s = s.split(TPL_BUNDLE_IOS).join(G.bundle.ios); // catch the other-platform bundle if it appears
  s = s.split(TPL_NAME).join(G.name);
  s = s.split(TPL_PKGPATH).join(NEW_PKGPATH);              // package path form com/x/y
  return s;
}

// LOUD placeholder Firebase configs — the audit flags these red (PROJECT_ID ≠ registry) until replaced.
const PLACEHOLDER_GSI = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <!-- ⚠ PLACEHOLDER — download the REAL GoogleService-Info.plist from the Firebase console
       (project ${G.firebaseProject}, iOS app ${G.bundle.ios}) and replace this file.
       ⚠ TURN ON Google Analytics for the project first, or iOS sends ZERO events. -->
  <key>BUNDLE_ID</key><string>${G.bundle.ios}</string>
  <key>PROJECT_ID</key><string>REPLACE_ME-download-from-firebase-console</string>
  <key>IS_ANALYTICS_ENABLED</key><false/>
</dict></plist>
`;
const PLACEHOLDER_GJSON = JSON.stringify({
  _comment: `PLACEHOLDER — download the REAL google-services.json from the Firebase console (project ${G.firebaseProject}, Android app ${G.bundle.android}) and replace this file. Turn ON Google Analytics first.`,
  project_info: { project_id: 'REPLACE_ME-download-from-firebase-console' },
  client: [{ client_info: { android_client_info: { package_name: 'REPLACE_ME' } } }],
}, null, 2);

// ── DRY RUN: report what WOULD change, by grepping the template ──
function grepCount(needle) {
  // Same excludes as the real clone (below) so the preview count matches what actually gets rewritten.
  try { return +execSync(`grep -rIl -- ${JSON.stringify(needle)} "${SRC}" --exclude-dir={node_modules,dist,.git,build,Pods,DerivedData,.gradle,ota-host,backups,.vite} 2>/dev/null | wc -l`).toString().trim(); }
  catch { return 0; }
}
if (!GO) {
  console.log(`\nDRY RUN — new game "${G.key}" (${G.name}) from template "${T.key}" (${T.name})`);
  console.log(`  ${SRC}  →  ${DST}\n`);
  console.log('Identity rewrites (files containing the template value):');
  console.log(`  bundle   ${TPL_BUNDLE}  →  ${G.bundle.android}        · ${grepCount(TPL_BUNDLE)} files`);
  if (TPL_BUNDLE_IOS !== TPL_BUNDLE) console.log(`  iOS bundle ${TPL_BUNDLE_IOS}  →  ${G.bundle.ios}      · ${grepCount(TPL_BUNDLE_IOS)} files`);
  console.log(`  name     "${TPL_NAME}"  →  "${G.name}"        · ${grepCount(TPL_NAME)} files`);
  console.log(`  pkg dir  java/${TPL_PKGPATH}  →  java/${NEW_PKGPATH}`);
  console.log('\nAlso: reset version → 1.0.0 / build 1 · .firebaserc → ' + G.firebaseProject + ' · clear PUBLISHED-IOS-VERSIONS.txt');
  console.log('Drop LOUD placeholder GoogleService-Info.plist + google-services.json (audit flags them until you add the real downloads).');
  console.log('\n⚠ NOT rewritten (intentionally — do these yourself):');
  console.log('  • The MECHANIC — this clones Arrow\'s gameplay; swap it (the src/components/games + src/lib/<game>*.js).');
  console.log(`  • Internal code id "${T.key}" / RC-key prefix — left as-is (works per-Firebase-project); rename later if you want.`);
  console.log('  • Admin dashboard pages + Live Game embed + analytics dataset (NEW-GAME.md step 2f).');
  console.log('\nRun again with --go to create it.\n');
  process.exit(0);
}

// ── EXECUTE ──
console.log(`▶ Cloning ${SRC} → ${DST}`);
const rsyncExcludes = EXCLUDES.map((e) => `--exclude='${e}'`).join(' ');
execSync(`rsync -a ${rsyncExcludes} "${SRC}/" "${DST}/"`, { stdio: 'inherit' });

console.log('▶ Rewriting identity strings…');
let changed = 0;
for (const f of walk(DST)) {
  if (!TEXT_RE.test(f) || SKIP_FILES.test(f)) continue;
  let text; try { text = readFileSync(f, 'utf8'); } catch { continue; }
  const isIos = f.includes('/ios/');
  const next = rewrite(text, isIos);
  if (next !== text) { writeFileSync(f, next); changed++; }
}
console.log(`  rewrote ${changed} files`);

// Move the Android package dir (com/arrow/sortout → com/nar/newgame)
const javaRoot = join(DST, 'android/app/src/main/java');
const oldPkg = join(javaRoot, TPL_PKGPATH);
const newPkg = join(javaRoot, NEW_PKGPATH);
if (existsSync(oldPkg)) {
  execSync(`mkdir -p "${dirname(newPkg)}"`);
  renameSync(oldPkg, newPkg);
  console.log(`▶ Moved Android package dir → java/${NEW_PKGPATH}`);
}

// Reset versions
const pbx = join(DST, 'ios/App/App.xcodeproj/project.pbxproj');
if (existsSync(pbx)) {
  let p = readFileSync(pbx, 'utf8');
  p = p.replace(/MARKETING_VERSION = [^;]+;/g, 'MARKETING_VERSION = 1.0.0;').replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, 'CURRENT_PROJECT_VERSION = 1;');
  writeFileSync(pbx, p);
}
const gradle = join(DST, 'android/app/build.gradle');
if (existsSync(gradle)) {
  let g = readFileSync(gradle, 'utf8');
  g = g.replace(/versionCode\s+\d+/g, 'versionCode 1').replace(/versionName\s+"[^"]+"/g, 'versionName "1.0.0"');
  writeFileSync(gradle, g);
}
console.log('▶ Reset version → 1.0.0 (build 1)');

// .firebaserc → new project
writeFileSync(join(DST, '.firebaserc'), JSON.stringify({ projects: { default: G.firebaseProject } }, null, 2) + '\n');

// LOUD placeholder Firebase configs
const gsi = join(DST, 'ios/App/App/GoogleService-Info.plist');
const gjson = join(DST, 'android/app/google-services.json');
if (existsSync(dirname(gsi))) writeFileSync(gsi, PLACEHOLDER_GSI);
if (existsSync(dirname(gjson))) writeFileSync(gjson, PLACEHOLDER_GJSON);
console.log('▶ Dropped placeholder Firebase configs (replace with real downloads — NEW-GAME.md step 2a)');

// New game = no published iOS versions yet
const pub = join(DST, 'ios/PUBLISHED-IOS-VERSIONS.txt');
if (existsSync(pub)) writeFileSync(pub, '# Published/approved App Store versions (one semver per line). NONE yet — new game.\n');

console.log(`\n✅ Scaffolded ${G.name} at ${DST}`);
console.log('\nNext:');
console.log('  1. Swap the mechanic (src/components/games + src/lib) — the shell is Arrow\'s.');
console.log('  2. Work NEW-GAME.md → the external console setup (Firebase + GA ON, AppLovin, AppsFlyer, IAP, functions, admin).');
console.log(`  3. cd ~/${G.dir} && npm install`);
console.log(`  4. node scripts/audit-integrations.mjs --game ${G.key}   ← the gate; make it green before shipping.\n`);
