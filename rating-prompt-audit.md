# Custom rating-prompt audit (App Review 5.6.1) — 2026-10-26, read-only

Rule: only the system review API (`SKStoreReviewController` / `@capacitor-community/in-app-review`) is allowed. A custom "Enjoying?"/star card, an `itms-apps://…?action=write-review` opener, or routing by star score (review gating) is a rejection risk.

| App | Custom prompt on iOS? | Where | Star-gated? | One-line fix |
|---|---|---|---|---|
| wormmaze | **YES** — auto after win at RC levels (`rate_us_levels` default '18,60,115,270') | `src/App.jsx:169` → `components/gates/RateGate.jsx`; opener `lib/mobile.js:164-172` (write-review) | **YES** — 5★ (`rate_us_min_stars`) opens store, <5 just closes | Delete RateGate mount + `requestStoreReview` (as Ring Rescue did), or hide on iOS via `Capacitor.getPlatform()!=='ios'`; set RC `rate_us_enabled=false` for iOS as stop-gap |
| arrow-sort-out | **YES** (levels '5,15,40') | `src/App.jsx:101` → `RateGate.jsx`; `lib/mobile.js:131-136` | **YES** — <5★ → "what should we improve?" feedback mail, rests N days; 5★ → store | Remove RateGate + opener on iOS; feedback-mail branch is the worst gating form |
| takemeout | **YES** ('5,15,40') | `src/App.jsx:147` → `RateGate.jsx`; `lib/mobile.js:131-136` | **YES** (min 5★) | Remove RateGate + opener on iOS |
| jigsort (JigArts) | **YES** ('5,15,40', also `rate_us_delay_ms`) | `src/App.jsx:157` → `RateGate.jsx`; `lib/mobile.js:132-137` | **YES** (min 5★) | Remove RateGate + opener on iOS |
| jigdrop | **YES** ('14,55,140') **plus** a permanent "Rate Us" menu row (not gated, user-initiated; write-review link) | `src/App.jsx:222` → `RateGate.jsx`; menu `components/games/JigDropMenu.jsx:135,323`; `lib/mobile.js:93-100` | **YES** in RateGate (min 5★); menu row is ungated | Remove RateGate on iOS; menu row: keep only if it opens the system review API, else hide on iOS |
| arrowcube | **YES** ('5,15,40') | `src/App.jsx:105` → `RateGate.jsx`; `lib/mobile.js:126-131` | **YES** (min 5★) | Remove RateGate + opener on iOS |
| atelier | **YES** (RC-driven) | `src/App.jsx:746` → `RateGate.jsx`; `lib/mobile.js:148-153` | **YES** (min 5★) | Remove RateGate + opener on iOS |
| popaway | **YES** — "Enjoying Pop Away?" card after level 20 (`rate_after_level`) | `prototype/popaway-prototype.html:291-297,1105,1128` (bundled via `src/popaway/gen/proto.html`); `src/popaway/bridge.js:41,130-134` opens write-review | No (every player sees the same card; "Rate the game" → store, "Not now" skips) — still a custom pre-prompt + write-review link | Make `FC.rate()` a no-op on iOS and skip `askRate` when `Capacitor.getPlatform()==='ios'` (or delete card) |
| catcut | **YES** — "Enjoying it?" card at level 15 | `prototype/catcut-prototype.html:854,859-861`; `src/catcut/bridge.js:40,126-130` (write-review) | No | Same as popaway: no-op `rate()` + skip `askRate` on iOS |
| minigolfjourney | **YES** — "Do you like Mini Golf Journey?" star-hero sheet at level 12 | `prototype/minigolfjourney-prototype.html:1641,1899-1909`; `src/mgj/bridge.js:41,130-134` | No | Same: skip `askRate` on iOS, drop write-review opener |
| fusecity | **No** — no card, no opener (`mobile.js:165` comment records removal) | — | n/a | None (confirm the prototype-generated bundle has no `askRate`: grep clean) |
| ring-rescue | **No** — removed 2026-10-03 (`src/App.jsx:28`, `lib/mobile.js:159`) | — | n/a | None |
| little-rescue | **No** — removed 2026-10-03 (`src/App.jsx:28`, `lib/mobile.js:176`) | — | n/a | None |
| jigcube | **No** hit for RateGate/write-review/Enjoying/requestReview | — | n/a | None |
| foilcut | **No** hit | — | n/a | None |
| linefill (reference) | fixed in 14fa184 (`ratePromptAllowed`) | — | — | — |

## Summary
- **10 of 15 apps** still ship a custom prompt on iOS: wormmaze, arrow-sort-out, takemeout, jigsort, jigdrop, arrowcube, atelier (all star-gated RateGate — worst case, explicit review gating) and popaway, catcut, minigolfjourney (soft "Enjoying?" card from the shared prototype bridge, ungated but still a custom pre-prompt + write-review deep link).
- Clean: fusecity, ring-rescue, little-rescue, jigcube, foilcut.
- None installs a native in-app-review plugin; the compliant end state is either no prompt (Ring Rescue pattern) or a plain system-API call with nothing in front of it.
- Cheapest immediate stop-gap for the 7 RateGate apps: RC `rate_us_enabled=false` on iOS (all read it before showing) — but old binaries/review builds use bundled defaults (`true`), so the binary fix is still needed.
- Same-source caveat: `wormmaze/.claude/worktrees/*`, `atelier/.claude/worktrees/*`, `little-rescue/.claude/worktrees/*` carry stale copies; ignore.
- Not covered: store-side Android (market:// is fine on Play); built ios/App/public bundles were not inspected (source only); `~/2PlayerGames` web app excluded.
