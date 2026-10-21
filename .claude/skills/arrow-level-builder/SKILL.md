---
name: arrow-level-builder
description: Build Arrow Escape / Arrow Puzzle game levels from reference screenshots. Use when the user wants to create, rebuild, fix, or add levels for the arrow-puzzle game from reference images — including making levels solvable, removing overlaps, or batch-processing many levels. Triggers: "build levels", "rebuild level N", "add levels from screenshots", "make levels solvable", "fix the broken levels", "trace a reference image into a level".
---

# Arrow Level Builder

Convert a low-res reference screenshot of an Arrow Escape puzzle into a complete, **guaranteed-solvable, overlap-free** level for `lib/arrowLevels.js`. The references are ~10px/cell so arrowhead directions and some faint lines are unreadable — so the builder traces the maze lines faithfully and **designs** the unreadable parts (head directions, deadlock fixes) to produce a polished, playable level. Fast (~0.5–2s/level) and self-verifying.

## The game rule (critical — the builder targets this)
An arrow escapes only if its **ENTIRE path from the tip to the board edge** (in its last-segment direction) is clear of other arrows — `canArrowEscape` in `lib/arrowLevels.js`. This is full-corridor (Rush-Hour style): an arrow is blocked by ANYTHING in its path, so **it never flies over another arrow or itself** — a shorter "window" rule looks broken because the escape animation passes over blockers beyond the window. A level is "solvable" iff repeatedly removing any escapable arrow empties the board (removal only frees space, so order doesn't matter for solvability). The builder uses `ESCAPE_DIST = 99` (≥ any grid dim = full corridor) in `scripts/lib/orient-solver.mjs` and `scripts/lib/completion.mjs`; keep these in sync with `canArrowEscape`.

**Density under full-corridor:** packed mazes can't be fully peeled if you only orient/drop, so the design solver keeps density by **splitting a blocking arrow at the offending cell** (one cell lost, both pieces kept) rather than dropping the whole arrow. This trades a few more short arrows for much higher fill (e.g. L80 ~65% filled vs ~47% with drop-only) while staying strictly solvable.

**Every arrow must satisfy ALL of these (the builder enforces and `build-all.mjs` refuses to write otherwise):**
1. **No overlap** — no two arrows share a cell (cell-disjoint).
2. **No self-crossing** — an arrow's path never revisits a cell (it's a simple path).
3. **No self-blocking** — the head's escape ray must NOT run into the arrow's OWN body. ⚠️ Easy to miss: `canArrowEscape` *ignores self-cells*, so a self-blocking arrow looks "solvable" to the solver but visually **passes inside itself** and is invalid. The design solver only orients/peels an arrow when its head-ray is clear of both other arrows AND its own cells; self-enclosing shapes get shortened ("unloop") until the head points out.

## How it works (pipeline)
`scripts/lib/build-level.mjs` → `buildLevel(refPng, id, gridW?, gridH?)`:
1. **Trace** (`scripts/lib/trace-core.mjs`): calibrate grid → adaptive edge detection (solid + bridging-faint lines, arrowhead-bleed excluded) → segment into arrow paths.
1b. **De-fragment** (`completion.mjs` → `defragment`, only when traced 1-cell ratio > 0.28): prefer-straight splits L-shaped arrows at junctions into a straight part + a 1-cell stub. `defragment` merges two arrows whose endpoints are *adjacent cells* into one path — **adds no new cells (same picture)**, just removes the arrowhead between them. Cuts the worst over-fragmented levels (e.g. L27 67%→13% one-cell). Not applied to well-segmented levels (it would over-merge real arrows).
2. **Design** (`scripts/lib/completion.mjs` → `designSolvable`): **constructive reverse-peel** — greedily orient each arrow so its tip-ray to the edge is clear of the others, peel it, repeat. The peel order reversed *is* a valid solution → solvable by construction in one O(N²) pass (no search). Removes overlaps by trimming; on a true geometric deadlock, **shortens a blocker** to open the corridor (drops an arrow only as a last resort). Also runs `mergeCollinear` to join collinear arrows split by a faint, *real* (dark-in-image) 1-cell gap.
3. **Score**: difficulty 0–1 (`scripts/lib/orient-solver.mjs` → `difficulty`, bands TRIVIAL/EASY/GOOD/HARD/BRUTAL) and similarity = edge-IoU vs the traced reference.

Guarantees on every output: **solvable under the real game rule + zero overlaps**. Faithfulness (similarity, drops) varies: sparse levels keep 100% of arrows; very dense ones may drop a few to stay solvable.

## Usage

**Build/rebuild all 200 levels** (refs in `app/Screenshots/{1-50,51-100,101-150,151-200}/{id}.png`):
```bash
node scripts/build-all.mjs --from 1 --to 200      # backs up arrowLevels.js → .bak, validates, restores on regression
node scripts/build-all.mjs --dry --from 1 --to 200 # preview, no write
```
Levels 1–100 use the known grid dims from `lib/arrowLevels.js`; 101–400 auto-detect the grid (ref-path map covers 1-50/51-100/101-150/151-200/201-250/251-300/301-350/351-400). It merges (built levels override; untouched ids kept), then re-imports and re-validates the written file.

**After building/changing levels, regenerate the difficulty map:** `node scripts/assign-difficulty.mjs`. Difficulty labels (`lib/levelDifficulty.js`, consumed by `getDifficulty`) use **per-10-block allocation**: levels are grouped into blocks of 10 (ids 1–10, 11–20, …) and, within each block, ranked by **intrinsic solving complexity** (`orient-solver.difficulty()` branching/forced-move score — NOT grid size, arrow count, or position). Only the hardest ~3 in each block get a hard-tier label — a full block of 10 becomes `Super Hard×1, Very Hard×1, Hard×1, Normal×3, Easy×4` — so every stretch of 10 stays mostly approachable with 2–3 difficulty spikes (overall ≈ 40% Easy / 30% Normal / 30% hard-tier). Tune `BLOCK`/`blockLabels` in the script to shift the spread. Rebuilding geometry without rerunning this leaves stale labels.

**Always push level changes to GitHub** (`zippro/arrowadmin`) after building — the admin dashboard (Vercel) reads `level-editor-levels.json` from that repo. Use `node scripts/push-levels.mjs` (bakes difficulty into the JSON, copies it into the arrowadmin clone, commits + pushes `main`).

**Add a new level N** from a screenshot:
1. Put the reference at `app/Screenshots/<range>/<N>.png`.
2. `node scripts/build-all.mjs --from N --to N` (auto-detects grid), or to be exact pass dims by adding the level stub with `gridW/gridH` to `arrowLevels.js` first.

**One level, programmatically:**
```js
import { buildLevel } from './scripts/lib/build-level.mjs';
const { level, report } = await buildLevel('app/Screenshots/151-200/175.png', 175 /*, gridW, gridH */);
// report: { grid, finalArrows, drops, similarity, difficulty, band, ms, status }
```

## Verify a level is correct
```bash
node scripts/check-solvable.mjs <id>     # solvable under the real game rule (0 stuck)
node scripts/edge-diff.mjs <id>          # traced lines vs reference image (needs public/level<id>-ref.png)
```
Overlap check: every cell owned by ≤1 arrow (`getArrowCells` from `lib/arrowLevels.js`).

## Improving faithfulness (when a level drops too many arrows)
Dense levels deadlock and drop arrows. To keep more:
- **Provide exact grid dims** — auto-detect (~70% correct) is the biggest source of low similarity; passing `--w --h` (or a stub in arrowLevels.js) fixes the frame.
- Tune `designSolvable`'s deadlock handler in `completion.mjs` to **shorten** the blocker (frees its corridor) before dropping it.
- Improve grid auto-detection in `trace-core.mjs::calibrateGrid` (autocorrelation cell + edge-count origin) for fine grids.

## Daily challenge levels (procedural, no image)
Large daily boards are generated by `scripts/gen-daily-challenges.mjs` (NOT from images) via
**reverse construction**: place arrows one at a time, each with its full escape ray clear of
already-placed arrows → removal order = reverse of placement → solvable BY CONSTRUCTION under
the full-corridor rule. Tiers (`TIERS`) set grid size; daily boards are intentionally 5×–10× a
normal level (L82 = 552 cells / 63 arrows) — e.g. Easy 40×70 ≈ 315 arrows up to Kabus 54×102 ≈
410. `verifyLevel` strictly enforces ALL four invariants (bounds/axis, no overlap, no
self-cross, no self-block) AND full solvability (`solve` must remove every arrow); any level
failing is discarded. Output: `public/daily/<YYYY-MM>.json` (lazy-loaded) + `lib/dailyChallengeData.js`
index (rebuilt from the month files present). Run a single month: `node scripts/gen-daily-challenges.mjs --month 6`.
Validate a month: `node scripts/_valdaily.mjs 2026-06`.

## Key files
- `scripts/lib/trace-core.mjs` — image → grid + lines + segmented arrows
- `scripts/lib/orient-solver.mjs` — game-accurate peel + difficulty metric
- `scripts/lib/completion.mjs` — `designSolvable` (constructive solvability + overlap removal)
- `scripts/lib/build-level.mjs` — `buildLevel` end-to-end + `levelToBlock`
- `scripts/build-all.mjs` — batch build + safe install into `lib/arrowLevels.js`
- `lib/arrowLevels.js` — level data + game rule (`canArrowEscape`, `getArrowCells`, `solve`)

## Constraints / gotchas
- Never ship a level that fails `canArrowEscape`-solvability or has overlaps — `build-all.mjs` refuses to write if any level fails, and restores the `.bak` if the reloaded file regresses.
- `points[0]` = tail, `points[last]` = arrowhead tip; reversing `points` flips the head. Coordinates are grid intersections.
- Hand-crafted levels 1–99 are high-quality; rebuilding them from low-res refs can *reduce* line accuracy. Prefer building only new/broken levels unless a full rebuild is explicitly requested.
