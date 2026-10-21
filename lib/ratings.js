/**
 * Per-level like / dislike vote store — dev-preview mirror.
 *
 * The shipping app (jigsort/src/lib/ratings.js) also emits a `level_rate` analytics
 * event so the admin can aggregate per-level sentiment from BigQuery. This Next.js
 * preview build has no analytics wiring, so it just persists the vote locally to keep
 * the thumb lit — the API matches the shipping module exactly.
 */
const KEY = 'jigsort-votes';

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
function save(m) {
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch {}
}

/** Current vote for a level: 'up' | 'down' | null. */
export function getVote(level) {
  return load()[String(level)] || null;
}

/** Set/clear a level's vote. `next` is 'up' | 'down' | null. Returns the applied value. */
export function setVote(level, next) {
  const m = load();
  const k = String(level);
  const prev = m[k] || null;
  if (prev === next) return prev;
  if (next) m[k] = next; else delete m[k];
  save(m);
  return next;
}
