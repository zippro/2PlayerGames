/* THE SHIP, and what you spend cans on.
   Until now the writer was a fixed dot: the only thing a can ever bought was a skin, which
   changes nothing you can feel, and the only verb in the game was a cut along one of four
   axes. The owner asked for both halves of the fix in one sentence -- a ship that can be
   upgraded over time, and cuts that are not only left/right/up/down -- and they belong
   together, because a new VERB is the only upgrade in a game like this that is worth the
   grind. RAKE (diagonals) and ARC (rounded corners) are verbs. The other four are dials.

   Rules this table lives by:
     - Every part is BOUGHT, never dropped, so the wallet is the whole economy and nothing here
       depends on luck.
     - Every part has a GATE in campaign depth as well as a price, so an early player who buys
       a starter pack cannot skip the teaching order, and a part never arrives before the game
       has asked the question it answers.
     - Tier 0 is the game as shipped. Nothing here is a nerf dressed as an upgrade: the
       baselines in FoilCut.js are the tier-0 values, and they are what an unupgraded ship gets.
     - Effects are pure numbers read by the game, never behaviour hidden in here. */

export const PARTS = [
  {
    id: 'rake', name: 'Rake Head', verb: true,
    blurb: 'Cut on the diagonal, not just the four axes.',
    long: 'The first new verb in the game. A diagonal covers more ground per cell of line, so a '
        + 'room can be taken off a holder in one stroke instead of two -- and a staircase seals '
        + 'exactly as a right angle does.',
    tiers: [{ cost: 200, gate: 8, note: 'Eight directions' }],
  },
  {
    id: 'arc', name: 'Arc Gimbal', verb: true,
    blurb: 'Turns come out rounded instead of square.',
    long: 'Every turn lays one diagonal into the corner, so a run of turns draws a curve. It '
        + 'costs nothing in line length and it is the only way to take ground off a body that '
        + 'is circling.',
    tiers: [{ cost: 600, gate: 60, note: 'Rounded corners' }],
    needs: 'rake',
  },
  {
    id: 'edge', name: 'Edge Drive',
    blurb: 'Cut faster. The line is the clock.',
    long: 'Every threat in the game is measured against the cutting speed: a faster cut is more '
        + 'ground per second AND a longer head start on every spark.',
    tiers: [
      { cost: 120, gate: 0, note: 'Cut 16 -> 17.5' },
      { cost: 320, gate: 40, note: '17.5 -> 19' },
      { cost: 760, gate: 140, note: '19 -> 20.5' },
    ],
  },
  {
    id: 'damp', name: 'Damper Coil',
    blurb: 'Sparks run slower down your line.',
    long: 'It does not stop a contact, it buys the seconds after one. Against the bodies that '
        + 'burn hardest -- ember, slug, hauler -- this is the difference between losing the line '
        + 'and finishing the cut.',
    tiers: [
      { cost: 150, gate: 20, note: 'Sparks -2 c/s' },
      { cost: 420, gate: 90, note: '-4 c/s' },
      { cost: 980, gate: 200, note: '-6 c/s' },
    ],
  },
  {
    id: 'hull', name: 'Hull Plate',
    blurb: 'One more heart, every board.',
    long: 'The bluntest part on the list and the one every player buys second.',
    tiers: [
      { cost: 260, gate: 30, note: '+1 heart' },
      { cost: 900, gate: 120, note: '+2 hearts' },
    ],
  },
  {
    id: 'ward', name: 'Ward Cell',
    blurb: 'Start every board with a shield.',
    long: 'A shield eats one contact whole -- spark, dog, beam, bullet. Tier two regrows it once '
        + 'per board, which is what makes a long greedy line a decision rather than a gamble.',
    tiers: [
      { cost: 520, gate: 55, note: 'One shield per board' },
      { cost: 1400, gate: 180, note: 'It regrows once' },
    ],
  },
];

export const PART_BY_ID = Object.fromEntries(PARTS.map((p) => [p.id, p]));

export const BLANK_RIG = () => ({ rake: 0, arc: 0, edge: 0, damp: 0, hull: 0, ward: 0 });

/* A rig read out of a save, clamped to what this build actually knows about. A save written by
   a later build must never hand this one a tier it has no numbers for. */
export function readRig(o) {
  const r = BLANK_RIG();
  if (!o || typeof o !== 'object') return r;
  for (const p of PARTS) r[p.id] = Math.max(0, Math.min(p.tiers.length, o[p.id] | 0));
  return r;
}

/* Why a part cannot be bought yet, or null when it can. Three reasons, and the UI shows the
   reason rather than a greyed-out button, because "no" without "why" reads as a bug. */
export function blocked(part, rig, save) {
  const at = rig[part.id] | 0;
  if (at >= part.tiers.length) return { why: 'max', text: 'Fully fitted' };
  const t = part.tiers[at];
  if (part.needs && !(rig[part.needs] | 0)) {
    return { why: 'needs', text: `Needs ${PART_BY_ID[part.needs].name}` };
  }
  if ((save.maxLevel | 0) + 1 < t.gate) return { why: 'gate', text: `Sector ${t.gate}` };
  if ((save.cans | 0) < t.cost) return { why: 'cans', text: `${t.cost - (save.cans | 0)} more` };
  return null;
}

export const nextTier = (part, rig) => part.tiers[rig[part.id] | 0] || null;

/* THE NUMBERS THE GAME READS. One function, so there is exactly one place where a rig turns
   into gameplay and no part can quietly grow a second effect somewhere else. */
export function rigEffects(rig) {
  const r = readRig(rig);
  return {
    diagonals: r.rake > 0,
    arcs: r.arc > 0,
    cutSpeed: 16 + r.edge * 1.5,
    sparkSlow: r.damp * 2,
    hearts: r.hull,
    shields: r.ward > 0 ? 1 : 0,
    shieldRegrows: r.ward > 1,
  };
}

/* What the hangar is worth end to end, for the store copy and for the economy check: a player
   who never buys cans has to be able to finish the tree inside 500 boards. */
export const RIG_TOTAL = PARTS.reduce((n, p) => n + p.tiers.reduce((m, t) => m + t.cost, 0), 0);
