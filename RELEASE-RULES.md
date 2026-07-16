# RELEASE RULES — Arrow · JigArts · JigDrop

> **Why we kept making the same mistakes:** our three games are clones of one lineage. A fix made in
> one game silently doesn't exist in the others. The rules lived in chat messages and memory — and
> memory doesn't run at build time. **A lesson only counts when it becomes a build-blocking check.**
>
> **The one meta-rule:** *any mistake that happens twice must become a script the same day.*
> If a rule can't be scripted, it goes into the preflight's printed checklist so it's at least shown
> every time. A rule that exists only in a document WILL be violated — including the ones below.

## The enforcement system (what actually protects us)

| Layer | Tool | When it runs | What it stops |
|---|---|---|---|
| 1 | `scripts/critical-fixes.mjs` (central registry) + each game's `check-parity.mjs` | **every** build (prebuild) | clone drift — a fix present in one game, missing in another |
| 2 | `scripts/check-ios-preflight.mjs` (central) | every iOS build (`build:ios` / `sync:ios`) | value-level iOS bugs: empty App Store id, `appId` typo, wrong Firebase plist, version collisions, placeholder ad units |
| 3 | On-device proof checklist (printed by preflight) | before every store submit | "compiles ≠ works": events not arriving, networks not filling |
| 4 | This meta-rule | when any new bug is found | the same bug happening a third time |

Bypasses (`SKIP_PARITY_CHECK=1`, `SKIP_IOS_PREFLIGHT=1`) exist for experiments **only** — never for a
store build.

## The rules

### A. Clones & parity
1. **Arrow is the reference implementation.** When anything platform-level breaks in JigArts/JigDrop,
   *first* diff the same file against Arrow — the answer is usually already there, with a comment
   explaining it. (The AppsFlyer `appID` fix sat in Arrow's code, documented, for months while
   JigArts shipped 3 broken iOS builds.)
2. **Every cross-game fix gets a registry row** in `scripts/critical-fixes.mjs` — `mustContain` for
   required markers, `mustNotContain` for known-bug patterns. One row protects all three games forever.
3. **Cloning a game clones its bugs AND its identity.** After any clone: bundle id, Firebase
   `GoogleService-Info.plist`, AppsFlyer id, AdMob ids, splash, store links are all suspect until the
   preflight passes. (JigDrop carried JigArts' Firebase plist + bundle id in its iOS folder.)

### B. Attribution (AppsFlyer) — the repeat offender
4. **iOS field is `appID` (capital ID), never `appId`.** The plugin's iOS native guard reads exactly
   `appID`; the typo silently kills ALL iOS events while Android keeps working. *Enforced: registry
   row `appsflyer-ios-appID-capital` + preflight.*
5. **The iOS App Store numeric id must be set** (`CONFIG.iosAppId` + RC `ios_app_id`). Empty id =
   zero attribution + broken store deep links. Look it up:
   `curl 'https://itunes.apple.com/lookup?bundleId=<bundle>'` → `trackId`. *Enforced: preflight.*
6. **Events fire AFTER `initSDK`**, and the launch event is Narcade-standard `AppLaunch`. *Enforced:
   registry.*
7. **"It works on Android" proves nothing about iOS.** Attribution, plugins, and audio all have
   iOS-only failure modes. Never extrapolate.

### C. Ads (AppLovin MAX + AdMob)
8. **Ad units are per-app AND per-platform.** iOS units ≠ Android units; JigArts units ≠ Arrow units.
   *Enforced: preflight (presence, format, duplicates).*
9. **AdMob app id lives in the native shells** — `GADApplicationIdentifier` (Info.plist) and
   `APPLICATION_ID` (AndroidManifest) — and the iOS/Android values differ. *Enforced: registry + preflight.*
10. **iOS needs `-ObjC` ldflags + the applovin patch in `sync:ios`** or mediation adapters silently
    vanish → "only AppLovin fills". *Enforced: registry.*
11. **A network that initializes still needs dashboard setup** (enabled on the unit + its own iOS
    credentials in MAX). Verify with the in-app **📡 Mediation Debugger** (test mode), not hope.

### D. iOS builds
12. **Run the preflight before every archive** — it's wired into `build:ios`/`sync:ios`; don't archive
    from Xcode without having run the npm build first.
13. **Version discipline:** `MARKETING_VERSION` must be > live App Store version for a new release;
    equal is only for a re-upload with a bumped build number. *Enforced: preflight (online check).*
14. **Debug flags are ship-blockers:** AppsFlyer `isDebug: true` and any inspectable-WebView setting
    must be OFF in the store build. *Printed by preflight; flip before submit.*

### E. Verification — data or it didn't happen
15. **Never declare an integration "working" from code reading.** Proof is: events visible in the
    AppsFlyer console / BigQuery from a real device, ads actually rendering, the Mediation Debugger
    listing every network. The preflight prints this checklist after every green run.
16. **Test the FIRST-launch experience on a clean install** (delete app → install → open). ATT, consent,
    RC-before-first-render, and level-1 content bugs only reproduce on first run.
17. **Levels: bundled must equal live** before any binary ships (`sync-bundled-from-cdn` in the build;
    `check-levels-fresh` in Arrow). A binary with stale levels resurrects deleted content.

### F. When something breaks anyway
18. **Find the root cause before rebuilding.** Three JigArts binaries were built on guesses (ATT,
    Firebase configure) before the 5-minute Arrow diff found the real bug. A rebuild without a root
    cause is a coin flip.
19. **After the fix: add the guard (rule 0), then update the other two games the same day.**

---
*2026-07-16 — written after the JigArts iOS attribution incident. 14 registry checks + 12 preflight
checks now run on every build. When you add a game, copy `check-parity.mjs` in and wire the preflight
into its iOS build — day one.*
