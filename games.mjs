// ─────────────────────────────────────────────────────────────────────────────
// CENTRAL GAME REGISTRY — the ONE source of truth for every game's identity.
//
// The whole "same problems every new game" pain comes from identity being scattered:
// the bundle id lives in capacitor.config + gradle + pbxproj + a package dir; the
// Firebase project id lives in a plist + google-services.json + functions + an
// analytics script; the BQ dataset lives in a build script + an admin firebase.js.
// Clone-and-find-replace always misses one, and it ships stale (JigDrop shipped with
// the iOS bundle still com.jigarts.puzzle and google-services carrying JigArts' app id).
//
// So: every identifier lives HERE, once. Tooling reads this instead of hardcoding —
// audit-integrations.mjs, the analytics builders, and the new-game scaffolder. Adding
// a game = add one entry below, then work NEW-GAME.md and let the audit verify it.
//
//   import { GAMES, game } from './games.mjs'
//   game('arrow').firebaseProject   // 'arrow-sort-out'
//
// `live` = is this game PUBLISHED on that platform? The audit uses it to tell a real
// failure (live game, no events = broken) from "not launched yet" (expected silence).
// Flip a platform to true the moment its store build is approved.
// ─────────────────────────────────────────────────────────────────────────────

export const GAMES = [
  {
    key: 'arrow',
    name: 'Arrow Sort Out',
    dir: 'arrow-sort-out',                 // folder under $HOME
    bundle: { android: 'com.arrow.sortout', ios: 'com.arrow.sortout' },
    firebaseProject: 'arrow-sort-out',
    bqDataset: 'analytics_542727652',      // fallback; tooling auto-detects the real analytics_* per project
    adminSlug: 'arrow',                    // arrowadmin page prefix (Live Game embed, per-game admin)
    rcPrefix: 'arrow',                     // Remote Config key namespace
    live: { android: true, ios: false },   // Android live (~17k users); iOS built (1.6.12) but not yet published
  },
  {
    key: 'jigarts',
    name: 'Jigsaw Christmas',
    dir: 'jigsort',                        // internal code id stays "jigsort"; display name is JigArts
    bundle: { android: 'com.jigarts.puzzle', ios: 'com.jigarts.puzzle' },
    firebaseProject: 'jigarts-puzzle',
    bqDataset: 'analytics_543243078',
    adminSlug: 'jigsort',
    rcPrefix: 'jigsort',
    live: { android: true, ios: false },   // Android live (~2k users); iOS compiles, signing pending
  },
  {
    key: 'jigdrop',
    name: 'JigDrop',
    dir: 'jigdrop',
    bundle: { android: 'com.nar.jigdrop.puzzle', ios: 'com.jigarts.puzzle' }, // ⚠ iOS bundle still the JigArts leftover — fix when iOS ships
    firebaseProject: 'jigdrop-puzzle',
    bqDataset: 'analytics_544373233',
    adminSlug: 'jigdrop',
    rcPrefix: 'jigdrop',
    live: { android: false, ios: false },  // pre-launch (only dev-test events so far)
  },
  {
    key: 'takemeout',
    name: "Take Me Out",
    dir: 'takemeout',
    bundle: { android: 'com.nar.takemeout', ios: 'com.nar.takemeout' },
    firebaseProject: 'take-me-out-62e81',  // the REAL project (the old 'takemeout-puzzle' was never created)
    bqDataset: '',
    adminSlug: 'takemeout',
    rcPrefix: 'takemeout',
    live: { android: false, ios: false },
  },
  {
    key: 'foilcut',
    name: 'Foil Cut',
    dir: 'foilcut',                        // the NATIVE SHELL, ~/foilcut -- it builds the game out of the dev master rather than vendoring a copy
    web: true,                             // also ships as a single html built by scripts/build-foilcut-artifact.mjs
    bundle: { android: 'com.nar.foilcut', ios: 'com.nar.foilcut' },
    firebaseProject: '',                   // NOT PROVISIONED -- live-ops reads admin/foilcut-data/liveops.json until a Blaze project exists
    bqDataset: '',
    adminSlug: 'foilcut',
    rcPrefix: 'foilcut',
    live: { android: false, ios: false },
  },
  {
    key: 'bussort',
    name: 'Bus Sort',
    dir: 'TempNar-BusSort',                // UNITY game — sparse checkout of github.com/Narcade/TempNar branch BusSort_Release_1.1.0; no web shell, admin-only tooling
    unity: true,                           // audit checks the Unity checkout's own configs, not the web-shell paths
    bundle: { android: 'com.nar.bussort', ios: 'com.nar.bussort' },
    firebaseProject: 'bus-sort-63e21',     // project number 700226239222 (read from the branch's google-services.json)
    bqDataset: '',                         // auto-detected once the BigQuery export is linked
    adminSlug: 'bussort',
    rcPrefix: 'bussort',
    live: { android: false, ios: false },  // flip when the store build is approved
  },
  {
    key: 'followrabbits',
    name: 'Follow Rabbits',
    dir: 'TempNar-FollowRabbits',          // UNITY game — sparse checkout of github.com/Narcade/TempNar branch FollowRabbits_Release_1.1.0; no web shell, admin-only tooling
    unity: true,                           // audit checks the Unity checkout's own configs, not the web-shell paths
    bundle: { android: 'com.nar.followrabbits', ios: 'com.nar.followrabbits' },
    firebaseProject: 'follow-rabbits',     // project number 432776343515 (read from the branch's google-services.json)
    bqDataset: '',                         // auto-detected once the BigQuery export is linked
    adminSlug: 'followrabbits',
    rcPrefix: 'followrabbits',
    live: { android: false, ios: false },  // flip when the store build is approved
  },
  {
    key: 'wormmaze',
    name: "Worm Maze",
    dir: 'wormmaze',
    bundle: { android: 'com.nar.wormmaze', ios: 'com.nar.wormmaze' },
    firebaseProject: 'worm-maze',
    bqDataset: '',
    adminSlug: 'wormmaze',
    rcPrefix: 'wormmaze',
    live: { android: false, ios: false },
  },
  {
    key: 'littlerescue',
    name: 'Little Rescue',
    dir: 'little-rescue',                  // forked from wormmaze on 2026-09; every identity below was re-keyed
    bundle: { android: 'com.alb.littlerescue', ios: 'com.alb.littlerescue' },   // capacitor.config.json + GoogleService-Info.plist
    // The live project is little-rescue-dd5f1 (.firebaserc, both Firebase app configs, functions). The
    // first project, `little-rescue` (number 170549989683, 2026-09-22), was retired — don't point at it.
    firebaseProject: 'little-rescue-dd5f1',
    bqDataset: 'analytics_556595551',      // GA4 property 556595551 of little-rescue-dd5f1 (functions/index.js BQ_DATASET)
    adminSlug: 'littlerescue',
    rcPrefix: 'littlerescue',              // IAP ids: littlerescue_remove_ads, littlerescue_coins_*
    live: { android: false, ios: false },
  },
  {
    key: 'vikidoku',
    name: "Vikidoku",
    // EXTERNAL: Vikidoku is NOT built from this studio's Arrow web shell. It is its own shipping
    // product — github.com/Narcade/vikidoku, one self-contained index.html, its own AdsBridge,
    // its own CI (android.yml ships to Play on every push to main) and its own store pipeline.
    // There is no local `dir` to audit; the console embeds the game's own build instead
    // (arrowadmin/scripts/sync-vikidoku-game.mjs). Don't scaffold or clone it into the shell.
    external: true,
    repo: 'https://github.com/Narcade/vikidoku.git',
    bundle: { android: 'com.nar.vikidoku', ios: 'com.nar.vikidoku' },
    // ⚠ The real project. A decoy `vikidoku-puzzle` was created here by mistake in Aug 2026 and
    // deleted — if you ever see that id again, it is wrong.
    firebaseProject: 'vikidoku-24507',       // project number 109931002069
    bqDataset: '',                           // set once someone with access links the BigQuery export
    adminSlug: 'vikidoku',
    // The game's Remote Config keys are its OWN camelCase schema (adsEnabled, interStartLevel,
    // dailyUnlockLevel …) — NOT this shell's `<prefix>_snake_case` convention. There is no prefix.
    rcPrefix: '',
    live: { android: true, ios: false },     // LIVE on Google Play
  },
  {
    key: 'arrowcube',
    name: "Arrow Cube",
    dir: 'arrowcube',
    // Real shipped id (android/app/build.gradle applicationId) — NOT the com.nar.arrowcube the
    // early scaffold guessed; registering that in a network yields zero attribution.
    bundle: { android: 'com.nar.arrows3d', ios: 'com.nar.arrows3d' },
    firebaseProject: 'arrows-cube-3d',
    bqDataset: 'analytics_550199927',
    adminSlug: 'arrowcube',
    rcPrefix: 'arrowcube',
    live: { android: false, ios: false },
  },
  {
    key: 'atelier',
    name: 'Atelier',
    dir: 'atelier',
    // ⚠ NOT YET UPLOADED ANYWHERE, so this id is still changeable — and it stops being
    // changeable the moment the first build reaches a store. Confirm the product name before
    // that upload, not after. (ArrowCube shipped as com.nar.arrows3d while the scaffold had
    // guessed com.nar.arrowcube: zero attribution until someone noticed.)
    bundle: { android: 'com.nar.atelier', ios: 'com.nar.atelier' },
    // The REAL id the console created. Firebase appended a suffix because 'atelier' was taken —
    // which is exactly why this was left empty until the download existed rather than guessed.
    firebaseProject: 'atelier-65995',   // project number 824165548581
    bqDataset: '',                           // auto-detected once the BigQuery export is linked
    adminSlug: 'atelier',
    rcPrefix: 'atelier',                     // IAP ids: atelier_remove_ads, atelier_coins_*
    live: { android: false, ios: false },
  },
  {
    key: 'ringrescue',
    name: "Rescue Rings",
    dir: 'ring-rescue',
    bundle: { android: 'com.nar.rescuering', ios: 'com.nar.rescuering' },   // Narcade, App Store "Rescue Rings" 6823538153
    firebaseProject: 'rescue-rings',
    bqDataset: '',
    adminSlug: 'ringrescue',
    rcPrefix: 'ringrescue',
    live: { android: false, ios: false },
  },
  {
    key: 'fusecity',
    name: "Fuse City",
    dir: 'fusecity',                       // scaffolded from ringrescue 2026-10-21; game = the prototype (scripts/sync-prototype.mjs)
    bundle: { android: 'com.nar.fusecity', ios: 'com.nar.fusecity' },   // Narcade, App Store "Fuse City" Apple ID 6825320434
    appStoreId: '6825320434',
    firebaseProject: 'fuse-city',          // project number 592819399577
    bqDataset: '',
    adminSlug: 'fusecity',
    rcPrefix: 'fusecity',
    live: { android: false, ios: false },
  },
  {
    key: 'linefill',
    name: "Line Fill",
    dir: 'linefill',
    bundle: { android: 'com.nar.linefill', ios: 'com.nar.linefill' },
    firebaseProject: 'line-fill-e6b59',      // project number 903362830943
    bqDataset: '',
    adminSlug: 'linefill',
    rcPrefix: 'linefill',
    live: { android: false, ios: false },
  },
  {
    key: 'minigolfjourney',
    name: "Mini Golf Journey",
    dir: 'minigolfjourney',
    bundle: { android: 'com.nar.minigolf', ios: 'com.nar.minigolf' },
    firebaseProject: 'mini-golf-journey-4722b',
    iosAppId: '6827017186',
    bqDataset: '',
    adminSlug: 'minigolfjourney',
    rcPrefix: 'minigolfjourney',
    live: { android: false, ios: false },
  },
  {
    key: 'popaway',
    name: "Pop Away",
    dir: 'popaway',
    bundle: { android: 'com.alb.popaway', ios: 'com.alb.popaway' },
    firebaseProject: 'pop-away---balloon-jam',
    iosAppId: '6827020773',
    bqDataset: '',
    adminSlug: 'popaway',
    rcPrefix: 'popaway',
    live: { android: false, ios: false },
  },
  {
    key: 'catcut',
    name: "Cat Cut",
    dir: 'catcut',
    bundle: { android: 'com.nar.catcut', ios: 'com.nar.catcut' },
    firebaseProject: 'cat-cut---slice-match',
    bqDataset: '',
    adminSlug: 'catcut',
    rcPrefix: 'catcut',
    live: { android: false, ios: false },
  },
];

export const game = (key) => GAMES.find((g) => g.key === key) || null;
