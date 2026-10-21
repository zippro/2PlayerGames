/**
 * JigSort core logic — pure, framework-free. Shared by the game component, the
 * level editor, and the (future) playable-ad runtime.
 *
 * Board model: an array `board` of length gridW*gridH where board[cell] = pieceId
 * (a piece's HOME index = homeRow*gridW + homeCol). There is no empty slot.
 *
 * Mechanic (confirmed against the reference game):
 *  - Pieces are not pinned to home cells. Two pieces fuse when they sit in
 *    adjacent cells AND their HOMES are correspondingly adjacent — i.e. placing
 *    them next to each other matches the original picture. Fused pieces form a
 *    rigid BLOCK (a connected correctly-assembled chunk) that can sit anywhere.
 *  - A move DRAGS a piece or block by an integer (dCol,dRow). On drop it SWAPS:
 *    the block's pieces occupy the target cells, and whatever was there flows
 *    back into the cells the block vacated. Pieces forced out of another block
 *    simply detach (only the displaced pieces "break"; the rest stays fused).
 *  - Win = every piece is in one block, which in a full grid forces board[c]===c.
 */

// Small, fast, seedable PRNG — deterministic scrambles (reproducible in editor/daily).
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build the scrambled starting board.
 * @param {number} gridW @param {number} gridH @param {number} seed
 * @param {number[]} fixedCells cells that keep their home piece (rare; e.g. tutorial)
 */
export function makeBoard(gridW, gridH, seed, fixedCells = []) {
  const n = gridW * gridH;
  const fixed = new Set(fixedCells);
  const board = Array.from({ length: n }, (_, i) => i);
  const movable = [];
  for (let i = 0; i < n; i++) if (!fixed.has(i)) movable.push(i);
  if (movable.length < 2) return board;

  const rnd = mulberry32(seed || 1);
  const tiles = movable.map((c) => board[c]);
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [tiles[i], tiles[j]] = [tiles[j], tiles[i]];
  }
  movable.forEach((c, k) => {
    board[c] = tiles[k];
  });

  // Reduce fixed points so the level doesn't open already-correct.
  for (let k = 0; k < movable.length; k++) {
    const c = movable[k];
    if (board[c] === c) {
      const c2 = movable[(k + 1) % movable.length];
      [board[c], board[c2]] = [board[c2], board[c]];
    }
  }
  return board;
}

export function isSolved(board) {
  for (let c = 0; c < board.length; c++) if (board[c] !== c) return false;
  return true;
}

export function tileBgPosition(pieceId, gridW, gridH) {
  const col = pieceId % gridW;
  const row = Math.floor(pieceId / gridW);
  const px = gridW > 1 ? (col / (gridW - 1)) * 100 : 0;
  const py = gridH > 1 ? (row / (gridH - 1)) * 100 : 0;
  return `${px}% ${py}%`;
}

// ── Fusion adjacency (relative correctness) ──
// The piece in `cell` and the piece to its right belong to the same block iff
// their homes are horizontal neighbours.
export function mergedRight(board, cell, gridW) {
  const p = board[cell];
  return p % gridW < gridW - 1 && board[cell + 1] === p + 1;
}
// Same, vertically.
export function mergedDown(board, cell, gridW) {
  const p = board[cell];
  return p + gridW < board.length && board[cell + gridW] === p + gridW;
}

/** Flood-fill the connected block (correct-neighbour pieces) containing `start`. */
export function blockOf(board, gridW, gridH, start) {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const c = stack.pop();
    const col = c % gridW;
    const row = Math.floor(c / gridW);
    if (col < gridW - 1 && mergedRight(board, c, gridW) && !seen.has(c + 1)) {
      seen.add(c + 1);
      stack.push(c + 1);
    }
    if (col > 0 && mergedRight(board, c - 1, gridW) && !seen.has(c - 1)) {
      seen.add(c - 1);
      stack.push(c - 1);
    }
    if (row < gridH - 1 && mergedDown(board, c, gridW) && !seen.has(c + gridW)) {
      seen.add(c + gridW);
      stack.push(c + gridW);
    }
    if (row > 0 && mergedDown(board, c - gridW, gridW) && !seen.has(c - gridW)) {
      seen.add(c - gridW);
      stack.push(c - gridW);
    }
  }
  return [...seen];
}

/** Set of "merge edges" currently present, keyed by CELL — used for border rendering. */
export function mergeKeys(board, gridW, gridH) {
  const keys = new Set();
  const n = board.length;
  for (let c = 0; c < n; c++) {
    const col = c % gridW;
    if (col < gridW - 1 && mergedRight(board, c, gridW)) keys.add('R' + c);
    if (c + gridW < n && mergedDown(board, c, gridW)) keys.add('D' + c);
  }
  return keys;
}

/**
 * Set of fused bonds keyed by PIECE id (not cell), so the bond between piece p and p+1
 * has the SAME key wherever that fused pair sits. Diffing these sets detects a new lock
 * relocation-proof: dragging an already-locked block yields no new key, and forming a new
 * bond surfaces its key even if another bond breaks elsewhere. See applyMove.
 */
export function mergeBonds(board, gridW, gridH) {
  const keys = new Set();
  const n = board.length;
  for (let c = 0; c < n; c++) {
    const col = c % gridW;
    if (col < gridW - 1 && mergedRight(board, c, gridW)) keys.add('R' + board[c]);
    if (c + gridW < n && mergedDown(board, c, gridW)) keys.add('D' + board[c]);
  }
  return keys;
}

/**
 * Drag `blockCells` by (dCol,dRow) and resolve the swap.
 * @returns {number[]|null} new board, or null if the move is out of bounds.
 *
 * The block's pieces move to the target cells; pieces displaced from those cells
 * flow into the cells the block vacated (paired in reading order — which is what
 * fractures any block they belonged to). Valid permutation either way.
 */
export function tryMoveBlock(board, gridW, gridH, blockCells, dCol, dRow) {
  if (!dCol && !dRow) return null;
  // bounds: every block cell must stay on the grid after the shift
  for (const c of blockCells) {
    const col = (c % gridW) + dCol;
    const row = Math.floor(c / gridW) + dRow;
    if (col < 0 || col >= gridW || row < 0 || row >= gridH) return null;
  }
  const offset = dCol + dRow * gridW;
  const target = blockCells.map((c) => c + offset);
  const blockSet = new Set(blockCells);
  const targetSet = new Set(target);

  const blockPieces = blockCells.map((c) => board[c]);
  const displacedCells = target.filter((c) => !blockSet.has(c)); // newly covered
  const vacatedCells = blockCells.filter((c) => !targetSet.has(c)); // block leaves
  const displacedPieces = displacedCells.map((c) => board[c]);

  const nb = board.slice();
  target.forEach((c, i) => (nb[c] = blockPieces[i]));
  vacatedCells.forEach((c, i) => (nb[c] = displacedPieces[i]));
  return nb;
}

/**
 * Hint: bring one piece to its correct home cell via a single swap (a legal
 * block-of-one move). Returns {from,to} or null when solved.
 */
export function hintMove(board) {
  const n = board.length;
  for (let to = 0; to < n; to++) {
    if (board[to] === to) continue;
    for (let from = 0; from < n; from++) {
      if (board[from] === to) return { from, to };
    }
  }
  return null;
}
