/**
 * THE Journey countdown formula — one place, used by every generator and by the rewrite pass.
 *
 *   seconds = (BASE + PER_WORM·n) · (1 + SCORE_GAIN·score) + HUNT_BONUS·singleMoveSteps
 *             rounded to 5, clamped to [MIN, MAX]
 *
 * Why the hunt bonus: two boards with the same worm count are not equally hard on a clock.
 * On a board where most steps leave exactly ONE legal move, every tap is preceded by a search
 * for that one worm; on an open board any of ten worms will do. The solver's own order gives
 * that count for free, so bottleneck-heavy boards get a second per hunted step.
 *
 * Why MAX 360: a cap that binds lowers seconds-per-worm on exactly the biggest boards (200
 * flattened the top 120 levels to 1.5 s/worm; 300 still shaved the last two). 360 binds nothing
 * in the shipped ladder, and the 700-coin +30s continue stays the safety valve.
 */
import { solve, getEscapableIds } from '../../lib/arrowLevels.js';

export const JOURNEY_TIME = { BASE: 10, PER_WORM: 2.0, SCORE_GAIN: 0.18, HUNT_BONUS: 1.0, MIN: 40, MAX: 360 };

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

/** Countdown for a level. `score` is buildCandidate()'s intrinsic difficulty (0..1). */
export function journeySeconds(level, score = 0.67, single = singleMoveSteps(level)) {
  const T = JOURNEY_TIME, n = level.arrows.length;
  const t = (T.BASE + T.PER_WORM * n) * (1 + T.SCORE_GAIN * score) + T.HUNT_BONUS * single;
  return Math.max(T.MIN, Math.min(T.MAX, Math.round(t / 5) * 5));
}
