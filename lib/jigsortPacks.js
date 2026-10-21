/**
 * JigSort pack loader — the "keep the binary small" delivery layer.
 *
 * Only Pack 1 ships bundled (lib/jigsortLevels.js) for an instant offline
 * first-run. Every later pack — level metadata AND its images — is fetched on
 * demand from a base URL (local /jigsort in dev; a CDN / Firebase Hosting URL in
 * production, set via setPackBaseUrl from Remote Config), then cached in memory.
 * The next pack is prefetched as the player nears the end of the current one, and
 * each pack's images are warmed so they're ready before the player reaches them.
 *
 * Net effect: the app download never grows with added image content.
 */
import { JIGSORT_LEVELS, JIGSORT_PACK_SIZE, JIGSORT_TOTAL_LEVELS } from './jigsortLevels';

export const PACK_SIZE = JIGSORT_PACK_SIZE;
export const TOTAL_LEVELS = JIGSORT_TOTAL_LEVELS;
export const PACK_COUNT = Math.ceil(TOTAL_LEVELS / PACK_SIZE);

let BASE = '/jigsort'; // dev default; overridden in prod via Remote Config
export function setPackBaseUrl(url) {
  if (url) BASE = url.replace(/\/+$/, '');
}

/** Resolve a level's (relative) image path against the active base URL. */
export function resolveImg(img) {
  if (!img) return img;
  if (/^(https?:|data:|blob:)/.test(img) || img.startsWith('/')) return img;
  return `${BASE}/${img}`;
}

const _packCache = new Map([[1, JIGSORT_LEVELS]]); // pack 1 is bundled
const _inflight = new Map();

function warmImages(levels) {
  if (typeof window === 'undefined') return;
  for (const lv of levels) {
    const im = new window.Image();
    im.decoding = 'async';
    im.src = resolveImg(lv.img);
  }
}

/** Load a pack's level metadata (bundled for pack 1, fetched + cached otherwise). */
export async function loadPack(n) {
  if (n < 1 || n > PACK_COUNT) return [];
  if (_packCache.has(n)) return _packCache.get(n);
  if (_inflight.has(n)) return _inflight.get(n);
  const p = fetch(`${BASE}/packs/pack-${n}.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`jigsort pack ${n}: ${r.status}`);
      return r.json();
    })
    .then((data) => {
      const levels = Array.isArray(data) ? data : data.levels || [];
      _packCache.set(n, levels);
      _inflight.delete(n);
      warmImages(levels);
      return levels;
    })
    .catch((err) => {
      _inflight.delete(n);
      throw err;
    });
  _inflight.set(n, p);
  return p;
}

export function packOf(index) {
  return Math.floor(index / PACK_SIZE) + 1;
}

/** Fire-and-forget prefetch of a pack (and its images). */
export function prefetchPack(n) {
  if (n >= 1 && n <= PACK_COUNT && !_packCache.has(n)) loadPack(n).catch(() => {});
}

/**
 * Get a level's metadata by 0-based global index, loading the containing pack if
 * needed. Returns null past the end. Also prefetches the next pack when the index
 * is in the last few of its pack.
 */
export async function getLevel(index) {
  if (index < 0 || index >= TOTAL_LEVELS) return null;
  const n = packOf(index);
  const levels = await loadPack(n);
  const within = index % PACK_SIZE;
  // prefetch the next pack once the player is within the last 3 of this one
  if (within >= PACK_SIZE - 3) prefetchPack(n + 1);
  return levels[within] || null;
}
