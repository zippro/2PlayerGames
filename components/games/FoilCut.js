'use client';

/**
 * Foil Cut — area-capture game (Qix / Volfied lineage, rebuilt for touch).
 *
 * The board is a fixed 40x56 grid. Unclaimed cells wear a metallic FOIL sheet with the
 * artwork ghosted faintly through it; leaving claimed ground opens a CUT, and returning
 * to claimed ground seals it — every region the blots cannot reach becomes yours and the
 * foil peels off. A blot touching an open cut REWINDS it and costs a heart; it never kills.
 *
 * Two things drive most of the code here:
 *  - The board is AUTHORED, not derived from the viewport. A percentage target has to mean
 *    the same amount of work on every handset, so cell size letterboxes and the grid never
 *    changes shape (studio rule 3 — levels are authored, and nobody can author a board whose
 *    row count depends on the phone).
 *  - Effects are scene-relative (fractions of `cell`), but anything compensating for a
 *    FINGERTIP is in physical CSS pixels. A swipe threshold of `cell * 2.2` is 3mm on a
 *    phone and 11mm on a desktop pane — the same rule that cost 5 points of L1 completion
 *    last time, read backwards.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import {
  sounds, vibrate, playSweep, playNoiseBurst, scaleNote,
} from '@/lib/sounds';
import { analytics } from '@/lib/analytics';
import { cfg, refreshConfig, DEFAULT_CONFIG } from '@/lib/foilcutLiveops';
import {
  STAGE_SIZE, stageOf, stageProgress, stageReward, MODES, MODE_IDS, modeRules, modeOpen,
  ACHIEVEMENTS, achState, achPending, counters, SKINS, TIERS, TIER_COLOR, skinById, pendingClaims,
  MODE_OPENS_AT,
} from '@/lib/foilcutMeta';
import {
  PARTS, PART_BY_ID, BLANK_RIG, readRig, rigEffects, blocked as rigBlocked, nextTier,
} from '@/lib/foilcutRig';

/* PLAYABLE-AD MODE. The admin's playable studio builds this same bundle with window.__PLAYABLE
   set: { level, store: { ios, android } }. The game then IS the ad -- one board, no consent, no
   menu, no wallet -- and the win panel's one button is the store. Nothing here is a second
   engine; a playable that drifts from the game it advertises is the first thing a player
   notices after installing. */
const PLAYABLE = (typeof window !== 'undefined' && window.__PLAYABLE && typeof window.__PLAYABLE === 'object')
  ? window.__PLAYABLE : null;
function playableCTA() {
  if (!PLAYABLE) return;
  const store = PLAYABLE.store || {};
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const url = (ios ? store.ios : store.android) || store.android || store.ios || '';
  try { window.dispatchEvent(new Event('mkt:end')); } catch { /* no listeners */ }
  try {
    if (window.FbPlayableAd && window.FbPlayableAd.onCTAClick) { window.FbPlayableAd.onCTAClick(); return; }
    if (window.ExitApi && window.ExitApi.exit) { window.ExitApi.exit(); return; }
    if (typeof window.install === 'function') { window.install(); return; }
    if (window.dapi && window.dapi.openStoreUrl) { window.dapi.openStoreUrl(url); return; }
    if (window.mraid && window.mraid.open) { window.mraid.open(url); return; }
  } catch { /* fall through to a plain open */ }
  if (url) window.open(url, '_blank');
}

const EMPTY = 0;
const CLAIMED = 1;
const TRAIL = 2;
/* Bolted to the wall: pipes, windows, AC units. Never claimable, solid to everyone, and
   excluded from the percentage denominator so a target still means what it says. */
const WALL = 3;

/* Authored board. Never derived from the viewport — only the cell size is. */
const GW = 40;
const GH = 56;
const BORDER = 2;
const INTERIOR_MAX = (GW - BORDER * 2) * (GH - BORDER * 2);

/* Pace. A full-height cut is 56 / 24 = 2.33s; a perimeter lap is ~5s at SPEED_SAFE.
   The two move together — the ratio is what makes running home feel like relief. */
/* PACE. Measured before this changed: two cuts finished a board in chapters one to four --
   4.7 seconds of cutting for a whole sector -- and 41% of the campaign fell to two cuts. A
   mobile puzzle level that is over in five seconds is not a level, and it is also the reason
   nothing with a wind-up ever got to act: the dog needs the line to reach a length, then barks
   for 0.35s, then hunts. On a five-second board it is scenery.

   Both numbers move together and the RATIO is preserved (1.58), because the ratio is what makes
   running home feel like relief rather than like a second chore. A full-height cut goes from
   2.3s to 3.5s, and a board from ~5s to ~14s of cutting -- which is the point at which the
   fuse, the dog and the searchlight all have room to matter. */
const SPEED_CUT = 16;
const SPEED_SAFE = 25;
const REWIND_TIME = 0.45;   // seconds, constant regardless of how long the cut was
const INVULN = 0.6;         // seconds of grace after a rewind hands control back

/* Input. PHYSICAL units — CSS px and fractions of the board, never cells. */
const SWIPE_MIN = 24;       // px before a drag becomes a turn
const SWIPE_REARM = 34;     // px before the NEXT turn in the same gesture
const SWIPE_DOM = 1.5;      // axis dominance: a diagonal drag must not fire
/* ...unless the rake is fitted, and then the band in the middle of the dial is the diagonal.
   2.4 is wide enough that a deliberate corner-ward flick always lands and narrow enough that a
   sloppy horizontal one never does -- checked against SWIPE_DOM so the two bands cannot both
   claim the same gesture. */
const DIAG_BAND = 2.4;
const FLICK_DIST = 14;      // px, with speed, fires a genuine flick ~30ms earlier
const FLICK_SPEED = 0.7;    // px/ms
const LEAD_FRAC = 0.155;    // DRAW lead as a fraction of the board's short side (~18mm)
const PENDING_TTL = 320;    // ms a buffered turn survives; nothing outlives a seal
const TURN_SNAP = 0.35;     // take a turn immediately if the ship has barely left the cell
const DEAD = 0.7;           // DRAW dead zone, in cells
const AXIS_HYST = 1.35;     // DRAW axis flip needs a clear win, not a tie
const PERP_MIN = 0.6;

/* Feel */
const SLOW_PLAYER = 0.20;   // a near miss slows the THREAT, not the player
const SLOW_ENEMY = 0.60;
const SLOW_BUDGET = 1.2;    // seconds of slow-mo, refilling at 0.2/s — an event, not a state
const NEAR_STRIDE = 4;     // sample the whole line, not a window with edges to get wrong
const NEAR_R = 3.5;
const WALL_FOLLOW = true;   // round the border corners instead of stopping dead

/* The fuse. Without it the dominant strategy against every threat in this game is: draw a
   long line, freeze where nothing is, watch the drone turn away, resume. Qix answered this
   with the Sparx fuse and every piece of it already exists here. */
const FUSE_WARN = 1.2;     // s of a non-growing line before the fuse lights
const FUSE_RATE = 12;      // cells/s it eats from the ANCHOR end toward your hand

/* VOLFIED'S SPARK, and it is the deepest single idea in the lineage.
   Qix killed you the instant anything touched your line. Volfied instead lights a spark AT
   THE POINT OF CONTACT which then runs down the line toward your hand — seal the area before
   it arrives and you pay nothing. A punishment became a play: every contact is now "seal now,
   turn for the nearest edge, or outrun it".
   The rate has to EXCEED the writer's cut speed or the spark can never catch anyone who keeps
   drawing forward, and it collapses into a second fuse. What matters is the NET closing rate,
   not the absolute number: at 24 c/s of cutting a 30 c/s spark closed at 6, so the time you had
   was the depth you were at when it lit -- caught 5 cells from your hand gave you 0.8s, caught
   back at the anchor gave you 5s. The punishment scaled with how greedy the line was, which is
   exactly where the decision belongs.
   When the cut slowed to 16 this number had to come with it. Left at 30 the net would have gone
   from 6 to 14, which is not a harder game, it is a different one: every spark would reach the
   hand before the player could finish the thought. At 20 the net is 4 and the relationship the
   paragraph above describes is intact. */
const SPARK_RATE = 20;
const WARD_REGROW = 10;
const COVER_REFUND = 1.0;     // s of cover returned per percent a seal pays
const COVER_SCALE = 1.5;      // authored cover seconds, rescaled to the sector's new length       // s before a tier-2 ward cell comes back, once per board
const SPARK_COOLDOWN = 1.4;   // s before the same enemy can light another

/* WHAT EACH THREAT COSTS, and why the answer cannot be "one heart" for all of them.
   A spark is a race, not a hit: it runs back along your own line toward your hand while you
   keep cutting forward, so what a threat really costs is the NET closing rate it lights. Every
   threat lighting the same 20 c/s made the whole roster one enemy wearing seven sprites, which
   is what the owner was describing when they said the dog does nothing and the game is cheap.
   Against a 16 c/s cut: net 2 is ten seconds of warning from twenty cells deep, net 16 is
   nothing at all. Read the table as "how long you have", which is what the player feels.
     tack   net  2  it never moved. You had every warning there is, so it forgives.
     drone  net  4  the reference the fuse and the depth mechanic were tuned against.
     warden net  8  its body. The gun keeps the drone rate, so the body is the worse end.
     wasp   net 12  small, fast, re-aims. The thing you cannot plan for punishes hardest.
     hauler net 16  too big to be surprised by, so touching one is simply the line.
   The two that do not light a spark at all take the heart outright: both stand on ground you
   already own, where there is no line to run home along. */
const BITE = {
  tack:   { rate: 18 },
  drone:  { rate: 20 },
  shot:   { rate: 22 },
  warden: { rate: 24 },
  mite:   { rate: 24 },   // it is the SPEED that gets you, not the burn
  wasp:   { rate: 28 },
  slug:   { rate: 34 },   // big, slow, and touching one is close to the whole line
  hauler: { rate: 32 },
  ember:  { rate: 40 },   // nothing else on the board burns this fast: net 24 against the cut
  dog:    { instant: true },
  light:  { instant: true },
};
const biteOf = (e) => (e && BITE[e.boss ? 'warden' : e.t]) || BITE.drone;

/* Pickups are a parallel array, never a fifth cell state: `grid` is tested against
   EMPTY/CLAIMED/TRAIL/WALL in nine hot paths, and a PICKUP value would read as impassable
   to closeLoop's fill and silently split a region. */
const SMOKE_TIME = () => cfg('emp_seconds');
const PICKUP_R = 1.4;
const UI_FONT = "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', Inter, 'Segoe UI', Roboto, system-ui, sans-serif";
const TOAST_TIME = 2.4;    // long enough to read the name and the line, short enough to ignore

/* The dog runs on ground you already painted, so running home stops being free. */
const DOG_STRIDE = 4;
const DOG_RETARGET = 0.25;
const DOG_LEASH = 28;      // doubles as the leash: it never crosses the wall for one line
const DOG_MIN = 8;         // trail cells before it takes an interest — a nibble is safe
const DOG_HUNT = 1.45;     // it RUNS once it has your scent, rather than steering
const DOG_ALERT = 0.35;    // ears up, and a bark, BEFORE the sprint — never on the same frame
const DOG_LUNGE = 2.6;     // cells it can reach ACROSS the boundary once it is hunting

/* spd 12 makes the cut plus the walk to its start no longer fit; the level becomes a coin flip. */
const LIGHT_MAX_SPD = 10;

const crewOf = (L) => L.crew || (L.blots || []).map((b) => ({ t: 'drone', ...b }));

/* Which enemies seed closeLoop's reachability fill. This is NOT cosmetic — the fill decides
   which half of the board a seal pays out, so an enemy that seeds while standing somewhere it
   does not belong silently decides ownership.
   Two live bugs were doing exactly that: a DOG always stands on painted ground, so the seed
   loop's "heal" shoved it up to three cells into open wall on EVERY seal and then seeded from
   there; and a LIGHT is given y = GH/2 at build time and stepLight only ever restores x, so an
   invisible blot has been sitting on row 28 deciding the split on five levels. On the dog
   levels it was worse still: the dog was the ONLY seed, so keepLargestRegion never ran and
   L11's own comment about keep-largest semantics was false in the shipped build. */
/* THE THREAT VOCABULARY, and why it needed widening. Four threats over five hundred boards is
   a small alphabet, and three of the four were the same idea at different speeds: a body that
   drifts and eats your line. The three below are each a different KIND of problem.
     hauler — big and slow. It cannot be slipped past in a two-cell gap, so it does not chase
              you, it occupies. A corridor with a hauler in it is simply not a route today.
     wasp   — small and fast and it re-aims. Nothing about it can be predicted more than a
              second ahead, which is exactly the length of line it punishes.
     tack   — does not move at all. A fixed point your line may not go near. The first threat in
              this game you plan around before you start rather than react to. */
/* THREE MORE DRONES, because one drone at seven speeds is one drone. The owner asked for a
   bigger one, a faster one, and one whose spark runs faster, and those are three different
   questions a board can ask -- "can you fit past it", "can you outrun it", "can you afford to
   be touched at all".
   They are PROMOTIONS applied in buildLevel rather than new crew entries in the level data: the
   500 boards stay exactly the shapes they were authored as, only some of the bodies standing on
   them change kind. That also means the taper is one table instead of five hundred edits, and
   the gap the owner pointed at -- one new threat between board 65 and board 201 -- is closed by
   three of them landing inside it. */
const DRONE_VARIANTS = [
  { t: 'mite',  at: 88,  spd: 22, rad: 0,    ring: '#B6FF3C', every: 3 },
  { t: 'slug',  at: 118, spd: 6,  rad: 1.45, ring: '#FF9A3C', every: 4 },
  { t: 'ember', at: 162, spd: 11, rad: 0,    ring: '#FF4D4D', every: 4 },
];
const VARIANT = Object.fromEntries(DRONE_VARIANTS.map((v) => [v.t, v]));

/* HOW MANY THINGS ARE MOVING ON THE BOARD -- and this, more than any rule, is why the game was
   boring. MEASURED across all 500 boards: 1.0 to 1.8 roaming bodies per board, chapter two at
   1.06, which is one drone per sector; 247 boards had a single body deciding the whole fill.
   Volfied puts four to eight things on screen. A board with one slow drone on it has nothing to
   read, nothing to wait out and nothing to fear, and no rule change can make it a game.
   The authored boards keep every shape, fixture and body they were drawn with; this only adds
   plain drones up to a floor that climbs with depth, seated in fixed spots spread across the
   board so a board's crew is the same every time it is played. The first four boards stay at
   one body -- "one cut is half the board" is their lesson -- and a teaching board is kept one
   below the floor, so the thing its card is about is never lost in a crowd. */
/* A FLOOR ON THREAT, not on bodies. The first cut of this counted only drifting bodies, and a
   board that already carried a dog and a beam got four more drones on top of them: board 320
   measured eight threats and could not be finished at all. Everything that can cost you counts
   now -- a dog and a beam as a whole threat each, a tack as half, because it never moves and
   you plan around it once. */
const crewFloor = (idx, bossTier) => (idx < 4 ? 1 : idx < 12 ? 2 : idx < 40 ? 3 : idx < 120 ? 4
  : 4.5) + (bossTier ? 1 : 0);
const threatOf = (b) => { const t = b.t || 'drone'; return t === 'tack' ? 0.5 : 1; };
const SEATS = [[0.5, 0.3], [0.26, 0.66], [0.74, 0.66], [0.26, 0.24], [0.74, 0.24], [0.5, 0.78],
  [0.16, 0.46], [0.84, 0.46]];
const isBody = (b) => { const t = b.t || 'drone'; return t !== 'tack' && t !== 'dog' && t !== 'light'; };
const topUpCrew = (crew, idx, L, teaching) => {
  const want = crewFloor(idx, L.bossTier || 0) - (teaching ? 1 : 0);
  let have = crew.reduce((n, b) => n + threatOf(b), 0);
  if (have >= want) return crew;
  const out = crew.slice();
  // A little faster with depth, never past the authored ceiling a drone was ever given.
  const spd = Math.round(Math.min(14, 8 + idx / 70));
  const taken = crew.filter(isBody).map((b) => [b.fx ?? 0.5, b.fy ?? 0.5]);
  for (let k = 0; k < SEATS.length && have + 0.5 < want; k++) {
    const seat = SEATS[(idx + k) % SEATS.length];
    if (taken.some(([x, y]) => Math.hypot(x - seat[0], y - seat[1]) < 0.22)) continue;
    taken.push(seat);
    out.push({ t: 'drone', fx: seat[0], fy: seat[1], spd,
      dir: [(k & 1) ? -1 : 1, (k & 2) ? -1 : 1], added: true });
    have++;
  }
  return out;
};

/* Deterministic, and deliberately partial: a board always keeps plain drones on it, because a
   variant is only legible next to the thing it is a variant OF. Twelve slots, one per live
   variant times two, so the share of promoted bodies climbs 17% -> 33% -> 50% as the three
   arrive instead of a board turning over all at once. A boss and a marked split pair are never
   promoted -- both are read by their silhouette. */
const promoteCrew = (crew, idx) => {
  const live = DRONE_VARIANTS.filter((v) => idx + 1 >= v.at);
  if (!live.length) return crew;
  let n = 0;
  return crew.map((b) => {
    if ((b.t || 'drone') !== 'drone' || b.boss === true || b.main === true) return b;
    // 17% -> 25% -> 33% of a board's plain drones as the three arrive. It measured at 50% in the
    // first cut, which put two embers, a mite and two slugs on one board and nothing plain to
    // read them against.
    const h = (idx * 7 + (n++) * 13) % 12;
    if (h >= [0, 2, 3, 4][live.length]) return b;
    const v = live[h % live.length];
    return { ...b, t: v.t, spd: v.spd };
  });
};

const HAULER_R = 1.75;
const WASP_TURN = 0.75;      // seconds between re-aims
const TACK_R = 1.45;         // cells: how close a line may come

/* A tack holds no territory, so it must not seed the reachability fill: a room with nothing in
   it but a tack is a room you have fenced off, and it should become yours. */
const VERB_SEEDS = { drift: 'body', lap: 'none', sweep: 'none', dart: 'body', still: 'none' };

/* HOW MANY BODIES HOLD TERRITORY -- the one number that decided whether this was a game.
   MEASURED, on the shipped build, with a bot that cuts where the marker ISN'T: every board from
   1 to 500 fell to a SINGLE rail-to-rail cut worth 97% of the interior, in about five seconds.
   Raising targets from 74 to 92 across the campaign had changed nothing at all, because one cut
   was already paying 97. That is the owner's "I fake-play every level in five seconds", and it
   was not a tuning miss, it was the rule:
     ONE body decides the wild, so a patient player waits for that body to drift beside a rail,
     fences it into a two-cell strip, and the fill hands them the entire rest of the board.
   The single-outside rule was itself a fix -- seeding from EVERY enemy let one drone on each
   side make both sides outside, and a seal paid the one-cell ribbon. Neither extreme is the
   game. A small AUTHORED set of holders is: the fill claims every room that contains none of
   them, minions caught inside still die, and a board has to be taken in bites around bodies
   that actively keep away from each other.
   The first block stays at one holder on purpose. "One full-height cut is exactly half the
   board" is L1's lesson and every early target was tuned against it; it is the only place that
   sentence is allowed to be true. */
/* A HOLDER HAS A BODY, and this is the half of the fix that geometry enforces rather than
   hopes for. Separation alone does not stop the five-second cut: three holders are free to line
   up parallel to a rail and all three fit in one four-cell strip. A body that is three cells
   across does not fit in a two-cell strip AT ALL -- so the wild can never be squeezed thinner
   than the things standing in it, and a single cut is bounded by arithmetic instead of by the
   player's patience. It is the hauler's own design rule ("it cannot be slipped past in a
   two-cell gap, so it does not chase you, it occupies") applied to the bodies that decide
   ownership, which is where it matters most. */
const HOLD_R = 1.6;
/* Open ground left around a caged holder, beyond its own body. At 1.0 the moat sat exactly under
   the bracket and the sprite covered it, so in the owner's build the caged drone read as a body
   standing loose on ground the player owned. 1.6 leaves a visible dark ring of foil around it. */
const CAGE_PAD = 1.6;
/* Off: the owner asked that whatever is in the side a line cuts off goes with it, the warden
   included. Kept as a switch because the cage is the other defensible reading of Volfied (a
   boss boxed in rather than killed), and it is one flag away if play-testing wants it back. */
const CAGE_WARDEN = false;
const holdersFor = (idx, bodies, bossTier) => {
  if (bodies <= 1) return 1;
  /* Three is the ceiling off the boss boards. Four holders on a 36x52 interior left no room in
     which a bite could avoid all of them -- it measured as a stall, not as difficulty. */
  let want = idx < 12 ? 1 : idx < 40 ? 2 : 3;
  if (bossTier) want = Math.max(want, 2 + Math.min(2, Math.floor((bossTier - 1) / 3)));
  /* Something has to stay killable. Fencing a minion off is the only permanent removal in the
     game and the entire point of the SOLVENT drop, so a board never promotes its last body. */
  return Math.max(1, Math.min(want, bodies - (bodies >= 3 ? 1 : 0)));
};
const solidAt = (grid, x, y) => {
  const cx = Math.floor(x), cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= GW || cy >= GH) return true;
  const v = grid[cy * GW + cx];
  return v === CLAIMED || v === WALL;
};

/* A sibling game lost 20% of its players where the hardest early board and the first
   interstitial landed together. L10 is the hardest of the first ten BY DESIGN — the AC
   blocks column 20, so the level-1 cut stops working — so the first ad fires after L12:
   a board identical in shape to L11, already beaten, nothing new on it. */
/* Ad cadence, and it is the studio's pooled evidence rather than a guess: across thirteen
   tests in five games the FIRST INTERSTITIAL LEVEL was the only lever that ever moved
   retention — earlier than L8 lost in 5 of 5 games, L10 never cost revenue, L25-30 cost
   10-17%. The banner start is the one open upside (later was better on every metric in the
   one test that ran it), so it sits deliberately late here. */
const AD_GATE = {
  get interstitial() { return !PLAYABLE && cfg('ads_enabled') && cfg('ads_interstitial_enabled'); },
  get banner() { return !PLAYABLE && cfg('ads_enabled') && cfg('ads_banner_enabled'); },
  get firstInterstitialAfterLevel() { return cfg('ads_interstitial_start_level'); },
  get bannerFromLevel() { return cfg('ads_banner_start_level'); },
  get minGapSeconds() { return cfg('ads_interstitial_min_seconds'); },
  get everyN() { return cfg('ads_interstitial_every_n_levels'); },
};

/* Every new shell surface behind a switch, default OFF where it changes a tuned experience,
   so a liveops config can pull any one of them without a build. */
const LIVEOPS = {
  get economy() { return !PLAYABLE && (cfg('feature_economy')); },
  get rewarded() { return !PLAYABLE && (cfg('ads_enabled') && cfg('feature_rewarded')); },
  get gallery() { return !PLAYABLE && (cfg('feature_gallery')); },
  get medals() { return !PLAYABLE && (cfg('feature_medals')); },
  get coachMarks() { return cfg('feature_coach_marks'); },
};

/* The wallet. Spray cans — the thing the writer actually runs out of. Earning is tied to
   doing WELL rather than to showing up, because a currency you get for turning up is a
   currency nobody spends. */
/* The economy, read LIVE from the ops table on every use. Same call sites as before; the
   numbers are no longer baked into the build. */
const CANS = {
  get win() { return cfg('cells_win'); },              // any cleared sector
  get perMark() { return cfg('cells_per_mark'); },     // and again for each mark above the first
  get sweep() { return cfg('cells_sweep'); },          // every fixture on the board fenced in
  get split() { return cfg('cells_split'); },          // finished by geometry instead of by percentage
  get rewarded() { return cfg('rw_topup_cells'); },    // one video
  get cage() { return cfg('cells_cage'); },            // the warden, in inverse proportion to the room you left it
  get shieldCost() { return cfg('shield_cost'); },     // start the sector carrying a shield
  get coverCost() { return cfg('cover_cost'); },       // start with half again as much cover
};

/* The marks. Three, and the second and third are BEHAVIOURAL rather than numeric: clearing a
   piece is one, clearing it without being touched is two, and doing that with ten points of
   picture to spare is three. A rating you can only get by playing differently is a reason to
   come back; a rating you get by playing longer is not. */
const MARK_BONUS = () => cfg('mark_bonus_pct');
function markFor(pct, target, hearts, splitWin) {
  // splitWin covers BOTH of the endings that do not go through the percentage: separating the
  // marked pair, and killing the marked body with the spike. Neither can be asked to clear a
  // coverage target it deliberately skipped, and neither may take the third mark, which means
  // "ten points clear of target" and is the one mark that has to stay about coverage.
  if (!splitWin && pct < target) return 0;
  let m = 1;
  if (hearts >= 3) m = 2;
  // THE THIRD MARK IS FOR COVERAGE, and a split is a way of NOT covering the board. An
  // untouched split used to pay all three — the maximum rating for a quarter of the work, which
  // made the shortcut the optimal way to finish the game. It still pays a clear, it still pays
  // its own twenty cans, and it still ends the piece wherever you are; it just no longer
  // outscores actually painting the wall.
  if (hearts >= 3 && !splitWin && pct >= Math.min(99, target + MARK_BONUS())) m = 3;
  return m;
}
const PEEK_MS = 0;          // the picture is never shown before it is earned
/* Volfied's shield line. On painted ground the writer is covered — but the cover is a
   RESOURCE that drains across the level, and when it is gone painted ground is as deadly as
   an open cut. A stage timer that never shows itself as a clock. Off unless a level asks. */
/* THE WARDEN. Volfied's main enemy is not an abstract ribbon — it is a large body that SHRINKS
   as you box it in, until it is ship-sized and can slip through gaps that used to hold it, and
   the end-of-stage bonus is inversely proportional to the space you left it. It also shoots,
   and a shot that lands on your open line lights the same spark a body would. */
/* A warden closes every chapter, and the one on board 500 must not be the one from board 50.
   The tier scales how big it starts and how often it fires; the arena is the long rectangle
   every time, because a warden needs room to be big before it can be made small. */
const BOSS_R0 = 2.4;        // cells at tier 1, with the whole board to itself
const BOSS_TIER_R = 0.17;   // and per tier after that — tier 10 starts at 3.93
const BOSS_R1 = 0.55;       // cells, cornered — at which point nothing holds it
const BOSS_SHOT = 2.9;      // seconds between shots at tier 1
const BOSS_TIER_S = 0.14;   // faster per tier — tier 10 fires every 1.6s
const BOSS_TELL = 0.7;      // seconds of wind-up before one leaves
const SHOT_SPD = 13;        // cells/sec
const GUARD_WARN = 6;       // seconds left when the ring starts warning
const BURST_TIME = 0.55;    // how long a fenced-in fixture flashes as it goes
const WIN_HOLD = 0.75;      // hold on the silhouette the player carved, alone
const WIN_SWEEP = 1.1;      // then the rest peels as a gift, outward from their own edge

/**
 * The authored opening. Targets are reachable in <= 3 seals: with no blot the seal keeps the
 * LARGEST empty region and hands you the smaller one, so one full-height cut from the centre
 * column is 50%, two is 75%, three is 88.9%.
 *
 * `harmless` blots seed the flood fill but cannot cost a heart — that is how "you keep the
 * side the ink is NOT on" is taught on level 1 without a line of text.
 * `freeHits` blots hurt but cost no heart — the first real threat is a scare, not a tax.
 * Blot positions are FRACTIONS of the interior so they survive any future grid change.
 */
const LEVELS = [
  /* ════ CHAPTER 1 · THE LONG WALL · 1–50 ════
     One rectangle, and the first rules learned on it.
     Every chapter ends on a warden, and the tier climbs with the chapter: the one on
     board 500 starts almost twice the size of the one on board 50 and fires nearly
     twice as often. The arena is the long rectangle every time, because a warden
     needs room to be big before it can be made small. */
  { name: 'First Cut', art: 0, target: 35, can: '#00EAFF',
    crew: [{ t: 'drone', fx: 0.72, fy: 0.55, dir: [1, 1], spd: 5, harmless: true }] },
  { name: 'Two Passes', art: 1, target: 55, can: '#9D5CFF',
    crew: [{ t: 'drone', fx: 0.24, fy: 0.60, dir: [-1, 1], spd: 6, harmless: true }] },
  { name: 'Eyes Up', art: 2, target: 55, can: '#00FFA3',
    crew: [{ t: 'drone', fx: 0.20, fy: 0.62, dir: [1, 1], spd: 7, free: true }] },
  { name: 'Glass Dock', art: 3, target: 54, can: '#4D7CFF',
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 7 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 7 }] },
  { name: 'First Landing', art: 4, target: 56, can: '#00FFA3',
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 7 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 7 }] },
  { name: 'Real Cost', art: 3, target: 55, can: '#B6FF3C',
    crew: [{ t: 'drone', fx: 0.78, fy: 0.40, dir: [-1, 1], spd: 8 }] },
  { name: 'Gold Beacon', art: 6, target: 57, can: '#9D5CFF',
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }] },
  { name: 'Copper Ledge', art: 7, target: 56, can: '#B6FF3C',
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 }],
    pickups: [{ fx: 0.50, fy: 0.47, kind: 'spare' }] },
  { name: 'Soft Reach', art: 8, target: 60, can: '#4D7CFF',
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }] },
  { name: 'Drainpipe', art: 4, target: 67, can: '#4D7CFF',
    walls: [[8, 2, 2, 20, 'drain']],
    crew: [{ t: 'drone', fx: 0.30, fy: 0.35, dir: [1, -1], spd: 9 }] },
  { name: 'Brick Pipe', art: 10, target: 69, can: '#00EAFF',
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }] },
  { name: 'Blind Dock', art: 11, target: 68, can: '#9D5CFF',
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.65, kind: 'spare' }] },
  { name: 'Soft Span', art: 12, target: 68, can: '#B6FF3C',
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }] },
  { name: 'Pincer', art: 5, target: 70, can: '#B6FF3C', fuse: true,
    walls: [[8, 2, 2, 20, 'drain'], [30, 34, 2, 20, 'drain']],
    crew: [{ t: 'drone', fx: 0.32, fy: 0.30, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.72, fy: 0.66, dir: [-1, -1], spd: 10 }] },
  { name: 'White Rail', art: 14, target: 69, can: '#00FFA3', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }] },
  { name: 'Service Road', art: 15, target: 68, can: '#00EAFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 }],
    pickups: [{ fx: 0.50, fy: 0.69, kind: 'spare' }] },
  { name: 'Grey Lane', art: 16, target: 68, can: '#9D5CFF', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }] },
  { name: 'Teeth', art: 11, target: 71, can: '#4D7CFF', fuse: true,
    crew: [{ t: 'dog', edge: 'bottom', at: 0.50, spd: 10 }] },
  { name: 'First Rise', art: 18, target: 69, can: '#4D7CFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.64, kind: 'spare' }] },
  { name: 'Far Ramp', art: 19, target: 69, can: '#00FFA3', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }] },
  { name: 'Paper Duct', art: 20, target: 70, can: '#00EAFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 }] },
  { name: 'Paper Row', art: 21, target: 70, can: '#9D5CFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 }] },
  { name: 'Fresh Can', art: 6, target: 71, can: '#9D5CFF', fuse: true,
    walls: [[8, 2, 2, 20, 'drain'], [30, 34, 2, 20, 'drain']],
    crew: [{ t: 'drone', fx: 0.32, fy: 0.30, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.72, fy: 0.66, dir: [-1, -1], spd: 10 }],
    pickups: [{ fx: 0.50, fy: 0.52, kind: 'spare' }] },
  { name: 'Grey Row', art: 23, target: 70, can: '#4D7CFF', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }],
    pickups: [{ fx: 0.50, fy: 0.39, kind: 'spare' }] },
  { name: 'Green Hold', art: 24, target: 70, can: '#00FFA3', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }] },
  { name: 'Red Front', art: 25, target: 70, can: '#00EAFF', fuse: true,
    walls: [[2, 11, 9, 3, 'pipe', null, 'spare'],
            [29, 21, 9, 3, 'pipe', null, 'spare'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }] },
  { name: 'Low Ladder', art: 26, target: 69, can: '#9D5CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 }] },
  { name: 'Glass Row', art: 7, target: 71, can: '#00EAFF', fuse: true,
    walls: [[9, 15, 7, 9, 'window'], [24, 31, 7, 9, 'window']],
    crew: [{ t: 'drone', fx: 0.50, fy: 0.15, dir: [1, 1], spd: 12 }] },
  { name: 'Black Edge', art: 28, target: 70, can: '#4D7CFF', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 }] },
  { name: 'Hard Duct', art: 29, target: 70, can: '#00FFA3', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 }] },
  { name: 'Near Hollow', art: 30, target: 70, can: '#00EAFF', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }] },
  { name: 'Short Ledge', art: 31, target: 69, can: '#9D5CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }] },
  { name: 'Green Mark', art: 32, target: 71, can: '#B6FF3C', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }] },
  { name: 'Smoke Break', art: 8, target: 73, can: '#9D5CFF', fuse: true,
    walls: [[9, 15, 7, 9, 'window'], [24, 31, 7, 9, 'window']],
    crew: [{ t: 'drone', fx: 0.14, fy: 0.14, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.84, fy: 0.80, dir: [-1, -1], spd: 12 }],
    pickups: [{ fx: 0.50, fy: 0.72, kind: 'smoke' }] },
  { name: 'Sharp Arch', art: 34, target: 69, can: '#00FFA3', fuse: true,
    walls: [[8, 10, 2, 15, 'drain', null, 'spare'],
            [14, 28, 2, 15, 'drain', null, 'spare'],
            [25, 12, 2, 15, 'drain', null, 'smoke'],
            [31, 30, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 }] },
  { name: 'Short Crack', art: 35, target: 71, can: '#00EAFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 8 }] },
  { name: 'Late Ash', art: 36, target: 70, can: '#9D5CFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }] },
  { name: 'Gold Row', art: 37, target: 71, can: '#B6FF3C', fuse: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 8 }] },
  { name: 'Paper Front', art: 38, target: 69, can: '#4D7CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 }] },
  { name: 'Gold Cinder', art: 39, target: 71, can: '#00FFA3', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }] },
  { name: 'Whole Wall', art: 9, target: 73, can: '#00EAFF', fuse: true,
    walls: [[8, 2, 2, 14, 'drain'], [30, 40, 2, 14, 'drain'], [17, 24, 6, 7, 'ac']],
    crew: [{ t: 'drone', fx: 0.28, fy: 0.62, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.76, fy: 0.24, dir: [-1, 1], spd: 12 }] },
  { name: 'Far Arch', art: 41, target: 70, can: '#9D5CFF', fuse: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }] },
  { name: 'Slow Smoke', art: 42, target: 71, can: '#B6FF3C', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 }] },
  { name: 'Near Row', art: 43, target: 69, can: '#4D7CFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 8 }],
    pickups: [{ fx: 0.50, fy: 0.40, kind: 'smoke' }] },
  { name: 'The Dog', art: 10, target: 71, can: '#B6FF3C', fuse: true,
    crew: [{ t: 'dog', edge: 'bottom', at: 0.50, spd: 9 }] },
  { name: 'Deep Lantern', art: 45, target: 72, can: '#00EAFF', fuse: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'dog', edge: 'left', at: 0.5, spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.32, kind: 'spare' }] },
  { name: 'Flat Pass', art: 46, target: 69, can: '#9D5CFF', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }] },
  { name: 'Long Lantern', art: 47, target: 70, can: '#B6FF3C', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 8 }] },
  { name: 'Soft Ash', art: 48, target: 71, can: '#4D7CFF', fuse: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'dog', edge: 'bottom', at: 0.5, spd: 9 }] },
  /* 50  Chapter 1's warden, tier 1. */
  { name: 'Wide Lantern', art: 49, target: 70, can: '#00FFA3', fuse: true, bossTier: 1,
    walls: [[7, 2, 2, 15, 'drain', null, 'smoke'],
            [31, 39, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 6, boss: true },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 9 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 8 }],
    pickups: [{ fx: 0.50, fy: 0.39, kind: 'spare' }] },

  /* ════ CHAPTER 2 · SHOP FLOOR · 51–100 ════
     Fixtures, cans, and the first thing that runs on your ground.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'Copper Court', art: 50, target: 72, can: '#00EAFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 8 }] },
  { name: 'Dead Bay', art: 51, target: 72, can: '#9D5CFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.45, kind: 'spare' }] },
  { name: 'Wide Reach', art: 52, target: 71, can: '#B6FF3C', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 8 }] },
  { name: 'Lead On', art: 12, target: 73, can: '#00EAFF', fuse: true,
    crew: [{ t: 'dog', edge: 'top', at: 0.30, spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.70, ccw: true, spd: 10 }] },
  { name: 'Flat Floor', art: 54, target: 72, can: '#00FFA3', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.31, kind: 'smoke' }] },
  { name: 'Black Floor', art: 55, target: 70, can: '#00EAFF', fuse: true,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.5, spd: 9 }] },
  { name: 'Early Dock', art: 56, target: 70, can: '#9D5CFF', fuse: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 8 }] },
  { name: 'White Front', art: 57, target: 72, can: '#B6FF3C', fuse: true,
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.60, kind: 'smoke' }] },
  { name: 'Wide Ramp', art: 58, target: 73, can: '#4D7CFF', fuse: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 9 }] },
  { name: 'Both Sides', art: 13, target: 73, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[8, 2, 2, 16, 'drain', null, 'spare'], [30, 38, 2, 16, 'drain', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'bottom', at: 0.50, spd: 10 },
           { t: 'drone', fx: 0.50, fy: 0.30, dir: [1, 1], spd: 11 }] },
  { name: 'Short Trace', art: 60, target: 70, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 9 }] },
  { name: 'Dry Lamp', art: 61, target: 72, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 8 }] },
  { name: 'Loud Block', art: 62, target: 71, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[2, 11, 9, 3, 'pipe', null, 'spare'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'smoke'],
            [29, 43, 9, 3, 'pipe', null, 'spare']],
    crew: [{ t: 'dog', edge: 'right', at: 0.5, spd: 9 }] },
  { name: 'Last Span', art: 63, target: 71, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 9 }] },
  { name: 'Swarm', art: 17, target: 74, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[8, 2, 2, 18, 'drain'], [30, 36, 2, 18, 'drain'], [17, 26, 6, 6, 'ac']],
    crew: [{ t: 'drone', fx: 0.32, fy: 0.28, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.52, fy: 0.68, dir: [-1, 1], spd: 12 },
           { t: 'drone', fx: 0.82, fy: 0.20, dir: [-1, -1], spd: 12 },
           { t: 'light', t0: 0.30, spd: 9, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.90, kind: 'smoke' }] },
  { name: 'Old Shed', art: 65, target: 73, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'smoke'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 }] },
  { name: 'Early Span', art: 66, target: 73, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 }] },
  { name: 'Flat Reach', art: 67, target: 72, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 8 }] },
  { name: 'Iron Row', art: 68, target: 73, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 8 }] },
  { name: 'The Underpass', art: 69, target: 72, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'smoke'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 9 }] },
  { name: 'Searchlight', art: 14, target: 74, can: '#9D5CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.24, fy: 0.30, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.42, spd: 7, width: 1.5 }] },
  { name: 'Glass Mark', art: 71, target: 71, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 }] },
  { name: 'Loud Span', art: 72, target: 72, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 9 }] },
  { name: 'Thin Front', art: 73, target: 73, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'spare'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Grey Hollow', art: 74, target: 72, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[17, 13, 5, 6, 'ac', null, 'smoke'],
            [18, 37, 5, 6, 'ac', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 10 }] },
  { name: 'Green Row', art: 75, target: 72, can: '#00EAFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Steep Shift', art: 76, target: 72, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.5, spd: 8, width: 1.5 }] },
  { name: 'Quiet Yard', art: 77, target: 72, can: '#B6FF3C', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'light', t0: 0.61, spd: 8, width: 1.6 }] },
  { name: 'White Cut', art: 78, target: 73, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.7, spd: 8, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.38, kind: 'smoke' }] },
  { name: 'Short Cinder', art: 79, target: 73, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'light', t0: 0.25, spd: 8, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.58, kind: 'smoke' }] },
  { name: 'Early Signal', art: 80, target: 71, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[2, 11, 9, 3, 'pipe', null, 'spare'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Early Floor', art: 81, target: 72, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.5, spd: 8, width: 1.5 }] },
  { name: 'Dry Floor', art: 82, target: 73, can: '#B6FF3C', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.6000000000000001, spd: 8, width: 1.5 }] },
  { name: 'Roller', art: 15, target: 75, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[2, 26, 15, 3, 'scaffold'], [26, 12, 7, 8, 'window']],
    crew: [{ t: 'drone', fx: 0.24, fy: 0.30, dir: [1, 1], spd: 11 },
           { t: 'light', t0: 0.34, spd: 8, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.30, kind: 'roller' }] },
  { name: 'Red Lane', art: 84, target: 72, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[2, 11, 9, 3, 'pipe', null, 'smoke'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'smoke'],
            [29, 43, 9, 3, 'pipe', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'light', t0: 0.25, spd: 8, width: 1.6 }] },
  { name: 'Wet Watch', art: 85, target: 72, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'left', at: 0.5, spd: 10 }] },
  { name: 'Near Ledge', art: 86, target: 71, can: '#9D5CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.53, kind: 'roller' }] },
  { name: 'Hard Cinder', art: 87, target: 71, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.6000000000000001, spd: 8, width: 1.5 }] },
  { name: 'The Overpass', art: 88, target: 73, can: '#4D7CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.7, spd: 8, width: 1.5 }] },
  { name: 'Late Lantern', art: 89, target: 72, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[12, 17, 5, 6, 'window', null, 'spare'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'spare'],
            [23, 33, 5, 6, 'window', null, 'spare']],
    crew: [{ t: 'dog', edge: 'left', at: 0.5, spd: 10 }] },
  /* ════ CHAPTER 3 · NIGHT WATCH · 101–150 ════
     A beam down the wall and a roller to get you home.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'Short Joint', art: 100, target: 71, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Iron Cinder', art: 91, target: 73, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.5, spd: 10 }] },
  { name: 'Flat Bay', art: 92, target: 73, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 9 }] },
  { name: 'Dead Ground', art: 93, target: 71, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.7, spd: 8, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.34, kind: 'spare' }] },
  { name: 'High Row', art: 94, target: 71, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'dog', edge: 'right', at: 0.5, spd: 10 }] },
  { name: 'Short Gate', art: 95, target: 73, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 9 },
           { t: 'light', t0: 0.28, spd: 7, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.69, kind: 'smoke' }] },
  { name: 'Cold Span', art: 96, target: 71, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.5, spd: 8, width: 1.5 }] },
  { name: 'Scaffold', art: 16, target: 75, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[8, 2, 2, 18, 'drain'], [30, 36, 2, 18, 'drain'], [2, 44, 10, 3, 'scaffold', 55]],
    crew: [{ t: 'drone', fx: 0.32, fy: 0.28, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.72, fy: 0.70, dir: [-1, -1], spd: 11 },
           { t: 'light', t0: 0.30, spd: 8, width: 1.5 }] },
  { name: 'White Lantern', art: 98, target: 73, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.44, kind: 'roller' }] },
  /* 100  Chapter 2's warden, tier 2. */
  { name: 'Dead Ember', art: 99, target: 72, can: '#00FFA3', fuse: true, prizes: true, bossTier: 2,
    walls: [[7, 2, 2, 15, 'drain', null, 'roller'],
            [31, 39, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7, boss: true },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 10 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 9 }] },

  { name: 'The Alley', art: 18, target: 75, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[2, 10, 9, 3, 'pipe'], [29, 20, 9, 3, 'pipe'],
            [2, 32, 9, 3, 'pipe'], [29, 42, 9, 3, 'pipe'], [16, 24, 8, 8, 'ac']],
    crew: [{ t: 'dog', edge: 'top', at: 0.25, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.75, ccw: true, spd: 11 },
           { t: 'drone', fx: 0.50, fy: 0.72, dir: [1, -1], spd: 12 }] },
  { name: 'Black Shift', art: 101, target: 73, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[8, 10, 2, 15, 'drain', null, 'smoke'],
            [14, 28, 2, 15, 'drain', null, 'smoke'],
            [25, 12, 2, 15, 'drain', null, 'smoke'],
            [31, 30, 2, 15, 'drain', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 10 }],
    pickups: [{ fx: 0.50, fy: 0.50, kind: 'smoke' }] },
  { name: 'Wide Row', art: 102, target: 72, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 9 },
           { t: 'light', t0: 0.69, spd: 7, width: 1.5 }] },
  { name: 'Blind Vent', art: 103, target: 72, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 10 }] },
  { name: 'Masterpiece', art: 19, target: 75, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[8, 2, 2, 16, 'drain'], [30, 38, 2, 16, 'drain'],
            [15, 22, 10, 6, 'ac'], [2, 44, 10, 3, 'scaffold', 55]],
    crew: [{ t: 'drone', fx: 0.30, fy: 0.14, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.72, fy: 0.80, dir: [-1, -1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.50, spd: 11 },
           { t: 'light', t0: 0.26, spd: 10, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.34, kind: 'roller' }] },
  { name: 'New Fall', art: 105, target: 73, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[8, 2, 2, 16, 'drain', null, 'smoke'],
            [2, 44, 10, 3, 'scaffold', 64]],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 10 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 10 }] },
  { name: 'Sharp Break', art: 106, target: 72, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Low Span', art: 107, target: 74, can: '#B6FF3C', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'top', at: 0.4, spd: 9 },
           { t: 'light', t0: 0.3, spd: 7, width: 1.5 }] },
  { name: 'Gold Joint', art: 108, target: 72, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'light', t0: 0.73, spd: 8, width: 1.6 }] },
  { name: 'Iron Dock', art: 109, target: 74, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 9 }] },
  { name: 'Glass Side', art: 110, target: 73, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'dog', edge: 'right', at: 0.5, spd: 10 }] },
  { name: 'Flat Crack', art: 111, target: 72, can: '#9D5CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.5, spd: 8, width: 1.5 }] },
  { name: 'Quiet Hold', art: 112, target: 73, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'roller'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 }] },
  { name: 'The Rotunda', art: 20, target: 70, can: '#00EAFF', shape: 'circle', fuse: true,
    crew: [{ t: 'drone', fx: 0.30, fy: 0.35, dir: [1, 1], spd: 9 },
           { t: 'drone', fx: 0.70, fy: 0.62, dir: [-1, 1], spd: 9 }] },
  { name: 'Last Bend', art: 114, target: 73, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'dog', edge: 'right', at: 0.5, spd: 10 }] },
  { name: 'Quiet Break', art: 115, target: 72, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[8, 6, 2, 15, 'drain', null, 'smoke'],
            [30, 6, 2, 15, 'drain', null, 'roller'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Brick Duct', art: 116, target: 73, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Wide Arch', art: 117, target: 74, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[17, 13, 5, 6, 'ac', null, 'smoke'],
            [18, 37, 5, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 9 },
           { t: 'light', t0: 0.52, spd: 7, width: 1.6 }] },
  { name: 'Wide Face', art: 118, target: 73, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'spare'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.7, spd: 8, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.46, kind: 'roller' }] },
  { name: 'Crossroads', art: 23, target: 71, can: '#4D7CFF', shape: 'cross', fuse: true,
    crew: [{ t: 'drone', fx: 0.50, fy: 0.20, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.50, fy: 0.78, dir: [-1, 1], spd: 11 },
           { t: 'light', t0: 0.40, spd: 8, width: 1.5 }] },
  { name: 'Thin Lot', art: 120, target: 74, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'roller'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'light', t0: 0.4, spd: 8, width: 1.5 }] },
  { name: 'Glass Rise', art: 121, target: 74, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'High Ladder', art: 122, target: 74, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 }] },
  { name: 'Steep Drift', art: 123, target: 74, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[17, 13, 5, 6, 'ac', null, 'roller'],
            [18, 37, 5, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 9 },
           { t: 'light', t0: 0.28, spd: 7, width: 1.6 }] },
  { name: 'Wide Lane', art: 124, target: 75, can: '#00FFA3', fuse: true,
    crew: [{ t: 'dog', edge: 'bottom', at: 0.5, spd: 10 }] },
  { name: 'Cut Corner', art: 24, target: 71, can: '#00EAFF', shape: 'diamond', fuse: true, guard: 55,
    crew: [{ t: 'dog', edge: 'bottom', at: 0.50, spd: 11 },
           { t: 'drone', fx: 0.50, fy: 0.40, dir: [1, -1], spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.62, kind: 'smoke' }] },
  { name: 'Far Mark', art: 126, target: 73, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.55, kind: 'roller' }] },
  { name: 'Wide Hollow', art: 127, target: 75, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'spare'],
            [31, 41, 2, 13, 'drain', null, 'smoke'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'spare'],
            [17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'Near Drift', art: 128, target: 73, can: '#4D7CFF', shape: 'tee', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }],
    pickups: [{ fx: 0.50, fy: 0.49, kind: 'smoke' }] },
  { name: 'Gold Vent', art: 129, target: 73, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[17, 13, 5, 6, 'ac', null, 'roller'],
            [18, 37, 5, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'White Line', art: 130, target: 73, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'spare'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'Pinch', art: 21, target: 71, can: '#9D5CFF', shape: 'hourglass', fuse: true,
    crew: [{ t: 'drone', fx: 0.50, fy: 0.20, dir: [1, 1], spd: 10, main: true },
           { t: 'drone', fx: 0.50, fy: 0.80, dir: [-1, -1], spd: 10, main: true }] },
  { name: 'Black Lantern', art: 132, target: 73, can: '#B6FF3C', shape: 'tee', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 11, main: true },
           { t: 'drone', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 11, main: true }] },
  { name: 'Steep Break', art: 133, target: 74, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 10 },
           { t: 'light', t0: 0.56, spd: 8, width: 1.5 }] },
  { name: 'Paper Watch', art: 134, target: 74, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 11, main: true },
           { t: 'drone', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 11, main: true }] },
  { name: 'New Pipe', art: 135, target: 74, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'light', t0: 0.4, spd: 9, width: 1.5 }] },
  { name: 'Gold Wall', art: 136, target: 75, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Quiet Ladder', art: 137, target: 75, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'spare'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Near Stair', art: 138, target: 74, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 10 },
           { t: 'light', t0: 0.69, spd: 8, width: 1.5 }] },
  { name: 'Rooftops', art: 25, target: 72, can: '#00FFA3', shape: 'skyline', fuse: true,
    prizes: true, guard: 55,
    walls: [[10, 24, 2, 18, 'drain', null, 'patch'], [28, 30, 2, 18, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.24, fy: 0.60, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.76, fy: 0.44, dir: [-1, 1], spd: 11 },
           { t: 'light', t0: 0.30, spd: 9, width: 1.5 }] },
  { name: 'Soft Trace', art: 140, target: 75, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'smoke']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.45, kind: 'smoke' }] },
  { name: 'Steep Front', art: 141, target: 73, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[7, 2, 2, 13, 'drain', null, 'roller'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'roller'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'Low Bend', art: 142, target: 74, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 10 },
           { t: 'light', t0: 0.69, spd: 8, width: 1.5 }] },
  { name: 'Sharp Bend', art: 143, target: 73, can: '#4D7CFF', fuse: true,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Glass Hold', art: 144, target: 73, can: '#00FFA3', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 10 },
           { t: 'light', t0: 0.4, spd: 8, width: 1.6 }] },
  { name: 'The Arch', art: 26, target: 73, can: '#B6FF3C', shape: 'arch', fuse: true,
    prizes: true, guard: 50,
    walls: [[17, 34, 6, 7, 'ac', null, 'patch']],
    crew: [{ t: 'dog', edge: 'bottom', at: 0.35, spd: 11 },
           { t: 'drone', fx: 0.50, fy: 0.45, dir: [1, 1], spd: 12 }],
    pickups: [{ fx: 0.28, fy: 0.30, kind: 'spare' }] },
  { name: 'Green Back', art: 146, target: 75, can: '#9D5CFF', fuse: true, prizes: true,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'Black Break', art: 147, target: 74, can: '#B6FF3C', fuse: true, prizes: true,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'Blind Shift', art: 148, target: 75, can: '#4D7CFF', fuse: true, prizes: true,
    walls: [[8, 2, 2, 16, 'drain', null, 'roller'],
            [2, 44, 10, 3, 'scaffold', 69]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'light', t0: 0.7, spd: 9, width: 1.5 }] },
  /* 150  Chapter 3's warden, tier 3. */
  { name: 'Iron Beacon', art: 149, target: 75, can: '#00FFA3', fuse: true, prizes: true, bossTier: 3,
    walls: [[7, 2, 2, 15, 'drain', null, 'smoke'],
            [31, 39, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 8, boss: true },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 11 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 10 }],
    pickups: [{ fx: 0.50, fy: 0.70, kind: 'spare' }] },

  /* ════ CHAPTER 4 · SHAPED GROUND · 151–200 ════
     The wall stops being a rectangle. Nothing else changes.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'Dead Bend', art: 0, target: 73, can: '#00EAFF', fuse: true, prizes: true,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'smoke'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 10 }],
    pickups: [{ fx: 0.50, fy: 0.56, kind: 'roller' }] },
  { name: 'The Ring', art: 22, target: 72, can: '#B6FF3C', shape: 'donut', fuse: true, guard: 60,
    crew: [{ t: 'drone', fx: 0.20, fy: 0.50, dir: [1, 1], spd: 10 },
           { t: 'dog', edge: 'top', at: 0.50, spd: 10 }] },
  { name: 'The Cut', art: 2, target: 73, can: '#B6FF3C', fuse: true, prizes: true, guard: 58,
    walls: [[2, 11, 9, 3, 'pipe', null, 'roller'],
            [29, 21, 9, 3, 'pipe', null, 'roller'],
            [2, 33, 9, 3, 'pipe', null, 'smoke'],
            [29, 43, 9, 3, 'pipe', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'light', t0: 0.61, spd: 9, width: 1.6 }] },
  { name: 'Short Mark', art: 3, target: 73, can: '#4D7CFF', fuse: true, guard: 58,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'light', t0: 0.73, spd: 9, width: 1.6 }] },
  { name: 'Tin Rail', art: 4, target: 73, can: '#00FFA3', fuse: true, prizes: true, guard: 58,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Glass Corner', art: 5, target: 74, can: '#00EAFF', fuse: true, prizes: true, guard: 58,
    walls: [[8, 10, 2, 15, 'drain', null, 'patch'],
            [14, 28, 2, 15, 'drain', null, 'roller'],
            [25, 12, 2, 15, 'drain', null, 'smoke'],
            [31, 30, 2, 15, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 11, main: true },
           { t: 'drone', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 11, main: true }] },
  { name: 'Hard Span', art: 6, target: 74, can: '#9D5CFF', fuse: true, prizes: true, guard: 57,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Wide Shift', art: 7, target: 74, can: '#B6FF3C', shape: 'ell', fuse: true, prizes: true, guard: 57,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 10 },
           { t: 'light', t0: 0.56, spd: 8, width: 1.5 }] },
  { name: 'New Signal', art: 8, target: 75, can: '#4D7CFF', fuse: true, prizes: true, guard: 57,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'The Corner', art: 27, target: 73, can: '#9D5CFF', shape: 'ell', fuse: true, guard: 50,
    crew: [{ t: 'drone', fx: 0.22, fy: 0.30, dir: [1, 1], spd: 12, main: true },
           { t: 'drone', fx: 0.60, fy: 0.72, dir: [-1, -1], spd: 12, main: true },
           { t: 'dog', edge: 'left', at: 0.40, spd: 11 }] },
  { name: 'Blind Smoke', art: 10, target: 74, can: '#00EAFF', fuse: true, prizes: true, guard: 57,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.37, kind: 'spare' }] },
  { name: 'Long Shed', art: 11, target: 74, can: '#9D5CFF', fuse: true, prizes: true, guard: 57,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'light', t0: 0.5, spd: 9, width: 1.5 }] },
  { name: 'Far Front', art: 12, target: 74, can: '#B6FF3C', fuse: true, prizes: true, guard: 57,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'White Roof', art: 13, target: 74, can: '#4D7CFF', shape: 'circle', fuse: true, prizes: true, guard: 57,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 10 },
           { t: 'light', t0: 0.28, spd: 8, width: 1.6 }] },
  { name: 'Green Bend', art: 14, target: 74, can: '#00FFA3', shape: 'arch', fuse: true, prizes: true, guard: 57,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 10 },
           { t: 'light', t0: 0.4, spd: 8, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.56, kind: 'roller' }] },
  { name: 'Soft Line', art: 15, target: 74, can: '#00EAFF', fuse: true, prizes: true, guard: 57,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Blind Span', art: 16, target: 73, can: '#9D5CFF', fuse: true, guard: 57,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'The Gallery', art: 28, target: 74, can: '#4D7CFF', shape: 'tee', fuse: true,
    prizes: true, guard: 45,
    walls: [[8, 6, 2, 14, 'drain', null, 'patch'], [30, 6, 2, 14, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.20, fy: 0.15, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.80, fy: 0.18, dir: [-1, 1], spd: 12 },
           { t: 'light', t0: 0.50, spd: 9, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.62, kind: 'roller' }] },
  { name: 'Last Drift', art: 18, target: 74, can: '#4D7CFF', fuse: true, prizes: true, guard: 56,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 }] },
  { name: 'Copper Round', art: 19, target: 75, can: '#00FFA3', fuse: true, guard: 56,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 10 }],
    pickups: [{ fx: 0.50, fy: 0.63, kind: 'spare' }] },
  { name: 'Low Lamp', art: 20, target: 74, can: '#00EAFF', fuse: true, prizes: true, guard: 56,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 10 },
           { t: 'light', t0: 0.64, spd: 8, width: 1.6 }] },
  { name: 'Tin Drift', art: 21, target: 76, can: '#9D5CFF', fuse: true, prizes: true, guard: 56,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch']],
    crew: [{ t: 'dog', edge: 'top', at: 0.5, spd: 11 }] },
  { name: 'Thin Rise', art: 22, target: 75, can: '#B6FF3C', fuse: true, prizes: true, guard: 56,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'Near Joint', art: 23, target: 75, can: '#4D7CFF', fuse: true, prizes: true, guard: 56,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'Blink', art: 31, target: 73, can: '#00FFA3', shape: 'arch', fuse: true,
    prizes: true, guard: 48,
    // DIFFERENT PERIODS, not just different phases. The first pair was 3.6+2.6 and 2.8+3.4 —
    // both 7.0s once the 0.8s warning is counted, so they drifted in lockstep forever and the
    // "out of step" was a claim the board never made. 7.0 against 6.0 never repeats twice.
    walls: [[13, 22, 5, 6, 'window', null, 'patch', [3.6, 2.6]],
            [23, 36, 5, 6, 'window', null, 'spare', [2.4, 2.8]],
            [8, 14, 2, 14, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.30, fy: 0.30, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.70, fy: 0.62, dir: [-1, -1], spd: 12 }] },
  { name: 'High Hollow', art: 25, target: 76, can: '#00EAFF', fuse: true, guard: 56,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 }] },
  { name: 'Copper Signal', art: 26, target: 74, can: '#9D5CFF', fuse: true, prizes: true, guard: 56,
    walls: [[13, 21, 5, 6, 'window', null, 'patch', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'smoke', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'light', t0: 0.49, spd: 9, width: 1.6 }] },
  { name: 'Blind Block', art: 27, target: 74, can: '#B6FF3C', fuse: true, prizes: true, guard: 56,
    walls: [[17, 13, 5, 6, 'ac', null, 'roller'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'light', t0: 0.61, spd: 9, width: 1.6 }] },
  { name: 'Tin Run', art: 28, target: 75, can: '#4D7CFF', fuse: true, prizes: true, guard: 55,
    walls: [[12, 17, 5, 6, 'window', null, 'roller'],
            [23, 17, 5, 6, 'window', null, 'roller'],
            [12, 33, 5, 6, 'window', null, 'patch'],
            [23, 33, 5, 6, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 10 }] },
  { name: 'Wide Back', art: 29, target: 74, can: '#00FFA3', fuse: true, prizes: true, guard: 55,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'smoke'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 10 },
           { t: 'light', t0: 0.28, spd: 8, width: 1.6 }] },
  { name: 'Thin Ledge', art: 30, target: 75, can: '#00EAFF', fuse: true, prizes: true, guard: 55,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 11 }] },
  { name: 'Near Roof', art: 31, target: 76, can: '#9D5CFF', fuse: true, prizes: true, guard: 55,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 10 },
           { t: 'light', t0: 0.56, spd: 8, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.60, kind: 'patch' }] },
  { name: 'Full Circle', art: 29, target: 76, can: '#B6FF3C', shape: 'circle', fuse: true,
    prizes: true, guard: 45,
    walls: [[18, 24, 5, 6, 'ac', null, 'patch'], [10, 14, 2, 12, 'drain', null, 'smoke']],
    // No marked pair on the finale on purpose: the split is a lovely way to win a level and a
    // terrible way to end a campaign, because it can hand the player the last piece at 20%
    // and they never see the picture they came for.
    crew: [{ t: 'drone', fx: 0.28, fy: 0.30, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.72, fy: 0.66, dir: [-1, -1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.50, spd: 11 },
           { t: 'light', t0: 0.36, spd: 9, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.80, kind: 'smoke' }] },
  { name: 'Steep Ladder', art: 33, target: 76, can: '#4D7CFF', fuse: true, guard: 55,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'Copper Cinder', art: 34, target: 74, can: '#00FFA3', fuse: true, prizes: true, guard: 55,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 10 },
           { t: 'light', t0: 0.4, spd: 8, width: 1.6 }] },
  { name: 'Thin Mark', art: 35, target: 75, can: '#00EAFF', fuse: true, prizes: true, guard: 55,
    walls: [[17, 13, 5, 6, 'ac', null, 'roller'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'Thin Side', art: 36, target: 74, can: '#9D5CFF', fuse: true, prizes: true, guard: 55,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'patch']],
    crew: [{ t: 'dog', edge: 'right', at: 0.5, spd: 11 }] },
  { name: 'Wet Face', art: 37, target: 74, can: '#B6FF3C', fuse: true, prizes: true, guard: 55,
    walls: [[17, 13, 5, 6, 'ac', null, 'roller'],
            [18, 37, 5, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'top', at: 0.4, spd: 10 },
           { t: 'light', t0: 0.3, spd: 8, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.58, kind: 'smoke' }] },
  { name: 'Flat Joint', art: 38, target: 75, can: '#4D7CFF', fuse: true, prizes: true, guard: 55,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'Cold Open', art: 30, target: 74, can: '#00EAFF', fuse: true, prizes: true, guard: 50,
    walls: [[7, 2, 2, 18, 'drain', null, 'patch'], [31, 36, 2, 18, 'drain', null, 'smoke'],
            [24, 26, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.30, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.70, fy: 0.70, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.50, fy: 0.46, dir: [1, -1], spd: 11 }] },
  { name: 'First Signal', art: 40, target: 74, can: '#00EAFF', fuse: true, guard: 54,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 11 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 }] },
  { name: 'Wide Turn', art: 41, target: 75, can: '#9D5CFF', fuse: true, prizes: true, guard: 54,
    walls: [[8, 2, 2, 16, 'drain', null, 'smoke'],
            [2, 44, 10, 3, 'scaffold', 56]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 11 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 10 }] },
  { name: 'Glass Ladder', art: 42, target: 75, can: '#B6FF3C', fuse: true, prizes: true, guard: 54,
    walls: [[8, 2, 2, 16, 'drain', null, 'spare'],
            [2, 44, 10, 3, 'scaffold', 62]],
    crew: [{ t: 'dog', edge: 'bottom', at: 0.5, spd: 12 }] },
  { name: 'Low Floor', art: 43, target: 74, can: '#4D7CFF', fuse: true, prizes: true, guard: 54,
    walls: [[8, 10, 2, 15, 'drain', null, 'spare'],
            [14, 28, 2, 15, 'drain', null, 'roller'],
            [25, 12, 2, 15, 'drain', null, 'patch'],
            [31, 30, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 11 }] },
  { name: 'Quiet Block', art: 44, target: 75, can: '#00FFA3', fuse: true, prizes: true, guard: 54,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke'],
            [17, 11, 6, 5, 'window', null, 'roller', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Glass Yard', art: 45, target: 75, can: '#00EAFF', fuse: true, prizes: true, guard: 54,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 }] },
  { name: 'Black Pass', art: 46, target: 75, can: '#9D5CFF', fuse: true, prizes: true, guard: 54,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch'],
            [17, 11, 6, 5, 'window', null, 'roller', [2.8, 2.6]]],
    crew: [{ t: 'dog', edge: 'bottom', at: 0.5, spd: 12 }] },
  { name: 'Late Fall', art: 47, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 54,
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }] },
  { name: 'Two Rooms', art: 32, target: 73, can: '#9D5CFF', shape: 'hourglass', fuse: true,
    prizes: true, guard: 48,
    walls: [[18, 8, 5, 5, 'ac', null, 'patch'], [18, 44, 5, 5, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.50, fy: 0.18, dir: [1, 1], spd: 12, main: true },
           { t: 'drone', fx: 0.50, fy: 0.82, dir: [-1, -1], spd: 12, main: true },
           { t: 'dog', edge: 'top', at: 0.50, spd: 11 }] },
  /* 200  Chapter 4's warden, tier 4. */
  { name: 'Iron Court', art: 49, target: 76, can: '#00FFA3', fuse: true, prizes: true, guard: 54, bossTier: 4,
    walls: [[7, 2, 2, 15, 'drain', null, 'spare'],
            [31, 39, 2, 15, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 9, boss: true },
           { t: 'drone', fx: 0.24, fy: 0.72, dir: [1, -1], spd: 12 },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 12 },
           { t: 'light', t0: 0.3, spd: 9, width: 1.6 }] },

  /* ════ CHAPTER 5 · THE COVER · 201–250 ════
     Painted ground stops being safe on its own.
     Boards between arrivals are practice: they reach only for rules already taught. */
  /* 201  ARRIVES: hauler. */
  { name: 'Long Corner', art: 50, target: 74, can: '#00EAFF', fuse: true, prizes: true, guard: 54,
    walls: [[13, 8, 2, 26, 'drain', null, 'patch']],
    crew: [{ t: 'hauler', fx: 0.76, fy: 0.26, dir: [-1, -1], spd: 7 },
           { t: 'hauler', fx: 0.8, fy: 0.5, dir: [-1, -1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.48, kind: 'smoke' }] },
  { name: 'Old Round', art: 51, target: 76, can: '#9D5CFF', fuse: true, guard: 53,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'light', t0: 0.5, spd: 10, width: 1.5 }] },
  { name: 'Quiet Run', art: 52, target: 75, can: '#B6FF3C', fuse: true, prizes: true, guard: 53,
    walls: [[8, 6, 2, 15, 'drain', null, 'patch'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 11 }] },
  { name: 'Short Vent', art: 53, target: 76, can: '#4D7CFF', fuse: true, prizes: true, guard: 53,
    walls: [[2, 11, 9, 3, 'pipe', null, 'roller'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'roller'],
            [29, 43, 9, 3, 'pipe', null, 'roller']],
    crew: [{ t: 'hauler', fx: 0.2, fy: 0.5, dir: [1, 1], spd: 7 },
           { t: 'hauler', fx: 0.7, fy: 0.7, dir: [1, 1], spd: 7 }] },
  { name: 'Long Crack', art: 54, target: 75, can: '#00FFA3', fuse: true, prizes: true, guard: 53,
    walls: [[9, 16, 7, 9, 'window', null, 'patch'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Cold Roof', art: 55, target: 77, can: '#00EAFF', shape: 'ell', fuse: true, guard: 53,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.56, spd: 9, width: 1.5 }] },
  { name: 'Deep Turn', art: 56, target: 75, can: '#9D5CFF', shape: 'ell', fuse: true, prizes: true, guard: 53,
    walls: [[9, 14, 2, 13, 'drain', null, 'patch', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'spare', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'light', t0: 0.49, spd: 10, width: 1.6 }] },
  { name: 'The Stack', art: 33, target: 75, can: '#B6FF3C', shape: 'skyline', fuse: true,
    prizes: true, guard: 46,
    walls: [[8, 22, 2, 16, 'drain', null, 'smoke'], [14, 30, 2, 16, 'drain', null, 'patch'],
            [25, 26, 2, 16, 'drain', null, 'spare'], [31, 34, 2, 16, 'drain']],
    crew: [{ t: 'drone', fx: 0.26, fy: 0.62, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.74, fy: 0.46, dir: [-1, 1], spd: 12 },
           { t: 'light', t0: 0.34, spd: 10, width: 1.5 }] },
  { name: 'Loud Rise', art: 58, target: 77, can: '#4D7CFF', fuse: true, prizes: true, guard: 53,
    walls: [[13, 8, 2, 26, 'drain', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.24, fy: 0.72, dir: [-1, -1], spd: 7 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }] },
  { name: 'Hard Smoke', art: 59, target: 74, can: '#00FFA3', fuse: true, prizes: true, guard: 53,
    walls: [[8, 6, 2, 15, 'drain', null, 'patch'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'hauler', fx: 0.76, fy: 0.26, dir: [1, -1], spd: 7 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }] },
  { name: 'New Gate', art: 60, target: 76, can: '#00EAFF', fuse: true, prizes: true, guard: 53,
    walls: [[9, 14, 2, 13, 'drain', null, 'spare', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'roller', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 11 },
           { t: 'light', t0: 0.64, spd: 9, width: 1.6 }] },
  { name: 'Far Ember', art: 61, target: 76, can: '#9D5CFF', fuse: true, prizes: true, guard: 53,
    walls: [[2, 11, 9, 3, 'pipe', null, 'roller'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'patch'],
            [29, 43, 9, 3, 'pipe', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Hard Hold', art: 62, target: 77, can: '#B6FF3C', shape: 'tee', fuse: true, prizes: true, guard: 52,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.43, spd: 9, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.31, kind: 'patch' }] },
  { name: 'Wide Trace', art: 63, target: 75, can: '#4D7CFF', fuse: true, prizes: true, guard: 52,
    walls: [[8, 6, 2, 15, 'drain', null, 'patch'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Red Ladder', art: 64, target: 76, can: '#00FFA3', fuse: true, prizes: true, guard: 52,
    walls: [[9, 14, 2, 13, 'drain', null, 'spare', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'smoke', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'patch', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.39, kind: 'spare' }] },
  { name: 'Late Watch', art: 65, target: 76, can: '#00EAFF', fuse: true, prizes: true, guard: 52,
    walls: [[8, 2, 2, 16, 'drain', null, 'patch'],
            [2, 44, 10, 3, 'scaffold', 66]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'light', t0: 0.37, spd: 10, width: 1.6 }] },
  { name: 'Last Wall', art: 66, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 52,
    walls: [[8, 2, 2, 16, 'drain', null, 'spare'],
            [2, 44, 10, 3, 'scaffold', 69]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Paper Lot', art: 67, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 52,
    walls: [[7, 2, 2, 13, 'drain', null, 'spare'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'patch'],
            [31, 2, 2, 13, 'drain', null, 'spare'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'light', t0: 0.61, spd: 10, width: 1.6 }] },
  { name: 'Black Bend', art: 68, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 52,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 11 }] },
  { name: 'First Pass', art: 69, target: 75, can: '#00FFA3', fuse: true, prizes: true, guard: 52,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 7 },
           { t: 'hauler', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.40, kind: 'spare' }] },
  { name: 'Rope Access', art: 70, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 52,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Early Lantern', art: 71, target: 75, can: '#9D5CFF', fuse: true, prizes: true, guard: 52,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Blind Run', art: 72, target: 76, can: '#B6FF3C', fuse: true, prizes: true, guard: 52,
    walls: [[13, 21, 5, 6, 'window', null, 'roller', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'smoke', [2.4, 2.8]]],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [-1, 1], spd: 7 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 11 }] },
  { name: 'Steep Watch', art: 73, target: 76, can: '#4D7CFF', fuse: true, prizes: true, guard: 51,
    walls: [[8, 2, 2, 16, 'drain', null, 'patch'],
            [2, 44, 10, 3, 'scaffold', 58]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'light', t0: 0.73, spd: 10, width: 1.6 }] },
  { name: 'Dry Block', art: 74, target: 76, can: '#00FFA3', fuse: true, prizes: true, guard: 51,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'hauler', fx: 0.3, fy: 0.24, dir: [-1, -1], spd: 7 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 11 }] },
  { name: 'Soft Vent', art: 75, target: 76, can: '#00EAFF', fuse: true, prizes: true, guard: 51,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 11 }] },
  { name: 'Quiet Row', art: 76, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 51,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'hauler', fx: 0.24, fy: 0.72, dir: [-1, 1], spd: 7 },
           { t: 'hauler', fx: 0.2, fy: 0.5, dir: [-1, 1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.54, kind: 'roller' }] },
  { name: 'Black Round', art: 77, target: 75, can: '#B6FF3C', fuse: true, prizes: true, guard: 51,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'roller']],
    crew: [{ t: 'dog', edge: 'top', at: 0.5, spd: 12 }] },
  { name: 'Quiet Rail', art: 78, target: 75, can: '#4D7CFF', fuse: true, prizes: true, guard: 51,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.43, spd: 9, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.60, kind: 'patch' }] },
  { name: 'Crosswind', art: 34, target: 74, can: '#4D7CFF', shape: 'cross', fuse: true,
    prizes: true, guard: 45,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch'],
            [15, 8, 4, 5, 'window', null, 'smoke'], [22, 43, 4, 5, 'window', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.50, fy: 0.18, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.50, fy: 0.80, dir: [-1, 1], spd: 12 },
           { t: 'light', t0: 0.44, spd: 10, width: 1.6 }] },
  /* 231  ARRIVES: tack. */
  { name: 'Cold Signal', art: 80, target: 75, can: '#00EAFF', fuse: true, prizes: true, guard: 51,
    walls: [[13, 21, 5, 6, 'window', null, 'patch', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 11 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }] },
  { name: 'New Corner', art: 81, target: 76, can: '#9D5CFF', fuse: true, prizes: true, guard: 51,
    walls: [[8, 2, 2, 16, 'drain', null, 'spare'],
            [2, 44, 10, 3, 'scaffold', 63]],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [1, 1], spd: 7 },
           { t: 'hauler', fx: 0.24, fy: 0.72, dir: [1, 1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.45, kind: 'spare' }] },
  { name: 'Blind Row', art: 82, target: 78, can: '#B6FF3C', fuse: true, guard: 51,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Blind Watch', art: 83, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 51,
    walls: [[9, 16, 7, 9, 'window', null, 'patch'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 7 },
           { t: 'hauler', fx: 0.5, fy: 0.18, dir: [1, -1], spd: 7 }] },
  { name: 'Paper Vent', art: 84, target: 76, can: '#00FFA3', fuse: true, prizes: true, guard: 51,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare'],
            [17, 11, 6, 5, 'window', null, 'patch', [2.8, 2.6]]],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [-1, 1], spd: 7 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 11 }] },
  { name: 'White Turn', art: 85, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 50,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'top', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.3, spd: 9, width: 1.5 }] },
  { name: 'Deep Drift', art: 86, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 50,
    walls: [[17, 13, 5, 6, 'ac', null, 'smoke'],
            [18, 37, 5, 6, 'ac', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.76, fy: 0.26, dir: [-1, -1], spd: 7 },
           { t: 'hauler', fx: 0.8, fy: 0.5, dir: [-1, -1], spd: 7 }] },
  { name: 'Low Ash', art: 87, target: 77, can: '#B6FF3C', shape: 'arch', fuse: true, prizes: true, guard: 50,
    walls: [[13, 21, 5, 6, 'window', null, 'roller', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'roller', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Tin Gate', art: 88, target: 76, can: '#4D7CFF', fuse: true, prizes: true, guard: 50,
    walls: [[13, 21, 5, 6, 'window', null, 'patch', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, 1], spd: 7 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }] },
  { name: 'The Keyhole', art: 35, target: 75, can: '#00FFA3', shape: 'donut', fuse: true,
    prizes: true, guard: 44,
    walls: [[8, 12, 2, 14, 'drain', null, 'patch'], [30, 32, 2, 14, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.20, fy: 0.50, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.50, spd: 12 },
           { t: 'light', t0: 0.28, spd: 10, width: 1.5 }] },
  { name: 'Gold Seam', art: 90, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 50,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Steep Round', art: 91, target: 77, can: '#9D5CFF', fuse: true, prizes: true, guard: 50,
    walls: [[7, 2, 2, 13, 'drain', null, 'smoke'],
            [31, 41, 2, 13, 'drain', null, 'spare'],
            [7, 41, 2, 13, 'drain', null, 'roller'],
            [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.56, spd: 9, width: 1.5 }] },
  { name: 'Wide Lot', art: 92, target: 76, can: '#B6FF3C', fuse: true, prizes: true, guard: 50,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 12 }] },
  { name: 'Glass Roof', art: 93, target: 78, can: '#4D7CFF', shape: 'tee', fuse: true, prizes: true, guard: 50,
    walls: [[13, 21, 5, 6, 'window', null, 'spare', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }],
    pickups: [{ fx: 0.50, fy: 0.64, kind: 'smoke' }] },
  { name: 'Paper Yard', art: 94, target: 75, can: '#00FFA3', fuse: true, prizes: true, guard: 50,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 11 }] },
  { name: 'Low Cinder', art: 95, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 50,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'light', t0: 0.37, spd: 10, width: 1.6 }] },
  { name: 'Hard Ramp', art: 96, target: 77, can: '#9D5CFF', shape: 'tee', fuse: true, guard: 49,
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.18, dir: [-1, 1], spd: 7 },
           { t: 'hauler', fx: 0.5, fy: 0.46, dir: [-1, 1], spd: 7 }] },
  { name: 'Iron Face', art: 97, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 49,
    walls: [[8, 10, 2, 15, 'drain', null, 'roller'],
            [14, 28, 2, 15, 'drain', null, 'smoke'],
            [25, 12, 2, 15, 'drain', null, 'spare'],
            [31, 30, 2, 15, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 }] },
  { name: 'Sharp Block', art: 98, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 49,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 11 },
           { t: 'light', t0: 0.4, spd: 9, width: 1.6 }] },
  /* 250  Chapter 5's warden, tier 5. */
  { name: 'Early Pass', art: 99, target: 76, can: '#00FFA3', fuse: true, prizes: true, guard: 49, bossTier: 5,
    walls: [[7, 2, 2, 15, 'drain', null, 'smoke'],
            [31, 39, 2, 15, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 9, boss: true },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.45, kind: 'smoke' }] },

  /* ════ CHAPTER 6 · BLINKWORK · 251–300 ════
     Half the wall is only there half the time.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'New Line', art: 100, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 49,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Gold Span', art: 101, target: 76, can: '#9D5CFF', fuse: true, prizes: true, guard: 49,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }],
    pickups: [{ fx: 0.50, fy: 0.60, kind: 'roller' }] },
  { name: 'Black Roof', art: 102, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 49,
    walls: [[9, 16, 7, 9, 'window', null, 'patch'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Copper Bend', art: 103, target: 77, can: '#4D7CFF', shape: 'arch', fuse: true, prizes: true, guard: 49,
    walls: [[2, 11, 9, 3, 'pipe', null, 'roller'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'patch'],
            [29, 43, 9, 3, 'pipe', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.56, spd: 9, width: 1.5 }] },
  { name: 'Grey Round', art: 104, target: 78, can: '#00FFA3', fuse: true, prizes: true, guard: 49,
    walls: [[8, 2, 2, 16, 'drain', null, 'patch'],
            [2, 44, 10, 3, 'scaffold', 62]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Dry Side', art: 105, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 49,
    walls: [[17, 13, 5, 6, 'ac', null, 'smoke'],
            [18, 37, 5, 6, 'ac', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 11 }],
    pickups: [{ fx: 0.50, fy: 0.32, kind: 'smoke' }] },
  { name: 'Wet Yard', art: 106, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 49,
    walls: [[12, 17, 5, 6, 'window', null, 'spare'],
            [23, 17, 5, 6, 'window', null, 'smoke'],
            [12, 33, 5, 6, 'window', null, 'spare'],
            [23, 33, 5, 6, 'window', null, 'spare']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 12 }] },
  { name: 'Early Mark', art: 107, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 48,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch'],
            [17, 11, 6, 5, 'window', null, 'spare', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.56, spd: 9, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.66, kind: 'spare' }] },
  { name: 'Soft Joint', art: 108, target: 76, can: '#4D7CFF', fuse: true, prizes: true, guard: 48,
    walls: [[13, 8, 2, 26, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Hard Lantern', art: 109, target: 76, can: '#00FFA3', fuse: true, prizes: true, guard: 48,
    walls: [[13, 21, 5, 6, 'window', null, 'smoke', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Wet Pipe', art: 110, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 48,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'spare'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.43, spd: 9, width: 1.5 }] },
  { name: 'Long Rail', art: 111, target: 77, can: '#9D5CFF', fuse: true, prizes: true, guard: 48,
    walls: [[9, 14, 2, 13, 'drain', null, 'smoke', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'patch', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'roller', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.56, spd: 9, width: 1.5 }] },
  { name: 'Dry Yard', art: 112, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 48,
    walls: [[7, 2, 2, 13, 'drain', null, 'roller'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'roller'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11 }] },
  { name: 'Gantry', art: 36, target: 76, can: '#00EAFF', shape: 'tee', fuse: true,
    prizes: true, guard: 42,
    walls: [[8, 5, 2, 14, 'drain', null, 'patch'], [30, 5, 2, 14, 'drain', null, 'smoke']],
    pickups: [{ fx: 0.50, fy: 0.52, kind: 'patch' }],
    crew: [{ t: 'drone', fx: 0.22, fy: 0.14, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.78, fy: 0.16, dir: [-1, 1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.50, spd: 12 }] },
  /* 265  ARRIVES: speed. */
  { name: 'Green Span', art: 114, target: 78, can: '#00FFA3', fuse: true, prizes: true, guard: 48,
    walls: [[7, 2, 2, 17, 'drain', null, 'speed'],
            [31, 37, 2, 17, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.69, kind: 'speed' }] },
  { name: 'Brick Back', art: 115, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 48,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 11 },
           { t: 'light', t0: 0.56, spd: 9, width: 1.5 }] },
  { name: 'Wet Lane', art: 116, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 48,
    walls: [[17, 25, 6, 6, 'ac', null, 'speed'],
            [17, 11, 6, 5, 'window', null, 'spare', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 12 }] },
  { name: 'Thin Signal', art: 117, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 48,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [1, 1], spd: 7 },
           { t: 'hauler', fx: 0.24, fy: 0.72, dir: [1, 1], spd: 7 }],
    pickups: [{ fx: 0.50, fy: 0.52, kind: 'spare' }] },
  { name: 'Blind Trace', art: 118, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 48,
    walls: [[12, 17, 5, 6, 'window', null, 'roller'],
            [23, 17, 5, 6, 'window', null, 'speed'],
            [12, 33, 5, 6, 'window', null, 'spare'],
            [23, 33, 5, 6, 'window', null, 'roller']],
    crew: [{ t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }] },
  { name: 'White Ladder', art: 119, target: 78, can: '#00FFA3', fuse: true, prizes: true, guard: 47,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'speed'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.56, spd: 10, width: 1.5 }] },
  { name: 'Deep Run', art: 120, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 47,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'smoke'],
            [7, 41, 2, 13, 'drain', null, 'speed'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 12 }] },
  { name: 'Grey Front', art: 121, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 47,
    walls: [[13, 21, 5, 6, 'window', null, 'spare', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'roller', [2.4, 2.8]]],
    crew: [{ t: 'hauler', fx: 0.24, fy: 0.72, dir: [1, 1], spd: 8 },
           { t: 'dog', edge: 'top', at: 0.4, spd: 12 }] },
  { name: 'Paper Break', art: 122, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 47,
    walls: [[7, 2, 2, 13, 'drain', null, 'roller'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'roller'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }] },
  { name: 'Quiet Wall', art: 123, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 47,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'light', t0: 0.7, spd: 11, width: 1.5 }] },
  { name: 'Blind Corner', art: 37, target: 77, can: '#B6FF3C', shape: 'ell', fuse: true,
    prizes: true, guard: 42,
    walls: [[16, 30, 6, 7, 'ac', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.22, fy: 0.28, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.58, fy: 0.74, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.40, spd: 12 },
           { t: 'light', t0: 0.30, spd: 10, width: 1.6 }] },
  { name: 'Loud Lot', art: 125, target: 78, can: '#00EAFF', shape: 'circle', fuse: true, prizes: true, guard: 47,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.36, kind: 'roller' }] },
  { name: 'Short Face', art: 126, target: 78, can: '#9D5CFF', fuse: true, guard: 47,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 12 },
           { t: 'light', t0: 0.4, spd: 10, width: 1.6 }] },
  { name: 'Far Shed', art: 127, target: 77, can: '#B6FF3C', shape: 'tee', fuse: true, prizes: true, guard: 47,
    walls: [[13, 21, 5, 6, 'window', null, 'roller', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'smoke', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Black Run', art: 128, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 47,
    walls: [[17, 13, 5, 6, 'ac', null, 'speed'],
            [18, 37, 5, 6, 'ac', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Clean Break', art: 129, target: 77, can: '#00FFA3', fuse: true, prizes: true, guard: 47,
    walls: [[13, 21, 5, 6, 'window', null, 'roller', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'roller', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Last Rail', art: 130, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 46,
    walls: [[13, 21, 5, 6, 'window', null, 'speed', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'roller', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.43, spd: 10, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.38, kind: 'smoke' }] },
  { name: 'Gold Shed', art: 131, target: 79, can: '#9D5CFF', fuse: true, prizes: true, guard: 46,
    walls: [[12, 17, 5, 6, 'window', null, 'patch'],
            [23, 17, 5, 6, 'window', null, 'patch'],
            [12, 33, 5, 6, 'window', null, 'smoke'],
            [23, 33, 5, 6, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Cold Floor', art: 132, target: 77, can: '#B6FF3C', fuse: true, guard: 46,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 12 }] },
  { name: 'Dead Run', art: 133, target: 76, can: '#4D7CFF', fuse: true, prizes: true, guard: 46,
    walls: [[13, 21, 5, 6, 'window', null, 'smoke', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'speed', [2.4, 2.8]]],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 13 }] },
  { name: 'Last Beacon', art: 134, target: 78, can: '#00FFA3', fuse: true, prizes: true, guard: 46,
    walls: [[8, 10, 2, 15, 'drain', null, 'smoke'],
            [14, 28, 2, 15, 'drain', null, 'patch'],
            [25, 12, 2, 15, 'drain', null, 'spare'],
            [31, 30, 2, 15, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 12 },
           { t: 'light', t0: 0.4, spd: 10, width: 1.6 }] },
  { name: 'New Bay', art: 135, target: 76, can: '#00EAFF', fuse: true, prizes: true, guard: 46,
    walls: [[8, 2, 2, 16, 'drain', null, 'roller'],
            [2, 44, 10, 3, 'scaffold', 55]],
    crew: [{ t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }],
    pickups: [{ fx: 0.50, fy: 0.57, kind: 'spare' }] },
  { name: 'Dead Ramp', art: 136, target: 78, can: '#9D5CFF', shape: 'skyline', fuse: true, prizes: true, guard: 46,
    walls: [[9, 14, 2, 13, 'drain', null, 'patch', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'spare', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'smoke', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.49, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.36, kind: 'roller' }] },
  { name: 'Last Ash', art: 137, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 46,
    walls: [[12, 17, 5, 6, 'window', null, 'smoke'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'roller'],
            [23, 33, 5, 6, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.61, spd: 11, width: 1.6 }] },
  { name: 'The Standpipe', art: 138, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 46,
    walls: [[9, 14, 2, 13, 'drain', null, 'smoke', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'speed', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'patch', [3.8, 2.4]]],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 8 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 12 }] },
  { name: 'Red Edge', art: 139, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 46,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Brick Reach', art: 140, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 46,
    walls: [[2, 11, 9, 3, 'pipe', null, 'patch'],
            [29, 21, 9, 3, 'pipe', null, 'speed'],
            [2, 33, 9, 3, 'pipe', null, 'smoke'],
            [29, 43, 9, 3, 'pipe', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Early Back', art: 141, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 45,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'Wide Wall', art: 142, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 45,
    walls: [[9, 14, 2, 13, 'drain', null, 'speed', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'smoke', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.43, spd: 10, width: 1.5 }] },
  { name: 'Far Duct', art: 143, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 45,
    walls: [[13, 8, 2, 26, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 13, main: true },
           { t: 'drone', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 13, main: true }],
    pickups: [{ fx: 0.50, fy: 0.34, kind: 'roller' }] },
  { name: 'Tin Crack', art: 144, target: 79, can: '#00FFA3', shape: 'circle', fuse: true, prizes: true, guard: 45,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12 }] },
  { name: 'Quiet Watch', art: 145, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 45,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'speed'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Copper Pass', art: 146, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 45,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'spare'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12 }] },
  { name: 'Tar Paper', art: 147, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 45,
    walls: [[9, 14, 2, 13, 'drain', null, 'roller', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'smoke', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'speed', [3.8, 2.4]]],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [1, -1], spd: 8 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }] },
  { name: 'First Fall', art: 148, target: 77, can: '#4D7CFF', fuse: true, prizes: true, guard: 45,
    walls: [[17, 25, 6, 6, 'ac', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.69, spd: 10, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.69, kind: 'smoke' }] },
  /* 300  Chapter 6's warden, tier 6. */
  { name: 'Copper Hold', art: 149, target: 77, can: '#00FFA3', fuse: true, prizes: true, guard: 45, bossTier: 6,
    walls: [[7, 2, 2, 15, 'drain', null, 'roller'],
            [31, 39, 2, 15, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10, boss: true },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 13 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 12 }] },

  /* ════ CHAPTER 7 · HEAVY TRAFFIC · 301–350 ════
     Bodies that occupy rather than chase, and points you cannot go near.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'Early Wall', art: 0, target: 77, can: '#00EAFF', fuse: true, prizes: true, guard: 45,
    walls: [[17, 25, 6, 6, 'ac', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12 }] },
  { name: 'Grey Hold', art: 1, target: 77, can: '#9D5CFF', fuse: true, guard: 45,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.56, spd: 10, width: 1.5 }] },
  { name: 'Dry Stair', art: 2, target: 77, can: '#B6FF3C', fuse: true, prizes: true, guard: 44,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'roller'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'hauler', fx: 0.2, fy: 0.5, dir: [-1, 1], spd: 8 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 12 }] },
  /* 304  ARRIVES: wasp. */
  { name: 'New Ledge', art: 3, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 44,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'wasp', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 19 }],
    pickups: [{ fx: 0.50, fy: 0.62, kind: 'smoke' }] },
  { name: 'The Yard', art: 38, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 40,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'], [31, 41, 2, 13, 'drain', null, 'patch'],
            [7, 41, 2, 13, 'drain', null, 'smoke'], [31, 2, 2, 13, 'drain', null, 'smoke'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.30, fy: 0.30, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.70, fy: 0.70, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'top', at: 0.30, spd: 12 }] },
  { name: 'Long Beacon', art: 5, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 44,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller'],
            [17, 11, 6, 5, 'window', null, 'roller', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 12 },
           { t: 'light', t0: 0.52, spd: 10, width: 1.6 }] },
  { name: 'Green Reach', art: 6, target: 77, can: '#9D5CFF', fuse: true, prizes: true, guard: 44,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.49, spd: 11, width: 1.6 }] },
  { name: 'Gold Court', art: 7, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 44,
    walls: [[8, 2, 2, 16, 'drain', null, 'smoke'],
            [2, 44, 10, 3, 'scaffold', 59]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'wasp', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 19 }] },
  { name: 'Early Lamp', art: 8, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 44,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'wasp', fx: 0.2, fy: 0.5, dir: [1, -1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.42, spd: 10, width: 1.6 }] },
  { name: 'Far Lot', art: 9, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 44,
    walls: [[13, 21, 5, 6, 'window', null, 'patch', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'wasp', fx: 0.8, fy: 0.5, dir: [-1, 1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.54, spd: 10, width: 1.6 }] },
  { name: 'Copper Ladder', art: 10, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 44,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller'],
            [17, 11, 6, 5, 'window', null, 'patch', [2.8, 2.6]]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, 1], spd: 8 },
           { t: 'wasp', fx: 0.3, fy: 0.24, dir: [-1, -1], spd: 19 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Deep Round', art: 11, target: 80, can: '#9D5CFF', shape: 'skyline', fuse: true, prizes: true, guard: 44,
    walls: [[17, 25, 6, 6, 'ac', null, 'speed']],
    crew: [{ t: 'hauler', fx: 0.2, fy: 0.5, dir: [1, 1], spd: 8 },
           { t: 'wasp', fx: 0.7, fy: 0.7, dir: [1, -1], spd: 19 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Blind Lane', art: 12, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 44,
    walls: [[13, 8, 2, 26, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 12 }] },
  { name: 'Gold Dock', art: 13, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 44,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.46, dir: [1, -1], spd: 8 },
           { t: 'wasp', fx: 0.76, fy: 0.26, dir: [1, 1], spd: 19 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Far Ash', art: 14, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 43,
    walls: [[13, 8, 2, 26, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12 }] },
  { name: 'First Hollow', art: 15, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 43,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'speed'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 12 },
           { t: 'light', t0: 0.28, spd: 10, width: 1.6 }] },
  { name: 'Deep Line', art: 16, target: 77, can: '#9D5CFF', shape: 'arch', fuse: true, prizes: true, guard: 43,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.24, fy: 0.72, dir: [-1, -1], spd: 8 },
           { t: 'wasp', fx: 0.2, fy: 0.5, dir: [-1, 1], spd: 19 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'Two Moons', art: 39, target: 78, can: '#4D7CFF', shape: 'circle', fuse: true,
    prizes: true, guard: 38,
    walls: [[11, 16, 2, 12, 'drain', null, 'patch'], [27, 28, 2, 12, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.30, fy: 0.28, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.70, fy: 0.70, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.50, spd: 12 },
           { t: 'light', t0: 0.36, spd: 11, width: 1.6 }] },
  { name: 'Glass Rail', art: 18, target: 77, can: '#4D7CFF', shape: 'skyline', fuse: true, prizes: true, guard: 43,
    walls: [[2, 11, 9, 3, 'pipe', null, 'speed'],
            [29, 21, 9, 3, 'pipe', null, 'speed'],
            [2, 33, 9, 3, 'pipe', null, 'patch'],
            [29, 43, 9, 3, 'pipe', null, 'speed']],
    crew: [{ t: 'wasp', fx: 0.8, fy: 0.5, dir: [1, 1], spd: 19 },
           { t: 'wasp', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 19 }] },
  { name: 'Loud Trace', art: 19, target: 77, can: '#00FFA3', fuse: true, prizes: true, guard: 43,
    walls: [[9, 14, 2, 13, 'drain', null, 'smoke', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'patch', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'top', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.3, spd: 10, width: 1.5 }] },
  { name: 'High Drift', art: 20, target: 79, can: '#00EAFF', fuse: true, prizes: true, guard: 43,
    walls: [[13, 21, 5, 6, 'window', null, 'smoke', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'smoke', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'wasp', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 19 }] },
  { name: 'Blind Joint', art: 21, target: 78, can: '#9D5CFF', shape: 'arch', fuse: true, guard: 43,
    crew: [{ t: 'wasp', fx: 0.7, fy: 0.7, dir: [-1, 1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.54, spd: 10, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.47, kind: 'roller' }] },
  { name: 'Gold Landing', art: 22, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 43,
    walls: [[9, 14, 2, 13, 'drain', null, 'roller', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'roller', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'smoke', [3.8, 2.4]]],
    crew: [{ t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }] },
  { name: 'Grey Pipe', art: 23, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 43,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller'],
            [17, 11, 6, 5, 'window', null, 'spare', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 13, main: true },
           { t: 'drone', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 13, main: true }] },
  { name: 'Wet Back', art: 24, target: 78, can: '#00FFA3', fuse: true, prizes: true, guard: 43,
    walls: [[17, 13, 5, 6, 'ac', null, 'smoke'],
            [18, 37, 5, 6, 'ac', null, 'patch']],
    crew: [{ t: 'wasp', fx: 0.5, fy: 0.18, dir: [1, -1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.42, spd: 10, width: 1.6 }] },
  { name: 'Green Shed', art: 25, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 42,
    walls: [[12, 17, 5, 6, 'window', null, 'patch'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'spare'],
            [23, 33, 5, 6, 'window', null, 'patch']],
    crew: [{ t: 'wasp', fx: 0.5, fy: 0.8, dir: [-1, 1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.54, spd: 10, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.36, kind: 'roller' }] },
  { name: 'Black Shed', art: 26, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 42,
    walls: [[12, 17, 5, 6, 'window', null, 'patch'],
            [23, 17, 5, 6, 'window', null, 'speed'],
            [12, 33, 5, 6, 'window', null, 'speed'],
            [23, 33, 5, 6, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12 }] },
  { name: 'Cold Lot', art: 27, target: 78, can: '#B6FF3C', shape: 'cross', fuse: true, prizes: true, guard: 42,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'patch']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 13 }] },
  { name: 'Black Ramp', art: 28, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 42,
    walls: [[9, 14, 2, 13, 'drain', null, 'smoke', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'roller', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 8 },
           { t: 'wasp', fx: 0.3, fy: 0.24, dir: [-1, 1], spd: 19 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Late Crack', art: 29, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 42,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch']],
    crew: [{ t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }] },
  { name: 'The Turnstile', art: 30, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 42,
    walls: [[8, 2, 2, 16, 'drain', null, 'patch'],
            [2, 44, 10, 3, 'scaffold', 58]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Quiet Front', art: 31, target: 79, can: '#9D5CFF', fuse: true, prizes: true, guard: 42,
    walls: [[13, 21, 5, 6, 'window', null, 'spare', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'speed', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'First Front', art: 32, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 42,
    walls: [[2, 11, 9, 3, 'pipe', null, 'smoke'],
            [29, 21, 9, 3, 'pipe', null, 'speed'],
            [2, 33, 9, 3, 'pipe', null, 'smoke'],
            [29, 43, 9, 3, 'pipe', null, 'smoke']],
    crew: [{ t: 'wasp', fx: 0.76, fy: 0.26, dir: [1, -1], spd: 19 },
           { t: 'wasp', fx: 0.5, fy: 0.8, dir: [1, 1], spd: 19 }] },
  { name: 'Deep Bend', art: 33, target: 78, can: '#4D7CFF', shape: 'tee', fuse: true, prizes: true, guard: 42,
    walls: [[17, 13, 5, 6, 'ac', null, 'speed'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.7, fy: 0.7, dir: [1, -1], spd: 8 },
           { t: 'wasp', fx: 0.5, fy: 0.8, dir: [1, 1], spd: 19 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Grey Lantern', art: 34, target: 79, can: '#00FFA3', fuse: true, guard: 42,
    crew: [{ t: 'hauler', fx: 0.24, fy: 0.72, dir: [-1, 1], spd: 8 },
           { t: 'wasp', fx: 0.2, fy: 0.5, dir: [-1, -1], spd: 19 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.43, kind: 'speed' }] },
  { name: 'Old Gate', art: 35, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 42,
    walls: [[2, 11, 9, 3, 'pipe', null, 'speed'],
            [29, 21, 9, 3, 'pipe', null, 'patch'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'top', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.3, spd: 10, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.66, kind: 'smoke' }] },
  { name: 'Gold Drift', art: 36, target: 79, can: '#9D5CFF', fuse: true, prizes: true, guard: 41,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'wasp', fx: 0.8, fy: 0.5, dir: [1, -1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.42, spd: 10, width: 1.6 }] },
  { name: 'Iron Signal', art: 37, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 41,
    walls: [[2, 11, 9, 3, 'pipe', null, 'roller'],
            [29, 21, 9, 3, 'pipe', null, 'roller'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.52, kind: 'spare' }] },
  { name: 'Black Row', art: 38, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 41,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 12 },
           { t: 'light', t0: 0.64, spd: 10, width: 1.6 }] },
  { name: 'Loading Bay', art: 39, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 41,
    walls: [[13, 21, 5, 6, 'window', null, 'smoke', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'smoke', [2.4, 2.8]]],
    crew: [{ t: 'wasp', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.3, spd: 10, width: 1.6 }] },
  { name: 'Paper Fall', art: 40, target: 79, can: '#00EAFF', fuse: true, prizes: true, guard: 41,
    walls: [[17, 13, 5, 6, 'ac', null, 'speed'],
            [18, 37, 5, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.37, spd: 11, width: 1.6 }] },
  { name: 'Steep Cut', art: 41, target: 80, can: '#9D5CFF', fuse: true, prizes: true, guard: 41,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 12 }] },
  { name: 'Quiet Beacon', art: 42, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 41,
    walls: [[12, 17, 5, 6, 'window', null, 'patch'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'roller'],
            [23, 33, 5, 6, 'window', null, 'patch']],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [-1, 1], spd: 8 },
           { t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, 1], spd: 8 }],
    pickups: [{ fx: 0.50, fy: 0.40, kind: 'roller' }] },
  { name: 'Brick Round', art: 43, target: 80, can: '#4D7CFF', fuse: true, prizes: true, guard: 41,
    walls: [[13, 21, 5, 6, 'window', null, 'spare', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'roller', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'light', t0: 0.7, spd: 11, width: 1.5 }] },
  { name: 'Steep Corner', art: 44, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 41,
    walls: [[9, 14, 2, 13, 'drain', null, 'spare', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'spare', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'roller', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 12 }] },
  { name: 'Glass Break', art: 45, target: 79, can: '#00EAFF', fuse: true, prizes: true, guard: 41,
    walls: [[12, 17, 5, 6, 'window', null, 'smoke'],
            [23, 17, 5, 6, 'window', null, 'speed'],
            [12, 33, 5, 6, 'window', null, 'speed'],
            [23, 33, 5, 6, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 12 },
           { t: 'light', t0: 0.52, spd: 10, width: 1.6 }] },
  { name: 'Blind Yard', art: 46, target: 79, can: '#9D5CFF', fuse: true, prizes: true, guard: 41,
    walls: [[7, 2, 2, 13, 'drain', null, 'roller'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'roller'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'wasp', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.6599999999999999, spd: 10, width: 1.6 }] },
  /* 348  ARRIVES: clear. */
  { name: 'Gold Bay', art: 47, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 40,
    walls: [[7, 2, 2, 17, 'drain', null, 'clear'],
            [31, 37, 2, 17, 'drain', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.61, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.60, kind: 'clear' }] },
  { name: 'Tin Round', art: 48, target: 78, can: '#4D7CFF', fuse: true, prizes: true, guard: 40,
    walls: [[17, 13, 5, 6, 'ac', null, 'clear'],
            [18, 37, 5, 6, 'ac', null, 'speed']],
    crew: [{ t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 12 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 }] },
  /* 350  Chapter 7's warden, tier 7. */
  { name: 'Blind Reach', art: 49, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 40, bossTier: 7,
    walls: [[7, 2, 2, 15, 'drain', null, 'clear'],
            [31, 39, 2, 15, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10, boss: true },
           { t: 'drone', fx: 0.24, fy: 0.72, dir: [1, -1], spd: 13 },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 13 },
           { t: 'light', t0: 0.54, spd: 10, width: 1.6 }] },

  /* ════ CHAPTER 8 · FAST WORK · 351–400 ════
     A thinner nozzle, and something quick enough to need it.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'Wet Lot', art: 50, target: 79, can: '#00EAFF', fuse: true, prizes: true, guard: 40,
    walls: [[9, 16, 7, 9, 'window', null, 'smoke'],
            [24, 31, 7, 9, 'window', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'wasp', fx: 0.76, fy: 0.26, dir: [1, 1], spd: 19 }] },
  { name: 'Night Porter', art: 40, target: 77, can: '#9D5CFF', fuse: true, prizes: true, guard: 38,
    walls: [[7, 2, 2, 15, 'drain', null, 'patch'], [31, 39, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.50, fy: 0.42, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.24, fy: 0.74, dir: [-1, 1], spd: 12 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 12 }] },
  { name: 'Wide Pass', art: 52, target: 80, can: '#B6FF3C', fuse: true, prizes: true, guard: 40,
    walls: [[8, 2, 2, 16, 'drain', null, 'smoke'],
            [2, 44, 10, 3, 'scaffold', 66]],
    crew: [{ t: 'wasp', fx: 0.5, fy: 0.8, dir: [1, -1], spd: 19 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 13 },
           { t: 'light', t0: 0.42, spd: 10, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.57, kind: 'patch' }] },
  { name: 'High Break', art: 53, target: 79, can: '#4D7CFF', shape: 'circle', fuse: true, prizes: true, guard: 40,
    walls: [[8, 2, 2, 16, 'drain', null, 'clear'],
            [2, 44, 10, 3, 'scaffold', 50]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 12 },
           { t: 'light', t0: 0.56, spd: 10, width: 1.5 }] },
  { name: 'Wide Stair', art: 54, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 40,
    walls: [[13, 8, 2, 26, 'drain', null, 'patch']],
    crew: [{ t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Iron Lamp', art: 55, target: 78, can: '#00EAFF', shape: 'circle', fuse: true, prizes: true, guard: 40,
    walls: [[7, 2, 2, 17, 'drain', null, 'clear'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'Dead Lamp', art: 56, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 40,
    walls: [[9, 14, 2, 13, 'drain', null, 'patch', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'clear', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'patch', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Slow Line', art: 57, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 40,
    walls: [[17, 13, 5, 6, 'ac', null, 'clear'],
            [18, 37, 5, 6, 'ac', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [1, -1], spd: 9 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 13 }],
    pickups: [{ fx: 0.50, fy: 0.65, kind: 'clear' }] },
  { name: 'Deep Ember', art: 58, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 40,
    walls: [[8, 6, 2, 15, 'drain', null, 'clear'],
            [30, 6, 2, 15, 'drain', null, 'smoke'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Hard Roof', art: 59, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 39,
    walls: [[17, 25, 6, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'wasp', fx: 0.76, fy: 0.26, dir: [-1, -1], spd: 20 }] },
  { name: 'Tin Span', art: 60, target: 79, can: '#00EAFF', shape: 'circle', fuse: true, prizes: true, guard: 39,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 13 },
           { t: 'light', t0: 0.43, spd: 11, width: 1.5 }] },
  { name: 'Steep Duct', art: 61, target: 78, can: '#9D5CFF', shape: 'arch', fuse: true, prizes: true, guard: 39,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'spare'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }],
    pickups: [{ fx: 0.50, fy: 0.35, kind: 'smoke' }] },
  { name: 'Last Crack', art: 62, target: 80, can: '#B6FF3C', fuse: true, prizes: true, guard: 39,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Soft Edge', art: 63, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 39,
    walls: [[7, 2, 2, 13, 'drain', null, 'roller'],
            [31, 41, 2, 13, 'drain', null, 'roller'],
            [7, 41, 2, 13, 'drain', null, 'speed'],
            [31, 2, 2, 13, 'drain', null, 'roller'],
            [17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'Loud Smoke', art: 64, target: 79, can: '#00FFA3', fuse: true, prizes: true, guard: 39,
    walls: [[2, 11, 9, 3, 'pipe', null, 'patch'],
            [29, 21, 9, 3, 'pipe', null, 'roller'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'patch']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 9 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 13 }] },
  { name: 'Night Shift', art: 41, target: 82, can: '#00FFA3', fuse: true,
    prizes: true, guard: 36,
    walls: [[18, 16, 5, 5, 'ac', null, 'patch'], [18, 36, 5, 5, 'ac', null, 'patch'],
            [12, 26, 2, 10, 'drain', null, 'smoke'], [27, 26, 2, 10, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.50, fy: 0.46, dir: [1, 1], spd: 12 },
           { t: 'drone', fx: 0.24, fy: 0.24, dir: [1, 1], spd: 13 },
           { t: 'drone', fx: 0.76, fy: 0.76, dir: [-1, -1], spd: 13 },
           { t: 'dog', edge: 'bottom', at: 0.50, spd: 12 },
           { t: 'light', t0: 0.30, spd: 11, width: 1.7 }],
    pickups: [{ fx: 0.50, fy: 0.22, kind: 'roller' }] },
  { name: 'Cold Shift', art: 66, target: 78, can: '#9D5CFF', fuse: true, prizes: true, guard: 39,
    walls: [[13, 21, 5, 6, 'window', null, 'spare', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'roller', [2.4, 2.8]]],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [-1, 1], spd: 9 },
           { t: 'wasp', fx: 0.24, fy: 0.72, dir: [-1, -1], spd: 20 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Black Lane', art: 67, target: 79, can: '#B6FF3C', shape: 'arch', fuse: true, prizes: true, guard: 39,
    walls: [[17, 25, 6, 6, 'ac', null, 'clear'],
            [17, 11, 6, 5, 'window', null, 'roller', [2.8, 2.6]]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 9 },
           { t: 'hauler', fx: 0.76, fy: 0.26, dir: [1, 1], spd: 9 }],
    pickups: [{ fx: 0.50, fy: 0.38, kind: 'roller' }] },
  { name: 'Wet Reach', art: 68, target: 80, can: '#4D7CFF', shape: 'arch', fuse: true, prizes: true, guard: 39,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Soft Roof', art: 69, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 39,
    walls: [[9, 14, 2, 13, 'drain', null, 'smoke', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'speed', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 14, main: true },
           { t: 'drone', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 14, main: true }] },
  { name: 'Thin Smoke', art: 70, target: 78, can: '#00EAFF', fuse: true, prizes: true, guard: 38,
    walls: [[12, 17, 5, 6, 'window', null, 'patch'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'clear'],
            [23, 33, 5, 6, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.37, spd: 12, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.53, kind: 'roller' }] },
  { name: 'Gold Arch', art: 71, target: 80, can: '#9D5CFF', shape: 'arch', fuse: true, guard: 38,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.28, spd: 11, width: 1.6 }] },
  { name: 'Loud Fall', art: 72, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 38,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'clear'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'White Sill', art: 73, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 38,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'speed']],
    crew: [{ t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }],
    pickups: [{ fx: 0.50, fy: 0.64, kind: 'patch' }] },
  { name: 'The Lightwell', art: 74, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 38,
    walls: [[17, 13, 5, 6, 'ac', null, 'speed'],
            [18, 37, 5, 6, 'ac', null, 'speed']],
    crew: [{ t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Gold Block', art: 75, target: 79, can: '#00EAFF', fuse: true, prizes: true, guard: 38,
    walls: [[8, 10, 2, 15, 'drain', null, 'spare'],
            [14, 28, 2, 15, 'drain', null, 'smoke'],
            [25, 12, 2, 15, 'drain', null, 'speed'],
            [31, 30, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Loud Joint', art: 76, target: 81, can: '#9D5CFF', fuse: true, prizes: true, guard: 38,
    walls: [[8, 6, 2, 15, 'drain', null, 'speed'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Steep Span', art: 77, target: 80, can: '#B6FF3C', shape: 'circle', fuse: true, prizes: true, guard: 38,
    walls: [[17, 25, 6, 6, 'ac', null, 'clear'],
            [17, 11, 6, 5, 'window', null, 'smoke', [2.8, 2.6]]],
    crew: [{ t: 'hauler', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }],
    pickups: [{ fx: 0.50, fy: 0.60, kind: 'speed' }] },
  { name: 'Far Back', art: 78, target: 80, can: '#4D7CFF', shape: 'arch', fuse: true, prizes: true, guard: 38,
    walls: [[8, 10, 2, 15, 'drain', null, 'roller'],
            [14, 28, 2, 15, 'drain', null, 'smoke'],
            [25, 12, 2, 15, 'drain', null, 'clear'],
            [31, 30, 2, 15, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Brick Cinder', art: 79, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 38,
    walls: [[2, 11, 9, 3, 'pipe', null, 'smoke'],
            [29, 21, 9, 3, 'pipe', null, 'patch'],
            [2, 33, 9, 3, 'pipe', null, 'speed'],
            [29, 43, 9, 3, 'pipe', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.28, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.31, kind: 'speed' }] },
  { name: 'Wide Rise', art: 80, target: 80, can: '#00EAFF', fuse: true, prizes: true, guard: 38,
    walls: [[13, 8, 2, 26, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.4, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.51, kind: 'roller' }] },
  { name: 'Dead Rise', art: 81, target: 80, can: '#9D5CFF', fuse: true, prizes: true, guard: 37,
    walls: [[9, 14, 2, 13, 'drain', null, 'speed', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'smoke', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'clear', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'Glass Ledge', art: 82, target: 80, can: '#B6FF3C', fuse: true, prizes: true, guard: 37,
    walls: [[17, 13, 5, 6, 'ac', null, 'clear'],
            [18, 37, 5, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'light', t0: 0.6000000000000001, spd: 12, width: 1.5 }] },
  { name: 'Deep Landing', art: 83, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 37,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch'],
            [17, 11, 6, 5, 'window', null, 'roller', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.73, spd: 12, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.42, kind: 'spare' }] },
  { name: 'White Lot', art: 84, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 37,
    walls: [[13, 21, 5, 6, 'window', null, 'spare', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'speed', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'Quiet Ramp', art: 85, target: 81, can: '#00EAFF', fuse: true, prizes: true, guard: 37,
    walls: [[17, 25, 6, 6, 'ac', null, 'clear'],
            [17, 11, 6, 5, 'window', null, 'clear', [2.8, 2.6]]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.46, dir: [1, -1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'High Round', art: 86, target: 79, can: '#9D5CFF', shape: 'arch', fuse: true, prizes: true, guard: 37,
    walls: [[2, 11, 9, 3, 'pipe', null, 'clear'],
            [29, 21, 9, 3, 'pipe', null, 'roller'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.49, spd: 12, width: 1.6 }] },
  { name: 'Dead Court', art: 87, target: 78, can: '#B6FF3C', fuse: true, prizes: true, guard: 37,
    walls: [[9, 14, 2, 13, 'drain', null, 'spare', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'roller', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'smoke', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'First Ramp', art: 88, target: 80, can: '#4D7CFF', fuse: true, prizes: true, guard: 37,
    walls: [[8, 6, 2, 15, 'drain', null, 'clear'],
            [30, 6, 2, 15, 'drain', null, 'clear'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'dog', edge: 'top', at: 0.3, spd: 14 },
           { t: 'dog', edge: 'bottom', at: 0.7, ccw: true, spd: 14 }] },
  { name: 'Deep Edge', art: 89, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 37,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'Blind Break', art: 90, target: 80, can: '#00EAFF', shape: 'cross', fuse: true, prizes: true, guard: 37,
    walls: [[12, 17, 5, 6, 'window', null, 'patch'],
            [23, 17, 5, 6, 'window', null, 'clear'],
            [12, 33, 5, 6, 'window', null, 'spare'],
            [23, 33, 5, 6, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.18, dir: [-1, 1], spd: 9 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [-1, 1], spd: 9 }] },
  { name: 'New Vent', art: 91, target: 81, can: '#9D5CFF', fuse: true, prizes: true, guard: 37,
    walls: [[9, 14, 2, 13, 'drain', null, 'roller', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'patch', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'spare', [3.8, 2.4]]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [1, 1], spd: 9 },
           { t: 'wasp', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 20 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Hard Side', art: 92, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 36,
    walls: [[2, 11, 9, 3, 'pipe', null, 'patch'],
            [29, 21, 9, 3, 'pipe', null, 'speed'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'patch']],
    crew: [{ t: 'hauler', fx: 0.2, fy: 0.5, dir: [-1, -1], spd: 9 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }],
    pickups: [{ fx: 0.50, fy: 0.46, kind: 'patch' }] },
  { name: 'Dry Arch', art: 93, target: 81, can: '#4D7CFF', fuse: true, prizes: true, guard: 36,
    walls: [[8, 6, 2, 15, 'drain', null, 'spare'],
            [30, 6, 2, 15, 'drain', null, 'speed'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [1, -1], spd: 9 },
           { t: 'wasp', fx: 0.24, fy: 0.72, dir: [1, 1], spd: 20 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Copper Yard', art: 94, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 36,
    walls: [[9, 16, 7, 9, 'window', null, 'speed'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Far Round', art: 95, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 36,
    walls: [[8, 6, 2, 15, 'drain', null, 'speed'],
            [30, 6, 2, 15, 'drain', null, 'roller'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.28, spd: 11, width: 1.6 }] },
  { name: 'Wide Ash', art: 96, target: 82, can: '#9D5CFF', fuse: true, guard: 36,
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 9 },
           { t: 'wasp', fx: 0.5, fy: 0.8, dir: [-1, 1], spd: 20 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'Soft Bend', art: 97, target: 81, can: '#B6FF3C', fuse: true, prizes: true, guard: 36,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Short Drift', art: 98, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 36,
    walls: [[8, 2, 2, 16, 'drain', null, 'spare'],
            [2, 44, 10, 3, 'scaffold', 63]],
    crew: [{ t: 'hauler', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 9 },
           { t: 'wasp', fx: 0.8, fy: 0.5, dir: [-1, -1], spd: 20 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  /* 400  Chapter 8's warden, tier 8. */
  { name: 'Dead Edge', art: 99, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 36, bossTier: 8,
    walls: [[7, 2, 2, 15, 'drain', null, 'patch'],
            [31, 39, 2, 15, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 11, boss: true },
           { t: 'drone', fx: 0.24, fy: 0.72, dir: [1, -1], spd: 14 },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 14 },
           { t: 'light', t0: 0.3, spd: 11, width: 1.6 }] },

  /* ════ CHAPTER 9 · THE SOLVENT · 401–450 ════
     Everything at once, and one bottle that answers it.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'Far Drift', art: 100, target: 81, can: '#00EAFF', fuse: true, prizes: true, guard: 36,
    walls: [[17, 25, 6, 6, 'ac', null, 'patch']],
    crew: [{ t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Short Round', art: 101, target: 80, can: '#9D5CFF', fuse: true, prizes: true, guard: 36,
    walls: [[8, 10, 2, 15, 'drain', null, 'speed'],
            [14, 28, 2, 15, 'drain', null, 'spare'],
            [25, 12, 2, 15, 'drain', null, 'speed'],
            [31, 30, 2, 15, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.52, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.52, kind: 'patch' }] },
  { name: 'Paper Cut', art: 102, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 36,
    walls: [[9, 14, 2, 13, 'drain', null, 'roller', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'clear', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'smoke', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.61, spd: 12, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.42, kind: 'spare' }] },
  { name: 'Sharp Ramp', art: 103, target: 80, can: '#4D7CFF', fuse: true, guard: 36,
    crew: [{ t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Late Dock', art: 104, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 35,
    walls: [[2, 11, 9, 3, 'pipe', null, 'patch'],
            [29, 21, 9, 3, 'pipe', null, 'smoke'],
            [2, 33, 9, 3, 'pipe', null, 'patch'],
            [29, 43, 9, 3, 'pipe', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Wet Edge', art: 105, target: 79, can: '#00EAFF', fuse: true, prizes: true, guard: 35,
    walls: [[13, 21, 5, 6, 'window', null, 'speed', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 13 }] },
  { name: 'Early Crack', art: 106, target: 81, can: '#9D5CFF', fuse: true, prizes: true, guard: 35,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'hauler', fx: 0.24, fy: 0.72, dir: [-1, 1], spd: 9 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 13 }] },
  { name: 'Grey Shed', art: 107, target: 80, can: '#B6FF3C', fuse: true, prizes: true, guard: 35,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare'],
            [17, 11, 6, 5, 'window', null, 'speed', [2.8, 2.6]]],
    crew: [{ t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Wet Cinder', art: 108, target: 81, can: '#4D7CFF', fuse: true, prizes: true, guard: 35,
    walls: [[9, 14, 2, 13, 'drain', null, 'speed', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'roller', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'smoke', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Wide Ladder', art: 109, target: 81, can: '#00FFA3', fuse: true, guard: 35,
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [1, -1], spd: 9 },
           { t: 'hauler', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 9 }] },
  { name: 'Red Rise', art: 110, target: 81, can: '#00EAFF', fuse: true, prizes: true, guard: 35,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'spare'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.51, kind: 'patch' }] },
  { name: 'Blind Front', art: 111, target: 79, can: '#9D5CFF', fuse: true, prizes: true, guard: 35,
    walls: [[13, 21, 5, 6, 'window', null, 'roller', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'clear', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.51, kind: 'roller' }] },
  { name: 'Soft Yard', art: 112, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 35,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.4, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.40, kind: 'spare' }] },
  { name: 'Cold Side', art: 113, target: 79, can: '#4D7CFF', fuse: true, prizes: true, guard: 35,
    walls: [[12, 17, 5, 6, 'window', null, 'smoke'],
            [23, 17, 5, 6, 'window', null, 'roller'],
            [12, 33, 5, 6, 'window', null, 'clear'],
            [23, 33, 5, 6, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'wasp', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 20 }],
    pickups: [{ fx: 0.50, fy: 0.61, kind: 'patch' }] },
  { name: 'Slow Pipe', art: 114, target: 80, can: '#00FFA3', fuse: true, prizes: true, guard: 35,
    walls: [[8, 10, 2, 15, 'drain', null, 'patch'],
            [14, 28, 2, 15, 'drain', null, 'clear'],
            [25, 12, 2, 15, 'drain', null, 'roller'],
            [31, 30, 2, 15, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'Wet Side', art: 115, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 34,
    walls: [[8, 10, 2, 15, 'drain', null, 'roller'],
            [14, 28, 2, 15, 'drain', null, 'spare'],
            [25, 12, 2, 15, 'drain', null, 'smoke'],
            [31, 30, 2, 15, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.28, spd: 11, width: 1.6 }] },
  { name: 'Nine Bells', art: 116, target: 80, can: '#9D5CFF', fuse: true, prizes: true, guard: 34,
    walls: [[17, 25, 6, 6, 'ac', null, 'speed']],
    crew: [{ t: 'wasp', fx: 0.2, fy: 0.5, dir: [1, -1], spd: 20 },
           { t: 'wasp', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 20 }] },
  { name: 'Long Dock', art: 117, target: 81, can: '#B6FF3C', fuse: true, prizes: true, guard: 34,
    walls: [[12, 17, 5, 6, 'window', null, 'speed'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'patch'],
            [23, 33, 5, 6, 'window', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 }] },
  { name: 'Red Signal', art: 118, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 34,
    walls: [[12, 17, 5, 6, 'window', null, 'spare'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'patch'],
            [23, 33, 5, 6, 'window', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.64, spd: 11, width: 1.6 }] },
  { name: 'Short Signal', art: 119, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 34,
    walls: [[7, 2, 2, 17, 'drain', null, 'smoke'],
            [31, 37, 2, 17, 'drain', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Soft Shed', art: 120, target: 80, can: '#00EAFF', fuse: true, prizes: true, guard: 34,
    walls: [[8, 10, 2, 15, 'drain', null, 'clear'],
            [14, 28, 2, 15, 'drain', null, 'smoke'],
            [25, 12, 2, 15, 'drain', null, 'clear'],
            [31, 30, 2, 15, 'drain', null, 'clear']],
    crew: [{ t: 'hauler', fx: 0.8, fy: 0.5, dir: [-1, -1], spd: 9 },
           { t: 'hauler', fx: 0.24, fy: 0.72, dir: [-1, -1], spd: 9 }] },
  { name: 'High Rail', art: 121, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 34,
    walls: [[13, 8, 2, 26, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 13 }] },
  { name: 'Late Lamp', art: 122, target: 80, can: '#B6FF3C', fuse: true, prizes: true, guard: 34,
    walls: [[7, 2, 2, 13, 'drain', null, 'speed'],
            [31, 41, 2, 13, 'drain', null, 'speed'],
            [7, 41, 2, 13, 'drain', null, 'spare'],
            [31, 2, 2, 13, 'drain', null, 'speed'],
            [17, 25, 6, 6, 'ac', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }],
    pickups: [{ fx: 0.50, fy: 0.63, kind: 'patch' }] },
  { name: 'Low Watch', art: 123, target: 81, can: '#4D7CFF', fuse: true, prizes: true, guard: 34,
    walls: [[7, 2, 2, 13, 'drain', null, 'roller'],
            [31, 41, 2, 13, 'drain', null, 'spare'],
            [7, 41, 2, 13, 'drain', null, 'smoke'],
            [31, 2, 2, 13, 'drain', null, 'roller'],
            [17, 25, 6, 6, 'ac', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [1, 1], spd: 9 },
           { t: 'hauler', fx: 0.5, fy: 0.8, dir: [1, 1], spd: 9 }] },
  { name: 'Early Cinder', art: 124, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 34,
    walls: [[7, 2, 2, 17, 'drain', null, 'roller'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'wasp', fx: 0.5, fy: 0.8, dir: [1, -1], spd: 20 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.42, spd: 11, width: 1.6 }] },
  { name: 'Copper Ash', art: 125, target: 81, can: '#00EAFF', fuse: true, prizes: true, guard: 34,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare'],
            [17, 11, 6, 5, 'window', null, 'clear', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.37, spd: 12, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.32, kind: 'roller' }] },
  { name: 'Near Round', art: 126, target: 82, can: '#9D5CFF', shape: 'circle', fuse: true, prizes: true, guard: 33,
    walls: [[8, 6, 2, 15, 'drain', null, 'patch'],
            [30, 6, 2, 15, 'drain', null, 'roller'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'wasp', fx: 0.8, fy: 0.5, dir: [1, 1], spd: 20 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.6599999999999999, spd: 11, width: 1.6 }] },
  { name: 'Grey Ladder', art: 127, target: 79, can: '#B6FF3C', fuse: true, prizes: true, guard: 33,
    walls: [[2, 11, 9, 3, 'pipe', null, 'clear'],
            [29, 21, 9, 3, 'pipe', null, 'clear'],
            [2, 33, 9, 3, 'pipe', null, 'clear'],
            [29, 43, 9, 3, 'pipe', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 13 }] },
  { name: 'Gold Run', art: 128, target: 81, can: '#4D7CFF', shape: 'arch', fuse: true, prizes: true, guard: 33,
    walls: [[8, 10, 2, 15, 'drain', null, 'clear'],
            [14, 28, 2, 15, 'drain', null, 'spare'],
            [25, 12, 2, 15, 'drain', null, 'smoke'],
            [31, 30, 2, 15, 'drain', null, 'clear']],
    crew: [{ t: 'wasp', fx: 0.3, fy: 0.24, dir: [1, -1], spd: 20 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.42, spd: 11, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.40, kind: 'spare' }] },
  { name: 'Grey Lot', art: 129, target: 79, can: '#00FFA3', shape: 'cross', fuse: true, prizes: true, guard: 33,
    walls: [[13, 8, 2, 26, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 13 },
           { t: 'light', t0: 0.56, spd: 11, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.49, kind: 'spare' }] },
  { name: 'Dry Rise', art: 130, target: 80, can: '#00EAFF', fuse: true, prizes: true, guard: 33,
    walls: [[17, 13, 5, 6, 'ac', null, 'clear'],
            [18, 37, 5, 6, 'ac', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'right', at: 0.35, spd: 13 }] },
  { name: 'Low Stair', art: 131, target: 82, can: '#9D5CFF', fuse: true, guard: 33,
    crew: [{ t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Black Pipe', art: 132, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 33,
    walls: [[17, 25, 6, 6, 'ac', null, 'clear'],
            [17, 11, 6, 5, 'window', null, 'smoke', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Flat Signal', art: 133, target: 81, can: '#4D7CFF', fuse: true, prizes: true, guard: 33,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare'],
            [17, 11, 6, 5, 'window', null, 'patch', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 13 }] },
  { name: 'New Shed', art: 134, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 33,
    walls: [[13, 8, 2, 26, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 13 },
           { t: 'light', t0: 0.64, spd: 11, width: 1.6 }] },
  { name: 'Brick Lantern', art: 135, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 33,
    walls: [[12, 17, 5, 6, 'window', null, 'clear'],
            [23, 17, 5, 6, 'window', null, 'smoke'],
            [12, 33, 5, 6, 'window', null, 'speed'],
            [23, 33, 5, 6, 'window', null, 'clear']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.18, dir: [1, 1], spd: 9 },
           { t: 'wasp', fx: 0.5, fy: 0.46, dir: [1, -1], spd: 20 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.31, kind: 'clear' }] },
  { name: 'Flat Vent', art: 136, target: 79, can: '#9D5CFF', shape: 'arch', fuse: true, prizes: true, guard: 33,
    walls: [[8, 2, 2, 16, 'drain', null, 'clear'],
            [2, 44, 10, 3, 'scaffold', 53]],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 9 },
           { t: 'wasp', fx: 0.3, fy: 0.24, dir: [-1, 1], spd: 20 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.59, kind: 'speed' }] },
  { name: 'Red Bend', art: 137, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 33,
    walls: [[2, 11, 9, 3, 'pipe', null, 'patch'],
            [29, 21, 9, 3, 'pipe', null, 'speed'],
            [2, 33, 9, 3, 'pipe', null, 'roller'],
            [29, 43, 9, 3, 'pipe', null, 'patch']],
    crew: [{ t: 'wasp', fx: 0.3, fy: 0.24, dir: [-1, 1], spd: 20 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 },
           { t: 'light', t0: 0.54, spd: 11, width: 1.6 }] },
  { name: 'Soft Signal', art: 138, target: 82, can: '#4D7CFF', shape: 'circle', fuse: true, prizes: true, guard: 32,
    walls: [[9, 16, 7, 9, 'window', null, 'clear'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 13 },
           { t: 'light', t0: 0.69, spd: 11, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.61, kind: 'spare' }] },
  { name: 'Low Corner', art: 139, target: 82, can: '#00FFA3', fuse: true, prizes: true, guard: 32,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'top', at: 0.35, spd: 13 }] },
  { name: 'Grey Line', art: 140, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 32,
    walls: [[12, 17, 5, 6, 'window', null, 'speed'],
            [23, 17, 5, 6, 'window', null, 'clear'],
            [12, 33, 5, 6, 'window', null, 'speed'],
            [23, 33, 5, 6, 'window', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'bottom', at: 0.35, spd: 13 }] },
  { name: 'New Block', art: 141, target: 81, can: '#9D5CFF', fuse: true, prizes: true, guard: 32,
    walls: [[12, 17, 5, 6, 'window', null, 'speed'],
            [23, 17, 5, 6, 'window', null, 'smoke'],
            [12, 33, 5, 6, 'window', null, 'speed'],
            [23, 33, 5, 6, 'window', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 }] },
  { name: 'White Lane', art: 142, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 32,
    walls: [[17, 25, 6, 6, 'ac', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 }] },
  { name: 'Early Shed', art: 143, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 32,
    walls: [[2, 11, 9, 3, 'pipe', null, 'patch'],
            [29, 21, 9, 3, 'pipe', null, 'clear'],
            [2, 33, 9, 3, 'pipe', null, 'spare'],
            [29, 43, 9, 3, 'pipe', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.66, kind: 'spare' }] },
  { name: 'Green Trace', art: 144, target: 82, can: '#00FFA3', shape: 'arch', fuse: true, prizes: true, guard: 32,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'smoke'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Near Corner', art: 145, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 32,
    walls: [[17, 13, 5, 6, 'ac', null, 'roller'],
            [18, 37, 5, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Low Court', art: 146, target: 81, can: '#9D5CFF', fuse: true, guard: 32,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 13 },
           { t: 'light', t0: 0.69, spd: 11, width: 1.5 }] },
  { name: 'Cold Sill', art: 147, target: 81, can: '#B6FF3C', fuse: true, prizes: true, guard: 32,
    walls: [[9, 16, 7, 9, 'window', null, 'speed'],
            [24, 31, 7, 9, 'window', null, 'roller']],
    crew: [{ t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 13 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 14 }] },
  { name: 'Low Joint', art: 148, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 32,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 14 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 13 },
           { t: 'light', t0: 0.43, spd: 11, width: 1.5 }] },
  /* 450  Chapter 9's warden, tier 9. */
  { name: 'Grey Ember', art: 149, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 31, bossTier: 9,
    walls: [[7, 2, 2, 15, 'drain', null, 'patch'],
            [31, 39, 2, 15, 'drain', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12, boss: true },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.35, spd: 14 }] },

  /* ════ CHAPTER 10 · WARDENS · 451–500 ════
     One body you cannot fence in. Squeeze it instead.
     Boards between arrivals are practice: they reach only for rules already taught. */
  { name: 'First Floor', art: 0, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 27,
    walls: [[13, 21, 5, 6, 'window', null, 'clear', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'clear', [2.4, 2.8]]],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [-1, 1], spd: 10 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 14 }],
    pickups: [{ fx: 0.50, fy: 0.37, kind: 'roller' }] },
  { name: 'First Ladder', art: 1, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 27,
    walls: [[8, 10, 2, 15, 'drain', null, 'spare'],
            [14, 28, 2, 15, 'drain', null, 'clear'],
            [25, 12, 2, 15, 'drain', null, 'speed'],
            [31, 30, 2, 15, 'drain', null, 'spare']],
    crew: [{ t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'Flat Ramp', art: 2, target: 81, can: '#B6FF3C', fuse: true, prizes: true, guard: 27,
    walls: [[9, 14, 2, 13, 'drain', null, 'spare', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'clear', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'smoke', [3.8, 2.4]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'Low Front', art: 3, target: 81, can: '#4D7CFF', fuse: true, prizes: true, guard: 27,
    walls: [[8, 2, 2, 16, 'drain', null, 'spare'],
            [2, 44, 10, 3, 'scaffold', 53]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Iron Reach', art: 4, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 27,
    walls: [[13, 21, 5, 6, 'window', null, 'smoke', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'spare', [2.4, 2.8]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'High Beacon', art: 5, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 27,
    walls: [[8, 2, 2, 16, 'drain', null, 'roller'],
            [2, 44, 10, 3, 'scaffold', 51]],
    crew: [{ t: 'hauler', fx: 0.2, fy: 0.5, dir: [1, 1], spd: 10 },
           { t: 'hauler', fx: 0.7, fy: 0.7, dir: [1, 1], spd: 10 }] },
  { name: 'Dead Mark', art: 6, target: 81, can: '#9D5CFF', fuse: true, prizes: true, guard: 27,
    walls: [[7, 2, 2, 17, 'drain', null, 'spare'],
            [31, 37, 2, 17, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'dog', edge: 'bottom', at: 0.4, spd: 14 },
           { t: 'light', t0: 0.43, spd: 12, width: 1.5 }] },
  { name: 'Grey Bay', art: 7, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 27,
    walls: [[8, 10, 2, 15, 'drain', null, 'patch'],
            [14, 28, 2, 15, 'drain', null, 'speed'],
            [25, 12, 2, 15, 'drain', null, 'patch'],
            [31, 30, 2, 15, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 14 },
           { t: 'light', t0: 0.56, spd: 12, width: 1.5 }],
    pickups: [{ fx: 0.50, fy: 0.38, kind: 'smoke' }] },
  { name: 'Thin Vent', art: 8, target: 82, can: '#4D7CFF', shape: 'arch', fuse: true, prizes: true, guard: 27,
    walls: [[8, 2, 2, 16, 'drain', null, 'patch'],
            [2, 44, 10, 3, 'scaffold', 59]],
    crew: [{ t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'Copper Drift', art: 9, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 27,
    walls: [[13, 8, 2, 26, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.28, spd: 12, width: 1.6 }] },
  { name: 'Flat Shift', art: 10, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 26,
    walls: [[8, 2, 2, 16, 'drain', null, 'clear'],
            [2, 44, 10, 3, 'scaffold', 59]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 14 }] },
  { name: 'Slow Trace', art: 11, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 26,
    walls: [[9, 16, 7, 9, 'window', null, 'roller'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.52, spd: 12, width: 1.6 }] },
  { name: 'Old Signal', art: 12, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 26,
    walls: [[17, 25, 6, 6, 'ac', null, 'speed'],
            [17, 11, 6, 5, 'window', null, 'clear', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 14 }] },
  { name: 'Low Fall', art: 13, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 26,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 14 }] },
  { name: 'Dry Round', art: 14, target: 82, can: '#00FFA3', fuse: true, prizes: true, guard: 26,
    walls: [[17, 13, 5, 6, 'ac', null, 'smoke'],
            [18, 37, 5, 6, 'ac', null, 'spare']],
    crew: [{ t: 'hauler', fx: 0.2, fy: 0.5, dir: [-1, -1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'Wide Crack', art: 15, target: 82, can: '#00EAFF', shape: 'circle', fuse: true, prizes: true, guard: 26,
    walls: [[7, 2, 2, 17, 'drain', null, 'clear'],
            [31, 37, 2, 17, 'drain', null, 'speed']],
    crew: [{ t: 'wasp', fx: 0.7, fy: 0.7, dir: [-1, 1], spd: 21 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'light', t0: 0.54, spd: 12, width: 1.6 }] },
  { name: 'Loud Back', art: 16, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 26,
    walls: [[17, 25, 6, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.64, spd: 12, width: 1.6 }] },
  { name: 'Iron Block', art: 17, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 26,
    walls: [[17, 13, 5, 6, 'ac', null, 'patch'],
            [18, 37, 5, 6, 'ac', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 14 }] },
  { name: 'Black Beacon', art: 18, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 26,
    walls: [[17, 13, 5, 6, 'ac', null, 'patch'],
            [18, 37, 5, 6, 'ac', null, 'speed']],
    crew: [{ t: 'hauler', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 10 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }],
    pickups: [{ fx: 0.50, fy: 0.62, kind: 'roller' }] },
  { name: 'Deep Block', art: 19, target: 82, can: '#00FFA3', fuse: true, prizes: true, guard: 26,
    walls: [[9, 16, 7, 9, 'window', null, 'clear'],
            [24, 31, 7, 9, 'window', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.58, kind: 'smoke' }] },
  { name: 'First Ledge', art: 20, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 26,
    walls: [[13, 8, 2, 26, 'drain', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'light', t0: 0.37, spd: 13, width: 1.6 }] },
  { name: 'Iron Sill', art: 21, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 25,
    walls: [[17, 13, 5, 6, 'ac', null, 'speed'],
            [18, 37, 5, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.28, spd: 12, width: 1.6 }] },
  { name: 'Soft Mark', art: 22, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 25,
    walls: [[7, 2, 2, 17, 'drain', null, 'patch'],
            [31, 37, 2, 17, 'drain', null, 'speed']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.8, dir: [-1, -1], spd: 10 },
           { t: 'hauler', fx: 0.3, fy: 0.24, dir: [-1, -1], spd: 10 }] },
  { name: 'Copper Break', art: 23, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 25,
    walls: [[8, 2, 2, 16, 'drain', null, 'speed'],
            [2, 44, 10, 3, 'scaffold', 69]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'light', t0: 0.73, spd: 13, width: 1.6 }] },
  { name: 'Low Pipe', art: 24, target: 82, can: '#00FFA3', fuse: true, prizes: true, guard: 25,
    walls: [[17, 25, 6, 6, 'ac', null, 'spare'],
            [17, 11, 6, 5, 'window', null, 'spare', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.64, spd: 12, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.50, kind: 'clear' }] },
  { name: 'Cold Store', art: 25, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 25,
    walls: [[2, 11, 9, 3, 'pipe', null, 'smoke'],
            [29, 21, 9, 3, 'pipe', null, 'patch'],
            [2, 33, 9, 3, 'pipe', null, 'roller'],
            [29, 43, 9, 3, 'pipe', null, 'smoke']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 10 },
           { t: 'wasp', fx: 0.76, fy: 0.26, dir: [1, -1], spd: 21 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Black Crack', art: 26, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 25,
    walls: [[9, 14, 2, 13, 'drain', null, 'patch', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'speed', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'clear', [3.8, 2.4]]],
    crew: [{ t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'Black Lamp', art: 27, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 25,
    walls: [[8, 2, 2, 16, 'drain', null, 'smoke'],
            [2, 44, 10, 3, 'scaffold', 60]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 14 },
           { t: 'light', t0: 0.56, spd: 12, width: 1.5 }] },
  { name: 'Soft Face', art: 28, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 25,
    walls: [[12, 17, 5, 6, 'window', null, 'smoke'],
            [23, 17, 5, 6, 'window', null, 'spare'],
            [12, 33, 5, 6, 'window', null, 'patch'],
            [23, 33, 5, 6, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'dog', edge: 'right', at: 0.4, spd: 14 },
           { t: 'light', t0: 0.69, spd: 12, width: 1.5 }] },
  { name: 'Black Gate', art: 29, target: 82, can: '#00FFA3', shape: 'ell', fuse: true, prizes: true, guard: 25,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'Soft Side', art: 30, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 25,
    walls: [[8, 6, 2, 15, 'drain', null, 'speed'],
            [30, 6, 2, 15, 'drain', null, 'patch'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'hauler', fx: 0.5, fy: 0.18, dir: [-1, -1], spd: 10 },
           { t: 'wasp', fx: 0.5, fy: 0.46, dir: [-1, 1], spd: 21 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 }] },
  { name: 'Slow Wall', art: 31, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 25,
    walls: [[13, 8, 2, 26, 'drain', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.52, spd: 12, width: 1.6 }] },
  { name: 'Dry Duct', art: 32, target: 82, can: '#B6FF3C', shape: 'arch', fuse: true, prizes: true, guard: 25,
    walls: [[13, 21, 5, 6, 'window', null, 'clear', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'speed', [2.4, 2.8]]],
    crew: [{ t: 'dog', edge: 'right', at: 0.5, spd: 15 }],
    pickups: [{ fx: 0.50, fy: 0.50, kind: 'roller' }] },
  { name: 'Slow Side', art: 33, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 24,
    walls: [[13, 21, 5, 6, 'window', null, 'clear', [3.6, 2.6]],
            [23, 35, 5, 6, 'window', null, 'speed', [2.4, 2.8]]],
    crew: [{ t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'White Bend', art: 34, target: 81, can: '#00FFA3', fuse: true, prizes: true, guard: 24,
    walls: [[17, 13, 5, 6, 'ac', null, 'spare'],
            [18, 37, 5, 6, 'ac', null, 'speed']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.72, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 }],
    pickups: [{ fx: 0.50, fy: 0.66, kind: 'speed' }] },
  { name: 'Green Pass', art: 35, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 24,
    walls: [[2, 11, 9, 3, 'pipe', null, 'smoke'],
            [29, 21, 9, 3, 'pipe', null, 'spare'],
            [2, 33, 9, 3, 'pipe', null, 'patch'],
            [29, 43, 9, 3, 'pipe', null, 'smoke']],
    crew: [{ t: 'wasp', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 21 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'light', t0: 0.54, spd: 12, width: 1.6 }] },
  { name: 'Iron Hold', art: 36, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 24,
    walls: [[13, 8, 2, 26, 'drain', null, 'roller']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.64, spd: 12, width: 1.6 }] },
  { name: 'Late Rail', art: 37, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 24,
    walls: [[7, 2, 2, 13, 'drain', null, 'clear'],
            [31, 41, 2, 13, 'drain', null, 'clear'],
            [7, 41, 2, 13, 'drain', null, 'roller'],
            [31, 2, 2, 13, 'drain', null, 'clear'],
            [17, 25, 6, 6, 'ac', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 14 }] },
  { name: 'Grey Seam', art: 38, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 24,
    walls: [[12, 17, 5, 6, 'window', null, 'clear'],
            [23, 17, 5, 6, 'window', null, 'clear'],
            [12, 33, 5, 6, 'window', null, 'clear'],
            [23, 33, 5, 6, 'window', null, 'clear']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'bottom', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.4, spd: 12, width: 1.6 }] },
  { name: 'Gold Hold', art: 39, target: 82, can: '#00FFA3', fuse: true, guard: 24,
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.52, spd: 12, width: 1.6 }],
    pickups: [{ fx: 0.50, fy: 0.44, kind: 'spare' }] },
  { name: 'Cold Ember', art: 40, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 24,
    walls: [[8, 6, 2, 15, 'drain', null, 'roller'],
            [30, 6, 2, 15, 'drain', null, 'smoke'],
            [2, 30, 12, 3, 'scaffold']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  { name: 'Near Face', art: 41, target: 82, can: '#9D5CFF', fuse: true, prizes: true, guard: 24,
    walls: [[13, 8, 2, 26, 'drain', null, 'smoke']],
    crew: [{ t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }] },
  { name: 'New Span', art: 42, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 24,
    walls: [[2, 11, 9, 3, 'pipe', null, 'smoke'],
            [29, 21, 9, 3, 'pipe', null, 'speed'],
            [2, 33, 9, 3, 'pipe', null, 'roller'],
            [29, 43, 9, 3, 'pipe', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'light', t0: 0.61, spd: 13, width: 1.6 }] },
  { name: 'Far Gate', art: 43, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 24,
    walls: [[12, 17, 5, 6, 'window', null, 'smoke'],
            [23, 17, 5, 6, 'window', null, 'speed'],
            [12, 33, 5, 6, 'window', null, 'speed'],
            [23, 33, 5, 6, 'window', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'light', t0: 0.73, spd: 13, width: 1.6 }] },
  { name: 'Brick Arch', art: 44, target: 82, can: '#00FFA3', fuse: true, prizes: true, guard: 23,
    walls: [[8, 10, 2, 15, 'drain', null, 'patch'],
            [14, 28, 2, 15, 'drain', null, 'spare'],
            [25, 12, 2, 15, 'drain', null, 'speed'],
            [31, 30, 2, 15, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 },
           { t: 'dog', edge: 'right', at: 0.5, spd: 14 },
           { t: 'light', t0: 0.64, spd: 12, width: 1.6 }] },
  { name: 'Grey Turn', art: 45, target: 82, can: '#00EAFF', fuse: true, prizes: true, guard: 23,
    walls: [[9, 14, 2, 13, 'drain', null, 'roller', [3.2, 2.2]],
            [19, 26, 2, 13, 'drain', null, 'spare', [2.6, 3]],
            [29, 18, 2, 13, 'drain', null, 'clear', [3.8, 2.4]]],
    crew: [{ t: 'tack', fx: 0.34, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'dog', edge: 'top', at: 0.5, spd: 14 },
           { t: 'drone', fx: 0.7, fy: 0.7, dir: [-1, -1], spd: 15 }],
    pickups: [{ fx: 0.50, fy: 0.32, kind: 'smoke' }] },
  { name: 'Late Signal', art: 46, target: 82, can: '#9D5CFF', shape: 'arch', fuse: true, prizes: true, guard: 23,
    walls: [[7, 2, 2, 13, 'drain', null, 'patch'],
            [31, 41, 2, 13, 'drain', null, 'smoke'],
            [7, 41, 2, 13, 'drain', null, 'speed'],
            [31, 2, 2, 13, 'drain', null, 'patch'],
            [17, 25, 6, 6, 'ac', null, 'smoke']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.66, fy: 0.36, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.34, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 }] },
  { name: 'Copper Landing', art: 47, target: 82, can: '#B6FF3C', fuse: true, prizes: true, guard: 23,
    walls: [[17, 25, 6, 6, 'ac', null, 'smoke'],
            [17, 11, 6, 5, 'window', null, 'roller', [2.8, 2.6]]],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'dog', edge: 'left', at: 0.4, spd: 14 },
           { t: 'light', t0: 0.56, spd: 12, width: 1.5 }] },
  { name: 'Slow Front', art: 48, target: 82, can: '#4D7CFF', fuse: true, prizes: true, guard: 23,
    walls: [[9, 16, 7, 9, 'window', null, 'spare'],
            [24, 31, 7, 9, 'window', null, 'spare']],
    crew: [{ t: 'drone', fx: 0.3, fy: 0.24, dir: [1, 1], spd: 15 },
           { t: 'tack', fx: 0.66, fy: 0.66, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.28, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.5, fy: 0.72, dir: [1, 1], spd: 0 },
           { t: 'tack', fx: 0.28, fy: 0.5, dir: [1, 1], spd: 0 }] },
  /* 500  Chapter 10's warden, tier 10. */
  { name: 'Deep Ladder', art: 49, target: 82, can: '#00FFA3', fuse: true, prizes: true, guard: 23, bossTier: 10,
    walls: [[7, 2, 2, 15, 'drain', null, 'clear'],
            [31, 39, 2, 15, 'drain', null, 'patch']],
    crew: [{ t: 'drone', fx: 0.5, fy: 0.46, dir: [1, 1], spd: 12, boss: true },
           { t: 'drone', fx: 0.24, fy: 0.72, dir: [1, -1], spd: 15 },
           { t: 'drone', fx: 0.76, fy: 0.26, dir: [-1, 1], spd: 15 },
           { t: 'light', t0: 0.3, spd: 12, width: 1.6 }] },
];

/* ------------------------------------------------------------------ telemetry */
/* Not one event fired in this game, which means nothing above could ever be tuned: the ad
   cadence, the mark thresholds, the can prices and the five rewarded placements are all
   opinions until something counts them. This is the whole schema, in one place, behind one
   seam — so wiring a real backend later is one function and not an archaeology project.

   Named in snake_case with a stable parameter set per event, because a name that drifts is a
   dashboard that lies. Params are kept small and non-identifying on purpose. */
const EV_MAX = 300;
const evLog = [];
/* THE NATIVE BRIDGE. One object, installed by the Capacitor shell before the bundle runs, and
   absent everywhere else. Every call below is optional: if the bridge is missing -- the web
   build, the published artifact, a browser -- the game keeps the behaviour it already had, which
   is why the standalone page still works with no ad network and no store behind it.

   The shape is deliberately small. A bridge with one method per feature is a bridge that has to
   be re-agreed every time a feature moves; these six are the only things the game genuinely
   cannot do for itself. */
const native = () => (typeof window !== 'undefined' ? window.FoilCutNative : null) || null;
const nativeReady = () => { const n = native(); return !!(n && n.ready); };

function track(name, params) {
  const e = { name, ...(params || {}), t: Date.now() };
  evLog.push(e);
  if (evLog.length > EV_MAX) evLog.shift();
  if (typeof window !== 'undefined') window.__FOILEV = evLog;
/* The native shell fetches Remote Config against THIS table, not against whatever the console
   happens to hold -- so a key added here but not yet added to the template falls back to the
   shipped default instead of silently never arriving. */
if (typeof window !== 'undefined') window.__FOILCUT_DEFAULTS = DEFAULT_CONFIG;
  // The host app already keeps a local event store with a backend TODO on it. Forward the
  // three it understands rather than inventing a second store beside it.
  // The native shell forwards to Firebase Analytics, which is the only path that reaches
  // BigQuery. It is wrapped with everything else below: telemetry must never break a game.
  try { const n = native(); if (n && n.track) n.track(name, params || {}); } catch { /* never */ }
  try {
    if (name === 'screen_view') analytics.screenView('foil-cut:' + params.screen);
    else if (name === 'level_start') analytics.gameStart('foil-cut', '1p', params.level);
    else if (name === 'level_end') {
      analytics.gameEnd('foil-cut', '1p', params.result, Math.round(params.secs || 0), params.level);
    }
  } catch { /* telemetry must never be the thing that breaks a game */ }
  return e;
}

/* THE BRIEFS. Every rule in this game arrived with a level comment saying exactly what it was
   for — and none of that ever reached a player. A mechanic that turns up mid-board and teaches
   itself by killing you is not elegant, it is a bug report waiting to be written. So the
   teaching ladder that was only ever in the source is now IN THE PRODUCT: the first time a
   board carries something new, it says so before the first cut, names it, and says what to do
   about it. Keyed by level index, shown once, and re-readable from Settings for the player who
   tapped through it on a bus. An array where one board honestly brings two things. */
const BRIEFS = {
  2: [{ id: 'blot', title: 'THE DRONE', glyph: 'drone',
    what: 'It drifts across the foil and it eats an open cut.',
    act: 'Touch your line and a spark runs down it toward you. Reach ground you already hold before the spark does and you pay nothing.' }],
  5: [{ id: 'cost', title: 'IT COSTS NOW', glyph: 'heart',
    what: 'Until now a spark only rewound your line. From here it takes a heart.',
    act: 'Three hearts, and no way to earn one back mid-board except a spare can.' }],
  9: [{ id: 'fixture', title: 'FIXTURES', glyph: 'pipe',
    what: 'Bolted to the wall. Nothing passes through one — you least of all.',
    act: 'You cannot end a line on it either. Draw around it.' }],
  13: [{ id: 'fuse', title: 'THE FUSE', glyph: 'fuse',
    what: 'Stop with a line open and it lights at the far end and burns toward you.',
    act: 'Any movement puts it out. Standing still is the only way to lose to it.' }],
  17: [{ id: 'marker', title: 'THE MARKED ONE', glyph: 'marker',
    what: 'One blot wears a red bracket. It decides which side of a closed cut is still the wild — everything else becomes yours.',
    act: 'Fence any other blot inside what you claim and it is gone for the rest of the sector.' }],
  22: [{ id: 'spare', title: 'SPARE CELL', glyph: 'spare',
    what: 'One more heart. At full hearts it becomes a shield instead, which eats the next hit.',
    act: 'Walk over it, or fence it in from a safe distance.' }],
  27: [{ id: 'island', title: 'ISLANDS', glyph: 'window',
    what: 'A fixture with open ground all the way round it.',
    act: 'You cannot touch it, so the only thing you can do with an island is draw all the way around it.' }],
  33: [{ id: 'smoke', title: 'EMP', glyph: 'smoke',
    what: 'Every body on the board stops dead for three and a half seconds. So does the cover timer.',
    act: 'Spend it on the cut you could not otherwise make, not on the one you were already winning.' }],
  40: [{ id: 'ac', title: 'AC UNIT', glyph: 'ac',
    what: 'Its draft blows out a spark that is running down your line.',
    act: 'The one fixture you run toward instead of around.' }],
  44: [{ id: 'dog', title: 'THE DOG', glyph: 'dog',
    what: 'It runs on ground you already hold and bites your line where it leaves that ground. No spark, no race -- a bite is a heart.',
    act: 'It stiffens and barks before it sprints. Start your cut far from it, or move before it finishes the bark.' }],
  59: [{ id: 'prize', title: 'FENCE IT IN', glyph: 'prize',
    what: 'A fixture is a target, not only a wall. A dashed gift-coloured fence means it is worth taking.',
    act: 'Close a shape all the way around one and it bursts, pays a power-up, and hands you the picture underneath.' }],
  70: [{ id: 'light', title: 'SEARCHLIGHT', glyph: 'light',
    what: 'A beam sweeping the wall. It catches you, never the ground you hold.',
    act: 'Outrun it sideways, or stand in a fixture\u2019s shadow. Glass throws none.' }],
  83: [{ id: 'roller', title: 'AUTOROUTE', glyph: 'roller',
    what: 'Runs your open line home for you.',
    act: 'It takes the shortest open route back to ground you hold and seals there.' }],
  97: [{ id: 'timed', title: 'IT ARRIVES', glyph: 'timed',
    what: 'Some fixtures are not on the board yet. They land partway through.',
    act: 'A dashed amber outline is a warning. Take that ground before it lands and it cannot.' }],
  113: [{ id: 'shape', title: 'SHAPED GROUND', glyph: 'shape',
    what: 'The wall stops being a rectangle. Nothing else changes.',
    act: 'Same rules, new edges. A curve has no corner to run into, and no straight run home.' }],
  131: [{ id: 'split', title: 'SPLIT THEM', glyph: 'split',
    what: 'Two blots wear the bracket on this board, not one.',
    act: 'Put one in each room and the sector is finished, whatever the bar says.' }],
  /* The tail's chapters each open with one new thing, so "no new rules after forty-two" stops
     being true in the only way that helps: the arrangements stay the point, and each chapter
     still has a reason to be itself. */
  200: [{ id: 'hauler', title: 'THE HAULER', glyph: 'hauler',
    what: 'Big and slow, and it takes up room rather than chasing you. The dashed circle is the space it actually occupies.',
    act: 'You cannot slip past one in a narrow gap. A corridor with a hauler in it is simply not a route today.' }],
  230: [{ id: 'tack', title: 'TACKS', glyph: 'tack',
    what: 'It does not move. Ever. It is a fixed point your line may not come near.',
    act: 'The first thing here you plan around before you start instead of reacting to. Route wide.' }],
  264: [{ id: 'speed', title: 'OVERCLOCK', glyph: 'speed',
    what: 'You cut half again as fast, for the rest of the sector.',
    act: 'Long lines stop being a bet. Spend it on the cut you have been putting off.' }],
  303: [{ id: 'wasp', title: 'WASPS', glyph: 'wasp',
    what: 'Small, fast, and it re-aims about once a second, so nothing about it can be read more than a second ahead.',
    act: 'Exactly the length of line it punishes. Short cuts, often.' }],
  347: [{ id: 'clear', title: 'PURGE', glyph: 'clear',
    what: 'Every blot on the board at once \u2014 except the marked one, which can never be removed.',
    act: 'Worth saving for a board that has become unreadable rather than one you were already winning.' }],
  174: [{ id: 'phase', title: 'IT BLINKS', glyph: 'phase',
    what: 'Some fixtures are not always there. This one comes and goes on its own clock.',
    act: 'A faint ghost shows where it will land. You can only fence it in while it is standing.' }],
  49: [{ id: 'boss', title: 'THE WARDEN', glyph: 'boss',
    what: 'One body, large, and it is the one that decides which side of your cut is still the wild. It cannot be fenced in \u2014 only squeezed. It shoots, and a shot on your open line lights a spark.',
    act: 'Take its room away and it SHRINKS, until a gap that held it stops holding it. The tighter the cage you leave it in, the more the sector pays.' }],
  99: [{ id: 'spike', title: 'THE SPIKE', glyph: 'prize',
    what: 'On a warden board one block is lit red. It holds a spike, and a spike kills the warden outright.',
    act: 'Fence that block and the sector ends on the spot \u2014 however much of it you had taken. It sits out at the edge, so the cut that reaches it is a long one with a warden loose behind you.' }],
  151: [{ id: 'cover', title: 'THE COVER', glyph: 'cover',
    what: 'The ring around you drains for the whole sector. At zero, ground you hold is as deadly as an open cut.',
    act: 'Tape rolls fill it back up. Smoke pauses it. Dithering is what spends it.' }],
};
/* THE BRIEF GLYPHS, as markup rather than as a component: the vanilla page needs the same
   seventeen drawings and a hand-ported copy would drift on the first edit. Each reads at 42px
   and carries the board's own colour grammar — teeth is a threat, clock is a countdown, gift
   is a reward, steel is a fixture. */
function glyphSVG(id, size) {
  const T = '#ff5a3c', K = '#ffd166', G = '#bef0ff', P = '#F2EFE6';
  const arc = (cx, cy, r, a0, a1) => {
    const x0 = (cx + Math.cos(a0) * r).toFixed(1), y0 = (cy + Math.sin(a0) * r).toFixed(1);
    const x1 = (cx + Math.cos(a1) * r).toFixed(1), y1 = (cy + Math.sin(a1) * r).toFixed(1);
    return `M${x0} ${y0} A${r} ${r} 0 0 1 ${x1} ${y1}`;
  };
  const rotors = [[15, 15], [33, 15], [15, 33], [33, 33]]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6.4" fill="none" stroke="#8b93a6" stroke-width="2" opacity=".9"/>`).join('');
  const drone = `${rotors}<rect x="17" y="17" width="14" height="14" rx="4.5" fill="#1b1d24" stroke="${T}" stroke-width="2"/>`
    + `<circle cx="24" cy="24" r="3" fill="${T}"/>`;
  const pipe = (x) => `<rect x="${x}" y="7" width="18" height="34" rx="2.5" fill="#3a3f4d" stroke="#14171f" stroke-width="1.5"/>`
    + `<rect x="${x + 4}" y="7" width="5" height="34" fill="#8b93a6" opacity=".8"/>`
    + [14, 24, 34].map((y) => `<rect x="${x - 2}" y="${y}" width="22" height="3.4" fill="#0e1016"/>`).join('');
  const body = {
    drone,
    marker: [0, 1, 2, 3].map((q) => `<path d="${arc(24, 24, 21, q * Math.PI / 2 + 0.34, q * Math.PI / 2 + 0.96)}" fill="none" stroke="${T}" stroke-width="3" stroke-linecap="round"/>`).join('') + drone,
    heart: `<path d="M24,41 C8,29 5,21 9.2,15.2 12.8,10.2 19.6,10.4 24,16.2 28.4,10.4 35.2,10.2 38.8,15.2 43,21 40,29 24,41 z" fill="${T}"/>`,
    pipe: pipe(15),
    prize: `<rect x="8" y="4" width="32" height="40" rx="7" fill="none" stroke="${G}" stroke-width="2.4" stroke-dasharray="5 4"/>` + pipe(15),
    window: `<rect x="8" y="12" width="32" height="24" rx="2" fill="#0b0f18" stroke="#5b6272" stroke-width="2"/>`
      + `<path d="M11 33 L22 15 M24 33 L35 15" stroke="#9fb6d6" stroke-width="3" opacity=".45" stroke-linecap="round"/>`,
    ac: `<rect x="8" y="14" width="24" height="22" rx="2.5" fill="#2b3040" stroke="#14171f" stroke-width="1.5"/>`
      + [19, 24, 29].map((y) => `<rect x="11" y="${y}" width="18" height="2.4" rx="1.2" fill="#6f7789"/>`).join('')
      + [0, 1, 2].map((k) => `<path d="M${34 + k * 4} ${18 + k * 2} a7 7 0 0 1 0 12" fill="none" stroke="${G}" stroke-width="2" stroke-linecap="round" opacity="${(0.9 - k * 0.22).toFixed(2)}"/>`).join(''),
    dog: `<path d="M12 24 q6 -9 14 -9 t10 6 q2 3 -1 5 -5 3 -12 3 -8 0 -11 -5 z" fill="#1b1d24" stroke="${T}" stroke-width="2" stroke-linejoin="round"/>`
      + `<path d="M18 16 l-3 -6 6 3 z M28 15 l1 -7 5 5 z" fill="${T}"/><circle cx="33" cy="22" r="1.8" fill="${T}"/>`
      + `<path d="M12 27 q-5 3 -7 8" stroke="${T}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
    light: `<path d="M17 4 h14 l7 40 h-28 z" fill="${K}" opacity=".20"/>`
      + `<path d="M17 4 h14 l7 40 h-28 z" fill="none" stroke="${K}" stroke-width="2" opacity=".8"/>`
      + `<rect x="17" y="4" width="14" height="5" rx="1.5" fill="${K}"/>`,
    fuse: `<path d="M6 34 h36" stroke="${G}" stroke-width="3.4" stroke-linecap="round" opacity=".55"/>`
      + `<circle cx="14" cy="34" r="6" fill="${T}"/>`
      + `<path d="M14 22 v-5 M8 25 l-4 -3 M20 25 l4 -3" stroke="${K}" stroke-width="2.4" stroke-linecap="round"/>`,
    spare: `<rect x="17" y="12" width="14" height="27" rx="5" fill="${G}" stroke="#0a0c12" stroke-width="2"/>`
      + `<rect x="21" y="7" width="6" height="6" fill="#0a0c12"/>`,
    smoke: `<circle cx="22" cy="30" r="12" fill="${G}" stroke="#0a0c12" stroke-width="2"/>`
      + `<path d="M29 19 q10 -5 6 -12" stroke="${G}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`,
    roller: `<rect x="7" y="14" width="34" height="12" rx="4" fill="${G}" stroke="#0a0c12" stroke-width="2"/>`
      + `<path d="M24 26 v15" stroke="${G}" stroke-width="4" stroke-linecap="round"/>`,
    timed: `<rect x="7" y="13" width="34" height="24" rx="3" fill="none" stroke="${K}" stroke-width="2.6" stroke-dasharray="5 4"/>`
      + `<circle cx="24" cy="25" r="6.5" fill="none" stroke="${K}" stroke-width="2.2"/>`
      + `<path d="M24 21.5 v4 l3 2" stroke="${K}" stroke-width="2.2" fill="none" stroke-linecap="round"/>`,
    shape: `<rect x="6" y="9" width="36" height="30" rx="2" fill="none" stroke="#8b93a6" stroke-width="1.8" stroke-dasharray="4 4" opacity=".55"/>`
      + `<path d="M24 8 L42 24 L24 40 L6 24 z" fill="none" stroke="${P}" stroke-width="2.6" stroke-linejoin="round"/>`,
    split: `<path d="M24 4 v40" stroke="${G}" stroke-width="3" stroke-linecap="round"/>`
      + `<circle cx="13" cy="18" r="6.5" fill="#1b1d24" stroke="${T}" stroke-width="2.4"/>`
      + `<circle cx="35" cy="31" r="6.5" fill="#1b1d24" stroke="${T}" stroke-width="2.4"/>`,
    clear: `<circle cx="24" cy="26" r="13" fill="none" stroke="${G}" stroke-width="2.6"/>`
      + `<path d="M24 13 v-6 M17 9 h14" stroke="${G}" stroke-width="2.6" stroke-linecap="round"/>`
      + `<path d="M17 20 l14 12 M31 20 l-14 12" stroke="${T}" stroke-width="3" stroke-linecap="round"/>`,
    speed: `<path d="M27 5 L13 26 h9 l-3 17 L35 22 h-9 z" fill="${G}" stroke="#0a0c12" stroke-width="2" stroke-linejoin="round"/>`,
    hauler: `<circle cx="24" cy="24" r="20" fill="none" stroke="#8b93a6" stroke-width="2" stroke-dasharray="4 4" opacity=".6"/>`
      + [7, 33].map((x) => `<rect x="${x}" y="11" width="8" height="26" rx="2.5" fill="#12151d" stroke="${T}" stroke-width="2"/>`).join('')
      + [15, 21, 27, 33].map((y) => `<path d="M8 ${y} h6 M34 ${y} h6" stroke="#8b93a6" stroke-width="1.4" opacity=".55"/>`).join('')
      + `<rect x="16" y="7" width="16" height="34" rx="3" fill="#1b1d24" stroke="${T}" stroke-width="2.4"/>`
      + [16, 25, 34].map((y) => `<path d="M19 ${y + 3} L24 ${y - 2} L29 ${y + 3}" fill="none" stroke="${K}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`).join(''),
    wasp: `<path d="M8 8 L18 18" stroke="${T}" stroke-width="2.6" stroke-linecap="round" opacity=".38"/>`
      + `<path d="M26 20 L10 8 L18 22 z M26 28 L10 40 L18 26 z" fill="rgba(190,205,230,0.30)" stroke="rgba(230,240,255,0.7)" stroke-width="1.4" stroke-linejoin="round"/>`
      + `<path d="M43 24 L28 18 L10 20 L10 28 L28 30 z" fill="#1b1d24" stroke="${T}" stroke-width="2.2" stroke-linejoin="round"/>`
      + [14, 19].map((x) => `<rect x="${x}" y="21" width="2.6" height="6" fill="${K}"/>`).join(''),
    tack: `<circle cx="24" cy="24" r="18" fill="${T}" opacity=".15"/>`
      + (() => { let d = ''; for (let q = 0; q < 12; q++) { const a = q * Math.PI / 6, rr = q % 2 ? 4.6 : 12;
        d += (q ? 'L' : 'M') + (24 + Math.cos(a) * rr).toFixed(1) + ' ' + (24 + Math.sin(a) * rr).toFixed(1) + ' '; }
        return `<path d="${d}Z" fill="${T}"/>`; })()
      + `<circle cx="24" cy="24" r="2.8" fill="#0a0c12"/>`,
    phase: `<rect x="6" y="13" width="18" height="22" rx="2.5" fill="#2b3040" stroke="#14171f" stroke-width="1.5"/>`
      + `<rect x="24" y="13" width="18" height="22" rx="2.5" fill="none" stroke="${K}" stroke-width="2" stroke-dasharray="4 4"/>`
      + `<path d="M22 8 q4 -4 8 0" fill="none" stroke="${K}" stroke-width="2" stroke-linecap="round"/>`,
    boss: (() => {
      const hex = (r2) => { let d = ''; for (let q = 0; q < 6; q++) { const a = q * Math.PI / 3;
        d += (q ? 'L' : 'M') + (24 + Math.cos(a) * r2).toFixed(1) + ' ' + (24 + Math.sin(a) * r2).toFixed(1) + ' '; } return d + 'Z'; };
      return `<path d="${hex(21)}" fill="#1b1d24" stroke="${T}" stroke-width="2.8" stroke-linejoin="round"/>`
        + [0, 1, 2, 3, 4, 5].map((q) => { const a = q * Math.PI / 3;
          return `<path d="M${(24 + Math.cos(a) * 9).toFixed(1)} ${(24 + Math.sin(a) * 9).toFixed(1)} L${(24 + Math.cos(a) * 20).toFixed(1)} ${(24 + Math.sin(a) * 20).toFixed(1)}" stroke="#0a0c12" stroke-width="1.8"/>`; }).join('')
        + `<path d="${hex(13)}" fill="none" stroke="#8b93a6" stroke-width="1.3" opacity=".55"/>`
        + `<circle cx="24" cy="24" r="8" fill="#0a0c12" stroke="${T}" stroke-width="2.2"/>`
        + [0, 1, 2, 3, 4, 5].map((q) => { const a = q * Math.PI / 3 + 0.3;
          return `<path d="M24 24 L${(24 + Math.cos(a) * 7.4).toFixed(1)} ${(24 + Math.sin(a) * 7.4).toFixed(1)} L${(24 + Math.cos(a + 0.5) * 7.4).toFixed(1)} ${(24 + Math.sin(a + 0.5) * 7.4).toFixed(1)} Z" fill="${T}"/>`; }).join('')
        + `<circle cx="24" cy="24" r="2.6" fill="#0a0c12"/>`;
    })(),
    cover: `<circle cx="24" cy="24" r="17" fill="none" stroke="rgba(190,240,255,0.18)" stroke-width="4"/>`
      + `<path d="${arc(24, 24, 17, -Math.PI / 2, Math.PI * 0.42)}" fill="none" stroke="${G}" stroke-width="4" stroke-linecap="round"/>`
      + `<circle cx="24" cy="24" r="5" fill="${P}"/>`,
  }[id] || drone;
  return `<svg width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true" style="display:block;flex:none">`
    + `<rect x="0.8" y="0.8" width="46.4" height="46.4" rx="12" fill="rgba(242,239,230,0.05)" stroke="rgba(242,239,230,0.12)" stroke-width="1.2"/>`
    + body + '</svg>';
}

const BRIEF_BY_ID = (() => {
  const m = {};
  Object.keys(BRIEFS).forEach((k) => BRIEFS[k].forEach((b) => { m[b.id] = { ...b, at: +k }; }));
  return m;
})();

/* THE PACKS. No billing is wired into this build, so nothing here can be bought — but the
   SHAPE is the decision that matters and it is the studio's own: one durable that removes the
   interruptions, one starter bundle that is only good value once, and a three-step consumable
   ladder where the middle rung is the one that should sell. */
/* Prices come from the ops table, because a price change must not be a build. The table holds a
   JSON map of SKU -> display string; a malformed or missing entry falls back to the number the
   store listing was written with. */
const PACK_FALLBACK = { starter: '$2.99', noads: '$4.99', cans1: '$1.99', cans2: '$4.99', cans3: '$9.99' };
function packPrice(id) {
  try {
    const m = JSON.parse(cfg('iap_prices_json'));
    const key = { starter: 'starter', noads: 'noads', cans1: 'cells1', cans2: 'cells2', cans3: 'cells3' }[id];
    if (m && typeof m[key] === 'string' && m[key]) return m[key];
  } catch { /* a bad JSON in the table must never blank the store */ }
  return PACK_FALLBACK[id];
}

const PACKS = [
  { id: 'starter', kind: 'bundle', title: 'Starter Kit', price: packPrice('starter'), badge: 'ONE TIME',
    gives: '400 cans, no ads, and three shields', note: 'Everything below, once, at a third of it' },
  { id: 'noads', kind: 'durable', title: 'Remove Ads', price: packPrice('noads'), badge: null,
    gives: 'No banners, no interstitials, ever', note: 'Rewarded stays — it is yours to choose' },
  { id: 'cans1', kind: 'cans', title: '300 Cells', price: packPrice('cans1'), badge: null,
    gives: '300 cans', note: 'Five shields' },
  { id: 'cans2', kind: 'cans', title: '900 Cells', price: packPrice('cans2'), badge: 'BEST VALUE',
    gives: '900 cans', note: '+20% over the small pack' },
  { id: 'cans3', kind: 'cans', title: '2,400 Cells', price: packPrice('cans3'), badge: null,
    gives: '2,400 cans', note: '+60% over the small pack' },
];

/* The campaign has a SHAPE, and a flat list of forty tiles hides it. Each chapter is one
   promise kept for ten to twenty boards, and the level select should say which promise you
   are inside. */
const CHAPTERS = [
  /* Ten chapters of fifty, each closing on a warden. */
  { name: 'The Long Wall', from: 0, to: 49,
    blurb: 'One rectangle, and the first rules learned on it.' },
  { name: 'Shop Floor', from: 50, to: 99,
    blurb: 'Fixtures, cans, and the first thing that runs on your ground.' },
  { name: 'Night Watch', from: 100, to: 149,
    blurb: 'A beam down the wall and a roller to get you home.' },
  { name: 'Shaped Ground', from: 150, to: 199,
    blurb: 'The wall stops being a rectangle. Nothing else changes.' },
  { name: 'The Cover', from: 200, to: 249,
    blurb: 'Painted ground stops being safe on its own.' },
  { name: 'Blinkwork', from: 250, to: 299,
    blurb: 'Half the wall is only there half the time.' },
  { name: 'Heavy Traffic', from: 300, to: 349,
    blurb: 'Bodies that occupy rather than chase, and points you cannot go near.' },
  { name: 'Fast Work', from: 350, to: 399,
    blurb: 'A thinner nozzle, and something quick enough to need it.' },
  { name: 'The Solvent', from: 400, to: 449,
    blurb: 'Everything at once, and one bottle that answers it.' },
  { name: 'Wardens', from: 450, to: 499,
    blurb: 'One body you cannot fence in. Squeeze it instead.' },
];
const chapterOf = (i) => CHAPTERS.findIndex((c) => i >= c.from && i <= c.to);

/* THE MAP. A grid of forty tiles is a spreadsheet; a route is a campaign. The nodes snake down
   a fixed-width column so the geometry is plain pixels — a percentage-positioned path cannot be
   drawn as an SVG without distorting its own dashes — and the walked part of the route is drawn
   solid in the chapter's colour over a dashed ghost of the rest. */
const MAP_W = 304;
const MAP_STEP = 106;
const MAP_R = 33;
const mapPt = (i) => ({ x: MAP_W / 2 + Math.sin(i * 0.85) * 96, y: 40 + i * MAP_STEP });
/* Through the midpoints, so the route bends instead of hinging. */
function mapPath(from, count) {
  if (count <= 0) return '';
  const p = [];
  for (let k = 0; k < count; k++) p.push(mapPt(from + k));
  if (p.length === 1) return `M${p[0].x.toFixed(1)} ${p[0].y.toFixed(1)}`;
  let d = `M${p[0].x.toFixed(1)} ${p[0].y.toFixed(1)}`;
  for (let k = 1; k < p.length; k++) {
    const a = p[k - 1], b = p[k];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    d += ` Q${a.x.toFixed(1)} ${((a.y + my) / 2).toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
    d += ` Q${b.x.toFixed(1)} ${((my + b.y) / 2).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  }
  return d;
}


const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * The SAME shapes as real geometry. The mask above stays cell-based because the mechanics are
 * cell-based, but drawing that mask cell by cell is what made the board look like a 1987
 * bitmap: every curve came out as a staircase. These paths are drawn a HALF CELL PROUD of the
 * mask, so the smooth edge can never cover a cell the player is allowed to paint.
 */
function shapePath(ctx, name, W, H, grow) {
  const g = grow || 0;
  const cx = W / 2, cy = H / 2;
  ctx.beginPath();
  if (name === 'circle' || name === 'donut') {
    ctx.ellipse(cx, cy, W / 2 + g, H / 2 + g, 0, 0, Math.PI * 2);
    if (name === 'donut') {
      ctx.moveTo(cx + (W / 2) * 0.361 - g, cy);
      ctx.ellipse(cx, cy, (W / 2) * 0.361 - g, (H / 2) * 0.361 - g, 0, 0, Math.PI * 2, true);
    }
  } else if (name === 'diamond') {
    const r = Math.min(W, H) * 0.06;
    roundPoly(ctx, [[cx, -g], [W + g, cy], [cx, H + g], [-g, cy]], r);
  } else if (name === 'cross') {
    const aw = W * 0.22, ah = H * 0.22;
    roundPoly(ctx, [
      [cx - aw - g, -g], [cx + aw + g, -g], [cx + aw + g, cy - ah - g], [W + g, cy - ah - g],
      [W + g, cy + ah + g], [cx + aw + g, cy + ah + g], [cx + aw + g, H + g],
      [cx - aw - g, H + g], [cx - aw - g, cy + ah + g], [-g, cy + ah + g],
      [-g, cy - ah - g], [cx - aw - g, cy - ah - g],
    ], Math.min(W, H) * 0.035);
  } else if (name === 'hourglass') {
    const wide = W * 0.84 / 2, waist = W * 0.16 / 2;
    ctx.moveTo(cx - wide - g, -g);
    ctx.quadraticCurveTo(cx - waist - g, cy * 0.55, cx - waist - g, cy);
    ctx.quadraticCurveTo(cx - waist - g, cy * 1.45, cx - wide - g, H + g);
    ctx.lineTo(cx + wide + g, H + g);
    ctx.quadraticCurveTo(cx + waist + g, cy * 1.45, cx + waist + g, cy);
    ctx.quadraticCurveTo(cx + waist + g, cy * 0.55, cx + wide + g, -g);
    ctx.closePath();
  } else if (name === 'arch') {
    const y0 = H * 0.30;
    ctx.moveTo(-g, H + g);
    ctx.lineTo(-g, y0);
    ctx.ellipse(cx, y0, W / 2 + g, y0 + g, 0, Math.PI, 0);
    ctx.lineTo(W + g, H + g);
    ctx.closePath();
  } else if (name === 'ell') {
    roundPoly(ctx, [
      [-g, -g], [W * 0.45 + g, -g], [W * 0.45 + g, H * 0.45 + g],
      [W + g, H * 0.45 + g], [W + g, H + g], [-g, H + g],
    ], Math.min(W, H) * 0.05);
  } else if (name === 'tee') {
    const aw = W * 0.26;
    roundPoly(ctx, [
      [-g, -g], [W + g, -g], [W + g, H * 0.34 + g], [cx + aw + g, H * 0.34 + g],
      [cx + aw + g, H + g], [cx - aw - g, H + g], [cx - aw - g, H * 0.34 + g],
      [-g, H * 0.34 + g],
    ], Math.min(W, H) * 0.045);
  } else if (name === 'skyline') {
    const tops = [0.30, 0.12, 0.42, 0.20, 0.36];
    const pts = [[-g, H + g]];
    for (let k = 0; k < 5; k++) {
      const x0 = (W / 5) * k - (k === 0 ? g : 0);
      const x1 = (W / 5) * (k + 1) + (k === 4 ? g : 0);
      pts.push([x0, H * tops[k] - g], [x1, H * tops[k] - g]);
    }
    pts.push([W + g, H + g]);
    roundPoly(ctx, pts, Math.min(W, H) * 0.02);
  } else {
    ctx.rect(-g, -g, W + g * 2, H + g * 2);
  }
}

/* Rounded corners on an arbitrary polygon — the difference between a shape and a sprite. */
function roundPoly(ctx, pts, r) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], c = pts[(i + 2) % n];
    const v1x = a[0] - b[0], v1y = a[1] - b[1];
    const v2x = c[0] - b[0], v2y = c[1] - b[1];
    const l1 = Math.hypot(v1x, v1y) || 1, l2 = Math.hypot(v2x, v2y) || 1;
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const p1 = [b[0] + (v1x / l1) * rr, b[1] + (v1y / l1) * rr];
    const p2 = [b[0] + (v2x / l2) * rr, b[1] + (v2y / l2) * rr];
    if (i === 0) ctx.moveTo(p1[0], p1[1]); else ctx.lineTo(p1[0], p1[1]);
    ctx.quadraticCurveTo(b[0], b[1], p2[0], p2[1]);
  }
  ctx.closePath();
}

/**
 * BOARD SHAPES. The playable area no longer has to be the whole rectangle: a level can author
 * a `shape`, and every cell outside it becomes WALL — already solid, already unclaimable,
 * already out of the percentage denominator, so the mechanics need no new cell state.
 * The starting painted ring is then derived from the shape rather than from the rectangle,
 * which is what makes a donut have an INNER edge to work from and an hourglass have a waist a
 * single line can pinch.
 * u and v are normalised 0..1 across the grid.
 */
const SHAPES = {
  rect: () => true,
  circle: (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    return dx * dx + dy * dy <= 1;
  },
  diamond: (u, v) => Math.abs(u - 0.5) * 2 + Math.abs(v - 0.5) * 2 <= 1,
  cross: (u, v) => Math.abs(u - 0.5) <= 0.22 || Math.abs(v - 0.5) <= 0.22,
  hourglass: (u, v) => {
    const w = 0.16 + Math.abs(v - 0.5) * 0.68;      // narrow waist, wide ends
    return Math.abs(u - 0.5) <= w;
  },
  arch: (u, v) => {
    if (v > 0.30) return true;                       // flat body below the springline
    const dx = (u - 0.5) / 0.5, dy = (v - 0.30) / 0.30;
    return dx * dx + dy * dy <= 1;
  },
  donut: (u, v) => {
    const dx = (u - 0.5) * 2, dy = (v - 0.5) * 2;
    const r = dx * dx + dy * dy;
    return r <= 1 && r >= 0.13;                      // an inner edge you can also work from
  },
  ell: (u, v) => !(u > 0.45 && v < 0.45),
  tee: (u, v) => v < 0.34 || Math.abs(u - 0.5) <= 0.26,
  skyline: (u, v) => {
    // a city profile: five towers of authored height, so the top edge is jagged
    const tops = [0.30, 0.12, 0.42, 0.20, 0.36];
    return v >= tops[Math.min(4, Math.floor(u * 5))];
  },
};
const SAVE_KEY = 'foilcut_progress_v2';
const SAVE_KEY_V1 = 'foilcut_progress_v1';

/* Precomputed flash alphas — building a colour string per cell per frame parsed 72,000
   strings a second at 60fps on a large seal. */
/* The seal flash is the GIFT colour, so a reward always looks like a reward. */
const FLASH_STEPS = Array.from({ length: 8 }, (_, i) => `rgba(190,240,255,${((i + 1) / 8 * 0.55).toFixed(3)})`);

/* THE DAILY PIECE. One board a day, drawn from the campaign the player has actually reached —
   an authored board, never a generated one, because a daily is the one place a bad board is
   most visible. It pays cans and a streak, and it moves NOTHING: no mark, no chapter progress.
   A daily that advances the campaign is a campaign with a shortcut in it. */
function todayKey(d) {
  const t = d || new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
function yesterdayKey() {
  const t = new Date();
  t.setDate(t.getDate() - 1);
  return todayKey(t);
}
/* Deterministic from the date, so the board does not change if the app is reopened — and
   widened by progress so a first-day player is never handed the finale. */
function dailyIndexFor(key, maxLevel) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  const pool = Math.min(LEVELS.length, Math.max(10, (maxLevel | 0) + 1));
  return ((h >>> 0) % pool);
}
const DAILY_PAY = () => cfg('cells_daily');
const DAILY_STREAK_PAY = () => cfg('cells_streak_step');
const DAILY_STREAK_CAP = () => cfg('cells_streak_cap');

const BLANK_SAVE = () => ({ maxLevel: 0, level: 0, cans: 0, marks: {}, best: {}, opts: {}, seen: {}, noAds: false,
  daily: { last: '', streak: 0, n: 0 },
  // the structure around the game: claimed stage chests, claimed achievements, per-mode depth,
  // lifetime counters no single board can hold, and what the writer is wearing
  stages: {}, achs: {}, modes: {}, flags: {}, skins: { default: 1 }, skin: 'default',
  rig: BLANK_RIG() });

/* v2 carries marks, best coverage and the wallet. v1 carried two numbers, and a player who
   has been here since then must never be sent back to the start — so a missing v2 reads v1
   and keeps whatever it finds. */
function readSave() {
  // An ad has no past and leaves none: the studio preview ran on an origin with a real save
  // in it and the playable opened on that save's board instead of the one it was built for.
  if (PLAYABLE) return BLANK_SAVE();
  if (typeof window === 'undefined') return BLANK_SAVE();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    const o = JSON.parse(raw || localStorage.getItem(SAVE_KEY_V1) || '{}');
    const max = Math.max(0, Math.min(LEVELS.length - 1, o.maxLevel | 0));
    return {
      maxLevel: max,
      level: Math.max(0, Math.min(max, o.level | 0)),
      cans: Math.max(0, o.cans | 0),
      marks: (o.marks && typeof o.marks === 'object') ? o.marks : {},
      best: (o.best && typeof o.best === 'object') ? o.best : {},
      opts: (o.opts && typeof o.opts === 'object') ? o.opts : {},
      seen: (o.seen && typeof o.seen === 'object') ? o.seen : {},
      noAds: !!o.noAds,
      daily: (o.daily && typeof o.daily === 'object')
        ? { last: o.daily.last || '', streak: o.daily.streak | 0, n: o.daily.n | 0 }
        : { last: '', streak: 0, n: 0 },
      stages: (o.stages && typeof o.stages === 'object') ? o.stages : {},
      achs: (o.achs && typeof o.achs === 'object') ? o.achs : {},
      modes: (o.modes && typeof o.modes === 'object') ? o.modes : {},
      flags: (o.flags && typeof o.flags === 'object') ? o.flags : {},
      skins: (o.skins && typeof o.skins === 'object') ? { ...o.skins, default: 1 } : { default: 1 },
      skin: typeof o.skin === 'string' ? o.skin : 'default',
      rig: readRig(o.rig),
    };
  } catch { return BLANK_SAVE(); }
}

/* Monotonic by construction for everything that is PROGRESS — level, marks, best coverage can
   only ever move forward, whatever is passed in. The wallet is the one field that is allowed
   to fall, because a currency you cannot spend is not a currency. */
function writeSave(patch) {
  if (PLAYABLE) return BLANK_SAVE();
  if (typeof window === 'undefined') return readSave();
  const prev = readSave();
  const next = {
    v: 2,
    maxLevel: Math.max(prev.maxLevel, patch.level == null ? 0 : patch.level, patch.maxLevel || 0),
    level: Math.max(prev.level, patch.level == null ? 0 : patch.level),
    cans: Math.max(0, patch.cans == null ? prev.cans : patch.cans),
    marks: { ...prev.marks },
    best: { ...prev.best },
    opts: { ...prev.opts, ...(patch.opts || {}) },
    seen: { ...prev.seen },
    noAds: prev.noAds || !!patch.noAds,
    daily: { ...prev.daily },
    // Claims and counters are progress: they only ever move forward, exactly like marks.
    stages: { ...prev.stages },
    achs: { ...prev.achs },
    modes: { ...prev.modes },
    flags: { ...prev.flags },
    skins: { ...prev.skins, default: 1 },
    skin: patch.skin || prev.skin || 'default',
    /* A FITTED PART IS PROGRESS, so it obeys the same rule marks do: a tier can only ever go
       up, whatever is passed in. A save that could lose a part the player paid cans for is a
       save that can take their money, and the monotonic rule exists for exactly that. */
    rig: (() => {
      const a = readRig(prev.rig), b = readRig(patch.rig || {});
      const out = {};
      for (const k of Object.keys(a)) out[k] = Math.max(a[k], b[k]);
      return out;
    })(),
  };
  if (patch.claimStage != null) next.stages[String(patch.claimStage)] = 1;
  if (patch.claimAch) next.achs[patch.claimAch] = 1;
  if (patch.ownSkin) next.skins[patch.ownSkin] = 1;
  /* Lifetime counters. A board can be replayed, so these are incremented by the caller ONLY on
     a first-time event -- the caller knows whether this warden had already been brought down;
     this function only guarantees the number never falls. */
  if (patch.bumpFlags) {
    for (const [k, v] of Object.entries(patch.bumpFlags)) {
      next.flags[k] = Math.max(next.flags[k] | 0, (prev.flags[k] | 0) + (v | 0));
    }
  }
  if (patch.modeAt) {
    const m = patch.modeAt;
    const cur = next.modes[m.mode] || { maxLevel: 0 };
    next.modes[m.mode] = { maxLevel: Math.max(cur.maxLevel | 0, m.level | 0) };
  }
  if (patch.seenBrief) next.seen[patch.seenBrief] = 1;
  if (patch.dailyDone) {
    const key = todayKey();
    if (next.daily.last !== key) {
      // A streak is consecutive DAYS, so it survives a missed hour and not a missed day.
      next.daily.streak = next.daily.last === yesterdayKey() ? next.daily.streak + 1 : 1;
      next.daily.last = key;
      next.daily.n += 1;
    }
  }
  if (patch.markAt != null) {
    const k = String(patch.markAt.idx);
    next.marks[k] = Math.max(next.marks[k] | 0, patch.markAt.mark | 0);
    next.best[k] = Math.max(next.best[k] | 0, Math.round(patch.markAt.pct || 0));
  }
  next.maxLevel = Math.min(LEVELS.length - 1, next.maxLevel);
  next.level = Math.min(next.maxLevel, next.level);
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(next)); } catch { /* storage off */ }
  return next;
}

/* ------------------------------------------------------------------ artwork */

/**
 * The murals. Real pictures from the studio's own art bank, COPIED into this game's folder —
 * never referenced out of another game's live art directory, which is how a sibling game once
 * shipped Christmas art in August.
 * Square sources on a 40x56 portrait board, so each is drawn twice: a blurred cover fill
 * behind, and the whole picture fitted to the width in front. Cropping a square to portrait
 * cuts 29% off, and on a portrait or a windmill that is the subject's head.
 */
const MURAL_SRC = [
  /* LANDSCAPES AND PATTERNS ONLY. The pack this was drawn from is mostly subjects on a blurred
     ground -- cats, portraits, bowls, pastries, flowers -- and a game whose entire reward is
     uncovering a picture cannot pay the player in a stock photo of a teapot. The first forty-eight
     are an authored landscape set and they run FIRST, because the early chapters are the ones a
     new player judges the game on; the rest were sieved out of a three-thousand-image pack by
     rejecting the three things it is full of (skin and fur, a warm centred mass, a bloom) and then
     ranking what survived for sky structure or for even, all-over texture.
     Copied into this game's own folder. Nothing here points at another game's art. */
  'm000', 'm001', 'm002', 'm003', 'm004',
  'm005', 'm006', 'm007', 'm008', 'm009',
  'm010', 'm011', 'm012', 'm013', 'm014',
  'm015', 'm016', 'm017', 'm018', 'm019',
  'm020', 'm021', 'm022', 'm023', 'm024',
  'm025', 'm026', 'm027', 'm028', 'm029',
  'm030', 'm031', 'm032', 'm033', 'm034',
  'm035', 'm036', 'm037', 'm038', 'm039',
  'm040', 'm041', 'm042', 'm043', 'm044',
  'm045', 'm046', 'm047', 'm048', 'm049',
  'm050', 'm051', 'm052', 'm053', 'm054',
  'm055', 'm056', 'm057', 'm058', 'm059',
  'm060', 'm061', 'm062', 'm063', 'm064',
  'm065', 'm066', 'm067', 'm068', 'm069',
  'm070', 'm071', 'm072', 'm073', 'm074',
  'm075', 'm076', 'm077', 'm078', 'm079',
  'm080', 'm081', 'm082', 'm083', 'm084',
  'm085', 'm086', 'm087', 'm088', 'm089',
  'm090', 'm091', 'm092', 'm093', 'm094',
  'm095', 'm096', 'm097', 'm098', 'm099',
  'm100', 'm101', 'm102', 'm103', 'm104',
  'm105', 'm106', 'm107', 'm108', 'm109',
  'm110', 'm111', 'm112', 'm113', 'm114',
  'm115', 'm116', 'm117', 'm118', 'm119',
  'm120', 'm121', 'm122', 'm123', 'm124',
  'm125', 'm126', 'm127', 'm128', 'm129',
  'm130', 'm131', 'm132', 'm133', 'm134',
  'm135', 'm136', 'm137', 'm138', 'm139',
  'm140', 'm141', 'm142', 'm143', 'm144',
  'm145', 'm146', 'm147', 'm148', 'm149',
];
const MURAL_BASE = '/wallwriter/img/';
/* LAZY. Forty-two pictures could be fetched at module load and nobody noticed; a hundred and
   fifty is three and a half megabytes of decode work before the first screen paints, on a
   phone, for pictures most of which the player will not see this month. An Image is created
   the first time something actually asks for one. */
const murals = MURAL_SRC.map(() => null);
function muralImg(i) {
  const k = i % (MURAL_SRC.length || 1);
  if (typeof window === 'undefined') return null;
  if (!murals[k]) {
    const im = new Image();
    // THE STANDALONE SEAM. The published page cannot fetch anything -- its CSP admits scripts
    // from a few CDNs and nothing else -- so the builder embeds every picture as a data URI on
    // window.__MURALS and this is the one line that knows. In the app it is simply absent.
    const inline = window.__MURALS && window.__MURALS[MURAL_SRC[k]];
    im.src = inline || (MURAL_BASE + MURAL_SRC[k] + '.webp');
    murals[k] = im;
  }
  return murals[k];
}
/* The gallery needs the picture as an <img>, and both builds already hold one: the React build
   points at /wallwriter/img, the standalone at a data URI. Either way the Image object knows. */
const muralSrc = (i) => ((muralImg(i) || {}).src || '');

const muralReady = (i) => {
  const im = muralImg(i);
  return !!(im && im.complete && im.naturalWidth);
};

function paintMural(ctx, w, h, idx) {
  const im = muralImg(idx);
  if (!im || !im.complete || !im.naturalWidth) return false;
  const iw = im.naturalWidth, ih = im.naturalHeight;
  // COVER, not contain. The old version fitted the whole square to the width and filled the
  // leftover portrait bands with a blurred copy of itself — so a third of every picture the
  // player peeled was out-of-focus wallpaper, and the seam between the two read as a fault.
  // Filling the frame costs 29% of a square source; showing it blurred costs the same 29% AND
  // announces that it is padding.
  const cs = Math.max(w / iw, h / ih);
  const dw = iw * cs, dh = ih * cs;
  // The crop is anchored ABOVE centre. These are pictures of things, and the thing is nearly
  // always in the upper half — a centred crop takes the top off a head to keep floor in shot.
  ctx.drawImage(im, (w - dw) / 2, (h - dh) * 0.34, dw, dh);
  if (MURAL_GRADE) gradeMural(ctx, w, h);
  // A whisper of shade at the very top and bottom edges so the picture sits INSIDE the wall
  // rather than being pasted over it. Much lighter than before: there is no seam left to hide.
  const g1 = ctx.createLinearGradient(0, 0, 0, h);
  g1.addColorStop(0, 'rgba(0,0,0,0.22)');
  g1.addColorStop(0.12, 'rgba(0,0,0,0)');
  g1.addColorStop(0.88, 'rgba(0,0,0,0)');
  g1.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, w, h);
  return true;
}

/* THE GRADE. The reward is a photograph and the world is a neon panel, and an ungraded
   photograph is the one surface in the game that belongs to neither: you spend a whole board
   cutting through a dead display and are paid in a stock photo of a forest.

   So the reveal is not "the picture was behind the wall", it is "the signal came back" -- the
   picture is pushed cool, its highlights pulled toward the panel's own cyan, and the scanlines
   that cover the rest of the screen run across it too, so the restored image is visibly on the
   same screen as everything else. It is a GRADE and not a duotone on purpose: a hard two-colour
   treatment would make all hundred and fifty pictures the same picture, and telling them apart
   is the entire point of a gallery.

   One constant turns it off, because this is the one change here that touches the reward rather
   than the chrome, and that is a call worth being able to reverse in a second. */
const MURAL_GRADE = true;
function gradeMural(ctx, w, h) {
  ctx.save();
  // 1. cool the whole thing down, harder in the shadows than in the lights
  ctx.globalCompositeOperation = 'multiply';
  const cool = ctx.createLinearGradient(0, 0, 0, h);
  cool.addColorStop(0, 'rgba(96,138,190,1)');
  cool.addColorStop(0.55, 'rgba(70,106,158,1)');
  cool.addColorStop(1, 'rgba(48,76,124,1)');
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, w, h);
  // 2. crush the shadows. Neon photography is deep black with small hot lights in it; the first
  //    cut of this grade screened a wide cyan wash over everything and got HAZE instead, which
  //    is the one thing a night picture must not be.
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = 'rgba(8,18,38,0.42)';
  ctx.fillRect(0, 0, w, h);
  // 3. and only then lift, tightly, so the light in the picture is the panel's own light
  ctx.globalCompositeOperation = 'screen';
  const lift = ctx.createRadialGradient(w * 0.5, h * 0.4, 0, w * 0.5, h * 0.46, h * 0.5);
  lift.addColorStop(0, 'rgba(0,110,135,0.16)');
  lift.addColorStop(1, 'rgba(0,30,70,0)');
  ctx.fillStyle = lift;
  ctx.fillRect(0, 0, w, h);
  // 4. one magenta spill from the top corner: the only warm note, and it is the enemy colour,
  //    which is why it is a rumour at the edge rather than anything you could mistake for a body
  const spill = ctx.createRadialGradient(w * 0.86, h * 0.08, 0, w * 0.86, h * 0.08, w * 0.7);
  spill.addColorStop(0, 'rgba(255,31,106,0.17)');
  spill.addColorStop(1, 'rgba(255,31,106,0)');
  ctx.fillStyle = spill;
  ctx.fillRect(0, 0, w, h);
  // 5. the same scanlines the dead panel has, so the restored picture is on that same screen
  ctx.globalCompositeOperation = 'source-over';
  const sl = Math.max(1, Math.round(h / 300));
  ctx.fillStyle = 'rgba(0,10,20,0.16)';
  for (let y = 0; y < h; y += sl * 3) ctx.fillRect(0, y, w, sl);
  ctx.restore();
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function grad(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [p, c] of stops) g.addColorStop(p, c);
  return g;
}

function paintArt(ctx, w, h, idx) {
  ctx.clearRect(0, 0, w, h);
  if (paintMural(ctx, w, h, idx)) return;
  // The procedural scenes stay as the fallback: a mural that has not decoded yet, or a build
  // with no art folder, must never render a blank board.
  const rnd = mulberry32(1337 + idx * 977);

  if (idx === 0) {
    // Dune sunset
    ctx.fillStyle = grad(ctx, 0, 0, 0, h, [
      [0, '#241a4d'], [0.32, '#7b2d6e'], [0.52, '#d94f5c'],
      [0.66, '#f79256'], [1, '#ffc98b'],
    ]);
    ctx.fillRect(0, 0, w, h);
    const sun = ctx.createRadialGradient(w * 0.5, h * 0.55, 0, w * 0.5, h * 0.55, w * 0.30);
    sun.addColorStop(0, 'rgba(255,240,190,1)');
    sun.addColorStop(0.42, 'rgba(255,196,110,0.85)');
    sun.addColorStop(1, 'rgba(255,150,90,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, h * 0.2, w, h * 0.7);
    const dunes = [['#8c3d63', 0.70], ['#5d2a53', 0.80], ['#361a3c', 0.90], ['#1b0f26', 1.02]];
    for (const [c, yy] of dunes) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-1, h);
      ctx.lineTo(-1, h * yy);
      ctx.bezierCurveTo(w * 0.3, h * (yy - 0.06), w * 0.62, h * (yy + 0.05), w + 1, h * (yy - 0.03));
      ctx.lineTo(w + 1, h);
      ctx.closePath();
      ctx.fill();
    }
  } else if (idx === 1) {
    // Night ocean
    ctx.fillStyle = grad(ctx, 0, 0, 0, h * 0.6, [[0, '#04091f'], [0.6, '#0b2f52'], [1, '#166b86']]);
    ctx.fillRect(0, 0, w, h * 0.6);
    for (let i = 0; i < 90; i++) {
      const x = rnd() * w, y = rnd() * h * 0.55, r = rnd() * 1.4 + 0.4;
      ctx.fillStyle = `rgba(255,255,255,${0.25 + rnd() * 0.65})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    const mg = ctx.createRadialGradient(w * 0.68, h * 0.17, 0, w * 0.68, h * 0.17, w * 0.34);
    mg.addColorStop(0, 'rgba(255,252,235,1)');
    mg.addColorStop(0.14, 'rgba(255,250,225,0.95)');
    mg.addColorStop(1, 'rgba(190,220,255,0)');
    ctx.fillStyle = mg; ctx.fillRect(0, 0, w, h * 0.6);
    ctx.fillStyle = grad(ctx, 0, h * 0.6, 0, h, [[0, '#0d4460'], [0.5, '#072a41'], [1, '#03121f']]);
    ctx.fillRect(0, h * 0.6, w, h * 0.4);
    for (let i = 0; i < 46; i++) {
      const y = h * 0.6 + rnd() * h * 0.4;
      const spread = 0.05 + (y - h * 0.6) / (h * 0.4) * 0.22;
      const ww = w * spread * (0.4 + rnd() * 0.9);
      ctx.fillStyle = `rgba(255,246,214,${0.32 * (1 - (y - h * 0.6) / (h * 0.45))})`;
      ctx.fillRect(w * 0.68 - ww / 2, y, ww, Math.max(1, h * 0.004));
    }
  } else if (idx === 2) {
    // Aurora over ridges
    ctx.fillStyle = grad(ctx, 0, 0, 0, h, [[0, '#050b1c'], [0.55, '#0a1738'], [1, '#101f3f']]);
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.2 + rnd() * 0.5})`;
      ctx.beginPath(); ctx.arc(rnd() * w, rnd() * h * 0.6, rnd() * 1.2 + 0.3, 0, 7); ctx.fill();
    }
    const ribbons = [
      ['rgba(88,255,196,0.40)', 0.20], ['rgba(120,200,255,0.34)', 0.30],
      ['rgba(180,130,255,0.28)', 0.40], ['rgba(88,255,196,0.22)', 0.50],
    ];
    ctx.lineCap = 'round';
    ribbons.forEach(([c, base], k) => {
      ctx.strokeStyle = c;
      ctx.shadowColor = c; ctx.shadowBlur = w * 0.12;
      ctx.lineWidth = h * (0.045 + rnd() * 0.03);
      ctx.beginPath();
      ctx.moveTo(-w * 0.1, h * base);
      ctx.bezierCurveTo(
        w * 0.25, h * (base - 0.13 - k * 0.01),
        w * 0.65, h * (base + 0.15),
        w * 1.1, h * (base - 0.05),
      );
      ctx.stroke();
    });
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#060a16';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.80);
    let x = 0;
    while (x < w) {
      const nx = x + w * (0.12 + rnd() * 0.16);
      ctx.lineTo((x + nx) / 2, h * (0.62 + rnd() * 0.16));
      ctx.lineTo(nx, h * (0.80 + rnd() * 0.06));
      x = nx;
    }
    ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
  } else if (idx === 3) {
    // Bokeh bloom
    ctx.fillStyle = '#100e1b';
    ctx.fillRect(0, 0, w, h);
    const palette = ['#ff5f8d', '#ffb457', '#57e0d1', '#7d7bff', '#ff8bd5', '#9dff6f'];
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 26; i++) {
      const x = rnd() * w, y = rnd() * h, r = w * (0.10 + rnd() * 0.26);
      const c = palette[Math.floor(rnd() * palette.length)];
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, c + 'cc');
      g.addColorStop(0.45, c + '55');
      g.addColorStop(1, c + '00');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  } else {
    // Pine lake with reflection
    ctx.fillStyle = grad(ctx, 0, 0, 0, h * 0.55, [[0, '#0b3b46'], [0.55, '#1d7c72'], [1, '#8fd6a8']]);
    ctx.fillRect(0, 0, w, h * 0.55);
    const sg = ctx.createRadialGradient(w * 0.34, h * 0.30, 0, w * 0.34, h * 0.30, w * 0.22);
    sg.addColorStop(0, 'rgba(255,250,220,0.95)');
    sg.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = sg; ctx.fillRect(0, 0, w, h * 0.55);
    const pine = (bx, by, sc, col) => {
      ctx.fillStyle = col;
      for (let t = 0; t < 3; t++) {
        const ww = w * 0.085 * sc * (1 - t * 0.22);
        const hh = h * 0.075 * sc;
        ctx.beginPath();
        ctx.moveTo(bx, by - hh * (t + 1.35));
        ctx.lineTo(bx - ww, by - hh * t);
        ctx.lineTo(bx + ww, by - hh * t);
        ctx.closePath(); ctx.fill();
      }
    };
    const trees = [];
    for (let i = 0; i < 13; i++) trees.push([rnd() * w, 0.6 + rnd() * 0.9]);
    trees.forEach(([bx, sc]) => pine(bx, h * 0.55, sc, '#07272c'));
    ctx.fillStyle = grad(ctx, 0, h * 0.55, 0, h, [[0, '#124a52'], [0.4, '#0c343f'], [1, '#061b25']]);
    ctx.fillRect(0, h * 0.55, w, h * 0.45);
    ctx.save();
    ctx.globalAlpha = 0.32;
    ctx.translate(0, h * 1.1);
    ctx.scale(1, -1);
    trees.forEach(([bx, sc]) => pine(bx, h * 0.55, sc, '#0e4b4a'));
    ctx.restore();
    for (let i = 0; i < 40; i++) {
      const y = h * 0.56 + rnd() * h * 0.43;
      ctx.fillStyle = `rgba(190,240,235,${0.05 + rnd() * 0.13})`;
      ctx.fillRect(rnd() * w * 0.8, y, w * (0.06 + rnd() * 0.3), Math.max(1, h * 0.003));
    }
  }
}

/**
 * The wall. Bare concrete, mottled and stained, with the mural ghosted through it in
 * startLevel so a cut is a decision rather than a coin flip. Painted once per level.
 */
/* THE COVER: a dead display panel, not a slab of concrete. This is the single biggest surface
   in the game -- it is the whole board at 0% and it is what the player looks at while deciding
   where to cut -- so it is where a change of direction either lands or does not.

   Everything here is deterministic off one seed: the cover is re-baked on every resize and on
   every repaint after a mural decodes, and a panel whose glitch bands moved between repaints
   would read as the board flickering rather than as texture. */
/* One webfont, fetched once, from the only font host the artifact CSP admits. Guarded on
   `document` because this slice is also loaded into Node by the level-measuring harness, where
   there is no DOM and a bare document reference is a crash rather than a missing typeface. */
function ensureShellFont() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('foil-font')) return;
  const l = document.createElement('link');
  l.id = 'foil-font';
  l.rel = 'stylesheet';
  l.href = 'https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&display=swap';
  document.head.appendChild(l);
}
ensureShellFont();

function paintWall(ctx, w, h) {
  const rnd = mulberry32(20260921);

  // 1. the glass itself, lit from the top edge like a panel with its backlight still on
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#111C2B');
  base.addColorStop(0.45, '#0C141F');
  base.addColorStop(1, '#070D16');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  // 2. the trace grid. Two densities: a fine mesh everywhere, and a few heavy buses with
  //    solder nodes on them, so the eye has something to land on instead of graph paper.
  const step = w / 14;
  ctx.lineWidth = Math.max(0.5, w * 0.0014);
  ctx.strokeStyle = 'rgba(0,234,255,0.06)';
  ctx.beginPath();
  for (let x = step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();

  ctx.lineWidth = Math.max(1, w * 0.004);
  ctx.strokeStyle = 'rgba(0,234,255,0.10)';
  for (let k = 0; k < 7; k++) {
    const vertical = rnd() > 0.45;
    ctx.beginPath();
    if (vertical) {
      const x = Math.round(rnd() * 13 + 1) * step;
      const y0 = Math.round(rnd() * 6) * step, y1 = y0 + Math.round(2 + rnd() * 7) * step;
      ctx.moveTo(x, y0); ctx.lineTo(x, y1);
      // one right-angle dogleg, because a straight line is a rule and a dogleg is a circuit
      const x2 = x + (rnd() > 0.5 ? step : -step) * Math.round(1 + rnd() * 3);
      ctx.lineTo(x2, y1); ctx.lineTo(x2, y1 + step * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,234,255,0.14)';
      ctx.fillRect(x - step * 0.09, y0 - step * 0.09, step * 0.18, step * 0.18);
      ctx.fillRect(x2 - step * 0.09, y1 + step * 2 - step * 0.09, step * 0.18, step * 0.18);
    } else {
      const y = Math.round(rnd() * 20 + 1) * step;
      const x0 = Math.round(rnd() * 6) * step, x1 = x0 + Math.round(3 + rnd() * 7) * step;
      ctx.moveTo(x0, y); ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,234,255,0.14)';
      ctx.fillRect(x0 - step * 0.09, y - step * 0.09, step * 0.18, step * 0.18);
      ctx.fillRect(x1 - step * 0.09, y - step * 0.09, step * 0.18, step * 0.18);
    }
  }

  // 3. dead sectors -- rectangles of panel that stopped refreshing. They are what stops the
  //    grid from reading as decoration: something on this screen is broken.
  for (let k = 0; k < 9; k++) {
    const bw = step * (0.5 + rnd() * 2.4), bh = step * (0.35 + rnd() * 1.1);
    const x = rnd() * (w - bw), y = rnd() * (h - bh);
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(4,8,16,0.55)' : 'rgba(30,48,70,0.35)';
    ctx.fillRect(x, y, bw, bh);
  }

  // 4. signal glitch: a band shifted sideways, with the channels pulled apart the way a broken
  //    panel pulls them apart. Cyan one way, magenta the other.
  for (let k = 0; k < 5; k++) {
    const y = rnd() * h, bh = Math.max(1.5, h * (0.004 + rnd() * 0.016));
    const off = w * (0.02 + rnd() * 0.06) * (rnd() > 0.5 ? 1 : -1);
    ctx.fillStyle = 'rgba(0,234,255,0.12)';
    ctx.fillRect(off, y, w, bh);
    ctx.fillStyle = 'rgba(255,31,106,0.12)';
    ctx.fillRect(-off, y + bh, w, bh * 0.7);
  }

  // 5. scanlines. Fine, dark, and every third row -- the thing that makes the whole surface
  //    read as EMITTED rather than as printed.
  const sl = Math.max(1, Math.round(h / 300));
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  for (let y = 0; y < h; y += sl * 3) ctx.fillRect(0, y, w, sl);

  // 6. panel noise, so it is never a flat fill under the scanlines
  for (let i = 0; i < 700; i++) {
    const x = rnd() * w, y = rnd() * h;
    ctx.fillStyle = rnd() > 0.5 ? 'rgba(150,220,255,0.05)' : 'rgba(0,0,0,0.10)';
    ctx.fillRect(x, y, 1.4, 1.4);
  }

  // 7. vignette: the backlight is dying at the corners
  const vg = ctx.createRadialGradient(w * 0.5, h * 0.42, w * 0.12, w * 0.5, h * 0.5, h * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
}

/**
 * COLOUR IS ROLE, AND THE ROLES ARE RESERVED. A player has to answer "toward it or away from
 * it?" from colour alone, at the edge of vision, before identifying the object.
 *   PAINT (per level, `L.can`) — your line, your drips, your rewind when it cost nothing.
 *   TEETH — a heart is at risk: a drone's lens, the dog's collar and yard, a contact spark.
 *   CLOCK — time is running but nothing has decided yet: the fuse bead, a fixture's warning.
 *   GIFT  — take it: every pickup, and the flash a seal makes.
 * Nothing else on the board may wear a reserved hue. The paint palette below is therefore
 * entirely COOL — magenta, violet, lime, cyan — so the player's own line can never be read as
 * a threat, which is exactly the collision that made the dog unreadable: on level 12 the can
 * was #ff8a3d and the dog's warm halo sat right on top of it.
 * A modulo cycle cannot solve this (a 4-cycle puts orange on two dune-sunset murals), so the
 * colour is authored per level and checked against its own artwork.
 */
/* NEON-NOIR. The wall used to be concrete and the game used to be about tagging it. It reads
   as grey because it WAS grey: a slab filling the screen at the start of every board, with the
   photograph behind it as the only colour in the game. The reframe is one sentence -- the wall
   is a dead display panel and the writer is cutting territory out of a corrupted screen, so a
   sealed region RESTORES the image underneath rather than exposing paint under concrete.

   The palette carries one rule, and every colour decision below follows from it:
   COOL IS YOURS, MAGENTA IS THEM, AMBER IS THE CLOCK. Nothing crosses. That is why no spray
   can is magenta any more -- a trail the same colour as a drone is a readability bug wearing a
   style guide. */
const NEON = {
  void: '#04060C',      // the ground behind everything
  panel: '#0A0F18',     // raised chrome
  glass: '#0C141F',     // the dead display the cover is made of
  cyan: '#00EAFF',      // YOU
  magenta: '#ff1f6a',   // THEM
  amber: '#ffc53d',     // the clock
  ice: '#a8e9ff',       // a gift
  paper: '#DCEEFF',     // cool white, not bone
};
const ROLE = { teeth: NEON.magenta, clock: NEON.amber, gift: NEON.ice };

/**
 * The writer, seen from ABOVE — the camera looks straight down at the surface, so an upright
 * figure standing on it never made spatial sense. From here the whole body rotates to the
 * heading, which is exactly what a top-down avatar should do.
 * Roughly 2.4 cells across, so it is a high-contrast silhouette with a light rim: it has to
 * read over bare concrete AND over whatever colour the mural underneath happens to be.
 */
function drawWriter(ctx, cx, cy, u, dir, t, spraying, color) {
  const moving = dir.x !== 0 || dir.y !== 0;
  const ang = Math.atan2(dir.y, dir.x || 1);
  const gait = moving ? Math.sin(t * 14) : Math.sin(t * 2) * 0.2;
  const DARK = '#1b1e28';
  const RIM = 'rgba(236,244,255,0.92)';

  ctx.save();
  ctx.translate(cx, cy);

  // cast shadow, offset opposite the heading so the light feels fixed
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(-Math.cos(ang) * u * 0.12 + u * 0.10, -Math.sin(ang) * u * 0.12 + u * 0.16,
    u * 0.78, u * 0.66, 0, 0, 7);
  ctx.fill();

  ctx.rotate(ang);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // trailing arm swings with the gait
  ctx.strokeStyle = DARK;
  ctx.lineWidth = u * 0.26;
  ctx.beginPath();
  ctx.moveTo(-u * 0.05, -u * 0.42);
  ctx.lineTo(u * 0.30 * gait, -u * 0.78);
  ctx.stroke();

  // shoulders / torso from above: wider across than along
  ctx.beginPath();
  ctx.ellipse(0, 0, u * 0.62, u * 0.74, 0, 0, 7);
  ctx.fillStyle = DARK;
  ctx.fill();
  ctx.strokeStyle = RIM;
  ctx.lineWidth = Math.max(0.8, u * 0.10);
  ctx.stroke();

  // backpack, behind the shoulders — the silhouette cue that says which way is forward
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-u * 0.74, -u * 0.34, u * 0.34, u * 0.68, u * 0.14);
  else ctx.rect(-u * 0.74, -u * 0.34, u * 0.34, u * 0.68);
  ctx.fillStyle = '#2c3141';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = Math.max(0.6, u * 0.07);
  ctx.stroke();

  // the spraying arm, reaching forward
  ctx.strokeStyle = DARK;
  ctx.lineWidth = u * 0.24;
  ctx.beginPath();
  ctx.moveTo(u * 0.10, u * 0.44);
  ctx.lineTo(u * 0.78, u * 0.30 - u * 0.14 * gait);
  ctx.stroke();

  // head from above: cap crown, then the brim as a wedge pointing where you are going
  ctx.beginPath();
  ctx.arc(u * 0.04, 0, u * 0.40, 0, 7);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = Math.max(0.7, u * 0.08);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(u * 0.30, -u * 0.26);
  ctx.quadraticCurveTo(u * 0.86, 0, u * 0.30, u * 0.26);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.stroke();

  // the can, and the plume when it is open
  ctx.save();
  ctx.translate(u * 0.82, u * 0.30 - u * 0.14 * gait);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, u * 0.22, 0, 7);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(0.6, u * 0.07);
  ctx.stroke();
  if (spraying) {
    ctx.fillStyle = color;
    for (let k = 0; k < 6; k++) {
      const pr = ((t * 6 + k * 0.17) % 1);
      const d = u * (0.16 + pr * 0.62);
      const off = Math.sin((t + k) * 19) * u * 0.22 * pr;
      ctx.globalAlpha = 0.5 * (1 - pr);
      ctx.beginPath();
      ctx.arc(d * 0.4, -d * 0.9 + off * 0.3, u * (0.06 + pr * 0.16), 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  ctx.restore();
}

/**
 * The pickup silhouettes, in one place, so the thing that appears in the toast is literally
 * the thing you just walked over. `u` is the drawing unit — one cell on the board, larger in
 * the toast. Colour is always GIFT; SHAPE is what says which one it is.
 */
function drawPickupGlyph(ctx, kind, cx, cy, u) {
  ctx.save();
  ctx.fillStyle = ROLE.gift;
  ctx.strokeStyle = 'rgba(10,12,18,0.8)';
  ctx.lineWidth = Math.max(1.2, u * 0.16);
  if (kind === 'spare') {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(cx - u * 0.4, cy - u * 0.7, u * 0.8, u * 1.5, u * 0.28);
    else ctx.rect(cx - u * 0.4, cy - u * 0.7, u * 0.8, u * 1.5);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(10,12,18,0.85)';
    ctx.fillRect(cx - u * 0.15, cy - u * 0.98, u * 0.3, u * 0.3);
  } else if (kind === 'smoke') {
    ctx.beginPath(); ctx.arc(cx, cy + u * 0.15, u * 0.72, 0, 7);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + u * 0.25, cy - u * 0.5);
    ctx.quadraticCurveTo(cx + u * 0.8, cy - u * 0.9, cx + u * 0.55, cy - u * 1.2);
    ctx.lineWidth = Math.max(1.2, u * 0.2);
    ctx.stroke();
  } else if (kind === 'patch') {
    // A roll of tape: the cover you lost, handed back.
    ctx.beginPath(); ctx.arc(cx, cy, u * 0.8, 0, 7);
    ctx.fill(); ctx.stroke();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath(); ctx.arc(cx, cy, u * 0.3, 0, 7); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  } else if (kind === 'clear') {
    // A bottle with a cross through it: the thing it removes is drawn on the thing that removes it.
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(cx - u * 0.52, cy - u * 0.5, u * 1.04, u * 1.3, u * 0.3);
    else ctx.rect(cx - u * 0.52, cy - u * 0.5, u * 1.04, u * 1.3);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(10,12,18,0.85)';
    ctx.fillRect(cx - u * 0.18, cy - u * 0.82, u * 0.36, u * 0.34);
    ctx.strokeStyle = '#ff5a3c';
    ctx.lineWidth = Math.max(1.4, u * 0.2);
    ctx.beginPath();
    ctx.moveTo(cx - u * 0.3, cy - u * 0.1); ctx.lineTo(cx + u * 0.3, cy + u * 0.55);
    ctx.moveTo(cx + u * 0.3, cy - u * 0.1); ctx.lineTo(cx - u * 0.3, cy + u * 0.55);
    ctx.stroke();
  } else if (kind === 'spike') {
    // A spike driven through a ring: the marked body, and the one thing that goes through it.
    ctx.strokeStyle = '#ff1f6a';
    ctx.lineWidth = Math.max(1.6, u * 0.22);
    ctx.beginPath(); ctx.arc(cx, cy + u * 0.08, u * 0.62, 0, 7); ctx.stroke();
    ctx.fillStyle = '#ff1f6a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - u * 1.02);
    ctx.lineTo(cx + u * 0.3, cy - u * 0.2);
    ctx.lineTo(cx, cy + u * 1.05);
    ctx.lineTo(cx - u * 0.3, cy - u * 0.2);
    ctx.closePath(); ctx.fill();
  } else if (kind === 'speed') {
    ctx.beginPath();
    ctx.moveTo(cx + u * 0.18, cy - u * 0.95);
    ctx.lineTo(cx - u * 0.42, cy + u * 0.05);
    ctx.lineTo(cx - u * 0.02, cy + u * 0.05);
    ctx.lineTo(cx - u * 0.2, cy + u * 0.95);
    ctx.lineTo(cx + u * 0.46, cy - u * 0.12);
    ctx.lineTo(cx + u * 0.06, cy - u * 0.12);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
  } else if (kind === 'sweep') {
    // A star: the one reward in the game you can only earn by planning the whole board.
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + k * Math.PI / 5;
      const r = k % 2 ? u * 0.42 : u * 1.0;
      if (k) ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      else ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill(); ctx.stroke();
  } else {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(cx - u * 0.95, cy - u * 0.66, u * 1.9, u * 0.8, u * 0.24);
    else ctx.rect(cx - u * 0.95, cy - u * 0.66, u * 1.9, u * 0.8);
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy + u * 0.14); ctx.lineTo(cx, cy + u * 0.95);
    ctx.lineWidth = Math.max(1.2, u * 0.24);
    ctx.stroke();
  }
  ctx.restore();
}

/* What each pickup IS, in the player's words. A power-up you cannot name is a power-up you
   cannot plan around, and the spare can has two outcomes so it needs two entries. */
/* Volfied's own list is six, and four of the six act on the ENEMIES rather than on the player.
   Ours were the other way round — a heart, a shield, an auto-complete — which is why they felt
   like stat bumps. These two are the missing half: one clears the board, one changes what the
   player can do with the rest of it. */
const SPEED_MULT = () => cfg('overclock_mult');

/* WHAT IT DOES, IN THE WORDS OF THE THING YOU ARE HOLDING. Two rules here, and the second one
   was being broken: a name has to say the effect, and the line under it has to be TRUE.
   The EMP said "nothing can see you for 3.5s" for its whole life. It does not do that. It stops
   every body on the board dead -- movement, bites, the warden's shot, the fuse and the cover
   timer all halt -- which is a far stronger effect than concealment and was being undersold by
   a description of a different power-up. A player who reads that line and then walks past a
   frozen drone expecting it not to notice them has been lied to by the game. */
const PICKUP_TEXT = {
  spare: ['SPARE CELL', 'One more heart'],
  shield: ['SPARE CELL', 'Shield \u2014 eats the next hit'],
  smoke: ['EMP', 'Everything on the board stops dead for 3.5s'],
  roller: ['AUTOROUTE', 'Cuts the shortest way home and seals'],
  patch: ['RESEAL', 'Your cover is full again'],
  sweep: ['CLEAN SWEEP', 'Every fixture fenced \u2014 heart and shield'],
  uncovered: ['COVER GONE', 'Ground you already hold is not safe any more'],
  // Both of these were silent, and a line that vanishes with no word on screen reads as a bug.
  severed: ['LINE CUT', 'It burned to your anchor. Ground lost, hearts kept'],
  freehit: ['FREE HIT', 'On the house. The next one costs a heart'],
  caged: ['CAGED', 'Boxed in. It holds only what you left it'],
  cutoff: ['CUT OFF', 'That whole side is yours, and all it held'],
  clear: ['PURGE', 'Every drone on the board, gone'],
  speed: ['OVERCLOCK', 'You cut half again as fast for the rest of the sector'],
  spike: ['SPIKE', 'Kills the marked body outright \u2014 the sector ends there'],
};

/* -------------------------------------------------------------------- level */

/* HOW MANY ITEMS A BOARD MAY CARRY, AND WHICH ONES.

   Measured before this existed: drops per board ran 1.10 in chapter one and 2.76 in chapter
   nine. That is backwards. The deeper the player goes the MORE help the game was handing out,
   which is why the late game stopped feeling like it was asking anything -- and it is also why
   the items stopped meaning much: an EMP you are given twice a board is scenery, an EMP you are
   given once in ten boards is a decision.

   Two rules, and they are separate on purpose:

   BUDGET decides how many. It falls from about two a board to about two every three boards, and
   the fractional part is dithered off the level number rather than rounded, so the average
   follows the curve instead of stepping down in visible shelves.

   FIT decides which. A board that has a cover gets the thing that refills covers; a crowded
   board gets the thing that clears bodies; a board asking for a long line gets the thing that
   makes lines cheap. An item that does not answer a question the board is actually asking is
   the "item for the sake of it" this pass exists to remove.

   A board that TEACHES an item is exempt from both: it always carries one, and it carries the
   one its card is about. */
const DROP_AT = { spare: 22, smoke: 33, roller: 83, patch: 151, speed: 264, clear: 347 };
/* board index -> the drop that board exists to teach */
const BRIEF_BY_ID_DROP = {};
for (const k of Object.keys(DROP_AT)) BRIEF_BY_ID_DROP[DROP_AT[k]] = k;
function dropBudget(idx) {
  const p = Math.min(1, idx / 499);
  const want = (1.95 + (0.60 - 1.95) * Math.pow(p, 0.85)) * cfg('drop_budget_scale');
  const whole = Math.floor(want);
  // deterministic dither: no RNG, so a board carries the same count every time it is opened
  const h = ((idx * 2654435761) >>> 0) % 1000;
  return whole + (h < Math.round((want - whole) * 1000) ? 1 : 0);
}
/* FIT, as a score rather than an if-chain. The first cut of this was a chain, and a chain has
   one winner: `guard` is set on nearly every board from chapter four on, so every board from
   chapter four on paid a RESEAL and the other five items effectively left the game -- 48 reseals
   and one purge in a chapter. Scoring every candidate and then breaking ties on the level number
   keeps the best-fitting item common without letting it become the only one. */
function dropFits(L, idx, enemies, nth) {
  const cands = [];
  const add = (k, w) => { if (idx >= DROP_AT[k]) cands.push([k, w]); };
  add('spare', 1.0 + (enemies >= 3 ? 0.5 : 0));
  add('smoke', 0.5 + enemies * 0.45);
  add('roller', (L.walls || []).length ? 0.4 + Math.min(1.4, (L.walls || []).length * 0.35) : 0);
  add('patch', L.guard ? 1.5 : 0.15);
  add('speed', 0.3 + Math.max(0, ((L.target || 60) - 68)) * 0.10);
  add('clear', enemies >= 3 ? 1.5 : 0.25);
  if (!cands.length) return null;   // nothing has been taught yet: place NOTHING
  // rotate through the field on a level-number offset so a board's SECOND item is never its
  // first one again, and so neighbouring boards do not all land on the same winner
  const total = cands.reduce((a, c) => a + c[1], 0);
  const h = (((idx + 1) * 2654435761 + (nth || 0) * 40503) >>> 0) % 10000 / 10000;
  let at = h * total;
  for (const [k, w] of cands) { at -= w; if (at <= 0) return k; }
  return cands[cands.length - 1][0];
}

function buildLevel(levelIdx) {
  const L = LEVELS[Math.min(levelIdx, LEVELS.length - 1)];
  const grid = new Uint8Array(GW * GH);
  const shapeFn = SHAPES[L.shape] || SHAPES.rect;
  const inside = new Uint8Array(GW * GH);
  let outside = 0;
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      if (shapeFn(x / (GW - 1), y / (GH - 1))) inside[i] = 1;
      else { grid[i] = WALL; outside++; }
    }
  }

  // The starting ring follows the SHAPE: a cell is painted if it is inside and something
  // outside (or off the board) sits within BORDER of it. On a plain rectangle this reproduces
  // the old ring exactly; on a donut it also lays a ring around the hole.
  for (let y = 0; y < GH; y++) {
    for (let x = 0; x < GW; x++) {
      const i = y * GW + x;
      if (!inside[i]) continue;
      // EUCLIDEAN, not Chebyshev. A square neighbourhood makes the ring 2.8 cells thick on a
      // diagonal edge and 2 on a straight one, and the extra cells stick out past the smooth
      // ring as a staircase. A round neighbourhood gives one uniform band all the way round.
      let edge = false;
      const R2 = BORDER * BORDER + 0.01;
      for (let dy = -BORDER; dy <= BORDER && !edge; dy++) {
        for (let dx = -BORDER; dx <= BORDER && !edge; dx++) {
          if (dx * dx + dy * dy > R2) continue;
          const ax = x + dx, ay = y + dy;
          if (ax < 0 || ay < 0 || ax >= GW || ay >= GH || !inside[ay * GW + ax]) edge = true;
        }
      }
      if (edge) grid[i] = CLAIMED;
    }
  }

  // Authored obstacles: [x, y, w, h, kind] in grid cells. They sit inside the play area,
  // block player and enemies alike, and shrink the denominator rather than the target.
  let walled = 0;
  const timed = [];
  const fixtures = [];
  // What a fenced-in fixture pays out. Authored per fixture where the level says so, and
  // otherwise a fixed rotation — a roll, never a random one, because a campaign board has to
  // be the same board every time it is opened.
  const DROPS = L.guard ? ['smoke', 'patch', 'spare'] : ['smoke', 'spare'];
  // Per-cell fixture kind, so a fixture can have a RULE and not just a skin. Until now all
  // five kinds were identical solid blocks with different paint, which is the whole reason
  // nobody could tell what any of them did.
  //   pipe / drain — solid, and it casts a shadow the searchlight cannot reach into.
  //   ac           — solid, casts a shadow, and its draft PUTS OUT a spark running your line.
  //   window       — solid, but transparent: the searchlight shines straight through it.
  //   scaffold     — you can WALK on it. Security cannot. It is painted ground from the
  //                  start, so it is the ONE fixture a line can seal on: a safe island
  //                  mid-board, and a second shore to run for.
  const kindAt = new Uint8Array(GW * GH);
  const KIND_ID = { pipe: 1, drain: 1, ac: 2, window: 3, scaffold: 4 };
  /* THE WARDEN'S VAULT. Volfied's third way to finish a stage is to kill the main enemy with a
     weapon, and the weapon lives in a block you have to enclose. Ours had nowhere to live: the
     warden motif only ever puts fixtures along the edges, and a block against the rail is half
     enclosed before the player starts -- which is exactly how boards 150, 250 and 300 were each
     ending in one three-second cut.
     So the board gets a block built for the job: small, dead centre, where the warden actually
     patrols. It is added to the level's own wall list before anything is built, so it is a real
     fixture in every respect -- it blocks, it is counted out of the denominator, and fencing it
     is the same act as fencing any other. */
  const walls = (L.walls || []).slice();
  if (L.bossTier) {
    const VW = 4, VH = 4;
    const vx = Math.round(GW / 2 - VW / 2), vy = Math.round(GH / 2 - VH / 2);
    const clash = walls.some((w) => !(vx + VW <= w[0] || w[0] + w[2] <= vx
                                   || vy + VH <= w[1] || w[1] + w[3] <= vy));
    if (!clash) walls.push([vx, vy, VW, VH, 'window', null, 'spike']);
  }
  walls.forEach((w, wi) => {
    const [wx, wy, ww, wh, kind, atPct, drop, cycle] = w;
    const kid = KIND_ID[kind] || 1;
    const cells = [];
    for (let y = Math.max(BORDER, wy); y < Math.min(GH - BORDER, wy + wh); y++) {
      for (let x = Math.max(BORDER, wx); x < Math.min(GW - BORDER, wx + ww); x++) {
        const i = y * GW + x;
        if (grid[i] !== EMPTY) continue;
        kindAt[i] = kid;
        if (kid === 4) { grid[i] = CLAIMED; continue; }   // scaffold: yours from the start
        grid[i] = WALL; walled++; cells.push(i);
      }
    }
    // A timed rect is in the DENOMINATOR from frame one and only becomes solid later —
    // otherwise the progress bar jumps at the exact moment the player is being surprised.
    const f = {
      x: wx, y: wy, w: ww, h: wh, kind, kid, atPct, cells,
      state: (atPct != null || cycle) ? 'hidden' : 'solid', t: 0,
      // PHASING. Volfied's blocks are not all permanent: some appear and disappear on a cycle,
      // which turns a wall into a timing puzzle. `cycle` is [solid, hidden] in seconds.
      cycle: cycle ? (Array.isArray(cycle) ? cycle : [cycle, cycle]) : null,
      phCells: null,
      // A scaffold is already yours to stand on, so there is nothing to fence in. Everything
      // else is a PRIZE once the level has taught the rule — L5 to L13 keep fixtures as pure
      // blockers, which is the job they were taught with, and L14 gives them a second one.
      prize: L.prizes === true && kid !== 4 && cells.length > 0,
      burst: false, burstT: 0,
      drop: drop || DROPS[wi % DROPS.length],
    };
    fixtures.push(f);
    if (atPct != null || cycle) {
      for (const i of cells) grid[i] = EMPTY;
      walled -= cells.length;      // still paintable, so still part of the work the target names
      timed.push(f);
    }
  });
  // Counted rather than assumed: with a shape, the playable area is whatever is inside the
  // mask and not part of the starting ring, minus whatever the fixtures took.
  let interior = 0;
  for (let i = 0; i < GW * GH; i++) if (grid[i] === EMPTY) interior++;

  // Authored spawns. The old build rolled these from a seeded RNG, which is generated level
  // content by the back door — and it also threw away the angle it computed, so every blot
  // travelled at exactly 45 degrees forever.
  // (20,1) is off the board on a circle, an arch and a skyline. Walk out from the top centre
  // for the nearest painted cell that actually touches unpainted ground.
  const findSpawn = () => {
    let best = null, bd = 1e9;
    for (let y = 0; y < GH; y++) {
      for (let x = 0; x < GW; x++) {
        const i = y * GW + x;
        if (grid[i] !== CLAIMED) continue;
        let touches = false;
        for (const [dx, dy] of DIRS4) {
          const ax = x + dx, ay = y + dy;
          if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
          if (grid[ay * GW + ax] === EMPTY) { touches = true; break; }
        }
        if (!touches) continue;
        const d = (x - GW / 2) * (x - GW / 2) + y * y * 2.2;   // prefer top-centre
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best || { x: Math.floor(GW / 2), y: BORDER - 1 };
  };
  const spawn = findSpawn();

  const freeCell = (x, y) => {
    const cx = Math.max(BORDER, Math.min(GW - BORDER - 1, Math.round(x)));
    const cy = Math.max(BORDER, Math.min(GH - BORDER - 1, Math.round(y)));
    if (grid[cy * GW + cx] === EMPTY) return { x: cx + 0.5, y: cy + 0.5 };
    for (let r = 1; r <= 8; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const ax = cx + dx, ay = cy + dy;
          if (ax < BORDER || ay < BORDER || ax >= GW - BORDER || ay >= GH - BORDER) continue;
          if (grid[ay * GW + ax] === EMPTY) return { x: ax + 0.5, y: ay + 0.5 };
        }
      }
    }
    return { x: cx + 0.5, y: cy + 0.5 };
  };

  // Threat identity lives on the ENEMY, not the level: the moment one board carries a live
  // drone and a free-hit dog, a per-level flag cannot express it.
  let droneN = 0;
  const enemies = promoteCrew(topUpCrew(crewOf(L), levelIdx, L, !!BRIEF_BY_ID_DROP[levelIdx]
    || !!(BRIEFS[levelIdx] && BRIEFS[levelIdx].length)), levelIdx).map((b, i) => {
    const e = {
      t: b.t || 'drone',
      verb: b.verb || ({
        drone: 'drift', hauler: 'drift', wasp: 'dart', tack: 'still', dog: 'lap', light: 'sweep',
        mite: 'dart', slug: 'drift', ember: 'drift',
      })[b.t || 'drone'],
      spd: b.spd ?? b.speed ?? L.espeed ?? 8,
      harm: b.harmless === true ? false : !L.harmless,
      free: b.free ?? !!L.freeHits,
      wob: i * 2.1, sparkCd: 0, seeds: 'body',
      // Volfied's second win condition needs to know which bodies count. Nothing is main
      // unless the level says so, so a lucky cut can never end a level by accident.
      main: b.main === true, boss: b.boss === true, outside: false,
      rad: b.boss === true ? BOSS_R0 + Math.max(0, (L.bossTier || 1) - 1) * BOSS_TIER_R
        : (b.t === 'hauler' ? HAULER_R : (VARIANT[b.t] ? VARIANT[b.t].rad : 0)),
      // Kept, because the shrink curve has to know where this warden STARTED, not where every
      // warden starts.
      rad0: b.boss === true ? BOSS_R0 + Math.max(0, (L.bossTier || 1) - 1) * BOSS_TIER_R : 0,
      shotEvery: Math.max(1.4, BOSS_SHOT - Math.max(0, (L.bossTier || 1) - 1) * BOSS_TIER_S),
      /* The FIRST shot comes fast, the rest on the tier's own interval. Measured: a warden
         guarding the centre body-checks a cut in about 1.3 seconds, and its gun was on a 1.7
         second fuse -- so the weapon the whole boss design is built around had never once
         fired. A boss whose threat is its body is a bigger drone, not a boss. */
      shotT: b.boss === true ? 0.8 : 0,
      turnT: b.t === 'wasp' ? WASP_TURN : 0,
      x: 0, y: 0, vx: 0, vy: 0,
    };

    e.seeds = VERB_SEEDS[e.verb] || 'body';

    if (e.t === 'tack') {
      // Dropped on open ground and never moved again. freeCell keeps it off the ring and out of
      // a fixture, so a tack is always a real obstruction rather than decoration on a wall.
      const at = freeCell(BORDER + b.fx * (GW - BORDER * 2), BORDER + b.fy * (GH - BORDER * 2));
      e.x = at.x; e.y = at.y;
      return e;
    }

    if (e.t === 'light') {
      e.pos = BORDER + (b.t0 ?? 0) * (GW - BORDER * 2 - 1);
      e.vel = Math.min(LIGHT_MAX_SPD, e.spd);
      e.width = b.width ?? 1.5;
      e.x = e.pos; e.y = GH / 2;
      return e;
    }

    if (e.t === 'dog') {
      // A dog spawns on CLAIMED ground, so it is authored by edge and position along it —
      // a fraction of the interior never is claimed.
      let cx, cy;
      if (b.edge === 'top') { cx = Math.round(BORDER + b.at * (GW - BORDER * 2 - 1)); cy = BORDER - 1; }
      else if (b.edge === 'bottom') { cx = Math.round(BORDER + b.at * (GW - BORDER * 2 - 1)); cy = GH - BORDER; }
      else if (b.edge === 'left') { cx = BORDER - 1; cy = Math.round(BORDER + b.at * (GH - BORDER * 2 - 1)); }
      else { cx = GW - BORDER; cy = Math.round(BORDER + b.at * (GH - BORDER * 2 - 1)); }
      e.x = cx + 0.5; e.y = cy + 0.5;
      e.hx = b.edge === 'left' ? 0 : (b.edge === 'right' ? 0 : (b.ccw ? -1 : 1));
      e.hy = b.edge === 'left' ? (b.ccw ? -1 : 1) : (b.edge === 'right' ? (b.ccw ? 1 : -1) : 0);
      e.cx = cx; e.cy = cy; e.fx = cx; e.fy = cy; e.tStep = 0;
      e.gx = -1; e.gy = -1; e.hunting = 0; e.retarget = 0;
      e.state = 'patrol'; e.alertT = 0; e.paw = [];
      e.grace = b.grace ?? DOG_MIN;
      return e;
    }

    const ang = (0.30 + ((droneN++ * 0.37) % 0.4)) * Math.PI / 2;  // 27deg..63deg, never axis-locked
    const at = freeCell(BORDER + b.fx * (GW - BORDER * 2), BORDER + b.fy * (GH - BORDER * 2));
    e.x = at.x; e.y = at.y;
    e.vx = b.dir[0] * Math.cos(ang) * e.spd;
    e.vy = b.dir[1] * Math.sin(ang) * e.spd;
    return e;
  });

  // THE OUTSIDE MARKER. Exactly one body on the board decides which side of a closed cut is
  // still the wild — Volfied's main enemy. It is a drone, because a dog runs on ground you
  // already own and a beam is not a body, and it is the one enemy that can never be fenced in.
  // VERB_SEEDS stays the authority on which bodies are "in the field" at all — a dog laps the
  // boundary and a beam is not a body, so neither can ever be the marker or be fenced in.
  /* WHO MAY HOLD GROUND: the steady bodies, never the darting ones. MEASURED on board 270: a
     mite promoted to holder -- a body that crosses the board in under two seconds AND decides
     ownership -- slipped into every pocket before it could be sealed, and a bot that was never
     once touched on a cut stood on the rail for eighty seconds finding nothing it could take.
     Volfied's split is the right one and it also reads: the big bracketed bodies hold the field,
     the small fast ones hunt your line. A dart is only ever seated when nothing else can be. */
  const canHold = (e) => e.seeds === 'body' && e.verb !== 'dart';
  const outsider = enemies.find((e) => e.boss) || enemies.find(canHold)
    || enemies.find((e) => e.seeds === 'body');
  if (outsider) { outsider.outside = true; outsider.holds = true; }

  /* THE REST OF THE HOLDERS, picked FARTHEST-APART-FIRST. Which bodies hold is not cosmetic:
     three holders sitting in one corner are one holder, and the five-second cut comes straight
     back. The boss (or the marker) is the first seat, and every further seat goes to whichever
     remaining body is furthest from the ones already chosen -- so the board opens with its
     holders spread across it, and driftStep keeps them that way. */
  const bodies = enemies.filter((e) => e.seeds === 'body');
  const wantHolders = holdersFor(levelIdx, bodies.length, L.bossTier || 0);
  const seats = bodies.filter(canHold);
  const held = enemies.filter((e) => e.holds);
  while (held.length < wantHolders) {
    let pick = null, bestD = -1;
    for (const e of seats) {
      if (e.holds) continue;
      let d = 1e9;
      for (const h of held) d = Math.min(d, (e.x - h.x) ** 2 + (e.y - h.y) ** 2);
      if (!held.length) d = 0;
      if (d > bestD) { bestD = d; pick = e; }
    }
    if (!pick) break;
    pick.holds = true; held.push(pick);
  }
  // The body the rule needs it to have. A warden already has a bigger one and keeps it.
  for (const e of held) e.rad = Math.max(e.rad, HOLD_R);

  const pickups = (L.pickups || []).map((pk) => {
    const at = freeCell(BORDER + pk.fx * (GW - BORDER * 2), BORDER + pk.fy * (GH - BORDER * 2));
    const gx = Math.floor(at.x), gy = Math.floor(at.y);
    return { i: gy * GW + gx, kind: pk.kind, taken: false, bob: ((gx * 7 + gy * 13) % 628) / 100 };
  });

  /* THE BUDGET, applied. A fixture that loses its prize is still a fixture -- it blocks exactly
     as it did, it just does not pay -- so thinning the payout never changes the shape of a board,
     only what the board hands you for solving it. Teaching boards keep theirs and get the kind
     their card is about; everything else is trimmed to the budget, nearest the middle first,
     because an item in a corner nobody routes through was not an item. */
  const taught = BRIEF_BY_ID_DROP[levelIdx];
  const budget = Math.max(taught ? 1 : 0, dropBudget(levelIdx));
  const fit = taught || dropFits(L, levelIdx, enemies.length) || 'spare';
  const prizeList = fixtures.filter((f) => f.prize);
  const cx = GW / 2, cy = GH / 2;
  prizeList.sort((a, b) => (Math.abs(a.x + a.w / 2 - cx) + Math.abs(a.y + a.h / 2 - cy))
                         - (Math.abs(b.x + b.w / 2 - cx) + Math.abs(b.y + b.h / 2 - cy)));
  let spent = 0;
  for (const pk of pickups) {
    if (spent < budget) { pk.kind = spent === 0 ? fit : dropFits(L, levelIdx, enemies.length, spent); spent++; }
    else pk.cut = true;
  }
  for (const f of prizeList) {
    if (spent < budget) { f.drop = spent === 0 ? fit : dropFits(L, levelIdx, enemies.length, spent); spent++; }
    else f.prize = false;
  }
  for (let k = pickups.length - 1; k >= 0; k--) if (pickups[k].cut) pickups.splice(k, 1);

  /* THE LIT BLOCK. Volfied holds its boss weapon in one block you have to enclose, and every
     warden board here now has one. It is placed on the fixture FURTHEST from the middle, not the
     nearest: a warden owns the centre of its arena, so the weapon that kills it has to be earned
     out at the edge, on a cut long enough for the warden to punish. */
  if (L.bossTier) {
    /* THE LIT BLOCK GOES WHERE THE WARDEN IS, not where it is safe.
       The first version put it on the fixture FURTHEST from the middle, reasoning that the
       weapon should be earned out at the edge. That is backwards: furthest from the middle is
       nearest the RAIL, and a block against the rail is the cheapest thing on the board to
       fence. Measured -- boards 150, 250 and 300 all ended in a single 2.3-second cut.
       The warden owns the centre, so the centre is where a block is dangerous to reach. */
    /* A BLOCK THE WARDEN CANNOT GUARD IS NOT A CHALLENGE, IT IS A SHORTCUT.
       Distance from the middle was still the wrong test: board 150 has two fixtures at exactly
       the same distance, the tie fell to array order, and the winner was a drain running along
       the top rail -- fenceable in one 3-second cut, which ended a chapter boss. What matters is
       not where a block sits relative to the centre but how far it is from the RAIL, because a
       block touching the rail is already half enclosed before the player starts.
       A block must stand clear of every rail by RAIL_CLEAR cells to be armed. If none does, this
       warden simply has no spike and is beaten the ordinary way -- not every boss should hand
       out the weapon that kills it. */
    /* The vault above already carries drop 'spike'; all that is left is to light it. A block
       touching the rail can never be the one -- that was the defect -- so the test is clearance
       from every rail rather than distance from the middle, and the vault is built to pass it. */
    const RAIL_CLEAR = 6;
    const clearOfRail = (f) => Math.min(
      f.x - BORDER, f.y - BORDER,
      (GW - BORDER) - (f.x + f.w), (GH - BORDER) - (f.y + f.h),
    ) >= RAIL_CLEAR;
    const armed = fixtures.filter((f) => clearOfRail(f) && (f.drop === 'spike' || f.prize));
    if (armed.length) {
      armed.sort((a, b) => (a.drop === 'spike' ? -1 : 0) - (b.drop === 'spike' ? -1 : 0)
        || (Math.abs(a.x + a.w / 2 - GW / 2) + Math.abs(a.y + a.h / 2 - GH / 2))
         - (Math.abs(b.x + b.w / 2 - GW / 2) + Math.abs(b.y + b.h / 2 - GH / 2)));
      armed[0].drop = 'spike';
      armed[0].prize = true;
      armed[0].spike = true;
    }
  }
  /* TOP UP. The budget could only ever take away, so the first fifty boards -- which have almost
     no prize fixtures, because a fixture does not start paying out until board fourteen -- ran at
     0.2 items a board while the curve was asking for nearly two. The early game is where the
     items are being TAUGHT; starving it is the one place the taper must not reach. */
  for (let k = spent; k < budget; k++) {
    // The top-up exists to keep the taught chapters from starving, not to hand a tutorial board
    // things it has not taught: before the first item's card the only items are authored ones.
    if (levelIdx < DROP_AT.spare && !taught) break;
    const kind = k === 0 ? fit : dropFits(L, levelIdx, enemies.length, k);
    if (!kind) break;
    const fx = 0.22 + ((levelIdx * 37 + k * 53) % 57) / 100;
    const fy = 0.20 + ((levelIdx * 61 + k * 29) % 60) / 100;
    const at = freeCell(BORDER + fx * (GW - BORDER * 2), BORDER + fy * (GH - BORDER * 2));
    const gx = Math.floor(at.x), gy = Math.floor(at.y);
    const i = gy * GW + gx;
    if (pickups.some((q) => q.i === i)) continue;
    pickups.push({ i, kind, taken: false, bob: ((gx * 7 + gy * 13) % 628) / 100 });
  }

  return {
    L, levelIdx, GH, grid, inside, outside, kindAt, interior, walled, timed, pickups,
    fixtures,
    shield: 0,
    // The cover. guardMax 0 means the level never asked for it and painted ground stays
    // unconditionally safe — every level authored before this rule existed still plays the
    // way it was tuned.
    /* x1.5, because every authored cover was tuned against a sector that ended in five
       seconds. A sector now runs 30 to 100, and the cover is there to punish standing still,
       not to put a clock on a player who is working the board. */
    guard: (L.guard || 0) * COVER_SCALE, guardMax: (L.guard || 0) * COVER_SCALE,
    guardOut: false, guardWarned: false,
    mains: enemies.filter((e) => e.main).length, splitWin: false, spikeWin: false, swept: false, caught: 0,
    puffs: [], smokeT: 0, heartPop: 0,
    fuseT: 0, fuseLen: -1, fuseCued: false, sparks: [],
    px: spawn.x, py: spawn.y,
    dir: { x: 0, y: 0 }, lastDir: { x: 0, y: 1 }, pending: null, touch: null, lastAxis: 'v',
    cutting: false, trail: [], corners: [], cutOrigin: null,
    enemies, hearts: 3, claimed: 0, pct: 0,
    phase: 'peek', peekT: 0,
    rewindAcc: 0, rewindSpeed: 0, moveAcc: 0, speedCur: SPEED_SAFE,
    flashes: [], sealCount: 0, invuln: 0, stuckT: 0, idleT: 0, inputLost: 0, paused: false,
    animT: 0, can: L.can || '#00EAFF', draftT: 0, shieldPop: 0, toast: null,
    slow: 0, slowBudget: SLOW_BUDGET, shake: 0, markerPulse: 0,
    winT: 0, winOrder: null, winIdx: 0, revealDone: false,
    mark: 0, pay: 0, payDoubled: false, cans: 0, revived: false, patchUsed: false,
    failCounted: false,
    // The board is built and painted, and then it WAITS. Nothing moves, nothing can bite, and
    // the card naming what is new sits on top of the board it is about to happen on — which is
    // the only place a rule is worth reading.
    brief: null, briefAt: 0,
    shots: [], bossRoom: 0, cage: 0, isDaily: false, t0: 0, streak: 0, fast: false,
    // Scratch, allocated once. closeLoop used to build ~12,000 throwaway arrays per seal.
    seen: new Uint8Array(GW * GH),
    stack: new Int32Array(GW * GH),
    comp: new Int32Array(GW * GH),
  };
}

/* --------------------------------------------------------------------- sfx */
/* Built on lib/sounds.js — one AudioContext for the whole app. A second one is a real
   iOS hazard, and MAJOR_PENTATONIC exists precisely so a rising ladder never sours. */
const cue = {
  seal(n, frac) {
    playSweep({ freq: scaleNote(Math.min(n, 12)), dur: 0.20 + frac * 0.30, type: 'triangle',
      volume: 0.09 + frac * 0.06 });
    playNoiseBurst({ dur: 0.10 + frac * 0.24, volume: 0.045 + frac * 0.07,
      filter: 'bandpass', freq: 3200, to: 700, q: 0.6 });
  },
  peel() { playNoiseBurst({ dur: 0.05, volume: 0.018, filter: 'highpass', freq: 4200 }); },
  /* The warden firing. Short, dry, and pitched under everything else so it reads as a machine
     rather than as a reward. */
  shot() {
    playSweep({ freq: 240, to: 90, dur: 0.14, type: 'sawtooth', volume: 0.06 });
  },
  /* A drone fenced in. Falling, not rising — it is a thing being shut in, not a prize. */
  caught() {
    playSweep({ freq: 620, to: 180, dur: 0.26, type: 'square', volume: 0.075 });
    playNoiseBurst({ dur: 0.16, volume: 0.05, filter: 'bandpass', freq: 1800, to: 400, q: 0.8 });
  },
  pick(step) {
    playSweep({ freq: scaleNote(step), dur: 0.16, type: 'triangle', volume: 0.10 });
    playSweep({ freq: scaleNote(step + 2), dur: 0.22, type: 'triangle', volume: 0.09, delay: 0.08 });
  },
  fuse() { playNoiseBurst({ dur: 0.22, volume: 0.035, filter: 'bandpass', freq: 1800, to: 700, q: 0.8 }); },
  winch() { playNoiseBurst({ dur: 0.5, volume: 0.05, filter: 'bandpass', freq: 300, to: 120, q: 1 }); },
  spark() {
    playSweep({ freq: 1400, to: 520, dur: 0.14, type: 'sawtooth', volume: 0.07 });
    playNoiseBurst({ dur: 0.25, volume: 0.05, filter: 'highpass', freq: 2600, to: 900 });
  },
  bark() {
    playSweep({ freq: 210, to: 120, dur: 0.09, type: 'sawtooth', volume: 0.09 });
    playSweep({ freq: 190, to: 110, dur: 0.11, type: 'sawtooth', volume: 0.08, delay: 0.13 });
  },
  peek() { playSweep({ freq: scaleNote(7), to: scaleNote(0), dur: 0.5, type: 'sine', volume: 0.05 }); },
  near() { playSweep({ freq: 140, to: 190, dur: 0.3, type: 'sine', volume: 0.045 }); },
  hit() {
    playSweep({ freq: 320, to: 90, dur: 0.28, type: 'sawtooth', volume: 0.10 });
    playNoiseBurst({ dur: 0.18, volume: 0.07, filter: 'lowpass', freq: 900, to: 200 });
    vibrate(60);
  },
  free() {
    playSweep({ freq: 460, to: 300, dur: 0.18, type: 'sine', volume: 0.065 });
    vibrate(10);
  },
  win() {
    [0, 2, 4, 7].forEach((st, i) => playSweep({ freq: scaleNote(st + 5), dur: 0.34,
      type: 'triangle', volume: 0.10, delay: i * 0.09 }));
  },
  lose() {
    [0, -2, -4].forEach((st, i) => playSweep({ freq: scaleNote(st), dur: 0.34,
      type: 'sine', volume: 0.09, delay: i * 0.13 }));
  },
};

/* -------------------------------------------------------------- shell bits */

/**
 * Every thumbnail in the shell is the SAME painter the board runs, so there are no assets and
 * the menu can never drift from the game. An unfinished piece shows concrete with the mural
 * ghosted through it; a finished one shows the mural whole, because that is the truth.
 */
function Thumb({ art, shape, revealed, w, h, dim = 1 }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return undefined;
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const draw = () => {
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const x = c.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    // A finished piece shows the mural; an unfinished one shows the wall and nothing else.
    if (revealed) paintArt(x, w, h, art);
    else paintWall(x, w, h);
    // Cut the thumbnail to the level's own shape with the SAME curve the board uses, so the
    // map shows a circle rather than a staircase.
    if (shape && shape !== 'rect') {
      x.globalCompositeOperation = 'destination-in';
      shapePath(x, shape, w, h, 0);
      x.fill('evenodd');
      // Then put the board's own NIGHT back behind it. Masking alone leaves transparent
      // pixels, and against a near-black shell a diamond reads as a hole rather than as a
      // shape standing on a ground — which is most of a hero image gone.
      x.globalCompositeOperation = 'destination-over';
      x.fillStyle = '#05070d';
      x.fillRect(0, 0, w, h);
      x.globalCompositeOperation = 'source-over';
      x.strokeStyle = 'rgba(255,255,255,0.20)';
      x.lineWidth = Math.max(1, Math.min(w, h) * 0.014);
      shapePath(x, shape, w, h, 0);
      x.stroke();
    }
    };
    draw();
    // A thumbnail painted before its picture had decoded kept the procedural stand-in for
    // good, so a map of five hundred stops showed the same pine forest over and over. Repaint
    // once the real one lands.
    const im = revealed ? muralImg(art) : null;
    if (im && !(im.complete && im.naturalWidth)) {
      const on = () => draw();
      im.addEventListener('load', on);
      return () => { im.removeEventListener('load', on); c.width = 0; c.height = 0; };
    }
    return () => { c.width = 0; c.height = 0; };
  }, [art, shape, revealed, w, h]);
  return <canvas ref={ref} style={{ width: w, height: h, display: 'block', opacity: dim }} />;
}

/* ------------------------------------------------------------------- shell UI */
/* The shell's palette and its four repeated atoms live at module scope on purpose: a component
   declared inside render is a new component type on every render, so React throws its state
   away each time and the lint rule that catches it is a hard error, not a style note. */
const SH = {
  ink: NEON.void, ink2: NEON.panel, paper: NEON.paper,
  p55: 'rgba(220,238,255,0.55)', p45: 'rgba(220,238,255,0.45)',
  p38: 'rgba(220,238,255,0.38)', p22: 'rgba(220,238,255,0.22)',
  p10: 'rgba(220,238,255,0.10)',
  // Wider tracking than a normal UI label, because the face is condensed and a condensed face
  // set tight reads as cramped rather than as technical.
  label: { fontSize: 11, fontWeight: 600, letterSpacing: '0.18em', textTransform: 'uppercase' },
};
const SHELL_FONT = "'Chakra Petch', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Inter, 'Segoe UI', Roboto, system-ui, sans-serif";
const CH_WORD = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN'];

/* Three squares. The rating has to be legible at 4px on a tile and at 7px on a gallery card,
   so it is a shape and a count, never a number and never a star nobody can count at a glance. */
function Marks({ n, size = 5, on = SH.paper }) {
  return (
    <span style={{ display: 'inline-flex', gap: 3, verticalAlign: 'middle' }}>
      {[0, 1, 2].map((k) => (
        <span key={k} style={{
          width: size, height: size, borderRadius: 1,
          background: k < n ? on : 'transparent',
          boxShadow: k < n ? 'none' : `inset 0 0 0 1px ${SH.p22}`,
        }} />
      ))}
    </span>
  );
}

function Pill({ onClick, tone, children, dim, wide }) {
  return (
    <button onClick={onClick} disabled={dim} style={{
      height: 34, padding: wide ? '0 18px' : '0 12px', borderRadius: 17,
      border: `1px solid ${tone ? 'transparent' : SH.p22}`,
      background: tone || 'transparent', color: tone ? SH.ink : SH.p55,
      fontFamily: SHELL_FONT, ...SH.label, fontSize: 10, cursor: dim ? 'default' : 'pointer',
      opacity: dim ? 0.4 : 1, display: 'inline-flex', alignItems: 'center', gap: 7,
      whiteSpace: 'nowrap', flex: 'none',
    }}>{children}</button>
  );
}

/* One piece, as an object. Used in the hero strip, the grid and nowhere else — which is what
   makes forty of them read as a campaign rather than as a spreadsheet. */
/* One stop on the route. Bigger than a grid tile because it is the only thing on its row, and
   it carries everything a player needs to decide: the picture if they have it, the number, the
   marks, and whether the piece is shut. */
function MapNode({ i, at, lv, locked, mark, isNext, onPick, nodeRef }) {
  const p = mapPt(i);
  return (
    <button
      ref={nodeRef}
      onClick={() => !locked && onPick()}
      disabled={locked}
      style={{
        position: 'absolute', left: p.x - MAP_R, top: p.y - MAP_R,
        width: MAP_R * 2, height: MAP_R * 2, borderRadius: MAP_R, padding: 0,
        overflow: 'visible', cursor: locked ? 'default' : 'pointer',
        background: 'transparent', border: 'none',
      }}
    >
      <span style={{
        position: 'absolute', inset: 0, borderRadius: MAP_R, overflow: 'hidden',
        display: 'block', background: '#0a0b10',
        border: isNext ? `2.5px solid ${lv.can}` : `1.5px solid ${SH.p22}`,
        boxShadow: isNext ? `0 0 0 6px ${lv.can}22, 0 10px 24px -12px ${lv.can}` : 'none',
      }}>
        <Thumb art={lv.art} shape={lv.shape} revealed={mark > 0} w={66} h={66}
          dim={locked ? 0.2 : 1} />
      </span>
      {locked ? (
        <span style={{
          position: 'absolute', inset: 0, display: 'flex',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={SH.p38} strokeWidth="2.4">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
      ) : (
        <span style={{
          position: 'absolute', left: -4, top: -4, minWidth: 24, height: 24, borderRadius: 12,
          padding: '0 6px', background: isNext ? lv.can : SH.ink, color: isNext ? SH.ink : SH.paper,
          border: `1.5px solid ${isNext ? lv.can : SH.p22}`,
          fontFamily: SHELL_FONT, fontSize: 11, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>{at + 1}</span>
      )}
      {!locked && mark > 0 && (
        <span style={{
          position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: -13,
        }}><Marks n={mark} size={5} on={lv.can} /></span>
      )}
      {isNext && (
        <span style={{
          position: 'absolute', top: MAP_R - 11, height: 22, padding: '0 9px', borderRadius: 11,
          ...(p.x > MAP_W / 2 ? { right: MAP_R * 2 + 9 } : { left: MAP_R * 2 + 9 }),
          background: lv.can, color: SH.ink,
          fontFamily: SHELL_FONT, fontSize: 9.5, fontWeight: 800, letterSpacing: '0.14em',
          display: 'flex', alignItems: 'center', whiteSpace: 'nowrap',
        }}>YOU ARE HERE</span>
      )}
    </button>
  );
}

function Tile({ i, locked, mark, isNext, lv, onPick }) {
  return (
    <button
      onClick={() => !locked && onPick()}
      disabled={locked}
      style={{
        position: 'relative', aspectRatio: '3 / 4', borderRadius: 8, padding: 0, width: '100%',
        overflow: 'hidden', cursor: locked ? 'default' : 'pointer',
        border: isNext ? `2px solid ${lv.can}` : `1px solid ${SH.p10}`,
        background: '#0a0b10',
      }}
    >
      <Thumb art={lv.art} shape={lv.shape} revealed={mark > 0} w={82} h={109}
        dim={locked ? 0.22 : 1} />
      <span style={{
        position: 'absolute', left: 0, right: 0, bottom: 0, height: 30,
        background: 'linear-gradient(to top, rgba(6,7,11,.92), transparent)',
      }} />
      <span style={{
        position: 'absolute', left: 6, bottom: 5, fontFamily: SHELL_FONT, fontSize: 11,
        fontWeight: 800, fontVariantNumeric: 'tabular-nums',
        color: locked ? SH.p22 : (isNext ? lv.can : SH.paper),
      }}>{String(i + 1).padStart(2, '0')}</span>
      {!locked && mark > 0 && (
        <span style={{ position: 'absolute', right: 6, bottom: 8 }}>
          <Marks n={mark} size={4} on={lv.can} />
        </span>
      )}
      {locked && (
        <span style={{
          position: 'absolute', inset: 0, display: 'flex',
          alignItems: 'center', justifyContent: 'center',
        }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={SH.p22} strokeWidth="2.4">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
        </span>
      )}
    </button>
  );
}

/* A chapter is one promise kept for ten to twenty boards. The header says which promise, how
   far in you are, and — when it is still shut — the one number that opens it. */
function ChapterHead({ c, k, got, span, open, accent }) {
  return (
    <div style={{ padding: '26px 20px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ ...SH.label, color: open ? SH.p45 : SH.p22 }}>CHAPTER {CH_WORD[k]}</span>
        <span style={{ flex: 1, height: 1, background: SH.p10 }} />
        <span style={{
          ...SH.label, color: open ? SH.p45 : SH.p22, fontVariantNumeric: 'tabular-nums',
        }}>{got} / {span}</span>
      </div>
      <div style={{
        fontSize: 21, fontWeight: 800, letterSpacing: '-0.015em', marginTop: 5,
        color: open ? SH.paper : SH.p38,
      }}>{c.name}</div>
      <div style={{ fontSize: 13.5, color: open ? SH.p45 : SH.p22, marginTop: 3, maxWidth: 330 }}>
        {open ? c.blurb : `Opens at piece ${String(c.from + 1).padStart(2, '0')}.`}
      </div>
      <div style={{ height: 3, borderRadius: 2, background: SH.p10, marginTop: 12, overflow: 'hidden' }}>
        <div style={{
          height: '100%', width: `${(got / span) * 100}%`, background: accent,
          borderRadius: 2, transition: 'width .3s ease',
        }} />
      </div>
    </div>
  );
}

/* The component side of glyphSVG: one wrapper, so there is exactly one drawing of each rule in
   the codebase. The markup is ours and static — no player input reaches it. */
function BriefGlyph({ id, size = 54 }) {
  return (
    <span style={{ display: 'block', flex: 'none' }}
      dangerouslySetInnerHTML={{ __html: glyphSVG(id, size) }} />
  );
}

/* What each rewarded placement is FOR, in the player's words, on the card that stands in for
   the video. Naming the reward on the card is the difference between "an ad" and "a trade". */
const REWARD_TEXT = {
  revive: ['ONE MORE HEART', 'Back on the same sector, where you left it'],
  cover: ['PATCH THE COVER', 'Full cover again, once per sector'],
  double: ['DOUBLE THE CELLS', 'Twice what this sector paid'],
  cans: ['FORTY CELLS', 'Straight into the wallet'],
  skip: ['SKIP THIS SECTOR', 'It stays unmarked in the book'],
};

/* The stand-in for a rewarded video. There is no ad network in this build, so this card is
   what plays — but the PLACEMENT around it is final: when it fires, what it costs, what it
   grants. Swapping it for a real rewarded call is one function (playRewarded). */
function AdCard({ S, FONT, kind }) {
  const t = REWARD_TEXT[kind] || ['REWARD', ''];
  return (
    <div style={{
      position: 'absolute', inset: 0, zIndex: 30, display: 'flex',
      alignItems: 'center', justifyContent: 'center', padding: 26,
      background: 'rgba(6,7,11,0.88)', backdropFilter: 'blur(8px)',
      WebkitBackdropFilter: 'blur(8px)', fontFamily: FONT, textAlign: 'center',
    }}>
      <div>
        <div style={{
          width: 58, height: 58, borderRadius: 29, margin: '0 auto 18px',
          border: '2px solid #bef0ff', display: 'flex', alignItems: 'center',
          justifyContent: 'center', color: '#bef0ff', fontSize: 20,
        }}>&#9654;</div>
        <div style={{
          fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em', color: S.paper,
        }}>{t[0]}</div>
        <div style={{ fontSize: 14, color: S.p45, marginTop: 6 }}>{t[1]}</div>
        <div style={{
          ...S.label, fontSize: 10, color: S.p22, marginTop: 22,
        }}>REWARDED VIDEO &middot; PLACEHOLDER</div>
      </div>
    </div>
  );
}

/**
 * A text heart renders as a different shape, weight and baseline on every platform and is the
 * single most dated element on a mobile HUD. One path instead.
 * A heart at rest is PAPER, never TEETH — teeth means AT RISK, and nothing is at risk while
 * you hold three. The spent slot stays, so losing one reads as loss rather than as a shorter row.
 */
function Heart({ held, last }) {
  const d = 'M12,20.5 C4,14.5 2.5,10.5 4.6,7.6 6.4,5.1 9.8,5.2 12,8.1 14.2,5.2 17.6,5.1 19.4,7.6 21.5,10.5 20,14.5 12,20.5 z';
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true"
      style={last ? { animation: 'heartPulse .9s ease-in-out infinite' } : undefined}>
      <path
        d={d}
        fill={held ? (last ? '#ff5a3c' : '#F2EFE6') : 'none'}
        stroke={held ? 'none' : 'rgba(242,239,230,0.20)'}
        strokeWidth="1.6"
      />
      {last && <style>{'@keyframes heartPulse{0%,100%{opacity:.7}50%{opacity:1}}'}</style>}
    </svg>
  );
}

/* ---------------------------------------------------------------- component */

export default function FoilCut() {
  const wrapRef = useRef(null);
  const boardRef = useRef(null);
  const canvasRef = useRef(null);
  const sRef = useRef(null);
  const gfxRef = useRef(null);
  const schemeRef = useRef('swipe');
  const rafRef = useRef(0);
  const lastRef = useRef(0);
  // revives spent on THIS attempt: the cap is per attempt, so it resets when a board opens
  const revivesRef = useRef(0);
  const levelRef = useRef(PLAYABLE ? Math.max(0, Math.min(LEVELS.length - 1, PLAYABLE.level | 0)) : 0);
  const pendingDimsRef = useRef(null);

  const [scheme, setScheme] = useState('swipe');
  const [screen, setScreen] = useState(PLAYABLE ? 'game' : 'home');
  // The wallet, and the two boosts you can arm before you walk onto a board. Both mirrored on
  // a ref because startLevel runs inside a useCallback the sim owns and must not re-create.
  // Lazy initialisers, not an effect: the linter is right that setState-in-effect is a smell,
  // and a wallet that renders as 0 for one frame before snapping up is a visible one.
  const [cans, setCans] = useState(() => readSave().cans);
  const [armed, setArmed] = useState({ shield: false, cover: false });
  const armedRef = useRef(armed);
  useEffect(() => { armedRef.current = armed; }, [armed]);
  /* THE SHIP. `rig` is what the hangar renders and `rakeRef` is what the pointer handler reads:
     the handler is installed once and must not be torn down and rebuilt every time the wallet
     changes, so the one fact it needs -- may this gesture be a diagonal -- lives on a ref. */
  const [rig, setRig] = useState(() => readRig(readSave().rig));
  const rakeRef = useRef(false);
  useEffect(() => { rakeRef.current = rigEffects(rig).diagonals; }, [rig]);
  const [adOverlay, setAdOverlay] = useState(null);
  // Opening a forty-stop route at the top and asking the player to find themselves is the one
  // thing a map can do worse than a grid.
  const dailyRef = useRef(false);
  const modeRef = useRef('classic');   // which of the three ways this board is being played
  const modeEntryRef = useRef(false);  // set for exactly one goLevel call, by startMode
  const hereRef = useRef(null);
  useEffect(() => {
    if (screen !== 'map' || !hereRef.current) return;
    hereRef.current.scrollIntoView({ block: 'center' });
  }, [screen]);
  const [sheet, setSheet] = useState(null);        // 'shop' | 'settings' | 'gallery' | null
  // Attempts per piece, this session only. A ref rather than state because the only place it
  // changes is inside syncHud, which already re-renders — and a counter that survives the app
  // being closed would turn "mercy after three tries" into "mercy for anyone patient".
  const failsRef = useRef({});
  const [opts, setOpts] = useState(() => ({ sound: true, haptics: true, ...readSave().opts }));
  const [noAds, setNoAdsNow] = useState(() => readSave().noAds);
  // Claims mutate the save from outside React; this is the one number that tells the shell
  // to read it again. Cheaper and far less error-prone than mirroring the whole save in state.
  const [bump, setBump] = useState(0);
  const [billing, setBilling] = useState(null);
  /* THE CONSENT GATE. A ship requirement wherever the EEA matrix applies, and the one piece of
     ad plumbing that can be built without a network: the choice is asked once, before anything
     is shown, and recorded. It is NOT enforced here, because there is nothing to enforce it
     on — and a gate that silently does nothing is worse than one that says so. */
  const [consent, setConsent] = useState(() => (PLAYABLE ? 'basic' : (readSave().opts.consent || null)));
  const setConsentTo = (v) => {
    sounds.tap();
    const next = { ...opts, consent: v };
    setOpts(next); writeSave({ opts: next });
    setConsent(v);
    track('consent_set', { choice: v });
  };

  /* Nothing here can be bought: there is no billing SDK in this build, and a prototype that
     mimics a purchase flow is worse than one that admits it cannot take money. The tap is
     wired, the SKU is named, and the sheet says plainly what is missing. */
  const buyPack = async (pack) => {
    sounds.tap();
    track('iap_tap', { sku: pack.id, price: pack.price });
    const n = native();
    if (!n || !n.buy) { setBilling(pack); return; }   // no store behind us: say so, grant nothing
    let res = null;
    try { res = await n.buy(pack.id); } catch { res = null; }
    if (!res || !res.ok) { track('iap_fail', { sku: pack.id, reason: (res && res.reason) || 'cancelled' }); return; }
    /* GRANT ONLY WHAT THE RECEIPT SAYS, and read ownership back from the store rather than
       assuming the call that returned ok also settled. Worm Maze sold nothing for months
       because Remove Ads read its ownership on the line after order() -- before the receipt
       existed -- so every purchase looked like it had failed. */
    const owned = (n.owned && n.owned()) || [];
    if (pack.id === 'noads' || owned.includes('noads')) writeSave({ noAds: true });
    if (pack.id === 'starter') { writeSave({ noAds: true }); addCans(400, 'iap_starter'); }
    const cells = { cans1: 300, cans2: 900, cans3: 2400 }[pack.id];
    if (cells) addCans(cells, 'iap_' + pack.id);
    setNoAdsNow(readSave().noAds);
    track('iap_ok', { sku: pack.id, price: pack.price });
  };

  /* Restore is not optional: both stores reject a build that sells a durable and gives the
     player no way to get it back on a new device. */
  /* CLAIMS. Every one of them pays from the SAVE, never from the React copy of the wallet --
     the same rule the win payout learned the hard way. */
  /* Entering a mode is entering a BOARD, not a menu. The depth it opens at is that mode's own
     -- Classic's frontier is irrelevant to it -- and modeRef is what startLevel reads, so it has
     to be set before goLevel and cleared by every path that returns to Classic. */
  const startMode = (id) => {
    const sv = readSave();
    if (!modeOpen(id, sv)) return;
    const depth = ((sv.modes || {})[id] || {}).maxLevel | 0;
    modeRef.current = id;
    modeEntryRef.current = true;
    track('mode_start', { mode: id, level: depth + 1 });
    goLevel(Math.min(depth, LEVELS.length - 1), false);
  };

  const claimStage = () => {
    const st = stageProgress(readSave());
    if (st.pendingStage < 0) return;
    sounds.tap(); vibrate(18);
    const paid = writeSave({ claimStage: st.pendingStage, cans: readSave().cans + st.pendingReward });
    setCans(paid.cans);
    setBump((b) => b + 1);
    track('stage_claim', { stage: st.pendingStage + 1, pay: st.pendingReward });
  };
  const claimAch = (a) => {
    if (!a.done || a.claimed) return;
    sounds.tap(); vibrate(18);
    const paid = writeSave({ claimAch: a.id, cans: readSave().cans + a.reward });
    setCans(paid.cans);
    setBump((b) => b + 1);
    track('ach_claim', { id: a.id, pay: a.reward });
  };
  const buySkin = (sk) => {
    const sv = readSave();
    if (sv.skins[sk.id]) { wearSkin(sk); return; }
    if ((sv.cans | 0) < sk.price) { setSheet('shop'); return; }
    sounds.tap(); vibrate(18);
    const paid = writeSave({ ownSkin: sk.id, skin: sk.id, cans: sv.cans - sk.price });
    setCans(paid.cans);
    setBump((b) => b + 1);
    track('skin_buy', { id: sk.id, price: sk.price });
  };
  const wearSkin = (sk) => {
    sounds.tap();
    writeSave({ skin: sk.id });
    setBump((b) => b + 1);
    track('skin_wear', { id: sk.id });
  };

  const restorePurchases = async () => {
    const n = native();
    if (!n || !n.restore) return;
    let owned = [];
    try { owned = await n.restore(); } catch { owned = []; }
    if (owned.includes('noads') || owned.includes('starter')) writeSave({ noAds: true });
    setNoAdsNow(readSave().noAds);
    track('iap_restore', { owned: owned.length });
  };

  /* ONE seam for every rewarded placement. There is no ad network wired into this build, so
     it stands in with a short, clearly-labelled placeholder — but the PLACEMENT is real: the
     moment it fires, what it costs, what it grants and the event it logs are all final, and
     swapping the stand-in for a real rewarded call is a one-function change. */
  const playRewarded = useCallback(async (kind) => {
    if (!LIVEOPS.rewarded) return false;
    track('rewarded_start', { placement: kind });
    const n = native();
    if (n && n.rewarded) {
      // A REAL ad can be declined, can fail to fill, and can be closed early. Only a completed
      // view grants -- the sibling games learned this the expensive way: "maxReady" is not
      // "an ad played", and granting on the call rather than on the completion callback pays
      // out for ads nobody watched.
      let ok = false;
      try { ok = await n.rewarded(kind); } catch { ok = false; }
      if (ok) track('rewarded_grant', { placement: kind });
      else track('rewarded_fail', { placement: kind });
      return ok;
    }
    // No network: the labelled stand-in, unchanged, so the web build still demonstrates the flow.
    setAdOverlay({ kind, t: Date.now() });
    await new Promise((r) => setTimeout(r, 1500));
    setAdOverlay(null);
    track('rewarded_grant', { placement: kind });
    return true;
  }, []);

  /* INTERSTITIAL, on the one moment the portfolio's evidence says to put it: leaving a finished
     sector. Depth, spacing and the minimum gap are all live values, and all three were unread
     until this call site existed. The gap is measured from the last interstitial, kept in a ref
     because a counter that resets on every launch serves half the ads it thinks it does --
     which is exactly the defect that cost JigArts its revenue. */
  const lastAdRef = useRef(0);
  const sinceAdRef = useRef(0);
  const maybeInterstitial = useCallback(async (level) => {
    const n = native();
    if (!n || !n.interstitial) return false;
    if (!AD_GATE.interstitial) return false;
    if (readSave().noAds) return false;
    if (level < AD_GATE.firstInterstitialAfterLevel) return false;
    sinceAdRef.current += 1;
    if (sinceAdRef.current < AD_GATE.everyN) return false;
    const gap = (Date.now() - lastAdRef.current) / 1000;
    if (lastAdRef.current && gap < AD_GATE.minGapSeconds) return false;
    let shown = false;
    try { shown = await n.interstitial(); } catch { shown = false; }
    if (shown) { lastAdRef.current = Date.now(); sinceAdRef.current = 0; track('interstitial_shown', { level }); }
    return shown;
  }, []);

  /* BANNER, gameplay only and never before the depth the evidence sets. A banner on a menu is
     a banner nobody is looking at, and a banner under a board the player is steering a line
     across is the one place it is worth the screen. */
  const syncBanner = useCallback((onBoard, level) => {
    const n = native();
    if (!n || !n.banner) return;
    const want = onBoard && AD_GATE.banner && !readSave().noAds
      && level >= AD_GATE.bannerFromLevel;
    try { n.banner(!!want); } catch { /* a banner that will not show must not break the board */ }
  }, []);

  /* Base every change off the SAVE, never off the React copy. The win payout is settled by
     the sim inside the rAF loop and goes straight to storage, so the component's number is
     stale from the instant a piece is won — and adding to a stale number does not add, it
     overwrites. Measured: a 24-can win followed by a doubling left the wallet 44 DOWN. */
  const addCans = useCallback((n, source) => {
    track(n >= 0 ? 'cans_earned' : 'cans_spent', { amount: Math.abs(n), source: source || 'unknown' });
    setCans(writeSave({ cans: Math.max(0, readSave().cans + n) }).cans);
  }, []);
  const [dims, setDims] = useState(null);
  // Read once, lazily. maxLevel used to be written only by startLevel, which never runs while
  // the player is on the home screen — so the shell always said "00 / 30".
  const [hud, setHud] = useState(() => ({
    pct: 0, target: LEVELS[0].target, hearts: 3, level: 0, phase: 'peek', reveal: false,
    split: false, spike: false, boxed: false, mark: 0, pay: 0, paid: false, swept: false, caught: 0,
      revived: false, patched: false, guardOut: false, brief: null, daily: false, streak: 0, maxLevel: readSave().maxLevel,
  }));
  const toShell = useCallback(async (k) => {
    sounds.tap();
    // The board is over: take the banner down first, then the interstitial, then the menu. In
    // that order, because an interstitial that opens over a live banner is the stacked-ad
    // rejection every store writes up, and a banner left behind on a menu is an impression
    // nobody looked at.
    syncBanner(false, 0);
    await maybeInterstitial(levelRef.current + 1);
    track('screen_view', { screen: k });
    // Everything the sim settled while the board was up — the gate, the wallet — is read back
    // here, because this and goLevel are the only two doors between the board and the shell.
    const sv = readSave();
    setHud((h) => ({ ...h, maxLevel: sv.maxLevel }));
    setCans(sv.cans);
    setScreen(k);
  }, []);

  useEffect(() => { schemeRef.current = scheme; }, [scheme]);
  useEffect(() => { levelRef.current = readSave().level; }, []);

  /* ---- measure: only the CELL SIZE comes from the viewport; the grid never changes ---- */
  useEffect(() => {
    const el = boardRef.current;
    if (!el || screen !== 'game') return undefined;
    let raf = 0;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return;
      // Both axes, so the board can never be taller than its container and get clipped —
      // which used to hide the border ring, and with it the ship's own spawn row.
      // Floor at 3, not 4: a floor the container cannot satisfy is how the board ends up
      // taller than its box and gets clipped — border ring, ship spawn row and all.
      const cell = Math.max(3, Math.floor(Math.min((r.width - 8) / GW, (r.height - 8) / GH)));
      // A short board area (landscape, a split view) drops the chips and hint and gives
      // that height back to the play surface, where it is worth more.
      const compact = r.height < 300;
      setDims((d) => {
        if (d && d.cell === cell && d.compact === compact) return d;
        // A banner or URL bar appearing mid-cut must not wipe the run — but only defer while
        // the CURRENT board still fits. A rotation has to apply now or the board is clipped.
        const curFits = d && GH * d.cell <= r.height - 8 && GW * d.cell <= r.width - 8;
        const s = sRef.current;
        if (curFits && s && (s.phase === 'play' || s.phase === 'rewind') && s.pct > 0) {
          pendingDimsRef.current = { cell, compact };
          return d;
        }
        return { cell, compact };
      });
    };
    // rAF does not fire in a hidden document, so a resize that lands while the app is
    // backgrounded (a rotation, a split view, a keyboard) would never be measured at all and
    // the board comes back clipped. Measure straight away in that case.
    const schedule = () => {
      cancelAnimationFrame(raf);
      if (typeof document !== 'undefined' && document.hidden) { measure(); return; }
      raf = requestAnimationFrame(measure);
    };
    measure();
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
    // Keyed on `screen`: the board only exists in the DOM while the game screen is up, so a
    // mount-only effect ran once against a null ref and never observed anything again.
  }, [screen]);

  /* -------------------------------------------------------------- graphics -- */

  /* A MODE RESHAPES THE BOARD, IT DOES NOT REPLACE IT. Every one of the five hundred sectors
     serves all three modes -- the geometry, the fixtures, the bodies and the picture are the same
     -- and only the WIN CONDITION moves. That is the whole reason a mode is cheap: it costs no
     level design at all, and it cannot drift from the campaign because it IS the campaign. */
  const applyMode = useCallback((s, mode) => {
    /* THE SKIN, applied where the board is built rather than where it is drawn: the trail, the
       head, the sealed edge and the win sweep all read s.can, so one assignment dresses every
       one of them. A cosmetic the player cannot see on the board is not a cosmetic. */
    const sk = skinById(readSave().skin);
    if (sk.id !== 'default') { s.can = sk.head; s.trailCan = sk.trail; s.skinStyle = sk.style; }
    const r = modeRules(mode, s.levelIdx);
    if (r.targetScale) s.L = { ...s.L, target: Math.round(s.L.target * r.targetScale) };
    if (r.guard != null) { s.guardMax = r.guard; s.guard = r.guard; }
    if (r.noPatch) s.patchUsed = true;          // the cover IS the clock in Rush; nothing refills it
    s.rushClock = !!r.clock;                    // ...and it runs while you cut, and seals pay none back
    if (r.seals != null) { s.sealsLeft = r.seals; s.sealsMax = r.seals; }
    s.mode = mode;
    return s;
  }, []);

  const startLevel = useCallback((idx) => {
    if (!dims) return;
    if (pendingDimsRef.current) {
      const d = pendingDimsRef.current;
      pendingDimsRef.current = null;
      levelRef.current = idx;
      setDims(d);           // re-enters through the effect below with the new geometry
      return;
    }
    levelRef.current = idx;

    const { cell } = dims;
    const W = GW * cell, H = GH * cell;
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

    // Release the previous level's pixels now rather than at the next major GC.
    const prev = gfxRef.current;
    if (prev) for (const c of [prev.art, prev.cover, prev.bg, prev.vig, prev.wallLayer, prev.blot, prev.blotSoft, prev.dog,
      prev.haul, prev.haulSoft, prev.wasp, prev.waspSoft, prev.ward, prev.wardSoft]) {
      if (c) { c.width = 0; c.height = 0; }
    }

    const surface = () => {
      const c = document.createElement('canvas');
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
      const cx = c.getContext('2d');
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);   // everything below stays in CSS/cell units
      return [c, cx];
    };

    const s = applyMode(buildLevel(idx), modeRef.current || 'classic');
    sRef.current = s;

    const [art, actx] = surface();
    const artIdx = LEVELS[Math.min(idx, LEVELS.length - 1)].art;
    paintArt(actx, W, H, artIdx);
    // The murals are images, so the first visit to a level can land before the file decodes.
    // Repaint and re-bake when it does, rather than baking the fallback in forever.
    if (!muralReady(artIdx) && murals[artIdx % murals.length]) {
      const im = murals[artIdx % murals.length];
      const onLoad = () => {
        const g2 = gfxRef.current;
        if (!g2 || g2.art !== art) return;
        paintArt(actx, W, H, artIdx);
        g2.bgDirty = true;
      };
      im.addEventListener('load', onLoad, { once: true });
    }

    const [cover, cctx] = surface();
    paintWall(cctx, W, H);

    // NO GHOST. With procedural gradients a faint ghost through the concrete made a cut a
    // decision; with a real photograph it gives the picture away, and the picture is the whole
    // reward. The wall is bare until it is painted.

    // THE STARTING RING IS NOT PAINTED YET. It used to be punched out of the cover, which
    // meant a two-cell frame of the photograph was on screen before the player had done
    // anything — the picture showing outside the part they had opened. It is walkable ground,
    // not their work, so it is drawn as a LEDGE in the fixture layer instead and the mural
    // stays completely hidden until a seal earns it.

    // Everything that touches the cover from now on erases rather than paints, so a punch can
    // be any shape — which is how the peeled edge gets to be soft without going transparent.
    cctx.globalCompositeOperation = 'destination-out';
    cctx.fillStyle = '#000';

    const [bg, bgctx] = surface();

    // Fixtures are baked into their own layer and composited during the bg bake, so they
    // cost nothing per frame. A timed rect re-bakes this layer when it lands.
    let wallLayer = null;
    // Always allocated: a shaped level needs this layer even with no fixtures on it.
    const [wl0] = surface();
    wallLayer = wl0;

    // Authoring guard: an enemy sealed inside a wall pocket makes that pocket permanently
    // unclaimable, and the level's target may then be impossible. Catch it here rather than
    // by playtesting twenty levels by hand.
    if (process.env.NODE_ENV !== 'production' && s.walled > 0) {
      const reach = new Uint8Array(GW * GH);
      const stk = [];
      for (let y = BORDER; y < GH - BORDER; y++) {
        for (let x = BORDER; x < GW - BORDER; x++) {
          const i = y * GW + x;
          if (s.grid[i] !== EMPTY || reach[i]) continue;
          const onEdge = x === BORDER || y === BORDER || x === GW - BORDER - 1 || y === GH - BORDER - 1;
          if (onEdge) { reach[i] = 1; stk.push(i); }
        }
      }
      while (stk.length) {
        const i = stk.pop(), x = i % GW, y = (i / GW) | 0;
        for (const [dx, dy] of DIRS4) {
          const ax = x + dx, ay = y + dy;
          if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
          const j = ay * GW + ax;
          if (!reach[j] && s.grid[j] === EMPTY) { reach[j] = 1; stk.push(j); }
        }
      }
      let pocket = 0;
      for (let i = 0; i < GW * GH; i++) if (s.grid[i] === EMPTY && !reach[i]) pocket++;
      const stranded = s.enemies.filter((e) => !reach[Math.floor(e.y) * GW + Math.floor(e.x)]).length;
      const maxPct = ((s.interior - (stranded ? pocket : 0)) / s.interior) * 100;
      if (maxPct < s.L.target + 5) {
        console.warn(`[FoilCut] level ${idx + 1} "${s.L.name}": max achievable `
          + `${maxPct.toFixed(1)}% vs target ${s.L.target}% — obstacles strand ${stranded} enemy/ies `
          + `in a ${pocket}-cell pocket.`);
      }
    }

    // Vignette baked at quarter resolution — a smooth radial upscales invisibly, and this
    // used to build a fresh gradient object every frame it was visible.
    const vig = document.createElement('canvas');
    vig.width = Math.max(16, Math.round(W / 4)); vig.height = Math.max(16, Math.round(H / 4));
    const vctx = vig.getContext('2d');
    vctx.save();
    vctx.translate(vig.width / 2, vig.height / 2);
    vctx.scale(1, vig.height / vig.width);
    const vg = vctx.createRadialGradient(0, 0, vig.width * 0.30, 0, 0, vig.width * 0.62);
    vg.addColorStop(0, 'rgba(255,0,60,0)');
    vg.addColorStop(1, 'rgba(255,0,60,1)');
    vctx.fillStyle = vg;
    vctx.fillRect(-vig.width, -vig.height, vig.width * 2, vig.height * 2);
    vctx.restore();

    // Blot sprites, baked once. Two variants: the real threat, and the harmless one that
    // teaches the flood-fill rule on the first two levels without ever costing a heart.
    // Security drone. Baked once: chassis, four arms, translucent rotor discs. The scanning
    // eye is drawn live in render() because it tracks the writer, which is the telegraph.
    const R = Math.ceil(cell * 2.6) + 2;
    const bakeDrone = (idle) => {
      const c = document.createElement('canvas');
      c.width = Math.round(R * 2 * dpr); c.height = Math.round(R * 2 * dpr);
      const x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.translate(R, R);
      const r = cell * 1.15;
      const arm = r * 1.5;

      const halo = x.createRadialGradient(0, 0, r * 0.8, 0, 0, r * 2.3);
      halo.addColorStop(0, idle ? 'rgba(120,132,160,0.22)' : 'rgba(255,90,60,0.34)');
      halo.addColorStop(1, 'rgba(255,90,60,0)');
      x.fillStyle = halo;
      x.beginPath(); x.arc(0, 0, r * 2.3, 0, 7); x.fill();

      x.lineCap = 'round';
      x.strokeStyle = '#20242f';
      x.lineWidth = Math.max(1.2, r * 0.26);
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        x.beginPath();
        x.moveTo(0, 0);
        x.lineTo(Math.cos(a) * arm, Math.sin(a) * arm);
        x.stroke();
      }
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        const px = Math.cos(a) * arm, py = Math.sin(a) * arm;
        x.fillStyle = 'rgba(190,205,230,0.30)';
        x.beginPath(); x.arc(px, py, r * 0.62, 0, 7); x.fill();
        x.strokeStyle = 'rgba(230,240,255,0.55)';
        x.lineWidth = Math.max(0.7, r * 0.09);
        x.beginPath(); x.arc(px, py, r * 0.62, 0, 7); x.stroke();
      }

      x.beginPath();
      if (x.roundRect) x.roundRect(-r * 0.72, -r * 0.60, r * 1.44, r * 1.20, r * 0.34);
      else x.rect(-r * 0.72, -r * 0.60, r * 1.44, r * 1.20);
      const body = x.createLinearGradient(0, -r * 0.6, 0, r * 0.6);
      body.addColorStop(0, idle ? '#4b5163' : '#3a3f52');
      body.addColorStop(1, '#14171f');
      x.fillStyle = body;
      x.fill();
      x.strokeStyle = idle ? 'rgba(150,160,190,0.55)' : ROLE.teeth;
      x.lineWidth = Math.max(1, r * 0.16);
      x.stroke();
      return c;
    };

    // Guard dog, seen from above: shoulders, haunches, a snout, and a collar light.
    const bakeDog = () => {
      const c = document.createElement('canvas');
      const DR = Math.ceil(cell * 2.2) + 2;
      c.width = Math.round(DR * 2 * dpr); c.height = Math.round(DR * 2 * dpr);
      const x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.translate(DR, DR);
      // READABILITY. The dog was a near-black silhouette with a faint halo, which is legible on
      // concrete and invisible the moment it walks onto a photograph — and it spends its whole
      // life on painted ground, which is to say on the photograph. It now carries a hard rim in
      // the threat colour and a body light enough to separate from a dark picture.
      const r = cell * 1.05;
      const halo = x.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 2.3);
      halo.addColorStop(0, 'rgba(255,90,60,0.42)');
      halo.addColorStop(1, 'rgba(255,90,60,0)');
      x.fillStyle = halo;
      x.beginPath(); x.arc(0, 0, r * 2.3, 0, 7); x.fill();
      // a hard dark seat under it so the rim never fights the picture behind
      x.fillStyle = 'rgba(8,10,16,0.72)';
      x.beginPath(); x.ellipse(0, 0, r * 1.55, r * 1.0, 0, 0, 7); x.fill();
      x.fillStyle = '#39404f';
      x.beginPath(); x.ellipse(-r * 0.25, 0, r * 0.95, r * 0.6, 0, 0, 7); x.fill();   // body
      x.beginPath(); x.ellipse(r * 0.62, 0, r * 0.45, r * 0.42, 0, 0, 7); x.fill();   // head
      x.beginPath(); x.ellipse(r * 1.0, 0, r * 0.3, r * 0.2, 0, 0, 7); x.fill();      // snout
      x.strokeStyle = '#39404f';
      x.lineWidth = Math.max(1, r * 0.22);
      x.lineCap = 'round';
      x.beginPath(); x.moveTo(-r * 1.05, 0); x.lineTo(-r * 1.5, -r * 0.35); x.stroke(); // tail
      x.fillStyle = '#4c5466';
      x.beginPath(); x.moveTo(r * 0.5, -r * 0.4); x.lineTo(r * 0.72, -r * 0.78); x.lineTo(r * 0.80, -r * 0.3); x.fill();
      x.beginPath(); x.moveTo(r * 0.5, r * 0.4); x.lineTo(r * 0.72, r * 0.78); x.lineTo(r * 0.80, r * 0.3); x.fill();
      // THE RIM. One unbroken outline in the threat colour: whatever is behind it, the shape
      // reads, and the colour says what the shape is for.
      x.strokeStyle = ROLE.teeth;
      x.lineWidth = Math.max(1.6, r * 0.2);
      x.lineJoin = 'round';
      x.beginPath(); x.ellipse(-r * 0.25, 0, r * 0.95, r * 0.6, 0, 0, 7); x.stroke();
      x.beginPath(); x.ellipse(r * 0.62, 0, r * 0.45, r * 0.42, 0, 0, 7); x.stroke();
      x.fillStyle = ROLE.teeth;
      x.beginPath(); x.arc(r * 0.72, -r * 0.12, r * 0.16, 0, 7); x.fill();              // eye
      return { c, R: DR };
    };

    // THREE MORE SILHOUETTES. Until this pass the hauler, the wasp and the warden were the drone
    // sprite at another size, which is exactly the complaint: you cannot tell what the thing
    // patrolling the edge IS. A threat has to be nameable from across the board, so each one now
    // owns a shape. All four are authored to the same canvas extent (~2.44 cells) so the drawn
    // size stays a decision render() makes, not an accident of how big the artwork happened to be.

    // Hauler: a tracked machine. Two heavy treads, a squat chassis, hazard chevrons. It is drawn
    // at the footprint it actually blocks, so the dashed clearance ring hugs the metal instead of
    // floating somewhere out past it.
    const bakeHauler = (idle) => {
      const c = document.createElement('canvas');
      c.width = Math.round(R * 2 * dpr); c.height = Math.round(R * 2 * dpr);
      const x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.translate(R, R);
      const u = cell;
      const rim = idle ? 'rgba(150,160,190,0.55)' : ROLE.teeth;
      const halo = x.createRadialGradient(0, 0, u * 1.2, 0, 0, u * 2.6);
      halo.addColorStop(0, idle ? 'rgba(120,132,160,0.20)' : 'rgba(255,90,60,0.30)');
      halo.addColorStop(1, 'rgba(255,90,60,0)');
      x.fillStyle = halo;
      x.beginPath(); x.arc(0, 0, u * 2.6, 0, 7); x.fill();
      const box = (bx, by, bw, bh, rr) => {
        x.beginPath();
        if (x.roundRect) x.roundRect(bx, by, bw, bh, rr); else x.rect(bx, by, bw, bh);
      };
      for (const sg of [-1, 1]) {
        box(sg > 0 ? u * 0.95 : -u * 2.0, -u * 1.35, u * 1.05, u * 2.7, u * 0.26);
        x.fillStyle = '#12151d'; x.fill();
        x.strokeStyle = rim; x.lineWidth = Math.max(1.2, u * 0.16); x.stroke();
      }
      x.strokeStyle = 'rgba(190,205,230,0.28)';
      x.lineWidth = Math.max(0.8, u * 0.1);
      for (let k = -4; k <= 4; k++) {
        const ty = k * u * 0.3;
        for (const sg of [-1, 1]) {
          x.beginPath();
          x.moveTo(sg * u * 1.06, ty); x.lineTo(sg * u * 1.89, ty);
          x.stroke();
        }
      }
      box(-u, -u * 2.05, u * 2, u * 4.1, u * 0.3);
      const body = x.createLinearGradient(0, -u * 2, 0, u * 2);
      body.addColorStop(0, idle ? '#4b5163' : '#3a3f52');
      body.addColorStop(1, '#14171f');
      x.fillStyle = body; x.fill();
      x.strokeStyle = rim; x.lineWidth = Math.max(1.4, u * 0.2); x.stroke();
      x.strokeStyle = idle ? 'rgba(150,160,190,0.4)' : 'rgba(255,209,102,0.8)';
      x.lineWidth = Math.max(1.2, u * 0.18);
      x.lineJoin = 'round';
      for (let k = 0; k < 3; k++) {
        const cy = -u * 0.95 + k * u * 0.95;
        x.beginPath();
        x.moveTo(-u * 0.66, cy + u * 0.34);
        x.lineTo(0, cy - u * 0.26);
        x.lineTo(u * 0.66, cy + u * 0.34);
        x.stroke();
      }
      return c;
    };

    // Wasp: a dart. Nose forward, wings swept back, a banded abdomen. render() turns it to its
    // heading, so the thing that changes direction every three quarters of a second is the one
    // piece of artwork on the board that is always pointing at where it is going.
    const bakeWasp = (idle) => {
      const c = document.createElement('canvas');
      c.width = Math.round(R * 2 * dpr); c.height = Math.round(R * 2 * dpr);
      const x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.translate(R, R);
      const u = cell;
      const rim = idle ? 'rgba(150,160,190,0.6)' : ROLE.teeth;
      const halo = x.createRadialGradient(0, 0, u * 0.6, 0, 0, u * 2.3);
      halo.addColorStop(0, idle ? 'rgba(120,132,160,0.22)' : 'rgba(255,90,60,0.36)');
      halo.addColorStop(1, 'rgba(255,90,60,0)');
      x.fillStyle = halo;
      x.beginPath(); x.arc(0, 0, u * 2.3, 0, 7); x.fill();
      x.fillStyle = 'rgba(190,205,230,0.4)';
      x.strokeStyle = 'rgba(230,240,255,0.78)';
      x.lineWidth = Math.max(0.9, u * 0.13);
      x.lineJoin = 'round';
      for (const sg of [-1, 1]) {
        x.beginPath();
        x.moveTo(u * 0.7, sg * u * 0.25);
        x.lineTo(-u * 1.3, sg * u * 2.0);
        x.lineTo(-u * 0.15, sg * u * 0.55);
        x.closePath();
        x.fill(); x.stroke();
      }
      x.beginPath();
      x.moveTo(u * 2.4, 0);
      x.lineTo(u * 0.5, -u * 0.72);
      x.lineTo(-u * 1.5, -u * 0.5);
      x.lineTo(-u * 1.5, u * 0.5);
      x.lineTo(u * 0.5, u * 0.72);
      x.closePath();
      const body = x.createLinearGradient(0, -u * 0.8, 0, u * 0.8);
      body.addColorStop(0, idle ? '#4b5163' : '#3a3f52');
      body.addColorStop(1, '#14171f');
      x.fillStyle = body; x.fill();
      x.strokeStyle = rim; x.lineWidth = Math.max(1.2, u * 0.18);
      x.lineJoin = 'round'; x.stroke();
      x.fillStyle = idle ? 'rgba(150,160,190,0.5)' : 'rgba(255,209,102,0.85)';
      for (let k = 0; k < 2; k++) {
        x.fillRect(-u * (1.1 - k * 0.5), -u * 0.5, u * 0.22, u);
      }
      return c;
    };

    // Warden: an armoured drum. Six plates, a heavy rim, and a shuttered aperture in the middle —
    // the hole the shots come out of. Nothing else on the board is a hexagon, which is the point:
    // a chapter boss should not be a bigger version of a thing you already beat.
    const bakeWarden = (idle) => {
      const c = document.createElement('canvas');
      c.width = Math.round(R * 2 * dpr); c.height = Math.round(R * 2 * dpr);
      const x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      x.translate(R, R);
      const u = cell;
      const rim = idle ? 'rgba(150,160,190,0.6)' : ROLE.teeth;
      const hex = (rad, rot) => {
        x.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = rot + k * Math.PI / 3;
          const px = Math.cos(a) * rad, py = Math.sin(a) * rad;
          if (k) x.lineTo(px, py); else x.moveTo(px, py);
        }
        x.closePath();
      };
      const halo = x.createRadialGradient(0, 0, u * 1.4, 0, 0, u * 2.6);
      halo.addColorStop(0, idle ? 'rgba(120,132,160,0.24)' : 'rgba(255,90,60,0.38)');
      halo.addColorStop(1, 'rgba(255,90,60,0)');
      x.fillStyle = halo;
      x.beginPath(); x.arc(0, 0, u * 2.6, 0, 7); x.fill();
      hex(u * 2.42, 0);
      const body = x.createLinearGradient(0, -u * 2.4, 0, u * 2.4);
      body.addColorStop(0, idle ? '#4b5163' : '#434a5f');
      body.addColorStop(1, '#101319');
      x.fillStyle = body; x.fill();
      x.strokeStyle = rim; x.lineWidth = Math.max(1.8, u * 0.26);
      x.lineJoin = 'round'; x.stroke();
      // plate seams, so the drum reads as armour and not as a coloured hexagon
      x.strokeStyle = 'rgba(10,12,18,0.7)';
      x.lineWidth = Math.max(1, u * 0.14);
      for (let k = 0; k < 6; k++) {
        const a = k * Math.PI / 3;
        x.beginPath();
        x.moveTo(Math.cos(a) * u * 0.95, Math.sin(a) * u * 0.95);
        x.lineTo(Math.cos(a) * u * 2.35, Math.sin(a) * u * 2.35);
        x.stroke();
      }
      hex(u * 1.5, Math.PI / 6);
      x.strokeStyle = 'rgba(190,205,230,0.3)';
      x.lineWidth = Math.max(0.9, u * 0.12);
      x.stroke();
      // the aperture
      x.fillStyle = '#0a0c12';
      x.beginPath(); x.arc(0, 0, u * 0.92, 0, 7); x.fill();
      x.strokeStyle = rim; x.lineWidth = Math.max(1.4, u * 0.2);
      x.beginPath(); x.arc(0, 0, u * 0.92, 0, 7); x.stroke();
      x.fillStyle = idle ? 'rgba(150,160,190,0.55)' : 'rgba(255,90,60,0.85)';
      for (let k = 0; k < 6; k++) {
        const a = k * Math.PI / 3 + 0.3;
        x.beginPath();
        x.moveTo(0, 0);
        x.lineTo(Math.cos(a) * u * 0.86, Math.sin(a) * u * 0.86);
        x.lineTo(Math.cos(a + 0.5) * u * 0.86, Math.sin(a + 0.5) * u * 0.86);
        x.closePath(); x.fill();
      }
      x.fillStyle = '#0a0c12';
      x.beginPath(); x.arc(0, 0, u * 0.3, 0, 7); x.fill();
      return c;
    };

    const dogSpr = bakeDog();

    const cv = canvasRef.current;
    if (cv) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
    }

    gfxRef.current = {
      art, cover, cctx, bg, bgctx, vig, wallLayer, cell, W, H, dpr,
      blot: bakeDrone(false), blotSoft: bakeDrone(true), blotR: R,
      haul: bakeHauler(false), haulSoft: bakeHauler(true),
      wasp: bakeWasp(false), waspSoft: bakeWasp(true),
      ward: bakeWarden(false), wardSoft: bakeWarden(true),
      dog: dogSpr.c, dogR: dogSpr.R,
      ctx: cv ? cv.getContext('2d') : null,
      bgDirty: true,
    };

    // BOOSTS, spent the moment the board opens rather than at the moment they are armed —
    // a player who arms a shield and then backs out of the level has not bought anything.
    /* THE RIG, applied once, at the only moment a board's numbers are still being decided.
       Everything the hangar sells lands here or is read live from s.rig, so there is exactly
       one place to look for "why is this board different from the authored one". */
    const rig = rigEffects(readSave().rig);
    s.rig = rig;
    s.hearts += rig.hearts;
    if (rig.shields) s.shield = 1;
    s.wardLeft = rig.shieldRegrows ? 1 : 0;

    const use = armedRef.current;
    if (use.shield || use.cover) {
      let spend = 0;
      if (use.shield) { s.shield = 1; spend += CANS.shieldCost; }
      if (use.cover && s.guardMax > 0) { s.guard = s.guardMax * cfg('cover_boost_mult'); spend += CANS.coverCost; }
      if (spend) {
        const left = Math.max(0, readSave().cans - spend);
        writeSave({ cans: left });
        setCans(left);
      }
      setArmed({ shield: false, cover: false });
    }

    s.isDaily = !!dailyRef.current;
    // Only the cards this player has not read, in the order the board brings them.
    const sv0 = readSave();
    const queue = (BRIEFS[idx] || []).filter((b) => !sv0.seen[b.id]);
    s.brief = queue.length ? queue : null;
    s.t0 = (typeof performance !== 'undefined') ? performance.now() : 0;
    track('level_start', {
      level: idx + 1, chapter: chapterOf(idx) + 1, daily: !!dailyRef.current,
      target: s.L.target, guard: s.guardMax, boss: s.enemies.some((e) => e.boss),
      shield: !!s.shield, cans: sv0.cans, briefs: queue.length,
    });

    bakeFixtures(s, gfxRef.current);

    setHud({
      pct: 0, target: s.L.target, hearts: s.hearts, level: idx, phase: 'peek', reveal: false,
      split: false, spike: false, boxed: false, mark: 0, pay: 0, paid: false, swept: false, caught: 0,
      revived: false, patched: false, guardOut: false, brief: null, daily: false, streak: 0, maxLevel: readSave().maxLevel,
    });
    cue.peek();
    render(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dims]);

  // Restart into the level the player is ON — a resize used to send them back to level 1,
  // which is progress moving backwards.
  useEffect(() => { if (dims) startLevel(levelRef.current); }, [dims, startLevel]);

  /* -------------------------------------------------------------- sim ---- */

  /* Draws every fixture that is currently solid. Called once at level start and again the
     moment a timed rect lands. `kind` is paint only — it can never change what is solid. */
  const bakeFixtures = (s, g) => {
    if (!g || !g.wallLayer) return;
    const cell = g.cell;
    const wctx = g.wallLayer.getContext('2d');
    wctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    wctx.clearRect(0, 0, g.W, g.H);

    // Everything outside the level's shape is not wall at all — it is the night behind it.
    // Drawn as row runs so an arbitrary mask costs a few dozen rects, not 2240.
    if (s.outside > 0) {
      // Fill the whole frame with night, then cut the level's shape out of it with the REAL
      // curve. Drawing the cell mask directly is what turned every circle into a staircase.
      wctx.save();
      wctx.fillStyle = '#05070d';
      wctx.fillRect(0, 0, g.W, g.H);
      wctx.globalCompositeOperation = 'destination-out';
      shapePath(wctx, s.L.shape, g.W, g.H, cell * 0.5);
      wctx.fill('evenodd');
      wctx.restore();
      // a lit lip along the wall's own edge, so the boundary reads as a physical edge
      wctx.save();
      wctx.strokeStyle = 'rgba(0,234,255,0.34)';
      wctx.lineWidth = Math.max(1.2, cell * 0.26);
      shapePath(wctx, s.L.shape, g.W, g.H, cell * 0.5);
      wctx.stroke();
      wctx.strokeStyle = 'rgba(0,0,0,0.45)';
      wctx.lineWidth = Math.max(1, cell * 0.12);
      shapePath(wctx, s.L.shape, g.W, g.H, cell * 0.5 + Math.max(1.2, cell * 0.26) * 0.7);
      wctx.stroke();
      wctx.restore();
    }
    // The ledge: the band of ground you start on. Concrete-coloured rather than mural, with a
    // lit inner edge, so "where can I walk" is answered without giving the picture away.
    wctx.save();
    wctx.lineJoin = 'round';
    const ledgeBand = (ctx2, lw, style) => {
      ctx2.lineWidth = lw;
      ctx2.strokeStyle = style;
      if (s.L.shape && s.L.shape !== 'rect') {
        shapePath(ctx2, s.L.shape, g.W, g.H, 0);
        ctx2.stroke();
      } else {
        ctx2.beginPath();
        ctx2.rect(BORDER * cell - lw / 2 + 0.5, BORDER * cell - lw / 2 + 0.5,
          g.W - BORDER * cell * 2 + lw - 1, g.H - BORDER * cell * 2 + lw - 1);
        ctx2.stroke();
      }
    };
    // The rail you stand on. Dark chassis with a lit inner edge, because "where am I safe" has
    // to be answerable in peripheral vision while the eye is on the cut.
    ledgeBand(wctx, BORDER * cell * 2, 'rgba(12,20,31,0.95)');
    ledgeBand(wctx, Math.max(1.4, cell * 0.34), 'rgba(0,234,255,0.30)');
    ledgeBand(wctx, Math.max(1, cell * 0.14), 'rgba(0,234,255,0.60)');
    wctx.save();
    wctx.globalCompositeOperation = 'destination-out';
    ledgeBand(wctx, Math.max(1, cell * 0.12), 'rgba(0,0,0,1)');
    wctx.restore();
    wctx.restore();

    for (const f of s.fixtures) {
      const { x: wx, y: wy, w: ww, h: wh, kind } = f;
      if (f.state !== 'solid') continue;
      // A burst fixture is GONE: no paint, no shadow, and the cover over its footprint has
      // already been punched, so what stands there now is the picture.
      if (f.burst) continue;
      const x0 = Math.max(BORDER, wx) * cell;
      const y0 = Math.max(BORDER, wy) * cell;
      const x1 = Math.min(GW - BORDER, wx + ww) * cell;
      const y1 = Math.min(GH - BORDER, wy + wh) * cell;
      const bw = x1 - x0, bh = y1 - y0;
      if (bw <= 0 || bh <= 0) continue;
      wctx.save();

      if (kind === 'pipe' || kind === 'drain') {
        // A CONDUIT, not a downpipe. Same read as the old cylinder -- the form comes from the
        // highlight down its spine rather than from its outline -- except the highlight is now
        // light being carried rather than light being reflected.
        const horiz = bw > bh;
        const g2 = horiz
          ? wctx.createLinearGradient(0, y0, 0, y1)
          : wctx.createLinearGradient(x0, 0, x1, 0);
        g2.addColorStop(0, '#080C14');
        g2.addColorStop(0.30, '#1B2636');
        g2.addColorStop(0.46, '#2E4358');
        g2.addColorStop(0.72, '#141C28');
        g2.addColorStop(1, '#070A11');
        wctx.fillStyle = g2;
        wctx.fillRect(x0, y0, bw, bh);
        // the light pipe
        const lg = horiz
          ? wctx.createLinearGradient(0, y0, 0, y1)
          : wctx.createLinearGradient(x0, 0, x1, 0);
        lg.addColorStop(0, 'rgba(0,234,255,0)');
        lg.addColorStop(0.44, 'rgba(0,234,255,0.55)');
        lg.addColorStop(0.5, 'rgba(160,250,255,0.85)');
        lg.addColorStop(0.56, 'rgba(0,234,255,0.55)');
        lg.addColorStop(1, 'rgba(0,234,255,0)');
        wctx.fillStyle = lg;
        wctx.fillRect(x0, y0, bw, bh);
        // clamps, which also break the light pipe into segments
        wctx.fillStyle = '#05080E';
        if (horiz) {
          for (let xx = x0 + bw * 0.12; xx < x1 - bw * 0.05; xx += Math.max(cell * 3, bw * 0.32)) {
            wctx.fillRect(xx, y0 - cell * 0.18, cell * 0.5, bh + cell * 0.36);
          }
        } else {
          for (let yy = y0 + bh * 0.12; yy < y1 - bh * 0.05; yy += Math.max(cell * 3, bh * 0.32)) {
            wctx.fillRect(x0 - cell * 0.18, yy, bw + cell * 0.36, cell * 0.5);
          }
        }
      } else if (kind === 'window') {
        // A LIVE PANEL. It has to keep reading as glass, because glass is the one fixture that
        // throws no searchlight shadow and that difference is a rule the player relies on.
        wctx.fillStyle = '#05080F';
        wctx.fillRect(x0, y0, bw, bh);
        const g2 = wctx.createLinearGradient(x0, y0, x1, y1);
        g2.addColorStop(0, 'rgba(0,234,255,0.26)');
        g2.addColorStop(0.42, 'rgba(0,120,190,0.07)');
        g2.addColorStop(1, 'rgba(168,233,255,0.20)');
        wctx.fillStyle = g2;
        wctx.fillRect(x0, y0, bw, bh);
        // panel rows, so it reads as a screen and not as a pane
        wctx.fillStyle = 'rgba(0,234,255,0.10)';
        for (let yy = y0 + bh * 0.1; yy < y1; yy += Math.max(2, cell * 0.5)) {
          wctx.fillRect(x0 + bw * 0.06, yy, bw * 0.88, Math.max(1, cell * 0.14));
        }
        wctx.strokeStyle = '#1d2a3a';
        wctx.lineWidth = Math.max(1.5, cell * 0.34);
        wctx.strokeRect(x0, y0, bw, bh);
        wctx.strokeStyle = 'rgba(0,234,255,0.45)';
        wctx.lineWidth = Math.max(1, cell * 0.14);
        wctx.strokeRect(x0, y0, bw, bh);
        wctx.lineWidth = Math.max(1, cell * 0.18);
        wctx.strokeStyle = '#1d2a3a';
        wctx.beginPath();
        wctx.moveTo(x0 + bw / 2, y0); wctx.lineTo(x0 + bw / 2, y1);
        wctx.moveTo(x0, y0 + bh / 2); wctx.lineTo(x1, y0 + bh / 2);
        wctx.stroke();
      } else if (kind === 'ac') {
        // A HEAT EXCHANGER. Amber, because amber is this game's colour for "this thing is doing
        // something on a clock" and the AC's draft is exactly that.
        const g2 = wctx.createLinearGradient(0, y0, 0, y1);
        g2.addColorStop(0, '#222A38');
        g2.addColorStop(1, '#0B1019');
        wctx.fillStyle = g2;
        wctx.fillRect(x0, y0, bw, bh);
        wctx.strokeStyle = '#05080E';
        wctx.lineWidth = Math.max(1, cell * 0.16);
        wctx.strokeRect(x0, y0, bw, bh);
        for (let yy = y0 + bh * 0.18; yy < y1 - bh * 0.1; yy += Math.max(3, cell * 0.62)) {
          wctx.fillStyle = 'rgba(5,8,14,0.80)';
          wctx.fillRect(x0 + bw * 0.10, yy, bw * 0.80, Math.max(1.5, cell * 0.24));
          wctx.fillStyle = 'rgba(255,197,61,0.30)';
          wctx.fillRect(x0 + bw * 0.10, yy + Math.max(1.5, cell * 0.24), bw * 0.80, Math.max(1, cell * 0.1));
        }
        wctx.strokeStyle = 'rgba(255,197,61,0.35)';
        wctx.lineWidth = Math.max(1, cell * 0.12);
        wctx.strokeRect(x0, y0, bw, bh);
      } else {
        // GRATING. The only fixture a line may seal on, so it is the only one lit in the
        // player's own colour -- "this one is yours" said in the palette rather than in a tip.
        wctx.fillStyle = '#0A1119';
        wctx.fillRect(x0, y0, bw, bh);
        const planks = Math.max(2, Math.round(bh / Math.max(3, cell * 1.2)));
        for (let k = 0; k < planks; k++) {
          const yy = y0 + (bh / planks) * k;
          const g2 = wctx.createLinearGradient(0, yy, 0, yy + bh / planks);
          g2.addColorStop(0, '#24384A');
          g2.addColorStop(1, '#101A26');
          wctx.fillStyle = g2;
          wctx.fillRect(x0, yy + bh * 0.02, bw, (bh / planks) * 0.8);
          wctx.fillStyle = 'rgba(0,234,255,0.22)';
          wctx.fillRect(x0, yy + bh * 0.02, bw, Math.max(1, cell * 0.1));
        }
        wctx.strokeStyle = 'rgba(0,234,255,0.5)';
        wctx.lineWidth = Math.max(1, cell * 0.2);
        wctx.strokeRect(x0, y0, bw, bh);
      }

      /* THE RED-LIT BLOCK. Volfied lights the block holding the weapon, and so does this: a
         hard threat-coloured rim and a pulsing inner glow, because "one of these five fixtures
         ends the warden" is only a plan if you can see WHICH one before you commit to a cut. */
      if (f.spike) {
        wctx.save();
        wctx.strokeStyle = ROLE.teeth;
        wctx.lineWidth = Math.max(2, cell * 0.34);
        wctx.strokeRect(x0, y0, bw, bh);
        const gl = wctx.createLinearGradient(x0, y0, x0, y1);
        gl.addColorStop(0, 'rgba(255,31,106,0.42)');
        gl.addColorStop(0.5, 'rgba(255,31,106,0.16)');
        gl.addColorStop(1, 'rgba(255,31,106,0.42)');
        wctx.fillStyle = gl;
        wctx.fillRect(x0, y0, bw, bh);
        wctx.restore();
      }

      wctx.globalCompositeOperation = 'destination-over';
      wctx.fillStyle = 'rgba(0,0,0,0.35)';
      wctx.fillRect(x0 + cell * 0.35, y0 + cell * 0.35, bw, bh);
      wctx.restore();

      // THE SHADOW. The searchlight comes from above, so anything solid throws a column the
      // beam cannot reach into — and standing in one is the counterplay. Glass throws none,
      // which is the whole difference between a window and a pipe.
      if (kind !== 'window' && kind !== 'scaffold') {
        wctx.save();
        const sh = wctx.createLinearGradient(0, y1, 0, g.H);
        sh.addColorStop(0, 'rgba(6,10,18,0.42)');
        sh.addColorStop(1, 'rgba(6,10,18,0.14)');
        wctx.fillStyle = sh;
        wctx.fillRect(x0, y1, bw, g.H - y1);
        wctx.strokeStyle = 'rgba(150,170,200,0.16)';
        wctx.lineWidth = Math.max(1, cell * 0.1);
        wctx.beginPath();
        wctx.moveTo(x0, y1); wctx.lineTo(x0, g.H);
        wctx.moveTo(x1, y1); wctx.lineTo(x1, g.H);
        wctx.stroke();
        wctx.restore();
      }
    }
  };

  const punch = (x, y) => {
    const g = gfxRef.current, c = g.cell;
    g.cctx.beginPath();
    if (g.cctx.roundRect) g.cctx.roundRect(x * c - 0.6, y * c - 0.6, c + 1.2, c + 1.2, c * 0.34);
    else g.cctx.rect(x * c - 0.6, y * c - 0.6, c + 1.2, c + 1.2);
    g.cctx.fill();
    g.bgDirty = true;
  };

  /* One place where a power-up actually happens, because there are now two ways to earn one:
     walk over a can, or fence a fixture in. */
  const grant = (s, kind) => {
    let named = kind;
    if (kind === 'spare') {
      // At full hearts it becomes a SHIELD instead of refusing to be picked up. A pickup you
      // walk over and nothing happens is worse than no pickup at all.
      if (s.hearts >= 3) { s.shield = 1; named = 'shield'; cue.pick(9); }
      else { s.hearts += 1; s.heartPop = 0.6; cue.pick(7); }
      vibrate(12);
    }
    if (kind === 'patch') {
      // Volfied's P. On a level with no cover timer there is nothing to refill, so it pays a
      // shield instead rather than being a pickup that does nothing.
      if (s.guardMax > 0) {
        s.guard = s.guardMax; s.guardOut = false; s.guardWarned = false;
        cue.pick(9); vibrate(14);
      } else { s.shield = 1; named = 'shield'; cue.pick(9); vibrate(12); }
    }
    s.toast = { kind: named === 'shield' ? 'spare' : kind, text: named, t: 0 };
    if (kind === 'smoke') { s.smokeT = SMOKE_TIME(); s.slowBudget = SLOW_BUDGET; cue.pick(4); vibrate(12); }
    if (kind === 'roller') { cue.pick(2); vibrate(18); rollerHome(s); return true; }
    if (kind === 'spike') {
      /* VOLFIED'S THIRD WIN. The original gives you three ways to finish a stage -- claim the
         target, split the two main bodies apart, or KILL the main body with a weapon -- and this
         game had only the first two. The weapon lived in a red-lit block you had to fence, and
         that is exactly where this one lives: on a warden board, one fixture carries it, it is
         drawn in the threat colour so you can see which, and fencing that particular fixture on
         a board with a warden loose on it is the hardest single thing the game asks for.
         It does not "damage" the warden. Volfied's weapon kills outright, and a boss fight that
         ends in one decisive hit you had to plan three cuts ahead for is the whole point. */
      const marked = s.enemies.find((e) => e.outside) || s.enemies.find((e) => e.boss);
      if (marked) {
        s.enemies = s.enemies.filter((e) => e !== marked);
        s.spikeWin = true;
        s.caught += 1;
        // t is a puff's AGE and the renderer reads it as 0..0.6; staggering the burst with a
        // negative age put a -0.36 radius into an arc() and threw on the first frame after the
        // kill. The burst is spread in SPACE instead, which is what an explosion looks like.
        for (let k = 0; k < 14; k++) {
          const a2 = (k / 14) * Math.PI * 2;
          s.puffs.push({
            x: marked.x + Math.cos(a2) * (0.4 + (k % 3) * 0.5),
            y: marked.y + Math.sin(a2) * (0.4 + (k % 3) * 0.5),
            t: 0, kind: 'caught',
          });
        }
        s.shake = Math.max(s.shake, 0.8);
        cue.win(); vibrate(40);
        startWin(s);
        return true;
      }
      // No marked body on this board: pay a shield rather than do nothing at all.
      s.shield = 1;
      s.toast = { kind: 'spare', text: 'shield', t: 0 };
      cue.pick(9);
      return undefined;
    }
    if (kind === 'speed') {
      // Until the piece ends, not until a timer does: Volfied's S lasted until you died, and a
      // speed-up you have to spend inside eight seconds is a stopwatch, not a power.
      s.fast = true; cue.pick(11); vibrate(14);
    }
    if (kind === 'clear') {
      // SOLVENT. Everything that roams except the one body that decides the outside — that one
      // can never be removed, only squeezed, and removing it would end the level by accident.
      let k = 0, gone = 0;
      for (const e of s.enemies) {
        if (e.holds || e.seeds !== 'body') { s.enemies[k++] = e; continue; }
        s.puffs.push({ x: e.x, y: e.y, t: 0, kind: 'caught' });
        if (s.puffs.length > 8) s.puffs.shift();
        gone++;
      }
      if (gone) {
        s.enemies.length = k;
        s.mains = s.enemies.filter((e) => e.main).length;
        s.caught += gone;
        s.shake = Math.max(s.shake, 0.6);
      }
      cue.caught(); vibrate(26);
    }
    return false;
  };

  const collect = (s, pk) => {
    pk.taken = true;
    s.puffs.push({ x: (pk.i % GW) + 0.5, y: ((pk.i / GW) | 0) + 0.5, t: 0, kind: pk.kind });
    if (s.puffs.length > 6) s.puffs.shift();
    return grant(s, pk.kind);
  };

  /* VOLFIED'S BLOCK RULE. A fixture is not scenery you route around, it is a TARGET: fence
     it in completely and it bursts and pays a power-up. That is the whole answer to "some
     obstacles do nothing" — the obstacle and the reward become the same object, and the
     power-ups stop lying on the floor waiting to be walked over. */
  const burstFixture = (s, f) => {
    f.burst = true; f.burstT = BURST_TIME;
    for (const i of f.cells) {
      s.kindAt[i] = 0;                       // the shadow and the draft go with it
      if (s.grid[i] === WALL) {
        // Percentage-neutral by construction: these cells were never in the denominator, so
        // handing them over is a gift and never a jump in the bar.
        s.grid[i] = CLAIMED;
        punch(i % GW, (i / GW) | 0);
      }
    }
    s.puffs.push({ x: f.x + f.w / 2, y: f.y + f.h / 2, t: 0, kind: f.drop });
    if (s.puffs.length > 6) s.puffs.shift();
    s.shake = Math.max(s.shake, 0.55);
    vibrate(22);
    grant(s, f.drop);
  };

  /* Enclosed means exactly what it looks like: not one cell of the fixture still touches open
     ground. Cheap — it walks the fixture's own cells, not the board. */
  const burstCheck = (s) => {
    let any = false;
    for (const f of s.fixtures) {
      if (f.burst || !f.prize || f.state !== 'solid') continue;
      let open = false;
      for (let k = 0; k < f.cells.length && !open; k++) {
        const i = f.cells[k], x = i % GW, y = (i / GW) | 0;
        for (const [dx, dy] of DIRS4) {
          const ax = x + dx, ay = y + dy;
          if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
          if (s.grid[ay * GW + ax] === EMPTY) { open = true; break; }
        }
      }
      if (!open) { burstFixture(s, f); any = true; }
    }
    if (!any) return;
    const g = gfxRef.current;
    if (g) { bakeFixtures(s, g); g.bgDirty = true; }

    // THE ALL-BLOCKS BONUS. One reward in this game you can only earn by planning the whole
    // board instead of the next cut — and it needs at least two fixtures to be a plan.
    const prizes = s.fixtures.filter((f) => f.prize);
    if (!s.swept && prizes.length > 1 && prizes.every((f) => f.burst)) {
      s.swept = true;
      // Volfied pays a SUPERWEAPON for enclosing every block while they are all still visible.
      // On a board with a marked body that is exactly the spike, and on a board without one
      // there is nothing for a spike to kill, so it stays the heart and the shield it was.
      const marked = s.enemies.find((e) => e.outside) || s.enemies.find((e) => e.boss);
      if (marked && s.L.bossTier) {
        s.toast = { kind: 'sweep', text: 'sweep', t: 0 };
        cue.win(); vibrate(30);
        grant(s, 'spike');
        return;
      }
      s.hearts = Math.min(3, s.hearts + 1);
      s.heartPop = 0.6;
      s.shield = 1;
      s.toast = { kind: 'sweep', text: 'sweep', t: 0 };
      cue.win();
      vibrate(30);
    }
  };

  /* The roller runs the line HOME, which is what the toast has always promised. It used to
     drive straight ahead and seal wherever it stopped — into a fixture, as often as not, which
     is now illegal and was never what "home" meant. It walks the shortest open route from the
     head to painted ground instead, so it can turn a corner, and it seals on CLAIMED ground
     like any hand-drawn line. */
  const rollerHome = (s) => {
    if (!s.cutting || !s.trail.length) return;
    const prev = s.comp, q = s.stack;      // scratch; closeLoop rebuilds both straight after
    prev.fill(-2);
    const start = s.py * GW + s.px;
    prev[start] = -1;
    let qn = 0, head = 0, goal = -1;
    q[qn++] = start;
    while (head < qn && goal < 0) {
      const i = q[head++], x = i % GW, y = (i / GW) | 0;
      for (const [dx, dy] of DIRS4) {
        const ax = x + dx, ay = y + dy;
        if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
        const j = ay * GW + ax;
        if (prev[j] !== -2) continue;
        const v = s.grid[j];
        if (v === CLAIMED) { prev[j] = i; goal = j; break; }
        if (v !== EMPTY) continue;         // a wall, or the player's own line
        prev[j] = i; q[qn++] = j;
      }
    }
    if (goal >= 0) {
      const path = [];
      for (let i = prev[goal]; i >= 0 && i !== start; i = prev[i]) path.push(i);
      for (let k = path.length - 1; k >= 0; k--) {
        const i = path[k];
        s.grid[i] = TRAIL;
        s.trail.push(i);
        s.corners.push(i);
      }
      s.px = goal % GW; s.py = (goal / GW) | 0;
    }
    s.dir = { x: 0, y: 0 };
    closeLoop(s);
    if (s.sealsMax) {
      // LIMITED CUTS. Every seal spends one, and the last one had better have been worth it.
      s.sealsLeft -= 1;
      if (s.pct < s.L.target && s.sealsLeft <= 0) {
        /* Out of seals, short of target. Not a death -- nothing touched the writer -- so it
           ends the attempt the way running out of anything should: the board stops, the panel
           says why, and the same retry and skip offers apply. */
        s.phase = 'lose'; s.shake = 0.6; s.outOfSeals = true; cue.lose(); vibrate(26);
        track('level_end', {
          level: s.levelIdx + 1, result: 'lose', pct: Math.round(s.pct), mark: 0,
          hearts: s.hearts, revived: !!s.revived, daily: !!s.isDaily, seals: true,
          secs: s.t0 ? (performance.now() - s.t0) / 1000 : 0,
        });
        return;
      }
    }
    if (s.pct >= s.L.target) startWin(s);
  };

  const keepLargestRegion = (s, seen) => {
    const N = GW * GH, comp = s.comp, stack = s.stack;
    comp.fill(-1);
    let best = -1, bestN = -1, id = 0;
    for (let i0 = 0; i0 < N; i0++) {
      if (s.grid[i0] !== EMPTY || comp[i0] >= 0) continue;
      let sp = 0; stack[sp++] = i0; comp[i0] = id;
      let n = 0;
      while (sp) {
        const i = stack[--sp]; n++;
        const x = i % GW, y = (i / GW) | 0;
        if (x + 1 < GW && s.grid[i + 1] === EMPTY && comp[i + 1] < 0) { comp[i + 1] = id; stack[sp++] = i + 1; }
        if (x > 0 && s.grid[i - 1] === EMPTY && comp[i - 1] < 0) { comp[i - 1] = id; stack[sp++] = i - 1; }
        if (y + 1 < GH && s.grid[i + GW] === EMPTY && comp[i + GW] < 0) { comp[i + GW] = id; stack[sp++] = i + GW; }
        if (y > 0 && s.grid[i - GW] === EMPTY && comp[i - GW] < 0) { comp[i - GW] = id; stack[sp++] = i - GW; }
      }
      if (n > bestN) { bestN = n; best = id; }
      id++;
    }
    for (let i = 0; i < N; i++) if (s.grid[i] === EMPTY && comp[i] === best) seen[i] = 1;
  };

  /* THE CUT RULE, and it is Volfied's, not ours.

     The old rule seeded the reachability fill from EVERY blot on the board, so a cut that
     happened to leave one drone on each side made BOTH sides reachable and the seal claimed
     nothing but the one-cell ribbon the player had just walked. That is not a hard cut, it is
     a cut that did not count — and it is impossible in Volfied, where a closed line ALWAYS
     fills a region.

     Volfied decides it with one body: the side the MAIN enemy is on is the outside, and
     everything else becomes yours. Small enemies left on the inside are killed. So there is
     exactly one outside, every seal pays, and separating the minions from the main one is a
     move rather than an accident. */
  const closeLoop = (s) => {
    const g = gfxRef.current, cell = g.cell;
    const seen = s.seen, stack = s.stack, comp = s.comp;

    // The outside marker, HEALED if the cut closed over the cell it was standing in. Unhealed
    // it belongs to no region at all, the whole board reads as inside, and one cut wins.
    const inside = (a, b) => a >= 0 && b >= 0 && a < GW && b < GH && s.grid[b * GW + a] === EMPTY;
    const heal = (e) => {
      let ex = Math.floor(e.x), ey = Math.floor(e.y);
      if (!inside(ex, ey)) {
        let found = false;
        for (let r = 1; r <= 3 && !found; r++) {
          for (let dy = -r; dy <= r && !found; dy++) {
            for (let dx = -r; dx <= r && !found; dx++) {
              if (inside(ex + dx, ey + dy)) { ex += dx; ey += dy; found = true; }
            }
          }
        }
        if (found) { e.x = ex + 0.5; e.y = ey + 0.5; }
      }
      return inside(ex, ey) ? ey * GW + ex : -1;
    };

    const marker = s.enemies.find((e) => e.outside);
    const markerAt = marker ? heal(marker) : -1;
    // Every body that holds territory, healed the same way. A holder standing on ground the cut
    // just took belongs to no room, and an unhealed holder is a holder that stopped holding.
    const holdAt = [];
    for (const e of s.enemies) {
      if (!e.holds || e === marker) continue;
      const at = heal(e);
      if (at >= 0) holdAt.push({ e, at });
    }

    // One component pass over everything still open. It answers both questions at once: which
    // region is the outside, and whether the marked pair ended up in different rooms.
    comp.fill(-1);
    let id = 0;
    for (let i0 = 0; i0 < GW * GH; i0++) {
      if (s.grid[i0] !== EMPTY || comp[i0] >= 0) continue;
      let sp2 = 0; stack[sp2++] = i0; comp[i0] = id;
      while (sp2) {
        const i = stack[--sp2], x = i % GW, y = (i / GW) | 0;
        if (x + 1 < GW && s.grid[i + 1] === EMPTY && comp[i + 1] < 0) { comp[i + 1] = id; stack[sp2++] = i + 1; }
        if (x > 0 && s.grid[i - 1] === EMPTY && comp[i - 1] < 0) { comp[i - 1] = id; stack[sp2++] = i - 1; }
        if (y + 1 < GH && s.grid[i + GW] === EMPTY && comp[i + GW] < 0) { comp[i + GW] = id; stack[sp2++] = i + GW; }
        if (y > 0 && s.grid[i - GW] === EMPTY && comp[i - GW] < 0) { comp[i - GW] = id; stack[sp2++] = i - GW; }
      }
      id++;
    }

    // VOLFIED'S SECOND WIN CONDITION, and it has to be asked BEFORE anything is claimed: the
    // fill would swallow one of the two rooms and kill the body standing in it, which is the
    // exact opposite of what "you put them in different rooms" is supposed to mean.
    let split = false;
    if (s.mains > 1) {
      let first = -2;
      for (const e of s.enemies) {
        if (!e.main) continue;
        const x = Math.floor(e.x), y = Math.floor(e.y);
        if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
        const c = comp[y * GW + x];
        if (c < 0) continue;                    // standing on painted ground, room unknown
        if (first === -2) first = c;
        else if (c !== first) { split = true; break; }
      }
    }

    seen.fill(0);
    if (split) {
      // Nothing but the line itself changes hands. Both bodies stay where they are, in the two
      // rooms the player just built for them, and the piece is over.
      for (let i = 0; i < GW * GH; i++) if (s.grid[i] === EMPTY) seen[i] = 1;
    } else if (markerAt >= 0 || holdAt.length) {
      /* THE WILD IS EVERY ROOM THAT STILL HOLDS SOMEBODY. With one holder this is the old
         single-outside rule exactly, which is why the first block plays as it always did. With
         three it is the game: the board has to be taken in bites around bodies that hold. */
      const wild = new Set();
      if (markerAt >= 0) wild.add(comp[markerAt]);
      for (const h of holdAt) wild.add(comp[h.at]);
      for (let i = 0; i < GW * GH; i++) {
        if (s.grid[i] === EMPTY && wild.has(comp[i])) seen[i] = 1;
      }

      /* ...BUT A CLOSED LINE ALWAYS CUTS SOMETHING OFF. The first cut of the holder rule paid
         nothing but the ribbon when a holder stood on each side of a line, and the owner's
         screenshot is exactly that: a hairline strip across the whole board where a straight
         cut should have taken a piece. That outcome does not exist in Volfied and it reads as
         a bug, because it is one -- the line is closed and nothing was cut.
         When every room still holds somebody, the SMALLEST room is taken anyway -- all of it.
         Every drone in it goes down with it, holders included: the owner's second screenshot
         (a straight line top to bottom, a hairline where half the board should have gone)
         asked for exactly that, "one side must close completely", and a first version that left
         each holder a cage of open ground read as the same bug with a ring around it.
         The warden is the one exception, because Volfied's boss is never fenced to death -- it
         dies to the spike. It gets a cage: a disc of open ground a little wider than its body,
         and its existing rule shrinks it with its room.
         This is also what keeps the five-second board dead: the smaller side is at most half,
         so a line that splits the holders can never pay more than half of what is still open. */
      if (id >= 2 && wild.size >= id) {
        const size = new Int32Array(id);
        for (let i = 0; i < GW * GH; i++) if (s.grid[i] === EMPTY) size[comp[i]]++;
        let cut = 0;
        for (let k = 1; k < id; k++) if (size[k] < size[cut]) cut = k;
        for (let i = 0; i < GW * GH; i++) if (s.grid[i] === EMPTY && comp[i] === cut) seen[i] = 0;
        const inCut = [];
        if (markerAt >= 0 && comp[markerAt] === cut) inCut.push(marker);
        for (const h of holdAt) if (comp[h.at] === cut) inCut.push(h.e);
        let doomed = 0;
        for (const e of inCut) {
          // Down with the room -- ANYTHING in it, which is what the owner asked for in so many
          // words. The minion pass below kills every body standing on ground that was just
          // claimed; a holder is exempt from it only while it holds, so it stops holding here.
          // A warden that goes down this way is a warden killed, and killing the warden is how
          // a boss sector ends -- the spike's win, earned with a line instead of a weapon.
          e.holds = false; e.outside = false; doomed++;
          if (e.boss) e.boxed = true;
          if (!CAGE_WARDEN || !e.boss) continue;
          const r = (e.rad || 0.6) + CAGE_PAD, r2 = r * r;
          const y0 = Math.max(0, Math.floor(e.y - r)), y1 = Math.min(GH - 1, Math.ceil(e.y + r));
          const x0 = Math.max(0, Math.floor(e.x - r)), x1 = Math.min(GW - 1, Math.ceil(e.x + r));
          for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
              const i = y * GW + x;
              if (s.grid[i] !== EMPTY || comp[i] !== cut) continue;
              const dx = x + 0.5 - e.x, dy = y + 0.5 - e.y;
              if (dx * dx + dy * dy <= r2) seen[i] = 1;
            }
          }
          e.caged = true;
          e.cageR = r;
          e.cageX = e.x; e.cageY = e.y;   // the cage stays where it was built; the body rattles in it
        }
        if (doomed) s.toast = { kind: 'cutoff', text: 'cutoff', t: 0 };
      }

      const out = markerAt >= 0 ? comp[markerAt] : -1;
      let room = 0;
      if (out >= 0) for (let i = 0; i < GW * GH; i++) if (seen[i] && comp[i] === out) room++;
      s.bossRoom = room;
      // A boxed-in warden is a smaller warden, and at the bottom of that curve nothing on the
      // board holds it any more. The player builds their own difficulty here.
      if (marker && marker.boss) {
        marker.rad = BOSS_R1 + (marker.rad0 - BOSS_R1) * Math.sqrt(Math.max(0, room) / s.interior);
      }
    } else {
      // No marked body on the board at all — a dog-only or beam-only level. The largest room
      // stands in for it, which keeps the L1 rule ("one full-height cut is exactly half").
      keepLargestRegion(s, seen);
    }

    // One pass: claim the trail plus every unreachable cell, merged into row runs so a
    // 1000-cell seal is ~30 clearRects and one flash object instead of 1000 of each.
    const runs = [];
    let gained = 0;
    for (let y = 0; y < GH; y++) {
      let x = 0;
      while (x < GW) {
        const i = y * GW + x;
        const take = s.grid[i] === TRAIL || (s.grid[i] === EMPTY && !seen[i]);
        if (!take) { x++; continue; }
        let x1 = x;
        for (;;) {
          const j = y * GW + x1;
          if (s.grid[j] === EMPTY && !seen[j]) gained++;
          s.grid[j] = CLAIMED;
          const k = y * GW + x1 + 1;
          if (x1 + 1 < GW && (s.grid[k] === TRAIL || (s.grid[k] === EMPTY && !seen[k]))) x1++;
          else break;
        }
        // Rounded ends, and a little overlap so neighbouring runs never leave a seam. This is
        // what makes the peeled edge read as spray rather than as pixels.
        g.cctx.beginPath();
        const rx = x * cell - 0.6, ry = y * cell - 0.6;
        const rw = (x1 - x + 1) * cell + 1.2, rh = cell + 1.2;
        if (g.cctx.roundRect) g.cctx.roundRect(rx, ry, rw, rh, cell * 0.34);
        else g.cctx.rect(rx, ry, rw, rh);
        g.cctx.fill();
        runs.push(y, x, x1);
        x = x1 + 1;
      }
    }
    g.bgDirty = true;

    const trailLen = s.trail.length;
    gained += trailLen;                         // trail cells are interior by construction
    s.flashes.push({ t: 0, runs: Int32Array.from(runs) });
    if (s.flashes.length > 6) s.flashes.shift();

    s.trail = []; s.corners = []; s.cutting = false; s.cutOrigin = null;
    s.pending = null;                            // no buffered turn survives a seal
    s.arcNext = null;                            // nor a half-finished chamfer
    s.lastTrailDir = null;
    s.claimed += gained;
    s.pct = Math.min(100, (s.claimed / s.interior) * 100);
    // A seal buys cover back: 0.6s for every percent it paid. Once the cover is GONE only the
    // patch restores it, so the drop keeps the job it was designed for.
    if (s.guardMax > 0 && !s.guardOut && !s.rushClock) {
      s.guard = Math.min(s.guardMax, s.guard + COVER_REFUND * (gained / s.interior) * 100);
      if (s.guard > GUARD_WARN) s.guardWarned = false;
    }

    // "Small enemies left on the inside are killed." Without this the single-outside rule is
    // only half a rule: a drone would be left hanging over ground the player owns, still
    // biting, on a board it can no longer reach any part of. Fencing one off is now a move,
    // and it is the only way in the game to remove a threat permanently.
    if (!split) {
      let k = 0;
      for (const e of s.enemies) {
        const cx = Math.floor(e.x), cy = Math.floor(e.y);
        // Anything standing in ground the line just took: every drifting body, and the tacks
        // too -- a tack left planted in the owner's own territory was a thing that "survived"
        // the cut, and nothing in a cut-off side does. Dogs and beams live on claimed ground
        // and in columns; they are never inside a room, so they are never here.
        const caught = !e.holds && (e.seeds === 'body' || e.t === 'tack')
          && cx >= 0 && cy >= 0 && cx < GW && cy < GH && s.grid[cy * GW + cx] === CLAIMED;
        if (!caught) { s.enemies[k++] = e; continue; }
        if (e.boxed) {
          s.boxWin = true;
          for (let q = 0; q < 14; q++) {
            const a2 = (q / 14) * Math.PI * 2;
            s.puffs.push({ x: e.x + Math.cos(a2) * (0.4 + (q % 3) * 0.5),
              y: e.y + Math.sin(a2) * (0.4 + (q % 3) * 0.5), t: 0, kind: 'caught' });
          }
          s.shake = Math.max(s.shake, 0.8);
        }
        s.puffs.push({ x: e.x, y: e.y, t: 0, kind: 'caught' });
        if (!s.boxWin && s.puffs.length > 6) s.puffs.shift();
        s.caught += 1;
        cue.caught();
        vibrate(16);
      }
      if (k !== s.enemies.length) {
        s.enemies.length = k;
        s.mains = s.enemies.filter((e) => e.main).length;
      }
    }

    // Enclosing a can counts. The asymmetry with crossing one IS the design: crossing a can
    // deep in patrolled ground is a dare, fencing it off is a plan.
    for (const pk of s.pickups) if (!pk.taken && s.grid[pk.i] === CLAIMED) collect(s, pk);

    s.fuseT = 0; s.fuseLen = -1; s.fuseCued = false; s.sparks.length = 0;
    s.sealCount += 1;
    cue.seal(s.sealCount, Math.min(1, gained / (s.interior * 0.35)));
    vibrate(gained > s.interior * 0.12 ? 24 : 10);

    // Fixtures pay out AFTER the claim, so a seal that both takes ground and fences a pipe
    // reads in the right order: the peel, then the prize.
    burstCheck(s);

    if (split && s.phase === 'play') {
      s.splitWin = true;
      startWin(s);
      return;
    }
    if (s.boxWin && s.phase === 'play') {
      cue.win(); vibrate(40);
      startWin(s);
      return;
    }
    if (s.pct < s.L.target) s.markerPulse = 1.2;
  };

  const safeToPlace = (s, w) => {
    if (s.phase !== 'play') return false;
    for (let y = w.y; y < w.y + w.h; y++) {
      for (let x = w.x; x < w.x + w.w; x++) {
        if (x < 0 || y < 0 || x >= GW || y >= GH) continue;
        // TRAIL or CLAIMED both block it. Painting a fixture's footprint before it arrives is
        // a real, drawn, discoverable counterplay — and every future mover, gate and shutter
        // inherits it for free.
        const v = s.grid[y * GW + x];
        if (v === TRAIL || v === CLAIMED) return false;
      }
    }
    if (Math.max(Math.abs(s.px - (w.x + w.w / 2)), Math.abs(s.py - (w.y + w.h / 2)))
      <= Math.max(w.w, w.h) / 2 + 2) return false;
    // A scaffold landing on a drone makes solid() true on both sides; the re-check snaps it
    // to floor(x)+0.5, still inside, and it vibrates in the pipe until the next seal heals it.
    for (const e of s.enemies) {
      if (e.t !== 'drone') continue;
      if (e.x > w.x - 1 && e.x < w.x + w.w + 1 && e.y > w.y - 1 && e.y < w.y + w.h + 1) return false;
    }
    return true;
  };

  /* A PHASING fixture is paintable ground that is sometimes a wall. It never leaves the
     denominator — a block that flickered in and out of the target would make the bar jitter
     for reasons the player cannot see — so it takes only cells that are still EMPTY, gives
     back exactly those, and can be fenced in only while it is standing. */
  const phaseCells = (s, f) => {
    const took = [];
    for (let y = f.y; y < f.y + f.h; y++) {
      for (let x = f.x; x < f.x + f.w; x++) {
        if (x < BORDER || y < BORDER || x >= GW - BORDER || y >= GH - BORDER) continue;
        const i = y * GW + x;
        if (s.grid[i] !== EMPTY) continue;         // painted, walled or under an open line
        s.grid[i] = WALL;
        took.push(i);
      }
    }
    f.phCells = took;
    f.cells = took;                                // enclosure is measured on what it took
    f.state = 'solid';
    const g = gfxRef.current;
    if (g) { bakeFixtures(s, g); g.bgDirty = true; }
    cue.winch();
  };

  const liftPhase = (s, f) => {
    for (const i of (f.phCells || [])) if (s.grid[i] === WALL) s.grid[i] = EMPTY;
    f.phCells = null;
    f.state = 'hidden';
    const g = gfxRef.current;
    if (g) { bakeFixtures(s, g); g.bgDirty = true; }
  };

  const stepPhase = (s, f, dt) => {
    if (f.burst) return;                           // fenced in while standing: it is gone
    f.t += dt;
    if (f.state === 'hidden') {
      if (f.t >= f.cycle[1]) { f.state = 'tell'; f.t = 0; }
    } else if (f.state === 'tell') {
      // 0.8s of warning, and it will not land on the writer however long it waits.
      if (f.t >= 0.8) {
        if (Math.max(Math.abs(s.px - (f.x + f.w / 2)), Math.abs(s.py - (f.y + f.h / 2)))
          <= Math.max(f.w, f.h) / 2 + 1) return;
        f.t = 0; phaseCells(s, f);
      }
    } else if (f.state === 'solid') {
      if (f.t >= f.cycle[0]) { f.t = 0; liftPhase(s, f); }
    }
  };

  const placeWall = (s, w) => {
    for (let y = w.y; y < w.y + w.h; y++) {
      for (let x = w.x; x < w.x + w.w; x++) {
        if (x < BORDER || y < BORDER || x >= GW - BORDER || y >= GH - BORDER) continue;
        const i = y * GW + x;
        // Landing removes work: those cells can never be painted now, so they leave the
        // denominator. The bar ticks UP a little and never down. (A clamp would not make it
        // honest, it would make it stall — the next seventeen cells of real work would move
        // nothing.) A cell the player already painted stays in both halves of the fraction,
        // and safeToPlace refuses to land on one anyway.
        if (s.grid[i] === EMPTY) { s.grid[i] = WALL; s.interior -= 1; }
      }
    }
    s.pct = Math.min(100, (s.claimed / s.interior) * 100);
    // The one path that can raise the percentage without a seal, so it needs its own win check
    // or a scaffold landing at 73% of a 72% target leaves the level running past its target.
    if (s.pct >= s.L.target) startWin(s);
    const g = gfxRef.current;
    if (g) { bakeFixtures(s, g); g.bgDirty = true; }
  };

  const startWin = (s) => {
    s.phase = 'win'; s.winT = 0; s.winIdx = 0; s.revealDone = false;
    // Peel outward from the edge the PLAYER cut, not from the geometric centre. The
    // silhouette is the one thing in this game they authored; a circle wiping across it
    // erases their mark at the instant it is being celebrated.
    const N = GW * GH, seen = s.seen, q = s.stack;
    seen.fill(0);
    let qn = 0;
    for (let i = 0; i < N; i++) {
      if (s.grid[i] !== EMPTY) continue;
      const x = i % GW, y = (i / GW) | 0;
      const nb = (j) => s.grid[j] === CLAIMED || s.grid[j] === WALL;
      if ((x + 1 < GW && nb(i + 1)) || (x > 0 && nb(i - 1))
        || (y + 1 < GH && nb(i + GW)) || (y > 0 && nb(i - GW))) {
        seen[i] = 1; q[qn++] = i;
      }
    }
    let head = 0;
    while (head < qn) {
      const i = q[head++], x = i % GW, y = (i / GW) | 0;
      if (x + 1 < GW && !seen[i + 1] && s.grid[i + 1] === EMPTY) { seen[i + 1] = 1; q[qn++] = i + 1; }
      if (x > 0 && !seen[i - 1] && s.grid[i - 1] === EMPTY) { seen[i - 1] = 1; q[qn++] = i - 1; }
      if (y + 1 < GH && !seen[i + GW] && s.grid[i + GW] === EMPTY) { seen[i + GW] = 1; q[qn++] = i + GW; }
      if (y > 0 && !seen[i - GW] && s.grid[i - GW] === EMPTY) { seen[i - GW] = 1; q[qn++] = i - GW; }
    }
    s.winOrder = q.slice(0, qn);
    // What the piece was WORTH, settled once, here, where every fact about the run is still
    // in hand. Doing it in the panel would read hearts after a restart had reset them.
    s.mark = markFor(s.pct, s.L.target, s.hearts, s.splitWin || s.spikeWin || s.boxWin);
    // THE CAGE. Volfied's boss bonus scales inversely with the area it is left holding, which
    // turns the last ten percent of a board from arithmetic into a squeeze.
    const warden = s.enemies.find((e) => e.boss);
    s.cage = (LIVEOPS.economy && warden && s.interior > 0)
      ? Math.round(CANS.cage * Math.max(0, 1 - Math.min(1, s.bossRoom / s.interior)))
      : 0;
    s.pay = LIVEOPS.economy
      ? CANS.win + CANS.perMark * Math.max(0, s.mark - 1)
        + (s.swept ? CANS.sweep : 0) + (s.splitWin ? CANS.split : 0) + s.cage
      : 0;
    s.payDoubled = false;
    let saved;
    if (s.isDaily) {
      // The daily pays cans and a streak and moves nothing else. No mark, no chapter progress.
      // Settle the streak FIRST and price off the result: guessing it as prev+1 paid four days
      // for a streak that had actually just restarted at one.
      const done = writeSave({ dailyDone: true });
      s.streak = done.daily.streak;
      s.pay = LIVEOPS.economy
        ? DAILY_PAY() + Math.min(DAILY_STREAK_CAP(), s.streak) * DAILY_STREAK_PAY()
        : 0;
      saved = writeSave({ cans: readSave().cans + s.pay });
      track('daily_done', { level: s.levelIdx + 1, streak: saved.daily.streak, pay: s.pay });
    } else if (s.mode && s.mode !== 'classic') {
      /* Another way through the same sector. It pays, and it moves that mode's own depth -- but
         it does NOT move the campaign, award a mark, or unlock the next Classic board. A mode
         that advanced the campaign would let a player skip the teaching order entirely. */
      saved = writeSave({
        cans: readSave().cans + s.pay,
        modeAt: { mode: s.mode, level: s.levelIdx + 1 },
      });
    } else {
      /* LIFETIME COUNTERS. Incremented only the FIRST time this sector produced the thing --
         a replayed board must not pay its achievement twice, and the save's own marks are the
         record of whether this board has been cleared before. */
      const firstClear = !(readSave().marks || {})[String(s.levelIdx)];
      const bump = {};
      if (firstClear && s.enemies.every((e) => !e.boss) && s.L.bossTier) bump.wardens = 1;
      if (firstClear && s.spikeWin) bump.spikes = 1;
      if (firstClear && s.splitWin) bump.splits = 1;
      if (firstClear && s.swept) bump.sweeps = 1;
      saved = writeSave({
        level: Math.min(LEVELS.length - 1, s.levelIdx + 1),
        cans: readSave().cans + s.pay,
        markAt: { idx: s.levelIdx, mark: s.mark, pct: s.pct },
        ...(Object.keys(bump).length ? { bumpFlags: bump } : {}),
      });
    }
    s.cans = saved.cans;
    track('level_end', {
      level: s.levelIdx + 1, result: 'win', pct: Math.round(s.pct), mark: s.mark,
      hearts: s.hearts, pay: s.pay, cage: s.cage, swept: !!s.swept, split: !!s.splitWin, spike: !!s.spikeWin,
      boxed: !!s.boxWin,
      caught: s.caught, revived: !!s.revived, daily: !!s.isDaily,
      secs: s.t0 ? (performance.now() - s.t0) / 1000 : 0,
    });
    cue.win();
  };

  const beginRewind = (s, free) => {
    s.phase = 'rewind';
    s.sparks.length = 0;
    s.rewindAcc = 0;
    s.freeRewind = free;
    s.stuckT = 0;
    s.touch = null;
    // Constant wall-clock, not a constant speed: a 200-cell cut used to buy 2.2s of dead air.
    s.rewindSpeed = Math.max(90, s.trail.length / REWIND_TIME);
  };

  /* THE LINE CAME OFF ITS ANCHOR. Everything the cut had is lost and nothing else is: no heart,
     no lose screen, and the rewind is drawn in the free colour so it never reads as a hit the
     player did not earn. The cost is the seconds, and on the long greedy line that is the whole
     cost there ever was. */
  const severLine = (s) => {
    if (s.phase !== 'play' || !s.cutting) return;
    s.severed = (s.severed || 0) + 1;
    s.toast = { kind: 'severed', text: 'severed', t: 0 };
    s.shake = 0.7;
    cue.free();
    vibrate(22);
    beginRewind(s, true);
  };

  /* A contact does not cost anything yet — it lights a spark where it happened. */
  const spawnSpark = (s, e, cellIndex) => {
    /* INVULNERABILITY GUARDS THE HEART, NOT THE LINE.
       This used to refuse to light a spark at all while the grace window was open, and that
       quietly disabled a whole enemy: the dog can only reach the trail where the trail meets
       painted ground, which is the first moment of a cut -- and the first moment of a cut is
       exactly when the player has just been handed their 0.6s of grace. Measured on board 151:
       the dog got into biting range on 21 frames and every single one of them was inside the
       window, so it lit nothing, ever.
       A spark is not a hit. It is a run home that the player can win. The heart is taken in
       hitTrail, which does its own invuln check -- so the grace still does the job it was added
       for (no losing three hearts to one held finger) without making an enemy imaginary. */
    if (s.phase !== 'play' || !s.cutting) return;
    if (s.shield > 0) {                       // eaten outright, and visibly
      s.shield = 0; s.shieldPop = 0.5; s.invuln = 0.5;
      if (s.wardLeft > 0) { s.wardLeft -= 1; s.wardT = WARD_REGROW; }
      cue.free(); vibrate(20);
      if (e) e.sparkCd = SPARK_COOLDOWN;
      return;
    }
    // ONE spark per contact, enforced per enemy. Deduping on the spark's index cannot work:
    // sparks move, so the guard stops matching a stationary drone within three cells of
    // travel and it lights a fresh one every ~0.15s.
    if (e && e.sparkCd > 0) return;
    if (e) e.sparkCd = SPARK_COOLDOWN;
    else s.shots.length = 0;          // a shot that landed is spent, and so are the rest
    /* The two threats that stand on ground you already own take the heart outright. There is
       nowhere to run a spark TO: the line's safe end is the ground the dog is standing on. */
    const bite = e ? biteOf(e) : BITE.shot;
    if (bite.instant) { hitTrail(s, { free: e ? !!e.free : false }); return; }
    let at = s.trail.indexOf(cellIndex);
    if (at < 0) at = 0;
    /* A CONTACT BURNS THE LINE IN BOTH DIRECTIONS, and this is the change that made a long cut
       cost anything at all.
       MEASURED, and it is the second half of the owner's five-second board: a spark ran only
       toward the hand, and the player's answer to it was simply to KEEP CUTTING. On a
       fifty-six cell rail-to-rail line a spark lit at cell ten has forty-six cells to cover at
       a net four cells a second while the player needs 2.9 seconds to finish -- so the player
       won every single time, and sealing silently threw the spark away. The whole depth
       mechanic was decoration on exactly the lines it was written to punish.
       Now the contact also eats BACKWARD toward the anchor. Reaching the anchor does not cost a
       heart -- the line simply is not attached to anything any more, so it rewinds and the
       ground is not yours. You lose the time, which is the currency a too-short level is short
       of, and the player's answer to a spark stops being "ignore it". */
    s.sparks.push({ idx: at, acc: 0, free: e ? !!e.free : false, fuse: false, rate: bite.rate });
    if (at > 0) s.sparks.push({ idx: at, acc: 0, free: true, fuse: false, rate: bite.rate, back: true });
    if (s.sparks.length > 6) s.sparks.shift();
    s.shake = 0.45;
    cue.spark();
    vibrate(18);
  };

  /* Within three cells of an AC unit, the draft blows a spark out. It is the one fixture you
     run toward rather than around, and it turns the game's best mechanic into a route. */
  const inDraft = (s, x, y) => {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const ax = x + dx, ay = y + dy;
        if (ax < 0 || ay < 0 || ax >= GW || ay >= GH) continue;
        if (s.kindAt[ay * GW + ax] === 2) return true;
      }
    }
    return false;
  };

  const stepSparks = (s, dtRaw) => {
    if (!s.sparks.length) return;
    if (s.smokeT > 0) { s.sparks.length = 0; return; }   // smoke puts every spark out
    if (inDraft(s, s.px, s.py)) {
      s.sparks = s.sparks.filter((sp) => sp.fuse);       // the draft blows out contact sparks
      s.draftT = 0.5;
      if (!s.sparks.length) return;
    }
    const head = s.trail.length - 1;
    let w = 0;
    for (let k = 0; k < s.sparks.length; k++) {
      const sp = s.sparks[k];
      const slow = (s.rig && s.rig.sparkSlow) || 0;
      sp.acc += dtRaw * (sp.fuse ? FUSE_RATE : Math.max(6, (sp.rate || SPARK_RATE) - slow));
      while (sp.acc >= 1) { sp.acc -= 1; sp.idx += sp.back ? -1 : 1; }
      if (sp.back) {
        // It reached the anchor: the line has nothing to seal against. No heart, all the time.
        if (sp.idx <= 0) { severLine(s); return; }
      } else if (sp.idx >= head) { hitTrail(s, { free: sp.free }); return; }   // it caught you
      s.sparks[w++] = sp;
    }
    s.sparks.length = w;
  };

  const hitTrail = (s, e) => {
    if (s.phase !== 'play' || !s.cutting || s.invuln > 0) return;
    const free = e ? !!e.free : !!s.L.freeHits;
    if (!free) {
      s.hearts -= 1;
      s.shake = 1;
      cue.hit();
      if (s.hearts <= 0) {
        s.phase = 'lose'; s.shake = 0.6; cue.lose();
        track('level_end', {
          level: s.levelIdx + 1, result: 'lose', pct: Math.round(s.pct), mark: 0,
          hearts: 0, revived: !!s.revived, daily: !!s.isDaily,
          secs: s.t0 ? (performance.now() - s.t0) / 1000 : 0,
        });
        return;
      }
    } else {
      s.shake = 0.5;
      s.toast = { kind: 'freehit', text: 'freehit', t: 0 };
      cue.free();
    }
    s.fuseT = 0; s.fuseLen = -1; s.fuseCued = false; s.sparks.length = 0;
    // `free` decides the colour of the rewind and the sound it makes. Passing a literal here
    // threw that away on exactly the two levels authored to teach the difference.
    beginRewind(s, free);
  };

  /* With the cover gone, a body that reaches the writer on PAINTED ground costs a heart just
     the same. There is no line to rewind, so this is the one hit in the game that is only a
     hit. */
  const groundHit = (s) => {
    if (s.phase !== 'play' || s.cutting || s.invuln > 0 || !s.guardOut) return;
    if (s.shield > 0) {
      s.shield = 0; s.shieldPop = 0.5; s.invuln = 0.9;
      if (s.wardLeft > 0) { s.wardLeft -= 1; s.wardT = WARD_REGROW; }
      cue.free(); vibrate(20);
      return;
    }
    s.hearts -= 1;
    s.shake = 1;
    s.invuln = INVULN * 3;          // long enough to walk out of whatever is standing on you
    cue.hit();
    vibrate(26);
    if (s.hearts <= 0) {
      s.phase = 'lose'; s.shake = 0.6; cue.lose();
      track('level_end', {
        level: s.levelIdx + 1, result: 'lose', pct: Math.round(s.pct), mark: 0,
        hearts: 0, revived: !!s.revived, daily: !!s.isDaily, ground: true,
        secs: s.t0 ? (performance.now() - s.t0) / 1000 : 0,
      });
    }
  };

  const touchingWriter = (s, e, r) => (
    Math.abs(e.x - (s.px + 0.5)) < r && Math.abs(e.y - (s.py + 0.5)) < r
  );

  const canStep = (s, dx, dy) => {
    const nx = s.px + dx, ny = s.py + dy;
    if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) return false;
    const v = s.grid[ny * GW + nx];
    if (v === TRAIL) return false;
    if (dx && dy) {
      /* A DIAGONAL MAY NOT SQUEEZE THROUGH A CORNER, and this is not a nicety -- the whole
         claim rule rests on it. closeLoop's fill is 4-connected, which is exactly why a
         diagonal staircase seals at all: to cross it you would have to pass between two
         diagonally touching TRAIL cells, and 4-connectivity cannot. A diagonal that slips
         between two blocked corners breaks the other half of that: the line would cross its
         own corner and a room the player really did close would read as open.
         A diagonal is also never aimed INTO a fixture. An orthogonal step may be, as the last
         step of a line; a diagonal one has two ways to be ambiguous about which side of the
         block it ended on, and one clean rule beats two special cases. */
      if (v === WALL) return false;
      const a = s.grid[s.py * GW + nx], b = s.grid[ny * GW + s.px];
      if (a === TRAIL || b === TRAIL || a === WALL || b === WALL) return false;
    }
    if (v === WALL) return s.cutting;   // aimable as the last step of a line, never walkable
    return true;
  };

  /* ONE PLACE WHERE A HEADING CHANGES, so the arc cannot exist in one of them and not the
     other. Without this the chamfer would appear on buffered turns and not on snapped ones,
     which is the same turn feeling different depending on how early the player swiped. */
  const turnTo = (s, d) => {
    const o = s.dir;
    if (s.rig && s.rig.arcs && s.cutting
      && (o.x || o.y) && !(o.x && o.y)         // from a straight heading
      && !(d.x && d.y)                         // to a straight heading
      && (o.x ? !!d.y : !!d.x)) {              // and it really is ninety degrees
      const bx = o.x + d.x, by = o.y + d.y;
      if (canStep(s, bx, by)) {
        s.dir = { x: bx, y: by };
        s.arcNext = { x: d.x, y: d.y };
        return;
      }
    }
    s.dir = { x: d.x, y: d.y };
    s.arcNext = null;
  };

  const stepPlayer = (s) => {
    if (s.pending) {
      if (typeof performance !== 'undefined' && performance.now() - s.pending.t > PENDING_TTL) {
        s.pending = null;
      } else if (canStep(s, s.pending.x, s.pending.y)) {
        turnTo(s, s.pending);                         // copy; aliasing let input mutate dir
        s.pending = null;
      }
    }
    const d = s.dir;
    if (!d.x && !d.y) return;
    // A diagonal covers root-two cells of ground, so it must cost root-two cells of the move
    // budget. Left at one it would be a 41% free speed boost and the only line anyone ever drew.
    s.stepCost = (d.x && d.y) ? Math.SQRT2 : 1;
    const nx = s.px + d.x, ny = s.py + d.y;

    const nv = (nx < 0 || ny < 0 || nx >= GW || ny >= GH) ? -1 : s.grid[ny * GW + nx];
    const blocked = nv === -1 || nv === TRAIL || nv === WALL;
    if (blocked) {
      // A FIXTURE IS NOT AN ANCHOR. Running into one used to seal the cut where it stood, and
      // a cut that seals against a block in open ground has enclosed NOTHING — so the seal
      // paid out the one-cell ribbon the player had just walked and called it a level's
      // progress. Volfied forbids exactly this: you cannot attach your line to a block, you
      // draw AROUND it. So a fixture now stops the ship like the ship's own line does, the
      // fuse starts ticking, and the only thing a fixture can give you is what you get by
      // fencing it in. (A scaffold is CLAIMED ground, not wall, so sealing on one still works
      // — that one is yours to stand on and always was.)
      // Round the border corners rather than stopping dead — a papercut on every lap.
      // Only where the continuation is unambiguous, so it never hijacks a real choice.
      if (WALL_FOLLOW && !s.cutting) {
        const perp = d.x ? [{ x: 0, y: 1 }, { x: 0, y: -1 }] : [{ x: 1, y: 0 }, { x: -1, y: 0 }];
        const ok = perp.filter((p) => canStep(s, p.x, p.y)
          && s.grid[(s.py + p.y) * GW + (s.px + p.x)] === CLAIMED);
        if (ok.length === 1) { s.dir = ok[0]; s.lastDir = ok[0]; return; }
      }
      s.dir = { x: 0, y: 0 };
      return;
    }

    const ni = ny * GW + nx;
    // Before the cell test: stepPlayer has TWO position writes and the claimed-ground branch
    // returns before the main one, so a scan placed lower never re-tests a can on the perimeter.
    for (let k = 0; k < s.pickups.length; k++) {
      const pk = s.pickups[k];
      if (!pk.taken && pk.i === ni && collect(s, pk)) return;   // a roller sealed; state is gone
    }
    const cellv = s.grid[ni];
    s.lastDir = { x: d.x, y: d.y };

    if (!s.cutting) {
      if (cellv === CLAIMED) { s.px = nx; s.py = ny; return; }
      s.cutting = true;
      s.cutOrigin = { x: s.px, y: s.py };
      s.corners = [];
      s.lastTrailDir = null;
    }

    s.px = nx; s.py = ny;
    // THE ARC, one chamfer at a time. A turn taken with the arc rig fitted lays a single
    // diagonal cell into the corner and then resumes the new heading, so a run of turns comes
    // out as a curve rather than a staircase of right angles. It is one step of state, and the
    // fill never learns anything new: a chamfer is a diagonal, and diagonals already seal.
    if (s.arcNext) { s.dir = s.arcNext; s.arcNext = null; }
    if (cellv === EMPTY) {
      s.grid[ni] = TRAIL;
      s.trail.push(ni);
      // Keep only the corners: render walks ~15 points instead of ~200 every frame.
      const ld = s.lastTrailDir;
      if (ld && ld.x === d.x && ld.y === d.y) s.corners[s.corners.length - 1] = ni;
      else s.corners.push(ni);
      s.lastTrailDir = { x: d.x, y: d.y };
      return;
    }
    // back on claimed ground — the cut seals
    s.dir = { x: 0, y: 0 };
    closeLoop(s);
    if (s.sealsMax) {
      // LIMITED CUTS. Every seal spends one, and the last one had better have been worth it.
      s.sealsLeft -= 1;
      if (s.pct < s.L.target && s.sealsLeft <= 0) {
        /* Out of seals, short of target. Not a death -- nothing touched the writer -- so it
           ends the attempt the way running out of anything should: the board stops, the panel
           says why, and the same retry and skip offers apply. */
        s.phase = 'lose'; s.shake = 0.6; s.outOfSeals = true; cue.lose(); vibrate(26);
        track('level_end', {
          level: s.levelIdx + 1, result: 'lose', pct: Math.round(s.pct), mark: 0,
          hearts: s.hearts, revived: !!s.revived, daily: !!s.isDaily, seals: true,
          secs: s.t0 ? (performance.now() - s.t0) / 1000 : 0,
        });
        return;
      }
    }
    if (s.pct >= s.L.target) startWin(s);
  };

  /* --- drone: drift and bounce inside the unpainted area (the original behaviour) --- */
  /* VOLFIED'S TWO MISSING BEHAVIOURS.
   *
   * Measured before these existed: the best straight cut paid 50% on every board at every
   * depth, so two cuts finished most of the campaign and nothing on the board had any way to
   * argue. That is not a pacing problem, it is an absence: in Volfied a straight line through
   * the middle is suicide, and THAT is why the player nibbles from the edge and why a stage
   * lasts. Nothing here made a long cut dangerous.
   *
   * 1. THE MINIONS PURSUE WHILE YOU DRAW. Taito's small enemies "bounce within open spaces,
   *    pursuing the ship aggressively during drawing". Ours bounced and nothing else, so the
   *    open middle of the board was the safest place on it. They now steer toward the writer's
   *    HEAD while a line is open, and go back to bouncing the moment it seals -- a body that
   *    homed permanently would make the rail unusable and the game unplayable.
   *
   * 2. THE MARKED BODY PATROLS THE FRONTIER. Taito's boss "patrols the edges of unclaimed
   *    areas". Ours drifted through the middle at random, which puts it exactly where it does
   *    not matter. The frontier -- where claimed meets unclaimed -- is where every cut starts
   *    and ends, so a body that lives there is a body the player has to plan around on every
   *    single cut, rather than one they happen to bump into.
   */
  const HUNT_BIAS = 3.4;        // cells/s^2 of steering toward the head while a line is open
  const HUNT_BIAS_HOLD = 2.0;   // the same, for the big bodies that hold ground
  const FRONTIER_BIAS = 2.2;    // and toward the claimed edge, for the bodies that hold ground
  /* HOLDERS KEEP AWAY FROM EACH OTHER, and this is load-bearing rather than flavour. Frontier
     patrol pulls every holder toward the same place -- the claimed edge -- and three holders
     that have drifted into one corner are ONE holder: a single cut fences all of them into a
     strip and the five-second board is back. The separation only switches on inside HOLD_NEAR,
     so it never fights the patrol, it only refuses to let it collapse. */
  const HOLD_APART = 4.4;
  const HOLD_NEAR = 11;

  /* The nearest cell that is open but touching ground the player holds. Searched outward in
     rings from the body so the cost is proportional to how far it has strayed, not to the
     board -- this runs for one body every frame. */
  const nearestFrontier = (s, ex, ey) => {
    const cx = Math.floor(ex), cy = Math.floor(ey);
    for (let r = 1; r <= 14; r++) {
      let bx = -1, by = -1, bd = 1e9;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;   // ring only
          const x = cx + dx, y = cy + dy;
          if (x < 1 || y < 1 || x >= GW - 1 || y >= GH - 1) continue;
          if (s.grid[y * GW + x] !== EMPTY) continue;
          let touches = false;
          for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (s.grid[(y + ay) * GW + (x + ax)] === CLAIMED) { touches = true; break; }
          }
          if (!touches) continue;
          const d = dx * dx + dy * dy;
          if (d < bd) { bd = d; bx = x; by = y; }
        }
      }
      if (bx >= 0) return { x: bx + 0.5, y: by + 0.5 };
    }
    return null;
  };

  const steerToward = (e, tx, ty, accel, dt) => {
    const dx = tx - e.x, dy = ty - e.y;
    const m = Math.hypot(dx, dy) || 1;
    const spd = Math.hypot(e.vx, e.vy) || 1;
    e.vx += (dx / m) * accel * dt;
    e.vy += (dy / m) * accel * dt;
    // Re-normalise to the body's own speed: steering must change WHERE it is going, never how
    // fast. A body that accelerated every frame it steered would end the board at ramming speed.
    const nm = Math.hypot(e.vx, e.vy) || 1;
    e.vx = (e.vx / nm) * spd;
    e.vy = (e.vy / nm) * spd;
  };

  const driftStep = (s, e, dt) => {
    /* Steering happens before the move, and only for bodies that SEED the fill -- the drifting
       threats. A tack does not move and a beam is a column index; neither has anywhere to go. */
    if (e.seeds === 'body' && s.phase === 'play' && s.smokeT <= 0) {
      if (e.holds) {
        /* ONLY THE MARKER PATROLS THE EDGE. Measured with a bot that takes small safe bites:
           with every holder steering to the frontier, four bodies sat on exactly the cells a
           bite has to cross, and board 150 stalled at 25% after three minutes -- the game had
           gone from five seconds to a wall. Taito's boss patrols the edge; the rest of the
           field bounces. The other holders still HOLD (the big lazy cut still pays nothing)
           but they drift, so the board opens and closes around them instead of being guarded
           at every point at once. */
        /* ...and a holder goes for an OPEN LINE like everything else does. Once a closed line
           always took a side, a long cut stopped being something the holders cared about --
           they drifted while the player walked a rail-to-rail line through the middle of them
           for half the board, and board 170 paid 50% six times out of six. Volfied's boss rushes
           your line; these do too, a little slower than the small ones, because they are big. */
        if (s.cutting && s.trail.length) {
          steerToward(e, s.px + 0.5, s.py + 0.5, HUNT_BIAS_HOLD, dt);
        } else if (e.outside) {
          const f = nearestFrontier(s, e.x, e.y);
          if (f) steerToward(e, f.x, f.y, FRONTIER_BIAS, dt);
        }
        for (const o of s.enemies) {
          if (o === e || !o.holds) continue;
          const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy);
          if (d > HOLD_NEAR || d < 0.001) continue;
          // away from the crowd, harder the closer it got
          steerToward(e, e.x + dx / d, e.y + dy / d, HOLD_APART * (1 - d / HOLD_NEAR), dt);
        }
      } else if (s.cutting && s.trail.length) {
        steerToward(e, s.px + 0.5, s.py + 0.5, HUNT_BIAS, dt);
      }
    }
    // A warden has WIDTH. Testing its centre cell alone made "it shrinks" a purely cosmetic
    // claim — the whole point is that a gap which held it at full size stops holding it.
    const solid = e.rad > 0.6
      ? (x, y) => {
        const r = e.rad;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (solidAt(s.grid, x + dx * r, y + dy * r)) return true;
          }
        }
        return false;
      }
      : (x, y) => solidAt(s.grid, x, y);
    // Clamp per-axis travel below half a cell and RE-CHECK after the bounce, or a fast
    // drone phases into painted ground and vibrates inside the wall forever.
    const mx = Math.min(0.45, Math.abs(e.vx * dt)) * Math.sign(e.vx);
    let nx = e.x + mx;
    if (solid(nx, e.y)) { e.vx = -e.vx; nx = e.x - mx; if (solid(nx, e.y)) nx = Math.floor(e.x) + 0.5; }
    const my = Math.min(0.45, Math.abs(e.vy * dt)) * Math.sign(e.vy);
    let ny = e.y + my;
    if (solid(e.x, ny)) { e.vy = -e.vy; ny = e.y - my; if (solid(e.x, ny)) ny = Math.floor(e.y) + 0.5; }
    e.x = nx; e.y = ny;
  };

  // Test the AREA the body covers, not its centre pixel. A point test against a body drawn
  // more than a cell wide reads as the game cheating, in both directions.
  const biteCheck = (s, e) => {
    if (!s.cutting) {
      if (s.guardOut && touchingWriter(s, e, 1.1)) groundHit(s);
      return;
    }
    // The four +/-0.55 corners never include the cell the enemy is standing IN, so a drone
    // sitting exactly on the line sampled only its diagonal neighbours and touched nothing.
    // Five samples: its own cell first, then the corners.
    for (let k = -1; k < 4; k++) {
      const ax = k < 0 ? Math.floor(e.x) : Math.floor(e.x + (k & 1 ? 0.55 : -0.55));
      const ay = k < 0 ? Math.floor(e.y) : Math.floor(e.y + (k & 2 ? 0.55 : -0.55));
      if (ax >= 0 && ay >= 0 && ax < GW && ay < GH && s.grid[ay * GW + ax] === TRAIL) {
        spawnSpark(s, e, ay * GW + ax);
        return;
      }
    }
  };

  /* A tack is a fixed point your line may not come near. It does not chase and it cannot be
     outrun; it is simply somewhere the route does not go. */
  const tackBite = (s, e) => {
    if (!s.cutting || !s.trail.length) return;
    const r2 = TACK_R * TACK_R;
    let hit = false;
    for (let k = 0; k < s.trail.length && !hit; k++) {
      const i = s.trail[k], x = i % GW, y = (i / GW) | 0;
      const dx = e.x - (x + 0.5), dy = e.y - (y + 0.5);
      if (dx * dx + dy * dy <= r2) hit = true;
    }
    if (!hit) return;
    // AT THE ANCHOR, like the fuse, and not at the point of contact like everything else. A
    // line approaches a tack head-first, so the first cell inside its reach is always the head —
    // which lights a spark on top of the player and lands the hit in the same tick, with no
    // race at all. The game's whole promise is that contact buys you a run home. A tack is not
    // a body that touches your line at a point; it is a field the line entered, and a line that
    // has entered one is compromised from its root. Longest possible race, and it never misses.
    spawnSpark(s, e, s.trail[0]);
  };

  /* --- dog: runs on ground you already painted, so going home stops being free --- */
  /* Is there anything worth running at? The old version fell through to "aim at the anchor
     from anywhere on the board", so on a 56-cell line hunting was on for 86% of it — and a
     tell that is on 86% of the time is not a tell, it is the background. */
  /* THE DOG HUNTS WHAT IT CAN ACTUALLY REACH.
     This function used to SKIP every trail cell with a painted 4-neighbour, on the reasoning
     that those are "border territory". But dogWalkable confines the dog to painted ground, and
     dogBite only fires on a trail cell inside its 3x3 -- so the cells it refused to target were
     precisely the only ones it could ever bite, and the cells it chased were ones it could
     never get adjacent to. Measured on board 45, the dog's own teaching board: ninety seconds
     of cutting, sixty-two frames of hunting, and the dog was in biting range on ZERO of them.
     It could not touch the player, ever, on any board.
     Reversed. It now targets the trail where the trail meets ground the player already holds --
     which is also the honest version of what its card promises: going home stops being free. */
  const pickDogTarget = (s, e) => {
    let bx = -1, by = -1, bd = DOG_LEASH * DOG_LEASH;
    for (let k = 0; k < s.trail.length; k += DOG_STRIDE) {
      const i = s.trail[k], x = i % GW, y = (i / GW) | 0;
      const reachable = (x + 1 < GW && s.grid[i + 1] === CLAIMED)
        || (x > 0 && s.grid[i - 1] === CLAIMED)
        || (y + 1 < GH && s.grid[i + GW] === CLAIMED)
        || (y > 0 && s.grid[i - GW] === CLAIMED);
      if (!reachable) continue;
      const dx = x + 0.5 - e.x, dy = y + 0.5 - e.y, d2 = dx * dx + dy * dy;
      if (d2 < bd) { bd = d2; bx = x + 0.5; by = y + 0.5; }
    }
    if (bx < 0) return false;
    e.gx = bx; e.gy = by;
    return true;
  };

  const dogWalkable = (s, cx, cy) => (cx >= 0 && cy >= 0 && cx < GW && cy < GH
    && s.grid[cy * GW + cx] === CLAIMED);
  const openNear = (s, cx, cy) => (cx >= 0 && cy >= 0 && cx < GW && cy < GH
    && s.grid[cy * GW + cx] !== CLAIMED);

  const stepDog = (s, e, dt) => {
    // Phase guard first: during a rewind the line is popped every frame, and a dog holding a
    // stale target chases a cell that no longer exists.
    const eligible = s.phase === 'play' && s.cutting && s.smokeT <= 0
      && s.trail.length >= e.grace;
    e.retarget -= dt;
    if (eligible && e.retarget <= 0) {
      e.retarget = DOG_RETARGET;
      const found = pickDogTarget(s, e);
      // ALERT first, HUNT second. The bark used to fire on the same frame the sprint engaged,
      // so the warning arrived with the thing it was warning about. 0.35s of ears-up between.
      if (found && e.state === 'patrol') { e.state = 'alert'; e.alertT = DOG_ALERT; cue.bark(); }
      else if (!found && e.state !== 'patrol') { e.state = 'patrol'; e.alertT = 0; }
    } else if (!eligible && e.state !== 'patrol') {
      e.state = 'patrol'; e.alertT = 0;
    }
    if (e.state === 'alert') {
      e.alertT -= dt;
      if (e.alertT <= 0) e.state = 'hunt';
    }
    e.hunting = e.state === 'hunt' ? 1 : 0;

    // Continuous motion. It used to snap a whole cell at a time, so at spd 9 it was motionless
    // on ~85% of frames and the 1.45x "sprint" only took that to 78% — which was the entire
    // visible difference between calm and hunting.
    const mult = e.state === 'hunt' ? DOG_HUNT : (e.state === 'alert' ? 0.35 : 1);
    e.tStep += dt * e.spd * mult;
    let guard = 0;
    while (e.tStep >= 1 && guard++ < 4) {
      e.tStep -= 1;
      const cx = e.cx, cy = e.cy;

      // "Frontier" means touching UNPAINTED ground INSIDE the board: counting the board edge
      // let the dog hug the outer ring, two cells from anything the player can draw.
      // But the four inner edges of a 2-thick border ring are not 4-connected to each other
      // — their corners have no unpainted neighbour at all — so a strict frontier filter
      // traps the dog on one side forever. Prefer the frontier, fall back to any painted step.
      const front = [], any = [];
      for (const [ax, ay] of DIRS4) {
        if (!dogWalkable(s, cx + ax, cy + ay)) continue;
        any.push([ax, ay]);
        const fx = cx + ax, fy = cy + ay;
        if (openNear(s, fx + 1, fy) || openNear(s, fx - 1, fy)
          || openNear(s, fx, fy + 1) || openNear(s, fx, fy - 1)) front.push([ax, ay]);
      }
      if (!any.length) { e.tStep = 0; break; }

      // Never reverse unless it is the only way out — reversing is what turns a patrol into
      // a jitter. And when the only FRONTIER step left is a reversal, take a plain painted
      // step instead: that is the corner, and refusing it is what pinned the dog to one edge.
      const fwd = (list) => list.filter(([ax, ay]) => !(ax === -e.hx && ay === -e.hy));
      let pool = fwd(front);
      if (!pool.length) pool = fwd(any);
      if (!pool.length) pool = front.length ? front : any;

      // Always LAP, never steer. Steering toward a target out in open wall cannot work — the
      // dog only walks painted ground, so that target is unreachable by construction, and
      // greedy distance on a ring just paces underneath it. It laps the frontier of what you
      // own and RUNS once it has your scent: legible, impossible to get stuck, and it still
      // guards the way home, because your anchor sits on the frontier too.
      const order = [[e.hx, e.hy], [e.hy, -e.hx], [-e.hy, e.hx]];
      let best;
      for (const [ax, ay] of order) {
        if (pool.some(([bx, by]) => bx === ax && by === ay)) { best = [ax, ay]; break; }
      }
      if (!best) best = pool[0];
      if (!best) { e.tStep = 0; break; }

      e.hx = best[0]; e.hy = best[1];
      e.fx = cx; e.fy = cy;                 // the cell being left, for the interpolation
      e.cx = cx + best[0]; e.cy = cy + best[1];
      e.paw.push({ x: cx + 0.5, y: cy + 0.5, t: 0 });
      if (e.paw.length > 10) e.paw.shift();
    }
    for (const q of e.paw) q.t += dt;
    const f = Math.min(1, Math.max(0, e.tStep));
    e.x = e.fx + (e.cx - e.fx) * f + 0.5;
    e.y = e.fy + (e.cy - e.fy) * f + 0.5;
  };

  /* THE DOG CATCHES THE WRITER, NOT THE LINE.
     Three passes of archaeology on this enemy, and the answer was that its reach was never the
     bug -- its TARGET was. It can only stand on painted ground, so the only part of a line it
     can ever touch is the one cell where that line leaves home; measured on its own teaching
     board, sixty seconds of cutting produced zero bites. A threat with a one-cell window is not
     a threat, it is a rumour.
     Volfied's border enemies do not chase your line at all: they run the boundary and they
     catch the SHIP. That is also, word for word, what this one's card has always promised --
     "it runs on ground you already hold, going home stops being free" -- so the card was right
     and the code was doing something else. It now costs a heart on contact with the writer
     anywhere on painted ground, cover or no cover, and keeps the line-bite as a bonus for the
     moment it corners you mid-cut. */
  const dogBite = (s, e) => {
    /* IT LUNGES OFF ITS OWN GROUND. The last thing standing between this enemy and doing its
       job was arithmetic: it may only STAND on painted ground, the writer is almost never on
       painted ground -- it is out in the open, cutting -- and both reaches were one cell. Two
       things that can never be in the same place cannot threaten each other.
       A dog on a boundary can reach across it. Hunting, it reaches DOG_LUNGE cells, which is
       far enough to take the writer working just off the edge and to bite a line running
       parallel to the border. Patrolling, it keeps the old one-cell body, so the reach is
       something the bark earns rather than something it always has. */
    const reach = e.state === 'hunt' ? DOG_LUNGE : 1.15;
    if (touchingWriter(s, e, reach)) { groundHit(s); return; }
    if (!s.cutting) return;
    const R = e.state === 'hunt' ? 2 : 1;
    const cx = Math.floor(e.x), cy = Math.floor(e.y);
    for (let ay = -R; ay <= R; ay++) {
      for (let ax = -R; ax <= R; ax++) {
        const bx = cx + ax, by = cy + ay;
        if (bx < 0 || by < 0 || bx >= GW || by >= GH) continue;
        if (s.grid[by * GW + bx] === TRAIL) { spawnSpark(s, e, by * GW + bx); return; }
      }
    }
  };

  /* --- patrol light: a sweeping beam that catches the WRITER, never the paint --- */
  const stepLight = (s, e, dt) => {
    e.pos += e.vel * dt;
    if (e.pos < BORDER) { e.pos = BORDER; e.vel = -e.vel; }
    if (e.pos > GW - BORDER) { e.pos = GW - BORDER; e.vel = -e.vel; }
    e.x = e.pos;
  };

  // Head only. A beam that killed every trail cell it crossed would destroy a line the player
  // was nowhere near. Because it tests s.px alone, a horizontal cut at 24 c/s outruns a
  // 7-10 c/s beam trivially — it taxes exactly one thing, the vertical cut.
  /* Anything solid overhead casts a shadow the beam cannot reach into — except a WINDOW,
     which is glass. Standing in a fixture's shadow is the counterplay, and you can see it. */
  const inShadow = (s, x, y) => {
    for (let yy = y - 1; yy >= BORDER; yy--) {
      const i = yy * GW + x;
      const k = s.kindAt[i];
      if (!k) continue;
      if (k === 3) return false;      // glass: the light goes through
      return true;
    }
    return false;
  };

  const lightBite = (s, e) => {
    if (s.phase !== 'play' || s.invuln > 0 || s.smokeT > 0) return;
    if (!s.cutting && !s.guardOut) return;
    if (Math.abs(e.pos - (s.px + 0.5)) >= e.width) return;
    if (inShadow(s, s.px, s.py)) return;
    if (!s.cutting) groundHit(s);
    else hitTrail(s, e);
  };

  /* THE WARDEN'S SHOTS. Volfied's bosses mostly shoot, and a shot that lands on your open line
     lights the same spark a body would — which is how a boss can threaten a line it is nowhere
     near. The wind-up is drawn, so a shot is always something you were told about. */
  const stepBoss = (s, e, dt) => {
    if (!e.boss || !s.cutting || s.smokeT > 0) { e.shotT = Math.max(e.shotT, BOSS_TELL); return; }
    e.shotT -= dt;
    if (e.shotT > 0) return;
    e.shotT = e.shotEvery;
    // Aimed at the head of the cut, because the head is the thing worth threatening.
    const tx = s.px + 0.5, ty = s.py + 0.5;
    const d = Math.hypot(tx - e.x, ty - e.y) || 1;
    s.shots.push({ x: e.x, y: e.y, vx: (tx - e.x) / d * SHOT_SPD, vy: (ty - e.y) / d * SHOT_SPD, t: 0 });
    if (s.shots.length > 6) s.shots.shift();
    cue.shot();
  };

  const stepShots = (s, dt) => {
    if (!s.shots.length) return;
    let w = 0;
    for (let k = 0; k < s.shots.length; k++) {
      const sh = s.shots[k];
      sh.t += dt;
      // Stepped in halves so a 13 c/s shot cannot skip over a one-cell line.
      let alive = sh.t < 4;
      for (let step = 0; step < 2 && alive; step++) {
        sh.x += sh.vx * dt * 0.5;
        sh.y += sh.vy * dt * 0.5;
        const cx = Math.floor(sh.x), cy = Math.floor(sh.y);
        if (cx < 0 || cy < 0 || cx >= GW || cy >= GH) { alive = false; break; }
        const v = s.grid[cy * GW + cx];
        if (v === TRAIL) { spawnSpark(s, null, cy * GW + cx); alive = false; break; }
        if (v === WALL || v === CLAIMED) { alive = false; break; }
      }
      if (alive) s.shots[w++] = sh;
    }
    s.shots.length = w;
  };

  const stepEnemies = (s, dt) => {
    for (const e of s.enemies) {
      e.wob += dt * 4;
      if (e.sparkCd > 0) e.sparkCd -= dt;
      // Smoke does not merely stop them biting — it stops them DEAD. "Nothing can bite you"
      // is invisible when nothing was about to; four drones hanging motionless is not.
      if (s.smokeT > 0) continue;
      if (e.t === 'dog') stepDog(s, e, dt);
      else if (e.t === 'light') stepLight(s, e, dt);
      else if (e.t === 'tack') { /* it does not move, and that is the whole of it */ }
      else {
        if (e.t === 'wasp') {
          // Re-aimed on a clock rather than only on a bounce: a body that keeps its heading
          // until it hits something is predictable no matter how fast it is going.
          e.turnT -= dt;
          if (e.turnT <= 0) {
            e.turnT = WASP_TURN;
            const a = (e.wob * 2.399963) % (Math.PI * 2);   // golden-angle, so it never cycles
            const sp = Math.hypot(e.vx, e.vy) || e.spd;
            e.vx = Math.cos(a) * sp; e.vy = Math.sin(a) * sp;
          }
        }
        driftStep(s, e, dt);
        stepBoss(s, e, dt);
      }
      if (!e.harm || s.phase !== 'play' || s.smokeT > 0) continue;
      if (e.t === 'light') lightBite(s, e);
      else if (e.t === 'dog') dogBite(s, e);
      else if (e.t === 'tack') tackBite(s, e);
      else biteCheck(s, e);
    }
  };

  // Only the live head of the cut is in danger. Scanning all 200 cells at radius 4 made
  // "near miss" the ambient state on the later levels — and the red vignette permanent.
  // Strided over the WHOLE line rather than a head window: the old early-out was measured
  // from the player, which is only valid for a head window, and a window has edges to get
  // wrong. Stride 4 over 250 cells is ~63 samples per enemy per frame.
  const nearMiss = (s) => {
    if (!s.cutting || !s.trail.length || s.smokeT > 0) return 0;
    const R2 = NEAR_R * NEAR_R;
    let best = R2;
    for (const e of s.enemies) {
      if (!e.harm || e.t === 'light') continue;
      let d2 = (e.x - s.px) * (e.x - s.px) + (e.y - s.py) * (e.y - s.py);
      if (d2 < best) best = d2;
      for (let k = 0; k < s.trail.length; k += NEAR_STRIDE) {
        const i = s.trail[k], x = i % GW, y = (i / GW) | 0;
        const dx = e.x - x, dy = e.y - y;
        d2 = dx * dx + dy * dy;
        if (d2 < best) best = d2;
      }
    }
    if (best >= R2) return 0;
    // Curved, not linear: a linear falloff put a drone 2 cells off the line at 0.26, which is
    // an 84%-speed drone behind a 9%-alpha vignette — no signal at all. The BUDGET, not a
    // small radius, is what keeps this an event rather than the ambient state.
    return Math.pow(1 - Math.sqrt(best) / NEAR_R, 0.6);
  };

  const tick = (s, dtRaw) => {
    // Decay first, above every early return. These used to sit at the bottom, so the board
    // convulsed for the whole rewind and the danger vignette hung at full red forever.
    s.animT += dtRaw;          // above every early return, so the writer breathes during the peek
    s.shake = Math.max(0, s.shake - dtRaw * 3);
    s.invuln = Math.max(0, s.invuln - dtRaw);
    s.markerPulse = Math.max(0, s.markerPulse - dtRaw);
    if (s.flashes.length) {
      let w = 0;
      for (let k = 0; k < s.flashes.length; k++) {
        const f = s.flashes[k]; f.t += dtRaw;
        if (f.t < 0.45) s.flashes[w++] = f;
      }
      s.flashes.length = w;
    }

    if (s.paused) return;
    // A brief freezes the whole board, not just the threats: a drone drifting behind a card
    // the player is reading has already moved somewhere they did not watch it go.
    if (s.brief) return;

    // These decay BELOW the pause gate on purpose: shake and invuln deliberately tick behind
    // a full-screen ad, but a smoke timer must not, or a rewarded video eats the power-up the
    // player just picked up.
    s.smokeT = Math.max(0, s.smokeT - dtRaw);
    s.heartPop = Math.max(0, s.heartPop - dtRaw);
    s.draftT = Math.max(0, s.draftT - dtRaw);
    s.shieldPop = Math.max(0, s.shieldPop - dtRaw);
    for (const f of s.fixtures) if (f.burstT > 0) f.burstT = Math.max(0, f.burstT - dtRaw);

    // THE COVER, draining. Smoke stops it — nothing can see you, so nothing is wearing it
    // down, which is exactly what Volfied's P did and it costs no new art to say so.
    /* ...and ONLY WHILE YOU ARE SAFE. This is Volfied's own rule -- the shield counter runs down
       while the ship sits on the boundary, never while it is out cutting -- and the board's new
       pace needed it. MEASURED: once a sector took 40 to 120 seconds instead of five, every
       deep board was lost with the cover gone and three hearts taken on the rail, by a bot that
       was never once touched on a cut. The cover was tuned for five-second boards and was
       simply running out on a player who was doing everything right.
       Now cutting costs no cover and every seal pays some back, so the clock only runs out on
       a player who stands still -- which is the one thing it was ever meant to punish. */
    if (s.guardMax > 0 && s.phase === 'play' && !s.paused && s.smokeT <= 0
      && (!s.cutting || s.rushClock)) {
      s.guard = Math.max(0, s.guard - dtRaw);
      if (!s.guardWarned && s.guard <= GUARD_WARN) { s.guardWarned = true; cue.fuse(); }
      if (s.guard <= 0 && !s.guardOut) {
        s.guardOut = true;
        s.shake = Math.max(s.shake, 0.7);
        s.toast = { kind: 'patch', text: 'uncovered', t: 0 };
        cue.spark();
        vibrate(30);
      }
    }
    if (s.toast) { s.toast.t += dtRaw; if (s.toast.t > TOAST_TIME) s.toast = null; }
    if (s.puffs.length) {
      let w = 0;
      for (let k = 0; k < s.puffs.length; k++) {
        const f = s.puffs[k]; f.t += dtRaw;
        if (f.t < 0.6) s.puffs[w++] = f;
      }
      s.puffs.length = w;
    }

    if (s.phase === 'peek') {
      s.peekT += dtRaw;
      if (s.peekT >= PEEK_MS / 1000) { s.peekT = PEEK_MS / 1000; s.phase = 'play'; }
      // Threats move during the peek — that is when their rhythm is learnable. Safe: every
      // bite path is gated on phase === 'play' (stepEnemies, lightBite, spawnSpark, hitTrail).
      stepEnemies(s, dtRaw);
      return;
    }

    if (s.phase === 'win') {
      s.winT += dtRaw;
      if (s.winT >= WIN_HOLD) {
        s.revealDone = true;
        const t = Math.min(1, (s.winT - WIN_HOLD) / WIN_SWEEP);
        const want = Math.floor(t * s.winOrder.length);
        while (s.winIdx < want) {
          const i = s.winOrder[s.winIdx++];
          punch(i % GW, (i / GW) | 0);
          if ((s.winIdx & 63) === 0) cue.peel();
        }
      }
      s.slow = 0;
      return;
    }
    if (s.phase === 'lose') { s.slow = 0; return; }

    if (s.phase === 'rewind') {
      s.rewindAcc += dtRaw * (s.rewindSpeed || 200);
      while (s.rewindAcc >= 1 && s.trail.length) {
        s.rewindAcc -= 1;
        const i = s.trail.pop();
        s.grid[i] = EMPTY;
        if (s.trail.length) { const j = s.trail[s.trail.length - 1]; s.px = j % GW; s.py = (j / GW) | 0; }
      }
      if (!s.trail.length) {
        if (s.cutOrigin) { s.px = s.cutOrigin.x; s.py = s.cutOrigin.y; }
        s.cutting = false; s.cutOrigin = null; s.corners = []; s.lastTrailDir = null;
        s.dir = { x: 0, y: 0 };
        s.phase = 'play';
        s.freeRewind = false;
        s.invuln = INVULN;         // no burning three hearts in two seconds on a held finger
      }
      s.slow = 0;
      stepEnemies(s, dtRaw);
      return;
    }

    /* ---- play ---- */
    const danger = nearMiss(s);
    s.slowBudget = Math.min(SLOW_BUDGET, s.slowBudget + dtRaw * 0.2);
    const want = s.slowBudget > 0 ? danger : 0;
    const prevSlow = s.slow;
    s.slow += (want - s.slow) * Math.min(1, dtRaw * 10);
    if (s.slow > 0.05) s.slowBudget -= dtRaw;
    if (s.wardT > 0) {
      s.wardT -= dtRaw;
      if (s.wardT <= 0) { s.shield = 1; s.shieldPop = 0.5; cue.free(); }
    }
    if (prevSlow < 0.35 && s.slow >= 0.35) cue.near();

    // The THREAT slows, not the player. Scaling one dt for both removed 45% of the
    // player's agility at the exact moment they needed it — bullet time backwards.
    const dtP = dtRaw * (1 - s.slow * SLOW_PLAYER);
    const dtE = dtRaw * (1 - s.slow * SLOW_ENEMY);

    if (schemeRef.current === 'draw' && s.touch) {
      const dx = s.touch.x - (s.px + 0.5);
      const dy = s.touch.y - (s.py + 0.5);
      const adx = Math.abs(dx), ady = Math.abs(dy);
      if (adx < DEAD && ady < DEAD) {
        if (!s.cutting) s.dir = { x: 0, y: 0 };      // while cutting, hold the heading
      } else {
        const wantH = s.lastAxis === 'h' ? adx * AXIS_HYST >= ady : adx >= ady * AXIS_HYST;
        s.lastAxis = wantH ? 'h' : 'v';
        const ax = Math.sign(dx) || 0, ay = Math.sign(dy) || 0;
        /* With the rake fitted a drag held near the diagonal gets the diagonal FIRST, and the
           two axis headings stay behind it as the fallbacks -- so the finger never sticks when
           the diagonal is blocked and the gesture is the same one it always was. */
        const diagFirst = s.rig && s.rig.diagonals && ax && ay
          && adx >= ady / DIAG_BAND && ady >= adx / DIAG_BAND;
        const order = diagFirst
          ? [{ x: ax, y: ay }, { x: ax, y: 0 }, { x: 0, y: ay }, { x: -ax, y: 0 }, { x: 0, y: -ay }]
          : wantH
            ? [{ x: ax, y: 0 }, { x: 0, y: ay }, { x: 0, y: -ay }, { x: -ax, y: 0 }]
            : [{ x: 0, y: ay }, { x: ax, y: 0 }, { x: -ax, y: 0 }, { x: 0, y: -ay }];
        for (let k = 0; k < order.length; k++) {
          const c = order[k];
          if (!c.x && !c.y) continue;
          const isPerp = !diagFirst && (wantH ? !!c.y : !!c.x);
          if (k < 3 && isPerp && (wantH ? ady : adx) < PERP_MIN) continue;
          if (canStep(s, c.x, c.y)) { s.dir = c; break; }
        }
      }
    }

    // Take a turn immediately when the ship has barely left its cell. A third of all turns
    // stop being "buffered" and start being instant, for a 3px lateral shift nobody sees.
    if (s.pending && s.moveAcc < TURN_SNAP
      && (s.pending.x !== s.dir.x || s.pending.y !== s.dir.y)
      && canStep(s, s.pending.x, s.pending.y)) {
      turnTo(s, s.pending);
      s.pending = null;
    }

    const cutSpd = (s.rig && s.rig.cutSpeed) || SPEED_CUT;
    const wantSpeed = (s.cutting ? cutSpd : SPEED_SAFE) * (s.fast ? SPEED_MULT() : 1);
    s.speedCur += (wantSpeed - s.speedCur) * Math.min(1, dtP * 12);
    s.moveAcc += dtP * s.speedCur;
    let guard = 0;
    while (s.moveAcc >= 1 && guard++ < 12) {
      s.stepCost = 1;
      stepPlayer(s);
      s.moveAcc -= s.stepCost;
      if (s.phase !== 'play') break;
    }
    if (s.phase === 'play') stepEnemies(s, dtE);

    // Boxed in by your own trail: ask whether a legal move EXISTS, never whether input is
    // pending. The old test required !s.pending, and a pending that can never be consumed
    // is exactly what being boxed in produces — an unrecoverable freeze on level 1.
    // Only when NO legal move exists. Stopping dead against an obstacle is now an ordinary
    // event with obstacles on the board — the player still has three directions and half a
    // second to think, and taking their cut away for standing still is a papercut, not mercy.
    if (s.phase === 'play' && s.cutting && !s.dir.x && !s.dir.y
      && !DIRS8.some(([a, b]) => canStep(s, a, b))) {
      s.stuckT += dtRaw;
      if (s.stuckT > 0.4) { beginRewind(s, true); cue.free(); }
    } else s.stuckT = 0;

    // THE FUSE. Without it the dominant strategy against every threat here is: draw a long
    // line, freeze where nothing is, watch the drone turn away, resume. Gating on trail
    // LENGTH rather than on s.dir also catches a player pressed against their own line, and
    // it resets the instant one cell is laid — so any forward motion is safety.
    // The fuse is now just a spark lit at the ANCHOR, so there is one visual language in the
    // game for "something is running down your line and you are on a clock".
    if (s.phase === 'play' && s.cutting && s.trail.length && s.L.fuse) {
      if (s.trail.length === s.fuseLen) s.fuseT += dtRaw;
      else {
        s.fuseLen = s.trail.length; s.fuseT = 0; s.fuseCued = false;
        s.sparks = s.sparks.filter((sp) => !sp.fuse);      // moving forward puts it out
      }
      if (s.fuseT > FUSE_WARN && !s.sparks.some((sp) => sp.fuse)) {
        s.fuseCued = true;
        cue.fuse();
        s.sparks.push({ idx: 0, acc: 0, free: false, fuse: true });
      }
    } else { s.fuseT = 0; s.fuseLen = -1; s.fuseCued = false; }

    stepShots(s, dtE);
    stepSparks(s, dtRaw);

    // Fixtures that arrive on their own. A wall that waits is invisible; a wall that lands on
    // the player, on their open line, or on a drone is a bug report.
    for (const w of s.timed) {
      if (w.cycle) { stepPhase(s, w, dtRaw); continue; }
      if (w.state === 'hidden') {
        if (s.pct >= w.atPct && safeToPlace(s, w)) { w.state = 'tell'; w.t = 0; cue.winch(); }
      } else if (w.state === 'tell') {
        w.t += dtRaw;
        if (w.t >= 1.2) { placeWall(s, w); w.state = 'solid'; }
      }
    }

    // The OS stealing a gesture must freeze the ship, never leave it driving itself.
    if (s.cutting && s.inputLost && performance.now() - s.inputLost > 900) {
      beginRewind(s, true);
      s.inputLost = 0;
    }

    s.idleT = (s.phase === 'play' && !s.cutting && !s.dir.x && !s.dir.y && !s.pending)
      ? s.idleT + dtRaw : 0;
  };

  /* ----------------------------------------------------------- rendering -- */

  const render = (s) => {
    const g = gfxRef.current;
    const cv = canvasRef.current;
    if (!g || !g.ctx || !cv) return;
    const ctx = g.ctx, cell = g.cell, W = g.W, H = g.H, dpr = g.dpr;

    // The foil only changes on a seal, so bake art+foil+edge shadow once per change instead
    // of blurring a million pixels every frame. shadowBlur is skipped during the win sweep,
    // the one stretch where the cover really does change every frame.
    if (g.bgDirty) {
      g.bgctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.bgctx.clearRect(0, 0, W, H);
      g.bgctx.drawImage(g.art, 0, 0, W, H);
      // NO BLUR ON THE COVER. Blurring the layer made the concrete semi-transparent for half
      // a cell in every direction, which meant the picture showed through OUTSIDE the part the
      // player had actually opened — and the picture is the entire reward, so it must never
      // appear anywhere it has not been earned. The staircase is dissolved by the SHAPE of the
      // punch instead (rounded, in closeLoop), which costs no alpha at all.
      if (s.phase !== 'win') {
        g.bgctx.save();
        g.bgctx.shadowColor = 'rgba(0,0,0,0.55)';
        g.bgctx.shadowBlur = cell * 1.6;
        g.bgctx.drawImage(g.cover, 0, 0, W, H);
        g.bgctx.restore();
      } else {
        g.bgctx.drawImage(g.cover, 0, 0, W, H);
      }
      if (g.wallLayer) g.bgctx.drawImage(g.wallLayer, 0, 0, W, H);
      g.bgDirty = false;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);   // ALL device pixels, or the shake smears
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Shake by scaling outward as well as translating, so the page never shows through.
    const sh = s.shake > 0 ? cell * 0.6 * s.shake : 0;
    if (sh) ctx.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    const bx = -sh, bw = W + sh * 2, bh = H + sh * 2;

    const peeking = s.phase === 'peek';
    const pk = peeking ? Math.min(1, Math.max(0, ((s.peekT || 0) - 0.72) / 0.45)) : 1;
    if (peeking) {
      ctx.drawImage(g.art, bx, bx, bw, bh);
      ctx.globalAlpha = pk;
      ctx.drawImage(g.cover, bx, bx, bw, bh);
      ctx.globalAlpha = 1;
      if (g.wallLayer) ctx.drawImage(g.wallLayer, bx, bx, bw, bh);
    } else {
      ctx.drawImage(g.bg, bx, bx, bw, bh);
    }

    // The beam lands ON the surface, so it is drawn over the wall and under the paint. Not
    // inside the enemy loop — that is gated on !peeking, and the peek is exactly when the
    // player should be learning the sweep's rhythm.
    for (const e of s.enemies) {
      if (e.t !== 'light') continue;
      const bxp = e.pos * cell, half = e.width * cell, soft = e.width * 1.8 * cell;
      const lg = ctx.createLinearGradient(bxp - soft, 0, bxp + soft, 0);
      lg.addColorStop(0, 'rgba(255,246,214,0)');
      lg.addColorStop(0.5, `rgba(255,246,214,${(0.18 + 0.06 * Math.sin(s.animT * 6)).toFixed(3)})`);
      lg.addColorStop(1, 'rgba(255,246,214,0)');
      ctx.fillStyle = lg;
      ctx.fillRect(bxp - soft, 0, soft * 2, H);
      ctx.fillStyle = 'rgba(255,252,235,0.35)';
      ctx.fillRect(bxp - cell * 0.15, 0, cell * 0.3, H);
      ctx.strokeStyle = 'rgba(255,240,180,0.28)';   // the BITE edge, drawn honestly
      ctx.lineWidth = Math.max(1, cell * 0.10);
      ctx.beginPath();
      ctx.moveTo(bxp - half, 0); ctx.lineTo(bxp - half, H);
      ctx.moveTo(bxp + half, 0); ctx.lineTo(bxp + half, H);
      ctx.stroke();
    }

    // Timed fixtures telegraph for 1.2s before they land.
    for (const w of s.timed) {
      if (w.state !== 'tell') continue;
      ctx.save();
      ctx.globalAlpha = 0.3 + 0.3 * Math.sin(s.animT * 8);
      ctx.strokeStyle = ROLE.clock;
      ctx.lineWidth = cell * 0.3;
      ctx.setLineDash([cell * 0.8, cell * 0.8]);
      ctx.strokeRect(w.x * cell, w.y * cell, w.w * cell, w.h * cell);
      ctx.setLineDash([]);
      ctx.restore();
    }

    // A fixture you have not fenced in yet is a PRIZE, and it has to say so or the rule is
    // invisible. Gift-coloured, dashed, slow — an invitation, never an alarm.
    for (const f of s.fixtures) {
      // A phasing block that is away leaves a ghost. Timing a route around something you
      // cannot see at all is not a puzzle, it is a memory test.
      if (f.cycle && !f.burst && f.state !== 'solid') {
        ctx.save();
        ctx.globalAlpha = 0.11;
        ctx.strokeStyle = ROLE.clock;
        ctx.lineWidth = Math.max(1, cell * 0.12);
        ctx.setLineDash([cell * 0.4, cell * 0.6]);
        ctx.strokeRect(f.x * cell, f.y * cell, f.w * cell, f.h * cell);
        ctx.setLineDash([]);
        ctx.restore();
      }
      if (f.state !== 'solid') continue;
      if (f.burstT > 0) {
        const t2 = 1 - f.burstT / BURST_TIME;
        ctx.save();
        ctx.globalAlpha = 1 - t2;
        ctx.strokeStyle = ROLE.gift;
        ctx.lineWidth = Math.max(2, cell * 0.5 * (1 - t2));
        const gx = (f.x + f.w / 2) * cell, gy = (f.y + f.h / 2) * cell;
        ctx.beginPath();
        ctx.arc(gx, gy, cell * (Math.max(f.w, f.h) * 0.5 + t2 * 5), 0, 7);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      if (f.burst || !f.prize) continue;
      // OUTSIDE the fixture, not on it: a dashed line drawn on the pipe reads as part of the
      // pipe's own art, and a line drawn around it reads as a fence waiting to be closed. The
      // alpha floor matters as much as the ceiling — the first version's trough was 0.06 and
      // half the fixtures on the board had no tell at all at any given moment.
      const pad = cell * 0.45;
      ctx.save();
      ctx.globalAlpha = 0.34 + 0.14 * Math.sin(s.animT * 2.2 + f.x);
      ctx.strokeStyle = ROLE.gift;
      ctx.lineWidth = Math.max(1.2, cell * 0.16);
      ctx.setLineDash([cell * 0.85, cell * 0.75]);
      ctx.beginPath();
      const rx0 = f.x * cell - pad, ry0 = f.y * cell - pad;
      const rw0 = f.w * cell + pad * 2, rh0 = f.h * cell + pad * 2;
      if (ctx.roundRect) ctx.roundRect(rx0, ry0, rw0, rh0, cell * 0.5);
      else ctx.rect(rx0, ry0, rw0, rh0);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Pickups. COLOUR says "take this" and is the same for all three; SHAPE says which one.
    // They used to be identical rounded rects at 7.6 x 14px separated by hue alone, which is
    // below any reasonable silhouette floor and unreadable to a colour-blind player.
    for (const pk of s.pickups) {
      if (pk.taken) continue;
      const px = (pk.i % GW) * cell + cell / 2;
      const py = ((pk.i / GW) | 0) * cell + cell / 2 + Math.sin(s.animT * 3 + pk.bob) * cell * 0.22;
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = ROLE.gift;
      ctx.beginPath(); ctx.arc(px, py, cell * PICKUP_R * 1.6, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
      drawPickupGlyph(ctx, pk.kind, px, py, cell);
    }
    // The warden's shots. Small, hot and trailed, so a dot crossing open ground reads as
    // something travelling rather than as a speck of grain.
    for (const sh of s.shots) {
      const sxp = sh.x * cell, syp = sh.y * cell;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,90,60,0.35)';
      ctx.lineWidth = Math.max(1.4, cell * 0.22);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sxp, syp);
      ctx.lineTo(sxp - sh.vx * 0.035 * cell, syp - sh.vy * 0.035 * cell);
      ctx.stroke();
      ctx.fillStyle = ROLE.teeth;
      ctx.beginPath(); ctx.arc(sxp, syp, cell * 0.3, 0, 7); ctx.fill();
      ctx.restore();
    }

    for (const f of s.puffs) {
      const a = 1 - f.t / 0.6;
      if (f.kind === 'caught') {
        // A collapsing bracket in the threat colour: the same shape the marker wears, closing.
        ctx.save();
        ctx.globalAlpha = a;
        ctx.strokeStyle = ROLE.teeth;
        ctx.lineWidth = Math.max(1.6, cell * 0.34 * a);
        ctx.beginPath();
        ctx.arc(f.x * cell, f.y * cell, cell * (0.5 + a * 2.6), 0, 7);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      ctx.globalAlpha = a * 0.6;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(f.x * cell, f.y * cell, cell * (0.6 + (1 - a) * 2.4), 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
    }

    // Peel flashes, one object per seal, drawn as row runs.
    if (s.flashes.length) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let k = 0; k < s.flashes.length; k++) {
        const f = s.flashes[k], r = f.runs;
        ctx.fillStyle = FLASH_STEPS[Math.min(7, Math.max(0, ((1 - f.t / 0.45) * 8) | 0))];
        for (let q = 0; q < r.length; q += 3) {
          ctx.fillRect(r[q + 1] * cell, r[q] * cell, (r[q + 2] - r[q + 1] + 1) * cell, cell);
        }
      }
      ctx.restore();
    }

    // Ship position, interpolated between cells. Drawn at integer cells it was a 17Hz
    // strobe while the blots moved on floats — the player's own avatar was the jankiest
    // thing on screen.
    const moving = s.phase === 'play' && (s.dir.x || s.dir.y) && canStep(s, s.dir.x, s.dir.y);
    const f = moving ? Math.min(1, s.moveAcc) : 0;
    const sx = (s.px + s.dir.x * f) * cell + cell / 2;
    const sy = (s.py + s.dir.y * f) * cell + cell / 2;

    if (s.trail.length && !peeking && s.phase !== 'win') {
      const rew = s.phase === 'rewind';
      // During a rewind the trail only shrinks, so walk it directly; while playing the
      // corner list is ~15 points instead of ~200.
      const pts = rew ? s.trail : s.corners;
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      const o = s.cutOrigin;
      if (o) ctx.moveTo(o.x * cell + cell / 2, o.y * cell + cell / 2);
      for (const i of pts) ctx.lineTo((i % GW) * cell + cell / 2, ((i / GW) | 0) * cell + cell / 2);
      if (f > 0 && s.cutting) ctx.lineTo(sx, sy);

      // Warn before the free rewind fires, so "this cost you nothing" (amber) is visibly
      // a different event from "this cost you a heart" (red).
      const warn = Math.min(1, s.stuckT / 0.4);
      // A free rewind is PAINT (it cost nothing, it is still yours); a costed one is TEETH.
      const paint = rew ? (s.freeRewind ? s.can : ROLE.teeth) : s.can;
      // Overspray, then the wet line, then a sheen. Stacked strokes rather than shadowBlur:
      // near-identical at cell 9 and no full-board layer is allocated per frame.
      ctx.globalAlpha = 0.13 * (1 - warn * 0.4);
      ctx.strokeStyle = paint; ctx.lineWidth = cell * 2.9; ctx.stroke();
      ctx.globalAlpha = 0.26;
      ctx.lineWidth = cell * 1.75; ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = cell * 0.95; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = cell * 0.22;
      ctx.stroke();

      // Drips. Fresh paint runs, and it is the cheapest possible signal that the line is WET.
      ctx.fillStyle = paint;
      ctx.strokeStyle = paint;
      ctx.lineWidth = cell * 0.26;
      const n = s.trail.length;
      for (let k = 2; k < n; k += 6) {
        const i = s.trail[k];
        const dx = (i % GW) * cell + cell / 2, dy = ((i / GW) | 0) * cell + cell / 2;
        const age = 1 - k / n;                       // laid down earlier = run further
        const run = cell * (0.4 + age * 1.9) * (0.6 + ((k * 37) % 11) / 18);
        ctx.beginPath(); ctx.moveTo(dx, dy); ctx.lineTo(dx, dy + run); ctx.stroke();
        ctx.beginPath(); ctx.arc(dx, dy + run, cell * 0.20, 0, 7); ctx.fill();
      }
      // Beads running your own line toward your hand. Amber = the fuse (you stopped moving);
      // red = something touched the line. Either way: seal before it arrives and you pay
      // nothing. One shape, one meaning, two causes.
      for (const sp of s.sparks) {
        const si = s.trail[Math.min(Math.max(0, sp.idx), s.trail.length - 1)];
        if (si == null) continue;
        const bx2 = (si % GW) * cell + cell / 2, by2 = ((si / GW) | 0) * cell + cell / 2;
        // Three causes, three colours, and the third one had to be told apart at a glance:
        // amber = the fuse (you stopped), red = it is running at your hand, violet = it is
        // running at your ANCHOR and what it takes is the whole line.
        const col = sp.fuse ? '255,209,102' : sp.back ? '196,92,255' : '255,90,60';
        ctx.fillStyle = `rgb(${col})`;
        ctx.beginPath(); ctx.arc(bx2, by2, cell * 0.46, 0, 7); ctx.fill();
        ctx.globalAlpha = 0.35 + 0.35 * Math.sin(s.animT * 16);
        ctx.fillStyle = `rgb(${col})`;
        ctx.beginPath(); ctx.arc(bx2, by2, cell * 0.95, 0, 7); ctx.fill();
        ctx.globalAlpha = 1;
        // a short tail so its direction of travel is unmistakable
        const pi = s.trail[sp.back ? Math.min(s.trail.length - 1, sp.idx + 3) : Math.max(0, sp.idx - 3)];
        if (pi != null) {
          ctx.strokeStyle = `rgba(${col},0.5)`;
          ctx.lineWidth = cell * 0.4;
          ctx.beginPath();
          ctx.moveTo((pi % GW) * cell + cell / 2, ((pi / GW) | 0) * cell + cell / 2);
          ctx.lineTo(bx2, by2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (s.phase !== 'win') {
      const R = g.blotR;
      for (const e of s.enemies) {
        const x = e.x * cell, y = e.y * cell;

        if (e.t === 'light') continue;   // drawn in its own pass, below the paint

        if (e.t === 'dog') {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.atan2(e.hy, e.hx || 1));
          const lope = 1 + Math.sin(e.wob * 2) * 0.06;
          ctx.scale(lope, 2 - lope);
          ctx.drawImage(g.dog, -g.dogR, -g.dogR, g.dogR * 2, g.dogR * 2);
          ctx.restore();
          // Honest tells only, and each one says a true thing the dog actually does.
          // A ring around its body used to be the only tell — which reads as a contact
          // radius, and body contact is the one thing this enemy cannot do.
          //
          // (1) THE YARD. It can only walk ground you have already painted. A warm wash
          //     under it, on that ground, is the whole rule in one shape.
          ctx.save();
          const yard = ctx.createRadialGradient(x, y, cell * 0.6, x, y, cell * 4.2);
          yard.addColorStop(0, 'rgba(255,90,60,0.15)');
          yard.addColorStop(1, 'rgba(255,90,60,0)');
          ctx.fillStyle = yard;
          ctx.beginPath(); ctx.arc(x, y, cell * 4.2, 0, 7); ctx.fill();
          // (2) PAW PRINTS — its beat, so you can see where it has been and predict the lap.
          for (const q of e.paw) {
            const a = 1 - q.t / 1.6;
            if (a <= 0) continue;
            ctx.fillStyle = `rgba(255,120,80,${a * 0.32})`;
            ctx.beginPath(); ctx.arc(q.x * cell, q.y * cell, cell * 0.22, 0, 7); ctx.fill();
          }
          ctx.restore();

          if (e.state === 'alert') {
            // (3) EARS UP. 0.35s of wind-up before the sprint, so the bark is a warning and
            //     not a commentary. Two ticks over the head, growing.
            const g2 = 1 - e.alertT / DOG_ALERT;
            ctx.strokeStyle = `rgba(255,209,102,${0.5 + 0.5 * g2})`;
            ctx.lineWidth = Math.max(1.4, cell * 0.2);
            ctx.lineCap = 'round';
            for (const sgn of [-1, 1]) {
              ctx.beginPath();
              ctx.moveTo(x + sgn * cell * 0.5, y - cell * 1.1);
              ctx.lineTo(x + sgn * cell * (0.5 + 0.5 * g2), y - cell * (1.1 + 0.8 * g2));
              ctx.stroke();
            }
          } else if (e.state === 'hunt') {
            // (4) THE LUNGE. It reaches for your LINE, never for you — so the tell points at
            //     the line, and only when the line is actually within reach.
            let bx2 = -1, by2 = -1, bd = 9;
            const dcx = Math.floor(e.x), dcy = Math.floor(e.y);
            for (let ay = -2; ay <= 2; ay++) {
              for (let ax = -2; ax <= 2; ax++) {
                const tx = dcx + ax, ty = dcy + ay;
                if (tx < 0 || ty < 0 || tx >= GW || ty >= GH) continue;
                if (s.grid[ty * GW + tx] !== TRAIL) continue;
                const dd = ax * ax + ay * ay;
                if (dd < bd) { bd = dd; bx2 = tx; by2 = ty; }
              }
            }
            const pulse = 0.5 + 0.5 * Math.sin(s.animT * 14);
            if (bx2 >= 0) {
              ctx.strokeStyle = `rgba(255,90,60,${0.45 + 0.45 * pulse})`;
              ctx.lineWidth = Math.max(1.6, cell * 0.26);
              ctx.lineCap = 'round';
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(bx2 * cell + cell / 2, by2 * cell + cell / 2);
              ctx.stroke();
            }
            // and a speed streak behind it, so a sprint reads as a sprint
            ctx.strokeStyle = 'rgba(255,90,60,0.42)';
            ctx.lineWidth = Math.max(1, cell * 0.55);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x - e.hx * cell * 1.8, y - e.hy * cell * 1.8);
            ctx.stroke();
          }
          continue;
        }

        // THE MARKER, drawn as one. Which body decides the outside is now the single most
        // consequential fact on the board — a player who cannot see it cannot plan a cut — and
        // two identical drones with one silently special is worse than no rule at all. It gets
        // a heavy rotating bracket and a bigger body; the minions get neither, and that reads
        // at a glance as "this one is the wall, the others are cargo".
        // How big this threat is drawn, and which of the four silhouettes it is drawn with.
        // Decided once, so the marker bracket, the clearance ring and the artwork can never
        // disagree about the size of the thing they are all describing.
        const dR = e.boss ? R * Math.max(0.8, e.rad * 0.86)
          : e.t === 'hauler' ? R * 0.69
            : e.t === 'wasp' ? R * 0.58
              : e.t === 'mite' ? R * 0.52
                : e.t === 'slug' ? R * 1.26
                  : e.t === 'ember' ? R * 0.84
                    : (e.holds ? R * Math.max(1, e.rad * 0.86) : R * 0.78);
        const spr = e.boss ? (e.harm ? g.ward : g.wardSoft)
          : e.t === 'hauler' ? (e.harm ? g.haul : g.haulSoft)
            : e.t === 'wasp' ? (e.harm ? g.wasp : g.waspSoft)
              : (e.harm ? g.blot : g.blotSoft);

        /* THE CAGE, drawn in the player's colour: the player built it. A dashed ring at the edge
           of the ground the fill left it, so "boxed in" is something you see rather than a toast
           you have to believe. */
        if (e.caged && e.cageR) {
          ctx.save();
          ctx.strokeStyle = s.can || NEON.cyan;
          ctx.globalAlpha = 0.75;
          ctx.lineWidth = Math.max(1.4, cell * 0.2);
          ctx.setLineDash([cell * 0.7, cell * 0.45]);
          ctx.lineDashOffset = -s.animT * cell * 1.5;
          ctx.beginPath(); ctx.arc(e.cageX * cell, e.cageY * cell, e.cageR * cell, 0, 7); ctx.stroke();
          ctx.restore();
        }

        /* EVERY holder gets the bracket, not just the first one. The rule is now "a room that
           still holds somebody is still the wild", and a player who cannot see all three of
           them is being asked to plan a cut around information the game withheld. */
        if (e.holds) {
          const bR = dR * 0.92;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(s.animT * 0.7);
          ctx.strokeStyle = ROLE.teeth;
          ctx.globalAlpha = 0.55 + 0.2 * Math.sin(s.animT * 3);
          ctx.lineWidth = Math.max(1.6, cell * 0.22);
          ctx.lineCap = 'round';
          for (let q = 0; q < 4; q++) {
            const a0 = q * Math.PI / 2 + 0.34;
            ctx.beginPath();
            ctx.arc(0, 0, bR, a0, a0 + 0.62);
            ctx.stroke();
          }
          ctx.restore();
        }

        if (e.t === 'tack') {
          // A spiked star that sits still and pulses. Nothing else on the board is stationary,
          // so "it never moves" is the first thing the shape has to say.
          const tr = cell * 0.9;
          ctx.save();
          ctx.translate(x, y);
          ctx.globalAlpha = 0.16 + 0.10 * Math.sin(s.animT * 3 + e.wob);
          ctx.fillStyle = ROLE.teeth;
          ctx.beginPath(); ctx.arc(0, 0, cell * TACK_R, 0, 7); ctx.fill();
          ctx.globalAlpha = 1;
          ctx.rotate(s.animT * 0.5);
          ctx.fillStyle = ROLE.teeth;
          ctx.beginPath();
          for (let q = 0; q < 12; q++) {
            const a = q * Math.PI / 6;
            const rr = q % 2 ? tr * 0.38 : tr;
            if (q) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
            else ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          }
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#0a0c12';
          ctx.beginPath(); ctx.arc(0, 0, tr * 0.22, 0, 7); ctx.fill();
          ctx.restore();
          continue;
        }

        // The warden winding up. A shot the player was never told about is a cheap shot.
        if (e.boss && s.cutting && e.shotT < BOSS_TELL && e.shotT > 0) {
          const t2 = 1 - e.shotT / BOSS_TELL;
          ctx.save();
          ctx.strokeStyle = ROLE.teeth;
          ctx.globalAlpha = 0.25 + 0.5 * t2;
          ctx.lineWidth = Math.max(1.6, cell * 0.24);
          ctx.beginPath();
          ctx.arc(x, y, R * e.rad * 0.9 * (1.9 - t2), 0, 7);
          ctx.stroke();
          ctx.restore();
        }

        if (e.t === 'hauler') {
          // The footprint it actually occupies, drawn, because "you cannot get past it" is a
          // claim the player has to be able to check by looking.
          ctx.save();
          ctx.strokeStyle = 'rgba(139,147,166,0.35)';
          ctx.lineWidth = Math.max(1, cell * 0.14);
          ctx.setLineDash([cell * 0.5, cell * 0.5]);
          ctx.beginPath(); ctx.arc(x, y, cell * HAULER_R, 0, 7); ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }
        if (e.t === 'wasp') {
          ctx.save();
          ctx.strokeStyle = ROLE.teeth;
          ctx.globalAlpha = 0.4;
          ctx.lineWidth = Math.max(1.2, cell * 0.16);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - e.vx * 0.05 * cell, y - e.vy * 0.05 * cell);
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.translate(x, y);
        // A warden is drawn at the size it actually occupies, so "it is shrinking" is something
        // the player watches happen rather than something the manual claims. A wasp is turned to
        // its heading: the one threat that re-aims is the one piece of art that points.
        if (e.t === 'wasp') ctx.rotate(Math.atan2(e.vy, e.vx) + Math.sin(e.wob * 2.2) * 0.1);
        else ctx.rotate(Math.sin(e.wob * 0.5) * (e.t === 'hauler' ? 0.04 : 0.12));
        ctx.drawImage(spr, -dR, -dR, dR * 2, dR * 2);
        ctx.restore();
        /* A VARIANT WEARS ITS DIFFERENCE. Size alone cannot carry three of them -- a mite and a
           far-away drone are the same number of pixels -- so each gets a hard ring in its own
           colour, and the ring's thickness is the burn rate: lime hairline = it is only fast,
           orange = it is only big, red and heavy = touching it costs the line. */
        if (VARIANT[e.t]) {
          const v = VARIANT[e.t];
          ctx.strokeStyle = v.ring;
          ctx.globalAlpha = e.harm ? 0.92 : 0.4;
          ctx.lineWidth = Math.max(1.2, cell * (BITE[e.t].rate / 140));
          ctx.beginPath(); ctx.arc(x, y, dR * 1.1, 0, 7); ctx.stroke();
          ctx.globalAlpha = 1;
        }
        // The lens tracks the writer — a drone that is looking at you is a fair warning. A
        // wasp does not get one: its nose already says where it is going, which is the same
        // warning told by the shape. A warden's sits in the aperture rather than off to one side.
        if (e.t !== 'wasp') {
          const ex = sx - x, ey = sy - y, m = Math.hypot(ex, ey) || 1;
          const off = e.boss ? 0 : cell * 0.34;
          const lx = x + (ex / m) * off, ly = y + (ey / m) * off;
          ctx.fillStyle = e.harm ? ROLE.teeth : 'rgba(150,165,195,0.9)';
          ctx.beginPath(); ctx.arc(lx, ly, cell * (e.boss ? 0.3 : 0.24), 0, 7); ctx.fill();
          if (e.harm) {
            ctx.globalAlpha = 0.35 + 0.35 * Math.sin(s.animT * 9 + e.wob);
            ctx.beginPath(); ctx.arc(lx, ly, cell * (e.boss ? 0.66 : 0.5), 0, 7); ctx.fill();
            ctx.globalAlpha = 1;
          }
        }
      }

      // Smoke: the cans are out, everything is stopped, and you can see that it is stopped.
      if (s.smokeT > 0) {
        ctx.globalAlpha = Math.min(0.5, s.smokeT / SMOKE_TIME()) * 0.5;
        ctx.fillStyle = '#cdd6e6';
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = ROLE.gift;
        ctx.lineWidth = Math.max(1.4, cell * 0.16);
        for (const e of s.enemies) {
          if (e.t === 'light') continue;
          ctx.beginPath();
          ctx.arc(e.x * cell, e.y * cell, cell * 1.9, 0, 7);
          ctx.stroke();
        }
      }

      // The AC's draft, while it is doing something.
      if (s.draftT > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, s.draftT / 0.5) * 0.8;
        ctx.strokeStyle = ROLE.gift;
        ctx.lineWidth = Math.max(1.4, cell * 0.2);
        for (let k = 0; k < 3; k++) {
          ctx.beginPath();
          ctx.arc(sx, sy, cell * (1.2 + k * 0.7 + (1 - s.draftT / 0.5) * 0.8), -2.4, -0.7);
          ctx.stroke();
        }
        ctx.restore();
      }

      // The thin nozzle, while it is on. It lasts the whole piece, so it gets a permanent mark
      // rather than a toast that scrolls away and leaves the player guessing.
      if (s.fast) {
        const fd = (s.dir.x || s.dir.y) ? s.dir : s.lastDir;
        const hdx = fd.x, hdy = fd.y;
        ctx.save();
        ctx.strokeStyle = ROLE.gift;
        ctx.globalAlpha = 0.5 + 0.25 * Math.sin(s.animT * 7);
        ctx.lineWidth = Math.max(1.4, cell * 0.18);
        ctx.lineCap = 'round';
        for (let k = 0; k < 3; k++) {
          const off = (k - 1) * cell * 0.55;
          ctx.beginPath();
          ctx.moveTo(sx - hdx * cell * 1.9 + hdy * off, sy - hdy * cell * 1.9 + hdx * off);
          ctx.lineTo(sx - hdx * cell * 3.0 + hdy * off, sy - hdy * cell * 3.0 + hdx * off);
          ctx.stroke();
        }
        ctx.restore();
      }

      // THE COVER. Volfied drew it as a glowing circle around the ship with a counter in it,
      // and that is exactly the right place for it: the thing that is running out is drawn on
      // the thing it protects, not in a corner of the HUD nobody looks at.
      if (s.guardMax > 0) {
        const gr = cell * 2.55;
        const f = s.guard / s.guardMax;
        const warn = s.guard <= GUARD_WARN;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = Math.max(1.6, cell * 0.22);
        if (s.guardOut) {
          // Loud on purpose. This is the one state in the game where ground the player has
          // already paid for can hurt them, and a polite tell for that is a bug report.
          ctx.strokeStyle = ROLE.teeth;
          ctx.globalAlpha = 0.16 + 0.10 * Math.sin(s.animT * 6);
          ctx.lineWidth = Math.max(3, cell * 0.7);
          ctx.beginPath(); ctx.arc(sx, sy, gr, 0, 7); ctx.stroke();
          ctx.globalAlpha = 0.55 + 0.35 * Math.sin(s.animT * 6);
          ctx.lineWidth = Math.max(1.8, cell * 0.24);
          ctx.setLineDash([cell * 0.55, cell * 0.55]);
          ctx.beginPath(); ctx.arc(sx, sy, gr, 0, 7); ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = 'rgba(190,240,255,0.14)';
          ctx.beginPath(); ctx.arc(sx, sy, gr, 0, 7); ctx.stroke();
          ctx.strokeStyle = warn ? ROLE.teeth : ROLE.gift;
          ctx.globalAlpha = warn ? 0.55 + 0.45 * Math.sin(s.animT * 9) : 0.9;
          ctx.beginPath();
          ctx.arc(sx, sy, gr, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // The shield, while you are carrying it and at the moment it is spent.
      if (s.shield > 0) {
        ctx.strokeStyle = ROLE.gift;
        ctx.lineWidth = Math.max(1.6, cell * 0.22);
        ctx.globalAlpha = 0.55 + 0.35 * Math.sin(s.animT * 5);
        ctx.beginPath(); ctx.arc(sx, sy, cell * 2.0, 0, 7); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      if (s.shieldPop > 0) {
        const t2 = 1 - s.shieldPop / 0.5;
        ctx.strokeStyle = ROLE.gift;
        ctx.globalAlpha = 1 - t2;
        ctx.lineWidth = Math.max(2, cell * 0.4 * (1 - t2));
        ctx.beginPath(); ctx.arc(sx, sy, cell * (2.0 + t2 * 3.2), 0, 7); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // Ghost cut: level 1 only, only while idle, gone the instant the player acts.
    if (s.levelIdx === 0 && !s.ghostShown && s.phase === 'play' && s.idleT > 1.6) {
      ctx.save();
      ctx.setLineDash([cell * 0.9, cell * 0.9]);
      ctx.lineWidth = cell * 0.35;
      ctx.strokeStyle = s.can;
      ctx.globalAlpha = 0.30 + 0.22 * Math.sin(s.idleT * 4);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, (GH - BORDER) * cell);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      const cy = sy + cell * 3 + cell * 0.6 * Math.sin(s.idleT * 4);
      ctx.beginPath();
      ctx.moveTo(sx - cell * 0.9, cy - cell * 0.6);
      ctx.lineTo(sx, cy + cell * 0.3);
      ctx.lineTo(sx + cell * 0.9, cy - cell * 0.6);
      ctx.stroke();
      ctx.restore();
    }

    if (s.phase !== 'win') {
      const hd = (s.dir.x || s.dir.y) ? s.dir : s.lastDir;
      // Stand the writer a cell behind the head so the can tip sits on the line it is drawing.
      const wx = sx - hd.x * cell * 1.05;
      const wy = sy - hd.y * cell * 1.05 - cell * 0.45;
      ctx.globalAlpha = peeking ? Math.max(0.35, pk)
        : (s.invuln > 0 && ((s.invuln * 12) | 0) % 2 ? 0.55 : 1);
      drawWriter(ctx, wx, wy, cell * 1.5, hd, s.animT, s.cutting && moving, s.can);
      ctx.globalAlpha = 1;
    }

    if (s.slow > 0.02) {
      ctx.globalAlpha = s.slow * 0.45;
      ctx.drawImage(g.vig, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    // A power-up you cannot name is a power-up you cannot plan around. Say what it was and
    // what it does, once, for two and a half seconds, in the reward colour.
    if (s.toast) {
      const tt = s.toast.t;
      const inA = Math.min(1, tt / 0.16);
      const outA = Math.max(0, Math.min(1, (TOAST_TIME - tt) / 0.45));
      const a = inA * outA;
      const rise = (1 - inA) * cell * 1.2;
      const txt = PICKUP_TEXT[s.toast.text] || PICKUP_TEXT[s.toast.kind];
      const cw = Math.min(W - cell * 2, cell * 26);
      const ch = cell * 5.2;
      const cx0 = (W - cw) / 2;
      const cy0 = H * 0.16 + rise;

      ctx.save();
      ctx.globalAlpha = a;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(cx0, cy0, cw, ch, cell * 1.1);
      else ctx.rect(cx0, cy0, cw, ch);
      ctx.fillStyle = 'rgba(10,12,18,0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(190,240,255,0.45)';
      ctx.lineWidth = Math.max(1, cell * 0.14);
      ctx.stroke();

      drawPickupGlyph(ctx, s.toast.kind, cx0 + cell * 2.6, cy0 + ch / 2, cell * 1.25);

      const tx = cx0 + cell * 5.2;
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = ROLE.gift;
      ctx.font = `700 ${(cell * 1.35).toFixed(1)}px ${UI_FONT}`;
      ctx.fillText(txt[0], tx, cy0 + ch * 0.44);
      ctx.fillStyle = 'rgba(242,239,230,0.72)';
      ctx.font = `500 ${(cell * 1.15).toFixed(1)}px ${UI_FONT}`;
      ctx.fillText(txt[1], tx, cy0 + ch * 0.76);
      ctx.restore();
    }

    // While smoke is running, show how much of it is left — an effect with no clock is an
    // effect you cannot spend.
    if (s.smokeT > 0) {
      const r = cell * 2.6;
      const cxs = W - cell * 4, cys = cell * 4;
      ctx.save();
      ctx.strokeStyle = 'rgba(190,240,255,0.22)';
      ctx.lineWidth = Math.max(2, cell * 0.34);
      ctx.beginPath(); ctx.arc(cxs, cys, r, 0, 7); ctx.stroke();
      ctx.strokeStyle = ROLE.gift;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cxs, cys, r, -Math.PI / 2, -Math.PI / 2 + (s.smokeT / SMOKE_TIME()) * Math.PI * 2);
      ctx.stroke();
      drawPickupGlyph(ctx, 'smoke', cxs, cys, cell * 0.8);
      ctx.restore();
    }
  };

  /* ---------------------------------------------------------------- loop -- */

  useEffect(() => {
    if (!dims) return undefined;
    lastRef.current = performance.now();
    let hudAcc = 0;

    const syncHud = (s) => setHud((h) => {
      if (s.phase === 'lose' && !s.failCounted) {
        s.failCounted = true;
        failsRef.current[s.levelIdx] = (failsRef.current[s.levelIdx] | 0) + 1;
      }
      const next = {
        pct: s.pct, target: s.L.target, hearts: s.hearts, level: s.levelIdx,
        phase: s.phase, reveal: !!s.revealDone, maxLevel: h.maxLevel,
        split: !!s.splitWin, spike: !!s.spikeWin, boxed: !!s.boxWin, mark: s.mark | 0, pay: s.payDoubled ? s.pay * 2 : s.pay,
        paid: !!s.payDoubled, swept: !!s.swept, caught: s.caught | 0,
        revived: !!s.revived, patched: !!s.patchUsed,
        guardOut: !!s.guardOut && s.guardMax > 0,
        brief: s.brief ? s.brief[0].id : null,
        daily: !!s.isDaily, streak: s.streak | 0,
        sealsMax: s.sealsMax | 0, sealsLeft: s.sealsLeft | 0, mode: s.mode || 'classic',
      };
      if (h.phase === next.phase && h.hearts === next.hearts && h.level === next.level
        && h.reveal === next.reveal && h.split === next.split && h.mark === next.mark
        && h.pay === next.pay && h.paid === next.paid && h.guardOut === next.guardOut
        && h.patched === next.patched && h.revived === next.revived && h.brief === next.brief
        && h.daily === next.daily && h.streak === next.streak
        && h.sealsLeft === next.sealsLeft && h.sealsMax === next.sealsMax
        && Math.abs(h.pct - next.pct) < 0.2) return h;
      return next;
    });

    const frame = (now) => {
      rafRef.current = requestAnimationFrame(frame);
      const s = sRef.current;
      if (!s || !gfxRef.current) { lastRef.current = now; return; }
      const dt = Math.min(0.05, (now - lastRef.current) / 1000);
      lastRef.current = now;
      tick(s, dt);
      render(s);
      hudAcc += dt;
      if (hudAcc > 0.1) { hudAcc = 0; syncHud(s); }
    };
    rafRef.current = requestAnimationFrame(frame);

    // Backgrounding must not run the sim — hearts were being lost behind a full-screen ad.
    const onVis = () => {
      const s = sRef.current;
      if (!s) return;
      if (document.hidden) {
        s.paused = true;
        s.dir = { x: 0, y: 0 }; s.pending = null; s.touch = null;
      }
      lastRef.current = performance.now();
    };
    document.addEventListener('visibilitychange', onVis);

    // The seam stays out of a production Next build and is switched ON in the standalone page
    // by its builder, because the standalone is the thing the sweeps drive.
    if (process.env.NODE_ENV !== 'production' || process.env.FOIL_HOOK === '1') {
      window.__FOIL = {
        step: (ms = 16, n = 1) => {
          for (let k = 0; k < n; k++) tick(sRef.current, ms / 1000);
          render(sRef.current);
          syncHud(sRef.current);
        },
        state: () => sRef.current,
        swipe: (x, y) => { sRef.current.pending = { x, y, t: performance.now() }; },
        level: (n) => startLevel(n),
        // a seam for driving a power-up without having to steer a cut onto it
        grant: (k) => grant(sRef.current, k),
        // Pace is a number you measure, not a number you feel in a desktop pane.
        bench: (dx, dy) => {
          const s = sRef.current;
          s.phase = 'play';
          s.pending = { x: dx, y: dy, t: performance.now() };
          let fr = 0;
          while (fr < 1200) { tick(s, 1 / 60); fr++; if (!s.cutting && fr > 6) break; }
          return +(fr / 60).toFixed(2);
        },
      };
    }
    return () => {
      cancelAnimationFrame(rafRef.current);
      document.removeEventListener('visibilitychange', onVis);
      if (typeof window !== 'undefined') delete window.__FOIL;
      const g = gfxRef.current;
      if (g) for (const c of [g.art, g.cover, g.bg, g.vig, g.wallLayer, g.blot, g.blotSoft, g.dog,
      g.haul, g.haulSoft, g.wasp, g.waspSoft, g.ward, g.wardSoft]) {
        if (c) { c.width = 0; c.height = 0; }
      }
      gfxRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dims, startLevel]);

  /* --------------------------------------------------------------- input -- */

  // Live-ops: one refresh on mount. Defaults are already live; this only layers overrides.
  useEffect(() => { refreshConfig(); }, []);
  // Playable: the networks' lifecycle listens for these; the studio's shim maps them to gameEnd.
  useEffect(() => {
    if (!PLAYABLE) return;
    if (hud.phase === 'win') { try { window.dispatchEvent(new Event('mkt:win')); } catch { /* none */ } }
  }, [hud.phase]);

  useEffect(() => {
    const host = wrapRef.current;
    const cv = canvasRef.current;
    if (!host || !cv || !dims) return undefined;
    const cell = dims.cell;
    let activeId = null, start = null, startT = 0, fired = false, rect = null;

    const refreshRect = () => { rect = cv.getBoundingClientRect(); };

    // The DRAW lead is PHYSICAL — a fraction of the board's short side, ~18mm — and swings
    // sideways near the bottom edge instead of shrinking, so the last rows stay reachable
    // and the finger never sits on the ship the scheme exists to keep visible.
    const setTouch = (s, ev) => {
      if (!rect || !rect.width) return;
      const sc = rect.width / (GW * cell);
      const cx = (ev.clientX - rect.left) / (cell * sc);
      const cy = (ev.clientY - rect.top) / (cell * sc);
      const lead = (Math.min(rect.width, rect.height) * LEAD_FRAC) / (cell * sc);
      const room = (GH - 1.5) - cy;
      let lx = 0, ly = -lead;
      if (room < lead) {
        const t = 1 - Math.max(0, room) / lead;
        ly = -lead * (1 - t);
        lx = (cx < GW / 2 ? 1 : -1) * lead * t;
      }
      s.touch = {
        x: Math.max(0.5, Math.min(GW - 0.5, cx + lx)),
        y: Math.max(0.5, Math.min(GH - 0.5, cy + ly)),
      };
    };

    const down = (ev) => {
      const s = sRef.current;
      if (!s) return;
      if (ev.target.closest && ev.target.closest('button')) return;
      if (activeId !== null) { ev.preventDefault(); return; }
      activeId = ev.pointerId;
      refreshRect();
      start = { x: ev.clientX, y: ev.clientY };
      startT = ev.timeStamp;
      fired = false;
      s.inputLost = 0;
      if (s.paused) { s.paused = false; lastRef.current = performance.now(); }
      if (s.phase === 'peek') { s.peekT = PEEK_MS / 1000; s.phase = 'play'; ev.preventDefault(); return; }
      if (schemeRef.current === 'draw') setTouch(s, ev);
      if (host.setPointerCapture) { try { host.setPointerCapture(ev.pointerId); } catch { /* fine */ } }
      ev.preventDefault();
    };

    const move = (ev) => {
      const s = sRef.current;
      if (!s || start === null || ev.pointerId !== activeId) return;
      if (schemeRef.current === 'draw') { setTouch(s, ev); ev.preventDefault(); return; }
      const e2 = ev.getCoalescedEvents ? (ev.getCoalescedEvents().at(-1) || ev) : ev;
      const dx = e2.clientX - start.x, dy = e2.clientY - start.y;
      const ax = Math.abs(dx), ay = Math.abs(dy);
      /* Axis dominance is what kills the zig-zag storm: without the rake fitted a diagonal
         drag simply never fires, which is exactly the behaviour every board up to sector 8 was
         tuned against. With the rake fitted the middle of the dial stops being dead and becomes
         the eighth direction -- so the band that used to REJECT input is the band that now
         carries the new verb, and nothing else about the gesture changes. */
      const diagOK = rakeRef.current;
      const balanced = ax >= ay / DIAG_BAND && ay >= ax / DIAG_BAND;
      if (!(diagOK && balanced) && !(ax > ay ? ax >= ay * SWIPE_DOM : ay >= ax * SWIPE_DOM)) return;
      const dist = Math.max(ax, ay);
      const v = dist / Math.max(1, e2.timeStamp - startT);
      const need = fired ? SWIPE_REARM : SWIPE_MIN;
      if (dist < need && !(dist >= FLICK_DIST && v >= FLICK_SPEED)) return;
      const d = (diagOK && balanced) ? { x: Math.sign(dx) || 1, y: Math.sign(dy) || 1 }
        : ax > ay ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
      start = { x: e2.clientX, y: e2.clientY };
      startT = e2.timeStamp;
      fired = true;
      if (d.x === s.dir.x && d.y === s.dir.y) return;   // don't burn the buffer going straight
      s.pending = { x: d.x, y: d.y, t: performance.now() };
      s.ghostShown = true;
      ev.preventDefault();
    };

    const up = (ev) => {
      if (ev.pointerId !== activeId) return;
      activeId = null; start = null;
      const s = sRef.current;
      if (s && schemeRef.current === 'draw') s.touch = null;   // a cut keeps its heading
    };

    // A cancel is the OS taking the gesture — a notification shade, an incoming call.
    // Freeze, then free-rewind if it never comes back. Never leave the ship driving itself.
    const cancel = (ev) => {
      if (ev.pointerId !== activeId) return;
      activeId = null; start = null;
      const s = sRef.current;
      if (!s) return;
      s.touch = null;
      if (s.cutting) { s.dir = { x: 0, y: 0 }; s.pending = null; s.inputLost = performance.now(); }
    };

    const key = (ev) => {
      const s = sRef.current;
      if (!s) return;
      const m = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
        // the diagonals, laid out as they sit on the keyboard around S
        q: [-1, -1], e: [1, -1], z: [-1, 1], c: [1, 1],
        Q: [-1, -1], E: [1, -1], Z: [-1, 1], C: [1, 1],
      }[ev.key];
      if (m && m[0] && m[1] && !rakeRef.current) return;
      if (!m) return;
      if (s.phase === 'peek') { s.peekT = PEEK_MS / 1000; s.phase = 'play'; }
      s.pending = { x: m[0], y: m[1], t: performance.now() };
      s.ghostShown = true;
      ev.preventDefault();
    };

    host.addEventListener('pointerdown', down);
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    return () => {
      host.removeEventListener('pointerdown', down);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerup', up);
      host.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
  }, [dims]);
  /* ----------------------------------------------------------------- ui -- */
  /* PIECE BOOK. The shell is a writer's blackbook, not a game menu: ink ground, one dominant
     image per screen, wall labels, generous margins. Two rules make it cheap and keep it
     honest — every thumbnail is the SAME paintArt()/paintWall() the board runs (zero assets,
     and the shell can never drift from the game), and the chrome retreats while a line is
     open, which is exactly the height that buys cell 9 on a 375px phone. */

  const L = LEVELS[Math.min(hud.level, LEVELS.length - 1)];
  const pct = Math.min(100, hud.pct);
  const won = hud.phase === 'win';
  const done = hud.phase === 'lose' || (won && hud.reveal);
  const lastLevel = hud.level >= LEVELS.length - 1;
  const boardW = dims ? GW * dims.cell : 0;
  const paint = L.can || '#00EAFF';

  /* Two doors into the same board, and the door decides what the board is worth. */
  const goDaily = () => {
    const sv = readSave();
    const idx = dailyIndexFor(todayKey(), sv.maxLevel);
    track('daily_start', { level: idx + 1, streak: sv.daily.streak });
    dailyRef.current = true;
    goLevel(idx, true);
  };

  const goLevel = useCallback((idx, daily) => {
    sounds.tap();
    revivesRef.current = 0;
    // The campaign CTA, the map and the daily all mean Classic. Only startMode sets a mode, and
    // it sets it immediately before calling this -- so anything that reaches goLevel another way
    // is Classic by definition, and a mode can never leak into the campaign.
    if (!modeEntryRef.current) modeRef.current = 'classic';
    modeEntryRef.current = false;
    dailyRef.current = !!daily;
    setCans(readSave().cans);
    levelRef.current = Math.max(0, Math.min(LEVELS.length - 1, idx));
    setScreen('game');
    startLevel(levelRef.current);
    syncBanner(true, levelRef.current + 1);
  }, [startLevel, syncBanner]);

  /* Reading a card is what marks it read — so a player who taps through on a bus can find it
     again in Settings, and a player who reads it never sees it twice. */
  const nextBrief = () => {
    const st = sRef.current;
    if (!st || !st.brief) return;
    sounds.tap();
    const cur = st.brief[0];
    track('brief_done', { brief: cur.id, level: st.levelIdx + 1 });
    writeSave({ seenBrief: cur.id });
    const rest = st.brief.slice(1);
    st.brief = rest.length ? rest : null;
    setHud((h) => ({ ...h, brief: st.brief ? st.brief[0].id : null }));
  };

  /* ---- the rewarded placements, in the order they matter ----
     1. REVIVE, at the loss. The single biggest rewarded earner in the studio's portfolio, and
        the only one here that rescues a run the player was already invested in.
     2. PATCH THE COVER, the moment the cover expires mid-board. Native to this game and to no
        other one in the portfolio: a loss-shaped moment that is not yet a loss.
     3. DOUBLE THE PAY, on the win panel, once.
     4. TOP UP, in the shop.
     5. SKIP, offered only after three failed attempts on the same piece — mercy, not a sale.
     Journey taught the studio that a mode nobody can lose earns nothing (rewarded completions
     fell 52%), so every one of these hangs off a real loss or a real want. */

  const revive = async () => {
    const st = sRef.current;
    if (!st || st.phase !== 'lose' || st.revived) return;
    if (!cfg('rw_revive_enabled') || revivesRef.current >= cfg('rw_revive_per_attempt')) return;
    if (!(await playRewarded('revive'))) return;
    revivesRef.current += 1;
    st.hearts = 1; st.heartPop = 0.6; st.revived = true;
    st.sparks.length = 0; st.shake = 0;
    st.invuln = INVULN * 4;                 // long enough to walk out of whatever killed you
    st.phase = 'play';
    if (st.cutting && st.trail.length) beginRewind(st, true);
    setHud((h) => ({ ...h, phase: st.phase, hearts: st.hearts, revived: true }));
  };

  const patchCover = async () => {
    const st = sRef.current;
    if (!cfg('rw_patch_enabled')) return;
    if (!st || !st.guardMax || st.patchUsed || st.phase !== 'play') return;
    if (!(await playRewarded('cover'))) return;
    st.guard = st.guardMax; st.guardOut = false; st.guardWarned = false; st.patchUsed = true;
    st.toast = { kind: 'patch', text: 'patch', t: 0 };
    setHud((h) => ({ ...h, guardOut: false, patched: true }));
  };

  const doublePay = async () => {
    const st = sRef.current;
    if (!st || st.payDoubled || !st.pay) return;
    if (!cfg('rw_double_enabled')) return;
    if (!(await playRewarded('double'))) return;
    st.payDoubled = true;
    addCans(st.pay);
    setHud((h) => ({ ...h, pay: st.pay * 2, paid: true }));
  };

  const topUp = async () => {
    if (!cfg('rw_topup_enabled')) return;
    if (!(await playRewarded('cans'))) return;
    addCans(CANS.rewarded);
  };

  const skipPiece = async () => {
    const idx = levelRef.current;
    if (!(await playRewarded('skip'))) return;
    // A skip moves the gate, never the marks: the piece stays unmarked in the book, so the
    // player can still see they owe it one.
    const saved = writeSave({ level: Math.min(LEVELS.length - 1, idx + 1) });
    setHud((h) => ({ ...h, maxLevel: saved.maxLevel }));
    goLevel(Math.min(LEVELS.length - 1, idx + 1));
  };

  const S = SH;
  const FONT = SHELL_FONT;

  const maxLevel = hud.maxLevel;

  /* ------------------------------------------------------------------ shell --
     The old shell was an art magazine: a hero, a list, two tabs. Handsome, and not a mobile
     game — nothing told you where you were in the campaign, nothing was worth going back for,
     there was no wallet, no settings, no room to put the pictures you had earned, and no
     surface an ad could ever hang off. This is the same visual language doing a game's job.  */
  if (screen !== 'game') {
    const nextIdx = Math.min(maxLevel, LEVELS.length - 1);
    const NL = LEVELS[nextIdx];
    const save = readSave();
    const marks = save.marks || {};
    const markOf = (i) => marks[String(i)] | 0;
    const bestOf = (i) => save.best[String(i)] | 0;
    const totalMarks = LEVELS.reduce((a, _, i) => a + markOf(i), 0);
    const chIdx = Math.max(0, chapterOf(nextIdx));
    const CH = CHAPTERS[chIdx];
    // The gallery is a collection of PICTURES, not a list of levels. Five hundred rows over a
    // hundred and fifty pictures is the repetition a gallery exists to not have, so each
    // picture appears once, credited to the piece that first uncovered it.
    const seenArt = new Set();
    const done = LEVELS.map((_, i) => i).filter((i) => {
      if (markOf(i) <= 0 || seenArt.has(LEVELS[i].art)) return false;
      seenArt.add(LEVELS[i].art);
      return true;
    });

    // Local bindings for the module-level atoms, so the JSX below reads the same as it did
    // and the data each one needs is threaded in here, once.
    const tileFor = (i) => (
      <Tile key={i} i={i} lv={LEVELS[i]} onPick={goLevel}
        locked={i > maxLevel} mark={markOf(i)} isNext={i === maxLevel} />
    );
    const headFor = (c, k) => {
      const n = c.to - c.from + 1;
      let got = 0;
      for (let j = c.from; j <= c.to; j++) if (markOf(j) > 0) got++;
      return <ChapterHead c={c} k={k} got={got} span={n} open={maxLevel >= c.from}
        accent={LEVELS[c.from].can} />;
    };

    return (
      <div style={{
        width: '100%', height: '100%', background: S.ink, color: S.paper, fontFamily: FONT,
        display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative',
        userSelect: 'none', WebkitUserSelect: 'none', WebkitTapHighlightColor: 'transparent',
      }}>
        <style>{'.fcScroll{scrollbar-width:none;-ms-overflow-style:none}.fcScroll::-webkit-scrollbar{display:none}'}</style>
        {/* ---- TOP BAR: the wallet on the left because it is a thing you SPEND, the way out
                of the app's own settings on the right. Two objects, nothing else. ---- */}
        <div style={{
          flex: '0 0 auto', height: 52, display: 'flex', alignItems: 'center',
          padding: '0 14px 0 16px', gap: 10,
        }}>
          {LIVEOPS.economy && (
            <button onClick={() => { sounds.tap(); setSheet('shop'); }} style={{
              height: 32, padding: '0 12px 0 8px', borderRadius: 16, cursor: 'pointer',
              border: `1px solid ${S.p10}`, background: S.ink2, color: S.paper,
              fontFamily: FONT, display: 'flex', alignItems: 'center', gap: 7,
            }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none"
                stroke="#bef0ff" strokeWidth="2.2" strokeLinejoin="round">
                <rect x="7" y="8" width="10" height="13" rx="2.5" />
                <path d="M10 8V6h4v2M13 3h3v2" strokeLinecap="round" />
              </svg>
              <span style={{
                fontSize: 14, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
              }}>{cans}</span>
              <span style={{ fontSize: 15, fontWeight: 700, color: '#bef0ff', marginLeft: 1 }}>+</span>
            </button>
          )}
          <span style={{ flex: 1 }} />
          {!noAds && LIVEOPS.economy && (
            <button onClick={() => { sounds.tap(); setSheet('shop'); }} style={{
              height: 32, padding: '0 11px', borderRadius: 16, cursor: 'pointer',
              border: `1px solid ${S.p22}`, background: 'transparent', color: S.p55,
              fontFamily: FONT, ...S.label, fontSize: 9.5,
            }}>NO ADS</button>
          )}
          {LIVEOPS.economy && pendingClaims(save) > 0 && (
            /* One number for everything collectable right now. Derived, never stored -- a badge
               that is sometimes wrong is worse than no badge. */
            <button onClick={() => { sounds.tap(); setSheet(stageProgress(save).pendingStage >= 0 ? 'settings' : 'achs'); }}
              style={{
                height: 32, minWidth: 32, padding: '0 10px', borderRadius: 16, cursor: 'pointer',
                border: 'none', background: NEON.amber, color: S.ink, fontFamily: FONT,
                ...S.label, fontSize: 11, letterSpacing: '0.04em',
              }}>{pendingClaims(save)}</button>
          )}
          <span style={{ ...S.label, color: S.p38, fontVariantNumeric: 'tabular-nums' }}>
            {totalMarks} / {LEVELS.length * 3}
          </span>
          <button onClick={() => { sounds.tap(); setSheet('settings'); }} aria-label="Settings"
            style={{
              width: 34, height: 34, borderRadius: 17, cursor: 'pointer',
              border: `1px solid ${S.p10}`, background: S.ink2, color: S.p55,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M12 2.8v2.6M12 18.6v2.6M21.2 12h-2.6M5.4 12H2.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8M18.5 18.5l-1.8-1.8M7.3 7.3L5.5 5.5"
                strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch' }} className="fcScroll">
          {screen === 'home' && (
            <>
              {/* ---- HERO: the piece you are about to paint, and the one button that
                      matters. Everything else on this screen is optional. ---- */}
              <div style={{ position: 'relative', margin: '0 16px', borderRadius: 16, overflow: 'hidden' }}>
                <div style={{ position: 'relative', width: '100%', height: 286 }}>
                  <Thumb art={NL.art} shape={NL.shape} revealed={markOf(nextIdx) > 0} w={375} h={286} />
                  <div style={{
                    position: 'absolute', inset: 0,
                    background: 'linear-gradient(to top, #0E0F13 4%, rgba(14,15,19,.80) 44%, transparent 92%)',
                  }} />
                  <div style={{ position: 'absolute', left: 18, right: 18, bottom: 16 }}>
                    <div style={{ ...S.label, color: NL.can, marginBottom: 7 }}>
                      CH. {chIdx + 1} &middot; {CH.name.toUpperCase()}
                    </div>
                    <div style={{
                      fontSize: 32, fontWeight: 800, letterSpacing: '-0.025em', lineHeight: 1.04,
                    }}>{NL.name}</div>
                    <div style={{
                      ...S.label, color: S.p45, marginTop: 8,
                      display: 'flex', alignItems: 'center', gap: 9,
                    }}>
                      <span>NO. {String(nextIdx + 1).padStart(2, '0')}</span>
                      <span style={{ color: S.p22 }}>&middot;</span>
                      <span>TARGET {NL.target}%</span>
                      {NL.guard ? (<><span style={{ color: S.p22 }}>&middot;</span>
                        <span style={{ color: '#ff5a3c' }}>COVER {Math.round(NL.guard * COVER_SCALE)}s</span></>) : null}
                      {LIVEOPS.medals && markOf(nextIdx) > 0
                        ? <span style={{ marginLeft: 2 }}><Marks n={markOf(nextIdx)} on={NL.can} /></span>
                        : null}
                    </div>
                  </div>
                </div>
              </div>

              {/* ---- BOOSTS. A wallet with nothing to buy is a score, so the two things you
                      can spend cans on sit on the way IN to the board, where the decision is
                      about the board in front of you rather than about a menu. ---- */}
              {LIVEOPS.economy && (
                <div style={{
                  display: 'flex', gap: 9, padding: '14px 16px 0', overflowX: 'auto',
                  WebkitOverflowScrolling: 'touch',
                }} className="fcScroll">
                  {[
                    { k: 'shield', lab: 'SHIELD', cost: CANS.shieldCost, ok: true,
                      why: 'Eats the first hit' },
                    { k: 'cover', lab: 'LONG COVER', cost: CANS.coverCost, ok: !!NL.guard,
                      why: NL.guard ? '+50% cover' : 'No cover here' },
                  ].map((b) => {
                    const on = armed[b.k];
                    const afford = cans >= b.cost || on;
                    return (
                      <button key={b.k}
                        onClick={() => {
                          if (!b.ok || (!afford && !on)) { sounds.tap(); setSheet('shop'); return; }
                          sounds.tap();
                          setArmed((a) => ({ ...a, [b.k]: !a[b.k] }));
                        }}
                        style={{
                          flex: '1 1 0', minWidth: 150, textAlign: 'left', cursor: 'pointer',
                          padding: '10px 12px', borderRadius: 12, fontFamily: FONT,
                          border: `1px solid ${on ? NL.can : S.p10}`,
                          background: on ? 'rgba(190,240,255,0.06)' : S.ink2,
                          opacity: b.ok ? 1 : 0.4, color: S.paper,
                        }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ ...S.label, fontSize: 10, color: on ? NL.can : S.paper }}>
                            {b.lab}
                          </span>
                          <span style={{ flex: 1 }} />
                          <span style={{
                            ...S.label, fontSize: 10,
                            color: on ? NL.can : (afford ? '#bef0ff' : S.p38),
                            fontVariantNumeric: 'tabular-nums',
                          }}>{on ? 'ARMED' : b.cost}</span>
                        </div>
                        <div style={{ fontSize: 12, color: S.p45, marginTop: 3 }}>{b.why}</div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* TODAY'S PIECE. One board a day from the campaign already reached, paying cans
                  and a streak and moving nothing else — the one surface in the portfolio that
                  reliably brings people back, and the cheapest kind to build for a game whose
                  reward is already a picture. */}
              {(() => {
                const key = todayKey();
                const dIdx = dailyIndexFor(key, maxLevel);
                const DL = LEVELS[dIdx];
                const doneToday = (save.daily || {}).last === key;
                const streak = (save.daily || {}).streak | 0;
                return (
                  <div style={{ padding: '14px 16px 0' }}>
                    <button
                      onClick={() => { if (!doneToday) goDaily(); }}
                      disabled={doneToday}
                      style={{
                        width: '100%', display: 'flex', alignItems: 'center', gap: 13,
                        padding: '11px 13px', borderRadius: 14, textAlign: 'left',
                        border: `1px solid ${doneToday ? S.p10 : '#ffd166'}`,
                        background: doneToday ? S.ink2 : 'rgba(255,209,102,0.06)',
                        cursor: doneToday ? 'default' : 'pointer', color: S.paper,
                        fontFamily: FONT,
                      }}
                    >
                      <span style={{
                        width: 44, height: 44, borderRadius: 9, overflow: 'hidden', flex: 'none',
                        opacity: doneToday ? 0.45 : 1,
                      }}>
                        <Thumb art={DL.art} shape={DL.shape} revealed={markOf(dIdx) > 0}
                          w={44} h={44} />
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{
                          ...S.label, fontSize: 10, color: doneToday ? S.p38 : '#ffd166',
                          display: 'block', marginBottom: 3,
                        }}>{doneToday ? 'DONE TODAY' : "TODAY'S SECTOR"}</span>
                        <span style={{
                          fontSize: 16, fontWeight: 700, display: 'block',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          color: doneToday ? S.p55 : S.paper,
                        }}>{DL.name}</span>
                      </span>
                      {streak > 0 && (
                        <span style={{
                          ...S.label, fontSize: 10, color: '#ffd166', flex: 'none',
                          fontVariantNumeric: 'tabular-nums',
                        }}>{streak} DAY{streak > 1 ? 'S' : ''}</span>
                      )}
                    </button>
                  </div>
                );
              })()}

              <div style={{ padding: '14px 16px 0' }}>
                <button
                  onClick={() => goLevel(nextIdx)}
                  style={{
                    width: '100%', height: 58, borderRadius: 29, border: 'none', cursor: 'pointer',
                    background: NL.can, color: S.ink, fontFamily: FONT,
                    fontSize: 16, fontWeight: 800, letterSpacing: '0.07em',
                    boxShadow: `0 8px 28px -12px ${NL.can}`,
                  }}
                >{markOf(nextIdx) > 0 ? 'RUN IT AGAIN' : (maxLevel === 0 ? 'FIRST CUT' : 'CONTINUE')}</button>
              </div>

              {/* THE NEAR GOAL. Five hundred boards is a horizon, not a target -- nobody plays
                  towards board five hundred. Five boards is a target: it is visible from where
                  the player is standing, and there is a chest on the end of it. The bar always
                  shows the stage the player is INSIDE, and the claim row appears above it the
                  moment one is owed. */}
              {LIVEOPS.economy && (() => {
                const st = stageProgress(save);
                return (
                  <div style={{ padding: '18px 16px 0' }}>
                    {st.pendingStage >= 0 && (
                      <button onClick={claimStage} style={{
                        width: '100%', height: 46, marginBottom: 10, borderRadius: 12, cursor: 'pointer',
                        border: `1px solid ${NEON.amber}`, background: 'rgba(255,197,61,0.10)',
                        color: NEON.amber, fontFamily: FONT, display: 'flex', alignItems: 'center',
                        gap: 10, padding: '0 14px',
                      }}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <rect x="3" y="8" width="18" height="12" rx="2" />
                          <path d="M3 12h18M12 8v12M8 8a2.5 2.5 0 1 1 4-2 2.5 2.5 0 1 1 4 2" strokeLinecap="round" />
                        </svg>
                        <span style={{ ...S.label, fontSize: 11, flex: 1, textAlign: 'left' }}>
                          Stage {st.pendingStage + 1} complete
                        </span>
                        <span style={{ fontSize: 15, fontWeight: 800 }}>+{st.pendingReward}</span>
                      </button>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                      <span style={{ ...S.label, fontSize: 9.5, color: S.p38, whiteSpace: 'nowrap' }}>
                        STAGE {st.stage + 1}
                      </span>
                      <div style={{ flex: 1, display: 'flex', gap: 5 }}>
                        {Array.from({ length: st.size }, (_, k) => (
                          <span key={k} style={{
                            flex: 1, height: 5, borderRadius: 3,
                            background: k < st.done ? NL.can : S.p10,
                            boxShadow: k < st.done ? `0 0 8px -2px ${NL.can}` : 'none',
                          }} />
                        ))}
                      </div>
                      <span style={{
                        ...S.label, fontSize: 9.5, color: NEON.amber, whiteSpace: 'nowrap',
                        display: 'flex', alignItems: 'center', gap: 4,
                      }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                          <rect x="3" y="8" width="18" height="12" rx="2" /><path d="M12 8v12" />
                        </svg>
                        {st.reward}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* THE OTHER TWO WAYS. Same five hundred sectors, a different thing to optimise.
                  Locked until Classic has taught enough for them to be a mode rather than a wall. */}
              {LIVEOPS.economy && (
                <div style={{ padding: '16px 16px 0', display: 'flex', gap: 8 }}>
                  {MODES.slice(1).map((m) => {
                    const open = modeOpen(m.id, save);
                    const depth = ((save.modes || {})[m.id] || {}).maxLevel | 0;
                    return (
                      <button key={m.id} disabled={!open}
                        onClick={() => startMode(m.id)}
                        style={{
                          flex: 1, height: 58, borderRadius: 12, cursor: open ? 'pointer' : 'default',
                          border: `1px solid ${open ? S.p22 : S.p10}`, background: S.ink2,
                          color: open ? S.paper : S.p38, fontFamily: FONT, padding: '0 12px',
                          textAlign: 'left', opacity: open ? 1 : 0.55,
                        }}>
                        <div style={{ ...S.label, fontSize: 9.5, color: open ? NL.can : S.p38 }}>{m.name}</div>
                        <div style={{ fontSize: 12, color: S.p45, marginTop: 3 }}>
                          {open ? (depth ? 'Sector ' + depth : 'Not started') : 'Sector ' + MODE_OPENS_AT[m.id] + ' to open'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* ---- the chapter you are inside, as a strip you can reach without leaving ---- */}
              {headFor(CH, chIdx)}
              <div style={{
                display: 'flex', gap: 10, padding: '4px 16px 8px', overflowX: 'auto',
                WebkitOverflowScrolling: 'touch',
              }} className="fcScroll">
                {LEVELS.slice(CH.from, CH.to + 1).map((_, j) => (
                  <span key={j} style={{ flex: '0 0 auto', width: 74 }}>{tileFor(CH.from + j)}</span>
                ))}
              </div>
              <div style={{ height: 26 }} />
            </>
          )}

          {screen === 'map' && (
            <>
              {CHAPTERS.map((c, k) => {
                const n = c.to - c.from + 1;
                // How far the route has been WALKED inside this chapter — the solid overlay
                // stops at the current stop rather than at the end of the finished ones, so a
                // replayed piece does not make the route look longer than it is.
                const walked = Math.max(0, Math.min(n, maxLevel - c.from + 1));
                return (
                  <div key={k}>
                    {headFor(c, k)}
                    <div style={{
                      position: 'relative', width: MAP_W, maxWidth: '100%',
                      margin: '0 auto', height: n * MAP_STEP + 40,
                    }}>
                      <svg width={MAP_W} height={n * MAP_STEP + 40} aria-hidden="true"
                        style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
                        <path d={mapPath(c.from, n)} fill="none" stroke={S.p22}
                          strokeWidth="5" strokeLinecap="round" strokeDasharray="1 15" />
                        {walked > 1 && (
                          <path d={mapPath(c.from, walked)} fill="none" stroke={LEVELS[c.from].can}
                            strokeWidth="3" strokeLinecap="round" opacity="0.55" />
                        )}
                      </svg>
                      {LEVELS.slice(c.from, c.to + 1).map((lv, j) => {
                        const i = c.from + j;
                        return (
                          <MapNode key={i} i={j} at={i} lv={lv} onPick={() => goLevel(i)}
                            locked={i > maxLevel} mark={markOf(i)} isNext={i === maxLevel}
                            nodeRef={i === maxLevel ? hereRef : undefined} />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              <div style={{ height: 40 }} />
            </>
          )}

          {screen === 'hangar' && (() => {
            const eff = rigEffects(rig);
            const fitted = PARTS.reduce((n, pt) => n + (rig[pt.id] | 0), 0);
            const total = PARTS.reduce((n, pt) => n + pt.tiers.length, 0);
            return (
              <>
                <div style={{ padding: '4px 16px 0' }}>
                  <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em' }}>Hangar</div>
                  <div style={{ fontSize: 13, color: S.p45, marginTop: 5, lineHeight: 1.45 }}>
                    The ship is not fixed. Two of these parts give it a new way to cut; the rest
                    are dials on the numbers every board is measured against.
                  </div>
                  {/* WHAT IS FITTED, in the numbers the board actually uses -- a hangar that
                      only shows prices makes the player guess whether they got anything. */}
                  <div style={{
                    marginTop: 14, padding: '12px 14px', borderRadius: 12, background: S.ink2,
                    border: `1px solid ${S.p10}`, display: 'flex', flexWrap: 'wrap', gap: '10px 18px',
                  }}>
                    {[
                      ['CUT', eff.cutSpeed.toFixed(1) + ' c/s'],
                      ['HEARTS', String(3 + eff.hearts)],
                      ['SPARKS', eff.sparkSlow ? '-' + eff.sparkSlow + ' c/s' : 'standard'],
                      ['SHIELD', eff.shields ? (eff.shieldRegrows ? 'regrows' : 'one') : 'none'],
                      ['CUTS ON', eff.arcs ? '8 dirs + arcs' : eff.diagonals ? '8 dirs' : '4 dirs'],
                    ].map(([k, v]) => (
                      <span key={k}>
                        <span style={{ ...S.label, fontSize: 9, color: S.p38, display: 'block' }}>{k}</span>
                        <span style={{ fontSize: 14, fontWeight: 700 }}>{v}</span>
                      </span>
                    ))}
                  </div>
                  <div style={{ ...S.label, fontSize: 9.5, color: S.p38, marginTop: 12 }}>
                    {fitted} OF {total} PARTS FITTED &middot; {cans} CELLS
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 16px 26px' }}>
                  {PARTS.map((pt) => {
                    const at = rig[pt.id] | 0;
                    const t = nextTier(pt, rig);
                    const stop = rigBlocked(pt, rig, save);
                    const can = !stop;
                    return (
                      <div key={pt.id} style={{
                        borderRadius: 14, background: S.ink2,
                        border: `1px solid ${pt.verb && at ? NEON.ice + '55' : S.p10}`,
                        padding: '13px 14px',
                      }}>
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                          <span style={{ fontSize: 16, fontWeight: 800 }}>{pt.name}</span>
                          {pt.verb && (
                            <span style={{
                              ...S.label, fontSize: 8.5, color: NEON.ice,
                              border: `1px solid ${NEON.ice}55`, borderRadius: 4, padding: '2px 5px',
                            }}>NEW VERB</span>
                          )}
                          <span style={{ flex: 1 }} />
                          <span style={{ ...S.label, fontSize: 9.5, color: at ? NL.can : S.p38 }}>
                            {at} / {pt.tiers.length}
                          </span>
                        </div>
                        <div style={{ fontSize: 13, color: S.p45, marginTop: 5, lineHeight: 1.45 }}>
                          {pt.blurb}
                        </div>
                        {/* one pip per tier, so the depth of the part is visible before buying */}
                        <div style={{ display: 'flex', gap: 5, marginTop: 10 }}>
                          {pt.tiers.map((tt, k) => (
                            <span key={k} style={{
                              flex: 1, height: 5, borderRadius: 3,
                              background: k < at ? NL.can : S.p10,
                              boxShadow: k < at ? `0 0 8px -2px ${NL.can}` : 'none',
                            }} />
                          ))}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
                          <span style={{ flex: 1, fontSize: 12, color: S.p45 }}>
                            {t ? t.note : pt.long.slice(0, 0) || 'Nothing left to fit'}
                          </span>
                          <button
                            disabled={!can}
                            onClick={() => {
                              if (!t) return;
                              const sv = readSave();
                              if ((sv.cans | 0) < t.cost) return;
                              const next = { ...readRig(sv.rig), [pt.id]: at + 1 };
                              const left = sv.cans - t.cost;
                              writeSave({ cans: left, rig: next });
                              setCans(left);
                              setRig(next);
                              cue.free();
                              track('rig_fit', { part: pt.id, tier: at + 1, cost: t.cost, cans_left: left });
                            }}
                            style={{
                              height: 40, minWidth: 104, padding: '0 14px', borderRadius: 10,
                              border: 'none', cursor: can ? 'pointer' : 'default',
                              background: can ? NL.can : S.p10,
                              color: can ? '#07080C' : S.p38,
                              fontFamily: FONT, fontWeight: 800, fontSize: 13,
                            }}>
                            {stop ? stop.text : t.cost + ' CELLS'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            );
          })()}

          {screen === 'gallery' && (
            <>
              <div style={{ padding: '10px 20px 4px' }}>
                <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em' }}>The Archive</div>
                <div style={{ fontSize: 14, color: S.p45, marginTop: 4, maxWidth: 330 }}>
                  {done.length === 0
                    ? 'Empty. Every sector you recover hangs here, whole, for as long as you want to look at it.'
                    : `${done.length} of ${MURAL_SRC.length} sectors recovered.`}
                </div>
              </div>
              <div style={{
                display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12,
                padding: '18px 20px 34px',
              }}>
                {done.map((i) => (
                  <button key={i} onClick={() => { sounds.tap(); setSheet({ view: i }); }}
                    style={{
                      position: 'relative', aspectRatio: '1 / 1', borderRadius: 12, padding: 0,
                      overflow: 'hidden', cursor: 'pointer', border: `1px solid ${S.p10}`,
                      background: '#0a0b10',
                    }}>
                    {muralSrc(LEVELS[i].art)
                      ? <img alt="" src={muralSrc(LEVELS[i].art)}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                      : <Thumb art={LEVELS[i].art} shape={LEVELS[i].shape} revealed w={160} h={160} />}
                    <span style={{
                      position: 'absolute', left: 0, right: 0, bottom: 0, padding: '30px 10px 9px',
                      background: 'linear-gradient(to top, rgba(6,7,11,.95) 34%, transparent)',
                      display: 'flex', alignItems: 'center', gap: 6,
                    }}>
                      <span style={{
                        ...S.label, fontSize: 10, color: S.p55, fontVariantNumeric: 'tabular-nums',
                      }}>{String(i + 1).padStart(2, '0')}</span>
                      <span style={{
                        fontSize: 13, fontWeight: 700, color: S.paper, flex: 1, minWidth: 0,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>{LEVELS[i].name}</span>
                      <Marks n={markOf(i)} size={4} on={LEVELS[i].can} />
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* ---- DOCK ---- */}
        <div style={{
          flex: '0 0 auto', height: 62, display: 'flex',
          borderTop: `1px solid ${S.p10}`, background: 'rgba(14,15,19,.94)',
          backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)',
        }}>
          {[['home', 'PLAY'], ['map', 'MAP'], ['hangar', 'HANGAR']]
            .concat(LIVEOPS.gallery ? [['gallery', 'GALLERY']] : [])
            .map(([k, lab]) => (
              <button key={k} onClick={() => toShell(k)} style={{
                flex: 1, background: 'transparent', border: 'none', cursor: 'pointer',
                color: screen === k ? S.paper : S.p38, fontFamily: FONT,
                display: 'flex', flexDirection: 'column', alignItems: 'center',
                justifyContent: 'center', gap: 7,
              }}>
                <span style={{
                  width: 20, height: 3, borderRadius: 2,
                  background: screen === k ? paint : 'transparent',
                }} />
                <span style={{ ...S.label, fontSize: 10, letterSpacing: '0.12em' }}>{lab}</span>
              </button>
            ))}
        </div>

        {/* ---- SHEETS. One presentation for the shop, the settings and a picture, so the
                shell only ever has one kind of thing on top of it. ---- */}
        {sheet && (
          <div
            onClick={() => setSheet(null)}
            style={{
              position: 'absolute', inset: 0, zIndex: 5, display: 'flex',
              flexDirection: 'column', justifyContent: 'flex-end',
              background: 'rgba(6,7,11,0.72)', backdropFilter: 'blur(6px)',
              WebkitBackdropFilter: 'blur(6px)',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: S.ink2, borderTopLeftRadius: 20, borderTopRightRadius: 20,
                borderTop: `1px solid ${S.p10}`, padding: '10px 20px 26px',
                maxHeight: '86%', overflowY: 'auto',
              }}
            >
              <div style={{
                width: 38, height: 4, borderRadius: 2, background: S.p22, margin: '0 auto 18px',
              }} />

              {sheet === 'shop' && (
                <>
                  <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>Cells</div>
                  <div style={{ fontSize: 14, color: S.p45, marginTop: 4 }}>
                    You have <b style={{ color: '#bef0ff' }}>{cans}</b>. Finish a piece to earn
                    more — clean runs and fenced fixtures pay the most.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 18 }}>
                    {[
                      ['Any sector cleared', `+${CANS.win}`],
                      ['Each mark above the first', `+${CANS.perMark}`],
                      ['Every fixture fenced', `+${CANS.sweep}`],
                      ['Finished by splitting the pair', `+${CANS.split}`],
                    ].map(([a, b]) => (
                      <div key={a} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 14, color: S.p55, flex: 1 }}>{a}</span>
                        <span style={{
                          ...S.label, fontSize: 11, color: '#bef0ff',
                          fontVariantNumeric: 'tabular-nums',
                        }}>{b}</span>
                      </div>
                    ))}
                  </div>
                  {LIVEOPS.rewarded && (
                    <button onClick={() => { topUp(); setSheet(null); }} style={{
                      width: '100%', height: 52, marginTop: 22, borderRadius: 26, border: 'none',
                      cursor: 'pointer', background: '#bef0ff', color: S.ink, fontFamily: FONT,
                      fontSize: 14, fontWeight: 800, letterSpacing: '0.06em',
                    }}>&#9654;&nbsp; WATCH FOR {CANS.rewarded} CANS</button>
                  )}

                  {/* THE PACKS. Ordered the way they should be READ, not the way they are
                      priced: the one-time bundle first because it is only good value once,
                      the durable second because it is the only thing here that changes the
                      game rather than the wallet, and the consumable ladder last. */}
                  <div style={{
                    display: 'flex', alignItems: 'baseline', gap: 10, margin: '30px 0 4px',
                  }}>
                    <span style={{ ...S.label, color: S.p45 }}>STORE</span>
                    <span style={{ flex: 1, height: 1, background: S.p10 }} />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 12 }}>
                    {PACKS.filter((pk) => !(pk.id === 'noads' && noAds)).map((pk) => (
                      <button key={pk.id} onClick={() => buyPack(pk)} style={{
                        display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left',
                        padding: '13px 14px', borderRadius: 12, cursor: 'pointer',
                        border: `1px solid ${pk.badge ? paint : S.p10}`,
                        background: pk.badge ? 'rgba(190,240,255,0.05)' : S.ink,
                        color: S.paper, fontFamily: FONT,
                      }}>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 16, fontWeight: 700 }}>{pk.title}</span>
                            {pk.badge && (
                              <span style={{
                                ...S.label, fontSize: 9, color: S.ink, background: paint,
                                padding: '2px 6px', borderRadius: 3,
                              }}>{pk.badge}</span>
                            )}
                          </span>
                          <span style={{
                            display: 'block', fontSize: 13, color: S.p45, marginTop: 3,
                          }}>{pk.note}</span>
                        </span>
                        <span style={{
                          ...S.label, fontSize: 12, color: '#bef0ff', flex: 'none',
                          fontVariantNumeric: 'tabular-nums',
                        }}>{pk.price}</span>
                      </button>
                    ))}
                  </div>
                  <div style={{
                    ...S.label, fontSize: 9.5, color: S.p22, marginTop: 14, lineHeight: 1.6,
                  }}>PRICES ARE PLACEHOLDERS &middot; NO BILLING IN THIS BUILD</div>
                </>
              )}

              {sheet === 'settings' && (
                <>
                  <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>Settings</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 16 }}>
                    {[['sound', 'Sound'], ['haptics', 'Vibration']].map(([k, lab]) => (
                      <button key={k}
                        onClick={() => {
                          const next = { ...opts, [k]: !opts[k] };
                          setOpts(next); writeSave({ opts: next });
                          // lib/sounds reads the host app's own settings key on every tap and
                          // every buzz, so a toggle that only wrote our save would be a lie.
                          try {
                            const host = JSON.parse(localStorage.getItem('2pg_settings') || '{}');
                            localStorage.setItem('2pg_settings', JSON.stringify({
                              ...host, sound: next.sound, vibration: next.haptics,
                            }));
                          } catch { /* storage off — the toggle still shows, it just cannot stick */ }
                          if (next.sound) sounds.tap();
                        }}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 12, height: 52,
                          background: 'transparent', border: 'none', cursor: 'pointer',
                          color: S.paper, fontFamily: FONT, padding: 0, textAlign: 'left',
                        }}>
                        <span style={{ fontSize: 16, fontWeight: 600, flex: 1 }}>{lab}</span>
                        <span style={{
                          width: 46, height: 28, borderRadius: 14, flex: 'none',
                          background: opts[k] ? paint : S.p10,
                          display: 'flex', alignItems: 'center',
                          justifyContent: opts[k] ? 'flex-end' : 'flex-start', padding: 3,
                          transition: 'background .18s ease',
                        }}>
                          <span style={{
                            width: 22, height: 22, borderRadius: 11,
                            background: opts[k] ? S.ink : S.p38,
                          }} />
                        </span>
                      </button>
                    ))}
                    <div style={{ height: 1, background: S.p10, margin: '8px 0' }} />
                    <div style={{ ...S.label, color: S.p38, marginBottom: 6 }}>CONTROL</div>
                    <div style={{ display: 'flex', gap: 9 }}>
                      {['swipe', 'draw'].map((v) => (
                        <Pill key={v} tone={scheme === v ? paint : null} wide
                          onClick={() => { sounds.tap(); setScheme(v); }}>{v.toUpperCase()}</Pill>
                      ))}
                    </div>
                    <div style={{ fontSize: 12.5, color: S.p38, marginTop: 8, lineHeight: 1.5 }}>
                      Swipe flicks a direction. Draw steers toward your finger, which is
                      steadier on long cuts and worse in a corner.
                    </div>
                    <div style={{ height: 1, background: S.p10, margin: '16px 0 8px' }} />
                    <button onClick={() => { sounds.tap(); setSheet('events'); }} style={{
                      display: 'flex', alignItems: 'center', gap: 12, height: 50, width: '100%',
                      background: 'transparent', border: 'none', cursor: 'pointer',
                      color: S.paper, fontFamily: FONT, padding: 0, textAlign: 'left',
                    }}>
                      <span style={{ fontSize: 16, fontWeight: 600, flex: 1 }}>Event log</span>
                      <span style={{ ...S.label, fontSize: 10, color: S.p38 }}>
                        {evLog.length} QA
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                        stroke={S.p38} strokeWidth="2.4">
                        <path d="M9 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    {[['Record', 'achs', achPending(save) ? achPending(save) + ' READY' : null],
                      ['The writer', 'skins', null]].map(([lab, key, badge]) => (
                      <button key={key} onClick={() => { sounds.tap(); setSheet(key); }} style={{
                        display: 'flex', alignItems: 'center', gap: 12, height: 50, width: '100%',
                        background: 'transparent', border: 'none', cursor: 'pointer',
                        color: S.paper, fontFamily: FONT, padding: 0, textAlign: 'left',
                      }}>
                        <span style={{ fontSize: 16, fontWeight: 600, flex: 1 }}>{lab}</span>
                        {badge && (
                          <span style={{ ...S.label, fontSize: 10, color: NEON.amber }}>{badge}</span>
                        )}
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                          stroke={S.p38} strokeWidth="2.4">
                          <path d="M9 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    ))}
                    {/* RESTORE. Both stores reject a build that sells a durable and gives the
                        player no way to get it back on a new device. It is a no-op with no store
                        behind it, which is exactly what the web build is. */}
                    <button onClick={restorePurchases} style={{
                      display: 'flex', alignItems: 'center', gap: 12, height: 50, width: '100%',
                      background: 'transparent', border: 'none', cursor: 'pointer',
                      color: S.paper, fontFamily: FONT, padding: 0, textAlign: 'left',
                    }}>
                      <span style={{ fontSize: 16, fontWeight: 600, flex: 1 }}>Restore purchases</span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                        stroke={S.p38} strokeWidth="2.4">
                        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    {/* Privacy, terms and a way to reach a human. A store listing is rejected
                        without the first two, and a player who wants them looks exactly here. All
                        three are live-ops values, because the URLs outlive any one build. */}
                    {[['Privacy policy', cfg('privacy_url')], ['Terms', cfg('terms_url')],
                      ['Contact support', 'mailto:' + cfg('support_email')]].map(([lab, href]) => (
                      <a key={lab} href={href} target="_blank" rel="noreferrer"
                        onClick={() => sounds.tap()}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 12, height: 50, width: '100%',
                          color: S.paper, fontFamily: FONT, textDecoration: 'none',
                        }}>
                        <span style={{ fontSize: 16, fontWeight: 600, flex: 1 }}>{lab}</span>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                          stroke={S.p38} strokeWidth="2.4">
                          <path d="M7 17L17 7M9 7h8v8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </a>
                    ))}
                    <button onClick={() => { sounds.tap(); setSheet('rules'); }} style={{
                      display: 'flex', alignItems: 'center', gap: 12, height: 50, width: '100%',
                      background: 'transparent', border: 'none', cursor: 'pointer',
                      color: S.paper, fontFamily: FONT, padding: 0, textAlign: 'left',
                    }}>
                      <span style={{ fontSize: 16, fontWeight: 600, flex: 1 }}>The rules</span>
                      <span style={{ ...S.label, fontSize: 10, color: S.p38 }}>
                        {Object.keys(save.seen || {}).length} READ
                      </span>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                        stroke={S.p38} strokeWidth="2.4">
                        <path d="M9 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  </div>
                </>
              )}

              {/* Everything the game has told you, kept. A card you tapped through on a bus is
                  otherwise gone for good, and half of these rules cost a heart to relearn. */}
              {sheet === 'events' && (
                <>
                  <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>Event log</div>
                  <div style={{ fontSize: 14, color: S.p45, marginTop: 4 }}>
                    Everything this session has counted, newest first. Nothing leaves the device:
                    there is no backend wired up yet, and this is how the schema gets checked
                    before there is.
                  </div>
                  <div style={{
                    marginTop: 16, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 11.5,
                    lineHeight: 1.65, color: S.p55,
                  }}>
                    {evLog.slice().reverse().slice(0, 60).map((e, i) => (
                      <div key={i} style={{
                        padding: '5px 0', borderBottom: `1px solid ${S.p10}`,
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>
                        <span style={{ color: '#bef0ff' }}>{e.name}</span>{' '}
                        {Object.keys(e).filter((k) => k !== 'name' && k !== 't')
                          .map((k) => `${k}=${e[k]}`).join(' ')}
                      </div>
                    ))}
                    {evLog.length === 0 && <div style={{ color: S.p38 }}>Nothing yet.</div>}
                  </div>
                </>
              )}

              {sheet === 'achs' && (() => {
                const list = achState(save);
                const groups = [...new Set(list.map((a) => a.group))];
                return (
                  <>
                    <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>Record</div>
                    <div style={{ fontSize: 14, color: S.p45, marginTop: 4 }}>
                      {list.filter((a) => a.done).length} of {list.length} done.
                      {' '}Everything here is counted from your own save, so nothing can drift.
                    </div>
                    {groups.map((g) => (
                      <div key={g} style={{ marginTop: 22 }}>
                        <div style={{ ...S.label, fontSize: 9.5, color: S.p38, marginBottom: 8 }}>{g}</div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {list.filter((a) => a.group === g).map((a) => {
                            const pc = Math.min(1, a.have / a.need);
                            const ready = a.done && !a.claimed;
                            return (
                              <div key={a.id} style={{
                                background: S.ink2, border: `1px solid ${ready ? NEON.amber : S.p10}`,
                                borderRadius: 10, padding: '11px 13px',
                              }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <span style={{
                                    fontSize: 14, fontWeight: 600, flex: 1,
                                    color: a.claimed ? S.p45 : S.paper,
                                    textDecoration: a.claimed ? 'line-through' : 'none',
                                  }}>{a.title}</span>
                                  {ready ? (
                                    <button onClick={() => claimAch(a)} style={{
                                      height: 30, padding: '0 14px', borderRadius: 15, cursor: 'pointer',
                                      border: 'none', background: NEON.amber, color: S.ink,
                                      fontFamily: FONT, ...S.label, fontSize: 10,
                                    }}>+{a.reward}</button>
                                  ) : (
                                    <span style={{
                                      ...S.label, fontSize: 10,
                                      color: a.claimed ? S.p38 : S.p45,
                                      fontVariantNumeric: 'tabular-nums',
                                    }}>{a.claimed ? 'CLAIMED' : a.have + ' / ' + a.need}</span>
                                  )}
                                </div>
                                {!a.claimed && (
                                  <div style={{ height: 4, borderRadius: 2, background: S.p10, marginTop: 9 }}>
                                    <div style={{
                                      width: (pc * 100).toFixed(1) + '%', height: '100%', borderRadius: 2,
                                      background: ready ? NEON.amber : NEON.cyan,
                                    }} />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </>
                );
              })()}

              {sheet === 'skins' && (() => {
                const worn = save.skin || 'default';
                return (
                  <>
                    <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>The writer</div>
                    <div style={{ fontSize: 14, color: S.p45, marginTop: 4 }}>
                      Something to spend cells on that is not a consumable. Once the boosts stop
                      mattering, this is what the currency is still for.
                    </div>
                    {TIERS.map((t) => (
                      <div key={t} style={{ marginTop: 22 }}>
                        <div style={{ ...S.label, fontSize: 9.5, color: TIER_COLOR[t], marginBottom: 8 }}>{t}</div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                          {SKINS.filter((k) => k.tier === t).map((k) => {
                            const owned = !!(save.skins || {})[k.id];
                            const on = worn === k.id;
                            return (
                              <button key={k.id} onClick={() => buySkin(k)} style={{
                                background: S.ink2, cursor: 'pointer', fontFamily: FONT,
                                border: `1px solid ${on ? k.head : S.p10}`, borderRadius: 10,
                                padding: '13px 8px 10px', display: 'flex', flexDirection: 'column',
                                alignItems: 'center', gap: 8, color: S.paper,
                              }}>
                                {/* The writer as the board draws it: a ring, a head and a tail of
                                    trail. Anything more detailed than this is invisible at the size
                                    it is actually seen. */}
                                <span style={{ position: 'relative', width: 44, height: 26 }}>
                                  <span style={{
                                    position: 'absolute', left: 0, top: 11, width: 30, height: 4,
                                    borderRadius: 2, background: k.trail,
                                    opacity: k.style === 'fade' ? 0.45 : 0.8,
                                    backgroundImage: k.style === 'dash'
                                      ? `repeating-linear-gradient(90deg, ${k.trail} 0 4px, transparent 4px 8px)`
                                      : k.style === 'rainbow'
                                        ? `linear-gradient(90deg, ${k.trail}, ${k.head}, ${k.trail})` : 'none',
                                  }} />
                                  <span style={{
                                    position: 'absolute', right: 0, top: 4, width: 18, height: 18,
                                    borderRadius: 9, border: `2px solid ${k.head}`,
                                    boxShadow: `0 0 10px -2px ${k.head}`,
                                  }} />
                                  <span style={{
                                    position: 'absolute', right: 6, top: 10, width: 6, height: 6,
                                    borderRadius: 3, background: k.head,
                                  }} />
                                </span>
                                <span style={{ fontSize: 11.5, fontWeight: 600 }}>{k.name}</span>
                                <span style={{
                                  ...S.label, fontSize: 9,
                                  color: on ? k.head : owned ? S.p45 : NEON.amber,
                                }}>{on ? 'WORN' : owned ? 'WEAR' : k.price}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </>
                );
              })()}

              {sheet === 'rules' && (
                <>
                  <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>The rules</div>
                  <div style={{ fontSize: 14, color: S.p45, marginTop: 4 }}>
                    Everything the wall has taught you so far. The rest arrive as you reach them.
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 18 }}>
                    {Object.keys(BRIEF_BY_ID)
                      .map((id) => BRIEF_BY_ID[id])
                      .filter((b) => (save.seen || {})[b.id])
                      .sort((a, b) => a.at - b.at)
                      .map((b) => (
                        <div key={b.id} style={{
                          display: 'flex', gap: 14, padding: '13px 0',
                          borderBottom: `1px solid ${S.p10}`,
                        }}>
                          <BriefGlyph id={b.glyph} size={42} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ ...S.label, fontSize: 11, marginBottom: 4 }}>{b.title}</div>
                            <div style={{ fontSize: 13.5, color: S.p55, lineHeight: 1.45 }}>{b.what}</div>
                            <div style={{ fontSize: 13, color: S.p38, lineHeight: 1.45, marginTop: 4 }}>{b.act}</div>
                          </div>
                        </div>
                      ))}
                    {Object.keys(save.seen || {}).length === 0 && (
                      <div style={{ fontSize: 14, color: S.p38 }}>
                        Nothing yet. The first rule arrives on piece three.
                      </div>
                    )}
                  </div>
                </>
              )}

              {sheet && sheet.view != null && (
                <>
                  <div style={{ borderRadius: 14, overflow: 'hidden', background: '#0a0b10' }}>
                    {muralSrc(LEVELS[sheet.view].art)
                      ? <img alt="" src={muralSrc(LEVELS[sheet.view].art)}
                        style={{ width: '100%', display: 'block' }} />
                      : <Thumb art={LEVELS[sheet.view].art} shape={LEVELS[sheet.view].shape}
                        revealed w={340} h={340} />}
                  </div>
                  <div style={{
                    display: 'flex', alignItems: 'flex-end', gap: 12, marginTop: 16,
                  }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ ...S.label, color: S.p45, marginBottom: 5 }}>
                        NO. {String(sheet.view + 1).padStart(2, '0')} &middot;{' '}
                        {CHAPTERS[Math.max(0, chapterOf(sheet.view))].name.toUpperCase()}
                      </div>
                      <div style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>
                        {LEVELS[sheet.view].name}
                      </div>
                      <div style={{ ...S.label, color: S.p38, marginTop: 7 }}>
                        BEST {bestOf(sheet.view)}% &middot; TARGET {LEVELS[sheet.view].target}%
                      </div>
                    </div>
                    <Marks n={markOf(sheet.view)} size={7} on={LEVELS[sheet.view].can} />
                  </div>
                  <button onClick={() => { setSheet(null); goLevel(sheet.view); }} style={{
                    width: '100%', height: 50, marginTop: 18, borderRadius: 25, border: 'none',
                    cursor: 'pointer', background: LEVELS[sheet.view].can, color: S.ink,
                    fontFamily: FONT, fontSize: 14, fontWeight: 800, letterSpacing: '0.06em',
                  }}>RUN IT AGAIN</button>
                </>
              )}
            </div>
          </div>
        )}

        {LIVEOPS.rewarded && !consent && (
          <div style={{
            position: 'absolute', inset: 0, zIndex: 50, display: 'flex',
            flexDirection: 'column', justifyContent: 'flex-end',
            background: 'rgba(6,7,11,0.92)', backdropFilter: 'blur(8px)',
            WebkitBackdropFilter: 'blur(8px)',
          }}>
            <div style={{
              background: S.ink2, borderTopLeftRadius: 20, borderTopRightRadius: 20,
              borderTop: `1px solid ${S.p10}`, padding: '26px 22px 28px',
            }}>
              <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>
                Before you start
              </div>
              <div style={{ fontSize: 14.5, color: S.p55, marginTop: 8, lineHeight: 1.55 }}>
                This game is free because it shows ads. You choose whether they can use your
                activity to pick which ones. Either way the game plays the same, and you can
                change your mind in Settings.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 20 }}>
                <button onClick={() => setConsentTo('personalised')} style={{
                  height: 52, borderRadius: 26, border: 'none', cursor: 'pointer',
                  background: paint, color: S.ink, fontFamily: FONT,
                  fontSize: 14, fontWeight: 800, letterSpacing: '0.06em',
                }}>ALLOW PERSONALISED ADS</button>
                <button onClick={() => setConsentTo('basic')} style={{
                  height: 52, borderRadius: 26, cursor: 'pointer',
                  border: `1px solid ${S.p22}`, background: 'transparent', color: S.p55,
                  fontFamily: FONT, fontSize: 14, fontWeight: 800, letterSpacing: '0.06em',
                }}>SHOW BASIC ADS ONLY</button>
              </div>
              <div style={{ ...S.label, fontSize: 9.5, color: S.p22, marginTop: 16, lineHeight: 1.6 }}>
                RECORDED, NOT ENFORCED &middot; NO AD SDK IN THIS BUILD
              </div>
            </div>
          </div>
        )}

        {adOverlay && <AdCard S={S} FONT={FONT} kind={adOverlay.kind} />}

        {billing && (
          <div
            onClick={() => setBilling(null)}
            style={{
              position: 'absolute', inset: 0, zIndex: 40, display: 'flex',
              alignItems: 'center', justifyContent: 'center', padding: 26, cursor: 'pointer',
              background: 'rgba(6,7,11,0.9)', backdropFilter: 'blur(8px)',
              WebkitBackdropFilter: 'blur(8px)', textAlign: 'center',
            }}
          >
            <div>
              <div style={{ ...S.label, fontSize: 10, color: S.p38, marginBottom: 12 }}>
                {billing.id.toUpperCase()}
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.015em' }}>
                {billing.title}
              </div>
              <div style={{ fontSize: 14.5, color: S.p55, marginTop: 7, maxWidth: 280 }}>
                {billing.gives}
              </div>
              <div style={{
                ...S.label, fontSize: 10, color: '#ff5a3c', marginTop: 26, lineHeight: 1.7,
              }}>NO BILLING CONNECTED<br />IN THIS BUILD</div>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ---- in game ---- */
  const chromeDim = sRef.current && sRef.current.cutting ? 0.25 : 1;
  return (
    <div
      ref={wrapRef}
      style={{
        width: '100%', height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', background: S.ink, color: S.paper, fontFamily: FONT,
        position: 'relative',
        overflow: 'hidden', userSelect: 'none', WebkitUserSelect: 'none',
        touchAction: 'none', overscrollBehavior: 'none',
        WebkitTapHighlightColor: 'transparent', WebkitTouchCallout: 'none',
      }}
    >
      {/* ONE 44px BAR — the level, the hearts, the way out. Two rows and 60px of readout
          became one object and 22px, and that height is what buys the board its cell size. */}
      <div style={{
        width: '100%', maxWidth: boardW || '100%', height: 44, flex: '0 0 auto',
        display: 'flex', alignItems: 'center', gap: 10, padding: '0 8px',
      }}>
        <button
          onClick={() => toShell('home')}
          style={{
            width: 44, height: 44, background: 'transparent', border: 'none',
            visibility: PLAYABLE ? 'hidden' : 'visible',
            cursor: 'pointer', color: S.p55, display: 'flex',
            alignItems: 'center', justifyContent: 'center', marginLeft: -8,
          }}
          aria-label="Back"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
            <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <span style={{ ...S.label, color: paint, fontVariantNumeric: 'tabular-nums' }}>
          {String(hud.level + 1).padStart(2, '0')} &middot; {L.name}
        </span>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          {[0, 1, 2].map((i) => (
            <Heart key={i} held={i < hud.hearts} last={hud.hearts === 1 && i === 0} t={hud.pct} />
          ))}
        </span>
      </div>

      {/* THE RAIL — a 6px coverage rail with the target notch, and the number rides it. */}
      <div style={{
        width: '100%', maxWidth: boardW || '100%', flex: '0 0 auto',
        padding: '0 8px', opacity: chromeDim, transition: 'opacity .25s ease',
      }}>
        <div style={{ position: 'relative', height: 6, borderRadius: 3, background: S.p10 }}>
          <div style={{
            position: 'absolute', inset: 0, borderRadius: 3, transformOrigin: 'left',
            transform: `scaleX(${pct / 100})`,
            background: pct >= hud.target ? '#bef0ff' : paint,
            boxShadow: pct >= hud.target ? '0 0 10px rgba(190,240,255,.5)' : 'none',
            transition: hud.phase === 'peek' ? 'none' : 'transform .12s linear',
          }} />
          <div style={{
            position: 'absolute', left: `${hud.target}%`, top: -4, bottom: -4, width: 2,
            background: '#ffd166',
            animation: hud.phase === 'play' && pct > 0 && pct < hud.target
              ? 'foilPulse .5s ease-in-out 3' : 'none',
          }} />
          <style>{'@keyframes foilPulse{0%,100%{opacity:.55}50%{opacity:1}}'}</style>
        </div>
        <div style={{ position: 'relative', height: 20 }}>
          <span style={{
            position: 'absolute', top: 4,
            left: `calc(${Math.max(6, Math.min(94, pct))}% )`,
            transform: 'translateX(-50%)',
            fontSize: 12, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
            color: pct >= hud.target ? '#bef0ff' : S.paper,
          }}>{Math.round(pct)}%</span>
          {/* LIMITED CUTS. The thing being spent has to be on screen while it is being spent --
              a budget the player has to remember is a budget they will overrun once and then
              stop trusting. Dots, not a number: four left reads faster than "4". */}
          {hud.sealsMax > 0 && (
            <span style={{
              position: 'absolute', top: 5, right: 0, display: 'flex', gap: 4, alignItems: 'center',
            }}>
              <span style={{ ...S.label, fontSize: 9, color: S.p38, marginRight: 2 }}>CUTS</span>
              {Array.from({ length: hud.sealsMax }, (_, k) => (
                <span key={k} style={{
                  width: 7, height: 7, borderRadius: 4,
                  background: k < hud.sealsLeft ? NEON.cyan : 'transparent',
                  boxShadow: k < hud.sealsLeft ? `0 0 7px -1px ${NEON.cyan}` : `inset 0 0 0 1px ${S.p22}`,
                }} />
              ))}
            </span>
          )}
        </div>
      </div>

      <div ref={boardRef} style={{
        flex: 1, minHeight: 0, width: '100%', position: 'relative',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '0 14px',
      }}>
        <div style={{ position: 'relative', lineHeight: 0 }}>
          <canvas ref={canvasRef} style={{ display: 'block', borderRadius: 10, touchAction: 'none' }} />

          {done && (
            <div style={{
              position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: 14,
              background: 'rgba(14,15,19,0.72)', borderRadius: 10,
              padding: '20px 18px', overflow: 'auto', textAlign: 'center',
            }}>
              <div style={{ ...S.label, color: S.p45, flex: 'none' }}>
                NO. {String(hud.level + 1).padStart(2, '0')} &middot; {L.name}
              </div>
              <div style={{
                fontSize: 30, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.1, flex: 'none',
                color: won ? S.paper : '#ff5a3c',
              }}>{won && hud.daily ? 'DAILY DONE' : won && (hud.spike || hud.boxed) ? 'WARDEN DOWN' : won && hud.split ? 'SPLIT' : won ? 'SECTOR CLEAR' : 'CUT LOST'}</div>
              <div style={{
                fontSize: 46, fontWeight: 800, letterSpacing: '-0.03em', lineHeight: 1.05, flex: 'none',
                fontVariantNumeric: 'tabular-nums', color: won ? '#bef0ff' : S.p55,
              }}>{pct.toFixed(0)}%</div>
              <div style={{ ...S.label, color: S.p38, flex: 'none' }}>
                {won && hud.daily ? `DAILY \u00b7 ${hud.streak} DAY STREAK`
                  : won && hud.split ? 'THEY NEVER MET AGAIN' : `TARGET ${hud.target}%`}
              </div>

              {/* WHAT THE PIECE WAS WORTH. The marks say how well, the cans say how much, and
                  the line under them says what it would take to get the one you missed —
                  which is the only thing on this panel that argues for a second attempt. */}
              {won && LIVEOPS.medals && !hud.daily && (
                <div style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7,
                  flex: 'none', marginTop: 2,
                }}>
                  <Marks n={hud.mark} size={11} on={paint} />
                  {hud.mark < 3 && (
                    <div style={{ ...S.label, fontSize: 10, color: S.p38, lineHeight: 1.4 }}>
                      {hud.spike ? 'THE THIRD MARK IS FOR COVERAGE. THIS WAS THE SPIKE'
                        : hud.boxed ? 'THE THIRD MARK IS FOR COVERAGE. YOU CUT IT OFF'
                        : hud.split ? `CUT IT TO ${Math.min(99, hud.target + MARK_BONUS())}% FOR THREE`
                        : hud.mark < 2 ? 'CLEAR IT UNTOUCHED FOR TWO'
                          : `REACH ${Math.min(99, hud.target + MARK_BONUS())}% UNTOUCHED FOR THREE`}
                    </div>
                  )}
                </div>
              )}
              {won && LIVEOPS.economy && hud.pay > 0 && (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 10, flex: 'none', marginTop: 2,
                }}>
                  <span style={{
                    ...S.label, fontSize: 12, color: '#bef0ff',
                    fontVariantNumeric: 'tabular-nums',
                  }}>+{hud.pay} CELLS</span>
                  {LIVEOPS.rewarded && !hud.paid && (
                    <button onClick={doublePay} style={{
                      height: 32, padding: '0 14px', borderRadius: 16, cursor: 'pointer',
                      border: '1px solid rgba(190,240,255,0.5)', background: 'transparent',
                      color: '#bef0ff', fontFamily: FONT, ...S.label, fontSize: 10,
                    }}>&#9654; DOUBLE</button>
                  )}
                </div>
              )}

              {/* THE REVIVE. The one placement that rescues a run the player was already
                  invested in, offered once, and never after they have taken it. */}
              {!won && LIVEOPS.rewarded && !hud.revived && (
                <button onClick={revive} style={{
                  marginTop: 6, height: 52, flex: 'none', padding: '0 26px', borderRadius: 26,
                  border: 'none', cursor: 'pointer', background: '#bef0ff', color: S.ink,
                  fontFamily: FONT, fontSize: 15, fontWeight: 800, letterSpacing: '0.06em',
                }}>&#9654;&nbsp; ONE MORE HEART</button>
              )}

              {won && lastLevel && !hud.daily ? (
                <div style={{ ...S.label, color: '#ffd166', marginTop: 6 }}>MORE SOON</div>
              ) : (
                <button
                  data-cta={PLAYABLE && won ? '1' : undefined}
                  onClick={() => {
                    if (PLAYABLE) {
                      if (won) { playableCTA(); return; }
                      try { if (typeof window.gameRetry === 'function') window.gameRetry(); } catch { /* not mintegral */ }
                      goLevel(hud.level, false);
                      return;
                    }
                    if (won && hud.daily) { toShell('home'); return; }
                    goLevel(won ? hud.level + 1 : hud.level, !won && hud.daily);
                  }}
                  style={{
                    marginTop: 6, height: 52, flex: 'none', padding: '0 30px', borderRadius: 26,
                    border: won || !LIVEOPS.rewarded || hud.revived ? 'none' : `1px solid ${S.p22}`,
                    cursor: 'pointer',
                    background: won || !LIVEOPS.rewarded || hud.revived ? paint : 'transparent',
                    color: won || !LIVEOPS.rewarded || hud.revived ? S.ink : S.p55,
                    fontFamily: FONT, fontSize: 15, fontWeight: 800, letterSpacing: '0.06em',
                  }}
                >{PLAYABLE ? (won ? 'INSTALL' : 'TRY AGAIN') : won && hud.daily ? 'BACK TOMORROW' : won ? 'NEXT SECTOR' : 'RUN IT AGAIN'}</button>
              )}

              {/* MERCY, not a sale: only after three honest attempts at the same piece, and it
                  leaves the piece unmarked so the book still shows you owe it one. */}
              {!won && LIVEOPS.rewarded && cfg('rw_skip_enabled') && (failsRef.current[hud.level] | 0) >= cfg('rw_skip_after_losses') && !lastLevel && (
                <button onClick={skipPiece} style={{
                  flex: 'none', height: 34, padding: '0 16px', borderRadius: 17,
                  border: `1px solid ${S.p22}`, background: 'transparent', color: S.p45,
                  fontFamily: FONT, ...S.label, fontSize: 10, cursor: 'pointer',
                }}>&#9654; SKIP THIS PIECE</button>
              )}
              {!PLAYABLE && <button
                onClick={() => toShell('home')}
                style={{
                  background: 'transparent', border: 'none', cursor: 'pointer',
                  color: S.p45, fontFamily: FONT, ...S.label,
                }}
              >ARCHIVE</button>}
            </div>
          )}

          {sRef.current && sRef.current.paused && (
            <div style={{
              position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
              justifyContent: 'center', background: 'rgba(14,15,19,0.7)', borderRadius: 10,
              ...S.label, fontSize: 14, color: paint,
            }}>TAP TO RESUME</div>
          )}
        </div>
      </div>

      {/* THE BRIEF. Over the board it is about to happen on, with the board already built
          behind it — so the first thing a player does after reading "draw around it" is look
          at the thing they have to draw around. */}
      {hud.brief && sRef.current && sRef.current.brief && (() => {
        const b = sRef.current.brief[0];
        const more = sRef.current.brief.length - 1;
        return (
          <div
            onClick={nextBrief}
            style={{
              position: 'absolute', inset: 0, zIndex: 20, display: 'flex',
              alignItems: 'center', justifyContent: 'center', padding: 22, cursor: 'pointer',
              background: 'rgba(6,7,11,0.62)', backdropFilter: 'blur(4px)',
              WebkitBackdropFilter: 'blur(4px)',
            }}
          >
            <div style={{
              width: '100%', maxWidth: 330, background: S.ink2, borderRadius: 18,
              border: `1px solid ${S.p10}`, padding: '24px 22px 20px', textAlign: 'left',
            }}>
              <div style={{ ...S.label, fontSize: 10, color: paint, marginBottom: 16 }}>
                NEW ON THIS SECTOR
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
                <BriefGlyph id={b.glyph} size={58} />
                <div style={{
                  fontSize: 23, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.1,
                }}>{b.title}</div>
              </div>
              <div style={{ fontSize: 15, color: S.paper, lineHeight: 1.5 }}>{b.what}</div>
              <div style={{ fontSize: 14.5, color: S.p55, lineHeight: 1.5, marginTop: 10 }}>{b.act}</div>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 12, marginTop: 20,
              }}>
                <span style={{ ...S.label, fontSize: 10, color: S.p38 }}>
                  {more > 0 ? `${more} MORE` : 'TAP TO BEGIN'}
                </span>
                <span style={{ flex: 1 }} />
                <span style={{
                  height: 40, padding: '0 22px', borderRadius: 20, background: paint,
                  color: S.ink, ...S.label, fontSize: 11, display: 'flex', alignItems: 'center',
                }}>{more > 0 ? 'NEXT' : 'GOT IT'}</span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* THE COVER PATCH. Native to this game and to nothing else in the portfolio: a
          loss-shaped moment that is not yet a loss, which is exactly where a rewarded offer
          is a trade rather than an interruption. One per piece. */}
      {LIVEOPS.rewarded && hud.guardOut && !hud.patched && hud.phase === 'play' && (
        <button onClick={patchCover} style={{
          position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 58,
          zIndex: 4, height: 40, padding: '0 18px', borderRadius: 20, cursor: 'pointer',
          border: '1px solid rgba(255,90,60,0.6)', background: 'rgba(14,15,19,0.92)',
          color: '#ff5a3c', fontFamily: FONT, ...S.label, fontSize: 11,
          backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
        }}>&#9654;&nbsp; PATCH THE COVER</button>
      )}

      {adOverlay && <AdCard S={S} FONT={FONT} kind={adOverlay.kind} />}

      {/* the caption strip retreats the moment a line is open */}
      <div style={{
        flex: '0 0 auto', height: 34, display: 'flex', alignItems: 'center',
        justifyContent: 'center', gap: 14, padding: '0 16px',
        opacity: chromeDim, transition: 'opacity .25s ease',
      }}>
        <button
          onClick={() => { sounds.tap(); setScheme((v) => (v === 'swipe' ? 'draw' : 'swipe')); }}
          style={{
            height: 30, minWidth: 74, padding: '0 14px', borderRadius: 15,
            border: `1px solid ${S.p22}`, background: 'transparent',
            color: S.p55, fontFamily: FONT, ...S.label, fontSize: 10, cursor: 'pointer',
          }}
        >{scheme.toUpperCase()}</button>
        <span style={{ ...S.label, fontSize: 10, color: S.p38 }}>
          {(L.shape || 'RECT').toUpperCase()}
        </span>
      </div>
    </div>
  );
}
