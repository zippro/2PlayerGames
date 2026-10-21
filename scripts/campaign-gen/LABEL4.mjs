// Difficulty badges for levels 1201-4000 by ARROW COUNT, paced (owner, 2026-09-07):
//   "hard ve super hard dengesini 1201-4000 arası ok sayısına göre belirleyelim; arka arkaya
//    hard/super hard olmasın; her 10 levelda 1-2 max".
// Per block of ten (1201-1210, 1211-1220, …): the level with the most arrows is Hard; the runner-up
// is Hard too when it is clearly heavier than the block (≥ 1.08× block mean) and not next to the
// first — including across the block boundary. A Hard pick becomes Super Hard when it stands out
// (≥ 1.2× block mean) and has at least SUPER_MIN arrows. Everything else is Normal; boards under
// EASY_MAX arrows are Easy. Levels 1-1200 are not touched.
//   import { relabel } from './LABEL4.mjs';   relabel(levels /* mutated */, 1201, 4000)
// 2026-09-07 (owner): "hard'ların bir kısmı, %20'si filan, uygun olanları very hard olsun" — the
// Hard picks that stand out most from their block (arrows / block mean) become Very Hard, VERY_SHARE of them.
export const SUPER_MIN = +process.env.SUPER_MIN || 95;
export const EASY_MAX = +process.env.EASY_MAX || 45;
export const VERY_SHARE = +process.env.VERY_SHARE || 0.20;
export function relabel(levels, lo = 1201, hi = 4000) {
  const byId = new Map(levels.map(l => [l.id, l]));
  const hard = new Set();
  const hardPicks = [];   // { id, ratio } for every plain Hard — the Very Hard pool
  const stats = { Easy: 0, Normal: 0, Hard: 0, 'Very Hard': 0, 'Super Hard': 0, blocks2: 0, blocks1: 0 };
  for (let b = lo; b <= hi; b += 10) {
    const ids = []; for (let id = b; id < b + 10 && id <= hi; id++) if (byId.has(id)) ids.push(id);
    const n = (id) => byId.get(id).arrows.length;
    const mean = ids.reduce((s, id) => s + n(id), 0) / ids.length;
    const order = [...ids].sort((a, c) => n(c) - n(a) || a - c);
    const picks = [];
    for (const id of order) {
      if (picks.length === 2) break;
      if (hard.has(id - 1) || hard.has(id + 1) || picks.some(p => Math.abs(p - id) === 1)) continue;
      if (picks.length === 1 && n(id) < 1.08 * mean) continue;
      picks.push(id);
    }
    for (const id of ids) byId.get(id).difficulty = n(id) <= EASY_MAX ? 'Easy' : 'Normal';
    picks.forEach((id, i) => {
      const superHard = i === 0 && n(id) >= 1.2 * mean && n(id) >= SUPER_MIN;
      byId.get(id).difficulty = superHard ? 'Super Hard' : 'Hard';
      if (!superHard) hardPicks.push({ id, ratio: n(id) / mean });
      hard.add(id);
    });
    if (picks.length === 2) stats.blocks2++; else stats.blocks1++;
  }
  // Spread along the band: in every window of ten consecutive Hard picks (by id), the two that
  // stand out most from their blocks become Very Hard — a global top-20% piled 55 of 74 into 1201-1900.
  hardPicks.sort((a, b) => a.id - b.id);
  for (let k = 0; k < hardPicks.length; k += 10) {
    const win = hardPicks.slice(k, k + 10).sort((a, b) => b.ratio - a.ratio || a.id - b.id);
    for (const { id } of win.slice(0, Math.round(win.length * VERY_SHARE))) byId.get(id).difficulty = 'Very Hard';
  }
  for (let id = lo; id <= hi; id++) if (byId.has(id)) stats[byId.get(id).difficulty]++;
  // invariants: never two hard tiers adjacent, never more than two per aligned block of ten
  for (let id = lo; id < hi; id++) {
    const a = byId.get(id), c = byId.get(id + 1);
    if (a && c && hard.has(id) && hard.has(id + 1)) throw new Error('adjacent hard ' + id);
  }
  return stats;
}
