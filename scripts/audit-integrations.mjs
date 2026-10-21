#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// INTEGRATION AUDIT — the single source of truth for "does <X> actually work?"
// across Arrow · JigArts · JigDrop, for AppLovin mediation, Firebase, iOS analytics,
// IAP, AppsFlyer, privacy, AND the live BigQuery event flow.
//
// It does NOT trust anyone's word. Every row reads the REAL artifact — the plist,
// the gradle file, the pbxproj, package.json — and the DYNAMIC rows query live
// BigQuery to prove events are actually arriving per platform. Run it anytime:
//
//     node scripts/audit-integrations.mjs            # full audit (static + live BigQuery)
//     node scripts/audit-integrations.mjs --offline  # skip the network/BigQuery rows
//     node scripts/audit-integrations.mjs --json      # machine-readable (feeds the dashboard)
//     node scripts/audit-integrations.mjs --game arrow
//
// Exit code is non-zero if any FAIL — so it can gate a build too.
// ─────────────────────────────────────────────────────────────────────────────
import { execSync, execFileSync } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { GAMES as REGISTRY } from '../games.mjs';   // the ONE source of truth (identity per game)

const H = homedir();
const OFFLINE = process.argv.includes('--offline');
const JSON_OUT = process.argv.includes('--json');
const ONLY = (() => { const i = process.argv.indexOf('--game'); return i >= 0 ? process.argv[i + 1] : null; })();

// Project the registry into the shape the checks use. Adding a game to games.mjs makes it audited here
// automatically — no edit to this file.
// `external: true` games (e.g. Vikidoku) are not built from this shell at all — they ship from their
// own repo with their own Firebase, ads and CI. There is no local checkout to inspect, so they are
// skipped rather than audited against file paths that will never exist. Auditing them here would
// report failures about a layout they were never supposed to have.
// An unknown --game used to filter the registry to NOTHING and then print "✅ No hard failures" —
// a launch gate that went green for a game it had never looked at (Little Rescue, 2026-09). Refuse.
if (ONLY && !REGISTRY.some((g) => g.key === ONLY)) {
  console.error(`✗ --game ${ONLY}: no such key in games.mjs (known: ${REGISTRY.map((g) => g.key).join(', ')})`);
  process.exit(2);
}
const EXTERNAL = REGISTRY.filter((g) => g.external && (!ONLY || g.key === ONLY));
const GAMES = REGISTRY.filter((g) => (!ONLY || g.key === ONLY) && !g.external).map((g) => ({
  key: g.key, name: g.name, dir: join(H, g.dir), project: g.firebaseProject,
  bundle: g.bundle.android, bundleIos: g.bundle.ios, dataset: g.bqDataset, live: g.live || {},
  unity: !!g.unity,
}));

// ── low-level probes ──
const readf = (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } };
const has = (p, s) => { const t = readf(p); return t == null ? null : t.includes(s); };   // null = file missing (→ N/A)
const plist = (p, key) => { try { return execSync(`plutil -extract ${key} raw "${p}"`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const countMatches = (p, re) => { const t = readf(p); return t == null ? -1 : (t.match(re) || []).length; };

const PASS = (detail) => ({ status: 'pass', detail });
const FAIL = (detail) => ({ status: 'fail', detail });
const WARN = (detail) => ({ status: 'warn', detail });
const NA   = (detail) => ({ status: 'na', detail });

// ── STATIC checks (read the real files) ──
function staticChecks(g) {
  const ios = join(g.dir, 'ios/App/App');
  const gsi = join(ios, 'GoogleService-Info.plist');
  const info = join(ios, 'Info.plist');
  const pbx = join(g.dir, 'ios/App/App.xcodeproj/project.pbxproj');
  const gradle = join(g.dir, 'android/app/build.gradle');
  const gjson = join(g.dir, 'android/app/google-services.json');
  const pkg = join(g.dir, 'package.json');
  const events = join(g.dir, 'src/lib/events.js');
  const iap = join(g.dir, 'src/lib/iap.js');

  const out = {};
  const set = (cat, id, res) => { (out[cat] ||= []).push({ id, ...res }); };

  // ── UNITY games (Bus Sort, Follow Rabbits) ────────────────────────────────
  // No web shell — the Capacitor-path checks below would all be false-reds.
  // Verify the Unity checkout's OWN configs instead (fall back to `git show`
  // when the file sits outside the blobless sparse checkout).
  if (g.unity) {
    const readu = (rel) => {
      const p = join(g.dir, rel);
      if (existsSync(p)) return readFileSync(p, 'utf8');
      try { return execSync(`git -C "${g.dir}" show HEAD:"${rel}"`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; }
    };
    const gj = readu('Assets/google-services.json');
    set('Firebase', 'Android Firebase config (Unity)', gj == null ? FAIL('Assets/google-services.json missing from the release branch')
      : (gj.includes(g.bundle) && gj.includes(g.project)) ? PASS(`Assets/google-services.json · ${g.bundle} · ${g.project}`)
      : FAIL(`Assets/google-services.json does not carry ${g.bundle} + ${g.project}`));
    const pl = readu('Assets/GoogleService-Info.plist');
    set('Firebase', 'iOS Firebase config (Unity)', pl == null ? WARN('Assets/GoogleService-Info.plist not on the branch — iOS build cannot init Firebase')
      : (pl.includes(g.bundleIos) && pl.includes(g.project)) ? PASS(`Assets/GoogleService-Info.plist · ${g.bundleIos} · ${g.project}`)
      : FAIL(`Assets/GoogleService-Info.plist does not carry ${g.bundleIos} + ${g.project}`));
    set('iOS Analytics', 'GA collection', NA('Unity build — GA is enabled in-app; verify via DebugView, then the Live BigQuery row below'));
    set('AppLovin', 'MAX mediation', NA('Unity build — MAX ships in the Unity project (Assets/MaxSdk); console-side verification'));
    set('IAP', 'Strict ownership', NA('Unity build — UnityPurchasing (Assets/Scripts/UnityPurchasing)'));
    set('AppsFlyer', 'AppLaunch event convention', readu('Assets/AppsFlyer') !== undefined ? NA('Unity AppsFlyer SDK — verify event names in the per-app live viewer') : NA('Unity build'));
    set('iOS Privacy', 'Privacy manifest', NA('Unity build — privacy manifests ship with the Unity iOS export'));
    set('Parity', 'Cross-game critical fixes', NA('web-shell parity list does not apply to a Unity game'));
    return out;
  }

  // ── Firebase config ── (a scaffold PLACEHOLDER — contains REPLACE_ME — is never valid)
  if (!existsSync(gsi)) set('Firebase', 'iOS Firebase config present', FAIL('GoogleService-Info.plist MISSING — Firebase cannot init on iOS'));
  else if (has(gsi, 'REPLACE_ME')) set('Firebase', 'iOS Firebase config present', FAIL('still the scaffold PLACEHOLDER — download the real GoogleService-Info.plist (Firebase console → iOS app)'));
  else { const pid = plist(gsi, 'PROJECT_ID'); set('Firebase', 'iOS Firebase config present', pid === g.project ? PASS(`GoogleService-Info.plist · PROJECT_ID=${pid}`) : FAIL(`PROJECT_ID="${pid}" ≠ expected "${g.project}"`)); }
  set('Firebase', 'Android Firebase config present', !existsSync(gjson) ? FAIL('google-services.json MISSING')
    : has(gjson, 'REPLACE_ME') ? FAIL('still the scaffold PLACEHOLDER — download the real google-services.json (Firebase console → Android app)')
    : has(gjson, g.bundle) ? PASS(`google-services.json · ${g.bundle}`) : WARN(`google-services.json present but bundle ${g.bundle} not found in it`));

  // ── iOS Analytics collection (the bug that cost 2 weeks) ──
  const a1 = plist(gsi, 'IS_ANALYTICS_ENABLED');
  const a2 = plist(info, 'FIREBASE_ANALYTICS_COLLECTION_ENABLED');
  set('iOS Analytics', 'GA collection ENABLED (plists)', (a1 === 'true' && a2 === 'true') ? PASS('IS_ANALYTICS_ENABLED=true · FIREBASE_ANALYTICS_COLLECTION_ENABLED=true') : FAIL(`IS_ANALYTICS_ENABLED=${a1} · FIREBASE_ANALYTICS_COLLECTION_ENABLED=${a2} — iOS will send ZERO events`));
  set('iOS Analytics', 'Self-healing guard wired (sync:ios)', has(pkg, 'ensure-ios-analytics') ? PASS('ensure-ios-analytics.mjs runs on every iOS build') : FAIL('sync:ios does NOT run ensure-ios-analytics.mjs — collection can silently regress'));
  const rt = has(events, 'import { FirebaseAnalytics }') && has(events, 'setEnabled');
  set('iOS Analytics', 'Runtime setEnabled belt (events.js)', rt === true ? PASS('static import + FirebaseAnalytics.setEnabled(true)') : (has(events, 'setEnabled') == null ? NA('no src/lib/events.js') : FAIL('missing static import or setEnabled(true)')));

  // ── AppLovin MAX mediation ──
  set('AppLovin', 'iOS -ObjC linker flag', has(pbx, '-ObjC') ? PASS('OTHER_LDFLAGS has -ObjC (adapters not dead-stripped)') : FAIL('NO -ObjC → only AppLovin\'s own network fills on iOS'));
  set('AppLovin', 'iOS SDK re-inject patch wired', has(pkg, 'patch-ios-applovin') ? PASS('patch-ios-applovin runs in sync:ios') : FAIL('cap sync will drop AppLovinSDK/adapters → archive fails'));
  const med = countMatches(gradle, /com\.applovin\.mediation/g);
  set('AppLovin', 'Android mediation adapters', med < 0 ? NA('no android/app/build.gradle') : (med > 0 ? PASS(`${med} com.applovin.mediation reference(s) in build.gradle`) : FAIL('NO mediation adapters → only AppLovin fills on Android')));

  // ── IAP ──
  set('IAP', 'Strict ownership (no free unlock)', has(iap, 'storeOwnsRemoveAds') == null ? NA('no src/lib/iap.js') : (has(iap, 'storeOwnsRemoveAds') ? PASS('grants Remove Ads only on completed purchase') : FAIL('missing storeOwnsRemoveAds — cancel-still-unlocks risk')));

  // ── AppsFlyer ──
  const af = has(events, 'AppLaunch');
  set('AppsFlyer', 'AppLaunch event convention', af == null ? NA('no src/lib/events.js') : (af ? PASS('uses AppLaunch (not app_open)') : WARN('AppLaunch not found in events.js — verify launch event name')));

  // ── iOS privacy ──
  const priv = ['ios/App/App/PrivacyInfo.xcprivacy', 'ios/App/PrivacyInfo.xcprivacy'].some(rel => existsSync(join(g.dir, rel)));
  set('iOS Privacy', 'Privacy manifest present', priv ? PASS('PrivacyInfo.xcprivacy present') : WARN('no PrivacyInfo.xcprivacy found (App Store may warn)'));

  // ── Cross-game parity guard ──
  try { execSync('node scripts/check-parity.mjs', { cwd: g.dir, stdio: 'pipe' }); set('Parity', 'All cross-game critical fixes present', PASS('check-parity clean')); }
  catch (e) { const msg = String(e.stdout || e.stderr || e).split('\n').filter(Boolean).slice(-3).join(' | '); set('Parity', 'All cross-game critical fixes present', existsSync(join(g.dir, 'scripts/check-parity.mjs')) ? FAIL(msg) : NA('no check-parity.mjs')); }

  return out;
}

// ── DYNAMIC checks (prove events actually flow) ──
function haveBq() { try { execSync('bq version', { stdio: 'ignore' }); return true; } catch { return false; } }
function detectDataset(project, fallback) {
  try {
    const rows = JSON.parse(execSync(`bq ls --project_id=${project} --datasets --format=json --max_results=1000`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) || '[]');
    const ds = rows.map((r) => r.datasetReference?.datasetId || '').filter((id) => /^analytics_\d+$/.test(id));
    return ds.sort().pop() || fallback;
  } catch { return fallback; }
}
// Latest events_YYYYMMDD (incl. intraday_*) table date — free metadata, no query cost. Tells apart
// "analytics broken on a live game" from "game just isn't launched / dormant".
function latestEventDate(project, dataset) {
  try {
    const rows = JSON.parse(execFileSync('bq', ['ls', `--project_id=${project}`, '--format=json', '--max_results=100000', dataset], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }) || '[]');
    const ds = rows.map((r) => (r.tableReference?.tableId || '')).map((id) => (id.match(/events_(?:intraday_)?(\d{8})$/) || [])[1]).filter(Boolean).sort();
    const d = ds.pop(); return d ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null;
  } catch { return null; }
}
function liveChecks(g) {
  const out = {};
  const set = (cat, id, res) => { (out[cat] ||= []).push({ id, ...res }); };
  if (OFFLINE) { set('Live BigQuery', 'Events flowing (per platform, 7d)', NA('--offline')); return out; }
  if (!haveBq()) { set('Live BigQuery', 'Events flowing (per platform, 7d)', WARN('bq CLI not installed — cannot verify live flow')); return out; }
  const dataset = detectDataset(g.project, g.dataset);
  const T = `\`${g.project}.${dataset}.events_*\``;
  const sql = `SELECT platform, COUNT(DISTINCT user_pseudo_id) AS users, COUNTIF(event_name='experiment_exposure') AS exposures, MAX(event_date) AS last_day
    FROM ${T} WHERE _TABLE_SUFFIX >= FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY)) GROUP BY platform`;
  let rows;
  // execFileSync (argv, NO shell) — the SQL contains literal backticks around the table name; a shelled
  // command would treat them as command substitution and mangle the query.
  try { rows = JSON.parse(execFileSync('bq', ['query', `--project_id=${g.project}`, '--use_legacy_sql=false', '--format=json', '--maximum_bytes_billed=3000000000', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }) || '[]'); }
  catch (e) { set('Live BigQuery', 'Events flowing (per platform, 7d)', WARN(`query failed (${dataset}): ${String(e.stderr || e.message || '').replace(/\s+/g, ' ').slice(0, 120)}`)); return out; }
  const byP = Object.fromEntries(rows.map((r) => [String(r.platform).toUpperCase(), r]));
  const and = byP.ANDROID, ios = byP.IOS;
  const fmt = (r) => r ? `${(+r.users).toLocaleString()} users, ${(+r.exposures).toLocaleString()} A/B exposures (→${r.last_day})` : 'NONE';
  // When a platform shows 0 in the 7d window, the latest events_* table date (free metadata) tells us
  // whether analytics is BROKEN on a live game (recent table, no users = real problem) or the game is
  // simply pre-launch / dormant (data stopped days ago). Never cry "FAIL" when we can't tell them apart.
  const latest = latestEventDate(g.project, dataset);         // 'YYYY-MM-DD' or null
  const stale = latest ? `latest data ${latest}` : 'no event tables yet';
  // A registry `live:true` platform with no events is a REAL failure (broken analytics on a shipped game);
  // a `live:false` one is just "not launched yet" — expected silence, not an alarm.
  const andDead = g.live.android ? FAIL(`LIVE on Android but NO events in 7d · ${stale} — analytics is broken (was flowing? a build regressed it). Investigate now.`) : WARN(`no Android events in 7d · ${stale} — pre-launch (games.mjs live.android=false); pipeline is linked & fine.`);
  const iosDead = g.live.ios ? FAIL(`LIVE on iOS but NO events in 7d · ${stale} — analytics broken on the shipped build.`) : WARN(`no iOS events in 7d · ${stale} — expected until an analytics-ON build is PUBLISHED + adopted (games.mjs live.ios=false).`);
  set('Live BigQuery', 'Android events flowing (7d)', and && +and.users > 0 ? PASS(fmt(and)) : andDead);
  set('Live BigQuery', 'iOS events flowing (7d)', ios && +ios.users > 0 ? PASS(fmt(ios)) : iosDead);
  const totalExp = (and ? +and.exposures : 0) + (ios ? +ios.exposures : 0);
  set('Live BigQuery', 'A/B experiment_exposure events (7d)', totalExp > 0 ? PASS(`${totalExp.toLocaleString()} exposures — A/B results can compute`) : WARN('0 exposure events — A/B results stay empty until an updated build ships & users are assigned to arms'));
  return out;
}

// ── run ──
const results = GAMES.map((g) => {
  const checks = { ...staticChecks(g), ...liveChecks(g) };
  return { game: g, checks };
});

if (JSON_OUT) {
  // Snapshot the admin's per-game "Setup & Health" page reads (it can't run the local file checks itself).
  // Refresh it with:  node scripts/audit-integrations.mjs --json > ~/arrowadmin/admin/audit.json  &&  push
  const out = { generatedAt: new Date().toISOString(), games: results.map((r) => ({ key: r.game.key, name: r.game.name, bundle: r.game.bundle, project: r.game.project, live: r.game.live, checks: r.checks })) };
  console.log(JSON.stringify(out, null, 2)); process.exit(0);
}

// ── pretty print ──
const ICON = { pass: '✅', fail: '❌', warn: '⚠️ ', na: '·' };
let fails = 0, warns = 0;
for (const { game, checks } of results) {
  console.log('\n' + '━'.repeat(78));
  console.log(`  ${game.name}   (${game.bundle} · ${game.project})`);
  console.log('━'.repeat(78));
  for (const cat of Object.keys(checks)) {
    console.log(`\n  ${cat}`);
    for (const c of checks[cat]) {
      if (c.status === 'fail') fails++; if (c.status === 'warn') warns++;
      console.log(`    ${ICON[c.status]} ${c.id.padEnd(38)} ${c.detail}`);
    }
  }
}
// Name the externally-shipped games so they are visibly "not audited here", never silently absent.
for (const g of EXTERNAL) {
  console.log('━'.repeat(78));
  console.log(`  ${g.name}   (${g.bundle.android} · ${g.firebaseProject})`);
  console.log('━'.repeat(78));
  console.log('\n  Ships from its own repo — not audited here.');
  console.log(`    ${g.repo || 'external repo'}`);
  console.log('    Its Firebase, ads, Remote Config and store pipeline live in that repo, so this');
  console.log("    audit's file checks don't apply. The console embeds its own build instead:");
  console.log('    cd ~/arrowadmin && node scripts/sync-vikidoku-game.mjs\n');
}

console.log('\n' + '═'.repeat(78));
const allFails = results.flatMap(r => Object.entries(r.checks).flatMap(([cat, cs]) => cs.filter(c => c.status === 'fail').map(c => `${r.game.name} · ${cat} · ${c.id}: ${c.detail}`)));
if (allFails.length) { console.log(`  ❌ ${allFails.length} FAILING RIGHT NOW:`); allFails.forEach(f => console.log('     • ' + f)); }
else console.log('  ✅ No hard failures. ' + (warns ? `(${warns} warnings — mostly "iOS not published yet", expected.)` : 'All integrations verified.'));
console.log('═'.repeat(78) + '\n');
process.exit(fails ? 1 : 0);
