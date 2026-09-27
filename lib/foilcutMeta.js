/* THE STRUCTURE AROUND THE GAME.
 *
 * Five hundred boards in a row is a list, not a game. What turns a list into something a player
 * comes back to is scaffolding that is entirely independent of the mechanic: a near goal every
 * few boards, a second way to play the boards you already have, a long list of things to finish,
 * and something to spend the currency on that is not a consumable.
 *
 * All of it is pure data and pure functions -- no React, no DOM -- so the rules can be exercised
 * in Node instead of by clicking through a UI.
 */

/* ------------------------------------------------------------------ stages */
/* Five boards to a stage, a chest at the end. The number is not arbitrary: the reward has to be
 * close enough that it is visible from where the player is standing, and five boards is about
 * one sitting. A hundred stages across the campaign. */
export const STAGE_SIZE = 5;

export function stageOf(levelIdx) { return Math.floor(levelIdx / STAGE_SIZE); }
export function stageRange(stage) { return [stage * STAGE_SIZE, stage * STAGE_SIZE + STAGE_SIZE - 1]; }

/* The chest grows with depth, but slowly and in round numbers -- a reward that reads as a number
 * nobody chose ("+37") reads as generated, and a player can feel that. */
export function stageReward(stage) {
  const base = 40 + Math.floor(stage / 10) * 10;
  return Math.min(120, base);
}

/* How far into the current stage the player is, and whether a chest is waiting.
 * `done` counts boards CLEARED in the stage, not boards reached. */
export function stageProgress(save) {
  const cleared = save.maxLevel | 0;                 // 0-based index of the next unplayed board
  const stage = stageOf(cleared);
  const [from] = stageRange(stage);
  const done = Math.max(0, Math.min(STAGE_SIZE, cleared - from));
  const claimed = (save.stages || {})[stage] ? 1 : 0;
  // A stage is claimable once every board in it has been cleared -- which is true the moment the
  // player's frontier has moved past its last board.
  const lastStage = stage - 1;
  const pendingStage = lastStage >= 0 && !(save.stages || {})[lastStage] ? lastStage : -1;
  return {
    stage, from, done, size: STAGE_SIZE, claimed,
    reward: stageReward(stage),
    pendingStage,
    pendingReward: pendingStage >= 0 ? stageReward(pendingStage) : 0,
  };
}

/* ------------------------------------------------------------------- modes */
/* Three ways to play the SAME five hundred boards. Each one changes what you are optimising, not
 * what you are doing -- which is the only kind of mode worth having: a mode that is the base game
 * with a number attached is a setting, not a mode.
 *
 *   CLASSIC   take the target. Plan, retreat, plan again.
 *   RUSH      the cover never refills and starts short. You cannot plan; you cut and commit.
 *   BUDGET    a fixed number of seals. Every cut has to be worth spending one on, so the whole
 *             optimisation inverts: you want the big frightening cut, not the safe small one.
 */
export const MODES = [
  { id: 'classic', name: 'Classic', blurb: 'Take the target. Every sector, in order.' },
  { id: 'rush', name: 'Time Rush', blurb: 'The cover drains and never refills. Cut, do not plan.' },
  { id: 'budget', name: 'Limited Cuts', blurb: 'A fixed number of seals. Make each one count.' },
];
export const MODE_IDS = MODES.map((m) => m.id);

/* What a mode does to a board. The board itself is untouched -- the same 500 sectors serve all
 * three -- so a mode costs no level design at all. */
export function modeRules(mode, levelIdx) {
  if (mode === 'rush') {
    // Short, fixed, and no patch: the cover IS the clock, and in this mode it runs while you cut
    // too (`clock`), because a clock that pauses whenever you are busy is not a clock.
    // Rescaled when a Classic sector went from five seconds to thirty-plus: the old 40 -> 18s
    // ran out on every deep board before a careful player could possibly reach the target.
    return { guard: Math.max(35, 60 - Math.floor(levelIdx / 40) * 2), noPatch: true, clock: true,
      targetScale: 0.72 };
  }
  if (mode === 'budget') {
    // Seals, not seconds. Eight early, six late -- and the target drops, because a single seal
    // pays far less than it used to: bodies that hold ground mean a lazy line pays its ribbon.
    return { seals: Math.max(6, 8 - Math.floor(levelIdx / 200)), targetScale: 0.7 };
  }
  return {};
}

/* A mode is not open until the player has some ground under them in Classic: a Time Rush board
 * handed to someone who has not learned the fuse is not a mode, it is a wall. */
export const MODE_OPENS_AT = { classic: 0, rush: 20, budget: 45 };
export function modeOpen(mode, save) { return (save.maxLevel | 0) >= (MODE_OPENS_AT[mode] || 0); }

/* ------------------------------------------------------------ achievements */
/* Long, countable, and every one of them measurable from the save alone -- an achievement that
 * needs its own bookkeeping is an achievement that will eventually disagree with the game. */
const ach = (id, group, title, need, reward, of) => ({ id, group, title, need, reward, of });
export const ACHIEVEMENTS = [
  ach('depth10', 'Depth', 'Clear 10 sectors', 10, 100, 'cleared'),
  ach('depth50', 'Depth', 'Clear 50 sectors', 50, 200, 'cleared'),
  ach('depth150', 'Depth', 'Clear 150 sectors', 150, 400, 'cleared'),
  ach('depth300', 'Depth', 'Clear 300 sectors', 300, 700, 'cleared'),
  ach('depth500', 'Depth', 'Clear all 500', 500, 1500, 'cleared'),

  ach('mark30', 'Clean work', '30 sectors at three marks', 30, 250, 'threeMarks'),
  ach('mark100', 'Clean work', '100 sectors at three marks', 100, 600, 'threeMarks'),

  ach('warden3', 'Wardens', 'Bring down 3 wardens', 3, 200, 'wardens'),
  ach('warden10', 'Wardens', 'Bring down all 10', 10, 800, 'wardens'),
  ach('spike1', 'Wardens', 'End a sector with the spike', 1, 150, 'spikes'),
  ach('spike5', 'Wardens', 'End five with the spike', 5, 500, 'spikes'),

  ach('split3', 'Geometry', 'Win 3 sectors by splitting the pair', 3, 200, 'splits'),
  ach('sweep10', 'Geometry', 'Fence every fixture on 10 boards', 10, 300, 'sweeps'),

  ach('art25', 'The archive', 'Recover 25 pictures', 25, 150, 'pictures'),
  ach('art75', 'The archive', 'Recover 75 pictures', 75, 400, 'pictures'),
  ach('art150', 'The archive', 'Recover all 150', 150, 1000, 'pictures'),

  ach('rush10', 'Other ways', 'Reach sector 10 in Time Rush', 10, 250, 'rush'),
  ach('budget10', 'Other ways', 'Reach sector 10 in Limited Cuts', 10, 250, 'budget'),

  ach('daily3', 'Habit', 'Play 3 days in a row', 3, 150, 'streak'),
  ach('daily7', 'Habit', 'Play 7 days in a row', 7, 400, 'streak'),
];

/* Every counter derived from the save, so the list can never drift from the game. */
export function counters(save) {
  const marks = save.marks || {};
  const best = save.best || {};
  const flags = save.flags || {};
  const modes = save.modes || {};
  return {
    cleared: Object.keys(marks).length,
    threeMarks: Object.values(marks).filter((m) => m >= 3).length,
    pictures: Object.keys(best).length,
    wardens: flags.wardens | 0,
    spikes: flags.spikes | 0,
    splits: flags.splits | 0,
    sweeps: flags.sweeps | 0,
    rush: (modes.rush && modes.rush.maxLevel) | 0,
    budget: (modes.budget && modes.budget.maxLevel) | 0,
    streak: (save.daily && save.daily.streak) | 0,
  };
}

export function achState(save) {
  const c = counters(save);
  const claimed = save.achs || {};
  return ACHIEVEMENTS.map((a) => {
    const have = c[a.of] | 0;
    return { ...a, have: Math.min(have, a.need), done: have >= a.need, claimed: !!claimed[a.id] };
  });
}
export function achPending(save) { return achState(save).filter((a) => a.done && !a.claimed).length; }

/* ------------------------------------------------------------------- skins */
/* Something to spend cells on that is not a consumable. A consumable-only economy has one shape:
 * the player either needs the boost or does not, and once they stop needing it the currency stops
 * meaning anything. A skin is a reason to keep earning after the boosts stop mattering.
 *
 * Every skin is TWO colours and a trail style -- drawn by the game, no assets -- because the
 * writer is eight pixels across and anything more detailed than that is invisible. */
const skin = (id, tier, price, name, head, trail, style) => ({ id, tier, price, name, head, trail, style });
export const SKINS = [
  skin('default', 'common', 0, 'Standard', '#00EAFF', '#00EAFF', 'solid'),
  skin('lime', 'common', 200, 'Acid', '#B6FF3C', '#B6FF3C', 'solid'),
  skin('violet', 'common', 200, 'Violet', '#9D5CFF', '#9D5CFF', 'solid'),
  skin('spring', 'rare', 400, 'Spring', '#00FFA3', '#00EAFF', 'fade'),
  skin('ice', 'rare', 400, 'Ice', '#DCEEFF', '#4D7CFF', 'fade'),
  skin('ember', 'rare', 500, 'Ember', '#ffc53d', '#ff1f6a', 'fade'),
  skin('signal', 'epic', 900, 'Signal', '#00EAFF', '#ff1f6a', 'dash'),
  skin('bloom', 'epic', 900, 'Bloom', '#ff1f6a', '#9D5CFF', 'dash'),
  skin('prism', 'legendary', 2000, 'Prism', '#00EAFF', '#B6FF3C', 'rainbow'),
];
export const TIERS = ['common', 'rare', 'epic', 'legendary'];
export const TIER_COLOR = { common: '#8893AE', rare: '#4D7CFF', epic: '#9D5CFF', legendary: '#ffc53d' };
export function skinById(id) { return SKINS.find((s) => s.id === id) || SKINS[0]; }

/* ------------------------------------------------------------------ claims */
/* One number for the top bar: everything the player could collect right now. A badge that is
 * sometimes wrong is worse than no badge, so it is derived, never stored. */
export function pendingClaims(save) {
  const st = stageProgress(save);
  return (st.pendingStage >= 0 ? 1 : 0) + achPending(save);
}
