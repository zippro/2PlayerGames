/**
 * JigSort daily challenges — one dated puzzle per day, lazy-loaded a month at a
 * time (mirrors lib/dailyChallenges.js). Months stream from the same base URL as
 * the level packs, so daily content never bloats the binary either.
 */
import { resolveImg } from './jigsortPacks';

const DAILY_KEY = 'jigsort-daily';
const BASE = '/jigsort/daily';

// ── progress (which days are done) ──
export function loadDailyProgress() {
  try {
    return JSON.parse(localStorage.getItem(DAILY_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
export function markDailyDone(date) {
  try {
    const d = loadDailyProgress();
    d[date] = true;
    localStorage.setItem(DAILY_KEY, JSON.stringify(d));
  } catch {}
}

// ── available dates index ──
let _index = null;
let _indexPromise = null;
export async function dailyDates() {
  if (_index) return _index;
  if (_indexPromise) return _indexPromise;
  _indexPromise = fetch(`${BASE}/index.json`)
    .then((r) => (r.ok ? r.json() : { dates: [] }))
    .then((d) => {
      _index = d.dates || [];
      return _index;
    })
    .catch(() => {
      _index = [];
      return _index;
    });
  return _indexPromise;
}

export async function hasDaily(date) {
  return (await dailyDates()).includes(date);
}

/** Most recent available daily date (handy as a fallback for "today"). */
export async function latestDaily() {
  const dates = await dailyDates();
  return dates.length ? dates[dates.length - 1] : null;
}

// ── lazy month loading ──
const _monthCache = new Map();
const _monthInflight = new Map();
function loadMonth(monthKey) {
  if (_monthCache.has(monthKey)) return _monthCache.get(monthKey);
  if (_monthInflight.has(monthKey)) return _monthInflight.get(monthKey);
  const p = fetch(`${BASE}/${monthKey}.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`daily ${monthKey} ${r.status}`);
      return r.json();
    })
    .then((data) => {
      _monthCache.set(monthKey, data);
      _monthInflight.delete(monthKey);
      return data;
    })
    .catch((e) => {
      _monthInflight.delete(monthKey);
      throw e;
    });
  _monthInflight.set(monthKey, p);
  return p;
}

/** Fetch the puzzle for a date (or null). img is resolved to a full URL. */
export async function fetchDaily(date) {
  try {
    const month = date.slice(0, 7);
    const data = await loadMonth(month);
    const lv = data[date];
    return lv ? { ...lv, img: resolveImg(lv.img) } : null;
  } catch {
    return null;
  }
}
