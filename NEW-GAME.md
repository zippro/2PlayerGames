# New Game Playbook

Every game we ship is a clone of the same shell (home · daily · league · hints · ads · store · analytics) with a different mechanic. The mistakes repeat because **identity is scattered** across native files and **external console setup gets forgotten**. This playbook makes both impossible to get wrong: identity lives in one registry, and every console step maps to an automated check that proves it's done.

**The rule: a new game isn't "ready" until `node scripts/audit-integrations.mjs --game <key>` is green.** Don't trust memory. Run the audit.

---

## The system (how the pieces fit)

| Piece | What it does | File |
|---|---|---|
| **Registry** | One entry per game — every identifier (bundle, Firebase project, BQ dataset, admin slug). All tooling reads it. | `games.mjs` |
| **Scaffolder** | Clones the template, writes every identifier from the registry (no blind find-replace), drops loud placeholder configs, wires guards. | `scripts/new-game.mjs` *(phase 2)* |
| **This playbook** | The external console steps, in order, each with its gotcha + how to verify. | `NEW-GAME.md` |
| **Audit** | Reads the registry, checks the real files + live BigQuery. The gate. | `scripts/audit-integrations.mjs` |
| **Guards** | Prebuild hard-fails: cross-game fixes, iOS version, iOS analytics on, level freshness. | `scripts/critical-fixes.mjs`, `check-*.mjs`, `ensure-ios-analytics.mjs` |

---

## Step 0 — Register the game

Add one entry to **`games.mjs`**. This is the source of truth every tool reads.

```js
{ key: 'newgame', name: 'New Game', dir: 'newgame',
  bundle: { android: 'com.nar.newgame', ios: 'com.nar.newgame' },
  firebaseProject: 'newgame-puzzle', bqDataset: '',   // dataset auto-detected once BQ export exists
  adminSlug: 'newgame', rcPrefix: 'newgame',
  live: { android: false, ios: false } }               // flip to true ONLY when that store build is approved
```

> ⚠ **Pick the bundle once, forever.** A Play/App Store package can never change after the first upload. Use the `com.nar.*` namespace.

---

## Step 1 — Scaffold the code

Clone the canonical template (**Arrow** — the most complete, all guards present) into `~/<dir>` and rewrite identity **from the registry**, not by hand.

- Bundle id in `capacitor.config.*`, `android/app/build.gradle` (namespace + applicationId), `ios/App/App.xcodeproj/project.pbxproj` (`PRODUCT_BUNDLE_IDENTIFIER`), and the Android package dir (`android/app/src/main/java/<pkg>/…` + the `package` line in `MainActivity`).
- App display name, `rcPrefix` on Remote Config keys, `bqDataset`/project in the admin's `*-firebase.js`.

> ⚠ **The stale-identifier trap (this bit JigDrop):** blind find-replace missed the **iOS bundle** (shipped as `com.jigarts.puzzle`) and left `google-services.json` carrying the **old app's `mobilesdk_app_id`** — Firebase inited but attribution/push were dead. The scaffolder drives every one of these from the registry so none can be missed. Until it exists, work this list explicitly and let Step 3's audit catch what you missed.

---

## Step 2 — External console setup (the part that gets forgotten)

Do these **in order**. Each one has burned us before — the ⚠ is the exact mistake.

### 2a · Firebase project
1. Create the Firebase project matching `firebaseProject`.
2. Register the **Android app** (its `bundle.android`) → download the **real** `google-services.json` → replace the placeholder. *(Verify: audit "Android Firebase config present".)*
3. Register the **iOS app** (its `bundle.ios`) → download the **real** `GoogleService-Info.plist`.
4. **⚠ TURN ON Google Analytics for the project — this is the #1 mistake.** Arrow shipped iOS for 2 weeks with GA off (`IS_ANALYTICS_ENABLED=false`) → ZERO iOS analytics/A-B. The `ensure-ios-analytics.mjs` guard now forces the plist flags on, but the **console GA toggle must be ON** or nothing collects. *(Verify: audit "GA collection ENABLED".)*
5. **Link BigQuery export** (Project Settings → Integrations → BigQuery). Data appears the **day after** linking. *(Verify: audit "events flowing" once there are users.)*
6. Storage bucket + CORS + public-read on the OTA path (`/<game>/**`) — mirror the existing games.

### 2b · AppLovin MAX (ads + revenue)
1. Create the AppLovin app for **each** platform's bundle → get the **SDK key**.
2. Create 3 ad units: **banner · interstitial · rewarded**, per platform. Put the unit ids in the app config.
3. **⚠ Mediation must be wired both sides or "only AppLovin shows ads":** iOS needs `-ObjC` in `OTHER_LDFLAGS` (else adapters are dead-stripped) **and** `patch-ios-applovin` in `sync:ios` (cap sync drops the SDK Package.swift); Android needs the `com.applovin.mediation` adapters in `build.gradle`. *(Verify: audit "AppLovin" rows — all three.)*

### 2c · AppsFlyer (attribution)
1. Register the app (per platform) → **dev key**.
2. **⚠ Custom events must fire AFTER `initSDK`, and the launch event is `AppLaunch` (not `app_open`).** *(Verify: audit "AppsFlyer AppLaunch".)*

### 2d · In-app purchase
1. Create the products (at minimum `<rcPrefix>_remove_ads`) in Play Console + App Store Connect.
2. **⚠ Remove Ads must grant only on a *completed* transaction** (`storeOwnsRemoveAds`) — never when the sheet merely opens. *(Verify: audit "IAP strict ownership".)* Can't be tested on a sideloaded APK — needs a Play track + license tester.

### 2e · Live-ops backend + admin Publish button — **ONE COMMAND**
> **Prereq (manual, billing):** the Firebase project must be on the **Blaze** plan (Cloud Functions need it). Do that once in the console, then:
```
npm run setup:liveops <game-key>      # e.g. take-me-out
```
This automates the entire dance that used to be done by hand for every game (and kept breaking): creates the **Web app** + reads its config, enables the needed **APIs**, turns on **Email/Password auth**, `npm install` + **deploys the functions** (retries past the transient 409 bucket race), grants **`allUsers` run.invoker** on every function — *the callable "✗ INTERNAL" fix, which Firebase-auth still gates in-app* — writes the web config into `arrowadmin/admin/<slug>-firebase.js` + the real Android app id into `<slug>-values.html`'s `APP_IDS`, and **verifies** the publish endpoint is reachable. Idempotent — safe to re-run (use `--skip-deploy` to skip the slow step). After it: commit+push arrowadmin, sign in once as `zippro@gmail.com` (account self-creates; session persists), Publish works.
> **⚠ The traps this replaces:** admin pointed at a never-created placeholder project (TMO's `takemeout-puzzle`); functions deployed **INTERNAL** → red ✗ next to the auth pill, Publish 403s; RC key unpublished → device reads `''` over the baked default. Registry `firebaseProject` must be the **real** project id.
> Also update `functions/index.js` `APP_IDS` / `PLATFORM_CONDITIONS` to the new app ids if the functions bake them, or every device lands in the RC default/control arm.

### 2f · Admin dashboard (arrowadmin)
- Add the per-game pages + the **Live Game embed** (build the game's `dist` → copy into `arrowadmin/admin/<slug>-game` → push). **⚠ A stale embed = the old game's build** (JigDrop's Live Game showed JigArts until rebuilt).
- `*-firebase.js` project/web-config is wired by `setup:liveops` (2e); still set the **BQ dataset** there once the BigQuery export exists.

### 2g · Store listings
- Play Console + App Store Connect listings. The package/bundle is **permanent** post-upload.

---

## Step 3 — Verify (the gate)

```
node scripts/audit-integrations.mjs --game <key>
```

Every ✅ is proof, read from the real file or live BigQuery — not a claim. It must be green except the "no events / not launched yet" warnings, which clear once real users arrive. **Do not ship on a red row.**

---

## Step 4 — First build & ship

- Android: `npm run build:aab` · iOS: `npm run build:ipa`. The prebuild guards run automatically: cross-game critical fixes (`check-parity`), iOS version-train collision (`check-ios-version`), **iOS analytics forced on** (`ensure-ios-analytics`), level freshness (`check-levels-fresh`).
- After the store build is **approved**, set that platform's `live` flag to `true` in `games.mjs`. Now the audit will treat "no events" on it as a real failure, not pre-launch silence — so a future regression that kills analytics gets caught immediately.

---

## The one-line mental model

> **Identity → `games.mjs`. Setup → this playbook. Proof → the audit. Never ship a red row.**
