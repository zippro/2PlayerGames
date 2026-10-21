/**
 * CENTRAL registry of cross-game critical fixes (Arrow · JigArts · JigDrop share a lineage — the
 * clones drift and fixes made in one silently go missing in another: "we fixed sound-on-resume in
 * Arrow but it broke in JigArts"). Each game's prebuild `check-parity.mjs` reads THIS list and
 * hard-fails the build if its code no longer contains the fix's marker. One source of truth.
 *
 * ★ ADDING A CROSS-GAME FIX: add ONE row here. Every game's next build then verifies it automatically
 *   — you never have to remember to port it to the other games or worry it regressed.
 *
 * Each row: { id, file (repo-relative), mustContain (literal substring that proves the fix is in),
 *             why }. A fix whose `file` doesn't exist in a given game is treated as N/A (skipped),
 *   so game-specific files are safe to list.
 */
export const FIXES = [
  {
    id: 'jig-progress-monotonic-save',
    file: 'src/components/games/JigSort.jsx',
    mustContain: 'allowRegress',
    why: "JigArts: saveProgress must be MONOTONIC. Its pointer is clamped against TOTAL_LEVELS in 6+ places and the single persistence effect writes idx verbatim, so ANY clamp reaches disk. TOTAL_LEVELS resets to the BUNDLED value every process start (the OTA manifest is an unawaited fetch that loses the race to mount, and never arrives offline), and setTotalLevels accepts any 1..5000 from the manifest -- so a campaign that grows OTA, or one bad manifest publish, would reset every player past it.",
  },
  {
    id: 'jig-progress-heal-from-completed',
    file: 'src/components/games/JigSort.jsx',
    mustContain: 'function healCurrent',
    why: 'JigArts: loadProgress must heal `current` upward from `completed` (1-based ids vs 0-based index) -- the only thing that repairs an already-damaged save, since `completed` is never clamped.',
  },
  {
    id: 'jigdrop-progress-monotonic-save',
    file: 'src/components/games/JigDrop.jsx',
    mustContain: 'allowRegress',
    why: "JigDrop: saveProgress must be MONOTONIC. Boot does start = Math.min(p.current, TOTAL_LEVELS - 1) -> setIdx(start), and the persistence effect then writes current: idx -- the clamp reached disk ON THE HOME SCREEN, no win needed. TOTAL_LEVELS is a live binding (setCatalogueSize from the async OTA manifest, plus the RC difficulty-plan override) and genuinely shrank 222 -> 215 when duplicate source art was removed.",
  },
  {
    id: 'jigdrop-progress-heal-from-completed',
    file: 'src/lib/progressHeal.js',
    // The marker used to be just 'function healCurrent' in JigDrop.jsx — it proved the heal EXISTED,
    // not that it was right, and waved through `p.current = top + 1` for seven weeks: `completed`
    // holds 1-based level ids, `current` a 0-based index, so every cold start skipped every player a
    // level (2026-08-08 → 2026-09-29). Pin the correct line and forbid the broken one.
    mustContain: 'if (top > p.current) p.current = top;',
    mustNotContain: 'p.current = top + 1',
    why: 'JigDrop: loadProgress must heal `current` upward from `completed` — to the highest won level id, which IS the 0-based index of the next level. `top + 1` pushes every returning player one level forward.',
  },
  {
    id: 'jigdrop-heal-used-not-copied',
    file: 'src/components/games/JigDrop.jsx',
    mustContain: "import { healCurrent } from '@/lib/progressHeal'",
    mustNotContain: 'p.current = top + 1',
    why: 'JigDrop must use the tested heal in lib/progressHeal.js, not an inline copy that can drift back to the off-by-one.',
  },
  {
    id: 'vault-mirror-never-lowers-pointer',
    file: 'src/lib/progressVault.js',
    mustContain: 'theirCur > mineCur',
    why: "The native vault mirror's monotonic guard compared only completed.length -- a save whose `current` was clamped down but whose completed[] was untouched has an EQUAL count, so it overwrote the vault's good pointer 1.2s later, defeating the backup that should have healed it. The guard must cover the POINTER too.",
  },
  {
    id: 'progress-monotonic-save',
    file: 'src/components/games/ArrowPuzzle.jsx',
    mustContain: 'allowRegress',
    why: "saveProgress must be MONOTONIC: it may never lower the persisted `unlocked` unless the caller explicitly passes allowRegress (Reset Levels/test paths). 2026-08-08 live incident: a level-915 player was permanently sawed to 892 by a clamp that persisted against a transiently-stale level count (evicted pack cache -> old bundle active at mount). Port healUnlocked + saveProgress(p,{allowRegress}) from Arrow.",
  },
  {
    id: 'progress-heal-from-completed',
    file: 'src/components/games/ArrowPuzzle.jsx',
    // Little Rescue moved its progress save out of the component (2026-09-25) so a test can drive it;
    // a checker that understands `alsoIn` accepts the marker there. Older checkers ignore the field.
    alsoIn: ['src/lib/progressSave.js'],
    mustContain: 'function healUnlocked',
    why: 'loadProgress must self-heal `unlocked` upward from the completed map (finishing level N proves N existed) — this is what retroactively repairs players already damaged by any past regression.',
  },
  {
    id: 'no-persisted-count-clamp',
    file: 'src/components/games/ArrowPuzzle.jsx',
    mustNotContain: 'const next = { ...prev, unlocked: cnt }; saveProgress(next)',
    why: "FORBIDDEN: persisting `unlocked` clamped to getLevelCount(). The active level set is resolved bundled-first, so the count is transiently the STALE SMALLER campaign whenever the pack cache is missing (WebView quota/eviction) — persisting a clamp against it destroys real progress. Clamp at RENDER time only (effUnlocked).",
  },
  {
    id: 'win-cap-never-regresses',
    file: 'src/components/games/ArrowPuzzle.jsx',
    mustNotContain: 'next.unlocked = Math.min(_cap, Math.max(next.unlocked',
    why: 'FORBIDDEN: min-outside-max in the win handler. With a stale small set active, winning ANY level rewrote unlocked to the stale count. Correct form caps the increment only: Math.max(next.unlocked, Math.min(_cap, won + 1)).',
  },
  {
    id: 'sound-resume-any-non-running',
    file: 'src/lib/sounds.js',
    mustContain: "!== 'running'",
    why: "AudioContext must resume on ANY non-running state (incl. iOS 'interrupted' after a fullscreen ad / app-switch), not just 'suspended' — else all sound stays dead until an app restart.",
  },
  {
    id: 'sound-revive-on-return',
    file: 'src/lib/sounds.js',
    mustContain: 'visibilitychange',
    why: 'Revive the audio context on visibility/focus return (after ads / app-switch); a bare resume() often needs a real gesture, so listen for it.',
  },
  {
    id: 'analytics-force-enable',
    file: 'src/lib/events.js',
    mustContain: 'setEnabled',
    why: 'Runtime FirebaseAnalytics.setEnabled(true) — highest-precedence guarantee against the IS_ANALYTICS_ENABLED=false class of bug that gave us ZERO iOS analytics for weeks.',
  },
  {
    id: 'analytics-static-import',
    file: 'src/lib/events.js',
    mustContain: 'import { FirebaseAnalytics }',
    why: 'STATIC import of the analytics plugin — a dynamic import() can silently fail to resolve in the iOS WebView, killing all iOS analytics + A/B exposure.',
  },
  {
    id: 'ios-analytics-collection-guard',
    file: 'package.json',
    mustContain: 'ensure-ios-analytics',
    why: "sync:ios must run ensure-ios-analytics.mjs — it FORCES IS_ANALYTICS_ENABLED (GoogleService-Info.plist) + FIREBASE_ANALYTICS_COLLECTION_ENABLED (Info.plist) to true on every iOS build (self-healing, survives cap sync) and hard-fails if the config is missing. Arrow shipped 1.6.9–1.6.11 with GA off at registration → ZERO iOS analytics/A-B for weeks; JigDrop's plist was found off too. This build-time guard makes that class of bug unshippable.",
  },
  {
    id: 'iap-strict-ownership',
    file: 'src/lib/iap.js',
    mustContain: 'storeOwnsRemoveAds',
    why: 'Remove Ads must count only completed (approved/finished) transactions — never grant when the payment sheet merely opens (the "cancel → ads still removed for free" bug).',
  },

  // ── AppLovin MAX mediation (iOS + Android) ──
  {
    id: 'ios-objc-mediation-linker',
    file: 'ios/App/App.xcodeproj/project.pbxproj',
    mustContain: '-ObjC',
    why: 'iOS OTHER_LDFLAGS must include -ObjC or the AppLovin mediation adapter classes (Google/Meta/Mintegral/Pangle/Unity/Vungle/IronSource) are dead-stripped → only AppLovin\'s own network fills ("only AppLovin shows ads on iOS").',
  },
  {
    id: 'applovin-ios-patch-wired',
    file: 'package.json',
    mustContain: 'patch-ios-applovin',
    why: 'cap sync REGENERATES the cordova AppLovin Package.swift and drops the SDK + 7 mediation adapters — patch-ios-applovin.mjs must run in sync:ios to re-inject them, else the archive fails "Missing package product AppLovinSDK".',
  },
  {
    id: 'android-applovin-mediation',
    file: 'android/app/build.gradle',
    mustContain: 'com.applovin.mediation',
    why: 'Android must declare the AppLovin mediation network adapters in build.gradle so all networks fill, not just AppLovin.',
  },

  // ── AppsFlyer attribution / native plugin loading ──
  {
    id: 'android-plugin-load-patch',
    file: 'scripts/build-aab.mjs',
    mustContain: 'patch-android-platforms',
    why: 'The AAB build must run patch-android-platforms.mjs — it strips the dangling capacitor.plugins.json entry (left by the ATT strip) that otherwise aborts ALL native plugin loading → AppsFlyer/Firebase/notifications silently dead → ZERO install attribution.',
  },
  {
    id: 'appsflyer-applaunch-event',
    file: 'src/lib/events.js',
    mustContain: 'AppLaunch',
    why: "Launch event must be the Narcade-standard 'AppLaunch' (not app_open) and fire AFTER AppsFlyer.initSDK — custom events before initSDK are dropped, breaking attribution/retention lineup across Narcade titles.",
  },
  {
    // THE 2026-07 JigArts iOS incident: three builds shipped with zero AppsFlyer events because the
    // initSDK field was spelled `appId` (lowercase d). The plugin's iOS native guard reads EXACTLY
    // "appID" — anything else logs "appID is missing", start() never runs, ZERO iOS attribution.
    // Invisible on Android (which uses the package name), so it survives every Android test.
    id: 'appsflyer-ios-appID-capital',
    file: 'src/lib/mobile.js',
    mustContain: 'appID:',
    mustNotContain: "appId: cfg('ios_app_id')",
    why: "AppsFlyer initSDK MUST pass the App Store id as `appID` (capital ID) — the `appId` typo silently kills ALL iOS AppsFlyer events while Android keeps working. Cost: 3 rebuilt iOS binaries (JigArts 2.1.12 b42/44/45).",
  },
  {
    id: 'ios-admob-app-id',
    file: 'ios/App/App/Info.plist',
    mustContain: 'GADApplicationIdentifier',
    why: 'iOS Info.plist must carry the AdMob app id (GADApplicationIdentifier) or Google mediation fails and can crash on launch. Note: the iOS AdMob id is DIFFERENT from the Android one (~suffix differs).',
  },
  {
    id: 'ios-att-usage-description',
    file: 'ios/App/App/Info.plist',
    mustContain: 'NSUserTrackingUsageDescription',
    why: 'ATT usage string must exist in Info.plist — without it the tracking prompt never shows, IDFA stays zeroed, and App Review rejects the binary.',
  },
  {
    id: 'ios-skadnetwork-ids',
    file: 'ios/App/App/Info.plist',
    mustContain: 'SKAdNetworkItems',
    why: 'SKAdNetworkItems must be present (AppLovin publishes the full list, ~150 ids) — without them iOS 14+ ad attribution is blind for every mediated network.',
  },
  {
    id: 'render-crash-boundary',
    file: 'src/main.jsx',
    mustContain: 'ErrorBoundary',
    why: "Every game mounts an ErrorBoundary at the root — a render/lifecycle crash otherwise blanks/freezes the screen with no trace (Arrow's S24 black-screen; a JigArts user's first launch frozen 'at loading' 2026-07-17). The boundary shows a restart card + reports app_crash.",
  },
  {
    // 2026-07-16 JigArts: the pack-1 OTA refresh handler applied the RAW CDN level, bypassing the
    // Level-Lab layer — level 1 rendered the player's dealt picture, then flipped to the default a
    // beat later ("shows one image, then changes to the puppy") and re-broke the no-repeat guarantee.
    id: 'jigsort-pack1-update-through-lab',
    file: 'src/components/games/JigSort.jsx',
    mustContain: 'const fresh = peekLevel(idx)',
    mustNotContain: 'const fresh = levels[idx % PACK_SIZE]',
    why: 'EVERY level the game shows must resolve through getLevel/peekLevel (the Level-Lab experiment layer). Applying raw pack data (e.g. in the onPack1Update OTA handler) swaps a dealt picture back to the default mid-play and can repeat a picture the player already saw.',
  },
  {
    // 2026-09-11 JigDrop: 1.0.47 shipped early_coach_max_per_level: 3, and lowering that default in
    // the next build would have reached nobody who already had the app.
    id: 'liveops-cache-stamp',
    file: 'src/lib/liveops.js',
    mustContain: 'STAMP_KEY',
    mustNotContain: 'return r ? JSON.parse(r) : {}',
    why: "The live-ops cache sits ABOVE DEFAULT_CONFIG in the spread and is NOT a list of operator changes: readRemoteConfig() records a value for EVERY key, and keys the RC template does not carry resolve through setDefaults to THAT BUILD'S defaults. So after an update the previous build's defaults outrank the new ones -- permanently on a device that never completes a fetch (offline, captive wifi, the 12s fetchTimeoutInSeconds). loadCache() must drop a blob whose stamp (an FNV hash of DEFAULT_CONFIG) is not this build's, and saveCache() must write the stamp. Guard: tests/liveops-cache-stamp.test.mjs in each game's prebuild.",
  },
  {
    id: 'ios-spm-identity-collision',
    file: 'scripts/patch-ios-spm.mjs',
    mustContain: 'capacitor-firebase-app',
    why: "Capacitor 8 is SPM-based, and SwiftPM derives a LOCAL package's identity from its folder's last path component -- so node_modules/@capacitor/app and node_modules/@capacitor-firebase/app both resolve to the identity 'app' and `xcodebuild` aborts before compiling anything: \"Conflicting identity for app\". `cap sync` regenerates ios/App/CapApp-SPM/Package.swift and re-introduces the clash every time, so the patch must run AFTER every sync, from the sync:ios script. Any game that adds @capacitor-firebase/app alongside @capacitor/app inherits this the first time someone tries an iOS build -- Atelier did, on its very first compile, and no gate upstream could see it because every one of them is about content or identity, not SwiftPM.",
  },
  {
    // 2026-10-13 JigDrop (bb8047b), ported 2026-10-22 to Arrow Sort Out, Take Me Out and Worm Maze.
    // Keyed to the bake module, so it holds the fix where it landed without blocking a game that has
    // not ported it yet; tests/liveops-baked.test.mjs in each game's prebuild checks the wiring.
    id: 'liveops-bake-string-false',
    file: 'src/lib/liveopsBake.js',
    mustContain: "value === 'false') return false;",
    why: "The offline live-ops snapshot must be typed like DEFAULT_CONFIG, not by RC's valueType: a template that stores a switch as STRING \"false\" baked the truthy string \"false\", so every device without Remote Config read the switch as ON. coerceLike() must map 'false' to the boolean false.",
  },
  {
    id: 'liveops-bake-skips-experiments',
    file: 'src/lib/liveopsBake.js',
    mustContain: 'EXPERIMENT_KEYS.includes(key) || ARM_KEY.test(key)',
    why: "experiments_active / experiments_defs / exp_<id>_arm must never be baked into the offline snapshot. Arrow's flat bake shipped experiments_active 'banner_onoff' (a STOPPED test), TMO's five ids and Worm Maze's three: every offline or pre-fetch device reported exposure to tests RC never randomised it into. The un-randomised offline player is the CONTROL arm, which is the default value.",
  },
  {
    // 2026-10-13 JigDrop, ported 2026-10-22 to Arrow Sort Out and Take Me Out (Worm Maze: N/A — since
    // c48051a Back costs a heart and stores no resume). Guard: tests/campaign-resume.test.mjs.
    id: 'campaign-resume-exact-match',
    file: 'src/lib/campaignResume.js',
    mustContain: 'saved.v !== RESUME_FORMAT || saved.key !== spec.key',
    why: 'A persisted campaign board may reopen ONLY on an exact key match (format + level + pack/picture identity): the same saved state on another pack version, another level or an edited board is a scrambled or unsolvable board. shouldRestore() must compare both the format version and the key, and anything else deals fresh and drops the slot.',
  },
];
