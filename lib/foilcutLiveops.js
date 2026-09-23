/* Foil Cut live-ops. The same contract every sibling game uses: ONE DEFAULT_CONFIG that is the
   list of every knob the game reads, a synchronous cfg(key), and a refresh that layers remote
   values over it without ever throwing.

   Two rules, both learned the hard way in the sibling games:
   - A key the game reads MUST be in DEFAULT_CONFIG. The remote mapper iterates this object; a
     cfg('new_key') read whose key is missing here silently never receives an override on device.
   - Values here are the shipped defaults, and the admin's Values page is generated FROM this
     file, so the two cannot disagree.

   The remote source is not provisioned yet (no Firebase project for this game). Until it is,
   overrides come from an optional hosted JSON (LIVEOPS_CONFIG_URL) and from the tester override
   in localStorage -- the same fast path the other games use to verify a knob on the web. */

export const DEFAULT_CONFIG = {
  // ── Master ad switch ──
  ads_enabled: true,                    // OFF = no ads anywhere (interstitial, banner, rewarded)

  // ── Interstitials ──
  /* The studio's pooled A/B evidence set every number here: earlier than L8 lost in 5 of 5
     games, L10 never cost revenue in 3 games across both platforms, and 150-210s was flat on
     retention while each extra 30s cost 2-6% revenue. The cadence is enforced in the game and
     served by the native shell; on the web build there is no shell, so nothing shows. */
  ads_interstitial_enabled: true,
  ads_interstitial_start_level: 10,     // first interstitial after clearing this board
  ads_interstitial_every_n_levels: 2,   // then one every N board-ends (win or loss)
  ads_interstitial_min_seconds: 180,    // hard floor between interstitials

  // ── Banner ──
  ads_banner_enabled: true,
  ads_banner_start_level: 12,           // the one banner-start test had every later arm better

  // ── Feature switches. false = the surface never renders. ──
  feature_economy: true,                // cells, the store, the boost rail
  feature_rewarded: true,               // every rewarded placement at once
  feature_gallery: true,                // the archive of recovered sectors
  feature_medals: true,                 // per-sector marks and the replay incentive they carry
  feature_coach_marks: false,           // OFF: a tuned first-run is not a place to experiment blind

  // ── Rewarded placements. Each one hangs off a real loss or a real want; caps are per what
  //    the placement is scoped to. A placement switched off simply never offers. ──
  rw_revive_enabled: true,              // R1: one more heart on the loss panel
  rw_revive_per_attempt: 1,
  rw_patch_enabled: true,               // R2: refill the cover the instant it runs out (1/sector, enforced in the sim)
  rw_double_enabled: true,              // R3: double the cells on the win panel (1/sector, enforced in the sim)
  rw_topup_enabled: true,               // R4: cells from the wallet sheet
  rw_topup_cells: 40,
  rw_skip_enabled: true,                // R5: skip a sector after N losses in this session
  rw_skip_after_losses: 3,

  // ── Cells (the currency). Earned on results, never on showing up. ──
  cells_win: 12,                        // any sector cleared
  cells_per_mark: 6,                    // each mark above the first
  cells_sweep: 15,                      // every fixture on the board fenced
  cells_split: 20,                      // finished by splitting the marked pair
  cells_cage: 40,                       // warden squeezed to nothing (scaled by how tight)
  cells_daily: 30,                      // the daily sector, plus streak
  cells_streak_step: 10,                // added per consecutive day, capped below
  cells_streak_cap: 5,
  shield_cost: 60,                      // pre-board boost: eats the first hit
  cover_cost: 45,                       // pre-board boost: +50% cover

  // ── Gameplay knobs safe to tune live ──
  mark_bonus_pct: 10,                   // third mark = target + this many points
  drop_budget_scale: 1.0,               // multiplies how many items a board may carry
  overclock_mult: 1.45,                 // OVERCLOCK cut speed multiplier
  emp_seconds: 3.5,                     // EMP freeze length
  cover_boost_mult: 1.5,                // LONG COVER multiplier

  // ── Prompts ──
  remove_ads_offer_level: 10,           // first Remove Ads nudge after this board

  // ── Store (display only until billing lands) ──
  iap_prices_json: '{"starter":"$2.99","noads":"$4.99","cells1":"$1.99","cells2":"$4.99","cells3":"$9.99"}',

  // ── Links ──
  support_email: 'support@narcade.com',
  privacy_url: 'https://narcade.com/privacy',
  terms_url: 'https://narcade.com/terms',
};

/* The hosted-JSON source: the admin console serves this file with CORS and a 60s cache, and
   "publishing" is committing it. null = off. When a Firebase project exists the Remote Config
   reader slots into refreshConfig() with an identical overrides shape. The standalone artifact
   cannot fetch anything (CSP) and simply keeps its defaults. */
/* OFF. The obvious host -- the admin console -- sits behind Vercel deployment protection: every
   anonymous request, static JSON included, is a 302 to vercel.com/sso-api, so a game fetching
   from it would receive nothing on every launch. Until a public host or the Firebase project
   exists, live-ops runs on these defaults plus the tester override, and the admin's Values page
   exports the file the game WILL read the moment this is a real URL. */
export const LIVEOPS_CONFIG_URL = null;

const CACHE_KEY = 'foilcut-liveops-cache';      // last remote values seen, so a cold start is not a reset
const OVERRIDE_KEY = 'foilcut-liveops-override'; // tester overrides on the web; never shipped

function readJSON(key) {
  try {
    if (typeof localStorage === 'undefined') return {};
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

/* Only keys the game knows, coerced to the type of their default. A remote that sends "12" for
   a number, or a stale key from a build that no longer reads it, cannot corrupt the table. */
function sanitize(obj) {
  const out = {};
  for (const k of Object.keys(obj || {})) {
    if (!(k in DEFAULT_CONFIG)) continue;
    const d = DEFAULT_CONFIG[k], v = obj[k];
    if (typeof d === 'number') { const n = Number(v); if (Number.isFinite(n)) out[k] = n; }
    else if (typeof d === 'boolean') out[k] = v === true || v === 'true' || v === 1 || v === '1';
    else if (typeof d === 'string') { if (v != null) out[k] = String(v); }
  }
  return out;
}

let current = { ...DEFAULT_CONFIG, ...sanitize(readJSON(CACHE_KEY)), ...sanitize(readJSON(OVERRIDE_KEY)) };

export function cfg(key) {
  if (!(key in DEFAULT_CONFIG)) throw new Error('liveops: unknown key ' + key);
  return current[key];
}
export function cfgAll() { return { ...current }; }

/* Refresh from the remote source. Never throws; the game is already running on defaults. */
export async function refreshConfig() {
  let overrides = null;
  try {
    /* THE NATIVE SHELL FIRST. On a phone the values come from Firebase Remote Config through
       the Capacitor bridge, which is the only path that can be changed without a release. The
       shell hands back a plain object keyed exactly like DEFAULT_CONFIG; sanitize() then throws
       away anything it does not recognise, so a bad template can never widen the contract. */
    const nat = typeof window !== 'undefined' ? window.FoilCutNative : null;
    if (nat && nat.config) {
      try { overrides = await nat.config(); } catch { overrides = null; }
    }
    if (!overrides && LIVEOPS_CONFIG_URL && typeof fetch === 'function') {
      const res = await fetch(LIVEOPS_CONFIG_URL, { cache: 'no-store' });
      if (res.ok) overrides = await res.json();
    }
  } catch { overrides = null; }
  if (overrides) {
    const clean = sanitize(overrides);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(clean)); } catch { /* quota, private mode */ }
    current = { ...DEFAULT_CONFIG, ...clean, ...sanitize(readJSON(OVERRIDE_KEY)) };
  }
  return cfgAll();
}

/* Tester override: window.__foilcutSet({ ads_interstitial_start_level: 3 }) on the web build. */
export function setOverride(patch) {
  const next = { ...readJSON(OVERRIDE_KEY), ...sanitize(patch || {}) };
  try { localStorage.setItem(OVERRIDE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  current = { ...DEFAULT_CONFIG, ...sanitize(readJSON(CACHE_KEY)), ...next };
  return cfgAll();
}
if (typeof window !== 'undefined') window.__foilcutSet = setOverride;
