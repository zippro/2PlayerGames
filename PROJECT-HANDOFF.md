# Project Handoff — Arrow Sort Out & JigArts (Narcade)

_Read-this-first context for anyone (or any new Claude session) continuing these two mobile games.
Deep detail for every topic below lives in the Claude memory files at
`~/.claude/projects/-Users-narcadeteknolojiltd-sti--2PlayerGames/memory/` (40 notes, indexed in `MEMORY.md`)._

---

## 0. CRITICAL — do not lose these (no backup exists)

| Thing | Location | Why it's critical |
|---|---|---|
| **Arrow release keystore** | `arrow-sort-out/android/keystore/upload.jks` + `android/keystore.properties` | The upload signing key. **Lose it → you can never update the app on Google Play again.** Gitignored, on this Mac only. |
| **Arrow app source** | `~/arrow-sort-out/` | **Local git repo with NO remote.** A `git clone` gets nothing — the folder itself must be copied/backed up. |
| **JigArts app source** | `~/jigsort/` | **Also local-only, no remote.** Same risk. (Its keystore too, if publishing.) |
| **Firebase config** | `arrow-sort-out/android/app/google-services.json` | Gitignored; needed to build. |
| **Reserve levels** | `2PlayerGames/lib/reserveLevels.js` | Untracked; the held-back level pool (incl. the traced "bear" level id 135). |

Everything else (2PlayerGames, arrowadmin) is on GitHub and safe.

---

## 1. Where everything lives

| Folder | What it is | Git remote |
|---|---|---|
| `~/arrow-sort-out` | **Arrow Sort Out** — the shipping Android/Capacitor game | none (local only) |
| `~/2PlayerGames` | Level tooling, admin source, analytics, build scripts, the `arrow-level-builder` skill | `github.com/zippro/2PlayerGames` |
| `~/arrowadmin` | Admin dashboard (levels/liveops/analytics/push), deployed on **Vercel**; also hosts the JigArts web build | `github.com/zippro/arrowadmin` |
| `~/jigsort` | **JigArts** — the second game (picture-sort) | none (local only) |

---

## 2. Arrow Sort Out

- **Stack:** Capacitor 8 + React 19 + Vite. Package **`com.arrow.sortout`**. Ads via **AppLovin MAX**.
- **Shipped:** versionName **1.8.5**, versionCode **100** (clean, diagnostic-free release).
- **Build the AAB (needs JDK 21 — your default `java` is 17, but `android/gradle.properties` pins 21):**
  ```
  cd ~/arrow-sort-out
  npx vite build && npx cap sync android && node scripts/patch-android-platforms.mjs \
    && android/gradlew -p android clean bundleRelease assembleRelease
  ```
  (`npm run build:aab` exists but its Firebase Remote-Config fetch can fail — the manual path above is reliable. `clean` is mandatory: an interrupted gradle build silently ships a STALE `MainActivity.class` and drops native fixes — always `dexdump` to confirm native changes landed.)
- **Signing:** release-signed from `android/keystore/upload.jks` (falls back to debug if the keystore is absent).
- **Levels:** OTA — a bundled baseline + version-gated cloud packs (Remote Config `levels_pack_*`). Edit in the admin Level Editor → publish. After ANY level change run `node scripts/push-levels.mjs` (publishes to `zippro/arrowadmin` → dashboard). Difficulty is per-10-block (2–3 hard levels per block); rerun `scripts/assign-difficulty.mjs` after geometry changes.
- **Monetization:** interstitials + rewarded (clue/heart) + bottom banner (all Remote-Config gated); "Remove Ads" is a real Play IAP (`arrow_remove_ads`, fires `af_purchase`). Can't be tested on a sideloaded APK — needs a Play track + license tester.
- **Attribution/analytics:** AppsFlyer (launch event is **`AppLaunch`**, custom events must fire AFTER `initSDK`; dev key shared across Narcade apps). Firebase → BigQuery → dashboard Analytics tab.
- **iOS:** EU consent CMP, privacy + rate gates, per-platform liveops split — done + deployed. Native plugins are per-OS gated (ATT is iOS-only, stripped from Android by `patch-android-platforms.mjs`).

### The problems worth knowing (Arrow)
- **⭐ Samsung "gameplay renders smaller / ~80% box" (the big saga).**
  Cause: **Samsung Game Booster / GOS downscales the render surface** on QHD+ devices (dpr 3.75→2.8125). It ignores every app opt-out by design.
  **Status: the box is SOLVED** — steady-state the game fills the screen even when downscaled, via **native `MainActivity.setUseWideViewPort(false)`** (layout viewport tracks the visible width) + a **CSS low-pass "fill"** in `src/main.jsx` (`fillDownscaledViewport`, scales `#root` by visual/layout with damping + a ~0.75s debounce so it never wobbles/blinks). Verified on-device (vv==client, fill 1.000).
  **Residual (shipped, accepted):** a faint resize *flicker* during GOS's resolution switches — that's GOS scaling the surface *below* the app (the web layer is provably constant), unreachable by any app code. Niche: only QHD+ Samsung + GOS active; Samsung ships FHD+ by default so most users never see it.
  **DO NOT re-try** (all failed): keep-alive frame-pump, viewport-meta-width (feedback loop), `game_mode_config`, 1:1 fill tracking (wobbles), `preferredDisplayModeId` + `setSustainedPerformanceMode`. Only untried lever = Samsung GameSDK (low odds — it's a perf hint, not a resolution opt-out). Diagnostic bar is `DEV`-only in `main.jsx`; re-add `|| Capacitor.getPlatform()==='android'` to get the on-screen numbers back.
- **Fullscreen / black-bar fix:** 4 coordinated layers (CSS cap gate + `.native` class + MainActivity `requestLayout` + ArrowPuzzle ResizeObserver). Remove any one → regresses.
- **Boot never-hangs:** time-boxed splash gate + ErrorBoundary so a wedged native init or render crash can't trap a black screen.
- **Plugin-load fix:** the ATT-strip patch must also remove the dangling `capacitor.plugins.json` entry, or ALL native plugins silently fail to load (killed install attribution once).

---

## 3. JigArts

- **⚠ NAMING RULE:** always call it **"JigArts"** in conversation (never "JigSort"/"JigsArt"). The internal code id stays `jigsort`/`JigSort` — don't rename those.
- **What it is:** picture-sort game cloned from Arrow (swap tiles + merge/lock). Package **`com.jigarts.puzzle`**, at `~/jigsort` (v1.0.0). Ads via **AppLovin MAX** (not AdMob).
- **Build:** `cd ~/jigsort && npm run build:aab` (signing + JDK 21 ready). After ANY JigArts game-code change: rebuild + copy `dist` → `~/arrowadmin/admin/jigsort-game` + push (the dashboard "Live Game" must reflect it every time).
- **Key know-hows:**
  - **CDN CORS header** on `/jigsort/**` is CRITICAL — it's what lets levels 13+ load anywhere. Don't remove it.
  - **Mobile perf:** binary trimmed 11→4.8MB (vite build-prune, needs the CDN base default), non-blocking launch (no RC wait), 3-layer cached canvas renderer for smooth drag.
  - **Android publish audit:** fixed the clone-leftovers before publish (ATT plugin-load killer, `app_open`→`AppLaunch`, missing `level_start`/`level_complete` + `arrow:levelWin`, `arrow_remove_ads`→`jigsort_remove_ads`, OTA fallback + version cache-bust).
  - **Consent/SDK parity** with Arrow (AppLovin CMP OFF + own PrivacyGate). Remaining TODOs: iOS ad-unit + iosAppId.
  - Home/theme/calendar/profile redesign done; level like/dislike ratings → BigQuery; Level Editor drag-reorder; banner shows only on the live board.
  - Hidden QA test panel (web only): Settings → tap Sounds 5× → password `nar`.

---

## 4. Shared infrastructure

- **Ads:** AppLovin MAX (core bidding adapters: Google, Meta, Mintegral, Pangle, Unity, Vungle, ironSource) — each also needs enabling in the MAX dashboard.
- **Attribution:** AppsFlyer (Narcade account, launch = `AppLaunch`). **Analytics:** Firebase → BigQuery (dataset `analytics_542727652`) → `dashboard/data.js`.
- **Admin dashboard** (`arrowadmin`, Vercel, Firebase Auth gate): Level Editor, Live-ops values, Bundle Publisher, Live Game preview, Backups (IndexedDB rolling snapshots), Playable Ads, Push (FCM topic + scheduled daily), Analytics, Reserve pool. Cloud Functions (`publishPack`, `setLiveopsValues`) on Blaze.
- **Platform matrix:** Android vs iOS vs EEA — native plugins gated per-OS; GDPR CMP is EEA-geo-auto.
- **A/B testing (planned):** admin-driven Remote-Config-condition experiments + Firebase/BigQuery ARPU/retention, per-platform.

---

## 5. Gotchas learned the hard way
- **Always `gradlew clean`** for native changes (stale `MainActivity.class` bug) and **dex-verify** they landed.
- **Always push levels** after building (`scripts/push-levels.mjs`) — the user wants the dashboard in sync every time.
- **Always refresh Live Game** after any JigArts change (rebuild + copy dist + push).
- **versionCode collisions:** several codes (38, 56…) are already used on Play — bump well clear (Arrow is at 100).
- **League is fake** (generated opponents, scaled per-player, per-install seed) — keep it undetectable; no bot tells in the bundle.

---

## 6. Continuing on a new Claude account (same Mac)
Nothing to migrate — run `/login` with the new account and keep working in these same folders. The Claude **memory persists** (it's keyed by folder path, not account), so a fresh session already knows all of the above. Just say _"continue the Arrow Sort Out project"_ and it'll be up to speed.

## ART ISOLATION RULE (after the Take Me Out Christmas incident, 2026-08-12 → 09-04)
Take Me Out streamed campaign pictures from JigArts' live folder `jigsort/img/level-N.webp`. JigArts reskinned
that folder to Christmas IN PLACE and TMO players saw Christmas art for three weeks. Rules, enforced by
`scripts/check-art-isolation.mjs` (runs daily from `~/.config/arrow-analytics/refresh.sh`, hard-fails):
1. A game references ONLY its own art folders (TMO: `jigsort/tmo-img|tmo-extra|tmo-art|tmo-daily`). Copy art into
   the game's folder before assigning it. Never `jigsort/img`, `generated`, `stock`, `reserve`, `daily`.
2. Never overwrite art files in place for a reskin — publish to a new folder/version and switch the pointer.
3. After publishing new pictures: `node scripts/check-art-isolation.mjs --init` (re-record the md5 manifest), then a
   plain run must print OK. Before claiming what players see, read the resolver (`tmoImages.js` BUNDLED_MAX).
4. DAILIES: a published month's boards carry `image` + `title` (TMO daily cards live in `jigsort/tmo-daily/<month>/`).
   `saveDailySet` now merges a day's existing `image`/`title` into any incoming board that omits them, so board
   rebuild scripts (`scripts/_daily-push-working*.mjs`, `publish-daily.mjs`) cannot wipe them; the guard fails if
   the current month has a day without a picture. Never send `image: null` unless you mean to clear it.
