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
 *
 * ── Why the value lookups below are lists, not single regexes (2026-09-09) ────────────────────────
 * CubeSnap (~/jigcube) was the one game NOT running this gate, and it paid for it: 1.2 went live at
 * 17:00, build 87 was archived at 21:30, and App Store Connect rejected it on arrival with 90186
 * "Invalid Pre-Release Train … closed for new build submissions" — AFTER the whole archive and
 * upload. Section 6 below already catches exactly that, in seconds.
 *
 * It was not wired in because CubeSnap keeps its integration in `src/lib/native.js`, not
 * `src/lib/mobile.js`, and spells every value differently (`AF_IOS_APP_ID` not `CONFIG.iosAppId`,
 * `AF_DEV_KEY` not `appsflyerDevKey`, `APPLOVIN_SDK_KEY` not `applovinSdkKey`, `AD_UNITS` not
 * `adUnitsByPlatform`). A single-spelling regex finds nothing there — and "found nothing" used to
 * mean a `warns.push` or a skipped block, i.e. a GREEN build with the check silently switched off.
 *
 * So: every value is matched against EVERY spelling in use, and NOT FINDING a value is a FAILURE,
 * never a pass. A check that quietly stops asserting is the precise failure mode this file exists
 * to prevent — it is worse than no gate, because it looks like one.
 */
import { readFileSync, existsSync } from 'fs';
import { resolve, join } from 'path';
import { createSign } from 'crypto';
import { homedir } from 'os';

const ROOT = resolve(process.argv[2] || process.cwd());
if (process.env.SKIP_IOS_PREFLIGHT === '1') { console.log('⏭  iOS preflight skipped (SKIP_IOS_PREFLIGHT=1)'); process.exit(0); }

const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');
const fails = [];
const warns = [];
const ok = [];
const fail = (m) => fails.push(m);
const pass = (m) => ok.push(m);

// ── source helpers ─────────────────────────────────────────────────────────────
/**
 * Comments are stripped before ANY identifier is matched. Two reasons, both real:
 *  · mobile.js documents the `appId` typo in prose right next to the fixed `appID:` line, and
 *  · the brace walker below counts `{`/`}`, which a JSDoc block would happily unbalance.
 * `[^:]` guards the `//` in a `https://` URL so a string is never truncated into an open quote.
 */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/** Balanced slice of the object literal starting at the first `{` at/after `from`. */
function braceBody(src, from) {
  const i = src.indexOf('{', from);
  if (i < 0) return null;
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i + 1, j);
  }
  return null;
}

/** Balanced body of `<name> = { … }` / `<name>: { … }`, trying each name in turn. */
function objectFor(src, names) {
  for (const name of names) {
    const m = new RegExp(`\\b${name}\\s*[:=]\\s*\\{`).exec(src);
    if (m) { const body = braceBody(src, m.index); if (body !== null) return { name, body }; }
  }
  return null;
}

/** First spelling that matches, as { via, value }; null when NONE of them do (→ always a fail). */
function firstOf(src, patterns) {
  for (const [via, re] of patterns) { const m = src.match(re); if (m) return { via, value: m[1] }; }
  return null;
}

// ── gather sources ─────────────────────────────────────────────────────────────
// Five games keep the integration in src/lib/mobile.js; CubeSnap keeps the same job in
// src/lib/native.js. Take whichever exists — and say which one, so a green run names what it read.
const SOURCES = ['src/lib/mobile.js', 'src/lib/native.js'];
let mobile = '';
let mobileFile = '';
for (const p of SOURCES) {
  if (existsSync(resolve(ROOT, p))) { mobileFile = p; mobile = stripComments(read(p)); break; }
}
if (!mobile) fail(`no integration source found (${SOURCES.join(' or ')}) — cannot verify attribution/ads`);
else pass(`integration source: ${mobileFile}`);

let plist = '';
try { plist = read('ios/App/App/Info.plist'); } catch { fail('ios/App/App/Info.plist missing — no iOS platform?'); }
let pbx = '';
try { pbx = read('ios/App/App.xcodeproj/project.pbxproj'); } catch { fail('project.pbxproj missing'); }
let capBundle = '';
try {
  const cap = existsSync(resolve(ROOT, 'capacitor.config.ts')) ? read('capacitor.config.ts') : read('capacitor.config.json');
  capBundle = (cap.match(/appId['"]?\s*[:=]\s*['"]([\w.]+)['"]/) || [])[1] || '';
} catch { warns.push('capacitor.config not readable — skipping bundle-id cross-checks'); }

// The App Store numeric id is read once here: section 1 asserts it, section 6b authenticates with it.
// Both used to run their own regex, so wiring a game whose spelling differed would have failed the
// visible check and SKIPPED the TestFlight one. One lookup, one truth.
const APP_ID_SPELLINGS = [
  ['CONFIG.iosAppId', /\biosAppI[dD]\s*:\s*'(\d*)'/],           // mobile.js (Arrow, JigArts, JigDrop, TMO, Worm Maze)
  ['AF_IOS_APP_ID', /\b(?:AF_)?IOS_APP_ID\s*=\s*'(\d*)'/],      // native.js (CubeSnap)
  ['appStoreId', /\bappStoreI[dD]\s*[:=]\s*'(\d*)'/],
];
const appIdHit = mobile ? firstOf(mobile, APP_ID_SPELLINGS) : null;
const appId = appIdHit?.value || '';

// 1 ── AppsFlyer: `appID` capital + a NON-EMPTY App Store id ─────────────────────
if (mobile) {
  // Read the initSDK argument object itself rather than grepping the whole file for one hardcoded
  // right-hand side (`cfg('ios_app_id')`). CubeSnap passes `appID: AF_IOS_APP_ID` — correct, but
  // invisible to the old pattern, which then only warned. Absent `appID` is now a FAIL: the plugin's
  // iOS native guard rejects initSDK without it and the install goes entirely unattributed.
  const sdkAt = mobile.search(/\binitSDK\s*\(/);
  const sdkArgs = sdkAt < 0 ? null : braceBody(mobile, sdkAt);
  if (sdkArgs === null) fail(`AppsFlyer initSDK({…}) not found in ${mobileFile} — iOS attribution cannot be verified`);
  else if (/\bappId\s*:/.test(sdkArgs)) fail('AppsFlyer initSDK uses `appId` (lowercase) — iOS native guard needs `appID` (capital). ZERO iOS events otherwise.');
  else if (/\bappID\s*:/.test(sdkArgs)) pass('AppsFlyer initSDK field is `appID` (capital)');
  else fail('AppsFlyer initSDK has NO appID field — iOS attribution dead (Android is unaffected, so this is invisible without this check)');

  if (!appIdHit) fail(`App Store numeric id not found in ${mobileFile} (looked for ${APP_ID_SPELLINGS.map(([n]) => n).join(', ')}) — add it, or teach this check the new spelling`);
  else if (!appId) fail(`${appIdHit.via} is EMPTY — AppsFlyer iOS attribution + store deep links dead. Get it: curl 'https://itunes.apple.com/lookup?bundleId=<bundle>' → trackId`);
  else pass(`App Store id baked: ${appId} (${appIdHit.via})`);

  const devKeyHit = firstOf(mobile, [
    ['appsflyerDevKey', /\bappsflyerDevKey\s*:\s*'([^']*)'/i],
    ['AF_DEV_KEY', /\b(?:AF_)?DEV_KEY\s*=\s*'([^']*)'/],
  ]);
  if (!devKeyHit) fail(`AppsFlyer dev key not found in ${mobileFile} (looked for appsflyerDevKey, AF_DEV_KEY)`);
  else if (!devKeyHit.value) fail(`${devKeyHit.via} is empty`);
  else pass(`AppsFlyer devKey set (${devKeyHit.value.slice(0, 6)}…)`);

  // 2 ── AppLovin: SDK key + REAL per-platform iOS ad units ──────────────────────
  const sdkKeyHit = firstOf(mobile, [
    ['applovinSdkKey', /\bapplovinSdkKey\s*[:=]\s*'([^']*)'/i],
    ['APPLOVIN_SDK_KEY', /\bAPPLOVIN_SDK_KEY\s*=\s*'([^']*)'/],   // CubeSnap wraps the value onto the next line; \s* spans it
  ]);
  if (!sdkKeyHit) fail(`AppLovin SDK key not found in ${mobileFile} (looked for applovinSdkKey, APPLOVIN_SDK_KEY)`);
  else if (sdkKeyHit.value.length < 40) fail(`${sdkKeyHit.via} missing/short (${sdkKeyHit.value.length} chars, expected ~86)`);
  else pass('AppLovin SDK key set');

  // The old `ios:\s*\{([^}]*)\}` grabbed the first `ios:` object ANYWHERE in the file. Anchor on the
  // ad-unit table by name instead, so what is asserted is provably the ad units and not, say, a
  // per-platform config block that happens to sort earlier.
  const units = objectFor(mobile, ['adUnitsByPlatform', 'AD_UNITS', 'adUnits']);
  if (!units) {
    fail(`ad-unit table not found in ${mobileFile} (looked for adUnitsByPlatform, AD_UNITS, adUnits) — iOS ad units UNVERIFIED`);
  } else {
    const platform = (p) => {
      const m = new RegExp(`\\b${p}\\s*:\\s*\\{`).exec(units.body);
      if (!m) return null;
      const body = braceBody(units.body, m.index);
      return body === null ? null : Object.fromEntries([...body.matchAll(/(\w+)\s*:\s*'([^']*)'/g)].map((x) => [x[1], x[2]]));
    };
    const iosU = platform('ios');
    const droidU = platform('android');
    const KINDS = ['interstitial', 'rewarded', 'banner'];
    if (!iosU) {
      fail(`${units.name}.ios block not found — iOS ad units UNVERIFIED (shipping with none = no ad revenue at all)`);
    } else {
      const missing = KINDS.filter((k) => !iosU[k]);
      // A MAX ad unit id is 16 hex characters. Anything else is a placeholder or a truncated paste.
      const malformed = KINDS.filter((k) => iosU[k] && !/^[0-9a-f]{16}$/.test(iosU[k]));
      const vals = KINDS.map((k) => iosU[k]).filter(Boolean);
      if (missing.length) fail(`iOS MAX ad units incomplete — missing ${missing.join(', ')}. Create them for THIS app in the MAX dashboard.`);
      else if (malformed.length) fail(`iOS MAX ad unit not a MAX id (16 hex): ${malformed.map((k) => `${k}='${iosU[k]}'`).join(', ')}`);
      else if (new Set(vals).size !== vals.length) fail('iOS MAX ad units contain duplicates — copy-paste error');
      // Per-app AND per-platform: iOS serving the Android units bills this game's iOS impressions to
      // the Android app and breaks every iOS revenue report.
      else if (droidU && KINDS.some((k) => droidU[k] && droidU[k] === iosU[k])) {
        fail(`iOS MAX ad units reuse the ANDROID units (${KINDS.filter((k) => droidU[k] === iosU[k]).join(', ')}) — units are per-platform`);
      } else pass(`iOS MAX ad units present (inter/rewarded/banner, ${units.name})`);
    }
  }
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

// 5b ── `-ObjC`: without it the mediation adapters are LINKED OUT and no network but AppLovin bids ─
// AppLovin's adapters are STATIC libraries and MAX resolves them by NAME (NSClassFromString), never
// by symbol. With no symbol reference the linker drops every one of them, while the .frameworks stay
// in App.app/Frameworks looking installed — so nothing fails, nothing logs, and the auction quietly
// contains one bidder. CubeSnap shipped like this from build 82 to 87 (2026-08-24 → 2026-09-09):
// ZERO bid requests to Unity, AdMob, Meta, Mintegral, Pangle, Liftoff, ironSource and DT Exchange for
// the app's whole life on iOS, while the SAME code on Android ran a full auction. The device's
// Mediation Debugger is what finally said it: one "Completed SDK Integration", twenty "Missing".
if (pbx) {
  const configs = (pbx.match(/OTHER_LDFLAGS = \(/g) || []).length;
  const objc = (pbx.match(/"-ObjC"/g) || []).length;
  if (objc === 0) fail('OTHER_LDFLAGS is missing "-ObjC" — the AppLovin mediation adapters will be linked OUT and only AppLovin will ever bid. Add ( "$(inherited)", "-ObjC", ) to BOTH build configurations.');
  else if (objc < 2 || configs < 2) fail(`"-ObjC" present in only ${objc} configuration(s) — it must be in BOTH Debug and Release, or the archive silently drops the adapters`);
  else pass('-ObjC set in both configurations (mediation adapters survive the link)');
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
      // An approved version's train is CLOSED: App Store Connect rejects any further build of it
      // (90186 / 90062) — JigArts 2.3.4 (62) hit this on 2026-09-07 while this line still said "fine",
      // and CubeSnap 1.2 (87) hit it again on 2026-09-09 because CubeSnap did not run this gate.
      else if (cmp(mv, live) === 0) fail(`MARKETING_VERSION ${mv} EQUALS the live App Store version — that train is closed, bump the marketing version (e.g. ${live.replace(/(\d+)$/, (n) => +n + 1)})`);
      else pass(`version ${mv} ahead of live ${live}`);
      // The baked App Store id must be THIS app's. A clone that keeps the source game's id sends
      // every iOS install to that game in AppsFlyer and points rate-us at the wrong listing — and
      // both look completely normal on device. The store already told us the right answer above.
      const trackId = String(j.results[0].trackId || '');
      if (appId && trackId && appId !== trackId) fail(`baked App Store id ${appId} ≠ ${capBundle}'s real id ${trackId} — clone leftover: iOS installs attributed to another app`);
      else if (appId && trackId) pass(`App Store id matches ${capBundle} on the store`);
    } else warns.push('app not found on the App Store (unpublished?) — public-store version check skipped');
  } catch { warns.push('App Store lookup unavailable (offline?) — version check skipped'); }
}

// 6b ── …AND ahead of every TESTFLIGHT train (the check that was missing) ─────────
// The public-store lookup above returns nothing for an app that has never been released, so for
// TestFlight-only apps it silently skipped — and a build uploaded with a LOWER MARKETING_VERSION
// than a train already in TestFlight is accepted by Apple, processes fine, reports "VALID"… and is
// BURIED: testers keep seeing the older, higher-numbered train as the newest.
// 2026-08-08: JigDrop's fix went out as 1.0.24 while TestFlight already had 1.0.25 from a week
// earlier, so every tester kept running the BUGGY build while every signal said the upload
// succeeded. Never trust "uploaded" as "visible" — compare against the trains.
if (mv) {
  const KEY_ID = process.env.ASC_KEY_ID || '2QK527B9FG';
  const ISSUER = process.env.ASC_ISSUER_ID || '562d992d-3046-4a18-84fa-563ace2b32e6';
  const keyPath = [join(homedir(), '.appstoreconnect/private_keys', `AuthKey_${KEY_ID}.p8`),
                   join(homedir(), '.private_keys', `AuthKey_${KEY_ID}.p8`)].find(existsSync);
  if (!keyPath || !appId) {
    // Never a silent skip: say WHICH half is missing, because "no app id" means section 1 already
    // failed and this check is dark for the same reason.
    warns.push(`TestFlight train check skipped (${!keyPath ? 'no ASC private key on this Mac' : 'no App Store id parsed from ' + mobileFile}) — verify manually that MARKETING_VERSION exceeds every TestFlight train`);
  } else {
    try {
      const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const h = b64u({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' });
      const pl = b64u({ iss: ISSUER, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' });
      const sg = createSign('SHA256'); sg.update(`${h}.${pl}`); sg.end();
      const der = sg.sign(readFileSync(keyPath, 'utf8'));
      let o = 2; if (der[1] & 0x80) o = 2 + (der[1] & 0x7f);
      const rl = der[o + 1]; const rr = der.slice(o + 2, o + 2 + rl);
      const so = o + 2 + rl; const sl = der[so + 1]; const ss = der.slice(so + 2, so + 2 + sl);
      const p32 = (b) => { b = Buffer.from(b); while (b.length > 32 && b[0] === 0) b = b.slice(1); while (b.length < 32) b = Buffer.concat([Buffer.from([0]), b]); return b; };
      const jwt = `${h}.${pl}.${Buffer.concat([p32(rr), p32(ss)]).toString('base64url')}`;
      const res = await fetch(`https://api.appstoreconnect.apple.com/v1/preReleaseVersions?filter[app]=${appId}&limit=50`,
        { headers: { Authorization: `Bearer ${jwt}` }, signal: AbortSignal.timeout(12000) });
      const jj = await res.json();
      const cmpv = (a, b) => { const A = String(a).split('.').map(Number), B = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((A[i] || 0) > (B[i] || 0)) return 1; if ((A[i] || 0) < (B[i] || 0)) return -1; } return 0; };
      const trains = (jj.data || []).map((d) => d.attributes.version).filter(Boolean);
      if (!trains.length) pass('no existing TestFlight trains');
      else {
        const top = trains.reduce((m, v) => (cmpv(v, m) > 0 ? v : m), '0.0.0');
        if (cmpv(mv, top) > 0) pass(`version ${mv} ahead of every TestFlight train (highest ${top})`);
        else if (cmpv(mv, top) === 0) {
          // SAME train: a strictly HIGHER build number becomes that train's newest and is offered
          // to testers — the standard TestFlight flow, never buried. (The burial incident was a
          // LOWER marketing version; only that direction hides an upload.) Equal-or-lower build in
          // the same train IS buried/rejected, so compare against the train's highest build.
          const tid = (jj.data || []).find((d) => d.attributes.version === top)?.id;
          const bres = await fetch(`https://api.appstoreconnect.apple.com/v1/builds?filter[app]=${appId}&filter[preReleaseVersion]=${tid}&sort=-version&limit=1`,
            { headers: { Authorization: `Bearer ${jwt}` }, signal: AbortSignal.timeout(12000) });
          const bj = await bres.json();
          const topBuild = Number(bj.data?.[0]?.attributes?.version || 0);
          if (Number(bv) > topBuild) pass(`version ${mv} build ${bv} tops the ${top} train (highest build ${topBuild})`);
          else fail(`build ${bv} is NOT above the ${top} train's highest build ${topBuild} — bump CURRENT_PROJECT_VERSION above ${topBuild} (or the marketing version above ${top}).`);
        }
        else fail(`MARKETING_VERSION ${mv} is BELOW the highest TestFlight train ${top} — the upload would be BURIED (testers would keep seeing ${top}). Bump above ${top}.`);
      }
    } catch (e) { warns.push(`TestFlight train check unavailable (${String(e.message).slice(0, 40)}) — verify manually`); }
  }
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
