/**
 * THE Journey countdown formula — one place, used by every generator and by the rewrite pass.
 *
 *   seconds = baseSeconds(n) + HUNT_BONUS·singleMoveSteps, rounded to 5, clamped to [MIN, MAX]
 *   baseSeconds(n) = (n · (P90_A + P90_B·n)) · MARGIN + SETUP
 *
 * CALIBRATED ON REAL PLAY (2026-09-03, BigQuery worm-maze analytics, 1.49 M campaign
 * completions over 45 days, level_start→level_complete pairs, untimed campaign):
 *     worms      p50 s/worm   p75    p90
 *     16-25        1.25       1.59   2.06
 *     36-45        1.35       1.71   2.21
 *     61-80        1.48       1.89   2.53
 *     81-110       1.60       2.07   2.83
 *     111-160      1.78       2.37   3.33
 * Seconds PER WORM rise with the worm count — the search for a free worm gets longer on a
 * big board — so the old linear "2 s per worm" base was generous on small boards (2.6× p75)
 * and TOO TIGHT on big ones (0.98× p75 at 111-160 worms: a quarter of players would have
 * timed out). The base now follows the p90 line (1.75 + 0.011·n s/worm) with a 10% margin,
 * so ~92% of players at the untimed pace finish inside the clock and the 700-coin +30 s
 * continue covers the rest.
 *
 * Why the hunt bonus stays: two boards with the same worm count are not equally hard on a
 * clock — on a board where most steps leave exactly ONE legal move every tap is preceded by a
 * search. The solver's own order gives that count for free.
 */
import { solve, getEscapableIds } from '../../lib/arrowLevels.js';

export const JOURNEY_TIME = { SETUP: 10, P90_A: 1.75, P90_B: 0.011, MARGIN: 1.10, HUNT_BONUS: 1.0, MIN: 40, MAX: 600 };

/** Base countdown for a board of n worms (before the hunt bonus, unrounded). */
export function baseSeconds(n) { const T = JOURNEY_TIME; return n * (T.P90_A + T.P90_B * n) * T.MARGIN + T.SETUP; }

const clone = (A) => A.map((a) => ({ id: a.id, points: a.points.map((p) => [...p]) }));

/** How many steps of the solver's order leave exactly one legal move. */
export function singleMoveSteps(level) {
  const { gridW, gridH } = level;
  const order = solve(clone(level.arrows), gridW, gridH);
  if (!order || order.length !== level.arrows.length) return 0;
  let rem = clone(level.arrows), ones = 0;
  for (const step of order) {
    const esc = getEscapableIds(rem, gridW, gridH);
    const free = esc.length ?? esc.size ?? 0;
    if (free === 1) ones++;
    const id = typeof step === 'object' ? step.id : step;
    rem = rem.filter((a) => a.id !== id);
  }
  return ones;
}

/** Countdown for a level (the `score` argument is kept for old callers and ignored). */
export function journeySeconds(level, _score = 0, single = singleMoveSteps(level)) {
  const T = JOURNEY_TIME;
  const t = baseSeconds(level.arrows.length) + T.HUNT_BONUS * single;
  return Math.max(T.MIN, Math.min(T.MAX, Math.round(t / 5) * 5));
}
