#!/usr/bin/env node
/**
 * iOS PREFLIGHT — the hard gate before ANY iOS build/archive of a Narcade game.
 *
 * Born from the 2026-07 JigArts iOS incident (3 rebuilt binaries): every check below is a mistake we
 * actually shipped once. check-parity.mjs catches cross-game marker drift; THIS catches the value-level
 * problems a substring can't: an EMPTY App Store id, placeholder ad units, a mismatched Firebase plist,
 * a version that collides with the live App Store build.
 *
 * Run from a game repo root (or pass it as argv[2]):
 *   node ../2PlayerGames/scripts/check-ios-preflight.mjs
 * Online version check (App Store lookup) is attempted but never blocks when the network is down.
 * Bypass for experiments only: SKIP_IOS_PREFLIGHT=1
 */
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

const ROOT = resolve(process.argv[2] || process.cwd());
if (process.env.SKIP_IOS_PREFLIGHT === '1') { console.log('⏭  iOS preflight skipped (SKIP_IOS_PREFLIGHT=1)'); process.exit(0); }

const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');
const fails = [];
const warns = [];
const ok = [];
const fail = (m) => fails.push(m);
const pass = (m) => ok.push(m);

// ── gather sources ─────────────────────────────────────────────────────────────
let mobile = '';
try { mobile = read('src/lib/mobile.js'); } catch { fail('src/lib/mobile.js missing — cannot verify attribution/ads'); }
let plist = '';
try { plist = read('ios/App/App/Info.plist'); } catch { fail('ios/App/App/Info.plist missing — no iOS platform?'); }
let pbx = '';
try { pbx = read('ios/App/App.xcodeproj/project.pbxproj'); } catch { fail('project.pbxproj missing'); }
let capBundle = '';
try {
  const cap = existsSync(resolve(ROOT, 'capacitor.config.ts')) ? read('capacitor.config.ts') : read('capacitor.config.json');
  capBundle = (cap.match(/appId['"]?\s*[:=]\s*['"]([\w.]+)['"]/) || [])[1] || '';
} catch { warns.push('capacitor.config not readable — skipping bundle-id cross-checks'); }

// 1 ── AppsFlyer: `appID` capital + a NON-EMPTY App Store id ─────────────────────
if (mobile) {
  if (/appId:\s*cfg\('ios_app_id'\)/.test(mobile)) fail("AppsFlyer initSDK uses `appId` (lowercase) — iOS native guard needs `appID` (capital). ZERO iOS events otherwise.");
  else if (/appID:\s*cfg\('ios_app_id'\)/.test(mobile)) pass('AppsFlyer initSDK field is `appID` (capital)');
  else warns.push('AppsFlyer appID line not in the expected shape — eyeball initSDK manually');

  const iosAppId = (mobile.match(/iosAppId:\s*'(\d*)'/) || [])[1];
  if (iosAppId === undefined) warns.push('CONFIG.iosAppId not found — verify manually');
  else if (!iosAppId) fail("CONFIG.iosAppId is EMPTY — AppsFlyer iOS attribution + store deep links dead. Get it: curl 'https://itunes.apple.com/lookup?bundleId=<bundle>' → trackId");
  else pass(`App Store id baked: ${iosAppId}`);

  const devKey = (mobile.match(/appsflyerDevKey:\s*'([^']*)'/) || [])[1];
  if (!devKey) fail('appsflyerDevKey is empty');
  else pass(`AppsFlyer devKey set (${devKey.slice(0, 6)}…)`);

  // 2 ── AppLovin: SDK key + REAL per-platform iOS ad units ──────────────────────
  if (!(mobile.match(/applovinSdkKey:\s*'[^']{40,}'/))) fail('applovinSdkKey missing/short');
  else pass('AppLovin SDK key set');
  const iosUnits = (mobile.match(/ios:\s*\{([^}]*)\}/) || [])[1] || '';
  const unitVals = [...iosUnits.matchAll(/:\s*'([0-9a-f]*)'/g)].map((m) => m[1]);
  if (unitVals.length < 3 || unitVals.some((v) => !v)) fail(`iOS MAX ad units incomplete (${unitVals.filter(Boolean).length}/3) — create them for THIS app in the MAX dashboard`);
  else if (new Set(unitVals).size !== unitVals.length) fail('iOS MAX ad units contain duplicates — copy-paste error');
  else pass(`iOS MAX ad units present (inter/rewarded/banner)`);
}

// 3 ── Info.plist: AdMob id, ATT string, SKAdNetwork breadth ─────────────────────
if (plist) {
  const gad = (plist.match(/GADApplicationIdentifier<\/key>\s*<string>([^<]*)</) || [])[1];
  if (!gad) fail('GADApplicationIdentifier missing — AdMob mediation fails/crashes');
  else if (!/^ca-app-pub-\d+~\d+$/.test(gad)) fail(`GADApplicationIdentifier malformed: ${gad}`);
  else pass(`AdMob app id: ${gad}`);
  if (!plist.includes('NSUserTrackingUsageDescription')) fail('NSUserTrackingUsageDescription missing (ATT prompt dead + App Review rejection)');
  else pass('ATT usage description present');
  const skad = (plist.match(/SKAdNetworkIdentifier/g) || []).length;
  if (skad < 20) fail(`only ${skad} SKAdNetworkIdentifier entries — port AppLovin's full list (~150)`);
  else pass(`SKAdNetworkItems: ${skad} network ids`);
}

// 4 ── Firebase plist ↔ bundle id ────────────────────────────────────────────────
try {
  const gs = read('ios/App/App/GoogleService-Info.plist');
  const bid = (gs.match(/BUNDLE_ID<\/key>\s*<string>([^<]+)</) || [])[1];
  if (capBundle && bid && bid !== capBundle) fail(`GoogleService-Info BUNDLE_ID (${bid}) ≠ app bundle (${capBundle}) — wrong Firebase app, clone leftover!`);
  else pass(`GoogleService-Info matches bundle (${bid})`);
} catch { fail('ios/App/App/GoogleService-Info.plist missing — Firebase dead on iOS'); }

// 5 ── bundle id in Xcode matches capacitor (clone leftover check) ───────────────
if (pbx && capBundle) {
  if (!pbx.includes(`PRODUCT_BUNDLE_IDENTIFIER = ${capBundle};`)) fail(`Xcode PRODUCT_BUNDLE_IDENTIFIER ≠ ${capBundle} — clone leftover`);
  else pass(`Xcode bundle id: ${capBundle}`);
}

// 6 ── version must be AHEAD of the App Store (online; never blocks offline) ─────
const mv = (pbx.match(/MARKETING_VERSION = ([\d.]+);/) || [])[1];
const bv = (pbx.match(/CURRENT_PROJECT_VERSION = (\d+);/) || [])[1];
if (mv && bv) pass(`local version ${mv} (${bv})`);
if (capBundle && mv) {
  try {
    const r = await fetch(`https://itunes.apple.com/lookup?bundleId=${capBundle}`, { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    if (j.resultCount > 0) {
      const live = j.results[0].version;
      const cmp = (a, b) => { const A = a.split('.').map(Number), B = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((A[i] || 0) > (B[i] || 0)) return 1; if ((A[i] || 0) < (B[i] || 0)) return -1; } return 0; };
      if (cmp(mv, live) < 0) fail(`MARKETING_VERSION ${mv} is BEHIND the live App Store version ${live}`);
      else if (cmp(mv, live) === 0) warns.push(`MARKETING_VERSION ${mv} EQUALS the live App Store version — fine for a re-upload of the same version (bump the build number), wrong for a new release`);
      else pass(`version ${mv} ahead of live ${live}`);
    } else warns.push('app not found on the App Store (unpublished?) — version check skipped');
  } catch { warns.push('App Store lookup unavailable (offline?) — version check skipped'); }
}

// ── report ──────────────────────────────────────────────────────────────────────
console.log('\n📱 iOS PREFLIGHT —', ROOT.split('/').pop());
for (const m of ok) console.log(`  ✓ ${m}`);
for (const m of warns) console.log(`  ⚠ ${m}`);
if (fails.length) {
  console.error('\n\x1b[41m\x1b[97m  iOS PREFLIGHT FAILED — BUILD BLOCKED  \x1b[0m');
  for (const m of fails) console.error(`  \x1b[91m✗ ${m}\x1b[0m`);
  console.error('\n  Every one of these shipped broken once. Fix them; do not bypass for a release.\n');
  process.exit(1);
}
console.log(`  → all ${ok.length} checks green\n`);
// Post-build reminders that no static check can prove:
console.log('  Before store submit (on-device proof, not vibes):');
console.log('   1. AppsFlyer console shows AppLaunch + level_start from the test device');
console.log('   2. BigQuery shows iOS events (platform=iOS rows)');
console.log('   3. 📡 Mediation Debugger: all 7 networks initialize');
console.log('   4. Rewarded + interstitial + banner each show once on device');
console.log('   5. AppsFlyer isDebug flipped back to false for the store build\n');
