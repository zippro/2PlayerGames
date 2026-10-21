# ATELIER — Game Design Document

_Narcade game #10. Registered in `games.mjs` as `atelier` · `com.nar.atelier` · rcPrefix `atelier`._
_Companion documents: **ATELIER-PLAN.md** (schedule, phases, status) · the art-pipeline spike at `~/atelier-spike`._

> **The pitch:** a calm design game that tells you exactly why it loves what you made.
>
> Every other game in this genre either judges you with a black box or doesn't judge you at all.
> We judge you openly, kindly, and by rules you can read. That is the whole product.

---

## 1. The game in one page

You are an interior designer. A client sends a brief — a room, a mood, a palette, two
constraints, one sentence about what they actually need. You furnish the room from your own
catalogue, submit it, and get back a score that names its reasons.

- **No energy. No lives. No timers on designing.** Ever.
- **No community voting.** The score is deterministic, computed on device, and published.
- **Items are owned, not rented.** Buy once; use forever, in every brief, with zero exceptions.
- **No fail state.** The floor is 2★ "Delivered" and the client still pays.

**Session shape:** one commission is 6–10 decisions, 2.5–4 minutes. One or two per session,
about three sessions a day, ~14 minutes total. Built for a wind-down, not a grind.

**Audience:** the same one the reference serves — predominantly women 25–44, the "coloring book
for adults" wind-down player. Price-sensitive and math-literate; punishes perceived unfairness
harder than a match-3 audience does.

---

## 2. The core loop

```
Commission Board  →  Brief  →  Design  →  Reveal  →  Score  →  Reward  →  Board
                                  ↑                      │
                                  └──── Polish / Revise ──┘   (free, unlimited)
```

1. **Board.** Four paying commissions available today, plus up to two more by rewarded video.
2. **Brief.** Hero shot of the undressed room, a location pin, the client's portrait, one
   sentence of human need, then a constraint strip — style chips, five palette swatches,
   must-haves. The payout is stated up front.
3. **Design.** Tap a slot → its tray filters to eligible items → tap one → it lands, scaled and
   shadowed to the room. Repeat until every required slot is filled.
4. **Submit.** Enabled only when the required slots are full.
5. **Reveal.** Chrome slides away, the room cuts back to empty, a soft diagonal wipe reveals
   the finished composite, lights come up, stars fill.
6. **Score.** Three named rows, each with a plain-English reason and a **[Show me]** that rings
   the offending items.
7. **Reward.** Coins + XP, with an optional rewarded double beside a plain Claim.

**Between commissions:** the shop, collections, the Atelier, the daily challenge, the pass.

---

## 3. The design screen — full spec

The screen the player spends all their time on. Every decision here is load-bearing.

### 3.1 Layout

```
┌──────────────────────────────────────────┐
│  ‹   [ coins ]  [ gems ]            ⚙    │   HUD — one pill, + buttons on each currency
├──────────────────────────────────────────┤
│                                          │
│   ┌────────────────────────────────┐     │
│   │                                │     │   The room: a rounded-corner card,
│   │      ROOM  (plate + sprites)   │  🔍 │   INSET from the screen edges, not full-bleed.
│   │                                │     │   Floating: zoom toggle, inventory.
│   │                          👜    │     │
│   └────────────────────────────────┘     │
│   [ 3 / 5 placed ]         [ Submit ]    │   meter left, submit right
├──────────────────────────────────────────┤
│  SOFA · 6 options                        │   tray header: category + count
│  ┌────┐ ┌────┐ ┌────┐                    │
│  │    │ │    │ │    │                    │   TRAY: a 3-wide vertical GRID, ~6 visible.
│  └────┘ └────┘ └────┘                    │   Not a horizontal carousel — a grid shows
│  ┌────┐ ┌────┐ ┌────┐                    │   six options at a glance where a strip
│  │    │ │    │ │    │                    │   shows three.
│  └────┘ └────┘ └────┘                    │
└──────────────────────────────────────────┘
```

### 3.2 Slot states

| State | Appearance |
|---|---|
| Empty, required | Dashed circle with **+**, gently pulsing |
| Empty, optional | Dashed circle with **+**, static, dimmer |
| Selected | **Coral ring**, filled tint, glow halo |
| Filled | Small solid dot, no **+** |

Markers are ≥44 px tappable regardless of visual size.

### 3.3 The input verbs

| Gesture | Result |
|---|---|
| **Tap slot** | Selects it. Tray repopulates with that slot's eligible items, on-palette first. |
| **Tap tray item** | Places it. This is the primary verb and the whole game is reachable by tapping. |
| **Tap a placed item** | Reopens its tray. Tapping the same item again removes it. |
| **Drag a placed item** | Free micro-move inside the slot's authored `nudge` envelope; rubber-bands past it, magnet-snaps home on release. |
| **Tap 🔍** | Toggles between the room's authored wide framing and a detail crop. Never an orbit. |
| **Tap 👜** | Inventory — items you already own, always usable, always free. |
| **Undo / redo** | Unlimited within a commission, both directions. |

**No rotate. No free scale. No arbitrary placement.** Item scale is authored per slot, forever.
Free rotation breaks the single global key light, which is the one decision holding the whole
catalogue together.

> **`nudge` is the architectural answer to "drag-and-drop vs slot swap."** The reference is pure
> tap-swap while its marketing claims drag-and-drop. We ship slot-anchored placement with a
> bounded free-drag envelope: the player gets the tactile drag; we never get arbitrary
> perspective, arbitrary collision, or a scoring surface we cannot reason about.
> `nudge: {dx:0, dy:0}` degrades to exact reference behaviour, per slot, with no code change.

### 3.4 Knowing when it's done

Three signals, in order of loudness:

1. **The Submit button** — grey and unlabelled until every `required` slot is filled, then it
   fills gold and pulses once. The definitive "done".
2. **The meter** — a 5-star bar that fills continuously in the model but renders in **half-star
   steps**, so the player gets direction and never a number to min-max.
3. **The criterion chips** under the meter — filled / half / empty. State, never digits.

Optional slots keep pulsing gently after Submit unlocks. That's the "one more thing" pull, and
it's where the fifth star lives.

### 3.5 Layer chips

Five chips above the tray — **Surfaces · Furniture · Lighting · Soft · Details** — filter the
visible slots to that layer.

A 14-slot room is a chore. Five successive 3-item decisions is a pleasure. This single filter is
the answer to "design games are overwhelming", it teaches real design vocabulary for free, and
it costs one array filter.

**Shipped 2 Sep 2026**, and it stopped being optional the moment the surface layer landed: rooms
went from eight slots to eleven, and eleven 44px markers on a phone-sized card is exactly the chore
this section predicted. Each chip carries its own `done/total`, so the row doubles as the completion
map and the meter can stay a single number.

### 3.6 The surface layer — paint, flooring, and the hour

**Shipped 2 Sep 2026.** Three slots every room carries: `s_wall` (paint), `s_floor` (flooring) and
`s_light` (the hour of the day). They are catalogue items in every respect — bought once, owned
forever, placed into a slot, scored by the same `score.js` — and differ only in how they render.

| | Renders as | Priced |
|---|---|---|
| **Paint** | a luminance-preserving tint through an authored per-room mask | Everyday (150) — the GDD's own tier table names paints, and it has to be cheap: repainting is the reference's most-used verb, and a verb you can afford twice is not a verb |
| **Flooring** | the same tint, through the floor mask | Statement (900) — the largest surface in the room; changing it re-reads everything standing on it |
| **The hour** | a multiply-and-lift grade over the WHOLE card, plate and sprites together | Signature (400) |

**The masks are authored, never derived.** An automatic mask — bright, low-chroma pixels above the
floor line — was spiked and judged *do not ship*: it leaks onto cornices and window frames and
misses the lit half of the wall. Every room instead carries traced polygons in plate-normalised
space, with holes (a fireplace, a doorway, a window reveal) drawn as polygons inside them under
even-odd fill. `authored: true` is provenance the render gate refuses to ship without.

**The tint splits luminance at the mean.** Everything below it is diffuse and takes the target's
colour; everything above is specular and goes toward white. Multiplying straight through — the
spike's formula — turns a polished walnut floor into beaten copper, because a reflection takes the
colour of the *light*, not of the surface.

**The hour must grade everything at once.** Every sprite in this catalogue was generated under one
key light and graded once in post; lighting the plate at one hour and its furniture at another is
the collage look the light gate exists to prevent.

**Cohesion counts the pieces, not the shell.** Wall, floor and hour are excluded from the Palette
row's distinct-bucket count. Counting them would mean the game punished players for using its own
new feature: a room already using three colours well jumps to five the instant someone paints a
wall and lays a floor, and the cohesion curve reads five as scattered. They still count for
adherence (an off-brief wall is very wrong), for style and for mood.

**A side effect worth recording.** Authoring a floor mask per room meant tracing where each floor
actually starts — and that revealed 24 anchors sitting *above* their room's floor line, which is why
furniture visibly hovered. The old depth band was one range measured off six rooms and applied to
ten. `depthBand` is now derived per room from its own floor mask; 14 anchors were mechanically
settled, and the remaining 10 are a ratcheted debt in three rooms whose floor is too shallow for the
arrangement they carry (§ Gates).

---

## 4. Scoring

### 4.1 The function

`src/lib/score.js` is a pure function: `score(placements, brief, catalog) → {total, rows[], stars}`.
Zero I/O, zero colour maths at runtime — every per-item ΔE is precomputed into the manifest, so
the device does about 25 additions.

**MVP ships three rows, 100 points:**

```
BRIEF     40   Σ style-vector match over filled slots, weighted by item size class
               (L=3, M=2, S=1), minus 2 per placed item carrying an `avoid` tag
PALETTE   30   adherence: weighted fraction of items within ΔE 22 of a brief swatch
               + cohesion: distinct palette buckets used (3–4 is ideal, 7+ is noise)
COMPLETE  30   18 × required filled + 4 × optional filled + 3 × must-haves + 5 layers used

  ≥92 → 5★   82–91 → 4.5★   72–81 → 4★   62–71 → 3.5★   52–61 → 3★   <40 → 2★ floor
```

**Phase 2 candidates**, admitted only if the calibration study earns them: `BUDGET 12` and
`FLOURISH 8`, with the other rows rescaled.

**Calibration target:** a player who reads the brief, picks on-style items, stays on palette and
fills the room lands at **~77 → 4★**. That is the intended median and it should feel earned.
A 5★ requires deliberate optional work and a spotlight pick — always reachable with zero hard
currency.

### 4.2 Why this is the spine of the whole project

Arrow can ask "is this level solvable?" and get a yes or no. A design brief has no such
predicate — which is exactly why the reference's players call its scoring rigged.

**`score.js` becomes this game's `solve()`.** The level editor, the content validator, the
publish gate, the freshness check and the playable-ad studio all key off that one function, and
it is mirrored **verbatim** into the admin console by a `gen:console` step so the editor and the
game can never disagree about what a design is worth.

**Ship criterion:** 40 finished designs across 8 briefs, 10 people rank them within each brief,
Spearman ρ between human rank and `score.js` rank **≥ 0.65 per brief, none below 0.45**. Below
that the weights are wrong — a one-day fix at 40 designs, a product-killing review problem at
240 items. That corpus becomes the permanent regression fixture.

### 4.3 Explainability — the differentiator

The results screen deals in rows, each `earned / max` with one plain-English actionable line:

> **Palette 18/25** — three of your picks sat outside Sea Glass. **[Show me]**
> **Complete 25/30** — you left four extras empty; the room reads a little bare up high.

**[Show me]** dims the room and rings the specific items. No other game in this genre will tell
you *which sofa* cost you the half-star.

Displayed in **half-star bands, never two decimals** — a decimal invites min-maxing, which is
the opposite of relaxing. All weights live in Remote Config, so the curve is tunable without a
build. A Settings page publishes the actual weights in plain language.

### 4.4 Live scoring, deliberately coarse

The meter updates on a 120 ms debounce as you work — whole and half stars only, chips instead of
numbers. Precision arrives only on the results screen. Direction while designing, without the
room becoming a spreadsheet.

**The rule underneath everything in this section: never show a number while the player is
designing.**

---

## 5. The brief

```jsonc
{
  "id": 12,                          // integer ladder — monotonic, see §7.1
  "room": "loft_normandy_01",
  "crop": "wide",
  "chapter": 4, "step": 2,
  "client": { "id": "jamila", "name": "Jamila Darwish", "loc": "Normandy, France" },
  "title": "Lofty Goals",
  "line": "Somewhere I can breathe after a twelve-hour shift.",
  "style":   { "coastal": 1.0, "minimal": 0.6 },   // target style vector
  "palette": "sea_glass",                          // one of the authored 5-swatch sets
  "mood":    { "warm": -0.2, "calm": 0.8, "ornate": -0.5 },
  "mustHave": [ { "cat": "green", "min": 2 } ],
  "avoid":   [ "chrome" ],
  "spotlight": ["towelstack_linen_01", "lamp_paper_ivory_02"],  // artist's picks, always free
  "slotsRequired": ["s_sofa","s_rug","s_lamp","s_chair","s_table"],
  "payoutBand": "B"
}
```

Presented as: hero shot of the empty room, location pin, client portrait, **one sentence of
human need** (not three sentences of constraints), then a constraint strip. The brief card
collapses to a thin bar during design and expands on tap — a brief you cannot re-read is a brief
you cannot follow.

**Authoring rate:** ~15–20 briefs/week by one person. A brief is a JSON row; a room is hours.

---

## 6. Content model — the brief is the unit, not the room

This is the most important production decision in the document.

```
campaign commissions = rooms × briefs_per_room
```

One room hosts **4–6 briefs** — different client, different target style, different constraint
pair, and a different **subset of its slots active**. Design the whole meta on that multiplier or
the treadmill maths does not close.

| Content | Player appetite | One person sustains | Verdict |
|---|---|---|---|
| Items (SKUs) | ~10/week | 15–25/week | ✅ comfortable — colourways are near-free |
| Briefs | ~28/week | 15–20/week | ⚠️ close — closed by repeats + dailies |
| Rooms | ~6/week | ~1/week | ❌ **6× short. Never fix this by trying harder.** |

Therefore: **rooms are re-used**, the campaign is explicitly a **3-week onboarding arc** and not
the forever-game, and D21+ retention comes from systems that need no new rooms — dailies, the
Collections chase, the Atelier, the League, the Pass and repeat commissions.

### 6.1 Slots are accents, not the room

**The reference's plates ship mostly furnished.** Table, chairs, bench, pendant, shelves and
radiator are fixed in the image; only eight slots vary.

That sets our art budget. A plate carries the architecture **and the bulk of the furniture**; the
swappable set is a sofa, a rug, a light and a few props. It lowers the per-room catalogue
requirement by roughly an order of magnitude, and it is why 18 rooms is a realistic v1.

---

## 7. Progression

### 7.1 The ladder

A **linear monotonic integer pointer** — `unlocked: 42`. Every existing studio guard ports
verbatim, including the monotonic-progress rule that exists because a level-60 player once
relaunched at level 1, unrecoverably.

The **Commission Board** (4 new + 2 ad-extended per day) is a **Phase 2** system that turns on
when the ladder runs out. Shipping a 4-of-N board in the MVP makes the mechanic-teaching curve
impossible: you cannot teach `nudge` at commission 13 if the player might not be served
commission 13 for a week.

### 7.2 Chapters

**1 client → 1 venue → 3 commissions → a chapter.** Twelve recurring clients at launch, each
with a persistent taste vector, so a returning client's briefs are consistent and the
deterministic scorer *feels like a person* rather than a formula. That is a free
characterisation win.

Chapter complete pays **+500 coins, +3 gems, +1 exclusive item**.

### 7.3 The unlock ladder

| Level | Unlocks | ≈ Day |
|---|---|---|
| 2 | Daily Design Challenge | 1 |
| **3** | **The Atelier** | 1 |
| 4 | Shop / Collections | 1–2 |
| 5 | Daily Gift cycle | 2 |
| 6 | Design Pass | 3 |
| 7 | The Style Book (§8.9) | 4 |
| 8 | Weekly League | 5 |
| 10 | Live Events / Limited Series | 7 |
| 12 | Bundles | 9 |
| 16 | Piggy Bank | 16 |

XP: `60 + 15 × max(0, stars − 2)` per commission; 100 per daily challenge; 150 per chapter.
`XPtoNext(n) = 200 + 90(n−1)` to L20, then `1910 + 160(n−20)`. Tuned so **L3 lands inside
session one** — the Atelier, the meta's emotional hook and its bottomless sink, is visible on
day one.

### 7.4 Difficulty curve, commissions 1–30

Criterion rows unlock progressively, so the scoring system teaches itself:
**C1** Complete + Brief · **C3** + Palette · **C10** + the full rubric.

Mechanics introduced in order: tap-place (1) → replace (2) → wall colour (3) → remove/undo (4) →
optional slots (5) → lighting layer (7) → flooring (8) → zoom + detail shot (9) → layer chips +
spotlight (10) → must-haves (11) → mood axes (12) → nudge (13) → multi-plate commission (14) →
avoid-list (16) → palette lock (19) → two conflicting clients (22) → pre-filled wrong room to
fix (24) → no style given, scored on cohesion (29).

Slot counts run 3 → 10 required, 0 → 8 optional across the same span.

**Status, 2 Sep 2026 — the whole of this section is now built.**

| Mechanic | State |
|---|---|
| tap-place · replace · remove | shipped in Phase 1 |
| **wall colour** (from 3) · **lighting** (from 7) · **flooring** (from 8) | shipped — §3.6. Required on the schedule above, so each is *taught* rather than left as optional decoration nobody finds |
| **undo / redo**, unlimited within a commission | shipped — a snapshot stack; every mutation routes through one commit, so nothing can change a room without being undoable |
| **layer chips** | shipped — §3.5 |
| **nudge** | shipped — a bounded free drag measured in METRES, rubber-banding past the envelope and settling inside it on release. `nudge: {dx:0, dy:0}` still degrades to exact tap-swap, per slot, with no code change |
| **multi-plate** (14, 27, 35) | shipped — `rooms: [a, b]`; the second plate's slots are namespaced `p1:`, and single-plate briefs keep BARE ids so every saved design stays keyed on them |
| **palette lock** (19, 26, 33, 40) | shipped — the tray offers only the client's five swatches. A constraint on CHOICE, not on score |
| **two conflicting clients** (22, 30, 38) | shipped — the Brief row scores the **worse** of the two fits, never the average, and names which client is unhappy. Each second client's taste is a *neighbour* of the primary style, so a room that pleases both exists, and the anti-paywall gate re-proves it every build |
| must-haves · avoid-list · mood axes | shipped |

---

## 8. The economy

### 8.1 Two currencies, and two things that only look like currencies

| | Type | Buyable | Spendable | Start |
|---|---|---|---|---|
| **Coins** | soft | yes | yes | 2,500 |
| **Gems** | hard | yes | yes | 15 |
| **Paint Brushes** | taste | **never** | Style Book only | 0 |
| XP / Level | counter | no | no | 0 |
| Pass Keys | counter | no | pass steps only | 0 |
| Consults | derived stock | ad / coins | help only | 0 |

**Deliberately not shipped:** keys-as-entry-fee, lives, tickets, event tokens.

**Paint Brushes were on that list until 7 Sep 2026**, with the argument that the reference's third
currency "exists solely to gate its Stylebook — coins do that job", and that five currencies is how
a relaxing game starts to feel like a spreadsheet. That argument was right about a currency coins
could also produce and wrong about the one shipped in §8.9: brushes cannot be bought, converted or
granted, so they are not a second wallet — they are a rank, and the shelf they open is the one
place a payer and a free player stand in the same queue. See §8.9 for the invariants and the gate
that holds them.

**The starting bank is 2,500, not the reference's 26,000.** They must front-load a huge bank
because every placement is a purchase. Ours only has to cover the first *want*.

**Gems buy time and choice. Gems never buy quality.** Sinks: reroll a brief constraint (5),
instant-finish a repeat (3), coin conversion (100 → 4,000), Atelier stage skip, Limited Series
second entry (10), wheel respin (5). Sources average ~3/day, ~90/month free.

**Gems reach the catalogue through exactly one door (shipped 2 Sep 2026), and it is a door coins
already open** — `src/lib/exchange.js`:

1. **A published, fixed rate** — 40 coins a gem, printed on the button and stated in the shop. There
   is no gem price list, so nothing can ever be gem-only by having been priced that way.
2. **Nothing off sale is reachable** — the ~40% of the catalogue that is `forSale: false` stays
   earn-only at any balance. That is "gems never buy quality" made executable.
3. **Coins first, always** — a purchase spends every coin it can before it asks for a gem, so a gem
   is the remainder and never the price.

Because of (1) and (2) the anti-paywall gate does not weaken: it proves every brief reaches 5★ from
coin-priced items alone, and gems only shorten the wait for those same items. The contrast with the
reference is the whole point — their checkout reads *"Insufficient Funds"* to a player holding
32,000 coins, because the gate was gems.

### 8.2 Price tiers — scarcity, not quality

| Tier | Price | What | How you get it |
|---|---|---|---|
| Everyday | 150 | S props, paints, textiles, tableware | coins |
| Signature | 400 | M — chairs, lamps, rugs, plants | coins |
| Statement | 900 | L — sofas, beds, wardrobes, chandeliers | coins |
| Keystone | — | completes a collection | collection completion only |
| Atelier | — | animated / rare-finish showpieces | pass, League, event, chapter |

```
catalogue mix  S 45% / M 35% / L 20%
AvgPrice = 0.45×150 + 0.35×400 + 0.20×900 = 387.5 ≈ 390 coins
```

**The colourway rule:** if you own the base design, any colourway costs **35% of tier price**
(53 / 140 / 315). A colourway is nearly free to produce, so pricing the cheap-to-make content
cheaply **makes the economy and the art pipeline pull in the same direction**, and makes a
"25 SKUs this week" drop read as generous rather than as a 9,750-coin bill.

**~40% of the catalogue is not for sale at any price** — chapter rewards, Keystones, pass items,
events, League tiers. That stops a whale finishing the game in an afternoon and makes a free
player's collection feel earned.

**No gacha.** No loot boxes, no mystery furniture. The only randomised element is a Daily Wheel
of coins/gems/consults — never items.

### 8.3 Payouts

| Band | Levels | Base | 4★ ×1.15 | 5★ ×1.30 | Repeat 40% |
|---|---|---|---|---|---|
| A | 1–5 | 300 | 345 | 390 | 120 |
| B | 6–14 | 450 | 518 | 585 | 180 |
| C | 15–24 | 600 | 690 | 780 | 240 |
| D | 25+ | 750 | 863 | 975 | 300 |

First clear **+100**. A replay pays only the **star delta** — the improvement, never the whole
payout again.

```
newSlots    = min(4, unplayedCampaignBriefs)
repeatSlots = 4 − newSlots
adSlots     = up to 2 more, rewarded video
```

As the backlog empties, the board silently shifts from four full-rate jobs to four 40%-rate
ones. The player experiences it as *"my regular clients are calling back"* — not as a nerf.

### 8.4 The faucet formula

Every retune must re-run this line. It pins the economy to what the art pipeline can produce.

```
DailyCoinFaucet_steady = (SKUs_per_week × AvgPrice × AffordShare) ÷ 7
  = (8×390 + 17×137) × 0.8 ÷ 7 ≈ 623 coins/day
```

Early income is legitimately ~5× higher because the player is emptying a **backlog** (240 items
against 25 owned ≈ 84,000 coins of latent desire), not racing the treadmill. The faucet must
*decay* from backlog rate to steady rate, and it does so through board composition — an
authored, explainable mechanism, never a nerf.

### 8.5 The 30-day model

| Source | D1–3 | D4–10 | D11–20 | D21–30 |
|---|---|---|---|---|
| Board — new | 1,780 | 2,472 | 1,580 | 963 |
| Board — repeat | — | — | 480 | 900 |
| Daily challenge | 600 | 600 | 600 | 600 |
| Daily gift | 200 | 370 | 370 | 370 |
| Wheel | 130 | 130 | 130 | 130 |
| Pass / streak / League | — | 545 | 545 | 545 |
| **Median/day** | **~2,710** | **~4,117** | **~3,705** | **~3,508** |

```
30-day income (median, no ads)      ≈ 112,000
SINKS
  catalogue 155 items × 390            60,450
  Atelier stages                       43,000
  consults, rerolls, rounding           3,000
                                     ─────────
                                       106,450
→ within 5%. The economy closes.
```

**The Atelier** — five rooms × eight stages at `3000 × 1.35^n` ≈ **430,000 coins**, 215 days of
sink at the D30 surplus. This is precisely what was diagnosed as missing in Redecor: nothing to
strive for long-term, so retained players accumulate reserves, which forces a painful rebalance,
which cost 46% of MAU in four months. **The Atelier is why we never have to nerf anything.**

### 8.6 The first pinch point — a want, not a wall

**Day 2–3, end of Chapter 2, Level 5–6.** The brief asks for a style the player owns nothing in.
The shop surfaces the Coastal Linen Collection: 10 pieces, 9,000 coins, 25% off. Balance ~3,660.
**Shortfall ≈ 5,340.**

The player can still complete the brief with what they own and still score 4★ — the build gate
guarantees it. They just want the good version.

**Starter Bundle · $2.99 · session ≥ 4 AND first collection shortfall.** 2,500 coins + 20 gems +
the 3 cheapest pieces of *that* collection ≈ **5,100 of value against a 5,340 shortfall**. Not a
coincidence: a starter bundle should be priced to almost exactly close the first real shortfall.

### 8.7 The anti-paywall guarantee, in executable form

```
check-catalog.mjs --paywall
  for every brief B:
    inventory ← all items where tier ∈ {Everyday, Signature}
    assert maxAchievableScore(B, inventory) ≥ 92      # the 5★ threshold
  FAIL the build otherwise
```

It also catches a subtler bug no amount of playtesting finds at 150 briefs: **a brief whose
target style has no cheap items is unwinnable for a free player.**

### 8.8 The nine inflation levers

1. Anti-farm star delta on replays
2. Repeat commissions pay 40%, capped 4/day
3. Board cap — 4 new + 2 ad-extended
4. Rewarded caps — 2 board, 1 wheel, 1 consult per day
5. The Atelier — 430,000 coins of scaling sink
6. Keystones are not purchasable
7. Level-gated shop stock (L5/10/15/20/25/30)
8. **No coin cap** — capping a balance is what makes players feel cheated; use sinks
9. Every constant is an RC key

**Deflation tripwire:** median balance below one average item price (390) for three consecutive
days → A/B the board cap up.

---

### 8.9 Paint Brushes and the Style Book

**One currency, one sink, and nothing money can do about either.**

| | |
|---|---|
| Earned by | a perfect Eye (3) · a room's **first** five stars (2) · a finished Limited Series (5) |
| Bought with | nothing. There is no product, no price, no exchange rate and no live-ops key |
| Spent on | Style Book plates, and nothing else |
| Whole book | 6 plates · 445 brushes · 18 finishes |
| Runway | ~185 days for a steady player — six times the shop's 31 |

The **Style Book** is 18 wall and floor finishes that are `forSale: false`. That field is the lock,
not a label: `exchange.js` already refuses to let gems reach anything off sale at any balance
(§8.1) and `economy.priceOf` returns `null` for it, so the shop cannot price one and the gem door
cannot open one. Brushes are the only remaining door.

**Why surfaces and not furniture.** A brush-only sofa would be a piece a free player is missing,
and §8.7 would have to argue that it does not matter. A brush-only *finish* is a different
sentence: the room already has a wall and a floor, every brief is still five-starrable from
coin-priced pieces alone — `check-scoring-determinism` re-proves it with these items in the
catalogue — and what the book sells is a better way to say the same thing. Each finish sits on an
existing palette swatch (ΔE ≤ 5) and earns its place with a stronger, more specific style reading,
not a colour nobody else has. A chip 22 ΔE off the palette is a strictly bad option wearing a nice
name; that lesson is already in `gen-surface-items.mjs`.

**`check-brushes.mjs` proves four things every build**, because this is exactly the promise that
decays one reasonable commit at a time — a rewarded-ad card, a bundle that "also includes
brushes", a conversion added after a complaint:

1. every award names a declared source in `brushes.js`, and every declared source is actually used;
2. no line anywhere puts a brush next to a price, product, bundle or offer;
3. no exchange exists in either direction;
4. Remote Config carries rates only — no key that could make brushes purchasable from the console.

`check-runway.mjs` reports the book beside the shop and the sink, and **fails** if the book ever
finishes before the shop does: the elite layer must not be the easy one.

### 8.14 Gem packs — the line the storefront refused and this document always allowed

§8.1's table has said **Gems · buyable: yes** since the first draft. No product ever sold one, and
the Store tab printed *"Coins and gems are not for sale here, and never will be"* — not a stricter
reading of §8.7 but a contradiction of it, and it removed the line this genre earns most of its
money on. Naavik's post-mortem of the nearest competitor puts unlocking materials at **over half of
non-subscription IAP revenue**.

| | gems | price | in coins | share of the shop |
|---|---|---|---|---|
| A handful | 60 | $1.99 | 2,400 | 3% |
| A pocket | 170 | $4.99 | 6,800 | 8% |
| A drawer | 380 | $9.99 | 15,200 | 18% |

**Coins are still not sold.** A coin pack would be a second door with its own rate to keep in step
with `exchange.js`; gems already have one door and it carries three locks — a published rate
(40 coins a gem), coins-first spending, and nothing `forSale: false` reachable at any balance. A
gem pack therefore shortens a wait and cannot buy a piece a free player is locked out of, a Paint
Brush, or a point of score.

**The ceiling is a FRACTION, not a price.** The largest pack stays under a fifth of the catalogue
at full price. An 800-gem tier was drafted and dropped: it buys 37% of everything in one tap, and a
shelf a third of which arrived in a single purchase is not a shelf anybody earned. As content
lands the same fraction allows a larger top tier — `npm run plan:runway` is where that is read, and
`check-gempacks.mjs` fails the build if any tier crosses it.

### 8.15 The Designer Quest — three things today

Three tasks a morning, seeded off the local date so everyone gets the same three. Every one is
something the player was going to do anyway — finish a room, train the eye, vote, add a piece — and
the screen only notices that they did it. The **set** pays the gems (5) and the parts pay coins, so
three are worth more than the sum. Fourteen tasks in the pool, never two measuring the same thing
on one day, and `dailyStats.js` is the per-day ledger they read. No task can be completed by
paying, and none pays an item or a Paint Brush.

### 8.16 The designer ladder — an endless offer that only climbs

Four rungs a season, the first **free**. Each rung unlocks the next and the next is a better rate:
10 free → 70 at $1.99 → 190 at $4.99 → 300 at $6.99, which is 22% more gems a pound at the top than
at the bottom. Rungs must be taken in order — a rung that can be bought out of turn makes the
climbing value a menu where everybody takes the best row. It resets monthly with the pass, so a
returning player is met with a gift rather than an invoice.

### 8.17 Today's shelf — a discount, not a giveaway

Three coin-priced pieces at 25% off, the same three for everyone, until midnight. **The pick
depends on the date alone.** The first cut excluded what the player already owned, which sounds
like it avoids a dead row and instead makes the shelf move under them — buy the rug and a fourth
piece slides into its place. Owned rows stay and say Owned; a player who owns all three sees a dull
shelf, which is the honest signal that the shop has nothing left for them.

It is a discount because §8.5's runway is this game's tightest number: handing out a piece a day
shortens it, while a discount shortens the wait for three specific pieces and leaves the curve
alone. Live-ops can retune the depth but not past 60% — a giveaway is refused at the edge.

### 8.10 Portfolio, Inventory, followers and the Daily Top Designers board

**Portfolio.** Every finished room, best first — it is the wall you show people, and a
chronological feed puts your worst afternoon at the top. Three states, which are the reference's
three translated to a game whose scorer decides instantly:

| State | Means |
|---|---|
| **Rated** | finished and scored, kept to yourself |
| **In voting** | shared to the Showcase, no hearts yet |
| **Result ready** | shared, and people have hearted it |

None of them is a spinner pretending to be a jury. A player who never opens the Showcase sees a
wall of Rated rooms and is missing nothing.

**Inventory.** Grouped by category with a total per group, because "how many rugs do I own" is the
question the screen is open to answer. A **count** is printed only on things that actually deplete
— consults and brushes. Printing ×1 on two hundred sofas would be a number that never changes:
a piece is bought once and placed for ever (§8.1), which is the whole difference from the
reference's rent-per-design model.

**Followers, and why they do not reopen §12.** The moderation plan is a claim about *channels*: a
design cannot carry a slur because nothing user-authored crosses the wire. A comment is a channel.
A **follow is not** — it carries one bit, and the only name attached is the adjective+noun handle
the server generated from the player's own anonymous uid. No field is added that a person can type
into, so the guarantee is unchanged and still enforced the same way: every field is an id or a
number.

**Daily Top Designers.** Ranked by five-star rooms submitted today, tie-broken by hearts — the
reference's rule (a 5.0, then how many votes it drew) translated to a scorer that explains itself.
The ledger is written server-side on submit, one entry per brief per day, so re-submitting the same
room is not a second five-star and the board is one ordered query however large the game gets.
Tapping a designer opens their portfolio, filtered on the *viewer's* device to briefs the viewer
has reached — their rooms from further ahead are spoilers, and only the viewer knows how far they
have got.

**On a quiet day the board is empty, and it says so.** A generated field of plausible designers
would look better in a screenshot and would be a lie the first player to five-star three rooms and
not appear would catch.

---

## 9. Help, and the absence of failure

**There is no fail state. There is no loss. There is nothing to lose.**

| Situation | What happens |
|---|---|
| Room incomplete | Submit stays grey. The game never says "wrong"; unfilled slots keep pulsing. |
| You regret a placement | Remove it. Full refund, always. Or undo, unlimited, both directions. |
| Low score | **2★ floor — "Delivered."** The client still pays the base fee. Progress never decreases. |
| **Below 3★** | **The Revision beat.** The client writes back with one kind, specific note. The room reopens with all your work intact and the weak criterion highlighted. Re-submit free, unlimited, no ad, no timer. |
| **3★ and above** | The same beat offered as **Polish** — opt-in, identical mechanics. If revision only appeared after a bad result, revision *would be* a failure signal. Offering it to everyone makes it a craft loop. |
| A finished room, later | Always re-openable. **Recorded star is max-of, never overwritten downward.** |

### 9.1 Making a player with no taste feel talented

Six systems, all free, none gated:

1. **Guaranteed-good palettes.** Every brief ships a hand-authored 5-swatch set. On-palette items
   sort first; the rest are marked with a neutral dot — **never blocked, only ordered.**
2. **Curated eligibility.** The tray never offers an item that would look wrong in that slot.
   No wrong answers on the menu — only good, better and best.
3. **The Designer's Eye** — free, unlimited. Highlights the 2–3 slots with the highest potential
   gain. **Tells you where to look, never what to pick.**
4. **Consult (⚡)** — reorders the tray by predicted gain. 3 free per commission, then a rewarded
   video or a token. Our highest-intent ad placement, firing at the exact moment of indecision.
5. **Auto-Style** — the panic button. Fills every empty required slot with a coherent, on-brief
   set calibrated to land at ~4★. The player then edits it. Converts blank-canvas paralysis into
   "let me fix what the assistant did", which is how design actually works for non-designers.
6. **Teach, don't just score.** Every item has a real name and a one-line designer note —
   *"Low arms keep the sightline to the window open."* For this audience the feeling of
   acquiring taste **is** the retention mechanic, and it costs one line of copy per item.

### 9.2 The Consult economy

Derived from commissions finished, never stored — so the balance can never drift out of step
with progress. `STAGES = [{7→1},{8→2},{9→3}]`, cycle 24. Median 6 commissions/day ≈ **1.5
Consults/day earned**. Plus rewarded refill, daily gift day 3, streak day 3, pass free track, and
a deliberately poor-value coin purchase (3 for 900) — Consults should be earned.

**Reroll Tray is strategically important.** The reference's runner-up complaint is *"sometimes
all the options are ugly and there's no skip button."* Reroll turns that dead end into an action,
and the first one per commission is free so it never reads as a shakedown.

---

## 10. Meta systems

| System | Shape |
|---|---|
| **The Atelier** | The player's own studio. Unlocks at L3. Five rooms × eight stages, `3000 × 1.35^n`. A completed room becomes the **home-screen background**. |
| **Collections** | 24 at launch, 6–10 SKUs each, themed. A collection is a *grouping over existing items* — zero new art. Completing one pays 1,500 coins + 2 gems + a **Keystone** that cannot be bought. |
| **Daily Gift** | 7-day cycle, ~2,600 coins/week, day 7 pays a random unowned Statement item. |
| **Daily Challenge** | Brief derived from the local date by seeded shuffle. Server-free, works offline, everyone in a timezone gets the same brief. 400 coins + 100 XP. |
| **Streaks** | D3/D7/D14/D30 milestones, **plus one grace day per calendar month** — cheap goodwill that removes the "I lost 40 days because I flew somewhere" one-star. |
| **Weekly League** | Ranked on **effort, not taste** — commissions cleared, stars above 3, challenges, streak days. Ranking people on taste is Covet's decade-long trap. |
| **Design Pass** | 30 steps × 5 keys, calendar-month season. 8 keys/day median → finishable in 19 days. Free track ~4,500 coins; paid $6.99. **Items kept permanently** — say so on the purchase screen. |
| **Seasons** | Calendar-month, aligned for everyone. A rolling per-player window gives every install a different clock and makes "SEASON ENDS IN 12D" meaningless. |

---

## 11. The reveal, and sharing

The highest-ROI four seconds in the product — it is the screenshot, the share card and the UA
creative all at once.

| Beat | ms | What |
|---|---|---|
| 1 | 300 | All chrome slides off. Silence except a low swell. |
| 2 | 200 | **Hard cut back to the empty plate.** This beat does all the work — it re-establishes the "before" a heartbeat before the payoff. |
| 3 | 900 | **The wipe.** Soft diagonal sweep revealing the finished composite, each item scale-popping as the edge crosses it, staggered back-to-front. |
| 4 | 500 | Lights up. Lamp glows fade in; the plate crossfades day→lit. |
| 5 | 900 | Stars fill left to right, rising chime per star. |
| 6 | 1000 | The three criterion rows deal in as cards, each with its reason and **[Show me]**. |

**~3.2 s at MVP (beats 1–3 + stars), skippable after the wipe** — never before, because the wipe
*is* the product. `prefers-reduced-motion` collapses it to a 300 ms crossfade.

**Share card:** 1080×1350, vertical before | after split, client quote, star row, room name and
location. Every player who taps Share is manufacturing the exact creative the genre research says
converts best.

---

## 12. Social — and the one line that is the entire moderation plan

```
submission = { briefId, slots: { slot_03: "sofa_linen_sage_01", … }, score }
```

**Nothing user-authored is ever transmitted except a list of item ids per slot.** The receiving
client re-renders from ids against its own catalogue. There is no free text, no uploaded image,
no custom item, no free placement — so **a design cannot contain a slur, a phallus or a logo,
because there is no channel through which one could arrive.**

The only remaining free-text surface is the handle, so remove it: a generated default plus a
picker of curated adjective+noun combinations. **Zero moderation queue, zero staffing.**

| Version | Ships | Moderation load | State |
|---|---|---|---|
| v1 | Share card only | none | shipped |
| v2 | Showcase feed — id-list rendered, ❤️ only, no comments, no follows. Likes pay the author 5 coins, capped 100/day. | none | **shipped 2 Sep 2026** |
| v3 | Voting — gated at ≥5,000 DAU, **daily challenge only, never the campaign** | ~nil | not built — the DAU gate is not met, and building it early is how the throughput maths below gets forgotten |
| never | Free-text comments. Custom handles. Uploaded images. | ∞ | |

**How v2 ENFORCES the claim rather than asserting it** (`functions/showcase.js`):

- **The handle is server-generated.** The client never sends one — it is a curated adjective + noun
  pair derived from the player's own uid, so it is stable, pronounceable, and cannot be a slur. The
  last free-text surface in the design is *removed*, not policed.
- **Every field is an id or a number**, matched against a strict pattern with a length cap and a
  count cap. Anything else is dropped rather than rejected, so an older client never loses a design.
- **The payout is a ledger, not a balance.** The 5-coins-a-like cap of 100/day is enforced in a
  server transaction; a cap the client applies is a cap a modified client ignores.
- **Firestore denies all direct client access.** Every read and write goes through a callable, which
  is where all of the above lives.

A design is ~400 bytes on the wire and is re-rendered locally from the viewer's own catalogue, so
nothing a stranger sends can draw anything the viewer's build does not already ship.

The daily-challenge-only rule fixes the throughput maths that breaks everyone else: one
submission each and ~10 votes each gives **10 votes per submission independent of DAU**, where
the reference's every-submission model needs voters to cast eight times more votes than they
submit — which is why their designs take two hours and ours would resolve in minutes.

---

## 13. Art direction

**ATELIER REAL — bright, high-key photographic realism.** The look of a good interiors catalogue
shot on a grey seamless: physically accurate materials, true proportions, soft directional
daylight from the upper left, open shadows rather than deep ones, crisp focus edge to edge, no
depth-of-field blur. West Elm or Muji product photography, not architectural render.

**UI:** warm neutral ground, coral accent, generous rounded corners, a soft rounded sans.
The room is a **rounded-corner card inset from the screen edges**, not full-bleed.

### 13.1 The four drifts

| Drift | Control | Status |
|---|---|---|
| **Scale** | Real metres × the px-per-metre of the nearest anchor that will draw it | 🔒 locked |
| **Grade** | One desaturation + black lift over everything; grain **off** for photoreal | 🔒 locked |
| **Light** | Asked for, then **measured** — highlight-centroid minus shadow-centroid, eroded core mask, linear light | ⚠ gated |
| **Camera** | Prompt + reference plate. You cannot constrain a diffusion model's virtual camera by describing it. | ⚠ gated |

### 13.2 Asset spec

| | |
|---|---|
| Item sprites | Trimmed cut-outs, WebP q76 / alphaQuality 100. Size class **derived** from `long_edge_m × max anchor px-per-metre`, snapped to a tier (128 / 192 / 256 / 384 / 512 / 640 / 768). |
| Room plates | 1440×1080 WebP `bg`, optional `mid` occluder, optional `fg`. Generated at 1536×1152 (the /16 rule) and downsampled. |
| Minimum feature | **2 px in the final sprite.** Below 1.5 px a diagonal stroke ripples 20–30% in opacity — the "dashed chair leg". The remedy is a size-class bump, never a re-roll. |
| Memory | ≤35 MB decoded per room on a Galaxy M13. |
| Palette | 12 master swatches, **solved** for CVD separation, not picked by eye. Every pair separates by ΔE76 ≥ 12 or ΔL* ≥ 15 under normal, protan, deutan and tritan vision. |

---

## 14. Data schemas

### Item
```jsonc
{
  "id": "sofa_linen_sage_01",     // NEVER renumbered. Deleting retires an id; ids never shift.
  "set": "sofa_linen", "variant": "sage",
  "cat": "sofa", "class": "L", "mount": "floor", "layer": "furniture",
  "w": 806, "h": 416, "objW": 640, "objH": 372,   // canvas vs object extent
  "anchor": { "x": 0.50, "y": 0.94 },  // ★ contact point — placement origin AND Y-sort key
  "pxPerMetre": 240, "sizeM": { "w": 1.85, "h": 0.78, "d": 0.88 },
  "styles": { "scandi": 1.0, "minimal": 0.7 },
  "mood": { "warm": 0.2, "calm": 0.7, "ornate": -0.6 },
  "swatch": "sage", "deltaE": { "chalk": 41.2, "linen": 33.8, … },
  "price": { "cur": "coin", "amt": 900 }, "unlock": { "level": 12 },
  "tier": "standard",             // ★ RULE: tier NEVER multiplies score
  "note": "Low arms keep the sightline to the window open.",
  "lqip": "data:image/webp;base64,…", "dhash": "d1f0…",
  "src": { "model": "gpt-image-2", "license": "generated-in-house" }
}
```

### Room
```jsonc
{
  "id": "room_loft_01", "name": "Afternoon Loft", "location": "Normandy, France",
  "plate": { "bg": "plates/loft_01_bg.webp", "w": 1440, "h": 1080 },
  "light": { "azimuthDeg": 315, "elevationDeg": 25, "kelvin": 5400 },
  "calibration": { "horizon": 0.42, "c": 725 },
  "framings": { "wide": [0,0,1440,1080], "detail": [380,500,700,525] },
  "anchors": [ … ]
}
```

### Slot
```jsonc
{
  "id": "s_sofa", "kind": "floor_large", "x": 0.38, "y": 0.76,
  "pxPerMetre": 247,              // ★ plate-px per metre AT THIS DEPTH — authored, not computed
  "z": 20,                        // 10 wall · 20 back floor · 30 mid · 40 front · 50 table
  "accepts": ["sofa"], "class": "L", "layer": "furniture", "required": true,
  "nudge": { "dx": 0.045, "dy": 0.020 },
  "flip": true, "occludedBy": ["mid"], "excl": ["s_console"]
}
```

**Two conventions delete most of the complexity:** room space is normalised to the plate
(`x, y ∈ [0,1]`), and **perspective is authored, not computed** — each slot carries its own
px-per-metre, set once in the editor by dragging a reference. There is no camera matrix, no
vanishing point and no per-item perspective maths anywhere in the runtime.

---

## 15. What we refuse to copy

Mapped one-to-one against the reference's top complaints.

| # | Theirs | Ours |
|---|---|---|
| 1 | The room costs more than the room pays — a **"Rental Total"** at checkout, in their own word | **Items are owned. Placing and submitting are free, forever.** |
| 2 | The wall at level 16–20, day 3–4 | No wallet gate on playing. Our D3–D7 curve is a content problem, not a throttle. |
| 3 | "The voting is rigged" (217 helpful) | Deterministic, on-device, **published** scoring. |
| 4 | Voters ignore the brief (558 helpful — the most-upvoted review on the listing) | **The brief IS the score**, with a button that rings the items that cost you. |
| 5 | Rewarded ads break and the coins vanish | Settlement watchdog on day one; **no reward is ever ad-only.** |
| 6 | The best options are gem-gated — a captured checkout blocks a player holding **32,000 coins** because they are 20 gems short | **Gems buy time and choice, never quality** — enforced by a build gate. |
| 7 | Inventory you own is locked out of most events | **What you own, you can always use. Every brief. Zero exceptions.** |
| 8 | VIP sells throughput at ~$19/mo | No subscription in v1. If one ships it removes friction, never sells submissions. |

**Also deliberately not copied:** the 2-hour voting wait and the four-slot submission queue —
our results are instant. Any energy, lives or timer, including the disguised ones. The black-box
score. "Hundreds of photoreal items" — we ship 240 honest ones and say so.

**And the two things we do that they simply do not:**

1. **A score that argues its case.** Three named rows, a plain sentence each, and a button that
   shows you the exact items. The trust vacuum in this genre is sitting unclaimed.
2. **A game that teaches taste.** Named items with real design reasoning, layer vocabulary,
   palettes you learn to recognise. Players don't just want pretty rooms — they want to believe
   they are getting better. Nobody in this category is serving that, and it is nearly free.

---

_Reference teardown reconstructed from store listings, the developer's own FAQ, the iTunes
reviews feed and 165 screen-transition frames pulled at 1080×1728 from three gameplay
walkthroughs. Where the frames contradict the written sources, the frames win._
