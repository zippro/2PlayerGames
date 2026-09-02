# ATELIER — Project Plan

_Narcade game #10. Design detail lives in **ATELIER-GDD.md**; this file is schedule, status and
decisions. Art pipeline: `~/atelier-spike` (git, 22 files). Registry: `games.mjs` → `atelier`._

---

## WHERE WE ARE — 31 Aug 2026

**Phase 0 done. Phase 1 is playable end to end.**

```
Phase 0  ████████████████████  100%   art pipeline proven, 6 room plates, photoreal locked
Phase 1  ███████████████████░   95%   content, loop and picture all verified; two studies remain
Phase 2  ███████████████████░   97%   §7.4 complete (surfaces · nudge · multi-plate · palette lock · two clients), Showcase live on a real backend, gems→coins; store readiness and device fps to go
Phase 3  ░░░░░░░░░░░░░░░░░░░░    0%   soft launch, TR/PL/PH
Phase 4  ░░░░░░░░░░░░░░░░░░░░    0%   global
```

**2026-09-02 (later).** The four things the Venue diff listed as *deliberately not built* are now
built, and the difficulty ladder in GDD §7.4 is complete.

**The surface layer.** Every room gained three slots — wall paint, flooring, and the hour of the
day — introduced as REQUIREMENTS on the GDD's own schedule (wall from commission 3, hour from 7,
floor from 8), because a permanently optional feature is one most players never find. Paint and
flooring render as a luminance-preserving tint through **authored per-room masks**; the hour is a
multiply-and-lift grade over the whole card. The automatic masks that were judged *do not ship* are
still not shipped: all twenty masks were traced by hand against gridded plates, and every one was
composited and looked at. `check-render` now paints a board and fails if the masks do not move
pixels — which makes it the one gate that can see this feature failing by doing nothing at all.

**Two corrections the real pixels forced.** The spike's tint formula turns a polished walnut floor
into beaten copper: a reflection takes the colour of the light, not of the surface. Luminance is now
split at the mean, diffuse toward the target and specular toward white. And the parlour's first door
mask was the width of its whole right wall, so the wall it was meant to cut a door out of was never
painted at all. Both were invisible in the numbers and obvious in a composite.

**A defect the masks exposed.** Tracing where each floor starts revealed that the depth band — one
range measured off six rooms and applied to ten — let **24 anchors sit above their room's floor
line**, which is why furniture visibly hovered (unmissable on a small Showcase card). Each room now
derives `depthBand` from its own floor mask; 14 anchors were mechanically settled, and
`settle-anchors` **rolls a room back rather than ship one it made worse** — three rooms have a floor
too shallow for the arrangement they carry, which is a layout decision for a person in the Rooms
editor. The remaining 10 are a ratchet in `check-anchors`: loud every build, failing if it grows.

**Community, without a moderation queue.** The Showcase (GDD §12 v2) is live on real infrastructure
— four callables on atelier-65995, anonymous auth enabled, Firestore denying all direct client
access, and the composite index the feed needs. A design travels as a list of item ids and is
re-rendered on the viewer's own device. The handle is generated SERVER-side from the player's uid,
so the last free-text surface does not exist; every field is matched against an id pattern; the
5-coins-a-like payout is capped at 100/day in a transaction, because a cap the client applies is a
cap a modified client ignores. Voting (v3) is deliberately still not built — its gate is ≥5,000 DAU.

**Gems buy items now, through one door coins already open.** A published fixed rate (40 coins a
gem), coins always spent first, and nothing `forSale: false` reachable at any balance. The
anti-paywall gate is unweakened and still proves all 40 briefs reach 5★ from coin-priced items alone.

**Also shipped:** unlimited undo/redo; the layer chips (§3.5 — which eleven-slot rooms made
mandatory rather than nice); the bounded nudge drag, measured in metres; multi-plate commissions on
three briefs; palette lock on four; and a second, conflicting client on three, scored as the WORSE
of the two fits and naming which client is unhappy. **14 gates green, 340 negative tests.**

**2026-09-02.** The ladder is complete: Limited Series events (calendar month, three themed
commissions, a reward coins cannot buy, `events_json` override from the console), the Design
Pass (30 steps × 5 keys, calendar-month season, paid track's pieces kept permanently — six
pass-exclusive pieces now exist), the piggy bank (a tenth of every fee, break ≥ 1,000, capped)
and a Profile behind the level ring. A finish now feeds the league, the pass, the bank and the
event record; played through at level 16 and every number matched. Content pack **v2** is on
Remote Config. The console gained a **Rooms & Anchors editor** (drag anchors on the plate,
composited with the game's own renderer, scale re-derived from the camera, gate checks live)
and a **Catalogue Editor** (styles/mood/facing/sale/pass-exclusive with the anti-paywall check
re-run per change). ~~Venue features deliberately not built: community voting and likes,
gems-buy-items, wall paint (needs authored masks), flooring/lighting layer, §7.4 mechanics.~~ **All
five shipped later the same day — see the entry above.** What is still deliberately unbuilt is
community VOTING (§12 v3, gated at ≥5,000 DAU) and free-text anything, which is the "never" row.

**The game runs.** `~/atelier` · `npx vite` · brief card → design screen → 4-beat reveal →
three-row score sheet with [Show me] → saved → next commission. Firebase is live
(`atelier-65995`), every prebuild gate is green, and the whole thing is under git.

| Done | |
|---|---|
| ✅ | Reference deconstructed — store data, developer FAQ, reviews, **165 video frames at 1080×1728** |
| ✅ | Game designed — mechanic, scoring, economy modelled to day 30, meta, content model |
| ✅ | Name and bundle settled — **Atelier**, `com.nar.atelier` |
| ✅ | Art style settled — **photoreal, high-key** |
| ✅ | Registered in `games.mjs`; `audit-integrations --game atelier` tracks it |
| ✅ | Art pipeline built, committed, and proven end to end on real generations |
| ✅ | 12-swatch palette **solved** for colour-vision separation |
| ✅ | 15 photoreal masters + 1 room plate generated; composite verified in a real room |

| Phase 1 done | |
|---|---|
| ✅ | Shell scaffolded from Worm Maze; inherited mechanic deleted (`src` 9.1 MB → 2.4 MB) |
| ✅ | Firebase live — `atelier-65995`, configs verified, iOS analytics flag corrected |
| ✅ | `score.js` + `designCore` vocabulary, reading its weights from Remote Config |
| ✅ | **6 room plates**, each with its own architecture; **24 briefs**, 4 per room |
| ✅ | Brief screen · design screen · 4-beat reveal · three-row score sheet with [Show me] |
| ✅ | `progressVault`-backed saves, max-of stars, monotonic pointer, resume where you left off |
| ✅ | 8-event analytics spine in the studio's wire format |
| ✅ | 5 gates green in `prebuild`: identity · parity · ios-version · content · scoring |

| ✅ | **108 SKUs / 33 designs / 6 rooms / 24 briefs** — well past the 60/6/12 MVP target |
| ✅ | **All four brief shapes reach 5★** from coin-priced items alone — the anti-paywall promise, executable |
| ✅ | WebGL renderer with resume re-decode, context-loss and texture verification |
| ✅ | Footprint-collision gate + mechanical anchor relaxation |
| ✅ | The rubric published in-game, read from the same module that scores |
| ✅ | Client reactions, placement feel, star chimes |
| ✅ | Six gates green in `prebuild`: identity · parity · ios-version · content · light · scoring |
| ✅ | **The picture verified.** Black-room report chased to three faults: the plate lost to a texture decode race, a transparent clear compositing as black, and a room card deadlocked at 0×0 because `fit()` measured an element sized by `fit()` |
| ✅ | **`check-render` — the only gate that opens an image.** Framings inside their plate, every eligible item on the card, one board per room composited and sampled for a blank-or-black collapse |
| ✅ | **Floor art put on the floor.** 5 of 13 rugs were top-down shots squashed to the right aspect — invisible to an aspect check, billboards in the room. Warped by homography; ground provenance now declared per item and gated |
| ✅ | **Catalogue colour resynced to the art.** 43 of 108 items had an `rgb` that did not describe their sprite; recoloured items carried the TARGET swatch, scoring a ΔE 0 they never had. 30 of the 100 points was being computed from fiction |
| ✅ | **UI audited across every screen at four phone sizes** (`src/dev/uiAudit.js` + `sweep()`): 11 failures fixed — four hit areas under 44px including a 10×20 back button, eight contrast failures. Brand colours untouched; text-safe token variants added |
| ✅ | **Analytics spine verified by recording a session.** `design_submit` was also firing on Share, and `score_breakdown_open` was both the auto-shown sheet AND the deliberate rubric tap — which made the game's own differentiation metric read ~100% |
| ✅ | **Every room teardown raised an unhandled rejection** — `.remove()` on an unresolved Capacitor proxy rejects asynchronously, so the `try/catch` never saw it and the crash reporter sent a `non_fatal` each time |
| ✅ | **The progress vault would have destroyed progress.** Ported halfway: it read Atelier's `{designs, unlocked}` and wrote Arrow's `{current, completed, hints}` back — so the restore path, on a device that had already evicted storage, crashed `getDesign()` and lost every design |
| ✅ | **Every IAP product id was Worm Maze's** — `wormmaze_remove_ads`, both piggy tiers, all seven coin packs. Every purchase would have failed as unavailable, or tagged this game's revenue to another. 98 identifiers renamed |
| ✅ | `share_url` was read by code but absent from `DEFAULT_CONFIG`, so Remote Config never fetched it — the console could not actually change the share link |
| ✅ | **Ten gates green in `prebuild`** (identity · parity · ios-version · content · render · events · liveops · light · scoring) with **27 negative tests** behind them (`npm run test:gates`) |

| Phase 1 remaining | |
|---|---|
| ⬜ | **Frame rate on a device.** Draw correctness is verified — 9 textures, 0 failures, real colour on the board. Rate is not: the preview pane runs `document.hidden`, so rAF is frozen and GPU submission is elided. Any fps number measured there is a lie. Needs the Galaxy M13. |
| ✅ | **Share card — the UA creative factory.** 1080×1350, before/after side by side, verified as a picture: panes differ 31% of pixels. Its vertical rhythm is derived, not typed — it was wasting the bottom third |
| ✅ | Dev frame sink (`POST /__frame` → `.frames/`, serve-only) — the channel that makes visual verification possible at all |
| ⬜ | Calibration study — 40 designs, 10 rankers, **ρ ≥ 0.65** *(needs people)* |
| ⬜ | Moderated playtest, 8 people, then the Phase 1 exit gate *(needs people)* |

**Spend to date: ~$60 of API. Elapsed: 3 sessions.**

---

## THE NEXT DECISION

Open `~/atelier-spike/out/contact-sheet.png` and mark each of the 15 items **accept** or
**reject**. That is the whole gate.

| Signal | Threshold | Action |
|---|---|---|
| Item accept rate | **< 60%** | Stop. Re-derive the house style from owner-supplied references before another asset is generated. |
| Owner rejects ≥2 of 6 composited rooms | | Stop producing. Same remedy. |
| Otherwise | | **Phase 1 starts.** |

> **Why this gate exists and why it is not optional.** This studio has already run half of this
> experiment and lost: 100 generated campaign levels and 361 reserve levels were built, reviewed,
> and *rejected outright*. Everything was rolled back. A design game is judged visually, one room
> at a time, exactly like those levels were. Fifteen items is the cheapest possible moment to
> discover the answer.

My own read, for what it is worth: reject `books_stack` (unreadable at S class), flag
`vase_ribbed_tall` as too pale to read against a bright wall, take the other thirteen. **86%.**

---

## PHASES

### Phase 0 — art validation · ~complete

Proves one sentence: *AI-generated photoreal furniture composited into AI-generated plates
produces rooms a target player finds aspirational enough to want to decorate.*

Built: CVD palette solver · photoreal house style · metric taxonomy · generator · normaliser ·
Lab recolour · light-direction gate · catalogue gate · anchor authoring tool · contact sheet ·
playable composite studio.

**Findings that changed the plan:**

- **Recolour covers 27%, not the projected 60%.** Real texture carries chroma movement that flat
  substitution destroys; the rest is gamut clipping, which is physics. Cost impact trivial; what
  is lost is pixel-identical geometry on three quarters of the colourways.
- **`background:'transparent'` pulls the model toward product-render.** A problem when the brief
  was painterly. Now it is the brief.
- **Slots are accents, not rooms** — the reference's plates ship mostly furnished. This lowers the
  per-room catalogue requirement by roughly an order of magnitude and is why 18 rooms is realistic.
- **The light gate and the prompt fight each other** unless the prompt asks for bright **and**
  directional. The first photoreal pass asked for "plenty of fill" and got 8 of 15 items with no
  modelling light at all. Corrected; needs re-running on the next batch.

**Four defects the gates caught during their own construction:** a hand-picked palette that
collapsed on 15 colour-blind pairs · a normaliser that silently dropped cached items from the
manifest · a billing error retried as a rate limit · a proportion check measuring shadow padding
instead of the object. Every one would have shipped.

### Phase 1 — MVP · 6 focused weeks (≈8 calendar)

**One question:** *does a stranger who finishes room 1 want to decorate room 2 — and can they say
in one sentence why they got their score?*

Android internal track, 50–100 recruited strangers. Not a store launch.

**Ships:** 6 rooms · 60 items · 12 briefs, strictly linear · tap-to-place · the **three-row score
sheet with [Show me]** · the 4-beat reveal · one currency, coins · the ported renderer with resume
and context-loss handling wired day one · designs persisted as command records · 8 analytics
events · 5 gates.

**Cut, explicitly:** drag/nudge/flip/undo · gems, pass, promos, piggy, daily gift, streaks,
League, Atelier, collections, Commission Board, XP levels · **all ads, all IAP** · OTA packs ·
**the entire admin console** (content is JSON in the repo) · share card, cloud save, push, A/B ·
playable studio · **iOS entirely**.

| Wk | Engineering | Content |
|---|---|---|
| 1 | Scaffold from `wormmaze`, **delete the inherited mechanic first**, `check-identity` in prebuild | promote the spike pipeline into the repo |
| 2 | `designCore.js` + **`score.js`** + `satisfiable()` + tests + `check-scoring-determinism` | 20 items accepted |
| 3 | `sceneCanvas.js` port — hit-test tiers, resume re-decode, context loss, LRU | 40 items · 2 rooms |
| 4 | Design screen — virtualised tray, brief bar, slot states, meter, Submit gating | 60 items · 4 rooms · 8 briefs |
| 5 | Reveal + ScoreSheet + [Show me] + design store + the 8 events | 6 rooms · 12 briefs |
| 6 | Remaining gates · `build:aab` · internal track | **calibration study** + moderated playtest |

**Exit gate:**

| Metric | Target | Below |
|---|---|---|
| Rooms completed per tester, session 1 | ≥ 2.5 median | < 2 → the loop isn't fun; re-work |
| Testers returning day 2 unprompted | ≥ 45% | < 30% → kill or pivot |
| Can state why they got their score | ≥ 18 of 25 | < 15 → the differentiation isn't landing |
| Calibration ρ (human rank vs scorer) | **≥ 0.65** | < 0.5 → re-weight before any content scale-up |
| 60 fps, 25 items, real Galaxy M13 | pass | fail → cut size classes before touching design |
| Crash-free sessions | ≥ 99.3% | |

### Phase 2 — soft-launch build · ~20 focused weeks

**Done (1 Sep):** the economy is wired and playable. Prices, the 35% colourway rule, payouts that
scale with the catalogue's real mix, a wallet, buy-once-place-forever, the shortfall notice, and
all three ad placements — every one of which existed in the shell and had never been reached by
the game. Remove Ads is mounted. `check-economy` holds the earn-to-price ratio and the
anti-paywall guarantee is a hard failure now rather than a warning against a 15-item catalogue.

**Done (1 Sep, later):** content is AT and past the publish target — **180 items / 51 designs /
10 rooms / 40 briefs**, all six palettes and all ten styles in use. The art was chosen by the gate,
not by taste: the anti-paywall check named the briefs a free player could not five-star and the
styles they lacked, and the designs generated are exactly those gaps. Pricing moved from size class
to CATEGORY, per the GDD's own tier definitions — size class is rendered pixel extent, so every rug
was pricing as a sofa. `check-anchors` and `check-colourways` are new.

**Done (1 Sep, later still):** 194 items / 54 designs, and **every style can fill every required
slot** — no brief can now be short of an option at any price. Two console tabs live in arrowadmin:
**Content** (catalogue, briefs, rooms, diagnostics — scored with the game's own `score.js`, copied
verbatim) and **Live Game** (the real build at four phone sizes, with its age printed).

⛔ **BLOCKED, and it is a console job, not a code one:** the other ~13 admin tabs (Values, Push,
Experiments, Analytics, Backups, Admins) all talk to Cloud Functions. Atelier's 23 callables exist
in the repo and **none are deployed — the Cloud Functions API has never been enabled in
`atelier-65995`**, which also needs the Blaze plan. Building those tabs before the backend exists
would ship exactly the dead infrastructure this project keeps finding. Same gate blocks BigQuery
analytics.

**Done (2 Sep):** the game has a HOME. AtelierHome is the studio — XP level ring (GDD §7.3 curve
exact), streak with a monthly grace day + day-2 comeback gift, ten named chapters with client
portraits and a claimable gift (+500/+3 gems/one exclusive colourway off sale), the daily commission
(seeded by local date, 400 + 100 XP, never moves the campaign pointer), level-locked tabs, the
starter bundle + remove-ads offers — and **The Eye**, an original daily taste-trainer: two finished
rooms, which does the scorer rate higher, reveal quotes the scorer's reason. All on the real
score.js. 20 client portraits, 4 wall-art designs on a wall anchor in 9 rooms, per-design facing
(lamp reach measured per SKU). Verified by playing every loop in the browser, not by gates alone —
four defects (no XP paid, Eye "closed", Eye unpaid, boot splash over the studio) only showed up in
play.

**Verdicts:** wall PAINT spiked — automatic masks leak onto cornices and miss the lit wall; ship only
with authored per-room masks (content pass, ~20 min/room). Mirrors' frame colourways all measure
the same swatch (glass dominates) — shipped as single colourways.

**Done (2 Sep, evening):** the whole unlock ladder is real — help systems (Designer's Eye, Consult
metered from progress, Reroll, Auto-Style from the shelf), Shop + 8 Collections with Keystones off
sale, the Studio (8 stages at 3000×1.35ⁿ), Daily Gift, Weekly League on effort, Settings with
Restore Purchases; first-commission coach marks, double-tap zoom, returning clients who remember.
**Over-the-air content works end to end**: a versioned pack, validated whole, cached offline, art
resolving to the pack's base; `npm run build:pack` + hosting deploy + the Publish tab's callable.
**Backend live** — 22 callables on atelier-65995 (Blaze was on; the deploy enabled the API; three
Worm Maze strings purged and now gated). **Console: eleven tabs**, all verified against the live
project. 238 negative tests, thirteen gates.

**Still to do — and who:** first real publish (`firebase deploy --only hosting` from ~/atelier, then
the Publish tab) · link BigQuery on atelier-65995 (console) · sign in to the console (super-admin
self-creates) · push arrowadmin to main (branches deploy nothing) · ~~authored wall-paint masks~~
**done — all 20 traced and composited** · store readiness (keystore off-machine, listings,
screenshots) · the human studies (calibration ρ ≥ 0.65, 8-person playtest) and a Galaxy M13
frame-rate read.

**2026-09-03.** Atelier has a **playable ad** — it was the last game in the studio without one. It is
GENERATED from the shipped content and the shipped renderer (`npm run playable`, six network builds,
237 KB against Meta's 2 MB cap) rather than authored in the console, so the creative cannot drift
from the product; the console tab previews and hands over the files. Playing it found three faults
no review would have: the end card was unreachable on any host that throttles requestAnimationFrame,
the first cut showcased one of the three known floating-anchor rooms, and it ended on **Worm Maze's
app icon**.

⛔ **THE ICONS ARE ANOTHER GAME'S, and this is a store blocker.** `public/icon-192.webp`,
`icon-512.webp`, `apple-touch-icon.png` and the **Android launcher** are all still Worm Maze's worms
from the clone — the launcher is byte-identical. Only `logo-atelier.webp` is Atelier's.
`npm run check:icons` dHashes this game's identity art against every sibling repo and now fails
`build:aab` and `build:ipa` (deliberately not `prebuild`, so it blocks a store build and not a day).
**Real icons are an art job and nothing should be uploaded before they exist.**

**One new job for a person, with a number on it:** three rooms (café, dining, Paris living) have a
floor too shallow for the arrangement they carry, so 10 anchors still sit above their floor line and
their furniture hovers. `node scripts/settle-anchors.mjs --dry` lists them; the console's Rooms &
Anchors editor now paints the plate and draws the masks, so the fix is a layout pass with an eye on
it. `check-anchors` holds the count at 10 and fails the build if it grows.


Firebase + liveops + two OTA streams · the full economy · ads + IAP · 15 admin pages · analytics
→ BigQuery · accessibility + support + legal · iOS · store listings.

**Publishes at 10 rooms / 140 items / 40 briefs**; the rest ships weekly by OTA. The pack system
exists precisely so content ships after the binary.

Mapped to `NEW-GAME.md` throughout — `npm run setup:liveops atelier` does the whole Firebase
dance in one command. **Week 1 creates the Firebase project with Google Analytics ON at
creation** — the #1 mistake, and Arrow shipped iOS for two weeks with it off.

### Phase 3 — soft launch · 6 weeks · TR / PL / PH · Android only · $4,000

**Week 1 is `E0`, an A/A pre-flight, not an experiment.** Two arms, identical values, five days.
Pass = exposure fires with a non-empty arm for ≥95% of DAU and arms split within ±2%. TMO's
start-level A/B ran live and unreadable for days because exposure was never logged.

| Metric | Scale | Iterate | Kill |
|---|---|---|---|
| D1 | ≥ 35% | 28–35% | < 28% |
| D7 | ≥ 12% | 9–12% | < 8% |
| D30 | ≥ 5% | 3.5–5% | < 3% |
| Room-10 reach | ≥ 45% | 35–45% | < 35% |
| ARPDAU | ≥ $0.08 | $0.05–0.08 | < $0.04 |
| "rigged"/"random" in support, or thumbs-down | < 15% | | > 25% |

**Two of five headline rows in Iterate** → one 4-week fix cycle. **Any one in Kill, or three in
Iterate** → stop paid spend.

### Phase 4 — global · from ~month 12

iOS · Design Pass · League · share card · playables · localisation TR → DE → FR, gated on D7 ≥ 12%.
Rollout 5% → 20% → 50% → 100% over five days. **Halt on** crash-free < 99.0%, ANR > 0.47%,
`room_incomplete` > 0.5%, or D1 down > 3 pp.

---

## THE HONEST NUMBERS

**Timeline** at 65–70% availability: MVP verdict **~week 9** · publishable **~week 39 (≈9 months)**
· global **~week 51 (≈12 months)**. At 100% focus: 6 / 27 / 34 weeks.

State whichever is true for you and plan against that one. The failure mode this section exists
to prevent is the 12-week promise.

**Budget:** art API ~$100 for the full v1 catalogue ($48 batched); soft launch $4,000; everything
else is time.

**The break-even, stated once:** at ~$2.50 Android CPI on a design-sim retention curve (~12–18
lifetime active days) you need roughly **$0.20 ARPDAU** to break even at 180 days. The month-6
forecast is $0.17. **Paid UA is structurally loss-making at our own projected numbers.** The
launch channel is organic, ASO and cross-promotion from Arrow's ~17k users; the $4,000 buys a
retention read, not a payback read. Decide that now, not at month seven.

---

## THE FIVE WAYS THIS DIES

| # | Failure | Early warning | Kill / pivot |
|---|---|---|---|
| 1 | **Art never reaches cadence.** The genre is content-limited; players benchmark against Pinterest. | Accept rate < 60%; hours-per-room not falling | Boutique scope — 12 rooms / 80 items, one camera, one light — and reprice UA as a 30-day product |
| 2 | **The aesthetic is rejected after the pipeline is built.** Already happened here at full scale. | Taste review deferred; feedback as adjectives not accept/reject | Two rejected batches ⇒ stop, re-derive from owner references |
| 3 | **The economy goes net-negative** and the D3–D7 wall repeats theirs. | Sim negative before design 15; median balance at room 10 falling | D3 < 20% after two tuning passes ⇒ stop UA, rebuild coin-neutral |
| 4 | **The judgment isn't trusted.** The one genuinely differentiated thing we have. | Score not explainable in one sentence; thumbs-down > 15% | **Cut scoring entirely** and ship client reaction + collections. A trusted no-score beats a distrusted score. |
| 5 | **The WebView loses to a photoreal catalogue.** The reference ships 251 MB. | Boot > 2,600 ms; room > 35 MB; any `room_incomplete` | Cut size classes one step and max items 25→20 *before* touching design |

**Runner-up, historically the most frequent killer:** integration debt shipping silently —
analytics off, `FirebaseApp.configure` missing, `appID` typo, RC dead, bucket CORS absent. Weeks
of blind revenue lost at least six times. **It stays a runner-up only if the guards are wired on
day one rather than before ship.**

---

## THE GATES

Every row is a script, hard-failing in `prebuild`, with a `--selftest` negative case.
Bypasses exist for experiments only — **never for a store build**.

| Check | Asserts | State |
|---|---|---|
| `check-palette-cvd` | Every swatch pair separable under all three CVD types | ✅ built, green |
| `check-lightdir` | Nothing lit from the wrong side reaches the catalogue | ✅ built, green |
| `check-catalog` | Provenance · no duplicate ids or aHash · ≥3 eligible per slot · proportions vs declared metres | ✅ built |
| `check-catalog --paywall` | Every brief reaches 5★ on Everyday + Signature alone | ⬜ Phase 2 |
| `check-scoring-determinism` | Same design scores identically twice; decomposes into the named UI rows; a 30-design corpus holds | ⬜ Phase 1 |
| `check-identity` | No placeholder and no *other game's* keys, ad units, bundle or Firebase id | ⬜ Phase 1 wk 1 |
| `check-parity` | Every cross-game fix in the central registry is present | ⬜ Phase 1 wk 6 |
| `check-catalog-fresh` | **Bundled equals live published pack** | ⬜ Phase 2 |
| `check-cors` | Live pack URL answers on `https://localhost` **and** `capacitor://localhost` | ⬜ Phase 2 wk 2 |
| `room-gate.test` | Every room-open path has its failure count and its escape | ⬜ Phase 2 |
| `progress-model.test` | Replays 915→892 and the replay trap | ⬜ Phase 2 |
| `check-ios-preflight` | 12 value-level iOS checks incl. capital `appID` and the TestFlight train | ⬜ Phase 2 wk 18 |
| `audit-integrations --game atelier` | **The gate.** Green except pre-launch silence, or it does not ship. | 🔴 tracking, all red — correct |

---

## THE NEXT TEN TASKS

1. ~~Register the game in `games.mjs`~~ ✅
2. ~~Solve and freeze the palette~~ ✅
3. ~~Build the art pipeline and its gates~~ ✅
4. **Accept/reject the 15-item contact sheet.** ⬅ *blocking, owner-only*
5. Re-run the batch with the corrected light language; calibrate `check-lightdir --calibrate` on
   the approved set and paste the median into the house constants.
6. Re-author the loft anchors in the tool; generate two more plates so a room is judged against
   siblings rather than alone.
7. Write `designCore.js` + `score.js` + `check-scoring-determinism.mjs`. Pure, no DOM, no images.
   Nothing else can be built against a scorer that does not exist.
8. Port the renderer from `boardCanvas.js` with resume re-decode and context-loss handling wired
   on day one. Prove 60 fps with 25 items on a real Galaxy M13 — by screenshot, not by belief.
9. Scaffold the shell: `node scripts/new-game.mjs atelier --from wormmaze` (dry run first), then
   **delete the inherited mechanic before writing anything**, and wire `check-identity` into
   `prebuild`.
10. Run the calibration study — 40 designs, 8 briefs, 10 rankers, **ρ ≥ 0.65**.

---

## DECISION LOG

| Date | Decision | Note |
|---|---|---|
| 26 Aug | Build a Venue-like as game #10 | 13-agent research + red-team pass |
| 26 Aug | Deterministic explainable score, not community voting | The one seam their scale cannot close |
| 26 Aug | Items owned, not rented | Deletes complaints 1, 2, 6, 7 by construction |
| 26 Aug | Vite + React + Capacitor; renderer ported from `boardCanvas.js` | Not Unity, not three.js |
| 31 Aug | **Name: Atelier** · `com.nar.atelier` | Permanent once uploaded, changeable until then |
| 31 Aug | **Art style: photoreal, high-key** | Reverses the earlier painterly plan |
| 31 Aug | Registered in `games.mjs` | `firebaseProject` deliberately empty until the console shows the real id |
| 31 Aug | Ladder in the MVP; Commission Board from Phase 2 | A 4-of-N board makes the teaching curve impossible |
| 31 Aug | Publish at 10 rooms, OTA weekly to 18 | The pack system exists for exactly this |

## STILL OPEN

| Question | Recommendation |
|---|---|
| **Build game #10 at all right now?** Arrow has ~17k users and a measured, unfixed L8 ad cliff losing ~11,500 players/month, with a fix already proven in TMO's own A/B. | Spend two weeks applying that fix across Arrow / Worm Maze / TMO first. It probably outperforms two weeks of month twelve here, and Phase 0 is already done. |
| Launch room count — 10, 18 or 30 | Publish at 10, OTA to 18 by soft-launch week 4, 30 by global |
| Firebase project id | Create it in Phase 2 week 1 and record what the console *actually* made |

---

## BUS FACTOR

The studio's own history: Arrow and JigArts source are local-only with no remote, and the Arrow
release keystore exists on one Mac. Before Atelier ships anything:

- [ ] `~/atelier` has a **private git remote** from commit one
- [ ] `~/atelier-spike` pushed to a remote (currently local git only)
- [ ] Keystore generated once, backed up **off-machine**, and never regenerated
- [ ] `google-services.json` / `GoogleService-Info.plist` backed up outside the repo
