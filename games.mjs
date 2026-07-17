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
    name: 'JigArts',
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
    firebaseProject: 'takemeout-puzzle',
    bqDataset: '',
    adminSlug: 'takemeout',
    rcPrefix: 'takemeout',
    live: { android: false, ios: false },
  },
];

export const game = (key) => GAMES.find((g) => g.key === key) || null;
