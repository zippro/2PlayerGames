# Campaign generator — levels 2001-4000

Built 2026-09-02. Produces solvable, near-full Arrow boards that continue the campaign's
tail instead of growing past it.

## Why it is shaped this way

The campaign had run out of its usual difficulty lever. At level 2000 the median board is
35x44 and already needs two screens to take in; the game's zoom floor, not the data, is
what caps board size. Density was gone too — 1075 of the first 2000 levels are exactly
100% full. So difficulty here ramps on the **escapable ratio**: the share of arrows that
can move at any one moment, 0.140 at level 2001 down to 0.105 at 4000 (level 2000 sits at
0.143). Lower is harder — the player has fewer right answers to find, and a wrong tap
costs a heart.

## How a board is built

1. `CGEN.mjs` cuts one Hamiltonian path over the whole grid into arrows, centre-outward.
   Removal order is the reverse of placement order, so an arrow only has to clear what is
   already placed — solvability is structural, never searched for.
2. Tail absorption and promotion fill what the cut leaves behind, ~75% -> ~96%.
3. `OPT.mjs` hill-climbs the escapable ratio by reversing individual arrows. Reversing
   keeps every cell where it is and only swaps the escape lane, so density is untouched.
   This is what breaks the 0.24 plateau every generator lever hit; it reaches ~0.105.
4. `FAST.mjs` is the evaluator that makes the climb affordable — 2200x the naive one.

## Run

    node BUILD.mjs <shardIndex> <shardCount>     # 8 shards ~ 45 min for 2000 levels
    node MERGE.mjs                               # verify + label + write

`MERGE.mjs` aborts unless every board passes the game's own solver, no board repeats
another (in the batch or in the existing campaign), and every id is present.

## Gates that matter

- **Shape, not just density.** Density alone drives a generator to long parallel bars,
  which pack to 94% and play like nothing. Boards must land in the campaign's own run
  length and direction balance.
- **`assess()` is not an acceptance test.** It rejects 96% of the hand-drawn first 500
  levels. It is a repair heuristic; do not gate on it.
- **Never renumber.** Player progress is keyed to level id.
